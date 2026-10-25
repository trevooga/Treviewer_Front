"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { app, document } = require("./setup");

test("no more than three notification cards are shown; the fourth pushes out the first", () => {
    const messenger = app.ext.messenger;
    const items = [1, 2, 3, 4, 5].map((id) => ({ id, peer: 9, name: `Отправитель ${id}`, avatar_url: "", text: `сообщение ${id}`, at: new Date().toISOString() }));

    items.forEach((item) => messenger._pushStack(item));

    const cards = [...document.querySelectorAll("#notify-stack .notify-card")].map((c) => c.textContent);
    assert.equal(cards.length, 3);
    assert.ok(cards[0].includes("сообщение 3"));
    assert.ok(cards[2].includes("сообщение 5"));
    assert.ok(!cards.join(" ").includes("сообщение 1"));

    messenger._stack.length = 0;
});

test("profile tag renders styles as classes and color via CSS variable", () => {
    const tag = app.ext.profile.renderTag({ text: "Самая лютая шляпа", color: "#e5484d", bold: true, glow: true, pixel: false, underline: true });

    assert.equal(tag.textContent, "Самая лютая шляпа");
    assert.ok(tag.classList.contains("tag-bold"));
    assert.ok(tag.classList.contains("tag-glow"));
    assert.ok(tag.classList.contains("tag-underline"));
    assert.ok(!tag.classList.contains("tag-pixel"));
    assert.equal(tag.style.getPropertyValue("--tag-color"), "#e5484d");

    const evil = app.ext.profile.renderTag({ text: "<img src=x onerror=alert(1)>", color: "red;background:url(x)" });
    assert.equal(evil.querySelector("img"), null);
    assert.equal(evil.style.getPropertyValue("--tag-color"), "");
});

test("review overall is the average of seven criteria", () => {
    const overall = app.ext.profile.overallOf({ atmosphere: 10, sound: 10, acting: 9, graphics: 9, sets: 8, plot: 9, complexity: 8 });
    assert.equal(overall, 9);
});
