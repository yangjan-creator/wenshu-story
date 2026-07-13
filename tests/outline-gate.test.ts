import { describe, it, expect, beforeAll } from 'vitest';
import { execSync } from 'child_process';
import { createProject } from '@/lib/repos/projects';
import { createChapter, patchChapter, getChapter } from '@/lib/repos/chapters';

// SPEC_原子事實治理 §3 大綱閘門：draft-beat/batch-draft 未確認大綱前不可生成正文；
// revise-span 不受此閘；beats/outline_md 真的變動時程式自動撤銷已確認狀態（改了就要重新確認）。

const H = { 'content-type': 'application/json', authorization: 'Bearer dev-token' };

let pid: string;
beforeAll(async () => {
  execSync('node scripts/migrate.mjs');
  pid = (await createProject({ name: '大綱閘門測試書' })).id;
});

describe('generate draft-beat：大綱未確認 → 422 OUTLINE_NOT_CONFIRMED', () => {
  it('非串流路徑', async () => {
    const ch = await createChapter({ projectId: pid, title: '未確認章' });
    await patchChapter(ch.id, 1, { outlineMd: '大綱', beats: [{ no: 1, summary: '第一拍' }] });
    const { POST } = await import('@/app/api/chapters/[id]/generate/route');
    const res = await POST(
      new Request('http://x/g', { method: 'POST', headers: H, body: JSON.stringify({ mode: 'draft-beat', beatNo: 1 }) }),
      { params: Promise.resolve({ id: ch.id }) },
    );
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.code).toBe('OUTLINE_NOT_CONFIRMED');
  });

  it('串流路徑（?stream=1）——閘門檢查在開串流之前，回一般 JSON 422 不是 SSE', async () => {
    const ch = await createChapter({ projectId: pid, title: '未確認章-串流' });
    await patchChapter(ch.id, 1, { outlineMd: '大綱', beats: [{ no: 1, summary: '第一拍' }] });
    const { POST } = await import('@/app/api/chapters/[id]/generate/route');
    const res = await POST(
      new Request('http://x/g?stream=1', { method: 'POST', headers: H, body: JSON.stringify({ mode: 'draft-beat', beatNo: 1 }) }),
      { params: Promise.resolve({ id: ch.id }) },
    );
    expect(res.status).toBe(422);
    expect(res.headers.get('content-type')).not.toContain('text/event-stream');
    const body = await res.json();
    expect(body.error.code).toBe('OUTLINE_NOT_CONFIRMED');
  });

  it('確認大綱後，閘門檢查通過（往下走到真正呼叫模型那一步——無 API key 會在生成階段失敗，不是 422）', async () => {
    const ch = await createChapter({ projectId: pid, title: '已確認章' });
    await patchChapter(ch.id, 1, { outlineMd: '大綱', beats: [{ no: 1, summary: '第一拍' }] });
    const confirmed = (await getChapter(ch.id))!;
    await patchChapter(ch.id, confirmed.version, { flags: { outline_confirmed: true } });
    const { POST } = await import('@/app/api/chapters/[id]/generate/route');
    const res = await POST(
      new Request('http://x/g', { method: 'POST', headers: H, body: JSON.stringify({ mode: 'draft-beat', beatNo: 1 }) }),
      { params: Promise.resolve({ id: ch.id }) },
    );
    // 過閘門後才會嘗試真的呼叫 Gemini；測試環境無 GEMINI_API_KEY，預期是 502 GENERATE_FAILED 而非 422
    expect(res.status).not.toBe(422);
  });
});

describe('generate revise-span：不受大綱閘門管', () => {
  it('大綱未確認，revise-span 仍放行到生成階段（非 422）', async () => {
    const ch = await createChapter({ projectId: pid, title: '修訂章' });
    await patchChapter(ch.id, 1, { bodyMd: '原句在這裡。' });
    const { POST } = await import('@/app/api/chapters/[id]/generate/route');
    const res = await POST(
      new Request('http://x/g', {
        method: 'POST', headers: H,
        body: JSON.stringify({ mode: 'revise-span', span: '原句在這裡。', instruction: '改得更好' }),
      }),
      { params: Promise.resolve({ id: ch.id }) },
    );
    expect(res.status).not.toBe(422);
  });
});

describe('patchChapter：beats/outline_md 變動自動撤銷 outline_confirmed', () => {
  it('已確認 → 真的改 beats → 自動變回未確認', async () => {
    const ch = await createChapter({ projectId: pid, title: '撤銷測試章' });
    await patchChapter(ch.id, 1, { outlineMd: '大綱', beats: [{ no: 1, summary: '第一拍' }] });
    const c1 = (await getChapter(ch.id))!;
    await patchChapter(ch.id, c1.version, { flags: { outline_confirmed: true } });
    const c2 = (await getChapter(ch.id))!;
    expect(c2.flags.outline_confirmed).toBe(true);

    const r = await patchChapter(ch.id, c2.version, { beats: [{ no: 1, summary: '改過的第一拍' }] });
    expect(r.ok).toBe(true);
    expect((r as any).chapter.flags.outline_confirmed).toBe(false);
  });

  it('已確認 → 真的改 outline_md → 自動變回未確認', async () => {
    const ch = await createChapter({ projectId: pid, title: '撤銷測試章2' });
    await patchChapter(ch.id, 1, { outlineMd: '大綱', beats: [{ no: 1, summary: '第一拍' }] });
    const c1 = (await getChapter(ch.id))!;
    await patchChapter(ch.id, c1.version, { flags: { outline_confirmed: true } });
    const c2 = (await getChapter(ch.id))!;

    const r = await patchChapter(ch.id, c2.version, { outlineMd: '全新大綱' });
    expect(r.ok).toBe(true);
    expect((r as any).chapter.flags.outline_confirmed).toBe(false);
  });

  it('no-op guard：beats 送出但值完全相同 → 不算變動，仍是 no-op（版本不推進、不撤銷確認）', async () => {
    const ch = await createChapter({ projectId: pid, title: '無變動測試章' });
    await patchChapter(ch.id, 1, { outlineMd: '大綱', beats: [{ no: 1, summary: '第一拍' }] });
    const c1 = (await getChapter(ch.id))!;
    await patchChapter(ch.id, c1.version, { flags: { outline_confirmed: true } });
    const c2 = (await getChapter(ch.id))!;

    const r = await patchChapter(ch.id, c2.version, { beats: [{ no: 1, summary: '第一拍' }] });
    expect(r.ok).toBe(true);
    expect((r as any).chapter.version).toBe(c2.version); // no-op：版本沒推進
    expect((r as any).chapter.flags.outline_confirmed).toBe(true); // 仍確認中
  });

  it('未確認狀態下改 beats → 保持未確認（不會誤把 false 寫成 true）', async () => {
    const ch = await createChapter({ projectId: pid, title: '本來就未確認章' });
    await patchChapter(ch.id, 1, { outlineMd: '大綱', beats: [{ no: 1, summary: '第一拍' }] });
    const c1 = (await getChapter(ch.id))!;
    const r = await patchChapter(ch.id, c1.version, { beats: [{ no: 1, summary: '改過的第一拍' }] });
    expect(r.ok).toBe(true);
    expect((r as any).chapter.flags.outline_confirmed).toBeFalsy();
  });

  it('PATCH { flags: { outline_confirmed: true } } 可獨立確認大綱', async () => {
    const ch = await createChapter({ projectId: pid, title: '確認鈕測試章' });
    const { PATCH } = await import('@/app/api/chapters/[id]/route');
    const res = await PATCH(
      new Request('http://x/c', {
        method: 'PATCH', headers: H,
        body: JSON.stringify({ baseVersion: 1, flags: { outline_confirmed: true } }),
      }),
      { params: Promise.resolve({ id: ch.id }) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.flags.outline_confirmed).toBe(true);
  });
});
