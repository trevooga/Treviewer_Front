"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { app, document, window, calls, json, mockApi, resetApi, flush, waitFor } = require("./setup");

function film(id, extra = {}) {
    return {
        id,
        name: `Фильм ${id}`,
        description: `Описание ${id}`,
        poster: {
            preview_url: `https://img.example/${id}-preview.jpg`,
            url: `https://img.example/${id}.jpg`,
        },
        ...extra,
    };
}

function renderResults(docs, result = {}) {
    app.state.filters.page = result.page || 1;
    app.renderSearchResults({
        docs,
        total: result.total ?? docs.length,
        page: result.page || 1,
        total_pages: result.total_pages || 1,
    });
}

test("the catalog layout switch preserves loaded results and avoids another request", async () => {
    mockApi("GET /api/v1/movies/search", () => json(200, {
        data: { docs: [film(316, { year: 2005 })], total: 1, page: 1 },
    }));
    window.location.hash = "#/";

    const card = await waitFor(() => document.querySelector("#movie-grid .movie-card"));
    const grid = card.parentElement;
    const listButton = document.querySelector(".view-toggle [aria-label='Список']");
    const gridButton = document.querySelector(".view-toggle [aria-label='Сетка']");
    const requestsBeforeSwitch = calls.length;

    listButton.click();
    assert.ok(grid.classList.contains("view-list"));
    assert.equal(grid.firstElementChild, card);
    assert.equal(listButton.getAttribute("aria-pressed"), "true");
    assert.equal(gridButton.getAttribute("aria-pressed"), "false");
    assert.equal(window.localStorage.getItem("treviewer.catalogView"), "list");
    assert.equal(calls.length, requestsBeforeSwitch);

    gridButton.click();
    assert.ok(grid.classList.contains("view-grid"));
    assert.equal(gridButton.getAttribute("aria-pressed"), "true");
    assert.equal(window.localStorage.getItem("treviewer.catalogView"), "grid");
});

test("the filter trigger exposes the filter panel state", () => {
    const toggle = document.querySelector(".filter-trigger");
    const panel = document.getElementById(toggle.getAttribute("aria-controls"));

    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    toggle.click();
    assert.equal(toggle.getAttribute("aria-expanded"), "true");
    assert.ok(panel.closest(".filter-disclosure").classList.contains("open"));
    toggle.click();
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.ok(!panel.closest(".filter-disclosure").classList.contains("open"));
});

test("100-film pages combine consecutive requests and preserve the last partial page", async () => {
    mockApi("GET /api/v1/movies/search", ({ url }) => {
        const page = Number(url.searchParams.get("page"));
        const limit = Number(url.searchParams.get("limit"));
        const start = (page - 1) * limit + 1;
        const docs = Array.from({ length: Math.min(limit, 111 - start) }, (_, index) => {
            const id = start + index;
            return film(id);
        });
        return json(200, { data: { docs, total: 110, page, total_pages: Math.ceil(110 / limit) } });
    });
    const select = document.querySelector(".page-size select");
    select.value = "100";
    const callsBefore = calls.length;
    select.dispatchEvent(new window.Event("change"));
    await waitFor(() => document.querySelectorAll("#movie-grid .movie-card").length === 100);
    document.querySelector("#pagination button:last-child").click();
    await waitFor(() => document.querySelectorAll("#movie-grid .movie-card").length === 10);
    assert.deepEqual(calls.slice(callsBefore).map(({url}) => [
        url.searchParams.get("page"), url.searchParams.get("limit"),
    ]), [["1", "50"], ["2", "50"], ["3", "50"]]);
    assert.match(document.querySelector("#movie-grid .movie-card").textContent, /Фильм 101/);
    assert.match(document.querySelector("#pagination").textContent, /2 \/ 2/);
});

test("catalog film preview opens inline and Escape restores the card focus", async () => {
    mockApi("GET /api/v1/movies/101", () => json(200, {
        data: { id: 101, name: "Фильм 101", description: "Краткое описание" },
    }));
    const card = document.querySelector("#movie-grid .movie-card");
    card.click();
    const panel = await waitFor(() => document.querySelector("#film-preview"));
    assert.equal(card.getAttribute("aria-expanded"), "true");
    assert.equal(panel.querySelector(".primary").getAttribute("href"), "#/movie/101/watch");
    await waitFor(() => panel.textContent.includes("Краткое описание"));
    window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));
    assert.equal(document.querySelector("#film-preview"), null);
    assert.equal(document.activeElement, card);
});

test("the catalog drops incomplete films but keeps short descriptions and full poster URLs", () => {
    renderResults([
        film(1, { name: "Полная карточка" }),
        film(2, { name: "   " }),
        film(3, { description: "", short_description: "Короткое описание", poster: { url: "https://img.example/3.jpg" } }),
        film(4, { description: "  ", short_description: " \n " }),
        film(5, { poster: { preview_url: "ftp://img.example/5.jpg", url: "не ссылка" } }),
        film(6, { description: "" }),
        film(7, { description: " ", short_description: "Короткое", poster: { preview_url: "https://img.example/7-preview.jpg", url: "https://img.example/7.jpg" } }),
    ]);

    assert.deepEqual(
        [...document.querySelectorAll("#movie-grid .movie-card")].map((card) => card.getAttribute("href")),
        ["#/movie/1", "#/movie/3", "#/movie/7"]
    );
});

test("a failed poster falls back to the full URL and then removes the catalog card", async () => {
    mockApi("GET /api/v1/movies/11", () => json(200, { data: film(11) }));
    renderResults([film(11)]);
    const card = document.querySelector("#movie-grid .movie-card");
    const image = card.querySelector("img");
    const staleImage = image;

    assert.equal(image.getAttribute("src"), "https://img.example/11-preview.jpg");
    image.dispatchEvent(new window.Event("error"));
    assert.equal(image.getAttribute("src"), "https://img.example/11.jpg");
    image.dispatchEvent(new window.Event("error"));
    assert.equal(document.querySelector("#movie-grid .movie-card"), null);
    assert.match(document.querySelector("#movie-grid").textContent, /На этой странице/);

    renderResults([film(12)]);
    staleImage.dispatchEvent(new window.Event("error"));
    assert.ok(document.querySelector("#movie-grid .movie-card[href='#/movie/12']"));
});

test("removing an open preview card closes its inline panel", async () => {
    mockApi("GET /api/v1/movies/13", () => json(200, { data: film(13) }));
    renderResults([film(13)]);
    const card = document.querySelector("#movie-grid .movie-card");
    card.click();
    await waitFor(() => document.querySelector("#film-preview"));

    const image = card.querySelector("img");
    image.dispatchEvent(new window.Event("error"));
    image.dispatchEvent(new window.Event("error"));

    assert.equal(document.querySelector("#film-preview"), null);
    assert.equal(document.querySelector("#movie-grid .movie-card"), null);
});

test("the inline preview keeps the catalog description when movie details are incomplete", async () => {
    mockApi("GET /api/v1/movies/14", () => json(200, {
        data: { id: 14, year: 2005, description: " ", short_description: "" },
    }));
    renderResults([film(14, { description: "Описание из каталога", short_description: " " })]);
    document.querySelector("#movie-grid .movie-card").click();

    const panel = await waitFor(() => {
        const preview = document.querySelector("#film-preview");
        return preview?.textContent.includes("2005") && preview;
    });
    assert.match(panel.querySelector(".description").textContent, /Описание из каталога/);
    window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));
});

test("an emptied filtered page keeps neighboring pagination controls", () => {
    renderResults([film(30, { name: " " })], { page: 2, total: 40, total_pages: 2 });
    assert.match(document.querySelector("#movie-grid").textContent, /На этой странице/);
    const buttons = document.querySelectorAll("#pagination button");
    assert.equal(buttons.length, 2);
    assert.equal(buttons[0].disabled, false);
    assert.equal(buttons[1].disabled, true);
    assert.match(document.querySelector("#pagination").textContent, /2 \/ 2/);
});

test("sparse catalog batches assemble a full visible page and cap requests at 50 films", async () => {
    mockApi("GET /api/v1/movies/search", ({ url }) => {
        const page = Number(url.searchParams.get("page"));
        const limit = Number(url.searchParams.get("limit"));
        assert.ok(limit <= 50, `request limit ${limit} exceeds 50`);
        const start = (page - 1) * limit + 1;
        const docs = Array.from({ length: 50 }, (_, index) => {
            const id = start + index;
            return id % 2 === 0 ? { id, name: `Фильм ${id}` } : film(id);
        });
        return json(200, { data: { docs, total: 250, page, total_pages: 5 } });
    });
    app.state.filters.query = "catalog-pagination-sparse";
    app.state.filters.limit = 50;
    const select = document.querySelector(".page-size select");
    select.value = "100";
    const before = calls.length;
    select.dispatchEvent(new window.Event("change"));
    await waitFor(() => document.querySelectorAll("#movie-grid .movie-card").length === 100);
    const cards = [...document.querySelectorAll("#movie-grid .movie-card")];
    assert.equal(cards[0].getAttribute("href"), "#/movie/1");
    assert.equal(cards[cards.length - 1].getAttribute("href"), "#/movie/199");
    assert.deepEqual(calls.slice(before).map(({ url }) => [
        url.searchParams.get("page"),
        url.searchParams.get("limit"),
    ]), [
        ["1", "50"], ["2", "50"], ["3", "50"], ["4", "50"], ["5", "50"],
    ]);
    assert.equal(document.querySelector("#result-count").textContent, "125 фильмов");
    assert.match(document.querySelector("#pagination").textContent, /1 \/ 2/);
    const buttons = document.querySelectorAll("#pagination button");
    assert.equal(buttons[0].disabled, true);
    assert.equal(buttons[1].disabled, false);
});

test("forward and back navigation reuse cached batches with stable order", async () => {
    mockApi("GET /api/v1/movies/search", ({ url }) => {
        const page = Number(url.searchParams.get("page"));
        const limit = Number(url.searchParams.get("limit"));
        assert.ok(limit <= 50, `request limit ${limit} exceeds 50`);
        const start = (page - 1) * limit + 1;
        const count = Math.min(limit, 150 - start + 1);
        const docs = Array.from({ length: count }, (_, index) => film(start + index));
        return json(200, { data: { docs, total: 150, page, total_pages: Math.ceil(150 / limit) } });
    });
    app.state.filters.query = "catalog-pagination-navigation";
    app.state.filters.limit = 100;
    const select = document.querySelector(".page-size select");
    select.value = "50";
    select.dispatchEvent(new window.Event("change"));
    await waitFor(() => document.querySelectorAll("#movie-grid .movie-card").length === 50);
    assert.equal(document.querySelector("#result-count").textContent, "На странице: 50");
    assert.deepEqual(
        [...document.querySelectorAll("#movie-grid .movie-card")].map((card) => card.getAttribute("href")),
        [...Array(50)].map((_, index) => `#/movie/${index + 1}`)
    );

    document.querySelector("#pagination button:last-child").click();
    await waitFor(() => document.querySelector("#pagination").textContent.includes("2 / 3"));
    assert.deepEqual(
        [...document.querySelectorAll("#movie-grid .movie-card")].map((card) => card.getAttribute("href")),
        [...Array(50)].map((_, index) => `#/movie/${index + 51}`)
    );

    const callsAfterForward = calls.length;
    document.querySelector("#pagination button:first-child").click();
    await waitFor(() => document.querySelector("#pagination").textContent.includes("1 / 3"));
    assert.equal(calls.length, callsAfterForward);
    assert.deepEqual(
        [...document.querySelectorAll("#movie-grid .movie-card")].map((card) => card.getAttribute("href")),
        [...Array(50)].map((_, index) => `#/movie/${index + 1}`)
    );
});

test("exactly 50 eligible movies produce one visible page and no phantom next page", async () => {
    mockApi("GET /api/v1/movies/search", () => json(200, {
        data: {
            docs: Array.from({ length: 50 }, (_, index) => film(index + 1)),
            total: 50,
            page: 1,
            total_pages: 1,
        },
    }));

    app.state.filters.query = "catalog-exact-fifty";
    app.state.filters.limit = 10;
    const select = document.querySelector(".page-size select");
    select.value = "50";
    select.dispatchEvent(new window.Event("change"));

    await waitFor(() => document.querySelectorAll("#movie-grid .movie-card").length === 50);
    assert.equal(document.querySelectorAll("#movie-grid .movie-card").length, 50);

    const nextButton = document.querySelector("#pagination button:last-child");
    assert.ok(!nextButton || nextButton.disabled, "phantom next page remained enabled");
});

test("changing the search query resets the visible-page cache so stale results cannot overwrite current cards", async () => {
    const oldQuery = "catalog-stale-old";
    const newQuery = "catalog-stale-new";

    let staleStarted = false;
    mockApi("GET /api/v1/movies/search", () => {
        if (!staleStarted) {
            staleStarted = true;
            return new Promise((resolve) => setTimeout(() => resolve(json(200, {
                data: { docs: [film(901)], total: 1, page: 1, total_pages: 1 },
            })), 80));
        }

        return json(200, {
            data: { docs: [film(902)], total: 1, page: 1, total_pages: 1 },
        });
    });

    function searchInput() {
        return document.querySelector("input[type='search']")
            || document.querySelector("input[placeholder*='Поиск']")
            || document.querySelector("#catalog-search")
            || document.querySelector(".catalog-search input")
            || document.querySelector("input");
    }

    const input = searchInput();
    assert.ok(input, "catalog search input was not found");

    const callsBefore = calls.length;
    input.value = oldQuery;
    input.dispatchEvent(new window.Event("input", { bubbles: true }));

    await waitFor(() => calls.length > callsBefore);
    input.value = newQuery;
    input.dispatchEvent(new window.Event("input", { bubbles: true }));

    await waitFor(() => document.querySelector("#movie-grid .movie-card[href='#/movie/902']"));
    await new Promise((resolve) => setTimeout(resolve, 100));

    assert.ok(document.querySelector("#movie-grid .movie-card[href='#/movie/902']"), "current cards were overwritten by stale results");
    assert.equal(document.querySelector("#movie-grid .movie-card[href='#/movie/901']"), null);
});

test("an underfilled first API page pulls the next page into the same visible catalog page", async () => {
    const query = "catalog-underfilled-second-page";
    mockApi("GET /api/v1/movies/search", ({ url }) => {
        const page = Number(url.searchParams.get("page"));
        const limit = Number(url.searchParams.get("limit"));
        assert.equal(limit, 50);
        const base = 7000 + (page - 1) * 10;
        const docs = Array.from({ length: 10 }, (_, index) => film(base + index + 1));
        return json(200, {
            data: { docs, total: 20, page, total_pages: 2 },
        });
    });

    app.state.filters.query = query;
    app.state.filters.limit = 25;
    const select = document.querySelector(".page-size select");
    select.value = "50";
    const callsBefore = calls.length;
    select.dispatchEvent(new window.Event("change"));

    await waitFor(() => document.querySelectorAll("#movie-grid .movie-card").length === 20);
    assert.deepEqual(
        calls.slice(callsBefore).map(({ url }) => [
            url.searchParams.get("page"),
            url.searchParams.get("limit"),
        ]),
        [["1", "50"], ["2", "50"]]
    );
    assert.ok(calls.slice(callsBefore).every(({ url }) => url.searchParams.get("query") === query));
    assert.deepEqual(
        [...document.querySelectorAll("#movie-grid .movie-card")].map((card) => card.getAttribute("href")),
        Array.from({ length: 20 }, (_, index) => `#/movie/${7001 + index}`)
    );
});

test("a dropped first card is refilled from the next API page without duplicates or phantom page", async () => {
    const query = "catalog-poster-refill-unique";
    mockApi("GET /api/v1/movies/search", ({ url }) => {
        const page = Number(url.searchParams.get("page"));
        const limit = Number(url.searchParams.get("limit"));
        assert.equal(limit, 50);
        const start = (page - 1) * limit + 1;
        const docs = Array.from({ length: Math.min(limit, 26 - start + 1) }, (_, index) => film(start + index));
        return json(200, { data: { docs, total: 26, page, total_pages: Math.ceil(26 / limit) } });
    });

    app.state.filters.query = query;
    app.state.filters.limit = 50;
    app.state.filters.page = 1;
    const select = document.querySelector(".page-size select");
    select.value = "25";
    select.dispatchEvent(new window.Event("change"));

    await waitFor(() => document.querySelectorAll("#movie-grid .movie-card").length === 25);
    const firstCard = document.querySelector("#movie-grid .movie-card");
    assert.equal(firstCard.getAttribute("href"), "#/movie/1");
    const image = firstCard.querySelector("img");
    assert.equal(image.getAttribute("src"), "https://img.example/1-preview.jpg");

    image.dispatchEvent(new window.Event("error"));
    assert.equal(image.getAttribute("src"), "https://img.example/1.jpg");
    image.dispatchEvent(new window.Event("error"));

    await waitFor(() =>
        document.querySelectorAll("#movie-grid .movie-card").length === 25 &&
        document.querySelector("#movie-grid .movie-card[href='#/movie/26']") &&
        !document.querySelector("#movie-grid .movie-card[href='#/movie/1']")
    );

    const hrefs = [...document.querySelectorAll("#movie-grid .movie-card")].map((card) => card.getAttribute("href"));
    assert.equal(new Set(hrefs).size, hrefs.length);
    assert.deepEqual(hrefs, Array.from({ length: 25 }, (_, index) => `#/movie/${index + 2}`));

    const nextButton = document.querySelector("#pagination button:last-child");
    assert.ok(!nextButton || nextButton.disabled, "phantom next page remained enabled");
    assert.equal(document.querySelector("#pagination").textContent.trim(), "");
});

/* ---------- Подборки по жанрам ---------- */

const COLLECTION_GENRES = [
    "аниме", "биография", "боевик", "вестерн", "военный", "детектив", "детский",
    "документальный", "драма", "история", "комедия", "концерт", "короткометражка",
    "криминал", "мелодрама", "музыка", "мультфильм", "мюзикл", "приключения",
    "реальное ТВ", "семейный", "спорт", "триллер", "ужасы", "фантастика", "фэнтези",
];

function searchRequests() {
    return calls.filter(({ key }) => key === "GET /api/v1/movies/search");
}

function collectionRequests() {
    return calls.filter(({ key }) => key === "GET /api/v1/movies/collections");
}

async function openCollections() {
    if (window.location.hash !== "#/collections") {
        window.location.hash = "#/collections";
    } else {
        window.dispatchEvent(new window.Event("hashchange"));
    }

    return waitFor(() => document.querySelector("#collections-grid"));
}

function genreButton(genre) {
    return [...document.querySelectorAll("#collections-grid .collection-genre")]
        .find((tile) => tile.dataset.genre === genre);
}

function collectionResponse(docs, extra = {}) {
    return json(200, {
        data: { docs, total: docs.length, page: 1, total_pages: 1, ...extra },
    });
}

function collectionCards() {
    return [...document.querySelectorAll("#movie-grid .movie-card")];
}

function collectionCardHrefs() {
    return collectionCards().map((card) => card.getAttribute("href"));
}

function collectionPagerControls() {
    const pager = document.querySelector("#collection-pagination");

    return pager
        ? {
              pager,
              prev: pager.querySelector(".collection-pagination-prev"),
              next: pager.querySelector(".collection-pagination-next"),
              status: pager.querySelector(".collection-pagination-status"),
          }
        : {};
}

function stylesheetSource() {
    return fs.readFileSync(path.join(__dirname, "..", "styles.css"), "utf8");
}

function cssBlocks(selector, source = stylesheetSource()) {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, "g");

    return [...source.matchAll(pattern)].map((match) => match[1]);
}

function reducedMotionCss(source = stylesheetSource()) {
    const marker = "@media (prefers-reduced-motion: reduce)";
    const blocks = [];
    let start = source.indexOf(marker);

    while (start !== -1) {
        const open = source.indexOf("{", start);
        let depth = 0;
        let end = open;

        for (let index = open; index < source.length; index += 1) {
            if (source[index] === "{") {
                depth += 1;
            } else if (source[index] === "}") {
                depth -= 1;

                if (depth === 0) {
                    end = index;
                    break;
                }
            }
        }

        blocks.push(source.slice(open, end + 1));
        start = source.indexOf(marker, end + 1);
    }

    return blocks.join("\n");
}

test("opening the home page does not fetch a genre collection or load posters", async () => {
    resetApi();

    if (window.location.hash !== "#/") {
        window.location.hash = "#/";
    } else {
        window.dispatchEvent(new window.Event("hashchange"));
    }

    await waitFor(() => document.querySelector("#movie-grid"));
    await flush(20);

    assert.equal(collectionRequests().length, 0);
    assert.equal(document.querySelectorAll("#collections-grid img").length, 0);
    assert.equal(
        calls.some(({ key, url }) =>
            key === "GET /api/v1/movies/search" &&
            (url.searchParams.has("collection") || url.searchParams.get("mode") === "collection")
        ),
        false
    );
});

test("the collections tab sits beside the brand and renders all 26 genres lazily", async () => {
    resetApi();
    await openCollections();

    const nav = document.querySelector(".desktop-nav");
    const link = document.querySelector("#nav-collections");

    assert.ok(nav);
    assert.equal(document.querySelector(".brand").nextElementSibling, nav);
    assert.equal(nav.firstElementChild, link);
    assert.equal(link.getAttribute("href"), "#/collections");
    assert.match(link.textContent, /Подборки/);
    assert.ok(link.classList.contains("active"));
    assert.equal(link.getAttribute("aria-current"), "page");

    const tiles = [...document.querySelectorAll("#collections-grid .collection-genre")];

    assert.equal(tiles.length, 26);
    assert.deepEqual(tiles.map((tile) => tile.dataset.genre), COLLECTION_GENRES);
    assert.deepEqual(tiles.map((tile) => tile.textContent.trim()), COLLECTION_GENRES);
    assert.equal(new Set(tiles.map((tile) => tile.dataset.genreSlug)).size, 26);
    assert.equal(new Set(tiles.map((tile) => tile.dataset.accent)).size, 26);
    assert.equal(document.querySelectorAll("#collections-grid img").length, 0);
    assert.equal(searchRequests().length, 0);
    assert.equal(collectionRequests().length, 0);

    tiles[0].dispatchEvent(new window.Event("mouseenter"));
    tiles[0].focus();

    assert.equal(searchRequests().length, 0);
    assert.equal(collectionRequests().length, 0);
    assert.equal(document.querySelectorAll("#collections-grid img").length, 0);
    assert.ok(tiles[0].classList.contains("is-hovered"));

    tiles[0].dispatchEvent(new window.Event("mouseleave"));
    tiles[0].blur();
});

test("long genre labels stay complete in the wrapping title element", async () => {
    resetApi();
    await openCollections();

    const genre = "короткометражка";
    const tile = genreButton(genre);
    const title = tile?.querySelector(".genre-card-title");

    assert.ok(tile, "the long genre tile is missing");
    assert.ok(title, "the genre tile must use the wrapping title element");
    assert.ok(title.classList.contains("genre-card-title"));
    assert.equal(title.textContent, genre);
    assert.equal(tile.getAttribute("aria-label"), `Открыть подборку «${genre}»`);
    assert.equal(tile.title, `Подборка «${genre}»`);

    /*
     * jsdom cannot lay out text, so inspect the real stylesheet instead of
     * claiming the label was visually measured inside the tile.
     */
    const titleCss = cssBlocks(".genre-card-title").join("\n");

    assert.match(titleCss, /display:\s*block/);
    assert.match(titleCss, /max-width:\s*100%/);
    assert.match(titleCss, /min-width:\s*0/);
    assert.match(titleCss, /overflow-wrap:\s*anywhere/);
    assert.match(titleCss, /word-break:\s*normal/);
    assert.doesNotMatch(titleCss, /white-space:\s*nowrap/);
    assert.doesNotMatch(titleCss, /text-overflow:\s*ellipsis/);
});

test("genre tile hover and focus share one entrance and ease back without restarting", async () => {
    resetApi();
    await openCollections();

    const tile = genreButton("триллер");
    const animations = [];
    const originalDateNow = Date.now;
    const originalAnimate = tile?.animate;
    let now = 1_000_000;
    let cancellations = 0;

    assert.ok(tile);
    Date.now = () => now;
    tile.animate = (keyframes, options) => {
        const animation = {
            keyframes,
            options,
            cancel() {
                cancellations += 1;
            },
        };

        animations.push(animation);
        return animation;
    };

    try {
        tile.dispatchEvent(new window.Event("mouseenter"));
        tile.dispatchEvent(new window.Event("pointerenter"));
        tile.dispatchEvent(
            new window.MouseEvent("mouseover", {
                relatedTarget: document.body,
            })
        );

        assert.ok(tile.classList.contains("is-hovered"));
        assert.equal(
            animations.length,
            1,
            "paired pointer events must not restart the entrance"
        );
        assert.match(tile.style.transform, /translateY\(-7px\)/);
        assert.match(tile.style.transition, /transform \.38s/);
        assert.match(tile.style.transition, /box-shadow \.38s/);

        tile.focus();
        assert.equal(animations.length, 1);

        tile.dispatchEvent(new window.Event("mouseleave"));
        tile.dispatchEvent(new window.Event("pointerleave"));
        tile.dispatchEvent(
            new window.MouseEvent("mouseout", {
                relatedTarget: document.body,
            })
        );

        assert.ok(
            tile.classList.contains("is-hovered"),
            "focus must keep the tile active after pointer exit"
        );
        assert.equal(cancellations, 0);

        tile.blur();

        assert.equal(tile.classList.contains("is-hovered"), false);
        assert.match(
            tile.style.transform,
            /translateY\(-7px\)/,
            "mid-entrance exit must hold a rendered transform before easing back"
        );
        assert.equal(tile.style.boxShadow, "");
        assert.equal(cancellations, 1, "exit must cancel the entrance animation");

        await flush(30);
        assert.equal(
            tile.style.transform,
            "",
            "the deferred rest must settle the tile after the transition starts"
        );

        tile.dispatchEvent(new window.Event("mouseleave"));
        tile.dispatchEvent(new window.Event("pointerleave"));
        assert.equal(
            cancellations,
            1,
            "duplicate exit events must not cancel the exit again"
        );

        now += 50;
        tile.dispatchEvent(new window.Event("mouseenter"));

        assert.ok(tile.classList.contains("is-hovered"));
        assert.equal(
            animations.length,
            1,
            "re-entry during the exit transition must not restart the entrance"
        );

        tile.dispatchEvent(new window.Event("mouseleave"));
        now += 400;
        tile.dispatchEvent(new window.Event("mouseenter"));

        assert.equal(
            animations.length,
            2,
            "a fresh entrance after the exit window may animate again"
        );
    } finally {
        tile.dispatchEvent(new window.Event("mouseleave"));
        tile.dispatchEvent(new window.Event("pointerleave"));
        tile.blur();
        Date.now = originalDateNow;

        if (originalAnimate === undefined) {
            delete tile.animate;
        } else {
            tile.animate = originalAnimate;
        }
    }
});

test("mid-entrance exit hands the rendered transform to the transition and re-entry cancels the deferred rest", async () => {
    resetApi();
    await openCollections();

    const tile = genreButton("фантастика");
    const originalAnimate = tile?.animate;
    const originalDateNow = Date.now;
    const animations = [];
    const events = [];
    const captured = "matrix(1, 0, 0, 1, 0, -6)";
    let now = 2_000_000;
    let cancellations = 0;
    let commits = 0;

    assert.ok(tile);
    Date.now = () => now;
    tile.animate = () => {
        const animation = {
            cancel() {
                cancellations += 1;
                events.push("cancel");
            },
            commitStyles() {
                commits += 1;
                events.push("commit");
                tile.style.transform = captured;
            },
        };

        animations.push(animation);
        return animation;
    };

    try {
        /*
         * jsdom cannot interpolate WAAPI or CSS transitions, so this checks
         * the captured-transform handoff and deferred rest wiring, not actual
         * pixel continuity between frames in a real browser.
         */
        tile.dispatchEvent(new window.Event("pointerenter"));
        assert.equal(animations.length, 1);
        assert.match(tile.style.transform, /translateY\(-7px\)/);

        now += 120;
        tile.dispatchEvent(new window.Event("pointerleave"));

        assert.equal(cancellations, 1, "the active entrance is cancelled once");
        assert.equal(commits, 1, "the rendered transform is committed before cancel");
        assert.deepEqual(
            events,
            ["commit", "cancel"],
            "the rendered transform is captured before WAAPI is cancelled"
        );
        assert.equal(tile.classList.contains("is-hovered"), false);
        assert.equal(
            tile.style.transform,
            captured,
            "the exit starts from the captured rendered transform"
        );
        assert.match(tile.style.transition, /transform \.38s/);

        await flush(40);
        assert.equal(tile.style.transform, "", "the deferred rest settles");

        now += 400;
        tile.dispatchEvent(new window.Event("pointerenter"));
        assert.equal(
            animations.length,
            2,
            "a fresh entrance after the exit window animates again"
        );

        now += 100;
        tile.dispatchEvent(new window.Event("pointerleave"));
        assert.equal(tile.style.transform, captured);

        tile.dispatchEvent(new window.Event("pointerenter"));
        assert.ok(tile.classList.contains("is-hovered"));
        assert.equal(
            animations.length,
            2,
            "re-entry must interrupt the pending rest without replaying the entrance"
        );

        await flush(40);
        assert.match(
            tile.style.transform,
            /translateY\(-7px\)/,
            "re-entry must cancel the deferred rest"
        );
    } finally {
        tile.dispatchEvent(new window.Event("pointerleave"));
        Date.now = originalDateNow;

        if (originalAnimate === undefined) {
            delete tile.animate;
        } else {
            tile.animate = originalAnimate;
        }
    }
});

test("mid-flight reduced-motion changes cancel active tile and ambient animations", async () => {
    resetApi();

    const originalMatchMedia = window.matchMedia;
    const originalAnimate = window.HTMLElement.prototype.animate;
    const query = "(prefers-reduced-motion: reduce)";
    const listeners = new Set();
    const animations = [];
    const media = {
        matches: false,
        media: query,
        onchange: null,
        addEventListener(type, handler) {
            if (type === "change") {
                listeners.add(handler);
            }
        },
        removeEventListener(type, handler) {
            if (type === "change") {
                listeners.delete(handler);
            }
        },
        addListener(handler) {
            listeners.add(handler);
        },
        removeListener(handler) {
            listeners.delete(handler);
        },
        dispatchEvent() {
            return true;
        },
    };

    function setReducedMotion(matches) {
        media.matches = matches;

        for (const handler of [...listeners]) {
            handler({ matches, media: query });
        }
    }

    window.matchMedia = (value) =>
        value === query
            ? media
            : originalMatchMedia.call(window, value);
    window.HTMLElement.prototype.animate = function () {
        const animation = {
            target: this,
            cancelled: false,
            cancel() {
                this.cancelled = true;
            },
        };

        animations.push(animation);
        return animation;
    };

    try {
        await openCollections();

        const tile = genreButton("фэнтези");
        assert.ok(tile, "the collection tile is missing");

        tile.dispatchEvent(new window.Event("pointerenter"));

        const tileAnimation = animations.find(
            (animation) => animation.target === tile
        );

        assert.ok(tileAnimation, "the tile entrance animation started");
        assert.ok(tile.classList.contains("is-hovered"));

        setReducedMotion(true);

        assert.equal(
            tileAnimation.cancelled,
            true,
            "reducing motion must cancel the active tile animation"
        );
        assert.equal(tile.classList.contains("is-hovered"), false);
        assert.equal(tile.style.transform, "");
        assert.equal(tile.style.boxShadow, "");
        assert.equal(tile.style.zIndex, "");

        setReducedMotion(false);
        mockApi("GET /api/v1/movies/collections", () =>
            collectionResponse([film(9001)])
        );
        window.location.hash = "#/collections/драма";

        await waitFor(() => document.querySelector(".collection-ambient"));

        const ambient = document.querySelector(".collection-ambient");
        const ambientAnimation = animations.find(
            (animation) => animation.target === ambient
        );

        assert.ok(ambientAnimation, "the ambient animation started");
        assert.equal(ambientAnimation.cancelled, false);
        ambient.style.transform = "translate3d(2%, 2%, 0) scale(1.02)";

        setReducedMotion(true);

        assert.equal(
            ambientAnimation.cancelled,
            true,
            "reducing motion must cancel the active ambient animation"
        );
        assert.equal(ambient.style.transform, "");
    } finally {
        window.matchMedia = originalMatchMedia;

        if (originalAnimate === undefined) {
            delete window.HTMLElement.prototype.animate;
        } else {
            window.HTMLElement.prototype.animate = originalAnimate;
        }

        window.location.hash = "#/";
    }
});

test("keyboard focus activates a genre tile and releases it back to rest", async () => {
    resetApi();
    await openCollections();

    const tile = genreButton("вестерн");
    const originalAnimate = tile?.animate;
    let animations = 0;
    let cancellations = 0;

    assert.ok(tile);
    tile.animate = () => {
        animations += 1;
        return {
            cancel() {
                cancellations += 1;
            },
        };
    };

    try {
        tile.focus();

        assert.equal(document.activeElement, tile);
        assert.ok(tile.classList.contains("is-hovered"));
        assert.equal(animations, 1);
        assert.match(tile.style.transform, /translateY\(-7px\)/);

        tile.blur();

        assert.equal(tile.classList.contains("is-hovered"), false);
        assert.match(
            tile.style.transform,
            /translateY\(-7px\)/,
            "the keyboard exit must keep the rendered transform for the transition"
        );
        assert.equal(cancellations, 1);

        await flush(30);
        assert.equal(tile.style.transform, "");
    } finally {
        tile.blur();

        if (originalAnimate === undefined) {
            delete tile.animate;
        } else {
            tile.animate = originalAnimate;
        }
    }
});

test("reduced-motion preference suppresses genre tile hover animation while CSS keeps transitions off", async () => {
    resetApi();
    await openCollections();

    const tile = genreButton("ужасы");
    const originalMatchMedia = window.matchMedia;
    const originalAnimate = tile?.animate;
    let animations = 0;

    assert.ok(tile);
    tile.animate = () => {
        animations += 1;
        return { cancel() {} };
    };
    window.matchMedia = (query) => ({
        matches: /prefers-reduced-motion:\s*reduce/.test(query),
        media: query,
        onchange: null,
        addListener() {},
        removeListener() {},
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent() {
            return false;
        },
    });

    try {
        tile.dispatchEvent(new window.Event("mouseenter"));
        tile.dispatchEvent(new window.Event("pointerenter"));
        tile.focus();
        assert.equal(document.activeElement, tile);
        tile.dispatchEvent(
            new window.MouseEvent("mouseover", {
                relatedTarget: document.body,
            })
        );

        assert.equal(tile.classList.contains("is-hovered"), false);
        assert.equal(animations, 0);
    } finally {
        tile.dispatchEvent(new window.Event("mouseleave"));
        tile.dispatchEvent(new window.Event("pointerleave"));
        tile.blur();
        window.matchMedia = originalMatchMedia;

        if (originalAnimate === undefined) {
            delete tile.animate;
        } else {
            tile.animate = originalAnimate;
        }
    }

    const reducedCss = reducedMotionCss();

    assert.match(reducedCss, /\.genre-card[^{]*\{[^}]*transition:\s*none/);
    assert.match(reducedCss, /\.genre-card::before\s*\{\s*transform:\s*none/);
});

test("opening a genre requests only that genre from the collection endpoint and keeps order", async () => {
    resetApi();
    await openCollections();

    const requests = [];
    mockApi("GET /api/v1/movies/collections", ({ url }) => {
        requests.push(url);
        return collectionResponse([
            film(502, { year: 2005, rating: { kp: 9.1 } }),
            film(501, { year: 1999, rating: { kp: 8.4 } }),
        ]);
    });

    const drama = genreButton("драма");
    assert.ok(drama);
    drama.click();

    await waitFor(() => document.querySelectorAll("#movie-grid .movie-card").length === 2);

    assert.equal(searchRequests().length, 0);
    assert.equal(collectionRequests().length, 1);

    const params = requests[0].searchParams;
    assert.equal(requests[0].pathname, "/api/v1/movies/collections");
    assert.equal(params.get("genre"), "драма");
    assert.equal(requests[0].search, `?genre=${encodeURIComponent("драма")}`);
    assert.deepEqual([...params.keys()], ["genre"]);

    const route = app.currentRoute();
    assert.equal(route.kind, "collection");
    assert.equal(route.genre, "драма");
    assert.equal(document.querySelector("#movie-grid").dataset.genre, "драма");
    assert.equal(document.querySelector("#collection-title").textContent, "Подборка: драма");
    assert.match(document.querySelector("#result-count").textContent, /2 фильма/);
    assert.deepEqual(
        [...document.querySelectorAll("#movie-grid .movie-card")].map((card) => card.getAttribute("href")),
        ["#/movie/502", "#/movie/501"]
    );
});

test("collection URLs encode Russian genre names, including spaces", async () => {
    resetApi();

    let seen;
    mockApi("GET /api/v1/movies/collections", ({ url }) => {
        seen = url;
        return collectionResponse([]);
    });

    await app.fetchCollection("реальное ТВ");

    assert.equal(seen.pathname, "/api/v1/movies/collections");
    assert.equal(seen.searchParams.get("genre"), "реальное ТВ");
    assert.equal(seen.search, `?genre=${encodeURIComponent("реальное ТВ")}`);
});

test("selecting a genre with a space sends only the encoded collection request", async () => {
    resetApi();
    await openCollections();

    const requests = [];
    mockApi("GET /api/v1/movies/collections", ({ url }) => {
        requests.push(url);
        return collectionResponse([film(1101, { year: 2006, rating: { kp: 8.8 } })]);
    });

    const genre = "реальное ТВ";
    const tile = genreButton(genre);
    assert.ok(tile);
    tile.click();

    await waitFor(() => document.querySelector("#movie-grid .movie-card[href='#/movie/1101']"));

    assert.equal(searchRequests().length, 0);
    assert.equal(requests.length, 1);
    assert.equal(collectionRequests().length, 1);

    const url = requests[0];
    assert.equal(url.pathname, "/api/v1/movies/collections");
    assert.equal(url.search, `?genre=${encodeURIComponent(genre)}`);
    assert.deepEqual([...url.searchParams.keys()], ["genre"]);
    assert.equal(url.searchParams.get("genre"), genre);
    assert.equal(url.searchParams.has("collection"), false);
    assert.equal(url.searchParams.has("mode"), false);
    assert.equal(url.searchParams.has("limit"), false);

    assert.equal(app.currentRoute().kind, "collection");
    assert.equal(app.currentRoute().genre, genre);
    assert.equal(document.querySelector("#movie-grid").dataset.genre, genre);
    assert.equal(document.querySelector("#collection-title").textContent, `Подборка: ${genre}`);
});

test("a genre view shows the Russian loading state until its response arrives", async () => {
    resetApi();
    await openCollections();

    let finish;
    const pending = new Promise((resolve) => { finish = resolve; });
    mockApi("GET /api/v1/movies/collections", () => pending);

    genreButton("комедия").click();

    await waitFor(() => {
        const count = document.querySelector("#result-count");
        return count?.textContent === "Загрузка…" && collectionRequests().length === 1;
    });

    assert.equal(document.querySelectorAll("#movie-grid .skeleton").length, 10);
    assert.equal(document.querySelectorAll("#movie-grid .movie-card").length, 0);

    finish(collectionResponse([film(601, { year: 2001 })]));
    await waitFor(() => document.querySelector("#movie-grid .movie-card"));
});

test("an empty genre shows the Russian empty state without padding the results", async () => {
    resetApi();
    await openCollections();

    mockApi("GET /api/v1/movies/collections", () => collectionResponse([]));

    genreButton("фэнтези").click();

    await waitFor(() => /В этой подборке пока нет фильмов/.test(
        document.querySelector("#movie-grid")?.textContent || ""
    ));

    assert.equal(document.querySelectorAll("#movie-grid .movie-card").length, 0);
    assert.equal(document.querySelector("#result-count").textContent, "Нет фильмов");
});

test("a genre error is shown in Russian and the collection can be retried", async () => {
    resetApi();
    await openCollections();

    let attempt = 0;
    mockApi("GET /api/v1/movies/collections", () => {
        attempt += 1;
        if (attempt === 1) {
            return json(500, { error: { message: "Кинопоиск недоступен" } });
        }
        return collectionResponse([film(701, { year: 2010 })]);
    });

    genreButton("ужасы").click();

    const error = await waitFor(() => document.querySelector("#movie-grid .error-state"));
    assert.match(error.textContent, /Кинопоиск недоступен/);
    assert.equal(document.querySelector("#result-count").textContent, "Ошибка загрузки");

    const retry = document.querySelector("#movie-grid .error-state + .button");
    assert.equal(retry.textContent, "Попробовать снова");
    retry.click();

    await waitFor(() => document.querySelector("#movie-grid .movie-card[href='#/movie/701']"));
    assert.equal(attempt, 2);
    assert.equal(collectionRequests().length, 2);
});

test("a late genre response cannot replace a different genre", async () => {
    resetApi();
    await openCollections();

    const pending = new Map();
    mockApi("GET /api/v1/movies/collections", ({ url }) => new Promise((resolve) => {
        pending.set(url.searchParams.get("genre"), resolve);
    }));

    genreButton("драма").click();
    await waitFor(() => pending.has("драма") && document.querySelector("#movie-grid[data-genre='драма']"));

    window.location.hash = app.collectionHash("комедия");
    await waitFor(() => pending.has("комедия") && document.querySelector("#movie-grid[data-genre='комедия']"));

    pending.get("драма")(collectionResponse([film(801, { year: 2000 })]));
    await flush(20);

    assert.equal(app.currentRoute().genre, "комедия");
    assert.equal(document.querySelector("#movie-grid").dataset.genre, "комедия");
    assert.equal(document.querySelectorAll("#movie-grid .movie-card").length, 0);

    pending.get("комедия")(collectionResponse([film(802, { year: 2002 })]));
    await waitFor(() => document.querySelector("#movie-grid .movie-card[href='#/movie/802']"));
    assert.equal(document.querySelectorAll("#movie-grid .movie-card").length, 1);
});

test("a late genre response cannot replace the collections grid", async () => {
    resetApi();
    await openCollections();

    let finish;
    mockApi("GET /api/v1/movies/collections", () => new Promise((resolve) => { finish = resolve; }));

    genreButton("драма").click();
    await waitFor(() => typeof finish === "function" && document.querySelector("#movie-grid[data-genre='драма']"));

    window.location.hash = "#/collections";
    await waitFor(() => document.querySelector("#collections-grid"));

    finish(collectionResponse([film(901, { year: 2003 })]));
    await flush(20);

    assert.equal(app.currentRoute().kind, "collections");
    assert.ok(document.querySelector("#collections-grid"));
    assert.equal(document.querySelector("#movie-grid"), null);
    assert.equal(document.querySelectorAll(".collection-genre").length, 26);
});

test("the back link returns to the genre grid without another collection request", async () => {
    resetApi();
    await openCollections();

    mockApi("GET /api/v1/movies/collections", () => collectionResponse([film(1001, { year: 2004 })]));

    genreButton("боевик").click();
    await waitFor(() => document.querySelector("#movie-grid .movie-card[href='#/movie/1001']"));

    const requestsBeforeBack = collectionRequests().length;
    document.querySelector(".collection-back").click();

    await waitFor(() => document.querySelector("#collections-grid"));
    assert.equal(app.currentRoute().kind, "collections");
    assert.equal(collectionRequests().length, requestsBeforeBack);
    assert.equal(document.querySelectorAll(".collection-genre").length, 26);
});

test("an unsupported genre shows a Russian error without fetching films", async () => {
    resetApi();

    window.location.hash = "#/collections/неизвестный";
    const error = await waitFor(() => document.querySelector(".collection-page .error-state"));

    assert.match(error.textContent, /Жанр «неизвестный» не найден/);
    assert.equal(document.querySelectorAll("#movie-grid .movie-card").length, 0);
    assert.equal(searchRequests().length, 0);
    assert.equal(collectionRequests().length, 0);
});

test("collection results keep provider order and are capped at 100 unique films", () => {
    const docs = Array.from({ length: 104 }, (_, index) => film(index + 1));
    docs.splice(3, 0, film(1));

    const movies = app.normalizeCollectionMovies({ docs });

    assert.equal(movies.length, app.COLLECTION_LIMIT);
    assert.equal(new Set(movies.map((movie) => movie.id)).size, 100);
    assert.deepEqual(movies.slice(0, 4).map((movie) => movie.id), [1, 2, 3, 4]);
    assert.equal(movies[movies.length - 1].id, 100);
});

test("collection normalization accepts docs, movies, items and bare arrays while dropping invalid ids", () => {
    const entries = [
        film(1),
        { id: 0, name: "Нулевой" },
        { id: "2", name: "Строковый" },
        film(1),
        film(3),
    ];

    for (const result of [
        { docs: entries },
        { movies: entries },
        { items: entries },
        entries,
    ]) {
        assert.deepEqual(
            app.normalizeCollectionMovies(result).map((movie) => Number(movie.id)),
            [1, 2, 3]
        );
    }

    assert.deepEqual(app.normalizeCollectionMovies(null), []);
    assert.deepEqual(app.normalizeCollectionMovies({ docs: "not-an-array" }), []);
});

test("the collections index is local and the detail request pins the public GET contract", async () => {
    resetApi();
    await openCollections();

    assert.equal(calls.length, 0, "opening the collections index must not request the API");

    let request;
    mockApi("GET /api/v1/movies/collections", ({ url, init }) => {
        request = { url, init };
        return collectionResponse([film(4101, { year: 2001 })]);
    });

    await openHash(app.collectionHash("реальное ТВ"));
    await waitFor(() => document.querySelector("#movie-grid .movie-card[href='#/movie/4101']"));

    assert.ok(request, "the genre detail did not request the collection endpoint");
    assert.equal(request.init.method, "GET");
    assert.equal(request.url.pathname, "/api/v1/movies/collections");
    assert.equal(request.url.search, `?genre=${encodeURIComponent("реальное ТВ")}`);
    assert.deepEqual([...request.url.searchParams.keys()], ["genre"]);
    assert.equal(request.init.credentials, "same-origin");
    assert.equal(request.init.headers.get("Accept"), "application/json");
    assert.equal(request.init.headers.get("X-Requested-With"), "treviewer");
    assert.equal(request.init.headers.has("Authorization"), false);
    assert.ok(request.init.signal, "the collection request must carry an abort signal");
    assert.equal(request.init.signal.aborted, false);
    assert.equal(collectionRequests().length, 1);
    assert.equal(searchRequests().length, 0);
    assert.equal(document.title, "Подборка «реальное ТВ» — treviewer");
    assert.equal(document.querySelector("#movie-grid").dataset.genre, "реальное ТВ");
});

test("a collection 401 is a public failure and does not sign out the signed-in session", async () => {
    resetApi();
    await openCollections();

    const previousUser = app.state.user;
    app.state.user = { id: 700001, display_name: "Тест", avatar_url: "" };

    try {
        mockApi("GET /api/v1/movies/collections", () =>
            json(401, { error: { message: "Сессия закончилась. Войдите снова." } })
        );

        genreButton("драма").click();

        const error = await waitFor(() => document.querySelector("#movie-grid .error-state"));

        assert.match(error.textContent, /Сессия закончилась/);
        assert.equal(app.state.user?.id, 700001);
        assert.equal(
            calls.some(({ key }) => key === "POST /api/v1/auth/logout"),
            false,
            "a collection request must not trigger the global 401 logout"
        );
        assert.equal(collectionRequests().length, 1);
        assert.equal(searchRequests().length, 0);
    } finally {
        app.state.user = previousUser;
    }
});

test("collection rendering preserves provider order, caps at 100 and paginates the bounded result at 25", async () => {
    resetApi();
    await openCollections();

    const docs = Array.from({ length: 105 }, (_, index) => film(5000 + index, { year: 2000 }));
    docs.splice(3, 0, film(5000));

    let fetchCount = 0;
    mockApi("GET /api/v1/movies/collections", () => {
        fetchCount += 1;
        return collectionResponse(docs, { total: 200, page: 2, total_pages: 3 });
    });

    genreButton("драма").click();

    await waitFor(() => collectionCards().length === 25);

    let cards = collectionCards();

    assert.equal(cards.length, 25);
    assert.deepEqual(
        cards.slice(0, 4).map((card) => card.getAttribute("href")),
        ["#/movie/5000", "#/movie/5001", "#/movie/5002", "#/movie/5003"]
    );
    assert.equal(cards[cards.length - 1].getAttribute("href"), "#/movie/5024");
    assert.equal(document.querySelector("#result-count").textContent, "100 фильмов");

    let controls = collectionPagerControls();

    assert.ok(controls.pager, "the bounded collection must render a pager");
    assert.equal(
        document.querySelector(".collection-page .page-size"),
        null,
        "genre collections must not expose a user-selectable page size"
    );
    assert.equal(controls.status.textContent, "1 / 4");
    assert.equal(controls.prev.disabled, true);
    assert.equal(controls.next.disabled, false);

    const loadedRequests = collectionRequests().length;

    for (let page = 2; page <= 4; page += 1) {
        controls.next.click();

        await waitFor(
            () =>
                collectionPagerControls().status?.textContent ===
                `${page} / 4`
        );

        cards = collectionCards();
        assert.equal(
            cards.length,
            25,
            `page ${page} must not exceed 25 cards`
        );
    }

    assert.equal(cards[0].getAttribute("href"), "#/movie/5075");
    assert.equal(cards[cards.length - 1].getAttribute("href"), "#/movie/5099");

    controls = collectionPagerControls();

    assert.equal(controls.prev.disabled, false);
    assert.equal(controls.next.disabled, true);
    assert.equal(
        collectionRequests().length,
        loadedRequests,
        "page navigation must reuse the already loaded collection"
    );
    assert.equal(fetchCount, 1);
});

test("a genre collection with fewer than 25 films shows one page with both controls disabled", async () => {
    resetApi();
    await openCollections();

    const docs = Array.from({ length: 7 }, (_, index) => film(6101 + index));
    mockApi("GET /api/v1/movies/collections", () => collectionResponse(docs));

    genreButton("мелодрама").click();

    await waitFor(() => collectionCards().length === 7);

    assert.deepEqual(
        collectionCardHrefs(),
        docs.map((movie) => `#/movie/${movie.id}`)
    );

    const controls = collectionPagerControls();

    assert.ok(controls.pager);
    assert.equal(controls.status.textContent, "1 / 1");
    assert.equal(controls.status.getAttribute("aria-label"), "Страница 1 из 1");
    assert.equal(controls.prev.disabled, true);
    assert.equal(controls.next.disabled, true);
    assert.equal(controls.pager.hidden, false);
    assert.equal(document.querySelector("#result-count").textContent, "7 фильмов");

    const loadedRequests = collectionRequests().length;

    controls.prev.click();
    controls.next.click();
    await flush(10);

    assert.equal(collectionRequests().length, loadedRequests);
    assert.equal(collectionCards().length, 7);
});

test("a genre collection with exactly 25 films has a single page and no phantom next", async () => {
    resetApi();
    await openCollections();

    const docs = Array.from({ length: 25 }, (_, index) => film(6201 + index));
    mockApi("GET /api/v1/movies/collections", () => collectionResponse(docs));

    genreButton("комедия").click();

    await waitFor(() => collectionCards().length === 25);

    assert.deepEqual(
        collectionCardHrefs(),
        docs.map((movie) => `#/movie/${movie.id}`)
    );

    const controls = collectionPagerControls();

    assert.ok(controls.pager);
    assert.equal(controls.status.textContent, "1 / 1");
    assert.equal(controls.prev.disabled, true);
    assert.equal(controls.next.disabled, true);
    assert.equal(document.querySelector("#result-count").textContent, "25 фильмов");

    const loadedRequests = collectionRequests().length;

    controls.next.click();
    controls.prev.click();
    await flush(10);

    assert.equal(collectionRequests().length, loadedRequests);
    assert.equal(collectionCards().length, 25);
});

test("genre collection pagination uses ordered 25-card pages and reuses the loaded collection", async () => {
    resetApi();
    await openCollections();

    const docs = Array.from({ length: 52 }, (_, index) => film(6301 + index));
    let fetchCount = 0;
    mockApi("GET /api/v1/movies/collections", () => {
        fetchCount += 1;
        return collectionResponse(docs, { total: 52 });
    });

    genreButton("драма").click();

    await waitFor(() => collectionCards().length === 25);

    assert.deepEqual(
        collectionCardHrefs(),
        Array.from({ length: 25 }, (_, index) => `#/movie/${6301 + index}`)
    );

    let controls = collectionPagerControls();

    assert.equal(controls.status.textContent, "1 / 3");
    assert.equal(controls.prev.disabled, true);
    assert.equal(controls.next.disabled, false);

    const loadedRequests = collectionRequests().length;

    controls.next.click();
    await waitFor(
        () => collectionPagerControls().status?.textContent === "2 / 3"
    );

    assert.deepEqual(
        collectionCardHrefs(),
        Array.from({ length: 25 }, (_, index) => `#/movie/${6326 + index}`)
    );

    controls = collectionPagerControls();

    assert.equal(controls.prev.disabled, false);
    assert.equal(controls.next.disabled, false);
    assert.equal(collectionRequests().length, loadedRequests);

    controls.next.click();
    await waitFor(
        () => collectionPagerControls().status?.textContent === "3 / 3"
    );

    assert.deepEqual(collectionCardHrefs(), [
        "#/movie/6351",
        "#/movie/6352",
    ]);
    assert.equal(collectionCards().length, 2);

    controls = collectionPagerControls();

    assert.equal(controls.prev.disabled, false);
    assert.equal(controls.next.disabled, true);
    assert.equal(collectionRequests().length, loadedRequests);

    controls.prev.click();
    await waitFor(
        () => collectionPagerControls().status?.textContent === "2 / 3"
    );

    assert.deepEqual(
        collectionCardHrefs(),
        Array.from({ length: 25 }, (_, index) => `#/movie/${6326 + index}`)
    );
    assert.equal(collectionRequests().length, loadedRequests);
    assert.equal(fetchCount, 1);
});

test("opening another genre resets collection pagination to page one", async () => {
    resetApi();
    await openCollections();

    mockApi("GET /api/v1/movies/collections", ({ url }) => {
        const genre = url.searchParams.get("genre");

        return genre === "драма"
            ? collectionResponse(
                  Array.from({ length: 60 }, (_, index) => film(6401 + index))
              )
            : collectionResponse(
                  Array.from({ length: 30 }, (_, index) => film(6501 + index))
              );
    });

    genreButton("драма").click();
    await waitFor(() => collectionCards().length === 25);

    assert.equal(collectionPagerControls().status.textContent, "1 / 3");
    collectionPagerControls().next.click();

    await waitFor(
        () => collectionPagerControls().status?.textContent === "2 / 3"
    );
    assert.equal(collectionCardHrefs()[0], "#/movie/6426");

    const loadedRequests = collectionRequests().length;

    await openHash(app.collectionHash("комедия"));
    await waitFor(
        () =>
            document.querySelector("#movie-grid")?.dataset.genre ===
                "комедия" && collectionCards().length === 25
    );

    assert.equal(collectionRequests().length, loadedRequests + 1);
    assert.deepEqual(
        collectionCardHrefs(),
        Array.from({ length: 25 }, (_, index) => `#/movie/${6501 + index}`)
    );

    const controls = collectionPagerControls();

    assert.equal(controls.status.textContent, "1 / 2");
    assert.equal(controls.prev.disabled, true);
    assert.equal(controls.next.disabled, false);
    assert.equal(document.querySelector("#result-count").textContent, "30 фильмов");
});

test("re-entering a genre fetches fresh results instead of reusing a cached collection", async () => {
    resetApi();
    await openCollections();

    let attempt = 0;
    mockApi("GET /api/v1/movies/collections", () => {
        attempt += 1;
        return collectionResponse([film(4400 + attempt, { year: 2000 })]);
    });

    const genre = "драма";
    await openHash(app.collectionHash(genre));
    await waitFor(() => document.querySelector("#movie-grid .movie-card[href='#/movie/4401']"));

    await openCollections();
    await openHash(app.collectionHash(genre));
    await waitFor(() => document.querySelector("#movie-grid .movie-card[href='#/movie/4402']"));

    assert.equal(attempt, 2);
    assert.equal(collectionRequests().length, 2);
    assert.equal(document.querySelector("#movie-grid .movie-card[href='#/movie/4401']"), null);
});

test("late collection success cannot replace an account page reached after leaving the grid", async () => {
    resetApi();
    await openCollections();

    let finish;
    let signal;
    const pending = new Promise((resolve) => { finish = resolve; });
    mockApi("GET /api/v1/movies/collections", ({ init }) => {
        signal = init.signal;
        return pending;
    });

    genreButton("драма").click();
    await waitFor(() => signal && document.querySelector("#movie-grid[data-genre='драма']"));

    await openHash("#/profile");
    await waitFor(() => app.currentRoute().kind === "profile" && document.querySelector(".account"));

    assert.equal(signal.aborted, true, "leaving the collection route must abort its request");

    finish(collectionResponse([film(4501, { year: 2000 })]));
    await flush(20);

    assert.equal(app.currentRoute().kind, "profile");
    assert.ok(document.querySelector(".account"));
    assert.equal(document.querySelector(".collection-page"), null);
    assert.equal(document.querySelector("#movie-grid"), null);
    assert.equal(document.querySelectorAll(".movie-card").length, 0);
});

test("late collection failure cannot replace the catalog after leaving the collections route", async () => {
    resetApi();
    await openCollections();

    let reject;
    let signal;
    const pending = new Promise((resolve, rejectFn) => { reject = rejectFn; });
    mockApi("GET /api/v1/movies/collections", ({ init }) => {
        signal = init.signal;
        return pending;
    });

    genreButton("комедия").click();
    await waitFor(() => signal && document.querySelector("#movie-grid[data-genre='комедия']"));

    await openHash("#/");
    await waitFor(() => (
        app.currentRoute().kind === "catalog" &&
        document.querySelector("#movie-grid") &&
        !document.querySelector(".collection-page")
    ));

    assert.equal(signal.aborted, true, "leaving the collections route must abort its request");

    reject(new Error("сеть недоступна"));
    await flush(20);

    assert.equal(app.currentRoute().kind, "catalog");
    assert.equal(document.querySelector(".collection-page"), null);
    assert.equal(document.querySelector("#movie-grid .error-state"), null);
    assert.equal(document.querySelector("#movie-grid").dataset.genre, undefined);
});

test("a late failure for an abandoned genre cannot replace the newer collection state", async () => {
    resetApi();
    await openCollections();

    const pending = new Map();
    mockApi("GET /api/v1/movies/collections", ({ url }) => new Promise((resolve, reject) => {
        pending.set(url.searchParams.get("genre"), { resolve, reject });
    }));

    genreButton("драма").click();
    await waitFor(() => pending.has("драма") && document.querySelector("#movie-grid[data-genre='драма']"));

    await openHash(app.collectionHash("боевик"));
    await waitFor(() => pending.has("боевик") && document.querySelector("#movie-grid[data-genre='боевик']"));

    pending.get("драма").reject(new Error("старый сбой"));
    await flush(20);

    assert.equal(app.currentRoute().genre, "боевик");
    assert.equal(document.querySelector("#movie-grid").dataset.genre, "боевик");
    assert.equal(document.querySelector("#movie-grid .error-state"), null);
    assert.equal(document.querySelectorAll("#movie-grid .movie-card").length, 0);

    pending.get("боевик").resolve(collectionResponse([film(4601, { year: 2001 })]));
    await waitFor(() => document.querySelector("#movie-grid .movie-card[href='#/movie/4601']"));
    assert.equal(document.querySelectorAll("#movie-grid .movie-card").length, 1);
});

test("collection movie cards link and navigate to the movie route", async () => {
    resetApi();
    mockApi("GET /api/v1/movies/collections", () =>
        collectionResponse([film(4701, { year: 2005 })])
    );
    mockApi("GET /api/v1/movies/4701", () => json(200, { data: film(4701, { year: 2005 }) }));
    mockApi("GET /api/v1/movies/4701/comments", () => json(200, { data: [] }));
    mockApi("GET /api/v1/movies/4701/player", () =>
        json(200, { data: { player_url: "https://kinodivbox.github.io/iframe?id=4701" } })
    );

    await openHash(app.collectionHash("драма"));
    const card = await waitFor(() =>
        document.querySelector("#movie-grid .movie-card[href='#/movie/4701']")
    );

    assert.equal(card.getAttribute("aria-expanded"), null);
    card.click();

    await waitFor(() => (
        window.location.hash === "#/movie/4701" &&
        app.currentRoute().kind === "movie"
    ));

    assert.equal(app.currentRoute().id, 4701);
    assert.equal(document.title, "Фильм — treviewer");
    await waitFor(() => document.querySelector(".player-section"));
});

/* ---------- Маршруты, навигация и границы фичи подборок ---------- */

async function openHash(hash) {
    if (window.location.hash !== hash) {
        window.location.hash = hash;
    } else {
        window.dispatchEvent(new window.Event("hashchange"));
    }
}

test("genreCollections registers exactly once and app adapters expose its public contract", () => {
    const feature = app.ext.genreCollections;

    assert.ok(feature, "genreCollections feature is not registered in ext");
    assert.equal(feature.name, "genreCollections");
    assert.equal(typeof feature.matchRoute, "function");
    assert.equal(typeof feature.titleForRoute, "function");
    assert.equal(typeof feature.renderIndex, "function");
    assert.equal(typeof feature.renderDetail, "function");
    assert.equal(feature.renderIndex, feature.renderCollections);
    assert.equal(feature.renderDetail, feature.renderCollection);
    assert.equal(feature.limit, feature.COLLECTION_LIMIT);

    assert.equal(app.COLLECTION_LIMIT, feature.COLLECTION_LIMIT);
    assert.equal(app.COLLECTION_MIN_YEAR, feature.COLLECTION_MIN_YEAR);
    assert.equal(app.COLLECTION_GENRES, feature.genres);
    assert.equal(app.collectionHash("драма"), feature.collectionHash("драма"));
    assert.equal(app.genreSlug("драма"), feature.genreSlug("драма"));
    assert.equal(
        app.buildCollectionParams("реальное ТВ"),
        feature.buildCollectionParams("реальное ТВ")
    );

    const factories = globalThis.TREVIEWER_FEATURES.filter((factory) =>
        /\bname:\s*["']genreCollections["']/.test(String(factory))
    );

    assert.equal(
        factories.length,
        1,
        "genreCollections must register exactly once"
    );
});

test("the collections index route owns its title, heading and hash", async () => {
    resetApi();
    await openCollections();

    assert.equal(app.currentRoute().kind, "collections");
    assert.equal(document.title, "Подборки — treviewer");
    assert.equal(
        document.querySelector("#collections-title").textContent,
        "Подборки"
    );
    assert.equal(decodeURIComponent(window.location.hash), "#/collections");
    assert.equal(collectionRequests().length, 0);
    assert.equal(searchRequests().length, 0);
});

test("collection route aliases, slugs and encoded names render the genre without rewriting the hash", async () => {
    resetApi();
    mockApi("GET /api/v1/movies/collections", () =>
        collectionResponse([film(2001, { year: 2000 })])
    );

    const cases = [
        { hash: "#/collections/драма", genre: "драма" },
        { hash: "#/collection/драма", genre: "драма" },
        { hash: "#/collections?genre=драма", genre: "драма" },
        { hash: "#/collections/драма/", genre: "драма" },
        { hash: "#/collections/drama", genre: "драма" },
        { hash: "#/collection/Drama/", genre: "драма" },
        { hash: "#/collection/sci-fi", genre: "фантастика" },
        {
            hash: "#/collections/%D1%80%D0%B5%D0%B0%D0%BB%D1%8C%D0%BD%D0%BE%D0%B5%20%D0%A2%D0%92",
            genre: "реальное ТВ",
        },
    ];

    for (const { hash, genre } of cases) {
        await openHash(hash);

        const heading = await waitFor(() => {
            const candidate = document.querySelector("#collection-title");

            return candidate?.textContent === `Подборка: ${genre}`
                ? candidate
                : null;
        });

        assert.equal(heading.textContent, `Подборка: ${genre}`);
        assert.equal(app.currentRoute().kind, "collection");
        assert.equal(app.currentRoute().genre, genre);
        assert.equal(document.title, `Подборка «${genre}» — treviewer`);
        assert.equal(
            decodeURIComponent(window.location.hash),
            decodeURIComponent(hash)
        );
        assert.equal(
            document.querySelector("#movie-grid").dataset.genre,
            genre
        );
    }
});

test("unknown genre slugs render a Russian error without a collection or search request", async () => {
    resetApi();

    await openHash("#/collections/not-a-genre");

    const error = await waitFor(() =>
        document.querySelector(".collection-page .error-state")
    );

    assert.match(error.textContent, /Жанр «not-a-genre» не найден/);
    assert.equal(document.title, "Подборка «not-a-genre» — treviewer");
    assert.equal(
        document.querySelector("#collection-title").textContent,
        "Подборка: not-a-genre"
    );
    assert.equal(app.currentRoute().kind, "collection");
    assert.equal(app.currentRoute().genre, "not-a-genre");
    assert.equal(collectionRequests().length, 0);
    assert.equal(searchRequests().length, 0);
});

test("malformed percent-encoded collection names stay an unknown genre instead of crashing routing", () => {
    const malformed = "#/collections/%E0%A4%A";

    assert.deepEqual(app.ext.genreCollections.matchRoute(malformed), {
        kind: "collection",
        genre: "%E0%A4%A",
    });
    assert.equal(
        app.ext.genreCollections.titleForRoute({
            kind: "collection",
            genre: "%E0%A4%A",
        }),
        "Подборка «%E0%A4%A» — treviewer"
    );
    assert.equal(app.ext.genreCollections.matchRoute("#/collection"), null);
});

test("collections queries without a genre fall back to the catalog without a collection request", async () => {
    resetApi();

    await openHash("#/collections?genre=");
    await waitFor(
        () =>
            app.currentRoute().kind === "catalog" &&
            document.title === "treviewer" &&
            !document.querySelector(".collection-page") &&
            document.querySelector("#movie-grid")
    );

    assert.equal(app.currentRoute().kind, "catalog");
    assert.equal(document.title, "treviewer");
    assert.equal(
        decodeURIComponent(window.location.hash),
        "#/collections?genre="
    );
    assert.equal(collectionRequests().length, 0);
    assert.equal(
        app.ext.genreCollections.matchRoute("#/collections?genre="),
        null
    );
    assert.equal(
        app.ext.genreCollections.matchRoute("#/collections?foo=bar"),
        null
    );
});

test("genre tiles navigate with encoded collection hashes and the back link returns to the grid", async () => {
    resetApi();
    await openCollections();

    mockApi("GET /api/v1/movies/collections", () =>
        collectionResponse([film(3001, { year: 2007 })])
    );

    const genre = "реальное ТВ";
    const tile = genreButton(genre);

    assert.ok(tile, "genre tile is missing");
    tile.click();

    await waitFor(() =>
        document.querySelector("#movie-grid .movie-card[href='#/movie/3001']")
    );

    assert.equal(window.location.hash, app.collectionHash(genre));
    assert.equal(
        decodeURIComponent(window.location.hash),
        `#/collections/${genre}`
    );
    assert.equal(app.currentRoute().kind, "collection");
    assert.equal(app.currentRoute().genre, genre);

    const requestsBeforeBack = collectionRequests().length;
    document.querySelector(".collection-back").click();

    await waitFor(() => document.querySelector("#collections-grid"));
    assert.equal(window.location.hash, "#/collections");
    assert.equal(app.currentRoute().kind, "collections");
    assert.equal(collectionRequests().length, requestsBeforeBack);
});

/* ---------- Поиск и фильтры каталога ---------- */

function catalogFilterGroup(label) {
    return [...document.querySelectorAll("#filter-panel .filter-group")].find(
        (group) => group.querySelector("legend")?.textContent === label
    );
}

function catalogFilterSelect(label) {
    return catalogFilterGroup(label)?.querySelector("select");
}

function catalogFilterChips(label) {
    return [...(catalogFilterGroup(label)?.querySelectorAll(".chip") || [])];
}

function addCatalogFilterChip(label, value) {
    const select = catalogFilterSelect(label);

    select.value = value;
    select.dispatchEvent(new window.Event("change"));
}

function installWindowTimerSpy() {
    const originalSetTimeout = window.setTimeout;
    const originalClearTimeout = window.clearTimeout;
    const pending = new Map();
    let nextId = 1;
    let restored = false;

    window.setTimeout = (callback, delay) => {
        const id = nextId;
        nextId += 1;
        pending.set(id, { callback, delay });
        return id;
    };
    window.clearTimeout = (id) => {
        pending.delete(id);
    };

    return {
        pending() {
            return [...pending.values()];
        },
        take() {
            const entries = [...pending.values()];
            pending.clear();
            return entries;
        },
        restore() {
            if (restored) {
                return;
            }
            restored = true;
            window.setTimeout = originalSetTimeout;
            window.clearTimeout = originalClearTimeout;
        },
    };
}

async function openCatalogControls() {
    const startingRequestId = app.state.searchRequestId;
    app.state.filters.limit = app.CONFIG.pageSize;
    app.ext.catalogControls.resetFilters();
    resetApi();
    document.getElementById("toast-region").replaceChildren();

    if (window.location.hash !== "#/") {
        window.location.hash = "#/";
    } else {
        window.dispatchEvent(new window.Event("hashchange"));
    }

    await waitFor(
        () =>
            app.currentRoute().kind === "catalog" &&
            app.state.searchRequestId > startingRequestId &&
            document.querySelector("#hero-search") &&
            document.querySelector("#filter-panel")
    );
    await waitFor(
        () =>
            document.querySelector("#result-count")?.textContent !==
            "Загрузка…"
    );

    return document.querySelector("#hero-search");
}

function openCatalogFilters() {
    const toggle = document.querySelector(".filter-trigger");

    if (toggle.getAttribute("aria-expanded") === "false") {
        toggle.click();
    }

    return document.querySelector("#filter-panel");
}

test("catalogControls registers exactly once and the real catalog page uses its public contract", async () => {
    const feature = app.ext.catalogControls;

    assert.ok(feature, "catalogControls feature is not registered in ext");
    assert.equal(feature.name, "catalogControls");
    assert.deepEqual(Object.keys(feature).sort(), [
        "createCatalogSearch",
        "createFilters",
        "name",
        "resetFilters",
    ]);
    assert.equal(typeof feature.createCatalogSearch, "function");
    assert.equal(typeof feature.createFilters, "function");
    assert.equal(typeof feature.resetFilters, "function");

    const factories = globalThis.TREVIEWER_FEATURES.filter((factory) =>
        /\bname:\s*["']catalogControls["']/.test(String(factory))
    );

    assert.equal(
        factories.length,
        1,
        "catalogControls must register exactly once"
    );

    const input = await openCatalogControls();

    assert.ok(input, "the catalog route did not build the search input");
    assert.ok(
        document.querySelector("#filter-panel"),
        "the catalog route did not build the filter panel"
    );
    assert.equal(input.closest("form").className, "search-panel");
});

test("the catalog search form keeps its Russian labels, max length, sanitization and spaces", async () => {
    const input = await openCatalogControls();
    const form = input.closest("form");
    const submit = form.querySelector("button[type='submit']");

    assert.equal(form.className, "search-panel");
    assert.equal(form.getAttribute("role"), "search");
    assert.equal(input.id, "hero-search");
    assert.equal(input.type, "search");
    assert.equal(input.placeholder, "Фильм или сериал");
    assert.equal(input.getAttribute("aria-label"), "Поиск фильма");
    assert.equal(input.getAttribute("autocomplete"), "off");
    assert.equal(input.maxLength, 120);
    assert.equal(input.getAttribute("maxlength"), "120");
    assert.ok(submit, "the search submit button is missing");
    assert.equal(submit.getAttribute("aria-label"), "Найти");
    assert.equal(submit.getAttribute("title"), "Найти");

    const timers = installWindowTimerSpy();

    try {
        app.state.filters.page = 3;
        input.value = "  Интер\u0007стеллар  ";
        input.dispatchEvent(new window.Event("input", { bubbles: true }));

        assert.equal(app.state.filters.query, "  Интерстеллар  ");
        assert.equal(input.value, "  Интерстеллар  ");
        assert.equal(app.state.filters.page, 1);

        input.value = "x".repeat(150);
        input.dispatchEvent(new window.Event("input", { bubbles: true }));

        assert.equal(app.state.filters.query, "x".repeat(120));
        assert.equal(input.value, "x".repeat(120));

        const pending = timers.pending();

        assert.equal(
            pending.length,
            1,
            "the latest input must have exactly one debounce timer"
        );
        assert.equal(pending[0].delay, app.CONFIG.searchDebounceMs);
    } finally {
        timers.restore();
        app.state.searchTimer = null;
    }
});

test("typing debounces the search with the latest query and cancels the previous timer", async () => {
    const input = await openCatalogControls();

    mockApi("GET /api/v1/movies/search", () =>
        json(200, {
            data: { docs: [], total: 0, page: 1, total_pages: 0 },
        })
    );

    const before = searchRequests().length;
    const timers = installWindowTimerSpy();

    try {
        input.value = "первый";
        input.dispatchEvent(new window.Event("input", { bubbles: true }));
        input.value = "второй";
        input.dispatchEvent(new window.Event("input", { bubbles: true }));

        const pending = timers.pending();

        assert.equal(
            pending.length,
            1,
            "the previous debounce timer must be cancelled"
        );
        assert.equal(pending[0].delay, app.CONFIG.searchDebounceMs);
        assert.equal(app.state.filters.query, "второй");
        assert.equal(app.state.filters.page, 1);
        assert.equal(
            searchRequests().length,
            before,
            "typing must wait for the debounce"
        );

        const [scheduled] = timers.take();

        timers.restore();
        scheduled.callback();
    } finally {
        timers.restore();
        app.state.searchTimer = null;
    }

    await waitFor(() => searchRequests().length > before);
    await flush(20);

    const requests = searchRequests().slice(before);

    assert.equal(requests.length, 1, "debounce must issue one search request");
    assert.equal(requests[0].url.searchParams.get("query"), "второй");
    assert.equal(requests[0].url.searchParams.get("page"), "1");
});

test("submitting search cancels the pending debounce, resets the page, requests once and focuses the catalog heading", async () => {
    const input = await openCatalogControls();

    mockApi("GET /api/v1/movies/search", () =>
        json(200, {
            data: { docs: [], total: 0, page: 1, total_pages: 0 },
        })
    );

    const before = searchRequests().length;
    const timers = installWindowTimerSpy();

    try {
        input.value = "  Интерстеллар  ";
        input.dispatchEvent(new window.Event("input", { bubbles: true }));

        assert.equal(timers.pending().length, 1);

        app.state.filters.page = 4;
        input.closest("form").dispatchEvent(
            new window.Event("submit", {
                bubbles: true,
                cancelable: true,
            })
        );

        assert.equal(
            timers
                .pending()
                .filter(
                    ({ delay }) => delay === app.CONFIG.searchDebounceMs
                ).length,
            0,
            "submit must clear the pending debounce"
        );
        assert.equal(app.state.filters.page, 1);
        assert.equal(
            document.activeElement,
            document.querySelector("#catalog-title")
        );

        await waitFor(() => searchRequests().length > before);
        await flush(20);

        const requests = searchRequests().slice(before);

        assert.equal(
            requests.length,
            1,
            "submit must not leave a duplicate trailing search"
        );
        assert.equal(
            requests[0].url.searchParams.get("query"),
            "  Интерстеллар  "
        );
        assert.equal(requests[0].url.searchParams.get("page"), "1");
    } finally {
        timers.restore();
        app.state.searchTimer = null;
    }
});

test("the filter panel keeps all groups, options, labels and numeric boundaries", async () => {
    await openCatalogControls();
    openCatalogFilters();

    const panel = document.querySelector("#filter-panel");
    const maxYear = new Date().getFullYear() + 2;

    assert.ok(panel);
    assert.ok(panel.classList.contains("filter-panel"));
    assert.equal(panel.getAttribute("aria-label"), "Фильтры каталога");
    assert.deepEqual(
        [...panel.querySelectorAll("fieldset > legend")].map(
            (legend) => legend.textContent
        ),
        [
            "Год выпуска",
            "Рейтинг Кинопоиска",
            "Тип",
            "Сортировка",
            "Жанры",
            "Страны",
        ]
    );

    const yearInputs = [
        ...catalogFilterGroup("Год выпуска").querySelectorAll("input"),
    ];

    assert.equal(yearInputs.length, 2);
    yearInputs.forEach((field, index) => {
        assert.equal(field.type, "number");
        assert.equal(field.getAttribute("min"), "1888");
        assert.equal(field.getAttribute("max"), String(maxYear));
        assert.equal(field.getAttribute("step"), "1");
        assert.equal(
            field.getAttribute("aria-label"),
            index === 0 ? "От" : "До"
        );
        assert.equal(field.placeholder, index === 0 ? "От" : "До");
    });

    const ratingInputs = [
        ...catalogFilterGroup("Рейтинг Кинопоиска").querySelectorAll("input"),
    ];

    assert.equal(ratingInputs.length, 2);
    ratingInputs.forEach((field, index) => {
        assert.equal(field.type, "number");
        assert.equal(field.getAttribute("min"), "0");
        assert.equal(field.getAttribute("max"), "10");
        assert.equal(field.getAttribute("step"), "0.1");
        assert.equal(
            field.getAttribute("aria-label"),
            index === 0 ? "От" : "До"
        );
    });

    const type = catalogFilterSelect("Тип");

    assert.equal(type.getAttribute("aria-label"), "Тип");
    assert.deepEqual(
        [...type.options].map((option) => option.value),
        ["", "movie", "tv-series", "cartoon", "animated-series", "anime"]
    );
    assert.deepEqual(
        [...type.options].map((option) => option.textContent),
        ["Любой тип", "Фильм", "Сериал", "Мультфильм", "Мультсериал", "Аниме"]
    );
    assert.equal(type.value, "");

    const sort = catalogFilterSelect("Сортировка");

    assert.equal(sort.getAttribute("aria-label"), "Сортировка");
    assert.deepEqual(
        [...sort.options].map((option) => option.value),
        [
            "rating_desc",
            "rating_asc",
            "year_desc",
            "year_asc",
            "votes_desc",
        ]
    );
    assert.deepEqual(
        [...sort.options].map((option) => option.textContent),
        [
            "Рейтинг: выше",
            "Рейтинг: ниже",
            "Сначала новинки",
            "Сначала старые",
            "Больше оценок",
        ]
    );
    assert.equal(sort.value, "rating_desc");

    const genre = catalogFilterSelect("Жанры");

    assert.equal(genre.getAttribute("aria-label"), "Выберите жанр");
    assert.deepEqual(
        [...genre.options].map((option) => option.value),
        ["", ...app.CONFIG.filterOptions.genres]
    );
    assert.deepEqual(
        [...genre.options].map((option) => option.textContent),
        ["Выберите жанр", ...app.CONFIG.filterOptions.genres]
    );

    const country = catalogFilterSelect("Страны");

    assert.equal(country.getAttribute("aria-label"), "Выберите страну");
    assert.deepEqual(
        [...country.options].map((option) => option.value),
        ["", ...app.CONFIG.filterOptions.countries]
    );
    assert.deepEqual(
        [...country.options].map((option) => option.textContent),
        ["Выберите страну", ...app.CONFIG.filterOptions.countries]
    );

    const [yearFrom, yearTo] = yearInputs;

    yearFrom.value = "1800";
    yearFrom.dispatchEvent(new window.Event("change"));
    assert.equal(app.state.filters.yearFrom, "");

    yearFrom.value = "2005";
    yearFrom.dispatchEvent(new window.Event("change"));
    assert.equal(app.state.filters.yearFrom, "2005");

    yearFrom.value = "2005.6";
    yearFrom.dispatchEvent(new window.Event("change"));
    assert.equal(app.state.filters.yearFrom, "2006");

    yearTo.value = String(maxYear + 1);
    yearTo.dispatchEvent(new window.Event("change"));
    assert.equal(app.state.filters.yearTo, "");

    yearTo.value = "2010";
    yearTo.dispatchEvent(new window.Event("change"));
    assert.equal(app.state.filters.yearTo, "2010");

    yearFrom.value = "1887";
    yearFrom.dispatchEvent(new window.Event("change"));
    assert.equal(app.state.filters.yearFrom, "");

    yearFrom.value = "1888";
    yearFrom.dispatchEvent(new window.Event("change"));
    assert.equal(app.state.filters.yearFrom, "1888");

    yearFrom.value = String(maxYear);
    yearFrom.dispatchEvent(new window.Event("change"));
    assert.equal(app.state.filters.yearFrom, String(maxYear));

    yearTo.value = "1888";
    yearTo.dispatchEvent(new window.Event("change"));
    assert.equal(app.state.filters.yearTo, "1888");

    yearTo.value = String(maxYear);
    yearTo.dispatchEvent(new window.Event("change"));
    assert.equal(app.state.filters.yearTo, String(maxYear));

    yearFrom.value = "";
    yearFrom.dispatchEvent(new window.Event("change"));
    yearTo.value = "";
    yearTo.dispatchEvent(new window.Event("change"));
    assert.equal(app.state.filters.yearFrom, "");
    assert.equal(app.state.filters.yearTo, "");

    const [ratingFrom, ratingTo] = ratingInputs;

    ratingFrom.value = "10.5";
    ratingFrom.dispatchEvent(new window.Event("change"));
    assert.equal(app.state.filters.ratingFrom, "");

    ratingFrom.value = "-1";
    ratingFrom.dispatchEvent(new window.Event("change"));
    assert.equal(app.state.filters.ratingFrom, "");

    ratingFrom.value = "5.04";
    ratingFrom.dispatchEvent(new window.Event("change"));
    assert.ok(Math.abs(Number(app.state.filters.ratingFrom) - 5) < 1e-9);

    ratingTo.value = "8";
    ratingTo.dispatchEvent(new window.Event("change"));
    assert.ok(Math.abs(Number(app.state.filters.ratingTo) - 8) < 1e-9);

    ratingFrom.value = "0";
    ratingFrom.dispatchEvent(new window.Event("change"));
    assert.equal(app.state.filters.ratingFrom, "0");

    ratingFrom.value = "10";
    ratingFrom.dispatchEvent(new window.Event("change"));
    assert.equal(app.state.filters.ratingFrom, "10");

    ratingFrom.value = "10.1";
    ratingFrom.dispatchEvent(new window.Event("change"));
    assert.equal(app.state.filters.ratingFrom, "");

    ratingTo.value = "0";
    ratingTo.dispatchEvent(new window.Event("change"));
    assert.equal(app.state.filters.ratingTo, "0");

    ratingTo.value = "10";
    ratingTo.dispatchEvent(new window.Event("change"));
    assert.equal(app.state.filters.ratingTo, "10");

    ratingTo.value = "10.1";
    ratingTo.dispatchEvent(new window.Event("change"));
    assert.equal(app.state.filters.ratingTo, "");

    ratingFrom.value = "";
    ratingFrom.dispatchEvent(new window.Event("change"));
    ratingTo.value = "";
    ratingTo.dispatchEvent(new window.Event("change"));
    assert.equal(app.state.filters.ratingFrom, "");
    assert.equal(app.state.filters.ratingTo, "");

    type.value = "tv-series";
    type.dispatchEvent(new window.Event("change"));
    assert.equal(app.state.filters.type, "tv-series");
    assert.equal(type.value, "tv-series");

    sort.value = "year_asc";
    sort.dispatchEvent(new window.Event("change"));
    assert.equal(app.state.filters.sort, "year_asc");
    assert.equal(sort.value, "year_asc");
});

test("filter chips add, reject duplicates, remove and enforce the 20-item cap with an error toast", async () => {
    await openCatalogControls();
    openCatalogFilters();

    const genreSelect = catalogFilterSelect("Жанры");
    const genres = app.CONFIG.filterOptions.genres;

    assert.equal(genreSelect.options.length, genres.length + 1);
    assert.deepEqual(
        [...genreSelect.options].slice(1).map((option) => option.value),
        genres
    );

    addCatalogFilterChip("Жанры", "драма");

    assert.deepEqual(app.state.filters.genre, ["драма"]);
    assert.equal(genreSelect.value, "");
    assert.equal(catalogFilterChips("Жанры").length, 1);

    const dramaChip = catalogFilterChips("Жанры")[0];
    const dramaRemove = dramaChip.querySelector("button");

    assert.ok(dramaChip.classList.contains("chip"));
    assert.equal(dramaChip.querySelector("span").textContent, "драма");
    assert.equal(dramaRemove.type, "button");
    assert.equal(dramaRemove.textContent, "×");
    assert.equal(dramaRemove.getAttribute("aria-label"), "Удалить «драма»");

    const removeDrama = document.querySelector(
        "#filter-panel button[aria-label='Удалить «драма»']"
    );

    assert.equal(removeDrama, dramaRemove);

    addCatalogFilterChip("Жанры", "драма");

    assert.deepEqual(app.state.filters.genre, ["драма"]);
    assert.equal(catalogFilterChips("Жанры").length, 1);

    addCatalogFilterChip("Жанры", "комедия");

    assert.deepEqual(app.state.filters.genre, ["драма", "комедия"]);
    assert.equal(catalogFilterChips("Жанры").length, 2);

    document
        .querySelector("#filter-panel button[aria-label='Удалить «драма»']")
        .click();

    assert.deepEqual(app.state.filters.genre, ["комедия"]);
    assert.equal(catalogFilterChips("Жанры").length, 1);
    assert.equal(
        document.querySelector(
            "#filter-panel button[aria-label='Удалить «драма»']"
        ),
        null
    );

    document
        .querySelector("#filter-panel button[aria-label='Удалить «комедия»']")
        .click();

    assert.deepEqual(app.state.filters.genre, []);
    assert.equal(catalogFilterChips("Жанры").length, 0);

    document.getElementById("toast-region").replaceChildren();

    const firstTwenty = genres.slice(0, 20);

    for (const value of firstTwenty) {
        addCatalogFilterChip("Жанры", value);
    }

    assert.deepEqual(app.state.filters.genre, firstTwenty);
    assert.equal(catalogFilterChips("Жанры").length, 20);
    assert.equal(
        catalogFilterChips("Жанры")[19].querySelector("span").textContent,
        firstTwenty[19]
    );
    assert.equal(document.querySelector("#toast-region .toast.error"), null);

    addCatalogFilterChip("Жанры", genres[20]);

    assert.deepEqual(app.state.filters.genre, firstTwenty);
    assert.equal(catalogFilterChips("Жанры").length, 20);

    const toast = document.querySelector("#toast-region .toast.error");

    assert.ok(toast, "the 20-item chip cap must show an error toast");
    assert.match(
        toast.textContent,
        /Можно указать до 20 значений в этом фильтре\./
    );

    addCatalogFilterChip("Страны", "Россия");

    assert.deepEqual(app.state.filters.country, ["Россия"]);
    assert.equal(catalogFilterChips("Страны").length, 1);
    assert.deepEqual(app.state.filters.genre, firstTwenty);
    assert.ok(
        document.querySelector(
            "#filter-panel button[aria-label='Удалить «Россия»']"
        )
    );
});

test("applying filters validates the range, resets the page and delegates the current values to search", async () => {
    await openCatalogControls();
    openCatalogFilters();

    mockApi("GET /api/v1/movies/search", () =>
        json(200, {
            data: { docs: [], total: 0, page: 1, total_pages: 0 },
        })
    );

    const [yearFrom, yearTo] = catalogFilterGroup(
        "Год выпуска"
    ).querySelectorAll("input");
    const [ratingFrom, ratingTo] = catalogFilterGroup(
        "Рейтинг Кинопоиска"
    ).querySelectorAll("input");
    const type = catalogFilterSelect("Тип");
    const sort = catalogFilterSelect("Сортировка");

    yearFrom.value = "2010";
    yearFrom.dispatchEvent(new window.Event("change"));
    yearTo.value = "2000";
    yearTo.dispatchEvent(new window.Event("change"));
    ratingFrom.value = "6";
    ratingFrom.dispatchEvent(new window.Event("change"));
    ratingTo.value = "9";
    ratingTo.dispatchEvent(new window.Event("change"));
    type.value = "movie";
    type.dispatchEvent(new window.Event("change"));
    sort.value = "year_desc";
    sort.dispatchEvent(new window.Event("change"));
    addCatalogFilterChip("Жанры", "драма");
    addCatalogFilterChip("Страны", "Россия");

    document.getElementById("toast-region").replaceChildren();

    const before = searchRequests().length;
    const apply = [
        ...document.querySelectorAll("#filter-panel .filter-actions button"),
    ].find((control) => control.textContent === "Применить");

    assert.ok(apply, "the filter apply button is missing");

    app.state.filters.page = 4;
    apply.click();

    await waitFor(() =>
        document.querySelector("#toast-region .toast.error")
    );
    await flush(10);

    assert.match(
        document.querySelector("#toast-region .toast.error").textContent,
        /Проверьте диапазон годов\./
    );
    assert.equal(
        searchRequests().length,
        before,
        "invalid filters must not start a search request"
    );

    yearFrom.value = "2000";
    yearFrom.dispatchEvent(new window.Event("change"));
    yearTo.value = "2010";
    yearTo.dispatchEvent(new window.Event("change"));

    app.state.filters.page = 4;
    apply.click();

    await waitFor(() => searchRequests().length > before);

    const url = searchRequests().at(-1).url;

    assert.equal(app.state.filters.page, 1);
    assert.equal(url.searchParams.get("page"), "1");
    assert.equal(url.searchParams.get("limit"), "50");
    assert.equal(url.searchParams.has("query"), false);
    assert.equal(url.searchParams.get("year_from"), "2000");
    assert.equal(url.searchParams.get("year_to"), "2010");
    assert.equal(url.searchParams.get("rating_from"), "6");
    assert.equal(url.searchParams.get("rating_to"), "9");
    assert.equal(url.searchParams.get("type"), "movie");
    assert.equal(url.searchParams.get("sort"), "year_desc");
    assert.deepEqual(url.searchParams.getAll("genre"), ["драма"]);
    assert.deepEqual(url.searchParams.getAll("country"), ["Россия"]);
});

test("applying filters rejects an inverted rating range without a search request", async () => {
    await openCatalogControls();
    openCatalogFilters();

    mockApi("GET /api/v1/movies/search", () =>
        json(200, {
            data: { docs: [], total: 0, page: 1, total_pages: 0 },
        })
    );

    const [ratingFrom, ratingTo] = catalogFilterGroup(
        "Рейтинг Кинопоиска"
    ).querySelectorAll("input");

    ratingFrom.value = "9";
    ratingFrom.dispatchEvent(new window.Event("change"));
    ratingTo.value = "2";
    ratingTo.dispatchEvent(new window.Event("change"));

    document.getElementById("toast-region").replaceChildren();

    const before = searchRequests().length;
    const apply = [
        ...document.querySelectorAll("#filter-panel .filter-actions button"),
    ].find((control) => control.textContent === "Применить");

    assert.ok(apply, "the filter apply button is missing");

    apply.click();

    await waitFor(() =>
        document.querySelector("#toast-region .toast.error")
    );
    await flush(10);

    assert.match(
        document.querySelector("#toast-region .toast.error").textContent,
        /Проверьте диапазон рейтинга от 0 до 10\./
    );
    assert.equal(
        searchRequests().length,
        before,
        "invalid rating filters must not start a search request"
    );
    assert.equal(app.state.filters.ratingFrom, "9");
    assert.equal(app.state.filters.ratingTo, "2");
});

test("resetting filters keeps the page size, restores every other default and refreshes the catalog", async () => {
    await openCatalogControls();
    openCatalogFilters();

    app.state.filters.limit = 100;
    app.state.filters.page = 3;
    app.state.filters.query = "старый запрос";
    app.state.filters.yearFrom = "2000";
    app.state.filters.yearTo = "2010";
    app.state.filters.ratingFrom = "6";
    app.state.filters.ratingTo = "9";
    app.state.filters.type = "movie";
    app.state.filters.sort = "year_asc";
    app.state.filters.genre = ["драма"];
    app.state.filters.country = ["Россия"];

    mockApi("GET /api/v1/movies/search", () =>
        json(200, {
            data: { docs: [], total: 0, page: 1, total_pages: 0 },
        })
    );

    const before = searchRequests().length;
    const reset = [
        ...document.querySelectorAll("#filter-panel .filter-actions button"),
    ].find((control) => control.textContent === "Сбросить");

    assert.ok(reset, "the filter reset button is missing");

    reset.click();

    await waitFor(() => searchRequests().length > before);

    assert.deepEqual(app.state.filters, {
        query: "",
        page: 1,
        limit: 100,
        yearFrom: "",
        yearTo: "",
        ratingFrom: "",
        ratingTo: "",
        type: "",
        sort: "rating_desc",
        genre: [],
        country: [],
    });
    assert.ok(
        document
            .querySelector(".filter-disclosure")
            .classList.contains("open")
    );
    assert.equal(document.querySelector("#filter-panel").inert, false);
    assert.equal(document.querySelector(".page-size select").value, "100");
    assert.equal(document.querySelector("#hero-search").value, "");
    assert.deepEqual(
        [...catalogFilterGroup("Год выпуска").querySelectorAll("input")].map(
            (field) => field.value
        ),
        ["", ""]
    );
    assert.deepEqual(
        [
            ...catalogFilterGroup("Рейтинг Кинопоиска").querySelectorAll(
                "input"
            ),
        ].map((field) => field.value),
        ["", ""]
    );
    assert.equal(catalogFilterSelect("Тип").value, "");
    assert.equal(catalogFilterSelect("Сортировка").value, "rating_desc");
    assert.equal(catalogFilterChips("Жанры").length, 0);
    assert.equal(catalogFilterChips("Страны").length, 0);

    const url = searchRequests().at(-1).url;

    assert.equal(url.searchParams.get("page"), "1");
    assert.equal(url.searchParams.get("limit"), "50");
    assert.equal(url.searchParams.has("query"), false);
    assert.equal(url.searchParams.has("year_from"), false);
    assert.equal(url.searchParams.has("type"), false);
    assert.equal(url.searchParams.get("sort"), "rating_desc");
});

/* ---------- Композиция страницы каталога ---------- */

test("catalogPage registers exactly once and the catalog route delegates through the app adapter with injected form adapters", async () => {
    const feature = app.ext.catalogPage;

    assert.ok(feature, "catalogPage feature is not registered in ext");
    assert.equal(feature.name, "catalogPage");
    assert.deepEqual(Object.keys(feature).sort(), ["name", "render"]);
    assert.equal(typeof feature.render, "function");

    const factories = globalThis.TREVIEWER_FEATURES.filter((factory) =>
        /\bname:\s*["']catalogPage["']/.test(String(factory))
    );

    assert.equal(
        factories.length,
        1,
        "catalogPage must register exactly once"
    );

    const originalRender = feature.render;
    const controls = app.ext.catalogControls;
    const originalSearch = controls.createCatalogSearch;
    const originalFilters = controls.createFilters;
    const observed = [];

    feature.render = function (...args) {
        observed.push({ type: "render", args });
        return originalRender.apply(this, args);
    };
    controls.createCatalogSearch = function (...args) {
        observed.push({ type: "search" });
        return originalSearch.apply(this, args);
    };
    controls.createFilters = function (...args) {
        observed.push({ type: "filters" });
        return originalFilters.apply(this, args);
    };

    try {
        const input = await openCatalogControls();

        assert.ok(input, "the catalog route did not build the search input");
        assert.ok(
            document.querySelector("#filter-panel"),
            "the catalog route did not build the filter panel"
        );

        const renders = observed.filter(({ type }) => type === "render");

        assert.equal(renders.length, 1, "the catalog route must render once");
        assert.deepEqual(renders[0].args, [false, false]);
        assert.equal(
            observed.filter(({ type }) => type === "search").length,
            1,
            "the page must use the injected search-form adapter"
        );
        assert.equal(
            observed.filter(({ type }) => type === "filters").length,
            1,
            "the page must use the injected filter-form adapter"
        );
        assert.equal(observed[0].type, "render");
    } finally {
        feature.render = originalRender;
        controls.createCatalogSearch = originalSearch;
        controls.createFilters = originalFilters;
    }
});

test("the catalog page composes Russian markup before health/search, awaits search and supports skipHealth", async () => {
    await openCatalogControls();

    const originalFetch = globalThis.fetch;
    const originalWindowFetch = window.fetch;
    const observations = [];
    let releaseSearch;
    const searchResponse = new Promise((resolve) => {
        releaseSearch = resolve;
    });

    resetApi();
    mockApi("GET /health", () => json(200, { data: { status: "ok" } }));
    mockApi("GET /api/v1/movies/search", () => searchResponse);

    const wrappedFetch = (input, init) => {
        const url = new URL(String(input));

        observations.push({
            path: url.pathname,
            hasMain: Boolean(document.querySelector("#main-content > div")),
            hasGrid: Boolean(document.querySelector("#movie-grid")),
            skeletons: document.querySelectorAll("#movie-grid .skeleton").length,
        });

        return originalFetch(input, init);
    };

    globalThis.fetch = wrappedFetch;
    window.fetch = wrappedFetch;

    try {
        const renderPromise = app.ext.catalogPage.render(false);
        let renderSettled = false;

        renderPromise.then(
            () => {
                renderSettled = true;
            },
            () => {
                renderSettled = true;
            }
        );

        assert.deepEqual(
            observations.map(({ path }) => path),
            ["/health", "/api/v1/movies/search"],
            "health must start before the awaited catalog search"
        );

        await flush(0);
        assert.equal(
            renderSettled,
            false,
            "render must await the catalog search instead of resolving before it"
        );

        for (const observation of observations) {
            assert.equal(
                observation.hasMain,
                true,
                "the catalog page must be mounted before API work starts"
            );
            assert.equal(
                observation.hasGrid,
                true,
                "the movie grid must exist before API work starts"
            );
            assert.equal(
                observation.skeletons,
                10,
                "the initial grid must contain ten loading skeletons"
            );
        }

        const page = document.querySelector("#main-content").firstElementChild;
        const [search, disclosure, heading, results] = [...page.children];

        assert.equal(search.className, "search-panel");
        assert.equal(search.getAttribute("role"), "search");
        assert.equal(
            search.querySelector("#hero-search").placeholder,
            "Фильм или сериал"
        );

        assert.ok(disclosure.classList.contains("filter-disclosure"));
        assert.equal(disclosure.classList.contains("open"), false);

        const filters = disclosure.querySelector("#filter-panel");

        assert.ok(filters, "the filter disclosure did not contain the panel");
        assert.equal(filters.inert, true);

        const trigger = search.querySelector(".filter-trigger");

        assert.equal(trigger.getAttribute("aria-expanded"), "false");
        assert.equal(trigger.getAttribute("aria-controls"), filters.id);

        assert.equal(heading.className, "catalog-heading");
        assert.equal(
            heading.querySelector("#catalog-title").textContent,
            "Каталог"
        );
        assert.equal(
            heading.querySelector("#catalog-title").getAttribute("tabindex"),
            "-1"
        );

        assert.equal(results.tagName, "SECTION");
        assert.equal(results.getAttribute("aria-labelledby"), "catalog-title");

        const [resultsHead, grid, pagination] = [...results.children];

        assert.equal(
            resultsHead.className,
            "results-head catalog-results-head"
        );

        const count = resultsHead.querySelector("#result-count");

        assert.equal(count.textContent, "Загрузка…");
        assert.equal(count.getAttribute("role"), "status");
        assert.ok(resultsHead.querySelector(".catalog-controls .page-size"));
        assert.ok(resultsHead.querySelector(".catalog-controls .view-toggle"));
        assert.equal(grid.id, "movie-grid");
        assert.ok(grid.classList.contains("movie-grid"));
        assert.ok(grid.classList.contains("catalog-movies"));
        assert.ok(grid.classList.contains(`view-${app.state.catalogView}`));
        assert.equal(grid.querySelectorAll(".skeleton").length, 10);
        assert.equal(pagination.id, "pagination");
        assert.equal(pagination.className, "pagination");

        releaseSearch(
            json(200, {
                data: {
                    docs: [film(9001)],
                    total: 1,
                    page: 1,
                    total_pages: 1,
                },
            })
        );
        await renderPromise;

        assert.equal(
            renderSettled,
            true,
            "render must resolve after the catalog search completes"
        );
        await waitFor(() =>
            document.querySelector("#movie-grid .movie-card[href='#/movie/9001']")
        );

        assert.equal(
            document.querySelector("#result-count").textContent,
            "1 фильм"
        );

        observations.length = 0;

        let releaseSkip;
        const skipResponse = new Promise((resolve) => {
            releaseSkip = resolve;
        });

        mockApi("GET /api/v1/movies/search", () => skipResponse);

        const skipPromise = app.ext.catalogPage.render({ skipHealth: true });
        let skipSettled = false;

        skipPromise.then(
            () => {
                skipSettled = true;
            },
            () => {
                skipSettled = true;
            }
        );

        assert.deepEqual(
            observations.map(({ path }) => path),
            ["/api/v1/movies/search"],
            "skipHealth must not call /health"
        );
        assert.equal(observations[0].hasGrid, true);

        await flush(0);
        assert.equal(
            skipSettled,
            false,
            "skipHealth render must still await the catalog search"
        );

        releaseSkip(
            json(200, {
                data: {
                    docs: [film(9002)],
                    total: 1,
                    page: 1,
                    total_pages: 1,
                },
            })
        );
        await skipPromise;

        assert.equal(
            skipSettled,
            true,
            "skipHealth render must resolve after the catalog search completes"
        );
        await waitFor(() =>
            document.querySelector("#movie-grid .movie-card[href='#/movie/9002']")
        );
    } finally {
        globalThis.fetch = originalFetch;
        window.fetch = originalWindowFetch;
    }
});

test("page-size controls keep select, steppers, status and search delegation synchronized", async () => {
    await openCatalogControls();

    mockApi("GET /api/v1/movies/search", () =>
        json(200, {
            data: { docs: [], total: 0, page: 1, total_pages: 0 },
        })
    );

    const select = document.querySelector(".page-size select");
    const stepper = document.querySelector(".page-size-stepper");
    const previous = stepper.querySelector(
        "[aria-label='Меньше фильмов на странице']"
    );
    const next = stepper.querySelector(
        "[aria-label='Больше фильмов на странице']"
    );
    const status = stepper.querySelector("[role='status']");

    assert.ok(select);
    assert.ok(stepper);
    assert.ok(previous);
    assert.ok(next);
    assert.ok(status);

    assert.deepEqual(
        [...select.options].map((option) => option.value),
        ["25", "50", "100"]
    );
    assert.deepEqual(
        [...select.options].map((option) => option.textContent),
        ["25", "50", "100"]
    );
    assert.equal(select.getAttribute("aria-label"), "Фильмов на странице");
    assert.equal(stepper.getAttribute("role"), "group");
    assert.equal(stepper.getAttribute("aria-label"), "Фильмов на странице");
    assert.equal(
        previous.getAttribute("aria-label"),
        "Меньше фильмов на странице"
    );
    assert.equal(
        next.getAttribute("aria-label"),
        "Больше фильмов на странице"
    );
    assert.equal(select.value, "25");
    assert.equal(stepper.dataset.size, "25");
    assert.equal(status.textContent, "25 фильмов на странице");
    assert.equal(previous.disabled, true);
    assert.equal(next.disabled, false);

    let before = searchRequests().length;

    select.value = "100";
    select.dispatchEvent(new window.Event("change"));
    await waitFor(() => searchRequests().length > before);

    assert.equal(app.state.filters.limit, 100);
    assert.equal(app.state.filters.page, 1);
    assert.equal(select.value, "100");
    assert.equal(stepper.dataset.size, "100");
    assert.equal(status.textContent, "100 фильмов на странице");
    assert.equal(previous.disabled, false);
    assert.equal(next.disabled, true);
    assert.equal(
        searchRequests().at(-1).url.searchParams.get("page"),
        "1"
    );
    assert.equal(
        searchRequests().at(-1).url.searchParams.get("limit"),
        "50"
    );

    before = searchRequests().length;
    previous.click();
    await waitFor(() => searchRequests().length > before);

    assert.equal(app.state.filters.limit, 50);
    assert.equal(app.state.filters.page, 1);
    assert.equal(select.value, "50");
    assert.equal(stepper.dataset.size, "50");
    assert.equal(status.textContent, "50 фильмов на странице");
    assert.equal(previous.disabled, false);
    assert.equal(next.disabled, false);

    before = searchRequests().length;
    next.click();
    await waitFor(() => searchRequests().length > before);

    assert.equal(app.state.filters.limit, 100);
    assert.equal(app.state.filters.page, 1);
    assert.equal(select.value, "100");
    assert.equal(stepper.dataset.size, "100");
    assert.equal(status.textContent, "100 фильмов на странице");
    assert.equal(previous.disabled, false);
    assert.equal(next.disabled, true);

    before = searchRequests().length;
    select.value = "25";
    select.dispatchEvent(new window.Event("change"));
    await waitFor(() => searchRequests().length > before);

    assert.equal(app.state.filters.limit, 25);
    assert.equal(app.state.filters.page, 1);
    assert.equal(select.value, "25");
    assert.equal(stepper.dataset.size, "25");
    assert.equal(status.textContent, "25 фильмов на странице");
    assert.equal(previous.disabled, true);
    assert.equal(next.disabled, false);

    const requestsAtMinimum = searchRequests().length;

    previous.click();
    await flush(10);

    assert.equal(searchRequests().length, requestsAtMinimum);
    assert.equal(app.state.filters.limit, 25);
    assert.equal(app.state.filters.page, 1);
});

test("the catalog view toggle keeps class, state, preview placement, storage and aria-pressed synchronized", async () => {
    app.state.catalogView = "grid";
    window.localStorage.setItem("treviewer.catalogView", "grid");

    await openCatalogControls();

    mockApi("GET /api/v1/movies/8801", () =>
        json(200, { data: film(8801) })
    );

    const grid = document.querySelector("#movie-grid");
    const group = document.querySelector(".view-toggle");
    const listButton = group.querySelector("[aria-label='Список']");
    const gridButton = group.querySelector("[aria-label='Сетка']");

    assert.ok(grid);
    assert.ok(group);
    assert.ok(listButton);
    assert.ok(gridButton);
    assert.equal(group.getAttribute("role"), "group");
    assert.equal(group.getAttribute("aria-label"), "Вид каталога");
    assert.equal(gridButton.getAttribute("aria-controls"), "movie-grid");
    assert.equal(listButton.getAttribute("aria-controls"), "movie-grid");
    assert.ok(grid.classList.contains("view-grid"));
    assert.equal(gridButton.getAttribute("aria-pressed"), "true");
    assert.equal(listButton.getAttribute("aria-pressed"), "false");
    assert.equal(
        window.localStorage.getItem("treviewer.catalogView"),
        "grid"
    );

    renderResults([film(8801)]);

    const card = await waitFor(() =>
        document.querySelector("#movie-grid .movie-card[href='#/movie/8801']")
    );

    card.click();

    const preview = await waitFor(() => document.querySelector("#film-preview"));
    const requestsBeforeSwitch = calls.length;

    listButton.click();

    assert.ok(grid.classList.contains("view-list"));
    assert.equal(grid.classList.contains("view-grid"), false);
    assert.equal(app.state.catalogView, "list");
    assert.equal(listButton.getAttribute("aria-pressed"), "true");
    assert.equal(gridButton.getAttribute("aria-pressed"), "false");
    assert.equal(
        window.localStorage.getItem("treviewer.catalogView"),
        "list"
    );
    assert.equal(preview.parentElement, grid);
    assert.equal(calls.length, requestsBeforeSwitch);

    gridButton.click();

    assert.ok(grid.classList.contains("view-grid"));
    assert.equal(grid.classList.contains("view-list"), false);
    assert.equal(app.state.catalogView, "grid");
    assert.equal(gridButton.getAttribute("aria-pressed"), "true");
    assert.equal(listButton.getAttribute("aria-pressed"), "false");
    assert.equal(
        window.localStorage.getItem("treviewer.catalogView"),
        "grid"
    );
    assert.equal(preview.parentElement, grid);
    assert.equal(calls.length, requestsBeforeSwitch);

    window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));
});

test("the catalog page clears preview, cache, debounce and the previous request in the base order", async () => {
    await openCatalogControls();

    mockApi("GET /api/v1/movies/9901", () =>
        json(200, { data: film(9901) })
    );

    renderResults([film(9901)]);

    const card = await waitFor(() =>
        document.querySelector("#movie-grid .movie-card[href='#/movie/9901']")
    );

    card.click();
    await waitFor(() => document.querySelector("#film-preview"));

    assert.ok(
        document.querySelector("#film-preview"),
        "the test needs an open preview to observe cleanup order"
    );

    const events = [];
    const originalClearTimeout = window.clearTimeout;
    const originalDescriptor = Object.getOwnPropertyDescriptor(
        app.state,
        "catalogCache"
    );
    const sentinelTimer = 424242;
    let storedCache = app.state.catalogCache;

    app.state.searchTimer = sentinelTimer;
    app.state.searchAbort = {
        abort() {
            events.push({
                step: "request",
                preview: Boolean(document.querySelector("#film-preview")),
                cache: app.state.catalogCache,
                timer: app.state.searchTimer,
            });
        },
    };

    Object.defineProperty(app.state, "catalogCache", {
        configurable: true,
        enumerable: originalDescriptor?.enumerable ?? true,
        get() {
            return storedCache;
        },
        set(value) {
            events.push({
                step: "cache",
                preview: Boolean(document.querySelector("#film-preview")),
                timer: app.state.searchTimer,
            });
            storedCache = value;
        },
    });

    window.clearTimeout = function (id, ...args) {
        if (id === sentinelTimer) {
            events.push({
                step: "debounce",
                preview: Boolean(document.querySelector("#film-preview")),
                cache: app.state.catalogCache,
            });
        }

        return originalClearTimeout.call(this, id, ...args);
    };

    mockApi("GET /health", () => json(200, { data: { status: "ok" } }));
    mockApi("GET /api/v1/movies/search", () =>
        json(200, {
            data: { docs: [], total: 0, page: 1, total_pages: 0 },
        })
    );

    try {
        const renderPromise = app.ext.catalogPage.render(false);

        assert.deepEqual(
            events.slice(0, 3).map(({ step }) => step),
            ["cache", "debounce", "request"],
            "cleanup must follow the base preview/cache/debounce/request order"
        );
        assert.equal(
            events[0].preview,
            false,
            "the preview must close before the cache is cleared"
        );
        assert.equal(
            events[1].preview,
            false,
            "debounce cleanup must follow preview cleanup"
        );
        assert.equal(
            events[1].cache,
            null,
            "the cache must be cleared before the debounce timer"
        );
        assert.equal(events[2].preview, false);
        assert.equal(events[2].cache, null);
        assert.equal(
            events[2].timer,
            null,
            "the debounce timer must be cleared before aborting the request"
        );
        assert.equal(document.querySelector("#film-preview"), null);

        await renderPromise;

        assert.equal(document.querySelector("#film-preview"), null);
    } finally {
        window.clearTimeout = originalClearTimeout;

        if (originalDescriptor) {
            Object.defineProperty(app.state, "catalogCache", {
                ...originalDescriptor,
                value: storedCache,
            });
        } else {
            delete app.state.catalogCache;
        }
    }
});

test("page-size changes reset the page, delegate search and add no new persistence", async () => {
    await openCatalogControls();

    mockApi("GET /api/v1/movies/search", () =>
        json(200, {
            data: { docs: [], total: 0, page: 1, total_pages: 0 },
        })
    );

    const select = document.querySelector(".page-size select");
    const stepper = document.querySelector(".page-size-stepper");
    const previous = stepper.querySelector(
        "[aria-label='Меньше фильмов на странице']"
    );
    const next = stepper.querySelector(
        "[aria-label='Больше фильмов на странице']"
    );
    const status = stepper.querySelector("[role='status']");
    const storageKeys = () =>
        Array.from(
            { length: window.localStorage.length },
            (_, index) => window.localStorage.key(index)
        ).sort();
    const originalLimit = app.state.filters.limit;
    const originalPage = app.state.filters.page;
    const storageBefore = storageKeys();

    async function changeAndWait(action) {
        app.state.filters.page = 4;
        const before = searchRequests().length;

        action();
        await waitFor(() => searchRequests().length > before);

        assert.equal(
            app.state.filters.page,
            1,
            "an actual size change must reset the page"
        );
        assert.equal(
            searchRequests().at(-1).url.searchParams.get("page"),
            "1",
            "the delegated search must request the first page"
        );
        assert.equal(
            searchRequests().at(-1).url.searchParams.get("limit"),
            "50",
            "the API batch stays capped at 50 films"
        );
    }

    try {
        assert.equal(select.getAttribute("aria-label"), "Фильмов на странице");
        assert.equal(stepper.getAttribute("role"), "group");
        assert.equal(stepper.getAttribute("aria-label"), "Фильмов на странице");
        assert.equal(
            previous.getAttribute("aria-label"),
            "Меньше фильмов на странице"
        );
        assert.equal(
            next.getAttribute("aria-label"),
            "Больше фильмов на странице"
        );
        assert.deepEqual(
            [...select.options].map((option) => option.value),
            ["25", "50", "100"]
        );
        assert.deepEqual(
            [...select.options].map((option) => option.textContent),
            ["25", "50", "100"]
        );
        assert.equal(select.value, "25");
        assert.equal(stepper.dataset.size, "25");
        assert.equal(status.textContent, "25 фильмов на странице");
        assert.equal(previous.disabled, true);
        assert.equal(next.disabled, false);

        await changeAndWait(() => {
            select.value = "100";
            select.dispatchEvent(new window.Event("change"));
        });

        assert.equal(app.state.filters.limit, 100);
        assert.equal(select.value, "100");
        assert.equal(stepper.dataset.size, "100");
        assert.equal(status.textContent, "100 фильмов на странице");
        assert.equal(previous.disabled, false);
        assert.equal(next.disabled, true);

        const requestsAtMaximum = searchRequests().length;

        next.click();
        await flush(10);

        assert.equal(searchRequests().length, requestsAtMaximum);
        assert.equal(app.state.filters.limit, 100);

        await changeAndWait(() => previous.click());

        assert.equal(app.state.filters.limit, 50);
        assert.equal(select.value, "50");
        assert.equal(stepper.dataset.size, "50");
        assert.equal(status.textContent, "50 фильмов на странице");
        assert.equal(previous.disabled, false);
        assert.equal(next.disabled, false);

        await changeAndWait(() => next.click());

        assert.equal(app.state.filters.limit, 100);
        assert.equal(select.value, "100");
        assert.equal(stepper.dataset.size, "100");
        assert.equal(status.textContent, "100 фильмов на странице");
        assert.equal(previous.disabled, false);
        assert.equal(next.disabled, true);

        await changeAndWait(() => {
            select.value = "25";
            select.dispatchEvent(new window.Event("change"));
        });

        assert.equal(app.state.filters.limit, 25);
        assert.equal(select.value, "25");
        assert.equal(stepper.dataset.size, "25");
        assert.equal(status.textContent, "25 фильмов на странице");
        assert.equal(previous.disabled, true);
        assert.equal(next.disabled, false);

        assert.deepEqual(
            storageKeys(),
            storageBefore,
            "size controls must not add persistence"
        );
    } finally {
        app.state.filters.limit = originalLimit;
        app.state.filters.page = originalPage;
    }
});

test("both view transitions reposition the open preview and synchronize class, state, storage and aria", async () => {
    const originalView = app.state.catalogView;
    const originalStored = window.localStorage.getItem(
        "treviewer.catalogView"
    );

    app.state.catalogView = "grid";
    window.localStorage.setItem("treviewer.catalogView", "grid");

    try {
        await openCatalogControls();

        mockApi("GET /api/v1/movies/8811", () =>
            json(200, { data: film(8811) })
        );

        renderResults([film(8811), film(8812), film(8813)]);

        const grid = document.querySelector("#movie-grid");
        const group = document.querySelector(".view-toggle");
        const listButton = group.querySelector("[aria-label='Список']");
        const gridButton = group.querySelector("[aria-label='Сетка']");

        grid.style.gridTemplateColumns = "1fr";

        const card = await waitFor(() =>
            document.querySelector(
                "#movie-grid .movie-card[href='#/movie/8811']"
            )
        );
        const secondCard = document.querySelector(
            "#movie-grid .movie-card[href='#/movie/8812']"
        );

        card.click();

        const preview = await waitFor(() =>
            document.querySelector("#film-preview")
        );

        assert.equal(preview.previousElementSibling, card);
        assert.equal(preview.nextElementSibling, secondCard);

        grid.append(preview);
        assert.equal(preview.nextElementSibling, null);

        listButton.click();

        assert.ok(grid.classList.contains("view-list"));
        assert.equal(grid.classList.contains("view-grid"), false);
        assert.equal(app.state.catalogView, "list");
        assert.equal(listButton.getAttribute("aria-pressed"), "true");
        assert.equal(gridButton.getAttribute("aria-pressed"), "false");
        assert.equal(
            window.localStorage.getItem("treviewer.catalogView"),
            "list"
        );
        assert.equal(preview.previousElementSibling, card);
        assert.equal(preview.nextElementSibling, secondCard);

        grid.append(preview);
        assert.equal(preview.nextElementSibling, null);

        gridButton.click();

        assert.ok(grid.classList.contains("view-grid"));
        assert.equal(grid.classList.contains("view-list"), false);
        assert.equal(app.state.catalogView, "grid");
        assert.equal(gridButton.getAttribute("aria-pressed"), "true");
        assert.equal(listButton.getAttribute("aria-pressed"), "false");
        assert.equal(
            window.localStorage.getItem("treviewer.catalogView"),
            "grid"
        );
        assert.equal(preview.previousElementSibling, card);
        assert.equal(preview.nextElementSibling, secondCard);
    } finally {
        if (document.querySelector("#film-preview")) {
            window.dispatchEvent(
                new window.KeyboardEvent("keydown", { key: "Escape" })
            );
        }

        app.state.catalogView = originalView;

        if (originalStored === null) {
            window.localStorage.removeItem("treviewer.catalogView");
        } else {
            window.localStorage.setItem(
                "treviewer.catalogView",
                originalStored
            );
        }
    }
});

test("page-size select and stepper mirror every size, reset the page and add no persistence", async () => {
    await openCatalogControls();

    mockApi("GET /api/v1/movies/search", () =>
        json(200, {
            data: { docs: [], total: 0, page: 1, total_pages: 0 },
        })
    );

    const select = document.querySelector(".page-size select");
    const stepper = document.querySelector(".page-size-stepper");
    const previous = stepper.querySelector(
        "[aria-label='Меньше фильмов на странице']"
    );
    const next = stepper.querySelector(
        "[aria-label='Больше фильмов на странице']"
    );
    const status = stepper.querySelector("[role='status']");
    const storageSnapshot = () =>
        Object.fromEntries(
            Array.from({ length: window.localStorage.length }, (_, index) => {
                const key = window.localStorage.key(index);

                return [key, window.localStorage.getItem(key)];
            })
        );
    const originalLimit = app.state.filters.limit;
    const originalPage = app.state.filters.page;
    const storageBefore = storageSnapshot();

    function expectSize(size) {
        assert.equal(app.state.filters.limit, size);
        assert.equal(app.state.filters.page, 1);
        assert.equal(select.value, String(size));
        assert.equal(stepper.dataset.size, String(size));
        assert.equal(status.textContent, `${size} фильмов на странице`);
        assert.equal(previous.disabled, size === 25);
        assert.equal(next.disabled, size === 100);
        assert.equal(
            searchRequests().at(-1).url.searchParams.get("page"),
            "1"
        );
        assert.equal(
            searchRequests().at(-1).url.searchParams.get("limit"),
            "50"
        );
    }

    async function changeAndExpect(size, action) {
        app.state.filters.page = 6;

        const before = searchRequests().length;

        action();
        await waitFor(() => searchRequests().length > before);
        expectSize(size);
    }

    try {
        assert.equal(select.value, "25");
        assert.equal(previous.disabled, true);
        assert.equal(next.disabled, false);

        await changeAndExpect(50, () => {
            select.value = "50";
            select.dispatchEvent(new window.Event("change"));
        });

        await changeAndExpect(100, () => next.click());
        await changeAndExpect(50, () => previous.click());
        await changeAndExpect(25, () => previous.click());

        assert.equal(previous.disabled, true);
        assert.equal(next.disabled, false);
        assert.deepEqual(
            storageSnapshot(),
            storageBefore,
            "page-size controls must not persist their selection"
        );
    } finally {
        app.state.filters.limit = originalLimit;
        app.state.filters.page = originalPage;
    }
});

/* ---------- Поиск каталога (catalog-search.js) ---------- */

async function openCatalogSearch() {
    const input = await openCatalogControls();

    app.state.catalogCache = null;
    app.state.searchAbort?.abort();
    app.state.searchAbort = null;
    window.clearTimeout(app.state.searchTimer);
    app.state.searchTimer = null;
    document.getElementById("toast-region").replaceChildren();

    return input;
}

function catalogStorageSnapshot(storage) {
    const snapshot = {};

    for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);

        snapshot[key] = storage.getItem(key);
    }

    return snapshot;
}

test("catalogSearch registers exactly once and app adapters delegate to its public contract", () => {
    const feature = app.ext.catalogSearch;

    assert.ok(feature, "catalogSearch feature is not registered in ext");
    assert.equal(feature.name, "catalogSearch");
    assert.deepEqual(Object.keys(feature).sort(), [
        "name",
        "renderSearchResults",
        "searchMovies",
        "validateSearchFilters",
    ]);
    assert.equal(typeof feature.searchMovies, "function");
    assert.equal(typeof feature.validateSearchFilters, "function");
    assert.equal(typeof feature.renderSearchResults, "function");

    const factories = globalThis.TREVIEWER_FEATURES.filter((factory) =>
        /\bname:\s*["']catalogSearch["']/.test(String(factory))
    );

    assert.equal(
        factories.length,
        1,
        "catalogSearch must register exactly once"
    );

    const originalRender = feature.renderSearchResults;
    const originalValidate = feature.validateSearchFilters;
    const rendered = [];
    let validations = 0;

    feature.renderSearchResults = function (result) {
        rendered.push(result);
        return "rendered";
    };
    feature.validateSearchFilters = function () {
        validations += 1;
        return "validated";
    };

    try {
        const result = { docs: [film(7001)] };

        assert.equal(app.renderSearchResults(result), "rendered");
        assert.deepEqual(rendered, [result]);
        assert.equal(app.validateSearchFilters(), "validated");
        assert.equal(validations, 1);
    } finally {
        feature.renderSearchResults = originalRender;
        feature.validateSearchFilters = originalValidate;
    }
});

test("a text search serializes the encoded query, omits filters and keeps request headers and signal", async () => {
    await openCatalogSearch();

    const feature = app.ext.catalogSearch;
    const query = "  Фильм & сериал? 100%  ";

    app.state.filters.query = query;
    app.state.filters.page = 1;
    app.state.filters.limit = 25;
    app.state.filters.yearFrom = "1999";
    app.state.filters.ratingTo = "8.5";
    app.state.filters.type = "movie";
    app.state.filters.sort = "year_asc";
    app.state.filters.genre = ["драма"];
    app.state.filters.country = ["Россия"];

    mockApi("GET /api/v1/movies/search", () =>
        json(200, {
            data: { docs: [film(7002)], total: 1, page: 1, total_pages: 1 },
        })
    );

    const before = searchRequests().length;
    const returned = feature.searchMovies(true);

    assert.equal(typeof returned.then, "function");
    await returned;
    await waitFor(() =>
        document.querySelector("#movie-grid .movie-card[href='#/movie/7002']")
    );

    const requests = searchRequests().slice(before);
    const request = requests.at(-1);
    const expected = new URLSearchParams([
        ["query", query],
        ["page", "1"],
        ["limit", "50"],
    ]);

    assert.equal(requests.length, 1);
    assert.equal(request.key, "GET /api/v1/movies/search");
    assert.equal(request.url.pathname, "/api/v1/movies/search");
    assert.equal(request.url.search, `?${expected}`);
    assert.deepEqual([...request.url.searchParams.keys()], [
        "query",
        "page",
        "limit",
    ]);
    assert.equal(request.url.searchParams.get("query"), query);
    assert.equal(request.url.searchParams.has("year_from"), false);
    assert.equal(request.url.searchParams.has("rating_to"), false);
    assert.equal(request.url.searchParams.has("type"), false);
    assert.equal(request.url.searchParams.has("sort"), false);
    assert.equal(request.url.searchParams.has("genre"), false);
    assert.equal(request.url.searchParams.has("country"), false);
    assert.match(request.url.search, /%D0%A4/);
    assert.equal(request.url.search.includes("Фильм"), false);
    assert.equal(request.init.method, "GET");
    assert.equal(request.init.credentials, "same-origin");
    assert.equal(request.init.headers.get("Accept"), "application/json");
    assert.equal(request.init.headers.get("X-Requested-With"), "treviewer");
    assert.equal(request.init.headers.has("Authorization"), false);
    assert.ok(request.init.signal, "the catalog request must carry a signal");
    assert.equal(request.init.signal.aborted, false);
    assert.equal(
        document.querySelector("#result-count").textContent,
        "1 фильм"
    );
});

test("a filter-only search serializes ordered filters, encodes values and omits empty inputs", async () => {
    await openCatalogSearch();

    app.state.filters.query = "";
    app.state.filters.page = 1;
    app.state.filters.limit = 25;
    app.state.filters.yearFrom = "2000";
    app.state.filters.yearTo = "";
    app.state.filters.ratingFrom = "";
    app.state.filters.ratingTo = "8.5";
    app.state.filters.type = "movie";
    app.state.filters.sort = "year_asc";
    app.state.filters.genre = ["драма", "реальное ТВ"];
    app.state.filters.country = ["Россия", "Франция"];

    mockApi("GET /api/v1/movies/search", () =>
        json(200, {
            data: {
                docs: Array.from({ length: 26 }, (_, index) => film(index + 1)),
                total: 26,
                page: 1,
                total_pages: 1,
            },
        })
    );

    const before = searchRequests().length;

    await app.ext.catalogSearch.searchMovies(true);
    await waitFor(() =>
        document.querySelector("#movie-grid .movie-card[href='#/movie/1']")
    );

    const request = searchRequests().slice(before).at(-1);
    const expected = new URLSearchParams();

    expected.set("page", "1");
    expected.set("limit", "50");
    expected.set("year_from", "2000");
    expected.set("rating_to", "8.5");
    expected.set("type", "movie");
    expected.set("sort", "year_asc");
    expected.append("genre", "драма");
    expected.append("genre", "реальное ТВ");
    expected.append("country", "Россия");
    expected.append("country", "Франция");

    assert.equal(request.url.pathname, "/api/v1/movies/search");
    assert.equal(request.url.search, `?${expected}`);
    assert.deepEqual(
        [...request.url.searchParams.keys()],
        [...expected.keys()],
        "the filter order and repeated values must stay stable"
    );
    assert.equal(request.url.searchParams.has("query"), false);
    assert.equal(request.url.searchParams.has("year_to"), false);
    assert.equal(request.url.searchParams.has("rating_from"), false);
    assert.deepEqual(request.url.searchParams.getAll("genre"), [
        "драма",
        "реальное ТВ",
    ]);
    assert.deepEqual(request.url.searchParams.getAll("country"), [
        "Россия",
        "Франция",
    ]);
    assert.equal(request.url.search.includes("реальное ТВ"), false);
    assert.equal(
        document.querySelectorAll("#movie-grid .movie-card").length,
        25
    );
    assert.equal(
        document.querySelector("#result-count").textContent,
        "26 фильмов"
    );
});

test("invalid filter ranges throw and searchMovies shows a toast without requesting", async () => {
    await openCatalogSearch();

    mockApi("GET /api/v1/movies/search", () =>
        json(200, {
            data: { docs: [], total: 0, page: 1, total_pages: 0 },
        })
    );

    const before = searchRequests().length;

    app.state.filters.yearFrom = "2010";
    app.state.filters.yearTo = "2000";

    assert.throws(
        () => app.validateSearchFilters(),
        /Проверьте диапазон годов\./
    );
    assert.equal(
        await app.ext.catalogSearch.searchMovies(true),
        undefined,
        "an invalid search must resolve without a result"
    );
    assert.equal(
        searchRequests().length,
        before,
        "invalid filters must not start a request"
    );
    assert.match(
        document.querySelector("#toast-region .toast.error").textContent,
        /Проверьте диапазон годов\./
    );

    document.getElementById("toast-region").replaceChildren();
    app.state.filters.yearFrom = "";
    app.state.filters.yearTo = "";
    app.state.filters.ratingFrom = "11";

    assert.throws(
        () => app.validateSearchFilters(),
        /Проверьте диапазон рейтинга от 0 до 10\./
    );
    assert.equal(await app.ext.catalogSearch.searchMovies(true), undefined);
    assert.equal(searchRequests().length, before);
    assert.match(
        document.querySelector("#toast-region .toast.error").textContent,
        /Проверьте диапазон рейтинга от 0 до 10\./
    );
});

test("an API failure renders the error state and a retry fetches fresh results", async () => {
    await openCatalogSearch();

    app.state.filters.query = "catalog-retry";
    let attempt = 0;

    mockApi("GET /api/v1/movies/search", () => {
        attempt += 1;

        if (attempt === 1) {
            return json(500, {
                error: { message: "Каталог недоступен" },
            });
        }

        return json(200, {
            data: {
                docs: [film(7101)],
                total: 1,
                page: 1,
                total_pages: 1,
            },
        });
    });

    const before = searchRequests().length;

    await app.ext.catalogSearch.searchMovies(true);

    const error = document.querySelector("#movie-grid .error-state");

    assert.ok(error);
    assert.match(error.textContent, /Каталог недоступен/);
    assert.equal(
        document.querySelector("#result-count").textContent,
        "Ошибка загрузки"
    );
    assert.equal(searchRequests().length, before + 1);

    await app.ext.catalogSearch.searchMovies(true);
    await waitFor(() =>
        document.querySelector("#movie-grid .movie-card[href='#/movie/7101']")
    );

    assert.equal(attempt, 2);
    assert.equal(searchRequests().length, before + 2);
    assert.equal(document.querySelector("#movie-grid .error-state"), null);
    assert.equal(
        document.querySelector("#result-count").textContent,
        "1 фильм"
    );
});

test("the visible-page cache reuses pages and reordered chips but refetches changed filters", async () => {
    await openCatalogSearch();

    mockApi("GET /api/v1/movies/search", ({ url }) => {
        const page = Number(url.searchParams.get("page"));
        const limit = Number(url.searchParams.get("limit"));

        assert.equal(limit, 50);

        const start = (page - 1) * 50 + 1;
        const count = Math.max(0, Math.min(limit, 61 - start));
        const docs = Array.from({ length: count }, (_, index) =>
            film(start + index)
        );

        return json(200, {
            data: { docs, total: 60, page, total_pages: 2 },
        });
    });

    app.state.filters.query = "catalog-cache-key";
    app.state.filters.page = 1;
    app.state.filters.limit = 25;
    app.state.filters.genre = ["драма", "комедия"];
    app.state.filters.country = ["Россия", "Франция"];

    const before = searchRequests().length;

    await app.ext.catalogSearch.searchMovies(true);
    await waitFor(() =>
        document.querySelector("#movie-grid .movie-card[href='#/movie/25']")
    );
    assert.equal(searchRequests().length, before + 1);

    app.state.filters.page = 2;
    await app.ext.catalogSearch.searchMovies(true);
    await waitFor(() =>
        document.querySelector("#movie-grid .movie-card[href='#/movie/50']")
    );
    assert.equal(searchRequests().length, before + 2);
    assert.equal(
        document.querySelector("#movie-grid .movie-card").getAttribute("href"),
        "#/movie/26"
    );

    app.state.filters.page = 1;
    await app.ext.catalogSearch.searchMovies(true);
    await waitFor(() =>
        document.querySelector("#movie-grid .movie-card[href='#/movie/1']")
    );
    assert.equal(
        searchRequests().length,
        before + 2,
        "returning to a cached page must not request again"
    );

    app.state.filters.genre = ["комедия", "драма"];
    await app.ext.catalogSearch.searchMovies(true);
    assert.equal(
        searchRequests().length,
        before + 2,
        "reordering chip values must not change the cache key"
    );

    app.state.filters.sort = "year_asc";
    await app.ext.catalogSearch.searchMovies(true);
    await waitFor(() =>
        document.querySelector("#movie-grid .movie-card[href='#/movie/1']")
    );

    assert.equal(
        searchRequests().length,
        before + 3,
        "changing a filter must miss the visible-page cache"
    );
    assert.deepEqual(
        searchRequests()
            .slice(before)
            .map(({ url }) => [
                url.searchParams.get("page"),
                url.searchParams.get("limit"),
            ]),
        [
            ["1", "50"],
            ["2", "50"],
            ["1", "50"],
        ]
    );
});

test("invalid catalog payloads render the empty state and search adds no persistence", async () => {
    await openCatalogSearch();

    const localBefore = catalogStorageSnapshot(window.localStorage);
    const sessionBefore = catalogStorageSnapshot(window.sessionStorage);

    mockApi("GET /api/v1/movies/search", () =>
        json(200, {
            data: {
                docs: "not-an-array",
                total: "not-a-number",
                page: 1,
                total_pages: 0,
            },
        })
    );

    const before = searchRequests().length;

    await app.ext.catalogSearch.searchMovies(true);

    assert.equal(searchRequests().length, before + 1);
    assert.match(
        document.querySelector("#movie-grid").textContent,
        /Ничего не найдено/
    );
    assert.equal(
        document.querySelector("#result-count").textContent,
        "Нет результатов"
    );
    assert.equal(
        document.querySelector("#pagination").children.length,
        0
    );
    assert.equal(document.querySelectorAll("#movie-grid .movie-card").length, 0);
    assert.ok(app.state.catalogCache);
    assert.equal(app.state.catalogCache.total, 0);
    assert.equal(app.state.catalogCache.exhausted, true);
    assert.deepEqual(app.state.catalogCache.eligible, []);

    app.state.filters.page = 2;
    await app.ext.catalogSearch.searchMovies(true);

    assert.equal(
        searchRequests().length,
        before + 1,
        "the exhausted in-memory cache must serve the next page without storage"
    );
    assert.deepEqual(
        catalogStorageSnapshot(window.localStorage),
        localBefore,
        "catalog search must not add local storage"
    );
    assert.deepEqual(
        catalogStorageSnapshot(window.sessionStorage),
        sessionBefore,
        "catalog search must not add session storage"
    );
});

test("a poster failure refreshes cached results without a new request or stale card", async () => {
    await openCatalogSearch();

    mockApi("GET /api/v1/movies/search", ({ url }) => {
        assert.equal(url.searchParams.get("page"), "1");
        assert.equal(url.searchParams.get("limit"), "50");

        return json(200, {
            data: {
                docs: Array.from({ length: 26 }, (_, index) => film(index + 1)),
                total: 26,
                page: 1,
                total_pages: 1,
            },
        });
    });

    const before = searchRequests().length;

    await app.ext.catalogSearch.searchMovies(true);
    await waitFor(() =>
        document.querySelector("#movie-grid .movie-card[href='#/movie/1']")
    );

    const card = document.querySelector(
        "#movie-grid .movie-card[href='#/movie/1']"
    );
    const image = card.querySelector("img");

    assert.equal(image.getAttribute("src"), "https://img.example/1-preview.jpg");
    image.dispatchEvent(new window.Event("error"));
    assert.equal(image.getAttribute("src"), "https://img.example/1.jpg");
    image.dispatchEvent(new window.Event("error"));

    await waitFor(() => {
        const cards = document.querySelectorAll("#movie-grid .movie-card");

        return (
            cards.length === 25 &&
            document.querySelector(
                "#movie-grid .movie-card[href='#/movie/2']"
            ) &&
            !document.querySelector(
                "#movie-grid .movie-card[href='#/movie/1']"
            )
        );
    });

    const hrefs = [...document.querySelectorAll("#movie-grid .movie-card")].map(
        (item) => item.getAttribute("href")
    );

    assert.equal(hrefs.length, 25);
    assert.equal(new Set(hrefs).size, 25);
    assert.equal(hrefs[0], "#/movie/2");
    assert.equal(hrefs.at(-1), "#/movie/26");
    assert.equal(
        searchRequests().length,
        before + 1,
        "the poster refresh must reuse the visible-page cache"
    );
    assert.equal(
        app.state.catalogCache.eligible.some(
            (movie) => Number(movie.id) === 1
        ),
        false
    );
    assert.equal(app.state.catalogCache.eligible.length, 25);
    assert.equal(
        document.querySelector("#result-count").textContent,
        "25 фильмов"
    );
});

test("re-rendering the catalog page invalidates the visible-page cache and refetches", async () => {
    await openCatalogSearch();

    app.state.filters.query = "catalog-cache-invalidation";

    mockApi("GET /api/v1/movies/search", () =>
        json(200, {
            data: {
                docs: [film(7201)],
                total: 1,
                page: 1,
                total_pages: 1,
            },
        })
    );

    const before = searchRequests().length;

    await app.ext.catalogSearch.searchMovies(true);
    await waitFor(() =>
        document.querySelector("#movie-grid .movie-card[href='#/movie/7201']")
    );

    const oldCache = app.state.catalogCache;

    assert.ok(oldCache);
    assert.equal(searchRequests().length, before + 1);

    await app.ext.catalogPage.render({ skipHealth: true });
    await waitFor(() =>
        document.querySelector("#movie-grid .movie-card[href='#/movie/7201']")
    );

    assert.equal(
        searchRequests().length,
        before + 2,
        "the catalog page must clear the visible-page cache before searching"
    );
    assert.notEqual(app.state.catalogCache, oldCache);
    assert.ok(app.state.catalogCache);
});

test("a replaced search aborts the previous signal and ignores its late success", async () => {
    await openCatalogSearch();

    const pending = [];

    mockApi("GET /api/v1/movies/search", ({ init }) =>
        new Promise((resolve) => {
            pending.push({ signal: init.signal, resolve });
        })
    );

    app.state.filters.query = "catalog-replaced-old";

    const before = searchRequests().length;
    const first = app.ext.catalogSearch.searchMovies(true);

    await waitFor(() => pending.length === 1);

    app.state.filters.query = "catalog-replaced-new";

    const second = app.ext.catalogSearch.searchMovies(true);

    await waitFor(() => pending.length === 2);

    assert.equal(pending[0].signal.aborted, true);

    pending[0].resolve(
        json(200, {
            data: {
                docs: [film(7301)],
                total: 1,
                page: 1,
                total_pages: 1,
            },
        })
    );
    await flush(20);

    assert.equal(
        document.querySelector("#movie-grid .movie-card[href='#/movie/7301']"),
        null,
        "a late success from the replaced request must not render"
    );

    pending[1].resolve(
        json(200, {
            data: {
                docs: [film(7302)],
                total: 1,
                page: 1,
                total_pages: 1,
            },
        })
    );
    await Promise.all([first, second]);
    await waitFor(() =>
        document.querySelector("#movie-grid .movie-card[href='#/movie/7302']")
    );

    assert.equal(
        document.querySelectorAll("#movie-grid .movie-card").length,
        1
    );
    assert.equal(
        document.querySelector("#movie-grid .movie-card[href='#/movie/7301']"),
        null
    );
    assert.equal(searchRequests().length, before + 2);
});

test("leaving the catalog aborts the pending search and a late success cannot mutate the new route", async () => {
    await openCatalogSearch();

    let resolveLate;
    let signal;

    mockApi("GET /api/v1/movies/search", ({ init }) =>
        new Promise((resolve) => {
            signal = init.signal;
            resolveLate = resolve;
        })
    );

    app.state.filters.query = "catalog-route-exit-success";

    const before = searchRequests().length;
    const pendingSearch = app.ext.catalogSearch.searchMovies(true);

    await waitFor(() => resolveLate && signal);
    assert.equal(searchRequests().length, before + 1);

    await openHash("#/profile");
    await waitFor(
        () =>
            app.currentRoute().kind === "profile" &&
            document.querySelector(".account")
    );

    assert.equal(signal.aborted, true);

    resolveLate(
        json(200, {
            data: {
                docs: [film(7401)],
                total: 1,
                page: 1,
                total_pages: 1,
            },
        })
    );
    await flush(20);
    await pendingSearch;

    assert.equal(app.currentRoute().kind, "profile");
    assert.ok(document.querySelector(".account"));
    assert.equal(document.querySelector("#movie-grid"), null);
    assert.equal(document.querySelectorAll(".movie-card").length, 0);
});

test("leaving the catalog lets a late failure resolve without touching the account route", async () => {
    await openCatalogSearch();

    let rejectLate;
    let signal;

    mockApi("GET /api/v1/movies/search", ({ init }) =>
        new Promise((resolve, reject) => {
            signal = init.signal;
            rejectLate = reject;
        })
    );

    app.state.filters.query = "catalog-route-exit-failure";

    const pendingSearch = app.ext.catalogSearch.searchMovies(true);

    await waitFor(() => rejectLate && signal);

    await openHash("#/profile");
    await waitFor(
        () => app.currentRoute().kind === "profile" && signal.aborted
    );
    const main = document.querySelector("#main-content");
    const mainBeforeLateFailure = main.innerHTML;
    const toastBeforeLateFailure = document.querySelector("#toast-region").innerHTML;

    rejectLate(new Error("сеть недоступна"));
    await flush(20);
    await pendingSearch;

    assert.equal(app.currentRoute().kind, "profile");
    assert.equal(main.innerHTML, mainBeforeLateFailure);
    assert.equal(
        document.querySelector("#toast-region").innerHTML,
        toastBeforeLateFailure,
        "the abandoned catalog error must not mutate the toast region"
    );
});

test("leaving the catalog cancels a pending debounce before it can request", async () => {
    const input = await openCatalogSearch();
    const timers = installWindowTimerSpy();
    let scheduled;

    try {
        input.value = "catalog-debounce-route-exit";
        input.dispatchEvent(new window.Event("input", { bubbles: true }));

        const pendingTimers = timers.pending();

        assert.equal(pendingTimers.length, 1);
        assert.equal(pendingTimers[0].delay, app.CONFIG.searchDebounceMs);

        [scheduled] = pendingTimers;

        const before = searchRequests().length;

        window.history.replaceState(null, "", "#/profile");
        window.dispatchEvent(new window.Event("hashchange"));
        await waitFor(
            () =>
                app.currentRoute().kind === "profile" &&
                app.state.searchTimer === null
        );

        assert.equal(app.state.searchTimer, null);
        assert.equal(
            timers
                .pending()
                .filter(({ delay }) => delay === app.CONFIG.searchDebounceMs)
                .length,
            0,
            "route exit must clear the pending catalog debounce"
        );

        scheduled.callback();
        await flush(20);

        assert.equal(searchRequests().length, before);
        assert.equal(app.currentRoute().kind, "profile");
    } finally {
        timers.restore();
        app.state.searchTimer = null;
    }
});

test("catalog search moves from skeletons to ordered results and the server-derived count", async () => {
    await openCatalogSearch();

    app.state.filters.query = "catalog-results-dom";
    app.state.filters.page = 1;
    app.state.filters.limit = 25;

    let finish;
    mockApi("GET /api/v1/movies/search", () =>
        new Promise((resolve) => {
            finish = resolve;
        })
    );

    const before = searchRequests().length;
    const pendingSearch = app.ext.catalogSearch.searchMovies(true);

    await waitFor(() => finish && searchRequests().length > before);

    assert.equal(searchRequests().length, before + 1);
    assert.equal(document.querySelectorAll("#movie-grid .skeleton").length, 10);
    assert.equal(document.querySelectorAll("#movie-grid .movie-card").length, 0);
    assert.equal(
        document.querySelector("#result-count").textContent,
        "Загрузка…"
    );
    assert.equal(document.querySelector("#pagination").children.length, 0);

    finish(
        json(200, {
            data: {
                docs: [film(8101), film(8102), film(8103)],
                total: 3,
                page: 1,
                total_pages: 1,
            },
        })
    );

    await pendingSearch;
    await waitFor(
        () => document.querySelectorAll("#movie-grid .movie-card").length === 3
    );

    assert.deepEqual(
        [...document.querySelectorAll("#movie-grid .movie-card")].map((card) =>
            card.getAttribute("href")
        ),
        ["#/movie/8101", "#/movie/8102", "#/movie/8103"],
        "catalog results must keep the provider order"
    );
    assert.equal(
        document.querySelector("#result-count").textContent,
        "3 фильма"
    );
});

test("pagination keeps Russian labels, disabled boundaries and cached page delegation", async () => {
    await openCatalogSearch();

    app.state.filters.page = 1;
    app.state.filters.limit = 25;
    app.state.catalogCache = null;

    mockApi("GET /api/v1/movies/search", () =>
        json(200, {
            data: {
                docs: Array.from({ length: 30 }, (_, index) =>
                    film(index + 8201)
                ),
                total: 30,
                page: 1,
                total_pages: 1,
            },
        })
    );

    renderResults(
        Array.from({ length: 30 }, (_, index) => film(index + 8201)),
        { page: 1, total: 30, total_pages: 2 }
    );

    assert.equal(document.querySelectorAll("#movie-grid .movie-card").length, 25);
    assert.equal(
        document.querySelector("#pagination span").textContent,
        "1 / 2"
    );

    let buttons = document.querySelectorAll("#pagination button");

    assert.equal(buttons.length, 2);
    assert.equal(buttons[0].textContent, "← Назад");
    assert.equal(buttons[1].textContent, "Вперёд →");
    assert.equal(buttons[0].disabled, true);
    assert.equal(buttons[1].disabled, false);

    const before = searchRequests().length;

    buttons[1].click();
    await waitFor(
        () =>
            document.querySelector("#pagination span")?.textContent ===
                "2 / 2" &&
            document.querySelectorAll("#movie-grid .movie-card").length === 5
    );

    assert.equal(app.state.filters.page, 2);
    assert.ok(
        searchRequests().length > before,
        "the next control must delegate a search"
    );
    assert.equal(
        document.querySelector("#movie-grid .movie-card").getAttribute("href"),
        "#/movie/8226"
    );
    assert.equal(
        document.querySelector("#result-count").textContent,
        "30 фильмов"
    );

    buttons = document.querySelectorAll("#pagination button");
    assert.equal(buttons[0].disabled, false);
    assert.equal(buttons[1].disabled, true);

    const afterForward = searchRequests().length;

    buttons[0].click();
    await waitFor(
        () =>
            document.querySelector("#pagination span")?.textContent ===
                "1 / 2" &&
            document.querySelectorAll("#movie-grid .movie-card").length === 25
    );

    assert.equal(app.state.filters.page, 1);
    assert.equal(
        searchRequests().length,
        afterForward,
        "returning to the cached page must not request again"
    );
    assert.equal(
        document.querySelector("#movie-grid .movie-card").getAttribute("href"),
        "#/movie/8201"
    );
});

test("an emptied filtered page keeps its Russian count and pagination boundaries", async () => {
    await openCatalogSearch();

    renderResults([film(8301, { name: "   " })], {
        page: 2,
        total: 40,
        total_pages: 2,
    });

    assert.match(
        document.querySelector("#movie-grid").textContent,
        /На этой странице нет фильмов/
    );
    assert.equal(document.querySelectorAll("#movie-grid .movie-card").length, 0);
    assert.equal(
        document.querySelector("#result-count").textContent,
        "40 фильмов"
    );
    assert.equal(
        document.querySelector("#pagination span").textContent,
        "2 / 2"
    );

    const buttons = document.querySelectorAll("#pagination button");

    assert.equal(buttons[0].textContent, "← Назад");
    assert.equal(buttons[1].textContent, "Вперёд →");
    assert.equal(buttons[0].disabled, false);
    assert.equal(buttons[1].disabled, true);
});

test("starting a new search closes the open result preview before replacing cards", async () => {
    await openCatalogSearch();

    mockApi("GET /api/v1/movies/8401", () =>
        json(200, { data: film(8401) })
    );
    mockApi("GET /api/v1/movies/search", () =>
        json(200, {
            data: {
                docs: [film(8402)],
                total: 1,
                page: 1,
                total_pages: 1,
            },
        })
    );

    renderResults([film(8401)]);

    const card = await waitFor(() =>
        document.querySelector("#movie-grid .movie-card[href='#/movie/8401']")
    );

    card.click();
    await waitFor(() => document.querySelector("#film-preview"));
    assert.equal(card.getAttribute("aria-expanded"), "true");

    app.state.filters.query = "catalog-preview-replacement";
    await app.ext.catalogSearch.searchMovies(true);
    await waitFor(() =>
        document.querySelector("#movie-grid .movie-card[href='#/movie/8402']")
    );

    assert.equal(document.querySelector("#film-preview"), null);
    assert.equal(
        document.querySelector("#movie-grid .movie-card[href='#/movie/8401']"),
        null
    );
    assert.equal(document.querySelectorAll("#movie-grid .movie-card").length, 1);
});

test("an empty filter set serializes only page and limit and keeps the validation adapter return", async () => {
    await openCatalogSearch();

    app.state.filters.query = "";
    app.state.filters.page = 1;
    app.state.filters.limit = 25;
    app.state.filters.yearFrom = "";
    app.state.filters.yearTo = "";
    app.state.filters.ratingFrom = "";
    app.state.filters.ratingTo = "";
    app.state.filters.type = "";
    app.state.filters.sort = "";
    app.state.filters.genre = [];
    app.state.filters.country = [];

    mockApi("GET /api/v1/movies/search", () =>
        json(200, {
            data: {
                docs: [film(7501)],
                total: 1,
                page: 1,
                total_pages: 1,
            },
        })
    );

    const before = searchRequests().length;

    assert.equal(app.validateSearchFilters(), undefined);

    const returned = app.ext.catalogSearch.searchMovies(true);

    assert.equal(typeof returned.then, "function");
    assert.equal(await returned, undefined);

    const requests = searchRequests().slice(before);
    const request = requests.at(-1);

    assert.equal(requests.length, 1);
    assert.equal(request.url.pathname, "/api/v1/movies/search");
    assert.equal(request.url.search, "?page=1&limit=50");
    assert.deepEqual([...request.url.searchParams.keys()], ["page", "limit"]);

    for (const name of [
        "query",
        "year_from",
        "year_to",
        "rating_from",
        "rating_to",
        "type",
        "sort",
        "genre",
        "country",
    ]) {
        assert.equal(
            request.url.searchParams.has(name),
            false,
            `${name} must be omitted when empty`
        );
    }

    await waitFor(() =>
        document.querySelector("#movie-grid .movie-card[href='#/movie/7501']")
    );
    assert.equal(
        document.querySelector("#result-count").textContent,
        "1 фильм"
    );
});

test("non-integer years and out-of-range ratings block requests through the validation adapter", async () => {
    await openCatalogSearch();

    mockApi("GET /api/v1/movies/search", () =>
        json(200, {
            data: { docs: [], total: 0, page: 1, total_pages: 0 },
        })
    );

    const before = searchRequests().length;

    app.state.filters.yearFrom = "2010.5";

    assert.throws(
        () => app.validateSearchFilters(),
        /Проверьте диапазон годов\./
    );
    assert.equal(await app.ext.catalogSearch.searchMovies(true), undefined);
    assert.equal(
        searchRequests().length,
        before,
        "a non-integer year must not start a request"
    );
    assert.match(
        document.querySelector("#toast-region .toast.error").textContent,
        /Проверьте диапазон годов\./
    );

    document.getElementById("toast-region").replaceChildren();
    app.state.filters.yearFrom = "";
    app.state.filters.ratingTo = "-0.1";

    assert.throws(
        () => app.validateSearchFilters(),
        /Проверьте диапазон рейтинга от 0 до 10\./
    );
    assert.equal(await app.ext.catalogSearch.searchMovies(true), undefined);
    assert.equal(
        searchRequests().length,
        before,
        "an out-of-range rating must not start a request"
    );
    assert.match(
        document.querySelector("#toast-region .toast.error").textContent,
        /Проверьте диапазон рейтинга от 0 до 10\./
    );
});

test("the visible-page cache misses on query and page-size changes while repeated searches reuse results", async () => {
    await openCatalogSearch();

    const firstQuery = "catalog-cache-limit-first";
    const secondQuery = "catalog-cache-limit-second";

    mockApi("GET /api/v1/movies/search", ({ url }) => {
        const query = url.searchParams.get("query");

        return json(200, {
            data: {
                docs: [film(query === firstQuery ? 7601 : 7602)],
                total: 1,
                page: 1,
                total_pages: 1,
            },
        });
    });

    app.state.filters.query = firstQuery;
    app.state.filters.page = 1;
    app.state.filters.limit = 25;

    const before = searchRequests().length;

    await app.ext.catalogSearch.searchMovies(true);
    await waitFor(() =>
        document.querySelector("#movie-grid .movie-card[href='#/movie/7601']")
    );
    assert.equal(searchRequests().length, before + 1);

    await app.ext.catalogSearch.searchMovies(true);
    assert.equal(
        searchRequests().length,
        before + 1,
        "repeating the same filters must reuse the visible-page cache"
    );
    assert.ok(
        document.querySelector("#movie-grid .movie-card[href='#/movie/7601']")
    );

    app.state.filters.limit = 50;
    await app.ext.catalogSearch.searchMovies(true);
    await waitFor(() =>
        document.querySelector("#movie-grid .movie-card[href='#/movie/7601']")
    );
    assert.equal(
        searchRequests().length,
        before + 2,
        "changing the page size must change the cache key"
    );
    assert.equal(
        searchRequests().at(-1).url.searchParams.get("limit"),
        "50"
    );

    app.state.filters.query = secondQuery;
    await app.ext.catalogSearch.searchMovies(true);
    await waitFor(() =>
        document.querySelector("#movie-grid .movie-card[href='#/movie/7602']")
    );
    assert.equal(
        searchRequests().length,
        before + 3,
        "changing the query must miss the previous cache"
    );
    assert.equal(
        document.querySelector("#movie-grid .movie-card[href='#/movie/7601']"),
        null
    );

    app.state.filters.query = firstQuery;
    await app.ext.catalogSearch.searchMovies(true);
    await waitFor(() =>
        document.querySelector("#movie-grid .movie-card[href='#/movie/7601']")
    );
    assert.equal(
        searchRequests().length,
        before + 4,
        "the replaced cache key must not be resurrected"
    );
    assert.equal(
        document.querySelector("#result-count").textContent,
        "1 фильм"
    );
});

test("a late failure from a replaced request cannot overwrite the newer results", async () => {
    await openCatalogSearch();

    const pending = [];

    mockApi("GET /api/v1/movies/search", ({ init }) =>
        new Promise((resolve, reject) => {
            pending.push({ signal: init.signal, resolve, reject });
        })
    );

    app.state.filters.query = "catalog-replaced-failure-old";

    const before = searchRequests().length;
    const first = app.ext.catalogSearch.searchMovies(true);

    await waitFor(() => pending.length === 1);

    app.state.filters.query = "catalog-replaced-failure-new";

    const second = app.ext.catalogSearch.searchMovies(true);

    await waitFor(() => pending.length === 2);

    assert.equal(
        pending[0].signal.aborted,
        true,
        "replacing a search must abort its signal"
    );
    assert.equal(pending[1].signal.aborted, false);
    assert.equal(
        app.state.searchAbort.signal.aborted,
        false,
        "the active request controller must stay un-aborted"
    );

    pending[1].resolve(
        json(200, {
            data: {
                docs: [film(7701)],
                total: 1,
                page: 1,
                total_pages: 1,
            },
        })
    );
    await second;
    await waitFor(() =>
        document.querySelector("#movie-grid .movie-card[href='#/movie/7701']")
    );

    pending[0].reject(new Error("старый сбой"));
    await flush(20);
    await first;

    assert.equal(app.currentRoute().kind, "catalog");
    assert.equal(
        document.querySelector("#movie-grid .error-state"),
        null,
        "a late failure from the replaced request must not render an error"
    );
    assert.ok(
        document.querySelector("#movie-grid .movie-card[href='#/movie/7701']")
    );
    assert.equal(
        document.querySelector("#movie-grid .movie-card[href='#/movie/7700']"),
        null
    );
    assert.equal(
        document.querySelector("#result-count").textContent,
        "1 фильм"
    );
    assert.equal(searchRequests().length, before + 2);
});

test("a non-forced search on a collection route is a no-op that keeps collection results", async () => {
    resetApi();
    mockApi("GET /api/v1/movies/collections", () =>
        collectionResponse([film(7801, { year: 2001 })])
    );

    await openHash(app.collectionHash("драма"));

    const card = await waitFor(() =>
        document.querySelector(
            "#movie-grid .movie-card[href='#/movie/7801']"
        )
    );

    assert.equal(app.currentRoute().kind, "collection");

    mockApi("GET /api/v1/movies/search", () =>
        json(200, {
            data: {
                docs: [film(7802)],
                total: 1,
                page: 1,
                total_pages: 1,
            },
        })
    );

    const before = searchRequests().length;
    const returned = app.ext.catalogSearch.searchMovies();

    assert.equal(typeof returned.then, "function");
    assert.equal(await returned, undefined);
    assert.equal(
        searchRequests().length,
        before,
        "the catalog route guard must block a non-forced search"
    );
    assert.equal(app.currentRoute().kind, "collection");
    assert.equal(
        document.querySelector("#movie-grid .movie-card[href='#/movie/7801']"),
        card
    );
    assert.equal(
        document.querySelector("#movie-grid .movie-card[href='#/movie/7802']"),
        null
    );
    assert.equal(document.querySelector("#movie-grid .error-state"), null);
});

test("pagination through the real controls closes the open preview and keeps the server count and order", async () => {
    await openCatalogSearch();

    app.state.filters.query = "catalog-pagination-preview";
    app.state.filters.page = 1;
    app.state.filters.limit = 25;

    const docs = Array.from({ length: 30 }, (_, index) => film(8501 + index));

    mockApi("GET /api/v1/movies/8501", () =>
        json(200, { data: film(8501) })
    );
    mockApi("GET /api/v1/movies/search", () =>
        json(200, {
            data: { docs, total: 30, page: 1, total_pages: 1 },
        })
    );

    renderResults(docs, { page: 1, total: 30, total_pages: 2 });

    let buttons = document.querySelectorAll("#pagination button");

    assert.equal(buttons.length, 2);
    assert.equal(buttons[0].textContent, "← Назад");
    assert.equal(buttons[1].textContent, "Вперёд →");
    assert.equal(buttons[0].disabled, true);
    assert.equal(buttons[1].disabled, false);
    assert.equal(
        document.querySelector("#pagination span").textContent,
        "1 / 2"
    );

    const card = document.querySelector(
        "#movie-grid .movie-card[href='#/movie/8501']"
    );

    assert.ok(card);
    card.click();
    await waitFor(() => document.querySelector("#film-preview"));
    assert.equal(card.getAttribute("aria-expanded"), "true");

    const before = searchRequests().length;

    document.querySelectorAll("#pagination button")[1].click();

    await waitFor(
        () =>
            document.querySelector("#pagination span")?.textContent ===
                "2 / 2" &&
            document.querySelectorAll("#movie-grid .movie-card").length === 5
    );

    assert.equal(document.querySelector("#film-preview"), null);
    assert.equal(app.state.filters.page, 2);
    assert.equal(
        searchRequests().length,
        before + 1,
        "the next control must delegate exactly one search"
    );
    assert.equal(
        document.querySelector("#result-count").textContent,
        "30 фильмов",
        "the count must come from the server total, not the visible cards"
    );
    assert.deepEqual(
        [...document.querySelectorAll("#movie-grid .movie-card")].map((item) =>
            item.getAttribute("href")
        ),
        Array.from({ length: 5 }, (_, index) => `#/movie/${8526 + index}`)
    );
    assert.equal(
        searchRequests().at(-1).url.searchParams.get("page"),
        "1",
        "the page-two preview must be assembled from the first API batch"
    );

    buttons = document.querySelectorAll("#pagination button");
    assert.equal(buttons[0].disabled, false);
    assert.equal(buttons[1].disabled, true);

    const afterForward = searchRequests().length;

    buttons[0].click();

    await waitFor(
        () =>
            document.querySelector("#pagination span")?.textContent ===
                "1 / 2" &&
            document.querySelectorAll("#movie-grid .movie-card").length === 25
    );

    assert.equal(app.state.filters.page, 1);
    assert.equal(
        searchRequests().length,
        afterForward,
        "returning to the cached first page must not request again"
    );
    assert.equal(
        document.querySelector("#movie-grid .movie-card").getAttribute("href"),
        "#/movie/8501"
    );
});

/* ---------- Карточки, постеры и превью каталога (catalog-cards.js) ---------- */

test("catalogCards registers exactly once and app adapters delegate to its public contract", () => {
    const feature = app.ext.catalogCards;

    assert.ok(feature, "catalogCards feature is not registered in ext");
    assert.equal(feature.name, "catalogCards");
    assert.deepEqual(Object.keys(feature).sort(), [
        "catalogDescription",
        "closeCatalogPreview",
        "createMovieCard",
        "isCatalogPreviewCard",
        "name",
        "openCatalogPreview",
        "positionCatalogPreview",
        "posterElement",
    ]);

    for (const name of [
        "closeCatalogPreview",
        "createMovieCard",
        "catalogDescription",
        "isCatalogPreviewCard",
        "openCatalogPreview",
        "positionCatalogPreview",
        "posterElement",
    ]) {
        assert.equal(typeof feature[name], "function", `${name} must be callable`);
        assert.equal(typeof app[name], "function", `app.${name} adapter is missing`);
    }

    const factories = globalThis.TREVIEWER_FEATURES.filter((factory) =>
        /\bname:\s*["']catalogCards["']/.test(String(factory))
    );

    assert.equal(
        factories.length,
        1,
        "catalogCards must register exactly once"
    );

    const originalDescription = feature.catalogDescription;

    feature.catalogDescription = (movie) => `delegated:${movie.name}`;

    try {
        assert.equal(
            app.catalogDescription({ name: "Тест" }),
            "delegated:Тест",
            "the app adapter must call the registered feature"
        );
    } finally {
        feature.catalogDescription = originalDescription;
    }

    assert.equal(
        app.catalogDescription({ short_description: "Коротко", description: "Длинно" }),
        "Коротко"
    );
});

test("catalog cards keep movie links, labels, metadata and decorative lazy posters", () => {
    const card = app.createMovieCard(
        film(9101, {
            year: 2005,
            type: "movie",
            rating: { kp: 8.7 },
        })
    );
    const image = card.querySelector("img");
    const rating = card.querySelector(".rating-pill");
    const arrow = card.querySelector(".card-arrow");
    const meta = card.querySelector(".card-meta");

    assert.equal(card.tagName, "A");
    assert.ok(card.classList.contains("movie-card"));
    assert.equal(card.getAttribute("href"), "#/movie/9101");
    assert.equal(card.getAttribute("aria-expanded"), null);
    assert.equal(card.querySelector(".poster-wrap img"), image);
    assert.equal(card.querySelector(".card-title").textContent, "Фильм 9101");
    assert.equal(meta.textContent, "2005 · Фильм");
    assert.ok(image, "the card must render an image for a valid poster");
    assert.equal(image.getAttribute("src"), "https://img.example/9101-preview.jpg");
    assert.equal(image.getAttribute("alt"), "", "card posters are decorative");
    assert.equal(image.getAttribute("loading"), "lazy");
    assert.equal(image.getAttribute("referrerpolicy"), "no-referrer");
    assert.ok(rating, "a positive Kinopoisk rating must render a pill");
    assert.equal(
        rating.querySelector(".visually-hidden").textContent,
        "Рейтинг Кинопоиска "
    );
    assert.match(rating.textContent, /Рейтинг Кинопоиска 8\.7/);
    assert.equal(arrow.getAttribute("aria-hidden"), "true");
    assert.ok(arrow.querySelector("svg"), "the card arrow must use the line icon");

    const fallbackLink = app.createMovieCard({ id: 0, name: "Без идентификатора" });

    assert.equal(fallbackLink.getAttribute("href"), "#/");
    assert.equal(
        fallbackLink.querySelector(".card-meta").textContent,
        "Информация уточняется"
    );

    const fallbackPoster = app.createMovieCard({ id: 9102, name: "Без постера" });
    const fallback = fallbackPoster.querySelector(".poster-fallback");

    assert.ok(fallback, "a card without poster URLs must use the text fallback");
    assert.equal(fallback.getAttribute("aria-hidden"), "true");
    assert.equal(fallback.textContent, "Без постера");
    assert.equal(fallbackPoster.querySelector("img"), null);
});

test("posterElement filters invalid URLs and swaps exhausted sources for a safe fallback", () => {
    const invalid = app.posterElement(
        film(9201, {
            poster: {
                preview_url: "ftp://img.example/9201.jpg",
                url: "javascript:alert(1)",
            },
        }),
        "catalog-poster",
        false
    );

    assert.equal(invalid.tagName, "SPAN");
    assert.ok(invalid.classList.contains("poster-fallback"));
    assert.ok(invalid.classList.contains("catalog-poster"));
    assert.equal(invalid.getAttribute("aria-hidden"), null);
    assert.equal(invalid.textContent, "Фильм 9201");

    const decorative = app.posterElement(film(9202), "", true);

    assert.equal(decorative.tagName, "IMG");
    assert.equal(decorative.getAttribute("alt"), "");
    assert.equal(decorative.getAttribute("loading"), "lazy");
    assert.equal(decorative.getAttribute("referrerpolicy"), "no-referrer");

    const described = app.posterElement(film(9203), "", false);

    assert.equal(described.getAttribute("alt"), "Фильм 9203");

    const host = document.createElement("div");
    document.body.append(host);
    const image = app.posterElement(film(9204), "", false, {
        urls: [
            "https://img.example/9204-preview.jpg",
            "https://img.example/9204.jpg",
        ],
    });

    host.append(image);
    image.dispatchEvent(new window.Event("error"));

    assert.equal(image.getAttribute("src"), "https://img.example/9204.jpg");

    image.dispatchEvent(new window.Event("error"));

    assert.equal(host.querySelector("img"), null);
    assert.equal(host.querySelector(".poster-fallback").textContent, "Фильм 9204");
});

test("createMovieCard advances to the full poster URL, invokes the error callback and ignores detached stale images", () => {
    const grid = document.createElement("div");
    document.body.append(grid);
    const removed = [];
    const card = app.createMovieCard(film(9301), {
        urls: [
            "https://img.example/9301-preview.jpg",
            "https://img.example/9301.jpg",
        ],
        onPosterError: () => {
            removed.push("removed");
            card.remove();
        },
    });

    grid.append(card);

    const image = card.querySelector("img");

    assert.equal(image.getAttribute("src"), "https://img.example/9301-preview.jpg");

    image.dispatchEvent(new window.Event("error"));
    assert.equal(image.getAttribute("src"), "https://img.example/9301.jpg");
    assert.deepEqual(removed, []);

    image.dispatchEvent(new window.Event("error"));
    assert.deepEqual(removed, ["removed"]);
    assert.equal(grid.querySelector(".movie-card"), null);

    const live = app.createMovieCard(film(9302));
    const liveImage = live.querySelector("img");

    grid.append(live);

    image.dispatchEvent(new window.Event("error"));

    assert.equal(
        image.getAttribute("src"),
        "https://img.example/9301.jpg",
        "a detached image must not consume more sources"
    );
    assert.deepEqual(removed, ["removed"]);
    assert.equal(
        grid.querySelector(".movie-card[href='#/movie/9302']"),
        live,
        "a stale image error must not affect the live card"
    );
    assert.equal(liveImage.getAttribute("src"), "https://img.example/9302-preview.jpg");
});

test("a catalog result card toggles its inline preview and expanded/controls ARIA state", async () => {
    mockApi("GET /api/v1/movies/9601", () => json(200, { data: film(9601) }));

    renderResults([film(9601)]);

    const card = await waitFor(() =>
        document.querySelector("#movie-grid .movie-card[href='#/movie/9601']")
    );

    assert.equal(card.getAttribute("aria-expanded"), "false");
    assert.equal(card.getAttribute("aria-controls"), null);

    card.click();

    const panel = await waitFor(() => document.querySelector("#film-preview"));

    assert.equal(panel.id, "film-preview");
    assert.equal(card.getAttribute("aria-expanded"), "true");
    assert.equal(card.getAttribute("aria-controls"), panel.id);

    card.click();

    assert.equal(document.querySelector("#film-preview"), null);
    assert.equal(card.getAttribute("aria-expanded"), "false");
    assert.equal(card.getAttribute("aria-controls"), null);
});

/* ---------- Жизненный цикл встроенного превью (catalog-cards.js) ---------- */

async function resetCatalogCards() {
    app.closeCatalogPreview();
    document.querySelector("#modal-root")?.replaceChildren();
    resetApi();
    await openHash("#/");
    await waitFor(
        () =>
            app.currentRoute().kind === "catalog" &&
            document.querySelector("#movie-grid") &&
            document.querySelector("#result-count")?.textContent !== "Загрузка…"
    );
}

test("the inline preview repositions after its grid row when the catalog switches to list layout", async () => {
    await resetCatalogCards();
    mockApi("GET /api/v1/movies/9412", () => json(200, { data: film(9412) }));
    renderResults([9410, 9411, 9412, 9413, 9414].map((id) => film(id)));

    const grid = document.querySelector("#movie-grid");
    const cards = [...grid.querySelectorAll(":scope > .movie-card")];
    const target = cards[2];
    const originalGetComputedStyle = window.getComputedStyle;
    let columns = "1fr 1fr";
    window.getComputedStyle = (element) => element === grid
        ? { gridTemplateColumns: columns }
        : originalGetComputedStyle.call(window, element);

    try {
        target.click();
        const panel = await waitFor(() => document.querySelector("#film-preview"));
        assert.equal(panel.parentElement, grid);
        assert.equal(panel.nextElementSibling, cards[4]);

        columns = "1fr";
        app.positionCatalogPreview();
        assert.equal(panel.nextElementSibling, cards[3]);
        assert.equal(target.getAttribute("aria-controls"), panel.id);
    } finally {
        window.getComputedStyle = originalGetComputedStyle;
        app.closeCatalogPreview();
    }
});

test("the catalog preview paints catalogue metadata before the detailed movie response replaces it", async () => {
    await resetCatalogCards();

    let resolveDetails;
    let detailSignal;

    mockApi(
        "GET /api/v1/movies/9401",
        ({ init }) =>
            new Promise((resolve) => {
                detailSignal = init.signal;
                resolveDetails = resolve;
            })
    );

    renderResults([
        film(9401, {
            year: 2001,
            description: "Описание из каталога",
            short_description: "Краткое из каталога",
        }),
    ]);

    const card = document.querySelector(
        "#movie-grid .movie-card[href='#/movie/9401']"
    );

    card.click();

    const panel = await waitFor(() => document.querySelector("#film-preview"));
    const details = panel.querySelector(".film-preview-details");

    assert.equal(detailSignal?.aborted, false);
    assert.match(details.textContent, /2001/);
    assert.match(details.textContent, /Краткое из каталога/);
    assert.doesNotMatch(details.textContent, /Подробное описание/);
    assert.equal(
        panel.querySelector(".button.primary").getAttribute("href"),
        "#/movie/9401/watch"
    );
    assert.equal(
        panel.querySelector(".button.subtle").getAttribute("href"),
        "#/movie/9401"
    );
    assert.equal(card.getAttribute("aria-expanded"), "true");
    assert.equal(card.getAttribute("aria-controls"), "film-preview");

    resolveDetails(
        json(200, {
            data: {
                id: 9401,
                name: "Фильм 9401",
                year: 2012,
                short_description: "Подробное описание",
                rating: { kp: 8.4 },
            },
        })
    );

    await waitFor(() => details.textContent.includes("Подробное описание"));

    assert.match(details.textContent, /2012/);
    assert.match(details.textContent, /КП 8\.4/);
    assert.doesNotMatch(details.textContent, /Краткое из каталога/);

    window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));

    await waitFor(() => !document.querySelector("#film-preview"));
    assert.equal(document.activeElement, card);
});

test("the catalog preview keeps catalogue metadata and links when the detail API fails", async () => {
    await resetCatalogCards();

    let finishDetails;

    mockApi(
        "GET /api/v1/movies/9402",
        () =>
            new Promise((resolve) => {
                finishDetails = resolve;
            })
    );

    renderResults([
        film(9402, {
            year: 1998,
            description: "Каталожное описание",
        }),
    ]);

    const card = document.querySelector(
        "#movie-grid .movie-card[href='#/movie/9402']"
    );

    card.click();

    const panel = await waitFor(() => document.querySelector("#film-preview"));
    const details = panel.querySelector(".film-preview-details");

    assert.match(details.textContent, /1998/);
    assert.match(details.textContent, /Каталожное описание/);
    assert.equal(
        panel.querySelector(".button.primary").getAttribute("href"),
        "#/movie/9402/watch"
    );
    assert.equal(
        panel.querySelector(".button.subtle").getAttribute("href"),
        "#/movie/9402"
    );

    finishDetails(json(500, { error: { message: "Кинопоиск недоступен" } }));
    await flush(20);

    assert.equal(document.querySelector("#film-preview"), panel);
    assert.match(details.textContent, /1998/);
    assert.match(details.textContent, /Каталожное описание/);
    assert.doesNotMatch(details.textContent, /Кинопоиск недоступен/);
    assert.equal(
        panel.querySelector(".button.primary").getAttribute("href"),
        "#/movie/9402/watch"
    );
    assert.equal(card.getAttribute("aria-expanded"), "true");

    window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));

    await waitFor(() => !document.querySelector("#film-preview"));
    assert.equal(document.activeElement, card);
});

test("repeated card activation toggles the inline preview and Escape restores card focus", async () => {
    await resetCatalogCards();

    mockApi("GET /api/v1/movies/9403", () => json(200, { data: film(9403) }));
    renderResults([film(9403)]);

    const card = document.querySelector(
        "#movie-grid .movie-card[href='#/movie/9403']"
    );

    assert.equal(card.getAttribute("aria-expanded"), "false");

    card.click();
    await waitFor(() => document.querySelector("#film-preview"));
    assert.equal(card.getAttribute("aria-expanded"), "true");

    card.click();
    assert.equal(document.querySelector("#film-preview"), null);
    assert.equal(card.getAttribute("aria-expanded"), "false");
    assert.equal(card.getAttribute("aria-controls"), null);
    assert.equal(document.activeElement, card);

    card.click();
    await waitFor(() => document.querySelector("#film-preview"));
    assert.equal(card.getAttribute("aria-expanded"), "true");

    window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));

    assert.equal(document.querySelector("#film-preview"), null);
    assert.equal(card.getAttribute("aria-expanded"), "false");
    assert.equal(card.getAttribute("aria-controls"), null);
    assert.equal(document.activeElement, card);
});

test("leaving the catalog aborts the inline preview request and removes its panel", async () => {
    await resetCatalogCards();

    let resolveDetails;
    let detailSignal;

    mockApi(
        "GET /api/v1/movies/9404",
        ({ init }) =>
            new Promise((resolve) => {
                detailSignal = init.signal;
                resolveDetails = resolve;
            })
    );

    renderResults([film(9404, { description: "Описание 9404" })]);

    const card = document.querySelector(
        "#movie-grid .movie-card[href='#/movie/9404']"
    );

    card.click();
    await waitFor(() => document.querySelector("#film-preview"));
    await waitFor(() => detailSignal);
    assert.equal(detailSignal.aborted, false);

    await openHash("#/profile");
    await waitFor(
        () =>
            app.currentRoute().kind === "profile" &&
            document.querySelector(".account")
    );

    assert.equal(detailSignal.aborted, true);
    assert.equal(document.querySelector("#film-preview"), null);
    assert.equal(card.getAttribute("aria-expanded"), "false");
    assert.equal(card.getAttribute("aria-controls"), null);

    resolveDetails(
        json(200, {
            data: film(9404, { short_description: "Поздние детали" }),
        })
    );
    await flush(20);

    assert.equal(app.currentRoute().kind, "profile");
    assert.equal(document.querySelector("#film-preview"), null);
    assert.equal(
        document.querySelector("#main-content").textContent.includes(
            "Поздние детали"
        ),
        false
    );

    await openHash("#/");
    await waitFor(
        () =>
            app.currentRoute().kind === "catalog" &&
            document.querySelector("#movie-grid") &&
            document.querySelector("#result-count")?.textContent !== "Загрузка…"
    );
});

test("a superseded preview response cannot repaint the newest open panel", async () => {
    await resetCatalogCards();

    const pending = new Map();

    for (const id of [9405, 9406]) {
        mockApi(
            `GET /api/v1/movies/${id}`,
            ({ init }) =>
                new Promise((resolve) => {
                    pending.set(id, { resolve, signal: init.signal });
                })
        );
    }

    renderResults([
        film(9405, { description: "Описание первой карточки" }),
        film(9406, { description: "Описание второй карточки" }),
    ]);

    const first = document.querySelector(
        "#movie-grid .movie-card[href='#/movie/9405']"
    );
    const second = document.querySelector(
        "#movie-grid .movie-card[href='#/movie/9406']"
    );

    first.click();
    await waitFor(
        () => pending.has(9405) && document.querySelector("#film-preview")
    );

    second.click();

    const panel = await waitFor(() => {
        const current = document.querySelector("#film-preview");

        return current &&
            current.querySelector("h2").textContent === "Фильм 9406"
            ? current
            : null;
    });
    const details = panel.querySelector(".film-preview-details");

    assert.equal(pending.get(9405).signal.aborted, true);
    assert.equal(first.getAttribute("aria-expanded"), "false");

    pending.get(9405).resolve(
        json(200, {
            data: {
                id: 9405,
                name: "Фильм 9405",
                year: 1999,
                short_description: "Поздний ответ первой карточки",
            },
        })
    );
    await flush(20);

    assert.equal(document.querySelector("#film-preview"), panel);
    assert.match(panel.querySelector("h2").textContent, /Фильм 9406/);
    assert.doesNotMatch(details.textContent, /Поздний ответ первой карточки/);
    assert.doesNotMatch(details.textContent, /1999/);

    pending.get(9406).resolve(
        json(200, {
            data: {
                id: 9406,
                name: "Фильм 9406",
                year: 2020,
                short_description: "Ответ второй карточки",
            },
        })
    );
    await waitFor(() => details.textContent.includes("Ответ второй карточки"));

    assert.match(details.textContent, /2020/);

    window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));

    await waitFor(() => !document.querySelector("#film-preview"));
});

test("a response for a detached result card cannot repaint the current catalog", async () => {
    await resetCatalogCards();

    let resolveStale;
    let staleSignal;

    mockApi(
        "GET /api/v1/movies/9407",
        ({ init }) =>
            new Promise((resolve) => {
                staleSignal = init.signal;
                resolveStale = resolve;
            })
    );

    renderResults([
        film(9407, { description: "Описание старой карточки" }),
    ]);

    const staleCard = document.querySelector(
        "#movie-grid .movie-card[href='#/movie/9407']"
    );

    staleCard.click();

    const stalePanel = await waitFor(() =>
        document.querySelector("#film-preview")
    );

    assert.equal(staleSignal?.aborted, false);

    renderResults([
        film(9408, { description: "Описание новой карточки" }),
    ]);

    assert.equal(staleCard.isConnected, false);
    assert.equal(stalePanel.isConnected, false);
    assert.equal(document.querySelector("#film-preview"), null);

    const liveCard = document.querySelector(
        "#movie-grid .movie-card[href='#/movie/9408']"
    );

    assert.ok(liveCard);
    assert.equal(liveCard.getAttribute("aria-expanded"), "false");

    resolveStale(
        json(200, {
            data: {
                id: 9407,
                name: "Фильм 9407",
                short_description: "Поздний ответ удалённой карточки",
            },
        })
    );
    await flush(20);

    assert.equal(document.querySelector("#film-preview"), null);
    assert.equal(
        document.querySelector("#movie-grid .movie-card[href='#/movie/9407']"),
        null
    );
    assert.equal(
        document
            .querySelector("#movie-grid")
            .textContent.includes("Поздний ответ удалённой карточки"),
        false
    );
    assert.equal(
        document.querySelector("#movie-grid .movie-card[href='#/movie/9408']"),
        liveCard
    );
    assert.equal(liveCard.getAttribute("aria-expanded"), "false");

    await resetCatalogCards();
});
