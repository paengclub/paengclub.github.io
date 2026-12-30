// features/notifications.js — 알림: turning notifications on for this device, and a
// test. The registration itself is lib/push.js.
// Exports canNotify, openNotifications.
import { getCurrentSession } from "/features/auth.js";
import { canInstall, openInstall } from "/features/install.js";
import { IOS } from "/lib/device.js";
import { el } from "/lib/dom.js";
import { CAN_PUSH, blocked, deviceOn, sendTest, turnOff, turnOn } from "/lib/push.js";
import { closeButton, openSheet, sheetHead, toast } from "/lib/sheet.js";

// Being tried out by one person first; this check goes away with the daily messages.
const TRIAL = "8b9f7176-856a-4f1e-afe9-d1452f1fc1bc";
const WAIT_S = 5; // time to leave the app before the test arrives

export function canNotify() {
    return getCurrentSession()?.user?.id === TRIAL;
}

function explain() {
    if (!CAN_PUSH) return IOS || canInstall() ? "홈 화면에 추가한 앱에서 켤 수 있어요." : "이 브라우저는 알림을 지원하지 않아요.";
    if (blocked()) return "이 기기에서 알림이 막혀 있어요. 기기나 브라우저의 설정에서 PaengClub 알림을 허용해 주세요.";
    return "기기마다 따로 켜요. 로그아웃하면 꺼져요.";
}

export function openNotifications() {
    let on = null; // not known yet
    let busy = false;

    const run = async (sheet, work, message) => {
        busy = true;
        sheet.redraw();
        try {
            await work();
        } catch (error) {
            console.error("notifications failed:", error.message);
            toast(message, { danger: true });
        }
        busy = false;
        sheet.redraw();
    };
    const flip = (sheet, wanted) => run(sheet, async () => {
        if (wanted) on = await turnOn();
        else {
            await turnOff();
            on = false;
        }
    }, wanted ? "알림을 켜지 못했어요. 다시 시도해 주세요" : "알림을 끄지 못했어요. 다시 시도해 주세요");
    const test = (sheet) => run(sheet, async () => {
        toast(`${WAIT_S}초 뒤에 보낼게요. 앱을 닫고 기다려 보세요`);
        let left = false;
        const leave = () => { left ||= document.hidden; };
        document.addEventListener("visibilitychange", leave);
        const result = await sendTest(WAIT_S).catch((error) => {
            if (left) return "sent"; // a closed app loses the answer, but the server goes on
            throw error;
        }).finally(() => document.removeEventListener("visibilitychange", leave));
        if (result === "sent") return;
        if (result !== "failed") on = false;
        throw new Error(result);
    }, "시험 알림을 보내지 못했어요");

    openSheet({
        label: "알림",
        draw: (body, sheet) => {
            // the head and the switch stay, or it would not slide over
            if (!body.firstChild) {
                body.append(sheetHead("알림", { right: closeButton(sheet) }), el("label", { class: "cal-switch-row" }, [
                    el("span", { text: "이 기기에서 알림 받기" }),
                    el("input", { type: "checkbox", role: "switch", "data-focus": "notify", onchange: (event) => flip(sheet, event.target.checked) })
                ]));
            }
            const [, row, ...rest] = body.children;
            const box = row.querySelector("input");
            if (!busy) box.checked = Boolean(on);
            box.disabled = !CAN_PUSH || on === null || busy || (blocked() && !on);
            rest.forEach((node) => node.remove());
            body.append(...[
                el("p", { class: "muted-text", text: explain() }),
                on ? el("button", { type: "button", class: "secondary-button notify-test", "data-focus": "notify-test", disabled: busy ? "" : null, text: "시험 알림 보내기", onclick: () => test(sheet) }) : null,
                !CAN_PUSH && canInstall() ? el("button", { type: "button", class: "primary-button notify-test", text: "앱으로 설치하기", onclick: () => { sheet.close(); openInstall(); } }) : null
            ].filter(Boolean));
            if (on === null && !busy && CAN_PUSH) {
                busy = true;
                deviceOn().then((value) => { on = value; }, (error) => {
                    console.error("notifications failed:", error.message);
                    on = false;
                }).then(() => {
                    busy = false;
                    sheet.redraw();
                });
            }
        }
    });
}
