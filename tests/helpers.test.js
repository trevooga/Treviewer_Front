"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { app, ORIGIN, window } = require("./setup");

test("config uses the page origin and kinodivbox as trusted player", () => {
    assert.equal(app.CONFIG.apiBaseUrl, ORIGIN);
    assert.deepEqual(app.CONFIG.trustedPlayerOrigins, ["https://kinodivbox.github.io"]);
    assert.ok(app.CONFIG.filterOptions.genres.includes("драма"));
});

test("validateConfig rejects missing or non-http config", () => {
    assert.throws(() => app.validateConfig(null), /config\.js/);
    assert.throws(() => app.validateConfig({ apiBaseUrl: "ftp://example.com" }), /HTTP/);
});

test("validateConfig clamps numeric settings", () => {
    const cfg = app.validateConfig({
        apiBaseUrl: "https://api.example.com/some/path",
        requestTimeoutMs: 1,
        pageSize: 500,
        searchDebounceMs: "bad",
    });

    assert.equal(cfg.apiBaseUrl, "https://api.example.com");
    assert.equal(cfg.requestTimeoutMs, 12000);
    assert.equal(cfg.pageSize, 20);
    assert.equal(cfg.searchDebounceMs, 450);
    assert.deepEqual(cfg.trustedPlayerOrigins, []);
});

test("isPositiveID", () => {
    for (const ok of [1, "258687", 9007199254740991]) {
        assert.equal(app.isPositiveID(ok), true, String(ok));
    }
    for (const bad of [0, -1, "abc", 1.5, null, undefined, 9007199254740992]) {
        assert.equal(app.isPositiveID(bad), false, String(bad));
    }
});

test("cleanText strips control chars, collapses spaces and truncates", () => {
    assert.equal(app.cleanText("  a\u0000b \n\t c  "), "a b c");
    assert.equal(app.cleanText(null), "");
    assert.equal(app.cleanText("abcdef", 3), "abc");
});

test("cleanSearchInput keeps spaces but drops control chars", () => {
    assert.equal(app.cleanSearchInput("Интер\u0007стеллар "), "Интерстеллар ");
    assert.equal(app.cleanSearchInput("x".repeat(500)).length, 120);
});

test("utf8Length counts bytes", () => {
    assert.equal(app.utf8Length("abc"), 3);
    assert.equal(app.utf8Length("я"), 2);
});

test("validHttpUrl accepts only http(s)", () => {
    assert.equal(app.validHttpUrl("https://kinodivbox.github.io/iframe?id=1").origin, "https://kinodivbox.github.io");
    assert.equal(app.validHttpUrl("javascript:alert(1)"), null);
    assert.equal(app.validHttpUrl("not a url"), null);
});

test("clampInt", () => {
    assert.equal(app.clampInt("5", 1, 10, 7), 5);
    assert.equal(app.clampInt(50, 1, 10, 7), 7);
    assert.equal(app.clampInt("x", 1, 10, 7), 7);
});

test("currentRoute and titleForRoute", () => {
    const cases = [
        ["#/movie/258687", { kind: "movie", id: 258687 }, "Фильм — treviewer"],
        ["#/favorites", { kind: "favorites" }, "Моё кино — treviewer"],
        ["#/profile", { kind: "profile" }, "Профиль — treviewer"],
        ["#/movie/0", { kind: "catalog" }, "treviewer — кино, которое остаётся с тобой"],
        ["", { kind: "catalog" }, "treviewer — кино, которое остаётся с тобой"],
    ];

    for (const [hash, route, title] of cases) {
        window.history.replaceState(null, "", `/${hash}`);
        assert.deepEqual(app.currentRoute(), route, hash);
        assert.equal(app.titleForRoute(route), title);
    }

    window.history.replaceState(null, "", "/");
});

test("readableType, formatNumber, pluralFilms", () => {
    assert.equal(app.readableType("anime"), "Аниме");
    assert.equal(app.readableType("unknown"), "");
    assert.equal(app.formatNumber(1234567).replace(/\s/g, " "), "1 234 567");
    assert.equal(app.pluralFilms(1), "фильм");
    assert.equal(app.pluralFilms(3), "фильма");
    assert.equal(app.pluralFilms(11), "фильмов");
    assert.equal(app.pluralFilms(25), "фильмов");
});

test("readApiError", () => {
    assert.equal(app.readApiError(new app.ApiError("boom")), "boom");
    assert.equal(app.readApiError(new Error("x")), "Операция не выполнена.");
    assert.equal(app.readApiError(new Error("x"), "fallback"), "fallback");
});

test("validateComment", () => {
    assert.equal(app.validateComment("ok"), true);
    assert.equal(app.validateComment(""), false);
    assert.equal(app.validateComment("я".repeat(301)), false);
});

test("validateSearchFilters", () => {
    const original = { ...app.state.filters };

    Object.assign(app.state.filters, { yearFrom: "2020", yearTo: "2010", ratingFrom: "", ratingTo: "" });
    assert.throws(() => app.validateSearchFilters(), /годов/);

    Object.assign(app.state.filters, { yearFrom: "", yearTo: "", ratingFrom: "11", ratingTo: "" });
    assert.throws(() => app.validateSearchFilters(), /рейтинга/);

    Object.assign(app.state.filters, { yearFrom: "2010", yearTo: "2020", ratingFrom: "7", ratingTo: "10" });
    assert.doesNotThrow(() => app.validateSearchFilters());

    Object.assign(app.state.filters, original);
});
