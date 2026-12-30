// features/weight.js — 체중, a dashboard of what each person weighed: where they stand
// (cards), how it went (a canvas chart) and every record by day and person (a month,
// like the calendar's). Data: weight_people + weight_records; lib/weights.js does the
// sums.
//
// Private: only the people in verified_users see the tab, and only they get rows from
// the database, which is what decides. checkWeightAccess() asks it and shows or hides
// the tab's button; the answer is kept for the next start.
//
// The chart has three fixed granularities (년/주/일), no zoom: each buckets the same
// full history by month, week or day and plots one dot per bucket, whose value is the
// plain mean of the records inside it. Nothing is smoothed, interpolated or projected
// — every plotted value is measured data.
//
// The x axis is real time: a bucket sits at the mean date of its records, so
// the gap between two dots is proportional to the time between them, and the
// axis ends on the latest record rather than the start of its week. The plot is sized
// from the span at a per-view pixels-per-day scale rather than squeezed into the
// viewport — it grows as wide as the history needs and pans by dragging,
// opening on the most recent bucket. The y axis is a separate pinned canvas so
// it stays readable while the plot moves under it.
// Exports renderWeightTracker, cleanupWeightTracker, weightAllowed, checkWeightAccess.
import { supabase } from "/supabaseClient.js";
import { getCurrentSession, sessionReady } from "/features/auth.js";
import { icon } from "/features/calendar-forms.js";
import { page, redraw } from "/features/page.js";
import { WEEKDAYS, dayLabel, partsOf, toDateString, toDay, today, weeksOf } from "/lib/calendar-core.js";
import { el } from "/lib/dom.js";
import { cssVar, num } from "/lib/format.js";
import { closeButton, openMenu, openSheet, segmented, sheetHead, toast } from "/lib/sheet.js";
import { changes, monthKey, monthMean, monthParts, monthTitle, monthsWith, signed, summary } from "/lib/weights.js";

const padding = {
    top: 22,
    right: 20,
    bottom: 30,
    left: 40
};

// 년 plots one dot per month: a month's average is the useful yearly grain,
// where a single dot per year would flatten a whole season of change.
const VIEWS = [
    { key: "year", label: "년" },
    { key: "week", label: "주" },
    { key: "day", label: "일" }
];
const DEFAULT_VIEW = "week";
const dayMs = 24 * 60 * 60 * 1000;
// How much horizontal room one day of elapsed time gets, per view. Sets the
// plot's total width: coarser views compress time harder so their whole
// history stays reachable in a few drags.
const PX_PER_DAY = {
    // low enough that the whole history fits a desktop chart as an overview
    year: 1,
    week: 5,
    day: 14
};
// Sanity bound on the timeline's width, so an absurd span can't produce a plot
// that takes hundreds of drags to cross.
const MAX_PLOT_PX = 16000;

let canvas = null;
let ctx = null;
let axisCanvas = null;
let axisCtx = null;
let scroller = null;
let track = null;
let scrollHandler = null;
let scrollFrame = null;
let lastFrame = null;
let tooltip = null;
let emptyState = null;
let activeView = DEFAULT_VIEW;
let plottedPoints = [];
let weightData = [];
let ownerId = null; // the user weightData was loaded for
const EVERYONE = "all";
let shownId = EVERYONE; // whose numbers: a person's id, or everyone's
let shownMonth = null; // "2026-12" in the list of records, null = the latest
let resizeHandler = null;
let drag = null;
let dragMoved = false;

function parseDate(date) {
    return new Date(`${date}T00:00:00`);
}

function kg(weight) {
    return `${weight.toFixed(1)}kg`;
}

// --- bucketing -------------------------------------------------------------

function startOfWeek(date) {
    const start = new Date(date);
    // Monday-based: getDay() is 0=Sun, so shift Sunday to the end of the week.
    start.setDate(date.getDate() - ((date.getDay() + 6) % 7));
    start.setHours(0, 0, 0, 0);
    return start;
}

// A stable per-view key and the label shown in the tooltip. A week is labelled
// by its full Monday–Sunday range, so a record from Wednesday isn't read back
// as "the week of Monday" and mistaken for a Monday reading.
function bucketOf(date, view) {
    if (view === "year") {
        return {
            key: `m${date.getFullYear()}-${date.getMonth() + 1}`,
            fullLabel: `${date.getFullYear()}년 ${date.getMonth() + 1}월`
        };
    }
    if (view === "week") {
        const monday = startOfWeek(date);
        const sunday = new Date(monday);
        sunday.setDate(monday.getDate() + 6);
        const from = `${monday.getMonth() + 1}월 ${monday.getDate()}일`;
        const to = sunday.getMonth() === monday.getMonth()
            ? `${sunday.getDate()}일`
            : `${sunday.getMonth() + 1}월 ${sunday.getDate()}일`;
        return {
            key: `w${monday.getFullYear()}-${monday.getMonth() + 1}-${monday.getDate()}`,
            fullLabel: `${monday.getFullYear()}년 ${from} – ${to}`
        };
    }
    return {
        key: `d${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`,
        fullLabel: `${date.getFullYear()}년 ${date.getMonth() + 1}월 ${date.getDate()}일`
    };
}

// Collapse a person's records into one entry per bucket, keyed by bucket. The
// entry's weight is the plain mean of the records inside it, and its time is
// the mean of their dates — so a week whose only record is a Wednesday sits
// on that Wednesday, not on the Monday the week happens to start on.
function bucketRecords(records, view) {
    const buckets = new Map();

    for (const record of records) {
        const date = parseDate(record.date);
        const meta = bucketOf(date, view);
        if (!buckets.has(meta.key)) buckets.set(meta.key, { ...meta, weights: [], times: [] });
        const bucket = buckets.get(meta.key);
        bucket.weights.push(record.weight);
        bucket.times.push(date.getTime());
        bucket.lastDate = record.date;
    }

    for (const bucket of buckets.values()) {
        bucket.count = bucket.weights.length;
        bucket.weight = bucket.weights.reduce((sum, weight) => sum + weight, 0) / bucket.count;
        bucket.time = bucket.times.reduce((sum, time) => sum + time, 0) / bucket.count;
    }

    return buckets;
}

function shownPeople() {
    const one = weightData.filter((person) => person.id === shownId);
    return one.length ? one : weightData;
}

function buildChartModel() {
    const series = shownPeople()
        .map((person) => ({
            ...person,
            points: [...bucketRecords(person.records, activeView).values()].sort((a, b) => a.time - b.time)
        }))
        .filter((person) => person.points.length > 0);

    return { series, timeBounds: getTimeBounds() };
}

// --- scales ----------------------------------------------------------------

function niceStep(rawStep) {
    if (!Number.isFinite(rawStep) || rawStep <= 0) {
        return 1;
    }

    const magnitude = 10 ** Math.floor(Math.log10(rawStep));
    const normalized = rawStep / magnitude;

    if (normalized <= 1) {
        return magnitude;
    }
    if (normalized <= 2) {
        return 2 * magnitude;
    }
    if (normalized <= 2.5) {
        return 2.5 * magnitude;
    }
    if (normalized <= 5) {
        return 5 * magnitude;
    }
    return 10 * magnitude;
}

// The timeline runs from the first recorded day to the last — not from bucket
// to bucket — so the right edge is the most recent record, whatever the view.
function getTimeBounds() {
    const times = shownPeople().flatMap((person) => person.records.map((record) => parseDate(record.date).getTime()));
    return {
        minTime: Math.min(...times),
        maxTime: Math.max(...times)
    };
}

// Room kept between the plot edge and the nearest dot, in pixels — enough for
// the dot and its stroke, and no more.
const Y_EDGE_MARGIN_PX = 14;
// A near-flat window would otherwise magnify tenths of a kilo into cliffs.
const MIN_Y_SPAN_KG = 1;

// Weights that matter for the current window: every point in view, plus each
// series' nearest point just outside either edge, so a line entering from off
// screen still lands inside the plot instead of being cut at the top or bottom.
function weightsInView(series, fromTime, toTime) {
    const weights = [];
    for (const person of series) {
        let before = null;
        let after = null;
        for (const point of person.points) {
            if (point.time < fromTime) before = point;
            else if (point.time > toTime) {
                after = point;
                break;
            } else weights.push(point.weight);
        }
        if (before) weights.push(before.weight);
        if (after) weights.push(after.weight);
    }
    return weights;
}

// Fit the y range to what is on screen, so the visible data fills the plot
// height. The history's full range is much wider than any one window, and
// using it left the recent data squeezed into a quarter of the chart.
function getYBounds(weights, plotHeight) {
    let low = Math.min(...weights);
    let high = Math.max(...weights);
    if (high - low < MIN_Y_SPAN_KG) {
        const mid = (low + high) / 2;
        low = mid - MIN_Y_SPAN_KG / 2;
        high = mid + MIN_Y_SPAN_KG / 2;
    }

    // Convert the pixel margin into kilos at this scale.
    const usable = Math.max(plotHeight - 2 * Y_EDGE_MARGIN_PX, 1);
    const pad = ((high - low) / usable) * Y_EDGE_MARGIN_PX;
    const minWeight = low - pad;
    const maxWeight = high + pad;

    // Ticks fall on round values inside the range, rather than the range
    // being stretched outward to reach round values.
    const step = Math.max(0.1, niceStep((maxWeight - minWeight) / 4));
    const yTicks = [];
    for (let value = Math.ceil(minWeight / step) * step; value <= maxWeight + 1e-9; value += step) {
        yTicks.push(Math.round(value * 10) / 10);
    }

    return { minWeight, maxWeight, yTicks };
}

function sizeToDpr(target, context, width, height) {
    const dpr = window.devicePixelRatio || 1;
    target.width = Math.round(width * dpr);
    target.height = Math.round(height * dpr);
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    return dpr;
}

// The track carries the full timeline width — that overflow is what pans. The
// canvas itself stays viewport-sized and pinned, and redraws at an offset as
// the track scrolls under it. Drawing a plot-wide canvas instead would force
// the backing store down to a fraction of the device pixel ratio to stay inside
// the browser's canvas limits, which is what made the 일 line look stepped.
function resizeCanvas(spanMs) {
    const viewWidth = scroller.clientWidth;
    const height = scroller.clientHeight;
    const needed = padding.left + padding.right + (spanMs / dayMs) * PX_PER_DAY[activeView];
    const plotWidth = Math.min(Math.max(viewWidth, Math.round(needed)), MAX_PLOT_PX);

    track.style.width = `${plotWidth}px`;
    canvas.style.width = `${viewWidth}px`;
    sizeToDpr(canvas, ctx, viewWidth, height);
    sizeToDpr(axisCanvas, axisCtx, padding.left, height);

    return { width: plotWidth, viewWidth, height };
}

function createScales(rect, bounds) {
    const width = rect.width - padding.left - padding.right;
    const height = rect.height - padding.top - padding.bottom;
    return {
        x(time) {
            const span = bounds.maxTime - bounds.minTime;
            // A single bucket has no span to spread across, so centre it.
            const ratio = span <= 0 ? 0.5 : (time - bounds.minTime) / span;
            return padding.left + ratio * width;
        },
        y(weight) {
            const ratio = (weight - bounds.minWeight) / (bounds.maxWeight - bounds.minWeight);
            return padding.top + height - ratio * height;
        }
    };
}

// --- drawing ---------------------------------------------------------------

// Whole numbers of weeks, so 주 ticks always land on the same weekday.
const TICK_STEPS_DAYS = [1, 2, 3, 7, 14, 21, 28, 56, 91, 182, 364];
const TICK_STEPS_MONTHS = [1, 2, 3, 6, 12];

// 년 view: its dots are months, so its gridlines fall on month starts, every
// N months, aligned to January so each year gets a labelled line. The interval
// is a constant number of months; in pixels it varies by a few percent with
// month length, which reads as regular where day-stepped lines labelled
// "6/24" across several years would not.
function monthTicks(bounds, minGapPx) {
    const perMonth = 30.44 * PX_PER_DAY.year;
    const step = TICK_STEPS_MONTHS.find((months) => months * perMonth >= minGapPx)
        || TICK_STEPS_MONTHS[TICK_STEPS_MONTHS.length - 1];

    // first month start on or after the first record, on a multiple of step
    const first = new Date(bounds.minTime);
    let index = first.getFullYear() * 12 + first.getMonth() + (first.getDate() > 1 ? 1 : 0);
    index = Math.ceil(index / step) * step;

    const ticks = [];
    for (; ; index += step) {
        const year = Math.floor(index / 12);
        const month = index % 12;
        const time = new Date(year, month, 1).getTime();
        if (time > bounds.maxTime) break;
        ticks.push({ time, label: month === 0 ? `${year}년` : `${month + 1}월` });
    }
    return ticks;
}

// Gridlines are drawn on a fixed calendar interval, not at the buckets. Deriving
// them from the data put the lines at whatever irregular dates happened to have
// records, which gives an axis with no consistent scale to read against.
function axisTicks(bounds, minGapPx) {
    if (activeView === "year") return monthTicks(bounds, minGapPx);
    const perDay = PX_PER_DAY[activeView];
    const stepDays = TICK_STEPS_DAYS.find((days) => days * perDay >= minGapPx)
        || TICK_STEPS_DAYS[TICK_STEPS_DAYS.length - 1];
    const step = stepDays * dayMs;

    // Anchor on the latest record and walk back, so the right-most label is the
    // most recent date actually in the data.
    const ticks = [];
    for (let t = bounds.maxTime; t >= bounds.minTime; t -= step) {
        const date = new Date(t);
        ticks.push({ time: t, label: `${date.getMonth() + 1}/${date.getDate()}` });
    }
    return ticks.reverse();
}

// The y labels live on their own canvas pinned over the left edge, so they stay
// put while the plot scrolls beneath them.
function drawAxis(rect, bounds, scales) {
    axisCtx.clearRect(0, 0, padding.left, rect.height);
    axisCtx.font = "12px Pretendard Variable, Pretendard, -apple-system, BlinkMacSystemFont, sans-serif";
    axisCtx.textBaseline = "middle";
    axisCtx.textAlign = "right";
    axisCtx.fillStyle = cssVar("--app-muted", canvas);

    for (const weight of bounds.yTicks) {
        axisCtx.fillText(weight.toFixed(1), padding.left - 10, scales.y(weight));
    }
}

function drawGrid(rect, bounds, scales) {
    ctx.lineWidth = 1;
    ctx.font = "12px Pretendard Variable, Pretendard, -apple-system, BlinkMacSystemFont, sans-serif";

    for (const weight of bounds.yTicks) {
        const y = scales.y(weight);
        ctx.strokeStyle = cssVar("--app-line", canvas);
        ctx.beginPath();
        ctx.moveTo(padding.left, y);
        ctx.lineTo(rect.width - padding.right, y);
        ctx.stroke();
    }

    ctx.textBaseline = "top";
    ctx.textAlign = "center";
    for (const tick of axisTicks(bounds, 84)) {
        const x = scales.x(tick.time);

        ctx.strokeStyle = cssVar("--app-line", canvas);
        ctx.beginPath();
        ctx.moveTo(x, padding.top);
        ctx.lineTo(x, rect.height - padding.bottom);
        ctx.stroke();

        ctx.fillStyle = cssVar("--app-muted", canvas);
        ctx.fillText(tick.label, x, rect.height - padding.bottom + 12);
    }
}

function drawSeries(series, scales, rect) {
    plottedPoints = [];

    ctx.save();
    ctx.beginPath();
    ctx.rect(
        padding.left,
        padding.top,
        rect.width - padding.left - padding.right + 8, // the last dot lies on the edge
        rect.height - padding.top - padding.bottom
    );
    ctx.clip();

    series.forEach((person) => {
        const points = person.points.map((point) => ({
            ...point,
            x: scales.x(point.time),
            y: scales.y(point.weight),
            personName: person.name,
            color: person.color
        }));

        ctx.strokeStyle = person.color;
        ctx.lineWidth = 2.5;
        ctx.lineJoin = "round";
        ctx.lineCap = "round";
        ctx.beginPath();
        points.forEach((point, index) => {
            if (index === 0) ctx.moveTo(point.x, point.y);
            else ctx.lineTo(point.x, point.y);
        });
        ctx.stroke();

        points.forEach((point) => {
            plottedPoints.push(point);
            ctx.fillStyle = cssVar("--app-surface-strong", canvas);
            ctx.strokeStyle = person.color;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(point.x, point.y, 4.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
        });
    });

    ctx.restore();
}

// --- render orchestration --------------------------------------------------

function renderChart({ keepScroll = false } = {}) {
    if (!canvas || !ctx) return;
    const { series, timeBounds } = buildChartModel();
    const hasData = series.length > 0;
    const span = hasData ? timeBounds.maxTime - timeBounds.minTime : 0;
    const rect = resizeCanvas(span);

    emptyState.hidden = hasData;
    tooltip.hidden = true;

    if (!hasData) {
        ctx.clearRect(0, 0, rect.viewWidth, rect.height);
        axisCtx.clearRect(0, 0, padding.left, rect.height);
        plottedPoints = [];
        lastFrame = null;
        return;
    }

    // Open on the most recent bucket, the one you actually came to look at.
    if (!keepScroll) scroller.scrollLeft = scroller.scrollWidth;
    canvas.classList.toggle("is-pannable", scroller.scrollWidth > scroller.clientWidth);

    lastFrame = { series, rect, timeBounds };
    paintFrame();
}

// Everything is drawn in timeline coordinates; the canvas is just a moving
// window onto them, so panning only re-runs this.
function paintFrame() {
    if (!lastFrame || !canvas || !ctx) return;
    const { series, rect, timeBounds } = lastFrame;
    const offset = scroller.scrollLeft;

    // Which stretch of time is on screen right now (the pinned y axis covers
    // the first padding.left px of the view).
    const plotWidth = rect.width - padding.left - padding.right;
    const span = timeBounds.maxTime - timeBounds.minTime;
    const timeAt = (x) => span <= 0
        ? timeBounds.minTime
        : timeBounds.minTime + ((x - padding.left) / plotWidth) * span;
    const fromTime = timeAt(offset + padding.left);
    const toTime = timeAt(offset + rect.viewWidth - padding.right);

    const plotHeight = rect.height - padding.top - padding.bottom;
    const bounds = {
        ...timeBounds,
        ...getYBounds(weightsInView(series, fromTime, toTime), plotHeight)
    };
    const scales = createScales(rect, bounds);

    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.viewWidth, rect.height);
    ctx.translate(-offset, 0);

    drawAxis(rect, bounds, scales);
    // nothing of the plot under the pinned axis, where its edge would peek out
    ctx.save();
    ctx.beginPath();
    ctx.rect(offset + padding.left, 0, rect.viewWidth, rect.height);
    ctx.clip();
    drawGrid(rect, bounds, scales);
    drawSeries(series, scales, rect);
    ctx.restore();
}

function nearestPoint(event) {
    const rect = canvas.getBoundingClientRect();
    const pointer = {
        // the canvas is pinned to the scrollport, so add the scroll offset to
        // get back into timeline coordinates
        x: event.clientX - rect.left + scroller.scrollLeft,
        y: event.clientY - rect.top
    };

    return plottedPoints
        .map((point) => ({
            ...point,
            distance: Math.hypot(point.x - pointer.x, point.y - pointer.y)
        }))
        .filter((point) => point.distance <= 32)
        .sort((a, b) => a.distance - b.distance)[0];
}

function showTooltip(point) {
    if (!point) {
        tooltip.hidden = true;
        return;
    }

    // Say how many records went into the average, so a dot is never mistaken
    // for a single measurement.
    const detail = point.count > 1
        ? `${point.fullLabel} · ${kg(point.weight)} · ${point.count}회 평균`
        : `${point.fullLabel} · ${kg(point.weight)}`;

    tooltip.replaceChildren(
        el("strong", { text: point.personName }),
        document.createTextNode(detail)
    );

    // The tooltip lives outside the scroller, so convert the point back from
    // timeline coordinates to a position within the chart frame.
    tooltip.hidden = false;
    const frame = tooltip.parentElement.getBoundingClientRect();
    const width = tooltip.offsetWidth;
    const viewX = point.x - scroller.scrollLeft;
    const half = width / 2;

    // Keep it inside the frame rather than letting it hang off the panel.
    tooltip.style.left = `${Math.min(Math.max(viewX, half), Math.max(frame.width - half, half))}px`;

    // Flip below the dot when there is no room above.
    const flip = point.y - tooltip.offsetHeight - 12 < 0;
    tooltip.classList.toggle("is-below", flip);
    tooltip.style.top = `${point.y}px`;
}

// --- cards, controls, records ------------------------------------------------

function part(name) {
    return document.getElementById(`weight${name}`);
}

function changeText(value, goal) {
    // towards what this person wants, or away from it
    const good = goal === "gain" ? value > 0 : goal === "loss" ? value < 0 : false;
    return el("strong", { class: value === 0 || goal === "maintain" ? "" : good ? "good" : "bad", text: signed(value) });
}

function drawCards() {
    const now = today();
    part("Cards").replaceChildren(...weightData.map((person) => {
        const sum = summary(person.records, now);
        const head = el("header", {}, [el("i", { class: "cal-dot" }), el("strong", { text: person.name })]);
        const attributes = { class: `wt-card${shownPeople().includes(person) ? "" : " away"}`, style: `--cat:${person.color}` };
        if (!sum) return el("article", attributes, [head, el("p", { class: "muted-text", text: "아직 기록이 없어요" })]);
        const day = toDay(sum.latest.date);
        const shortDay = (record) => record.date.slice(2).split("-").map(Number).join(". ");
        const fact = (label, value, note = "") => el("div", {}, [
            el("small", { text: label }), typeof value === "string" ? el("strong", { text: value }) : value, note ? el("span", { text: note }) : null
        ]);
        head.append(el("small", { text: ["오늘", "어제"][now - day] || (now - day < 14 ? `${now - day}일 전` : dayLabel(day, partsOf(day).year !== partsOf(now).year)) }));
        return el("article", attributes, [
            el("div", { class: "wt-now" }, [head, el("p", {}, [el("b", { text: sum.latest.weight.toFixed(1) }), "kg"])]),
            el("div", { class: "wt-facts" }, [
                fact("7일 평균", sum.week === null ? "–" : sum.week.toFixed(1)),
                fact("지난주보다", sum.sinceWeek === null ? "–" : changeText(sum.sinceWeek, person.goal)),
                fact("4주 전보다", sum.sinceMonth === null ? "–" : changeText(sum.sinceMonth, person.goal)),
                fact("최저", sum.low.weight.toFixed(1), shortDay(sum.low)),
                fact("최고", sum.high.weight.toFixed(1), shortDay(sum.high))
            ])
        ]);
    }));
}

function drawControls() {
    part("Controls").replaceChildren(...[
        weightData.length > 1 ? segmented([[EVERYONE, "모두"], ...weightData.map((person) => [person.id, person.name])], shownPeople().length > 1 ? EVERYONE : shownId, (id) => {
            shownId = id;
            drawPage();
            renderChart();
        }, "누구의 기록") : null,
        segmented(VIEWS.map((view) => [view.key, view.label]), activeView, (view) => {
            activeView = view;
            redraw(part("Controls"), drawControls);
            renderChart();
        }, "그래프 단위")
    ].filter(Boolean));
}

function showMonth(key) {
    if (key === (shownMonth || monthsWith(weightData).pop())) return;
    const from = key > (shownMonth || "9") ? "from-right" : "from-left";
    shownMonth = key;
    redraw(part("Records"), drawRecords);
    part("Records").querySelector(".wt-month")?.classList.add(from);
}

// Every record of a month: one box a day, in it a chip per person.
function drawRecords() {
    const root = part("Records");
    const months = monthsWith(weightData);
    const now = today();
    if (!months.length) {
        root.replaceChildren();
        return;
    }
    const key = months.includes(shownMonth) ? shownMonth : months[months.length - 1];
    const at = months.indexOf(key);
    const { year, month } = monthParts(key);
    const people = shownPeople().map((person) => ({ ...person, byDate: new Map(person.records.map((record) => [record.date, record])), changes: changes(person.records) }));
    const step = (by, label, text) => el("button", {
        type: "button", "aria-label": label, title: label, "data-focus": label, disabled: months[at + by] ? null : "", text, onclick: () => showMonth(months[at + by])
    });
    const means = people.map((person) => ({ person, ...monthMean(person.records, key) })).filter((row) => row.mean !== null);

    const box = (day) => {
        const { month: ownMonth, date, weekday } = partsOf(day);
        if (ownMonth !== month) return el("div", { class: "wt-day outside" });
        const iso = toDateString(day);
        const found = people.map((person) => ({ person, record: person.byDate.get(iso) })).filter((row) => row.record);
        return el("button", {
            type: "button", class: `wt-day${weekday === 0 ? " red" : weekday === 6 ? " blue" : ""}${day === now ? " now" : ""}`, "data-focus": `day-${iso}`,
            disabled: day > now ? "" : null, "aria-label": [dayLabel(day), ...found.map(({ person, record }) => `${person.name} ${kg(record.weight)}`)].join(", "),
            onclick: () => openRecordForm(iso)
        }, [
            el("span", { class: "wt-date", text: String(date) }),
            ...found.map(({ person, record }) => {
                const change = person.changes.get(iso);
                return el("span", { class: "wt-chip", style: `--cat:${person.color}` }, [
                    el("i", { text: person.name }), el("b", { text: record.weight.toFixed(1) }), change === null ? null : el("small", { text: signed(change) })
                ]);
            })
        ]);
    };

    root.replaceChildren(
        el("header", { class: "wt-records-head" }, [
            el("div", { class: "cal-step" }, [step(-1, "이전 기록 달", "‹"), step(1, "다음 기록 달", "›")]),
            el("button", {
                type: "button", class: "cal-title", "aria-haspopup": "dialog", "aria-label": `${monthTitle(key)}, 월 선택`, "data-focus": "month",
                onclick: (event) => openMenu(event.currentTarget, "기록이 있는 달", [...months].reverse().map((other) => ({
                    label: monthTitle(other), active: other === key, run: () => showMonth(other),
                    note: shownPeople().map((person) => monthMean(person.records, other).mean).map((value) => (value === null ? "–" : value.toFixed(1))).join(" · ")
                })))
            }, [monthTitle(key), el("span", { "aria-hidden": "true" })]),
            el("div", { class: "wt-means" }, means.map((row) => el("span", { style: `--cat:${row.person.color}` }, [
                el("i", { class: "cal-dot" }), "평균 ", el("strong", { text: row.mean.toFixed(1) }), row.change === null ? null : el("small", { text: signed(row.change) })
            ])))
        ]),
        el("div", { class: "wt-weekdays", "aria-hidden": "true" }, WEEKDAYS.map((name, index) => el("span", { class: index === 0 ? "red" : index === 6 ? "blue" : "", text: name }))),
        el("div", { class: "wt-month" }, weeksOf({ year, month }).flatMap((start) => [0, 1, 2, 3, 4, 5, 6].map((offset) => box(start + offset))))
    );
}

// Everything but the chart, which needs its size and is drawn by renderChart().
function drawPage() {
    redraw(document.querySelector(".weight-page"), () => {
        drawCards();
        drawControls();
        drawRecords();
    });
    document.getElementById("weightAdd").hidden = weightData.length === 0;
}

// --- who may see this ---------------------------------------------------------

const ACCESS_KEY = "weight-tab"; // the user who may, as far as this device knows

export function weightAllowed() {
    const id = getCurrentSession()?.user?.id;
    return Boolean(id) && localStorage.getItem(ACCESS_KEY) === id;
}

function showTab() {
    for (const button of document.querySelectorAll('[data-page="4"]')) button.hidden = !weightAllowed();
}

// Resolves to whether the answer is a new one.
export async function checkWeightAccess() {
    const before = weightAllowed();
    showTab();
    const id = getCurrentSession()?.user?.id;
    if (ownerId !== id) weightData = []; // never one user's data for the next
    if (id && await sessionReady()) {
        const { data, error } = await supabase.from("verified_users").select("user_id"); // only one's own row is readable
        if (error || id !== getCurrentSession()?.user?.id) return false;
        if (data.length) localStorage.setItem(ACCESS_KEY, id);
        else localStorage.removeItem(ACCESS_KEY);
    } else if (!id) {
        localStorage.removeItem(ACCESS_KEY);
    }
    showTab();
    return before !== weightAllowed();
}

async function loadWeightData() {
    const id = getCurrentSession()?.user?.id;
    const [peopleResult, recordsResult] = await Promise.all([
        supabase
            .from("weight_people")
            .select("id, name, goal, color, sort_order")
            .order("sort_order", { ascending: true })
            .order("name", { ascending: true }),
        supabase
            .from("weight_records")
            .select("person_id, record_date, weight, memo, recorded_by")
            .order("record_date", { ascending: true })
    ]);

    if (peopleResult.error) throw peopleResult.error;
    if (recordsResult.error) throw recordsResult.error;

    const recordsByPerson = new Map();
    for (const record of recordsResult.data || []) {
        if (!recordsByPerson.has(record.person_id)) recordsByPerson.set(record.person_id, []);
        recordsByPerson.get(record.person_id).push({
            date: record.record_date,
            weight: num(record.weight),
            memo: record.memo || "",
            mine: Boolean(record.recorded_by) && record.recorded_by === id
        });
    }

    ownerId = id;
    weightData = (peopleResult.data || []).map((person) => ({
        id: person.id,
        name: person.name,
        goal: person.goal,
        color: person.color,
        records: recordsByPerson.get(person.id) || []
    }));
}

// --- adding a record --------------------------------------------------------

const PERSON_KEY = "weight-person"; // whom this device recorded last

// Puts a saved (or, with weight null, a deleted) record into the loaded data.
function putRecord(personId, date, weight) {
    const person = weightData.find((row) => row.id === personId);
    if (!person) return;
    person.records = person.records.filter((record) => record.date !== date);
    if (weight !== null) person.records.push({ date, weight, memo: "", mine: true });
    shownMonth = monthKey(date);
    person.records.sort((a, b) => a.date.localeCompare(b.date));
    if (!canvas) return;
    drawPage();
    renderChart({ keepScroll: true });
}

// before: the weight that was there, or null. weight null deletes.
async function saveRecord(personId, date, before, weight) {
    const table = supabase.from("weight_records");
    const query = weight === null ? table.delete().eq("person_id", personId).eq("record_date", date)
        : before === null ? table.insert({ person_id: personId, record_date: date, weight })
            : table.update({ weight }).eq("person_id", personId).eq("record_date", date);
    const { data, error } = await query.select("id");
    if (error) throw error;
    // the database skips rows it refuses without calling it an error
    if (!data?.length) throw new Error("no rows were changed");
    putRecord(personId, date, weight);
}

function openRecordForm(day = null) {
    const now = toDateString(today());
    const find = (id) => weightData.find((row) => row.id === id);
    let person = find(shownId) || find(localStorage.getItem(PERSON_KEY)) || weightData[0];
    // a day from the list of records: whoever has none there yet
    if (day && shownPeople().length > 1 && person.records.some((record) => record.date === day)) {
        person = weightData.find((row) => !row.records.some((record) => record.date === day)) || person;
    }
    const date = el("input", { type: "date", class: "form-control", max: now, min: "2000-01-01", value: day || now, "data-focus": "date", onchange: () => {
        if (!date.value || date.value > now) date.value = now;
        sheet.redraw();
    } });
    const weight = el("input", {
        type: "text", inputmode: "decimal", class: "weight-input", maxlength: "5", placeholder: "0.0", "aria-label": "체중 (kg)", "data-focus": "weight", autocomplete: "off", enterkeyhint: "done",
        oninput: () => {
            weight.value = weight.value.replace(",", ".").replace(/[^\d.]/g, "");
            sync();
        },
        onkeydown: (event) => {
            if (event.key === "Enter" && !event.isComposing) save(value());
        }
    });
    const status = el("p", { class: "weight-note", role: "status" });
    const submit = el("button", { type: "button", class: "primary-button", onclick: () => save(value()) });
    const remove = el("button", { type: "button", class: "text-action danger", text: "이 기록 삭제", onclick: () => save(null) });

    const existing = () => person.records.find((record) => record.date === date.value) || null;
    // one decimal is what the history has; anything a person can't weigh is a typo
    const value = () => {
        const entered = Math.round(Number(weight.value) * 10) / 10;
        return weight.value && entered >= 20 && entered < 300 ? entered : undefined;
    };
    const sync = () => {
        const there = existing();
        const last = person.records.filter((record) => record.date < date.value).pop();
        const locked = there && !there.mine;
        status.textContent = locked ? `이 날짜에는 이미 ${kg(there.weight)} 기록이 있어요. 여기서 넣은 기록만 바꿀 수 있어요.`
            : there ? `이 날짜에 넣은 ${kg(there.weight)} 기록을 바꿔요.`
                : last ? `지난 기록 ${dayLabel(toDay(last.date))} · ${kg(last.weight)}` : "첫 기록이에요.";
        submit.textContent = there && !locked ? "바꾸기" : "기록하기";
        submit.disabled = Boolean(locked) || value() === undefined;
        weight.disabled = Boolean(locked);
        remove.hidden = !there?.mine;
    };
    const save = async (next) => {
        if (next === undefined || submit.dataset.busy) return;
        const { id } = person;
        const day = date.value;
        const before = existing()?.weight ?? null;
        if (before === null && next === null || existing() && !existing().mine) return;
        submit.dataset.busy = "true";
        submit.disabled = true;
        try {
            await saveRecord(id, day, before, next);
        } catch (error) {
            console.error("weight save failed:", error.message);
            delete submit.dataset.busy;
            sync();
            toast(error.code === "23505" ? "그 사이에 같은 날짜의 기록이 생겼어요. 새로고침해 주세요" : "저장하지 못했어요. 다시 시도해 주세요", { danger: true });
            return;
        }
        localStorage.setItem(PERSON_KEY, id);
        sheet.close();
        toast(next === null ? "삭제했어요" : `${kg(next)} 기록했어요`, { action: "실행 취소", run: () => {
            saveRecord(id, day, next, before).catch(() => toast("되돌리지 못했어요. 다시 시도해 주세요", { danger: true }));
        } });
    };

    const sheet = openSheet({
        label: "체중 기록",
        className: "sheet-weight",
        draw: (body, self) => {
            body.replaceChildren(
                sheetHead("체중 기록", { right: closeButton(self) }),
                weightData.length > 1 ? segmented(weightData.map((row) => [row.id, row.name]), person.id, (id) => {
                    person = weightData.find((row) => row.id === id);
                    self.redraw();
                }, "누구의 기록") : el("strong", { text: person.name }),
                el("label", { class: "weight-value" }, [weight, el("span", { text: "kg" })]),
                el("label", { class: "cal-field" }, [el("span", { text: "날짜" }), date]),
                status, submit, remove
            );
            sync();
        }
    });
    weight.focus({ preventScroll: true });
}

function renderShell() {
    const root = document.getElementById("screen");
    root.append(page("체중", {
        className: "weight-page",
        actions: [el("button", { type: "button", id: "weightAdd", class: "primary-button compact", hidden: "", text: "+ 기록", onclick: () => openRecordForm() })]
    }, [
        el("div", { id: "weightCards", class: "wt-cards" }),
        el("section", { class: "wt-trend", "aria-label": "체중 추이" }, [
            el("div", { id: "weightControls", class: "wt-controls" }),
            el("div", { class: "chart-wrap" }, [
                el("canvas", { id: "weightAxis", class: "chart-axis", "aria-hidden": "true" }),
                el("div", { class: "chart-scroll", id: "weightScroll" }, [
                    el("div", { class: "chart-track", id: "weightTrack" }, [
                        el("canvas", { id: "weightChart", "aria-label": "시간별 체중 변화 선 그래프" })
                    ])
                ]),
                // outside the scroller: inside it, a tooltip near either edge
                // gets clipped by the overflow
                el("div", { class: "tooltip", id: "weightTooltip", hidden: "" }),
                el("div", { class: "empty", id: "weightEmptyState", hidden: "", text: "아직 기록이 없어요" })
            ])
        ]),
        el("section", { id: "weightRecords", class: "wt-records", "aria-label": "날짜별 기록" })
    ]));
}

function bindControls() {
    canvas.addEventListener("mousemove", (event) => {
        if (drag) return;
        showTooltip(nearestPoint(event));
    });
    canvas.addEventListener("mouseleave", () => {
        tooltip.hidden = true;
    });
    // click/tap so touch devices (no hover) can still read a point's exact value
    canvas.addEventListener("click", (event) => {
        // ignore the click that ends a pan
        if (dragMoved) return;
        const point = nearestPoint(event);
        showTooltip(point);
        // the records below go to that time
        if (point) showMonth(monthKey(point.lastDate));
    });

    // Grab-and-drag panning with a mouse, in place of a scrollbar. Fingers use the
    // browser's own scrolling (touch-action in style.css): it glides on, and a drag
    // that starts slightly slanted is not lost to the page.
    canvas.addEventListener("pointerdown", (event) => {
        if (event.pointerType !== "mouse" || event.button !== 0) return;
        if (scroller.scrollWidth <= scroller.clientWidth) return;
        drag = { x: event.clientX, from: scroller.scrollLeft };
        dragMoved = false;
        tooltip.hidden = true;
        // capture keeps the pan alive if the pointer leaves the canvas; not
        // being able to capture is not a reason to abandon the drag
        try {
            canvas.setPointerCapture(event.pointerId);
        } catch (error) {
            /* no active pointer to capture */
        }
        canvas.classList.add("is-grabbing");
    });

    canvas.addEventListener("pointermove", (event) => {
        if (!drag) return;
        const delta = event.clientX - drag.x;
        if (Math.abs(delta) > 3) dragMoved = true;
        scroller.scrollLeft = drag.from - delta;
        // Repaint straight from the drag rather than waiting on the scroll
        // event, so the plot tracks the pointer with no lag.
        paintFrame();
    });

    const endDrag = (event) => {
        if (!drag) return;
        drag = null;
        canvas.classList.remove("is-grabbing");
        if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    };
    canvas.addEventListener("pointerup", endDrag);
    canvas.addEventListener("pointercancel", endDrag);

    resizeHandler = () => renderChart({ keepScroll: true });
    window.addEventListener("resize", resizeHandler);
    window.addEventListener("themechange", resizeHandler); // the canvas has the old colours

    // Panning moves the window, so repaint with the new offset — coalesced to
    // one repaint per frame.
    scrollHandler = () => {
        // its position was resolved against the old offset
        tooltip.hidden = true;
        if (scrollFrame !== null) return;
        scrollFrame = window.requestAnimationFrame(() => {
            scrollFrame = null;
            paintFrame();
        });
    };
    scroller.addEventListener("scroll", scrollHandler, { passive: true });
}

export function cleanupWeightTracker() {
    if (resizeHandler) {
        window.removeEventListener("resize", resizeHandler);
        window.removeEventListener("themechange", resizeHandler);
    }
    if (scrollHandler && scroller) scroller.removeEventListener("scroll", scrollHandler);
    if (scrollFrame !== null) window.cancelAnimationFrame(scrollFrame);
    resizeHandler = null;
    scrollHandler = null;
    scrollFrame = null;
    lastFrame = null;
    drag = null;
    dragMoved = false;
    canvas = null;
    ctx = null;
    axisCanvas = null;
    axisCtx = null;
    scroller = null;
    track = null;
    tooltip = null;
    emptyState = null;
}

export async function renderWeightTracker() {
    cleanupWeightTracker();
    const root = document.getElementById("screen");
    if (!root) return;
    root.replaceChildren();
    renderShell();

    canvas = document.getElementById("weightChart");
    ctx = canvas.getContext("2d");
    axisCanvas = document.getElementById("weightAxis");
    axisCtx = axisCanvas.getContext("2d");
    scroller = document.getElementById("weightScroll");
    track = document.getElementById("weightTrack");
    tooltip = document.getElementById("weightTooltip");
    emptyState = document.getElementById("weightEmptyState");
    plottedPoints = [];
    bindControls();

    // Coming back to the tab: paint the records we already have straight away
    // and refresh underneath, rather than showing a spinner for data that has
    // almost certainly not changed.
    const hadData = weightData.length > 0;
    if (hadData) {
        drawPage();
        renderChart();
    } else {
        emptyState.hidden = false;
        emptyState.textContent = "불러오는 중…";
    }

    try {
        await loadWeightData();
        if (!canvas) return; // left the tab while loading
        emptyState.textContent = "아직 기록이 없어요";
        drawPage();
        renderChart({ keepScroll: hadData });
    } catch (error) {
        console.warn(error);
        if (!canvas || hadData) return; // keep showing what we had
        emptyState.hidden = false;
        emptyState.textContent = "체중 기록을 불러오지 못했어요.";
    }
}
