"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { app, document, json, mockApi, resetApi, waitFor, flush } = require("./setup");

const MOVIES = {
    258687: { id: 258687, name: "Интерстеллар", year: 2014, type: "movie", rating: { kp: 8.7 } },
    535341: { id: 535341, name: "1+1", year: 2011, type: "movie", rating: { kp: 8.8 } },
};

function mockMovies() {
    for (const [id, movie] of Object.entries(MOVIES)) {
        mockApi("GET /api/v1/movies/" + id, () => json(200, { data: movie }));
    }
}

// Вкладки ищут свои контейнеры через document, поэтому target подключается к DOM.
function mountTarget() {
    const target = document.createElement("div");
    document.body.append(target);
    return target;
}

test.beforeEach(async () => {
    resetApi();
    mockMovies();
    app.state.user = { id: 1, display_name: "Тест", avatar_url: "" };
    await flush(10);
});

test("favorites tab renders movie cards with titles, not ids", async () => {
    mockApi("GET /api/v1/me/favorites", () => json(200, { data: [535341, 258687] }));

    const target = mountTarget();
    await app.renderFavoritesTab(target);

    const text = target.textContent;
    assert.ok(text.includes("Интерстеллар"), text);
    assert.ok(text.includes("1+1"), text);
    assert.ok(!text.includes("#258687"), text);

    const links = [...target.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    assert.ok(links.includes("#/movie/258687"), links.join(","));
    assert.deepEqual([...app.state.favorites].sort(), [258687, 535341]);

    target.remove();
});

test("favorites tab shows empty state", async () => {
    mockApi("GET /api/v1/me/favorites", () => json(200, { data: [] }));

    const target = mountTarget();
    await app.renderFavoritesTab(target);

    assert.ok(target.textContent.includes("В избранном пока пусто"));
    target.remove();
});

test("favorites tab shows API error", async () => {
    mockApi("GET /api/v1/me/favorites", () => json(500, { error: { message: "Internal server error" } }));

    const target = mountTarget();
    await app.renderFavoritesTab(target);

    assert.ok(target.textContent.includes("Internal server error"));
    target.remove();
});

test("marks tab shows titles and removes a mark without duplicating the header", async () => {
    let marks = [{ art_id: 258687, mark: 9 }];

    mockApi("GET /api/v1/me/marks", () => json(200, { data: marks }));
    mockApi("DELETE /api/v1/me/marks/258687", () => {
        marks = [];
        return new Response(null, { status: 204 });
    });

    const target = mountTarget();
    await app.renderMarksTab(target);

    assert.ok(target.textContent.includes("Интерстеллар"), target.textContent);
    assert.ok(target.textContent.includes("9/10"));
    assert.ok(!target.textContent.includes("Фильм #"));

    const remove = [...target.querySelectorAll("button")].find((b) => b.textContent === "Убрать");
    remove.click();

    await waitFor(() => target.textContent.includes("Вы ещё не оценили"));
    assert.equal(target.querySelectorAll("h2").length, 1);
    target.remove();
});

test("marks tab falls back to id when movie cannot be loaded", async () => {
    mockApi("GET /api/v1/me/marks", () => json(200, { data: [{ art_id: 999, mark: 5 }] }));

    const target = mountTarget();
    await app.renderMarksTab(target);

    assert.ok(target.textContent.includes("Фильм #999"));
    target.remove();
});
