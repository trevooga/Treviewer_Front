/*
 * Сквозное шифрование личных сообщений treviewer.
 *
 * Схема:
 *  - у каждого пользователя пара ключей ECDH P-256;
 *  - закрытый ключ шифруется ключом из пароля (PBKDF2-SHA256 → AES-GCM)
 *    и только в таком виде хранится на сервере;
 *  - ключ диалога = HKDF(ECDH(мой закрытый, его публичный)), одинаковый у обоих;
 *  - каждое сообщение — AES-GCM со случайным IV; в AAD записаны отправитель
 *    и получатель, поэтому сервер не может выдать сообщение за чужое.
 *
 * Файл не трогает DOM и сеть: его можно проверить в Node.
 */
(() => {
"use strict";

const subtle = globalThis.crypto.subtle;

const KDF_ITERATIONS = 600000;
const PAYLOAD_VERSION = 1;
const MAX_TEXT_LENGTH = 2000;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = "";

    for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }

    return btoa(binary);
}

function fromBase64(value) {
    const binary = atob(String(value));
    const bytes = new Uint8Array(binary.length);

    for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
    }

    return bytes;
}

function randomBytes(length) {
    return globalThis.crypto.getRandomValues(new Uint8Array(length));
}

const ECDH = { name: "ECDH", namedCurve: "P-256" };

async function generateIdentity() {
    return subtle.generateKey(ECDH, true, ["deriveBits"]);
}

async function exportPublicKey(publicKey) {
    return toBase64(await subtle.exportKey("raw", publicKey));
}

async function importPublicKey(base64) {
    return subtle.importKey("raw", fromBase64(base64), ECDH, false, []);
}

async function derivePasswordKey(password, salt, iterations) {
    const material = await subtle.importKey(
        "raw",
        encoder.encode(String(password)),
        "PBKDF2",
        false,
        ["deriveKey"]
    );

    return subtle.deriveKey(
        { name: "PBKDF2", hash: "SHA-256", salt, iterations },
        material,
        { name: "AES-GCM", length: 256 },
        false,
        ["wrapKey", "unwrapKey"]
    );
}

// Шифрует закрытый ключ паролем. Результат безопасно хранить на сервере.
async function wrapPrivateKey(privateKey, password, iterations = KDF_ITERATIONS) {
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const wrappingKey = await derivePasswordKey(password, salt, iterations);
    const wrapped = await subtle.wrapKey("pkcs8", privateKey, wrappingKey, { name: "AES-GCM", iv });

    return {
        wrapped_key: toBase64(wrapped),
        salt: toBase64(salt),
        iv: toBase64(iv),
        iterations,
    };
}

// Расшифровывает закрытый ключ паролем. Неверный пароль — исключение.
async function unwrapPrivateKey(bundle, password, extractable = false) {
    const wrappingKey = await derivePasswordKey(
        password,
        fromBase64(bundle.salt),
        Number(bundle.iterations)
    );

    return subtle.unwrapKey(
        "pkcs8",
        fromBase64(bundle.wrapped_key),
        wrappingKey,
        { name: "AES-GCM", iv: fromBase64(bundle.iv) },
        ECDH,
        extractable,
        ["deriveBits"]
    );
}

// Ключ диалога. Порядок id не важен: у обоих собеседников он совпадает.
async function conversationKey(privateKey, peerPublicKey, myId, peerId) {
    const shared = await subtle.deriveBits({ name: "ECDH", public: peerPublicKey }, privateKey, 256);
    const hkdfKey = await subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
    const [low, high] = [Number(myId), Number(peerId)].sort((a, b) => a - b);

    return subtle.deriveKey(
        {
            name: "HKDF",
            hash: "SHA-256",
            salt: encoder.encode("treviewer-dm-v1"),
            info: encoder.encode(`dialog:${low}:${high}`),
        },
        hkdfKey,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"]
    );
}

function messageAad(senderId, recipientId) {
    return encoder.encode(`treviewer-dm:${Number(senderId)}->${Number(recipientId)}`);
}

function normalizePayload(payload) {
    const text = String(payload?.text ?? "").slice(0, MAX_TEXT_LENGTH);
    const out = { v: PAYLOAD_VERSION, text };

    if (payload?.movie && Number(payload.movie.id) > 0) {
        const m = payload.movie;

        out.movie = {
            id: Number(m.id),
            name: String(m.name || "").slice(0, 200),
            year: Number(m.year) || 0,
            poster: String(m.poster || "").slice(0, 500),
            kp: Number(m.kp) || 0,
            mark: Number(m.mark) || 0,
        };
    }

    return out;
}

async function encryptMessage(key, payload, senderId, recipientId) {
    const iv = randomBytes(12);
    const plain = encoder.encode(JSON.stringify(normalizePayload(payload)));
    const cipher = await subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: messageAad(senderId, recipientId) },
        key,
        plain
    );

    return { ciphertext: toBase64(cipher), iv: toBase64(iv) };
}

async function decryptMessage(key, message) {
    const plain = await subtle.decrypt(
        {
            name: "AES-GCM",
            iv: fromBase64(message.iv),
            additionalData: messageAad(message.sender_id, message.recipient_id),
        },
        key,
        fromBase64(message.ciphertext)
    );

    return normalizePayload(JSON.parse(decoder.decode(plain)));
}

// Локальный ключ хранилища: шифрует уведомления в браузере. Неизвлекаемый.
async function generateVaultKey() {
    return subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

async function sealJSON(key, value) {
    const iv = randomBytes(12);
    const cipher = await subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(JSON.stringify(value)));

    return { iv: toBase64(iv), data: toBase64(cipher) };
}

async function openJSON(key, sealed) {
    const plain = await subtle.decrypt({ name: "AES-GCM", iv: fromBase64(sealed.iv) }, key, fromBase64(sealed.data));

    return JSON.parse(decoder.decode(plain));
}

const api = Object.freeze({
    KDF_ITERATIONS,
    MAX_TEXT_LENGTH,
    toBase64,
    fromBase64,
    generateIdentity,
    exportPublicKey,
    importPublicKey,
    wrapPrivateKey,
    unwrapPrivateKey,
    conversationKey,
    encryptMessage,
    decryptMessage,
    normalizePayload,
    generateVaultKey,
    sealJSON,
    openJSON,
});

if (typeof module === "object" && module.exports) {
    module.exports = api;
} else {
    globalThis.TreviewerCrypto = api;
}
})();
