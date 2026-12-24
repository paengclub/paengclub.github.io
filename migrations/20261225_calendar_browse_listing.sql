-- 모아보기 lists categories and tags. Their owner chooses, separately for themselves
-- and for everyone else, which ones it lists. This only tidies the lists: who may
-- see an entry (and the tags on it) is decided by the calendar's and the category's
-- visibility, as before.
alter table public.calendar_categories
    add column browse_mine boolean not null default true,
    add column browse_friends boolean not null default true;
grant insert (browse_mine, browse_friends), update (browse_mine, browse_friends)
    on public.calendar_categories to authenticated;

-- Tags are plain text on the items. One without a row here is listed for everybody.
create table public.calendar_tag_settings (
    user_id uuid not null default auth.uid() references public.calendars(user_id) on delete cascade,
    tag text not null check (char_length(tag) between 1 and 20),
    show_mine boolean not null default true,
    show_friends boolean not null default true,
    primary key (user_id, tag)
);
alter table public.calendar_tag_settings enable row level security;
revoke all on public.calendar_tag_settings from anon, authenticated;
grant select on public.calendar_tag_settings to authenticated;
grant insert (tag, show_mine, show_friends), update (tag, show_mine, show_friends)
    on public.calendar_tag_settings to authenticated;
create policy "users read their own tag settings" on public.calendar_tag_settings
    for select to authenticated using (user_id = (select auth.uid()));
create policy "users add their own tag settings" on public.calendar_tag_settings
    for insert to authenticated with check (user_id = (select auth.uid()));
create policy "users change their own tag settings" on public.calendar_tag_settings
    for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- The same as in 20261223_calendar_v2.sql, plus hidden_tags: those of the entries
-- this viewer gets anyway that 모아보기 should not list for them.
create or replace function calendar_private.feed(p_owner uuid) returns jsonb
    language sql stable security definer set search_path = '' as $$
    with reach as (
        -- the lowest level this viewer gets to see
        select case
            when auth.uid() is null then 3
            when exists (select 1 from public.calendar_follows f
                where f.owner_id = p_owner and f.follower_id = auth.uid() and f.status = 'accepted') then 1
            else 2 end as level
    ), shown as (
        select i.* from public.calendar_items i
        join public.calendars c on c.user_id = i.user_id and c.is_active
        left join public.calendar_categories k on k.id = i.category_id
        cross join reach
        where i.user_id = p_owner
          and calendar_private.level(c.visibility) >= reach.level
          and calendar_private.level(coalesce(
                case when i.category_id is null then i.visibility else k.visibility end, 'public')) >= reach.level
    )
    select jsonb_build_object(
        'items', coalesce((select jsonb_agg(jsonb_build_object(
            'id', s.id, 'user_id', s.user_id, 'category_id', s.category_id, 'title', s.title,
            'start_date', s.start_date, 'end_date', s.end_date,
            'start_minute', s.start_minute, 'end_minute', s.end_minute,
            'tags', s.tags, 'sort_order', s.sort_order, 'created_at', s.created_at,
            'repeat_type', s.repeat_type, 'repeat_weekdays', s.repeat_weekdays, 'repeat_until', s.repeat_until))
            from shown s), '[]'::jsonb),
        -- a date that is only marked done is left out, or its presence would tell
        'overrides', coalesce((select jsonb_agg(jsonb_build_object(
            'item_id', o.item_id, 'occurrence_date', o.occurrence_date, 'title', o.title,
            'sort_order', o.sort_order, 'is_deleted', o.is_deleted))
            from public.calendar_item_overrides o join shown s on s.id = o.item_id
            where o.is_deleted or o.title is not null or o.sort_order is not null), '[]'::jsonb),
        'hidden_tags', coalesce((select jsonb_agg(t.tag) from public.calendar_tag_settings t
            where t.user_id = p_owner and not t.show_friends
              and exists (select 1 from shown s where t.tag = any (s.tags))), '[]'::jsonb))
$$;
