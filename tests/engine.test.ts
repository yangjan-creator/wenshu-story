import { describe, it, expect, beforeAll } from 'vitest';
import { execSync } from 'child_process';
import { createHash } from 'node:crypto';
import { createProject } from '@/lib/repos/projects';
import { createCard, updateCard } from '@/lib/repos/cards';
import { addFact } from '@/lib/repos/facts';
import { createChapter, patchChapter, getChapter, insertChapterAfter } from '@/lib/repos/chapters';
import { assembleDraftBeat } from '@/lib/assembler';
import { createProposal, acceptProposal, rejectProposal, getProposal } from '@/lib/repos/proposals';
import { reindexProject } from '@/lib/rag';
import type { Embedder } from '@/lib/gemini';

const fakeEmbed: Embedder = async (texts) =>
  texts.map((t) => {
    const h = createHash('sha256').update(t).digest();
    return Array.from({ length: 768 }, (_, i) => (h[i % 32] - 128) / 128);
  });

let pid: string;
let chId: string;

beforeAll(async () => {
  execSync('node scripts/migrate.mjs');
  pid = (await createProject({ name: '引擎測試書' })).id;
  // 鐵律卡＋風格卡＋人物卡（含未來章隱線條）
  const rule = await createCard({ projectId: pid, type: 'rule', title: '單一視角' });
  await addFact({ cardId: rule.id, text: '全文唯一視角＝澈，他人內心不可直寫' });
  await updateCard(rule.id, { status: 'canon' });
  const chiyao = await createCard({ projectId: pid, type: 'character', title: '赤瑤' });
  const ch1 = await createChapter({ projectId: pid, title: '離宮' });
  chId = ch1.id;
  const chLater = await insertChapterAfter(ch1.id, '身分揭曉章');
  await addFact({ cardId: chiyao.id, text: '失憶少女，護難民營孤兒' });
  await addFact({ cardId: chiyao.id, text: '鳳凰之後', revealAtChapterId: chLater!.id }); // 揭曉在後章
  await updateCard(chiyao.id, { status: 'canon' });
  await patchChapter(chId, 1, {
    outlineMd: '澈自願離宮尋鏡',
    beats: [
      { no: 1, summary: '天降異相，皇都血光三日', card_refs: [chiyao.id] },
      { no: 2, summary: '鬼谷子占出鏡的卦' },
    ],
  });
  await reindexProject(pid, fakeEmbed);
});

describe('組裝器（§7 六層）', () => {
  it('六層齊備＋鐵律進 system＋下一拍預告＋條級隱線標記', async () => {
    const ch = (await getChapter(chId))!;
    const asm = await assembleDraftBeat({ chapter: ch, beat: ch.beats[0], embedder: fakeEmbed });
    expect(asm.system).toContain('唯一視角＝澈');           // 鐵律層進 system
    expect(asm.system).toContain('1,100 字');               // 輸出規格
    expect(asm.user).toContain('【本拍 1-1】');             // 本拍任務
    expect(asm.user).toContain('下一拍預告（勿寫入）');      // 防越界
    expect(asm.user).toContain('失憶少女');                 // 綁卡事實條
    expect(asm.user).toContain('〔隱線·「身分揭曉章」前不可明寫'); // 🔴 條級隱線標記
    expect(asm.report.layers.length).toBe(7); // Plan 07B：+前情摘要層
  });
});

describe('提案匣（§16 文字類 apply）', () => {
  it('text-append：接受＝尾接段＋自動版本快照；拒絕不動正文', async () => {
    const ch = (await getChapter(chId))!;
    const p1 = await createProposal({ projectId: pid, kind: 'text-append', targetId: chId, payload: { text: '天崩了一角。' } });
    expect((await acceptProposal(p1.id)).ok).toBe(true);
    expect((await getChapter(chId))!.body_md).toContain('天崩了一角');
    const p2 = await createProposal({ projectId: pid, kind: 'text-append', targetId: chId, payload: { text: '不該出現的段' } });
    await rejectProposal(p2.id);
    expect((await getChapter(chId))!.body_md).not.toContain('不該出現');
    expect((await getProposal(p2.id))!.status).toBe('rejected');
  });

  it('🔴 text-revision：錨句唯一→替換；錨句消失→conflict 不硬套', async () => {
    const ok = await createProposal({
      projectId: pid, kind: 'text-revision', targetId: chId,
      payload: { anchor_quote: '天崩了一角。', replacement: '天崩了一角，血色的異相掛了三日。' },
    });
    expect((await acceptProposal(ok.id)).ok).toBe(true);
    expect((await getChapter(chId))!.body_md).toContain('血色的異相');

    const gone = await createProposal({
      projectId: pid, kind: 'text-revision', targetId: chId,
      payload: { anchor_quote: '已經不存在的句子', replacement: 'X' },
    });
    const r = await acceptProposal(gone.id);
    expect(r.ok).toBe(false);
    expect((await getProposal(gone.id))!.status).toBe('conflict');
  });

  it('未知 kind → 拒收（§20.7 收發對等）', async () => {
    const p = await createProposal({ projectId: pid, kind: 'text-append', targetId: chId, payload: {} });
    await (await import('@/lib/db')).pool.query(`update proposals set kind='nonexistent-kind' where id=$1`, [p.id]);
    const r = await acceptProposal(p.id);
    expect(!r.ok && r.reason === 'no_applier_for_kind').toBe(true);
  });
});
