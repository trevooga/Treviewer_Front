(() => {
"use strict";

const rawConfig = window.TREVIEWER_CONFIG;

const API_ERROR = "Не удалось связаться с API. Проверьте соединение и настройки.";

const MAX_QUERY_LENGTH = 120;
const MAX_CHIP_LENGTH = 48;
const MAX_COMMENT_LENGTH = 300;

const SESSION_TOKEN_KEY = "treviewer.session.token";
const SESSION_USER_KEY = "treviewer.session.user";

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

        pageSize: clampInt(
            config.pageSize,
            1,
            50,
            20
        ),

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

const $ = (selector, root = document) =>
    root.querySelector(selector);

const main = $("#main-content");
const modalRoot = $("#modal-root");
const toastRegion = $("#toast-region");

const state = {
    token: sessionStorage.getItem(SESSION_TOKEN_KEY) || "",

    user: safeSessionUser(),

    theme:
        localStorage.getItem("treviewer.theme") || "dark",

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

    marks: new Map(),

    searchAbort: null,

    searchTimer: null,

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

function safeSessionUser() {
    try {
        const value = JSON.parse(
            sessionStorage.getItem(SESSION_USER_KEY) || "null"
        );

        return value && isPositiveID(value.id)
            ? {
                  id: Number(value.id),
                  display_name: cleanText(
                      value.display_name,
                      50
                  ),
                  profile_pic: "",
              }
            : null;
    } catch {
        return null;
    }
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

    window.scrollTo({
        top: 0,
        behavior: "smooth",
    });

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

    if (options.signal) {
        options.signal.addEventListener(
            "abort",
            abort,
            { once: true }
        );
    }

    const headers = new Headers({
        Accept: "application/json",
    });

    if (options.body !== undefined) {
        headers.set(
            "Content-Type",
            "application/json"
        );
    }

    if (
        state.token &&
        options.auth !== false
    ) {
        headers.set(
            "Authorization",
            `Bearer ${state.token}`
        );
    }

    try {
        const response = await fetch(
            url,
            {
                method:
                    options.method || "GET",

                headers,

                body:
                    options.body === undefined
                        ? undefined
                        : JSON.stringify(
                              options.body
                          ),

                signal:
                    controller.signal,

                credentials: "omit",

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

function setSession(token, user) {
    if (
        typeof token !== "string" ||
        token.length < 20 ||
        !isPositiveID(user?.id)
    ) {
        throw new Error(
            "Некорректный ответ авторизации."
        );
    }

    state.token = token;

    state.user = {
        id: Number(user.id),
        display_name: cleanText(
            user.display_name,
            50
        ),
        profile_pic: "",
    };

    sessionStorage.setItem(
        SESSION_TOKEN_KEY,
        token
    );

    sessionStorage.setItem(
        SESSION_USER_KEY,
        JSON.stringify(state.user)
    );

    renderHeader();
}

function signOut(notify = true) {
    state.token = "";
    state.user = null;

    state.favorites.clear();
    state.marks.clear();

    sessionStorage.removeItem(
        SESSION_TOKEN_KEY
    );

    sessionStorage.removeItem(
        SESSION_USER_KEY
    );

    renderHeader();

    if (notify) {
        showToast(
            "Вы вышли из аккаунта.",
            "success"
        );
    }
}

function requireAuth() {
    if (state.token) {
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
            ? (location.hash = "#/profile")
            : openAuthModal("login");

    const route =
        currentRoute().kind;

    document
        .querySelectorAll("[data-nav]")
        .forEach((link) =>
            link.classList.toggle(
                "active",
                link.dataset.nav ===
                    route ||
                    (
                        route === "profile" &&
                        link.dataset.nav ===
                            "favorites"
                    )
            )
        );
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
        toggle.setAttribute(
            "aria-label",
            state.theme === "dark"
                ? "Включить светлую тему"
                : "Включить тёмную тему"
        );
    }
}

function currentRoute() {
    const hash =
        decodeURIComponent(
            location.hash || "#/"
        );

    const movie =
        /^#\/movie\/(\d+)$/.exec(hash);

    if (
        movie &&
        isPositiveID(movie[1])
    ) {
        return {
            kind: "movie",
            id: Number(movie[1]),
        };
    }

    if (hash === "#/favorites") {
        return {
            kind: "favorites",
        };
    }

    if (hash === "#/profile") {
        return {
            kind: "profile",
        };
    }

    return {
        kind: "catalog",
    };
}

function titleForRoute(route) {
    if (route.kind === "movie") {
        return "Фильм — treviewer";
    }

    if (route.kind === "favorites") {
        return "Моё кино — treviewer";
    }

    if (route.kind === "profile") {
        return "Профиль — treviewer";
    }

    return "treviewer — кино, которое остаётся с тобой";
}

async function navigate() {
    const route = currentRoute();

    document.title = titleForRoute(route);

    /*
     * При уходе из каталога отменяем только старый
     * каталоговый запрос и debounce.
     */
    if (route.kind !== "catalog") {
        if (state.searchAbort) {
            state.searchAbort.abort();
            state.searchAbort = null;
        }

        window.clearTimeout(state.searchTimer);
        state.searchTimer = null;
    }

    renderHeader();

    if (route.kind === "movie") {
        return renderMovie(route.id);
    }

    if (route.kind === "favorites") {
        state.accountTab = "favorites";
        return renderAccount();
    }

    if (route.kind === "profile") {
        state.accountTab = "profile";
        return renderAccount();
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

function createHero() {
    const hero =
        node("section", {
            className: "hero",
        });

    hero.append(
        node("div", {
            className: "hero-orb",
            attrs: {
                "aria-hidden": "true",
            },
        })
    );

    const copy =
        node("div");

    copy.append(
        node("p", {
            className: "eyebrow",
            text: "Кино начинается здесь",
        })
    );

    const h1 =
        node("h1");

    h1.append(
        "Находите фильмы, ",
        node("em", {
            text: "которые не отпускают",
        }),
        "."
    );

    copy.append(
        h1,

        node("p", {
            className: "hero-copy",
            text: "Без бесконечных списков. Сохраняйте любимое, обсуждайте истории и включайте кино в один клик.",
        })
    );

    const searchPanel =
        node("form", {
            className: "search-panel",

            on: {
                submit: (event) => {
                    event.preventDefault();

                    state.filters.page = 1;

                    window.clearTimeout(
                        state.searchTimer
                    );

                    searchMovies();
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
                "Название фильма или сериала",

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
                node("span", {
                    text: "⌕",
                    attrs: {
                        "aria-hidden":
                            "true",
                    },
                }),

                input,
            ]
        ),

        button(
            "Фильтры",
            "subtle filter-mobile-trigger",
            () =>
                $("#filter-panel")
                    ?.classList.toggle(
                        "open"
                    )
        ),

        button(
            "Найти",
            "primary",
            null,
            {
                attrs: {
                    type: "submit",
                },
            }
        )
    );

    copy.append(searchPanel);

    hero.append(copy);

    return hero;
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

    panel.append(
        node("h2", {
            text: "Фильтры",
        })
    );

    const addGroup =
        (label, content) =>
            panel.append(
                node(
                    "div",
                    {
                        className:
                            "filter-group",
                    },
                    [
                        node("label", {
                            text: label,
                        }),

                        content,
                    ]
                )
            );

    const yearFrom =
        filterInput(
            "От",
            "number",
            state.filters.yearFrom,
            1888,
            new Date().getFullYear() + 2,
            (v) => {
                state.filters.yearFrom =
                    v;
            }
        );

    const yearTo =
        filterInput(
            "До",
            "number",
            state.filters.yearTo,
            1888,
            new Date().getFullYear() + 2,
            (v) => {
                state.filters.yearTo =
                    v;
            }
        );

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
        filterInput(
            "От",
            "number",
            state.filters.ratingFrom,
            0,
            10,
            (v) => {
                state.filters.ratingFrom =
                    v;
            },
            "0.1"
        );

    const ratingTo =
        filterInput(
            "До",
            "number",
            state.filters.ratingTo,
            0,
            10,
            (v) => {
                state.filters.ratingTo =
                    v;
            },
            "0.1"
        );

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
                        renderCatalog();
                    }
                ),
            ]
        )
    );

    return panel;
}

function filterInput(
    label,
    type,
    value,
    min,
    max,
    set,
    step
) {
    return node("input", {
        type,

        value,

        placeholder: label,

        attrs: {
            min,
            max,
            step: step || 1,
            "aria-label": label,
        },

        on: {
            change: (e) => {
                set(
                    cleanNumericInput(
                        e.target.value,
                        min,
                        max,
                        step
                    )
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
        limit: CONFIG.pageSize,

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
async function renderCatalog() {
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

    page.append(
        createHero()
    );

    const layout = node("div", {
        className: "catalog-layout",
    });

    const results = node("section", {
        attrs: {
            "aria-live": "polite",
        },
    });

    results.append(
        node(
            "div",
            {
                className: "results-head",
            },
            [
                node("h2", {
                    text: "Выбор для вечера",
                }),

                node("span", {
                    id: "result-count",
                    text: "Загрузка…",
                }),
            ]
        ),

        node(
            "div",
            {
                className: "movie-grid",
                id: "movie-grid",
            },
            createSkeletons(10)
        ),

        node("div", {
            className: "pagination",
            id: "pagination",
        })
    );

    layout.append(
        createFilters(),
        results
    );

    page.append(layout);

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

function validateSearchFilters() {
    const f =
        state.filters;

    const yearFrom =
        f.yearFrom === ""
            ? 0
            : Number(f.yearFrom);

    const yearTo =
        f.yearTo === ""
            ? 0
            : Number(f.yearTo);

    const ratingFrom =
        f.ratingFrom === ""
            ? 0
            : Number(f.ratingFrom);

    const ratingTo =
        f.ratingTo === ""
            ? 0
            : Number(f.ratingTo);

    if (
        (
            yearFrom &&
            (
                !Number.isInteger(
                    yearFrom
                ) ||
                yearFrom < 0
            )
        ) ||
        (
            yearTo &&
            (
                !Number.isInteger(
                    yearTo
                ) ||
                yearTo < 0
            )
        ) ||
        (
            yearFrom &&
            yearTo &&
            yearFrom > yearTo
        )
    ) {
        throw new ApiError(
            "Проверьте диапазон годов."
        );
    }

    if (
        ![
            ratingFrom,
            ratingTo,
        ].every(
            (value) =>
                Number.isFinite(
                    value
                ) &&
                value >= 0 &&
                value <= 10
        ) ||
        (
            ratingFrom &&
            ratingTo &&
            ratingFrom > ratingTo
        )
    ) {
        throw new ApiError(
            "Проверьте диапазон рейтинга от 0 до 10."
        );
    }
}

async function searchMovies(force = false) {
    const grid = $("#movie-grid");

    if (!grid) {
        return;
    }

    /*
     * При обычном поиске проверяем, что мы действительно
     * всё ещё находимся в каталоге.
     *
     * При первоначальной загрузке каталога force=true,
     * поэтому запрос гарантированно будет отправлен.
     */
    if (!force && currentRoute().kind !== "catalog") {
        return;
    }

    try {
        validateSearchFilters();
    } catch (error) {
        showToast(readApiError(error), "error");
        return;
    }

    /*
     * Отменяем предыдущий поисковый запрос.
     */
    if (state.searchAbort) {
        state.searchAbort.abort();
    }

    const controller = new AbortController();
    state.searchAbort = controller;

    clear(grid);
    grid.append(...createSkeletons(10));

    const f = state.filters;
    const query = String(f.query || "");

    const params = new URLSearchParams();

    /*
     * ==========================================
     * ТЕКСТОВЫЙ ПОИСК
     * ==========================================
     *
     * Если есть query — отправляем только query,
     * page и limit.
     */
    if (query.length > 0) {
        params.set("query", query);
        params.set("page", String(f.page));
        params.set("limit", String(f.limit));
    }

    /*
     * ==========================================
     * ОБЫЧНЫЙ КАТАЛОГ
     * ==========================================
     *
     * Если query пустой — используем фильтры.
     */
    else {
        params.set("page", String(f.page));
        params.set("limit", String(f.limit));

        if (f.yearFrom) {
            params.set("year_from", f.yearFrom);
        }

        if (f.yearTo) {
            params.set("year_to", f.yearTo);
        }

        if (f.ratingFrom) {
            params.set("rating_from", f.ratingFrom);
        }

        if (f.ratingTo) {
            params.set("rating_to", f.ratingTo);
        }

        if (f.type) {
            params.set("type", f.type);
        }

        if (f.sort) {
            params.set("sort", f.sort);
        }

        f.genre.forEach((value) => {
            params.append("genre", value);
        });

        f.country.forEach((value) => {
            params.append("country", value);
        });
    }

    const url = `/api/v1/movies/search?${params.toString()}`;

    /*
     * Это можно временно оставить — сразу увидим,
     * вызывается ли функция и какой URL получается.
     */
    console.log("CATALOG SEARCH:", url);

    try {
        const result = await api(url, {
            signal: controller.signal,
            auth: false
        });

        if (controller.signal.aborted) {
            return;
        }

        /*
         * Если пользователь уже ушёл со страницы,
         * не вставляем старые результаты обратно.
         */
        if (!force && currentRoute().kind !== "catalog") {
            return;
        }

        renderSearchResults(result);
    } catch (error) {
        if (controller.signal.aborted) {
            return;
        }

        clear(grid);

        grid.append(
            node("div", {
                className: "error-state",
                text: readApiError(
                    error,
                    "Не удалось получить каталог."
                )
            })
        );

        const count = $("#result-count");

        if (count) {
            count.textContent = "Ошибка загрузки";
        }
    }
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

    clear(grid);

    if (!docs.length) {
        grid.append(
            node("div", {
                className:
                    "empty",

                text:
                    "Ничего не найдено. Попробуйте изменить запрос или фильтры.",
            })
        );
    } else {
        docs.forEach(
            (movie) =>
                grid.append(
                    createMovieCard(
                        movie
                    )
                )
        );
    }

    const total =
        Number(result?.total) || 0;

    const count =
        $("#result-count");

    if (count) {
        count.textContent =
            total
                ? `${formatNumber(total)} ${pluralFilms(total)}`
                : "Нет результатов";
    }

    renderPagination(
        Number(result?.page) ||
            state.filters.page,

        Number(
            result?.total_pages
        ) || 1
    );
}

function renderPagination(
    page,
    pages
) {
    const target =
        $("#pagination");

    if (!target) {
        return;
    }

    clear(target);

    if (pages <= 1) {
        return;
    }

    target.append(
        button(
            "← Назад",
            "subtle compact",
            () => {
                if (page > 1) {
                    state.filters.page =
                        page - 1;

                    searchMovies();
                }
            },
            {
                disabled:
                    page <= 1,
            }
        ),

        node("span", {
            text:
                `${page} / ${pages}`,
        }),

        button(
            "Вперёд →",
            "subtle compact",
            () => {
                if (page < pages) {
                    state.filters.page =
                        page + 1;

                    searchMovies();
                }
            },
            {
                disabled:
                    page >= pages,
            }
        )
    );
}

function posterElement(
    movie,
    className = ""
) {
    const url =
        validHttpUrl(
            movie?.poster?.preview_url ||
                movie?.poster?.url
        );

    if (!url) {
        return node("div", {
            className:
                `poster-fallback ${className}`,

            text:
                cleanText(
                    movie?.name ||
                        "Фильм",
                    80
                ),
        });
    }

    const image =
        node("img", {
            className,

            attrs: {
                src: url.href,

                alt:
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

    image.addEventListener(
        "error",
        () =>
            image.replaceWith(
                node("div", {
                    className:
                        `poster-fallback ${className}`,

                    text:
                        cleanText(
                            movie?.name ||
                                "Фильм",
                            80
                        ),
                })
            )
    );

    return image;
}

function createMovieCard(
    movie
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

            attrs: {
                "aria-label":
                    `Открыть: ${cleanText(
                        movie?.name ||
                            "фильм",
                        100
                    )}`,
            },
        });

    const poster =
        node(
            "span",
            {
                className:
                    "poster-wrap",
            },
            [
                posterElement(
                    movie
                ),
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
            node("span", {
                className:
                    "rating-pill",

                text:
                    `★ ${rating.toFixed(1)}`,
            })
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

function pluralFilms(value) {
    const last =
        value % 10;

    const hundred =
        value % 100;

    return (
        last === 1 &&
        hundred !== 11
    )
        ? "фильм"
        : (
            last >= 2 &&
            last <= 4 &&
            (
                hundred < 12 ||
                hundred > 14
            )
        )
        ? "фильма"
        : "фильмов";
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
                "skeleton",

            attrs: {
                style:
                    "height: 440px",
            },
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

            createPeople(
                movie
            ),

            createMarkSection(
                movie
            ),

            createCommentsSection(
                id,
                Array.isArray(
                    comments
                )
                    ? comments
                    : []
            )
        );

        if (state.token) {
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
        button(
            "▶ Смотреть",
            "primary",
            () =>
                openPlayer(movie)
        ),

        button(
            state.favorites.has(
                Number(movie?.id)
            )
                ? "♥ В избранном"
                : "♡ В избранное",

            "subtle",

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
                        state.token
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
    if (!state.token) {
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
            actions?.querySelectorAll(
                "button"
            )[1];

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

async function setMark(
    id,
    mark
) {
    if (
        !isPositiveID(id) ||
        !Number.isInteger(mark) ||
        mark < 1 ||
        mark > 10 ||
        !requireAuth()
    ) {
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

    if (state.token) {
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
        comments.forEach(
            (comment) =>
                list.append(
                    createComment(
                        comment,
                        movieID
                    )
                )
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
        node("button", {
            type: "button",

            className:
                "comment-author",

            text:
                cleanText(
                    comment?.author_name ||
                        "Пользователь",
                    50
                ),

            on: {
                click: () =>
                    openPublicProfile(
                        userID
                    ),
            },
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

    return item;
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
        createComment(
            comment,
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

                item.remove();

                showToast(
                    "Комментарий удалён.",
                    "success"
                );
            },
    });
}

async function openPlayer(
    movie
) {
    const id =
        Number(movie?.id);

    if (!isPositiveID(id)) {
        return showToast(
            "Некорректный идентификатор фильма.",
            "error"
        );
    }

    try {
        const data =
            await api(
                `/api/v1/movies/${id}/player`,
                {
                    auth: false,
                }
            );

        const url =
            validHttpUrl(
                data?.player_url
            );

        if (
            !url ||
            !CONFIG.trustedPlayerOrigins.includes(
                url.origin
            )
        ) {
            throw new ApiError(
                "Плеер вернул адрес с недоверенного источника."
            );
        }

        const content =
            node("div");

        content.append(
            createModalHeader(
                `Смотрим: ${cleanText(
                    movie?.name ||
                        "фильм",
                    100
                )}`
            )
        );

        const iframe =
            node("iframe", {
                attrs: {
                    src:
                        url.href,

                    title:
                        `Плеер: ${cleanText(
                            movie?.name ||
                                "фильм",
                            100
                        )}`,

                    allow:
                        "autoplay; fullscreen; picture-in-picture",

                    allowfullscreen:
                        "",

                    sandbox:
                        "allow-scripts allow-same-origin allow-forms allow-presentation",

                    referrerpolicy:
                        "no-referrer",
                },
            });

        content.append(
            node(
                "div",
                {
                    className:
                        "player-shell",
                },
                iframe
            ),

            node("p", {
                className:
                    "muted",

                text:
                    "Плеер открыт только с доверенного источника, заданного в config.js.",
            })
        );

        openModal(
            content,
            true
        );
    } catch (error) {
        showToast(
            readApiError(
                error,
                "Не удалось открыть плеер."
            ),
            "error"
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

    window.setTimeout(
        () =>
            dialog
                .querySelector(
                    "input, textarea, button"
                )
                ?.focus(),
        0
    );
}

function closeModal() {
    clear(modalRoot);

    modalRoot.onclick =
        null;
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
        "латиница, цифры и *",
        {
            minlength: 3,
            maxlength: 32,
            pattern:
                "[a-zA-Z0-9*]+",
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

                setSession(
                    result?.token,
                    result?.user
                );

                closeModal();

                showToast(
                    "Вы вошли в аккаунт.",
                    "success"
                );

                refreshSocialState();

                if (
                    currentRoute()
                        .kind ===
                    "movie"
                ) {
                    renderMovie(
                        currentRoute()
                            .id
                    );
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

async function openPublicProfile(
    id
) {
    if (
        !isPositiveID(id)
    ) {
        return;
    }

    const content =
        node("div", {}, [
            createModalHeader(
                "Профиль"
            ),
        ]);

    openModal(content);

    content.append(
        node("p", {
            className:
                "muted",

            text:
                "Загрузка…",
        })
    );

    try {
        const profile =
            await api(
                `/api/v1/users/${id}`,
                {
                    auth: false,
                }
            );

        clear(content);

        content.append(
            createModalHeader(
                "Профиль"
            )
        );

        const summary =
            node(
                "div",
                {
                    className:
                        "profile-summary",
                },
                [
                    node("h3", {
                        text:
                            cleanText(
                                profile?.display_name ||
                                    "Пользователь",
                                50
                            ),
                    }),

                    node("p", {
                        className:
                            "muted",

                        text:
                            `Пользователь #${id}`,
                    }),
                ]
            );

        if (
            state.user?.id !== id
        ) {
            summary.append(
                button(
                    "Добавить в друзья",
                    "primary",
                    () =>
                        addFriend(id)
                )
            );
        }

        content.append(
            summary
        );
    } catch (error) {
        clear(content);

        content.append(
            createModalHeader(
                "Профиль"
            ),

            node("p", {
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
                    "skeleton",

                attrs: {
                    style:
                        "height: 280px",
                },
            })
        )
    );

    setMain(page);

    try {
        const me =
            await api(
                "/api/v1/me"
            );

        state.user = {
            ...state.user,

            display_name:
                cleanText(
                    me?.display_name ||
                        state.user.display_name,
                    50
                ),
        };

        sessionStorage.setItem(
            SESSION_USER_KEY,
            JSON.stringify(
                state.user
            )
        );

        renderHeader();

        await renderAccountTab();
    } catch (error) {
        const target =
            $("#account-content");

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
        return renderMarksTab(
            target
        );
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

                            sessionStorage.setItem(
                                SESSION_USER_KEY,
                                JSON.stringify(
                                    state.user
                                )
                            );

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

async function renderFavoritesTab(
    target
) {
    target.append(
        node("h2", {
            className:
                "section-title",

            text:
                "Избранное",
        }),

        node(
            "div",
            {
                className:
                    "movie-grid",

                id:
                    "favorites-grid",
            },
            createSkeletons(6)
        )
    );

    try {
        const ids =
            await api(
                "/api/v1/me/favorites?page=1&limit=50"
            );

        state.favorites =
            new Set(
                (
                    Array.isArray(ids)
                        ? ids
                        : []
                )
                    .filter(
                        isPositiveID
                    )
                    .map(Number)
            );

        const movies =
            await fetchMovies(
                [...state.favorites]
            );

        const grid =
            $("#favorites-grid");

        if (!grid) {
            return;
        }

        clear(grid);

        if (!movies.length) {
            grid.append(
                node("div", {
                    className:
                        "empty",

                    text:
                        "В избранном пока пусто. Откройте фильм и нажмите «В избранное».",
                })
            );
        } else {
            movies.forEach(
                (movie) =>
                    grid.append(
                        createMovieCard(
                            movie
                        )
                    )
            );
        }
    } catch (error) {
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

async function renderMarksTab(
    target
) {
    target.append(
        node("h2", {
            className:
                "section-title",

            text:
                "Мои оценки",
        }),

        node(
            "div",
            {
                className:
                    "list",

                id:
                    "marks-list",
            },
            node("div", {
                className:
                    "skeleton",

                attrs: {
                    style:
                        "height: 64px",
                },
            })
        )
    );

    try {
        const marks =
            await api(
                "/api/v1/me/marks?page=1&limit=50"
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
                            )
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

        // API оценок возвращает только art_id, поэтому названия догружаем отдельно.
        const titles =
            new Map(
                (
                    await fetchMovies(
                        [...state.marks.keys()]
                    )
                ).map(
                    (movie) => [
                        Number(movie.id),
                        cleanText(
                            movie.name ||
                                movie.alternative_name ||
                                "",
                            100
                        ),
                    ]
                )
            );

        const list =
            $("#marks-list");

        if (!list) {
            return;
        }

        clear(list);

        if (
            !state.marks.size
        ) {
            list.append(
                node("div", {
                    className:
                        "empty",

                    text:
                        "Вы ещё не оценили ни одного фильма.",
                })
            );
        } else {
            state.marks.forEach(
                (
                    mark,
                    id
                ) => {
                    const row =
                        node(
                            "div",
                            {
                                className:
                                    "list-item",
                            },
                            [
                                node(
                                    "a",
                                    {
                                        className:
                                            "list-item-title",

                                        href:
                                            `#/movie/${id}`,

                                        text:
                                            titles.get(id) ||
                                            `Фильм #${id}`,
                                    }
                                ),

                                node(
                                    "span",
                                    {
                                        className:
                                            "muted",

                                        text:
                                            `${mark}/10`,
                                    }
                                ),

                                button(
                                    "Убрать",
                                    "subtle compact",
                                    async () => {
                                        try {
                                            await api(
                                                `/api/v1/me/marks/${id}`,
                                                {
                                                    method:
                                                        "DELETE",
                                                }
                                            );

                                            state.marks.delete(
                                                id
                                            );

                                            clear(target);

                                            renderMarksTab(
                                                target
                                            );

                                            showToast(
                                                "Оценка удалена.",
                                                "success"
                                            );
                                        } catch (error) {
                                            showToast(
                                                readApiError(
                                                    error
                                                ),
                                                "error"
                                            );
                                        }
                                    }
                                ),
                            ]
                        );

                    list.append(row);
                }
            );
        }
    } catch (error) {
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

async function renderFriendsTab(
    target
) {
    target.append(
        node("h2", {
            className:
                "section-title",

            text:
                "Друзья",
        }),

        node(
            "div",
            {
                className:
                    "list",

                id:
                    "friends-list",
            },
            node("div", {
                className:
                    "skeleton",

                attrs: {
                    style:
                        "height: 64px",
                },
            })
        )
    );

    try {
        const friends =
            await api(
                "/api/v1/me/friends?page=1&limit=50"
            );

        const list =
            $("#friends-list");

        if (!list) {
            return;
        }

        clear(list);

        if (
            !Array.isArray(
                friends
            ) ||
            !friends.length
        ) {
            list.append(
                node("div", {
                    className:
                        "empty",

                    text:
                        "Здесь появятся люди, которых вы добавите в друзья из комментариев.",
                })
            );
        } else {
            friends.forEach(
                (friend) => {
                    const id =
                        Number(
                            friend?.id
                        );

                    list.append(
                        node(
                            "div",
                            {
                                className:
                                    "list-item",
                            },
                            [
                                node(
                                    "button",
                                    {
                                        type:
                                            "button",

                                        className:
                                            "list-item-title",

                                        text:
                                            cleanText(
                                                friend?.display_name ||
                                                    `Пользователь #${id}`,
                                                50
                                            ),

                                        on: {
                                            click:
                                                () =>
                                                    openPublicProfile(
                                                        id
                                                    ),
                                        },
                                    }
                                ),

                                button(
                                    "Удалить",
                                    "subtle compact",
                                    () =>
                                        removeFriend(
                                            id,
                                            target
                                        )
                                ),
                            ]
                        )
                    );
                }
            );
        }
    } catch (error) {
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

async function removeFriend(
    id,
    target
) {
    try {
        await api(
            `/api/v1/me/friends/${id}`,
            {
                method:
                    "DELETE",
            }
        );

        showToast(
            "Пользователь удалён из друзей.",
            "success"
        );

        renderFriendsTab(
            target
        );
    } catch (error) {
        showToast(
            readApiError(error),
            "error"
        );
    }
}

async function fetchMovies(
    ids
) {
    const list =
        ids
            .filter(isPositiveID)
            .slice(0, 100);

    const results = [];

    for (
        let start = 0;
        start < list.length;
        start += 5
    ) {
        const group =
            await Promise.all(
                list
                    .slice(
                        start,
                        start + 5
                    )
                    .map(
                        (id) =>
                            api(
                                `/api/v1/movies/${id}`,
                                {
                                    auth: false,
                                }
                            ).catch(
                                () => null
                            )
                    )
            );

        results.push(
            ...group.filter(Boolean)
        );
    }

    return results;
}

function boot() {
    applyTheme(
        state.theme
    );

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

    const mobileSearch =
        $("#mobile-search");

    if (mobileSearch) {
        mobileSearch.addEventListener(
            "click",
            () => {
                if (
                    currentRoute()
                        .kind !==
                    "catalog"
                ) {
                    location.hash =
                        "#/";
                }

                window.setTimeout(
                    () =>
                        $(
                            "#hero-search"
                        )?.focus(),
                    100
                );
            }
        );
    }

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
            }
        }
    );

    renderHeader();

    navigate();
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
        openPlayer,
        renderFavoritesTab,
        renderMarksTab,
        validateComment,
        validateSearchFilters,
        formatNumber,
        pluralFilms,
        readableType,
    };
}

})();
