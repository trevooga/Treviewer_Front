"use strict";

const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");

const { app, window, document, json, mockApi, resetApi, waitFor, flush, calls } = require("./setup");

const ROOT = path.join(__dirname, "..");

const MOVIES = {
    258687: { id: 258687, name: "Интерстеллар", year: 2014, type: "movie", rating: { kp: 8.7 } },
    535341: { id: 535341, name: "1+1", year: 2011, type: "movie", rating: { kp: 8.8 } },
};

function mockMovies() {
    for (const [id, movie] of Object.entries(MOVIES)) {
        mockApi("GET /api/v1/movies/" + id, () => json(200, { data: movie }));
    }
}

function mountTarget() {
    const target = document.createElement("div");
    document.body.append(target);
    return target;
}

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, resolve, reject };
}

function closeModals() {
    const modalRoot = document.getElementById("modal-root");

    if (modalRoot?.firstElementChild) {
        window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));
    }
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

    const request = calls.find(({ key }) => key === "GET /api/v1/me/favorites");
    assert.ok(request, "favorites request was not sent");
    assert.equal(request.url.pathname, "/api/v1/me/favorites");
    assert.equal(request.url.search, "?page=1&limit=50");

    target.remove();
});

test("favorites tab shows empty state", async () => {
    mockApi("GET /api/v1/me/favorites", () => json(200, { data: [] }));

    const target = mountTarget();
    await app.renderFavoritesTab(target);

    assert.ok(target.textContent.includes("В избранном пока пусто"));
    target.remove();
});

test("favorites merge catalog aliases and keep a different film with the same title", async () => {
    const film = { ...MOVIES[258687], id: 5451350, name: "Одержимая" };
    mockApi("GET /api/v1/me/favorites", () => json(200, { data: [5451350, 1271405, 789] }));
    mockApi("GET /api/v1/movies/5451350", () => json(200, { data: film }));
    mockApi("GET /api/v1/movies/1271405", () => json(200, { data: film }));
    mockApi("GET /api/v1/movies/789", () => json(200, { data: { ...film, id: 789 } }));

    const target = mountTarget();
    await app.renderFavoritesTab(target);

    assert.equal(target.querySelectorAll('a[href="#/movie/5451350"]').length, 1);
    assert.equal(target.querySelectorAll('a[href="#/movie/789"]').length, 1);
    assert.equal(target.querySelectorAll('a[href="#/movie/1271405"]').length, 0);
    assert.deepEqual([...app.state.favorites].sort((a, b) => a - b), [789, 1271405, 5451350]);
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

test("marks group aliases and retry only the saved mark that could not be removed", async () => {
    const film = { ...MOVIES[258687], id: 5451350, name: "Одержимая" };
    let marks = [{ art_id: 1271405, mark: 9 }, { art_id: 5451350, mark: 7 }, { art_id: 789, mark: 6 }];
    let fail = true;
    mockApi("GET /api/v1/me/marks", () => json(200, { data: marks }));
    mockApi("GET /api/v1/movies/1271405", () => json(200, { data: film }));
    mockApi("GET /api/v1/movies/5451350", () => json(200, { data: film }));
    mockApi("GET /api/v1/movies/789", () => json(200, { data: { ...film, id: 789 } }));
    mockApi("DELETE /api/v1/me/marks/1271405", () => {
        marks = marks.filter(({ art_id }) => art_id !== 1271405);
        return new Response(null, { status: 204 });
    });
    mockApi("DELETE /api/v1/me/marks/5451350", () => {
        if (fail) {
            fail = false;
            return json(503, { error: { message: "Temporarily unavailable" } });
        }
        marks = marks.filter(({ art_id }) => art_id !== 5451350);
        return new Response(null, { status: 204 });
    });

    const target = mountTarget();
    await app.renderMarksTab(target);
    const matchingRows = () => [...target.querySelectorAll(".list-item")]
        .filter((row) => row.querySelector('a[href="#/movie/5451350"]'));

    assert.equal(target.querySelectorAll(".list-item").length, 2);
    assert.equal(matchingRows().length, 1);
    assert.match(matchingRows()[0].textContent, /9\/10/);
    const toast = document.getElementById("toast-region");
    toast.replaceChildren();
    matchingRows()[0].querySelector("button").click();

    await waitFor(() => matchingRows()[0]?.textContent.includes("7/10"));
    assert.match(toast.textContent, /Temporarily unavailable/);
    matchingRows()[0].querySelector("button").click();
    await waitFor(() => target.querySelectorAll(".list-item").length === 1 && !matchingRows().length &&
        target.querySelector('a[href="#/movie/789"]'));
    assert.deepEqual(calls.filter(({ key }) => key.startsWith("DELETE ")).map(({ key }) => key), [
        "DELETE /api/v1/me/marks/1271405",
        "DELETE /api/v1/me/marks/5451350",
        "DELETE /api/v1/me/marks/5451350",
    ]);
    assert.match(toast.textContent, /Оценка удалена\./);
    target.remove();
});

test("the ratings screen shows the newest review per film and opens the stored review for editing", async () => {
    const film = { ...MOVIES[258687], id: 5451350, name: "Одержимая" };
    const review = { art_id: 1271405, overall: 9, text: "Свежий отзыв" };
    mockApi("GET /api/v1/me/reviews", () => json(200, {
        data: [review, { art_id: 5451350, overall: 7, text: "Старый отзыв" }, { art_id: 789, overall: 6 }],
    }));
    mockApi("GET /api/v1/movies/1271405", () => json(200, { data: film }));
    mockApi("GET /api/v1/movies/5451350", () => json(200, { data: film }));
    mockApi("GET /api/v1/movies/789", () => json(200, { data: { ...film, id: 789 } }));
    mockApi("GET /api/v1/me/reviews/1271405", () => json(200, { data: review }));
    mockApi("PUT /api/v1/me/reviews/1271405", () => json(200, { data: review }));

    const target = mountTarget();
    await app.ext.profile.renderMyReviews(target);
    const reviews = [...target.querySelectorAll(".review-title")];
    assert.deepEqual(reviews.map((link) => link.textContent), ["Одержимая", "Одержимая"]);
    assert.deepEqual(reviews.map((link) => link.getAttribute("href")), ["#/movie/1271405", "#/movie/789"]);
    assert.match(target.textContent, /Свежий отзыв/);
    assert.doesNotMatch(target.textContent, /Старый отзыв/);

    const editor = app.ext.profile.createReviewSection(film, 1271405);
    target.replaceChildren(editor);
    const input = await waitFor(() => editor.querySelector("textarea"));
    assert.equal(input.value, "Свежий отзыв");
    const save = [...editor.querySelectorAll("button")].find((item) => item.textContent === "Обновить отзыв");
    save.click();
    await waitFor(() => !save.disabled);
    assert.ok(calls.some(({ key }) => key === "PUT /api/v1/me/reviews/1271405"));
    assert.ok(!calls.some(({ key }) => key === "PUT /api/v1/me/reviews/5451350"));
    target.remove();
});

test("account tabs feature exposes its public contract and app adapters delegate", async () => {
    const accountTabs = app.ext.accountTabs;

    assert.ok(accountTabs, "accountTabs feature is not registered in ext");
    assert.equal(accountTabs.name, "accountTabs");
    assert.equal(typeof accountTabs.renderFavorites, "function");
    assert.equal(typeof accountTabs.renderMarks, "function");
    assert.equal(typeof accountTabs.renderFriends, "function");
    assert.equal(typeof app.renderFavoritesTab, "function");
    assert.equal(typeof app.renderMarksTab, "function");

    const target = mountTarget();
    const delegated = [];
    const originalFavorites = accountTabs.renderFavorites;
    const originalMarks = accountTabs.renderMarks;

    try {
        accountTabs.renderFavorites = async (value) => {
            delegated.push(["favorites", value]);
        };
        accountTabs.renderMarks = async (value) => {
            delegated.push(["marks", value]);
        };

        await app.renderFavoritesTab(target);
        await app.renderMarksTab(target);

        assert.equal(delegated.length, 2);
        assert.equal(delegated[0][0], "favorites");
        assert.equal(delegated[0][1], target);
        assert.equal(delegated[1][0], "marks");
        assert.equal(delegated[1][1], target);
    } finally {
        accountTabs.renderFavorites = originalFavorites;
        accountTabs.renderMarks = originalMarks;
        target.remove();
    }
});

test("favorites ignores a response after the account changes", async () => {
    const pending = deferred();
    const favoritesBefore = app.state.favorites;
    mockApi("GET /api/v1/me/favorites", () => pending.promise);

    const target = mountTarget();
    const rendering = app.renderFavoritesTab(target);
    await waitFor(() => calls.some(({ key }) => key === "GET /api/v1/me/favorites"));

    app.state.user = { id: 2, display_name: "Другой", avatar_url: "" };
    pending.resolve(json(200, { data: [258687] }));
    await rendering;

    assert.equal(app.state.favorites, favoritesBefore);
    assert.ok(!calls.some(({ key }) => key.startsWith("GET /api/v1/movies/")));
    target.remove();
});

test("favorites ignores a response for a detached target", async () => {
    const pending = deferred();
    const favoritesBefore = app.state.favorites;
    mockApi("GET /api/v1/me/favorites", () => pending.promise);

    const target = mountTarget();
    const rendering = app.renderFavoritesTab(target);
    await waitFor(() => calls.some(({ key }) => key === "GET /api/v1/me/favorites"));

    target.remove();
    pending.resolve(json(200, { data: [535341] }));
    await rendering;

    assert.equal(app.state.favorites, favoritesBefore);
    assert.ok(!calls.some(({ key }) => key.startsWith("GET /api/v1/movies/")));
});

test("profile friends disclosure forwards showHeading false through the app adapter", async () => {
    mockApi("GET /api/v1/users/1", () => json(200, {
        data: { id: 1, display_name: "Тест", avatar_url: "" },
    }));
    mockApi("GET /api/v1/users/1/reviews", () => json(200, { data: [] }));
    mockApi("GET /api/v1/users/1/tags", () => json(200, { data: [] }));
    mockApi("GET /api/v1/me/friends", () => json(200, {
        data: [{ id: 2, display_name: "Друг" }],
    }));

    const accountTabs = app.ext.accountTabs;
    const originalRenderFriends = accountTabs.renderFriends;
    let forwarded = null;

    try {
        accountTabs.renderFriends = async (target, options) => {
            forwarded = { target, options };
            return originalRenderFriends(target, options);
        };

        await app.ext.profile.renderUser(1);
        const toggle = await waitFor(() => document.querySelector(".profile-friends-toggle"));
        toggle.click();
        const panel = document.querySelector("#profile-friends-panel");
        await waitFor(() => panel?.querySelector(".friend-row"));

        assert.ok(forwarded, "app friends adapter was not called");
        assert.equal(forwarded.target, panel);
        assert.deepEqual(forwarded.options, { showHeading: false });
        assert.equal(panel.querySelector("h2"), null);
    } finally {
        accountTabs.renderFriends = originalRenderFriends;
        document.querySelector(".user-page")?.remove();
    }
});

test("marks tab dispatch prefers profile reviews and otherwise uses accountTabs.renderMarks", async () => {
    mockApi("GET /api/v1/me", () => json(200, {
        data: { id: 1, display_name: "Тест", avatar_url: "" },
    }));

    const profile = app.ext.profile;
    const originalRenderMyReviews = profile.renderMyReviews;
    const originalRenderMarks = app.ext.accountTabs.renderMarks;
    const rendered = [];

    const clickMarks = async () => {
        const tab = await waitFor(() => [...document.querySelectorAll(".account-tabs button")]
            .find((item) => item.textContent === "Оценки"));
        tab.click();
    };

    try {
        profile.renderMyReviews = async (target) => {
            rendered.push({ kind: "profile", target });
            target.replaceChildren(document.createTextNode("profile reviews"));
        };
        app.ext.accountTabs.renderMarks = async (target) => {
            rendered.push({ kind: "fallback", target });
            target.replaceChildren(document.createTextNode("fallback marks"));
        };

        window.history.replaceState(null, "", "#/profile");
        window.dispatchEvent(new window.Event("hashchange"));
        await waitFor(() => document.querySelector("#account-content .account-grid"));
        await clickMarks();
        await waitFor(() => rendered.length === 1);
        assert.equal(rendered[0].kind, "profile");
        assert.ok(rendered[0].target.isConnected);

        delete app.ext.profile;
        await clickMarks();
        await waitFor(() => rendered.length === 2);
        assert.equal(rendered[1].kind, "fallback");
        assert.ok(rendered[1].target.isConnected);
    } finally {
        app.ext.profile = profile;
        profile.renderMyReviews = originalRenderMyReviews;
        app.ext.accountTabs.renderMarks = originalRenderMarks;
    }
});

test("marks tab requests one page and keeps every saved alias with the canonical title and mark", async () => {
    const film = { ...MOVIES[258687], id: 5451350, name: "Одержимая" };
    app.state.marks = new Map();
    mockApi("GET /api/v1/me/marks", () => json(200, {
        data: [{ art_id: 1271405, mark: 9 }, { art_id: 5451350, mark: 7 }, { art_id: 789, mark: 6 }],
    }));
    mockApi("GET /api/v1/movies/1271405", () => json(200, { data: film }));
    mockApi("GET /api/v1/movies/5451350", () => json(200, { data: film }));
    mockApi("GET /api/v1/movies/789", () => json(200, { data: { ...film, id: 789 } }));

    const target = mountTarget();
    await app.renderMarksTab(target);

    const request = calls.find(({ key }) => key === "GET /api/v1/me/marks");
    assert.ok(request, "marks request was not sent");
    assert.equal(request.url.pathname, "/api/v1/me/marks");
    assert.equal(request.url.search, "?page=1&limit=50");
    assert.ok(app.state.marks instanceof Map);
    assert.deepEqual([...app.state.marks].sort((left, right) => left[0] - right[0]), [
        [789, 6],
        [1271405, 9],
        [5451350, 7],
    ]);

    const canonical = target.querySelector('a[href="#/movie/5451350"]');
    assert.ok(canonical, "canonical alias was not rendered");
    assert.equal(canonical.textContent, "Одержимая");
    assert.match(canonical.closest(".list-item").textContent, /9\/10/);
    assert.equal(target.querySelectorAll('a[href="#/movie/1271405"]').length, 0);

    const sameTitle = target.querySelector('a[href="#/movie/789"]');
    assert.ok(sameTitle, "distinct film with the same title was dropped");
    assert.equal(sameTitle.textContent, "Одержимая");
    assert.match(sameTitle.closest(".list-item").textContent, /6\/10/);
    target.remove();
});

test("marks keep the saved id and mark when movie details cannot be loaded", async () => {
    app.state.marks = new Map();
    mockApi("GET /api/v1/me/marks", () => json(200, {
        data: [{ art_id: 999, mark: 5 }, { art_id: 258687, mark: 8 }],
    }));

    const target = mountTarget();
    await app.renderMarksTab(target);

    const fallback = target.querySelector('a[href="#/movie/999"]');
    assert.ok(fallback, "fallback mark was not rendered");
    assert.equal(fallback.textContent, "Фильм #999");
    assert.match(fallback.closest(".list-item").textContent, /5\/10/);
    assert.equal(target.querySelector('a[href="#/movie/258687"]').textContent, "Интерстеллар");
    assert.deepEqual([...app.state.marks].sort((left, right) => left[0] - right[0]), [
        [999, 5],
        [258687, 8],
    ]);
    target.remove();
});

test("marks removal deletes every saved id in a grouped mark", async () => {
    const film = { ...MOVIES[258687], id: 5451350, name: "Одержимая" };
    let marks = [{ art_id: 1271405, mark: 9 }, { art_id: 5451350, mark: 7 }];
    mockApi("GET /api/v1/me/marks", () => json(200, { data: marks }));
    mockApi("GET /api/v1/movies/1271405", () => json(200, { data: film }));
    mockApi("GET /api/v1/movies/5451350", () => json(200, { data: film }));
    mockApi("DELETE /api/v1/me/marks/1271405", () => {
        marks = marks.filter(({ art_id }) => art_id !== 1271405);
        return new Response(null, { status: 204 });
    });
    mockApi("DELETE /api/v1/me/marks/5451350", () => {
        marks = marks.filter(({ art_id }) => art_id !== 5451350);
        return new Response(null, { status: 204 });
    });

    const target = mountTarget();
    await app.renderMarksTab(target);
    const grouped = [...target.querySelectorAll(".list-item")]
        .find((row) => row.querySelector('a[href="#/movie/5451350"]'));
    assert.ok(grouped, "grouped mark was not rendered");
    grouped.querySelector("button").click();

    await waitFor(() => target.textContent.includes("Вы ещё не оценили"));
    assert.deepEqual(
        calls.filter(({ key }) => key.startsWith("DELETE ")).map(({ key }) => key).sort(),
        ["DELETE /api/v1/me/marks/1271405", "DELETE /api/v1/me/marks/5451350"]
    );
    assert.deepEqual([...app.state.marks], []);
    target.remove();
});

test("marks removal treats a 404 as already removed and reports success", async () => {
    let marks = [{ art_id: 258687, mark: 9 }];
    const toast = document.getElementById("toast-region");
    toast.replaceChildren();
    mockApi("GET /api/v1/me/marks", () => json(200, { data: marks }));
    mockApi("DELETE /api/v1/me/marks/258687", () => {
        marks = [];
        return json(404, { error: { message: "Mark not found" } });
    });

    const target = mountTarget();
    await app.renderMarksTab(target);
    const remove = [...target.querySelectorAll("button")].find((item) => item.textContent === "Убрать");
    assert.ok(remove);
    remove.click();

    await waitFor(() => target.textContent.includes("Вы ещё не оценили"));
    assert.equal(app.state.marks.has(258687), false);
    assert.match(toast.textContent, /Оценка удалена\./);
    assert.doesNotMatch(toast.textContent, /Mark not found/);
    target.remove();
});

test("marks ignore a response after the account changes", async () => {
    const pending = deferred();
    app.state.marks = new Map([[789, 6]]);
    mockApi("GET /api/v1/me/marks", () => pending.promise);

    const target = mountTarget();
    const rendering = app.renderMarksTab(target);
    await waitFor(() => calls.some(({ key }) => key === "GET /api/v1/me/marks"));

    const nextMarks = new Map([[535341, 8]]);
    app.state.user = { id: 2, display_name: "Другой", avatar_url: "" };
    app.state.marks = nextMarks;
    pending.resolve(json(200, { data: [{ art_id: 258687, mark: 9 }] }));
    await rendering;

    assert.equal(app.state.marks, nextMarks);
    assert.deepEqual([...app.state.marks], [[535341, 8]]);
    assert.equal(target.querySelectorAll(".list-item").length, 0);
    assert.ok(!calls.some(({ key }) => key.startsWith("GET /api/v1/movies/")));
    target.remove();
});

test("marks ignore a response for a detached target", async () => {
    const pending = deferred();
    const marksBefore = app.state.marks = new Map([[789, 6]]);
    mockApi("GET /api/v1/me/marks", () => pending.promise);

    const target = mountTarget();
    const rendering = app.renderMarksTab(target);
    await waitFor(() => calls.some(({ key }) => key === "GET /api/v1/me/marks"));

    target.remove();
    pending.resolve(json(200, { data: [{ art_id: 258687, mark: 9 }] }));
    await rendering;

    assert.equal(app.state.marks, marksBefore);
    assert.deepEqual([...app.state.marks], [[789, 6]]);
    assert.ok(!calls.some(({ key }) => key.startsWith("GET /api/v1/movies/")));
});

test("marks removal ignores a delete result after the account changes", async () => {
    const pending = deferred();
    app.state.marks = new Map();
    mockApi("GET /api/v1/me/marks", () => json(200, { data: [{ art_id: 258687, mark: 9 }] }));
    mockApi("DELETE /api/v1/me/marks/258687", () => pending.promise);

    const target = mountTarget();
    await app.renderMarksTab(target);
    const remove = [...target.querySelectorAll("button")].find((item) => item.textContent === "Убрать");
    assert.ok(remove);
    remove.click();
    await waitFor(() => calls.some(({ key }) => key === "DELETE /api/v1/me/marks/258687"));

    const nextMarks = new Map([[535341, 8]]);
    app.state.user = { id: 2, display_name: "Другой", avatar_url: "" };
    app.state.marks = nextMarks;
    pending.resolve(new Response(null, { status: 204 }));
    await flush(20);

    assert.equal(app.state.marks, nextMarks);
    assert.deepEqual([...app.state.marks], [[535341, 8]]);
    assert.equal(calls.filter(({ key }) => key === "GET /api/v1/me/marks").length, 1);
    target.remove();
});

test("marks removal does not rerender a detached target", async () => {
    const pending = deferred();
    app.state.marks = new Map();
    mockApi("GET /api/v1/me/marks", () => json(200, { data: [{ art_id: 258687, mark: 9 }] }));
    mockApi("DELETE /api/v1/me/marks/258687", () => pending.promise);

    const target = mountTarget();
    await app.renderMarksTab(target);
    const remove = [...target.querySelectorAll("button")].find((item) => item.textContent === "Убрать");
    assert.ok(remove);
    remove.click();
    await waitFor(() => calls.some(({ key }) => key === "DELETE /api/v1/me/marks/258687"));

    target.remove();
    pending.resolve(new Response(null, { status: 204 }));
    await waitFor(() => !app.state.marks.has(258687));

    assert.equal(calls.filter(({ key }) => key === "GET /api/v1/me/marks").length, 1);
});

test("friends tab requests one page and renders safe links, fallback names and avatars", async () => {
    mockApi("GET /api/v1/me/friends", () => json(200, {
        data: [
            { id: 2, display_name: "Друг", avatar_url: "https://cdn.example/avatar.png" },
            { id: 3, display_name: "   ", avatar_url: "" },
            { id: 4, display_name: "<img src=x onerror=alert(1)>" },
            { id: 0, display_name: "Без id" },
            null,
        ],
    }));

    const target = mountTarget();
    await app.ext.accountTabs.renderFriends(target);

    const request = calls.find(({ key }) => key === "GET /api/v1/me/friends");
    assert.ok(request, "friends request was not sent");
    assert.equal(request.url.pathname, "/api/v1/me/friends");
    assert.equal(request.url.search, "?page=1&limit=50");

    const heading = target.querySelector("h2");
    assert.ok(heading, "friends heading was not rendered");
    assert.equal(heading.textContent, "Друзья");

    const links = [...target.querySelectorAll("a.friend-profile")];
    assert.deepEqual(links.map((link) => link.getAttribute("href")), [
        "#/user/2",
        "#/user/3",
        "#/user/4",
    ]);
    assert.deepEqual(links.map((link) => link.querySelector(".list-item-title").textContent), [
        "Друг",
        "Пользователь #3",
        "<img src=x onerror=alert(1)>",
    ]);

    const explicitAvatar = links[0].querySelector(".avatar img");
    assert.ok(explicitAvatar, "explicit avatar URL was not rendered");
    assert.equal(explicitAvatar.getAttribute("src"), "https://cdn.example/avatar.png");

    const initialAvatar = links[1].querySelector(".avatar");
    assert.ok(initialAvatar, "fallback avatar was not rendered");
    assert.equal(initialAvatar.querySelector("img"), null);
    assert.equal(initialAvatar.textContent, "П");

    const defaultAvatar = links[2].querySelector(".avatar img");
    assert.ok(defaultAvatar, "default avatar endpoint was not used");
    assert.ok(defaultAvatar.getAttribute("src").endsWith("/api/v1/users/4/avatar"));
    assert.equal(links[2].querySelector(".list-item-title img"), null, "friend name was interpreted as markup");

    assert.equal(target.querySelectorAll(".friend-row").length, 3);
    target.remove();
});

test("friends tab can hide its heading when embedded without the section title", async () => {
    mockApi("GET /api/v1/me/friends", () => json(200, { data: [] }));

    const target = mountTarget();
    await app.ext.accountTabs.renderFriends(target, { showHeading: false });

    assert.equal(target.querySelector("h2"), null);
    assert.ok(target.textContent.includes("Здесь появятся люди"));
    target.remove();
});

test("friend removal disables the control, deletes the friend, and rerenders for the same account", async () => {
    let friends = [
        { id: 2, display_name: "Друг" },
        { id: 3, display_name: "Второй" },
    ];
    const pending = deferred();
    const toast = document.getElementById("toast-region");
    toast.replaceChildren();
    mockApi("GET /api/v1/me/friends", () => json(200, { data: friends }));
    mockApi("DELETE /api/v1/me/friends/2", () => pending.promise);

    const target = mountTarget();
    await app.ext.accountTabs.renderFriends(target);
    const remove = target.querySelector(".friend-remove");
    assert.ok(remove, "remove control was not rendered");
    remove.click();

    assert.equal(remove.disabled, true, "remove control stayed enabled during the request");
    await waitFor(() => calls.some(({ key }) => key === "DELETE /api/v1/me/friends/2"));
    const requestsBefore = calls.filter(({ key }) => key === "GET /api/v1/me/friends").length;

    friends = friends.filter(({ id }) => id !== 2);
    pending.resolve(new Response(null, { status: 204 }));
    await waitFor(() => target.querySelectorAll(".friend-row").length === 1);

    assert.equal(
        calls.filter(({ key }) => key === "GET /api/v1/me/friends").length,
        requestsBefore + 1,
        "friends list was not rerendered"
    );
    assert.equal(target.querySelector(".friend-row .list-item-title").textContent, "Второй");
    assert.match(toast.textContent, /Пользователь удалён из друзей\./);
    target.remove();
});

test("friend removal reports an API error, re-enables the control, and succeeds on retry", async () => {
    let friends = [{ id: 2, display_name: "Друг" }];
    let fail = true;
    const toast = document.getElementById("toast-region");
    toast.replaceChildren();
    mockApi("GET /api/v1/me/friends", () => json(200, { data: friends }));
    mockApi("DELETE /api/v1/me/friends/2", () => {
        if (fail) {
            fail = false;
            return json(503, { error: { message: "Temporarily unavailable" } });
        }
        friends = [];
        return new Response(null, { status: 204 });
    });

    const target = mountTarget();
    await app.ext.accountTabs.renderFriends(target);
    const remove = target.querySelector(".friend-remove");
    assert.ok(remove);
    remove.click();

    await waitFor(() => !remove.disabled);
    assert.match(toast.textContent, /Temporarily unavailable/);
    assert.equal(target.querySelectorAll(".friend-row").length, 1);
    assert.equal(calls.filter(({ key }) => key === "GET /api/v1/me/friends").length, 1);

    remove.click();
    await waitFor(() => target.textContent.includes("Здесь появятся люди"));
    assert.match(toast.textContent, /Пользователь удалён из друзей\./);
    assert.deepEqual(
        calls.filter(({ key }) => key.startsWith("DELETE ")).map(({ key }) => key),
        ["DELETE /api/v1/me/friends/2", "DELETE /api/v1/me/friends/2"]
    );
    assert.equal(target.querySelectorAll(".friend-row").length, 0);
    target.remove();
});

test("friend removal ignores a completed delete after the account changes", async () => {
    const pending = deferred();
    const toast = document.getElementById("toast-region");
    toast.replaceChildren();
    mockApi("GET /api/v1/me/friends", () => json(200, {
        data: [{ id: 2, display_name: "Друг" }],
    }));
    mockApi("DELETE /api/v1/me/friends/2", () => pending.promise);

    const target = mountTarget();
    await app.ext.accountTabs.renderFriends(target);
    const remove = target.querySelector(".friend-remove");
    assert.ok(remove);
    remove.click();
    await waitFor(() => calls.some(({ key }) => key === "DELETE /api/v1/me/friends/2"));
    const requestsBefore = calls.filter(({ key }) => key === "GET /api/v1/me/friends").length;

    app.state.user = { id: 3, display_name: "Другой", avatar_url: "" };
    pending.resolve(new Response(null, { status: 204 }));
    await flush(20);

    assert.equal(calls.filter(({ key }) => key === "GET /api/v1/me/friends").length, requestsBefore);
    assert.doesNotMatch(toast.textContent, /Пользователь удалён из друзей\./);
    assert.equal(target.querySelectorAll(".friend-row").length, 1);
    target.remove();
});

test("friend removal does not rerender a detached target", async () => {
    const pending = deferred();
    const toast = document.getElementById("toast-region");
    toast.replaceChildren();
    mockApi("GET /api/v1/me/friends", () => json(200, {
        data: [{ id: 2, display_name: "Друг" }],
    }));
    mockApi("DELETE /api/v1/me/friends/2", () => pending.promise);

    const target = mountTarget();
    await app.ext.accountTabs.renderFriends(target);
    const remove = target.querySelector(".friend-remove");
    assert.ok(remove);
    remove.click();
    await waitFor(() => calls.some(({ key }) => key === "DELETE /api/v1/me/friends/2"));
    const requestsBefore = calls.filter(({ key }) => key === "GET /api/v1/me/friends").length;

    target.remove();
    pending.resolve(new Response(null, { status: 204 }));
    await flush(20);

    assert.equal(calls.filter(({ key }) => key === "GET /api/v1/me/friends").length, requestsBefore);
    assert.match(toast.textContent, /Пользователь удалён из друзей\./);
    assert.equal(target.isConnected, false);
});

test("friend message reports a restricted recipient without emitting compose", async () => {
    const toast = document.getElementById("toast-region");
    toast.replaceChildren();
    mockApi("GET /api/v1/me/friends", () => json(200, {
        data: [{ id: 2, display_name: "Друг" }],
    }));
    mockApi("GET /api/v1/users/2", () => json(200, {
        data: { id: 2, display_name: "Друг", can_message: false, has_keys: true },
    }));
    const composed = [];
    const off = app.on("compose", (payload) => composed.push(payload));

    try {
        const target = mountTarget();
        await app.ext.accountTabs.renderFriends(target);
        const message = target.querySelector(".friend-message");
        assert.ok(message, "message control was not rendered");
        message.click();
        await waitFor(() => !message.disabled);

        assert.ok(calls.some(({ key }) => key === "GET /api/v1/users/2"));
        assert.match(toast.textContent, /Пользователь ограничил сообщения\./);
        assert.equal(composed.length, 0);
        target.remove();
    } finally {
        off();
    }
});

test("friend message reports a recipient without keys without emitting compose", async () => {
    const toast = document.getElementById("toast-region");
    toast.replaceChildren();
    mockApi("GET /api/v1/me/friends", () => json(200, {
        data: [{ id: 2, display_name: "Друг" }],
    }));
    mockApi("GET /api/v1/users/2", () => json(200, {
        data: { id: 2, display_name: "Друг", can_message: true, has_keys: false },
    }));
    const composed = [];
    const off = app.on("compose", (payload) => composed.push(payload));

    try {
        const target = mountTarget();
        await app.ext.accountTabs.renderFriends(target);
        const message = target.querySelector(".friend-message");
        assert.ok(message, "message control was not rendered");
        message.click();
        await waitFor(() => !message.disabled);

        assert.ok(calls.some(({ key }) => key === "GET /api/v1/users/2"));
        assert.match(toast.textContent, /Пользователь ещё не включил сообщения\./);
        assert.equal(composed.length, 0);
        target.remove();
    } finally {
        off();
    }
});

test("friend message emits compose with the recipient profile on success", async () => {
    const toast = document.getElementById("toast-region");
    toast.replaceChildren();
    const profile = { id: 2, display_name: "Друг", can_message: true, has_keys: true };
    mockApi("GET /api/v1/me/friends", () => json(200, {
        data: [{ id: 2, display_name: "Друг" }],
    }));
    mockApi("GET /api/v1/users/2", () => json(200, { data: profile }));
    const composed = [];
    const off = app.on("compose", (payload) => composed.push(payload));

    try {
        const target = mountTarget();
        await app.ext.accountTabs.renderFriends(target);
        const message = target.querySelector(".friend-message");
        assert.ok(message, "message control was not rendered");
        message.click();
        await waitFor(() => composed.length === 1);

        assert.equal(message.disabled, false);
        assert.deepEqual(composed[0], { user: profile });
        assert.equal(calls.filter(({ key }) => key === "GET /api/v1/users/2").length, 1);
        target.remove();
    } finally {
        off();
        closeModals();
    }
});

test("friend message ignores a recipient response after the account changes", async () => {
    const pending = deferred();
    const toast = document.getElementById("toast-region");
    toast.replaceChildren();
    mockApi("GET /api/v1/me/friends", () => json(200, {
        data: [{ id: 2, display_name: "Друг" }],
    }));
    mockApi("GET /api/v1/users/2", () => pending.promise);
    const composed = [];
    const off = app.on("compose", (payload) => composed.push(payload));

    try {
        const target = mountTarget();
        await app.ext.accountTabs.renderFriends(target);
        const message = target.querySelector(".friend-message");
        assert.ok(message, "message control was not rendered");
        message.click();
        await waitFor(() => calls.some(({ key }) => key === "GET /api/v1/users/2"));

        app.state.user = { id: 3, display_name: "Другой", avatar_url: "" };
        pending.resolve(json(200, {
            data: { id: 2, display_name: "Друг", can_message: true, has_keys: true },
        }));
        await flush(20);

        assert.equal(composed.length, 0);
        assert.equal(message.disabled, false);
        assert.doesNotMatch(toast.textContent, /Пользователь (ограничил|ещё не включил)/);
        target.remove();
    } finally {
        off();
    }
});

test("friend message ignores a recipient response after the control disconnects", async () => {
    const pending = deferred();
    const toast = document.getElementById("toast-region");
    toast.replaceChildren();
    mockApi("GET /api/v1/me/friends", () => json(200, {
        data: [{ id: 2, display_name: "Друг" }],
    }));
    mockApi("GET /api/v1/users/2", () => pending.promise);
    const composed = [];
    const off = app.on("compose", (payload) => composed.push(payload));

    try {
        const target = mountTarget();
        await app.ext.accountTabs.renderFriends(target);
        const message = target.querySelector(".friend-message");
        assert.ok(message, "message control was not rendered");
        message.click();
        await waitFor(() => calls.some(({ key }) => key === "GET /api/v1/users/2"));

        target.remove();
        pending.resolve(json(200, {
            data: { id: 2, display_name: "Друг", can_message: true, has_keys: true },
        }));
        await flush(20);

        assert.equal(composed.length, 0);
        assert.equal(message.disabled, false);
        assert.doesNotMatch(toast.textContent, /Пользователь (ограничил|ещё не включил)/);
        assert.equal(target.isConnected, false);
    } finally {
        off();
    }
});

test("account-tabs.js is loaded exactly once before app.js in the browser and test harness", () => {
    const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
    const browserScripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*><\/script>/g)]
        .map((match) => match[1]);

    assert.equal(
        browserScripts.filter((src) => src === "account-tabs.js").length,
        1,
        "index.html must reference account-tabs.js exactly once"
    );
    assert.equal(
        browserScripts.filter((src) => src === "app.js").length,
        1,
        "index.html must reference app.js exactly once"
    );
    assert.ok(
        browserScripts.indexOf("account-tabs.js") < browserScripts.indexOf("app.js"),
        "account-tabs.js must load before app.js"
    );

    const harness = fs.readFileSync(path.join(ROOT, "tests", "setup.js"), "utf8");
    const harnessRequires = [...harness.matchAll(/require\(path\.join\(ROOT, "([^"]+)"\)\)/g)]
        .map((match) => match[1]);

    assert.equal(
        harnessRequires.filter((name) => name === "account-tabs.js").length,
        1,
        "tests/setup.js must require account-tabs.js exactly once"
    );
    assert.equal(
        harnessRequires.filter((name) => name === "app.js").length,
        1,
        "tests/setup.js must require app.js exactly once"
    );
    assert.ok(
        harnessRequires.indexOf("account-tabs.js") < harnessRequires.indexOf("app.js"),
        "account-tabs.js must be required before app.js"
    );
});

test("account-tabs.js is listed exactly once in lint, coverage, Docker and release packaging", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
    const lintChecks = [...pkg.scripts.lint.matchAll(/node --check ([^\s&]+)/g)]
        .map((match) => match[1]);
    const coverageIncludes = [...pkg.scripts.coverage.matchAll(/--test-coverage-include=([^\s&]+)/g)]
        .map((match) => match[1]);

    assert.equal(
        lintChecks.filter((name) => name === "account-tabs.js").length,
        1,
        "lint must check account-tabs.js exactly once"
    );
    assert.equal(
        coverageIncludes.filter((name) => name === "account-tabs.js").length,
        1,
        "coverage must include account-tabs.js exactly once"
    );

    const dockerfile = fs.readFileSync(path.join(ROOT, "Dockerfile"), "utf8");
    const staticCopy = dockerfile.match(/^COPY\s+--chown=101:101\s+(.+?)\s+\/usr\/share\/nginx\/html\/\s*$/m);
    assert.ok(staticCopy, "Docker static asset COPY directive was not found");
    const dockerAssets = staticCopy[1].trim().split(/\s+/);

    assert.equal(
        dockerAssets.filter((name) => name === "account-tabs.js").length,
        1,
        "Docker static COPY list must contain account-tabs.js exactly once"
    );

    const release = fs.readFileSync(path.join(ROOT, ".github", "workflows", "release.yml"), "utf8");
    const archive = release.match(/tar\s+-czf\s+"\$\{IMAGE\}-static-\$\{VERSION\}\.tar\.gz"\s+([^\n]+)/);
    assert.ok(archive, "release static archive directive was not found");
    const archiveAssets = archive[1].trim().split(/\s+/);

    assert.equal(
        archiveAssets.filter((name) => name === "account-tabs.js").length,
        1,
        "release static archive list must contain account-tabs.js exactly once"
    );
});
