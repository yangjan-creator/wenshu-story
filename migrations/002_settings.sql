-- 002：全域設定表（老爹 2026-07-12 拍：模型要能後台選擇——主力生成模型與調度小模型）
-- 讀取順序（生成端遵守）：settings 表 → env 預設（GEMINI_MODEL / GEMINI_MODEL_LITE）
create table settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
