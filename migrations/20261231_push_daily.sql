-- Notifications every day at 09:00 (what is left of today) and 21:00 (what is still
-- not done), Seoul time. pg_cron calls the Edge Function supabase/functions/push
-- through pg_net; the function asks push_due() whom to tell and writes the texts.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- No row = both on.
create table public.push_settings (
    user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
    morning boolean not null default true,
    evening boolean not null default true
);
alter table public.push_settings enable row level security;
revoke all on public.push_settings from anon, authenticated;
grant select on public.push_settings to authenticated;
-- user_id only so that an upsert can name it; the policies pin it to the caller
grant insert (user_id, morning, evening), update (user_id, morning, evening) on public.push_settings to authenticated;
create policy "users read their own push settings" on public.push_settings
    for select to authenticated using (user_id = (select auth.uid()));
create policy "users add their own push settings" on public.push_settings
    for insert to authenticated with check (user_id = (select auth.uid()));
create policy "users change their own push settings" on public.push_settings
    for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Who has been dealt with, so that the second try at :05 skips them. Server only.
create table calendar_private.push_sent (
    user_id uuid not null references auth.users(id) on delete cascade,
    day date not null,
    slot text not null check (slot in ('morning', 'evening')),
    sent_at timestamptz not null default now(),
    primary key (user_id, day, slot)
);
alter table calendar_private.push_sent enable row level security;
revoke all on calendar_private.push_sent from public, anon, authenticated;

-- What the timer proves itself with. Made here and never shown.
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'push_cron', 'pg_cron -> supabase/functions/push');

-- Everyone to tell now, with what the function needs to work out their day the way the
-- calendar does (lib/calendar-core.js): entries of that day, all repeating ones, the
-- changes to that date. Entries in categories hidden from the month are left out.
create function public.push_due(p_secret text, p_slot text) returns jsonb
    language plpgsql security definer set search_path = '' as $$
declare
    today date := (now() at time zone 'Asia/Seoul')::date;
begin
    if p_slot is null or p_slot not in ('morning', 'evening') or not exists (
        select 1 from vault.decrypted_secrets where name = 'push_cron' and decrypted_secret = p_secret) then
        raise exception 'not allowed' using errcode = '42501';
    end if;
    return jsonb_build_object('day', today, 'users', coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', c.user_id,
            'devices', (select jsonb_agg(jsonb_build_object('endpoint', d.endpoint, 'p256dh', d.p256dh, 'auth', d.auth))
                from public.push_devices d where d.user_id = c.user_id),
            'items', coalesce((select jsonb_agg(jsonb_build_object(
                    'id', i.id, 'title', i.title, 'start_date', i.start_date, 'end_date', i.end_date,
                    'start_minute', i.start_minute, 'is_done', i.is_done, 'sort_order', i.sort_order, 'created_at', i.created_at,
                    'repeat_type', i.repeat_type, 'repeat_weekdays', i.repeat_weekdays, 'repeat_until', i.repeat_until))
                from public.calendar_items i left join public.calendar_categories k on k.id = i.category_id
                where i.user_id = c.user_id and i.start_date <= today and coalesce(k.is_visible, true)
                  and (i.end_date >= today or i.repeat_type is not null and coalesce(i.repeat_until, today) >= today)), '[]'::jsonb),
            'overrides', coalesce((select jsonb_agg(jsonb_build_object(
                    'item_id', o.item_id, 'occurrence_date', o.occurrence_date, 'title', o.title,
                    'sort_order', o.sort_order, 'is_done', o.is_done, 'is_deleted', o.is_deleted))
                from public.calendar_item_overrides o join public.calendar_items i on i.id = o.item_id
                where i.user_id = c.user_id and o.occurrence_date = today), '[]'::jsonb)))
        from public.calendars c left join public.push_settings s on s.user_id = c.user_id
        where c.is_active
          and coalesce(case p_slot when 'morning' then s.morning else s.evening end, true)
          and exists (select 1 from public.push_devices d where d.user_id = c.user_id)
          and not exists (select 1 from calendar_private.push_sent t
              where t.user_id = c.user_id and t.day = today and t.slot = p_slot)), '[]'::jsonb));
end $$;

create function public.push_done(p_user uuid, p_day date, p_slot text) returns void
    language sql security definer set search_path = '' as $$
    insert into calendar_private.push_sent (user_id, day, slot) values (p_user, p_day, p_slot) on conflict do nothing;
    delete from calendar_private.push_sent where day < p_day - 30;
$$;
revoke execute on function public.push_due(text, text), public.push_done(uuid, date, text) from public, anon, authenticated;
grant execute on function public.push_due(text, text), public.push_done(uuid, date, text) to service_role;

create function calendar_private.push_call(p_slot text) returns bigint
    language sql security definer set search_path = '' as $$
    select net.http_post(
        url := 'https://zzxlzczjseeudhwjnwdm.supabase.co/functions/v1/push',
        headers := jsonb_build_object('Content-Type', 'application/json',
            'x-push-cron', (select decrypted_secret from vault.decrypted_secrets where name = 'push_cron')),
        body := jsonb_build_object('slot', p_slot),
        timeout_milliseconds := 60000);
$$;
revoke execute on function calendar_private.push_call(text) from public, anon, authenticated;

-- In UTC: 09:00 and 21:00 in Seoul, and once more five minutes later for whoever could
-- not be reached the first time.
select cron.schedule('push-morning', '0,5 0 * * *', $$select calendar_private.push_call('morning')$$);
select cron.schedule('push-evening', '0,5 12 * * *', $$select calendar_private.push_call('evening')$$);
