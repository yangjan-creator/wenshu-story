import { describe, it, expect, beforeAll } from 'vitest';
import { execSync } from 'child_process';
// DATABASE_URL 由 vitest.config.ts test.env 設定（先於 import，避開 ESM 提升陷阱）
import { createProject, listProjects, getProject, updateProject, archiveProject } from '@/lib/repos/projects';

beforeAll(() => {
  execSync('node scripts/migrate.mjs');
});

describe('projects repo（SPEC P-1/P-5）', () => {
  it('CRUD + 封存（軟刪）+ length_plan 存 params', async () => {
    const p = await createProject({ name: '測試書', lengthPlan: { targetWords: 1000 } });
    expect(p.id).toMatch(/[0-9a-f-]{36}/);
    expect((await getProject(p.id))!.params.length_plan.targetWords).toBe(1000);

    await updateProject(p.id, { name: '改名書' });
    expect((await getProject(p.id))!.name).toBe('改名書');

    await archiveProject(p.id);
    expect((await listProjects()).find((x) => x.id === p.id)).toBeUndefined(); // 預設列表不含封存
    expect((await getProject(p.id))!.status).toBe('archived'); // 但資料還在（封存不刪除）
  });
});
