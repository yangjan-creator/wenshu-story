import { z } from 'zod';
import { pool } from '@/lib/db';
import { getModels } from '@/lib/repos/settings';
import { geminiGenerateJson, type GenJsonFn } from '@/lib/gemini';
import { createProposal } from '@/lib/repos/proposals';
import type { Chapter } from '@/lib/repos/chapters';

// 入文自動萃取（2026-07-14 老爹拍：正文入文後從不回填設定卡／事實，一致性審查對「正文生的角色」永遠瞎眼）。
// text-append/text-revision 提案被接受、正文真的落地後，讀新入文的段落找「還沒有設定卡的新角色」
// 與「既有卡角色的重大新事實（狀態變化）」，全走提案制（§16）——card-create/fact-update，接受才建卡/加事實。
// 寧缺勿濫：不確定就不回報；沒有正文原句佐證（quote）的條目一律丟棄，同一致性審查站的演進閘門（§5）紀律。

const ExtractSchema = z
  .object({
    newCharacters: z.array(
      z.object({
        name: z.string().min(1),
        aliases: z.array(z.string()).default([]),
        facts: z.array(z.object({ text: z.string(), quote: z.string() }).strict()).default([]),
      }).strict(),
    ),
    newFacts: z.array(
      z.object({ cardTitle: z.string().min(1), text: z.string(), quote: z.string() }).strict(),
    ),
  })
  .strict();

const GEMINI_SCHEMA = {
  type: 'OBJECT',
  properties: {
    newCharacters: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' },
          aliases: { type: 'ARRAY', items: { type: 'STRING' } },
          facts: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: { text: { type: 'STRING' }, quote: { type: 'STRING' } },
              required: ['text', 'quote'],
            },
          },
        },
        required: ['name'],
      },
    },
    newFacts: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { cardTitle: { type: 'STRING' }, text: { type: 'STRING' }, quote: { type: 'STRING' } },
        required: ['cardTitle', 'text', 'quote'],
      },
    },
  },
  required: ['newCharacters', 'newFacts'],
};

export type ExtractCardsResult = { cardCreateProposalIds: string[]; factUpdateProposalIds: string[] };

/** 供路由端測試注入用的模組級 hook（fire-and-forget 呼叫拿不到參數位，同 codebase 沒有先例，
 * 這裡開一個最小測試邊界：測試可以 __setTestGen 換假模型、__lastRun 等最近一次呼叫跑完）。 */
let testGen: GenJsonFn | undefined;
export function __setTestGen(fn?: GenJsonFn): void { testGen = fn; }
let lastRun: Promise<ExtractCardsResult> | undefined;
export function __lastRun(): Promise<ExtractCardsResult> | undefined { return lastRun; }

export async function runExtractCards(x: {
  chapter: Chapter; newText: string; gen?: GenJsonFn;
}): Promise<ExtractCardsResult> {
  const existing = (
    await pool.query(
      `select id, title, aliases from cards where project_id=$1 and status <> 'archived'`,
      [x.chapter.project_id],
    )
  ).rows as { id: string; title: string; aliases: string[] }[];
  // 2026-07-14 老爹「新增的部分不會去重」事故：模型看不到卡上已有的事實 → 開倉救民被塞兩條。
  // 把「正文有提及的既有卡」的 active 事實列給模型，明令語意相同者不要再報。
  // 待審 card-create 的名字也算已知（連拍萃取不重複開卡，2026-07-14）
  const pendingNames = (
    await pool.query(
      `select payload from proposals where project_id=$1 and kind='card-create' and status='pending'`,
      [x.chapter.project_id],
    )
  ).rows.flatMap((r: any) => [r.payload?.name, ...(r.payload?.aliases ?? [])]).filter(Boolean);
  const mentioned = existing.filter((c) => [c.title, ...(c.aliases ?? [])].some((n) => n && x.newText.includes(n)));
  const factRows = mentioned.length ? (
    await pool.query(
      `select c.title, f.text from card_facts f join cards c on c.id=f.card_id
       where f.card_id = any($1) and f.status='active' order by c.title, f.sort_key`,
      [[...mentioned.map((c) => c.id)]],
    )
  ).rows as { title: string; text: string }[] : [];
  const knownFactsBlock = factRows.map((r) => `【${r.title}】${r.text}`).join('\n');

  const nameToId = new Map<string, string>();
  const knownNames = new Set<string>();
  for (const c of existing) {
    knownNames.add(c.title);
    nameToId.set(c.title, c.id);
    for (const a of c.aliases ?? []) { knownNames.add(a); nameToId.set(a, c.id); }
  }
  for (const n of pendingNames) knownNames.add(n); // 待審建卡提案的名字＝已知，不重複開
  const existingBlock = existing
    .map((c) => `- ${c.title}${(c.aliases ?? []).length ? `（別名：${c.aliases.join('、')}）` : ''}`)
    .join('\n') || '（無）';

  const system = [
    '你是小說設定卡管理員。讀一段剛入文的正文，找出兩種東西：',
    '(1) newCharacters＝正文裡有名字、但不在下面「既有設定卡」清單裡的新角色。',
    '(2) newFacts＝正文顯示「既有設定卡」角色發生重大狀態變化的新事實（離開／死亡／受傷／升職／立場改變等）。',
    '寧缺勿濫：不確定就不要回報。不要回報沒有名字的路人配角（例如「一名侍衛」「幾個士兵」）。',
    'newCharacters 的 name 用正文原名，aliases 列正文出現的其他稱呼（沒有就空陣列）；',
    'facts 只列正文明確交代、可直接摘句佐證的事實，每條必附 quote＝正文原句逐字抄（不可改寫、不可摘要）；沒把握就不要硬湊。',
    'newFacts 只回狀態變化型新事實，一樣要附 quote 逐字抄——正文只是「符合既定事實」的體現、舉例、補充細節，不算新事實，不要回報。',
    '下面會列出「這些角色卡上已有的事實」：語意相同或只是換句話說的，一律不要再報——重複比遺漏更糟。',
    '找不到就回空陣列，不要硬湊。只輸出合規 JSON，不要輸出解說或 markdown。',
  ].join('\n');
  const user = [
    `既有設定卡（下列角色不算新角色，不要重複建立）：\n${existingBlock}`,
    knownFactsBlock ? `這些角色卡上已有的事實（語意相同者不要再報）：\n${knownFactsBlock}` : '',
    `本章新入文正文：\n${x.newText}`,
  ].join('\n\n');

  const gen = x.gen ?? testGen ?? geminiGenerateJson;
  const models = await getModels();
  const raw = await gen({ system, user, model: models.checker, schema: GEMINI_SCHEMA });
  const parsed = ExtractSchema.safeParse(raw);
  if (!parsed.success) return { cardCreateProposalIds: [], factUpdateProposalIds: [] }; // 幻覺格式不採信，不炸

  const cardCreateProposalIds: string[] = [];
  for (const nc of parsed.data.newCharacters) {
    const name = nc.name.trim();
    if (!name) continue;
    if (knownNames.has(name) || nc.aliases.some((a) => knownNames.has(a))) continue; // 防模型仍幻覺撞既有卡
    knownNames.add(name); for (const a of nc.aliases) knownNames.add(a); // run 內去重：同次輸出同名變體只開一張
    const facts = nc.facts
      .map((f) => ({ text: f.text.trim(), quote: f.quote.trim() }))
      .filter((f) => f.text && f.quote); // 無引句不採信（同 §5 演進閘門紀律）
    const proposal = await createProposal({
      projectId: x.chapter.project_id, kind: 'card-create', targetType: 'chapter', targetId: x.chapter.id,
      payload: { name, aliases: nc.aliases, facts },
      author: 'gemini',
    });
    cardCreateProposalIds.push(proposal.id);
  }

  const factUpdateProposalIds: string[] = [];
  for (const nf of parsed.data.newFacts) {
    const text = nf.text.trim();
    const quote = nf.quote.trim();
    if (!text || !quote) continue; // 無引句不採信
    const cardId = nameToId.get(nf.cardTitle);
    if (!cardId) continue; // 幻覺卡名，不採信
    const fu = await createProposal({
      projectId: x.chapter.project_id, kind: 'fact-update', targetType: 'card', targetId: cardId,
      payload: {
        cardId, factId: null, newText: text,
        evidence: { kind: 'anchored', chapterId: x.chapter.id, quote },
        origin: 'extract-cards',
      },
      author: 'gemini',
    });
    factUpdateProposalIds.push(fu.id);
  }

  return { cardCreateProposalIds, factUpdateProposalIds };
}

/** 接受路由用的 fire-and-forget 入口：不 await、失敗只記 log，不拖 accept 的回應延遲。 */
export function fireExtractCards(x: { chapter: Chapter; newText: string }): void {
  const run = runExtractCards(x).catch((e) => {
    console.error('[extract-cards] 萃取失敗（不擋 accept）：', String(e?.message ?? e));
    return { cardCreateProposalIds: [], factUpdateProposalIds: [] };
  });
  lastRun = run;
}
