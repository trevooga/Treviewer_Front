/*
 * Страница фильма: загрузка фильма и первой страницы комментариев, состояния
 * загрузки/ошибки с повтором, композиция блоков и поведение маршрута.
 *
 * Модуль получает все зависимости app.js только через core (см. initFeatures).
 * Маршрутизация, сессия, setMain, общие DOM-примитивы, реализации
 * movie-detail/player/profile/comments и social-state остаются в app.js и
 * других фичах. Модуль не читает глобальный реестр фич и не создаёт
 * изменяемых глобальных переменных.
 */
(() => {
"use strict";

function feature(core) {
    const {
        node,
        button,
        clear,
        $,
        setMain,
        api,
        currentRoute,
        isSignedIn,
        readApiError,
        createDetailHero,
        createPeople,
        createMarkSection,
        createPlayerSection,
        createReviewSection,
        createTagSection,
        hasProfile,
        renderComments,
        refreshSocialState,
        validHttpUrl,
    } = core;

    const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
    const THEME_COLORS = [
        ["background", "--movie-background"],
        ["surface", "--movie-surface"],
        ["accent", "--movie-accent"],
        ["text", "--movie-text"],
    ];

    let activePage = null;

    function isActiveMoviePage(page, id) {
        return (
            activePage === page &&
            page.isConnected === true &&
            currentRoute().kind === "movie" &&
            currentRoute().id === id
        );
    }

    function isHexColor(value) {
        return typeof value === "string" && HEX_COLOR.test(value);
    }

    function cssUrl(value) {
        return `url("${String(value).replace(/["\\\n\r\f]/g, "\\$&")}")`;
    }

    /*
     * Палитра принимается только целиком: все четыре цвета должны быть
     * строгими #RRGGBB, а постер — проходить существующую проверку URL.
     * Иначе тема не применяется и статья остаётся нейтральной.
     */
    function createMovieTheme(movie) {
        const palette = movie?.palette;

        if (!palette || typeof palette !== "object") {
            return null;
        }

        const colors = {};

        for (const [name] of THEME_COLORS) {
            if (!isHexColor(palette[name])) {
                return null;
            }

            colors[name] = palette[name];
        }

        if (typeof validHttpUrl !== "function") {
            return null;
        }

        const poster = validHttpUrl(movie?.poster?.preview_url);

        return poster
            ? { colors, poster: poster.href }
            : null;
    }

    function applyMovieTheme(article, movie) {
        const theme = createMovieTheme(movie);

        if (!theme) {
            return false;
        }

        for (const [name, property] of THEME_COLORS) {
            article.style.setProperty(property, theme.colors[name]);
        }

        article.style.setProperty("--movie-poster", cssUrl(theme.poster));
        article.dataset.movieTheme = "true";

        return true;
    }

    function createBackLink() {
        return node("a", {
            className:
                "back-link",

            href: "#/",

            text:
                "← Вернуться к каталогу",
        });
    }

    async function render(id) {
        const page =
            node("article", {
                className:
                    "detail",
            });

        page.append(
            createBackLink(),

            node("div", {
                className:
                    "skeleton h-440",
            })
        );

        activePage = page;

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

            if (!isActiveMoviePage(page, id)) {
                return;
            }

            clear(page);

            const profileAvailable =
                hasProfile();

            page.append(
                createBackLink(),

                createDetailHero(
                    movie
                ),

                createPlayerSection(
                    movie
                ),

                createPeople(
                    movie
                ),

                profileAvailable
                    ? createReviewSection(movie, id)
                    : createMarkSection(movie),

                profileAvailable
                    ? createTagSection(movie)
                    : undefined,

                renderComments(
                    id,
                    Array.isArray(
                        comments
                    )
                        ? comments
                        : []
                )
            );

            applyMovieTheme(page, movie);

            if (!isActiveMoviePage(page, id)) {
                return;
            }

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
                createBackLink(),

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
                    () => {
                        if (
                            isActiveMoviePage(
                                page,
                                id
                            )
                        ) {
                            render(id);
                        }
                    }
                )
            );
        }
    }

    return {
        name: "moviePage",
        render,
    };
}

(globalThis.TREVIEWER_FEATURES ||= []).push(feature);

})();
