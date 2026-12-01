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
