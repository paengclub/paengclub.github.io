// features/page.js — the frame around every page but 캘린더, made to look like it:
// one white card with a title row, on phones the whole screen with a way back to
// 전체. Its colours are the calendar's (--cal-*, see .site-page in style.css).
// Exports page, chips, face, redraw, loginHint.
import { openPage } from "/app.js";
import { signInWithGoogle } from "/features/auth.js";
import { icon } from "/features/calendar-forms.js";
import { el } from "/lib/dom.js";
import { remember } from "/lib/motion.js";
import { keepFocus } from "/lib/sheet.js";

// actions: buttons at the right of the title. back: where the phones' arrow leads.
export function page(title, { actions = [], note = "", className = "", back = () => openPage(15) } = {}, children = []) {
    return el("section", { class: `page-shell site-page ${className}`.trim() }, [
        el("div", { class: "page-frame" }, [
            el("header", { class: "page-head" }, [
                el("button", { type: "button", class: "icon-button page-back", "aria-label": "뒤로", onclick: back }, [icon("back", 24)]),
                el("h1", { text: title }),
                note ? el("small", { text: note }) : null,
                el("div", { class: "page-actions" }, actions)
            ]),
            ...children
        ])
    ]);
}

// People (or other things) to choose from, like the calendar's row of people.
// items: { key, label, avatar, active, color, note, run }. color: the chosen look.
export function chips(label, items) {
    return el("div", { class: "cal-people", role: "group", "aria-label": label }, items.map((item) => el("button", {
        type: "button", class: `cal-person${item.active ? " active" : ""}${item.avatar ? "" : " plain"}`, style: item.color ? `--cat:${item.color}` : null,
        "aria-pressed": String(Boolean(item.active)), "data-focus": `chip-${item.key}`, "data-watch": `chip-${item.key}`, onclick: item.run
    }, [item.avatar || null, el("span", { text: item.label }), item.note ? el("small", { text: item.note }) : null])));
}

export function face(url, name) {
    return url ? el("img", { class: "cal-avatar", referrerpolicy: "no-referrer", src: url, alt: "" })
        : el("span", { class: "cal-avatar", "aria-hidden": "true", text: [...(name || "?").trim()][0]?.toUpperCase() || "?" });
}

// Rebuilds a part of the page: the focus stays, and what is marked for lib/motion.js
// (the thumb of a segment, a chip's colours) moves from its old place.
export function redraw(root, change) {
    const play = remember(root);
    const row = root.querySelector(".cal-people")?.scrollLeft;
    keepFocus(change);
    const now = root.querySelector(".cal-people");
    if (row && now) now.scrollLeft = row;
    play();
}

export function loginHint(text) {
    return el("div", { class: "page-hint" }, [
        el("span", { text }),
        el("button", { type: "button", class: "secondary-button compact", text: "구글로 로그인", onclick: signInWithGoogle })
    ]);
}
