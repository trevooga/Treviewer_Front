/*
 * Композиция страницы каталога, размер страницы и переключатель вида.
 * Модуль получает хелперы app.js через core (см. initFeatures в app.js).
 * Здесь нет поиска/API/кэша, результатов, превью, пагинации и карточек:
 * они остаются в app.js и приходят только через core.
 */
(() => {
"use strict";

function feature(core) {
    const {
        CATALOG_PAGE_SIZES,
        state,
        node,
        button,
        lineIcon,
        createCatalogSearch,
        createFilters,
        createSkeletons,
        setMain,
        checkHealth,
        searchMovies,
        closeCatalogPreview,
        positionCatalogPreview,
    } = core;

    /*
     * Каталог.
     *
     * Ключевой момент:
     *
     * мы сначала создаём DOM каталога,
     * затем устанавливаем его в main,
     * затем на следующем animation frame
     * запускаем поиск.
     *
     * Это исключает ситуацию, когда
     * searchMovies() вызывается раньше,
     * чем #movie-grid реально появился.
     *
     * Первый аргумент — skipHealth: тесты и совместимые вызовы могут
     * пропустить проверку /health. Второй, необязательный, — filtersOpen:
     * исторический renderCatalog(true) после сброса фильтров раскрывает
     * панель фильтров.
     */
    async function render(skipHealth) {
        let shouldSkipHealth = Boolean(skipHealth);
        let shouldOpenFilters = arguments.length > 1 ? Boolean(arguments[1]) : false;

        if (skipHealth && typeof skipHealth === "object") {
            shouldSkipHealth = Boolean(skipHealth.skipHealth);
            shouldOpenFilters = Boolean(skipHealth.filtersOpen);
        } else if (shouldSkipHealth && arguments.length === 1) {
            // renderCatalog(true) после сброса фильтров должен раскрыть панель.
            shouldOpenFilters = true;
        }

        closeCatalogPreview();
        state.catalogCache = null;
        /*
         * Если от предыдущего каталога остался debounce,
         * он больше не должен запускать старый поиск.
         */
        window.clearTimeout(state.searchTimer);
        state.searchTimer = null;

        /*
         * Отменяем предыдущий HTTP-запрос.
         */
        if (state.searchAbort) {
            state.searchAbort.abort();
            state.searchAbort = null;
        }

        const page = document.createDocumentFragment(); // setMain() wraps content in .page-view.

        const results = node("section", {
            attrs: { "aria-labelledby": "catalog-title" },
        });

        const filters = createFilters();
        const disclosure = node("div", {
            className: `filter-disclosure${shouldOpenFilters ? " open" : ""}`,
        }, node("div", { className: "filter-disclosure-body" }, filters));
        filters.inert = !shouldOpenFilters;
        const filterTrigger = button(
            [lineIcon("M5 8h14M5 16h14M9 5v6m6 2v6"), node("span", { className: "filter-trigger-label", text: "Фильтры" }),
                lineIcon("m7 10 5 5 5-5")],
            "subtle filter-trigger",
            () => {
                const open = disclosure.classList.toggle("open");
                filters.inert = !open;
                filterTrigger.setAttribute("aria-expanded", String(open));
            },
            { attrs: { "aria-label": "Фильтры", "aria-controls": filters.id, "aria-expanded": String(shouldOpenFilters) } }
        );

        const grid = node("div", {
            className: `movie-grid catalog-movies view-${state.catalogView}`,
            id: "movie-grid",
        }, createSkeletons(10));

        results.append(
            node(
                "div",
                {
                    className: "results-head catalog-results-head",
                },
                [
                    node("span", {
                        id: "result-count",
                        text: "Загрузка…",
                        attrs: { role: "status" },
                    }),
                    node("div", { className: "catalog-controls" }, [
                        createCatalogPageSize(), createCatalogViewToggle(grid),
                    ]),
                ]
            ),

            grid,

            node("div", {
                className: "pagination",
                id: "pagination",
            })
        );

        page.append(
            createCatalogSearch(filterTrigger),
            disclosure,
            node("div", { className: "catalog-heading" },
                node("h1", { id: "catalog-title", text: "Каталог", attrs: { tabindex: "-1" } })),
            results
        );

        /*
         * Сначала гарантированно вставляем каталог в DOM.
         */
        setMain(page);

        /*
         * Проверка API не должна влиять на загрузку каталога.
         * Запускаем её параллельно, если её не попросили пропустить.
         */
        if (!shouldSkipHealth) {
            checkHealth();
        }

        /*
         * И самое главное:
         * запрос каталога запускается БЕЗ проверок маршрута.
         */
        await searchMovies();
    }

    function createCatalogPageSize() {
        const currentIndex = () => CATALOG_PAGE_SIZES.indexOf(state.filters.limit);
        const select = node("select", {
            attrs: { "aria-label": "Фильмов на странице" },
            on: { change: (event) => changeSize(Number(event.target.value)) },
        }, CATALOG_PAGE_SIZES.map((size) => node("option", { value: size, text: size })));
        const previous = button(lineIcon("m14 6-6 6 6 6"), "page-step", () => step(-1),
            { attrs: { "aria-label": "Меньше фильмов на странице" } });
        const next = button(lineIcon("m10 6 6 6-6 6"), "page-step", () => step(1),
            { attrs: { "aria-label": "Больше фильмов на странице" } });
        const status = node("span", { className: "visually-hidden", attrs: { role: "status" } });
        const stepper = node("div", {
            className: "page-size-stepper",
            attrs: { role: "group", "aria-label": "Фильмов на странице" },
        }, [
            previous,
            node("div", { className: "page-size-window", attrs: { "aria-hidden": "true" } },
                node("div", { className: "page-size-track" },
                    CATALOG_PAGE_SIZES.map((size) => node("span", { text: size })))),
            next, status,
        ]);

        function updateControls() {
            const index = currentIndex();
            select.value = String(state.filters.limit);
            stepper.dataset.size = select.value;
            previous.disabled = index === 0;
            next.disabled = index === CATALOG_PAGE_SIZES.length - 1;
            status.textContent = `${state.filters.limit} фильмов на странице`;
        }

        function changeSize(size) {
            if (!CATALOG_PAGE_SIZES.includes(size) || size === state.filters.limit) {
                return;
            }
            state.filters.limit = size;
            state.filters.page = 1;
            updateControls();
            searchMovies();
        }

        function step(direction) {
            changeSize(CATALOG_PAGE_SIZES[currentIndex() + direction]);
        }

        updateControls();
        return node("div", { className: "page-size" }, [
            stepper,
            node("div", { className: "page-size-native" }, [select, lineIcon("m7 10 5 5 5-5")]),
        ]);
    }

    function createCatalogViewToggle(grid) {
        const group = node("div", {
            className: "view-toggle",
            attrs: { role: "group", "aria-label": "Вид каталога" },
        });

        const views = [
            ["grid", "Сетка", "M5 5h5v5H5zM14 5h5v5h-5zM5 14h5v5H5zM14 14h5v5h-5z"],
            ["list", "Список", "M9 6h10M9 12h10M9 18h10M5 6h.01M5 12h.01M5 18h.01"],
        ];

        for (const [view, label, icon] of views) {
            const control = button(lineIcon(icon), "view-button", () => {
                grid.classList.replace(`view-${state.catalogView}`, `view-${view}`);
                state.catalogView = view;
                positionCatalogPreview();
                localStorage.setItem("treviewer.catalogView", view);
                for (const option of group.children) {
                    option.setAttribute("aria-pressed", String(option === control));
                }
            }, {
                title: label,
                attrs: {
                    "aria-label": label,
                    "aria-pressed": String(state.catalogView === view),
                    "aria-controls": grid.id,
                },
            });
            group.append(control);
        }

        return group;
    }

    return {
        name: "catalogPage",
        render,
    };
}

(globalThis.TREVIEWER_FEATURES ||= []).push(feature);
})();
