"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
    app,
    document,
    window,
    json,
    mockApi,
    resetApi,
    waitFor,
    flush,
} = require("./setup");

const ROOT = path.join(__dirname, "..");
const STYLESHEET = fs
    .readFileSync(path.join(ROOT, "styles.css"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "");

function getMobileCollectionsLink() {
    const links = document.querySelectorAll("#mobile-nav-collections");

    assert.equal(
        links.length,
        1,
        "exactly one #mobile-nav-collections control must exist in the header"
    );

    return links[0];
}

function readMediaBlocks(css) {
    const blocks = [];
    let cursor = 0;

    while (cursor < css.length) {
        const start = css.indexOf("@media", cursor);

        if (start === -1) {
            break;
        }

        const open = css.indexOf("{", start);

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
                    end = index + 1;
                    break;
                }
            }
        }

        if (end === -1) {
            break;
        }

        blocks.push({
            header: css.slice(start, open),
            content: css.slice(open + 1, end - 1),
            start,
            end,
        });

        cursor = end;
    }

    return blocks;
}

function isMobileBreakpoint(header) {
    return /\(\s*max-width\s*:\s*780px\s*\)/i.test(header);
}

function cssWithoutMobileBlocks(css, blocks) {
    let result = "";
    let cursor = 0;

    for (const block of blocks) {
        if (!isMobileBreakpoint(block.header)) {
            continue;
        }

        result += css.slice(cursor, block.start);
        cursor = block.end;
    }

    return result + css.slice(cursor);
}

function selectorMentions(selector, token) {
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    return new RegExp(`${escaped}(?![\\w-])`).test(selector);
}

function ruleBodies(css, token) {
    const bodies = [];
    const rule = /([^{}]+)\{([^{}]*)\}/g;
    let match;

    while ((match = rule.exec(css))) {
        if (selectorMentions(match[1], token)) {
            bodies.push(match[2]);
        }
    }

    return bodies;
}

function declaredDisplay(body) {
    const match = /(?:^|;)\s*display\s*:\s*([^;!]+)/i.exec(body);

    return match ? match[1].trim().toLowerCase() : null;
}

function hasVisibleDisplay(css, token) {
    return ruleBodies(css, token).some((body) => {
        const display = declaredDisplay(body);

        return display !== null && display !== "none";
    });
}

function hasHiddenDisplay(css, token) {
    return ruleBodies(css, token).some(
        (body) => declaredDisplay(body) === "none"
    );
}

function controlStyleTokens(link) {
    const tokens = [];
    const sharedClasses = new Set();

    for (const selector of [
        "#notify-button",
        "#theme-toggle",
        "#auth-button",
        "#settings-button",
    ]) {
        document
            .querySelector(selector)
            ?.classList.forEach((name) => sharedClasses.add(name));
    }

    if (link.id) {
        tokens.push(`#${link.id}`);
    }

    for (const name of link.classList) {
        if (name && !sharedClasses.has(name)) {
            tokens.push(`.${name}`);
        }
    }

    return [...new Set(tokens)];
}

async function waitForHashAndRender(hash, selector) {
    await waitFor(() => window.location.hash === hash);

    try {
        await waitFor(() => document.querySelector(selector), 600);
    } catch {
        // jsdom does not always deliver the hashchange event for anchor clicks.
        window.dispatchEvent(new window.Event("hashchange"));
        await waitFor(() => document.querySelector(selector));
    }
}

test("mobile header exposes a dedicated collections link immediately before the theme toggle", () => {
    const link = getMobileCollectionsLink();
    const actions = document.querySelector(".header-actions");
    const theme = document.querySelector("#theme-toggle");

    assert.ok(actions, "the header actions container must exist");
    assert.ok(theme, "the theme toggle must exist");
    assert.equal(link.parentElement, actions);
    assert.equal(link.tagName, "A");
    assert.equal(link.getAttribute("href"), "#/collections");
    assert.equal(link.nextElementSibling, theme);
    assert.equal(theme.previousElementSibling, link);

    const label = link.getAttribute("aria-label") || "";
    const title = link.getAttribute("title") || "";

    assert.ok(label.length > 0, "the mobile collections link needs an aria-label");
    assert.ok(title.length > 0, "the mobile collections link needs a title");
    assert.match(label, /[А-Яа-яЁё]/, "the aria-label must be in Russian");
    assert.match(title, /[А-Яа-яЁё]/, "the title must be in Russian");
    assert.match(label, /подбор/i, "the aria-label must name the collections feature");
    assert.match(title, /подбор/i, "the title must name the collections feature");

    const icon = link.querySelector("svg");
    const themeIcon = theme.querySelector("svg");

    assert.ok(icon, "the mobile collections link needs an inline SVG icon");
    assert.ok(themeIcon, "the theme toggle is expected to keep its inline SVG icon");
    assert.equal(icon.namespaceURI, "http://www.w3.org/2000/svg");
    assert.equal(icon.getAttribute("aria-hidden"), "true");
    assert.equal(icon.getAttribute("focusable"), "false");
    assert.ok(icon.querySelector("path, rect, polygon, circle, line, polyline"), "the icon must draw visible geometry");
    assert.notEqual(icon.outerHTML, themeIcon.outerHTML, "the collections icon must differ from the theme icon");
    assert.equal(link.querySelector(".theme-half"), null);

    assert.equal(document.querySelectorAll("#notify-button").length, 1);
    assert.equal(document.querySelectorAll("#theme-toggle").length, 1);
    assert.equal(document.querySelectorAll("#auth-button").length, 1);
    assert.equal(document.querySelectorAll("#settings-button").length, 1);
    assert.equal(actions.querySelectorAll("#notify-button").length, 1);
    assert.equal(actions.querySelectorAll("#settings-button").length, 1);
});

test("mobile collections control is hidden outside the 780px breakpoint and the desktop entry stays available", () => {
    const link = getMobileCollectionsLink();
    const tokens = controlStyleTokens(link);
    const mediaBlocks = readMediaBlocks(STYLESHEET);
    const mobileBlocks = mediaBlocks.filter((block) =>
        isMobileBreakpoint(block.header)
    );
    const desktopCss = cssWithoutMobileBlocks(STYLESHEET, mediaBlocks);
    const mobileCss = mobileBlocks.map((block) => block.content).join("\n");
    const desktopLink = document.querySelector("#nav-collections");

    assert.ok(tokens.length > 0, "the control must have an id or a dedicated class");
    assert.ok(
        mobileBlocks.length > 0,
        "styles.css must keep the existing max-width: 780px breakpoint"
    );
    assert.ok(
        tokens.some((token) => hasHiddenDisplay(desktopCss, token)),
        "the mobile collections control must be hidden by default/on desktop"
    );
    assert.ok(
        tokens.some((token) => hasVisibleDisplay(mobileCss, token)),
        "the mobile collections control must be displayed at max-width: 780px"
    );

    assert.ok(desktopLink, "the existing desktop collections link must remain");
    assert.equal(document.querySelectorAll("#nav-collections").length, 1);
    assert.equal(desktopLink.getAttribute("href"), "#/collections");
    assert.ok(desktopLink.closest(".desktop-nav"), "the desktop entry must stay in .desktop-nav");
    assert.ok(
        !ruleBodies(STYLESHEET, "#nav-collections").some(
            (body) => declaredDisplay(body) === "none"
        ),
        "the desktop collections link must not be hidden by a direct display: none rule"
    );
});

test("mobile collections control reuses the existing routes and shared active state", async () => {
    resetApi();

    const mobile = getMobileCollectionsLink();
    const desktop = document.querySelector("#nav-collections");

    window.history.replaceState(null, "", "#/");
    window.dispatchEvent(new window.Event("hashchange"));
    await flush(10);

    mobile.click();
    await waitForHashAndRender("#/collections", "#collections-grid");
    await waitFor(
        () => document.querySelector("#collections-title")?.textContent === "Подборки"
    );

    assert.equal(mobile.classList.contains("active"), true);
    assert.equal(mobile.getAttribute("aria-current"), "page");
    assert.equal(desktop.classList.contains("active"), true);
    assert.equal(desktop.getAttribute("aria-current"), "page");

    const tile = document.querySelector("#collections-grid [data-genre]");

    assert.ok(tile, "the existing genre index must render its genre tiles");

    const genre = tile.dataset.genre;
    const expectedHash = app.collectionHash(genre);

    assert.ok(genre, "a genre tile must expose its genre");
    assert.match(expectedHash, /^#\/collections\//);

    mockApi("GET /api/v1/movies/collections", () =>
        json(200, {
            data: {
                docs: [
                    {
                        id: 4242,
                        name: "Тестовый фильм",
                        year: 2021,
                        type: "movie",
                        rating: { kp: 7.4 },
                        poster: {},
                    },
                ],
                total: 1,
            },
        })
    );

    tile.click();
    await waitForHashAndRender(expectedHash, "#collection-title");
    await waitFor(() => document.querySelector("#movie-grid .movie-card"));

    assert.ok(document.querySelector("#collection-title").textContent.includes(genre));
    assert.equal(document.querySelector(".collection-back")?.getAttribute("href"), "#/collections");
    // renderHeader() reuses data-nav="collections" for both collection routes,
    // so the genre page keeps the desktop "page" aria-current state.
    assert.equal(mobile.classList.contains("active"), true);
    assert.equal(mobile.getAttribute("aria-current"), "page");
    assert.equal(desktop.classList.contains("active"), true);
    assert.equal(desktop.getAttribute("aria-current"), "page");

    window.history.replaceState(null, "", "#/");
    window.dispatchEvent(new window.Event("hashchange"));
    await waitFor(() => document.querySelector("#catalog-title"));

    assert.equal(mobile.classList.contains("active"), false);
    assert.equal(mobile.hasAttribute("aria-current"), false);
    assert.equal(desktop.classList.contains("active"), false);
    assert.equal(desktop.hasAttribute("aria-current"), false);

    const catalogLink = document.querySelector('.mobile-nav [data-nav="catalog"]');

    assert.ok(catalogLink, "the normal mobile catalog link must remain");
    assert.equal(catalogLink.classList.contains("active"), true);
    assert.equal(catalogLink.getAttribute("aria-current"), "page");
    assert.ok(document.querySelector("#theme-toggle"));
    assert.ok(document.querySelector("#notify-button"));
    assert.ok(document.querySelector("#settings-button"));
    assert.ok(document.querySelector("#auth-button"));
});

