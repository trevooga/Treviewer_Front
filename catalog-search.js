/*
 * Поиск каталога: проверка фильтров, параметры запроса, загрузка страниц,
 * кэш видимых страниц, результаты и пагинация.
 * Модуль получает зависимости app.js только через core (см. initFeatures).
 * Композиция страницы, контролы, превью и карточки/постеры остаются в других
 * модулях; здесь нет их реализации и обращения к реестру фич.
 */
(() => {
"use strict";

function feature(core) {
    const {
        CONFIG,
        state,
        api,
        ApiError,
        node,
        button,
        clear,
        $,
        showToast,
        readApiError,
        cleanText,
        isPositiveID,
        formatNumber,
        pluralFilms,
        createSkeletons,
        createMovieCard,
        posterUrls,
        catalogDescription,
        closeCatalogPreview,
        openCatalogPreview,
        isCatalogPreviewCard,
        currentRoute,
        focusCatalogHeading,
    } = core;

    function filterNumber(value) {
        return value === "" ? 0 : Number(value);
    }

    function isValidYear(year) {
        return !year || (Number.isInteger(year) && year > 0);
    }

    function isValidRating(rating) {
        return Number.isFinite(rating) && rating >= 0 && rating <= 10;
    }

    function isOrderedRange(from, to) {
        return !from || !to || from <= to;
    }

    function validateSearchFilters() {
        const f = state.filters;

        const yearFrom = filterNumber(f.yearFrom);
        const yearTo = filterNumber(f.yearTo);
        const ratingFrom = filterNumber(f.ratingFrom);
        const ratingTo = filterNumber(f.ratingTo);

        const yearsValid =
            isValidYear(yearFrom) &&
            isValidYear(yearTo) &&
            isOrderedRange(yearFrom, yearTo);

        if (!yearsValid) {
            throw new ApiError("Проверьте диапазон годов.");
        }

        const ratingsValid =
            isValidRating(ratingFrom) &&
            isValidRating(ratingTo) &&
            isOrderedRange(ratingFrom, ratingTo);

        if (!ratingsValid) {
            throw new ApiError("Проверьте диапазон рейтинга от 0 до 10.");
        }
    }

    // При текстовом запросе Кинопоиск игнорирует фильтры, поэтому шлём только query.
    const SEARCH_FILTER_PARAMS = [
        ["yearFrom", "year_from"],
        ["yearTo", "year_to"],
        ["ratingFrom", "rating_from"],
        ["ratingTo", "rating_to"],
        ["type", "type"],
        ["sort", "sort"],
    ];

    function buildSearchParams(filters) {
        const params = new URLSearchParams();
        const query = String(filters.query || "");

        if (query) {
            params.set("query", query);
        }

        params.set("page", String(filters.page));
        params.set("limit", String(filters.limit));

        if (query) {
            return params;
        }

        SEARCH_FILTER_PARAMS.forEach(([key, name]) => {
            if (filters[key]) {
                params.set(name, filters[key]);
            }
        });

        filters.genre.forEach((value) => params.append("genre", value));
        filters.country.forEach((value) => params.append("country", value));

        return params;
    }

    function isCatalogActive(force) {
        return force || currentRoute().kind === "catalog";
    }

    function renderSearchError(grid, error) {
        clear(grid);

        grid.append(
            node("div", {
                className: "error-state",
                text: readApiError(error, "Не удалось получить каталог."),
            })
        );

        const count = $("#result-count");

        if (count) {
            count.textContent = "Ошибка загрузки";
        }
    }

    function startSearchRequest(grid) {
        state.searchAbort?.abort();
        closeCatalogPreview();
        clear($("#pagination"));

        const count = $("#result-count");

        if (count) {
            count.textContent = "Загрузка…";
        }

        const controller = new AbortController();
        state.searchAbort = controller;
        state.searchRequestId += 1;

        clear(grid);
        grid.append(...createSkeletons(10));

        return controller;
    }

    async function searchMovies(force = false) {
        const grid = $("#movie-grid");

        if (!grid || !isCatalogActive(force)) {
            return;
        }

        try {
            validateSearchFilters();
        } catch (error) {
            showToast(readApiError(error), "error");
            return;
        }

        const controller = startSearchRequest(grid);
        const requestId = state.searchRequestId;

        try {
            const result = await fetchCatalogPage(state.filters, controller.signal);

            if (
                !controller.signal.aborted &&
                requestId === state.searchRequestId &&
                isCatalogActive(force)
            ) {
                renderSearchResults(result);
            }
        } catch (error) {
            if (
                !controller.signal.aborted &&
                requestId === state.searchRequestId
            ) {
                renderSearchError(grid, error);
            }
        }
    }

    // The API accepts up to 50 films per request. Visible catalog pages are
    // assembled incrementally from sequential 50-film batches in the order the
    // provider returns them. Raw API totals are never exposed as an exact page count.
    const API_SEARCH_BATCH_SIZE = 50;

    function catalogCacheKey(filters) {
        return JSON.stringify([
            filters.query,
            filters.yearFrom,
            filters.yearTo,
            filters.ratingFrom,
            filters.ratingTo,
            filters.type,
            filters.sort,
            (filters.genre || []).slice().sort(),
            (filters.country || []).slice().sort(),
            filters.limit,
        ]);
    }

    function catalogCacheFor(filters) {
        const key = catalogCacheKey(filters);

        if (!state.catalogCache || state.catalogCache.key !== key) {
            state.catalogCache = {
                key,
                eligible: [],
                nextApiPage: 1,
                exhausted: false,
                total: null,
            };
        }

        return state.catalogCache;
    }

    function refreshCatalogAfterPosterError(movie, grid, total) {
        const cache = state.catalogCache;
        const cacheKey = catalogCacheKey(state.filters);

        if (!cache || cache.key !== cacheKey) {
            if (!grid.querySelector(".movie-card") && !grid.querySelector(".empty")) {
                grid.append(catalogEmptyState(total > 0));
            }
            return;
        }

        const index = cache.eligible.indexOf(movie);

        if (index === -1) {
            if (!grid.querySelector(".movie-card") && !grid.querySelector(".empty")) {
                grid.append(catalogEmptyState(total > 0));
            }
            return;
        }

        cache.eligible.splice(index, 1);

        const pageSize = state.filters.limit || CONFIG.pageSize;
        const lastEligiblePage = Math.max(1, Math.ceil(cache.eligible.length / pageSize));

        if (state.filters.page > lastEligiblePage) {
            state.filters.page = lastEligiblePage;
        }

        searchMovies();
    }

    async function fetchCatalogPage(filters, signal) {
        const { page, limit } = filters;
        const cache = catalogCacheFor(filters);

        const params = buildSearchParams(filters);
        const visibleStart = (page - 1) * limit;
        const visibleEnd = page * limit;

        // One extra eligible movie tells us whether a next visible page exists.
        const needed = visibleEnd + 1;

        while (!cache.exhausted && cache.eligible.length < needed) {
            params.set("limit", String(API_SEARCH_BATCH_SIZE));
            params.set("page", String(cache.nextApiPage));

            const batch = await api(
                `/api/v1/movies/search?${params}`,
                { signal, auth: false }
            );

            if (signal.aborted) {
                throw new Error("Aborted");
            }

            const docs = Array.isArray(batch?.docs) ? batch.docs : [];

            for (const movie of docs) {
                if (isCompleteCatalogMovie(movie)) {
                    cache.eligible.push(movie);
                }
            }

            if (cache.total === null) {
                cache.total = Number(batch?.total) || 0;
            }

            const batchPage = Number(batch?.page) || cache.nextApiPage;
            const batchTotalPages = Number(batch?.total_pages);
            const likelyExhausted =
                batchTotalPages > 0
                    ? batchPage >= batchTotalPages
                    : docs.length < API_SEARCH_BATCH_SIZE;

            if (likelyExhausted) {
                cache.exhausted = true;
            } else {
                cache.nextApiPage += 1;
            }
        }

        return {
            docs: cache.eligible.slice(visibleStart, visibleEnd),
            total: cache.exhausted ? cache.eligible.length : null,
            page,
            total_pages: cache.exhausted
                ? Math.max(1, Math.ceil(cache.eligible.length / limit))
                : null,
            hasNext: cache.eligible.length > visibleEnd,
        };
    }

    function isCompleteCatalogMovie(movie) {
        return Boolean(
            cleanText(movie?.name, 120)
            && catalogDescription(movie)
            && posterUrls(movie).length
        );
    }

    function catalogEmptyState(serverHasResults) {
        return node("div", {
            className: "empty",
            text: serverHasResults
                ? "На этой странице нет фильмов с названием, описанием и постером."
                : "Ничего не найдено. Попробуйте изменить запрос или фильтры.",
        });
    }

    function renderSearchResults(result) {
        const grid =
            $("#movie-grid");

        if (!grid) {
            return;
        }

        const docs =
            Array.isArray(
                result?.docs
            )
                ? result.docs
                : [];

        const total =
            Number(result?.total) || 0;

        const limit =
            Number(state.filters.limit) ||
            CONFIG.pageSize;

        const movies =
            docs
                .filter(isCompleteCatalogMovie)
                .slice(0, Math.max(1, limit));

        clear(grid);

        if (!movies.length) {
            grid.append(catalogEmptyState(total > 0));
        } else {
            for (const movie of movies) {
                const card = createMovieCard(movie, {
                    urls: posterUrls(movie),
                    onPosterError: () => {
                        if (!card.isConnected) {
                            return;
                        }
                        if (isCatalogPreviewCard(card)) {
                            closeCatalogPreview();
                        }
                        card.remove();
                        refreshCatalogAfterPosterError(movie, grid, total);
                    },
                });
                if (isPositiveID(movie?.id)) {
                    card.setAttribute("aria-expanded", "false");
                    card.addEventListener("click", (event) => {
                        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
                            return;
                        }
                        event.preventDefault();
                        openCatalogPreview(card, movie);
                    });
                }
                grid.append(card);
            }
        }

        const count =
            $("#result-count");

        if (count) {
            count.textContent =
                result?.total === null || result?.total === undefined
                    ? `На странице: ${movies.length}`
                    : total > 0
                        ? `${formatNumber(total)} ${pluralFilms(total)}`
                        : "Нет результатов";
        }

        const page =
            Number(result?.page) ||
            state.filters.page;

        const rawPages =
            result?.total_pages;

        const pages =
            rawPages === null ||
            rawPages === undefined
                ? null
                : Number(rawPages);

        renderPagination(page, pages, {
            hasNext: result?.hasNext !== false,
        });
    }

    function renderPagination(
        page,
        pages,
        { hasNext = true } = {}
    ) {
        const target =
            $("#pagination");

        if (!target) {
            return;
        }

        clear(target);

        if (
            pages !== null &&
            (!Number.isFinite(pages) || pages <= 1)
        ) {
            return;
        }

        const showPageCount =
            Number.isFinite(pages) && pages > 1;

        const nextDisabled =
            !hasNext ||
            (showPageCount && page >= pages);

        target.append(
            button(
                "← Назад",
                "subtle compact",
                () => {
                    if (page > 1) {
                        state.filters.page =
                            page - 1;

                        searchMovies();
                        focusCatalogHeading();
                    }
                },
                {
                    disabled:
                        page <= 1,
                }
            ),

            node("span", {
                text:
                    showPageCount
                        ? `${page} / ${pages}`
                        : `${page}`,
            }),

            button(
                "Вперёд →",
                "subtle compact",
                () => {
                    if (!nextDisabled) {
                        state.filters.page =
                            page + 1;

                        searchMovies();
                        focusCatalogHeading();
                    }
                },
                {
                    disabled:
                        nextDisabled,
                }
            )
        );
    }

    return {
        name: "catalogSearch",
        searchMovies,
        validateSearchFilters,
        renderSearchResults,
    };
}

(globalThis.TREVIEWER_FEATURES ||= []).push(feature);
})();
