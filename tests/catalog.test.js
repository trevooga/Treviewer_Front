"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { app, document, window, calls, json, mockApi, waitFor } = require("./setup");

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
