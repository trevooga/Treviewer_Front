# Docker-образ фронтенда treviewer: nginx без root раздаёт статику и проксирует /api на бэкенд.
FROM ghcr.io/nginx/nginx-unprivileged:1.30.8-alpine

# Обновляем библиотеки Alpine до версий с опубликованными исправлениями безопасности.
USER root
RUN apk upgrade --no-cache libexpat libxml2 zlib

# Адрес бэкенда, на который проксируются /api/ и /health. Переопределяется при запуске:
#   docker run -e API_UPSTREAM=http://host.docker.internal:9999 ...
ENV API_UPSTREAM=http://host.docker.internal:9999

COPY --chown=101:101 docker/default.conf.template /etc/nginx/templates/default.conf.template
COPY --chown=101:101 index.html app.js auth.js comments.js config.js crypto.js profile.js messenger.js player.js account-tabs.js account-shell.js genre-collections.js catalog-controls.js catalog-page.js catalog-search.js catalog-cards.js movie-detail.js social-state.js movie-page.js modal-ui.js styles.css logo.svg /usr/share/nginx/html/

USER 101

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/ || exit 1
