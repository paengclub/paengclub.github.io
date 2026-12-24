import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { toDay } from "../lib/calendar-core.js";

// the site's modules import each other from its root
register(`data:text/javascript,${encodeURIComponent(`export function resolve(name, context, next) {
    return next(name.startsWith("/lib/") ? new URL(".." + name, ${JSON.stringify(import.meta.url)}).href : name, context);
}`)}`);
const { ago, allEntries, arrange, byTag, shortDate, sortCards, sumUp, tagsOf, until } = await import("../lib/collections.js");

const now = toDay("2026-12-24");
let count = 0;
const item = (start, more = {}) => ({
    id: `i${count += 1}`, title: "일정", memo: "", start_date: start, end_date: start, start_minute: null, end_minute: null,
    tags: [], is_done: false, sort_order: count, repeat_type: null, repeat_weekdays: null, repeat_until: null, ...more
});

test("a repeat counts once for every past date and once ahead", () => {
    const weekly = item("2026-12-01", { repeat_type: "weekly", repeat_weekdays: [2] }); // Tuesdays: 1, 8, 15, 22 | 29
    const deleted = new Map([[weekly.id, new Map([["2026-12-08", { is_deleted: true }]])]]);
    const entries = allEntries([weekly], deleted, now);
    assert.deepEqual(entries.map((entry) => entry.date), ["2026-12-01", "2026-12-15", "2026-12-22", "2026-12-29"]);
    assert.deepEqual(sumUp(entries, now), { last: toDay("2026-12-22"), next: toDay("2026-12-29"), times: 3, total: 4 });
});

test("a repeat that has ended has nothing ahead", () => {
    const entries = allEntries([item("2026-12-01", { repeat_type: "weekly", repeat_weekdays: [2], repeat_until: "2026-12-10" })], new Map(), now);
    assert.equal(entries.length, 2);
    assert.equal(sumUp(entries, now).next, null);
});

test("ranges that are going on were last there today, dateless ones never", () => {
    const entries = allEntries([item("2026-12-20", { end_date: "2026-12-30" }), item(null, { end_date: null })], new Map(), now);
    assert.deepEqual(sumUp(entries, now), { last: now, next: null, times: 1, total: 2 });
});

test("ahead soonest first, past latest first", () => {
    const { ahead, undated, past } = arrange(allEntries([
        item("2026-01-01"), item("2027-03-01"), item(null, { end_date: null }), item("2026-12-24"), item("2026-12-25")
    ], new Map(), now), now);
    assert.deepEqual(ahead.map((entry) => entry.item.start_date), ["2026-12-25", "2027-03-01"]);
    assert.deepEqual(past.map((entry) => entry.item.start_date), ["2026-12-24", "2026-01-01"]);
    assert.equal(undated.length, 1);
});

test("one entry belongs to every tag it has", () => {
    const groups = byTag(allEntries([item("2026-12-01", { tags: ["지원", "민수"] }), item("2026-12-02", { tags: ["지원"] })], new Map(), now));
    assert.deepEqual([...groups].map(([tag, list]) => [tag, list.length]), [["지원", 2], ["민수", 1]]);
});

test("cards by date and by number, never happened last", () => {
    const cards = [{ name: "나", last: 5, times: 1 }, { name: "가", last: 9, times: 3 }, { name: "라", last: null, times: 0 }, { name: "다", last: 5, times: 2 }];
    assert.deepEqual(sortCards(cards, "recent").map((card) => card.name), ["가", "나", "다", "라"]);
    assert.deepEqual(sortCards(cards, "oldest").map((card) => card.name), ["나", "다", "가", "라"]);
    assert.deepEqual(sortCards(cards, "often").map((card) => card.name), ["가", "다", "나", "라"]);
});

test("how long ago", () => {
    const at = (date) => ago(toDay(date), now);
    assert.deepEqual(["2026-12-24", "2026-12-23", "2026-12-21", "2026-09-20", "2026-09-10", "2025-12-25", "2025-12-24", "2024-12-01"].map(at),
        ["오늘", "어제", "3일 전", "95일 전", "3달 전", "11달 전", "1년 전", "2년 전"]);
    assert.equal(until(now + 1, now), "내일");
    assert.equal(until(now + 3, now), "D - 3");
    assert.equal(shortDate(toDay("2026-12-01"), now), "12.1");
    assert.equal(shortDate(toDay("2024-12-01"), now), "24.12.1");
});

test("tags that mean a person", () => {
    const tags = ["지원", "원", "채민", "Alex", "학부재학", "허민"];
    assert.deepEqual(tagsOf([null, "팽지원[ 학부재학 / 컴퓨터학과 ]"], tags), ["지원"]);
    assert.deepEqual(tagsOf(["허채민"], tags), ["채민"]);
    assert.deepEqual(tagsOf(["alex Kim"], tags), ["Alex"]);
    assert.deepEqual(tagsOf(["허민"], tags), ["허민"]);
    assert.deepEqual(tagsOf(["", undefined], tags), []);
});
