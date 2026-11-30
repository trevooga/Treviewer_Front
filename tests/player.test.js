"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { app, document, json, mockApi, resetApi, waitFor } = require("./setup");

test.beforeEach(() => {
    resetApi();
});

test("player section embeds kinodivbox iframe without any click", async () => {
    mockApi("GET /api/v1/movies/258687/player", () =>
        json(200, { data: { movie_id: 258687, player_url: "https://kinodivbox.github.io/iframe?id=258687" } })
    );

    const section = app.createPlayerSection({ id: 258687, name: "Интерстеллар" });
    document.body.append(section);

    const iframe = await waitFor(() => section.querySelector("iframe"));
    assert.equal(iframe.getAttribute("src"), "https://kinodivbox.github.io/iframe?id=258687");
    assert.ok(iframe.hasAttribute("allowfullscreen"));
    assert.equal(iframe.hasAttribute("scrolling"), false);
    assert.equal(iframe.getAttribute("title"), "Плеер: Интерстеллар");
    assert.ok(!section.querySelector(".player-shell").classList.contains("loading"));
    section.remove();
});

test("player section rejects untrusted origin", async () => {
    mockApi("GET /api/v1/movies/1/player", () =>
        json(200, { data: { movie_id: 1, player_url: "https://evil.example/iframe?id=1" } })
    );

    const section = app.createPlayerSection({ id: 1, name: "x" });
    document.body.append(section);

    await waitFor(() => section.textContent.includes("недоверенного"));
    assert.equal(section.querySelector("iframe"), null);
    section.remove();
});

test("player section reports invalid movie id", async () => {
    const section = app.createPlayerSection({ id: 0 });
    document.body.append(section);

    await waitFor(() => section.textContent.includes("Некорректный идентификатор"));
    assert.equal(section.querySelector("iframe"), null);
    section.remove();
});

test("player section shows API failure", async () => {
    mockApi("GET /api/v1/movies/5/player", () => json(502, { error: { message: "Плеер недоступен" } }));

    const section = app.createPlayerSection({ id: 5, name: "x" });
    document.body.append(section);

    await waitFor(() => section.textContent.includes("Плеер недоступен"));
    section.remove();
});
