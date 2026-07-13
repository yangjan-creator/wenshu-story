import { guard } from '@/lib/auth';
import { getProject, updateProject, archiveProject } from '@/lib/repos/projects';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const p = await getProject((await ctx.params).id);
  return p
    ? Response.json({ data: p })
    : Response.json({ error: { code: 'NOT_FOUND', message: '專案不存在' } }, { status: 404 });
}

export async function PATCH(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const body = await req.json().catch(() => ({}));
  const { id } = await ctx.params;
  await updateProject(id, { name: body.name, params: body.params });
  return Response.json({ data: await getProject(id) });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  await archiveProject((await ctx.params).id); // 封存不刪除（§18.4）
  return new Response(null, { status: 204 });
}
