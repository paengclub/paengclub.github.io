// lib/weights.js — the numbers of the 체중 tab: what a person's records come to,
// and which months have any. Pure (tests/weights.test.mjs); days are whole numbers
// as in lib/calendar-core.js.
import { partsOf, toDay } from "/lib/calendar-core.js";

function mean(records) {
    return records.length ? records.reduce((sum, record) => sum + record.weight, 0) / records.length : null;
}

const round = (value) => Math.round(value * 10) / 10;

// a - b as it reads: of the two numbers as they are shown, so that they add up.
// null when one of them is missing.
export function difference(a, b) {
    return a === null || b === null ? null : round(round(a) - round(b));
}

export function signed(value) {
    return value === 0 ? "0.0" : `${value > 0 ? "+" : "−"}${Math.abs(value).toFixed(1)}`;
}

// records: [{ date, weight }], oldest first. One morning says little, so changes
// compare the means of seven days: the last ones, those before, those four weeks ago.
export function summary(records, now) {
    if (!records.length) return null;
    const between = (from, to) => mean(records.filter((record) => {
        const ago = now - toDay(record.date);
        return ago >= from && ago <= to;
    }));
    const week = between(0, 6);
    // the latest day it was that low or high
    const extreme = (better) => records.reduce((best, record) => (better(record.weight, best.weight) ? record : best));
    return {
        latest: records[records.length - 1],
        week,
        sinceWeek: difference(week, between(7, 13)),
        sinceMonth: difference(week, between(28, 34)),
        low: extreme((a, b) => a <= b),
        high: extreme((a, b) => a >= b)
    };
}

export function monthKey(date) {
    return date.slice(0, 7);
}

export function monthTitle(key) {
    return `${Number(key.slice(0, 4))}년 ${Number(key.slice(5))}월`;
}

export function monthParts(key) {
    const { year, month } = partsOf(toDay(`${key}-01`));
    return { year, month };
}

// Every month somebody has a record in, oldest first.
export function monthsWith(people) {
    return [...new Set(people.flatMap((person) => person.records.map((record) => monthKey(record.date))))].sort();
}

// A person's mean in a month, and against the last month before it with records.
export function monthMean(records, key) {
    const own = mean(records.filter((record) => monthKey(record.date) === key));
    const earlier = records.filter((record) => monthKey(record.date) < key);
    const last = earlier.length ? monthKey(earlier[earlier.length - 1].date) : null;
    return { mean: own, change: difference(own, last ? mean(earlier.filter((record) => monthKey(record.date) === last)) : null) };
}

// date -> what changed since the record before it
export function changes(records) {
    return new Map(records.map((record, index) => [record.date, index ? difference(record.weight, records[index - 1].weight) : null]));
}
