// lib/gestures.js — touch gestures built on pointer events. The elements need
// `touch-action: pan-y` in CSS: the browser keeps vertical scrolling, and
// horizontal movement comes here.

// A click fires after the finger lifts; after a gesture it must not count.
function swallowClick(node) {
    const stop = (event) => {
        event.stopPropagation();
        event.preventDefault();
    };
    node.addEventListener("click", stop, { capture: true, once: true });
    setTimeout(() => node.removeEventListener("click", stop, { capture: true }), 60);
}

// onSwipe(1) for a swipe to the left (next), onSwipe(-1) to the right.
export function swipeable(node, onSwipe) {
    let start = null;
    node.addEventListener("pointerdown", (event) => {
        start = event.pointerType === "mouse" || !event.isPrimary ? null : { x: event.clientX, y: event.clientY };
    });
    node.addEventListener("pointercancel", () => { start = null; });
    node.addEventListener("pointerup", (event) => {
        if (!start) return;
        const dx = event.clientX - start.x;
        const dy = event.clientY - start.y;
        start = null;
        if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
        swallowClick(node);
        onSwipe(dx < 0 ? 1 : -1);
    });
}

const REVEAL = 76; // width of the delete button behind a row
const HOLD_MS = 350;

// Rows in a list: swipe left to reveal what is behind a row ([data-swipe]), and
// hold (or drag with a mouse) to reorder rows that have [data-sort].
// onDrop(keys) gets the data-sort values in their new order.
export function rowGestures(list, onDrop) {
    let press = null;

    const closeRows = (except) => {
        for (const row of list.querySelectorAll(".swiped")) if (row !== except) setShift(row, 0);
    };
    const setShift = (row, x) => {
        row.classList.toggle("swiped", x !== 0);
        row.style.setProperty("--shift", `${x}px`);
    };
    const lift = () => {
        press.mode = "sort";
        press.row.classList.add("lifted");
        list.setPointerCapture(press.id);
        if (press.touch) navigator.vibrate?.(10);
    };

    list.addEventListener("pointerdown", (event) => {
        const row = event.target.closest("[data-swipe], [data-sort]");
        closeRows(row);
        if (!row || !event.isPrimary || event.button > 0 || event.target.closest("[data-behind], input")) return;
        press = {
            row, id: event.pointerId, x: event.clientX, y: event.clientY, mode: null,
            touch: event.pointerType !== "mouse",
            open: row.classList.contains("swiped"),
            sorts: "sort" in row.dataset
        };
        if (press.sorts && press.touch) press.timer = setTimeout(() => press && !press.mode && lift(), HOLD_MS);
    });

    list.addEventListener("pointermove", (event) => {
        if (!press || event.pointerId !== press.id) return;
        const dx = event.clientX - press.x;
        const dy = event.clientY - press.y;
        if (!press.mode) {
            if (Math.hypot(dx, dy) < 8) return;
            clearTimeout(press.timer);
            if (press.touch && "swipe" in press.row.dataset && Math.abs(dx) > Math.abs(dy)) {
                press.mode = "swipe";
                list.setPointerCapture(press.id);
            } else if (!press.touch && press.sorts) lift();
            else {
                press = null;
                return;
            }
        }
        if (press.mode === "swipe") {
            const from = press.open ? -REVEAL : 0;
            press.shift = Math.min(Math.max(from + dx, -REVEAL * 1.3), 0);
            setShift(press.row, press.shift);
            return;
        }
        press.row.style.translate = `0 ${event.clientY - press.y}px`;
        const middle = event.clientY;
        for (const other of list.querySelectorAll("[data-sort]")) {
            if (other === press.row) continue;
            const box = other.getBoundingClientRect();
            const center = box.top + box.height / 2;
            const after = press.row.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING;
            if (after ? middle > center : middle < center) {
                const before = press.row.offsetTop;
                if (after) other.after(press.row);
                else other.before(press.row);
                press.y += press.row.offsetTop - before; // stay under the finger
                press.moved = true;
                press.row.style.translate = `0 ${event.clientY - press.y}px`;
                break;
            }
        }
    });

    const end = (event) => {
        if (!press || event.pointerId !== press.id) return;
        clearTimeout(press.timer);
        const { row, mode, shift, moved, open } = press;
        press = null;
        if (mode) swallowClick(list);
        if (mode === "swipe") setShift(row, shift < -REVEAL / 2 ? -REVEAL : 0);
        else if (mode === "sort") {
            row.classList.remove("lifted");
            row.style.translate = "";
            if (moved) onDrop([...list.querySelectorAll("[data-sort]")].map((node) => node.dataset.sort));
        } else if (open && event.type === "pointerup" && !event.target.closest("[data-behind]")) {
            setShift(row, 0);
            swallowClick(list);
        }
    };
    list.addEventListener("pointerup", end);
    list.addEventListener("pointercancel", end);
    // once a row is lifted the page must not scroll under it
    list.addEventListener("touchmove", (event) => {
        if (press?.mode === "sort") event.preventDefault();
    }, { passive: false });
    list.addEventListener("contextmenu", (event) => {
        if (press?.touch) event.preventDefault();
    });
}

const RANGE_HOLD_MS = 220;

// Drag across the [data-day] cells of a month to pick a range of days. A mouse
// starts at once; a finger holds a moment first, because a quick swipe turns the
// month. onPick(from, to) for two or more days, onTap(day) for a finger that held
// and lifted on the same day.
export function dayRange(grid, { onPick, onTap }) {
    let press = null;

    const dayAt = (event) => {
        const cell = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-day]");
        return cell && grid.contains(cell) ? Number(cell.dataset.day) : null;
    };
    const paint = (from, to) => {
        for (const cell of grid.querySelectorAll("[data-day]")) {
            const day = Number(cell.dataset.day);
            cell.classList.toggle("picked", day >= from && day <= to);
            cell.classList.toggle("picked-first", day === from);
            cell.classList.toggle("picked-last", day === to);
        }
    };
    const reach = (day) => {
        press.to = day;
        paint(Math.min(press.from, day), Math.max(press.from, day));
    };
    const begin = () => {
        if (!grid.isConnected) { // redrawn while the finger was waiting
            press = null;
            return;
        }
        press.active = true;
        grid.classList.add("picking");
        grid.setPointerCapture(press.id);
        if (press.touch) navigator.vibrate?.(10);
        reach(press.from);
    };
    const stop = () => {
        clearTimeout(press?.timer);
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
        const day = dayAt(event);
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
        else if (touch) onTap(from);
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
    return Boolean(document.querySelector(".lifted, .picking"));
}
