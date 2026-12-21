<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require_once __DIR__ . '/common.php';

try {
    $config = loadConfig();
    $webhookUrl = rtrim($config['api_base_url'], '/') . '/webhook';
    telegramApi($config, 'setWebhook', [
        'url' => $webhookUrl,
        'secret_token' => $config['webhook_secret'],
        'allowed_updates' => ['message']
    ]);
    echo "Webhook configured: {$webhookUrl}\n";
} catch (Throwable $error) {
    fwrite(STDERR, 'Could not configure Telegram webhook: ' . $error->getMessage() . "\n");
    exit(1);
}
