-- Deleting a category no longer takes it off its entries: the row stays, marked
-- deleted, so they keep its name, colour and visibility. The app just stops
-- offering it. Reading rules and calendar_feed() need no change: they look at
-- the category's visibility, which is kept.
alter table public.calendar_categories
    add column is_deleted boolean not null default false;
grant update (is_deleted) on public.calendar_categories to authenticated;
