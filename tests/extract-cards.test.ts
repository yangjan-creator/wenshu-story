import { describe, it, expect, beforeAll } from 'vitest';
import { execSync } from 'child_process';
import { createProject } from '@/lib/repos/projects';
import { createCard, updateCard, listCards, getCardWithFacts } from '@/lib/repos/cards';
import { createChapter, patchChapter, getChapter } from '@/lib/repos/chapters';
import { createProposal, acceptProposal, getProposal, listProposals } from '@/lib/repos/proposals';
import { runExtractCards, __setTestGen, __lastRun } from '@/lib/extract-cards';
import type { GenJsonFn } from '@/lib/gemini';

// 入文自動萃取（2026-07-14）：正文入文後從未回填設定卡/事實，一致性審查對「正文生的角色」永遠瞎眼——
// 修法＝text-append/text-revision 提案接受＋正文落地後，背景跑萃取，出 card-create/fact-update 提案，
// 全走提案制（§16），接受才真的建卡/加事實。寧缺勿濫：無正文引句（quote）的條目一律丟棄。

let pid: string;
beforeAll(async () => {
  execSync('node scripts/migrate.mjs');
  pid = (await createProject({ name: '入文萃取測試書' })).id;
});

describe('runExtractCards：新角色/既有卡新事實萃取＋quote 閘門', () => {
  it('新角色（有 quote）→ card-create 提案；既有卡新事實有 quote 採信、無 quote 丟棄', async () => {
    const card = await createCard({ projectId: pid, type: 'character', title: '林安' });
    await updateCard(card.id, { status: 'canon' });
    const ch = await createChapter({ projectId: pid, title: '萃取測試章' + Math.random() });

    const genJson: GenJsonFn = async () => ({
      newCharacters: [
        { name: '阿明', aliases: ['獵人阿明'], facts: [{ text: '阿明是村口的獵人，箭法精準', quote: '阿明是村口的獵人，箭法精準' }] },
      ],
      newFacts: [
        { cardTitle: '林安', text: '林安已經離開村莊', quote: '林安背起行囊，頭也不回地離開了村莊' }, // 有 quote，採信
        { cardTitle: '林安', text: '林安受傷了', quote: '' }, // 無 quote，丟棄
      ],
    });

    const r = await runExtractCards({ chapter: ch, newText: '阿明是村口的獵人，箭法精準。林安背起行囊，頭也不回地離開了村莊。', gen: genJson });
    expect(r.cardCreateProposalIds.length).toBe(1);
    expect(r.factUpdateProposalIds.length).toBe(1); // 無 quote 那條不進提案

    const cardCreate = await getProposal(r.cardCreateProposalIds[0]);
    expect(cardCreate!.kind).toBe('card-create');
    expect(cardCreate!.target_type).toBe('chapter');
    expect(cardCreate!.target_id).toBe(ch.id);
    expect(cardCreate!.payload.name).toBe('阿明');
    expect(cardCreate!.payload.aliases).toEqual(['獵人阿明']);
    expect(cardCreate!.payload.facts[0].quote).toBe('阿明是村口的獵人，箭法精準');
    expect(cardCreate!.status).toBe('pending');

    const factUpdate = await getProposal(r.factUpdateProposalIds[0]);
    expect(factUpdate!.kind).toBe('fact-update');
    expect(factUpdate!.target_type).toBe('card');
    expect(factUpdate!.target_id).toBe(card.id);
    expect(factUpdate!.payload.cardId).toBe(card.id);
    expect(factUpdate!.payload.factId).toBeNull();
    expect(factUpdate!.payload.newText).toBe('林安已經離開村莊');
    expect(factUpdate!.payload.evidence.kind).toBe('anchored');
    expect(factUpdate!.payload.evidence.chapterId).toBe(ch.id);
    expect(factUpdate!.payload.origin).toBe('extract-cards');
  });

  it('模型回報既有卡同名的「新角色」→ 不採信（防幻覺撞名重複建卡）', async () => {
    const card = await createCard({ projectId: pid, type: 'character', title: '玄澈' });
    await updateCard(card.id, { status: 'canon' });
    const ch = await createChapter({ projectId: pid, title: '撞名測試章' + Math.random() });
    const genJson: GenJsonFn = async () => ({
      newCharacters: [{ name: '玄澈', aliases: [], facts: [{ text: 'x', quote: 'x' }] }],
      newFacts: [],
    });
    const r = await runExtractCards({ chapter: ch, newText: '玄澈出場了。', gen: genJson });
    expect(r.cardCreateProposalIds).toEqual([]);
  });

  it('模型回報不存在的卡名 → newFacts 該條不採信', async () => {
    const ch = await createChapter({ projectId: pid, title: '幻覺卡名測試章' + Math.random() });
    const genJson: GenJsonFn = async () => ({
      newCharacters: [],
      newFacts: [{ cardTitle: '從沒出現過的卡', text: 'x', quote: 'x' }],
    });
    const r = await runExtractCards({ chapter: ch, newText: '正文', gen: genJson });
    expect(r.factUpdateProposalIds).toEqual([]);
  });

  it('本章正文無新角色無新事實 → 兩個陣列皆空，不炸', async () => {
    const ch = await createChapter({ projectId: pid, title: '無變化測試章' + Math.random() });
    const genJson: GenJsonFn = async () => ({ newCharacters: [], newFacts: [] });
    const r = await runExtractCards({ chapter: ch, newText: '平淡的一段正文。', gen: genJson });
    expect(r.cardCreateProposalIds).toEqual([]);
    expect(r.factUpdateProposalIds).toEqual([]);
  });

  it('card-create 提案被接受 → 自動建卡預設重要度 2 星（配角預設，2026-07-14）', async () => {
    const ch = await createChapter({ projectId: pid, title: '星級預設測試章' + Math.random() });
    const genJson: GenJsonFn = async () => ({
      newCharacters: [{ name: '小蝶', aliases: [], facts: [{ text: '小蝶是路邊的賣花女', quote: '小蝶是路邊的賣花女' }] }],
      newFacts: [],
    });
    const r = await runExtractCards({ chapter: ch, newText: '小蝶是路邊的賣花女。', gen: genJson });
    expect(r.cardCreateProposalIds.length).toBe(1);
    const accept = await acceptProposal(r.cardCreateProposalIds[0]);
    expect(accept.ok).toBe(true);
    const list = await listCards(pid);
    const card = list.find((c) => c.title === '小蝶');
    expect(card).toBeTruthy();
    const full = await getCardWithFacts(card!.id);
    expect(full!.fields.stars).toBe(2);
    expect(full!.fields.mentions).toBe(0);
  });
});

describe('card-create applier：接受＝建卡（canon）＋落事實（anchored evidence）', () => {
  it('接受後卡存在、狀態 canon、事實帶正文錨定引句', async () => {
    const ch = await createChapter({ projectId: pid, title: 'card-create applier 測試章' + Math.random() });
    const p = await createProposal({
      projectId: pid, kind: 'card-create', targetType: 'chapter', targetId: ch.id,
      payload: {
        name: '青鴉' + Math.random().toString(36).slice(2, 8),
        aliases: ['鴉先生'],
        facts: [{ text: '青鴉擅使暗器', quote: '青鴉袖中暗器已出，快若閃電' }],
      },
      author: 'gemini',
    });

    const applied = await acceptProposal(p.id);
    expect(applied.ok).toBe(true);
    expect((await getProposal(p.id))!.status).toBe('applied');

    const rows = await listCards(pid, { q: p.payload.name });
    expect(rows.length).toBe(1);
    expect(rows[0].status).toBe('canon');
    expect(rows[0].aliases).toEqual(['鴉先生']);

    const full = await getCardWithFacts(rows[0].id);
    expect(full!.facts.length).toBe(1);
    expect(full!.facts[0].text).toBe('青鴉擅使暗器');
    expect(full!.facts[0].evidence.kind).toBe('anchored');
    expect(full!.facts[0].evidence.chapterId).toBe(ch.id);
    expect(full!.facts[0].evidence.quote).toBe('青鴉袖中暗器已出，快若閃電');
  });

  it('facts 為空也能建卡（正文只帶出名字，暫無可佐證事實）', async () => {
    const ch = await createChapter({ projectId: pid, title: 'card-create 空 facts 測試章' + Math.random() });
    const name = '無事實角色' + Math.random().toString(36).slice(2, 8);
    const p = await createProposal({
      projectId: pid, kind: 'card-create', targetType: 'chapter', targetId: ch.id,
      payload: { name, aliases: [], facts: [] },
    });
    const applied = await acceptProposal(p.id);
    expect(applied.ok).toBe(true);
    const rows = await listCards(pid, { q: name });
    expect(rows.length).toBe(1);
    expect(rows[0].fact_count).toBe(0);
  });
});

describe('POST /api/proposals/:id/accept：text-append 接受後背景觸發萃取（非阻塞）', () => {
  const H = { 'content-type': 'application/json', authorization: 'Bearer dev-token' };

  it('accept 回應不等萃取；萃取跑完後產生 card-create 提案', async () => {
    const ch = await createChapter({ projectId: pid, title: 'accept 觸發萃取測試章' + Math.random() });
    const p = await createProposal({
      projectId: pid, kind: 'text-append', targetId: ch.id,
      payload: { text: '一名神祕劍客「墨白」自暗處現身，擋在眾人面前。' },
    });

    const genJson: GenJsonFn = async () => ({
      newCharacters: [{ name: '墨白', aliases: [], facts: [{ text: '墨白是神祕劍客', quote: '一名神祕劍客「墨白」自暗處現身' }] }],
      newFacts: [],
    });
    __setTestGen(genJson);
    try {
      const { POST } = await import('@/app/api/proposals/[id]/accept/route');
      const res = await POST(new Request('http://x/a', { method: 'POST', headers: H }), { params: Promise.resolve({ id: p.id }) });
      expect(res.status).toBe(200);
      // accept 本身不等萃取——此刻萃取多半還沒跑完，等 __lastRun() 才是決定性的完成點
      await __lastRun();
    } finally {
      __setTestGen(undefined);
    }

    const pending = await listProposals(pid, 'pending');
    const created = pending.find((x) => x.kind === 'card-create' && x.payload.name === '墨白');
    expect(created).toBeTruthy();
    expect(created!.target_id).toBe(ch.id);
  });
});
