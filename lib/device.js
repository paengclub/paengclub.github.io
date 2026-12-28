// lib/device.js — what kind of screen this is. Two layouts, chosen by the shape of
// the window and not by the device, so split view and small windows work too:
//   phone layout  bottom tabs and sheets: phones, tablets, narrow windows. On a tablet
//                 on its side (SIDE) the day stays beside the month
//   wide layout   three columns or two, and a mouse: computers, the largest tablets
// style.css repeats these conditions word for word, and those of the wide layout are
// what they leave; change them together.
const TABLET = "(orientation: landscape) and (min-width: 768px) and (max-width: 1300px) and (min-device-width: 501px) and (min-device-height: 501px)";
const SIDE = window.matchMedia([
    `(hover: none) and ${TABLET}`,
    // an iPad with a trackpad says it can hover, but always gives its upright width
    `(max-device-width: 900px) and ${TABLET}`
].join(", "));
const PHONE = window.matchMedia([
    "(max-width: 767px)",
    "(max-width: 999px) and (orientation: portrait)",
    // a phone on its side keeps its layout, under .turn-cover. Of these two sizes
    // iPhones never swap theirs when turned, Androids do
    "(max-device-width: 500px)",
    "(max-device-height: 500px)",
    SIDE.media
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

// Is the day shown beside the month? Else it opens over it.
export function hasPanel() {
    return !PHONE.matches || SIDE.matches;
}

export function onPanelChange(listener) {
    SIDE.addEventListener("change", listener);
    return () => SIDE.removeEventListener("change", listener);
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
probe.style.scrollbarWidth = "auto"; // and the one of the page
document.documentElement.style.setProperty("--page-bar", `${probe.offsetWidth - probe.clientWidth}px`);
probe.remove();

// Phones are upright only. The manifest can't say so without locking tablets as
// well; iPhones don't allow it at all and get .turn-cover instead.
export function keepUpright() {
    if (!STANDALONE || !HANDHELD || Math.min(screen.width, screen.height) > 500) return;
    screen.orientation?.lock?.("portrait").catch(() => {});
}

// iPhones tell an installed app the size of the home bar only after its first
// frames, which made the month shrink just after opening. So the sizes are kept, and
// index.html starts the next time with them (.fitting) until this looks again.
export function settleScreen() {
    if (!STANDALONE) return;
    setTimeout(() => {
        const root = document.documentElement;
        if (document.visibilityState === "visible" && !root.classList.contains("keyboard")) {
            const ruler = document.createElement("div");
            ruler.style.cssText = "position:fixed;visibility:hidden;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)";
            root.append(ruler);
            const { paddingTop, paddingBottom } = getComputedStyle(ruler);
            const fit = { width: innerWidth, height: innerHeight, top: parseFloat(paddingTop), bottom: parseFloat(paddingBottom) };
            ruler.remove();
            try {
                localStorage.setItem("screen-fit", JSON.stringify(fit));
            } catch { /* private mode */ }
        }
        root.classList.remove("fitting");
        window.dispatchEvent(new Event("resize")); // in case it was different after all
    }, 1500);
}
