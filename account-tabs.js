/*
 * Вкладки аккаунта: избранное, оценки и друзья.
 * Модуль получает хелперы app.js через core (см. initFeatures в app.js).
 */
(() => {
"use strict";

function feature(core) {
    const {
        state,
        api,
        node,
        button,
        showToast,
        readApiError,
        isPositiveID,
        cleanText,
        lineIcon,
        fetchMovies,
        fetchMovieEntries,
        createMovieCard,
        createSkeletons,
        emit,
        ext,
    } = core;

    async function renderFavorites(target) {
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

    async function renderMarks(target) {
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
            await renderMarks(target);
        }
    }

    async function renderFriends(target, { showHeading = true } = {}) {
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
                                    await renderFriends(target, { showHeading });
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

    return {
        name: "accountTabs",
        renderFavorites,
        renderMarks,
        renderFriends,
    };
}

(globalThis.TREVIEWER_FEATURES ||= []).push(feature);
})();
