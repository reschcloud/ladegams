<?php
/*
 * SPDX-FileCopyrightText: 2026 Michael Resch
 * SPDX-License-Identifier: EUPL-1.2
 *
 * Test of app/editor-api.php:  php scripts/check-php.php
 *
 * Copies app/ into a temporary directory, serves it with PHP's built-in web server and
 * walks through the whole flow: refusals without the editor header, with a wrong
 * content type and from foreign origins, setting up the access file, login, CSRF token,
 * logo uploads (names, magic bytes, SVG rebuilt from an allowlist, no overwriting),
 * saving with backup, unchanged saves, conflict detection, logout, the login lockout and
 * a broken access file. Robustness checks on top: wrong types, broken bodies, methods,
 * origin variants, hostile file and backup names, size limits, the lockout across
 * sessions and no leaks without login – each must end in a 4xx with a pure JSON error,
 * without new files. Exit code 1 if any check failed. Runs in CI; needs the PHP CLI,
 * the SVG checks also the dom extension (Fedora: php-xml).
 */

declare(strict_types=1);

$root = dirname(__DIR__);
$work = sys_get_temp_dir() . '/ladegams-php-' . bin2hex(random_bytes(4));
$app = $work . '/app';
$port = random_int(20000, 45000);
$failures = 0;

function copy_tree(string $from, string $to): void
{
    mkdir($to, 0755, true);
    foreach (scandir($from) as $entry) {
        if ($entry === '.' || $entry === '..') {
            continue;
        }
        $source = $from . '/' . $entry;
        is_dir($source) ? copy_tree($source, $to . '/' . $entry) : copy($source, $to . '/' . $entry);
    }
}

function remove_tree(string $dir): void
{
    if (!is_dir($dir)) {
        return;
    }
    foreach (scandir($dir) as $entry) {
        if ($entry === '.' || $entry === '..') {
            continue;
        }
        $path = $dir . '/' . $entry;
        is_dir($path) && !is_link($path) ? remove_tree($path) : unlink($path);
    }
    rmdir($dir);
}

function check(string $label, bool $ok, string $detail = ''): void
{
    global $failures;
    if ($ok) {
        echo "  ok    $label\n";
        return;
    }
    $failures++;
    echo "  FAIL  $label" . ($detail !== '' ? " – $detail" : '') . "\n";
}

$cookie = '';
$lastHeaders = [];
$lastRaw = '';

/*
 * Options: method, editor (false = no editor header), token, origin,
 * raw (body as is instead of JSON), type (Content-Type, null = none),
 * headers (extra header lines), cookie (false = send none and keep none,
 * string = send this cookie instead and keep none).
 *
 * @return array{0:int,1:?array}
 */
function call(?array $body = null, array $options = []): array
{
    global $port, $cookie, $cookieName, $lastHeaders, $lastRaw;

    $headers = [];
    $type = array_key_exists('type', $options) ? $options['type'] : 'application/json';
    if ($type !== null) {
        $headers[] = 'Content-Type: ' . $type;
    }
    if (($options['editor'] ?? true) === true) {
        $headers[] = 'X-Ladegams-Editor: 1';
    }
    if (isset($options['token'])) {
        $headers[] = 'X-Ladegams-Token: ' . $options['token'];
    }
    if (isset($options['origin'])) {
        $headers[] = 'Origin: ' . $options['origin'];
    }
    foreach ($options['headers'] ?? [] as $line) {
        $headers[] = $line;
    }
    $ownCookie = !array_key_exists('cookie', $options);
    $sendCookie = $ownCookie ? $cookie : (is_string($options['cookie']) ? $options['cookie'] : '');
    if ($sendCookie !== '') {
        $headers[] = 'Cookie: ' . $sendCookie;
    }

    if (array_key_exists('raw', $options)) {
        $content = (string) $options['raw'];
    } else {
        $content = $body === null ? '' : (string) json_encode($body);
    }

    $context = stream_context_create(['http' => [
        'method' => $options['method'] ?? 'POST',
        'header' => implode("\r\n", $headers),
        'content' => $content,
        'ignore_errors' => true,
        'timeout' => 15,
    ]]);
    $response = @file_get_contents("http://127.0.0.1:$port/editor-api.php", false, $context);
    $lines = function_exists('http_get_last_response_headers')
        ? (http_get_last_response_headers() ?? [])
        : ($http_response_header ?? []);
    $lastHeaders = $lines;
    $lastRaw = (string) $response;

    $status = 0;
    foreach ($lines as $line) {
        if (preg_match('#^HTTP/\S+\s+(\d{3})#', $line, $m)) {
            $status = (int) $m[1];
        } elseif ($ownCookie && preg_match('/^Set-Cookie:\s*(' . preg_quote($cookieName, '/') . '=[^;]*)/i', $line, $m)) {
            $cookie = $m[1];
        }
    }
    $decoded = json_decode((string) $response, true);
    return [$status, is_array($decoded) ? $decoded : null];
}

// Robustheit: Abgelehnt heißt 4xx, die Antwort ist reines JSON mit ok=false und
// einer Fehlermeldung – kein 500, kein PHP-Fehlertext vor oder nach dem JSON.
function expect_refused(string $label, array $result, ?callable $more = null): ?array
{
    global $lastRaw;
    [$got, $body] = $result;
    $raw = trim($lastRaw);
    $ok = $got >= 400 && $got < 500
        && $body !== null
        && ($body['ok'] ?? null) === false
        && is_string($body['error'] ?? null)
        && $raw !== '' && $raw[0] === '{' && substr($raw, -1) === '}'
        && ($more === null || $more($body));
    check($label, $ok, "HTTP $got " . substr($lastRaw, 0, 300));
    return $body;
}

function has_header(string $pattern): bool
{
    global $lastHeaders;
    foreach ($lastHeaders as $line) {
        if (preg_match($pattern, $line)) {
            return true;
        }
    }
    return false;
}

// Alle Pfade unterhalb von $dir, relativ und sortiert (auch versteckte Dateien).
function tree(string $dir, string $prefix = ''): array
{
    $paths = [];
    foreach (scandir($dir) ?: [] as $entry) {
        if ($entry === '.' || $entry === '..') {
            continue;
        }
        $paths[] = $prefix . $entry;
        if (is_dir($dir . '/' . $entry) && !is_link($dir . '/' . $entry)) {
            $paths = array_merge($paths, tree($dir . '/' . $entry, $prefix . $entry . '/'));
        }
    }
    sort($paths, SORT_STRING);
    return $paths;
}

function log_mark(): int
{
    global $work;
    clearstatcache(true, $work . '/server.log');
    return (int) @filesize($work . '/server.log');
}

// Neue PHP-Meldungen im Server-Log seit $mark (Warning, Notice, Fatal …).
function log_problems(int $mark): string
{
    global $work;
    usleep(100000);
    $log = (string) @file_get_contents($work . '/server.log', false, null, $mark);
    preg_match_all('/PHP (Warning|Notice|Fatal error|Deprecated|Parse error)[^\n]*/', $log, $m);
    return implode(' | ', $m[0]);
}

function expect(string $label, int $status, array $result, ?callable $more = null): ?array
{
    [$got, $body] = $result;
    $ok = $got === $status && $body !== null && ($more === null || $more($body));
    check($label, $ok, "HTTP $got " . json_encode($body, JSON_UNESCAPED_UNICODE));
    return $body;
}

// UTF-16LE ohne mbstring (nur für ASCII-Testtexte).
function mb_convert_encoding_compat(string $ascii): string
{
    return implode('', array_map(function (string $c): string {
        return $c . "\0";
    }, str_split($ascii)));
}

/* ---------------------------------------------------------------- Aufbau */

foreach (glob($root . '/app/*.php') as $file) {
    $output = [];
    exec(escapeshellarg(PHP_BINARY) . ' -l ' . escapeshellarg($file) . ' 2>&1', $output, $code);
    check('php -l ' . basename($file), $code === 0, implode(' ', $output));
}

copy_tree($root . '/app', $app);
// Frische Installation wie aus dem Release-ZIP: keine Betreiberdaten (ADR 0008).
@unlink($app . '/custom_editor.php');
@unlink($app . '/custom_data.yaml');
remove_tree($app . '/custom_backups');
remove_tree($app . '/custom_images');
// Ein Logo, das der Betreiber per FTP abgelegt hat.
mkdir($app . '/custom_images');
copy($root . '/app/example_images/electra.png', $app . '/custom_images/electra.png');
// Cookie-Name je Installation, abgeleitet vom Ordner des Endpunkts.
$cookieName = 'ladegams_' . substr(hash('sha256', (string) realpath($app)), 0, 12);

$sessions = $work . '/sessions';
mkdir($sessions, 0700);
$sessionFiles = function () use ($sessions): array {
    clearstatcache();
    return glob($sessions . '/sess_*') ?: [];
};

$server = proc_open(
    [PHP_BINARY, '-d', "session.save_path=$sessions", '-S', "127.0.0.1:$port", '-t', $app],
    [0 => ['file', '/dev/null', 'r'], 1 => ['file', $work . '/server.log', 'w'], 2 => ['file', $work . '/server.log', 'a']],
    $pipes
);
register_shutdown_function(function () use ($server, $work): void {
    if (is_resource($server)) {
        proc_terminate($server);
        proc_close($server);
    }
    remove_tree($work);
});

for ($i = 0; $i < 50; $i++) {
    $socket = @fsockopen('127.0.0.1', $port);
    if ($socket) {
        fclose($socket);
        break;
    }
    usleep(100000);
}

echo "editor-api.php on 127.0.0.1:$port\n";

/* ------------------------------------------------------------- Abweisungen */

expect('GET is refused', 405, call(null, ['method' => 'GET']));
expect('missing editor header is refused', 400, call(['action' => 'status'], ['editor' => false]));
expect('foreign origin is refused', 403, call(['action' => 'status'], ['origin' => 'https://evil.example']));
expect('unknown action is refused', 400, call(['action' => 'nope']));

// Methoden: 405 vor jeder Session – kein Cookie, also auch keine Session-Datei.
foreach (['GET', 'PUT', 'OPTIONS'] as $method) {
    expect("$method is refused with 405", 405, call(['action' => 'status'], ['method' => $method, 'cookie' => false]), function (): bool {
        return has_header('/^Allow:\s*POST\s*$/i') && !has_header('/^Set-Cookie:/i');
    });
}

// Kaputter oder untypischer Body.
$mark = log_mark();
expect_refused('body that is not JSON is refused', call(null, ['raw' => 'action=status{', 'cookie' => false]));
expect_refused('JSON array instead of object is refused', call(null, ['raw' => '[{"action":"status"}]', 'cookie' => false]));
expect_refused('JSON list with action value is refused', call(null, ['raw' => '["status"]', 'cookie' => false]));
expect_refused('JSON scalar is refused', call(null, ['raw' => '"status"', 'cookie' => false]));
expect_refused('JSON null is refused', call(null, ['raw' => 'null', 'cookie' => false]));
expect_refused('empty body is refused', call(null, ['raw' => '', 'cookie' => false]));
expect_refused('deeply nested JSON is refused', call(null, ['raw' => str_repeat('{"a":', 100000) . '1' . str_repeat('}', 100000), 'cookie' => false]));
expect_refused('large body without login is refused', call(['action' => 'status', 'pad' => str_repeat('x', 70 * 1024)], ['cookie' => false]), function (array $b): bool {
    global $lastHeaders;
    return strpos(implode("\n", $lastHeaders), ' 413') !== false;
});
expect_refused('invalid UTF-8 in JSON is refused', call(null, ['raw' => "{\"action\":\"stat\xC3\x28us\"}", 'cookie' => false]));
expect_refused('form-urlencoded body is refused', call(null, ['raw' => 'action=status', 'type' => 'application/x-www-form-urlencoded', 'cookie' => false]));
expect_refused('multipart body is refused', call(null, [
    'raw' => "--x\r\nContent-Disposition: form-data; name=\"action\"\r\n\r\nstatus\r\n--x--\r\n",
    'type' => 'multipart/form-data; boundary=x',
    'cookie' => false,
]));
check('broken bodies leave no PHP messages in the log', ($problems = log_problems($mark)) === '', $problems);

// Nur application/json: ein JSON-Body mit anderem Content-Type zählt nicht.
expect_refused('JSON body sent as form-urlencoded is refused', call(['action' => 'status'], ['type' => 'application/x-www-form-urlencoded', 'cookie' => false]));
expect_refused('JSON body sent as text/plain is refused', call(['action' => 'status'], ['type' => 'text/plain', 'cookie' => false]));
expect_refused('JSON body without content type is refused', call(['action' => 'status'], ['type' => null, 'cookie' => false]));
expect('application/json with charset is accepted', 200, call(['action' => 'status'], ['type' => 'application/json; charset=utf-8', 'cookie' => false]));

// Origin-Varianten: nur die eigene oder keine.
expect_refused('origin "null" is refused', call(['action' => 'status'], ['origin' => 'null', 'cookie' => false]));
expect_refused('foreign domain is refused', call(['action' => 'status'], ['origin' => 'https://127.0.0.1.evil.example', 'cookie' => false]));
expect_refused('same host, other port is refused', call(['action' => 'status'], ['origin' => 'http://127.0.0.1:' . ($port + 1), 'cookie' => false]));
expect_refused('same host, default port is refused', call(['action' => 'status'], ['origin' => 'http://127.0.0.1', 'cookie' => false]));
expect_refused('localhost instead of 127.0.0.1 is refused', call(['action' => 'status'], ['origin' => "http://localhost:$port", 'cookie' => false]));
expect_refused('malformed origin is refused', call(['action' => 'status'], ['origin' => 'http://[::1', 'cookie' => false]));
expect('own origin is accepted', 200, call(['action' => 'status'], ['origin' => "http://127.0.0.1:$port", 'cookie' => false]));
expect('request without origin is accepted', 200, call(['action' => 'status'], ['cookie' => false]));
$anonCookie = array_filter($lastHeaders, function (string $line): bool {
    return stripos($line, 'Set-Cookie:') === 0;
});
check('anonymous request gets no session cookie', $anonCookie === [], implode(' | ', $anonCookie));

// Ein manipuliertes Session-Cookie darf nichts kaputt machen.
expect('cookie with illegal session id is handled', 200, call(['action' => 'status'], ['cookie' => $cookieName . '=../../etc/passwd']), function (array $b): bool {
    return $b['authenticated'] === false && !isset($b['token']);
});

expect('made-up session cookie is handled', 200, call(['action' => 'status'], ['cookie' => $cookieName . '=' . str_repeat('a', 32)]), function (array $b): bool {
    return $b['authenticated'] === false;
});
check('requests without login leave no session files', $sessionFiles() === [], implode(', ', $sessionFiles()));
expect('foreign origin names the reverse proxy', 403, call(['action' => 'status'], ['origin' => 'https://evil.example', 'cookie' => false]), function (array $b): bool {
    return ($b['reason'] ?? '') === 'origin';
});

// Unter HTTPS (hier vom Proxy gemeldet) keine Anfragen von der http-Fassung.
foreach (['https', 'HTTPS', 'https, http'] as $proto) {
    expect("http origin under $proto is refused", 403, call(['action' => 'status'], ['origin' => "http://127.0.0.1:$port", 'cookie' => false, 'headers' => ["X-Forwarded-Proto: $proto"]]));
    expect("https origin under $proto is accepted", 200, call(['action' => 'status'], ['origin' => "https://127.0.0.1:$port", 'cookie' => false, 'headers' => ["X-Forwarded-Proto: $proto"]]));
}

$mark = log_mark();
expect_refused('action as array is refused', call(['action' => ['status']], ['cookie' => false]));
check('action as array leaves no PHP message in the log', ($problems = log_problems($mark)) === '', $problems);

/* ------------------------------------------------------------- Einrichtung */

expect('status: not configured', 200, call(['action' => 'status']), function (array $b): bool {
    return $b['configured'] === false && $b['authenticated'] === false && $b['limits']['passwordMinChars'] === 16;
});

// Manueller Modus: ohne Zugangsdatei nimmt der Endpunkt nur status und hash an.
expect('status reports manual mode', 200, call(['action' => 'status']), function (array $b): bool {
    return ($b['mode'] ?? '') === 'manual';
});
foreach (['load' => [], 'backups' => [], 'logos' => [], 'logout' => [], 'save' => ['yaml' => "meta:\noperators:\n", 'base' => ''],
    'logo' => ['name' => 'manual.png', 'data' => base64_encode("\x89PNG\r\n\x1a\n")]] as $manualAction => $extra) {
    expect("$manualAction is refused in manual mode", 409, call(['action' => $manualAction] + $extra), function (array $b): bool {
        return ($b['reason'] ?? '') === 'manual';
    });
}
check('manual mode writes nothing', !file_exists($app . '/custom_data.yaml') && !file_exists($app . '/custom_images/manual.png'));
expect('login before setup is refused', 409, call(['action' => 'login', 'password' => 'irgendwas-lang']));
expect('short password is refused', 400, call(['action' => 'hash', 'password' => 'kurz']));
expect('15 characters are too short', 400, call(['action' => 'hash', 'password' => str_repeat('a', 15)]));
expect('16 emoji count as 16 characters', 200, call(['action' => 'hash', 'password' => str_repeat("\u{1F50B}", 16)]));
expect('password over 72 bytes is refused', 400, call(['action' => 'hash', 'password' => str_repeat("\u{1F50B}", 19)]));

$wrongTypes = [
    'array' => ['korrekt-pferd-batterie'],
    'number' => 12345678901,
    'true' => true,
    'null' => null,
    'object' => ['a' => 'korrekt-pferd-batterie'],
];
$mark = log_mark();
foreach ($wrongTypes as $kind => $value) {
    expect_refused("hash: password as $kind is refused", call(['action' => 'hash', 'password' => $value]));
}
expect_refused('hash: password over 200 characters is refused', call(['action' => 'hash', 'password' => str_repeat('p', 201)]));
expect_refused('hash: password with null byte is refused', call(['action' => 'hash', 'password' => "korrekt-pferd\0batterie-xx"]));
check('wrong password types leave no PHP messages in the log', ($problems = log_problems($mark)) === '', $problems);

// bcrypt kostet Rechenzeit: Ohne Anmeldung nur eine begrenzte Zahl Hashes.
$hashState = $app . '/custom_backups/hash-state.json';
for ($i = 0, $throttled = false; $i < 40 && !$throttled; $i++) {
    [$status] = call(['action' => 'hash', 'password' => str_repeat('h', 16)], ['cookie' => false]);
    $throttled = $status === 429;
}
check('hash is throttled after 30 requests', $throttled && $i === 30, "after $i requests");
unlink($hashState);
expect('hash works again after the window', 200, call(['action' => 'hash', 'password' => str_repeat('h', 16)], ['cookie' => false]));
file_put_contents($hashState, 'kaputt');
expect('corrupt hash counter counts as exhausted', 429, call(['action' => 'hash', 'password' => str_repeat('h', 16)], ['cookie' => false]));
unlink($hashState);

$password = 'korrekt-pferd-batterie';
$setup = expect('hash returns an access file', 200, call(['action' => 'hash', 'password' => $password]), function (array $b): bool {
    return strpos($b['file'] ?? '', "return ['password_hash' => '") !== false;
});
file_put_contents($app . '/custom_editor.php', (string) ($setup['file'] ?? ''));

expect('status: configured', 200, call(['action' => 'status']), function (array $b): bool {
    return $b['configured'] === true && $b['authenticated'] === false && !isset($b['token']) && $b['mode'] === 'web';
});
expect('hash after setup is refused', 409, call(['action' => 'hash', 'password' => $password]));

/* ---------------------------------------------------------------- Anmeldung */

// Ohne eigene custom_data.yaml liefert load das Beispiel mit leerer Version.
$yaml = (string) file_get_contents($app . '/custom_data.example.yaml');
expect('load without custom_data.yaml returns the example', 200, call(['action' => 'load']), function (array $b) use ($yaml): bool {
    return $b['yaml'] === $yaml && $b['version'] === '' && $b['example'] === true;
});
$save = function (string $base, array $extra = []) use ($yaml): array {
    return $extra + ['action' => 'save', 'yaml' => $yaml, 'base' => $base];
};
$logo = function (string $name, string $data): array {
    return ['action' => 'logo', 'name' => $name, 'data' => $data];
};
$changed = $yaml . "\n# geändert im Test\n";

// Falsche Typen zählen nicht als Fehlversuch und kosten keine Sekunde.
$mark = log_mark();
foreach ($wrongTypes as $kind => $value) {
    expect_refused("login: password as $kind is refused", call(['action' => 'login', 'password' => $value]));
}
expect_refused('login: missing password is refused', call(['action' => 'login']));
check('login with wrong types leaves no PHP messages in the log', ($problems = log_problems($mark)) === '', $problems);

$hashInFile = preg_match("/'password_hash' => '([^']+)'/", (string) file_get_contents($app . '/custom_editor.php'), $m) ? $m[1] : '';
check('access file holds a hash', $hashInFile !== '');
// Verrät eine Antwort den Hash oder den Inhalt von custom_editor.php?
$leaks = function () use ($hashInFile): bool {
    global $lastRaw;
    $raw = str_replace('\\/', '/', $lastRaw);
    return ($hashInFile !== '' && strpos($raw, $hashInFile) !== false)
        || preg_match('/password_hash|\$2y\$|\$argon2/', $lastRaw) === 1;
};

expect('wrong password is refused', 401, call(['action' => 'login', 'password' => 'falsch-falsch-falsch']));
expect('save without login is refused', 401, call($save('')));
expect('logo without login is refused', 401, call($logo('anon.png', base64_encode("\x89PNG\r\n\x1a\n"))));
expect('logo list without login is refused', 401, call(['action' => 'logos']));
// Nullbyte: bcrypt würde am Nullbyte abschneiden, "<Passwort>\0<beliebig>" wäre richtig.
expect_refused('login with null byte after the password is refused', call(['action' => 'login', 'password' => $password . "\0beliebig"], ['cookie' => false]));

$login = expect('login', 200, call(['action' => 'login', 'password' => $password]), function (array $b): bool {
    return strlen($b['token'] ?? '') === 64;
});
$token = (string) ($login['token'] ?? '');
$setCookie = implode("\n", array_filter($lastHeaders, function (string $line) use ($cookieName): bool {
    return stripos($line, 'Set-Cookie: ' . $cookieName . '=') === 0;
}));
check('login sets the per-installation session cookie', $setCookie !== '' && $cookie !== '', $setCookie);
check('session cookie is HttpOnly and SameSite=Strict', stripos($setCookie, 'HttpOnly') !== false && stripos($setCookie, 'SameSite=Strict') !== false, $setCookie);
check('session cookie is bound to the app folder', stripos($setCookie, 'path=/;') !== false || stripos($setCookie, 'path=/') !== false, $setCookie);

expect('first save creates custom_data.yaml', 200, call($save(''), ['token' => $token]));
check('custom_data.yaml created from the example', (string) @file_get_contents($app . '/custom_data.yaml') === $yaml);
check('first save makes no backup', glob($app . '/custom_backups/custom_data-*.yaml') === []);
check('example file untouched', file_get_contents($app . '/custom_data.example.yaml') === file_get_contents($root . '/app/custom_data.example.yaml'));

$loaded = expect('load returns yaml and version', 200, call(['action' => 'load']), function (array $b) use ($yaml): bool {
    return $b['yaml'] === $yaml && $b['version'] === hash('sha256', $yaml);
});
$version = (string) ($loaded['version'] ?? '');

expect('save without token is refused', 403, call($save($version)));
expect('save with wrong token is refused', 403, call($save($version), ['token' => str_repeat('0', 64)]), function (array $b): bool {
    return ($b['reason'] ?? '') === 'token';
});

/* ------------------------------------------------------------------- Logos */

$png = base64_encode("\x89PNG\r\n\x1a\n" . str_repeat("\0", 32));
$auth = ['token' => $token];

// Fehlt der Logo-Ordner noch, ist die Liste leer – ohne Meldung im Log.
rename($app . '/custom_images', $app . '/images-away');
$mark = log_mark();
expect('logo list without a logo folder is empty', 200, call(['action' => 'logos'], $auth), function (array $b): bool {
    return $b['logos'] === [];
});
check('missing logo folder leaves no PHP message in the log', ($problems = log_problems($mark)) === '', $problems);
rename($app . '/images-away', $app . '/custom_images');

expect('double extension is refused', 422, call($logo('x.php.png', $png), $auth));
expect('path in logo name is refused', 422, call($logo('../index.png', $png), $auth));
expect('.htaccess is refused', 422, call($logo('.htaccess', $png), $auth));
expect('php extension is refused', 422, call($logo('shell.php', $png), $auth));
expect('wrong magic bytes are refused', 422, call($logo('fake.png', base64_encode('<?php echo 1;')), $auth));
expect('png with php code is refused', 422, call($logo('poly.png', base64_encode("\x89PNG\r\n\x1a\n<?php echo 1; ?>")), $auth));
expect('jpg named png is refused', 422, call($logo('photo.png', base64_encode("\xFF\xD8\xFF\xE0" . str_repeat("\0", 16))), $auth));
expect('logo name with trailing newline is refused', 422, call($logo("nl-test.png\n", $png), $auth));
check('no logo file with newline in its name', !file_exists($app . "/custom_images/nl-test.png\n"));

expect('logo upload', 200, call($logo('test-logo.png', $png), $auth), function (array $b): bool {
    return $b['name'] === 'test-logo.png';
});
check('logo file written', is_file($app . '/custom_images/test-logo.png'));
$imageHtaccess = (string) @file_get_contents($app . '/custom_images/.htaccess');
check('logo folder gets nosniff and sandbox', strpos($imageHtaccess, 'sandbox') !== false && strpos($imageHtaccess, 'nosniff') !== false
    && strpos($imageHtaccess, '<IfModule mod_headers.c>') !== false && !preg_match('/^\s*(php_|Options|AddType|AddHandler|SetHandler|Rewrite)/mi', $imageHtaccess));
check('no warning when the logo folder is protected', !isset(json_decode($lastRaw, true)['warning']));
expect('same logo again is accepted', 200, call($logo('test-logo.png', $png), $auth));
expect('other content under an existing name is refused', 409, call($logo('test-logo.png', base64_encode("\x89PNG\r\n\x1a\nanders")), $auth), function (array $b): bool {
    return ($b['reason'] ?? '') === 'exists';
});
expect('files placed by FTP are never overwritten', 409, call($logo('electra.png', $png), $auth));

// Logo-Liste (ADR 0010): nur gültige Logo-Namen, nur Dateien, keine Links.
mkdir($app . '/custom_images/ordner.png');
file_put_contents($app . '/custom_images/x.php.png', 'x');
file_put_contents($app . '/custom_images/mit leer.png', 'x');
@symlink($app . '/index.html', $app . '/custom_images/link.svg');
expect('logo list', 200, call(['action' => 'logos'], $auth), function (array $b): bool {
    return $b['logos'] === ['electra.png', 'test-logo.png'];
});
rmdir($app . '/custom_images/ordner.png');
@unlink($app . '/custom_images/x.php.png');
@unlink($app . '/custom_images/mit leer.png');
@unlink($app . '/custom_images/link.svg');

// Ordner voll: 300 Dateien. Platzhalter direkt anlegen, danach wieder entfernen.
$fillers = [];
for ($i = count(glob($app . '/custom_images/*')); $i < 300; $i++) {
    $fillers[] = $file = $app . '/custom_images/filler-' . $i . '.png';
    file_put_contents($file, 'x');
}
expect('logo folder quota of 300 files', 413, call($logo('one-too-many.png', $png), $auth));
check('nothing written over the quota', !file_exists($app . '/custom_images/one-too-many.png'));
array_map('unlink', $fillers);

/* --------------------------------------------------------------------- SVG */

$svgOut = function (string $name) use ($app): string {
    return (string) @file_get_contents($app . '/custom_images/' . $name);
};
// Nichts Ausführbares und nichts Nachladbares in einer gespeicherten SVG-Datei.
$svgClean = function (string $xml): bool {
    return $xml !== ''
        && strpos($xml, 'xmlns="http://www.w3.org/2000/svg"') !== false
        && preg_match('/script|foreignObject|iframe|<\s*[\w:]*(set|animate)|\son\w+\s*=|<!DOCTYPE|<!ENTITY|<\?php|javascript:|xhtml/i', $xml) !== 1;
};

if (!class_exists('DOMDocument')) {
    echo "  note  PHP extension dom is missing: SVG logos are refused, SVG checks reduced\n";
    expect('svg without dom is refused with a hint', 422, call($logo('no-dom.svg', base64_encode('<svg xmlns="http://www.w3.org/2000/svg"/>')), $auth), function (array $b): bool {
        return strpos($b['error'], 'dom') !== false;
    });
} else {
    $n = 0;
    $cleaned = function (string $label, string $svg, ?callable $more = null) use (&$n, $logo, $auth, $svgOut, $svgClean): void {
        $name = 'svg-' . (++$n) . '.svg';
        expect($label, 200, call($logo($name, base64_encode($svg)), $auth), function (array $b) use ($name, $svgOut, $svgClean, $more): bool {
            $xml = $svgOut($name);
            return $svgClean($xml) && ($more === null || $more($b, $xml));
        });
    };
    $refused = function (string $label, string $svg) use (&$n, $logo, $auth, $app): void {
        $name = 'svg-' . (++$n) . '.svg';
        expect($label, 422, call($logo($name, base64_encode($svg)), $auth));
        check("$label: nothing written", !file_exists($app . '/custom_images/' . $name));
    };
    $svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">';
    $xhtml = 'xmlns:h="http://www.w3.org/1999/xhtml"';

    foreach (['bmw.svg', 'linzAg.svg'] as $shipped) {
        $cleaned("shipped logo $shipped is kept", (string) file_get_contents($root . '/app/example_images/' . $shipped), function (array $b, string $xml): bool {
            return substr_count($xml, '<path') > 0;
        });
    }
    $cleaned('app logo with DOCTYPE is kept', (string) file_get_contents($root . '/app/images/logo.svg'), function (array $b, string $xml): bool {
        return substr_count($xml, '<circle') > 0 && substr_count($xml, '<image') === 2 && substr_count($xml, '<use') === 2;
    });
    $cleaned('Illustrator entities are resolved', '<?xml version="1.0" encoding="utf-8"?>'
        . '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" ['
        . '<!ENTITY ns_svg "http://www.w3.org/2000/svg"><!ENTITY ns_xlink "http://www.w3.org/1999/xlink">]>'
        . '<svg version="1.1" xmlns="&ns_svg;" xmlns:xlink="&ns_xlink;" viewBox="0 0 10 10"><style>.st0{fill:url(#g)}</style>'
        . '<linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient><path class="st0" d="M0 0h10v10z"/></svg>',
        function (array $b, string $xml): bool {
            return strpos($xml, '<path') !== false && strpos($xml, 'url(#g)') !== false;
        });
    $cleaned('plain <svg> without namespace gets one', '<svg viewBox="0 0 1 1"><rect width="1" height="1"/></svg>');
    $cleaned('script is removed', $svg . '<script>alert(1)</script><rect width="1" height="1"/></svg>', function (array $b): bool {
        return in_array('script', $b['removed'], true);
    });
    $cleaned('script with svg prefix is removed', $svg . '<x:script xmlns:x="http://www.w3.org/2000/svg">alert(1)</x:script></svg>');
    $cleaned('xhtml script is removed', '<svg xmlns="http://www.w3.org/2000/svg" ' . $xhtml . '><h:script>alert(1)</h:script></svg>');
    $cleaned('xhtml iframe is removed', '<svg xmlns="http://www.w3.org/2000/svg" ' . $xhtml . '><h:iframe srcdoc="&lt;script&gt;alert(1)&lt;/script&gt;"/></svg>');
    $cleaned('foreignObject is removed', $svg . '<foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject></svg>');
    $cleaned('event attributes are removed', '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="1" height="1" onclick="x()"/></svg>', function (array $b): bool {
        return in_array('@onload', $b['removed'], true);
    });
    // Kein wohlgeformtes XML (Browser-HTML würde es als onclick lesen) – abgelehnt.
    $refused('event attribute after a slash is refused', '<svg xmlns="http://www.w3.org/2000/svg"><rect/onclick="x()" width="1"/></svg>');
    $cleaned('animation is removed', $svg . '<a><set attributeName="href" to="javascript:alert(1)"/><animate attributeName="href" values="javascript:alert(1)"/></a></svg>');
    $cleaned('php processing instruction is removed', $svg . '<?php system($_GET["c"]); ?><rect width="1" height="1"/></svg>');
    $cleaned('comments are removed', $svg . '<!-- <script>alert(1)</script> --><rect width="1" height="1"/></svg>');
    $cleaned('internal href is kept', '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><defs><path id="p" d="M0 0"/></defs><use xlink:href="#p"/></svg>', function (array $b, string $xml): bool {
        return strpos($xml, 'href="#p"') !== false;
    });
    $refused('external image is refused', $svg . '<image href="https://example.org/x.png"/></svg>');
    $refused('javascript href is refused', '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href="javascript:alert(1)"/></svg>');
    $refused('external use is refused', $svg . '<use href="other.svg#x"/></svg>');
    $refused('svg data uri is refused', $svg . '<image href="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="/></svg>');
    $refused('external url() in style is refused', $svg . '<style>rect{fill:url(https://example.org/x)}</style></svg>');
    $refused('css escape is refused', $svg . '<style>rect{fill:u\72 l(https://example.org/x)}</style></svg>');
    $refused('@import is refused', $svg . '<style>@import "https://example.org/x.css";</style></svg>');
    // Kommentar, CDATA oder ein entferntes Element teilen den Text; geprüft wird das Ganze.
    $refused('@import split by a comment is refused', $svg . '<style>@imp<!-- -->ort "https://example.org/x.css";</style></svg>');
    $refused('@import split by CDATA is refused', $svg . '<style>@imp<![CDATA[ort "https://example.org/x.css";]]></style></svg>');
    $refused('url() split by a removed element is refused', $svg . '<style>rect{fill:ur<b/>l(https://example.org/x)}</style></svg>');
    $refused('url() with a no-break space is refused', $svg . '<rect fill="url(&#xA0;#x)"/></svg>');
    $cleaned('harmless style with comment and CDATA is kept', $svg . '<style>.a{fill:<!-- x -->red}<![CDATA[.b{fill:url(#g)}]]></style></svg>', function (array $b, string $xml): bool {
        return strpos($xml, 'url(#g)') !== false;
    });
    $refused('image-set is refused', '<svg xmlns="http://www.w3.org/2000/svg"><rect style="fill:image-set(&quot;https://example.org/x&quot; 1x)"/></svg>');
    $refused('external url() in attribute is refused', '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="url(https://example.org/x)"/></svg>');
    $refused('external entity is refused', '<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg xmlns="http://www.w3.org/2000/svg"><text>&x;</text></svg>');
    $refused('parameter entity is refused', '<!DOCTYPE svg [<!ENTITY % x SYSTEM "https://example.org/x.dtd"> %x;]><svg xmlns="http://www.w3.org/2000/svg"/>');
    $refused('nested entities are refused', '<!DOCTYPE svg [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;">]><svg xmlns="http://www.w3.org/2000/svg"><text>&b;</text></svg>');
    $refused('DOCTYPE with SYSTEM id is refused', '<!DOCTYPE svg SYSTEM "file:///etc/passwd"><svg xmlns="http://www.w3.org/2000/svg"/>');
    $refused('foreign encoding is refused', '<?xml version="1.0" encoding="ISO-2022-JP"?><svg xmlns="http://www.w3.org/2000/svg"><scr' . "\x1b(B" . 'ipt>alert(1)</script></svg>');
    $refused('UTF-16 is refused', mb_convert_encoding_compat('<svg xmlns="http://www.w3.org/2000/svg"/>'));
    $refused('not an svg root is refused', '<html xmlns="http://www.w3.org/1999/xhtml"><script>alert(1)</script></html>');
    $refused('broken XML is refused', '<svg xmlns="http://www.w3.org/2000/svg"><rect></svg>');
}

/* ---------------------------------------------------------------- Speichern */

expect('yaml without operators is refused', 422, call(['action' => 'save', 'yaml' => "meta:\n  page_title: x\n", 'base' => $version], $auth));
expect('yaml with control characters is refused', 422, call($save($version, ['yaml' => $yaml . "\x7F"]), $auth));

$saved = expect('save', 200, call($save($version, ['yaml' => $changed]), $auth), function (array $b): bool {
    return preg_match('/^custom_data-\d{8}-\d{6}(-\d+)?\.yaml$/', $b['backup']) === 1;
});
check('yaml written as sent', file_get_contents($app . '/custom_data.yaml') === $changed);
check('backup written', is_file($app . '/custom_backups/' . ($saved['backup'] ?? '-')));
check('backup dir is closed to the web', is_file($app . '/custom_backups/.htaccess'));
check('no temporary files left', glob($app . '/.tmp-*') === [] && glob($app . '/custom_images/.tmp-*') === []);

$backupCount = count(glob($app . '/custom_backups/custom_data-*.yaml'));
expect('unchanged save writes nothing', 200, call($save((string) $saved['version'], ['yaml' => $changed]), $auth), function (array $b): bool {
    return ($b['unchanged'] ?? false) === true;
});
check('unchanged save uses no backup', count(glob($app . '/custom_backups/custom_data-*.yaml')) === $backupCount);

expect('stale base is a conflict', 409, call($save($version), $auth), function (array $b) use ($saved): bool {
    return $b['version'] === $saved['version'];
});
expect('force overrides the conflict', 200, call($save($version, ['force' => true]), $auth));
// Steht auf dem Server wieder genau die zuletzt gesicherte Fassung (z. B. per FTP
// zurückgespielt), entsteht keine zweite, gleiche Sicherung.
$newest = glob($app . '/custom_backups/custom_data-*.yaml');
usort($newest, function (string $x, string $y): int {
    return strnatcmp(substr(basename($y), 0, -5), substr(basename($x), 0, -5));
});
copy($newest[0], $app . '/custom_data.yaml');
$backupCount = count(glob($app . '/custom_backups/custom_data-*.yaml'));
expect('save over the last backed-up content', 200, call($save('', ['yaml' => $changed, 'force' => true]), $auth));
check('no duplicate backup of identical content', count(glob($app . '/custom_backups/custom_data-*.yaml')) === $backupCount);
expect('and back', 200, call($save('', ['force' => true]), $auth));
for ($i = 0; $i < 22; $i++) {
    call($save('', ['yaml' => $yaml . "\n# Runde $i\n", 'force' => true]), $auth);
}
check('at most 20 backups are kept', count(glob($app . '/custom_backups/custom_data-*.yaml')) === 20);
expect('and back again', 200, call($save('', ['force' => true]), $auth));

$backups = expect('backups are listed, newest first', 200, call(['action' => 'backups'], $auth), function (array $b): bool {
    $sorted = $b['backups'];
    usort($sorted, function (string $x, string $y): int {
        return strnatcmp(substr($y, 0, -5), substr($x, 0, -5));
    });
    return count($b['backups']) >= 2 && $sorted === $b['backups'];
});
$adjacentDuplicates = 0;
$ordered = array_reverse($backups['backups'] ?? []);
for ($i = 1; $i < count($ordered); $i++) {
    if (hash_file('sha256', $app . '/custom_backups/' . $ordered[$i]) === hash_file('sha256', $app . '/custom_backups/' . $ordered[$i - 1])) {
        $adjacentDuplicates++;
    }
}
check('no two consecutive backups are identical', $adjacentDuplicates === 0);
expect('backup can be loaded', 200, call(['action' => 'load', 'backup' => $backups['backups'][0] ?? ''], $auth));
expect('backup name is checked', 404, call(['action' => 'load', 'backup' => '../custom_editor.php'], $auth));

/* ------------------------------------------------- Robustheit (angemeldet) */

$currentVersion = function (): string {
    [, $b] = call(['action' => 'load']);
    return (string) ($b['version'] ?? '');
};
$version = $currentVersion();
$dataBefore = (string) file_get_contents($app . '/custom_data.yaml');
$treeBefore = tree($work);
$dataUnchanged = function () use ($app, $dataBefore): bool {
    clearstatcache();
    return file_get_contents($app . '/custom_data.yaml') === $dataBefore;
};

// Sicherungsnamen: nur echte Sicherungen aus custom_backups/.
$realBackup = (string) ($backups['backups'][0] ?? 'custom_data-20260101-000000.yaml');
$backupNames = [
    '../custom_data.yaml',
    '../custom_editor.php',
    '..%2Fcustom_editor.php',
    '%2e%2e%2fcustom_editor.php',
    '..\\custom_editor.php',
    $realBackup . "\0",
    $realBackup . "\0../../custom_editor.php",
    "\0" . $realBackup,
    $realBackup . '/../../custom_editor.php',
    $realBackup . "\n",
    $app . '/custom_editor.php',
    $app . '/custom_backups/' . $realBackup,
    '/etc/passwd',
    'custom_backups/' . $realBackup,
    '',
];
foreach ($backupNames as $name) {
    expect_refused('backup name ' . json_encode($name) . ' is refused', call(['action' => 'load', 'backup' => $name], $auth), function () use ($leaks): bool {
        return !$leaks();
    });
}
expect_refused('backup name as array is refused', call(['action' => 'load', 'backup' => [$realBackup]], $auth));
expect_refused('backup name as number is refused', call(['action' => 'load', 'backup' => 20260101], $auth));
expect_refused('backup name null is refused', call(['action' => 'load', 'backup' => null], $auth));

// Falsche Datentypen beim Speichern.
$mark = log_mark();
expect_refused('empty token header is refused', call($save($version), ['token' => '']));
expect_refused('yaml as array is refused', call($save($version, ['yaml' => [$yaml]]), $auth));
expect_refused('yaml with null byte is refused', call($save($version, ['yaml' => $yaml . "\0"]), $auth));
expect_refused('logo without name is refused', call(['action' => 'logo', 'data' => $png], $auth));
expect_refused('logo without data is refused', call(['action' => 'logo', 'name' => 'nodata.png'], $auth));
expect_refused('logo name as number is refused', call(['action' => 'logo', 'name' => 5, 'data' => $png], $auth));
expect_refused('logo name as array is refused', call(['action' => 'logo', 'name' => ['a.png'], 'data' => $png], $auth));
expect_refused('logo data as array is refused', call(['action' => 'logo', 'name' => 'arr.png', 'data' => [$png]], $auth));
expect_refused('logo data that is not base64 is refused', call($logo('b64.png', '!!nicht*base64!!'), $auth));
expect_refused('empty logo data is refused', call($logo('empty.png', ''), $auth));
expect_refused('base as number is refused', call($save($version, ['base' => 12345]), $auth));
expect_refused('base as array is refused', call($save($version, ['base' => [$version]]), $auth));
expect_refused('force "true" as string does not count', call($save('veraltet', ['force' => 'true', 'yaml' => $changed]), $auth));
expect_refused('force 1 does not count', call($save('veraltet', ['force' => 1, 'yaml' => $changed]), $auth));
check('wrong types leave no PHP messages in the log', ($problems = log_problems($mark)) === '', $problems);
check('custom_data.yaml unchanged after wrong types', $dataUnchanged());

// Logo-Namen außerhalb von ^[A-Za-z0-9][A-Za-z0-9_-]{0,80}\.(png|jpg|jpeg|webp|svg)\z.
// 81 Zeichen vor dem Punkt sind erlaubt, 82 nicht.
$badNames = [
    'logo.PNG', 'logo.Svg', 'lögo.png', 'logo.phtml', 'logo.php5', 'logo.phar', '.user.ini', 'user.ini',
    '.htaccess', 'my logo.png', str_repeat('a', 82) . '.png', '-logo.png', '_logo.png', 'logo.png.',
    'logo.png/', 'sub/logo.png', '..png', '.png', 'logo', '', "logo\0.png", "logo.png\0.php",
    'logo%2Epng', 'C:\\logo.png', '/tmp/logo.png', 'logo.svgz', 'logo.png ', "logo.svg\n", "logo.png\r\n",
];
foreach ($badNames as $name) {
    $ext = strtolower((string) pathinfo($name, PATHINFO_EXTENSION));
    $data = $ext === 'svg' ? base64_encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>') : $png;
    expect_refused('logo name ' . json_encode($name) . ' is refused', call($logo($name, $data), $auth));
}

// Grenzen.
expect_refused('yaml just over 512 KB is refused', call($save($version, ['yaml' => str_pad($yaml . "\n# ", 512 * 1024 + 1, 'x')]), $auth));
$big = base64_encode("\x89PNG\r\n\x1a\n" . str_repeat("\0", 2 * 1024 * 1024 - 8 + 1));
expect_refused('logo over 2 MB is refused', call($logo('big.png', $big), $auth));
expect_refused('request over 4 MB is refused', call($logo('huge.png', $big . $big), $auth));
unset($big);

check('custom_data.yaml unchanged after refused saves', $dataUnchanged());
$treeAfter = tree($work);
check('refused saves created no file', array_diff($treeAfter, $treeBefore) === [], implode(', ', array_map('json_encode', array_diff($treeAfter, $treeBefore))));
check('refused saves left no temporary files', preg_grep('#(^|/)\.tmp-#', $treeAfter) === []);

// Ein symbolischer Link als custom_data.yaml wird nicht durch eine Datei ersetzt.
rename($app . '/custom_data.yaml', $work . '/shared.yaml');
symlink($work . '/shared.yaml', $app . '/custom_data.yaml');
expect('save over a symbolic link is refused', 500, call($save($version, ['yaml' => $changed]), $auth));
check('symbolic link and its target are untouched', is_link($app . '/custom_data.yaml') && file_get_contents($work . '/shared.yaml') === $dataBefore);
expect('status reports a symbolic link as not writable', 200, call(['action' => 'status']), function (array $b): bool {
    return $b['writable'] === false;
});
unlink($app . '/custom_data.yaml');
rename($work . '/shared.yaml', $app . '/custom_data.yaml');
expect('status reports a normal file as writable', 200, call(['action' => 'status']), function (array $b): bool {
    return $b['writable'] === true;
});

/* ---------------------------------------------------------------- Abmelden */

expect('logout', 200, call(['action' => 'logout'], $auth));
check('logout removes the session file', $sessionFiles() === [], implode(', ', $sessionFiles()));
expect('status after logout', 200, call(['action' => 'status']), function (array $b): bool {
    return $b['authenticated'] === false;
});
expect('save after logout is refused', 401, call($save($version), $auth));
expect('logo list after logout is refused', 401, call(['action' => 'logos'], $auth));

/* ------------------------------------------------- Ohne Anmeldung: nichts preisgeben */

$dataBefore = (string) file_get_contents($app . '/custom_data.yaml');
foreach (['after logout' => [], 'without cookie' => ['cookie' => false]] as $how => $options) {
    $unauth = [
        'hash' => ['action' => 'hash', 'password' => $password],
        'save' => $save($version, ['force' => true, 'yaml' => $changed]),
        'logo' => $logo('unauth.png', $png),
        'backups' => ['action' => 'backups'],
        'load backup' => ['action' => 'load', 'backup' => $realBackup],
        'load ../custom_editor.php' => ['action' => 'load', 'backup' => '../custom_editor.php'],
    ];
    foreach ($unauth as $what => $body) {
        expect_refused("$what $how is refused and leaks nothing", call($body, $options + ['token' => $token]), function (array $b) use ($leaks): bool {
            return !$leaks() && !isset($b['yaml']) && !isset($b['backups']) && !isset($b['file']) && !isset($b['token']);
        });
    }
    expect("status $how leaks nothing", 200, call(['action' => 'status'], $options), function (array $b) use ($leaks): bool {
        return !$leaks() && !isset($b['token']) && $b['authenticated'] === false;
    });
}
check('custom_data.yaml unchanged without login', file_get_contents($app . '/custom_data.yaml') === $dataBefore);
check('no logo written without login', !file_exists($app . '/custom_images/unauth.png'));

/* ---------------------------------------------------------------- Sperre */

for ($i = 0; $i < 10; $i++) {
    call(['action' => 'login', 'password' => 'falsch-' . $i . '-falsch']);
}
expect('lockout after repeated failures', 429, call(['action' => 'login', 'password' => $password]));

// Die Sperre gilt für alle: neue Session, kein Cookie, gefälschte Absenderadresse.
expect('lockout holds without cookie', 429, call(['action' => 'login', 'password' => $password], ['cookie' => false]));
expect('lockout holds with a made-up session id', 429, call(['action' => 'login', 'password' => $password], ['cookie' => $cookieName . '=' . bin2hex(random_bytes(16))]));
foreach (['X-Forwarded-For: 203.0.113.' . random_int(1, 254), 'X-Real-IP: 198.51.100.7', 'Forwarded: for=192.0.2.60', 'Client-IP: 192.0.2.61'] as $spoof) {
    expect("lockout holds with $spoof", 429, call(['action' => 'login', 'password' => $password], ['cookie' => false, 'headers' => [$spoof]]));
}
expect('lockout holds with X-Forwarded-For and old cookie', 429, call(['action' => 'login', 'password' => $password], ['headers' => ['X-Forwarded-For: 127.0.0.2']]));
expect('lockout holds with X-Forwarded-Proto https', 429, call(['action' => 'login', 'password' => $password], ['cookie' => false, 'headers' => ['X-Forwarded-Proto: https', 'X-Forwarded-For: 10.0.0.1']]));

$loginState = $app . '/custom_backups/login-state.json';
file_put_contents($loginState, '{"fails":');
expect('corrupt login state counts as locked', 429, call(['action' => 'login', 'password' => $password], ['cookie' => false]));
unlink($loginState);
expect('login works again after the window', 200, call(['action' => 'login', 'password' => $password], ['cookie' => false]));
call(['action' => 'login', 'password' => 'falsch-falsch-falsch'], ['cookie' => false]);
$counted = json_decode((string) file_get_contents($loginState), true);
check('failed login is counted', ($counted['fails'] ?? 0) === 1);

/* ------------------------------------------- Sitzungsende und neuer Zugang */

$relogin = function () use ($password): array {
    global $cookie;
    $cookie = '';
    [, $b] = call(['action' => 'login', 'password' => $password]);
    return ['token' => (string) ($b['token'] ?? '')];
};
array_map('unlink', $sessionFiles());
$auth = $relogin();
expect('logged in again', 200, call(['action' => 'backups'], $auth));
// Zwei Stunden ohne Aktivität: den Zeitstempel in der Session-Datei zurückdrehen.
$files = $sessionFiles();
check('login creates exactly one session file', count($files) === 1, implode(', ', $files));
$raw = (string) file_get_contents($files[0] ?? '/dev/null');
$old = preg_replace_callback('/"seen";i:(\d+)/', function (array $m): string {
    return '"seen";i:' . ((int) $m[1] - 7300);
}, $raw);
check('session file holds the time of the last activity', $old !== $raw);
file_put_contents($files[0] ?? '/dev/null', $old);
expect('session ends after two idle hours', 401, call(['action' => 'backups'], $auth));

$auth = $relogin();
$accessFile = (string) file_get_contents($app . '/custom_editor.php');
file_put_contents($app . '/custom_editor.php', "<?php\nreturn ['password_hash' => '" . password_hash('ein-ganz-anderes-passwort', PASSWORD_DEFAULT) . "'];\n");
expect('a new access file ends running sessions', 401, call(['action' => 'backups'], $auth));
file_put_contents($app . '/custom_editor.php', $accessFile);

/* ------------------------------------------------- HTTPS-Pflicht (php-cgi) */

// php -S ist von der HTTPS-Pflicht ausgenommen; unter CGI gilt sie wie auf einem
// echten Webserver.
$cgi = PHP_BINDIR . '/php-cgi';
if (!is_executable($cgi)) {
    $cgi = trim((string) shell_exec('command -v php-cgi 2>/dev/null'));
}
if ($cgi === '') {
    echo "  note  php-cgi is missing: HTTPS requirement and Secure cookie not checked\n";
    check('php-cgi is available where it is required', getenv('REQUIRE_CGI') !== '1');
} else {
    /** @return array{0:int,1:?array,2:string} */
    $cgiCall = function (array $body, array $env) use ($cgi, $app, $sessions): array {
        $content = (string) json_encode($body);
        $process = proc_open(
            [$cgi, '-d', "session.save_path=$sessions"],
            [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'w']],
            $pipes,
            $app,
            $env + [
                'PATH' => (string) getenv('PATH'),
                'REDIRECT_STATUS' => '1',
                'GATEWAY_INTERFACE' => 'CGI/1.1',
                'SERVER_PROTOCOL' => 'HTTP/1.1',
                'SERVER_PORT' => '80',
                'REQUEST_METHOD' => 'POST',
                'SCRIPT_FILENAME' => $app . '/editor-api.php',
                'SCRIPT_NAME' => '/editor-api.php',
                'CONTENT_TYPE' => 'application/json',
                'CONTENT_LENGTH' => (string) strlen($content),
                'HTTP_HOST' => 'ladegams.example',
                'HTTP_X_LADEGAMS_EDITOR' => '1',
            ]
        );
        fwrite($pipes[0], $content);
        fclose($pipes[0]);
        $answer = (string) stream_get_contents($pipes[1]);
        fclose($pipes[1]);
        proc_close($process);
        [$head, $json] = explode("\r\n\r\n", $answer, 2) + ['', ''];
        $status = preg_match('/^Status:\s*(\d{3})/mi', $head, $m) ? (int) $m[1] : 200;
        $decoded = json_decode($json, true);
        return [$status, is_array($decoded) ? $decoded : null, $head];
    };
    $loginBody = ['action' => 'login', 'password' => $password];

    [$status, $b] = $cgiCall(['action' => 'status'], []);
    check('plain http: status reports missing HTTPS', $status === 200 && ($b['https'] ?? null) === false, "HTTP $status " . json_encode($b));
    [$status, $b, $head] = $cgiCall($loginBody, []);
    check('plain http: login is refused', $status === 403 && stripos($head, 'Set-Cookie') === false, "HTTP $status " . json_encode($b));
    [$status] = $cgiCall($loginBody, ['REMOTE_ADDR' => '127.0.0.1']);
    check('plain http: 127.0.0.1 is no exception', $status === 403, "HTTP $status");
    [$status, $b, $head] = $cgiCall($loginBody, ['HTTPS' => 'on', 'SERVER_PORT' => '443']);
    $cookieLine = implode(' | ', preg_grep('/^Set-Cookie:/i', explode("\r\n", $head)) ?: []);
    check('https: login works', $status === 200 && strlen($b['token'] ?? '') === 64, "HTTP $status " . json_encode($b));
    check('https: session cookie is Secure, HttpOnly, SameSite=Strict', preg_match('/;\s*secure/i', $cookieLine) === 1
        && stripos($cookieLine, 'HttpOnly') !== false && stripos($cookieLine, 'SameSite=Strict') !== false, $cookieLine);

    $session = preg_match('/Set-Cookie:\s*([^;]+)/i', $cookieLine, $m) ? $m[1] : '';
    $saveBody = $save('', ['force' => true]);
    [$status] = $cgiCall($saveBody, ['HTTP_COOKIE' => $session, 'HTTP_X_LADEGAMS_TOKEN' => (string) ($b['token'] ?? '')]);
    check('plain http: save with a valid session is refused', $status === 403, "HTTP $status");
    [$status] = $cgiCall($saveBody, ['HTTP_COOKIE' => $session, 'HTTP_X_LADEGAMS_TOKEN' => (string) ($b['token'] ?? ''), 'HTTP_X_FORWARDED_PROTO' => 'https']);
    check('https behind a proxy: save works', $status === 200, "HTTP $status");
}

/* --------------------------------------- Umschalten nur über den Server */

// Zugangsdatei umbenennen = zurück in den manuellen Modus, auch für eine laufende Sitzung.
rename($app . '/custom_editor.php', $app . '/custom_editor.php.off');
expect('renamed access file: manual mode', 200, call(['action' => 'status']), function (array $b): bool {
    return $b['mode'] === 'manual' && $b['authenticated'] === false;
});
$dataBefore = (string) file_get_contents($app . '/custom_data.yaml');
expect('save with an old session is refused in manual mode', 409, call($save('', ['force' => true]), $auth), function (array $b): bool {
    return ($b['reason'] ?? '') === 'manual';
});
check('nothing written after switching to manual', file_get_contents($app . '/custom_data.yaml') === $dataBefore);
rename($app . '/custom_editor.php.off', $app . '/custom_editor.php');
expect('access file back: web mode', 200, call(['action' => 'status']), function (array $b): bool {
    return $b['mode'] === 'web';
});

/* ------------------------------------------------------- Kaputte Zugangsdatei */

$mark = log_mark();
file_put_contents($app . '/custom_editor.php', "<?php\nreturn ['password_hash' => ;\n");
expect('syntax error in the access file is reported, not a crash', 200, call(['action' => 'status']), function (array $b): bool {
    return $b['configured'] === false && $b['configInvalid'] === true && $b['mode'] === 'web';
});
expect('hash with a broken access file is refused', 409, call(['action' => 'hash', 'password' => $password], ['cookie' => false]));
file_put_contents($app . '/custom_editor.php', "Text davor\n" . (string) ($setup['file'] ?? ''));
expect('output before <?php does not break the answer', 200, call(['action' => 'status']), function (array $b): bool {
    global $lastRaw;
    return $b['configured'] === true && strpos($lastRaw, 'Text davor') === false;
});
file_put_contents($app . '/custom_editor.php', "<?php return ['password_hash' => 'klartext'];\n");
expect('a plain password instead of a hash is invalid', 200, call(['action' => 'status']), function (array $b): bool {
    return $b['configInvalid'] === true;
});

/* ---------------------------------------------------------------- Ergebnis */

if ($failures > 0) {
    echo "\n✗ $failures check(s) failed. Server log:\n";
    echo (string) @file_get_contents($work . '/server.log');
    exit(1);
}
echo "\n✓ editor-api.php behaves as expected.\n";
