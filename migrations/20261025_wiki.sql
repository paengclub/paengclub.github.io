-- 위키 tab (features/wiki.js): a small namuwiki-style wiki for the group.
--
-- Anyone can read; signed-in members write. Every save goes through
-- wiki_save(), which updates the page and appends a revision in one
-- transaction, so history can't drift from the page, and it refuses a save
-- based on a stale copy (two people editing at once) instead of silently
-- dropping one of them.

create table public.wiki_pages (
    id uuid primary key default gen_random_uuid(),
    -- [ ] | # would break [[link|label]] syntax
    title text not null unique check (
        char_length(trim(title)) between 1 and 80
        and title = trim(title)
        and title !~ '[\[\]|#]'
    ),
    content text not null default '' check (char_length(content) <= 50000),
    created_by uuid references auth.users(id) on delete set null default auth.uid(),
    updated_by uuid references auth.users(id) on delete set null default auth.uid(),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table public.wiki_revisions (
    id uuid primary key default gen_random_uuid(),
    page_id uuid not null references public.wiki_pages(id) on delete cascade,
    title text not null,
    content text not null,
    summary text not null default '' check (char_length(summary) <= 100),
    action text not null default 'edit' check (action in ('create', 'edit', 'revert')),
    author_id uuid references auth.users(id) on delete set null default auth.uid(),
    created_at timestamptz not null default now()
);

create index wiki_revisions_page_idx on public.wiki_revisions (page_id, created_at desc);
create index wiki_revisions_recent_idx on public.wiki_revisions (created_at desc);

alter table public.wiki_pages enable row level security;
alter table public.wiki_revisions enable row level security;

create policy "wiki pages are readable by everyone"
    on public.wiki_pages for select to public using (true);
create policy "members can create wiki pages"
    on public.wiki_pages for insert to authenticated with check (true);
create policy "members can edit wiki pages"
    on public.wiki_pages for update to authenticated using (true) with check (true);
create policy "members can delete wiki pages"
    on public.wiki_pages for delete to authenticated using (true);

-- history is append-only: no update or delete policy (a page delete still
-- removes its revisions through the foreign key cascade)
create policy "wiki history is readable by everyone"
    on public.wiki_revisions for select to public using (true);
create policy "members add revisions as themselves"
    on public.wiki_revisions for insert to authenticated
    with check (author_id = (select auth.uid()));

-- Save a page: create it (p_page_id null) or update it, then record the
-- revision. p_base_updated_at is the updated_at the editor started from; if
-- the page has moved on since, raise 'wiki_conflict' rather than overwrite.
create function public.wiki_save(
    p_page_id uuid,
    p_title text,
    p_content text,
    p_summary text default '',
    p_base_updated_at timestamptz default null,
    p_revert boolean default false
)
returns public.wiki_pages
language plpgsql
security invoker
set search_path = public
as $$
declare
    saved public.wiki_pages;
begin
    if auth.uid() is null then
        raise exception 'login required' using errcode = '42501';
    end if;

    if p_page_id is null then
        insert into public.wiki_pages (title, content)
        values (trim(p_title), p_content)
        returning * into saved;
    else
        update public.wiki_pages
        -- clock_timestamp, not now(): now() is fixed for the whole transaction, so
        -- two saves in one transaction would share a stamp and dodge the check
        set title = trim(p_title), content = p_content, updated_by = auth.uid(), updated_at = clock_timestamp()
        where id = p_page_id and updated_at = p_base_updated_at
        returning * into saved;

        if saved.id is null then
            if exists (select 1 from public.wiki_pages where id = p_page_id) then
                raise exception 'wiki_conflict';
            end if;
            raise exception 'wiki_missing';
        end if;
    end if;

    insert into public.wiki_revisions (page_id, title, content, summary, action)
    values (
        saved.id, saved.title, saved.content, left(coalesce(p_summary, ''), 100),
        case when p_page_id is null then 'create' when p_revert then 'revert' else 'edit' end
    );

    return saved;
end;
$$;

revoke execute on function public.wiki_save from public, anon;
grant execute on function public.wiki_save to authenticated;
