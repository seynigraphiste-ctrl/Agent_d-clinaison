'use strict';
const $ = i => document.getElementById(i), f = n => n.toLocaleString('fr-FR'), cfa = n => f(n) + ' FCFA', pl = (n, w) => f(n) + ' ' + w + (n > 1 ? 's' : '');
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const BASE = document.documentElement.dataset.base;
let me = null, rules = null, result = null, timer, busy = false, tel = '';
async function api(url, b) {
  const r = await fetch(BASE + 'api/' + url, b ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) } : {}).catch(() => { throw new Error('Connexion perdue. Vérifie ton réseau.'); });
  const d = await r.json().catch(() => ({ error: 'Erreur du serveur. Réessaie.' }));
  if (!r.ok) { if (r.status === 401 && me) { me = null; result = null; draw(); } throw new Error(d.error); }
  return d;
}
// Une seule action à la fois : un double clic n'envoie pas deux demandes.
async function act(msg, fn) { if (busy) return; busy = true; try { await fn(); } catch (e) { if ($(msg)) $(msg).textContent = e.message; } busy = false; }
const M = '<p class="msg" id="m" role="status"></p>';

// Comptes (version PHP) : créer, se connecter, mot de passe oublié.
let F = {};
function compte(vue, par) {
  const ch = (id, lab, att) => `<label>${lab}<input id="k-${id}" ${att} required></label>`;
  const TEL = ch('phone', 'Ton numéro de téléphone', 'type="tel" autocomplete="tel" maxlength="17" placeholder="77 123 45 67"'), MAIL = ch('mail', 'Ton adresse e-mail', 'type="email" autocomplete="email" maxlength="100" placeholder="nom@gmail.com"');
  const MDP = (lab, ac) => ch('pass', lab, `type="password" autocomplete="${ac}" ${ac === 'new-password' ? 'minlength="8"' : ''} maxlength="72"`) + '<label class="check"><input type="checkbox" id="k-voir"><span>Afficher le mot de passe</span></label>';
  const V = {
    creer: ['Créer un compte', `<p>Fais 10 sur 10 pour gagner une étoile. ${pl(rules.cost, 'étoile')} = 1 jeton, soit <b>${cfa(rules.value)}</b>. Jeu gratuit. Jetons encore disponibles : <b>${f(rules.remaining)}</b>.</p>` + ch('nom', 'Ton prénom et ton nom', 'autocomplete="name" maxlength="60"') + TEL + '<p>Tes gains sont envoyés à ce numéro : vérifie-le bien.</p>' + MAIL + MDP('Choisis un mot de passe (8 caractères ou plus)', 'new-password') + '<label class="check"><input id="k-adult" type="checkbox" required><span>J\'ai 18 ans ou plus et j\'accepte le règlement du jeu.</span></label>', 'Créer mon compte'],
    entrer: ['Se connecter', ch('id', 'Téléphone ou e-mail', 'autocomplete="username" maxlength="100"') + MDP('Mot de passe', 'current-password'), 'Se connecter'],
    oubli: ['Mot de passe oublié', '<p>Un code va t\'être envoyé pour confirmer que le compte est à toi.</p>' + TEL + MAIL + MDP('Nouveau mot de passe (8 caractères ou plus)', 'new-password'), 'Recevoir un code'],
    code: ['Entre ton code', `<p>${par === 'essai' ? "Version d'essai : le code n'a pas été envoyé. Il s'affiche dans la page admin." : par === 'mail' ? `Un e-mail a été envoyé à <b>${esc(F.mail)}</b>. Regarde aussi dans les spams.` : `Un SMS a été envoyé au <b>${esc(F.phone)}</b>.`}</p>` + ch('code', 'Code à 6 chiffres', 'inputmode="numeric" autocomplete="one-time-code" maxlength="6"'), 'Valider'],
  }[vue];
  const onglets = vue === 'creer' || vue === 'entrer' ? `<div class="two"><button type="button" data-v="creer" class="${vue === 'creer' ? 'go' : ''}" aria-pressed="${vue === 'creer'}">Créer un compte</button><button type="button" data-v="entrer" class="${vue === 'entrer' ? 'go' : ''}" aria-pressed="${vue === 'entrer'}">Se connecter</button></div>` : '';
  const lien = { entrer: ['oubli', 'Mot de passe oublié ?'], oubli: ['entrer', 'Retour'], code: [F.oubli ? 'oubli' : 'creer', 'Modifier'] }[vue];
  $('panel').innerHTML = `<form class="stack" id="lf">${onglets}<h2>${V[0]}</h2>${V[1]}<div class="row"><button class="go">${V[2]}</button>${lien ? `<button type="button" data-v="${lien[0]}">${lien[1]}</button>` : ''}</div>${M}</form>`;
  for (const k of ['nom', 'phone', 'mail']) if ($('k-' + k)) $('k-' + k).value = F[k] || '';
  if ($('k-voir')) $('k-voir').onchange = e => { $('k-pass').type = e.target.checked ? 'text' : 'password'; };
  $('lf').querySelectorAll('[data-v]').forEach(b => b.onclick = () => { if (!busy) compte(b.dataset.v); });
  const val = k => $('k-' + k).value.trim();
  $('lf').onsubmit = e => { e.preventDefault(); act('m', async () => {
    if (vue === 'entrer') { me = await api('entrer', { id: val('id'), pass: $('k-pass').value }); return draw(); }
    if (vue === 'code') { me = await api('creer', { ...F, code: val('code') }); F = {}; return draw(); }
    F = { nom: vue === 'creer' ? val('nom') : '', phone: val('phone'), mail: val('mail'), pass: $('k-pass').value, oubli: vue === 'oubli' };
    const r = await api('code', { phone: F.phone, mail: F.mail, oubli: F.oubli, adult: true }); compte('code', r.essai ? 'essai' : r.par); $('k-code').focus();
  }); };
}
function login(step) {
  if (rules.comptes) return compte('creer');
  $('panel').innerHTML = step ? `<form class="stack" id="lf"><h2>Entre ton code</h2><p>${step === 'essai' ? "Version d'essai : aucun SMS n'est envoyé. Le code s'affiche dans la page admin." : `Un SMS a été envoyé au ${esc(tel)}.`}</p><label>Code à 6 chiffres<input id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></label><div class="row"><button class="go">Jouer</button><button type="button" id="back">Modifier</button></div>${M}</form>`
    : `<form class="stack" id="lf"><h2>Fais 10 sur 10, gagne une étoile</h2><p>${pl(rules.cost, 'étoile')} = 1 jeton, soit <b>${cfa(rules.value)}</b>. Jeu gratuit. Jetons encore disponibles : <b>${f(rules.remaining)}</b>.</p><label>Ton numéro de téléphone<input id="tel" type="tel" autocomplete="tel" maxlength="17" placeholder="77 123 45 67" required></label><label class="check"><input id="adult" type="checkbox" required><span>J'ai 18 ans ou plus et j'accepte le règlement du jeu.</span></label><div><button class="go">Recevoir mon code</button></div>${M}</form>`;
  if (step) $('back').onclick = () => login(0); else $('tel').value = tel;
  $('lf').onsubmit = e => { e.preventDefault(); act('m', async () => { if (step) { me = await api('login', { phone: tel, code: $('code').value }); draw(); } else { tel = $('tel').value; const r = await api('code', { phone: tel, adult: $('adult').checked }); login(r.essai ? 'essai' : 1); $('code').focus(); } }); };
}
function game() {
  clearInterval(timer);
  const g = me?.game, good = result ? result.good : g ? g.good : 0;
  score = good; s3d?.avance(good);
  $('car').style.left = `calc(3% + (94% - clamp(150px,27vw,240px) - 30px) * ${good / 10})`;
  if (!me) return login(0);
  const P = $('panel');
  if (result?.end) { P.innerHTML = `<h2>${result.good} bonne${result.good > 1 ? 's' : ''} réponse${result.good > 1 ? 's' : ''} sur 10</h2><p>${result.star ? 'Sans-faute : tu gagnes <b>1 étoile</b>.' : result.good === 10 ? 'Sans-faute, mais tu as déjà gagné ton étoile du jour.' : 'Il faut 10 sur 10 pour gagner une étoile.'} Ton total est de ${pl(me.stars, 'étoile')}${me.stars >= me.cost ? ' : tu peux demander un jeton dans ton portefeuille.' : `, encore ${f(me.cost - me.stars)} pour un jeton.`}</p><div><button class="go" id="go">Continuer</button></div>`; $('go').onclick = () => { result = null; game(); }; return; }
  if (!result && (!g || g.ready)) {
    P.innerHTML = `<h2>${g ? 'Ta partie est en cours' : '10 questions pour atteindre l\'arrivée'}</h2><p>${me.starred ? 'Tu as déjà gagné ton étoile du jour : tu peux jouer pour t\'entraîner.' : 'Un sans-faute rapporte <b>1 étoile</b>, une par jour au maximum.'} ${pl(me.cost, 'étoile')} = 1 jeton, soit ${cfa(me.value)}, dans la limite du budget. Tu as ${15 + me.bonus} secondes par question, et le temps continue même si tu quittes la page.</p><div class="row"><b>${pl(me.stars, 'étoile')} · ${pl(me.plays, 'partie')} aujourd'hui</b><button class="go" id="go" ${g || me.plays ? '' : 'disabled'}>${g ? 'Reprendre' : me.plays ? 'Démarrer' : 'Reviens demain'}</button></div>${M}`;
    $('go').onclick = () => act('m', async () => { me = await api('start', {}); game(); }); return;
  }
  const v = result || g;
  P.innerHTML = `<div class="row"><b>Question ${v.i + 1} sur 10</b><b>${v.good} / 10</b></div><div class="bar"><i id="tb"></i></div><h2>${esc(v.q)}</h2><div class="ans">${v.a.map((a, i) => `<button data-i="${i}" ${result ? 'disabled' : ''} class="${result ? a === result.ok ? 'ok' : i === result.pick ? 'ko' : '' : ''}">${esc(a)}</button>`).join('')}</div><div class="row"><p class="msg" id="m" role="status">${result ? result.right ? 'Bonne réponse' : (result.late || result.pick < 0 ? 'Temps écoulé' : 'Raté') + '. Réponse : ' + esc(result.ok) : ''}</p>${result ? `<button class="go" id="next">${result.done ? 'Voir le résultat' : 'Question suivante'}</button>` : ''}</div>`;
  if (result) { $('tb').style.width = '0'; $('next').focus({ preventScroll: true }); $('next').onclick = () => { if (result.done) { result.end = true; return draw(); } act('m', async () => { me = await api('next', {}); result = null; game(); }); }; return; }
  const end = performance.now() + g.left, send = pick => act('m', async () => { const r = await api('answer', { i: g.i, pick }); me = r.me; result = { ...r, pick, i: g.i, q: g.q, a: g.a }; draw(); });
  const tick = () => { const l = end - performance.now(); $('tb').style.width = Math.max(0, l / g.time * 100) + '%'; if (l <= 0) { clearInterval(timer); send(-1); } };
  timer = setInterval(tick, 100); $('tb').style.width = g.left / g.time * 100 + '%';
  P.querySelectorAll('[data-i]').forEach(b => b.onclick = () => send(+b.dataset.i));
}
function wallet() {
  if (!me) return;
  $('w-tok').textContent = f(me.tokens); $('w-val').textContent = `Valeur : ${cfa(me.tokens * me.value)} (1 jeton = ${cfa(me.value)})`;
  $('w-bar').style.width = Math.min(100, me.stars / me.cost * 100) + '%'; $('w-star').textContent = `${pl(me.stars, 'étoile')} sur ${f(me.cost)} pour le prochain jeton. Jetons encore disponibles : ${f(me.remaining)}.`;
  $('convert').disabled = me.stars < me.cost || !me.remaining; $('w-tel').textContent = me.phone + (me.nom ? ` (${me.nom})` : '');
  $('hist').innerHTML = me.withdrawals.map(w => `<li><b>${cfa(w.n * me.value)}</b> via ${esc(w.op)} · ${new Date(w.created).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })}<br>${w.status === 'wait' ? 'En attente de paiement' : w.status === 'paid' ? 'Payé, référence ' + esc(w.note) : 'Refusé, jetons rendus : ' + esc(w.note)}</li>`).join('') || '<li>Aucun retrait pour le moment.</li>';
}
function route() { const h = me && ({ '#portefeuille': 'portefeuille', '#roue-du-jour': 'roue' })[location.hash] || 'jouer'; for (const v of ['jouer', 'roue', 'portefeuille']) $('v-' + v).hidden = v !== h; $('nav').hidden = !me; document.querySelectorAll('nav a').forEach(a => a.hash === (h === 'roue' ? '#roue-du-jour' : '#' + h) ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')); }
function wheel() {
  if (!me) return;
  if (!$('roue').firstChild) dessineRoue($('roue'), me.prizes);
  if (me.tours) $('tours').textContent = `Après ta première partie du jour, tu as ${pl(me.tours, 'essai')} gratuit${me.tours > 1 ? 's' : ''}. Il t'en reste ${f(me.essais)} aujourd'hui.`;
  $('spin').disabled = me.spin !== 'ready'; $('spin').textContent = { ready: 'Tourner la roue', play: "Termine d'abord une partie", done: 'Reviens demain' }[me.spin];
}
function draw() { route(); wallet(); wheel(); game(); }
addEventListener('hashchange', route);
$('spin').onclick = () => act('m-spin', async () => { const r = await api('spin', {}); $('spin').disabled = true; $('m-spin').textContent = ''; await tourneRoue($('roue'), r.k, r.me.prizes.length); me = r.me; $('m-spin').textContent = texteLot(r.me.prizes[r.k]); draw(); });
$('convert').onclick = () => act('m-conv', async () => { me = await api('convert', {}); $('m-conv').textContent = '1 jeton ajouté.'; wallet(); });
$('wd').onsubmit = e => { e.preventDefault(); act('m-wd', async () => { me = await api('withdraw', { op: $('op').value, n: Number($('nb').value) }); $('m-wd').textContent = 'Demande envoyée. Tu verras ici quand elle sera payée.'; wallet(); }); };
$('logout').onclick = () => act('m-wd', async () => { await api('logout', {}); me = result = null; location.hash = ''; draw(); });
$('rules').onclick = () => act('m', async () => { rules = await api('rules'); $('rtxt').innerHTML = [`Le jeu est gratuit et réservé aux personnes de 18 ans ou plus. Un seul compte par personne.`, `Une partie compte 10 questions de 15 secondes. Une partie sans faute, 10 sur 10, rapporte 1 étoile, avec un maximum d'une étoile par jour. Tu as ${pl(rules.max, 'partie')} par jour.`, `La roue offre ${rules.tours > 1 ? `${rules.tours} tours gratuits par jour, après une partie terminée` : 'un tour gratuit par jour, après une partie terminée'}. Elle donne des bonus de jeu : des parties en plus le jour même, ou des secondes en plus pour la partie suivante. Elle ne donne ni étoile ni argent, et chaque part a la même chance de sortir.`, `${pl(rules.cost, 'étoile')} s'échange${rules.cost > 1 ? 'nt' : ''} contre 1 jeton de ${cfa(rules.value)}.`, `Le budget total des gains est de ${cfa(rules.budget)}. Il reste ${pl(rules.remaining, 'jeton')}, attribué${rules.remaining > 1 ? 's' : ''} dans l'ordre des échanges. Une fois le budget épuisé, les étoiles ne peuvent plus être échangées.`, `Chaque retrait est vérifié puis payé sur le numéro du compte. Un compte qui triche peut être suspendu.`, `Nous gardons ${rules.comptes ? 'ton nom, ton numéro, ton adresse e-mail' : 'ton numéro'}, tes parties et tes retraits pour gérer le jeu et les paiements. Nous ne demandons jamais ton code secret Wave ou Orange Money.`].map(t => `<p>${esc(t)}</p>`).join(''); $('dlg').showModal(); });
// Scène 3D : chargée à part, et remplacée par le dessin si l'appareil ne suit pas ou si le joueur la coupe.
let s3d = null, score = 0;
const choix3d = v => { try { return v === undefined ? localStorage.jr3d : localStorage.jr3d = v; } catch { } };
function dessin() { s3d?.arret(); s3d = null; $('scene').classList.remove('trois'); $('trois').textContent = 'Activer la 3D'; }
async function scene() {
  $('trois').textContent = 'Couper la 3D';
  try {
    if (!window.scene3d) await new Promise((ok, non) => { const s = document.createElement('script'); s.src = $('scene').dataset.src; s.onload = ok; s.onerror = non; document.head.append(s); });
    $('scene').classList.add('trois'); const s = await window.scene3d($('scene'), { calme: matchMedia('(prefers-reduced-motion:reduce)').matches, echec: () => { choix3d('non'); dessin(); } });
    if (choix3d() === 'non') return s.arret(); s3d = s; s3d.avance(score);
  } catch { dessin(); }
}
$('trois').hidden = !window.WebGL2RenderingContext;
$('trois').onclick = () => { if (choix3d() === 'non' || !$('scene').classList.contains('trois')) { choix3d('oui'); scene(); } else { choix3d('non'); dessin(); } };
if (window.WebGL2RenderingContext && choix3d() !== 'non' && !(navigator.connection?.saveData && choix3d() !== 'oui')) scene(); else dessin();
$('close').onclick = () => $('dlg').close();
(async () => { try { rules = await api('rules'); } catch (e) { return $('panel').textContent = e.message; } try { me = await api('me'); } catch { } draw(); })();
