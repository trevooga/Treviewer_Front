(() => {
"use strict";

const rawConfig = window.TREVIEWER_CONFIG;

const API_ERROR = "Не удалось связаться с API. Проверьте соединение и настройки.";

const MAX_QUERY_LENGTH = 120;
const MAX_CHIP_LENGTH = 48;
const MAX_COMMENT_LENGTH = 300;
const CATALOG_PAGE_SIZES = [25, 50, 100];
const COLLECTION_LIMIT = 100;
const COLLECTION_MIN_YEAR = 1990;

// Сессия живёт в HttpOnly-куке. Здесь кэшируется только имя для шапки, пока /me не ответит.
const USER_CACHE_KEY = "treviewer.user";

function validateConfig(config) {
    if (!config || typeof config !== "object") {
        throw new Error("Файл config.js не загружен.");
    }

    const api = new URL(String(config.apiBaseUrl || ""));

    if (api.protocol !== "http:" && api.protocol !== "https:") {
        throw new Error("apiBaseUrl должен использовать HTTP(S).");
    }

    return Object.freeze({
        apiBaseUrl: api.origin,

        appName: String(config.appName || "treviewer").slice(0, 40),

        requestTimeoutMs: clampInt(
            config.requestTimeoutMs,
            2000,
            30000,
            12000
        ),

        searchDebounceMs: clampInt(
            config.searchDebounceMs,
            150,
            1500,
            450
        ),

        pageSize: CATALOG_PAGE_SIZES.includes(Number(config.pageSize)) ? Number(config.pageSize) : 25,

        trustedPlayerOrigins:
            Array.isArray(config.trustedPlayerOrigins)
                ? config.trustedPlayerOrigins.map(String)
                : [],

        filterOptions: Object.freeze({
            genres: normalizeFilterOptions(
                config.filterOptions?.genres
            ),

            countries: normalizeFilterOptions(
                config.filterOptions?.countries
            ),
        }),
    });
}

function normalizeFilterOptions(values) {
    if (!Array.isArray(values)) {
        return [];
    }

    return [
        ...new Set(
            values
                .map((value) =>
                    String(value ?? "")
                        .replace(/[\u0000-\u001f\u007f]/g, " ")
                        .replace(/\s+/g, " ")
                        .trim()
                        .slice(0, MAX_CHIP_LENGTH)
                )
                .filter(Boolean)
        ),
    ].slice(0, 100);
}

const CONFIG = validateConfig(rawConfig);

/*
 * Подборки используют тот же список жанров, что и фильтры каталога.
 * Порядок и подписи должны совпадать с config.js.
 */
const COLLECTION_GENRES = Object.freeze(
    CONFIG.filterOptions.genres.length
        ? [...CONFIG.filterOptions.genres]
        : [
              "аниме", "биография", "боевик", "вестерн", "военный", "детектив", "детский",
              "документальный", "драма", "история", "комедия", "концерт", "короткометражка",
              "криминал", "мелодрама", "музыка", "мультфильм", "мюзикл", "приключения",
              "реальное ТВ", "семейный", "спорт", "триллер", "ужасы", "фантастика", "фэнтези",
          ]
);

const COLLECTION_GENRE_SET = new Set(COLLECTION_GENRES);

const GENRE_SLUGS = Object.freeze({
    "аниме": "anime",
    "биография": "biography",
    "боевик": "action",
    "вестерн": "western",
    "военный": "war",
    "детектив": "detective",
    "детский": "kids",
    "документальный": "documentary",
    "драма": "drama",
    "история": "history",
    "комедия": "comedy",
    "концерт": "concert",
    "короткометражка": "short",
    "криминал": "crime",
    "мелодрама": "romance",
    "музыка": "music",
    "мультфильм": "cartoon",
    "мюзикл": "musical",
    "приключения": "adventure",
    "реальное ТВ": "reality-tv",
    "семейный": "family",
    "спорт": "sport",
    "триллер": "thriller",
    "ужасы": "horror",
    "фантастика": "sci-fi",
    "фэнтези": "fantasy",
});

const $ = (selector, root = document) =>
    root.querySelector(selector);

const main = $("#main-content");
const modalRoot = $("#modal-root");
const toastRegion = $("#toast-region");
let modalTrigger = null;
let modalBackground = [];
let catalogPreview = null;
let closingCatalogPanel = null;

const state = {
    user: cachedUser(),

    theme:
        localStorage.getItem("treviewer.theme") || "dark",

    catalogView:
        localStorage.getItem("treviewer.catalogView") === "list"
            ? "list"
            : "grid",

    filters: {
        query: "",
        page: 1,
        limit: CONFIG.pageSize,

        yearFrom: "",
        yearTo: "",

        ratingFrom: "",
        ratingTo: "",

        type: "",

        sort: "rating_desc",

        genre: [],
        country: [],
    },

    favorites: new Set(),

    catalogCache: null,

    marks: new Map(),

    searchAbort: null,

    searchTimer: null,

    /*
     * Запрос подборки живёт отдельно от каталога: при переходе
     * между жанрами и на сетку жанров отменяем только его.
     */
    collectionAbort: null,

    collectionRequestId: 0,

    /*
     * Каждому поиску присваивается собственный ID.
     * Это позволяет гарантированно игнорировать
     * результаты старого поиска после перехода
     * на другую страницу.
     */
    searchRequestId: 0,

    accountTab: "profile",

    socialPages: {
        favorites: 1,
        marks: 1,
        friends: 1,
    },
};

function cachedUser() {
    try {
        const value = JSON.parse(
            localStorage.getItem(USER_CACHE_KEY) || "null"
        );

        return value && isPositiveID(value.id)
            ? {
                  id: Number(value.id),
                  display_name: cleanText(value.display_name, 50),
                  avatar_url: "",
              }
            : null;
    } catch {
        return null;
    }
}

function storeUserCache(user) {
    try {
        if (user) {
            localStorage.setItem(
                USER_CACHE_KEY,
                JSON.stringify({ id: user.id, display_name: user.display_name })
            );
        } else {
            localStorage.removeItem(USER_CACHE_KEY);
        }
    } catch {
        // Хранилище может быть недоступно (приватный режим) — это не мешает работе.
    }
}

function isSignedIn() {
    return Boolean(state.user);
}

// ---------- События и модули ----------
// profile.js и messenger.js кладут свои init-функции в window.TREVIEWER_FEATURES
// до загрузки app.js; app.js передаёт им свои хелперы через core.

const listeners = new Map();
const ext = {};

function on(event, handler) {
    if (!listeners.has(event)) {
        listeners.set(event, new Set());
    }

    listeners.get(event).add(handler);

    return () => listeners.get(event).delete(handler);
}

function emit(event, payload) {
    (listeners.get(event) || []).forEach((handler) => {
        try {
            handler(payload);
        } catch (error) {
            console.error(`treviewer: ${event} handler failed`, error);
        }
    });
}

// Абсолютный адрес картинки из API (аватар, обложка) или пустая строка.
function mediaUrl(path) {
    return path ? new URL(String(path), CONFIG.apiBaseUrl).href : "";
}

function clampInt(value, min, max, fallback) {
    const number = Number(value);

    return Number.isInteger(number) &&
        number >= min &&
        number <= max
        ? number
        : fallback;
}

function isPositiveID(value) {
    const id =
        typeof value === "number"
            ? value
            : Number(value);

    return Number.isSafeInteger(id) && id > 0;
}

function cleanText(value, max = 500) {
    return String(value ?? "")
        .replace(/[\u0000-\u001f\u007f]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, max);
}

/*
 * Отдельная функция для поискового поля.

 * ВАЖНО:
 * здесь НЕТ trim().
 *
 * Это позволяет пользователю вводить:
 *
 * "Интерстеллар "
 *
 * "Интерстеллар 2"
 *
 * "Интерстеллар: "
 *
 * и т.д.
 *
 * trim() будет использоваться только при
 * отправке HTTP-запроса.
 */
function cleanSearchInput(value) {
    return String(value ?? "")
        .replace(/[\u0000-\u001f\u007f]/g, "")
        .slice(0, MAX_QUERY_LENGTH);
}

function utf8Length(value) {
    return new TextEncoder()
        .encode(String(value))
        .length;
}

function validHttpUrl(value) {
    try {
        const url = new URL(String(value));

        return url.protocol === "https:" ||
            url.protocol === "http:"
            ? url
            : null;
    } catch {
        return null;
    }
}

function node(tag, options = {}, children = []) {
    const element = document.createElement(tag);

    if (tag === "form") {
        element.noValidate = true;
    }

    if (options.className) {
        element.className = options.className;
    }

    if (options.text !== undefined) {
        element.textContent = String(options.text);
    }

    if (options.type) {
        element.type = options.type;
    }

    if (options.value !== undefined) {
        element.value = String(options.value);
    }

    if (options.placeholder) {
        element.placeholder = String(options.placeholder);
    }

    if (options.id) {
        element.id = String(options.id);
    }

    if (options.name) {
        element.name = String(options.name);
    }

    if (options.href) {
        element.href = String(options.href);
    }

    if (options.title) {
        element.title = String(options.title);
    }

    if (options.disabled) {
        element.disabled = true;
    }

    if (options.checked) {
        element.checked = true;
    }

    if (options.attrs) {
        Object.entries(options.attrs).forEach(
            ([key, value]) => {
                element.setAttribute(
                    key,
                    String(value)
                );
            }
        );
    }

    if (options.on) {
        Object.entries(options.on).forEach(
            ([event, listener]) => {
                element.addEventListener(
                    event,
                    listener
                );
            }
        );
    }

    for (
        const child of
        Array.isArray(children)
            ? children.flat(Infinity)
            : [children]
    ) {
        if (
            child === null ||
            child === undefined ||
            child === false
        ) {
            continue;
        }

        element.append(
            child instanceof Node
                ? child
                : document.createTextNode(String(child))
        );
    }

    return element;
}

function button(
    text,
    className,
    action,
    options = {}
) {
    return node(
        "button",
        {
            type: "button",
            className: `button ${className || ""}`,
            on: action
                ? { click: action }
                : undefined,
            ...options,
        },
        text
    );
}

function clear(element) {
    element.replaceChildren();
}

/*
 * Важный момент:
 *
 * setMain() теперь возвращает созданное представление.
 *
 * Мы не полагаемся на то, что View Transition
 * уже физически закончил переключение страницы.
 */
function setMain(content) {
    const view = node(
        "div",
        {
            className: "page-view",
        },
        content
    );

    /*
     * При навигации нам важнее гарантированно и синхронно
     * заменить DOM, чем анимировать переход.
     *
     * startViewTransition здесь может создавать гонку:
     * renderCatalog() уже запускает searchMovies(), пока
     * старое содержимое main ещё участвует в transition.
     */
    main.replaceChildren(view);

    window.scrollTo(0, 0);

    return view;
}

function showToast(message, kind = "info") {
    const toast = node(
        "div",
        {
            className:
                `toast ${
                    kind === "error"
                        ? "error"
                        : kind === "success"
                        ? "success"
                        : ""
                }`,
            text: cleanText(message, 260),
            attrs: {
                role: "status",
            },
        }
    );

    toastRegion.append(toast);

    window.setTimeout(
        () => toast.remove(),
        5200
    );
}

class ApiError extends Error {
    constructor(
        message,
        status = 0,
        code = ""
    ) {
        super(message);

        this.status = status;
        this.code = code;
    }
}

async function api(path, options = {}) {
    const url = new URL(
        path,
        CONFIG.apiBaseUrl
    );

    const controller =
        new AbortController();

    const timeout = window.setTimeout(
        () => controller.abort(),
        CONFIG.requestTimeoutMs
    );

    const abort = () =>
        controller.abort();

    if (options.signal?.aborted) {
        controller.abort();
    } else if (options.signal) {
        options.signal.addEventListener(
            "abort",
            abort,
            { once: true }
        );
    }

    const headers = new Headers({
        Accept: "application/json",
    });

    if (options.rawBody !== undefined) {
        headers.set("Content-Type", options.contentType || "application/octet-stream");
    } else if (options.body !== undefined) {
        headers.set(
            "Content-Type",
            "application/json"
        );
    }

    // Защита от CSRF: сервер принимает изменяющие запросы с кукой только с этим заголовком.
    headers.set("X-Requested-With", "treviewer");

    try {
        const response = await fetch(
            url,
            {
                method:
                    options.method || "GET",

                headers,

                body:
                    options.rawBody !== undefined
                        ? options.rawBody
                        : options.body === undefined
                        ? undefined
                        : JSON.stringify(
                              options.body
                          ),

                signal:
                    controller.signal,

                // Куку сессии браузер отправляет только на свой домен.
                credentials: "same-origin",

                redirect: "error",

                referrerPolicy:
                    "no-referrer",
            }
        );

        const raw =
            response.status === 204
                ? null
                : await response.text();

        let payload = null;

        if (raw) {
            try {
                payload = JSON.parse(raw);
            } catch {
                throw new ApiError(
                    "API вернул некорректный ответ.",
                    response.status
                );
            }
        }

        if (!response.ok) {
            const error =
                payload?.error;

            const fallback =
                response.status === 429
                    ? "Слишком много запросов. Подождите немного и попробуйте снова."
                    : response.status === 401
                    ? "Сессия закончилась. Войдите снова."
                    : `Ошибка API: ${response.status}.`;

            if (
                response.status === 401 &&
                !controller.signal.aborted &&
                options.auth !== false
            ) {
                signOut(false);
            }

            throw new ApiError(
                cleanText(
                    error?.message ||
                        fallback,
                    220
                ),
                response.status,
                cleanText(
                    error?.code || "",
                    60
                )
            );
        }

        return payload &&
            Object.prototype.hasOwnProperty.call(
                payload,
                "data"
            )
            ? payload.data
            : payload;
    } catch (error) {
        if (error instanceof ApiError) {
            throw error;
        }

        if (error.name === "AbortError") {
            throw new ApiError(
                "Запрос отменён или превысил время ожидания."
            );
        }

        throw new ApiError(API_ERROR);
    } finally {
        window.clearTimeout(timeout);

        if (options.signal) {
            options.signal.removeEventListener(
                "abort",
                abort
            );
        }
    }
}

function readApiError(
    error,
    fallback = "Операция не выполнена."
) {
    return error instanceof ApiError
        ? error.message
        : fallback;
}

let sessionRestoreController;

function setSession(user) {
    if (!isPositiveID(user?.id)) {
        throw new Error(
            "Некорректный ответ авторизации."
        );
    }

    sessionRestoreController?.abort();
    state.user = {
        id: Number(user.id),
        display_name: cleanText(user.display_name, 50),
        avatar_url: cleanText(user.avatar_url || "", 200),
    };

    storeUserCache(state.user);
    renderHeader();
}

function signOut(notify = true) {
    const wasSignedIn = isSignedIn();

    sessionRestoreController?.abort();
    state.user = null;
    state.favorites.clear();
    state.marks.clear();
    storeUserCache(null);
    renderHeader();
    emit("logout");

    if (wasSignedIn) {
        api("/api/v1/auth/logout", { method: "POST", auth: false }).catch(() => {});
    }

    if (notify) {
        showToast(
            "Вы вышли из аккаунта.",
            "success"
        );
    }
}

// Восстанавливает сессию из куки при загрузке страницы.
async function restoreSession() {
    sessionRestoreController?.abort();
    const controller = new AbortController();
    sessionRestoreController = controller;

    try {
        const me = await api("/api/v1/me", { signal: controller.signal });
        if (controller.signal.aborted) {
            return;
        }
        setSession(me);
        emit("session", { user: state.user });
        refreshSocialState();
    } catch {
        if (!controller.signal.aborted && state.user) {
            state.user = null;
            storeUserCache(null);
            renderHeader();
        }
    } finally {
        if (sessionRestoreController === controller) {
            sessionRestoreController = undefined;
        }
    }
}

function requireAuth() {
    if (isSignedIn()) {
        return true;
    }

    showToast(
        "Для этого действия нужно войти в аккаунт.",
        "error"
    );

    openAuthModal("login");

    return false;
}

function renderHeader() {
    const authButton =
        $("#auth-button");

    if (!authButton) {
        return;
    }

    authButton.textContent =
        state.user
            ? cleanText(
                  state.user.display_name ||
                      "Профиль",
                  20
              )
            : "Войти";

    authButton.onclick = () =>
        state.user
            ? openPublicProfile(state.user.id)
            : openAuthModal("login");

    const settings = $("#settings-button");
    if (settings) {
        settings.hidden = !state.user;
        if (currentRoute().kind === "profile") {
            settings.setAttribute("aria-current", "page");
        } else {
            settings.removeAttribute("aria-current");
        }
    }

    const { kind: route, id } = currentRoute();
    const mobileProfile = $("#mobile-profile");
    if (mobileProfile) {
        mobileProfile.setAttribute("href", state.user ? `#/user/${state.user.id}` : "#/profile");
    }

    document
        .querySelectorAll("[data-nav]")
        .forEach((link) => {
            const userLink = link.dataset.nav === "user";
            const active = userLink
                ? Boolean(state.user && route === "user" && id === state.user.id)
                : link.dataset.nav === route ||
                    (route === "collection" && link.dataset.nav === "collections") ||
                    (route === "profile" && link.dataset.nav === "favorites") ||
                    (route === "movie" && link.dataset.nav === "catalog");
            link.classList.toggle("active", active);
            if (active) {
                const currentPage =
                    link.dataset.nav === route ||
                    (route === "collection" && link.dataset.nav === "collections");
                link.setAttribute("aria-current", currentPage ? "page" : "location");
            } else {
                link.removeAttribute("aria-current");
            }
        });
}

function applyTheme(theme) {
    state.theme =
        theme === "light"
            ? "light"
            : "dark";

    document.documentElement.dataset.theme =
        state.theme;

    localStorage.setItem(
        "treviewer.theme",
        state.theme
    );

    const toggle =
        $("#theme-toggle");

    if (toggle) {
        const label = state.theme === "dark"
            ? "Включить светлую тему"
            : "Включить тёмную тему";
        toggle.setAttribute("aria-label", label);
        toggle.title = label;
    }
}

// Маршруты с id: #/movie/258687, #/user/4, #/messages/4.
const ID_ROUTES = [
    [/^#\/movie\/(\d+)(\/watch)?$/, "movie"],
    [/^#\/user\/(\d+)$/, "user"],
    [/^#\/messages\/(\d+)$/, "messages"],
];

const COLLECTION_ROUTES = [
    /^#\/collections\/([^/?#]+)\/?$/,
    /^#\/collection\/([^/?#]+)\/?$/,
];

const STATIC_ROUTES = {
    "#/favorites": "favorites",
    "#/friends": "friends",
    "#/profile": "profile",
    "#/messages": "messages",
    "#/collections": "collections",
};

function currentRoute() {
    const hash =
        decodeURIComponent(
            location.hash || "#/"
        );

    for (const pattern of COLLECTION_ROUTES) {
        const match = pattern.exec(hash);

        if (match) {
            const value = cleanText(match[1], MAX_CHIP_LENGTH);
            const genre =
                COLLECTION_GENRES.find(
                    (item) => GENRE_SLUGS[item] === value.toLowerCase()
                ) || value;

            return { kind: "collection", genre };
        }
    }

    if (hash.startsWith("#/collections?")) {
        const params = new URLSearchParams(hash.slice(hash.indexOf("?") + 1));
        const value = cleanText(params.get("genre") || "", MAX_CHIP_LENGTH);
        const genre =
            COLLECTION_GENRES.find(
                (item) => GENRE_SLUGS[item] === value.toLowerCase()
            ) || value;

        if (genre) {
            return { kind: "collection", genre };
        }
    }

    for (const [pattern, kind] of ID_ROUTES) {
        const match = pattern.exec(hash);

        if (match && isPositiveID(match[1])) {
            return { kind, id: Number(match[1]), ...(match[2] ? { watch: true } : {}) };
        }
    }

    return { kind: STATIC_ROUTES[hash] || "catalog" };
}

const ROUTE_TITLES = {
    movie: "Фильм — treviewer",
    favorites: "Моё кино — treviewer",
    friends: "Друзья — treviewer",
    profile: "Профиль — treviewer",
    user: "Профиль — treviewer",
    messages: "Сообщения — treviewer",
    collections: "Подборки — treviewer",
};

function titleForRoute(route) {
    if (route.kind === "collection") {
        return `Подборка «${cleanText(route.genre, MAX_CHIP_LENGTH)}» — treviewer`;
    }

    return ROUTE_TITLES[route.kind] || "treviewer";
}

async function navigate() {
    const route = currentRoute();

    document.title = titleForRoute(route);

    /*
     * При уходе из каталога отменяем только старый
     * каталоговый запрос и debounce.
     */
    if (route.kind !== "catalog") {
        closeCatalogPreview();
        if (state.searchAbort) {
            state.searchAbort.abort();
            state.searchAbort = null;
        }

        window.clearTimeout(state.searchTimer);
        state.searchTimer = null;
    }

    /*
     * Поздний ответ подборки не должен перерисовать другой
     * жанр или сетку жанров. Запрос текущего жанра отменит
     * сам renderCollection().
     */
    if (route.kind !== "collection") {
        cancelCollectionRequest();
    }

    renderHeader();

    if (route.kind === "collections") {
        return renderCollections();
    }

    if (route.kind === "collection") {
        return renderCollection(route.genre);
    }

    if (route.kind === "movie") {
        return renderMovie(route.id);
    }

    if (route.kind === "favorites" || route.kind === "friends") {
        state.accountTab = route.kind;
        return renderAccount();
    }

    if (route.kind === "profile") {
        state.accountTab = "profile";
        return renderAccount();
    }

    if (route.kind === "user" && ext.profile) {
        return ext.profile.renderUser(route.id);
    }

    if (route.kind === "messages" && ext.messenger) {
        return ext.messenger.renderMessages(route.id || 0);
    }

    /*
     * #/
     *
     * Каждый раз, когда мы приходим сюда:
     *
     * фильм -> каталог
     * профиль -> каталог
     * избранное -> каталог
     *
     * renderCatalog() заново создаёт DOM
     * и ОБЯЗАТЕЛЬНО вызывает searchMovies().
     */
    return renderCatalog();
}

const SVG_NS = "http://www.w3.org/2000/svg";

function svgNode(tag, attrs = {}) {
    const element =
        document.createElementNS(SVG_NS, tag);

    Object.entries(attrs).forEach(
        ([name, value]) =>
            element.setAttribute(name, String(value))
    );

    return element;
}

function lineIcon(path) {
    const icon = svgNode("svg", {
        class: "line-icon",
        viewBox: "0 0 24 24",
        "aria-hidden": "true",
        focusable: "false",
    });
    icon.append(svgNode("path", { d: path }));
    return icon;
}

function createLogo(variant) {
    return node("span", { className: `tv-logo tv-logo-${variant}`, attrs: { "aria-hidden": "true" } });
}

function reducedMotion() {
    return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function focusCatalogHeading() {
    const heading = $("#catalog-title");
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView?.({
        behavior: reducedMotion()
            ? "instant"
            : "smooth",
        block: "start",
    });
}

function createCatalogSearch(filterTrigger) {
    const searchPanel =
        node("form", {
            className: "search-panel",
            attrs: { role: "search" },

            on: {
                submit: (event) => {
                    event.preventDefault();

                    state.filters.page = 1;

                    window.clearTimeout(
                        state.searchTimer
                    );

                    searchMovies();

                    focusCatalogHeading();
                },
            },
        });

    const input =
        node("input", {
            id: "hero-search",

            type: "search",

            value:
                state.filters.query,

            placeholder:
                "Фильм или сериал",

            attrs: {
                autocomplete: "off",

                maxlength:
                    MAX_QUERY_LENGTH,

                "aria-label":
                    "Поиск фильма",
            },

            on: {
                input: (event) => {
                    /*
                     * НЕ trim().
                     *
                     * Иначе пользователь не может
                     * нормально поставить пробел.
                     */
                    state.filters.query =
                        cleanSearchInput(
                            event.target.value
                        );

                    state.filters.page = 1;

                    /*
                     * Возвращаем именно очищенное
                     * от control chars значение.
                     *
                     * Пробелы сохраняются.
                     */
                    event.target.value =
                        state.filters.query;

                    window.clearTimeout(
                        state.searchTimer
                    );

                    state.searchTimer =
                        window.setTimeout(
                            () => {
                                searchMovies();
                            },
                            CONFIG.searchDebounceMs
                        );
                },
            },
        });

    searchPanel.append(
        node(
            "div",
            {
                className:
                    "search-wrap",
            },
            [
                lineIcon("M15 15l4 4M16 11a5 5 0 1 1-10 0 5 5 0 0 1 10 0Z"),
                input,
                button(lineIcon("M5 12h14m-5-5 5 5-5 5"), "search-submit", null, {
                    attrs: { type: "submit", "aria-label": "Найти", title: "Найти" },
                }),
            ]
        )
    );

    searchPanel.append(filterTrigger);
    return searchPanel;
}

function createFilters() {
    const panel =
        node("aside", {
            className:
                "filter-panel panel",

            id: "filter-panel",

            attrs: {
                "aria-label":
                    "Фильтры каталога",
            },
        });

    const addGroup =
        (label, content) =>
            panel.append(
                node(
                    "fieldset",
                    {
                        className:
                            "filter-group",
                    },
                    [
                        node("legend", {
                            text: label,
                        }),

                        content,
                    ]
                )
            );

    const maxYear =
        new Date().getFullYear() + 2;

    const yearFrom =
        filterInput("yearFrom", "От", { min: 1888, max: maxYear });

    const yearTo =
        filterInput("yearTo", "До", { min: 1888, max: maxYear });

    addGroup(
        "Год выпуска",
        node(
            "div",
            {
                className: "range",
            },
            [
                yearFrom,
                yearTo,
            ]
        )
    );

    const ratingFrom =
        filterInput("ratingFrom", "От", { min: 0, max: 10, step: "0.1" });

    const ratingTo =
        filterInput("ratingTo", "До", { min: 0, max: 10, step: "0.1" });

    addGroup(
        "Рейтинг Кинопоиска",
        node(
            "div",
            {
                className: "range",
            },
            [
                ratingFrom,
                ratingTo,
            ]
        )
    );

    const type =
        node("select", {
            attrs: { "aria-label": "Тип" },
            value:
                state.filters.type,

            on: {
                change: (e) => {
                    state.filters.type =
                        e.target.value;
                },
            },
        });

    [
        ["", "Любой тип"],
        ["movie", "Фильм"],
        ["tv-series", "Сериал"],
        ["cartoon", "Мультфильм"],
        [
            "animated-series",
            "Мультсериал",
        ],
        ["anime", "Аниме"],
    ].forEach(
        ([value, text]) => {
            type.append(
                node("option", {
                    value,
                    text,

                    attrs:
                        value ===
                        state.filters.type
                            ? {
                                  selected:
                                      "selected",
                              }
                            : undefined,
                })
            );
        }
    );

    addGroup(
        "Тип",
        type
    );

    const sort =
        node("select", {
            attrs: { "aria-label": "Сортировка" },
            value:
                state.filters.sort,

            on: {
                change: (e) => {
                    state.filters.sort =
                        e.target.value;
                },
            },
        });

    [
        [
            "rating_desc",
            "Рейтинг: выше",
        ],
        [
            "rating_asc",
            "Рейтинг: ниже",
        ],
        [
            "year_desc",
            "Сначала новинки",
        ],
        [
            "year_asc",
            "Сначала старые",
        ],
        [
            "votes_desc",
            "Больше оценок",
        ],
    ].forEach(
        ([value, text]) => {
            sort.append(
                node("option", {
                    value,
                    text,

                    attrs:
                        value ===
                        state.filters.sort
                            ? {
                                  selected:
                                      "selected",
                              }
                            : undefined,
                })
            );
        }
    );

    addGroup(
        "Сортировка",
        sort
    );

    addGroup(
        "Жанры",
        chipsSelect(
            "genre",
            "Выберите жанр",
            CONFIG.filterOptions.genres
        )
    );

    addGroup(
        "Страны",
        chipsSelect(
            "country",
            "Выберите страну",
            CONFIG.filterOptions.countries
        )
    );

    panel.append(
        node(
            "div",
            {
                className:
                    "filter-actions",
            },
            [
                button(
                    "Применить",
                    "primary compact",
                    () => {
                        state.filters.page = 1;
                        searchMovies();
                    }
                ),

                button(
                    "Сбросить",
                    "subtle compact",
                    () => {
                        resetFilters();
                        renderCatalog(true);
                    }
                ),
            ]
        )
    );

    return panel;
}

// Числовое поле фильтра, привязанное к state.filters[key].
function filterInput(key, label, { min, max, step = 1 }) {
    return node("input", {
        type: "number",

        value: state.filters[key],

        placeholder: label,

        attrs: {
            min,
            max,
            step,
            "aria-label": label,
        },

        on: {
            change: (e) => {
                state.filters[key] =
                    cleanNumericInput(
                        e.target.value,
                        min,
                        max,
                        step
                    );
            },
        },
    });
}

function cleanNumericInput(
    value,
    min,
    max,
    step
) {
    if (
        String(value).trim() === ""
    ) {
        return "";
    }

    const number =
        Number(value);

    if (
        !Number.isFinite(number) ||
        number < min ||
        number > max
    ) {
        return "";
    }

    return step
        ? String(
              Math.round(
                  number /
                      Number(step)
              ) *
                  Number(step)
          )
        : String(
              Math.trunc(number)
          );
}

function chipsSelect(
    key,
    placeholder,
    values
) {
    const wrapper =
        node("div");

    const chips =
        node("div", {
            className: "chips",
        });

    const renderChips = () => {
        clear(chips);

        state.filters[key].forEach(
            (value) => {
                const remove =
                    node("button", {
                        type: "button",
                        text: "×",

                        attrs: {
                            "aria-label":
                                `Удалить «${value}»`,
                        },

                        on: {
                            click: () => {
                                state.filters[key] =
                                    state.filters[
                                        key
                                    ].filter(
                                        (item) =>
                                            item !==
                                            value
                                    );

                                renderChips();
                            },
                        },
                    });

                chips.append(
                    node(
                        "span",
                        {
                            className:
                                "chip",
                        },
                        [
                            node("span", {
                                text: value,
                            }),

                            remove,
                        ]
                    )
                );
            }
        );
    };

    const input =
        node("select", {
            attrs: {
                "aria-label":
                    placeholder,
            },
        });

    input.append(
        node("option", {
            value: "",
            text: placeholder,
        })
    );

    values.forEach(
        (value) =>
            input.append(
                node("option", {
                    value,
                    text: value,
                })
            )
    );

    const add = () => {
        const value =
            values.includes(
                input.value
            )
                ? input.value
                : "";

        if (!value) {
            return;
        }

        if (
            state.filters[key]
                .length >= 20
        ) {
            return showToast(
                "Можно указать до 20 значений в этом фильтре.",
                "error"
            );
        }

        if (
            !state.filters[key]
                .includes(value)
        ) {
            state.filters[key].push(
                value
            );
        }

        input.value = "";

        renderChips();
    };

    input.addEventListener(
        "change",
        add
    );

    wrapper.append(
        chips,

        node(
            "div",
            {
                className:
                    "filter-add",
            },
            [input]
        )
    );

    renderChips();

    return wrapper;
}

function resetFilters() {
    state.filters = {
        query: "",
        page: 1,
        limit: state.filters.limit,

        yearFrom: "",
        yearTo: "",

        ratingFrom: "",
        ratingTo: "",

        type: "",

        sort: "rating_desc",

        genre: [],
        country: [],
    };
}

// ---------- Подборки по жанрам ----------

function genreSlug(genre, index = 0) {
    return GENRE_SLUGS[genre] || `genre-${index}`;
}

function collectionHash(genre) {
    return `#/collections/${encodeURIComponent(genre)}`;
}

function cancelCollectionRequest() {
    state.collectionRequestId += 1;

    if (state.collectionAbort) {
        state.collectionAbort.abort();
        state.collectionAbort = null;
    }
}

function isCollectionView(genre, requestId) {
    const route = currentRoute();

    return (
        state.collectionRequestId === requestId &&
        route.kind === "collection" &&
        route.genre === genre &&
        Boolean($("#movie-grid"))
    );
}

function setCollectionStatus(text) {
    ["#result-count", "#collection-count"].forEach((selector) => {
        const target = $(selector);

        if (target) {
            target.textContent = text;
        }
    });
}

/*
 * У каждой кнопки жанра свой оттенок, форма и характер движения.
 * Анимации запускаются только на наведение/фокус и не делают запросов.
 */
function decorateGenreTile(tile, genre, index) {
    const hue = Math.round((index * 137.508 + 16) % 360);
    const secondHue = (hue + 38 + (index % 3) * 24) % 360;
    const accent = `hsl(${hue} 82% 68%)`;
    const radius = 14 + (index % 5) * 4;

    tile.style.setProperty("--genre-hue", String(hue));
    tile.style.setProperty("--genre-accent", accent);
    tile.style.setProperty("--genre-secondary", `hsl(${secondHue} 70% 46%)`);
    tile.style.setProperty("--genre-radius", `${radius}px`);
    tile.style.background =
        `radial-gradient(circle at 82% 18%, hsl(${hue} 92% 74% / .34), transparent 34%), ` +
        `linear-gradient(135deg, hsl(${hue} 64% 34%), hsl(${secondHue} 72% 18%))`;
    tile.style.borderStyle = "solid";
    tile.style.borderWidth = "1px";
    tile.style.borderColor = `hsl(${hue} 70% 58% / .65)`;
    tile.style.color = "#ffffff";
    tile.style.borderRadius = `${radius}px`;
    tile.style.display = "flex";
    tile.style.alignItems = "flex-end";
    tile.style.minHeight = `${130 + (index % 4) * 14}px`;
    tile.style.padding = "22px";
    tile.style.fontSize = "clamp(1.05rem, 1.6vw, 1.55rem)";
    tile.style.fontWeight = "650";
    tile.style.letterSpacing = ".01em";
    tile.style.textAlign = "left";
    tile.style.cursor = "pointer";
    tile.style.position = "relative";
    tile.style.overflow = "hidden";
    tile.style.transition =
        "transform .38s cubic-bezier(.2, .75, .25, 1), box-shadow .38s ease";
    tile.dataset.accent = accent;

    const move = () => {
        if (reducedMotion()) {
            return;
        }

        tile.classList.add("is-hovered");
        tile.style.transform = "translateY(-7px) scale(1.045) rotate(-0.35deg)";
        tile.style.boxShadow =
            `0 22px 55px hsl(${hue} 70% 8% / .58), ` +
            `0 0 0 1px hsl(${hue} 90% 72% / .45)`;
        tile.style.zIndex = "2";

        if (typeof tile.animate === "function") {
            tile.animate(
                [
                    { transform: "translateY(0) scale(1) rotate(0deg)" },
                    { transform: "translateY(-13px) scale(1.07) rotate(0.8deg)" },
                    { transform: "translateY(-7px) scale(1.045) rotate(-0.35deg)" },
                ],
                {
                    duration: 560,
                    easing: "cubic-bezier(.22, 1.07, .36, 1)",
                }
            );
        }
    };

    const rest = () => {
        tile.classList.remove("is-hovered");
        tile.style.transform = "";
        tile.style.boxShadow = "";
        tile.style.zIndex = "";
    };

    tile.addEventListener("mouseenter", move);
    tile.addEventListener("pointerenter", move);
    tile.addEventListener("mouseover", (event) => {
        if (!tile.contains(event.relatedTarget)) {
            move();
        }
    });
    tile.addEventListener("focus", move);
    tile.addEventListener("mouseleave", rest);
    tile.addEventListener("pointerleave", rest);
    tile.addEventListener("mouseout", (event) => {
        if (!tile.contains(event.relatedTarget)) {
            rest();
        }
    });
    tile.addEventListener("blur", rest);
}

function createCollectionAmbient(genre, index = 0) {
    const hue = Math.round((index * 137.508 + 16) % 360);
    const ambient = node("div", {
        className: "collection-ambient",
        attrs: { "aria-hidden": "true" },
    });

    ambient.style.position = "fixed";
    ambient.style.inset = "-18%";
    ambient.style.zIndex = "-1";
    ambient.style.pointerEvents = "none";
    ambient.style.background =
        `radial-gradient(circle at 20% 24%, hsl(${hue} 85% 56% / .24), transparent 36%), ` +
        `radial-gradient(circle at 78% 62%, hsl(${(hue + 64) % 360} 78% 48% / .20), transparent 42%), ` +
        `radial-gradient(circle at 52% 92%, hsl(${(hue + 128) % 360} 72% 44% / .13), transparent 46%)`;

    if (!reducedMotion() && typeof ambient.animate === "function") {
        ambient.animate(
            [
                { transform: "translate3d(-3%, -2%, 0) scale(1.04) rotate(0deg)" },
                { transform: "translate3d(3%, 2%, 0) scale(1.12) rotate(2deg)" },
                { transform: "translate3d(-2%, 3%, 0) scale(1.06) rotate(-1.5deg)" },
            ],
            {
                duration: 22000 + (index % 5) * 1200,
                iterations: Infinity,
                direction: "alternate",
                easing: "ease-in-out",
            }
        );
    }

    return ambient;
}

function renderCollections() {
    cancelCollectionRequest();
    closeCatalogPreview();
    window.clearTimeout(state.searchTimer);
    state.searchTimer = null;

    const page = node("section", {
        className: "collections-page",
        attrs: { "aria-labelledby": "collections-title" },
    });

    const grid = node("div", {
        className: "genre-grid collections-grid",
        id: "collections-grid",
        attrs: {
            "aria-label": "Жанровые подборки",
        },
    });

    grid.style.display = "grid";
    grid.style.gridTemplateColumns = "repeat(auto-fit, minmax(170px, 1fr))";
    grid.style.gap = "18px";
    grid.style.marginTop = "24px";

    COLLECTION_GENRES.forEach((genre, index) => {
        const slug = genreSlug(genre, index);
        const tile = node(
            "button",
            {
                type: "button",
                title: `Подборка «${genre}»`,
                className:
                    `genre-button genre-card collection-genre genre-${slug} ` +
                    `genre-tile collection-card`,
                attrs: {
                    "data-genre": genre,
                    "data-genre-slug": slug,
                    "data-genre-index": String(index),
                    "aria-label": `Открыть подборку «${genre}»`,
                },
            },
            [
                node("span", {
                    className: "genre-card-title",
                    text: genre,
                }),
                node("span", {
                    className: "genre-card-mark",
                    attrs: { "aria-hidden": "true" },
                }),
            ]
        );

        decorateGenreTile(tile, genre, index);

        tile.addEventListener("click", () => {
            const next = collectionHash(genre);

            if (location.hash !== next) {
                location.hash = next;
            }
        });

        grid.append(tile);
    });

    page.append(
        node("p", {
            className: "eyebrow",
            text: "Коллекции",
        }),
        node("h1", {
            id: "collections-title",
            text: "Подборки",
            attrs: { tabindex: "-1" },
        }),
        node("p", {
            className: "muted collection-intro",
            text:
                "Выберите жанр — покажем до 100 фильмов с 1990 года, " +
                "отсортированных по рейтингу Кинопоиска.",
        }),
        grid
    );

    setMain(page);

    return page;
}

function buildCollectionParams(genre) {
    // The collection endpoint applies the 1990/rating filters and the 100-title
    // cap on the server. Only the selected genre is part of the public contract.
    // encodeURIComponent keeps spaces as %20 instead of the "+" produced by
    // URLSearchParams, so the query matches the API contract exactly.
    return `genre=${encodeURIComponent(genre)}`;
}

async function fetchCollection(genre, signal) {
    const params = buildCollectionParams(genre);

    return api(`/api/v1/movies/collections?${params}`, {
        signal,
        auth: false,
    });
}

function normalizeCollectionMovies(result) {
    const docs = Array.isArray(result?.docs)
        ? result.docs
        : Array.isArray(result?.movies)
        ? result.movies
        : Array.isArray(result?.items)
        ? result.items
        : Array.isArray(result)
        ? result
        : [];

    const seen = new Set();
    const movies = [];

    for (const movie of docs) {
        const id = Number(movie?.id);

        if (!isPositiveID(id) || seen.has(id)) {
            continue;
        }

        seen.add(id);
        movies.push(movie);

        if (movies.length >= COLLECTION_LIMIT) {
            break;
        }
    }

    return movies;
}

function renderCollectionResults(result) {
    const grid = $("#movie-grid");

    if (!grid) {
        return;
    }

    const movies = normalizeCollectionMovies(result);

    clear(grid);

    if (!movies.length) {
        grid.append(
            node("div", {
                className: "empty",
                text:
                    "В этой подборке пока нет фильмов. " +
                    "Ничего не найдено — попробуйте выбрать другой жанр.",
            })
        );
    } else {
        for (const movie of movies) {
            grid.append(
                createMovieCard(movie, {
                    urls: posterUrls(movie),
                })
            );
        }
    }

    setCollectionStatus(
        movies.length
            ? `${formatNumber(movies.length)} ${pluralFilms(movies.length)}`
            : "Нет фильмов"
    );
}

function renderCollectionError(error, genre) {
    const grid = $("#movie-grid");

    if (!grid) {
        return;
    }

    clear(grid);
    grid.append(
        node("div", {
            className: "error-state",
            text: readApiError(error, "Не удалось загрузить подборку."),
        }),
        button(
            "Попробовать снова",
            "primary compact",
            () => renderCollection(genre)
        )
    );

    setCollectionStatus("Ошибка загрузки");
}

async function loadCollection(genre, controller, requestId) {
    try {
        const result = await fetchCollection(genre, controller.signal);

        if (
            controller.signal.aborted ||
            !isCollectionView(genre, requestId)
        ) {
            return;
        }

        renderCollectionResults(result);
    } catch (error) {
        if (
            controller.signal.aborted ||
            !isCollectionView(genre, requestId)
        ) {
            return;
        }

        renderCollectionError(error, genre);
    } finally {
        if (state.collectionAbort === controller) {
            state.collectionAbort = null;
        }
    }
}

function renderCollection(rawGenre) {
    const genre = cleanText(rawGenre, MAX_CHIP_LENGTH);
    const supported = COLLECTION_GENRE_SET.has(genre);
    const index = Math.max(0, COLLECTION_GENRES.indexOf(genre));

    cancelCollectionRequest();
    closeCatalogPreview();
    window.clearTimeout(state.searchTimer);
    state.searchTimer = null;

    if (state.searchAbort) {
        state.searchAbort.abort();
        state.searchAbort = null;
    }

    const requestId = state.collectionRequestId;
    const controller = new AbortController();
    state.collectionAbort = controller;

    const page = node("section", {
        className:
            `collection-page genre-${genreSlug(genre, index)} ` +
            `collection-${genreSlug(genre, index)}`,
        attrs: { "aria-labelledby": "collection-title" },
    });

    const statusText = supported ? "Загрузка…" : "Жанр не найден";

    const grid = node("div", {
        className:
            `movie-grid collection-movies view-${state.catalogView}`,
        id: "movie-grid",
        attrs: { "data-genre": genre },
    });

    if (supported) {
        grid.append(...createSkeletons(10));
    }

    const results = node(
        "div",
        {
            className: "collection-results",
            id: "collection-grid",
        },
        grid
    );

    const back = node("a", {
        className: "back-link collection-back",
        href: "#/collections",
        text: "← Все подборки",
    });

    back.addEventListener("click", (event) => {
        event.preventDefault();

        if (location.hash !== "#/collections") {
            location.hash = "#/collections";
        } else {
            renderCollections();
        }
    });

    page.append(
        createCollectionAmbient(genre, index),
        back,
        node("div", {
            className: "collection-heading",
        }, [
            node("p", {
                className: "eyebrow",
                text: "Подборка по жанру",
            }),
            node("h1", {
                id: "collection-title",
                text: `Подборка: ${genre || "жанр"}`,
                attrs: { tabindex: "-1" },
            }),
        ]),
        node("div", {
            className: "results-head collection-results-head",
        }, [
            node("span", {
                id: "result-count",
                text: statusText,
                attrs: { role: "status" },
            }),
            node("span", {
                id: "collection-count",
                className: "visually-hidden",
                text: statusText,
                attrs: { role: "status" },
            }),
        ]),
        results
    );

    setMain(page);

    if (!supported) {
        controller.abort();
        state.collectionAbort = null;

        clear(grid);
        grid.append(
            node("div", {
                className: "error-state",
                text: `Жанр «${genre || "неизвестный"}» не найден.`,
            })
        );

        return page;
    }

    return loadCollection(genre, controller, requestId);
}

/*
 * Каталог.
 *
 * Ключевой момент:
 *
 * мы сначала создаём DOM каталога,
 * затем устанавливаем его в main,
 * затем на следующем animation frame
 * запускаем поиск.
 *
 * Это исключает ситуацию, когда
 * searchMovies() вызывается раньше,
 * чем #movie-grid реально появился.
 */
async function renderCatalog(filtersOpen = false) {
    closeCatalogPreview();
    state.catalogCache = null;
    /*
     * Если от предыдущего каталога остался debounce,
     * он больше не должен запускать старый поиск.
     */
    window.clearTimeout(state.searchTimer);
    state.searchTimer = null;

    /*
     * Отменяем предыдущий HTTP-запрос.
     */
    if (state.searchAbort) {
        state.searchAbort.abort();
        state.searchAbort = null;
    }

    const page = node("div");

    const results = node("section", {
        attrs: { "aria-labelledby": "catalog-title" },
    });

    const filters = createFilters();
    const disclosure = node("div", {
        className: `filter-disclosure${filtersOpen ? " open" : ""}`,
    }, node("div", { className: "filter-disclosure-body" }, filters));
    filters.inert = !filtersOpen;
    const filterTrigger = button(
        [lineIcon("M5 8h14M5 16h14M9 5v6m6 2v6"), node("span", { className: "filter-trigger-label", text: "Фильтры" }),
            lineIcon("m7 10 5 5 5-5")],
        "subtle filter-trigger",
        () => {
            const open = disclosure.classList.toggle("open");
            filters.inert = !open;
            filterTrigger.setAttribute("aria-expanded", String(open));
        },
        { attrs: { "aria-label": "Фильтры", "aria-controls": filters.id, "aria-expanded": String(filtersOpen) } }
    );

    const grid = node("div", {
        className: `movie-grid catalog-movies view-${state.catalogView}`,
        id: "movie-grid",
    }, createSkeletons(10));

    results.append(
        node(
            "div",
            {
                className: "results-head catalog-results-head",
            },
            [
                node("span", {
                    id: "result-count",
                    text: "Загрузка…",
                    attrs: { role: "status" },
                }),
                node("div", { className: "catalog-controls" }, [
                    createCatalogPageSize(), createCatalogViewToggle(grid),
                ]),
            ]
        ),

        grid,

        node("div", {
            className: "pagination",
            id: "pagination",
        })
    );

    page.append(
        createCatalogSearch(filterTrigger),
        disclosure,
        node("div", { className: "catalog-heading" },
            node("h1", { id: "catalog-title", text: "Каталог", attrs: { tabindex: "-1" } })),
        results
    );

    /*
     * Сначала гарантированно вставляем каталог в DOM.
     */
    setMain(page);

    /*
     * Проверка API не должна влиять на загрузку каталога.
     * Запускаем её параллельно.
     */
    checkHealth();

    /*
     * И самое главное:
     * запрос каталога запускается БЕЗ проверок маршрута.
     */
    await searchMovies();
}

function createCatalogPageSize() {
    const currentIndex = () => CATALOG_PAGE_SIZES.indexOf(state.filters.limit);
    const select = node("select", {
        attrs: { "aria-label": "Фильмов на странице" },
        on: { change: (event) => changeSize(Number(event.target.value)) },
    }, CATALOG_PAGE_SIZES.map((size) => node("option", { value: size, text: size })));
    const previous = button(lineIcon("m14 6-6 6 6 6"), "page-step", () => step(-1),
        { attrs: { "aria-label": "Меньше фильмов на странице" } });
    const next = button(lineIcon("m10 6 6 6-6 6"), "page-step", () => step(1),
        { attrs: { "aria-label": "Больше фильмов на странице" } });
    const status = node("span", { className: "visually-hidden", attrs: { role: "status" } });
    const stepper = node("div", {
        className: "page-size-stepper",
        attrs: { role: "group", "aria-label": "Фильмов на странице" },
    }, [
        previous,
        node("div", { className: "page-size-window", attrs: { "aria-hidden": "true" } },
            node("div", { className: "page-size-track" },
                CATALOG_PAGE_SIZES.map((size) => node("span", { text: size })))),
        next, status,
    ]);

    function updateControls() {
        const index = currentIndex();
        select.value = String(state.filters.limit);
        stepper.dataset.size = select.value;
        previous.disabled = index === 0;
        next.disabled = index === CATALOG_PAGE_SIZES.length - 1;
        status.textContent = `${state.filters.limit} фильмов на странице`;
    }

    function changeSize(size) {
        if (!CATALOG_PAGE_SIZES.includes(size) || size === state.filters.limit) {
            return;
        }
        state.filters.limit = size;
        state.filters.page = 1;
        updateControls();
        searchMovies();
    }

    function step(direction) {
        changeSize(CATALOG_PAGE_SIZES[currentIndex() + direction]);
    }

    updateControls();
    return node("div", { className: "page-size" }, [
        stepper,
        node("div", { className: "page-size-native" }, [select, lineIcon("m7 10 5 5 5-5")]),
    ]);
}

function createCatalogViewToggle(grid) {
    const group = node("div", {
        className: "view-toggle",
        attrs: { role: "group", "aria-label": "Вид каталога" },
    });

    const views = [
        ["grid", "Сетка", "M5 5h5v5H5zM14 5h5v5h-5zM5 14h5v5H5zM14 14h5v5h-5z"],
        ["list", "Список", "M9 6h10M9 12h10M9 18h10M5 6h.01M5 12h.01M5 18h.01"],
    ];

    for (const [view, label, icon] of views) {
        const control = button(lineIcon(icon), "view-button", () => {
            grid.classList.replace(`view-${state.catalogView}`, `view-${view}`);
            state.catalogView = view;
            positionCatalogPreview();
            localStorage.setItem("treviewer.catalogView", view);
            for (const option of group.children) {
                option.setAttribute("aria-pressed", String(option === control));
            }
        }, {
            title: label,
            attrs: {
                "aria-label": label,
                "aria-pressed": String(state.catalogView === view),
                "aria-controls": grid.id,
            },
        });
        group.append(control);
    }

    return group;
}

function createSkeletons(count) {
    return Array.from(
        { length: count },
        () =>
            node("div", {
                className:
                    "skeleton card",

                attrs: {
                    "aria-hidden":
                        "true",
                },
            })
    );
}

function filterNumber(value) {
    return value === "" ? 0 : Number(value);
}

function isValidYear(year) {
    return !year || (Number.isInteger(year) && year > 0);
}

function isValidRating(rating) {
    return Number.isFinite(rating) && rating >= 0 && rating <= 10;
}

function isOrderedRange(from, to) {
    return !from || !to || from <= to;
}

function validateSearchFilters() {
    const f = state.filters;

    const yearFrom = filterNumber(f.yearFrom);
    const yearTo = filterNumber(f.yearTo);
    const ratingFrom = filterNumber(f.ratingFrom);
    const ratingTo = filterNumber(f.ratingTo);

    const yearsValid =
        isValidYear(yearFrom) &&
        isValidYear(yearTo) &&
        isOrderedRange(yearFrom, yearTo);

    if (!yearsValid) {
        throw new ApiError("Проверьте диапазон годов.");
    }

    const ratingsValid =
        isValidRating(ratingFrom) &&
        isValidRating(ratingTo) &&
        isOrderedRange(ratingFrom, ratingTo);

    if (!ratingsValid) {
        throw new ApiError("Проверьте диапазон рейтинга от 0 до 10.");
    }
}

// Параметры поиска: при текстовом запросе Кинопоиск игнорирует фильтры, поэтому шлём только query.
const SEARCH_FILTER_PARAMS = [
    ["yearFrom", "year_from"],
    ["yearTo", "year_to"],
    ["ratingFrom", "rating_from"],
    ["ratingTo", "rating_to"],
    ["type", "type"],
    ["sort", "sort"],
];

function buildSearchParams(filters) {
    const params = new URLSearchParams();
    const query = String(filters.query || "");

    if (query) {
        params.set("query", query);
    }

    params.set("page", String(filters.page));
    params.set("limit", String(filters.limit));

    if (query) {
        return params;
    }

    SEARCH_FILTER_PARAMS.forEach(([key, name]) => {
        if (filters[key]) {
            params.set(name, filters[key]);
        }
    });

    filters.genre.forEach((value) => params.append("genre", value));
    filters.country.forEach((value) => params.append("country", value));

    return params;
}

function isCatalogActive(force) {
    return force || currentRoute().kind === "catalog";
}

function renderSearchError(grid, error) {
    clear(grid);

    grid.append(
        node("div", {
            className: "error-state",
            text: readApiError(error, "Не удалось получить каталог."),
        })
    );

    const count = $("#result-count");

    if (count) {
        count.textContent = "Ошибка загрузки";
    }
}

function startSearchRequest(grid) {
    state.searchAbort?.abort();
    closeCatalogPreview();
    clear($("#pagination"));

    const controller = new AbortController();
    state.searchAbort = controller;

    clear(grid);
    grid.append(...createSkeletons(10));

    return controller;
}

async function searchMovies(force = false) {
    const grid = $("#movie-grid");

    if (!grid || !isCatalogActive(force)) {
        return;
    }

    try {
        validateSearchFilters();
    } catch (error) {
        showToast(readApiError(error), "error");
        return;
    }

    const controller = startSearchRequest(grid);
    try {
        const result = await fetchCatalogPage(state.filters, controller.signal);

        if (!controller.signal.aborted && isCatalogActive(force)) {
            renderSearchResults(result);
        }
    } catch (error) {
        if (!controller.signal.aborted) {
            renderSearchError(grid, error);
        }
    }
}

// The API accepts up to 50 films per request. Visible catalog pages are
// assembled incrementally from sequential 50-film batches in the order the
// provider returns them. Raw API totals are never exposed as an exact page count.
const API_SEARCH_BATCH_SIZE = 50;

function catalogCacheKey(filters) {
    return JSON.stringify([
        filters.query,
        filters.yearFrom,
        filters.yearTo,
        filters.ratingFrom,
        filters.ratingTo,
        filters.type,
        filters.sort,
        (filters.genre || []).slice().sort(),
        (filters.country || []).slice().sort(),
        filters.limit,
    ]);
}

function catalogCacheFor(filters) {
    const key = catalogCacheKey(filters);

    if (!state.catalogCache || state.catalogCache.key !== key) {
        state.catalogCache = {
            key,
            eligible: [],
            nextApiPage: 1,
            exhausted: false,
            total: null,
        };
    }

    return state.catalogCache;
}

function refreshCatalogAfterPosterError(movie, grid, total) {
    const cache = state.catalogCache;
    const cacheKey = catalogCacheKey(state.filters);

    if (!cache || cache.key !== cacheKey) {
        if (!grid.querySelector(".movie-card") && !grid.querySelector(".empty")) {
            grid.append(catalogEmptyState(total > 0));
        }
        return;
    }

    const index = cache.eligible.indexOf(movie);

    if (index === -1) {
        if (!grid.querySelector(".movie-card") && !grid.querySelector(".empty")) {
            grid.append(catalogEmptyState(total > 0));
        }
        return;
    }

    cache.eligible.splice(index, 1);

    const pageSize = state.filters.limit || CONFIG.pageSize;
    const lastEligiblePage = Math.max(1, Math.ceil(cache.eligible.length / pageSize));

    if (state.filters.page > lastEligiblePage) {
        state.filters.page = lastEligiblePage;
    }

    searchMovies();
}

async function fetchCatalogPage(filters, signal) {
    const { page, limit } = filters;
    const cache = catalogCacheFor(filters);

    const params = buildSearchParams(filters);
    const visibleStart = (page - 1) * limit;
    const visibleEnd = page * limit;

    // One extra eligible movie tells us whether a next visible page exists.
    const needed = visibleEnd + 1;

    while (!cache.exhausted && cache.eligible.length < needed) {
        params.set("limit", String(API_SEARCH_BATCH_SIZE));
        params.set("page", String(cache.nextApiPage));

        const batch = await api(
            `/api/v1/movies/search?${params}`,
            { signal, auth: false }
        );

        if (signal.aborted) {
            throw new Error("Aborted");
        }

        const docs = Array.isArray(batch?.docs) ? batch.docs : [];

        for (const movie of docs) {
            if (isCompleteCatalogMovie(movie)) {
                cache.eligible.push(movie);
            }
        }

        if (cache.total === null) {
            cache.total = Number(batch?.total) || 0;
        }

        const batchPage = Number(batch?.page) || cache.nextApiPage;
        const batchTotalPages = Number(batch?.total_pages);
        const likelyExhausted =
            batchTotalPages > 0
                ? batchPage >= batchTotalPages
                : docs.length < API_SEARCH_BATCH_SIZE;

        if (likelyExhausted) {
            cache.exhausted = true;
        } else {
            cache.nextApiPage += 1;
        }
    }

    return {
        docs: cache.eligible.slice(visibleStart, visibleEnd),
        total: cache.exhausted ? cache.eligible.length : null,
        page,
        total_pages: cache.exhausted
            ? Math.max(1, Math.ceil(cache.eligible.length / limit))
            : null,
        hasNext: cache.eligible.length > visibleEnd,
    };
}

function closeCatalogPreview(restoreFocus = false) {
    closingCatalogPanel?.remove();
    closingCatalogPanel = null;
    if (!catalogPreview) {
        return;
    }
    const { card, panel, controller } = catalogPreview;
    catalogPreview = null;
    controller.abort();
    card.setAttribute("aria-expanded", "false");
    card.removeAttribute("aria-controls");
    if (restoreFocus && card.isConnected) {
        card.focus({ preventScroll: true });
    }

    if (!restoreFocus || reducedMotion()) {
        panel.remove();
        return;
    }

    panel.inert = true;
    panel.classList.add("closing");
    const animations = panel.getAnimations?.() || [];
    if (!animations.length) {
        panel.remove();
        return;
    }
    closingCatalogPanel = panel;
    Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
        panel.remove();
        if (closingCatalogPanel === panel) {
            closingCatalogPanel = null;
        }
    });
}

function positionCatalogPreview() {
    if (!catalogPreview) {
        return;
    }
    const { card, panel } = catalogPreview;
    const grid = card.parentElement;
    const cards = [...grid.children].filter((child) => child !== panel);
    const columns = window.getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/).length;
    const rowEnd = (Math.floor(cards.indexOf(card) / columns) + 1) * columns;
    const next = cards[rowEnd] || null;
    if (panel.parentElement !== grid || panel.nextElementSibling !== next) {
        grid.insertBefore(panel, next);
    }
}

async function openCatalogPreview(card, movie) {
    const alreadyOpen = catalogPreview?.card === card;
    closeCatalogPreview(alreadyOpen);
    if (alreadyOpen) {
        return;
    }

    const id = Number(movie.id);
    const title = node("h2", {
        id: "film-preview-title",
        text: cleanText(movie.name || "Фильм", 150),
        attrs: { tabindex: "-1" },
    });
    const details = node("div", { className: "film-preview-details" });
    const panel = node("section", {
        id: "film-preview",
        className: "film-preview",
        attrs: { "aria-labelledby": title.id },
    }, node("div", { className: "film-preview-inner" }, [
        posterElement(movie, "film-preview-poster", false, { urls: posterUrls(movie) }),
        node("div", { className: "film-preview-copy" }, [
            title, details,
            node("div", { className: "film-preview-actions" }, [
                node("a", { className: "button primary", href: `#/movie/${id}/watch`, text: "Смотреть" }),
                node("a", { className: "button subtle", href: `#/movie/${id}`, text: "Подробнее" }),
            ]),
        ]),
        button("×", "film-preview-close", () => closeCatalogPreview(true),
            { attrs: { "aria-label": "Закрыть краткую карточку" } }),
    ]));
    const controller = new AbortController();
    catalogPreview = { card, panel, controller };
    card.setAttribute("aria-expanded", "true");
    card.setAttribute("aria-controls", panel.id);
    positionCatalogPreview();
    paintCatalogPreview(details, movie);
    title.focus({ preventScroll: true });
    const navigationHeight = $(".mobile-nav")?.offsetHeight || 0;
    const openingBottom = panel.getBoundingClientRect().top + panel.firstElementChild.scrollHeight;
    if (openingBottom > window.innerHeight - navigationHeight) {
        panel.scrollIntoView({ block: "start", behavior: reducedMotion() ? "instant" : "smooth" });
    }

    try {
        const full = await api(`/api/v1/movies/${id}`, { auth: false, signal: controller.signal });
        if (!controller.signal.aborted) {
            paintCatalogPreview(details, { ...movie, ...full }, movie);
        }
    } catch {
        // Keep the catalogue metadata and links if the detailed record is unavailable.
    }
}

function catalogDescription(movie) {
    return cleanText(movie?.short_description, 700) || cleanText(movie?.description, 700);
}

function paintCatalogPreview(target, movie, initial = movie) {
    const scores = [["КП", movie.rating?.kp], ["IMDb", movie.rating?.imdb]]
        .filter(([, value]) => Number(value) > 0)
        .map(([label, value]) => node("span", { className: "preview-score", text: `${label} ${Number(value).toFixed(1)}` }));
    const description = catalogDescription(movie) || catalogDescription(initial);
    target.replaceChildren(
        node("p", { className: "metadata", text: [movie.year, readableType(movie.type)].filter(Boolean).join(" · ") }),
        node("div", { className: "preview-scores" }, scores),
        node("p", { className: "description", text: description || "Описание пока недоступно." })
    );
}

function posterUrls(movie) {
    const urls = [];
    for (const value of [movie?.poster?.preview_url, movie?.poster?.url]) {
        const url = validHttpUrl(value);
        if (url && !urls.includes(url.href)) {
            urls.push(url.href);
        }
    }
    return urls;
}

function isCompleteCatalogMovie(movie) {
    return Boolean(
        cleanText(movie?.name, 120)
        && catalogDescription(movie)
        && posterUrls(movie).length
    );
}

function catalogEmptyState(serverHasResults) {
    return node("div", {
        className: "empty",
        text: serverHasResults
            ? "На этой странице нет фильмов с названием, описанием и постером."
            : "Ничего не найдено. Попробуйте изменить запрос или фильтры.",
    });
}

function renderSearchResults(
    result
) {
    const grid =
        $("#movie-grid");

    if (!grid) {
        return;
    }

    const docs =
        Array.isArray(
            result?.docs
        )
            ? result.docs
            : [];

    const total =
        Number(result?.total) || 0;

    const movies = docs.filter(isCompleteCatalogMovie);

    clear(grid);

    if (!movies.length) {
        grid.append(catalogEmptyState(total > 0));
    } else {
        for (const movie of movies) {
            const card = createMovieCard(movie, {
                urls: posterUrls(movie),
                onPosterError: () => {
                    if (!card.isConnected) {
                        return;
                    }
                    if (catalogPreview?.card === card) {
                        closeCatalogPreview();
                    }
                    card.remove();
                    refreshCatalogAfterPosterError(movie, grid, total);
                },
            });
            if (isPositiveID(movie?.id)) {
                card.setAttribute("aria-expanded", "false");
                card.addEventListener("click", (event) => {
                    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
                        return;
                    }
                    event.preventDefault();
                    openCatalogPreview(card, movie);
                });
            }
            grid.append(card);
        }
    }

    const count =
        $("#result-count");

    if (count) {
        count.textContent =
            result?.total === null || result?.total === undefined
                ? `На странице: ${movies.length}`
                : total > 0
                    ? `${formatNumber(total)} ${pluralFilms(total)}`
                    : "Нет результатов";
    }

    const page =
        Number(result?.page) ||
        state.filters.page;

    const rawPages =
        result?.total_pages;

    const pages =
        rawPages === null ||
        rawPages === undefined
            ? null
            : Number(rawPages);

    renderPagination(page, pages, {
        hasNext: result?.hasNext !== false,
    });
}

function renderPagination(
    page,
    pages,
    { hasNext = true } = {}
) {
    const target =
        $("#pagination");

    if (!target) {
        return;
    }

    clear(target);

    if (
        pages !== null &&
        (!Number.isFinite(pages) || pages <= 1)
    ) {
        return;
    }

    const showPageCount =
        Number.isFinite(pages) && pages > 1;

    const nextDisabled =
        !hasNext ||
        (showPageCount && page >= pages);

    target.append(
        button(
            "← Назад",
            "subtle compact",
            () => {
                if (page > 1) {
                    state.filters.page =
                        page - 1;

                    searchMovies();
                    focusCatalogHeading();
                }
            },
            {
                disabled:
                    page <= 1,
            }
        ),

        node("span", {
            text:
                showPageCount
                    ? `${page} / ${pages}`
                    : `${page}`,
        }),

        button(
            "Вперёд →",
            "subtle compact",
            () => {
                if (!nextDisabled) {
                    state.filters.page =
                        page + 1;

                    searchMovies();
                    focusCatalogHeading();
                }
            },
            {
                disabled:
                    nextDisabled,
            }
        )
    );
}

function posterElement(
    movie,
    className = "",
    decorative = false,
    { urls, onPosterError } = {}
) {
    const primary = urls ? null : validHttpUrl(movie?.poster?.preview_url || movie?.poster?.url);
    const sources = urls ?? (primary ? [primary.href] : []);

    const fallback = () => node("span", {
        className: `poster-fallback ${className}`,
        text: cleanText(movie?.name || "Фильм", 80),
        attrs: decorative ? { "aria-hidden": "true" } : {},
    });

    if (!sources.length) {
        return fallback();
    }

    const image =
        node("img", {
            className,

            attrs: {
                src: sources[0],

                alt: decorative ? "" :
                    cleanText(
                        movie?.name ||
                            "Постер фильма",
                        100
                    ),

                loading: "lazy",

                referrerpolicy:
                    "no-referrer",
            },
        });

    let nextUrl = 1;
    image.addEventListener(
        "error",
        () => {
            if (urls && !image.isConnected) {
                return;
            }
            if (nextUrl < sources.length) {
                image.src = sources[nextUrl];
                nextUrl += 1;
                return;
            }
            if (onPosterError) {
                onPosterError();
                return;
            }
            image.replaceWith(fallback());
        }
    );

    return image;
}

function createMovieCard(
    movie,
    options = {}
) {
    const id =
        isPositiveID(movie?.id)
            ? Number(movie.id)
            : 0;

    const card =
        node("a", {
            className:
                "movie-card",

            href:
                id
                    ? `#/movie/${id}`
                    : "#/",

        });

    const poster =
        node(
            "span",
            {
                className:
                    "poster-wrap",
            },
            [
                posterElement(movie, "", true, options),
            ]
        );

    const rating =
        Number(
            movie?.rating?.kp
        );

    if (
        Number.isFinite(rating) &&
        rating > 0
    ) {
        poster.append(
            node("span", { className: "rating-pill" }, [
                node("span", { className: "visually-hidden", text: "Рейтинг Кинопоиска " }),
                rating.toFixed(1),
            ])
        );
    }

    const meta =
        [
            movie?.year,
            readableType(
                movie?.type
            ),
        ]
            .filter(Boolean)
            .join(" · ");

    card.append(
        poster,

        node(
            "span",
            {
                className:
                    "card-body",
            },
            [
                node("span", {
                    className:
                        "card-title",

                    text:
                        cleanText(
                            movie?.name ||
                                "Без названия",
                            120
                        ),
                }),
                node("span", {
                    className:
                        "card-meta",

                    text:
                        meta ||
                        "Информация уточняется",
                }),
                node("span", { className: "card-arrow", attrs: { "aria-hidden": "true" } },
                    lineIcon("M6 18 18 6M8 6h10v10")),
            ]
        )
    );

    return card;
}

function readableType(
    type
) {
    return {
        movie: "Фильм",

        "tv-series":
            "Сериал",

        cartoon:
            "Мультфильм",

        "animated-series":
            "Мультсериал",

        anime:
            "Аниме",
    }[type] || "";
}

function formatNumber(value) {
    return new Intl.NumberFormat(
        "ru-RU"
    ).format(value);
}

const pluralRules =
    new Intl.PluralRules("ru-RU");

const FILM_FORMS = {
    one: "фильм",
    few: "фильма",
    many: "фильмов",
    other: "фильма",
};

function pluralFilms(value) {
    return FILM_FORMS[pluralRules.select(value)];
}

async function checkHealth() {
    try {
        await api(
            "/health",
            {
                auth: false,
            }
        );
    } catch {
        console.info(
            "Health check did not complete."
        );
    }
}

async function renderMovie(id) {
    const page =
        node("article", {
            className:
                "detail",
        });

    page.append(
        node("a", {
            className:
                "back-link",

            href: "#/",

            text:
                "← Вернуться к каталогу",
        }),

        node("div", {
            className:
                "skeleton h-440",
        })
    );

    setMain(page);

    try {
        const [
            movie,
            comments,
        ] =
            await Promise.all([
                api(
                    `/api/v1/movies/${id}`,
                    {
                        auth: false,
                    }
                ),

                api(
                    `/api/v1/movies/${id}/comments?page=1&limit=50`,
                    {
                        auth: false,
                    }
                ).catch(
                    () => []
                ),
            ]);

        if (
            currentRoute().kind !==
                "movie" ||
            currentRoute().id !== id
        ) {
            return;
        }

        clear(page);

        page.append(
            node("a", {
                className:
                    "back-link",

                href: "#/",

                text:
                    "← Вернуться к каталогу",
            }),

            createDetailHero(
                movie
            ),

            createPlayerSection(
                movie
            ),

            createPeople(
                movie
            ),

            ext.profile
                ? ext.profile.createReviewSection(movie, id)
                : createMarkSection(movie),

            ext.profile?.createTagSection(movie),

            createCommentsSection(
                id,
                Array.isArray(
                    comments
                )
                    ? comments
                    : []
            )
        );

        if (currentRoute().watch) {
            const playerHeading = $(".player-section h2", page);
            playerHeading.tabIndex = -1;
            playerHeading.focus({ preventScroll: true });
            playerHeading.scrollIntoView({ block: "start" });
        }
        if (isSignedIn()) {
            refreshSocialState();
        }
    } catch (error) {
        clear(page);

        page.append(
            node("a", {
                className:
                    "back-link",

                href: "#/",

                text:
                    "← Вернуться к каталогу",
            }),

            node("div", {
                className:
                    "error-state",

                text:
                    readApiError(
                        error,
                        "Не удалось открыть фильм."
                    ),
            }),

            button(
                "Попробовать снова",
                "primary",
                () =>
                    renderMovie(id)
            )
        );
    }
}

function createDetailHero(
    movie
) {
    const hero =
        node("section", {
            className:
                "detail-hero",
        });

    hero.append(
        posterElement(
            movie,
            "detail-poster"
        )
    );

    const copy =
        node("div", {
            className:
                "detail-copy",
        });

    copy.append(
        node("span", {
            className:
                "eyebrow",

            text:
                readableType(
                    movie?.type
                ) || "Кино",
        }),

        node("h1", {
            text:
                cleanText(
                    movie?.name ||
                        "Без названия",
                    150
                ),
        })
    );

    const alternative =
        cleanText(
            movie?.alternative_name,
            150
        );

    if (alternative) {
        copy.append(
            node("p", {
                className:
                    "muted",

                text:
                    alternative,
            })
        );
    }

    const metadata =
        [
            movie?.year,

            movie?.age_rating
                ? `${movie.age_rating}+`
                : "",

            movie?.movie_length
                ? `${movie.movie_length} мин.`
                : "",

            Array.isArray(
                movie?.countries
            )
                ? movie.countries
                      .map(
                          (country) =>
                              cleanText(
                                  country?.name,
                                  30
                              )
                      )
                      .filter(Boolean)
                      .join(", ")
                : "",
        ].filter(Boolean);

    copy.append(
        node(
            "div",
            {
                className:
                    "metadata",
            },
            metadata.map(
                (item) =>
                    node("span", {
                        text: item,
                    })
            )
        )
    );

    const ratingValues =
        [
            ["КП", movie?.rating?.kp],
            [
                "IMDb",
                movie?.rating?.imdb,
            ],
            [
                "TMDb",
                movie?.rating?.tmdb,
            ],
        ].filter(
            ([, score]) =>
                Number(score) > 0
        );

    if (ratingValues.length) {
        copy.append(
            node(
                "div",
                {
                    className:
                        "ratings",
                },
                ratingValues.map(
                    ([name, score]) =>
                        node(
                            "div",
                            {
                                className:
                                    "score",
                            },
                            [
                                node(
                                    "b",
                                    {
                                        text:
                                            Number(
                                                score
                                            ).toFixed(
                                                1
                                            ),
                                    }
                                ),

                                node(
                                    "small",
                                    {
                                        text:
                                            name,
                                    }
                                ),
                            ]
                        )
                )
            )
        );
    }

    const description =
        cleanText(
            movie?.description ||
                movie?.short_description,
            1600
        );

    if (description) {
        copy.append(
            node("p", {
                className:
                    "description",

                text:
                    description,
            })
        );
    }

    const actions =
        node("div", {
            className:
                "detail-actions",
        });

    actions.append(
        ext.messenger?.createShareButton(movie) || "",

        ext.profile?.createFavoriteMovieButton(movie) || "",

        button(
            state.favorites.has(
                Number(movie?.id)
            )
                ? "♥ В избранном"
                : "♡ В избранное",

            "subtle favorite-toggle",

            () =>
                toggleFavorite(
                    Number(movie?.id),
                    actions
                )
        )
    );

    hero.append(copy);

    copy.append(actions);

    return hero;
}

function createPeople(movie) {
    const persons =
        Array.isArray(
            movie?.persons
        )
            ? movie.persons.slice(
                  0,
                  18
              )
            : [];

    if (!persons.length) {
        return node("section", {
            className:
                "section",
        });
    }

    const section =
        node(
            "section",
            {
                className:
                    "section",
            },
            [
                node(
                    "div",
                    {
                        className:
                            "section-header",
                    },
                    [
                        node("h2", {
                            text:
                                "В кадре и за кадром",
                        }),
                    ]
                ),

                node("div", {
                    className:
                        "people",
                }),
            ]
        );

    const list =
        $(".people", section);

    persons.forEach(
        (person) => {
            const personNode =
                node("div", {
                    className:
                        "person",
                });

            const photo =
                validHttpUrl(
                    person?.photo
                );

            if (photo) {
                personNode.append(
                    node("img", {
                        attrs: {
                            src:
                                photo.href,

                            alt:
                                cleanText(
                                    person?.name ||
                                        "Участник",
                                    80
                                ),

                            loading:
                                "lazy",

                            referrerpolicy:
                                "no-referrer",
                        },
                    })
                );
            } else {
                personNode.append(
                    node("div", {
                        className:
                            "person-photo",

                        text: "●",
                    })
                );
            }

            personNode.append(
                node("span", {
                    text:
                        cleanText(
                            person?.name ||
                                "Без имени",
                            70
                        ),

                    title:
                        cleanText(
                            person?.name ||
                                "",
                            70
                        ),
                })
            );

            list.append(
                personNode
            );
        }
    );

    return section;
}

function createMarkSection(
    movie
) {
    const id =
        Number(movie?.id);

    const section =
        node("section", {
            className:
                "section",
        });

    section.append(
        node(
            "div",
            {
                className:
                    "section-header",
            },
            [
                node("h2", {
                    text:
                        "Ваша оценка",
                }),

                node("span", {
                    className:
                        "muted",

                    id:
                        "mark-note",

                    text:
                        isSignedIn()
                            ? "Выберите от 1 до 10"
                            : "Войдите, чтобы оценить",
                }),
            ]
        )
    );

    const picker =
        node("div", {
            className:
                "mark-picker",

            id:
                "mark-picker",
        });

    for (
        let score = 1;
        score <= 10;
        score += 1
    ) {
        picker.append(
            node("button", {
                type: "button",

                text:
                    score,

                className:
                    state.marks.get(
                        id
                    ) === score
                        ? "active"
                        : "",

                attrs: {
                    "aria-label":
                        `Оценить на ${score} из 10`,
                },

                on: {
                    click: () =>
                        setMark(
                            id,
                            score
                        ),
                },
            })
        );
    }

    section.append(picker);

    return section;
}

async function refreshSocialState() {
    if (!isSignedIn()) {
        return;
    }

    try {
        const [
            favorites,
            marks,
        ] =
            await Promise.all([
                api(
                    "/api/v1/me/favorites?page=1&limit=50"
                ),

                api(
                    "/api/v1/me/marks?page=1&limit=50"
                ),
            ]);

        state.favorites =
            new Set(
                (
                    Array.isArray(
                        favorites
                    )
                        ? favorites
                        : []
                )
                    .filter(
                        isPositiveID
                    )
                    .map(Number)
            );

        state.marks =
            new Map(
                (
                    Array.isArray(
                        marks
                    )
                        ? marks
                        : []
                )
                    .filter(
                        (item) =>
                            isPositiveID(
                                item?.art_id
                            ) &&
                            Number(
                                item?.mark
                            ) >= 1 &&
                            Number(
                                item?.mark
                            ) <= 10
                    )
                    .map(
                        (item) => [
                            Number(
                                item.art_id
                            ),
                            Number(
                                item.mark
                            ),
                        ]
                    )
            );

        const route =
            currentRoute();

        if (
            route.kind ===
            "movie"
        ) {
            const note =
                $("#mark-note");

            if (note) {
                note.textContent =
                    state.marks.has(
                        route.id
                    )
                        ? `Ваша оценка: ${state.marks.get(
                              route.id
                          )}`
                        : "Выберите от 1 до 10";
            }

            document
                .querySelectorAll(
                    "#mark-picker button"
                )
                .forEach(
                    (item) =>
                        item.classList.toggle(
                            "active",
                            Number(
                                item.textContent
                            ) ===
                                state.marks.get(
                                    route.id
                                )
                        )
                );
        }
    } catch (error) {
        if (
            error.status !== 401
        ) {
            console.warn(
                "Cannot load social data",
                error
            );
        }
    }
}

async function toggleFavorite(
    id,
    actions
) {
    if (
        !isPositiveID(id) ||
        !requireAuth()
    ) {
        return;
    }

    const has =
        state.favorites.has(id);

    try {
        await api(
            `/api/v1/me/favorites/${id}`,
            {
                method:
                    has
                        ? "DELETE"
                        : "PUT",
            }
        );

        has
            ? state.favorites.delete(id)
            : state.favorites.add(id);

        const control =
            actions?.querySelector(".favorite-toggle");

        if (control) {
            control.textContent =
                has
                    ? "♡ В избранное"
                    : "♥ В избранном";
        }

        showToast(
            has
                ? "Удалено из избранного."
                : "Добавлено в избранное.",
            "success"
        );
    } catch (error) {
        showToast(
            readApiError(error),
            "error"
        );
    }
}

function isValidMark(id, mark) {
    const inRange =
        Number.isInteger(mark) && mark >= 1 && mark <= 10;

    return isPositiveID(id) && inRange;
}

async function setMark(
    id,
    mark
) {
    if (!isValidMark(id, mark) || !requireAuth()) {
        return;
    }

    try {
        await api(
            `/api/v1/me/marks/${id}`,
            {
                method: "PUT",

                body: {
                    mark,
                },
            }
        );

        state.marks.set(
            id,
            mark
        );

        document
            .querySelectorAll(
                "#mark-picker button"
            )
            .forEach(
                (item) =>
                    item.classList.toggle(
                        "active",
                        Number(
                            item.textContent
                        ) === mark
                    )
            );

        const note =
            $("#mark-note");

        if (note) {
            note.textContent =
                `Ваша оценка: ${mark}`;
        }

        showToast(
            "Оценка сохранена.",
            "success"
        );
    } catch (error) {
        showToast(
            readApiError(error),
            "error"
        );
    }
}

function createCommentsSection(
    movieID,
    comments
) {
    const section =
        node("section", {
            className:
                "section",

            id:
                "comments-section",
        });

    section.append(
        node(
            "div",
            {
                className:
                    "section-header",
            },
            [
                node("h2", {
                    text:
                        "Обсуждение",
                }),

                node("span", {
                    className:
                        "muted",

                    id:
                        "comment-count",

                    text:
                        `${comments.length} ${
                            comments.length ===
                            1
                                ? "комментарий"
                                : "комментариев"
                        }`,
                }),
            ]
        )
    );

    if (isSignedIn()) {
        section.append(
            createCommentForm(
                movieID
            )
        );
    } else {
        section.append(
            node(
                "div",
                {
                    className:
                        "panel muted",
                },
                [
                    "Чтобы оставить комментарий, ",

                    node("button", {
                        type: "button",

                        className:
                            "text-button",

                        text:
                            "войдите",

                        on: {
                            click: () =>
                                openAuthModal(
                                    "login"
                                ),
                        },
                    }),

                    ".",
                ]
            )
        );
    }

    const list =
        node("div", {
            className:
                "comments",

            id:
                "comments-list",
        });

    if (!comments.length) {
        list.append(
            node("div", {
                className:
                    "empty",

                text:
                    "Пока нет комментариев. Начните разговор.",
            })
        );
    } else {
        buildCommentTree(comments).forEach(({ root, replies }) =>
            list.append(createCommentThread(root, replies, movieID))
        );
    }

    section.append(list);

    return section;
}

function createComment(
    comment,
    movieID
) {
    const id =
        Number(comment?.id);

    const userID =
        Number(comment?.user_id);

    const item =
        node("article", {
            className:
                "comment",

            attrs: {
                "data-comment-id":
                    id,
            },
        });

    const author =
        node("a", {
            className:
                "comment-author",

            href: `#/user/${userID}`,

            text:
                cleanText(
                    comment?.author_name ||
                        "Пользователь",
                    50
                ),
        });

    const header =
        node("div", {
            className:
                "comment-header",
        }, author);

    if (
        state.user?.id ===
        userID
    ) {
        const actions =
            node("div", {
                className:
                    "comment-actions",
            });

        actions.append(
            button(
                "Изменить",
                "subtle compact",
                () =>
                    editComment(
                        item,
                        comment,
                        movieID
                    )
            ),

            button(
                "Удалить",
                "subtle compact",
                () =>
                    deleteComment(
                        id,
                        item
                    )
            )
        );

        header.append(actions);
    }

    item.append(
        header,

        node("p", {
            text:
                cleanText(
                    comment?.text,
                    MAX_COMMENT_LENGTH
                ),
        })
    );

    if (isSignedIn()) {
        item.append(
            node("button", {
                type: "button",
                className: "text-button reply-button",
                text: "Ответить",
                on: { click: () => openReplyForm(item, comment, movieID) },
            })
        );
    }

    return item;
}

// Ответы хранят id корня ветки, поэтому ветка всегда одного уровня.
function buildCommentTree(comments) {
    const roots = [];
    const replies = new Map();
    const ids = new Set(comments.map((c) => Number(c.id)));

    comments.forEach((comment) => {
        const parent = Number(comment.parent_id) || 0;

        if (parent && ids.has(parent)) {
            if (!replies.has(parent)) {
                replies.set(parent, []);
            }
            replies.get(parent).push(comment);
        } else {
            roots.push(comment);
        }
    });

    return roots.map((root) => ({
        root,
        replies: (replies.get(Number(root.id)) || []).sort((x, y) => x.id - y.id),
    }));
}

const VISIBLE_REPLIES = 2;

function createCommentThread(root, replies, movieID) {
    const thread = node("div", { className: "comment-thread" });
    const repliesBox = node("div", { className: "comment-replies" });

    thread.append(createComment(root, movieID), repliesBox);

    replies.forEach((reply, index) => {
        const element = createComment(reply, movieID);
        element.hidden = index < replies.length - VISIBLE_REPLIES;
        repliesBox.append(element);
    });

    const hidden = replies.length - VISIBLE_REPLIES;

    if (hidden > 0) {
        const more = button(`Показать ещё ответы: ${hidden}`, "text-button show-replies", () => {
            repliesBox.querySelectorAll(".comment[hidden]").forEach((el) => {
                el.hidden = false;
            });
            more.remove();
        });
        repliesBox.prepend(more);
    }

    return thread;
}

function openReplyForm(item, comment, movieID) {
    const thread = item.closest(".comment-thread");
    const repliesBox = thread?.querySelector(".comment-replies");

    if (!repliesBox || thread.querySelector(".reply-form")) {
        thread?.querySelector(".reply-form textarea")?.focus();
        return;
    }

    const textarea = node("textarea", {
        value: `${cleanText(comment.author_name, 50)}, `,
        attrs: { maxlength: MAX_COMMENT_LENGTH, rows: 2, "aria-label": "Текст ответа" },
    });

    const form = node("form", {
        className: "comment-form reply-form",
        on: {
            submit: async (event) => {
                event.preventDefault();
                const text = cleanText(textarea.value, MAX_COMMENT_LENGTH);

                if (!validateComment(text)) {
                    return;
                }

                try {
                    const created = await api(`/api/v1/movies/${movieID}/comments`, {
                        method: "POST",
                        body: { text, parent_id: Number(comment.id) },
                    });

                    form.replaceWith(createComment({
                        id: created?.id,
                        user_id: state.user?.id,
                        author_name: state.user?.display_name,
                        text,
                        parent_id: Number(comment.parent_id) || Number(comment.id),
                    }, movieID));
                } catch (error) {
                    showToast(readApiError(error), "error");
                }
            },
        },
    }, [
        textarea,
        node("div", { className: "form-actions" }, [
            button("Ответить", "primary compact", null, { attrs: { type: "submit" } }),
            button("Отмена", "subtle compact", () => form.remove()),
        ]),
    ]);

    repliesBox.append(form);
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
}

function createCommentForm(
    movieID
) {
    const form =
        node("form", {
            className:
                "comment-form",

            on: {
                submit: async (
                    event
                ) => {
                    event.preventDefault();

                    const text =
                        cleanText(
                            textarea.value,
                            MAX_COMMENT_LENGTH
                        );

                    if (
                        !validateComment(
                            text
                        )
                    ) {
                        return;
                    }

                    submit.disabled =
                        true;

                    try {
                        const created =
                            await api(
                                `/api/v1/movies/${movieID}/comments`,
                                {
                                    method:
                                        "POST",

                                    body: {
                                        text,
                                    },
                                }
                            );

                        textarea.value =
                            "";

                        counter.textContent =
                            `0 / ${MAX_COMMENT_LENGTH}`;

                        prependComment(
                            {
                                id:
                                    created?.id,

                                user_id:
                                    state.user?.id,

                                author_name:
                                    state.user
                                        ?.display_name,

                                text,
                            },

                            movieID
                        );

                        showToast(
                            "Комментарий опубликован.",
                            "success"
                        );
                    } catch (error) {
                        showToast(
                            readApiError(
                                error
                            ),
                            "error"
                        );
                    } finally {
                        submit.disabled =
                            false;
                    }
                },
            },
        });

    const textarea =
        node("textarea", {
            placeholder:
                "Поделитесь впечатлением — до 300 символов",

            attrs: {
                maxlength:
                    MAX_COMMENT_LENGTH,

                "aria-label":
                    "Текст комментария",
            },
        });

    const counter =
        node("div", {
            className:
                "counter",

            text:
                `0 / ${MAX_COMMENT_LENGTH}`,
        });

    textarea.addEventListener(
        "input",
        () => {
            textarea.value =
                textarea.value.replace(
                    /[\u0000-\u001f\u007f]/g,
                    ""
                );

            counter.textContent =
                `${Array.from(
                    textarea.value
                ).length} / ${MAX_COMMENT_LENGTH}`;
        }
    );

    const submit =
        button(
            "Опубликовать",
            "primary compact",
            null,
            {
                attrs: {
                    type:
                        "submit",
                },
            }
        );

    form.append(
        textarea,
        counter,
        submit
    );

    return form;
}

function validateComment(text) {
    if (
        !text ||
        Array.from(text).length >
            MAX_COMMENT_LENGTH
    ) {
        showToast(
            "Комментарий должен содержать от 1 до 300 символов.",
            "error"
        );

        return false;
    }

    return true;
}

async function reloadComments(
    movieID
) {
    try {
        const comments =
            await api(
                `/api/v1/movies/${movieID}/comments?page=1&limit=50`,
                {
                    auth: false,
                }
            );

        const section =
            $("#comments-section");

        if (section) {
            const fresh =
                createCommentsSection(
                    movieID,
                    Array.isArray(
                        comments
                    )
                        ? comments
                        : []
                );

            section.replaceWith(
                fresh
            );
        }
    } catch (error) {
        showToast(
            readApiError(error),
            "error"
        );
    }
}

function prependComment(
    comment,
    movieID
) {
    if (
        !isPositiveID(
            comment?.id
        ) ||
        !isPositiveID(
            comment?.user_id
        )
    ) {
        return;
    }

    const list =
        $("#comments-list");

    if (!list) {
        return;
    }

    const empty =
        $(".empty", list);

    if (empty) {
        clear(list);
    }

    list.prepend(
        createCommentThread(
            comment,
            [],
            movieID
        )
    );

    const count =
        $("#comment-count");

    if (count) {
        const total =
            list.querySelectorAll(
                ".comment"
            ).length;

        count.textContent =
            `${total} ${
                total === 1
                    ? "комментарий"
                    : "комментариев"
            }`;
    }
}

function editComment(
    item,
    comment,
    movieID
) {
    const text =
        cleanText(
            comment?.text,
            MAX_COMMENT_LENGTH
        );

    const form =
        node("form", {
            className:
                "comment-form",
        });

    const textarea =
        node("textarea", {
            value: text,

            attrs: {
                maxlength:
                    MAX_COMMENT_LENGTH,

                "aria-label":
                    "Изменённый комментарий",
            },
        });

    const save =
        button(
            "Сохранить",
            "primary compact",
            null,
            {
                attrs: {
                    type:
                        "submit",
                },
            }
        );

    form.addEventListener(
        "submit",
        async (event) => {
            event.preventDefault();

            const value =
                cleanText(
                    textarea.value,
                    MAX_COMMENT_LENGTH
                );

            if (
                !validateComment(
                    value
                )
            ) {
                return;
            }

            save.disabled =
                true;

            try {
                await api(
                    `/api/v1/comments/${Number(
                        comment.id
                    )}`,
                    {
                        method:
                            "PATCH",

                        body: {
                            text:
                                value,
                        },
                    }
                );

                item.replaceWith(
                    createComment(
                        {
                            ...comment,
                            text:
                                value,
                        },
                        movieID
                    )
                );

                showToast(
                    "Комментарий изменён.",
                    "success"
                );
            } catch (error) {
                showToast(
                    readApiError(
                        error
                    ),
                    "error"
                );
            } finally {
                save.disabled =
                    false;
            }
        }
    );

    form.append(
        textarea,

        node(
            "div",
            {
                className:
                    "form-actions",
            },
            [
                save,

                button(
                    "Отмена",
                    "subtle compact",
                    () =>
                        item.replaceWith(
                            createComment(
                                comment,
                                movieID
                            )
                        )
                ),
            ]
        )
    );

    item.replaceChildren(
        form
    );

    textarea.focus();
}

async function deleteComment(
    id,
    item
) {
    openConfirmModal({
        title:
            "Удалить комментарий?",

        message:
            "Комментарий будет удалён без возможности восстановления.",

        confirmText:
            "Удалить",

        danger: true,

        onConfirm:
            async () => {
                await api(
                    `/api/v1/comments/${id}`,
                    {
                        method:
                            "DELETE",
                    }
                );

                // У корневого комментария вместе с ним удаляются и ответы (каскад в БД).
                const thread = item.parentElement?.classList.contains("comment-thread")
                    ? item.parentElement
                    : item;

                thread.remove();

                showToast(
                    "Комментарий удалён.",
                    "success"
                );
            },
    });
}

async function fetchPlayerUrl(id) {
    const data =
        await api(
            `/api/v1/movies/${id}/player`,
            {
                auth: false,
            }
        );

    const url =
        validHttpUrl(data?.player_url);

    if (!url || !CONFIG.trustedPlayerOrigins.includes(url.origin)) {
        throw new ApiError(
            "Плеер вернул адрес с недоверенного источника."
        );
    }

    return url;
}

function createPlayerFrame(url, title) {
    return node("iframe", {
        attrs: {
            src: url.href,
            title: `Плеер: ${title}`,
            allow: "autoplay; fullscreen; picture-in-picture",
            allowfullscreen: "",
            loading: "lazy",
            sandbox: "allow-scripts allow-same-origin allow-forms allow-presentation",
            referrerpolicy: "no-referrer",
        },
    });
}

// Плеер встраивается под карточкой фильма и загружается сразу при открытии страницы.
function createPlayerSection(movie) {
    const id =
        Number(movie?.id);

    const title =
        cleanText(movie?.name || "фильм", 100);

    const shell =
        node("div", {
            className: "player-shell loading",
            id: "player-shell",
        });

    const section =
        node(
            "section",
            {
                className: "section player-section",
                attrs: { "aria-label": "Просмотр" },
            },
            [
                node("div", { className: "section-header" }, [
                    node("h2", { text: "Смотреть онлайн" }),
                ]),
                shell,
            ]
        );

    loadPlayer(shell, id, title);

    return section;
}

async function loadPlayer(shell, id, title) {
    try {
        if (!isPositiveID(id)) {
            throw new ApiError("Некорректный идентификатор фильма.");
        }

        const url = await fetchPlayerUrl(id);

        shell.classList.remove("loading");
        shell.replaceChildren(createPlayerFrame(url, title));
    } catch (error) {
        shell.classList.remove("loading");
        shell.classList.add("failed");
        shell.replaceChildren(
            node("p", {
                className: "error-state",
                text: readApiError(error, "Не удалось загрузить плеер."),
            })
        );
    }
}

function createModalHeader(
    title
) {
    return node(
        "div",
        {
            className:
                "modal-header",
        },
        [
            node("h2", {
                id: "modal-title",
                text: title,
            }),

            node("button", {
                type: "button",

                className:
                    "close-button",

                text: "×",

                attrs: {
                    "aria-label":
                        "Закрыть",
                },

                on: {
                    click:
                        closeModal,
                },
            }),
        ]
    );
}

function openModal(
    content,
    wide = false
) {
    if (!modalRoot.firstElementChild) {
        modalTrigger = document.activeElement;
        modalBackground = [...document.body.children].filter((element) =>
            element !== modalRoot && element !== toastRegion && !element.inert
        );
        modalBackground.forEach((element) => { element.inert = true; });
    }

    clear(modalRoot);

    const dialog =
        node(
            "section",
            {
                className:
                    `modal ${
                        wide
                            ? "wide"
                            : ""
                    }`,

                attrs: {
                    role:
                        "dialog",

                    "aria-modal":
                        "true",
                    "aria-labelledby": "modal-title",
                    tabindex: "-1",
                },
            },
            content
        );

    modalRoot.append(
        dialog
    );

    modalRoot.onclick =
        (event) => {
            if (
                event.target ===
                modalRoot
            ) {
                closeModal();
            }
        };

    const initialFocus = dialog.querySelector("input:not([type='checkbox']), textarea")
        || dialog.querySelector(".close-button")
        || dialog;
    initialFocus.focus({ preventScroll: true });
}

function closeModal() {
    if (!modalRoot.firstElementChild) {
        return;
    }

    clear(modalRoot);
    modalRoot.onclick =
        null;
    modalBackground.forEach((element) => { element.inert = false; });
    modalBackground = [];
    if (modalTrigger?.isConnected) {
        modalTrigger.focus({ preventScroll: true });
    }
    modalTrigger = null;
}

function openConfirmModal({
    title,
    message,
    confirmText,
    danger = false,
    onConfirm,
}) {
    const content =
        node("div");

    const confirm =
        button(
            confirmText,

            danger
                ? "danger"
                : "primary",

            async () => {
                confirm.disabled =
                    true;

                try {
                    await onConfirm();

                    closeModal();
                } catch (error) {
                    showToast(
                        readApiError(
                            error
                        ),
                        "error"
                    );

                    confirm.disabled =
                        false;
                }
            }
        );

    content.append(
        createModalHeader(
            title
        ),

        node("p", {
            className:
                "muted",

            text:
                message,
        }),

        node(
            "div",
            {
                className:
                    "form-actions",
            },
            [
                button(
                    "Отмена",
                    "subtle",
                    closeModal
                ),

                confirm,
            ]
        )
    );

    openModal(content);
}

function openAuthModal(
    mode
) {
    const isLogin =
        mode !== "register";

    const content =
        node("div");

    content.append(
        createModalHeader(
            isLogin
                ? "С возвращением"
                : "Создать аккаунт"
        )
    );

    const form =
        node("form");

    const fields = {};

    const addField = (
        key,
        label,
        type,
        placeholder,
        attrs = {}
    ) => {
        const input =
            node("input", {
                id: `auth-${key}`,
                type,
                placeholder,

                attrs: {
                    ...attrs,

                    required:
                        "required",
                },
            });

        fields[key] =
            input;

        form.append(
            node(
                "div",
                {
                    className:
                        "field",
                },
                [
                    node("label", {
                        attrs: { for: input.id },
                        text:
                            label,
                    }),

                    input,
                ]
            )
        );
    };

    if (!isLogin) {
        addField(
            "displayName",
            "Как вас показывать",
            "text",
            "Например, Максим",
            {
                maxlength: 50,
                autocomplete:
                    "nickname",
            }
        );
    }

    addField(
        "username",
        "Логин",
        "text",
        "Латиница, цифры и _",
        {
            minlength: 3,
            maxlength: 32,
            pattern:
                "[a-zA-Z0-9_]+",
            autocomplete:
                "username",
            spellcheck:
                "false",
        }
    );

    addField(
        "password",
        "Пароль",
        "password",
        "Минимум 8 символов",
        {
            minlength: 8,
            maxlength: 72,
            autocomplete:
                isLogin
                    ? "current-password"
                    : "new-password",
        }
    );

    const submit =
        button(
            isLogin
                ? "Войти"
                : "Зарегистрироваться",

            "primary",

            null,

            {
                attrs: {
                    type:
                        "submit",
                },
            }
        );

    form.append(
        submit
    );

    form.addEventListener(
        "submit",
        async (event) => {
            event.preventDefault();

            const username =
                cleanText(
                    fields.username.value,
                    32
                ).toLowerCase();

            const password =
                fields.password.value;

            if (
                !/^[a-z0-9_]{3,32}$/.test(
                    username
                )
            ) {
                return showToast(
                    "Логин: 3–32 символа, латиница, цифры и _.",
                    "error"
                );
            }

            if (
                Array.from(
                    password
                ).length < 8 ||
                utf8Length(
                    password
                ) > 72
            ) {
                return showToast(
                    "Пароль: минимум 8 символов и не более 72 байт.",
                    "error"
                );
            }

            const body = {
                username,
                password,
            };

            if (!isLogin) {
                const displayName =
                    cleanText(
                        fields.displayName
                            .value,
                        50
                    );

                if (!displayName) {
                    return showToast(
                        "Укажите отображаемое имя.",
                        "error"
                    );
                }

                body.display_name =
                    displayName;
            }

            submit.disabled =
                true;

            try {
                if (!isLogin) {
                    await api(
                        "/api/v1/auth/register",
                        {
                            method:
                                "POST",

                            body,

                            auth: false,
                        }
                    );

                    showToast(
                        "Аккаунт создан. Теперь войдите.",
                        "success"
                    );

                    openAuthModal(
                        "login"
                    );

                    return;
                }

                const result =
                    await api(
                        "/api/v1/auth/login",
                        {
                            method:
                                "POST",

                            body,

                            auth: false,
                        }
                    );

                setSession(result?.user);
                emit("login", { user: state.user, password });

                closeModal();

                showToast(
                    "Вы вошли в аккаунт.",
                    "success"
                );

                refreshSocialState();

                if (["movie", "profile", "favorites", "friends", "user"].includes(currentRoute().kind)) {
                    navigate();
                }
            } catch (error) {
                showToast(
                    readApiError(
                        error
                    ),
                    "error"
                );
            } finally {
                submit.disabled =
                    false;
            }
        }
    );

    content.append(
        form,

        node(
            "p",
            {
                className:
                    "auth-switch",
            },
            [
                isLogin
                    ? "Нет аккаунта? "
                    : "Уже есть аккаунт? ",

                node("button", {
                    type: "button",

                    className:
                        "text-button",

                    text:
                        isLogin
                            ? "Зарегистрироваться"
                            : "Войти",

                    on: {
                        click: () =>
                            openAuthModal(
                                isLogin
                                    ? "register"
                                    : "login"
                            ),
                    },
                }),
            ]
        )
    );

    openModal(content);
}

function openPublicProfile(id) {
    closeModal();
    location.hash = `#/user/${Number(id)}`;
}

async function addFriend(id) {
    if (!requireAuth()) {
        return;
    }

    try {
        await api(
            "/api/v1/me/friends",
            {
                method: "POST",

                body: {
                    user_id: id,
                },
            }
        );

        closeModal();

        showToast(
            "Пользователь добавлен в друзья.",
            "success"
        );
    } catch (error) {
        showToast(
            readApiError(error),
            "error"
        );
    }
}

async function renderAccount() {
    if (!requireAuth()) {
        setMain(
            node(
                "section",
                {
                    className:
                        "account",
                },
                [
                    node("div", {
                        className:
                            "empty",

                        text:
                            "Войдите, чтобы управлять своим кино.",
                    }),
                ]
            )
        );

        return;
    }

    const page =
        node("section", {
            className:
                "account",
        });
    const userId = state.user.id;

    page.append(
        node(
            "div",
            {
                className:
                    "account-head",
            },
            [
                node(
                    "div",
                    {},
                    [
                        node("p", {
                            className:
                                "eyebrow",

                            text:
                                "Личный кабинет",
                        }),

                        node("h1", {
                            text:
                                cleanText(
                                    state.user
                                        ?.display_name ||
                                        "Моё кино",
                                    50
                                ),
                        }),
                    ]
                ),

                button(
                    "Выйти",
                    "subtle compact",
                    () => {
                        signOut();

                        location.hash =
                            "#/";
                    }
                ),
            ]
        )
    );

    const tabs =
        node("div", {
            className:
                "account-tabs",
        });

    [
        ["profile", "Профиль"],
        [
            "favorites",
            "Избранное",
        ],
        ["marks", "Оценки"],
        ["friends", "Друзья"],
    ].forEach(
        ([id, label]) =>
            tabs.append(
                node("button", {
                    type: "button",

                    text: label,

                    className:
                        state.accountTab ===
                        id
                            ? "active"
                            : "",

                    on: {
                        click: () => {
                            state.accountTab =
                                id;

                            renderAccount();
                        },
                    },
                })
            )
    );

    page.append(
        tabs,

        node(
            "div",
            {
                className:
                    "account-content",

                id:
                    "account-content",
            },
            node("div", {
                className:
                "skeleton h-280",
            })
        )
    );

    setMain(page);

    try {
        const me =
            await api(
                "/api/v1/me"
            );

        if (!page.isConnected || state.user?.id !== userId) {
            return;
        }

        state.user.display_name = cleanText(me?.display_name || state.user.display_name, 50);

        storeUserCache(state.user);

        renderHeader();

        await renderAccountTab();
    } catch (error) {
        const target =
            $("#account-content", page);

        if (target) {
            target.replaceChildren(
                node("div", {
                    className:
                        "error-state",

                    text:
                        readApiError(
                            error
                        ),
                })
            );
        }
    }
}

async function renderAccountTab() {
    const target =
        $("#account-content");

    if (!target) {
        return;
    }

    clear(target);

    if (
        state.accountTab ===
        "profile"
    ) {
        return target.append(
            createProfileTab()
        );
    }

    if (
        state.accountTab ===
        "favorites"
    ) {
        return renderFavoritesTab(
            target
        );
    }

    if (
        state.accountTab ===
        "marks"
    ) {
        return ext.profile
            ? ext.profile.renderMyReviews(target)
            : renderMarksTab(target);
    }

    return renderFriendsTab(
        target
    );
}

function createProfileTab() {
    const grid =
        node("div", {
            className:
                "account-grid",
        });

    const info =
        node("form", {
            className:
                "panel",

            on: {
                submit:
                    async (event) => {
                        event.preventDefault();

                        const value =
                            cleanText(
                                display.value,
                                50
                            );

                        if (!value) {
                            return showToast(
                                "Имя должно содержать от 1 до 50 символов.",
                                "error"
                            );
                        }

                        save.disabled =
                            true;

                        try {
                            await api(
                                "/api/v1/me",
                                {
                                    method:
                                        "PATCH",

                                    body: {
                                        display_name:
                                            value,
                                    },
                                }
                            );

                            state.user.display_name =
                                value;

                            storeUserCache(state.user);

                            renderHeader();

                            showToast(
                                "Имя обновлено.",
                                "success"
                            );
                        } catch (error) {
                            showToast(
                                readApiError(
                                    error
                                ),
                                "error"
                            );
                        } finally {
                            save.disabled =
                                false;
                        }
                    },
            },
        });

    const display =
        node("input", {
            id: "account-display-name",
            type: "text",

            value:
                state.user
                    ?.display_name ||
                "",

            attrs: {
                maxlength: 50,
                required:
                    "required",
            },
        });

    const save =
        button(
            "Сохранить",
            "primary",
            null,
            {
                attrs: {
                    type:
                        "submit",
                },
            }
        );

    info.append(
        node("h2", {
            text:
                "Профиль",
        }),

        node(
            "div",
            {
                className:
                    "field",
            },
            [
                node("label", {
                    attrs: { for: display.id },
                    text:
                        "Отображаемое имя",
                }),

                display,
            ]
        ),

        save
    );

    const password =
        node("form", {
            className:
                "panel",
        });

    const oldPassword =
        node("input", {
            id: "account-old-password",
            type:
                "password",

            attrs: {
                autocomplete:
                    "current-password",

                required:
                    "required",
            },
        });

    const newPassword =
        node("input", {
            id: "account-new-password",
            type:
                "password",

            attrs: {
                autocomplete:
                    "new-password",

                minlength: 8,

                maxlength: 72,

                required:
                    "required",
            },
        });

    const change =
        button(
            "Сменить пароль",
            "primary",
            null,
            {
                attrs: {
                    type:
                        "submit",
                },
            }
        );

    password.append(
        node("h2", {
            text:
                "Пароль",
        }),

        node(
            "div",
            {
                className:
                    "field",
            },
            [
                node("label", {
                    attrs: { for: oldPassword.id },
                    text:
                        "Текущий пароль",
                }),

                oldPassword,
            ]
        ),

        node(
            "div",
            {
                className:
                    "field",
            },
            [
                node("label", {
                    attrs: { for: newPassword.id },
                    text:
                        "Новый пароль",
                }),

                newPassword,
            ]
        ),

        change
    );

    password.addEventListener(
        "submit",
        async (event) => {
            event.preventDefault();

            if (
                Array.from(
                    newPassword.value
                ).length < 8 ||
                utf8Length(
                    newPassword.value
                ) > 72
            ) {
                return showToast(
                    "Пароль: минимум 8 символов и не более 72 байт.",
                    "error"
                );
            }

            change.disabled =
                true;

            try {
                await api(
                    "/api/v1/me/password",
                    {
                        method:
                            "PUT",

                        body: {
                            old_password:
                                oldPassword.value,

                            new_password:
                                newPassword.value,
                        },
                    }
                );

                // Ключ сообщений зашифрован паролем — перешифровываем его новым.
                emit("password-changed", {
                    oldPassword: oldPassword.value,
                    newPassword: newPassword.value,
                });

                oldPassword.value =
                    "";

                newPassword.value =
                    "";

                showToast(
                    "Пароль изменён.",
                    "success"
                );
            } catch (error) {
                showToast(
                    readApiError(
                        error
                    ),
                    "error"
                );
            } finally {
                change.disabled =
                    false;
            }
        }
    );

    const danger =
        node("section", {
            className:
                "panel danger-zone",
        });

    danger.append(
        node("h2", {
            text:
                "Удалить аккаунт",
        }),

        node("p", {
            className:
                "muted",

            text:
                "Избранное, оценки, друзья и комментарии будут удалены без возможности восстановления.",
        }),

        button(
            "Удалить аккаунт",
            "danger",
            () =>
                openDeleteAccountModal()
        )
    );

    grid.append(
        ext.profile?.createSettingsPanel() || "",
        info,
        password,
        danger
    );

    return grid;
}

function openDeleteAccountModal() {
    const content =
        node("div");

    content.append(
        createModalHeader(
            "Удаление аккаунта"
        ),

        node("p", {
            text:
                "Это действие необратимо. Для подтверждения введите текущий пароль.",
        })
    );

    const form =
        node("form");

    const password =
        node("input", {
            id: "delete-account-password",
            type:
                "password",

            attrs: {
                autocomplete:
                    "current-password",

                required:
                    "required",
            },
        });

    const remove =
        button(
            "Удалить навсегда",
            "danger",
            null,
            {
                attrs: {
                    type:
                        "submit",
                },
            }
        );

    form.append(
        node(
            "div",
            {
                className:
                    "field",
            },
            [
                node("label", {
                    attrs: { for: password.id },
                    text:
                        "Текущий пароль",
                }),

                password,
            ]
        ),

        remove
    );

    form.addEventListener(
        "submit",
        async (event) => {
            event.preventDefault();

            remove.disabled =
                true;

            try {
                await api(
                    "/api/v1/me/delete",
                    {
                        method:
                            "POST",

                        body: {
                            password:
                                password.value,
                        },
                    }
                );

                closeModal();

                signOut(false);

                showToast(
                    "Аккаунт удалён.",
                    "success"
                );

                location.hash =
                    "#/";
            } catch (error) {
                showToast(
                    readApiError(
                        error
                    ),
                    "error"
                );
            } finally {
                remove.disabled =
                    false;
            }
        }
    );

    content.append(form);

    openModal(content);
}

async function renderFavoritesTab(target) {
    const grid = node("div", { className: "movie-grid" }, createSkeletons(6));
    target.replaceChildren(node("h2", { className: "section-title", text: "Избранное" }), grid);
    const userId = state.user?.id;

    try {
        const ids = await api("/api/v1/me/favorites?page=1&limit=50");
        if (!grid.isConnected || state.user?.id !== userId) {
            return;
        }

        const favorites = new Set((Array.isArray(ids) ? ids : []).filter(isPositiveID).map(Number));
        state.favorites = favorites;
        const movies = await fetchMovies([...favorites]);
        const uniqueMovies = new Map(movies.map((movie) => [Number(movie.id), movie]));

        grid.replaceChildren(...(uniqueMovies.size
            ? [...uniqueMovies.values()].map((movie) => createMovieCard(movie))
            : [node("div", {
                className: "empty",
                text: "В избранном пока пусто. Откройте фильм и нажмите «В избранное».",
            })]));
    } catch (error) {
        grid.replaceChildren(node("div", { className: "error-state", text: readApiError(error) }));
    }
}

async function renderMarksTab(target) {
    const list = node("div", { className: "list" }, node("div", { className: "skeleton h-64" }));
    target.replaceChildren(node("h2", { className: "section-title", text: "Мои оценки" }), list);
    const userId = state.user?.id;

    try {
        const marks = await api("/api/v1/me/marks?page=1&limit=50");
        if (!list.isConnected || state.user?.id !== userId) {
            return;
        }

        const savedMarks = new Map((Array.isArray(marks) ? marks : [])
            .filter((item) => isPositiveID(item?.art_id))
            .map((item) => [Number(item.art_id), Number(item.mark)]));
        state.marks = savedMarks;

        const movies = new Map(await fetchMovieEntries([...savedMarks.keys()]));
        // Каталог может вернуть один канонический фильм для нескольких сохранённых ID.
        const groups = new Map();
        for (const [savedId, mark] of savedMarks) {
            const movie = movies.get(savedId);
            const id = isPositiveID(movie?.id) ? Number(movie.id) : savedId;
            let group = groups.get(id);
            if (!group) {
                group = { title: "", mark, savedIds: [] };
                groups.set(id, group);
            }
            group.title ||= cleanText(movie?.name || movie?.alternative_name || "", 100);
            group.savedIds.push(savedId);
        }

        if (!groups.size) {
            list.replaceChildren(node("div", { className: "empty", text: "Вы ещё не оценили ни одного фильма." }));
            return;
        }

        list.replaceChildren(...[...groups].map(([id, { title, mark, savedIds }]) =>
            node("div", { className: "list-item" }, [
                node("a", { className: "list-item-title", href: `#/movie/${id}`, text: title || `Фильм #${id}` }),
                node("span", { className: "muted", text: `${mark}/10` }),
                button("Убрать", "subtle compact", (event) => {
                    event.currentTarget.disabled = true;
                    removeMarks(savedIds, target, userId);
                }),
            ])
        ));
    } catch (error) {
        list.replaceChildren(node("div", { className: "error-state", text: readApiError(error) }));
    }
}

async function removeMarks(savedIds, target, userId) {
    const results = await Promise.allSettled(savedIds.map(async (id) => {
        try {
            await api(`/api/v1/me/marks/${id}`, { method: "DELETE" });
        } catch (error) {
            if (error.status !== 404) {
                throw error;
            }
        }
        if (state.user?.id === userId) {
            state.marks.delete(id);
        }
    }));
    if (state.user?.id !== userId) {
        return;
    }

    const failed = results.find((result) => result.status === "rejected");
    if (failed) {
        showToast(readApiError(failed.reason), "error");
    } else {
        showToast("Оценка удалена.", "success");
    }
    if (target.isConnected) {
        await renderMarksTab(target);
    }
}

async function renderFriendsTab(target, { showHeading = true } = {}) {
    const list = node("div", { className: "list friends-list" }, node("div", { className: "skeleton h-64" }));
    const heading = showHeading ? [node("h2", { className: "section-title", text: "Друзья" })] : [];
    target.replaceChildren(...heading, list);

    try {
        const friends = await api("/api/v1/me/friends?page=1&limit=50");
        if (list.parentElement !== target) {
            return;
        }

        const rows = (Array.isArray(friends) ? friends : [])
            .filter((friend) => isPositiveID(friend?.id))
            .map((friend) => {
                const id = Number(friend.id);
                const name = cleanText(friend.display_name, 50) || `Пользователь #${id}`;
                const avatar = ext.profile?.avatarElement({
                    display_name: name,
                    avatar_url: friend.avatar_url ?? `/api/v1/users/${id}/avatar`,
                }, "sm");
                const messageLabel = `Написать: ${name}`;
                const message = button(lineIcon("M4 5h16v12H9l-5 3V5Zm4 5h8m-8 3h5"), "subtle friend-message",
                    (event) => openFriendMessage(id, event.currentTarget), {
                        title: messageLabel,
                        attrs: { "aria-label": messageLabel },
                    });
                const remove = button("Удалить", "subtle friend-remove", async (event) => {
                    const control = event.currentTarget;
                    const userId = state.user?.id;
                    control.disabled = true;
                    try {
                        await api(`/api/v1/me/friends/${id}`, { method: "DELETE" });
                        if (state.user?.id === userId) {
                            showToast("Пользователь удалён из друзей.", "success");
                            if (target.isConnected) {
                                await renderFriendsTab(target, { showHeading });
                            }
                        }
                    } catch (error) {
                        showToast(readApiError(error), "error");
                    } finally {
                        control.disabled = false;
                    }
                }, { attrs: { "aria-label": `Удалить из друзей: ${name}` } });

                return node("div", { className: "list-item friend-row" }, [
                    node("a", { className: "friend-profile", href: `#/user/${id}` }, [
                        avatar,
                        node("span", { className: "list-item-title", text: name }),
                    ]),
                    message,
                    remove,
                ]);
            });

        list.replaceChildren(...(rows.length ? rows : [node("div", {
            className: "empty",
            text: "Здесь появятся люди, которых вы добавите в друзья из комментариев.",
        })]));
    } catch (error) {
        list.replaceChildren(node("div", { className: "error-state", text: readApiError(error) }));
    }
}

async function openFriendMessage(id, control) {
    const userId = state.user?.id;
    control.disabled = true;
    try {
        const profile = await api(`/api/v1/users/${id}`);
        if (!control.isConnected || state.user?.id !== userId) {
            return;
        }
        if (!profile.can_message) {
            showToast("Пользователь ограничил сообщения.");
        } else if (!profile.has_keys) {
            showToast("Пользователь ещё не включил сообщения.");
        } else {
            emit("compose", { user: profile });
        }
    } catch (error) {
        showToast(readApiError(error), "error");
    } finally {
        control.disabled = false;
    }
}

async function fetchMovies(ids) {
    return (await fetchMovieEntries(ids)).map(([, movie]) => movie);
}

async function fetchMovieEntries(ids) {
    const list = ids.filter(isPositiveID).slice(0, 100);
    const results = [];

    for (let start = 0; start < list.length; start += 5) {
        const group = list.slice(start, start + 5);
        const movies = await Promise.all(group.map((id) =>
            api(`/api/v1/movies/${id}`, { auth: false }).catch(() => null)
        ));
        group.forEach((id, index) => {
            if (movies[index]) {
                results.push([Number(id), movies[index]]);
            }
        });
    }

    return results;
}

function loadInitialPage() {
    const splash = $("#startup-screen");
    if (!splash || (location.hash && location.hash !== "#/")) {
        navigate();
        return;
    }

    splash.hidden = false;
    const started = performance.now();
    window.addEventListener("hashchange", () => { splash.hidden = true; }, { once: true });
    navigate().finally(() => {
        if (splash.hidden || reducedMotion()) {
            splash.hidden = true;
            return;
        }
        window.setTimeout(() => {
            if (splash.hidden) {
                return;
            }
            splash.classList.add("leaving");
            window.setTimeout(() => { splash.hidden = true; }, 280);
        }, Math.max(0, 420 - (performance.now() - started)));
    });
}

function boot() {
    applyTheme(
        state.theme
    );

    $(".skip-link")?.addEventListener("click", (event) => {
        event.preventDefault();
        main.focus();
        main.scrollIntoView();
    });

    const themeToggle =
        $("#theme-toggle");

    if (themeToggle) {
        themeToggle.addEventListener(
            "click",
            () =>
                applyTheme(
                    state.theme ===
                        "dark"
                        ? "light"
                        : "dark"
                )
        );
    }

    $("#mobile-profile")?.addEventListener("click", (event) => {
        if (!isSignedIn()) {
            event.preventDefault();
            openAuthModal("login");
        }
    });

    const backToTop = $("#back-to-top");
    const footer = backToTop.closest("footer");
    const updateBackToTop = () => {
        const pageHeight = document.body.offsetHeight - footer.offsetHeight;
        const hidden = pageHeight <= document.documentElement.clientHeight;
        if (footer.hidden !== hidden) {
            footer.hidden = hidden;
        }
    };
    if (window.ResizeObserver) {
        new window.ResizeObserver(updateBackToTop).observe(document.body);
    }
    window.addEventListener("resize", updateBackToTop);
    updateBackToTop();

    backToTop.addEventListener("click", (event) => {
        event.preventDefault();
        $(".brand")?.focus({ preventScroll: true });
        window.scrollTo({ top: 0, behavior: reducedMotion() ? "instant" : "smooth" });
    });

    window.addEventListener("resize", positionCatalogPreview);
    document.addEventListener("visibilitychange", () => {
        document.documentElement.classList.toggle("page-hidden", document.hidden);
    });

    window.addEventListener(
        "hashchange",
        navigate
    );

    window.addEventListener(
        "keydown",
        (event) => {
            if (
                event.key ===
                    "Escape" &&
                modalRoot.childElementCount
            ) {
                closeModal();
            } else if (event.key === "Escape" && catalogPreview) {
                closeCatalogPreview(true);
            }
        }
    );

    initFeatures();
    renderHeader();

    loadInitialPage();
    restoreSession();
}

function initFeatures() {
    const core = Object.freeze({
        CONFIG, state, api, ApiError, node, button, clear, $, setMain,
        showToast, readApiError, openModal, closeModal, createModalHeader,
        openConfirmModal, requireAuth, isSignedIn, cleanText, isPositiveID,
        fetchMovies, fetchMovieEntries, posterElement, createMovieCard, createSkeletons,
        readableType, formatNumber, mediaUrl, on, emit, navigate,
        createLogo, currentRoute, addFriend, renderFriendsTab, ext,
    });

    const features = Array.isArray(globalThis.TREVIEWER_FEATURES)
        ? globalThis.TREVIEWER_FEATURES
        : [];

    features.forEach((init) => {
        const feature = init(core);

        if (feature?.name) {
            ext[feature.name] = feature;
        }
    });
}

try {
    boot();
} catch (error) {
    document.body.replaceChildren(
        node("main", {
            className:
                "error-state",

            text:
                `Не удалось запустить приложение: ${cleanText(
                    error.message,
                    180
                )}`,
        })
    );
}

// Хук для unit-тестов в Node (tests/). В браузере module не определён.
if (typeof module === "object" && module.exports) {
    module.exports = {
        CONFIG,
        state,
        ApiError,
        api,
        validateConfig,
        isPositiveID,
        cleanText,
        cleanSearchInput,
        utf8Length,
        validHttpUrl,
        clampInt,
        currentRoute,
        titleForRoute,
        readApiError,
        fetchMovies,
        createPlayerSection,
        loadPlayer,
        renderFavoritesTab,
        renderMarksTab,
        renderSearchResults,
        COLLECTION_GENRES,
        COLLECTION_LIMIT,
        COLLECTION_MIN_YEAR,
        collectionHash,
        buildCollectionParams,
        fetchCollection,
        normalizeCollectionMovies,
        renderCollections,
        renderCollection,
        renderCollectionResults,
        renderCollectionError,
        genreSlug,
        validateComment,
        validateSearchFilters,
        formatNumber,
        pluralFilms,
        readableType,
        ext,
        on,
        emit,
        mediaUrl,
        isSignedIn,
        setSession,
        restoreSession,
    };
}

})();
