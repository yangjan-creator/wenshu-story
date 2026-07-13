import { describe, it, expect, beforeAll } from 'vitest';
import { execSync } from 'child_process';
import { createProject } from '@/lib/repos/projects';
import { createCard, updateCard } from '@/lib/repos/cards';
import { addFact } from '@/lib/repos/facts';
import { createChapter, patchChapter } from '@/lib/repos/chapters';
import { pool } from '@/lib/db';

// SPEC_原子事實治理 §8 證據漂移偵測：body_md 變動的 patch 成功後，anchored 事實的 quote
// 若不再出現在新正文 → evidence.drifting=true；quote 重新出現 → drifting=false。

let pid: string;
beforeAll(async () => {
  execSync('node scripts/migrate.mjs');
  pid = (await createProject({ name: '漂移偵測測試書' })).id;
});

async function evidenceOf(factId: string): Promise<any> {
  return (await pool.query(`select evidence from card_facts where id=$1`, [factId])).rows[0].evidence;
}

describe('detectDrift（經 patchChapter 觸發）', () => {
  it('quote 從新正文消失 → drifting=true', async () => {
    const card = await createCard({ projectId: pid, type: 'character', title: '漂移測試角色' });
    const ch = await createChapter({ projectId: pid, title: '漂移測試章' });
    const fact = await addFact({
      cardId: card.id, text: '一句事實',
      evidence: { kind: 'anchored', chapterId: ch.id, quote: '獨特的原句佐證片段' },
    });
    await updateCard(card.id, { status: 'canon' });
    await patchChapter(ch.id, 1, { bodyMd: '正文裡含有獨特的原句佐證片段，前後都是別的字。' });
    expect((await evidenceOf(fact.id)).drifting).toBeUndefined();

    await patchChapter(ch.id, 2, { bodyMd: '正文改寫過了，原句已經不在這裡。' });
    expect((await evidenceOf(fact.id)).drifting).toBe(true);
  });

  it('quote 重新出現在後續 patch → drifting 清回 false', async () => {
    const card = await createCard({ projectId: pid, type: 'character', title: '漂移復原測試角色' });
    const ch = await createChapter({ projectId: pid, title: '漂移復原測試章' });
    const fact = await addFact({
      cardId: card.id, text: '一句事實',
      evidence: { kind: 'anchored', chapterId: ch.id, quote: '會消失又回來的片段' },
    });
    await updateCard(card.id, { status: 'canon' });
    await patchChapter(ch.id, 1, { bodyMd: '正文裡含有會消失又回來的片段，這裡先放著。' });
    await patchChapter(ch.id, 2, { bodyMd: '被改掉了，片段不見了。' });
    expect((await evidenceOf(fact.id)).drifting).toBe(true);

    await patchChapter(ch.id, 3, { bodyMd: '又改回來了，會消失又回來的片段重新出現。' });
    expect((await evidenceOf(fact.id)).drifting).toBe(false);
  });

  it('bodyMd 沒變（只改 title）→ 不掃描、不動 evidence', async () => {
    const card = await createCard({ projectId: pid, type: 'character', title: '不動測試角色' });
    const ch = await createChapter({ projectId: pid, title: '不動測試章' });
    const fact = await addFact({
      cardId: card.id, text: '一句事實',
      evidence: { kind: 'anchored', chapterId: ch.id, quote: '不會被掃到的片段' },
    });
    await updateCard(card.id, { status: 'canon' });
    // 先讓 quote 出現在正文裡（未漂移），再只改 title——確認純改 title 不會誤觸發掃描。
    await patchChapter(ch.id, 1, { bodyMd: '正文裡含有不會被掃到的片段，先確保未漂移。' });
    expect((await evidenceOf(fact.id)).drifting).toBeUndefined();
    await patchChapter(ch.id, 2, { title: '改個標題而已' });
    expect((await evidenceOf(fact.id)).drifting).toBeUndefined();
  });

  it('別章的 anchored 事實不受本章 patch 影響', async () => {
    const card = await createCard({ projectId: pid, type: 'character', title: '跨章測試角色' });
    const chA = await createChapter({ projectId: pid, title: '跨章測試章A' });
    const chB = await createChapter({ projectId: pid, title: '跨章測試章B' });
    const fact = await addFact({
      cardId: card.id, text: '一句事實',
      evidence: { kind: 'anchored', chapterId: chA.id, quote: '只錨定在A章的片段' },
    });
    await updateCard(card.id, { status: 'canon' });
    await patchChapter(chA.id, 1, { bodyMd: '這裡有只錨定在A章的片段。' });
    await patchChapter(chB.id, 1, { bodyMd: 'B章正文，完全不提那個片段。' });
    expect((await evidenceOf(fact.id)).drifting).toBeUndefined();
  });
});
