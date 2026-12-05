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

`npm run lint` and `npm run coverage` both include `auth.js`; the CI workflow runs
these exact scripts, so the new module is covered by the same gates as the core.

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
        app.js      -> reads config, builds core, calls feature(core), boots

app.js owns:  DOM helpers, API client, session, routing, header, catalog,
              genre collections, movie page, comments, player, modal
              infrastructure, public-profile bridge, account tabs.
Feature modules receive a frozen `core` object from app.js and register
extensions in `ext[name]`; app.js calls them through `ext.profile`,
`ext.messenger`, and `ext.auth` (auth only via the small `openAuthModal`
adapter). This is the dependency-injection contract.
```

**Feature contract:** a module is an IIFE that ends with
`(globalThis.TREVIEWER_FEATURES ||= []).push(feature);`.
`feature(core)` returns an object with a `name` (becomes `ext[name]`) plus
public methods. The `core` object is assembled in `initFeatures()` (`app.js:6069–6078`).
When adding a new module, follow this exact pattern and add the `<script>`
before `app.js` in `index.html` (and require it before `app.js` in `tests/setup.js`).

---

## 3. File-by-file map

### `index.html` (71 lines)
Static shell only. Contains:
- Content-Security-Policy meta (`connect-src 'self'`, `frame-src https://kinodivbox.github.io`, Google Fonts allowances, `img-src` includes `blob:`).
- Header/nav, mobile nav, footer, and mount points:
  - `#main-content` — every route renders here.
  - `#modal-root` — modals (including the auth modal from `auth.js`).
  - `#toast-region` — toasts.
  - `#notify-stack` / `#notify-panel` — messenger notification UI (filled by `messenger.js`).
  - `#startup-screen` — splash.
- Script tags in dependency order: `config.js`, `crypto.js`, `profile.js`,
  `messenger.js`, `auth.js`, `app.js`. **Order matters:** `auth.js` must load
  after the other feature modules and before `app.js`, which calls its factory.

Change here when: adding a global UI mount point, script file, or CSP source.

### `config.js` (33 lines)
Single environment-specific file exposed to the browser. Defines
`window.TREVIEWER_CONFIG` (frozen):
`apiBaseUrl`, `appName`, `requestTimeoutMs`, `searchDebounceMs`, `pageSize`,
`trustedPlayerOrigins`, `filterOptions.genres/countries`.
Never put secrets here. Validated/clamped by `validateConfig` (`app.js:18`).

Change here when: pointing the frontend at another API, page size, trusted player domain, or filter lists.

### `app.js` (6,160 lines) — core application
The largest file. Use the line index below. Wrapped in an IIFE with `"use strict"`.
The auth-modal form itself has moved to `auth.js`; `app.js` keeps only the
`openAuthModal(mode)` adapter and the core wiring.

| Area | Lines | What it does |
| --- | --- | --- |
| Config validation & constants | 16–136 | `validateConfig` (18), `normalizeFilterOptions` (67), `CONFIG` (87), collection genre constants (93–136) |
| DOM refs & `state` | 138–209 | `$`, `main`, `modalRoot`, `toastRegion`, global mutable state (146) |
| User cache | 211–246 | `cachedUser`, `storeUserCache`, `isSignedIn` (244) (display name only; session is an HttpOnly cookie) |
| Event bus + module registry | 248–274 | `on` (255), `emit` (265), `listeners`, `ext` (253) |
| Utility helpers | 276–349 | `mediaUrl`, `clampInt`, `isPositiveID`, `cleanText`, `cleanSearchInput`, `utf8Length`, `validHttpUrl` (338) |
| DOM builders | 351–529 | `node` (351), `button` (448), `clear` (468), `setMain` (480), `showToast` (504) |
| API client | 531–698 | `ApiError` (531), `api` (544: timeout, abort linking, CSRF header, JSON, credentials) |
| Session lifecycle | 700–792 | `readApiError` (700), `setSession` (711), `signOut` (729), `restoreSession` (753), `requireAuth` (779) |
| Header & theme | 794–879 | `renderHeader` (794), `applyTheme` (854) |
| Routing | 881–1036 | `ID_ROUTES` (881), `COLLECTION_ROUTES` (887), `STATIC_ROUTES` (892), `currentRoute` (900), `ROUTE_TITLES` (944), `titleForRoute` (954), `navigate` (962) |
| SVG/logo helpers | 1038–1079 | `svgNode` (1040), `lineIcon` (1052), `createLogo` (1063), `reducedMotion` (1067), `focusCatalogHeading` (1071) |
| Catalog UI | 1082–1655 | search box, filters, chips, numeric inputs, reset |
| Genre collections | 1657–2178 | `genreSlug` (1659), `collectionHash` (1663), `fetchCollection` (1919), `normalizeCollectionMovies` (1928), `renderCollectionResults` (1960), `renderCollectionError` (1997), `loadCollection` (2020), `renderCollection` (2048) |
| Catalog rendering | 2180–2458 | `renderCatalog` (2180), page-size control, grid/list toggle, skeletons, filter validation, `buildSearchParams` (2433) |
| Search execution | 2460–2650 | request IDs/abort, `searchMovies` (2495), cache helpers, `fetchCatalogPage` (2591: sequential 50-film batches) |
| Inline catalog preview | 2652–2770 | `closeCatalogPreview` (2652), `positionCatalogPreview` (2688), `openCatalogPreview` (2703), `catalogDescription` (2756), `paintCatalogPreview` (2760) |
| Results/pagination | 2772–2957 | `posterUrls` (2772), `isCompleteCatalogMovie` (2783), `catalogEmptyState` (2791), `renderSearchResults` (2800), `renderPagination` (2885) |
| Cards/posters | 2959–3158 | `posterElement` (2959), `createMovieCard` (3022), `readableType` (3120), `formatNumber` (3140), `pluralFilms` (3156) |
| Health check | 3160–3173 | `checkHealth` |
| Movie page | 3175–3746 | `renderMovie` (3175), `createDetailHero` (3317), `createPeople` (3535), `createMarkSection` (3658) |
| Social state | 3748–3983 | `refreshSocialState` (3748), `toggleFavorite` (3866), `isValidMark` (3919), `setMark` (3926) |
| Comments | 3985–4756 | section, recursive tree, reply form, edit/delete, reload, `deleteComment` (4717) |
| Player | 4758–4847 | `fetchPlayerUrl` (4758), `createPlayerFrame` (4779), `createPlayerSection` (4794) (origin whitelist) |
| Modal infrastructure | 4849–5032 | `createModalHeader` (4849), `openModal` (4886), `closeModal` (4944), `openConfirmModal` (4960) |
| Auth adapter | 5034–5036 | `openAuthModal(mode)` delegates to `ext.auth.open(mode)` only |
| Public profile bridge | 5038–5072 | `openPublicProfile` (5038), `addFriend` (5043) |
| Account | 5074–5740 | `renderAccount` (5074), tabs, profile edit tab, delete account |
| Account tabs | 5742–5932 | `renderFavoritesTab` (5742), `renderMarksTab` (5769), `renderFriendsTab` (5848) |
| Shared movie lookup | 5934–5955 | `fetchMovies` (5934), `fetchMovieEntries` (5938) (pairs each result with the requested ID) |
| Boot | 5957–6108 | `loadInitialPage` (5957), `boot` (5982), `initFeatures` (6069–6078: frozen core, including auth's `setSession`/`refreshSocialState` on 6074), guarded startup |
| Test exports | 6110–6158 | `module.exports`; the IIFE closes at 6160 |

**Important behaviors in `app.js`:**
- `api()` (`app.js:544`) always sends `X-Requested-With: treviewer`, `credentials: "same-origin"`, `redirect: "error"`, applies a timeout, and unwraps `payload.data`. `auth:false` skips global 401 logout behavior.
- Catalog searches use `AbortController`. Starting another search or leaving the catalog cancels the previous request.
- `renderSearchResults` shows catalog cards with a title, short or full description, and a valid poster URL. Images load lazily. The catalog tries the full poster when the preview fails and removes cards with no loadable poster.
- Catalog pagination follows the server's total and page boundaries. The displayed page can contain fewer cards after filtering, including zero.
- `setMain()` replaces `#main-content` synchronously to avoid view-transition races.
- The Friends tab and mobile profile use `renderFriendsTab` with the API's avatar URL, the recipient's messaging permissions, and the same remove action. `boot()` updates the Back to top control when the page height changes, excluding the footer's own height.
- All user text is rendered with `textContent` / `node({text})`; **never introduce `innerHTML`** (XSS policy).
- Player URLs are validated against `CONFIG.trustedPlayerOrigins` and embedded in a sandboxed `iframe` (`createPlayerFrame`).
- `openAuthModal` is only a 3-line adapter (`app.js:5034–5036`). Current call sites remain in `requireAuth` (`789`), the header auth button in `renderHeader` (`814`), the comment/login prompt (`4058`), and the mobile profile guard (`6012`). The adapter delegates to `ext.auth.open(mode)`; no form construction, validation, switching, or submit logic remains in `app.js`.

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
(`app.js:6069–6078`); `setSession` and `refreshSocialState` are the auth-specific
additions on the core export line `app.js:6074`. Auth does not reach into `app.js`
closures or create mutable globals, and no broader application internals are exposed.

| Area | Lines | Key functions / behavior |
| --- | --- | --- |
| Feature setup / injected helpers | 8–36 | `feature(core)` destructures the exact helpers above; a local `utf8Length` fallback keeps validation working if an older host omits the export |
| `open(mode)` / form construction | 38–168 | `createModalHeader`, `addField`, display name (register only), username, password, submit button |
| Validation + submit | 170–302 | username `/^[a-z0-9_]{3,32}$/`, password 8 chars and ≤ 72 UTF-8 bytes, required display name; `POST /api/v1/auth/register` then re-open login; `POST /api/v1/auth/login` → `setSession`, `emit("login", { user, password })`, `closeModal`, success toast, `refreshSocialState`, route refresh for `movie/profile/favorites/friends/user`; errors show `readApiError` and re-enable submit in `finally` |
| Mode switch / close | 304–343 | `.auth-switch button` calls `open("register" \| "login")`; rendering ends with the shared `openModal(content)` |
| Feature export | 345–351 | returns `{ name: "auth", open }`, pushes into `TREVIEWER_FEATURES` |

**Integration point:** `app.js:5034` `openAuthModal(mode)` calls `ext.auth.open(mode)`.
The test harness must load `auth.js` before `app.js` so the feature is registered
before `initFeatures()` runs; otherwise `.auth-switch button` will not exist.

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
- The single static-asset `COPY` line copies **9 files**: `index.html`, `app.js`,
  `auth.js`, `config.js`, `crypto.js`, `profile.js`, `messenger.js`, `styles.css`,
  `logo.svg`, plus the nginx template.
- `API_UPSTREAM` env var (default `http://host.docker.internal:9999`) is substituted into the nginx template.
- nginx config: SPA fallback to `index.html`, security headers, `/api/` and `/health` proxying, and a special unbuffered `location = /api/v1/me/events` for SSE.

`.dockerignore` excludes tests, docs, node_modules, CI files from the image.

### `tests/` — node:test + jsdom
- `setup.js`: builds a JSDOM from the real `index.html` (scripts stripped), stubs `fetch` via `mockApi`, loads the real scripts in page order: `config.js`, `crypto.js`, `profile.js`, `messenger.js`, `auth.js`, then `app.js`. Exports `app`, `mockApi`, `resetApi`, `calls`, `flush`, `waitFor`, `json`.
- `auth.test.js` — 7 tests: feature registration and public `open`; opening through the real `#auth-button` adapter and switching via `.auth-switch button`; username/password/display-name validation with no requests; successful login contract, session, `login` event, modal close, social and route refresh; successful registration → login transition; API error display and submit re-enable; and static packaging checks for script order, CI scripts, Docker and the release archive.
- `api.test.js` — API client, CSRF/cookie headers, error mapping, stale session restore.
- `catalog.test.js` — grid/list toggle, filters, 100-per-page, preview/Escape.
- `player.test.js` — trusted/untrusted player origin, invalid id, API error.
- `account.test.js` — favorites/marks tabs render titles, empty and error states.
- `crypto.test.js` — key agreement, AAD/authentication, tampering, password re-wrap, payload normalization, vault.
- `helpers.test.js` — config validation, text/id/url helpers, routing, filter/comment validation.
- `notifications.test.js` — notification stack cap, tag rendering, review average, tag save payload.
- `realtime.test.js` — SSE lifecycle, cursor reconciliation, visibility/offline handling, account switch safety, message deletion, unlock-on-login.

Add tests here; the test harness loads the real files, so exports in `app.js:...` (bottom `module.exports`) are what unit tests can reach.

### `.github/workflows/`
- `ci.yml`: on non-`main` pushes and PRs to `main`; `npm ci`, `npm run lint`,
  `npm run coverage`, Qlty upload. The lint script contains
  `node --check auth.js`; the coverage script contains
  `--test-coverage-include=auth.js`, so the module is gated exactly like the core.
- `release.yml`: on `main` push or manual; runs CI, builds the Docker image,
  smoke-tests it, packages the static tarball (including `auth.js`), and
  publishes GitHub Release `v1.0.<run_number>`.

### `.agents/skills/`
Agent tooling/instructions only. **Not part of the shipped app**; ignore when editing runtime code.

---

## 4. Routing reference

| Hash | `kind` | Rendered by | Auth |
| --- | --- | --- | --- |
| `#/` | `catalog` | `renderCatalog` (`app.js:2180`) | public |
| `#/collections` | `collections` | `renderCollections` (`app.js:1821`) | public |
| `#/collections/<genre>` | collection | `renderCollection` (`app.js:2048`) | public |
| `#/collection/<genre>`, `#/collections?genre=<genre>` | collection | same; `COLLECTION_ROUTES` aliases (`app.js:887`) | public |
| `#/movie/<id>` | `movie` | `renderMovie` (`app.js:3175`) | public |
| `#/movie/<id>/watch` | `movie` (+`watch`) | `renderMovie`, scrolls/focuses player | public |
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

**In-memory `state` (`app.js:146`):** `user`, `theme`, `catalogView`, `filters`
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
| Movie | `GET /api/v1/movies/:id`, `GET /api/v1/movies/:id/comments`, `GET /api/v1/movies/:id/player` |
| Comments | `POST /api/v1/movies/:id/comments`, `PATCH/DELETE /api/v1/comments/:id` |
| Profile/users | `GET /api/v1/users/:id`, `GET /api/v1/users/:id/public-key` |
| Settings | `PATCH /api/v1/me`, `PUT /api/v1/me/password`, `POST /api/v1/me/delete` |
| Favorites | `GET /api/v1/me/favorites`, `PUT/DELETE /api/v1/me/favorites/:id` |
| Marks | `GET /api/v1/me/marks`, `PUT/DELETE /api/v1/me/marks/:id` |
| Reviews | `GET /api/v1/me/reviews`, movie review/tag endpoints used by `profile.js` |
| Friends | `GET/POST /api/v1/me/friends`, `DELETE /api/v1/me/friends/:id` |
| Keys | `GET/PUT /api/v1/me/keys` |
| Messages | `GET /api/v1/me/conversations`, `POST /api/v1/me/conversations/:peer/messages`, `GET /api/v1/me/messages/updates?since=&after_id=`, `PATCH/DELETE` message endpoints |
| Realtime | `GET /api/v1/me/events` (SSE) |

Note: `profile.js` also uses `/api/v1/me/reviews` and tag/review endpoints; the
README's endpoint table is the canonical high-level list.

---

## 7. Security model (do not break)

- CSP is strict: only same-origin scripts/styles/connections; frames only the trusted player origin.
- Never use `innerHTML` with user data; use `textContent` / `node({ text })`.
- Player `iframe` is sandboxed, `referrerpolicy="no-referrer"`, and its URL must match `trustedPlayerOrigins`.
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
| Catalog search/filter/sort | `renderCatalog` (`2180`), `buildSearchParams` (`2433`), `searchMovies` (`2495`), `renderSearchResults` (`2800`) |
| Missing catalog fields or posters | `isCompleteCatalogMovie` (`2783`), `posterElement` (`2959`), `tests/catalog.test.js` |
| Genre collections | `renderCollections` (`1821`), `renderCollection` (`2048`), `fetchCollection` (`1919`), `renderCollectionResults` (`1960`), `renderCollectionError` (`1997`), `renderCollectionResults` tests |
| Movie page layout/content | `renderMovie` (`3175`), `createDetailHero` (`3317`), `createPeople` (`3535`) |
| Player blank/untrusted | `fetchPlayerUrl` (`4758`), `createPlayerSection` (`4794`), `trustedPlayerOrigins` in `config.js`, `frame-src` in `index.html` |
| Comments/replies/edit/delete | `createCommentsSection` (`3985`) … `deleteComment` (`4717`) |
| Login/register/session | `auth.js` `open` (`38`); adapter `openAuthModal` (`5034–5036`); `restoreSession` (`753`), `setSession` (`711`), `signOut` (`729`); call sites in `requireAuth` (`789`), header (`814`), comment prompt (`4058`), mobile guard (`6012`); `tests/auth.test.js` |
| Favorites/marks/friends | `renderFavoritesTab` (`5742`), `renderMarksTab` (`5769`), `renderFriendsTab` (`5848`) |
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
  in `auth.js`; `openAuthModal` is an adapter, and all header/comment/mobile call
  sites keep calling that adapter.
- `npm run lint` is only a syntax check (`node --check`), not a linter — still run it after edits.
- Tests load the real scripts; after changing `app.js` exports (`module.exports` at the bottom), confirm `tests/` imports still resolve.
- Hash routing + `setMain` means an async render must re-check `currentRoute()` before mutating the DOM to avoid writing into a stale page (see `renderMovie`).
- `profile.js`, `messenger.js`, and `auth.js` are loaded **before** `app.js`; if you reference `core` at module top level it will be undefined. Use the `feature(core)` factory and hooks.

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

## 11. Follow-up decomposition roadmap (not part of phase 1)

Phase 1 extracted only the self-contained auth modal. The following cohesive
candidates are intentionally **not implemented here**; tackle them one at a time
in later phases, keeping behavior and tests unchanged:

1. **Comments** — `createCommentsSection` … `deleteComment` (`app.js:3985–4756`):
   tree rendering, reply/edit/delete forms, reload.
2. **Player** — `fetchPlayerUrl`, `createPlayerFrame`, `createPlayerSection`,
   `loadPlayer` (`app.js:4758–4847`): origin whitelist and sandboxed iframe.
3. **Account tabs** — favorites, marks and friends (`app.js:5742–5932`), then the
   surrounding `renderAccount` shell (`5074–5740`).
4. **Genre collections** — `app.js:1657–2178`: collection routing, fetching,
   normalization, cards and error states.
5. **Catalog search & rendering** — `app.js:1082–3158`: filters, search cache,
   preview, results, pagination, cards/posters.

Each extraction should keep the `TREVIEWER_FEATURES` + frozen `core` contract,
add the module before `app.js` in `index.html` and `tests/setup.js`, and update
`package.json` lint/coverage, the Docker `COPY` list, the release static archive,
this map, and the changelog.
