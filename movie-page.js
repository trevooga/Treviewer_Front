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
        document: coreDocument,
        createMovieTheme,
        applyMovieTheme,
        clearMovieTheme,
    } = core;

    const pageDocument = coreDocument || globalThis.document;

    let activePage = null;

    function isActiveMoviePage(page, id) {
        return (
            activePage === page &&
            page.isConnected === true &&
            currentRoute().kind === "movie" &&
            currentRoute().id === id
        );
    }

    /*
     * Вся тема маршрута живёт только на body: так её наследуют общий
     * header/navigation, фон страницы и все секции фильма. Сброс
     * синхронно инвалидирует текущий рендер, чтобы поздние ответы,
     * включая повторный заход на тот же id, не могли вернуть тему.
     */
    function themeRoot() {
        return pageDocument?.body || null;
    }

    function clearRouteTheme() {
        const root = themeRoot();

        if (!root || typeof clearMovieTheme !== "function") {
            return false;
        }

        return clearMovieTheme(root);
    }

    function reset() {
        activePage = null;

        return clearRouteTheme();
    }

    function applyRouteTheme(page, id, movie) {
        const root = themeRoot();

        if (
            !root ||
            !isActiveMoviePage(page, id) ||
            typeof createMovieTheme !== "function" ||
            typeof applyMovieTheme !== "function"
        ) {
            return false;
        }

        return applyMovieTheme(root, createMovieTheme(movie));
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
        reset();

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

            applyRouteTheme(page, id, movie);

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
            if (isActiveMoviePage(page, id)) {
                clearRouteTheme();
            }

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
        reset,
    };
}

(globalThis.TREVIEWER_FEATURES ||= []).push(feature);

})();
