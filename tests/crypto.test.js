"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const E2E = require("../crypto.js");

async function identity(password) {
    const pair = await E2E.generateIdentity();
    const publicKey = await E2E.exportPublicKey(pair.publicKey);
    const wrapped = await E2E.wrapPrivateKey(pair.privateKey, password, 100000);
    return { publicKey, wrapped, privateKey: await E2E.unwrapPrivateKey(wrapped, password) };
}

async function dialog(me, peer, myId, peerId) {
    return E2E.conversationKey(me.privateKey, await E2E.importPublicKey(peer.publicKey), myId, peerId);
}

test("both sides derive the same dialog key and can read each other", async () => {
    const alice = await identity("alice-password");
    const bob = await identity("bob-password");

    const sealed = await E2E.encryptMessage(await dialog(alice, bob, 1, 2), { text: "привет" }, 1, 2);
    const message = { ...sealed, sender_id: 1, recipient_id: 2 };

    const plain = await E2E.decryptMessage(await dialog(bob, alice, 2, 1), message);
    assert.equal(plain.text, "привет");
    assert.ok(!sealed.ciphertext.includes("привет"));
});

test("a third party cannot decrypt the dialog", async () => {
    const alice = await identity("a");
    const bob = await identity("b");
    const eve = await identity("e");

    const sealed = await E2E.encryptMessage(await dialog(alice, bob, 1, 2), { text: "секрет" }, 1, 2);
    const message = { ...sealed, sender_id: 1, recipient_id: 2 };

    await assert.rejects(E2E.decryptMessage(await dialog(eve, alice, 3, 1), message));
    await assert.rejects(E2E.decryptMessage(await dialog(eve, bob, 3, 2), message));
});

test("swapping sender and recipient breaks authentication", async () => {
    const alice = await identity("a");
    const bob = await identity("b");
    const key = await dialog(alice, bob, 1, 2);

    const sealed = await E2E.encryptMessage(key, { text: "от Алисы" }, 1, 2);
    await assert.rejects(E2E.decryptMessage(key, { ...sealed, sender_id: 2, recipient_id: 1 }));
});

test("tampered ciphertext is rejected", async () => {
    const alice = await identity("a");
    const bob = await identity("b");
    const key = await dialog(alice, bob, 1, 2);

    const sealed = await E2E.encryptMessage(key, { text: "целостность" }, 1, 2);
    const bytes = E2E.fromBase64(sealed.ciphertext);
    bytes[0] ^= 1;

    await assert.rejects(E2E.decryptMessage(key, { ...sealed, ciphertext: E2E.toBase64(bytes), sender_id: 1, recipient_id: 2 }));
});

test("wrapped private key opens only with the right password", async () => {
    const { wrapped } = await identity("correct horse");

    await assert.rejects(E2E.unwrapPrivateKey(wrapped, "wrong horse"));
    await assert.doesNotReject(E2E.unwrapPrivateKey(wrapped, "correct horse"));
});

test("re-wrapping with a new password keeps the same key", async () => {
    const alice = await identity("old-password");
    const bob = await identity("b");

    const extractable = await E2E.unwrapPrivateKey(alice.wrapped, "old-password", true);
    const rewrapped = await E2E.wrapPrivateKey(extractable, "new-password", 100000);
    const reopened = { ...alice, privateKey: await E2E.unwrapPrivateKey(rewrapped, "new-password") };

    const sealed = await E2E.encryptMessage(await dialog(bob, alice, 2, 1), { text: "после смены пароля" }, 2, 1);
    const plain = await E2E.decryptMessage(await dialog(reopened, bob, 1, 2), { ...sealed, sender_id: 2, recipient_id: 1 });
    assert.equal(plain.text, "после смены пароля");
});

test("payload is normalized: text length is capped, movie keeps only known fields", () => {
    const payload = E2E.normalizePayload({
        text: "x".repeat(E2E.MAX_TEXT_LENGTH + 50),
        movie: { id: "258687", name: "Интерстеллар", poster: "https://tracker.example/pixel.gif", evil: "<script>" },
    });

    assert.equal(payload.text.length, E2E.MAX_TEXT_LENGTH);
    assert.deepEqual(Object.keys(payload.movie).sort(), ["id", "kp", "mark", "name", "poster", "year"]);
    assert.equal(payload.movie.id, 258687);
    assert.equal(E2E.normalizePayload({ text: "a", movie: { id: 0 } }).movie, undefined);
});

test("local vault seals and opens notifications", async () => {
    const key = await E2E.generateVaultKey();
    const sealed = await E2E.sealJSON(key, [{ id: 1, text: "уведомление" }]);

    assert.ok(!sealed.data.includes("уведомление"));
    assert.deepEqual(await E2E.openJSON(key, sealed), [{ id: 1, text: "уведомление" }]);
    await assert.rejects(E2E.openJSON(await E2E.generateVaultKey(), sealed));
});
