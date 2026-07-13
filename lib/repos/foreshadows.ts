import { pool } from '@/lib/db';

// 伏筆帳本（Plan 07A / SPEC §? F-1~F-4）：埋（plant）→ 收（payoff）全生命週期。
// computed_status 由 SQL 現算＝真相來源；status 欄只作背景同步（供簡單查詢/舊路徑相容），不可信賴其即時性。

export type Foreshadow = {
  id: string; project_id: string; name: string; truth_md: string;
  event_id: string | null; payoff_chapter_id: string | null; status: string;
};
export type ForeshadowRef = {
  foreshadow_id: string; chapter_id: string; beat_no: number; kind: 'plant' | 'payoff'; excerpt: string;
};

export async function createForeshadow(x: {
  projectId: string; name: string; truthMd?: string; payoffChapterId?: string | null;
}): Promise<Foreshadow> {
  const r = await pool.query(
    `insert into foreshadows(project_id, name, truth_md, payoff_chapter_id) values($1,$2,$3,$4) returning *`,
    [x.projectId, x.name, x.truthMd ?? '', x.payoffChapterId ?? null],
  );
  return r.rows[0];
}

/** 清單含現算狀態（SQL 算，不吃 persisted status）：planned/planted/paid/orphan（收無埋 或 回收章已封存）。 */
export async function listForeshadows(
  projectId: string,
): Promise<(Foreshadow & { plants: number; computed_status: 'planned' | 'planted' | 'paid' | 'orphan' })[]> {
  return (
    await pool.query(
      `select f.*, coalesce(pr.plants,0)::int as plants,
         case
           when coalesce(pr.payoffs,0) > 0 and coalesce(pr.plants,0) = 0 then 'orphan'
           when f.payoff_chapter_id is not null and tc.status = 'archived' then 'orphan'
           when coalesce(pr.payoffs,0) > 0 then 'paid'
           when coalesce(pr.plants,0) > 0 then 'planted'
           else 'planned'
         end as computed_status
       from foreshadows f
       left join (
         select foreshadow_id,
           count(*) filter (where kind='plant') as plants,
           count(*) filter (where kind='payoff') as payoffs
         from foreshadow_refs group by foreshadow_id
       ) pr on pr.foreshadow_id = f.id
       left join chapters tc on tc.id = f.payoff_chapter_id
       where f.project_id=$1 and f.status <> 'archived'
       order by f.name`,
      [projectId],
    )
  ).rows;
}

export async function updateForeshadow(
  id: string,
  patch: Partial<{ name: string; truthMd: string; payoffChapterId: string | null }>,
): Promise<Foreshadow | null> {
  const r = await pool.query(
    `update foreshadows set
       name = coalesce($2, name), truth_md = coalesce($3, truth_md),
       payoff_chapter_id = case when $4 then $5::uuid else payoff_chapter_id end
     where id=$1 returning *`,
    [id, patch.name ?? null, patch.truthMd ?? null, patch.payoffChapterId !== undefined, patch.payoffChapterId ?? null],
  );
  if (!r.rows[0]) return null;
  await syncStatus(id); // 換回收章可能改變孤兒判定（目標章封存）
  return (await pool.query(`select * from foreshadows where id=$1`, [id])).rows[0];
}

export async function archiveForeshadow(id: string): Promise<void> {
  await pool.query(`update foreshadows set status='archived' where id=$1`, [id]);
}

/** 加一筆埋點/回收點；同錨（伏筆+章+kind+拍）重複加＝覆蓋摘錄，不重複造列。 */
export async function addRef(x: {
  foreshadowId: string; chapterId: string; beatNo?: number; kind: 'plant' | 'payoff'; excerpt?: string;
}): Promise<ForeshadowRef> {
  const r = await pool.query(
    `insert into foreshadow_refs(foreshadow_id, chapter_id, beat_no, kind, excerpt)
     values($1,$2,$3,$4,$5)
     on conflict (foreshadow_id, chapter_id, kind, beat_no) do update set excerpt=excluded.excerpt
     returning *`,
    [x.foreshadowId, x.chapterId, x.beatNo ?? 0, x.kind, x.excerpt ?? ''],
  );
  await syncStatus(x.foreshadowId);
  return r.rows[0];
}

/** 移除埋點/回收點：beatNo 省略＝同章同 kind 全刪（UI 精準刪除仍應帶 beatNo）。 */
export async function removeRef(
  foreshadowId: string, chapterId: string, kind: 'plant' | 'payoff', beatNo?: number,
): Promise<void> {
  if (beatNo !== undefined) {
    await pool.query(
      `delete from foreshadow_refs where foreshadow_id=$1 and chapter_id=$2 and kind=$3 and beat_no=$4`,
      [foreshadowId, chapterId, kind, beatNo],
    );
  } else {
    await pool.query(
      `delete from foreshadow_refs where foreshadow_id=$1 and chapter_id=$2 and kind=$3`,
      [foreshadowId, chapterId, kind],
    );
  }
  await syncStatus(foreshadowId);
}

/** 寫作頁側欄用：某章綁的全部埋點/回收點，帶伏筆名＋真相供作者參考。 */
export async function listRefsByChapter(
  chapterId: string,
): Promise<(ForeshadowRef & { name: string; truth_md: string })[]> {
  return (
    await pool.query(
      `select r.*, f.name, f.truth_md
       from foreshadow_refs r join foreshadows f on f.id = r.foreshadow_id
       where r.chapter_id=$1 order by r.beat_no, r.kind`,
      [chapterId],
    )
  ).rows;
}

/** 帳本 UI 展開一列用：某伏筆的全部埋點/回收點。 */
export async function listRefsByForeshadow(foreshadowId: string): Promise<ForeshadowRef[]> {
  return (
    await pool.query(
      `select * from foreshadow_refs where foreshadow_id=$1 order by chapter_id, beat_no, kind`,
      [foreshadowId],
    )
  ).rows;
}

/** 把 persisted status 欄同步到跟 listForeshadows 一致的現算值（背景同步，非真相來源）。 */
async function syncStatus(foreshadowId: string): Promise<void> {
  const r = await pool.query(
    `select f.payoff_chapter_id, tc.status as target_status,
       count(*) filter (where fr.kind='plant') as plants,
       count(*) filter (where fr.kind='payoff') as payoffs
     from foreshadows f
     left join foreshadow_refs fr on fr.foreshadow_id=f.id
     left join chapters tc on tc.id=f.payoff_chapter_id
     where f.id=$1
     group by f.id, f.payoff_chapter_id, tc.status`,
    [foreshadowId],
  );
  const row = r.rows[0];
  if (!row) return;
  const plants = Number(row.plants);
  const payoffs = Number(row.payoffs);
  let status: string;
  if (payoffs > 0 && plants === 0) status = 'orphan';
  else if (row.payoff_chapter_id && row.target_status === 'archived') status = 'orphan';
  else if (payoffs > 0) status = 'paid';
  else if (plants > 0) status = 'planted';
  else status = 'planned';
  await pool.query(`update foreshadows set status=$2 where id=$1`, [foreshadowId, status]);
}
