// features/calendar.js — 캘린더, a Planit-style calendar and to-do list. This file
// is the page. On wide screens: people strip, month grid, day panel, and lists in
// sheets behind the ••• menu. On phones each of those is a view of its own, one
// per tab of the bottom bar: month, todo, browse, friends, more (see VIEWS in
// app.js).
//   lib/calendar-core.js        dates, repeats, order, lane packing (tested)
//   lib/motion.js               what the data-scene/-move/-watch attributes do
//   features/calendar-data.js   loading and saving, who may open what
//   features/calendar-forms.js  composer, date sheet, category/sharing sheets
// Exports renderCalendar, cleanupCalendar.
import { openPage } from "/app.js";
import { sessionReady, signInWithGoogle } from "/features/auth.js";
import { onUpdateFound, openVersion, updateWaiting } from "/features/update.js";
import { drawMore } from "/features/calendar-more.js";
import { drawSide } from "/features/calendar-side.js";
import { el } from "/lib/dom.js";
import { holidaysOn } from "/lib/holidays.js";
import { EASE, calm, remember } from "/lib/motion.js";
import { VERSION } from "/lib/version.js";
import { chipGestures, closeRows, dayRange, gestureActive, rowGestures, swipePages } from "/lib/gestures.js";
import {
    closeAllSheets, closeButton, confirmSheet, hideToast, keepFocus, openMenu, openSheet,
    redrawSheets, segmented, sheetOpen, toast
} from "/lib/sheet.js";
import { catchGhosts, drawGhosts } from "/lib/ghosts.js";
import { ROOMY, WIDE, isPhone, onPhoneChange } from "/lib/device.js";
import {
    WEEKDAYS, clock, dayLabel, expand, fitWeek, inkOn, inOrder, makeDay, packWeek, partsOf, plainEntry, relativeLabel,
    shiftMonth, spokenTime, toDateString, toDay, today, weeksOf
} from "/lib/calendar-core.js";
import {
    NO_CATEGORY, calendarOf, canOpen, categoriesOf, categoryOf, createCalendar, displayName, endFollow, followChanges, itemsOf, loadBase,
    loadOwner, markFresh, myFollow, myId, onStoreChange, overdueEntries, overridesOf, patchItems, pendingRequests,
    personColor, requestFollow, saveCalendar, saveCategory, saveOrder, setDone, somedayOf, store, useCurrentUser
} from "/features/calendar-data.js";
import {
    VISIBILITY, avatar, deleteEntry, editEntry, failed, followLists, icon, openCategories, openDetail, openFilter, openFollows,
    openSharing, panelComposer, startNewEntry, visibilityOptions
} from "/features/calendar-forms.js";

const REFRESH_AFTER_MS = 1000;
const LINGER_MS = 620; // a ticked entry stays this long in a list it no longer belongs to
const CHIP_CLICK = "chip-click"; // what clicking an entry in the month does: "day" or "entry"

const WITH_MOUSE = window.matchMedia("(hover: hover)"); // else chips let taps through

let shell = null;
let view = "month"; // phones only; wide screens always show the month
let ownerId = null; // whose calendar is open
let together = null; // Set of user ids while 함께 보기 is on, else null
// Phones: someone else's calendar opens inside the 친구 tab, and every other tab
// stays mine. visit is what is open there; own is where I was in my calendar.
let visit = null; // { ownerId, together, month, selected, shown }
let own = { month: null, selected: null };
let month = null; // { year, month: 0-11 }
let selected = null; // the chosen day; null = today, not highlighted
let focusDay = null; // where the arrow keys are in the grid
let slide = 0; // direction of the month change being drawn
const NO_FILTER = { query: "", status: "all", categoryId: undefined, tag: null };
let browse = NO_FILTER; // 모아보기
let todoTab = "late"; // or "someday"
let gridHeight = 0; // of the month, which decides how much fits
let panel = "day"; // what the right panel shows: also "late", "someday" or "browse"
let composer = null; // the form at the bottom of the right panel
let daySheet = null;
let loadError = false;
let loadedAt = 0;
let stopListening = null;
let stopFollowing = null;
let following = null; // whose changes
const lingering = new Map(); // item id -> its timer

function isMine() {
    return !together && Boolean(ownerId) && ownerId === myId();
}

// Signed in, but nothing has arrived yet: the empty month is drawn meanwhile.
function waiting() {
    return Boolean(myId()) && store.people.length === 0 && !loadError;
}

function shownDay() {
    return selected ?? today();
}

function shownOwners() {
    return together ? [...together].filter(canOpen) : ownerId && canOpen(ownerId) ? [ownerId] : [];
}

function entriesBetween(from, to) {
    return shownOwners().flatMap((id) => expand(itemsOf(id), overridesOf(id), from, to));
}

function colorOf(entry) {
    return together ? personColor(entry.item.user_id) : categoryOf(entry.item).color;
}

function tint(entry) {
    const color = colorOf(entry);
    return `--cat:${color};--ink:${inkOn(color)}`;
}

// --- address bar: ?tab=calendar&month=2026-12&date=2026-12-23 ---

function readUrl() {
    const query = new URLSearchParams(location.search);
    if (query.get("tab") !== "calendar") return;
    const date = query.get("date");
    if (/^\d{4}-\d\d-\d\d$/.test(date || "") && !Number.isNaN(toDay(date)) && toDateString(toDay(date)) === date) {
        selected = toDay(date);
        month = partsOf(selected);
    }
    const found = /^(20\d\d)-(0[1-9]|1[0-2])$/.exec(query.get("month") || "");
    if (found) month = { year: Number(found[1]), month: Number(found[2]) - 1 };
}

function writeUrl(on = true) {
    const url = new URL(location.href);
    for (const key of ["tab", "month", "date"]) url.searchParams.delete(key);
    if (on) {
        url.searchParams.set("tab", "calendar");
        url.searchParams.set("month", toDateString(makeDay(month.year, month.month, 1)).slice(0, 7));
        if (selected !== null) url.searchParams.set("date", toDateString(selected));
    }
    if (url.href !== location.href) history.replaceState(history.state, "", url);
}

// --- loading ---

function resolveOwner() {
    if (isPhone()) {
        if (!visit?.shown) ownerId = myId();
        return;
    }
    if (ownerId && (ownerId === myId() || calendarOf(ownerId)?.is_active)) return;
    ownerId = myId() || store.calendars.find((row) => canOpen(row.user_id))?.user_id || null;
}

async function reload() {
    loadedAt = Date.now();
    const me = myId();
    try {
        if (!navigator.onLine) throw new Error("no connection"); // else renewing the sign-in is tried for half a minute
        if (me && !await sessionReady()) throw new Error("the sign-in could not be renewed");
        // my own entries don't depend on the rest, so they needn't wait for it
        const early = me && (ownerId === me || together?.has(me)) ? loadOwner(me) : null;
        const [base, own] = await Promise.all([loadBase(), early]);
        if (!base) return;
        resolveOwner();
        const loaded = await Promise.all(shownOwners().map((id) => (early && id === me ? own : loadOwner(id))));
        if (loaded.includes(false)) return;
        loadError = false;
        markFresh();
    } catch (error) {
        if (me !== myId()) return; // signed out meanwhile, which draws by itself
        console.error("calendar load failed:", error.message);
        if (store.stale) toast("연결되지 않아 지난 일정을 보여드려요");
        // with something already on screen a failed refresh can wait for the next one
        loadError = shownOwners().length === 0 || shownOwners().some((id) => !store.owners.has(id));
    }
    draw();
}

function refreshOnReturn() {
    if (document.visibilityState !== "visible" || !shell?.isConnected) return;
    if (Date.now() - loadedAt > REFRESH_AFTER_MS) reload();
}

// Hears from my other devices, for as long as the calendar is on screen.
function follow(user) {
    if (user === following) return;
    stopFollowing?.();
    stopFollowing = user ? followChanges() : null;
    following = user;
}

// --- moving around ---

function goMonth(by) {
    month = shiftMonth(month, by);
    focusDay = null;
    slide = by;
    draw();
}

// Choosing the day that is already chosen adds something to it.
function selectDay(day) {
    if (day === selected && isMine() && !daySheet && (isPhone() || panel === "day")) {
        if (isPhone()) startNewEntry(day, showSaved);
        else composer.focus();
        return;
    }
    panel = "day";
    selected = day;
    focusDay = day;
    const at = partsOf(day);
    if (at.year !== month.year || at.month !== month.month) {
        slide = makeDay(at.year, at.month, 1) > makeDay(month.year, month.month, 1) ? 1 : -1;
        month = at;
    }
    draw();
    if (isPhone() && !daySheet) openDaySheet();
}

// Clicking an entry in the month (wide screens): the day it was clicked on, where it
// lights up for a moment, or the entry itself, whichever was chosen.
function chipOpensEntry() {
    return localStorage.getItem(CHIP_CLICK) === "entry";
}

function openChip(entry, day) {
    if (chipOpensEntry() || day === null) {
        (entry.item.user_id === myId() ? editEntry : openDetail)(entry);
        return;
    }
    if (day !== selected || panel !== "day") selectDay(day);
    const found = shell.querySelector(`.cal-panel .cal-card[data-move="${CSS.escape(entry.key)}"]`);
    found?.scrollIntoView({ block: "nearest" });
    if (!calm()) found?.querySelector(".cal-card-front").animate([{ scale: 1 }, { scale: 1.03 }, { scale: 1 }], { duration: 320, easing: "ease-out" });
}

function chooseChipClick(anchor) {
    const choice = (value, label) => ({ label, active: value === (chipOpensEntry() ? "entry" : "day"), run: () => {
        localStorage.setItem(CHIP_CLICK, value);
        draw();
    } });
    openMenu(anchor, "일정을 클릭하면", [choice("day", "그 날짜를 오른쪽에 보기"), choice("entry", "일정을 바로 열기")]);
}

// Holding a day: straight to a new entry.
function addTo(day) {
    panel = "day";
    selected = day;
    focusDay = day;
    draw();
    addOn(day);
}

// Phones ask in a sheet; wide screens have the form in the right panel.
function addOn(from, to = from) {
    if (isPhone()) {
        startNewEntry(from, showSaved, to);
        return;
    }
    if (panel !== "day" || shownDay() !== from) {
        panel = "day";
        selected = from;
        draw();
    }
    if (to > from) composer.range(from, to);
    else composer.focus();
}

function goToday() {
    panel = "day";
    selected = null;
    focusDay = null;
    month = partsOf(today());
    draw();
}

function openPerson(id) {
    if (isPhone()) {
        startVisit(id);
        return;
    }
    ownerId = id;
    together = null;
    panel = "day";
    browse = NO_FILTER;
    draw();
    reload();
}

function everyone() {
    return new Set(store.calendars.map((row) => row.user_id).filter(canOpen));
}

// Phones: swaps what is on screen when the view changes (see visit and own).
function turnTo(next) {
    if (visit?.shown) Object.assign(visit, { ownerId, together, month, selected, shown: false });
    else own = { month, selected };
    view = next;
    if (next === "friends" && visit) {
        ({ ownerId, together, month, selected } = visit);
        visit.shown = true;
    } else {
        ({ month, selected } = own);
        ownerId = myId();
        together = null;
    }
}

function startVisit(id, all = null) {
    visit = { ownerId: id, together: all, month: partsOf(today()), selected: null, shown: false };
    turnTo("friends");
    draw();
    enterFrom(28);
    reload();
}

function endVisit() {
    turnTo("month"); // puts the visit away
    visit = null;
    turnTo("friends");
}

function enterFrom(x) {
    if (!calm()) shell.animate([{ opacity: 0, translate: `${x}px 0` }, { opacity: 1, translate: "0 0" }], { duration: 200, easing: EASE });
}

function toggleTogether() {
    together = together ? null : everyone();
    panel = "day";
    draw();
    reload();
}

// --- people strip ---

function pickPerson(id) {
    if (!together) {
        openPerson(id);
        return;
    }
    if (together.has(id)) together.delete(id);
    else together.add(id);
    draw();
    if (!store.owners.has(id)) reload();
}

function drawPeople() {
    const me = myId();
    const ids = otherPeople();
    const openable = [me, ...ids].filter((id) => id && canOpen(id));
    // on phones this is only there for 함께 보기, to switch people on and off
    const phone = isPhone();
    return el("div", { class: "cal-people", "data-keep": "people" }, [
        ...(phone ? openable : waiting() ? [] : [me, ...ids].filter(Boolean)).map((id) => {
            const active = together ? together.has(id) : id === ownerId;
            const open = id === me || canOpen(id);
            return el("button", {
                type: "button",
                class: `cal-person${active ? " active" : ""}`,
                style: together ? `--cat:${personColor(id)}` : null,
                "aria-pressed": String(active),
                "data-focus": `person-${id}`,
                "data-watch": `person-${id}`,
                disabled: together && !canOpen(id) ? "" : null,
                onclick: () => pickPerson(id)
            }, [
                avatar(id),
                el("span", { text: id === me ? "나" : displayName(id) }),
                open ? null : icon("lock", 14)
            ]);
        }),
        openable.length > 1 && !phone ? el("button", {
            type: "button", class: `cal-person cal-together${together ? " active" : ""}`, "aria-pressed": String(Boolean(together)),
            "data-focus": "together", "data-watch": "together", text: "함께 보기", onclick: toggleTogether
        }) : null
    ]);
}

function otherPeople() {
    return store.calendars.filter((row) => row.is_active && row.user_id !== myId()).map((row) => row.user_id);
}

// Phones: whose calendar is open in the 친구 tab, and the way back to the list.
function visitHead() {
    const back = el("button", { type: "button", class: "icon-button cal-back", "aria-label": "친구 목록으로", "data-focus": "back", onclick: () => {
        endVisit();
        draw();
        enterFrom(-28);
    } }, [icon("back", 22)]);
    if (together) return el("div", { class: "cal-owner" }, [back, drawPeople()]);
    return el("div", { class: "cal-owner" }, [back, avatar(ownerId), el("strong", { text: displayName(ownerId) }), followButton()]);
}

// --- toolbar ---

function openMonthPicker(anchor) {
    let { year } = month;
    openSheet({
        label: "월 선택",
        className: "sheet-menu sheet-months",
        anchor,
        draw: (body, sheet) => {
            const now = partsOf(today());
            const step = (by, label, text) => el("button", {
                type: "button", class: "icon-button", "aria-label": label, "data-focus": `year${by}`, text,
                disabled: year + by < 2000 || year + by > 2099 ? "" : null,
                onclick: () => { year += by; sheet.redraw(); }
            });
            body.replaceChildren(
                el("div", { class: "cal-year" }, [step(-1, "이전 해", "‹"), el("strong", { text: `${year}년` }), step(1, "다음 해", "›")]),
                el("div", { class: "cal-months" }, Array.from({ length: 12 }, (unused, index) => el("button", {
                    type: "button",
                    class: `${year === month.year && index === month.month ? "active" : ""}${year === now.year && index === now.month ? " now" : ""}`.trim(),
                    text: `${index + 1}월`,
                    onclick: () => {
                        sheet.close();
                        month = { year, month: index };
                        focusDay = null;
                        draw();
                    }
                }))),
                el("button", { type: "button", class: "secondary-button compact", text: "오늘", onclick: () => { sheet.close(); goToday(); } })
            );
        }
    });
}

// Wide screens: the lists take the place of the day in the right panel.
function openList(name) {
    panel = name;
    browse = NO_FILTER;
    draw();
    if (name === "browse") searchInput.focus({ preventScroll: true });
}

function closeList() {
    panel = "day";
    draw();
}

// The left column, with everything the ••• menu holds on narrower screens.
function sideMenu() {
    const me = myId();
    const mine = isMine();
    const requests = pendingRequests().length;
    const late = mine ? overdueEntries(today()).length : 0;
    const someday = together || !ownerId ? 0 : somedayOf(ownerId).length;
    const people = waiting() ? [] : [me, ...otherPeople()].filter(Boolean);
    const list = (name, icon, label, note, hint = "") => ({ name: icon, label, note, hint, active: panel === name, run: () => (panel === name ? closeList() : openList(name)) });
    return drawSide({
        together: Boolean(together),
        onTogether: people.filter(canOpen).length > 1 ? toggleTogether : null,
        people: people.map((id) => ({
            id, name: id === me ? "나" : displayName(id), color: personColor(id), open: id === me || canOpen(id),
            active: together ? together.has(id) : id === ownerId, run: () => pickPerson(id)
        })),
        categories: mine && canOpen(me) ? categoriesOf(me).map((row) => ({ row, run: () => saveCategory(row.id, { is_visible: !row.is_visible }).catch(failed) })) : null,
        onEditCategories: openCategories,
        lists: together || ownerId && canOpen(ownerId) ? [
            list("browse", "search", together ? "검색" : "모아보기", "", "단축키 /"),
            mine && list("late", "late", "지난 할 일", late || ""),
            !together && list("someday", "someday", "언젠가", someday || "")
        ].filter(Boolean) : [],
        settings: [
            me && { name: "people", label: "팔로우", note: requests ? `요청 ${requests}` : "", alert: true, active: false, run: () => openFollows(reload) },
            mine && canOpen(me) && { name: "eye", label: "공개 설정", note: VISIBILITY[calendarOf(me).visibility].label, active: false, run: openSharing },
            WITH_MOUSE.matches && { name: "pointer", label: "일정 클릭", note: chipOpensEntry() ? "바로 열기" : "날짜 보기", active: false, run: (event) => chooseChipClick(event.currentTarget) },
            { name: "info", label: "버전 정보", note: updateWaiting() ? "업데이트" : VERSION, alert: updateWaiting(), active: false, run: openVersion }
        ].filter(Boolean)
    });
}

function openMore(anchor) {
    const mine = isMine();
    const requests = pendingRequests().length;
    openMenu(anchor, "더보기", [
        { label: together ? "검색" : "검색과 모아보기", run: () => openList("browse") },
        mine && { label: "지난 할 일", note: overdueEntries(today()).length || "", run: () => openList("late") },
        !together && { label: "언젠가", note: somedayOf(ownerId).length || "", run: () => openList("someday") },
        mine && { label: "캘린더에 표시할 항목", run: openFilter },
        mine && { label: "카테고리 편집", run: openCategories },
        myId() && { label: "팔로우", note: requests ? `요청 ${requests}` : "", run: () => openFollows(reload) },
        mine && { label: "공개 설정", run: openSharing },
        WITH_MOUSE.matches && { label: "일정 클릭", note: chipOpensEntry() ? "바로 열기" : "날짜 보기", run: () => chooseChipClick(anchor) },
        { label: "버전 정보", note: updateWaiting() ? "업데이트" : VERSION, run: openVersion }
    ]);
}

function followButton() {
    if (!myId() || isMine() || together) return null;
    const follow = myFollow(ownerId);
    const label = !follow ? "팔로우" : follow.status === "pending" ? "요청됨" : "팔로잉";
    return el("button", {
        type: "button", class: `${follow ? "secondary-button" : "primary-button"} compact`, "data-focus": "follow", text: label,
        onclick: async (event) => {
            const button = event.currentTarget;
            if (follow && !await confirmSheet(follow.status === "pending" ? "팔로우 요청을 취소할까요?" : "팔로우를 끊을까요?", follow.status === "pending" ? "요청 취소" : "팔로우 끊기")) return;
            button.disabled = true;
            try {
                await (follow ? endFollow(follow) : requestFollow(ownerId));
            } catch (error) {
                failed(error);
            }
            await reload();
        }
    });
}

function drawToolbar() {
    const now = partsOf(today());
    const away = month.year !== now.year || month.month !== now.month;
    // Phones turn the month by swiping, and add by holding a day or choosing it again.
    const phone = isPhone();
    return el("div", { class: "cal-toolbar", "data-scene": "toolbar" }, [
        // first, so that they stay under the pointer however long the title is
        phone ? null : el("div", { class: "cal-step" }, [
            el("button", { type: "button", "aria-label": "이전 달", title: "이전 달 (←)", "data-focus": "prev", text: "‹", onclick: () => goMonth(-1) }),
            el("button", { type: "button", "aria-label": "다음 달", title: "다음 달 (→)", "data-focus": "next", text: "›", onclick: () => goMonth(1) })
        ]),
        el("button", {
            type: "button", class: "cal-title", "data-focus": "title", "aria-haspopup": "dialog",
            "aria-label": `${month.year}년 ${month.month + 1}월, 월 선택`, onclick: (event) => openMonthPicker(event.currentTarget)
        }, [phone && month.year === now.year ? "" : `${month.year}년 `, `${month.month + 1}월`, el("span", { "aria-hidden": "true" })]),
        // phones: tapping the 캘린더 tab again goes back to today
        away && !phone ? el("button", { type: "button", class: "cal-today", "data-move": "today", title: "오늘로 (T)", text: "오늘", onclick: goToday }) : null,
        phone ? null : el("span", { class: "cal-spacer" }),
        phone ? null : followButton(),
        phone || WIDE.matches ? null : el("button", {
            type: "button", class: "cal-round", "aria-label": "더보기", "data-focus": "more", "aria-haspopup": "dialog",
            onclick: (event) => openMore(event.currentTarget)
        }, [icon("more"), pendingRequests().length ? el("span", { class: "cal-alert", "aria-label": "새 팔로우 요청" }) : null])
    ]);
}

// --- month grid ---

function dayKeys(event) {
    const cell = event.target.closest("[data-day]");
    if (!cell || event.altKey || event.ctrlKey || event.metaKey) return;
    const day = Number(cell.dataset.day);
    const { year, month: index, date, weekday } = partsOf(day);
    const sameDate = (by) => {
        const to = shiftMonth({ year, month: index }, by);
        return Math.min(makeDay(to.year, to.month, date), makeDay(to.year, to.month + 1, 0));
    };
    const target = {
        ArrowLeft: () => day - 1, ArrowRight: () => day + 1, ArrowUp: () => day - 7, ArrowDown: () => day + 7,
        Home: () => day - weekday, End: () => day + 6 - weekday, PageUp: () => sameDate(-1), PageDown: () => sameDate(1)
    }[event.key]?.();
    if (target === undefined) return;
    event.preventDefault();
    focusDay = target;
    const at = partsOf(target);
    if (at.year !== month.year || at.month !== month.month) {
        month = at;
        draw();
    }
    for (const node of shell.querySelectorAll("[data-day]")) node.tabIndex = Number(node.dataset.day) === target ? 0 : -1;
    shell.querySelector(`[data-day="${target}"]`)?.focus();
}

// lines: how many entries fit under the date
function drawWeek(week, entries, shown, lines) {
    const now = today();
    const packed = packWeek(entries, week);
    const { bars, depth } = packed;
    const fitted = fitWeek(packed, lines);
    const names = [0, 1, 2, 3, 4, 5, 6].map((column) => holidaysOn(week + column).join(" · "));
    const outside = (day) => partsOf(day).month !== shown.month;
    const phone = isPhone();

    return el("div", { class: "cal-week", style: `--rows:${lines}` }, [
        ...[0, 1, 2, 3, 4, 5, 6].map((column) => {
            const day = week + column;
            const own = bars.filter((bar) => bar.from <= column && bar.to >= column).map((bar) => bar.entry);
            const red = column === 0 || names[column];
            return el("button", {
                type: "button",
                class: `cal-day${outside(day) ? " outside" : ""}${day === selected ? " selected" : ""}${day === now ? " now" : ""}${red ? " red" : column === 6 ? " blue" : ""}`,
                style: `grid-column:${column + 1}`,
                "data-day": day,
                "data-focus": `day-${day}`,
                tabindex: "-1",
                "aria-label": [`${dayLabel(day)}`, day === now ? "오늘" : "", names[column], `할 일 ${own.length}개`].filter(Boolean).join(", "),
                "aria-pressed": String(day === selected),
                onclick: () => selectDay(day)
            }, [
                day === selected ? el("i", { class: "cal-day-mark", "data-move": `mark-${day}` }) : null,
                el("span", { text: String(partsOf(day).date) })
            ]);
        }),
        // on phones taps go through to the day underneath
        ...fitted.shown.map(({ entry, from, to, lane }) => {
            const minute = entry.item.start_minute ?? null;
            const muted = [from, to].every((column) => outside(week + column));
            const movable = !phone && entry.item.user_id === myId() && !entry.date; // one date of a repeat has no place of its own
            return el("span", {
                "data-chip": phone ? null : entry.key, "data-from": movable ? entry.start : null, "data-to": movable ? entry.end : null,
                title: phone ? null : `${minute === null ? "" : `${clock(minute)} `}${entry.title}`,
                class: `cal-chip${muted ? " outside" : ""}`, "aria-hidden": "true", "data-move": `${entry.key}-${week}`,
                style: `grid-column:${from + 1} / ${to + 2};grid-row:${lane + 2};${tint(entry)}`,
                text: `${minute === null ? "" : `${spokenTime(minute)} `}${entry.title}`
            });
        }),
        ...fitted.more.map((count, column) => count > 0 && el("span", {
            class: `cal-more${outside(week + column) ? " outside" : ""}`, "aria-hidden": "true", "data-move": `more-${week + column}`,
            style: `grid-column:${column + 1};grid-row:${lines + 1}`, text: `+${count}`
        })),
        ...names.map((name, column) => name && fitted.holiday[column] && el("span", {
            class: `cal-holiday${outside(week + column) ? " outside" : ""}`, "aria-hidden": "true", "data-move": `holiday-${week + column}`,
            style: `grid-column:${column + 1};grid-row:${depth[column] + 2}`, text: name
        }))
    ]);
}

// The month never scrolls: every week is equally high and shows what fits. The
// numbers are those of .cal-week in style.css: the date, then line by line.
function linesFor(weeks) {
    const [date, line] = !isPhone() ? [29, 19] : ROOMY.matches ? [31, 25] : [24, 21];
    return Math.max(Math.floor((gridHeight / weeks.length - date) / line), 1);
}

function drawWeeks(shown) {
    const weeks = weeksOf(shown);
    const entries = entriesBetween(weeks[0], weeks[weeks.length - 1] + 6)
        .filter((entry) => !isMine() || categoryOf(entry.item).is_visible !== false);
    const lines = linesFor(weeks);
    return el("div", { class: "cal-weeks" }, weeks.map((week) => drawWeek(week, entries, shown, lines)));
}

function drawMonth() {
    const weeks = weeksOf(month);
    const loading = waiting() || shownOwners().some((id) => !store.owners.has(id));
    const grid = drawWeeks(month);
    if (loading && !grid.querySelector(".cal-chip")) grid.append(drawGhosts(weeks.length, Math.min(linesFor(weeks), 2)));
    if (slide) grid.classList.add(slide > 0 ? "from-right" : "from-left");
    slide = 0;

    // one stop for the Tab key; arrows move inside
    const stop = [focusDay, selected, today(), makeDay(month.year, month.month, 1)]
        .find((day) => day !== null && day >= weeks[0] && day <= weeks[weeks.length - 1] + 6 && partsOf(day).month === month.month);
    grid.querySelector(`[data-day="${stop}"]`).tabIndex = 0;

    const node = el("div", {
        class: `cal-month${loading ? " loading" : ""}`, "aria-busy": String(loading), "data-keep": `${month.year}-${month.month}`,
        // the bars turn into the entries by themselves (catchGhosts), so that is a new scene
        "data-scene": `month-${month.year}-${month.month}-${together ? "all" : ownerId}${loading ? "-loading" : ""}`, onkeydown: dayKeys
    }, [
        el("div", { class: "cal-weekdays", "aria-hidden": "true" }, WEEKDAYS.map((label) => el("span", { text: label }))),
        grid
    ]);
    swipePages(node, {
        track: grid,
        page: (step) => drawWeeks(shiftMonth(month, step)),
        onTurn: (step) => {
            month = shiftMonth(month, step);
            focusDay = null;
            draw(); // the new month is already where the finger left it
        }
    });
    if (!isPhone()) {
        const find = (key) => entriesBetween(weeks[0], weeks[weeks.length - 1] + 6).find((entry) => entry.key === key);
        chipGestures(grid, {
            onOpen: (key, day) => {
                const entry = find(key);
                if (entry) openChip(entry, day);
            },
            onMove: (key, by) => {
                const { item, start, end } = find(key);
                patch([{ item, values: { start_date: toDateString(start + by), end_date: toDateString(end + by) } }], `${dayLabel(start + by)}로 옮겼어요`);
            }
        });
    }
    if (isMine()) dayRange(grid, { onPick: addOn, onHold: addTo });
    return node;
}

// --- entries as cards ---

function subline(entry) {
    const { item } = entry;
    const parts = [together ? displayName(item.user_id) : categoryOf(item).name];
    if (entry.start !== null && entry.end > entry.start) {
        const short = (day) => `${partsOf(day).month + 1}.${partsOf(day).date}`;
        parts.push(`${short(entry.start)} – ${short(entry.end)}`);
    }
    if ((item.start_minute ?? null) !== null) parts.push(`${clock(item.start_minute)}${item.end_minute === null ? "" : `–${clock(item.end_minute)}`}`);
    if (item.tags.length) parts.push(item.tags.map((tag) => `#${tag}`).join(" "));
    return parts.join(" · ");
}

// Tapping the body opens the entry; only the circle changes "done".
// open: replaces what a tap does. move: see openComposer.
function card(entry, { sortable = false, open = null, move = null } = {}) {
    const { item } = entry;
    const mine = item.user_id === myId();
    const checks = item.checklist || [];
    // a repeating item has one state per date, so without a date there is none
    const checkable = mine && (entry.date || !item.repeat_type);
    return el("div", {
        class: "cal-card", style: tint(entry), "data-move": entry.key, "data-sort": sortable ? entry.key : null, "data-swipe": mine ? "" : null
    }, [
        mine ? el("button", {
            type: "button", class: "cal-card-behind", "data-behind": "", tabindex: "-1", "aria-hidden": "true", title: "삭제", onclick: async () => {
                if (!await deleteEntry(entry)) closeRows();
            }
        }, [icon("trash", 21)]) : null,
        el("div", { class: "cal-card-front" }, [
            el("button", {
                type: "button", class: "cal-card-main", "data-focus": `entry-${entry.key}`,
                onclick: open || (() => (mine ? editEntry(entry, { move }) : openDetail(entry)))
            }, [
                together ? avatar(item.user_id, "tiny") : null,
                el("span", { class: "cal-card-text" }, [
                    el("strong", { text: entry.title }),
                    el("small", {}, [
                        el("span", { text: subline(entry) }),
                        item.repeat_type ? icon("repeat", 13) : null,
                        entry.memo ? icon("memo", 13) : null,
                        checks.length ? el("span", { class: "cal-card-progress" }, [icon("checklist", 13), `${checks.filter((row) => row.done).length}/${checks.length}`]) : null
                    ])
                ])
            ]),
            checkable ? el("button", {
                type: "button", class: "cal-card-check", role: "checkbox", "aria-checked": String(entry.done), "aria-label": `${entry.title} 완료`,
                "data-focus": `done-${entry.key}`, onclick: (event) => {
                    if (!entry.done) navigator.vibrate?.(8);
                    if (event.currentTarget.closest(".cal-results")) linger(item.id);
                    setDone(entry, !entry.done).catch(failed);
                }
            }, [el("span", {
                class: `cal-check${entry.done ? " on" : ""}`, "data-watch": `check-${entry.key}`, "data-state": entry.done ? "on" : "off"
            }, [icon("check", 14)])]) : null
        ])
    ]);
}

function addButton(day) {
    return el("button", { type: "button", class: "cal-add", "data-focus": "add", text: "+ 할 일을 추가하세요", onclick: () => startNewEntry(day, showSaved) });
}

// After adding: make sure the new entry is somewhere on screen.
function showSaved(item) {
    if (!item.start_date) {
        if (view === "todo" || panel === "someday") return; // it has just appeared there
        toast("언젠가 목록에 추가했어요", { action: "보기", run: () => {
            if (!isPhone()) openList("someday");
            else {
                todoTab = "someday";
                openPage(12);
            }
        } });
        return;
    }
    const start = toDay(item.start_date);
    // a weekly item may start on a weekday it doesn't repeat on
    const day = expand([item], new Map(), start, start + 400)[0]?.start ?? start;
    if (day !== shownDay()) {
        selected = day;
        month = partsOf(day);
        draw();
    }
}

// --- day panel ---

function entriesOn(day) {
    return entriesBetween(day, day).sort(inOrder);
}

// Only entries whose place is the owner's choice: not ranges, not timed ones.
function movable(entry) {
    return entry.start === entry.end && entry.item.start_minute === null;
}

function saveKeys(day, keys) {
    const entries = new Map(entriesOn(day).map((entry) => [entry.key, entry]));
    const list = keys.map((key) => entries.get(key)).filter(Boolean);
    if (list.length > 1) saveOrder(list).catch(failed);
}

function drawPanel(closer = null) {
    const day = shownDay();
    const entries = entriesOn(day);
    const move = (entry) => (step) => {
        const keys = entriesOn(day).filter(movable).map((other) => other.key);
        const from = keys.indexOf(entry.key);
        const to = from + step;
        if (from < 0 || to < 0 || to >= keys.length) return;
        [keys[from], keys[to]] = [keys[to], keys[from]];
        saveKeys(day, keys);
    };
    const list = el("div", { class: "cal-cards", "data-scroll": "", "data-keep": `day-${day}`, "data-scene": `day-${day}`, "data-scene-in": "" }, entries.map((entry) => {
        const sortable = isMine() && movable(entry);
        return card(entry, { sortable, move: sortable ? move(entry) : null });
    }));
    if (entries.length === 0 && !waiting() && (!isMine() || !isPhone())) list.append(el("p", { class: "empty-line", text: "일정이 없어요" }));
    rowGestures(list, (keys) => saveKeys(day, keys));
    return [
        el("header", { class: "cal-panel-head", "data-drag": "" }, [
            el("div", { "data-scene": `head-${day}`, "data-scene-in": "" }, [el("h2", { text: dayLabel(day) }), el("small", { text: relativeLabel(day, today()) })]),
            closer
        ]),
        list,
        isMine() && !waiting() ? (isPhone() ? addButton(day) : composerFor(day)) : null
    ].filter(Boolean);
}

function composerFor(day) {
    composer ??= panelComposer(showSaved);
    composer.set(day);
    return composer.node;
}

// The right panel of a wide screen.
function drawSidePanel() {
    if (panel === "late" && !isMine() || panel === "someday" && together) panel = "day";
    if (panel === "day") return drawPanel();
    const title = { late: "지난 할 일", someday: "언젠가", browse: together ? "검색" : "모아보기" }[panel];
    return [
        el("header", { class: "cal-panel-head" }, [
            el("div", {}, [el("h2", { text: title })]),
            el("button", { type: "button", class: "icon-button", "aria-label": "닫기", title: "닫기 (Esc)", "data-focus": "close-list", text: "✕", onclick: closeList })
        ]),
        ...(panel === "browse" ? browseParts() : [panel === "late" ? lateList() : somedayList(ownerId)]),
        panel === "someday" && isMine() ? composerFor(null) : null
    ].filter(Boolean);
}

function openDaySheet() {
    daySheet = openSheet({
        label: "일별 할 일",
        className: "sheet-day",
        popup: true,
        onclose: () => { daySheet = null; },
        draw: (body, sheet) => body.replaceChildren(...drawPanel(closeButton(sheet)))
    });
}

// --- lists: in the right panel on wide screens, views on phones ---

function groupByDay(entries, dayOf) {
    const groups = new Map();
    for (const entry of entries) {
        const day = dayOf(entry);
        if (!groups.has(day)) groups.set(day, []);
        groups.get(day).push(entry);
    }
    return groups;
}

function dayGroup(day, cards, { late = false, action = null } = {}) {
    return el("section", { class: "cal-group" }, [
        el("header", { "data-move": `group-${day}` }, day === null ? [el("strong", { text: "언젠가" }), action] : [
            el("strong", { class: late ? "red" : "", text: relativeLabel(day, today()) }), el("small", { text: toDateString(day) }), action
        ]),
        ...cards
    ]);
}

// A repeating item is listed once, at its next date (or its first if it ended).
function listDay(entry) {
    if (!entry.item.repeat_type) return entry.start;
    const now = today();
    return expand([entry.item], overridesOf(entry.item.user_id), now, now + 400)[0]?.start ?? entry.start;
}

async function patch(patches, message) {
    try {
        const undo = await patchItems(patches);
        toast(message, { action: "실행 취소", run: () => undo().catch(failed) });
    } catch (error) {
        failed(error);
    }
}

// Ticked in a list that only has open entries: it shows the tick before it leaves.
function linger(id) {
    clearTimeout(lingering.get(id));
    lingering.set(id, setTimeout(() => {
        lingering.delete(id);
        draw();
    }, calm() ? 0 : LINGER_MS));
}

function lateList() {
    const now = today();
    const shown = overdueEntries(now, lingering);
    const entries = shown.filter((entry) => !entry.done);
    const list = el("div", { class: "cal-results", "data-scroll": "", "data-keep": "late", "data-scene": "late", "data-scene-in": "", "data-calm": "" }, [
        shown.length ? el("div", { class: "cal-list-head", "data-move": "head" }, [
            el("p", { class: "cal-count", text: `끝내지 않은 일 ${entries.length}개` }),
            el("button", { type: "button", class: "text-action", text: "모두 완료", disabled: entries.length ? null : "", onclick: async () => {
                if (!await confirmSheet(`${entries.length}개를 모두 완료할까요?`, "모두 완료", { danger: false })) return;
                patch(entries.map(({ item }) => ({ item, values: { is_done: true } })), "모두 완료했어요");
            } })
        ]) : el("p", { class: "empty-line", text: "지난 할 일을 모두 끝냈어요" }),
        ...[...groupByDay(shown, (entry) => entry.end)].map(([day, group]) => dayGroup(day, group.map((entry) => card(entry)), {
            late: true,
            action: el("button", { type: "button", class: "text-action", text: "미루기", "data-focus": `later-${day}`, onclick: () => patch(group.filter((entry) => !entry.done).map(({ item, start, end }) => ({
                item, values: { start_date: toDateString(now), end_date: toDateString(now + end - start) }
            })), "오늘로 옮겼어요") })
        }))
    ]);
    rowGestures(list, () => {});
    return list;
}

function somedayList(id) {
    const mine = id === myId();
    const entries = somedayOf(id).sort((a, b) => a.sort - b.sort || a.item.created_at.localeCompare(b.item.created_at));
    const list = el("div", { class: "cal-results", "data-scroll": "", "data-keep": "someday", "data-scene": "someday", "data-scene-in": "" }, entries.length
        ? entries.map((entry) => card(entry, { sortable: mine }))
        : [el("p", { class: "empty-line", text: "날짜 없이 적어 둔 할 일이 여기에 모여요." })]);
    rowGestures(list, (keys) => {
        saveOrder(keys.map((key) => entries.find((entry) => entry.key === key))).catch(failed);
    });
    return list;
}

// 모아보기: search, or everything with one category or #tag, with counts.
// The input is one node that every redraw puts back, or typing Korean would break
// off in the middle of a syllable.
let searchInput = null;

function browseParts() {
    searchInput ??= el("input", {
        type: "search", class: "form-control", placeholder: "할 일, 메모, #태그 검색", "aria-label": "할 일 검색", "data-focus": "search",
        enterkeyhint: "search", autocomplete: "off",
        oninput: () => {
            browse = { ...browse, query: searchInput.value };
            fillBrowse(true);
        },
        onkeydown: (event) => {
            if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229) searchInput.blur(); // puts the keyboard away
        }
    });
    if (searchInput.value !== browse.query) searchInput.value = browse.query;
    const list = el("div", { class: "cal-results cal-browse", "data-scroll": "", "data-keep": "browse", "data-calm": "" });
    fillBrowse(false, list);
    rowGestures(list, () => {});
    return [searchInput, list];
}

function fillBrowse(moving, list = document.querySelector(".cal-browse")) {
    if (!list) return;
    const play = moving ? remember(list) : null;
    const query = browse.query.trim().toLowerCase();
    list.dataset.scene = query || together ? "search" : "browse";
    list.replaceChildren(...(query || together ? foundEntries(query) : filteredEntries()));
    play?.();
}

function latestFirst(entries, open = null) {
    const groups = [...groupByDay(entries, listDay)].sort(([a], [b]) => (a === null) - (b === null) || b - a);
    return groups.map(([day, group]) => dayGroup(day, group.sort(inOrder).map((entry) => card(entry, { open: day === null ? null : open?.(day) }))));
}

function foundEntries(query) {
    if (!query) return [el("p", { class: "empty-line", text: "함께 보는 사람들의 할 일을 찾아요." })];
    const found = shownOwners().flatMap((id) => itemsOf(id).filter((item) => {
        // a single date of a repeating item may have been renamed
        const changed = [...(overridesOf(id).get(item.id)?.values() || [])];
        const text = [item.title, item.memo, ...item.tags.map((tag) => `#${tag}`), ...changed.flatMap((row) => [row.title, row.memo])];
        return text.some((part) => part?.toLowerCase().includes(query));
    })).map(plainEntry);
    if (!found.length) return [el("p", { class: "empty-line", text: "검색 결과가 없어요" })];
    return latestFirst(found, (day) => () => showDay(day));
}

// Opens a day from a list somewhere else.
function showDay(day) {
    closeAllSheets();
    selected = null;
    if (view === "month") {
        selectDay(day);
        return;
    }
    openPage(11);
    selectDay(day);
}

function filteredEntries() {
    const all = itemsOf(ownerId);
    const byStatus = all.filter((item) => browse.status === "all" || lingering.has(item.id) || (!item.repeat_type && item.is_done === (browse.status === "done")));
    const inCategory = (item, id) => id === undefined || (item.category_id ?? null) === id;
    const hasTag = (item, tag) => tag === null || item.tags.includes(tag);
    const pick = (values) => {
        browse = { ...browse, ...values };
        fillBrowse(true);
    };
    const tags = new Map();
    for (const item of all) for (const tag of item.tags) if (!tags.has(tag)) tags.set(tag, 0);
    for (const item of byStatus) if (inCategory(item, browse.categoryId)) for (const tag of item.tags) tags.set(tag, tags.get(tag) + 1);
    const chip = (label, count, active, values, color = null, key = label) => el("button", {
        type: "button", class: `cal-tag${active ? " active" : ""}`, "aria-pressed": String(active), "data-focus": `pick-${key}`, "data-watch": `pick-${key}`, onclick: () => pick(values)
    }, [color ? el("span", { class: "cal-dot", style: `--cat:${color}` }) : null, label, el("b", { text: String(count) })]);
    // a deleted category is listed as long as something is still in it
    const owned = [...categoriesOf(ownerId, true).filter((row) => !row.is_deleted || all.some((item) => item.category_id === row.id)), ...(all.some((item) => !item.category_id) ? [NO_CATEGORY] : [])];
    const entries = byStatus.filter((item) => inCategory(item, browse.categoryId) && hasTag(item, browse.tag)).map(plainEntry);
    return [
        isMine() ? segmented([["all", "전체"], ["open", "미완료"], ["done", "완료"]], browse.status, (status) => pick({ status }), "완료 상태") : null,
        el("div", { class: "cal-tags" }, owned.map((row) => chip(row.name, byStatus.filter((item) => inCategory(item, row.id) && hasTag(item, browse.tag)).length,
            browse.categoryId === row.id, { categoryId: browse.categoryId === row.id ? undefined : row.id }, row.color, row.id ?? "none"))),
        tags.size ? el("div", { class: "cal-tags" }, [...tags].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tag, count]) => chip(`#${tag}`, count,
            browse.tag === tag, { tag: browse.tag === tag ? null : tag }))) : el("p", { class: "muted-text", text: "할 일에 #태그를 달면 여기서 모아 볼 수 있어요." }),
        el("p", { class: "cal-count", text: `${entries.length}개` }),
        ...latestFirst(entries)
    ].filter(Boolean);
}

// --- the other views on a phone ---

function viewHead(title, right = null) {
    return el("header", { class: "cal-view-head" }, [el("h1", { text: title }), right]);
}

function drawTodo(head) {
    const late = overdueEntries(today()).length;
    const someday = somedayOf(myId()).length;
    return [
        head,
        segmented([["late", `지난 할 일${late ? ` ${late}` : ""}`], ["someday", `언젠가${someday ? ` ${someday}` : ""}`]], todoTab, (key) => {
            todoTab = key;
            draw();
        }, "할 일 종류"),
        todoTab === "late" ? lateList() : somedayList(myId()),
        todoTab === "someday" ? addButton(null) : null
    ];
}

function drawFriends() {
    const me = myId();
    const people = otherPeople();
    const openable = [me, ...people].filter((id) => id && canOpen(id));
    const followed = async (event, action) => {
        event.currentTarget.disabled = true;
        await action().catch(failed);
        await reload();
    };
    const button = (id) => {
        if (!me || calendarOf(id).visibility === "private") return null;
        const follow = myFollow(id);
        if (follow?.status === "accepted") return null; // ended from that calendar
        return el("button", {
            type: "button", class: `${follow ? "secondary-button" : "primary-button"} compact`, "data-focus": `follow-${id}`, "data-watch": `follow-${id}`,
            text: follow ? "요청됨" : "팔로우", onclick: (event) => followed(event, () => (follow ? endFollow(follow) : requestFollow(id)))
        });
    };
    const note = (id) => {
        if (canOpen(id)) return myFollow(id)?.status === "accepted" ? "팔로잉" : VISIBILITY[calendarOf(id).visibility].label;
        return calendarOf(id).visibility === "private" ? "비공개 캘린더예요" : "팔로우하면 볼 수 있어요";
    };
    return [
        viewHead("친구"),
        el("div", { class: "cal-results", "data-scroll": "", "data-keep": "friends", "data-scene": "friends" }, [
            ...(pendingRequests().length ? followLists(reload, ["requests"]) : []),
            openable.length > 1 ? el("button", { type: "button", class: "cal-all", "data-move": "together", "data-focus": "together", onclick: () => startVisit(me, everyone()) }, [
                el("span", { class: "cal-all-faces", "aria-hidden": "true" }, openable.slice(0, 3).map((id) => avatar(id))),
                el("span", {}, [el("strong", { text: "함께 보기" }), el("small", { text: `${openable.length}명의 일정을 한 달력에서 봐요` })]),
                icon("next", 18)
            ]) : null,
            el("section", { class: "cal-section" }, [
                el("h3", { "data-move": "title-people", text: "친구 캘린더" }),
                ...(people.length ? people.map((id) => el("div", { class: "cal-friend", "data-move": `person-${id}` }, [
                    el("button", { type: "button", class: "cal-friend-main", "data-focus": `person-${id}`, disabled: canOpen(id) ? null : "", onclick: () => openPerson(id) }, [
                        avatar(id), el("span", {}, [el("strong", { text: displayName(id) }), el("small", { text: note(id) })]),
                        canOpen(id) ? icon("next", 18) : null
                    ]),
                    button(id)
                ])) : [el("p", { class: "muted-text", text: !me ? "로그인하면 친구들의 캘린더를 볼 수 있어요." : store.people.length ? "아직 캘린더를 켠 친구가 없어요." : "불러오는 중…" })])
            ]),
            ...(me ? followLists(reload, ["followers"]) : [el("button", { type: "button", class: "primary-button", text: "구글로 로그인", onclick: signInWithGoogle })])
        ])
    ];
}

// What fills the screen of a phone.
function drawView() {
    if (view === "friends" && !visit) return drawFriends();
    if (view === "more") return drawMore({ hasCalendar: Boolean(calendarOf(myId())?.is_active) });
    const head = { month: null, todo: viewHead("할 일"), browse: viewHead("모아보기"), friends: visit && visitHead() }[view];
    const missing = shownOwners().some((id) => !store.owners.has(id));
    const empty = view === "month" && waiting();
    if (!empty && (!together && !(ownerId && canOpen(ownerId)) || loadError && missing)) return [head, drawClosed(ownerId)];
    if (view === "month" || view === "friends") return [head, el("div", { class: "cal-frame" }, [el("div", { class: "cal-main" }, [drawToolbar(), drawMonth()])])];
    if (missing) return [head, el("p", { class: "empty-line", text: "불러오는 중…" })];
    return view === "todo" ? drawTodo(head) : [head, ...browseParts()];
}

// --- when there is no calendar to show ---

function notice(title, text, children = []) {
    return el("div", { class: "cal-notice" }, [el("h2", { text: title }), text ? el("p", { text }) : null, ...children]);
}

function drawClosed(ownerId) {
    const me = myId();
    if (loadError) {
        return notice("캘린더를 불러오지 못했어요", "잠시 후 다시 시도해 주세요.", [
            el("button", { type: "button", class: "primary-button", text: "다시 시도", onclick: () => { loadError = false; draw(); reload(); } })
        ]);
    }
    // a guest on a phone sees the same whatever arrives
    if (store.people.length === 0 && (me || ownerId || !isPhone())) return el("div", { class: "cal-notice", "aria-busy": "true" }, [el("p", { text: "불러오는 중…" })]);
    const login = el("button", { type: "button", class: "primary-button", text: "구글로 로그인", onclick: signInWithGoogle });
    if (!ownerId) return notice("친구들과 함께 쓰는 캘린더", "로그인하면 내 캘린더를 만들고 친구 캘린더를 볼 수 있어요.", [login]);
    if (ownerId !== me) {
        if (!me) return notice(`${displayName(ownerId)}님의 캘린더`, "로그인해야 볼 수 있어요.", [login]);
        if (calendarOf(ownerId).visibility === "private") return notice(`${displayName(ownerId)}님의 캘린더`, "비공개 캘린더예요.");
        const waiting = myFollow(ownerId)?.status === "pending";
        return notice(`${displayName(ownerId)}님의 캘린더`, waiting ? "팔로우 요청을 보냈어요. 수락하면 볼 수 있어요." : "팔로워에게만 공개된 캘린더예요.", [followButton()]);
    }

    const existing = calendarOf(me);
    let visibility = existing?.visibility || "followers";
    const start = el("button", { type: "button", class: "primary-button", text: existing ? "다시 켜기" : "시작하기", onclick: async () => {
        start.disabled = true;
        try {
            await (existing ? saveCalendar({ visibility, is_active: true }) : createCalendar(visibility));
        } catch (error) {
            failed(error);
        }
        await reload();
    } });
    return notice(existing ? "캘린더 사용을 중지했어요" : "내 캘린더 시작하기", existing ? "일정은 그대로 있어요. 다시 켜면 이어서 쓸 수 있어요." : "누가 볼 수 있는지 골라 주세요. 나중에 바꿀 수 있어요.", [
        visibilityOptions("calStart", visibility, (value) => { visibility = value; }), start
    ]);
}

// --- drawing ---

function draw() {
    if (!shell?.isConnected) return;
    if (gestureActive()) { // don't pull a row or a day out from under a finger
        setTimeout(draw, 300);
        return;
    }
    const play = remember(shell);
    const land = catchGhosts();
    const scene = shell.querySelector(".cal-month")?.dataset.scene;
    const kept = new Map([...shell.querySelectorAll("[data-keep]")].map((node) => [node.dataset.keep, [node.scrollTop, node.scrollLeft]]));
    const open = waiting() || together !== null || (ownerId !== null && canOpen(ownerId));
    const failedToLoad = loadError && shownOwners().some((id) => !store.owners.has(id));
    const wide = WIDE.matches && (Boolean(myId()) || otherPeople().length > 0); // else there is nothing to choose
    const fill = () => shell.replaceChildren(...(isPhone() ? drawView() : [
        wide ? sideMenu() : drawPeople(),
        open && !failedToLoad ? el("div", { class: "cal-frame" }, [
            el("div", { class: "cal-main" }, [drawToolbar(), drawMonth()]),
            el("aside", { class: "cal-panel", "aria-label": "일별 할 일" }, drawSidePanel())
        ]) : drawClosed(ownerId)
    ]).filter(Boolean));
    shell.classList.toggle("wide", wide);
    shell.inert = waiting(); // nothing to work with yet
    keepFocus(() => {
        fill();
        if (gridChanged()) fill(); // now it is known how much fits
    });
    document.getElementById("friendsDot").hidden = pendingRequests().length === 0;
    document.getElementById("updateDot").hidden = !updateWaiting();
    for (const node of shell.querySelectorAll("[data-keep]")) {
        const at = kept.get(node.dataset.keep);
        if (at) [node.scrollTop, node.scrollLeft] = at;
    }
    fitHeight();
    play();
    const now = shell.querySelector(".cal-month");
    if (now && scene === `${now.dataset.scene}-loading`) land(now.querySelector(".cal-weeks"));
    writeUrl(view === "month");
    redrawSheets();
}

// Tapping the tab you are on goes back to where it starts.
function scrollToTop() {
    if (view === "month") {
        selected = null;
        month = partsOf(today());
    }
    for (const node of shell.querySelectorAll("[data-scroll]")) node.scrollTop = 0;
}

// The calendar fills what the navigation leaves of the window.
function fitHeight() {
    if (shell?.isConnected) shell.style.setProperty("--cal-top", `${Math.round(shell.offsetTop)}px`);
}

// Did the room for the month change since it was last drawn?
function gridChanged() {
    const height = shell.querySelector(".cal-weeks")?.clientHeight;
    if (!height || height === gridHeight) return false;
    gridHeight = height;
    return true;
}

function onResize() {
    fitHeight();
    if (shell?.isConnected && gridChanged()) draw();
}

// Shortcuts, by key position so that they also work while typing Korean.
function onKey(event) {
    if (isPhone() || !shell?.isConnected || sheetOpen() || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === "Escape" && panel !== "day") {
        closeList();
        return;
    }
    if (event.target.closest?.("input, textarea, select") || !shell.querySelector(".cal-frame")) return;
    const run = {
        KeyT: goToday,
        KeyN: () => {
            if (!isMine()) return;
            if (panel !== "day") closeList();
            composer.focus();
        },
        Slash: () => openList("browse"),
        ArrowLeft: () => goMonth(-1),
        ArrowRight: () => goMonth(1)
    }[event.code];
    if (!run) return;
    event.preventDefault();
    run();
}

export function cleanupCalendar() {
    if (!stopListening) return;
    stopListening();
    stopListening = null;
    follow(null);
    closeAllSheets();
    hideToast();
    writeUrl(false);
    shell = null;
}

// next: which view a phone shows. Moving between views keeps the page.
export function renderCalendar(next = "month") {
    const again = view === next && Boolean(shell?.isConnected);
    if (!isPhone()) view = "month";
    else if (again && visit?.shown) endVisit(); // from a friend back to the list
    else turnTo(next);
    if (useCurrentUser()) { // signed in or out: nothing of the old session may stay
        closeAllSheets();
        visit = null;
        ownerId = null;
        together = null;
        loadError = false;
        browse = NO_FILTER;
        panel = "day";
        composer = null;
        shell = null;
    }
    follow(myId());
    if (shell?.isConnected && stopListening) {
        if (again) scrollToTop();
        closeAllSheets();
        hideToast();
        draw();
        shell.animate(calm() ? [] : [{ opacity: 0 }, { opacity: 1 }], 140);
        if (shownOwners().some((id) => !store.owners.has(id)) || Date.now() - loadedAt > REFRESH_AFTER_MS) reload();
        return;
    }
    if (!month) {
        month = partsOf(today());
        readUrl();
    }
    shell = el("div", { class: "page-shell cal-shell" });
    document.getElementById("screen").replaceChildren(shell);

    if (!stopListening) {
        onStoreChange(draw);
        onUpdateFound(draw);
        const stopPhone = onPhoneChange(() => {
            daySheet?.close();
            visit = null;
            if (isPhone()) {
                ownerId = myId();
                together = null;
            }
            draw();
        });
        document.addEventListener("keydown", onKey);
        WIDE.addEventListener("change", draw);
        ROOMY.addEventListener("change", draw);
        document.addEventListener("visibilitychange", refreshOnReturn);
        window.addEventListener("focus", refreshOnReturn);
        window.addEventListener("online", reload);
        window.addEventListener("resize", onResize);
        window.addEventListener("themechange", draw);
        stopListening = () => {
            onStoreChange(() => {});
            onUpdateFound(() => {});
            stopPhone();
            document.removeEventListener("keydown", onKey);
            WIDE.removeEventListener("change", draw);
            ROOMY.removeEventListener("change", draw);
            document.removeEventListener("visibilitychange", refreshOnReturn);
            window.removeEventListener("focus", refreshOnReturn);
            window.removeEventListener("online", reload);
            window.removeEventListener("resize", onResize);
            window.removeEventListener("themechange", draw);
        };
    }
    resolveOwner();
    draw();
    reload();
}
