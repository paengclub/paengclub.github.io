// lib/gestures.js — touch gestures built on pointer events. The elements need
// `touch-action: pan-y` in CSS: the browser keeps vertical scrolling, and
// horizontal movement comes here.
import { EASE, calm, settle, slideRows } from "/lib/motion.js";

// A click fires after the finger lifts; after a gesture it must not count.
function swallowClick(node) {
    const stop = (event) => {
        event.stopPropagation();
        event.preventDefault();
    };
    node.addEventListener("click", stop, { capture: true, once: true });
    setTimeout(() => node.removeEventListener("click", stop, { capture: true }), 60);
}

// Pages that follow the finger sideways. track is what moves; page(1) / page(-1)
// makes the next / previous page, laid beside it while the finger is down (see
// .cal-weeks.beside); onTurn(step) runs once that page has slid into place.
export function swipePages(node, { track, page, onTurn }) {
    let swipe = null;
    let busy = false;

    const show = (step) => {
        if (swipe.pages.has(step)) return;
        const beside = page(step);
        beside.classList.add("beside", step > 0 ? "next" : "previous");
        beside.inert = true;
        track.append(beside);
        swipe.pages.set(step, beside);
    };
    const finish = async (event) => {
        if (!swipe || event.pointerId !== swipe.id) return;
        const { active, shift, speed, pages } = swipe;
        swipe = null;
        if (!active) return;
        swallowClick(node);
        const far = Math.abs(shift) > node.clientWidth * 0.35;
        const flick = Math.abs(speed) > 0.3 && speed * shift >= 0; // px per ms, and not on its way back
        const step = event.type === "pointerup" && (far || flick) ? ((shift || speed) < 0 ? 1 : -1) : 0;
        const to = -step * track.clientWidth;
        busy = true;
        if (!calm()) {
            const duration = Math.min(Math.max(Math.abs(to - shift) / 2.2, 130), 260);
            await track.animate([{ translate: `${shift}px 0` }, { translate: `${to}px 0` }], { duration, easing: EASE, fill: "forwards" }).finished.catch(() => {});
        }
        busy = false;
        node.classList.remove("paging");
        if (step && node.isConnected) {
            onTurn(step);
            return;
        }
        for (const animation of track.getAnimations()) animation.cancel();
        track.style.translate = "";
        for (const beside of pages.values()) beside.remove();
    };

    node.addEventListener("pointerdown", (event) => {
        if (busy || swipe?.active) return;
        swipe = event.pointerType === "mouse" || !event.isPrimary ? null
            : { id: event.pointerId, x: event.clientX, y: event.clientY, last: event.clientX, time: event.timeStamp, speed: 0, shift: 0, pages: new Map(), active: false };
    });
    node.addEventListener("pointermove", (event) => {
        if (!swipe || event.pointerId !== swipe.id) return;
        const dx = event.clientX - swipe.x;
        if (!swipe.active) {
            const dy = event.clientY - swipe.y;
            if (gestureActive() || Math.hypot(dx, dy) > 12 && Math.abs(dx) < Math.abs(dy) * 1.2) swipe = null; // a range, or a scroll
            if (!swipe || Math.abs(dx) <= 12) return;
            swipe.active = true;
            swipe.x = event.clientX; // start from here, without a jump
            node.classList.add("paging");
            node.setPointerCapture(swipe.id);
            swipe.shift = 0;
        } else swipe.shift = dx;
        const passed = Math.max(event.timeStamp - swipe.time, 1);
        swipe.speed = swipe.speed * 0.4 + (event.clientX - swipe.last) / passed * 0.6;
        swipe.last = event.clientX;
        swipe.time = event.timeStamp;
        show((swipe.shift || dx) < 0 ? 1 : -1);
        track.style.translate = `${swipe.shift}px 0`;
    });
    node.addEventListener("pointerup", finish);
    node.addEventListener("pointercancel", finish);
}

const REVEAL = 66; // the delete button beside a row and the gap before it (.cal-card-behind)
const FLICK = 0.35; // px per ms: fast enough to open or close a row however short
const HOLD_MS = 350;
const EDGE = 44; // this close to the edge of a list, dragging scrolls it

function setShift(row, x) {
    row.classList.toggle("swiped", x !== 0);
    row.style.setProperty("--shift", `${x}px`);
}

// past its place a row follows with more and more resistance
function heldBack(x) {
    return x < -REVEAL ? -REVEAL - (-REVEAL - x) * 0.25 : Math.min(x, 0);
}

export function closeRows() {
    for (const row of document.querySelectorAll(".swiped")) setShift(row, 0);
}

// Touching anything else closes an open row, wherever that is. Not in a dialog over
// it: that asks about this row, which stays open until there is an answer.
document.addEventListener("pointerdown", (event) => {
    const dialog = event.target.closest?.("dialog");
    for (const row of document.querySelectorAll(".swiped")) {
        if (!row.contains(event.target) && (!dialog || dialog.contains(row))) setShift(row, 0);
    }
}, true);

// Rows in a list: swipe left to reveal the button beside a row ([data-swipe]) with
// a finger, the mouse or two fingers on a touchpad; hold (with a mouse: drag up or
// down) to reorder rows that have [data-sort].
// onDrop(keys) gets the data-sort values in their new order.
export function rowGestures(list, onDrop) {
    let press = null;

    // Positions while sorting are measured inside the list, where neither scrolling
    // nor a running animation changes them.
    const topOf = (row) => row.offsetTop - (row.offsetParent === list ? 0 : list.offsetTop);
    const inList = (y) => y - list.getBoundingClientRect().top + list.scrollTop;
    const lift = () => {
        press.mode = "sort";
        press.grab = inList(press.y) - topOf(press.row);
        press.at = press.y;
        press.scroller = list.closest("[data-scroll]");
        press.lowest = press.scroller ? press.scroller.scrollHeight - press.scroller.clientHeight : 0; // before the row sticks out
        const rows = [...list.children].filter((node) => node.matches("[data-sort], [data-swipe]"));
        press.end = Math.max(...rows.map((row) => topOf(row) + row.offsetHeight)) - press.row.offsetHeight;
        press.row.classList.add("lifted");
        list.classList.add("sorting");
        list.setPointerCapture(press.id);
        if (press.touch) navigator.vibrate?.(10);
        press.frame = requestAnimationFrame(scrollAtEdge);
    };
    // Puts the row under the finger and makes room for it among the others.
    const place = () => {
        const { row } = press;
        const top = Math.min(Math.max(inList(press.at) - press.grab, topOf(list.firstElementChild) - 10), press.end + 10);
        const bottom = top + row.offsetHeight;
        const others = [...list.querySelectorAll("[data-sort]")].filter((other) => other !== row);
        const middle = (other) => topOf(other) + other.offsetHeight / 2;
        const isAfter = (other) => Boolean(row.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING);
        // half way over another row is enough to trade places with it
        const passed = () => others.find((other) => (isAfter(other) ? bottom > middle(other) : top < middle(other)));
        if (passed()) {
            slideRows(others, () => {
                for (let other = passed(); other; other = passed()) {
                    if (isAfter(other)) other.after(row);
                    else other.before(row);
                }
            });
            press.moved = true;
            if (press.touch) navigator.vibrate?.(5);
        }
        press.shiftY = top - topOf(row);
        row.style.translate = `0 ${press.shiftY}px`;
    };
    // A long list scrolls while the row is held near its top or bottom edge.
    const scrollAtEdge = () => {
        if (press?.mode !== "sort") return;
        const { scroller } = press;
        if (scroller) {
            const box = scroller.getBoundingClientRect();
            const over = Math.max(press.at - (box.bottom - EDGE), 0) - Math.max(box.top + EDGE - press.at, 0);
            const before = scroller.scrollTop;
            scroller.scrollTop = Math.min(before + Math.max(Math.min(over / 4, 12), -12), Math.max(press.lowest, before));
            if (scroller.scrollTop !== before) place();
        }
        press.frame = requestAnimationFrame(scrollAtEdge);
    };

    list.addEventListener("pointerdown", (event) => {
        const row = event.target.closest("[data-swipe], [data-sort]");
        if (!row || !event.isPrimary || event.button > 0 || event.target.closest("[data-behind], input")) return;
        press = {
            row, id: event.pointerId, x: event.clientX, y: event.clientY, mode: null,
            touch: event.pointerType !== "mouse", last: event.clientX, time: event.timeStamp, speed: 0,
            open: row.classList.contains("swiped"),
            sorts: "sort" in row.dataset
        };
        if (press.sorts && press.touch && !press.open) press.timer = setTimeout(() => press && !press.mode && lift(), HOLD_MS);
    });

    list.addEventListener("pointermove", (event) => {
        if (!press || event.pointerId !== press.id) return;
        const dx = event.clientX - press.x;
        const dy = event.clientY - press.y;
        if (!press.mode) {
            if (Math.hypot(dx, dy) < 8) return;
            clearTimeout(press.timer);
            if ("swipe" in press.row.dataset && Math.abs(dx) > Math.abs(dy)) {
                press.mode = "swipe";
                press.row.classList.add("swiping"); // no transition: stay with the finger
                list.setPointerCapture(press.id);
            } else if (!press.touch && press.sorts && !press.open) lift();
            else {
                press = null;
                return;
            }
        }
        if (press.mode === "swipe") {
            const from = press.open ? -REVEAL : 0;
            const passed = Math.max(event.timeStamp - press.time, 1);
            const speed = (event.clientX - press.last) / passed;
            press.speed = press.speed ? press.speed * 0.4 + speed * 0.6 : speed; // a flick may be a single move
            press.last = event.clientX;
            press.time = event.timeStamp;
            press.shift = heldBack(from + dx);
            setShift(press.row, press.shift);
            return;
        }
        press.at = event.clientY;
        place();
    });

    const end = (event) => {
        if (!press || event.pointerId !== press.id) return;
        clearTimeout(press.timer);
        cancelAnimationFrame(press.frame);
        const { row, mode, shift, shiftY = 0, moved, open } = press;
        // not when it was taken away or had stopped before letting go
        const speed = event.type === "pointerup" && event.timeStamp - press.time < 80 ? press.speed : 0;
        press = null;
        if (mode) swallowClick(list);
        row.classList.remove("swiping");
        if (mode === "swipe") setShift(row, (Math.abs(speed) > FLICK ? speed < 0 : shift < -REVEAL / 2) ? -REVEAL : 0);
        else if (mode === "sort") {
            row.classList.remove("lifted");
            list.classList.remove("sorting");
            row.style.translate = "";
            if (!calm()) {
                settle(row);
                row.animate([{ translate: `0 ${shiftY}px` }, { translate: "0 0" }], { duration: 220, easing: EASE });
            }
            if (moved) onDrop([...list.querySelectorAll("[data-sort]")].map((node) => node.dataset.sort));
        } else if (open && event.type === "pointerup" && !event.target.closest("[data-behind]")) {
            setShift(row, 0);
            swallowClick(list);
        }
    };
    list.addEventListener("pointerup", end);
    list.addEventListener("pointercancel", end);
    // Two fingers on a touchpad arrive as a sideways wheel, without a beginning or end.
    let wheel = null;
    list.addEventListener("wheel", (event) => {
        const row = event.target.closest("[data-swipe]");
        if (!row || press || event.ctrlKey || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
        event.preventDefault(); // the browser would go back a page
        if (wheel?.row !== row) {
            for (const other of document.querySelectorAll(".swiped")) if (other !== row) setShift(other, 0);
            wheel = { row, x: row.classList.contains("swiped") ? -REVEAL : 0 };
        }
        clearTimeout(wheel.timer);
        wheel.x = Math.min(Math.max(wheel.x - event.deltaX, -REVEAL * 1.6), 0);
        row.classList.add("swiping");
        setShift(row, heldBack(wheel.x));
        wheel.timer = setTimeout(() => {
            row.classList.remove("swiping");
            setShift(row, wheel.x < -REVEAL / 2 ? -REVEAL : 0);
            wheel = null;
        }, 110);
    }, { passive: false });
    // once a row is lifted the page must not scroll under it
    list.addEventListener("touchmove", (event) => {
        if (press?.mode === "sort") event.preventDefault();
    }, { passive: false });
    list.addEventListener("contextmenu", (event) => {
        if (press?.touch) event.preventDefault();
    });
}

// The day under the pointer; chips may lie over it.
function dayAt(grid, event) {
    const cell = document.elementsFromPoint(event.clientX, event.clientY).find((node) => node.matches("[data-day]") && grid.contains(node));
    return cell ? Number(cell.dataset.day) : null;
}

function paintDays(grid, from, to) {
    for (const cell of grid.querySelectorAll("[data-day]")) {
        const day = Number(cell.dataset.day);
        cell.classList.toggle("picked", day >= from && day <= to);
        cell.classList.toggle("picked-first", day === from);
        cell.classList.toggle("picked-last", day === to);
    }
}

// Mouse only: press a chip ([data-chip]) to open it, drag one that has [data-from]
// and [data-to] (its first and last day) to other days. onOpen(key, day) gets the day
// it was pressed on; onMove(key, days).
export function chipGestures(grid, { onOpen, onMove }) {
    let press = null;
    const onKey = (event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        stop();
        swallowClick(grid);
    };
    const stop = () => {
        press?.ghost?.remove();
        press?.chip.classList.remove("lifting");
        press = null;
        grid.classList.remove("picking", "moving");
        paintDays(grid, NaN, NaN);
        document.removeEventListener("keydown", onKey, true);
    };

    grid.addEventListener("pointerdown", (event) => {
        const chip = event.target.closest("[data-chip]");
        if (!chip || event.pointerType !== "mouse" || event.button > 0) return;
        press = { id: event.pointerId, chip, x: event.clientX, y: event.clientY, day: dayAt(grid, event), by: 0, ghost: null };
    });
    grid.addEventListener("pointermove", (event) => {
        if (!press || event.pointerId !== press.id) return;
        if (event.buttons === 0) { // let go outside the window
            stop();
            return;
        }
        const { chip } = press;
        const dx = event.clientX - press.x;
        const dy = event.clientY - press.y;
        if (!press.ghost) {
            if (Math.hypot(dx, dy) < 5 || !chip.dataset.from || press.day === null) return;
            const box = chip.getBoundingClientRect();
            press.ghost = chip.cloneNode(true);
            press.ghost.classList.add("cal-chip-ghost");
            for (const name of ["data-chip", "data-move"]) press.ghost.removeAttribute(name);
            Object.assign(press.ghost.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`, lineHeight: `${box.height}px` });
            document.body.append(press.ghost);
            chip.classList.add("lifting");
            grid.classList.add("picking", "moving");
            grid.setPointerCapture(press.id);
            document.addEventListener("keydown", onKey, true);
        }
        press.ghost.style.translate = `${dx}px ${dy}px`;
        const day = dayAt(grid, event);
        if (day !== null) press.by = day - press.day;
        paintDays(grid, Number(chip.dataset.from) + press.by, Number(chip.dataset.to) + press.by);
    });
    grid.addEventListener("pointerup", (event) => {
        if (!press || event.pointerId !== press.id) return;
        const { chip, ghost, by } = press;
        const drop = ghost?.getBoundingClientRect();
        stop();
        if (!ghost) return;
        swallowClick(grid);
        if (!by) return;
        // the redraw slides the chip on from where it was let go
        const home = chip.getBoundingClientRect();
        chip.style.translate = `${drop.left - home.left}px ${drop.top - home.top}px`;
        onMove(chip.dataset.chip, by);
    });
    grid.addEventListener("pointercancel", () => press && stop());
    grid.addEventListener("click", (event) => {
        const chip = event.target.closest("[data-chip]");
        if (chip) onOpen(chip.dataset.chip, dayAt(grid, event));
    });
}

const RANGE_HOLD_MS = 220;
const STILL_MS = 380; // and this much longer without moving is a long press

// Drag across the [data-day] cells of a month to pick a range of days. A mouse
// starts at once; a finger holds a moment first, because a quick swipe turns the
// month. onPick(from, to) for two or more days, onHold(day) for a finger that stayed
// on one: when it lifts, or by itself if it keeps still.
export function dayRange(grid, { onPick, onHold }) {
    let press = null;

    const paint = (from, to) => paintDays(grid, from, to);
    const reach = (day) => {
        if (day !== press.from) clearTimeout(press.still);
        press.to = day;
        paint(Math.min(press.from, day), Math.max(press.from, day));
    };
    const begin = () => {
        if (!grid.isConnected || gestureActive()) { // redrawn, or swiped, while the finger was waiting
            press = null;
            return;
        }
        press.active = true;
        grid.classList.add("picking");
        grid.setPointerCapture(press.id);
        if (press.touch) navigator.vibrate?.(10);
        reach(press.from);
        if (press.touch) {
            press.still = setTimeout(() => {
                const day = press.from;
                stop();
                onHold(day);
            }, STILL_MS);
        }
    };
    const stop = () => {
        clearTimeout(press?.timer);
        clearTimeout(press?.still);
        press = null;
        grid.classList.remove("picking");
        paint(NaN, NaN);
    };

    grid.addEventListener("pointerdown", (event) => {
        if (press) stop(); // a second finger
        const cell = event.target.closest("[data-day]");
        if (!cell || !event.isPrimary || event.button > 0) return;
        const day = Number(cell.dataset.day);
        press = { id: event.pointerId, x: event.clientX, y: event.clientY, from: day, to: day, touch: event.pointerType !== "mouse", active: false };
        if (press.touch) press.timer = setTimeout(begin, RANGE_HOLD_MS);
    });
    grid.addEventListener("pointermove", (event) => {
        if (!press || event.pointerId !== press.id) return;
        if (!press.touch && event.buttons === 0) { // let go outside the window
            stop();
            return;
        }
        if (!press.active && press.touch) {
            if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) stop();
            return;
        }
        const day = dayAt(grid, event);
        if (day === null || day === press.to) return;
        if (!press.active) begin();
        if (press) reach(day);
    });
    grid.addEventListener("pointerup", (event) => {
        if (!press || event.pointerId !== press.id) return;
        const { active, from, to, touch } = press;
        stop();
        if (!active) return;
        event.stopPropagation(); // not a swipe
        swallowClick(grid);
        if (from !== to) onPick(Math.min(from, to), Math.max(from, to));
        else if (touch) onHold(from);
    });
    grid.addEventListener("pointercancel", () => press && stop());
    // once picking, the month must not scroll under the finger
    grid.addEventListener("touchmove", (event) => {
        if (press?.active) event.preventDefault();
    }, { passive: false });
    grid.addEventListener("contextmenu", (event) => {
        if (press?.touch) event.preventDefault();
    });
}

// Something is under a finger or the mouse button: don't redraw now.
export function gestureActive() {
    return Boolean(document.querySelector(".lifted, .picking, .paging"));
}
