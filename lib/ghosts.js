// lib/ghosts.js — what a month shows while its entries are on their way: grey bars
// that hop from one place to another, and in the end become the entries.
//   drawGhosts(weeks, lanes)  the layer that lies over the weeks; the bars keep their
//                             places when the month is drawn again
//   catchGhosts()             before the entries are drawn: where the bars are now.
//                             Returns land(grid), to be called after
import { el } from "/lib/dom.js";
import { EASE, calm } from "/lib/motion.js";

const COUNT = 7;
const FIRST_HOP_MS = 120; // most waits are short: move at once
const HOP_MS = 190;

let bars = []; // { week, lane, from, span }
let layer = null;
let timer = null;

const random = (below) => Math.floor(Math.random() * below);

// Somewhere else, not on top of another bar.
function place(weeks, lanes, others) {
    let spot;
    for (let tries = 0; tries < 30; tries++) {
        const span = [1, 1, 1, 2, 2, 3][random(6)];
        spot = { week: random(weeks), lane: random(lanes), from: random(8 - span), span };
        const { week, lane, from } = spot;
        if (!others.some((bar) => bar.week === week && bar.lane === lane && bar.from <= from + span && from <= bar.from + bar.span)) break;
    }
    return spot;
}

function put(node, bar) {
    for (const [name, value] of Object.entries(bar)) node.style.setProperty(`--${name}`, value);
}

function hop(weeks, lanes, last = -1) {
    if (!layer?.isConnected) return; // the entries are here
    const index = (last + 1 + random(COUNT - 1)) % COUNT; // never the same one twice
    bars[index] = place(weeks, lanes, bars);
    put(layer.children[index], bars[index]);
    timer = setTimeout(hop, HOP_MS, weeks, lanes, index);
}

export function drawGhosts(weeks, lanes) {
    clearTimeout(timer);
    const fits = (bar) => bar.week < weeks && bar.lane < lanes;
    if (!layer?.isConnected || !bars.every(fits)) { // a new wait
        bars = [];
        while (bars.length < COUNT) bars.push(place(weeks, lanes, bars));
    }
    layer = el("div", { class: "cal-ghosts", "aria-hidden": "true", style: `--weeks:${weeks}` }, bars.map((bar) => {
        const node = el("i");
        put(node, bar);
        return node;
    }));
    if (!calm()) timer = setTimeout(hop, FIRST_HOP_MS, weeks, lanes);
    return layer;
}

const FLY_MS = 420;
const SHOW_MS = 180; // an entry over the bar that has arrived
const SPREAD_MS = 180; // from the first bar to the last

export function catchGhosts() {
    if (!layer?.isConnected || calm()) return () => {};
    const color = getComputedStyle(layer.firstElementChild).backgroundColor;
    const starts = [...layer.children].map((bar) => bar.getBoundingClientRect());
    return (grid) => land(grid, starts, color);
}

// Every bar flies to the nearest entry. More entries than bars: the bars split up;
// fewer: those left over fade away where they are.
function land(grid, starts, color) {
    const base = grid.getBoundingClientRect();
    const chips = [...grid.querySelectorAll(".cal-chip")];
    const boxes = chips.map((chip) => chip.getBoundingClientRect());
    const far = (a, b) => Math.hypot(a.left - b.left, a.top - b.top);
    const nearest = (box, list) => list.reduce((best, other) => (far(box, other) < far(box, best) ? other : best));
    const from = new Map(); // entry -> the bar it comes from
    const spare = [];
    for (const start of starts) {
        const free = boxes.filter((box) => !from.has(box));
        if (free.length) from.set(nearest(start, free), start);
        else spare.push(start);
    }
    for (const box of boxes) if (!from.has(box)) from.set(box, nearest(box, starts));

    const flight = el("div", { class: "cal-ghosts landing", "aria-hidden": "true" });
    const at = (box) => ({ left: `${box.left - base.left}px`, top: `${box.top - base.top}px`, width: `${box.width}px`, height: `${box.height}px` });
    const bar = (box) => {
        const node = el("i");
        Object.assign(node.style, at(box));
        flight.append(node);
        return node;
    };
    grid.prepend(flight); // under the entries
    chips.forEach((chip, index) => {
        const { backgroundColor, opacity } = getComputedStyle(chip);
        const delay = SPREAD_MS * index / chips.length;
        const box = boxes[index];
        const node = bar(from.get(box));
        node.animate([
            { ...at(from.get(box)), backgroundColor: color, opacity: 1 },
            { ...at(box), backgroundColor, opacity }
        ], { duration: FLY_MS, delay, easing: EASE, fill: "both" });
        // see-through entries (of the month next door) would be darker over their bar
        if (opacity < 1) node.animate([{ opacity: 0 }], { duration: SHOW_MS, delay: delay + FLY_MS - 60, fill: "forwards" });
        chip.animate([{ opacity: 0, offset: 0 }], { duration: SHOW_MS, delay: delay + FLY_MS - 60, fill: "backwards" });
    });
    spare.forEach((start, index) => bar(start).animate([{ opacity: 1, scale: 1 }, { opacity: 0, scale: 0.7 }], {
        duration: 260, delay: index * 45, easing: "ease-in", fill: "both"
    }));
    for (const more of grid.querySelectorAll(".cal-more")) more.animate([{ opacity: 0, offset: 0 }], { duration: SHOW_MS, delay: FLY_MS, fill: "backwards" });
    setTimeout(() => flight.remove(), SPREAD_MS + FLY_MS + SHOW_MS + 100);
}
