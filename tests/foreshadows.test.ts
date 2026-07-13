import { describe, it, expect, beforeAll } from 'vitest';
import { execSync } from 'child_process';
import { createHash } from 'node:crypto';
import { createProject } from '@/lib/repos/projects';
import { createChapter, getChapter, patchChapter } from '@/lib/repos/chapters';
import { createForeshadow, addRef, listForeshadows, listRefsByChapter } from '@/lib/repos/foreshadows';
import { assembleDraftBeat } from '@/lib/assembler';
import type { Embedder } from '@/lib/gemini';

const fakeEmbed: Embedder = async (texts) =>
  texts.map((t) => {
    const h = createHash('sha256').update(t).digest();
    return Array.from({ length: 768 }, (_, i) => (h[i % 32] - 128) / 128);
  });

let pid: string;

beforeAll(async () => {
  execSync('node scripts/migrate.mjs');
  pid = (await createProject({ name: '伏筆測試書' })).id;
});

describe('伏筆帳本（F-1~F-3 生命週期）', () => {
  it('建→埋→收 computed_status 依序轉移；收無埋＝孤兒', async () => {
    const ch1 = await createChapter({ projectId: pid, title: '第一章' });
    const ch2 = await createChapter({ projectId: pid, title: '第二章' });

    const fs = await createForeshadow({ projectId: pid, name: '斷劍', truthMd: '其實是符印鎖' });
    let list = await listForeshadows(pid);
    expect(list.find((x) => x.id === fs.id)!.computed_status).toBe('planned');

    await addRef({ foreshadowId: fs.id, chapterId: ch1.id, kind: 'plant', excerpt: '劍身裂了道縫' });
    list = await listForeshadows(pid);
    expect(list.find((x) => x.id === fs.id)!.computed_status).toBe('planted');
    expect(list.find((x) => x.id === fs.id)!.plants).toBe(1);

    await addRef({ foreshadowId: fs.id, chapterId: ch2.id, kind: 'payoff' });
    list = await listForeshadows(pid);
    expect(list.find((x) => x.id === fs.id)!.computed_status).toBe('paid');

    // 收無埋＝孤兒
    const orphanFs = await createForeshadow({ projectId: pid, name: '無埋伏筆' });
    await addRef({ foreshadowId: orphanFs.id, chapterId: ch2.id, kind: 'payoff' });
    list = await listForeshadows(pid);
    expect(list.find((x) => x.id === orphanFs.id)!.computed_status).toBe('orphan');
  });

  it('listRefsByChapter 帶伏筆名與摘錄', async () => {
    const ch = await createChapter({ projectId: pid, title: '第三章' });
    const fs = await createForeshadow({ projectId: pid, name: '玉佩' });
    await addRef({ foreshadowId: fs.id, chapterId: ch.id, kind: 'plant', excerpt: '玉佩微微發燙' });
    const refs = await listRefsByChapter(ch.id);
    expect(refs.length).toBe(1);
    expect(refs[0].name).toBe('玉佩');
    expect(refs[0].excerpt).toBe('玉佩微微發燙');
  });
});

describe('組裝器 F-4 伏筆任務層', () => {
  it('本拍需埋伏筆＋本章需回收伏筆（含先前埋點摘錄）', async () => {
    const chPlantSrc = await createChapter({ projectId: pid, title: '埋筆章' });
    const chTarget = await createChapter({ projectId: pid, title: '目標章' });

    // 待埋：本拍（beat 1）綁在目標章
    const plantHere = await createForeshadow({ projectId: pid, name: '寒玉珠' });
    await addRef({ foreshadowId: plantHere.id, chapterId: chTarget.id, kind: 'plant', beatNo: 1 });

    // 待回收：回收章＝目標章，先前埋點在別章（帶摘錄）
    const payoffHere = await createForeshadow({ projectId: pid, name: '斷指劍痕', payoffChapterId: chTarget.id });
    await addRef({ foreshadowId: payoffHere.id, chapterId: chPlantSrc.id, kind: 'plant', excerpt: '掌心多了道疤' });

    await patchChapter(chTarget.id, 1, {
      outlineMd: '目標章大綱',
      beats: [{ no: 1, summary: '主角回望' }],
    });
    const ch = (await getChapter(chTarget.id))!;
    const asm = await assembleDraftBeat({ chapter: ch, beat: ch.beats[0], embedder: fakeEmbed });

    expect(asm.user).toContain('需埋伏筆');
    expect(asm.user).toContain('寒玉珠');
    expect(asm.user).toContain('需回收伏筆');
    expect(asm.user).toContain('斷指劍痕');
    expect(asm.user).toContain('掌心多了道疤');
    expect(asm.report.layers.length).toBe(7); // Plan 07B：+前情摘要層
  });
});
