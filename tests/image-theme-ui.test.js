"use strict";

/*
 * Image-theme UI regressions for the expanded catalog preview, movie glass
 * sections, public profile banner theming and the removed light-theme switch.
 *
 * These are DOM/static-CSS checks only. They do not claim that jsdom renders
 * contrast, backdrop blur or motion; only the selectors and written values are
 * inspected.
 */

const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");

const {
    app,
    document,
    window,
    calls,
    json,
    mockApi,
    resetApi,
    flush,
    waitFor,
} = require("./setup");

const ROOT = path.join(__dirname, "..");
const MARKER = "data-movie-theme";
const THEME_PROPERTIES = Object.freeze([
    "--movie-background",
    "--movie-surface",
    "--movie-accent",
    "--movie-text",
    "--movie-poster",
]);
const THEME_COLORS = Object.freeze({
    background: "--movie-background",
    surface: "--movie-surface",
    accent: "--movie-accent",
    text: "--movie-text",
});

const THEME_PALETTE = Object.freeze({
    background: "#0b132b",
    surface: "#1c2541",
    accent: "#f4d35e",
    text: "#f7f7ff",
});
const ALT_PALETTE = Object.freeze({
    background: "#2d1b2e",
    surface: "#4a2545",
    accent: "#7bdff2",
    text: "#ffffff",
});
const PROFILE_PALETTE = Object.freeze({
    background: "#102a43",
    surface: "#243b53",
    accent: "#f0b429",
    text: "#f0f4f8",
});

const MINI_POSTER = "https://cdn.example/preview/mini-card.jpg";
const OTHER_MINI_POSTER = "https://cdn.example/preview/other-card.jpg";
const DETAIL_POSTER = "https://cdn.example/detail/decoy.jpg";
const BANNER_PATH = "/media/banners/profile-card.jpg";

function readProjectFile(relativePath) {
    return fs.readFileSync(path.join(ROOT, relativePath), "utf8");
}

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((done, fail) => {
        resolve = done;
        reject = fail;
    });
    return { promise, resolve, reject };
}

function setRoute(hash, dispatch = false) {
    window.history.replaceState(null, "", `/${hash}`);

    if (dispatch) {
        window.dispatchEvent(
            new window.Event("hashchange", {
                bubbles: true,
            })
        );
    }
}

function styleMap(element) {
    const values = new Map();
    const source = element?.getAttribute?.("style") || "";

    for (const part of source.split(";")) {
        const separator = part.indexOf(":");

        if (separator <= 0) {
            continue;
        }

        const name = part.slice(0, separator).trim();

        if (name.startsWith("--")) {
            values.set(name, part.slice(separator + 1).trim());
        }
    }

    if (element?.style) {
        for (let index = 0; index < element.style.length; index += 1) {
            const name = element.style.item(index);

            if (name && name.startsWith("--")) {
                values.set(name, element.style.getPropertyValue(name));
            }
        }
    }

    return values;
}

function customPropertyNames(element) {
    return [...styleMap(element).keys()].sort();
}

function assertNeutral(element, label) {
    assert.ok(element, `${label}: the target element is missing`);
    assert.equal(
        element.getAttribute(MARKER),
        null,
        `${label}: the movie theme marker must be absent`
    );
    assert.deepEqual(
        customPropertyNames(element),
        [],
        `${label}: no movie theme custom properties may be written`
    );
}

function assertTheme(element, palette, poster, label) {
    const values = styleMap(element);

    assert.equal(
        element.getAttribute(MARKER),
        "true",
        `${label}: the active element must carry the movie theme marker`
    );
    assert.deepEqual(
        [...values.keys()].sort(),
        [...THEME_PROPERTIES].sort(),
        `${label}: the element must receive exactly the known theme properties`
    );

    for (const [name, property] of Object.entries(THEME_COLORS)) {
        assert.equal(
            (values.get(property) || "").toLowerCase(),
            palette[name].toLowerCase(),
            `${label}: ${property} must use the validated palette`
        );
    }

    const posterValue = values.get("--movie-poster") || "";

    assert.match(posterValue, /^url\(/i, `${label}: the poster must be a CSS url`);
    assert.ok(
        posterValue.toLowerCase().includes(poster.toLowerCase()),
        `${label}: the expected image must source --movie-poster`
    );
}

function resetSurfaces() {
    app.closeCatalogPreview();
    document
        .querySelectorAll("#film-preview, .film-preview.closing")
        .forEach((element) => element.remove());
    app.clearMovieTheme(document.body);
    app.clearMovieTheme(document.documentElement);
    document.getElementById("main-content").replaceChildren();
    document.getElementById("modal-root").replaceChildren();
    document.querySelectorAll("[inert]").forEach((element) => {
        element.inert = false;
    });
    app.state.user = null;
    app.state.favorites.clear();
    app.state.marks.clear();
}

function movieFixture(id, overrides = {}) {
    return Object.assign(
        {
            id,
            name: `Фильм ${id}`,
            type: "movie",
            year: 2024,
            poster: { preview_url: MINI_POSTER },
            rating: { kp: 7.5 },
        },
        overrides
    );
}

function detailPayload(id, overrides = {}) {
    return movieFixture(id, {
        short_description: "Описание из детального ответа.",
        ...overrides,
    });
}

function createScene(movies) {
    const main = document.getElementById("main-content");
    main.replaceChildren();
    const grid = document.createElement("div");
    grid.className = "movie-grid";
    const cards = movies.map((movie) => app.createMovieCard(movie));
    grid.append(...cards);
    main.append(grid);

    return { main, grid, cards };
}

function detailCalls(id) {
    return calls.filter(({ key }) => key === `GET /api/v1/movies/${id}`);
}

function detailQueue(id) {
    const pending = [];
    mockApi(`GET /api/v1/movies/${id}`, () => {
        const item = deferred();
        pending.push(item);
        return item.promise;
    });
    return pending;
}

function assertPreviewSurroundings(scene, label) {
    const targets = [
        ["document element", document.documentElement],
        ["page body", document.body],
        ["shared header", document.getElementById("site-header")],
        ["main content", scene.main],
        ["catalog grid", scene.grid],
        ...scene.cards.map((card, index) => [`card ${index}`, card]),
    ];

    for (const [name, element] of targets) {
        assertNeutral(element, `${label}: ${name}`);
    }
}

function profileFixture(id, overrides = {}) {
    return Object.assign(
        {
            id,
            display_name: `Профиль ${id}`,
            avatar_url: `/media/avatars/${id}.jpg`,
            banner_url: BANNER_PATH,
            banner_palette: PROFILE_PALETTE,
        },
        overrides
    );
}

function mockProfile(profile, options = {}) {
    mockApi(`GET /api/v1/users/${profile.id}`, () =>
        json(200, { data: profile })
    );
    mockApi(`GET /api/v1/users/${profile.id}/reviews`, () =>
        json(200, { data: options.reviews || [] })
    );
    mockApi(`GET /api/v1/users/${profile.id}/tags`, () =>
        json(200, { data: options.tags || [] })
    );
}

function profileQueue(id) {
    const pending = [];
    mockApi(`GET /api/v1/users/${id}`, () => {
        const item = deferred();
        pending.push(item);
        return item.promise;
    });
    mockApi(`GET /api/v1/users/${id}/reviews`, () => json(200, { data: [] }));
    mockApi(`GET /api/v1/users/${id}/tags`, () => json(200, { data: [] }));
    return pending;
}

function assertPageSurroundings(label) {
    for (const [name, element] of [
        ["document element", document.documentElement],
        ["page body", document.body],
        ["shared header", document.getElementById("site-header")],
        ["main content", document.getElementById("main-content")],
    ]) {
        assertNeutral(element, `${label}: ${name}`);
    }
}

function cssRuleBlocks(source) {
    const css = source.replace(/\/\*[\s\S]*?\*\//g, "");

    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
        selector: match[1].trim(),
        body: match[2],
    }));
}

function cssAtRuleBlocks(source, marker) {
    const css = source.replace(/\/\*[\s\S]*?\*\//g, "");
    const blocks = [];
    let from = 0;

    while ((from = css.indexOf(marker, from)) !== -1) {
        const open = css.indexOf("{", from);

        if (open === -1) {
            break;
        }

        let depth = 0;
        let end = -1;

        for (let index = open; index < css.length; index += 1) {
            if (css[index] === "{") {
                depth += 1;
            } else if (css[index] === "}") {
                depth -= 1;

                if (depth === 0) {
                    end = index;
                    break;
                }
            }
        }

        if (end === -1) {
            break;
        }

        blocks.push(css.slice(open + 1, end));
        from = end + 1;
    }

    return blocks;
}

test.beforeEach(async () => {
    resetApi();
    resetSurfaces();
    setRoute("#/");
    await flush(10);
});

test("expanded preview applies the detail palette and its own poster, then resets on close and switch", async () => {
    const first = movieFixture(940101, { palette: THEME_PALETTE });
    const second = movieFixture(940102, {
        poster: { preview_url: OTHER_MINI_POSTER },
    });
    const detail = detailPayload(first.id, {
        poster: { preview_url: DETAIL_POSTER },
        palette: THEME_PALETTE,
    });

    mockApi(`GET /api/v1/movies/${first.id}`, () => json(200, { data: detail }));

    const scene = createScene([first, second]);
    const opened = app.openCatalogPreview(scene.cards[0], first);
    const panel = await waitFor(() => document.getElementById("film-preview"));

    assertNeutral(panel, "preview before the detail response");
    await opened;

    assert.equal(
        detailCalls(first.id).length,
        1,
        "the existing detail request is reused exactly once"
    );
    assertTheme(panel, THEME_PALETTE, MINI_POSTER, "active preview");
    assert.equal(
        (panel.getAttribute("style") || "").toLowerCase().includes(DETAIL_POSTER.toLowerCase()),
        false,
        "the detail poster must not source the mini-card preview theme"
    );
    assertPreviewSurroundings(scene, "active preview");

    const secondPending = detailQueue(second.id);
    const secondOpen = app.openCatalogPreview(scene.cards[1], second);
    const secondPanel = await waitFor(() => document.getElementById("film-preview"));

    assertNeutral(panel, "outgoing preview on switch");
    assert.equal(panel.isConnected, false, "the outgoing panel must be detached");
    assertNeutral(secondPanel, "pending replacement preview");

    secondPending[0].resolve(
        json(200, {
            data: detailPayload(second.id, { palette: ALT_PALETTE }),
        })
    );
    await secondOpen;

    assertTheme(secondPanel, ALT_PALETTE, OTHER_MINI_POSTER, "switched preview");
    assertPreviewSurroundings(scene, "switched preview");

    secondPanel.querySelector(".film-preview-close").click();
    await flush();

    assertNeutral(secondPanel, "closed preview");
    assert.equal(document.getElementById("film-preview"), null);
    assertPreviewSurroundings(scene, "closed preview");
});

test("styles.css keeps the preview palette on the panel backdrop layer and isolates it from the page chrome", () => {
    const rules = cssRuleBlocks(readProjectFile("styles.css"));
    const inner = rules.find(
        ({ selector }) =>
            selector.includes(
                '.film-preview[data-movie-theme="true"] .film-preview-inner'
            )
    );

    assert.ok(inner, "the themed preview inner layer must exist");
    assert.match(inner.body, /background-color\s*:\s*var\(--movie-surface\)/i);
    assert.match(inner.body, /background-image\s*:[^;]*var\(--movie-poster\)/i);
    assert.match(inner.body, /gradient\(/i);
    assert.match(inner.body, /color\s*:\s*var\(--movie-text\)/i);

    const themedParts = [
        ["Title", /\.film-preview-copy h2/, /var\(--movie-text\)/],
        ["metadata", /\.metadata[^)]*\.description/, /var\(--preview-theme-muted\)/],
        ["scores", /\.preview-score/, /var\(--preview-theme-glass\)/],
        ["actions", /\.film-preview-actions \.button/, /var\(--preview-theme-glass\)/],
        ["close control", /\.film-preview-close/, /var\(--preview-theme-glass\)/],
    ];

    for (const [name, selectorPattern, propertyPattern] of themedParts) {
        assert.ok(
            rules.some(
                ({ selector, body }) =>
                    selectorPattern.test(selector) &&
                    propertyPattern.test(body)
            ),
            `the preview ${name} must use the active preview palette`
        );
    }

    const previewThemeRules = rules.filter(
        ({ selector }) =>
            /^\s*\.film-preview\[data-movie-theme="true"\]/.test(selector)
    );

    assert.ok(previewThemeRules.length > 0, "preview theme rules must exist");
    assert.ok(
        previewThemeRules.every(
            ({ selector }) =>
                !/(?:^|,)\s*(?:body|html|\.site-header|\.movie-grid|\.movie-card)\b/.test(
                    selector
                )
        ),
        "preview theming must not target the page chrome, grid or cards"
    );
});

test("movie glass sections and reduced motion are scoped to the active movie theme", () => {
    const css = readProjectFile("styles.css");
    const rules = cssRuleBlocks(css);
    const sectionSelector = (selector) =>
        /\.review-editor/.test(selector) &&
        /\.tag-editor/.test(selector) &&
        /\.section:has\(> \.people\)/.test(selector) &&
        /\.section:has\(> \.mark-picker\)/.test(selector) &&
        /#comments-section/.test(selector);

    assert.ok(
        rules.some(
            ({ selector, body }) =>
                sectionSelector(selector) &&
                /background\s*:\s*var\(--movie-surface\)/i.test(body) &&
                !/backdrop-filter/i.test(body)
        ),
        "movie sections need a dense palette fallback before the glass layer"
    );
    assert.ok(
        rules.some(
            ({ selector, body }) =>
                sectionSelector(selector) &&
                /background\s*:\s*var\(--movie-theme-glass\)/i.test(body) &&
                /-webkit-backdrop-filter\s*:\s*blur/i.test(body) &&
                /backdrop-filter\s*:\s*blur/i.test(body)
        ),
        "movie sections need the translucent glass surface under @supports"
    );
    /*
     * The reduced-motion media block lists this backdrop in a selector group.
     * Match the standalone normal rule by its full selector so the poster
     * assertion cannot land in that motion-only declaration block.
     */
    const profileBackdrop = rules.find(
        ({ selector, body }) =>
            selector.trim() ===
                '.user-page[data-movie-theme="true"]::before' &&
            /position\s*:\s*absolute/i.test(body)
    );

    assert.ok(
        profileBackdrop,
        "the normal profile backdrop must be owned by the active user page"
    );
    assert.match(
        profileBackdrop.body,
        /var\(--movie-poster\)/i,
        "the normal profile backdrop must paint the stored banner poster"
    );
    assert.match(profileBackdrop.body, /position\s*:\s*absolute/i);
    assert.match(profileBackdrop.body, /pointer-events\s*:\s*none/i);

    const reducedBlocks = cssAtRuleBlocks(
        css,
        "@media (prefers-reduced-motion: reduce)"
    );
    const themedReduced = reducedBlocks.find(
        (block) =>
            block.includes('body[data-movie-theme="true"]') &&
            block.includes('.film-preview[data-movie-theme="true"]') &&
            block.includes('.user-page[data-movie-theme="true"]')
    );

    assert.ok(
        themedReduced,
        "reduced-motion coverage must exist for the active movie theme"
    );
    for (const selector of [
        'body[data-movie-theme="true"]',
        '.film-preview[data-movie-theme="true"]',
        '.user-page[data-movie-theme="true"]',
    ]) {
        assert.ok(
            themedReduced.includes(selector),
            `reduced motion must cover ${selector}`
        );
    }
    assert.match(themedReduced, /animation\s*:\s*none/i);
    assert.match(themedReduced, /transition\s*:\s*none/i);
});

test("public profile applies its server banner palette and keeps the banner and avatar visible", async () => {
    const profile = profileFixture(940201);

    mockProfile(profile);
    setRoute(`#/user/${profile.id}`);
    await app.ext.profile.renderUser(profile.id);

    const page = await waitFor(() => document.querySelector(".user-page"));
    const banner = page.querySelector(".profile-banner img");
    const avatar = page.querySelector(".profile-head .avatar-xl img");

    assertTheme(page, PROFILE_PALETTE, BANNER_PATH, "profile page");
    assert.ok(banner, "the uploaded banner image must remain rendered");
    assert.equal(
        banner.getAttribute("src"),
        new URL(BANNER_PATH, app.CONFIG.apiBaseUrl).href,
        "the banner image must keep its stored URL"
    );
    assert.ok(avatar, "the avatar image must remain rendered");
    assert.equal(
        avatar.getAttribute("src"),
        new URL(profile.avatar_url, app.CONFIG.apiBaseUrl).href,
        "the avatar must keep its stored URL"
    );
    assertNeutral(banner, "profile banner element");
    assertNeutral(avatar, "profile avatar element");
    assert.equal(
        page.querySelectorAll(".profile-banner img").length,
        1,
        "the theme must not duplicate or replace the banner image"
    );
    assertPageSurroundings("themed profile");
});

test("profile pages stay neutral for absent or invalid banner palette and banner data", async () => {
    const cases = [
        {
            id: 940301,
            label: "missing palette",
            profile: profileFixture(940301, { banner_palette: undefined }),
        },
        {
            id: 940302,
            label: "malformed palette",
            profile: profileFixture(940302, {
                banner_palette: { ...PROFILE_PALETTE, accent: "rgb(1 2 3)" },
            }),
        },
        {
            id: 940303,
            label: "absent banner",
            profile: profileFixture(940303, { banner_url: "" }),
        },
        {
            id: 940304,
            label: "untrusted banner origin",
            profile: profileFixture(940304, {
                banner_url: "https://evil.example/banners/profile.jpg",
            }),
        },
    ];

    for (const item of cases) {
        resetSurfaces();
        mockProfile(item.profile);
        setRoute(`#/user/${item.id}`);
        await app.ext.profile.renderUser(item.id);

        const page = await waitFor(() => document.querySelector(".user-page"));

        assertNeutral(page, item.label);
        assert.ok(
            page.querySelector(".profile-banner"),
            `${item.label}: the ordinary profile banner block must remain`
        );
        assertPageSurroundings(item.label);
    }
});

test("leaving the profile detaches its themed view and leaves the catalog chrome neutral", async () => {
    const profile = profileFixture(940401);

    mockProfile(profile);
    setRoute(`#/user/${profile.id}`);
    await app.ext.profile.renderUser(profile.id);

    const themedPage = await waitFor(() => document.querySelector(".user-page"));

    assertTheme(themedPage, PROFILE_PALETTE, BANNER_PATH, "profile before departure");

    setRoute("#/", true);
    await waitFor(() => !document.querySelector(".user-page"));

    assert.equal(themedPage.isConnected, false, "the themed profile view must be detached");
    assertNeutral(document.body, "catalog after profile departure");
    assertNeutral(document.getElementById("site-header"), "header after profile departure");
    assertNeutral(document.getElementById("main-content"), "main after profile departure");
});

test("a profile change and a same-id revisit cannot accept a stale banner theme", async () => {
    const first = profileFixture(940501);
    const second = profileFixture(940502, { banner_palette: ALT_PALETTE });
    const pendingFirst = profileQueue(first.id);

    setRoute(`#/user/${first.id}`);
    const firstRender = app.ext.profile.renderUser(first.id);
    const firstPage = await waitFor(() => document.querySelector(".user-page"));

    mockProfile(second);
    setRoute(`#/user/${second.id}`);
    await app.ext.profile.renderUser(second.id);

    const secondPage = await waitFor(() => document.querySelector(".user-page"));

    assert.notEqual(secondPage, firstPage);
    assertTheme(secondPage, ALT_PALETTE, BANNER_PATH, "new profile");

    pendingFirst[0].resolve(json(200, { data: first }));
    await firstRender;
    await flush();

    assert.equal(firstPage.isConnected, false, "the old profile view must stay detached");
    assertTheme(secondPage, ALT_PALETTE, BANNER_PATH, "new profile after a stale response");
    assertPageSurroundings("new profile after a stale response");

    const revisitId = 940503;
    const pendingRevisit = profileQueue(revisitId);

    resetSurfaces();
    setRoute(`#/user/${revisitId}`);
    const firstRevisit = app.ext.profile.renderUser(revisitId);
    const firstRevisitPage = await waitFor(() => document.querySelector(".user-page"));

    const secondRevisit = app.ext.profile.renderUser(revisitId);
    const secondRevisitPage = await waitFor(() => document.querySelector(".user-page"));

    assert.notEqual(secondRevisitPage, firstRevisitPage);
    assert.equal(pendingRevisit.length, 2, "the revisit must issue a fresh request");

    pendingRevisit[1].resolve(
        json(200, {
            data: profileFixture(revisitId, { banner_palette: ALT_PALETTE }),
        })
    );
    await secondRevisit;
    assertTheme(secondRevisitPage, ALT_PALETTE, BANNER_PATH, "revisited profile");

    pendingRevisit[0].resolve(
        json(200, {
            data: profileFixture(revisitId, { banner_palette: THEME_PALETTE }),
        })
    );
    await firstRevisit;
    await flush();

    assert.equal(
        firstRevisitPage.isConnected,
        false,
        "the earlier same-id view must stay detached"
    );
    assertTheme(
        secondRevisitPage,
        ALT_PALETTE,
        BANNER_PATH,
        "revisited profile after the earlier response"
    );
    assertPageSurroundings("revisited profile after a stale response");
});

test("the light-theme toggle and persisted preference are gone while catalog view persistence remains", () => {
    const index = readProjectFile("index.html");
    const appSource = readProjectFile("app.js");
    const catalogPage = readProjectFile("catalog-page.js");
    const css = readProjectFile("styles.css");
    const header = document.querySelector(".header-actions");

    assert.ok(header, "the header actions must still exist");
    assert.equal(
        document.querySelector("#theme-toggle, [data-theme-toggle], .theme-toggle"),
        null,
        "the header must not expose a light-theme toggle"
    );
    assert.doesNotMatch(
        header.textContent,
        /(?:Тёмн|Светл|theme)/i,
        "the header must not advertise a theme switch"
    );
    assert.equal(
        document.documentElement.getAttribute("data-theme"),
        "dark",
        "the static base theme remains dark"
    );

    assert.doesNotMatch(index, /treviewer\.theme/);
    assert.doesNotMatch(appSource, /treviewer\.theme/);
    assert.doesNotMatch(appSource, /\bapplyTheme\b/);
    assert.doesNotMatch(css, /data-theme\s*=\s*["']light["']/);
    assert.doesNotMatch(css, /\.theme-toggle|#theme-toggle/);

    assert.match(appSource, /localStorage\.getItem\("treviewer\.catalogView"\)/);
    assert.match(catalogPage, /localStorage\.setItem\("treviewer\.catalogView"/);
    assert.ok(
        app.state.catalogView === "grid" || app.state.catalogView === "list",
        "catalog view state must keep its grid/list values"
    );
});
