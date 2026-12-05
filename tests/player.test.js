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

function resetSurfaces() {
    document.querySelectorAll("[inert]").forEach((element) => {
        element.inert = false;
    });
    document.getElementById("main-content").replaceChildren();
    document.getElementById("modal-root").replaceChildren();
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
