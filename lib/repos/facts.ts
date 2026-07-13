import { pool } from '@/lib/db';
import { between } from '@/lib/sort-key';
import type { Fact } from '@/lib/repos/cards';

async function tailSortKey(cardId: string): Promise<number | null> {
  const r = await pool.query(
    `select sort_key::float8 as k from card_facts where card_id=$1 and status='active' order by sort_key desc limit 1`,
    [cardId],
  );
  return r.rows[0]?.k ?? null;
}

export async function addFact(x: {
  cardId: string; text: string; tags?: string[]; evidence?: any; revealAtChapterId?: string | null;
}): Promise<Fact> {
  const key = between(await tailSortKey(x.cardId), null); // 預設加在尾端
  const r = await pool.query(
    `insert into card_facts(card_id, sort_key, text, tags, evidence, reveal_at_chapter_id)
     values($1,$2,$3,$4,$5::jsonb,$6) returning *`,
    [x.cardId, key, x.text, x.tags ?? [], JSON.stringify(x.evidence ?? { kind: 'manual' }), x.revealAtChapterId ?? null],
  );
  return r.rows[0];
}

export async function updateFact(
  id: string,
  patch: Partial<{ text: string; tags: string[]; revealAtChapterId: string | null }>,
): Promise<Fact | null> {
  const r = await pool.query(
    `update card_facts set
       text = coalesce($2, text), tags = coalesce($3, tags),
       reveal_at_chapter_id = case when $4 then $5::uuid else reveal_at_chapter_id end,
       version = version + 1
     where id=$1 returning *`,
    [id, patch.text ?? null, patch.tags ?? null, patch.revealAtChapterId !== undefined, patch.revealAtChapterId ?? null],
  );
  return r.rows[0] ?? null;
}

export async function archiveFact(id: string): Promise<void> {
  await pool.query(`update card_facts set status='archived', version=version+1 where id=$1`, [id]);
}

/** 拖排：afterFactId=null 表示移到最前。sort_key 取前後中點（分數鍵，永不重編）。 */
export async function reorderFact(id: string, afterFactId: string | null): Promise<Fact | null> {
  const cur = (await pool.query(`select card_id from card_facts where id=$1`, [id])).rows[0];
  if (!cur) return null;
  let prev: number | null = null;
  let next: number | null = null;
  if (afterFactId) {
    const a = (await pool.query(`select card_id, sort_key::float8 as k from card_facts where id=$1`, [afterFactId])).rows[0];
    if (!a || a.card_id !== cur.card_id) return null; // 錨必須同卡
    prev = a.k;
    next = (
      await pool.query(
        `select sort_key::float8 as k from card_facts
         where card_id=$1 and status='active' and sort_key > $2 and id <> $3 order by sort_key limit 1`,
        [cur.card_id, prev, id],
      )
    ).rows[0]?.k ?? null;
  } else {
    next = (
      await pool.query(
        `select sort_key::float8 as k from card_facts where card_id=$1 and status='active' and id <> $2 order by sort_key limit 1`,
        [cur.card_id, id],
      )
    ).rows[0]?.k ?? null;
  }
  const r = await pool.query(`update card_facts set sort_key=$2, version=version+1 where id=$1 returning *`, [
    id, between(prev, next),
  ]);
  return r.rows[0];
}

/** 搬卡（管家「歸」的手動最小單位）：移到目標卡尾端。 */
export async function moveFact(id: string, toCardId: string): Promise<Fact | null> {
  const key = between(await tailSortKey(toCardId), null);
  const r = await pool.query(
    `update card_facts set card_id=$2, sort_key=$3, version=version+1 where id=$1 returning *`,
    [id, toCardId, key],
  );
  return r.rows[0] ?? null;
}
