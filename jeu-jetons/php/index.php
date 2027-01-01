<?php
declare(strict_types=1);
// Jeton Rapide : version PHP 8 + MySQL pour hébergement web.
const VALUE = 50000, TIME = 15000, GRACE = 2000, N = 10, DAY = 86400000;
// Parts de la roue, à chances égales : des bonus de jeu, jamais d'étoiles ni d'argent.
const PRIZES = [['+1', 'partie'], ['+3', 'sec'], ['+2', 'parties'], ['+5', 'sec'], ['+1', 'partie'], ['+3', 'sec'], ['+1', 'partie'], ['+10', 'sec']];
ini_set('display_errors', '0');

class Bad extends Exception {}
function bad(string $m, int $code = 400): never { throw new Bad($m, $code); }
function json(int $code, $v): never { http_response_code($code); header('content-type: application/json; charset=utf-8'); header('cache-control: no-store'); echo json_encode($v, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR); exit; }

$BASE = rtrim(str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'])), '/');
$url = explode('?', $_SERVER['REQUEST_URI'])[0];
if ($BASE !== '' && str_starts_with($url, $BASE)) $url = substr($url, strlen($BASE));
header("content-security-policy: default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
header('x-content-type-options: nosniff'); header('referrer-policy: no-referrer');

if ($_SERVER['REQUEST_METHOD'] === 'GET' && !str_starts_with($url, '/api/')) {
  $page = ['' => 'index', '/' => 'index', '/index.php' => 'index', '/admin' => 'admin'][$url] ?? null;
  if (!$page) { http_response_code(404); exit('Page introuvable.'); }
  if (!is_file(__DIR__ . '/prive/config.php') && is_file(__DIR__ . '/prive/base.php')) $page = 'installer';
  header('content-type: text/html; charset=utf-8'); header('cache-control: no-cache');
  // ?v=date : le navigateur recharge un fichier dès qu'il change.
  exit(preg_replace_callback('~="/([a-z]+\.(?:js|css))?~', fn($m) => '="' . $BASE . '/' . (isset($m[1]) ? "$m[1]?v=" . @filemtime(__DIR__ . "/$m[1]") : ''), file_get_contents(__DIR__ . "/prive/$page.html")));
}

try {
  if (!is_file(__DIR__ . '/prive/config.php') && is_file(__DIR__ . '/prive/base.php') && $_SERVER['REQUEST_METHOD'] . $url === 'POST/api/installer') installer();
  $CF = is_file(__DIR__ . '/prive/config.php') ? require __DIR__ . '/prive/config.php' : null;
  if (!is_array($CF)) bad("Installation : crée le fichier prive/config.php.", 503);
  if (strlen($CF['admin_mot_de_passe'] ?? '') < 12) bad('Installation : le mot de passe admin doit contenir au moins 12 caractères.', 503);
  // Au Sénégal, Orange exige un nom d'expéditeur validé : sans lui, les SMS restent débranchés.
  // reglages.json est écrit par la page admin : clé Orange, numéros d'essai, ouverture au public.
  $RG = reglages();
  define('SMS', !empty($RG['cle']) && !empty($RG['nom']) ? 'orange' : (!empty($CF['sms_compte']) && !empty($CF['sms_utilisateur']) && !empty($CF['sms_mot_de_passe']) && !empty($CF['sms_expediteur']) ? 'ovh' : ''));
  define('CANAL', ($RG['canal'] ?? 'mail') === 'sms' ? 'sms' : 'mail');
  define('OUVERT', (CANAL === 'mail' || SMS !== '') && ($RG['ouvert'] ?? false) === true);
  $TESTERS = $RG['numeros'] ?? array_map(fn($p) => substr(preg_replace('/\D/', '', (string)$p), -9), $CF['numeros_essai'] ?? []);
  try { $db = new PDO("mysql:host={$CF['db_serveur']};dbname={$CF['db_nom']};charset=utf8mb4", $CF['db_utilisateur'], $CF['db_mot_de_passe'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC, PDO::ATTR_EMULATE_PREPARES => false, PDO::MYSQL_ATTR_FOUND_ROWS => true]); }
  catch (PDOException $e) { error_log('Jeton Rapide : base inaccessible, code ' . $e->getCode()); bad('Installation : connexion à la base de données impossible. Vérifie les lignes db_ de config.php.', 503); }
  unset($CF['db_mot_de_passe']);
  try { one('SELECT email, nom, pass FROM jr_users LIMIT 1'); } catch (PDOException $e) {
    if ($e->getCode() === '42S02') install();
    elseif ($e->getCode() === '42S22') foreach (['email VARCHAR(100) UNIQUE', 'nom VARCHAR(60)', 'pass VARCHAR(255)'] as $col) { try { $db->exec("ALTER TABLE jr_users ADD $col"); } catch (PDOException $x) { if ($x->errorInfo[1] !== 1060) throw $x; } } // base d'une ancienne version
    else throw $e;
  }
  route($_SERVER['REQUEST_METHOD'] . ' ' . $url);
} catch (Bad $e) { json($e->getCode(), ['error' => $e->getMessage()]); }
catch (Throwable $e) { error_log('Jeton Rapide : ' . get_class($e) . ' ' . $e->getMessage() . ' ligne ' . $e->getLine()); json(500, ['error' => 'Erreur du serveur. Réessaie.']); }

function q(string $sql, ...$a): PDOStatement { global $db; $s = $db->prepare($sql); $s->execute($a); return $s; }
function one(string $sql, ...$a): ?array { return q($sql, ...$a)->fetch() ?: null; }
function all(string $sql, ...$a): array { return q($sql, ...$a)->fetchAll(); }
// Les opérations passent une par une grâce à ce verrou : ni double retrait, ni budget dépassé.
function tx(callable $f) { global $db; $db->beginTransaction(); try { q("SELECT v FROM jr_settings WHERE k='budget' FOR UPDATE"); $r = $f(); $db->commit(); return $r; } catch (Throwable $e) { $db->rollBack(); throw $e; } }

// Première installation depuis le navigateur. Il faut le vrai mot de passe de la base, dont l'adresse est fixée dans base.php.
function installer(): never {
  if (!str_starts_with($_SERVER['CONTENT_TYPE'] ?? '', 'application/json') || ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? 'same-origin') !== 'same-origin') bad('Requête refusée.', 403);
  $b = json_decode((string)file_get_contents('php://input', false, null, 0, 10000), true); $c = require __DIR__ . '/prive/base.php';
  if (!is_array($b) || !is_string($b['base'] ?? null) || !is_string($b['admin'] ?? null)) bad('Remplis les trois cases.');
  $tel = phone($b['tel'] ?? null); if (strlen($b['admin']) < 12) bad('Le mot de passe admin doit contenir au moins 12 caractères.');
  if ($b['admin'] === $b['base']) bad('Choisis un mot de passe admin différent de celui de la base.');
  try { new PDO("mysql:host={$c['db_serveur']};dbname={$c['db_nom']};charset=utf8mb4", $c['db_utilisateur'], $b['base'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]); }
  catch (PDOException $e) { error_log('Jeton Rapide : installation, base refusée, code ' . $e->getCode()); sleep(2); bad($e->getCode() === 1045 ? 'Le mot de passe de la base est incorrect.' : 'La base de données ne répond pas.'); }
  $php = "<?php\nreturn " . var_export($c + ['db_mot_de_passe' => $b['base'], 'admin_mot_de_passe' => $b['admin'], 'numeros_essai' => [$tel], 'sms_compte' => '', 'sms_utilisateur' => '', 'sms_mot_de_passe' => '', 'sms_expediteur' => ''], true) . ";\n";
  $f = @fopen(__DIR__ . '/prive/config.php', 'x'); if (!$f || fwrite($f, $php) !== strlen($php)) bad("Impossible d'écrire le fichier de configuration.", 500);
  fclose($f); chmod(__DIR__ . '/prive/config.php', 0600); json(200, ['ok' => true]);
}
function install(): void {
  global $db;
  foreach ([
    'jr_users(id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, phone CHAR(9) NOT NULL UNIQUE, stars INT UNSIGNED NOT NULL DEFAULT 0, tokens INT UNSIGNED NOT NULL DEFAULT 0, blocked TINYINT NOT NULL DEFAULT 0, extra INT NOT NULL DEFAULT 0, extra_day CHAR(10), bonus INT NOT NULL DEFAULT 0, created BIGINT NOT NULL, email VARCHAR(100) UNIQUE, nom VARCHAR(60), pass VARCHAR(255))',
    'jr_codes(phone CHAR(9) PRIMARY KEY, hash CHAR(64) NOT NULL, exp BIGINT NOT NULL, tries INT NOT NULL, plain CHAR(6))',
    'jr_sessions(hash CHAR(64) PRIMARY KEY, user_id INT UNSIGNED, exp BIGINT NOT NULL)',
    'jr_hits(k VARCHAR(100) PRIMARY KEY, n INT NOT NULL, fin BIGINT NOT NULL)',
    'jr_questions(h CHAR(64) PRIMARY KEY, data TEXT NOT NULL)',
    'jr_games(id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, user_id INT UNSIGNED NOT NULL, day CHAR(10) NOT NULL, qs TEXT NOT NULL, i INT NOT NULL DEFAULT 0, asked BIGINT, good INT NOT NULL DEFAULT 0, time INT NOT NULL, done TINYINT NOT NULL DEFAULT 0, INDEX(user_id, day))',
    "jr_withdrawals(id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, user_id INT UNSIGNED NOT NULL, op VARCHAR(20) NOT NULL, n INT UNSIGNED NOT NULL, status VARCHAR(10) NOT NULL DEFAULT 'wait', note VARCHAR(120), created BIGINT NOT NULL, decided BIGINT, INDEX(user_id))",
    'jr_ledger(id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, user_id INT UNSIGNED NOT NULL, kind VARCHAR(20) NOT NULL, stars INT NOT NULL, tokens INT NOT NULL, ref INT UNSIGNED, at BIGINT NOT NULL, INDEX(user_id, kind, at), INDEX(kind))',
    'jr_settings(k VARCHAR(20) PRIMARY KEY, v VARCHAR(64) NOT NULL)',
  ] as $t) $db->exec("CREATE TABLE IF NOT EXISTS $t ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
  q("INSERT IGNORE INTO jr_settings VALUES('budget','500000'),('cost','5'),('max','3'),('cle',?)", bin2hex(random_bytes(32)));
  questions();
}
function questions(): void { tx(function () { foreach (json_decode(file_get_contents(__DIR__ . '/prive/questions.json'), true, 9, JSON_THROW_ON_ERROR) as $x) addq($x); }); }
function addq(array $x): int { return q('INSERT IGNORE INTO jr_questions VALUES(?,?)', hash('sha256', $x[0]), json_encode($x, JSON_UNESCAPED_UNICODE))->rowCount(); }

function now(): int { return (int)(microtime(true) * 1000); }
function day(): string { return gmdate('Y-m-d'); } // Dakar est à l'heure UTC
function since(): int { return intdiv(now(), DAY) * DAY; }
function cfg(): array { $c = array_column(all("SELECT k,v FROM jr_settings WHERE k<>'cle'"), 'v', 'k'); return array_map('intval', $c) + ['tours' => 3]; }
function mac(string $s): string { static $k; $k ??= one("SELECT v FROM jr_settings WHERE k='cle'")['v']; return hash_hmac('sha256', $s, $k); }
function issued(): int { return one("SELECT COUNT(*) n FROM jr_ledger WHERE kind='jeton'")['n']; }
function book(int $u, string $kind, int $stars, int $tokens, ?int $ref = null): void {
  q('UPDATE jr_users SET stars=stars+?, tokens=tokens+? WHERE id=?', $stars, $tokens, $u);
  q('INSERT INTO jr_ledger(user_id,kind,stars,tokens,ref,at) VALUES(?,?,?,?,?,?)', $u, $kind, $stars, $tokens, $ref, now());
}
function mix(array $a): array { for ($i = count($a) - 1; $i > 0; $i--) { $j = random_int(0, $i); [$a[$i], $a[$j]] = [$a[$j], $a[$i]]; } return $a; }
function limit(string $k, int $max, int $ms): void {
  $n = now();
  q('INSERT INTO jr_hits VALUES(?,1,?) ON DUPLICATE KEY UPDATE n=IF(fin<?,1,n+1), fin=IF(fin<?,?,fin)', $k, $n + $ms, $n, $n, $n + $ms);
  if (one('SELECT n FROM jr_hits WHERE k=?', $k)['n'] > $max) bad('Trop de tentatives. Réessaie plus tard.', 429);
}
function phone($v): string { $t = preg_replace('/^(00)?221(?=\d{9}$)/', '', preg_replace('/\D/', '', is_string($v) ? $v : '')); return preg_match('/^7[015678]\d{7}$/D', $t) ? $t : bad('Entre un numéro mobile sénégalais à 9 chiffres.'); }
// Une seule écriture par boîte (Gmail ignore les points), pour limiter les comptes en double.
function email($v): string {
  $m = is_string($v) ? strtolower(trim($v)) : ''; if (strlen($m) > 100 || !preg_match('/^[a-z0-9_][a-z0-9._-]*@([a-z0-9-]+\.)+[a-z]{2,}$/D', $m) || !filter_var($m, FILTER_VALIDATE_EMAIL)) bad('Entre une adresse e-mail valide, sans le signe +.');
  [$n, $d] = explode('@', $m); return in_array($d, ['gmail.com', 'googlemail.com'], true) ? str_replace('.', '', $n) . '@gmail.com' : $m;
}
// Un numéro et une adresse vont ensemble : l'un ne sert pas avec un autre.
function lien(string $p, string $m): void {
  $u = one('SELECT email FROM jr_users WHERE phone=?', $p);
  if ($u && $u['email'] !== $m && ($u['email'] !== null || OUVERT)) bad('Ce numéro est déjà lié à une autre adresse e-mail.', 409);
  if (one('SELECT 1 FROM jr_users WHERE email=? AND phone<>?', $m, $p)) bad('Cette adresse e-mail est déjà utilisée avec un autre numéro.', 409);
}
function courriel(string $to, string $sujet, string $texte): bool {
  $d = preg_replace('/^www\./', '', strtolower($_SERVER['SERVER_NAME'] ?? '')); if (!preg_match('/^[a-z0-9.-]+$/D', $d)) return false;
  return mail($to, $sujet, chunk_split(base64_encode($texte)), ['From' => "Jeton Rapide <no-reply@$d>", 'MIME-Version' => '1.0', 'Content-Type' => 'text/plain; charset=UTF-8', 'Content-Transfer-Encoding' => 'base64']);
}
function passe($v): string { return is_string($v) && mb_strlen($v) >= 8 && strlen($v) <= 72 ? $v : bad('Le mot de passe doit avoir de 8 à 72 caractères.'); }
function whole($v, int $min, int $max): int { return is_int($v) && $v >= $min && $v <= $max ? $v : bad('Valeur incorrecte.'); }
function text($v, int $max): string { $t = is_string($v) ? trim($v) : ''; return $t !== '' && mb_strlen($t) <= $max ? $t : bad('Texte manquant ou trop long.'); }
function reglages(): array { $f = __DIR__ . '/prive/reglages.json'; return is_file($f) ? json_decode(file_get_contents($f), true, 5, JSON_THROW_ON_ERROR) : []; }
function regler(array $v): void {
  global $RG, $TESTERS; $RG = $v + reglages(); $f = __DIR__ . '/prive/reglages.json'; $t = $f . bin2hex(random_bytes(4));
  $s = json_encode($RG); if (@file_put_contents($t, $s) !== strlen($s) || !chmod($t, 0600) || !rename($t, $f)) bad("Impossible d'enregistrer les réglages.", 500);
  $TESTERS = $RG['numeros'] ?? $TESTERS;
}
function http(string $url, array $head, string $body): array {
  $c = curl_init($url); curl_setopt_array($c, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 10, CURLOPT_POST => true, CURLOPT_POSTFIELDS => $body, CURLOPT_HTTPHEADER => $head]);
  $r = json_decode((string)curl_exec($c), true); return [curl_getinfo($c, CURLINFO_RESPONSE_CODE), is_array($r) ? $r : []];
}
// API « SMS Senegal » d'Orange. Renvoie '' si le SMS est parti, sinon la raison.
function orange(string $phone, string $msg): string {
  global $CF, $RG; $u = $CF['orange_url'] ?? 'https://api.orange.com';
  [$s, $r] = http("$u/oauth/v3/token", ['Authorization: Basic ' . $RG['cle'], 'Content-Type: application/x-www-form-urlencoded', 'Accept: application/json'], 'grant_type=client_credentials');
  if ($s !== 200 || !is_string($r['access_token'] ?? null)) return $s === 0 ? 'Orange ne répond pas.' : "Orange refuse la clé (erreur $s). Vérifie l'ID client et le secret.";
  $m = ['address' => "tel:+221$phone", 'senderAddress' => 'tel:+2210000', 'outboundSMSTextMessage' => ['message' => $msg]]; if (!empty($RG['nom'])) $m['senderName'] = $RG['nom'];
  [$s, $r] = http("$u/smsmessaging/v1/outbound/tel%3A%2B2210000/requests", ['Authorization: Bearer ' . $r['access_token'], 'Content-Type: application/json'], json_encode(['outboundSMSMessageRequest' => $m]));
  if ($s === 201) return '';
  $e = $r['requestError']['serviceException'] ?? $r['requestError']['policyException'] ?? $r; $d = trim(($e['text'] ?? $e['message'] ?? '') . ' ' . (is_string($e['variables'][0] ?? null) ? $e['variables'][0] : ($e['description'] ?? '')));
  return "Orange refuse l'envoi (erreur $s) : " . mb_substr($d ?: 'sans détail', 0, 200);
}
function sms(string $phone, string $msg): void {
  global $CF;
  if (SMS === 'orange') { if ($e = orange($phone, $msg)) { error_log("Jeton Rapide : $e"); bad("Le SMS n'a pas pu être envoyé. Réessaie plus tard.", 502); } return; }
  // Service « http2sms » d'OVH.
  $c = curl_init('https://www.ovh.com/cgi-bin/sms/http2sms.cgi');
  curl_setopt_array($c, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 10, CURLOPT_POST => true, CURLOPT_POSTFIELDS => http_build_query(['account' => $CF['sms_compte'], 'login' => $CF['sms_utilisateur'], 'password' => $CF['sms_mot_de_passe'], 'from' => $CF['sms_expediteur'], 'to' => '00221' . $phone, 'message' => $msg, 'noStop' => 1, 'contentType' => 'application/json'])]);
  $r = json_decode((string)curl_exec($c), true); $s = $r['status'] ?? 0;
  if ($s < 100 || $s > 199) { error_log("Jeton Rapide : SMS refusé par OVH, statut $s " . ($r['message'] ?? '')); bad("Le SMS n'a pas pu être envoyé. Réessaie plus tard.", 502); }
}
function cookie(string $name, string $v, int $exp): void { global $BASE; setcookie($name, $v, ['expires' => $exp, 'path' => $BASE ?: '/', 'secure' => true, 'httponly' => true, 'samesite' => 'Strict']); }
function session(?int $u): void { $t = bin2hex(random_bytes(32)); $ms = $u ? 30 * DAY : intdiv(DAY, 3); q('INSERT INTO jr_sessions VALUES(?,?,?)', hash('sha256', $t), $u, now() + $ms); cookie($u ? 'sid' : 'adm', $t, time() + intdiv($ms, 1000)); }
function logout(string $name): array { q('UPDATE jr_sessions SET exp=0 WHERE hash=?', tok($name)); cookie($name, '', 1); return ['ok' => true]; }
function tok(string $name): string { $c = $_COOKIE[$name] ?? ''; return hash('sha256', is_string($c) ? $c : ''); }
function user(): int {
  $u = one('SELECT u.id, u.blocked FROM jr_sessions s JOIN jr_users u ON u.id=s.user_id WHERE s.hash=? AND s.exp>?', tok('sid'), now()) ?? bad('Connecte-toi pour continuer.', 401);
  if ($u['blocked']) bad('Ce compte est suspendu.', 403);
  return $u['id'];
}
function admin(): void { one('SELECT 1 FROM jr_sessions WHERE hash=? AND user_id IS NULL AND exp>?', tok('adm'), now()) ?? bad('Connexion admin requise.', 401); }

function opened(int $u): ?array { return one('SELECT * FROM jr_games WHERE user_id=? AND done=0', $u); }
function starred(int $u): bool { return (bool)one("SELECT 1 FROM jr_ledger WHERE user_id=? AND kind='partie' AND at>=?", $u, since()); }
function plays(int $u): int { $x = one('SELECT extra, extra_day FROM jr_users WHERE id=?', $u); return max(0, cfg()['max'] + ($x['extra_day'] === day() ? $x['extra'] : 0) - one('SELECT COUNT(*) n FROM jr_games WHERE user_id=? AND day=?', $u, day())['n']); }
// Plusieurs essais par jour (réglage « tours »), dès la première partie terminée.
function essais(int $u): int { return max(0, cfg()['tours'] - one("SELECT COUNT(*) n FROM jr_ledger WHERE user_id=? AND kind='roue' AND at>=?", $u, since())['n']); }
function spin(int $u): string { return !essais($u) ? 'done' : (one('SELECT 1 FROM jr_games WHERE user_id=? AND day=? AND done=1', $u, day()) ? 'ready' : 'play'); }
function remaining(array $c): int { return max(0, intdiv($c['budget'], VALUE) - issued()); }
// La bonne réponse n'est jamais envoyée avant que le joueur ait répondu.
function view(array $g): array {
  $v = ['i' => $g['i'], 'n' => N, 'good' => $g['good']]; if (!$g['asked']) return $v + ['ready' => true];
  $x = json_decode($g['qs'], true)[$g['i']]; return $v + ['q' => $x['t'], 'a' => $x['a'], 'left' => max(0, $g['asked'] + $g['time'] - now()), 'time' => $g['time']];
}
function state(int $id): array {
  $u = one('SELECT * FROM jr_users WHERE id=?', $id); $c = cfg(); $g = opened($id);
  return ['phone' => $u['phone'], 'nom' => $u['nom'], 'stars' => $u['stars'], 'tokens' => $u['tokens'], 'cost' => $c['cost'], 'value' => VALUE, 'plays' => plays($id), 'starred' => starred($id), 'bonus' => intdiv($u['bonus'], 1000), 'remaining' => remaining($c), 'spin' => spin($id), 'tours' => $c['tours'], 'essais' => essais($id), 'prizes' => PRIZES, 'game' => $g ? view($g) : null,
    'withdrawals' => all('SELECT id,op,n,status,note,created FROM jr_withdrawals WHERE user_id=? ORDER BY id DESC LIMIT 50', $id)];
}
function dash(): array {
  global $TESTERS, $RG;
  return cfg() + ['ip' => $_SERVER['REMOTE_ADDR'], 'sms' => ['canal' => $RG['canal'] ?? 'mail', 'pret' => !empty($RG['cle']), 'nom' => $RG['nom'] ?? '', 'numeros' => $TESTERS, 'ouvert' => $RG['ouvert'] ?? false], 'codes' => empty($RG['ouvert']) ? all('SELECT phone, plain code FROM jr_codes WHERE plain IS NOT NULL AND exp>?', now()) : null, 'value' => VALUE, 'issued' => issued(), 'questions' => one('SELECT COUNT(*) n FROM jr_questions')['n'],
    'withdrawals' => all("SELECT w.*, u.phone, u.email, u.nom, u.blocked, u.created joined, (SELECT COUNT(*) FROM jr_games g WHERE g.user_id=u.id) games FROM jr_withdrawals w JOIN jr_users u ON u.id=w.user_id ORDER BY w.status='wait' DESC, w.id DESC LIMIT 200"),
    'users' => array_map(fn($u) => ['good' => (int)$u['good'], 'asked' => (int)$u['asked']] + $u, all('SELECT u.id,u.phone,u.email,u.nom,u.stars,u.tokens,u.blocked,COUNT(g.id) games,COALESCE(SUM(g.good),0) good,COALESCE(SUM(g.i),0) asked FROM jr_users u LEFT JOIN jr_games g ON g.user_id=u.id GROUP BY u.id ORDER BY u.tokens DESC, u.stars DESC LIMIT 50'))];
}
function ask(int $u): array { $g = opened($u) ?? bad('Aucune partie en cours.', 409); if (!$g['asked']) q('UPDATE jr_games SET asked=? WHERE id=?', now(), $g['id']); return state($u); }

function route(string $k): never {
  global $CF, $TESTERS;
  $ip = $_SERVER['REMOTE_ADDR']; $b = [];
  if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    if (!str_starts_with($_SERVER['CONTENT_TYPE'] ?? '', 'application/json')) bad('Requête incorrecte.', 415);
    if (($_SERVER['HTTP_SEC_FETCH_SITE'] ?? 'same-origin') !== 'same-origin') bad('Requête refusée.', 403);
    $raw = file_get_contents('php://input', false, null, 0, 10001); if (strlen($raw) > 10000) bad('Requête trop longue.', 413);
    $b = json_decode($raw ?: '{}', true); if (!is_array($b)) bad('Requête incorrecte.');
  }
  $in = fn(string $x) => $b[$x] ?? null;
  json(200, match ($k) {
    'GET /api/rules' => (function () { $c = cfg(); return $c + ['comptes' => true, 'value' => VALUE, 'remaining' => remaining($c)]; })(),
    'POST /api/code' => (function () use ($in, $ip, $TESTERS) {
      $p = phone($in('phone')); $m = email($in('mail')); if ($in('adult') !== true) bad('Tu dois avoir 18 ans et accepter le règlement.');
      if (!OUVERT && !in_array($p, $TESTERS, true)) bad("Le jeu n'est pas encore ouvert au public.", 403);
      limit("sms-ip:$ip", 10, 3600000); lien($p, $m); $u = one('SELECT email, pass FROM jr_users WHERE phone=?', $p); $compte = $u && $u['pass'] !== null;
      if ($in('oubli') === true ? !$compte : $compte) bad($compte ? 'Ce numéro a déjà un compte. Connecte-toi.' : 'Aucun compte avec ce numéro et cette adresse.', 409);
      limit("sms-min:$p", 1, 60000); limit("sms-day:$p", 5, DAY); limit("mail-min:$m", 1, 60000); limit("mail-day:$m", 5, DAY); limit('sms-heure', 100, 3600000); limit('sms-all', 500, DAY);
      $code = sprintf('%06d', random_int(0, 999999));
      q('REPLACE INTO jr_codes VALUES(?,?,?,0,?)', $p, mac("$p|$m|$code"), now() + 900000, OUVERT ? null : $code);
      // Pendant l'essai, si l'envoi échoue, le code reste visible dans l'admin.
      if (CANAL === 'mail') {
        $parti = courriel($m, "$code : ton code Jeton Rapide", "Bonjour,\n\nTon code Jeton Rapide est : $code\n\nIl est valable 15 minutes. Ne le partage avec personne.\nSi tu n'as rien demandé, ignore ce message.\n");
        if (!$parti) { error_log('Jeton Rapide : e-mail refusé par le serveur'); if (OUVERT) bad("L'e-mail n'a pas pu être envoyé. Réessaie plus tard.", 502); }
        return ['ok' => true, 'par' => 'mail', 'essai' => !$parti];
      }
      $parti = SMS !== ''; if ($parti) try { sms($p, "Jeton Rapide : ton code est $code. Ne le partage avec personne."); } catch (Bad $e) { if (OUVERT) throw $e; $parti = false; }
      return ['ok' => true, 'par' => 'sms', 'essai' => !$parti];
    })(),
    // Le code prouve l'adresse e-mail. Sert à créer le compte et à changer un mot de passe oublié.
    'POST /api/creer' => (function () use ($in, $ip) {
      $p = phone($in('phone')); $m = email($in('mail')); $w = passe($in('pass')); limit("code-ip:$ip", 40, 3600000);
      $u = one('SELECT nom, pass FROM jr_users WHERE phone=?', $p); $nom = $u && $u['pass'] !== null ? $u['nom'] : text($in('nom'), 60);
      if (!q('UPDATE jr_codes SET tries=tries+1 WHERE phone=? AND tries<5 AND exp>?', $p, now())->rowCount()) bad('Code expiré. Demande un nouveau code.');
      $h = mac("$p|$m|" . (is_string($in('code')) ? trim($in('code')) : ''));
      if (!hash_equals(one('SELECT hash FROM jr_codes WHERE phone=?', $p)['hash'], $h)) bad('Code incorrect.');
      if (!q('UPDATE jr_codes SET exp=0 WHERE phone=? AND hash=? AND exp>0', $p, $h)->rowCount()) bad('Code expiré. Demande un nouveau code.');
      $x = password_hash($w, PASSWORD_BCRYPT);
      tx(function () use ($p, $m, $nom, $x) { lien($p, $m); q('INSERT INTO jr_users(phone,email,nom,pass,created) VALUES(?,?,?,?,?) ON DUPLICATE KEY UPDATE email=VALUES(email), nom=VALUES(nom), pass=VALUES(pass)', $p, $m, $nom, $x, now()); });
      $u = one('SELECT id, blocked FROM jr_users WHERE phone=?', $p); q('UPDATE jr_sessions SET exp=0 WHERE user_id=?', $u['id']); // déconnecte les autres appareils
      if ($u['blocked']) bad('Ce compte est suspendu.', 403);
      session($u['id']); return state($u['id']);
    })(),
    'POST /api/entrer' => (function () use ($in, $ip, $TESTERS) {
      $id = is_string($in('id')) ? $in('id') : ''; $w = is_string($in('pass')) ? $in('pass') : '';
      [$col, $v] = str_contains($id, '@') ? ['email', email($id)] : ['phone', phone($id)];
      limit("ent-ip:$ip", 60, 3600000); limit("ent:$ip:$v", 8, 900000); limit("ent-j:$v", 100, DAY);
      $u = one("SELECT id, phone, pass, blocked FROM jr_users WHERE $col=?", $v);
      // Même travail si le compte n'existe pas, pour ne pas le révéler.
      if (!password_verify(substr($w, 0, 72), $u['pass'] ?? '$2y$10$abcdefghijklmnopqrstuuJ8i7rYF0fS5xM0l0n1Yk9lJ7cS9m3rS') || !isset($u['pass'])) bad('Numéro, e-mail ou mot de passe incorrect.', 403);
      if ($u['blocked']) bad('Ce compte est suspendu.', 403);
      if (!OUVERT && !in_array($u['phone'], $TESTERS, true)) bad("Le jeu n'est pas encore ouvert au public.", 403);
      q('UPDATE jr_hits SET n=0 WHERE k=?', "ent:$ip:$v"); session($u['id']); return state($u['id']);
    })(),
    'POST /api/logout' => logout('sid'),
    'GET /api/me' => state(user()),
    'POST /api/start' => (function () { $u = user(); return tx(function () use ($u) {
      if (!opened($u)) {
        if (!plays($u)) bad("Tu as joué toutes tes parties d'aujourd'hui.");
        $qs = array_map(function ($r) { $x = json_decode($r['data'], true); $a = array_slice($x, 1); return ['t' => $x[0], 'ok' => $a[0], 'a' => mix($a)]; }, array_slice(mix(all('SELECT data FROM jr_questions')), 0, N));
        q('INSERT INTO jr_games(user_id,day,qs,time) SELECT id,?,?,?+bonus FROM jr_users WHERE id=?', day(), json_encode($qs, JSON_UNESCAPED_UNICODE), TIME, $u);
        q('UPDATE jr_users SET bonus=0 WHERE id=?', $u);
      }
      return ask($u); }); })(),
    'POST /api/next' => (function () { $u = user(); return tx(fn() => ask($u)); })(),
    'POST /api/answer' => (function () use ($in) { $u = user(); return tx(function () use ($u, $in) {
      $g = opened($u); if (!$g || !$g['asked'] || $in('i') !== $g['i']) bad('Cette question est déjà passée.', 409);
      $x = json_decode($g['qs'], true)[$g['i']]; $late = $g['asked'] + $g['time'] - now() < -GRACE;
      $right = !$late && is_int($in('pick')) && ($x['a'][$in('pick')] ?? null) === $x['ok'];
      $done = $g['i'] + 1 >= N; $good = $g['good'] + (int)$right;
      $star = $done && $good === N && !starred($u); // une étoile par jour au plus, pour un sans-faute
      q('UPDATE jr_games SET i=i+1, asked=NULL, good=?, done=?, qs=? WHERE id=?', $good, (int)$done, $done ? '' : $g['qs'], $g['id']); // partie finie : questions effacées pour gagner de la place
      if ($star) book($u, 'partie', 1, 0, $g['id']);
      return ['ok' => $x['ok'], 'right' => $right, 'late' => $late, 'done' => $done, 'good' => $good, 'star' => $star, 'me' => state($u)]; }); })(),
    'POST /api/spin' => (function () { $u = user(); return tx(function () use ($u) {
      $s = spin($u); if ($s === 'done') bad("Tu as utilisé tous tes essais d'aujourd'hui."); if ($s === 'play') bad("Termine d'abord une partie.");
      $i = random_int(0, count(PRIZES) - 1); [$n, $unit] = PRIZES[$i]; book($u, 'roue', 0, 0, $i);
      if ($unit === 'sec') q('UPDATE jr_users SET bonus=GREATEST(bonus,?) WHERE id=?', (int)$n * 1000, $u); else q('UPDATE jr_users SET extra=IF(extra_day=?,extra,0)+?, extra_day=? WHERE id=?', day(), (int)$n, day(), $u);
      return ['k' => $i, 'me' => state($u)]; }); })(),
    'POST /api/convert' => (function () { $u = user(); return tx(function () use ($u) {
      $c = cfg(); if (one('SELECT stars FROM jr_users WHERE id=?', $u)['stars'] < $c['cost']) bad("Tu n'as pas encore assez d'étoiles.");
      if ((issued() + 1) * VALUE > $c['budget']) bad('Le budget des gains est épuisé. Tes étoiles sont conservées.');
      book($u, 'jeton', -$c['cost'], 1); return state($u); }); })(),
    'POST /api/withdraw' => (function () use ($in) { $u = user(); $n = whole($in('n'), 1, 1000); $op = $in('op'); return tx(function () use ($u, $n, $op) {
      global $db; $x = one('SELECT phone, tokens FROM jr_users WHERE id=?', $u);
      if (!in_array($op, ['Wave', 'Orange Money'], true)) bad('Choisis Wave ou Orange Money.');
      if ($op === 'Orange Money' && !preg_match('/^7[178]/', $x['phone'])) bad('Orange Money demande un numéro Orange : 77, 78 ou 71.');
      if ($x['tokens'] < $n) bad("Tu n'as pas assez de jetons.");
      q('INSERT INTO jr_withdrawals(user_id,op,n,created) VALUES(?,?,?,?)', $u, $op, $n, now()); book($u, 'retrait', 0, -$n, (int)$db->lastInsertId()); return state($u); }); })(),

    'POST /api/admin/login' => (function () use ($in, $ip, $CF) {
      limit("adm:$ip", 5, 900000); limit('adm-all', 50, 900000);
      if (!is_string($in('password')) || !hash_equals(mac($CF['admin_mot_de_passe']), mac($in('password')))) bad('Mot de passe incorrect.', 401);
      q('UPDATE jr_hits SET n=0 WHERE k=?', "adm:$ip"); foreach (['jr_hits WHERE fin<?', 'jr_codes WHERE exp<?', 'jr_sessions WHERE exp<?'] as $t) q("DELETE FROM $t", now());
      session(null); questions(); return dash();
    })(),
    'POST /api/admin/logout' => logout('adm'),
    'GET /api/admin' => (function () { admin(); return dash(); })(),
    'POST /api/admin/withdrawal' => (function () use ($in) { admin(); $id = whole($in('id'), 1, PHP_INT_MAX); $paid = $in('paid') === true; $note = text($in('note'), 120); return tx(function () use ($id, $paid, $note) {
      $w = one("SELECT * FROM jr_withdrawals WHERE id=? AND status='wait'", $id) ?? bad('Ce retrait est déjà traité.', 409);
      q('UPDATE jr_withdrawals SET status=?, note=?, decided=? WHERE id=?', $paid ? 'paid' : 'refused', $note, now(), $id);
      if (!$paid) book($w['user_id'], 'remboursement', 0, $w['n'], $id);
      return dash(); }); })(),
    'POST /api/admin/settings' => (function () use ($in) { admin(); $v = ['budget' => whole($in('budget'), 0, 1000000000), 'cost' => whole($in('cost'), 1, 10000000), 'max' => whole($in('max'), 1, 50), 'tours' => whole($in('tours') ?? cfg()['tours'], 1, 50)]; return tx(function () use ($v) { foreach ($v as $k => $x) q('INSERT INTO jr_settings VALUES(?,?) ON DUPLICATE KEY UPDATE v=VALUES(v)', $k, (string)$x); return dash(); }); })(),
    'POST /api/admin/sms' => (function () use ($in) {
      admin(); $l = is_array($in('numeros')) ? array_values(array_unique(array_map('phone', $in('numeros')))) : []; if (!$l || count($l) > 20) bad("Entre de 1 à 20 numéros d'essai.");
      $v = ['canal' => $in('canal') === 'sms' ? 'sms' : 'mail', 'numeros' => $l, 'nom' => is_string($in('nom')) ? trim($in('nom')) : '']; if (!preg_match('/^[A-Za-z0-9 ]{0,11}$/D', $v['nom'])) bad("Le nom d'expéditeur : 11 lettres ou chiffres au plus, sans accent.");
      $id = is_string($in('id')) ? trim($in('id')) : ''; $sec = is_string($in('secret')) ? trim($in('secret')) : ''; // vides : on garde ceux déjà enregistrés
      if ($id . $sec !== '') { foreach ([$id, $sec] as $x) if (!preg_match('/^[A-Za-z0-9_-]{8,128}$/D', $x)) bad("Colle l'ID client et le secret du client, copiés depuis la console Orange."); $v['cle'] = base64_encode("$id:$sec"); }
      if ($v['canal'] === 'sms' && ($v['nom'] === '' || empty($v['cle']) && empty(reglages()['cle']))) bad("Pour les SMS, il faut l'ID client, le secret et le nom d'expéditeur.");
      regler($v); return dash();
    })(),
    'POST /api/admin/sms-test' => (function () {
      global $TESTERS; admin(); limit('sms-test', 10, DAY); if (SMS !== 'orange') bad("Enregistre d'abord l'ID client, le secret et le nom d'expéditeur.");
      if ($e = orange($TESTERS[0], 'Jeton Rapide : les SMS fonctionnent.')) bad($e, 502); return dash();
    })(),
    'POST /api/admin/mail-test' => (function () use ($in) {
      admin(); $m = email($in('mail')); limit('mail-test', 10, DAY);
      if (!courriel($m, 'Jeton Rapide : essai', "Les e-mails de Jeton Rapide fonctionnent.\n")) bad("Le serveur refuse d'envoyer l'e-mail.", 502); return dash();
    })(),
    'POST /api/admin/ouvrir' => (function () use ($in) { admin(); $o = $in('ouvert') === true; if ($o && CANAL === 'sms' && SMS === '') bad("Branche d'abord les SMS."); regler(['ouvert' => $o]); return dash(); })(),
    'POST /api/admin/block' => (function () use ($in) { admin(); q('UPDATE jr_users SET blocked=? WHERE id=?', $in('blocked') === true ? 1 : 0, whole($in('id'), 1, PHP_INT_MAX)); return dash(); })(),
    'POST /api/admin/question' => (function () use ($in) {
      admin(); $a = is_array($in('a')) && count($in('a')) === 4 ? array_map(fn($x) => text($x, 80), array_values($in('a'))) : bad('Il faut 4 réponses.');
      if (count(array_unique($a)) < 4) bad('Les 4 réponses doivent être différentes.');
      if (!addq([text($in('t'), 200), ...$a])) bad('Cette question existe déjà.'); return dash();
    })(),
    default => bad('Page introuvable.', 404),
  });
}
