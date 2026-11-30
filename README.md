# Treviewer_Front

[![CI](https://github.com/trevooga/Treviewer_Front/actions/workflows/ci.yml/badge.svg)](https://github.com/trevooga/Treviewer_Front/actions/workflows/ci.yml)
[![Release](https://github.com/trevooga/Treviewer_Front/actions/workflows/release.yml/badge.svg)](https://github.com/trevooga/Treviewer_Front/actions/workflows/release.yml)
[![Maintainability](https://qlty.sh/gh/trevooga/projects/Treviewer_Front/maintainability.svg)](https://qlty.sh/gh/trevooga/projects/Treviewer_Front)
[![Code Coverage](https://qlty.sh/gh/trevooga/projects/Treviewer_Front/coverage.svg)](https://qlty.sh/gh/trevooga/projects/Treviewer_Front)
![No build step](https://img.shields.io/badge/build-none-brightgreen)
![Vanilla JS](https://img.shields.io/badge/vanilla-JS-f7df1e?logo=javascript&logoColor=black)

Веб-интерфейс онлайн-кинотеатра **treviewer**: каталог и поиск фильмов, карточка фильма,
онлайн-просмотр через плеер [kinodivbox](https://kinodivbox.github.io), профили с аватаром и обложкой,
расширенные отзывы, теги к фильмам, личные сообщения со сквозным шифрованием, уведомления,
«Поделиться», друзья и комментарии с ветками.

Чистые HTML, CSS и JavaScript — без фреймворков, npm-зависимостей в рантайме и сборщиков.
Работает поверх [treviewerAPI](https://github.com/trevooga/treviewerAPI).

---

## Содержание

- [Возможности](#возможности)
- [Как это устроено](#как-это-устроено)
- [Структура проекта](#структура-проекта)
- [Конфигурация](#конфигурация)
- [Запуск локально](#запуск-локально)
- [Запуск в Docker](#запуск-в-docker)
- [Деплой на сервер (Apache / nginx)](#деплой-на-сервер-apache--nginx)
- [Какие эндпоинты API использует фронт](#какие-эндпоинты-api-использует-фронт)
- [Безопасность](#безопасность)
- [Тесты](#тесты)
- [CI/CD и релизы](#cicd-и-релизы)
- [Частые проблемы](#частые-проблемы)

---

## Возможности

| Раздел | Что умеет |
| ------ | --------- |
| Каталог | Сетка постеров или список, поиск по названию с debounce, фильтры: год, рейтинг, жанры, страны, тип; сортировка; пагинация по 25, 50 или 100 фильмов |
| Фильм | Постер, описание, рейтинги КП/IMDb, встроенный плеер, актёры, избранное, оценка, комментарии |
| Плеер | Встроен под описанием фильма и загружается сразу (`iframe` kinodivbox, выбор балансера: Collaps, Alloha, Kodik…) |
| Аккаунт | Регистрация, вход на 30 дней (HttpOnly-кука), смена имени и пароля, удаление аккаунта |
| Профиль | `#/user/<id>`: обложка, аватар, любимый фильм, «Полка» фильмов с тегами и оценкой на постере, отзывы, кнопки «Сообщение» и «В друзья» |
| Отзыв | 7 критериев (атмосфера, звук, актёры, графика, декорации, сюжет, сложность), «рекомендую», текст; итог — среднее |
| Теги | До 24 символов, любой цвет, стили: жирный, свечение, пиксельный, подчёркнутый |
| Сообщения | `#/messages`: список диалогов слева, переписка справа; правка и удаление своих сообщений; поиск людей по имени |
| Уведомления | Справа сверху, не больше трёх одновременно; колокольчик открывает панель, где можно ответить или удалить уведомления |
| Поделиться | Скопировать ссылку или отправить фильм друзьям: в сообщении видны постер, рейтинг КП и ваша оценка |
| Комментарии | Ответы в ветках, ник автора ведёт в его профиль |
| «Моё кино» | Вкладки «Профиль», «Избранное» (карточки фильмов), «Оценки» (названия и баллы), «Друзья» |
| Интерфейс | Тёмная и светлая тема, адаптивная вёрстка с мобильной навигацией, уведомления-тосты |

## Как это устроено

```text
Браузер ──► https://example.com  (Apache / nginx / Docker-образ фронта)
              ├── /             → index.html, app.js, config.js, styles.css
              ├── /api/...      → прокси на treviewerAPI
              └── /health       → прокси на treviewerAPI
```

Фронт и API открываются с **одного домена**. Поэтому:

- не нужен CORS;
- нет ошибки `blocked:mixed-content` (страница по HTTPS не может ходить на API по HTTP);
- в CSP достаточно `connect-src 'self'`.

Навигация — hash-роутинг: `#/` (каталог), `#/movie/<id>`, `#/user/<id>`, `#/messages`, `#/messages/<id>`,
`#/favorites`, `#/friends`, `#/profile`.

Сессия — HttpOnly-кука от API на 30 дней: вход сохраняется после закрытия браузера, а JavaScript
страницы токен не видит. Изменяющие запросы отправляются с заголовком `X-Requested-With: treviewer` (CSRF).

## Структура проекта

```text
index.html                  разметка и Content-Security-Policy
config.js                   настройки, которые меняются под окружение
app.js                      ядро: API-клиент, роутинг, каталог, фильм, кабинет, комментарии
crypto.js                   сквозное шифрование (WebCrypto): ключи, шифрование сообщений и уведомлений
profile.js                  профили, отзывы, теги, настройки, загрузка аватара и обложки
messenger.js                сообщения, уведомления, «Поделиться»
styles.css                  стили, темы, анимации, адаптивность
logo.svg                   знак treviewer и favicon
Dockerfile                  образ nginx со статикой и прокси /api
docker/default.conf.template  конфиг nginx (адрес API подставляется из API_UPSTREAM)
tests/                      unit-тесты на node:test + jsdom
.github/workflows/          CI и релизы
```

## Конфигурация

### `config.js`

Единственный файл, который нужно менять под окружение. **Не храните в нём ключи, токены и пароли** —
он доступен любому посетителю сайта.

```js
window.TREVIEWER_CONFIG = Object.freeze({
  apiBaseUrl: window.location.origin,                    // адрес API
  appName: "treviewer",
  requestTimeoutMs: 12000,                               // таймаут запроса, 2000–30000
  searchDebounceMs: 450,                                 // задержка поиска при вводе, 150–1500
  pageSize: 25,                                          // фильмов на странице, 25, 50 или 100
  trustedPlayerOrigins: ["https://kinodivbox.github.io"], // откуда разрешён плеер
  filterOptions: { genres: [/* ... */], countries: [/* ... */] },
});
```

| Параметр | Когда менять |
| -------- | ------------ |
| `apiBaseUrl` | По умолчанию — тот же домен, что и сайт (через прокси). Если API на **другом** домене, укажите его, например `"https://api.example.com"`, добавьте этот адрес в `connect-src` в `index.html` и origin фронта в `CORS_ALLOWED_ORIGINS` на бэкенде. |
| `trustedPlayerOrigins` | Если бэкенд начнёт отдавать плеер с другого домена. Иначе фронт покажет «Плеер вернул адрес с недоверенного источника». |
| `filterOptions` | Списки жанров и стран для фильтров (API не отдаёт справочники). |

### `index.html` — Content-Security-Policy

```html
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; ...
  connect-src 'self';
  img-src 'self' https: http: data:;
  frame-src https://kinodivbox.github.io; ..." />
```

- `connect-src` — куда фронту можно делать запросы. Если API на другом домене — добавьте его сюда.
- `frame-src` — откуда можно встраивать плеер. Должен совпадать с `trustedPlayerOrigins`.
- `style-src`/`font-src` разрешают Google Fonts (Roboto Flex и пиксельный Press Start 2P для тегов).
- `img-src` включает `blob:` — для предпросмотра загружаемого аватара.

## Запуск локально

Нужен запущенный [treviewerAPI](https://github.com/trevooga/treviewerAPI) (по умолчанию `http://localhost:8080`).

### Вариант 1. Docker (рекомендуется — прокси уже настроен)

```bash
docker build -t treviewer-front .
docker run --rm -p 4173:8080 -e API_UPSTREAM=http://host.docker.internal:8080 treviewer-front
```

Откройте <http://localhost:4173>. На Linux добавьте `--add-host=host.docker.internal:host-gateway`.

### Вариант 2. Простой статический сервер

Без прокси фронту нужно явно указать адрес API:

1. В `config.js`: `apiBaseUrl: "http://localhost:8080",`
2. В `index.html` в CSP: `connect-src 'self' http://localhost:8080;`
3. В `.env` бэкенда: `CORS_ALLOWED_ORIGINS=http://localhost:4173`
4. Запустите сервер:

```bash
python -m http.server 4173
```

> Не коммитьте эти локальные правки `config.js` и `index.html`.

## Запуск в Docker

Образ — `ghcr.io/nginx/nginx-unprivileged:1.30.8-alpine` (без root, порт 8080, healthcheck) со статикой. Адрес API задаётся переменной `API_UPSTREAM`.

```bash
docker build -t treviewer-front:latest .
docker run -d --name treviewer-front \
  -e API_UPSTREAM=http://host.docker.internal:9999 \
  --add-host=host.docker.internal:host-gateway \
  -p 127.0.0.1:8081:8080 \
  --restart unless-stopped \
  treviewer-front:latest
```

| Переменная | По умолчанию | Описание |
| ---------- | ------------ | -------- |
| `API_UPSTREAM` | `http://host.docker.internal:9999` | Куда nginx проксирует `/api/` и `/health`. Без `/` в конце. |

Готовый образ публикуется в [Releases](https://github.com/trevooga/Treviewer_Front/releases) при каждом
пуше в `main`:

```bash
docker load -i treviewer-front-v1.0.N.tar
docker run -d --name treviewer-front -e API_UPSTREAM=http://host.docker.internal:9999 \
  --add-host=host.docker.internal:host-gateway -p 127.0.0.1:8081:8080 treviewer-front:latest
```

Перед контейнером ставится reverse proxy с HTTPS (Apache/nginx/Caddy), который проксирует весь домен
на `127.0.0.1:8081`.

## Деплой на сервер (Apache / nginx)

Можно обойтись без Docker: залить 8 файлов в папку сайта и настроить прокси `/api`.

### 1. Скопировать файлы

В релизе есть архив `treviewer-front-static-v1.0.N.tar.gz`, или скопируйте файлы из репозитория:

```bash
scp index.html app.js config.js crypto.js profile.js messenger.js styles.css logo.svg user@server:/var/www/treviewer/
ssh user@server "chown -R www-data:www-data /var/www/treviewer"
```

Ничего, кроме этих восьми файлов, на сервер класть не нужно.

### 2а. Apache

```bash
a2enmod proxy proxy_http headers rewrite ssl
```

`/etc/apache2/sites-available/treviewer.conf`:

```apache
<VirtualHost *:80>
    ServerName example.com
    DocumentRoot /var/www/treviewer

    <Directory /var/www/treviewer>
        Options -Indexes
        AllowOverride None
        Require all granted
        FallbackResource /index.html
    </Directory>

    ProxyPreserveHost On
    ProxyTimeout 30
    ProxyPass        /api/   http://127.0.0.1:9999/api/
    ProxyPassReverse /api/   http://127.0.0.1:9999/api/
    ProxyPass        /health http://127.0.0.1:9999/health
    ProxyPassReverse /health http://127.0.0.1:9999/health

    <FilesMatch "\.(js|css|html)$">
        Header set Cache-Control "no-cache"
    </FilesMatch>
</VirtualHost>
```

```bash
a2ensite treviewer && apache2ctl configtest && systemctl reload apache2
certbot --apache -d example.com
```

Замените `example.com` на свой домен, `127.0.0.1:9999` — на адрес и порт API.

> ⚠️ Проверьте `apache2ctl -S`: если домен уже описан в другом vhost (например, старом `my-site.conf`),
> Apache отдаёт **его** `DocumentRoot`. Отключите старый: `a2dissite my-site`.

### 2б. nginx

```nginx
server {
    listen 80;
    server_name example.com;
    root /var/www/treviewer;
    index index.html;

    location / { try_files $uri $uri/ /index.html; }
    location ~* \.(js|css|html)$ { add_header Cache-Control "no-cache"; }

    location = /api/v1/me/events {
        proxy_pass http://127.0.0.1:9999;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host $http_host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 75s;
        gzip off;
    }

    location /api/ {
        proxy_pass http://127.0.0.1:9999;
        proxy_set_header Host $http_host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location = /health { proxy_pass http://127.0.0.1:9999; }
}
```

```bash
ln -s /etc/nginx/sites-available/treviewer /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
certbot --nginx -d example.com
```

### 3. Проверка

```bash
curl -s https://example.com/health
curl -s https://example.com/api/v1/movies/258687/player
curl -s https://example.com/config.js | grep -E "apiBaseUrl|trustedPlayerOrigins"
```

После обновления файлов обновите страницу с очисткой кэша: **Ctrl+Shift+R**.

## Какие эндпоинты API использует фронт

Подробное описание с примерами — в [README бэкенда](https://github.com/trevooga/treviewerAPI#эндпоинты).

| Где во фронте | Запрос |
| ------------- | ------ |
| Проверка доступности API при загрузке | `GET /health` |
| Каталог и поиск | `GET /api/v1/movies/search?query=&page=&limit=&year_from=&year_to=&rating_from=&rating_to=&genre=&country=&type=&sort=` |
| Страница фильма | `GET /api/v1/movies/:id`, `GET /api/v1/movies/:id/comments` |
| Плеер на странице фильма | `GET /api/v1/movies/:id/player` → `iframe` с `player_url` |
| Вход / регистрация | `POST /api/v1/auth/login`, `POST /api/v1/auth/register` |
| Профиль | `GET/PATCH /api/v1/me`, `PUT /api/v1/me/password`, `POST /api/v1/me/delete`, `GET /api/v1/users/:id` |
| Избранное | `GET /api/v1/me/favorites` (ID) + `GET /api/v1/movies/:id` для карточек, `PUT/DELETE /api/v1/me/favorites/:id` |
| Оценки | `GET /api/v1/me/marks` + `GET /api/v1/movies/:id` для названий, `PUT/DELETE /api/v1/me/marks/:id` |
| Друзья | `GET/POST /api/v1/me/friends`, `DELETE /api/v1/me/friends/:id` |
| Комментарии | `POST /api/v1/movies/:id/comments`, `PATCH/DELETE /api/v1/comments/:id` |

Пример — как загружается плеер на странице фильма:

```bash
curl -s https://example.com/api/v1/movies/258687/player
# {"data":{"movie_id":258687,"player_url":"https://kinodivbox.github.io/iframe?id=258687"},...}
```

```html
<iframe src="https://kinodivbox.github.io/iframe?id=258687"
        width="100%" height="600" frameborder="0" allowfullscreen loading="lazy"></iframe>
```

## Безопасность

### Личные сообщения

- При первом входе браузер создаёт пару ключей ECDH P-256. Закрытый ключ шифруется ключом из пароля
  (PBKDF2-SHA256, 600 000 итераций) и только так уходит на сервер. В браузере он хранится в IndexedDB
  как неизвлекаемый `CryptoKey`.
- Ключ диалога выводится через ECDH + HKDF; каждое сообщение шифруется AES-256-GCM, отправитель
  и получатель записаны в AAD.
- Сервер видит только шифротекст и метаданные (кто, кому, когда). Уведомления живут только в браузере,
  зашифрованными отдельным локальным ключом.
- На новом устройстве сайт попросит пароль, чтобы открыть ключ. При смене пароля ключ перешифровывается.
- Постер в карточке фильма из сообщения берётся из нашего API по id, а не из сообщения — отправитель
  не может подсунуть ссылку-трекер.

Ограничения: сервер раздаёт публичные ключи, поэтому теоретически может подменить ключ собеседника
(сверки «отпечатков» ключей пока нет); пароль пользователя проходит через сервер при входе.

### Общее

- Строгая CSP: только свои скрипты и стили, запросы — только на свой домен, фреймы — только kinodivbox.
- Весь пользовательский текст выводится через `textContent`, без `innerHTML`.
- Ссылка на плеер проверяется по `trustedPlayerOrigins`, у `iframe` — `sandbox` и `referrerpolicy="no-referrer"`.
- API и поток событий используют сессионную HttpOnly-куки на домене сайта. Обычные запросы `fetch` отправляются с `credentials: "same-origin"` и `redirect: "error"`.
- Помните: kinodivbox — сторонний сайт, который подгружает чужие плееры и рекламу.

## Нагрузка на устройство

Сайт рассчитан на телефоны и ноутбуки без лишнего нагрева:

- **Фоновый градиент** плавно движется на открытой вкладке и ставится на паузу, когда вкладка скрыта. Системная настройка уменьшения движения отключает движение фона.
  Анимации появления после окончания снимаются со своих GPU-слоёв (`animation-fill-mode: backwards`).
- После открытия ключа сообщений видимая вкладка получает сигналы об изменениях по одному потоку SSE (`/api/v1/me/events`).
  Поток передаёт тип события. После него браузер запрашивает изменения через авторизованный API и расшифровывает сообщения локально.
- Браузер догружает изменения по сохранённому курсору при подключении и после возвращения на вкладку.
  При сбоях поток переподключается с возрастающей задержкой. Пока он недоступен, видимая вкладка проверяет изменения раз в минуту.
  В фоне и при отсутствии сети поток и повторные запросы ставятся на паузу.
- Счётчик непрочитанных и список диалогов используют общий запрос. Сигналы, пришедшие подряд, объединяются.

На любом внешнем reverse proxy, включая прокси перед Docker-контейнером, для `/api/v1/me/events`
требуется передача событий без буферизации.

## Тесты

```bash
npm ci            # один раз: ставит jsdom для тестов
npm test          # запустить тесты
npm run coverage  # тесты + покрытие (lcov.info)
npm run lint      # проверка синтаксиса
```

Тесты загружают настоящие `config.js` и `app.js` в jsdom с подменённым `fetch` и проверяют:
API-клиент и обработку ошибок, плеер (доверенный/недоверенный источник), «Избранное» (карточки, а не ID),
«Оценки» (названия фильмов, удаление), роутинг и валидацию. Требуется Node.js 22+.

## CI/CD и релизы

| Workflow | Когда | Что делает |
| -------- | ----- | ---------- |
| [`ci.yml`](.github/workflows/ci.yml) | push в любую ветку кроме `main`, pull request в `main` | `npm ci`, проверка синтаксиса, тесты с покрытием |
| [`release.yml`](.github/workflows/release.yml) | push в `main`, ручной запуск | прогоняет `ci.yml`, отправляет покрытие в Qlty, собирает Docker-образ, проверяет его smoke-тестом, публикует GitHub Release `v1.0.N` с `treviewer-front-v1.0.N.tar` (образ) и `treviewer-front-static-v1.0.N.tar.gz` (файлы сайта) |

### Бейджи Qlty (бывший Code Climate)

1. Войдите на [qlty.sh](https://qlty.sh) через GitHub и добавьте репозиторий.
2. Покрытие отправляется через OIDC без секретов. Если OIDC недоступен — добавьте Coverage Token
   в **Settings → Secrets → Actions** как `QLTY_COVERAGE_TOKEN` и в `ci.yml` замените
   `oidc: true` на `token: ${{ secrets.QLTY_COVERAGE_TOKEN }}`.

## Частые проблемы

| Симптом | Причина и решение |
| ------- | ----------------- |
| «Не удалось связаться с API» | API не запущен, прокси `/api` не настроен или адрес API не разрешён в `connect-src`. Смотрите консоль браузера (F12). |
| `blocked:mixed-content` в Network | Сайт по HTTPS, а `apiBaseUrl` — `http://...`. Используйте прокси и `apiBaseUrl: window.location.origin`. |
| «Плеер вернул адрес с недоверенного источника» | Домен из `player_url` не указан в `trustedPlayerOrigins`, либо браузер держит старый `config.js` — Ctrl+Shift+R. |
| Плеер — пустой серый блок | Домен плеера не разрешён в `frame-src` в `index.html`. |
| После деплоя ничего не изменилось | Сервер отдаёт файлы из другой папки (`apache2ctl -S`, `grep -R DocumentRoot /etc/apache2/sites-enabled/`) или кэш браузера. |
| Ошибка CORS | Фронт и API на разных доменах без прокси: добавьте origin фронта в `CORS_ALLOWED_ORIGINS` на бэкенде. |
