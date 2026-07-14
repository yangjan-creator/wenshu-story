import { describe, it, expect, beforeAll } from 'vitest';
import { execSync } from 'child_process';
import { createProject } from '@/lib/repos/projects';
import { createCard, updateCard } from '@/lib/repos/cards';
import { addFact } from '@/lib/repos/facts';
import { createChapter, patchChapter, insertChapterAfter, getChapter } from '@/lib/repos/chapters';
import { assembleDraftBeat } from '@/lib/assembler';

// SPEC_原子事實治理 §4 約束包：assembler 與 GET constraints 共用 lib/constraints.ts 單一實作；
// gated=true 的事實只給 hint，不給內文（連約束包都不洩，只到 assembler 內部 prompt 才給模型看）。

const H = { 'content-type': 'application/json', authorization: 'Bearer dev-token' };

let pid: string;
beforeAll(async () => {
  execSync('node scripts/migrate.mjs');
  pid = (await createProject({ name: '約束包測試書' })).id;
});

describe('GET /api/chapters/:id/constraints', () => {
  it('未 gated 事實進 facts（含 tier）；gated 事實只進 forbidden（hint，不含 text）；beats/style/outline_confirmed 齊備', async () => {
    const chiyao = await createCard({ projectId: pid, type: 'character', title: '赤瑤' });
    await addFact({ cardId: chiyao.id, text: '失憶少女，護難民營孤兒' }); // 無 evidence.kind → 視同 decree
    const styleCard = await createCard({ projectId: pid, type: 'style', title: '文風' });
    await addFact({ cardId: styleCard.id, text: '短句、留白多' });
    const ch1 = await createChapter({ projectId: pid, title: '約束包章一' });
    const chLater = await insertChapterAfter(ch1.id, '約束包身分揭曉章');
    await addFact({ cardId: chiyao.id, text: '鳳凰之後', revealAtChapterId: chLater!.id }); // 揭曉在後章 → gated
    await updateCard(chiyao.id, { status: 'canon' });
    await updateCard(styleCard.id, { status: 'canon' });
    await patchChapter(ch1.id, 1, {
      outlineMd: '章一大綱',
      beats: [
        { no: 1, summary: '第一拍', card_refs: [chiyao.id] },
        { no: 2, summary: '第二拍' },
      ],
    });

    const { GET } = await import('@/app/api/chapters/[id]/constraints/route');
    const res = await GET(new Request('http://x/c', { headers: H }), { params: Promise.resolve({ id: ch1.id }) });
    expect(res.status).toBe(200);
    const data = (await res.json()).data;

    expect(data.chapter).toEqual({ id: ch1.id, title: '約束包章一', outline_confirmed: false });
    expect(data.beats).toEqual([{ no: 1, summary: '第一拍' }, { no: 2, summary: '第二拍' }]);

    const visible = data.facts.find((f: any) => f.text === '失憶少女，護難民營孤兒');
    expect(visible).toBeTruthy();
    expect(visible.card).toBe('赤瑤');
    expect(visible.tier).toBe('decree');
    expect(visible.gated).toBe(false);

    // 🔴 gated 事實不可出現在 facts（不洩內文），只能在 forbidden（只給 hint）
    expect(data.facts.some((f: any) => f.text === '鳳凰之後')).toBe(false);
    const hidden = data.forbidden.find((f: any) => f.card === '赤瑤');
    expect(hidden).toBeTruthy();
    expect(hidden.text).toBeUndefined();
    expect(hidden.hint).toBe('身分揭曉類');
    expect(hidden.revealAt).toBe('約束包身分揭曉章');
    expect(hidden.rule).toBe('本章前不可明寫');
    expect(JSON.stringify(data.forbidden)).not.toContain('鳳凰之後'); // 硬保證整包不洩內文

    expect(data.style).toContain('短句、留白多');
  });

  it('outline_confirmed=true 時如實回報 true', async () => {
    const ch = await createChapter({ projectId: pid, title: '確認章' });
    const c1 = (await getChapter(ch.id))!;
    await patchChapter(ch.id, c1.version, { flags: { outline_confirmed: true } });
    const { GET } = await import('@/app/api/chapters/[id]/constraints/route');
    const res = await GET(new Request('http://x/c', { headers: H }), { params: Promise.resolve({ id: ch.id }) });
    const data = (await res.json()).data;
    expect(data.chapter.outline_confirmed).toBe(true);
  });

  it('evidence.kind=anchored/inferred/placeholder 正確分級', async () => {
    const card = await createCard({ projectId: pid, type: 'lore', title: '分級測試卡' });
    await addFact({ cardId: card.id, text: '錨定事實', evidence: { kind: 'anchored', chapterId: null, quote: 'x' } });
    await addFact({ cardId: card.id, text: '推導事實', evidence: { kind: 'inferred' } });
    await addFact({ cardId: card.id, text: '待用佔位', evidence: { kind: 'placeholder' } });
    await updateCard(card.id, { status: 'canon' });
    const ch = await createChapter({ projectId: pid, title: '分級章' });
    await patchChapter(ch.id, 1, { beats: [{ no: 1, summary: '拍', card_refs: [card.id] }] });

    const { GET } = await import('@/app/api/chapters/[id]/constraints/route');
    const res = await GET(new Request('http://x/c', { headers: H }), { params: Promise.resolve({ id: ch.id }) });
    const data = (await res.json()).data;
    const tierOf = (text: string) => data.facts.find((f: any) => f.text === text)?.tier;
    expect(tierOf('錨定事實')).toBe('anchored');
    expect(tierOf('推導事實')).toBe('inferred');
    expect(tierOf('待用佔位')).toBe('placeholder');
  });

  it('未帶 token → 401；查無章 → 404', async () => {
    const { GET } = await import('@/app/api/chapters/[id]/constraints/route');
    const res401 = await GET(new Request('http://x/c'), { params: Promise.resolve({ id: '00000000-0000-0000-0000-000000000000' }) });
    expect(res401.status).toBe(401);
    const res404 = await GET(new Request('http://x/c', { headers: H }), { params: Promise.resolve({ id: '00000000-0000-0000-0000-000000000000' }) });
    expect(res404.status).toBe(404);
  });
});

describe('assembler 與 constraints API 共用同一份事實選取（不得兩份實作）', () => {
  it('assembler 的設定卡層文字與 constraints API 的 facts 內容一致（同一顆事實、同一段文字）', async () => {
    const card = await createCard({ projectId: pid, type: 'character', title: '共用驗證卡' });
    await addFact({ cardId: card.id, text: '共用驗證事實條' });
    await updateCard(card.id, { status: 'canon' });
    const ch = await createChapter({ projectId: pid, title: '共用驗證章' });
    await patchChapter(ch.id, 1, { outlineMd: '大綱', beats: [{ no: 1, summary: '拍', card_refs: [card.id] }] });
    const chNow = (await getChapter(ch.id))!;

    const asm = await assembleDraftBeat({ chapter: chNow, beat: chNow.beats[0] });
    expect(asm.user).toContain('共用驗證事實條');

    const { GET } = await import('@/app/api/chapters/[id]/constraints/route');
    const res = await GET(new Request('http://x/c', { headers: H }), { params: Promise.resolve({ id: ch.id }) });
    const data = (await res.json()).data;
    expect(data.facts.some((f: any) => f.text === '共用驗證事實條')).toBe(true);
  });
});

// 2026-07-16 老爹 prod 實測：反饋欄點名「"尹正"、尹師」要求換人物，重寫後人物照樣錯——因為
// instruction 只進了 draftBeat 的 prompt 本身，沒參與設定卡的名字比對取卡，該卡事實完全沒被注入。
describe('assembleDraftBeat：instruction（照反饋/照矛盾重寫塞的文字）也要參與名字比對取卡', () => {
  it('instruction 點名的角色卡（未掛 card_refs、標題/大綱/拍摘要都沒提到）→ 該卡事實仍被注入', async () => {
    const card = await createCard({ projectId: pid, type: 'character', title: '尹正' });
    await addFact({ cardId: card.id, text: '尹正的專屬事實條' });
    await updateCard(card.id, { status: 'canon' });
    const ch = await createChapter({ projectId: pid, title: '反饋取卡測試章' });
    await patchChapter(ch.id, 1, { outlineMd: '大綱完全沒提到那個角色', beats: [{ no: 1, summary: '拍摘要也沒提到' }] });
    const chNow = (await getChapter(ch.id))!;

    const asm = await assembleDraftBeat({
      chapter: chNow, beat: chNow.beats[0],
      instruction: '這段主角要換成"尹正"，不要再寫錯的人物',
    });
    expect(asm.user).toContain('尹正的專屬事實條');
  });

  it('反饋/指令為空 → 行為不變：沒被任何管道點名的卡不會被注入', async () => {
    const card = await createCard({ projectId: pid, type: 'character', title: '尹師' });
    await addFact({ cardId: card.id, text: '尹師的專屬事實條' });
    await updateCard(card.id, { status: 'canon' });
    const ch = await createChapter({ projectId: pid, title: '反饋取卡對照章' });
    await patchChapter(ch.id, 1, { outlineMd: '大綱完全沒提到那個角色', beats: [{ no: 1, summary: '拍摘要也沒提到' }] });
    const chNow = (await getChapter(ch.id))!;

    const asm = await assembleDraftBeat({ chapter: chNow, beat: chNow.beats[0] }); // 無 instruction
    expect(asm.user).not.toContain('尹師的專屬事實條');
  });
});
