import { getJob, setRunning, updateProgress, finishJob } from '@/lib/repos/jobs';
import { getChapter, listChapters } from '@/lib/repos/chapters';
import { draftBeat } from '@/lib/modes/draft-beat';
import type { GenFn, Embedder } from '@/lib/gemini';

// batch-draft：M1 簡版佇列，一個 job 依序把多拍分別跑 draftBeat；單拍失敗不中斷整批（§20.7 精神：
// 收發對等——查無這一拍也是一種明確結果，落 result.errors，不吞不擋其他拍）。
const MAX_BEATS = 10;

export async function runBatchDraft(x: { jobId: string; gen?: GenFn; embedder?: Embedder }): Promise<void> {
  const job = await getJob(x.jobId);
  if (!job || job.kind !== 'batch-draft') return;

  const { chapterId, beatNos } = job.params as { chapterId: string; beatNos: number[] };
  if (!Array.isArray(beatNos) || beatNos.length === 0 || beatNos.length > MAX_BEATS) {
    await finishJob(x.jobId, 'failed', { reason: `beatNos 超過上限（1~${MAX_BEATS} 拍）` });
    return;
  }

  // S1 大綱閘門（SPEC §3）：batch-draft 與 draft-beat 同受閘門管，未確認整批直接失敗，不逐拍嘗試。
  const chapter0 = await getChapter(chapterId);
  if (!chapter0) {
    await finishJob(x.jobId, 'failed', { reason: 'chapter_gone' });
    return;
  }
  if (!chapter0.flags?.outline_confirmed) {
    await finishJob(x.jobId, 'failed', { reason: 'outline_not_confirmed' });
    return;
  }

  await setRunning(x.jobId);
  const total = beatNos.length;
  const proposalIds: string[] = [];
  const errors: { beat_no: number; reason: string }[] = [];
  let done = 0;

  // 顯示章號只算一次（S-3：顯示號＝排序位置，這批跑的過程不會插章）。
  const all = await listChapters(job.project_id);
  const displayNo = all.find((c) => c.id === chapterId)?.display_no ?? '?';

  for (const beatNo of beatNos) {
    const chapter = await getChapter(chapterId);
    if (!chapter) {
      errors.push({ beat_no: beatNo, reason: 'chapter_gone' });
    } else {
      const r = await draftBeat({ chapter, beatNo, gen: x.gen, embedder: x.embedder });
      if (r.ok) proposalIds.push(r.proposal.id);
      else errors.push({ beat_no: beatNo, reason: r.reason });
    }
    done++;
    await updateProgress(x.jobId, { done, total, current: `${displayNo}-${beatNo}` });
  }

  await finishJob(x.jobId, 'done', { proposal_ids: proposalIds, errors });
}
