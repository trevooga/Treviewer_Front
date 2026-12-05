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
| Styling | plain CSS, custom properties, dark/light theme |
| Routing | hash-based (`#/`, `#/movie/<id>`, `#/collections`, …) |
| State | module-local `state` object in `app.js` + a small `localStorage` cache |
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
`player.js`, and `account-tabs.js`; the CI workflow runs these exact scripts, so
the feature modules are covered by the same gates as the core.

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
        app.js      -> reads config, builds core, calls feature(core), boots

app.js owns:  DOM helpers, API client, session, routing, header, catalog,
              genre collections, movie page shell and player placement,
              modal infrastructure, public-profile bridge, account shell and
              account-tab dispatch.
              The comments UI lives in comments.js; app.js keeps its validation
              adapter and movie-page render wiring. The player section lives in
              player.js; app.js keeps the `createPlayerSection` test adapter and
              the movie-page placement/watch-focus wiring. The account list tabs
              live in account-tabs.js; app.js keeps the account shell, tab
              dispatch, and thin `renderFavoritesTab`/`renderMarksTab`/
              `renderFriendsTab` adapters.
Feature modules receive a frozen `core` object from app.js and register
extensions in `ext[name]`; app.js calls them through `ext.profile`,
`ext.messenger`, `ext.auth` (auth only via the small `openAuthModal` adapter),
`ext.comments`, `ext.player`, and `ext.accountTabs`. This is the
dependency-injection contract.
```

**Feature contract:** a module is an IIFE that ends with
`(globalThis.TREVIEWER_FEATURES ||= []).push(feature);`.
`feature(core)` returns an object with a `name` (becomes `ext[name]`) plus
public methods. The `core` object is assembled in `initFeatures()` (`app.js:5035–5057`).
When adding a new module, follow this exact pattern and add the `<script>`
before `app.js` in `index.html` (and require it before `app.js` in `tests/setup.js`).

---

## 3. File-by-file map

### `index.html` (74 lines)
Static shell only. Contains:
- Content-Security-Policy meta (`connect-src 'self'`, `frame-src https://kinodivbox.github.io`, Google Fonts allowances, `img-src` includes `blob:`).
- Header/nav, mobile nav, footer, and mount points:
  - `#main-content` — every route renders here.
  - `#modal-root` — modals (including the auth modal from `auth.js`).
  - `#toast-region` — toasts.
  - `#notify-stack` / `#notify-panel` — messenger notification UI (filled by `messenger.js`).
  - `#startup-screen` — splash.
- Script tags in dependency order: `config.js`, `crypto.js`, `profile.js`,
  `messenger.js`, `auth.js`, `comments.js`, `player.js`, `account-tabs.js`,
  `app.js`. **Order matters:** `auth.js`, `comments.js`, `player.js`, and
  `account-tabs.js` must load before `app.js`, which calls their factories. All
  are deferred, so the feature registration order is preserved.

Change here when: adding a global UI mount point, script file, or CSP source.

### `config.js` (33 lines)
Single environment-specific file exposed to the browser. Defines
`window.TREVIEWER_CONFIG` (frozen):
`apiBaseUrl`, `appName`, `requestTimeoutMs`, `searchDebounceMs`, `pageSize`,
`trustedPlayerOrigins`, `filterOptions.genres/countries`.
Never put secrets here. Validated/clamped by `validateConfig` (`app.js:17`).

Change here when: pointing the frontend at another API, page size, trusted player domain, or filter lists.

### `app.js` (5,125 lines) — core application
The largest file. Use the line index below. Wrapped in an IIFE with `"use strict"`.
The auth-modal form itself has moved to `auth.js`; `app.js` keeps only the
`openAuthModal(mode)` adapter and the core wiring. The movie comments UI has moved
to `comments.js`; `app.js` keeps the initial fetch in `renderMovie`, the
`validateComment` test adapter, and the frozen-core wiring. The player section
has moved to `player.js`; `app.js` keeps the `createPlayerSection` test adapter,
the `renderMovie` placement, and the watch-route focus behavior. The favorites,
fallback marks, and friends list tabs have moved to `account-tabs.js`; `app.js`
keeps the account shell (`renderAccount`), `renderAccountTab` dispatch, the thin
compatibility adapters, and the frozen-core wiring.

| Area | Lines | What it does |
| --- | --- | --- |
| Config validation & constants | 10–133 | `validateConfig` (17), `normalizeFilterOptions` (66), `CONFIG` (86), collection genre constants (92–132) |
| DOM refs & `state` | 134–208 | `$` (134), `main` (137), `modalRoot` (138), `toastRegion` (139), global mutable state (145) |
| User cache | 210–245 | `cachedUser` (210), `storeUserCache` (228), `isSignedIn` (243) (display name only; session is an HttpOnly cookie) |
| Event bus + module registry | 247–273 | `on` (254), `emit` (264), `listeners` (251), `ext` (252) |
| Utility helpers | 274–348 | `mediaUrl` (275), `clampInt` (279), `isPositiveID` (289), `cleanText` (298), `cleanSearchInput` (325), `utf8Length` (331), `validHttpUrl` (337) |
| DOM builders | 350–528 | `node` (350), `button` (447), `clear` (467), `setMain` (479), `showToast` (503) |
| API client | 530–698 | `ApiError` (530), `api` (543: timeout, abort linking, CSRF header, JSON, credentials) |
| Session lifecycle | 699–792 | `readApiError` (699), `setSession` (710), `signOut` (728), `restoreSession` (752), `requireAuth` (778) |
| Header & theme | 793–879 | `renderHeader` (793), `applyTheme` (853) |
| Routing | 880–1037 | `ID_ROUTES` (880), `COLLECTION_ROUTES` (886), `STATIC_ROUTES` (891), `currentRoute` (900), `ROUTE_TITLES` (943), `titleForRoute` (954), `navigate` (962) |
| SVG/logo helpers | 1039–1079 | `svgNode` (1039), `lineIcon` (1051), `createLogo` (1062), `reducedMotion` (1066), `focusCatalogHeading` (1070) |
| Catalog UI | 1081–1655 | `createCatalogSearch` (1081), filters, chips, numeric inputs, reset |
| Genre collections | 1656–2178 | `genreSlug` (1658), `collectionHash` (1662), `renderCollections` (1820), `fetchCollection` (1918), `normalizeCollectionMovies` (1927), `renderCollectionResults` (1959), `renderCollectionError` (1996), `loadCollection` (2019), `renderCollection` (2047) |
| Catalog rendering | 2179–2458 | `renderCatalog` (2179), page-size control, grid/list toggle, skeletons, filter validation, `buildSearchParams` (2432) |
| Search execution | 2459–2650 | request IDs/abort, `searchMovies` (2494), cache helpers, `fetchCatalogPage` (2590: sequential 50-film batches) |
| Inline catalog preview | 2651–2770 | `closeCatalogPreview` (2651), `positionCatalogPreview` (2687), `openCatalogPreview` (2702), `catalogDescription` (2755), `paintCatalogPreview` (2759) |
| Results/pagination | 2771–2957 | `posterUrls` (2771), `isCompleteCatalogMovie` (2782), `catalogEmptyState` (2790), `renderSearchResults` (2799), `renderPagination` (2884) |
| Cards/posters | 2958–3158 | `posterElement` (2958), `createMovieCard` (3021), `readableType` (3119), `formatNumber` (3139), `pluralFilms` (3155) |
| Health check | 3159–3172 | `checkHealth` |
| Movie page | 3174–3745 | `renderMovie` (3174: fetches movie + comments page 1/limit 50, places `ext.player`, handles watch focus), `createDetailHero` (3316), `createPeople` (3534), `createMarkSection` (3657) |
| Social state | 3747–3982 | `refreshSocialState` (3747), `toggleFavorite` (3865), `isValidMark` (3918), `setMark` (3925) |
| Comment test adapter | 3984–3986 | `validateComment(text)` delegates to `ext.comments.validate(text)` |
| Player test adapter | 3988–3991 | `createPlayerSection(movie)` delegates to `ext.player.render(movie)`; implementation lives in `player.js` |
| Modal infrastructure | 3993–4176 | `createModalHeader` (3993), `openModal` (4030), `closeModal` (4088), `openConfirmModal` (4104) |
| Auth adapter | 4178–4180 | `openAuthModal(mode)` delegates to `ext.auth.open(mode)` only |
| Public profile bridge | 4182–4216 | `openPublicProfile` (4182), `addFriend` (4187) |
| Account | 4218–4884 | `renderAccount` (4218), `renderAccountTab` (4393), profile edit tab, delete account |
| Account-tab adapters | 4886–4898 | `renderFavoritesTab` (4888), `renderMarksTab` (4892), `renderFriendsTab` (4896) delegate to `ext.accountTabs`; implementations live in `account-tabs.js` |
| Shared movie lookup | 4900–4921 | `fetchMovies` (4900), `fetchMovieEntries` (4904) (pairs each result with the requested ID) |
| Boot | 4923–5057 | `loadInitialPage` (4923), `boot` (4948), `initFeatures` (5035–5057: frozen core, including auth's `setSession`/`refreshSocialState` and `openAuthModal` on 5040), guarded startup (5059–5074) |
| Test exports | 5076–5123 | `module.exports`; the IIFE closes at 5125 |

**Important behaviors in `app.js`:**
- `api()` (`app.js:543`) always sends `X-Requested-With: treviewer`, `credentials: "same-origin"`, `redirect: "error"`, applies a timeout, and unwraps `payload.data`. `auth:false` skips global 401 logout behavior.
- Catalog searches use `AbortController`. Starting another search or leaving the catalog cancels the previous request.
- `renderSearchResults` shows catalog cards with a title, short or full description, and a valid poster URL. Images load lazily. The catalog tries the full poster when the preview fails and removes cards with no loadable poster.
- Catalog pagination follows the server's total and page boundaries. The displayed page can contain fewer cards after filtering, including zero.
- `setMain()` replaces `#main-content` synchronously to avoid view-transition races.
- The Friends tab and mobile profile use the `renderFriendsTab` adapter to `ext.accountTabs.renderFriends` with the API's avatar URL, the recipient's messaging permissions, and the same remove action; the mobile profile passes `{ showHeading: false }`. `boot()` updates the Back to top control when the page height changes, excluding the footer's own height.
- All user text is rendered with `textContent` / `node({text})`; **never introduce `innerHTML`** (XSS policy).
- Player URLs are validated by `player.js` against `CONFIG.trustedPlayerOrigins` and embedded in a sandboxed `iframe` (`createPlayerFrame`). `renderMovie` places `ext.player.render(movie)` directly under the detail hero (`app.js:3248–3250`) and keeps the watch-route heading focus/scroll (`app.js:3272–3277`).
- `openAuthModal` is only a 3-line adapter (`app.js:4178–4180`). Current call sites remain in `requireAuth` (`788`), the header auth button in `renderHeader` (`813`), the comments guest prompt in `comments.js` (`62`, through the injected core adapter), and the mobile profile guard (`4975–4980`). The adapter delegates to `ext.auth.open(mode)`; no form construction, validation, switching, or submit logic remains in `app.js`.
- `renderMovie` owns the initial `GET /api/v1/movies/:id/comments?page=1&limit=50` with `auth:false`; a failure resolves to `[]`, so the movie still renders with the empty-comments state. It passes the movie id and list to `ext.comments.render(movieID, comments)` (`app.js:3262–3269`). `validateComment` (`app.js:3984–3986`) is only a test/API adapter to `ext.comments.validate`. Comments code must stay in `comments.js` and render user text with `textContent`/`node({ text })`. `createPlayerSection` (`app.js:3988–3991`) is likewise only a compatibility adapter to `ext.player.render`.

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
(`app.js:5035–5057`); `setSession` and `refreshSocialState` are the auth-specific
additions on the core export line `app.js:5040`. Auth does not reach into `app.js`
closures or create mutable globals, and no broader application internals are exposed.

| Area | Lines | Key functions / behavior |
| --- | --- | --- |
| Feature setup / injected helpers | 8–36 | `feature(core)` destructures the exact helpers above; a local `utf8Length` fallback keeps validation working if an older host omits the export |
| `open(mode)` / form construction | 38–168 | `createModalHeader`, `addField`, display name (register only), username, password, submit button |
| Validation + submit | 170–302 | username `/^[a-z0-9_]{3,32}$/`, password 8 chars and ≤ 72 UTF-8 bytes, required display name; `POST /api/v1/auth/register` then re-open login; `POST /api/v1/auth/login` → `setSession`, `emit("login", { user, password })`, `closeModal`, success toast, `refreshSocialState`, route refresh for `movie/profile/favorites/friends/user`; errors show `readApiError` and re-enable submit in `finally` |
| Mode switch / close | 304–343 | `.auth-switch button` calls `open("register" \| "login")`; rendering ends with the shared `openModal(content)` |
| Feature export | 345–351 | returns `{ name: "auth", open }`, pushes into `TREVIEWER_FEATURES` |

**Integration point:** `app.js:4178` `openAuthModal(mode)` calls `ext.auth.open(mode)`.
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
(`app.js:5035–5057`). The guest prompt calls the injected `openAuthModal("login")`,
so it reaches the real auth modal through the app adapter rather than importing
`auth.js` directly. The module reaches no `app.js` closure and creates no mutable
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
requiring `app.js`, so `renderMovie` sees `ext.comments` and the guest prompt can
reach the real auth feature.

**Integration point:** `app.js:3262–3269` renders the section from the initial
fetch; `app.js:3984–3986` delegates `validateComment` to this module.

### `player.js` (129 lines) — movie player section
Feature module (`name: "player"`), registered via `TREVIEWER_FEATURES` and loaded
after `comments.js`, before `app.js`. It owns player URL fetching, trusted-origin
validation, error/loading rendering, and the sandboxed iframe. `app.js` keeps only
movie-page placement, watch-route focus, and the compatibility adapter.

**Public contract:** `ext.player.render(movie)` accepts the movie object (uses
`movie.id` and `movie.name`) and returns a fresh
`<section class="section player-section">` containing the `Смотреть онлайн`
heading and a `.player-shell.loading` mount. Loading starts immediately, without
a click, and the function returns before the asynchronous request completes.

**Injected dependencies (exact `core` destructuring):**
`api`, `validHttpUrl`, `CONFIG`, `isPositiveID`, `cleanText`, `node`,
`readApiError`.
They come from the frozen `core` assembled in `initFeatures`
(`app.js:5035–5057`). The module receives every app dependency explicitly, reaches
no `app.js` closure, and creates no mutable globals.

| Area | Lines | Key functions / behavior |
| --- | --- | --- |
| Constants / local error | 8–11 | `PLAYER_LOAD_ERROR = "Не удалось загрузить плеер."`; `PlayerError` carries ready security/ID messages into `readApiError` |
| Feature setup / public `render` | 13–56 | exact core destructuring; clamps the cleaned title; builds the section/header/loading shell and calls `loadPlayer(shell, id, title)` |
| `fetchPlayerUrl(id)` | 58–77 | exactly `GET /api/v1/movies/:id/player` with `auth: false`; `validHttpUrl(data.player_url)` plus exact `CONFIG.trustedPlayerOrigins.includes(url.origin)`; malformed, non-HTTP(S), and untrusted URLs throw the Russian security error `Плеер вернул адрес с недоверенного источника.` |
| `createPlayerFrame(url, title)` | 79–91 | iframe attributes: `src`, `title: "Плеер: <cleaned title>"`, `allow="autoplay; fullscreen; picture-in-picture"`, `allowfullscreen`, `loading="lazy"`, sandbox `allow-scripts allow-same-origin allow-forms allow-presentation`, `referrerpolicy="no-referrer"`; no `scrolling` attribute |
| `loadPlayer(shell, id, title)` | 93–120 | rejects non-positive IDs before any request (`Некорректный идентификатор фильма.`); success removes `loading` and swaps in the iframe; failure adds `failed`, removes `loading`, and renders `readApiError(error, …)` with `Не удалось загрузить плеер.` as the unexpected-error fallback |
| Feature export | 122–128 | returns `{ name: "player", render }` and pushes into `TREVIEWER_FEATURES` |

**Integration / load order:** `renderMovie` calls `ext.player.render(movie)`
between the detail hero and the people block (`app.js:3248–3250`), so the section
appears directly under the movie card and starts loading automatically. The watch
route (`#/movie/<id>/watch`) still focuses and scrolls to `.player-section h2`
inside `renderMovie` (`app.js:3272–3277`). `app.js:3988–3991` keeps
`createPlayerSection(movie)` as a thin compatibility adapter for existing tests;
there is no duplicate player implementation in `app.js`. `index.html` loads
`player.js` exactly once after `comments.js` and before `app.js` (deferred);
`tests/setup.js` requires the same order before `app.js`.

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
loaded after `player.js`, before `app.js`. It owns the favorites list, the
fallback marks list, and the friends list (including friend removal and
messaging eligibility). `app.js` keeps the account shell, tab dispatch, and thin
adapters.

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
(`app.js:5035–5057`). `fetchMovies`/`fetchMovieEntries` remain in `app.js` as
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

**Integration / load order:** `renderAccountTab` (`app.js:4393–4433`) dispatches
the account tabs: favorites calls the `renderFavoritesTab` adapter; marks
prefers `ext.profile.renderMyReviews(target)` when the profile feature is
available and uses the `renderMarksTab` adapter only as the fallback; friends
calls the `renderFriendsTab` adapter. The adapters (`app.js:4886–4898`) are
compatibility-only delegates to `ext.accountTabs`. `profile.js` embeds the
friends list on the mobile profile through
`core.renderFriendsTab(list, { showHeading: false })` (`profile.js:247`), so it
continues to use the app adapter. `index.html` loads `account-tabs.js` exactly
once after `player.js` and before `app.js` (deferred); `tests/setup.js` requires
the same order before `app.js`.

**Safety / packaging:** all text is rendered with `node({ text })`/`textContent`
and introduces no `innerHTML`; list fetches guard `isConnected`/parent and the
current user ID, and removal/messaging rerender only for the same account.
`account.test.js` covers registration/adapter compatibility, favorites
request/state/alias/empty/error/stale behavior, marks grouping/deletion/404/
retry/guards, friends heading/fallback/link/remove/message behavior, and static
packaging. `package.json` lint/coverage, the Docker static `COPY` list, and the
release static archive all include `account-tabs.js` exactly once.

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

### `profile.js` (750 lines) — profiles, reviews, tags, settings
Feature module (`name: "profile"`), registered via `TREVIEWER_FEATURES`.
Receives `core` helpers; keeps a cached `me` refreshed on `session`/`login`.

| Area | Lines | Key functions |
| --- | --- | --- |
| Constants | 8–38 | 7 review criteria, tag styles/swatches, avatar/banner sizes, visibility policies |
| Feature setup / `me` cache | 41–64 | `feature`, `loadMe`, `ensureMe` |
| Shared render helpers | 71–184 | `overallOf`, `renderTag`, `avatarElement`, `shelfCard`, `reviewCard`, `reviewCards`, `section` |
| Public profile | 188–307 | `renderUser`, `buildUserPage`, `profileActions` (`#/user/<id>`), mobile Friends disclosure and profile settings |
| Review on movie page | 311–438 | `createReviewSection`, `reviewForm` (7 sliders + recommend + text) |
| Tags on movie page | 442–550 | `createTagSection`, `tagForm` (color/styles preview) |
| Favorite movie | 554–582 | `createFavoriteMovieButton` |
| Settings | 583–715 | `saveSettings`, `resizeImage`, `mediaControl`, `createSettingsPanel` |
| My reviews tab | 718–733 | `renderMyReviews` (`GET /api/v1/me/reviews`) |

Change here when: profile page, avatar/banner upload, review form/scoring, tags, privacy/settings.
The first review in API order is displayed for each canonical film ID. Its link
carries the saved ID so the review editor can load and edit that record. Friends
on the mobile profile use the same list renderer as the account's Friends tab.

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

### `styles.css` (1,231 lines) — all styling
Single stylesheet. Two value blocks: dark tokens on `:root`, light overrides on
`:root[data-theme="light"]`. Theme is toggled by `applyTheme` in `app.js`.

| Section | Line |
| --- | --- |
| Design tokens / base / header | 1–151 |
| Brand mark, background animation, startup screen | 152–391 |
| Movie/detail page | 392–445 |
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
| Genre collections (tiles, accents, ambient background) | 863–1186 |
| Performance (content-visibility etc.) | 1187–1231 |

Change here when: any visual/layout/responsive behavior. Prefer editing existing
custom properties instead of hard-coding colors.

### `logo.svg`
Brand mark + favicon used via CSS `mask` and `link rel="icon"`.

### `Dockerfile` + `docker/default.conf.template`
- Image: `nginx-unprivileged:1.30.8-alpine`, runs as UID 101, port 8080, healthcheck on `/`.
- The single static-asset `COPY` line copies **12 files**: `index.html`, `app.js`,
  `auth.js`, `comments.js`, `config.js`, `crypto.js`, `profile.js`, `messenger.js`,
  `player.js`, `account-tabs.js`, `styles.css`, `logo.svg`, plus the nginx template.
- `API_UPSTREAM` env var (default `http://host.docker.internal:9999`) is substituted into the nginx template.
- nginx config: SPA fallback to `index.html`, security headers, `/api/` and `/health` proxying, and a special unbuffered `location = /api/v1/me/events` for SSE.

`.dockerignore` excludes tests, docs, node_modules, CI files from the image.

### `tests/` — node:test + jsdom
- `setup.js`: builds a JSDOM from the real `index.html` (scripts stripped), stubs `fetch` via `mockApi`, loads the real scripts in page order: `config.js`, `crypto.js`, `profile.js`, `messenger.js`, `auth.js`, `comments.js`, `player.js`, `account-tabs.js`, then `app.js`. Exports `app`, `window`, `document`, `ORIGIN`, `json`, `mockApi`, `resetApi`, `calls`, `flush`, `waitFor`.
- `comments.test.js` — 19 tests: feature registration and the `render`/`validate` contract; script and harness load order; root/reply rendering with ownership-sensitive actions, reply ordering and the two-visible-replies reveal; guest prompt through the real auth adapter; 1/300-Unicode validation, control-character stripping and counters; successful root/reply/edit/delete requests and DOM changes; API failures preserving errors, text and re-enabled controls; comments-fetch failure still rendering the movie with the empty state; and static packaging checks for `index.html`, `tests/setup.js`, lint/coverage, Docker `COPY` and the release archive.
- `auth.test.js` — 7 tests: feature registration and public `open`; opening through the real `#auth-button` adapter and switching via `.auth-switch button`; username/password/display-name validation with no requests; successful login contract, session, `login` event, modal close, social and route refresh; successful registration → login transition; API error display and submit re-enable; and static packaging checks for script order, CI scripts, Docker and the release archive.
- `api.test.js` — API client, CSRF/cookie headers, error mapping, stale session restore.
- `catalog.test.js` — grid/list toggle, filters, 100-per-page, preview/Escape.
- `player.test.js` — 11 tests: feature registration and the `render` contract through both `ext.player` and the `app.createPlayerSection` adapter; automatic movie-page placement under the detail hero; exact `GET /api/v1/movies/:id/player` path with `auth:false` and no logout on 401; trusted origin acceptance plus malformed/non-HTTP(S)/untrusted rejection; all iframe security attributes and cleaned title; loading/failure classes and invalid-ID behavior; the Russian load fallback; and static packaging checks for `index.html`, `tests/setup.js`, lint/coverage, Docker `COPY`, and the release archive.
- `account.test.js` — account tab/`accountTabs` contract and app-adapter compatibility; favorites request/state update, alias merging, same-title distinct films, empty/error/stale behavior; marks grouping with multiple saved aliases, canonical title/ID fallback, deletion of all grouped IDs, 404/retry and account/target guards; friends heading on/off, fallback name/avatar, safe links, remove failure/success, message eligibility and `compose`; and static packaging for `index.html`, `tests/setup.js`, lint/coverage, Docker `COPY` and the release archive.
- `crypto.test.js` — key agreement, AAD/authentication, tampering, password re-wrap, payload normalization, vault.
- `helpers.test.js` — config validation, text/id/url helpers, routing, filter/comment validation.
- `notifications.test.js` — notification stack cap, tag rendering, review average, tag save payload.
- `realtime.test.js` — SSE lifecycle, cursor reconciliation, visibility/offline handling, account switch safety, message deletion, unlock-on-login.

Add tests here; the test harness loads the real files, so exports in `app.js:...` (bottom `module.exports`) are what unit tests can reach.

### `.github/workflows/`
- `ci.yml`: on non-`main` pushes and PRs to `main`; `npm ci`, `npm run lint`,
  `npm run coverage`, Qlty upload. The lint script contains
  `node --check auth.js`, `node --check comments.js`, `node --check player.js`,
  and `node --check account-tabs.js`; the coverage script contains
  `--test-coverage-include=auth.js`, `--test-coverage-include=comments.js`,
  `--test-coverage-include=player.js`, and
  `--test-coverage-include=account-tabs.js`, so all feature modules are gated
  exactly like the core.
- `release.yml`: on `main` push or manual; runs CI, builds the Docker image,
  smoke-tests it, packages the static tarball (including `auth.js`,
  `comments.js`, `player.js`, and `account-tabs.js`), and publishes GitHub
  Release `v1.0.<run_number>`.

### `.agents/skills/`
Agent tooling/instructions only. **Not part of the shipped app**; ignore when editing runtime code.

---

## 4. Routing reference

| Hash | `kind` | Rendered by | Auth |
| --- | --- | --- | --- |
| `#/` | `catalog` | `renderCatalog` (`app.js:2179`) | public |
| `#/collections` | `collections` | `renderCollections` (`app.js:1820`) | public |
| `#/collections/<genre>` | collection | `renderCollection` (`app.js:2047`) | public |
| `#/collection/<genre>`, `#/collections?genre=<genre>` | collection | same; `COLLECTION_ROUTES` aliases (`app.js:886`) | public |
| `#/movie/<id>` | `movie` | `renderMovie` (`app.js:3174`) | public |
| `#/movie/<id>/watch` | `movie` (+`watch`) | `renderMovie`, scrolls/focuses the `ext.player` section | public |
| `#/user/<id>` | `user` | `ext.profile.renderUser` (`profile.js:188`) | public |
| `#/profile` | `profile` | `renderAccount` → profile tab | required |
| `#/favorites` | `favorites` | `renderAccount` → favorites | required |
| `#/friends` | `friends` | `renderAccount` → friends | required |
| `#/messages` | `messages` | `ext.messenger.renderMessages` (`messenger.js:1186`) | session + key |
| `#/messages/<id>` | `messages` | same, opens conversation `<id>` | session + key |

`currentRoute()` (`app.js:900`) parses `ID_ROUTES`, `COLLECTION_ROUTES`, then
`STATIC_ROUTES`; anything unknown falls back to the catalog.

---

## 5. State, events, persistence

**In-memory `state` (`app.js:145`):** `user`, `theme`, `catalogView`, `filters`
(query/page/limit/year/rating/type/sort/genre/country), `favorites` (Set),
`marks` (Map), search abort/timer/request-id, `accountTab`, `socialPages`,
catalog cache.

**Persisted in `localStorage`:** `treviewer.theme`, `treviewer.catalogView`,
`treviewer.user` (id + display name cache only).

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
| Me | `GET /api/v1/me` |
| Catalog | `GET /api/v1/movies/search` (`query,page,limit,year_from,year_to,rating_from,rating_to,genre,country,type,sort`) |
| Movie | `GET /api/v1/movies/:id`, `GET /api/v1/movies/:id/comments` (initial fetch in `app.js`), `GET /api/v1/movies/:id/player` (owned by `player.js`, `auth:false`) |
| Comments | `POST /api/v1/movies/:id/comments`, `PATCH/DELETE /api/v1/comments/:id` |
| Profile/users | `GET /api/v1/users/:id`, `GET /api/v1/users/:id/public-key` |
| Settings | `PATCH /api/v1/me`, `PUT /api/v1/me/password`, `POST /api/v1/me/delete` |
| Favorites | `GET /api/v1/me/favorites`, `PUT/DELETE /api/v1/me/favorites/:id` (list owned by `account-tabs.js`) |
| Marks | `GET /api/v1/me/marks`, `PUT/DELETE /api/v1/me/marks/:id` (list/removal owned by `account-tabs.js`) |
| Reviews | `GET /api/v1/me/reviews`, movie review/tag endpoints used by `profile.js` |
| Friends | `GET/POST /api/v1/me/friends`, `DELETE /api/v1/me/friends/:id` (list/removal and message eligibility owned by `account-tabs.js`) |
| Keys | `GET/PUT /api/v1/me/keys` |
| Messages | `GET /api/v1/me/conversations`, `POST /api/v1/me/conversations/:peer/messages`, `GET /api/v1/me/messages/updates?since=&after_id=`, `PATCH/DELETE` message endpoints |
| Realtime | `GET /api/v1/me/events` (SSE) |

Note: `profile.js` also uses `/api/v1/me/reviews` and tag/review endpoints; the
README's endpoint table is the canonical high-level list.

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
| Add/adjust a route | `currentRoute`, `navigate` (`app.js:900`, `962`), `ROUTE_TITLES` |
| Catalog search/filter/sort | `renderCatalog` (`2179`), `buildSearchParams` (`2432`), `searchMovies` (`2494`), `renderSearchResults` (`2799`) |
| Missing catalog fields or posters | `isCompleteCatalogMovie` (`2782`), `posterElement` (`2958`), `tests/catalog.test.js` |
| Genre collections | `renderCollections` (`1820`), `renderCollection` (`2047`), `fetchCollection` (`1918`), `renderCollectionResults` (`1959`), `renderCollectionError` (`1996`), `renderCollectionResults` tests |
| Movie page layout/content | `renderMovie` (`3174`), `createDetailHero` (`3316`), `createPeople` (`3534`) |
| Player blank/untrusted | `player.js` `render` (`25`), `fetchPlayerUrl` (`58`), `createPlayerFrame` (`79`), `loadPlayer` (`93`); adapter `createPlayerSection` (`app.js:3988–3991`); `trustedPlayerOrigins` in `config.js`, `frame-src` in `index.html` |
| Comments/replies/edit/delete | `comments.js` `render` (`28`), `buildCommentTree` (`152`), `createCommentThread` (`178`), `openReplyForm` (`211`), `createCommentForm` (`296`), `validate` (`379`), `editComment` (`447`), `deleteComment` (`510`); `tests/comments.test.js` |
| Login/register/session | `auth.js` `open` (`38`); adapter `openAuthModal` (`app.js:4178–4180`); `restoreSession` (`752`), `setSession` (`710`), `signOut` (`728`); call sites in `requireAuth` (`778`, callback `788`), header (`793`, callback `813`), comments guest prompt (`comments.js:62`), mobile guard (`app.js:4975–4980`); `tests/auth.test.js` |
| Favorites/marks/friends | `account-tabs.js` `renderFavorites` (`27`), `renderMarks` (`54`), `removeMarks` (`105`), `renderFriends` (`133`), `openFriendMessage` (`197`); adapters `renderFavoritesTab` (`app.js:4888`), `renderMarksTab` (`app.js:4892`), `renderFriendsTab` (`app.js:4896`); `renderAccountTab` dispatch (`app.js:4393–4433`); `tests/account.test.js` |
| Profile page/settings/avatar | `profile.js`; `renderUser` (`188`), `createSettingsPanel` (`677`) |
| Reviews/tags | `profile.js`; `createReviewSection` (`311`), `createTagSection` (`442`), `renderMyReviews` (`718`) |
| Messaging/keys/notifications/share | `messenger.js`; keys 75–268, realtime 332–684, notifications 685–890, share 1299–1400 |
| Encryption bug | `crypto.js` (all) |
| Theme/responsive/layout | `styles.css` tokens at top, responsive block at 525 |
| CSP / allowed origins | `index.html` meta, `config.js` |
| Docker/proxy/SSE buffering | `Dockerfile`, `docker/default.conf.template` |
| CI/release/packaging | `.github/workflows/ci.yml`, `release.yml`, `package.json` |
| Tests/harness | `tests/setup.js` and the matching `*.test.js` |

---

## 9. Conventions & gotchas

- Keep files framework-free; use `node()`/`button()` builders rather than string HTML.
- `app.js` is intentionally one IIFE. Use the section headers and the line index above to navigate. Prefer adding small helpers near their section.
- Feature modules must not depend on each other; communicate through `core` (`api`, `node`, `state`, events) and `ext` only where app.js already does.
- `app.js` must not duplicate feature implementations. The auth modal lives only
  in `auth.js`, the comments UI lives only in `comments.js`, the player
  section/security logic lives only in `player.js`, and the favorites/fallback
  marks/friends lists live only in `account-tabs.js`. `openAuthModal` is an
  adapter; the comments guest prompt receives it through `core`, and all
  header/mobile call sites keep calling that adapter. `validateComment` is only a
  thin adapter to `ext.comments.validate`; `createPlayerSection` is only a
  compatibility adapter to `ext.player.render`; `renderFavoritesTab`,
  `renderMarksTab`, and `renderFriendsTab` are compatibility adapters to
  `ext.accountTabs`. `app.js` still owns movie-page placement, watch-route focus,
  the account shell, tab dispatch, and the profile-review precedence on the
  marks tab.
- `npm run lint` is only a syntax check (`node --check`), not a linter — still run it after edits.
- Tests load the real scripts; after changing `app.js` exports (`module.exports` at the bottom), confirm `tests/` imports still resolve.
- Hash routing + `setMain` means an async render must re-check `currentRoute()` before mutating the DOM to avoid writing into a stale page (see `renderMovie`).
- `profile.js`, `messenger.js`, `auth.js`, `comments.js`, `player.js`, and
  `account-tabs.js` are loaded **before** `app.js`; if you reference `core` at
  module top level it will be undefined. Use the `feature(core)` factory and hooks.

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

## 11. Follow-up decomposition roadmap (after phase 4)

Phase 1 extracted the self-contained auth modal. Phase 2 extracted the movie
comments UI into `comments.js`. Phase 3 extracted the movie player into
`player.js`. Phase 4 extracted only the favorites, fallback marks, and friends
list tabs into `account-tabs.js`; those bounded extractions are complete and
`app.js` is now 5,125 lines (down from 5,303). The remaining cohesive candidates
are intentionally **not implemented here**; tackle them one at a time in later
phases, keeping behavior and tests unchanged:

1. **Account shell** — the surrounding `renderAccount`/`renderAccountTab` page
   shell, profile edit tab, and account deletion (`app.js:4218–4884`); the
   three list tabs themselves already live in `account-tabs.js`.
2. **Genre collections** — `app.js:1656–2178`: collection routing, fetching,
   normalization, cards and error states.
3. **Catalog search & rendering** — `app.js:1081–3158`: filters, search cache,
   preview, results, pagination, cards/posters.

Each extraction should keep the `TREVIEWER_FEATURES` + frozen `core` contract,
add the module before `app.js` in `index.html` and `tests/setup.js`, and update
`package.json` lint/coverage, the Docker `COPY` list, the release static archive,
this map, and the changelog.
