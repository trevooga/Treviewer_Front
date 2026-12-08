"use strict";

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
const STALE_PALETTE = Object.freeze({
    background: "#3a0ca3",
    surface: "#7209b7",
    accent: "#f72585",
    text: "#f8f9fa",
});
const DECOY_PALETTE = Object.freeze({
    background: "#000001",
    surface: "#000002",
    accent: "#000003",
    text: "#000004",
});

const MINI_POSTER = "https://cdn.example/preview/mini-card.jpg";
const OTHER_MINI_POSTER = "https://cdn.example/preview/other-card.jpg";
const DETAIL_POSTER = "https://cdn.example/detail/decoy.jpg";
const STALE_POSTER = "https://cdn.example/preview/stale-card.jpg";

function setRoute(hash) {
    window.history.replaceState(null, "", `/${hash}`);
    window.dispatchEvent(
        new window.Event("hashchange", {
            bubbles: true,
        })
    );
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

function resetSurfaces() {
    app.closeCatalogPreview();
    document
        .querySelectorAll("#film-preview, .film-preview.closing")
        .forEach((element) => element.remove());
    app.clearMovieTheme(document.body);
    document.getElementById("main-content").replaceChildren();
    document.getElementById("modal-root").replaceChildren();
    document.querySelectorAll("[inert]").forEach((element) => {
        element.inert = false;
    });
    app.state.user = null;
    app.state.favorites.clear();
    app.state.marks.clear();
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

function assertPanelTheme(panel, palette, poster, label = "preview theme") {
    const values = styleMap(panel);

    assert.equal(
        panel.getAttribute(MARKER),
        "true",
        `${label}: the active panel must carry the movie theme marker`
    );
    assert.deepEqual(
        [...values.keys()].sort(),
        [...THEME_PROPERTIES].sort(),
        `${label}: the panel must receive exactly the known theme properties`
    );

    for (const [name, property] of Object.entries(THEME_COLORS)) {
        assert.equal(
            (values.get(property) || "").toLowerCase(),
            palette[name].toLowerCase(),
            `${label}: ${property} must use the validated detail palette`
        );
    }

    const posterValue = values.get("--movie-poster") || "";

    assert.match(
        posterValue,
        /^url\(/i,
        `${label}: the poster must be a CSS url`
    );
    assert.ok(
        posterValue.toLowerCase().includes(poster.toLowerCase()),
        `${label}: the mini-card poster must appear in --movie-poster`
    );
}

function assertSurroundingsUnthemed(scene, label) {
    const targets = [
        ["page body", document.body],
        ["document element", document.documentElement],
        ["shared header", document.getElementById("site-header")],
        ["main content", scene.main],
        ["catalog grid", scene.grid],
        ...scene.cards.map((card, index) => [`card ${index}`, card]),
    ];

    for (const [name, element] of targets) {
        assertNeutral(element, `${label}: ${name}`);
    }
}

test.beforeEach(async () => {
    resetApi();
    resetSurfaces();
    setRoute("#/");
    await flush(10);
});

test("expanded preview takes the palette from the detail response and the poster from its mini-card", async () => {
    const id = 930101;
    const cardMovie = movieFixture(id, {
        poster: { preview_url: MINI_POSTER },
        palette: DECOY_PALETTE,
    });
    const detail = detailPayload(id, {
        poster: { preview_url: DETAIL_POSTER },
        palette: THEME_PALETTE,
    });

    mockApi(`GET /api/v1/movies/${id}`, () => json(200, { data: detail }));

    const scene = createScene([cardMovie, movieFixture(id + 1)]);
    const opened = app.openCatalogPreview(scene.cards[0], cardMovie);
    const panel = await waitFor(() => document.getElementById("film-preview"));

    assertNeutral(panel, "preview before the detail response");
    await opened;

    assert.equal(
        detailCalls(id).length,
        1,
        "opening one preview must issue a single detail request"
    );
    assertPanelTheme(panel, THEME_PALETTE, MINI_POSTER);
    assert.equal(
        styleMap(panel).get("--movie-background"),
        THEME_PALETTE.background,
        "the detail palette must win over any card palette"
    );
    assert.equal(
        (panel.getAttribute("style") || "").includes(DETAIL_POSTER),
        false,
        "the detail poster must not source the preview theme"
    );
    assert.equal(
        document.activeElement,
        panel.querySelector("h2"),
        "the preview heading keeps focus on open"
    );
    assertSurroundingsUnthemed(scene, "active preview");
});

test("preview theming is isolated to the active panel from header through sibling cards", async () => {
    const id = 930111;
    const movie = movieFixture(id, { palette: DECOY_PALETTE });

    mockApi(`GET /api/v1/movies/${id}`, () =>
        json(200, { data: detailPayload(id, { palette: THEME_PALETTE }) })
    );

    const scene = createScene([movie, movieFixture(id + 1)]);
    await app.openCatalogPreview(scene.cards[0], movie);

    const panels = document.querySelectorAll("#film-preview");

    assert.equal(panels.length, 1, "only one preview panel may exist");
    assertPanelTheme(panels[0], THEME_PALETTE, MINI_POSTER);
    assertSurroundingsUnthemed(scene, "isolated preview");
});

test("closing the preview immediately clears its theme and restores card focus", async () => {
    const id = 930121;
    const movie = movieFixture(id);

    mockApi(`GET /api/v1/movies/${id}`, () =>
        json(200, { data: detailPayload(id, { palette: THEME_PALETTE }) })
    );

    const scene = createScene([movie]);
    await app.openCatalogPreview(scene.cards[0], movie);

    const panel = document.getElementById("film-preview");
    assertPanelTheme(panel, THEME_PALETTE, MINI_POSTER);

    panel.querySelector(".film-preview-close").click();
    await flush();

    assertNeutral(panel, "closed preview");
    assert.equal(
        document.getElementById("film-preview"),
        null,
        "the closed panel must leave the document"
    );
    assert.equal(
        document.activeElement,
        scene.cards[0],
        "closing restores focus to the originating card"
    );
    assertSurroundingsUnthemed(scene, "closed preview");
});

test("switching away from a themed preview clears the outgoing panel immediately", async () => {
    const first = movieFixture(930131);
    const second = movieFixture(930132, {
        poster: { preview_url: OTHER_MINI_POSTER },
    });
    const pending = detailQueue(second.id);
    const scene = createScene([first, second]);

    mockApi(`GET /api/v1/movies/${first.id}`, () =>
        json(200, {
            data: detailPayload(first.id, { palette: THEME_PALETTE }),
        })
    );

    await app.openCatalogPreview(scene.cards[0], first);

    const firstPanel = document.getElementById("film-preview");
    assertPanelTheme(firstPanel, THEME_PALETTE, MINI_POSTER);

    const secondOpen = app.openCatalogPreview(scene.cards[1], second);

    assertNeutral(firstPanel, "themed outgoing panel on switch");
    assert.equal(
        firstPanel.isConnected,
        false,
        "the themed outgoing panel must be detached on switch"
    );

    const secondPanel = await waitFor(() => document.getElementById("film-preview"));

    assert.notEqual(secondPanel, firstPanel);
    assertNeutral(secondPanel, "pending second panel");

    pending[0].resolve(
        json(200, {
            data: detailPayload(second.id, { palette: ALT_PALETTE }),
        })
    );
    await secondOpen;
    assertPanelTheme(secondPanel, ALT_PALETTE, OTHER_MINI_POSTER, "switched preview");
    assertSurroundingsUnthemed(scene, "after switching previews");
});

test("preview stays neutral for missing or malformed palette and mini-card poster data", async () => {
    const cases = [
        {
            label: "missing palette",
            detail: { palette: undefined },
            card: { poster: { preview_url: MINI_POSTER } },
        },
        {
            label: "malformed palette",
            detail: {
                palette: {
                    ...THEME_PALETTE,
                    accent: "rgb(1 2 3)",
                },
            },
            card: { poster: { preview_url: MINI_POSTER } },
        },
        {
            label: "missing poster",
            detail: { palette: THEME_PALETTE },
            card: { poster: {} },
        },
        {
            label: "invalid poster",
            detail: { palette: THEME_PALETTE },
            card: { poster: { preview_url: "javascript:alert(1)" } },
        },
    ];

    for (const [index, item] of cases.entries()) {
        resetSurfaces();

        const id = 930200 + index;
        const cardMovie = movieFixture(id, {
            ...item.card,
            palette: DECOY_PALETTE,
        });

        mockApi(`GET /api/v1/movies/${id}`, () =>
            json(200, {
                data: detailPayload(id, item.detail),
            })
        );

        const scene = createScene([cardMovie]);

        await app.openCatalogPreview(scene.cards[0], cardMovie);

        const panel = document.getElementById("film-preview");

        assert.ok(panel, `${item.label}: the preview panel must stay usable`);
        assertNeutral(panel, item.label);
        assert.equal(
            styleMap(panel).get("--movie-background"),
            undefined,
            `${item.label}: neither palette half may be applied without the other`
        );
        assert.equal(
            detailCalls(id).length,
            1,
            `${item.label}: the existing detail request is reused`
        );
    }
});

test("a failed detail request keeps the preview neutral and preserves fallback links", async () => {
    const id = 930301;
    const movie = movieFixture(id);

    mockApi(`GET /api/v1/movies/${id}`, () =>
        json(500, { error: { message: "detail unavailable" } })
    );

    const scene = createScene([movie]);
    const opened = app.openCatalogPreview(scene.cards[0], movie);
    const panel = await waitFor(() => document.getElementById("film-preview"));

    await opened;

    assertNeutral(panel, "failed preview");
    assert.equal(
        panel.querySelector("h2").textContent,
        movie.name,
        "the mini-card title remains the fallback"
    );
    assert.equal(
        panel.querySelector(".description").textContent,
        "Описание пока недоступно.",
        "the description fallback remains intact"
    );
    assert.equal(
        panel.querySelector(`a[href="#/movie/${id}/watch"]`).textContent,
        "Смотреть",
        "the watch action remains available"
    );
    assert.equal(
        panel.querySelector(`a[href="#/movie/${id}"]`).textContent,
        "Подробнее",
        "the detail action remains available"
    );
    assert.equal(
        detailCalls(id).length,
        1,
        "the failure must not trigger a duplicate detail request"
    );
});

test("closing aborts an in-flight detail request and leaves the panel neutral", async () => {
    const id = 930401;
    const movie = movieFixture(id);

    mockApi(`GET /api/v1/movies/${id}`, ({ init }) => {
        return new Promise((resolve, reject) => {
            const abort = () => {
                const error = new Error("Aborted");
                error.name = "AbortError";
                reject(error);
            };

            if (init.signal?.aborted) {
                abort();
            } else {
                init.signal?.addEventListener("abort", abort, { once: true });
            }
        });
    });

    const scene = createScene([movie]);
    const request = app.openCatalogPreview(scene.cards[0], movie);
    const panel = await waitFor(() => document.getElementById("film-preview"));

    assertNeutral(panel, "pending preview before abort");

    app.closeCatalogPreview();
    await request;

    assertNeutral(panel, "aborted preview panel");
    assert.equal(
        panel.isConnected,
        false,
        "the aborted preview panel must be detached"
    );
    assertNeutral(document.body, "page after abort");
});

test("switching previews clears the old panel and a late success cannot theme the new one", async () => {
    const first = movieFixture(930501, {
        poster: { preview_url: MINI_POSTER },
    });
    const second = movieFixture(930502, {
        poster: { preview_url: OTHER_MINI_POSTER },
    });
    const firstPending = detailQueue(first.id);
    const secondPending = detailQueue(second.id);
    const scene = createScene([first, second]);

    const firstOpen = app.openCatalogPreview(scene.cards[0], first);
    const firstPanel = await waitFor(() => document.getElementById("film-preview"));

    assertNeutral(firstPanel, "pending first preview");

    const secondOpen = app.openCatalogPreview(scene.cards[1], second);

    assertNeutral(firstPanel, "outgoing preview on switch");
    assert.equal(
        firstPanel.isConnected,
        false,
        "the outgoing panel must be detached on switch"
    );

    const secondPanel = await waitFor(() => document.getElementById("film-preview"));

    assert.notEqual(secondPanel, firstPanel);
    assertNeutral(secondPanel, "pending second preview");

    secondPending[0].resolve(
        json(200, {
            data: detailPayload(second.id, {
                palette: ALT_PALETTE,
                poster: { preview_url: DETAIL_POSTER },
            }),
        })
    );
    await secondOpen;
    assertPanelTheme(secondPanel, ALT_PALETTE, OTHER_MINI_POSTER, "active second preview");

    firstPending[0].resolve(
        json(200, {
            data: detailPayload(first.id, {
                palette: STALE_PALETTE,
                poster: { preview_url: STALE_POSTER },
            }),
        })
    );
    await firstOpen;
    await flush();

    assertPanelTheme(
        secondPanel,
        ALT_PALETTE,
        OTHER_MINI_POSTER,
        "second preview after a stale success"
    );
    assertSurroundingsUnthemed(scene, "after stale success");
});

test("a late failure from an older preview cannot clear the newer active theme", async () => {
    const first = movieFixture(930601);
    const second = movieFixture(930602, {
        poster: { preview_url: OTHER_MINI_POSTER },
    });
    const firstPending = detailQueue(first.id);
    const secondPending = detailQueue(second.id);
    const scene = createScene([first, second]);

    const firstOpen = app.openCatalogPreview(scene.cards[0], first);
    await waitFor(() => document.getElementById("film-preview"));

    const secondOpen = app.openCatalogPreview(scene.cards[1], second);
    const secondPanel = await waitFor(() => document.getElementById("film-preview"));

    secondPending[0].resolve(
        json(200, {
            data: detailPayload(second.id, { palette: ALT_PALETTE }),
        })
    );
    await secondOpen;
    assertPanelTheme(secondPanel, ALT_PALETTE, OTHER_MINI_POSTER, "active second preview");

    firstPending[0].reject(new Error("late failure"));
    await firstOpen;
    await flush();

    assertPanelTheme(
        secondPanel,
        ALT_PALETTE,
        OTHER_MINI_POSTER,
        "second preview after a stale failure"
    );
    assertSurroundingsUnthemed(scene, "after stale failure");
});

test("reopening the same card uses a new preview instance and ignores the earlier response", async () => {
    const id = 930701;
    const movie = movieFixture(id);
    const pending = detailQueue(id);
    const scene = createScene([movie]);
    const card = scene.cards[0];

    const firstOpen = app.openCatalogPreview(card, movie);
    const firstPanel = await waitFor(() => document.getElementById("film-preview"));

    assert.equal(pending.length, 1, "the first opening requests the detail once");

    await app.openCatalogPreview(card, movie);

    assertNeutral(firstPanel, "same-card toggle close");
    assert.equal(firstPanel.isConnected, false);

    const secondOpen = app.openCatalogPreview(card, movie);
    const secondPanel = await waitFor(() => document.getElementById("film-preview"));

    assert.notEqual(secondPanel, firstPanel);
    assert.equal(
        pending.length,
        2,
        "reopening the same card makes one fresh detail request"
    );

    pending[1].resolve(
        json(200, {
            data: detailPayload(id, {
                palette: ALT_PALETTE,
                poster: { preview_url: DETAIL_POSTER },
            }),
        })
    );
    await secondOpen;
    assertPanelTheme(secondPanel, ALT_PALETTE, MINI_POSTER, "reopened preview");

    pending[0].resolve(
        json(200, {
            data: detailPayload(id, {
                palette: STALE_PALETTE,
                poster: { preview_url: STALE_POSTER },
            }),
        })
    );
    await firstOpen;
    await flush();

    assertPanelTheme(
        secondPanel,
        ALT_PALETTE,
        MINI_POSTER,
        "reopened preview after the earlier instance resolves"
    );
    assertSurroundingsUnthemed(scene, "after same-card stale success");
});
