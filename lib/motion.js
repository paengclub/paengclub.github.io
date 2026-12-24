// lib/motion.js — carries movement across redraws. The calendar rebuilds its DOM
// on every change, so CSS transitions never see an old and a new state. Instead:
//
//   const play = remember(root);   // before: where everything is
//   ...rebuild and restore scroll positions...
//   play();                        // after: animate from there
//
// Markup:
//   data-scene="…"  one view of something (a day's list, a month). Only things in
//                   a scene that was there before and after are animated one by
//                   one; a new scene with data-scene-in fades in as a whole.
//   data-move="…"   slides to its new place; fades in when new, out when gone.
//                   Don't nest these: a child would move twice.
//   data-calm       on a scene: everything takes a little longer
//   data-watch="…"  colours blend from the old look to the new one, and .changed
//                   is added when its data-state differs.
// Everything is skipped under prefers-reduced-motion.
//
// While something moves, nothing around it may notice. What fades out is no longer
// part of the page, so it lies in a layer of its own (.leaving-layer) that is cut to
// what can be seen: there it can't widen a list or the page (a scroll bar would
// flash up and everything next to it shift), nor count as a child in a selector.
// And a list that has room for its rows doesn't scroll while they are on their way.

export const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";
const MOVE_MS = 220;
const LEAVE_MS = 150;
const CALM_MOVE_MS = 340;
const CALM_LEAVE_MS = 240;
const MANY = 14; // more changes than this at once: fade the scene instead

const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");

export function calm() {
    return reduced.matches;
}

function sceneOf(node) {
    return node.closest("[data-scene]")?.dataset.scene;
}

function scenesIn(root) {
    const scenes = new Map([...root.querySelectorAll("[data-scene]")].map((node) => [node.dataset.scene, node]));
    if (root.dataset.scene) scenes.set(root.dataset.scene, root);
    return scenes;
}

function lookOf(node) {
    const { backgroundColor, color, boxShadow } = getComputedStyle(node);
    return { backgroundColor, color, boxShadow };
}

// (one keyframe with offset 0 runs from it to however the node looks by itself)
function fadeIn(node, currentTime = 0) {
    const animation = node.animate([{ opacity: 0, scale: 0.96, offset: 0 }], { duration: MOVE_MS, easing: EASE });
    animation.id = "enter";
    animation.currentTime = currentTime;
}

function slideFrom(node, dx, dy, duration = MOVE_MS) {
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
    node.animate([{ translate: `${dx}px ${dy}px` }, { translate: "0 0" }], { duration, easing: EASE });
}

function scrollerOf(node) {
    for (let at = node; at && at !== document.body; at = at.parentElement) {
        if (/auto|scroll/.test(getComputedStyle(at).overflowY)) return at;
    }
    return null;
}

// Rows on their way up still reach below a list that is short enough by now, which
// would show a scroll bar for that moment.
const held = new WeakMap(); // list -> the timer that lets it scroll again
function holdBar(list) {
    if (!held.has(list) && list.scrollHeight > list.clientHeight) return;
    clearTimeout(held.get(list));
    list.style.overflowY = "hidden";
    held.set(list, setTimeout(() => {
        held.delete(list);
        list.style.overflowY = "";
    }, CALM_MOVE_MS + 40));
}

// height: what the list showed before, which a shrinking sheet still does for a moment.
function layerOver(scene, scroller, height = 0) {
    let host = scene;
    while (host.getClientRects().length === 0 && host.parentElement) host = host.parentElement; // hidden once it is empty
    if (getComputedStyle(host).position === "static") host.style.position = "relative";
    const layer = document.createElement("div");
    layer.className = "leaving-layer";
    layer.inert = true;
    host.append(layer);
    const seen = scroller?.getBoundingClientRect();
    const view = scroller
        ? { left: seen.left + scroller.clientLeft, top: seen.top + scroller.clientTop, width: scroller.clientWidth, height: Math.max(scroller.clientHeight, height) }
        : { left: 0, top: 0, width: document.documentElement.clientWidth, height: document.documentElement.clientHeight };
    const at = layer.getBoundingClientRect(); // still at 0 0 of its host
    Object.assign(layer.style, { left: `${view.left - at.left}px`, top: `${view.top - at.top}px`, width: `${view.width}px`, height: `${view.height}px` });
    return layer;
}

// The row that was just dropped keeps its shadow while it lands.
export function settle(node) {
    node.classList.add("settling");
    setTimeout(() => node.classList.remove("settling"), MOVE_MS + 40);
}

// The old node itself fades out, laid over the place it had.
function leave(node, box, scene, scroller, height) {
    for (const name of ["data-move", "data-focus", "data-sort", "data-swipe", "data-day"]) node.removeAttribute(name);
    node.classList.add("leaving");
    const layer = layerOver(scene, scroller, height);
    const at = layer.getBoundingClientRect();
    Object.assign(node.style, { position: "absolute", margin: "0", left: `${box.left - at.left}px`, top: `${box.top - at.top}px`, width: `${box.width}px`, height: `${box.height}px` });
    layer.append(node);
    const swiped = node.classList.contains("swiped");
    if (swiped) { // slides shut on its way out (lib/gestures.js)
        for (const part of node.children) getComputedStyle(part).transform; // read, so that the transition starts here
        node.classList.remove("swiped");
        node.style.setProperty("--shift", "0px");
    }
    node.animate([{ opacity: 0, scale: 0.96, offset: 1 }], { duration: swiped || "calm" in scene.dataset ? CALM_LEAVE_MS : LEAVE_MS, easing: "ease-in", fill: "forwards" })
        .finished.catch(() => {}).then(() => layer.remove());
}

export function remember(root) {
    if (calm()) return () => {};
    const scenes = scenesIn(root);
    const origin = root.getBoundingClientRect(); // a centred sheet moves when it grows
    const moving = new Map();
    for (const node of root.querySelectorAll("[data-move]")) {
        const scene = sceneOf(node);
        moving.set(`${scene}/${node.dataset.move}`, {
            node, scene, box: node.getBoundingClientRect(),
            entering: node.getAnimations().find((animation) => animation.id === "enter")?.currentTime,
            settling: node.classList.contains("settling")
        });
    }
    const watched = new Map([...root.querySelectorAll("[data-watch]")]
        .map((node) => [node.dataset.watch, { state: node.dataset.state, look: lookOf(node) }]));
    const leaving = [...root.querySelectorAll(".leaving-layer")].map((node) => ({ node, scene: sceneOf(node) }));
    const heights = new Map([...scenes.values()].map(scrollerOf).filter(Boolean).map((list) => [list, list.clientHeight]));

    return () => {
        const now = scenesIn(root);
        const base = root.getBoundingClientRect();
        const dx = base.left - origin.left;
        const dy = base.top - origin.top;
        const fresh = [];
        const slides = [];
        const looks = [];
        // read everything first, then start animations
        for (const node of root.querySelectorAll("[data-move]")) {
            const scene = sceneOf(node);
            if (!scenes.has(scene)) continue;
            const old = moving.get(`${scene}/${node.dataset.move}`);
            if (!old) {
                fresh.push({ node, scene });
                continue;
            }
            moving.delete(`${scene}/${node.dataset.move}`);
            const box = node.getBoundingClientRect();
            slides.push({ node, old, dx: old.box.left + dx - box.left, dy: old.box.top + dy - box.top });
        }
        for (const node of root.querySelectorAll("[data-watch]")) {
            const old = watched.get(node.dataset.watch);
            if (!old) continue;
            const look = lookOf(node);
            looks.push({ node, old, differs: Object.keys(look).some((key) => look[key] !== old.look[key]) });
        }
        const gone = [...moving.values()].filter((old) => old.box.width && scenes.has(old.scene) && now.has(old.scene));

        const changes = new Map();
        for (const { scene } of [...fresh, ...gone]) changes.set(scene, (changes.get(scene) || 0) + 1);
        const crowded = (scene) => changes.get(scene) > MANY;
        const scrollers = new Map([...new Set([...changes.keys(), ...slides.map(({ old }) => old.scene)])].map((scene) => [scene, scrollerOf(now.get(scene))]));
        for (const list of new Set(scrollers.values())) if (list) holdBar(list);

        // a whole list only fades: scaling something that large looks like a jolt
        for (const [scene] of changes) if (crowded(scene)) now.get(scene).animate([{ opacity: 0, offset: 0 }], { duration: MOVE_MS, easing: EASE });
        for (const { node, scene } of fresh) if (!crowded(scene)) fadeIn(node);
        for (const { node, box, scene } of gone) {
            if (crowded(scene)) continue;
            const list = scrollers.get(scene);
            leave(node, new DOMRect(box.left + dx, box.top + dy, box.width, box.height), now.get(scene), list, heights.get(list));
        }
        for (const { node, old, dx: left, dy: top } of slides) {
            if (crowded(old.scene)) continue;
            slideFrom(node, left, top, "calm" in now.get(old.scene).dataset ? CALM_MOVE_MS : MOVE_MS);
            if (old.entering !== undefined) fadeIn(node, old.entering);
            if (old.settling) settle(node);
        }
        for (const { node, old, differs } of looks) {
            if (differs) node.animate([{ ...old.look, offset: 0 }], { duration: 160, easing: "ease-out" });
            if (old.state !== node.dataset.state) node.classList.add("changed");
        }
        for (const { node, scene } of leaving) now.get(scene)?.append(node); // still fading
        if (scenes.size) {
            for (const [name, node] of now) {
                if ("sceneIn" in node.dataset && !scenes.has(name)) {
                    node.animate([{ opacity: 0, translate: "0 6px" }, { opacity: 1, translate: "0 0" }], { duration: 180, easing: EASE });
                }
            }
        }
    };
}

// Runs change(), which moves some of the nodes, and slides them to their places.
export function slideRows(nodes, change) {
    if (calm()) {
        change();
        return;
    }
    const before = nodes.map((node) => node.getBoundingClientRect().top);
    change();
    for (const node of nodes) for (const animation of node.getAnimations()) if (animation.id === "") animation.cancel();
    const after = nodes.map((node) => node.getBoundingClientRect().top);
    nodes.forEach((node, index) => slideFrom(node, 0, before[index] - after[index]));
}
