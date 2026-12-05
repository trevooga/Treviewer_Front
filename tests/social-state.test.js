"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    app,
    window,
    document,
    json,
    mockApi,
    resetApi,
    calls,
    flush,
    waitFor,
} = require("./setup");

const AUTH_PROMPT = "Для этого действия нужно войти в аккаунт.";
const FAVORITES_PUT = "Добавлено в избранное.";
const FAVORITES_DELETE = "Удалено из избранного.";
const MARK_SUCCESS = "Оценка сохранена.";

function featureFactoriesNamed(name) {
    const features = globalThis.TREVIEWER_FEATURES;

    assert.ok(
        Array.isArray(features) && features.length > 0,
        "no TREVIEWER_FEATURES were registered"
    );

    const pattern = new RegExp(`\\bname:\\s*["']${name}["']`);

    return features.filter((factory) => pattern.test(String(factory)));
}

function testNode(tag, options = {}) {
    const element = document.createElement(tag);

    if (options.className) {
        element.className = options.className;
    }

    if (options.text !== undefined) {
        element.textContent = String(options.text);
    }

    for (const [name, value] of Object.entries(options.attrs || {})) {
        element.setAttribute(name, value);
    }

    return element;
}

function lastCall(key) {
    return [...calls].reverse().find((call) => call.key === key);
}

function socialCalls(prefix) {
    return calls.filter((call) => call.key.startsWith(prefix));
}

function toastRegion() {
    return document.getElementById("toast-region");
}

function lastToast() {
    return toastRegion().lastElementChild;
}

function closeModals() {
    const modalRoot = document.getElementById("modal-root");

    if (modalRoot?.firstElementChild) {
        window.dispatchEvent(
            new window.KeyboardEvent("keydown", { key: "Escape" })
        );
    }
}

function setRoute(hash) {
    window.history.replaceState(null, "", `/${hash}`);
    window.dispatchEvent(
        new window.Event("hashchange", {
            bubbles: true,
        })
    );
}

function resetState() {
    app.state.user = null;
    app.state.favorites.clear();
    app.state.marks.clear();
    toastRegion().replaceChildren();
    document.getElementById("main-content").replaceChildren();
    window.localStorage.removeItem("treviewer.user");
}

test.beforeEach(async () => {
    resetApi();
    closeModals();
    resetState();
    setRoute("#/");
    await flush(10);
});

test("socialState registers exactly once and all four app adapters delegate", async () => {
    const matches = featureFactoriesNamed("socialState");

    assert.equal(matches.length, 1, "socialState must register exactly once");
    assert.ok(app.ext.socialState, "socialState feature is missing from ext");
    assert.equal(app.ext.socialState.name, "socialState");

    for (const method of [
        "refreshSocialState",
        "toggleFavorite",
        "isValidMark",
        "setMark",
    ]) {
        assert.equal(
            typeof app.ext.socialState[method],
            "function",
            `socialState.${method} must be a function`
        );
    }

    const social = app.ext.socialState;
    const original = {
        refreshSocialState: social.refreshSocialState,
        toggleFavorite: social.toggleFavorite,
        isValidMark: social.isValidMark,
        setMark: social.setMark,
    };
    const seen = [];
    const sentinel = {};

    social.refreshSocialState = (...args) => {
        seen.push(["refreshSocialState", args]);
        return sentinel;
    };
    social.toggleFavorite = (id, actions) => {
        seen.push(["toggleFavorite", [id, actions]]);
        return sentinel;
    };
    social.isValidMark = (id, mark) => {
        seen.push(["isValidMark", [id, mark]]);
        return sentinel;
    };
    social.setMark = (id, mark) => {
        seen.push(["setMark", [id, mark]]);
        return sentinel;
    };

    try {
        const actions = { id: "favorite-actions" };

        assert.equal(await app.refreshSocialState(), sentinel);
        assert.equal(await app.toggleFavorite(7, actions), sentinel);
        assert.equal(app.isValidMark(7, 8), sentinel);
        assert.equal(await app.setMark(7, 8), sentinel);

        assert.deepEqual(seen, [
            ["refreshSocialState", []],
            ["toggleFavorite", [7, actions]],
            ["isValidMark", [7, 8]],
            ["setMark", [7, 8]],
        ]);
    } finally {
        social.refreshSocialState = original.refreshSocialState;
        social.toggleFavorite = original.toggleFavorite;
        social.isValidMark = original.isValidMark;
        social.setMark = original.setMark;
    }
});

test("signed-out refresh leaves state untouched and sends no social requests", async () => {
    app.state.user = null;
    app.state.favorites.add(11);
    app.state.marks.set(22, 9);

    const favorites = app.state.favorites;
    const marks = app.state.marks;

    await app.refreshSocialState();
    await flush(10);

    assert.equal(app.state.favorites, favorites);
    assert.equal(app.state.marks, marks);
    assert.deepEqual([...app.state.favorites], [11]);
    assert.deepEqual([...app.state.marks], [[22, 9]]);
    assert.equal(
        socialCalls("GET /api/v1/me/favorites").length,
        0,
        "a guest refresh must not request favorites"
    );
    assert.equal(
        socialCalls("GET /api/v1/me/marks").length,
        0,
        "a guest refresh must not request marks"
    );
});

test("signed-in refresh uses page size 50 and filters invalid records", async () => {
    app.state.user = { id: 1, display_name: "Тест", avatar_url: "" };

    mockApi("GET /api/v1/me/favorites", () =>
        json(200, {
            data: [1, "2", 0, -3, "abc", 4.5, null, 999],
        })
    );
    mockApi("GET /api/v1/me/marks", () =>
        json(200, {
            data: [
                { art_id: 1, mark: 5 },
                { art_id: "2", mark: "7" },
                { art_id: 3, mark: 0 },
                { art_id: 4, mark: 11 },
                { art_id: 0, mark: 5 },
                { art_id: 5, mark: "abc" },
                { art_id: 6 },
                { art_id: "x", mark: 5 },
                { art_id: 7, mark: 10.5 },
                { art_id: 8, mark: 1 },
            ],
        })
    );

    await app.refreshSocialState();

    assert.deepEqual(
        [...app.state.favorites].sort((left, right) => left - right),
        [1, 2, 999]
    );
    assert.deepEqual(
        [...app.state.marks.entries()].sort((left, right) => left[0] - right[0]),
        [
            [1, 5],
            [2, 7],
            [8, 1],
        ]
    );

    for (const [key, path] of [
        ["GET /api/v1/me/favorites", "/api/v1/me/favorites"],
        ["GET /api/v1/me/marks", "/api/v1/me/marks"],
    ]) {
        const request = lastCall(key);

        assert.ok(request, `${key} was not requested`);
        assert.equal(request.url.pathname, path);
        assert.equal(request.url.search, "?page=1&limit=50");
        assert.equal(request.url.searchParams.get("page"), "1");
        assert.equal(request.url.searchParams.get("limit"), "50");
    }

    mockApi("GET /api/v1/me/favorites", () => json(200, { data: { not: "a list" } }));
    mockApi("GET /api/v1/me/marks", () => json(200, { data: null }));

    await app.refreshSocialState();

    assert.equal(app.state.favorites.size, 0);
    assert.equal(app.state.marks.size, 0);
});

test("refresh suppresses 401 warnings and signs out, but logs other failures", async () => {
    const warnings = [];
    const originalWarn = console.warn;

    console.warn = (...args) => warnings.push(args);

    try {
        app.state.user = { id: 1, display_name: "Тест", avatar_url: "" };
        app.state.favorites.add(5);
        app.state.marks.set(5, 6);

        mockApi("GET /api/v1/me/favorites", () =>
            json(401, { error: { code: "UNAUTHORIZED", message: "Сессия закончилась." } })
        );
        mockApi("GET /api/v1/me/marks", () => json(200, { data: [] }));
        mockApi("POST /api/v1/auth/logout", () => json(204));

        await app.refreshSocialState();
        await flush(5);

        assert.equal(warnings.length, 0, "401 must not be logged as a warning");
        assert.equal(app.state.user, null, "401 must end the signed-in session");
        assert.equal(app.state.favorites.size, 0);
        assert.equal(app.state.marks.size, 0);

        warnings.length = 0;
        app.state.user = { id: 1, display_name: "Тест", avatar_url: "" };
        app.state.favorites.add(5);
        app.state.marks.set(5, 6);
        mockApi("GET /api/v1/me/favorites", () =>
            json(500, { error: { message: "Сервер недоступен." } })
        );

        await app.refreshSocialState();
        await flush(5);

        assert.equal(warnings.length, 1, "non-401 failures must still be logged");
        assert.equal(warnings[0][0], "Cannot load social data");
        assert.equal(warnings[0][1].status, 500);
        assert.equal(app.state.user?.id, 1);
        assert.equal(app.state.favorites.has(5), true);
        assert.equal(app.state.marks.get(5), 6);
    } finally {
        console.warn = originalWarn;
    }
});

test("favorite toggle sends PUT then DELETE and updates state, control and toasts", async () => {
    const id = 11;

    app.state.user = { id: 1, display_name: "Тест", avatar_url: "" };
    mockApi(`PUT /api/v1/me/favorites/${id}`, () => json(200, { data: {} }));
    mockApi(`DELETE /api/v1/me/favorites/${id}`, () => json(200, { data: {} }));

    const actions = testNode("div");
    const control = testNode("button", {
        className: "favorite-toggle",
        text: "♡ В избранное",
    });

    actions.append(control);

    await app.toggleFavorite(id, actions);

    assert.equal(app.state.favorites.has(id), true);
    assert.equal(control.textContent, "♥ В избранном");
    assert.equal(lastToast().textContent, FAVORITES_PUT);
    assert.ok(lastToast().classList.contains("success"));

    const put = lastCall(`PUT /api/v1/me/favorites/${id}`);

    assert.ok(put, "favorite PUT was not sent");
    assert.equal(put.url.pathname, `/api/v1/me/favorites/${id}`);
    assert.equal(put.init.method, "PUT");
    assert.equal(put.init.body, undefined);

    await app.toggleFavorite(id, actions);

    assert.equal(app.state.favorites.has(id), false);
    assert.equal(control.textContent, "♡ В избранное");
    assert.equal(lastToast().textContent, FAVORITES_DELETE);
    assert.ok(lastToast().classList.contains("success"));

    const remove = lastCall(`DELETE /api/v1/me/favorites/${id}`);

    assert.ok(remove, "favorite DELETE was not sent");
    assert.equal(remove.url.pathname, `/api/v1/me/favorites/${id}`);
    assert.equal(remove.init.method, "DELETE");
});

test("favorite API failure formats the toast and leaves the control recoverable", async () => {
    const id = 12;
    let fail = true;

    app.state.user = { id: 1, display_name: "Тест", avatar_url: "" };
    mockApi(`PUT /api/v1/me/favorites/${id}`, () =>
        fail
            ? json(409, { error: { message: "Фильм уже в избранном." } })
            : json(200, { data: {} })
    );

    const actions = testNode("div");
    const control = testNode("button", {
        className: "favorite-toggle",
        text: "♡ В избранное",
    });

    actions.append(control);

    await app.toggleFavorite(id, actions);

    assert.equal(lastToast().textContent, "Фильм уже в избранном.");
    assert.ok(lastToast().classList.contains("error"));
    assert.equal(app.state.favorites.has(id), false);
    assert.equal(control.textContent, "♡ В избранное");

    fail = false;
    await app.toggleFavorite(id, actions);

    assert.equal(app.state.favorites.has(id), true);
    assert.equal(control.textContent, "♥ В избранном");
    assert.equal(lastToast().textContent, FAVORITES_PUT);
    assert.ok(lastToast().classList.contains("success"));
});

test("favorite rejects invalid ids and prompts guests without a mutation", async () => {
    app.state.user = { id: 1, display_name: "Тест", avatar_url: "" };

    for (const id of [0, -1, 1.5, "abc", null, undefined]) {
        await app.toggleFavorite(id);
    }

    assert.equal(socialCalls("PUT /api/v1/me/favorites/").length, 0);
    assert.equal(socialCalls("DELETE /api/v1/me/favorites/").length, 0);
    assert.equal(toastRegion().childElementCount, 0);

    app.state.user = null;

    const id = 13;

    try {
        await app.toggleFavorite(id);
        await waitFor(() => document.getElementById("modal-root").firstElementChild);

        assert.equal(toastRegion().textContent, AUTH_PROMPT);
        assert.equal(
            socialCalls("PUT /api/v1/me/favorites/").length,
            0,
            "a guest favorite toggle must not reach the API"
        );
        assert.equal(socialCalls("DELETE /api/v1/me/favorites/").length, 0);
        assert.equal(app.state.favorites.has(id), false);
    } finally {
        closeModals();
    }
});

test("mark validation accepts only positive ids and integer scores from 1 to 10", () => {
    assert.equal(app.isValidMark(1, 1), true);
    assert.equal(app.isValidMark("7", 10), true);
    assert.equal(app.isValidMark(7, 7), true);

    for (const mark of [0, 11, -1, 1.5, "5", null, undefined, Number.NaN]) {
        assert.equal(app.isValidMark(7, mark), false, `mark ${String(mark)}`);
    }

    for (const id of [0, -1, 1.5, "abc", null, undefined]) {
        assert.equal(app.isValidMark(id, 5), false, `id ${String(id)}`);
    }
});

test("mark selection sends the exact PUT body and updates picker, note and toast", async () => {
    const id = 21;

    app.state.user = { id: 1, display_name: "Тест", avatar_url: "" };
    mockApi(`PUT /api/v1/me/marks/${id}`, () => json(200, { data: { mark: 7 } }));

    const section = app.createMarkSection({ id, name: "Оценка" });
    document.body.append(section);

    try {
        const note = section.querySelector("#mark-note");
        const buttons = [...section.querySelectorAll("#mark-picker button")];

        assert.equal(note.textContent, "Выберите от 1 до 10");
        assert.equal(buttons.length, 10);

        buttons[6].click();
        await waitFor(() => app.state.marks.get(id) === 7);

        assert.equal(note.textContent, "Ваша оценка: 7");
        assert.equal(buttons[6].classList.contains("active"), true);
        assert.equal(buttons.filter((item) => item.classList.contains("active")).length, 1);
        assert.equal(lastToast().textContent, MARK_SUCCESS);
        assert.ok(lastToast().classList.contains("success"));

        const put = lastCall(`PUT /api/v1/me/marks/${id}`);

        assert.ok(put, "mark PUT was not sent");
        assert.equal(put.url.pathname, `/api/v1/me/marks/${id}`);
        assert.equal(put.init.method, "PUT");
        assert.equal(put.init.body, JSON.stringify({ mark: 7 }));
    } finally {
        section.remove();
    }
});

test("mark API failure keeps the previous state, picker and note", async () => {
    const id = 22;

    app.state.user = { id: 1, display_name: "Тест", avatar_url: "" };
    app.state.marks.set(id, 3);
    mockApi(`PUT /api/v1/me/marks/${id}`, () =>
        json(500, { error: { message: "Не удалось сохранить оценку." } })
    );

    const section = app.createMarkSection({ id, name: "Оценка" });
    document.body.append(section);

    try {
        const note = section.querySelector("#mark-note");
        const buttons = [...section.querySelectorAll("#mark-picker button")];

        assert.equal(note.textContent, "Выберите от 1 до 10");
        assert.equal(buttons[2].classList.contains("active"), true);

        buttons[7].click();
        await waitFor(
            () => lastToast()?.textContent === "Не удалось сохранить оценку."
        );

        assert.ok(lastToast().classList.contains("error"));
        assert.equal(app.state.marks.get(id), 3);
        assert.equal(note.textContent, "Выберите от 1 до 10");
        assert.equal(buttons[2].classList.contains("active"), true);
        assert.equal(buttons[7].classList.contains("active"), false);
    } finally {
        section.remove();
    }
});

test("guest mark selection prompts auth and invalid marks never reach the API", async () => {
    const id = 23;
    const section = app.createMarkSection({ id, name: "Гость" });

    app.state.user = null;
    document.body.append(section);

    try {
        assert.equal(
            section.querySelector("#mark-note").textContent,
            "Войдите, чтобы оценить"
        );

        section.querySelectorAll("#mark-picker button")[4].click();
        await waitFor(() => document.getElementById("modal-root").firstElementChild);

        assert.equal(toastRegion().textContent, AUTH_PROMPT);
        assert.equal(app.state.marks.has(id), false);
        assert.equal(
            calls.some(({ key }) => key === `PUT /api/v1/me/marks/${id}`),
            false,
            "a guest mark selection must not reach the API"
        );
    } finally {
        closeModals();
        section.remove();
    }

    toastRegion().replaceChildren();
    app.state.user = { id: 1, display_name: "Тест", avatar_url: "" };

    const before = calls.length;

    await app.setMark(0, 5);
    await app.setMark(id, 0);
    await app.setMark(id, 11);
    await app.setMark(id, 1.5);
    await app.setMark(null, 5);
    await flush(5);

    assert.equal(calls.length, before, "invalid marks must not send requests");
    assert.equal(app.state.marks.has(id), false);
    assert.equal(toastRegion().textContent, "");
});

test("movie route refresh updates the fallback note and picker without changing the route", async () => {
    const id = 31;
    const movie = {
        id,
        name: "Фильм маршрута",
        year: 2024,
        type: "movie",
    };
    const player = app.ext.player;
    const comments = app.ext.comments;
    const profile = app.ext.profile;
    const original = {
        playerRender: player.render,
        commentsRender: comments.render,
    };

    app.state.user = { id: 1, display_name: "Тест", avatar_url: "" };
    app.state.favorites.clear();
    app.state.marks.clear();

    mockApi(`GET /api/v1/movies/${id}`, () => json(200, { data: movie }));
    mockApi(`GET /api/v1/movies/${id}/comments`, () => json(200, { data: [] }));
    mockApi("GET /api/v1/me/favorites", () => json(200, { data: [id] }));
    mockApi("GET /api/v1/me/marks", () =>
        json(200, { data: [{ art_id: id, mark: 8 }] })
    );

    player.render = () => testNode("section", { className: "player-stub" });
    comments.render = () => testNode("section", { className: "comments-stub" });
    app.ext.profile = null;

    try {
        setRoute(`#/movie/${id}`);

        const note = await waitFor(() => {
            const candidate = document.getElementById("mark-note");

            return candidate && candidate.textContent === "Ваша оценка: 8"
                ? candidate
                : null;
        });
        const picker = document.getElementById("mark-picker");
        const buttons = [...picker.querySelectorAll("button")];

        assert.equal(note.textContent, "Ваша оценка: 8");
        assert.equal(buttons.length, 10);
        assert.equal(buttons[7].classList.contains("active"), true);
        assert.equal(
            buttons.filter((item) => item.classList.contains("active")).length,
            1
        );
        assert.equal(app.state.favorites.has(id), true);
        assert.equal(app.state.marks.get(id), 8);
        assert.equal(window.location.hash, `#/movie/${id}`);
        assert.deepEqual(app.currentRoute(), { kind: "movie", id });

        for (const key of [
            "GET /api/v1/me/favorites",
            "GET /api/v1/me/marks",
        ]) {
            const request = lastCall(key);

            assert.ok(request, `${key} was not requested`);
            assert.equal(request.url.search, "?page=1&limit=50");
        }
    } finally {
        player.render = original.playerRender;
        comments.render = original.commentsRender;
        app.ext.profile = profile;
    }
});
