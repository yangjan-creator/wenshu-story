-- STORY 001_init：SPEC §5 全量 schema。引用全 UUID（顯示編號動態算）；封存語意 §18.6。
create extension if not exists vector;
create extension if not exists pg_trgm;

create table projects (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  status text not null default 'active',           -- active|archived
  params jsonb not null default '{}',              -- length_plan / level_labels / gen 參數
  created_at timestamptz not null default now()
);

create table volumes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  sort_key numeric not null,
  kind text not null default 'volume',             -- volume|group（組層共用本表，parent 指 volume）
  parent_id uuid references volumes(id),
  title text not null
);

create table chapters (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  volume_id uuid references volumes(id),
  sort_key numeric not null,
  title text not null default '',
  outline_md text not null default '',
  beats jsonb not null default '[]',
  body_md text not null default '',
  status text not null default 'outline',          -- outline|draft|revising|final|archived
  version int not null default 1,
  flags jsonb not null default '{}'
);
create index idx_chapters_project_sort on chapters(project_id, sort_key);

create table cards (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  type text not null,                              -- character|object|faction|location|term|lore|rule|style
  title text not null,
  aliases text[] not null default '{}',
  parent_card_id uuid references cards(id),
  fields jsonb not null default '{}',
  notes_md text not null default '',
  tags text[] not null default '{}',
  status text not null default 'draft',            -- draft|canon|archived
  reveal_at_chapter_id uuid references chapters(id),
  version int not null default 1
);
create index idx_cards_project on cards(project_id);

create table card_facts (
  id uuid primary key default gen_random_uuid(),
  card_id uuid not null references cards(id),
  sort_key numeric not null,
  text text not null,
  tags text[] not null default '{}',
  evidence jsonb not null default '{"kind":"manual"}',
  reveal_at_chapter_id uuid references chapters(id),
  status text not null default 'active',           -- active|archived
  version int not null default 1
);
create index idx_facts_card on card_facts(card_id);

create table fact_tags (
  project_id uuid not null references projects(id),
  tag text not null,
  usage_count int not null default 0,
  primary key(project_id, tag)
);

create table card_versions (
  card_id uuid not null references cards(id),
  version int not null,
  snapshot jsonb not null,
  author text not null,
  at timestamptz not null default now(),
  primary key(card_id, version)
);

create table card_relations (
  from_card uuid not null references cards(id),
  to_card uuid not null references cards(id),
  label text not null default '',
  primary key(from_card, to_card, label)
);

create table card_merges (
  old_card_id uuid primary key,
  new_card_id uuid not null,
  at timestamptz not null default now()
);

create table chapter_cards (
  chapter_id uuid not null references chapters(id),
  card_id uuid not null references cards(id),
  source text not null default 'manual',
  primary key(chapter_id, card_id)
);

create table events (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  track text not null,
  time_key numeric not null,
  title text not null,
  body_md text not null default '',
  participants uuid[] not null default '{}',
  visibility text not null default 'offscreen',    -- onscreen|offscreen
  chapter_id uuid references chapters(id),
  reveal_chapter_id uuid references chapters(id),
  version int not null default 1
);

create table chapter_events (
  chapter_id uuid not null references chapters(id),
  event_id uuid not null references events(id),
  kind text not null,                              -- renders|concurrent
  primary key(chapter_id, event_id)
);

create table foreshadows (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  name text not null,
  truth_md text not null default '',
  event_id uuid references events(id),
  payoff_chapter_id uuid references chapters(id),
  status text not null default 'planned'           -- planned|planted|paid|orphan
);

create table foreshadow_refs (
  foreshadow_id uuid not null references foreshadows(id),
  chapter_id uuid not null references chapters(id),
  beat_no int not null default 0,
  kind text not null,                              -- plant|payoff
  excerpt text not null default '',
  primary key(foreshadow_id, chapter_id, kind, beat_no)
);

create table proposals (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  batch_id uuid,
  kind text not null,
  target_type text,
  target_id uuid,
  payload jsonb not null,
  author text not null,                            -- gemini|claude
  status text not null default 'pending',          -- pending|applied|rejected|conflict|failed
  at timestamptz not null default now()
);

create table revisions (
  id uuid primary key default gen_random_uuid(),
  chapter_id uuid not null references chapters(id),
  author text not null,                            -- user|claude|gemini
  kind text not null default 'edit',
  batch_id uuid,
  base_version int not null,
  snapshot_body text not null,
  diff text not null default '',
  label text,
  at timestamptz not null default now()
);
create index idx_revisions_chapter on revisions(chapter_id, at desc);

create table chunks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  source_type text not null,                       -- card|chapter|event|ref
  source_id uuid not null,
  chunk_no int not null,
  text text not null,
  hash text not null,
  embedding vector(768),
  meta jsonb not null default '{}'
);
create index idx_chunks_project on chunks(project_id);
create index idx_chunks_trgm on chunks using gin (text gin_trgm_ops);

create table issues (
  id uuid primary key default gen_random_uuid(),
  chapter_id uuid not null references chapters(id),
  type text not null,
  detail jsonb not null,
  status text not null default 'open',             -- open|fixed|dismissed
  reason text
);

create table ref_docs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  title text not null,
  body text not null,
  at timestamptz not null default now()
);

create table gen_calls (
  id uuid primary key default gen_random_uuid(),
  project_id uuid,
  mode text not null,
  prompt_tokens int,
  output_tokens int,
  ms int,
  meta jsonb not null default '{}',
  at timestamptz not null default now()
);

create table chat_sessions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  title text not null default '',
  at timestamptz not null default now()
);

create table chat_messages (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references chat_sessions(id),
  role text not null,                              -- user|ai
  text text not null,
  context jsonb not null default '{}',
  proposal_ids uuid[] not null default '{}',
  at timestamptz not null default now()
);
