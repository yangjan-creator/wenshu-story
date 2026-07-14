import { describe, it, expect, beforeAll } from 'vitest';
import { execSync } from 'child_process';
import { createProject } from '@/lib/repos/projects';
import { createChapter, patchChapter, getChapter } from '@/lib/repos/chapters';
import { createProposal, getProposal } from '@/lib/repos/proposals';
import { runBeatRecap, __setTestGen, __lastRun } from '@/lib/beat-recap';
import type { GenJsonFn } from '@/lib/gemini';

// 拍後摘要（2026-07-14）：text-append 提案（帶 beat_no）接受、正文落地後背景生成 3～5 句拍後摘要，
// 寫回 chapters.beats[beat_no].recap——衍生資料，不推版本、不撤銷大綱確認（見 setBeatRecap）。

const H = { 'content-type': 'application/json', authorization: 'Bearer dev-token' };

let pid: string;
beforeAll(async () => {
  execSync('node scripts/migrate.mjs');
  pid = (await createProject({ name: '拍後摘要測試書' })).id;
});

describe('runBeatRecap：寫入 recap 不推版本、不撤銷大綱確認', () => {
  it('已確認大綱的章 → 生成 recap 後 version 不變、outline_confirmed 仍 true', async () => {
    const ch = await createChapter({ projectId: pid, title: '摘要測試章' + Math.random() });
    await patchChapter(ch.id, ch.version, { outlineMd: '大綱', beats: [{ no: 1, summary: '第一拍' }] });
    const c1 = (await getChapter(ch.id))!;
    await patchChapter(ch.id, c1.version, { flags: { outline_confirmed: true } });
    const confirmed = (await getChapter(ch.id))!;
    expect(confirmed.flags.outline_confirmed).toBe(true);

    const genJson: GenJsonFn = async () => ({ recap: '主角離開村莊，留下一封信，暗示日後會回來復仇。' });
    const r = await runBeatRecap({ chapter: confirmed, beatNo: 1, newText: '主角背起行囊離開了村莊……', gen: genJson });
    expect(r.recap).toBe('主角離開村莊，留下一封信，暗示日後會回來復仇。');

    const after = (await getChapter(ch.id))!;
    expect(after.version).toBe(confirmed.version); // 版本沒推進
    expect(after.flags.outline_confirmed).toBe(true); // 沒被誤撤銷
    expect(after.beats.find((b) => b.no === 1)?.recap).toBe('主角離開村莊，留下一封信，暗示日後會回來復仇。');
    // 其他欄位（summary）不受影響
    expect(after.beats.find((b) => b.no === 1)?.summary).toBe('第一拍');
  });

  it('模型回傳空字串/幻覺格式 → 不採信，不寫入', async () => {
    const ch = await createChapter({ projectId: pid, title: '空摘要測試章' + Math.random() });
    await patchChapter(ch.id, ch.version, { beats: [{ no: 1, summary: '拍' }] });
    const confirmed = (await getChapter(ch.id))!;
    const genJson: GenJsonFn = async () => ({ recap: '' });
    const r = await runBeatRecap({ chapter: confirmed, beatNo: 1, newText: '正文', gen: genJson });
    expect(r.recap).toBeNull();
    const after = (await getChapter(ch.id))!;
    expect(after.beats.find((b) => b.no === 1)?.recap).toBeUndefined();
  });
});

describe('patchChapter：比對變動時剝掉 recap（衍生資料不算作者改動）', () => {
  it('recap 已寫入 → 之後 patch 送出「無 recap 但 summary 相同」的 beats → 判定 no-op，不推版本、不撤銷確認', async () => {
    const ch = await createChapter({ projectId: pid, title: 'recap 比對測試章' + Math.random() });
    await patchChapter(ch.id, ch.version, { outlineMd: '大綱', beats: [{ no: 1, summary: '第一拍' }] });
    const c1 = (await getChapter(ch.id))!;
    await patchChapter(ch.id, c1.version, { flags: { outline_confirmed: true } });
    const confirmed = (await getChapter(ch.id))!;

    const genJson: GenJsonFn = async () => ({ recap: '背景生成的拍後摘要。' });
    await runBeatRecap({ chapter: confirmed, beatNo: 1, newText: '正文', gen: genJson });
    const withRecap = (await getChapter(ch.id))!;
    expect(withRecap.beats[0].recap).toBe('背景生成的拍後摘要。');

    // 前端不知道 recap 這個衍生欄位，送出的 beats 沒帶 recap，但 summary 沒變
    const r = await patchChapter(withRecap.id, withRecap.version, { beats: [{ no: 1, summary: '第一拍' }] });
    expect(r.ok).toBe(true);
    expect((r as any).chapter.version).toBe(withRecap.version); // no-op：版本沒推進
    expect((r as any).chapter.flags.outline_confirmed).toBe(true); // 沒被誤撤銷
  });

  it('summary 真的改了（recap 有無不影響判定真變動）→ 照樣推版本、撤銷確認', async () => {
    const ch = await createChapter({ projectId: pid, title: 'recap 真變動測試章' + Math.random() });
    await patchChapter(ch.id, ch.version, { outlineMd: '大綱', beats: [{ no: 1, summary: '第一拍' }] });
    const c1 = (await getChapter(ch.id))!;
    await patchChapter(ch.id, c1.version, { flags: { outline_confirmed: true } });
    const confirmed = (await getChapter(ch.id))!;

    const genJson: GenJsonFn = async () => ({ recap: '摘要。' });
    await runBeatRecap({ chapter: confirmed, beatNo: 1, newText: '正文', gen: genJson });
    const withRecap = (await getChapter(ch.id))!;

    const r = await patchChapter(withRecap.id, withRecap.version, { beats: [{ no: 1, summary: '改過的第一拍' }] });
    expect(r.ok).toBe(true);
    expect((r as any).chapter.version).toBe(withRecap.version + 1); // 真變動：版本推進
    expect((r as any).chapter.flags.outline_confirmed).toBe(false); // 真變動：撤銷確認
  });
});

describe('POST /api/proposals/:id/accept：text-append 帶 beat_no 接受後背景觸發拍後摘要（非阻塞）', () => {
  it('accept 回應不等摘要；摘要跑完後 recap 寫進 beats', async () => {
    const ch = await createChapter({ projectId: pid, title: 'accept 觸發摘要測試章' + Math.random() });
    await patchChapter(ch.id, ch.version, { beats: [{ no: 1, summary: '第一拍' }] });
    const p = await createProposal({
      projectId: pid, kind: 'text-append', targetId: ch.id,
      payload: { text: '主角在雨中揮劍，斬斷了最後一絲猶豫。', beat_no: 1 },
    });

    const genJson: GenJsonFn = async () => ({ recap: '主角在雨中下定決心，斬斷猶豫，準備動身。' });
    __setTestGen(genJson);
    try {
      const { POST } = await import('@/app/api/proposals/[id]/accept/route');
      const res = await POST(new Request('http://x/a', { method: 'POST', headers: H }), { params: Promise.resolve({ id: p.id }) });
      expect(res.status).toBe(200);
      await __lastRun(); // accept 本身不等摘要——這裡才是決定性的完成點
    } finally {
      __setTestGen(undefined);
    }

    const after = (await getChapter(ch.id))!;
    expect(after.beats.find((b) => b.no === 1)?.recap).toBe('主角在雨中下定決心，斬斷猶豫，準備動身。');
    expect((await getProposal(p.id))!.status).toBe('applied');
  });
});
