'use strict';
const $ = i => document.getElementById(i), BASE = document.documentElement.dataset.base;
$('f').onsubmit = async e => {
  e.preventDefault(); const b = e.submitter; b.disabled = true; $('m').textContent = 'Installation…';
  try {
    const r = await fetch(BASE + 'api/installer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ base: $('base').value, admin: $('adm').value, tel: $('tel').value }) });
    const d = await r.json(); if (!r.ok) throw new Error(d.error); location.href = BASE + 'admin';
  } catch (x) { $('m').textContent = x.message; b.disabled = false; }
};
