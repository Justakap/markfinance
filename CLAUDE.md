# CLAUDE.md — MarkFinance Frontend

This file is persistent context for any Claude Code session working in this
repository. Read it fully before making changes, especially before touching
authentication, routing, or the API/Socket.IO layers.

## Project Overview

MarkFinance is a stock-market analysis, strategy-building, and backtesting
web application. Users track watchlists of NSE/BSE (and some F&O) instruments,
build rule-based strategies, scan watchlists against those strategies, and
run historical backtests — all backed by live and historical data from
Upstox via the backend API.

## Repository

This repository (`markfinance`) is the **frontend only**: a React 19 / Create
React App single-page app. The backend lives in a separate repository,
`markfinancebackend` (see Repository URLs below). There is a `backend/`
directory inside this working tree in some local checkouts — that is its own
independent git repository (separate remote, separate history), not part of
this one. Do not assume changes here are reflected there or vice versa.

## Architecture

- **Framework:** React 19, Create React App (`react-scripts`), no TypeScript.
- **Routing:** `react-router-dom`, all routes defined in `src/App.js`. Public
  routes: `/` (landing), `/login`. Everything else is wrapped in
  `<ProtectedRoute>` (`src/components/ProtectedRoute.jsx`, redirects to
  `/login` if `localStorage` lacks both `user` and `token`).
- **Code splitting:** every route behind `ProtectedRoute` (`Dashboard`,
  `StockAnalysis`, `GreekPage`, `Strategies`, `BacktestPage`,
  `BacktestsPage`, `SettingsPage`, `ValidationPage`, `MetricsPage`) is
  `React.lazy()`-loaded inside a single `<Suspense>` boundary in `App.js`.
  `LandingPage` and `LoginPage` stay eager since logged-out visitors need
  them immediately. This cut the initial JS bundle from ~525 kB gzip to
  ~146 kB gzip — don't revert it without re-measuring
  (`CI=true npx react-scripts build`, compare `File sizes after gzip`).
- **Auth:** Firebase Google OAuth. No backend-side Firebase integration — the
  backend only ever receives `{uid, name, email, photoURL}` after the
  frontend has already completed the Firebase sign-in.
- **API layer:** `src/config/api.js` exports `API_URL` from
  `REACT_APP_API_URL` (throws if unset — fails fast rather than silently
  defaulting). `src/utils/api.js` exports `apiFetch(path, options)` (fetch
  wrapper, attaches `Authorization: Bearer <token>`, throws on non-2xx with
  `.status`/`.data`) and `setupAxiosAuth()` (sets
  `axios.defaults.headers.common.Authorization` + installs a 401
  interceptor). Both `apiFetch` and the axios interceptor call the same
  `handleUnauthorized()` on any 401: clears session, redirects to `/login`.
  **Use `apiFetch` for new authenticated calls** — some older call sites use
  raw `axios.get/post/put/delete` with `${API_URL}` directly and rely on
  `setupAxiosAuth()` having been called at app startup (`src/index.js`) and
  again after login (`LoginPage.jsx`); that still works but isn't the
  preferred pattern going forward.
- **Socket.IO:** `src/utils/socket.js` — a module-level singleton client
  (`getMarketSocket()`), auto-reconnecting, pointed at `API_URL`. Components
  subscribe via `onMarketTick(callback)` (returns an unsubscribe function —
  always call it in a `useEffect` cleanup). `onBatchedStockUpdates`/
  `onStockUpdate` also exist but the backend does not currently emit that
  event — see the backend's `CLAUDE.md` "Important API Rules". Don't assume
  they're live.
- **Major pages:** `LandingPage`, `LoginPage`, `Dashboard`, `StockAnalysis`
  (main live watchlist table), `GreekPage` (options Greeks table),
  `Strategies` (strategy builder/list), `BacktestPage` (run a backtest),
  `BacktestsPage` (backtest history), `SettingsPage` (profile/logout),
  `ValidationPage`/`MetricsPage` (dev-only, gated by
  `REACT_APP_VALIDATION_MODE`/`NODE_ENV`).
- **Major components:** `StockTable`/`StockTableRow` (live watchlist grid),
  `GreekTable`/`GreekTableRow`, `WatchlistSelector` (watchlist CRUD UI),
  `StockSearchDropdown` (Upstox instrument search), `StrategyModal`/
  `StrategyResultsModal`, `TableExportMenu` (xlsx/PDF export), `MainLayout`/
  `TopNavbar` (app shell — a fixed horizontal top bar, not a left sidebar;
  see Change History).

## Production

- Frontend: https://markfinance.netlify.app
- Backend: https://markfinancebackend1.onrender.com (Render free tier —
  expect a ~20-30s cold start after idle on the first request; this is a
  platform characteristic, not a frontend bug). There are now THREE Render
  deployments of the backend across at least two different Render accounts
  (`markfinancebackend`, `markfinancebackend1`, and `markfinancebackend2`,
  the last added 2026-11-23 specifically to get a fresh free-tier bandwidth
  allowance — see the bandwidth root-cause note in Change History, and fix
  that root cause rather than treating a 4th account as the long-term
  answer). The owner switches between them manually as each one suspends
  from inactivity or exhausts its bandwidth quota — whichever one is
  currently healthy is authoritative. As of 2026-12-16 that's
  `markfinancebackend1` (`markfinancebackend2` was found suspended by its
  owner on 2026-12-16; `markfinancebackend` was also healthy). Don't assume
  any of the three URLs is permanently
  correct — check with the owner (or just try the `/api/health` endpoint on
  each) if unsure. All three deployments (even across different Render
  accounts) are connected to the same `markfinancebackend` GitHub repo with
  auto-deploy on push to `main`, confirmed for `markfinancebackend2` — a
  backend push should reach whichever one is currently in use without any
  extra step.

## Repository URLs

- Frontend: https://github.com/Justakap/markfinance
- Backend: https://github.com/Justakap/markfinancebackend

## Authentication

Flow: **Firebase Google OAuth → backend verification/JWT → frontend
session.**

1. `LoginPage.jsx` calls `signInWithPopup(auth, googleProvider)` (Firebase).
2. On success, it POSTs `{uid, name, email, photoURL}` to
   `${API_URL}/api/auth/google` (raw `fetch`, not `apiFetch`, since there's no
   token yet).
3. Backend upserts the user and returns `{success, user, token}`. The
   frontend stores `token` and a `user` object (`{uid, mongoId, name, email,
   photoURL}`) in `localStorage`, then calls `setupAxiosAuth()`.
4. Every subsequent protected request attaches `Authorization: Bearer
   <token>` — automatically via `apiFetch`, or via the axios default header
   set in step 3/at app startup for older call sites.
5. **Where auth lives:** `localStorage` keys `user` and `token`. Checked by
   `isLoggedIn()` (`src/utils/auth.js`) and `ProtectedRoute`.
6. **401 handling:** any 401 from either `apiFetch` or axios triggers
   `handleUnauthorized()` (`src/utils/api.js`) — clears `user`/`token`/
   `selectedWatchlist` from `localStorage`, deletes the axios auth header,
   and redirects to `/login` (unless already there). This is global — don't
   add a second, competing 401 handler per page; per-page `error.status ===
   401` messages (e.g. in `StockAnalysis.jsx`) are just a friendlier message
   shown in the brief moment before the redirect fires, not the primary
   handling mechanism.
7. **Logout:** `SettingsPage.jsx`'s `handleLogout` — calls Firebase
   `signOut(auth)`, then `clearSession()` (`src/utils/auth.js`, clears the
   same three `localStorage` keys), then clears the axios header and
   navigates to `/login`. If you add another logout entry point, reuse
   `clearSession()` rather than duplicating the `localStorage.removeItem`
   calls.

## Market Data

- Historical/initial data for a watchlist comes from `GET
  /api/market-data/:watchlistId` (`apiFetch`).
- Live updates come from Socket.IO's `marketTick` event
  (`onMarketTick(callback)` in `src/utils/socket.js`) — merge incoming ticks
  into existing state by `instrumentKey`/`symbol` (see `mergeMarketTick`
  usage in `StockAnalysis.jsx`), don't replace the whole array.
- The backend has its own request queue, deduplication, caching, and 429
  retry/backoff for Upstox calls — the frontend doesn't need to (and
  shouldn't) implement its own retry logic for market-data calls; a 429 from
  the backend means the backend's own retry budget was already exhausted,
  so just surface the message and let the user retry manually (this is the
  existing pattern in `StockAnalysis.jsx`/`GreekPage.jsx`).

## Security Rules

1. Always use `apiFetch` (or axios with `setupAxiosAuth()` already called)
   for authenticated requests — never a bare `fetch()` against a protected
   endpoint, since it won't carry a token (this was a real bug fixed in this
   hardening pass: `Dashboard.jsx` and `WatchlistSelector.jsx` were both
   calling `requireAuth`-protected routes with no Authorization header at
   all).
2. Never hardcode the backend URL — always go through `API_URL`
   (`src/config/api.js`), which reads `REACT_APP_API_URL`. Production
   (Netlify) sets this via `netlify.toml` — see Production above for which
   of the two Render deployments is currently active; local dev uses
   `.env.local` (see `.env.example`).
   Hardcoded `localhost:5001` strings were previously used in a couple of
   user-facing error messages — removed; don't reintroduce them.
3. Never hardcode Firebase credentials as a fallback in source —
   `src/firebase.js` fails fast (throws) if any `REACT_APP_FIREBASE_*` env
   var is missing at build time, rather than silently falling back to a
   checked-in value. Firebase web API keys aren't secret in the traditional
   sense (they're restricted by Firebase Auth domain allowlisting, not
   confidentiality), but don't go back to embedding them as a source-level
   fallback — fail loud instead.
4. Don't swallow errors silently in new code — at minimum
   `console.error` them; prefer surfacing a user-facing message via the
   existing toast helpers (`src/utils/toast.js`) or page-level error state.
5. If you add a new raw `fetch()`/`axios` call to a protected endpoint,
   either use `apiFetch` or confirm the axios default auth header is already
   installed for that code path — don't assume.

## Important API Rules

See the backend's `CLAUDE.md` "Important API Rules" for the authoritative
list of endpoints/shapes. Key things to remember on this side:

- `GET /api/watchlists?userId=...` — the `userId` query param is accepted by
  the backend but ignored (response is always scoped server-side to the
  authenticated user); keep sending it for now since some call sites still
  do, but don't rely on it for anything.
- Socket.IO: only listen for `marketTick`. `onBatchedStockUpdates`/
  `onStockUpdate` exist in `socket.js` but nothing is currently emitted on
  that event name from the backend — don't build new features on them
  without first adding the corresponding backend emit and confirming the
  payload shape.
- `POST /api/backtest/run` is rate-limited server-side (10/min) — a 429 here
  is expected under rapid repeated clicks, not a bug; the existing error
  handling in `BacktestPage.jsx` already surfaces the backend's message.

## Environment Variables

Names only — see `.env.example` for the full list, never commit real values:

- `REACT_APP_API_URL` — backend base URL (production: whichever of the two
  Render deployments is currently active, see Production above; local dev:
  `http://localhost:5001`)
- `REACT_APP_FIREBASE_API_KEY`
- `REACT_APP_FIREBASE_AUTH_DOMAIN`
- `REACT_APP_FIREBASE_PROJECT_ID`
- `REACT_APP_FIREBASE_STORAGE_BUCKET`
- `REACT_APP_FIREBASE_MESSAGING_SENDER_ID`
- `REACT_APP_FIREBASE_APP_ID`
- `REACT_APP_VALIDATION_MODE` — `"true"` enables the dev-only
  `/validation` and `/metrics` routes outside of `NODE_ENV=development`

Production values for the `REACT_APP_FIREBASE_*` vars and `REACT_APP_API_URL`
are set in `netlify.toml`'s `[build.environment]` block — Firebase web config
is not secret (it's restricted by Firebase Auth domain allowlisting, not
confidentiality), but still shouldn't be duplicated as a source-level
fallback (see Security Rules above).

## Development

```bash
npm install            # install dependencies
npm start               # CRA dev server (http://localhost:3000)
npm test                 # CRA test runner (react-scripts test)
npm run build             # production build to build/
```

Requires a `.env.local` with at least `REACT_APP_API_URL` and the Firebase
vars (see `.env.example`) — the app throws at import time if any are
missing.

## Testing

- CRA's default `src/App.test.js`/`src/setupTests.js` scaffolding exists but
  this project does not have meaningful component/unit test coverage beyond
  that. The primary verification method used in this hardening pass was:
  production build success (`CI=true npx react-scripts build`, checking for
  compile errors/warnings) plus manual integration testing against a live
  local backend. If you add frontend tests, `react-scripts test` is already
  wired up.

## Deployment

- **Frontend → Netlify**, auto-deploys from this repository's `main` branch
  (`netlify.toml` defines the build command/publish dir and injects build-time
  env vars). This repository does not control the backend's Render
  deployment.
- Netlify's `_redirects` (in `public/` and `build/`) handles SPA routing
  fallback (`/* → /index.html`).

## Git Workflow

1. Always inspect `git status`, `git branch`, and `git log` first.
2. Never discard existing uncommitted changes without understanding them —
   they may be another session's or the user's in-progress work. (At time of
   writing, several pages/components had substantial uncommitted changes
   from a prior session/refactor — e.g. `BacktestPage.jsx`, `StockTable.jsx`,
   `LandingPage.jsx` — that predate and are unrelated to the security
   hardening work. Don't assume everything in `git diff` is yours.)
3. Never force-push.
4. Never `git reset --hard` unless explicitly requested.
5. Never commit secrets (there generally shouldn't be any in this repo —
   Firebase web config isn't secret, but double-check `.env*` files are
   still gitignored before committing).
6. Review `git diff` (and `git diff --staged`) before committing.
7. Run `npm run build` before committing anything that touches routing,
   imports, or the API layer.
8. Make focused commits — don't bundle unrelated changes.
9. Use descriptive commit messages.
10. Push only after the build passes and the diff has been reviewed.
11. Never modify the backend repository from here, or vice versa — even
    though a `backend/` directory may exist locally as a separate checkout.
12. Check the current branch before committing (`main` is the deploy branch
    here).
13. Keep frontend and backend commits in their own repositories — never mix
    them into one commit.

## Current Technical Debt

- **`xlsx@0.18.5`** (used only in `src/components/TableExportMenu.jsx` for
  *writing* `.xlsx` exports) has known prototype-pollution/ReDoS advisories
  with no fixed version available. The known attack vectors require
  *parsing* untrusted spreadsheet input, which this app never does (it only
  writes its own already-trusted data) — left in place rather than removing
  a working export feature, but don't add any code path that parses
  user-uploaded `.xlsx` files with this library without re-evaluating.
- **No meaningful automated test coverage** beyond CRA scaffolding (see
  Testing above).
- **Netlify free-tier builds**/Render free-tier cold starts are platform
  characteristics, not bugs — don't "fix" cold start latency by adding
  frontend retry loops; it resolves itself within ~30s.
- Several pages (`BacktestPage.jsx`, `StockTable.jsx`, etc.) are large,
  pre-dating this hardening pass; no structural refactor was done on them
  here (out of scope for a security/reliability pass, and they had
  unrelated in-progress changes already).

## Change History / Context

### 2026-10-05 — Security & reliability hardening pass (frontend side)

- Fixed two real auth bugs: `Dashboard.jsx` and `WatchlistSelector.jsx` were
  calling `requireAuth`-protected backend routes with raw, unauthenticated
  `fetch()` — converted both to `apiFetch`.
- Added global 401 handling (`handleUnauthorized()` in `src/utils/api.js`,
  wired into both `apiFetch` and an axios response interceptor) — any 401
  now clears session and redirects to `/login` from anywhere in the app.
- Added `clearSession()` (`src/utils/auth.js`) and pointed `SettingsPage.jsx`
  logout at it instead of duplicating `localStorage.removeItem` calls.
- Removed the hardcoded Firebase credential fallback in `src/firebase.js` —
  now fails fast on missing env vars, matching `src/config/api.js`'s
  existing pattern.
- Removed hardcoded `localhost:5001` strings from user-facing error messages
  in `StockAnalysis.jsx` and `GreekPage.jsx`.
- Added `AbortController`-based cleanup to `Dashboard.jsx`'s fetch effect.
- Deleted confirmed-dead files: `src/pages/StockDetails.jsx`,
  `src/components/WatchlistDropdown.jsx` (both empty/unused),
  `src/components/Navbar.jsx` (fully superseded by `MainLayout`, unused).
- Implemented route-based code splitting (`React.lazy`/`Suspense` in
  `App.js`) for every page behind `ProtectedRoute` — initial gzip bundle
  dropped from ~525 kB to ~146 kB, verified via a production build
  before/after comparison.
- Ran `npm audit fix` (non-breaking) — resolved what could be resolved
  without forcing a breaking `react-scripts`/CRA tooling downgrade; remaining
  advisories are either dev-only CRA tooling dependencies or `xlsx` (see
  Technical Debt above).

### 2026-10-05 (later) — Corrected production backend URL

`netlify.toml`'s `REACT_APP_API_URL` was pointed at
`https://markfinancebackend.onrender.com`; the actual intended production
backend is `https://markfinancebackend1.onrender.com`. Both were found to
serve identical code/data at the time of this fix, so it wasn't
user-visible, but corrected so the deployed frontend points at the right
service going forward.

**Superseded by the 2026-10-28 entry below** — the owner runs two Render
free-tier deployments and switches between them as each one suspends from
inactivity, so neither URL is permanently "the right one" anymore. Check
Production above (or just ask) for which one is currently active before
touching this.

### 2026-10-28 — Switched production backend URL back to the non-`1` deployment

The owner maintains two separate Render free-tier deployments of the
backend (`markfinancebackend` and `markfinancebackend1`) specifically
*because* a Render free-tier service suspends after sustained inactivity —
when one is suspended, traffic is pointed at the other rather than eating
the ~20-30s cold-start on every first request. `markfinancebackend1` was
suspended, so `netlify.toml`'s `REACT_APP_API_URL` was switched to
`https://markfinancebackend.onrender.com`. This is expected to flip back
and forth over time — don't treat either URL as permanently authoritative,
and don't "fix" a future switch back to the `1` URL as if it were the
2026-10-05 mistake being reintroduced.

### 2026-11-12 — Flipped production backend URL back to the `1` deployment

As predicted in the entry above, the two Render free-tier deployments
flipped again: `markfinancebackend` (no `1`) was now the suspended one
(confirmed 503 on `/api/health`), while `markfinancebackend1` answered 200
once it finished its own cold-start wake-up. Switched `netlify.toml`'s
`REACT_APP_API_URL` back to `https://markfinancebackend1.onrender.com`.
Same note as last time: this isn't a one-off fix, it's expected to keep
alternating — always verify with `/api/health` on both before switching,
don't assume either one is "the real" URL.

### 2026-11-23 — Diagnosed real cause of recurring Render bandwidth-limit hits; owner added a third backend deployment (`markfinancebackend2`) on a different Render account as a stopgap

Investigated why Render's bandwidth cap kept getting hit. Root cause (not
yet fixed as of this entry — see the backend repo's own `CLAUDE.md`/
Change History for the fix when it lands): `services/gridSimulatorService.js`'s
`getChargesSummary()` does an unbounded `GridSimulatorTrade.find({ sessionId,
qtyFilled: { $gt: 0 } })` — no `.limit()`, no field projection — and it's
called on *every* `GET /api/v2/grid-simulator/sessions/:sessionId` request:
once per page load, every 30s while the page stays open
(`RECONCILE_POLL_MS`), and again on every Socket.IO reconnect. Several grid
sessions created 2026-10-18 through 2026-10-22 (tight `gridInterval`, e.g.
`1`-`2`, on volatile instruments) have been running continuously since and
their trade ledgers have grown into the tens of thousands of rows — as of
this entry, NIFTY had 80,587 filled trades (~40.7 MB re-fetched from Mongo
on every single detail-page load) and the CRUDEOIL futures session had
49,239 (~24.9 MB). Leaving just one browser tab open on the NIFTY session
polls that ~40.7 MB every 30s — **~4.9 GB/hour, ~117 GB/day** — enough to
blow through a 100GB/month free-tier bandwidth cap in under a day. The new
Orderbook export modal (frontend, see its own Change History entry)
compounds this on explicit use (loops the full ledger at 200/page) but is
not the primary driver — the automatic 30s poll is.

As an immediate stopgap (not a fix for the root cause above), the owner
deployed a third backend instance, `markfinancebackend2.onrender.com`, on
a different Render account than the other two, specifically to get a fresh
free-tier bandwidth allowance. Its first deploy crashed with "MONGO_URI is
missing" — its environment variables had been copied from an unrelated
Render service/project (keys included `MONGODB_URI` instead of the exact
`MONGO_URI` name this codebase reads, plus several vars this backend never
uses at all: `FIREBASE_SERVICE_ACCOUNT`, `OLA_MAPS_API_KEY`,
`SENDGRID_API_KEY`/`SENDGRID_FROM`, `SMTP_PASS`). Fixed by renaming the key
to `MONGO_URI`; confirmed healthy via `/api/health` afterward.
`netlify.toml`'s `REACT_APP_API_URL` switched to
`https://markfinancebackend2.onrender.com`. **This third deployment is a
bandwidth-quota workaround, not a fix** — the unbounded charges query will
eventually exhaust this account's bandwidth too (likely faster, since the
offending sessions' ledgers only keep growing). Fix `getChargesSummary()`
to maintain a running charges total on the session document incrementally
(same pattern already used for cash/holdings/realizedPnL) instead of
re-scanning the whole trade history per request — don't just keep adding
Render accounts as the ledgers grow.

### 2026-12-16 — Login-time backend selection; grid bandwidth fixes

**Backend selection happens at login, not mid-session.** `netlify.toml`'s
`REACT_APP_API_URLS` is an ordered priority list. The login page
(`src/config/backendSelector.js`) probes `/api/health` sequentially in that
order, applies the first healthy one to the live `API_URL` binding
(`src/config/api.js`) and stores it in `localStorage["apiBackend"]`; the whole
session then uses it (a token is only ever used against the backend that issued
it, so the backends do NOT need the same `JWT_SECRET` — they do need the same
`MONGO_URI` and CORS allowance for the Netlify origin). Probing is sequential on
purpose: a request to a sleeping Render service wakes it and starts its own
Upstox/grid processing. If the session's backend later dies (network error, or a
non-JSON 502/503/504 platform page — a suspended service's page has no CORS
headers so it surfaces as a network error), `apiFetch`/the axios interceptor
check whether the backend is down AND another is healthy
(`shouldSwitchBackend`); if so the session is cleared and the user lands on
`/login?reason=backend-down` to pick again. Offline / whole-fleet-down keeps the
session. `clearSession()` forgets the stored backend. Known limit: two users on
different backends at once means two awake backends processing the same grid
sessions (tick timestamps are each backend's own receipt time) — a leader lease
would remove that; not built. A mid-session outage still shows errors until the
user signs in again — nothing switches silently.

**Grid bandwidth fixes.** (An earlier mid-session failover layer and a
main/grid backend split were built and removed; this login-time design replaced
them.) Measured cause
(live DB): NIFTY's session document was 60 KB (3,176 armed buy levels) and was
rewritten on every tick, with the full ladder also pushed over Socket.IO per
tick (34 KB vs 0.3 KB needed). Backend fixes are in the backend `CLAUDE.md`.
Frontend side: the session page's 30s reconcile poll is skipped while the tab
is hidden (one catch-up fetch on becoming visible); "(+N more armed)" reads the
push's `pendingBuyCount`/`pendingSellCount`; an amber "Ladder cap" note shows
when the backend dropped far-away levels; the Orderbook modal loads the first
200 rows on open and "Load all N (~X MB)" fetches the rest on request.
**Correction:** an earlier note claimed the unbounded charges query drove
Render bandwidth — reads from the database are inbound, so it was a latency
problem, now fixed.

### 2026-10-05 (later) — Fixed null-coerced-to-zero display bugs

`Number(null) === 0` but `Number(undefined) === NaN` — several places did
`Number.isFinite(Number(quote?.x ?? quote?.y))` to decide "do we have real
data," which silently treated genuinely-missing quote data as a real zero.
Confirmed live on production: the Greek page showed "0.00" for an
untraded option's Rate instead of "--". Same pattern affected
`StockTable`/`StockTableRow`'s 20-DMA Above/Below status and the RSI/price
"velocity" trend indicators (could show a wrong status instead of "--"
when price/EMA data was genuinely absent), plus both tables' export rows.

Added `toFiniteNumber()` (`src/utils/indicators.js` — returns `NaN` for
null/undefined instead of coercing to `0`) and used it everywhere this
isFinite-as-presence-check pattern appeared, in `StockTable.jsx`,
`StockTableRow.jsx`, `GreekTable.jsx`, `GreekTableRow.jsx`. If you add a
new quote-derived numeric field anywhere, use `toFiniteNumber()` for the
presence check rather than a bare `Number(...)` — don't reintroduce this.
Sort-value fallbacks (`?? 0` for tie-breaking) are a different, intentional
pattern and were left alone.

### 2026-10-07 — Replaced the left sidebar with a top navbar

The fixed-width left `Sidebar` (240px expanded / 80px collapsed) was eating
horizontal space from the Stock Analysis/Greek tables, which already have
15/11 columns and were scrolling horizontally to see all of them. Replaced
it with `TopNavbar` (new component) — a fixed horizontal bar at the top
(brand left, nav links center, Settings right), and `MainLayout` now adds
top padding (`pt-16`) instead of a left margin. Deleted `Sidebar.jsx`
(confirmed unused elsewhere via a full-repo grep before deleting).

Also widened the watchlist-selector/table containers that were capped at
`max-w-7xl` (1280px, originally sized to roughly fit the viewport minus the
old sidebar) to `w-full`: `WatchlistSelector.jsx`, `StockTable.jsx` (both
the empty-state and populated-table wrappers), `GreekTable.jsx` (same) —
otherwise the freed-up width from removing the sidebar would have gone
unused and the tables would still have clipped on larger screens. Left
every other `max-w-7xl` usage alone (`Dashboard`'s `AnalysisCards`/
`AnalysisSection`, `LandingPage`, `ValidationPage`, `StockModal`) — those
aren't wide data tables and weren't part of what was asked.

Verified visually: built against a local backend with a real test
watchlist (6 stocks), confirmed via screenshot that the Stock Analysis
table's all 15 columns are now visible with no horizontal scrollbar at a
1456px viewport, and that Greek/Dashboard render correctly with the new
navbar (active-route highlighting works, "Settings" still reachable).
`CI=true npx react-scripts build` compiles clean with no new warnings.

### 2026-10-08 — Made Stock Analysis significantly more compact vertically

Scoped to the Stock Analysis page only — Greek and every other page using
`MainLayout` are unchanged. Removed the page's own "Stock Analysis" title/
subtitle header and the standalone "Active Watchlist" card; the table now
starts immediately below one compact toolbar (Search → Watchlist →
Timeframe → Refresh → Export → Analysis) instead of after three stacked
blocks.

- `MainLayout.jsx` gained an optional `hideHeader` prop. When a page sets
  both `hideHeader` and `showLive`, the Last Updated/LIVE badge renders in
  `TopNavbar` instead of the per-page header; every other page's header is
  untouched (the badge is never duplicated — it only ever appears in one
  place for a given page).
- `WatchlistSelector.jsx` gained a `compact` prop: renders just the
  dropdown + edit/delete/+New controls with no card or labels. Default
  (used by `GreekTable`, unchanged) still renders the full "Active
  Watchlist" card exactly as before — same component, same CRUD logic,
  purely a rendering branch.
- `StockTable.jsx`'s toolbar now also renders the watchlist controls
  (`compact`). The search box and controls group are `flex-shrink-0` with
  `overflow-x-auto` on the row, so the search input never gets squeezed to
  unusable width on narrow screens — the toolbar scrolls horizontally
  instead (same pattern the table body already uses), matching "preserve
  existing responsive behavior" rather than inventing a new breakpoint
  layout.

Verified live against a local backend: watchlist switching, rename modal,
search, timeframe selection, Refresh, Export menu, and Analysis modal all
work; zero console errors; Greek/Dashboard confirmed unaffected (no
duplicated badge); desktop (1470px) and narrow (834px) viewports both
checked. `CI=true npx react-scripts build` compiles clean.

### 2026-10-08 (later) — Fixed row-height "enlargement" on selection; ~10% more compact table typography

Investigated a reported bug: selecting a stock in Stock Analysis appeared
to make that row's text/height grow. Verified via `getComputedStyle`/
`getBoundingClientRect` that `isSelected` never changed font-size, padding,
or height anywhere (`StockTableRow.jsx` — it only ever toggles a background
highlight class). The real cause: the company-name span (`stock.name`) had
no width constraint, so a long name (e.g. "Container Corporation Of India
Limited") wraps to 2-3 lines, making *that* row taller — independent of
selection. The user had selected a long-named stock and compared it to a
short-named unselected one, which looked like a selection-triggered bug but
wasn't. Confirmed by setting a long name on an unselected stock and seeing
its row grow regardless of selection, then fixed and reconfirmed identical
height/font-size across selected and unselected rows.

Fix: added `truncate max-w-[180px]` (plus a `title` attribute for the full
name on hover) to the company-name span, so row height is constant
regardless of name length — fixes the root cause rather than special-casing
selection.

Also reduced table/toolbar typography by ~10% (e.g. 16px -> 14.5px,
14px -> 13px, 12px -> 11px) in `StockTableRow.jsx` and `StockTable.jsx`
only — `StockSearchDropdown.jsx`, `WatchlistSelector.jsx`, and
`TableExportMenu.jsx` were intentionally left untouched since they're
shared with `GreekTable`, so Greek's toolbar is unaffected. The tiny
NSE/BSE market-color badge (10px) was left unchanged — already at the edge
of legibility.

Verified: identical row height/font-size for selected vs. unselected rows;
single/multi select, deselect, and Cancel all work; search/timeframe/
Refresh/Export/Analysis unaffected; ~8 rows now visible vs. 7 before at the
same viewport; zero console errors; desktop and narrow viewports checked.
`CI=true npx react-scripts build` compiles clean. `react-scripts test`
fails with a pre-existing `Cannot find module 'react-router/dom'` error in
`App.test.js` — confirmed via `git stash` this is unrelated to this change
(identical failure with the change removed).

### 2026-10-07 (later still) — Fixed search/export dropdowns rendering behind the table

The earlier narrow-screen toolbar fix (`overflow-x-auto` + `flex-shrink-0`
on the toolbar row, to stop the search box being squeezed) had a side
effect: setting `overflow-x` to anything but `visible` forces the browser
to also compute `overflow-y` as `auto` (CSS spec behavior), which clips any
vertically-overflowing absolutely-positioned descendant to that row's
~56px height. This clipped both `StockSearchDropdown`'s results dropdown
and `TableExportMenu`'s menu, making them appear to render "behind" the
table instead of over it.

Fix: removed `overflow-x-auto` and the `flex-shrink-0` wrappers from the
toolbar row in `StockTable.jsx`, reverting to plain flex. Both dropdowns
confirmed rendering correctly over the table again. Trade-off: the
narrow-screen fix (search box no longer shrinking) is reverted along with
it — any `overflow-x-auto` ancestor of these dropdowns reintroduces the
same clipping bug, so fixing narrow screens again would need the scrollable
region scoped away from anything that opens a dropdown (e.g. only the
control buttons, not search/export), not attempted here since it wasn't
asked for.

### 2026-10-07/08 — Compacted the Stock Analysis toolbar; added a VWAP column

Scoped to Stock Analysis only, via new optional `compact` props (default
`false`, so Greek's usage of these same shared components is byte-for-byte
unchanged):
- `StockSearchDropdown.jsx`, `WatchlistSelector.jsx`'s `controls`,
  `TableExportMenu.jsx` all gained a `compact` prop that shrinks
  padding/font-size/icon-size. `StockTable.jsx` passes `compact` to all
  three and shrunk its own local toolbar controls (timeframe select,
  Refresh/Analysis/Delete/Cancel buttons) the same way.
- Table *data* typography was left at its original (non-reduced) size per
  explicit request — only the toolbar/search/buttons got smaller, not the
  stock names or table values.

Added a **VWAP** column (`StockTableRow.jsx`/`StockTable.jsx`), positioned
right after "RSI Chng", colored green/red based on price-vs-VWAP (same
convention already used on the Greek page). No backend changes needed —
`vwap` was already computed and returned in every market-data response
(`computeEmasFromBundle` in `services/marketDataService.js`, same pipeline
that already feeds `20 EMA`/`75 EMA`/`Vol Avg`); it just wasn't read by
this table. Added `"vwap"` to `StockAnalysis.jsx`'s `RSI_FIELDS` so it also
updates live via Socket.IO ticks, mirroring `GreekPage.jsx`'s
`GREEK_FIELDS` (which already included it).

Also: moved **PE** to right after VWAP (was previously the last column,
after Vel/Price Vel); removed the separate **Change %** column and merged
it into the LTP cell (LTP on top, change amount + percent in parentheses
below, colored) using the existing `formatDailyChange()` helper from
`utils/currency.js`. Net column count is unchanged (−1 Change% / +1 VWAP),
so the table fits the viewport with no horizontal scroll needed.

Verified: VWAP sorts correctly; CSV/XLSX/PDF export includes VWAP and PE
in their new positions; Greek page confirmed completely unaffected (same
VWAP values/coloring, untouched layout); zero console errors; production
build compiles clean.

### 2026-10-08 (later) — Compacted Greek page; per-page watchlist memory; Greek LTP styling

Applied the same vertical-compacting treatment to Greek that Stock
Analysis already had: removed its own "Greek" title/subtitle header and
standalone "Active Watchlist" card (`MainLayout`'s `hideHeader` prop,
already added for Stock Analysis). `GreekTable.jsx` now embeds a `compact`
`WatchlistSelector` directly in its toolbar, and shrank its Search/Export/
Refresh/Delete/Cancel controls to match Stock Analysis's sizing — table
data rows are untouched, same "toolbar-only" compacting as before.

**Fixed a real bug along the way:** Stock Analysis and Greek both read/
wrote the *same* `"selectedWatchlist"` localStorage key, so picking a
watchlist on one page silently overwrote the other's selection. Added
`src/utils/storageKeys.js` (`SELECTED_WATCHLIST_KEYS.analysis` /
`.greek`) and threaded a `watchlistStorageKey` prop through
`StockAnalysis.jsx` → `StockTable.jsx` and `GreekPage.jsx` →
`GreekTable.jsx` into `WatchlistSelector.jsx`'s new `storageKey` prop
(default `"selectedWatchlist"` for safety). Each page now persists its own
selection independently. `utils/auth.js`'s `clearSession()` clears both
keys (plus the old shared one) on logout. `Strategies.jsx`'s unrelated
read of the old shared key was left alone — out of scope, already has a
safe fallback (`wls[0]?._id`).

Also: renamed Greek's "Rate" column to "LTP" (header + export label), and
restructured its cell to show LTP on top with change amount + percent
below (colored), matching Stock Analysis's merged LTP/Change% cell exactly
— uses the same `formatDailyChange()` helper. Added a "Change %" export
column for Greek too, mirroring Stock Analysis's export shape.

Verified: production build compiles clean; dev server hot-reloads with no
warnings in its final state.

### 2026-10-18/19 — Grid Trading Simulator (PAPER TRADING ONLY), then real-time Socket.IO rework

New standalone paper-trading feature under `/workspace/grid`,
`/workspace/grid/new`, `/workspace/grid/:sessionId`
(`src/pro/pages/GridSimulator*Page.jsx`, `src/pro/components/
GridSimulatorList|CreateForm|Detail.jsx`, `GridLevelsChart.jsx`). Never
places a real broker order — every page carries an explicit "PAPER
TRADING ONLY" disclosure. Backend: `/api/v2/grid-simulator/*` (see the
backend repo's `CLAUDE.md`).

Originally backed by a 5-second REST poll on the backend; reworked
(2026-10-19) to genuine event-driven processing off the real Upstox
WebSocket feed (see `.claude/state/DECISIONS.md`'s ADR-022 for the full
backend-side design). On the frontend, `GridSimulatorDetail.jsx` now
gets live updates over an authenticated, per-session Socket.IO room
(`src/utils/socket.js`'s `joinGridSession()`/`onGridSimulatorUpdate()`)
instead of polling — a 30s reconciliation poll plus a reload-on-reconnect
are the backstop against a silently-missed event, not the primary
mechanism. Connection state (Connected/Reconnecting/Disconnected) and
feed status (`Live (WebSocket)` / `Live (REST fallback)` / `Stale`) are
shown honestly — never a "live" badge merely because the socket
transport itself is connected.

**Process note**: a read-only research sub-agent exceeded its scope and
wrote a first draft of part of this change directly to the backend's
`marketDataService.js` before being stopped mid-edit; it was reviewed
like untrusted worker output (one real bug found and fixed) rather than
accepted as-is — see ADR-022 for the full account.

Not pushed as of this entry — awaiting explicit authorization per the
task's own instruction. 20 new/updated backend tests + 4 new/updated
frontend tests, full suites passing (`src/App.test.js`'s pre-existing
BLOCKER-004 failure unchanged), both production builds clean.

### 2026-10-19 (later) — Dynamic-reference grid strategy

**Uncommitted as of this entry** — explicit instruction not to commit.

`GridSimulatorCreateForm.jsx` no longer has a Reference Price input — the
backend auto-captures it from a fresh live quote at creation (discloses
this in the form) and rejects creation if no fresh quote is available.
New optional Starting Holdings / Average Purchase Price fields (the
latter required and enabled only once holdings > 0 are entered).
`GridSimulatorDetail.jsx` now shows the immutable initial reference and
its capture time. See the backend repo's `CLAUDE.md` and this repo's
`.claude/state/DECISIONS.md` (ADR-023/ADR-024) for the full backend-side
design, including a fix for REST-fallback prices that were previously
able to silently trigger simulated trades (now display-only). 11 new/
updated frontend tests, full suite passing (`src/App.test.js`'s
pre-existing BLOCKER-004 failure unchanged). Production build clean.

### 2026-10-19 (later still) — Grid Backtest; navigation simplified to Grid-only

**Uncommitted as of this entry** — explicit instruction not to commit,
push, or deploy.

**Navigation**: `TopNavbar.jsx`'s menu is now "Stock Analysis" / "Greek"
/ "Grid" only — "Overview", "Live", and the legacy "Strategies"/
"Backtests" entries are removed from the navbar. The logo is now a real
`<Link to="/dashboard">`. `Dashboard.jsx`'s Quick Actions grid links to
"Grid Simulator" (`/workspace/grid`) and "Grid Backtest"
(`/workspace/grid/backtest`) instead of the legacy Strategies/Backtests
links. **Nothing was deleted** — `Strategies.jsx`, `BacktestPage.jsx`,
`BacktestsPage.jsx` and every legacy `/workspace/*` route in `App.js`
are untouched and still reachable by direct URL; this is purely an
entry-point change (see ADR-026). New `GridWorkspaceTabs.jsx` gives the
Grid workspace a two-tab "Live Simulator"/"Backtest" sub-navigation
instead of a second top-level navbar item.

**Grid Backtest**: new historical-replay feature for the existing
dynamic-reference grid strategy, reusing `gridSimulatorEngine.js`'s
crossing/accounting math unchanged (see ADR-027 for the full design —
ambiguous-OHLC conservative-vs-finer-grained policy, initial-reference-
from-first-candle behavior, live/backtest state isolation). New pages:
`GridBacktestListPage`/`CreatePage`/`DetailPage` at
`/workspace/grid/backtest`, `/workspace/grid/backtest/new`,
`/workspace/grid/backtest/:backtestId`. New components:
`GridBacktestCreateForm.jsx`, `GridBacktestList.jsx`,
`GridBacktestDetail.jsx` (equity curve, trade ledger with an "ASSUMED"
badge on conservative-intrabar fills, data-quality/intrabar-assumption
disclosures). New API functions in `professionalApi.js`:
`createGridBacktest`, `listGridBacktests`, `getGridBacktest`,
`listGridBacktestTrades` (`/api/v2/grid-backtest/*`, see the backend
repo's `CLAUDE.md`). `submitGridTick`'s signature also simplified to
`(sessionId, { price })` — the backend always server-stamps its own
`eventTimestamp` now.

31 new/updated frontend tests, full suite 149/149 real tests passing
across 22 suites (`src/App.test.js`'s pre-existing BLOCKER-004 failure
unchanged). 39 new backend tests, full backend suite passing. Both
production builds clean. No production data read or mutated by any test
in this round — see `.claude/state/PROGRESS.md` and ADR-025/026/027 for
the full account.

**Update this section whenever a future session makes a major
architectural or security change — don't let it go stale.**
