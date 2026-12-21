# Квиз ШОК — регистрация

Новогодний мобильный сайт размещается на GitHub Pages. Для запуска API без собственного домена подготовлен Cloudflare Worker с базой D1; Worker получает HTTPS-адрес `workers.dev`, а webhook работает без постоянно запущенного процесса. Для Reg.ru и VPS также оставлены альтернативные варианты.

## Как работает регистрация

- Участник открывает бота и мини-приложение регистрации из Telegram.
- Имя/ФИО вводится на сайте, Telegram ID и username берутся из подписанных Telegram Web App данных.
- Одна учётная запись может зарегистрироваться только один раз.
- Организатор задаёт общий лимит, кратный четырём, и открывает/закрывает регистрацию.
- При нажатии «Выбрать команду» сайт показывает анимацию колеса; сервер случайно выбирает среди наименее заполненных команд, не превышая равные квоты.
- Успешная регистрация сохраняется в SQLite (Node.js) или MySQL (Reg.ru PHP) и отправляет уведомление администраторам в Telegram.
- Админ-панель и команды управления доступны только Telegram ID из `ADMIN_TELEGRAM_IDS` (не более двух).

## Запуск API на Cloudflare (рекомендуемый вариант)

Этот вариант не требует собственного домена: GitHub Pages остаётся сайтом, а Worker получает HTTPS URL вида `https://shock-quiz-api.<аккаунт>.workers.dev`. Для работы нужен аккаунт Cloudflare.

1. Установите Node.js 20+ и из корня проекта выполните `npx wrangler login`, затем войдите в свой аккаунт Cloudflare.
2. Создайте D1: `npx wrangler d1 create shock-quiz-registration`. Скопируйте выданный `database_id` в `wrangler.toml` вместо `REPLACE_WITH_D1_DATABASE_ID`.
3. Примените схему базы: `npx wrangler d1 migrations apply shock-quiz-registration --remote`.
4. Загрузите Worker: `npx wrangler deploy`. Сохраните выданный HTTPS URL.
5. Добавьте секреты командами `npx wrangler secret put BOT_TOKEN` и `npx wrangler secret put WEBHOOK_SECRET`. Вставляйте значения только в интерактивный запрос Wrangler, не в GitHub и не в чат. `WEBHOOK_SECRET` — случайная строка из букв, цифр, `_` и `-`; запомните её для шага 7. Администраторские ID пока можно не задавать.
6. Скопируйте `.env.example` в локальный `.env` (он игнорируется Git), укажите `BOT_TOKEN`, URL Worker в `API_BASE_URL` и тот же `WEBHOOK_SECRET`, затем выполните `npm run set-webhook`.
7. В `public/config.js` укажите URL Worker в `apiBaseUrl` и проверьте `botUsername` (`kuise155_bot`, без `@`). Сделайте push в `main`, чтобы обновить GitHub Pages.
8. Через BotFather привяжите домен мини-приложения `strangehul1-design.github.io`. Напишите боту `/start`, затем `/id`; получите ID второго администратора так же. Добавьте один или два ID командой `npx wrangler secret put ADMIN_TELEGRAM_IDS`, введя значения через запятую.
9. Откройте бота ещё раз командой `/start`, затем `/admin` для настройки лимита и открытия регистрации.

Проверка API: `https://ВАШ-WORKER.workers.dev/api/health`. D1 автоматически создаёт четыре равные команды и не позволяет превысить квоту команды даже при одновременных запросах. Не включайте одновременно PHP webhook и Node.js polling для одного токена.

## Размещение API на Reg.ru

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

После запуска бота в `@BotFather` задайте домен мини-приложения через `/setdomain` (домен сайта GitHub Pages) и используйте HTTPS URL сайта в `PUBLIC_SITE_URL`. Ссылка админки формируется как `admin.html` относительно этого URL.

## GitHub Pages

Workflow `.github/workflows/pages.yml` публикует только папку `public/` при push в `main`. Сайт уже опубликован: https://strangehul1-design.github.io/shock-quiz-registration/. В настройках репозитория используется источник **GitHub Actions**. Не публикуйте `.env`, токен бота, приватный PHP config, базу данных или резервные копии.

GitHub Pages не запускает API и бота. Для полной работы нужны отдельный Node.js-хостинг с постоянным диском и HTTPS, настройки окружения выше и URL API в `public/config.js`.

## Проверки

```sh
npm test
```
