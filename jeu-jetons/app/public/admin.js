'use strict';
const $ = i => document.getElementById(i), f = n => n.toLocaleString('fr-FR'), cfa = n => f(n) + ' FCFA';
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';'), dt = t => new Date(t).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });
const BASE = document.documentElement.dataset.base;
let D, ip, busy = false;
async function api(url, b) { const r = await fetch(BASE + 'api/admin' + url, b ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) } : {}); const d = await r.json(); if (!r.ok) { if (r.status === 401) show(false); throw new Error(d.error); } return d; }
const show = on => { $('dash').hidden = $('out').hidden = !on; $('login').hidden = on; };
async function act(fn, ok = '', m = 'm') { if (busy) return; busy = true; try { D = await fn(); draw(); $(m).textContent = ok; } catch (e) { $(m).textContent = e.message; } busy = false; if (m === 'm' && $(m).textContent) $(m).scrollIntoView({ block: 'center' }); }
function draw() {
  show(true); const used = D.issued * D.value, rest = Math.max(0, D.budget - used);
  $('a-left').textContent = cfa(rest); $('a-txt').textContent = `sur ${cfa(D.budget)}. Jetons attribués : ${f(D.issued)}. Jetons encore possibles : ${f(Math.floor(rest / D.value))}.`; $('a-bar').style.width = (D.budget ? Math.min(100, used / D.budget * 100) : 100) + '%';
  const w = D.withdrawals, wait = w.filter(x => x.status === 'wait');
  $('reqs').innerHTML = wait.map(x => `<li class="stack"><p><b>${cfa(x.n * D.value)}</b> via ${esc(x.op)} au <b>${esc(x.phone)}</b>${x.nom ? '<br>' + esc(x.nom) : ''}${x.email ? ' · ' + esc(x.email) : ''}<br>Demandé le ${dt(x.created)} · inscrit le ${dt(x.joined)} · parties : ${x.games}${x.blocked ? ' · <b>compte suspendu</b>' : ''}</p><label>Référence du paiement, ou motif du refus<input id="n${x.id}" maxlength="120"></label><div class="row"><button class="go" data-w="${x.id}" data-p="1">J'ai payé</button><button data-w="${x.id}">Refuser et rendre les jetons</button></div></li>`).join('') || '<li>Aucune demande en attente.</li>';
  $('done').innerHTML = w.filter(x => x.status !== 'wait').map(x => `<li><b>${cfa(x.n * D.value)}</b> via ${esc(x.op)} · ${esc(x.phone)} · ${dt(x.decided)}<br>${x.status === 'paid' ? 'Payé' : 'Refusé'} : ${esc(x.note)}</li>`).join('') || '<li>Rien pour le moment.</li>';
  $('users').innerHTML = D.users.map(u => `<li class="row"><span><b>${esc(u.phone)}</b>${u.nom ? ' · ' + esc(u.nom) : ''}${u.email ? ' · ' + esc(u.email) : ''} · étoiles : ${f(u.stars)} · jetons : ${u.tokens}<br>Parties : ${u.games} · bonnes réponses : ${u.asked ? Math.round(u.good / u.asked * 100) : 0} %</span><button data-u="${u.id}" data-b="${u.blocked ? '' : 1}">${u.blocked ? 'Réactiver' : 'Suspendre'}</button></li>`).join('') || '<li>Aucun joueur pour le moment.</li>';
  ip = D.ip || ip; $('sys').textContent = `Adresse internet vue par le serveur : ${ip}`;
  $('essai').hidden = !D.codes; if (D.codes) $('codes').innerHTML = D.codes.map(c => `<li>${esc(c.phone)} : <b>${esc(c.code)}</b></li>`).join('') || '<li>Aucun code en attente. Demande un code dans le jeu, puis recharge cette page.</li>';
  const S = D.sms; $('sf').hidden = !S;
  if (S) {
    $('s-etat').textContent = `Codes envoyés par ${S.canal === 'sms' ? 'SMS' : 'e-mail'}. Jeu : ${S.ouvert ? 'ouvert à tout le monde' : "réservé aux numéros d'essai"}.`;
    $('s-canal').value = S.canal; canal(); $('s-num').value = S.numeros.join(', '); $('s-nom').value = S.nom; for (const k of ['s-id', 's-cle']) { $(k).value = ''; $(k).placeholder = S.pret ? 'Déjà enregistré. Laisse vide pour le garder.' : ''; }
    $('s-pub').textContent = S.ouvert ? 'Fermer au public' : 'Ouvrir au public'; $('s-ok').checked = false; $('s-ok').parentElement.hidden = S.ouvert;
  }
  for (const k of ['budget', 'cost', 'max', 'tours']) $('c-' + k).value = D[k] ?? 1; $('l-tours').hidden = !D.tours;
  $('qn').textContent = `Le jeu contient ${f(D.questions)} questions. Ajoutes-en régulièrement pour que les joueurs ne les apprennent pas par cœur.`;
}
$('lf').onsubmit = e => { e.preventDefault(); act(async () => { const d = await api('/login', { password: $('pw').value }); $('pw').value = ''; return d; }, '', 'm-l'); };
$('out').onclick = async () => { await api('/logout', {}).catch(() => { }); show(false); };
$('reqs').onclick = e => { const { w, p } = e.target.dataset; if (w) act(() => api('/withdrawal', { id: +w, paid: !!p, note: $('n' + w).value }), 'Retrait mis à jour.'); };
$('users').onclick = e => { const { u, b } = e.target.dataset; if (u) act(() => api('/block', { id: +u, blocked: !!b }), 'Compte mis à jour.'); };
$('cfg').onsubmit = e => { e.preventDefault(); act(() => api('/settings', { budget: +$('c-budget').value, cost: +$('c-cost').value, max: +$('c-max').value, tours: +$('c-tours').value }), 'Règles enregistrées.'); };
function canal() { const s = $('s-canal').value === 'sms'; $('s-sms').hidden = !s; $('s-mail').hidden = s; }
$('s-canal').onchange = canal;
$('s-tm').onclick = () => act(() => api('/mail-test', { mail: $('s-adr').value }), 'E-mail parti. Regarde ta boîte et les spams dans quelques minutes.', 'm-s');
$('sf').onsubmit = e => { e.preventDefault(); act(() => api('/sms', { canal: $('s-canal').value, numeros: $('s-num').value.split(/[,;\n]+/).map(x => x.trim()).filter(Boolean), id: $('s-id').value, secret: $('s-cle').value, nom: $('s-nom').value }), 'Réglages enregistrés.', 'm-s'); };
$('s-test').onclick = () => act(() => api('/sms-test', {}), "SMS accepté par Orange pour le premier numéro d'essai. Regarde ton téléphone.", 'm-s');
$('s-pub').onclick = () => { if (!D.sms.ouvert && !$('s-ok').checked) { $('m-s').textContent = "Coche d'abord la case de confirmation."; return; } act(() => api('/ouvrir', { ouvert: !D.sms.ouvert }), 'Ouverture mise à jour.', 'm-s'); };
$('qf').onsubmit = e => { e.preventDefault(); act(async () => { const d = await api('/question', { t: $('q-t').value, a: [0, 1, 2, 3].map(i => $('q-' + i).value) }); $('qf').reset(); return d; }, 'Question ajoutée.'); };
api('').then(d => { D = d; draw(); }).catch(() => show(false));
