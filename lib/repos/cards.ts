import { pool } from '@/lib/db';

export const CARD_TYPES = ['character', 'object', 'faction', 'location', 'term', 'lore', 'rule', 'style'] as const;
export type CardType = (typeof CARD_TYPES)[number];

export type Card = {
  id: string; project_id: string; type: CardType; title: string;
  aliases: string[]; parent_card_id: string | null; fields: any; notes_md: string;
  tags: string[]; status: 'draft' | 'canon' | 'archived';
  reveal_at_chapter_id: string | null; version: number;
};

export async function createCard(x: {
  projectId: string; type: CardType; title: string;
  aliases?: string[]; parentCardId?: string | null; notesMd?: string;
}): Promise<Card> {
  const r = await pool.query(
    `insert into cards(project_id, type, title, aliases, parent_card_id, notes_md)
     values($1,$2,$3,$4,$5,$6) returning *`,
    [x.projectId, x.type, x.title, x.aliases ?? [], x.parentCardId ?? null, x.notesMd ?? ''],
  );
  return r.rows[0];
}

export async function listCards(projectId: string, f?: { type?: string; q?: string; status?: string }): Promise<(Card & { fact_count: number })[]> {
  const cond: string[] = ['c.project_id=$1'];
  const args: any[] = [projectId];
  // 預設不含封存（封存不刪除，要看要明指 status=archived）
  if (f?.status) { args.push(f.status); cond.push(`c.status=$${args.length}`); }
  else cond.push(`c.status <> 'archived'`);
  if (f?.type) { args.push(f.type); cond.push(`c.type=$${args.length}`); }
  if (f?.q) {
    args.push(`%${f.q}%`);
    // 搜正名/別名/事實條文字（C-6）
    cond.push(`(c.title ilike $${args.length} or exists(select 1 from unnest(c.aliases) a where a ilike $${args.length})
      or exists(select 1 from card_facts cf where cf.card_id=c.id and cf.status='active' and cf.text ilike $${args.length}))`);
  }
  const r = await pool.query(
    `select c.*, (select count(*)::int from card_facts cf where cf.card_id=c.id and cf.status='active') as fact_count
     from cards c where ${cond.join(' and ')} order by c.type, c.title`,
    args,
  );
  return r.rows;
}

export type Fact = {
  id: string; card_id: string; sort_key: string; text: string; tags: string[];
  evidence: any; reveal_at_chapter_id: string | null; status: string; version: number;
};

export async function getCardWithFacts(id: string): Promise<(Card & { facts: Fact[] }) | null> {
  const c = (await pool.query(`select * from cards where id=$1`, [id])).rows[0];
  if (!c) return null;
  const facts = (
    await pool.query(`select * from card_facts where card_id=$1 and status='active' order by sort_key`, [id])
  ).rows;
  return { ...c, facts };
}

/** PATCH meta（title/aliases/tags/type/status/parent/notes/隱線）＝先照 C-3 快照舊版再更新。 */
export async function updateCard(
  id: string,
  patch: Partial<{ title: string; aliases: string[]; tags: string[]; type: CardType;
    status: 'draft' | 'canon'; parentCardId: string | null; notesMd: string; revealAtChapterId: string | null;
    fields: Record<string, unknown> }>, // fields：星級等附加屬性（2026-07-14 老爹拍星級）
  author = 'user',
): Promise<Card | null> {
  const cur = await getCardWithFacts(id);
  if (!cur) return null;
  await pool.query(
    `insert into card_versions(card_id, version, snapshot, author)
     values($1,$2,$3::jsonb,$4) on conflict do nothing`,
    [id, cur.version, JSON.stringify(cur), author],
  );
  const r = await pool.query(
    `update cards set
       title = coalesce($2, title), aliases = coalesce($3, aliases), tags = coalesce($4, tags),
       type = coalesce($5, type), status = coalesce($6, status),
       parent_card_id = case when $7 then $8::uuid else parent_card_id end,
       notes_md = coalesce($9, notes_md),
       reveal_at_chapter_id = case when $10 then $11::uuid else reveal_at_chapter_id end,
       fields = coalesce($12::jsonb, fields),
       version = version + 1
     where id=$1 returning *`,
    [id, patch.title ?? null, patch.aliases ?? null, patch.tags ?? null, patch.type ?? null,
     patch.status ?? null, patch.parentCardId !== undefined, patch.parentCardId ?? null,
     patch.notesMd ?? null, patch.revealAtChapterId !== undefined, patch.revealAtChapterId ?? null,
     patch.fields ? JSON.stringify(patch.fields) : null],
  );
  return r.rows[0];
}

export async function archiveCard(id: string): Promise<void> {
  await pool.query(`update cards set status='archived', version=version+1 where id=$1`, [id]);
}

export async function listCardVersions(id: string) {
  return (await pool.query(`select version, author, at from card_versions where card_id=$1 order by version desc`, [id])).rows;
}
