# Treviewer Front — Project Map

A navigation guide for agents and developers. It answers: **what each file does, which function owns a feature, and where to look when fixing something.**

The app is a **no-build, vanilla JS single-page app** (hash routing) served as static files.
Backend: separate `treviewerAPI` service reachable through the same origin via `/api` reverse proxy.
UI language is Russian; code comments are mostly Russian. All user-facing strings are Russian.

---

## 1. Quick facts

| Item | Value |
| --- | --- |
| Entry point | `index.html` |
| Runtime deps | none (browser APIs only) |
| Test/CI dep | `jsdom` (devDependency) |
| Node required | >= 22 |
| Styling | plain CSS, custom properties, permanent dark base with validated movie/profile image theming |
| Routing | hash-based (`#/`, `#/movie/<id>`, `#/collections`, …) |
| State | module-local `state` in `app.js`, feature-local state (e.g. modal trigger/background), and a small `localStorage` cache |
| Build step | none; Docker image is plain nginx serving static files |
| Package manager | npm |

Commands:

```bash
npm ci            # install jsdom (tests only)
npm test          # node --test tests/*.test.js
npm run coverage  # tests + lcov.info
npm run lint      # node --check on every JS file
```

`npm run lint` and `npm run coverage` both include `auth.js`, `comments.js`,
`player.js`, `account-tabs.js`, `account-shell.js`, `genre-collections.js`,
`catalog-controls.js`, `catalog-page.js`, `catalog-search.js`, `catalog-cards.js`,
`movie-detail.js`, `social-state.js`, `movie-page.js`, and `modal-ui.js`; the CI
workflow runs these exact scripts, so the feature modules are covered by the same
gates as the core.

---

## 2. Architecture at a glance

```text
Browser
  └── index.html (CSP, static shell, loads scripts in this order:)
        config.js   -> window.TREVIEWER_CONFIG (frozen config)
        crypto.js   -> window.TreviewerCrypto (WebCrypto E2E helpers, no DOM)
        profile.js  -> pushes profile feature() into window.TREVIEWER_FEATURES
        messenger.js-> pushes messenger feature() into window.TREVIEWER_FEATURES
        auth.js     -> pushes auth feature() into window.TREVIEWER_FEATURES
        comments.js -> pushes comments feature() into window.TREVIEWER_FEATURES
        player.js   -> pushes player feature() into window.TREVIEWER_FEATURES
        account-tabs.js -> pushes accountTabs feature() into window.TREVIEWER_FEATURES
        account-shell.js -> pushes accountShell feature() into window.TREVIEWER_FEATURES
        genre-collections.js -> pushes genreCollections feature() into window.TREVIEWER_FEATURES
        catalog-controls.js -> pushes catalogControls feature() into window.TREVIEWER_FEATURES
        catalog-page.js -> pushes catalogPage feature() into window.TREVIEWER_FEATURES
        catalog-search.js -> pushes catalogSearch feature() into window.TREVIEWER_FEATURES
        catalog-cards.js -> pushes catalogCards feature() into window.TREVIEWER_FEATURES
        movie-detail.js -> pushes movieDetail feature() into window.TREVIEWER_FEATURES
        social-state.js -> pushes socialState feature() into window.TREVIEWER_FEATURES
        movie-page.js -> pushes moviePage feature() into window.TREVIEWER_FEATURES
        modal-ui.js -> pushes modalUI feature() into window.TREVIEWER_FEATURES
        app.js      -> reads config, builds core, calls feature(core), boots

app.js owns:  DOM helpers, API client, session lifecycle, shared state, global
              hash parsing and route dispatch, titles, header, catalog route
              ownership, movie route ownership and dispatch, the thin
              `renderMovie(id)` adapter, the toast region/functions and global
              Escape handler, the thin modal adapters, public-profile bridge,
              and thin compatibility adapters. Modal open/close/focus/inert/
              backdrop mechanics and confirmation composition live in
              modal-ui.js. The movie-page loading
              and composition live in movie-page.js: movie/comments loading,
              loading/error/retry states, DOM composition order, current-render/
              stale-route guard, shared route-root theme apply/reset lifecycle,
              watch focus/scroll, and signed-in social refresh. The reusable
              palette/poster validation and CSS-variable primitives live in
              app.js. app.js keeps route parsing/dispatch and the adapter, not
              the page implementation.
              The movie-detail presentation builders (hero, people, fallback
              mark picker) live in movie-detail.js; app.js keeps the three thin
              builders/adapters, session/routing ownership, shared state, and
              the frozen-core wiring. Favorite/mark refresh, validation and
              request handling live in social-state.js; app.js keeps `state`,
              `setSession`/`signOut`/`restoreSession`, `requireAuth`,
              toast/error primitives and the four delegating adapters. The
              comments UI lives in comments.js; app.js keeps its validation
              adapter, and movie-page.js calls the injected comments render
              callback. The player section lives in player.js; app.js keeps the
              `createPlayerSection` test adapter, and movie-page.js owns the
              placement and watch focus/scroll. The account list tabs live in
              account-tabs.js. The account page shell, profile settings tab,
              and deletion flow live in account-shell.js; app.js keeps the
              `renderAccount` route adapter and the thin
              `renderFavoritesTab`/`renderMarksTab`/`renderFriendsTab` adapters.
              Genre collection route recognition, titles, fetching, rendering,
              collection cards and fixed 25-card client-side pages live in
              genre-collections.js; app.js keeps the route dispatch calls and
              thin compatibility adapters. Catalog search-form construction,
              the filter panel/inputs/chips and base filter reset live in
              catalog-controls.js; app.js keeps the thin form adapters. Catalog
              page composition, page-size controls and the grid/list view
              toggle live in catalog-page.js; app.js keeps route ownership, the
              thin `renderCatalog` adapter, and the shared `createSkeletons`
              helper. Search execution, API parameter/request construction,
              page cache, page fetching, results and pagination live in
              catalog-search.js; app.js keeps the thin `searchMovies`,
              `validateSearchFilters`, and `renderSearchResults` adapters plus
               route-exit cleanup. Inline previews, movie cards and posters,
               including isolated preview-panel palette/poster theming, live
               in catalog-cards.js; app.js keeps thin adapters and injects them
               into catalog-search.js through frozen core.
Feature modules receive a frozen `core` object from app.js and register
extensions in `ext[name]`; app.js calls them through `ext.profile`,
`ext.messenger`, `ext.auth` (auth only via the small `openAuthModal` adapter),
`ext.comments`, `ext.player`, `ext.accountTabs`, `ext.accountShell`,
`ext.genreCollections` (collection routes go through `matchRoute`,
`titleForRoute`, `renderCollections`, and `renderCollection`),
`ext.catalogControls` (catalog controls go through `createCatalogSearch`,
`createFilters`, and `resetFilters`), `ext.catalogPage` (the catalog route goes
through `render`), `ext.catalogSearch` (search execution goes through
`searchMovies`, `validateSearchFilters`, and `renderSearchResults`),
`ext.catalogCards` (cards/posters and inline previews), `ext.movieDetail`
(the movie page builders go through `createDetailHero`, `createPeople`, and
`createMarkSection`), `ext.socialState` (favorite/mark refresh, validation
and requests go through `refreshSocialState`, `toggleFavorite`, `isValidMark`,
and `setMark`; `isFavorite`/`getMark` stay in app.js because they read shared
`state`), `ext.moviePage` (the movie route goes through `render(id)`), and
`ext.modalUI` (modal work goes through the `createModalHeader`, `openModal`,
`closeModal`, `openConfirmModal`, and `isOpen` adapters).
This is the dependency-injection contract.
```

**Feature contract:** a module is an IIFE that ends with
`(globalThis.TREVIEWER_FEATURES ||= []).push(feature);`.
`feature(core)` returns an object with a `name` (becomes `ext[name]`) plus
public methods. The `core` object is assembled in `initFeatures()` (`app.js:1479–1520`).
When adding a new module, follow this exact pattern and add the `<script>`
before `app.js` in `index.html` (and require it before `app.js` in `tests/setup.js`).

---

## 3. File-by-file map

### `index.html` (84 lines)
Static shell only. Contains:
- Content-Security-Policy meta (`connect-src 'self'`, `frame-src https://kinodivbox.github.io`, Google Fonts allowances, `img-src` includes `blob:`).
- Header/nav, mobile nav, footer, and mount points:
  - `#main-content` — every route renders here.
  - `#modal-root` — modals rendered by the shared `modal-ui.js` mechanics (including the auth modal from `auth.js`).
  - `#toast-region` — toasts.
  - `#notify-stack` / `#notify-panel` — messenger notification UI (filled by `messenger.js`).
  - `#startup-screen` — splash.
- Script tags in dependency order: `config.js`, `crypto.js`, `profile.js`,
  `messenger.js`, `auth.js`, `comments.js`, `player.js`, `account-tabs.js`,
  `account-shell.js`, `genre-collections.js`, `catalog-controls.js`,
  `catalog-page.js`, `catalog-search.js`, `catalog-cards.js`,
  `movie-detail.js`, `social-state.js`, `movie-page.js`, `modal-ui.js`,
  `app.js`.
  **Order matters:** `auth.js`, `comments.js`, `player.js`, `account-tabs.js`,
  `account-shell.js`, `genre-collections.js`, `catalog-controls.js`,
  `catalog-page.js`, `catalog-search.js`, `catalog-cards.js`,
  `movie-detail.js`, `social-state.js`, `movie-page.js`, and `modal-ui.js` must
  load before `app.js`, which calls their factories. All are deferred, so the
  feature registration order is preserved. `social-state.js` is line 30, after
  `movie-detail.js` (line 29); `movie-page.js` is line 31, after
  `social-state.js`; `modal-ui.js` is line 32, immediately before `app.js`
  (line 33).

Change here when: adding a global UI mount point, script file, or CSP source.

### `config.js` (33 lines)
Single environment-specific file exposed to the browser. Defines
`window.TREVIEWER_CONFIG` (frozen):
`apiBaseUrl`, `appName`, `requestTimeoutMs`, `searchDebounceMs`, `pageSize`,
`trustedPlayerOrigins`, `filterOptions.genres/countries`.
Never put secrets here. Validated/clamped by `validateConfig` (`app.js:15`).

Change here when: pointing the frontend at another API, page size, trusted player domain, or filter lists.

### `app.js` (1,698 lines) — core application
Use the line index below. Wrapped in an IIFE with `"use strict"`.
The auth-modal form itself has moved to `auth.js`; `app.js` keeps only the
`openAuthModal(mode)` adapter and the core wiring. The movie comments UI has
moved to `comments.js`; `app.js` keeps the `validateComment` test adapter, and
`movie-page.js` calls the injected comments render callback. The player section
has moved to `player.js`; `app.js` keeps the `createPlayerSection` test adapter,
and `movie-page.js` owns placement and watch-route focus/scroll. The movie-page
loading/composition and route-root palette/poster theme lifecycle implementation
has moved to `movie-page.js`; the shared palette/poster validation and CSS
variable primitives stay in `app.js`, which keeps route parsing/dispatch and the
thin `renderMovie(id)` adapter. The movie-detail
presentation builders (`createDetailHero`, `createPeople`, and
`createMarkSection`) have moved to `movie-detail.js`; `app.js` keeps the three
thin adapters, shared `state`, session lifecycle, and routing. Favorite/mark
refresh, validation and
request handling have moved to `social-state.js`; `app.js` keeps `state`,
`setSession`/`signOut`/`restoreSession`, `requireAuth`, toast/error primitives,
`isFavorite`/`getMark`, and the four thin delegating adapters. The favorites,
fallback marks, and friends list tabs have moved to
`account-tabs.js`. The account page shell, profile settings tab, and deletion
flow have moved to `account-shell.js`; `app.js` keeps only routing and the thin
`renderAccount`/`renderFavoritesTab`/`renderMarksTab`/`renderFriendsTab`
adapters plus the frozen-core wiring. Genres, collection routing helpers,
fetching, rendering, collection cards, fixed 25-card client-side pagination,
error states, and abort/stale guards have moved to `genre-collections.js`;
`app.js` keeps global hash parsing,
collection route dispatch through the feature, the thin historical adapters, and
the frozen-core wiring. Catalog search-form construction, the filter panel,
numeric inputs, chips and base filter reset have moved to
`catalog-controls.js`; `app.js` keeps the thin form adapters. Catalog page
composition, page-size controls and the grid/list view toggle have moved to
`catalog-page.js`; `app.js` keeps route ownership, the thin `renderCatalog`
adapter, and the shared `createSkeletons` helper. Search filter validation, API
parameter/request construction, the page cache, page fetching, result rendering
and pagination have moved to `catalog-search.js`; `app.js` keeps the thin
`searchMovies`/`validateSearchFilters`/`renderSearchResults` adapters and the
route-exit cancellation in `navigate`. Inline previews, movie cards, poster
rendering and isolated preview-panel theming live in `catalog-cards.js`; `app.js`
keeps thin adapters and the shared theme primitives. Modal
open/close/focus/inert/backdrop mechanics, confirmation composition and private
modal state live in `modal-ui.js`; `app.js` keeps the thin adapters, the toast
region/functions, the route/auth entry points (`openAuthModal`,
`openPublicProfile`) and the global Escape handler.

| Area | Lines | What it does |
| --- | --- | --- |
| Config validation & constants | 6–84 | `validateConfig` (15), `normalizeFilterOptions` (64), `CONFIG` (84) |
| DOM refs & `state` | 86–150 | `$` (86), `main` (89), `modalRoot` (90), `toastRegion` (91), global mutable state (93) |
| User cache | 150–187 | `cachedUser` (150), `storeUserCache` (168), `isSignedIn` (183) (display name only; session is an HttpOnly cookie) |
| Event bus + module registry | 191–215 | `listeners` (193), `ext` (194), `on` (196), `emit` (206) |
| Utility helpers | 217–290 | `mediaUrl` (217), `clampInt` (221), `isPositiveID` (231), `cleanText` (240), `cleanSearchInput` (267), `utf8Length` (273), `validHttpUrl` (279) |
| DOM builders | 292–483 | `node` (292), `button` (389), `clear` (409), `setMain` (421), `showToast` (445) |
| API client | 474–641 | `ApiError` (474), `api` (485: timeout, abort linking, CSRF header, JSON, credentials) |
| Session lifecycle | 643–733 | `readApiError` (641), `setSession` (652), `signOut` (670), `restoreSession` (694), `requireAuth` (720) |
| Header & shared theme primitives | 289–410, 855–913 | shared movie-theme primitives `buildMovieTheme`/`createMovieTheme`/`applyMovieTheme`/`clearMovieTheme` (289–410), `renderHeader` (855) for auth/settings/nav state only; the header has no theme switch |
| Routing | 822–953 | `ID_ROUTES` (822), `STATIC_ROUTES` (828), `currentRoute` (835: delegates collection routes to `ext.genreCollections.matchRoute`), `ROUTE_TITLES` (860), `titleForRoute` (869: delegates collection titles), `navigate` (877: dispatches collection routes through the adapters and calls the `renderCatalog` adapter) |
| SVG/logo helpers | 953–997 | `SVG_NS` (953), `svgNode` (955), `lineIcon` (967), `createLogo` (978), `reducedMotion` (982), `focusCatalogHeading` (986) |
| Catalog-controls adapters | 999–1013 | Thin delegates to `ext.catalogControls`: `createCatalogSearch` (1001), `createFilters` (1005), `resetFilters` (1009); implementation lives in `catalog-controls.js` |
| Genre collection adapters | 1015–1058 | Thin delegates to `ext.genreCollections`: `genreSlug` (1018), `collectionHash` (1022), `cancelCollectionRequest` (1026), `renderCollections` (1030), `buildCollectionParams` (1034), `fetchCollection` (1038), `normalizeCollectionMovies` (1042), `renderCollectionResults` (1046), `renderCollectionError` (1050), `renderCollection` (1054); implementation lives in `genre-collections.js` |
| Catalog page adapter + shared skeletons | 1060–1081 | Thin `renderCatalog` (1061) delegates to `ext.catalogPage.render(false, filtersOpen)`; `createSkeletons` (1065–1081) stays shared in `app.js` for the catalog page, account tabs and genre collections |
| Inline catalog preview adapters | 1086–1104 | Thin delegates to `ext.catalogCards`: close (1086), current-card check (1090), position (1094), open (1098) and description (1102) |
| Poster URL helper | 1106–1118 | `posterUrls` (1106) stays in `app.js` and is injected into catalog features |
| Catalog search adapters | 1121–1131 | Thin delegates to `ext.catalogSearch`: `searchMovies` (1121), `validateSearchFilters` (1125), `renderSearchResults` (1129) |
| Shared display helpers | 1133–1192 | Thin `posterElement` (1133)/`createMovieCard` (1147) delegates, then `readableType` (1154), `formatNumber` (1174), `pluralFilms` (1190); `pluralRules`/`FILM_FORMS` are internal |
| Health check | 1194–1207 | `checkHealth` (1194) |
| Movie route adapter | 1343–1390 | Thin `renderMovie(id)` (1343–1345) delegates to `ext.moviePage.render(id)`; thin `createDetailHero` (1347), `createPeople` (1351), `createMarkSection` (1355) delegate to `ext.movieDetail`; `refreshSocialState`/`toggleFavorite`/`isValidMark`/`setMark` (1361–1386) delegate to `ext.socialState`; `validateComment` (1383–1385) delegates to `ext.comments.validate`; `createPlayerSection` (1388–1390) delegates to `ext.player.render`. Page loading/composition and the shared route theme lifecycle are in `movie-page.js`. |
| Modal adapters | 1260–1282 | Thin delegates to `ext.modalUI`: `createModalHeader` (1264), `openModal` (1268), `closeModal` (1272), `openConfirmModal` (1276), `isOpen` (1280); all modal mechanics, focus/inert state and confirmation composition live in `modal-ui.js` |
| Auth adapter | 1284–1286 | `openAuthModal(mode)` delegates to `ext.auth.open(mode)` only |
| Public profile bridge | 1288–1322 | `openPublicProfile` (1288), `addFriend` (1293) |
| Account shell adapter | 1324–1328 | `renderAccount` (1326) delegates to `ext.accountShell.render()` |
| Account-tab adapters | 1330–1342 | `renderFavoritesTab` (1332), `renderMarksTab` (1336), `renderFriendsTab` (1340) delegate to `ext.accountTabs` |
| Shared movie lookup | 1344–1365 | `fetchMovies` (1344), `fetchMovieEntries` (1348) |
| Boot | 1367–1477 | `loadInitialPage` (1367), `boot` (1392), global Escape handler (1457–1470) |
| Feature registration / frozen core | 1479–1520 | `initFeatures` (1479) assembles the frozen `core` (1480–1507), iterates `TREVIEWER_FEATURES` (1509–1519), and registers `ext[name]` |
| Test exports | 1522–1610 | guarded startup (1522–1537), `module.exports` (1539–1608), IIFE close (1610); app adapters, including modal adapters (1592–1596), remain exported for tests |

**Important behaviors in `app.js`:**
- `api()` (`app.js:485`) always sends `X-Requested-With: treviewer`, `credentials: "same-origin"`, `redirect: "error"`, applies a timeout, and unwraps `payload.data`. `auth:false` skips global 401 logout behavior.
- Catalog searches use `AbortController` inside `catalog-search.js`. Starting another search cancels the previous request; leaving the catalog cancels the active request and clears the debounce in `navigate` (`app.js:888–897`).
- `renderSearchResults` (`catalog-search.js:343`) creates cards through the injected `createMovieCard` adapter. `catalog-cards.js` owns accessible card markup and lazy poster fallback; it tries the full poster after preview failure and removes cards with no loadable poster. The expanded preview reuses its existing detail request, takes the palette from that response and the validated poster from its own mini-card, and applies both atomically only to the active preview panel.
- Catalog pagination follows the server's total and page boundaries. The displayed page can contain fewer cards after filtering, including zero.
- `setMain()` replaces `#main-content` synchronously to avoid view-transition races.
- `renderAccount` (`app.js:1324–1328`) is only a route adapter to `ext.accountShell.render()`; the shell, profile settings forms, and deletion modal live in `account-shell.js`.
- `renderCatalog` (`app.js:1061–1063`) is only a route adapter to `ext.catalogPage.render(false, filtersOpen)`; catalog composition, page-size and grid/list controls live in `catalog-page.js`. `createSkeletons` (`app.js:1065–1081`) remains shared in `app.js` and is injected into the page feature.
- `searchMovies`/`validateSearchFilters`/`renderSearchResults` (`app.js:1121–1131`) are thin adapters to `ext.catalogSearch`; filter validation, parameter building, page cache, request/abort handling, results and pagination live in `catalog-search.js`. The results feature receives card and preview methods through frozen-core adapters to `catalog-cards.js`, with no direct feature-to-feature dependency.
- Collection routes are recognized and rendered by `genre-collections.js`; `app.js` still owns hash parsing, `navigate` dispatch and `document.title`. Late collection responses are guarded inside the feature by a request id plus the current hash/genre check, and leaving a collection route aborts its request.
- The Friends tab and mobile profile use the `renderFriendsTab` adapter to `ext.accountTabs.renderFriends` with the API's avatar URL, the recipient's messaging permissions, and the same remove action; the mobile profile passes `{ showHeading: false }`. `boot()` updates the Back to top control when the page height changes, excluding the footer's own height.
- All user text is rendered with `textContent` / `node({text})`; **never introduce `innerHTML`** (XSS policy).
- Player URLs are validated by `player.js` against `CONFIG.trustedPlayerOrigins` and embedded in a sandboxed `iframe` (`createPlayerFrame`). `movie-page.js` places `ext.player.render(movie)` directly under the detail hero (`movie-page.js:185–187`) and owns watch-route focus/scroll (`movie-page.js:217–222`).
- `openAuthModal` is only a 3-line adapter (`app.js:1284–1286`). Current call sites remain in `requireAuth` (`730`), the header auth button (`755`), the comments guest prompt in `comments.js`, and the mobile profile guard (`1422`). The adapter delegates to `ext.auth.open(mode)`; no form construction, validation, switching, or submit logic remains in `app.js`.
- Modal work is split cleanly: `createModalHeader`/`openModal`/`closeModal`/`openConfirmModal`/`isOpen` (`app.js:1260–1282`) are thin adapters to `ext.modalUI`. First-open trigger capture, background inerting (excluding `#modal-root` and `#toast-region`), wide/role/ARIA composition, initial focus, backdrop click, idempotent close, focus restoration only for a connected trigger, and confirm disable/close/error/retry behavior live in `modal-ui.js`. The global keydown handler stays in `app.js` (`1457–1470`) and calls `isOpen()` then `closeModal()` only for Escape; the preview Escape branch remains separate. `openPublicProfile` (`1288`) and `addFriend` (`1293`) keep the route/modal caller behavior and the toast region/functions stay in `app.js`.
- `renderMovie` (`app.js:1343–1345`) is only a thin async adapter to `ext.moviePage.render(id)`; route parsing and `navigate` dispatch stay in `app.js`, and `navigate` calls `ext.moviePage.reset()` synchronously before dispatch (`app.js:1008`). The movie-page feature owns the movie/comment API orchestration: `GET /api/v1/movies/:id` plus the initial `GET /api/v1/movies/:id/comments?page=1&limit=50` with `auth:false`; a comments failure resolves to `[]`, so the movie still renders with the empty-comments state. It composes the back link, hero, player, people, profile review/tag (or the fallback mark section when no profile feature is present), and comments (`movie-page.js:155–193`); `reset()` clears the shared `body[data-movie-theme]` marker and known variables, and `applyRouteTheme` writes the validated four-color palette plus validated poster to that shared root only while the render is current (`movie-page.js:44–92, 151–197`). It then re-checks the current render before watch focus and signed-in social refresh (`movie-page.js:195–207`). `validateComment` (`app.js:1383–1385`) is only a test/API adapter to `ext.comments.validate`; `createPlayerSection` (`app.js:1388–1390`) is likewise only a compatibility adapter to `ext.player.render`; `createDetailHero`/`createPeople`/`createMarkSection` (`app.js:1347–1357`) are thin adapters to `ext.movieDetail`.
- Social state is split cleanly: `refreshSocialState`/`toggleFavorite`/`isValidMark`/`setMark` (`app.js:1229–1249`) are adapters to `ext.socialState`; the favorite/mark endpoint calls, response filtering, `state.favorites`/`state.marks` writes, picker/note refresh, auth checks, toasts and API-error formatting live in `social-state.js`. `isFavorite`/`getMark` remain app closures over the shared `state`, and session lifecycle/routing stay in `app.js`.

### `auth.js` (352 lines) — login / registration modal
Feature module (`name: "auth"`), registered via `TREVIEWER_FEATURES` and loaded
after `messenger.js`, before `app.js`. It owns the whole auth modal: form
construction, client validation, mode switching, submit handling, API calls and
post-login side effects. `app.js` keeps only the adapter and the frozen core.

**Public contract:** `ext.auth.open(mode)` where `mode` is `"login"` (any value
other than `"register"` behaves as login) or `"register"`. The method renders the
modal into the existing `#modal-root` and returns nothing.

**Injected dependencies (exact `core` destructuring):**
`node`, `button`, `createModalHeader`, `openModal`, `closeModal`, `api`,
`cleanText`, `utf8Length: coreUtf8Length`, `showToast`, `readApiError`, `setSession`, `emit`,
`state`, `refreshSocialState`, `currentRoute`, `navigate`.
They are supplied by the frozen `core` object assembled in `initFeatures`
(`app.js:1479–1520`); `setSession` and `refreshSocialState` are the auth-specific
additions on the core export line `app.js:1491`. Auth does not reach into `app.js`
closures or create mutable globals, and no broader application internals are exposed.

| Area | Lines | Key functions / behavior |
| --- | --- | --- |
| Feature setup / injected helpers | 8–36 | `feature(core)` destructures the exact helpers above; a local `utf8Length` fallback keeps validation working if an older host omits the export |
| `open(mode)` / form construction | 38–168 | `createModalHeader`, `addField`, display name (register only), username, password, submit button |
| Validation + submit | 170–302 | username `/^[a-z0-9_]{3,32}$/`, password 8 chars and ≤ 72 UTF-8 bytes, required display name; `POST /api/v1/auth/register` then re-open login; `POST /api/v1/auth/login` → `setSession`, `emit("login", { user, password })`, `closeModal`, success toast, `refreshSocialState`, route refresh for `movie/profile/favorites/friends/user`; errors show `readApiError` and re-enable submit in `finally` |
| Mode switch / close | 304–343 | `.auth-switch button` calls `open("register" \| "login")`; rendering ends with the shared `openModal(content)` |
| Feature export | 345–351 | returns `{ name: "auth", open }`, pushes into `TREVIEWER_FEATURES` |

**Integration point:** `app.js:1284` `openAuthModal(mode)` calls `ext.auth.open(mode)`.
Auth receives `createModalHeader`/`openModal`/`closeModal` from the app adapters,
which delegate to `ext.modalUI`; it never constructs modal mechanics itself.
The test harness must load `auth.js` before `app.js` so the feature is registered
before `initFeatures()` runs; otherwise `.auth-switch button` will not exist.

### `comments.js` (544 lines) — movie comments
Feature module (`name: "comments"`), registered via `TREVIEWER_FEATURES` and
loaded after `auth.js`, before `app.js`. It owns the whole comments section:
tree construction, root/reply rendering, reply/create/edit/delete forms,
validation, counter/control-character handling, prepend/reload helpers and the
guest sign-in prompt. `app.js` keeps only the initial fetch, the `validateComment`
test adapter and the frozen-core wiring.

**Public contract:** `ext.comments.render(movieID, comments)` returns a fresh
`<section id="comments-section">` populated from the supplied comment list;
`ext.comments.validate(text)` returns `true` for 1–300 Unicode characters and
otherwise shows the existing Russian error toast and returns `false`. The module
also registers `name: "comments"`.

**Injected dependencies (exact `core` destructuring):**
`node`, `button`, `clear`, `$`, `api`, `state`, `isSignedIn`, `cleanText`,
`isPositiveID`, `showToast`, `readApiError`, `openConfirmModal`, `openAuthModal`.
They come from the frozen `core` assembled in `initFeatures`
(`app.js:1479–1520`). The guest prompt calls the injected `openAuthModal("login")`,
so it reaches the real auth modal through the app adapter rather than importing
`auth.js` directly; deletion calls the injected `openConfirmModal`, which reaches
`ext.modalUI`. The module reaches no `app.js` closure and creates no mutable
globals.

| Area | Lines | Key functions / behavior |
| --- | --- | --- |
| Feature setup / constants | 8–26 | `MAX_COMMENT_LENGTH = 300`, `VISIBLE_REPLIES = 2`, exact core destructuring |
| `render(movieID, comments)` | 28–92 | section header + Russian plural count, signed-in form or guest prompt, empty state, root threads via `buildCommentTree` |
| Comment node | 94–149 | author link, owner-only edit/delete actions, clamped `cleanText` body, reply button for signed-in users |
| Tree / thread / reveal | 152–209 | `buildCommentTree` (one-level replies, replies sorted by id), `createCommentThread`, at most two visible replies, `Показать ещё ответы: N` control |
| Reply form | 211–294 | `POST /api/v1/movies/:id/comments` with `{ text, parent_id }`, replaces the form with the created reply, error toast |
| Root form | 296–377 | counter, control-character stripping, `POST .../comments` with `{ text }`, prepend + reset + success toast, submit disabled in flight |
| Validation | 379–390 | 1–300 Unicode characters; reuses the existing Russian error message |
| Reload / prepend | 392–445 | `reloadComments` refetches page 1 limit 50; `prependComment` updates list and count |
| Edit | 447–508 | `PATCH /api/v1/comments/:id` with `{ text }`, replaces node, `Комментарий изменён.` |
| Delete | 510–534 | `openConfirmModal`, `DELETE /api/v1/comments/:id` without body, removes the displayed root thread, `Комментарий удалён.` |
| Feature export | 536–543 | returns `{ name: "comments", render, validate }`, pushes into `TREVIEWER_FEATURES` |

**Load order:** `index.html` places `comments.js` after `auth.js` and before
`app.js` (all deferred); `tests/setup.js` requires the same sequence before
requiring `app.js`, so `movie-page.js` can use the comments render callback and
the guest prompt can reach the real auth feature.

**Integration point:** `movie-page.js:201–209` calls the injected comments render
callback from the initial fetch; `app.js:1251–1253` delegates `validateComment`
to this module.

### `player.js` (129 lines) — movie player section
Feature module (`name: "player"`), registered via `TREVIEWER_FEATURES` and loaded
after `comments.js`, before `app.js`. It owns player URL fetching, trusted-origin
validation, error/loading rendering, and the sandboxed iframe. `movie-page.js`
keeps placement and watch-route focus; `app.js` keeps only the compatibility
adapter and frozen-core wiring.

**Public contract:** `ext.player.render(movie)` accepts the movie object (uses
`movie.id` and `movie.name`) and returns a fresh
`<section class="section player-section">` containing the `Смотреть онлайн`
heading and a `.player-shell.loading` mount. Loading starts immediately, without
a click, and the function returns before the asynchronous request completes.

**Injected dependencies (exact `core` destructuring):**
`api`, `validHttpUrl`, `CONFIG`, `isPositiveID`, `cleanText`, `node`,
`readApiError`.
They come from the frozen `core` assembled in `initFeatures`
(`app.js:1479–1520`). The module receives every app dependency explicitly, reaches
no `app.js` closure, and creates no mutable globals.

| Area | Lines | Key functions / behavior |
| --- | --- | --- |
| Constants / local error | 8–11 | `PLAYER_LOAD_ERROR = "Не удалось загрузить плеер."`; `PlayerError` carries ready security/ID messages into `readApiError` |
| Feature setup / public `render` | 13–56 | exact core destructuring; clamps the cleaned title; builds the section/header/loading shell and calls `loadPlayer(shell, id, title)` |
| `fetchPlayerUrl(id)` | 58–77 | exactly `GET /api/v1/movies/:id/player` with `auth: false`; `validHttpUrl(data.player_url)` plus exact `CONFIG.trustedPlayerOrigins.includes(url.origin)`; malformed, non-HTTP(S), and untrusted URLs throw the Russian security error `Плеер вернул адрес с недоверенного источника.` |
| `createPlayerFrame(url, title)` | 79–91 | iframe attributes: `src`, `title: "Плеер: <cleaned title>"`, `allow="autoplay; fullscreen; picture-in-picture"`, `allowfullscreen`, `loading="lazy"`, sandbox `allow-scripts allow-same-origin allow-forms allow-presentation`, `referrerpolicy="no-referrer"`; no `scrolling` attribute |
| `loadPlayer(shell, id, title)` | 93–120 | rejects non-positive IDs before any request (`Некорректный идентификатор фильма.`); success removes `loading` and swaps in the iframe; failure adds `failed`, removes `loading`, and renders `readApiError(error, …)` with `Не удалось загрузить плеер.` as the unexpected-error fallback |
| Feature export | 122–128 | returns `{ name: "player", render }` and pushes into `TREVIEWER_FEATURES` |

**Integration / load order:** `movie-page.js` calls the injected player render
callback between the detail hero and the people block (`movie-page.js:185–187`),
so the section appears directly under the movie card and starts loading
automatically. The watch route (`#/movie/<id>/watch`) still focuses and scrolls
to `.player-section h2` in `movie-page.js` (`217–222`). `app.js:1256–1258` keeps
`createPlayerSection(movie)` as a thin compatibility adapter for existing tests;
there is no duplicate player implementation in `app.js` or `movie-page.js`.
`index.html` loads `player.js` exactly once after `comments.js` and before
`app.js` (deferred); `tests/setup.js` requires the same order before `app.js`.

**Security / packaging:** the trusted-origin allowlist and the CSP `frame-src
https://kinodivbox.github.io` relationship are unchanged; the section renders all
text with `node({ text })`/`textContent` and introduces no `innerHTML`.
`player.test.js` covers registration/adapter delegation, automatic movie-page
placement, exact API path and `auth: false` (a 401 does not end the session),
trusted/malformed/non-HTTP(S)/untrusted origins, every security-relevant iframe
attribute, loading/failure classes, invalid IDs, the Russian fallback, and static
packaging. `package.json` lint/coverage, the Docker static `COPY` list, and the
release static archive all include `player.js` exactly once.

### `account-tabs.js` (228 lines) — favorites, marks, and friends lists
Feature module (`name: "accountTabs"`), registered via `TREVIEWER_FEATURES` and
loaded after `player.js`, before `account-shell.js` and `app.js`. It owns the
favorites list, the fallback marks list, and the friends list (including friend
removal and messaging eligibility). `app.js` keeps only its thin adapters; the
account shell and tab dispatch live in `account-shell.js`.

**Public contract:** `ext.accountTabs.renderFavorites(target)` and
`ext.accountTabs.renderMarks(target)` populate the supplied account-content
element; `ext.accountTabs.renderFriends(target, options)` accepts
`{ showHeading = true }` so the mobile profile can embed the same list without a
second heading. All three return promises that resolve after the list settles.

**Injected dependencies (exact `core` destructuring):**
`state`, `api`, `node`, `button`, `showToast`, `readApiError`, `isPositiveID`,
`cleanText`, `lineIcon`, `fetchMovies`, `fetchMovieEntries`, `createMovieCard`,
`createSkeletons`, `emit`, `ext`.
They come from the frozen `core` assembled in `initFeatures`
(`app.js:1479–1520`). `fetchMovies`/`fetchMovieEntries` remain in `app.js` as
shared helpers; friends use `ext.profile.avatarElement` through the injected
`ext`. The module reaches no `app.js` closure and creates no mutable globals.

| Area | Lines | Key functions / behavior |
| --- | --- | --- |
| Feature setup | 8–25 | exact core destructuring |
| Favorites | 27–52 | `GET /api/v1/me/favorites?page=1&limit=50`, filters positive IDs into `state.favorites`, fetches details through `fetchMovies`, merges by returned movie ID (so aliases collapse but distinct films with the same title remain), then renders cards or the Russian empty state; errors use `readApiError` |
| Fallback marks | 54–103 | `GET /api/v1/me/marks?page=1&limit=50`, stores `state.marks`, pairs saved IDs with details via `fetchMovieEntries`, groups by canonical movie ID while retaining every saved ID, shows the canonical title and `mark/10`, falls back to `Фильм #<id>` when detail lookup fails, and renders the empty/error states |
| Remove marks | 105–131 | `DELETE /api/v1/me/marks/:id` for every saved ID in a grouped row; 404 counts as already removed, other failures keep the retryable row/error toast; removes from `state.marks`, toasts success/error, and rerenders only while the same account is active and the target is connected |
| Friends | 133–195 | `GET /api/v1/me/friends?page=1&limit=50`, optional heading, safe `#/user/<id>` links, fallback `Пользователь #<id>`/avatar, message button, and remove via `DELETE /api/v1/me/friends/:id` with success/error toasts and disabled controls |
| Friend messaging | 197–217 | `GET /api/v1/users/:id`; guards `can_message`/`has_keys`, emits `compose` with `{ user }` on success, keeps the control disabled in flight, and ignores results after an account switch or disconnect |
| Feature export | 219–228 | returns `{ name: "accountTabs", renderFavorites, renderMarks, renderFriends }` and pushes into `TREVIEWER_FEATURES` |

**Integration / load order:** `ext.accountShell.renderTab()` dispatches the
account tabs: favorites calls the `renderFavoritesTab` adapter; marks prefers
`ext.profile.renderMyReviews(target)` when the profile feature is available and
uses the `renderMarksTab` adapter only as the fallback; friends calls the
`renderFriendsTab` adapter. The adapters (`app.js:1330–1342`) are
compatibility-only delegates to `ext.accountTabs`. `profile.js` embeds the
friends list on the mobile profile through
`core.renderFriendsTab(list, { showHeading: false })` (`profile.js:247`), so it
continues to use the app adapter. `index.html` loads `account-tabs.js` exactly
once after `player.js`, before `account-shell.js` and `app.js` (deferred);
`tests/setup.js` requires the same order before `app.js`.

**Safety / packaging:** all text is rendered with `node({ text })`/`textContent`
and introduces no `innerHTML`; list fetches guard `isConnected`/parent and the
current user ID, and removal/messaging rerender only for the same account.
`account.test.js` covers registration/adapter compatibility, favorites
request/state/alias/empty/error/stale behavior, marks grouping/deletion/404/
retry/guards, friends heading/fallback/link/remove/message behavior, and static
packaging. `package.json` lint/coverage, the Docker static `COPY` list, and the
release static archive all include `account-tabs.js` exactly once.

### `account-shell.js` (715 lines) — account page shell, settings, deletion
Feature module (`name: "accountShell"`), registered via `TREVIEWER_FEATURES` and
loaded after `account-tabs.js`, before `app.js`. It owns the account page shell,
tab dispatch, profile settings tab (display name and password forms plus the
optional `ext.profile.createSettingsPanel()`), and the account deletion
confirmation flow. It does **not** own the favorites/marks/friends lists
(`account-tabs.js`), reviews/tags or profile settings internals (`profile.js`),
or login/session behavior (`auth.js`).

**Public contract:** `ext.accountShell.render()` renders the signed-out prompt or
the full account page and returns a promise that settles after the `/api/v1/me`
refresh and the selected tab render. `ext.accountShell.renderTab()` clears
`#account-content` and dispatches the current `state.accountTab`. The profile-tab
builder and deletion modal (`createProfileTab`, `openDeleteAccountModal`) are
module-internal. `app.js` retains only the `renderAccount` route adapter.

**Injected dependencies (exact `core` destructuring):**
`state`, `api`, `node`, `button`, `clear`, `$`, `setMain`, `showToast`,
`readApiError`, `openModal`, `closeModal`, `createModalHeader`, `requireAuth`,
`cleanText`, `utf8Length`, `storeUserCache`, `renderHeader`, `signOut`, `emit`,
`ext`, `renderFavoritesTab`, `renderMarksTab`, `renderFriendsTab`.
They come from the frozen `core` assembled in `initFeatures`
(`app.js:1479–1520`). `openModal`/`closeModal`/`createModalHeader` are app
adapters to `ext.modalUI`, so the deletion dialog reuses the shared modal
mechanics. The module reaches no `app.js` closure and creates no mutable globals.

| Area | Lines | Key functions / behavior |
| --- | --- | --- |
| Feature setup | 8–33 | exact core destructuring |
| `render()` | 35–212 | `requireAuth()` failure renders the Russian sign-in prompt without any account API call; otherwise renders the account heading, sign-out control, the four tabs with `state.accountTab` selected state, and the `#account-content` loading skeleton, then calls `setMain` |
| Me refresh / guards | 174–211 | exactly `GET /api/v1/me`; after the response, guards `page.isConnected` and the captured `state.user.id` against an account switch/removed page, applies a `cleanText`-clamped display name, updates `state.user`, `storeUserCache`, `renderHeader`, then awaits the tab; any failure renders `readApiError` in the content area |
| `renderTab()` dispatch | 214–254 | clears the content target; profile calls `createProfileTab()`; favorites calls the `renderFavoritesTab` adapter; marks prefers `ext.profile.renderMyReviews(target)` and uses the `renderMarksTab` adapter only as fallback; friends calls the `renderFriendsTab` adapter |
| Profile display name | 256–383 | `form` submit validates a 1–50-character `cleanText` value, disables the save button, sends exactly `PATCH /api/v1/me` with `{ display_name }`, updates state/cache/header, shows the existing success/error toasts, and always re-enables the button |
| Profile password | 385–548 | requires at least 8 characters and at most 72 UTF-8 bytes, sends exactly `PUT /api/v1/me/password` with `{ old_password, new_password }`, emits `password-changed` with both values for messenger key rewrapping, clears the fields on success, keeps the existing failure toast, and always restores the button |
| Settings / danger zone | 550–586 | optional `ext.profile?.createSettingsPanel()` precedes the display-name, password, and danger panels; the danger panel keeps the Russian warning and opens the deletion modal |
| `openDeleteAccountModal()` | 588–705 | modal header/text, required current-password field, disabled remove button while submitting, exactly `POST /api/v1/me/delete` with `{ password }`; success closes the modal, calls `signOut(false)`, shows the success toast, and redirects to `#/`; failures show `readApiError` and restore the control |
| Feature export | 707–712 | returns `{ name: "accountShell", render, renderTab }` and pushes into `TREVIEWER_FEATURES` |

**Integration / load order:** routes `#/profile`, `#/favorites`, and `#/friends`
set `state.accountTab` and call `renderAccount` (`app.js:920–928`), which
delegates to `ext.accountShell.render()` (`app.js:1324–1328`). `index.html` loads
`account-shell.js` exactly once after `account-tabs.js` and before `app.js`
(deferred); `tests/setup.js` requires the same order before `app.js`, so
`initFeatures()` registers `ext.accountShell` before any route runs.

**Safety / packaging:** all user-facing text is rendered with
`node({ text })`/`textContent`; no `innerHTML`. The async me-refresh guards stale
pages and account switches, and the deletion/password/display-name controls
recover in `finally`. `account.test.js` covers the signed-out and authenticated
account routes, me refresh/cache/header/stale guards, tab dispatch and profile
review precedence, display-name validation/update/failure, password
validation/payload/event/clearing/error, deletion modal open/cancel/request/
success/failure, and static packaging. `package.json` lint/coverage, the Docker
static `COPY` list, the release static archive, `index.html`, and `tests/setup.js`
all include `account-shell.js` exactly once after `account-tabs.js` and before
`app.js`.

### `genre-collections.js` (1,192 lines) — genre collections routes, fetching, rendering and pages
Feature module (`name: "genreCollections"`), registered via `TREVIEWER_FEATURES`
and loaded after `account-shell.js`, before `app.js`. It owns genre constants,
collection route recognition and titles, the collections index, the genre detail
page, the exact collection fetch, response normalization, movie cards, fixed
25-card client-side pages with previous/next controls, loading/empty/error
states, and abort/stale-route guards. `app.js` still owns global hash parsing,
route dispatch, document titles, header, and the thin modal adapters.

**Public contract:** the module returns `{ name: "genreCollections", ... }` with
`matchRoute(hash)` and `titleForRoute(route)` for app routing;
`renderCollections()`/`renderIndex()` and
`renderCollection(genre)`/`renderDetail(genre)` for the two pages;
`fetchCollection(genre, signal)`, `normalizeCollectionMovies(result)`,
`renderCollectionResults(result, context)`, `renderCollectionError(error, genre)`,
`cancelCollectionRequest()`/`cancelRequest()`, `genreSlug(genre, index)`,
`collectionHash(genre)`, `buildCollectionParams(genre)`, plus the frozen genre
lists/caps/sizes (`genres`/`COLLECTION_GENRES`, `limit`/`COLLECTION_LIMIT`,
`pageSize`/`PAGE_SIZE`/`COLLECTION_PAGE_SIZE`, `minYear`/`COLLECTION_MIN_YEAR`).
`renderCollectionResults` accepts an optional context (`grid`, `pagination`,
`genre`, `requestId`); `collectionPageCount`, `collectionPageMovies`,
`renderCollectionCards`, `renderCollectionPagination`,
`clearCollectionPagination` and `goToCollectionPage` are module-internal.
`matchRoute` returns `null` for non-collection hashes so `app.js` can continue
parsing.

**Injected dependencies (exact `core` destructuring):**
`CONFIG`, `state`, `api`, `node`, `button`, `clear`, `$`, `setMain`, `cleanText`,
`isPositiveID`, `readApiError`, `createMovieCard`, `createSkeletons`,
`formatNumber`, `pluralFilms`, `posterUrls`, `reducedMotion`,
`closeCatalogPreview`.
They come from the frozen `core` assembled in `initFeatures`
(`app.js:1479–1520`). The module reaches no `app.js` closure and creates no
mutable globals; its abort controller and request id are module-local.

| Area | Lines | Key functions / behavior |
| --- | --- | --- |
| Constants / route patterns | 8–53 | `MAX_GENRE_LENGTH = 48`, `COLLECTION_LIMIT = 100`, `COLLECTION_PAGE_SIZE = 25`, `COLLECTION_MIN_YEAR = 1990`, `GENRE_TILE_EXIT_MS = 380`, 26 fallback genres, `GENRE_SLUGS`, the `#/collections/<genre>` and `#/collection/<genre>` patterns |
| Feature setup / module state | 55–177 | exact core destructuring; genres come from `CONFIG.filterOptions.genres` with the fallback list; request/view state; shared `matchMedia` change listener cancels tile and ambient WAAPI when reduced motion is enabled and prunes disconnected handlers |
| Route recognition / titles | 179–259 | `genreSlug` (179), `collectionHash` (183: `encodeURIComponent`), safe decode/normalization, `matchRoute` (213), `titleForRoute` (245) |
| Abort / stale guards | 260–293 | `cancelCollectionRequest` (260) drops `collectionView`, increments request id and aborts; `isCollectionView` (270) requires the same request, current route and `#movie-grid`; `setCollectionStatus` (281) updates visible counts |
| Genre tiles / ambient | 295–642 | `decorateGenreTile` (295) adds wrapping title, idempotent pointer/focus motion, captures the rendered transform before canceling WAAPI and defers the CSS rest transition one frame; re-entry cancels deferred rest. Live reduced-motion changes cancel active tile/ambient animations. `createCollectionAmbient` (590) adds the animated background |
| Collections index | 643–733 | `renderCollections` (643): cancels stale collection/search work, clears preview/debounce, renders `#collections-grid` with `.genre-card-title` labels, updates the hash on click and calls `setMain` |
| Params / fetch / normalize | 734–782 | `buildCollectionParams` (734), `fetchCollection` (742) calls the unchanged `GET /api/v1/movies/collections?...` with `auth:false` and signal; `normalizeCollectionMovies` (751) accepts `docs`/`movies`/`items`/bare arrays, drops invalid/duplicate ids and caps at 100 while preserving order |
| Page helpers | 783–907 | `collectionPageCount` (783), `collectionPageMovies` (790), `renderCollectionCards` (796), `clearCollectionPagination` (808), `renderCollectionPagination` (818), `goToCollectionPage` (878: clamps, re-renders without fetching and closes preview) |
| Results / error | 908–988 | `renderCollectionResults` (908) builds page-one `collectionView` or the Russian empty state, renders up to 25 cards plus pager and updates count; `renderCollectionError` (963) renders API error/retry and clears pager |
| Load / detail render | 989–1161 | `loadCollection` (989) awaits fetch and ignores aborted/stale results; `renderCollection` (1027) validates the genre, cancels prior work, builds the loading shell and starts the request |
| Feature export | 1162–1192 | returns the public contract above and pushes into `TREVIEWER_FEATURES` |

**Routes / behavior:** `#/collections` renders the local genre index without any
API call. `#/collections/<genre>`, `#/collection/<genre>`,
`#/collections?genre=<genre>` and the trailing-slash forms render the detail.
Encoded names are decoded safely (malformed `%` sequences stay literal and become
an unknown genre instead of throwing), known slugs such as `drama` and `sci-fi`
map back to their Russian genre names, and the hash is never rewritten. An empty
`?genre=` or an unrelated query is not a collection route, so `app.js` falls back
to the catalog. Known titles are `Подборки — treviewer` and
`Подборка «<genre>» — treviewer`; unknown genres still get the route and title
but no collection request. Genre tiles and the back link use hashes without a
full reload. Cards keep the existing movie-card interaction/navigation and link
to `#/movie/<id>`.

**Labels / tile motion:** every tile renders its genre inside
`.genre-card-title`, which is a block with `min-width: 0`, `max-width: 100%`,
`overflow-wrap: anywhere`, `word-break: normal` and `text-wrap: balance`, so long
or unbroken labels wrap and stay fully visible instead of overflowing
horizontally; there is no per-genre title rule. `decorateGenreTile` keeps the
existing entrance effect and tracks pointer and focus independently
(`pointerInside`/`focusInside`): paired mouse/pointer enter/leave events are
idempotent and only the last source leaving returns the tile to rest. If WAAPI
is mid-flight, the current rendered transform is committed/captured before
cancelling the animation, then cleared on the next animation frame so the CSS
`.38s` transition eases from the captured position to rest. Re-entry cancels
that deferred reset without replaying the entrance. A shared `matchMedia`
change listener cancels active tile and ambient WAAPI animations and clears
motion state when `prefers-reduced-motion` becomes `reduce`; CSS also disables
transitions/animations. Keyboard focus still activates and releases the tile.
Stubbed tests cover transform handoff and live preference changes, but jsdom
cannot verify rendered motion continuity. No hover/focus path sends a request.

**API / cache / pagination semantics:** the only collection endpoint remains
exactly `GET /api/v1/movies/collections?genre=<encoded genre>` with `auth:false`;
the server applies the 1990 year/rating filters and 100-title cap. The module
sends no page/limit/sort/pagination parameters and keeps provider order, capping
at 100 unique positive ids. Client-side pagination is a UI concern over that
bounded, ordered response: `renderCollectionResults` slices it into fixed
25-card pages (`collectionPageMovies`), shows the first page, and renders a
previous/status/next pager; the final page holds only the remaining 1–25 cards and
there is no user-selectable page size. The pager shows `N / M` with
`Страница N из M`, disables `← Назад` on the first page and `Вперёд →` on the
last, and page changes reuse the already loaded collection
(`goToCollectionPage` re-renders and never refetches). Opening another genre
builds a fresh `collectionView` at page 1, so pagination resets. There is no
client cache: re-entering a genre fetches fresh results. A 401 is an ordinary
public failure (handled by `readApiError`/retry) and does not end the signed-in
session. Loading shows 10 skeletons; empty and API-error states are the existing
Russian messages and hide the pager; the retry control repeats the request for
the same genre.

**Async safety / packaging:** leaving a collection route aborts its request
(`navigate` calls `cancelCollectionRequest`), and each new collection cancels the
previous one; a late success or failure also checks the module request id, the
current route/genre and the presence of `#movie-grid`, so it cannot overwrite a
different genre, the collections index, the catalog or an account page. Page
navigation additionally requires the same `collectionView`, request id, route
and connected grid, and closes an open preview before re-rendering. All text
uses `node({ text })`/`textContent`; no `innerHTML` was added.
`tests/catalog.test.js` covers every route/alias, encoding, unknown/invalid
genres, index/detail requests, query/auth/signal, generic long-label wrapping
plus the relevant `.genre-card-title` CSS, hover/focus entrance and smooth exit
without restarting, mid-entrance transform handoff/re-entry, dynamic reduced-
motion cancellation for tile and ambient WAAPI, keyboard focus and reduced-
motion CSS/behavior,
order/100-film cap, 25-card pages across fewer-than-25, exactly-25 and
more-than-25 records (including a shorter final page), navigation and disabled
boundaries, page reset when changing genre, no refetch during page navigation,
loading/empty/error/retry, no client cache, late success/failure and abort
guards, card navigation, and packaging. `package.json` lint/coverage, the Docker
static `COPY` list, the release static archive, `index.html`, and `tests/setup.js`
all include `genre-collections.js` exactly once after `account-shell.js` and
before `app.js`; `tests/account.test.js` also keeps it in the shared feature-order
assertions.

### `catalog-controls.js` (608 lines) — catalog search form and filter panel
Feature module (`name: "catalogControls"`), registered via `TREVIEWER_FEATURES`
and loaded after `genre-collections.js`, before `catalog-page.js`,
`catalog-search.js` and `app.js`. It owns the catalog search form, the filter
panel and its numeric/select/chip inputs, and the base filter reset. `app.js`
keeps the thin form adapters; catalog page composition, page-size/view controls
live in `catalog-page.js`; search execution/API/caching, results and pagination
live in `catalog-search.js`; inline previews and cards/posters live in
`catalog-cards.js`; `focusCatalogHeading` and global routing stay in `app.js`.

**Public contract:** `createCatalogSearch(filterTrigger)` returns the
`form.search-panel[role=search]` with `#hero-search`, the submit button and the
caller-supplied filter trigger appended; `createFilters()` returns the
`aside#filter-panel.panel` with year/rating ranges, type/sort selects,
genre/country chips and apply/reset actions; `resetFilters()` replaces
`state.filters` with the base defaults while retaining `state.filters.limit` and
returns nothing. The module registers `name: "catalogControls"`.

**Injected dependencies (exact `core` destructuring):**
`CONFIG`, `MAX_QUERY_LENGTH`, `state`, `node`, `button`, `clear`, `lineIcon`,
`showToast`, `cleanSearchInput`, `searchMovies`, `renderCatalog`,
`focusCatalogHeading`.
They come from the frozen `core` assembled in `initFeatures`
(`app.js:1479–1520`). The module reaches no `app.js` closure and creates no
mutable globals.

| Area | Lines | Key functions / behavior |
| --- | --- | --- |
| Feature setup | 8–22 | exact core destructuring |
| Search form | 24–127 | `createCatalogSearch(filterTrigger)`: Russian placeholder `Фильм или сериал`, `aria-label=Поиск фильма`, `autocomplete=off`, `maxlength=MAX_QUERY_LENGTH` (120); input is cleaned with `cleanSearchInput` (control characters removed, normal spaces preserved), writes back the cleaned value, sets `page=1`, clears the prior debounce and schedules `searchMovies` after `CONFIG.searchDebounceMs`; submit prevents default, sets `page=1`, clears the pending timer, calls `searchMovies()` once and then `focusCatalogHeading()`; the `Найти` submit button and `lineIcon` search glyph are unchanged |
| Filter panel | 129–362 | `createFilters()`: `aside#filter-panel` labelled `Фильтры каталога`; year group 1888–current year+2; rating group 0–10 step 0.1; type options `Любой тип/Фильм/Сериал/Мультфильм/Мультсериал/Аниме`; sort options `rating_desc` (default) plus rating asc, year desc/asc and votes desc; genre/country chip selects from `CONFIG.filterOptions`; `Применить` sets `page=1` and calls `searchMovies()`; `Сбросить` calls `resetFilters()` then `renderCatalog(true)` |
| Numeric inputs | 365–428 | `filterInput(key, label, { min, max, step })` binds `state.filters[key]`; `cleanNumericInput` turns blank/non-finite/out-of-range values into `""`, otherwise rounds to the step or truncates and returns a string; aria-label equals the Russian label |
| Chips | 430–576 | `chipsSelect(key, placeholder, values)`: accessible `select` plus removable chip buttons labelled `Удалить «value»`; adding validates membership, rejects duplicates, enforces the 20-item cap with the existing Russian error toast, resets the select and rerenders; removal filters the current array; selection state comes from `state.filters[key]` |
| Reset | 578–597 | `resetFilters()`: `query=""`, `page=1`, keeps `limit`, clears year/rating ranges, `type=""`, `sort="rating_desc"`, `genre=[]`, `country=[]` |
| Feature export | 599–605 | returns `{ name: "catalogControls", createCatalogSearch, createFilters, resetFilters }` and pushes into `TREVIEWER_FEATURES` at 607 |

**Integration / load order:** `catalogPage.render` calls the `createFilters`
adapter (`catalog-page.js:81`), appends the search form built through
`createCatalogSearch` with the filter toggle (`catalog-page.js:130`), and the
adapters at `app.js:999–1013` delegate to `ext.catalogControls`. Search
execution lives in `catalog-search.js` (`searchMovies`, `validateSearchFilters`,
cache and cancellation), so the feature only updates `state.filters` and
triggers the existing callers. `resetFilters` retains the current page size and
the catalog page still refreshes through `renderCatalog(true)`, which delegates
with `filtersOpen=true`. `index.html` loads `catalog-controls.js` exactly once
at line 25, after `genre-collections.js` (line 24) and before `catalog-page.js`
(line 26), `catalog-search.js` (line 27) and `app.js` (line 28), all deferred;
`tests/setup.js` requires the same order at line 103 before `catalog-page.js`
(line 104), `catalog-search.js` (line 105) and `app.js` (line 106).

**Safety / packaging:** all text uses `node({ text })`/`textContent` and no
`innerHTML` was added; search cancellation, debounce timing, page reset,
validation, API parameters and request timing are unchanged.
`tests/catalog.test.js` preserves earlier assertions and adds the
`catalogControls` contract, search sanitization/max-length/space
preservation/debounce/immediate submit/page reset/delegation/focus, every filter
group and value, numeric boundaries, chip add/remove/duplicate/20-item cap,
apply and full reset while retaining page size, plus registration and static
load-order/packaging checks. `tests/account.test.js` includes
`catalog-controls.js` in its shared feature registry/order inventory while still
asserting every feature loads before `app.js`. `package.json` lint/coverage, the
Docker static `COPY` list, and the release static archive include
`catalog-controls.js` exactly once.

### `catalog-page.js` (250 lines) — catalog composition, page size and view toggle
Feature module (`name: "catalogPage"`), registered via `TREVIEWER_FEATURES` and
loaded after `catalog-controls.js`, before `catalog-search.js` and `app.js`. It
owns catalog route composition (`render`), the page-size select/stepper and the
grid/list view toggle. `app.js` keeps route ownership and the thin
`renderCatalog` adapter, the shared `createSkeletons` helper, inline previews,
cards/posters, `focusCatalogHeading`, and global routing; search
execution/API/caching, results and pagination live in `catalog-search.js`. It
does **not** call `catalog-controls.js` or `catalog-search.js` directly: it
receives the form factories and `searchMovies` through app-core adapters.

**Public contract:** `ext.catalogPage.render(skipHealth[, filtersOpen])` composes
the Russian catalog page, inserts it into `#main-content`, starts the health
check when `skipHealth` is false, and returns a promise that resolves after
`searchMovies()` completes. The historical forms are preserved:
`render(true)` skips health and opens the filter disclosure, `render(false,
true)` keeps health but opens filters, and `render({ skipHealth, filtersOpen })`
is accepted. The app adapter is `renderCatalog(filtersOpen = false)` at
`app.js:1061–1063`, which calls `ext.catalogPage.render(false, filtersOpen)`.
Only `name` and `render` are public.

**Injected dependencies (exact `core` destructuring):**
`CATALOG_PAGE_SIZES`, `state`, `node`, `button`, `lineIcon`,
`createCatalogSearch`, `createFilters`, `createSkeletons`, `setMain`,
`checkHealth`, `searchMovies`, `closeCatalogPreview`,
`positionCatalogPreview`.
They come from the frozen `core` assembled in `initFeatures`
(`app.js:1479–1520`). `createCatalogSearch`/`createFilters` are the app-core
adapters at `app.js:1001–1009`, and `searchMovies` is the adapter at
`app.js:1121–1123`, so there is no direct `catalogPage` → `catalogControls` or
`catalogPage` → `catalogSearch` feature dependency. `createSkeletons` remains
owned by `app.js` and is injected, not duplicated. The module reaches no `app.js`
closure and creates no mutable globals.

| Area | Lines | Key functions / behavior |
| --- | --- | --- |
| Feature setup | 8–25 | exact core destructuring |
| `render(skipHealth)` | 46–155 | Normalizes the historical boolean/object/filters-open forms; runs the base cleanup order: `closeCatalogPreview()`, clear `state.catalogCache`, clear `state.searchTimer`, abort and null `state.searchAbort`; builds `#filter-panel` through `createFilters()` inside an `inert`/`.open` disclosure with the Russian `Фильтры` trigger and `aria-expanded`; builds the search panel through `createCatalogSearch(filterTrigger)`, the `Каталог` heading with `#catalog-title`, the result count (`role=status`, `Загрузка…`), the `#movie-grid` with `view-${state.catalogView}` and 10 skeletons, and the `#pagination` container; calls `setMain(page)` before `checkHealth()`/`await searchMovies()` |
| Page-size control | 157–207 | `createCatalogPageSize()` builds the `select` (`aria-label=Фильмов на странице`) and the previous/next stepper with status; options come from `CATALOG_PAGE_SIZES` (25/50/100), boundaries disable the matching step, status is `${limit} фильмов на странице`; a change validates membership, sets `state.filters.limit`, resets `page=1`, synchronizes select/track/status and calls `searchMovies()`; no new persistence |
| View toggle | 209–241 | `createCatalogViewToggle(grid)` renders `Сетка`/`Список` buttons with `aria-pressed` and `aria-controls`; a click replaces `view-${state.catalogView}` on the grid, updates `state.catalogView`, repositions an open preview via `positionCatalogPreview()`, writes `localStorage["treviewer.catalogView"]`, and synchronizes every `aria-pressed` |
| Feature export | 243–249 | returns `{ name: "catalogPage", render }` and pushes into `TREVIEWER_FEATURES` at 249 |

**Integration / load order:** `navigate` (defined at `app.js:879`) still calls
the `renderCatalog` adapter at `app.js:950`; the adapter delegates to
`ext.catalogPage.render`.
`index.html` loads `catalog-page.js` exactly once at line 26, after
`catalog-controls.js` (line 25) and before `catalog-search.js` (line 27) and
`app.js` (line 28), all deferred; `tests/setup.js` requires the same order at
line 104 before `catalog-search.js` (line 105) and `app.js` (line 106).
No direct dependency on `catalog-controls.js` or `catalog-search.js` is created.

**Safety / behavior / packaging:** all text uses `node({ text })`/`textContent`
and no `innerHTML` was added; the DOM is inserted before health/search, and the
cleanup order, filter `inert`/expanded state, route timing, search semantics,
page-size search delegation and view-toggle storage key are unchanged.
`tests/catalog.test.js` covers the `catalogPage` registration and adapter
contract, exact initial Russian composition before health/search, injected form
adapters, skeletons, awaited search and `skipHealth`, page-size select/stepper
values, boundaries, status synchronization/page reset/search delegation with no
new persistence, and view class/state/preview placement/localStorage/`aria-pressed`
for both transitions, plus cleanup order. `tests/account.test.js` includes
`catalog-page.js` in the shared feature registry/order inventory while still
asserting every feature loads before `app.js`. `package.json` lint/coverage, the
Docker static `COPY` list, and the release static archive include
`catalog-page.js` exactly once.

### `catalog-search.js` (516 lines) — catalog search execution, cache, results and pagination
Feature module (`name: "catalogSearch"`), registered via `TREVIEWER_FEATURES`
and loaded after `catalog-page.js`, before `app.js`. It owns filter validation,
API parameter/query construction, request IDs/abort-controller lifecycle,
stale-response/route guards, the visible-page cache, catalog page fetching,
result rendering and pagination. It does **not** own catalog page composition
(`catalog-page.js`), the search form/filter panel (`catalog-controls.js`),
inline previews and movie cards/posters (`catalog-cards.js`),
`focusCatalogHeading`, or global route dispatch; those stay outside this
feature. There is no direct `catalogSearch` →
`catalogPage` or `catalogSearch` → `catalogControls` feature dependency.

**Public contract:** `ext.catalogSearch.searchMovies(force = false)` runs the
catalog search (when `force` is true, or when `currentRoute().kind === "catalog"`)
and resolves after the request/render settles; `validateSearchFilters()` throws
the existing Russian `ApiError` messages for invalid year/rating ranges;
`renderSearchResults(result)` replaces `#movie-grid`, `#result-count` and
`#pagination` from a `{ docs, total, page, total_pages, hasNext }` result.
`buildSearchParams`, `catalogCacheKey`, `catalogCacheFor`, `fetchCatalogPage`,
`isCatalogActive`, `startSearchRequest`, `renderSearchError`,
`refreshCatalogAfterPosterError`, `isCompleteCatalogMovie`,
`catalogEmptyState`, `renderPagination`, and the numeric/range helpers are
module-internal. Only `name`, `searchMovies`, `validateSearchFilters`, and
`renderSearchResults` are public.

**Injected dependencies (exact `core` destructuring):**
`CONFIG`, `state`, `api`, `ApiError`, `node`, `button`, `clear`, `$`,
`showToast`, `readApiError`, `cleanText`, `isPositiveID`, `formatNumber`,
`pluralFilms`, `createSkeletons`, `createMovieCard`, `posterUrls`,
`catalogDescription`, `closeCatalogPreview`, `openCatalogPreview`,
`isCatalogPreviewCard`, `currentRoute`, `focusCatalogHeading`.
They come from the frozen `core` assembled in `initFeatures`
(`app.js:1479–1520`). The preview/card helpers are app-core adapters to
`catalog-cards.js`; the module reaches no `app.js` closure, calls no
other feature through `ext`, and creates no mutable globals; the cache and
request controller live in the shared `state`.

| Area | Lines | Key functions / behavior |
| --- | --- | --- |
| Feature setup | 8–36 | exact core destructuring |
| Filter validation / params | 38–116 | `filterNumber` (38), `isValidYear` (42), `isValidRating` (46), `isOrderedRange` (50), `validateSearchFilters` (54), `SEARCH_FILTER_PARAMS` (82), `buildSearchParams` (91) |
| Request / search lifecycle | 118–195 | `isCatalogActive` (118: `force` or the current route is `catalog`), `renderSearchError` (122), `startSearchRequest` (139: aborts the previous request, closes the preview, clears pagination, installs a new `AbortController`, shows 10 skeletons), `searchMovies` (160) |
| Cache | 197–231 | `API_SEARCH_BATCH_SIZE = 50` (200), `catalogCacheKey` (202), `catalogCacheFor` (217) |
| Poster-error reconciliation | 233–263 | `refreshCatalogAfterPosterError` (233) |
| Page fetch | 265–324 | `fetchCatalogPage` (265: sequential 50-film batches, visible slice, total/total_pages/hasNext) |
| Result helpers | 326–341 | `isCompleteCatalogMovie` (326), `catalogEmptyState` (334) |
| Results | 343–431 | `renderSearchResults` (343) |
| Pagination | 433–505 | `renderPagination` (433: `{ hasNext }` drives the next-page state when server page totals are unknown) |
| Feature export | 507–515 | returns `{ name: "catalogSearch", searchMovies, validateSearchFilters, renderSearchResults }` and pushes into `TREVIEWER_FEATURES` at 515 |

**API / cache / pagination semantics:** the only endpoint is
`GET /api/v1/movies/search?...` with `auth:false` and the active abort signal.
`buildSearchParams` emits `query`, `page`, `limit`; when `query` is non-empty it
returns only those three and drops filters, otherwise it adds
`year_from`/`year_to`/`rating_from`/`rating_to`/`type`/`sort` plus repeated
`genre`/`country` values in stable order. `fetchCatalogPage` requests 50-film
batches regardless of the visible `limit`, filters incomplete movies, and
slices the visible page. The cache key covers query, year/rating ranges, type,
sort, sorted genre/country arrays and limit; a key change resets
`state.catalogCache`. Invalid filters show the existing error toast without a
request. `searchMovies` ignores results after abort or after the route leaves
the catalog unless `force` is set; `navigate` still owns route-exit abort and
debounce cancellation. Results show 10 skeletons while loading, the existing
empty/API-error states, `На странице: N`/plural count/`Нет результатов` text,
and `← Назад`/`Вперёд →` pagination with the same boundary-disable and
`focusCatalogHeading()` behavior. Server-derived `total_pages` renders
`page / pages`; when the total is still unknown the pager renders only the page
number and enables the next control from the fetched `hasNext` flag. No
persistence, API contract, CSS, preview or card behavior was changed.

**Load order / packaging:** `index.html` loads `catalog-search.js` exactly once
after `catalog-page.js` and before `catalog-cards.js` and `app.js`, all
deferred; `tests/setup.js` requires the same order. `package.json` lint/coverage, the Docker static `COPY` list (line
13), and the release static archive (line 56) include `catalog-search.js`
exactly once. `tests/catalog.test.js` covers parameter/query generation,
encoding, filter validation/error paths, cache hit/miss/key/invalid-data/
invalidation, debounce cancellation, abort/stale/route-transition guards,
results DOM/order/count, page fetch/pagination boundaries/reset/delegation,
preview integration through the injected adapters, registration and static
load-order/packaging. `tests/account.test.js` keeps `catalogSearch` in the
shared feature registry/order inventory and still asserts every feature loads
before `app.js`.

### `catalog-cards.js` (354 lines) — catalog movie cards and inline previews
Feature module (`name: "catalogCards"`), loaded after `catalog-search.js` and
before `app.js` in the deferred browser and test script order. It owns poster
URL fallback/rendering, accessible movie cards, inline preview open/close,
detail fetching and fallback content, focus restoration, abort cleanup, stale
card guards, responsive row positioning, and isolated theme application to the
active expanded preview panel. `app.js` retains route ownership, thin adapters
and the shared palette/poster CSS-variable primitives so catalog search and
catalog page controls use the existing public behavior through the frozen core;
the module has no feature-to-feature dependency.

**Public contract:** `posterElement(movie, className, decorative, options)`,
`createMovieCard(movie, options)`, `closeCatalogPreview(restoreFocus)`,
`isCatalogPreviewCard(card)`, `positionCatalogPreview()`,
`openCatalogPreview(card, movie)`, and `catalogDescription(movie)`.

**Injected dependencies:** `api`, `node`, `button`, `$`, `cleanText`,
`validHttpUrl`, `isPositiveID`, `lineIcon`, `readableType`, `posterUrls`,
`reducedMotion`, `createMovieTheme`, `applyMovieTheme`, and `clearMovieTheme`,
all from the frozen core assembled by `initFeatures()` in `app.js`. The theme
helpers validate the palette/poster and only touch the supplied element; the
module does not access app closures or mutable globals.

**Preview theming:** the existing `GET /api/v1/movies/:id` call started by
`openCatalogPreview` supplies the palette, while the validated poster comes from
the expanded card's own mini-card (`posterUrls(movie)`); no second request or
pixel analysis is made. When `isActivePreview` still matches the same preview,
card, connected panel/card and non-aborted controller, the refreshed content and
theme are applied together to that `.film-preview` panel only — never the grid,
header or sibling cards. Missing/malformed palette or poster data, API failure,
abort, close and card/preview switches clear the panel theme synchronously or on
the guarded callback; a late response from an older preview cannot apply or
clear the newer panel.

`tests/catalog.test.js` covers card links/labels, lazy/decorative images,
preview-to-full URL fallback, invalid URLs, failure callbacks, open/close and
ARIA state, detail success/failure, Escape/focus, route abort, stale/detached
responses, and repositioning between grid and list layouts. `tests/catalog-theme.test.js`
owns the focused preview-theme regressions: palette from the detail response,
poster from the mini-card, panel-only scope through header/siblings, atomic
application, close/switch/abort clearing, invalid/failure neutrality, late
success/failure guards and same-card reopen. `tests/account.test.js` tracks the
feature registry and script order. Lint, coverage, Docker static COPY, and
release archive each include `catalog-cards.js` exactly once.

### `movie-detail.js` (464 lines) — movie page presentation builders
Feature module (`name: "movieDetail"`), registered via `TREVIEWER_FEATURES`,
loaded after `catalog-cards.js` and before `app.js` in the deferred browser and
test script order. Phase 12 is a **presentation-only** extraction: this module
owns `createDetailHero`, `createPeople`, and `createMarkSection`; it does not own
the movie route, movie/comment requests, player/comments/profile placement,
watch focus, favorite/mark persistence (`social-state.js`), or any API contract.
`movie-page.js` retains the movie-route loading/composition, current-render/
stale guard, API calls, placement, shared route-root palette/poster theme
lifecycle, and watch/social behavior; `app.js` keeps route dispatch,
the thin `renderMovie` adapter, thin adapters for the three builders, and the
frozen-core wiring.

**Public contract:** `ext.movieDetail.createDetailHero(movie)` returns a fresh
`section.detail-hero` with the poster, type eyebrow, bounded title/alternative
title, metadata, positive ratings, bounded description, favorite toggle, and
optional share/profile favorite actions; `ext.movieDetail.createPeople(movie)`
returns a `section.section` with at most 18 ordered people, or the existing empty
`section.section`; `ext.movieDetail.createMarkSection(movie)` returns the
`Ваша оценка` section with `#mark-note`, the 1–10 `#mark-picker`, selected state,
accessible labels, and click callbacks. Only `name` and these three builders are
public.

**Injected dependencies (exact `core` destructuring):**
`node`, `button`, `$`, `cleanText`, `validHttpUrl`, `readableType`,
`posterElement`, `isSignedIn`, `isFavorite`, `toggleFavorite`, `getMark`,
`setMark`, `createShareButton`, `createFavoriteMovieButton`.
They come from the frozen `core` assembled in `initFeatures`
(`app.js:1479–1520`). `createShareButton`/`createFavoriteMovieButton` are
app-provided callbacks to `ext.messenger`/`ext.profile` (`app.js:1505–1506`), so
the module has no direct `profile` or `messenger` dependency and no feature
globals. `posterElement` is the app adapter to `catalog-cards.js`, preserving
image URL validation, lazy loading, alt text, and poster fallback there;
`isFavorite`/`toggleFavorite`/`getMark`/`setMark` are app adapters; favorite and
mark persistence lives in `social-state.js` through those callbacks. The module
reaches no `app.js` closure and
creates no mutable globals.

| Area | Lines | Key functions / behavior |
| --- | --- | --- |
| Feature setup | 10–26 | exact core destructuring |
| `createDetailHero(movie)` | 28–242 | type eyebrow (`Кино` fallback), `cleanText` title/alternative (150 chars), year/age/length/countries metadata, КП/IMDb/TMDb ratings only when `Number(score) > 0` with `toFixed(1)`, description 1600 chars, poster via injected `posterElement`, share/profile favorite buttons, `♥ В избранном`/`♡ В избранное` state, favorite click delegates to `toggleFavorite(Number(movie.id), actions)` |
| `createPeople(movie)` | 244–365 | preserves source order, slices to 18, optional section header `В кадре и за кадром`; safe `validHttpUrl(person.photo)` images with cleaned alt, `loading="lazy"`, `referrerpolicy="no-referrer"`; fallback `div.person-photo` `●` for rejected/missing photos; cleaned 70-char name with `Без имени` fallback and `Участник` alt fallback; empty/missing persons returns an empty `section.section` |
| `createMarkSection(movie)` | 367–453 | `Ваша оценка` heading; `#mark-note` text `Выберите от 1 до 10`/`Войдите, чтобы оценить`; `#mark-picker` buttons 1–10 with `aria-label="Оценить на N из 10"`, `active` from `getMark(id)`, click calls `setMark(id, score)` (auth/API behavior stays in `social-state.js` through the app adapter) |
| Feature export | 455–463 | returns `{ name: "movieDetail", createDetailHero, createPeople, createMarkSection }` and pushes into `TREVIEWER_FEATURES` at 463 |

**Route composition / fallback:** `movie-page.js` `render(id)`
(`movie-page.js:106–245`) keeps the movie and comments API calls and the
current-render/stale guard, then appends, in order: back link, hero, player,
people, profile review/tag sections when the profile feature exists, otherwise
`createMarkSection(movie)` as the existing fallback rating picker, then the
comments renderer; it then applies the validated palette/poster theme to the
shared page root only while that render is current. Watch-route focus/scroll and signed-in
`refreshSocialState()` also stay in this feature; `app.js` keeps route parsing
and the `renderMovie` adapter. The three app adapters at `app.js:1347–1357`
delegate to `ext.movieDetail`, and the compatibility exports remain at
`app.js:1561–1563`.

**Load order / packaging:** `index.html` loads `movie-detail.js` exactly once at
line 29, after `catalog-cards.js` (line 28) and before `social-state.js` (line
30), `movie-page.js` (line 31) and `app.js` (line 32), as a deferred classic
script. `tests/setup.js` requires it exactly once at line 111, after
`catalog-cards.js` (line 110) and before `social-state.js` (line 112),
`movie-page.js` (line 113) and `app.js` (line 114).
`package.json` lint/coverage, the Docker static `COPY` list (line 13), and the
release static archive (line 56) include `movie-detail.js` exactly once.
`tests/player.test.js` adds movieDetail registration/adapter delegation, hero
content/formatting/bounds/poster/favorite/share regressions, people ordering/cap/
safe-photo/fallback/empty-state regressions, fallback mark picker state/labels/
notes/callback regressions, route composition/watch-focus regressions, and
static loading/packaging checks. `tests/feature-packaging.test.js` asserts the exact
feature-script sequence and exactly-once lint, coverage, Docker and release
registration for `movie-detail.js` and the other extracted modules.
`tests/account.test.js` keeps `movieDetail` in the shared feature registry/order
inventory and still asserts every feature loads before
`app.js`.

### `social-state.js` (270 lines) — favorite and mark state/request handling
Feature module (`name: "socialState"`), registered via `TREVIEWER_FEATURES` and
loaded after `movie-detail.js`, before `app.js`. Phase 13 is a bounded extraction:
this module owns favorite/mark refresh, validation, request handling and the
resulting `state`/UI updates. `app.js` retains the shared `state` object, session
lifecycle (`setSession`/`signOut`/`restoreSession`), route ownership,
`requireAuth`, toast/error primitives, `isFavorite`/`getMark`, and the four thin
adapters. The module does not depend directly on the auth, profile, messenger,
movie-detail or other feature globals; it receives app callbacks through frozen
`core`.

**Public contract:** `ext.socialState.refreshSocialState()` returns after the
favorite/mark refresh settles (a signed-out call is a no-op);
`ext.socialState.toggleFavorite(id, actions)` adds or removes a favorite and
updates `state.favorites`, the scoped `.favorite-toggle` control and the toast;
`ext.socialState.isValidMark(id, mark)` returns `true` only for a positive id and
an integer mark from 1 to 10; `ext.socialState.setMark(id, mark)` sends the mark
request and updates `state.marks`, the `#mark-picker` active state and
`#mark-note`. The module registers `name: "socialState"`.

**Injected dependencies (exact `core` destructuring):**
`state`, `api`, `$`, `showToast`, `readApiError`, `requireAuth`, `isSignedIn`,
`isPositiveID`, `currentRoute`.
They come from the frozen `core` assembled in `initFeatures`
(`app.js:1479–1520`). `requireAuth` reaches the real auth prompt through the
`app.js` primitive, so the module has no direct auth/profile/messenger/
movie-detail dependency and reaches no `app.js` closure. Its `document` queries
are ordinary browser DOM access.

| Area | Lines | Key functions / behavior |
| --- | --- | --- |
| Feature setup | 10–21 | exact core destructuring |
| `refreshSocialState()` | 23–139 | signed-out early return; parallel `GET /api/v1/me/favorites?page=1&limit=50` and `GET /api/v1/me/marks?page=1&limit=50`; favorites become a `Set` of positive ids, marks become a `Map` keeping only positive `art_id` with numeric `mark` 1–10 (invalid entries filtered); on a movie route updates `#mark-note` and `#mark-picker button.active`; suppresses 401 logging, logs other failures as `Cannot load social data` |
| `toggleFavorite(id, actions)` | 141–192 | requires a positive id and `requireAuth()`; chooses `PUT` (not yet favorite) or `DELETE` (already favorite) on `/api/v1/me/favorites/:id` with no body; updates `state.favorites`, the scoped `.favorite-toggle` text `♥ В избранном`/`♡ В избранное`, and the existing success/error toasts via `readApiError` |
| `isValidMark(id, mark)` | 194–199 | `isPositiveID(id)` plus `Number.isInteger(mark) && mark >= 1 && mark <= 10` |
| `setMark(id, mark)` | 201–258 | requires a valid mark and `requireAuth()`; exactly `PUT /api/v1/me/marks/:id` with `{ mark }`; updates `state.marks`, the single active picker button and `#mark-note` (`Ваша оценка: N`), then shows `Оценка сохранена.` or the `readApiError` toast |
| Feature export | 260–269 | returns `{ name: "socialState", refreshSocialState, toggleFavorite, isValidMark, setMark }` and pushes into `TREVIEWER_FEATURES` at 269 |

**Behavior / API contract:** signed-out refresh sends no requests and leaves
existing `state` untouched. Other 401 responses are handled by the shared `api`
client's normal session behavior and are not warned about; non-401 refresh
failures keep the previous state. Favorite add/remove methods, Russian success
and error strings, mark request body, picker/note labels, active-button
selection, auth prompts and API-error formatting are unchanged. No route,
session, catalog, comments, player, profile or UI-label contract changed.

**Integration / load order:** `restoreSession` (`app.js:696`) and signed-in
`movie-page.js` (`movie-page.js:223–225`) call the `refreshSocialState` adapter;
the auth feature receives the same callback through `core` after login. The
movie-detail builders receive `isFavorite`/`toggleFavorite`/`getMark`/`setMark`
from `app.js` (`app.js:1501–1506`), so their callbacks now reach this module via
the thin adapters (`app.js:1229–1249`) and test exports (`app.js:1564–1567`).
`index.html` loads `social-state.js` exactly once at line 30, after
`movie-detail.js` (line 29) and before `movie-page.js` (line 31) and `app.js`
(line 32), deferred. `tests/setup.js` requires it exactly once at line 112,
after `movie-detail.js` (line 111) and before `movie-page.js` (line 113) and
`app.js` (line 114).

**Safety / packaging:** all text uses `textContent`/`node`-style DOM operations
and no `innerHTML` was added. `tests/social-state.test.js` adds focused coverage
for registration and adapter delegation, signed-out and signed-in refresh with
valid/invalid records and exact page sizes, 401/other refresh failures, favorite
PUT/DELETE plus state/control/toast and invalid-id/auth behavior, mark
validation, exact PUT body, picker/note/toast updates and failures, guest/invalid
marks, and movie-route note/picker refresh. `tests/feature-packaging.test.js` keeps the
exact browser/test script sequence including `social-state.js` and checks
exactly-once lint/coverage/Docker/release registration;
`tests/account.test.js` includes `socialState` in the shared feature
registry/order inventory and still asserts every feature loads before `app.js`.

### `movie-page.js` (256 lines) — movie route page loading, theme lifecycle and composition
Feature module (`name: "moviePage"`), registered via `TREVIEWER_FEATURES` and
loaded after `social-state.js`, before `app.js`, in the deferred browser and test
script order. Phase 14 is a bounded extraction: this module owns the
movie-route page loading, loading/error/retry states, movie/comments requests,
stale-route guard, DOM composition order, watch-route focus/scroll, and the
signed-in social refresh. It also owns the shared route-root theme lifecycle and
the current-render guard that keeps a stale response from composing or theming
another page; the reusable palette/poster validation and CSS-variable apply/clear
primitives stay in `app.js` (`buildMovieTheme`/`createMovieTheme`/
`applyMovieTheme`/`clearMovieTheme`) and are injected through frozen core.
`app.js` keeps route parsing/dispatch, the synchronous `ext.moviePage.reset()`
call in `navigate` (`app.js:1008`), and only the thin `renderMovie(id)` adapter
plus the frozen-core wiring. The module does **not** own route parsing, session
ownership, `setMain`, shared DOM primitives, the player/comments/profile
implementations, or the social-state handlers.

**Public contract:** `ext.moviePage.render(id)` is async, installs the loading
article through the injected `setMain`, loads the movie and comments, and
resolves after composition (or after the error state is installed).
`ext.moviePage.reset()` synchronously invalidates the current render and clears
the shared route theme marker plus all known `--movie-*` custom properties from
`document.body`. `render(id)` starts with `reset()`, so navigation, movie
changes, loading/retry/error and malformed/missing poster or palette data never
leave a previous theme behind. An optional `movie.palette` is accepted only when
all four `background`/`surface`/`accent`/`text` values are strict `#RRGGBB`, and
the poster must pass `validHttpUrl`; otherwise the shared root stays neutral and
no theme variables are written. The theme is applied to the shared page root
(`body[data-movie-theme="true"]`), never to the article alone, so the sticky
header/navigation, page backdrop, hero, player, ratings, metadata, people, tags,
comments, controls, borders and focus share it. Only `name`, `render` and
`reset` are public. `app.js` `renderMovie(id)` (`app.js:1343–1345`) returns
`ext.moviePage.render(id)` and keeps the historical async contract.

**Injected dependencies (exact `core` destructuring):**
`node`, `button`, `clear`, `$`, `setMain`, `api`, `currentRoute`, `isSignedIn`,
`readApiError`, `createDetailHero`, `createPeople`, `createMarkSection`,
`createPlayerSection`, `createReviewSection`, `createTagSection`, `hasProfile`,
`renderComments`, `refreshSocialState`, `document`, `createMovieTheme`,
`applyMovieTheme`, `clearMovieTheme`.
They come from the frozen `core` assembled in `initFeatures`.
`createReviewSection`/`createTagSection` are app callbacks
that reach `ext.profile`, `renderComments` reaches `ext.comments`,
`createPlayerSection` reaches `ext.player`, and the three detail builders reach
`ext.movieDetail`; the theme helpers validate the four-color palette and poster
before writing the fixed CSS properties. The module reads no feature global and
creates no mutable globals. `hasProfile()` preserves the review/tag versus
fallback-mark choice.

| Area | Lines | Key functions / behavior |
| --- | --- | --- |
| Feature setup / theme lifecycle | 14–104 | exact core destructuring including the shared theme primitives; private `activePage`, `isActiveMoviePage`, `themeRoot`, `clearRouteTheme`, `reset`, `applyRouteTheme`, and `createBackLink()` for the existing `← Вернуться к каталогу` hash link |
| `render(id)` loading | 106–126 | calls `reset()` first, builds `article.detail` with the back link and `skeleton h-440`, records `activePage`, then calls `setMain(page)` synchronously |
| Movie + comments requests | 128–149 | `Promise.all` of exactly `GET /api/v1/movies/:id` and `GET /api/v1/movies/:id/comments?page=1&limit=50`, both with `auth:false`; the comments promise catches to `[]`, so a comments failure still renders the movie |
| Current-render guard | 44–51, 151–153, 195–197 | `isActiveMoviePage` requires the same `activePage`, a connected article, and a matching `currentRoute()` kind/id; the render path re-checks it before composing, applying the shared theme, and focusing, so stale responses (including a same-id revisit) cannot update or theme another render |
| Composition order | 155–193 | clears the loading article and appends back link, `createDetailHero(movie)`, `createPlayerSection(movie)`, `createPeople(movie)`, review/tag sections when `hasProfile()` is true (otherwise `createMarkSection(movie)`), `createTagSection(movie)` only with a profile, and `renderComments(id, Array.isArray(comments) ? comments : [])`; then `applyRouteTheme(page, id, movie)` writes `--movie-background`/`--movie-surface`/`--movie-accent`/`--movie-text`, `--movie-poster` and `data-movie-theme="true"` to the shared `document.body` root, or clears them when the palette/poster is missing or invalid |
| Watch focus / social refresh | 199–207 | on `currentRoute().watch`, focuses and scrolls to `.player-section h2`; then calls `refreshSocialState()` only when `isSignedIn()` |
| Error / retry | 208–244 | clears the shared route theme and the article, then renders the back link, `div.error-state` with `readApiError(error, "Не удалось открыть фильм.")`, and a `Попробовать снова` button that calls `render(id)` again while the page is still active |
| Feature export | 247–252 | returns `{ name: "moviePage", render, reset }` and pushes into `TREVIEWER_FEATURES` at 254 |

**Behavior contract:** the API paths, `auth:false` options, comments `[]`
fallback, Russian error text, retry control, stale-response rejection, DOM order,
watch focus/scroll, and post-render social refresh are unchanged. Palette colors
and the poster URL are re-validated before any CSS is written; only the fixed
known `--movie-*` properties are set, and the movie route theme is not applied
to catalog, collections, the profile route (which owns its separate banner
theme), preview panels or other routes. Missing, partial, malformed or CSS-like
palettes and missing/invalid posters produce a neutral root. The
fixed poster backdrop remains visible below the hero while scrolling. Navigation
calls `reset()` before dispatch, and each `render`/retry starts with it, so
loading, error, route changes and late responses cannot retain stale values;
there is no persistent user preference change, and the existing wordmark,
labels and markup are unchanged. All text is built with
`node`/`textContent`; no `innerHTML` was added.

**Load order / packaging:** `index.html` loads `movie-page.js` exactly once at
line 31, after `social-state.js` (line 30) and before `modal-ui.js` (line 32)
and `app.js` (line 33), as a deferred classic script. `tests/setup.js` requires
it exactly once at line 114, after `social-state.js` (line 113) and before
`modal-ui.js` (line 115) and `app.js` (line 116).
`package.json` lint/coverage, the Docker static `COPY` list, and the release
static archive include `movie-page.js` exactly once.
`tests/player.test.js` adds focused coverage for `moviePage` registration and
app-adapter delegation, loading and exact movie/comments requests, optional
comments failure, stale route responses, successful DOM composition order,
review-versus-mark fallback and tags, watch focus/scroll, signed-in social
refresh, movie failure/retry, and unchanged route behavior. It is also the
regression owner for route theming: a valid four-color palette and validated
poster are applied to the shared `body` root and inherited by header/navigation,
backdrop, hero and lower sections; missing/partial/malformed/CSS-like palettes
and missing/null/empty/`javascript:`/`data:`/malformed posters keep the root
neutral; theme markers/vars are cleared synchronously on navigation, movie
change, loading, retry and error; late successes/failures and same-id revisits
cannot apply or clear the active theme; and static CSS assertions cover readable
text/controls/focus, the fixed blurred backdrop, lower-section borders and
`prefers-reduced-motion`. `tests/catalog-theme.test.js` owns the separate
preview-panel theme regressions, and `tests/image-theme-ui.test.js` covers the
movie glass sections, public-profile banner theme and theme-switch removal.
Shared packaging assertions live in
`tests/feature-packaging.test.js`
(exact feature-script sequence and exactly-once lint/coverage/Docker/release
registration), and `tests/account.test.js` includes `moviePage` in the shared
feature registry/order inventory while still asserting every feature loads
before `app.js`; `tests/catalog.test.js` is not expanded for movie-page
behavior.

### `modal-ui.js` (253 lines) — shared modal mechanics and confirmation dialog
Feature module (`name: "modalUI"`), registered via `TREVIEWER_FEATURES` and
loaded after `movie-page.js`, immediately before `app.js`, in the deferred browser
and test script order. Phase 15 is a bounded extraction: this module owns modal
open/close/focus/inert/backdrop mechanics, modal header composition, the
confirmation dialog and its private trigger/background state. `app.js` keeps the
toast region/functions, the global keyboard handler, route/auth entry points
(`openAuthModal`, `openPublicProfile`, `addFriend`), the dialog callers and thin
adapters. The module does **not** own auth forms (`auth.js`), account settings or
deletion UI (`account-shell.js`), comments (`comments.js`) or messaging
(`messenger.js`); those features consume the injected modal callbacks.

**Public contract:** `ext.modalUI.createModalHeader(title)` returns the
`div.modal-header` with `#modal-title` and the Russian `Закрыть` button;
`ext.modalUI.openModal(content, wide = false)` replaces the modal root content
with `section.modal[role=dialog][aria-modal=true][aria-labelledby=modal-title]`
and focuses the first eligible control; `ext.modalUI.closeModal()` is idempotent
and restores the previous background/focus; `ext.modalUI.openConfirmModal({
title, message, confirmText, danger = false, onConfirm })` composes the
header/text/`Отмена`/confirm actions and resolves the confirm lifecycle;
`ext.modalUI.isOpen()` reports whether the modal root has a child. Only `name`
and these five methods are public.

**Injected dependencies:** the exact `core` destructuring is `node`, `button`,
`clear`, `showToast`, and `readApiError`. The DOM surface (`document`,
`modalRoot`, `toastRegion`, and a `$` fallback) is also read only from the frozen
`core`; there is no direct app-closure or feature-global access. The frozen
`core` is assembled in `initFeatures` (`app.js:1479–1520`).

**Private state / behavior:** `modalTrigger` and `modalBackground` are
module-local. On the first open it captures `document.activeElement` and the
eligible `document.body.children` (excluding `#modal-root`, `#toast-region`, and
children already `inert`), then sets those children inert. Reopening while open
clears and replaces the content without recapturing the original trigger or
background. Wide mode adds the `wide` class. Initial focus prefers an
`input:not([type='checkbox'])`/`textarea`, then `.close-button`, then the dialog
itself. The dialog root has a backdrop click handler. `closeModal()` clears the
root, removes inertness, restores focus only when the captured trigger is still
`isConnected`, and is safe to call when already closed. The confirmation dialog
uses the Russian labels, disables the confirm button while `onConfirm()` is
pending, closes on success, and on failure shows `readApiError(error)` as an
error toast and re-enables the confirm button for retry.

| Area | Lines | Key functions / behavior |
| --- | --- | --- |
| Feature setup | 9–39 | exact core destructuring; DOM resolution from `core`; module-local `modalTrigger`/`modalBackground` |
| `isOpen()` | 41–45 | `modalRoot.childElementCount > 0` |
| `createModalHeader(title)` | 47–82 | `#modal-title`, `h2`, close button with `aria-label=Закрыть` wired to `closeModal` |
| `openModal(content, wide)` | 84–150 | first-open trigger/background capture and inerting, `clear(modalRoot)`, role/ARIA/wide section, backdrop click, initial-focus priority |
| `closeModal()` | 152–166 | idempotent clear, remove backdrop handler, restore inert state, focus only a connected trigger |
| `openConfirmModal(options)` | 168–240 | Russian labels, danger/primary confirm, pending disable, await+close on success, `readApiError` toast and re-enable on failure |
| Feature export | 242–252 | returns `{ name: "modalUI", createModalHeader, openModal, closeModal, openConfirmModal, isOpen }` and pushes into `TREVIEWER_FEATURES` at 252 |

**Integration / ownership:** `app.js` retains `createModalHeader`/`openModal`/
`closeModal`/`openConfirmModal`/`isOpen` as thin adapters (`app.js:1260–1282`)
and still exports them. The global keydown handler (`app.js:1457–1470`) calls
`isOpen()` and then `closeModal()` only for Escape, leaving the separate
`#film-preview` Escape branch unchanged. `openAuthModal`
(`app.js:1284–1286`) still delegates to `ext.auth.open`; `openPublicProfile`
(`app.js:1288`) closes the modal and navigates; `addFriend` (`app.js:1293`)
closes the modal after success. `auth.js`, `comments.js`, `account-shell.js`, and
`messenger.js` receive the modal callbacks through `core`, so they do not
duplicate open/close/focus/inert logic.

**Load order / packaging:** `index.html` loads `modal-ui.js` exactly once at line
32, after `movie-page.js` (line 31) and immediately before `app.js` (line 33),
as a deferred classic script. `tests/setup.js` requires it exactly once at line
115, after `movie-page.js` (line 114) and before `app.js` (line 116).
`package.json` lint/coverage, the Docker static `COPY` list, and the release
static archive include `modal-ui.js` exactly once.

**Focused tests:** `tests/modal-ui.test.js` covers exactly-once registration and
app-adapter delegation; header/role/ARIA/wide composition and close button;
initial-focus priority and fallbacks; eligible-background inerting with
pre-existing inertness and modal-root/toast-region exclusion; replacing an open
modal without recapturing state; connected/disconnected trigger focus
restoration; interior versus backdrop clicks and idempotent close; Escape closing
only an open modal; confirm success, API-error formatting and retry, and generic
non-API fallback; and the real auth/profile caller behavior. Shared exactly-once
script/order and package wiring checks live in `tests/feature-packaging.test.js`;
`tests/account.test.js` includes `modalUI` in the shared feature registry/order
inventory.

### `crypto.js` (230 lines) — end-to-end encryption primitives
No DOM, no network; unit-tested in Node. Exposes `window.TreviewerCrypto`.
Scheme: per-user ECDH P-256 keypair; private key wrapped with a password-derived
key (PBKDF2-SHA256 → AES-GCM); dialog key = HKDF(ECDH); messages AES-256-GCM
with sender/recipient in AAD. Vault key encrypts local notifications.

| Function | Line | Purpose |
| --- | --- | --- |
| `toBase64` / `fromBase64` / `randomBytes` | 26/37/48 | encoding helpers |
| `generateIdentity` | 54 | ECDH P-256 keypair |
| `exportPublicKey` / `importPublicKey` | 58/62 | base64 key I/O |
| `derivePasswordKey` | 66 | PBKDF2 (600k iterations) |
| `wrapPrivateKey` / `unwrapPrivateKey` | 85/100 | password-wrap private key |
| `conversationKey` | 119 | ECDH + HKDF dialog key |
| `messageAad` / `normalizePayload` | 138/142 | AAD + payload sanitizing/caps |
| `encryptMessage` / `decryptMessage` | 162/174 | AES-GCM message sealing |
| `generateVaultKey` / `sealJSON` / `openJSON` | 189/193/200 | local notification vault |

### `profile.js` (842 lines) — profiles, reviews, tags, settings
Feature module (`name: "profile"`), registered via `TREVIEWER_FEATURES`.
Receives `core` helpers; keeps a cached `me` refreshed on `session`/`login`.

| Area | Lines | Key functions |
| --- | --- | --- |
| Constants | 8–38 | 7 review criteria, tag styles/swatches, avatar/banner sizes, visibility policies |
| Feature setup / `me` cache | 41–64 | `feature`, `loadMe`, `ensureMe` |
| Shared render helpers | 71–184 | `overallOf`, `renderTag`, `avatarElement`, `shelfCard`, `reviewCard`, `reviewCards`, `section` |
| Public profile | 188–307 | `renderUser`, `buildUserPage`, `profileActions` (`#/user/<id>`), mobile Friends disclosure and profile settings; the module-local `activeUserView` plus `bannerThemeUrl`/`applyProfileTheme` own the optional banner theme |
| Review on movie page | 311–438 | `createReviewSection`, `reviewForm` (7 sliders + recommend + text) |
| Tags on movie page | 442–550 | `createTagSection`, `tagForm` (color/styles preview) |
| Favorite movie | 554–582 | `createFavoriteMovieButton` |
| Settings | 583–715 | `saveSettings`, `resizeImage`, `mediaControl`, `createSettingsPanel` |
| My reviews tab | 718–733 | `renderMyReviews` (`GET /api/v1/me/reviews`) |

Change here when: profile page, avatar/banner upload, review form/scoring, tags, privacy/settings.
The first review in API order is displayed for each canonical film ID. Its link
carries the saved ID so the review editor can load and edit that record. Friends
on the mobile profile use the same list renderer as the account's Friends tab.

**Public profile banner theming (`#/user/<id>`):** `renderUser` records the fresh
`.user-page` in the module-local `activeUserView`, installs it immediately and
then loads the profile, reviews, tags and related movies. After composition,
`applyProfileTheme(view, id, profile)` applies a theme only when
`isActiveUserView` still matches the same view/id/connected page,
`isCurrentUserRoute(id)` still points at that public profile, and the response id
equals the requested id. `bannerThemeUrl` accepts only the profile's stored
`banner_url` resolved through `mediaUrl` on the configured API origin and matching
a banner path; avatars and arbitrary URLs are refused. The palette comes from the
optional server-validated `banner_palette`; `createMovieTheme` requires all four
strict `#RRGGBB` colors plus that banner, and `applyMovieTheme` writes only the
known `--movie-*` variables and `data-movie-theme="true"` on the active
`.user-page`. A missing/invalid palette or banner or a failed profile request
clears the page theme, leaving the ordinary dark profile; a stale response
cannot apply it, and leaving the route removes the scoped page. The visible
`.profile-banner` image and avatar are untouched;
the account settings shell (`#/profile`) and unrelated routes are not themed.
Older or banner-less profile responses may omit `banner_palette`, which keeps
existing fields and response compatibility intact.

### `messenger.js` (1439 lines) — E2E messaging, notifications, sharing
Feature module (`name: "messenger"`). Server stores ciphertext only; keys and
notifications live in IndexedDB. Uses an SSE stream for updates with polling fallback.

| Area | Lines | Key functions |
| --- | --- | --- |
| IndexedDB KV wrapper | 24–58 | `idb.get/set/del` (db `treviewer`, store `kv`) |
| Constants | 12–22 | debounce, SSE retry/ready/stable, fallback interval, stack limits |
| Keys / identity | 75–268 | `onLogin`, `unlockWithPassword`, `createIdentity`, `saveIdentity`, `onSession`, `onPasswordChanged`, `onLogout`, `peerPublicKey`, `dialogKey`, `decrypt`, `sendPayload`, `friendlyError` |
| Users/movies cache | 269–331 | `rememberUser`, `userBrief`, `movieInfo`, `avatar`, `previewText`, `timeLabel` |
| Realtime updates | 332–684 | `startMessaging`, cursor handling (`timeOrder`, `initialCursor`), `resumeListening`, `connectStream`, `retryStream`, `scheduleFallback`, `suspendListening`, `stopListening`, `queueSync`, `syncMessages`, `handleUpdate`, `getConversations`, `refreshConversations`, `paintBadges` |
| Notifications | 685–805 | vault key + encrypted storage, `addNotification`, `removeNotifications`, badge, on-screen stack (max 3) |
| Notification panel | 806–890 | `openPanel`, `closePanel`, list/chat views |
| Conversation UI | 891–1183 | `createThread`, `messageBubble`, `movieAttachment`, `editBubble`, `deleteMessage`, `createComposer`, `unlockForm` |
| Messages page | 1184–1287 | `renderMessages` (`#/messages[/<id>]`), `loadDialogs`, `peopleSearch` |
| Compose from profile | 1288–1298 | `onCompose` (opens conversation/modal) |
| Share movie | 1299–1400 | `createShareButton`, `openShare`, `shareForm` (up to 5 recipients) |
| Wiring | 1401–1439 | register `core.on(...)`, visibility/online listeners, feature export |

**Realtime nuance:** `/api/v1/me/events` (SSE) only signals *that* something
changed; the browser then fetches `/api/v1/me/messages/updates?since=&after_id=`
and decrypts locally. Cursors use PostgreSQL timestamp precision + message id.
Stream is closed when the tab is hidden/offline; polling fallback is 60 s.
Any reverse proxy must disable buffering for this endpoint.

### `styles.css` — all styling
Single stylesheet with one permanent dark token block on `:root`; `index.html`
keeps only the static `html[data-theme="dark"]` marker. There is no alternate
light token block, header toggle, click handling or persisted `treviewer.theme`
preference; movie and public-profile image theming only writes the fixed
`--movie-*` variables on the active scoped element.

| Section | Line |
| --- | --- |
| Design tokens / base / header | 1–151 |
| Brand mark, background animation, startup screen | 152–391 |
| Movie/detail page | 392–420 |
| Movie route theming (shared `body[data-movie-theme]` root, fixed backdrop, sticky header/nav, hero, glass lower sections; reduced motion) | 397–926 |
| Catalog preview theming (`.film-preview[data-movie-theme]` panel backdrop/tint, metadata, scores, actions, close and focus only) | 927–1140 |
| Public profile banner theming (`.user-page[data-movie-theme]` banner backdrop, glass sections/cards, controls/focus, dark fallback) | 1366–1596 |
| Account | 446–473 |
| Modals & toasts | 474–524 |
| Mobile layout | 525–590 |
| Player | 591–615 |
| Profiles/reviews/tags/messages/notifications block (second token set) | 616–638 |
| Avatars | 639–646 |
| Public profile | 647–670 |
| Tags | 671–691 |
| Reviews | 692–727 |
| Profile settings | 728–739 |
| Comment threads | 740–752 |
| Messages | 753–810 |
| Notifications | 811–831 |
| Share | 832–862 |
| Genre collections (wrapping labels, tiles, accents, ambient background, fixed 25-card pager) | 863–1246 |
| Performance (content-visibility etc.) | 1187–1231 |

Image theming has three scopes, all driven by the same validated inline
`--movie-background`/`--movie-surface`/`--movie-accent`/`--movie-text`/
`--movie-poster` values and fixed known properties. The movie route scope is
`body[data-movie-theme="true"]`: it recolors the shared page background, sticky
header/navigation, controls, borders and focus, renders a fixed blurred poster
backdrop (`body::after`) that stays visible below the hero while scrolling, and
styles the hero (`::before` poster blur plus `::after` gradient overlay) plus
lower sections (player, ratings, metadata, people, tags, review/rating editor,
tag editor and discussion/comments). Cast/crew, rating/review, tag and
discussion panels use a dense palette fallback and, only under
`@supports(color-mix + backdrop-filter)`, translucent glass surfaces with
`backdrop-filter: blur(...)` so the poster-derived backdrop shows through.
The catalog preview scope is `.film-preview[data-movie-theme="true"]`: the
palette and mini-card poster affect only the active expanded panel's inner
backdrop/tint, title, metadata, scores, actions, close control and focus, never
the grid, header or sibling cards.

The public profile scope is `.user-page[data-movie-theme="true"]`, applied by
`profile.js` only to the active connected `#/user/<id>` page from the validated
`banner_palette` and stored banner URL. Its `::before` layer renders the blurred
banner backdrop; `.profile-banner`, the avatar and labels stay visible, while
profile sections/cards reuse the same dense fallback plus translucent glass
tokens. The account settings shell and unrelated routes are not themed. All
three scopes derive muted/line/control colors and readable text/button/focus
states from the palette; a `prefers-reduced-motion: reduce` block disables their
transitions/animations. These rules do not change the permanent dark `:root`
tokens or catalog view preferences. `tests/player.test.js` owns the movie
route/CSS assertions, `tests/catalog-theme.test.js` owns the preview-panel
regressions, and `tests/image-theme-ui.test.js` covers the preview panel, movie
glass sections, profile banner ownership/reset and removal of the header theme
switch.

Change here when: any visual/layout/responsive behavior. Prefer editing existing
custom properties instead of hard-coding colors.

### `logo.svg`
Brand mark + favicon used via CSS `mask` and `link rel="icon"`.

### `Dockerfile` + `docker/default.conf.template`
- Image: `nginx-unprivileged:1.30.8-alpine`, runs as UID 101, port 8080, healthcheck on `/`.
- The single static-asset `COPY` line copies **22 files**: `index.html`, `app.js`,
  `auth.js`, `comments.js`, `config.js`, `crypto.js`, `profile.js`, `messenger.js`,
  `player.js`, `account-tabs.js`, `account-shell.js`, `genre-collections.js`,
  `catalog-controls.js`, `catalog-page.js`, `catalog-search.js`,
  `catalog-cards.js`, `movie-detail.js`, `social-state.js`, `movie-page.js`,
  `modal-ui.js`, `styles.css`, `logo.svg`, plus the nginx template.
- `API_UPSTREAM` env var (default `http://host.docker.internal:9999`) is substituted into the nginx template.
- nginx config: SPA fallback to `index.html`, security headers, `/api/` and `/health` proxying, and a special unbuffered `location = /api/v1/me/events` for SSE.

`.dockerignore` excludes tests, docs, node_modules, CI files from the image.

### `tests/` — node:test + jsdom
- `setup.js`: builds a JSDOM from the real `index.html` (scripts stripped), stubs `fetch` via `mockApi`, loads the real scripts in page order: `config.js`, `crypto.js`, `profile.js`, `messenger.js`, `auth.js`, `comments.js`, `player.js`, `account-tabs.js`, `account-shell.js`, `genre-collections.js`, `catalog-controls.js`, `catalog-page.js`, `catalog-search.js`, `catalog-cards.js`, `movie-detail.js`, `social-state.js`, `movie-page.js`, `modal-ui.js`, then `app.js`. Exports `app`, `window`, `document`, `ORIGIN`, `json`, `mockApi`, `resetApi`, `calls`, `flush`, `waitFor`.
- `comments.test.js` — 19 tests: feature registration and the `render`/`validate` contract; script and harness load order; root/reply rendering with ownership-sensitive actions, reply ordering and the two-visible-replies reveal; guest prompt through the real auth adapter; 1/300-Unicode validation, control-character stripping and counters; successful root/reply/edit/delete requests and DOM changes; API failures preserving errors, text and re-enabled controls; comments-fetch failure still rendering the movie with the empty state; and static packaging checks for `index.html`, `tests/setup.js`, lint/coverage, Docker `COPY` and the release archive.
- `auth.test.js` — 7 tests: feature registration and public `open`; opening through the real `#auth-button` adapter and switching via `.auth-switch button`; username/password/display-name validation with no requests; successful login contract, session, `login` event, modal close, social and route refresh; successful registration → login transition; API error display and submit re-enable; and static packaging checks for script order, CI scripts, Docker and the release archive.
- `api.test.js` — API client, CSRF/cookie headers, error mapping, stale session restore.
- `catalog.test.js` — grid/list toggle, filters, 100-per-page, preview/Escape; the `catalogControls` contract and search/filter behavior: registration, sanitization/max-length/space preservation, debounce scheduling, immediate submit, page reset, search delegation and heading focus; every filter group/option/label, numeric boundaries, chip add/remove/duplicate/20-item cap, apply, and full reset retaining page size. Also the `catalogPage` composition contract: single registration and route delegation through the app adapter with injected form adapters, exact Russian DOM before health/search, loading skeletons and awaited search/`skipHealth`, cleanup order, page-size select/stepper values/boundaries/status/page reset/search delegation without new persistence, and both grid/list transitions with class/state/preview positioning/localStorage/`aria-pressed`. Also the `catalogSearch` execution contract: registration and app adapters; search parameter/query generation and order, URL encoding, `auth:false`, filter validation/error paths; cache hit/miss/key/invalid-data/invalidation and debounce cancellation; abort/stale/route-transition guards; results DOM/order/count and preview integration through injected adapters; page fetch behavior and pagination boundaries/reset/delegation. Plus the genre-collections contract/routes: index/detail aliases, encoded and malformed genres, unknown/invalid genre handling, titles/navigation, exact `GET /api/v1/movies/collections?genre=` with `auth:false` and an abort signal, loading/empty/error/retry, provider order/100-film cap, generic long-label wrapping (`.genre-card-title` DOM/class plus the relevant CSS), smooth hover/focus exit without restarting and reduced-motion suppression, fixed 25-card client-side pages across fewer-than-25/exactly-25/more-than-25 records with a shorter final page, previous/next navigation and disabled boundaries, page reset when changing genre, no refetch during page navigation, no user-selectable page size, no client cache/fresh refetch, late success/failure and route-switch abort guards, and movie-card navigation. Shared script loading and packaging assertions live in `tests/feature-packaging.test.js` to keep this behavior suite focused.
- `catalog-theme.test.js` — compact standalone preview-theme regressions using the existing harness: the expanded preview takes the palette from its existing detail response and the poster from its mini-card without a duplicate request; application is atomic and isolated to the active panel (header, grid and sibling cards stay neutral); closing/aborting clears immediately; switching previews clears the outgoing panel; missing/malformed palette or poster and detail failure keep it neutral; and late success/failure from an older preview cannot apply or clear the newer panel, including same-card reopen.
- `image-theme-ui.test.js` — compact DOM/static-CSS regressions for the expanded catalog preview (detail palette plus mini-card poster, panel-only scope, close/switch reset), movie glass sections and reduced-motion selectors, public-profile banner palette/backdrop ownership plus missing/malformed palette and stale/same-id reset behavior, and absence of the header theme toggle/CSS/persistence while catalog view storage remains. These checks inspect selectors and written values only; they do not assert rendered contrast, blur or motion.
- `player.test.js` — player feature registration and the `render` contract through both `ext.player` and the `app.createPlayerSection` adapter; automatic movie-page placement under the detail hero; exact `GET /api/v1/movies/:id/player` path with `auth:false` and no logout on 401; trusted origin acceptance plus malformed/non-HTTP(S)/untrusted rejection; all iframe security attributes and cleaned title; loading/failure classes and invalid-ID behavior; the Russian load fallback; and static packaging checks for `index.html`, `tests/setup.js`, lint/coverage, Docker `COPY`, and the release archive. It also covers the `movieDetail` feature registration/adapter delegation, hero title/alternative/metadata/ratings/description/poster bounds and favorite/share/profile integration, people ordering/18-person cap/safe photos/fallbacks/empty state, fallback mark picker state/labels/signed-in and guest notes/callbacks, movie route composition and watch focus, and `movie-detail.js` loading/packaging exactly once before `social-state.js` and `app.js`. It now also covers the `moviePage` feature registration and thin `app.renderMovie` delegation; loading and exact movie/comments requests with `auth:false`; optional comments failure; stale route responses; successful DOM composition order and the review-versus-mark/tag fallback; watch focus/scroll; signed-in social refresh; movie failure/retry; and unchanged route behavior. It is also the regression owner for route theming: a valid four-color palette and validated poster are applied to the shared `body` root, not the article, and inherited by the sticky header/navigation, backdrop, hero and lower sections; malformed/partial/CSS-like palettes and missing/invalid posters keep the root neutral; theme markers/vars are cleared synchronously on navigation, movie change, loading, retry and error; late successes/failures and same-id revisits cannot apply or clear the active theme; and static CSS assertions cover the shared root, fixed poster backdrop, lower-section borders, controls/focus and reduced-motion. The separate preview-panel regressions live in `tests/catalog-theme.test.js`. `tests/feature-packaging.test.js` owns the shared exact-once script-order, lint/coverage, Docker and release checks for `movie-page.js`.
- `social-state.test.js` — 12 focused tests for the `socialState` feature: exactly-once registration and all four app-adapter delegations; signed-out no-op refresh and signed-in valid/invalid favorite/mark records with exact `?page=1&limit=50` requests; 401 warning suppression versus other refresh failure logging; favorite PUT/DELETE, state/control/toast updates, API failure and invalid-id/guest auth prompt; mark validation, exact `{ mark }` PUT body, picker/note/toast success and failure, guest/invalid marks; and movie-route refresh updating `#mark-note`/`#mark-picker` without changing the hash or route.
- `modal-ui.test.js` — 13 focused `modalUI` tests: exactly-once registration and the five app-adapter delegations; header/role/ARIA/wide composition and the close button; initial-focus priority and fallbacks; background inerting/exclusion/preserved inertness; replacing an open modal without recapturing state; connected/disconnected trigger focus restoration; interior/backdrop click and idempotent close; Escape closing only an open modal; confirm success/error/API formatting/retry and non-API fallback; and real auth/profile caller behavior. Shared script order and exactly-once package wiring checks live in `tests/feature-packaging.test.js`.
- `account.test.js` — account shell/`accountShell` contract and `render`/`renderTab` behavior; signed-out account route with no account API call; authenticated shell, `/api/v1/me` refresh, display-name/cache/header update and stale account/page guards; tab selection/dispatch, profile review precedence and list adapters; display-name validation/update/API failure/control recovery; password length/UTF-8 validation, exact payload, `password-changed`, field clearing/error/control recovery; delete modal open/cancel, exact request/payload, sign-out/redirect/toast, API failure and control state. Also the account tab/`accountTabs` contract and app-adapter compatibility; favorites request/state update, alias merging, same-title distinct films, empty/error/stale behavior; marks grouping with multiple saved aliases, canonical title/ID fallback, deletion of all grouped IDs, 404/retry and account/target guards; friends heading on/off, fallback name/avatar, safe links, remove failure/success, message eligibility and `compose`; and static packaging for `index.html`, `tests/setup.js`, lint/coverage, Docker `COPY` and the release archive, including `account-shell.js` once after `account-tabs.js` and before `app.js`; the shared feature registry/order inventory also includes `catalog-controls.js`, `catalog-page.js`, `catalog-search.js`, `catalog-cards.js`, `movie-detail.js`, `social-state.js`, `movie-page.js`, and `modal-ui.js` once after `genre-collections.js` and before `app.js`.
- `crypto.test.js` — key agreement, AAD/authentication, tampering, password re-wrap, payload normalization, vault.
- `helpers.test.js` — config validation, text/id/url helpers, routing, filter/comment validation.
- `notifications.test.js` — notification stack cap, tag rendering, review average, tag save payload.
- `realtime.test.js` — SSE lifecycle, cursor reconciliation, visibility/offline handling, account switch safety, message deletion, unlock-on-login.

Add tests here; the test harness loads the real files, so exports in `app.js:...` (bottom `module.exports`) are what unit tests can reach.

### `.github/workflows/`
- `ci.yml`: on non-`main` pushes and PRs to `main`; `npm ci`, `npm run lint`,
  `npm run coverage`, Qlty upload. The lint script contains
  `node --check auth.js`, `node --check comments.js`, `node --check player.js`,
  `node --check account-tabs.js`, `node --check account-shell.js`,
  `node --check genre-collections.js`, `node --check catalog-controls.js`,
  `node --check catalog-page.js`, `node --check catalog-search.js`,
  `node --check catalog-cards.js`, `node --check movie-detail.js`,
  `node --check social-state.js`, `node --check movie-page.js`, and
  `node --check modal-ui.js`; the coverage script contains
  `--test-coverage-include=auth.js`,
  `--test-coverage-include=comments.js`, `--test-coverage-include=player.js`,
  `--test-coverage-include=account-tabs.js`,
  `--test-coverage-include=account-shell.js`,
  `--test-coverage-include=genre-collections.js`,
  `--test-coverage-include=catalog-controls.js`,
  `--test-coverage-include=catalog-page.js`,
  `--test-coverage-include=catalog-search.js`,
  `--test-coverage-include=catalog-cards.js`,
  `--test-coverage-include=movie-detail.js`,
  `--test-coverage-include=social-state.js`,
  `--test-coverage-include=movie-page.js`, and
  `--test-coverage-include=modal-ui.js`, so all feature modules are gated
  exactly like the core.
- `release.yml`: on `main` push or manual; runs CI, builds the Docker image,
  smoke-tests it, packages the static tarball (including `auth.js`,
  `comments.js`, `player.js`, `account-tabs.js`, `account-shell.js`,
  `genre-collections.js`, `catalog-controls.js`, `catalog-page.js`,
  `catalog-search.js`, `catalog-cards.js`, `movie-detail.js`,
  `social-state.js`, `movie-page.js`, and `modal-ui.js`), and publishes GitHub
  Release `v1.0.<run_number>`.

### `.agents/skills/`
Agent tooling/instructions only. **Not part of the shipped app**; ignore when editing runtime code.

---

## 4. Routing reference

| Hash | `kind` | Rendered by | Auth |
| --- | --- | --- | --- |
| `#/` | `catalog` | `renderCatalog` adapter (`app.js:1061`) → `ext.catalogPage.render` (`catalog-page.js:46`) | public |
| `#/collections` | `collections` | `renderCollections` adapter (`app.js:1030`) → `ext.genreCollections.renderCollections` (`genre-collections.js:422`) | public |
| `#/collections/<genre>` | collection | `renderCollection` adapter (`app.js:1054`) → `ext.genreCollections.renderCollection` (`genre-collections.js:805`) | public |
| `#/collection/<genre>`, `#/collections?genre=<genre>` | collection | same; aliases and encoding handled by `ext.genreCollections.matchRoute` (`genre-collections.js:128`) | public |
| `#/movie/<id>` | `movie` | `renderMovie` adapter (`app.js:1343`) → `ext.moviePage.render` (`movie-page.js:106`) composes `ext.movieDetail`, `ext.player`, `ext.profile`, and `ext.comments` callbacks and applies the validated palette/poster theme to the shared page root | public |
| `#/movie/<id>/watch` | `movie` (+`watch`) | `ext.moviePage.render`, scrolls/focuses the player section | public |
| `#/user/<id>` | `user` | `ext.profile.renderUser` (`profile.js:261`) renders the active public profile and applies its validated banner palette/backdrop only while that view and route are current | public |
| `#/profile` | `profile` | `renderAccount` adapter (`app.js:1326`) → `ext.accountShell.render` → profile tab | required |
| `#/favorites` | `favorites` | `renderAccount` adapter → `ext.accountShell.render` → favorites list | required |
| `#/friends` | `friends` | `renderAccount` adapter → `ext.accountShell.render` → friends list | required |
| `#/messages` | `messages` | `ext.messenger.renderMessages` (`messenger.js:1186`) | session + key |
| `#/messages/<id>` | `messages` | same, opens conversation `<id>` | session + key |

`currentRoute()` (`app.js:835`) first delegates to
`ext.genreCollections.matchRoute`, then parses `ID_ROUTES` and `STATIC_ROUTES`;
anything unknown falls back to the catalog.

---

## 5. State, events, persistence

**In-memory `state` (`app.js:93`):** `user`, `catalogView`, `filters`
(query/page/limit/year/rating/type/sort/genre/country), `favorites` (Set),
`marks` (Map), search abort/timer/request-id, `accountTab`, `socialPages`,
catalog cache. There is no theme field or user theme preference. The `state`
object stays in `app.js`; `social-state.js` receives it through `core` and is the
writer for favorite/mark refresh and requests, while `signOut` still clears both
collections. Feature-local state stays inside its module (for example
`modal-ui.js` owns the modal trigger/background, `movie-page.js` owns the active
movie render and route theme lifecycle, `catalog-cards.js` owns the active
preview panel/theme, and `profile.js` owns the active public-profile view and
banner theme).

**Persisted in `localStorage`:** `treviewer.catalogView` and `treviewer.user`
(id + display name cache only). No theme preference is persisted; only catalog
view persistence remains.

**Session:** HttpOnly cookie set by the API (30 days). JS never sees the token.
All mutating requests carry `X-Requested-With: treviewer`.

**Event bus events (`on`/`emit`):**
- `session` — restored/login session ready (`{ user }`).
- `login` — successful login (`{ user, password }`); emitted by `auth.js`, used by messenger to unlock/wrap keys.
- `logout` — session cleared.
- `password-changed` — `{ oldPassword, newPassword }`, messenger re-wraps key.
- `compose` — `{ user }`, jump to conversation from a profile.

**IndexedDB (`messenger.js`):** private key `identity:<uid>`, notification vault
`vault:<uid>`, event cursor `event-cursor:<uid>` (legacy `cursor:<uid>`).

---

## 6. API surface used by the frontend

All paths are relative (`CONFIG.apiBaseUrl`), responses unwrapped from `{ data }`.

| Feature | Endpoints |
| --- | --- |
| Health | `GET /health` |
| Auth | `POST /api/v1/auth/login`, `POST /api/v1/auth/register` (owned by `auth.js`), `POST /api/v1/auth/logout` |
| Me | `GET /api/v1/me` (account shell refresh) |
| Catalog | `GET /api/v1/movies/search` (owned by `catalog-search.js`; `query,page,limit,year_from,year_to,rating_from,rating_to,genre,country,type,sort`) |
| Collections | `GET /api/v1/movies/collections?genre=<encoded genre>` (owned by `genre-collections.js`, `auth:false`; no pagination parameters — the up-to-100 result is paged client-side in fixed 25-card pages) |
| Movie | `GET /api/v1/movies/:id`, `GET /api/v1/movies/:id/comments` (initial fetch in `movie-page.js`, `auth:false`), `GET /api/v1/movies/:id/player` (owned by `player.js`, `auth:false`) |
| Comments | `POST /api/v1/movies/:id/comments`, `PATCH/DELETE /api/v1/comments/:id` |
| Profile/users | `GET /api/v1/users/:id` (optional server-validated `banner_palette` alongside `banner_url`), `GET /api/v1/users/:id/public-key` |
| Settings | `PATCH /api/v1/me`, `PUT /api/v1/me/password`, `POST /api/v1/me/delete` (owned by `account-shell.js`) |
| Favorites | `GET /api/v1/me/favorites?page=1&limit=50`, `PUT/DELETE /api/v1/me/favorites/:id` (state/request handling owned by `social-state.js`; list rendering by `account-tabs.js`) |
| Marks | `GET /api/v1/me/marks?page=1&limit=50`, `PUT /api/v1/me/marks/:id` (state/request handling owned by `social-state.js` and reused by the fallback mark picker; list/removal by `account-tabs.js`) |
| Reviews | `GET /api/v1/me/reviews`, movie review/tag endpoints used by `profile.js` |
| Friends | `GET/POST /api/v1/me/friends`, `DELETE /api/v1/me/friends/:id` (list/removal and message eligibility owned by `account-tabs.js`) |
| Keys | `GET/PUT /api/v1/me/keys` |
| Messages | `GET /api/v1/me/conversations`, `POST /api/v1/me/conversations/:peer/messages`, `GET /api/v1/me/messages/updates?since=&after_id=`, `PATCH/DELETE` message endpoints |
| Realtime | `GET /api/v1/me/events` (SSE) |

Note: `profile.js` also uses `/api/v1/me/reviews` and tag/review endpoints; the
README's endpoint table is the canonical high-level list. `banner_palette` is an
optional additive field on profile responses that already return `banner_url`;
it is derived server-side from the stored banner, is omitted when the banner is
absent/invalid/undecodable, and does not change existing fields or response
compatibility. The frontend falls back to the ordinary dark profile when it is
missing or invalid.

---

## 7. Security model (do not break)

- CSP is strict: only same-origin scripts/styles/connections; frames only the trusted player origin.
- Never use `innerHTML` with user data; use `textContent` / `node({ text })`.
- Player URLs are validated in `player.js` against the exact `trustedPlayerOrigins` allowlist; the `iframe` is sandboxed with `referrerpolicy="no-referrer"`. Keep the `frame-src` CSP source aligned.
- Message thumbnails in chat are fetched from our API by movie id, not from sender-supplied URLs (anti-tracker).
- Private keys are non-extractable `CryptoKey`s in IndexedDB; only password-wrapped keys go to the server.
- Do not add secrets to `config.js` (public).
- Auth credentials stay in the login/register request body only; they are never
  stored, logged, or put into URLs. The session itself is the API's HttpOnly cookie.
  `auth.js` must not read token internals or bypass `setSession`/`emit`.

---

## 8. Where to look / change by task

| Task | Start here |
| --- | --- |
| Add/adjust a route | `currentRoute` (`app.js:835`), `titleForRoute` (`869`), `navigate` (`877`), `ROUTE_TITLES` (`860`) |
| Shared feature script loading and packaging | `tests/feature-packaging.test.js` |
| Modal open/close/focus/inert/backdrop/confirm | `modal-ui.js` `createModalHeader` (`47`), `openModal` (`84`), `closeModal` (`152`), `openConfirmModal` (`168`), `isOpen` (`41`); app adapters `app.js:1264–1282`; global Escape `app.js:1457–1470`; `tests/modal-ui.test.js` |
| Catalog search form, filter panel, chips, reset | `catalog-controls.js` `createCatalogSearch` (`24`), `createFilters` (`129`), `filterInput` (`365`), `cleanNumericInput` (`394`), `chipsSelect` (`430`), `resetFilters` (`578`); adapters `app.js:999–1013`; `tests/catalog.test.js` |
| Catalog page composition/page size/view controls | `catalog-page.js` `render` (`46`), `createCatalogPageSize` (`157`), `createCatalogViewToggle` (`209`); adapter `renderCatalog` (`app.js:1061`); shared `createSkeletons` (`app.js:1065–1081`); `tests/catalog.test.js` |
| Catalog search execution/API/cache/pagination | `catalog-search.js` `buildSearchParams` (`91`), `searchMovies` (`160`), cache helpers (`202`/`217`), `fetchCatalogPage` (`265`), `renderSearchResults` (`343`), `renderPagination` (`433`); adapters `searchMovies`/`validateSearchFilters`/`renderSearchResults` (`app.js:1121–1131`) |
| Catalog results/preview/cards | `catalog-search.js` `renderSearchResults` (`343`); `catalog-cards.js` `openCatalogPreview` (`97`), `posterElement` (`180`), `createMovieCard` (`243`), and isolated preview-panel theming; app adapters at `app.js:1086–1152`; `tests/catalog.test.js`, `tests/catalog-theme.test.js` |
| Missing catalog fields or posters | `catalog-search.js` `isCompleteCatalogMovie` (`326`); `app.js` `posterUrls` (`1106`); `catalog-cards.js` poster render/fallback; `tests/catalog.test.js` |
| Genre collections | `genre-collections.js` `decorateGenreTile` (`295`: wrapping, pointer/focus and WAAPI handoff), `handleMotionPreference` (`104`), `createCollectionAmbient` (`590`), `matchRoute` (`213`), `titleForRoute` (`245`), `renderCollections` (`643`), `fetchCollection` (`742`), `normalizeCollectionMovies` (`751`), `collectionPageCount` (`783`), `renderCollectionPagination` (`818`), `goToCollectionPage` (`878`), `renderCollectionResults` (`908`), `renderCollectionError` (`963`), `renderCollection` (`1027`); adapters `app.js:1018–1054`; `tests/catalog.test.js` |
| Movie page loading/composition/theme | `movie-page.js` `render` (`106`), `reset` (`73`), loading shell (106–126), exact movie/comments requests (128–149), current-render/stale guard (44–51, 151–153, 195–197), composition order (155–193), `applyRouteTheme` (`79`) for shared route-root apply/reset, watch/social (199–207), error/retry (208–244); shared validation/apply primitives `createMovieTheme` (`app.js:338`)/`applyMovieTheme` (`388`)/`clearMovieTheme` (`373`); adapter `renderMovie` (`app.js:1343–1345`); `movie-detail.js` `createDetailHero` (`28`), `createPeople` (`244`), `createMarkSection` (`367`); app adapters `app.js:1347–1357`; movie/preview theme CSS in `styles.css:397–1140`, profile banner theme CSS in `styles.css:1366–1596`; `tests/player.test.js`, `tests/catalog-theme.test.js`, `tests/image-theme-ui.test.js` |
| Player blank/untrusted | `player.js` `render` (`25`), `fetchPlayerUrl` (`58`), `createPlayerFrame` (`79`), `loadPlayer` (`93`); adapter `createPlayerSection` (`app.js:1256–1258`); `trustedPlayerOrigins` in `config.js`, `frame-src` in `index.html` |
| Comments/replies/edit/delete | `comments.js` `render` (`28`), `buildCommentTree` (`152`), `createCommentThread` (`178`), `openReplyForm` (`211`), `createCommentForm` (`296`), `validate` (`379`), `editComment` (`447`), `deleteComment` (`510`); adapter `validateComment` (`app.js:1251–1253`); `tests/comments.test.js` |
| Login/register/session | `auth.js` `open` (`38`); adapter `openAuthModal` (`app.js:1284–1286`); `restoreSession` (`694`), `setSession` (`652`), `signOut` (`670`); call sites in `requireAuth` (`720`, callback `730`), header (`735`, callback `755`), comments guest prompt (`comments.js:62`), mobile guard (`app.js:1422`); `tests/auth.test.js` |
| Favorites/marks/friends lists | `account-tabs.js` `renderFavorites` (`27`), `renderMarks` (`54`), `removeMarks` (`105`), `renderFriends` (`133`), `openFriendMessage` (`197`); adapters `renderFavoritesTab` (`app.js:1332`), `renderMarksTab` (`app.js:1336`), `renderFriendsTab` (`app.js:1340`); dispatch `ext.accountShell.renderTab` (`account-shell.js:214–254`); `tests/account.test.js` |
| Favorite/mark state and requests | `social-state.js` `refreshSocialState` (`23`), `toggleFavorite` (`141`), `isValidMark` (`194`), `setMark` (`201`); app adapters `app.js:1229–1249`; movie-detail callbacks `app.js:1501–1506`; callers `restoreSession` (`app.js:694`), signed-in `renderMovie` (`movie-page.js:223–225`), post-login auth; `tests/social-state.test.js` |
| Account shell/profile settings/delete | `account-shell.js` `render` (`35`), `renderTab` (`214`), `createProfileTab` (`256`), `openDeleteAccountModal` (`588`); adapter `renderAccount` (`app.js:1324–1328`); `tests/account.test.js` |
| Profile page/settings/avatar | `profile.js`; `renderUser` (`261`), `bannerThemeUrl` (`212`), `applyProfileTheme` (`238`), `createSettingsPanel` (`769`) |
| Reviews/tags | `profile.js`; `createReviewSection` (`311`), `createTagSection` (`442`), `renderMyReviews` (`718`) |
| Messaging/keys/notifications/share | `messenger.js`; keys 75–268, realtime 332–684, notifications 685–890, share 1299–1400 |
| Encryption bug | `crypto.js` (all) |
| Theme/responsive/layout | permanent dark tokens on `:root`; movie route theme (`397–926`), catalog preview theme (`927–1140`), public-profile banner theme (`1366–1596`), responsive block at `1220` |
| CSP / allowed origins | `index.html` meta, `config.js` |
| Docker/proxy/SSE buffering | `Dockerfile`, `docker/default.conf.template` |
| CI/release/packaging | `.github/workflows/ci.yml`, `release.yml`, `package.json` |
| Tests/harness | `tests/setup.js` and the matching `*.test.js` |

---

## 9. Conventions & gotchas

- Keep files framework-free; use `node()`/`button()` builders rather than string HTML.
- `app.js` is intentionally one IIFE. Use the section headers and the line index above to navigate. Prefer adding small helpers near their section.
- Feature modules must not depend on each other; communicate through `core` (`api`, `node`, `state`, events) and `ext` only where app.js already does.
- `app.js` must not duplicate feature implementations. The auth form lives only
  in `auth.js`; shared modal header/open/close/focus/inert/backdrop/confirm
  mechanics live only in `modal-ui.js`; the comments UI lives only in
  `comments.js`, the player section/security logic lives only in `player.js`,
  the movie-detail hero,
  people, and fallback mark picker live only in `movie-detail.js`, the
  favorites/fallback marks/friends lists live only in `account-tabs.js`, the
  account page shell/profile settings/deletion flow lives only in
  `account-shell.js`, the genre collection routes/fetch/render/abort logic lives
  only in `genre-collections.js`, the catalog search form, filter panel,
  numeric/chip inputs and base reset live only in `catalog-controls.js`, catalog
  page composition, page-size controls and the grid/list view toggle live only in
  `catalog-page.js`, and catalog filter validation, API/request construction,
  cache, page fetching, results and pagination live only in
  `catalog-search.js`, favorite/mark refresh, validation, requests and
  state/UI updates live only in `social-state.js`, the movie-route page
  loading/composition plus shared route-root theme lifecycle live only in
  `movie-page.js`, the reusable palette/poster validation and CSS-variable
  primitives live in `app.js`, and the isolated expanded-preview theming lives
  only in `catalog-cards.js`. `openAuthModal` is an
  adapter; the comments guest prompt receives it through `core`, and all
  header/mobile call sites keep calling that adapter. `validateComment` is only a
  thin adapter to `ext.comments.validate`; `createPlayerSection` is only a
  compatibility adapter to `ext.player.render`; `createDetailHero`/
  `createPeople`/`createMarkSection` are thin adapters to `ext.movieDetail`;
  `renderFavoritesTab`, `renderMarksTab`, and `renderFriendsTab` are
  compatibility adapters to `ext.accountTabs`; `renderAccount` is only the route
  adapter to `ext.accountShell.render`; `renderCollections`/`renderCollection`
  plus the collection helper exports are thin adapters to
  `ext.genreCollections`; `createCatalogSearch`, `createFilters`, and
  `resetFilters` are thin adapters to `ext.catalogControls`; `renderCatalog` is
  the route adapter to `ext.catalogPage.render`;   `searchMovies`,
  `validateSearchFilters`, and `renderSearchResults` are thin adapters to
  `ext.catalogSearch`; `refreshSocialState`/`toggleFavorite`/`isValidMark`/
  `setMark` are thin adapters to `ext.socialState`; `createModalHeader`/
  `openModal`/`closeModal`/`openConfirmModal`/`isOpen` are thin adapters to
  `ext.modalUI`; and `renderMovie` is only the route adapter to
  `ext.moviePage.render`. `app.js` still owns global hash parsing, collection
  route dispatch/titles, movie route ownership and dispatch, route-exit
  cancellation, inline previews, movie cards/posters, the shared
  `createSkeletons` helper, the toast region/functions, the global keyboard
  handler, shared `state`, session lifecycle and routing. Tab dispatch and the
  profile-review precedence on the marks tab live in `account-shell.js`. The
  movie-detail extraction is presentation-only; it did not move API calls or
  routing. The social-state extraction moved only request/state handling; it did
  not move session, routing, toast/error primitives or the shared `state`. The
  movie-page extraction moved only movie-route loading/composition and the
  shared route-root theme lifecycle; route parsing, `setMain`, session,
  shared DOM primitives, the shared theme primitives and the other feature
  implementations stay where they are. The preview-panel theming is scoped
  inside `catalog-cards.js` and does not recolor the catalog page. The
  public-profile banner theme is owned by `profile.js`, guarded by its active
  view plus the current `#/user/<id>` route; a missing/invalid palette or banner,
  a stale response, or leaving the route removes it and keeps the dark profile.
  The modal extraction moved only modal
  mechanics, confirmation composition and private trigger/background state; the
  keyboard handler, toast primitives, auth/profile route entry points and their
  callers stay in `app.js`.
- `npm run lint` is only a syntax check (`node --check`), not a linter — still run it after edits.
- Tests load the real scripts; after changing `app.js` exports (`module.exports` at the bottom), confirm `tests/` imports still resolve.
- Hash routing + `setMain` means an async render must re-check `currentRoute()` before mutating the DOM to avoid writing into a stale page (see `movie-page.js` `render(id)`); the shared route theme uses the same current-render guard and is cleared synchronously before navigation, so stale or same-id responses cannot apply or clear another theme. The catalog preview uses its own active-preview/card/controller guard and clears only its panel.
- `profile.js`, `messenger.js`, `auth.js`, `comments.js`, `player.js`,
  `account-tabs.js`, `account-shell.js`, `genre-collections.js`,
  `catalog-controls.js`, `catalog-page.js`, `catalog-search.js`,
  `catalog-cards.js`, `movie-detail.js`, `social-state.js`, `movie-page.js`, and
  `modal-ui.js` are loaded **before** `app.js`; if
  you reference `core` at module top level it will be undefined. Use the
  `feature(core)` factory and hooks.

## 10. Agent workflow

- Start in the current Git worktree. Record the branch and full HEAD, then
  read this map and the local `AGENTS_CHANGELOG.md` before editing.
- Validate the relevant file and line references against the code. Update
  this map when routes, interfaces, file locations or behavior change.
- The supervisor records one report per agent through the global
  `~/.config/opencode/bin/project-journal` command. It adds the final
  branch and HEAD and serializes concurrent journal writes.
- Check earlier unresolved issues against the current branch before
  marking them resolved. Record which tests actually ran and their outcome.

## 11. Follow-up decomposition roadmap (after phase 15)

Phase 1 extracted the self-contained auth modal. Phase 2 extracted the movie
comments UI into `comments.js`. Phase 3 extracted the movie player into
`player.js`. Phase 4 extracted only the favorites, fallback marks, and friends
list tabs into `account-tabs.js`. Phase 6 extracted the account page shell,
profile settings tab, and deletion flow into `account-shell.js`. Phase 7
extracted genre collection route recognition, fetching, rendering, cards and
abort/stale guards into `genre-collections.js`, leaving global routing/dispatch
and thin adapters in `app.js`. Phase 8 extracted only the catalog search form,
filter panel/inputs/chips and base filter reset into `catalog-controls.js`.
Phase 9 extracted only catalog page composition, page-size controls and the
grid/list view toggle into `catalog-page.js`, leaving the thin `renderCatalog`
adapter and the shared `createSkeletons` helper in `app.js`. Phase 10 extracted
only catalog filter validation, API parameter/request construction, abort/stale
guards, the visible-page cache, page fetching, results and pagination into
`catalog-search.js`, leaving route ownership/route-exit cleanup, the thin
`searchMovies`/`validateSearchFilters`/`renderSearchResults` adapters and the shared
`createSkeletons` helper in `app.js`. Phase 11 extracted inline previews, cards
and poster rendering into `catalog-cards.js`, leaving route ownership and thin adapters in
`app.js`. Phase 12 was a bounded **presentation-only** extraction: only
`createDetailHero`, `createPeople`, `createMarkSection`, and their private
presentation helpers moved to `movie-detail.js`; `app.js` retained movie route
ownership, `renderMovie` orchestration, movie/comment API calls, the route/stale
guard, player/comments/profile placement, watch focus, social state, and the
three thin adapters. That left `app.js` at 2,107 lines.

Phase 13 is a bounded **state/request** extraction: only `refreshSocialState`,
`toggleFavorite`, `isValidMark`, `setMark` and their required private helpers
moved to `social-state.js`; `app.js` retains shared `state`, `setSession`/
`signOut`/`restoreSession`, route ownership, `requireAuth`, toast/error
primitives, `isFavorite`/`getMark`, and the four thin adapters plus test exports.
Phase 14 is a bounded **movie-route page** extraction: only the `renderMovie`
page-loading/composition implementation and its private back-link helper moved
to `movie-page.js`; `app.js` retains route parsing/dispatch, `setMain`, shared
DOM primitives, session lifecycle, and the thin `renderMovie(id)` adapter. The
feature preserves the exact movie/comments requests, comments `[]` fallback,
error text/retry, stale-route guard, DOM order, watch focus/scroll, and signed-in
social refresh.

Phase 15 is a bounded **modal mechanics** extraction: only `createModalHeader`,
`openModal`, `closeModal`, `openConfirmModal`, `isOpen`, the confirmation
composition and the private `modalTrigger`/`modalBackground` state moved to
`modal-ui.js`. `app.js` retains the toast region/functions, the global keydown
handler, the route/auth entry points (`openAuthModal`, `openPublicProfile`,
`addFriend`), the five thin modal adapters and the test exports. The feature
preserves first-open trigger/background capture, inert exclusion, wide/role/ARIA
composition, initial-focus priority, repeated replacement without recapture,
backdrop close, idempotent close, connected-trigger focus restoration, Russian
confirmation labels, confirm disable/close/retry-on-error behavior and Escape
closing only an open modal. The measured `app.js` size is now 1,610 lines, down
158 lines from the phase-14 base of 1,768 (~8.9%) and 288 lines from the phase-13
base of 1,898 (~15.2%); this does not mean the app is fully decomposed.

Remaining candidates for separate bounded phases include a separately scoped
API client or API/session boundary (session work must keep session lifecycle,
`requireAuth`, and the 401/logout contract intact); the header/theme/
public-profile bridge and its small shared DOM dependencies; and the shared
display helpers (`posterUrls`, `createSkeletons`, `posterElement`/
`createMovieCard` adapters), which should move only with a clear injected
frozen-core contract. These are opportunities, not a claim that the app is fully
decomposed. This map records source layout and static packaging only; it does
not assert that lint, coverage, Docker, or release checks have been run for
phase 15.

Each extraction should keep the `TREVIEWER_FEATURES` + frozen `core` contract,
add the module before `app.js` in `index.html` and `tests/setup.js`, and update
`package.json` lint/coverage, the Docker `COPY` list, the release static archive,
this map, and the changelog.
