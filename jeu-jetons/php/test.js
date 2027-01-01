'use strict';
// node --test test.js, avec BASE_URL (adresse du jeu) et MYSQL (commande mysql vers une base d'essai VIDE).
const test = require('node:test'), A = require('node:assert/strict'), { execSync } = require('node:child_process');
const Q = Object.fromEntries(require('../app/questions.json').map(q => [q[0], q[1]])), U = process.env.BASE_URL;
const sql = s => execSync(process.env.MYSQL + ' -N', { input: s }).toString().trim();
const client = () => { let ck = ''; return async (u, b, h = {}) => { if (['code', 'creer'].includes(u) && !('mail' in b)) b = { ...b, mail: `j${b.phone}@exemple.sn` }; if (u === 'creer') b = { nom: 'Awa Diop', pass: 'motdepasse1', ...b }; const r = await fetch(U + '/api/' + u, { method: b ? 'POST' : 'GET', headers: { 'content-type': 'application/json', cookie: ck, ...h }, body: b && JSON.stringify(b) }); const c = r.headers.get('set-cookie'); if (c) { A.match(c, /path=\/Jetonrapide; secure; HttpOnly; SameSite=Strict/i); ck = c.split(';')[0]; } return { s: r.status, ...await r.json() }; }; };
const join = async (phone, oubli = false) => { const c = client(); A.equal((await c('code', { phone, adult: true, oubli })).s, 200); const code = sql(`SELECT plain FROM jr_codes WHERE phone='${phone}'`); A.equal((await c('creer', { phone, code: code === '000000' ? '111111' : '000000' })).s, 400); const two = await Promise.all([c('creer', { phone, code }), client()('creer', { phone, code })]); A.deepEqual(two.map(r => r.s).sort(), [200, 400], 'un code sert une seule fois'); return two[0].s === 200 ? c : null; };
test('fichiers privés et pages', async () => {
  for (const f of ['prive/config.php', 'prive/questions.json', 'prive/config.exemple.php', 'prive/index.html', 'prive/reglages.json']) A.equal((await fetch(U + '/' + f)).status, 403, f);
  for (const u of ['', '/']) A.match(await (await fetch(U + u)).text(), /data-base="\/Jetonrapide\/"[^]*src="\/Jetonrapide\/app\.js\?v=\d+"/);
  A.match(await (await fetch(U + '/admin')).text(), /admin\.js/); A.equal((await fetch(U + '/app.js')).status, 200);
});
test('parcours complet', async () => {
  const x = client(); A.equal((await x('me')).s, 401); A.equal((await x('admin')).s, 401); A.equal((await x('code', { phone: '771234567' })).s, 400); A.equal((await x('code', { phone: '701234567', adult: true })).s, 403);
  A.equal((await x('rules')).cost, 5);
  let c; for (let i = 0; !c; i++) { sql('UPDATE jr_hits SET n=0'); c = await join('771234567', i > 0); }
  A.equal((await c('code', { phone: '771234567', adult: true, oubli: true })).s, 429); A.equal((await c('admin')).s, 401); A.equal((await c('start', {}, { 'sec-fetch-site': 'cross-site' })).s, 403);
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
  sql("INSERT INTO jr_settings VALUES('tours','1')"); const sp = await Promise.all([1, 2, 3].map(() => c('spin', {}))); A.deepEqual(sp.map(r => r.s).sort(), [200, 400, 400]);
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
// Faux serveur Orange : config.php d'essai doit contenir 'orange_url' => 'http://127.0.0.1:9911'.
// MAILS : fichier où le faux sendmail du serveur d'essai ajoute chaque message.
test('tours de roue réglables', async () => {
  sql("UPDATE jr_hits SET n=0; UPDATE jr_users SET blocked=0, extra=0, bonus=10000; UPDATE jr_ledger SET at=0; UPDATE jr_games SET day='2000-01-01'"); const a = client(); await a('admin/login', { password: 'motdepasse-test' });
  A.equal((await a('admin')).tours, 1); A.equal((await a('admin/settings', { budget: 600000, cost: 5, max: 4, tours: 0 })).s, 400); A.equal((await a('admin/settings', { budget: 600000, cost: 5, max: 4, tours: 2 })).tours, 2); A.equal((await a('admin/settings', { budget: 600000, cost: 5, max: 4 })).tours, 2);
  let c; for (let i = 0; !c; i++) { sql('UPDATE jr_hits SET n=0'); c = await join('771234567', true); }
  const fin = () => sql("INSERT INTO jr_games(user_id,day,qs,time,done) SELECT id,UTC_DATE(),'',15000,1 FROM jr_users WHERE phone='771234567'");
  A.equal((await c('spin', {})).s, 400); fin(); A.equal((await c('me')).essais, 2); A.deepEqual((await Promise.all([1, 2, 3].map(() => c('spin', {})))).map(r => r.s).sort(), [200, 200, 400], 'deux essais'); const m = await c('me'); A.equal(m.spin, 'done'); A.equal(m.bonus, 10); A.equal((await c('spin', {})).s, 400);
});
test('code par e-mail', async () => {
  const fs = require('node:fs'), last = () => { const t = fs.readFileSync(process.env.MAILS, 'utf8'), m = t.slice(t.lastIndexOf('To: ')); return [m, Buffer.from(m.split(/\r?\n\r?\n/)[1], 'base64').toString()]; };
  sql("UPDATE jr_hits SET n=0; UPDATE jr_users SET email=NULL, pass=NULL, blocked=0 WHERE phone='771234567'"); const x = client(), y = client(), P = { phone: '771234567' };
  for (const mail of ['', 'a', 'a+1@gmail.com', 'a@b.sn\nBcc: c@d.sn', 'a@b.sn,c@d.sn', null]) A.equal((await x('code', { ...P, mail, adult: true })).s, 400);
  const r = await x('code', { ...P, mail: 'Awa.Diop@Gmail.com', adult: true }); A.deepEqual([r.par, r.essai], ['mail', false]);
  const [m, txt] = last(); A.match(m, /^To: awadiop@gmail\.com/); A.match(m, /From: Jeton Rapide <no-reply@localhost>/); const code = txt.match(/\d{6}/)[0];
  A.equal((await x('creer', { ...P, mail: 'autre@exemple.sn', code })).s, 400); A.equal((await x('creer', { ...P, mail: 'awadiop@gmail.com', code })).s, 200);
  sql('UPDATE jr_hits SET n=0'); A.equal((await y('code', { ...P, mail: 'voleur@exemple.sn', adult: true })).s, 409, 'numéro lié');
  const a = client(); await a('admin/login', { password: 'motdepasse-test' }); await a('admin/sms', { numeros: ['771234567', '761234567'], nom: '' });
  A.equal((await y('code', { phone: '761234567', mail: 'a.wadiop@googlemail.com', adult: true })).s, 409, 'adresse liée');
  A.equal((await y('admin/mail-test', { mail: 'a@b.sn' })).s, 401); A.equal((await a('admin/mail-test', { mail: 'a@b.sn' })).s, 200); A.match(last()[0], /^To: a@b\.sn/);
  A.equal((await a('admin/ouvrir', { ouvert: true })).sms.ouvert, true); sql("UPDATE jr_hits SET n=0; UPDATE jr_users SET email=NULL WHERE phone='771234567'"); A.equal((await y('code', { ...P, mail: 'voleur@exemple.sn', adult: true })).s, 409, 'ancien compte protégé');
  await a('admin/ouvrir', { ouvert: false }); sql("UPDATE jr_users SET email='j771234567@exemple.sn' WHERE phone='771234567'"); await a('admin/sms', { numeros: ['771234567'], nom: '' });
});
test('comptes et mots de passe', async () => {
  sql('UPDATE jr_hits SET n=0; UPDATE jr_codes SET exp=0'); const c = client(), d = client(), P = { phone: '771234567' }, E = { id: '77 123 45 67', pass: 'motdepasse1' };
  sql("UPDATE jr_users SET pass=NULL WHERE phone='771234567'"); A.equal((await c('entrer', E)).s, 403, 'compte sans mot de passe'); await c('code', { ...P, adult: true }); const code = sql("SELECT plain FROM jr_codes WHERE phone='771234567'");
  A.equal((await c('creer', { ...P, code, pass: 'court' })).s, 400); A.equal((await c('creer', { ...P, code, nom: ' ' })).s, 400); A.equal((await c('creer', { ...P, code })).nom, 'Awa Diop'); A.ok(!JSON.stringify(await c('me')).includes('$2y$'));
  sql('UPDATE jr_hits SET n=0'); A.equal((await d('code', { ...P, adult: true })).s, 409, 'déjà un compte');
  A.equal((await d('entrer', { ...E, pass: 'mauvais-mdp' })).s, 403); A.equal((await d('entrer', { ...E, id: '761234567' })).s, 403); A.equal((await d('entrer', E)).s, 200); A.equal((await client()('entrer', { ...E, id: 'J771234567@exemple.sn' })).s, 200);
  A.equal((await d('code', { ...P, mail: 'voleur@exemple.sn', adult: true, oubli: true })).s, 409); A.equal((await d('code', { phone: '771234567', adult: true, oubli: true })).s, 200);
  const k2 = sql("SELECT plain FROM jr_codes WHERE phone='771234567'"), r2 = await client()('creer', { ...P, code: k2, nom: 'Pirate', pass: 'nouveau-mdp' }); A.equal(r2.nom, 'Awa Diop'); A.equal((await c('me')).s, 401, 'autres appareils déconnectés');
  A.equal((await d('entrer', E)).s, 403); for (let i = 0; i < 8; i++) await d('entrer', E); A.equal((await d('entrer', { ...E, pass: 'nouveau-mdp' })).s, 429);
});
test('SMS Orange et ouverture', async () => {
  const got = []; let fail = false;
  const srv = require('node:http').createServer(async (q, r) => { let b = ''; for await (const x of q) b += x; got.push([q.url, q.headers.authorization, b]); const t = q.url.includes('token'); r.writeHead(t ? (q.headers.authorization === 'Basic ' + cle ? 200 : 401) : fail ? 403 : 201); r.end(JSON.stringify(t ? { access_token: 'T' } : fail ? { requestError: { policyException: { text: 'Solde', variables: ['epuise'] } } } : {})); });
  const cle = Buffer.from('identifiant-essai:secret-essai').toString('base64'); await new Promise(f => srv.listen(9911, '127.0.0.1', f));
  try {
    sql('UPDATE jr_hits SET n=0'); const a = client(), x = client(); await a('admin/login', { password: 'motdepasse-test' });
    for (const u of ['admin/sms', 'admin/sms-test', 'admin/ouvrir']) A.equal((await x(u, { ouvert: true })).s, 401);
    A.equal((await a('admin/sms', { numeros: ['771234567'], id: 'identifiant-essai', secret: '', nom: '' })).s, 400); A.equal((await a('admin/sms', { numeros: [], id: 'identifiant-essai', secret: 'secret-essai' })).s, 400); A.equal((await a('admin/sms', { numeros: ['771234567'], nom: 'é' })).s, 400);
    A.equal((await a('admin/sms', { numeros: ['711234567'], id: 'identifiant-essai', secret: 'secret-essai', nom: '' })).s, 200); A.equal((await a('admin/sms-test', {})).s, 400, 'nom obligatoire'); A.equal((await a('admin/sms', { canal: 'sms', numeros: ['711234567'], nom: '' })).s, 400);
    let d = await a('admin/sms', { numeros: ['771234567', '76 726 62 62'], canal: 'sms', id: 'identifiant-essai', secret: ' secret-essai ', nom: 'JetonRapide' }); A.equal(d.s, 200); A.deepEqual(d.sms, { canal: 'sms', pret: true, nom: 'JetonRapide', numeros: ['771234567', '767266262'], ouvert: false }); A.ok(!/secret-essai/.test(JSON.stringify(d)) && !JSON.stringify(d).includes(cle));
    A.equal((await a('admin/sms-test', {})).s, 200); A.equal((await x('code', { phone: '781112233', adult: true })).s, 403, 'SMS branchés, jeu toujours fermé');
    got.length = 0; A.equal((await x('code', { phone: '767266262', adult: true })).essai, false); const m = JSON.parse(got[1][2]).outboundSMSMessageRequest;
    A.equal(got[1][0], '/smsmessaging/v1/outbound/tel%3A%2B2210000/requests'); A.equal(got[1][1], 'Bearer T'); A.equal(m.address, 'tel:+221767266262'); A.equal(m.senderName, 'JetonRapide');
    const code = m.outboundSMSTextMessage.message.match(/\d{6}/)[0]; A.equal((await x('creer', { phone: '767266262', code })).s, 200);
    fail = true; d = await a('admin/sms-test', {}); A.equal(d.s, 502); A.match(d.error, /403.*Solde epuise/); sql('UPDATE jr_hits SET n=0'); A.equal((await x('code', { phone: '767266262', adult: true, oubli: true })).essai, true, 'essai : code visible dans l’admin');
    A.equal((await a('admin/ouvrir', { ouvert: true })).sms.ouvert, true); A.equal((await x('code', { phone: '781112233', adult: true })).s, 502); fail = false; sql('UPDATE jr_hits SET n=0');
    A.equal((await x('code', { phone: '781112233', adult: true })).s, 200); A.equal(sql("SELECT plain IS NULL FROM jr_codes WHERE phone='781112233'"), '1', 'ouvert : aucun code en clair'); A.equal((await a('admin')).codes, null);
    A.equal((await a('admin/sms', { canal: 'sms', numeros: ['771234567'], id: '', secret: '', nom: 'JetonRapide' })).sms.pret, true); A.equal((await a('admin/ouvrir', { ouvert: false })).sms.ouvert, false); A.equal((await x('code', { phone: '761112233', adult: true })).s, 403);
  } finally { srv.close(); }
});
