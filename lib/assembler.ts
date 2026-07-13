import { pool } from '@/lib/db';
import { getChapter, listChapters, type Chapter, type Beat } from '@/lib/repos/chapters';
import { searchProject } from '@/lib/rag';
import { selectFacts, type GatedFact } from '@/lib/constraints';
import type { Embedder } from '@/lib/gemini';

// §7 六層組裝器：鐵律→結構→設定→前文→檢索（暗流層 M2 隨時間線）。
// 字元預算逐層，超出砍最低優先層並記錄（context-preview 全透明）。

const BUDGET = { rules: 2400, style: 1800, structure: 1500, cards: 3200, prior: 1000, rag: 1800, foreshadow: 800, priorSummary: 1500 };

export type AssembleReport = {
  layers: { name: string; chars: number; content: string }[];
  dropped: string[];
};

function clip(s: string, max: number, dropped: string[], layer: string): string {
  if (s.length <= max) return s;
  dropped.push(`${layer} 超預算：${s.length}→${max} 字元（尾端截斷）`);
  return s.slice(0, max) + '…';
}

/** 條級隱線標記文字（gated=true 時掛，§6.4）——事實選取本身抽到 lib/constraints.ts（§4 單一實作）。 */
function revealMarker(f: GatedFact): string {
  return f.gated ? `〔隱線·「${f.revealAtTitle}」前不可明寫｜手法：現象描寫/莫名感/旁註體〕` : '';
}

export async function assembleDraftBeat(x: {
  chapter: Chapter; beat: Beat; instruction?: string; embedder?: Embedder;
}): Promise<{ system: string; user: string; report: AssembleReport }> {
  const ch = x.chapter;
  const dropped: string[] = [];
  const layers: AssembleReport['layers'] = [];

  // ── 第1層 鐵律（rule 卡全量，不可砍）＋風格（style 卡） ──
  const ruleCards = await pool.query(
    `select c.title, coalesce(string_agg(f.text, E'\n' order by f.sort_key), c.notes_md) as body
     from cards c left join card_facts f on f.card_id=c.id and f.status='active'
     where c.project_id=$1 and c.type='rule' and c.status='canon' group by c.id`,
    [ch.project_id],
  );
  const rules = ruleCards.rows.map((r, i) => `${i + 1}. 【${r.title}】${r.body}`).join('\n') || '（本書尚未設鐵律卡）';
  const styleCards = await pool.query(
    `select c.title, coalesce(string_agg(f.text, E'\n' order by f.sort_key), '') as facts, c.notes_md
     from cards c left join card_facts f on f.card_id=c.id and f.status='active'
     where c.project_id=$1 and c.type='style' and c.status='canon' group by c.id`,
    [ch.project_id],
  );
  const style = clip(
    styleCards.rows.map((r) => `${r.facts}\n範文（模仿節奏與密度，勿抄句）：\n${r.notes_md}`).join('\n---\n') || '（未設風格卡：以乾淨的現代中文長篇敘事體寫）',
    BUDGET.style, dropped, '風格層',
  );

  // ── 前情摘要層（分層摘要——長篇記憶；本卷之前各卷的濃縮摘要，卷內或無卷則不顯示） ──
  let priorSummaryBlock = '（無前情摘要）';
  if (ch.volume_id) {
    const curVol = (await pool.query(`select sort_key::float8 as k from volumes where id=$1`, [ch.volume_id])).rows[0];
    if (curVol) {
      const priorVols = await pool.query(
        `select title, summary_md from volumes
         where project_id=$1 and sort_key < $2 and summary_md <> '' order by sort_key`,
        [ch.project_id, curVol.k],
      );
      if (priorVols.rows.length) {
        priorSummaryBlock = priorVols.rows.map((v) => `【前情·${v.title}】${v.summary_md}`).join('\n');
      }
    }
  }
  priorSummaryBlock = clip(priorSummaryBlock, BUDGET.priorSummary, dropped, '前情摘要層');

  // ── 第2層 結構（位置/前後章/本拍任務/下拍預告，不可砍） ──
  const all = await listChapters(ch.project_id);
  const idx = all.findIndex((c) => c.id === ch.id);
  const prev = idx > 0 ? all[idx - 1] : null;
  const next = idx < all.length - 1 ? all[idx + 1] : null;
  const displayNo = all[idx]?.display_no ?? 0;
  const beats: Beat[] = ch.beats ?? [];
  const bi = beats.findIndex((b) => b.no === x.beat.no);
  const nextBeat = bi >= 0 && bi < beats.length - 1 ? beats[bi + 1] : null;
  const structure = [
    `本書位置：第 ${displayNo} 章〈${ch.title}〉`,
    prev ? `上一章〈${prev.title}〉大綱：${prev.outline_md?.slice(0, 120) || '（無）'}` : '（本章是全書第一章）',
    next ? `下一章〈${next.title}〉大綱：${next.outline_md?.slice(0, 120) || '（無）'}（僅供定位，其中事件禁止提前寫出）` : '',
    `本章大綱：${ch.outline_md || '（無）'}`,
    `全章拍表：${beats.map((b) => `${displayNo}-${b.no} ${b.summary}`).join('；')}`,
    `【本拍 ${displayNo}-${x.beat.no}】${x.beat.summary}${x.beat.scene ? `　場景＝${x.beat.scene}` : ''}`,
    nextBeat ? `下一拍預告（勿寫入）：${displayNo}-${nextBeat.no} ${nextBeat.summary}` : '（本拍是本章最後一拍，收章尾）',
  ].filter(Boolean).join('\n');

  // ── 第3層 設定（拍綁卡事實條＋條級隱線標記，事實選取共用 lib/constraints.ts §4） ──
  const beatFacts = await selectFacts((x.beat.card_refs ?? []).slice(0, 5), ch.sort_key);
  const byCard = new Map<string, { title: string; lines: string[] }>();
  for (const f of beatFacts) {
    if (!byCard.has(f.cardId)) byCard.set(f.cardId, { title: f.card, lines: [] });
    byCard.get(f.cardId)!.lines.push(`- ${revealMarker(f)}${f.text}`);
  }
  let cardsBlock = '';
  for (const { title, lines } of byCard.values()) cardsBlock += `【${title}】\n${lines.join('\n')}\n`;
  cardsBlock = clip(cardsBlock || '（本拍未綁定設定卡）', BUDGET.cards, dropped, '設定層');

  // ── 第4層 前文（本章尾 verbatim；空章用前章尾） ──
  let prior = '';
  if (ch.body_md?.trim()) prior = ch.body_md.slice(-900);
  else if (prev) {
    const pc = await getChapter(prev.id);
    prior = pc?.body_md ? `（上一章結尾）${pc.body_md.slice(-500)}` : '';
  }
  prior = clip(prior || '（尚無前文——本拍是開篇，直接起筆）', BUDGET.prior, dropped, '前文層');

  // ── 第5層 檢索（RAG by 拍句＋tags；embed 失敗降級不擋生成） ──
  let ragBlock = '';
  try {
    const hits = await searchProject(ch.project_id, {
      q: x.beat.summary, tags: x.beat.tags?.filter((t) => t.startsWith('#')), embedder: x.embedder,
    });
    ragBlock = hits.slice(0, 8).map((h) => `‧ ${h.text.slice(0, 160)}`).join('\n');
  } catch (e: any) {
    dropped.push(`檢索層失敗（降級跳過）：${String(e?.message).slice(0, 80)}`);
  }
  ragBlock = clip(ragBlock || '（無檢索命中）', BUDGET.rag, dropped, '檢索層');

  // ── 第6層 伏筆任務（本拍待埋／本章待收，F-4） ──
  const plantRows = await pool.query(
    `select fs.name, fs.truth_md from foreshadow_refs fr
     join foreshadows fs on fs.id = fr.foreshadow_id
     where fr.chapter_id=$1 and fr.kind='plant' and (fr.beat_no=0 or fr.beat_no=$2)`,
    [ch.id, x.beat.no],
  );
  const plantLines = plantRows.rows.map(
    (r) => `‧ 本拍需埋伏筆「${r.name}」：${(r.truth_md || '').slice(0, 80)}（寫入暗示，不可明揭）`,
  );
  const payoffRows = await pool.query(`select id, name from foreshadows where payoff_chapter_id=$1`, [ch.id]);
  const payoffLines: string[] = [];
  for (const fs of payoffRows.rows) {
    const excerptRows = await pool.query(
      `select excerpt from foreshadow_refs where foreshadow_id=$1 and kind='plant' and excerpt <> '' order by chapter_id`,
      [fs.id],
    );
    const excerpts = excerptRows.rows.map((e) => e.excerpt).join('；');
    payoffLines.push(`‧ 本章需回收伏筆「${fs.name}」——先前埋點：${excerpts || '（無埋點摘錄）'}；此處揭曉呼應`);
  }
  const foreshadowBlock = clip(
    [...plantLines, ...payoffLines].join('\n') || '（本拍無伏筆任務）',
    BUDGET.foreshadow, dropped, '伏筆任務層',
  );

  const system = [
    `你是這本小說的職業代筆。只輸出小說正文——不輸出標題、解說、任何 markdown 記號。`,
    `═══ 一、敘事鐵律（絕對優先，違反即廢稿）═══`, clip(rules, BUDGET.rules, dropped, '鐵律層'),
    `═══ 二、文風規範 ═══`, style,
    `═══ 三、輸出規格 ═══`,
    `只寫【本拍】，目標 1,100 字（±20%），寫到拍尾自然收，不越入下一拍。接續「直接前文」最後一句，不重複已寫內容。凡標〔隱線〕的內容你必須知道但讀者文字絕不可明示。`,
  ].join('\n');

  const user = [
    `═══ 前情摘要 ═══`, priorSummaryBlock,
    `═══ 位置與任務 ═══`, structure,
    `═══ 登場設定卡（逐條事實）═══`, cardsBlock,
    `═══ 直接前文（無縫銜接）═══`, prior,
    `═══ 遠程記憶（供呼應，勿照抄）═══`, ragBlock,
    `═══ 伏筆任務 ═══`, foreshadowBlock,
    x.instruction ? `═══ 本次額外指令 ═══\n${x.instruction}` : '',
    `═══ 指令 ═══\n寫出本拍正文。`,
  ].filter(Boolean).join('\n\n');

  layers.push(
    { name: '鐵律+風格', chars: rules.length + style.length, content: rules + '\n' + style },
    { name: '前情摘要', chars: priorSummaryBlock.length, content: priorSummaryBlock },
    { name: '結構', chars: structure.length, content: structure },
    { name: '設定卡', chars: cardsBlock.length, content: cardsBlock },
    { name: '前文', chars: prior.length, content: prior },
    { name: '檢索', chars: ragBlock.length, content: ragBlock },
    { name: '伏筆任務', chars: foreshadowBlock.length, content: foreshadowBlock },
  );
  return { system, user, report: { layers, dropped } };
}

/** revise-span：圈選段＋指令＋前後語境（§6.3）。 */
export async function assembleReviseSpan(x: {
  chapter: Chapter; span: string; instruction: string;
}): Promise<{ system: string; user: string; report: AssembleReport }> {
  const body = x.chapter.body_md ?? '';
  const at = body.indexOf(x.span);
  const before = at >= 0 ? body.slice(Math.max(0, at - 300), at) : '';
  const after = at >= 0 ? body.slice(at + x.span.length, at + x.span.length + 300) : '';
  const ruleCards = await pool.query(
    `select c.title, coalesce(string_agg(f.text, E'\n' order by f.sort_key), c.notes_md) as body
     from cards c left join card_facts f on f.card_id=c.id and f.status='active'
     where c.project_id=$1 and c.type='rule' and c.status='canon' group by c.id`,
    [x.chapter.project_id],
  );
  const rules = ruleCards.rows.map((r, i) => `${i + 1}.【${r.title}】${r.body}`).join('\n') || '（無鐵律卡）';
  const system = [
    `你是小說修訂手。只輸出「替換後的那一段」——長度貼近原段、無標題無解說無 markdown。遵守鐵律：`,
    rules,
  ].join('\n');
  const user = [
    `前文語境：…${before}`,
    `【要改的原段】\n${x.span}`,
    `後文語境：${after}…`,
    `修訂指令：${x.instruction}`,
    `輸出替換後的那一段。`,
  ].join('\n\n');
  return {
    system, user,
    report: { layers: [{ name: '修訂上下文', chars: system.length + user.length, content: user }], dropped: [] },
  };
}
