/*
 * Модальное окно входа и регистрации.
 * Модуль получает хелперы app.js через core (см. initFeatures в app.js).
 */
(() => {
"use strict";

function feature(core) {
    const {
        node,
        button,
        createModalHeader,
        openModal,
        closeModal,
        api,
        cleanText,
        utf8Length: coreUtf8Length,
        showToast,
        readApiError,
        setSession,
        emit,
        state,
        refreshSocialState,
        currentRoute,
        navigate,
    } = core;

    // utf8Length is supplied by app.js core; keep a local pure fallback so the
    // feature still validates passwords if an older host omits the export.
    const utf8Length =
        typeof coreUtf8Length === "function"
            ? coreUtf8Length
            : (value) =>
                  new TextEncoder()
                      .encode(String(value))
                      .length;

    function open(mode) {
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
                    id: `auth-${key}`,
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
                            attrs: { for: input.id },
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
            "Латиница, цифры и _",
            {
                minlength: 3,
                maxlength: 32,
                pattern:
                    "[a-zA-Z0-9_]+",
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

                        open(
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

                    setSession(result?.user);
                    emit("login", { user: state.user, password });

                    closeModal();

                    showToast(
                        "Вы вошли в аккаунт.",
                        "success"
                    );

                    refreshSocialState();

                    if (["movie", "profile", "favorites", "friends", "user"].includes(currentRoute().kind)) {
                        navigate();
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
                                open(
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

    return {
        name: "auth",
        open,
    };
}

(globalThis.TREVIEWER_FEATURES ||= []).push(feature);
})();
