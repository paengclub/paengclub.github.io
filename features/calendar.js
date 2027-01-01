// features/calendar.js — 캘린더, a Planit-style calendar and to-do list. This file
// is the page. On wide screens: people, the month grid (or 모아보기 in its place)
// and the day panel, which also holds the lists. On phones each of those is a view
// of its own, one per tab of the bottom bar: month, todo, browse, friends, more
// (see VIEWS in app.js).
//   lib/calendar-core.js        dates, repeats, order, lane packing (tested)
//   lib/motion.js               what the data-scene/-move/-watch attributes do
//   features/calendar-data.js   loading and saving, who may open what
//   features/calendar-forms.js  composer, date sheet, category/sharing sheets
//   features/calendar-browse.js 모아보기, in place of the month or as a view
// Exports renderCalendar, cleanupCalendar.
import { openPage } from "/app.js";
import { sessionReady, signInWithGoogle } from "/features/auth.js";
import { canNotify, openNotifications } from "/features/notifications.js";
import { onUpdateFound, openVersion, updateWaiting } from "/features/update.js";
import { browseBack, browseBody, browseHead, focusSearch, newBrowse } from "/features/calendar-browse.js";
import { drawMore } from "/features/calendar-more.js";
import { drawSide } from "/features/calendar-side.js";
import { el } from "/lib/dom.js";
import { holidaysOn } from "/lib/holidays.js";
import { onCarry } from "/lib/carry.js";
import { EASE, calm, remember } from "/lib/motion.js";
import { VERSION } from "/lib/version.js";
import { chipGestures, closeRows, dayRange, gestureActive, rowGestures, swipePages } from "/lib/gestures.js";
import {
    closeAllSheets, closeButton, confirmSheet, hideToast, keepFocus, openMenu, openSheet,
    redrawSheets, segmented, sheetOpen, toast
} from "/lib/sheet.js";
import { catchGhosts, drawGhosts } from "/lib/ghosts.js";
import { ROOMY, WIDE, hasPanel, isPhone, onPanelChange, onPhoneChange } from "/lib/device.js";
import {
    WEEKDAYS, clock, dayLabel, expand, fitWeek, inkOn, inOrder, makeDay, packWeek, partsOf, plainEntry, relativeLabel,
    shiftMonth, spokenTime, toDateString, toDay, today, weeksOf
} from "/lib/calendar-core.js";
import {
    addItems, calendarOf, canOpen, categoriesOf, categoryOf, createCalendar, displayName, endFollow, followChanges, itemsOf, loadBase,
    loadOwner, markFresh, myFollow, myId, newItems, onStoreChange, overdueEntries, overridesOf, patchItems, pendingRequests,
    personColor, removeItem, requestFollow, saveCalendar, saveCategory, saveOccurrence, saveOrder, setDone, somedayOf, store, useCurrentUser
} from "/features/calendar-data.js";
import {
    VISIBILITY, avatar, deleteEntry, editEntry, failed, followLists, icon, keep, openCategories, openDetail, openFilter, openFollows,
    openSharing, panelComposer, startNewEntry, visibilityOptions
} from "/features/calendar-forms.js";

const REFRESH_AFTER_MS = 1000;
const LINGER_MS = 620; // a ticked entry stays this long in a list it no longer belongs to
const FOLDED = "side-categories-folded"; // "1": the left column only has their title
const CHIP_CLICK = "chip-click"; // what clicking an entry in the month does: "day" or "entry"

const WITH_MOUSE = window.matchMedia("(hover: hover)"); // else chips let taps through

let shell = null;
let view = "month"; // phones only; wide screens always show the month
let ownerId = null; // whose calendar is open
let together = null; // Set of user ids while 함께 보기 is on, else null
// Phones: someone else's calendar opens inside the 친구 tab, and every other tab
// stays mine. visit is what is open there; own is where I was in my calendar.
let visit = null; // { ownerId, together, month, selected, browse, page, shown }
let own = { month: null, selected: null, browse: newBrowse() };
let shelfOf = null; // whose 모아보기 is open in that tab; null = mine
let month = null; // { year, month: 0-11 }
let selected = null; // the chosen day; null = today, not highlighted
let focusDay = null; // where the arrow keys are in the grid
let slide = 0; // direction of the month change being drawn
let browse = own.browse; // where 모아보기 is
let stage = "month"; // wide screens: what is in the middle, or "browse"
let todoTab = "late"; // or "someday"
let gridHeight = 0; // of the month, which decides how much fits
let panel = "day"; // what the right panel shows: also "late" or "someday"
let composer = null; // the form at the bottom of the right panel
let daySheet = null;
let loadError = false;
let loadedAt = 0;
let stopListening = null;
let stopFollowing = null;
let following = null; // whose changes
const lingering = new Map(); // entry key -> its timer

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

// Phones, outside of a visit: everything is mine, but 모아보기 can be a friend's.
function homeOwner() {
    if (shelfOf && !canOpen(shelfOf) && store.people.length) shelfOf = null;
    return view === "browse" && shelfOf || myId();
}

function resolveOwner() {
    if (isPhone()) {
        if (!visit?.shown) ownerId = homeOwner();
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

// Choosing the day that is already chosen goes on to a new entry where the day is
// beside the month; on phones it opens the day again.
function selectDay(day) {
    if (day === selected && isMine() && hasPanel() && panel === "day") {
        addOn(day);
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
    if (!hasPanel() && !daySheet) openDaySheet();
}

// Clicking an entry in the month (wide screens): the day it was clicked on, where it
// lights up for a moment, or the entry itself, whichever was chosen.
function chipOpensEntry() {
    return localStorage.getItem(CHIP_CLICK) === "entry";
}

function openChip(entry, day) {
    if (chipOpensEntry() || day === null) {
        if (entry.item.user_id === myId()) editEntry(entry);
        else showDetail(entry);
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

// From a notification: my calendar at today, whatever was on screen.
export function openToday() {
    if (!isPhone()) {
        ownerId = myId();
        together = null;
        stage = "month";
    }
    goToday();
}

function openPerson(id) {
    if (isPhone()) {
        startVisit(id);
        return;
    }
    ownerId = id;
    together = null;
    panel = "day";
    browse = newBrowse();
    draw();
    reload();
}

function everyone() {
    return new Set(store.calendars.map((row) => row.user_id).filter(canOpen));
}

// Phones: swaps what is on screen when the view changes (see visit and own).
function turnTo(next) {
    if (visit?.shown) Object.assign(visit, { ownerId, together, month, selected, browse, shown: false });
    else own = { month, selected, browse };
    view = next;
    if (next === "friends" && visit) {
        ({ ownerId, together, month, selected, browse } = visit);
        visit.shown = true;
    } else {
        ({ month, selected, browse } = own);
        ownerId = homeOwner();
        together = null;
    }
}

// opened: starts in 모아보기 instead of the month.
function startVisit(id, all = null, opened = null) {
    visit = { ownerId: id, together: all, month: partsOf(today()), selected: null, browse: opened || newBrowse(), page: opened ? "browse" : "month", shown: false };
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
    browse = newBrowse();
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
    const head = together ? el("div", { class: "cal-owner" }, [back, drawPeople()])
        : el("div", { class: "cal-owner" }, [back, avatar(ownerId), el("strong", { text: displayName(ownerId) }), followButton()]);
    const pages = segmented([["month", "캘린더"], ["browse", together ? "검색" : "모아보기"]], visit.page, (page) => {
        visit.page = page;
        draw();
    }, "친구 화면");
    return [head, pages];
}

// Phones: whose 모아보기, at the top of that tab.
function shelfPeople() {
    const me = myId();
    const people = [me, ...otherPeople()].filter((id) => id && canOpen(id));
    if (people.length < 2) return null;
    return el("div", { class: "cal-people", "data-keep": "shelf-people" }, people.map((id) => el("button", {
        type: "button", class: `cal-person${id === ownerId ? " active" : ""}`, "aria-pressed": String(id === ownerId), "data-focus": `shelf-${id}`, "data-watch": `shelf-${id}`,
        onclick: () => {
            if (id === ownerId) return;
            shelfOf = id === me ? null : id;
            ownerId = id;
            browse = newBrowse();
            draw();
            if (!store.owners.has(id)) reload();
        }
    }, [avatar(id), el("span", { text: id === me ? "나" : displayName(id) })])));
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

// Wide screens: the lists take the place of the day in the right panel, 모아보기
// that of the month.
function openList(name) {
    if (name === "browse") {
        stage = "browse";
        browse = newBrowse();
    } else panel = name;
    draw();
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
    const list = (name, icon, label, note, hint = "") => {
        const active = name === "browse" ? stage === "browse" : panel === name;
        return { name: icon, label, note, hint, active, run: () => (!active ? openList(name) : name === "browse" ? closeBrowse() : closeList()) };
    };
    return drawSide({
        together: Boolean(together),
        onTogether: people.filter(canOpen).length > 1 ? toggleTogether : null,
        people: people.map((id) => ({
            id, name: id === me ? "나" : displayName(id), color: personColor(id), open: id === me || canOpen(id),
            active: together ? together.has(id) : id === ownerId, run: () => pickPerson(id)
        })),
        categories: mine && canOpen(me) ? categoriesOf(me).map((row) => ({ row, run: () => saveCategory(row.id, { is_visible: !row.is_visible }).catch(failed) })) : null,
        folded: localStorage.getItem(FOLDED) === "1",
        onFold: () => {
            localStorage.setItem(FOLDED, localStorage.getItem(FOLDED) === "1" ? "" : "1");
            draw();
        },
        onEditCategories: openCategories,
        lists: together || ownerId && canOpen(ownerId) ? [
            list("browse", "search", together ? "검색" : "모아보기", "", "단축키 /"),
            mine && list("late", "late", "지난 할 일", late || ""),
            !together && list("someday", "someday", "언젠가", someday || "")
        ].filter(Boolean) : [],
        settings: [
            me && { name: "people", label: "팔로우", note: requests ? `요청 ${requests}` : "", alert: true, active: false, run: () => openFollows(reload) },
            mine && canOpen(me) && { name: "eye", label: "공개 설정", note: VISIBILITY[calendarOf(me).visibility].label, active: false, run: openSharing },
            canNotify() && { name: "bell", label: "알림", note: "", active: false, run: openNotifications },
            WITH_MOUSE.matches && { name: "pointer", label: "일정 클릭", note: chipOpensEntry() ? "바로 열기" : "날짜 보기", active: false, run: (event) => chooseChipClick(event.currentTarget) },
            { name: "info", label: "버전 정보", note: updateWaiting() ? "업데이트" : VERSION, alert: updateWaiting(), active: false, run: openVersion }
        ].filter(Boolean)
    });
}

function openMore(anchor) {
    const mine = isMine();
    const requests = pendingRequests().length;
    openMenu(anchor, "더보기", [
        mine && { label: "지난 할 일", note: overdueEntries(today()).length || "", run: () => openList("late") },
        !together && { label: "언젠가", note: somedayOf(ownerId).length || "", run: () => openList("someday") },
        mine && { label: "캘린더에 표시할 항목", run: openFilter },
        mine && { label: "카테고리 편집", run: openCategories },
        myId() && { label: "팔로우", note: requests ? `요청 ${requests}` : "", run: () => openFollows(reload) },
        mine && { label: "공개 설정", run: openSharing },
        canNotify() && { label: "알림", run: openNotifications },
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
            type: "button", class: "cal-round", "aria-label": together ? "검색" : "모아보기", title: `${together ? "검색" : "모아보기"} (/)`, "data-focus": "browse", onclick: () => openList("browse")
        }, [icon("search")]),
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
            return el("span", {
                "data-chip": phone ? null : entry.key, "data-carry": entry.item.user_id === myId() ? entry.key : null,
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
    const [date, line] = hasPanel() ? [28, lineHeight()] : ROOMY.matches ? [31, 25] : [24, 21];
    return Math.max(Math.floor((gridHeight / weeks.length - date) / line), 1);
}

// Beside the day panel: entries are as large as they can be while a day still shows five
// in a month of five weeks. Every month has them at that size; one of six weeks shows fewer.
function lineHeight() {
    return Math.min(Math.max(Math.floor((gridHeight / 5 - 28) / 5), 17 + lineGap()), 23 + lineGap());
}

function lineGap() {
    return isPhone() ? 2 : 4; // the row-gap of .cal-week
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
        style: hasPanel() ? `--chip:${lineHeight() - lineGap()}px` : null,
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
            }
        });
    }
    if (isMine()) dayRange(grid, { onPick: addOn, onHold: addTo });
    return node;
}

// --- an entry taken to another day (lib/carry.js) ---

onCarry({
    find(key) {
        const [id, date] = key.split("@");
        const item = itemsOf(myId()).find((row) => row.id === id);
        if (!item) return null;
        const entry = date ? expand([item], overridesOf(myId()), toDay(date), toDay(date))[0] : plainEntry(item);
        return entry && {
            from: entry.start, to: entry.end, ghost: el("span", { class: "cal-chip", "aria-hidden": "true", style: tint(entry), text: entry.title }), entry
        };
    },
    turn(step) {
        month = shiftMonth(month, step);
        focusDay = null;
        slide = 0; // it has already slid in
        shell.querySelector(".cal-main").replaceChildren(drawToolbar(), drawMonth());
    },
    // Put down on a day: asks beside it what that means.
    drop({ key, cell, start, done }) {
        const { entry } = this.find(key);
        daySheet?.close();
        let chosen = false;
        const act = (sheet, run) => () => {
            chosen = true;
            sheet.close();
            run();
        };
        const end = entry.end === null ? start : start + entry.end - entry.start;
        openSheet({
            label: "이동 또는 복사",
            className: "sheet-tip",
            popup: true,
            beside: cell,
            onclose: () => { if (!chosen) done(); },
            draw: (body, sheet) => body.replaceChildren(
                el("p", { text: end > start ? `${dayLabel(start)} – ${dayLabel(end)}` : dayLabel(start) }),
                el("div", { class: "menu" }, [
                    el("button", { type: "button", onclick: act(sheet, () => moveTo(entry, start, end, done)) }, [icon("move", 19), entry.date ? "이날만 이동" : "이동"]),
                    el("button", { type: "button", onclick: act(sheet, () => copyTo(entry, start, end, done)) }, [icon("copy", 19), "복사"])
                ])
            )
        });
    }
});

// A new entry like this one, on its own: without the repeat it may come from.
function likeness({ item, title, memo }, start, end) {
    return {
        title, memo, tags: item.tags, category_id: item.category_id, visibility: item.visibility, checklist: item.checklist || [],
        start_date: toDateString(start), end_date: toDateString(end), start_minute: item.start_minute, end_minute: item.end_minute
    };
}

function sayUndo(message, undo) {
    toast(message, { action: "실행 취소", run: () => undo().catch(failed) });
}

async function moveTo(entry, start, end, done) {
    const message = `${dayLabel(start)}로 옮겼어요`;
    if (!entry.date) {
        done();
        patch([{ item: entry.item, values: { start_date: toDateString(start), end_date: toDateString(end) } }], message);
        return;
    }
    // one date of a repeat: it leaves the row and becomes an entry of its own. In that
    // order, or it could be lost
    try {
        const items = newItems([{ ...likeness(entry, start, end), is_done: entry.done }]);
        await addItems(items);
        try {
            await saveOccurrence(entry, { is_deleted: true });
        } catch (error) {
            await removeItem(items[0]);
            throw error;
        }
        sayUndo(message, async () => {
            await saveOccurrence(entry, { is_deleted: false });
            await removeItem(items[0]);
        });
    } catch (error) {
        failed(error);
    } finally {
        done();
    }
}

function copyTo(entry, start, end, done) {
    const copy = likeness(entry, start, end);
    const items = newItems([{ ...copy, checklist: copy.checklist.map((row) => ({ ...row, id: crypto.randomUUID(), done: false })) }]);
    sayUndo(`${dayLabel(start)}에 복사했어요`, () => removeItem(items[0]));
    keep(() => addItems(items));
    done();
}

// --- entries as cards ---

// text and, last, the tags, which can be clicked on wide screens
function subline(entry) {
    const { item } = entry;
    const parts = [together ? displayName(item.user_id) : categoryOf(item).name];
    if (entry.start !== null && entry.end > entry.start) {
        const short = (day) => `${partsOf(day).month + 1}.${partsOf(day).date}`;
        parts.push(`${short(entry.start)} – ${short(entry.end)}`);
    }
    if ((item.start_minute ?? null) !== null) parts.push(`${clock(item.start_minute)}${item.end_minute === null ? "" : `–${clock(item.end_minute)}`}`);
    if (!item.tags.length) return [parts.join(" · ")];
    return [`${parts.join(" · ")} · `, ...item.tags.flatMap((tag, index) => [index ? " " : "", el("span", { "data-tag": tag, text: `#${tag}` })])];
}

// Tapping the body opens the entry; only the circle changes "done".
// open: replaces what a tap does. move: see openComposer. day: the one it is shown
// on, by which it is taken to another.
function card(entry, { sortable = false, open = null, move = null, day = entry.start } = {}) {
    const { item } = entry;
    const mine = item.user_id === myId();
    const checks = item.checklist || [];
    // a repeating item has one state per date, so without a date there is none
    const checkable = mine && (entry.date || !item.repeat_type);
    return el("div", {
        class: "cal-card", style: tint(entry), "data-move": entry.key, "data-sort": sortable ? entry.key : null, "data-swipe": mine ? (hasPanel() ? "right" : "left") : null, // with the day beside it the month is on the left, and taking an entry there goes that way
        "data-carry": mine && (entry.date || !item.repeat_type) ? entry.key : null, "data-grab": day
    }, [
        mine ? el("button", {
            type: "button", class: "cal-card-behind", "data-behind": "", tabindex: "-1", "aria-hidden": "true", title: "삭제", onclick: async () => {
                if (!await deleteEntry(entry)) closeRows();
            }
        }, [icon("trash", 21)]) : null,
        el("div", { class: "cal-card-front" }, [
            el("button", {
                type: "button", class: "cal-card-main", "data-focus": `entry-${entry.key}`,
                onclick: (event) => {
                    const { tag } = event.target.dataset;
                    if (tag && !isPhone()) openTag(tag, item.user_id);
                    else if (open) open();
                    else if (mine) editEntry(entry, { move });
                    else showDetail(entry);
                }
            }, [
                together ? avatar(item.user_id, "tiny") : null,
                el("span", { class: "cal-card-text" }, [
                    el("strong", { text: entry.title }),
                    el("small", {}, [
                        el("span", {}, subline(entry)),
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
                    if (event.currentTarget.closest(".cal-results")) linger(entry.key);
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
        return card(entry, { sortable, day, move: sortable ? move(entry) : null });
    }));
    if (entries.length === 0 && !waiting() && (!isMine() || hasPanel())) list.append(el("p", { class: "empty-line", text: "일정이 없어요" }));
    rowGestures(list, (keys) => saveKeys(day, keys));
    return [
        el("header", { class: "cal-panel-head", "data-drag": "" }, [
            el("div", { "data-scene": `head-${day}`, "data-scene-in": "" }, [el("h2", { text: dayLabel(day, partsOf(day).year !== partsOf(today()).year) }), el("small", { text: relativeLabel(day, today()) })]),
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
    const title = { late: "지난 할 일", someday: "언젠가" }[panel];
    return [
        el("header", { class: "cal-panel-head" }, [
            el("div", {}, [el("h2", { text: title })]),
            el("button", { type: "button", class: "icon-button", "aria-label": "닫기", title: "닫기 (Esc)", "data-focus": "close-list", text: "✕", onclick: closeList })
        ]),
        panel === "late" ? lateList() : somedayList(ownerId),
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

async function patch(patches, message) {
    try {
        const undo = await patchItems(patches);
        toast(message, { action: "실행 취소", run: () => undo().catch(failed) });
    } catch (error) {
        failed(error);
    }
}

// Ticked in a list that only has open entries: it shows the tick before it leaves.
function linger(key) {
    clearTimeout(lingering.get(key));
    lingering.set(key, setTimeout(() => {
        lingering.delete(key);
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

// --- 모아보기 (features/calendar-browse.js) ---

function browseScope() {
    const phone = isPhone();
    return {
        state: browse, id: ownerId, owners: together ? shownOwners() : null, mine: isMine(), now: today(), phone, card, lingering,
        // on wide screens the day panel shows it; phones do what a card always does
        open: phone ? null : (entry) => () => openChip(entry, entry.start),
        gestures: (list) => rowGestures(list, () => {}),
        redraw: draw,
        enter: (x) => phone && enterFrom(x),
        close: closeBrowse
    };
}

function closeBrowse() {
    stage = "month";
    draw();
}

// Everything with this tag, wherever it was pressed.
function openTag(tag, id) {
    const next = newBrowse({ kind: "tag", id: tag });
    closeAllSheets();
    if (!isPhone()) {
        const known = store.owners.has(id);
        ownerId = id;
        together = null;
        stage = "browse";
        browse = next;
        draw();
        if (!known) reload();
        return;
    }
    if (id === myId()) {
        shelfOf = null;
        own.browse = next;
        openPage(13);
        browse = next;
        draw();
    } else if (view === "friends" && ownerId === id && !together) {
        visit.page = "browse";
        browse = next;
        draw();
        enterFrom(28);
    } else if (view === "browse") {
        browse = next;
        draw();
        enterFrom(28);
    } else startVisit(id, null, next);
}

function showDetail(entry) {
    openDetail(entry, (tag) => openTag(tag, entry.item.user_id));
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
    const browsing = view === "browse" || view === "friends" && visit.page === "browse";
    const shelf = browsing ? browseHead(browseScope(), view === "browse" ? "모아보기" : null) : null;
    // an opened tag has the way back in its own head
    const head = view === "todo" ? [viewHead("할 일")] : browsing && browse.at ? [shelf]
        : view === "browse" ? [shelf, shelfPeople()] : view === "friends" ? visitHead() : [];
    const missing = shownOwners().some((id) => !store.owners.has(id));
    const empty = view === "month" && waiting();
    if (!empty && (!together && !(ownerId && canOpen(ownerId)) || loadError && missing)) return [...head, drawClosed(ownerId)];
    if (!browsing && view !== "todo") return [...head, el("div", { class: "cal-frame" }, [
        el("div", { class: "cal-main" }, [drawToolbar(), drawMonth()]),
        hasPanel() ? el("aside", { class: "cal-panel", "aria-label": "일별 할 일" }, drawPanel()) : null
    ])];
    if (missing) return [...head, el("p", { class: "empty-line", text: "불러오는 중…" })];
    return view === "todo" ? drawTodo(head[0]) : [...head, ...browseBody(browseScope())];
}

// Wide screens: 모아보기 where the month was.
function drawStage() {
    if (stage === "month") return [drawToolbar(), drawMonth()];
    slide = 0; // no month to turn
    const missing = waiting() || shownOwners().some((id) => !store.owners.has(id));
    const head = browseHead(browseScope(), together ? "검색" : isMine() ? "모아보기" : `${displayName(ownerId)}님의 모아보기`);
    return [head, ...(missing ? [el("p", { class: "empty-line", text: "불러오는 중…" })] : browseBody(browseScope()))].filter(Boolean);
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
    const wide = WIDE.matches && !isPhone() && (Boolean(myId()) || otherPeople().length > 0); // else there is nothing to choose
    const fill = () => shell.replaceChildren(...(isPhone() ? drawView() : [
        wide ? sideMenu() : drawPeople(),
        open && !failedToLoad ? el("div", { class: "cal-frame" }, [
            el("div", { class: "cal-main" }, drawStage()),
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
    if (view === "browse") {
        if (!browse.at && !browse.query) shelfOf = null; // then from a friend's to mine
        browse = newBrowse();
        ownerId = homeOwner();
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
    if (event.code === "Escape" && (panel !== "day" || stage === "browse")) {
        if (panel !== "day") closeList();
        else if (!browseBack()) closeBrowse();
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
        Slash: () => {
            openList("browse");
            focusSearch();
        },
        ArrowLeft: () => stage === "month" && goMonth(-1),
        ArrowRight: () => stage === "month" && goMonth(1)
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
        shelfOf = null;
        browse = newBrowse();
        own.browse = browse;
        stage = "month";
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
                panel = "day";
                ownerId = myId();
                together = null;
            }
            draw();
        });
        const stopPanel = onPanelChange(() => { // a tablet was turned
            daySheet?.close();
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
            stopPanel();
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
