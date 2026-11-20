// O diretor das lembranças: escolhe um plano para cada fala (geral, dois-shot, por cima do ombro, primeiro plano,
// acompanhar alguém correndo) e move a câmera como num filme. Cada plano é testado em várias posições: ganha a que
// mostra o rosto de quem fala, não tem ninguém na frente e não atravessa chão, pedra ou parede.
//
// Um plano é escrito como texto (story.js, campo shots):
//   'wide'              geral, todo mundo que está visível
//   'two:a:b'           os dois no quadro, de lado para a linha entre eles
//   'ots:a:b'           'a' visto por cima do ombro de 'b'
//   'close:a'           primeiro plano do rosto
//   'med:a'             plano médio (da cintura para cima)
//   'group:a,b,c'       só essas pessoas
//   'follow:a'          acompanha 'a' andando ou correndo
//   'cam:nome'          posição fixa preparada pelo lugar (opts.cams), olhando para quem estiver indicado
//   '...|push' '...|pull' '...|slide' '...|rise'  o movimento lento dentro do plano
import { THREE, camera, clamp, lerp } from './core.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const fwdOf = (f) => { const r = f.h.root.rotation.y; return V(Math.sin(r), 0, Math.cos(r)); };

export class Director {
  constructor(lume, env) {
    this.L = lume; this.env = env; this.shot = null; this.t = 0; this.cut = true;
    this.pos = camera.position.clone(); this.look = V(); camera.getWorldDirection(this.look); this.look.multiplyScalar(5).add(this.pos); this.fov = camera.fov;
    this.vel = V(); this.lastKinds = [];
  }
  fig(who) { return this.L.figs.find(f => f.who === who && f.h.root.visible); }
  vis() { return this.L.figs.filter(f => f.h.root.visible); }
  head(f) { const p = f.h.headPos; return p; }
  // altura útil do corpo (deitado, sentado, ajoelhado, em pé)
  tall(f) { const a = f.anim; const s = f.h.root.scale.y; return (a === 'lie' ? 0.35 : a === 'sit' || a === 'kneel' || a === 'crouch' ? 1.1 : 1.75) * s; }
  // a câmera pode ficar aqui?
  okPos(p) {
    const E = this.env; const g = E.ground(p.x, p.z);
    // nunca rente ao chão: o capim e as flores tampariam o quadro
    if (p.y < g + 0.8 || p.y < E.water + 0.35) return false;
    if (p.y < E.top(p.x, p.z) + 0.35) return false;
    if (E.solid(p.x, p.y, p.z, 0.3)) return false;
    for (const f of this.vis()) { if (Math.hypot(p.x - f.x, p.z - f.z) < 0.5 && p.y < f.y + this.tall(f) + 0.3) return false; }
    const pl = E.player && E.player(); if (pl && Math.hypot(p.x - pl.x, p.z - pl.z) < 0.6 && p.y < pl.y + 1.9) return false;
    return true;
  }
  // o caminho da câmera até o ponto está livre? (0..1; ignora quem está na lista)
  clear(a, b, ignore = []) {
    const E = this.env; const n = 14; let bad = 0; const d = b.clone().sub(a); const len = d.length();
    for (let i = 1; i < n; i++) {
      const t = i / n; const q = a.clone().addScaledVector(d, t); const toEnd = len * (1 - t);
      if (q.y < E.ground(q.x, q.z) + 0.1 || (toEnd > 0.5 && (E.solid(q.x, q.y, q.z, 0.05) || q.y < E.top(q.x, q.z) + 0.05))) { bad += 2; continue; }
      if (toEnd < 0.35) continue;
      for (const f of this.vis()) { if (ignore.includes(f)) continue; if (Math.hypot(q.x - f.x, q.z - f.z) < 0.26 * f.h.root.scale.y + 0.08 && q.y > f.y && q.y < f.y + this.tall(f)) { bad += 1; break; } }
      const pl = E.player && E.player(); if (pl && Math.hypot(q.x - pl.x, q.z - pl.z) < 0.32 && q.y > pl.y && q.y < pl.y + 1.7) bad += 1;
    }
    return Math.max(0, 1 - bad / 3);
  }
  // quanto do rosto aparece desta posição (1 = de frente, 0 = de perfil, <0 = de costas)
  faceVis(f, p) {
    const h = this.head(f); const to = p.clone().sub(h); const H = f.h.bones && f.h.bones.Head, fl = f.h.fwdLocal && f.h.fwdLocal.Head;
    // para onde o rosto aponta de verdade (o osso da cabeça): vale para deitado, ajoelhado, virado
    if (H && fl) { const q = new THREE.Quaternion(); H.getWorldQuaternion(q); const fd = fl.clone().applyQuaternion(q).normalize(); if (f.anim !== 'lie') { fd.y = 0; fd.normalize(); to.y = 0; } return fd.dot(to.normalize()); }
    to.y = 0; to.normalize(); return fwdOf(f).dot(to);
  }
  parse(spec) {
    const [main, move] = String(spec).split('|'); const [kind, a, b] = main.split(':');
    return { kind, a, b, move: move || null };
  }
  // escolhe o plano da fala
  onLine(spec, who, to) {
    let s = this.parse(spec || 'auto');
    if (s.kind === 'auto') s = this.parse(this.auto(who, to));
    const shot = this.compose(s, who, to) || this.compose(this.parse('wide'), who, to);
    if (!shot) return;
    shot.spec = s; shot.t = 0; this.safe = null; if (shot.subj && shot.subj.h) shot.head0 = this.head(shot.subj); shot.dy = 0;
    // corte ou deslize: perto e no mesmo eixo, a câmera desliza; longe, corta (como na montagem de um filme)
    const dPos = shot.pos.distanceTo(this.pos); const a0 = this.look.clone().sub(this.pos).normalize(), a1 = shot.look.clone().sub(shot.pos).normalize();
    const ang = Math.acos(clamp(a0.dot(a1), -1, 1));
    this.glide = !this.cut && this.shot && dPos < 3.2 && ang < 0.6;
    if (!this.glide) { this.pos.copy(shot.pos); this.look.copy(shot.look); this.fov = shot.fov; this.vel.set(0, 0, 0); }
    if (window.__dirLog) console.log('[dbg] shot', JSON.stringify(spec), s.kind, s.a || who, s.b || to || '', this.glide ? 'glide' : 'cut', shot.pos.toArray().map(v => v.toFixed(1)).join(','));
    this.shot = shot; this.cut = false; this.lastKinds.push(s.kind); if (this.lastKinds.length > 4) this.lastKinds.shift();
  }
  // plano automático: abre geral, conversa em dois-shot e contraplano, pensamento da Lia volta para o geral
  auto(who, to) {
    const L = this.L; if (L.line === 0) return 'wide|push';
    if (who === 'lia') return 'wide|rise';
    const sp = this.fig(who); if (!sp) return 'wide';
    const tf = to && this.fig(to);
    const last = this.lastKinds[this.lastKinds.length - 1];
    if (!tf) return last === 'med' ? 'close:' + who : 'med:' + who;
    if (last === 'two') return 'ots:' + who + ':' + to;
    if (last === 'ots') return 'two:' + who + ':' + to;
    return 'two:' + who + ':' + to;
  }
  // monta o plano: gera posições candidatas e fica com a melhor
  compose(s, who, to) {
    const A = s.a ? this.fig(s.a) : this.fig(who); const B = s.b ? this.fig(s.b) : (to ? this.fig(to) : null);
    const cands = []; const add = (pos, look, fov, subj, sec, ignore = []) => cands.push({ pos, look, fov, subj, sec, ignore });
    const pref = this.env.front ? this.env.front() : null; // de que lado está a plateia (a Lia)
    if (s.kind === 'cam' && this.L.cams && this.L.cams[s.a]) { const c = this.L.cams[s.a]; const tgt = s.b ? this.fig(s.b) : null; const look = tgt ? this.head(tgt).add(V(0, -0.2, 0)) : c.look.clone(); const cp = c.pos.clone(); for (let k = 0; k < 16 && !this.okPos(cp); k++) cp.y += 0.3; return { pos: cp, look, fov: c.fov || 40, subj: tgt, track: !!tgt, move: s.move }; }
    if (s.kind === 'close' || s.kind === 'med') {
      if (!A) return null; const h = this.head(A); const f = fwdOf(A); const base = Math.atan2(f.x, f.z);
      const close = s.kind === 'close'; const kid = A.h.root.scale.y < 0.7; const low = A.anim === 'lie';
      const dists = close ? (low ? [1.0, 1.3, 1.6] : [1.35, 1.6, 1.9]) : (low ? [1.8, 2.3] : [2.5, 2.9, 3.4]); const ups = low ? [0.95, 1.3] : close ? [0.04, 0.2] : [0.18, 0.45];
      const offs = low ? [0, 0.5, -0.5, 1.0, -1.0, 1.6, -1.6, 2.2, -2.2, 2.8, -2.8, 3.14] : [0.42, -0.42, 0.7, -0.7, 0.18, -0.18, 1.0, -1.0, 1.3, -1.3];
      for (const off of offs) for (const d of dists) for (const up of ups) {
        const a = base + off; const p = V(h.x + Math.sin(a) * d, h.y + up + (kid ? 0.05 : 0), h.z + Math.cos(a) * d);
        const look = h.clone().add(V(0, low ? 0 : close ? -0.04 : -0.28 * A.h.root.scale.y, 0));
        add(p, look, close ? 30 : 36, A, B);
      }
    } else if (s.kind === 'two' || s.kind === 'ots') {
      if (!A || !B) return this.compose({ kind: 'med', a: A ? A.who : who }, who, to);
      const ha = this.head(A), hb = this.head(B); const mid = ha.clone().add(hb).multiplyScalar(0.5); const ab = hb.clone().sub(ha); ab.y = 0; const sep = Math.max(0.6, ab.length()); ab.normalize();
      if (s.kind === 'two') {
        const perp = V(ab.z, 0, -ab.x);
        for (const side of [1, -1]) for (const sk of [0, 0.3, -0.3, 0.55, -0.55]) for (const dk of [1, 1.25, 1.55]) {
          const dir = perp.clone().multiplyScalar(side).applyAxisAngle(V(0, 1, 0), sk); const d = (sep * 0.85 + 2.0) * dk;
          const p = mid.clone().addScaledVector(dir, d).add(V(0, 0.1 + (dk - 1) * 0.4, 0)); const look = mid.clone().add(V(0, -0.22, 0));
          add(p, look, 38, A, B);
        }
      } else {
        // por cima do ombro de B, olhando para o rosto de A
        const back = ab.clone(); const side = V(back.z, 0, -back.x);
        for (const sd of [0.55, -0.55, 0.85, -0.85]) for (const db of [0.9, 1.3, 1.8]) for (const up of [0.15, 0.35]) {
          const p = hb.clone().addScaledVector(back, db).addScaledVector(side, sd).add(V(0, up, 0)); const look = ha.clone().add(V(0, -0.1, 0));
          // a cabeça de B não pode tampar a de A
          const va = ha.clone().sub(p).normalize(), vb = hb.clone().sub(p).normalize(); if (Math.acos(clamp(va.dot(vb), -1, 1)) < 0.2) continue;
          add(p, look, 34, A, B, [B]);
        }
      }
    } else if (s.kind === 'follow') {
      if (!A) return null; return { follow: A, pos: this.followPos(A), look: this.head(A).add(V(0, -0.3, 0)), fov: 44, subj: A, move: s.move };
    } else {
      // geral ou grupo
      let fs = s.kind === 'group' && s.a ? s.a.split(',').map(w => this.fig(w)).filter(Boolean) : this.vis(); if (!fs.length) fs = this.vis(); if (!fs.length) return null;
      const c = V(); let lo = 1e9, hi = -1e9; for (const f of fs) { c.x += f.x; c.z += f.z; lo = Math.min(lo, f.y); hi = Math.max(hi, f.y + this.tall(f)); } c.x /= fs.length; c.z /= fs.length; c.y = (lo + hi) / 2;
      let R = 0.8; for (const f of fs) R = Math.max(R, Math.hypot(f.x - c.x, f.z - c.z)); R = Math.max(R, (hi - lo) * 0.45);
      // de frente para a maioria dos rostos
      const avg = V(); for (const f of fs) avg.add(fwdOf(f)); const base = avg.length() > 0.4 ? Math.atan2(avg.x, avg.z) : (pref ? Math.atan2(pref.x - c.x, pref.z - c.z) : 0);
      const wide = s.kind === 'wide';
      for (const off of [0.35, -0.35, 0.7, -0.7, 0, 1.05, -1.05, 1.4, -1.4, 1.9, -1.9, 2.5, -2.5, 3.14]) for (const dk of [1, 1.3, 0.8]) for (const up of [0.7, 1.5]) {
        const a = base + off; const d = (R * 1.7 + (wide ? 4.2 : 3.0)) * dk; const p = V(c.x + Math.sin(a) * d, c.y + up + R * 0.15, c.z + Math.cos(a) * d);
        add(p, c.clone().add(V(0, -0.15, 0)), wide ? 42 : 38, fs, null);
      }
    }
    let best = null, bs = -1e9;
    for (const k of cands) {
      if (!this.okPos(k.pos)) continue;
      const subs = Array.isArray(k.subj) ? k.subj : [k.subj];
      let sc = 0;
      for (const f of subs) { const ign = [f, ...k.ignore]; const cl = this.clear(k.pos, this.head(f), ign); const fv = this.faceVis(f, k.pos); sc += (cl * 3 - 3) * (Array.isArray(k.subj) ? 0.6 : 2) + (fv > 0 ? fv : fv * 2) * (Array.isArray(k.subj) ? 0.8 : 2.5) + (fv > 0.15 && fv < 0.92 ? 0.4 : 0); }
      if (k.sec && !Array.isArray(k.subj)) { const cl = this.clear(k.pos, this.head(k.sec), [k.sec, ...k.ignore]); const fv = this.faceVis(k.sec, k.pos); if (!k.ignore.includes(k.sec)) sc += (cl - 1) * 2 + fv * 1.2; }
      // a câmera não atravessa nada no caminho até o centro do quadro
      sc += (this.clear(k.pos, k.look, Array.isArray(k.subj) ? k.subj : [k.subj, ...(k.sec ? [k.sec] : [])]) - 1) * 3;
      if (pref) { const to = k.pos.clone().sub(k.look); to.y = 0; to.normalize(); const pp = pref.clone().sub(k.look); pp.y = 0; pp.normalize(); sc += to.dot(pp) * 0.35; }
      // ninguém colado na lente: quem estiver perto da câmera e dentro do quadro (e não for o assunto) estraga o plano
      { const vd = k.look.clone().sub(k.pos).normalize(); const keep = Array.isArray(k.subj) ? k.subj : [k.subj, ...(k.ignore || [])];
        for (const f of this.vis()) { if (keep.includes(f)) continue; const fp = V(f.x, f.y + this.tall(f) * 0.6, f.z); const to = fp.clone().sub(k.pos); const dist = to.length(); if (dist > 2.2) continue; const ang = Math.acos(clamp(to.normalize().dot(vd), -1, 1)); if (ang < (k.fov / 2 + 12) * Math.PI / 180) sc -= 2.5 * (1 - dist / 2.2) + 0.8; } }
      // o fundo do quadro: olhar para uma encosta logo atrás (só chão na tela) é pior que olhar para o espaço aberto
      { const dir = k.look.clone().sub(k.pos); dir.y = 0; dir.normalize(); const q = k.look.clone().addScaledVector(dir, 9); const bg = this.env.ground(q.x, q.z) - k.look.y; sc -= clamp(bg, 0, 5) * 0.7; }
      // um pouco de continuidade com o plano anterior
      if (this.shot) sc -= Math.min(1, k.pos.distanceTo(this.pos) / 25) * 0.3;
      if (sc > bs) { bs = sc; best = k; }
    }
    if (!best) return null;
    return { pos: best.pos, look: best.look, fov: best.fov, subj: Array.isArray(best.subj) ? null : best.subj, move: s.move || (s.kind === 'close' ? 'push' : s.kind === 'wide' ? 'slide' : 'drift') };
  }
  followPos(A) {
    // atrás e de lado de quem corre, um pouco acima; procura um lado livre
    const v = A.vel && A.vel.lengthSq() > 0.01 ? A.vel.clone().setY(0).normalize() : fwdOf(A); const side = V(v.z, 0, -v.x); const h = this.head(A);
    let pick = null;
    for (const [b, sd, up] of [[2.6, 1.6, 0.7], [2.6, -1.6, 0.7], [3.2, 2.4, 1.2], [3.2, -2.4, 1.2], [1.8, 2.8, 0.9], [1.8, -2.8, 0.9], [3.6, 0.6, 2.0]]) {
      const p = h.clone().addScaledVector(v, -b).addScaledVector(side, sd * (this.followSide || 1)).add(V(0, up, 0));
      if (this.okPos(p) && this.clear(p, h, [A]) > 0.6) { pick = p; break; }
    }
    return pick || h.clone().add(V(0, 2.2, 0)).addScaledVector(v, -3);
  }
  update(dt) {
    const s = this.shot; if (!s) return;
    s.t += dt;
    let pos = s.pos.clone(), look = s.look.clone();
    if (s.follow) { pos = this.followPos(s.follow); look = this.head(s.follow).add(V(0, -0.25, 0)); }
    else if (s.track && s.subj) { look = this.head(s.subj).add(V(0, -0.2, 0)); }
    else if (s.head0 && s.subj.h.root.visible) {
      // quem se levanta ou se abaixa continua no quadro: a câmera sobe e desce junto, sem pressa
      const d = this.head(s.subj).sub(s.head0); s.dy = lerp(s.dy, d.y, 1 - Math.exp(-dt * 2.5)); look.y += s.dy; pos.y += s.dy * 0.8;
      if (Math.hypot(d.x, d.z) > 0.6) { s.dxz = s.dxz || V(); s.dxz.lerp(V(d.x, 0, d.z), 1 - Math.exp(-dt * 2)); look.add(s.dxz); }
    }
    // o movimento lento dentro do plano
    const k = Math.min(s.t, 14); const dir = look.clone().sub(pos); const dist = dir.length(); dir.normalize(); const side = V(dir.z, 0, -dir.x).normalize();
    const mv = s.move;
    if (mv === 'push') pos.addScaledVector(dir, Math.min(dist * 0.18, k * 0.05));
    else if (mv === 'pull') pos.addScaledVector(dir, -k * 0.07);
    else if (mv === 'slide') pos.addScaledVector(side, k * 0.07);
    else if (mv === 'rise') { pos.y += k * 0.12; pos.addScaledVector(dir, -k * 0.05); }
    else if (mv === 'drift') pos.addScaledVector(side, Math.sin(k * 0.25) * 0.12).addScaledVector(dir, k * 0.02);
    // o movimento não pode levar a câmera para dentro de nada
    if (!this.okPos(pos)) pos = this.safe || s.pos.clone(); else this.safe = pos.clone();
    if (this.glide || s.follow) { const r = 1 - Math.exp(-dt * (s.follow ? 3.0 : 1.6)); this.pos.lerp(pos, r); this.look.lerp(look, r); this.fov = lerp(this.fov, s.fov, r); if (!s.follow && this.pos.distanceTo(pos) < 0.02) this.glide = false; }
    else { this.pos.copy(pos); this.look.lerp(look, 1 - Math.exp(-dt * 6)); this.fov = lerp(this.fov, s.fov, 1 - Math.exp(-dt * 4)); }
    camera.position.copy(this.pos); camera.lookAt(this.look); camera.fov = this.fov; camera.updateProjectionMatrix();
  }
}
