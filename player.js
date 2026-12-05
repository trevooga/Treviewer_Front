/*
 * Плеер фильма: секция, получение адреса и sandboxed iframe.
 * Модуль получает хелперы app.js через core (см. initFeatures в app.js).
 */
(() => {
"use strict";

const PLAYER_LOAD_ERROR = "Не удалось загрузить плеер.";

// Локальная ошибка с готовым текстом для readApiError (он принимает fallback).
class PlayerError extends Error {}

function feature(core) {
    const {
        api,
        validHttpUrl,
        CONFIG,
        isPositiveID,
        cleanText,
        node,
        readApiError,
    } = core;

    // Плеер встраивается под карточкой фильма и загружается сразу при открытии страницы.
    function render(movie) {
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
            throw new PlayerError(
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

    async function loadPlayer(shell, id, title) {
        try {
            if (!isPositiveID(id)) {
                throw new PlayerError(
                    "Некорректный идентификатор фильма."
                );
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
                    text: readApiError(
                        error,
                        error instanceof PlayerError
                            ? error.message
                            : PLAYER_LOAD_ERROR
                    ),
                })
            );
        }
    }

    return {
        name: "player",
        render,
    };
}

(globalThis.TREVIEWER_FEATURES ||= []).push(feature);
})();
