import { guard } from '@/lib/auth';
import { uuidOr400, notFound } from '@/lib/api-utils';
import { buildProjectMarkdown, buildProjectExport } from '@/lib/repos/export';

type Ctx = { params: Promise<{ id: string }> };

// RFC 5987：ascii fallback + filename* 帶編碼過的原名（書名多為中文，plain filename 撐不住）。
function contentDisposition(name: string, ext: string): string {
  return `attachment; filename="export.${ext}"; filename*=UTF-8''${encodeURIComponent(`${name}.${ext}`)}`;
}

export async function GET(req: Request, ctx: Ctx) {
  const g = guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const bad = uuidOr400(id);
  if (bad) return bad;
  const format = new URL(req.url).searchParams.get('format');
  if (format !== 'md' && format !== 'json')
    return Response.json({ error: { code: 'BAD_FORMAT', message: 'format 只能是 md 或 json' } }, { status: 400 });

  if (format === 'md') {
    const out = await buildProjectMarkdown(id);
    if (!out) return notFound('專案');
    return new Response(out.md, {
      headers: {
        'content-type': 'text/markdown; charset=utf-8',
        'content-disposition': contentDisposition(out.project.name, 'md'),
      },
    });
  }

  const backup = await buildProjectExport(id);
  if (!backup) return notFound('專案');
  return new Response(JSON.stringify(backup, null, 2), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': contentDisposition(backup.project.name, 'json'),
    },
  });
}
