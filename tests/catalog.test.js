"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { app, document, window, calls, json, mockApi, resetApi, flush, waitFor } = require("./setup");

const ROOT = path.join(__dirname, "..");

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

test("collection rendering preserves provider order, caps at 100 and adds no pagination", async () => {
    resetApi();
    await openCollections();

    const docs = Array.from({ length: 105 }, (_, index) => film(5000 + index, { year: 2000 }));
    docs.splice(3, 0, film(5000));

    mockApi("GET /api/v1/movies/collections", () =>
        collectionResponse(docs, { total: 200, page: 2, total_pages: 3 })
    );

    genreButton("драма").click();

    await waitFor(() => document.querySelectorAll("#movie-grid .movie-card").length === 100);

    const cards = [...document.querySelectorAll("#movie-grid .movie-card")];

    assert.equal(cards.length, 100);
    assert.deepEqual(
        cards.slice(0, 4).map((card) => card.getAttribute("href")),
        ["#/movie/5000", "#/movie/5001", "#/movie/5002", "#/movie/5003"]
    );
    assert.equal(cards[cards.length - 1].getAttribute("href"), "#/movie/5099");
    assert.equal(document.querySelector("#pagination"), null);
    assert.equal(document.querySelector("#result-count").textContent, "100 фильмов");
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

function readProjectFile(relativePath) {
    return fs.readFileSync(path.join(ROOT, relativePath), "utf8");
}

function countToken(tokens, token) {
    return tokens.filter((item) => item === token).length;
}

function htmlScriptEntries(source) {
    return [...source.matchAll(/<script\b([^>]*)>\s*<\/script>/gi)].map(
        (match) => {
            const attrs = match[1];
            const src = /\bsrc\s*=\s*"([^"]+)"/i.exec(attrs);

            return { src: src ? src[1] : "", attrs };
        }
    );
}

function testLoaderEntries(source) {
    return [
        ...source.matchAll(
            /require\(\s*path\.join\(\s*ROOT\s*,\s*"([^"]+\.js)"\s*\)\s*\)/g
        ),
    ].map((match) => match[1]);
}

function nodeCheckTargets(command) {
    const tokens = command.split(/\s+/);

    return tokens
        .map((token, index) => (token === "--check" ? tokens[index + 1] : null))
        .filter(Boolean);
}

function coverageIncludes(command) {
    return command
        .split(/\s+/)
        .filter((token) => token.startsWith("--test-coverage-include="))
        .map((token) => token.slice("--test-coverage-include=".length));
}

function dockerCopyInstructions(source) {
    const instructions = [];
    let current = "";

    for (const line of source.split(/\r?\n/)) {
        const trimmed = line.trim();

        if (!current && !/^COPY\b/i.test(trimmed)) {
            continue;
        }

        current = current ? `${current} ${trimmed}` : trimmed;

        if (current.endsWith("\\")) {
            current = current.slice(0, -1).trimEnd();
            continue;
        }

        instructions.push(current);
        current = "";
    }

    if (current) {
        instructions.push(current);
    }

    return instructions;
}

function dockerStaticSources(source) {
    return dockerCopyInstructions(source)
        .map((instruction) => {
            const tokens = instruction.split(/\s+/);
            const destination = tokens.at(-1);
            const sources = tokens
                .slice(1, -1)
                .filter((token) => !token.startsWith("--"));

            return { destination, sources };
        })
        .filter(({ destination }) =>
            /^\/usr\/share\/nginx\/html\/?$/.test(destination)
        )
        .flatMap(({ sources }) => sources);
}

function releaseStaticArchives(source) {
    const archives = [];

    for (const line of source.split(/\r?\n/)) {
        const tokens = line.trim().split(/\s+/);
        const tarIndex = tokens.indexOf("tar");

        if (tarIndex === -1 || tokens[tarIndex + 1] !== "-czf") {
            continue;
        }

        const archive = tokens[tarIndex + 2] || "";

        if (!archive.includes("static")) {
            continue;
        }

        archives.push({
            archive,
            sources: tokens.slice(tarIndex + 3).filter(Boolean),
        });
    }

    return archives;
}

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

test("genre-collections.js is packaged and loaded exactly once after dependencies and before app.js", () => {
    const featureScripts = [
        "profile.js",
        "messenger.js",
        "auth.js",
        "comments.js",
        "player.js",
        "account-tabs.js",
        "account-shell.js",
        "genre-collections.js",
    ];

    const scripts = htmlScriptEntries(readProjectFile("index.html")).filter(
        ({ src }) => src
    );
    const scriptSources = scripts.map(({ src }) => src);
    const genreIndex = scriptSources.indexOf("genre-collections.js");
    const appIndex = scriptSources.indexOf("app.js");

    assert.equal(countToken(scriptSources, "genre-collections.js"), 1);
    assert.ok(
        genreIndex > scriptSources.indexOf("account-shell.js"),
        "genre-collections.js must load after account-shell.js in index.html"
    );
    assert.ok(
        appIndex > genreIndex,
        "genre-collections.js must load before app.js in index.html"
    );
    for (const script of scripts) {
        assert.match(
            script.attrs,
            /\bdefer\b/i,
            `${script.src} must stay deferred`
        );
    }
    for (const name of featureScripts) {
        assert.equal(
            countToken(scriptSources, name),
            1,
            `${name} must load exactly once in index.html`
        );
        assert.ok(
            scriptSources.indexOf(name) < appIndex,
            `${name} must load before app.js in index.html`
        );
    }
    for (let index = 1; index < featureScripts.length; index += 1) {
        assert.ok(
            scriptSources.indexOf(featureScripts[index - 1]) <
                scriptSources.indexOf(featureScripts[index]),
            `${featureScripts[index]} must load after ${featureScripts[index - 1]} in index.html`
        );
    }

    const loaded = testLoaderEntries(readProjectFile("tests/setup.js"));
    const loadedGenreIndex = loaded.indexOf("genre-collections.js");
    const loadedAppIndex = loaded.indexOf("app.js");

    assert.equal(countToken(loaded, "genre-collections.js"), 1);
    assert.ok(
        loadedGenreIndex > loaded.indexOf("account-shell.js"),
        "genre-collections.js must load after account-shell.js in the test harness"
    );
    assert.ok(
        loadedAppIndex > loadedGenreIndex,
        "genre-collections.js must load before app.js in the test harness"
    );
    for (const name of featureScripts) {
        assert.equal(
            countToken(loaded, name),
            1,
            `${name} must load exactly once in the test harness`
        );
        assert.ok(
            loaded.indexOf(name) < loadedAppIndex,
            `${name} must load before app.js in the test harness`
        );
    }
    for (let index = 1; index < featureScripts.length; index += 1) {
        assert.ok(
            loaded.indexOf(featureScripts[index - 1]) <
                loaded.indexOf(featureScripts[index]),
            `${featureScripts[index]} must load after ${featureScripts[index - 1]} in the test harness`
        );
    }

    const scriptsPackage = JSON.parse(readProjectFile("package.json")).scripts;
    const lintTargets = nodeCheckTargets(scriptsPackage.lint);
    const coverageTargets = coverageIncludes(scriptsPackage.coverage);

    assert.equal(countToken(lintTargets, "genre-collections.js"), 1);
    assert.equal(countToken(coverageTargets, "genre-collections.js"), 1);

    for (const name of featureScripts) {
        assert.equal(
            countToken(lintTargets, name),
            1,
            `${name} must appear exactly once in lint`
        );
        assert.equal(
            countToken(coverageTargets, name),
            1,
            `${name} must appear exactly once in coverage`
        );
    }

    const dockerSources = dockerStaticSources(readProjectFile("Dockerfile"));
    const releaseArchives = releaseStaticArchives(
        readProjectFile(".github/workflows/release.yml")
    );

    assert.equal(countToken(dockerSources, "genre-collections.js"), 1);
    assert.ok(dockerSources.includes("app.js"));
    assert.equal(
        releaseArchives.length,
        1,
        "expected one static release archive command"
    );
    assert.equal(
        countToken(releaseArchives[0].sources, "genre-collections.js"),
        1
    );
    assert.ok(releaseArchives[0].sources.includes("app.js"));

    for (const name of featureScripts) {
        assert.equal(
            countToken(dockerSources, name),
            1,
            `${name} must appear exactly once in the Docker static COPY list`
        );
        assert.equal(
            countToken(releaseArchives[0].sources, name),
            1,
            `${name} must appear exactly once in the release static archive`
        );
    }
});
