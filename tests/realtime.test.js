"use strict";

const { afterEach, test } = require("node:test");
const assert = require("node:assert/strict");
const { app, window, document, ORIGIN, calls, flush, json, mockApi, resetApi, waitFor } = require("./setup");

const CONVERSATIONS = "GET /api/v1/me/conversations";
const UPDATES = "GET /api/v1/me/messages/updates";
const TIMESTAMP = "2026-10-26T12:00:00.123456Z";
const streams = [];
let hidden = false;

Object.defineProperty(document, "hidden", { get: () => hidden });

class MockEventSource extends window.EventTarget {
    constructor(url) {
        super();
        this.url = new URL(url);
        this.closed = false;
        streams.push(this);
    }

    close() {
        this.closed = true;
    }

    send(type) {
        this.dispatchEvent(new window.MessageEvent(type, { data: "{}" }));
    }
}

function activate(id = 1) {
    app.setSession({ id, display_name: `Пользователь ${id}` });
    app.ext.messenger._session.identity = { uid: id, privateKey: {} };
    app.emit("session", { user: app.state.user });
}

function signOut() {
    app.state.user = null;
    app.emit("logout");
}

function setupApi() {
    resetApi();
    mockApi(CONVERSATIONS, () => json(200, { data: [] }));
    mockApi(UPDATES, () => json(200, { data: [] }));
    window.EventSource = MockEventSource;
}

function updatesCalls() {
    return calls.filter((call) => call.key === UPDATES);
}

function setHidden(value) {
    hidden = value;
    document.dispatchEvent(new window.Event("visibilitychange"));
}

afterEach(() => {
    signOut();
    hidden = false;
    streams.length = 0;
});

test("a healthy stream does not poll in response to user activity and coalesces message signals", async () => {
    setupApi();
    activate();
    const stream = await waitFor(() => streams[0]);
    assert.equal(stream.url.href, `${ORIGIN}/api/v1/me/events`);
    assert.equal(calls.filter((call) => call.key === CONVERSATIONS).length, 1);
    assert.equal(updatesCalls().length, 0);

    stream.send("ready");
    await waitFor(() => updatesCalls().length === 1);
    assert.equal(updatesCalls()[0].url.searchParams.has("after_id"), false);
    document.dispatchEvent(new window.Event("pointerdown"));
    document.dispatchEvent(new window.Event("keydown"));
    await flush(200);
    assert.equal(updatesCalls().length, 1);

    for (let index = 0; index < 5; index += 1) {
        stream.send("messages");
    }
    await waitFor(() => updatesCalls().length === 2);
    await flush(200);
    assert.equal(updatesCalls().length, 2);
    assert.equal(streams.length, 1);
});

test("reconciliation advances the timestamp and ID cursor across a full page with tied timestamps", async () => {
    setupApi();
    const updates = Array.from({ length: 201 }, (_, index) => ({
        id: index + 1,
        sender_id: 2,
        recipient_id: 1,
        deleted: true,
        updated_at: TIMESTAMP,
    }));
    mockApi(UPDATES, ({ url }) => {
        const afterId = Number(url.searchParams.get("after_id"));
        return json(200, { data: updates.slice(afterId, afterId + 200) });
    });

    activate();
    const stream = await waitFor(() => streams[0]);
    stream.send("ready");
    await waitFor(() => updatesCalls().length === 2);
    const cursor = updatesCalls()[1].url.searchParams;
    assert.equal(cursor.get("since"), TIMESTAMP);
    assert.equal(cursor.get("after_id"), "200");

    stream.send("messages");
    await waitFor(() => updatesCalls().length === 3);
    assert.equal(updatesCalls()[2].url.searchParams.get("after_id"), "201");
});

test("hiding a tab closes the stream and aborts reconciliation; returning opens a single fresh stream", async () => {
    setupApi();
    let finish;
    mockApi(UPDATES, () => new Promise((resolve) => { finish = resolve; }));

    activate();
    const stream = await waitFor(() => streams[0]);
    stream.send("ready");
    await waitFor(() => finish);

    setHidden(true);
    assert.equal(stream.closed, true);
    assert.equal(updatesCalls()[0].init.signal.aborted, true);
    finish(json(200, { data: [] }));
    stream.send("messages");
    await flush(200);
    assert.equal(updatesCalls().length, 1);

    mockApi(UPDATES, () => json(200, { data: [] }));
    setHidden(false);
    const next = await waitFor(() => streams[1]);
    document.dispatchEvent(new window.Event("visibilitychange"));
    next.send("ready");
    await waitFor(() => updatesCalls().length === 2);
    assert.equal(streams.length, 2);

    signOut();
    assert.equal(next.closed, true);
});

test("an aborted response from a previous account cannot sign out the current account", async () => {
    setupApi();
    let finish;
    mockApi(UPDATES, () => new Promise((resolve) => { finish = resolve; }));
    activate();
    const old = await waitFor(() => streams[0]);
    old.send("ready");
    await waitFor(() => finish);

    signOut();
    activate(2);
    const next = await waitFor(() => streams[1]);
    finish(json(401, { error: { code: "UNAUTHORIZED" } }));
    mockApi(UPDATES, () => json(200, { data: [] }));
    next.send("ready");
    await waitFor(() => updatesCalls().length === 2);
    assert.equal(app.state.user.id, 2);
    assert.equal(next.closed, false);
});

test("readiness cancels foreground fallback and immediately retries failed catch-up", async () => {
    setupApi();
    mockApi(UPDATES, () => json(503, { error: { code: "UNAVAILABLE" } }));
    const setTimeout = window.setTimeout.bind(window);
    const clearTimeout = window.clearTimeout.bind(window);
    const fallback = new Set();
    window.setTimeout = (fn, delay) => {
        const timer = setTimeout(fn, delay === 1000 ? 400 : delay);
        if (delay === 60000) {
            fallback.add(timer);
        }
        return timer;
    };
    window.clearTimeout = (timer) => {
        fallback.delete(timer);
        clearTimeout(timer);
    };

    try {
        activate();
        const first = await waitFor(() => streams[0]);
        first.send("error");
        assert.equal(first.closed, true);
        assert.equal(fallback.size, 1);
        await waitFor(() => fallback.size === 2);

        mockApi(UPDATES, () => json(200, { data: [] }));
        const second = await waitFor(() => streams[1]);
        second.send("ready");
        await waitFor(() => updatesCalls().length === 2);
        assert.equal(fallback.size, 0);
    } finally {
        signOut();
        window.setTimeout = setTimeout;
        window.clearTimeout = clearTimeout;
    }
});

test("a message signal without rows refreshes the unread count and closes a removed thread", async () => {
    setupApi();
    mockApi(CONVERSATIONS, () => json(200, { data: [{
        peer: { id: 2, display_name: "Собеседник" },
        unread: 1,
        last_message: { id: 9, sender_id: 2, recipient_id: 1, updated_at: TIMESTAMP, deleted: true },
    }] }));
    mockApi("GET /api/v1/me/conversations/2/messages", () => json(200, { data: [] }));
    activate();

    const stream = await waitFor(() => streams[0]);
    const badge = document.querySelector("[data-unread]");
    assert.equal(badge.hidden, false);
    stream.send("ready");
    await waitFor(() => updatesCalls().length === 1);

    const thread = app.ext.messenger.createThread(2);
    document.body.append(thread);
    mockApi(CONVERSATIONS, () => json(200, { data: [] }));
    stream.send("messages");
    await waitFor(() => !thread.isConnected, 3000);
    assert.equal(badge.hidden, true);
    assert.ok(document.body.textContent.includes("Диалог больше недоступен."));
    [...document.body.children].find((child) => child.textContent === "Диалог больше недоступен.")?.remove();
});

test("signing in from the guest messages page opens the requested conversation once keys are ready", async () => {
    setupApi();
    const crypto = globalThis.TreviewerCrypto;
    const pair = await crypto.generateIdentity();
    const password = "test-key-password";
    const bundle = {
        public_key: await crypto.exportPublicKey(pair.publicKey),
        ...await crypto.wrapPrivateKey(pair.privateKey, password, 1000),
    };
    mockApi("GET /api/v1/me/keys", () => json(200, { data: bundle }));
    mockApi("GET /api/v1/users/2", () => json(200, { data: { id: 2, display_name: "Собеседник" } }));
    mockApi("GET /api/v1/me/conversations/2/messages", () => json(200, { data: [] }));

    window.location.hash = "#/messages/2";
    await waitFor(() => document.querySelector(".messages-page .empty"));
    app.setSession({ id: 1, display_name: "Пользователь 1" });
    app.emit("login", { user: app.state.user, password });

    await waitFor(() => document.querySelector('.messages-page .thread[data-peer-id="2"]'));
    assert.equal(document.querySelector(".messages-page .empty"), null);
    assert.equal(streams.length, 1);
    window.location.hash = "#/";
});

test("a deletion signal replaces the bubble with its tombstone styling", async () => {
    setupApi();
    window.location.hash = "#/";
    const message = { id: 9, sender_id: 1, recipient_id: 2, created_at: TIMESTAMP, updated_at: TIMESTAMP };
    mockApi("GET /api/v1/me/conversations/2/messages", () => json(200, { data: [message] }));
    activate();

    const stream = await waitFor(() => streams[0]);
    stream.send("ready");
    await waitFor(() => updatesCalls().length === 1);
    const thread = app.ext.messenger.createThread(2);
    document.body.append(thread);
    await waitFor(() => thread.querySelector(".bubble.own"));

    mockApi(UPDATES, () => json(200, { data: [{ ...message, deleted: true, updated_at: "2026-10-26T12:01:00Z" }] }));
    stream.send("messages");
    const bubble = await waitFor(() => thread.querySelector(".bubble.deleted"));
    assert.equal(thread.querySelectorAll(".bubble").length, 1);
    assert.ok(bubble.textContent.includes("Сообщение удалено"));
    thread.remove();
});
