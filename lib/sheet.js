// lib/sheet.js — modal sheets, menus, confirmations and toasts.
//
// One component, two shapes (style.css decides): a bottom sheet you can drag on
// phones, a centred card (or a menu next to its button) on wider screens. Each
// is a native <dialog>, so focus trapping, Esc and Android's back gesture come
// from the browser. The dialog itself covers the visible viewport and is
// transparent; .sheet-panel is what you see.
import { isPhone } from "/lib/device.js";
import { el } from "/lib/dom.js";
import { EASE, calm, remember } from "/lib/motion.js";

const stack = []; // open sheets, topmost last

// The on-screen keyboard shrinks the visual viewport but not the layout one, so
// sheets are laid out against the visual viewport or the keyboard covers them.
function fitViewport() {
    const view = window.visualViewport;
    if (!view || view.scale > 1.01) return; // zoomed in, not a keyboard
    document.documentElement.style.setProperty("--view-top", `${view.offsetTop}px`);
    document.documentElement.style.setProperty("--view-height", `${view.height}px`);
    const covered = document.documentElement.clientHeight - view.height;
    document.documentElement.style.setProperty("--keyboard", `${Math.max(covered - view.offsetTop, 0)}px`);
    document.documentElement.classList.toggle("keyboard", covered > 120);
}
window.visualViewport?.addEventListener("resize", fitViewport);
window.visualViewport?.addEventListener("scroll", fitViewport);

// iOS shows :active states only on pages that listen for touches.
document.addEventListener("touchstart", () => {}, { passive: true });

// Focus rings are for people who move with the keyboard. Browsers also draw them
// when a script moves the focus, which happens here on every redraw.
document.documentElement.classList.add("pointing");
document.addEventListener("pointerdown", () => document.documentElement.classList.add("pointing"), true);
document.addEventListener("keydown", (event) => {
    if (event.key === "Tab" || (event.key.startsWith("Arrow") && !event.target.matches("input, textarea, select"))) {
        document.documentElement.classList.remove("pointing");
    }
}, true);

// Elements that get rebuilt carry data-focus="some key"; after a rebuild the
// new element with the same key gets the focus back.
export function keepFocus(rebuild) {
    const active = document.activeElement;
    const key = active?.dataset?.focus;
    rebuild();
    if (active !== document.body && active?.isConnected) { // the same node was put back
        if (document.activeElement !== active) active.focus({ preventScroll: true });
        return;
    }
    if (key && !document.activeElement?.dataset?.focus) focusKey(key);
}

function focusKey(key) {
    document.querySelector(`[data-focus="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}

// draw(body, sheet) fills the sheet, and runs again on redrawSheets() so an open
// sheet follows data changes. guard() may veto closing (unsaved input).
// popup: a centred card on phones too, so nothing to drag. anchor: opens under that
// button on wide screens; beside: a small one next to that element everywhere.
export function openSheet({ label, className = "", draw, guard = null, onclose = null, anchor = null, popup = false, beside = null }) {
    const opener = document.activeElement;
    const openerKey = opener?.dataset?.focus;
    const body = el("div", { class: "sheet-body" });
    // Takes the first focus itself: on a button the browser would draw a ring there.
    const panel = el("div", { class: "sheet-panel", tabindex: "-1", autofocus: "" }, [el("div", { class: "sheet-grip", "aria-hidden": "true" }), body]);
    const dialog = el("dialog", { class: `sheet${popup ? " popup" : ""} ${className}`.trim(), "aria-label": label }, [panel]);
    let closed = false;
    let growing = null; // the running height animation

    const sheet = {
        dialog,
        body,
        redraw() {
            sheet.smooth(() => {
                const scroller = body.querySelector("[data-scroll]") || body;
                const top = scroller.scrollTop;
                keepFocus(() => draw(body, sheet));
                (body.querySelector("[data-scroll]") || body).scrollTop = top;
            });
        },
        // Runs change() and animates what it did, the sheet's own height included.
        smooth(change) {
            const before = panel.offsetHeight; // unlike its box, not scaled while it opens
            const play = remember(body);
            growing?.cancel();
            change();
            const after = panel.offsetHeight;
            play();
            if (calm() || closed || !before || Math.abs(after - before) < 1) return;
            dialog.classList.add("growing");
            const animation = panel.animate([{ height: `${before}px` }, { height: `${after}px` }], { duration: 220, easing: EASE });
            growing = animation;
            animation.finished.catch(() => {}).then(() => {
                if (growing !== animation) return;
                growing = null;
                dialog.classList.remove("growing");
            });
        },
        close(result) {
            if (closed) return;
            closed = true;
            stack.splice(stack.indexOf(sheet), 1);
            const wait = calm() ? 0 : isPhone() ? 180 : 120; // see .sheet.closing in style.css
            dialog.classList.add("closing");
            moveToast();
            const finish = () => {
                dialog.remove();
                if (stack.length === 0) document.documentElement.classList.remove("has-sheet", "had-bar");
                // only if nothing newer has taken the focus since
                if (document.activeElement === document.body) {
                    if (opener?.isConnected) opener.focus({ preventScroll: true });
                    else if (openerKey) focusKey(openerKey);
                }
            };
            if (wait) setTimeout(finish, wait);
            else finish();
            onclose?.(result);
        },
        async requestClose() {
            if (closed || (guard && !await guard())) return;
            sheet.close();
        }
    };

    dialog.addEventListener("cancel", (event) => {
        event.preventDefault();
        sheet.requestClose();
    });
    // the browser may close a dialog without asking (a second back gesture)
    dialog.addEventListener("close", () => sheet.close());
    let pressedOutside = false;
    const openedAt = performance.now(); // the second tap of a double tap must not close it again
    dialog.addEventListener("pointerdown", (event) => { pressedOutside = event.target === dialog && performance.now() - openedAt > 300; });
    dialog.addEventListener("click", (event) => {
        if (event.target === dialog && pressedOutside) sheet.requestClose();
    });
    if (!popup) dragSheet(sheet, panel);

    stack.push(sheet);
    draw(body, sheet);
    document.body.appendChild(dialog);
    const root = document.documentElement;
    // the page stops scrolling, but the room of its scroll bar stays
    if (stack.length === 1) root.classList.toggle("had-bar", window.innerWidth > root.clientWidth);
    root.classList.add("has-sheet");
    fitViewport();
    dialog.showModal();
    if (anchor) placeNear(panel, anchor);
    if (beside) placeBeside(panel, beside);
    moveToast();
    return sheet;
}

export function redrawSheets() {
    for (const sheet of [...stack]) sheet.redraw();
}

export function closeAllSheets() {
    for (const sheet of [...stack]) sheet.close();
}

export function sheetOpen() {
    return stack.length > 0;
}

function placeNear(panel, anchor) {
    const box = anchor.getBoundingClientRect();
    const width = panel.offsetWidth;
    const height = panel.offsetHeight;
    const near = box.left < window.innerWidth / 2 ? box.left : box.right - width;
    const left = Math.min(Math.max(near, 8), window.innerWidth - width - 8);
    const top = Math.min(box.bottom + 6, window.innerHeight - height - 8);
    panel.style.transformOrigin = `${Math.round(box.left + box.width / 2 - left)}px 0`; // grows out of its button
    panel.style.setProperty("--at-left", `${left}px`);
    panel.style.setProperty("--at-top", `${Math.max(top, 8)}px`);
}

// To the right of it, or to the left where there is no room.
function placeBeside(panel, node) {
    const box = node.getBoundingClientRect();
    const width = panel.offsetWidth;
    const right = box.right + 8 + width <= window.innerWidth - 8;
    const left = right ? box.right + 8 : Math.max(box.left - 8 - width, 8);
    const top = Math.min(Math.max(box.top + Math.min(box.height, 70) / 2 - panel.offsetHeight / 2, 8), window.innerHeight - panel.offsetHeight - 8);
    panel.classList.add(right ? "right" : "left");
    panel.style.transformOrigin = right ? "0 50%" : "100% 50%";
    panel.style.setProperty("--at-left", `${left}px`);
    panel.style.setProperty("--at-top", `${top}px`);
    panel.style.setProperty("--tip", `${Math.min(Math.max(box.top + Math.min(box.height, 70) / 2 - top, 16), panel.offsetHeight - 16)}px`);
}

// Phones: drag the grip or header down to close, up to open to full height.
function dragSheet(sheet, panel) {
    let start = null;
    panel.addEventListener("pointerdown", (event) => {
        if (!isPhone() || !event.isPrimary) return;
        if (!event.target.closest(".sheet-grip, [data-drag]") || event.target.closest("button, input, a, select")) return;
        start = { y: event.clientY, time: event.timeStamp };
        panel.setPointerCapture(event.pointerId);
        panel.style.transition = "none";
    });
    panel.addEventListener("pointermove", (event) => {
        if (start) panel.style.transform = `translateY(${Math.max(event.clientY - start.y, -24)}px)`;
    });
    const end = (event) => {
        if (!start) return;
        const moved = event.clientY - start.y;
        const speed = moved / Math.max(event.timeStamp - start.time, 1); // px per ms
        start = null;
        panel.style.transition = "";
        panel.style.transform = "";
        if (event.type === "pointercancel") return;
        const expanded = sheet.dialog.classList.contains("expanded");
        const scroller = sheet.body.querySelector("[data-scroll]") || sheet.body;
        if (moved < -30) sheet.dialog.classList.toggle("expanded", expanded || scroller.scrollHeight > scroller.clientHeight + 1);
        else if (moved > 200 || (moved > 60 && (!expanded || speed > 0.8))) sheet.requestClose();
        else if (moved > 60) sheet.dialog.classList.remove("expanded");
    };
    panel.addEventListener("pointerup", end);
    panel.addEventListener("pointercancel", end);
}

export function sheetHead(title, { left = null, right = null, sub = null } = {}) {
    return el("header", { class: "sheet-head", "data-drag": "" }, [
        el("div", { class: "sheet-head-side" }, [left]),
        el("div", { class: "sheet-head-title" }, [el("h2", { text: title }), sub]),
        el("div", { class: "sheet-head-side end" }, [right])
    ]);
}

export function closeButton(sheet) {
    return el("button", { class: "icon-button", type: "button", "aria-label": "닫기", text: "✕", onclick: () => sheet.requestClose() });
}

// One of a few choices, side by side. options: [[key, label], …]
export function segmented(options, value, onPick, label = "") {
    const at = options.findIndex(([key]) => key === value);
    // a new number of choices is a new scene: the thumb has nothing to slide from
    const row = el("div", {
        class: "cal-segment", role: "group", "aria-label": label || null, "data-scene": `segment-${label}-${options.length}`, style: `--count:${options.length};--at:${at}`
    }, [el("span", { class: "cal-segment-thumb", "data-move": "thumb" })]);
    for (const [key, text] of options) {
        row.appendChild(el("button", {
            type: "button", class: key === value ? "active" : "", "aria-pressed": String(key === value), "data-focus": `${label}-${key}`, "data-watch": `${label}-${key}`, text,
            onclick: () => onPick(key)
        }));
    }
    return row;
}

// items: { label, run, note, danger, active }. Falsy ones are skipped.
export function openMenu(anchor, label, items) {
    return openSheet({
        label,
        className: "sheet-menu",
        anchor,
        draw: (body, sheet) => body.replaceChildren(el("div", { class: "menu" }, items.filter(Boolean).map((item) => el("button", {
            type: "button",
            class: `${item.danger ? "danger" : ""}${item.active ? " active" : ""}`.trim(),
            onclick: () => {
                sheet.close();
                item.run();
            }
        }, [el("span", { text: item.label }), item.note ? el("small", { text: String(item.note) }) : null]))))
    });
}

// Resolves to the chosen value, or null when dismissed.
export function choose({ title, text = "", choices }) {
    return new Promise((resolve) => {
        openSheet({
            label: title,
            className: "sheet-choice",
            onclose: (value) => resolve(value ?? null),
            draw: (body, sheet) => body.replaceChildren(el("div", { class: "choice" }, [
                el("h2", { text: title }),
                text ? el("p", { text }) : null,
                el("div", { class: "choice-actions" }, [
                    ...choices.map((choice) => el("button", {
                        type: "button",
                        class: choice.danger ? "secondary-button danger" : "primary-button",
                        text: choice.label,
                        onclick: () => sheet.close(choice.value)
                    })),
                    el("button", { type: "button", class: "secondary-button", text: "취소", onclick: () => sheet.close() })
                ])
            ]))
        });
    });
}

export async function confirmSheet(title, action, { text = "", danger = true } = {}) {
    return await choose({ title, text, choices: [{ label: action, value: true, danger }] }) === true;
}

// --- toast ---

let toastNode = null;
let toastTimer = 0;

// Everything outside the top modal is inert, so the toast has to live in it.
function moveToast() {
    if (toastNode) (stack[stack.length - 1]?.dialog || document.body).appendChild(toastNode);
}

export function hideToast() {
    clearTimeout(toastTimer);
    const node = toastNode;
    toastNode = null;
    if (!node) return;
    node.classList.add("closing");
    setTimeout(() => node.remove(), calm() ? 0 : 140);
}

// stay: until it is used or replaced.
export function toast(message, { danger = false, action = "", run = null, stay = false } = {}) {
    hideToast();
    document.querySelector(".toast")?.remove(); // the new one takes its place
    toastNode = el("div", { class: `toast${danger ? " danger" : ""}`, role: "status" }, [
        el("span", { text: message }),
        run ? el("button", { type: "button", text: action, onclick: () => { hideToast(); run(); } }) : null
    ]);
    moveToast();
    if (!stay) toastTimer = setTimeout(hideToast, run ? 5000 : 3000);
}
