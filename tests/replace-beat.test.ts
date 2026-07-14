import { describe, it, expect, beforeAll } from 'vitest';
import { execSync } from 'child_process';
import { createProject } from '@/lib/repos/projects';
import { createChapter, patchChapter, getChapter } from '@/lib/repos/chapters';
import { createProposal, acceptProposal } from '@/lib/repos/proposals';
import { draftBeat } from '@/lib/modes/draft-beat';
import type { GenFn } from '@/lib/gemini';

// 「取代重寫」（2026-07-15）：replaceBeat=true 找本拍上一版已入文文字，逐字唯一命中→發
// text-revision（接受即取代舊版，不是接續）；找不到／被改過／不唯一→退回原本 text-append，
// 回傳帶 fallback 供前端提示「找不到本拍原文，改為接續生成」。

const fakeGen = (text: string): GenFn => async () => ({ text });

let pid: string;
beforeAll(async () => {
  execSync('node scripts/migrate.mjs');
  pid = (await createProject({ name: '取代重寫測試書' })).id;
});

describe('draftBeat replaceBeat=true', () => {
  it('本拍已入文且正文中唯一 → 發 text-revision，anchor=舊文字、replacement=新文字，無 fallback', async () => {
    const ch = await createChapter({ projectId: pid, title: '取代-成功' + Math.random() });
    await patchChapter(ch.id, ch.version, { beats: [{ no: 1, summary: '第一拍' }] });
    const c1 = (await getChapter(ch.id))!;

    const oldP = await createProposal({
      projectId: pid, kind: 'text-append', targetId: ch.id,
      payload: { text: '主角踏入霧中的森林。', beat_no: 1 },
    });
    const applied = await acceptProposal(oldP.id);
    expect(applied.ok).toBe(true);

    const chNow = (await getChapter(ch.id))!;
    expect(chNow.body_md).toContain('主角踏入霧中的森林。');

    const r = await draftBeat({
      chapter: chNow, beatNo: 1, replaceBeat: true, gen: fakeGen('主角在暴雨中闖入陰森的樹林。'),
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proposal.kind).toBe('text-revision');
    expect(r.proposal.payload.anchor_quote).toBe('主角踏入霧中的森林。');
    expect(r.proposal.payload.replacement).toBe('主角在暴雨中闖入陰森的樹林。');
    expect(r.proposal.payload.beat_no).toBe(1);
    expect(r.fallback).toBeUndefined();

    // 真消費：接受這張 text-revision 確實把正文換掉（不是接在後面）
    const acc = await acceptProposal(r.proposal.id);
    expect(acc.ok).toBe(true);
    const chAfter = (await getChapter(ch.id))!;
    expect(chAfter.body_md).toContain('主角在暴雨中闖入陰森的樹林。');
    expect(chAfter.body_md).not.toContain('主角踏入霧中的森林。');
  });

  it('本拍從沒接受過生成 → fallback no_applied_text，退回 text-append', async () => {
    const ch = await createChapter({ projectId: pid, title: '取代-無舊文' + Math.random() });
    await patchChapter(ch.id, ch.version, { beats: [{ no: 1, summary: '第一拍' }] });
    const chNow = (await getChapter(ch.id))!;

    const r = await draftBeat({ chapter: chNow, beatNo: 1, replaceBeat: true, gen: fakeGen('全新內容。') });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proposal.kind).toBe('text-append');
    expect(r.proposal.payload.text).toBe('全新內容。');
    expect(r.fallback).toEqual({ reason: 'no_applied_text' });
  });

  it('舊文字已被手動改掉，正文裡找不到 → fallback text_not_found，退回 text-append', async () => {
    const ch = await createChapter({ projectId: pid, title: '取代-已手改' + Math.random() });
    await patchChapter(ch.id, ch.version, { beats: [{ no: 1, summary: '第一拍' }] });
    const c1 = (await getChapter(ch.id))!;

    const oldP = await createProposal({
      projectId: pid, kind: 'text-append', targetId: ch.id,
      payload: { text: '會被手改掉的句子。', beat_no: 1 },
    });
    await acceptProposal(oldP.id);
    const chWithText = (await getChapter(ch.id))!;

    // 使用者直接手改正文，AI 生成的舊句子已不在
    await patchChapter(ch.id, chWithText.version, { bodyMd: '整段被使用者重寫過，原句已不在。' });
    const chEdited = (await getChapter(ch.id))!;

    const r = await draftBeat({ chapter: chEdited, beatNo: 1, replaceBeat: true, gen: fakeGen('新生成內容。') });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proposal.kind).toBe('text-append');
    expect(r.fallback).toEqual({ reason: 'text_not_found' });
  });

  it('舊文字在正文中出現超過一次 → fallback text_ambiguous，退回 text-append', async () => {
    const ch = await createChapter({ projectId: pid, title: '取代-不唯一' + Math.random() });
    await patchChapter(ch.id, ch.version, { beats: [{ no: 1, summary: '第一拍' }] });
    const c1 = (await getChapter(ch.id))!;

    const oldP = await createProposal({
      projectId: pid, kind: 'text-append', targetId: ch.id,
      payload: { text: '重複出現的那句話。', beat_no: 1 },
    });
    await acceptProposal(oldP.id);
    const chOnce = (await getChapter(ch.id))!;
    // 手動再讓同一句話在正文出現第二次
    await patchChapter(ch.id, chOnce.version, { bodyMd: chOnce.body_md + '\n\n重複出現的那句話。' });
    const chTwice = (await getChapter(ch.id))!;
    expect(chTwice.body_md.split('重複出現的那句話。').length - 1).toBe(2);

    const r = await draftBeat({ chapter: chTwice, beatNo: 1, replaceBeat: true, gen: fakeGen('新內容。') });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proposal.kind).toBe('text-append');
    expect(r.fallback).toEqual({ reason: 'text_ambiguous' });
  });

  it('replaceBeat 未帶（預設 false）→ 行為不變，永遠 text-append 且無 fallback', async () => {
    const ch = await createChapter({ projectId: pid, title: '取代-預設關閉' + Math.random() });
    await patchChapter(ch.id, ch.version, { beats: [{ no: 1, summary: '第一拍' }] });
    const c1 = (await getChapter(ch.id))!;

    const oldP = await createProposal({
      projectId: pid, kind: 'text-append', targetId: ch.id,
      payload: { text: '已入文的句子。', beat_no: 1 },
    });
    await acceptProposal(oldP.id);
    const chNow = (await getChapter(ch.id))!;

    const r = await draftBeat({ chapter: chNow, beatNo: 1, gen: fakeGen('接續生成的新句子。') });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proposal.kind).toBe('text-append');
    expect(r.fallback).toBeUndefined();
  });
});
