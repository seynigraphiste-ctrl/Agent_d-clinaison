// Scène 3D de Jeton Rapide : un car rapide sur la corniche. Tout est généré par le code, aucune image à télécharger.
import * as T from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const PAS = 16, FIN = 10 * PAS - 7.5, SOLEIL = new T.Vector3(-0.62, 0.36, 0.5).normalize(), TAU = Math.PI * 2;
// Du plus beau au plus léger. On descend d'un cran quand l'appareil n'arrive pas à suivre.
const NIVEAUX = [
  { dpr: 1.5, msaa: 4, ao: 1, reflet: 1024, pas: 22, ombre: 2048 },
  { dpr: 1, msaa: 2, ao: 1, reflet: 512, pas: 14, ombre: 1024 },
  { dpr: .8, msaa: 0, ao: 1, reflet: 256, pas: 10, ombre: 1024 },
  { dpr: .6, msaa: 0, ao: 0, reflet: 0, pas: 6, ombre: 512 },
];
let graine = 7; const rnd = () => { graine = (graine * 16807) % 2147483647; return graine / 2147483647; }, entre = (a, b) => a + rnd() * (b - a);

// --- Textures PBR procédurales : hauteur -> normal, roughness, displacement, couleur ---
function bruit(n) { const g = Float32Array.from({ length: n * n }, rnd), s = t => t * t * (3 - 2 * t); return (x, y) => { x = ((x * n) % n + n) % n; y = ((y * n) % n + n) % n; const i = x | 0, j = y | 0, u = s(x - i), v = s(y - j), a = (i + 1) % n, b = (j + 1) % n; return (g[j * n + i] * (1 - u) + g[j * n + a] * u) * (1 - v) + (g[b * n + i] * (1 - u) + g[b * n + a] * u) * v; }; }
function fbm(n, o) { const c = Array.from({ length: o }, (_, i) => bruit(n << i)); return (x, y) => c.reduce((s, f, i) => s + f(x, y) / 2 ** (i + 1), 0) / (1 - 1 / 2 ** o); }
function champ(t, f) { const h = new Float32Array(t * t); for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) h[y * t + x] = f(x / t, y / t); return h; }
function texture(t, px, couleur) { const d = new Uint8Array(t * t * 4); for (let i = 0; i < t * t; i++) { const c = px(i); for (let k = 0; k < 3; k++) d[i * 4 + k] = Math.max(0, Math.min(255, c[k] * 255)); d[i * 4 + 3] = 255; } const x = new T.DataTexture(d, t, t); x.wrapS = x.wrapT = T.RepeatWrapping; x.minFilter = T.LinearMipmapLinearFilter; x.magFilter = T.LinearFilter; x.generateMipmaps = true; x.anisotropy = 8; if (couleur) x.colorSpace = T.SRGBColorSpace; x.needsUpdate = true; return x; }
const gris = (t, h) => texture(t, i => [h[i], h[i], h[i]]);
function relief(t, h, force) { return texture(t, i => { const x = i % t, y = i / t | 0, g = (a, b) => h[((b + t) % t) * t + (a + t) % t]; const dx = (g(x - 1, y) - g(x + 1, y)) * force, dy = (g(x, y - 1) - g(x, y + 1)) * force, l = Math.hypot(dx, dy, 1); return [dx / l * .5 + .5, dy / l * .5 + .5, 1 / l * .5 + .5]; }); }
const rep = (m, u, v) => { for (const k of ['map', 'normalMap', 'roughnessMap', 'displacementMap']) if (m[k]) m[k].repeat.set(u, v); return m; };
function toile(w, h, f) { const c = document.createElement('canvas'); c.width = w; c.height = h; f(c.getContext('2d'), w, h); const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; return t; }
const mix3 = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t), lis = (a, b, x) => { x = Math.max(0, Math.min(1, (x - a) / (b - a))); return x * x * (3 - 2 * x); };

const BRUIT = `float h31(vec3 p){p=fract(p*.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}
float n3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z);}`;
const PLEIN = 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,1.,1.);}';
const passe = (u, fragmentShader) => new FullScreenQuad(new T.ShaderMaterial({ uniforms: Object.fromEntries(Object.entries(u).map(([k, v]) => [k, { value: v }])), vertexShader: PLEIN, fragmentShader, depthTest: false, depthWrite: false, toneMapped: false }));

// --- Ciel HDRI : panorama en virgule flottante (soleil bien au-dessus de 1), qui éclaire aussi la scène ---
function ciel(r, scene) {
  const cible = (w, disque) => {
    const rt = new T.WebGLRenderTarget(w, w / 2, { type: T.HalfFloatType, wrapS: T.RepeatWrapping, generateMipmaps: false });
    const q = passe({ S: SOLEIL, disque }, `varying vec2 vUv;uniform vec3 S;uniform float disque;${BRUIT}
      float f(vec3 p){return n3(p)*.5+n3(p*2.1)*.27+n3(p*4.3)*.15+n3(p*9.)*.08;}
      void main(){float a=(vUv.x-.5)*6.2831853,b=(vUv.y-.5)*3.14159265;vec3 d=vec3(cos(b)*cos(a),sin(b),cos(b)*sin(a));
      float s=max(dot(d,S),0.),y=max(d.y,0.);
      vec3 c=mix(vec3(1.1,.74,.48),vec3(.26,.58,1.02),smoothstep(0.,.16,y));c=mix(c,vec3(.09,.24,.62),smoothstep(.15,.85,y));
      c+=vec3(1.,.55,.22)*pow(s,6.)*.7+vec3(1.,.7,.35)*pow(s,60.)*2.5;
      vec3 p=d/(y+.12)*1.1;float n=smoothstep(.5,.78,f(p*vec3(1.,1.,2.)+3.))*smoothstep(.015,.14,y);
      c=mix(c,vec3(1.25,.95,.78)+vec3(1.2,.6,.3)*pow(s,4.)-.25*f(p*3.),n*.8);
      c+=vec3(1.,.82,.55)*smoothstep(.9992,.9997,s)*disque;
      c=mix(c,vec3(.33,.27,.2),smoothstep(0.,-.06,d.y));gl_FragColor=vec4(c,1.);}`);
    r.setRenderTarget(rt); q.render(r); r.setRenderTarget(null); q.material.dispose(); rt.texture.mapping = T.EquirectangularReflectionMapping; return rt;
  };
  const fond = cible(2048, 220), env = cible(512, 0), pm = new T.PMREMGenerator(r);
  scene.background = fond.texture; scene.environment = pm.fromEquirectangular(env.texture).texture; scene.environmentIntensity = .85; env.dispose(); pm.dispose();
}

// --- Feuillage : vent + subsurface scattering (la lumière traverse les feuilles) ---
function feuillage(o, temps, force) {
  const m = new T.MeshStandardMaterial({ side: T.DoubleSide, roughness: .62, envMapIntensity: .7, ...o });
  m.onBeforeCompile = s => {
    s.uniforms.temps = temps;
    s.vertexShader = 'uniform float temps;\n' + s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vec3 ou=vec3(0.);
      #ifdef USE_INSTANCING
      ou=instanceMatrix[3].xyz;
      #endif
      float ve=sin(temps*1.5+ou.x*.35+ou.z)+.5*sin(temps*3.7+ou.x+position.x*2.);transformed.xz+=vec2(1.,.4)*ve*${force};`);
    s.fragmentShader = s.fragmentShader.replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>
      #if NUM_DIR_LIGHTS > 0
      {vec3 L=directionalLights[0].direction;float dos=pow(saturate(dot(geometryViewDir,-normalize(L+normal*.4))),4.)*1.6+saturate(dot(-normal,L))*.75;
      reflectedLight.directDiffuse+=directionalLights[0].color*diffuseColor.rgb*vec3(.95,1.1,.3)*dos*RECIPROCAL_PI;}
      #endif`);
  };
  return m;
}
function geo(pos, idx, col) { const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); if (col) g.setAttribute('color', new T.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals(); return g; }
function palme() {
  const pos = [], idx = [], col = [];
  for (let f = 0; f < 15; f++) {
    const a = f / 15 * TAU + rnd() * .3, L = entre(2.5, 3.3), haut = entre(.25, 1.15), c = Math.cos(a), s = Math.sin(a), N = 44, vert = entre(.75, 1.15);
    const P = t => [L * t * .92, haut * Math.sin(t * 2.1) - 2.1 * t * t * t * t - .5 * t * t];
    for (let i = 1; i < N; i++) for (const cote of [-1, 1]) {
      const t = i / N, [r, y] = P(t), [r2, y2] = P(t + .017), l = 1.0 * Math.sin(Math.PI * Math.min(1, t * .85 + .14)) ** .8, b = pos.length / 3, v = (x, z, yy) => pos.push(x * c - z * s, yy, x * s + z * c);
      v(r, 0, y); v(r2, 0, y2); v(r + .55 * l, cote * l * .62, y - (.38 + rnd() * .16) * l);
      for (const k of [.55, .7, 1]) col.push(.3 * k * vert, .5 * k * vert, .11 * k); idx.push(...(cote > 0 ? [b, b + 2, b + 1] : [b, b + 1, b + 2]));
    }
  }
  return geo(pos, idx, col);
}
function touffe() {
  const pos = [], idx = [], col = [];
  for (let i = 0; i < 11; i++) { const a = rnd() * TAU, r = rnd() * .16, x = Math.cos(a) * r, z = Math.sin(a) * r, h = entre(.16, .46), p = entre(.05, .22), w = .016, b = pos.length / 3, nx = -Math.sin(a) * w, nz = Math.cos(a) * w, dx = Math.cos(a) * p, dz = Math.sin(a) * p; pos.push(x - nx, 0, z - nz, x + nx, 0, z + nz, x + dx * .4 - nx * .7, h * .6, z + dz * .4 - nz * .7, x + dx * .4 + nx * .7, h * .6, z + dz * .4 + nz * .7, x + dx, h, z + dz); const k = entre(.7, 1.2); col.push(...[.45, .45, .8, .8, 1.15].flatMap(v => [.42 * v * k, .48 * v * k, .15 * v])); idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2, b + 2, b + 3, b + 4); }
  return geo(pos, idx, col);
}
// Procedural instancing : des milliers d'objets semés par le code, dessinés en un seul appel.
function semer(scene, g, m, n, place, ombre = true) { const I = new T.InstancedMesh(g, m, n), o = new T.Object3D(); for (let i = 0; i < n; i++) { o.rotation.set(0, rnd() * TAU, 0); o.scale.setScalar(1); place(o, i); o.updateMatrix(); I.setMatrixAt(i, o.matrix); } I.frustumCulled = false; I.castShadow = ombre; I.receiveShadow = true; scene.add(I); return I; }

// --- Le car rapide ---
function car() {
  const G = new T.Group(), L = 2.2, ajoute = (g, m, x = 0, y = 0, z = 0, p = G) => { const o = new T.Mesh(g, m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; p.add(o); return o; };
  const ht = champ(128, fbm(6, 4)), rugo = gris(128, ht.map(v => .3 + v * .4)); rugo.repeat.set(.5, .5);
  const peint = o => new T.MeshPhysicalMaterial({ roughness: .75, roughnessMap: rugo, clearcoat: .7, clearcoatRoughness: .18, ...o });
  const bas = [[-3.2, .5], [-3.2, 1.38], [3.12, 1.38], [3.24, 1.25], [3.24, .5]], haut = [[-3.16, 1.38], [-3.16, 2.62], [-3.0, 2.78], [1.05, 2.78], [1.28, 2.68], [1.95, 1.9], [3.02, 1.66], [3.12, 1.38]];
  // Vitres : reflet du ciel et silhouettes des passagers.
  const dedans = toile(1024, 200, (c, w, h) => { const d = c.createLinearGradient(0, 0, 0, h); d.addColorStop(0, '#8fb4c4'); d.addColorStop(.5, '#4d6873'); d.addColorStop(1, '#1d2a30'); c.fillStyle = d; c.fillRect(0, 0, w, h); c.fillStyle = '#10171b'; for (const [x, k] of [[95, 1], [165, .9], [300, 1.05], [395, .92], [480, 1], [590, .95], [800, 1.05]]) { c.beginPath(); c.ellipse(x, 105, 21 * k, 27 * k, 0, 0, 7); c.fill(); c.beginPath(); c.ellipse(x, 190, 47 * k, 60 * k, 0, 0, 7); c.fill(); } c.fillStyle = '#ffffff30'; for (const x of [40, 330, 620, 860]) { c.beginPath(); c.moveTo(x + 70, 0); c.lineTo(x + 110, 0); c.lineTo(x + 20, h); c.lineTo(x - 20, h); c.fill(); } }); dedans.repeat.set(1 / 4.75, 1 / .8); dedans.offset.set(3.0 / 4.75, -1.69 / .8);
  const corps = (pts, map, c) => { const g = new T.ExtrudeGeometry(new T.Shape(pts.map(p => new T.Vector2(...p))), { depth: L, bevelSize: .05, bevelThickness: .06, bevelSegments: 3 }); g.translate(0, 0, -L / 2); return ajoute(g, [peint({ map }), peint({ color: c })]); };
  const fleur = (c, x, y, r, a, b) => { c.fillStyle = a; for (let i = 0; i < 6; i++) { c.beginPath(); c.arc(x + Math.cos(i * 1.047) * r, y + Math.sin(i * 1.047) * r, r * .62, 0, 7); c.fill(); } c.fillStyle = b; c.beginPath(); c.arc(x, y, r * .6, 0, 7); c.fill(); };
  const tb = toile(2048, 282, (c, w, h) => {
    c.fillStyle = '#0f49ad'; c.fillRect(0, 0, w, h); c.fillStyle = '#fff'; c.fillRect(0, 0, w, 30); c.fillStyle = '#d8291a'; c.fillRect(0, 30, w, 13); c.fillStyle = '#0a2560'; c.fillRect(0, h - 40, w, 40); c.fillStyle = '#ffc61c'; c.fillRect(0, h - 46, w, 6);
    for (const x of [90, 690, 1340]) { for (const [r, f] of [[62, '#ffc61c'], [42, '#d8291a'], [22, '#fff']]) { c.fillStyle = f; c.beginPath(); c.moveTo(x, 140 - r); c.lineTo(x + r, 140); c.lineTo(x, 140 + r); c.lineTo(x - r, 140); c.fill(); } }
    c.font = "112px 'Bowlby One', Impact, sans-serif"; c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineWidth = 14; c.strokeStyle = '#0a2560'; c.strokeText('ALHAMDOU', 1016, 146, 540); c.fillStyle = '#fff'; c.fillText('ALHAMDOU', 1016, 146, 540);
    fleur(c, 1890, 128, 26, '#fff', '#d8291a');
  });
  const th = toile(2048, 456, (c, w, h) => { c.fillStyle = '#ffbf12'; c.fillRect(0, 0, w, h); c.fillStyle = '#d8291a'; c.fillRect(0, 34, w, 10); c.fillStyle = '#148a4b'; c.fillRect(0, 48, w, 7); c.fillStyle = '#fff'; c.fillRect(0, h - 36, w, 8); for (const x of [1560, 1700]) fleur(c, x, 372, 17, '#d8291a', '#fff'); });
  for (const [t, y, h] of [[tb, .5, .88], [th, 1.38, 1.4]]) { t.repeat.set(1 / 6.44, 1 / h); t.offset.set(.5, -y / h); t.wrapS = t.wrapT = T.ClampToEdgeWrapping; }
  corps(bas, tb, '#0f49ad'); corps(haut, th, '#ffbf12');
  const verre = new T.MeshPhysicalMaterial({ map: dedans, roughness: .06, metalness: 0, clearcoat: 1, clearcoatRoughness: .02, envMapIntensity: 1.1 }), noir = new T.MeshStandardMaterial({ color: '#111216', roughness: .85 }), chrome = new T.MeshStandardMaterial({ color: '#d5dae2', roughness: .18, metalness: 1 }), blanc = peint({ color: '#f4f1e8' }), bois = new T.MeshStandardMaterial({ color: '#7a4a2b', roughness: .8 });
  const cote = (s, m, e) => new T.ExtrudeGeometry(s, { depth: e, bevelEnabled: false });
  const vitre = pts => { const c = pts.reduce((a, p) => [a[0] + p[0] / pts.length, a[1] + p[1] / pts.length], [0, 0]), f = k => new T.Shape(pts.map(p => new T.Vector2(c[0] + (p[0] - c[0]) * k, c[1] + (p[1] - c[1]) * k))); for (const s of [1, -1]) { ajoute(cote(f(1.1), 0, .03), blanc, 0, 0, s > 0 ? L / 2 + .05 : -L / 2 - .08); ajoute(cote(f(1), 0, .03), verre, 0, 0, s > 0 ? L / 2 + .065 : -L / 2 - .095); } };
  for (const x of [-2.9, -1.85, -.8]) vitre([[x, 1.72], [x, 2.46], [x + .85, 2.46], [x + .85, 1.72]]); vitre([[.28, 1.72], [.28, 2.46], [1.0, 2.46], [1.55, 1.8], [1.5, 1.72]]);
  const pb = ajoute(new T.BoxGeometry(.04, .88, 1.85), new T.MeshPhysicalMaterial({ color: '#17262e', roughness: .05, clearcoat: 1, envMapIntensity: 1.5 }), 1.68, 2.28); pb.rotation.z = .71;
  ajoute(new T.BoxGeometry(.1, .42, 1.3), noir, 3.28, 1.02); for (let i = 0; i < 4; i++) ajoute(new T.BoxGeometry(.05, .035, 1.25), chrome, 3.34, .88 + i * .1); ajoute(new T.BoxGeometry(.16, .16, 2.35), chrome, 3.38, .58); ajoute(new T.BoxGeometry(.14, .16, 2.35), chrome, -3.32, .58);
  const phare = new T.MeshStandardMaterial({ color: '#fff', emissive: '#ffdf9a', emissiveIntensity: 7 }), feu = new T.MeshStandardMaterial({ color: '#500', emissive: '#ff1a08', emissiveIntensity: 1.5 });
  for (const s of [1, -1]) { const p = ajoute(new T.SphereGeometry(.15, 20, 14), phare, 3.27, 1.08, s * .86); p.scale.x = .6; const c = ajoute(new T.TorusGeometry(.16, .03, 8, 24), chrome, 3.31, 1.08, s * .86); c.rotation.y = Math.PI / 2; ajoute(new T.BoxGeometry(.06, .2, .12), feu, -3.27, 1.05, s * .95); }
  const creux = new T.MeshStandardMaterial({ color: '#050609', roughness: 1, envMapIntensity: .1 }), roues = []; for (const x of [-2.02, 2.02]) for (const s of [1, -1]) {
    const a = ajoute(new T.CylinderGeometry(.545, .545, .03, 40, 1, false), creux, x, .56, s * (L / 2 + .05)); a.rotation.x = Math.PI / 2;
    const r = new T.Group(); r.position.set(x, .47, s * (L / 2 - .02)); G.add(r); roues.push(r); const pn = ajoute(new T.TorusGeometry(.33, .14, 14, 32), noir, 0, 0, s * .1, r); pn.scale.z = 1.1; const j = ajoute(new T.CylinderGeometry(.26, .26, .2, 24), blanc, 0, 0, s * .06, r); j.rotation.x = Math.PI / 2; const k = ajoute(new T.CylinderGeometry(.1, .13, .1, 12), chrome, 0, 0, s * .19, r); k.rotation.x = Math.PI / 2; for (let i = 0; i < 5; i++) ajoute(new T.SphereGeometry(.03, 6, 5), noir, Math.cos(i * 1.2566) * .18, Math.sin(i * 1.2566) * .18, s * .165, r);
  }
  for (const z of [-.9, .9]) { ajoute(new T.BoxGeometry(4, .05, .05), bois, -1, 3.06, z); for (let i = 0; i < 6; i++) ajoute(new T.BoxGeometry(.05, .24, .05), bois, -2.9 + i * .76, 2.94, z); } for (let i = 0; i < 9; i++) ajoute(new T.BoxGeometry(.07, .04, 1.9), bois, -2.9 + i * .475, 2.9, 0);
  for (const [x, z, a, b, c, k] of [[-2.3, .2, 1, .5, 1.1, '#c5301f'], [-1.15, -.15, .9, .38, 1.2, '#1b7a50'], [-1.1, .1, .7, .3, .7, '#e7dfca'], [-.1, .15, .8, .58, .9, '#7d5430']]) ajoute(new T.BoxGeometry(a, b, c), new T.MeshStandardMaterial({ color: k, roughness: .85, normalMap: relief(64, champ(64, fbm(8, 3)), 2) }), x, 2.93 + b / 2 + (k === '#e7dfca' ? .38 : 0), z);
  for (const s of [.3, -.3]) ajoute(new T.BoxGeometry(.04, 2, .04), chrome, -3.36, 1.9, s); for (let i = 0; i < 6; i++) ajoute(new T.BoxGeometry(.04, .04, .6), chrome, -3.36, 1.05 + i * .33, 0);
  const rt = ajoute(new T.BoxGeometry(.05, .3, .18), noir, 1.75, 2.1, L / 2 + .25); rt.rotation.y = .2;
  return { G, roues, feu };
}

function monde(scene, temps, N) {
  const f6 = fbm(6, 5), f4 = fbm(4, 5), f24 = fbm(40, 2), PBR = o => new T.MeshStandardMaterial(o);
  // Flaques : le même masque rend la route lisse et laisse voir le reflet plan.
  const masque = champ(256, (x, y) => lis(.575, .66, f4(x, y))), flaque = gris(256, masque);
  const hr = champ(512, (x, y) => f24(x, y) * .7 + f6(x, y) * .3);
  const route = rep(PBR({ map: texture(512, i => { const v = .2 + hr[i] * .16; return [v * 1.04, v, v * .95]; }, true), normalMap: relief(512, hr, 2.2), roughnessMap: gris(512, hr.map(v => .72 + v * .28)), envMapIntensity: .6 }), 46, 1.7);
  const R = new T.Mesh(new T.PlaneGeometry(330, 9.4).rotateX(-Math.PI / 2), route); R.position.x = 80; R.receiveShadow = true; scene.add(R);
  const ligne = PBR({ color: '#e9e4d6', roughness: .6 }), bande = new T.BoxGeometry(2.6, .012, .16); semer(scene, bande, ligne, 54, (o, i) => { o.rotation.y = 0; o.position.set(-80 + i * 6, .004, 0); }, false);
  for (const z of [-4.25, 4.25]) { const b = new T.Mesh(new T.BoxGeometry(330, .012, .12), ligne); b.position.set(80, .004, z); b.receiveShadow = true; scene.add(b); }
  const hb = champ(256, fbm(16, 4)), beton = rep(PBR({ color: '#c9bda5', normalMap: relief(256, hb, 1.6), roughnessMap: gris(256, hb.map(v => .7 + .3 * v)) }), 90, 1);
  for (const [z, l] of [[-5.5, 1.5], [4.95, .5]]) { const t = new T.Mesh(new T.BoxGeometry(330, .36, l), beton); t.position.set(80, 0, z); t.castShadow = t.receiveShadow = true; scene.add(t); }

  // Displacement map : les dunes sont de vraies bosses, avec les rides du sable dans la normal map.
  const hs = champ(512, (x, y) => f4(x, y) * .86 + (.5 + .5 * Math.sin((y * 34 + f6(x, y) * 2.6) * TAU)) * .035 + f24(x, y) * .03);
  const sable = (u, v, d) => rep(PBR({ map: texture(512, i => mix3([.66, .5, .32], [.9, .76, .54], hs[i]), true), normalMap: relief(512, hs, 7), roughnessMap: gris(512, hs.map(v2 => .8 + .2 * v2)), displacementMap: gris(512, hs), displacementScale: d, envMapIntensity: .75 }), u, v);
  const plage = new T.PlaneGeometry(330, 30, 330, 40).rotateX(-Math.PI / 2), p = plage.attributes.position; for (let i = 0; i < p.count; i++) { const z = p.getZ(i); p.setY(i, -.55 - lis(-6, -15, z) * .0 - Math.max(0, -z - 1) * .115); } plage.computeVertexNormals();
  const S = new T.Mesh(plage, sable(13, 1.2, 1.9)); S.position.set(80, -.5, -21); S.receiveShadow = true; scene.add(S);
  const S2 = new T.Mesh(new T.PlaneGeometry(330, 14, 330, 14).rotateX(-Math.PI / 2), sable(22, 1, .5)); S2.position.set(80, -.2, 12.1); S2.receiveShadow = true; scene.add(S2);

  const hm = champ(256, (x, y) => f6(x, y * 1)), nm = relief(256, hm, 3.2); nm.repeat.set(60, 26); const mer = PBR({ color: '#04828a', emissive: '#014a52', emissiveIntensity: .55, roughness: .24, metalness: .05, normalMap: nm, normalScale: new T.Vector2(.55, .55), envMapIntensity: .8 });
  const M = new T.Mesh(new T.PlaneGeometry(1400, 500).rotateX(-Math.PI / 2), mer); M.position.set(80, -1.75, -274); scene.add(M);
  const te = texture(256, i => { const v = lis(.5, .62, f6(i % 256 / 256, (i / 256 | 0) / 256)) * Math.sin((i / 256 | 0) / 255 * Math.PI); return [v, v, v]; }); te.repeat.set(26, 1); te.wrapT = T.ClampToEdgeWrapping;
  const ecume = [0, 1].map(i => { const e = new T.Mesh(new T.PlaneGeometry(330, 3).rotateX(-Math.PI / 2), PBR({ color: '#fff', alphaMap: te, transparent: true, depthWrite: false, roughness: .9 })); e.position.set(80 + i * 5, -1.72 + i * .01, -28 - i * 4); scene.add(e); return e; });
  const ile = new T.Mesh(new T.SphereGeometry(1, 48, 16, 0, TAU, 0, Math.PI / 2), PBR({ color: '#5d6a4c', roughness: 1, displacementMap: gris(256, hb), displacementScale: .35 })); ile.scale.set(46, 9, 16); ile.position.set(120, -3, -230); scene.add(ile);

  // Palmiers, herbes, cailloux, pirogues
  const courbe = new T.CatmullRomCurve3([[0, -.3, 0], [.12, 1.6, 0], [.45, 3.5, .05], [1, 5.3, .1]].map(v => new T.Vector3(...v))), tronc = new T.TubeGeometry(courbe, 22, .15, 9), ht = champ(128, (x, y) => (x * 14 % 1) * .7 + f24(x, y) * .3);
  const ecorce = rep(PBR({ map: texture(128, i => mix3([.24, .17, .11], [.52, .41, .29], ht[i]), true), normalMap: relief(128, ht, 3), roughness: .95 }), 1, 1); const couronne = palme().translate(1, 5.25, .1);
  const places = Array.from({ length: 46 }, (_, i) => ({ x: -48 + i * 5.1 + entre(-1.6, 1.6), z: i % 3 ? entre(-9.5, -7) : entre(-17, -11), a: entre(-.9, .9), s: entre(.85, 1.3) })), pose = (o, i) => { const q = places[i]; o.position.set(q.x, -.2 + (q.z + 7) * .05, q.z); o.rotation.y = q.a; o.scale.setScalar(q.s); };
  semer(scene, tronc, ecorce, 46, pose); semer(scene, couronne, feuillage({ vertexColors: true }, temps, '.035*max(0.,length(position.xz-vec2(1.,.1)))'), 46, pose);
  // Palmiers derrière la caméra : on ne les voit pas, mais leurs ombres douces glissent sur la route et le car.
  const derriere = (o, i) => { o.position.set(-50 + i * 9.5 + (i * 37 % 5) - 2, 0, 16.5 + (i * 13 % 4)); o.rotation.y = i * 1.7; o.scale.setScalar(1.55 + (i * 7 % 4) * .12); }; semer(scene, tronc, ecorce, 26, derriere); semer(scene, couronne, feuillage({ vertexColors: true }, temps, '.0'), 26, derriere);
  const dense = N < 1 ? 5200 : N < 2 ? 3200 : 1700, herbe = semer(scene, touffe(), feuillage({ vertexColors: true, roughness: .8 }, temps, '.09*position.y'), dense, o => { const pres = rnd() < .62; o.position.set(entre(-55, 225), pres ? .02 : -.02, pres ? 5.35 + rnd() ** 1.6 * 3.2 : entre(-9.5, -6.4)); o.scale.setScalar(entre(.6, pres ? 1.15 : 1.9)); }, false); herbe.layers.set(1);
  const caillou = new T.IcosahedronGeometry(1, 2), cp = caillou.attributes.position; for (let i = 0; i < cp.count; i++) { const v = new T.Vector3().fromBufferAttribute(cp, i), k = .75 + .5 * f6(v.x * .3 + .5, v.y * .3 + v.z * .2 + .5); cp.setXYZ(i, v.x * k, v.y * k * .65, v.z * k); } caillou.computeVertexNormals();
  semer(scene, caillou, PBR({ color: '#8b7459', roughness: .95, normalMap: relief(128, champ(128, fbm(8, 4)), 2.5) }), 420, o => { const pres = rnd() < .5; o.position.set(entre(-55, 225), pres ? .03 : -.3, pres ? entre(5.4, 8.6) : entre(-12, -6.6)); o.scale.setScalar(pres ? entre(.03, .12) : entre(.06, .34)); });
  const coque = new T.Shape(); coque.moveTo(-3.6, 1.25); coque.quadraticCurveTo(0, -.55, 3.9, 1.5); coque.lineTo(3.5, 1.42); coque.quadraticCurveTo(0, .55, -3.3, 1.2); const gp = new T.ExtrudeGeometry(coque, { depth: .8, bevelSize: .14, bevelThickness: .22, bevelSegments: 3, curveSegments: 20 }).translate(0, 0, -.4);
  const peinture = toile(512, 128, (c, w, h) => { ['#f4f1e8', '#d8291a', '#ffc61c', '#148a4b', '#1553b6'].forEach((k, i) => { c.fillStyle = k; c.fillRect(0, i * h / 5, w, h / 5 + 1); }); c.fillStyle = '#fff8'; for (let i = 0; i < 20; i++) c.fillRect(i * 27, 30, 12, 20); }); peinture.wrapS = peinture.wrapT = T.RepeatWrapping; peinture.repeat.set(.13, .55);
  semer(scene, gp, PBR({ map: peinture, roughness: .55 }), 12, (o, i) => { o.position.set(-30 + i * 18 + entre(-3, 3), -.75, entre(-16, -12.5)); o.rotation.set(0, entre(-.5, .5) + (i % 2 ? Math.PI : 0), entre(-.06, .06)); });

  // Bornes de 1 à 10 et arche d'arrivée
  const pierre = PBR({ color: '#f1ebdc', roughness: .7 }), rouge = PBR({ color: '#c92a1c', roughness: .6 }); for (let i = 1; i <= 10; i++) { const x = i * PAS + 3, b = new T.Mesh(new T.BoxGeometry(.55, .62, .2), pierre), c = new T.Mesh(new T.CylinderGeometry(.275, .275, .2, 24, 1, false, -Math.PI / 2, Math.PI).rotateX(Math.PI / 2), rouge); b.position.set(x, .48, -5.3); c.position.set(x, .79, -5.3); c.rotation.z = 0; const n = new T.Mesh(new T.PlaneGeometry(.5, .42), PBR({ map: toile(96, 80, (g, w, h) => { g.fillStyle = '#f1ebdc'; g.fillRect(0, 0, w, h); g.fillStyle = '#0a2560'; g.font = "58px 'Bowlby One', Impact, sans-serif"; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(i, w / 2, h / 2 + 4); }), roughness: .7 })); n.position.set(x, .48, -5.19); b.castShadow = c.castShadow = true; scene.add(b, c, n); }
  const A = new T.Group(), mat = PBR({ color: '#0a2560', roughness: .35, metalness: .4 }); for (const z of [-5, 4.95]) { const m = new T.Mesh(new T.CylinderGeometry(.14, .17, 5.6, 16), mat); m.position.set(0, 2.8, z); A.add(m); }
  const damier = toile(1024, 128, (c, w, h) => { for (let i = 0; i < 32; i++) for (let j = 0; j < 4; j++) { c.fillStyle = (i + j) % 2 ? '#0a2560' : '#fff'; c.fillRect(i * 32, j * 32, 32, 32); } c.fillStyle = '#d8291a'; c.fillRect(300, 0, 424, h); c.fillStyle = '#fff'; c.font = "76px 'Bowlby One', Impact, sans-serif"; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('ARRIVÉE', w / 2, h / 2 + 5, 400); });
  const bn = new T.Mesh(new T.BoxGeometry(.12, 1.25, 9.9), [0, 1, 2, 3, 4, 5].map(i => PBR(i < 2 ? { map: damier, roughness: .6 } : { color: '#0a2560' }))); bn.position.set(0, 4.75, 0); A.add(bn); const fl = toile(128, 128, (c) => { for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { c.fillStyle = (i + j) % 2 ? '#0a2560' : '#fff'; c.fillRect(i * 32, j * 32, 32, 32); } }); for (const z of [-5, 4.95]) { const d = new T.Mesh(new T.PlaneGeometry(1.5, 1.1, 8, 4), PBR({ map: fl, side: T.DoubleSide, roughness: .8 })); d.position.set(-.8, 6.2, z); A.add(d); const h = new T.Mesh(new T.CylinderGeometry(.05, .05, 1.5), mat); h.position.set(-.05, 6.1, z); A.add(h); } A.traverse(o => { o.castShadow = o.receiveShadow = true; }); A.position.x = FIN; scene.add(A);
  return { mer: nm, ecume, flaque };
}
// Planar reflections : la scène est redessinée en miroir sous la route, visible dans les flaques.
function miroir(scene, flaque, taille, aspect) {
  const r = new Reflector(new T.PlaneGeometry(330, 9.2), { textureWidth: taille, textureHeight: Math.max(128, Math.round(taille / Math.min(aspect, 3))), multisample: 0, clipBias: .002, shader: {
    uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null }, masque: { value: flaque } },
    vertexShader: 'uniform mat4 textureMatrix;varying vec4 vR;varying vec3 vW;void main(){vR=textureMatrix*vec4(position,1.);vec4 w=modelMatrix*vec4(position,1.);vW=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}',
    fragmentShader: `uniform sampler2D tDiffuse,masque;varying vec4 vR;varying vec3 vW;void main(){vec2 q=vW.xz/vec2(17.,9.);float m=texture2D(masque,q).r;
      vec2 o=(vec2(texture2D(masque,q*3.).r,texture2D(masque,q*3.+.4).r)-.5)*.012;vec2 u=vR.xy/vR.w+o;vec3 c=vec3(0.);for(int i=-2;i<=2;i++)c+=texture2D(tDiffuse,u+vec2(0.,float(i)*.003)).rgb*.2;
      float f=.2+.8*pow(1.-max(normalize(cameraPosition-vW).y,0.),3.);gl_FragColor=vec4(c*.92,smoothstep(.15,.8,m)*clamp(f,0.,1.)*.92);}` } });
  r.material.transparent = true; r.material.depthWrite = false; r.rotateX(-Math.PI / 2); r.position.set(80, .008, 0); scene.add(r); return r;
}

const MONDE = 'uniform sampler2D tP;uniform mat4 inv;varying vec2 vUv;vec3 monde(vec2 u,float d){vec4 p=inv*vec4(vec3(u,d)*2.-1.,1.);return p.xyz/p.w;}';
const TRAME = 'float trame(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}';
function effets(r, w, h, n) {
  const C = (k, o = {}) => new T.WebGLRenderTarget(Math.max(2, w * k | 0), Math.max(2, h * k | 0), { type: T.HalfFloatType, depthBuffer: false, ...o });
  const scene = C(1, { depthBuffer: true, samples: n.msaa }); scene.depthTexture = new T.DepthTexture(w, h, T.UnsignedIntType);
  const ao = C(.5), brume = C(.5), a = C(1), b = C(1), id = () => new T.Matrix4();
  // Ambient occlusion : les creux et le dessous du car s'assombrissent.
  const qAO = passe({ tP: scene.depthTexture, inv: id(), vp: id(), cam: new T.Vector3(), px: new T.Vector2(1 / w, 1 / h) }, `${MONDE}${TRAME}uniform mat4 vp;uniform vec3 cam;uniform vec2 px;void main(){float d=texture2D(tP,vUv).r;if(d>=1.){gl_FragColor=vec4(1.);return;}vec3 P=monde(vUv,d);
    vec3 dx1=monde(vUv+vec2(px.x,0.),texture2D(tP,vUv+vec2(px.x,0.)).r)-P,dx2=P-monde(vUv-vec2(px.x,0.),texture2D(tP,vUv-vec2(px.x,0.)).r),dy1=monde(vUv+vec2(0.,px.y),texture2D(tP,vUv+vec2(0.,px.y)).r)-P,dy2=P-monde(vUv-vec2(0.,px.y),texture2D(tP,vUv-vec2(0.,px.y)).r);
    vec3 N=normalize(cross(dot(dx1,dx1)<dot(dx2,dx2)?dx1:dx2,dot(dy1,dy1)<dot(dy2,dy2)?dy1:dy2));float prof=distance(cam,P),R=.75,o=0.,t=trame(gl_FragCoord.xy)*6.2831;P+=N*.012*prof*.12;
    for(int i=0;i<14;i++){float f=(float(i)+.5)/14.,a=t+float(i)*2.39996;vec3 s=vec3(cos(a)*sqrt(1.-f*f),sin(a)*sqrt(1.-f*f),f);s*=dot(s,N)<0.?-1.:1.;vec3 Q=P+normalize(s+N*.3)*R*(.1+.9*f*f);vec4 c=vp*vec4(Q,1.);vec2 u=c.xy/c.w*.5+.5;if(u.x<0.||u.x>1.||u.y<0.||u.y>1.)continue;float dq=texture2D(tP,u).r;vec3 W=monde(u,dq);float e=distance(cam,Q)-distance(cam,W);o+=step(.02,e)*smoothstep(R*2.,R*.4,e);}
    gl_FragColor=vec4(vec3(1.-o/14.*1.25),1.);}`);
  // Volumetric fog : on avance le long du rayon ; les ombres coupent la lumière et dessinent des rayons.
  const qB = passe({ tP: scene.depthTexture, inv: id(), cam: new T.Vector3(), S: SOLEIL, tO: null, om: id(), t: 0 }, `#include <packing>
    ${MONDE}${TRAME}${BRUIT}uniform vec3 cam,S;uniform sampler2D tO;uniform mat4 om;uniform float t;void main(){vec3 P=monde(vUv,texture2D(tP,vUv).r),D=P-cam;float L=min(length(D),110.);D=normalize(D);float g=.72,mu=dot(D,S),hg=(1.-g*g)/pow(1.+g*g-2.*g*mu,1.5)*.25,T=1.,x=trame(gl_FragCoord.xy+2.);vec3 c=vec3(0.);
    for(int i=0;i<${n.pas};i++){float a=(float(i)+x)/${n.pas}.;a*=a;float b=(float(i)+1.+x)/${n.pas}.;b=min(b*b,1.);vec3 q=cam+D*L*a;float ds=L*(b-a),e=.0075*exp(-max(q.y+.6,0.)*.42)*(.2+1.5*n3(q*vec3(.16,.35,.16)+vec3(t*.22,0.,t*.07)))+.0003;
      vec4 o=om*vec4(q,1.);o.xyz/=o.w;float l=1.;if(o.x>0.&&o.x<1.&&o.y>0.&&o.y<1.&&o.z<1.)l=step(o.z-.003,unpackRGBAToDepth(texture2D(tO,o.xy)));
      vec3 li=vec3(1.,.66,.36)*9.*hg*l+vec3(.55,.66,.8)*.5;float k=exp(-e*ds);c+=T*(1.-k)*li;T*=k;}gl_FragColor=vec4(c,T);}`);
  const qC = passe({ tC: scene.texture, tA: ao.texture, tB: brume.texture, tP: scene.depthTexture, px: new T.Vector2(2 / w, 2 / h), ao: n.ao }, `varying vec2 vUv;uniform sampler2D tC,tA,tB,tP;uniform vec2 px;uniform float ao;void main(){float d=texture2D(tP,vUv).r,A=0.,W=0.;vec4 B=vec4(0.);for(int x=0;x<4;x++)for(int y=0;y<4;y++){vec2 u=vUv+(vec2(x,y)-1.5)*px;float w=1./(1e-5+abs(texture2D(tP,u).r-d));A+=texture2D(tA,u).r*w;B+=texture2D(tB,u)*w;W+=w;}A/=W;B/=W;vec3 c=min(texture2D(tC,vUv).rgb,vec3(60.));c*=mix(vec3(1.),mix(vec3(.16,.13,.2),vec3(1.),A),ao);gl_FragColor=vec4(c*B.a+B.rgb,1.);}`);
  // Motion blur : vitesse de chaque pixel d'après sa position dans l'image d'avant. Le car, suivi par la caméra, reste net.
  const qM = passe({ tC: a.texture, tP: scene.depthTexture, inv: id(), avant: id(), car: new T.Vector3(), dx: 0, force: 1 }, `${MONDE}${TRAME}uniform sampler2D tC;uniform mat4 avant;uniform vec3 car;uniform float dx,force;void main(){vec3 P=monde(vUv,texture2D(tP,vUv).r);vec3 e=abs(P-car);if(e.x<3.6&&e.y<2.2&&e.z<1.45&&P.y>.06)P.x-=dx;vec4 q=avant*vec4(P,1.);vec2 v=(vUv-(q.xy/q.w*.5+.5))*force;float l=length(v);v*=min(1.,.07/max(l,1e-5));vec3 c=vec3(0.);float x=trame(gl_FragCoord.xy)-.5;for(int i=0;i<11;i++)c+=texture2D(tC,clamp(vUv+v*((float(i)+x)/10.-.5),0.,1.)).rgb;gl_FragColor=vec4(c/11.,1.);}`);
  const bloom = new UnrealBloomPass(new T.Vector2(w, h), .34, .6, 1.25);
  // Tone mapping (ACES) puis color grading : ombres bleutées, lumières chaudes, contraste, vignette.
  const qF = passe({ tC: b.texture, expo: .92 }, `varying vec2 vUv;uniform sampler2D tC;uniform float expo;${TRAME}
    vec3 aces(vec3 v){const mat3 i=mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777),o=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602);v=i*(v*expo/.6);vec3 a=v*(v+.0245786)-.000090537,b=v*(.983729*v+.4329510)+.238081;return clamp(o*(a/b),0.,1.);}
    void main(){vec3 c=aces(texture2D(tC,vUv).rgb);c=mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c));
    float l=dot(c,vec3(.2126,.7152,.0722));c+=mix(vec3(-.008,.004,.016),vec3(.03,.008,-.03),smoothstep(.05,.75,l));c=mix(vec3(l),c,1.16);c=mix(c,c*c*(3.-2.*c),.22);
    vec2 v=vUv-.5;c*=1.-dot(v,v)*.42;gl_FragColor=vec4(c+(trame(gl_FragCoord.xy)-.5)/255.,1.);}`);
  const tout = [scene, ao, brume, a, b];
  return { cible: scene,
    rendre(c) {
      const passer = (q, t) => { r.setRenderTarget(t); q.render(r); };
      for (const q of [qAO, qB, qM]) { q.material.uniforms.inv.value.copy(c.inv); if (q.material.uniforms.cam) q.material.uniforms.cam.value.copy(c.cam); }
      qAO.material.uniforms.vp.value.copy(c.vp); const u = qB.material.uniforms; u.tO.value = c.ombre.map.texture; u.om.value.copy(c.ombre.matrix); u.t.value = c.t;
      if (n.ao) passer(qAO, ao); passer(qB, brume); passer(qC, a); const m = qM.material.uniforms; m.avant.value.copy(c.avant); m.car.value.copy(c.car); m.dx.value = c.dx; m.force.value = c.force; passer(qM, b);
      bloom.render(r, null, b, 0, false); passer(qF, null);
    },
    jeter() { tout.forEach(t => t.dispose()); scene.depthTexture.dispose(); bloom.dispose(); [qAO, qB, qC, qM, qF].forEach(q => { q.material.dispose(); q.dispose(); }); } };
}

/** Démarre la scène dans `boite`. Renvoie { avance(n), arret() }. `echec` est appelé si l'appareil ne suit pas. */
window.scene3d = async (boite, { calme, echec, niveau, fixe }) => {
  await document.fonts?.load("40px 'Bowlby One'").catch(() => { });
  const r = new T.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' }); // lève une erreur sans WebGL 2
  if (!r.extensions.has('EXT_color_buffer_float')) { r.dispose(); throw new Error('3D non disponible'); }
  let N = niveau ?? (matchMedia('(pointer:coarse)').matches ? 1 : 0), w = 0, h = 0, E, Mi, fini = false, visible = true, raf;
  r.toneMapping = T.NoToneMapping; r.shadowMap.enabled = true; r.shadowMap.type = T.PCFSoftShadowMap; // soft shadows
  r.domElement.setAttribute('aria-hidden', 'true'); r.domElement.addEventListener('webglcontextlost', e => { e.preventDefault(); arret(); echec(); });
  const scene = new T.Scene(), cam = new T.PerspectiveCamera(27, 2, .3, 900), temps = { value: 0 }; cam.layers.enable(1); ciel(r, scene);
  const sol = new T.DirectionalLight('#ffd9a8', 4.2); sol.castShadow = true; sol.shadow.camera = new T.OrthographicCamera(-30, 30, 19, -17, 1, 100); sol.shadow.bias = -.0006; sol.shadow.normalBias = .03; sol.shadow.radius = 3; scene.add(sol, sol.target); // directional light : le soleil
  const V = car(), W = monde(scene, temps, N); scene.add(V.G); r.domElement.className = 'toile';
  let but = 0, x = 0, v = 0, acc = 0, avant = null, xa = 0, dernier = 0, rendu = 0, lent = 0, nb = 0, chauffe = 0; const vp = new T.Matrix4(), inv = new T.Matrix4(), centre = new T.Vector3();
  const etroit = () => Math.min(1, Math.max(0, (1.9 - cam.aspect) / .5)); // téléphone : on recule pour voir tout le car
  function taille() {
    const a = boite.clientWidth, b = boite.clientHeight; if (!a || !b) return; const n = NIVEAUX[N], d = Math.min(devicePixelRatio || 1, n.dpr), k = Math.min(1, 1700 / (a * d)); w = Math.max(2, a * d * k | 0); h = Math.max(2, b * d * k | 0);
    r.setPixelRatio(1); r.setSize(w, h, false); cam.aspect = a / b; cam.fov = 27 + 7 * etroit(); cam.updateProjectionMatrix(); E?.jeter(); E = effets(r, w, h, n); if (Mi) { scene.remove(Mi); Mi.dispose(); Mi.geometry.dispose(); Mi = null; } if (n.reflet) Mi = miroir(scene, W.flaque, n.reflet, cam.aspect);
    if (sol.shadow.mapSize.x !== n.ombre) { sol.shadow.mapSize.set(n.ombre, n.ombre); sol.shadow.map?.dispose(); sol.shadow.map = null; } avant = null;
  }
  function image(t, dt) {
    const d = but - x, va = v; if (calme) { x = but; v = 0; } else { v += (Math.max(-20, Math.min(20, d * 2.2)) - v) * Math.min(1, dt * 3.2); x += v * dt; if (Math.abs(d) < .004 && Math.abs(v) < .01) { x = but; v = 0; } }
    acc += ((v - va) / Math.max(dt, .001) - acc) * Math.min(1, dt * 6); temps.value = calme ? 1 : t; const s = temps.value;
    V.G.position.set(x, (calme ? 0 : Math.sin(s * 23) * .006 + Math.sin(x * 1.7) * .018 * Math.min(1, v / 6)), .35); V.G.rotation.z = Math.max(-.035, Math.min(.035, acc * .0022)); V.roues.forEach(o => { o.rotation.z = -x / .47; }); V.feu.emissiveIntensity = acc < -1 ? 9 : 1.5;
    W.mer.offset.set(s * .012, s * .02); W.ecume.forEach((e, i) => { e.position.z = -27.4 - i * 3.4 + Math.sin(s * .55 + i * 2) * .9; e.material.opacity = .55 + .35 * Math.sin(s * .55 + i * 2 + 1); });
    const large = Math.min(1, Math.max(0, (cam.aspect - 1.6) / 3)), cx = x + 1.2 + large * 4.6 - etroit() * .75; cam.position.set(cx + 3.4 + large * 1.2 + Math.sin(s * .13) * .25, 2.05 + Math.sin(s * .17) * .06, 14.2 - large * 1.1); cam.lookAt(cx - .1 - large * .6, 1.95, -1); cam.updateMatrixWorld();
    sol.target.position.set(Math.round((x + 6) * 4) / 4, 0, -2); sol.position.copy(sol.target.position).addScaledVector(SOLEIL, 45);
    r.setRenderTarget(E.cible); r.clear(); r.render(scene, cam); vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); inv.copy(vp).invert();
    E.rendre({ inv, vp, avant: avant || vp, cam: cam.position, ombre: sol.shadow, t: s, car: centre.set(x, 1.7, .35), dx: x - xa, force: calme ? 0 : Math.min(3, 1 / 30 / Math.max(dt, .004)) }); avant = (avant || new T.Matrix4()).copy(vp); xa = x;
  }
  function boucle(ms) {
    if (fini) return; raf = requestAnimationFrame(boucle); const d = ms - dernier; dernier = ms; if (!visible || document.hidden || !w) { chauffe = ms + 1000; lent = nb = 0; return; }
    if (!chauffe) chauffe = ms + 1000; // le temps de compiler les shaders
    if (!fixe && ms > chauffe) {
      nb++; lent += d;
      if (nb >= 45 || lent > 2000) { const moy = lent / nb; nb = lent = 0; if (moy > 31) { N = moy > 120 ? Math.max(N + 1, NIVEAUX.length - 1) : N + 1; if (N >= NIVEAUX.length) { arret(); return echec(); } taille(); chauffe = ms + 1000; } }
    }
    if (Math.abs(v) < .05 && but === x && ms - rendu < 31) return; // à l'arrêt : 30 images par seconde suffisent
    if (calme && x === but && avant) return; image(ms / 1000, Math.min(.05, (ms - rendu) / 1000)); rendu = ms;
  }
  const ro = new ResizeObserver(taille), io = new IntersectionObserver(e => { visible = e[e.length - 1].isIntersecting; });
  function arret() { if (fini) return; fini = true; cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); E?.jeter(); Mi?.dispose(); scene.traverse(o => { o.geometry?.dispose(); [o.material].flat().forEach(m => m?.dispose?.()); }); r.dispose(); r.domElement.remove(); }
  boite.append(r.domElement); taille(); image(0, .016); ro.observe(boite); io.observe(boite); raf = requestAnimationFrame(boucle);
  return { arret, avance: n => { but = n * PAS; }, pose: (n, vit = 0, t = 2) => { fini = true; x = xa = but = n * PAS; v = vit; avant = null; image(t, .016); if (vit) { but += 30; image(t + .03, .03); } } };
};
