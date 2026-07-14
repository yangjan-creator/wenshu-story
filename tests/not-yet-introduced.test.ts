import { describe, it, expect, beforeAll } from 'vitest';
import { execSync } from 'child_process';
import { createProject } from '@/lib/repos/projects';
import { createCard, updateCard } from '@/lib/repos/cards';
import { addFact } from '@/lib/repos/facts';
import { createChapter, insertChapterAfter, patchChapter } from '@/lib/repos/chapters';
import { listNotYetIntroduced, notYetIntroducedLine } from '@/lib/constraints';
import { assembleDraftBeat } from '@/lib/assembler';
import { runConsistencyCheck, hasHardViolation } from '@/lib/consistency-check';
import { createProposal } from '@/lib/repos/proposals';
import type { GenJsonFn } from '@/lib/gemini';

// 未登場硬閘（2026-07-14 老爹拍：AI 一直生成「衍金」之類還沒登場的東西）：canon 的物品／術語／
// 傳說／陣營卡，若全部 active 事實都被隱線（揭曉章在本章之後）→ 本章世界裡還完全不存在。

let pid: string;
beforeAll(async () => {
  execSync('node scripts/migrate.mjs');
  pid = (await createProject({ name: '未登場硬閘測試書' })).id;
});

describe('listNotYetIntroduced', () => {
  it('全部事實都被隱線的卡 → 進清單；只有部分事實被隱線的卡 → 不進清單；零事實的卡 → 不進清單', async () => {
    const ch1 = await createChapter({ projectId: pid, title: '硬閘章一' + Math.random() });
    const chLater = await insertChapterAfter(ch1.id, '硬閘揭曉章' + Math.random());

    const allGated = await createCard({ projectId: pid, type: 'object', title: '衍金' + Math.random(), aliases: ['金屬衍金'] });
    await addFact({ cardId: allGated.id, text: '衍金是稀有礦石', revealAtChapterId: chLater!.id });
    await updateCard(allGated.id, { status: 'canon' });

    const partiallyGated = await createCard({ projectId: pid, type: 'lore', title: '舊神傳說' + Math.random() });
    await addFact({ cardId: partiallyGated.id, text: '舊神傳說廣為流傳' }); // 無 revealAt → 未隱線
    await addFact({ cardId: partiallyGated.id, text: '舊神傳說的真相', revealAtChapterId: chLater!.id }); // 隱線
    await updateCard(partiallyGated.id, { status: 'canon' });

    const noFacts = await createCard({ projectId: pid, type: 'faction', title: '空事實陣營' + Math.random() });
    await updateCard(noFacts.id, { status: 'canon' });

    const list = await listNotYetIntroduced(pid, ch1.sort_key);
    const titles = list.map((n) => n.title);
    expect(titles).toContain(allGated.title);
    expect(titles).not.toContain(partiallyGated.title);
    expect(titles).not.toContain(noFacts.title);

    const hit = list.find((n) => n.title === allGated.title)!;
    expect(hit.aliases).toEqual(['金屬衍金']);
  });

  it('type 不在 object/term/lore/faction 者不受管（例如 character）', async () => {
    const ch1 = await createChapter({ projectId: pid, title: '硬閘章-角色排除' + Math.random() });
    const chLater = await insertChapterAfter(ch1.id, '角色揭曉章' + Math.random());
    const char = await createCard({ projectId: pid, type: 'character', title: '神祕角色' + Math.random() });
    await addFact({ cardId: char.id, text: '神祕角色的真實身分', revealAtChapterId: chLater!.id });
    await updateCard(char.id, { status: 'canon' });

    const list = await listNotYetIntroduced(pid, ch1.sort_key);
    expect(list.some((n) => n.title === char.title)).toBe(false);
  });
});

describe('notYetIntroducedLine', () => {
  it('空清單 → 空字串；有清單 → 含標題與別名、頓號分隔', () => {
    expect(notYetIntroducedLine([])).toBe('');
    const line = notYetIntroducedLine([
      { cardId: 'a', title: '衍金', aliases: ['金屬衍金'] },
      { cardId: 'b', title: '舊神', aliases: [] },
    ]);
    expect(line).toContain('【尚未登場】');
    expect(line).toContain('衍金/金屬衍金');
    expect(line).toContain('舊神');
    expect(line).toContain('、');
  });
});

describe('assembler 注入未登場硬閘（鐵律層）', () => {
  it('全隱線的卡出現在 system prompt 的【尚未登場】句子裡', async () => {
    const ch1 = await createChapter({ projectId: pid, title: '硬閘組裝章' + Math.random() });
    const chLater = await insertChapterAfter(ch1.id, '硬閘組裝揭曉章' + Math.random());
    const gated = await createCard({ projectId: pid, type: 'term', title: '滅世咒' + Math.random() });
    await addFact({ cardId: gated.id, text: '滅世咒的存在', revealAtChapterId: chLater!.id });
    await updateCard(gated.id, { status: 'canon' });
    await patchChapter(ch1.id, ch1.version, { outlineMd: '大綱', beats: [{ no: 1, summary: '第一拍' }] });
    const { getChapter } = await import('@/lib/repos/chapters');
    const chNow = (await getChapter(ch1.id))!;

    const asm = await assembleDraftBeat({ chapter: chNow, beat: chNow.beats[0] });
    expect(asm.system).toContain('【尚未登場】');
    expect(asm.system).toContain(gated.title);
  });
});

describe('一致性審查：未登場硬閘＝programmatic 硬違規，不靠模型、factsCount=0 也照跑', () => {
  it('提案正文提到全隱線的卡名 → violation，hasHardViolation=true', async () => {
    const ch1 = await createChapter({ projectId: pid, title: '硬閘審查章' + Math.random() });
    const chLater = await insertChapterAfter(ch1.id, '硬閘審查揭曉章' + Math.random());
    const gated = await createCard({ projectId: pid, type: 'object', title: '幽冥晶' + Math.random() });
    await addFact({ cardId: gated.id, text: '幽冥晶的存在', revealAtChapterId: chLater!.id });
    await updateCard(gated.id, { status: 'canon' });
    await patchChapter(ch1.id, ch1.version, { outlineMd: '大綱' });
    const { getChapter } = await import('@/lib/repos/chapters');
    const chNow = (await getChapter(ch1.id))!;

    const p = await createProposal({ projectId: pid, kind: 'text-append', targetId: ch1.id, payload: { text: `他掏出一枚${gated.title}，光芒流轉。` } });
    // 沒有其他設定卡事實可比對（factsCount 會是 0）——確認硬閘不靠 facts.length 分支
    const genJson: GenJsonFn = async () => ({ findings: [] });
    const checks = await runConsistencyCheck({
      chapter: chNow, proposalId: p.id, text: `他掏出一枚${gated.title}，光芒流轉。`, gen: genJson,
    });
    expect('findings' in checks).toBe(true);
    if ('findings' in checks) {
      expect(checks.factsCount).toBe(0);
      const finding = checks.findings.find((f) => f.card === gated.title);
      expect(finding).toBeTruthy();
      expect(finding!.verdict).toBe('violation');
      expect(finding!.quote).toBe(gated.title);
    }
    expect(hasHardViolation(checks)).toBe(true);
  });

  it('提案正文沒提到任何未登場卡名 → 不觸發硬閘 finding', async () => {
    const ch1 = await createChapter({ projectId: pid, title: '硬閘審查安全章' + Math.random() });
    const chLater = await insertChapterAfter(ch1.id, '硬閘審查安全揭曉章' + Math.random());
    const gated = await createCard({ projectId: pid, type: 'object', title: '天罰劍' + Math.random() });
    await addFact({ cardId: gated.id, text: '天罰劍的存在', revealAtChapterId: chLater!.id });
    await updateCard(gated.id, { status: 'canon' });
    await patchChapter(ch1.id, ch1.version, { outlineMd: '大綱' });
    const { getChapter } = await import('@/lib/repos/chapters');
    const chNow = (await getChapter(ch1.id))!;

    const p = await createProposal({ projectId: pid, kind: 'text-append', targetId: ch1.id, payload: { text: '他走進了空無一物的房間。' } });
    const checks = await runConsistencyCheck({ chapter: chNow, proposalId: p.id, text: '他走進了空無一物的房間。' });
    expect(hasHardViolation(checks)).toBe(false);
  });
});
