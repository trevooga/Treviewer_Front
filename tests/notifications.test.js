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

test("saving an existing tag sends only tag fields", async () => {
    const { mockApi, json, resetApi, waitFor } = require("./setup");
    resetApi();
    app.state.user = { id: 1, display_name: "Тест", avatar_url: "" };

    let body = null;
    mockApi("GET /api/v1/users/1/tags", () => json(200, { data: [{ art_id: 7, text: "Было", color: "#e0821a", bold: true, glow: false, pixel: false, underline: false }] }));
    mockApi("PUT /api/v1/me/tags/7", ({ init }) => { body = JSON.parse(init.body); return new Response(null, { status: 204 }); });

    const section = app.ext.profile.createTagSection({ id: 7 });
    document.body.append(section);
    const save = await waitFor(() => [...section.querySelectorAll("button")].find((b) => b.textContent === "Сохранить тег"));
    save.click();
    await waitFor(() => body);

    assert.deepEqual(Object.keys(body).sort(), ["bold", "color", "glow", "pixel", "text", "underline"]);
    assert.equal(body.text, "Было");
    section.remove();
});
