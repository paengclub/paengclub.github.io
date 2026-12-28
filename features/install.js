// features/install.js — the guide for phones and tablets: how to put the site on the home screen,
// and how to use it. Opens once by itself on the first visit from their
// browser; later from the 앱 설치 button in the header or the 전체 tab.
// Exports initInstallGuide, canInstall, openInstall, openUsage.
import { getCurrentSession } from "/features/auth.js";
import { HANDHELD, IOS, IPAD, STANDALONE, hasPanel } from "/lib/device.js";
import { el, svg } from "/lib/dom.js";
import { closeButton, openSheet, sheetHead, sheetOpen } from "/lib/sheet.js";

const INSTALL_SEEN = "guide-install";
const USAGE_SEEN = "guide-usage";
const FIRST_LOOK_MS = 900; // let people see the page before the guide covers it

const agent = navigator.userAgent;
const KAKAO = /KAKAOTALK/i.test(agent);
// apps that show links in their own browser: no install there, and Google
// refuses to sign in
const IN_APP = KAKAO || /Instagram|FBAN|FBAV|NAVER\(inapp|Line\/|; wv\)/.test(agent);
const SAFARI = IOS && !IN_APP && !/CriOS|FxiOS|EdgiOS/.test(agent);
const SAMSUNG = /SamsungBrowser/.test(agent);

let installPrompt = null; // Android's own install dialog, once the browser offers it
let guide = null; // the open sheet
let installed = STANDALONE;

const ICONS = {
    share: ["M12 15V4M8 7.5L12 3.5l4 4", "M7.5 10.5H6v9.5h12v-9.5h-1.5"],
    more: ["M6 12h.01M12 12h.01M18 12h.01"],
    dots: ["M12 6h.01M12 12h.01M12 18h.01"],
    menu: ["M5 7h14M5 12h14M5 17h14"],
    add: ["M5 5h14v14H5z", "M12 9v6M9 12h6"],
    open: ["M10 5H5v14h14v-5", "M14 4h6v6M20 4l-9 9"],
    home: ["M4 11.5L12 5l8 6.5", "M6.5 10v9.5h11V10"],
    tap: ["M12 12h.01", "M12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12z"],
    drag: ["M4 9h16v6H4z", "M8 12h8M13.5 9.8l2.5 2.2-2.5 2.2"],
    swipe: ["M4 12h16M7.5 8L4 12l3.5 4M16.5 8l3.5 4-3.5 4"],
    row: ["M4 8h16v8H4z", "M14 12H8M10 10l-2 2 2 2"],
    tag: ["M9.5 4L7.5 20M16.5 4l-2 16M4.5 9h16M3.5 15h16"]
};

function line(name, title, text = "") {
    return el("li", {}, [
        el("span", { class: "guide-icon", "aria-hidden": "true" }, [
            svg("svg", { viewBox: "0 0 24 24", width: 22, height: 22, fill: "none", stroke: "currentColor", "stroke-width": name === "more" || name === "dots" ? 3 : 1.8, "stroke-linecap": "round", "stroke-linejoin": "round" },
                ICONS[name].map((d) => svg("path", { d })))
        ]),
        el("div", {}, [el("strong", { text: title }), text ? el("small", { text }) : null])
    ]);
}

function installSteps() {
    if (IN_APP) {
        return [
            line("open", IOS ? "Safari로 열기" : "Chrome으로 열기", KAKAO ? "아래 버튼이 안 되면 메뉴에서 '다른 브라우저로 열기'를 눌러 주세요." : "이 앱의 메뉴에서 '브라우저로 열기'를 눌러 주세요."),
            line("home", "열린 화면에서 이어서", "설치 방법을 다시 알려 드려요. 구글 로그인도 거기서 할 수 있어요.")
        ];
    }
    if (IOS) {
        return [
            line("share", "공유 버튼 누르기", IPAD ? "화면 오른쪽 위에 있어요." : SAFARI ? "화면 아래에 있어요. 안 보이면 ••• 버튼 안에 있어요." : "주소창 옆이나 메뉴 안에 있어요."),
            line("add", "'홈 화면에 추가' 선택", "목록을 아래로 내리거나 '더 보기'를 누르면 나와요."),
            line("home", "'추가' 누르기", "설치한 앱에서는 처음에 한 번 다시 로그인해 주세요.")
        ];
    }
    if (installPrompt) return [line("home", "아래 버튼 한 번이면 끝", "홈 화면에 PaengClub 아이콘이 생겨요.")];
    return [
        line(SAMSUNG ? "menu" : "dots", "브라우저 메뉴 열기", SAMSUNG ? "화면 아래나 위의 오른쪽에 있어요." : "화면 위 오른쪽에 있어요."),
        line("add", SAMSUNG ? "'현재 페이지 추가' → '홈 화면'" : "'홈 화면에 추가' 선택", SAMSUNG ? "" : "안 보이면 'Chrome에서 열기'를 먼저 눌러 주세요."),
        line("home", SAMSUNG ? "'추가' 누르기" : "'설치' 누르기", "홈 화면에 PaengClub 아이콘이 생겨요.")
    ];
}

function button(text, run, primary = true) {
    return el("button", { type: "button", class: primary ? "primary-button" : "secondary-button", text, onclick: run });
}

async function install() {
    const prompt = installPrompt;
    installPrompt = null; // it works only once
    await prompt.prompt();
    const { outcome } = await prompt.userChoice;
    if (outcome === "accepted") openUsage();
    else guide?.redraw();
}

function drawInstall(body, sheet) {
    const action = KAKAO ? button("브라우저로 열기", () => {
        location.href = `kakaotalk://web/openExternal?url=${encodeURIComponent(`${location.origin}/`)}`;
    }) : installPrompt && !IN_APP ? button("설치하기", install) : null;
    body.replaceChildren(
        sheetHead("앱으로 설치하기", { right: closeButton(sheet) }),
        el("div", { class: "guide", "data-scroll": "" }, [
            el("div", { class: "guide-intro" }, [
                el("img", { src: "/images/app-192.png", alt: "", width: "56", height: "56" }),
                el("p", { text: "홈 화면에 추가하면 주소창 없이 꽉 찬 화면으로 바로 열려요." })
            ]),
            el("ol", { class: "guide-list" }, installSteps())
        ]),
        el("div", { class: "guide-actions" }, [action, button("사용법 보기", openUsage, !action)])
    );
}

function drawUsage(body, sheet) {
    body.replaceChildren(
        sheetHead("캘린더 사용법", { right: closeButton(sheet) }),
        el("div", { class: "guide", "data-scroll": "" }, [
            el("ul", { class: "guide-list" }, [
                line("tap", "날짜 누르기", hasPanel() ? "그날의 일정이 오른쪽에 보여요." : "그날의 일정이 떠요."),
                line("add", "날짜를 꾹 누르기", "바로 새 일정을 적어요."),
                line("drag", "꾹 누른 채 옆으로 끌기", "여러 날 이어지는 일정을 만들어요."),
                line("swipe", "달력을 좌우로 밀기", "이전 달과 다음 달로 넘어가요."),
                line("row", `일정을 ${hasPanel() ? "오른쪽" : "왼쪽"}으로 밀기`, "삭제 버튼이 나와요. 꾹 눌러 끌면 순서가 바뀌어요."),
                line("open", "그날의 일정을 꾹 눌러 목록 밖으로 끌기", "다른 날짜에 놓아 옮기거나 복사해요. 다른 손가락으로 밀면 달이 넘어가요."),
                line("tag", "일정에 #친구이름 달기", "모아보기에서 언제 마지막으로 만났는지 바로 보여요.")
            ]),
            getCurrentSession() ? null : el("p", { class: "guide-note", text: "캘린더는 로그인하면 쓸 수 있어요." })
        ]),
        el("div", { class: "guide-actions" }, [button("확인", () => sheet.close())])
    );
}

function openGuide(draw, label) {
    guide = openSheet({ label, className: "sheet-guide", onclose: () => { guide = null; }, draw: (body, sheet) => draw(body, sheet) });
}

export function openInstall() {
    localStorage.setItem(INSTALL_SEEN, "1");
    openGuide(drawInstall, "앱으로 설치하기");
}

export function openUsage() {
    guide?.close();
    localStorage.setItem(USAGE_SEEN, "1");
    openGuide(drawUsage, "캘린더 사용법");
}

export function canInstall() {
    return !installed && HANDHELD;
}

function showButton() {
    document.getElementById("installButton").hidden = !canInstall();
}

// The event may come before or after the app has started, so listen right away.
window.addEventListener("beforeinstallprompt", (event) => {
    if (!HANDHELD) return; // computers keep the browser's own offer
    event.preventDefault();
    installPrompt = event;
    guide?.redraw();
});
window.addEventListener("appinstalled", () => {
    installed = true;
    installPrompt = null;
    showButton();
});

export function initInstallGuide() {
    document.getElementById("installButton").addEventListener("click", openInstall);
    showButton();
    setTimeout(() => {
        if (sheetOpen() || !HANDHELD) return; // already busy: next visit
        if (canInstall() && !localStorage.getItem(INSTALL_SEEN)) openInstall();
        // the installed app on an iPhone starts with its own empty storage
        else if (installed && !localStorage.getItem(USAGE_SEEN)) openUsage();
    }, FIRST_LOOK_MS);
}
