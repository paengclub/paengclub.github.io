-- 인증된 사용자: people who may add weight records from the 체중 tab.
-- The list is kept by hand (SQL only). To add someone:
--   insert into public.verified_users (user_id)
--   select id from auth.users where email = '...';
create table public.verified_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.verified_users enable row level security;
revoke all on public.verified_users from anon, authenticated;
grant select on public.verified_users to authenticated;

-- everyone can only find out about themselves
create policy "own verification is readable"
on public.verified_users for select
to authenticated
using (user_id = (select auth.uid()));

-- who added a record; null = imported by hand, and nobody can change those here
alter table public.weight_records
  add column recorded_by uuid references auth.users(id) on delete set null;
alter table public.weight_records alter column recorded_by set default auth.uid();
create index weight_records_recorded_by_idx on public.weight_records (recorded_by);

-- only what the app needs; recorded_by always comes from its default
revoke insert, update, delete, truncate, references, trigger on public.weight_records from anon, authenticated;
revoke insert, update, delete, truncate, references, trigger on public.weight_people from anon, authenticated;
grant insert (person_id, record_date, weight), update (weight), delete on public.weight_records to authenticated;

create policy "verified users add weight records"
on public.weight_records for insert
to authenticated
with check (
  recorded_by = (select auth.uid())
  and exists (select 1 from public.verified_users v where v.user_id = (select auth.uid()))
  and record_date <= (now() at time zone 'Asia/Seoul')::date
);

create policy "verified users correct their own weight records"
on public.weight_records for update
to authenticated
using (
  recorded_by = (select auth.uid())
  and exists (select 1 from public.verified_users v where v.user_id = (select auth.uid()))
)
with check (recorded_by = (select auth.uid()));

create policy "verified users delete their own weight records"
on public.weight_records for delete
to authenticated
using (
  recorded_by = (select auth.uid())
  and exists (select 1 from public.verified_users v where v.user_id = (select auth.uid()))
);
