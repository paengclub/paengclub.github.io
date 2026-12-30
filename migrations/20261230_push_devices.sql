-- Notifications: the devices (one per browser or installed app) that asked for them.
-- A device registers itself (lib/push.js); the Edge Function supabase/functions/push
-- sends to them.
create table public.push_devices (
    -- the address the browser's push service gave this device; new every time
    endpoint text primary key check (char_length(endpoint) <= 1000 and endpoint ~
        '^https://(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*notify\.windows\.com)/'),
    user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
    p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
    auth text not null check (auth ~ '^[A-Za-z0-9_-]{22}$'),
    created_at timestamptz not null default now()
);
create index push_devices_user_idx on public.push_devices (user_id);

alter table public.push_devices enable row level security;
revoke all on public.push_devices from anon, authenticated;
grant select, delete on public.push_devices to authenticated;
grant insert (endpoint, p256dh, auth) on public.push_devices to authenticated;
grant select, delete on public.push_devices to service_role;
create policy "users see their own devices" on public.push_devices
    for select to authenticated using (user_id = (select auth.uid()));
create policy "users add their own devices" on public.push_devices
    for insert to authenticated with check (user_id = (select auth.uid()));
create policy "users remove their own devices" on public.push_devices
    for delete to authenticated using (user_id = (select auth.uid()));

-- The site's key pair, which push services know the sender by. The function makes it
-- on its first call and keeps it in the Vault. Losing it ends every registration.
-- Returns the stored one; with none stored, stores p_new (if given) first.
create function public.push_keys(p_new text default null) returns text
    language plpgsql security definer set search_path = '' as $$
declare
    stored text;
begin
    perform pg_advisory_xact_lock(hashtext('push_keys'));
    select decrypted_secret into stored from vault.decrypted_secrets where name = 'push_keys';
    if stored is null and p_new is not null then
        perform vault.create_secret(p_new, 'push_keys', 'Web Push key pair (supabase/functions/push)');
        stored := p_new;
    end if;
    return stored;
end $$;
revoke execute on function public.push_keys(text) from public, anon, authenticated;
grant execute on function public.push_keys(text) to service_role;
