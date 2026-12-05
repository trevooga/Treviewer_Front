/*
 * Комментарии к фильму: секция, дерево ответов, формы и действия.
 * Модуль получает хелперы app.js через core (см. initFeatures в app.js).
 */
(() => {
"use strict";

const MAX_COMMENT_LENGTH = 300;
const VISIBLE_REPLIES = 2;

function feature(core) {
    const {
        node,
        button,
        clear,
        $,
        api,
        state,
        isSignedIn,
        cleanText,
        isPositiveID,
        showToast,
        readApiError,
        openConfirmModal,
        openAuthModal,
    } = core;

    function render(movieID, comments) {
        const section = node("section", {
            className: "section",
            id: "comments-section",
        });

        section.append(
            node("div", { className: "section-header" }, [
                node("h2", { text: "Обсуждение" }),

                node("span", {
                    className: "muted",
                    id: "comment-count",
                    text: `${comments.length} ${
                        comments.length === 1
                            ? "комментарий"
                            : "комментариев"
                    }`,
                }),
            ])
        );

        if (isSignedIn()) {
            section.append(createCommentForm(movieID));
        } else {
            section.append(
                node("div", { className: "panel muted" }, [
                    "Чтобы оставить комментарий, ",

                    node("button", {
                        type: "button",
                        className: "text-button",
                        text: "войдите",
                        on: {
                            click: () => openAuthModal("login"),
                        },
                    }),

                    ".",
                ])
            );
        }

        const list = node("div", {
            className: "comments",
            id: "comments-list",
        });

        if (!comments.length) {
            list.append(
                node("div", {
                    className: "empty",
                    text: "Пока нет комментариев. Начните разговор.",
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

    function createComment(comment, movieID) {
        const id = Number(comment?.id);
        const userID = Number(comment?.user_id);

        const item = node("article", {
            className: "comment",
            attrs: { "data-comment-id": id },
        });

        const author = node("a", {
            className: "comment-author",
            href: `#/user/${userID}`,
            text: cleanText(comment?.author_name || "Пользователь", 50),
        });

        const header = node("div", { className: "comment-header" }, author);

        if (state.user?.id === userID) {
            const actions = node("div", { className: "comment-actions" });

            actions.append(
                button("Изменить", "subtle compact", () =>
                    editComment(item, comment, movieID)
                ),

                button("Удалить", "subtle compact", () =>
                    deleteComment(id, item)
                )
            );

            header.append(actions);
        }

        item.append(
            header,

            node("p", {
                text: cleanText(comment?.text, MAX_COMMENT_LENGTH),
            })
        );

        if (isSignedIn()) {
            item.append(
                node("button", {
                    type: "button",
                    className: "text-button reply-button",
                    text: "Ответить",
                    on: {
                        click: () => openReplyForm(item, comment, movieID),
                    },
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
            replies: (replies.get(Number(root.id)) || []).sort(
                (x, y) => x.id - y.id
            ),
        }));
    }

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
            const more = button(
                `Показать ещё ответы: ${hidden}`,
                "text-button show-replies",
                () => {
                    repliesBox
                        .querySelectorAll(".comment[hidden]")
                        .forEach((el) => {
                            el.hidden = false;
                        });
                    more.remove();
                }
            );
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
            attrs: {
                maxlength: MAX_COMMENT_LENGTH,
                rows: 2,
                "aria-label": "Текст ответа",
            },
        });

        const form = node(
            "form",
            {
                className: "comment-form reply-form",
                on: {
                    submit: async (event) => {
                        event.preventDefault();
                        const text = cleanText(
                            textarea.value,
                            MAX_COMMENT_LENGTH
                        );

                        if (!validate(text)) {
                            return;
                        }

                        try {
                            const created = await api(
                                `/api/v1/movies/${movieID}/comments`,
                                {
                                    method: "POST",
                                    body: {
                                        text,
                                        parent_id: Number(comment.id),
                                    },
                                }
                            );

                            form.replaceWith(
                                createComment(
                                    {
                                        id: created?.id,
                                        user_id: state.user?.id,
                                        author_name: state.user?.display_name,
                                        text,
                                        parent_id:
                                            Number(comment.parent_id) ||
                                            Number(comment.id),
                                    },
                                    movieID
                                )
                            );
                        } catch (error) {
                            showToast(readApiError(error), "error");
                        }
                    },
                },
            },
            [
                textarea,
                node("div", { className: "form-actions" }, [
                    button("Ответить", "primary compact", null, {
                        attrs: { type: "submit" },
                    }),
                    button("Отмена", "subtle compact", () => form.remove()),
                ]),
            ]
        );

        repliesBox.append(form);
        textarea.focus();
        textarea.setSelectionRange(
            textarea.value.length,
            textarea.value.length
        );
    }

    function createCommentForm(movieID) {
        const form = node("form", {
            className: "comment-form",
            on: {
                submit: async (event) => {
                    event.preventDefault();

                    const text = cleanText(
                        textarea.value,
                        MAX_COMMENT_LENGTH
                    );

                    if (!validate(text)) {
                        return;
                    }

                    submit.disabled = true;

                    try {
                        const created = await api(
                            `/api/v1/movies/${movieID}/comments`,
                            {
                                method: "POST",
                                body: { text },
                            }
                        );

                        textarea.value = "";
                        counter.textContent = `0 / ${MAX_COMMENT_LENGTH}`;

                        prependComment(
                            {
                                id: created?.id,
                                user_id: state.user?.id,
                                author_name: state.user?.display_name,
                                text,
                            },
                            movieID
                        );

                        showToast("Комментарий опубликован.", "success");
                    } catch (error) {
                        showToast(readApiError(error), "error");
                    } finally {
                        submit.disabled = false;
                    }
                },
            },
        });

        const textarea = node("textarea", {
            placeholder: "Поделитесь впечатлением — до 300 символов",
            attrs: {
                maxlength: MAX_COMMENT_LENGTH,
                "aria-label": "Текст комментария",
            },
        });

        const counter = node("div", {
            className: "counter",
            text: `0 / ${MAX_COMMENT_LENGTH}`,
        });

        textarea.addEventListener("input", () => {
            textarea.value = textarea.value.replace(
                /[\u0000-\u001f\u007f]/g,
                ""
            );

            counter.textContent = `${
                Array.from(textarea.value).length
            } / ${MAX_COMMENT_LENGTH}`;
        });

        const submit = button("Опубликовать", "primary compact", null, {
            attrs: { type: "submit" },
        });

        form.append(textarea, counter, submit);

        return form;
    }

    function validate(text) {
        if (!text || Array.from(text).length > MAX_COMMENT_LENGTH) {
            showToast(
                "Комментарий должен содержать от 1 до 300 символов.",
                "error"
            );

            return false;
        }

        return true;
    }

    async function reloadComments(movieID) {
        try {
            const comments = await api(
                `/api/v1/movies/${movieID}/comments?page=1&limit=50`,
                { auth: false }
            );

            const section = $("#comments-section");

            if (section) {
                const fresh = render(
                    movieID,
                    Array.isArray(comments) ? comments : []
                );

                section.replaceWith(fresh);
            }
        } catch (error) {
            showToast(readApiError(error), "error");
        }
    }

    function prependComment(comment, movieID) {
        if (
            !isPositiveID(comment?.id) ||
            !isPositiveID(comment?.user_id)
        ) {
            return;
        }

        const list = $("#comments-list");

        if (!list) {
            return;
        }

        const empty = $(".empty", list);

        if (empty) {
            clear(list);
        }

        list.prepend(createCommentThread(comment, [], movieID));

        const count = $("#comment-count");

        if (count) {
            const total = list.querySelectorAll(".comment").length;

            count.textContent = `${total} ${
                total === 1 ? "комментарий" : "комментариев"
            }`;
        }
    }

    function editComment(item, comment, movieID) {
        const text = cleanText(comment?.text, MAX_COMMENT_LENGTH);

        const form = node("form", { className: "comment-form" });

        const textarea = node("textarea", {
            value: text,
            attrs: {
                maxlength: MAX_COMMENT_LENGTH,
                "aria-label": "Изменённый комментарий",
            },
        });

        const save = button("Сохранить", "primary compact", null, {
            attrs: { type: "submit" },
        });

        form.addEventListener("submit", async (event) => {
            event.preventDefault();

            const value = cleanText(textarea.value, MAX_COMMENT_LENGTH);

            if (!validate(value)) {
                return;
            }

            save.disabled = true;

            try {
                await api(`/api/v1/comments/${Number(comment.id)}`, {
                    method: "PATCH",
                    body: { text: value },
                });

                item.replaceWith(
                    createComment({ ...comment, text: value }, movieID)
                );

                showToast("Комментарий изменён.", "success");
            } catch (error) {
                showToast(readApiError(error), "error");
            } finally {
                save.disabled = false;
            }
        });

        form.append(
            textarea,

            node("div", { className: "form-actions" }, [
                save,

                button("Отмена", "subtle compact", () =>
                    item.replaceWith(createComment(comment, movieID))
                ),
            ])
        );

        item.replaceChildren(form);

        textarea.focus();
    }

    async function deleteComment(id, item) {
        openConfirmModal({
            title: "Удалить комментарий?",
            message:
                "Комментарий будет удалён без возможности восстановления.",
            confirmText: "Удалить",
            danger: true,
            onConfirm: async () => {
                await api(`/api/v1/comments/${id}`, {
                    method: "DELETE",
                });

                // У корневого комментария вместе с ним удаляются и ответы (каскад в БД).
                const thread = item.parentElement?.classList.contains(
                    "comment-thread"
                )
                    ? item.parentElement
                    : item;

                thread.remove();

                showToast("Комментарий удалён.", "success");
            },
        });
    }

    return {
        name: "comments",
        render,
        validate,
    };
}

(globalThis.TREVIEWER_FEATURES ||= []).push(feature);
})();
