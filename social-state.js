/*
 * Социальное состояние фильма: избранное и оценки пользователя.
 * Модуль получает состояние, API и хелперы app.js только через core
 * (см. initFeatures в app.js). Маршрутизация, сессия, toast/error
 * примитивы и разделяемое состояние остаются в app.js.
 */
(() => {
"use strict";

function feature(core) {
    const {
        state,
        document,
        api,
        $,
        showToast,
        readApiError,
        requireAuth,
        isSignedIn,
        isPositiveID,
        currentRoute,
    } = core;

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

    return {
        name: "socialState",
        refreshSocialState,
        toggleFavorite,
        isValidMark,
        setMark,
    };
}

(globalThis.TREVIEWER_FEATURES ||= []).push(feature);
})();
