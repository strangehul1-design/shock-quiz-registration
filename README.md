# Квиз ШОК — регистрация

Новогодний сайт размещается на GitHub Pages. Рекомендуемая серверная часть — Cloudflare Worker с базой D1; Worker получает HTTPS-адрес `workers.dev`, а webhook работает без постоянно запущенного процесса.

## Как работает регистрация

- Участник открывает сайт, входит через Telegram Login и регистрируется прямо на странице; переходить в бота или мини-приложение для регистрации не нужно.
- Worker проверяет подпись Telegram ID token, включая подтверждённый телефон, который Telegram передаёт только с согласия участника.
- Одна учётная запись может зарегистрироваться только один раз.
- Лимит по умолчанию — 32 участника: не более 8 в каждой из четырёх команд. Организатор может изменить лимит (кратно четырём) и открывать/закрывать регистрацию.
- При нажатии «Выбрать команду» сайт показывает анимацию колеса; сервер случайно выбирает среди наименее заполненных команд, не превышая равные квоты.
- В Cloudflare-варианте регистрация сохраняется в D1; после записи Worker отправляет уведомление администраторам в Telegram.
- Отдельная веб-админка `/admin.html` позволяет просматривать и менять имя, сохранённый username, телефон и команду участника, удалять запись, управлять квотой на команду, а также открывать/закрывать регистрацию. Общий лимит равен четырём одинаковым командным квотам.
- Telegram ID участника неизменяем, чтобы сохранить связь записи с подтверждённым аккаунтом. Админка и команды управления доступны только Telegram ID из `ADMIN_TELEGRAM_IDS` (не более двух).

## Запуск API на Cloudflare (рекомендуемый вариант)

Этот вариант не требует собственного домена: GitHub Pages остаётся сайтом, а Worker получает HTTPS URL вида `https://shock-quiz-api.<аккаунт>.workers.dev`. Для работы нужен аккаунт Cloudflare.

1. Установите Node.js 20+ и из корня проекта выполните `npx wrangler login`, затем войдите в свой аккаунт Cloudflare.
2. Откройте настройки Telegram Login через `@BotFather` → выберите `@kuise155_bot` → **Login Widget**. Добавьте Allowed URLs:
   - `https://strangehul1-design.github.io`
   - `https://strangehul1-design.github.io/shock-quiz-registration/`
   - `https://strangehul1-design.github.io/shock-quiz-registration/admin.html`

   Скопируйте **Client ID** (не Client Secret). Он понадобится в `wrangler.toml` и `public/config.js`; секрет боту для проверки ID token не нужен.
3. Создайте D1: `npx wrangler d1 create shock-quiz-registration`. Скопируйте выданный `database_id` в `wrangler.toml` вместо `REPLACE_WITH_D1_DATABASE_ID`.
4. Примените схему базы: `npx wrangler d1 migrations apply shock-quiz-registration --remote`.
5. В `wrangler.toml` укажите полученный Client ID в `TELEGRAM_CLIENT_ID`. До публикации добавьте секреты командами `npx wrangler secret put BOT_TOKEN` и `npx wrangler secret put WEBHOOK_SECRET`. Вставляйте токен только в интерактивный запрос Wrangler, не в GitHub и не в чат. `WEBHOOK_SECRET` — случайная строка из букв, цифр, `_` и `-`.
6. Загрузите Worker: `npx wrangler deploy`. Сохраните выданный HTTPS URL.
7. Скопируйте `.env.example` в локальный `.env` (он игнорируется Git), укажите `BOT_TOKEN`, URL Worker в `API_BASE_URL` и тот же `WEBHOOK_SECRET`, затем выполните `npm run set-webhook`.
8. В `public/config.js` укажите URL Worker в `apiBaseUrl` и Client ID в `telegramClientId`; проверьте `botUsername` (`kuise155_bot`, без `@`). Сделайте push в `main`, чтобы обновить GitHub Pages.
9. Напишите боту `/start`, затем `/id`, чтобы получить свой Telegram ID. Добавьте его (и при необходимости ID второго администратора) командой `npx wrangler secret put ADMIN_TELEGRAM_IDS`, введя значения через запятую. Каждый администратор должен написать боту `/start`, иначе Telegram не разрешит отправлять ему уведомления.
10. Откройте `https://strangehul1-design.github.io/shock-quiz-registration/admin.html`, войдите через Telegram, задайте 8 мест на команду (общий лимит 32) и откройте регистрацию. Админку также открывает команда `/admin`.

Проверка API: `https://ВАШ-WORKER.workers.dev/api/health`. D1 автоматически создаёт четыре равные команды и не позволяет превысить квоту команды даже при одновременных запросах. Не включайте одновременно PHP webhook и Node.js polling для одного токена.

## Размещение API на Reg.ru

Этот старый альтернативный backend не подключён к текущему Telegram Login и админской веб-сессии; используйте рекомендуемый Cloudflare Worker.

Для этого варианта нужен домен или поддомен с HTTPS, PHP 7.4+ с расширениями PDO MySQL и cURL, и MySQL-база. Настройки базы Reg.ru показывает в панели управления.

1. Создайте поддомен, например `api.ВАШ-ДОМЕН`, включите для него HTTPS и направьте его web-root на отдельную пустую папку.
2. Загрузите **содержимое** `regru-api/` в web-root этого поддомена. Файл `.htaccess` должен загружаться вместе с PHP-файлами.
3. Скопируйте `regru-api/config.example.php` в файл `shock-quiz-config.php`, расположенный **на уровень выше web-root**. Заполните в нём токен из BotFather, параметры MySQL, `site_url`, `site_origin` и `api_base_url` (корень поддомена API, например `https://api.example.ru`, без `/api`). Не кладите приватный файл в web-root и не загружайте его в GitHub.
4. Оставьте `admin_ids` пустым на первом запуске. На своём компьютере скопируйте `.env.example` в `.env`, укажите там `BOT_TOKEN`, `API_BASE_URL` и тот же `WEBHOOK_SECRET`, что и в приватном config-файле, затем из папки проекта выполните `npm run set-webhook`. Либо подключитесь по SSH к Reg.ru и запустите `php set-webhook.php` из web-root API.
5. Напишите боту `@kuise155_bot` команду `/start`, затем `/id`. Узнайте так ID второго администратора, добавьте оба ID в `admin_ids` приватного config-файла.
6. В `public/config.js` установите `apiBaseUrl` равным адресу поддомена (например, `https://api.example.ru`) и проверьте `botUsername` (`kuise155_bot`, без `@`). После push в `main` GitHub Pages обновится.
7. В BotFather настройте домен мини-приложения `strangehul1-design.github.io`. Администраторы должны хотя бы раз открыть бота через `/start`, чтобы он мог присылать им личные уведомления.

После настройки проверьте `https://api.ВАШ-ДОМЕН/api/health`. Регистрация из сайта начнёт работать, когда CORS-origin будет точно `https://strangehul1-design.github.io`. Таблицы MySQL создаются автоматически при первом запросе. Telegram token и пароль MySQL храните только в приватном config-файле вне web-root.

## Локальный запуск Node.js-варианта

Этот старый альтернативный backend не подключён к текущему Telegram Login и админской веб-сессии; используйте рекомендуемый Cloudflare Worker.

Требуется Node.js 20 или новее.

1. Создайте бота через `@BotFather` и скопируйте токен в `.env` по образцу `.env.example`.
2. Сначала запустите бота с пустым `ADMIN_TELEGRAM_IDS`, напишите ему `/start`, затем `/id`. Повторите это со второго аккаунта. Добавьте полученные ID в `ADMIN_TELEGRAM_IDS` и перезапустите сервер. Пока ID не настроены, команды администрирования и уведомления отключены.
3. Установите зависимости и запустите сервер:

   ```sh
   npm install
   npm start
   ```

4. Установите `PUBLIC_SITE_URL` на HTTPS-адрес GitHub Pages, `CORS_ORIGINS` на его origin, `DB_PATH` на путь к постоянному диску и `PORT` на порт, предоставленный хостингом.
5. В `public/config.js` укажите URL API (без завершающего `/`) и username бота без символа `@`.

Node.js-вариант использует long polling, поэтому для него нужен VPS или другой хост с постоянно работающим процессом и постоянным диском. Не запускайте одновременно Node.js polling и PHP webhook с одним токеном. Для Render, например, используйте Web Service с командой `npm start` и подключённым persistent disk; такая возможность может требовать платного тарифа. Установите секреты через Environment, а не в репозитории. Путь базы на диске задайте в `DB_PATH`.

### Команды администратора

- `/admin` — открыть защищённую панель;
- `/open` и `/close` — открыть или закрыть регистрацию;
- `/capacity 32` — задать общий лимит, кратный четырём;
- `/status` — посмотреть занятые места по командам;
- `/id` — узнать свой Telegram ID.

Веб-админка доступна по отдельной ссылке `https://strangehul1-design.github.io/shock-quiz-registration/admin.html`. Вход через Telegram разрешён только ID из `ADMIN_TELEGRAM_IDS`.

## GitHub Pages

Workflow `.github/workflows/pages.yml` публикует только папку `public/` при push в `main`. Сайт уже опубликован: https://strangehul1-design.github.io/shock-quiz-registration/. В настройках репозитория используется источник **GitHub Actions**. Не публикуйте `.env`, токен бота, приватный PHP config, базу данных или резервные копии.

GitHub Pages не запускает API и бота. Для полной работы нужны отдельный Node.js-хостинг с постоянным диском и HTTPS, настройки окружения выше и URL API в `public/config.js`.

## Проверки

```sh
npm test
```
