import { pool } from '@/lib/db';
import { getChapter, patchChapter, insertChapterAfter, type Chapter } from '@/lib/repos/chapters';
import { addFact } from '@/lib/repos/facts';

// §16 提案匣（文字類）：AI 永不直寫——一切生成落 proposals，接受才 apply。
// apply 走 patchChapter ＝ 自動 revisions 快照＋樂觀鎖。

export type Proposal = {
  id: string; project_id: string; kind: string; target_type: string; target_id: string;
  payload: any; author: string; status: string; at: string;
  checks: any; // SPEC_原子事實治理 §5：一致性審查結果（{findings,...} 或 {error,...}），未跑過＝null
};

export async function createProposal(x: {
  projectId: string; kind: 'text-append' | 'text-revision' | 'chapter-split' | 'fact-update'; targetId: string;
  targetType?: 'chapter' | 'card'; // fact-update（§6）target 是卡不是章；不傳＝沿用既有預設 'chapter'
  payload: any; author?: 'gemini' | 'claude';
}): Promise<Proposal> {
  const r = await pool.query(
    `insert into proposals(project_id, kind, target_type, target_id, payload, author)
     values($1,$2,$3,$4,$5::jsonb,$6) returning *`,
    [x.projectId, x.kind, x.targetType ?? 'chapter', x.targetId, JSON.stringify(x.payload), x.author ?? 'gemini'],
  );
  return r.rows[0];
}

/** force accept 硬約束矛盾時記錄放行者（§5：checks 記錄 overriddenBy:'user'，可回查誰放行的）。 */
export async function recordCheckOverride(id: string): Promise<void> {
  await pool.query(
    `update proposals set checks = coalesce(checks,'{}'::jsonb) || '{"overriddenBy":"user"}'::jsonb where id=$1`,
    [id],
  );
}

export async function getProposal(id: string): Promise<Proposal | null> {
  return (await pool.query(`select * from proposals where id=$1`, [id])).rows[0] ?? null;
}

export async function listProposals(projectId: string, status = 'pending'): Promise<Proposal[]> {
  return (
    await pool.query(`select * from proposals where project_id=$1 and status=$2 order by at desc`, [projectId, status])
  ).rows;
}

async function setStatus(id: string, status: string) {
  await pool.query(`update proposals set status=$2 where id=$1`, [id, status]);
}

export type ApplyResult = { ok: true } | { ok: false; reason: string };

/** 拆章 beat 合併（Plan 06 §8.1）：把 new_plot_points 插進對應「原拍編號」之後，再從 1 重編——
 *  最終編號在這裡做一次，model 只管內容重分配，不用管重編後的位置。 */
function mergeSplitBeats(
  beats: { no: number; summary: string }[],
  newPoints: { after_no: number; summary: string }[],
): { no: number; summary: string }[] {
  const sorted = [...beats].sort((a, b) => a.no - b.no);
  const out: { summary: string }[] = [];
  for (const b of sorted) {
    out.push({ summary: b.summary });
    for (const np of newPoints.filter((n) => n.after_no === b.no)) out.push({ summary: np.summary });
  }
  // after_no 沒對到本章任何拍（跨章邊界的新點）→ 附加章尾，不遺漏
  for (const np of newPoints) {
    if (!sorted.some((b) => b.no === np.after_no)) out.push({ summary: np.summary });
  }
  return out.map((b, i) => ({ no: i + 1, summary: b.summary }));
}

/** chapter-split applier（§20.7 kind 對等）：改本章＝chapter_a、insert-after 新章＝chapter_b。 */
async function applyChapterSplit(p: Proposal, ch: Chapter, id: string): Promise<ApplyResult> {
  if (ch.version !== p.payload.base_version) {
    await setStatus(id, 'conflict');
    return { ok: false, reason: 'stale_outline' };
  }

  const newPoints: { into: 'a' | 'b'; after_no: number; summary: string }[] = p.payload.new_plot_points ?? [];
  const beatsA = mergeSplitBeats(p.payload.chapter_a.beats, newPoints.filter((n) => n.into === 'a'));
  const beatsB = mergeSplitBeats(p.payload.chapter_b.beats, newPoints.filter((n) => n.into === 'b'));

  const rA = await patchChapter(
    p.target_id, ch.version,
    { title: p.payload.chapter_a.title, outlineMd: p.payload.chapter_a.outline, beats: beatsA },
    p.author,
  );
  if (!rA.ok) { await setStatus(id, 'conflict'); return { ok: false, reason: rA.reason }; }

  const chB = await insertChapterAfter(p.target_id, p.payload.chapter_b.title);
  if (!chB) return { ok: false, reason: 'insert_failed' };
  const rB = await patchChapter(
    chB.id, chB.version,
    { outlineMd: p.payload.chapter_b.outline, beats: beatsB },
    p.author,
  );
  if (!rB.ok) return { ok: false, reason: rB.reason };

  await setStatus(id, 'applied');
  return { ok: true };
}

/** fact-update applier（SPEC_原子事實治理 §6）：演進走提案，不直改卡——
 * 舊事實不刪不改，status='superseded'＋superseded_by 指向新事實；新事實入卡，evidence 帶
 * 正文錨定引句，tags 沿用舊條。superseded 事實 status 不再是 'active'，chunker／constraints
 * 選取本來就只收 active（lib/chunker.ts、getCardWithFacts 皆已濾），自動退出索引與約束包
 * ——不需額外程式碼。target_id 是卡不是章，故在 getChapter(p.target_id) 之前分流。 */
async function applyFactUpdate(p: Proposal, id: string): Promise<ApplyResult> {
  const { cardId, factId, newText, evidence } = p.payload as {
    cardId: string; factId: string | null; newText: string; evidence: any;
  };
  const oldFact = factId ? (await pool.query(`select * from card_facts where id=$1`, [factId])).rows[0] : null;
  if (factId && !oldFact) { await setStatus(id, 'conflict'); return { ok: false, reason: 'fact_gone' }; }

  const newFact = await addFact({ cardId, text: newText, tags: oldFact?.tags ?? [], evidence });
  if (oldFact) {
    await pool.query(
      `update card_facts set status='superseded', superseded_by=$2, version=version+1 where id=$1`,
      [factId, newFact.id],
    );
  }
  await setStatus(id, 'applied');
  return { ok: true };
}

/** 接受＝錨點 rebase（§16.3）：用「當下」章版本 apply；錨句不唯一→conflict 不硬套。 */
export async function acceptProposal(id: string): Promise<ApplyResult> {
  const p = await getProposal(id);
  if (!p) return { ok: false, reason: 'not_found' };
  if (p.status !== 'pending' && p.status !== 'conflict') return { ok: false, reason: `already_${p.status}` };

  if (p.kind === 'fact-update') return applyFactUpdate(p, id); // target 是卡，不查章

  const ch = await getChapter(p.target_id);
  if (!ch) return { ok: false, reason: 'chapter_gone' };

  if (p.kind === 'chapter-split') return applyChapterSplit(p, ch, id);

  let newBody: string;
  if (p.kind === 'text-append') {
    newBody = (ch.body_md ? ch.body_md.replace(/\s+$/, '') + '\n\n' : '') + p.payload.text;
  } else if (p.kind === 'text-revision') {
    const anchor: string = p.payload.anchor_quote;
    const first = ch.body_md.indexOf(anchor);
    if (first < 0) { await setStatus(id, 'conflict'); return { ok: false, reason: 'anchor_missing' }; }
    if (ch.body_md.indexOf(anchor, first + 1) >= 0) { await setStatus(id, 'conflict'); return { ok: false, reason: 'anchor_ambiguous' }; }
    newBody = ch.body_md.slice(0, first) + p.payload.replacement + ch.body_md.slice(first + anchor.length);
  } else {
    return { ok: false, reason: 'no_applier_for_kind' }; // §20.7 收發對等：查無 kind＝拒收
  }

  const r = await patchChapter(p.target_id, ch.version, { bodyMd: newBody }, p.author);
  if (!r.ok) { await setStatus(id, 'conflict'); return { ok: false, reason: r.reason }; }
  await setStatus(id, 'applied');
  return { ok: true };
}

export async function rejectProposal(id: string): Promise<void> {
  await setStatus(id, 'rejected');
}
