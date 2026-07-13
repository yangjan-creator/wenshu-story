-- 003：批次工作佇列（M1 簡版）＋卷層前情摘要（分層摘要——長篇記憶，SPEC Plan 07B）
create table jobs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  kind text not null,                -- batch-draft
  params jsonb not null,
  status text not null default 'pending',  -- pending|running|done|failed
  progress jsonb not null default '{}',    -- {done:n,total:n,current:'1-3'}
  result jsonb not null default '{}',      -- {proposal_ids:[...], errors:[...]}
  at timestamptz not null default now()
);
alter table volumes add column summary_md text not null default '';
