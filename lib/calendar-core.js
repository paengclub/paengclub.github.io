// lib/calendar-core.js — the calendar's pure logic: dates, repeats, ordering,
// lane packing, tag and time parsing. No DOM, no data access, no imports, so
// tests/calendar-core.test.mjs can run it in Node.
//
// A day is a whole number (days since 1970-01-01, counted in UTC). Nothing
// here depends on the browser's time zone; only today() looks at a clock, and
// it reads the date in Seoul.

const DAY_MS = 86400000;
export const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
export const MAX_TAGS = 10;
export const MAX_TAG_LENGTH = 20;

// --- days ---

export function toDay(dateString) {
    return Date.parse(`${dateString}T00:00:00Z`) / DAY_MS;
}

export function toDateString(day) {
    return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

export function makeDay(year, monthIndex, date) {
    return Date.UTC(year, monthIndex, date) / DAY_MS;
}

export function partsOf(day) {
    const date = new Date(day * DAY_MS);
    return { year: date.getUTCFullYear(), month: date.getUTCMonth(), date: date.getUTCDate(), weekday: date.getUTCDay() };
}

const seoulDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" });

export function today(now = new Date()) {
    return toDay(seoulDate.format(now));
}

export function shiftMonth({ year, month }, by) {
    const { year: y, month: m } = partsOf(makeDay(year, month + by, 1));
    return { year: y, month: m };
}

// First day of every week the month touches (weeks start on Sunday).
export function weeksOf({ year, month }) {
    const first = makeDay(year, month, 1);
    const last = makeDay(year, month + 1, 0);
    const weeks = [];
    for (let start = first - partsOf(first).weekday; start <= last; start += 7) weeks.push(start);
    return weeks;
}

// --- labels ---

export function dayLabel(day, withYear = false) {
    const { year, month, date, weekday } = partsOf(day);
    return `${withYear ? `${year}년 ` : ""}${month + 1}월 ${date}일 (${WEEKDAYS[weekday]})`;
}

export function relativeLabel(day, now) {
    const offset = day - now;
    if (offset === 0) return "오늘";
    if (offset === 1) return "내일";
    return offset < 0 ? `D + ${-offset}` : `D - ${offset}`;
}

export function clock(minute) {
    return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}

// the short form used in front of a title: "17시", "12시 10분"
export function spokenTime(minute) {
    const rest = minute % 60;
    return `${Math.floor(minute / 60)}시${rest ? ` ${rest}분` : ""}`;
}

export function minuteOf(value) {
    if (!value) return null;
    const [h, m] = value.split(":").map(Number);
    return h * 60 + m;
}

export function repeatLabel(item) {
    if (!item.repeat_type) return "";
    const { month, date } = partsOf(toDay(item.start_date));
    if (item.repeat_type === "weekly") {
        return `매주 ${[...item.repeat_weekdays].sort((a, b) => a - b).map((day) => WEEKDAYS[day]).join("·")}`;
    }
    return item.repeat_type === "monthly" ? `매월 ${date}일` : `매년 ${month + 1}월 ${date}일`;
}

// --- text input ---

// "#여행 #가족", "여행, 가족" -> ["여행", "가족"]
export function parseTags(text) {
    const tags = text.normalize("NFC").split(/[\s#,]+/).filter(Boolean)
        .map((tag) => [...tag].slice(0, MAX_TAG_LENGTH).join(""));
    return [...new Set(tags)].slice(0, MAX_TAGS);
}

// "저녁 약속 #여행" -> { title: "저녁 약속", tags: ["여행"] }
export function splitTags(text) {
    const tags = [];
    const title = text.replace(/(^|\s)#([^\s#]+)/g, (match, space, tag) => {
        tags.push(tag);
        return " ";
    }).replace(/\s+/g, " ").trim();
    return { title, tags: parseTags(tags.join(" ")) };
}

const TIME = String.raw`(오전|오후)?\s*(?:(\d{1,2}):(\d{2})|(\d{1,2})시(?:\s*(?:(\d{1,2})분|(반)))?)`;
const LEADING_TIME = new RegExp(String.raw`^\s*${TIME}(?:\s*[-~]\s*${TIME})?(?=\s|$)`);

function readTime([half, h1, m1, h2, m2, isHalf], inherited) {
    let hour = Number(h1 ?? h2);
    const minute = isHalf ? 30 : Number(m1 ?? m2 ?? 0);
    const period = half || inherited;
    if (period && (hour < 1 || hour > 12)) return null;
    if (period === "오후" && hour < 12) hour += 12;
    if (period === "오전" && hour === 12) hour = 0;
    return hour > 23 || minute > 59 ? null : hour * 60 + minute;
}

// A time at the very start of a title: "17시 회의", "4시-5시 미팅",
// "오후 3시 치과". Without 오전/오후 it is 24-hour time. Anything doubtful
// (no 시 or colon, end before start) is left alone and returns null.
export function leadingTime(text) {
    const match = LEADING_TIME.exec(text);
    if (!match) return null;
    const start = readTime(match.slice(1, 7));
    if (start === null) return null;
    let end = null;
    if (match[8] !== undefined || match[10] !== undefined) {
        end = readTime(match.slice(7, 13), match[1]);
        if (end === null || end <= start) return null;
    }
    return { start, end, rest: text.slice(match[0].length).trim() };
}

// --- repeats ---

function repeatsOn(item, day) {
    const at = partsOf(day);
    if (item.repeat_type === "weekly") return item.repeat_weekdays.includes(at.weekday);
    const start = partsOf(toDay(item.start_date));
    // a month without that date (or a year without 2/29) is simply skipped
    return at.date === start.date && (item.repeat_type === "monthly" || at.month === start.month);
}

// What is on the calendar between two days (inclusive). Each entry is one
// thing to draw: a plain item, or one date of a repeating item with that
// date's own changes applied. `overrides` maps item id -> date -> row.
export function expand(items, overrides, from, to) {
    const entries = [];
    for (const item of items) {
        if (!item.start_date) continue;
        const start = toDay(item.start_date);
        if (!item.repeat_type) {
            const end = toDay(item.end_date);
            if (start <= to && end >= from) entries.push(plainEntry(item));
            continue;
        }
        const last = item.repeat_until ? Math.min(to, toDay(item.repeat_until)) : to;
        for (let day = Math.max(from, start); day <= last; day += 1) {
            if (!repeatsOn(item, day)) continue;
            const date = toDateString(day);
            const change = overrides.get(item.id)?.get(date);
            if (change?.is_deleted) continue;
            entries.push({
                key: `${item.id}@${date}`,
                item,
                date,
                start: day,
                end: day,
                title: change?.title ?? item.title,
                memo: change?.memo ?? item.memo ?? "",
                done: Boolean(change?.is_done),
                sort: change?.sort_order ?? item.sort_order
            });
        }
    }
    return entries;
}

export function plainEntry(item) {
    return {
        key: item.id,
        item,
        date: null,
        start: item.start_date ? toDay(item.start_date) : null,
        end: item.end_date ? toDay(item.end_date) : null,
        title: item.title,
        memo: item.memo ?? "",
        done: Boolean(item.is_done),
        sort: item.sort_order
    };
}

// --- order ---

// Longer things first, then by time, then in the order the owner arranged.
export function inOrder(a, b) {
    const spanA = a.end - a.start;
    const spanB = b.end - b.start;
    if (spanA || spanB) {
        if (!spanA || !spanB) return spanA ? -1 : 1;
        return a.start - b.start || spanB - spanA || byHand(a, b);
    }
    const timeA = a.item.start_minute ?? null;
    const timeB = b.item.start_minute ?? null;
    if (timeA !== null || timeB !== null) {
        if (timeA === null || timeB === null) return timeA === null ? 1 : -1;
        if (timeA !== timeB) return timeA - timeB;
    }
    return byHand(a, b);
}

export function byHand(a, b) {
    return a.sort - b.sort
        || a.item.created_at.localeCompare(b.item.created_at)
        || a.key.localeCompare(b.key);
}

// --- month grid ---

// Places one week's entries in lanes: each keeps one lane for all its days and
// takes the highest one that is free on every day it covers.
export function packWeek(entries, weekStart) {
    const taken = [];
    const bars = entries
        .filter((entry) => entry.start <= weekStart + 6 && entry.end >= weekStart)
        .sort(inOrder)
        .map((entry) => {
            const from = Math.max(entry.start - weekStart, 0);
            const to = Math.min(entry.end - weekStart, 6);
            let lane = 0;
            while (taken[lane]?.slice(from, to + 1).some(Boolean)) lane += 1;
            taken[lane] ??= Array(7).fill(false);
            taken[lane].fill(true, from, to + 1);
            return { entry, from, to, lane, startsHere: entry.start >= weekStart, endsHere: entry.end <= weekStart + 6 };
        });
    // first free lane under each day's bars, for the holiday name
    const depth = Array.from({ length: 7 }, (unused, column) => taken.reduce((max, lane, index) => (lane[column] ? index + 1 : max), 0));
    return { bars, depth };
}

// Fits a packed week into a fixed number of lines. A day with more than that
// shows "+n" on its last line, so a bar that would lie on that line is hidden on
// all of its days. The holiday name gives way before any entry does.
export function fitWeek({ bars, depth }, lines) {
    let shown = bars.filter((bar) => bar.lane < lines);
    const covers = (bar, column) => bar.from <= column && bar.to >= column;
    const count = () => depth.map((unused, column) => bars.filter((bar) => covers(bar, column)).length - shown.filter((bar) => covers(bar, column)).length);
    for (let more = count(); ; more = count()) {
        const kept = shown.filter((bar) => bar.lane !== lines - 1 || !more.some((hidden, column) => hidden && covers(bar, column)));
        if (kept.length === shown.length) return { shown, more, holiday: depth.map((used, column) => !more[column] && used < lines) };
        shown = kept;
    }
}

// Black or white text for a category colour.
export function inkOn(color) {
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
    return 0.299 * r + 0.587 * g + 0.114 * b > 186 ? "#000000" : "#ffffff";
}
