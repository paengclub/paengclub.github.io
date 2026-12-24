// lib/carry.js — an entry in the hand: taken out of the day panel or popup, over the
// month's days, and put down on one. The gesture that begins it is rowGestures() in
// lib/gestures.js; what an entry is and what happens to it says features/calendar.js,
// once, with onCarry(). Meanwhile another finger (or the arrow keys) turns the month.
import { EASE, calm } from "/lib/motion.js";
import { pagerOf } from "/lib/pager.js";

const TURN = 10; // px the other finger goes sideways before the month follows it
const TURN_MS = 400; // calmer than usual: the eye has an entry to follow, too

// find(key) -> { from, to, ghost } (first and last day or null without a date, and an
// element that looks like it) or null; turn(step) puts the next or previous month in
// place, once it has slid there, and touches nothing else on the page, least of all the list under the finger;
// drop(landing), see below.
let host = null;
export function onCarry(handlers) {
    host = handlers;
}

function month() {
    return document.querySelector(".cal-weeks:not(.beside)");
}

// Also while a dialog lies over the month, so by position and not by element.
export function dayUnder(x, y) {
    for (const cell of month()?.querySelectorAll("[data-day]") || []) {
        const box = cell.getBoundingClientRect();
        if (x >= box.left && x < box.right && y >= box.top && y < box.bottom) return cell;
    }
    return null;
}

export function canCarry() {
    return Boolean(host && month());
}

export function paintDays(grid, from, to) {
    for (const cell of grid.querySelectorAll("[data-day]")) {
        const day = Number(cell.dataset.day);
        cell.classList.toggle("picked", day >= from && day <= to);
        cell.classList.toggle("picked-first", day === from);
        cell.classList.toggle("picked-last", day === to);
    }
}

// box: where it was; day: the one it was taken by, which matters for ranges.
// Returns { move(x, y), drop(), cancel() }, or null when it can't be carried.
export function pickUp({ key, x, y, box, day, touch }) {
    let grid = month();
    const entry = canCarry() ? host.find(key) : null;
    if (!entry) return null;
    const { ghost, from, to } = entry;
    const dialog = [...document.querySelectorAll("dialog[open]:not(.closing)")].pop();
    const width = Math.min(box.width, grid.clientWidth / 7 * Math.max((to ?? 0) - (from ?? 0) + 1, 1));
    const left = Math.min(Math.max(box.left, x - width + 16), x - 16); // a wide card shrinks towards the pointer
    const height = Math.min(box.height, 26);
    const top = box.height > height ? y - height / 2 : box.top;
    ghost.classList.add("cal-chip-ghost");
    Object.assign(ghost.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`, lineHeight: `${height}px` });
    (dialog || document.body).append(ghost); // over a dialog is only what lies in it
    dialog?.classList.add("carrying");
    const chips = () => [...document.querySelectorAll(`.cal-weeks [data-carry="${CSS.escape(key)}"]`)];
    const mark = () => {
        grid.classList.add("picking", "moving");
        for (const chip of chips()) chip.classList.add("lifting");
    };
    mark();
    if (touch) navigator.vibrate?.(10);

    let over = false;
    let cell = null;
    let last = [x, y];
    let nowAt = [0, 0]; // how far the ghost is from where it began
    let turning = false; // the month is on its way
    let waits = false; // put down meanwhile
    const by = () => (cell ? Number(cell.dataset.day) - day : 0);
    const release = () => {
        over = true;
        grid.classList.remove("picking", "moving");
        if (second?.active) letMonthGo(false);
        dialog?.classList.remove("carrying");
        document.removeEventListener("keydown", onKey, true);
        for (const [type, listener] of Object.entries(others)) document.removeEventListener(type, listener, true);
        document.removeEventListener("touchmove", still);
    };
    const clear = () => {
        ghost.remove();
        const now = month(); // it may have been drawn again since
        if (now) paintDays(now, NaN, NaN);
        for (const chip of chips()) chip.classList.remove("lifting");
    };
    const goBack = async () => {
        paintDays(grid, NaN, NaN);
        if (!calm() && ghost.isConnected) {
            await ghost.animate([{ translate: ghost.style.translate || "0 0" }, { translate: "0 0", opacity: 0.6 }], { duration: 180, easing: EASE }).finished.catch(() => {});
        }
        clear();
    };
    // The month turns as it does without anything in the hand (lib/pager.js).
    const pager = () => pagerOf(grid.closest(".cal-month"));
    const begin = () => {
        turning = true;
        cell = null;
        paintDays(grid, NaN, NaN);
    };
    const arrive = async (sliding) => {
        await sliding;
        turning = false;
        if (over) return;
        grid = month();
        mark();
        carry.move(...last);
        if (waits) carry.drop();
    };
    const put = (step) => {
        host.turn(step);
        if (touch) navigator.vibrate?.(5);
    };
    let second = null; // the other finger: { id, x, active }
    const letMonthGo = (on) => {
        const { active } = second;
        second = null;
        if (active) arrive(on ? pager().end(put, TURN_MS) : pager().cancel());
    };
    const others = {
        pointerdown(event) {
            if (event.pointerType === "touch" && !event.isPrimary && !second && !turning) second = { id: event.pointerId, x: event.clientX, active: false };
        },
        pointermove(event) {
            if (event.pointerId !== second?.id) return;
            if (second.active) pager().move(event.clientX, event.timeStamp);
            else if (Math.abs(event.clientX - second.x) > TURN && pager().free()) {
                second.active = true;
                begin();
                pager().start(event.clientX, event.timeStamp);
            }
        },
        pointerup: (event) => event.pointerId === second?.id && letMonthGo(true),
        pointercancel: (event) => event.pointerId === second?.id && letMonthGo(false)
    };
    const still = (event) => event.preventDefault(); // two fingers would zoom or scroll
    const carry = {
        move(nowX, nowY) {
            if (over) return;
            last = [nowX, nowY];
            nowAt = [nowX - x, nowY - y];
            ghost.style.translate = `${nowAt[0]}px ${nowAt[1]}px`;
            if (turning) return; // no day stands still
            const next = dayUnder(nowX, nowY);
            if (next === cell) return;
            cell = next;
            if (!cell) paintDays(grid, NaN, NaN);
            else if (from === null) paintDays(grid, Number(cell.dataset.day), Number(cell.dataset.day));
            else paintDays(grid, from + by(), to + by());
        },
        // Put down on another day it sinks into it; the day stays lit until someone has
        // said what to do.
        drop() {
            if (over) return;
            if (turning) {
                waits = true;
                if (second?.active) letMonthGo(false);
                return;
            }
            release();
            if (!cell || from !== null && by() === 0) {
                goBack();
                return;
            }
            document.body.append(ghost); // its dialog may close now
            const at = ghost.getBoundingClientRect();
            const into = cell.getBoundingClientRect();
            const goal = `${nowAt[0] + into.left + into.width / 2 - at.left - at.width / 2}px ${nowAt[1] + into.top + Math.min(into.height, 70) / 2 - at.top - at.height / 2}px`;
            ghost.animate([{ translate: ghost.style.translate, opacity: 1 }, { translate: goal, scale: 0.5, opacity: 0 }],
                { duration: calm() ? 0 : 200, easing: EASE, fill: "forwards" }).finished.catch(() => {}).then(() => ghost.remove());
            host.drop({ key, cell, start: from === null ? Number(cell.dataset.day) : from + by(), done: clear });
        },
        cancel() {
            if (over) return;
            release();
            goBack();
        }
    };
    const onKey = (event) => {
        const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
        if (step && !turning && pager().free()) {
            begin();
            arrive(pager().go(step, put, TURN_MS));
        } else if (!step && event.key !== "Escape") return;
        event.stopPropagation();
        event.preventDefault();
        if (!step) carry.cancel();
    };
    document.addEventListener("keydown", onKey, true);
    for (const [type, listener] of Object.entries(others)) document.addEventListener(type, listener, true);
    if (touch) document.addEventListener("touchmove", still, { passive: false });
    carry.move(x, y);
    if (!calm()) { // the card becomes the small one, and doesn't turn into it
        ghost.animate([
            { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`, lineHeight: `${box.height}px`, offset: 0 }
        ], { duration: 180, easing: EASE });
    }
    return carry;
}
