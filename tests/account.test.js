"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { app, document, json, mockApi, resetApi, waitFor, flush, calls } = require("./setup");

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
    matchingRows()[0].querySelector("button").click();

    await waitFor(() => matchingRows()[0]?.textContent.includes("7/10"));
    matchingRows()[0].querySelector("button").click();
    await waitFor(() => target.querySelectorAll(".list-item").length === 1 && !matchingRows().length &&
        target.querySelector('a[href="#/movie/789"]'));
    assert.deepEqual(calls.filter(({ key }) => key.startsWith("DELETE ")).map(({ key }) => key), [
        "DELETE /api/v1/me/marks/1271405",
        "DELETE /api/v1/me/marks/5451350",
        "DELETE /api/v1/me/marks/5451350",
    ]);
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
