import { describe, it, expect, beforeAll } from 'vitest';
import { execSync } from 'child_process';
import { createProject } from '@/lib/repos/projects';
import { createChapter, getChapter } from '@/lib/repos/chapters';
import { acceptProposal } from '@/lib/repos/proposals';

beforeAll(async () => {
  execSync('node scripts/migrate.mjs');
});


// 外部提案門（2026-07-12 半自動協作）：外部 LLM 接口回交 JSON 的唯一入口
describe('POST /api/projects/:id/proposals（外部提案門）', () => {
  const H = { 'content-type': 'application/json', authorization: 'Bearer dev-token' };

  it('合法 text-append → 201 pending、author=claude；接受後正文追加', async () => {
    const pid = (await createProject({ name: '外部提案書' })).id;
    const ch = await createChapter({ projectId: pid, title: '外門章' });
    const { POST } = await import('@/app/api/projects/[id]/proposals/route');
    const res = await POST(
      new Request('http://x', { method: 'POST', headers: H, body: JSON.stringify({ kind: 'text-append', targetId: ch.id, payload: { text: '外部生成的正文。' } }) }),
      { params: Promise.resolve({ id: pid }) },
    );
    expect(res.status).toBe(201);
    const p = (await res.json()).data;
    expect(p.status).toBe('pending');
    expect(p.author).toBe('claude');
    expect((await acceptProposal(p.id)).ok).toBe(true);
    expect((await getChapter(ch.id))!.body_md).toContain('外部生成的正文。');
  });

  it('未知 kind / 跨書 targetId → 擋下', async () => {
    const pid = (await createProject({ name: '外部提案書2' })).id;
    const other = (await createProject({ name: '別書' })).id;
    const chOther = await createChapter({ projectId: other, title: '別書章' });
    const { POST } = await import('@/app/api/projects/[id]/proposals/route');
    const r1 = await POST(
      new Request('http://x', { method: 'POST', headers: H, body: JSON.stringify({ kind: 'chapter-nuke', targetId: chOther.id, payload: {} }) }),
      { params: Promise.resolve({ id: pid }) },
    );
    expect(r1.status).toBe(400);
    const r2 = await POST(
      new Request('http://x', { method: 'POST', headers: H, body: JSON.stringify({ kind: 'text-append', targetId: chOther.id, payload: { text: 'x' } }) }),
      { params: Promise.resolve({ id: pid }) },
    );
    expect(r2.status).toBe(404); // 跨書＝視同不存在
  });
});
