// features/calendar-browse.js — 모아보기: everything with one tag or category. It
// opens with cards that sum up (when was the last time, how often), because tags are
// mostly the names of friends and a calendar holds years of entries; the entries
// come after choosing one. In place of the month on wide screens, a view of its own
// on phones; features/calendar.js decides where and for whom, and keeps the state
// (newBrowse) so that every place remembers its own.
// What counts and in which order: lib/collections.js.
// Exports newBrowse, browseHead, browseBody, browseBack, focusSearch.
import { categoriesOf, categoryOf, displayName, isListed, itemsOf, myId, overridesOf, person } from "/features/calendar-data.js";
import { avatar, icon, openListed, openShelf } from "/features/calendar-forms.js";
import { WEEKDAYS, partsOf } from "/lib/calendar-core.js";
import { ago, allEntries, arrange, byTag, shortDate, sortCards, sumUp, tagsOf, until } from "/lib/collections.js";
import { el } from "/lib/dom.js";
import { remember } from "/lib/motion.js";
import { segmented } from "/lib/sheet.js";

const PAGE = 40; // entries at a time
const AHEAD = 3; // planned entries before the rest is asked for
const FEW_CHIPS = 10;
const RECENT = 3; // entries on the card of a category
const SORTS = [["recent", "최근순"], ["oldest", "오래된순"], ["often", "많은순"]];

let sort = "recent"; // of the tag cards, everywhere
// What is on screen: { state, id, owners, mine, now, phone, card, open, lingering,
// redraw, enter, close }, set by every browseBody().
let scope = null;
let searchInput = null; // one node that every redraw puts back, or typing Korean would break off in the middle of a syllable
let watcher = null; // for the end of the list

// at: { kind: "tag" | "category", id } of the opened one, or null for the cards.
export function newBrowse(at = null) {
    return { query: "", at, also: [], status: "all", rows: PAGE, ahead: false, chips: false, top: 0 };
}

const same = (a, b) => a?.kind === b?.kind && a?.id === b?.id;
const belongs = (entry, { kind, id }) => (kind === "tag" ? entry.item.tags.includes(id) : (entry.item.category_id ?? null) === id);
const keyOf = ({ kind, id }) => `${kind}-${id}`;

function nameOf({ kind, id }) {
    return kind === "tag" ? `#${id}` : categoryOf({ category_id: id }).name;
}

function dot({ kind, id }) {
    return kind === "category" ? el("span", { class: "cal-dot", style: `--cat:${categoryOf({ category_id: id }).color}` }) : null;
}

function entriesNow() {
    return (scope.owners || [scope.id]).flatMap((id) => allEntries(itemsOf(id), overridesOf(id), scope.now));
}

// --- moving around ---

function show(at) {
    const { state } = scope;
    if (!state.at) state.top = document.querySelector(".cal-browse")?.scrollTop || 0;
    Object.assign(state, newBrowse(at), { query: state.query, top: state.top });
    scope.redraw();
    scope.enter(28);
}

// One step back; false when there was none to take.
export function browseBack() {
    const { state } = scope;
    if (state.at) {
        state.at = null;
        state.rows = PAGE;
        scope.redraw();
        document.querySelector(".cal-browse").scrollTop = state.top;
        scope.enter(-28);
        return true;
    }
    if (state.query) {
        state.query = "";
        scope.redraw();
        return true;
    }
    return false;
}

export function focusSearch() {
    searchInput?.focus({ preventScroll: true });
}

// --- the head ---

function search() {
    searchInput ??= el("input", {
        type: "search", class: "form-control", "aria-label": "모아보기 검색", "data-focus": "search", enterkeyhint: "search", autocomplete: "off",
        oninput: () => {
            Object.assign(scope.state, { query: searchInput.value, rows: PAGE });
            refill(true);
            const list = document.querySelector(".cal-browse");
            if (list) list.scrollTop = 0; // the best ones are at the top
        },
        onkeydown: (event) => {
            if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229) searchInput.blur(); // puts the keyboard away
        }
    });
    searchInput.placeholder = scope.owners ? "함께 보는 일정 검색" : "태그, 카테고리, 일정 검색";
    if (searchInput.value !== scope.state.query) searchInput.value = scope.state.query;
    return searchInput;
}

function iconButton(name, label, focus, run) {
    return el("button", { type: "button", class: "icon-button", "aria-label": label, title: label, "data-focus": focus, onclick: run }, [icon(name, 21)]);
}

// title: what stands there while nothing is opened. On phones a view with a head of
// its own (a friend's calendar) passes null.
export function browseHead(next, title) {
    scope = next;
    const { state: { at }, mine, phone, id, owners } = scope;
    const settings = mine ? iconButton("eye", at ? "보이기" : "모아보기 설정", "shelf", (event) => (at ? openListed(at, event.currentTarget) : openShelf())) : null;
    const close = phone ? null : el("button", {
        type: "button", class: "cal-today with-icon", title: "달력으로 (Esc)", "data-focus": "close-browse", onclick: scope.close
    }, [icon("calendar", 18), "달력"]);
    if (at) {
        return el("header", { class: "cal-browse-head" }, [
            iconButton("back", "모아보기로", "browse-back", browseBack),
            dot(at),
            el("h1", { text: nameOf(at) }),
            mine || owners ? null : el("small", { text: displayName(id) }),
            el("span", { class: "cal-spacer" }), settings, close
        ]);
    }
    if (title === null) return null;
    return el("header", { class: "cal-browse-head index" }, [
        el("h1", { text: title }), el("span", { class: "cal-spacer" }), phone ? null : search(), settings, close
    ]);
}

// --- the body ---

export function browseBody(next) {
    scope = next;
    const { state, id, owners, phone } = scope;
    const place = `${owners ? "all" : id}-${state.at ? keyOf(state.at) : "cards"}`;
    const list = el("div", { class: "cal-results cal-browse", "data-scroll": "", "data-keep": `browse-${place}`, "data-place": place, "data-scene-in": phone ? null : "", "data-calm": "" });
    fill(list);
    scope.gestures(list);
    return [phone && !state.at ? search() : null, list];
}

// Only the list, so that the search field is left alone while someone types.
function refill(moving) {
    const list = document.querySelector(".cal-browse");
    if (!list) return;
    const play = moving ? remember(list) : null;
    fill(list);
    play?.();
}

function fill(list) {
    watcher?.disconnect();
    const { state, owners } = scope;
    const query = state.at ? "" : state.query.normalize("NFC").trim().toLowerCase();
    list.dataset.scene = `browse-${list.dataset.place}${query ? "-found" : ""}`;
    const parts = state.at ? opened() : query ? found(query) : owners
        ? [el("p", { class: "empty-line", text: "함께 보는 사람들의 일정을 찾아요." })] : cards();
    list.replaceChildren(...parts.filter(Boolean));
    const more = list.querySelector(".cal-browse-more");
    if (!more) return;
    watcher = new IntersectionObserver(([seen]) => {
        if (!seen.isIntersecting || !more.isConnected) return;
        state.rows += PAGE;
        refill(false);
    }, { root: list, rootMargin: "600px" });
    watcher.observe(more);
}

function section(title, children, right = null) {
    return el("section", { class: "cal-shelf" }, [el("header", {}, [el("h2", { text: title }), right]), ...children]);
}

// --- the cards ---

function lastLine({ last, next }) {
    if (last !== null) return ago(last, scope.now);
    return next !== null ? "예정" : "날짜 없음";
}

function tagCard(card) {
    return el("button", { type: "button", class: "cal-tagcard", "data-move": `tag-${card.name}`, "data-focus": `tag-${card.name}`, onclick: () => show({ kind: "tag", id: card.name }) }, [
        el("strong", { text: `#${card.name}` }),
        card.next === null ? null : el("em", { text: until(card.next, scope.now) }),
        el("span", { text: lastLine(card) }),
        card.times ? el("small", { text: `${card.times}번` }) : null
    ]);
}

// A category with its latest entries.
function pile(row, entries) {
    const { ahead, past } = arrange(entries, scope.now);
    const lines = [...past, ...ahead].slice(0, RECENT);
    return el("button", {
        type: "button", class: "cal-pile", style: `--cat:${row.color}`, "data-move": `category-${row.id}`, "data-focus": `pile-${row.id}`,
        onclick: () => show({ kind: "category", id: row.id })
    }, [
        el("span", { class: "cal-pile-head" }, [el("span", { class: "cal-dot" }), el("strong", { text: row.name }), el("small", { text: `${entries.length}개` })]),
        ...lines.map((entry) => el("span", { class: "cal-pile-line" }, [el("small", { text: shortDate(entry.start, scope.now) }), el("span", { text: entry.title })])),
        lines.length ? null : el("span", { class: "cal-pile-line none", text: "아직 일정이 없어요" })
    ]);
}

// On a friend's: the tag that is my name, so that "when did we last meet?" is one
// look away.
function us(card) {
    const summary = card.last === null ? "아직 함께한 일정이 없어요" : `마지막은 ${ago(card.last, scope.now)}`;
    return el("button", { type: "button", class: "cal-us", "data-move": `us-${card.name}`, "data-focus": `us-${card.name}`, onclick: () => show({ kind: "tag", id: card.name }) }, [
        el("span", { class: "cal-all-faces", "aria-hidden": "true" }, [avatar(scope.id), avatar(myId())]),
        el("span", {}, [
            el("small", { text: `나와 함께 · #${card.name}` }),
            el("strong", { text: summary }),
            el("small", { text: [`${card.times}번`, card.last === null ? "" : shortDate(card.last, scope.now), card.next === null ? "" : `다음 ${until(card.next, scope.now)}`].filter(Boolean).join(" · ") })
        ]),
        icon("next", 18)
    ]);
}

function cards() {
    const { id, mine, now } = scope;
    const entries = entriesNow();
    const tags = [...byTag(entries)].filter(([tag]) => isListed(id, tag)).map(([name, list]) => ({ name, ...sumUp(list, now) }));
    const categories = categoriesOf(id).filter((row) => isListed(id, row))
        .map((row) => ({ row, entries: entries.filter((entry) => entry.item.category_id === row.id) }))
        .filter((pair) => mine || pair.entries.length);
    const self = person(myId());
    const names = !mine && self ? tagsOf([self.nickname, self.display_name], tags.map((card) => card.name)) : [];
    if (!mine && !tags.length && !categories.length) return [el("p", { class: "empty-line", text: `${displayName(id)}님의 모아보기에는 아직 아무것도 없어요` })];
    return [
        ...names.map((name) => us(tags.find((card) => card.name === name))),
        categories.length ? section("카테고리", [el("div", { class: "cal-piles", "data-keep": `piles-${id}` }, categories.map((pair) => pile(pair.row, pair.entries)))]) : null,
        tags.length ? section("태그", [el("div", { class: "cal-tagcards" }, sortCards(tags, sort).map(tagCard))], segmented(SORTS, sort, (key) => {
            sort = key;
            refill(true);
        }, "태그 순서"))
            : mine ? section("태그", [el("p", { class: "muted-text", text: "할 일에 #태그를 달면 여기서 모아 볼 수 있어요. 친구 이름을 달아 두면 언제 만났는지 바로 보여요." })]) : null
    ];
}

// --- search ---

// Every word has to be somewhere in the entry. A friend's tags that are not listed
// don't give an entry away.
function found(query) {
    const { id, owners, now } = scope;
    const words = query.split(/\s+/).map((word) => word.replace(/^#/, "")).filter(Boolean);
    if (!words.length) return [];
    const has = (text) => words.every((word) => text.toLowerCase().includes(word));
    const entries = entriesNow();
    const hits = entries.filter(({ item, title, memo }) => {
        const parts = [title, memo, ...item.tags.filter((tag) => isListed(item.user_id, tag))].map((part) => part.toLowerCase());
        return words.every((word) => parts.some((part) => part.includes(word)));
    });
    const tags = owners ? [] : [...byTag(entries)].filter(([tag]) => has(tag) && isListed(id, tag)).map(([name, list]) => ({ name, ...sumUp(list, now) }));
    const categories = owners ? [] : categoriesOf(id).filter((row) => has(row.name) && isListed(id, row));
    if (!hits.length && !tags.length && !categories.length) return [el("p", { class: "empty-line", text: "검색 결과가 없어요" })];
    return [
        tags.length ? section("태그", [el("div", { class: "cal-tagcards" }, sortCards(tags, "recent").map(tagCard))]) : null,
        categories.length ? section("카테고리", [el("div", { class: "cal-tags" }, categories.map((row) => el("button", {
            type: "button", class: "cal-tag", "data-focus": `pile-${row.id}`, onclick: () => show({ kind: "category", id: row.id })
        }, [dot({ kind: "category", id: row.id }), row.name])))]) : null,
        hits.length ? el("p", { class: "cal-count", text: `일정 ${hits.length}개` }) : null,
        ...lines(hits)
    ];
}

// --- one tag or category ---

function stat(label, value, note) {
    return el("div", {}, [el("small", { text: label }), el("strong", { text: value }), el("span", { text: note })]);
}

function withWeekday(day) {
    return `${shortDate(day, scope.now)} (${WEEKDAYS[partsOf(day).weekday]})`;
}

function opened() {
    const { state, id, mine, now, lingering } = scope;
    const { at, also, status } = state;
    const chosen = entriesNow().filter((entry) => [at, ...also].every((what) => belongs(entry, what)));
    const shown = chosen.filter((entry) => status === "all" || lingering.has(entry.key) || entry.done === (status === "done"));
    const { last, next, times } = sumUp(chosen, now);
    return [
        el("div", { class: "cal-stats" }, [
            stat("마지막", last === null ? "–" : ago(last, now), last === null ? "아직 없어요" : withWeekday(last)),
            stat("다음", next === null ? "–" : until(next, now), next === null ? "예정 없음" : withWeekday(next)),
            stat("지금까지", `${times}번`, also.length ? "모두 달린 일정" : `전체 ${chosen.length}개`)
        ]),
        narrowing(chosen, id),
        mine ? segmented([["all", "전체"], ["open", "미완료"], ["done", "완료"]], status, (key) => {
            Object.assign(state, { status: key, rows: PAGE });
            refill(true);
        }, "완료 상태") : null,
        ...(shown.length ? lines(shown) : [el("p", { class: "empty-line", text: status === "open" ? "모두 끝냈어요" : "일정이 없어요" })])
    ];
}

// What else these entries have: choosing one leaves only those that have it too. What
// all of them have would change nothing.
function narrowing(entries, id) {
    const { state } = scope;
    const { at, also } = state;
    const counts = new Map();
    const count = (what) => {
        const key = keyOf(what);
        if (!counts.has(key)) counts.set(key, { what, times: 0 });
        counts.get(key).times += 1;
    };
    for (const { item } of entries) {
        for (const tag of item.tags) count({ kind: "tag", id: tag });
        if (at.kind === "tag" && item.category_id) count({ kind: "category", id: item.category_id });
    }
    const picked = (what) => also.some((other) => same(other, what));
    const offered = [...counts.values()].filter(({ what, times }) => !same(what, at) && (picked(what)
        || times < entries.length && isListed(id, what.kind === "tag" ? what.id : categoryOf({ category_id: what.id })) && !also.some((other) => what.kind === "category" && other.kind === "category")))
        .sort((a, b) => picked(b.what) - picked(a.what) || (a.what.kind === "tag") - (b.what.kind === "tag") || b.times - a.times || nameOf(a.what).localeCompare(nameOf(b.what), "ko"));
    if (!offered.length) return null;
    const visible = state.chips ? offered : offered.slice(0, FEW_CHIPS);
    return el("div", { class: "cal-tags" }, [
        ...visible.map(({ what, times }) => el("button", {
            type: "button", class: `cal-tag${picked(what) ? " active" : ""}`, "aria-pressed": String(picked(what)),
            "data-focus": `also-${keyOf(what)}`, "data-watch": `also-${keyOf(what)}`, "data-move": `also-${keyOf(what)}`,
            onclick: () => {
                Object.assign(state, { also: picked(what) ? also.filter((other) => !same(other, what)) : [...also, what], rows: PAGE });
                refill(true);
            }
        }, [dot(what), nameOf(what), el("b", { text: String(times) })])),
        offered.length > visible.length ? el("button", {
            type: "button", class: "cal-tag", "data-focus": "also-more", "data-move": "also-more", text: `+${offered.length - visible.length}`, "aria-label": `${offered.length - visible.length}개 더 보기`,
            onclick: () => { state.chips = true; refill(true); }
        }) : null
    ]);
}

// --- the entries ---

function line(entry, before, short) {
    const { start } = entry;
    const at = start === null ? null : partsOf(start);
    const repeated = before && before.start === start;
    return el("div", { class: "cal-line" }, [
        el("span", { class: `cal-line-day${at?.weekday === 0 ? " red" : at?.weekday === 6 ? " blue" : ""}`, "data-move": `day-${entry.key}` }, at && !repeated ? [
            el("strong", { class: short ? "short" : "", text: short ? `${at.month + 1}.${at.date}` : String(at.date) }),
            el("small", { text: short && at.year !== partsOf(scope.now).year ? `${at.year}년` : WEEKDAYS[at.weekday] })
        ] : []),
        scope.card(entry, { open: scope.open?.(entry) })
    ]);
}

function group(key, title, count, entries, short, foot = null) {
    return el("section", { class: "cal-lines" }, [
        el("header", { "data-move": `group-${key}` }, [el("strong", { text: title }), el("small", { text: `${count}개` })]),
        ...entries.map((entry, index) => line(entry, entries[index - 1], short)),
        foot
    ]);
}

// As many as state.rows says; the end of the list asks for more (see fill).
function lines(entries) {
    const { state, now } = scope;
    const { ahead, undated, past } = arrange(entries, now);
    const out = [];
    if (ahead.length) {
        const all = state.ahead || ahead.length <= AHEAD + 1;
        out.push(group("ahead", "예정", ahead.length, all ? ahead : ahead.slice(0, AHEAD), true, all ? null : el("button", {
            type: "button", class: "cal-lines-more", "data-focus": "ahead-more", "data-move": "ahead-more", text: `예정 ${ahead.length - AHEAD}개 더 보기`,
            onclick: () => { state.ahead = true; refill(true); }
        })));
    }
    if (undated.length) out.push(group("undated", "날짜 없음", undated.length, undated.slice(0, state.rows), false));
    const months = new Map();
    for (const entry of past) {
        const { year, month } = partsOf(entry.start);
        const key = `${year}-${month}`;
        if (!months.has(key)) months.set(key, { title: `${year}년 ${month + 1}월`, entries: [] });
        months.get(key).entries.push(entry);
    }
    let room = state.rows;
    for (const [key, { title, entries: list }] of months) {
        if (room <= 0) break;
        out.push(group(key, title, list.length, list.slice(0, room), false));
        room -= list.length;
    }
    if (past.length > state.rows) out.push(el("p", { class: "cal-browse-more", "aria-hidden": "true" }));
    return out;
}
