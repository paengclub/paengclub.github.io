# CLAUDE.md

PaengClub: static site (GitHub Pages) + Supabase, for a small group of friends.

**Read `ARCHITECTURE.md` before non-trivial work** — it maps the whole codebase.

Must-knows:
- **No build step / no framework.** Plain ES modules loaded directly. Don't add
  JSX/TS/bundlers/npm imports. supabase-js is a file here (`lib/supabase.js`);
  a new module also goes in the preload list of `index.html` (tested).
- **Absolute imports** rooted at site root: `/app.js`, `/features/x.js`,
  `/lib/x.js`, `/supabaseClient.js`.
- Layout: `app.js` (shell/router) + `supabaseClient.js` + `data.js` at root;
  shared helpers in `/lib` (`dom.js` = `el()`/`svg()`, `format.js` =
  `num()`/`cssVar()`); one tab per module in `/features`; SQL in `/migrations`.
- Each `/features/*` exports `renderX()` (mount into `#screen`) + `cleanupX()`
  (release timers/listeners/realtime channels). The shell calls them by numeric
  page id. Build DOM with `el()`/`svg()`, never innerHTML strings.
- Pages besides 캘린더 are built with `page()` from `features/page.js` and look like
  the calendar: its `--cal-*` colours, tints instead of borders, `lib/sheet.js` for
  forms, confirmations and messages (no `window.confirm`, no status lines).
- Light and dark theme via CSS vars (`--app-*`, `--cal-*`): both sets are at the
  top of their part of `style.css`; use the vars, never a bare colour. No
  Bootstrap — the stylesheet is self-contained.
- Schema changes: add a `migrations/*.sql` record **and** apply it to Supabase.
- Calendar date/repeat/layout logic has tests: `node --test` from the repo root.
- **Every push gets a version**: add a release at the top of `lib/version.js`;
  installed apps update themselves by it. Notes (Korean) say what users notice,
  in one to three short lines.
  Go up slowly: 1.7.1, 1.7.2, …; 1.x.0 only for a whole new part of the site.
- Workflow: commit + push to `main-v2` right after a change (that's the deploy).
  Verify observable changes in the browser preview first. Never bust a module's
  cache with a `?v=` query (breaks `app.js ⇄ features/timer.js` identity).
