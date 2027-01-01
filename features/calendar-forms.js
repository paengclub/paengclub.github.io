// features/calendar-forms.js — everything in 캘린더 you type into: the composer,
// the date sheet, and the category, visibility and follow sheets. Data goes
// through features/calendar-data.js; the page itself is features/calendar.js.
import { el, svg } from "/lib/dom.js";
import { choose, closeButton, confirmSheet, openSheet, segmented, sheetHead, toast } from "/lib/sheet.js";
import { rowGestures } from "/lib/gestures.js";
import { EASE, calm, remember } from "/lib/motion.js";
import {
    WEEKDAYS, clock, dayLabel, leadingTime, minuteOf, parseTags, partsOf, repeatLabel, shiftMonth, spokenTime,
    splitTags, toDateString, toDay, today, weeksOf
} from "/lib/calendar-core.js";
import {
    NO_CATEGORY, PALETTE, SAVE_ERROR, addItems, acceptFollow, calendarOf, categoriesOf, categoryOf, displayName, endFollow,
    itemsOf, myId, newItems, orderCategories, overridesOf, pendingRequests, person, removeCategory, removeItem, saveCalendar, saveCategory,
    saveItem, saveOccurrence, saveTags, store, tagRow
} from "/features/calendar-data.js";

export const VISIBILITY = {
    public: { label: "전체 공개", hint: "로그인하지 않은 사람도 볼 수 있어요" },
    members: { label: "로그인 사용자 공개", hint: "구글 계정으로 로그인한 누구나 볼 수 있어요" },
    followers: { label: "팔로워 공개", hint: "내가 팔로우를 수락한 사람만 볼 수 있어요" },
    private: { label: "비공개", hint: "나만 볼 수 있어요" }
};

// --- small pieces shared with the page ---

const ICONS = {
    calendar: ["M4 6.5h16v13H4z", "M4 10.5h16M8.5 4v4M15.5 4v4"],
    memo: ["M7 4.5h10v15H7z", "M10 9h4M10 12.5h4M10 16h2"],
    checklist: ["M4 7l1.5 1.5L8 6M4 16l1.5 1.5L8 15", "M11 7.5h9M11 16.5h9"],
    tag: ["M9.5 4L7.5 20M16.5 4l-2 16M4.5 9h16M3.5 15h16"],
    repeat: ["M4 11V9.5A3.5 3.5 0 0 1 7.5 6H19M16 3l3 3-3 3", "M20 13v1.5a3.5 3.5 0 0 1-3.5 3.5H5M8 21l-3-3 3-3"],
    trash: ["M5 7h14M9.5 7V4.5h5V7M7 7l1 12.5h8L17 7"],
    send: ["M12 19V5M5.5 11.5L12 5l6.5 6.5"],
    search: ["M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5L20 20"],
    more: ["M5.5 12h.01M12 12h.01M18.5 12h.01"],
    next: ["M9.5 5.5L16 12l-6.5 6.5"],
    back: ["M14.5 5.5L8 12l6.5 6.5"],
    info: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 11v5M12 8h.01"],
    late: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 7.5V12l3 2"],
    someday: ["M4.5 13.5h4l1.5 3h4l1.5-3h4", "M4.5 13.5L7 5h10l2.5 8.5V19h-15z"],
    people: ["M9 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z", "M3 19.5c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5", "M15.5 4.9a3.5 3.5 0 0 1 0 6.4M17.5 14.4c2.1.8 3.5 2.6 3.5 5.1"],
    eye: ["M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z", "M12 14.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6z"],
    bell: ["M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5H5z", "M10 20.5h4"],
    check: ["M5 12.5l4.5 4.5L19 7.5"],
    move: ["M4.5 12h14M13 6.5l5.5 5.5-5.5 5.5"],
    copy: ["M9 9h10.5v10.5H9z", "M15 9V4.5H4.5V15H9"],
    pointer: ["M6 4l12.5 7.2-5.4 1.6-2.6 5z", "M13.4 13.6L18 18.2"],
    lock: ["M6 11h12v9H6z", "M8.5 11V8a3.5 3.5 0 0 1 7 0v3"],
    grip: ["M5 9h14M5 15h14"],
    dateOff: ["M4 6.5h16v13H4z", "M9.5 11l5 5M14.5 11l-5 5M8.5 4v4M15.5 4v4"]
};

export function icon(name, size = 20) {
    return svg("svg", {
        class: `icon icon-${name}`, viewBox: "0 0 24 24", width: size, height: size, fill: "none", stroke: "currentColor",
        "stroke-width": name === "more" ? 3 : 1.8, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true"
    }, ICONS[name].map((d) => svg("path", { d })));
}

export function avatar(id, size = "") {
    const url = person(id)?.avatar_url;
    return url
        ? el("img", { class: `cal-avatar ${size}`, referrerpolicy: "no-referrer", src: url, alt: "" })
        : el("span", { class: `cal-avatar ${size}`, "aria-hidden": "true", text: [...displayName(id).trim()][0]?.toUpperCase() || "?" });
}

export function failed(error) {
    console.error(error);
    if (unsaved.size) offerAgain(); // don't cover that up
    else toast(SAVE_ERROR, { danger: true });
}

// What was typed is on screen already. If it can't be saved it disappears, but
// stays within reach: until they are used, all such saves are offered again.
const unsaved = new Set();

export function keep(save) {
    const user = myId();
    const again = () => user === myId() && keep(save);
    save().catch((error) => {
        console.error(error);
        unsaved.add(again);
        offerAgain();
    });
}

function offerAgain() {
    toast(unsaved.size > 1 ? `${unsaved.size}건을 저장하지 못했어요` : "저장하지 못했어요", {
        danger: true, stay: true, action: "다시 시도", run: () => {
            const all = [...unsaved];
            unsaved.clear();
            all.forEach((again) => again());
        }
    });
}

function section(title, children, note = "") {
    return el("section", { class: "cal-section" }, [el("h3", { "data-move": `title-${title.replace(/ \d+$/, "")}`, text: title }), note ? el("p", { class: "muted-text", text: note }) : null, ...children]);
}

// An IME (한글 입력기) also uses Enter, to finish the syllable being typed.
function onEnter(run) {
    return (event) => {
        if (event.key !== "Enter") return;
        if (event.isComposing || event.keyCode === 229) return;
        event.preventDefault();
        run(event);
    };
}

// --- composer ---

export function whenLabel(item) {
    if (!item.start_date) return "언젠가";
    const from = toDay(item.start_date);
    const to = toDay(item.end_date);
    const start = item.start_minute === null ? "" : ` ${clock(item.start_minute)}`;
    const end = item.end_minute === null ? "" : clock(item.end_minute);
    if (item.repeat_type) return `${repeatLabel(item)}${start}${end ? `–${end}` : ""}`;
    if (from === to) return `${dayLabel(from, true)}${start}${end ? `–${end}` : ""}`;
    return `${dayLabel(from, true)}${start} – ${dayLabel(to, true)}${end ? ` ${end}` : ""}`;
}

let lastCategoryId = null; // a new entry starts from the category used last

// day: where the new entry goes (null = 언젠가). The category is asked first.
export function startNewEntry(day, onSaved, end = day) {
    openComposer({ day, end, categoryId: usualCategory(), onSaved, askCategory: categoriesOf(myId()).length > 0 });
}

// the one used last, or the first; null when there are none
function usualCategory() {
    const own = categoriesOf(myId());
    return (own.find((row) => row.id === lastCategoryId) || own[0])?.id ?? null;
}

function categoryPicker(current, onPick, { allowNone = false, note = "" } = {}) {
    const own = categoriesOf(myId());
    return [
        sheetHead("카테고리 선택", { sub: note ? el("small", { text: note }) : null, right: el("button", { class: "text-action", type: "button", text: "편집", onclick: openCategories }) }),
        el("div", { class: "cal-pick-grid", style: `--cols:${Math.min(Math.max(own.length + (allowNone ? 1 : 0), 1), 4)}` }, [...own, ...(allowNone || own.length === 0 ? [NO_CATEGORY] : [])].map((row) => el("button", {
            type: "button",
            class: row.id === current ? "active" : "",
            style: `--cat:${row.color}`,
            "aria-pressed": String(row.id === current),
            onclick: () => onPick(row.id)
        }, [el("span", { class: "cal-dot" }), el("span", { text: row.name })])))
    ];
}

function pickCategory(current, onPick) {
    openSheet({
        label: "카테고리 선택",
        className: "sheet-pick",
        draw: (body, sheet) => body.replaceChildren(...categoryPicker(current, (id) => {
            sheet.close();
            onPick(id);
        }, { allowNone: true }))
    });
}

// A draft is what the composer edits. `when` is one of none / single / range /
// repeat / multi (the date sheet's tabs).
function draftFrom(item, day, lastDay = day) {
    if (!item) {
        return {
            title: "", memo: "", checklist: [], tags: [],
            when: day === null ? "none" : lastDay > day ? "range" : "single", start: day, end: lastDay, dates: [],
            repeat: "weekly", weekdays: [], until: null, startMinute: null, endMinute: null
        };
    }
    const start = item.start_date ? toDay(item.start_date) : null;
    const end = item.end_date ? toDay(item.end_date) : null;
    return {
        title: item.title,
        memo: item.memo,
        checklist: item.checklist.map((row) => ({ ...row })),
        tags: [...item.tags],
        when: start === null ? "none" : item.repeat_type ? "repeat" : end > start ? "range" : "single",
        start, end, dates: [],
        repeat: item.repeat_type || "weekly",
        weekdays: item.repeat_weekdays || [],
        until: item.repeat_until ? toDay(item.repeat_until) : null,
        startMinute: item.start_minute,
        endMinute: item.end_minute
    };
}

function dateButtonLabel(draft) {
    const short = (day) => {
        const { month, date, weekday } = partsOf(day);
        return `${month + 1}. ${date}. (${WEEKDAYS[weekday]})`;
    };
    if (draft.when === "none") return "날짜 없음";
    if (draft.when === "multi") return `${draft.dates.length}일 선택`;
    if (draft.when === "range") return `${short(draft.start)} – ${short(draft.end)}`;
    if (draft.when === "repeat") {
        return repeatLabel({ repeat_type: draft.repeat, repeat_weekdays: draft.weekdays, start_date: toDateString(draft.start) });
    }
    return short(draft.start);
}

function valuesFrom(draft, categoryId, title, tags, time) {
    const dated = draft.when !== "none";
    const single = draft.when !== "range";
    const common = {
        title,
        tags,
        memo: draft.memo.trim(),
        checklist: draft.checklist.map((row) => ({ ...row, text: row.text.trim() })).filter((row) => row.text),
        category_id: categoryId,
        start_minute: dated ? time?.start ?? draft.startMinute : null,
        end_minute: dated ? (time ? time.end : draft.endMinute) : null,
        repeat_type: draft.when === "repeat" ? draft.repeat : null,
        repeat_weekdays: draft.when === "repeat" && draft.repeat === "weekly" ? draft.weekdays : null,
        repeat_until: draft.when === "repeat" && draft.until !== null ? toDateString(draft.until) : null
    };
    if (draft.when === "multi") {
        return draft.dates.map((day) => ({ ...common, start_date: toDateString(day), end_date: toDateString(day) }));
    }
    return [{
        ...common,
        start_date: dated ? toDateString(draft.start) : null,
        end_date: dated ? toDateString(single ? draft.start : draft.end) : null
    }];
}

// entry: what is being edited, or null for something new.
// only: true = change just this date of a repeating entry (title and memo).
// move(step): given when the entry can be reordered; puts it one place up/down.
// askCategory: the sheet starts with the categories and turns into the form.
export function openComposer({ day = null, end = day, askCategory = false, onSaved = null, ...options }) {
    let sheet = null;
    let shown = false; // the form is there
    const form = entryForm({ ...options, day, end }, {
        smooth: (change) => (sheet ? sheet.smooth(change) : change()),
        color: (color) => sheet?.dialog.style.setProperty("--cat", color),
        close: () => sheet.close(),
        done: (saved) => {
            sheet.close();
            if (saved) onSaved?.(saved);
        }
    });
    const showForm = () => {
        shown = true;
        sheet.dialog.classList.remove("picking");
        sheet.body.replaceChildren(...form.nodes);
        form.start();
    };
    sheet = openSheet({
        label: options.entry ? "할 일 수정" : "할 일 추가",
        className: `sheet-compose${askCategory ? " picking" : ""}`,
        guard: async () => !shown || form.clean() || confirmSheet("작성 중인 내용을 버릴까요?", "버리기"),
        draw: (body) => {
            // once the form is there it stays: typed text must survive redraws
            if (!askCategory || shown) return;
            body.replaceChildren(...categoryPicker(options.categoryId, (id) => {
                form.setCategory(id);
                sheet.smooth(showForm);
            }, { note: end > day ? `${dayLabel(day)} – ${dayLabel(end)}` : "" }));
        }
    });
    if (!askCategory) showForm();
}

// Wide screens: the same form, always there under the day's list. node outlives
// redraws; set(day) follows the chosen day, range(from, to) is for a dragged one.
export function panelComposer(onSaved) {
    const node = el("div", { class: "cal-add-form" });
    let form = null;
    let chosen; // the day it follows
    let growing = null;

    const smooth = (change) => {
        const before = node.offsetHeight;
        const play = remember(node);
        growing?.cancel();
        change();
        const after = node.offsetHeight;
        play();
        if (!calm() && before && Math.abs(after - before) > 1) {
            growing = node.animate([{ height: `${before}px` }, { height: `${after}px` }], { duration: 200, easing: EASE });
        }
    };
    const put = (next) => {
        form = next;
        node.replaceChildren(...form.nodes);
        form.start(false);
    };
    const fresh = (day, end = day) => entryForm({ day, end, categoryId: usualCategory(), inline: true }, {
        smooth,
        color: (color) => node.style.setProperty("--cat", color),
        done: (saved) => {
            smooth(() => put(fresh(chosen)));
            form.focus();
            onSaved(saved);
        }
    });

    return {
        node,
        focus: () => form.focus(),
        set(day) {
            if (form && day === chosen) {
                form.redraw(); // categories may have changed
                return;
            }
            // text that is already there moves along to the other day
            const moved = form && !form.clean() && form.moveFrom(chosen, day);
            chosen = day;
            if (!moved && (!form || form.clean())) put(fresh(day));
        },
        range(from, to) {
            if (form.clean() || !form.moveFrom(chosen, from, to)) put(fresh(from, to));
            form.focus();
        }
    };
}

// The form itself. host: smooth(change) animates a change of its size, color(color)
// tints it, done(shown) once the entry is on screen (it is saved after that); optional
// close().
// inline: all categories are laid out instead of being behind a button.
function entryForm({ entry = null, only = false, day = null, end = day, categoryId = null, move = null, inline = false }, host) {
    const item = entry?.item || null;
    let category = item ? item.category_id : categoryId;
    const draft = draftFrom(item, day, end);
    if (only) {
        draft.title = entry.title;
        draft.memo = entry.memo;
    }
    let readTime = true; // off once the found time has been dismissed
    let sent = false;
    const open = { memo: Boolean(draft.memo), checklist: draft.checklist.length > 0, tags: draft.tags.length > 0 };

    const title = el("input", {
        class: "cal-compose-title", maxlength: "200", placeholder: "할 일을 입력하세요", "aria-label": "제목",
        autocomplete: "off", enterkeyhint: "done", value: draft.title, "data-focus": inline ? "compose" : null
    });
    const memo = el("textarea", { class: "cal-compose-memo", maxlength: "500", rows: "2", placeholder: "메모를 입력하세요", "aria-label": "메모" });
    memo.value = draft.memo;
    const checks = el("div", { class: "cal-compose-checks", "data-scene": "checks" });
    const tags = el("input", {
        class: "cal-compose-tags", placeholder: "#여행 #가족", "aria-label": "태그", autocomplete: "off", enterkeyhint: "done",
        value: draft.tags.map((tag) => `#${tag}`).join(" ")
    });
    const suggestions = el("div", { class: "cal-tags" });
    const found = el("div", { class: "cal-compose-found", "data-scene": "found" });
    const chips = el("div", { class: "cal-compose-chips" });
    const tools = el("div", { class: "cal-compose-tools" });
    const send = el("button", { class: "cal-send", type: "button", "aria-label": item ? "저장" : "추가", onclick: () => save() }, [icon("send", 22)]);
    const tagArea = el("div", { class: "cal-compose-tag-area" }, [tags, suggestions]);

    // what the title says once its time and #tags are taken out
    const read = () => {
        const parts = only ? { title: title.value.trim(), tags: [] } : splitTags(title.value);
        const time = !only && readTime && draft.when !== "none" ? leadingTime(parts.title) : null;
        // "17시" alone stays a title
        return time && time.rest ? { title: time.rest, tags: parts.tags, time } : { ...parts, time: null };
    };
    const allTags = () => parseTags([...parseTags(tags.value), ...read().tags].join(" "));
    const snapshot = () => JSON.stringify([draft, title.value, memo.value, tags.value, category]);

    const { smooth } = host;
    const drawChecks = () => smooth(() => checks.replaceChildren(...draft.checklist.map((row, index) => el("div", { class: "cal-compose-check", "data-move": row.id }, [
        el("button", {
            type: "button", class: `cal-check small${row.done ? " on" : ""}`, "data-watch": `done-${row.id}`, "data-state": row.done ? "on" : "off", role: "checkbox", "aria-checked": String(row.done), "aria-label": `${row.text || "항목"} 완료`,
            onclick: () => { row.done = !row.done; drawChecks(); }
        }, [icon("check", 12)]),
        el("input", {
            maxlength: "100", placeholder: "체크리스트 항목", "aria-label": "체크리스트 항목", enterkeyhint: "next", value: row.text,
            oninput: (event) => { row.text = event.target.value; },
            onkeydown: (event) => {
                onEnter(() => addCheck(index + 1))(event);
                if (event.key === "Backspace" && !row.text && !event.isComposing) {
                    event.preventDefault();
                    draft.checklist.splice(index, 1);
                    drawChecks();
                    (checks.querySelectorAll("input")[Math.max(index - 1, 0)] || title).focus();
                }
            }
        }),
        el("button", { type: "button", class: "icon-button small", "aria-label": "항목 지우기", text: "✕", onclick: () => { draft.checklist.splice(index, 1); drawChecks(); } })
    ]))));
    const addCheck = (index) => {
        if (draft.checklist.length >= 30) return;
        draft.checklist.splice(index, 0, { id: crypto.randomUUID(), text: "", done: false });
        drawChecks();
        checks.querySelectorAll("input")[index]?.focus();
    };

    const drawFound = () => {
        const { title: rest, time } = read();
        send.disabled = !rest;
        smooth(() => found.replaceChildren(...(time ? [el("button", {
            type: "button", "data-move": "time", "aria-label": "인식한 시간 취소",
            onclick: () => { readTime = false; drawFound(); title.focus(); }
        }, [`${spokenTime(time.start)}${time.end === null ? "" : ` – ${spokenTime(time.end)}`}`, el("span", { text: "✕", "aria-hidden": "true" })])] : [])));
    };

    const tool = (name, label, active, onclick) => el("button", {
        type: "button", class: `icon-button${active ? " active" : ""}`, "aria-label": label, title: label, "aria-pressed": String(active), "data-watch": `tool-${name}`, onclick
    }, [icon(name)]);
    const toggle = (key, focus) => () => {
        open[key] = !open[key];
        smooth(drawParts);
        if (open[key]) focus();
    };
    const drawParts = () => {
        // a new entry can't go into a category that was deleted meanwhile
        if (!item && store.categories.find((other) => other.id === category)?.is_deleted) category = usualCategory();
        const row = store.categories.find((other) => other.id === category) || NO_CATEGORY;
        host.color(row.color);
        memo.hidden = !open.memo;
        checks.hidden = !open.checklist;
        tagArea.hidden = !open.tags;
        chips.replaceChildren(...[
            only ? null : el("button", {
                type: "button", class: "cal-compose-when", "data-watch": "when", onclick: () => openDateSheet(draft, {
                    color: row.color, allowMulti: !item, onApply: () => { smooth(drawParts); drawFound(); }
                })
            }, [icon("calendar", 17), el("span", {}, [dateButtonLabel(draft), draft.when !== "none" && draft.startMinute !== null ? ` ${clock(draft.startMinute)}` : ""])]),
            inline ? el("div", { class: "cal-compose-options" }, categoriesOf(myId()).map((other) => el("button", {
                type: "button", class: `cal-compose-option${other.id === category ? " active" : ""}`, style: `--cat:${other.color}`, "aria-pressed": String(other.id === category),
                "data-watch": `option-${other.id}`, onclick: () => {
                    category = other.id;
                    drawParts();
                    title.focus();
                }
            }, [el("span", { class: "cal-dot" }), el("span", { text: other.name })]))) : null,
            only || inline ? null : el("button", {
                type: "button", class: "cal-compose-category", "data-watch": "category", onclick: () => pickCategory(category, (id) => { category = id; smooth(drawParts); })
            }, [el("span", { class: "cal-dot" }), el("span", { text: row.name })])
        ].filter(Boolean));
        tools.replaceChildren(...[
            tool("memo", "메모", open.memo, toggle("memo", () => memo.focus())),
            only ? null : tool("checklist", "체크리스트", open.checklist, toggle("checklist", () => {
                if (draft.checklist.length === 0) addCheck(0);
            })),
            only ? null : tool("tag", "태그", open.tags, toggle("tags", () => tags.focus()))
        ].filter(Boolean));
        if (open.tags) {
            const known = new Map();
            for (const other of itemsOf(myId())) for (const tag of other.tags) known.set(tag, (known.get(tag) || 0) + 1);
            const chosen = parseTags(tags.value);
            suggestions.replaceChildren(...[...known].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([tag]) => el("button", {
                type: "button", class: `cal-tag${chosen.includes(tag) ? " active" : ""}`, "aria-pressed": String(chosen.includes(tag)), "data-watch": `tag-${tag}`, text: `#${tag}`,
                onclick: () => {
                    const now = parseTags(tags.value);
                    tags.value = (now.includes(tag) ? now.filter((other) => other !== tag) : [...now, tag]).map((value) => `#${value}`).join(" ");
                    smooth(drawParts);
                }
            })));
        }
    };

    const save = () => {
        const { title: text, time } = read();
        if (!text || sent) return;
        if (time && time.end !== null && draft.when === "range") time.end = null; // an end time belongs to the last day
        draft.memo = memo.value;
        sent = true;
        if (!only) lastCategoryId = category; // the next one starts with it
        if (only) {
            // null = follow the item, so later edits to it still reach this date
            const values = {
                title: text === item.title ? null : text,
                memo: memo.value.trim() === item.memo ? null : memo.value.trim()
            };
            keep(() => saveOccurrence(entry, values));
            host.done(null);
            return;
        }
        const list = valuesFrom(draft, category, text, allTags(), time);
        if (item) {
            keep(() => saveItem(item.id, list[0]));
            host.done({ ...item, ...list[0] });
        } else {
            const items = newItems(list);
            keep(() => addItems(items));
            host.done(items[0]);
        }
    };

    title.addEventListener("input", drawFound);
    tags.addEventListener("input", () => smooth(drawParts));
    title.addEventListener("keydown", onEnter(save));
    tags.addEventListener("keydown", onEnter(save));

    let first = ""; // what the form held when it appeared
    const nodes = [
        only ? el("p", { class: "cal-compose-note", text: `${dayLabel(entry.start)} 일정만 바꿔요` }) : chips,
        title, found, memo, checks, tagArea,
        el("div", { class: "cal-compose-bar" }, [tools, send]),
        item ? el("div", { class: "cal-compose-foot" }, [
            move ? el("button", { type: "button", class: "text-action", text: "위로", onclick: () => move(-1) }) : null,
            move ? el("button", { type: "button", class: "text-action", text: "아래로", onclick: () => move(1) }) : null,
            el("button", { type: "button", class: "text-action danger", text: "삭제", onclick: async () => {
                if (await deleteEntry(entry)) host.close();
            } })
        ]) : null
    ].filter(Boolean);
    drawChecks();
    drawFound();
    return {
        nodes,
        // once the nodes are on the page
        start(focus = true) {
            drawParts();
            first = snapshot();
            if (focus) this.focus();
        },
        focus() {
            title.focus({ preventScroll: true });
            title.setSelectionRange(title.value.length, title.value.length);
        },
        redraw: drawParts,
        clean: () => sent || snapshot() === first,
        setCategory(id) { category = id; },
        // Moves an entry that is still on day `from`; false when other dates were chosen.
        moveFrom(from, to, last = to) {
            if (draft.start !== from || !["none", "single"].includes(draft.when)) return false;
            Object.assign(draft, { start: to, end: last, when: to === null ? "none" : last > to ? "range" : "single" });
            smooth(drawParts);
            drawFound();
            return true;
        }
    };
}

// --- deleting and editing repeating entries ---

export async function editEntry(entry, options = {}) {
    if (!entry.date) {
        openComposer({ entry, ...options });
        return;
    }
    const scope = await choose({
        title: "반복 일정 수정",
        text: "이 일정만 고르면 제목과 메모를 바꿀 수 있어요.",
        choices: [{ label: "이 일정만", value: "one" }, { label: "전체", value: "all" }]
    });
    if (scope) openComposer({ entry, only: scope === "one", ...options });
}

// Resolves to true when something was deleted.
export async function deleteEntry(entry) {
    const { item } = entry;
    let scope = "all";
    if (entry.date) {
        scope = await choose({
            title: "반복 일정 삭제",
            choices: [
                { label: "이 일정만 삭제", value: "one", danger: true },
                { label: "이후 일정 모두 삭제", value: "following", danger: true },
                { label: "전체 반복 일정 삭제", value: "all", danger: true }
            ]
        });
        if (!scope) return false;
        // nothing before the first date, so "from here on" is everything
        if (scope === "following" && entry.start <= toDay(item.start_date)) scope = "all";
    } else if (!await confirmSheet("정말 삭제하시겠습니까?", "삭제", { text: item.title })) return false;

    try {
        let undo;
        if (scope === "one") {
            const before = overridesOf(myId()).get(item.id)?.get(entry.date);
            await saveOccurrence(entry, { is_deleted: true });
            undo = () => saveOccurrence(entry, { is_deleted: before?.is_deleted || false });
        } else if (scope === "following") {
            await saveItem(item.id, { repeat_until: toDateString(entry.start - 1) });
            undo = () => saveItem(item.id, { repeat_until: item.repeat_until });
        } else undo = await removeItem(item);
        toast("삭제했어요", { action: "실행 취소", run: () => undo().catch(failed) });
        return true;
    } catch (error) {
        failed(error);
        return false;
    }
}

// --- date sheet ---

// A small month to pick days from. stateOf(day) returns extra class names.
let miniSlide = 0; // direction of the month change being drawn

function miniMonth(month, stateOf, onPick, onMonth) {
    const now = today();
    const slide = miniSlide > 0 ? " from-right" : miniSlide < 0 ? " from-left" : "";
    miniSlide = 0;
    const turn = (step) => {
        miniSlide = step;
        onMonth(shiftMonth(month, step));
    };
    return el("div", { class: "cal-mini" }, [
        el("div", { class: "cal-mini-head" }, [
            el("strong", { text: `${month.year}년 ${month.month + 1}월` }),
            el("div", {}, [
                el("button", { type: "button", class: "icon-button", "aria-label": "이전 달", "data-focus": "mini-prev", text: "‹", onclick: () => turn(-1) }),
                el("button", { type: "button", class: "icon-button", "aria-label": "다음 달", "data-focus": "mini-next", text: "›", onclick: () => turn(1) })
            ])
        ]),
        el("div", { class: `cal-mini-grid${slide}` }, [
            ...WEEKDAYS.map((label) => el("span", { class: "cal-mini-weekday", text: label, "aria-hidden": "true" })),
            ...weeksOf(month).flatMap((week) => [0, 1, 2, 3, 4, 5, 6].map((offset) => {
                const day = week + offset;
                const at = partsOf(day);
                const state = stateOf(day);
                return el("button", {
                    type: "button",
                    class: `cal-mini-day ${state}${at.month !== month.month ? " outside" : ""}${day === now ? " now" : ""}`,
                    "aria-label": dayLabel(day), "aria-pressed": String(state.includes("on")), "data-focus": `mini-${day}`,
                    "data-watch": `mini-${day}`, "data-state": state,
                    onclick: () => onPick(day)
                }, [el("span", { "data-watch": `mini-dot-${day}`, text: String(at.date) })]);
            }))
        ])
    ]);
}

// Works on a copy; ✓ writes it back into the composer's draft.
function openDateSheet(draft, { color, allowMulti, onApply }) {
    const base = draft.start ?? today();
    const next = {
        ...draft,
        when: draft.when === "none" ? "single" : draft.when,
        start: base,
        end: draft.end ?? base,
        dates: draft.dates.length ? [...draft.dates] : [base],
        weekdays: draft.weekdays.length ? [...draft.weekdays] : [partsOf(base).weekday]
    };
    let rangeOpen = false; // the start has been picked, the end comes next
    let month = { year: partsOf(base).year, month: partsOf(base).month };

    const timeInput = (key, label) => {
        const input = el("input", { type: "time", class: "form-control", "aria-label": label, value: next[key] === null ? "" : clock(next[key]) });
        input.addEventListener("change", () => { next[key] = minuteOf(input.value); });
        return el("label", { class: "cal-field" }, [el("span", { text: label }), input]);
    };
    const dateInput = (key, label, min) => {
        const input = el("input", { type: "date", class: "form-control", min, max: "2100-12-31", value: next[key] === null ? "" : toDateString(next[key]) });
        input.addEventListener("change", () => {
            if (input.value) next[key] = toDay(input.value);
            else if (key === "until") next.until = null;
            else input.value = toDateString(next[key]);
        });
        return el("label", { class: "cal-field" }, [el("span", { text: label }), input]);
    };

    const problem = () => {
        if (next.when === "range") {
            if (next.end - next.start > 366) return "일정은 1년까지만 이어질 수 있어요";
        }
        if (next.when === "multi" && next.dates.length === 0) return "날짜를 하나 이상 골라 주세요";
        if (next.when === "repeat") {
            if (next.repeat === "weekly" && next.weekdays.length === 0) return "요일을 하나 이상 골라 주세요";
            if (next.until !== null && next.until < next.start) return "종료 날짜가 시작 날짜보다 빨라요";
        }
        if (next.endMinute !== null && next.startMinute === null) return "시작 시간도 정해 주세요";
        if (next.endMinute !== null && !(next.when === "range" && next.end > next.start) && next.endMinute <= next.startMinute) return "종료 시간이 시작 시간보다 늦어야 해요";
        return "";
    };

    const sheet = openSheet({
        label: "날짜",
        className: "sheet-dates",
        draw: (body, self) => {
            const redraw = () => self.redraw();
            const setMonth = (value) => { month = value; redraw(); };
            const pickers = {
                single: () => miniMonth(month, (day) => (day === next.start ? "on" : ""), (day) => { next.start = day; next.end = day; redraw(); }, setMonth),
                range: () => miniMonth(month, (day) => {
                    if (day === next.start || day === next.end) return `on${next.end > next.start ? (day === next.start ? " first" : " last") : ""}`;
                    return day > next.start && day < next.end ? "between" : "";
                }, (day) => {
                    if (rangeOpen && day >= next.start) {
                        next.end = day;
                        rangeOpen = false;
                    } else {
                        next.start = day;
                        next.end = day;
                        rangeOpen = true;
                    }
                    redraw();
                }, setMonth),
                multi: () => miniMonth(month, (day) => (next.dates.includes(day) ? "on" : ""), (day) => {
                    next.dates = next.dates.includes(day) ? next.dates.filter((other) => other !== day) : [...next.dates, day].sort((a, b) => a - b).slice(0, 60);
                    redraw();
                }, setMonth),
                repeat: () => el("div", { class: "cal-repeat", "data-scene": "repeat", "data-scene-in": "" }, [
                    segmented([["weekly", "매주"], ["monthly", "매월"], ["yearly", "매년"]], next.repeat, (key) => { next.repeat = key; redraw(); }, "반복 주기"),
                    next.repeat === "weekly" ? el("div", { class: "cal-weekday-row" }, WEEKDAYS.map((label, index) => el("button", {
                        type: "button", class: next.weekdays.includes(index) ? "active" : "", "aria-pressed": String(next.weekdays.includes(index)), "data-focus": `wd-${index}`, "data-watch": `wd-${index}`, text: label,
                        onclick: () => {
                            next.weekdays = next.weekdays.includes(index) ? next.weekdays.filter((other) => other !== index) : [...next.weekdays, index].sort((a, b) => a - b);
                            redraw();
                        }
                    }))) : null,
                    el("div", { class: "cal-field-row" }, [
                        dateInput("start", "시작 날짜", "2000-01-01"),
                        dateInput("until", "종료 날짜 (비우면 없음)", toDateString(next.start))
                    ]),
                    next.repeat === "weekly" ? null : el("p", { class: "muted-text", text: "그 날짜가 없는 달이나 해는 건너뛰어요." })
                ])
            };
            body.replaceChildren(
                sheetHead("날짜", {
                    left: el("button", { type: "button", class: "icon-button danger", "aria-label": "날짜 없애기", title: "날짜 없애기", onclick: () => {
                        Object.assign(draft, { when: "none", startMinute: null, endMinute: null });
                        self.close();
                        onApply();
                    } }, [icon("dateOff")]),
                    right: el("button", { type: "button", class: "icon-button solid", "aria-label": "적용", onclick: () => {
                        const message = problem();
                        if (message) {
                            toast(message, { danger: true });
                            return;
                        }
                        if (next.when === "range" && next.end === next.start) next.when = "single";
                        if (next.when === "multi" && next.dates.length === 1) Object.assign(next, { when: "single", start: next.dates[0], end: next.dates[0] });
                        Object.assign(draft, next);
                        self.close();
                        onApply();
                    } }, [icon("check")])
                }),
                segmented([["single", "일반"], ["range", "기간"], ["repeat", "반복"], ...(allowMulti ? [["multi", "다중"]] : [])], next.when, (key) => {
                    if (key === "range") rangeOpen = false;
                    next.when = key;
                    redraw();
                }, "날짜 종류"),
                pickers[next.when](),
                el("div", { class: "cal-field-row" }, [timeInput("startMinute", "시작 시간 (선택)"), timeInput("endMinute", "종료 시간 (선택)")])
            );
        }
    });
    sheet.dialog.style.setProperty("--cat", color);
}

// --- categories ---

export function openCategories() {
    openSheet({
        label: "카테고리 편집",
        className: "sheet-page",
        draw: (body, sheet) => {
            const own = categoriesOf(myId());
            const list = el("div", { class: "cal-category-list" }, own.map((row, index) => el("div", { class: "cal-category-row", "data-sort": row.id, "data-move": row.id }, [
                // dragging sorts; Alt+↑/↓ does the same without a mouse
                el("button", { type: "button", class: "cal-category-main", "data-focus": `category-${row.id}`, "aria-keyshortcuts": "Alt+ArrowUp Alt+ArrowDown", onclick: () => openCategory(row), onkeydown: (event) => {
                    const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
                    if (!event.altKey || !step || !own[index + step]) return;
                    event.preventDefault();
                    shift(index, step);
                } }, [
                    el("span", { class: "cal-dot", style: `--cat:${row.color}` }),
                    el("span", { text: row.name }),
                    row.visibility ? el("small", { text: VISIBILITY[row.visibility].label }) : null
                ]),
                el("span", { class: "cal-grip", "aria-hidden": "true" }, [icon("grip", 18)])
            ])));
            const shift = (index, step) => {
                const ids = own.map((row) => row.id);
                [ids[index], ids[index + step]] = [ids[index + step], ids[index]];
                orderCategories(ids).catch(failed);
            };
            rowGestures(list, (ids) => orderCategories(ids).catch(failed));
            body.replaceChildren(
                sheetHead("카테고리 편집", { right: closeButton(sheet) }),
                el("div", { "data-scroll": "", "data-scene": "categories" }, [
                    list,
                    el("button", { type: "button", class: "cal-add", "data-move": "add", text: "+ 카테고리 추가", onclick: () => openCategory(null) })
                ])
            );
        }
    });
}

function openCategory(row) {
    const others = categoriesOf(myId()).filter((other) => other.id !== row?.id);
    const used = new Set(others.map((other) => other.color));
    const draft = {
        color: row?.color || PALETTE.find((color) => !used.has(color)) || PALETTE[0],
        visibility: row?.visibility || ""
    };
    const name = el("input", { class: "form-control", maxlength: "20", placeholder: "카테고리 이름", "aria-label": "카테고리 이름", autocomplete: "off", value: row?.name || "" });
    const colors = el("div", { class: "cal-colors", role: "group", "aria-label": "색상" });
    const drawColors = () => {
        const play = remember(colors);
        colors.replaceChildren(...[...new Set([...PALETTE, ...(row ? [row.color] : [])])].map((color, index) => el("button", {
        type: "button", class: color === draft.color ? "active" : "", style: `--cat:${color}`, "data-watch": color, "data-state": color === draft.color ? "on" : "off",
        "aria-label": `색상 ${index + 1}${used.has(color) ? " (사용 중)" : ""}`, "aria-pressed": String(color === draft.color),
        onclick: () => { draft.color = color; drawColors(); }
    }, [used.has(color) ? icon("check", 18) : null])));
        play();
    };
    drawColors();
    const visibility = el("select", { class: "form-control", "aria-label": "공개 범위", onchange: (event) => { draft.visibility = event.target.value; } }, [
        el("option", { value: "", text: "캘린더 설정과 같게" }),
        ...Object.entries(VISIBILITY).map(([key, { label }]) => el("option", { value: key, text: label }))
    ]);
    visibility.value = draft.visibility;
    let saving = false;

    const save = async () => {
        const text = name.value.trim();
        if (!text) {
            toast("카테고리 이름을 입력해 주세요", { danger: true });
            return;
        }
        if (saving) return;
        saving = true;
        submit.disabled = true;
        try {
            await saveCategory(row?.id, { name: text, color: draft.color, visibility: draft.visibility || null });
            sheet.close();
        } catch (error) {
            saving = false;
            submit.disabled = false;
            failed(error);
        }
    };
    const submit = el("button", { type: "button", class: "primary-button", text: "저장", onclick: save });
    name.addEventListener("keydown", onEnter(save));

    const sheet = openSheet({
        label: row ? "카테고리 수정" : "새 카테고리",
        className: "sheet-page",
        draw: (body, self) => {
            if (body.firstChild) return;
            body.append(
                sheetHead(row ? "카테고리 수정" : "새 카테고리", {
                    left: closeButton(self),
                    right: row ? el("button", { type: "button", class: "text-action danger", text: "삭제", onclick: async () => {
                        if (!await confirmSheet("카테고리를 삭제하시겠습니까?", "삭제", { text: "이미 있는 할 일은 이 카테고리의 이름, 색, 공개 범위를 그대로 유지해요. 새 할 일에는 더 이상 고를 수 없어요." })) return;
                        try {
                            await removeCategory(row.id);
                            self.close();
                        } catch (error) {
                            failed(error);
                        }
                    } }) : null
                }),
                el("div", { class: "cal-form", "data-scroll": "" }, [
                    name, colors,
                    el("label", { class: "cal-field" }, [el("span", { text: "공개 범위" }), visibility]),
                    el("p", { class: "muted-text", text: `지금 캘린더는 '${VISIBILITY[calendarOf(myId()).visibility].label}'예요. 캘린더와 카테고리 중 더 좁은 쪽이 적용돼요.` }),
                    submit
                ])
            );
        }
    });
    if (!row) name.focus();
}

// Which categories the month grid shows; the day list always shows all.
export function openFilter() {
    openSheet({
        label: "캘린더에 표시할 항목",
        className: "sheet-page",
        draw: (body, sheet) => {
            const rows = categoriesOf(myId());
            // the same switches stay in place, or they would not slide over
            const switches = rows.map((row) => body.querySelector(`[data-focus="filter-${row.id}"]`));
            if (body.firstChild && switches.every(Boolean)) {
                rows.forEach((row, index) => { switches[index].checked = row.is_visible; });
                return;
            }
            body.replaceChildren(
                sheetHead("캘린더에 표시할 항목", { right: closeButton(sheet) }),
                el("p", { class: "muted-text", text: "내 월 달력에만 적용돼요. 날짜별 목록에는 모두 나와요." }),
                el("div", { class: "cal-category-list", "data-scroll": "" }, rows.map((row) => el("label", { class: "cal-switch-row" }, [
                    el("span", { class: "cal-dot", style: `--cat:${row.color}` }),
                    el("span", { text: row.name }),
                    el("input", {
                        type: "checkbox", role: "switch", "data-focus": `filter-${row.id}`, checked: row.is_visible ? "" : null,
                        onchange: (event) => saveCategory(row.id, { is_visible: event.target.checked }).catch(failed)
                    })
                ])))
            );
        }
    });
}

// --- what 모아보기 lists ---

const LISTED = { category: ["browse_mine", "browse_friends"], tag: ["show_mine", "show_friends"] };

function saveListed({ kind, id }, field, on) {
    return (kind === "tag" ? saveTags([id], { [field]: on }) : saveCategory(id, { [field]: on })).catch(failed);
}

function listedRow({ kind, id }) {
    return kind === "tag" ? tagRow(id) : store.categories.find((row) => row.id === id);
}

function switchBox(label, on, focus, onchange) {
    return el("input", { type: "checkbox", role: "switch", "aria-label": label, "data-focus": focus, checked: on ? "" : null, onchange: (event) => onchange(event.target.checked) });
}

// For the one that is open, from its own head. what: { kind, id }.
export function openListed(what, anchor) {
    const [mine, friends] = LISTED[what.kind];
    const rows = [[mine, "나에게 보이기"], [friends, "친구에게 보이기"]];
    openSheet({
        label: "보이기",
        className: "sheet-menu sheet-listed",
        anchor,
        draw: (body) => {
            const row = listedRow(what);
            const boxes = rows.map(([field]) => body.querySelector(`[data-focus="listed-${field}"]`));
            if (boxes.every(Boolean)) { // the same switches stay, or they would not slide over
                rows.forEach(([field], index) => { boxes[index].checked = row[field]; });
                return;
            }
            body.replaceChildren(
                ...rows.map(([field, label]) => el("label", { class: "cal-switch-row" }, [
                    el("span", { text: label }), switchBox(label, row[field], `listed-${field}`, (on) => saveListed(what, field, on))
                ])),
                el("p", { class: "muted-text", text: "끄면 모아보기 목록에서만 빠져요." })
            );
        }
    });
}

// All of them at once: my categories and every tag I have used.
export function openShelf() {
    openSheet({
        label: "모아보기 설정",
        className: "sheet-page sheet-shelf",
        draw: (body, sheet) => {
            const times = new Map();
            for (const { tags } of itemsOf(myId())) for (const tag of tags) times.set(tag, (times.get(tag) || 0) + 1);
            const tags = [...times.keys()].sort((a, b) => times.get(b) - times.get(a) || a.localeCompare(b, "ko"));
            const sides = [[0, "나"], [1, "친구"]];
            const rows = [
                ...categoriesOf(myId()).map((row) => ({ kind: "category", id: row.id, name: row.name, color: row.color })),
                ...tags.map((tag) => ({ kind: "tag", id: tag, name: `#${tag}` }))
            ];
            const boxOf = (key, side) => body.querySelector(`[data-focus="${CSS.escape(`shelf-${key}-${side}`)}"]`);
            const all = (side) => tags.every((tag) => tagRow(tag)[LISTED.tag[side]]);
            const known = body.querySelectorAll(".cal-shelf-row").length === rows.length + (tags.length ? 1 : 0);
            if (known && rows.every(({ kind, id }) => boxOf(`${kind}-${id}`, 0))) { // see openListed
                for (const [side] of sides) {
                    for (const { kind, id } of rows) boxOf(`${kind}-${id}`, side).checked = listedRow({ kind, id })[LISTED[kind][side]];
                    if (tags.length) boxOf("tags", side).checked = all(side);
                }
                return;
            }
            const line = (row) => el("div", { class: "cal-shelf-row" }, [
                row.color ? el("span", { class: "cal-dot", style: `--cat:${row.color}` }) : null,
                el("span", { text: row.name }),
                ...sides.map(([side, who]) => switchBox(`${row.name}, ${who}에게 보이기`, listedRow(row)[LISTED[row.kind][side]],
                    `shelf-${row.kind}-${row.id}-${side}`, (on) => saveListed(row, LISTED[row.kind][side], on)))
            ]);
            const title = (text) => el("header", { class: "cal-shelf-head" }, [el("h3", { text }), ...sides.map(([, who]) => el("small", { text: who }))]);
            body.replaceChildren(
                sheetHead("모아보기 설정", { right: closeButton(sheet) }),
                el("div", { "data-scroll": "" }, [
                    el("p", { class: "muted-text", text: "끄면 모아보기 목록에서만 빠져요. 일정과 태그는 그대로 보이고, 일정에 달린 태그를 누르면 모아 볼 수 있어요." }),
                    title("카테고리"),
                    ...rows.filter((row) => row.kind === "category").map(line),
                    tags.length ? title("태그") : null,
                    tags.length ? el("div", { class: "cal-shelf-row all" }, [
                        el("span", { text: "모든 태그" }),
                        ...sides.map(([side, who]) => switchBox(`모든 태그, ${who}에게 보이기`, all(side), `shelf-tags-${side}`,
                            (on) => saveTags(tags, { [LISTED.tag[side]]: on }).catch(failed)))
                    ]) : null,
                    ...rows.filter((row) => row.kind === "tag").map(line)
                ].filter(Boolean))
            );
        }
    });
}

// --- calendar visibility and follows ---

export function visibilityOptions(name, value, onPick) {
    return el("div", { class: "cal-visibility", role: "radiogroup" }, Object.entries(VISIBILITY).map(([key, { label, hint }]) => el("label", { "data-watch": `${name}-${key}` }, [
        el("input", { type: "radio", name, value: key, "data-focus": `${name}-${key}`, checked: key === value ? "" : null, onchange: () => onPick(key) }),
        el("span", {}, [el("strong", { text: label }), el("small", { text: hint })])
    ])));
}

export function openSharing() {
    openSheet({
        label: "공개 설정",
        className: "sheet-page",
        draw: (body, sheet) => body.replaceChildren(
            sheetHead("공개 설정", { right: closeButton(sheet) }),
            el("div", { "data-scroll": "" }, [
                section("캘린더 공개 범위", [visibilityOptions("calVisibility", calendarOf(myId()).visibility, (visibility) => {
                    saveCalendar({ visibility }).then(() => toast("저장했어요")).catch((error) => {
                        failed(error);
                        sheet.redraw();
                    });
                })], "메모, 체크리스트, 완료 여부는 어떤 범위에서도 나만 볼 수 있어요. 카테고리마다 범위를 더 좁힐 수도 있어요."),
                section("사용 중지", [el("button", {
                    type: "button", class: "secondary-button compact danger", text: "캘린더 사용 중지",
                    onclick: async () => {
                        if (!await confirmSheet("캘린더 사용을 중지할까요?", "사용 중지", { text: "일정은 그대로 보관돼요." })) return;
                        try {
                            await saveCalendar({ is_active: false });
                            sheet.close();
                        } catch (error) {
                            failed(error);
                        }
                    }
                })], "다른 사람의 목록에서 사라지고 내용도 숨겨져요. 언제든 다시 켤 수 있어요.")
            ])
        )
    });
}

// reload(): follows decide what the server sends, so everything is fetched anew.
// parts: which lists, in what order.
export function followLists(reload, parts = ["requests", "followers", "sent"]) {
    const act = (action) => async (event) => {
        event.currentTarget.disabled = true;
        try {
            await action();
        } catch (error) {
            failed(error); // the other side may have acted first; reload shows it
        }
        await reload();
    };
    const row = (id, note, buttons, way = "in") => el("div", { class: "cal-follow-row", "data-move": `${way}-${id}` }, [
        avatar(id), el("span", { class: "cal-follow-name" }, [el("strong", { text: displayName(id) }), note ? el("small", { text: note }) : null]), ...buttons
    ]);
    const group = (title, list, empty) => section(`${title} ${list.length}`, list.length ? list : [el("p", { class: "muted-text", text: empty })]);

    const me = myId();
    const lists = {
        requests: () => group("받은 요청", pendingRequests().map((follow) => row(follow.follower_id, "", [
            el("button", { type: "button", class: "primary-button compact", text: "수락", onclick: act(() => acceptFollow(follow)) }),
            el("button", { type: "button", class: "secondary-button compact", text: "거절", onclick: act(() => endFollow(follow)) })
        ])), "받은 요청이 없어요."),
        followers: () => group("내 팔로워", store.follows.filter((follow) => follow.owner_id === me && follow.status === "accepted").map((follow) => row(follow.follower_id, "", [
            el("button", { type: "button", class: "text-action danger", text: "내보내기", onclick: act(() => endFollow(follow)) })
        ])), "아직 팔로워가 없어요."),
        sent: () => group("내가 팔로우", store.follows.filter((follow) => follow.follower_id === me).map((follow) => row(follow.owner_id, follow.status === "pending" ? "수락을 기다리는 중" : "", [
            el("button", { type: "button", class: "text-action", text: follow.status === "pending" ? "요청 취소" : "팔로우 끊기", onclick: act(() => endFollow(follow)) })
        ], "out")), "캘린더 위의 친구를 눌러 팔로우를 요청해 보세요.")
    };
    return parts.map((part) => lists[part]());
}

export function openFollows(reload) {
    openSheet({
        label: "팔로우",
        className: "sheet-page",
        draw: (body, sheet) => body.replaceChildren(
            sheetHead("팔로우", { right: closeButton(sheet) }),
            el("div", { "data-scroll": "", "data-scene": "follows" }, followLists(reload))
        )
    });
}

// Someone else's entry: only what the server sends for it.
// onTag(tag): shows everything with it.
export function openDetail(entry, onTag) {
    const category = categoryOf(entry.item);
    openSheet({
        label: entry.title,
        className: "sheet-page",
        draw: (body, sheet) => body.replaceChildren(
            sheetHead(entry.title, { right: closeButton(sheet) }),
            el("div", { class: "cal-detail", "data-scroll": "" }, [
                el("div", { class: "cal-detail-row" }, [avatar(entry.item.user_id, "tiny"), displayName(entry.item.user_id)]),
                el("div", { text: whenLabel(entry.item) }),
                el("div", { class: "cal-detail-row" }, [el("span", { class: "cal-dot", style: `--cat:${category.color}` }), category.name]),
                entry.item.tags.length ? el("div", { class: "cal-tags" }, entry.item.tags.map((tag) => el("button", {
                    type: "button", class: "cal-tag", title: "모아보기", text: `#${tag}`, onclick: () => onTag(tag)
                }))) : null
            ])
        )
    });
}
