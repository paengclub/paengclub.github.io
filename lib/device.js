// lib/device.js — what kind of screen this is. Two layouts, chosen by the shape of
// the window and not by the device, so split view and small windows work too:
//   phone layout  bottom tabs and sheets: phones, tablets held upright, narrow windows
//   wide layout   month and day side by side: computers, tablets on their side,
//                 the largest tablets also upright
// style.css repeats these conditions word for word; change both together.
const PHONE = window.matchMedia([
    "(max-width: 767px)",
    "(max-width: 999px) and (orientation: portrait)",
    // a phone on its side keeps its layout, under .turn-cover. Of these two sizes
    // iPhones never swap theirs when turned, Androids do
    "(max-device-width: 500px)",
    "(max-device-height: 500px)"
].join(", "));

// the phone layout with space to spare, and three columns in the wide one
export const ROOMY = window.matchMedia("(min-width: 600px)");
export const WIDE = window.matchMedia("(min-width: 1200px)");

export function isPhone() {
    return PHONE.matches;
}

export function onPhoneChange(listener) {
    PHONE.addEventListener("change", listener);
    return () => PHONE.removeEventListener("change", listener);
}

const agent = navigator.userAgent;
export const IPAD = /iPad/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1); // calls itself a Mac
export const IOS = IPAD || /iPhone|iPod/.test(agent);
// a phone or tablet, whichever way it is held; not a computer with a touch screen
export const HANDHELD = IOS || (navigator.maxTouchPoints > 0 && window.matchMedia("(hover: none) and (pointer: coarse)").matches);
export const STANDALONE = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

// How much room a thin scroll bar takes (none where it lies over the content), so
// that lists can keep it out of their width: --bar in style.css.
const probe = document.createElement("div");
probe.style.cssText = "position:fixed;visibility:hidden;width:60px;height:60px;overflow-y:scroll;scrollbar-width:thin";
document.documentElement.append(probe);
document.documentElement.style.setProperty("--bar", `${probe.offsetWidth - probe.clientWidth}px`);
probe.remove();

// Phones are upright only. The manifest can't say so without locking tablets as
// well; iPhones don't allow it at all and get .turn-cover instead.
export function keepUpright() {
    if (!STANDALONE || !HANDHELD || Math.min(screen.width, screen.height) > 500) return;
    screen.orientation?.lock?.("portrait").catch(() => {});
}
