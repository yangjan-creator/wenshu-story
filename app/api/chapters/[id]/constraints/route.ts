import { pool } from '@/lib/db';
import { guard } from '@/lib/auth';
import { uuidOr400, notFound } from '@/lib/api-utils';
import { getChapter } from '@/lib/repos/chapters';
import { getCardWithFacts } from '@/lib/repos/cards';
import { matchCardsByName, selectFacts, unionCardRefs } from '@/lib/constraints';

type Ctx = { params: Promise<{ id: string }> };

// SPEC_原子事實治理 §4 約束包 API：「所有作者都吃同一份 PROMPT」——事實選取與 assembler 共用
// lib/constraints.ts 單一實作。gated=true 的事實只給 hint，不給內文（隱線不外洩，連約束包都不洩）。
export async function GET(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const ch = await getChapter(id);
  if (!ch) return notFound('章');

  // 2026-07-12 事故修：取卡＝明掛 refs ∪ 名字/別名比對——拍沒掛 refs 也吃得到事實（同 consistency-check）
  const beatTexts = (ch.beats ?? []).map((b: any) => b?.summary ?? '');
  const cardIds = [
    ...unionCardRefs(ch.beats ?? []),
    ...(await matchCardsByName(ch.project_id, [ch.title, ch.outline_md, ...beatTexts])),
  ];
  const gated = await selectFacts(cardIds, ch.sort_key);
  const facts = gated.filter((f) => !f.gated).map((f) => ({
    factId: f.factId, cardId: f.cardId, card: f.card, type: f.type,
    text: f.text, tags: f.tags, tier: f.tier, gated: false,
  }));
  const forbidden = gated.filter((f) => f.gated).map((f) => ({
    factId: f.factId, card: f.card, hint: '身分揭曉類', revealAt: f.revealAtTitle, rule: '本章前不可明寫',
  }));

  const styleCards = await pool.query(
    `select id from cards where project_id=$1 and type='style' and status='canon'`,
    [ch.project_id],
  );
  const style: string[] = [];
  for (const row of styleCards.rows) {
    const card = await getCardWithFacts(row.id);
    if (!card) continue;
    for (const f of card.facts) style.push(f.text);
  }

  return Response.json({
    data: {
      chapter: { id: ch.id, title: ch.title, outline_confirmed: !!ch.flags?.outline_confirmed },
      beats: (ch.beats ?? []).map((b) => ({ no: b.no, summary: b.summary })),
      facts, forbidden, style,
    },
  });
}
