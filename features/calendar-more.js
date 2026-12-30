// features/calendar-more.js — 전체, the last tab of a phone's bottom bar: the
// other pages of the site, the calendar's settings, the account and the app.
// features/calendar.js draws it as one of its views.
// Exports drawMore.
import { openPage } from "/app.js";
import { account, openProfile, signInWithGoogle, signOut } from "/features/auth.js";
import { icon, openCategories, openFilter, openSharing } from "/features/calendar-forms.js";
import { canInstall, openInstall, openUsage } from "/features/install.js";
import { canNotify, openNotifications } from "/features/notifications.js";
import { openTheme, themeLabel } from "/features/theme.js";
import { openVersion, updateWaiting } from "/features/update.js";
import { el } from "/lib/dom.js";
import { VERSION } from "/lib/version.js";

function row(label, run, note = "") {
    return el("button", { type: "button", class: "more-row", "data-focus": `more-${label}`, onclick: run }, [
        el("span", { text: label }), note ? el("small", { text: note }) : null, icon("next", 18)
    ]);
}

function group(title, children) {
    return el("section", { class: "cal-section" }, [el("h3", { text: title }), ...children.filter(Boolean)]);
}

// The pages come from the navigation of wide screens, so there is one list.
function pages() {
    return [...document.querySelectorAll(".nav-tabs [data-page]")].filter((button) => button.dataset.page !== "11" && !button.hidden).map((button) => el("button", {
        type: "button", class: "more-page", "data-focus": `page-${button.dataset.page}`, onclick: () => openPage(Number(button.dataset.page))
    }, [button.querySelector("svg").cloneNode(true), el("span", { text: button.textContent.trim() })]));
}

export function drawMore({ hasCalendar }) {
    const user = account();
    return [
        el("header", { class: "cal-view-head" }, [el("h1", { text: "전체" })]),
        el("div", { class: "cal-results more", "data-scroll": "", "data-keep": "more" }, [
            user ? el("button", { type: "button", class: "more-account", "data-focus": "account", onclick: openProfile }, [
                user.avatar ? el("img", { class: "cal-avatar", referrerpolicy: "no-referrer", src: user.avatar, alt: "" })
                    : el("span", { class: "cal-avatar", "aria-hidden": "true", text: [...user.name][0] }),
                el("span", {}, [el("strong", { text: user.name }), el("small", { text: "프로필 보기" })]), icon("next", 18)
            ]) : el("button", { type: "button", class: "primary-button", text: "구글로 로그인", onclick: signInWithGoogle }),
            el("div", { class: "more-pages" }, pages()),
            hasCalendar ? group("캘린더 설정", [
                row("카테고리 편집", openCategories),
                row("캘린더에 표시할 항목", openFilter),
                row("공개 설정", openSharing),
                canNotify() ? row("알림", openNotifications) : null
            ]) : null,
            group("앱", [
                row("화면 모드", () => openTheme(), themeLabel()),
                row("캘린더 사용법", openUsage),
                canInstall() ? row("앱으로 설치하기", openInstall) : null,
                row("버전 정보", openVersion, updateWaiting() ? "업데이트 있음" : VERSION),
                user ? row("로그아웃", signOut) : null
            ])
        ])
    ];
}
