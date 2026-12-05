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

const ROOT = path.join(__dirname, "..");

const AUTH_KEYS = new Set([
    "POST /api/v1/auth/login",
    "POST /api/v1/auth/register",
]);

function modalRoot() {
    return document.getElementById("modal-root");
}

function toastRegion() {
    return document.getElementById("toast-region");
}

function toastText() {
    return toastRegion().textContent;
}

function lastToast() {
    return toastRegion().lastElementChild;
}

function authRequests() {
    return calls.filter(({ key }) => AUTH_KEYS.has(key));
}

function assertNoAuthRequests() {
    const requests = authRequests().map(({ key }) => key);

    assert.deepEqual(requests, [], `unexpected auth requests: ${requests.join(", ")}`);
}

function withoutHtmlComments(source) {
    return source.replace(/<!--[\s\S]*?-->/g, "");
}

function withoutJsComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .split(/\r?\n/)
        .filter((line) => !/^\s*\/\//.test(line))
        .join("\n");
}

function operativeLines(source) {
    return source
        .split(/\r?\n/)
        .filter((line) => !/^\s*#/.test(line));
}

function withoutShellComment(command) {
    const index = command.indexOf("#");

    return index === -1 ? command : command.slice(0, index);
}

function closeOpenModal() {
    const close = modalRoot().querySelector(".close-button");

    if (close) {
        close.click();
    } else {
        modalRoot().replaceChildren();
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

function openAuth(mode) {
    app.ext.auth.open(mode);

    return modalRoot().querySelector("form");
}

function field(form, key) {
    const input = form.querySelector(`[id="auth-${key}"]`);

    assert.ok(input, `missing auth field #auth-${key}`);

    return input;
}

function fill(form, values) {
    for (const [key, value] of Object.entries(values)) {
        field(form, key).value = value;
    }
}

function submit(form) {
    form.dispatchEvent(
        new window.Event("submit", {
            bubbles: true,
            cancelable: true,
        })
    );
}

test.beforeEach(async () => {
    resetApi();
    resetSurfaces();

    if (window.location.hash !== "#/") {
        window.location.hash = "#/";
    }

    // The app boots once for the whole test process; force a clean route render.
    window.dispatchEvent(new window.Event("hashchange"));
    await flush(10);
});

test("auth feature is registered and its public open method renders both modes", () => {
    assert.ok(app.ext.auth, "auth feature is not registered in ext");
    assert.equal(app.ext.auth.name, "auth");
    assert.equal(typeof app.ext.auth.open, "function");

    app.ext.auth.open("login");
    const loginForm = modalRoot().querySelector("form");

    assert.ok(loginForm, "login form was not rendered");
    assert.equal(
        modalRoot().querySelector("#modal-title").textContent,
        "С возвращением"
    );
    assert.ok(field(loginForm, "username"));
    assert.ok(field(loginForm, "password"));
    assert.equal(
        loginForm.querySelector('[id="auth-displayName"]'),
        null,
        "login form must not render the registration-only display name"
    );
    assert.equal(
        loginForm.querySelector('button[type="submit"]').textContent,
        "Войти"
    );

    app.ext.auth.open("register");
    const registerForm = modalRoot().querySelector("form");

    assert.ok(registerForm, "registration form was not rendered");
    assert.equal(
        modalRoot().querySelector("#modal-title").textContent,
        "Создать аккаунт"
    );
    assert.ok(field(registerForm, "displayName"));
    assert.equal(
        registerForm.querySelector('button[type="submit"]').textContent,
        "Зарегистрироваться"
    );
});

test("app entry point opens the modal and .auth-switch button switches real modes", () => {
    app.state.user = null;

    const authButton = document.getElementById("auth-button");

    assert.ok(authButton, "header auth button is missing");
    assert.equal(typeof authButton.onclick, "function");

    // This is the real app adapter path: #auth-button -> openAuthModal -> ext.auth.open.
    authButton.click();

    const switchToRegister = modalRoot().querySelector(".auth-switch button");

    assert.ok(
        switchToRegister,
        ".auth-switch button missing after opening the auth modal through the app adapter"
    );
    assert.equal(switchToRegister.textContent, "Зарегистрироваться");

    switchToRegister.click();

    assert.equal(
        modalRoot().querySelector("#modal-title").textContent,
        "Создать аккаунт"
    );
    assert.ok(field(modalRoot().querySelector("form"), "displayName"));

    const switchToLogin = modalRoot().querySelector(".auth-switch button");

    assert.ok(switchToLogin, ".auth-switch button missing on the registration form");
    assert.equal(switchToLogin.textContent, "Войти");

    switchToLogin.click();

    assert.equal(
        modalRoot().querySelector("#modal-title").textContent,
        "С возвращением"
    );
});

test("client-side validation blocks invalid auth requests", async () => {
    const cases = [
        {
            mode: "login",
            values: { username: "ab", password: "validpass" },
            message: "Логин: 3–32 символа, латиница, цифры и _.",
        },
        {
            mode: "login",
            values: { username: "valid_user", password: "short" },
            message: "Пароль: минимум 8 символов и не более 72 байт.",
        },
        {
            mode: "login",
            values: { username: "valid_user", password: "p".repeat(73) },
            message: "Пароль: минимум 8 символов и не более 72 байт.",
        },
        {
            mode: "register",
            values: {
                displayName: "",
                username: "valid_user",
                password: "validpass",
            },
            message: "Укажите отображаемое имя.",
        },
    ];

    for (const item of cases) {
        toastRegion().replaceChildren();

        const form = openAuth(item.mode);
        fill(form, item.values);
        submit(form);

        assert.equal(lastToast()?.textContent, item.message);
        assert.match(lastToast().className, /\berror\b/);
        assertNoAuthRequests();
    }

    await flush(10);
    assertNoAuthRequests();
});

test("successful login keeps the request contract, session, event, dismissal, social and route refresh", async () => {
    mockApi("POST /api/v1/auth/login", () =>
        json(200, {
            data: {
                user: {
                    id: 42,
                    display_name: "  Иван  ",
                    avatar_url: " /avatar.png ",
                },
            },
        })
    );
    mockApi("GET /api/v1/me/favorites", () => json(200, { data: [7, 9] }));
    mockApi("GET /api/v1/me/marks", () =>
        json(200, { data: [{ art_id: 7, mark: 8 }] })
    );
    mockApi("GET /api/v1/movies/258687", () =>
        json(200, {
            data: {
                id: 258687,
                name: "Интерстеллар",
                year: 2014,
                type: "movie",
            },
        })
    );
    mockApi("GET /api/v1/movies/258687/comments", () =>
        json(200, { data: [] })
    );

    window.location.hash = "#/movie/258687";
    window.dispatchEvent(new window.Event("hashchange"));
    await flush(20);

    const initialHeading = document.querySelector("#main-content .detail h1");

    assert.ok(initialHeading, "movie route did not render before login");
    document.title = "route-not-refreshed";

    const loginEvents = [];
    const off = app.on("login", (payload) => loginEvents.push(payload));

    try {
        const form = openAuth("login");
        fill(form, {
            username: "  Test_User  ",
            password: "secret123",
        });
        submit(form);

        await waitFor(() =>
            calls.some(({ key }) => key === "POST /api/v1/auth/login")
        );
        await waitFor(() => app.state.user?.id === 42);
        await waitFor(() => modalRoot().childElementCount === 0);
        await waitFor(() =>
            calls.some(
                ({ key, url }) =>
                    key === "GET /api/v1/me/favorites" &&
                    url.searchParams.get("limit") === "50"
            )
        );
        await waitFor(() =>
            calls.some(
                ({ key, url }) =>
                    key === "GET /api/v1/me/marks" &&
                    url.searchParams.get("limit") === "50"
            )
        );
        await waitFor(() => app.state.marks.get(7) === 8);

        const loginCall = calls.find(
            ({ key }) => key === "POST /api/v1/auth/login"
        );

        assert.equal(loginCall.init.method, "POST");
        assert.equal(loginCall.init.credentials, "same-origin");
        assert.equal(loginCall.init.headers.get("X-Requested-With"), "treviewer");
        assert.equal(loginCall.init.headers.get("Content-Type"), "application/json");
        assert.deepEqual(JSON.parse(loginCall.init.body), {
            username: "test_user",
            password: "secret123",
        });

        assert.deepEqual(app.state.user, {
            id: 42,
            display_name: "Иван",
            avatar_url: "/avatar.png",
        });
        assert.equal(app.isSignedIn(), true);
        assert.equal(loginEvents.length, 1);
        assert.equal(loginEvents[0].user.id, 42);
        assert.equal(loginEvents[0].password, "secret123");
        assert.equal(modalRoot().childElementCount, 0);
        assert.deepEqual(
            [...app.state.favorites].sort((left, right) => left - right),
            [7, 9]
        );
        assert.match(toastText(), /Вы вошли в аккаунт\./);
        assert.equal(document.title, "Фильм — treviewer");

        const refreshedHeading = await waitFor(() => {
            const heading = document.querySelector("#main-content .detail h1");

            return heading && heading !== initialHeading ? heading : null;
        });

        assert.equal(refreshedHeading.textContent, "Интерстеллар");
    } finally {
        off();
    }
});

test("successful registration calls the existing endpoint and transitions to login", async () => {
    mockApi("POST /api/v1/auth/register", () =>
        json(200, {
            data: {
                user: {
                    id: 43,
                    display_name: "Новый",
                    avatar_url: "",
                },
            },
        })
    );

    const form = openAuth("register");
    fill(form, {
        displayName: "  Новый  ",
        username: "New_User",
        password: "password123",
    });
    submit(form);

    await waitFor(() =>
        calls.some(({ key }) => key === "POST /api/v1/auth/register")
    );
    await waitFor(
        () =>
            modalRoot().querySelector("#modal-title")?.textContent ===
            "С возвращением"
    );

    const registerCall = calls.find(
        ({ key }) => key === "POST /api/v1/auth/register"
    );

    assert.equal(registerCall.init.method, "POST");
    assert.equal(registerCall.init.credentials, "same-origin");
    assert.equal(registerCall.init.headers.get("X-Requested-With"), "treviewer");
    assert.equal(registerCall.init.headers.get("Content-Type"), "application/json");
    assert.deepEqual(JSON.parse(registerCall.init.body), {
        username: "new_user",
        password: "password123",
        display_name: "Новый",
    });
    assert.equal(
        calls.some(({ key }) => key === "POST /api/v1/auth/login"),
        false
    );
    assert.equal(app.state.user, null);
    assert.equal(app.isSignedIn(), false);

    const loginForm = modalRoot().querySelector("form");

    assert.ok(loginForm, "registration did not transition to the login form");
    assert.equal(loginForm.querySelector('[id="auth-displayName"]'), null);
    assert.equal(
        loginForm.querySelector('button[type="submit"]').textContent,
        "Войти"
    );
    assert.match(toastText(), /Аккаунт создан\. Теперь войдите\./);
});

test("API failures display the server error and re-enable submit", async () => {
    const cases = [
        {
            mode: "login",
            key: "POST /api/v1/auth/login",
            values: { username: "valid_user", password: "password123" },
        },
        {
            mode: "register",
            key: "POST /api/v1/auth/register",
            values: {
                displayName: "Имя",
                username: "valid_user",
                password: "password123",
            },
        },
    ];

    for (const item of cases) {
        toastRegion().replaceChildren();
        mockApi(item.key, () =>
            json(500, { error: { message: "Сервер недоступен." } })
        );

        const form = openAuth(item.mode);
        const submitButton = form.querySelector('button[type="submit"]');

        fill(form, item.values);
        submit(form);

        await waitFor(() => calls.some(({ key }) => key === item.key));
        await waitFor(() => toastText().includes("Сервер недоступен."));
        await waitFor(() => submitButton.disabled === false);

        assert.equal(submitButton.disabled, false);
        assert.ok(modalRoot().contains(form), "modal closed after an API failure");
        assert.match(lastToast().className, /\berror\b/);
        assert.equal(app.state.user, null);
        assert.equal(app.isSignedIn(), false);
    }
});

test("auth.js is shipped in script order, CI, Docker and the release archive", () => {
    const index = withoutHtmlComments(
        fs.readFileSync(path.join(ROOT, "index.html"), "utf8")
    );
    const scripts = [...index.matchAll(
        /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/g
    )].map((match) => match[1]);
    const htmlAuth = scripts.indexOf("auth.js");
    const htmlApp = scripts.indexOf("app.js");

    assert.notEqual(htmlAuth, -1, "index.html does not load auth.js");
    assert.notEqual(htmlApp, -1, "index.html does not load app.js");
    assert.ok(
        htmlAuth < htmlApp,
        "index.html must load auth.js before app.js"
    );
    assert.equal(
        scripts.filter((src) => src === "auth.js").length,
        1,
        "index.html must load auth.js exactly once"
    );

    const harness = withoutJsComments(
        fs.readFileSync(path.join(ROOT, "tests", "setup.js"), "utf8")
    );
    const harnessAuth = harness.search(
        /^\s*require\(path\.join\(ROOT, "auth\.js"\)\);/m
    );
    const harnessApp = harness.search(
        /^\s*const app = require\(path\.join\(ROOT, "app\.js"\)\);/m
    );

    assert.notEqual(harnessAuth, -1, "tests/setup.js does not load auth.js");
    assert.notEqual(harnessApp, -1, "tests/setup.js does not load app.js");
    assert.ok(
        harnessAuth < harnessApp,
        "tests/setup.js must load auth.js before app.js"
    );
    assert.equal(
        (
            harness.match(
                /^\s*require\(path\.join\(ROOT, "auth\.js"\)\);/gm
            ) || []
        ).length,
        1,
        "tests/setup.js must require auth.js exactly once"
    );

    const pkg = JSON.parse(
        fs.readFileSync(path.join(ROOT, "package.json"), "utf8")
    );

    const lintCommands = pkg.scripts.lint
        .split(/\s*&&\s*/)
        .map(withoutShellComment)
        .map((command) => command.trim());
    const coverageTokens = withoutShellComment(pkg.scripts.coverage).split(/\s+/);

    assert.equal(
        lintCommands.filter(
            (command) => command === "node --check auth.js"
        ).length,
        1,
        "lint script is missing node --check auth.js"
    );
    assert.equal(
        coverageTokens.filter(
            (token) => token === "--test-coverage-include=auth.js"
        ).length,
        1,
        "coverage script is missing auth.js"
    );

    const dockerfile = fs.readFileSync(path.join(ROOT, "Dockerfile"), "utf8");
    const dockerCopy = operativeLines(dockerfile)
        .find(
            (line) =>
                /^\s*COPY\b/.test(line) &&
                /\bindex\.html\b/.test(line) &&
                /\bapp\.js\b/.test(line)
        );

    assert.ok(dockerCopy, "Dockerfile is missing its static asset COPY line");
    assert.match(
        dockerCopy,
        /(?:^|\s)auth\.js(?:\s|$)/,
        "Docker static COPY list does not include auth.js"
    );
    assert.equal(
        dockerCopy.split(/\s+/).filter((token) => token === "auth.js").length,
        1,
        "Docker static COPY list must include auth.js exactly once"
    );

    const release = fs.readFileSync(
        path.join(ROOT, ".github", "workflows", "release.yml"),
        "utf8"
    );
    const staticArchive = operativeLines(release)
        .find(
            (line) =>
                /\btar\s+-czf\b/.test(line) &&
                /\bindex\.html\b/.test(line) &&
                /\bapp\.js\b/.test(line) &&
                /\.tar\.gz\b/.test(line)
        );

    assert.ok(
        staticArchive,
        "release workflow is missing its static archive command"
    );

    const staticArchiveCommand = withoutShellComment(staticArchive);

    assert.match(
        staticArchiveCommand,
        /(?:^|\s)auth\.js(?:\s|$)/,
        "release static archive list does not include auth.js"
    );
    assert.equal(
        staticArchiveCommand
            .split(/\s+/)
            .filter((token) => token === "auth.js").length,
        1,
        "release static archive list must include auth.js exactly once"
    );
});
