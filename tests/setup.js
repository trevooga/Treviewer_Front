"use strict";

/*
 * Поднимает jsdom с разметкой index.html, подменяет fetch и загружает
 * настоящие config.js, feature-модули и app.js в порядке index.html.
 * Используется всеми тестами.
 */

const fs = require("node:fs");
const path = require("node:path");
const { JSDOM } = require("jsdom");

const ROOT = path.join(__dirname, "..");
const ORIGIN = "http://localhost:4173";

const routes = new Map();
const calls = [];

function json(status, body) {
    return new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
    });
}

/** Регистрирует ответ мок-API: key = "GET /api/v1/..." (без query). */
function mockApi(key, handler) {
    routes.set(key, handler);
}

function resetApi() {
    routes.clear();
    calls.length = 0;

    mockApi("GET /health", () => json(200, { data: { status: "ok" } }));
    mockApi("GET /api/v1/movies/search", () =>
        json(200, { data: { docs: [], total: 0, page: 1, limit: 20, total_pages: 0 } })
    );
}

async function fakeFetch(input, init = {}) {
    const url = new URL(String(input));
    const method = (init.method || "GET").toUpperCase();
    const key = `${method} ${url.pathname}`;

    calls.push({ key, url, init });

    const handler = routes.get(key);

    if (!handler) {
        return json(404, { error: { code: "NOT_FOUND", message: `no mock for ${key}` } });
    }

    return handler({ url, init });
}

const html = fs
    .readFileSync(path.join(ROOT, "index.html"), "utf8")
    .replace(/<script[^>]*><\/script>/g, "");

const dom = new JSDOM(html, { url: `${ORIGIN}/`, pretendToBeVisual: true });
const { window } = dom;

window.scrollTo = () => {};
window.fetch = fakeFetch;

Object.assign(globalThis, {
    window,
    document: window.document,
    location: window.location,
    sessionStorage: window.sessionStorage,
    localStorage: window.localStorage,
    fetch: fakeFetch,
    Node: window.Node,
    HTMLElement: window.HTMLElement,
    Event: window.Event,
});

resetApi();

// Keep this sequence identical to the <script> order in index.html. In
// particular, auth.js, comments.js, player.js, account-tabs.js,
// account-shell.js, genre-collections.js, catalog-controls.js,
// catalog-page.js, catalog-search.js, catalog-cards.js, movie-detail.js,
// social-state.js, movie-page.js, and modal-ui.js must register their features
// before app.js runs initFeatures(), so the real #auth-button -> openAuthModal ->
// ext.auth.open path sees ext.auth, renderMovie sees ext.comments, the movie
// page sees ext.player, the app/profile tab callbacks see ext.accountTabs, the
// account route/tab dispatch sees ext.accountShell, the collection routes
// delegate to ext.genreCollections, the catalog search/filter controls
// delegate to ext.catalogControls, the catalog page composition delegates to
// ext.catalogPage, the catalog search execution delegates to ext.catalogSearch,
// the catalog card/poster/preview helpers delegate to ext.catalogCards, the
// movie-detail hero/people/mark builders delegate to ext.movieDetail, the
// favorite/mark state and request handlers delegate to ext.socialState, the
// movie route page loading/composition delegates to ext.moviePage, and the
// modal open/close/confirm mechanics delegate to ext.modalUI.
require(path.join(ROOT, "config.js"));
globalThis.TreviewerCrypto = require(path.join(ROOT, "crypto.js"));
require(path.join(ROOT, "profile.js"));
require(path.join(ROOT, "messenger.js"));
require(path.join(ROOT, "auth.js"));
require(path.join(ROOT, "comments.js"));
require(path.join(ROOT, "player.js"));
require(path.join(ROOT, "account-tabs.js"));
require(path.join(ROOT, "account-shell.js"));
require(path.join(ROOT, "genre-collections.js"));
require(path.join(ROOT, "catalog-controls.js"));
require(path.join(ROOT, "catalog-page.js"));
require(path.join(ROOT, "catalog-search.js"));
require(path.join(ROOT, "catalog-cards.js"));
require(path.join(ROOT, "movie-detail.js"));
require(path.join(ROOT, "social-state.js"));
require(path.join(ROOT, "movie-page.js"));
require(path.join(ROOT, "modal-ui.js"));
const app = require(path.join(ROOT, "app.js"));

/** Ждёт, пока завершатся промисы и таймеры нулевой длительности. */
function flush(ms = 0) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(check, timeoutMs = 2000) {
    const started = Date.now();

    while (Date.now() - started < timeoutMs) {
        const result = check();

        if (result) {
            return result;
        }

        await flush(5);
    }

    throw new Error("waitFor: condition not met");
}

module.exports = {
    app,
    window,
    document: window.document,
    ORIGIN,
    json,
    mockApi,
    resetApi,
    calls,
    flush,
    waitFor,
};
