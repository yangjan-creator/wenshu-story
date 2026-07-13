import { describe, it, expect, beforeAll } from 'vitest';
import { execSync } from 'child_process';
import { createProject } from '@/lib/repos/projects';
import { createCard, getCardWithFacts, updateCard, archiveCard, listCards, listCardVersions } from '@/lib/repos/cards';
import { addFact, updateFact, archiveFact, reorderFact, moveFact } from '@/lib/repos/facts';

let pid: string;
beforeAll(async () => {
  execSync('node scripts/migrate.mjs');
  pid = (await createProject({ name: '卡庫測試書' })).id;
});

describe('卡庫（C-1/2/2.1/3/4/6/9 + 封存語意）', () => {
  it('建卡＋事實條全生命週期：增/改/拖排/搬卡/封存', async () => {
    const chiyao = await createCard({ projectId: pid, type: 'character', title: '赤瑤', aliases: ['鳳凰之後'] });
    const mingxiao = await createCard({ projectId: pid, type: 'character', title: '明霄' });

    // 增三條事實
    const f1 = await addFact({ cardId: chiyao.id, text: '失憶少女，在難民營護孤兒', tags: ['#人設'] });
    const f2 = await addFact({ cardId: chiyao.id, text: '鳳凰之後（隱線）', tags: ['#血脈'] });
    const f3 = await addFact({ cardId: chiyao.id, text: '以鳳焰療癒與遠射', tags: ['#戰鬥'] });
    let card = (await getCardWithFacts(chiyao.id))!;
    expect(card.facts.map((f) => f.id)).toEqual([f1.id, f2.id, f3.id]); // 依序加在尾端

    // 拖排：f3 移到最前
    await reorderFact(f3.id, null);
    card = (await getCardWithFacts(chiyao.id))!;
    expect(card.facts.map((f) => f.id)).toEqual([f3.id, f1.id, f2.id]);

    // 拖排：f1 移到 f2 之後
    await reorderFact(f1.id, f2.id);
    card = (await getCardWithFacts(chiyao.id))!;
    expect(card.facts.map((f) => f.id)).toEqual([f3.id, f2.id, f1.id]);

    // 改一條
    await updateFact(f2.id, { text: '鳳凰之後——妖族公主', tags: ['#血脈', '#身分'] });
    card = (await getCardWithFacts(chiyao.id))!;
    expect(card.facts.find((f) => f.id === f2.id)!.text).toContain('妖族公主');

    // 搬卡：f1 歸戶到明霄
    await moveFact(f1.id, mingxiao.id);
    expect((await getCardWithFacts(chiyao.id))!.facts.length).toBe(2);
    expect((await getCardWithFacts(mingxiao.id))!.facts.map((f) => f.id)).toEqual([f1.id]);

    // 封存一條：退出視圖但留痕
    await archiveFact(f2.id);
    expect((await getCardWithFacts(chiyao.id))!.facts.length).toBe(1);
  });

  it('排序錨不同卡 → 拒絕', async () => {
    const a = await createCard({ projectId: pid, type: 'object', title: '衍金' });
    const b = await createCard({ projectId: pid, type: 'object', title: '人類鏡' });
    const fa = await addFact({ cardId: a.id, text: '吸能自癒' });
    const fb = await addFact({ cardId: b.id, text: '太一良知所化' });
    expect(await reorderFact(fa.id, fb.id)).toBeNull();
  });

  it('PATCH meta＝版本快照（C-3）＋升正典（C-4）＋別名（C-9）', async () => {
    const c = await createCard({ projectId: pid, type: 'faction', title: '仙族' });
    await updateCard(c.id, { aliases: ['天庭', '崑崙仙門'], status: 'canon' });
    const after = (await getCardWithFacts(c.id))!;
    expect(after.status).toBe('canon');
    expect(after.aliases).toContain('天庭');
    expect(after.version).toBe(2);
    const versions = await listCardVersions(c.id);
    expect(versions.length).toBe(1); // 舊版快照存了一筆
    expect(versions[0].version).toBe(1);
  });

  it('列表過濾/搜尋（C-6：正名/別名/事實條內文都搜得到）＋封存卡退出預設列表', async () => {
    const c = await createCard({ projectId: pid, type: 'term', title: '歸一', aliases: ['滅世儀式'] });
    await addFact({ cardId: c.id, text: '靈樞的滅世意志，披著天道外衣' });

    expect((await listCards(pid, { q: '滅世儀式' })).some((x) => x.id === c.id)).toBe(true); // 搜別名
    expect((await listCards(pid, { q: '天道外衣' })).some((x) => x.id === c.id)).toBe(true); // 搜事實條
    expect((await listCards(pid, { type: 'term' })).every((x) => x.type === 'term')).toBe(true);

    await archiveCard(c.id);
    expect((await listCards(pid)).some((x) => x.id === c.id)).toBe(false); // 預設不含封存
    expect((await listCards(pid, { status: 'archived' })).some((x) => x.id === c.id)).toBe(true); // 明指可見
  });
});
