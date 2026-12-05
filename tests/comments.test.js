"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
    app,
    document,
    window,
    calls,
    json,
    mockApi,
    resetApi,
    flush,
    waitFor,
} = require("./setup");

const MOVIE_ID = 910001;
const MOVIE = {
    id: MOVIE_ID,
    name: "Фильм с обсуждением",
    year: 2024,
    type: "movie",
};
const COMMENT_ERROR = "Комментарий должен содержать от 1 до 300 символов.";
const OWNER = {
    id: 7,
    display_name: "Анна",
    avatar_url: "",
};
const ROOT = path.join(__dirname, "..");

function readProjectFile(relativePath) {
    return fs.readFileSync(path.join(ROOT, relativePath), "utf8");
}

function countToken(tokens, token) {
    return tokens.filter((item) => item === token).length;
}

function htmlScriptEntries(source) {
    return [...source.matchAll(/<script\b([^>]*)>\s*<\/script>/gi)].map(
        (match) => {
            const attrs = match[1];
            const src = /\bsrc\s*=\s*"([^"]+)"/i.exec(attrs);

            return { src: src ? src[1] : "", attrs };
        }
    );
}

function testLoaderEntries(source) {
    return [
        ...source.matchAll(
            /require\(\s*path\.join\(\s*ROOT\s*,\s*"([^"]+\.js)"\s*\)\s*\)/g
        ),
    ].map((match) => match[1]);
}

function nodeCheckTargets(command) {
    const tokens = command.split(/\s+/);

    return tokens
        .map((token, index) => (token === "--check" ? tokens[index + 1] : null))
        .filter(Boolean);
}

function coverageIncludes(command) {
    return command
        .split(/\s+/)
        .filter((token) => token.startsWith("--test-coverage-include="))
        .map((token) => token.slice("--test-coverage-include=".length));
}

function dockerCopyInstructions(source) {
    const instructions = [];
    let current = "";

    for (const line of source.split(/\r?\n/)) {
        const trimmed = line.trim();

        if (!current && !/^COPY\b/i.test(trimmed)) {
            continue;
        }

        current = current ? `${current} ${trimmed}` : trimmed;

        if (current.endsWith("\\")) {
            current = current.slice(0, -1).trimEnd();
            continue;
        }

        instructions.push(current);
        current = "";
    }

    if (current) {
        instructions.push(current);
    }

    return instructions;
}

function dockerStaticSources(source) {
    return dockerCopyInstructions(source)
        .map((instruction) => {
            const tokens = instruction.split(/\s+/);
            const destination = tokens.at(-1);
            const sources = tokens
                .slice(1, -1)
                .filter((token) => !token.startsWith("--"));

            return { destination, sources };
        })
        .filter(({ destination }) =>
            /^\/usr\/share\/nginx\/html\/?$/.test(destination)
        )
        .flatMap(({ sources }) => sources);
}

function releaseStaticArchives(source) {
    const archives = [];

    for (const line of source.split(/\r?\n/)) {
        const tokens = line.trim().split(/\s+/);
        const tarIndex = tokens.indexOf("tar");

        if (tarIndex === -1 || tokens[tarIndex + 1] !== "-czf") {
            continue;
        }

        const archive = tokens[tarIndex + 2] || "";

        if (!archive.includes("static")) {
            continue;
        }

        archives.push({
            archive,
            sources: tokens.slice(tarIndex + 3).filter(Boolean),
        });
    }

    return archives;
}

function mainContent() {
    return document.getElementById("main-content");
}

function toastRegion() {
    return document.getElementById("toast-region");
}

function lastToast() {
    return toastRegion().lastElementChild;
}

function closeOpenModal() {
    const close = document.querySelector("#modal-root .close-button");

    if (close) {
        close.click();
    } else {
        document.getElementById("modal-root").replaceChildren();
    }

    document.querySelectorAll("[inert]").forEach((element) => {
        element.inert = false;
    });
}

function resetSurfaces() {
    closeOpenModal();
    toastRegion().replaceChildren();
    app.state.user = null;
    app.state.favorites.clear();
    app.state.marks.clear();
}

function setRoute(hash) {
    window.history.replaceState(null, "", `/${hash}`);
    window.dispatchEvent(
        new window.Event("hashchange", {
            bubbles: true,
        })
    );
}

function mockSocialState() {
    mockApi("GET /api/v1/me/favorites", () => json(200, { data: [] }));
    mockApi("GET /api/v1/me/marks", () => json(200, { data: [] }));
}

function mockMovie(comments) {
    mockApi(`GET /api/v1/movies/${MOVIE_ID}`, () =>
        json(200, { data: MOVIE })
    );
    mockApi(`GET /api/v1/movies/${MOVIE_ID}/comments`, () =>
        json(200, { data: comments })
    );
}

async function renderComments(comments, user = null) {
    app.state.user = user;

    if (user) {
        mockSocialState();
    }

    mockMovie(comments);
    setRoute(`#/movie/${MOVIE_ID}`);

    return waitFor(() => {
        const section = document.getElementById("comments-section");
        const list = document.getElementById("comments-list");

        return section && list ? section : null;
    });
}

function comment(overrides) {
    return {
        id: 1,
        user_id: 7,
        author_name: "Анна",
        text: "Комментарий",
        parent_id: null,
        ...overrides,
    };
}

function commentItems(root) {
    return [...root.querySelectorAll(".comment")];
}

function replyItems(thread) {
    const box = thread.querySelector(".comment-replies");

    assert.ok(box, "comment thread is missing its replies container");

    return [...box.children].filter((element) =>
        element.classList.contains("comment")
    );
}

function findButton(scope, text) {
    return [...scope.querySelectorAll("button")].find(
        (item) => item.textContent === text
    );
}

function submitForm(form) {
    form.dispatchEvent(
        new window.Event("submit", {
            bubbles: true,
            cancelable: true,
        })
    );
}

function lastCall(key) {
    return [...calls].reverse().find((call) => call.key === key);
}

function requestBody(call) {
    return call && call.init.body !== undefined
        ? JSON.parse(call.init.body)
        : undefined;
}

function deferred() {
    let resolve;
    const promise = new Promise((done) => {
        resolve = done;
    });

    return { promise, resolve };
}

test.beforeEach(async () => {
    resetApi();
    resetSurfaces();
    setRoute("#/");
    await flush(10);
});

test("index.html loads comments.js exactly once after auth.js and before app.js", () => {
    const scripts = htmlScriptEntries(readProjectFile("index.html")).filter(
        ({ src }) => src
    );
    const sources = scripts.map(({ src }) => src);
    const authIndex = sources.indexOf("auth.js");
    const commentsIndex = sources.indexOf("comments.js");
    const appIndex = sources.indexOf("app.js");

    assert.equal(countToken(sources, "comments.js"), 1);
    assert.match(
        scripts[commentsIndex].attrs,
        /\bdefer\b/i,
        "the comments script must stay deferred"
    );
    assert.ok(authIndex >= 0, "auth.js must be loaded in index.html");
    assert.ok(
        commentsIndex > authIndex,
        "comments.js must load after auth.js in index.html"
    );
    assert.ok(
        appIndex > commentsIndex,
        "comments.js must load before app.js in index.html"
    );
});

test("test harness loads comments.js exactly once after auth.js and before app.js", () => {
    const loaded = testLoaderEntries(readProjectFile("tests/setup.js"));
    const authIndex = loaded.indexOf("auth.js");
    const commentsIndex = loaded.indexOf("comments.js");
    const appIndex = loaded.indexOf("app.js");

    assert.equal(countToken(loaded, "comments.js"), 1);
    assert.ok(authIndex >= 0, "auth.js must be loaded by the test harness");
    assert.ok(
        commentsIndex > authIndex,
        "comments.js must load after auth.js in the test harness"
    );
    assert.ok(
        appIndex > commentsIndex,
        "comments.js must load before app.js in the test harness"
    );
});

test("lint and coverage commands each check comments.js exactly once", () => {
    const scripts = JSON.parse(readProjectFile("package.json")).scripts;
    const lintTargets = nodeCheckTargets(scripts.lint);
    const coverageTargets = coverageIncludes(scripts.coverage);

    assert.equal(countToken(lintTargets, "comments.js"), 1);
    assert.equal(countToken(coverageTargets, "comments.js"), 1);
    assert.ok(lintTargets.includes("auth.js"));
    assert.ok(coverageTargets.includes("auth.js"));
});

test("Docker static copy and release archive each include comments.js exactly once", () => {
    const dockerSources = dockerStaticSources(readProjectFile("Dockerfile"));
    const releaseArchives = releaseStaticArchives(
        readProjectFile(".github/workflows/release.yml")
    );

    assert.equal(countToken(dockerSources, "comments.js"), 1);
    assert.ok(dockerSources.includes("auth.js"));
    assert.ok(dockerSources.includes("app.js"));

    assert.equal(
        releaseArchives.length,
        1,
        "expected one static release archive command"
    );
    assert.equal(countToken(releaseArchives[0].sources, "comments.js"), 1);
    assert.ok(releaseArchives[0].sources.includes("auth.js"));
    assert.ok(releaseArchives[0].sources.includes("app.js"));
});

test("comments feature is registered with its public rendering and validation contract", () => {
    assert.ok(app.ext.comments, "comments feature is not registered in ext");
    assert.equal(app.ext.comments.name, "comments");
    assert.equal(typeof app.ext.comments.render, "function");
    assert.equal(typeof app.ext.comments.validate, "function");
    assert.equal(typeof app.validateComment, "function");
});

test("movie route loads page 1 limit 50 and renders roots with ordered one-level replies", async () => {
    const comments = [
        comment({
            id: 40,
            user_id: 7,
            author_name: "Анна",
            text: "Корень два",
        }),
        comment({
            id: 10,
            user_id: 8,
            author_name: "Борис",
            text: "Корень один",
        }),
        comment({
            id: 30,
            user_id: 8,
            author_name: "Борис",
            text: "Ответ четыре",
            parent_id: 10,
        }),
        comment({
            id: 11,
            user_id: 7,
            author_name: "Анна",
            text: "Ответ один",
            parent_id: 10,
        }),
        comment({
            id: 13,
            user_id: 7,
            author_name: "Анна",
            text: "Ответ три",
            parent_id: 10,
        }),
        comment({
            id: 12,
            user_id: 8,
            author_name: "Борис",
            text: "Ответ два",
            parent_id: 10,
        }),
    ];

    const section = await renderComments(comments);

    assert.ok(mainContent().contains(section), "comments were not mounted on the movie page");
    assert.equal(section.querySelector("h2").textContent, "Обсуждение");
    assert.equal(section.querySelector("#comment-count").textContent, "6 комментариев");

    const commentsCall = calls.find(
        ({ key }) => key === `GET /api/v1/movies/${MOVIE_ID}/comments`
    );

    assert.ok(commentsCall, "the movie route did not fetch comments");
    assert.equal(commentsCall.url.searchParams.get("page"), "1");
    assert.equal(commentsCall.url.searchParams.get("limit"), "50");

    const threads = [...section.querySelectorAll("#comments-list > .comment-thread")];

    assert.deepEqual(
        threads.map((thread) => thread.querySelector(".comment").dataset.commentId),
        ["40", "10"]
    );

    const thread = threads[1];
    const replies = replyItems(thread);

    assert.deepEqual(
        replies.map((item) => item.dataset.commentId),
        ["11", "12", "13", "30"]
    );
    assert.equal(
        thread.querySelectorAll(".comment-replies").length,
        1,
        "replies must stay one level deep"
    );
    assert.deepEqual(
        replies.map((item) => item.hidden),
        [true, true, false, false],
        "only the last two replies should be visible initially"
    );

    const more = thread.querySelector(".show-replies");

    assert.ok(more, "the reveal control for hidden replies is missing");
    assert.equal(more.textContent, "Показать ещё ответы: 2");

    more.click();

    assert.deepEqual(
        replies.map((item) => item.hidden),
        [false, false, false, false]
    );
    assert.equal(thread.querySelector(".show-replies"), null);
});

test("guest prompt renders the empty state and opens the real auth modal through the app adapter", async () => {
    const section = await renderComments([]);

    assert.equal(section.querySelector("#comment-count").textContent, "0 комментариев");
    assert.equal(
        section.querySelector(".empty").textContent,
        "Пока нет комментариев. Начните разговор."
    );
    assert.equal(section.querySelector("form.comment-form"), null);

    const signIn = [...section.querySelectorAll("button")].find(
        (item) => item.textContent === "войдите"
    );

    assert.ok(signIn, "the guest sign-in prompt is missing");
    signIn.click();

    assert.equal(
        document.querySelector("#modal-root #modal-title").textContent,
        "С возвращением"
    );
    assert.ok(
        document.querySelector("#modal-root form #auth-username"),
        "the app adapter did not open the real auth form"
    );
    assert.equal(document.querySelectorAll("#comments-section").length, 1);
});

test("edit and delete actions are shown only for comments owned by the signed-in user", async () => {
    const comments = [
        comment({
            id: 100,
            user_id: 7,
            author_name: "Анна",
            text: "Мой корень",
        }),
        comment({
            id: 101,
            user_id: 8,
            author_name: "Борис",
            text: "Чужой корень",
        }),
        comment({
            id: 102,
            user_id: 7,
            author_name: "Анна",
            text: "Мой ответ",
            parent_id: 100,
        }),
        comment({
            id: 103,
            user_id: 8,
            author_name: "Борис",
            text: "Чужой ответ",
            parent_id: 100,
        }),
    ];

    const section = await renderComments(comments, {
        id: 7,
        display_name: "Анна",
        avatar_url: "",
    });

    const items = new Map(
        commentItems(section).map((item) => [item.dataset.commentId, item])
    );

    for (const id of ["100", "102"]) {
        const actions = items.get(id).querySelector(".comment-actions");

        assert.ok(actions, `owner actions are missing for own comment ${id}`);
        assert.deepEqual(
            [...actions.querySelectorAll("button")].map((item) => item.textContent),
            ["Изменить", "Удалить"]
        );
    }

    for (const id of ["101", "103"]) {
        assert.equal(
            items.get(id).querySelector(".comment-actions"),
            null,
            `owner actions must not be shown for another user's comment ${id}`
        );
    }
});

test("comment validation accepts 1 and 300 Unicode characters and rejects empty or 301", () => {
    assert.equal(app.ext.comments.validate("я"), true);
    assert.equal(app.ext.comments.validate("😀".repeat(300)), true);
    assert.equal(app.validateComment("я".repeat(300)), true);

    for (const text of ["", "я".repeat(301), "😀".repeat(301)]) {
        toastRegion().replaceChildren();

        assert.equal(app.ext.comments.validate(text), false);
        assert.equal(lastToast()?.textContent, COMMENT_ERROR);
        assert.match(lastToast().className, /\berror\b/);
    }

    toastRegion().replaceChildren();
    assert.equal(app.validateComment(""), false);
    assert.equal(lastToast()?.textContent, COMMENT_ERROR);
});

test("comment input strips control characters and the counter tracks Unicode characters", async () => {
    const section = await renderComments([], {
        id: 7,
        display_name: "Анна",
        avatar_url: "",
    });
    const form = section.querySelector("form.comment-form");

    assert.ok(form, "the signed-in comment form is missing");

    const textarea = form.querySelector('textarea[aria-label="Текст комментария"]');
    const counter = form.querySelector(".counter");

    assert.ok(textarea, "the comment textarea is missing");
    assert.equal(counter.textContent, "0 / 300");

    textarea.value = "a\u0000b\n\tc😀";
    textarea.dispatchEvent(
        new window.Event("input", {
            bubbles: true,
        })
    );

    assert.equal(textarea.value, "abc😀");
    assert.equal(counter.textContent, "4 / 300");

    textarea.value = "😀".repeat(300);
    textarea.dispatchEvent(
        new window.Event("input", {
            bubbles: true,
        })
    );

    assert.equal(counter.textContent, "300 / 300");

    textarea.value = "";
    textarea.dispatchEvent(
        new window.Event("input", {
            bubbles: true,
        })
    );

    assert.equal(counter.textContent, "0 / 300");

    form.dispatchEvent(
        new window.Event("submit", {
            bubbles: true,
            cancelable: true,
        })
    );

    await flush(10);

    assert.equal(
        calls.some(({ key }) => key === `POST /api/v1/movies/${MOVIE_ID}/comments`),
        false,
        "an empty comment must not be submitted"
    );
    assert.equal(lastToast()?.textContent, COMMENT_ERROR);
    assert.match(lastToast().className, /\berror\b/);
});

test("root comment submit posts text, prepends the comment and resets the form", async () => {
    const comments = [
        comment({
            id: 10,
            user_id: 8,
            author_name: "Борис",
            text: "Существующий корень",
        }),
    ];

    const section = await renderComments(comments, OWNER);

    mockApi(`POST /api/v1/movies/${MOVIE_ID}/comments`, () =>
        json(201, { data: { id: 555 } })
    );

    const form = section.querySelector("form.comment-form");
    const textarea = form.querySelector(
        'textarea[aria-label="Текст комментария"]'
    );
    const counter = form.querySelector(".counter");
    const submit = findButton(form, "Опубликовать");

    textarea.value = "Новый корень";
    textarea.dispatchEvent(
        new window.Event("input", {
            bubbles: true,
        })
    );
    submitForm(form);

    const created = await waitFor(() =>
        section.querySelector('.comment[data-comment-id="555"]')
    );

    assert.equal(created.querySelector("p").textContent, "Новый корень");

    const threads = [
        ...section.querySelectorAll("#comments-list > .comment-thread"),
    ];

    assert.deepEqual(
        threads.map(
            (thread) => thread.querySelector(".comment").dataset.commentId
        ),
        ["555", "10"]
    );

    assert.equal(
        section.querySelector("#comment-count").textContent,
        "2 комментариев"
    );
    assert.equal(textarea.value, "");
    assert.equal(counter.textContent, "0 / 300");
    assert.equal(submit.disabled, false);

    const call = lastCall(`POST /api/v1/movies/${MOVIE_ID}/comments`);

    assert.equal(call.init.method, "POST");
    assert.deepEqual(requestBody(call), { text: "Новый корень" });
    assert.equal(lastToast()?.textContent, "Комментарий опубликован.");
    assert.match(lastToast().className, /\bsuccess\b/);
});

test("reply submit posts text with parent_id, appends the reply and replaces the form", async () => {
    const comments = [
        comment({
            id: 10,
            user_id: 7,
            author_name: "Анна",
            text: "Корень",
        }),
    ];

    const section = await renderComments(comments, OWNER);

    mockApi(`POST /api/v1/movies/${MOVIE_ID}/comments`, () =>
        json(201, { data: { id: 777 } })
    );

    const thread = section.querySelector("#comments-list > .comment-thread");
    const rootItem = thread.querySelector('.comment[data-comment-id="10"]');

    findButton(rootItem, "Ответить").click();

    const form = thread.querySelector(".reply-form");

    assert.ok(form, "the reply form was not opened");

    const textarea = form.querySelector('textarea[aria-label="Текст ответа"]');

    textarea.value = "Ответ на корень";
    submitForm(form);

    const reply = await waitFor(() =>
        section.querySelector('.comment[data-comment-id="777"]')
    );

    assert.equal(reply.querySelector("p").textContent, "Ответ на корень");
    assert.equal(thread.querySelector(".reply-form"), null);

    const replies = replyItems(thread);

    assert.equal(replies.at(-1).dataset.commentId, "777");
    assert.equal(replies.at(-1), reply);

    const call = lastCall(`POST /api/v1/movies/${MOVIE_ID}/comments`);

    assert.equal(call.init.method, "POST");
    assert.deepEqual(requestBody(call), {
        text: "Ответ на корень",
        parent_id: 10,
    });
});

test("edit submit patches text only and replaces the comment with the new text", async () => {
    const comments = [
        comment({
            id: 100,
            user_id: 7,
            author_name: "Анна",
            text: "Старый текст",
        }),
    ];

    const section = await renderComments(comments, OWNER);

    mockApi("PATCH /api/v1/comments/100", () =>
        json(200, { data: { id: 100, text: "Новый текст" } })
    );

    const item = section.querySelector('.comment[data-comment-id="100"]');

    findButton(item, "Изменить").click();

    const form = item.querySelector("form.comment-form");
    const textarea = form.querySelector(
        'textarea[aria-label="Изменённый комментарий"]'
    );

    assert.equal(textarea.value, "Старый текст");

    textarea.value = "Новый текст";
    submitForm(form);

    const updated = await waitFor(() => {
        const element = section.querySelector(
            '.comment[data-comment-id="100"]'
        );

        return element?.querySelector("p")?.textContent === "Новый текст"
            ? element
            : null;
    });

    assert.equal(updated.querySelector("form.comment-form"), null);

    const call = lastCall("PATCH /api/v1/comments/100");

    assert.equal(call.init.method, "PATCH");
    assert.deepEqual(requestBody(call), { text: "Новый текст" });
    assert.equal(lastToast()?.textContent, "Комментарий изменён.");
    assert.match(lastToast().className, /\bsuccess\b/);
});

test("delete confirm sends DELETE without a payload and removes the root thread", async () => {
    const comments = [
        comment({
            id: 100,
            user_id: 7,
            author_name: "Анна",
            text: "Мой корень",
        }),
        comment({
            id: 101,
            user_id: 8,
            author_name: "Борис",
            text: "Другой корень",
        }),
        comment({
            id: 102,
            user_id: 7,
            author_name: "Анна",
            text: "Мой ответ",
            parent_id: 100,
        }),
    ];

    const section = await renderComments(comments, OWNER);

    mockApi("DELETE /api/v1/comments/100", () => json(204));

    const rootItem = section.querySelector('.comment[data-comment-id="100"]');

    findButton(rootItem, "Удалить").click();

    const confirm = document.querySelector(
        "#modal-root .form-actions .danger"
    );

    assert.ok(confirm, "the delete confirmation was not opened");
    confirm.click();

    await waitFor(
        () => !section.querySelector('.comment[data-comment-id="100"]')
    );

    assert.equal(
        section.querySelector('.comment[data-comment-id="102"]'),
        null,
        "deleting a root must also remove its displayed replies"
    );
    assert.ok(
        section.querySelector('.comment[data-comment-id="101"]'),
        "unrelated roots must survive the deletion"
    );

    const call = lastCall("DELETE /api/v1/comments/100");

    assert.equal(call.init.method, "DELETE");
    assert.equal(call.init.body, undefined);
    assert.equal(lastToast()?.textContent, "Комментарий удалён.");
    assert.match(lastToast().className, /\bsuccess\b/);
    assert.equal(document.getElementById("modal-root").childElementCount, 0);
});

test("delete API failure keeps the thread, shows the error and re-enables confirm", async () => {
    const comments = [
        comment({
            id: 100,
            user_id: 7,
            author_name: "Анна",
            text: "Мой корень",
        }),
    ];

    const section = await renderComments(comments, OWNER);

    mockApi("DELETE /api/v1/comments/100", () =>
        json(500, { error: { message: "Не удалось удалить комментарий." } })
    );

    findButton(
        section.querySelector('.comment[data-comment-id="100"]'),
        "Удалить"
    ).click();

    const confirm = document.querySelector(
        "#modal-root .form-actions .danger"
    );

    confirm.click();

    await waitFor(
        () => lastToast()?.textContent === "Не удалось удалить комментарий."
    );

    assert.equal(confirm.disabled, false);
    assert.ok(section.querySelector('.comment[data-comment-id="100"]'));
    assert.ok(document.getElementById("modal-root").childElementCount > 0);
    assert.match(lastToast().className, /\berror\b/);
});

test("root post failure observes the pending disabled state and restores the form", async () => {
    const section = await renderComments([], OWNER);
    const pending = deferred();

    mockApi(`POST /api/v1/movies/${MOVIE_ID}/comments`, () => pending.promise);

    const form = section.querySelector("form.comment-form");
    const textarea = form.querySelector(
        'textarea[aria-label="Текст комментария"]'
    );
    const counter = form.querySelector(".counter");
    const submit = findButton(form, "Опубликовать");
    const value = "Текст, который не отправится";

    textarea.value = value;
    textarea.dispatchEvent(
        new window.Event("input", {
            bubbles: true,
        })
    );
    submitForm(form);

    assert.equal(
        submit.disabled,
        true,
        "submit must stay disabled while the request is pending"
    );

    pending.resolve(json(500, { error: { message: "Сервер недоступен." } }));

    await waitFor(() => lastToast()?.textContent === "Сервер недоступен.");

    assert.equal(submit.disabled, false, "submit must be re-enabled");
    assert.equal(textarea.value, value);
    assert.equal(
        counter.textContent,
        `${Array.from(value).length} / 300`
    );
    assert.equal(section.querySelectorAll(".comment").length, 0);
    assert.equal(
        section.querySelector(".empty").textContent,
        "Пока нет комментариев. Начните разговор."
    );
    assert.equal(
        section.querySelector("#comment-count").textContent,
        "0 комментариев"
    );
    assert.match(lastToast().className, /\berror\b/);
});

test("edit failure observes the pending disabled state and keeps the edit form", async () => {
    const comments = [
        comment({
            id: 100,
            user_id: 7,
            author_name: "Анна",
            text: "Исходный текст",
        }),
    ];

    const section = await renderComments(comments, OWNER);
    const pending = deferred();

    mockApi("PATCH /api/v1/comments/100", () => pending.promise);

    const item = section.querySelector('.comment[data-comment-id="100"]');

    findButton(item, "Изменить").click();

    const form = item.querySelector("form.comment-form");
    const textarea = form.querySelector(
        'textarea[aria-label="Изменённый комментарий"]'
    );
    const save = findButton(form, "Сохранить");

    textarea.value = "Правка не сохранится";
    submitForm(form);

    assert.equal(
        save.disabled,
        true,
        "save must stay disabled while the request is pending"
    );

    pending.resolve(json(500, { error: { message: "Не удалось сохранить." } }));

    await waitFor(() => lastToast()?.textContent === "Не удалось сохранить.");

    assert.equal(save.disabled, false, "save must be re-enabled");
    assert.equal(item.querySelector("form.comment-form"), form);
    assert.equal(textarea.value, "Правка не сохранится");
    assert.match(lastToast().className, /\berror\b/);
});

test("reply API failure shows the error and keeps the form and its text", async () => {
    const comments = [
        comment({
            id: 10,
            user_id: 7,
            author_name: "Анна",
            text: "Корень",
        }),
    ];

    const section = await renderComments(comments, OWNER);

    mockApi(`POST /api/v1/movies/${MOVIE_ID}/comments`, () =>
        json(500, { error: { message: "Не удалось ответить." } })
    );

    const thread = section.querySelector("#comments-list > .comment-thread");

    findButton(
        thread.querySelector('.comment[data-comment-id="10"]'),
        "Ответить"
    ).click();

    const form = thread.querySelector(".reply-form");
    const textarea = form.querySelector('textarea[aria-label="Текст ответа"]');
    const submit = findButton(form, "Ответить");

    textarea.value = "Ответ не отправится";
    submitForm(form);

    await waitFor(() => lastToast()?.textContent === "Не удалось ответить.");

    assert.equal(thread.querySelector(".reply-form"), form);
    assert.equal(textarea.value, "Ответ не отправится");
    assert.equal(submit.disabled, false);
    assert.equal(
        thread.querySelector('.comment[data-comment-id="777"]'),
        null
    );
    assert.match(lastToast().className, /\berror\b/);
});

test("comments fetch failure still renders the movie with the empty state and auth:false keeps the session", async () => {
    app.state.user = OWNER;
    mockSocialState();

    mockApi(`GET /api/v1/movies/${MOVIE_ID}`, () =>
        json(200, { data: MOVIE })
    );
    mockApi(`GET /api/v1/movies/${MOVIE_ID}/comments`, () =>
        json(401, { error: { message: "Требуется вход." } })
    );

    setRoute(`#/movie/${MOVIE_ID}`);

    const section = await waitFor(() => {
        const element = document.getElementById("comments-section");

        return element && document.getElementById("comments-list")
            ? element
            : null;
    });

    assert.match(mainContent().textContent, /Фильм с обсуждением/);
    assert.equal(
        section.querySelector(".empty").textContent,
        "Пока нет комментариев. Начните разговор."
    );
    assert.equal(
        section.querySelector("#comment-count").textContent,
        "0 комментариев"
    );
    assert.equal(app.state.user?.id, 7);
    assert.equal(
        app.isSignedIn(),
        true,
        "a failed auth:false comments fetch must not end the session"
    );

    const call = lastCall(`GET /api/v1/movies/${MOVIE_ID}/comments`);

    assert.equal(
        call.init.credentials,
        "same-origin",
        "the request keeps the same-origin cookie policy"
    );
});
