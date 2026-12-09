/*
 * Профили, расширенные отзывы, теги к фильмам и настройки профиля.
 * Модуль получает хелперы app.js через core (см. initFeatures в app.js).
 */
(() => {
"use strict";

const CRITERIA = [
    ["atmosphere", "Атмосфера"],
    ["sound", "Звук и музыка"],
    ["acting", "Игра актёров"],
    ["graphics", "Графика"],
    ["sets", "Декорации"],
    ["plot", "Сюжет"],
    ["complexity", "Сложность сюжета"],
];

const MAX_REVIEW_LENGTH = 2000;
const MAX_TAG_LENGTH = 24;

const TAG_STYLES = [
    ["bold", "Жирный"],
    ["glow", "Свечение"],
    ["pixel", "Пиксели"],
    ["underline", "Подчёркнутый"],
];

const TAG_SWATCHES = ["#808080", "#252525", "#454545", "#626262", "#a0a0a0", "#bcbcbc", "#dedede", "#f5f5f5"];

const MEDIA = {
    avatar: { width: 256, height: 256, label: "Аватар", saved: "Аватар обновлён." },
    banner: { width: 1500, height: 500, label: "Обложка", saved: "Обложка обновлена." },
};

const POLICIES = [
    ["all", "Все"],
    ["friends", "Только друзья"],
    ["nobody", "Никто"],
];

function feature(core) {
    const { node, button, api, showToast, readApiError, cleanText, isPositiveID, state } = core;

    let me = null;

    core.on("session", loadMe);
    core.on("login", loadMe);
    core.on("logout", () => {
        me = null;
    });

    async function loadMe() {
        try {
            me = await api("/api/v1/me");
        } catch {
            me = null;
        }
        return me;
    }

    async function ensureMe() {
        return me || loadMe();
    }

    // ---------- Общие элементы ----------

    function overallOf(values) {
        const sum = CRITERIA.reduce((acc, [key]) => acc + Number(values[key] || 0), 0);
        return Math.round((sum / CRITERIA.length) * 10) / 10;
    }

    function scoreClass(value) {
        if (value >= 7.5) {
            return "score-high";
        }
        return value >= 5 ? "score-mid" : "score-low";
    }

    function renderTag(tag) {
        const classes = ["user-tag", ...TAG_STYLES.filter(([key]) => tag[key]).map(([key]) => `tag-${key}`)];
        const element = node("span", { className: classes.join(" "), text: cleanText(tag.text, MAX_TAG_LENGTH) });

        // CSSOM не считается inline-стилем для CSP; цвет заранее проверен сервером (#RRGGBB).
        if (/^#[0-9a-f]{6}$/i.test(tag.color)) {
            element.style.setProperty("--tag-color", tag.color);
        }
        return element;
    }

    function avatarElement(user, size = "md") {
        const wrap = node("span", { className: `avatar avatar-${size}`, attrs: { "aria-hidden": "true" } });
        const url = core.mediaUrl(user?.avatar_url);
        const initial = cleanText(user?.display_name || "?", 50).slice(0, 1).toUpperCase();

        if (url) {
            wrap.append(node("img", {
                attrs: { src: url, alt: "", loading: "lazy", decoding: "async" },
                on: { error: () => wrap.replaceChildren(initial) },
            }));
        } else {
            wrap.append(initial);
        }
        return wrap;
    }

    // Карточка фильма на полке профиля: тег над постером, оценка в углу постера.
    function shelfCard(movie, tag, review) {
        const card = core.createMovieCard(movie);
        const poster = card.querySelector(".poster-wrap");

        if (review && poster) {
            poster.append(node("span", {
                className: `user-mark ${scoreClass(review.overall)}`,
                text: Number(review.overall).toFixed(1),
                title: "Оценка пользователя",
            }));
        }

        return node("div", { className: "shelf-item" }, [
            tag ? node("div", { className: "shelf-tag" }, renderTag(tag)) : null,
            card,
        ]);
    }

    function criteriaBars(review) {
        return node("div", { className: "criteria-bars" }, CRITERIA.map(([key, label]) => {
            const fill = node("span", { className: "criteria-fill" });
            fill.style.setProperty("--value", String(Number(review[key]) / 10));

            return node("div", { className: "criteria-row" }, [
                node("span", { className: "criteria-label", text: label }),
                node("span", { className: "criteria-track" }, fill),
                node("b", { className: "criteria-value", text: String(review[key]) }),
            ]);
        }));
    }

    function reviewCard(review, movie) {
        return node("article", { className: "review-card" }, [
            node("a", { className: "review-poster", href: `#/movie/${review.art_id}` },
                core.posterElement(movie || { id: review.art_id, name: "" })),
            node("div", { className: "review-body" }, [
                node("div", { className: "review-head" }, [
                    node("a", {
                        className: "review-title",
                        href: `#/movie/${review.art_id}`,
                        text: cleanText(movie?.name || `Фильм #${review.art_id}`, 100),
                    }),
                    node("span", {
                        className: `review-overall ${scoreClass(review.overall)}`,
                        text: Number(review.overall).toFixed(1),
                    }),
                ]),
                node("span", {
                    className: `recommend-pill ${review.recommend ? "yes" : "no"}`,
                    text: review.recommend ? "Рекомендует" : "Не рекомендует",
                }),
                criteriaBars(review),
                review.text ? node("p", { className: "review-text", text: review.text }) : null,
            ]),
        ]);
    }

    function reviewCards(reviews, movies) {
        const cards = [];
        const seen = new Set();
        for (const review of reviews) {
            const savedId = Number(review.art_id);
            const movie = movies.get(savedId);
            const id = isPositiveID(movie?.id) ? Number(movie.id) : savedId;
            if (!seen.has(id)) {
                seen.add(id);
                cards.push(reviewCard(review, movie));
            }
        }
        return cards;
    }

    function section(title, content) {
        return node("section", { className: "section profile-section" }, [
            node("div", { className: "section-header" }, node("h2", { text: title })),
            content,
        ]);
    }

    // ---------- Публичный профиль ----------

    // Активный рендер профиля: поздние ответы могут менять только тот
    // .user-page, который всё ещё принадлежит текущему маршруту профиля.
    let activeUserView = null;

    function isActiveUserView(view, id) {
        return Boolean(
            view &&
                activeUserView === view &&
                Number(view.id) === Number(id) &&
                view.page?.isConnected === true
        );
    }

    function isCurrentUserRoute(id) {
        if (typeof core.currentRoute !== "function") {
            return false;
        }

        const route = core.currentRoute();
        return Boolean(route && route.kind === "user" && Number(route.id) === Number(id));
    }

    // Тему профиля можно менять, только пока это тот самый связанный рендер
    // и маршрут всё ещё указывает на него. Иначе поздний ответ не должен
    // ни применять, ни очищать тему чужого представления.
    function ownsActiveProfileView(view, id) {
        return isActiveUserView(view, id) && isCurrentUserRoute(id);
    }

    // Обложка используется как CSS-фон только из доверенного media origin
    // и только по пути обложки этого профиля: API-маршрут баннера (с
    // cache-busting query) или прежний /media/banners/<filename>. Аватары,
    // чужие ID и произвольные URL не подходят.
    function bannerThemeUrl(profile, id) {
        const raw = profile?.banner_url;
        if (typeof raw !== "string" || !raw.trim()) {
            return "";
        }

        let url;
        let api;
        try {
            url = new URL(core.mediaUrl(raw));
            api = new URL(core.CONFIG.apiBaseUrl);
        } catch {
            return "";
        }

        if (
            (url.protocol !== "https:" && url.protocol !== "http:") ||
            url.origin !== api.origin ||
            url.username ||
            url.password
        ) {
            return "";
        }

        const apiBannerPath = `/api/v1/users/${Number(id)}/banner`;
        const isApiBanner = url.pathname === apiBannerPath;
        const isMediaBanner = /^\/media\/banners\/[^/]+$/i.test(url.pathname);

        return isApiBanner || isMediaBanner ? url.href : "";
    }

    function applyProfileTheme(view, id, profile) {
        if (!ownsActiveProfileView(view, id)) {
            return false;
        }

        if (Number(profile?.id) !== Number(id)) {
            core.clearMovieTheme(view.page);
            return false;
        }

        const poster = bannerThemeUrl(profile, id);
        const theme = poster
            ? core.createMovieTheme({ palette: profile?.banner_palette, poster })
            : null;

        if (!theme) {
            core.clearMovieTheme(view.page);
            return false;
        }

        return core.applyMovieTheme(view.page, theme);
    }

    async function renderUser(id) {
        const targetId = Number(id);
        const page = node("div", { className: "user-page" }, core.createSkeletons(1));
        const view = { id: targetId, page };
        activeUserView = view;
        core.setMain(page);

        try {
            const [profile, reviews, tags] = await Promise.all([
                api(`/api/v1/users/${id}`),
                api(`/api/v1/users/${id}/reviews?page=1&limit=50`, { auth: false }),
                api(`/api/v1/users/${id}/tags?page=1&limit=50`, { auth: false }),
            ]);

            if (!isActiveUserView(view, targetId)) {
                return;
            }

            const movieIds = new Set([
                ...reviews.map((r) => r.art_id),
                ...tags.map((t) => t.art_id),
            ]);
            if (profile.favorite_movie_id) {
                movieIds.add(profile.favorite_movie_id);
            }

            const movies = new Map(await core.fetchMovieEntries([...movieIds]));

            if (!isActiveUserView(view, targetId)) {
                return;
            }

            page.replaceChildren(...buildUserPage(profile, reviews, tags, movies));
            applyProfileTheme(view, targetId, profile);
        } catch (error) {
            if (!ownsActiveProfileView(view, targetId)) {
                return;
            }

            core.clearMovieTheme(page);
            page.replaceChildren(node("div", { className: "error-state", text: readApiError(error, "Профиль не найден.") }));
        }
    }

    function buildUserPage(profile, reviews, tags, movies) {
        const reviewByMovie = new Map(reviews.map((r) => [r.art_id, r]));
        const cards = reviewCards(reviews, movies);
        const isOwn = state.user?.id === profile.id;

        const banner = node("div", { className: "profile-banner" });
        const bannerUrl = core.mediaUrl(profile.banner_url);
        if (bannerUrl) {
            banner.append(node("img", { attrs: { src: bannerUrl, alt: "", decoding: "async" } }));
        } else {
            banner.append(core.createLogo("banner"));
        }

        const head = node("div", { className: "profile-head" }, [
            avatarElement(profile, "xl"),
            node("div", { className: "profile-identity" }, [
                node("h1", { text: cleanText(profile.display_name, 50) }),
                node("p", { className: "muted", text: `${cards.length} ${reviewWord(cards.length)}` }),
            ]),
            isOwn ? null : node("div", { className: "profile-actions" }, profileActions(profile)),
        ]);

        let heading = head;
        if (isOwn) {
            const list = node("div", {
                id: "profile-friends-panel",
                className: "profile-friends-panel",
                attrs: { hidden: "" },
            });
            const friends = button("Друзья", "subtle profile-friends-toggle", (event) => {
                const open = list.hidden;
                list.hidden = !open;
                event.currentTarget.setAttribute("aria-expanded", String(open));
                if (open && !list.firstElementChild) {
                    core.renderFriendsTab(list, { showHeading: false });
                }
            }, { attrs: { "aria-controls": list.id, "aria-expanded": "false" } });
            const settings = node("a", { className: "button", href: "#/profile", text: "Настроить профиль" });
            heading = node("div", { className: "own-profile-heading" }, [
                head,
                node("div", { className: "own-profile-actions" }, [friends, settings]),
                list,
            ]);
        }

        const out = [banner, heading];
        const favoriteId = Number(profile.favorite_movie_id);
        const favorite = movies.get(favoriteId);
        if (favorite) {
            out.push(section("Любимый фильм", node("div", { className: "favorite-movie" },
                shelfCard(favorite, tags.find((t) => t.art_id === favoriteId), reviewByMovie.get(favoriteId)))));
        }

        const shelf = tags.filter((t) => movies.has(t.art_id));
        if (shelf.length) {
            out.push(section("Полка", node("div", { className: "movie-grid shelf-grid" },
                shelf.map((t) => shelfCard(movies.get(t.art_id), t, reviewByMovie.get(t.art_id))))));
        }

        out.push(section("Отзывы", cards.length
            ? node("div", { className: "review-list" }, cards)
            : node("div", { className: "empty", text: "Пока нет ни одного отзыва." })));

        return out;
    }

    function reviewWord(n) {
        const forms = { one: "отзыв", few: "отзыва", many: "отзывов", other: "отзыва" };
        return forms[new Intl.PluralRules("ru-RU").select(n)];
    }

    function profileActions(profile) {
        if (!core.isSignedIn()) {
            return [button("Войти, чтобы написать", "subtle", () => core.requireAuth())];
        }

        const actions = [];
        if (profile.can_message && profile.has_keys) {
            actions.push(button("Сообщение", "primary message-action", () => core.emit("compose", { user: profile })));
        } else {
            actions.push(node("span", {
                className: "muted action-hint",
                text: profile.can_message ? "Пользователь ещё не включил сообщения" : "Пользователь ограничил сообщения",
            }));
        }

        if (!profile.is_friend) {
            const add = button("В друзья", "subtle", async () => {
                await core.addFriend(profile.id);
                add.remove();
            });
            actions.push(add);
        }
        return actions;
    }

    // ---------- Отзыв на странице фильма ----------

    function createReviewSection(movie, requestedId = Number(movie.id)) {
        const wrap = node("section", { className: "section review-editor" }, [
            node("div", { className: "section-header" }, node("h2", { text: "Ваша оценка" })),
        ]);

        if (!core.isSignedIn()) {
            wrap.append(node("p", { className: "muted" }, [
                "Чтобы оценить фильм, ",
                node("button", { type: "button", className: "text-button", text: "войдите", on: { click: () => core.requireAuth() } }),
                ".",
            ]));
            return wrap;
        }

        const body = node("div", { className: "panel" }, core.createSkeletons(1));
        wrap.append(body);

        const movieId = Number(movie.id);
        const loadReview = () => api(`/api/v1/me/reviews/${movieId}`);
        const review = requestedId === movieId
            ? loadReview()
            : api(`/api/v1/me/reviews/${requestedId}`).catch((error) => {
                if (error.status === 404) {
                    return loadReview();
                }
                throw error;
            });
        review
            .catch(() => null)
            .then((savedReview) => body.replaceChildren(...reviewForm(movie, savedReview)));

        return wrap;
    }

    function reviewForm(movie, review) {
        const reviewId = review?.art_id ?? movie.id;
        const values = Object.fromEntries(CRITERIA.map(([key]) => [key, review?.[key] || 7]));
        let recommend = review ? review.recommend : true;

        const overall = node("span", { className: "review-overall" });
        const updateOverall = () => {
            const value = overallOf(values);
            overall.textContent = value.toFixed(1);
            overall.className = `review-overall big ${scoreClass(value)}`;
        };

        const rows = CRITERIA.map(([key, label]) => {
            const output = node("b", { className: "criteria-value", text: String(values[key]) });
            const input = node("input", {
                type: "range",
                id: `review-${key}`,
                value: values[key],
                attrs: { min: 1, max: 10, step: 1, "aria-label": label },
                on: {
                    input: (e) => {
                        values[key] = Number(e.target.value);
                        output.textContent = e.target.value;
                        updateOverall();
                    },
                },
            });
            return node("label", { className: "criteria-input", attrs: { for: `review-${key}` } }, [
                node("span", { className: "criteria-label", text: label }),
                input,
                output,
            ]);
        });

        const yes = button("Рекомендую", "compact toggle", () => setRecommend(true));
        const no = button("Не рекомендую", "compact toggle", () => setRecommend(false));
        function setRecommend(value) {
            recommend = value;
            yes.classList.toggle("active", value);
            no.classList.toggle("active", !value);
            yes.setAttribute("aria-pressed", String(value));
            no.setAttribute("aria-pressed", String(!value));
        }
        setRecommend(recommend);

        const counter = node("span", { className: "counter" });
        const text = node("textarea", {
            id: "review-text",
            value: review?.text || "",
            placeholder: "Пара слов о фильме (необязательно)",
            attrs: { maxlength: MAX_REVIEW_LENGTH, rows: 4, "aria-label": "Текст отзыва" },
            on: { input: () => updateCounter() },
        });
        const updateCounter = () => {
            counter.textContent = `${Array.from(text.value).length} / ${MAX_REVIEW_LENGTH}`;
        };
        updateCounter();
        updateOverall();

        const save = button(review ? "Обновить отзыв" : "Сохранить отзыв", "primary", async () => {
            save.disabled = true;
            try {
                await api(`/api/v1/me/reviews/${reviewId}`, {
                    method: "PUT",
                    body: { ...values, recommend, text: text.value.trim() },
                });
                showToast("Отзыв сохранён.", "success");
            } catch (error) {
                showToast(readApiError(error), "error");
            } finally {
                save.disabled = false;
            }
        });

        const remove = review ? button("Удалить", "subtle", async () => {
            try {
                await api(`/api/v1/me/reviews/${reviewId}`, { method: "DELETE" });
                showToast("Отзыв удалён.", "success");
                remove.closest(".panel")?.replaceChildren(...reviewForm(movie, null));
            } catch (error) {
                showToast(readApiError(error), "error");
            }
        }) : null;

        return [
            node("div", { className: "review-summary" }, [
                node("div", {}, [node("span", { className: "muted", text: "Итог" }), overall]),
                node("div", { className: "recommend-toggle" }, [yes, no]),
            ]),
            node("div", { className: "criteria-inputs" }, rows),
            node("div", { className: "field" }, [text, counter]),
            node("div", { className: "form-actions" }, [save, remove]),
        ];
    }

    // ---------- Тег фильма ----------

    function createTagSection(movie) {
        const wrap = node("section", { className: "section tag-editor" }, [
            node("div", { className: "section-header" }, [
                node("h2", { text: "Тег в профиле" }),
                node("span", { className: "muted", text: "Виден на карточке фильма в вашем профиле" }),
            ]),
        ]);

        if (!core.isSignedIn()) {
            return wrap;
        }

        const body = node("div", { className: "panel" }, core.createSkeletons(1));
        wrap.append(body);

        api(`/api/v1/users/${state.user.id}/tags?page=1&limit=50`, { auth: false })
            .then((tags) => tags.find((t) => t.art_id === Number(movie.id)) || null)
            .catch(() => null)
            .then((tag) => body.replaceChildren(...tagForm(movie, tag)));

        return wrap;
    }

    function tagForm(movie, existing) {
        const tag = existing
            ? { ...existing }
            : { text: "", color: TAG_SWATCHES[0], bold: false, glow: false, pixel: false, underline: false };

        const preview = node("div", { className: "tag-preview" });
        const refresh = () => preview.replaceChildren(
            tag.text.trim() ? renderTag(tag) : node("span", { className: "muted", text: "Предпросмотр тега" })
        );

        const text = node("input", {
            id: "tag-text",
            value: tag.text,
            placeholder: "Например: Самая лютая шляпа",
            attrs: { maxlength: MAX_TAG_LENGTH, "aria-label": "Текст тега" },
            on: { input: (e) => { tag.text = e.target.value; refresh(); } },
        });

        const colorInput = node("input", {
            type: "color",
            id: "tag-color",
            value: tag.color,
            attrs: { "aria-label": "Свой цвет" },
            on: { input: (e) => setColor(e.target.value) },
        });

        const swatches = TAG_SWATCHES.map((color) => {
            const swatch = node("button", {
                type: "button",
                className: "swatch",
                title: color,
                attrs: { "aria-label": `Цвет ${color}` },
                on: { click: () => setColor(color) },
            });
            swatch.style.setProperty("--swatch", color);
            return swatch;
        });

        function setColor(color) {
            tag.color = color.toLowerCase();
            colorInput.value = tag.color;
            swatches.forEach((s) => s.classList.toggle("active", s.title === tag.color));
            refresh();
        }

        const styles = TAG_STYLES.map(([key, label]) => node("label", { className: "style-chip" }, [
            node("input", {
                type: "checkbox",
                id: `tag-${key}`,
                checked: tag[key],
                on: { change: (e) => { tag[key] = e.target.checked; refresh(); } },
            }),
            label,
        ]));

        setColor(tag.color);

        const save = button("Сохранить тег", "primary", async () => {
            try {
                // Только поля тега: сервер отклоняет неизвестные поля (например, art_id из ответа API).
                const body = { text: tag.text.trim(), color: tag.color };
                TAG_STYLES.forEach(([key]) => { body[key] = Boolean(tag[key]); });
                await api(`/api/v1/me/tags/${movie.id}`, { method: "PUT", body });
                showToast("Тег сохранён.", "success");
            } catch (error) {
                showToast(readApiError(error), "error");
            }
        });

        const remove = existing ? button("Убрать тег", "subtle", async () => {
            try {
                await api(`/api/v1/me/tags/${movie.id}`, { method: "DELETE" });
                showToast("Тег убран.", "success");
                remove.closest(".panel")?.replaceChildren(...tagForm(movie, null));
            } catch (error) {
                showToast(readApiError(error), "error");
            }
        }) : null;

        return [
            node("div", { className: "tag-row" }, [text, preview]),
            node("div", { className: "swatches" }, [...swatches, colorInput]),
            node("div", { className: "style-chips" }, styles),
            node("div", { className: "form-actions" }, [save, remove]),
        ];
    }

    // ---------- Любимый фильм ----------

    function createFavoriteMovieButton(movie) {
        const id = Number(movie.id);
        const control = button("☆ Любимый фильм", "subtle", toggle);

        ensureMe().then((profile) => paint(profile?.favorite_movie_id === id));

        function paint(active) {
            control.textContent = active ? "★ Любимый фильм" : "☆ Сделать любимым";
            control.classList.toggle("active", active);
        }

        async function toggle() {
            if (!core.requireAuth()) {
                return;
            }
            const profile = await ensureMe();
            const next = profile?.favorite_movie_id === id ? 0 : id;
            try {
                await saveSettings({ favorite_movie_id: next });
                paint(next === id);
                showToast(next ? "Фильм отмечен любимым." : "Любимый фильм убран.", "success");
            } catch (error) {
                showToast(readApiError(error), "error");
            }
        }

        return control;
    }

    async function saveSettings(patch) {
        const profile = await ensureMe();
        const body = {
            message_policy: patch.message_policy ?? profile?.message_policy ?? "all",
            favorite_movie_id: patch.favorite_movie_id ?? profile?.favorite_movie_id ?? 0,
        };
        await api("/api/v1/me/settings", { method: "PATCH", body });
        me = { ...profile, ...body };
    }

    // ---------- Настройки профиля ----------

    // Уменьшает картинку в браузере до нужного размера: на сервер уходит небольшой JPEG.
    async function resizeImage(file, { width, height }) {
        const bitmap = await createImageBitmap(file);
        const scale = Math.max(width / bitmap.width, height / bitmap.height);
        const sw = width / scale;
        const sh = height / scale;
        const canvas = document.createElement("canvas");
        canvas.width = Math.min(width, Math.round(bitmap.width * scale));
        canvas.height = Math.min(height, Math.round(bitmap.height * scale));

        const ctx = canvas.getContext("2d");
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(bitmap, (bitmap.width - sw) / 2, (bitmap.height - sh) / 2, sw, sh, 0, 0, canvas.width, canvas.height);
        bitmap.close?.();

        return new Promise((resolve, reject) => canvas.toBlob(
            (blob) => (blob ? resolve(blob) : reject(new Error("Не удалось обработать картинку."))),
            "image/jpeg",
            0.88
        ));
    }

    function mediaControl(kind, profile, onChange) {
        const spec = MEDIA[kind];
        const preview = node("div", { className: `media-preview media-${kind}` });
        const url = core.mediaUrl(profile?.[`${kind}_url`]);
        if (url) {
            preview.append(node("img", { attrs: { src: url, alt: "" } }));
        }

        const input = node("input", {
            type: "file",
            id: `${kind}-file`,
            className: "visually-hidden",
            attrs: { accept: "image/jpeg,image/png,image/webp" },
            on: {
                change: async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (!file) {
                        return;
                    }
                    if (file.size > 15 * 1024 * 1024) {
                        showToast("Файл больше 15 МБ — выберите картинку поменьше.", "error");
                        return;
                    }
                    try {
                        const blob = await resizeImage(file, spec);
                        await api(`/api/v1/me/media/${kind}`, { method: "PUT", rawBody: blob, contentType: "image/jpeg" });
                        const objectUrl = URL.createObjectURL(blob);
                        const img = node("img", { attrs: { src: objectUrl, alt: "" } });
                        // Картинка уже декодирована — blob больше не нужен в памяти.
                        img.addEventListener("load", () => URL.revokeObjectURL(objectUrl), { once: true });
                        preview.replaceChildren(img);
                        showToast(spec.saved, "success");
                        onChange();
                    } catch (error) {
                        showToast(readApiError(error, error.message), "error");
                    }
                },
            },
        });

        return node("div", { className: "media-control" }, [
            node("span", { className: "field-label", text: `${spec.label} · ${spec.width}×${spec.height}` }),
            preview,
            node("div", { className: "form-actions" }, [
                node("label", { className: "button compact", attrs: { for: `${kind}-file` }, text: "Загрузить" }),
                input,
                button("Убрать", "subtle compact", async () => {
                    try {
                        await api(`/api/v1/me/media/${kind}`, { method: "DELETE" });
                        preview.replaceChildren();
                        onChange();
                    } catch (error) {
                        showToast(readApiError(error), "error");
                    }
                }),
            ]),
        ]);
    }

    function createSettingsPanel() {
        const panel = node("section", { className: "panel settings-panel" }, [
            node("h2", { text: "Профиль на сайте" }),
            core.createSkeletons(1),
        ]);

        loadMe().then((profile) => {
            const policy = node("select", {
                id: "message-policy",
                on: {
                    change: async (e) => {
                        try {
                            await saveSettings({ message_policy: e.target.value });
                            showToast("Настройка сохранена.", "success");
                        } catch (error) {
                            showToast(readApiError(error), "error");
                        }
                    },
                },
            }, POLICIES.map(([value, label]) => node("option", { value, text: label })));
            policy.value = profile?.message_policy || "all";

            panel.replaceChildren(
                node("h2", { text: "Профиль на сайте" }),
                node("div", { className: "media-grid" }, [
                    mediaControl("avatar", profile, loadMe),
                    mediaControl("banner", profile, loadMe),
                ]),
                node("div", { className: "field" }, [
                    node("label", { attrs: { for: "message-policy" }, text: "Кто может писать мне в сообщения" }),
                    policy,
                ]),
                node("p", { className: "muted", text: "Любимый фильм выбирается на странице фильма. Теги и отзывы — там же." }),
                node("a", { className: "button", href: `#/user/${state.user?.id}`, text: "Открыть мой профиль" })
            );
        });

        return panel;
    }

    // Вкладка «Оценки» в кабинете: свои расширенные отзывы.
    async function renderMyReviews(target) {
        target.append(node("h2", { className: "section-title", text: "Мои оценки" }));
        const list = node("div", { className: "review-list" }, core.createSkeletons(2));
        target.append(list);

        try {
            const reviews = await api("/api/v1/me/reviews?page=1&limit=50");
            const movies = new Map(await core.fetchMovieEntries([...new Set(reviews.map((r) => r.art_id))]));
            list.replaceChildren(...(reviews.length
                ? reviewCards(reviews, movies)
                : [node("div", { className: "empty", text: "Вы ещё не оценили ни одного фильма. Оценка ставится на странице фильма." })]));
        } catch (error) {
            list.replaceChildren(node("div", { className: "error-state", text: readApiError(error) }));
        }
    }

    return {
        name: "profile",
        renderMyReviews,
        renderUser,
        createReviewSection,
        createTagSection,
        createFavoriteMovieButton,
        createSettingsPanel,
        avatarElement,
        renderTag,
        overallOf,
        isPositiveID,
    };
}

(globalThis.TREVIEWER_FEATURES ||= []).push(feature);
})();
