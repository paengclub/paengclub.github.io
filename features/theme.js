// features/theme.js — choosing light, dark or the system's colours. Applying them
// is the job of the small script at the top of index.html, which runs before the
// first paint (window.applyTheme). It fires "themechange" on window; whatever
// paints colours by itself, like the weight chart, listens to that.
// Exports initTheme, openTheme, themeLabel.
import { openMenu } from "/lib/sheet.js";

const THEMES = [["system", "시스템 설정 (자동)"], ["light", "라이트 모드"], ["dark", "다크 모드"]];

function chosen() {
    const theme = localStorage.getItem("theme");
    return theme === "light" || theme === "dark" ? theme : "system";
}

export function themeLabel() {
    return { system: "자동", light: "라이트", dark: "다크" }[chosen()];
}

export function openTheme(anchor = null) {
    openMenu(anchor, "화면 모드", THEMES.map(([key, label]) => ({
        label,
        active: key === chosen(),
        run: () => {
            localStorage.setItem("theme", key);
            window.applyTheme();
        }
    })));
}

export function initTheme() {
    const button = document.getElementById("themeButton");
    button.addEventListener("click", () => openTheme(button));
}
