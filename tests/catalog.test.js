"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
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
