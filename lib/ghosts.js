// lib/ghosts.js — what a month shows while its entries are on their way: grey bars
// that hop from one place to another. drawGhosts(weeks, lanes) returns the layer that
// lies over the weeks; the bars keep their places when the month is drawn again.
import { el } from "/lib/dom.js";
import { calm } from "/lib/motion.js";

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
