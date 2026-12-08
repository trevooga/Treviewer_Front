/*
 * Карточки фильмов, постеры и встроенное превью каталога.
 * Модуль получает зависимости app.js только через core (см. initFeatures).
 * Поиск, композиция страницы, маршрутизация и данные фильма остаются в других
 * модулях; здесь нет обращения к реестру фич или чужим feature-объектам.
 */
(() => {
"use strict";

function feature(core) {
    const {
        api,
        node,
        button,
        $,
        cleanText,
        validHttpUrl,
        isPositiveID,
        lineIcon,
        readableType,
        posterUrls,
        reducedMotion,
        createMovieTheme,
        applyMovieTheme,
        clearMovieTheme,
    } = core;

    let catalogPreview = null;
    let closingCatalogPanel = null;

    function closeCatalogPreview(restoreFocus = false) {
        closingCatalogPanel?.remove();
        closingCatalogPanel = null;
        if (!catalogPreview) {
            return;
        }
        const { card, panel, controller } = catalogPreview;
        catalogPreview = null;
        clearMovieTheme(panel);
        controller.abort();
        card.setAttribute("aria-expanded", "false");
        card.removeAttribute("aria-controls");
        if (restoreFocus && card.isConnected) {
            card.focus({ preventScroll: true });
        }

        if (!restoreFocus || reducedMotion()) {
            panel.remove();
            return;
        }

        panel.inert = true;
        panel.classList.add("closing");
        const animations = panel.getAnimations?.() || [];
        if (!animations.length) {
            panel.remove();
            return;
        }
        closingCatalogPanel = panel;
        Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
            panel.remove();
            if (closingCatalogPanel === panel) {
                closingCatalogPanel = null;
            }
        });
    }

    function isCatalogPreviewCard(card) {
        return catalogPreview?.card === card;
    }

    function positionCatalogPreview() {
        if (!catalogPreview) {
            return;
        }
        const { card, panel } = catalogPreview;
        const grid = card.parentElement;
        const cards = [...grid.children].filter((child) => child !== panel);
        const columns = window.getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/).length;
        const rowEnd = (Math.floor(cards.indexOf(card) / columns) + 1) * columns;
        const next = cards[rowEnd] || null;
        if (panel.parentElement !== grid || panel.nextElementSibling !== next) {
            grid.insertBefore(panel, next);
        }
    }

    function isActivePreview(preview, card) {
        return (
            catalogPreview === preview &&
            preview.card === card &&
            preview.panel.isConnected === true &&
            preview.card.isConnected === true &&
            preview.controller.signal.aborted === false
        );
    }

    async function openCatalogPreview(card, movie) {
        const alreadyOpen = catalogPreview?.card === card;
        closeCatalogPreview(alreadyOpen);
        if (alreadyOpen) {
            return;
        }

        const id = Number(movie.id);
        const title = node("h2", {
            id: "film-preview-title",
            text: cleanText(movie.name || "Фильм", 150),
            attrs: { tabindex: "-1" },
        });
        const details = node("div", { className: "film-preview-details" });
        const panel = node("section", {
            id: "film-preview",
            className: "film-preview",
            attrs: { "aria-labelledby": title.id },
        }, node("div", { className: "film-preview-inner" }, [
            posterElement(movie, "film-preview-poster", false, { urls: posterUrls(movie) }),
            node("div", { className: "film-preview-copy" }, [
                title, details,
                node("div", { className: "film-preview-actions" }, [
                    node("a", { className: "button primary", href: `#/movie/${id}/watch`, text: "Смотреть" }),
                    node("a", { className: "button subtle", href: `#/movie/${id}`, text: "Подробнее" }),
                ]),
            ]),
            button("×", "film-preview-close", () => closeCatalogPreview(true),
                { attrs: { "aria-label": "Закрыть краткую карточку" } }),
        ]));
        const controller = new AbortController();
        const preview = { card, panel, controller };
        catalogPreview = preview;
        card.setAttribute("aria-expanded", "true");
        card.setAttribute("aria-controls", panel.id);
        positionCatalogPreview();
        paintCatalogPreview(details, movie);
        title.focus({ preventScroll: true });
        const navigationHeight = $(".mobile-nav")?.offsetHeight || 0;
        const openingBottom = panel.getBoundingClientRect().top + panel.firstElementChild.scrollHeight;
        if (openingBottom > window.innerHeight - navigationHeight) {
            panel.scrollIntoView({ block: "start", behavior: reducedMotion() ? "instant" : "smooth" });
        }

        try {
            const full = await api(`/api/v1/movies/${id}`, { auth: false, signal: controller.signal });
            if (!isActivePreview(preview, card)) {
                return;
            }
            paintCatalogPreview(details, { ...movie, ...full }, movie);
            const theme = createMovieTheme({
                palette: full?.palette,
                poster: { preview_url: posterUrls(movie)[0] },
            });
            if (theme) {
                applyMovieTheme(panel, theme);
            } else {
                clearMovieTheme(panel);
            }
        } catch {
            // Keep the catalogue metadata and links if the detailed record is unavailable.
            if (isActivePreview(preview, card)) {
                clearMovieTheme(panel);
            }
        }
    }

    function catalogDescription(movie) {
        return cleanText(movie?.short_description, 700) || cleanText(movie?.description, 700);
    }

    function paintCatalogPreview(target, movie, initial = movie) {
        const scores = [["КП", movie.rating?.kp], ["IMDb", movie.rating?.imdb]]
            .filter(([, value]) => Number(value) > 0)
            .map(([label, value]) => node("span", { className: "preview-score", text: `${label} ${Number(value).toFixed(1)}` }));
        const description = catalogDescription(movie) || catalogDescription(initial);
        target.replaceChildren(
            node("p", { className: "metadata", text: [movie.year, readableType(movie.type)].filter(Boolean).join(" · ") }),
            node("div", { className: "preview-scores" }, scores),
            node("p", { className: "description", text: description || "Описание пока недоступно." })
        );
    }

    function posterElement(
        movie,
        className = "",
        decorative = false,
        { urls, onPosterError } = {}
    ) {
        const primary = urls ? null : validHttpUrl(movie?.poster?.preview_url || movie?.poster?.url);
        const sources = urls ?? (primary ? [primary.href] : []);

        const fallback = () => node("span", {
            className: `poster-fallback ${className}`,
            text: cleanText(movie?.name || "Фильм", 80),
            attrs: decorative ? { "aria-hidden": "true" } : {},
        });

        if (!sources.length) {
            return fallback();
        }

        const image =
            node("img", {
                className,

                attrs: {
                    src: sources[0],

                    alt: decorative ? "" :
                        cleanText(
                            movie?.name ||
                                "Постер фильма",
                            100
                        ),

                    loading: "lazy",

                    referrerpolicy:
                        "no-referrer",
                },
            });

        let nextUrl = 1;
        image.addEventListener(
            "error",
            () => {
                if (urls && !image.isConnected) {
                    return;
                }
                if (nextUrl < sources.length) {
                    image.src = sources[nextUrl];
                    nextUrl += 1;
                    return;
                }
                if (onPosterError) {
                    onPosterError();
                    return;
                }
                image.replaceWith(fallback());
            }
        );

        return image;
    }

    function createMovieCard(
        movie,
        options = {}
    ) {
        const id =
            isPositiveID(movie?.id)
                ? Number(movie.id)
                : 0;

        const card =
            node("a", {
                className:
                    "movie-card",

                href:
                    id
                        ? `#/movie/${id}`
                        : "#/",

            });

        const poster =
            node(
                "span",
                {
                    className:
                        "poster-wrap",
                },
                [
                    posterElement(movie, "", true, options),
                ]
            );

        const rating =
            Number(
                movie?.rating?.kp
            );

        if (
            Number.isFinite(rating) &&
            rating > 0
        ) {
            poster.append(
                node("span", { className: "rating-pill" }, [
                    node("span", { className: "visually-hidden", text: "Рейтинг Кинопоиска " }),
                    rating.toFixed(1),
                ])
            );
        }

        const meta =
            [
                movie?.year,
                readableType(
                    movie?.type
                ),
            ]
                .filter(Boolean)
                .join(" · ");

        card.append(
            poster,

            node(
                "span",
                {
                    className:
                        "card-body",
                },
                [
                    node("span", {
                        className:
                            "card-title",

                        text:
                            cleanText(
                                movie?.name ||
                                    "Без названия",
                                120
                            ),
                    }),
                    node("span", {
                        className:
                            "card-meta",

                        text:
                            meta ||
                            "Информация уточняется",
                    }),
                    node("span", { className: "card-arrow", attrs: { "aria-hidden": "true" } },
                        lineIcon("M6 18 18 6M8 6h10v10")),
                ]
            )
        );

        return card;
    }

    return {
        name: "catalogCards",
        posterElement,
        createMovieCard,
        closeCatalogPreview,
        isCatalogPreviewCard,
        positionCatalogPreview,
        openCatalogPreview,
        catalogDescription,
    };
}

(globalThis.TREVIEWER_FEATURES ||= []).push(feature);
})();
