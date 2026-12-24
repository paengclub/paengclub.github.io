// lib/carry.js — an entry in the hand: picked up from the month or from a list, taken
// over the month's days and put down on one. The gestures that begin it are in
// lib/gestures.js; what an entry is and what happens to it says features/calendar.js,
// once, with onCarry().
import { EASE, calm } from "/lib/motion.js";

const ABOVE = 30; // px over a finger, which would hide it

// find(key) -> { from, to, ghost } (first and last day or null without a date, and an
// element that looks like it) or null; drop(landing), see below.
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
    const grid = month();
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
    grid.classList.add("picking", "moving");
    const chips = [...grid.querySelectorAll(`[data-carry="${CSS.escape(key)}"]`)];
    for (const chip of chips) chip.classList.add("lifting");
    if (touch) navigator.vibrate?.(10);

    let over = false;
    let cell = null;
    const by = () => (cell ? Number(cell.dataset.day) - day : 0);
    const release = () => {
        over = true;
        grid.classList.remove("picking", "moving");
        dialog?.classList.remove("carrying");
        document.removeEventListener("keydown", onKey, true);
    };
    const clear = () => {
        ghost.remove();
        paintDays(grid, NaN, NaN);
        for (const chip of chips) chip.classList.remove("lifting");
    };
    const goBack = async () => {
        paintDays(grid, NaN, NaN);
        if (!calm() && ghost.isConnected) {
            await ghost.animate([{ translate: ghost.style.translate || "0 0" }, { translate: "0 0", opacity: 0.6 }], { duration: 180, easing: EASE }).finished.catch(() => {});
        }
        clear();
    };
    const carry = {
        move(nowX, nowY) {
            if (over) return;
            ghost.style.translate = `${nowX - x}px ${nowY - y - (touch ? ABOVE : 0)}px`;
            const next = dayUnder(nowX, nowY);
            if (next === cell) return;
            cell = next;
            if (!cell) paintDays(grid, NaN, NaN);
            else if (from === null) paintDays(grid, Number(cell.dataset.day), Number(cell.dataset.day));
            else paintDays(grid, from + by(), to + by());
        },
        // Put down on another day, it stays there until someone has said what to do.
        drop() {
            if (over) return;
            release();
            if (!cell || from !== null && by() === 0) {
                goBack();
                return;
            }
            document.body.append(ghost); // its dialog may close now
            host.drop({
                key, cell, start: from === null ? Number(cell.dataset.day) : from + by(), back: goBack,
                // slide: the redraw moves the chip on from here
                done(slide = false) {
                    const at = ghost.getBoundingClientRect();
                    clear();
                    if (!slide || !chips[0]?.isConnected) return;
                    const home = chips[0].getBoundingClientRect();
                    chips[0].style.translate = `${at.left - home.left}px ${at.top - home.top}px`;
                }
            });
        },
        cancel() {
            if (over) return;
            release();
            goBack();
        }
    };
    const onKey = (event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        event.preventDefault();
        carry.cancel();
    };
    document.addEventListener("keydown", onKey, true);
    carry.move(x, y);
    return carry;
}
