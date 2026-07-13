-- 004：修訂快照補全（老爹 2026-07-12 拍：只存正文快照漏了 beats/outline/title 變動，
-- 真事故：某章 beats 改了 5 版，revisions 一筆都沒有，等於沒有可還原的歷史）
-- snapshot = 整章快照（title/outline_md/beats/body_md/status/volume_id），涵蓋 snapshot_body 涵蓋不到的欄位。
-- snapshot_body 保留：舊 row 沒有 snapshot 時仍可只還原正文（back-compat）。
alter table revisions add column snapshot jsonb;
