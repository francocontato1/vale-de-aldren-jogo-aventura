// Lumes (lembranças de luz), o espírito que acompanha a Lia, vaga-lumes e pólen.
import { THREE, scene, camera, U, clamp, lerp, rand, rr, VLight, angDiff, lerpAng } from './core.js';
import { Director } from './lumecam.js';
import { groundH } from './world/terrain.js';
import { Human } from './actors/human.js';
import { Voice } from './audio.js';
import { LINES, CAST } from './story.js';

function glowTex(inner = 'rgba(255,255,255,1)', mid = 'rgba(255,236,200,0.45)', outer = 'rgba(255,220,170,0)') { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, inner); gr.addColorStop(0.2, mid); gr.addColorStop(1, outer); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; }
export const GLOW = glowTex();

// ---------- figuras da lembrança: luz dourada, translúcida ----------
// night: 0 (dia) a 1 (noite) — de noite as figuras brilham mais para serem lidas no escuro
export function lumeMaterial(night = 0) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffe2b0, emissive: 0xffcf8a, emissiveIntensity: 0.5 + night * 0.55, roughness: 0.75, transparent: true, opacity: 0, depthWrite: false });
  const uFlash = { value: 0 }; m.userData.flash = uFlash;
  m.onBeforeCompile = (s) => {
    s.uniforms.uT = U.time; s.uniforms.uFlash = uFlash;
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uT;\nuniform float uFlash;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
 float fr = pow(1.0 - abs(dot(normalize(vViewPosition), normal)), 2.0);
 totalEmissiveRadiance += vec3(1.0,0.82,0.52) * fr * (1.8 + uFlash * 2.5) + vec3(0.8,0.88,1.0) * uFlash * 0.7;
 float shimmer = 0.95 + 0.05*sin(gl_FragCoord.y*0.05 + uT*1.3);
 diffuseColor.a *= (0.2 + fr*0.75) * shimmer;`);
  };
  m.customProgramCacheKey = () => 'lume2';
  return m;
}
// só profundidade, desenhada logo antes da figura: assim aparece só a superfície da frente (silhueta limpa, sem o
// emaranhado de braço por dentro do corpo), e a figura continua translúcida sobre o mundo
const depthMat = new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true, opacity: 1, depthWrite: true });
function depthTwin(m) { const d = new THREE.SkinnedMesh(m.geometry, depthMat); d.bind(m.skeleton, m.bindMatrix); d.frustumCulled = false; d.castShadow = false; d.receiveShadow = false; d.renderOrder = 4; m.renderOrder = 5; m.parent.add(d); return d; }
const ANIM = { throw: 'throw', sit: 'sit', lie: 'lie', idle: 'idle', idleOld: 'idle', reach: 'interact', kneel: 'kneel', work: 'kneel', run: 'run', walk: 'walk', crouch: 'crouch', talk: 'talk', fold: 'fold', knock: 'interact', pray: 'kneel', jog: 'jog', standUp: 'standUp', sitDown: 'sitDown', yes: 'yes', no: 'no' };
const ONCE = new Set(['throw', 'interact', 'standUp', 'sitDown', 'yes', 'pickup']);
const STILL = new Set(['lie', 'sit', 'kneel', 'crouch']);
const MODEL = { torre: { eco_m: 'eco_old' }, relogios: { eco_m: 'eco_old' } };

// lanternas de papel subindo devagar, balançando
function makeLanterns(spot) {
  const g = new THREE.Group(); const L = []; const cy = groundH(spot.x, spot.z);
  for (let i = 0; i < 16; i++) { const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, color: 0xffb060, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false })); const a = rand() * 6.28, r = rr(1.5, 6); sp.position.set(spot.x + Math.cos(a) * r, cy + rr(0.6, 2), spot.z + Math.sin(a) * r); sp.scale.setScalar(rr(0.45, 0.7)); g.add(sp); L.push({ sp, v: rr(0.25, 0.55), ph: rand() * 6.28, delay: rr(0, 8) }); }
  scene.add(g); let t = 0;
  return { update(dt, fade) { t += dt; for (const l of L) { if (t < l.delay) continue; l.sp.position.y += l.v * dt; l.sp.position.x += Math.sin(t * 0.7 + l.ph) * dt * 0.15; l.sp.material.opacity = fade * Math.min(1, (t - l.delay) / 1.5) * (0.75 + 0.25 * Math.sin(t * 5 + l.ph)) * Math.max(0, 1 - (l.sp.position.y - cy) / 26); } },
    dispose() { scene.remove(g); for (const l of L) l.sp.material.dispose(); } };
}
// chuva em volta da câmera e relâmpagos: cada relâmpago acende as figuras e o lugar por um instante
function makeRain() {
  const n = 900; const pos = new Float32Array(n * 6); const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.LineBasicMaterial({ color: 0xbfd2e6, transparent: true, opacity: 0, depthWrite: false }); const lines = new THREE.LineSegments(geo, mat); lines.frustumCulled = false; scene.add(lines);
  const drops = Array.from({ length: n }, () => [rr(-14, 14), rr(0, 16), rr(-14, 14), rr(16, 22)]); let t = 0, next = 2.2;
  const o = { flash: 0, strike(v = 1) { o.flash = Math.max(o.flash, v); next = rr(4, 8); },
    update(dt, fade) { t += dt; const c = camera.position; for (let i = 0; i < n; i++) { const d = drops[i]; d[1] -= d[3] * dt; if (d[1] < -4) { d[1] = rr(10, 16); d[0] = rr(-14, 14); d[2] = rr(-14, 14); } const x = c.x + d[0], y = c.y + d[1], z = c.z + d[2]; pos.set([x, y, z, x - 0.05, y + 0.55, z - 0.02], i * 6); } geo.attributes.position.needsUpdate = true; mat.opacity = fade * (0.32 + o.flash * 0.4);
      // relâmpago em dois tempos (clarão, quase apaga, clarão menor), como de verdade
      next -= dt; if (next <= 0) { o.flash = 1; o.second = 0.12; next = rr(4.5, 8); } if (o.second !== undefined) { o.second -= dt; if (o.second <= 0) { o.flash = Math.max(o.flash, 0.7); o.second = undefined; } }
      o.flash = Math.max(0, o.flash - dt * 3.2); return o.flash * fade; },
    dispose() { scene.remove(lines); geo.dispose(); mat.dispose(); } };
  return o;
}
// uma pedra de luz quicando na água (o lago): cada toque faz uma onda
function makeSkip(from, dir, hops, env) {
  const g = new THREE.Group(); const core = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), new THREE.MeshBasicMaterial({ color: 0xfff3da, transparent: true })); g.add(core);
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, color: 0xffd9a0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })); glow.scale.setScalar(0.7); g.add(glow); g.position.copy(from); scene.add(g);
  const W = env.water; const pts = []; let p = from.clone(); let step = 3.2; for (let i = 0; i < hops; i++) { p = p.clone().addScaledVector(dir, step); p.y = W + 0.02; pts.push(p); step *= 0.72; }
  const seq = [from, ...pts]; let i = 0, t = 0, f = 1; const durs = seq.slice(1).map((_, k) => k === 0 ? 0.55 : 0.32 * Math.pow(0.86, k));
  const kill = () => { scene.remove(g); glow.material.dispose(); core.material.dispose(); core.geometry.dispose(); };
  return { done: false, kill() { if (!this.done) { this.done = true; kill(); } }, update(dt) {
    if (i >= seq.length - 1) { f -= dt * 1.5; glow.material.opacity = Math.max(0, f); core.material.opacity = Math.max(0, f); g.position.y -= dt * 0.3; if (f <= 0) this.kill(); return; }
    t += dt; const a = seq[i], b = seq[i + 1], k = Math.min(1, t / durs[i]); const h = i === 0 ? 0.9 : 0.35 * Math.pow(0.7, i);
    g.position.lerpVectors(a, b, k); g.position.y = lerp(a.y, b.y, k) + Math.sin(k * Math.PI) * h;
    if (k >= 1) { const sink = env.ground(b.x, b.z) > W - 0.05; if (env.ripple) env.ripple(b.x, b.z, 0.5 + 0.08 * i); if (env.plip) env.plip(b.x, b.z, i + 1); i++; t = 0; if (sink) i = seq.length; }
  } };
}
// uma porta de luz (a porta do Auren no alto da escada): batente e folha que abre
function makeDoor(at, yaw, mat) {
  const g = new THREE.Group(); g.position.copy(at); g.rotation.y = yaw; const bx = (w, h, d, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); g.add(m); return m; };
  bx(0.14, 2.1, 0.18, -0.58, 1.05, 0); bx(0.14, 2.1, 0.18, 0.58, 1.05, 0); bx(1.3, 0.16, 0.2, 0, 2.15, 0);
  const hinge = new THREE.Group(); hinge.position.set(-0.5, 0, 0); g.add(hinge); const leaf = new THREE.Mesh(new THREE.BoxGeometry(1.0, 2.0, 0.06), mat); leaf.position.set(0.5, 1.0, 0); hinge.add(leaf);
  // as tábuas da folha
  for (const x of [0.25, 0.5, 0.75]) { const s = new THREE.Mesh(new THREE.BoxGeometry(0.03, 1.9, 0.08), mat); s.position.set(x, 1.0, 0); hinge.add(s); }
  scene.add(g); let open = 0, want = 0, shake = 0;
  return { g, knock() { shake = 1; }, open() { want = 1; },
    update(dt) { open = lerp(open, want, 1 - Math.exp(-dt * 3)); shake = Math.max(0, shake - dt * 5); hinge.rotation.y = -open * 1.6 + Math.sin(performance.now() / 18) * 0.025 * shake; },
    dispose() { scene.remove(g); g.traverse(o => { if (o.geometry) o.geometry.dispose(); }); } };
}

export class Lume {
  // opts: yaw, at (lugar de cada um), blocked, top, reflect, onPeak, night (0..1), env (o diretor e o chão: ver main.js),
  //       paths (caminhos com nome para os beats), cams (posições de câmera com nome), door ({x,y,z,yaw}), focus (pontos com nome)
  constructor(place, spot, opts, onDone) {
    this.def = place; this.onDone = onDone; this.t = 0; this.fade = 0; this.line = -1; this.done = false; this.ending = false; this.speaking = false; this.lineT = 0;
    this.night = opts.night || 0; this.mat = lumeMaterial(this.night); this.propMat = lumeMaterial(this.night); this.propMat.emissiveIntensity = 0.25; this.figs = []; this.props = []; this.twins = []; this.skips = [];
    this.env = opts.env || null; this.paths = opts.paths || {}; this.focus = opts.focus || {}; this.cams = opts.cams || {};
    this.hgt = (this.env && this.env.height) || ((x, z) => groundH(x, z));
    const yaw0 = opts.yaw ?? 0;
    for (const f of place.figures) {
      const key = f.model || (MODEL[place.id] && MODEL[place.id][f.who]) || f.who; const h = new Human(key);
      for (const m of h.meshes) { m.material = this.mat; m.castShadow = false; m.receiveShadow = false; }
      for (const m of h.meshes.slice()) if (m.isSkinnedMesh && m.visible !== false) this.twins.push(depthTwin(m));
      const c = Math.cos(yaw0), s = Math.sin(yaw0); let x = spot.x + f.dx * c + f.dz * s, z = spot.z - f.dx * s + f.dz * c;
      const at = opts.at && opts.at[f.who];
      if (at) { x = at.x; z = at.z; }
      // nunca dentro de uma pedra, parede ou pilar: procura o lugar livre mais perto
      if (!(at && at.free) && opts.blocked && opts.blocked(x, z, 0.35)) { let best = null; for (let r = 0.3; r < 3.2 && !best; r += 0.25) for (let k = 0; k < 12; k++) { const a = k / 12 * Math.PI * 2, nx = x + Math.cos(a) * r, nz = z + Math.sin(a) * r; if (!opts.blocked(nx, nz, 0.35)) { best = [nx, nz]; break; } } if (best) { x = best[0]; z = best[1]; } }
      let y = at && at.y !== undefined ? at.y : this.hgt(x, z);
      if (f.top && opts.top && !at) { x = opts.top.x; z = opts.top.z; y = opts.top.y; }
      h.root.position.set(x, y + (opts.lift || 0), z); h.root.rotation.y = (at && at.yaw !== undefined) ? at.yaw : yaw0 + (f.yaw || 0);
      const an = ANIM[(at && at.anim) || f.anim] || 'idle'; h.play(an, 0); if (an === 'lie') { h.current.timeScale = 0; h.current.time = 0.02; }
      if (ONCE.has(an)) { h.current.time = h.current.getClip().duration; }
      if (f.speed && h.current) h.current.timeScale = f.speed;
      h.mixer.update(rand() * 2); scene.add(h.root); if (f.hidden) h.root.visible = false;
      this.figs.push({ h, who: f.who, anim: an, base: an, x, y, z, t: rr(0, 3), def: f, face: f.face ?? null, look: f.look || null, vel: new THREE.Vector3(), turning: false });
      // quem senta no chão ganha uma pedra de luz para sentar (faz parte da lembrança)
      if (an === 'sit' && !(f.top && opts.top) && !f.noSeat) { const ry = h.root.rotation.y; const sc = h.root.scale.y; const g = new THREE.IcosahedronGeometry(0.42 * sc, 1); g.scale(1.25, 0.62, 1.0); const rock = new THREE.Mesh(g, this.propMat); rock.position.set(x - Math.sin(ry) * 0.12 * sc, y + 0.2 * sc, z - Math.cos(ry) * 0.12 * sc); rock.rotation.y = ry; scene.add(rock); this.props.push(rock); this.figs[this.figs.length - 1].seat = rock; }
      // quem está deitado ganha uma esteira de luz
      if (an === 'lie' && f.mat) { const ry = h.root.rotation.y; const g = new THREE.BoxGeometry(0.6, 0.025, 1.25); const mt = new THREE.Mesh(g, this.propMat); mt.position.set(x - Math.sin(ry) * 0.15, y + 0.03, z - Math.cos(ry) * 0.15); mt.rotation.y = ry; scene.add(mt); this.props.push(mt); }
    }
    this.yaw0 = yaw0;
    if (opts.door) { this.door = makeDoor(new THREE.Vector3(opts.door.x, opts.door.y, opts.door.z), opts.door.yaw, this.propMat); }
    // lanternas de papel subindo (o círculo) e a tempestade (a escada)
    if (place.lanterns) this.lanterns = makeLanterns(spot); if (place.rain) this.rain = makeRain();
    // poeira de luz em volta
    const n = 90; const geo = new THREE.BufferGeometry(); this.dp = new Float32Array(n * 3); this.ds = Array.from({ length: n }, () => [rr(-3, 3), rr(0, 2.6), rr(-3, 3), rr(0, 6)]); geo.setAttribute('position', new THREE.BufferAttribute(this.dp, 3));
    this.dust = new THREE.Points(geo, new THREE.PointsMaterial({ map: GLOW, size: 0.09, color: 0xffe2b0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false })); this.dust.frustumCulled = false; scene.add(this.dust);
    this.center = new THREE.Vector3(spot.x, groundH(spot.x, spot.z), spot.z);
    this.light = new VLight(0xffd9a8, 0, 12, 1.6, 20); this.light.position.copy(this.center).add(new THREE.Vector3(0, 2.2, 0));
    // luz de recorte que acompanha quem está em cena (de noite, mais forte: é ela que faz as figuras aparecerem no escuro)
    this.key = new VLight(0xffe2b8, 0, 7, 1.5, 21); this.keyPos = this.center.clone().add(new THREE.Vector3(0, 1.6, 0));
    if (this.rain) { this.bolt = new VLight(0xd6e4ff, 0, 60, 1.0, 22); this.bolt.position.copy(this.center).add(new THREE.Vector3(6, 18, 4)); }
    this.sub = document.getElementById('memory'); this.sub.hidden = false; document.getElementById('memTime').textContent = place.time || '';
    document.getElementById('memName').textContent = ''; document.getElementById('memText').textContent = '';
    this.lines = place.lines.slice(); this.reflect = opts.reflect || place.reflect; this.onPeak = opts.onPeak; this.peaked = false;
    Voice.prefetch([...this.lines, this.reflect]);
    this.dir = this.env ? new Director(this, this.env) : null;
    if (this.dir) this.dir.onLine((place.shots && place.shots.open) || 'wide|push', null, null);
  }
  fig(who) { return this.figs.find(o => o.who === who); }
  // o que muda quando uma fala começa: pose nova, andar até um ponto, ir embora, aparecer, virar para alguém, jogar
  beat(f, b) {
    if (b.show) f.h.root.visible = true; if (b.hide) { f.h.root.visible = false; return; }
    if (b.face !== undefined) { f.face = b.face; f.turning = true; } if (b.look !== undefined) f.look = b.look;
    if ((b.path || b.walk || b.leave) && f.seat) f.seat.visible = false;
    if (b.path && this.paths[b.path]) { f.path = { k: this.paths[b.path].map(o => Object.assign({}, o)), i: -1, t: 0 }; f.move = null; this.nextLeg(f); return; }
    const mv = b.walk || b.leave || b.run;
    if (mv) { const c = Math.cos(this.yaw0), s = Math.sin(this.yaw0); const x1 = f.x + mv[0] * c + mv[1] * s, z1 = f.z - mv[0] * s + mv[1] * c; f.move = { x0: f.x, z0: f.z, x1, z1, t: -(b.delay || 0), d: mv[2] || 2, leave: !!b.leave, then: b.anim ? (ANIM[b.anim] || b.anim) : 'idle', gait: b.run ? 'run' : (b.gait || 'walk'), act: b.act ? this.mkAct(f, b) : null }; if (!b.delay) f.h.play(f.move.gait, 0.3); return; }
    if (b.act) { f.act = this.mkAct(f, b); return; }
    if (b.anim) { const an = ANIM[b.anim] || b.anim; f.anim = an; f.base = an; f.h.play(an, b.fade ?? 0.4); if (an === 'lie') { f.h.current.timeScale = 0; f.h.current.time = 0.02; } }
  }
  mkAct(f, b) { const name = ANIM[b.act] || b.act; if (name === 'throw' && this.focus.lake) { f.face = 'lake'; f.turning = true; } return { name, t: -(b.actDelay ?? b.delay ?? 0), started: false, hops: b.hops || 0, released: false, times: b.times || 1, then: ANIM[b.then || (STILL.has(f.base) ? f.base : 'idle')] || 'idle' }; }
  // próximo trecho de um caminho: { x, z, y?, d (s), gait: 'run'|'walk'|'jog' } ou { wait (s), anim, fall: true } ou { hide: true }
  nextLeg(f) {
    const P = f.path; P.i++; P.t = 0; const k = P.k[P.i];
    if (!k) { f.path = null; f.anim = f.base = P.k.then || 'idle'; f.h.play(f.anim, 0.35); return; }
    if (k.hide) { f.h.root.visible = false; f.path = null; return; }
    if (k.show) f.h.root.visible = true;
    if (k.shot && this.dir) this.dir.onLine(k.shot, this.who, this.to); if (k.bolt && this.rain) this.rain.strike(k.bolt);
    if (k.wait !== undefined) { if (k.anim) { const an = ANIM[k.anim] || k.anim; f.h.play(an, k.fade ?? 0.3, k.speed || 1); if (an === 'lie' && k.pose !== undefined) { f.h.current.time = k.pose; f.h.current.timeScale = 0; } f.anim = an; } if (k.door === 'knock' && this.door) this.door.knock(); if (k.door === 'open' && this.door) this.door.open(); if (k.face) { f.face = k.face; f.turning = true; } return; }
    k.x0 = f.x; k.z0 = f.z; k.y0 = f.y; f.anim = 'move'; f.h.play(k.gait || 'run', 0.25, k.speed || 1);
  }
  skip() { Voice.stop(); this.speaking = false; this.lineT = 99; }
  // a quem a fala é dirigida: o que está escrito em `to`, senão quem responde (ou quem falou antes)
  addressee(i, who) {
    const id = this.lines[i]; if (this.def.to && this.def.to[id] !== undefined) return this.def.to[id];
    const sp = (j) => (j >= 0 && j < this.lines.length && LINES[this.lines[j]]) ? LINES[this.lines[j]][0] : null;
    for (const j of [i + 1, i - 1, i + 2, i - 2]) { const w = sp(j); if (w && w !== who && this.figs.some(f => f.who === w && f.h.root.visible)) return w; }
    return null;
  }
  nextLine() {
    this.line++;
    const id = this.line < this.lines.length ? this.lines[this.line] : (this.line === this.lines.length ? this.reflect : null);
    if (!id) { this.ending = true; return; }
    const b = this.def.beats && this.def.beats[id]; if (b) for (const w in b) { if (w === '_door') { if (this.door) { if (b[w].open) this.door.open(); if (b[w].knock) this.door.knock(); } continue; } if (w === '_bolt') { if (this.rain) this.rain.strike(b[w]); continue; } const f = this.fig(w); if (f) this.beat(f, b[w]); }
    const [who, text] = LINES[id]; const isLia = who === 'lia';
    document.getElementById('memName').textContent = isLia ? 'Lia, em pensamento' : (CAST[who] ? CAST[who].name : '');
    document.getElementById('memText').textContent = text; this.sub.classList.toggle('thought', isLia); this.sub.classList.remove('show'); void this.sub.offsetWidth; this.sub.classList.add('show');
    this.speaking = true; this.lineT = 0; this.lineMax = 2.5 + text.length * 0.075; this.who = who; this.to = isLia ? null : this.addressee(this.line, who);
    this.hold = (this.def.holds && this.def.holds[id]) || 0;
    if (isLia) this.fadeOut = true;
    if (this.dir) this.dir.onLine(this.def.shots && this.def.shots[id], who, this.to);
    Voice.say(id, { eco: !isLia, onEnd: () => { this.speaking = false; } });
  }
  // para onde a figura quer olhar com o corpo
  faceTarget(f) {
    const F = f.face; if (F === 'keep') return null;
    if (F !== null && F !== undefined) { const o = this.fig(F); if (o && o !== f) return o.h.root.position; if (this.focus[F]) return this.focus[F]; if (typeof F === 'number') return new THREE.Vector3(f.x + Math.sin(F), f.y, f.z + Math.cos(F)); }
    if (STILL.has(f.anim) || f.anim === 'throw' || f.act) return null;
    const sp = this.who && this.fig(this.who); if (!sp || !sp.h.root.visible) return null;
    if (sp === f) { const t = this.to && this.fig(this.to); return t && t.h.root.visible ? t.h.root.position : null; }
    // quem escuta vira para quem fala só se estiver muito de lado (a cabeça resolve o resto)
    return sp.h.root.position;
  }
  update(dt, lookAt) {
    this.t += dt;
    if (this.fadeOut || this.ending) this.fade = Math.max(0, this.fade - dt / 2.5); else this.fade = Math.min(1, this.fade + dt / 2.0);
    if (this.env && this.env.night) { this.night = this.env.night(); this.mat.emissiveIntensity = 0.5 + this.night * 0.55; }
    this.mat.opacity = this.fade * 0.9; this.propMat.opacity = this.fade * 0.45; this.light.intensity = this.fade * (5 + this.night * 3); this.dust.material.opacity = this.fade * 0.8;
    const lvl = Voice.update();
    for (const f of this.figs) {
      f.t += dt; const speaking = this.speaking && f.who === this.who; f.h.talking = speaking ? Math.max(lvl, 0.25) : 0;
      const px = f.x, pz = f.z;
      if (f.path) { const P = f.path, k = P.k[P.i]; P.t += dt;
        if (k.wait !== undefined) { if (P.t >= k.wait) this.nextLeg(f); }
        else { const kk = Math.min(1, P.t / k.d); f.x = lerp(k.x0, k.x, kk); f.z = lerp(k.z0, k.z, kk); f.y = k.y !== undefined && kk >= 1 ? k.y : this.hgt(f.x, f.z, f.y); f.h.root.position.set(f.x, f.y, f.z); if (Math.hypot(k.x - k.x0, k.z - k.z0) > 0.05) f.h.root.rotation.y = lerpAng(f.h.root.rotation.y, Math.atan2(k.x - k.x0, k.z - k.z0), 1 - Math.exp(-dt * 12)); if (kk >= 1) this.nextLeg(f); } }
      else if (f.move) { const m = f.move; m.t += dt; if (m.t >= 0) { if (m.t - dt < 0) f.h.play(m.gait, 0.3); const k = Math.min(1, m.t / m.d); f.x = lerp(m.x0, m.x1, k); f.z = lerp(m.z0, m.z1, k); f.y = this.hgt(f.x, f.z, f.y); f.h.root.position.set(f.x, f.y, f.z); f.h.root.rotation.y = lerpAng(f.h.root.rotation.y, Math.atan2(m.x1 - m.x0, m.z1 - m.z0), 1 - Math.exp(-dt * 10));
        if (k >= 1) { f.move = null; if (m.leave) f.h.root.visible = false; else { f.anim = f.base = m.then; f.h.play(m.then, 0.4); if (m.act) { m.act.t = Math.min(m.act.t, 0) + 0.0; f.act = m.act; } } } } }
      f.vel.set((f.x - px) / Math.max(dt, 1e-3), 0, (f.z - pz) / Math.max(dt, 1e-3));
      // ações de uma vez só (jogar a pedra, bater na porta): tocam uma vez e voltam para a pose de antes
      if (f.act) { const A = f.act; A.t += dt;
        if (A.t >= 0 && !A.started) { A.started = true; f.h.play(A.name, 0.25); f.anim = A.name; A.dur = f.h.current ? f.h.current.getClip().duration : 1; A.t = 0; }
        if (A.started) {
          if (A.name === 'throw' && A.hops && !A.released && A.t > A.dur * 0.42) { A.released = true; const hand = f.h.handPos ? f.h.handPos('r') : f.h.headPos; const d = this.focus.lake ? this.focus.lake.clone().sub(hand).setY(0).normalize() : new THREE.Vector3(Math.sin(f.h.root.rotation.y), 0, Math.cos(f.h.root.rotation.y)); if (this.env) this.skips.push(makeSkip(hand, d, A.hops, this.env)); }
          if (A.name === 'interact' && this.door && !A.knocked && A.t > A.dur * 0.35) { A.knocked = true; this.door.knock(); }
          if (A.t >= A.dur - 0.05) { A.times--; if (A.times > 0) { f.h.current.reset().play(); A.t = 0; A.knocked = false; } else { f.act = null; f.anim = f.base = A.then; f.h.play(A.then, 0.45); } } } }
      // fala: quem está parado de pé gesticula enquanto fala, e volta a ficar quieto depois
      if (!f.path && !f.move && !f.act && (f.anim === 'idle' || f.anim === 'talk')) { const want = speaking ? 'talk' : 'idle'; if (f.anim !== want) { f.anim = want; f.h.play(want, 0.5); } }
      // virar o corpo para quem interessa (devagar, como gente)
      const moving = !!(f.move || (f.path && f.path.k[f.path.i] && f.path.k[f.path.i].wait === undefined));
      if (!moving) { const tp = this.faceTarget(f); if (tp) { const want = Math.atan2(tp.x - f.x, tp.z - f.z); const d = angDiff(want, f.h.root.rotation.y); if (Math.abs(d) > (f.face !== null && f.face !== undefined ? 0.08 : 0.9)) f.turning = true; if (f.turning) { const st = Math.sign(d) * Math.min(Math.abs(d), dt * 2.4 * clamp(Math.abs(d) * 2, 0.35, 1)); f.h.root.rotation.y += st; if (Math.abs(d) < 0.04) f.turning = false; } } }
      f.h.update(dt);
      // a cabeça: quem fala olha para quem escuta; quem escuta olha para quem fala; quem age olha para o que faz
      let lt = null; const sp = this.fig(this.who);
      if (f.act && this.focus.lake && f.act.name === 'throw') lt = this.focus.lake;
      else if (moving) lt = null;
      else if (sp === f && this.to && this.fig(this.to)) lt = this.fig(this.to).h.headPos;
      else if (f.look && (this.fig(f.look) || this.focus[f.look])) lt = this.fig(f.look) ? this.fig(f.look).h.headPos : this.focus[f.look];
      else if (sp && sp !== f && sp.h.root.visible) lt = sp.h.headPos;
      else { const o = this.figs.find(o => o !== f && o.h.root.visible); lt = o ? o.h.headPos : lookAt; }
      f.h.lookAtPoint(lt, lt ? 0.85 : 0);
    }
    for (const s of this.skips) s.update(dt); this.skips = this.skips.filter(s => !s.done);
    if (this.door) this.door.update(dt);
    for (let i = 0; i < this.ds.length; i++) { const s = this.ds[i]; this.dp[i * 3] = this.center.x + s[0] + Math.sin(this.t * 0.3 + s[3]) * 0.4; this.dp[i * 3 + 1] = this.center.y + ((s[1] + this.t * 0.18) % 2.8); this.dp[i * 3 + 2] = this.center.z + s[2] + Math.cos(this.t * 0.27 + s[3]) * 0.4; }
    this.dust.geometry.attributes.position.needsUpdate = true;
    if (this.lanterns) this.lanterns.update(dt, this.fade);
    let flash = 0; if (this.rain) { flash = this.rain.update(dt, this.fade); this.bolt.intensity = flash * 70; this.light.intensity += flash * 25; }
    this.mat.userData.flash.value = flash;
    // a luz de recorte vai para perto de quem está no quadro (entre a câmera e a pessoa, um pouco acima)
    const subj = (this.dir && this.dir.shot && (this.dir.shot.follow || this.dir.shot.subj)) || this.fig(this.who) || null;
    if (subj && subj.h.root.visible) { const hp = subj.h.headPos; const tc = camera.position.clone().sub(hp); tc.y = 0; tc.normalize(); const want = hp.clone().addScaledVector(tc, 1.1).add(new THREE.Vector3(0, 0.7, 0)); this.keyPos.lerp(want, 1 - Math.exp(-dt * 4)); }
    this.key.position.copy(this.keyPos); this.key.intensity = this.fade * (0.8 + this.night * 3.2);
    // o esboço do caderno é tirado no auge da lembrança, com as figuras bem visíveis
    if (!this.peaked && this.onPeak && this.fade > 0.97 && this.line >= Math.floor(this.lines.length * 0.55)) { this.peaked = true; this.onPeak(); }
    if (this.t > 1.6 && this.line < 0) this.nextLine();
    else if (this.line >= 0 && !this.ending) { this.lineT += dt; if ((!this.speaking && this.lineT > Math.max(1.2, this.hold)) || this.lineT > Math.max(this.lineMax + 3, this.hold + 1)) this.nextLine(); }
    if (this.ending && this.fade <= 0 && !this.done) { this.done = true; this.dispose(); this.onDone && this.onDone(); }
  }
  // a câmera das lembranças (main.js chama no lugar da câmera do jogo)
  camera(dt) { if (!this.dir) return false; this.dir.update(dt); return true; }
  dispose() { for (const f of this.figs) scene.remove(f.h.root); for (const m of this.props) { scene.remove(m); m.geometry.dispose(); } for (const s of this.skips) s.kill(); scene.remove(this.dust); this.light.dispose(); this.key.dispose(); if (this.bolt) this.bolt.dispose(); if (this.door) this.door.dispose(); if (this.lanterns) this.lanterns.dispose(); if (this.rain) this.rain.dispose(); this.sub.classList.remove('show'); this.sub.hidden = true; Voice.stop(); }
}

// ---------- o espírito companheiro (uma luzinha curiosa) ----------
const spiritMat = new THREE.SpriteMaterial({ map: GLOW, color: 0xfff1d6, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
function makeSpirit(size = 1) {
  const g = new THREE.Group(); const halo = new THREE.Sprite(spiritMat.clone()); halo.scale.setScalar(0.8 * size); g.add(halo);
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.05 * size, 10, 8), new THREE.MeshBasicMaterial({ color: 0xfffaf0 })); g.add(core);
  g.userData = { halo, core, ph: rand() * 10 }; return g;
}
export const spirits = { list: [], companion: null };
export function initSpirits() {
  const c = makeSpirit(0.55); scene.add(c); const l = new VLight(0xffe2b8, 0.6, 6, 1.8).attach(c); spirits.companion = { g: c, light: l, pos: new THREE.Vector3(), idleT: 0 };
}
export function addSiteSpirits(center, count = 10, radius = 8, height = 3) { for (let i = 0; i < count; i++) { const s = makeSpirit(rr(0.5, 0.9)); scene.add(s); spirits.list.push({ g: s, c: center.clone(), r: rr(radius * 0.3, radius), h: rr(0.5, height), a: rand() * 6.28, sp: rr(0.1, 0.3) * (rand() < 0.5 ? -1 : 1), born: 0 }); } }
export function updateSpirits(dt, t, player, target, nightF, moving) {
  const C = spirits.companion; if (!C) return;
  const base = new THREE.Vector3(player.x - Math.cos(player.h) * 0.6, player.y + 1.9 + Math.sin(t * 1.7) * 0.12, player.z + Math.sin(player.h) * 0.6);
  if (moving) C.idleT = 0; else C.idleT += dt;
  let goal = base;
  // parada, a luzinha vai mostrar o caminho do próximo lugar e volta
  if (target && C.idleT > 5) { const d = new THREE.Vector3(target.x - player.x, 0, target.z - player.z); const dist = d.length(); if (dist > 8) { d.normalize(); const k = 0.5 - 0.5 * Math.cos(Math.min((C.idleT - 5) / 3, 1) * Math.PI); const swing = Math.sin((C.idleT - 5) * 0.7) * 0.5 + 0.5; goal = base.clone().addScaledVector(d, 5 * k * swing); goal.y = groundH(goal.x, goal.z) + 1.6; } }
  if (C.pos.lengthSq() === 0) C.pos.copy(base);
  C.pos.lerp(goal, 1 - Math.exp(-dt * 2)); C.g.position.copy(C.pos).add(new THREE.Vector3(Math.sin(t * 2.3) * 0.08, Math.sin(t * 3.1) * 0.06, Math.cos(t * 1.9) * 0.08));
  const pulse = 0.85 + 0.15 * Math.sin(t * 3); C.g.userData.halo.material.opacity = (0.12 + nightF * 0.6) * pulse; C.g.userData.core.visible = nightF > 0.15; C.light.intensity = (0.2 + nightF * 1.0) * pulse;
  for (const s of spirits.list) {
    s.born = Math.min(1, s.born + dt * 0.3); s.a += s.sp * dt; const x = s.c.x + Math.cos(s.a) * s.r, z = s.c.z + Math.sin(s.a) * s.r;
    s.g.position.set(x, Math.max(groundH(x, z), s.c.y) + s.h + Math.sin(t * 1.1 + s.a * 3) * 0.3, z);
    s.g.userData.halo.material.opacity = s.born * (0.15 + nightF * 0.7) * (0.7 + 0.3 * Math.sin(t * 2 + s.a * 5));
    s.g.visible = s.g.position.distanceTo(camera.position) < 140;
  }
}

// ---------- pólen dourado de dia, vaga-lumes à noite ----------
export class Motes {
  constructor(n = 260) {
    this.n = n; const geo = new THREE.BufferGeometry(); this.p = new Float32Array(n * 3); geo.setAttribute('position', new THREE.BufferAttribute(this.p, 3));
    this.seed = Array.from({ length: n }, () => [rr(-26, 26), rr(-26, 26), rr(0.3, 4.0), rand() * 10, rand()]);
    this.mat = new THREE.PointsMaterial({ map: GLOW, size: 0.08, color: 0xffe8a8, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.6 });
    this.pts = new THREE.Points(geo, this.mat); this.pts.frustumCulled = false; this.pts.layers.set(1); scene.add(this.pts);
  }
  update(t, px, pz, dayF, nightF, wind) {
    const cx = Math.round(px / 52) * 52, cz = Math.round(pz / 52) * 52;
    for (let i = 0; i < this.n; i++) { const s = this.seed[i]; const x = cx + s[0] + Math.sin(t * 0.21 + s[3]) * 2.5 + wind.x * ((t * 0.3 + s[3]) % 6), z = cz + s[1] + Math.cos(t * 0.17 + s[3] * 1.3) * 2.5 + wind.y * ((t * 0.3 + s[3]) % 6); const blink = nightF > 0.3 ? Math.max(0, Math.sin(t * (0.8 + s[4]) + s[3] * 7)) : 1; this.p[i * 3] = x; this.p[i * 3 + 1] = groundH(x, z) + s[2] * (nightF > 0.3 ? 0.5 : 1) + Math.sin(t * 0.7 + s[3]) * 0.4 - (blink < 0.05 ? 500 : 0); this.p[i * 3 + 2] = z; }
    this.pts.geometry.attributes.position.needsUpdate = true;
    this.mat.color.setRGB(lerp(1.0, 0.8, nightF), lerp(0.92, 1.0, nightF), lerp(0.7, 0.42, nightF)); this.mat.size = lerp(0.06, 0.14, nightF);
    this.mat.opacity = (0.3 * dayF + 0.95 * nightF) * (0.85 + 0.15 * Math.sin(t * 2));
  }
}

// ---------- a Chuva de Lumes: lanternas de luz subindo de todo o vale ----------
export class LumeRain {
  constructor(center, n = 420) {
    const geo = new THREE.BufferGeometry(); this.p = new Float32Array(n * 3); geo.setAttribute('position', new THREE.BufferAttribute(this.p, 3)); this.n = n; this.t = 0;
    this.s = Array.from({ length: n }, () => { const a = rand() * 6.28, r = Math.sqrt(rand()) * 260; const x = center.x + Math.cos(a) * r, z = center.z + Math.sin(a) * r; return [x, groundH(x, z) + rr(0, 2), z, rr(0, 14), rr(0.6, 1.4), rand() * 6]; });
    this.mat = new THREE.PointsMaterial({ map: GLOW, size: 1.1, color: 0xffd9a0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true, fog: false });
    this.pts = new THREE.Points(geo, this.mat); this.pts.frustumCulled = false; scene.add(this.pts);
  }
  update(dt) { this.t += dt; this.mat.opacity = Math.min(1, this.t / 6) * 0.95; for (let i = 0; i < this.n; i++) { const s = this.s[i]; const k = Math.max(0, this.t - s[3]); this.p[i * 3] = s[0] + Math.sin(k * 0.4 + s[5]) * 2; this.p[i * 3 + 1] = s[1] + k * k * 0.12 * s[4] + k * 0.8; this.p[i * 3 + 2] = s[2] + Math.cos(k * 0.35 + s[5]) * 2; } this.pts.geometry.attributes.position.needsUpdate = true; }
}
