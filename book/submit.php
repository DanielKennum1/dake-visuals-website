<?php
// Lead endpoint for the Meta Ads landing page.
// Saves each lead to the same Notion database as the main site's contact form,
// then posts it to Slack (#bookinger) so Daniel can call back quickly.
// Credentials: put a notion-config.php ($NOTION_TOKEN, $DATABASE_ID) next to this
// file, or leave it out and the main site's ../notion-config.php is used.

header('Content-Type: application/json; charset=utf-8');

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(['error' => 'Method not allowed']);
    exit;
}

$input = json_decode(file_get_contents('php://input'), true) ?: $_POST;

// Honeypot: real people never see or fill this field. Pretend it worked.
if (!empty($input['website'])) {
    echo json_encode(['ok' => true]);
    exit;
}

function field($input, $key, $max) {
    $v = trim((string)($input[$key] ?? ''));
    return function_exists('mb_substr') ? mb_substr($v, 0, $max) : substr($v, 0, $max);
}

$name      = field($input, 'name', 120);
$phone     = field($input, 'phone', 40);
$email     = field($input, 'email', 160);
$company   = field($input, 'company', 160);
$need      = field($input, 'need', 1500);

if (!$name || !$phone || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
    http_response_code(400);
    echo json_encode(['error' => 'Missing required fields']);
    exit;
}

// "Hvad søger du hjælp til?" is optional, and so is company (the form doesn't ask
// for it right now). A lead is named after the company when given, else the person.
$leadTitle = $company !== '' ? $company : $name;

$config = file_exists(__DIR__ . '/notion-config.php')
    ? __DIR__ . '/notion-config.php'
    : __DIR__ . '/../notion-config.php';
if (!file_exists($config)) {
    http_response_code(500);
    echo json_encode(['error' => 'Server not configured']);
    exit;
}
require_once $config;

function rt($text) {
    return [['type' => 'text', 'text' => ['content' => $text]]];
}

// Every lead is marked with the page it came from in Source in
// "DAKE Visuals - CRM", so /book and /annoncer can be told apart there.
// Only known pages are accepted; anything else counts as /book.
$fromAds   = strpos((string)($input['page'] ?? ''), '/annoncer') === 0;
$pagePath  = $fromAds ? '/annoncer' : '/book';
$pageLabel = 'dakevisuals.com' . $pagePath;
$source    = $fromAds ? 'Annoncer (/annoncer)' : 'Booking (/book)';

// Meta ad tracking: the landing page passes on the ad URL's parameters
// (utm_source={{site_source_name}}, utm_campaign={{campaign.name}}, …).
// Only known keys are kept, and Meta macros that weren't filled in are dropped.
$utm    = [];
$rawUtm = (isset($input['utm']) && is_array($input['utm'])) ? $input['utm'] : [];
foreach (['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'ad_id', 'adset_id', 'campaign_id'] as $k) {
    $v = isset($rawUtm[$k]) && is_scalar($rawUtm[$k]) ? trim((string)$rawUtm[$k]) : '';
    if ($v === '' || strpos($v, '{{') !== false) continue;
    $utm[$k] = function_exists('mb_substr') ? mb_substr($v, 0, 200) : substr($v, 0, 200);
}
$platforms = ['fb' => 'Facebook', 'ig' => 'Instagram', 'an' => 'Audience Network', 'msg' => 'Messenger', 'threads' => 'Threads'];
$platform  = isset($utm['utm_source']) ? ($platforms[strtolower($utm['utm_source'])] ?? $utm['utm_source']) : '';
$campaign  = $utm['utm_campaign'] ?? '';
$adSet     = $utm['utm_term'] ?? '';
$ad        = $utm['utm_content'] ?? '';

$properties = [
    'Name'    => ['title' => rt($leadTitle)],
    'Email'   => ['email' => $email],
    'Phone'   => ['phone_number' => $phone],
    'Status'  => ['select' => ['name' => 'Not Contacted']],
    'Source'  => ['select' => ['name' => $source]],
    'Person'  => ['rich_text' => rt($name)],
];
if ($company !== '') $properties['Company'] = ['rich_text' => rt($company)];
foreach (['Platform' => $platform, 'Campaign' => $campaign, 'Ad set' => $adSet, 'Ad' => $ad] as $prop => $val) {
    if ($val !== '') $properties[$prop] = ['rich_text' => rt($val)];
}
// Safety net if the CRM's properties are ever renamed: save the lead with the
// title and email only, and put the marker in the title so it still stands out.
$fallback = [
    'Name'  => ['title' => rt('[' . ($fromAds ? 'Annoncer' : 'Booking') . '] ' . $leadTitle)],
    'Email' => ['email' => $email],
];

function heading($text) {
    return ['object' => 'block', 'type' => 'heading_3', 'heading_3' => ['rich_text' => rt($text)]];
}
function para($text) {
    return ['object' => 'block', 'type' => 'paragraph', 'paragraph' => ['rich_text' => rt($text)]];
}

$children = [
    heading('Booking fra ' . $pageLabel),
    para("Navn: $name\nTelefon: $phone\nE-mail: $email" . ($company !== '' ? "\nVirksomhed: $company" : '')),
];
if ($need !== '') {
    $children[] = heading('Hvad søger de hjælp til?');
    $children[] = para($need);
}
if ($utm) {
    $labels = [
        'utm_source' => 'Platform', 'utm_campaign' => 'Kampagne', 'utm_term' => 'Annoncesæt',
        'utm_content' => 'Annonce', 'utm_medium' => 'Medium', 'campaign_id' => 'Kampagne-ID',
        'adset_id' => 'Annoncesæt-ID', 'ad_id' => 'Annonce-ID',
    ];
    $rows = [];
    foreach ($labels as $k => $label) {
        if (!isset($utm[$k])) continue;
        $rows[] = $label . ': ' . ($k === 'utm_source' ? $platform : $utm[$k]);
    }
    $children[] = heading('Fra annonce');
    $children[] = para(implode("\n", $rows));
}

function create_page($properties, $children, $token, $dbId) {
    $ch = curl_init('https://api.notion.com/v1/pages');
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_POST           => true,
        CURLOPT_TIMEOUT        => 15,
        CURLOPT_POSTFIELDS     => json_encode([
            'parent'     => ['database_id' => $dbId],
            'properties' => $properties,
            'children'   => $children,
        ]),
        CURLOPT_HTTPHEADER     => [
            'Authorization: Bearer ' . $token,
            'Notion-Version: 2022-06-28',
            'Content-Type: application/json',
        ],
    ]);
    $response = curl_exec($ch);
    $status   = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    return [$status, $response];
}

[$status, $response] = create_page($properties, $children, $NOTION_TOKEN, $DATABASE_ID);
if ($status === 400) {
    // A property was renamed or removed in Notion: don't lose the lead.
    [$status, $response] = create_page($fallback, $children, $NOTION_TOKEN, $DATABASE_ID);
}
$detail    = json_decode($response, true);
$notionOk  = $status === 200;
$notionUrl = $notionOk ? ($detail['url'] ?? '') : '';

// ── Slack notification ──────────────────────────────────────────────────────
// Posts the booking to #bookinger via the webhook in slack-config.php (next to
// this file, or the site root). Missing config or a Slack error never blocks the lead.
function slack_escape($text) {
    return str_replace(['&', '<', '>'], ['&amp;', '&lt;', '&gt;'], $text);
}

function notify_slack($name, $phone, $email, $company, $need, $notionUrl, $notionOk, $pageLabel, $adLine) {
    $cfg = file_exists(__DIR__ . '/slack-config.php')
        ? __DIR__ . '/slack-config.php'
        : __DIR__ . '/../slack-config.php';
    if (!file_exists($cfg)) return false;
    require $cfg;
    if (empty($SLACK_WEBHOOK_URL)) return false;

    // Who gets pinged: "<@U…>" (a member ID) in slack-config.php, else everyone in the channel.
    $mention = !empty($SLACK_MENTION) ? $SLACK_MENTION : '<!channel>';

    $e = 'slack_escape';
    $lines = [
        $mention . ' ring dem op 📲',
        '',
        '*Navn:* ' . $e($name),
        '*Telefon:* ' . $e($phone),
        '*E-mail:* ' . $e($email),
    ];
    if ($need !== '') {
        $lines[] = '*Søger hjælp til:* ' . $e($need);
    }
    if ($adLine !== '') {
        $lines[] = '*Annonce:* ' . $e($adLine);
    }
    $blocks = [
        ['type' => 'header', 'text' => ['type' => 'plain_text', 'emoji' => true,
            'text' => mb_substr('📞 Ny booking (' . substr($pageLabel, strlen('dakevisuals.com')) . '): ' . ($company !== '' ? $company : $name), 0, 150)]],
        ['type' => 'section', 'text' => ['type' => 'mrkdwn', 'text' => implode("\n", $lines)]],
    ];
    $context = $notionOk
        ? ($notionUrl ? '<' . $notionUrl . '|Åbn i Notion> · fra ' . $pageLabel : 'Gemt i Notion · fra ' . $pageLabel)
        : '⚠️ Kunne ikke gemmes i Notion. Ring eller skriv til dem herfra. · fra ' . $pageLabel;
    $blocks[] = ['type' => 'context', 'elements' => [['type' => 'mrkdwn', 'text' => $context]]];

    $ch = curl_init($SLACK_WEBHOOK_URL);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_POST           => true,
        CURLOPT_TIMEOUT        => 8,
        CURLOPT_POSTFIELDS     => json_encode([
            'text'   => $mention . ' Ny booking: ' . ($company !== '' ? $company . ' – ' : '') . $name . ', ' . $phone,
            'blocks' => $blocks,
        ]),
        CURLOPT_HTTPHEADER     => ['Content-Type: application/json'],
    ]);
    curl_exec($ch);
    $ok = curl_getinfo($ch, CURLINFO_HTTP_CODE) === 200;
    curl_close($ch);
    return $ok;
}

// "Instagram · Kampagne › Annoncesæt › Annonce" (only the parts that are known)
$adPath = implode(' › ', array_filter([$campaign, $adSet, $ad], 'strlen'));
$adLine = implode(' · ', array_filter([$platform, $adPath], 'strlen'));
$slackOk = notify_slack($name, $phone, $email, $company, $need, $notionUrl, $notionOk, $pageLabel, $adLine);

// The lead counts as received if it reached Notion or Slack.
if ($notionOk || $slackOk) {
    echo json_encode(['ok' => true]);
} else {
    http_response_code(500);
    echo json_encode(['error' => $detail['message'] ?? 'Failed to create lead']);
}
