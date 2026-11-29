"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { app, ORIGIN, json, mockApi, resetApi, calls } = require("./setup");

test.beforeEach(() => {
    resetApi();
    app.state.user = null;
});

test("api unwraps data and calls the configured origin", async () => {
    mockApi("GET /api/v1/movies/258687/player", () =>
        json(200, { data: { movie_id: 258687, player_url: "https://kinodivbox.github.io/iframe?id=258687" } })
    );

    const data = await app.api("/api/v1/movies/258687/player", { auth: false });

    assert.equal(data.player_url, "https://kinodivbox.github.io/iframe?id=258687");
    assert.equal(calls.at(-1).url.origin, ORIGIN);
});

test("api sends session cookie, CSRF header and JSON body", async () => {
    let seen;
    mockApi("PUT /api/v1/me/marks/1", ({ init }) => {
        seen = init;
        return new Response(null, { status: 204 });
    });

    app.state.user = { id: 1, display_name: "Тест", avatar_url: "" };
    const data = await app.api("/api/v1/me/marks/1", { method: "PUT", body: { mark: 9 } });

    assert.equal(data, null);
    assert.equal(seen.headers.get("Authorization"), null);
    assert.equal(seen.headers.get("X-Requested-With"), "treviewer");
    assert.equal(seen.credentials, "same-origin");
    assert.equal(seen.headers.get("Content-Type"), "application/json");
    assert.equal(seen.body, JSON.stringify({ mark: 9 }));
});

test("api keeps cookies same-origin and skips sign-out logic when auth is false", async () => {
    let seen;
    mockApi("GET /api/v1/movies/1", ({ init }) => {
        seen = init;
        return json(200, { data: { id: 1 } });
    });

    app.state.user = { id: 1, display_name: "Тест", avatar_url: "" };
    await app.api("/api/v1/movies/1", { auth: false });

    assert.equal(seen.credentials, "same-origin");
});

test("a delayed session restore cannot replace or clear a newer login", async () => {
    const responses = [
        json(404, { error: { code: "NOT_FOUND" } }),
        json(401, { error: { code: "UNAUTHORIZED" } }),
        json(200, { data: { id: 1, display_name: "Старый пользователь" } }),
    ];

    for (const response of responses) {
        let respond;
        mockApi("GET /api/v1/me", () => new Promise((resolve) => { respond = resolve; }));

        const restore = app.restoreSession();
        app.setSession({ id: 2, display_name: "Новый пользователь" });
        respond(response);
        await restore;

        assert.equal(app.state.user?.id, 2, `stale status ${response.status}`);
    }
    assert.equal(calls.some(({ key }) => key === "POST /api/v1/auth/logout"), false);
});

test("api turns error payload into ApiError", async () => {
    mockApi("GET /api/v1/movies/0", () =>
        json(400, { error: { code: "INVALID_MOVIE_ID", message: "Movie ID must be a positive integer" } })
    );

    await assert.rejects(app.api("/api/v1/movies/0", { auth: false }), (error) => {
        assert.ok(error instanceof app.ApiError);
        assert.equal(error.message, "Movie ID must be a positive integer");
        return true;
    });
});

test("api uses friendly fallback for 429 without body", async () => {
    mockApi("GET /api/v1/movies/search", () => new Response("", { status: 429 }));

    await assert.rejects(app.api("/api/v1/movies/search", { auth: false }), /Слишком много запросов/);
});

test("api reports invalid JSON", async () => {
    mockApi("GET /health", () => new Response("<html>", { status: 200 }));

    await assert.rejects(app.api("/health", { auth: false }), /некорректный ответ/);
});

test("api reports network failures", async () => {
    mockApi("GET /health", () => {
        throw new TypeError("Failed to fetch");
    });

    await assert.rejects(app.api("/health", { auth: false }), /Не удалось связаться с API/);
});

test("fetchMovies skips invalid ids and failed requests", async () => {
    mockApi("GET /api/v1/movies/1", () => json(200, { data: { id: 1, name: "One" } }));
    mockApi("GET /api/v1/movies/2", () => json(502, { error: { message: "down" } }));

    const movies = await app.fetchMovies([1, 2, 0, "bad"]);

    assert.deepEqual(movies.map((m) => m.name), ["One"]);
});
