-- 체중 is private: only the people in verified_users see it (they are also the only
-- ones who may add records). Until now both tables were public.
-- "verified" can only be asked about oneself, see 20261224_verified_users.sql.
drop policy "weight people are publicly readable" on public.weight_people;
drop policy "weight records are publicly readable" on public.weight_records;

create policy "verified users read weight people"
on public.weight_people for select
to authenticated
using (exists (select 1 from public.verified_users v where v.user_id = (select auth.uid())));

create policy "verified users read weight records"
on public.weight_records for select
to authenticated
using (exists (select 1 from public.verified_users v where v.user_id = (select auth.uid())));

revoke select on public.weight_people, public.weight_records from anon;
