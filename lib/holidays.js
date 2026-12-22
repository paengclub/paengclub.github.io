// lib/holidays.js — Korean public holidays (관공서의 공휴일에 관한 규정), pure data +
// rules, no DOM. Covers the years in LUNAR; other years return nothing rather
// than a half-right list. To extend: add a year's three lunar dates.

const DAY_MS = 86400000;

// solar dates of 설날 / 부처님오신날 / 추석
const LUNAR = {
    2026: ["02-17", "05-24", "09-25"],
    2027: ["02-07", "05-13", "09-15"],
    2028: ["01-27", "05-02", "10-03"],
    2029: ["02-13", "05-20", "09-22"],
    2030: ["02-03", "05-09", "09-12"],
    2031: ["01-23", "05-28", "10-01"]
};

// one-off days: elections (temporary holidays get added here too)
const EXTRA = {
    "2026-06-03": "지방선거",
    "2028-04-12": "국회의원선거"
};

const cache = new Map();

function buildYear(year) {
    const names = new Map(); // day number -> [names]
    const dayOf = (monthDay) => Date.parse(`${year}-${monthDay}T00:00:00Z`) / DAY_MS;
    const weekday = (day) => new Date(day * DAY_MS).getUTCDay();
    const add = (day, name) => names.set(day, [...(names.get(day) || []), name]);

    const [seollal, buddha, chuseok] = LUNAR[year].map(dayOf);
    // [day, name, which overlaps earn a substitute day]
    //   "weekend": Saturday, Sunday or another holiday; "sunday": Sunday or
    //   another holiday (설날/추석 연휴); null: never
    const days = [
        [dayOf("01-01"), "신정", null],
        [seollal - 1, "설날 연휴", "sunday"], [seollal, "설날", "sunday"], [seollal + 1, "설날 연휴", "sunday"],
        [dayOf("03-01"), "삼일절", "weekend"],
        [dayOf("05-01"), "노동절", "weekend"],
        [dayOf("05-05"), "어린이날", "weekend"],
        [buddha, "부처님오신날", "weekend"],
        [dayOf("06-06"), "현충일", null],
        [dayOf("07-17"), "제헌절", "weekend"],
        [dayOf("08-15"), "광복절", "weekend"],
        [chuseok - 1, "추석 연휴", "sunday"], [chuseok, "추석", "sunday"], [chuseok + 1, "추석 연휴", "sunday"],
        [dayOf("10-03"), "개천절", "weekend"],
        [dayOf("10-09"), "한글날", "weekend"],
        [dayOf("12-25"), "성탄절", "weekend"]
    ];
    for (const [day, name] of days) add(day, name);
    for (const [date, name] of Object.entries(EXTRA)) {
        if (date.startsWith(`${year}-`)) add(Date.parse(`${date}T00:00:00Z`) / DAY_MS, name);
    }

    // A substitute is the next day that is neither a weekend nor a holiday.
    // Two holidays on one date earn one substitute between them.
    const seen = new Set();
    for (const [day, , rule] of days) {
        if (!rule || seen.has(day)) continue;
        const wd = weekday(day);
        const clash = days.filter(([other]) => other === day).length > 1;
        if (!(clash || wd === 0 || (rule === "weekend" && wd === 6))) continue;
        seen.add(day);
        // 설날/추석: the substitute comes after the whole 연휴
        let next = day + 1;
        while (names.has(next) || weekday(next) === 0 || weekday(next) === 6) next += 1;
        add(next, "대체공휴일");
    }
    return names;
}

// Holiday names on a day, given as a UTC day number (Date.UTC(...) / 86400000).
export function holidaysOn(day) {
    const year = new Date(day * DAY_MS).getUTCFullYear();
    if (!LUNAR[year]) return [];
    if (!cache.has(year)) cache.set(year, buildYear(year));
    return cache.get(year).get(day) || [];
}
