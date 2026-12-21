<?php
declare(strict_types=1);

final class HttpError extends RuntimeException
{
    public int $httpStatus;

    public function __construct(int $httpStatus, string $message)
    {
        parent::__construct($message);
        $this->httpStatus = $httpStatus;
    }
}

function loadConfig(): array
{
    $documentRoot = $_SERVER['DOCUMENT_ROOT'] ?? __DIR__;
    $configPath = getenv('SHOCK_CONFIG_PATH') ?: dirname($documentRoot) . '/shock-quiz-config.php';
    if (!is_file($configPath)) {
        throw new RuntimeException('Private config file is missing outside the web root.');
    }

    $config = require $configPath;
    if (!is_array($config)) {
        throw new RuntimeException('Private config file must return an array.');
    }

    foreach (['bot_token', 'webhook_secret', 'site_url', 'api_base_url', 'site_origin', 'database_dsn', 'database_user', 'database_password'] as $key) {
        if (!isset($config[$key]) || !is_string($config[$key]) || $config[$key] === '') {
            throw new RuntimeException("Missing private configuration value: {$key}.");
        }
    }
    if (!preg_match('/^[A-Za-z0-9_-]{1,256}$/', $config['webhook_secret'])) {
        throw new RuntimeException('webhook_secret contains unsupported characters.');
    }

    $config['admin_ids'] = array_values(array_filter(
        array_map('strval', $config['admin_ids'] ?? []),
        static fn(string $id): bool => $id !== ''
    ));
    if (count($config['admin_ids']) > 2) {
        throw new RuntimeException('Configure no more than two administrator IDs.');
    }
    foreach ($config['admin_ids'] as $id) {
        if (!preg_match('/^\d+$/', $id)) {
            throw new RuntimeException('Administrator IDs must be numeric Telegram IDs.');
        }
    }

    return $config;
}

function connectDatabase(array $config): PDO
{
    $pdo = new PDO($config['database_dsn'], $config['database_user'], $config['database_password'], [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false
    ]);
    $pdo->exec("
        CREATE TABLE IF NOT EXISTS shock_settings (
            id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
            capacity INT UNSIGNED NOT NULL,
            is_open TINYINT(1) NOT NULL DEFAULT 0
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    ");
    $pdo->exec("
        INSERT IGNORE INTO shock_settings (id, capacity, is_open)
        VALUES (1, 32, 0)
    ");
    $pdo->exec("
        CREATE TABLE IF NOT EXISTS shock_registrations (
            telegram_id VARCHAR(32) NOT NULL PRIMARY KEY,
            full_name VARCHAR(80) NOT NULL,
            username VARCHAR(64) NULL,
            team VARCHAR(8) NOT NULL,
            created_at DATETIME NOT NULL,
            INDEX registrations_created_at (created_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    ");

    return $pdo;
}

function teams(): array
{
    return [
        ['id' => 'red', 'name' => 'Красная', 'color' => '#ff5268', 'emoji' => '🔴'],
        ['id' => 'blue', 'name' => 'Синяя', 'color' => '#51a9ff', 'emoji' => '🔵'],
        ['id' => 'yellow', 'name' => 'Жёлтая', 'color' => '#ffd84d', 'emoji' => '🟡'],
        ['id' => 'green', 'name' => 'Зелёная', 'color' => '#54d99a', 'emoji' => '🟢']
    ];
}

function getStatus(PDO $pdo): array
{
    $settings = $pdo->query('SELECT capacity, is_open FROM shock_settings WHERE id = 1')->fetch();
    $counts = array_fill_keys(array_column(teams(), 'id'), 0);
    foreach ($pdo->query('SELECT team, COUNT(*) AS count FROM shock_registrations GROUP BY team') as $row) {
        if (array_key_exists($row['team'], $counts)) {
            $counts[$row['team']] = (int)$row['count'];
        }
    }

    $registered = array_sum($counts);
    return [
        'capacity' => (int)$settings['capacity'],
        'isOpen' => (bool)$settings['is_open'],
        'registered' => $registered,
        'remaining' => max(0, (int)$settings['capacity'] - $registered),
        'teams' => array_map(static function (array $team) use ($counts, $settings): array {
            $team['count'] = $counts[$team['id']];
            $team['capacity'] = intdiv((int)$settings['capacity'], 4);
            return $team;
        }, teams())
    ];
}

function telegramApi(array $config, string $method, array $payload): array
{
    $handle = curl_init('https://api.telegram.org/bot' . $config['bot_token'] . '/' . $method);
    if ($handle === false) {
        throw new RuntimeException('Could not initialize the Telegram API request.');
    }

    curl_setopt_array($handle, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
        CURLOPT_HTTPHEADER => ['Content-Type: application/json'],
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 8,
        CURLOPT_TIMEOUT => 15
    ]);
    $body = curl_exec($handle);
    $curlError = curl_error($handle);
    $httpStatus = (int)curl_getinfo($handle, CURLINFO_HTTP_CODE);
    curl_close($handle);

    if ($body === false) {
        throw new RuntimeException('Telegram API transport failed: ' . $curlError);
    }
    $result = json_decode($body, true);
    if ($httpStatus < 200 || $httpStatus >= 300 || !is_array($result) || !($result['ok'] ?? false)) {
        $description = is_array($result) ? ($result['description'] ?? 'Unknown Telegram API error') : 'Invalid Telegram API response';
        throw new RuntimeException("Telegram API {$method} failed: {$description}");
    }

    return $result;
}

function sendText(array $config, string $chatId, string $text, ?array $replyMarkup = null): void
{
    $payload = ['chat_id' => $chatId, 'text' => $text];
    if ($replyMarkup !== null) {
        $payload['reply_markup'] = $replyMarkup;
    }
    telegramApi($config, 'sendMessage', $payload);
}

function verifyInitData(array $config, ?string $initData): ?array
{
    if ($initData === null || $initData === '' || strlen($initData) > 4096) {
        return null;
    }

    parse_str($initData, $params);
    $receivedHash = $params['hash'] ?? '';
    $authDate = isset($params['auth_date']) ? (int)$params['auth_date'] : 0;
    if (!is_string($receivedHash) || !preg_match('/^[a-f0-9]{64}$/i', $receivedHash) || !isset($params['user']) || !is_string($params['user'])) {
        return null;
    }
    if ($authDate <= 0 || time() - $authDate > 86400 || $authDate > time() + 60) {
        return null;
    }

    unset($params['hash'], $params['signature']);
    ksort($params, SORT_STRING);
    $dataCheckString = implode("\n", array_map(
        static fn(string $key, $value): string => $key . '=' . (string)$value,
        array_keys($params),
        array_values($params)
    ));
    $secretKey = hash_hmac('sha256', $config['bot_token'], 'WebAppData', true);
    $calculatedHash = hash_hmac('sha256', $dataCheckString, $secretKey);
    if (!hash_equals($calculatedHash, strtolower($receivedHash))) {
        return null;
    }

    $user = json_decode((string)$params['user'], true);
    if (!is_array($user) || !isset($user['id'])) {
        return null;
    }

    return [
        'id' => (string)$user['id'],
        'username' => isset($user['username']) && is_string($user['username']) ? substr($user['username'], 0, 64) : null
    ];
}

function requireTelegramUser(array $config): array
{
    $user = verifyInitData($config, $_SERVER['HTTP_X_TELEGRAM_INIT_DATA'] ?? null);
    if ($user === null) {
        throw new HttpError(401, 'Откройте приложение через Telegram.');
    }
    return $user;
}

function requireAdmin(array $config, array $user): void
{
    if (!in_array($user['id'], $config['admin_ids'], true)) {
        throw new HttpError(403, 'Доступ разрешён только администраторам.');
    }
}

function requestJson(): array
{
    $body = file_get_contents('php://input');
    $data = json_decode($body === false ? '' : $body, true);
    if (!is_array($data)) {
        throw new HttpError(400, 'Некорректный JSON-запрос.');
    }
    return $data;
}

function registerUser(PDO $pdo, array $user, string $fullName): array
{
    $pdo->beginTransaction();
    try {
        $settings = $pdo->query('SELECT capacity, is_open FROM shock_settings WHERE id = 1 FOR UPDATE')->fetch();
        $duplicate = $pdo->prepare('SELECT 1 FROM shock_registrations WHERE telegram_id = ?');
        $duplicate->execute([$user['id']]);
        if ($duplicate->fetchColumn()) {
            throw new HttpError(409, 'Этот Telegram-аккаунт уже зарегистрирован.');
        }
        if (!(bool)$settings['is_open']) {
            throw new HttpError(409, 'Регистрация сейчас закрыта.');
        }

        $counts = array_fill_keys(array_column(teams(), 'id'), 0);
        foreach ($pdo->query('SELECT team, COUNT(*) AS count FROM shock_registrations GROUP BY team') as $row) {
            if (array_key_exists($row['team'], $counts)) {
                $counts[$row['team']] = (int)$row['count'];
            }
        }

        $teamCapacity = intdiv((int)$settings['capacity'], 4);
        $available = array_values(array_filter(
            teams(),
            static fn(array $team): bool => $counts[$team['id']] < $teamCapacity
        ));
        if ($available === []) {
            throw new HttpError(409, 'Свободных мест больше нет.');
        }

        $leastFilled = min(array_map(static fn(array $team): int => $counts[$team['id']], $available));
        $candidates = array_values(array_filter(
            $available,
            static fn(array $team): bool => $counts[$team['id']] === $leastFilled
        ));
        $team = $candidates[random_int(0, count($candidates) - 1)];
        $insert = $pdo->prepare(
            'INSERT INTO shock_registrations (telegram_id, full_name, username, team, created_at) VALUES (?, ?, ?, ?, UTC_TIMESTAMP())'
        );
        $insert->execute([$user['id'], $fullName, $user['username'], $team['id']]);
        $pdo->commit();
        return $team;
    } catch (Throwable $error) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $error;
    }
}

function updateSettings(PDO $pdo, int $capacity, bool $isOpen): array
{
    if ($capacity < 4 || $capacity % 4 !== 0) {
        throw new HttpError(400, 'Количество мест должно быть кратно 4 и не меньше 4.');
    }

    $pdo->beginTransaction();
    try {
        $settings = $pdo->query('SELECT capacity, is_open FROM shock_settings WHERE id = 1 FOR UPDATE')->fetch();
        $counts = array_fill_keys(array_column(teams(), 'id'), 0);
        foreach ($pdo->query('SELECT team, COUNT(*) AS count FROM shock_registrations GROUP BY team') as $row) {
            if (array_key_exists($row['team'], $counts)) {
                $counts[$row['team']] = (int)$row['count'];
            }
        }

        $registered = array_sum($counts);
        if ($capacity < $registered || intdiv($capacity, 4) < max($counts)) {
            throw new HttpError(400, 'Нельзя уменьшить лимит ниже уже зарегистрированных участников и распределённых мест.');
        }
        if ($isOpen && $registered >= $capacity) {
            throw new HttpError(400, 'Все места уже заняты. Увеличьте лимит, чтобы открыть регистрацию.');
        }

        $statement = $pdo->prepare('UPDATE shock_settings SET capacity = ?, is_open = ? WHERE id = 1');
        $statement->execute([$capacity, $isOpen ? 1 : 0]);
        $pdo->commit();
        return getStatus($pdo);
    } catch (Throwable $error) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $error;
    }
}
