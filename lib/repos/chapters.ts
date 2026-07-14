import { pool } from '@/lib/db';
import { between } from '@/lib/sort-key';
import { detectDrift } from '@/lib/drift';

// 章（S-2/S-3）：sort_key 排序、顯示章號動態算（row_number）、樂觀鎖 version、beats jsonb。
// recap＝拍後摘要（衍生資料，accept 後背景 LLM 生成，見 lib/beat-recap.ts）：不算作者改動，
// patchChapter 比對變動時要剝掉（見 stripDerivedBeatFields），否則背景寫入會被誤判成「拍變了」。
export type Beat = { no: number; summary: string; scene?: string; card_refs?: string[]; tags?: string[]; recap?: string };
export type Chapter = {
  id: string; project_id: string; volume_id: string | null; sort_key: string;
  title: string; outline_md: string; beats: Beat[]; body_md: string;
  status: 'outline' | 'draft' | 'revising' | 'final' | 'archived';
  version: number; flags: any; display_no?: number; body_chars?: number;
};

async function tailKey(projectId: string): Promise<number | null> {
  const r = await pool.query(
    `select sort_key::float8 as k from chapters where project_id=$1 and status<>'archived' order by sort_key desc limit 1`,
    [projectId],
  );
  return r.rows[0]?.k ?? null;
}

export async function createChapter(x: { projectId: string; volumeId?: string | null; title?: string }): Promise<Chapter> {
  const r = await pool.query(
    `insert into chapters(project_id, volume_id, sort_key, title) values($1,$2,$3,$4) returning *`,
    [x.projectId, x.volumeId ?? null, between(await tailKey(x.projectId), null), x.title ?? ''],
  );
  return r.rows[0];
}

/** 插章（§8）：sort_key 取目標章與下一章中點；顯示章號全書自動位移、ID 引用不動。 */
export async function insertChapterAfter(afterId: string, title = ''): Promise<Chapter | null> {
  const a = (await pool.query(`select project_id, volume_id, sort_key::float8 as k from chapters where id=$1`, [afterId])).rows[0];
  if (!a) return null;
  const next = (
    await pool.query(
      `select sort_key::float8 as k from chapters where project_id=$1 and status<>'archived' and sort_key>$2 order by sort_key limit 1`,
      [a.project_id, a.k],
    )
  ).rows[0]?.k ?? null;
  const r = await pool.query(
    `insert into chapters(project_id, volume_id, sort_key, title) values($1,$2,$3,$4) returning *`,
    [a.project_id, a.volume_id, between(a.k, next), title],
  );
  return r.rows[0];
}

/** 清單含動態顯示章號（S-3：顯示號＝排序位置，內部引用一律 ID）。
 * status 省略＝預設排除封存（行為不變）；status='archived' 只看封存章（供復原前檢視，API Gap 1）。 */
export async function listChapters(projectId: string, status?: string): Promise<Chapter[]> {
  const cond = status ? `status=$2` : `status<>'archived'`;
  const args = status ? [projectId, status] : [projectId];
  return (
    await pool.query(
      `select *, char_length(body_md) as body_chars, row_number() over (order by sort_key)::int as display_no
       from chapters where project_id=$1 and ${cond} order by sort_key`,
      args,
    )
  ).rows;
}

/** 閱讀視圖專用（純顯示層）：只取 id/title/body_md 供前端自動重切話，不進 listChapters 既有查詢（避免結構頁 payload 混用）。 */
export async function listChapterBodies(projectId: string): Promise<{ id: string; title: string; body_md: string }[]> {
  return (
    await pool.query(
      `select id, title, body_md from chapters where project_id=$1 and status<>'archived' order by sort_key`,
      [projectId],
    )
  ).rows;
}

export async function getChapter(id: string): Promise<Chapter | null> {
  return (await pool.query(`select * from chapters where id=$1`, [id])).rows[0] ?? null;
}

export type PatchResult = { ok: true; chapter: Chapter } | { ok: false; reason: 'not_found' | 'conflict' | 'final_locked'; current?: Chapter };

type ChapterPatch = Partial<{
  title: string; outlineMd: string; beats: Beat[]; bodyMd: string; status: string; volumeId: string | null;
  flags: Record<string, unknown>; // S1 大綱閘門：目前只用 { outline_confirmed }（契約鎖在 contracts/chapters.ts）
}>;

/** 剝掉 beats 裡的衍生欄位（目前只有 recap）再比較——背景生成的拍後摘要不是作者改動。 */
function stripDerivedBeatFields(beats: Beat[] | undefined): Omit<Beat, 'recap'>[] {
  return (beats ?? []).map(({ recap, ...rest }) => rest);
}

/** 判斷 patch 對 cur 是否無實質變動（避免 autosave blur 無腦洗版本歷史）。 */
function isNoopPatch(cur: Chapter, patch: ChapterPatch): boolean {
  if (patch.title !== undefined && patch.title !== cur.title) return false;
  if (patch.outlineMd !== undefined && patch.outlineMd !== cur.outline_md) return false;
  if (patch.beats !== undefined && JSON.stringify(stripDerivedBeatFields(patch.beats)) !== JSON.stringify(stripDerivedBeatFields(cur.beats))) return false;
  if (patch.bodyMd !== undefined && patch.bodyMd !== cur.body_md) return false;
  if (patch.status !== undefined && patch.status !== cur.status) return false;
  if (patch.volumeId !== undefined && patch.volumeId !== cur.volume_id) return false;
  if (patch.flags !== undefined && JSON.stringify({ ...cur.flags, ...patch.flags }) !== JSON.stringify(cur.flags ?? {})) return false;
  return true;
}

/** PATCH 帶樂觀鎖（API-2）：baseVersion 不符回 conflict；final 章鎖改（S-7，先解鎖）。
 * 任何有效欄位變動（title/outline/beats/body/status/volume）都存整章快照（E-6 修正：
 * 舊版只在 body 變動時存快照，beats-only 改版完全沒歷史可還原）。無變動 = 不洗版本。 */
export async function patchChapter(
  id: string,
  baseVersion: number,
  patch: ChapterPatch,
  author = 'user',
): Promise<PatchResult> {
  const cur = await getChapter(id);
  if (!cur) return { ok: false, reason: 'not_found' };
  if (cur.status === 'final' && patch.status === undefined) return { ok: false, reason: 'final_locked', current: cur };
  if (cur.version !== baseVersion) return { ok: false, reason: 'conflict', current: cur };
  if (isNoopPatch(cur, patch)) return { ok: true, chapter: cur };

  // S1 大綱閘門（SPEC §3）：beats / outline_md 真的變了、且原本已確認 → 程式自動撤銷確認（改了就要重新確認）。
  // recap（拍後摘要）剝掉再比——背景生成不算「拍變了」，不該觸發撤銷確認。
  const beatsChanged = patch.beats !== undefined && JSON.stringify(stripDerivedBeatFields(patch.beats)) !== JSON.stringify(stripDerivedBeatFields(cur.beats));
  const outlineChanged = patch.outlineMd !== undefined && patch.outlineMd !== cur.outline_md;
  let newFlags: Record<string, unknown> = { ...(cur.flags ?? {}), ...(patch.flags ?? {}) };
  if ((beatsChanged || outlineChanged) && cur.flags?.outline_confirmed === true) {
    newFlags = { ...newFlags, outline_confirmed: false };
  }

  const snapshot = JSON.stringify({
    title: cur.title, outline_md: cur.outline_md, beats: cur.beats,
    body_md: cur.body_md, status: cur.status, volume_id: cur.volume_id,
  });
  await pool.query(
    `insert into revisions(chapter_id, author, kind, base_version, snapshot_body, snapshot) values($1,$2,'edit',$3,$4,$5::jsonb)`,
    [id, author, cur.version, cur.body_md, snapshot],
  );
  const r = await pool.query(
    `update chapters set
       title = coalesce($3, title), outline_md = coalesce($4, outline_md),
       beats = coalesce($5::jsonb, beats), body_md = coalesce($6, body_md),
       status = coalesce($7, status),
       volume_id = case when $8 then $9::uuid else volume_id end,
       flags = $10::jsonb,
       version = version + 1
     where id=$1 and version=$2 returning *`,
    [id, baseVersion, patch.title ?? null, patch.outlineMd ?? null,
     patch.beats ? JSON.stringify(patch.beats) : null, patch.bodyMd ?? null,
     patch.status ?? null, patch.volumeId !== undefined, patch.volumeId ?? null,
     JSON.stringify(newFlags)],
  );
  if (!r.rows[0]) return { ok: false, reason: 'conflict', current: (await getChapter(id))! }; // 併發搶先
  // S5 漂移偵測（SPEC §8）：body_md 真的變了才掃，純程式零模型費，不擋 patch 成功與否。
  if (patch.bodyMd !== undefined && patch.bodyMd !== cur.body_md) {
    await detectDrift(cur.project_id, id, r.rows[0].body_md);
  }
  return { ok: true, chapter: r.rows[0] };
}

/** 拍後摘要寫入（beat-recap 背景任務用）：純 SQL 在 beats jsonb 陣列內定位 no 改單一鍵，
 * 不走 patchChapter——不推 version、不動 flags/outline_confirmed、不存 revision 快照
 * （衍生資料，不是作者內容變動）。找不到對應 no 的拍＝原陣列不變（jsonb_agg 逐一比對後原樣輸出）。 */
export async function setBeatRecap(chapterId: string, beatNo: number, recap: string): Promise<void> {
  await pool.query(
    `update chapters set beats = (
       select jsonb_agg(case when (elem->>'no')::int = $2 then elem || jsonb_build_object('recap', $3::text) else elem end)
       from jsonb_array_elements(beats) as elem
     ) where id=$1`,
    [chapterId, beatNo, recap],
  );
}

export async function archiveChapter(id: string): Promise<void> {
  await pool.query(`update chapters set status='archived', version=version+1 where id=$1`, [id]);
}

/** 封存復原（API Gap 1）：專用端點而非放寬 PATCH status enum，避免誤 patch 順手封存。回 draft 供再編。 */
export async function unarchiveChapter(id: string): Promise<Chapter | null> {
  const r = await pool.query(
    `update chapters set status='draft', version=version+1 where id=$1 and status='archived' returning *`,
    [id],
  );
  return r.rows[0] ?? null;
}

/** 拖排（同書內）：afterChapterId=null 移最前；可同時換卷。 */
export async function reorderChapter(id: string, afterChapterId: string | null, volumeId?: string | null): Promise<Chapter | null> {
  const cur = (await pool.query(`select project_id from chapters where id=$1`, [id])).rows[0];
  if (!cur) return null;
  let prev: number | null = null;
  let next: number | null = null;
  if (afterChapterId) {
    const a = (
      await pool.query(`select project_id, sort_key::float8 as k from chapters where id=$1`, [afterChapterId])
    ).rows[0];
    if (!a || a.project_id !== cur.project_id) return null;
    prev = a.k;
    next = (
      await pool.query(
        `select sort_key::float8 as k from chapters
         where project_id=$1 and status<>'archived' and sort_key>$2 and id<>$3 order by sort_key limit 1`,
        [cur.project_id, prev, id],
      )
    ).rows[0]?.k ?? null;
  } else {
    next = (
      await pool.query(
        `select sort_key::float8 as k from chapters where project_id=$1 and status<>'archived' and id<>$2 order by sort_key limit 1`,
        [cur.project_id, id],
      )
    ).rows[0]?.k ?? null;
  }
  const r = await pool.query(
    `update chapters set sort_key=$2, volume_id = case when $3 then $4::uuid else volume_id end, version=version+1
     where id=$1 returning *`,
    [id, between(prev, next), volumeId !== undefined, volumeId ?? null],
  );
  return r.rows[0];
}
