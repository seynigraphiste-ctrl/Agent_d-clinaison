'use strict';
// Jeton Rapide : serveur sans dépendance externe (Node 22.13 ou plus récent).
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), C = require('node:crypto');
const [maj, min] = process.versions.node.split('.').map(Number);
if (maj < 22 || (maj === 22 && min < 13)) fail(`Node.js 22.13 ou plus récent est nécessaire (version actuelle : ${process.versions.node}).`);
const { DatabaseSync } = require('node:sqlite');

const E = process.env, DEV = E.DEV === '1';
const VALUE = 50000, TIME = 15000, GRACE = 2000, N = 10, DAY = 864e5;
// Parts de la roue, à chances égales : des bonus de jeu, jamais d'étoiles ni d'argent.
const PRIZES = [['+1', 'partie'], ['+3', 'sec'], ['+2', 'parties'], ['+5', 'sec'], ['+1', 'partie'], ['+3', 'sec'], ['+1', 'partie'], ['+10', 'sec']];
const PW = E.ADMIN_PASSWORD || '';
if (PW.length < 12) fail('ADMIN_PASSWORD doit contenir au moins 12 caractères.');
const SMS = !!(E.SMS_URL && E.SMS_TOKEN), BASE = (E.BASE_PATH || '').replace(/\/$/, '');
// Essai privé en ligne, sans SMS : seuls ces numéros entrent, et leur code s'affiche dans l'admin.
const TESTERS = SMS || DEV ? [] : (E.TEST_PHONES || '').split(',').map(s => s.replace(/\D/g, '').slice(-9)).filter(Boolean);
if (!DEV && !SMS && !TESTERS.length) fail('Renseigne SMS_URL et SMS_TOKEN, ou TEST_PHONES pour un essai privé (DEV=1 pour tester sur ton ordinateur).');
if (!/^(\/[\w-]+)*$/.test(BASE)) fail('BASE_PATH doit ressembler à /Jetonrapide.');
function fail(m) { console.error(m); process.exit(1); }

const db = new DatabaseSync(E.DB_FILE || path.join(__dirname, 'jeu.db'));
db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, phone TEXT UNIQUE NOT NULL, stars INTEGER NOT NULL DEFAULT 0 CHECK(stars>=0), tokens INTEGER NOT NULL DEFAULT 0 CHECK(tokens>=0), blocked INTEGER NOT NULL DEFAULT 0, extra INTEGER NOT NULL DEFAULT 0, extra_day TEXT, bonus INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS codes(phone TEXT PRIMARY KEY, hash TEXT, exp INTEGER, tries INTEGER, plain TEXT);
CREATE TABLE IF NOT EXISTS hits(k TEXT PRIMARY KEY, n INTEGER NOT NULL, fin INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS secret(id INTEGER PRIMARY KEY CHECK(id=1), v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id), exp INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS questions(id INTEGER PRIMARY KEY, data TEXT UNIQUE NOT NULL);
CREATE TABLE IF NOT EXISTS games(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), day TEXT NOT NULL, qs TEXT NOT NULL, i INTEGER NOT NULL DEFAULT 0, asked INTEGER, good INTEGER NOT NULL DEFAULT 0, time INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS games_user ON games(user_id, day);
CREATE TABLE IF NOT EXISTS withdrawals(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), op TEXT NOT NULL, n INTEGER NOT NULL CHECK(n>0), status TEXT NOT NULL DEFAULT 'wait', note TEXT, created INTEGER NOT NULL, decided INTEGER);
CREATE TABLE IF NOT EXISTS ledger(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), kind TEXT NOT NULL, stars INTEGER NOT NULL, tokens INTEGER NOT NULL, ref INTEGER, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v INTEGER NOT NULL);
INSERT OR IGNORE INTO settings VALUES('budget',500000),('cost',5),('max',3);`);
const one = (q, ...a) => db.prepare(q).get(...a), all = (q, ...a) => db.prepare(q).all(...a), run = (q, ...a) => db.prepare(q).run(...a);
// Les nouvelles questions du fichier s'ajoutent à chaque démarrage, sans doublon.
function tx(fn) { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } }
tx(() => { for (const q of JSON.parse(fs.readFileSync(path.join(__dirname, 'questions.json'), 'utf8'))) run('INSERT OR IGNORE INTO questions(data) VALUES(?)', JSON.stringify(q)); });

class Bad extends Error { constructor(code, m) { super(m); this.code = code; } }
const bad = (m, code = 400) => { throw new Bad(code, m); };
const cfg = () => Object.fromEntries(all('SELECT * FROM settings').map(r => [r.k, r.v]));
const day = () => new Date().toISOString().slice(0, 10); // Dakar est à l'heure UTC
const issued = () => one("SELECT COUNT(*) n FROM ledger WHERE kind='jeton'").n;
const book = (u, kind, stars, tokens, ref = null) => {
  run('UPDATE users SET stars=stars+?, tokens=tokens+? WHERE id=?', stars, tokens, u);
  run('INSERT INTO ledger(user_id,kind,stars,tokens,ref,at) VALUES(?,?,?,?,?,?)', u, kind, stars, tokens, ref, Date.now());
};
const sha = s => C.createHash('sha256').update(s).digest('hex');
// Clé gardée en base : un redémarrage n'annule pas les codes déjà envoyés.
run('INSERT OR IGNORE INTO secret VALUES(1,?)', C.randomBytes(32).toString('hex'));
const KEY = one('SELECT v FROM secret').v, mac = s => C.createHmac('sha256', KEY).update(s).digest('hex');
const same = (a, b) => C.timingSafeEqual(Buffer.from(mac(a)), Buffer.from(mac(b)));
const mix = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = C.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };

// Limites de fréquence en base : elles tiennent après un redémarrage ou avec plusieurs processus.
function limit(key, max, ms) {
  const now = Date.now(), h = one('INSERT INTO hits VALUES(?,1,?) ON CONFLICT(k) DO UPDATE SET n=CASE WHEN fin<? THEN 1 ELSE n+1 END, fin=CASE WHEN fin<? THEN excluded.fin ELSE fin END RETURNING n', key, now + ms, now, now);
  if (h.n > max) bad('Trop de tentatives. Réessaie plus tard.', 429);
}
setInterval(() => { const n = Date.now(); try { run('DELETE FROM hits WHERE fin<?', n); run('DELETE FROM codes WHERE exp<?', n); run('DELETE FROM sessions WHERE exp<?', n); } catch (e) { console.error(e); } }, +E.CLEAN_MS || 6e5).unref();

const phoneOf = v => { const t = String(v ?? '').replace(/\D/g, '').replace(/^(00)?221(?=\d{9}$)/, ''); return /^7[015678]\d{7}$/.test(t) ? t : bad('Entre un numéro mobile sénégalais à 9 chiffres.'); };
async function sms(phone, text) {
  if (DEV) return console.log(`[SMS test] ${phone} : ${text}`);
  // À adapter au format de ton fournisseur SMS.
  const r = await fetch(E.SMS_URL, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + E.SMS_TOKEN }, body: JSON.stringify({ to: '+221' + phone, message: text }), signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error('SMS refusé par le fournisseur : ' + r.status);
}
function session(res, user) {
  const t = C.randomBytes(32).toString('hex'), ms = user ? 30 * DAY : DAY / 3;
  run('INSERT INTO sessions VALUES(?,?,?)', sha(t), user, Date.now() + ms);
  cookie(res, user ? 'sid' : 'adm', t, ms);
}
const cookie = (res, name, v, ms) => res.setHeader('set-cookie', `${name}=${v}; Path=${BASE || '/'}; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(ms / 1000)}${DEV ? '' : '; Secure'}`);
const token = (req, name) => (req.headers.cookie || '').match(new RegExp('(?:^|; )' + name + '=([0-9a-f]{64})(?:;|$)'))?.[1];
function user(req) {
  const t = token(req, 'sid');
  const u = t && one('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.hash=? AND s.exp>?', sha(t), Date.now());
  if (!u) bad('Connecte-toi pour continuer.', 401);
  if (u.blocked) bad('Ce compte est suspendu.', 403);
  return u;
}
function admin(req) { const t = token(req, 'adm'); if (!t || !one('SELECT 1 FROM sessions WHERE hash=? AND user_id IS NULL AND exp>?', sha(t), Date.now())) bad('Connexion admin requise.', 401); }

const since = () => Math.floor(Date.now() / DAY) * DAY;
const starred = u => !!one("SELECT 1 FROM ledger WHERE user_id=? AND kind='partie' AND at>=?", u, since());
const plays = u => { const x = one('SELECT extra, extra_day FROM users WHERE id=?', u); return Math.max(0, cfg().max + (x.extra_day === day() ? x.extra : 0) - one('SELECT COUNT(*) n FROM games WHERE user_id=? AND day=?', u, day()).n); };
// Un tour par jour, débloqué par une partie terminée le jour même.
const spin = u => one("SELECT 1 FROM ledger WHERE user_id=? AND kind='roue' AND at>=?", u, since()) ? 'done' : one('SELECT 1 FROM games WHERE user_id=? AND day=? AND done=1', u, day()) ? 'ready' : 'play';
const open = u => one('SELECT * FROM games WHERE user_id=? AND done=0', u);
// La bonne réponse n'est jamais envoyée avant que le joueur ait répondu.
function view(g) {
  const base = { i: g.i, n: N, good: g.good };
  if (!g.asked) return { ...base, ready: true };
  const q = JSON.parse(g.qs)[g.i];
  return { ...base, q: q.t, a: q.a, left: Math.max(0, g.asked + g.time - Date.now()), time: g.time };
}
function state(id) {
  const u = one('SELECT * FROM users WHERE id=?', id), c = cfg(), g = open(id);
  return { phone: u.phone, stars: u.stars, tokens: u.tokens, cost: c.cost, value: VALUE,
    plays: plays(id), starred: starred(id), bonus: u.bonus / 1000,
    remaining: Math.max(0, Math.floor(c.budget / VALUE) - issued()),
    spin: spin(id), prizes: PRIZES, game: g ? view(g) : null,
    withdrawals: all('SELECT id,op,n,status,note,created FROM withdrawals WHERE user_id=? ORDER BY id DESC LIMIT 50', id) };
}
function dash(ip) {
  return { ...cfg(), ip, codes: TESTERS.length ? all('SELECT phone, plain code FROM codes WHERE plain IS NOT NULL AND exp>?', Date.now()) : null, value: VALUE, issued: issued(), questions: one('SELECT COUNT(*) n FROM questions').n,
    withdrawals: all("SELECT w.*, u.phone, u.blocked, u.created joined, (SELECT COUNT(*) FROM games g WHERE g.user_id=u.id) games FROM withdrawals w JOIN users u ON u.id=w.user_id ORDER BY w.status='wait' DESC, w.id DESC LIMIT 200"),
    users: all('SELECT u.id,u.phone,u.stars,u.tokens,u.blocked,COUNT(g.id) games,COALESCE(SUM(g.good),0) good,COALESCE(SUM(g.i),0) asked FROM users u LEFT JOIN games g ON g.user_id=u.id GROUP BY u.id ORDER BY u.stars+u.tokens*1000000 DESC LIMIT 50') };
}
const int = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max ? v : bad('Valeur incorrecte.');
const text = (v, max) => { const t = typeof v === 'string' ? v.trim() : ''; return t && t.length <= max ? t : bad('Texte manquant ou trop long.'); };

const api = {
  'GET /api/rules': () => { const c = cfg(); return { ...c, value: VALUE, remaining: Math.max(0, Math.floor(c.budget / VALUE) - issued()) }; },
  'POST /api/code': async (req, b, res, ip) => {
    const phone = phoneOf(b.phone);
    if (b.adult !== true) bad('Tu dois avoir 18 ans et accepter le règlement.');
    if (TESTERS.length && !TESTERS.includes(phone)) bad("Le jeu n'est pas encore ouvert au public.", 403);
    limit('sms-ip:' + ip, 10, 36e5); limit('sms-min:' + phone, 1, 6e4); limit('sms-day:' + phone, 5, DAY); limit('sms-all', 500, DAY);
    const code = String(C.randomInt(1e6)).padStart(6, '0');
    run('INSERT OR REPLACE INTO codes VALUES(?,?,?,0,?)', phone, mac(phone + code), Date.now() + 6e5, TESTERS.length ? code : null);
    if (TESTERS.length) return { ok: true, essai: true };
    try { await sms(phone, `Jeton Rapide : ton code est ${code}. Ne le partage avec personne.`); } catch (e) { console.error(e.message); bad("Le SMS n'a pas pu être envoyé. Réessaie plus tard.", 502); }
    return { ok: true };
  },
  'POST /api/login': (req, b, res, ip) => {
    const phone = phoneOf(b.phone); limit('code-ip:' + ip, 40, 36e5);
    const c = one('UPDATE codes SET tries=tries+1 WHERE phone=? AND tries<5 AND exp>? RETURNING hash', phone, Date.now());
    if (!c) bad('Code expiré. Demande un nouveau code.');
    if (!same(c.hash, mac(phone + String(b.code ?? '').trim()))) bad('Code incorrect.');
    run('DELETE FROM codes WHERE phone=?', phone);
    run('INSERT OR IGNORE INTO users(phone,created) VALUES(?,?)', phone, Date.now());
    const u = one('SELECT * FROM users WHERE phone=?', phone);
    if (u.blocked) bad('Ce compte est suspendu.', 403);
    session(res, u.id); return state(u.id);
  },
  'POST /api/logout': (req, b, res) => { const t = token(req, 'sid'); if (t) run('DELETE FROM sessions WHERE hash=?', sha(t)); cookie(res, 'sid', '', 0); return { ok: true }; },
  'GET /api/me': req => state(user(req).id),
  'POST /api/start': req => { const u = user(req); return tx(() => {
    if (!open(u.id)) {
      if (!plays(u.id)) bad("Tu as joué toutes tes parties d'aujourd'hui.");
      const qs = mix(all('SELECT data FROM questions')).slice(0, N).map(r => { const [t, ...a] = JSON.parse(r.data); return { t, ok: a[0], a: mix(a) }; });
      run('INSERT INTO games(user_id,day,qs,time) VALUES(?,?,?,?)', u.id, day(), JSON.stringify(qs), TIME + u.bonus);
      run('UPDATE users SET bonus=0 WHERE id=?', u.id);
    }
    return ask(u.id); }); },
  'POST /api/next': req => { const u = user(req); return tx(() => ask(u.id)); },
  'POST /api/answer': (req, b) => { const u = user(req); return tx(() => {
    const g = open(u.id); if (!g || !g.asked || b.i !== g.i) bad('Cette question est déjà passée.', 409);
    const q = JSON.parse(g.qs)[g.i], left = g.asked + g.time - Date.now();
    const late = left < -GRACE, right = !late && Number.isInteger(b.pick) && q.a[b.pick] === q.ok;
    const done = g.i + 1 >= N, good = g.good + right;
    const star = done && good === N && !starred(u.id); // une étoile par jour au plus, pour un sans-faute
    run('UPDATE games SET i=i+1, asked=NULL, good=?, done=? WHERE id=?', good, +done, g.id);
    if (star) book(u.id, 'partie', 1, 0, g.id);
    return { ok: q.ok, right, late, done, good, star, me: state(u.id) }; }); },
  'POST /api/spin': req => { const u = user(req); return tx(() => {
    const s = spin(u.id); if (s === 'done') bad('Tu as déjà tourné la roue aujourd\'hui.'); if (s === 'play') bad("Termine d'abord une partie aujourd'hui.");
    const k = C.randomInt(PRIZES.length), [n, unit] = PRIZES[k]; book(u.id, 'roue', 0, 0, k);
    if (unit === 'sec') run('UPDATE users SET bonus=? WHERE id=?', n * 1000, u.id); else run('UPDATE users SET extra=?, extra_day=? WHERE id=?', +n, day(), u.id);
    return { k, me: state(u.id) }; }); },
  'POST /api/convert': req => { const u = user(req); return tx(() => {
    const c = cfg(), x = one('SELECT stars FROM users WHERE id=?', u.id);
    if (x.stars < c.cost) bad("Tu n'as pas encore assez d'étoiles.");
    if ((issued() + 1) * VALUE > c.budget) bad('Le budget des gains est épuisé. Tes étoiles sont conservées.');
    book(u.id, 'jeton', -c.cost, 1); return state(u.id); }); },
  'POST /api/withdraw': (req, b) => { const u = user(req), n = int(b.n, 1, 1000); return tx(() => {
    if (!['Wave', 'Orange Money'].includes(b.op)) bad('Choisis Wave ou Orange Money.');
    if (b.op === 'Orange Money' && !/^7[178]/.test(u.phone)) bad('Orange Money demande un numéro Orange : 77, 78 ou 71.');
    if (one('SELECT tokens FROM users WHERE id=?', u.id).tokens < n) bad("Tu n'as pas assez de jetons.");
    const id = run('INSERT INTO withdrawals(user_id,op,n,created) VALUES(?,?,?,?)', u.id, b.op, n, Date.now()).lastInsertRowid;
    book(u.id, 'retrait', 0, -n, id); return state(u.id); }); },

  'POST /api/admin/login': (req, b, res, ip) => { limit('adm:' + ip, 5, 9e5); limit('adm-all', 50, 9e5); if (!same(String(b.password ?? ''), PW)) bad('Mot de passe incorrect.', 401); run('UPDATE hits SET n=0 WHERE k=?', 'adm:' + ip); session(res, null); return dash(ip); },
  'POST /api/admin/logout': (req, b, res) => { const t = token(req, 'adm'); if (t) run('DELETE FROM sessions WHERE hash=?', sha(t)); cookie(res, 'adm', '', 0); return { ok: true }; },
  'GET /api/admin': (req, b, res, ip) => { admin(req); return dash(ip); },
  'POST /api/admin/withdrawal': (req, b) => { admin(req); const id = int(b.id, 1, 1e15), paid = b.paid === true, note = text(b.note, 120); return tx(() => {
    const w = one("SELECT * FROM withdrawals WHERE id=? AND status='wait'", id); if (!w) bad('Ce retrait est déjà traité.', 409);
    run('UPDATE withdrawals SET status=?, note=?, decided=? WHERE id=?', paid ? 'paid' : 'refused', note, Date.now(), id);
    if (!paid) book(w.user_id, 'remboursement', 0, w.n, id);
    return dash(); }); },
  'POST /api/admin/settings': (req, b) => { admin(req); const v = { budget: int(b.budget, 0, 1e9), cost: int(b.cost, 1, 1e7), max: int(b.max, 1, 50) }; return tx(() => { for (const k in v) run('UPDATE settings SET v=? WHERE k=?', v[k], k); return dash(); }); },
  'POST /api/admin/block': (req, b) => { admin(req); const id = int(b.id, 1, 1e15); run('UPDATE users SET blocked=? WHERE id=?', b.blocked === true ? 1 : 0, id); return dash(); },
  'POST /api/admin/question': (req, b) => { admin(req); const a = Array.isArray(b.a) && b.a.length === 4 ? b.a.map(x => text(x, 80)) : bad('Il faut 4 réponses.'); if (new Set(a).size < 4) bad('Les 4 réponses doivent être différentes.'); if (!run('INSERT OR IGNORE INTO questions(data) VALUES(?)', JSON.stringify([text(b.t, 200), ...a])).changes) bad('Cette question existe déjà.'); return dash(); },
};
function ask(id) { const g = open(id); if (!g) bad('Aucune partie en cours.', 409); if (!g.asked) run('UPDATE games SET asked=? WHERE id=?', Date.now(), g.id); return state(id); }

const FILES = { '/': 'index.html', '/admin': 'admin.html', '/style.css': 'style.css', '/app.js': 'app.js', '/roue.js': 'roue.js', '/scene.js': 'scene.js', '/admin.js': 'admin.js' };
const TYPE = { html: 'text/html', css: 'text/css', js: 'text/javascript' };
function body(req) { return new Promise((ok, no) => { let s = '', size = 0; req.setEncoding('utf8'); req.on('data', d => { size += d.length; if (size > 1e4) { no(new Bad(413, 'Requête trop longue.')); req.destroy(); } else s += d; }); req.on('end', () => { try { const v = JSON.parse(s || '{}'); if (!v || typeof v !== 'object') throw 0; ok(v); } catch { no(new Bad(400, 'Requête incorrecte.')); } }); req.on('error', no); }); }

const server = http.createServer(async (req, res) => {
  let url = req.url.split('?')[0];
  if (BASE && (url === BASE || url.startsWith(BASE + '/'))) url = url.slice(BASE.length) || '/';
  res.setHeader('content-security-policy', "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('referrer-policy', 'no-referrer');
  if (!DEV) res.setHeader('strict-transport-security', 'max-age=31536000');
  const json = (code, v) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(v)); };
  try {
    if (req.method === 'GET' && Object.hasOwn(FILES, url)) { const f = FILES[url]; res.writeHead(200, { 'content-type': TYPE[f.split('.')[1]] + '; charset=utf-8', 'cache-control': 'no-cache' }); const c = fs.readFileSync(path.join(__dirname, 'public', f), 'utf8'); return res.end(f.endsWith('.html') ? c.replaceAll('="/', `="${BASE}/`) : c); }
    if (url === '/health') return json(200, { ok: true });
    const k = req.method + ' ' + url; if (!Object.hasOwn(api, k)) bad('Page introuvable.', 404);
    let b = {};
    if (req.method === 'POST') {
      if (!/^application\/json/.test(req.headers['content-type'] || '')) bad('Requête incorrecte.', 415);
      if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') bad('Requête refusée.', 403);
      b = await body(req);
    }
    // Derrière un seul proxy de confiance, la dernière adresse est celle qu'il a vue.
    const ip = E.TRUST_PROXY === '1' ? (req.headers['x-forwarded-for'] || '').split(',').pop().trim() : req.socket.remoteAddress;
    json(200, await api[k](req, b, res, ip));
  } catch (e) { if (res.headersSent) return res.end(); if (e instanceof Bad) return json(e.code, { error: e.message }); console.error(e); json(500, { error: 'Erreur du serveur. Réessaie.' }); }
});
server.listen(E.PORT ?? 3000, () => console.log('Jeton Rapide sur le port ' + (server.address()?.port ?? 'fourni par l\'hébergeur') + (DEV ? ' (mode test)' : '')));
