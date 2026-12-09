"use strict";

/*
 * Regression coverage for the public profile banner-route validation.
 *
 * The production `#/user/<id>` render path is exercised directly. These are
 * DOM checks only: they assert that the validated banner URL and palette reach
 * the active profile page as movie-theme custom properties, not that jsdom
 * renders the resulting colors, backdrop or blur.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    app,
    document,
    window,
    ORIGIN,
    json,
    mockApi,
    resetApi,
    flush,
    waitFor,
} = require("./setup");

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
const PALETTE = Object.freeze({
    background: "#102a43",
    surface: "#243b53",
    accent: "#f0b429",
    text: "#f0f4f8",
});
const MEDIA_BANNER = "/media/banners/profile-card.jpg";

function setRoute(hash) {
    window.history.replaceState(null, "", `/${hash}`);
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

function themePosterUrl(element) {
    const value = styleMap(element).get("--movie-poster") || "";
    const match = /^url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)$/i.exec(value);

    if (!match) {
        return "";
    }

    return (match[1] ?? match[2] ?? match[3] ?? "").trim();
}

function assertTheme(page, palette, expectedPoster, label) {
    const values = styleMap(page);

    assert.equal(
        page.getAttribute(MARKER),
        "true",
        `${label}: the active profile page must carry the theme marker`
    );
    assert.deepEqual(
        [...values.keys()].sort(),
        [...THEME_PROPERTIES].sort(),
        `${label}: exactly the known theme properties must be written`
    );

    for (const [name, property] of Object.entries(THEME_COLORS)) {
        assert.equal(
            (values.get(property) || "").toLowerCase(),
            palette[name].toLowerCase(),
            `${label}: ${property} must use the validated palette`
        );
    }

    assert.equal(
        themePosterUrl(page),
        expectedPoster,
        `${label}: the validated banner URL must source --movie-poster`
    );
}

function assertUnthemed(page, label) {
    assert.ok(page, `${label}: the profile page must render`);
    assert.equal(
        page.getAttribute(MARKER),
        null,
        `${label}: the theme marker must be absent`
    );
    assert.deepEqual(
        [...styleMap(page).keys()],
        [],
        `${label}: no theme custom properties may be written`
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

function profileFixture(id, overrides = {}) {
    return Object.assign(
        {
            id,
            display_name: `Профиль ${id}`,
            avatar_url: `/media/avatars/${id}.jpg`,
            banner_url: MEDIA_BANNER,
            banner_palette: PALETTE,
        },
        overrides
    );
}

function mockProfile(profile) {
    mockApi(`GET /api/v1/users/${profile.id}`, () =>
        json(200, { data: profile })
    );
    mockApi(`GET /api/v1/users/${profile.id}/reviews`, () =>
        json(200, { data: [] })
    );
    mockApi(`GET /api/v1/users/${profile.id}/tags`, () =>
        json(200, { data: [] })
    );
}

function apiBanner(id, version, absolute = false) {
    const path = `/api/v1/users/${id}/banner?v=${version}`;

    return absolute ? `${ORIGIN}${path}` : path;
}

async function renderProfile(profile) {
    resetSurfaces();
    resetApi();
    mockProfile(profile);
    setRoute(`#/user/${profile.id}`);
    await app.ext.profile.renderUser(profile.id);

    return waitFor(() => document.querySelector(".user-page"));
}

test.beforeEach(async () => {
    resetApi();
    resetSurfaces();
    setRoute("#/");
    await flush(10);
});

test("relative and same-origin absolute API banner URLs theme the active profile and keep the cache-busting query", async () => {
    const cases = [
        { id: 941101, banner: apiBanner(941101, 1700000000) },
        { id: 941102, banner: apiBanner(941102, 1700000001, true) },
    ];

    for (const { id, banner } of cases) {
        const expected = new URL(banner, ORIGIN).href;
        const page = await renderProfile(profileFixture(id, { banner_url: banner }));

        assertTheme(page, PALETTE, expected, `API banner ${banner}`);
        assert.ok(
            page.querySelector(".profile-head .avatar-xl img"),
            `${banner}: the avatar must remain rendered`
        );

        const image = page.querySelector(".profile-banner img");

        assert.ok(image, `${banner}: the banner image must remain rendered`);
        assert.equal(image.getAttribute("src"), expected);
    }
});

test("the legacy /media/banners/<filename> form still themes the profile", async () => {
    const id = 941201;
    const page = await renderProfile(
        profileFixture(id, { banner_url: MEDIA_BANNER })
    );

    assertTheme(
        page,
        PALETTE,
        new URL(MEDIA_BANNER, ORIGIN).href,
        "media banner"
    );
    assert.ok(
        page.querySelector(".profile-banner img"),
        "the stored media banner must remain rendered"
    );
});

test("invalid banner routes leave the active profile unthemed", async () => {
    const id = 941301;
    const userinfoOrigin = ORIGIN.replace("//", "//user:pass@");
    const cases = [
        ["different user ID", `/api/v1/users/${id + 1}/banner?v=1`],
        ["avatar route", `/api/v1/users/${id}/avatar?v=1`],
        ["unrelated path", `/api/v1/movies/${id}/banner?v=1`],
        ["trailing slash", `/api/v1/users/${id}/banner/?v=1`],
        ["extra API path segment", `/api/v1/users/${id}/banner/extra?v=1`],
        [
            "foreign origin",
            `https://evil.example/api/v1/users/${id}/banner?v=1`,
        ],
        [
            "userinfo",
            `${userinfoOrigin}/api/v1/users/${id}/banner?v=1`,
        ],
        ["unsafe scheme", "javascript:alert(1)"],
    ];

    for (const [label, banner] of cases) {
        const page = await renderProfile(
            profileFixture(id, { banner_url: banner })
        );

        assertUnthemed(page, `${label} (${banner})`);
        assert.ok(
            page.querySelector(".profile-banner"),
            `${label}: the ordinary banner block must remain`
        );
    }
});
