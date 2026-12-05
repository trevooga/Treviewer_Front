"use strict";

const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");

const { app, window, document, json, mockApi, resetApi, waitFor, flush, calls } = require("./setup");

const ROOT = path.join(__dirname, "..");

// Snapshot the shared feature registry before any test can mutate app.ext
// (some account tests temporarily delete app.ext.profile), so the inventory
// and load-order assertions stay independent of test execution order.
const REGISTERED_FEATURES = Object.keys(app.ext).sort();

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

function submitForm(form) {
    form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
}

function textButton(root, text) {
    return [...root.querySelectorAll("button")].find((item) => item.textContent === text);
}

function stubSettingsPanel() {
    const profile = app.ext.profile;
    const original = profile.createSettingsPanel;
    const panels = [];

    profile.createSettingsPanel = () => {
        const panel = document.createElement("section");
        panel.className = "panel settings-panel-stub";
        panel.textContent = "settings panel stub";
        panels.push(panel);
        return panel;
    };

    return {
        panels,
        restore() {
            profile.createSettingsPanel = original;
        },
    };
}

async function renderProfileShell(me = app.state.user) {
    app.state.accountTab = "profile";
    mockApi("GET /api/v1/me", () => json(200, { data: me }));
    await app.ext.accountShell.render();
    return document.getElementById("account-content");
}

function accountCalls(key) {
    return calls.filter((call) => call.key === key);
}

test.beforeEach(async () => {
    resetApi();
    mockMovies();
    closeModals();
    window.history.replaceState(null, "", "#/");
    app.state.accountTab = "profile";
    app.state.user = { id: 1, display_name: "Тест", avatar_url: "" };
    window.localStorage.removeItem("treviewer.user");
    document.getElementById("toast-region").replaceChildren();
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

test("account shell feature registers and delegates account routes through app routing", async () => {
    const shell = app.ext.accountShell;

    assert.ok(shell, "accountShell feature is not registered in ext");
    assert.equal(shell.name, "accountShell");
    assert.equal(typeof shell.render, "function");
    assert.equal(typeof shell.renderTab, "function");

    const originalRender = shell.render;
    const routed = [];

    try {
        shell.render = async () => {
            routed.push(app.state.accountTab);
        };

        window.history.replaceState(null, "", "#/favorites");
        window.dispatchEvent(new window.Event("hashchange"));
        await waitFor(() => routed.length === 1);
        assert.deepEqual(routed, ["favorites"]);

        window.history.replaceState(null, "", "#/profile");
        window.dispatchEvent(new window.Event("hashchange"));
        await waitFor(() => routed.length === 2);
        assert.deepEqual(routed, ["favorites", "profile"]);

        window.history.replaceState(null, "", "#/friends");
        window.dispatchEvent(new window.Event("hashchange"));
        await waitFor(() => routed.length === 3);
        assert.deepEqual(routed, ["favorites", "profile", "friends"]);
    } finally {
        shell.render = originalRender;
        window.history.replaceState(null, "", "#/");
    }
});

test("signed-out account route renders the sign-in prompt without the account API", async () => {
    app.state.user = null;
    const toast = document.getElementById("toast-region");
    toast.replaceChildren();

    try {
        window.history.replaceState(null, "", "#/profile");
        window.dispatchEvent(new window.Event("hashchange"));
        const prompt = await waitFor(() =>
            document.querySelector("#main-content .account .empty")
        );

        assert.equal(prompt.textContent, "Войдите, чтобы управлять своим кино.");
        assert.equal(accountCalls("GET /api/v1/me").length, 0);
        assert.ok(!calls.some(({ key }) => key.startsWith("GET /api/v1/me/")));
        assert.match(toast.textContent, /Для этого действия нужно войти в аккаунт\./);
    } finally {
        closeModals();
        window.history.replaceState(null, "", "#/");
    }
});

test("authenticated account route renders the shell and applies a safe profile refresh", async () => {
    const pending = deferred();
    const settings = stubSettingsPanel();
    const toast = document.getElementById("toast-region");
    toast.replaceChildren();
    window.localStorage.removeItem("treviewer.user");
    app.state.user = { id: 1, display_name: "Старое имя", avatar_url: "" };
    mockApi("GET /api/v1/me", () => pending.promise);

    try {
        window.history.replaceState(null, "", "#/profile");
        window.dispatchEvent(new window.Event("hashchange"));

        const head = await waitFor(() => document.querySelector("#main-content .account .account-head"));
        assert.match(head.textContent, /Личный кабинет/);
        assert.equal(head.querySelector("h1").textContent, "Старое имя");
        assert.ok(textButton(head, "Выйти"), "sign-out control was not rendered");

        const tabs = document.querySelector("#main-content .account-tabs");
        assert.deepEqual(
            [...tabs.querySelectorAll("button")].map((item) => item.textContent),
            ["Профиль", "Избранное", "Оценки", "Друзья"]
        );
        assert.equal(tabs.querySelector("button.active").textContent, "Профиль");

        const content = document.querySelector("#account-content");
        assert.ok(content.querySelector(".skeleton.h-280"), "loading skeleton was not rendered");

        const request = accountCalls("GET /api/v1/me")[0];
        assert.ok(request, "account API request was not sent");
        assert.equal(request.url.pathname, "/api/v1/me");
        assert.equal(request.url.search, "");
        assert.equal((request.init.method || "GET").toUpperCase(), "GET");

        pending.resolve(json(200, {
            data: { id: 1, display_name: "  <b>Новое</b>  ", avatar_url: "" },
        }));

        await waitFor(() => document.querySelector("#account-content .account-grid"));
        assert.equal(app.state.user.display_name, "<b>Новое</b>");
        const heading = document.querySelector(".account-head h1");
        assert.equal(heading.textContent, "<b>Новое</b>");
        assert.equal(heading.querySelector("b"), null, "display name was interpreted as markup");
        assert.equal(document.getElementById("auth-button").textContent, "<b>Новое</b>");
        assert.deepEqual(
            JSON.parse(window.localStorage.getItem("treviewer.user")),
            { id: 1, display_name: "<b>Новое</b>" }
        );
        assert.equal(settings.panels.length, 1, "profile settings panel was not embedded");
        assert.ok(document.querySelector("#account-content .settings-panel-stub"));
        assert.equal(accountCalls("GET /api/v1/me").length, 1);
    } finally {
        settings.restore();
        window.history.replaceState(null, "", "#/");
    }
});

test("account shell ignores a refresh response after the account changes", async () => {
    const pending = deferred();
    window.localStorage.removeItem("treviewer.user");
    app.state.accountTab = "favorites";
    app.state.user = { id: 1, display_name: "Первый", avatar_url: "" };
    mockApi("GET /api/v1/me", () => pending.promise);

    const rendering = app.ext.accountShell.render();
    await waitFor(() => accountCalls("GET /api/v1/me").length === 1);

    app.state.user = { id: 2, display_name: "Второй", avatar_url: "" };
    pending.resolve(json(200, {
        data: { id: 1, display_name: "Устаревшее", avatar_url: "" },
    }));
    await rendering;

    assert.equal(app.state.user.display_name, "Второй");
    assert.equal(document.querySelector(".account-head h1").textContent, "Первый");
    assert.equal(window.localStorage.getItem("treviewer.user"), null);
    assert.notEqual(document.getElementById("auth-button").textContent, "Устаревшее");
    assert.equal(accountCalls("GET /api/v1/me/favorites").length, 0);
});

test("account shell ignores a refresh response after the page is detached", async () => {
    const pending = deferred();
    window.localStorage.removeItem("treviewer.user");
    app.state.accountTab = "favorites";
    app.state.user = { id: 1, display_name: "Первый", avatar_url: "" };
    mockApi("GET /api/v1/me", () => pending.promise);
    const headerBefore = document.getElementById("auth-button").textContent;

    const rendering = app.ext.accountShell.render();
    await waitFor(() => accountCalls("GET /api/v1/me").length === 1);
    const page = document.querySelector("#main-content .account");
    assert.ok(page, "account page was not rendered");
    page.remove();

    pending.resolve(json(200, {
        data: { id: 1, display_name: "Устаревшее", avatar_url: "" },
    }));
    await rendering;

    assert.equal(app.state.user.display_name, "Первый");
    assert.equal(window.localStorage.getItem("treviewer.user"), null);
    assert.equal(document.getElementById("auth-button").textContent, headerBefore);
    assert.equal(accountCalls("GET /api/v1/me/favorites").length, 0);
    assert.equal(document.querySelector(".account-head h1"), null);
});

test("account shell tabs select and dispatch profile, favorites, marks and friends", async () => {
    const settings = stubSettingsPanel();
    const profile = app.ext.profile;
    const accountTabs = app.ext.accountTabs;
    const originals = {
        renderMyReviews: profile.renderMyReviews,
        renderFavorites: accountTabs.renderFavorites,
        renderMarks: accountTabs.renderMarks,
        renderFriends: accountTabs.renderFriends,
    };
    const routed = [];
    mockApi("GET /api/v1/me", () => json(200, {
        data: { id: 1, display_name: "Тест", avatar_url: "" },
    }));

    try {
        profile.renderMyReviews = async (target) => {
            routed.push({ kind: "reviews", target });
        };
        accountTabs.renderFavorites = async (target) => {
            routed.push({ kind: "favorites", target });
        };
        accountTabs.renderMarks = async (target) => {
            routed.push({ kind: "marks", target });
        };
        accountTabs.renderFriends = async (target) => {
            routed.push({ kind: "friends", target });
        };

        window.history.replaceState(null, "", "#/profile");
        window.dispatchEvent(new window.Event("hashchange"));
        await waitFor(() => document.querySelector("#account-content .account-grid"));

        const currentTabs = () => document.querySelector("#main-content .account-tabs");
        const activeLabel = () => currentTabs().querySelector("button.active")?.textContent;
        const select = (label) => {
            const control = textButton(currentTabs(), label);
            assert.ok(control, `tab ${label} was not rendered`);
            control.click();
        };

        select("Избранное");
        await waitFor(() => routed.length === 1);
        assert.equal(app.state.accountTab, "favorites");
        assert.equal(routed[0].kind, "favorites");
        assert.equal(routed[0].target.id, "account-content");
        assert.equal(activeLabel(), "Избранное");

        select("Друзья");
        await waitFor(() => routed.length === 2);
        assert.equal(app.state.accountTab, "friends");
        assert.equal(routed[1].kind, "friends");
        assert.equal(activeLabel(), "Друзья");

        select("Оценки");
        await waitFor(() => routed.length === 3);
        assert.equal(app.state.accountTab, "marks");
        assert.equal(routed[2].kind, "reviews");
        assert.equal(activeLabel(), "Оценки");

        select("Профиль");
        await waitFor(() => settings.panels.length === 2);
        assert.equal(app.state.accountTab, "profile");
        assert.equal(activeLabel(), "Профиль");
        assert.ok(document.querySelector("#account-content .settings-panel-stub"));

        delete app.ext.profile;
        select("Оценки");
        await waitFor(() => routed.length === 4);
        assert.equal(routed[3].kind, "marks");
        assert.equal(activeLabel(), "Оценки");
    } finally {
        app.ext.profile = profile;
        profile.renderMyReviews = originals.renderMyReviews;
        accountTabs.renderFavorites = originals.renderFavorites;
        accountTabs.renderMarks = originals.renderMarks;
        accountTabs.renderFriends = originals.renderFriends;
        settings.restore();
        window.history.replaceState(null, "", "#/");
    }
});

test("display name validation rejects blank names without sending PATCH", async () => {
    const settings = stubSettingsPanel();
    const toast = document.getElementById("toast-region");
    toast.replaceChildren();

    try {
        const content = await renderProfileShell();
        const input = content.querySelector("#account-display-name");
        const form = input.closest("form");
        const save = textButton(form, "Сохранить");
        assert.ok(input && form && save, "profile form was not rendered");

        input.value = "   ";
        submitForm(form);
        await waitFor(() => /Имя должно содержать/.test(toast.textContent));

        assert.equal(accountCalls("PATCH /api/v1/me").length, 0);
        assert.equal(save.disabled, false);
    } finally {
        settings.restore();
    }
});

test("display name update sends the exact PATCH payload and refreshes state, cache and header", async () => {
    const settings = stubSettingsPanel();
    const toast = document.getElementById("toast-region");
    toast.replaceChildren();
    window.localStorage.removeItem("treviewer.user");
    const payloads = [];
    mockApi("PATCH /api/v1/me", ({ init }) => {
        payloads.push(JSON.parse(init.body));
        return json(200, { data: { id: 1, display_name: "Новое имя", avatar_url: "" } });
    });

    try {
        const content = await renderProfileShell();
        const input = content.querySelector("#account-display-name");
        const form = input.closest("form");
        const save = textButton(form, "Сохранить");

        input.value = "  Новое имя  ";
        submitForm(form);
        await waitFor(() => accountCalls("PATCH /api/v1/me").length === 1);
        await waitFor(() => !save.disabled);

        const request = accountCalls("PATCH /api/v1/me")[0];
        assert.equal(request.url.pathname, "/api/v1/me");
        assert.equal(request.init.method, "PATCH");
        assert.deepEqual(payloads, [{ display_name: "Новое имя" }]);
        assert.equal(app.state.user.display_name, "Новое имя");
        assert.deepEqual(
            JSON.parse(window.localStorage.getItem("treviewer.user")),
            { id: 1, display_name: "Новое имя" }
        );
        assert.equal(document.getElementById("auth-button").textContent, "Новое имя");
        assert.match(toast.textContent, /Имя обновлено\./);
        assert.equal(save.disabled, false, "submit control was not restored after success");
    } finally {
        settings.restore();
    }
});

test("display name update surfaces API errors and restores the submit control", async () => {
    const settings = stubSettingsPanel();
    const toast = document.getElementById("toast-region");
    toast.replaceChildren();
    window.localStorage.removeItem("treviewer.user");
    mockApi("PATCH /api/v1/me", () => json(503, {
        error: { message: "Имя занято" },
    }));

    try {
        const content = await renderProfileShell();
        const input = content.querySelector("#account-display-name");
        const form = input.closest("form");
        const save = textButton(form, "Сохранить");

        input.value = "Новое имя";
        submitForm(form);
        await waitFor(() => /Имя занято/.test(toast.textContent));
        await waitFor(() => !save.disabled);

        const request = accountCalls("PATCH /api/v1/me")[0];
        assert.ok(request, "display name update request was not sent");
        assert.equal(request.url.pathname, "/api/v1/me");
        assert.equal(request.init.method, "PATCH");
        assert.equal(app.state.user.display_name, "Тест");
        assert.deepEqual(
            JSON.parse(window.localStorage.getItem("treviewer.user")),
            { id: 1, display_name: "Тест" }
        );
        assert.equal(save.disabled, false);
    } finally {
        settings.restore();
    }
});

test("password change validates length and UTF-8 byte limits before PUT", async () => {
    const settings = stubSettingsPanel();
    const toast = document.getElementById("toast-region");
    toast.replaceChildren();

    try {
        const content = await renderProfileShell();
        const oldPassword = content.querySelector("#account-old-password");
        const newPassword = content.querySelector("#account-new-password");
        const form = oldPassword.closest("form");
        const change = textButton(form, "Сменить пароль");

        oldPassword.value = "old";
        newPassword.value = "ж".repeat(7);
        assert.equal(new TextEncoder().encode(newPassword.value).length, 14);
        submitForm(form);
        await waitFor(() => /Пароль: минимум 8 символов/.test(toast.textContent));
        assert.equal(accountCalls("PUT /api/v1/me/password").length, 0);

        toast.replaceChildren();
        newPassword.value = "ж".repeat(37);
        submitForm(form);
        await waitFor(() => /Пароль: минимум 8 символов/.test(toast.textContent));
        assert.equal(accountCalls("PUT /api/v1/me/password").length, 0);
        assert.equal(change.disabled, false);
    } finally {
        settings.restore();
    }
});

test("password change sends the exact payload, emits password-changed and clears fields", async () => {
    const pending = deferred();
    const settings = stubSettingsPanel();
    const toast = document.getElementById("toast-region");
    toast.replaceChildren();
    mockApi("PUT /api/v1/me/password", () => pending.promise);
    const events = [];
    const off = app.on("password-changed", (payload) => events.push(payload));

    try {
        const content = await renderProfileShell();
        const oldPassword = content.querySelector("#account-old-password");
        const newPassword = content.querySelector("#account-new-password");
        const form = oldPassword.closest("form");
        const change = textButton(form, "Сменить пароль");

        oldPassword.value = "Старый пароль";
        newPassword.value = "Новый пароль";
        submitForm(form);
        await waitFor(() => accountCalls("PUT /api/v1/me/password").length === 1);
        assert.equal(change.disabled, true, "control stayed enabled during the request");

        pending.resolve(new Response(null, { status: 204 }));
        await waitFor(() => !change.disabled);

        const request = accountCalls("PUT /api/v1/me/password")[0];
        assert.equal(request.url.pathname, "/api/v1/me/password");
        assert.equal(request.init.method, "PUT");
        assert.deepEqual(JSON.parse(request.init.body), {
            old_password: "Старый пароль",
            new_password: "Новый пароль",
        });
        assert.deepEqual(events, [{
            oldPassword: "Старый пароль",
            newPassword: "Новый пароль",
        }]);
        assert.equal(oldPassword.value, "");
        assert.equal(newPassword.value, "");
        assert.match(toast.textContent, /Пароль изменён\./);
    } finally {
        off();
        settings.restore();
    }
});

test("password change shows API errors without clearing fields or emitting the event", async () => {
    const settings = stubSettingsPanel();
    const toast = document.getElementById("toast-region");
    toast.replaceChildren();
    mockApi("PUT /api/v1/me/password", () => json(400, {
        error: { message: "Неверный пароль" },
    }));
    const events = [];
    const off = app.on("password-changed", (payload) => events.push(payload));

    try {
        const content = await renderProfileShell();
        const oldPassword = content.querySelector("#account-old-password");
        const newPassword = content.querySelector("#account-new-password");
        const form = oldPassword.closest("form");
        const change = textButton(form, "Сменить пароль");

        oldPassword.value = "Старый пароль";
        newPassword.value = "Новый пароль";
        submitForm(form);
        await waitFor(() => /Неверный пароль/.test(toast.textContent));
        await waitFor(() => !change.disabled);

        const request = accountCalls("PUT /api/v1/me/password")[0];
        assert.ok(request, "password change request was not sent");
        assert.equal(request.url.pathname, "/api/v1/me/password");
        assert.equal(request.init.method, "PUT");
        assert.deepEqual(JSON.parse(request.init.body), {
            old_password: "Старый пароль",
            new_password: "Новый пароль",
        });

        assert.equal(oldPassword.value, "Старый пароль");
        assert.equal(newPassword.value, "Новый пароль");
        assert.equal(events.length, 0);
        assert.equal(change.disabled, false);
    } finally {
        off();
        settings.restore();
    }
});

test("password change accepts the eight-character minimum and the 72-byte multibyte maximum", async () => {
    const settings = stubSettingsPanel();
    const toast = document.getElementById("toast-region");
    toast.replaceChildren();
    const payloads = [];
    mockApi("PUT /api/v1/me/password", ({ init }) => {
        payloads.push(JSON.parse(init.body));
        return new Response(null, { status: 204 });
    });
    const events = [];
    const off = app.on("password-changed", (payload) => events.push(payload));

    try {
        const content = await renderProfileShell();
        const oldPassword = content.querySelector("#account-old-password");
        const newPassword = content.querySelector("#account-new-password");
        const form = oldPassword.closest("form");
        const change = textButton(form, "Сменить пароль");
        assert.ok(oldPassword && newPassword && form && change, "password form was not rendered");

        oldPassword.value = "synthetic-old-a";
        newPassword.value = "ж".repeat(8);
        assert.equal(new TextEncoder().encode(newPassword.value).length, 16);
        submitForm(form);
        await waitFor(() => accountCalls("PUT /api/v1/me/password").length === 1);
        await waitFor(() => !change.disabled);

        oldPassword.value = "synthetic-old-b";
        newPassword.value = "ж".repeat(36);
        submitForm(form);
        await waitFor(() => accountCalls("PUT /api/v1/me/password").length === 2);
        await waitFor(() => !change.disabled);

        const requests = accountCalls("PUT /api/v1/me/password");
        assert.deepEqual(
            requests.map((request) => request.url.pathname),
            ["/api/v1/me/password", "/api/v1/me/password"]
        );
        assert.ok(requests.every((request) => request.init.method === "PUT"));
        assert.deepEqual(payloads, [
            { old_password: "synthetic-old-a", new_password: "ж".repeat(8) },
            { old_password: "synthetic-old-b", new_password: "ж".repeat(36) },
        ]);
        assert.deepEqual(events, [
            { oldPassword: "synthetic-old-a", newPassword: "ж".repeat(8) },
            { oldPassword: "synthetic-old-b", newPassword: "ж".repeat(36) },
        ]);
        assert.equal(new TextEncoder().encode("ж".repeat(36)).length, 72);
        assert.equal(oldPassword.value, "");
        assert.equal(newPassword.value, "");
        assert.equal(change.disabled, false);

        toast.replaceChildren();
        oldPassword.value = "synthetic-old-c";
        newPassword.value = "ж".repeat(37);
        submitForm(form);
        await waitFor(() => /не более 72 байт/.test(toast.textContent));

        assert.equal(new TextEncoder().encode("ж".repeat(37)).length, 74);
        assert.equal(accountCalls("PUT /api/v1/me/password").length, 2);
        assert.equal(oldPassword.value, "synthetic-old-c");
        assert.equal(newPassword.value, "ж".repeat(37));
        assert.equal(change.disabled, false);
    } finally {
        off();
        settings.restore();
    }
});

test("delete account modal opens with a required password field and closes on cancel without a deletion request", async () => {
    const settings = stubSettingsPanel();

    try {
        const content = await renderProfileShell();
        const danger = content.querySelector(".danger-zone");
        assert.ok(danger, "danger zone was not rendered");
        assert.match(danger.textContent, /без возможности восстановления/);
        const open = textButton(danger, "Удалить аккаунт");
        assert.ok(open, "delete account control was not rendered");
        open.click();

        const password = await waitFor(() => document.getElementById("delete-account-password"));
        const modalRoot = document.getElementById("modal-root");
        assert.match(modalRoot.textContent, /Удаление аккаунта/);
        assert.match(modalRoot.textContent, /Это действие необратимо/);
        assert.match(modalRoot.textContent, /Текущий пароль/);
        assert.equal(password.type, "password");
        assert.equal(password.required, true);
        assert.equal(password.getAttribute("required"), "required");
        const form = password.closest("form");
        assert.ok(textButton(form, "Удалить навсегда"));
        assert.equal(form.querySelectorAll('input[type="password"]').length, 1);
        assert.equal(
            accountCalls("POST /api/v1/me/delete").length,
            0,
            "opening the modal must not delete the account"
        );

        closeModals();
        assert.equal(modalRoot.childElementCount, 0);
        assert.equal(
            accountCalls("POST /api/v1/me/delete").length,
            0,
            "canceling the modal must not delete the account"
        );
        assert.equal(
            accountCalls("POST /api/v1/auth/logout").length,
            0,
            "canceling the modal must not sign out"
        );
    } finally {
        settings.restore();
    }
});

test("account deletion sends the exact password, signs out, redirects and shows a toast", async () => {
    const pending = deferred();
    const settings = stubSettingsPanel();
    const toast = document.getElementById("toast-region");
    toast.replaceChildren();
    window.localStorage.removeItem("treviewer.user");
    window.history.replaceState(null, "", "#/profile");
    const payloads = [];
    mockApi("POST /api/v1/me/delete", ({ init }) => {
        payloads.push(JSON.parse(init.body));
        return pending.promise;
    });
    mockApi("POST /api/v1/auth/logout", () => new Response(null, { status: 204 }));

    try {
        const content = await renderProfileShell();
        const open = textButton(content.querySelector(".danger-zone"), "Удалить аккаунт");
        open.click();

        const password = await waitFor(() => document.getElementById("delete-account-password"));
        const form = password.closest("form");
        const remove = textButton(form, "Удалить навсегда");
        password.value = "секрет";
        submitForm(form);

        await waitFor(() => accountCalls("POST /api/v1/me/delete").length === 1);
        assert.equal(remove.disabled, true, "control stayed enabled during the request");
        assert.equal(app.state.user.id, 1, "account was signed out before deletion completed");
        assert.ok(window.localStorage.getItem("treviewer.user"), "user cache was cleared before deletion completed");
        assert.equal(
            accountCalls("POST /api/v1/auth/logout").length,
            0,
            "account must not be signed out before deletion completes"
        );
        assert.equal(window.location.hash, "#/profile", "account must not redirect before deletion completes");

        pending.resolve(new Response(null, { status: 204 }));
        await waitFor(() => app.state.user === null);

        const request = accountCalls("POST /api/v1/me/delete")[0];
        assert.equal(request.url.pathname, "/api/v1/me/delete");
        assert.equal(request.url.search, "");
        assert.equal(request.init.method, "POST");
        assert.deepEqual(payloads, [{ password: "секрет" }]);
        assert.equal(accountCalls("POST /api/v1/me/delete").length, 1);
        assert.equal(document.getElementById("modal-root").childElementCount, 0);
        assert.equal(window.location.hash, "#/");
        assert.match(toast.textContent, /Аккаунт удалён\./);
        assert.doesNotMatch(
            toast.textContent,
            /Вы вышли из аккаунта\./,
            "signOut(false) must not add the generic sign-out toast"
        );
        assert.equal(window.localStorage.getItem("treviewer.user"), null);
        assert.equal(app.state.user, null, "account was not signed out locally");
        // signOut(false) clears the session locally and issues the single
        // standard logout request; the delete handler must not add another.
        assert.equal(
            accountCalls("POST /api/v1/auth/logout").length,
            1,
            "the delete flow must not send a second logout request"
        );
        await waitFor(() => !remove.disabled);
        assert.equal(remove.disabled, false);
    } finally {
        settings.restore();
        window.history.replaceState(null, "", "#/");
    }
});

test("account deletion surfaces API errors, stays retryable and does not sign out or redirect", async () => {
    const settings = stubSettingsPanel();
    const toast = document.getElementById("toast-region");
    toast.replaceChildren();
    window.history.replaceState(null, "", "#/profile");
    let fail = true;
    const payloads = [];
    mockApi("POST /api/v1/me/delete", ({ init }) => {
        payloads.push(JSON.parse(init.body));
        if (fail) {
            fail = false;
            return json(403, { error: { message: "Неверный пароль" } });
        }
        return new Response(null, { status: 204 });
    });
    mockApi("POST /api/v1/auth/logout", () => new Response(null, { status: 204 }));

    try {
        const content = await renderProfileShell();
        const open = textButton(content.querySelector(".danger-zone"), "Удалить аккаунт");
        open.click();

        const password = await waitFor(() => document.getElementById("delete-account-password"));
        const form = password.closest("form");
        const remove = textButton(form, "Удалить навсегда");
        password.value = "неверный";
        submitForm(form);

        await waitFor(() => /Неверный пароль/.test(toast.textContent));
        await waitFor(() => !remove.disabled);

        const requests = accountCalls("POST /api/v1/me/delete");
        assert.equal(requests.length, 1);
        assert.equal(requests[0].url.pathname, "/api/v1/me/delete");
        assert.equal(requests[0].url.search, "");
        assert.equal(requests[0].init.method, "POST");
        assert.deepEqual(payloads, [{ password: "неверный" }]);
        assert.equal(app.state.user.id, 1, "failure must not sign out");
        assert.deepEqual(
            JSON.parse(window.localStorage.getItem("treviewer.user")),
            { id: 1, display_name: "Тест" },
            "failure must not clear the user cache"
        );
        assert.ok(document.getElementById("delete-account-password"), "modal closed after failure");
        assert.ok(form.isConnected, "delete form was detached after failure");
        assert.equal(password.value, "неверный", "failure should keep the dialog retryable");
        assert.equal(remove.disabled, false, "submit control was not restored after failure");
        assert.equal(window.location.hash, "#/profile", "failure must not redirect");
        assert.equal(
            accountCalls("POST /api/v1/auth/logout").length,
            0,
            "failure must not trigger a logout request"
        );

        toast.replaceChildren();
        password.value = "верный";
        submitForm(form);

        await waitFor(() => app.state.user === null);
        assert.deepEqual(payloads, [
            { password: "неверный" },
            { password: "верный" },
        ]);
        assert.equal(document.getElementById("modal-root").childElementCount, 0);
        assert.equal(window.location.hash, "#/");
        assert.match(toast.textContent, /Аккаунт удалён\./);
    } finally {
        closeModals();
        settings.restore();
        window.history.replaceState(null, "", "#/");
    }
});

test("account-shell.js is loaded exactly once after account-tabs.js and before app.js in the browser and test harness", () => {
    const featureFiles = {
        profile: "profile.js",
        messenger: "messenger.js",
        auth: "auth.js",
        comments: "comments.js",
        player: "player.js",
        accountTabs: "account-tabs.js",
        accountShell: "account-shell.js",
        genreCollections: "genre-collections.js",
        catalogControls: "catalog-controls.js",
        catalogPage: "catalog-page.js",
        catalogSearch: "catalog-search.js",
        catalogCards: "catalog-cards.js",
        movieDetail: "movie-detail.js",
        socialState: "social-state.js",
        moviePage: "movie-page.js",
        modalUI: "modal-ui.js",
    };
    const featureOrder = Object.values(featureFiles);
    assert.equal(
        Object.keys(featureFiles).filter((name) => name === "moviePage").length,
        1,
        "the shared feature inventory must list moviePage exactly once"
    );
    assert.ok(
        featureOrder.indexOf("movie-page.js") >
            featureOrder.indexOf("social-state.js"),
        "moviePage must follow socialState in the shared feature inventory"
    );
    assert.equal(
        Object.keys(featureFiles).filter((name) => name === "modalUI").length,
        1,
        "the shared feature inventory must list modalUI exactly once"
    );
    assert.ok(
        featureOrder.indexOf("modal-ui.js") >
            featureOrder.indexOf("movie-page.js"),
        "modalUI must follow moviePage in the shared feature inventory"
    );
    const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
    const browserScriptTags = [...html.matchAll(/<script\b([^>]*)><\/script>/g)]
        .map((match) => match[1]);
    const browserScripts = browserScriptTags
        .map((attrs) => attrs.match(/\bsrc="([^"]+)"/)?.[1])
        .filter(Boolean);
    const appIndex = browserScripts.indexOf("app.js");
    const browserAccountTabsIndex = browserScripts.indexOf("account-tabs.js");

    for (const attrs of browserScriptTags) {
        const src = attrs.match(/\bsrc="([^"]+)"/)?.[1];
        if (src) {
            assert.match(attrs, /\bdefer\b/, `${src} must remain deferred`);
        }
    }

    assert.equal(
        browserScripts.filter((src) => src === "account-tabs.js").length,
        1,
        "index.html must reference account-tabs.js exactly once"
    );
    assert.ok(
        browserAccountTabsIndex >= 0,
        "index.html must load account-tabs.js"
    );
    assert.equal(
        browserScripts.filter((src) => src === "account-shell.js").length,
        1,
        "index.html must reference account-shell.js exactly once"
    );
    assert.equal(
        browserScripts.filter((src) => src === "app.js").length,
        1,
        "index.html must reference app.js exactly once"
    );
    assert.ok(
        browserScripts.indexOf("account-shell.js") > browserAccountTabsIndex,
        "account-shell.js must load after account-tabs.js"
    );
    assert.ok(
        browserScripts.indexOf("account-shell.js") < appIndex,
        "account-shell.js must load before app.js"
    );
    assert.ok(
        browserScripts.indexOf("genre-collections.js") > browserScripts.indexOf("account-shell.js"),
        "genre-collections.js must load after account-shell.js"
    );
    assert.equal(
        browserScripts.filter((src) => src === "catalog-controls.js").length,
        1,
        "index.html must reference catalog-controls.js exactly once"
    );
    assert.ok(
        browserScripts.indexOf("catalog-controls.js") > browserScripts.indexOf("genre-collections.js"),
        "catalog-controls.js must load after genre-collections.js"
    );
    assert.ok(
        browserScripts.indexOf("catalog-controls.js") < appIndex,
        "catalog-controls.js must load before app.js"
    );
    assert.equal(
        browserScripts.filter((src) => src === "catalog-page.js").length,
        1,
        "index.html must reference catalog-page.js exactly once"
    );
    assert.ok(
        browserScripts.indexOf("catalog-page.js") > browserScripts.indexOf("catalog-controls.js"),
        "catalog-page.js must load after catalog-controls.js"
    );
    assert.ok(
        browserScripts.indexOf("catalog-page.js") < appIndex,
        "catalog-page.js must load before app.js"
    );
    assert.equal(
        browserScripts.filter((src) => src === "catalog-search.js").length,
        1,
        "index.html must reference catalog-search.js exactly once"
    );
    assert.ok(
        browserScripts.indexOf("catalog-search.js") > browserScripts.indexOf("catalog-page.js"),
        "catalog-search.js must load after catalog-page.js"
    );
    assert.ok(
        browserScripts.indexOf("catalog-search.js") < appIndex,
        "catalog-search.js must load before app.js"
    );
    assert.equal(
        browserScripts.filter((src) => src === "movie-detail.js").length,
        1,
        "index.html must reference movie-detail.js exactly once"
    );
    assert.ok(
        browserScripts.indexOf("movie-detail.js") > browserScripts.indexOf("catalog-cards.js"),
        "movie-detail.js must load after catalog-cards.js"
    );
    assert.ok(
        browserScripts.indexOf("movie-detail.js") < appIndex,
        "movie-detail.js must load before app.js"
    );
    assert.equal(
        browserScripts.filter((src) => src === "social-state.js").length,
        1,
        "index.html must reference social-state.js exactly once"
    );
    assert.ok(
        browserScripts.indexOf("social-state.js") > browserScripts.indexOf("movie-detail.js"),
        "social-state.js must load after movie-detail.js"
    );
    assert.ok(
        browserScripts.indexOf("social-state.js") < appIndex,
        "social-state.js must load before app.js"
    );
    assert.equal(
        browserScripts.filter((src) => src === "movie-page.js").length,
        1,
        "index.html must reference movie-page.js exactly once"
    );
    assert.ok(
        browserScripts.indexOf("movie-page.js") > browserScripts.indexOf("social-state.js"),
        "movie-page.js must load after social-state.js"
    );
    assert.ok(
        browserScripts.indexOf("movie-page.js") < appIndex,
        "movie-page.js must load before app.js"
    );
    assert.equal(
        browserScripts.filter((src) => src === "modal-ui.js").length,
        1,
        "index.html must reference modal-ui.js exactly once"
    );
    assert.ok(
        browserScripts.indexOf("modal-ui.js") > browserScripts.indexOf("movie-page.js"),
        "modal-ui.js must load after movie-page.js"
    );
    assert.ok(
        browserScripts.indexOf("modal-ui.js") < appIndex,
        "modal-ui.js must load before app.js"
    );

    assert.deepEqual(
        REGISTERED_FEATURES,
        Object.keys(featureFiles).sort(),
        "the registered feature set changed without updating the load-order check"
    );
    for (const [featureName, file] of Object.entries(featureFiles)) {
        assert.equal(
            browserScripts.filter((src) => src === file).length,
            1,
            `index.html must reference ${file} exactly once (${featureName})`
        );
        assert.ok(
            browserScripts.indexOf(file) < appIndex,
            `${file} must load before app.js (${featureName})`
        );
    }
    assert.deepEqual(
        browserScripts.filter((src) => featureOrder.includes(src)),
        featureOrder,
        "index.html must load every feature in the shared inventory order"
    );

    const harness = fs.readFileSync(path.join(ROOT, "tests", "setup.js"), "utf8");
    const harnessRequires = [...harness.matchAll(/require\(path\.join\(ROOT, "([^"]+)"\)\)/g)]
        .map((match) => match[1]);
    const harnessAppIndex = harnessRequires.indexOf("app.js");
    const harnessAccountTabsIndex = harnessRequires.indexOf("account-tabs.js");

    assert.equal(
        harnessRequires.filter((name) => name === "account-tabs.js").length,
        1,
        "tests/setup.js must require account-tabs.js exactly once"
    );
    assert.ok(
        harnessAccountTabsIndex >= 0,
        "tests/setup.js must require account-tabs.js"
    );
    assert.equal(
        harnessRequires.filter((name) => name === "account-shell.js").length,
        1,
        "tests/setup.js must require account-shell.js exactly once"
    );
    assert.equal(
        harnessRequires.filter((name) => name === "app.js").length,
        1,
        "tests/setup.js must require app.js exactly once"
    );
    assert.ok(
        harnessRequires.indexOf("account-shell.js") > harnessAccountTabsIndex,
        "account-shell.js must be required after account-tabs.js"
    );
    assert.ok(
        harnessRequires.indexOf("account-shell.js") < harnessAppIndex,
        "account-shell.js must be required before app.js"
    );
    assert.ok(
        harnessRequires.indexOf("genre-collections.js") > harnessRequires.indexOf("account-shell.js"),
        "genre-collections.js must be required after account-shell.js"
    );
    assert.equal(
        harnessRequires.filter((name) => name === "catalog-controls.js").length,
        1,
        "tests/setup.js must require catalog-controls.js exactly once"
    );
    assert.ok(
        harnessRequires.indexOf("catalog-controls.js") > harnessRequires.indexOf("genre-collections.js"),
        "catalog-controls.js must be required after genre-collections.js"
    );
    assert.ok(
        harnessRequires.indexOf("catalog-controls.js") < harnessAppIndex,
        "catalog-controls.js must be required before app.js"
    );
    assert.equal(
        harnessRequires.filter((name) => name === "catalog-page.js").length,
        1,
        "tests/setup.js must require catalog-page.js exactly once"
    );
    assert.ok(
        harnessRequires.indexOf("catalog-page.js") > harnessRequires.indexOf("catalog-controls.js"),
        "catalog-page.js must be required after catalog-controls.js"
    );
    assert.ok(
        harnessRequires.indexOf("catalog-page.js") < harnessAppIndex,
        "catalog-page.js must be required before app.js"
    );
    assert.equal(
        harnessRequires.filter((name) => name === "catalog-search.js").length,
        1,
        "tests/setup.js must require catalog-search.js exactly once"
    );
    assert.ok(
        harnessRequires.indexOf("catalog-search.js") > harnessRequires.indexOf("catalog-page.js"),
        "catalog-search.js must be required after catalog-page.js"
    );
    assert.ok(
        harnessRequires.indexOf("catalog-search.js") < harnessAppIndex,
        "catalog-search.js must be required before app.js"
    );
    assert.equal(
        harnessRequires.filter((name) => name === "movie-detail.js").length,
        1,
        "tests/setup.js must require movie-detail.js exactly once"
    );
    assert.ok(
        harnessRequires.indexOf("movie-detail.js") > harnessRequires.indexOf("catalog-cards.js"),
        "movie-detail.js must be required after catalog-cards.js"
    );
    assert.ok(
        harnessRequires.indexOf("movie-detail.js") < harnessAppIndex,
        "movie-detail.js must be required before app.js"
    );
    assert.equal(
        harnessRequires.filter((name) => name === "social-state.js").length,
        1,
        "tests/setup.js must require social-state.js exactly once"
    );
    assert.ok(
        harnessRequires.indexOf("social-state.js") > harnessRequires.indexOf("movie-detail.js"),
        "social-state.js must be required after movie-detail.js"
    );
    assert.ok(
        harnessRequires.indexOf("social-state.js") < harnessAppIndex,
        "social-state.js must be required before app.js"
    );
    assert.equal(
        harnessRequires.filter((name) => name === "movie-page.js").length,
        1,
        "tests/setup.js must require movie-page.js exactly once"
    );
    assert.ok(
        harnessRequires.indexOf("movie-page.js") > harnessRequires.indexOf("social-state.js"),
        "movie-page.js must be required after social-state.js"
    );
    assert.ok(
        harnessRequires.indexOf("movie-page.js") < harnessAppIndex,
        "movie-page.js must be required before app.js"
    );
    assert.equal(
        harnessRequires.filter((name) => name === "modal-ui.js").length,
        1,
        "tests/setup.js must require modal-ui.js exactly once"
    );
    assert.ok(
        harnessRequires.indexOf("modal-ui.js") > harnessRequires.indexOf("movie-page.js"),
        "modal-ui.js must be required after movie-page.js"
    );
    assert.ok(
        harnessRequires.indexOf("modal-ui.js") < harnessAppIndex,
        "modal-ui.js must be required before app.js"
    );
    for (const [featureName, file] of Object.entries(featureFiles)) {
        assert.equal(
            harnessRequires.filter((name) => name === file).length,
            1,
            `tests/setup.js must require ${file} exactly once (${featureName})`
        );
        assert.ok(
            harnessRequires.indexOf(file) < harnessAppIndex,
            `${file} must be required before app.js (${featureName})`
        );
    }
    assert.deepEqual(
        harnessRequires.filter((name) => featureOrder.includes(name)),
        featureOrder,
        "tests/setup.js must require every feature in the shared inventory order"
    );
});

test("account-shell.js is listed exactly once in lint, coverage, Docker and release packaging", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
    const lintChecks = [...pkg.scripts.lint.matchAll(/node --check ([^\s&]+)/g)]
        .map((match) => match[1]);
    const coverageIncludes = [...pkg.scripts.coverage.matchAll(/--test-coverage-include=([^\s&]+)/g)]
        .map((match) => match[1]);

    assert.equal(
        lintChecks.filter((name) => name === "account-shell.js").length,
        1,
        "lint must check account-shell.js exactly once"
    );
    assert.equal(
        coverageIncludes.filter((name) => name === "account-shell.js").length,
        1,
        "coverage must include account-shell.js exactly once"
    );

    const dockerfile = fs.readFileSync(path.join(ROOT, "Dockerfile"), "utf8");
    const staticCopy = dockerfile.match(/^COPY\s+--chown=101:101\s+(.+?)\s+\/usr\/share\/nginx\/html\/\s*$/m);
    assert.ok(staticCopy, "Docker static asset COPY directive was not found");
    const dockerAssets = staticCopy[1].trim().split(/\s+/);

    assert.equal(
        dockerAssets.filter((name) => name === "account-shell.js").length,
        1,
        "Docker static COPY list must contain account-shell.js exactly once"
    );

    const release = fs.readFileSync(path.join(ROOT, ".github", "workflows", "release.yml"), "utf8");
    const archive = release.match(/tar\s+-czf\s+"\$\{IMAGE\}-static-\$\{VERSION\}\.tar\.gz"\s+([^\n]+)/);
    assert.ok(archive, "release static archive directive was not found");
    const archiveAssets = archive[1].trim().split(/\s+/);

    assert.equal(
        archiveAssets.filter((name) => name === "account-shell.js").length,
        1,
        "release static archive list must contain account-shell.js exactly once"
    );
});
