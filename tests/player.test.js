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
const PLAYER_ID = 258687;
const PLAYER_URL = `https://kinodivbox.github.io/iframe?id=${PLAYER_ID}`;
const SECURITY_ERROR = "Плеер вернул адрес с недоверенного источника.";
const LOAD_FALLBACK = "Не удалось загрузить плеер.";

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

function detailPageChildren() {
    const article = mainContent().querySelector("article.detail");

    assert.ok(article, "the movie detail article is missing");

    return [...article.children];
}

function detailPageClassNames() {
    return detailPageChildren().map((element) => element.className);
}

function resetSurfaces() {
    document.querySelectorAll("[inert]").forEach((element) => {
        element.inert = false;
    });
    document.getElementById("main-content").replaceChildren();
    document.getElementById("modal-root").replaceChildren();
    if (typeof app.clearMovieTheme === "function") {
        app.clearMovieTheme(document.body);
    }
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

function lastCall(key) {
    return [...calls].reverse().find((call) => call.key === key);
}

function deferred() {
    let resolve;
    const promise = new Promise((done) => {
        resolve = done;
    });

    return { promise, resolve };
}

function mockPlayer(id, playerUrl = `https://kinodivbox.github.io/iframe?id=${id}`) {
    mockApi(`GET /api/v1/movies/${id}/player`, () =>
        json(200, { data: { movie_id: id, player_url: playerUrl } })
    );
}

function testNode(tag, options = {}, children = []) {
    const element = document.createElement(tag);

    if (options.className) {
        element.className = options.className;
    }

    if (options.id) {
        element.id = options.id;
    }

    if (options.text !== undefined) {
        element.textContent = String(options.text);
    }

    for (const [name, value] of Object.entries(options.attrs || {})) {
        element.setAttribute(name, value);
    }

    element.append(...children);

    return element;
}

function featureFactoriesNamed(name) {
    const features = globalThis.TREVIEWER_FEATURES;

    assert.ok(
        Array.isArray(features) && features.length > 0,
        "no TREVIEWER_FEATURES were registered"
    );

    const pattern = new RegExp(`\\bname:\\s*["']${name}["']`);

    return features.filter((factory) => pattern.test(String(factory)));
}

function featureWithCore(name, core) {
    const matches = featureFactoriesNamed(name);

    assert.equal(matches.length, 1, `${name} must be registered exactly once`);

    const feature = matches[0](core);

    assert.equal(feature.name, name);

    return feature;
}

function playerFeatureWithCore(core) {
    return featureWithCore("player", core);
}

test.beforeEach(async () => {
    resetApi();
    resetSurfaces();
    setRoute("#/");
    await flush(10);
});

test("player section embeds kinodivbox iframe without any click", async () => {
    mockPlayer(PLAYER_ID);

    const section = app.createPlayerSection({ id: PLAYER_ID, name: "Интерстеллар" });
    document.body.append(section);

    const iframe = await waitFor(() => section.querySelector("iframe"));
    assert.equal(iframe.getAttribute("src"), PLAYER_URL);
    assert.ok(iframe.hasAttribute("allowfullscreen"));
    assert.equal(iframe.hasAttribute("scrolling"), false);
    assert.equal(iframe.getAttribute("title"), "Плеер: Интерстеллар");
    assert.ok(!section.querySelector(".player-shell").classList.contains("loading"));
    section.remove();
});

test("player section rejects untrusted origin", async () => {
    mockPlayer(1, "https://evil.example/iframe?id=1");

    const section = app.createPlayerSection({ id: 1, name: "x" });
    document.body.append(section);

    await waitFor(() => section.textContent.includes("недоверенного"));
    assert.equal(section.querySelector("iframe"), null);
    section.remove();
});

test("player section reports invalid movie id", async () => {
    const section = app.createPlayerSection({ id: 0 });
    document.body.append(section);

    await waitFor(() => section.textContent.includes("Некорректный идентификатор"));
    assert.equal(section.querySelector("iframe"), null);
    assert.equal(
        calls.some(({ key }) => key === "GET /api/v1/movies/0/player"),
        false,
        "an invalid movie id must not reach the player API"
    );
    section.remove();
});

test("player section shows API failure", async () => {
    mockApi("GET /api/v1/movies/5/player", () => json(502, { error: { message: "Плеер недоступен" } }));

    const section = app.createPlayerSection({ id: 5, name: "x" });
    document.body.append(section);

    const message = await waitFor(() => {
        const paragraph = section.querySelector(".error-state");

        return paragraph && paragraph.textContent;
    });

    assert.equal(message, "Плеер недоступен");
    assert.equal(section.querySelector("iframe"), null);
    assert.ok(section.querySelector(".player-shell").classList.contains("failed"));
    section.remove();
});

test("player feature is registered and the app adapter delegates to its public render contract", async () => {
    assert.ok(app.ext.player, "player feature is not registered in ext");
    assert.equal(app.ext.player.name, "player");
    assert.equal(typeof app.ext.player.render, "function");
    assert.equal(typeof app.createPlayerSection, "function");

    mockPlayer(101);
    mockPlayer(102);

    const viaExtension = app.ext.player.render({ id: 101, name: "Первый" });
    const viaAdapter = app.createPlayerSection({ id: 102, name: "Второй" });

    document.body.append(viaExtension, viaAdapter);

    const [extensionFrame, adapterFrame] = await Promise.all([
        waitFor(() => viaExtension.querySelector("iframe")),
        waitFor(() => viaAdapter.querySelector("iframe")),
    ]);

    assert.equal(viaExtension.classList.contains("player-section"), true);
    assert.equal(viaAdapter.classList.contains("player-section"), true);
    assert.equal(extensionFrame.getAttribute("title"), "Плеер: Первый");
    assert.equal(adapterFrame.getAttribute("title"), "Плеер: Второй");

    viaExtension.remove();
    viaAdapter.remove();
});

test("player and accountTabs each register exactly once as independent features", () => {
    assert.equal(
        featureFactoriesNamed("player").length,
        1,
        "player must register exactly once"
    );
    assert.equal(
        featureFactoriesNamed("accountTabs").length,
        1,
        "accountTabs must register exactly once"
    );
    assert.equal(app.ext.player.name, "player");
    assert.equal(app.ext.accountTabs.name, "accountTabs");
});

test("player fetch uses auth:false so a 401 does not end the signed-in session", async () => {
    app.state.user = { id: 7, display_name: "Анна", avatar_url: "" };
    mockApi("GET /api/v1/movies/777/player", () =>
        json(401, { error: { message: "Требуется вход." } })
    );

    const section = app.ext.player.render({ id: 777, name: "Фильм" });
    document.body.append(section);

    await waitFor(() => section.textContent.includes("Требуется вход."));

    const playerCalls = calls.filter(
        ({ key }) => key === "GET /api/v1/movies/777/player"
    );

    assert.equal(playerCalls.length, 1);
    assert.equal(playerCalls[0].url.pathname, "/api/v1/movies/777/player");
    assert.equal(playerCalls[0].url.search, "");
    assert.equal(playerCalls[0].init.method, "GET");
    assert.equal(app.state.user?.id, 7);
    assert.equal(
        app.isSignedIn(),
        true,
        "an auth:false 401 must not end the signed-in session"
    );
    assert.equal(
        calls.some(({ key }) => key === "POST /api/v1/auth/logout"),
        false,
        "an auth:false 401 must not trigger the global logout request"
    );
    assert.equal(section.querySelector("iframe"), null);
    section.remove();
});

test("player keeps loading until a controlled response renders a fully sandboxed cleaned iframe", async () => {
    const pending = deferred();

    mockApi(`GET /api/v1/movies/${PLAYER_ID}/player`, () => pending.promise);

    const section = app.ext.player.render({
        id: PLAYER_ID,
        name: "  Интерстеллар\u0000 ",
    });
    const shell = section.querySelector(".player-shell");

    document.body.append(section);

    assert.ok(shell.classList.contains("loading"));
    assert.equal(shell.classList.contains("failed"), false);
    assert.equal(section.querySelector("iframe"), null);
    assert.equal(
        calls.some(({ key }) => key === `GET /api/v1/movies/${PLAYER_ID}/player`),
        true,
        "the player request must start immediately without a click"
    );

    pending.resolve(
        json(200, { data: { movie_id: PLAYER_ID, player_url: PLAYER_URL } })
    );

    const iframe = await waitFor(() => section.querySelector("iframe"));

    assert.equal(iframe.getAttribute("src"), PLAYER_URL);
    assert.equal(iframe.getAttribute("title"), "Плеер: Интерстеллар");
    assert.equal(iframe.getAttribute("allow"), "autoplay; fullscreen; picture-in-picture");
    assert.ok(iframe.hasAttribute("allowfullscreen"));
    assert.equal(iframe.getAttribute("loading"), "lazy");
    assert.equal(
        iframe.getAttribute("sandbox"),
        "allow-scripts allow-same-origin allow-forms allow-presentation"
    );
    assert.equal(iframe.getAttribute("referrerpolicy"), "no-referrer");
    assert.equal(iframe.hasAttribute("scrolling"), false);
    assert.equal(shell.classList.contains("loading"), false);
    assert.equal(shell.classList.contains("failed"), false);
    assert.equal(section.querySelector(".error-state"), null);
    assert.equal(section.querySelector("h2").textContent, "Смотреть онлайн");
    section.remove();
});

test("player rejects malformed, non-HTTP(S), and untrusted URLs without an iframe", async () => {
    const cases = [
        { id: 201, url: "not a url", label: "malformed" },
        { id: 202, url: "javascript:alert(1)", label: "javascript" },
        { id: 203, url: "ftp://kinodivbox.github.io/iframe", label: "ftp" },
        { id: 204, url: "https://evil.example/iframe", label: "untrusted" },
    ];

    for (const item of cases) {
        mockPlayer(item.id, item.url);

        const section = app.ext.player.render({
            id: item.id,
            name: `Фильм ${item.id}`,
        });

        document.body.append(section);

        await waitFor(() => section.textContent.includes(SECURITY_ERROR));

        const shell = section.querySelector(".player-shell");

        assert.equal(
            section.querySelector("iframe"),
            null,
            `${item.label} URL must not create an iframe`
        );
        assert.ok(shell.classList.contains("failed"));
        assert.equal(shell.classList.contains("loading"), false);
        assert.equal(
            section.querySelector(".error-state").textContent,
            SECURITY_ERROR
        );
        section.remove();
    }
});

test("player renders the Russian load fallback for an unexpected failure", async () => {
    const feature = playerFeatureWithCore({
        api: async () => {
            throw new Error("network down");
        },
        validHttpUrl: app.validHttpUrl,
        CONFIG: app.CONFIG,
        isPositiveID: app.isPositiveID,
        cleanText: app.cleanText,
        node: testNode,
        readApiError: app.readApiError,
    });

    const section = feature.render({ id: 900001, name: "Тест" });

    document.body.append(section);

    await waitFor(() => section.textContent.includes(LOAD_FALLBACK));

    assert.ok(section.querySelector(".player-shell").classList.contains("failed"));
    assert.equal(section.querySelector(".error-state").textContent, LOAD_FALLBACK);
    assert.equal(section.querySelector("iframe"), null);
    section.remove();
});

test("movie route places the player after the detail hero and loads it automatically", async () => {
    const movie = {
        id: 880001,
        name: "Фильм на странице",
        year: 2024,
        type: "movie",
    };

    mockApi(`GET /api/v1/movies/${movie.id}`, () =>
        json(200, { data: movie })
    );
    mockApi(`GET /api/v1/movies/${movie.id}/comments`, () =>
        json(200, { data: [] })
    );
    mockApi("GET /api/v1/me/favorites", () => json(200, { data: [] }));
    mockApi("GET /api/v1/me/marks", () => json(200, { data: [] }));
    mockPlayer(movie.id);

    setRoute(`#/movie/${movie.id}`);

    const section = await waitFor(() => {
        const element = mainContent().querySelector(".player-section");

        return element && element.querySelector("iframe") ? element : null;
    });

    const hero = mainContent().querySelector(".detail-hero");

    assert.ok(hero, "the movie detail hero is missing");
    assert.equal(
        hero.nextElementSibling,
        section,
        "the player must sit directly under the movie card"
    );
    assert.ok(mainContent().contains(section));
    assert.equal(
        section.querySelector("iframe").getAttribute("src"),
        `https://kinodivbox.github.io/iframe?id=${movie.id}`
    );

    const call = lastCall(`GET /api/v1/movies/${movie.id}/player`);

    assert.ok(call, "the movie route did not request the player automatically");
    assert.equal(call.url.pathname, `/api/v1/movies/${movie.id}/player`);
    assert.equal(call.url.search, "");
    assert.equal(call.init.method, "GET");
});

test("static packaging includes player.js and account-tabs.js exactly once before app.js in every asset list", () => {
    const featureScripts = [
        "profile.js",
        "messenger.js",
        "auth.js",
        "comments.js",
        "player.js",
        "account-tabs.js",
    ];
    const scripts = htmlScriptEntries(readProjectFile("index.html")).filter(
        ({ src }) => src
    );
    const scriptSources = scripts.map(({ src }) => src);
    const playerIndex = scriptSources.indexOf("player.js");
    const accountTabsIndex = scriptSources.indexOf("account-tabs.js");
    const commentsIndex = scriptSources.indexOf("comments.js");
    const appIndex = scriptSources.indexOf("app.js");

    assert.equal(countToken(scriptSources, "player.js"), 1);
    assert.equal(countToken(scriptSources, "account-tabs.js"), 1);
    assert.ok(commentsIndex >= 0, "comments.js must stay loaded in index.html");
    assert.ok(
        playerIndex > commentsIndex,
        "player.js must load after comments.js in index.html"
    );
    assert.ok(
        accountTabsIndex > playerIndex,
        "account-tabs.js must load after player.js in index.html"
    );
    assert.ok(
        appIndex > accountTabsIndex,
        "account-tabs.js must load before app.js in index.html"
    );
    assert.match(
        scripts[playerIndex].attrs,
        /\bdefer\b/i,
        "the player script must stay deferred"
    );
    assert.match(
        scripts[accountTabsIndex].attrs,
        /\bdefer\b/i,
        "the account-tabs script must stay deferred"
    );
    for (const name of featureScripts) {
        assert.ok(scriptSources.includes(name), `${name} must load in index.html`);
        assert.ok(
            scriptSources.indexOf(name) < appIndex,
            `${name} must load before app.js in index.html`
        );
    }

    const loaded = testLoaderEntries(readProjectFile("tests/setup.js"));
    const loadedPlayerIndex = loaded.indexOf("player.js");
    const loadedAccountTabsIndex = loaded.indexOf("account-tabs.js");
    const loadedCommentsIndex = loaded.indexOf("comments.js");
    const loadedAppIndex = loaded.indexOf("app.js");

    assert.equal(countToken(loaded, "player.js"), 1);
    assert.equal(countToken(loaded, "account-tabs.js"), 1);
    assert.ok(loadedCommentsIndex >= 0, "comments.js must stay loaded in the harness");
    assert.ok(
        loadedPlayerIndex > loadedCommentsIndex,
        "player.js must load after comments.js in the test harness"
    );
    assert.ok(
        loadedAccountTabsIndex > loadedPlayerIndex,
        "account-tabs.js must load after player.js in the test harness"
    );
    assert.ok(
        loadedAppIndex > loadedAccountTabsIndex,
        "account-tabs.js must load before app.js in the test harness"
    );
    for (const name of featureScripts) {
        assert.ok(loaded.includes(name), `${name} must load in the test harness`);
        assert.ok(
            loaded.indexOf(name) < loadedAppIndex,
            `${name} must load before app.js in the test harness`
        );
    }

    const scriptsPackage = JSON.parse(readProjectFile("package.json")).scripts;
    const lintTargets = nodeCheckTargets(scriptsPackage.lint);
    const coverageTargets = coverageIncludes(scriptsPackage.coverage);

    assert.equal(countToken(lintTargets, "player.js"), 1);
    assert.equal(countToken(coverageTargets, "player.js"), 1);
    assert.equal(countToken(lintTargets, "account-tabs.js"), 1);
    assert.equal(countToken(coverageTargets, "account-tabs.js"), 1);
    assert.ok(lintTargets.includes("comments.js"));
    assert.ok(coverageTargets.includes("comments.js"));

    const dockerSources = dockerStaticSources(readProjectFile("Dockerfile"));
    const releaseArchives = releaseStaticArchives(
        readProjectFile(".github/workflows/release.yml")
    );

    assert.equal(countToken(dockerSources, "player.js"), 1);
    assert.equal(countToken(dockerSources, "account-tabs.js"), 1);
    assert.ok(dockerSources.includes("app.js"));
    assert.ok(dockerSources.includes("comments.js"));

    assert.equal(
        releaseArchives.length,
        1,
        "expected one static release archive command"
    );
    assert.equal(countToken(releaseArchives[0].sources, "player.js"), 1);
    assert.equal(countToken(releaseArchives[0].sources, "account-tabs.js"), 1);
    assert.ok(releaseArchives[0].sources.includes("app.js"));
    assert.ok(releaseArchives[0].sources.includes("comments.js"));
});

test("movieDetail registers once and each app builder forwards its argument and returns the feature result", () => {
    assert.equal(
        featureFactoriesNamed("movieDetail").length,
        1,
        "movieDetail must register exactly once"
    );
    assert.equal(app.ext.movieDetail.name, "movieDetail");

    const feature = app.ext.movieDetail;
    const original = {
        createDetailHero: feature.createDetailHero,
        createPeople: feature.createPeople,
        createMarkSection: feature.createMarkSection,
    };
    const received = [];
    const sentinels = {
        createDetailHero: { kind: "hero" },
        createPeople: { kind: "people" },
        createMarkSection: { kind: "mark" },
    };

    for (const [name, sentinel] of Object.entries(sentinels)) {
        feature[name] = (...args) => {
            received.push([name, args]);

            return sentinel;
        };
    }

    try {
        const heroMovie = { id: 501 };
        const peopleMovie = { id: 502 };
        const markMovie = { id: 503 };

        assert.equal(app.createDetailHero(heroMovie), sentinels.createDetailHero);
        assert.equal(app.createPeople(peopleMovie), sentinels.createPeople);
        assert.equal(app.createMarkSection(markMovie), sentinels.createMarkSection);
        assert.deepEqual(received, [
            ["createDetailHero", [heroMovie]],
            ["createPeople", [peopleMovie]],
            ["createMarkSection", [markMovie]],
        ]);
    } finally {
        Object.assign(feature, original);
    }
});

test("moviePage registers exactly once with a render contract and the app adapter forwards the movie id", async () => {
    assert.equal(
        featureFactoriesNamed("moviePage").length,
        1,
        "moviePage must register exactly once"
    );
    assert.equal(app.ext.moviePage.name, "moviePage");
    assert.equal(typeof app.ext.moviePage.render, "function");
    assert.equal(typeof app.renderMovie, "function");

    const feature = app.ext.moviePage;
    const originalRender = feature.render;
    const received = [];
    const sentinel = { kind: "movie-page-result" };
    const promised = { kind: "movie-page-promise-result" };

    feature.render = (id) => {
        received.push(id);

        return Promise.resolve(sentinel);
    };

    try {
        const result = await app.renderMovie(910009);

        assert.deepEqual(received, [910009]);
        assert.equal(result, sentinel);
    } finally {
        feature.render = originalRender;
    }

    feature.render = (id) => {
        received.push(id);

        return promised;
    };

    try {
        assert.equal(await app.renderMovie(910010), promised);
        assert.deepEqual(received, [910009, 910010]);
    } finally {
        feature.render = originalRender;
    }

    feature.render = () => Promise.reject(new Error("movie page failed"));

    try {
        await assert.rejects(
            () => app.renderMovie(910012),
            /movie page failed/,
            "the app adapter must preserve a rejected completion"
        );
    } finally {
        feature.render = originalRender;
    }
});

test("plain and /watch movie hashes dispatch the same movie id and keep the watch distinction", async () => {
    const id = 910011;
    const feature = app.ext.moviePage;
    const originalRender = feature.render;
    const originalHash = window.location.hash;
    const dispatched = [];

    feature.render = (...args) => {
        dispatched.push(args);
    };

    try {
        setRoute(`#/movie/${id}`);
        await flush(10);

        assert.equal(window.location.hash, `#/movie/${id}`);
        assert.deepEqual(app.currentRoute(), { kind: "movie", id });
        assert.deepEqual(dispatched.at(-1), [id]);

        setRoute(`#/movie/${id}/watch`);
        await flush(10);

        assert.equal(window.location.hash, `#/movie/${id}/watch`);
        assert.deepEqual(app.currentRoute(), { kind: "movie", id, watch: true });
        assert.deepEqual(dispatched.at(-1), [id]);
        assert.deepEqual(dispatched, [[id], [id]]);
    } finally {
        feature.render = originalRender;
        window.history.replaceState(null, "", `/${originalHash}`);
    }
});

test("detail hero renders title, alternate title, metadata, ratings, description and a validated poster", () => {
    const movie = {
        id: 910001,
        name: "Название фильма",
        alternative_name: "Original Title",
        type: "movie",
        year: 2024,
        age_rating: "16",
        movie_length: 120,
        countries: [{ name: "США" }, { name: "Франция" }],
        rating: { kp: 8.7, imdb: 7, tmdb: 0 },
        description: "Описание фильма",
        poster: { preview_url: "https://cdn.example/poster.jpg" },
    };

    const hero = app.createDetailHero(movie);

    assert.ok(hero.classList.contains("detail-hero"));
    assert.equal(hero.querySelector(".eyebrow").textContent, "Фильм");
    assert.equal(hero.querySelector("h1").textContent, movie.name);
    assert.equal(hero.querySelector("p.muted").textContent, movie.alternative_name);
    assert.deepEqual(
        [...hero.querySelectorAll(".metadata span")].map((item) => item.textContent),
        ["2024", "16+", "120 мин.", "США, Франция"]
    );
    assert.deepEqual(
        [...hero.querySelectorAll(".ratings .score")].map((score) => [
            score.querySelector("b").textContent,
            score.querySelector("small").textContent,
        ]),
        [
            ["8.7", "КП"],
            ["7.0", "IMDb"],
        ]
    );
    assert.equal(hero.querySelector("p.description").textContent, movie.description);

    const poster = hero.querySelector("img.detail-poster");
    assert.ok(poster, "a safe poster URL must render an image");
    assert.equal(poster.getAttribute("src"), movie.poster.preview_url);
    assert.equal(poster.getAttribute("alt"), movie.name);
    assert.equal(poster.getAttribute("loading"), "lazy");
    assert.equal(poster.getAttribute("referrerpolicy"), "no-referrer");
});

test("detail hero bounds long title, alternate title and description text", () => {
    const long = "Ж".repeat(2000);
    const hero = app.createDetailHero({
        id: 910002,
        name: long,
        alternative_name: long,
        description: long,
        type: "movie",
    });

    assert.ok(hero.querySelector("h1").textContent.length <= 150);
    assert.ok(hero.querySelector("p.muted").textContent.length <= 150);
    assert.ok(hero.querySelector("p.description").textContent.length <= 1600);
});

test("detail hero replaces rejected poster URLs with the existing fallback", () => {
    const hero = app.createDetailHero({
        id: 910003,
        name: "Без постера",
        poster: { preview_url: "javascript:alert(1)" },
    });

    assert.equal(hero.querySelector("img.detail-poster"), null);
    const fallback = hero.querySelector(".poster-fallback.detail-poster");
    assert.ok(fallback, "an unsafe poster URL must use the fallback");
    assert.equal(fallback.textContent, "Без постера");
});

test("detail hero reflects favorite state, toggles it, and uses profile/share integrations", async () => {
    const id = 910004;
    const movie = { id, name: "Избранный фильм" };
    const profile = app.ext.profile;
    const messenger = app.ext.messenger;
    const originalFavorite = profile.createFavoriteMovieButton;
    const originalShare = messenger.createShareButton;
    const favoriteCalls = [];
    const shareCalls = [];

    app.state.user = { id: 7, display_name: "Анна", avatar_url: "" };
    app.state.favorites.add(id);

    profile.createFavoriteMovieButton = (value) => {
        favoriteCalls.push(value);

        return testNode("button", { className: "favorite-movie-stub", text: "Буду смотреть" });
    };
    messenger.createShareButton = (value) => {
        shareCalls.push(value);

        return testNode("button", { className: "share-stub", text: "Поделиться" });
    };
    mockApi(`PUT /api/v1/me/favorites/${id}`, () => json(200, { data: {} }));
    mockApi(`DELETE /api/v1/me/favorites/${id}`, () => json(200, { data: {} }));

    try {
        const hero = app.createDetailHero(movie);
        const toggle = hero.querySelector(".favorite-toggle");

        assert.equal(toggle.textContent, "♥ В избранном");
        assert.ok(hero.querySelector(".share-stub"));
        assert.ok(hero.querySelector(".favorite-movie-stub"));
        assert.equal(favoriteCalls[0], movie);
        assert.equal(shareCalls[0], movie);

        toggle.click();
        await waitFor(
            () => !app.state.favorites.has(id) && toggle.textContent === "♡ В избранное"
        );
        assert.equal(lastCall(`DELETE /api/v1/me/favorites/${id}`).init.method, "DELETE");

        toggle.click();
        await waitFor(
            () => app.state.favorites.has(id) && toggle.textContent === "♥ В избранном"
        );
        assert.equal(lastCall(`PUT /api/v1/me/favorites/${id}`).init.method, "PUT");
    } finally {
        profile.createFavoriteMovieButton = originalFavorite;
        messenger.createShareButton = originalShare;
    }
});

test("people section keeps ordering, caps at 18, and handles safe and rejected photos", () => {
    const persons = Array.from({ length: 20 }, (_, index) => ({
        name: `Актер ${index + 1}`,
        photo: `https://cdn.example/person-${index + 1}.jpg`,
    }));

    persons[1].photo = "javascript:alert(1)";
    persons[2] = { name: "", photo: "https://cdn.example/anonymous.jpg" };
    persons[3] = { name: "Третий", photo: "" };

    const section = app.createPeople({ persons });
    const items = [...section.querySelectorAll(".people .person")];

    assert.equal(items.length, 18);
    assert.deepEqual(
        items.slice(0, 4).map((item) => item.querySelector("span").textContent),
        ["Актер 1", "Актер 2", "Без имени", "Третий"]
    );
    assert.equal(items.at(-1).querySelector("span").textContent, "Актер 18");

    const photo = items[0].querySelector("img");
    assert.equal(photo.getAttribute("src"), persons[0].photo);
    assert.equal(photo.getAttribute("alt"), "Актер 1");
    assert.equal(photo.getAttribute("loading"), "lazy");
    assert.equal(photo.getAttribute("referrerpolicy"), "no-referrer");

    assert.equal(items[1].querySelector("img"), null);
    assert.equal(items[1].querySelector(".person-photo").textContent, "●");
    assert.equal(items[2].querySelector("img").getAttribute("alt"), "Участник");
    assert.equal(items[2].querySelector("span").textContent, "Без имени");
    assert.equal(items[3].querySelector("img"), null);
    assert.equal(items[3].querySelector(".person-photo").textContent, "●");
});

test("people section keeps the existing empty result for missing persons", () => {
    for (const movie of [{}, { persons: [] }, { persons: "not-a-list" }]) {
        const section = app.createPeople(movie);

        assert.ok(section.classList.contains("section"));
        assert.equal(section.querySelector(".people"), null);
        assert.equal(section.textContent, "");
    }
});

test("fallback mark picker shows signed-in note, labels, selected state and persists a selection", async () => {
    const id = 910005;

    app.state.user = { id: 7, display_name: "Анна", avatar_url: "" };
    app.state.marks.set(id, 4);
    mockApi(`PUT /api/v1/me/marks/${id}`, () => json(200, { data: { mark: 7 } }));

    const section = app.createMarkSection({ id, name: "Оценка" });

    document.body.append(section);

    try {
        assert.equal(section.querySelector("#mark-note").textContent, "Выберите от 1 до 10");

        const buttons = [...section.querySelectorAll("#mark-picker button")];

        assert.equal(buttons.length, 10);
        assert.deepEqual(
            buttons.map((item) => item.getAttribute("aria-label")),
            Array.from({ length: 10 }, (_, index) => `Оценить на ${index + 1} из 10`)
        );
        assert.equal(buttons[3].classList.contains("active"), true);
        assert.equal(buttons[6].classList.contains("active"), false);

        buttons[6].click();
        await waitFor(() => app.state.marks.get(id) === 7);

        assert.equal(buttons[6].classList.contains("active"), true);
        assert.equal(buttons[3].classList.contains("active"), false);
        assert.equal(lastCall(`PUT /api/v1/me/marks/${id}`).init.method, "PUT");
    } finally {
        section.remove();
    }
});

test("fallback mark picker shows the guest note and keeps guest selections local", async () => {
    const id = 910006;
    const section = app.createMarkSection({ id, name: "Гостевая оценка" });

    assert.equal(section.querySelector("#mark-note").textContent, "Войдите, чтобы оценить");

    section.querySelectorAll("#mark-picker button")[4].click();
    await flush(10);

    assert.equal(app.state.marks.has(id), false);
    assert.equal(
        calls.some(({ key }) => key === `PUT /api/v1/me/marks/${id}`),
        false,
        "a guest mark selection must not reach the API"
    );
});

test("movie route composes hero, player, people, fallback mark section and comments and keeps watch focus", async () => {
    const movie = { id: 910007, name: "Фильм маршрута", year: 2024, type: "movie" };
    const detail = app.ext.movieDetail;
    const comments = app.ext.comments;
    const original = {
        hero: detail.createDetailHero,
        people: detail.createPeople,
        mark: detail.createMarkSection,
        comments: comments.render,
        profile: app.ext.profile,
    };
    let markCalls = 0;

    mockApi(`GET /api/v1/movies/${movie.id}`, () => json(200, { data: movie }));
    mockApi(`GET /api/v1/movies/${movie.id}/comments`, () => json(200, { data: [] }));
    mockApi("GET /api/v1/me/favorites", () => json(200, { data: [] }));
    mockApi("GET /api/v1/me/marks", () => json(200, { data: [] }));
    mockPlayer(movie.id);

    detail.createDetailHero = () => testNode("section", { className: "marker-hero" });
    detail.createPeople = () => testNode("section", { className: "marker-people" });
    detail.createMarkSection = () => {
        markCalls += 1;

        return testNode("section", { className: "marker-mark" });
    };
    comments.render = () => testNode("section", { className: "marker-comments" });
    app.ext.profile = null;

    const originalScrollIntoView = window.HTMLElement.prototype.scrollIntoView;
    const scrolled = [];

    window.HTMLElement.prototype.scrollIntoView = function (options) {
        scrolled.push({ element: this, options });
    };

    try {
        setRoute(`#/movie/${movie.id}/watch`);

        const commentsNode = await waitFor(() => mainContent().querySelector(".marker-comments"));
        const children = detailPageChildren();
        const indexOf = (className) =>
            children.findIndex((element) => element.classList.contains(className));
        const order = {
            hero: indexOf("marker-hero"),
            player: indexOf("player-section"),
            people: indexOf("marker-people"),
            mark: indexOf("marker-mark"),
            comments: indexOf("marker-comments"),
        };

        assert.ok(commentsNode);
        assert.ok(order.hero < order.player);
        assert.ok(order.player < order.people);
        assert.ok(order.people < order.mark);
        assert.ok(order.mark < order.comments);
        assert.deepEqual(detailPageClassNames(), [
            "back-link",
            "marker-hero",
            "section player-section",
            "marker-people",
            "marker-mark",
            "marker-comments",
        ]);
        assert.equal(children[0].classList.contains("back-link"), true);
        assert.equal(children[0].textContent, "← Вернуться к каталогу");
        assert.equal(markCalls, 1, "the fallback mark builder must be used once");
        assert.equal(
            indexOf("marker-review"),
            -1,
            "the profile review section must not render without ext.profile"
        );
        assert.equal(
            indexOf("marker-tag"),
            -1,
            "the profile tag section must not render without ext.profile"
        );

        const heading = mainContent().querySelector(".player-section h2");

        await waitFor(() => document.activeElement === heading);
        assert.equal(heading.textContent, "Смотреть онлайн");
        assert.equal(heading.tabIndex, -1);
        assert.equal(scrolled.length, 1, "the watch route must scroll once");
        assert.equal(scrolled[0].element, heading);
        assert.deepEqual(scrolled[0].options, { block: "start" });
    } finally {
        detail.createDetailHero = original.hero;
        detail.createPeople = original.people;
        detail.createMarkSection = original.mark;
        comments.render = original.comments;
        app.ext.profile = original.profile;

        if (originalScrollIntoView) {
            window.HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
        } else {
            delete window.HTMLElement.prototype.scrollIntoView;
        }
    }
});

test("movie route composes profile review and tag sections between people and comments", async () => {
    const movie = { id: 910008, name: "Фильм с рецензией", year: 2024, type: "movie" };
    const detail = app.ext.movieDetail;
    const comments = app.ext.comments;
    const profile = app.ext.profile;
    const original = {
        hero: detail.createDetailHero,
        people: detail.createPeople,
        mark: detail.createMarkSection,
        review: profile.createReviewSection,
        tag: profile.createTagSection,
        comments: comments.render,
    };
    const reviewCalls = [];
    const tagCalls = [];
    let markCalls = 0;

    mockApi(`GET /api/v1/movies/${movie.id}`, () => json(200, { data: movie }));
    mockApi(`GET /api/v1/movies/${movie.id}/comments`, () => json(200, { data: [] }));
    mockApi("GET /api/v1/me/favorites", () => json(200, { data: [] }));
    mockApi("GET /api/v1/me/marks", () => json(200, { data: [] }));
    mockPlayer(movie.id);

    detail.createDetailHero = () => testNode("section", { className: "marker-hero" });
    detail.createPeople = () => testNode("section", { className: "marker-people" });
    detail.createMarkSection = () => {
        markCalls += 1;

        return testNode("section", { className: "marker-mark" });
    };
    profile.createReviewSection = (...args) => {
        reviewCalls.push(args);

        return testNode("section", { className: "marker-review" });
    };
    profile.createTagSection = (...args) => {
        tagCalls.push(args);

        return testNode("section", { className: "marker-tag" });
    };
    comments.render = () => testNode("section", { className: "marker-comments" });

    const originalScrollIntoView = window.HTMLElement.prototype.scrollIntoView;
    const scrolled = [];

    window.HTMLElement.prototype.scrollIntoView = function (options) {
        scrolled.push({ element: this, options });
    };

    try {
        setRoute(`#/movie/${movie.id}`);

        const commentsNode = await waitFor(() => mainContent().querySelector(".marker-comments"));
        const children = detailPageChildren();
        const indexOf = (className) =>
            children.findIndex((element) => element.classList.contains(className));
        const order = {
            hero: indexOf("marker-hero"),
            player: indexOf("player-section"),
            people: indexOf("marker-people"),
            review: indexOf("marker-review"),
            tag: indexOf("marker-tag"),
            comments: indexOf("marker-comments"),
        };

        assert.ok(commentsNode);
        assert.ok(order.hero < order.player);
        assert.ok(order.player < order.people);
        assert.ok(order.people < order.review);
        assert.ok(order.review < order.tag);
        assert.ok(order.tag < order.comments);
        assert.deepEqual(detailPageClassNames(), [
            "back-link",
            "marker-hero",
            "section player-section",
            "marker-people",
            "marker-review",
            "marker-tag",
            "marker-comments",
        ]);
        assert.equal(indexOf("marker-mark"), -1);
        assert.equal(children[0].classList.contains("back-link"), true);
        assert.equal(markCalls, 0, "the fallback mark builder must not run when profile exists");
        assert.deepEqual(reviewCalls, [[movie, movie.id]]);
        assert.deepEqual(tagCalls, [[movie]]);

        const heading = mainContent().querySelector(".player-section h2");

        assert.notEqual(document.activeElement, heading);
        assert.equal(heading.hasAttribute("tabindex"), false);
        assert.deepEqual(scrolled, [], "a plain movie route must not scroll to the player");
    } finally {
        detail.createDetailHero = original.hero;
        detail.createPeople = original.people;
        detail.createMarkSection = original.mark;
        profile.createReviewSection = original.review;
        profile.createTagSection = original.tag;
        comments.render = original.comments;

        if (originalScrollIntoView) {
            window.HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
        } else {
            delete window.HTMLElement.prototype.scrollIntoView;
        }
    }
});

test("moviePage composes injected page sections in order and swaps review/tag for the fallback mark", async () => {
    const id = 910031;
    const movie = { id, name: "Фильм на границе", type: "movie" };
    const invocations = [];
    const mounted = [];
    let profileAvailable = true;
    const sentinels = {
        hero: testNode("section", { className: "sentinel-hero" }),
        player: testNode("section", { className: "sentinel-player" }),
        people: testNode("section", { className: "sentinel-people" }),
        review: testNode("section", { className: "sentinel-review" }),
        tag: testNode("section", { className: "sentinel-tag" }),
        mark: testNode("section", { className: "sentinel-mark" }),
        comments: testNode("section", { className: "sentinel-comments" }),
    };
    const feature = featureWithCore("moviePage", {
        node: (tag, options) => testNode(tag, options),
        button: (text, className, action) => {
            const element = testNode("button", {
                className: `button ${className || ""}`,
                text,
            });

            if (action) {
                element.addEventListener("click", action);
            }

            return element;
        },
        clear: (element) => element.replaceChildren(),
        $: (selector, root = document) => root.querySelector(selector),
        setMain: (content) => {
            mounted.push(content);
            mainContent().replaceChildren(content);
        },
        api: async (path) => {
            invocations.push(["api", path]);

            return path.includes("/comments?") ? [] : movie;
        },
        currentRoute: () => ({ kind: "movie", id }),
        isSignedIn: () => false,
        readApiError: app.readApiError,
        createDetailHero: (value) => {
            invocations.push(["hero", value]);

            return sentinels.hero;
        },
        createPeople: (value) => {
            invocations.push(["people", value]);

            return sentinels.people;
        },
        createMarkSection: (value) => {
            invocations.push(["mark", value]);

            return sentinels.mark;
        },
        createPlayerSection: (value) => {
            invocations.push(["player", value]);

            return sentinels.player;
        },
        createReviewSection: (...args) => {
            invocations.push(["review", ...args]);

            return sentinels.review;
        },
        createTagSection: (...args) => {
            invocations.push(["tag", ...args]);

            return sentinels.tag;
        },
        hasProfile: () => profileAvailable,
        renderComments: (...args) => {
            invocations.push(["comments", ...args]);

            return sentinels.comments;
        },
        refreshSocialState: () => Promise.resolve(),
    });

    await feature.render(id);

    assert.deepEqual(
        [...mounted.at(-1).children].map((element) => element.className),
        [
            "back-link",
            "sentinel-hero",
            "sentinel-player",
            "sentinel-people",
            "sentinel-review",
            "sentinel-tag",
            "sentinel-comments",
        ]
    );
    assert.equal(
        mounted.at(-1).children[0].textContent,
        "← Вернуться к каталогу"
    );
    assert.deepEqual(
        invocations.filter(([kind]) => kind !== "api"),
        [
            ["hero", movie],
            ["player", movie],
            ["people", movie],
            ["review", movie, id],
            ["tag", movie],
            ["comments", id, []],
        ]
    );

    invocations.length = 0;
    profileAvailable = false;

    await feature.render(id);

    assert.deepEqual(
        [...mounted.at(-1).children].map((element) => element.className),
        [
            "back-link",
            "sentinel-hero",
            "sentinel-player",
            "sentinel-people",
            "sentinel-mark",
            "sentinel-comments",
        ]
    );
    assert.deepEqual(
        invocations.filter(([kind]) => kind !== "api"),
        [
            ["hero", movie],
            ["player", movie],
            ["people", movie],
            ["mark", movie],
            ["comments", id, []],
        ]
    );
});

test("movie route refreshes social state after mounting the signed-in page", async () => {
    const id = 910027;
    const movie = { id, name: "Фильм с обновлением", year: 2024, type: "movie" };
    const social = app.ext.socialState;
    const originalRefresh = social.refreshSocialState;
    const originalUser = app.state.user;
    const observed = [];

    app.state.user = { id: 7, display_name: "Анна", avatar_url: "" };
    mockApi(`GET /api/v1/movies/${id}`, () => json(200, { data: movie }));
    mockApi(`GET /api/v1/movies/${id}/comments`, () => json(200, { data: [] }));
    mockPlayer(id);

    social.refreshSocialState = () => {
        observed.push({
            hero: Boolean(mainContent().querySelector(".detail-hero")),
            player: Boolean(mainContent().querySelector(".player-section")),
            comments: Boolean(mainContent().querySelector("#comments-section")),
        });

        return Promise.resolve();
    };

    try {
        setRoute(`#/movie/${id}`);

        await waitFor(() => mainContent().querySelector("#comments-section"));
        await waitFor(() => observed.length >= 1);
        await flush(10);

        assert.deepEqual(observed, [
            { hero: true, player: true, comments: true },
        ]);
        assert.equal(app.state.user?.id, 7);
    } finally {
        social.refreshSocialState = originalRefresh;
        app.state.user = originalUser;
    }
});

test("movie route does not trigger a page-level social refresh for a guest", async () => {
    const id = 910028;
    const movie = { id, name: "Гостевой фильм", year: 2024, type: "movie" };
    const social = app.ext.socialState;
    const originalRefresh = social.refreshSocialState;
    const originalUser = app.state.user;
    const observed = [];

    app.state.user = null;
    mockApi(`GET /api/v1/movies/${id}`, () => json(200, { data: movie }));
    mockApi(`GET /api/v1/movies/${id}/comments`, () => json(200, { data: [] }));
    mockPlayer(id);

    social.refreshSocialState = () => {
        observed.push(true);

        return Promise.resolve();
    };

    try {
        setRoute(`#/movie/${id}`);

        await waitFor(() => mainContent().querySelector("#comments-section"));
        await flush(10);

        assert.deepEqual(observed, []);
        assert.equal(app.state.user, null);
    } finally {
        social.refreshSocialState = originalRefresh;
        app.state.user = originalUser;
    }
});

test("movie route keeps the loading shell until controlled movie and comments requests settle", async () => {
    const id = 910018;
    const movie = { id, name: "Фильм в загрузке", year: 2024, type: "movie" };
    const moviePending = deferred();
    const commentsPending = deferred();

    mockApi(`GET /api/v1/movies/${id}`, () => moviePending.promise);
    mockApi(`GET /api/v1/movies/${id}/comments`, () => commentsPending.promise);

    setRoute(`#/movie/${id}`);
    await flush(10);

    const article = mainContent().querySelector("article.detail");

    assert.ok(article, "the movie route must render its loading shell");
    assert.ok(
        article.querySelector(".skeleton.h-440"),
        "the loading shell keeps the detail skeleton"
    );
    assert.equal(article.querySelector("#comments-section"), null);
    assert.equal(article.querySelector(".detail-hero"), null);
    assert.equal(article.children[0].classList.contains("back-link"), true);

    const movieCalls = calls.filter(
        ({ key }) => key === `GET /api/v1/movies/${id}`
    );
    const commentsCalls = calls.filter(
        ({ key }) => key === `GET /api/v1/movies/${id}/comments`
    );

    assert.equal(movieCalls.length, 1);
    assert.equal(commentsCalls.length, 1);

    for (const call of [movieCalls[0], commentsCalls[0]]) {
        assert.equal(call.init.method, "GET");
        assert.equal(call.init.credentials, "same-origin");
        assert.equal(call.init.redirect, "error");
        assert.equal(call.init.referrerPolicy, "no-referrer");
    }

    assert.equal(movieCalls[0].url.pathname, `/api/v1/movies/${id}`);
    assert.equal(movieCalls[0].url.search, "");
    assert.equal(
        commentsCalls[0].url.pathname,
        `/api/v1/movies/${id}/comments`
    );
    assert.equal(commentsCalls[0].url.search, "?page=1&limit=50");

    moviePending.resolve(json(200, { data: movie }));
    await flush(20);

    assert.ok(
        mainContent().querySelector("article.detail"),
        "the loading shell must stay mounted while comments are still pending"
    );
    assert.ok(
        mainContent().querySelector(".skeleton.h-440"),
        "resolving only the movie must keep the detail skeleton"
    );
    assert.equal(mainContent().querySelector(".detail-hero"), null);
    assert.equal(mainContent().querySelector("#comments-section"), null);

    commentsPending.resolve(json(200, { data: [] }));

    const hero = await waitFor(() => mainContent().querySelector(".detail-hero"));

    assert.match(hero.textContent, new RegExp(movie.name));
    assert.ok(mainContent().querySelector("#comments-section"));
});

test("moviePage sends both initial requests with auth:false and keeps the Russian fallback at the injected boundary", async () => {
    const id = 910019;
    const recorded = [];
    const feature = featureWithCore("moviePage", {
        node: testNode,
        button: (text, className, action) => {
            const element = testNode("button", {
                className: `button ${className || ""}`,
                text,
            });

            if (action) {
                element.addEventListener("click", action);
            }

            return element;
        },
        clear: (element) => element.replaceChildren(),
        $: (selector, root = document) => root.querySelector(selector),
        setMain: (content) => mainContent().replaceChildren(content),
        api: async (path, options) => {
            recorded.push({ path, options });

            throw new Error("network down");
        },
        currentRoute: () => ({ kind: "movie", id }),
        isSignedIn: () => false,
        readApiError: app.readApiError,
    });

    await feature.render(id);

    assert.deepEqual(
        recorded.map(({ path }) => path),
        [
            `/api/v1/movies/${id}`,
            `/api/v1/movies/${id}/comments?page=1&limit=50`,
        ]
    );
    assert.deepEqual(
        recorded.map(({ options }) => options),
        [{ auth: false }, { auth: false }]
    );
    assert.equal(
        mainContent().querySelector(".error-state").textContent,
        "Не удалось открыть фильм."
    );
});

test("movie route still renders the movie and empty comments when comments fail", async () => {
    const id = 910020;
    const movie = { id, name: "Фильм без комментариев", year: 2024, type: "movie" };

    mockApi(`GET /api/v1/movies/${id}`, () => json(200, { data: movie }));
    mockApi(`GET /api/v1/movies/${id}/comments`, () =>
        json(500, { error: { message: "Комментарии недоступны." } })
    );
    mockPlayer(id);

    setRoute(`#/movie/${id}`);

    const commentsSection = await waitFor(() =>
        mainContent().querySelector("#comments-section")
    );

    assert.equal(
        mainContent().querySelector(".detail-hero h1").textContent,
        movie.name
    );
    assert.equal(mainContent().querySelector(".error-state"), null);
    assert.equal(
        commentsSection.querySelector("#comment-count").textContent,
        "0 комментариев"
    );
    assert.equal(
        commentsSection.querySelector("#comments-list .empty").textContent,
        "Пока нет комментариев. Начните разговор."
    );
});

test("movie route renders the movie when the optional comments request fails after the movie settles", async () => {
    const id = 910029;
    const movie = { id, name: "Фильм с поздним сбоем", year: 2024, type: "movie" };
    const moviePending = deferred();
    const commentsPending = deferred();

    mockApi(`GET /api/v1/movies/${id}`, () => moviePending.promise);
    mockApi(`GET /api/v1/movies/${id}/comments`, () => commentsPending.promise);
    mockPlayer(id);

    setRoute(`#/movie/${id}`);
    await flush(10);

    moviePending.resolve(json(200, { data: movie }));
    await flush(20);

    assert.ok(mainContent().querySelector(".skeleton.h-440"));
    assert.equal(mainContent().querySelector(".detail-hero"), null);

    commentsPending.resolve(
        json(500, { error: { message: "Комментарии недоступны." } })
    );

    const hero = await waitFor(() => mainContent().querySelector(".detail-hero"));
    const commentsSection = await waitFor(() =>
        mainContent().querySelector("#comments-section")
    );

    assert.equal(hero.querySelector("h1").textContent, movie.name);
    assert.equal(mainContent().querySelector(".error-state"), null);
    assert.equal(
        commentsSection.querySelector("#comment-count").textContent,
        "0 комментариев"
    );
    assert.equal(
        commentsSection.querySelector("#comments-list .empty").textContent,
        "Пока нет комментариев. Начните разговор."
    );
});

test("a late movie success cannot replace the active route DOM", async () => {
    const staleId = 910021;
    const activeId = 910022;
    const staleMovie = { id: staleId, name: "Устаревший фильм", type: "movie" };
    const activeMovie = { id: activeId, name: "Активный фильм", type: "movie" };
    const stalePending = deferred();

    mockApi(`GET /api/v1/movies/${staleId}`, () => stalePending.promise);
    mockApi(`GET /api/v1/movies/${staleId}/comments`, () =>
        json(200, { data: [] })
    );
    mockApi(`GET /api/v1/movies/${activeId}`, () =>
        json(200, { data: activeMovie })
    );
    mockApi(`GET /api/v1/movies/${activeId}/comments`, () =>
        json(200, { data: [] })
    );

    setRoute(`#/movie/${staleId}`);
    await flush(10);

    const staleArticle = mainContent().querySelector("article.detail");

    assert.ok(staleArticle);

    setRoute(`#/movie/${activeId}`);

    await waitFor(
        () =>
            mainContent().querySelector(".detail-hero h1")?.textContent ===
            activeMovie.name
    );

    const activeArticle = mainContent().querySelector("article.detail");

    stalePending.resolve(json(200, { data: staleMovie }));
    await flush(20);

    assert.equal(mainContent().querySelector("article.detail"), activeArticle);
    assert.equal(
        mainContent().querySelector(".detail-hero h1").textContent,
        activeMovie.name
    );
    assert.equal(mainContent().textContent.includes(staleMovie.name), false);
    assert.equal(staleArticle.isConnected, false);
    assert.ok(
        staleArticle.querySelector(".skeleton.h-440"),
        "a stale success must not clear the stale loading page"
    );
    assert.equal(staleArticle.querySelector(".detail-hero"), null);
});

test("a late movie failure only mutates the stale detached page and keeps the active DOM", async () => {
    const staleId = 910023;
    const activeId = 910024;
    const activeMovie = { id: activeId, name: "Активная страница", type: "movie" };
    const stalePending = deferred();

    mockApi(`GET /api/v1/movies/${staleId}`, () => stalePending.promise);
    mockApi(`GET /api/v1/movies/${staleId}/comments`, () =>
        json(200, { data: [] })
    );
    mockApi(`GET /api/v1/movies/${activeId}`, () =>
        json(200, { data: activeMovie })
    );
    mockApi(`GET /api/v1/movies/${activeId}/comments`, () =>
        json(200, { data: [] })
    );
    mockPlayer(staleId);
    mockPlayer(activeId);

    setRoute(`#/movie/${staleId}`);
    await flush(10);

    const staleArticle = mainContent().querySelector("article.detail");

    assert.ok(staleArticle);

    setRoute(`#/movie/${activeId}`);

    await waitFor(
        () =>
            mainContent().querySelector(".detail-hero h1")?.textContent ===
            activeMovie.name
    );

    const activeArticle = mainContent().querySelector("article.detail");

    stalePending.resolve(
        json(500, { error: { message: "Старый фильм недоступен." } })
    );
    await flush(20);

    assert.equal(mainContent().querySelector("article.detail"), activeArticle);
    assert.equal(
        mainContent().querySelector(".detail-hero h1").textContent,
        activeMovie.name
    );
    assert.equal(mainContent().querySelector(".error-state"), null);
    assert.equal(staleArticle.isConnected, false);
    assert.equal(
        staleArticle.querySelector(".error-state").textContent,
        "Старый фильм недоступен."
    );
    assert.equal(
        [...staleArticle.querySelectorAll("button")].some(
            (item) => item.textContent === "Попробовать снова"
        ),
        true
    );
});

test("a late movie failure after leaving the movie route only mutates the detached page", async () => {
    const staleId = 910030;
    const stalePending = deferred();

    mockApi(`GET /api/v1/movies/${staleId}`, () => stalePending.promise);
    mockApi(`GET /api/v1/movies/${staleId}/comments`, () =>
        json(200, { data: [] })
    );

    setRoute(`#/movie/${staleId}`);
    await flush(10);

    const staleArticle = mainContent().querySelector("article.detail");

    assert.ok(staleArticle);

    setRoute("#/");

    const catalogTitle = await waitFor(() =>
        mainContent().querySelector("#catalog-title")
    );

    assert.equal(mainContent().querySelector("article.detail"), null);

    stalePending.resolve(
        json(500, { error: { message: "Старый маршрут недоступен." } })
    );
    await flush(20);

    assert.equal(mainContent().querySelector("#catalog-title"), catalogTitle);
    assert.equal(mainContent().querySelector("article.detail"), null);
    assert.equal(staleArticle.isConnected, false);
    assert.equal(
        staleArticle.querySelector(".error-state").textContent,
        "Старый маршрут недоступен."
    );
    assert.equal(
        [...staleArticle.querySelectorAll("button")].some(
            (item) => item.textContent === "Попробовать снова"
        ),
        true
    );
});

test("movie route failure shows the API text and retry requests the same movie and comments again", async () => {
    const id = 910025;
    const movie = { id, name: "Фильм после повтора", year: 2024, type: "movie" };
    const retryPending = deferred();
    let movieAttempts = 0;

    mockApi(`GET /api/v1/movies/${id}`, () => {
        movieAttempts += 1;

        return movieAttempts === 1
            ? json(500, { error: { message: "Фильм временно недоступен." } })
            : retryPending.promise;
    });
    mockApi(`GET /api/v1/movies/${id}/comments`, () => json(200, { data: [] }));
    mockPlayer(id);

    setRoute(`#/movie/${id}`);

    const errorState = await waitFor(() =>
        mainContent().querySelector(".error-state")
    );

    const movieCalls = () =>
        calls.filter(({ key }) => key === `GET /api/v1/movies/${id}`);
    const commentsCalls = () =>
        calls.filter(({ key }) => key === `GET /api/v1/movies/${id}/comments`);

    assert.equal(errorState.textContent, "Фильм временно недоступен.");
    assert.equal(
        mainContent().querySelector("article.detail .back-link").textContent,
        "← Вернуться к каталогу"
    );
    assert.equal(movieCalls().length, 1);
    assert.equal(commentsCalls().length, 1);
    assert.equal(movieCalls()[0].url.pathname, `/api/v1/movies/${id}`);
    assert.equal(movieCalls()[0].url.search, "");
    assert.equal(
        commentsCalls()[0].url.search,
        "?page=1&limit=50"
    );

    const retry = [...mainContent().querySelectorAll("button")].find(
        (item) => item.textContent === "Попробовать снова"
    );

    assert.ok(retry);
    retry.click();

    assert.ok(mainContent().querySelector(".skeleton.h-440"));
    assert.equal(mainContent().querySelector(".error-state"), null);

    await waitFor(
        () => movieCalls().length === 2 && commentsCalls().length === 2
    );

    assert.equal(movieAttempts, 2);
    assert.equal(movieCalls()[1].url.pathname, `/api/v1/movies/${id}`);
    assert.equal(movieCalls()[1].url.search, "");
    assert.equal(movieCalls()[1].init.method, "GET");
    assert.equal(
        commentsCalls()[1].url.pathname,
        `/api/v1/movies/${id}/comments`
    );
    assert.equal(commentsCalls()[1].url.search, "?page=1&limit=50");

    retryPending.resolve(json(200, { data: movie }));

    await waitFor(
        () =>
            mainContent().querySelector(".detail-hero h1")?.textContent ===
            movie.name
    );

    assert.equal(mainContent().querySelector(".error-state"), null);
});

test("movie route keeps a signed-in session on public 401 movie and comments responses", async () => {
    const id = 910026;

    app.state.user = { id: 7, display_name: "Анна", avatar_url: "" };
    mockApi(`GET /api/v1/movies/${id}`, () =>
        json(401, { error: { message: "Требуется вход." } })
    );
    mockApi(`GET /api/v1/movies/${id}/comments`, () =>
        json(401, { error: { message: "Комментарии недоступны." } })
    );

    setRoute(`#/movie/${id}`);

    const errorState = await waitFor(() =>
        mainContent().querySelector(".error-state")
    );

    assert.equal(errorState.textContent, "Требуется вход.");
    assert.equal(app.state.user?.id, 7);
    assert.equal(app.isSignedIn(), true);
    assert.equal(
        calls.some(({ key }) => key === "POST /api/v1/auth/logout"),
        false,
        "public movie/comments 401 responses must not trigger the global logout request"
    );
    assert.equal(
        calls.filter(({ key }) => key === `GET /api/v1/movies/${id}`).length,
        1
    );
    assert.equal(
        calls.filter(({ key }) => key === `GET /api/v1/movies/${id}/comments`)
            .length,
        1
    );
});

test("movie-detail.js is loaded and packaged exactly once before app.js in every asset list", () => {
    const featureScripts = [
        "profile.js",
        "messenger.js",
        "auth.js",
        "comments.js",
        "player.js",
        "account-tabs.js",
        "account-shell.js",
        "genre-collections.js",
        "catalog-controls.js",
        "catalog-page.js",
        "catalog-search.js",
        "catalog-cards.js",
        "movie-detail.js",
    ];
    const scripts = htmlScriptEntries(readProjectFile("index.html")).filter(
        ({ src }) => src
    );
    const scriptSources = scripts.map(({ src }) => src);
    const appIndex = scriptSources.indexOf("app.js");
    const movieDetailIndex = scriptSources.indexOf("movie-detail.js");

    assert.equal(countToken(scriptSources, "movie-detail.js"), 1);
    assert.ok(movieDetailIndex >= 0, "movie-detail.js must load in index.html");
    assert.ok(movieDetailIndex < appIndex, "movie-detail.js must load before app.js");
    assert.match(
        scripts[movieDetailIndex].attrs,
        /\bdefer\b/i,
        "the movie-detail script must stay deferred"
    );
    for (const name of featureScripts) {
        assert.ok(scriptSources.includes(name), `${name} must load in index.html`);
        assert.ok(
            scriptSources.indexOf(name) < appIndex,
            `${name} must load before app.js in index.html`
        );
    }

    const loaded = testLoaderEntries(readProjectFile("tests/setup.js"));
    const loadedAppIndex = loaded.indexOf("app.js");
    const loadedMovieDetailIndex = loaded.indexOf("movie-detail.js");

    assert.equal(countToken(loaded, "movie-detail.js"), 1);
    assert.ok(
        loadedMovieDetailIndex >= 0,
        "movie-detail.js must load in the test harness"
    );
    assert.ok(
        loadedMovieDetailIndex < loadedAppIndex,
        "movie-detail.js must load before app.js in the test harness"
    );
    for (const name of featureScripts) {
        assert.ok(loaded.includes(name), `${name} must load in the test harness`);
        assert.ok(
            loaded.indexOf(name) < loadedAppIndex,
            `${name} must load before app.js in the test harness`
        );
    }

    const scriptsPackage = JSON.parse(readProjectFile("package.json")).scripts;

    assert.equal(countToken(nodeCheckTargets(scriptsPackage.lint), "movie-detail.js"), 1);
    assert.equal(
        countToken(coverageIncludes(scriptsPackage.coverage), "movie-detail.js"),
        1
    );

    const dockerSources = dockerStaticSources(readProjectFile("Dockerfile"));

    assert.equal(countToken(dockerSources, "movie-detail.js"), 1);
    assert.ok(dockerSources.includes("app.js"));

    const releaseArchives = releaseStaticArchives(
        readProjectFile(".github/workflows/release.yml")
    );

    assert.equal(releaseArchives.length, 1, "expected one static release archive command");
    assert.equal(countToken(releaseArchives[0].sources, "movie-detail.js"), 1);
    assert.ok(releaseArchives[0].sources.includes("app.js"));
});

const MOVIE_THEME_PALETTE = Object.freeze({
    background: "#0b132b",
    surface: "#1c2541",
    accent: "#f4d35e",
    text: "#f7f7ff",
});
const MOVIE_ALT_PALETTE = Object.freeze({
    background: "#2d1b2e",
    surface: "#4a2545",
    accent: "#7bdff2",
    text: "#ffffff",
});
const MOVIE_STALE_PALETTE = Object.freeze({
    background: "#3a0ca3",
    surface: "#7209b7",
    accent: "#f72585",
    text: "#f8f9fa",
});
const MOVIE_THEME_POSTER = "https://cdn.example/posters/theme.jpg";
const MOVIE_ALT_POSTER = "https://cdn.example/posters/alternate.jpg";
const MOVIE_STALE_POSTER = "https://cdn.example/posters/stale.jpg";

function themedMovie(id, overrides = {}) {
    return Object.assign(
        {
            id,
            name: `Фильм ${id}`,
            type: "movie",
            year: 2024,
            poster: { preview_url: MOVIE_THEME_POSTER },
            palette: MOVIE_THEME_PALETTE,
        },
        overrides
    );
}

function mockMovieRoute(movie, handlers = {}) {
    mockApi(
        `GET /api/v1/movies/${movie.id}`,
        handlers.movie || (() => json(200, { data: movie }))
    );
    mockApi(
        `GET /api/v1/movies/${movie.id}/comments`,
        handlers.comments || (() => json(200, { data: [] }))
    );

    if (handlers.player !== false) {
        mockPlayer(movie.id);
    }
}

function parseStyleDeclarations(source) {
    return source
        .split(";")
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
            const separator = part.indexOf(":");

            if (separator <= 0) {
                return null;
            }

            return {
                name: part.slice(0, separator).trim(),
                value: part.slice(separator + 1).trim(),
            };
        })
        .filter(Boolean);
}

function styleDeclarations(element) {
    if (!element) {
        return [];
    }

    const declarations = parseStyleDeclarations(
        element.getAttribute("style") || ""
    );
    const seen = new Set(declarations.map(({ name }) => name));

    if (element.style) {
        for (let index = 0; index < element.style.length; index += 1) {
            const name = element.style.item(index);

            if (!name || seen.has(name)) {
                continue;
            }

            seen.add(name);
            declarations.push({
                name,
                value: element.style.getPropertyValue(name),
            });
        }
    }

    return declarations;
}

function customProperties(element) {
    return styleDeclarations(element).filter(({ name }) => name.startsWith("--"));
}

function customPropertyText(element) {
    return customProperties(element)
        .map(({ name, value }) => `${name}: ${value}`)
        .join("\n")
        .toLowerCase();
}

function normalDeclarations(element) {
    return styleDeclarations(element).filter(({ name }) => !name.startsWith("--"));
}

function paletteColorList(palette) {
    return Object.values(palette || {}).filter(
        (value) => typeof value === "string"
    );
}

function inlineStyleText(element) {
    return (
        element?.getAttribute?.("style") ||
        element?.style?.cssText ||
        ""
    ).toLowerCase();
}

function chromeStyleText() {
    return [
        document.documentElement,
        document.body,
        document.querySelector("header"),
        mainContent(),
    ]
        .filter(Boolean)
        .map((element) => inlineStyleText(element))
        .join("\n");
}

const MOVIE_THEME_MARKER = "data-movie-theme";
const MOVIE_THEME_PROPERTIES = Object.freeze([
    "--movie-background",
    "--movie-surface",
    "--movie-accent",
    "--movie-text",
    "--movie-poster",
]);
const MOVIE_THEME_COLOR_PROPERTIES = Object.freeze({
    background: "--movie-background",
    surface: "--movie-surface",
    accent: "--movie-accent",
    text: "--movie-text",
});

function themeRoot() {
    return document.body;
}

function themeMarker(element = themeRoot()) {
    return element?.getAttribute?.(MOVIE_THEME_MARKER) ?? null;
}

function themePreferenceSnapshot() {
    return {
        documentTheme: document.documentElement.dataset.theme ?? null,
        storedTheme: window.localStorage.getItem("treviewer.theme"),
    };
}

function assertNoThemeLeak(needles, label) {
    const chrome = chromeStyleText();

    for (const needle of needles) {
        assert.equal(
            chrome.includes(String(needle).toLowerCase()),
            false,
            `${label}: ${needle} must not leak into the page chrome`
        );
    }
}

function assertArticleUnskinned(article, label) {
    assert.ok(article, `${label}: the detail article must exist`);
    assert.equal(
        themeMarker(article),
        null,
        `${label}: the movie marker must not be placed on the article`
    );
    assert.deepEqual(
        customProperties(article),
        [],
        `${label}: the article must not own movie theme custom properties`
    );
    assert.equal(
        /url\s*\(/i.test(inlineStyleText(article)),
        false,
        `${label}: the article must not receive a background URL`
    );
}

function assertRouteHasTheme(movie, label = "theme") {
    const root = themeRoot();
    const declarations = customProperties(root);
    const names = declarations.map(({ name }) => name).sort();
    const values = new Map(
        declarations.map(({ name, value }) => [name, value.toLowerCase()])
    );
    const article = mainContent().querySelector("article.detail");

    assert.equal(root, document.body, `${label}: the theme root is the page body`);
    assert.equal(
        themeMarker(root),
        "true",
        `${label}: the route root must carry the movie theme marker`
    );
    assert.deepEqual(
        names,
        [...MOVIE_THEME_PROPERTIES].sort(),
        `${label}: the route root must receive exactly the five known properties`
    );

    for (const [name, property] of Object.entries(MOVIE_THEME_COLOR_PROPERTIES)) {
        assert.equal(
            values.get(property),
            movie.palette[name].toLowerCase(),
            `${label}: ${property} must equal the validated palette ${name}`
        );
    }

    const posterValue = values.get("--movie-poster") || "";

    assert.match(posterValue, /^url\(/i, `${label}: the poster must be a CSS url`);
    assert.ok(
        posterValue.includes(String(movie.poster.preview_url).toLowerCase()),
        `${label}: the validated poster URL must appear in --movie-poster`
    );

    assert.equal(
        root.contains(document.querySelector("header")),
        true,
        `${label}: the shared header must live inside the themed root`
    );
    assert.equal(
        root.contains(article),
        true,
        `${label}: the movie sections must live inside the themed root`
    );
    assert.equal(
        customPropertyText(document.querySelector("header")),
        "",
        `${label}: the header must inherit the palette without its own variables`
    );
    assertArticleUnskinned(article, label);
}

function assertRouteHasNoTheme(label, article) {
    const root = themeRoot();
    const target = article || mainContent().querySelector("article.detail");

    assert.equal(
        themeMarker(root),
        null,
        `${label}: the route root must not keep the movie marker`
    );
    assert.deepEqual(
        customProperties(root),
        [],
        `${label}: the route root must not keep movie theme custom properties`
    );
    assert.equal(
        /url\s*\(/i.test(inlineStyleText(root)),
        false,
        `${label}: the route root must not keep a poster background URL`
    );
    assert.equal(
        themeMarker(document.documentElement),
        null,
        `${label}: the document element must stay unthemed`
    );

    if (target) {
        assertArticleUnskinned(target, label);
    }
}

async function waitForDetailArticle(name) {
    return waitFor(() => {
        const article = mainContent().querySelector("article.detail");
        const heading = article?.querySelector(".detail-hero h1");

        if (!heading) {
            return null;
        }

        if (name && heading.textContent !== name) {
            return null;
        }

        return article;
    });
}

async function waitForThemedRoute(movie) {
    const article = await waitForDetailArticle(movie.name);

    await waitFor(() => {
        const text = customPropertyText(themeRoot());

        return (
            themeMarker(themeRoot()) === "true" &&
            text.includes(movie.palette.background.toLowerCase()) &&
            text.includes(String(movie.poster.preview_url).toLowerCase())
        );
    });

    return article;
}

function cssRuleBlocks(source) {
    const css = source.replace(/\/\*[\s\S]*?\*\//g, "");
    const blocks = [];

    for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        blocks.push({
            selector: match[1].trim(),
            body: match[2],
        });
    }

    return blocks;
}

function cssAtRuleBlocks(source, marker) {
    const css = source.replace(/\/\*[\s\S]*?\*\//g, "");
    const blocks = [];
    let from = 0;

    while ((from = css.indexOf(marker, from)) !== -1) {
        const open = css.indexOf("{", from);

        if (open === -1) {
            break;
        }

        let depth = 0;
        let end = -1;

        for (let index = open; index < css.length; index += 1) {
            if (css[index] === "{") {
                depth += 1;
            } else if (css[index] === "}") {
                depth -= 1;

                if (depth === 0) {
                    end = index;
                    break;
                }
            }
        }

        if (end === -1) {
            break;
        }

        blocks.push(css.slice(open + 1, end));
        from = end + 1;
    }

    return blocks;
}

test("movie route applies the exact validated theme to the shared page root, not the article", async () => {
    const movie = themedMovie(920101);
    const preferences = themePreferenceSnapshot();

    mockMovieRoute(movie);
    setRoute(`#/movie/${movie.id}`);

    const article = await waitForThemedRoute(movie);

    assert.equal(article, mainContent().querySelector("article.detail"));
    assertRouteHasTheme(movie, "valid movie theme");
    assert.equal(
        themeMarker(article),
        null,
        "the marker must live on the shared root instead of the article"
    );
    assert.equal(
        customPropertyText(article),
        "",
        "the article must not own movie theme variables"
    );
    assert.deepEqual(
        themePreferenceSnapshot(),
        preferences,
        "the route theme must not change the unrelated light/dark preference"
    );
});

test("movie route ignores missing, partial, malformed and CSS-like palette values", async () => {
    const cases = [
        { label: "missing", palette: undefined },
        { label: "null", palette: null },
        {
            label: "partial",
            palette: {
                background: MOVIE_THEME_PALETTE.background,
                surface: MOVIE_THEME_PALETTE.surface,
            },
        },
        {
            label: "non-hex",
            palette: {
                background: "red",
                surface: "rgb(1, 2, 3)",
                accent: "hsl(10 20% 30%)",
                text: "not-a-color",
            },
        },
        {
            label: "wrong-length",
            palette: {
                background: "#12345",
                surface: "#1234567",
                accent: "#gggggg",
                text: "#1234",
            },
        },
        {
            label: "css-like",
            palette: {
                background: `${MOVIE_THEME_PALETTE.background}; background-image: url(https://evil.example/poster.jpg)`,
                surface: MOVIE_THEME_PALETTE.surface,
                accent: MOVIE_THEME_PALETTE.accent,
                text: MOVIE_THEME_PALETTE.text,
            },
        },
        {
            label: "url",
            palette: {
                background: "url(https://evil.example/poster.jpg)",
                surface: MOVIE_THEME_PALETTE.surface,
                accent: MOVIE_THEME_PALETTE.accent,
                text: MOVIE_THEME_PALETTE.text,
            },
        },
    ];

    for (const [index, item] of cases.entries()) {
        const movie = themedMovie(920110 + index, {
            name: `Фильм без темы ${index}`,
            palette: item.palette,
        });

        mockMovieRoute(movie);
        setRoute(`#/movie/${movie.id}`);

        const article = await waitForDetailArticle(movie.name);

        await flush(10);
        assertRouteHasNoTheme(item.label, article);
        assert.equal(
            inlineStyleText(themeRoot()).includes("evil.example"),
            false,
            `${item.label}: CSS-like values must not reach the route root`
        );
        assertNoThemeLeak(
            [
                ...paletteColorList(MOVIE_THEME_PALETTE),
                MOVIE_THEME_POSTER,
                "evil.example",
            ],
            item.label
        );
    }
});

test("movie route refuses to theme the shared root when the poster URL is missing or invalid", async () => {
    const cases = [
        { label: "missing", poster: undefined },
        { label: "null", poster: null },
        { label: "empty", poster: { preview_url: "" } },
        { label: "javascript", poster: { preview_url: "javascript:alert(1)" } },
        { label: "data", poster: { preview_url: "data:image/png;base64,AAAA" } },
        { label: "malformed", poster: { preview_url: "not a url" } },
    ];

    for (const [index, item] of cases.entries()) {
        const movie = themedMovie(920130 + index, {
            name: `Фильм без постера ${index}`,
            poster: item.poster,
        });

        mockMovieRoute(movie);
        setRoute(`#/movie/${movie.id}`);

        const article = await waitForDetailArticle(movie.name);

        await flush(10);
        assertRouteHasNoTheme(item.label, article);
        assertNoThemeLeak(
            [
                ...paletteColorList(movie.palette),
                "javascript:",
                "data:image",
                "not a url",
            ],
            item.label
        );
    }
});

test("movie theme waits for a successful detail response and is cleared during loading, error and retry", async () => {
    const id = 920140;
    const movie = themedMovie(id);
    const moviePending = deferred();
    const commentsPending = deferred();
    const preferences = themePreferenceSnapshot();

    mockMovieRoute(movie, {
        movie: () => moviePending.promise,
        comments: () => commentsPending.promise,
    });

    setRoute(`#/movie/${id}`);

    const loadingArticle = await waitFor(() =>
        mainContent().querySelector("article.detail")
    );

    await flush(10);
    assertRouteHasNoTheme("initial loading", loadingArticle);

    moviePending.resolve(json(200, { data: movie }));
    await flush(20);

    assert.ok(mainContent().querySelector(".skeleton.h-440"));
    assertRouteHasNoTheme(
        "movie settled while comments are pending",
        mainContent().querySelector("article.detail")
    );

    commentsPending.resolve(json(200, { data: [] }));

    await waitForThemedRoute(movie);

    assertRouteHasTheme(movie, "detail success");

    const errorId = 920141;
    const errorMovie = themedMovie(errorId);
    const retryPending = deferred();
    let attempts = 0;

    mockMovieRoute(errorMovie, {
        movie: () => {
            attempts += 1;

            return attempts === 1
                ? json(500, { error: { message: "Фильм недоступен." } })
                : retryPending.promise;
        },
        comments: () => json(200, { data: [] }),
    });

    setRoute(`#/movie/${errorId}`);

    assertRouteHasNoTheme("movie change to the error route");

    const errorArticle = await waitFor(() => {
        const article = mainContent().querySelector("article.detail");

        return article?.querySelector(".error-state") ? article : null;
    });

    assert.equal(
        errorArticle.querySelector(".error-state").textContent,
        "Фильм недоступен."
    );
    assertRouteHasNoTheme("error state", errorArticle);
    assertNoThemeLeak(
        [...paletteColorList(errorMovie.palette), errorMovie.poster.preview_url],
        "error state"
    );

    const retry = [...errorArticle.querySelectorAll("button")].find(
        (item) => item.textContent === "Попробовать снова"
    );

    assert.ok(retry);
    retry.click();

    await waitFor(() => mainContent().querySelector(".skeleton.h-440"));
    assertRouteHasNoTheme(
        "retry loading",
        mainContent().querySelector("article.detail")
    );

    retryPending.resolve(json(200, { data: errorMovie }));

    await waitForThemedRoute(errorMovie);
    assertRouteHasTheme(errorMovie, "retry success");
    assert.deepEqual(
        themePreferenceSnapshot(),
        preferences,
        "loading, error and retry must not change the light/dark preference"
    );
});

test("movie theme is cleared synchronously when navigating to a non-movie route", async () => {
    const movie = themedMovie(920150);

    mockMovieRoute(movie);
    setRoute(`#/movie/${movie.id}`);

    const article = await waitForThemedRoute(movie);

    assertRouteHasTheme(movie, "before navigation");

    setRoute("#/");

    assertRouteHasNoTheme("immediately after navigation");

    const catalogTitle = await waitFor(() =>
        mainContent().querySelector("#catalog-title")
    );

    assert.ok(catalogTitle);
    assert.equal(mainContent().querySelector("article.detail"), null);
    assert.equal(article.isConnected, false);
    assertNoThemeLeak(
        [...paletteColorList(movie.palette), movie.poster.preview_url],
        "catalog route"
    );
});

test("movie theme switches with the movie without retaining the previous palette", async () => {
    const first = themedMovie(920160, { name: "Первый фильм" });
    const second = themedMovie(920161, {
        name: "Второй фильм",
        poster: { preview_url: MOVIE_ALT_POSTER },
        palette: MOVIE_ALT_PALETTE,
    });

    mockMovieRoute(first);
    mockMovieRoute(second);

    setRoute(`#/movie/${first.id}`);

    const firstArticle = await waitForThemedRoute(first);

    assertRouteHasTheme(first, "first movie");

    setRoute(`#/movie/${second.id}`);

    assertRouteHasNoTheme("immediately after the movie change");

    const secondArticle = await waitForThemedRoute(second);

    assert.notEqual(secondArticle, firstArticle);
    assert.equal(mainContent().querySelector("article.detail"), secondArticle);
    assertRouteHasTheme(second, "second movie");
    assert.equal(firstArticle.isConnected, false);
    assertNoThemeLeak(
        [...paletteColorList(first.palette), first.poster.preview_url],
        "after switching movies"
    );
    assert.equal(
        customPropertyText(themeRoot()).includes(
            first.palette.background.toLowerCase()
        ),
        false,
        "the previous background must not survive a movie change"
    );
});

test("a late movie success after leaving the route cannot apply its palette to the catalog", async () => {
    const stale = themedMovie(920170, { name: "Поздний фильм" });
    const stalePending = deferred();

    mockMovieRoute(stale, {
        movie: () => stalePending.promise,
    });

    setRoute(`#/movie/${stale.id}`);

    const staleArticle = await waitFor(() =>
        mainContent().querySelector("article.detail")
    );

    assert.ok(staleArticle);

    setRoute("#/");

    assertRouteHasNoTheme("leaving the pending movie route");

    const catalogTitle = await waitFor(() =>
        mainContent().querySelector("#catalog-title")
    );

    stalePending.resolve(json(200, { data: stale }));
    await flush(20);

    assert.equal(mainContent().querySelector("#catalog-title"), catalogTitle);
    assert.equal(mainContent().querySelector("article.detail"), null);
    assert.equal(staleArticle.isConnected, false);
    assertRouteHasNoTheme("late success on the catalog");
    assertNoThemeLeak(
        [...paletteColorList(stale.palette), stale.poster.preview_url],
        "late success"
    );
});

test("a late movie failure after leaving the route cannot leave movie theme values in the catalog", async () => {
    const stale = themedMovie(920171, { name: "Поздний сбой" });
    const stalePending = deferred();

    mockMovieRoute(stale, {
        movie: () => stalePending.promise,
    });

    setRoute(`#/movie/${stale.id}`);

    const staleArticle = await waitFor(() =>
        mainContent().querySelector("article.detail")
    );

    assert.ok(staleArticle);

    setRoute("#/");

    assertRouteHasNoTheme("leaving the pending movie route");

    const catalogTitle = await waitFor(() =>
        mainContent().querySelector("#catalog-title")
    );

    stalePending.resolve(
        json(500, { error: { message: "Поздний сбой." } })
    );
    await flush(20);

    assert.equal(mainContent().querySelector("#catalog-title"), catalogTitle);
    assert.equal(mainContent().querySelector("article.detail"), null);
    assert.equal(staleArticle.isConnected, false);
    assertRouteHasNoTheme("late failure on the catalog");
    assertNoThemeLeak(
        [...paletteColorList(stale.palette), stale.poster.preview_url],
        "late failure"
    );
});

test("an older same-id render cannot recolor the active route or steal watch focus after leaving and re-entering", async () => {
    const id = 920180;
    const stale = themedMovie(id, {
        name: "Старая версия",
        poster: { preview_url: MOVIE_STALE_POSTER },
        palette: MOVIE_STALE_PALETTE,
    });
    const active = themedMovie(id, {
        name: "Новая версия",
        poster: { preview_url: MOVIE_ALT_POSTER },
        palette: MOVIE_ALT_PALETTE,
    });
    const stalePending = deferred();
    let attempts = 0;

    mockApi(`GET /api/v1/movies/${id}`, () => {
        attempts += 1;

        return attempts === 1
            ? stalePending.promise
            : json(200, { data: active });
    });
    mockApi(`GET /api/v1/movies/${id}/comments`, () => json(200, { data: [] }));
    mockPlayer(id);

    const originalScrollIntoView = window.HTMLElement.prototype.scrollIntoView;
    const scrolled = [];

    window.HTMLElement.prototype.scrollIntoView = function (options) {
        scrolled.push({ element: this, options });
    };

    try {
        setRoute(`#/movie/${id}/watch`);
        await flush(10);

        const staleArticle = mainContent().querySelector("article.detail");

        assert.ok(staleArticle);
        assert.equal(attempts, 1);

        setRoute("#/");
        await waitFor(() => mainContent().querySelector("#catalog-title"));
        assert.equal(mainContent().querySelector("article.detail"), null);

        setRoute(`#/movie/${id}/watch`);

        const activeArticle = await waitForThemedRoute(active);
        const activeHeading = activeArticle.querySelector(".player-section h2");

        assert.ok(activeHeading);
        await waitFor(() => document.activeElement === activeHeading);

        const activeTheme = customPropertyText(themeRoot());
        const scrollCount = scrolled.length;

        assertRouteHasTheme(active, "same-id revisit");
        assert.ok(scrollCount >= 1);

        stalePending.resolve(json(200, { data: stale }));
        await flush(20);

        assert.equal(mainContent().querySelector("article.detail"), activeArticle);
        assert.equal(
            activeArticle.querySelector(".detail-hero h1").textContent,
            active.name
        );
        assert.equal(customPropertyText(themeRoot()), activeTheme);
        assertRouteHasTheme(active, "same-id revisit after the stale success");
        assert.equal(document.activeElement, activeHeading);
        assert.equal(scrolled.length, scrollCount);
        assertNoThemeLeak(
            [...paletteColorList(stale.palette), stale.poster.preview_url],
            "stale same-id render"
        );
        assert.equal(staleArticle.isConnected, false);
    } finally {
        if (originalScrollIntoView) {
            window.HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
        } else {
            delete window.HTMLElement.prototype.scrollIntoView;
        }
    }
});

test("a late same-id failure cannot clear or recolor the newer movie theme", async () => {
    const id = 920181;
    const stale = themedMovie(id, {
        name: "Поздний сбой",
        poster: { preview_url: MOVIE_STALE_POSTER },
        palette: MOVIE_STALE_PALETTE,
    });
    const active = themedMovie(id, {
        name: "Активная версия",
        poster: { preview_url: MOVIE_ALT_POSTER },
        palette: MOVIE_ALT_PALETTE,
    });
    const stalePending = deferred();
    let attempts = 0;

    mockApi(`GET /api/v1/movies/${id}`, () => {
        attempts += 1;

        return attempts === 1
            ? stalePending.promise
            : json(200, { data: active });
    });
    mockApi(`GET /api/v1/movies/${id}/comments`, () => json(200, { data: [] }));
    mockPlayer(id);

    setRoute(`#/movie/${id}`);
    await flush(10);

    const staleArticle = mainContent().querySelector("article.detail");

    assert.ok(staleArticle);

    setRoute("#/");
    await waitFor(() => mainContent().querySelector("#catalog-title"));

    setRoute(`#/movie/${id}`);

    const activeArticle = await waitForThemedRoute(active);
    const activeTheme = customPropertyText(themeRoot());

    assertRouteHasTheme(active, "revisited movie");

    stalePending.resolve(
        json(500, { error: { message: "Поздний сбой." } })
    );
    await flush(20);

    assert.equal(mainContent().querySelector("article.detail"), activeArticle);
    assert.equal(
        activeArticle.querySelector(".detail-hero h1").textContent,
        active.name
    );
    assert.equal(mainContent().querySelector(".error-state"), null);
    assert.equal(customPropertyText(themeRoot()), activeTheme);
    assertRouteHasTheme(active, "revisited movie after the stale failure");
    assertNoThemeLeak(
        [...paletteColorList(stale.palette), stale.poster.preview_url],
        "stale same-id failure"
    );
    assert.equal(staleArticle.isConnected, false);
    assert.equal(
        staleArticle.querySelector(".error-state").textContent,
        "Поздний сбой."
    );
});

test("the themed detail article keeps semantic headings and clearly labeled controls", async () => {
    const movie = themedMovie(920190, {
        name: "Доступный фильм",
        description: "Короткое описание.",
    });

    mockMovieRoute(movie);
    setRoute(`#/movie/${movie.id}`);

    const article = await waitForThemedRoute(movie);

    assert.equal(article.querySelectorAll("h1").length, 1);
    assert.equal(article.querySelector("h1").textContent, movie.name);
    assert.equal(
        article.querySelector(".player-section h2").textContent,
        "Смотреть онлайн"
    );
    assert.ok(article.querySelector(".back-link"));

    const controls = [...article.querySelectorAll("button")];

    assert.ok(controls.length > 0);

    for (const control of controls) {
        const name =
            control.getAttribute("aria-label") ||
            control.textContent.trim();

        assert.ok(name.length > 0, "each control must keep an accessible name");
        assert.equal(
            /(?:display\s*:\s*none|visibility\s*:\s*hidden|pointer-events\s*:\s*none)/i.test(
                inlineStyleText(control)
            ),
            false,
            "the movie theme must not hide controls"
        );
    }

    assert.equal(
        /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(
            inlineStyleText(article)
        ),
        false,
        "the movie theme must not hide the article"
    );
});

test("styles.css themes the shared route root, fixed poster backdrop, lower sections and reduced motion", () => {
    const css = readProjectFile("styles.css");
    const rules = cssRuleBlocks(css);
    const rootRule = rules.find(
        ({ selector }) => selector === 'body[data-movie-theme="true"]'
    );
    const backdropRule = rules.find(
        ({ selector }) => selector === 'body[data-movie-theme="true"]::after'
    );

    assert.ok(rootRule, "the theme must be scoped to the shared body root");
    assert.match(rootRule.body, /background-color\s*:\s*var\(--movie-background\)/i);
    assert.match(rootRule.body, /color\s*:\s*var\(--movie-text\)/i);
    assert.match(rootRule.body, /transition\s*:[^;]*\d/i);

    assert.ok(
        rules.some(
            ({ selector, body }) =>
                /body\[data-movie-theme="true"\]\s+\.site-header/.test(selector) &&
                /var\(--movie-theme-header\)/.test(body)
        ),
        "the shared sticky header must receive the route palette"
    );
    assert.ok(
        rules.some(
            ({ selector }) =>
                /body\[data-movie-theme="true"\]\s+main/.test(selector)
        ),
        "lower movie sections must receive the route palette"
    );
    assert.ok(
        rules.some(
            ({ selector, body }) =>
                /body\[data-movie-theme="true"\]\s+main\s+#comments-section/.test(
                    selector
                ) && /var\(--movie-theme-surface-strong\)/.test(body)
        ),
        "comments must receive the route palette"
    );

    assert.ok(
        backdropRule,
        "the fixed poster backdrop must live on the shared body root"
    );
    assert.match(backdropRule.body, /position\s*:\s*fixed/i);
    assert.match(backdropRule.body, /var\(--movie-poster\)/i);
    assert.match(backdropRule.body, /gradient\s*\(/i);
    assert.match(backdropRule.body, /filter\s*:\s*blur/i);
    assert.match(backdropRule.body, /z-index\s*:\s*-1/i);
    assert.match(backdropRule.body, /pointer-events\s*:\s*none/i);

    const reducedMotionBlocks = cssAtRuleBlocks(
        css,
        "@media (prefers-reduced-motion: reduce)"
    );

    assert.ok(reducedMotionBlocks.length > 0);
    assert.ok(
        reducedMotionBlocks.some(
            (block) =>
                /body\[data-movie-theme="true"\]/.test(block) &&
                /(?:transition|animation)[^;]*:\s*(?:none|0s|\.01ms)/i.test(block)
        ),
        "reduced motion must disable route theme transitions"
    );
});
