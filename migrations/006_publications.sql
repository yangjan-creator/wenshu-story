-- 006：公開閱讀平台 M1 Slice A
-- 發佈＝凍結快照。公開 /read 與 /api/public/* 只讀本表，不讀 chapters/cards/proposals/gen_calls。
create table publications (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  episode_no int not null,
  title text not null,
  body_md text not null,
  source_chapter_ids uuid[] not null default '{}',
  published_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(project_id, episode_no)
);

create index idx_publications_project_episode on publications(project_id, episode_no);
