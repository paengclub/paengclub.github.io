import test from "node:test";
import assert from "node:assert/strict";
import { dailyMessage } from "../supabase/functions/push/daily.js";

const DAY = "2026-12-31"; // a Thursday
let made = 0;
const item = (title, more = {}) => ({
    id: `i${made += 1}`, title, start_date: DAY, end_date: DAY, start_minute: null, is_done: false, sort_order: made,
    created_at: "2026-12-01T00:00:00Z", repeat_type: null, repeat_weekdays: null, repeat_until: null, ...more
});
const say = (items, slot = "morning", overrides = []) => dailyMessage({ items, overrides }, DAY, slot);

test("what is left, timed ones first and with their time", () => {
    const items = [item("장보기"), item("회의", { start_minute: 600 }), item("빨래", { is_done: true })];
    assert.deepEqual(say(items), { title: "오늘 할 일 2개", body: "10시 회의 · 장보기" });
    assert.deepEqual(say(items, "evening"), { title: "아직 2개 남았어요", body: "10시 회의 · 장보기" });
});

test("nothing left, nothing said", () => {
    assert.equal(say([]), null);
    assert.equal(say([item("빨래", { is_done: true })]), null);
});

test("four are named, the rest is counted, long titles are cut", () => {
    assert.equal(say(["a", "b", "c", "d"].map((t) => item(t))).body, "a · b · c · d");
    assert.equal(say(["a", "b", "c", "d", "e", "f"].map((t) => item(t))).body, "a · b · c · d 외 2개");
    assert.equal([...say([item("가".repeat(200))]).body].length, 40);
});

test("a range counts every morning, but only on its last evening", () => {
    const going = item("여행", { start_date: "2026-12-30", end_date: "2027-01-02" });
    assert.equal(say([going]).title, "오늘 할 일 1개");
    assert.equal(say([going], "evening"), null);
    assert.equal(say([item("여행", { start_date: "2026-12-30" })], "evening").body, "여행");
});

test("repeats follow their weekday and that date's own changes", () => {
    const sport = item("운동", { start_date: "2026-12-03", end_date: "2026-12-03", repeat_type: "weekly", repeat_weekdays: [4] });
    const change = (more) => [{ item_id: sport.id, occurrence_date: DAY, title: null, sort_order: null, is_done: false, is_deleted: false, ...more }];
    assert.equal(say([sport]).body, "운동");
    assert.equal(say([{ ...sport, repeat_weekdays: [5] }]), null);
    assert.equal(say([sport], "morning", change({ title: "수영" })).body, "수영");
    assert.equal(say([sport], "morning", change({ is_done: true })), null);
    assert.equal(say([sport], "morning", change({ is_deleted: true })), null);
});
