import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { toDay } from "../lib/calendar-core.js";

// the site's modules import each other from its root
register(`data:text/javascript,${encodeURIComponent(`export function resolve(name, context, next) {
    return next(name.startsWith("/lib/") ? new URL(".." + name, ${JSON.stringify(import.meta.url)}).href : name, context);
}`)}`);
const { changes, difference, monthMean, monthTitle, monthsWith, signed, summary } = await import("../lib/weights.js");

const now = toDay("2026-12-31");
const at = (date, weight) => ({ date, weight });
const records = [at("2026-08-07", 72), at("2026-11-28", 69), at("2026-12-20", 68.2), at("2026-12-24", 67.8), at("2026-12-25", 67), at("2026-12-31", 67.5)];

test("summary compares the means of seven days", () => {
    const sum = summary(records, now);
    assert.equal(sum.latest.weight, 67.5);
    assert.equal(sum.week.toFixed(2), "67.25"); // 25 to 31 December
    assert.equal(sum.sinceWeek, -0.7); // 67.3 as shown, against 68.0 (18 to 24 December)
    assert.equal(sum.sinceMonth, -1.7); // against 27 November to 3 December
    assert.deepEqual([sum.low.date, sum.high.date], ["2026-12-25", "2026-08-07"]);
});

test("summary leaves out what there are no records for", () => {
    const sum = summary([at("2026-08-07", 72)], now);
    assert.deepEqual([sum.week, sum.sinceWeek, sum.sinceMonth], [null, null, null]);
    assert.equal(summary([], now), null);
});

test("of equal weights the latest day is the extreme", () => {
    assert.equal(summary([at("2026-12-01", 67), at("2026-12-02", 67)], now).low.date, "2026-12-02");
});

test("months: which there are, their means, against the last one with records", () => {
    assert.deepEqual(monthsWith([{ records }, { records: [at("2026-10-01", 60)] }]), ["2026-08", "2026-10", "2026-11", "2026-12"]);
    assert.deepEqual(monthMean(records, "2026-11"), { mean: 69, change: -3 });
    assert.deepEqual(monthMean(records, "2026-08"), { mean: 72, change: null });
    assert.deepEqual(monthMean(records, "2026-10"), { mean: null, change: null });
    assert.equal(monthTitle("2026-08"), "2026년 8월");
});

test("changes from record to record, written with their sign", () => {
    const list = changes(records);
    assert.equal(list.get("2026-08-07"), null);
    assert.equal(signed(list.get("2026-12-25")), "−0.8");
    assert.equal(signed(list.get("2026-12-31")), "+0.5");
    assert.equal(signed(difference(67.04, 66.96)), "0.0");
});
