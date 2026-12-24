// lib/collections.js — the pure part of 모아보기: what belongs to a tag or category,
// when it last happened and how often. No DOM, no data access; tested in
// tests/collections.test.mjs. Entries and days are those of lib/calendar-core.js.
import { expand, inOrder, partsOf, plainEntry } from "/lib/calendar-core.js";

const AHEAD = 400; // far enough to find the next date of anything that repeats

// Everything that has happened or is planned, one entry per date. Repeats would go
// on for ever, so of what lies ahead only their next date counts.
export function allEntries(items, overrides, now) {
    return items.flatMap((item) => {
        if (!item.repeat_type) return [plainEntry(item)];
        const past = expand([item], overrides, 0, now);
        const next = expand([item], overrides, now + 1, now + AHEAD)[0];
        return next ? [...past, next] : past;
    });
}

// Soonest first, then without a date, then latest first. What has begun is past.
export function arrange(entries, now) {
    const ahead = entries.filter((entry) => entry.start !== null && entry.start > now);
    const past = entries.filter((entry) => entry.start !== null && entry.start <= now);
    return {
        ahead: ahead.sort((a, b) => a.start - b.start || inOrder(a, b)),
        undated: entries.filter((entry) => entry.start === null).sort((a, b) => a.sort - b.sort),
        past: past.sort((a, b) => b.start - a.start || inOrder(a, b))
    };
}

// last and next are days (null = none), times counts what has happened so far.
// A range that is still going on was last there today.
export function sumUp(entries, now) {
    let last = null;
    let next = null;
    let times = 0;
    for (const { start, end } of entries) {
        if (start === null) continue;
        if (start > now) next = next === null ? start : Math.min(next, start);
        else {
            times += 1;
            last = Math.max(last ?? 0, Math.min(end, now));
        }
    }
    return { last, next, times, total: entries.length };
}

export function byTag(entries) {
    const groups = new Map();
    for (const entry of entries) {
        for (const tag of entry.item.tags) {
            if (!groups.has(tag)) groups.set(tag, []);
            groups.get(tag).push(entry);
        }
    }
    return groups;
}

// cards: { name, last, next, times }. "recent" and "oldest" put what never happened
// yet at the end; equal ones are in alphabetical order.
export function sortCards(cards, by) {
    const never = (card) => card.last === null;
    const compare = {
        recent: (a, b) => never(a) - never(b) || b.last - a.last,
        oldest: (a, b) => never(a) - never(b) || a.last - b.last,
        often: (a, b) => b.times - a.times || (b.last ?? 0) - (a.last ?? 0)
    }[by];
    return [...cards].sort((a, b) => compare(a, b) || a.name.localeCompare(b.name, "ko"));
}

// "3일 전", "4달 전", "2년 전"
export function ago(day, now) {
    const days = now - day;
    if (days <= 0) return "오늘";
    if (days === 1) return "어제";
    if (days < 100) return `${days}일 전`;
    if (days < 365) return `${Math.floor(days / 30.44)}달 전`;
    return `${Math.floor(days / 365.25) || 1}년 전`;
}

export function until(day, now) {
    return day - now === 1 ? "내일" : `D - ${day - now}`;
}

// 12.21, and 24.12.21 in another year
export function shortDate(day, now) {
    const { year, month, date } = partsOf(day);
    return `${year === partsOf(now).year ? "" : `${String(year).slice(2)}.`}${month + 1}.${date}`;
}

// Friends are tagged by name: which of these tags mean this person? A Korean name
// also counts without the family name (팽지원: 지원).
export function tagsOf(names, tags) {
    const mine = new Set();
    for (const name of names) {
        const text = (name || "").normalize("NFC").trim();
        const korean = /[가-힣]+/.exec(text)?.[0] || "";
        for (const form of [text, text.split(/\s+/)[0], korean, korean.length > 2 ? korean.slice(1) : ""]) {
            if ([...form].length > 1) mine.add(form.toLowerCase());
        }
    }
    return tags.filter((tag) => mine.has(tag.toLowerCase()));
}
