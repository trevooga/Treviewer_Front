/*
 * Презентационные блоки страницы фильма: шапка с постером, люди и запасной
 * выбор оценки. Модуль получает зависимости app.js только через core (см.
 * initFeatures). Маршрут, загрузка фильма и комментариев, плеер, профиль,
 * комментарии и социальное состояние остаются в app.js и других фичах.
 */
(() => {
"use strict";

function feature(core) {
    const {
        node,
        button,
        $,
        cleanText,
        validHttpUrl,
        readableType,
        posterElement,
        isSignedIn,
        isFavorite,
        toggleFavorite,
        getMark,
        setMark,
        createShareButton,
        createFavoriteMovieButton,
    } = core;

    function createDetailHero(movie) {
        const hero =
            node("section", {
                className:
                    "detail-hero",
            });

        hero.append(
            posterElement(
                movie,
                "detail-poster"
            )
        );

        const copy =
            node("div", {
                className:
                    "detail-copy",
            });

        copy.append(
            node("span", {
                className:
                    "eyebrow",

                text:
                    readableType(
                        movie?.type
                    ) || "Кино",
            }),

            node("h1", {
                text:
                    cleanText(
                        movie?.name ||
                            "Без названия",
                        150
                    ),
            })
        );

        const alternative =
            cleanText(
                movie?.alternative_name,
                150
            );

        if (alternative) {
            copy.append(
                node("p", {
                    className:
                        "muted",

                    text:
                        alternative,
                })
            );
        }

        const metadata =
            [
                movie?.year,

                movie?.age_rating
                    ? `${movie.age_rating}+`
                    : "",

                movie?.movie_length
                    ? `${movie.movie_length} мин.`
                    : "",

                Array.isArray(
                    movie?.countries
                )
                    ? movie.countries
                          .map(
                              (country) =>
                                  cleanText(
                                      country?.name,
                                      30
                                  )
                          )
                          .filter(Boolean)
                          .join(", ")
                    : "",
            ].filter(Boolean);

        copy.append(
            node(
                "div",
                {
                    className:
                        "metadata",
                },
                metadata.map(
                    (item) =>
                        node("span", {
                            text: item,
                        })
                )
            )
        );

        const ratingValues =
            [
                ["КП", movie?.rating?.kp],
                [
                    "IMDb",
                    movie?.rating?.imdb,
                ],
                [
                    "TMDb",
                    movie?.rating?.tmdb,
                ],
            ].filter(
                ([, score]) =>
                    Number(score) > 0
            );

        if (ratingValues.length) {
            copy.append(
                node(
                    "div",
                    {
                        className:
                            "ratings",
                    },
                    ratingValues.map(
                        ([name, score]) =>
                            node(
                                "div",
                                {
                                    className:
                                        "score",
                                },
                                [
                                    node(
                                        "b",
                                        {
                                            text:
                                                Number(
                                                    score
                                                ).toFixed(
                                                    1
                                                ),
                                        }
                                    ),

                                    node(
                                        "small",
                                        {
                                            text:
                                                name,
                                        }
                                    ),
                                ]
                            )
                    )
                )
            );
        }

        const description =
            cleanText(
                movie?.description ||
                    movie?.short_description,
                1600
            );

        if (description) {
            copy.append(
                node("p", {
                    className:
                        "description",

                    text:
                        description,
                })
            );
        }

        const actions =
            node("div", {
                className:
                    "detail-actions",
            });

        actions.append(
            createShareButton?.(movie) || "",

            createFavoriteMovieButton?.(movie) || "",

            button(
                isFavorite(
                    Number(movie?.id)
                )
                    ? "♥ В избранном"
                    : "♡ В избранное",

                "subtle favorite-toggle",

                () =>
                    toggleFavorite(
                        Number(movie?.id),
                        actions
                    )
            )
        );

        hero.append(copy);

        copy.append(actions);

        return hero;
    }

    function createPeople(movie) {
        const persons =
            Array.isArray(
                movie?.persons
            )
                ? movie.persons.slice(
                      0,
                      18
                  )
                : [];

        if (!persons.length) {
            return node("section", {
                className:
                    "section",
            });
        }

        const section =
            node(
                "section",
                {
                    className:
                        "section",
                },
                [
                    node(
                        "div",
                        {
                            className:
                                "section-header",
                        },
                        [
                            node("h2", {
                                text:
                                    "В кадре и за кадром",
                            }),
                        ]
                    ),

                    node("div", {
                        className:
                            "people",
                    }),
                ]
            );

        const list =
            $(".people", section);

        persons.forEach(
            (person) => {
                const personNode =
                    node("div", {
                        className:
                            "person",
                    });

                const photo =
                    validHttpUrl(
                        person?.photo
                    );

                if (photo) {
                    personNode.append(
                        node("img", {
                            attrs: {
                                src:
                                    photo.href,

                                alt:
                                    cleanText(
                                        person?.name ||
                                            "Участник",
                                        80
                                    ),

                                loading:
                                    "lazy",

                                referrerpolicy:
                                    "no-referrer",
                            },
                        })
                    );
                } else {
                    personNode.append(
                        node("div", {
                            className:
                                "person-photo",

                            text: "●",
                        })
                    );
                }

                personNode.append(
                    node("span", {
                        text:
                            cleanText(
                                person?.name ||
                                    "Без имени",
                                70
                            ),

                        title:
                            cleanText(
                                person?.name ||
                                    "",
                                70
                            ),
                    })
                );

                list.append(
                    personNode
                );
            }
        );

        return section;
    }

    function createMarkSection(
        movie
    ) {
        const id =
            Number(movie?.id);

        const section =
            node("section", {
                className:
                    "section",
            });

        section.append(
            node(
                "div",
                {
                    className:
                        "section-header",
                },
                [
                    node("h2", {
                        text:
                            "Ваша оценка",
                    }),

                    node("span", {
                        className:
                            "muted",

                        id:
                            "mark-note",

                        text:
                            isSignedIn()
                                ? "Выберите от 1 до 10"
                                : "Войдите, чтобы оценить",
                    }),
                ]
            )
        );

        const picker =
            node("div", {
                className:
                    "mark-picker",

                id:
                    "mark-picker",
            });

        for (
            let score = 1;
            score <= 10;
            score += 1
        ) {
            picker.append(
                node("button", {
                    type: "button",

                    text:
                        score,

                    className:
                        getMark(id) === score
                            ? "active"
                            : "",

                    attrs: {
                        "aria-label":
                            `Оценить на ${score} из 10`,
                    },

                    on: {
                        click: () =>
                            setMark(
                                id,
                                score
                            ),
                    },
                })
            );
        }

        section.append(picker);

        return section;
    }

    return {
        name: "movieDetail",
        createDetailHero,
        createPeople,
        createMarkSection,
    };
}

(globalThis.TREVIEWER_FEATURES ||= []).push(feature);
})();
