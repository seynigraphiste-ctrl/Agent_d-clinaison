'use strict';
const test = require('node:test'), A = require('node:assert/strict'), { spawn } = require('node:child_process'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const Q = Object.fromEntries(require('./questions.json').map(q => [q[0], q[1]]));
test('parcours complet', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jeu-')), DB = path.join(dir, 'a.db'); let log = '';
  const p = spawn(process.execPath, ['server.js'], { cwd: __dirname, env: { ...process.env, DEV: '1', ADMIN_PASSWORD: 'motdepasse-test', PORT: '0', DB_FILE: DB } });
  t.after(() => { p.kill(); fs.rmSync(dir, { recursive: true, force: true }); });
  p.stdout.on('data', d => log += d); p.stderr.on('data', d => log += d);
  const until = async r => { for (let i = 0; i < 100; i++) { const m = log.match(r); if (m) return m[1]; await new Promise(r => setTimeout(r, 50)); } throw new Error(log); };
  const base = 'http://127.0.0.1:' + await until(/port (\d+)/);
  const client = () => { let ck = ''; return async (u, b, h = {}) => { const r = await fetch(base + '/api/' + u, { method: b ? 'POST' : 'GET', headers: { 'content-type': 'application/json', cookie: ck, ...h }, body: b && JSON.stringify(b) }); const c = r.headers.get('set-cookie'); if (c) ck = c.split(';')[0]; return { s: r.status, ...await r.json() }; }; };
  const join = async phone => { const c = client(); A.equal((await c('code', { phone, adult: true })).s, 200); const code = await until(new RegExp(phone + ' : .*?(\\d{6})')); A.equal((await c('login', { phone, code: code === '000000' ? '111111' : '000000' })).s, 400); A.equal((await c('login', { phone, code })).s, 200); A.equal((await c('login', { phone, code })).s, 400); return c; };
  const db = new DatabaseSync(DB); db.exec('PRAGMA busy_timeout=3000'); t.after(() => db.close());

  A.equal(db.prepare("SELECT v FROM settings WHERE k='cost'").get().v, 5); db.exec("UPDATE settings SET v=10000 WHERE k='cost'");
  const x = client(); A.equal((await x('me')).s, 401); A.equal((await x('admin')).s, 401); A.equal((await x('code', { phone: '771234567' })).s, 400);
  const c = await join('771234567');
  A.equal((await c('code', { phone: '771234567', adult: true })).s, 429);
  A.equal((await c('admin')).s, 401, 'un joueur n’est pas admin');
  A.equal((await c('start', {}, { 'sec-fetch-site': 'cross-site' })).s, 403);

  A.equal((await c('spin', {})).s, 400, 'roue fermée avant une partie');
  const play = async late => {
    let s = await c('start', {}), v; A.ok(!JSON.stringify(s).includes('"ok"'), 'réponse non divulguée');
    for (let i = 0; i < 10; i++) {
      const pick = s.game.a.indexOf(Q[s.game.q]);
      if (i === late) db.exec('UPDATE games SET asked=asked-40000 WHERE done=0');
      const two = await Promise.all([c('answer', { i, pick }), c('answer', { i, pick })]);
      A.deepEqual(two.map(r => r.s).sort(), [200, 409], 'double réponse refusée'); v = two.find(r => r.s === 200);
      A.equal(v.right, i !== late); if (i < 9) s = await c('next', {});
    }
    return v;
  };
  let v = await play(3); A.equal(v.good, 9); A.equal(v.star, false); A.equal(v.me.stars, 0);
  const sp = await Promise.all([1, 2, 3].map(() => c('spin', {}))); A.deepEqual(sp.map(r => r.s).sort(), [200, 400, 400], 'un seul tour par jour');
  const w1 = sp.find(r => r.s === 200), [n, unit] = w1.me.prizes[w1.k]; A.equal(w1.me.stars, 0, 'la roue ne donne pas d’étoile');
  A.equal(w1.me.plays, 2 + (unit === 'sec' ? 0 : +n)); A.equal(w1.me.bonus, unit === 'sec' ? +n : 0);
  v = await play(-1); A.equal(v.star, true); A.equal(v.me.stars, 1); A.equal(v.me.bonus, 0);
  A.equal(db.prepare('SELECT time FROM games WHERE id=2').get().time, 15000 + w1.me.bonus * 1000);
  v = await play(-1); A.equal(v.good, 10); A.equal(v.star, false, 'une étoile par jour'); A.equal(v.me.stars, 1);
  for (let k = v.me.plays; k > 0; k--) { await c('start', {}); db.exec('UPDATE games SET done=1'); }
  A.equal((await c('start', {})).s, 400, 'limite quotidienne');
  A.equal((await c('convert', {})).s, 400, 'pas assez d’étoiles');

  db.exec('UPDATE users SET stars=200000');
  const conv = await Promise.all(Array.from({ length: 15 }, () => c('convert', {})));
  A.equal(conv.filter(r => r.s === 200).length, 10, 'budget de 500 000 FCFA respecté');
  let me = await c('me'); A.equal(me.tokens, 10); A.equal(me.stars, 100000); A.equal(me.remaining, 0);
  for (const n of [0, -1, 1.5, '1', 11]) A.equal((await c('withdraw', { op: 'Wave', n })).s, 400);
  const wd = await Promise.all([1, 2].map(() => c('withdraw', { op: 'Wave', n: 7 }))); A.deepEqual(wd.map(r => r.s).sort(), [200, 400], 'pas de double retrait');
  A.equal((await c('withdraw', { op: 'Orange Money', n: 3 })).tokens, 0);

  const a = client(); A.equal((await a('admin/login', { password: 'faux' })).s, 401);
  const d = await a('admin/login', { password: 'motdepasse-test' }); A.equal(d.withdrawals.length, 2);
  A.equal((await a('admin/withdrawal', { id: 1, paid: true, note: '' })).s, 400);
  A.equal((await a('admin/withdrawal', { id: 1, paid: true, note: 'T123' })).s, 200);
  A.equal((await a('admin/withdrawal', { id: 1, paid: false, note: 'x' })).s, 409);
  const ref = await Promise.all([1, 2].map(() => a('admin/withdrawal', { id: 2, paid: false, note: 'vérif' }))); A.deepEqual(ref.map(r => r.s).sort(), [200, 409]);
  A.equal((await c('me')).tokens, 3);
  A.equal((await a('admin/question', { t: 'Q ?', a: ['a', 'b', 'c', 'd'] })).questions, Object.keys(Q).length + 1);
  await a('admin/block', { id: 1, blocked: true }); A.equal((await c('withdraw', { op: 'Wave', n: 1 })).s, 403);
  const w = await join('761234567'); A.equal((await w('withdraw', { op: 'Orange Money', n: 1 })).s, 400);
  for (let i = 0; i < 5; i++) await x('admin/login', { password: 'faux' }); A.equal((await x('admin/login', { password: 'motdepasse-test' })).s, 429);
  A.ok(!/Error/.test(log), log);
});

test('hébergement : sous-dossier, essai privé et redémarrage', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jeu-')); let p;
  const start = async () => { let log = ''; p = spawn(process.execPath, ['server.js'], { cwd: __dirname, env: { ...process.env, DEV: '', SMS_URL: '', ADMIN_PASSWORD: 'motdepasse-test', BASE_PATH: '/Jetonrapide', TEST_PHONES: '77 123 45 67, +221761234567', PORT: '0', DB_FILE: path.join(dir, 'b.db') } }); p.stdout.on('data', d => log += d); p.stderr.on('data', d => log += d); for (let i = 0; i < 100; i++) { const m = log.match(/port (\d+)/); if (m) return 'http://127.0.0.1:' + m[1]; await new Promise(r => setTimeout(r, 50)); } throw new Error(log); };
  t.after(() => { p.kill(); });
  const post = (b, u, v) => fetch(b + u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(v) });
  let b = await start();
  for (const u of ['/Jetonrapide', '/Jetonrapide/', '/']) A.match(await (await fetch(b + u)).text(), /data-base="\/Jetonrapide\/"[^]*src="\/Jetonrapide\/app\.js"/);
  A.equal((await fetch(b + '/Jetonrapide/app.js')).status, 200);
  A.equal((await post(b, '/Jetonrapide/api/code', { phone: '701234567', adult: true })).status, 403);
  for (const phone of ['771234567', '761234567']) A.equal((await post(b, '/Jetonrapide/api/code', { phone, adult: true })).status, 200);
  const d = await (await post(b, '/Jetonrapide/api/admin/login', { password: 'motdepasse-test' })).json(); A.equal(d.codes.length, 2);
  const end = new Promise(r => p.once('exit', r)); p.kill(); await end; b = await start();
  const r = await post(b, '/Jetonrapide/api/login', { phone: '771234567', code: d.codes.find(c => c.phone === '771234567').code });
  A.equal(r.status, 200, 'le code reste valable après redémarrage'); A.match(r.headers.get('set-cookie'), /Path=\/Jetonrapide; HttpOnly; SameSite=Strict; .*Secure/);
  A.equal((await post(b, '/Jetonrapide/api/code', { phone: '771234567', adult: true })).status, 429, 'la limite SMS aussi');
});
