"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    app,
    window,
    document,
    flush,
    waitFor,
} = require("./setup");

function featureFactoriesNamed(name) {
    const features = globalThis.TREVIEWER_FEATURES;

    assert.ok(
        Array.isArray(features) && features.length > 0,
        "no TREVIEWER_FEATURES were registered"
    );

    const pattern = new RegExp(`\\bname:\\s*["']${name}["']`);

    return features.filter((factory) => pattern.test(String(factory)));
}

function modalRoot() {
    return document.getElementById("modal-root");
}

function toastRegion() {
    return document.getElementById("toast-region");
}

function lastToast() {
    return toastRegion().lastElementChild;
}

function modalDialog() {
    return modalRoot().querySelector("section.modal");
}

function bodyBackground() {
    return [...document.body.children].filter(
        (element) =>
            element !== modalRoot() &&
            element !== toastRegion() &&
            !element.inert
    );
}

function buttonWithText(root, text) {
    return [...root.querySelectorAll("button")].find(
        (item) => item.textContent === text
    );
}

function makeButton(text) {
    const element = document.createElement("button");

    element.type = "button";
    element.textContent = text;

    return element;
}

function makeInput(type = "text") {
    const input = document.createElement("input");

    input.type = type;

    return input;
}

function deferred() {
    let resolve;
    const promise = new Promise((resolvePromise) => {
        resolve = resolvePromise;
    });

    return { promise, resolve };
}

function resetModalSurface() {
    if (app.isOpen()) {
        app.closeModal();
    } else {
        modalRoot().replaceChildren();
    }

    modalRoot().onclick = null;
    document.querySelectorAll("[inert]").forEach((element) => {
        element.inert = false;
    });
    toastRegion().replaceChildren();
    window.history.replaceState(null, "", "#/");
    app.state.user = null;
}

test.beforeEach(() => {
    resetModalSurface();
});

test("modalUI registers exactly once and the historical app adapters delegate", () => {
    const matches = featureFactoriesNamed("modalUI");

    assert.equal(matches.length, 1, "modalUI must register exactly once");
    assert.ok(app.ext.modalUI, "modalUI feature is missing from ext");
    assert.equal(app.ext.modalUI.name, "modalUI");

    for (const method of [
        "createModalHeader",
        "openModal",
        "closeModal",
        "openConfirmModal",
        "isOpen",
    ]) {
        assert.equal(
            typeof app.ext.modalUI[method],
            "function",
            `modalUI.${method} must be a function`
        );
    }

    const feature = app.ext.modalUI;
    const original = {
        createModalHeader: feature.createModalHeader,
        openModal: feature.openModal,
        closeModal: feature.closeModal,
        openConfirmModal: feature.openConfirmModal,
        isOpen: feature.isOpen,
    };
    const seen = [];
    const sentinel = {};
    const content = document.createElement("div");
    const options = { title: "Проверка" };

    feature.createModalHeader = (title) => {
        seen.push(["createModalHeader", [title]]);
        return sentinel;
    };
    feature.openModal = (modalContent, wide) => {
        seen.push(["openModal", [modalContent, wide]]);
        return sentinel;
    };
    feature.closeModal = () => {
        seen.push(["closeModal", []]);
        return sentinel;
    };
    feature.openConfirmModal = (modalOptions) => {
        seen.push(["openConfirmModal", [modalOptions]]);
        return sentinel;
    };
    feature.isOpen = () => true;

    try {
        assert.equal(app.createModalHeader("Заголовок"), sentinel);
        assert.equal(app.openModal(content), sentinel);
        assert.equal(app.openModal(content, true), sentinel);
        assert.equal(app.closeModal(), sentinel);
        assert.equal(app.openConfirmModal(options), sentinel);
        assert.equal(app.isOpen(), true);
        assert.deepEqual(seen, [
            ["createModalHeader", ["Заголовок"]],
            ["openModal", [content, false]],
            ["openModal", [content, true]],
            ["closeModal", []],
            ["openConfirmModal", [options]],
        ]);

        feature.isOpen = () => 0;
        assert.equal(app.isOpen(), false);
    } finally {
        Object.assign(feature, original);
    }
});

test("openModal composes the header, role/ARIA state, wide class and close button", () => {
    const header = app.createModalHeader("Проверка модального окна");
    const dialogContent = document.createElement("p");

    dialogContent.textContent = "Содержимое";

    app.openModal([header, dialogContent], true);

    const dialog = modalDialog();

    assert.ok(dialog, "modal dialog was not rendered");

    const title = dialog.querySelector("#modal-title");

    assert.equal(dialog.classList.contains("modal"), true);
    assert.equal(dialog.classList.contains("wide"), true);
    assert.equal(dialog.getAttribute("role"), "dialog");
    assert.equal(dialog.getAttribute("aria-modal"), "true");
    assert.equal(dialog.getAttribute("aria-labelledby"), "modal-title");
    assert.equal(dialog.getAttribute("tabindex"), "-1");
    assert.equal(title.textContent, "Проверка модального окна");
    assert.equal(
        dialog.querySelector(".close-button").getAttribute("aria-label"),
        "Закрыть"
    );
    assert.equal(app.isOpen(), true);

    app.closeModal();
    app.openModal([app.createModalHeader("Узкое окно")]);

    const narrow = modalDialog();

    assert.equal(narrow.classList.contains("modal"), true);
    assert.equal(narrow.classList.contains("wide"), false);

    narrow.querySelector(".close-button").click();
    assert.equal(app.isOpen(), false);
});

test("openModal follows the initial-focus priority and fallbacks", () => {
    const input = makeInput();
    const textarea = document.createElement("textarea");
    const close = app.createModalHeader("С приоритетом").querySelector(
        ".close-button"
    );

    app.openModal([
        app.createModalHeader("Форма"),
        input,
        textarea,
    ]);

    assert.equal(document.activeElement, input, "a text input must win focus");
    assert.notEqual(document.activeElement, close);
    app.closeModal();

    app.openModal([
        app.createModalHeader("Текстовая область"),
        textarea,
    ]);

    assert.equal(
        document.activeElement,
        textarea,
        "a textarea must be the fallback focus target"
    );
    app.closeModal();

    app.openModal([
        app.createModalHeader("Только чекбокс"),
        makeInput("checkbox"),
    ]);

    assert.equal(
        document.activeElement,
        modalDialog().querySelector(".close-button"),
        "a checkbox must be skipped in favour of the close button"
    );
    app.closeModal();

    const paragraph = document.createElement("p");

    paragraph.textContent = "Без полей";
    app.openModal([paragraph]);

    assert.equal(
        document.activeElement,
        modalDialog(),
        "the dialog itself is the final focus fallback"
    );
    app.closeModal();
});

test("openModal inerts eligible body children while preserving existing inertness", () => {
    const trigger = makeButton("Открыть");
    const preInert = document.createElement("div");

    preInert.id = "modal-pre-inert";
    preInert.inert = true;
    document.body.append(trigger, preInert);
    trigger.focus();

    const background = bodyBackground();

    try {
        app.openModal([document.createElement("p")]);

        assert.ok(background.length > 0, "expected background elements");
        assert.ok(
            background.every((element) => element.inert === true),
            "all eligible body children must become inert"
        );
        assert.equal(preInert.inert, true, "pre-existing inertness must stay");
        assert.equal(modalRoot().inert, false, "the modal root must stay active");
        assert.equal(
            toastRegion().inert,
            false,
            "the toast region must stay active"
        );

        app.closeModal();

        assert.ok(
            background.every((element) => element.inert === false),
            "closing must restore only the tracked background"
        );
        assert.equal(
            preInert.inert,
            true,
            "pre-existing inertness must not be reset on close"
        );
    } finally {
        if (app.isOpen()) {
            app.closeModal();
        }

        trigger.remove();
        preInert.remove();
    }
});

test("reopening replaces the content without recapturing the background or opener", () => {
    const trigger = makeButton("Исходный триггер");
    const replacementTrigger = makeButton("Новый триггер");
    const firstInput = makeInput();
    const secondInput = makeInput();

    document.body.append(trigger);
    trigger.focus();

    const background = bodyBackground();

    try {
        app.openModal([app.createModalHeader("Первый"), firstInput], true);

        const firstDialog = modalDialog();

        assert.equal(document.activeElement, firstInput);

        document.body.append(replacementTrigger);
        replacementTrigger.focus();
        app.openModal([app.createModalHeader("Второй"), secondInput]);

        const secondDialog = modalDialog();

        assert.notEqual(secondDialog, firstDialog, "content must be replaced");
        assert.equal(
            firstDialog.isConnected,
            false,
            "the replaced dialog must be detached"
        );
        assert.equal(
            document.activeElement,
            secondInput,
            "the replacement modal must focus its own field"
        );
        assert.ok(
            background.every((element) => element.inert === true),
            "the original background must stay inert"
        );
        assert.equal(
            replacementTrigger.inert,
            false,
            "a trigger added after opening was never part of the background"
        );

        app.closeModal();

        assert.equal(
            document.activeElement,
            trigger,
            "close must restore the original opener"
        );
        assert.notEqual(
            document.activeElement,
            replacementTrigger,
            "close must not focus the replacement trigger"
        );
        assert.ok(
            background.every((element) => element.inert === false),
            "close must restore the original background"
        );
        assert.equal(replacementTrigger.inert, false);
        assert.equal(app.isOpen(), false);
    } finally {
        if (app.isOpen()) {
            app.closeModal();
        }

        trigger.remove();
        replacementTrigger.remove();
    }
});

test("close restores focus and inert state for a connected opener", () => {
    const trigger = makeButton("Вернуть фокус");

    document.body.append(trigger);
    trigger.focus();

    const background = bodyBackground();

    try {
        app.openModal([document.createElement("p")]);
        app.closeModal();

        assert.equal(document.activeElement, trigger);
        assert.ok(
            background.every((element) => element.inert === false),
            "the connected opener's background must be restored"
        );
        assert.equal(app.isOpen(), false);
    } finally {
        if (app.isOpen()) {
            app.closeModal();
        }

        trigger.remove();
    }
});

test("close with a disconnected opener does not throw or steal focus", () => {
    const trigger = makeButton("Отсоединённый триггер");

    document.body.append(trigger);
    trigger.focus();

    const background = bodyBackground();

    try {
        app.openModal([document.createElement("p")]);
        trigger.remove();

        assert.doesNotThrow(() => app.closeModal());
        assert.equal(app.isOpen(), false);
        assert.notEqual(
            document.activeElement,
            trigger,
            "a detached opener must not receive focus"
        );
        assert.ok(
            background.every((element) => element.inert === false),
            "background inert state must still be restored"
        );
    } finally {
        if (app.isOpen()) {
            app.closeModal();
        }

        trigger.remove();
    }
});

test("interior clicks keep the modal open while backdrop clicks close it idempotently", () => {
    app.openModal([app.createModalHeader("Клики"), document.createElement("p")]);

    const dialog = modalDialog();

    dialog.click();
    assert.equal(app.isOpen(), true, "an interior click must not close the modal");

    dialog.querySelector("p").click();
    assert.equal(app.isOpen(), true, "a child click must not close the modal");

    modalRoot().click();
    assert.equal(app.isOpen(), false, "a backdrop click must close the modal");
    assert.equal(modalRoot().onclick, null);

    assert.doesNotThrow(() => app.closeModal());
    assert.doesNotThrow(() => app.closeModal());
    assert.equal(app.isOpen(), false);
    assert.equal(modalRoot().childElementCount, 0);
});

test("the real Escape handler closes only an open modal", () => {
    const trigger = makeButton("Escape триггер");

    document.body.append(trigger);
    trigger.focus();

    try {
        app.closeModal();
        window.dispatchEvent(
            new window.KeyboardEvent("keydown", { key: "Escape" })
        );
        assert.equal(app.isOpen(), false, "Escape without a modal is a no-op");

        app.openModal([document.createElement("p")]);
        window.dispatchEvent(
            new window.KeyboardEvent("keydown", { key: "Escape" })
        );

        assert.equal(app.isOpen(), false, "Escape must close an open modal");
        assert.equal(document.activeElement, trigger);

        window.dispatchEvent(
            new window.KeyboardEvent("keydown", { key: "Escape" })
        );
        assert.equal(app.isOpen(), false, "a repeated Escape stays idempotent");
    } finally {
        if (app.isOpen()) {
            app.closeModal();
        }

        trigger.remove();
    }
});

test("confirm success uses Russian labels, disables duplicates, awaits and closes", async () => {
    const pending = deferred();
    let calls = 0;

    app.openConfirmModal({
        title: "Удаление",
        message: "Это действие необратимо.",
        confirmText: "Удалить",
        danger: true,
        onConfirm: () => {
            calls += 1;
            return pending.promise;
        },
    });

    const dialog = modalDialog();
    const confirm = buttonWithText(dialog, "Удалить");
    const cancel = buttonWithText(dialog, "Отмена");
    const close = dialog.querySelector(".close-button");

    assert.equal(dialog.querySelector("#modal-title").textContent, "Удаление");
    assert.match(dialog.textContent, /Это действие необратимо\./);
    assert.ok(confirm, "the confirm button was not rendered");
    assert.ok(cancel, "the cancel button was not rendered");
    assert.equal(confirm.textContent, "Удалить");
    assert.equal(cancel.textContent, "Отмена");
    assert.equal(close.getAttribute("aria-label"), "Закрыть");
    assert.equal(confirm.classList.contains("danger"), true);
    assert.equal(cancel.classList.contains("subtle"), true);
    assert.equal(confirm.disabled, false);
    assert.equal(
        document.activeElement,
        close,
        "without a field the close button receives initial focus"
    );

    confirm.click();

    assert.equal(calls, 1);
    assert.equal(confirm.disabled, true, "the confirm button must disable");
    assert.equal(app.isOpen(), true);
    assert.equal(
        modalDialog(),
        dialog,
        "a pending confirmation must keep the same dialog"
    );

    confirm.click();
    assert.equal(calls, 1, "a disabled confirm must not start another request");
    assert.equal(app.isOpen(), true);

    pending.resolve();

    await waitFor(() => app.isOpen() === false);

    assert.equal(calls, 1);
    assert.equal(modalRoot().childElementCount, 0, "success must clear the dialog");
    assert.equal(toastRegion().childElementCount, 0);
});

test("confirm error formats the API message, keeps the dialog usable and retries on success", async () => {
    const message = "Сервер недоступен. Попробуйте позже.";
    let attempts = 0;

    app.openConfirmModal({
        title: "Удаление",
        message: "Повторите попытку.",
        confirmText: "Удалить",
        onConfirm: async () => {
            attempts += 1;

            if (attempts === 1) {
                throw new app.ApiError(message, 503, "UNAVAILABLE");
            }
        },
    });

    const dialog = modalDialog();
    const confirm = buttonWithText(dialog, "Удалить");
    const cancel = buttonWithText(dialog, "Отмена");

    confirm.click();

    await waitFor(() => lastToast()?.textContent === message);

    assert.match(lastToast().className, /\berror\b/);
    assert.equal(app.isOpen(), true, "the modal must stay open after an error");
    assert.equal(
        modalDialog(),
        dialog,
        "the failed confirmation must stay in the same dialog"
    );
    assert.equal(confirm.disabled, false, "the confirm button must be re-enabled");
    assert.equal(cancel.isConnected, true, "the dialog must remain usable");
    assert.equal(attempts, 1);

    confirm.click();

    await waitFor(() => app.isOpen() === false);

    assert.equal(attempts, 2, "the retry must call onConfirm again");
    assert.equal(lastToast().textContent, message);
    assert.equal(modalRoot().childElementCount, 0);
});

test("confirm uses the generic Russian fallback for non-API errors", async () => {
    app.openConfirmModal({
        title: "Удаление",
        message: "Повторите попытку.",
        confirmText: "Удалить",
        onConfirm: async () => {
            throw new Error("internal secret");
        },
    });

    const confirm = buttonWithText(modalDialog(), "Удалить");

    confirm.click();

    await waitFor(
        () => lastToast()?.textContent === "Операция не выполнена."
    );

    assert.match(lastToast().className, /\berror\b/);
    assert.doesNotMatch(lastToast().textContent, /internal secret/);
    assert.equal(app.isOpen(), true);
    assert.equal(confirm.disabled, false);

    buttonWithText(modalDialog(), "Отмена").click();
    assert.equal(app.isOpen(), false, "cancel must close after a non-API error");
});

test("the real auth and profile callers keep their expected modal behavior", () => {
    const originalUser = app.state.user;
    const startingHash = window.location.hash || "#/";
    const authButton = document.getElementById("auth-button");
    const authFeature = app.ext.auth;
    const originalAuthOpen = authFeature.open;
    const openedModes = [];
    const trigger = makeButton("Открыть профиль");

    try {
        app.state.user = null;
        authFeature.open = (mode) => {
            openedModes.push(mode);
            return originalAuthOpen(mode);
        };

        try {
            authButton.click();
        } finally {
            authFeature.open = originalAuthOpen;
        }

        const loginDialog = modalDialog();

        assert.deepEqual(
            openedModes,
            ["login"],
            "the real auth caller must delegate the login mode"
        );
        assert.equal(app.isOpen(), true, "signed-out auth must open the modal");
        assert.equal(
            loginDialog.querySelector("#modal-title").textContent,
            "С возвращением"
        );
        assert.equal(
            buttonWithText(loginDialog, "Войти").getAttribute("type"),
            "submit",
            "the auth caller must render the login form"
        );
        assert.ok(
            loginDialog.querySelector("#auth-username"),
            "the login username field is missing"
        );
        assert.equal(
            loginDialog.querySelector("#auth-displayName"),
            null,
            "the login mode must not render the registration name field"
        );

        window.dispatchEvent(
            new window.KeyboardEvent("keydown", { key: "Escape" })
        );
        assert.equal(app.isOpen(), false);

        document.body.append(trigger);
        trigger.focus();
        window.history.replaceState(null, "", "#/");

        app.openModal([app.createModalHeader("Профиль")]);
        assert.equal(app.isOpen(), true);

        app.state.user = { id: 7, display_name: "Тест", avatar_url: "" };
        authButton.click();

        assert.deepEqual(
            openedModes,
            ["login"],
            "the signed-in profile caller must not reopen the auth modal"
        );
        assert.equal(
            app.isOpen(),
            false,
            "the signed-in profile caller must close the active modal"
        );
        assert.equal(
            window.location.hash,
            "#/user/7",
            "the profile caller must navigate with the numeric user id"
        );
        assert.equal(
            document.activeElement,
            trigger,
            "closing the profile modal must restore the original opener"
        );
        assert.equal(modalRoot().childElementCount, 0);
    } finally {
        app.state.user = originalUser;
        authFeature.open = originalAuthOpen;

        if (app.isOpen()) {
            app.closeModal();
        }

        trigger.remove();
        window.history.replaceState(null, "", startingHash);
    }
});

test.afterEach(async () => {
    resetModalSurface();
    await flush(0);
});
