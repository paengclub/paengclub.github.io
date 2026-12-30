create table if not exists public.weight_people (
  id text primary key,
  name text not null check (char_length(trim(name)) >= 1 and char_length(trim(name)) <= 40),
  goal text not null default 'loss' check (goal in ('loss', 'gain', 'maintain')),
  color text not null default '#2f7dd3' check (char_length(color) <= 24),
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.weight_records (
  id uuid primary key default gen_random_uuid(),
  person_id text not null references public.weight_people(id) on delete cascade,
  record_date date not null,
  weight double precision not null check (weight > 0 and weight < 300),
  memo text not null default '' check (char_length(memo) <= 300),
  created_at timestamptz not null default now(),
  unique (person_id, record_date)
);

alter table public.weight_people enable row level security;
alter table public.weight_records enable row level security;

drop policy if exists "weight people are publicly readable" on public.weight_people;
create policy "weight people are publicly readable"
on public.weight_people for select
to anon, authenticated
using (true);

drop policy if exists "weight records are publicly readable" on public.weight_records;
create policy "weight records are publicly readable"
on public.weight_records for select
to anon, authenticated
using (true);

insert into public.weight_people (id, name, goal, color, sort_order) values
  ('paeng', 'paeng', 'loss', '#2f7dd3', 0),
  ('okh', 'okh', 'gain', '#d16a45', 1)
on conflict (id) do update set
  name = excluded.name,
  goal = excluded.goal,
  color = excluded.color,
  sort_order = excluded.sort_order;

-- The first records were inserted here too. They are private now
-- (20261231_weight_private.sql), so this public file no longer lists them.
