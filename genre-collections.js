/*
 * Жанровые подборки: сетка жанров, страница жанра, загрузка и карточки.
 * Модуль получает хелперы app.js через core (см. initFeatures в app.js).
 */
(() => {
"use strict";

const MAX_GENRE_LENGTH = 48;
const COLLECTION_LIMIT = 100;
const COLLECTION_MIN_YEAR = 1990;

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
            if (collectionAbort === controller) {
                collectionAbort = null;
            }
        }
    }

    function renderCollection(rawGenre) {
        const genre = cleanText(rawGenre, MAX_GENRE_LENGTH);
        const supported = genreSet.has(genre);
        const index = Math.max(0, genres.indexOf(genre));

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
            collectionAbort = null;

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

    return {
        name: "genreCollections",
        genres,
        COLLECTION_GENRES: genres,
        limit: COLLECTION_LIMIT,
        COLLECTION_LIMIT,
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
