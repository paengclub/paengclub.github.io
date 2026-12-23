// features/calendar.js — 캘린더, a Planit-style calendar and to-do list. This file
// is the page: people strip, month grid, day panel (a popup on phones)
// and the list sheets behind the ••• menu.
//   lib/calendar-core.js        dates, repeats, order, lane packing (tested)
//   lib/motion.js               what the data-scene/-move/-watch attributes do
//   features/calendar-data.js   loading and saving, who may open what
//   features/calendar-forms.js  composer, date sheet, category/sharing sheets
// Exports renderCalendar, cleanupCalendar.
import { signInWithGoogle } from "/features/auth.js";
import { openUsage } from "/features/install.js";
import { el } from "/lib/dom.js";
import { holidaysOn } from "/lib/holidays.js";
import { remember } from "/lib/motion.js";
import { dayRange, gestureActive, rowGestures, swipePages } from "/lib/gestures.js";
import {
    closeAllSheets, closeButton, confirmSheet, hideToast, isPhone, keepFocus, onPhoneChange, openMenu, openSheet,
    redrawSheets, sheetHead, toast
} from "/lib/sheet.js";
import {
    WEEKDAYS, clock, dayLabel, expand, inkOn, inOrder, makeDay, packWeek, partsOf, plainEntry, relativeLabel,
    shiftMonth, spokenTime, toDateString, toDay, today, weeksOf
} from "/lib/calendar-core.js";
import {
    NO_CATEGORY, calendarOf, canOpen, categoriesOf, categoryOf, createCalendar, displayName, endFollow, itemsOf, loadBase,
    loadOwner, myFollow, myId, onStoreChange, overdueEntries, overridesOf, patchItems, pendingRequests,
    personColor, requestFollow, saveCalendar, saveOrder, setDone, somedayOf, store, useCurrentUser
} from "/features/calendar-data.js";
import {
    avatar, deleteEntry, editEntry, failed, icon, openCategories, openDetail, openFilter, openFollows, openSharing,
    segmented, startNewEntry, visibilityOptions
} from "/features/calendar-forms.js";

const SORT_KEY = "calendar-sort";
const SORTS = { hand: "직접 정렬", category: "카테고리순", undone: "미완료 먼저" };
const REFRESH_AFTER_MS = 5000;

let shell = null;
let ownerId = null; // whose calendar is open
let together = null; // Set of user ids while 함께 보기 is on, else null
let month = null; // { year, month: 0-11 }
let selected = null; // the chosen day; null = today, not highlighted
let focusDay = null; // where the arrow keys are in the grid
let slide = 0; // direction of the month change being drawn
let sortMode = localStorage.getItem(SORT_KEY) in SORTS ? localStorage.getItem(SORT_KEY) : "hand";
let browse = { status: "all", categoryId: undefined, tag: null }; // 모아보기 filters
let daySheet = null;
let loadError = false;
let loadedAt = 0;
let stopListening = null;

function isMine() {
    return !together && Boolean(ownerId) && ownerId === myId();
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
    if (ownerId && (ownerId === myId() || calendarOf(ownerId)?.is_active)) return;
    ownerId = myId() || store.calendars.find((row) => canOpen(row.user_id))?.user_id || null;
}

async function reload() {
    loadedAt = Date.now();
    try {
        if (!await loadBase()) return;
        resolveOwner();
        const loaded = await Promise.all(shownOwners().map(loadOwner));
        if (loaded.includes(false)) return;
        loadError = false;
    } catch (error) {
        console.error("calendar load failed:", error.message);
        // with something already on screen a failed refresh can wait for the next one
        loadError = shownOwners().length === 0 || shownOwners().some((id) => !store.owners.has(id));
    }
    draw();
}

function refreshOnReturn() {
    if (document.visibilityState !== "visible" || !shell?.isConnected) return;
    if (Date.now() - loadedAt > REFRESH_AFTER_MS) reload();
}

// --- moving around ---

function goMonth(by) {
    month = shiftMonth(month, by);
    focusDay = null;
    slide = by;
    draw();
}

function selectDay(day) {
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

function goToday() {
    selected = null;
    focusDay = null;
    month = partsOf(today());
    draw();
}

function openPerson(id) {
    ownerId = id;
    together = null;
    browse = { status: "all", categoryId: undefined, tag: null };
    draw();
    reload();
}

function toggleTogether() {
    together = together ? null : new Set(store.calendars.map((row) => row.user_id).filter(canOpen));
    draw();
    reload();
}

// --- people strip ---

function drawPeople() {
    const me = myId();
    const ids = store.calendars.filter((row) => row.is_active && row.user_id !== me).map((row) => row.user_id);
    const openable = [me, ...ids].filter((id) => id && canOpen(id));
    return el("div", { class: "cal-people", "data-keep": "people" }, [
        ...[me, ...ids].filter(Boolean).map((id) => {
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
                onclick: () => {
                    if (!together) {
                        openPerson(id);
                        return;
                    }
                    if (together.has(id)) together.delete(id);
                    else together.add(id);
                    draw();
                    if (!store.owners.has(id)) reload();
                }
            }, [
                avatar(id),
                el("span", { text: id === me ? "나" : displayName(id) }),
                open ? null : icon("lock", 14)
            ]);
        }),
        openable.length > 1 ? el("button", {
            type: "button", class: `cal-person cal-together${together ? " active" : ""}`, "aria-pressed": String(Boolean(together)),
            "data-focus": "together", "data-watch": "together", text: "함께 보기", onclick: toggleTogether
        }) : null
    ]);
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

function openMore(anchor) {
    const mine = isMine();
    const requests = pendingRequests().length;
    openMenu(anchor, "더보기", [
        { label: "검색", run: openSearch },
        !together && { label: "모아보기", run: openBrowse },
        mine && { label: "지난 할 일", note: overdueEntries(today()).length || "", run: openOverdue },
        !together && { label: "언젠가", note: somedayOf(ownerId).length || "", run: openSomeday },
        mine && { label: "캘린더에 표시할 항목", run: openFilter },
        mine && { label: "카테고리 편집", run: openCategories },
        myId() && { label: "팔로우", note: requests ? `요청 ${requests}` : "", run: () => openFollows(reload) },
        mine && { label: "공개 설정", run: openSharing },
        isPhone() && { label: "사용법", run: openUsage }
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
    return el("div", { class: "cal-toolbar", "data-scene": "toolbar" }, [
        el("button", {
            type: "button", class: "cal-title", "data-focus": "title", "aria-haspopup": "dialog",
            "aria-label": `${month.year}년 ${month.month + 1}월, 월 선택`, onclick: (event) => openMonthPicker(event.currentTarget)
        }, [`${month.year === now.year ? "" : `${month.year}년 `}${month.month + 1}월`, el("span", { "aria-hidden": "true" })]),
        el("div", { class: "cal-step" }, [
            el("button", { type: "button", "aria-label": "이전 달", "data-focus": "prev", text: "‹", onclick: () => goMonth(-1) }),
            el("button", { type: "button", "aria-label": "다음 달", "data-focus": "next", text: "›", onclick: () => goMonth(1) })
        ]),
        away ? el("button", { type: "button", class: "cal-today", "data-move": "today", text: "오늘", onclick: goToday }) : null,
        el("span", { class: "cal-spacer" }),
        followButton(),
        isMine() ? el("button", {
            type: "button", class: "cal-round cal-plus", "aria-label": `${dayLabel(shownDay())}에 할 일 추가`, "data-focus": "plus", text: "+",
            onclick: () => startNewEntry(shownDay(), showSaved)
        }) : null,
        el("button", {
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

function drawWeek(week, entries, shown) {
    const now = today();
    const { bars, depth } = packWeek(entries, week);
    const names = [0, 1, 2, 3, 4, 5, 6].map((column) => holidaysOn(week + column).join(" · "));
    const rows = Math.max(1, ...depth.map((count, column) => count + (names[column] ? 1 : 0)));
    const outside = (day) => partsOf(day).month !== shown.month;

    return el("div", { class: "cal-week", style: `--rows:${rows}` }, [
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
                title: isPhone() ? null : own.map((entry) => entry.title).join("\n") || null,
                "aria-label": [`${dayLabel(day)}`, day === now ? "오늘" : "", names[column], `할 일 ${own.length}개`].filter(Boolean).join(", "),
                "aria-pressed": String(day === selected),
                onclick: () => selectDay(day)
            }, [
                day === selected ? el("i", { class: "cal-day-mark", "data-move": `mark-${day}` }) : null,
                el("span", { text: String(partsOf(day).date) })
            ]);
        }),
        // clicks go through to the day underneath
        ...bars.map(({ entry, from, to, lane }) => {
            const minute = entry.item.start_minute ?? null;
            const muted = [from, to].every((column) => outside(week + column));
            return el("span", {
                class: `cal-chip${muted ? " outside" : ""}`, "aria-hidden": "true", "data-move": `${entry.key}-${week}`,
                style: `grid-column:${from + 1} / ${to + 2};grid-row:${lane + 2};${tint(entry)}`,
                text: `${minute === null ? "" : `${spokenTime(minute)} `}${entry.title}`
            });
        }),
        ...names.map((name, column) => name && el("span", {
            class: `cal-holiday${outside(week + column) ? " outside" : ""}`, "aria-hidden": "true", "data-move": `holiday-${week + column}`,
            style: `grid-column:${column + 1};grid-row:${depth[column] + 2}`, text: name
        }))
    ]);
}

function drawWeeks(shown) {
    const weeks = weeksOf(shown);
    const entries = entriesBetween(weeks[0], weeks[weeks.length - 1] + 6)
        .filter((entry) => !isMine() || categoryOf(entry.item).is_visible !== false);
    return el("div", { class: "cal-weeks" }, weeks.map((week) => drawWeek(week, entries, shown)));
}

function drawMonth() {
    const weeks = weeksOf(month);
    const loading = shownOwners().some((id) => !store.owners.has(id));
    const grid = drawWeeks(month);
    if (slide) grid.classList.add(slide > 0 ? "from-right" : "from-left");
    slide = 0;

    // one stop for the Tab key; arrows move inside
    const stop = [focusDay, selected, today(), makeDay(month.year, month.month, 1)]
        .find((day) => day !== null && day >= weeks[0] && day <= weeks[weeks.length - 1] + 6 && partsOf(day).month === month.month);
    grid.querySelector(`[data-day="${stop}"]`).tabIndex = 0;

    const node = el("div", {
        class: `cal-month${loading ? " loading" : ""}`, "aria-busy": String(loading), "data-keep": `${month.year}-${month.month}`,
        "data-scene": `month-${month.year}-${month.month}-${together ? "all" : ownerId}`, onkeydown: dayKeys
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
    if (isMine()) dayRange(grid, { onPick: (from, to) => startNewEntry(from, showSaved, to), onTap: selectDay });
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
            type: "button", class: "cal-card-behind", "data-behind": "", tabindex: "-1", "aria-hidden": "true", text: "삭제", onclick: () => deleteEntry(entry)
        }) : null,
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
            mine ? el("button", { type: "button", class: "cal-card-delete", "aria-label": `${entry.title} 삭제`, "data-focus": `delete-${entry.key}`, onclick: () => deleteEntry(entry) }, [icon("trash", 18)]) : null,
            checkable ? el("button", {
                type: "button", class: "cal-card-check", role: "checkbox", "aria-checked": String(entry.done), "aria-label": `${entry.title} 완료`,
                "data-focus": `done-${entry.key}`, onclick: () => {
                    if (!entry.done) navigator.vibrate?.(8);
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
        toast("언젠가 목록에 추가했어요", { action: "보기", run: openSomeday });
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
    const entries = entriesBetween(day, day).sort(inOrder);
    if (sortMode === "undone") entries.sort((a, b) => a.done - b.done);
    if (sortMode === "category") {
        const rank = new Map(shownOwners().flatMap(categoriesOf).map((row, index) => [row.id, index]));
        const at = (entry) => rank.get(entry.item.category_id) ?? rank.size;
        entries.sort((a, b) => at(a) - at(b));
    }
    return entries;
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
    const byHand = isMine() && sortMode === "hand";
    const move = (entry) => (step) => {
        const keys = entriesOn(day).filter(movable).map((other) => other.key);
        const from = keys.indexOf(entry.key);
        const to = from + step;
        if (from < 0 || to < 0 || to >= keys.length) return;
        [keys[from], keys[to]] = [keys[to], keys[from]];
        saveKeys(day, keys);
    };
    const list = el("div", { class: "cal-cards", "data-scroll": "", "data-keep": `day-${day}`, "data-scene": `day-${day}`, "data-scene-in": "" }, entries.map((entry) => {
        const sortable = byHand && movable(entry);
        return card(entry, { sortable, move: sortable ? move(entry) : null });
    }));
    if (entries.length === 0 && !isMine()) list.append(el("p", { class: "empty-line", text: "일정이 없어요." }));
    rowGestures(list, (keys) => saveKeys(day, keys));
    return [
        el("header", { class: "cal-panel-head", "data-drag": "" }, [
            el("div", { "data-scene": `head-${day}`, "data-scene-in": "" }, [el("h2", { text: dayLabel(day) }), el("small", { text: relativeLabel(day, today()) })]),
            el("button", {
                type: "button", class: "icon-button", "aria-label": `정렬: ${SORTS[sortMode]}`, title: "정렬", "data-focus": "sort",
                onclick: (event) => openMenu(event.currentTarget, "정렬", Object.entries(SORTS)
                    .filter(([key]) => key !== "undone" || isMine())
                    .map(([key, label]) => ({
                        label, active: key === sortMode, run: () => {
                            sortMode = key;
                            localStorage.setItem(SORT_KEY, key);
                            draw();
                        }
                    })))
            }, [icon("sort")]),
            closer
        ]),
        list,
        isMine() ? addButton(day) : null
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

// --- lists behind the menu ---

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

function openSearch() {
    let query = "";
    openSheet({
        label: "검색",
        className: "sheet-page",
        draw: (body, sheet) => {
            const input = body.querySelector("input") || el("input", {
                type: "search", class: "form-control", placeholder: "할 일 검색", "aria-label": "할 일 검색", enterkeyhint: "search", autocomplete: "off",
                onkeydown: (event) => {
                    if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
                    event.preventDefault();
                    query = input.value.trim().toLowerCase();
                    sheet.redraw();
                }
            });
            const found = query ? shownOwners().flatMap((id) => itemsOf(id).map((item) => {
                // a single date of a repeating item may have been renamed
                const changed = [...(overridesOf(id).get(item.id)?.values() || [])];
                const text = [item.title, item.memo, ...item.tags.map((tag) => `#${tag}`), ...changed.flatMap((row) => [row.title, row.memo])];
                return text.some((part) => part?.toLowerCase().includes(query)) ? plainEntry(item) : null;
            })).filter(Boolean) : [];
            const groups = [...groupByDay(found, listDay)].sort(([a], [b]) => (a === null) - (b === null) || b - a);
            const results = el("div", { class: "cal-results", "data-scroll": "", "data-scene": `search-${query}`, "data-scene-in": "" }, groups.map(([day, entries]) => dayGroup(day, entries.map((entry) => card(entry, {
                open: day === null ? null : () => { sheet.close(); selectDay(day); }
            })))));
            if (query && !found.length) results.append(el("p", { class: "empty-line", text: "검색 결과가 없어요" }));
            rowGestures(results, () => {});
            const focused = document.activeElement === input;
            body.replaceChildren(sheetHead("검색", { right: closeButton(sheet) }), input, results);
            if (focused) input.focus();
        }
    }).body.querySelector("input").focus();
}

function openOverdue() {
    const run = async (patches, message) => {
        try {
            const undo = await patchItems(patches);
            toast(message, { action: "실행 취소", run: () => undo().catch(failed) });
        } catch (error) {
            failed(error);
        }
    };
    openSheet({
        label: "지난 할 일",
        className: "sheet-page",
        draw: (body, sheet) => {
            const now = today();
            const entries = overdueEntries(now);
            const list = el("div", { class: "cal-results", "data-scroll": "", "data-scene": "overdue" }, [
                el("h3", { class: "cal-big", text: entries.length ? `완료하지 않은 할 일이 ${entries.length}개 있습니다` : "지난 할 일을 모두 끝냈어요" }),
                ...[...groupByDay(entries, (entry) => entry.end)].map(([day, group]) => dayGroup(day, group.map((entry) => card(entry)), {
                    late: true,
                    action: el("button", { type: "button", class: "text-action", text: "미루기", "data-focus": `later-${day}`, onclick: () => run(group.map(({ item, start, end }) => ({
                        item, values: { start_date: toDateString(now), end_date: toDateString(now + end - start) }
                    })), "오늘로 옮겼어요") })
                }))
            ]);
            rowGestures(list, () => {});
            body.replaceChildren(sheetHead("지난 할 일", {
                left: closeButton(sheet),
                right: entries.length ? el("button", { type: "button", class: "text-action", text: "모두 완료", onclick: async () => {
                    if (!await confirmSheet(`${entries.length}개를 모두 완료할까요?`, "모두 완료", { danger: false })) return;
                    run(entries.map(({ item }) => ({ item, values: { is_done: true } })), "모두 완료했어요");
                } }) : null
            }), list);
        }
    });
}

function openSomeday() {
    openSheet({
        label: "언젠가",
        className: "sheet-page",
        draw: (body, sheet) => {
            const entries = somedayOf(ownerId).sort((a, b) => a.sort - b.sort || a.item.created_at.localeCompare(b.item.created_at));
            const list = el("div", { class: "cal-results", "data-scroll": "", "data-scene": "someday" }, entries.length
                ? entries.map((entry) => card(entry, { sortable: isMine() }))
                : [el("p", { class: "empty-line", text: "날짜 없이 적어 둔 할 일이 여기에 모여요." })]);
            rowGestures(list, (keys) => {
                saveOrder(keys.map((key) => entries.find((entry) => entry.key === key))).catch(failed);
            });
            body.replaceChildren(...[sheetHead("언젠가", { right: closeButton(sheet) }), list, isMine() ? addButton(null) : null].filter(Boolean));
        }
    });
}

// 모아보기: everything with one category or #tag, with counts.
function openBrowse() {
    openSheet({
        label: "모아보기",
        className: "sheet-page",
        draw: (body, sheet) => {
            const mine = isMine();
            const all = itemsOf(ownerId);
            const byStatus = all.filter((item) => browse.status === "all" || (!item.repeat_type && item.is_done === (browse.status === "done")));
            const inCategory = (item, id) => id === undefined || (item.category_id ?? null) === id;
            const hasTag = (item, tag) => tag === null || item.tags.includes(tag);
            const pick = (values) => { browse = { ...browse, ...values }; sheet.redraw(); };
            const tags = new Map();
            for (const item of all) for (const tag of item.tags) if (!tags.has(tag)) tags.set(tag, 0);
            for (const item of byStatus) if (inCategory(item, browse.categoryId)) for (const tag of item.tags) tags.set(tag, tags.get(tag) + 1);
            const chip = (label, count, active, values, color = null) => el("button", {
                type: "button", class: `cal-tag${active ? " active" : ""}`, "aria-pressed": String(active), "data-focus": `pick-${label}`, "data-watch": `pick-${label}`, onclick: () => pick(values)
            }, [color ? el("span", { class: "cal-dot", style: `--cat:${color}` }) : null, label, el("b", { text: String(count) })]);
            const owned = [...categoriesOf(ownerId), ...(all.some((item) => !item.category_id) ? [NO_CATEGORY] : [])];
            const entries = byStatus.filter((item) => inCategory(item, browse.categoryId) && hasTag(item, browse.tag)).map(plainEntry);
            const groups = [...groupByDay(entries, listDay)].sort(([a], [b]) => (a === null) - (b === null) || b - a);
            const list = el("div", { class: "cal-results", "data-scroll": "", "data-scene": "browse" }, [
                el("div", { class: "cal-tags" }, owned.map((row) => chip(row.name, byStatus.filter((item) => inCategory(item, row.id) && hasTag(item, browse.tag)).length,
                    browse.categoryId === row.id, { categoryId: browse.categoryId === row.id ? undefined : row.id }, row.color))),
                tags.size ? el("div", { class: "cal-tags" }, [...tags].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tag, count]) => chip(`#${tag}`, count,
                    browse.tag === tag, { tag: browse.tag === tag ? null : tag }))) : el("p", { class: "muted-text", text: "할 일에 #태그를 달면 여기서 모아 볼 수 있어요." }),
                el("p", { class: "cal-count", text: `${entries.length}개` }),
                ...groups.map(([day, group]) => dayGroup(day, group.map((entry) => card(entry))))
            ]);
            rowGestures(list, () => {});
            body.replaceChildren(...[
                sheetHead("모아보기", { right: closeButton(sheet) }),
                mine ? segmented([["all", "전체"], ["open", "미완료"], ["done", "완료"]], browse.status, (status) => pick({ status }), "완료 상태") : null,
                list
            ].filter(Boolean));
        }
    });
}

// --- when there is no calendar to show ---

function notice(title, text, children = []) {
    return el("div", { class: "cal-notice" }, [el("h2", { text: title }), text ? el("p", { text }) : null, ...children]);
}

function drawClosed() {
    const me = myId();
    if (loadError) {
        return notice("캘린더를 불러오지 못했어요", "잠시 후 다시 시도해 주세요.", [
            el("button", { type: "button", class: "primary-button", text: "다시 시도", onclick: () => { loadError = false; draw(); reload(); } })
        ]);
    }
    if (store.people.length === 0) return el("div", { class: "cal-notice", "aria-busy": "true" }, [el("p", { text: "불러오는 중…" })]);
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
    const kept = new Map([...shell.querySelectorAll("[data-keep]")].map((node) => [node.dataset.keep, [node.scrollTop, node.scrollLeft]]));
    const open = together !== null || (ownerId !== null && canOpen(ownerId));
    const failedToLoad = loadError && shownOwners().some((id) => !store.owners.has(id));
    keepFocus(() => {
        shell.replaceChildren(...[
            drawPeople(),
            open && !failedToLoad ? el("div", { class: "cal-frame" }, [
                el("div", { class: "cal-main" }, [drawToolbar(), drawMonth()]),
                isPhone() ? null : el("aside", { class: "cal-panel", "aria-label": "일별 할 일" }, drawPanel())
            ]) : drawClosed()
        ]);
    });
    for (const node of shell.querySelectorAll("[data-keep]")) {
        const at = kept.get(node.dataset.keep);
        if (at) [node.scrollTop, node.scrollLeft] = at;
    }
    fitHeight();
    play();
    writeUrl();
    redrawSheets();
}

// The calendar fills what the navigation leaves of the window.
function fitHeight() {
    if (shell?.isConnected) shell.style.setProperty("--cal-top", `${Math.round(shell.offsetTop)}px`);
}

export function cleanupCalendar() {
    if (!stopListening) return;
    stopListening();
    stopListening = null;
    closeAllSheets();
    hideToast();
    writeUrl(false);
    shell = null;
}

export function renderCalendar() {
    if (useCurrentUser()) { // signed in or out: nothing of the old session may stay
        closeAllSheets();
        ownerId = null;
        together = null;
        loadError = false;
        browse = { status: "all", categoryId: undefined, tag: null };
    }
    if (!month) {
        month = partsOf(today());
        readUrl();
    }
    shell = el("div", { class: "page-shell cal-shell" });
    document.getElementById("screen").replaceChildren(shell);

    if (!stopListening) {
        onStoreChange(draw);
        const stopPhone = onPhoneChange(() => {
            daySheet?.close();
            draw();
        });
        document.addEventListener("visibilitychange", refreshOnReturn);
        window.addEventListener("focus", refreshOnReturn);
        window.addEventListener("resize", fitHeight);
        stopListening = () => {
            onStoreChange(() => {});
            stopPhone();
            document.removeEventListener("visibilitychange", refreshOnReturn);
            window.removeEventListener("focus", refreshOnReturn);
            window.removeEventListener("resize", fitHeight);
        };
    }
    resolveOwner();
    draw();
    reload();
}
