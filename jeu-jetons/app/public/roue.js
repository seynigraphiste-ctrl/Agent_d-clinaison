// Roue : 8 parts égales. Le résultat est connu avant l'animation, qui s'arrête dessus.
function dessineRoue(el, lots) {
  const c = ['#ffc61c', '#123f9c', '#ffffff', '#d92b1c'], t = ['#0a2560', '#ffffff', '#0a2560', '#ffffff'], a = 2 * Math.PI / lots.length;
  const p = (x, r) => (Math.sin(x) * r).toFixed(1) + ' ' + (-Math.cos(x) * r).toFixed(1);
  el.innerHTML = `<svg viewBox="-110 -118 220 228" role="img" aria-label="Roue avec les lots ${lots.map(l => l.join(' ')).join(', ')}"><circle r="106" fill="#0a2560"/><g class="disque">${lots.map((n, i) => `<path d="M0 0L${p(i * a, 98)}A98 98 0 0 1 ${p((i + 1) * a, 98)}Z" fill="${c[i % 4]}" stroke="#0a2560" stroke-width="2"/><text transform="rotate(${(i + .5) * 360 / lots.length}) translate(0 -66)" text-anchor="middle" font-size="25" fill="${t[i % 4]}">${n[0]}<tspan x="0" dy="14" font-size="11">${n[1]}</tspan></text>`).join('')}</g><circle r="17" fill="#ffc61c" stroke="#0a2560" stroke-width="6"/><path d="M-13 -117h26L0 -86z" fill="#fff" stroke="#0a2560" stroke-width="4" stroke-linejoin="round"/></svg>`;
}
function tourneRoue(el, k, nb) {
  const d = el.querySelector('.disque'), avant = Number(el.dataset.tour || 0), fin = (Math.floor(avant / 360) + 6) * 360 - (k + .5) * 360 / nb;
  el.dataset.tour = fin; d.style.transform = `rotate(${fin}deg)`;
  return new Promise(r => setTimeout(r, matchMedia('(prefers-reduced-motion:reduce)').matches ? 50 : 4200));
}
function texteLot([n, u]) { return u === 'sec' ? `Bravo, ${n} secondes par question dans ta prochaine partie !` : `Bravo, ${n} ${u} à jouer aujourd'hui !`; }
