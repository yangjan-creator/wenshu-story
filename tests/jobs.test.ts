import { describe, it, expect, beforeAll } from 'vitest';
import { execSync } from 'child_process';
import { createHash } from 'node:crypto';
import { createProject } from '@/lib/repos/projects';
import { createChapter, patchChapter, getChapter } from '@/lib/repos/chapters';
import { createVolume } from '@/lib/repos/structure';
import { createJob, getJob } from '@/lib/repos/jobs';
import { runBatchDraft } from '@/lib/modes/batch-draft';
import { summarizeVolume } from '@/lib/modes/summarize-volume';
import { assembleDraftBeat } from '@/lib/assembler';
import { listProposals } from '@/lib/repos/proposals';
import type { GenFn, Embedder } from '@/lib/gemini';

const fakeGen: GenFn = async () => ({ text: '固定生成內容。' });
const fakeEmbed: Embedder = async (texts) =>
  texts.map((t) => {
    const h = createHash('sha256').update(t).digest();
    return Array.from({ length: 768 }, (_, i) => (h[i % 32] - 128) / 128);
  });

let pid: string;

beforeAll(async () => {
  execSync('node scripts/migrate.mjs');
  pid = (await createProject({ name: '批次工作測試書' })).id;
});

describe('batch-draft（jobs 佇列 M1）', () => {
  it('3 拍全成功：job done、3 個 proposal、progress {done:3,total:3}', async () => {
    const ch = await createChapter({ projectId: pid, title: '批次章' });
    await patchChapter(ch.id, 1, {
      outlineMd: '批次測試',
      beats: [
        { no: 1, summary: '第一拍' },
        { no: 2, summary: '第二拍' },
        { no: 3, summary: '第三拍' },
      ],
    });
    // S1 大綱閘門：batch-draft 也受閘門管，先確認大綱才能生成
    const confirmed = (await getChapter(ch.id))!;
    await patchChapter(ch.id, confirmed.version, { flags: { outline_confirmed: true } });
    const job = await createJob({ projectId: pid, kind: 'batch-draft', params: { chapterId: ch.id, beatNos: [1, 2, 3] } });
    await runBatchDraft({ jobId: job.id, gen: fakeGen, embedder: fakeEmbed });

    const finished = await getJob(job.id);
    expect(finished!.status).toBe('done');
    expect(finished!.progress).toEqual({ done: 3, total: 3, current: expect.any(String) });
    expect(finished!.result.proposal_ids.length).toBe(3);
    expect(finished!.result.errors.length).toBe(0);

    const pending = await listProposals(pid, 'pending');
    const ids = new Set(pending.map((p) => p.id));
    for (const pidProp of finished!.result.proposal_ids) expect(ids.has(pidProp)).toBe(true);
  });

  it('一拍不存在 → 落 result.errors，其他拍仍成功', async () => {
    const ch = await createChapter({ projectId: pid, title: '批次章2' });
    await patchChapter(ch.id, 1, { outlineMd: '批次測試2', beats: [{ no: 1, summary: '唯一一拍' }] });
    const confirmed = (await getChapter(ch.id))!;
    await patchChapter(ch.id, confirmed.version, { flags: { outline_confirmed: true } });
    const job = await createJob({ projectId: pid, kind: 'batch-draft', params: { chapterId: ch.id, beatNos: [1, 99] } });
    await runBatchDraft({ jobId: job.id, gen: fakeGen, embedder: fakeEmbed });

    const finished = await getJob(job.id);
    expect(finished!.status).toBe('done');
    expect(finished!.result.proposal_ids.length).toBe(1);
    expect(finished!.result.errors).toEqual([{ beat_no: 99, reason: 'no_beat' }]);
  });

  it('beatNos 超過 10 → job failed 帶原因', async () => {
    const ch = await createChapter({ projectId: pid, title: '批次章3' });
    const job = await createJob({
      projectId: pid, kind: 'batch-draft',
      params: { chapterId: ch.id, beatNos: Array.from({ length: 11 }, (_, i) => i + 1) },
    });
    await runBatchDraft({ jobId: job.id, gen: fakeGen, embedder: fakeEmbed });

    const finished = await getJob(job.id);
    expect(finished!.status).toBe('failed');
    expect(typeof finished!.result.reason).toBe('string');
  });

  // S1 大綱閘門（SPEC_原子事實治理 §3）：batch-draft 與 generate draft-beat 同受閘門管
  it('大綱未確認 → job 整批 failed（不逐拍嘗試），不產生任何 proposal', async () => {
    const ch = await createChapter({ projectId: pid, title: '批次章4（未確認大綱）' });
    await patchChapter(ch.id, 1, { outlineMd: '未確認', beats: [{ no: 1, summary: '第一拍' }] });
    const job = await createJob({ projectId: pid, kind: 'batch-draft', params: { chapterId: ch.id, beatNos: [1] } });
    await runBatchDraft({ jobId: job.id, gen: fakeGen, embedder: fakeEmbed });

    const finished = await getJob(job.id);
    expect(finished!.status).toBe('failed');
    expect(finished!.result.reason).toBe('outline_not_confirmed');
  });
});

describe('卷層前情摘要（分層摘要——長篇記憶）', () => {
  it('summarizeVolume 落 volumes.summary_md；組裝器帶出前情摘要層', async () => {
    const fakeSummaryGen: GenFn = async () => ({ text: '摘要文' });

    const vol1 = await createVolume({ projectId: pid, title: '卷一' });
    const vol2 = await createVolume({ projectId: pid, title: '卷二' });
    const ch1 = await createChapter({ projectId: pid, volumeId: vol1.id, title: '卷一第一章' });
    const ch2 = await createChapter({ projectId: pid, volumeId: vol2.id, title: '卷二第一章' });
    await patchChapter(ch2.id, 1, { outlineMd: '卷二大綱', beats: [{ no: 1, summary: '卷二拍一' }] });

    const summary = await summarizeVolume({ volumeId: vol1.id, gen: fakeSummaryGen });
    expect(summary).toBe('摘要文');

    const chInVol2 = (await getChapter(ch2.id))!;
    const asmVol2 = await assembleDraftBeat({ chapter: chInVol2, beat: chInVol2.beats[0], embedder: fakeEmbed });
    expect(asmVol2.user).toContain('【前情·卷一】摘要文');

    // 卷一自己（沒有更早的卷）→ 無前情摘要
    await patchChapter(ch1.id, 1, { outlineMd: '卷一大綱', beats: [{ no: 1, summary: '卷一拍一' }] });
    const chInVol1 = (await getChapter(ch1.id))!;
    const asmVol1 = await assembleDraftBeat({ chapter: chInVol1, beat: chInVol1.beats[0], embedder: fakeEmbed });
    expect(asmVol1.user).toContain('（無前情摘要）');
  });
});
