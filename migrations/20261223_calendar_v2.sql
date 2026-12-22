-- 캘린더 v2: repeats, checklists, manual order, uncategorised items, and a
-- narrower view for other people.
--
-- Other people no longer read calendar_items at all. They call
-- calendar_feed(owner), which applies the same visibility rule as before but
-- leaves out memo, checklist and whether something is done.

alter table public.calendar_categories
    add column is_visible boolean not null default true; -- owner's own month-grid filter

alter table public.calendar_items
    drop constraint calendar_items_category_id_user_id_fkey,
    drop constraint calendar_items_title_check,
    alter column category_id drop not null,
    -- only used while the item has no category; set when its category is deleted
    add column visibility text check (visibility in ('public', 'members', 'followers', 'private')),
    add column sort_order integer not null default 0,
    add column checklist jsonb not null default '[]',
    add column repeat_type text check (repeat_type in ('weekly', 'monthly', 'yearly')),
    add column repeat_weekdays smallint[], -- 0=일 … 6=토, weekly only
    add column repeat_until date;          -- inclusive, null = forever
alter table public.calendar_items
    add constraint calendar_items_title_check check (char_length(trim(title)) between 1 and 200),
    add constraint calendar_items_category_fkey foreign key (category_id, user_id)
        references public.calendar_categories (id, user_id) on delete set null (category_id),
    add constraint calendar_items_checklist_check check (jsonb_typeof(checklist) = 'array'
        and jsonb_array_length(checklist) <= 50 and char_length(checklist::text) <= 10000),
    add constraint calendar_items_repeat_single_day check (repeat_type is null
        or (start_date is not null and end_date = start_date)),
    add constraint calendar_items_repeat_until check (repeat_until is null
        or (repeat_type is not null and repeat_until >= start_date)),
    add constraint calendar_items_repeat_weekdays check (
        (repeat_type is not distinct from 'weekly') = (coalesce(cardinality(repeat_weekdays), 0) > 0)
        and (repeat_weekdays is null or repeat_weekdays <@ array[0,1,2,3,4,5,6]::smallint[]));

-- Per-date changes to a repeating item; null = same as the item itself.
create table public.calendar_item_overrides (
    item_id uuid not null references public.calendar_items(id) on delete cascade,
    occurrence_date date not null,
    title text check (char_length(trim(title)) between 1 and 200),
    memo text check (char_length(memo) <= 500),
    sort_order integer,
    is_done boolean not null default false,
    is_deleted boolean not null default false,
    primary key (item_id, occurrence_date)
);

-- Deleting a category must not widen who sees its items: they keep the
-- category's visibility as their own.
create function public.calendar_keep_visibility() returns trigger
    language plpgsql security invoker set search_path = '' as $$
begin
    update public.calendar_items set visibility = old.visibility where category_id = old.id;
    return old;
end $$;
revoke execute on function public.calendar_keep_visibility() from public, anon, authenticated;
create trigger calendar_categories_keep_visibility before delete on public.calendar_categories
    for each row execute function public.calendar_keep_visibility();

create or replace function public.calendar_seed_categories() returns trigger
    language plpgsql security invoker set search_path = '' as $$
begin
    insert into public.calendar_categories (user_id, name, color, sort_order) values
        (new.user_id, '일상', '#fcd581', 0),
        (new.user_id, '중요', '#ea98ad', 1),
        (new.user_id, '공부', '#9ecafc', 2);
    return new;
end $$;
-- the old seed colours, moved to the same-hue palette colour
update public.calendar_categories set color = case color
    when '#fcc419' then '#fcd581' when '#ff6b81' then '#ea98ad'
    when '#4dabf7' then '#9ecafc' when '#9775fa' then '#a0a4f8' end
    where color in ('#fcc419', '#ff6b81', '#4dabf7', '#9775fa');

-- What someone else may see. Lives in a schema the API does not expose, because
-- it has to run with the owner's rights to read past calendar_items' RLS.
create schema calendar_private;
grant usage on schema calendar_private to anon, authenticated;

create function calendar_private.level(visibility text) returns integer
    language sql immutable set search_path = '' as $$
    select case visibility when 'public' then 3 when 'members' then 2 when 'followers' then 1 else 0 end
$$;

create function calendar_private.feed(p_owner uuid) returns jsonb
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
            where o.is_deleted or o.title is not null or o.sort_order is not null), '[]'::jsonb))
$$;
revoke execute on all functions in schema calendar_private from public;
grant execute on all functions in schema calendar_private to anon, authenticated;

create function public.calendar_feed(p_owner uuid) returns jsonb
    language sql stable security invoker set search_path = '' as $$
    select calendar_private.feed(p_owner)
$$;
revoke execute on function public.calendar_feed(uuid) from public;
grant execute on function public.calendar_feed(uuid) to anon, authenticated;

drop policy "an item is visible when its category is" on public.calendar_items;
create policy "users can read their own items"
    on public.calendar_items for select to authenticated
    using (user_id = (select auth.uid()));
revoke select on public.calendar_items from anon;

grant insert (is_visible), update (is_visible) on public.calendar_categories to authenticated;
-- id: undoing a delete puts the same row back
grant insert (id, visibility, sort_order, checklist, repeat_type, repeat_weekdays, repeat_until),
      update (visibility, sort_order, checklist, repeat_type, repeat_weekdays, repeat_until)
    on public.calendar_items to authenticated;

alter table public.calendar_item_overrides enable row level security;
revoke all on public.calendar_item_overrides from anon, authenticated;
grant select, insert, update, delete on public.calendar_item_overrides to authenticated;
-- the subquery runs under calendar_items' RLS, so it only finds your own items
create policy "users manage changes to their own items"
    on public.calendar_item_overrides for all to authenticated
    using (exists (select 1 from public.calendar_items i where i.id = item_id))
    with check (exists (select 1 from public.calendar_items i where i.id = item_id));
