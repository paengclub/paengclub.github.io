// lib/version.js — the version of the site and what changed, newest first. Raise the
// number with every push (see CLAUDE.md). Running copies fetch this file to find out
// that they are old (features/update.js), so keep the form version: "x.y.z".
//   1.7.x  the normal step, for fixes, tweaks and small additions alike
//   1.x.0  rare: a whole new part of the site. When unsure, take the small step.
// One entry for all of 1.7.x: change its number and date. Its notes are a summary, at
// most five short lines; touch them only for something people would look for.
export const RELEASES = [
    { version: "1.7.12", date: "2026-12-25", notes: [
        "새 모아보기: 누구와 언제 마지막으로 만났는지 한눈에, 친구 것도",
        "다크 모드",
        "더 빠른 실행, 기기 사이 바로 동기화",
        "PC에서 일정을 클릭할 때의 동작 선택",
        "움직임과 화면 다듬기"
    ] },
    { version: "1.6.0", date: "2026-12-24", notes: ["태블릿 화면"] },
    { version: "1.5.0", date: "2026-12-24", notes: ["자동 업데이트", "새 앱 아이콘"] },
    { version: "1.4.0", date: "2026-12-24", notes: ["PC 3단 화면, 일정 끌어서 옮기기"] },
    { version: "1.3.0", date: "2026-12-24", notes: ["체중 기록", "친구 탭"] },
    { version: "1.2.0", date: "2026-12-24", notes: ["휴대폰 하단 탭"] },
    { version: "1.1.0", date: "2026-12-24", notes: ["끌어서 기간 일정 만들기"] },
    { version: "1.0.0", date: "2026-12-23", notes: ["캘린더, 홈 화면 앱"] }
];

export const VERSION = RELEASES[0].version;

// What an iPhone copies once, when the app is added to the home screen, and never
// updates: name, icon, start address. Raise the number here and in start_url
// (manifest.webmanifest) when one of them changes. required: true when the app
// can't do without it.
export const SHELL = { number: 2, required: false, reason: "앱 아이콘이 캘린더 모양으로 바뀌었어요." };

// is a newer than b?
export function newer(a, b) {
    const [x, y] = [a, b].map((version) => version.split(".").map(Number));
    const at = x.findIndex((part, index) => part !== y[index]);
    return at >= 0 && x[at] > y[at];
}
