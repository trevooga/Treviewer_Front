# Docker-образ фронтенда treviewer: nginx раздаёт статику и проксирует /api на бэкенд.
FROM nginx:1.27-alpine

# Адрес бэкенда, на который проксируются /api/ и /health. Переопределяется при запуске:
#   docker run -e API_UPSTREAM=http://host.docker.internal:9999 ...
ENV API_UPSTREAM=http://host.docker.internal:9999

COPY docker/default.conf.template /etc/nginx/templates/default.conf.template
COPY index.html app.js config.js styles.css /usr/share/nginx/html/

EXPOSE 80
