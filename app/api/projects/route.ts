import { guard } from '@/lib/auth';
import { CreateProjectSchema } from '@/lib/contracts/projects';
import { deriveLengthPlan } from '@/lib/length-plan';
import { createProject, listProjects } from '@/lib/repos/projects';

export async function GET(req: Request) {
  const g = guard(req);
  if (g) return g;
  return Response.json({ data: await listProjects() });
}

export async function POST(req: Request) {
  const g = guard(req);
  if (g) return g;
  const parsed = CreateProjectSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success)
    return Response.json(
      { error: { code: 'VALIDATION', message: '欄位不合', details: parsed.error.issues } },
      { status: 400 },
    );
  // P-5.2：建立時程式反推配額，存進 params.length_plan
  const plan = parsed.data.lengthPlan ? deriveLengthPlan(parsed.data.lengthPlan) : undefined;
  const p = await createProject({ name: parsed.data.name, lengthPlan: plan });
  return Response.json({ data: p }, { status: 201 });
}
