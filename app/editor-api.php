<?php
/*
 * SPDX-FileCopyrightText: 2026 Michael Resch
 * SPDX-License-Identifier: EUPL-1.2
 */

/*
 * Speicher-Endpunkt des Konfigurations-Editors (optional, ADR 0007).
 *
 * Die App selbst bleibt statisch. Diese eine Datei erlaubt dem Editor, die
 * Konfiguration direkt auf dem Server zu speichern – sofern der Webserver PHP
 * ausführt und die Betreiberin die Zugangsdatei custom_editor.php angelegt hat.
 * Ohne PHP oder ohne Zugangsdatei bleibt der Editor beim Download.
 *
 * Geschrieben werden ausschließlich:
 *   - custom_data.yaml                    (atomar: temporäre Datei, dann rename)
 *   - custom_images/<name>.<png|jpg|jpeg|webp|svg>   (geprüfte Namen, geprüfte Inhalte,
 *                                          SVG neu aufgebaut aus einer Positivliste)
 *   - custom_images/.htaccess             (nosniff und Sandbox für direkte Aufrufe)
 *   - custom_backups/                     (Sicherungen, Anmeldestatus, Sperrdatei)
 *
 * Gelesen wird nach der Anmeldung außerdem die Liste der Logos in custom_images/
 * (nur Namen, die auch hochgeladen werden dürften; ADR 0010).
 *
 * Schutz: ein Passwort je Installation (nur als Hash in custom_editor.php),
 * Session-Cookie (HttpOnly, SameSite=Strict, Secure), Pflicht-Header
 * gegen CSRF plus Token je Session, Sperre nach Fehlversuchen, HTTPS-Pflicht
 * (außer im eingebauten PHP-Testserver), Versionsprüfung gegen gleichzeitiges
 * Speichern, kleines Größenlimit vor der Anmeldung.
 *
 * Anfragen: nur POST mit Content-Type application/json und dem Header
 * "X-Ladegams-Editor: 1". Läuft ab PHP 8.1; für SVG-Logos braucht es die
 * Erweiterung dom (auf Webhosting praktisch immer aktiv).
 */

declare(strict_types=1);

ini_set('display_errors', '0');

const DATA_FILE = __DIR__ . '/custom_data.yaml';
// Mitgeliefertes Beispiel, solange es noch keine eigene Konfiguration gibt (ADR 0008).
const EXAMPLE_FILE = __DIR__ . '/custom_data.example.yaml';
const IMAGE_DIR = __DIR__ . '/custom_images';
const BACKUP_DIR = __DIR__ . '/custom_backups';
const CONFIG_FILE = __DIR__ . '/custom_editor.php';
const STATE_FILE = BACKUP_DIR . '/login-state.json';
const HASH_STATE_FILE = BACKUP_DIR . '/hash-state.json';
const LOCK_FILE = BACKUP_DIR . '/save.lock';

const MAX_BODY_ANON = 64 * 1024;     // Anfrage ohne Anmeldung
const MAX_BODY = 4 * 1024 * 1024;    // Anfrage nach der Anmeldung (ein Logo als Base64)
const MAX_YAML = 512 * 1024;
const MAX_LOGO = 2 * 1024 * 1024;    // je Logo, nach dem Dekodieren
const MAX_IMAGE_FILES = 300;         // custom_images/ insgesamt
const MAX_IMAGE_BYTES = 50 * 1024 * 1024;
const KEEP_BACKUPS = 20;
const MIN_PASSWORD_CHARS = 16;
const MAX_PASSWORD_BYTES = 72;       // bcrypt wertet nur 72 Bytes aus
const MAX_FAILS = 10;                // Fehlversuche je Zeitfenster, für alle zusammen
const FAIL_WINDOW = 900;             // Sekunden
const SESSION_IDLE = 7200;           // Sekunden ohne Aktivität bis zur Abmeldung
const MAX_HASHES = 30;               // Zugangsdateien je Zeitfenster (bcrypt kostet Rechenzeit)

// Ein Logo-Name hat genau einen Punkt: "logo.php.png" würde auf falsch
// konfigurierten Apache-Servern sonst als PHP ausgeführt. \z statt $, weil $
// auch vor einem abschließenden Zeilenumbruch passt.
const LOGO_NAME = '/^[A-Za-z0-9][A-Za-z0-9_-]{0,80}\.(png|jpg|jpeg|webp|svg)\z/';
const BACKUP_NAME = '/^custom_data-\d{8}-\d{6}(-\d+)?\.yaml\z/';

define('SESSION_KEY', 'ladegams_' . sha1(__DIR__));

/* ------------------------------------------------------------------ Antworten */

function respond(int $status, array $body): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: no-referrer');
    echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

function fail(int $status, string $message, array $extra = []): void
{
    respond($status, ['ok' => false, 'error' => $message] + $extra);
}

set_exception_handler(function (Throwable $err): void {
    error_log('[ladegams editor-api] ' . $err->getMessage());
    fail(500, 'Interner Fehler auf dem Server. Details stehen im Fehlerprotokoll des Webservers.');
});

/* ------------------------------------------------------------------ Umgebung */

function is_https(): bool
{
    $https = strtolower((string) ($_SERVER['HTTPS'] ?? ''));
    if ($https !== '' && $https !== 'off') {
        return true;
    }
    if ((string) ($_SERVER['SERVER_PORT'] ?? '') === '443') {
        return true;
    }
    // Mehrere Proxys hintereinander: Der erste Eintrag ist die Verbindung des Browsers.
    $forwarded = explode(',', (string) ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? ''))[0];
    return strtolower(trim($forwarded)) === 'https';
}

// Nur der eingebaute Testserver (php -S) ist von der HTTPS-Pflicht ausgenommen.
// Eine Prüfung auf 127.0.0.1 träfe hinter einem Reverse Proxy jede Anfrage.
function is_dev_server(): bool
{
    return PHP_SAPI === 'cli-server';
}

function require_https(): void
{
    if (!is_https() && !is_dev_server()) {
        fail(403, 'Speichern und Anmelden gehen nur über HTTPS.');
    }
}

// Fremde Seiten können den Pflicht-Header nicht setzen, ohne dass der Browser
// vorher nachfragt (CORS-Preflight) – und diese Nachfrage beantworten wir nicht.
function require_same_origin(): void
{
    if (($_SERVER['HTTP_X_LADEGAMS_EDITOR'] ?? '') !== '1') {
        fail(400, 'Anfrage ohne Editor-Kennung.');
    }

    $origin = (string) ($_SERVER['HTTP_ORIGIN'] ?? '');
    if ($origin === '') {
        return;
    }
    $parts = parse_url($origin);
    // Unter HTTPS keine Anfragen von der http-Fassung derselben Seite: Die wäre
    // für jeden im Netz manipulierbar.
    if (is_https() && strtolower((string) (is_array($parts) ? ($parts['scheme'] ?? '') : '')) !== 'https') {
        fail(403, 'Anfrage von einer unverschlüsselten Seite.');
    }
    $host = strtolower((string) (is_array($parts) ? ($parts['host'] ?? '') : ''));
    if (is_array($parts) && isset($parts['port'])) {
        $host .= ':' . $parts['port'];
    }
    $own = strtolower((string) ($_SERVER['HTTP_HOST'] ?? ''));
    $ownBare = preg_replace('/:(80|443)\z/', '', $own);
    $hostBare = preg_replace('/:(80|443)\z/', '', $host);
    if ($host === '' || ($host !== $own && $hostBare !== $ownBare)) {
        fail(403, 'Anfrage von einer fremden Seite. Läuft der Server hinter einem Reverse Proxy, '
            . 'muss dieser den Host-Header unverändert weitergeben.', ['reason' => 'origin']);
    }
}

function require_json(): void
{
    $type = (string) ($_SERVER['CONTENT_TYPE'] ?? $_SERVER['HTTP_CONTENT_TYPE'] ?? '');
    if (!preg_match('#^application/json\s*(;|\z)#i', $type)) {
        fail(415, 'Die Anfrage muss JSON sein.');
    }
}

/* ---------------------------------------------------------------- Zugangsdatei */

// Liefert ['state' => 'missing'|'invalid'|'ok', 'hash' => string]. Eine kaputte
// Datei (Syntaxfehler, Ausgabe vor <?php) gilt als "invalid", nicht als Absturz.
function load_config(): array
{
    if (!is_file(CONFIG_FILE)) {
        return ['state' => 'missing', 'hash' => ''];
    }
    // Eine per FTP ersetzte Zugangsdatei soll sofort gelten, nicht erst, wenn
    // OPcache die alte Fassung von selbst verwirft.
    if (function_exists('opcache_invalidate')) {
        @opcache_invalidate(CONFIG_FILE, true);
    }
    ob_start();
    try {
        $config = include CONFIG_FILE;
    } catch (Throwable $err) {
        $config = null;
    } finally {
        ob_end_clean();
    }
    $hash = is_array($config) ? ($config['password_hash'] ?? null) : null;
    if (!is_string($hash) || $hash === '' || empty(password_get_info($hash)['algo'])) {
        return ['state' => 'invalid', 'hash' => ''];
    }
    return ['state' => 'ok', 'hash' => $hash];
}

function config_file_content(string $hash): string
{
    return "<?php\n"
        . "// LADEGAMS – Zugang zum Konfigurations-Editor.\n"
        . "// Neben index.html ablegen. Enthält nur einen Hash, nicht das Passwort.\n"
        . "// Beim Update nicht löschen. Passwort ändern: diese Datei löschen, den Editor\n"
        . "// neu laden und eine neue Zugangsdatei erzeugen.\n"
        . "return ['password_hash' => '" . $hash . "'];\n";
}

/* -------------------------------------------------------------------- Session */

// Eigener Cookie-Name je Installation: Zwei Installationen auf einer Domain
// (z. B. /firma-a/ und /firma-b/) teilen sich sonst die Session.
function session_cookie_name(): string
{
    return 'ladegams_' . substr(hash('sha256', __DIR__), 0, 12);
}

function has_session_cookie(): bool
{
    return isset($_COOKIE[session_cookie_name()]);
}

// Eine Session gibt es nur nach einer Anmeldung: Anonyme Anfragen legen keine
// Session-Dateien an.
function start_session(): void
{
    if (session_status() === PHP_SESSION_ACTIVE) {
        return;
    }
    $path = str_replace('\\', '/', dirname((string) ($_SERVER['SCRIPT_NAME'] ?? '/')));
    $path = rtrim($path, '/') . '/';

    ini_set('session.use_strict_mode', '1');
    ini_set('session.use_only_cookies', '1');
    ini_set('session.use_trans_sid', '0');
    // Sonst räumt PHP die Session nach 24 Minuten (Standard) schon weg.
    ini_set('session.gc_maxlifetime', (string) SESSION_IDLE);
    session_name(session_cookie_name());
    session_set_cookie_params([
        'lifetime' => 0,
        'path' => $path,
        // Immer Secure – außer im Testserver (php -S), der kein HTTPS kann. Nicht
        // an is_https() koppeln: X-Forwarded-Proto kann jeder Client setzen.
        'secure' => !is_dev_server(),
        'httponly' => true,
        'samesite' => 'Strict',
    ]);
    session_start();
}

// Session samt Datei und Cookie verwerfen. Danach ist ein Neustart mit neuer
// Kennung möglich (Anmeldung in derselben Anfrage).
function discard_session(): void
{
    if (session_status() !== PHP_SESSION_ACTIVE) {
        return;
    }
    $_SESSION = [];
    session_destroy();
    $name = session_cookie_name();
    unset($_COOKIE[$name]);
    $params = session_get_cookie_params();
    setcookie($name, '', [
        'expires' => 1,
        'path' => $params['path'],
        'secure' => $params['secure'],
        'httponly' => true,
        'samesite' => 'Strict',
    ]);
}

// Die Session gilt nur für diese Installation und nur für den aktuellen Hash:
// Eine neue Zugangsdatei meldet alle ab.
function hash_tag(string $hash): string
{
    return hash('sha256', $hash);
}

function current_auth(array $config): ?array
{
    $auth = $_SESSION[SESSION_KEY] ?? null;
    if (!is_array($auth) || $config['state'] !== 'ok') {
        return null;
    }
    if (!hash_equals((string) ($auth['tag'] ?? ''), hash_tag($config['hash']))) {
        return null;
    }
    if (time() - (int) ($auth['seen'] ?? 0) > SESSION_IDLE) {
        unset($_SESSION[SESSION_KEY]);
        return null;
    }
    return $auth;
}

function require_auth(array $config): void
{
    $auth = current_auth($config);
    if ($auth === null) {
        fail(401, 'Nicht angemeldet oder Sitzung abgelaufen.');
    }
    $token = (string) ($_SERVER['HTTP_X_LADEGAMS_TOKEN'] ?? '');
    if ($token === '' || !hash_equals((string) $auth['token'], $token)) {
        fail(403, 'Die Anmeldung wurde in einem anderen Fenster erneuert.', ['reason' => 'token']);
    }
    // Erst eine Anfrage mit gültigem Token verlängert die Sitzung.
    $_SESSION[SESSION_KEY]['seen'] = time();
}

/* ---------------------------------------------------------------- Dateisystem */

// Liefert false, wenn der Ordner nicht gegen Abruf über das Web geschützt werden kann.
function ensure_backup_dir(): bool
{
    if (!is_dir(BACKUP_DIR) && !@mkdir(BACKUP_DIR, 0755) && !is_dir(BACKUP_DIR)) {
        fail(500, 'Der Ordner custom_backups/ lässt sich nicht anlegen. Schreibrechte prüfen.');
    }
    // Sicherungen und Anmeldestatus braucht niemand über das Web.
    $htaccess = BACKUP_DIR . '/.htaccess';
    $protected = is_file($htaccess);
    if (!$protected) {
        $protected = try_atomic_write(
            $htaccess,
            "# Von LADEGAMS angelegt: Sicherungen des Editors, nicht öffentlich.\n"
            . "<IfModule mod_authz_core.c>\n  Require all denied\n</IfModule>\n"
            . "<IfModule !mod_authz_core.c>\n  Deny from all\n</IfModule>\n"
        );
    }
    $index = BACKUP_DIR . '/index.html';
    if (!is_file($index)) {
        @file_put_contents($index, '');
    }
    return $protected;
}

// Zweite Schutzschicht für Logos (Apache): Wer eine Logo-Datei direkt aufruft,
// bekommt sie ohne Inhaltsraten und ohne Skriptausführung. Nur mod_headers –
// das ist überall erlaubt, wo auch WordPress-Rewrites laufen; ohne das Modul
// wird der Block ignoriert.
function ensure_image_htaccess(): bool
{
    $htaccess = IMAGE_DIR . '/.htaccess';
    if (is_file($htaccess)) {
        return true;
    }
    return try_atomic_write(
        $htaccess,
        "# Von LADEGAMS angelegt: Logos nur als Bilder ausliefern.\n"
        . "<IfModule mod_headers.c>\n"
        . "  Header set X-Content-Type-Options \"nosniff\"\n"
        . "  Header set Content-Security-Policy \"default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox\"\n"
        . "</IfModule>\n"
    );
}

// Zähler je Zeitfenster in einer Datei, ohne Warten: Ist die Datei gerade
// gesperrt, kommt 429 statt einer Warteschlange. Liefert [Handle, Zustand];
// ein unlesbarer (nicht leerer) Zustand gilt als ausgeschöpft.
function open_counter(string $file, int $max): array
{
    ensure_backup_dir();
    $handle = @fopen($file, 'c+');
    if ($handle === false) {
        fail(500, 'Der Anmeldestatus lässt sich nicht speichern. Schreibrechte prüfen.');
    }
    if (!flock($handle, LOCK_EX | LOCK_NB)) {
        fclose($handle);
        fail(429, 'Gerade läuft schon eine Anfrage. Bitte kurz warten und erneut versuchen.');
    }
    $text = (string) stream_get_contents($handle);
    $state = json_decode($text, true);
    $now = time();
    if (trim($text) !== '' && (!is_array($state) || !isset($state['fails'], $state['since']))) {
        $state = ['fails' => $max, 'since' => $now];
    } elseif (!is_array($state) || (int) $state['since'] < $now - FAIL_WINDOW) {
        $state = ['fails' => 0, 'since' => $now];
    }
    return [$handle, ['fails' => (int) $state['fails'], 'since' => (int) $state['since']]];
}

// Schreibt den Zähler; schlägt das fehl, wird nicht weitergemacht.
function write_counter($handle, array $state): void
{
    $json = (string) json_encode($state);
    $ok = ftruncate($handle, 0) && rewind($handle) && fwrite($handle, $json) === strlen($json) && fflush($handle);
    flock($handle, LOCK_UN);
    fclose($handle);
    if (!$ok) {
        fail(500, 'Der Anmeldestatus lässt sich nicht speichern. Schreibrechte prüfen.');
    }
}

function counter_wait(array $state): string
{
    $minutes = (int) ceil(($state['since'] + FAIL_WINDOW - time()) / 60);
    return 'Bitte in ' . max(1, $minutes) . ' Minuten erneut versuchen.';
}

// Erst eine Hilfsdatei, dann umbenennen: Bei voller Platte oder Abbruch bleibt nie
// eine halbe Datei unter dem endgültigen Namen liegen.
function try_atomic_write(string $target, string $bytes): bool
{
    $tmp = dirname($target) . '/.tmp-' . bin2hex(random_bytes(8));
    if (@file_put_contents($tmp, $bytes, LOCK_EX) !== strlen($bytes)) {
        @unlink($tmp);
        return false;
    }
    @chmod($tmp, 0644);
    if (!@rename($tmp, $target)) {
        @unlink($tmp);
        return false;
    }
    return true;
}

function atomic_write(string $target, string $bytes): void
{
    if (!try_atomic_write($target, $bytes)) {
        fail(500, 'Schreiben fehlgeschlagen: ' . basename($target) . '. Schreibrechte und Speicherplatz prüfen.');
    }
}

// Ein symbolischer Link würde beim Umbenennen durch eine Datei ersetzt, und das
// Ziel des Links veraltete unbemerkt.
function data_writable(): bool
{
    // Thread-sichere PHP-Builds merken sich aufgelöste Pfade über Anfragen hinweg:
    // Nach dem Ersetzen eines Links gälte die neue Datei sonst als nicht beschreibbar.
    clearstatcache(true, DATA_FILE);
    return is_writable(__DIR__) && !is_link(DATA_FILE)
        && (!is_file(DATA_FILE) || is_writable(DATA_FILE));
}

function data_version(): string
{
    clearstatcache(true, DATA_FILE);
    return is_file(DATA_FILE) ? (string) hash_file('sha256', DATA_FILE) : '';
}

// Neueste zuerst; "…-2.yaml" ist neuer als "….yaml" aus derselben Sekunde.
function backup_names(): array
{
    $names = [];
    foreach (glob(BACKUP_DIR . '/custom_data-*.yaml') ?: [] as $file) {
        $name = basename($file);
        if (preg_match(BACKUP_NAME, $name)) {
            $names[] = $name;
        }
    }
    usort($names, function (string $a, string $b): int {
        return strnatcmp(substr($b, 0, -5), substr($a, 0, -5));
    });
    return $names;
}

// Sichert die aktuelle Datei, außer die neueste Sicherung hat schon denselben
// Inhalt – sonst verdrängt wiederholtes Speichern die alten Fassungen.
function create_backup(): string
{
    if (!is_file(DATA_FILE)) {
        return '';
    }
    $names = backup_names();
    $current = (string) hash_file('sha256', DATA_FILE);
    if ($names && hash_file('sha256', BACKUP_DIR . '/' . $names[0]) === $current) {
        return $names[0];
    }

    // Zeit in UTC; der Editor zeigt sie in der Ortszeit des Browsers an.
    $base = 'custom_data-' . gmdate('Ymd-His');
    $name = $base . '.yaml';
    for ($i = 2; file_exists(BACKUP_DIR . '/' . $name); $i++) {
        $name = $base . '-' . $i . '.yaml';
    }
    $bytes = @file_get_contents(DATA_FILE);
    if ($bytes === false || !try_atomic_write(BACKUP_DIR . '/' . $name, $bytes)) {
        fail(500, 'Sicherung der bisherigen Konfiguration fehlgeschlagen. Es wurde nichts gespeichert.');
    }
    foreach (array_slice(backup_names(), KEEP_BACKUPS) as $old) {
        @unlink(BACKUP_DIR . '/' . $old);
    }
    return $name;
}

/* ------------------------------------------------------------------- Prüfungen */

function is_utf8(string $text): bool
{
    return preg_match('//u', $text) === 1;
}

// Steuerzeichen außer Tab und Zeilenumbruch: in Text nie gewollt, in XML ein
// beliebter Weg, Prüfungen zu umgehen.
function has_control_chars(string $text): bool
{
    return preg_match('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/', $text) === 1;
}

function check_yaml(string $yaml): ?string
{
    if ($yaml === '' || strlen($yaml) > MAX_YAML) {
        return 'Die Konfiguration ist leer oder zu groß.';
    }
    if (!is_utf8($yaml) || has_control_chars($yaml)) {
        return 'Die Konfiguration enthält ungültige Zeichen.';
    }
    if (!preg_match('/^meta:/m', $yaml) || !preg_match('/^operators:/m', $yaml)) {
        return 'Die Konfiguration enthält keine Abschnitte "meta" und "operators".';
    }
    return null;
}

/* ------------------------------------------------------------------------ SVG */

/*
 * SVG wird nicht gefiltert, sondern neu aufgebaut: Der Parser liest die Datei,
 * übernommen werden nur Elemente und Attribute aus den Listen unten, ohne
 * Kommentare, Processing Instructions und DOCTYPE. Was nicht auf der Liste
 * steht (script, foreignObject, Animation, Event-Attribute, fremde
 * Namespaces …), fehlt in der gespeicherten Datei einfach. Verweise nach
 * außen (url(…), href) machen ein Logo unbrauchbar und werden abgelehnt.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const SVG_MAX_ELEMENTS = 20000;
const SVG_MAX_DEPTH = 64;

const SVG_ELEMENTS = [
    'svg', 'g', 'defs', 'title', 'desc', 'symbol', 'use',
    'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
    'text', 'tspan', 'image', 'style',
    'linearGradient', 'radialGradient', 'stop', 'clipPath', 'mask', 'pattern', 'marker',
    'filter', 'feGaussianBlur', 'feOffset', 'feFlood', 'feComposite', 'feMerge',
    'feMergeNode', 'feBlend', 'feColorMatrix',
];

// Elemente, deren Textinhalt übernommen wird.
const SVG_TEXT_ELEMENTS = ['title', 'desc', 'text', 'tspan', 'style'];

const SVG_ATTRIBUTES = [
    'id', 'class', 'style', 'transform', 'viewBox', 'preserveAspectRatio', 'version',
    'x', 'y', 'width', 'height', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry',
    'fx', 'fy', 'fr', 'd', 'points', 'pathLength', 'dx', 'dy', 'rotate', 'href',
    'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity',
    'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray',
    'stroke-dashoffset', 'opacity', 'color', 'display', 'visibility', 'overflow',
    'clip-path', 'clip-rule', 'mask', 'filter', 'isolation', 'mix-blend-mode',
    'offset', 'stop-color', 'stop-opacity',
    'gradientUnits', 'gradientTransform', 'spreadMethod',
    'patternUnits', 'patternContentUnits', 'patternTransform',
    'clipPathUnits', 'maskUnits', 'maskContentUnits', 'filterUnits', 'primitiveUnits',
    'markerWidth', 'markerHeight', 'markerUnits', 'refX', 'refY', 'orient',
    'marker-start', 'marker-mid', 'marker-end',
    'font-family', 'font-size', 'font-weight', 'font-style', 'font-variant',
    'text-anchor', 'dominant-baseline', 'alignment-baseline', 'baseline-shift',
    'letter-spacing', 'word-spacing', 'text-decoration', 'writing-mode',
    'lengthAdjust', 'textLength',
    'in', 'in2', 'result', 'stdDeviation', 'mode', 'operator', 'k1', 'k2', 'k3', 'k4',
    'values', 'type', 'flood-color', 'flood-opacity', 'color-interpolation-filters',
    'shape-rendering', 'image-rendering', 'vector-effect',
];

// CSS (Attribute und <style>): keine Verweise nach außen, keine Escapes, mit
// denen sich solche Verweise verstecken ließen.
function css_ok(string $css): bool
{
    return preg_match(
        '/@import|@font-face|@namespace|\\\\|expression\s*\(|behavior\s*:|-moz-binding'
        . '|image-set|(?<![\w-])image\s*\(|url\s*\(\s*(?![\'"]?\s*#)/i',
        $css
    ) === 0; // nicht "!== 1": Ein PCRE-Fehler (false) zählt als abgelehnt.
}

function href_ok(string $element, string $href): bool
{
    $href = trim($href);
    if ($href !== '' && $href[0] === '#') {
        return preg_match('/^#[A-Za-z_][\w.:-]*\z/', $href) === 1;
    }
    // Eingebettete Pixelbilder sind erlaubt; sie können in einem SVG nichts ausführen.
    return $element === 'image'
        && preg_match('#^data:image/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=\s]+\z#', $href) === 1;
}

class SvgRejected extends RuntimeException
{
}

// Vorbereitung des Rohtexts: nur UTF-8, keine Steuerzeichen, höchstens ein
// DOCTYPE ohne externe Teile. Interne Entities (Illustrator schreibt z. B.
// <!ENTITY ns_svg "http://www.w3.org/2000/svg">) sind erlaubt, solange ihr Wert
// einfacher Text ist – keine externen, keine Parameter-, keine verschachtelten.
function svg_prepare(string $svg): string
{
    if (strncmp($svg, "\xEF\xBB\xBF", 3) === 0) {
        $svg = substr($svg, 3);
    }
    if (!is_utf8($svg) || has_control_chars($svg)) {
        throw new SvgRejected('kein gültiger UTF-8-Text');
    }
    if (preg_match('/^\s*<\?xml[^>]*\bencoding\s*=\s*["\']([^"\']*)["\']/i', $svg, $m)
        && strtolower($m[1]) !== 'utf-8') {
        throw new SvgRejected('Zeichenkodierung ' . $m[1] . ' statt UTF-8');
    }

    $doctypes = preg_match_all('/<!DOCTYPE/i', $svg);
    if ($doctypes > 1) {
        throw new SvgRejected('mehrere DOCTYPE');
    }
    $subset = '';
    if ($doctypes === 1) {
        $pattern = '/<!DOCTYPE\s+svg(?:\s+PUBLIC\s+(?:"[^"]*"|\'[^\']*\')\s+(?:"[^"]*"|\'[^\']*\'))?'
            . '\s*(?:\[(.*?)\])?\s*>/is';
        if (!preg_match($pattern, $svg, $m, PREG_OFFSET_CAPTURE)) {
            throw new SvgRejected('ungewöhnlicher DOCTYPE');
        }
        $subset = preg_replace('/<!--.*?-->/s', '', (string) ($m[1][0] ?? ''));
        $entity = '<!ENTITY\s+[A-Za-z_][\w.-]*\s+(?:"[^"<&%]*"|\'[^\'<&%]*\')\s*>';
        if (!preg_match('/^(?:\s*' . $entity . ')*\s*\z/', $subset)
            || preg_match_all('/<!ENTITY/', $subset) > 50) {
            throw new SvgRejected('DOCTYPE mit externen oder verschachtelten Entities');
        }
        // DOCTYPE ohne externe Kennung neu schreiben: Nachladen ist damit ausgeschlossen.
        $replacement = trim($subset) === '' ? '' : '<!DOCTYPE svg [' . $subset . ']>';
        $svg = substr_replace($svg, $replacement, $m[0][1], strlen($m[0][0]));
    }
    if (preg_match_all('/<!ENTITY/i', $svg) !== preg_match_all('/<!ENTITY/', $subset)) {
        throw new SvgRejected('Entities außerhalb des DOCTYPE');
    }
    return $svg;
}

function svg_copy(DOMElement $node, DOMDocument $out, ?string $ns, array &$removed, int &$count, int $depth): ?DOMElement
{
    $name = (string) $node->localName;
    if ($node->namespaceURI !== $ns || !in_array($name, SVG_ELEMENTS, true)) {
        $removed[$node->nodeName] = true;
        return null;
    }
    if (++$count > SVG_MAX_ELEMENTS || $depth > SVG_MAX_DEPTH) {
        throw new SvgRejected('zu viele oder zu tief verschachtelte Elemente');
    }

    $element = $out->createElementNS(SVG_NS, $name);

    foreach ($node->attributes as $attribute) {
        $attrName = (string) $attribute->localName;
        $value = (string) $attribute->value;
        $attrNs = $attribute->namespaceURI;

        if ($attrNs === XLINK_NS && $attrName === 'href') {
            if (!href_ok($name, $value)) {
                throw new SvgRejected('verweist auf externe Inhalte (' . $name . ' href)');
            }
            $element->setAttributeNS(XLINK_NS, 'xlink:href', $value);
            continue;
        }
        if ($attrNs === XML_NS && $attrName === 'space') {
            $element->setAttributeNS(XML_NS, 'xml:space', $value === 'preserve' ? 'preserve' : 'default');
            continue;
        }
        if ($attrNs !== null || !in_array($attrName, SVG_ATTRIBUTES, true)) {
            $removed['@' . $attribute->nodeName] = true;
            continue;
        }
        if ($attrName === 'href') {
            if (!href_ok($name, $value)) {
                throw new SvgRejected('verweist auf externe Inhalte (' . $name . ' href)');
            }
        } elseif (!css_ok($value)) {
            throw new SvgRejected('verweist auf externe Inhalte (' . $attrName . ')');
        }
        $element->setAttribute($attrName, $value);
    }

    // Ein Stylesheet als Ganzes prüfen: Kommentare, CDATA und entfernte Elemente
    // teilen den Text, und erst zusammengesetzt entstünde "@import" oder "url(".
    if ($name === 'style') {
        $css = '';
        foreach ($node->childNodes as $child) {
            if ($child instanceof DOMText) {
                $css .= $child->data;
            }
        }
        if (!css_ok($css)) {
            throw new SvgRejected('Stylesheet mit Verweisen nach außen');
        }
    }

    foreach ($node->childNodes as $child) {
        if ($child instanceof DOMElement) {
            $copy = svg_copy($child, $out, $ns, $removed, $count, $depth + 1);
            if ($copy !== null) {
                $element->appendChild($copy);
            }
        } elseif ($child instanceof DOMText && in_array($name, SVG_TEXT_ELEMENTS, true)) {
            // DOMText umfasst auch CDATA-Abschnitte.
            $element->appendChild($out->createTextNode($child->data));
        }
    }

    return $element;
}

// Liefert [bereinigtes SVG, entfernte Bestandteile].
function sanitize_svg(string $svg): array
{
    if (!class_exists('DOMDocument')) {
        throw new SvgRejected('SVG-Logos brauchen die PHP-Erweiterung dom. Bitte als PNG hochladen');
    }
    $svg = svg_prepare($svg);

    $previous = libxml_use_internal_errors(true);
    libxml_set_external_entity_loader(function () {
        return null;
    });
    try {
        $source = new DOMDocument();
        // NOENT setzt die geprüften internen Entities ein; NONET verbietet jedes
        // Nachladen. Ohne DTDLOAD wird keine externe DTD gelesen.
        $loaded = $source->loadXML($svg, LIBXML_NONET | LIBXML_NOENT);
        libxml_clear_errors();
    } finally {
        libxml_use_internal_errors($previous);
        libxml_set_external_entity_loader(null);
    }
    if (!$loaded || !$source->documentElement) {
        throw new SvgRejected('kein gültiges XML');
    }

    $root = $source->documentElement;
    $ns = $root->namespaceURI;
    if ($root->localName !== 'svg' || ($ns !== SVG_NS && $ns !== null)) {
        throw new SvgRejected('kein SVG');
    }

    $out = new DOMDocument('1.0', 'UTF-8');
    $removed = [];
    $count = 0;
    $copy = svg_copy($root, $out, $ns, $removed, $count, 0);
    if ($copy === null) {
        throw new SvgRejected('kein SVG');
    }
    $out->appendChild($copy);
    $xml = (string) $out->saveXML($out->documentElement);
    if (strlen($xml) > MAX_LOGO) {
        throw new SvgRejected('nach der Bereinigung zu groß');
    }

    $removedNames = array_keys($removed);
    sort($removedNames, SORT_STRING);
    return ["<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n" . $xml . "\n", $removedNames];
}

// Liefert [Fehler oder null, zu schreibende Bytes, entfernte Bestandteile].
function prepare_logo(string $ext, string $bytes): array
{
    if ($bytes === '') {
        return ['leere Datei', '', []];
    }
    if (strlen($bytes) > MAX_LOGO) {
        return ['größer als ' . (MAX_LOGO / 1024 / 1024) . ' MB', '', []];
    }
    if ($ext === 'svg') {
        try {
            [$clean, $removed] = sanitize_svg($bytes);
            return [null, $clean, $removed];
        } catch (SvgRejected $err) {
            return [$err->getMessage(), '', []];
        }
    }

    switch ($ext) {
        case 'png':
            $ok = strncmp($bytes, "\x89PNG\r\n\x1a\n", 8) === 0;
            break;
        case 'jpg':
        case 'jpeg':
            $ok = strncmp($bytes, "\xFF\xD8\xFF", 3) === 0;
            break;
        case 'webp':
            $ok = substr($bytes, 0, 4) === 'RIFF' && substr($bytes, 8, 4) === 'WEBP';
            break;
        default:
            $ok = false;
    }
    if (!$ok) {
        return ['Inhalt passt nicht zur Endung .' . $ext, '', []];
    }
    if (stripos($bytes, '<?php') !== false) {
        return ['enthält PHP-Code', '', []];
    }
    return [null, $bytes, []];
}

function image_usage(): array
{
    $files = 0;
    $bytes = 0;
    foreach (glob(IMAGE_DIR . '/*') ?: [] as $file) {
        if (is_file($file)) {
            $files++;
            $bytes += (int) filesize($file);
        }
    }
    return [$files, $bytes];
}

/* -------------------------------------------------------------------- Aktionen */

function ini_bytes(string $value): int
{
    $value = trim($value);
    $number = (int) $value;
    switch (strtolower(substr($value, -1))) {
        case 'g':
            return $number * 1024 * 1024 * 1024;
        case 'm':
            return $number * 1024 * 1024;
        case 'k':
            return $number * 1024;
    }
    return $number;
}

// Größtes Logo, das wirklich ankommt: Base64 macht es um ein Drittel größer,
// und post_max_size des Servers kann unter unserem Limit liegen.
function logo_limit(): int
{
    $post = ini_bytes((string) ini_get('post_max_size'));
    $body = $post > 0 ? min($post, MAX_BODY) : MAX_BODY;
    return max(0, min(MAX_LOGO, intdiv(($body - 1024) * 3, 4)));
}

function action_status(array $config): void
{
    $auth = current_auth($config);
    $body = [
        'ok' => true,
        // Betriebsart der Installation (ADR 0009): Ohne Zugangsdatei wird die
        // YAML manuell gepflegt, mit ihr über den Editor auf dem Server.
        'mode' => $config['state'] === 'missing' ? 'manual' : 'web',
        'configured' => $config['state'] === 'ok',
        'configInvalid' => $config['state'] === 'invalid',
        'https' => is_https() || is_dev_server(),
        'authenticated' => $auth !== null,
        'limits' => [
            'logoBytes' => logo_limit(),
            'passwordMinChars' => MIN_PASSWORD_CHARS,
            'passwordMaxBytes' => MAX_PASSWORD_BYTES,
            'svg' => class_exists('DOMDocument'),
        ],
    ];
    if ($auth !== null) {
        $body['token'] = $auth['token'];
        $body['writable'] = data_writable()
            && (!is_dir(IMAGE_DIR) || is_writable(IMAGE_DIR));
    }
    respond(200, $body);
}

function read_password(array $req): string
{
    $password = $req['password'] ?? '';
    if (!is_string($password) || $password === '' || strpos($password, "\0") !== false) {
        fail(400, 'Kein gültiges Passwort angegeben.');
    }
    if (strlen($password) > MAX_PASSWORD_BYTES) {
        fail(400, 'Das Passwort ist zu lang (höchstens ' . MAX_PASSWORD_BYTES . ' Byte, Umlaute und Emojis zählen mehrfach).');
    }
    return $password;
}

// Erzeugt nur den Inhalt der Zugangsdatei. Gespeichert wird nichts: Wer die
// Datei hochlädt, beweist damit Zugriff auf den Server.
function action_hash(array $config, array $req): void
{
    require_https();
    // Auch bei beschädigter Zugangsdatei ist die Installation web-verwaltet (ADR 0009).
    if ($config['state'] !== 'missing') {
        fail(409, 'Der Zugang ist schon eingerichtet. Für einen neuen zuerst custom_editor.php löschen.');
    }
    $password = read_password($req);
    if (preg_match_all('/./su', $password) < MIN_PASSWORD_CHARS) {
        fail(400, 'Das Passwort braucht mindestens ' . MIN_PASSWORD_CHARS . ' Zeichen.');
    }
    // bcrypt kostet Rechenzeit; ohne Anmeldung soll niemand den Server damit
    // beschäftigen können.
    [$handle, $state] = open_counter(HASH_STATE_FILE, MAX_HASHES);
    if ($state['fails'] >= MAX_HASHES) {
        write_counter($handle, $state);
        fail(429, 'Zu viele Zugangsdateien erzeugt. ' . counter_wait($state));
    }
    $state['fails']++;
    write_counter($handle, $state);
    respond(200, ['ok' => true, 'file' => config_file_content(password_hash($password, PASSWORD_DEFAULT))]);
}

function action_login(array $config, array $req): void
{
    require_https();
    if ($config['state'] !== 'ok') {
        fail(409, 'Der Zugang ist noch nicht eingerichtet.');
    }
    $password = read_password($req);

    // Der Fehlversuch wird vor der Prüfung gezählt und geschrieben: Wer viele
    // Anfragen parallel schickt oder die Verbindung abbricht, spart sich nichts.
    // Gesperrt wird nur kurz, ohne Warteschlange; geprüft wird außerhalb.
    [$handle, $state] = open_counter(STATE_FILE, MAX_FAILS);
    if ($state['fails'] >= MAX_FAILS) {
        write_counter($handle, $state);
        fail(429, 'Zu viele Fehlversuche. ' . counter_wait($state));
    }
    $state['fails']++;
    write_counter($handle, $state);

    if (!password_verify($password, $config['hash'])) {
        sleep(1);
        fail(401, 'Das Passwort stimmt nicht.');
    }

    // Richtig: Zähler zurücksetzen. Ist die Datei gerade gesperrt, bleibt der
    // Versuch eben gezählt – das schadet nicht.
    $handle = @fopen(STATE_FILE, 'c+');
    if ($handle !== false) {
        if (flock($handle, LOCK_EX | LOCK_NB)) {
            write_counter($handle, ['fails' => 0, 'since' => time()]);
        } else {
            fclose($handle);
        }
    }

    start_session();
    session_regenerate_id(true);
    $token = bin2hex(random_bytes(32));
    $_SESSION[SESSION_KEY] = ['tag' => hash_tag($config['hash']), 'token' => $token, 'seen' => time()];
    respond(200, ['ok' => true, 'token' => $token]);
}

function action_logout(array $config): void
{
    require_auth($config);
    discard_session();
    respond(200, ['ok' => true]);
}

// Die YAML ist ohnehin öffentlich; die Version dient der Konfliktprüfung.
function action_load(array $config, array $req): void
{
    if (array_key_exists('backup', $req)) {
        require_auth($config);
        $backup = $req['backup'];
        if (!is_string($backup) || !preg_match(BACKUP_NAME, $backup) || !is_file(BACKUP_DIR . '/' . $backup)) {
            fail(404, 'Diese Sicherung gibt es nicht.');
        }
        respond(200, ['ok' => true, 'yaml' => (string) file_get_contents(BACKUP_DIR . '/' . $backup)]);
    }

    if (!is_file(DATA_FILE)) {
        // Version '' = es gibt noch keine Datei; das erste Speichern legt sie an.
        $example = is_file(EXAMPLE_FILE) ? (string) file_get_contents(EXAMPLE_FILE) : '';
        respond(200, ['ok' => true, 'yaml' => $example, 'version' => '', 'example' => $example !== '']);
    }
    $yaml = (string) file_get_contents(DATA_FILE);
    respond(200, ['ok' => true, 'yaml' => $yaml, 'version' => hash('sha256', $yaml)]);
}

function action_backups(array $config): void
{
    require_auth($config);
    respond(200, ['ok' => true, 'backups' => is_dir(BACKUP_DIR) ? backup_names() : []]);
}

// Logos, die schon auf dem Server liegen – zum erneuten Verwenden im Editor (ADR 0010).
// Nur Namen, die LOGO_NAME erfüllt (also nie .htaccess, nie "x.php.png"), nur echte
// Dateien, keine Links, höchstens MAX_IMAGE_FILES. Nur lesen, nichts schreiben.
function action_logos(array $config): void
{
    require_auth($config);
    $names = [];
    foreach (is_dir(IMAGE_DIR) ? (scandir(IMAGE_DIR) ?: []) : [] as $name) {
        $file = IMAGE_DIR . '/' . $name;
        if (preg_match(LOGO_NAME, $name) && is_file($file) && !is_link($file)) {
            $names[] = $name;
        }
        if (count($names) >= MAX_IMAGE_FILES) {
            break;
        }
    }
    natcasesort($names);
    respond(200, ['ok' => true, 'logos' => array_values($names)]);
}

// Ein Logo je Anfrage: So bleibt jede Anfrage unter dem PHP-Limit post_max_size.
// Vorhandene Dateien werden nie überschrieben (außer mit identischem Inhalt) –
// auch nicht die, die die Betreiberin selbst per FTP abgelegt hat.
function action_logo(array $config, array $req): void
{
    require_https();
    require_auth($config);

    $name = $req['name'] ?? null;
    $data = $req['data'] ?? null;
    if (!is_string($name) || !preg_match(LOGO_NAME, $name, $match)) {
        fail(422, 'Ungültiger Logo-Name. Erlaubt: Buchstaben, Ziffern, - und _ sowie '
            . '.png, .jpg, .jpeg, .webp oder .svg.');
    }
    $bytes = is_string($data) ? base64_decode($data, true) : false;
    if ($bytes === false) {
        fail(422, 'Logo „' . $name . '“ ist nicht lesbar übertragen worden.');
    }
    [$problem, $clean, $removed] = prepare_logo($match[1], $bytes);
    if ($problem !== null) {
        fail(422, 'Logo „' . $name . '“ abgelehnt: ' . $problem . '.');
    }

    if (!is_dir(IMAGE_DIR) && !@mkdir(IMAGE_DIR, 0755) && !is_dir(IMAGE_DIR)) {
        fail(500, 'Der Ordner custom_images/ lässt sich nicht anlegen.');
    }
    if (!is_writable(IMAGE_DIR)) {
        fail(500, 'custom_images/ ist nicht beschreibbar. Schreibrechte des Webservers prüfen.');
    }

    ensure_backup_dir();
    $lock = fopen(LOCK_FILE, 'c');
    if ($lock === false || !flock($lock, LOCK_EX)) {
        fail(500, 'Die Sperrdatei lässt sich nicht anlegen. Schreibrechte prüfen.');
    }

    $target = IMAGE_DIR . '/' . $name;
    if (file_exists($target)) {
        if (is_file($target) && hash_file('sha256', $target) === hash('sha256', $clean)) {
            respond(200, ['ok' => true, 'name' => $name, 'removed' => $removed]);
        }
        fail(409, 'Ein Logo mit dem Namen „' . $name . '“ gibt es schon.', ['reason' => 'exists']);
    }

    [$files, $used] = image_usage();
    if ($files >= MAX_IMAGE_FILES || $used + strlen($clean) > MAX_IMAGE_BYTES) {
        fail(413, 'Der Ordner custom_images/ ist voll (höchstens ' . MAX_IMAGE_FILES . ' Dateien bzw. '
            . (MAX_IMAGE_BYTES / 1024 / 1024) . ' MB). Nicht mehr benötigte Logos per FTP löschen.');
    }

    $protected = ensure_image_htaccess();
    atomic_write($target, $clean);
    $body = ['ok' => true, 'name' => $name, 'removed' => $removed];
    if (!$protected) {
        $body['warning'] = 'custom_images/.htaccess ließ sich nicht anlegen; Logos werden ohne '
            . 'zusätzlichen Schutz ausgeliefert. Schreibrechte prüfen.';
    }
    respond(200, $body);
}

function action_save(array $config, array $req): void
{
    require_https();
    require_auth($config);

    $yaml = $req['yaml'] ?? null;
    if (!is_string($yaml)) {
        fail(400, 'Keine Konfiguration übermittelt.');
    }
    $problem = check_yaml($yaml);
    if ($problem !== null) {
        fail(422, $problem);
    }

    $base = $req['base'] ?? null;
    if ($base !== null && !is_string($base)) {
        fail(400, 'Ungültige Version.');
    }
    $force = ($req['force'] ?? false) === true;

    $protected = ensure_backup_dir();
    $lock = fopen(LOCK_FILE, 'c');
    if ($lock === false || !flock($lock, LOCK_EX)) {
        fail(500, 'Die Sperrdatei lässt sich nicht anlegen. Schreibrechte prüfen.');
    }

    $current = data_version();
    if (!$force && $base !== $current) {
        fail(409, 'Die Konfiguration wurde inzwischen auf dem Server geändert.', ['version' => $current]);
    }

    // Nichts geändert: nichts schreiben, keine Sicherung verbrauchen.
    if (hash('sha256', $yaml) === $current) {
        respond(200, ['ok' => true, 'version' => $current, 'backup' => '', 'unchanged' => true]);
    }

    if (is_link(DATA_FILE)) {
        fail(500, 'custom_data.yaml ist ein symbolischer Link und wird nicht ersetzt. Bitte durch '
            . 'eine normale Datei ersetzen.');
    }
    if (!data_writable()) {
        fail(500, 'custom_data.yaml ist nicht beschreibbar. Schreibrechte des Webservers prüfen.');
    }

    $backup = create_backup();
    atomic_write(DATA_FILE, $yaml);
    $version = data_version();

    $body = ['ok' => true, 'version' => $version, 'backup' => $backup];
    if (!$protected) {
        $body['warning'] = 'custom_backups/.htaccess ließ sich nicht anlegen; Sicherungen sind '
            . 'möglicherweise über das Web abrufbar. Schreibrechte prüfen.';
    }
    respond(200, $body);
}

/* ---------------------------------------------------------------------- Ablauf */

if (PHP_VERSION_ID < 80100) {
    fail(500, 'Der Editor braucht PHP 8.1 oder neuer.');
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    header('Allow: POST');
    fail(405, 'Nur POST.');
}

require_same_origin();
require_json();

if (has_session_cookie()) {
    start_session();
}
$config = load_config();
// Ein erfundenes oder abgelaufenes Cookie hinterlässt keine Session-Datei.
if (current_auth($config) === null) {
    discard_session();
}

// Vor der Anmeldung reichen wenige Kilobyte; große Anfragen nur mit Session.
$limit = current_auth($config) !== null ? MAX_BODY : MAX_BODY_ANON;
$length = (int) ($_SERVER['CONTENT_LENGTH'] ?? 0);
if ($length > $limit) {
    fail(413, 'Die Anfrage ist zu groß.');
}
$raw = (string) file_get_contents('php://input', false, null, 0, $limit + 1);
if (strlen($raw) > $limit) {
    fail(413, 'Die Anfrage ist zu groß.');
}
if ($raw === '' && $length > 0) {
    fail(413, 'Die Anfrage ist größer als das PHP-Limit (post_max_size) des Servers.');
}
$request = json_decode($raw, true);
if (!is_array($request) || ($request !== [] && array_is_list($request))) {
    fail(400, 'Die Anfrage ist kein JSON-Objekt.');
}

$action = $request['action'] ?? '';
$action = is_string($action) ? $action : '';

// Manueller Modus (keine Zugangsdatei): nur Status und das Erzeugen einer
// Zugangsdatei. Umschalten geht ausschließlich über den Server (ADR 0009).
$known = ['status', 'hash', 'login', 'logout', 'load', 'backups', 'logos', 'logo', 'save'];
if (!in_array($action, $known, true)) {
    fail(400, 'Unbekannte Aktion.');
}
if ($config['state'] === 'missing' && $action !== 'status' && $action !== 'hash') {
    fail(409, 'Diese Installation wird manuell per YAML-Datei verwaltet. Auf Web-Verwaltung '
        . 'umstellen: Zugangsdatei custom_editor.php per FTP ablegen.', ['reason' => 'manual']);
}

switch ($action) {
    case 'status':
        action_status($config);
        break;
    case 'hash':
        action_hash($config, $request);
        break;
    case 'login':
        action_login($config, $request);
        break;
    case 'logout':
        action_logout($config);
        break;
    case 'load':
        action_load($config, $request);
        break;
    case 'backups':
        action_backups($config);
        break;
    case 'logos':
        action_logos($config);
        break;
    case 'logo':
        action_logo($config, $request);
        break;
    case 'save':
        action_save($config, $request);
        break;
    default:
        fail(400, 'Unbekannte Aktion.');
}

