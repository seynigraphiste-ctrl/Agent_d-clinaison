'use strict';
// node --test test.js, avec BASE_URL (adresse du jeu) et MYSQL (commande mysql vers une base d'essai VIDE).
const test = require('node:test'), A = require('node:assert/strict'), { execSync } = require('node:child_process');
const Q = Object.fromEntries(require('../app/questions.json').map(q => [q[0], q[1]])), U = process.env.BASE_URL;
const sql = s => execSync(process.env.MYSQL + ' -N', { input: s }).toString().trim();
const client = () => { let ck = ''; return async (u, b, h = {}) => { const r = await fetch(U + '/api/' + u, { method: b ? 'POST' : 'GET', headers: { 'content-type': 'application/json', cookie: ck, ...h }, body: b && JSON.stringify(b) }); const c = r.headers.get('set-cookie'); if (c) { A.match(c, /path=\/Jetonrapide; secure; HttpOnly; SameSite=Strict/i); ck = c.split(';')[0]; } return { s: r.status, ...await r.json() }; }; };
const join = async phone => { const c = client(); A.equal((await c('code', { phone, adult: true })).s, 200); const code = sql(`SELECT plain FROM jr_codes WHERE phone='${phone}'`); A.equal((await c('login', { phone, code: code === '000000' ? '111111' : '000000' })).s, 400); const two = await Promise.all([c('login', { phone, code }), client()('login', { phone, code })]); A.deepEqual(two.map(r => r.s).sort(), [200, 400], 'un code sert une seule fois'); return two[0].s === 200 ? c : null; };
test('fichiers privés et pages', async () => {
  for (const f of ['prive/config.php', 'prive/questions.json', 'prive/config.exemple.php', 'prive/index.html']) A.equal((await fetch(U + '/' + f)).status, 403, f);
  for (const u of ['', '/']) A.match(await (await fetch(U + u)).text(), /data-base="\/Jetonrapide\/"[^]*src="\/Jetonrapide\/app\.js"/);
  A.match(await (await fetch(U + '/admin')).text(), /admin\.js/); A.equal((await fetch(U + '/app.js')).status, 200);
});
test('parcours complet', async () => {
  const x = client(); A.equal((await x('me')).s, 401); A.equal((await x('admin')).s, 401); A.equal((await x('code', { phone: '771234567' })).s, 400); A.equal((await x('code', { phone: '701234567', adult: true })).s, 403);
  A.equal((await x('rules')).cost, 5);
  let c; for (let i = 0; !c; i++) { sql('UPDATE jr_hits SET n=0'); c = await join('771234567'); }
  A.equal((await c('code', { phone: '771234567', adult: true })).s, 429); A.equal((await c('admin')).s, 401); A.equal((await c('start', {}, { 'sec-fetch-site': 'cross-site' })).s, 403);
  A.equal((await c('spin', {})).s, 400, 'roue fermée avant une partie');
  const play = async late => {
    const st = await Promise.all([c('start', {}), c('start', {})]); let s = st[0], v; A.equal(st[1].s, 200); A.equal(sql('SELECT COUNT(*) FROM jr_games WHERE done=0'), '1', 'une seule partie ouverte'); A.ok(!JSON.stringify(s).includes('"ok"'));
    for (let i = 0; i < 10; i++) {
      const pick = s.game.a.indexOf(Q[s.game.q]); if (i === late) sql('UPDATE jr_games SET asked=asked-40000 WHERE done=0');
      const two = await Promise.all([c('answer', { i, pick }), c('answer', { i, pick })]); A.deepEqual(two.map(r => r.s).sort(), [200, 409]); v = two.find(r => r.s === 200);
      A.equal(v.right, i !== late); if (i < 9) s = await c('next', {});
    } return v;
  };
  let v = await play(3); A.equal(v.good, 9); A.equal(v.star, false);
  const sp = await Promise.all([1, 2, 3].map(() => c('spin', {}))); A.deepEqual(sp.map(r => r.s).sort(), [200, 400, 400]);
  const w1 = sp.find(r => r.s === 200), [n, unit] = w1.me.prizes[w1.k]; A.equal(w1.me.stars, 0); A.equal(w1.me.plays, 2 + (unit === 'sec' ? 0 : +n)); A.equal(w1.me.bonus, unit === 'sec' ? +n : 0);
  v = await play(-1); A.equal(v.star, true); A.equal(v.me.stars, 1); A.equal(v.me.bonus, 0);
  v = await play(-1); A.equal(v.star, false); A.equal(v.me.stars, 1);
  for (let k = v.me.plays; k > 0; k--) { await c('start', {}); sql('UPDATE jr_games SET done=1'); }
  A.equal((await c('start', {})).s, 400, 'limite quotidienne'); A.equal((await c('convert', {})).s, 400);
  sql('UPDATE jr_users SET stars=100');
  const conv = await Promise.all(Array.from({ length: 15 }, () => c('convert', {}))); A.equal(conv.filter(r => r.s === 200).length, 10, 'budget respecté');
  const me = await c('me'); A.equal(me.tokens, 10); A.equal(me.stars, 50); A.equal(me.remaining, 0);
  for (const n of [0, -1, 1.5, '1', 11]) A.equal((await c('withdraw', { op: 'Wave', n })).s, 400);
  const wd = await Promise.all([1, 2].map(() => c('withdraw', { op: 'Wave', n: 7 }))); A.deepEqual(wd.map(r => r.s).sort(), [200, 400], 'pas de double retrait');
  A.equal((await c('withdraw', { op: 'Orange Money', n: 3 })).tokens, 0);
  const a = client(); A.equal((await a('admin/login', { password: 'faux' })).s, 401);
  const d = await a('admin/login', { password: 'motdepasse-test' }); A.equal(d.withdrawals.length, 2); A.equal(d.questions, 314); const [i2, i1] = d.withdrawals.map(w => w.id);
  A.equal((await a('admin/withdrawal', { id: i1, paid: true, note: '' })).s, 400); A.equal((await a('admin/withdrawal', { id: i1, paid: true, note: 'T123' })).s, 200); A.equal((await a('admin/withdrawal', { id: i1, paid: false, note: 'x' })).s, 409);
  const ref = await Promise.all([1, 2].map(() => a('admin/withdrawal', { id: i2, paid: false, note: 'vérif é' }))); A.deepEqual(ref.map(r => r.s).sort(), [200, 409]); A.equal((await c('me')).tokens, 3);
  A.equal((await a('admin/question', { t: 'Q ?', a: ['a', 'b', 'c', 'd'] })).questions, 315); A.equal((await a('admin/settings', { budget: 600000, cost: 5, max: 4 })).max, 4); A.equal((await c('me')).remaining, 2);
  await a('admin/block', { id: d.users[0].id, blocked: true }); A.equal((await c('withdraw', { op: 'Wave', n: 1 })).s, 403);
  for (let i = 0; i < 6; i++) await x('admin/login', { password: 'faux' }); A.equal((await x('admin/login', { password: 'motdepasse-test' })).s, 429);
  await a('admin/logout', {}); A.equal((await a('admin')).s, 401);
});
