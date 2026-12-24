// lib/gestures.js — touch gestures built on pointer events. The elements need
// `touch-action: pan-y` in CSS: the browser keeps vertical scrolling, and
// horizontal movement comes here.
import { canCarry, paintDays, pickUp } from "/lib/carry.js";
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
// down) to reorder rows that have [data-sort]. One with [data-carry] can also be
// taken out of its panel to a day of the month ([data-grab] is its day here).
// onDrop(keys) gets the data-sort values in their new order.
export function rowGestures(list, onDrop) {
    let press = null;

    // Positions while sorting are measured inside the list, where neither scrolling
    // nor a running animation changes them.
    const topOf = (row) => row.offsetTop - (row.offsetParent === list ? 0 : list.offsetTop);
    const inList = (y) => y - list.getBoundingClientRect().top + list.scrollTop;
    const lift = () => {
        press.next = press.row.nextElementSibling;
        if (!press.sorts) { // has a place of its own: it can only be taken away
            press.mode = "loose";
            press.row.classList.add("lifted");
            list.setPointerCapture(press.id);
            if (press.touch) navigator.vibrate?.(10);
            return;
        }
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

    // Out of the panel and over the month: from now on it is carried. A finger that
    // swipes may well end up outside, a mouse means it.
    const takeAway = (event) => {
        const { row, mode, touch } = press;
        const panel = list.closest(".sheet-panel, .cal-panel");
        if (!row.dataset.carry || !panel || mode === "swipe" && touch || !canCarry()) return false;
        const box = panel.getBoundingClientRect();
        const { clientX: x, clientY: y } = event;
        if (x > box.left - 6 && x < box.right + 6 && y > box.top - 6 && y < box.bottom + 6) return false;
        const carry = pickUp({ key: row.dataset.carry, x, y, box: row.getBoundingClientRect(), day: Number(row.dataset.grab), touch });
        if (!carry) return false;
        cancelAnimationFrame(press.frame);
        row.classList.remove("lifted", "swiping");
        list.classList.remove("sorting");
        row.style.translate = "";
        setShift(row, 0);
        if (mode === "sort") list.insertBefore(row, press.next); // it didn't mean to sort
        Object.assign(press, { mode: "carry", carry });
        return true;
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
        press.lifts = press.sorts || Boolean(row.dataset.carry) && canCarry() && Boolean(list.closest(".sheet-panel, .cal-panel"));
        if (press.lifts && press.touch && !press.open) press.timer = setTimeout(() => press && !press.mode && lift(), HOLD_MS);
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
            } else if (!press.touch && press.lifts && !press.open) lift();
            else {
                press = null;
                return;
            }
        }
        if (press.mode === "carry") {
            press.carry.move(event.clientX, event.clientY);
            return;
        }
        if (takeAway(event)) return;
        if (press.mode === "loose") {
            press.shiftX = dx;
            press.shiftY = dy;
            press.row.style.translate = `${dx}px ${dy}px`;
            return;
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
        const { row, mode, shift, shiftX = 0, shiftY = 0, moved, open, carry } = press;
        // not when it was taken away or had stopped before letting go
        const speed = event.type === "pointerup" && event.timeStamp - press.time < 80 ? press.speed : 0;
        press = null;
        if (mode) swallowClick(list);
        row.classList.remove("swiping");
        if (mode === "carry") {
            if (event.type === "pointerup") carry.drop();
            else carry.cancel();
        } else if (mode === "swipe") setShift(row, (Math.abs(speed) > FLICK ? speed < 0 : shift < -REVEAL / 2) ? -REVEAL : 0);
        else if (mode === "sort" || mode === "loose") {
            row.classList.remove("lifted");
            list.classList.remove("sorting");
            row.style.translate = "";
            if (!calm()) {
                settle(row);
                row.animate([{ translate: `${shiftX}px ${shiftY}px` }, { translate: "0 0" }], { duration: 220, easing: EASE });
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
        if (["sort", "loose", "carry"].includes(press?.mode)) event.preventDefault();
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

// Mouse only: press a chip ([data-chip]) to open it, or take one with [data-carry]
// to another day (lib/carry.js). onOpen(key, day) gets the day it was pressed on.
export function chipGestures(grid, { onOpen }) {
    let press = null;
    grid.addEventListener("pointerdown", (event) => {
        const chip = event.target.closest("[data-chip]");
        if (!chip || event.pointerType !== "mouse" || event.button > 0) return;
        press = { id: event.pointerId, chip, x: event.clientX, y: event.clientY, day: dayAt(grid, event), carry: null };
    });
    grid.addEventListener("pointermove", (event) => {
        if (!press || event.pointerId !== press.id) return;
        const { chip, x, y, day } = press;
        if (event.buttons === 0) { // let go outside the window
            press.carry?.cancel();
            press = null;
            return;
        }
        if (!press.carry) {
            if (Math.hypot(event.clientX - x, event.clientY - y) < 5 || !chip.dataset.carry || day === null) return;
            press.carry = pickUp({ key: chip.dataset.carry, x, y, box: chip.getBoundingClientRect(), day, touch: false });
            if (!press.carry) return;
            grid.setPointerCapture(press.id);
        }
        press.carry.move(event.clientX, event.clientY);
    });
    const end = (event) => {
        if (!press || event.pointerId !== press.id) return;
        const { carry } = press;
        press = null;
        if (!carry) return;
        swallowClick(grid);
        if (event.type === "pointerup") carry.drop();
        else carry.cancel();
    };
    grid.addEventListener("pointerup", end);
    grid.addEventListener("pointercancel", end);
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
// on one: when it lifts, or by itself if it keeps still. A finger that holds an entry
// ([data-carry]) picks that up instead.
export function dayRange(grid, { onPick, onHold }) {
    let press = null;

    const paint = (from, to) => paintDays(grid, from, to);
    // chips let touches through to the day, so by position; they are small: 2px more
    const chipAt = (x, y) => [...grid.querySelectorAll("[data-carry]")].find((chip) => {
        const box = chip.getBoundingClientRect();
        return x >= box.left && x <= box.right && y >= box.top - 2 && y <= box.bottom + 2;
    });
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
        const chip = press.touch && chipAt(press.x, press.y);
        if (chip) press.carry = pickUp({ key: chip.dataset.carry, x: press.x, y: press.y, box: chip.getBoundingClientRect(), day: press.from, touch: true });
        grid.setPointerCapture(press.id);
        if (press.carry) return;
        grid.classList.add("picking");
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
        const carried = press?.carry;
        press = null;
        if (carried) return; // cleans up by itself
        grid.classList.remove("picking");
        paint(NaN, NaN);
    };

    grid.addEventListener("pointerdown", (event) => {
        if (press) { // a second finger
            press.carry?.cancel();
            stop();
        }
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
        if (press.carry) {
            press.carry.move(event.clientX, event.clientY);
            return;
        }
        const day = dayAt(grid, event);
        if (day === null || day === press.to) return;
        if (!press.active) begin();
        if (press) reach(day);
    });
    grid.addEventListener("pointerup", (event) => {
        if (!press || event.pointerId !== press.id) return;
        const { active, from, to, touch, carry } = press;
        stop();
        if (!active) return;
        event.stopPropagation(); // not a swipe
        swallowClick(grid);
        if (carry) {
            carry.drop();
            return;
        }
        if (from !== to) onPick(Math.min(from, to), Math.max(from, to));
        else if (touch) onHold(from);
    });
    grid.addEventListener("pointercancel", () => {
        press?.carry?.cancel();
        if (press) stop();
    });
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
