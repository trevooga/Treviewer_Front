/*
 * Жанровые подборки: сетка жанров, страница жанра, загрузка и карточки.
 * Модуль получает хелперы app.js через core (см. initFeatures в app.js).
 */
(() => {
"use strict";

const MAX_GENRE_LENGTH = 48;
const COLLECTION_LIMIT = 100;
const COLLECTION_PAGE_SIZE = 25;
const COLLECTION_MIN_YEAR = 1990;
const GENRE_TILE_EXIT_MS = 380;

const FALLBACK_GENRES = [
    "аниме", "биография", "боевик", "вестерн", "военный", "детектив", "детский",
    "документальный", "драма", "история", "комедия", "концерт", "короткометражка",
    "криминал", "мелодрама", "музыка", "мультфильм", "мюзикл", "приключения",
    "реальное ТВ", "семейный", "спорт", "триллер", "ужасы", "фантастика", "фэнтези",
];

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

const COLLECTION_ROUTE_PATTERNS = [
    /^#\/collections\/([^/?#]+)\/?$/,
    /^#\/collection\/([^/?#]+)\/?$/,
];

function feature(core) {
    const {
        CONFIG,
        state,
        api,
        node,
        button,
        clear,
        $,
        setMain,
        cleanText,
        isPositiveID,
        readApiError,
        createMovieCard,
        createSkeletons,
        formatNumber,
        pluralFilms,
        posterUrls,
        reducedMotion,
        closeCatalogPreview,
    } = core;

    const genres = Object.freeze(
        CONFIG.filterOptions.genres.length
            ? [...CONFIG.filterOptions.genres]
            : [...FALLBACK_GENRES]
    );

    const genreSet = new Set(genres);

    /*
     * Состояние запроса подборки живёт только внутри модуля:
     * при переходе между жанрами отменяем предыдущий запрос, а
     * поздний ответ не должен перерисовать новый маршрут.
     */
    let collectionAbort = null;
    let collectionRequestId = 0;
    let collectionView = null;

    /*
     * Один общий слушатель prefers-reduced-motion отменяет уже
     * запущенные WAAPI-анимации плиток и фона. Обработчики хранятся
     * в наборе и вычищаются, когда их элементы отсоединены от DOM.
     */
    const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
    const motionHandlers = new Set();
    let motionMediaQuery = null;
    let motionMediaFactory = null;

    function handleMotionPreference(event) {
        if (event && event.matches === false) {
            return;
        }

        for (const entry of [...motionHandlers]) {
            if (!entry.element || !entry.element.isConnected) {
                motionHandlers.delete(entry);
                continue;
            }

            try {
                entry.handler();
            } catch {
                // A failed cancel must not break the preference change.
            }
        }
    }

    function ensureMotionListener() {
        if (typeof window.matchMedia !== "function") {
            return;
        }

        const factory = window.matchMedia;

        if (motionMediaFactory === factory && motionMediaQuery) {
            return;
        }

        if (motionMediaQuery) {
            if (typeof motionMediaQuery.removeEventListener === "function") {
                motionMediaQuery.removeEventListener(
                    "change",
                    handleMotionPreference
                );
            } else if (typeof motionMediaQuery.removeListener === "function") {
                motionMediaQuery.removeListener(handleMotionPreference);
            }
        }

        const query = factory.call(window, REDUCED_MOTION_QUERY);

        motionMediaFactory = factory;
        motionMediaQuery = query || null;

        if (!motionMediaQuery) {
            return;
        }

        if (typeof motionMediaQuery.addEventListener === "function") {
            motionMediaQuery.addEventListener(
                "change",
                handleMotionPreference
            );
        } else if (typeof motionMediaQuery.addListener === "function") {
            motionMediaQuery.addListener(handleMotionPreference);
        }
    }

    function registerMotionHandler(element, handler) {
        ensureMotionListener();
        const entry = { element, handler };
        motionHandlers.add(entry);
        return entry;
    }

    function pruneMotionHandlers() {
        for (const entry of motionHandlers) {
            if (!entry.element || !entry.element.isConnected) {
                motionHandlers.delete(entry);
            }
        }
    }

    function genreSlug(genre, index = 0) {
        return GENRE_SLUGS[genre] || `genre-${index}`;
    }

    function collectionHash(genre) {
        return `#/collections/${encodeURIComponent(genre)}`;
    }

    function decodeHash(hash) {
        const value = String(hash ?? "");

        try {
            return decodeURIComponent(value);
        } catch {
            return value;
        }
    }

    function normalizeGenre(rawGenre) {
        const value = cleanText(rawGenre, MAX_GENRE_LENGTH);

        return (
            genres.find(
                (item) => GENRE_SLUGS[item] === value.toLowerCase()
            ) || value
        );
    }

    /*
     * Разбирает только те hash-формы, которые принадлежат подборкам.
     * Возвращает null для остальных маршрутов, чтобы app.js продолжил
     * собственный разбор. Пустой ?genre= остаётся нераспознанным,
     * как и раньше, и не открывает страницу жанра.
     */
    function matchRoute(rawHash) {
        const hash = decodeHash(rawHash);

        for (const pattern of COLLECTION_ROUTE_PATTERNS) {
            const match = pattern.exec(hash);

            if (match) {
                return {
                    kind: "collection",
                    genre: normalizeGenre(match[1]),
                };
            }
        }

        if (hash.startsWith("#/collections?")) {
            const params = new URLSearchParams(
                hash.slice(hash.indexOf("?") + 1)
            );
            const genre = normalizeGenre(params.get("genre") || "");

            if (genre) {
                return { kind: "collection", genre };
            }
        }

        if (hash === "#/collections") {
            return { kind: "collections" };
        }

        return null;
    }

    function titleForRoute(route) {
        if (route?.kind === "collections") {
            return "Подборки — treviewer";
        }

        if (route?.kind === "collection") {
            return `Подборка «${cleanText(
                route.genre,
                MAX_GENRE_LENGTH
            )}» — treviewer`;
        }

        return null;
    }

    function cancelCollectionRequest() {
        collectionView = null;
        collectionRequestId += 1;

        if (collectionAbort) {
            collectionAbort.abort();
            collectionAbort = null;
        }
    }

    function isCollectionView(genre, requestId) {
        const route = matchRoute(location.hash || "#/");

        return (
            collectionRequestId === requestId &&
            route?.kind === "collection" &&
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

        const hoverTransform =
            "translateY(-7px) scale(1.045) rotate(-0.35deg)";
        const hoverShadow =
            `0 22px 55px hsl(${hue} 70% 8% / .58), ` +
            `0 0 0 1px hsl(${hue} 90% 72% / .45)`;

        /*
         * Наведение и фокус — независимые источники активности. Пока
         * активен хотя бы один, плитка остаётся в эффектном состоянии;
         * выход начинается только после потери обоих. Мышь и pointer
         * приходят парами, поэтому состояние источника идемпотентно.
         */
        let pointerInside = false;
        let focusInside = false;
        let isActiveState = false;
        let exitEndsAt = 0;
        let entranceAnimation = null;
        let pendingRest = null;

        const isActive = () => pointerInside || focusInside;

        const cancelEntrance = () => {
            const animation = entranceAnimation;

            entranceAnimation = null;

            if (animation && typeof animation.cancel === "function") {
                try {
                    animation.cancel();
                } catch {
                    // A detached animation must not break the exit.
                }
            }
        };

        const cancelPendingRest = () => {
            if (!pendingRest) {
                return;
            }

            if (
                pendingRest.type === "frame" &&
                typeof window.cancelAnimationFrame === "function"
            ) {
                window.cancelAnimationFrame(pendingRest.id);
            } else {
                window.clearTimeout(pendingRest.id);
            }

            pendingRest = null;
        };

        const scheduleRest = () => {
            cancelPendingRest();

            const clearRest = () => {
                pendingRest = null;
                tile.style.transform = "";
            };

            if (typeof window.requestAnimationFrame === "function") {
                pendingRest = {
                    type: "frame",
                    id: window.requestAnimationFrame(clearRest),
                };
            } else {
                pendingRest = {
                    type: "timeout",
                    id: window.setTimeout(clearRest, 0),
                };
            }
        };

        /*
         * WAAPI отрисовывает промежуточный кадр, которого ещё нет в
         * inline-стилях. Commit/copy фиксирует его до cancel, чтобы
         * CSS-переход начинался с видимой позиции, а не с прыжка.
         */
        const captureEntranceTransform = () => {
            if (!entranceAnimation) {
                return "";
            }

            if (typeof entranceAnimation.commitStyles === "function") {
                try {
                    entranceAnimation.commitStyles();

                    if (tile.style.transform) {
                        return tile.style.transform;
                    }
                } catch {
                    // Fall through to the computed style below.
                }
            }

            const computed =
                typeof window.getComputedStyle === "function"
                    ? window.getComputedStyle(tile).transform
                    : "";

            if (computed && computed !== "none") {
                return computed;
            }

            return tile.style.transform || hoverTransform;
        };

        const applyActiveState = () => {
            tile.classList.add("is-hovered");
            tile.style.transform = hoverTransform;
            tile.style.boxShadow = hoverShadow;
            tile.style.zIndex = "2";
        };

        const clearActiveState = () => {
            tile.classList.remove("is-hovered");
            tile.style.transform = "";
            tile.style.boxShadow = "";
            tile.style.zIndex = "";
        };

        const playEntrance = () => {
            if (typeof tile.animate !== "function") {
                return;
            }

            cancelEntrance();
            entranceAnimation = tile.animate(
                [
                    { transform: "translateY(0) scale(1) rotate(0deg)" },
                    { transform: "translateY(-13px) scale(1.07) rotate(0.8deg)" },
                    { transform: hoverTransform },
                ],
                {
                    duration: 560,
                    easing: "cubic-bezier(.22, 1.07, .36, 1)",
                }
            );
        };

        const move = () => {
            if (!isActive() || reducedMotion()) {
                return;
            }

            if (isActiveState) {
                return;
            }

            cancelPendingRest();

            /*
             * Возврат в середине выхода продолжает CSS-переход с
             * текущей позиции и не перезапускает вход.
             */
            const interruptedExit = Date.now() < exitEndsAt;

            isActiveState = true;
            applyActiveState();

            if (!interruptedExit) {
                playEntrance();
            }
        };

        const rest = () => {
            if (isActive() || !isActiveState) {
                return;
            }

            isActiveState = false;
            exitEndsAt = Date.now() + GENRE_TILE_EXIT_MS;

            const wasAnimating = Boolean(entranceAnimation);
            const capturedTransform = wasAnimating
                ? captureEntranceTransform()
                : "";

            cancelPendingRest();
            cancelEntrance();
            tile.classList.remove("is-hovered");
            tile.style.boxShadow = "";
            tile.style.zIndex = "";

            if (!wasAnimating) {
                tile.style.transform = "";
                return;
            }

            tile.style.transform =
                capturedTransform || tile.style.transform || hoverTransform;

            // Establish the captured value as the transition start.
            if (typeof window.getComputedStyle === "function") {
                try {
                    window.getComputedStyle(tile).transform;
                } catch {
                    // Ignore a missing computed style in non-visual hosts.
                }
            }

            scheduleRest();
        };

        const resetMotion = () => {
            cancelPendingRest();
            cancelEntrance();
            pointerInside = false;
            focusInside = false;
            isActiveState = false;
            exitEndsAt = 0;
            clearActiveState();
        };

        const setPointerInside = (inside) => {
            if (pointerInside === inside) {
                return;
            }

            pointerInside = inside;

            if (inside) {
                move();
            } else {
                rest();
            }
        };

        const setFocusInside = (inside) => {
            if (focusInside === inside) {
                return;
            }

            focusInside = inside;

            if (inside) {
                move();
            } else {
                rest();
            }
        };

        tile.addEventListener("mouseenter", () => setPointerInside(true));
        tile.addEventListener("pointerenter", () => setPointerInside(true));
        tile.addEventListener("mouseover", (event) => {
            if (!tile.contains(event.relatedTarget)) {
                setPointerInside(true);
            }
        });
        tile.addEventListener("focus", () => setFocusInside(true));
        tile.addEventListener("mouseleave", () => setPointerInside(false));
        tile.addEventListener("pointerleave", () => setPointerInside(false));
        tile.addEventListener("mouseout", (event) => {
            if (!tile.contains(event.relatedTarget)) {
                setPointerInside(false);
            }
        });
        tile.addEventListener("blur", () => setFocusInside(false));

        registerMotionHandler(tile, resetMotion);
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

        let ambientAnimation = null;

        if (!reducedMotion() && typeof ambient.animate === "function") {
            ambientAnimation = ambient.animate(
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

        registerMotionHandler(ambient, () => {
            if (
                ambientAnimation &&
                typeof ambientAnimation.cancel === "function"
            ) {
                try {
                    ambientAnimation.cancel();
                } catch {
                    // A detached ambient animation must not break the change.
                }
            }

            ambientAnimation = null;
            ambient.style.transform = "";
        });

        return ambient;
    }

    function renderCollections() {
        pruneMotionHandlers();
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

        genres.forEach((genre, index) => {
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

    function collectionPageCount(total) {
        return Math.max(
            1,
            Math.ceil(total / COLLECTION_PAGE_SIZE)
        );
    }

    function collectionPageMovies(view) {
        const start = (view.page - 1) * COLLECTION_PAGE_SIZE;

        return view.movies.slice(start, start + COLLECTION_PAGE_SIZE);
    }

    function renderCollectionCards(view) {
        clear(view.grid);

        for (const movie of collectionPageMovies(view)) {
            view.grid.append(
                createMovieCard(movie, {
                    urls: posterUrls(movie),
                })
            );
        }
    }

    function clearCollectionPagination(target) {
        if (!target) {
            return;
        }

        clear(target);
        target.hidden = true;
        target.style.display = "none";
    }

    function renderCollectionPagination(view) {
        const target = view.pagination;

        if (!target) {
            return;
        }

        target.hidden = false;
        target.style.display = "";

        const page = view.page;
        const totalPages = view.totalPages;
        const statusText = `${page} / ${totalPages}`;
        const statusLabel = `Страница ${page} из ${totalPages}`;

        if (view.controls && target.contains(view.controls.prev)) {
            view.controls.prev.disabled = page <= 1;
            view.controls.next.disabled = page >= totalPages;
            view.controls.status.textContent = statusText;
            view.controls.status.setAttribute("aria-label", statusLabel);

            return;
        }

        clear(target);

        const previous = button(
            "← Назад",
            "subtle compact collection-page-prev collection-pagination-prev",
            () => goToCollectionPage(view, view.page - 1),
            {
                disabled: page <= 1,
                attrs: { "aria-label": "Предыдущая страница" },
            }
        );
        const status = node("span", {
            className:
                "collection-page-status collection-pagination-status",
            text: statusText,
            attrs: {
                role: "status",
                "aria-live": "polite",
                "aria-label": statusLabel,
            },
        });
        const next = button(
            "Вперёд →",
            "subtle compact collection-page-next collection-pagination-next",
            () => goToCollectionPage(view, view.page + 1),
            {
                disabled: page >= totalPages,
                attrs: { "aria-label": "Следующая страница" },
            }
        );

        view.controls = { prev: previous, next, status };

        target.append(previous, status, next);
    }

    function goToCollectionPage(view, nextPage) {
        if (!view || view !== collectionView) {
            return;
        }

        if (!isCollectionView(view.genre, view.requestId)) {
            return;
        }

        const grid = $("#movie-grid");

        if (!grid || grid !== view.grid || !view.grid.isConnected) {
            return;
        }

        const page = Math.min(
            Math.max(1, Number(nextPage) || 1),
            view.totalPages
        );

        if (page === view.page) {
            return;
        }

        view.page = page;
        closeCatalogPreview();
        renderCollectionCards(view);
        renderCollectionPagination(view);
    }

    function renderCollectionResults(result, context = {}) {
        const grid = context.grid || $("#movie-grid");

        if (!grid) {
            return;
        }

        const movies = normalizeCollectionMovies(result);
        const pagination =
            context.pagination || $("#collection-pagination");
        const genre =
            context.genre === undefined
                ? grid.dataset.genre || ""
                : context.genre;
        const requestId =
            context.requestId === undefined
                ? collectionRequestId
                : context.requestId;

        if (!movies.length) {
            collectionView = null;
            clear(grid);
            clearCollectionPagination(pagination);
            grid.append(
                node("div", {
                    className: "empty",
                    text:
                        "В этой подборке пока нет фильмов. " +
                        "Ничего не найдено — попробуйте выбрать другой жанр.",
                })
            );
            setCollectionStatus("Нет фильмов");

            return;
        }

        collectionView = {
            genre,
            requestId,
            movies,
            page: 1,
            totalPages: collectionPageCount(movies.length),
            grid,
            pagination: pagination || null,
            controls: null,
        };

        renderCollectionCards(collectionView);
        renderCollectionPagination(collectionView);

        setCollectionStatus(
            `${formatNumber(movies.length)} ${pluralFilms(movies.length)}`
        );
    }

    function renderCollectionError(error, genre) {
        const grid = $("#movie-grid");
        const pagination = $("#collection-pagination");

        if (!grid) {
            return;
        }

        collectionView = null;
        clear(grid);
        clearCollectionPagination(pagination);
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

    async function loadCollection(
        genre,
        controller,
        requestId,
        elements = {}
    ) {
        try {
            const result = await fetchCollection(genre, controller.signal);

            if (
                controller.signal.aborted ||
                !isCollectionView(genre, requestId)
            ) {
                return;
            }

            renderCollectionResults(result, {
                genre,
                requestId,
                grid: elements.grid,
                pagination: elements.pagination,
            });
        } catch (error) {
            if (
                controller.signal.aborted ||
                !isCollectionView(genre, requestId)
            ) {
                return;
            }

            renderCollectionError(error, genre);
        } finally {
            if (collectionAbort === controller) {
                collectionAbort = null;
            }
        }
    }

    function renderCollection(rawGenre) {
        const genre = cleanText(rawGenre, MAX_GENRE_LENGTH);
        const supported = genreSet.has(genre);
        const index = Math.max(0, genres.indexOf(genre));

        pruneMotionHandlers();
        cancelCollectionRequest();
        closeCatalogPreview();
        window.clearTimeout(state.searchTimer);
        state.searchTimer = null;

        if (state.searchAbort) {
            state.searchAbort.abort();
            state.searchAbort = null;
        }

        const requestId = collectionRequestId;
        const controller = new AbortController();
        collectionAbort = controller;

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

        const pagination = node("div", {
            className: "pagination collection-pagination",
            id: "collection-pagination",
            attrs: {
                role: "navigation",
                "aria-label": "Страницы подборки",
            },
        });

        clearCollectionPagination(pagination);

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
            results,
            pagination
        );

        setMain(page);

        if (!supported) {
            controller.abort();
            collectionAbort = null;

            clear(grid);
            clearCollectionPagination(pagination);
            grid.append(
                node("div", {
                    className: "error-state",
                    text: `Жанр «${genre || "неизвестный"}» не найден.`,
                })
            );

            return page;
        }

        return loadCollection(genre, controller, requestId, {
            grid,
            pagination,
        });
    }

    return {
        name: "genreCollections",
        genres,
        COLLECTION_GENRES: genres,
        limit: COLLECTION_LIMIT,
        COLLECTION_LIMIT,
        pageSize: COLLECTION_PAGE_SIZE,
        PAGE_SIZE: COLLECTION_PAGE_SIZE,
        COLLECTION_PAGE_SIZE,
        minYear: COLLECTION_MIN_YEAR,
        COLLECTION_MIN_YEAR,
        genreSlug,
        collectionHash,
        buildCollectionParams,
        fetchCollection,
        normalizeCollectionMovies,
        renderCollections,
        renderIndex: renderCollections,
        renderCollection,
        renderDetail: renderCollection,
        renderCollectionResults,
        renderCollectionError,
        cancelCollectionRequest,
        cancelRequest: cancelCollectionRequest,
        matchRoute,
        titleForRoute,
    };
}

(globalThis.TREVIEWER_FEATURES ||= []).push(feature);
})();
