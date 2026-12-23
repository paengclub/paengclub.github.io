// Run from the repo root: node --test
import test from "node:test";
import assert from "node:assert/strict";
import {
    dayLabel, expand, fitWeek, inkOn, leadingTime, makeDay, packWeek, parseTags, plainEntry, relativeLabel, repeatLabel,
    shiftMonth, spokenTime, splitTags, toDateString, toDay, today, weeksOf
} from "../lib/calendar-core.js";
import { holidaysOn } from "../lib/holidays.js";

let next = 0;
const item = (values) => ({
    id: `i${next += 1}`, title: "t", memo: "", tags: [], is_done: false, sort_order: 0, created_at: "2026-01-01",
    start_minute: null, end_minute: null, repeat_type: null, repeat_weekdays: null, repeat_until: null,
    end_date: values.start_date ?? null, ...values
});
const dates = (entries) => entries.map((entry) => toDateString(entry.start));
const none = new Map();
const range = (from, to) => [toDay(from), toDay(to)];

test("month grids have the right weeks", () => {
    const shape = (year, month) => [toDateString(weeksOf({ year, month: month - 1 })[0]), weeksOf({ year, month: month - 1 }).length];
    assert.deepEqual(shape(2026, 12), ["2026-11-29", 5]);
    assert.deepEqual(shape(2027, 1), ["2026-12-27", 6]);
    assert.deepEqual(shape(2026, 2), ["2026-02-01", 4]);
    assert.deepEqual(shiftMonth({ year: 2026, month: 11 }, 1), { year: 2027, month: 0 });
    assert.deepEqual(shiftMonth({ year: 2026, month: 0 }, -1), { year: 2025, month: 11 });
});

test("today is Seoul's date whatever the machine's zone", () => {
    assert.equal(toDateString(today(new Date("2026-12-22T15:30:00Z"))), "2026-12-23");
    assert.equal(toDateString(today(new Date("2026-12-22T14:59:00Z"))), "2026-12-22");
    assert.equal(dayLabel(toDay("2026-12-23")), "12월 23일 (수)");
    assert.equal(toDay("2026-12-23"), makeDay(2026, 11, 23));
});

test("relative labels", () => {
    const now = toDay("2026-12-23");
    assert.deepEqual([0, 1, -3, 5].map((offset) => relativeLabel(now + offset, now)), ["오늘", "내일", "D + 3", "D - 5"]);
});

test("leading times are read, doubtful ones are not", () => {
    const read = (text) => {
        const found = leadingTime(text);
        return found && [found.start, found.end, found.rest];
    };
    assert.deepEqual(read("17시 회의"), [1020, null, "회의"]);
    assert.deepEqual(read("12시 10분 점심"), [730, null, "점심"]);
    assert.deepEqual(read("11시 반 브런치"), [690, null, "브런치"]);
    assert.deepEqual(read("14:30 치과"), [870, null, "치과"]);
    assert.deepEqual(read("2:00 강남"), [120, null, "강남"]);
    assert.deepEqual(read("4시-5시 미팅"), [240, 300, "미팅"]);
    assert.deepEqual(read("4시~5시 미팅"), [240, 300, "미팅"]);
    assert.deepEqual(read("오후 3시 치과"), [900, null, "치과"]);
    assert.deepEqual(read("오후 4시-5시 미팅"), [960, 1020, "미팅"]);
    assert.deepEqual(read("오전 12시 출발"), [0, null, "출발"]);
    for (const text of ["1400 강의", "(0900, 강의실)", "25시 뭐지", "4시에 만나", "회의 17시", "11시-1시 점심", "3:75 x", "오후 15시 x", "시험", ""]) {
        assert.equal(leadingTime(text), null, text);
    }
    assert.equal(spokenTime(1020), "17시");
    assert.equal(spokenTime(730), "12시 10분");
});

test("tags", () => {
    assert.deepEqual(splitTags("저녁 약속 #여행 #가족"), { title: "저녁 약속", tags: ["여행", "가족"] });
    assert.deepEqual(splitTags("C#은 언어 #공부"), { title: "C#은 언어", tags: ["공부"] });
    assert.deepEqual(parseTags("#a, b  #a"), ["a", "b"]);
    assert.equal(parseTags(Array.from({ length: 15 }, (unused, i) => `t${i}`).join(" ")).length, 10);
    assert.equal(parseTags("가".repeat(30))[0].length, 20);
});

test("weekly repeats", () => {
    const weekly = item({ start_date: "2026-12-22", repeat_type: "weekly", repeat_weekdays: [1, 3] });
    // starts on a Tuesday that isn't chosen, so that day is empty
    assert.deepEqual(dates(expand([weekly], none, ...range("2026-12-20", "2027-01-02"))), ["2026-12-23", "2026-12-28", "2026-12-30"]);
    assert.equal(repeatLabel(weekly), "매주 월·수");
    const ended = { ...weekly, repeat_until: "2026-12-28" };
    assert.deepEqual(dates(expand([ended], none, ...range("2026-12-01", "2027-02-01"))), ["2026-12-23", "2026-12-28"]);
});

test("one date's changes stay on that date", () => {
    const weekly = item({ title: "운동", start_date: "2026-12-21", repeat_type: "weekly", repeat_weekdays: [1, 3] });
    const changes = new Map([[weekly.id, new Map([
        ["2026-12-21", { is_done: true }],
        ["2026-12-23", { is_deleted: true }],
        ["2026-12-28", { title: "수영", memo: "수영복", is_done: false }]
    ])]]);
    const entries = expand([weekly], changes, ...range("2026-12-20", "2026-12-31"));
    assert.deepEqual(entries.map((e) => [e.date, e.title, e.memo, e.done]), [
        ["2026-12-21", "운동", "", true], ["2026-12-28", "수영", "수영복", false], ["2026-12-30", "운동", "", false]
    ]);
});

test("months and years without the date are skipped", () => {
    const monthly = item({ start_date: "2026-10-31", repeat_type: "monthly" });
    assert.deepEqual(dates(expand([monthly], none, ...range("2026-10-01", "2027-03-31"))), ["2026-10-31", "2026-12-31", "2027-01-31", "2027-03-31"]);
    const leap = item({ start_date: "2024-02-29", repeat_type: "yearly" });
    assert.deepEqual(dates(expand([leap], none, ...range("2024-01-01", "2029-01-01"))), ["2024-02-29", "2028-02-29"]);
});

test("a range is one bar per week and never shares a lane", () => {
    const trip = item({ title: "여행", start_date: "2026-12-26", end_date: "2026-12-28" });
    const same = [trip, item({ start_date: "2026-12-26", start_minute: 60 }), item({ start_date: "2026-12-28" })];
    const entries = expand(same, none, ...range("2026-12-20", "2027-01-02"));
    const first = packWeek(entries, toDay("2026-12-20"));
    const second = packWeek(entries, toDay("2026-12-27"));
    const tripBar = (week) => week.bars.find((bar) => bar.entry.title === "여행");
    assert.deepEqual([tripBar(first).from, tripBar(first).to, tripBar(first).startsHere, tripBar(first).endsHere], [6, 6, true, false]);
    assert.deepEqual([tripBar(second).from, tripBar(second).to, tripBar(second).startsHere, tripBar(second).endsHere], [0, 1, false, true]);

    // many random entries: no two bars may share a cell
    let seed = 7;
    const random = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const many = Array.from({ length: 60 }, () => {
        const start = toDay("2026-12-01") + random(31);
        return item({ start_date: toDateString(start), end_date: toDateString(start + (random(3) ? 0 : random(12))), start_minute: random(2) ? random(1440) : null });
    });
    for (const week of weeksOf({ year: 2026, month: 11 })) {
        const cells = new Set();
        const { bars, depth } = packWeek(expand(many, none, week, week + 6), week);
        for (const bar of bars) for (let column = bar.from; column <= bar.to; column += 1) {
            assert.ok(!cells.has(`${bar.lane}:${column}`));
            cells.add(`${bar.lane}:${column}`);
            assert.ok(depth[column] > bar.lane);
        }
    }
});

test("order: ranges, then timed, then by hand", () => {
    const entries = [
        item({ title: "c", start_date: "2026-12-23", sort_order: 1 }), item({ title: "b", start_date: "2026-12-23", start_minute: 600 }),
        item({ title: "d", start_date: "2026-12-23", sort_order: 2 }), item({ title: "a", start_date: "2026-12-22", end_date: "2026-12-24", sort_order: 9 })
    ];
    const week = packWeek(expand(entries.reverse(), none, ...range("2026-12-20", "2026-12-26")), toDay("2026-12-20"));
    assert.deepEqual(week.bars.map((bar) => bar.entry.title), ["a", "b", "c", "d"]);
    assert.equal(plainEntry(item({ start_date: null })).start, null);
});

test("holidays match the official 2027 list", () => {
    const found = [];
    for (let day = makeDay(2027, 0, 1); day < makeDay(2028, 0, 1); day += 1) if (holidaysOn(day).length) found.push(toDateString(day).slice(5));
    assert.deepEqual(found, ["01-01", "02-06", "02-07", "02-08", "02-09", "03-01", "05-01", "05-03", "05-05", "05-13", "06-06", "07-17",
        "07-19", "08-15", "08-16", "09-14", "09-15", "09-16", "10-03", "10-04", "10-09", "10-11", "12-25", "12-27"]);
    assert.deepEqual(holidaysOn(toDay("2026-12-25")), ["성탄절"]);
});

test("text colour on every palette colour", () => {
    const white = ["#ea98ad", "#a0a4f8", "#9e9ea4"];
    for (const color of [...white, "#9ecafc", "#fcd581", "#f0bfc0", "#ccbaf8", "#c8d2e2"]) {
        assert.equal(inkOn(color), white.includes(color) ? "#ffffff" : "#000000", color);
    }
});

test("a week with room for fewer lines hides entries behind +n", () => {
    const week = toDay("2026-12-20");
    const on = (from, to = from) => plainEntry(item({ start_date: toDateString(week + from), end_date: toDateString(week + to) }));
    // four things on Thursday, one of them lasting until Saturday
    const packed = packWeek([on(4, 6), on(4), on(4), on(4), on(1)], week);
    const roomy = fitWeek(packed, Infinity);
    assert.equal(roomy.shown.length, 5);
    assert.deepEqual(roomy.more, [0, 0, 0, 0, 0, 0, 0]);
    const tight = fitWeek(packed, 3);
    assert.deepEqual(tight.more, [0, 0, 0, 0, 2, 0, 0]);
    assert.equal(tight.shown.length, 3);
    // with one line the long bar has to go on all of its days
    assert.deepEqual(fitWeek(packed, 1).more, [0, 0, 0, 0, 4, 1, 1]);
    assert.equal(fitWeek(packed, 1).shown.length, 1);
    // a holiday name only takes a line nobody needs
    assert.deepEqual(fitWeek(packed, 4).holiday, [true, true, true, true, false, true, true]);
});

test("+n always has its line to itself and counts everything hidden", () => {
    let seed = 7;
    const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
    const week = toDay("2026-12-20");
    for (let round = 0; round < 300; round += 1) {
        const packed = packWeek(Array.from({ length: random(14) }, () => {
            const from = random(7);
            return plainEntry(item({ start_date: toDateString(week + from), end_date: toDateString(week + Math.min(from + random(4), 6)) }));
        }), week);
        const lines = 1 + random(5);
        const { shown, more } = fitWeek(packed, lines);
        for (let column = 0; column < 7; column += 1) {
            const on = (bars) => bars.filter((bar) => bar.from <= column && bar.to >= column);
            assert.equal(on(shown).length + more[column], on(packed.bars).length);
            assert.ok(on(shown).every((bar) => bar.lane < (more[column] ? lines - 1 : lines)));
        }
    }
});
