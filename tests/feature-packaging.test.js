"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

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


test("genre-collections.js, catalog-controls.js, catalog-page.js, catalog-search.js, catalog-cards.js, movie-detail.js, social-state.js, movie-page.js and modal-ui.js are packaged and loaded exactly once after dependencies and before app.js", () => {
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
        "social-state.js",
        "movie-page.js",
        "modal-ui.js",
    ];

    const scripts = htmlScriptEntries(readProjectFile("index.html")).filter(
        ({ src }) => src
    );
    const scriptSources = scripts.map(({ src }) => src);
    const genreIndex = scriptSources.indexOf("genre-collections.js");
    const catalogControlsIndex = scriptSources.indexOf("catalog-controls.js");
    const catalogPageIndex = scriptSources.indexOf("catalog-page.js");
    const catalogSearchIndex = scriptSources.indexOf("catalog-search.js");
    const catalogCardsIndex = scriptSources.indexOf("catalog-cards.js");
    const movieDetailIndex = scriptSources.indexOf("movie-detail.js");
    const socialStateIndex = scriptSources.indexOf("social-state.js");
    const moviePageIndex = scriptSources.indexOf("movie-page.js");
    const modalUiIndex = scriptSources.indexOf("modal-ui.js");
    const appIndex = scriptSources.indexOf("app.js");
    const catalogPageScript = scripts.find(
        ({ src }) => src === "catalog-page.js"
    );
    const catalogSearchScript = scripts.find(
        ({ src }) => src === "catalog-search.js"
    );
    const catalogCardsScript = scripts.find(
        ({ src }) => src === "catalog-cards.js"
    );
    const movieDetailScript = scripts.find(
        ({ src }) => src === "movie-detail.js"
    );
    const moviePageScript = scripts.find(
        ({ src }) => src === "movie-page.js"
    );
    const modalUiScript = scripts.find(
        ({ src }) => src === "modal-ui.js"
    );

    assert.ok(catalogPageScript, "index.html must load catalog-page.js");
    assert.match(
        catalogPageScript.attrs,
        /\bdefer\b/i,
        "catalog-page.js must use deferred execution in index.html"
    );
    assert.doesNotMatch(
        catalogPageScript.attrs,
        /\basync\b/i,
        "catalog-page.js must not use async loading in index.html"
    );
    assert.doesNotMatch(
        catalogPageScript.attrs,
        /\btype\s*=\s*["']module["']/i,
        "catalog-page.js must stay a classic deferred script in index.html"
    );
    assert.ok(catalogSearchScript, "index.html must load catalog-search.js");
    assert.match(
        catalogSearchScript.attrs,
        /\bdefer\b/i,
        "catalog-search.js must use deferred execution in index.html"
    );
    assert.doesNotMatch(
        catalogSearchScript.attrs,
        /\basync\b/i,
        "catalog-search.js must not use async loading in index.html"
    );
    assert.doesNotMatch(
        catalogSearchScript.attrs,
        /\btype\s*=\s*["']module["']/i,
        "catalog-search.js must stay a classic deferred script in index.html"
    );
    assert.ok(catalogCardsScript, "index.html must load catalog-cards.js");
    assert.match(
        catalogCardsScript.attrs,
        /\bdefer\b/i,
        "catalog-cards.js must use deferred execution in index.html"
    );
    assert.doesNotMatch(
        catalogCardsScript.attrs,
        /\basync\b/i,
        "catalog-cards.js must not use async loading in index.html"
    );
    assert.doesNotMatch(
        catalogCardsScript.attrs,
        /\btype\s*=\s*["']module["']/i,
        "catalog-cards.js must stay a classic deferred script in index.html"
    );
    assert.ok(movieDetailScript, "index.html must load movie-detail.js");
    assert.match(
        movieDetailScript.attrs,
        /\bdefer\b/i,
        "movie-detail.js must use deferred execution in index.html"
    );
    assert.doesNotMatch(
        movieDetailScript.attrs,
        /\basync\b/i,
        "movie-detail.js must not use async loading in index.html"
    );
    assert.doesNotMatch(
        movieDetailScript.attrs,
        /\btype\s*=\s*["']module["']/i,
        "movie-detail.js must stay a classic deferred script in index.html"
    );
    assert.ok(moviePageScript, "index.html must load movie-page.js");
    assert.match(
        moviePageScript.attrs,
        /\bdefer\b/i,
        "movie-page.js must use deferred execution in index.html"
    );
    assert.doesNotMatch(
        moviePageScript.attrs,
        /\basync\b/i,
        "movie-page.js must not use async loading in index.html"
    );
    assert.doesNotMatch(
        moviePageScript.attrs,
        /\btype\s*=\s*["']module["']/i,
        "movie-page.js must stay a classic deferred script in index.html"
    );
    assert.ok(modalUiScript, "index.html must load modal-ui.js");
    assert.match(
        modalUiScript.attrs,
        /\bdefer\b/i,
        "modal-ui.js must use deferred execution in index.html"
    );
    assert.doesNotMatch(
        modalUiScript.attrs,
        /\basync\b/i,
        "modal-ui.js must not use async loading in index.html"
    );
    assert.doesNotMatch(
        modalUiScript.attrs,
        /\btype\s*=\s*["']module["']/i,
        "modal-ui.js must stay a classic deferred script in index.html"
    );
    assert.deepEqual(
        scriptSources.slice(catalogControlsIndex, appIndex + 1),
        [
            "catalog-controls.js",
            "catalog-page.js",
            "catalog-search.js",
            "catalog-cards.js",
            "movie-detail.js",
            "social-state.js",
            "movie-page.js",
            "modal-ui.js",
            "app.js",
        ],
        "index.html must load catalog feature scripts, movie-detail.js, social-state.js, movie-page.js, modal-ui.js and app.js in order"
    );

    assert.equal(countToken(scriptSources, "genre-collections.js"), 1);
    assert.equal(countToken(scriptSources, "catalog-controls.js"), 1);
    assert.equal(countToken(scriptSources, "catalog-page.js"), 1);
    assert.equal(countToken(scriptSources, "catalog-search.js"), 1);
    assert.equal(countToken(scriptSources, "catalog-cards.js"), 1);
    assert.equal(countToken(scriptSources, "movie-detail.js"), 1);
    assert.equal(countToken(scriptSources, "social-state.js"), 1);
    assert.equal(countToken(scriptSources, "movie-page.js"), 1);
    assert.equal(countToken(scriptSources, "modal-ui.js"), 1);
    assert.equal(countToken(scriptSources, "app.js"), 1);
    assert.equal(
        catalogControlsIndex,
        genreIndex + 1,
        "catalog-controls.js must immediately follow genre-collections.js in index.html"
    );
    assert.equal(
        catalogPageIndex,
        catalogControlsIndex + 1,
        "catalog-page.js must immediately follow catalog-controls.js in index.html"
    );
    assert.equal(
        catalogSearchIndex,
        catalogPageIndex + 1,
        "catalog-search.js must immediately follow catalog-page.js in index.html"
    );
    assert.equal(
        catalogCardsIndex,
        catalogSearchIndex + 1,
        "catalog-cards.js must immediately follow catalog-search.js in index.html"
    );
    assert.equal(
        movieDetailIndex,
        catalogCardsIndex + 1,
        "movie-detail.js must immediately follow catalog-cards.js in index.html"
    );
    assert.equal(
        socialStateIndex,
        movieDetailIndex + 1,
        "social-state.js must immediately follow movie-detail.js in index.html"
    );
    assert.equal(
        moviePageIndex,
        socialStateIndex + 1,
        "movie-page.js must immediately follow social-state.js in index.html"
    );
    assert.equal(
        modalUiIndex,
        moviePageIndex + 1,
        "modal-ui.js must immediately follow movie-page.js in index.html"
    );
    assert.equal(
        appIndex,
        modalUiIndex + 1,
        "app.js must immediately follow modal-ui.js in index.html"
    );
    assert.ok(
        genreIndex > scriptSources.indexOf("account-shell.js"),
        "genre-collections.js must load after account-shell.js in index.html"
    );
    assert.ok(
        catalogControlsIndex > scriptSources.indexOf("genre-collections.js"),
        "catalog-controls.js must load after genre-collections.js in index.html"
    );
    assert.ok(
        catalogPageIndex > catalogControlsIndex,
        "catalog-page.js must load after catalog-controls.js in index.html"
    );
    assert.ok(
        catalogSearchIndex > catalogPageIndex,
        "catalog-search.js must load after catalog-page.js in index.html"
    );
    assert.ok(
        catalogCardsIndex > catalogSearchIndex,
        "catalog-cards.js must load after catalog-search.js in index.html"
    );
    assert.ok(
        movieDetailIndex > catalogCardsIndex,
        "movie-detail.js must load after catalog-cards.js in index.html"
    );
    assert.ok(
        appIndex > movieDetailIndex,
        "movie-detail.js must load before app.js in index.html"
    );
    assert.ok(
        appIndex > moviePageIndex,
        "movie-page.js must load before app.js in index.html"
    );
    assert.ok(
        appIndex > modalUiIndex,
        "modal-ui.js must load before app.js in index.html"
    );
    assert.ok(
        appIndex > genreIndex,
        "genre-collections.js must load before app.js in index.html"
    );
    assert.ok(
        appIndex > catalogControlsIndex,
        "catalog-controls.js must load before app.js in index.html"
    );
    assert.ok(
        appIndex > catalogPageIndex,
        "catalog-page.js must load before app.js in index.html"
    );
    assert.ok(
        appIndex > catalogSearchIndex,
        "catalog-search.js must load before app.js in index.html"
    );
    assert.ok(
        appIndex > catalogCardsIndex,
        "catalog-cards.js must load before app.js in index.html"
    );
    for (const script of scripts) {
        assert.match(
            script.attrs,
            /\bdefer\b/i,
            `${script.src} must stay deferred`
        );
    }
    for (const name of featureScripts) {
        assert.equal(
            countToken(scriptSources, name),
            1,
            `${name} must load exactly once in index.html`
        );
        assert.ok(
            scriptSources.indexOf(name) < appIndex,
            `${name} must load before app.js in index.html`
        );
    }
    for (let index = 1; index < featureScripts.length; index += 1) {
        assert.ok(
            scriptSources.indexOf(featureScripts[index - 1]) <
                scriptSources.indexOf(featureScripts[index]),
            `${featureScripts[index]} must load after ${featureScripts[index - 1]} in index.html`
        );
    }

    const loaded = testLoaderEntries(readProjectFile("tests/setup.js"));
    const loadedGenreIndex = loaded.indexOf("genre-collections.js");
    const loadedCatalogControlsIndex = loaded.indexOf("catalog-controls.js");
    const loadedCatalogPageIndex = loaded.indexOf("catalog-page.js");
    const loadedCatalogSearchIndex = loaded.indexOf("catalog-search.js");
    const loadedCatalogCardsIndex = loaded.indexOf("catalog-cards.js");
    const loadedMovieDetailIndex = loaded.indexOf("movie-detail.js");
    const loadedSocialStateIndex = loaded.indexOf("social-state.js");
    const loadedMoviePageIndex = loaded.indexOf("movie-page.js");
    const loadedModalUiIndex = loaded.indexOf("modal-ui.js");
    const loadedAppIndex = loaded.indexOf("app.js");

    assert.deepEqual(
        loaded,
        scriptSources,
        "tests/setup.js must load the same scripts in the same order as index.html"
    );
    assert.deepEqual(
        loaded.slice(loadedCatalogControlsIndex, loadedAppIndex + 1),
        [
            "catalog-controls.js",
            "catalog-page.js",
            "catalog-search.js",
            "catalog-cards.js",
            "movie-detail.js",
            "social-state.js",
            "movie-page.js",
            "modal-ui.js",
            "app.js",
        ],
        "the test harness must load catalog feature scripts, movie-detail.js, social-state.js, movie-page.js, modal-ui.js and app.js in order"
    );

    assert.equal(countToken(loaded, "genre-collections.js"), 1);
    assert.equal(countToken(loaded, "catalog-controls.js"), 1);
    assert.equal(countToken(loaded, "catalog-page.js"), 1);
    assert.equal(countToken(loaded, "catalog-search.js"), 1);
    assert.equal(countToken(loaded, "catalog-cards.js"), 1);
    assert.equal(countToken(loaded, "movie-detail.js"), 1);
    assert.equal(countToken(loaded, "social-state.js"), 1);
    assert.equal(countToken(loaded, "movie-page.js"), 1);
    assert.equal(countToken(loaded, "modal-ui.js"), 1);
    assert.equal(countToken(loaded, "app.js"), 1);
    assert.equal(
        loadedCatalogControlsIndex,
        loadedGenreIndex + 1,
        "catalog-controls.js must immediately follow genre-collections.js in the test harness"
    );
    assert.equal(
        loadedCatalogPageIndex,
        loadedCatalogControlsIndex + 1,
        "catalog-page.js must immediately follow catalog-controls.js in the test harness"
    );
    assert.equal(
        loadedCatalogSearchIndex,
        loadedCatalogPageIndex + 1,
        "catalog-search.js must immediately follow catalog-page.js in the test harness"
    );
    assert.equal(
        loadedCatalogCardsIndex,
        loadedCatalogSearchIndex + 1,
        "catalog-cards.js must immediately follow catalog-search.js in the test harness"
    );
    assert.equal(
        loadedMovieDetailIndex,
        loadedCatalogCardsIndex + 1,
        "movie-detail.js must immediately follow catalog-cards.js in the test harness"
    );
    assert.equal(
        loadedSocialStateIndex,
        loadedMovieDetailIndex + 1,
        "social-state.js must immediately follow movie-detail.js in the test harness"
    );
    assert.equal(
        loadedMoviePageIndex,
        loadedSocialStateIndex + 1,
        "movie-page.js must immediately follow social-state.js in the test harness"
    );
    assert.equal(
        loadedModalUiIndex,
        loadedMoviePageIndex + 1,
        "modal-ui.js must immediately follow movie-page.js in the test harness"
    );
    assert.equal(
        loadedAppIndex,
        loadedModalUiIndex + 1,
        "app.js must immediately follow modal-ui.js in the test harness"
    );
    assert.ok(
        loadedGenreIndex > loaded.indexOf("account-shell.js"),
        "genre-collections.js must load after account-shell.js in the test harness"
    );
    assert.ok(
        loadedCatalogControlsIndex > loaded.indexOf("genre-collections.js"),
        "catalog-controls.js must load after genre-collections.js in the test harness"
    );
    assert.ok(
        loadedCatalogPageIndex > loadedCatalogControlsIndex,
        "catalog-page.js must load after catalog-controls.js in the test harness"
    );
    assert.ok(
        loadedCatalogSearchIndex > loadedCatalogPageIndex,
        "catalog-search.js must load after catalog-page.js in the test harness"
    );
    assert.ok(
        loadedCatalogCardsIndex > loadedCatalogSearchIndex,
        "catalog-cards.js must load after catalog-search.js in the test harness"
    );
    assert.ok(
        loadedMovieDetailIndex > loadedCatalogCardsIndex,
        "movie-detail.js must load after catalog-cards.js in the test harness"
    );
    assert.ok(
        loadedAppIndex > loadedMovieDetailIndex,
        "movie-detail.js must load before app.js in the test harness"
    );
    assert.ok(
        loadedAppIndex > loadedMoviePageIndex,
        "movie-page.js must load before app.js in the test harness"
    );
    assert.ok(
        loadedAppIndex > loadedModalUiIndex,
        "modal-ui.js must load before app.js in the test harness"
    );
    assert.ok(
        loadedAppIndex > loadedGenreIndex,
        "genre-collections.js must load before app.js in the test harness"
    );
    assert.ok(
        loadedAppIndex > loadedCatalogControlsIndex,
        "catalog-controls.js must load before app.js in the test harness"
    );
    assert.ok(
        loadedAppIndex > loadedCatalogPageIndex,
        "catalog-page.js must load before app.js in the test harness"
    );
    assert.ok(
        loadedAppIndex > loadedCatalogSearchIndex,
        "catalog-search.js must load before app.js in the test harness"
    );
    assert.ok(
        loadedAppIndex > loadedCatalogCardsIndex,
        "catalog-cards.js must load before app.js in the test harness"
    );
    for (const name of featureScripts) {
        assert.equal(
            countToken(loaded, name),
            1,
            `${name} must load exactly once in the test harness`
        );
        assert.ok(
            loaded.indexOf(name) < loadedAppIndex,
            `${name} must load before app.js in the test harness`
        );
    }
    for (let index = 1; index < featureScripts.length; index += 1) {
        assert.ok(
            loaded.indexOf(featureScripts[index - 1]) <
                loaded.indexOf(featureScripts[index]),
            `${featureScripts[index]} must load after ${featureScripts[index - 1]} in the test harness`
        );
    }

    const scriptsPackage = JSON.parse(readProjectFile("package.json")).scripts;
    const lintTargets = nodeCheckTargets(scriptsPackage.lint);
    const coverageTargets = coverageIncludes(scriptsPackage.coverage);

    assert.equal(countToken(lintTargets, "genre-collections.js"), 1);
    assert.equal(countToken(coverageTargets, "genre-collections.js"), 1);
    assert.equal(countToken(lintTargets, "catalog-controls.js"), 1);
    assert.equal(countToken(coverageTargets, "catalog-controls.js"), 1);
    assert.equal(countToken(lintTargets, "catalog-page.js"), 1);
    assert.equal(countToken(coverageTargets, "catalog-page.js"), 1);
    assert.equal(countToken(lintTargets, "catalog-search.js"), 1);
    assert.equal(countToken(coverageTargets, "catalog-search.js"), 1);
    assert.equal(countToken(lintTargets, "catalog-cards.js"), 1);
    assert.equal(countToken(coverageTargets, "catalog-cards.js"), 1);
    assert.equal(countToken(lintTargets, "movie-detail.js"), 1);
    assert.equal(countToken(coverageTargets, "movie-detail.js"), 1);
    assert.equal(countToken(lintTargets, "movie-page.js"), 1);
    assert.equal(countToken(coverageTargets, "movie-page.js"), 1);
    assert.equal(countToken(lintTargets, "modal-ui.js"), 1);
    assert.equal(countToken(coverageTargets, "modal-ui.js"), 1);

    for (const name of featureScripts) {
        assert.equal(
            countToken(lintTargets, name),
            1,
            `${name} must appear exactly once in lint`
        );
        assert.equal(
            countToken(coverageTargets, name),
            1,
            `${name} must appear exactly once in coverage`
        );
    }

    const dockerSources = dockerStaticSources(readProjectFile("Dockerfile"));
    const releaseArchives = releaseStaticArchives(
        readProjectFile(".github/workflows/release.yml")
    );

    assert.equal(countToken(dockerSources, "genre-collections.js"), 1);
    assert.equal(countToken(dockerSources, "catalog-controls.js"), 1);
    assert.equal(countToken(dockerSources, "catalog-page.js"), 1);
    assert.equal(countToken(dockerSources, "catalog-search.js"), 1);
    assert.equal(countToken(dockerSources, "catalog-cards.js"), 1);
    assert.equal(countToken(dockerSources, "movie-detail.js"), 1);
    assert.equal(
        countToken(dockerSources, "movie-page.js"),
        1,
        "movie-page.js must appear exactly once in the Docker static COPY list"
    );
    assert.equal(
        countToken(dockerSources, "modal-ui.js"),
        1,
        "modal-ui.js must appear exactly once in the Docker static COPY list"
    );
    assert.equal(
        countToken(dockerSources, "app.js"),
        1,
        "app.js must appear exactly once in the Docker static COPY list"
    );
    assert.equal(
        releaseArchives.length,
        1,
        "expected one static release archive command"
    );
    assert.equal(
        countToken(releaseArchives[0].sources, "genre-collections.js"),
        1
    );
    assert.equal(
        countToken(releaseArchives[0].sources, "catalog-controls.js"),
        1
    );
    assert.equal(
        countToken(releaseArchives[0].sources, "catalog-page.js"),
        1
    );
    assert.equal(
        countToken(releaseArchives[0].sources, "catalog-search.js"),
        1
    );
    assert.equal(
        countToken(releaseArchives[0].sources, "catalog-cards.js"),
        1
    );
    assert.equal(
        countToken(releaseArchives[0].sources, "movie-detail.js"),
        1
    );
    assert.equal(
        countToken(releaseArchives[0].sources, "movie-page.js"),
        1,
        "movie-page.js must appear exactly once in the release static archive"
    );
    assert.equal(
        countToken(releaseArchives[0].sources, "modal-ui.js"),
        1,
        "modal-ui.js must appear exactly once in the release static archive"
    );
    assert.equal(
        countToken(releaseArchives[0].sources, "app.js"),
        1,
        "app.js must appear exactly once in the release static archive"
    );
    assert.equal(
        dockerSources.indexOf("catalog-search.js"),
        dockerSources.indexOf("catalog-page.js") + 1,
        "catalog-search.js must immediately follow catalog-page.js in the Docker static COPY list"
    );
    assert.equal(
        dockerSources.indexOf("catalog-cards.js"),
        dockerSources.indexOf("catalog-search.js") + 1,
        "catalog-cards.js must immediately follow catalog-search.js in the Docker static COPY list"
    );
    assert.equal(
        dockerSources.indexOf("movie-detail.js"),
        dockerSources.indexOf("catalog-cards.js") + 1,
        "movie-detail.js must immediately follow catalog-cards.js in the Docker static COPY list"
    );
    assert.equal(
        releaseArchives[0].sources.indexOf("catalog-search.js"),
        releaseArchives[0].sources.indexOf("catalog-page.js") + 1,
        "catalog-search.js must immediately follow catalog-page.js in the release static archive"
    );
    assert.equal(
        releaseArchives[0].sources.indexOf("catalog-cards.js"),
        releaseArchives[0].sources.indexOf("catalog-search.js") + 1,
        "catalog-cards.js must immediately follow catalog-search.js in the release static archive"
    );
    assert.equal(
        releaseArchives[0].sources.indexOf("movie-detail.js"),
        releaseArchives[0].sources.indexOf("catalog-cards.js") + 1,
        "movie-detail.js must immediately follow catalog-cards.js in the release static archive"
    );

    for (const name of featureScripts) {
        assert.equal(
            countToken(dockerSources, name),
            1,
            `${name} must appear exactly once in the Docker static COPY list`
        );
        assert.equal(
            countToken(releaseArchives[0].sources, name),
            1,
            `${name} must appear exactly once in the release static archive`
        );
    }
});

