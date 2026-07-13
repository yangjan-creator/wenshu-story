import { sessionValue } from '@/lib/auth';

export async function POST(req: Request) {
  const { token } = await req.json().catch(() => ({}));
  if (token !== process.env.STORY_APP_TOKEN)
    return Response.json({ error: { code: 'BAD_TOKEN', message: '權杖不對' } }, { status: 401 });
  return new Response(JSON.stringify({ ok: true }), {
    headers: {
      'content-type': 'application/json',
      'set-cookie': `story_session=${sessionValue()}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`,
    },
  });
}
