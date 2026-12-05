/*
 * Каркас личного кабинета: вкладки, настройки профиля и удаление аккаунта.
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
        clear,
        $,
        setMain,
        showToast,
        readApiError,
        openModal,
        closeModal,
        createModalHeader,
        requireAuth,
        cleanText,
        utf8Length,
        storeUserCache,
        renderHeader,
        signOut,
        emit,
        ext,
        renderFavoritesTab,
        renderMarksTab,
        renderFriendsTab,
    } = core;

    async function render() {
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
        const heading = node("h1", {
            text:
                cleanText(
                    state.user
                        ?.display_name ||
                        "Моё кино",
                    50
                ),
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

                            heading,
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

                                render();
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

            heading.textContent =
                state.user.display_name;

            storeUserCache(state.user);

            renderHeader();

            await renderTab();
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

    async function renderTab() {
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

    return {
        name: "accountShell",
        render,
        renderTab,
    };
}

(globalThis.TREVIEWER_FEATURES ||= []).push(feature);
})();
