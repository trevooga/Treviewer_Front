"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { app, document, json, mockApi, resetApi, waitFor } = require("./setup");

test.beforeEach(() => {
    resetApi();
    document.querySelector("#modal-root").replaceChildren();
    document.querySelector("#toast-region").replaceChildren();
});

test("player opens kinodivbox iframe in a modal", async () => {
    mockApi("GET /api/v1/movies/258687/player", () =>
        json(200, { data: { movie_id: 258687, player_url: "https://kinodivbox.github.io/iframe?id=258687" } })
    );

    await app.openPlayer({ id: 258687, name: "Интерстеллар" });

    const iframe = await waitFor(() => document.querySelector("#modal-root iframe"));
    assert.equal(iframe.getAttribute("src"), "https://kinodivbox.github.io/iframe?id=258687");
    assert.ok(iframe.hasAttribute("allowfullscreen"));
    assert.ok(document.querySelector("#modal-root").textContent.includes("Интерстеллар"));
});

test("player rejects untrusted origin", async () => {
    mockApi("GET /api/v1/movies/1/player", () =>
        json(200, { data: { movie_id: 1, player_url: "https://evil.example/iframe?id=1" } })
    );

    await app.openPlayer({ id: 1, name: "x" });

    assert.equal(document.querySelector("#modal-root iframe"), null);
    assert.ok(document.querySelector("#toast-region").textContent.includes("недоверенного"));
});

test("player rejects invalid movie id", async () => {
    await app.openPlayer({ id: 0 });

    assert.equal(document.querySelector("#modal-root iframe"), null);
    assert.ok(document.querySelector("#toast-region").textContent.includes("Некорректный идентификатор"));
});
