// lib/pager.js — pages that follow a finger sideways, without saying whose: the finger
// on the month itself (swipePages in lib/gestures.js) or the other one, while the
// first carries an entry (lib/carry.js). track is what moves; page(1) / page(-1) makes
// the next / previous page, laid beside it meanwhile (see .cal-weeks.beside);
// onTurn(step) runs once that page has slid into place.
import { EASE, calm } from "/lib/motion.js";

const SLOWEST_MS = 260;
const GENTLE = "cubic-bezier(0.33, 0.6, 0.2, 1)"; // sets off more slowly than EASE
const pagers = new WeakMap(); // node -> its pager

export function pagerOf(node) {
    return pagers.get(node);
}

export function makePager(node, { track, page, onTurn }) {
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
    // Slides to the page of this step, or back with 0. turned: instead of onTurn;
    // slowest: ms, for a calmer slide than usual.
    const settle = async (step, turned = onTurn, slowest = SLOWEST_MS) => {
        const { shift, pages } = swipe;
        swipe = null;
        busy = true;
        const to = -step * track.clientWidth;
        if (!calm()) {
            const gentle = slowest > SLOWEST_MS;
            const duration = Math.min(Math.max(Math.abs(to - shift) / (570 / slowest), gentle ? slowest * 0.75 : 130), slowest);
            await track.animate([{ translate: `${shift}px 0` }, { translate: `${to}px 0` }], { duration, easing: gentle ? GENTLE : EASE, fill: "forwards" }).finished.catch(() => {});
        }
        busy = false;
        node.classList.remove("paging");
        if (step && node.isConnected) {
            turned(step);
            return;
        }
        for (const animation of track.getAnimations()) animation.cancel();
        track.style.translate = "";
        for (const beside of pages.values()) beside.remove();
    };
    const pager = {
        free: () => !busy && !swipe,
        start(x, time) {
            swipe = { x, last: x, time, speed: 0, shift: 0, pages: new Map() };
            node.classList.add("paging");
        },
        move(x, time) {
            const passed = Math.max(time - swipe.time, 1);
            swipe.speed = swipe.speed * 0.4 + (x - swipe.last) / passed * 0.6;
            swipe.last = x;
            swipe.time = time;
            swipe.shift = x - swipe.x;
            if (swipe.shift) show(swipe.shift < 0 ? 1 : -1);
            track.style.translate = `${swipe.shift}px 0`;
        },
        // Let go: on to the next page, or back when it was neither far nor quick.
        end(turned, slowest) {
            const { shift, speed } = swipe;
            const far = Math.abs(shift) > node.clientWidth * 0.35;
            const flick = Math.abs(speed) > 0.3 && speed * shift >= 0; // px per ms, and not on its way back
            const step = far || flick ? ((shift || speed) < 0 ? 1 : -1) : 0;
            if (step) show(step);
            return settle(step, turned, slowest);
        },
        cancel: () => settle(0),
        // Without a finger.
        go(step, turned, slowest) {
            pager.start(0, 0);
            show(step);
            return settle(step, turned, slowest);
        }
    };
    pagers.set(node, pager);
    return pager;
}
