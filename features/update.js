// features/update.js — keeps running copies up to date. An app on the home screen
// is resumed from memory for days, so it never notices a push by itself. Here it
// compares its own version with the one on the server whenever it is opened or
// comes back, and loads the new files: at once when nobody is in the middle of
// something, otherwise on request.
// Exports initUpdates, openVersion, updateWaiting, onUpdateFound.
import { el } from "/lib/dom.js";
import { closeButton, isPhone, openSheet, sheetHead, sheetOpen, toast } from "/lib/sheet.js";
import { RELEASES, SHELL, VERSION, newer } from "/lib/version.js";

const TRIED = "updated-to"; // the version this tab last reloaded for
const SHELL_KEY = "app-shell"; // which icon and name this home-screen app was added with
const SHELL_TOLD = "app-shell-told";
const SOON_MS = 1500;
const AGAIN_MS = 60 * 1000;
const WHILE_OPEN_MS = 15 * 60 * 1000;

const standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const iPhone = /iPhone|iPod|iPad/.test(navigator.userAgent);

let latest = VERSION;
let checkedAt = 0;
let found = () => {};

export function updateWaiting() {
    return newer(latest, VERSION);
}

export function onUpdateFound(listener) {
    found = listener;
}

async function check() {
    checkedAt = Date.now();
    try {
        const response = await fetch("/lib/version.js", { cache: "no-store" });
        const version = response.ok && /version:\s*"(\d+\.\d+\.\d+)"/.exec(await response.text())?.[1];
        if (version) latest = version;
    } catch {
        // offline: the next check will do
    }
    if (updateWaiting()) found();
    return updateWaiting();
}

// Reloading alone could still take files from the browser's cache (GitHub Pages
// lets it keep them for ten minutes), so each one is fetched past it first.
async function update() {
    sessionStorage.setItem(TRIED, latest);
    const files = performance.getEntriesByType("resource").map((entry) => entry.name)
        .filter((url) => url.startsWith(`${location.origin}/`) && /\.(js|css|webmanifest)$/.test(new URL(url).pathname));
    const all = [location.href.split("#")[0], `${location.origin}/`, ...new Set(files)];
    await Promise.race([
        Promise.allSettled(all.map((url) => fetch(url, { cache: "reload" }))),
        new Promise((resolve) => setTimeout(resolve, 8000))
    ]);
    location.reload();
}

// typing, or something open that a reload would throw away
function busy() {
    return sheetOpen() || document.activeElement?.matches("input, textarea, select")
        || [...document.querySelectorAll("input[type=text], input[type=search], input:not([type]), textarea")].some((field) => field.value.trim());
}

async function checkAndUpdate(alone) {
    if (!await check()) return;
    // one try per version: should the new files not have arrived, don't go in circles
    if (alone && !busy() && sessionStorage.getItem(TRIED) !== latest) update();
    else toast(`새 버전이 나왔어요 (${latest})`, { action: "업데이트", run: update, stay: true });
}

export function openVersion() {
    let state = updateWaiting() ? "" : "확인하는 중…";
    const sheet = openSheet({
        label: "버전 정보",
        className: "sheet-page sheet-version",
        draw: (body, self) => {
            const waiting = updateWaiting();
            body.replaceChildren(
                sheetHead("버전 정보", { right: closeButton(self) }),
                el("div", { class: "version-now" }, [
                    el("img", { src: "/images/app-192.png", alt: "", width: "52", height: "52" }),
                    el("div", {}, [el("strong", { text: VERSION }), el("small", { class: waiting ? "waiting" : "", role: "status", text: waiting ? `새 버전이 있어요 (${latest})` : state })])
                ]),
                waiting ? el("button", { type: "button", class: "primary-button", text: "지금 업데이트", onclick: (event) => {
                    event.currentTarget.disabled = true;
                    event.currentTarget.textContent = "업데이트하는 중…";
                    update();
                } }) : "",
                el("div", { class: "version-list", "data-scroll": "" }, [
                    oldShell() ? el("section", { class: "version-shell" }, [
                        el("p", { text: `${SHELL.reason} 홈 화면에 다시 추가하면 새 아이콘이 보여요.` }),
                        el("button", { type: "button", class: "text-action", text: "방법 보기", onclick: () => { self.close(); openShellGuide(); } })
                    ]) : null,
                    ...RELEASES.map((release) => el("section", {}, [
                        el("header", {}, [el("strong", { text: release.version }), el("small", { text: release.date })]),
                        el("ul", {}, release.notes.map((note) => el("li", { text: note })))
                    ])),
                    el("p", { class: "muted-text", text: "앱을 열거나 다시 볼 때 새 버전을 확인하고 스스로 업데이트해요." })
                ])
            );
        }
    });
    check().then(() => {
        state = "최신 버전이에요";
        if (sheet.dialog.isConnected) sheet.redraw();
    });
}

// --- what only adding to the home screen again can change (iPhone) ---

function oldShell() {
    return standalone && iPhone && Number(localStorage.getItem(SHELL_KEY) || 1) < SHELL.number;
}

function openShellGuide() {
    localStorage.setItem(SHELL_TOLD, SHELL.number);
    const step = (number, title, text) => el("li", {}, [
        el("span", { class: "guide-icon", "aria-hidden": "true", text: String(number) }),
        el("div", {}, [el("strong", { text: title }), el("small", { text })])
    ]);
    openSheet({
        label: "홈 화면에 다시 추가하기",
        className: "sheet-guide",
        draw: (body, sheet) => body.replaceChildren(
            sheetHead(SHELL.required ? "다시 추가해 주세요" : "새 아이콘으로 바꾸기", { right: closeButton(sheet) }),
            el("div", { class: "guide", "data-scroll": "" }, [
                el("p", { class: "guide-lead", text: `${SHELL.reason} 아이폰은 홈 화면에 다시 추가해야 바뀌어요. ${SHELL.required ? "" : "그대로 써도 기능은 똑같아요."}` }),
                el("ol", { class: "guide-list" }, [
                    step(1, "지금 앱을 홈 화면에서 삭제", "아이콘을 꾹 누르고 '앱 제거'. 일정은 서버에 있어서 지워지지 않아요."),
                    step(2, "Safari에서 열기", location.host),
                    step(3, "공유 → '홈 화면에 추가'", "처음 열 때 한 번 다시 로그인해 주세요.")
                ])
            ]),
            el("div", { class: "guide-actions" }, [el("button", { type: "button", class: "primary-button", text: "확인", onclick: () => sheet.close() })])
        )
    });
}

export function initUpdates() {
    const added = Number(new URLSearchParams(location.search).get("app")); // from start_url
    if (standalone && added) localStorage.setItem(SHELL_KEY, added);

    if (sessionStorage.getItem(TRIED) === VERSION) {
        sessionStorage.removeItem(TRIED);
        toast(`${VERSION} 버전으로 업데이트했어요`, { action: "새로운 점", run: openVersion });
    }
    setTimeout(() => checkAndUpdate(true), SOON_MS);
    setTimeout(() => {
        const told = Number(localStorage.getItem(SHELL_TOLD) || 0) >= SHELL.number;
        if (oldShell() && isPhone() && !sheetOpen() && (SHELL.required || !told)) openShellGuide();
    }, SOON_MS * 2);
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible" && Date.now() - checkedAt > AGAIN_MS) checkAndUpdate(true);
    });
    setInterval(() => {
        if (document.visibilityState === "visible" && !updateWaiting()) checkAndUpdate(false);
    }, WHILE_OPEN_MS);
}
