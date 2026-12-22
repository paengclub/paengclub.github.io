-- 캘린더 tab (features/calendar.js): Planit-style calendar + to-do list.
--
-- Who can see what, enforced here and not in the UI:
--   * calendars        which people have a calendar. Any signed-in user sees
--                      every active one; a guest only sees 전체공개 ones.
--   * categories/items an item is visible exactly when its category is, and a
--                      category is visible when BOTH the calendar's visibility
--                      and its own (null = follow the calendar) allow it. So a
--                      category can narrow the calendar's audience but never
--                      widen it: setting the calendar to private hides all.
-- Turning a calendar off (is_active = false) hides it but keeps the data.

create table public.calendars (
    user_id uuid primary key default auth.uid() references public.profiles(id) on delete cascade,
    visibility text not null default 'followers'
        check (visibility in ('public', 'members', 'followers', 'private')),
    is_active boolean not null default true,
    created_at timestamptz not null default now()
);

create table public.calendar_follows (
    owner_id uuid not null references public.calendars(user_id) on delete cascade,
    follower_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
    status text not null default 'pending' check (status in ('pending', 'accepted')),
    created_at timestamptz not null default now(),
    primary key (owner_id, follower_id),
    check (owner_id <> follower_id)
);
create index calendar_follows_follower_idx on public.calendar_follows (follower_id);

create table public.calendar_categories (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid() references public.calendars(user_id) on delete cascade,
    name text not null check (char_length(trim(name)) between 1 and 20),
    color text not null default '#4dabf7' check (color ~ '^#[0-9a-f]{6}$'),
    visibility text check (visibility in ('public', 'members', 'followers', 'private')),
    sort_order integer not null default 0,
    created_at timestamptz not null default now(),
    unique (id, user_id)
);
create index calendar_categories_user_idx on public.calendar_categories (user_id);

create table public.calendar_items (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid() references public.calendars(user_id) on delete cascade,
    category_id uuid not null,
    title text not null check (char_length(trim(title)) between 1 and 80),
    memo text not null default '' check (char_length(memo) <= 500),
    -- no dates = 언젠가 (someday)
    start_date date,
    end_date date,
    start_minute smallint check (start_minute between 0 and 1439),
    end_minute smallint check (end_minute between 0 and 1439),
    tags text[] not null default '{}',
    is_done boolean not null default false,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    -- the pair keeps an item inside its owner's own categories; no cascade, so
    -- a category can't be deleted while it still holds items
    foreign key (category_id, user_id) references public.calendar_categories (id, user_id),
    check ((start_date is null) = (end_date is null)),
    check (start_date is null or (end_date between start_date and start_date + 366
        and start_date between date '2000-01-01' and date '2100-12-31')),
    check (start_minute is null or start_date is not null),
    check (end_minute is null or start_minute is not null),
    check (end_minute is null or end_date > start_date or end_minute > start_minute),
    check (cardinality(tags) <= 10
        and array_position(tags, null) is null
        and not ('' = any (tags))
        and array_to_string(tags, ',') !~ '[#[:space:]]'
        and char_length(array_to_string(tags, '')) <= 200)
);
create index calendar_items_user_date_idx on public.calendar_items (user_id, start_date);
create index calendar_items_category_idx on public.calendar_items (category_id, user_id);

create trigger calendar_items_set_updated_at before update on public.calendar_items
    for each row execute function public.set_updated_at();

-- A new calendar starts with a few categories, in the same transaction.
create function public.calendar_seed_categories() returns trigger
    language plpgsql security invoker set search_path = '' as $$
begin
    insert into public.calendar_categories (user_id, name, color, sort_order) values
        (new.user_id, '일상', '#fcc419', 0),
        (new.user_id, '중요', '#ff6b81', 1),
        (new.user_id, '공부', '#4dabf7', 2),
        (new.user_id, '약속', '#9775fa', 3);
    return new;
end $$;
revoke execute on function public.calendar_seed_categories() from public, anon, authenticated;
create trigger calendars_seed_categories after insert on public.calendars
    for each row execute function public.calendar_seed_categories();

-- Column privileges: an owner may accept a follow but not rewrite who it is
-- between, and nobody can move a row to another user.
revoke all on public.calendars, public.calendar_follows, public.calendar_categories, public.calendar_items
    from anon, authenticated;
-- anon needs calendar_follows only because the category policy mentions it; no
-- policy there applies to anon, so it reads zero rows
grant select on public.calendars, public.calendar_follows, public.calendar_categories, public.calendar_items
    to anon, authenticated;
grant insert (user_id, visibility), update (visibility, is_active) on public.calendars to authenticated;
grant insert (owner_id, follower_id), update (status), delete on public.calendar_follows to authenticated;
grant insert (user_id, name, color, visibility, sort_order), update (name, color, visibility, sort_order), delete
    on public.calendar_categories to authenticated;
grant insert (user_id, category_id, title, memo, start_date, end_date, start_minute, end_minute, tags, is_done),
      update (category_id, title, memo, start_date, end_date, start_minute, end_minute, tags, is_done),
      delete
    on public.calendar_items to authenticated;

alter table public.calendars enable row level security;
alter table public.calendar_follows enable row level security;
alter table public.calendar_categories enable row level security;
alter table public.calendar_items enable row level security;

create policy "members see active calendars, guests only public ones"
    on public.calendars for select to anon, authenticated
    using (user_id = (select auth.uid())
        or (is_active and (visibility = 'public' or (select auth.uid()) is not null)));
create policy "users can activate their own calendar"
    on public.calendars for insert to authenticated
    with check (user_id = (select auth.uid()));
create policy "users can change their own calendar"
    on public.calendars for update to authenticated
    using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy "both sides see a follow"
    on public.calendar_follows for select to authenticated
    using ((select auth.uid()) in (owner_id, follower_id));
create policy "users can request to follow"
    on public.calendar_follows for insert to authenticated
    with check (follower_id = (select auth.uid()) and status = 'pending'
        and exists (select 1 from public.calendars c where c.user_id = owner_id and c.is_active));
create policy "owners can accept a follow"
    on public.calendar_follows for update to authenticated
    using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "either side can end a follow"
    on public.calendar_follows for delete to authenticated
    using ((select auth.uid()) in (owner_id, follower_id));

-- The subqueries run under the caller's own RLS: calendars hides inactive
-- ones, and calendar_follows shows a viewer their own follows.
create policy "categories follow the calendar and their own visibility"
    on public.calendar_categories for select to anon, authenticated
    using (user_id = (select auth.uid()) or exists (
        select 1 from public.calendars c
        where c.user_id = calendar_categories.user_id
          and c.visibility <> 'private'
          and coalesce(calendar_categories.visibility, c.visibility) <> 'private'
          and ((c.visibility = 'public' and coalesce(calendar_categories.visibility, 'public') = 'public')
            or ((select auth.uid()) is not null
                and c.visibility <> 'followers'
                and coalesce(calendar_categories.visibility, c.visibility) <> 'followers')
            or exists (select 1 from public.calendar_follows f
                where f.owner_id = c.user_id and f.follower_id = (select auth.uid())
                  and f.status = 'accepted'))));
create policy "users can add their own categories"
    on public.calendar_categories for insert to authenticated
    with check (user_id = (select auth.uid()));
create policy "users can change their own categories"
    on public.calendar_categories for update to authenticated
    using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "users can delete their own categories"
    on public.calendar_categories for delete to authenticated
    using (user_id = (select auth.uid()));

create policy "an item is visible when its category is"
    on public.calendar_items for select to anon, authenticated
    using (user_id = (select auth.uid())
        or exists (select 1 from public.calendar_categories k where k.id = calendar_items.category_id));
create policy "users can add their own items"
    on public.calendar_items for insert to authenticated
    with check (user_id = (select auth.uid()));
create policy "users can change their own items"
    on public.calendar_items for update to authenticated
    using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "users can delete their own items"
    on public.calendar_items for delete to authenticated
    using (user_id = (select auth.uid()));
