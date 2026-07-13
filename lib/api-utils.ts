// 共用 API 工具（Plan 03 硬化：路徑參數無效 UUID 回 400，不再 500）
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(v: string): boolean {
  return UUID_RE.test(v);
}

/** 路徑參數驗證：無效回 400 Response，有效回 null。 */
export function uuidOr400(v: string): Response | null {
  return isUuid(v)
    ? null
    : Response.json({ error: { code: 'BAD_ID', message: '路徑 ID 不是有效 UUID' } }, { status: 400 });
}

export function notFound(what = '資源') {
  return Response.json({ error: { code: 'NOT_FOUND', message: `${what}不存在` } }, { status: 404 });
}

export function conflict(current: unknown) {
  // API-2 樂觀鎖：帶回目前版本內容，呼叫端（人或 agent）自行合併
  return Response.json(
    { error: { code: 'VERSION_CONFLICT', message: '版本已前進，請取回最新內容合併' }, current },
    { status: 409 },
  );
}
