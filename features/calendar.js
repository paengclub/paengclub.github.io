// features/calendar.js — 캘린더, a Planit-style calendar + to-do list.
// Every entry is both a schedule and a to-do: it has a checkbox, a category
// (which gives it its colour) and optional #tags. An entry without a date
// lives in 언젠가.
//
// Who sees what is decided by row-level security (migrations/20261223_calendar.sql),
// never here: this file asks for a person's entries and draws whatever comes
// back. canOpen() only picks which message to show when nothing can come back.
// Exports renderCalendar, cleanupCalendar.
import { supabase } from "/supabaseClient.js";
import { getCurrentSession, signInWithGoogle } from "/features/auth.js";
import { el, svg } from "/lib/dom.js";
import { holidaysOn } from "/lib/holidays.js";

const DAY_MS = 86400000;
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
const PAGE_SIZE = 1000; // the API never returns more rows than this at once
const MAX_TAGS = 10;
const MAX_TAG_LENGTH = 20;
const NEW_CATEGORY_COLORS = ["#38d9a9", "#ff922b", "#748ffc", "#f783ac", "#a9e34b", "#868e96"];
const FALLBACK_COLOR = "#868e96";

const VISIBILITY = {
    public: { label: "전체 공개", hint: "로그인하지 않은 사람도 볼 수 있어요" },
    members: { label: "로그인 사용자 공개", hint: "구글 계정으로 로그인한 누구나 볼 수 있어요" },
    followers: { label: "팔로워 공개", hint: "내가 팔로우를 수락한 사람만 볼 수 있어요" },
    private: { label: "비공개", hint: "나만 볼 수 있어요" }
};

const ITEM_COLUMNS = "id, user_id, category_id, title, memo, start_date, end_date, start_minute, end_minute, tags, is_done, created_at";
const CATEGORY_COLUMNS = "id, user_id, name, color, visibility, sort_order";

// Loaded data survives tab switches, but belongs to one signed-in user:
// resetForUser() drops all of it when that changes, so a private calendar
// never stays on screen after signing out.
let dataUser; // undefined = nothing loaded yet, null = guest
let people = [];
let calendars = [];
let follows = [];
let categories = [];
let itemsByOwner = new Map();

let viewerId = null;
let mode = "month"; // "month" | "browse"
let month = null; // { year, month: 0-11 }
let selectedDay = null; // day number
let browse = { categoryId: null, tag: null, status: "all" };
let quickCategoryId = null;
let drafts = { day: "", someday: "" };
let narrowQuery = null;

// --- dates: whole days as numbers, so nothing depends on the time zone ---

function toDay(dateString) {
    return Date.parse(`${dateString}T00:00:00Z`) / DAY_MS;
}

function toDateString(day) {
    return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

function today() {
    const now = new Date();
    return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / DAY_MS;
}

function weekdayOf(day) {
    return new Date(day * DAY_MS).getUTCDay();
}

function monthOf(day) {
    const date = new Date(day * DAY_MS);
    return { year: date.getUTCFullYear(), month: date.getUTCMonth() };
}

function shiftMonth({ year, month: index }, by) {
    return monthOf(Date.UTC(year, index + by, 1) / DAY_MS);
}

function dayLabel(day, withYear = false) {
    const date = new Date(day * DAY_MS);
    const year = withYear ? `${date.getUTCFullYear()}년 ` : "";
    return `${year}${date.getUTCMonth() + 1}월 ${date.getUTCDate()}일 (${WEEKDAYS[date.getUTCDay()]})`;
}

function timeLabel(minute) {
    return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}

function minuteOf(value) {
    if (!value) return null;
    const [h, m] = value.split(":").map(Number);
    return h * 60 + m;
}

// --- people and permissions ---

function myId() {
    return getCurrentSession()?.user?.id || null;
}

function displayName(id) {
    const person = people.find((row) => row.id === id);
    return person?.nickname || person?.display_name || "Paengclub member";
}

function calendarOf(id) {
    return calendars.find((row) => row.user_id === id) || null;
}

function myFollow(ownerId) {
    return follows.find((row) => row.owner_id === ownerId && row.follower_id === myId()) || null;
}

function pendingRequests() {
    return follows.filter((row) => row.owner_id === myId() && row.status === "pending");
}

function canOpen(calendar) {
    if (!calendar) return false;
    if (calendar.user_id === myId()) return true;
    if (calendar.visibility === "public") return true;
    if (calendar.visibility === "members") return Boolean(myId());
    if (calendar.visibility === "followers") return myFollow(calendar.user_id)?.status === "accepted";
    return false;
}

function isMine() {
    return Boolean(viewerId) && viewerId === myId();
}

function categoriesOf(ownerId) {
    return categories
        .filter((row) => row.user_id === ownerId)
        .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
}

function categoryOf(item) {
    return categories.find((row) => row.id === item.category_id) || null;
}

function colorOf(item) {
    return categoryOf(item)?.color || FALLBACK_COLOR;
}

function viewerItems() {
    return itemsByOwner.get(viewerId) || [];
}

// --- loading ---

function resetForUser() {
    if (dataUser === myId()) return;
    dataUser = myId();
    people = [];
    calendars = [];
    follows = [];
    categories = [];
    itemsByOwner = new Map();
    viewerId = null;
    browse = { categoryId: null, tag: null, status: "all" };
    quickCategoryId = null;
    drafts = { day: "", someday: "" };
}

async function rows(query) {
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
}

async function loadBase() {
    const user = dataUser;
    const [nextPeople, nextCalendars, nextFollows, nextCategories] = await Promise.all([
        rows(supabase.from("profiles").select("id, display_name, nickname, avatar_url").order("created_at", { ascending: true })),
        rows(supabase.from("calendars").select("user_id, visibility, is_active").order("created_at", { ascending: true })),
        user ? rows(supabase.from("calendar_follows").select("owner_id, follower_id, status, created_at").order("created_at", { ascending: true })) : [],
        rows(supabase.from("calendar_categories").select(CATEGORY_COLUMNS))
    ]);
    if (user !== myId() || user !== dataUser) return false; // signed in or out meanwhile
    people = nextPeople;
    calendars = nextCalendars;
    follows = nextFollows;
    categories = nextCategories;
    return true;
}

async function loadItems(ownerId) {
    const user = dataUser;
    const all = [];
    // paged by id: one request would silently stop at PAGE_SIZE rows
    for (let from = 0; ; from += PAGE_SIZE) {
        const page = await rows(supabase
            .from("calendar_items")
            .select(ITEM_COLUMNS)
            .eq("user_id", ownerId)
            .order("id", { ascending: true })
            .range(from, from + PAGE_SIZE - 1));
        all.push(...page);
        if (page.length < PAGE_SIZE) break;
    }
    if (user !== myId() || user !== dataUser) return false;
    itemsByOwner.set(ownerId, all);
    return true;
}

function resolveViewer() {
    const mine = myId();
    if (viewerId && (viewerId === mine || calendarOf(viewerId))) return;
    viewerId = mine || calendars[0]?.user_id || null;
}

async function refresh() {
    if (!await loadBase()) return;
    resolveViewer();
    if (canOpen(calendarOf(viewerId))) await loadItems(viewerId);
    else itemsByOwner.delete(viewerId);
    renderBody();
}

async function openPerson(id) {
    viewerId = id;
    browse = { categoryId: null, tag: null, status: "all" };
    setStatus("");
    renderBody();
    if (!canOpen(calendarOf(id))) return;
    try {
        await loadItems(id);
        if (viewerId === id) renderBody();
    } catch (error) {
        if (viewerId === id) setStatus(error.message, "danger");
    }
}

// --- saving ---

function setStatus(message, type = "") {
    const status = document.getElementById("calStatus");
    if (!status) return;
    status.className = `cal-status ${type}`.trim();
    status.textContent = message;
}

// Row-level security skips rows it refuses without raising an error, so a
// write that touched nothing has to be reported as a failure.
async function write(query) {
    const result = await rows(query);
    if (result.length === 0) throw new Error("저장하지 못했어요. 새로고침한 뒤 다시 시도해 주세요.");
    return result;
}

function putItem(item) {
    const list = (itemsByOwner.get(item.user_id) || []).filter((row) => row.id !== item.id);
    itemsByOwner.set(item.user_id, [...list, item]);
}

function dropItem(item) {
    itemsByOwner.set(item.user_id, (itemsByOwner.get(item.user_id) || []).filter((row) => row.id !== item.id));
}

async function toggleDone(item) {
    const next = { ...item, is_done: !item.is_done };
    putItem(next); // show it at once, put it back if the save fails
    renderBody();
    try {
        await write(supabase.from("calendar_items").update({ is_done: next.is_done }).eq("id", item.id).select("id"));
    } catch (error) {
        putItem(item);
        renderBody();
        setStatus(error.message, "danger");
    }
}

// "#여행 #가족", "여행, 가족" -> ["여행", "가족"]
function parseTags(text) {
    const tags = text.normalize("NFC").split(/[\s#,]+/).filter(Boolean).map((tag) => tag.slice(0, MAX_TAG_LENGTH));
    return [...new Set(tags)].slice(0, MAX_TAGS);
}

// "저녁 약속 #여행" -> title "저녁 약속", tags ["여행"]
function splitTitle(text) {
    const tags = [];
    const title = text.replace(/(^|\s)#([^\s#]+)/g, (match, space, tag) => {
        tags.push(tag);
        return " ";
    }).replace(/\s+/g, " ").trim();
    return { title, tags: parseTags(tags.join(" ")) };
}

async function quickAdd(slot, input) {
    const { title, tags } = splitTitle(input.value);
    if (!title) {
        setStatus("할 일을 입력해 주세요.", "danger");
        return;
    }
    const category = quickCategory();
    if (!category) {
        setStatus("설정에서 카테고리를 먼저 만들어 주세요.", "danger");
        return;
    }
    const date = slot === "day" ? toDateString(selectedDay) : null;
    input.disabled = true; // a second Enter must not add it twice
    try {
        const [item] = await write(supabase.from("calendar_items").insert({
            user_id: myId(),
            category_id: category.id,
            title: title.slice(0, 80),
            tags,
            start_date: date,
            end_date: date
        }).select(ITEM_COLUMNS));
        putItem(item);
        drafts[slot] = "";
        setStatus("");
        renderBody();
        document.querySelector(`[data-quick="${slot}"]`)?.focus();
    } catch (error) {
        input.disabled = false;
        setStatus(error.message, "danger");
    }
}

function quickCategory() {
    const own = categoriesOf(myId());
    return own.find((row) => row.id === quickCategoryId) || own[0] || null;
}

// --- dialogs ---

// Removing an open modal also closes it; onclose below is for Esc.
function closeDialog() {
    document.getElementById("calDialog")?.remove();
}

function openDialog(title, children) {
    closeDialog();
    const status = el("div", { class: "cal-status", role: "status" });
    const dialog = el("dialog", { id: "calDialog", class: "cal-dialog", "aria-label": title, onclose: () => dialog.remove() }, [
        el("div", { class: "cal-dialog-head" }, [
            el("h2", { text: title }),
            el("button", { class: "text-action", type: "button", text: "닫기", onclick: closeDialog })
        ]),
        ...children,
        status
    ]);
    document.getElementById("screen").appendChild(dialog);
    dialog.showModal();
    return {
        say: (message, type = "") => {
            status.className = `cal-status ${type}`.trim();
            status.textContent = message;
        }
    };
}

function field(label, control) {
    return el("label", { class: "cal-field" }, [el("span", { text: label }), control]);
}

function segmented(options, value, onPick) {
    const row = el("div", { class: "cal-segment" });
    for (const [key, label] of options) {
        row.appendChild(el("button", {
            type: "button",
            class: key === value ? "active" : "",
            "aria-pressed": String(key === value),
            text: label,
            onclick: (event) => {
                for (const button of row.children) {
                    const on = button === event.currentTarget;
                    button.classList.toggle("active", on);
                    button.setAttribute("aria-pressed", String(on));
                }
                onPick(key);
            }
        }));
    }
    return row;
}

function whenText(item) {
    if (!item.start_date) return "언젠가";
    const from = toDay(item.start_date);
    const to = toDay(item.end_date);
    const start = item.start_minute === null ? "" : ` ${timeLabel(item.start_minute)}`;
    const end = item.end_minute === null ? "" : timeLabel(item.end_minute);
    if (from === to) return `${dayLabel(from, true)}${start}${end ? `–${end}` : ""}`;
    return `${dayLabel(from, true)}${start} – ${dayLabel(to, true)}${end ? ` ${end}` : ""}`;
}

function openDetail(item) {
    const category = categoryOf(item);
    openDialog(item.title, [
        el("div", { class: "cal-detail" }, [
            el("div", { text: whenText(item) }),
            category ? el("div", { class: "cal-detail-category" }, [
                el("span", { class: "cal-dot", style: `--cat:${category.color}` }), category.name
            ]) : null,
            el("div", { text: item.is_done ? "완료했어요" : "아직 안 했어요" }),
            item.tags.length ? el("div", { class: "cal-tags" }, item.tags.map((tag) => el("span", { class: "cal-tag", text: `#${tag}` }))) : null,
            item.memo ? el("p", { class: "cal-memo", text: item.memo }) : null
        ])
    ]);
}

// item null = a new entry; day = the date to start from (null = 언젠가)
function openEditor(item, day) {
    const own = categoriesOf(myId());
    if (own.length === 0) {
        setStatus("설정에서 카테고리를 먼저 만들어 주세요.", "danger");
        return;
    }
    let categoryId = item?.category_id || quickCategory().id;
    let dated = day !== null;
    const startDate = item?.start_date || toDateString(day ?? selectedDay);

    const title = el("input", { class: "form-control", maxlength: "80", placeholder: "제목", value: item?.title || "" });
    const start = el("input", { class: "form-control", type: "date", min: "2000-01-01", max: "2100-12-31", value: startDate });
    const end = el("input", { class: "form-control", type: "date", min: startDate, max: "2100-12-31", value: item?.end_date || startDate });
    const startTime = el("input", { class: "form-control", type: "time", "aria-label": "시작 시간", value: item?.start_minute != null ? timeLabel(item.start_minute) : "" });
    const endTime = el("input", { class: "form-control", type: "time", "aria-label": "종료 시간", value: item?.end_minute != null ? timeLabel(item.end_minute) : "" });
    const tags = el("input", { class: "form-control", placeholder: "#여행 #가족", value: (item?.tags || []).map((tag) => `#${tag}`).join(" ") });
    const memo = el("textarea", { class: "form-control", maxlength: "500", placeholder: "메모" });
    memo.value = item?.memo || "";

    // moving the start keeps the length, like dragging the entry would
    let lastStart = startDate;
    start.addEventListener("change", () => {
        if (!start.value) return;
        const length = end.value ? Math.max(toDay(end.value) - toDay(lastStart), 0) : 0;
        end.min = start.value;
        end.value = toDateString(toDay(start.value) + length);
        lastStart = start.value;
    });

    const dates = el("div", { class: "cal-field-group" }, [
        el("div", { class: "cal-field-row" }, [field("시작", start), field("종료", end)]),
        el("div", { class: "cal-field-row" }, [field("시작 시간 (선택)", startTime), field("종료 시간 (선택)", endTime)])
    ]);
    dates.hidden = !dated;

    const categoryRow = el("div", { class: "cal-choice-row" });
    const drawCategories = () => categoryRow.replaceChildren(...own.map((row) => el("button", {
        type: "button",
        class: `cal-choice${row.id === categoryId ? " active" : ""}`,
        style: `--cat:${row.color}`,
        "aria-pressed": String(row.id === categoryId),
        onclick: () => {
            categoryId = row.id;
            drawCategories();
        }
    }, [el("span", { class: "cal-dot" }), row.name])));
    drawCategories();

    const known = tagCounts(itemsByOwner.get(myId()) || []).slice(0, 12);
    const suggestions = known.length ? el("div", { class: "cal-tags" }, known.map(([tag]) => el("button", {
        type: "button",
        class: "cal-tag",
        text: `#${tag}`,
        onclick: () => {
            const current = parseTags(tags.value);
            const next = current.includes(tag) ? current.filter((other) => other !== tag) : [...current, tag];
            tags.value = next.map((value) => `#${value}`).join(" ");
        }
    }))) : null;

    const save = el("button", { class: "primary-button", type: "submit", text: item ? "저장" : "추가" });
    const form = el("form", {
        class: "cal-form",
        onsubmit: async (event) => {
            event.preventDefault();
            const values = {
                category_id: categoryId,
                title: title.value.trim(),
                memo: memo.value.trim(),
                tags: parseTags(tags.value),
                start_date: dated ? start.value : null,
                end_date: dated ? end.value || start.value : null,
                start_minute: dated ? minuteOf(startTime.value) : null,
                end_minute: dated ? minuteOf(endTime.value) : null
            };
            const problem = checkValues(values, dated);
            if (problem) {
                say(problem, "danger");
                return;
            }
            save.disabled = true;
            try {
                const [saved] = item
                    ? await write(supabase.from("calendar_items").update(values).eq("id", item.id).select(ITEM_COLUMNS))
                    : await write(supabase.from("calendar_items").insert({ ...values, user_id: myId() }).select(ITEM_COLUMNS));
                putItem(saved);
                quickCategoryId = categoryId;
                if (saved.start_date && !(toDay(saved.start_date) <= selectedDay && selectedDay <= toDay(saved.end_date))) {
                    selectDay(toDay(saved.start_date));
                }
                closeDialog();
                setStatus("");
                renderBody();
            } catch (error) {
                save.disabled = false;
                say(error.message, "danger");
            }
        }
    }, [
        field("제목", title),
        segmented([["dated", "날짜 있음"], ["someday", "언젠가"]], dated ? "dated" : "someday", (key) => {
            dated = key === "dated";
            dates.hidden = !dated;
        }),
        dates,
        el("div", { class: "cal-field" }, [el("span", { text: "카테고리" }), categoryRow]),
        el("div", { class: "cal-field" }, [field("태그", tags), suggestions]),
        field("메모", memo),
        el("div", { class: "cal-dialog-actions" }, [
            item ? el("button", {
                class: "text-action danger",
                type: "button",
                text: "삭제",
                onclick: async () => {
                    if (!window.confirm(`'${item.title}'을(를) 삭제할까요?`)) return;
                    try {
                        await write(supabase.from("calendar_items").delete().eq("id", item.id).select("id"));
                        dropItem(item);
                        closeDialog();
                        renderBody();
                    } catch (error) {
                        say(error.message, "danger");
                    }
                }
            }) : null,
            save
        ])
    ]);

    const { say } = openDialog(item ? "일정 수정" : "새 일정", [form]);
    if (!item) title.focus();
}

function checkValues(values, dated) {
    if (!values.title) return "제목을 입력해 주세요.";
    if (!dated) return "";
    if (!values.start_date) return "시작 날짜를 선택해 주세요.";
    const length = toDay(values.end_date) - toDay(values.start_date);
    if (length < 0) return "종료 날짜가 시작 날짜보다 빨라요.";
    if (length > 366) return "일정은 1년까지만 이어질 수 있어요.";
    if (values.end_minute !== null && values.start_minute === null) return "시작 시간도 입력해 주세요.";
    if (values.end_minute !== null && length === 0 && values.end_minute <= values.start_minute) return "종료 시간이 시작 시간보다 늦어야 해요.";
    return "";
}

function visibilityOptions(name, value, onPick) {
    return el("div", { class: "cal-visibility", role: "radiogroup" }, Object.entries(VISIBILITY).map(([key, { label, hint }]) => el("label", {}, [
        el("input", { type: "radio", name, value: key, checked: key === value ? "" : null, onchange: () => onPick(key) }),
        el("span", {}, [el("strong", { text: label }), el("small", { text: hint })])
    ])));
}

function openSettings() {
    const list = el("div", { class: "cal-category-list" });
    const { say } = openDialog("캘린더 설정", [
        el("section", { class: "cal-section" }, [
            el("h3", { text: "캘린더 공개 범위" }),
            visibilityOptions("calVisibility", calendarOf(myId()).visibility, (key) => run(async () => {
                await write(supabase.from("calendars").update({ visibility: key }).eq("user_id", myId()).select("user_id"));
                calendarOf(myId()).visibility = key;
            }))
        ]),
        el("section", { class: "cal-section" }, [
            el("h3", { text: "카테고리" }),
            el("p", { class: "muted-text", text: "카테고리마다 공개 범위를 더 좁힐 수 있어요. 캘린더와 카테고리 중 좁은 쪽이 적용돼요." }),
            list,
            el("button", { class: "secondary-button compact", type: "button", text: "+ 카테고리 추가", onclick: addCategory })
        ]),
        el("section", { class: "cal-section" }, [
            el("h3", { text: "사용 중지" }),
            el("p", { class: "muted-text", text: "다른 사람의 목록에서 사라지고 내용도 숨겨져요. 일정은 지워지지 않고, 언제든 다시 켤 수 있어요." }),
            el("button", {
                class: "secondary-button compact danger",
                type: "button",
                text: "캘린더 사용 중지",
                onclick: () => {
                    if (window.confirm("캘린더 사용을 중지할까요? 일정은 그대로 보관돼요.")) setActive(false, say);
                }
            })
        ])
    ]);

    async function run(action, done = "저장했어요.") {
        say("저장하는 중…");
        try {
            await action();
            say(done);
        } catch (error) {
            say(error.message, "danger");
        }
        drawList();
        renderBody();
    }

    function patchCategory(row, patch) {
        return run(async () => {
            const [saved] = await write(supabase.from("calendar_categories").update(patch).eq("id", row.id).select(CATEGORY_COLUMNS));
            categories = categories.map((other) => (other.id === saved.id ? saved : other));
        });
    }

    function addCategory() {
        const own = categoriesOf(myId());
        return run(async () => {
            const [saved] = await write(supabase.from("calendar_categories").insert({
                user_id: myId(),
                name: "새 카테고리",
                color: NEW_CATEGORY_COLORS[own.length % NEW_CATEGORY_COLORS.length],
                sort_order: Math.max(-1, ...own.map((row) => row.sort_order)) + 1
            }).select(CATEGORY_COLUMNS));
            categories = [...categories, saved];
        }, "추가했어요. 이름을 바꿔 보세요.");
    }

    function removeCategory(row) {
        const target = categoriesOf(myId()).find((other) => other.id !== row.id);
        if (!target) {
            say("카테고리는 하나 이상 있어야 해요.", "danger");
            return;
        }
        const count = (itemsByOwner.get(myId()) || []).filter((item) => item.category_id === row.id).length;
        const question = count
            ? `'${row.name}'을(를) 삭제하고 일정 ${count}개를 '${target.name}'(으)로 옮길까요? 공개 범위도 '${target.name}'을(를) 따라가요.`
            : `'${row.name}'을(를) 삭제할까요?`;
        if (!window.confirm(question)) return;
        run(async () => {
            await rows(supabase.from("calendar_items").update({ category_id: target.id }).eq("category_id", row.id).select("id"));
            await write(supabase.from("calendar_categories").delete().eq("id", row.id).select("id"));
            categories = categories.filter((other) => other.id !== row.id);
            if (browse.categoryId === row.id) browse.categoryId = null;
            await loadItems(myId());
        }, "삭제했어요.");
    }

    function drawList() {
        list.replaceChildren(...categoriesOf(myId()).map((row) => el("div", { class: "cal-category-row" }, [
            el("input", { type: "color", value: row.color, "aria-label": `${row.name} 색상`, onchange: (event) => patchCategory(row, { color: event.target.value }) }),
            el("input", {
                class: "form-control",
                maxlength: "20",
                "aria-label": "카테고리 이름",
                value: row.name,
                onchange: (event) => {
                    const name = event.target.value.trim();
                    if (name) patchCategory(row, { name });
                    else event.target.value = row.name;
                }
            }),
            visibilitySelect(row),
            el("button", { class: "text-action danger", type: "button", text: "삭제", onclick: () => removeCategory(row) })
        ])));
    }

    function visibilitySelect(row) {
        const select = el("select", {
            class: "form-control",
            "aria-label": `${row.name} 공개 범위`,
            onchange: (event) => patchCategory(row, { visibility: event.target.value || null })
        }, [
            el("option", { value: "", text: "캘린더 설정과 같게" }),
            ...Object.entries(VISIBILITY).map(([key, { label }]) => el("option", { value: key, text: label }))
        ]);
        select.value = row.visibility || "";
        return select;
    }

    drawList();
}

async function setActive(active, say) {
    try {
        await write(supabase.from("calendars").update({ is_active: active }).eq("user_id", myId()).select("user_id"));
        calendarOf(myId()).is_active = active;
        closeDialog();
        renderBody();
    } catch (error) {
        say(error.message, "danger");
    }
}

async function requestFollow(ownerId) {
    await changeFollow(supabase.from("calendar_follows").insert({ owner_id: ownerId, follower_id: myId() }).select("owner_id"));
}

async function endFollow(row) {
    await changeFollow(supabase.from("calendar_follows").delete().eq("owner_id", row.owner_id).eq("follower_id", row.follower_id).select("owner_id"));
}

async function acceptFollow(row) {
    await changeFollow(supabase.from("calendar_follows").update({ status: "accepted" }).eq("owner_id", row.owner_id).eq("follower_id", row.follower_id).select("owner_id"));
}

// Following decides what the database will show, so reload rather than patch
// local copies — also when it failed: the other side may have acted first.
async function changeFollow(query) {
    let message = "";
    try {
        await write(query);
    } catch (error) {
        message = error.message;
    }
    try {
        await refresh();
    } catch (error) {
        message ||= error.message;
    }
    setStatus(message, "danger");
}

function openFollows() {
    const body = el("div");
    openDialog("팔로우", [body]);

    const act = (action) => async (event) => {
        event.currentTarget.disabled = true;
        await action();
        draw();
    };
    const personRow = (id, note, buttons) => el("div", { class: "cal-follow-row" }, [
        avatar(id),
        el("span", { class: "cal-follow-name" }, [el("strong", { text: displayName(id) }), note ? el("small", { text: note }) : null]),
        ...buttons
    ]);
    const section = (title, list, empty) => el("section", { class: "cal-section" }, [
        el("h3", { text: `${title} ${list.length}` }),
        ...(list.length ? list : [el("p", { class: "muted-text", text: empty })])
    ]);

    function draw() {
        const me = myId();
        const followers = follows.filter((row) => row.owner_id === me && row.status === "accepted");
        const following = follows.filter((row) => row.follower_id === me);
        body.replaceChildren(
            section("받은 요청", pendingRequests().map((row) => personRow(row.follower_id, "", [
                el("button", { class: "primary-button compact", type: "button", text: "수락", onclick: act(() => acceptFollow(row)) }),
                el("button", { class: "secondary-button compact", type: "button", text: "거절", onclick: act(() => endFollow(row)) })
            ])), "받은 요청이 없어요."),
            section("내 팔로워", followers.map((row) => personRow(row.follower_id, "", [
                el("button", { class: "text-action danger", type: "button", text: "내보내기", onclick: act(() => endFollow(row)) })
            ])), "아직 팔로워가 없어요."),
            section("내가 팔로우", following.map((row) => personRow(row.owner_id, row.status === "pending" ? "수락을 기다리는 중" : "", [
                el("button", { class: "text-action", type: "button", text: row.status === "pending" ? "요청 취소" : "팔로우 끊기", onclick: act(() => endFollow(row)) })
            ])), "캘린더 위의 이름을 눌러 팔로우를 요청해 보세요.")
        );
    }
    draw();
}

// --- drawing ---

function avatar(id) {
    const person = people.find((row) => row.id === id);
    return person?.avatar_url
        ? el("img", { class: "avatar small", referrerpolicy: "no-referrer", src: person.avatar_url, alt: "" })
        : el("span", { class: "avatar small avatar-fallback", text: displayName(id).trim().slice(0, 1).toUpperCase() });
}

function lockIcon() {
    return svg("svg", { class: "cal-lock", viewBox: "0 0 16 16", width: "12", height: "12", "aria-hidden": "true" }, [
        svg("path", { d: "M4.5 7V5a3.5 3.5 0 0 1 7 0v2", fill: "none", stroke: "currentColor", "stroke-width": "1.6" }),
        svg("rect", { x: "3", y: "7", width: "10", height: "7", rx: "2", fill: "currentColor" })
    ]);
}

function checkIcon() {
    return svg("svg", { viewBox: "0 0 16 16", width: "12", height: "12", "aria-hidden": "true" }, [
        svg("path", { d: "M3.5 8.5l3 3 6-7", fill: "none", stroke: "currentColor", "stroke-width": "2.2", "stroke-linecap": "round", "stroke-linejoin": "round" })
    ]);
}

function renderPeople() {
    const me = myId();
    const others = calendars.filter((row) => row.user_id !== me && row.is_active).map((row) => row.user_id);
    return el("div", { class: "tt-people" }, [...(me ? [me] : []), ...others].map((id) => {
        const locked = id !== me && !canOpen(calendarOf(id));
        return el("button", {
            type: "button",
            class: `tt-person-chip${id === viewerId ? " active" : ""}`,
            "aria-pressed": String(id === viewerId),
            title: locked ? `${displayName(id)} (잠긴 캘린더)` : null,
            onclick: () => openPerson(id)
        }, [avatar(id), el("span", { text: id === me ? "내 캘린더" : displayName(id) }), locked ? lockIcon() : null]);
    }));
}

function followButton() {
    if (!myId() || isMine() || !viewerId) return null;
    const follow = myFollow(viewerId);
    if (!follow && calendarOf(viewerId)?.visibility === "private") return null;
    const label = !follow ? "팔로우" : follow.status === "pending" ? "요청 취소" : "팔로잉";
    return el("button", {
        class: `${follow ? "secondary-button" : "primary-button"} compact`,
        type: "button",
        text: label,
        onclick: async (event) => {
            if (follow?.status === "accepted" && !window.confirm(`${displayName(viewerId)}님 팔로우를 끊을까요?`)) return;
            event.currentTarget.disabled = true;
            await (follow ? endFollow(follow) : requestFollow(viewerId));
        }
    });
}

function renderToolbar(open) {
    const requests = isMine() ? pendingRequests().length : 0;
    const nav = mode === "month" && open ? [
        el("h2", { class: "cal-month", text: `${month.year}년 ${month.month + 1}월` }),
        el("div", { class: "cal-nav" }, [
            el("button", { type: "button", "aria-label": "이전 달", text: "‹", onclick: () => goMonth(-1) }),
            el("button", { type: "button", "aria-label": "다음 달", text: "›", onclick: () => goMonth(1) })
        ]),
        el("button", { class: "secondary-button compact", type: "button", text: "오늘", onclick: () => { selectDay(today()); renderBody(); } })
    ] : [];
    return el("div", { class: "cal-toolbar" }, [
        ...nav,
        el("span", { class: "cal-spacer" }),
        open ? segmented([["month", "달력"], ["browse", "모아보기"]], mode, (key) => { mode = key; renderBody(); }) : null,
        followButton(),
        isMine() && calendarOf(viewerId)?.is_active ? el("button", { class: "secondary-button compact", type: "button", onclick: openFollows }, [
            "팔로우", requests ? el("span", { class: "cal-badge", "aria-label": `받은 요청 ${requests}개`, text: String(requests) }) : null
        ]) : null,
        isMine() && calendarOf(viewerId)?.is_active ? el("button", { class: "secondary-button compact", type: "button", text: "설정", onclick: openSettings }) : null
    ]);
}

function selectDay(day) {
    selectedDay = day;
    month = monthOf(day);
}

function goMonth(by) {
    month = shiftMonth(month, by);
    // keep the side list on the month being looked at
    const now = monthOf(today());
    selectedDay = now.year === month.year && now.month === month.month
        ? today()
        : Date.UTC(month.year, month.month, 1) / DAY_MS;
    renderBody();
}

function spanOf(item) {
    return toDay(item.end_date) - toDay(item.start_date);
}

// longer entries first, then all-day, then by time
function byDayOrder(a, b) {
    return spanOf(b) - spanOf(a)
        || (a.start_minute ?? -1) - (b.start_minute ?? -1)
        || a.created_at.localeCompare(b.created_at)
        || a.id.localeCompare(b.id);
}

function itemsOn(day) {
    return viewerItems()
        .filter((item) => item.start_date && toDay(item.start_date) <= day && day <= toDay(item.end_date))
        .sort(byDayOrder);
}

function renderWeek(weekStart, items, maxLanes) {
    const weekEnd = weekStart + 6;
    const lanes = []; // lanes[n] = 7 booleans, true where taken
    const hidden = Array(7).fill(0);
    const bars = [];

    const claim = (from, to) => {
        let lane = 0;
        while (lanes[lane]?.slice(from, to + 1).some(Boolean)) lane += 1;
        lanes[lane] ??= Array(7).fill(false);
        lanes[lane].fill(true, from, to + 1);
        return lane;
    };

    for (let column = 0; column < 7; column += 1) {
        const names = holidaysOn(weekStart + column);
        if (names.length === 0) continue;
        bars.push(el("span", {
            class: "cal-holiday",
            style: `grid-column:${column + 1};grid-row:${claim(column, column) + 2}`,
            text: names.join("·")
        }));
    }

    const inWeek = items
        .filter((item) => toDay(item.start_date) <= weekEnd && toDay(item.end_date) >= weekStart)
        .sort((a, b) => Math.max(toDay(a.start_date), weekStart) - Math.max(toDay(b.start_date), weekStart) || byDayOrder(a, b));
    for (const item of inWeek) {
        const startsHere = toDay(item.start_date) >= weekStart;
        const from = Math.max(toDay(item.start_date) - weekStart, 0);
        const to = Math.min(toDay(item.end_date) - weekStart, 6);
        const lane = claim(from, to);
        if (lane >= maxLanes) {
            for (let column = from; column <= to; column += 1) hidden[column] += 1;
            continue;
        }
        bars.push(el("span", {
            class: `cal-bar${startsHere ? " starts" : ""}${toDay(item.end_date) <= weekEnd ? " ends" : ""}`,
            style: `--cat:${colorOf(item)};grid-column:${from + 1} / ${to + 2};grid-row:${lane + 2}`
        }, [item.is_done ? el("span", { class: "cal-bar-check" }, [checkIcon()]) : null, el("span", { class: "cal-bar-title", text: item.title })]));
    }

    const cells = [];
    for (let column = 0; column < 7; column += 1) {
        const day = weekStart + column;
        const names = holidaysOn(day);
        const where = monthOf(day);
        const count = inWeek.filter((item) => toDay(item.start_date) <= day && day <= toDay(item.end_date)).length;
        const classes = ["cal-day"];
        if (where.month !== month.month) classes.push("outside");
        if (column === 0 || names.length) classes.push("red");
        else if (column === 6) classes.push("blue");
        if (day === today()) classes.push("today");
        if (day === selectedDay) classes.push("selected");
        cells.push(el("button", {
            type: "button",
            class: classes.join(" "),
            style: `grid-column:${column + 1}`,
            "aria-label": [dayLabel(day), ...names, `일정 ${count}개`].join(", "),
            "aria-pressed": String(day === selectedDay),
            onclick: () => {
                selectDay(day);
                renderBody();
            }
        }, [el("span", { class: "cal-day-number", text: String(new Date(day * DAY_MS).getUTCDate()) })]));
        if (hidden[column]) {
            bars.push(el("span", { class: "cal-more", style: `grid-column:${column + 1};grid-row:${maxLanes + 2}`, text: `+${hidden[column]}` }));
        }
    }

    return el("div", { class: "cal-week", style: `--lanes:${maxLanes}` }, [...cells, ...bars]);
}

function renderMonth() {
    const first = Date.UTC(month.year, month.month, 1) / DAY_MS;
    const last = Date.UTC(month.year, month.month + 1, 0) / DAY_MS;
    const items = viewerItems().filter((item) => item.start_date);
    const maxLanes = narrowQuery?.matches ? 3 : 4;
    const weeks = [];
    for (let start = first - weekdayOf(first); start <= last; start += 7) weeks.push(renderWeek(start, items, maxLanes));
    return el("div", { class: "cal-grid" }, [
        el("div", { class: "cal-weekdays", "aria-hidden": "true" }, WEEKDAYS.map((label, index) => el("span", {
            class: index === 0 ? "red" : index === 6 ? "blue" : "",
            text: label
        }))),
        ...weeks
    ]);
}

function renderCard(item, showDate = false) {
    const mine = isMine();
    const category = categoryOf(item);
    const time = item.start_minute === null ? "" : `${timeLabel(item.start_minute)}${item.end_minute === null ? "" : `–${timeLabel(item.end_minute)}`}`;
    const range = item.start_date && item.start_date !== item.end_date
        ? `${dayLabel(toDay(item.start_date))} – ${dayLabel(toDay(item.end_date))}` : "";
    const meta = showDate ? [item.start_date ? whenText(item) : ""] : [range, range ? "" : time];
    return el("div", { class: `cal-card${item.is_done ? " done" : ""}`, style: `--cat:${category?.color || FALLBACK_COLOR}` }, [
        el("div", { class: "cal-card-body" }, [
            el("button", {
                class: "cal-card-main",
                type: "button",
                onclick: () => (mine ? openEditor(item, item.start_date ? toDay(item.start_date) : null) : openDetail(item))
            }, [
                el("strong", { text: item.title }),
                el("small", { text: [category?.name, ...meta].filter(Boolean).join(" · ") })
            ]),
            item.tags.length ? el("div", { class: "cal-tags" }, item.tags.map((tag) => el("button", {
                class: "cal-tag", type: "button", text: `#${tag}`, onclick: () => openTag(tag)
            }))) : null
        ]),
        mine && !item.start_date && mode === "month" ? el("button", {
            class: "text-action", type: "button", text: "날짜 정하기", onclick: () => openEditor(item, selectedDay)
        }) : null,
        mine
            ? el("button", {
                class: "cal-check",
                type: "button",
                role: "checkbox",
                "aria-checked": String(item.is_done),
                "aria-label": `${item.title} 완료`,
                onclick: () => toggleDone(item)
            }, [checkIcon()])
            : el("span", { class: "cal-check", role: "img", "aria-label": item.is_done ? "완료" : "미완료" }, [checkIcon()])
    ]);
}

function renderQuickAdd(slot) {
    const own = categoriesOf(myId());
    const picked = quickCategory();
    const input = el("input", {
        type: "text",
        maxlength: "160",
        placeholder: "+ 할 일을 추가하세요",
        "aria-label": slot === "day" ? "이 날에 할 일 추가" : "언젠가에 할 일 추가",
        "data-quick": slot,
        value: drafts[slot],
        oninput: (event) => { drafts[slot] = event.target.value; }
    });
    const select = el("select", {
        "aria-label": "카테고리",
        onchange: (event) => {
            quickCategoryId = event.target.value;
            renderBody();
            document.querySelector(`[data-quick="${slot}"]`)?.focus();
        }
    }, own.map((row) => el("option", { value: row.id, text: row.name })));
    if (picked) select.value = picked.id;
    return el("form", {
        class: "cal-quick",
        style: `--cat:${picked?.color || FALLBACK_COLOR}`,
        onsubmit: (event) => {
            event.preventDefault();
            quickAdd(slot, input);
        }
    }, [input, own.length ? select : null, el("button", { type: "submit", text: "추가" })]);
}

function renderSide() {
    const mine = isMine();
    const dayItems = itemsOn(selectedDay);
    const someday = viewerItems().filter((item) => !item.start_date).sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
    const holidays = holidaysOn(selectedDay);
    const offset = selectedDay - today();
    const near = { "-1": "어제", 0: "오늘", 1: "내일" }[offset];
    return el("aside", { class: "cal-side" }, [
        el("section", { class: "cal-list" }, [
            el("div", { class: "cal-list-head" }, [
                el("div", {}, [
                    el("h3", { text: dayLabel(selectedDay) }),
                    el("small", {}, [near || "", near && holidays.length ? " · " : "", holidays.length ? el("span", { class: "red", text: holidays.join("·") }) : null])
                ]),
                mine ? el("button", { class: "text-action", type: "button", text: "자세히 추가", onclick: () => openEditor(null, selectedDay) }) : null
            ]),
            ...dayItems.map((item) => renderCard(item)),
            mine ? renderQuickAdd("day") : dayItems.length ? null : el("p", { class: "empty-line", text: "일정이 없어요." })
        ]),
        mine || someday.length ? el("section", { class: "cal-list" }, [
            el("div", { class: "cal-list-head" }, [el("h3", { text: "언젠가" })]),
            ...someday.map((item) => renderCard(item)),
            mine ? renderQuickAdd("someday") : null
        ]) : null
    ]);
}

// --- 모아보기 ---

function openTag(tag) {
    mode = "browse";
    browse = { categoryId: null, tag, status: "all" };
    renderBody();
}

// [[tag, count], ...] most used first
function tagCounts(items) {
    const counts = new Map();
    for (const item of items) for (const tag of item.tags) counts.set(tag, (counts.get(tag) || 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

function renderBrowse() {
    const items = viewerItems();
    const tags = tagCounts(items);
    // the last entry with a tag may have just been edited or deleted
    if (browse.tag && !tags.some(([tag]) => tag === browse.tag)) browse.tag = null;

    const matched = items.filter((item) => (!browse.categoryId || item.category_id === browse.categoryId)
        && (!browse.tag || item.tags.includes(browse.tag)));
    const done = matched.filter((item) => item.is_done).length;
    const shown = matched.filter((item) => browse.status === "all" || item.is_done === (browse.status === "done"));

    const byStart = (a, b) => toDay(a.start_date) - toDay(b.start_date) || byDayOrder(a, b);
    const now = today();
    const groups = [
        ["오늘부터", shown.filter((item) => item.start_date && toDay(item.end_date) >= now).sort(byStart)],
        ["언젠가", shown.filter((item) => !item.start_date).sort((a, b) => a.created_at.localeCompare(b.created_at))],
        ["지난 일정", shown.filter((item) => item.start_date && toDay(item.end_date) < now).sort((a, b) => byStart(b, a))]
    ].filter(([, list]) => list.length);

    const chip = (label, count, active, color, onclick) => el("button", {
        type: "button",
        class: `cal-choice${active ? " active" : ""}`,
        style: color ? `--cat:${color}` : null,
        "aria-pressed": String(active),
        onclick
    }, [color ? el("span", { class: "cal-dot" }) : null, label, el("span", { class: "cal-count", text: String(count) })]);

    const heading = [
        categories.find((row) => row.id === browse.categoryId)?.name,
        browse.tag ? `#${browse.tag}` : null
    ].filter(Boolean).join(" · ") || "전체 일정";

    return el("div", { class: "cal-browse" }, [
        el("section", { class: "cal-section" }, [
            el("h3", { text: "카테고리" }),
            el("div", { class: "cal-choice-row" }, categoriesOf(viewerId).map((row) => chip(
                row.name,
                items.filter((item) => item.category_id === row.id).length,
                row.id === browse.categoryId,
                row.color,
                () => { browse.categoryId = row.id === browse.categoryId ? null : row.id; renderBody(); }
            )))
        ]),
        el("section", { class: "cal-section" }, [
            el("h3", { text: "태그" }),
            tags.length
                ? el("div", { class: "cal-choice-row" }, tags.map(([tag, count]) => chip(`#${tag}`, count, tag === browse.tag, null,
                    () => { browse.tag = tag === browse.tag ? null : tag; renderBody(); })))
                : el("p", { class: "muted-text", text: isMine() ? "아직 태그가 없어요. 할 일 뒤에 #태그를 붙여 보세요." : "아직 태그가 없어요." })
        ]),
        el("div", { class: "cal-browse-head" }, [
            el("div", {}, [
                el("h2", { text: heading }),
                el("small", { class: "muted-text", text: `일정 ${matched.length}개 · 완료 ${done}개` })
            ]),
            segmented([["all", "전체"], ["open", "미완료"], ["done", "완료"]], browse.status, (key) => { browse.status = key; renderBody(); })
        ]),
        ...groups.map(([title, list]) => el("section", { class: "cal-list" }, [
            el("div", { class: "cal-list-head" }, [el("h3", { text: `${title} ${list.length}` })]),
            ...list.map((item) => renderCard(item, true))
        ])),
        groups.length ? null : el("p", { class: "empty-line", text: "해당하는 일정이 없어요." })
    ]);
}

// --- what to show when there is no calendar to open ---

function notice(title, text, buttons = [], extra = null) {
    return el("div", { class: "cal-notice" }, [
        el("h2", { text: title }),
        el("p", { text }),
        extra,
        el("div", { class: "cal-notice-actions" }, buttons)
    ]);
}

function renderClosed() {
    const me = myId();
    if (!viewerId) {
        return notice("친구들의 캘린더", "로그인하면 내 캘린더를 만들고, 친구를 팔로우해서 일정을 볼 수 있어요.", [
            el("button", { class: "primary-button", type: "button", text: "Google 로그인", onclick: signInWithGoogle })
        ]);
    }
    if (viewerId === me) {
        const calendar = calendarOf(me);
        if (calendar) {
            return notice("캘린더를 쉬고 있어요", "일정은 그대로 보관돼 있어요. 다시 켜면 이전 공개 범위로 돌아가요.", [
                el("button", {
                    class: "primary-button", type: "button", text: "다시 사용하기",
                    onclick: () => setActive(true, setStatus)
                })
            ]);
        }
        let visibility = "followers";
        return notice("내 캘린더 만들기", "일정과 할 일을 한곳에서 관리해요. 누가 볼 수 있는지 먼저 정해 주세요. 언제든 바꿀 수 있어요.", [
            el("button", {
                class: "primary-button", type: "button", text: "캘린더 시작하기",
                onclick: async (event) => {
                    const button = event.currentTarget;
                    button.disabled = true;
                    try {
                        await write(supabase.from("calendars").insert({ user_id: me, visibility }).select("user_id"));
                        await refresh();
                    } catch (error) {
                        button.disabled = false;
                        setStatus(error.message, "danger");
                    }
                }
            })
        ], visibilityOptions("calNewVisibility", visibility, (key) => { visibility = key; }));
    }
    const name = displayName(viewerId);
    if (calendarOf(viewerId)?.visibility === "private") return notice(`${name}님의 캘린더`, "비공개 캘린더예요.");
    return notice(`${name}님의 캘린더`, myFollow(viewerId)
        ? "팔로우를 요청했어요. 수락하면 일정을 볼 수 있어요."
        : "팔로워에게만 공개된 캘린더예요. 위의 팔로우를 눌러 요청해 보세요.");
}

function renderBody() {
    const body = document.getElementById("calBody");
    if (!body) return;
    const calendar = calendarOf(viewerId);
    const open = canOpen(calendar) && calendar.is_active;
    document.getElementById("calPeople").replaceChildren(renderPeople());
    document.getElementById("calToolbar").replaceChildren(renderToolbar(open));

    if (!open) {
        body.replaceChildren(renderClosed());
        return;
    }
    if (!itemsByOwner.has(viewerId)) {
        body.replaceChildren(el("p", { class: "empty-line", text: "불러오는 중…" }));
        return;
    }
    const content = mode === "browse"
        ? renderBrowse()
        : el("div", { class: "cal-layout" }, [renderMonth(), renderSide()]);
    body.replaceChildren(...[
        content,
        myId() ? null : el("div", { class: "pdir-login-hint" }, [
            el("span", { text: "로그인하면 내 캘린더를 만들고 친구를 팔로우할 수 있어요." }),
            el("button", { class: "secondary-button compact", type: "button", text: "Google 로그인", onclick: signInWithGoogle })
        ])
    ].filter(Boolean));
}

function renderShell() {
    document.getElementById("screen").replaceChildren(el("section", { class: "page-shell cal-shell" }, [
        el("div", { class: "app-panel" }, [
            el("div", { class: "section-header" }, [el("h1", { class: "section-title", text: "캘린더" })]),
            el("div", { id: "calPeople" }),
            el("div", { id: "calToolbar" }),
            el("div", { id: "calStatus", class: "cal-status", role: "status" }),
            el("div", { id: "calBody" })
        ])
    ]));
}

export function cleanupCalendar() {
    narrowQuery?.removeEventListener("change", renderBody);
    narrowQuery = null;
}

export async function renderCalendar() {
    cleanupCalendar();
    resetForUser();
    if (selectedDay === null) selectDay(today());
    narrowQuery = window.matchMedia("(max-width: 720px)");
    narrowQuery.addEventListener("change", renderBody);
    renderShell();

    // Revisiting the tab: draw what is already loaded, then refresh underneath.
    const cached = people.length > 0;
    if (cached) renderBody();
    try {
        await refresh();
    } catch (error) {
        if (cached) setStatus("새로 불러오지 못했어요. 이전에 불러온 내용이에요.", "danger");
        else document.getElementById("calBody")?.replaceChildren(el("div", { class: "portfolio-error", text: error.message }));
    }
}
