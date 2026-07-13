import { pool } from '@/lib/db';
import { collectChunks } from '@/lib/chunker';
import { geminiEmbed, type Embedder } from '@/lib/gemini';

// R-3 增量索引 ＋ R-4 三路混合檢索（向量＋pg_trgm＋tag 精撈，配額合併、分數透明）。

const toVec = (v: number[]) => `[${v.join(',')}]`;

export async function reindexProject(
  projectId: string,
  embedder: Embedder = geminiEmbed,
): Promise<{ added: number; updated: number; removed: number; total: number }> {
  const want = await collectChunks(projectId);
  const have = (
    await pool.query(`select id, source_type, source_id, chunk_no, hash from chunks where project_id=$1`, [projectId])
  ).rows;
  const keyOf = (r: any) => `${r.source_type}:${r.source_id}:${r.chunk_no}`;
  const haveMap = new Map(have.map((r) => [keyOf(r), r]));
  const wantKeys = new Set(want.map(keyOf));

  // 消失的刪掉（封存/刪除的來源退出索引）
  const toRemove = have.filter((r) => !wantKeys.has(keyOf(r)));
  if (toRemove.length)
    await pool.query(`delete from chunks where id = any($1)`, [[...toRemove.map((r) => r.id)]]);

  // 新增或 hash 變更的才重算（增量）
  const dirty = want.filter((w) => haveMap.get(keyOf(w))?.hash !== w.hash);
  let added = 0, updated = 0;
  if (dirty.length) {
    const vecs = await embedder(dirty.map((d) => d.text));
    for (let i = 0; i < dirty.length; i++) {
      const d = dirty[i];
      const exists = haveMap.get(keyOf(d));
      if (exists) {
        await pool.query(`update chunks set text=$2, hash=$3, embedding=$4::vector, meta=$5::jsonb where id=$1`, [
          exists.id, d.text, d.hash, toVec(vecs[i]), JSON.stringify(d.meta),
        ]);
        updated++;
      } else {
        await pool.query(
          `insert into chunks(project_id, source_type, source_id, chunk_no, text, hash, embedding, meta)
           values($1,$2,$3,$4,$5,$6,$7::vector,$8::jsonb)`,
          [projectId, d.source_type, d.source_id, d.chunk_no, d.text, d.hash, toVec(vecs[i]), JSON.stringify(d.meta)],
        );
        added++;
      }
    }
  }
  // tag 字典使用計數刷新（C-2.2）
  await pool.query(`delete from fact_tags where project_id=$1`, [projectId]);
  await pool.query(
    `insert into fact_tags(project_id, tag, usage_count)
     select c.project_id, t.tag, count(*) from card_facts f
       join cards c on c.id=f.card_id, unnest(f.tags) as t(tag)
     where c.project_id=$1 and f.status='active' group by c.project_id, t.tag`,
    [projectId],
  );
  return { added, updated, removed: toRemove.length, total: want.length };
}

export type SearchHit = {
  text: string; source_type: string; source_id: string; meta: any;
  vscore: number | null; kscore: number | null; via: string[];
};

/** R-4 三路檢索：quotas＝{card:6, chapter:4, ref:2}＋tag 撈另計 ≤8。 */
export async function searchProject(
  projectId: string,
  opts: { q?: string; tags?: string[]; embedder?: Embedder },
): Promise<SearchHit[]> {
  const hits = new Map<string, SearchHit>();
  const put = (row: any, via: string, vscore: number | null = null, kscore: number | null = null) => {
    const k = row.id;
    const cur = hits.get(k);
    if (cur) { cur.via.push(via); cur.vscore = cur.vscore ?? vscore; cur.kscore = cur.kscore ?? kscore; return; }
    hits.set(k, { text: row.text, source_type: row.source_type, source_id: row.source_id, meta: row.meta, vscore, kscore, via: [via] });
  };

  // 配額（R-4：canon 卡≤6、章≤4、參考≤2）；entity 命中先佔卡配額，交給後面向量／關鍵詞頻道接續算
  const quota: Record<string, number> = { card: 6, chapter: 4, ref: 2 };
  const used: Record<string, number> = { card: 0, chapter: 0, ref: 0 };

  // ① entity 頻道（最高優先，卡名/別名整串出現在查詢裡＝該卡的事實條直接撈進來，不被文風卡等泛向量命中蓋過）
  if (opts.q?.trim()) {
    const cardRows = (
      await pool.query(`select id, title, aliases from cards where project_id=$1 and status='canon'`, [projectId])
    ).rows;
    const matched = cardRows
      .filter((c: any) => [c.title, ...(c.aliases ?? [])].some((name: string) => name && opts.q!.includes(name)))
      // 較長的卡名/別名先撈，避免短名（如「玉」）搶走本該屬於長名（如「玉帝」）的配額
      .sort((a: any, b: any) => {
        const longest = (c: any) => Math.max(c.title.length, ...(c.aliases ?? []).map((n: string) => n.length));
        return longest(b) - longest(a);
      });
    for (const c of matched) {
      if (used.card >= quota.card) break;
      const r = await pool.query(
        `select * from chunks where project_id=$1 and source_type='card' and source_id=$2 order by chunk_no limit 6`,
        [projectId, c.id],
      );
      for (const row of r.rows) {
        if (used.card >= quota.card) break;
        if (!hits.has(row.id)) used.card++;
        put(row, 'entity');
      }
    }
  }

  // ② tag 精撈（跨卡整組，配額 8）
  if (opts.tags?.length) {
    const r = await pool.query(
      `select * from chunks where project_id=$1 and source_type='card' and meta->'tags' ?| $2 limit 8`,
      [projectId, opts.tags],
    );
    r.rows.forEach((row) => put(row, 'tag'));
  }

  if (opts.q?.trim()) {
    // ③ 向量
    const vec = toVec((await (opts.embedder ?? geminiEmbed)([opts.q]))[0]);
    const v = await pool.query(
      `select *, 1 - (embedding <=> $2::vector) as vscore from chunks
       where project_id=$1 and embedding is not null order by embedding <=> $2::vector limit 20`,
      [projectId, vec],
    );
    // ④ 關鍵詞 trgm
    const k = await pool.query(
      `select *, similarity(text, $2) as kscore from chunks
       where project_id=$1 and text % $2 order by similarity(text, $2) desc limit 10`,
      [projectId, opts.q],
    );
    for (const row of [...v.rows, ...k.rows]) {
      const t = row.source_type;
      if (hits.has(row.id)) { put(row, row.vscore != null ? 'vector' : 'keyword', row.vscore, row.kscore); continue; }
      if (used[t] >= (quota[t] ?? 2)) continue;
      used[t]++;
      put(row, row.vscore != null ? 'vector' : 'keyword', row.vscore ?? null, row.kscore ?? null);
    }
  }
  return [...hits.values()];
}
