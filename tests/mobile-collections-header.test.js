"use strict";

const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");

const HTML = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

test("header keeps one mobile collections link without restoring the light-theme switch", () => {
    const header = /<header\b[^>]*>[\s\S]*?<\/header>/i.exec(HTML)?.[0];

    assert.ok(header, "the site header must exist");

    const controls = header.match(
        /<a\b[^>]*\bid="mobile-nav-collections"[^>]*>/gi
    ) || [];

    assert.equal(
        controls.length,
        1,
        "exactly one #mobile-nav-collections control must exist in the header"
    );
    assert.match(controls[0], /href="#\/collections"/);
    assert.doesNotMatch(HTML, /\bid="theme-toggle"/);
});
