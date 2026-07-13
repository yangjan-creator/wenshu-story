import { createHash } from 'node:crypto';

// SPEC Y-1：單人工具認證——API 帶 Bearer STORY_APP_TOKEN；web 登入換 httpOnly cookie（存 token 雜湊非原值）。
export function sessionValue(): string {
  return createHash('sha256').update('story:' + process.env.STORY_APP_TOKEN).digest('hex');
}

export function isAuthed(req: Request): boolean {
  // 2026-07-12 老爹拍「先拿掉沒關係，初期個人用」：STORY_AUTH_OPEN=1＝免登入。
  // 要恢復登入牆＝把這個 env 關掉即可，機制保留不拆。
  if (process.env.STORY_AUTH_OPEN === '1') return true;
  const token = process.env.STORY_APP_TOKEN;
  if (!token) return false;
  const auth = req.headers.get('authorization');
  if (auth === `Bearer ${token}`) return true;
  const cookie = req.headers.get('cookie') ?? '';
  return cookie.split(/;\s*/).includes(`story_session=${sessionValue()}`);
}

/** API route 統一守門：未過驗回 401 Response，過驗回 null。 */
export function guard(req: Request): Response | null {
  return isAuthed(req)
    ? null
    : Response.json({ error: { code: 'UNAUTHORIZED', message: '請先登入' } }, { status: 401 });
}
