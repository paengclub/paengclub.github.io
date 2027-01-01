# PaengClub — Architecture

Small single-page site for a group of friends (military-service D-day tracker
plus a handful of shared toys). Static frontend on GitHub Pages, Supabase for
data/auth. **No build step, no framework, no bundler** — the browser loads
plain ES modules directly.

Read this file first; it's meant to let you (human or LLM) understand the whole
codebase without reading every file.

## Hard constraints (don't break these)

- **No build/bundler.** Files are served as-is. Don't add JSX, TypeScript, npm
  imports, or anything that needs compiling. supabase-js is one
  vendored file (`lib/supabase.js`); only the Pretendard webfont comes from a CDN
  (jsDelivr). `index.html` preloads every module, so that they load side by side;
  add new ones there (`tests/preload.test.mjs` checks).
- **Absolute import paths only**, rooted at the site root: `/app.js`,
  `/features/auth.js`, `/lib/dom.js`, `/supabaseClient.js`. GitHub Pages serves
  this repo at the domain root, so `/features/x.js` resolves to
  `https://paengclub.github.io/features/x.js`. (Local dev: `python -m
  http.server` from the repo root — see `.claude/launch.json`.)
- **GitHub Pages caches assets ~10 min** (`max-age=600`). After deploy, a hard
  refresh may be needed; never "fix" a stale-cache symptom by adding a `?v=`
  query to a module URL — that breaks the `app.js ⇄ timer.js` module identity
  (a real bug we already hit once).

## Layers / directory layout

```
/                app shell + top-level singletons
  index.html     nav markup, loads /app.js as a module
  app.js         router + nav wiring (the shell). Owns page switching.
  supabaseClient.js  the single shared Supabase client (URL + publishable key)
  data.js        static seed data for the D-day tab (members, itineraries)
/lib             shared, dependency-free helpers (no feature logic, no DOM state)
  dom.js         el() element builder, svg() SVG builder
  format.js      num() (comma-tolerant), cssVar() (read a --app-* theme token)
  holidays.js    Korean public holidays 2026–2031 incl. substitutes (add a year = 3 lunar dates)
  calendar-core.js  pure calendar logic: dates, repeats, order, lanes, time/#tag parsing
  collections.js the pure part of 모아보기: what a tag or category holds, last time, how often
  version.js     the version and release notes; SHELL = what needs re-adding on iPhones
  device.js      which layout the window gets, and what kind of device it is
  weights.js     the sums of 체중: means, changes, months (pure, tested)
  snapshot.js    my calendar as this device last saw it (localStorage)
  supabase.js    supabase-js itself, vendored; how to update is at its top
  sheet.js       bottom sheets / dialogs / menus / confirms / toasts (one component)
  ghosts.js      the grey bars in a month that is still loading
  motion.js      animates between two drawings of a page (data-scene/-move/-watch)
  carry.js       an entry in the hand: over the month's days, put down on one
  pager.js       pages that follow a finger sideways (the month)
  gestures.js    touch: month paging that follows the finger, swipe-to-reveal, hold-to-reorder;
                 dayRange (drag across days, mouse too)
/features        one module per tab; each renders into #screen and cleans up
  auth.js        Google auth/session + the profile-edit screen. Owns the session.
  timer.js       디데이 (D-day / rank progress bars) — the landing tab for guests
  page.js        the frame of every page but 캘린더, chips of people, redraw() with motion
  weight.js      체중 (cards, chart in 년/주/일 buckets, records by month); only for `verified_users`
  tier.js        게임 티어 (drag-and-drop tier list, member edit/delete), realtime + poll
  timetable.js   시간표 (Everytime-style weekly class grid, public view / owner edit, 겹쳐보기 overlay)
  ranks.js       랭크 (personal competitive-rank tracker: accounts, per-role ranks)
  wiki.js        위키 (namuwiki-style group wiki: pages, history, namu-mark subset)
  calendar.js    캘린더 page: month grid, day panel, lists; on phones five views, one per tab
  calendar-data.js   its data: loading, saving, undo, who may open what
  calendar-forms.js  its input screens: composer, date sheet, categories, sharing, follows
  calendar-browse.js  모아보기: cards per tag and category, then their entries
  calendar-side.js  the left column on wide screens: people, categories, lists
  calendar-more.js  전체, the last phone tab: other pages, settings, account
  notifications.js  알림: turning them on for this device, a test
  update.js      version check, self-update, 버전 정보
  install.js     phone and tablet guide: add to home screen + how to use the calendar
/supabase/functions/push  the Edge Function that sends notifications (deployed by hand)
sw.js            shows them while the site is closed; caches nothing
/tests           `node --test` from the repo root (pure logic only, no dependencies)
manifest.webmanifest  makes the site installable as an app (icons in /images)
/migrations      applied SQL, one file per change (record only; run via Supabase)
style.css        all styles. Uses --app-* CSS custom properties for theming.
```

**Dependency direction:** `app.js → features/* → lib/* & supabaseClient.js`.
Two exceptions, both intentional and pre-existing:
- `features/timetable.js` and `features/ranks.js` import auth helpers from
  `features/auth.js` (the
  de-facto "auth/session" module, which also owns profile editing —
  nickname/bio/MBTI live on its `renderProfile()` screen, reached by clicking
  your avatar in the nav, or 전체 on phones).
- `features/timer.js` imports `current_rendered_page` from `/app.js` (a small
  circular edge; keep `app.js` at root so this keeps resolving).

Every page but 캘린더 is framed by `features/page.js`, which goes back to 전체 through
`openPage()`. There is no other feature→feature coupling, except that `calendar-more.js` opens
the guide in `install.js` (the `calendar*.js` files are one feature; they also
call `openPage()` from `/app.js`).

## The app shell (`app.js`)

- Each tab is a numeric page id. `index.html` has `<button class="nav-buttons"
  data-page="...">`; clicking calls `openPage(id)`, which sets
  `current_rendered_page` and calls `myRenderFunction()`.
- `myRenderFunction()` first calls each feature's `cleanupX()` for the tabs that
  are *not* active (so timers / realtime channels / listeners are torn down),
  clears `#screen`, then calls the active tab's `renderX()`.
- Page ids → tabs: `3` dday(timer, where guests land), `4` weight, `6`
  tier, `9` ranks, `8` timetable, `10` wiki, `11` calendar (where signed-in users land; second in the nav; ids are not positions).
  `12`–`15` are the calendar's other phone views (`VIEWS`): 할 일, 모아보기, 친구,
  전체. Ids `0`/`1`/`2`/`5`/`7` are retired (홈/미니게임/그림판/
  자산관리/프로필, all removed) — left unused rather than renumbering
  everything.
- Theme: **light and dark, following the system unless chosen** (`localStorage`
  `theme`). The script at the top of `index.html` sets `<html data-theme>` before
  the first paint; `features/theme.js` is the menu (the header's round button, or
  전체 → 화면 모드). Dark only swaps custom properties (`--app-*` on `:root`,
  `--cal-*` on `.cal-shell, .sheet`), plus a few rules at the end of `style.css`.
  Category colours and their ink are the same in both. Code that paints by itself
  listens to `themechange` on `window`. The light palette is
  Toss-inspired: near-white greys, a single blue accent (`--app-primary`
  #3182F6), filled surfaces rather than borders. `features/weight.js` reads
  these tokens at paint time via `cssVar()`, so renaming one breaks the chart.
- **One look, the calendar's.** `.site-page` (from `page()`) has the calendar's
  `--cal-*` colours and points `--app-text`/`--app-muted` at them. Wide: one white
  card, 20px corners, `--cal-shadow`, a 24px title with its buttons at the right.
  Phone layout: no card and no header (guests keep it, to sign in; `body.signed-in`),
  the title stays at the top with an arrow back to 전체. Inside: `.cal-people` chips,
  `segmented()`, cards of a light share of a colour (`color-mix`, 14%), entries of a
  stronger one with black ink (42%), greys instead of borders. Forms are sheets,
  questions `confirmSheet()`, results `toast()`.

## Per-feature contract

Every feature module exports:
- `renderX()` — build the tab's UI into `#screen` (id `"screen"`). May be async
  (loads from Supabase). Idempotent: it clears/rebuilds its own DOM.
- `cleanupX()` — release everything global the tab created: `setInterval`/
  timeouts, `window` listeners, `requestAnimationFrame` loops, and Supabase
  realtime channels (`supabase.removeChannel(...)`). Called by the shell when
  leaving the tab. **If you add a timer/listener/channel, release it here** — a
  leak keeps running on other tabs.

Build DOM with `el()` / `svg()` from `/lib/dom.js` (not innerHTML strings).

**State survives tab switches.** Loaded data lives in module-level variables
that `cleanupX()` deliberately does not clear. On a revisit, 체중 / 게임 티어 /
시간표 / 랭크 paint what they already have immediately and refresh from Supabase
underneath; a failed refresh keeps the cached view instead of replacing it with
an error. UI choices persist the same way (체중's 주/일 view, 시간표's selected
person). Keep this when touching a render function — re-fetching before the
first paint is what made tab switches feel slow.

## Auth (`features/auth.js`)

- `initAuth(onAuthChange)` runs once from `app.js` *before* the first render,
  resolving the session up front. It also subscribes to `onAuthStateChange`
  but only re-renders on an actual signed-in-user change (ignores the initial
  replay and hourly token refreshes).
- Others read the session via `getCurrentSession()` and start Google sign-in
  via `signInWithGoogle()`.
- Tabs that render differently once signed in (게임 티어 `6`, 시간표 `8`, 랭크
  `9`, 위키 `10`, 캘린더 `11`) are
  whitelisted in `app.js`'s `initAuth(...)` callback so they re-render on
  login/logout.
- 체중 is the one tab not everybody has: `checkWeightAccess()` asks `verified_users`
  after each start and sign-in, keeps the answer in `localStorage` (`weight-tab`) for
  the next start, and shows or hides the `data-page="4"` button (전체 lists only shown
  ones). The database refuses the rows to everyone else whatever the page does.
- `profiles` and `timetable` are public to *view*; editing (your own profile
  fields, or your own courses) is gated per-action inside the tab instead of
  gating the whole tab.

## Data model (Supabase, project `zzxlzczjseeudhwjnwdm`)

RLS-guarded. Shared toys are world-readable; personal data is
per-user.

| Feature | Tables | Notes |
|---|---|---|
| auth/profile | `profiles` | display_name, avatar_url, nickname, bio, mbti; avatars in `avatars` storage bucket; own row editable. Still live: `timetable` reads names/avatars from it |
| tier | `tier_games` | public read; anyone (anon too) can insert (unranked) and move — anon's UPDATE is narrowed by column privileges to `tier, position`; logged-in members can also rename / re-image (full UPDATE) and delete. Images in `tier-games` bucket (anyone uploads, members delete). Realtime |
| weight | `weight_people`, `weight_records`, `verified_users` | **private**: only people in `verified_users` (kept by SQL only) read them. They add records, and change or delete only those they added (`recorded_by`) |
| ranks | `game_accounts`, `game_rank_records` | account: `game`, `name`, `is_public`, `sort_order` (lowest = 본계). Visible if public or yours; records inherit their account's visibility, so making an account private hides its history too. Writes own only, and a record can only be filed under your own account. CHECKs encode Overwatch values (roles, tiers, division 1–5, progress 0–100; Top 500 has neither) |
| wiki | `wiki_pages`, `wiki_revisions` | public read; members create/edit/delete pages. Saves go through the `wiki_save()` RPC (page update + revision in one transaction, refuses a stale base with `wiki_conflict`); history is append-only (no update/delete policy, cascade on page delete). Titles can't contain `[ ] | #` |
| timetable | `timetable_courses` | public read (schedules are meant to be shared); insert/update/delete **own only** (`user_id = auth.uid()`); `days` is a `smallint[]` (multi-day courses), `start_minute`/`end_minute` step in 5s |

| calendar | `calendars`, `calendar_follows`, `calendar_categories`, `calendar_items`, `calendar_item_overrides`, `calendar_tag_settings` | the only non-public tab data. `calendars` row = person turned it on (`visibility`, `is_active`); signed-in users see every active one, guests only 전체 공개 ones. Items, overrides and tag settings are readable by their owner only; everyone else goes through `calendar_feed(owner)`. Writes own only; column privileges stop a follower accepting themselves |

| notifications | `push_devices`, `push_settings` | one row per browser or app that turned them on; own rows only. `push_settings`: morning/evening per person, no row = both on. Service role only: `push_keys()` (the site's key pair, from the Vault), `push_due()`, `push_done()` |

**Kept-but-unused backends.** These tables have no frontend on this site any
more, but were deliberately left intact (with their data) rather than dropped:

- `game_scores` — 미니게임's leaderboard, 263 rows across seven `game_id`s.
- `portfolio_snapshots`/`portfolio_holdings`/`portfolio_categories`/`portfolio_events`
  — 자산관리, per-user (`user_id = auth.uid()`); the plan is to rebuild that
  feature on a different site against this same Supabase backend.
- The `profiles` directory columns (`nickname`, `bio`, `mbti`) added by
  `20260713_profile_directory_fields.sql` — the 프로필 directory tab is gone,
  but the columns and the profile-edit screen in `auth.js` remain.

`board_posts`, `board_comments`, and `canvas_pixels` (게시판/그림판) were
dropped entirely — feature and data both removed, no backend kept.

Schema changes: write a `migrations/<date>_<name>.sql` file for the record AND
apply it to the project (via the Supabase MCP tools / dashboard). The SQL file
alone does nothing until applied.

## 랭크 (`features/ranks.js`)

- **Game rules live in one place**: the `GAMES` registry (roles, tiers with
  colours, divisions). Overwatch is the only entry. Adding a game = a `GAMES`
  entry + a migration widening the CHECKs on `game_accounts.game` and
  `game_rank_records.role`/`tier`.
- Ranks are compared on one ladder: each division is a step (Bronze 5 = 0 …
  Champion 1 = 44, Top 500 = 45). Steps are computed from `GAMES` at render
  time and never stored, so inserting a tier (as Emerald was) needs no data
  migration. Progress % is kept apart and optional, so a missing % never
  counts as a value.
- Recording is built to be cheap: the form opens pre-filled from that role's
  latest rank, % is optional, and each role card's ▲/▼ logs a one-division
  change in one tap with an undo in the toast.
- Open Queue (`open`) is always offered in the form, but its card only shows
  once it has a record.
- **전체 dashboard** (`renderOverview`): with two or more accounts it is the
  default selection (`OVERVIEW` in `accountByViewer`). Top to bottom: per role
  the best *current* rank (ties list every holder) plus the all-time peak when
  it was higher; a rank-over-time chart (pick a role, one line per account,
  30일/90일/전체) whose 전체 option shows every role side by side on one
  shared time window and y range (2 × 2 when there are four), so roles compare
  by height; the account × role grid of latest rank, %, change and date
  with each role's best cell outlined; and a feed of the 8 latest changes
  ("에메랄드 1 → 다이아몬드 5 ▲"). Works for other people's public accounts too.
- **Account page** opens with the same chart, one line per role; history rows
  carry a change chip versus that role's previous record.
- **Rank chart** (`rankChart` / `drawRankChart`, SVG): x is time, y the rank
  ladder snapped to whole tiers, over tier-coloured bands labelled with
  `GAMES` `short` names. It invents nothing between records — lines are steps
  (a rank holds until the next record), records without a % are hollow dots at
  their division's floor, and the stretch from the last record to today is
  dashed. Charts need a real width, so they register during render and
  `drawCharts()` runs once the body is mounted, and again on window resize
  (listener released in `cleanupRanks`).
- Dates are local (`todayString()`), never `toISOString()` — UTC would file
  anything before 9am KST under the previous day.

## 위키 (`features/wiki.js`)

**Currently hidden**: the module, its `app.js` wiring (page id 10) and the
database stay live, but the nav button is commented out in `index.html`.
Restoring that one button brings the tab back.

- Views live in module state (`view`): doc, edit, history, revision, recent,
  all/search. Navigation is in-tab (`go()`), not a URL router. The open editor
  survives tab switches so leaving mid-edit loses nothing.
- **Markup** is a namu-mark subset rendered by building DOM nodes — never HTML
  strings. Internal links get `href="#"` (red when the page doesn't exist),
  external links only `http(s)`; `{{{#colour}}}` takes whitelisted names or
  3/6-digit hex and `{{{±n}}}` sizes 1–5, anything else renders as literal
  text. Unclosed markers fall back to text. Headings are numbered with a table
  of contents from two headings; footnotes (nestable) list at the bottom.
- **Saving**: `wiki_save(page_id, title, content, summary, base_updated_at,
  revert)`. On `wiki_conflict` the editor keeps your text and offers "최신
  버전 보기" or "내 내용으로 덮어쓰기". Revert = save an old revision's content
  with `p_revert`. The 대문 can't be deleted from the UI.
- Seed content for 대문 is recorded in `migrations/20261025_wiki_seed_frontpage.sql`.

## 캘린더 (`features/calendar*.js`)

Modelled on the Planit app's functions and layout (none of its artwork).

- **Every entry is both schedule and to-do**: a done state, one category (its
  colour) or none, up to 10 `#tags`, memo, checklist, optional dates/times. No
  date = 언젠가. The month grid never shows done; the day panel does.
- **Visibility is enforced by the database, not the UI.** Levels: `public` ⊃
  `members` (any Google account — sign-up is open, so this is not "friends
  only") ⊃ `followers` (accepted) ⊃ `private`. A category's own level (null =
  same as the calendar) can only *narrow* the calendar's. Default: followers.
  `canOpen()` in the client only picks which message to show.
- **Other people's entries come from `calendar_feed(owner)`**, which applies
  those rules and never returns memo, checklist or done. The function that does
  the work is `security definer`, in the unexposed `calendar_private` schema.
- **Deleting a category only marks it** (`is_deleted`): its entries keep its name,
  colour and level. `categoriesOf()` leaves deleted ones out, so nothing new can go
  into them and 모아보기 doesn't list them. If a row is really
  deleted (SQL), `category_id` becomes null and a trigger copies the level to
  `calendar_items.visibility`, so nothing gets wider.
- **모아보기** (`calendar-browse.js`) answers "when was the last time, how often" for
  a tag or category; tags are mostly friends' names, so a friend's one starts with
  the tag that is my name (`tagsOf()`). It opens with cards, never with entries:
  a calendar holds years of them. Each category and tag can be left out for me
  and, separately, for others (`browse_mine`/`browse_friends`,
  `calendar_tag_settings`, `isListed()`). That only tidies the lists: the entry and
  its tags stay visible, and a tag pressed on an entry opens its collection.
  State lives in `calendar.js` (`browse`; `stage` on wide screens, `shelfOf` and
  `visit.page` on phones), so every place remembers its own.
- **Repeats** are one row (`repeat_type`, weekdays, `repeat_until`), expanded
  on screen by `expand()`. One date's changes (done, title, memo, order,
  deleted) are a row in `calendar_item_overrides`; null = same as the item.
- **Follows**: request → owner accepts; either side can end it (row deleted).
- **사용 중지** sets `is_active = false`: gone from everyone's list, data kept.
- Loaded data is dropped whenever the signed-in user changes
  (`useCurrentUser()`), and a load that finishes after such a change is
  ignored. A load that overlapped one of your own saves is repeated.
- Days are whole numbers (UTC day index), never local `Date`s; "today" is
  Seoul's date whatever the device's zone.
- `draw()` rebuilds the page on every change. Elements carry `data-focus` /
  `data-keep` keys so focus and scroll positions survive that.
- The month grid: day cells are full-height buttons; chips are laid over them in
  lanes with `pointer-events: none`. The month scrolls when a week overflows.
- **Taking an entry to another day** (`carry.js`): a lifted card follows
  the hand, sorts while it is among the others, and is taken out of the day panel or
  popup once it sticks out of the list by `OUT` on any side, never a chip of the month. Another finger or ← → turns the month
  meanwhile, which must not redraw the list (`turn`). Beside the day it is
  put down on a small dialog (`.sheet-tip`) asks 이동 or 복사; nothing changes before
  that. One date of a repeat becomes an entry of its own. What it does is in
  `calendar.js` (`onCarry`).
- **Dragging across days** (own calendar only) opens the composer with that range.
  A mouse starts at once; a finger holds 220ms first, because a quick swipe turns
  the month; holding still for 600ms (or lifting on the same day) starts an entry
  there. `draw()` waits while `gestureActive()`.
  A swipe pulls the next month in beside the current one (`swipePages`).
- **Nothing jumps.** A redraw replaces the DOM, so a CSS transition can't bridge
  it; `remember(root)` before and `play()` after do (`lib/motion.js`). New markup
  that moves, appears or disappears needs `data-move` inside a `data-scene`; what
  only changes colour needs `data-watch`. Sheets do this in `sheet.redraw()`, and
  `sheet.smooth(change)` covers other changes, the sheet's height included.
- **Movement never touches the layout.** What fades out lies in a
  `.leaving-layer` cut to the visible part of its list, and a list with room for
  its rows doesn't scroll while they slide (`holdBar`). An extra node in the
  page, even a `fixed` one, makes scroll bars flash and shifts what is beside
  them. A dialog keeps the room of the page's scroll bar (`.had-bar`).
- **Opens with what the device remembers**: `initAuth()` starts from the stored
  sign-in without waiting for its renewal, `restore()` fills the store from
  `lib/snapshot.js` (`store.stale`), and `reload()` replaces it. Every change is
  written back shortly after. It is cleared on sign-out; without a connection the
  sign-in and the snapshot both stay. Without a snapshot the empty month is drawn
  (`waiting()`), with grey bars hopping about that fly to
  the entries once those are there (`lib/ghosts.js`).
- **My other devices follow at once**: each save says "changed" on a Realtime
  broadcast channel (`tellOthers()`), and the others load again
  (`followChanges()`). Nothing about the entries is in the message; the channel's
  name is a hash of an id only the user can see. A device that was asleep loads
  when it comes back.
- **Show first, save after**: everything about entries, categories and follows is
  drawn at once and put back if the save fails. New entries get their id here
  (`newItems()`). Saves to one entry wait for each other (`inTurn()`), so a change
  to a new entry arrives after it. What was typed is offered again when it could
  not be saved (`keep()`), so that it is never lost.
- **Shadows must not end in a hard edge.** Two things cut them: an opaque
  neighbour painted later (the sticky weekday row, so the toolbar and day panel
  have a higher `z-index`) and a scroller's own box (so lists extend into their
  panel's `--pad` instead of stopping at the content width).
- **Finish of lists and sheets**: what scrolls out of a list fades (a mask as wide
  as its padding); the scroll bar takes its room (`--bar`) from the padding; at the
  end of a line the visible glyph lines up with the content, and its touch area
  sticks out. Deleting is a swipe (finger, mouse, touchpad), to the left on
  phones and to the right where the day is beside the month (the left is the way there),
  which brings in a separate button 10px beside the card.
- **The month never scrolls**: weeks are equally high and `fitWeek()` hides what
  doesn't fit behind `+n`.
- **Wide screens**: from 1200px three columns (`calendar-side.js`, month, day
  panel); below that people are a strip and the rest is behind •••. 모아보기 takes the
  place of the month (`stage`). The right
  panel shows the day or one of the lists (`panel`), never a sheet. The form at
  its bottom is `panelComposer()`; new entries never open a dialog there. A click on a chip shows that day, or opens the entry (`localStorage` `chip-click`); it can be dragged to another day. Keys: T, N, /, ← →, Esc.
- Choosing the chosen day again moves to the form; phones open the day again. Order is always by hand
  (after ranges and timed entries); there are no other sort modes.
- Not built: a reminder before an entry, copying a friend's entry, statistics.

## Phones and the installed app

- **Two layouts, chosen by the shape of the window** (`lib/device.js`; `style.css`
  repeats the same media conditions, so change both). *Phone layout*: up to 767px
  wide, or up to 999px when upright: tablets held upright, foldables, split view.
  From 600px it gets larger chips and narrower sheets. *A tablet on its side* (up to
  1300px, `SIDE`: an 11-inch iPad) also has the phone layout, but keeps the day panel
  beside the month, there and at a friend's. `hasPanel()` is what to ask for all that
  follows from it: no day popup, rows deleted to the right, chip sizes as on wide
  screens, and the chosen day pressed again starts an entry (in a sheet).
  *Wide layout*: the rest, so computers and 13-inch tablets. Under `hover: none` it
  has bigger targets, a tap on a chip chooses the day, and the form moves above
  the keyboard.
- **Phones are upright only**: `keepUpright()` locks installed Android apps, and
  `.turn-cover` hides the page on a phone on its side. The layout underneath stays
  the phone one, so nothing typed is lost. Don't set `orientation` in the
  manifest: that would lock tablets too.
- **Same heights from the first frame.** iPhones report the safe areas of an
  installed app only after it is on screen, so `settleScreen()` keeps the sizes
  (`localStorage` `screen-fit`) and `index.html` starts with them (`.fitting`, for
  1.5s). Use `--inset-top`/`--inset-bottom` for what is there at the start.
- **In the phone layout** the site is mostly 캘린더: `.tab-bar` at the bottom holds its five
  views, and every other page is reached through 전체, which reads the list from
  the wide navigation. In those views the header is hidden and nothing scrolls but
  the lists; the other pages keep the header. Someone else's calendar opens
  *inside* 친구 (`visit` in `calendar.js`), with its month and its 모아보기, and every
  other view stays mine, except that 모아보기 can switch to a friend's (`shelfOf`);
  `turnTo()` swaps them. There are no month, 오늘
  or + buttons (tapping the 캘린더 tab again returns to today). Sheets are cards that slide up from the bottom edge, except those
  opened with `popup: true` (the day's entries), which stay centred. Other tabs
  still use the older 720px block for their own layout.
- Installable through `manifest.webmanifest` plus the `apple-*` tags in
  `index.html`. The service worker (`sw.js`) caches
  nothing, so it needs a connection.
- `features/install.js` shows the install steps once per phone or tablet browser
  (`localStorage` `guide-install`) and the usage tips once in the installed app
  (`guide-usage`). The steps depend on the user agent: iOS, Samsung Internet,
  other Android (one tap when `beforeinstallprompt` fired), or an in-app browser
  such as KakaoTalk, where neither installing nor Google login works. The header's
  앱 설치 button and the 전체 tab open them again.
- Sheets are native `<dialog>`s sized to the *visual* viewport
  (`--view-height`), or the on-screen keyboard would cover them.
- Keep inputs at 16px or more (iOS zooms in otherwise), touch targets at 44px,
  and add `env(safe-area-inset-*)` to anything fixed to a screen edge.
- `.top-edge` in `index.html` is invisible but keeps iPadOS from blurring the top of the
  installed app (see `style.css`); nothing may lie over it there but dialogs.
- `.sheet` is `overflow: clip`. As `hidden` it could still be scrolled, and the
  browser did that to show the focused button, cancelling the slide-in. The panel
  itself takes the first focus, so no button starts with a ring.
- While the keyboard is up `html.keyboard` is set (`fitViewport()`).
- **Updates**: a home-screen app is resumed from memory for days, so
  `features/update.js` fetches `lib/version.js` past the cache when it opens or
  comes back. If the server's version is newer it re-fetches every loaded file
  with `cache: "reload"` and reloads: by itself when nothing is open or typed,
  else on request. An iPhone never updates the icon, name or start address of an
  installed app: raise `SHELL.number` (and `start_url`) when those change, and
  people with the old one are told how to add it again.
- Focus rings show only while the keyboard is used (`html.pointing` otherwise).

## 알림

- `lib/push.js` registers a device with its push service and in `push_devices`;
  `supabase/functions/push` sends; `sw.js` shows. iPhones and iPads allow it only in
  the installed app, and permission may only be asked for from a press.
- The registration belongs to the sign-in: `signOut()` ends it, as does any other
  loss of the session, because messages carry private entries.
- Never add a `fetch` handler to `sw.js` in passing: the self-update relies on
  files coming from the server.
- The function has no build either: change it here, then deploy `index.ts`,
  `webpush.js`, `daily.js` and `lib/calendar-core.js`, under these same paths, with `verify_jwt` off (it checks the caller itself). It made its key
  pair on its first call; a new pair would end every registration, and `PUBLIC_KEY`
  in `lib/push.js` must match it. Moving to another project means taking the pair along.
- **Daily**: `pg_cron` (`push-morning`, `push-evening`) calls the function at 09:00 and
  21:00 Seoul time and again five minutes later; `calendar_private.push_sent` keeps the
  second call from repeating anything. The function decides what is left with the
  calendar's own `expand()`, so **deploy it again whenever `lib/calendar-core.js`
  changes how repeats or order work**.
- For now only one account sees the setting (`TRIAL` in `features/notifications.js`).

## 시간표 겹쳐보기 (`features/timetable.js`)

- 겹쳐보기 turns the person chips into multi-select toggles (first time on:
  everyone with a timetable) and gives each person a colour from
  `OVERLAY_COLORS`. Green is deliberately absent — green means shared free
  time.
- Each day column splits into one lane per selected person instead of
  stacking blocks, so every course name stays readable. With two or more
  people, time when nobody has class is tinted, and listed under the grid as
  "모두 공강인 시간" (within the grid's hour range, stretches of 30+ minutes).
- `gridScaffold()` builds the header, hour labels and day columns for both
  the single and overlay views. Free time is computed from merged busy
  intervals (`busyIntervals` → `freeIntervals`); free blocks are drawn at
  exact height, classes keep a minimum so short ones stay tappable.

## 게임 티어 edit mode (`features/tier.js`)

- 편집 switches the board from dragging to picking: a tap selects a game and
  opens a panel to rename it, replace its image, or delete it. Dragging is
  off in edit mode so a drag can never become a delete.
- Entering edit mode needs a session; the database enforces the same
  (`migrations/20261024_tier_games_edit_delete.sql`). Writes use
  `.select()` and treat 0 affected rows as a refusal — RLS skips rows
  silently, so without it a refused delete would report success.
- The edit panel is rebuilt only when the picked game changes, so the 1.5s
  poll never wipes what you're typing. Replaced/deleted images are removed
  from storage best-effort.

## Charts

Hand-rolled, no chart lib: `weight.js` draws on a `<canvas>`, reading its
colors via `cssVar("--app-...")` so it stays in step with the theme tokens.

Three fixed granularities (년 = one dot per month, 주, 일), no zoom. Each view buckets the full history and
plots one dot per bucket. A bucket's **value is the mean of its records and its
x position is the mean of their dates** — a week whose only record is a
Wednesday sits on that Wednesday, not on the Monday the week starts. (Placing
buckets at the period start made the latest record read as the week's Monday.)
Nothing is smoothed, interpolated or extrapolated — if you add a trend line or a
projection, say so in the UI, because the tab's contract with the reader is
that every plotted point is measured data.

- **x axis** is real elapsed time from the first record to the last
  (`PX_PER_DAY`: 년 1, 주 5, 일 14). The timeline is as wide as the history needs and
  pans by dragging (scrollbar hidden; fingers use native scrolling, a mouse the
  drag code). A `.chart-track` div carries the full
  width; the canvas itself is viewport-sized, `position: sticky`, and redraws
  at an offset on every pan — so its backing store stays at full device pixel
  ratio at any span. (A timeline-wide canvas hit browser canvas-size limits
  and had to drop resolution, which is what made the 일 line look stepped.)
- **Gridlines** are on a fixed calendar step chosen from `PX_PER_DAY`, anchored
  on the latest record, so every gap is identical and the right-most label is
  the newest date in the data. 년 is the exception: its dots are months, so its
  lines fall on month starts every N months, aligned to January (labelled with
  the year) — a constant month interval rather than a constant day count.
  Gridlines are never derived from bucket positions.
- **y axis** is a separate pinned canvas, refitted on every repaint to the
  points in view (plus the nearest point past each edge, so lines running off
  screen stay in bounds), with a fixed 14px edge margin and a 1kg minimum span.
- **Tooltip** lives outside the scroller (inside it, the overflow clips it near
  the edges), converted from timeline to view coordinates and clamped to the
  chart frame.

## Adding a new tab (checklist)

1. `features/<name>.js` exporting `render<Name>()` + `cleanup<Name>()`.
2. Build DOM with `el()`/`svg()` from `/lib`. Register any timer/listener/channel
   so `cleanup<Name>()` can release it.
3. `index.html`: add `<button class="nav-buttons" id="<n>">라벨</button>`.
4. `app.js`: import the two functions, add `cleanup` call for `!= n`, and a
   `render` call for `== n` in `myRenderFunction()`. The button needs an icon;
   phones list it under 전체. If the tab needs to react to login/logout while it's open, add its
   page id to the whitelist in `app.js`'s `initAuth(...)` callback.
5. If it needs data: add tables + RLS (+ a `migrations/*.sql` record) and read
   through `/supabaseClient.js`.
6. `style.css`: add styles using the `--app-*` tokens (never a bare colour, so that dark works).

## Workflow notes

- Small trusted-friends site: commit and push to `main-v2` right after a change
  (that's the deploy). Verify observable changes in the browser preview first.
- Preview gotchas (preview artifacts, not deployed behaviour):
  - The tab keeps an edited module's **old** copy even across a server
    restart. Re-fetch each changed file with `fetch(url, {cache:'reload'})`,
    then navigate with `force` — otherwise you are testing the previous code.
  - When the browser pane is hidden, the page can report a 0×0 viewport and
    never fire `requestAnimationFrame` or scroll events. Set an explicit
    viewport size before measuring layout, and wait with timers, not rAF.
  - Canvas text can't be read from the DOM; to check what the chart drew,
    wrap `CanvasRenderingContext2D.prototype.fillText` / `arc` and log calls.
