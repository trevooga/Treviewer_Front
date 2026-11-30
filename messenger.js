/*
 * Личные сообщения со сквозным шифрованием, уведомления и «Поделиться».
 *
 * Сервер хранит только шифротекст. Ключи и уведомления живут в IndexedDB
 * этого браузера: закрытый ключ — как неизвлекаемый CryptoKey, уведомления —
 * зашифрованными локальным ключом.
 */
(() => {
"use strict";

const REFRESH_DEBOUNCE_MS = 1500;
const MESSAGE_COALESCE_MS = 150;
const UPDATES_PAGE_SIZE = 200;
const SSE_RETRY_MIN_MS = 1000;
const SSE_RETRY_MAX_MS = 60000;
const SSE_READY_TIMEOUT_MS = 15000;
const SSE_STABLE_MS = 15000;
const FALLBACK_MS = 60000;
const MAX_STACK = 3;
const STACK_TTL_MS = 10000;
const MAX_SHARE_RECIPIENTS = 5;
const MAX_NOTIFICATIONS = 200;

// ---------- IndexedDB: маленькое хранилище ключ-значение ----------

const idb = (() => {
    let dbPromise = null;

    function open() {
        if (!globalThis.indexedDB) {
            return Promise.reject(new Error("IndexedDB недоступен"));
        }
        dbPromise ||= new Promise((resolve, reject) => {
            const request = indexedDB.open("treviewer", 1);
            request.onupgradeneeded = () => request.result.createObjectStore("kv");
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        return dbPromise;
    }

    async function run(mode, fn) {
        const db = await open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction("kv", mode);
            const request = fn(tx.objectStore("kv"));
            tx.oncomplete = () => resolve(request?.result);
            tx.onerror = () => reject(tx.error);
        });
    }

    return {
        get: (key) => run("readonly", (store) => store.get(key)).catch(() => undefined),
        set: (key, value) => run("readwrite", (store) => store.put(value, key)).catch(() => undefined),
        del: (key) => run("readwrite", (store) => store.delete(key)).catch(() => undefined),
    };
})();

function feature(core) {
    const { node, button, api, showToast, readApiError, cleanText, state } = core;
    const E2E = globalThis.TreviewerCrypto;

    const session = {
        identity: null, // { uid, privateKey, publicKey }
        notifications: [],
        vault: null,
    };

    const peerKeys = new Map();
    const conversationKeys = new Map();
    const users = new Map();
    const threadListeners = new Set();
    const movieCache = new Map();

    // ---------- Ключи ----------

    async function onLogin({ user, password }) {
        try {
            await unlockWithPassword(user.id, password);
            if (state.user === user) {
                rerenderIfMessagesOpen();
            }
        } catch (error) {
            showToast(readApiError(error, "Не удалось открыть ключ сообщений."), "error");
        }
    }

    async function unlockWithPassword(uid, password) {
        const user = state.user;
        let bundle = null;
        try {
            bundle = await api("/api/v1/me/keys");
        } catch (error) {
            if (error?.status !== 404) {
                throw error;
            }
        }

        if (!bundle) {
            await createIdentity(user, uid, password);
            return;
        }

        let privateKey;
        try {
            privateKey = await E2E.unwrapPrivateKey(bundle, password, false);
        } catch {
            throw new core.ApiError("Ключ сообщений не подошёл к паролю. Войдите заново.");
        }
        await saveIdentity(user, uid, privateKey, bundle.public_key);
    }

    async function createIdentity(user, uid, password) {
        const pair = await E2E.generateIdentity();
        const publicKey = await E2E.exportPublicKey(pair.publicKey);
        const wrapped = await E2E.wrapPrivateKey(pair.privateKey, password);

        if (state.user !== user) {
            return;
        }
        await api("/api/v1/me/keys", { method: "PUT", body: { public_key: publicKey, ...wrapped } });

        // В браузере храним копию, которую нельзя извлечь из CryptoKey.
        const privateKey = await E2E.unwrapPrivateKey(wrapped, password, false);
        await saveIdentity(user, uid, privateKey, publicKey);
    }

    async function saveIdentity(user, uid, privateKey, publicKey) {
        if (state.user !== user) {
            return;
        }
        session.identity = { uid, privateKey, publicKey };
        await idb.set(`identity:${uid}`, { privateKey, publicKey });
        if (state.user === user) {
            await startMessaging();
        }
    }

    async function onSession({ user }) {
        const stored = await idb.get(`identity:${user.id}`);
        if (state.user !== user) {
            return;
        }
        if (stored?.privateKey) {
            session.identity = { uid: user.id, ...stored };
        }
        await startMessaging();
        if (state.user === user) {
            rerenderIfMessagesOpen();
        }
    }

    // При открытии ключа текущая страница сообщений может показывать форму гостя или пароль.
    function rerenderIfMessagesOpen() {
        const route = core.currentRoute();
        const view = document.querySelector(".messages-page .messenger");
        const showsGuest = view?.querySelector(":scope > .empty");
        const showsUnlock = view?.querySelector(":scope > .unlock-form");
        if (route.kind === "messages" && (showsGuest || (showsUnlock && isUnlocked()))) {
            renderMessages(route.id || 0);
        }
    }

    async function onPasswordChanged({ oldPassword, newPassword }) {
        try {
            const bundle = await api("/api/v1/me/keys");
            const extractable = await E2E.unwrapPrivateKey(bundle, oldPassword, true);
            const wrapped = await E2E.wrapPrivateKey(extractable, newPassword);
            await api("/api/v1/me/keys", { method: "PUT", body: { public_key: bundle.public_key, ...wrapped } });
        } catch (error) {
            showToast(readApiError(error, "Не удалось перешифровать ключ сообщений новым паролем."), "error");
        }
    }

    async function onLogout() {
        const uid = session.identity?.uid;
        stopListening();
        session.identity = null;
        session.notifications = [];
        session.vault = null;
        peerKeys.clear();
        conversationKeys.clear();
        users.clear();
        threadListeners.clear();
        paintBadges(0);
        paintNotifyBadge();
        stack.length = 0;
        renderStack(stack);
        closePanel();
        core.$("#notify-button")?.setAttribute("hidden", "");
        if (core.$(".compose-modal")) {
            core.closeModal();
        }
        if (core.currentRoute().kind === "messages") {
            renderMessages(0);
        }
        if (uid) {
            await idb.del(`identity:${uid}`);
        }
    }

    function isUnlocked() {
        return Boolean(session.identity?.privateKey) && session.identity.uid === state.user?.id;
    }

    async function peerPublicKey(peerId, identity, signal) {
        if (!peerKeys.has(peerId)) {
            const res = await api(`/api/v1/users/${peerId}/public-key`, { signal });
            const key = await E2E.importPublicKey(res.public_key);
            if (session.identity === identity) {
                peerKeys.set(peerId, key);
            }
            return key;
        }
        return peerKeys.get(peerId);
    }

    async function dialogKey(peerId, identity = session.identity, signal) {
        if (!conversationKeys.has(peerId)) {
            const key = await E2E.conversationKey(
                identity.privateKey,
                await peerPublicKey(peerId, identity, signal),
                identity.uid,
                peerId
            );
            if (session.identity === identity) {
                conversationKeys.set(peerId, key);
            }
            return key;
        }
        return conversationKeys.get(peerId);
    }

    function peerOf(message, identity) {
        return message.sender_id === identity?.uid ? message.recipient_id : message.sender_id;
    }

    async function decrypt(message, identity = session.identity, signal) {
        if (message.deleted) {
            return { deleted: true };
        }
        try {
            return await E2E.decryptMessage(await dialogKey(peerOf(message, identity), identity, signal), message);
        } catch {
            return { broken: true };
        }
    }

    async function sendPayload(peerId, payload) {
        const key = await dialogKey(peerId);
        const sealed = await E2E.encryptMessage(key, payload, session.identity.uid, peerId);
        return api(`/api/v1/me/conversations/${peerId}/messages`, { method: "POST", body: sealed });
    }

    function friendlyError(error) {
        if (error?.code === "SPAM_LIMIT") {
            const seconds = /(\d+)/.exec(error.message)?.[1];
            return `Слишком часто. Подождите${seconds ? ` ${seconds} с` : " немного"}.`;
        }
        if (error?.code === "MESSAGES_FORBIDDEN") {
            return "Этот пользователь не принимает от вас сообщения.";
        }
        if (error?.code === "RECIPIENT_NO_KEYS") {
            return "Пользователь ещё не включил сообщения: ему нужно один раз войти на сайт.";
        }
        return readApiError(error);
    }

    // ---------- Пользователи и фильмы ----------

    function rememberUser(user) {
        if (user?.id) {
            users.set(Number(user.id), user);
        }
    }

    async function userBrief(id, identity = session.identity, signal) {
        if (!users.has(id)) {
            let user;
            try {
                user = await api(`/api/v1/users/${id}`, { signal });
            } catch {
                user = { id, display_name: `Пользователь #${id}`, avatar_url: "" };
            }
            if (session.identity === identity && !signal?.aborted) {
                rememberUser(user);
            }
            return user;
        }
        return users.get(id);
    }

    // Небольшой кэш фильмов из вложений: самые старые записи вытесняются.
    const MOVIE_CACHE_LIMIT = 100;

    async function movieInfo(id) {
        if (!movieCache.has(id)) {
            if (movieCache.size >= MOVIE_CACHE_LIMIT) {
                movieCache.delete(movieCache.keys().next().value);
            }
            movieCache.set(id, core.fetchMovies([id]).then((list) => list[0] || null));
        }
        return movieCache.get(id);
    }

    function avatar(user, size = "sm") {
        return core.ext?.profile?.avatarElement?.(user, size)
            || node("span", { className: `avatar avatar-${size}`, text: cleanText(user?.display_name || "?", 2).slice(0, 1) });
    }

    function previewText(payload) {
        if (payload.deleted) {
            return "Сообщение удалено";
        }
        if (payload.broken) {
            return "Не удалось расшифровать";
        }
        if (payload.movie) {
            return `Фильм: ${payload.movie.name || "без названия"}${payload.text ? ` — ${payload.text}` : ""}`;
        }
        return payload.text;
    }

    function timeLabel(iso) {
        const date = new Date(iso);
        const sameDay = date.toDateString() === new Date().toDateString();
        return date.toLocaleString("ru-RU", sameDay
            ? { hour: "2-digit", minute: "2-digit" }
            : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    }

    // ---------- Обновления сообщений ----------

    let realtime = null;
    let conversationsRequest = null;

    async function startMessaging() {
        core.$("#notify-button")?.removeAttribute("hidden");
        const identity = session.identity;
        if (!isUnlocked() || realtime?.identity === identity) {
            return;
        }

        stopListening();
        const channel = { identity, controller: new AbortController(), cursor: null, connection: null, receivedReady: false, peers: new Set() };
        realtime = channel;

        const [saved, legacy] = await Promise.all([
            idb.get(`event-cursor:${identity.uid}`),
            idb.get(`cursor:${identity.uid}`),
            loadNotifications(identity),
        ]);
        if (!isCurrentChannel(channel)) {
            return;
        }

        const conversations = getConversations(identity).catch(() => []);
        if (saved) {
            channel.cursor = saved;
        } else if (legacy) {
            channel.cursor = { since: legacy, afterId: null };
        } else {
            const cursor = initialCursor(await conversations);
            if (!isCurrentChannel(channel)) {
                return;
            }
            channel.cursor = cursor;
            await idb.set(`event-cursor:${identity.uid}`, cursor);
        }
        resumeListening();
    }

    // Сохраняем точность PostgreSQL: Date округляет время до миллисекунд.
    function timeOrder(timestamp) {
        const fraction = timestamp.match(/\.(\d+)/)?.[1] || "";
        return new Date(timestamp).toISOString().slice(0, 19) + fraction.padEnd(9, "0");
    }

    // При первом запуске не показываем уведомления о переписке из текущего списка диалогов.
    function initialCursor(conversations = []) {
        let cursor = { since: new Date(0).toISOString(), afterId: 0 };
        for (const { last_message: message } of conversations) {
            const timestamp = timeOrder(message.updated_at);
            const current = timeOrder(cursor.since);
            if (timestamp > current || (timestamp === current && message.id > cursor.afterId)) {
                cursor = { since: message.updated_at, afterId: message.id };
            }
        }
        return cursor;
    }

    function isCurrentChannel(channel) {
        return realtime === channel && session.identity === channel.identity && isUnlocked();
    }

    function isActiveConnection(connection) {
        return isCurrentChannel(connection.channel) && connection.channel.connection === connection;
    }

    function resumeListening() {
        const channel = realtime;
        if (!channel?.cursor || !isCurrentChannel(channel) || channel.connection || document.hidden || window.navigator.onLine === false) {
            return;
        }
        const connection = {
            channel,
            controller: new AbortController(),
            source: null,
            reconnectTimer: 0,
            readyTimer: 0,
            fallbackTimer: 0,
            syncTimer: 0,
            refreshTimer: 0,
            retryDelay: SSE_RETRY_MIN_MS,
            pending: false,
            snapshotPending: false,
            syncing: false,
        };

        channel.connection = connection;
        const url = new URL("/api/v1/me/events", core.CONFIG.apiBaseUrl);
        if (url.origin === window.location.origin && typeof window.EventSource === "function") {
            connectStream(connection, url);
        } else {
            queueSync(connection, MESSAGE_COALESCE_MS, true);
            scheduleFallback(connection);
        }
    }

    function connectStream(connection, url) {
        connection.reconnectTimer = 0;
        if (!isActiveConnection(connection)) {
            return;
        }

        let source;
        try {
            source = new window.EventSource(url.href);
        } catch {
            retryStream(connection, url);
            return;
        }

        connection.source = source;
        let readyAt = null;
        const isCurrent = () => isActiveConnection(connection) && connection.source === source;
        const disconnect = () => {
            if (!isCurrent()) {
                return;
            }
            window.clearTimeout(connection.readyTimer);
            source.close();
            connection.source = null;
            if (readyAt !== null && window.performance.now() - readyAt >= SSE_STABLE_MS) {
                connection.retryDelay = SSE_RETRY_MIN_MS;
            }
            retryStream(connection, url);
        };

        connection.readyTimer = window.setTimeout(disconnect, SSE_READY_TIMEOUT_MS);
        source.addEventListener("error", disconnect);
        source.addEventListener("ready", () => {
            if (isCurrent()) {
                readyAt = window.performance.now();
                window.clearTimeout(connection.readyTimer);
                window.clearTimeout(connection.fallbackTimer);
                window.clearTimeout(connection.syncTimer);
                connection.fallbackTimer = 0;
                connection.syncTimer = 0;
                queueSync(connection, MESSAGE_COALESCE_MS, connection.channel.receivedReady);
                connection.channel.receivedReady = true;
            }
        });
        source.addEventListener("messages", () => {
            if (isCurrent()) {
                queueSync(connection, MESSAGE_COALESCE_MS, true);
            }
        });
    }

    function retryStream(connection, url) {
        if (connection.retryDelay === SSE_RETRY_MIN_MS) {
            queueSync(connection);
        }
        scheduleFallback(connection);
        connection.reconnectTimer = window.setTimeout(() => connectStream(connection, url), connection.retryDelay);
        connection.retryDelay = Math.min(connection.retryDelay * 2, SSE_RETRY_MAX_MS);
    }

    function scheduleFallback(connection) {
        if (connection.fallbackTimer) {
            return;
        }
        connection.fallbackTimer = window.setTimeout(() => {
            connection.fallbackTimer = 0;
            queueSync(connection, MESSAGE_COALESCE_MS, true);
            scheduleFallback(connection);
        }, FALLBACK_MS);
    }

    function suspendListening() {
        const connection = realtime?.connection;
        if (!connection) {
            return;
        }
        realtime.connection = null;
        connection.controller.abort();
        connection.source?.close();
        for (const timer of [connection.reconnectTimer, connection.readyTimer, connection.fallbackTimer, connection.syncTimer, connection.refreshTimer]) {
            window.clearTimeout(timer);
        }
    }

    function stopListening() {
        suspendListening();
        realtime?.controller.abort();
        realtime = null;
    }

    function queueSync(connection = realtime?.connection, delay = MESSAGE_COALESCE_MS, refreshSnapshot = false) {
        if (!connection || !isActiveConnection(connection)) {
            return;
        }
        connection.pending = true;
        connection.snapshotPending ||= refreshSnapshot;
        if (!connection.syncing && !connection.syncTimer) {
            connection.syncTimer = window.setTimeout(() => {
                connection.syncTimer = 0;
                syncMessages(connection);
            }, delay);
        }
    }

    async function syncMessages(connection) {
        const { channel, controller: { signal } } = connection;
        connection.syncing = true;
        connection.pending = false;
        const refreshSnapshot = connection.snapshotPending;
        connection.snapshotPending = false;
        let delay = MESSAGE_COALESCE_MS;

        try {
            let updates;
            do {
                const query = new URLSearchParams({ since: channel.cursor.since });
                if (channel.cursor.afterId > 0) {
                    query.set("after_id", String(channel.cursor.afterId));
                }
                updates = await api(`/api/v1/me/messages/updates?${query}`, { signal });
                if (!isActiveConnection(connection)) {
                    return;
                }
                for (const message of updates) {
                    await handleUpdate(message, channel.identity, signal);
                    if (!isActiveConnection(connection)) {
                        return;
                    }
                    channel.cursor = { since: message.updated_at, afterId: message.id };
                }
                if (updates.length) {
                    await idb.set(`event-cursor:${channel.identity.uid}`, channel.cursor);
                    scheduleRefresh(connection);
                }
            } while (updates.length === UPDATES_PAGE_SIZE && isActiveConnection(connection));
            if (refreshSnapshot) {
                scheduleRefresh(connection);
            }
        } catch {
            if (isActiveConnection(connection)) {
                connection.pending = true;
                connection.snapshotPending ||= refreshSnapshot;
                delay = FALLBACK_MS;
            }
        } finally {
            connection.syncing = false;
            if (connection.pending) {
                queueSync(connection, delay);
            }
        }
    }

    function scheduleRefresh(connection) {
        if (connection && isActiveConnection(connection) && !connection.refreshTimer) {
            connection.refreshTimer = window.setTimeout(() => {
                connection.refreshTimer = 0;
                refreshConversations();
            }, REFRESH_DEBOUNCE_MS);
        }
    }

    async function handleUpdate(message, identity = session.identity, signal) {
        if (message.sender_id !== identity.uid && message.recipient_id !== identity.uid) {
            throw new Error("Обновление принадлежит другой сессии.");
        }

        const peer = peerOf(message, identity);
        const payload = await decrypt(message, identity, signal);
        const isCurrent = () => session.identity === identity && isUnlocked() && !signal?.aborted;
        if (!isCurrent()) {
            return;
        }

        let delivered = false;
        for (const listener of threadListeners) {
            delivered = listener(peer, message, payload) || delivered;
        }

        const incoming = message.recipient_id === identity.uid;
        const fresh = incoming && !message.deleted && !message.read_at && !message.edited_at;
        if (fresh && !delivered) {
            const sender = await userBrief(message.sender_id, identity, signal);
            if (!isCurrent()) {
                return;
            }
            await addNotification({
                id: message.id,
                peer,
                name: sender.display_name,
                avatar_url: sender.avatar_url,
                text: previewText(payload).slice(0, 140),
                at: message.created_at,
            }, identity, signal);
        }
    }

    function getConversations(identity) {
        if (conversationsRequest?.identity === identity) {
            return conversationsRequest.promise;
        }

        const channel = realtime?.identity === identity ? realtime : null;
        const signal = channel?.controller.signal;
        const promise = (async () => {
            const convs = await api("/api/v1/me/conversations", { signal });
            if (session.identity !== identity || !isUnlocked()) {
                return [];
            }
            const own = convs.filter(({ last_message: message }) => message.sender_id === identity.uid || message.recipient_id === identity.uid);
            own.forEach((c) => rememberUser(c.peer));
            paintBadges(own.reduce((sum, c) => sum + c.unread, 0));
            if (channel) {
                const peers = new Set(own.map((c) => Number(c.peer.id)));
                for (const peer of channel.peers) {
                    if (!peers.has(peer)) {
                        document.querySelectorAll(`.thread[data-peer-id="${peer}"]`).forEach((thread) => {
                            thread.replaceWith(node("div", { className: thread.className }, [
                                node("p", { className: "muted", text: "Диалог больше недоступен." }),
                            ]));
                        });
                    }
                }
                channel.peers = peers;
            }
            return own;
        })();

        const request = { identity, promise };
        conversationsRequest = request;
        const cleanup = () => {
            if (conversationsRequest === request) {
                conversationsRequest = null;
            }
        };
        promise.then(cleanup, cleanup);
        return promise;
    }

    function refreshConversations() {
        if (!isUnlocked()) {
            return Promise.resolve([]);
        }
        const dialogList = document.querySelector(".messages-page .dialog-list");
        return dialogList
            ? loadDialogs(dialogList, core.currentRoute().id || 0)
            : getConversations(session.identity).catch(() => []);
    }

    function paintBadges(count) {
        document.querySelectorAll("[data-unread]").forEach((badge) => {
            badge.textContent = count > 99 ? "99+" : String(count);
            badge.hidden = count === 0;
        });
    }

    // ---------- Уведомления (только в этом браузере, зашифрованы) ----------

    function vaultKey(identity) {
        if (session.vault?.identity !== identity) {
            const key = `vault:${identity.uid}`;
            const value = (async () => {
                const stored = await idb.get(key);
                if (stored) {
                    return stored;
                }
                const generated = await E2E.generateVaultKey();
                await idb.set(key, generated);
                return generated;
            })();
            session.vault = { identity, value };
        }
        return session.vault.value;
    }

    async function loadNotifications(identity) {
        let notifications = [];
        try {
            const sealed = await idb.get(`notifications:${identity.uid}`);
            if (sealed && session.identity === identity) {
                notifications = await E2E.openJSON(await vaultKey(identity), sealed);
            }
        } catch {
            // Повреждённое или недоступное хранилище можно заполнить новыми уведомлениями.
        }
        if (session.identity === identity) {
            session.notifications = notifications;
            paintNotifyBadge();
        }
    }

    async function saveNotifications(identity) {
        try {
            const notifications = session.notifications;
            const sealed = await E2E.sealJSON(await vaultKey(identity), notifications);
            if (session.identity === identity && session.notifications === notifications) {
                await idb.set(`notifications:${identity.uid}`, sealed);
            }
        } catch {
            // Без IndexedDB уведомления живут только до перезагрузки.
        }
        if (session.identity === identity) {
            paintNotifyBadge();
        }
    }

    async function addNotification(item, identity, signal) {
        if (session.notifications.some((n) => n.id === item.id)) {
            return;
        }
        session.notifications = [item, ...session.notifications].slice(0, MAX_NOTIFICATIONS);
        await saveNotifications(identity);
        if (session.identity !== identity || signal?.aborted) {
            return;
        }
        pushStack(item);
        if (panel.view === "list") {
            renderPanelList();
        }
    }

    async function removeNotifications(predicate) {
        session.notifications = session.notifications.filter((n) => !predicate(n));
        await saveNotifications(session.identity);
    }

    function paintNotifyBadge() {
        const badge = core.$("#notify-badge");
        if (badge) {
            const count = session.notifications.length;
            badge.textContent = count > 99 ? "99+" : String(count);
            badge.hidden = count === 0;
        }
    }

    // Всплывающие карточки справа сверху: не больше трёх, новая вытесняет самую старую.
    const stack = [];

    function pushStack(item) {
        stack.push(item);
        while (stack.length > MAX_STACK) {
            stack.shift();
        }
        renderStack(stack);
        window.setTimeout(() => {
            const index = stack.indexOf(item);
            if (index !== -1) {
                stack.splice(index, 1);
                renderStack(stack);
            }
        }, STACK_TTL_MS);
    }

    function renderStack(items) {
        const root = core.$("#notify-stack");
        if (!root) {
            return;
        }
        root.replaceChildren(...items.map((item) => node("button", {
            type: "button",
            className: "notify-card",
            on: {
                click: () => {
                    stack.splice(stack.indexOf(item), 1);
                    renderStack(stack);
                    openPanel("chat", item.peer);
                },
            },
        }, [
            avatar({ display_name: item.name, avatar_url: item.avatar_url }),
            node("span", { className: "notify-text" }, [
                node("b", { text: cleanText(item.name, 50) }),
                node("span", { text: item.text }),
            ]),
        ])));
    }

    // ---------- Панель уведомлений справа сверху ----------

    const panel = { view: "", peer: 0 };

    function openPanel(view, peer = 0) {
        if (!core.isSignedIn()) {
            return;
        }
        panel.view = view;
        panel.peer = peer;
        const root = core.$("#notify-panel");
        root.hidden = false;
        core.$("#notify-button")?.setAttribute("aria-expanded", "true");
        if (view === "chat") {
            renderPanelChat(peer);
        } else {
            renderPanelList();
        }
    }

    function closePanel() {
        const root = core.$("#notify-panel");
        if (root) {
            root.hidden = true;
            root.replaceChildren();
        }
        core.$("#notify-button")?.setAttribute("aria-expanded", "false");
        panel.view = "";
    }

    function panelHeader(title, back) {
        return node("div", { className: "panel-head" }, [
            back ? button("←", "subtle compact", back, { attrs: { "aria-label": "Назад к уведомлениям" } }) : null,
            node("h2", { text: title }),
            node("button", { type: "button", className: "close-button", text: "×", attrs: { "aria-label": "Закрыть" }, on: { click: closePanel } }),
        ]);
    }

    function renderPanelList() {
        const root = core.$("#notify-panel");
        const list = session.notifications;

        const items = list.length
            ? list.map((item) => node("div", { className: "notify-item" }, [
                node("button", { type: "button", className: "notify-open", on: { click: () => openPanel("chat", item.peer) } }, [
                    avatar({ display_name: item.name, avatar_url: item.avatar_url }),
                    node("span", { className: "notify-text" }, [
                        node("b", { text: cleanText(item.name, 50) }),
                        node("span", { text: item.text }),
                        node("small", { className: "muted", text: timeLabel(item.at) }),
                    ]),
                ]),
                node("button", {
                    type: "button",
                    className: "close-button",
                    text: "×",
                    attrs: { "aria-label": "Удалить уведомление" },
                    on: { click: async () => { await removeNotifications((n) => n.id === item.id); renderPanelList(); } },
                }),
            ]))
            : [node("p", { className: "empty", text: "Уведомлений нет." })];

        root.replaceChildren(
            panelHeader("Уведомления"),
            node("div", { className: "notify-list" }, items),
            node("div", { className: "panel-foot" }, [
                list.length ? button("Удалить все", "subtle compact", async () => { await removeNotifications(() => true); renderPanelList(); }) : null,
                node("a", { className: "button compact", href: "#/messages", text: "Все диалоги", on: { click: closePanel } }),
            ])
        );
    }

    async function renderPanelChat(peerId) {
        const root = core.$("#notify-panel");
        const peer = await userBrief(peerId);
        if (panel.view !== "chat" || panel.peer !== peerId) {
            return;
        }
        root.replaceChildren(
            panelHeader(cleanText(peer.display_name, 50), () => openPanel("list")),
            createThread(peerId, { compact: true })
        );
        await removeNotifications((n) => n.peer === peerId);
    }

    // ---------- Лента диалога ----------

    function createThread(peerId, { compact = false } = {}) {
        const root = node("div", { className: `thread ${compact ? "compact" : ""}`, attrs: { "data-peer-id": peerId } });

        if (!core.isSignedIn()) {
            root.append(node("p", { className: "muted", text: "Войдите, чтобы переписываться." }));
            return root;
        }
        if (!isUnlocked()) {
            root.append(unlockForm(() => root.replaceWith(createThread(peerId, { compact }))));
            return root;
        }

        const identity = session.identity;
        const signal = realtime?.identity === identity ? realtime.controller.signal : undefined;
        const list = node("div", { className: "thread-messages", attrs: { "aria-live": "polite" } });
        const older = button("Показать раньше", "subtle compact thread-older", () => loadPage());
        const rendered = new Map();
        let oldestId = 0;
        let readTimer = 0;

        const composer = createComposer(peerId, (message, payload) => upsert(message, payload, true));
        root.append(older, list, composer);

        async function loadPage() {
            older.disabled = true;
            try {
                const page = await api(`/api/v1/me/conversations/${peerId}/messages${oldestId ? `?before=${oldestId}` : ""}`, { signal });
                for (const message of page) {
                    upsert(message, await decrypt(message, identity, signal), false, true);
                    oldestId = message.id;
                }
                older.hidden = page.length < 50;
                if (!oldestId) {
                    list.append(node("p", { className: "muted thread-empty", text: "Сообщений пока нет. Напишите первым." }));
                }
                if (page.some(isUnreadIncoming)) {
                    markRead();
                }
            } catch (error) {
                list.append(node("p", { className: "error-state", text: friendlyError(error) }));
            } finally {
                older.disabled = false;
            }
        }

        function upsert(message, payload, scroll, prepend = false) {
            if (session.identity !== identity) {
                return;
            }
            const existing = rendered.get(message.id);
            if (existing && timeOrder(existing.updatedAt) >= timeOrder(message.updated_at)) {
                return;
            }
            list.querySelector(".thread-empty")?.remove();
            const bubble = messageBubble(message, payload, peerId, (updated, value) => upsert(updated, value, false));

            if (existing) {
                existing.bubble.replaceWith(bubble);
            } else if (prepend) {
                list.prepend(bubble);
            } else {
                list.append(bubble);
            }
            rendered.set(message.id, { bubble, updatedAt: message.updated_at });

            if (scroll || !prepend) {
                list.scrollTop = list.scrollHeight;
            }
        }

        function markRead() {
            if (!readTimer && isVisible()) {
                readTimer = window.setTimeout(() => {
                    readTimer = 0;
                    if (isVisible() && session.identity === identity) {
                        api(`/api/v1/me/conversations/${peerId}/read`, { method: "POST", signal })
                            .then(() => scheduleRefresh(realtime?.connection))
                            .catch(() => {});
                    }
                }, MESSAGE_COALESCE_MS);
            }
        }

        function isUnreadIncoming(message) {
            return message.recipient_id === identity.uid && !message.read_at && !message.deleted;
        }

        // Сообщение считается доставленным, только если лента сейчас видна:
        // иначе пользователь должен получить уведомление.
        const isVisible = () => root.isConnected && root.offsetParent !== null && !document.hidden;

        const listener = (peer, message, payload) => {
            if (!root.isConnected) {
                threadListeners.delete(listener);
                return false;
            }
            if (peer !== peerId || (oldestId && message.id < oldestId && !rendered.has(message.id))) {
                return false;
            }
            upsert(message, payload, true);
            if (!isVisible()) {
                return false;
            }
            if (isUnreadIncoming(message)) {
                markRead();
            }
            return true;
        };
        threadListeners.add(listener);

        loadPage().then(() => {
            list.scrollTop = list.scrollHeight;
        });
        return root;
    }

    function messageBubble(message, payload, peerId, onEdited, existingBubble) {
        const own = message.sender_id === session.identity.uid;
        const bubble = existingBubble || node("div", { className: `bubble ${own ? "own" : "theirs"}` });
        bubble.classList.toggle("deleted", Boolean(message.deleted));
        bubble.replaceChildren();

        if (payload.deleted || payload.broken) {
            bubble.append(node("p", { className: "muted", text: previewText(payload) }));
        } else {
            if (payload.movie) {
                bubble.append(movieAttachment(payload.movie));
            }
            if (payload.text) {
                bubble.append(node("p", { className: "bubble-text", text: payload.text }));
            }
        }

        const meta = node("span", { className: "bubble-meta" }, [
            timeLabel(message.created_at),
            message.edited_at && !message.deleted ? " · изменено" : "",
            own && message.read_at && !message.deleted ? " · прочитано" : "",
        ]);
        bubble.append(meta);

        if (own && !message.deleted && !payload.broken) {
            bubble.append(node("div", { className: "bubble-actions" }, [
                button("Изменить", "text-button", () => editBubble(bubble, message, payload, peerId, onEdited)),
                button("Удалить", "text-button", () => deleteMessage(message.id)),
            ]));
        }
        return bubble;
    }

    function movieAttachment(movie) {
        const card = node("a", { className: "movie-attachment", href: `#/movie/${movie.id}`, on: { click: closePanelAndModal } }, [
            node("span", { className: "attachment-poster" }),
            node("span", { className: "attachment-info" }, [
                node("b", { text: cleanText(movie.name || "Фильм", 100) }),
                node("span", { className: "muted attachment-kp", text: "" }),
                movie.mark ? node("span", { className: "attachment-mark", text: `Оценка отправителя: ${Number(movie.mark).toFixed(1)}` }) : null,
            ]),
        ]);

        // Постер и рейтинг берём из нашего API по id, а не из сообщения:
        // так отправитель не может подсунуть чужую ссылку-трекер.
        movieInfo(movie.id).then((info) => {
            if (!info) {
                return;
            }
            card.querySelector(".attachment-poster").replaceChildren(core.posterElement(info));
            card.querySelector("b").textContent = cleanText(info.name || movie.name, 100);
            const kp = Number(info.rating?.kp);
            card.querySelector(".attachment-kp").textContent = [
                info.year ? String(info.year) : "",
                kp ? `КП ${kp.toFixed(1)}` : "",
            ].filter(Boolean).join(" · ");
        });
        return card;
    }

    function closePanelAndModal() {
        closePanel();
        core.closeModal();
    }

    function editBubble(bubble, message, payload, peerId, onEdited) {
        const input = node("textarea", {
            value: payload.text || "",
            attrs: { maxlength: E2E.MAX_TEXT_LENGTH, rows: 3, "aria-label": "Новый текст сообщения" },
        });
        const save = button("Сохранить", "primary compact", async () => {
            save.disabled = true;
            try {
                const key = await dialogKey(peerId);
                const sealed = await E2E.encryptMessage(key, { ...payload, text: input.value.trim() }, message.sender_id, message.recipient_id);
                const updated = await api(`/api/v1/me/messages/${message.id}`, { method: "PATCH", body: sealed });
                onEdited(updated, await decrypt(updated));
            } catch (error) {
                showToast(friendlyError(error), "error");
                save.disabled = false;
            }
        });
        const cancel = button("Отмена", "subtle compact", () => messageBubble(message, payload, peerId, onEdited, bubble));

        bubble.replaceChildren(input, node("div", { className: "form-actions" }, [save, cancel]));
        input.focus();
    }

    function deleteMessage(id) {
        core.openConfirmModal({
            title: "Удалить сообщение?",
            message: "Сообщение пропадёт у вас и у собеседника.",
            confirmText: "Удалить",
            danger: true,
            onConfirm: async () => {
                try {
                    await api(`/api/v1/me/messages/${id}`, { method: "DELETE" });
                    queueSync();
                } catch (error) {
                    showToast(friendlyError(error), "error");
                }
            },
        });
    }

    function createComposer(peerId, onSent) {
        const counter = node("span", { className: "counter" });
        const input = node("textarea", {
            placeholder: "Сообщение",
            attrs: { maxlength: E2E.MAX_TEXT_LENGTH, rows: 1, "aria-label": "Текст сообщения" },
            on: {
                input: () => update(),
                keydown: (event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                        event.preventDefault();
                        send();
                    }
                },
            },
        });
        const submit = button("Отправить", "primary", () => send());

        function update() {
            const length = Array.from(input.value).length;
            counter.textContent = length > E2E.MAX_TEXT_LENGTH * 0.8 ? `${length} / ${E2E.MAX_TEXT_LENGTH}` : "";
            input.style.height = "auto";
            input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
            input.style.overflowY = input.scrollHeight > 160 ? "auto" : "hidden";
        }

        async function send() {
            const text = input.value.trim();
            if (!text || submit.disabled) {
                return;
            }
            submit.disabled = true;
            try {
                const message = await sendPayload(peerId, { text });
                input.value = "";
                update();
                onSent(message, await decrypt(message));
            } catch (error) {
                showToast(friendlyError(error), "error");
            } finally {
                // Небольшая пауза между отправками — первая линия защиты от спама.
                window.setTimeout(() => { submit.disabled = false; }, 600);
            }
        }

        return node("div", { className: "composer" }, [input, counter, submit]);
    }

    function unlockForm(onUnlock) {
        const password = node("input", { type: "password", id: "unlock-password", placeholder: "Пароль от аккаунта", attrs: { autocomplete: "current-password", "aria-label": "Пароль от аккаунта" } });
        const form = node("form", {
            className: "unlock-form",
            on: {
                submit: async (event) => {
                    event.preventDefault();
                    try {
                        await unlockWithPassword(state.user.id, password.value);
                        onUnlock();
                    } catch (error) {
                        showToast(readApiError(error, "Неверный пароль."), "error");
                    }
                },
            },
        }, [
            node("p", { text: "Сообщения зашифрованы. Введите пароль, чтобы открыть их в этом браузере." }),
            password,
            button("Открыть сообщения", "primary", null, { attrs: { type: "submit" } }),
        ]);
        return form;
    }

    // ---------- Страница сообщений ----------

    async function renderMessages(peerId) {
        const layout = node("div", { className: `messenger ${peerId ? "has-thread" : ""}` });
        core.setMain(node("section", { className: "messages-page" }, [node("h1", { text: "Сообщения" }), layout]));

        if (!core.isSignedIn()) {
            layout.append(node("div", { className: "empty" }, [
                "Войдите, чтобы переписываться. ",
                button("Войти", "primary compact", () => core.requireAuth()),
            ]));
            return;
        }
        if (!isUnlocked()) {
            layout.append(unlockForm(() => renderMessages(peerId)));
            return;
        }

        const dialogs = node("aside", { className: "dialogs panel" }, [peopleSearch(), node("div", { className: "dialog-list" }, core.createSkeletons(3))]);
        const thread = node("div", { className: "thread-pane panel" });
        layout.append(dialogs, thread);

        if (peerId) {
            const peer = await userBrief(peerId);
            thread.append(
                node("div", { className: "thread-head" }, [
                    node("a", { className: "back-link mobile-only", href: "#/messages", text: "← Диалоги" }),
                    node("a", { className: "thread-peer", href: `#/user/${peerId}` }, [avatar(peer), node("b", { text: cleanText(peer.display_name, 50) })]),
                ]),
                createThread(peerId)
            );
            removeNotifications((n) => n.peer === peerId);
        } else {
            thread.append(node("div", { className: "thread-placeholder" }, [
                core.createLogo("chat"),
                node("p", { className: "muted", text: "Выберите диалог слева или найдите человека по имени." }),
            ]));
        }

        loadDialogs(dialogs.querySelector(".dialog-list"), peerId);
    }

    async function loadDialogs(target, activePeer) {
        const identity = session.identity;
        const signal = realtime?.identity === identity ? realtime.controller.signal : undefined;
        try {
            const convs = await getConversations(identity);
            const rows = await Promise.all(convs.map(async (c) => {
                const payload = await decrypt(c.last_message, identity, signal);
                const own = c.last_message.sender_id === identity.uid;
                return node("a", {
                    className: `dialog ${c.peer.id === activePeer ? "active" : ""}`,
                    href: `#/messages/${c.peer.id}`,
                }, [
                    avatar(c.peer),
                    node("span", { className: "dialog-text" }, [
                        node("b", { text: cleanText(c.peer.display_name, 50) }),
                        node("span", { className: "muted", text: `${own ? "Вы: " : ""}${previewText(payload)}`.slice(0, 80) }),
                    ]),
                    c.unread ? node("span", { className: "nav-badge", text: String(c.unread) }) : null,
                ]);
            }));
            if (session.identity === identity) {
                target.replaceChildren(...(rows.length ? rows : [node("p", { className: "muted", text: "Диалогов пока нет." })]));
            }
        } catch (error) {
            if (session.identity === identity) {
                target.replaceChildren(node("p", { className: "error-state", text: friendlyError(error) }));
            }
        }
    }

    function peopleSearch() {
        const results = node("div", { className: "people-results" });
        let timer = 0;
        const input = node("input", {
            type: "search",
            id: "people-search",
            placeholder: "Найти человека по имени",
            attrs: { maxlength: 50, autocomplete: "off", "aria-label": "Найти человека по имени" },
            on: {
                input: (e) => {
                    window.clearTimeout(timer);
                    const query = e.target.value.trim();
                    if (query.length < 2) {
                        results.replaceChildren();
                        return;
                    }
                    timer = window.setTimeout(async () => {
                        try {
                            const found = await api(`/api/v1/users/search?q=${encodeURIComponent(query)}`);
                            results.replaceChildren(...(found.length
                                ? found.map((u) => node("a", { className: "dialog", href: `#/user/${u.id}` }, [avatar(u), node("b", { text: cleanText(u.display_name, 50) })]))
                                : [node("p", { className: "muted", text: "Никого не нашли." })]));
                        } catch (error) {
                            results.replaceChildren(node("p", { className: "error-state", text: friendlyError(error) }));
                        }
                    }, 400);
                },
            },
        });
        return node("div", { className: "people-search" }, [input, results]);
    }

    // ---------- «Сообщение» из профиля ----------

    function onCompose({ user }) {
        rememberUser(user);
        const content = node("div", { className: "compose-modal" }, [
            core.createModalHeader(`Сообщение для ${cleanText(user.display_name, 50)}`),
            createThread(user.id),
        ]);
        core.openModal(content, true);
    }

    // ---------- «Поделиться» ----------

    function createShareButton(movie) {
        return button("Поделиться", "subtle", () => openShare(movie));
    }

    async function openShare(movie) {
        const link = new URL(`#/movie/${movie.id}`, location.href).href;
        const linkInput = node("input", { value: link, attrs: { readonly: "", "aria-label": "Ссылка на фильм" } });
        const copy = button("Скопировать ссылку", "primary", async () => {
            try {
                await navigator.clipboard.writeText(link);
                showToast("Ссылка скопирована.", "success");
            } catch {
                linkInput.select();
                showToast("Нажмите Ctrl+C, чтобы скопировать ссылку.");
            }
        });

        const friendsBox = node("div", { className: "share-friends" }, core.createSkeletons(1));
        const content = node("div", { className: "share-modal" }, [
            core.createModalHeader(`Поделиться: ${cleanText(movie.name || "фильм", 80)}`),
            node("div", { className: "share-link" }, [linkInput, copy]),
            node("h3", { text: "Отправить друзьям" }),
            friendsBox,
        ]);
        core.openModal(content);

        if (!core.isSignedIn()) {
            friendsBox.replaceChildren(node("p", { className: "muted", text: "Войдите, чтобы отправлять фильмы друзьям." }));
            return;
        }
        if (!isUnlocked()) {
            friendsBox.replaceChildren(unlockForm(() => openShare(movie)));
            return;
        }

        try {
            const friends = await api("/api/v1/me/friends?page=1&limit=50");
            friendsBox.replaceChildren(...shareForm(movie, friends));
        } catch (error) {
            friendsBox.replaceChildren(node("p", { className: "error-state", text: readApiError(error) }));
        }
    }

    function shareForm(movie, friends) {
        if (!friends.length) {
            return [node("p", { className: "muted", text: "Друзей пока нет. Добавьте их из профилей — кнопкой «В друзья»." })];
        }

        const selected = new Set();
        const note = node("input", { id: "share-note", placeholder: "Комментарий (необязательно)", attrs: { maxlength: 300, "aria-label": "Комментарий к фильму" } });
        const send = button("Отправить", "primary", () => sendShare());

        const rows = friends.map((f) => {
            rememberUser(f);
            return node("label", { className: "share-friend" }, [
                node("input", {
                    type: "checkbox",
                    on: {
                        change: (e) => {
                            if (e.target.checked && selected.size >= MAX_SHARE_RECIPIENTS) {
                                e.target.checked = false;
                                showToast(`За раз можно отправить не больше ${MAX_SHARE_RECIPIENTS} друзьям.`);
                                return;
                            }
                            e.target.checked ? selected.add(f.id) : selected.delete(f.id);
                        },
                    },
                }),
                avatar(f),
                cleanText(f.display_name, 50),
            ]);
        });

        async function sendShare() {
            if (!selected.size) {
                showToast("Отметьте хотя бы одного друга.");
                return;
            }
            send.disabled = true;
            const review = await api(`/api/v1/me/reviews/${movie.id}`).catch(() => null);
            const payload = {
                text: note.value.trim(),
                movie: { id: movie.id, name: movie.name, year: movie.year, kp: movie.rating?.kp, mark: review?.overall },
            };

            const results = await Promise.allSettled([...selected].map((id) => sendPayload(id, payload)));
            const failed = results.filter((r) => r.status === "rejected");
            if (failed.length) {
                showToast(friendlyError(failed[0].reason), "error");
            }
            if (failed.length < results.length) {
                showToast(`Отправлено: ${results.length - failed.length}.`, "success");
                core.closeModal();
            }
            send.disabled = false;
        }

        return [node("div", { className: "share-list" }, rows), note, node("div", { className: "form-actions" }, send)];
    }

    // ---------- Подключение ----------

    core.on("login", onLogin);
    core.on("session", onSession);
    core.on("logout", onLogout);
    core.on("password-changed", onPasswordChanged);
    core.on("compose", onCompose);

    core.$("#notify-button")?.addEventListener("click", () => (panel.view ? closePanel() : openPanel("list")));
    document.addEventListener("visibilitychange", () => {
        if (document.hidden) {
            suspendListening();
        } else {
            resumeListening();
        }
    });
    window.addEventListener("offline", suspendListening);
    window.addEventListener("online", resumeListening);
    window.addEventListener("pagehide", suspendListening);
    window.addEventListener("pageshow", resumeListening);

    return {
        name: "messenger",
        renderMessages,
        createShareButton,
        createThread,
        isUnlocked,
        openPanel,
        closePanel,
        // Для тестов.
        _session: session,
        _handleUpdate: handleUpdate,
        _stack: stack,
        _pushStack: pushStack,
    };
}

(globalThis.TREVIEWER_FEATURES ||= []).push(feature);
})();
