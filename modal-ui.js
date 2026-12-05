/*
 * Модальные окна: заголовок, открытие/закрытие, inert-фон, возврат фокуса
 * и подтверждающий диалог. Модуль получает DOM и хелперы app.js только
 * через core (см. initFeatures в app.js).
 */
(() => {
"use strict";

function feature(core) {
    const {
        node,
        button,
        clear,
        showToast,
        readApiError,
    } = core;

    const document =
        core.document ||
        core.modalRoot?.ownerDocument ||
        core.toastRegion?.ownerDocument ||
        core.$?.("#modal-root")?.ownerDocument;

    const modalRoot =
        core.modalRoot ||
        core.$?.("#modal-root") ||
        document.querySelector(
            "#modal-root"
        );

    const toastRegion =
        core.toastRegion ||
        core.$?.("#toast-region") ||
        document.querySelector(
            "#toast-region"
        );

    let modalTrigger = null;
    let modalBackground = [];

    function isOpen() {
        return Boolean(
            modalRoot.childElementCount
        );
    }

    function createModalHeader(
        title
    ) {
        return node(
            "div",
            {
                className:
                    "modal-header",
            },
            [
                node("h2", {
                    id: "modal-title",
                    text: title,
                }),

                node("button", {
                    type: "button",

                    className:
                        "close-button",

                    text: "×",

                    attrs: {
                        "aria-label":
                            "Закрыть",
                    },

                    on: {
                        click:
                            closeModal,
                    },
                }),
            ]
        );
    }

    function openModal(
        content,
        wide = false
    ) {
        if (!modalRoot.firstElementChild) {
            modalTrigger = document.activeElement;
            modalBackground = [...document.body.children].filter((element) =>
                element !== modalRoot && element !== toastRegion && !element.inert
            );
            modalBackground.forEach((element) => { element.inert = true; });
        }

        // Оставляем исключённые поверхности активными и нормализуем флаг inert
        // у дочерних элементов body, добавленных после первого захвата. Фон и
        // триггер повторно не захватываются, а заранее inert-элементы не
        // трогаются: их флаг уже истинный.
        for (const element of document.body.children) {
            if (!modalBackground.includes(element) && !element.inert) {
                element.inert = false;
            }
        }

        clear(modalRoot);

        const dialog =
            node(
                "section",
                {
                    className:
                        `modal ${
                            wide
                                ? "wide"
                                : ""
                        }`,

                    attrs: {
                        role:
                            "dialog",

                        "aria-modal":
                            "true",
                        "aria-labelledby": "modal-title",
                        tabindex: "-1",
                    },
                },
                content
            );

        modalRoot.append(
            dialog
        );

        modalRoot.onclick =
            (event) => {
                if (
                    event.target ===
                    modalRoot
                ) {
                    closeModal();
                }
            };

        const initialFocus = dialog.querySelector("input:not([type='checkbox']), textarea")
            || dialog.querySelector(".close-button")
            || dialog;
        initialFocus.focus({ preventScroll: true });
    }

    function closeModal() {
        if (!modalRoot.firstElementChild) {
            return;
        }

        clear(modalRoot);
        modalRoot.onclick =
            null;
        modalBackground.forEach((element) => { element.inert = false; });
        modalBackground = [];
        if (modalTrigger?.isConnected) {
            modalTrigger.focus({ preventScroll: true });
        }
        modalTrigger = null;
    }

    function openConfirmModal({
        title,
        message,
        confirmText,
        danger = false,
        onConfirm,
    }) {
        const content =
            node("div");

        const confirm =
            button(
                confirmText,

                danger
                    ? "danger"
                    : "primary",

                async () => {
                    confirm.disabled =
                        true;

                    try {
                        await onConfirm();

                        closeModal();
                    } catch (error) {
                        showToast(
                            readApiError(
                                error
                            ),
                            "error"
                        );

                        confirm.disabled =
                            false;
                    }
                }
            );

        content.append(
            createModalHeader(
                title
            ),

            node("p", {
                className:
                    "muted",

                text:
                    message,
            }),

            node(
                "div",
                {
                    className:
                        "form-actions",
                },
                [
                    button(
                        "Отмена",
                        "subtle",
                        closeModal
                    ),

                    confirm,
                ]
            )
        );

        openModal(content);
    }

    return {
        name: "modalUI",
        createModalHeader,
        openModal,
        closeModal,
        openConfirmModal,
        isOpen,
    };
}

(globalThis.TREVIEWER_FEATURES ||= []).push(feature);
})();
