/*
 * Поиск и фильтры каталога: форма поиска, панель фильтров, чипы и сброс.
 * Модуль получает хелперы app.js через core (см. initFeatures в app.js).
 */
(() => {
"use strict";

function feature(core) {
    const {
        CONFIG,
        MAX_QUERY_LENGTH,
        state,
        node,
        button,
        clear,
        lineIcon,
        showToast,
        cleanSearchInput,
        searchMovies,
        renderCatalog,
        focusCatalogHeading,
    } = core;

    function createCatalogSearch(filterTrigger) {
        const searchPanel =
            node("form", {
                className: "search-panel",
                attrs: { role: "search" },

                on: {
                    submit: (event) => {
                        event.preventDefault();

                        state.filters.page = 1;

                        window.clearTimeout(
                            state.searchTimer
                        );

                        searchMovies();

                        focusCatalogHeading();
                    },
                },
            });

        const input =
            node("input", {
                id: "hero-search",

                type: "search",

                value:
                    state.filters.query,

                placeholder:
                    "Фильм или сериал",

                attrs: {
                    autocomplete: "off",

                    maxlength:
                        MAX_QUERY_LENGTH,

                    "aria-label":
                        "Поиск фильма",
                },

                on: {
                    input: (event) => {
                        /*
                         * НЕ trim().
                         *
                         * Иначе пользователь не может
                         * нормально поставить пробел.
                         */
                        state.filters.query =
                            cleanSearchInput(
                                event.target.value
                            );

                        state.filters.page = 1;

                        /*
                         * Возвращаем именно очищенное
                         * от control chars значение.
                         *
                         * Пробелы сохраняются.
                         */
                        event.target.value =
                            state.filters.query;

                        window.clearTimeout(
                            state.searchTimer
                        );

                        state.searchTimer =
                            window.setTimeout(
                                () => {
                                    searchMovies();
                                },
                                CONFIG.searchDebounceMs
                            );
                    },
                },
            });

        searchPanel.append(
            node(
                "div",
                {
                    className:
                        "search-wrap",
                },
                [
                    lineIcon("M15 15l4 4M16 11a5 5 0 1 1-10 0 5 5 0 0 1 10 0Z"),
                    input,
                    button(lineIcon("M5 12h14m-5-5 5 5-5 5"), "search-submit", null, {
                        attrs: { type: "submit", "aria-label": "Найти", title: "Найти" },
                    }),
                ]
            )
        );

        searchPanel.append(filterTrigger);
        return searchPanel;
    }

    function createFilters() {
        const panel =
            node("aside", {
                className:
                    "filter-panel panel",

                id: "filter-panel",

                attrs: {
                    "aria-label":
                        "Фильтры каталога",
                },
            });

        const addGroup =
            (label, content) =>
                panel.append(
                    node(
                        "fieldset",
                        {
                            className:
                                "filter-group",
                        },
                        [
                            node("legend", {
                                text: label,
                            }),

                            content,
                        ]
                    )
                );

        const maxYear =
            new Date().getFullYear() + 2;

        const yearFrom =
            filterInput("yearFrom", "От", { min: 1888, max: maxYear });

        const yearTo =
            filterInput("yearTo", "До", { min: 1888, max: maxYear });

        addGroup(
            "Год выпуска",
            node(
                "div",
                {
                    className: "range",
                },
                [
                    yearFrom,
                    yearTo,
                ]
            )
        );

        const ratingFrom =
            filterInput("ratingFrom", "От", { min: 0, max: 10, step: "0.1" });

        const ratingTo =
            filterInput("ratingTo", "До", { min: 0, max: 10, step: "0.1" });

        addGroup(
            "Рейтинг Кинопоиска",
            node(
                "div",
                {
                    className: "range",
                },
                [
                    ratingFrom,
                    ratingTo,
                ]
            )
        );

        const type =
            node("select", {
                attrs: { "aria-label": "Тип" },
                value:
                    state.filters.type,

                on: {
                    change: (e) => {
                        state.filters.type =
                            e.target.value;
                    },
                },
            });

        [
            ["", "Любой тип"],
            ["movie", "Фильм"],
            ["tv-series", "Сериал"],
            ["cartoon", "Мультфильм"],
            [
                "animated-series",
                "Мультсериал",
            ],
            ["anime", "Аниме"],
        ].forEach(
            ([value, text]) => {
                type.append(
                    node("option", {
                        value,
                        text,

                        attrs:
                            value ===
                            state.filters.type
                                ? {
                                      selected:
                                          "selected",
                                  }
                                : undefined,
                    })
                );
            }
        );

        addGroup(
            "Тип",
            type
        );

        const sort =
            node("select", {
                attrs: { "aria-label": "Сортировка" },
                value:
                    state.filters.sort,

                on: {
                    change: (e) => {
                        state.filters.sort =
                            e.target.value;
                    },
                },
            });

        [
            [
                "rating_desc",
                "Рейтинг: выше",
            ],
            [
                "rating_asc",
                "Рейтинг: ниже",
            ],
            [
                "year_desc",
                "Сначала новинки",
            ],
            [
                "year_asc",
                "Сначала старые",
            ],
            [
                "votes_desc",
                "Больше оценок",
            ],
        ].forEach(
            ([value, text]) => {
                sort.append(
                    node("option", {
                        value,
                        text,

                        attrs:
                            value ===
                            state.filters.sort
                                ? {
                                      selected:
                                          "selected",
                                  }
                                : undefined,
                    })
                );
            }
        );

        addGroup(
            "Сортировка",
            sort
        );

        addGroup(
            "Жанры",
            chipsSelect(
                "genre",
                "Выберите жанр",
                CONFIG.filterOptions.genres
            )
        );

        addGroup(
            "Страны",
            chipsSelect(
                "country",
                "Выберите страну",
                CONFIG.filterOptions.countries
            )
        );

        panel.append(
            node(
                "div",
                {
                    className:
                        "filter-actions",
                },
                [
                    button(
                        "Применить",
                        "primary compact",
                        () => {
                            state.filters.page = 1;
                            searchMovies();
                        }
                    ),

                    button(
                        "Сбросить",
                        "subtle compact",
                        () => {
                            resetFilters();
                            renderCatalog(true);
                        }
                    ),
                ]
            )
        );

        return panel;
    }

    // Числовое поле фильтра, привязанное к state.filters[key].
    function filterInput(key, label, { min, max, step = 1 }) {
        return node("input", {
            type: "number",

            value: state.filters[key],

            placeholder: label,

            attrs: {
                min,
                max,
                step,
                "aria-label": label,
            },

            on: {
                change: (e) => {
                    state.filters[key] =
                        cleanNumericInput(
                            e.target.value,
                            min,
                            max,
                            step
                        );
                },
            },
        });
    }

    function cleanNumericInput(
        value,
        min,
        max,
        step
    ) {
        if (
            String(value).trim() === ""
        ) {
            return "";
        }

        const number =
            Number(value);

        if (
            !Number.isFinite(number) ||
            number < min ||
            number > max
        ) {
            return "";
        }

        return step
            ? String(
                  Math.round(
                      number /
                          Number(step)
                  ) *
                      Number(step)
              )
            : String(
                  Math.trunc(number)
              );
    }

    function chipsSelect(
        key,
        placeholder,
        values
    ) {
        const wrapper =
            node("div");

        const chips =
            node("div", {
                className: "chips",
            });

        const renderChips = () => {
            clear(chips);

            state.filters[key].forEach(
                (value) => {
                    const remove =
                        node("button", {
                            type: "button",
                            text: "×",

                            attrs: {
                                "aria-label":
                                    `Удалить «${value}»`,
                            },

                            on: {
                                click: () => {
                                    state.filters[key] =
                                        state.filters[
                                            key
                                        ].filter(
                                            (item) =>
                                                item !==
                                                value
                                        );

                                    renderChips();
                                },
                            },
                        });

                    chips.append(
                        node(
                            "span",
                            {
                                className:
                                    "chip",
                            },
                            [
                                node("span", {
                                    text: value,
                                }),

                                remove,
                            ]
                        )
                    );
                }
            );
        };

        const input =
            node("select", {
                attrs: {
                    "aria-label":
                        placeholder,
                },
            });

        input.append(
            node("option", {
                value: "",
                text: placeholder,
            })
        );

        values.forEach(
            (value) =>
                input.append(
                    node("option", {
                        value,
                        text: value,
                    })
                )
        );

        const add = () => {
            const value =
                values.includes(
                    input.value
                )
                    ? input.value
                    : "";

            if (!value) {
                return;
            }

            if (
                state.filters[key]
                    .length >= 20
            ) {
                return showToast(
                    "Можно указать до 20 значений в этом фильтре.",
                    "error"
                );
            }

            if (
                !state.filters[key]
                    .includes(value)
            ) {
                state.filters[key].push(
                    value
                );
            }

            input.value = "";

            renderChips();
        };

        input.addEventListener(
            "change",
            add
        );

        wrapper.append(
            chips,

            node(
                "div",
                {
                    className:
                        "filter-add",
                },
                [input]
            )
        );

        renderChips();

        return wrapper;
    }

    function resetFilters() {
        state.filters = {
            query: "",
            page: 1,
            limit: state.filters.limit,

            yearFrom: "",
            yearTo: "",

            ratingFrom: "",
            ratingTo: "",

            type: "",

            sort: "rating_desc",

            genre: [],
            country: [],
        };
    }

    return {
        name: "catalogControls",
        createCatalogSearch,
        createFilters,
        resetFilters,
    };
}

(globalThis.TREVIEWER_FEATURES ||= []).push(feature);
})();
