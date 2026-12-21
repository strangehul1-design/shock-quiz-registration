<?php
declare(strict_types=1);

require_once __DIR__ . '/common.php';

function jsonResponse(int $status, array $payload): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function notifyAdmins(array $config, array $user, string $fullName, array $team): bool
{
    if ($config['admin_ids'] === []) {
        return false;
    }

    $account = $user['username'] !== null ? '@' . $user['username'] : $user['id'];
    $message = implode("\n", [
        '🎄 Новая регистрация на квиз ШОК',
        'Участник: ' . $fullName,
        'Telegram: ' . $account,
        'Команда: ' . $team['emoji'] . ' ' . $team['name'],
        'Время: ' . gmdate('d.m.Y H:i') . ' UTC'
    ]);
    $delivered = false;
    foreach ($config['admin_ids'] as $adminId) {
        try {
            sendText($config, $adminId, $message);
            $delivered = true;
        } catch (Throwable $error) {
            error_log('Telegram registration notification failed for admin ' . $adminId . ': ' . $error->getMessage());
        }
    }
    return $delivered;
}

function isAdminId(array $config, $telegramId): bool
{
    return in_array((string)$telegramId, $config['admin_ids'], true);
}

function handleBotUpdate(array $config, PDO $pdo, array $update): void
{
    $message = $update['message'] ?? null;
    if (!is_array($message) || !isset($message['text'], $message['chat']['id'], $message['from']['id'])) {
        return;
    }
    if (($message['chat']['type'] ?? '') !== 'private') {
        return;
    }

    $text = trim((string)$message['text']);
    if (!preg_match('/^(\/[A-Za-z]+)(?:@[A-Za-z0-9_]+)?(?:\s+(.*))?$/s', $text, $matches)) {
        return;
    }
    $command = strtolower($matches[1]);
    $argument = trim($matches[2] ?? '');
    $chatId = (string)$message['chat']['id'];
    $telegramId = (string)$message['from']['id'];
    $siteUrl = rtrim($config['site_url'], '/') . '/';

    if ($command === '/start') {
        $keyboard = ['inline_keyboard' => [[
            ['text' => '🎄 Открыть регистрацию', 'web_app' => ['url' => $siteUrl . '?view=register']]
        ]]];
        sendText($config, $chatId, "🎄 Добро пожаловать на новогодний квиз ШОК!\nОткройте приложение, чтобы зарегистрироваться и выбрать команду.", $keyboard);
        return;
    }
    if ($command === '/id') {
        sendText($config, $chatId, 'Ваш Telegram ID: ' . $telegramId);
        return;
    }
    if (!isAdminId($config, $telegramId)) {
        if (in_array($command, ['/admin', '/status', '/open', '/close', '/capacity'], true)) {
            sendText($config, $chatId, 'Команда доступна только администраторам.');
        }
        return;
    }

    if ($command === '/admin') {
        $keyboard = ['inline_keyboard' => [[
            ['text' => 'Открыть панель управления', 'web_app' => ['url' => $siteUrl . 'admin.html']]
        ]]];
        sendText($config, $chatId, 'Панель администрирования:', $keyboard);
        return;
    }
    if ($command === '/status') {
        $status = getStatus($pdo);
        $teamLines = array_map(
            static fn(array $team): string => $team['emoji'] . ' ' . $team['name'] . ': ' . $team['count'] . '/' . $team['capacity'],
            $status['teams']
        );
        $summary = 'Регистрация: ' . ($status['isOpen'] ? 'открыта' : 'закрыта')
            . "\nУчастники: {$status['registered']}/{$status['capacity']}"
            . "\nОсталось мест: {$status['remaining']}\n\n" . implode("\n", $teamLines);
        sendText($config, $chatId, $summary);
        return;
    }
    if ($command === '/open' || $command === '/close') {
        $current = getStatus($pdo);
        try {
            $status = updateSettings($pdo, $current['capacity'], $command === '/open');
        } catch (Throwable $error) {
            sendText($config, $chatId, $error->getMessage());
            return;
        }
        sendText(
            $config,
            $chatId,
            $status['isOpen']
                ? 'Регистрация открыта. Свободно мест: ' . $status['remaining'] . '.'
                : 'Регистрация закрыта. Зарегистрировано: ' . $status['registered'] . '/' . $status['capacity'] . '.'
        );
        return;
    }
    if ($command === '/capacity') {
        $capacity = filter_var($argument, FILTER_VALIDATE_INT);
        if ($capacity === false) {
            sendText($config, $chatId, "Укажите лимит, кратный 4.\nПример: /capacity 32");
            return;
        }
        $current = getStatus($pdo);
        try {
            $status = updateSettings($pdo, $capacity, $current['isOpen']);
        } catch (Throwable $error) {
            sendText($config, $chatId, $error->getMessage());
            return;
        }
        sendText($config, $chatId, 'Лимит установлен: ' . $status['capacity'] . ' участников (до ' . intdiv($status['capacity'], 4) . ' в каждой команде).');
    }
}

try {
    $config = loadConfig();
    $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
    if ($origin !== '' && hash_equals($config['site_origin'], $origin)) {
        header('Access-Control-Allow-Origin: ' . $origin);
        header('Vary: Origin');
    }
    header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type, X-Telegram-Init-Data, X-Telegram-Bot-Api-Secret-Token');
    if (($_SERVER['REQUEST_METHOD'] ?? '') === 'OPTIONS') {
        http_response_code(204);
        exit;
    }

    $requestPath = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
    $route = trim($requestPath, '/');
    if (strpos($route, 'api/') === 0) {
        $route = substr($route, 4);
    }

    if ($route === 'webhook') {
        $secret = $_SERVER['HTTP_X_TELEGRAM_BOT_API_SECRET_TOKEN'] ?? '';
        if (!is_string($secret) || !hash_equals($config['webhook_secret'], $secret)) {
            http_response_code(403);
            exit;
        }
        $update = json_decode(file_get_contents('php://input') ?: '', true);
        if (!is_array($update)) {
            http_response_code(400);
            exit;
        }
        handleBotUpdate($config, connectDatabase($config), $update);
        http_response_code(200);
        echo 'ok';
        exit;
    }

    if ($route === 'health' && ($_SERVER['REQUEST_METHOD'] ?? '') === 'GET') {
        jsonResponse(200, ['ok' => true]);
    }

    $pdo = connectDatabase($config);
    if ($route === 'status' && ($_SERVER['REQUEST_METHOD'] ?? '') === 'GET') {
        jsonResponse(200, getStatus($pdo));
    }

    if ($route === 'register' && ($_SERVER['REQUEST_METHOD'] ?? '') === 'POST') {
        $user = requireTelegramUser($config);
        $input = requestJson();
        $fullName = is_string($input['fullName'] ?? null) ? trim($input['fullName']) : '';
        if (!preg_match('/^.{2,80}$/us', $fullName)) {
            throw new HttpError(400, 'Введите имя или ФИО (от 2 до 80 символов).');
        }
        $team = registerUser($pdo, $user, $fullName);
        $notificationDelivered = notifyAdmins($config, $user, $fullName, $team);
        jsonResponse(201, [
            'team' => $team,
            'status' => getStatus($pdo),
            'notificationDelivered' => $notificationDelivered
        ]);
    }

    if ($route === 'admin/state' && ($_SERVER['REQUEST_METHOD'] ?? '') === 'GET') {
        $user = requireTelegramUser($config);
        requireAdmin($config, $user);
        $registrations = $pdo->query(
            "SELECT full_name AS fullName, username, team, DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%sZ') AS createdAt
             FROM shock_registrations ORDER BY created_at DESC"
        )->fetchAll();
        jsonResponse(200, ['status' => getStatus($pdo), 'registrations' => $registrations]);
    }

    if ($route === 'admin/settings' && ($_SERVER['REQUEST_METHOD'] ?? '') === 'POST') {
        $user = requireTelegramUser($config);
        requireAdmin($config, $user);
        $input = requestJson();
        $capacity = filter_var($input['capacity'] ?? null, FILTER_VALIDATE_INT);
        if ($capacity === false || !is_bool($input['isOpen'] ?? null)) {
            throw new HttpError(400, 'Некорректные настройки регистрации.');
        }
        jsonResponse(200, ['status' => updateSettings($pdo, $capacity, $input['isOpen'])]);
    }

    throw new HttpError(404, 'Маршрут не найден.');
} catch (HttpError $error) {
    jsonResponse($error->httpStatus, ['error' => $error->getMessage()]);
} catch (Throwable $error) {
    error_log('SHOCK API request failed: ' . $error->getMessage());
    jsonResponse(500, ['error' => 'Внутренняя ошибка сервера. Попробуйте позже.']);
}
