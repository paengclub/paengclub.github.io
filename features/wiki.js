// features/wiki.js — 위키, a small namuwiki-style wiki for the group.
//
// Anyone reads; signed-in members create, edit, revert and delete. Saves go
// through the wiki_save() RPC (migrations/20261025_wiki.sql), which updates
// the page and appends a revision in one transaction, and refuses a save made
// from a stale copy ('wiki_conflict') so two people editing at once can't
// silently overwrite each other.
//
// Markup is a namu-mark subset, rendered by building DOM nodes — never HTML
// strings — so page text can't inject markup or script. Links point at "#"
// (internal) or a validated http(s) URL (external); colours and sizes are
// whitelisted before they reach a style property.
//
//   == 제목 ==  (=…====, numbered, table of contents from 2 headings)
//   '''굵게'''  ''기울임''  ~~취소선~~  __밑줄__
//   [[문서]]  [[문서|글자]]  [[https://…|글자]]   missing pages show red
//   [* 각주]  {{{+2 크게}}}  {{{-1 작게}}}  {{{#red 색}}}  {{{그대로}}}
//   * 목록   > 인용   ----
// Exports renderWiki, cleanupWiki.
import { supabase } from "/supabaseClient.js";
import { getCurrentSession, signInWithGoogle } from "/features/auth.js";
import { el } from "/lib/dom.js";

const FRONT_PAGE = "대문";
const RECENT_LIMIT = 40;
const MAX_TITLE = 80;
const MAX_CONTENT = 50000;
const SIZE_UP = [1.2, 1.4, 1.7, 2, 2.4];
const SIZE_DOWN = [0.9, 0.8, 0.7, 0.62, 0.55];
const COLOR_NAMES = new Set([
    "red", "orange", "yellow", "green", "blue", "navy", "purple", "pink",
    "gray", "grey", "black", "white", "brown", "gold", "skyblue", "violet"
]);

let pages = [];
const names = new Map();
let view = { name: "doc", title: FRONT_PAGE };
// the editor survives tab switches, so leaving mid-edit loses nothing
let editor = null; // { pageId, title, content, summary, base, preview }
let busy = false;

// --- helpers -------------------------------------------------------------------

function isMember() {
    return Boolean(getCurrentSession());
}

function pageByTitle(title) {
    return pages.find((page) => page.title === title) || null;
}

function pageById(id) {
    return pages.find((page) => page.id === id) || null;
}

function authorName(id) {
    if (!id) return "팽클럽 위키";
    return names.get(id) || "알 수 없음";
}

function relativeTime(value) {
    const then = new Date(value);
    const minutes = Math.round((Date.now() - then.getTime()) / 60000);
    if (minutes < 1) return "방금";
    if (minutes < 60) return `${minutes}분 전`;
    if (minutes < 60 * 24) return `${Math.round(minutes / 60)}시간 전`;
    if (minutes < 60 * 24 * 30) return `${Math.round(minutes / 1440)}일 전`;
    return `${then.getFullYear()}.${then.getMonth() + 1}.${then.getDate()}`;
}

function stamp(value) {
    const then = new Date(value);
    const pad = (n) => String(n).padStart(2, "0");
    return `${then.getFullYear()}.${pad(then.getMonth() + 1)}.${pad(then.getDate())} ${pad(then.getHours())}:${pad(then.getMinutes())}`;
}

function titleProblem(title, ownId = null) {
    if (!title) return "문서 이름을 입력해 주세요.";
    if (title.length > MAX_TITLE) return `문서 이름은 ${MAX_TITLE}자까지예요.`;
    if (/[[\]|#]/.test(title)) return "문서 이름에 [ ] | # 는 쓸 수 없어요.";
    const clash = pageByTitle(title);
    if (clash && clash.id !== ownId) return "이미 같은 이름의 문서가 있어요.";
    return null;
}

function setStatus(message, type = "", actions = []) {
    const status = document.getElementById("wikiStatus");
    if (!status) return;
    status.className = `wiki-status ${type}`;
    status.replaceChildren(...[
        message ? el("span", { text: message }) : null,
        ...actions.map((action) => el("button", { class: "text-action", type: "button", text: action.label, onclick: action.run }))
    ].filter(Boolean));
}

function go(next) {
    view = next;
    setStatus("");
    render();
    document.getElementById("screen")?.scrollIntoView({ block: "start" });
}

// --- data ------------------------------------------------------------------------

async function loadPages() {
    const [pageResult, profileResult] = await Promise.all([
        supabase.from("wiki_pages").select("id, title, content, created_at, updated_at, updated_by, created_by"),
        supabase.from("profiles").select("id, display_name, nickname")
    ]);
    if (pageResult.error) throw pageResult.error;
    if (profileResult.error) throw profileResult.error;
    pages = pageResult.data || [];
    names.clear();
    for (const person of profileResult.data || []) {
        names.set(person.id, person.nickname || person.display_name || "Paengclub member");
    }
}

// --- markup ------------------------------------------------------------------------

// Index of the close marker matching an open one at depth 1, honouring nesting.
function findClosing(src, from, open, close) {
    let depth = 1;
    let index = from;
    while (index < src.length) {
        if (src.startsWith(open, index)) {
            depth += 1;
            index += open.length;
        } else if (src.startsWith(close, index)) {
            depth -= 1;
            if (depth === 0) return index;
            index += close.length;
        } else {
            index += 1;
        }
    }
    return -1;
}

const INLINE_MARKS = [["'''", "strong"], ["''", "em"], ["~~", "del"], ["__", "u"]];

function parseInline(src, ctx) {
    const out = [];
    let text = "";
    let index = 0;
    const flush = () => {
        if (text) out.push(document.createTextNode(text));
        text = "";
    };

    while (index < src.length) {
        if (src.startsWith("{{{", index)) {
            const end = findClosing(src, index + 3, "{{{", "}}}");
            if (end !== -1) {
                flush();
                out.push(braceNode(src.slice(index + 3, end), ctx));
                index = end + 3;
                continue;
            }
        }
        if (src.startsWith("[[", index)) {
            const end = src.indexOf("]]", index + 2);
            if (end !== -1) {
                flush();
                out.push(linkNode(src.slice(index + 2, end), ctx));
                index = end + 2;
                continue;
            }
        }
        if (src.startsWith("[*", index)) {
            const end = findClosing(src, index + 2, "[", "]");
            if (end !== -1) {
                flush();
                out.push(footnoteNode(src.slice(index + 2, end).trim(), ctx));
                index = end + 1;
                continue;
            }
        }
        let matched = false;
        for (const [mark, tag] of INLINE_MARKS) {
            if (!src.startsWith(mark, index)) continue;
            const end = src.indexOf(mark, index + mark.length);
            if (end > index + mark.length) {
                flush();
                out.push(el(tag, {}, parseInline(src.slice(index + mark.length, end), ctx)));
                index = end + mark.length;
                matched = true;
            }
            break;
        }
        if (matched) continue;
        text += src[index];
        index += 1;
    }
    flush();
    return out;
}

// {{{+n …}}} / {{{-n …}}} size, {{{#colour …}}} colour, otherwise literal text.
function braceNode(inner, ctx) {
    let match = inner.match(/^\+([1-5])\s([\s\S]*)$/);
    if (match) {
        const node = el("span", {}, parseInline(match[2], ctx));
        node.style.fontSize = `${SIZE_UP[match[1] - 1]}em`;
        return node;
    }
    match = inner.match(/^-([1-5])\s([\s\S]*)$/);
    if (match) {
        const node = el("span", {}, parseInline(match[2], ctx));
        node.style.fontSize = `${SIZE_DOWN[match[1] - 1]}em`;
        return node;
    }
    match = inner.match(/^#([a-zA-Z0-9]+)\s([\s\S]*)$/);
    if (match) {
        // a named colour from the whitelist, else 3- or 6-digit hex; anything
        // else falls through to literal text
        const raw = match[1];
        const colour = COLOR_NAMES.has(raw.toLowerCase())
            ? raw.toLowerCase()
            : /^([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(raw) ? `#${raw}` : null;
        if (colour) {
            const node = el("span", {}, parseInline(match[2], ctx));
            node.style.color = colour;
            return node;
        }
    }
    return el("code", { class: "wiki-code", text: inner });
}

function linkNode(inner, ctx) {
    const bar = inner.indexOf("|");
    const target = (bar === -1 ? inner : inner.slice(0, bar)).trim();
    const label = bar === -1 ? target : inner.slice(bar + 1).trim() || target;

    if (/^https?:\/\/\S+$/i.test(target)) {
        return el("a", { class: "wiki-link is-external", href: target, target: "_blank", rel: "noopener noreferrer", text: label });
    }
    const exists = Boolean(pageByTitle(target));
    return el("a", {
        class: `wiki-link${exists ? "" : " is-missing"}`,
        href: "#",
        title: exists ? target : `${target} (없는 문서)`,
        text: label,
        onclick: (event) => {
            event.preventDefault();
            if (ctx.interactive) go({ name: "doc", title: target });
        }
    });
}

function footnoteNode(inner, ctx) {
    ctx.footnotes.push(inner);
    const number = ctx.footnotes.length;
    const preview = el("span", {}, parseInline(inner, { ...ctx, footnotes: [] })).textContent;
    return el("sup", { class: "wiki-fn-ref" }, [
        el("a", {
            href: "#",
            title: preview,
            text: `[${number}]`,
            onclick: (event) => {
                event.preventDefault();
                document.getElementById(`${ctx.prefix}-fn-${number}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
            }
        })
    ]);
}

function inlineLines(lines, ctx) {
    const nodes = [];
    lines.forEach((line, index) => {
        if (index > 0) nodes.push(el("br"));
        nodes.push(...parseInline(line, ctx));
    });
    return nodes;
}

// Block structure: headings, rules, lists, quotes, paragraphs.
function renderMarkup(text, { interactive = true, prefix = "wiki" } = {}) {
    const ctx = { footnotes: [], interactive, prefix };
    const lines = text.replace(/\r\n?/g, "\n").split("\n");
    const isHeading = (line) => /^(={1,4})\s*(.+?)\s*\1\s*$/.test(line);
    const isRule = (line) => /^-{4,}\s*$/.test(line);
    const isList = (line) => /^\s*\* /.test(line);
    const isQuote = (line) => /^>/.test(line);

    const headingLevels = lines.filter(isHeading).map((line) => line.match(/^(=+)/)[1].length);
    const topLevel = headingLevels.length ? Math.min(...headingLevels) : 1;
    const counters = [0, 0, 0, 0];
    const toc = [];
    const blocks = [];

    for (let index = 0; index < lines.length;) {
        const line = lines[index];
        if (!line.trim()) {
            index += 1;
            continue;
        }
        if (isHeading(line)) {
            const [, marks, title] = line.match(/^(={1,4})\s*(.+?)\s*\1\s*$/);
            const depth = Math.min(marks.length - topLevel, 3);
            counters[depth] += 1;
            for (let deeper = depth + 1; deeper < counters.length; deeper += 1) counters[deeper] = 0;
            const number = counters.slice(0, depth + 1).map((count) => Math.max(count, 1)).join(".");
            const id = `${prefix}-h-${toc.length + 1}`;
            toc.push({ depth, number, id, text: title });
            blocks.push(el(`h${depth + 2}`, { class: "wiki-heading", id }, [
                el("span", { class: "wiki-heading-number", text: `${number}. ` }),
                ...parseInline(title, ctx)
            ]));
            index += 1;
            continue;
        }
        if (isRule(line)) {
            blocks.push(el("hr", { class: "wiki-rule" }));
            index += 1;
            continue;
        }
        if (isList(line)) {
            const items = [];
            while (index < lines.length && isList(lines[index])) {
                items.push(el("li", {}, parseInline(lines[index].replace(/^\s*\* /, ""), ctx)));
                index += 1;
            }
            blocks.push(el("ul", { class: "wiki-list" }, items));
            continue;
        }
        if (isQuote(line)) {
            const quoted = [];
            while (index < lines.length && isQuote(lines[index])) {
                quoted.push(lines[index].replace(/^> ?/, ""));
                index += 1;
            }
            blocks.push(el("blockquote", { class: "wiki-quote" }, inlineLines(quoted, ctx)));
            continue;
        }
        const paragraph = [];
        while (index < lines.length && lines[index].trim() && !isHeading(lines[index]) && !isRule(lines[index]) && !isList(lines[index]) && !isQuote(lines[index])) {
            paragraph.push(lines[index]);
            index += 1;
        }
        blocks.push(el("p", {}, inlineLines(paragraph, ctx)));
    }

    // footnotes can hold footnotes; render until the list stops growing
    const footnoteItems = [];
    for (let at = 0; at < ctx.footnotes.length; at += 1) {
        const number = at + 1;
        footnoteItems.push(el("li", { id: `${prefix}-fn-${number}` }, [
            el("span", { class: "wiki-fn-number", text: `[${number}] ` }),
            ...parseInline(ctx.footnotes[at], ctx)
        ]));
    }

    return {
        content: el("div", { class: "wiki-content" }, blocks),
        toc: toc.length >= 2 ? renderToc(toc) : null,
        footnotes: footnoteItems.length ? el("ol", { class: "wiki-footnotes" }, footnoteItems) : null
    };
}

function renderToc(toc) {
    return el("nav", { class: "wiki-toc", "aria-label": "목차" }, [
        el("div", { class: "wiki-toc-title", text: "목차" }),
        el("ol", {}, toc.map((entry) => el("li", { style: `padding-left:${entry.depth * 14}px` }, [
            el("a", {
                href: "#",
                onclick: (event) => {
                    event.preventDefault();
                    document.getElementById(entry.id)?.scrollIntoView({ block: "start", behavior: "smooth" });
                }
            }, [el("span", { class: "wiki-toc-number", text: `${entry.number}. ` }), el("span", { text: entry.text.replace(/'''|''|~~|__/g, "") })])
        ])))
    ]);
}

// --- writes ------------------------------------------------------------------------

function saveError(error) {
    const message = error?.message || "";
    if (message.includes("wiki_conflict")) return "conflict";
    if (error?.code === "23505") return "이미 같은 이름의 문서가 있어요.";
    if (error?.code === "42501" || message.includes("login required")) return "로그인이 필요해요. 다시 로그인해 주세요.";
    if (message.includes("wiki_missing")) return "그 사이 문서가 삭제됐어요.";
    if (error?.code === "23514") return "문서 이름이나 내용이 규칙에 맞지 않아요.";
    return message || "저장하지 못했어요.";
}

async function saveEditor() {
    if (busy || !editor) return;
    const title = editor.title.trim();
    const problem = titleProblem(title, editor.pageId);
    if (problem) return setStatus(problem, "danger");
    if (editor.content.length > MAX_CONTENT) return setStatus(`내용은 ${MAX_CONTENT.toLocaleString()}자까지예요.`, "danger");

    busy = true;
    setStatus("저장 중...");
    const { error } = await supabase.rpc("wiki_save", {
        p_page_id: editor.pageId,
        p_title: title,
        p_content: editor.content,
        p_summary: editor.summary.trim(),
        p_base_updated_at: editor.base
    });
    busy = false;

    if (error) {
        const reason = saveError(error);
        if (reason !== "conflict") return setStatus(reason, "danger");
        // someone saved in between: keep the text, let them choose
        return setStatus("그 사이 다른 사람이 이 문서를 고쳤어요. 내 편집 내용은 그대로 있어요.", "danger", [
            { label: "최신 버전 보기", run: () => reloadAndOpen(title) },
            { label: "내 내용으로 덮어쓰기", run: overwrite }
        ]);
    }

    const savedTitle = title;
    editor = null;
    await loadPages();
    go({ name: "doc", title: savedTitle });
    setStatus("저장했어요.", "success");
}

async function overwrite() {
    await loadPages();
    const latest = editor && pageById(editor.pageId);
    if (!latest) return setStatus("그 사이 문서가 삭제됐어요.", "danger");
    editor.base = latest.updated_at;
    await saveEditor();
}

async function reloadAndOpen(title) {
    await loadPages();
    editor = null;
    go({ name: "doc", title: pageByTitle(title) ? title : FRONT_PAGE });
}

function openEditor(page, newTitle = "") {
    if (!isMember()) return setStatus("편집은 로그인 후 할 수 있어요.", "danger");
    editor = page
        ? { pageId: page.id, title: page.title, content: page.content, summary: "", base: page.updated_at, preview: false, original: page.content }
        : { pageId: null, title: newTitle, content: "", summary: "", base: null, preview: false, original: "" };
    go({ name: "edit" });
}

function cancelEditor() {
    if (editor && editor.content !== editor.original && !window.confirm("편집한 내용을 버릴까요?")) return;
    const back = editor?.pageId ? pageById(editor.pageId)?.title : FRONT_PAGE;
    editor = null;
    go({ name: "doc", title: back || FRONT_PAGE });
}

async function deletePage(page) {
    if (!window.confirm(`'${page.title}' 문서와 모든 역사를 삭제할까요? 되돌릴 수 없어요.`)) return;
    const { data, error } = await supabase.from("wiki_pages").delete().eq("id", page.id).select("id");
    if (error || !data?.length) return setStatus(error?.message || "삭제 권한이 없어요. 다시 로그인해 주세요.", "danger");
    await loadPages();
    go({ name: "doc", title: FRONT_PAGE });
    setStatus(`'${page.title}' 문서를 삭제했어요.`, "success");
}

async function revertTo(page, revision, number) {
    if (!window.confirm(`r${number} 버전으로 되돌릴까요?`)) return;
    const { error } = await supabase.rpc("wiki_save", {
        p_page_id: page.id,
        p_title: page.title,
        p_content: revision.content,
        p_summary: `r${number} 버전으로 되돌림`,
        p_base_updated_at: page.updated_at,
        p_revert: true
    });
    if (error) {
        const reason = saveError(error);
        return setStatus(reason === "conflict" ? "그 사이 문서가 바뀌었어요. 역사를 다시 확인해 주세요." : reason, "danger");
    }
    await loadPages();
    go({ name: "doc", title: page.title });
    setStatus(`r${number} 버전으로 되돌렸어요.`, "success");
}

// --- views ------------------------------------------------------------------------

function docHead(title, actions) {
    return el("div", { class: "wiki-doc-head" }, [
        el("h1", { class: "wiki-title", text: title }),
        el("div", { class: "wiki-doc-actions" }, actions.filter(Boolean))
    ]);
}

function actionButton(label, run, extra = "") {
    return el("button", { class: `secondary-button compact ${extra}`.trim(), type: "button", text: label, onclick: run });
}

function renderDoc(title) {
    const page = pageByTitle(title);
    if (!page) {
        const similar = pages.filter((item) => item.title.includes(title) || title.includes(item.title)).slice(0, 8);
        return el("article", { class: "wiki-doc" }, [
            docHead(title, []),
            el("div", { class: "wiki-missing" }, [
                el("strong", { text: "아직 없는 문서예요." }),
                el("span", { text: isMember() ? "처음으로 써 보세요." : "로그인하면 이 문서를 만들 수 있어요." }),
                isMember()
                    ? el("button", { class: "primary-button compact", type: "button", text: `'${title}' 만들기`, onclick: () => openEditor(null, title) })
                    : el("button", { class: "secondary-button compact", type: "button", text: "Google 로그인", onclick: signInWithGoogle })
            ]),
            similar.length ? el("div", { class: "wiki-similar" }, [
                el("span", { class: "muted-text", text: "비슷한 문서: " }),
                ...similar.map((item) => el("a", { class: "wiki-link", href: "#", text: item.title, onclick: (event) => { event.preventDefault(); go({ name: "doc", title: item.title }); } }))
            ]) : null
        ]);
    }

    const rendered = renderMarkup(page.content);
    const backlinks = pages.filter((item) => item.id !== page.id && (item.content.includes(`[[${page.title}]]`) || item.content.includes(`[[${page.title}|`)));
    const member = isMember();

    return el("article", { class: "wiki-doc" }, [
        docHead(page.title, [
            member ? actionButton("편집", () => openEditor(page)) : null,
            actionButton("역사", () => go({ name: "history", title: page.title })),
            member && page.title !== FRONT_PAGE ? actionButton("삭제", () => deletePage(page), "danger") : null
        ]),
        el("div", { class: "wiki-meta", text: `최근 수정 ${relativeTime(page.updated_at)} · ${authorName(page.updated_by)}` }),
        rendered.toc,
        rendered.content,
        rendered.footnotes ? el("section", { class: "wiki-footnote-section" }, [rendered.footnotes]) : null,
        backlinks.length ? el("section", { class: "wiki-backlinks" }, [
            el("span", { class: "muted-text", text: "이 문서를 가리키는 문서: " }),
            ...backlinks.map((item) => el("a", { class: "wiki-link", href: "#", text: item.title, onclick: (event) => { event.preventDefault(); go({ name: "doc", title: item.title }); } }))
        ]) : null,
        member ? null : el("div", { class: "pdir-login-hint" }, [
            el("span", { text: "로그인하면 문서를 고치거나 새로 만들 수 있어요." }),
            el("button", { class: "secondary-button compact", type: "button", text: "Google 로그인", onclick: signInWithGoogle })
        ])
    ]);
}

const CHEATSHEET = [
    ["== 제목 ==", "문단 제목 (=~====)"],
    ["'''굵게''' ''기울임''", "굵게 / 기울임"],
    ["~~취소선~~ __밑줄__", "취소선 / 밑줄"],
    ["[[문서]] [[문서|글자]]", "문서 링크"],
    ["[* 각주]", "각주"],
    ["{{{+2 크게}}} {{{-1 작게}}}", "글자 크기"],
    ["{{{#red 빨강}}}", "글자 색"],
    ["* 목록   > 인용   ----", "목록 / 인용 / 가로줄"]
];

function renderEditor() {
    if (!editor) return renderDoc(FRONT_PAGE);
    const isNew = !editor.pageId;

    const titleInput = el("input", { class: "form-control wiki-title-input", maxlength: String(MAX_TITLE), placeholder: "문서 이름", value: editor.title });
    titleInput.addEventListener("input", () => {
        editor.title = titleInput.value;
    });
    const count = el("span", { class: "muted-text wiki-count" });
    const updateCount = () => {
        count.textContent = `${editor.content.length.toLocaleString()} / ${MAX_CONTENT.toLocaleString()}자`;
        count.classList.toggle("is-over", editor.content.length > MAX_CONTENT);
    };
    updateCount();
    const textarea = el("textarea", { class: "form-control wiki-textarea", spellcheck: "false", placeholder: "내용을 써 보세요. 문법은 아래 도움말 참고." });
    textarea.value = editor.content;
    textarea.addEventListener("input", () => {
        editor.content = textarea.value;
        updateCount();
    });
    const summaryInput = el("input", { class: "form-control", maxlength: "100", placeholder: "편집 요약 (선택) — 예: 오타 수정, 흑역사 추가", value: editor.summary });
    summaryInput.addEventListener("input", () => {
        editor.summary = summaryInput.value;
    });

    const tabs = el("div", { class: "rk-segmented wiki-editor-tabs" }, [
        el("button", { type: "button", class: editor.preview ? "" : "active", text: "편집", onclick: () => { editor.preview = false; render(); } }),
        el("button", { type: "button", class: editor.preview ? "active" : "", text: "미리보기", onclick: () => { editor.preview = true; render(); } })
    ]);

    let area;
    if (editor.preview) {
        const rendered = renderMarkup(editor.content || "(내용 없음)", { interactive: false, prefix: "wiki-preview" });
        area = el("div", { class: "wiki-preview" }, [rendered.toc, rendered.content, rendered.footnotes].filter(Boolean));
    } else {
        area = textarea;
    }

    return el("article", { class: "wiki-doc wiki-editor" }, [
        el("div", { class: "wiki-doc-head" }, [
            el("h1", { class: "wiki-title", text: isNew ? "새 문서" : `'${pageById(editor.pageId)?.title || editor.title}' 편집` }),
            tabs
        ]),
        el("label", { class: "wiki-field" }, [el("span", { text: isNew ? "문서 이름" : "문서 이름 (바꾸면 문서 이동)" }), titleInput]),
        area,
        summaryInput,
        el("div", { class: "wiki-editor-actions" }, [
            el("button", { class: "primary-button", type: "button", text: "저장", onclick: saveEditor }),
            el("button", { class: "secondary-button", type: "button", text: "취소", onclick: cancelEditor }),
            count
        ]),
        el("details", { class: "wiki-cheatsheet" }, [
            el("summary", { text: "문법 도움말" }),
            el("dl", {}, CHEATSHEET.flatMap(([code, meaning]) => [el("dt", {}, [el("code", { class: "wiki-code", text: code })]), el("dd", { text: meaning })]))
        ])
    ]);
}

async function renderHistory(title, target) {
    const page = pageByTitle(title);
    if (!page) {
        target.replaceChildren(renderDoc(title));
        return;
    }
    target.replaceChildren(el("article", { class: "wiki-doc" }, [docHead(`${page.title} (역사)`, []), el("div", { class: "empty-line", text: "불러오는 중..." })]));
    const { data, error } = await supabase
        .from("wiki_revisions")
        .select("id, title, summary, action, author_id, created_at")
        .eq("page_id", page.id)
        .order("created_at", { ascending: false });
    if (view.name !== "history" || view.title !== title) return;
    if (error) return setStatus(error.message, "danger");

    const total = data.length;
    const member = isMember();
    target.replaceChildren(el("article", { class: "wiki-doc" }, [
        docHead(`${page.title} (역사)`, [actionButton("문서로", () => go({ name: "doc", title: page.title }))]),
        el("ul", { class: "wiki-history" }, data.map((revision, index) => {
            const number = total - index;
            return el("li", { class: "wiki-history-row" }, [
                el("span", { class: "wiki-rev", text: `r${number}` }),
                el("span", { class: "wiki-history-time", text: stamp(revision.created_at) }),
                el("span", { class: "wiki-history-who", text: authorName(revision.author_id) }),
                revision.action !== "edit" ? el("span", { class: `wiki-badge ${revision.action}`, text: revision.action === "create" ? "새 문서" : "되돌림" }) : null,
                el("span", { class: "wiki-history-summary", text: revision.summary || "" }),
                el("span", { class: "wiki-history-actions" }, [
                    el("button", { class: "text-action", type: "button", text: "보기", onclick: () => go({ name: "revision", title: page.title, id: revision.id, number }) }),
                    member && index > 0 ? el("button", { class: "text-action", type: "button", text: "되돌리기", onclick: async () => {
                        const full = await supabase.from("wiki_revisions").select("content").eq("id", revision.id).single();
                        if (full.error) return setStatus(full.error.message, "danger");
                        revertTo(page, full.data, number);
                    } }) : null
                ])
            ]);
        }))
    ]));
}

async function renderRevision(target) {
    const page = pageByTitle(view.title);
    target.replaceChildren(el("div", { class: "empty-line", text: "불러오는 중..." }));
    const { data, error } = await supabase.from("wiki_revisions").select("id, title, content, created_at, author_id").eq("id", view.id).single();
    if (view.name !== "revision") return;
    if (error) return setStatus(error.message, "danger");

    const rendered = renderMarkup(data.content, { prefix: "wiki-rev" });
    target.replaceChildren(el("article", { class: "wiki-doc" }, [
        docHead(`${data.title} (r${view.number})`, [
            page ? actionButton("역사", () => go({ name: "history", title: page.title })) : null,
            page && isMember() ? actionButton("이 버전으로 되돌리기", () => revertTo(page, data, view.number)) : null
        ]),
        el("div", { class: "wiki-old-banner", text: `${stamp(data.created_at)} · ${authorName(data.author_id)}의 버전이에요. 현재 문서가 아닐 수 있어요.` }),
        rendered.toc,
        rendered.content,
        rendered.footnotes ? el("section", { class: "wiki-footnote-section" }, [rendered.footnotes]) : null
    ]));
}

async function renderRecent(target) {
    target.replaceChildren(el("article", { class: "wiki-doc" }, [docHead("최근 변경", []), el("div", { class: "empty-line", text: "불러오는 중..." })]));
    const { data, error } = await supabase
        .from("wiki_revisions")
        .select("id, page_id, title, summary, action, author_id, created_at")
        .order("created_at", { ascending: false })
        .limit(RECENT_LIMIT);
    if (view.name !== "recent") return;
    if (error) return setStatus(error.message, "danger");

    target.replaceChildren(el("article", { class: "wiki-doc" }, [
        docHead("최근 변경", []),
        data.length ? el("ul", { class: "wiki-history" }, data.map((revision) => {
            const current = pageById(revision.page_id);
            return el("li", { class: "wiki-history-row wiki-recent-row" }, [
                el("span", { class: "wiki-history-time", text: relativeTime(revision.created_at) }),
                current
                    ? el("a", { class: "wiki-link", href: "#", text: current.title, onclick: (event) => { event.preventDefault(); go({ name: "doc", title: current.title }); } })
                    : el("span", { class: "wiki-deleted", text: `${revision.title} (삭제됨)` }),
                revision.action !== "edit" ? el("span", { class: `wiki-badge ${revision.action}`, text: revision.action === "create" ? "새 문서" : "되돌림" }) : null,
                el("span", { class: "wiki-history-who", text: authorName(revision.author_id) }),
                el("span", { class: "wiki-history-summary", text: revision.summary || "" })
            ]);
        })) : el("div", { class: "empty-line", text: "아직 변경 기록이 없어요." })
    ]));
}

function renderAll() {
    const query = (view.query || "").trim();
    const list = pages
        .filter((page) => !query || page.title.toLowerCase().includes(query.toLowerCase()))
        .sort((a, b) => a.title.localeCompare(b.title, "ko"));
    const exact = query && pageByTitle(query);

    return el("article", { class: "wiki-doc" }, [
        docHead(query ? `'${query}' 검색 결과` : `모든 문서 (${pages.length})`, []),
        query && !exact ? el("div", { class: "wiki-missing" }, [
            el("span", { text: `'${query}' 문서는 아직 없어요.` }),
            el("button", { class: "secondary-button compact", type: "button", text: `'${query}' 문서로 가기`, onclick: () => go({ name: "doc", title: query }) })
        ]) : null,
        list.length ? el("ul", { class: "wiki-all" }, list.map((page) => el("li", {}, [
            el("a", { class: "wiki-link", href: "#", text: page.title, onclick: (event) => { event.preventDefault(); go({ name: "doc", title: page.title }); } }),
            el("span", { class: "muted-text", text: ` · ${relativeTime(page.updated_at)}` })
        ]))) : el("div", { class: "empty-line", text: "해당하는 문서가 없어요." })
    ]);
}

// any page but the one you're on (unless it's the only one)
function randomPage() {
    const others = pages.filter((page) => !(view.name === "doc" && page.title === view.title));
    const choices = others.length ? others : pages;
    if (choices.length) go({ name: "doc", title: choices[Math.floor(Math.random() * choices.length)].title });
}

function render() {
    const body = document.getElementById("wikiBody");
    if (!body) return;
    if (view.name === "edit") body.replaceChildren(renderEditor());
    else if (view.name === "history") renderHistory(view.title, body);
    else if (view.name === "revision") renderRevision(body);
    else if (view.name === "recent") renderRecent(body);
    else if (view.name === "all") body.replaceChildren(renderAll());
    else body.replaceChildren(renderDoc(view.title || FRONT_PAGE));
}

function renderShell() {
    const search = el("input", { class: "form-control wiki-search", type: "search", placeholder: "문서 검색 · 이동", "aria-label": "문서 검색" });
    search.addEventListener("keydown", (event) => {
        if (event.key !== "Enter") return;
        const query = search.value.trim();
        if (!query) return;
        search.value = "";
        if (pageByTitle(query)) go({ name: "doc", title: query });
        else go({ name: "all", query });
    });

    const navButton = (label, run) => el("button", { class: "wiki-nav-button", type: "button", text: label, onclick: run });

    document.getElementById("screen").replaceChildren(el("section", { class: "page-shell wiki-shell" }, [
        el("div", { class: "app-panel" }, [
            el("div", { class: "wiki-bar" }, [
                el("div", { class: "wiki-brand", text: "팽클럽 위키" }),
                el("div", { class: "wiki-nav" }, [
                    navButton("대문", () => go({ name: "doc", title: FRONT_PAGE })),
                    navButton("최근 변경", () => go({ name: "recent" })),
                    navButton("모든 문서", () => go({ name: "all" })),
                    navButton("랜덤", randomPage),
                    navButton("+ 새 문서", () => openEditor(null))
                ]),
                search
            ]),
            el("div", { id: "wikiStatus", class: "wiki-status" }),
            el("div", { id: "wikiBody" })
        ])
    ]));
}

export function cleanupWiki() {
    busy = false;
}

export async function renderWiki() {
    renderShell();
    // revisit: show what we have, refresh underneath
    if (pages.length) render();
    else document.getElementById("wikiBody").replaceChildren(el("div", { class: "empty-line", text: "불러오는 중..." }));

    try {
        await loadPages();
        // don't yank an open editor out from under someone typing
        if (view.name !== "edit") render();
    } catch (error) {
        if (pages.length) return;
        document.getElementById("wikiBody")?.replaceChildren(el("div", { class: "portfolio-error", text: error.message }));
    }
}
