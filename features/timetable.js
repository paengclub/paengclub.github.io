// features/timetable.js — 시간표, an Everytime-style weekly class grid.
// Anyone can view anyone's schedule (public read); only the signed-in owner
// can add/edit/delete their own courses. Switch whose schedule you're looking
// at with the person chips above the grid.
//
// 겹쳐보기 overlays several people at once: the chips become multi-select,
// each person gets a colour, and every day column splits into one lane per
// person (stacking blocks on top of each other would hide the names). Time
// when nobody selected has class is tinted, and listed under the grid as
// "모두 공강인 시간" — finding shared free time is what the overlay is for.
// Exports renderTimetable, cleanupTimetable.
import { supabase } from "/supabaseClient.js";
import { getCurrentSession } from "/features/auth.js";
import { chips, face, loginHint, page, redraw } from "/features/page.js";
import { el } from "/lib/dom.js";
import { closeButton, confirmSheet, openSheet, sheetHead, toast } from "/lib/sheet.js";

const DAY_LABELS = ["월", "화", "수", "목", "금", "토", "일"];
const HOUR_ROW_PX = 52;
const DEFAULT_START_HOUR = 9;
const DEFAULT_END_HOUR = 18;
const TIME_STEP_MINUTES = 5;
const COLOR_PALETTE = [
    "#3b82f6", "#ef4444", "#22c55e", "#f59e0b", "#8b5cf6",
    "#ec4899", "#14b8a6", "#f97316", "#6366f1", "#84cc16"
];

let people = [];
let courses = [];
let viewerId = null;
let panel = null; // the open sheet: a course, or the form for one
let chosenColor = COLOR_PALETTE[0];
let selectedDays = new Set();

// overlay state survives tab switches, like the rest of this module's state
// no green: green means shared free time on the overlay
const OVERLAY_COLORS = ["#3182f6", "#f04452", "#8b5cf6", "#f59e0b", "#ec4899", "#0ea5e9", "#64748b"];
let overlayMode = false;
const overlayIds = new Set();
// a free stretch shorter than this isn't worth listing as shared free time
const MIN_FREE_MINUTES = 30;

function roundToStep(minute) {
    return Math.round(minute / TIME_STEP_MINUTES) * TIME_STEP_MINUTES;
}

function minutesFromTimeInput(value) {
    const [h, m] = value.split(":").map(Number);
    return roundToStep(h * 60 + m);
}

function dayLabelsFor(days) {
    return [...days].sort((a, b) => a - b).map((day) => DAY_LABELS[day]).join("·");
}

function formatMinutes(minute) {
    const h = String(Math.floor(minute / 60)).padStart(2, "0");
    const m = String(minute % 60).padStart(2, "0");
    return `${h}:${m}`;
}

function displayName(person) {
    return person.nickname || person.display_name || "Paengclub member";
}

async function loadAll() {
    const [peopleResult, coursesResult] = await Promise.all([
        supabase
            .from("profiles")
            .select("id, display_name, nickname, avatar_url")
            .order("created_at", { ascending: true }),
        supabase
            .from("timetable_courses")
            .select("id, user_id, name, professor, location, days, start_minute, end_minute, color, memo")
            .order("start_minute", { ascending: true })
    ]);

    if (peopleResult.error) throw peopleResult.error;
    if (coursesResult.error) throw coursesResult.error;
    people = peopleResult.data || [];
    courses = coursesResult.data || [];
}

function coursesFor(userId) {
    return courses.filter((course) => course.user_id === userId);
}

function activeDays(viewerCourses) {
    const days = new Set([0, 1, 2, 3, 4]);
    for (const course of viewerCourses) {
        for (const day of course.days) {
            if (day === 5 || day === 6) days.add(day);
        }
    }
    return [...days].sort((a, b) => a - b);
}

function hourRange(viewerCourses) {
    let startMinute = DEFAULT_START_HOUR * 60;
    let endMinute = DEFAULT_END_HOUR * 60;
    for (const course of viewerCourses) {
        startMinute = Math.min(startMinute, course.start_minute);
        endMinute = Math.max(endMinute, course.end_minute);
    }
    const startHour = Math.max(0, Math.floor(startMinute / 60));
    const endHour = Math.min(24, Math.ceil(endMinute / 60));
    return { startHour, endHour: Math.max(endHour, startHour + 1) };
}

// --- sheets: a course, and the form for one ---

function closePanel() {
    panel?.close();
}

function openPanel(label, children) {
    const own = openSheet({
        label,
        className: "sheet-form",
        onclose: () => {
            if (panel === own) panel = null;
        },
        draw: (body, sheet) => body.replaceChildren(sheetHead(label, { right: closeButton(sheet) }), ...children)
    });
    panel = own;
}

function openAddForm() {
    chosenColor = COLOR_PALETTE[coursesFor(viewerId).length % COLOR_PALETTE.length];
    selectedDays = new Set([0]);
    openPanel("과목 추가", courseForm(null));
}

function openDetail(course) {
    openPanel(course.name, courseDetail(course));
}

function openEditForm(course) {
    closePanel();
    chosenColor = course.color;
    selectedDays = new Set(course.days);
    openPanel("과목 수정", courseForm(course));
}

async function submitCourse(values, existingId) {
    const session = getCurrentSession();
    if (!session) return;

    const name = values.name.trim();
    if (!name) {
        setPanelStatus("과목명을 입력해 주세요.", "danger");
        return;
    }
    if (selectedDays.size === 0) {
        setPanelStatus("요일을 하나 이상 선택해 주세요.", "danger");
        return;
    }
    const startMinute = minutesFromTimeInput(values.start);
    const endMinute = minutesFromTimeInput(values.end);
    if (!(endMinute > startMinute)) {
        setPanelStatus("종료 시간이 시작 시간보다 늦어야 해요.", "danger");
        return;
    }

    const payload = {
        user_id: session.user.id,
        name: name.slice(0, 60),
        professor: values.professor.trim().slice(0, 40),
        location: values.location.trim().slice(0, 40),
        days: [...selectedDays].sort((a, b) => a - b),
        start_minute: startMinute,
        end_minute: endMinute,
        color: chosenColor,
        memo: values.memo.trim().slice(0, 100)
    };

    const result = existingId
        ? await supabase.from("timetable_courses").update(payload).eq("id", existingId)
        : await supabase.from("timetable_courses").insert(payload);

    if (result.error) {
        setPanelStatus(result.error.message, "danger");
        return;
    }

    await loadAll();
    closePanel();
    renderBody();
}

async function deleteCourse(id) {
    if (!await confirmSheet("이 과목을 삭제할까요?", "삭제")) return;
    const { error } = await supabase.from("timetable_courses").delete().eq("id", id);
    if (error) {
        setPanelStatus(error.message, "danger");
        return;
    }
    await loadAll();
    closePanel();
    renderBody();
}

function setPanelStatus(message, type = "") {
    toast(message, { danger: type === "danger" });
}

function dayToggleRow() {
    const row = el("div", { class: "tt-day-toggle-row" });
    DAY_LABELS.forEach((label, index) => {
        const btn = el("button", {
            type: "button",
            class: `tt-day-toggle${selectedDays.has(index) ? " active" : ""}`,
            text: label,
            "aria-pressed": String(selectedDays.has(index)),
            onclick: () => {
                if (selectedDays.has(index)) selectedDays.delete(index);
                else selectedDays.add(index);
                btn.classList.toggle("active", selectedDays.has(index));
                btn.setAttribute("aria-pressed", String(selectedDays.has(index)));
            }
        });
        row.appendChild(btn);
    });
    return row;
}

function colorSwatchRow() {
    const row = el("div", { class: "tt-swatch-row" });
    COLOR_PALETTE.forEach((color) => {
        const swatch = el("button", {
            type: "button",
            class: `tt-swatch${color === chosenColor ? " active" : ""}`,
            style: `--cat:${color}`,
            "aria-label": color,
            onclick: () => {
                chosenColor = color;
                row.querySelectorAll(".tt-swatch").forEach((node) => node.classList.remove("active"));
                swatch.classList.add("active");
            }
        });
        row.appendChild(swatch);
    });
    return row;
}

function courseForm(existing) {
    const nameInput = el("input", { class: "form-control", maxlength: "60", placeholder: "과목명", value: existing?.name || "" });
    const professorInput = el("input", { class: "form-control", maxlength: "40", placeholder: "교수님 (선택)", value: existing?.professor || "" });
    const locationInput = el("input", { class: "form-control", maxlength: "40", placeholder: "강의실 (선택)", value: existing?.location || "" });
    const startInput = el("input", { class: "form-control", type: "time", step: String(TIME_STEP_MINUTES * 60), value: existing ? formatMinutes(existing.start_minute) : "09:00" });
    const endInput = el("input", { class: "form-control", type: "time", step: String(TIME_STEP_MINUTES * 60), value: existing ? formatMinutes(existing.end_minute) : "10:15" });
    const memoInput = el("input", { class: "form-control", maxlength: "100", placeholder: "메모 (선택)", value: existing?.memo || "" });

    const field = (label, node, tag = "label") => el(tag, { class: "cal-field" }, [el("span", { text: label }), node]);
    return [
        field("과목명", nameInput),
        field("요일", dayToggleRow(), "div"),
        el("div", { class: "cal-field-row" }, [field("시작", startInput), field("종료", endInput)]),
        el("div", { class: "cal-field-row" }, [field("강의실", locationInput), field("교수님", professorInput)]),
        field("메모", memoInput),
        field("색상", colorSwatchRow(), "div"),
        el("button", {
            class: "primary-button",
            type: "button",
            text: existing ? "저장" : "추가",
            onclick: () => submitCourse({
                name: nameInput.value,
                professor: professorInput.value,
                location: locationInput.value,
                start: startInput.value,
                end: endInput.value,
                memo: memoInput.value
            }, existing?.id || null)
        }),
        existing ? el("button", { class: "text-action danger", type: "button", text: "이 과목 삭제", onclick: () => deleteCourse(existing.id) }) : null
    ].filter(Boolean);
}

function courseDetail(course) {
    const owner = people.find((person) => person.id === course.user_id);
    const isOwn = getCurrentSession()?.user?.id === course.user_id;
    const rows = [
        ["시간", `${dayLabelsFor(course.days)} ${formatMinutes(course.start_minute)}–${formatMinutes(course.end_minute)}`],
        ["강의실", course.location], ["교수님", course.professor], ["메모", course.memo], ["누구", owner && !isOwn ? displayName(owner) : ""]
    ].filter(([, value]) => value);
    return [
        el("dl", { class: "tt-detail" }, rows.flatMap(([label, value]) => [el("dt", { text: label }), el("dd", { text: value })])),
        isOwn ? el("button", { class: "secondary-button", type: "button", text: "수정", onclick: () => openEditForm(course) }) : null
    ].filter(Boolean);
}

// --- grid ---

// Header row, hour labels and one empty column per day, shared by the single
// and overlay views.
function gridScaffold(days, startHour, endHour, lanes = 1) {
    const hourCount = endHour - startHour;
    const gridStyle = `min-width: ${lanes > 1 ? 40 + days.length * lanes * 34 : 0}px; grid-template-columns: 40px repeat(${days.length}, minmax(0, 1fr)); grid-template-rows: 30px repeat(${hourCount}, ${HOUR_ROW_PX}px);`;

    const grid = el("div", { class: "tt-grid", style: gridStyle });
    grid.appendChild(el("div", { class: "tt-corner", style: "grid-column:1;grid-row:1" }));

    days.forEach((day, index) => {
        grid.appendChild(el("div", {
            class: "tt-day-head",
            style: `grid-column:${index + 2};grid-row:1`,
            text: DAY_LABELS[day]
        }));
    });

    const timeCol = el("div", {
        class: "tt-time-col",
        style: `grid-column:1;grid-row:2 / span ${hourCount}`
    });
    for (let hour = startHour; hour < endHour; hour += 1) {
        timeCol.appendChild(el("div", { class: "tt-time-label", style: `height:${HOUR_ROW_PX}px`, text: String(hour) }));
    }
    grid.appendChild(timeCol);

    const dayCols = days.map((day, index) => {
        const dayCol = el("div", {
            class: "tt-day-col",
            style: `grid-column:${index + 2};grid-row:2 / span ${hourCount};background-size:100% ${HOUR_ROW_PX}px`
        });
        grid.appendChild(dayCol);
        return dayCol;
    });

    const rangeStart = startHour * 60;
    const rangeMinutes = hourCount * 60;
    // classes get a minimum height so a short one stays tappable; free time
    // is drawn exact so a short gap never spills over its neighbours
    const place = (from, to, minPercent = 4) => ({
        top: ((from - rangeStart) / rangeMinutes) * 100,
        height: Math.max(((to - from) / rangeMinutes) * 100, minPercent)
    });
    return { grid, dayCols, rangeStart, rangeEnd: rangeStart + rangeMinutes, place };
}

function renderGrid(viewerCourses) {
    const days = activeDays(viewerCourses);
    const { startHour, endHour } = hourRange(viewerCourses);
    const { grid, dayCols, place } = gridScaffold(days, startHour, endHour);

    days.forEach((day, index) => {
        coursesFor(viewerId)
            .filter((course) => course.days.includes(day))
            .forEach((course) => {
                const { top, height } = place(course.start_minute, course.end_minute);
                dayCols[index].appendChild(el("button", {
                    type: "button",
                    class: "tt-block",
                    style: `top:${top}%;height:${height}%;--cat:${course.color}`,
                    onclick: () => openDetail(course)
                }, [
                    el("strong", { text: course.name }),
                    course.location ? el("span", { text: course.location }) : null
                ]));
            });
    });

    return grid;
}

// --- overlay ---

function personColor(personId) {
    const index = Math.max(people.findIndex((person) => person.id === personId), 0);
    return OVERLAY_COLORS[index % OVERLAY_COLORS.length];
}

function overlayPeople() {
    return people.filter((person) => overlayIds.has(person.id));
}

// Merged [start, end] minute ranges when any of these people has class.
function busyIntervals(day, ids) {
    const spans = courses
        .filter((course) => ids.includes(course.user_id) && course.days.includes(day))
        .map((course) => [course.start_minute, course.end_minute])
        .sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const [from, to] of spans) {
        const last = merged[merged.length - 1];
        if (last && from <= last[1]) last[1] = Math.max(last[1], to);
        else merged.push([from, to]);
    }
    return merged;
}

// Gaps in the merged busy time, within the hours the grid shows.
function freeIntervals(day, ids, rangeStart, rangeEnd) {
    const free = [];
    let cursor = rangeStart;
    for (const [from, to] of busyIntervals(day, ids)) {
        if (from > cursor) free.push([cursor, Math.min(from, rangeEnd)]);
        cursor = Math.max(cursor, to);
    }
    if (cursor < rangeEnd) free.push([cursor, rangeEnd]);
    return free.filter(([from, to]) => to > from);
}

function renderOverlayGrid(selected) {
    const all = selected.flatMap((person) => coursesFor(person.id));
    const days = activeDays(all);
    const { startHour, endHour } = hourRange(all);
    const { grid, dayCols, rangeStart, rangeEnd, place } = gridScaffold(days, startHour, endHour, selected.length);
    const ids = selected.map((person) => person.id);
    const lanes = selected.length;

    days.forEach((day, index) => {
        const column = dayCols[index];
        // shared free time sits behind the lanes; only meaningful with 2+
        if (lanes >= 2) {
            for (const [from, to] of freeIntervals(day, ids, rangeStart, rangeEnd)) {
                const { top, height } = place(from, to, 0);
                column.appendChild(el("div", { class: "tt-free", style: `top:${top}%;height:${height}%` },
                    to - from >= 40 ? [el("span", { text: "공강" })] : []));
            }
        }
        selected.forEach((person, lane) => {
            for (const course of coursesFor(person.id).filter((item) => item.days.includes(day))) {
                const { top, height } = place(course.start_minute, course.end_minute);
                column.appendChild(el("button", {
                    type: "button",
                    class: "tt-block tt-lane-block",
                    style: `top:${top}%;height:${height}%;left:calc(${(lane * 100) / lanes}% + 1px);width:calc(${100 / lanes}% - 2px);right:auto;--cat:${personColor(person.id)}`,
                    title: `${displayName(person)} · ${course.name} ${formatMinutes(course.start_minute)}–${formatMinutes(course.end_minute)}`,
                    onclick: () => openDetail(course)
                }, [el("strong", { text: course.name })]));
            }
        });
    });

    return grid;
}

function renderFreeSummary(selected) {
    if (selected.length < 2) return null;
    const all = selected.flatMap((person) => coursesFor(person.id));
    const { startHour, endHour } = hourRange(all);
    const ids = selected.map((person) => person.id);

    return el("section", { class: "tt-free-summary" }, [
        el("div", { class: "tt-free-title" }, [
            el("strong", { text: "모두 공강인 시간" }),
            el("span", { class: "muted-text", text: `${startHour}시–${endHour}시 기준, ${MIN_FREE_MINUTES}분 이상` })
        ]),
        ...activeDays(all).map((day) => {
            const slots = freeIntervals(day, ids, startHour * 60, endHour * 60)
                .filter(([from, to]) => to - from >= MIN_FREE_MINUTES);
            return el("div", { class: "tt-free-row" }, [
                el("span", { class: "tt-free-day", text: DAY_LABELS[day] }),
                el("span", {
                    class: slots.length ? "" : "muted-text",
                    text: slots.length
                        ? slots.map(([from, to]) => `${formatMinutes(from)}–${formatMinutes(to)}`).join(" · ")
                        : "없음"
                })
            ]);
        })
    ]);
}

// First time on: everyone who has a timetable (plus whoever was being viewed).
function setOverlay(on) {
    overlayMode = on;
    if (on && overlayIds.size === 0) {
        for (const person of people) if (coursesFor(person.id).length > 0) overlayIds.add(person.id);
        if (viewerId) overlayIds.add(viewerId);
    }
    renderBody();
}

function renderCourseList(viewerCourses) {
    if (viewerCourses.length === 0) {
        return el("div", { class: "empty-line", text: "등록된 과목이 없어요" });
    }
    const sorted = [...viewerCourses].sort((a, b) => Math.min(...a.days) - Math.min(...b.days) || a.start_minute - b.start_minute);
    return el("div", { class: "tt-course-list" }, sorted.map((course) => el("button", { type: "button", class: "tt-course-item", onclick: () => openDetail(course) }, [
        el("span", { class: "tt-dot", style: `--cat:${course.color}` }),
        el("span", { class: "tt-course-item-name", text: course.name }),
        el("span", { class: "muted-text", text: `${dayLabelsFor(course.days)} ${formatMinutes(course.start_minute)}–${formatMinutes(course.end_minute)}${course.location ? " · " + course.location : ""}` })
    ])));
}

function renderPeopleRow() {
    return chips(overlayMode ? "겹쳐볼 사람" : "누구의 시간표", people.map((person) => ({
        key: person.id, label: displayName(person), avatar: face(person.avatar_url, displayName(person)),
        active: overlayMode ? overlayIds.has(person.id) : person.id === viewerId,
        color: overlayMode ? personColor(person.id) : null,
        run: () => {
            if (!overlayMode) viewerId = person.id;
            else if (!overlayIds.delete(person.id)) overlayIds.add(person.id);
            renderBody();
        }
    })));
}

function renderBody() {
    const root = document.querySelector(".tt-page");
    if (root) redraw(root, drawBody);
}

function drawBody() {
    const peopleWrap = document.getElementById("ttPeopleWrap");
    const gridWrap = document.getElementById("ttGridWrap");
    const listWrap = document.getElementById("ttListWrap");
    const actions = document.getElementById("ttActions");
    const note = document.getElementById("ttNote");
    if (!peopleWrap || !gridWrap) return;

    for (const id of overlayIds) if (!people.some((person) => person.id === id)) overlayIds.delete(id);
    peopleWrap.replaceChildren(renderPeopleRow());

    if (overlayMode) {
        const selected = overlayPeople();
        note.hidden = false;
        note.textContent = selected.length ? "이름을 눌러 더하거나 빼세요." : "겹쳐볼 사람을 눌러 주세요.";
        actions.replaceChildren(el("button", { class: "secondary-button compact active", type: "button", "data-focus": "overlay", text: "겹쳐보기 끄기", onclick: () => setOverlay(false) }));
        gridWrap.replaceChildren(selected.length
            ? renderOverlayGrid(selected)
            : el("div", { class: "empty-line", text: "고른 사람들의 시간표가 여기에 겹쳐 보여요" }));
        listWrap.replaceChildren(...[renderFreeSummary(selected)].filter(Boolean));
        return;
    }

    const viewer = people.find((person) => person.id === viewerId);
    const viewerCourses = viewerId ? coursesFor(viewerId) : [];
    const isOwnViewer = viewerId && getCurrentSession()?.user?.id === viewerId;

    note.hidden = true;
    actions.replaceChildren(...[
        people.length > 1 ? el("button", { class: "secondary-button compact", type: "button", "data-focus": "overlay", text: "겹쳐보기", onclick: () => setOverlay(true) }) : null,
        isOwnViewer ? el("button", { class: "primary-button compact", type: "button", text: "+ 과목", onclick: openAddForm }) : null
    ].filter(Boolean));

    if (!viewer) {
        gridWrap.replaceChildren(el("div", { class: "empty-line", text: "표시할 사람이 없어요" }));
        listWrap.replaceChildren();
        return;
    }

    gridWrap.replaceChildren(renderGrid(viewerCourses));
    listWrap.replaceChildren(...[
        renderCourseList(viewerCourses),
        getCurrentSession() ? null : loginHint("로그인하면 내 시간표를 만들 수 있어요.")
    ].filter(Boolean));
}

function renderShell() {
    document.getElementById("screen").replaceChildren(page("시간표", { className: "tt-page", actions: [el("div", { id: "ttActions", class: "page-actions" })] }, [
        el("div", { id: "ttPeopleWrap" }),
        el("p", { id: "ttNote", class: "page-note", hidden: "" }),
        el("div", { id: "ttGridWrap", class: "tt-grid-wrap" }),
        el("div", { id: "ttListWrap" })
    ]));
}

export function cleanupTimetable() {
    closePanel();
}

function resolveViewer() {
    const session = getCurrentSession();
    // keep whoever was being viewed if they are still around
    if (viewerId && people.some((person) => person.id === viewerId)) return;
    if (session && people.some((person) => person.id === session.user.id)) viewerId = session.user.id;
    else viewerId = people[0]?.id || null;
}

export async function renderTimetable() {
    cleanupTimetable();
    renderShell();
    const body = document.getElementById("ttGridWrap");

    // Revisiting the tab: draw the schedule we already loaded, then refresh
    // underneath instead of blanking the grid.
    if (people.length > 0) {
        resolveViewer();
        renderBody();
    }

    try {
        await loadAll();
        resolveViewer();
        renderBody();
    } catch (error) {
        // if a cached schedule is already on screen, leave it rather than
        // replacing it with an error
        if (people.length > 0) return;
        body.replaceChildren(el("div", { class: "portfolio-error", text: error.message }));
    }
}
