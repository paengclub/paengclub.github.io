// features/calendar-data.js — the 캘린더 tab's data: loading, saving, and who may
// open what. No DOM. features/calendar.js draws from `store` and is told about
// changes through onStoreChange().
//
// Your own entries come straight from the tables. Everyone else's come from
// calendar_feed(), which applies the visibility rules on the server and leaves
// out memo, checklist and done (migrations/20261223_calendar_v2.sql).
import { supabase } from "/supabaseClient.js";
import { getCurrentSession, sessionReady } from "/features/auth.js";
import { inOrder, plainEntry } from "/lib/calendar-core.js";
import { readSnapshot, writeSnapshot } from "/lib/snapshot.js";

const PAGE_SIZE = 1000; // the API never returns more rows than this at once
const ITEM_COLUMNS = "id, user_id, category_id, title, memo, start_date, end_date, start_minute, end_minute, tags, is_done, visibility, sort_order, checklist, repeat_type, repeat_weekdays, repeat_until, created_at";
const CATEGORY_COLUMNS = "id, user_id, name, color, visibility, is_visible, is_deleted, browse_mine, browse_friends, sort_order, created_at";
const OVERRIDE_COLUMNS = "item_id, occurrence_date, title, memo, sort_order, is_done, is_deleted";
const TAG_COLUMNS = "tag, show_mine, show_friends";

export const PALETTE = ["#ea98ad", "#a0a4f8", "#9ecafc", "#fcd581", "#f0bfc0", "#ccbaf8", "#c8d2e2", "#9e9ea4"];
export const NO_CATEGORY = { id: null, name: "카테고리 없음", color: "#8f9095" };
export const SAVE_ERROR = "저장하지 못했어요. 다시 시도해 주세요";

// Loaded data survives tab switches but belongs to one signed-in user:
// useCurrentUser() drops all of it when that changes, so a private calendar
// never outlives the session that could see it.
export const store = {
    user: undefined, // undefined = nothing loaded yet, null = guest
    people: [],
    calendars: [],
    follows: [],
    categories: [],
    stale: false, // only what this device remembered, not yet loaded
    // user id -> { items: [], overrides: Map(item id -> Map(date -> row)), tags: Map(tag -> row) }
    // tags only holds those that 모아보기 leaves out somewhere (isListed)
    owners: new Map()
};

let changed = () => {};
function notify() {
    changed();
    keepSoon();
}
export function onStoreChange(listener) {
    changed = listener;
}

export function myId() {
    return getCurrentSession()?.user?.id || null;
}

export function useCurrentUser() {
    if (store.user === myId()) return false;
    Object.assign(store, { user: myId(), people: [], calendars: [], follows: [], categories: [], stale: false, owners: new Map() });
    restore();
    return true;
}

// --- what this device remembers (lib/snapshot.js) ---

const SHAPE = [ITEM_COLUMNS, CATEGORY_COLUMNS, OVERRIDE_COLUMNS, TAG_COLUMNS].join("|");

function restore() {
    const saved = store.user && readSnapshot(store.user, SHAPE);
    if (!saved) return;
    const { items, overrides, tags, ...base } = saved;
    Object.assign(store, base, { stale: true });
    store.owners.set(store.user, { items, overrides: byItem(overrides), tags: byName(tags) });
}

function keep() {
    clearTimeout(keeping);
    keeping = null;
    const own = mine();
    if (!store.user || store.user !== myId() || !own || store.people.length === 0) return;
    writeSnapshot(store.user, SHAPE, {
        people: store.people,
        calendars: store.calendars,
        follows: store.follows,
        categories: store.categories.filter((row) => row.user_id === store.user), // friends' ones are theirs
        items: own.items,
        overrides: [...own.overrides.values()].flatMap((dates) => [...dates.values()]),
        tags: [...own.tags.values()]
    });
}

let keeping = null;
function keepSoon() {
    keeping ??= setTimeout(keep, 400);
}
// a phone may never come back to a hidden app
document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && keeping !== null) keep();
});

// Everything on screen has been loaded.
export function markFresh() {
    store.stale = false;
    keepSoon();
}

// --- lookups ---

export function person(id) {
    return store.people.find((row) => row.id === id) || null;
}

export function displayName(id) {
    const row = person(id);
    return row?.nickname || row?.display_name || "Paengclub member";
}

export function personColor(id) {
    return PALETTE[Math.max(store.people.findIndex((row) => row.id === id), 0) % PALETTE.length];
}

export function calendarOf(id) {
    return store.calendars.find((row) => row.user_id === id) || null;
}

export function myFollow(ownerId) {
    return store.follows.find((row) => row.owner_id === ownerId && row.follower_id === myId()) || null;
}

export function pendingRequests() {
    return store.follows.filter((row) => row.owner_id === myId() && row.status === "pending");
}

// Only picks which message to show; the server decides what comes back.
export function canOpen(id) {
    const calendar = calendarOf(id);
    if (!calendar?.is_active) return false;
    if (id === myId() || calendar.visibility === "public") return true;
    if (calendar.visibility === "members") return Boolean(myId());
    return calendar.visibility === "followers" && myFollow(id)?.status === "accepted";
}

// The categories someone has now. A deleted one stays in the store, because its
// entries keep it (categoryOf); `withDeleted` lists those too, after the others.
export function categoriesOf(id, withDeleted = false) {
    return store.categories.filter((row) => row.user_id === id && (withDeleted || !row.is_deleted))
        .sort((a, b) => a.is_deleted - b.is_deleted || a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at));
}

export function categoryOf(item) {
    return store.categories.find((row) => row.id === item.category_id) || NO_CATEGORY;
}

// Is this category or tag (a string) one of those that 모아보기 lists? The owner
// chooses, for themselves and for everyone else. Entries are never left out.
export function isListed(id, what) {
    const mine = id === myId();
    if (typeof what !== "string") return !what.is_deleted && what[mine ? "browse_mine" : "browse_friends"] !== false;
    return store.owners.get(id)?.tags.get(what)?.[mine ? "show_mine" : "show_friends"] !== false;
}

export function tagRow(tag) {
    return { tag, show_mine: true, show_friends: true, ...mine()?.tags.get(tag) };
}

export function itemsOf(id) {
    return store.owners.get(id)?.items || [];
}

export function overridesOf(id) {
    return store.owners.get(id)?.overrides || new Map();
}

function mine() {
    return store.owners.get(myId());
}

// --- loading ---

async function rows(query) {
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
}

let writes = 0; // bumped when a save starts and when it ends

async function allRows(makeQuery) {
    const all = [];
    for (let from = 0; ; from += PAGE_SIZE) {
        const page = await rows(makeQuery().range(from, from + PAGE_SIZE - 1));
        all.push(...page);
        if (page.length < PAGE_SIZE) return all;
    }
}

export async function loadBase(attempt = 0) {
    const user = store.user;
    const before = writes;
    const [people, calendars, follows, categories] = await Promise.all([
        rows(supabase.from("profiles").select("id, display_name, nickname, avatar_url, bio").order("created_at", { ascending: true })),
        rows(supabase.from("calendars").select("user_id, visibility, is_active").order("created_at", { ascending: true })),
        user ? rows(supabase.from("calendar_follows").select("owner_id, follower_id, status, created_at").order("created_at", { ascending: true })) : [],
        rows(supabase.from("calendar_categories").select(CATEGORY_COLUMNS))
    ]);
    if (user !== myId() || user !== store.user) return false; // signed in or out meanwhile
    if (before !== writes && attempt < 3) return loadBase(attempt + 1); // older than what was just saved
    Object.assign(store, { people, calendars, follows, categories });
    return true;
}

export async function loadOwner(id) {
    const user = store.user;
    for (let attempt = 0; attempt < 3; attempt += 1) {
        const before = writes;
        const loaded = id === user ? await loadMine() : await loadFeed(id);
        if (user !== myId() || user !== store.user) return false;
        // a save that overlapped this load makes its result older than the screen
        if (id === user && before !== writes) continue;
        store.owners.set(id, loaded);
        return true;
    }
    return true;
}

async function loadMine() {
    const [items, overrides, tags] = await Promise.all([
        allRows(() => supabase.from("calendar_items").select(ITEM_COLUMNS).eq("user_id", store.user).order("id", { ascending: true })),
        allRows(() => supabase.from("calendar_item_overrides").select(OVERRIDE_COLUMNS).order("item_id", { ascending: true }).order("occurrence_date", { ascending: true })),
        allRows(() => supabase.from("calendar_tag_settings").select(TAG_COLUMNS).order("tag", { ascending: true }))
    ]);
    return { items, overrides: byItem(overrides), tags: byName(tags) };
}

async function loadFeed(id) {
    const { data, error } = await supabase.rpc("calendar_feed", { p_owner: id });
    if (error) throw error;
    return { items: data.items, overrides: byItem(data.overrides), tags: byName((data.hidden_tags || []).map((tag) => ({ tag, show_friends: false }))) };
}

function byName(rows) {
    return new Map(rows.map((row) => [row.tag, row]));
}

function byItem(list) {
    const map = new Map();
    for (const row of list) {
        if (!map.has(row.item_id)) map.set(row.item_id, new Map());
        map.get(row.item_id).set(row.occurrence_date, row);
    }
    return map;
}

// --- my other devices ---

// After every save this device says "changed" on a channel that all of mine listen
// to, and they load my calendar again. The message says nothing else, and the name
// of the channel comes from an id that only the signed-in user gets to see.
let channel = null;
let telling = null;

async function channelName() {
    const secret = getCurrentSession()?.user?.identities?.[0]?.identity_id;
    if (!secret) return null;
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`calendar ${secret}`));
    return `calendar-${[...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function tellOthers() {
    clearTimeout(telling); // a new order is many saves
    telling = setTimeout(() => {
        channel?.send({ type: "broadcast", event: "changed", payload: {} })?.catch?.(() => {}); // they also load when they are opened
    }, 60);
}

function fingerprint() {
    const own = mine();
    const sorted = (list) => list.map((row) => JSON.stringify(row)).sort();
    return JSON.stringify([store.people, store.calendars, store.follows, sorted(store.categories), sorted(own?.items || []),
        sorted([...(own?.overrides.values() || [])].flatMap((dates) => [...dates.values()])), sorted([...(own?.tags.values() || [])])]);
}

async function loadChanges() {
    const user = store.user;
    const before = fingerprint();
    try {
        const loaded = await Promise.all([loadBase(), loadOwner(user)]);
        if (loaded.every(Boolean) && user === store.user && fingerprint() !== before) notify();
    } catch (error) {
        console.error("calendar refresh failed:", error.message); // the next one will do
    }
}

// Listens until the function it returns is called.
export function followChanges() {
    let own = null;
    let stopped = false;
    let soon = null;
    let joined = false;
    const changed = () => {
        clearTimeout(soon);
        soon = setTimeout(loadChanges, 60);
    };
    // an old sign-in has to be renewed before the server lets it in
    sessionReady().then(channelName).then((name) => {
        if (!name || stopped) return;
        own = supabase.channel(name).on("broadcast", { event: "changed" }, changed).subscribe((status) => {
            if (status !== "SUBSCRIBED") return;
            if (joined) changed(); // back after a break: something may have been missed
            joined = true;
        });
        channel = own;
    }).catch((error) => console.error("calendar channel failed:", error.message));
    return () => {
        stopped = true;
        clearTimeout(soon);
        if (own) supabase.removeChannel(own);
        if (channel === own) channel = null;
    };
}

// --- saving ---

// Row-level security skips rows it refuses without raising an error, so a write
// that touched nothing is a failure too.
async function write(query) {
    writes += 1;
    try {
        const result = await rows(query);
        if (result.length === 0) throw new Error("no rows were changed");
        tellOthers();
        return result;
    } catch (error) {
        console.error("calendar save failed:", error.message);
        throw error;
    } finally {
        writes += 1;
    }
}

// Saves to one entry run one after another, so quick taps end in the last state.
const queues = new Map();
function inTurn(key, task) {
    const next = (queues.get(key) || Promise.resolve()).catch(() => {}).then(task);
    queues.set(key, next);
    return next;
}

function putItem(item) {
    const own = mine();
    const known = own.items.some((row) => row.id === item.id);
    // in its own place, or lists would swap it with its neighbours
    own.items = known ? own.items.map((row) => (row.id === item.id ? item : row)) : [...own.items, item];
}

function putOverride(row) {
    const { overrides } = mine();
    if (!overrides.has(row.item_id)) overrides.set(row.item_id, new Map());
    overrides.get(row.item_id).set(row.occurrence_date, row);
}

export function nextSort() {
    return Math.max(0, ...itemsOf(myId()).map((item) => item.sort_order)) + 1;
}

// One item per values object; they all go in or none do.
export async function addItems(list) {
    const first = nextSort();
    const saved = await write(supabase.from("calendar_items")
        .insert(list.map((values, index) => ({ ...values, user_id: myId(), sort_order: first + index })))
        .select(ITEM_COLUMNS));
    saved.forEach(putItem);
    notify();
    return saved;
}

export async function saveItem(id, values) {
    const [saved] = await write(supabase.from("calendar_items").update(values).eq("id", id).select(ITEM_COLUMNS));
    putItem(saved);
    notify();
    return saved;
}

// Changes one date of a repeating item and leaves the others alone.
export async function saveOccurrence(entry, values) {
    if ("is_deleted" in values) return await hideOccurrence(entry, values);
    const [saved] = await write(supabase.from("calendar_item_overrides")
        .upsert({ item_id: entry.item.id, occurrence_date: entry.date, ...values }, { onConflict: "item_id,occurrence_date" })
        .select(OVERRIDE_COLUMNS));
    putOverride(saved);
    notify();
}

// Deleting shows at once, and comes back if it could not be saved.
async function hideOccurrence(entry, values) {
    const { id } = entry.item;
    const before = overridesOf(myId()).get(id)?.get(entry.date);
    putOverride({ item_id: id, occurrence_date: entry.date, title: null, memo: null, sort_order: null, is_done: false, ...before, ...values });
    notify();
    try {
        await write(supabase.from("calendar_item_overrides")
            .upsert({ item_id: id, occurrence_date: entry.date, ...values }, { onConflict: "item_id,occurrence_date" }).select("item_id"));
    } catch (error) {
        if (before) putOverride(before);
        else mine()?.overrides.get(id)?.delete(entry.date);
        notify();
        throw error;
    }
}

const wanted = new Map(); // entry key -> the done state last asked for

export async function setDone(entry, done) {
    const show = (value) => {
        if (entry.date) {
            const row = mine()?.overrides.get(entry.item.id)?.get(entry.date)
                || { item_id: entry.item.id, occurrence_date: entry.date, title: null, memo: null, sort_order: null, is_deleted: false };
            putOverride({ ...row, is_done: value });
        } else {
            const item = itemsOf(myId()).find((row) => row.id === entry.item.id);
            if (item) putItem({ ...item, is_done: value });
        }
        notify();
    };
    wanted.set(entry.key, done);
    show(done); // at once; put back below if the save fails
    try {
        await inTurn(entry.key, () => write(entry.date
            ? supabase.from("calendar_item_overrides")
                .upsert({ item_id: entry.item.id, occurrence_date: entry.date, is_done: done }, { onConflict: "item_id,occurrence_date" }).select("item_id")
            : supabase.from("calendar_items").update({ is_done: done }).eq("id", entry.item.id).select("id")));
    } catch (error) {
        if (wanted.get(entry.key) === done && mine()) show(!done);
        throw error;
    }
}

// Returns a function that puts everything back.
export async function removeItem(item) {
    const changes = [...(overridesOf(myId()).get(item.id)?.values() || [])];
    const own = mine();
    own.items = own.items.filter((row) => row.id !== item.id);
    own.overrides.delete(item.id);
    notify(); // gone at once; back below if the server refuses
    try {
        await write(supabase.from("calendar_items").delete().eq("id", item.id).select("id"));
    } catch (error) {
        if (mine()) {
            putItem(item);
            changes.forEach(putOverride);
            notify();
        }
        throw error;
    }
    return async () => {
        const { created_at: unused, ...row } = item;
        // its category may be gone altogether in the meantime
        if (!store.categories.some((category) => category.id === row.category_id)) row.category_id = null;
        const [saved] = await write(supabase.from("calendar_items").insert(row).select(ITEM_COLUMNS));
        if (changes.length) await write(supabase.from("calendar_item_overrides").insert(changes).select("item_id"));
        putItem(saved);
        changes.forEach(putOverride);
        notify();
    };
}

// Applies many small updates; returns a function that restores the old values.
export async function patchItems(patches) {
    const old = patches.map(({ item, values }) => ({
        item,
        values: Object.fromEntries(Object.keys(values).map((key) => [key, item[key]]))
    }));
    const run = async (list) => {
        const before = list.map(({ item }) => itemsOf(myId()).find((row) => row.id === item.id));
        list.forEach(({ values }, index) => before[index] && putItem({ ...before[index], ...values }));
        notify();
        const results = await Promise.allSettled(list.map(({ item, values }) => write(
            supabase.from("calendar_items").update(values).eq("id", item.id).select(ITEM_COLUMNS))));
        if (results.every((result) => result.status === "fulfilled")) return;
        results.forEach((result, index) => result.status === "rejected" && before[index] && mine() && putItem(before[index]));
        notify();
        throw new Error(SAVE_ERROR);
    };
    await run(patches);
    return () => run(old);
}

// Saves a hand-made order. Entries keep the block of numbers they already hold.
export async function saveOrder(entries) {
    const base = Math.min(...entries.map((entry) => entry.sort));
    const moved = entries.map((entry, index) => ({ entry, sort: base + index })).filter(({ entry, sort }) => entry.sort !== sort);
    const before = moved.map(({ entry }) => ({ entry, sort: entry.sort }));
    const show = (list) => {
        for (const { entry, sort } of list) {
            if (entry.date) {
                const row = overridesOf(myId()).get(entry.item.id)?.get(entry.date)
                    || { item_id: entry.item.id, occurrence_date: entry.date, title: null, memo: null, is_done: false, is_deleted: false };
                putOverride({ ...row, sort_order: sort });
            } else {
                const item = itemsOf(myId()).find((row) => row.id === entry.item.id);
                if (item) putItem({ ...item, sort_order: sort });
            }
        }
        notify();
    };
    show(moved);
    try {
        await inTurn("order", () => Promise.all(moved.map(({ entry, sort }) => write(entry.date
            ? supabase.from("calendar_item_overrides")
                .upsert({ item_id: entry.item.id, occurrence_date: entry.date, sort_order: sort }, { onConflict: "item_id,occurrence_date" }).select("item_id")
            : supabase.from("calendar_items").update({ sort_order: sort }).eq("id", entry.item.id).select("id")))));
    } catch (error) {
        show(before);
        throw error;
    }
}

// --- categories, calendar, follows ---

function putCategory(row) {
    store.categories = [...store.categories.filter((other) => other.id !== row.id), row];
}

export async function saveCategory(id, values) {
    const before = store.categories.find((row) => row.id === id);
    if (before) {
        putCategory({ ...before, ...values });
        notify();
        try {
            await inTurn(`category-${id}`, () => write(supabase.from("calendar_categories").update(values).eq("id", id).select("id")));
        } catch (error) {
            const row = store.categories.find((other) => other.id === id);
            const old = Object.fromEntries(Object.keys(values).map((key) => [key, before[key]]));
            if (row) putCategory({ ...row, ...old });
            notify();
            throw error;
        }
        return;
    }
    const [saved] = await write(supabase.from("calendar_categories").insert({
        ...values,
        user_id: myId(),
        sort_order: Math.max(-1, ...categoriesOf(myId()).map((row) => row.sort_order)) + 1
    }).select(CATEGORY_COLUMNS));
    putCategory(saved);
    notify();
}

// Which tags 모아보기 lists. values: show_mine and/or show_friends. Shown at once.
export async function saveTags(tags, values) {
    const { tags: known } = mine();
    const rows = tags.map((tag) => ({ ...tagRow(tag), ...values }));
    const before = tags.map((tag) => known.get(tag));
    rows.forEach((row) => known.set(row.tag, row));
    notify();
    try {
        await inTurn("tags", () => write(supabase.from("calendar_tag_settings").upsert(rows, { onConflict: "user_id,tag" }).select("tag")));
    } catch (error) {
        tags.forEach((tag, index) => (before[index] ? mine()?.tags.set(tag, before[index]) : mine()?.tags.delete(tag)));
        notify();
        throw error;
    }
}

// Only marks it: its entries keep the category. Its month-grid filter is switched
// back on, since there is no longer a switch to do that with.
export async function removeCategory(id) {
    await saveCategory(id, { is_deleted: true, is_visible: true });
}

export async function orderCategories(ids) {
    const changed = ids.map((id, index) => ({ row: store.categories.find((other) => other.id === id), index }))
        .filter(({ row, index }) => row && row.sort_order !== index);
    const show = (list) => {
        for (const { id, sort } of list) {
            const row = store.categories.find((other) => other.id === id);
            if (row) putCategory({ ...row, sort_order: sort });
        }
        notify(); // once, for all of them
    };
    show(changed.map(({ row, index }) => ({ id: row.id, sort: index })));
    try {
        await inTurn("categories", () => Promise.all(changed.map(({ row, index }) => write(
            supabase.from("calendar_categories").update({ sort_order: index }).eq("id", row.id).select("id")))));
    } catch (error) {
        show(changed.map(({ row }) => ({ id: row.id, sort: row.sort_order })));
        throw error;
    }
}

export async function createCalendar(visibility) {
    await write(supabase.from("calendars").insert({ user_id: myId(), visibility }).select("user_id"));
}

export async function saveCalendar(values) {
    await write(supabase.from("calendars").update(values).eq("user_id", myId()).select("user_id"));
    Object.assign(calendarOf(myId()), values);
    notify();
}

export async function requestFollow(ownerId) {
    await write(supabase.from("calendar_follows").insert({ owner_id: ownerId, follower_id: myId() }).select("owner_id"));
}

// Shown at once. The caller reloads afterwards, which also undoes it on failure.
export async function acceptFollow(row) {
    store.follows = store.follows.map((other) => (other === row ? { ...row, status: "accepted" } : other));
    notify();
    await write(supabase.from("calendar_follows").update({ status: "accepted" }).eq("owner_id", row.owner_id).eq("follower_id", row.follower_id).select("owner_id"));
}

export async function endFollow(row) {
    store.follows = store.follows.filter((other) => other !== row);
    notify();
    await write(supabase.from("calendar_follows").delete().eq("owner_id", row.owner_id).eq("follower_id", row.follower_id).select("owner_id"));
}

// --- views over your own or someone else's items ---

export function somedayOf(id) {
    return itemsOf(id).filter((item) => !item.start_date).map(plainEntry);
}

// Unfinished and past. Repeating items are left out: each date is its own.
// also: ids of finished ones to include.
export function overdueEntries(now, also = new Set()) {
    return itemsOf(myId()).filter((item) => item.start_date && !item.repeat_type && (!item.is_done || also.has(item.id)))
        .map(plainEntry).filter((entry) => entry.end < now)
        .sort((a, b) => a.end - b.end || inOrder(a, b));
}
