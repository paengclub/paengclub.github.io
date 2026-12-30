// daily.js — the text of the daily notifications, from the same rules as the calendar on
// screen. No data access; tests/push-daily.test.mjs runs it in Node.
import { expand, inOrder, spokenTime, toDay } from "../../../lib/calendar-core.js";

const SHOWN = 4; // entries that are named, the rest is counted
const LONGEST = 40; // characters of a title

function name(entry) {
    const title = [...entry.title.trim().replace(/\s+/g, " ")];
    const minute = entry.item.start_minute ?? null;
    return `${minute === null ? "" : `${spokenTime(minute)} `}${title.length > LONGEST ? `${title.slice(0, LONGEST - 1).join("")}…` : title.join("")}`;
}

// items and overrides: rows as push_due() gives them. date: "2026-12-31". slot:
// "morning" or "evening". Returns { title, body }, or null with nothing left to do.
export function dailyMessage({ items, overrides }, date, slot) {
    const day = toDay(date);
    const changes = new Map(overrides.map((row) => [row.item_id, new Map([[row.occurrence_date, row]])]));
    const left = expand(items, changes, day, day)
        // something that goes on for days is only "not done yet" on its last evening
        .filter((entry) => !entry.done && (slot === "morning" || entry.end === day))
        .sort(inOrder);
    if (left.length === 0) return null;
    const more = left.length - SHOWN;
    return {
        title: slot === "morning" ? `오늘 할 일 ${left.length}개` : `아직 ${left.length}개 남았어요`,
        body: left.slice(0, SHOWN).map(name).join(" · ") + (more > 0 ? ` 외 ${more}개` : "")
    };
}
