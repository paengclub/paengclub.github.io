// features/calendar-side.js — the left column of 캘린더 on wide screens (1200px and
// up): whose calendar, which categories, and the lists that open in the right
// panel. Only markup; features/calendar.js passes in what to show and what to do.
// Exports drawSide.
import { avatar, icon } from "/features/calendar-forms.js";
import { el } from "/lib/dom.js";

function head(title, action = null) {
    return el("header", {}, [el("h2", { text: title }), action]);
}

// A title that folds what is under it away. count says how much that is.
function foldHead(title, { folded, count, run }, action) {
    return el("header", {}, [
        el("button", { type: "button", class: `cal-side-fold${folded ? " folded" : ""}`, "aria-expanded": String(!folded), "data-focus": `fold-${title}`, onclick: run }, [
            el("h2", { text: title }), folded ? el("small", { text: String(count) }) : null, icon("next", 13)
        ]), action
    ]);
}

function personRow({ id, name, color, open, active, run }, together) {
    return el("button", {
        type: "button", class: `cal-side-row${active ? " active" : ""}`, "aria-pressed": String(active), disabled: together && !open ? "" : null,
        style: together ? `--cat:${color}` : null, "data-focus": `side-${id}`, "data-watch": `side-${id}`, onclick: run
    }, [
        avatar(id, "tiny"), el("span", { text: name }),
        open ? (together ? el("i", { class: `cal-side-box${active ? " on" : ""}`, "data-watch": `side-box-${id}` }, [icon("check", 12)]) : null) : icon("lock", 14)
    ]);
}

function categoryRow({ row, run }) {
    return el("button", {
        type: "button", class: `cal-side-row${row.is_visible ? "" : " off"}`, role: "switch", "aria-checked": String(row.is_visible), style: `--cat:${row.color}`,
        title: row.is_visible ? "달력에서 숨기기" : "달력에 표시하기", "data-focus": `cat-${row.id}`, "data-move": row.id, onclick: run
    }, [
        el("i", { class: `cal-side-box${row.is_visible ? " on" : ""}`, "data-watch": `cat-box-${row.id}` }, [icon("check", 12)]), el("span", { text: row.name })
    ]);
}

function listRow({ name, label, note, hint, active, alert, run }) {
    return el("button", {
        type: "button", class: `cal-side-row${active ? " active" : ""}`, "aria-pressed": String(active), title: hint || null,
        "data-focus": `list-${name}`, "data-watch": `list-${name}`, onclick: run
    }, [icon(name, 18), el("span", { text: label }), note ? el("small", { class: alert ? "alert" : "", text: String(note) }) : null]);
}

// people: { id, name, color, open, active, run }; onTogether null hides the switch;
// categories: { row, run } or null for someone else's calendar; folded: only their
// title, onFold turns that around;
// lists and settings: { name (an icon), label, note, hint, active, alert, run }.
export function drawSide({ people, together, onTogether, categories, folded, onFold, onEditCategories, lists, settings }) {
    const action = (label, run, active = false) => el("button", {
        type: "button", class: `text-action${active ? " on" : ""}`, "aria-pressed": active ? "true" : null, "data-focus": `side-${label}`, text: label, onclick: run
    });
    return el("nav", { class: "cal-side", "aria-label": "캘린더 메뉴", "data-keep": "side", "data-scene": "side" }, [
        el("section", {}, [
            head("캘린더", onTogether ? action(together ? "함께 보는 중" : "함께 보기", onTogether, together) : null),
            ...people.map((person) => personRow(person, together))
        ]),
        categories ? el("section", {}, [
            foldHead("카테고리", { folded, count: categories.length, run: onFold }, action("편집", onEditCategories)),
            ...(folded ? [] : categories.map(categoryRow))
        ]) : null,
        lists.length ? el("section", {}, [head("목록"), ...lists.map(listRow)]) : null,
        settings.length ? el("section", { class: "cal-side-foot" }, settings.map(listRow)) : null
    ]);
}
