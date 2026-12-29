/* 3D view of the same model (stage 1): the double track, sidings, stations, overhead line, trains, km posts and a camera
   that follows the 2D window or a chosen train. It only draws: every train, signal and code still comes from the 2D
   model through window.SIM. The line is drawn straight, as in the 2D scheme (km along the x axis, 1 unit = 1 m). */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const SIM = window.SIM, t_ = (k, v) => I18N.t(k, v);
/* track layout, metres: track centres 4.1 m apart on the stretch, station tracks 5.3 m apart, gauge 1520 mm */
const TRZ = { 1: -2.05, 2: 2.05 }, SIDZ = { "3": -7.35, "5": -12.65, "4": 7.35, "6": 12.65 }, G2 = 0.76;
const NEAR = 6.5;                                // km either side of the focus where trains are drawn
const KM = 1000;

let renderer, scene, camera, controls, host, hud, sun, hemi, ground, wrap, raf = 0, on = false;
let trainMesh = {}, pick = [], labels = new Map(), stLabels = [], kmPosts = null, mastsL, mastsR, wireDyn = [];
let userPan = false, lastView = 0, lastFocus = null;

/* ---------- small helpers ---------- */
const mat = (c, o = {}) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.85, metalness: 0.05 }, o));
function box(w, h, d, m, x = 0, y = 0, z = 0, cast = true) {
  const g = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); g.position.set(x, y, z); g.castShadow = cast; g.receiveShadow = true; return g;
}
function canvasTex(draw, w, h) { const c = document.createElement("canvas"); c.width = w; c.height = h; draw(c.getContext("2d"), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; }
function label(text, px = 44, fg = "#e6ebf5", bg = "rgba(11,18,32,0.82)", scale = 1) {
  const f = `600 ${px}px "IBM Plex Sans Condensed", "IBM Plex Sans", sans-serif`, m = document.createElement("canvas").getContext("2d"); m.font = f;
  const w = Math.ceil(m.measureText(text).width) + px, h = Math.ceil(px * 1.5);
  const tex = canvasTex((c, W, H) => { c.fillStyle = bg; c.beginPath(); c.roundRect(0, 0, W, H, px * 0.3); c.fill(); c.font = f; c.fillStyle = fg; c.textBaseline = "middle"; c.textAlign = "center"; c.fillText(text, W / 2, H / 2 + 1); }, w, h);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, transparent: true }));
  s.scale.set(w / px * 2.2 * scale, h / px * 2.2 * scale, 1); s.renderOrder = 5; return s;
}
const dispose = o => o.traverse(x => { if (x.geometry) x.geometry.dispose(); if (x.material) { if (x.material.map) x.material.map.dispose(); x.material.dispose(); } });

/* ---------- static line: ballast with sleepers, rails, sidings, platforms, buildings, overhead line ---------- */
function buildLine() {
  const L = SIM.LEN * KM, grp = new THREE.Group();
  const sleeperTex = canvasTex((c, W, H) => {
    c.fillStyle = "#6f675d"; c.fillRect(0, 0, W, H);
    for (let i = 0; i < 400; i++) { c.fillStyle = `rgba(${40 + Math.random() * 60},${40 + Math.random() * 55},${35 + Math.random() * 50},0.5)`; c.fillRect(Math.random() * W, Math.random() * H, 2, 2); }
    c.fillStyle = "#4a443e"; c.fillRect(W * 0.3, H * 0.12, W * 0.4, H * 0.76);       // one concrete sleeper
  }, 64, 128);
  sleeperTex.wrapS = sleeperTex.wrapT = THREE.RepeatWrapping; sleeperTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const railM = mat("#8d949e", { metalness: 0.7, roughness: 0.35 });
  const track = (x0, x1, z) => {
    const len = x1 - x0, cx = (x0 + x1) / 2, t = sleeperTex.clone(); t.needsUpdate = true; t.repeat.set(len / 0.543, 1);   // 1840 sleepers per km
    const bal = new THREE.Mesh(new THREE.BoxGeometry(len, 0.45, 3.4), [mat("#5d574f"), mat("#5d574f"), mat("#6f675d", { map: t }), mat("#5d574f"), mat("#5d574f"), mat("#5d574f")]);
    bal.position.set(cx, 0.22, z); bal.receiveShadow = true; grp.add(bal);
    for (const s of [-1, 1]) grp.add(box(len, 0.17, 0.08, railM, cx, 0.53, z + s * G2, false));
  };
  const diag = (xa, za, xb, zb) => {      // turnout: rails from one track to another
    const len = Math.hypot(xb - xa, zb - za), ang = Math.atan2(zb - za, xb - xa);
    for (const s of [-1, 1]) { const r = box(len, 0.17, 0.08, railM, (xa + xb) / 2, 0.53, (za + zb) / 2 + s * G2, false); r.rotation.y = -ang; grp.add(r); }
    const b = box(len, 0.42, 3.2, mat("#5d574f"), (xa + xb) / 2, 0.2, (za + zb) / 2, false); b.rotation.y = -ang; grp.add(b);
  };
  track(0, L, TRZ[1]); track(0, L, TRZ[2]);
  const platM = mat("#b9b4aa"), edgeM = mat("#e7d25a"), wallM = mat("#d9d2c4"), roofM = mat("#3b5b78"), glassM = mat("#203348", { roughness: 0.3, metalness: 0.4 });
  SIM.ST.forEach((st, i) => {
    const k = st.k * KM, h = SIM.yardHalf(st) * KM, th = SIM.THR * KM;
    const sid = [["3", 1], ["4", 2], ["5", 3], ["6", 4]].filter(([, need]) => !st.op && st.y >= need).map(([n]) => n);
    for (const n of sid) {
      const z = SIDZ[n], zm = TRZ[z < 0 ? 1 : 2];
      track(Math.max(0, k - h), Math.min(L, k + h), z);
      if (k - h - th > 0) diag(k - h - th, zm, k - h, z);
      if (k + h + th < L) diag(k + h, z, k + h + th, zm);
    }
    /* platforms beside the outermost track on each side; 400 m long at stations, the halt's own length at halts */
    const pl = Math.min(2 * h, 400), zOut = s => Math.max(...[2.05, ...sid.map(n => SIDZ[n] * s).filter(v => v > 0)]);
    for (const s of [-1, 1]) {
      const z = s * (zOut(s) + 1.75 + 2.2);
      grp.add(box(pl, 1.1, 4.4, platM, k, 0.55, z)); grp.add(box(pl, 0.03, 0.4, edgeM, k, 1.115, z - s * 1.9, false));
    }
    if (!st.op) {     // station building on the track I side, larger at large stations
      const bw = st.big ? 60 : 26, bd = st.big ? 16 : 10, bh = st.big ? 11 : 6, z = -(zOut(-1) + 6.2 + bd / 2);
      grp.add(box(bw, bh, bd, wallM, k, bh / 2, z)); grp.add(box(bw + 2, 0.6, bd + 2, roofM, k, bh + 0.3, z));
      grp.add(box(bw * 0.8, bh * 0.35, 0.1, glassM, k, bh * 0.55, z + bd / 2 + 0.06, false));
    }
    const lb = label(SIM.stName(st), 44, "#e6ebf5", "rgba(11,18,32,0.82)", st.big ? 2.2 : st.op ? 1.2 : 1.6);
    lb.position.set(k, st.op ? 9 : st.big ? 22 : 14, -(zOut(-1) + 10)); lb.userData.st = i; grp.add(lb); stLabels.push(lb);
  });
  /* contact wires over the main tracks and the sidings (25 kV AC) */
  const wireM = new THREE.LineBasicMaterial({ color: "#9aa4b2" });
  const wire = (x0, x1, z) => { const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x0, 6.3, z), new THREE.Vector3(x1, 6.3, z), new THREE.Vector3(x1, 7.6, z), new THREE.Vector3(x0, 7.6, z)]); g.setIndex([0, 1, 2, 3]); grp.add(new THREE.LineSegments(g, wireM)); };
  wire(0, L, TRZ[1]); wire(0, L, TRZ[2]);
  return grp;
}

/* masts every 65 m on both sides of the outermost track, drawn only around the focus and moved with it */
const MAST_N = 260, MAST_STEP = 65;
function buildMasts() {
  const g = new THREE.CylinderGeometry(0.16, 0.22, 9, 6); g.translate(0, 4.5, 0);
  const arm = new THREE.BoxGeometry(0.12, 0.12, 1); arm.translate(0, 8.2, 0);
  const geo = mergeTwo(g, arm), m = mat("#7b8593", { metalness: 0.5, roughness: 0.5 });
  mastsL = new THREE.InstancedMesh(geo, m, MAST_N); mastsR = new THREE.InstancedMesh(geo, m, MAST_N);
  for (const x of [mastsL, mastsR]) { x.castShadow = true; x.frustumCulled = false; scene.add(x); }
}
function mergeTwo(a, b) {      // two non-indexed geometries into one, so the masts stay one draw call per side
  const A = a.toNonIndexed(), B = b.toNonIndexed(), g = new THREE.BufferGeometry();
  for (const n of ["position", "normal"]) { const x = A.getAttribute(n), y = B.getAttribute(n), arr = new Float32Array(x.array.length + y.array.length); arr.set(x.array); arr.set(y.array, x.array.length); g.setAttribute(n, new THREE.BufferAttribute(arr, 3)); }
  return g;
}
function outerZ(km, side) {         // z of the outermost track on one side at a km, for masts and labels
  let z = 2.05;
  for (const st of SIM.ST) {
    if (st.op || Math.abs(km - st.k) > SIM.yardHalf(st) + SIM.THR) continue;
    if (side < 0) { if (st.y >= 3) z = 12.65; else if (st.y >= 1) z = Math.max(z, 7.35); }
    else { if (st.y >= 4) z = 12.65; else if (st.y >= 2) z = Math.max(z, 7.35); }
  }
  return z;
}
const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), V3 = new THREE.Vector3(), SC = new THREE.Vector3(1, 1, 1), YAX = new THREE.Vector3(0, 1, 0);
function placeMasts(fx) {
  const x0 = Math.floor(fx / MAST_STEP) * MAST_STEP - (MAST_N / 2) * MAST_STEP;
  for (let i = 0; i < MAST_N; i++) {
    const x = x0 + i * MAST_STEP, ok = x >= 0 && x <= SIM.LEN * KM, km = x / KM;
    for (const [im, s] of [[mastsL, -1], [mastsR, 1]]) {
      const z = s * (outerZ(km, s) + 3.1);
      Q.setFromAxisAngle(YAX, s > 0 ? Math.PI : 0); V3.set(x, ok ? 0 : -50, z);
      M4.compose(V3, Q, SC); im.setMatrixAt(i, M4);
    }
  }
  mastsL.instanceMatrix.needsUpdate = mastsR.instanceMatrix.needsUpdate = true;
}

/* poplar windbreaks along the fields on both sides, drawn around the focus and moved with it */
const TREE_N = 700, TREE_STEP = 9;
let trees;
function buildTrees() {
  const trunk = new THREE.CylinderGeometry(0.15, 0.22, 3, 5); trunk.translate(0, 1.5, 0);
  const crown = new THREE.ConeGeometry(1.3, 9, 7); crown.translate(0, 7, 0);
  trees = [new THREE.InstancedMesh(trunk, mat("#5a4632"), TREE_N), new THREE.InstancedMesh(crown, mat("#5f7f3c"), TREE_N)];
  for (const x of trees) { x.castShadow = true; x.frustumCulled = false; scene.add(x); }
}
const rnd = i => { const v = Math.sin(i * 12.9898) * 43758.5453; return v - Math.floor(v); };
function placeTrees(fx) {
  const i0 = Math.floor(fx / TREE_STEP) - TREE_N / 4;
  for (let q = 0; q < TREE_N; q++) {
    const row = q % 2, i = i0 + (q >> 1), x = i * TREE_STEP + rnd(i * 7 + row) * 3, gap = rnd(i * 3 + row * 11) < 0.18 || Math.abs(x / KM - nearestSt(x / KM)) < 0.9;
    const z = (row ? 1 : -1) * (42 + rnd(i + row * 5) * 4), sc = 0.8 + rnd(i * 5 + row) * 0.5;
    V3.set(x, gap ? -60 : 0, z); SC.set(sc, sc, sc); M4.compose(V3, Q.identity(), SC);
    trees[0].setMatrixAt(q, M4); trees[1].setMatrixAt(q, M4);
  }
  SC.set(1, 1, 1); trees[0].instanceMatrix.needsUpdate = trees[1].instanceMatrix.needsUpdate = true;
}
const nearestSt = km => { let b = 1e9, k0 = 0; for (const st of SIM.ST) { const d = Math.abs(st.k - km); if (d < b) { b = d; k0 = st.k; } } return k0; };

/* km posts: a white post every km on the track II side, its number shown when near */
function buildKmPosts() {
  const n = Math.floor(SIM.LEN) + 1, g = new THREE.BoxGeometry(0.18, 1.6, 0.18); g.translate(0, 0.8, 0);
  kmPosts = new THREE.InstancedMesh(g, mat("#f2f5fa"), n);
  for (let k = 0; k < n; k++) { V3.set(k * KM, 0, 2.05 + 3.6); M4.compose(V3, Q.identity(), SC); kmPosts.setMatrixAt(k, M4); }
  scene.add(kmPosts); kmPosts.userData.lab = new Map();
}
function placeKmLabels(fx) {
  const want = new Set(); for (let k = Math.max(0, Math.round(fx / KM) - 2); k <= Math.min(SIM.LEN, Math.round(fx / KM) + 2); k++) want.add(k);
  const m = kmPosts.userData.lab;
  for (const [k, s] of m) if (!want.has(k)) { scene.remove(s); dispose(s); m.delete(k); }
  for (const k of want) if (!m.has(k)) { const s = label(String(k), 40, "#0a1120", "rgba(242,245,250,0.92)", 0.5); s.position.set(k * KM, 2.3, 5.65); scene.add(s); m.set(k, s); }
}

/* ---------- trains: one instanced mesh per type for car bodies, window bands, bogies, windscreens, lamps ---------- */
const LOOK = {
  speed: { body: "#eef2f7", band: "#1f6fb2", h: 4.0, w: 3.2, nose: true },
  pass: { body: "#c9d3e0", band: "#2b3d55", h: 4.3, w: 3.3, loco: "#b33a3a" },
  sub: { body: "#7ec27a", band: "#24452a", h: 4.2, w: 3.3 },
  freight: { body: "#8a5a3c", band: null, h: 3.9, w: 3.2, loco: "#c8812e" }
};
function buildTrains() {
  for (const ty in SIM.TYPES) {
    const T = SIM.TYPES[ty], Lk = LOOK[ty], cap = T.cars * 16, cl = T.len / T.cars;
    const body = new THREE.InstancedMesh(new THREE.BoxGeometry(cl - 1, Lk.h, Lk.w), mat(Lk.body, { roughness: 0.55, metalness: 0.2 }), cap);
    body.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    const band = Lk.band ? new THREE.InstancedMesh(new THREE.BoxGeometry(cl - 2.2, 0.9, Lk.w + 0.04), mat(Lk.band, { roughness: 0.3, metalness: 0.4 }), cap) : null;
    const bog = new THREE.InstancedMesh(new THREE.BoxGeometry(cl - 4, 0.8, Lk.w - 0.6), mat("#22262d"), cap);
    const scr = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 1.1, Lk.w - 0.6), mat("#0e1724", { roughness: 0.2, metalness: 0.6 }), 16);
    const lamp = new THREE.InstancedMesh(new THREE.BoxGeometry(0.12, 0.35, Lk.w - 0.4), new THREE.MeshBasicMaterial({ color: "#fff6d8" }), 16);
    const nose = Lk.nose ? new THREE.InstancedMesh(noseGeo(Lk), mat(Lk.body, { roughness: 0.45, metalness: 0.25 }), 16) : null;
    const all = [body, band, bog, scr, lamp, nose].filter(Boolean);
    for (const m of all) { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; m.count = 0; scene.add(m); }
    trainMesh[ty] = { body, band, bog, scr, lamp, nose, cl, Lk };
  }
}
function noseGeo(Lk) {          // the high-speed train's long nose: a box tapering to a rounded tip, 6 m long
  const s = new THREE.Shape(); s.moveTo(0, 0); s.lineTo(0, Lk.h); s.quadraticCurveTo(3.2, Lk.h * 0.95, 6, Lk.h * 0.32); s.lineTo(6, 0.2); s.lineTo(0, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth: Lk.w, bevelEnabled: true, bevelThickness: 0.25, bevelSize: 0.25, bevelSegments: 3, curveSegments: 10 });
  g.translate(0, -Lk.h / 2, -Lk.w / 2); return g;
}
/* lateral position of a point of a train: on its siding inside the yard, moving across the throat, else on its track */
function zAt(t, km) {
  const zm = TRZ[t.tr];
  if (!t.sid || t.sidSt == null) return [zm, 0];
  const st = SIM.ST[t.sidSt], h = SIM.yardHalf(st), d = Math.abs(km - st.k), zs = SIDZ[t.sid];
  if (d <= h) return [zs, 0];
  if (d >= h + SIM.THR) return [zm, 0];
  const f = (d - h) / SIM.THR, s = Math.sign(km - st.k);
  return [zs + (zm - zs) * f, Math.atan2((zm - zs) * s, SIM.THR * KM)];
}
const COL = new THREE.Color();
function placeTrains(fk) {
  pick = [];
  const n = {}; for (const ty in trainMesh) n[ty] = { c: 0, h: 0 };
  const S = SIM.S, sel = SIM.SEL;
  const seen = new Set();
  for (const t of S.trains) {
    if (Math.abs(t.s - fk) > NEAR && Math.abs(SIM.tailOf(t) - fk) > NEAR) continue;
    const m = trainMesh[t.type], c = n[t.type], T = t.ty, cl = m.cl / KM, Lk = m.Lk;
    if (c.h >= 16) continue;
    const on = sel === "tr:" + t.uid;
    for (let i = 0; i < T.cars; i++) {
      const km = t.s - t.dir * (i + 0.5) * cl;
      if (km < -0.05 || km > SIM.LEN + 0.05) continue;
      const [z, yaw] = zAt(t, km), x = km * KM, head = i === 0, isLoco = head && Lk.loco;
      const yLift = 0.62 + 0.4;
      Q.setFromAxisAngle(YAX, yaw);
      V3.set(x, yLift + Lk.h / 2, z); M4.compose(V3, Q, SC); m.body.setMatrixAt(c.c, M4);
      COL.set(isLoco ? Lk.loco : Lk.body); if (on) COL.lerp(new THREE.Color("#49d6ff"), 0.35); m.body.setColorAt(c.c, COL);
      if (m.band) { V3.set(x, yLift + Lk.h * 0.62, z); M4.compose(V3, Q, SC); m.band.setMatrixAt(c.c, M4); }
      V3.set(x, 0.62 + 0.4, z); M4.compose(V3, Q, SC); m.bog.setMatrixAt(c.c, M4);
      pick.push(t.uid); c.c++;
    }
    /* front of the head car: windscreen and lamps (and the nose of the high-speed train) */
    const xf = (t.s - t.dir * (Lk.nose ? 0 : 0.0005)) * KM, [zf] = zAt(t, t.s), yb = 0.62 + 0.4;
    const face = (x, y, mesh) => { V3.set(x, y, zf); M4.compose(V3, Q.identity(), SC); mesh.setMatrixAt(c.h, M4); };
    if (m.nose) { Q.setFromAxisAngle(YAX, t.dir > 0 ? 0 : Math.PI); V3.set(xf - t.dir * 0.5, yb + Lk.h / 2, zf); M4.compose(V3, Q, SC); m.nose.setMatrixAt(c.h, M4); }
    const tip = m.nose ? xf + t.dir * 3.4 : xf;
    face(tip + t.dir * 0.02, yb + Lk.h * (m.nose ? 0.62 : 0.72), m.scr);
    face(tip + t.dir * (m.nose ? 2.2 : 0.03), yb + (m.nose ? 1.1 : 0.9), m.lamp);
    c.h++;
    seen.add(t.uid); placeTag(t, on, xf, zf, Lk.h);
  }
  for (const ty in trainMesh) {
    const m = trainMesh[ty];
    m.body.count = n[ty].c; if (m.band) m.band.count = n[ty].c; m.bog.count = n[ty].c;
    m.scr.count = m.lamp.count = n[ty].h; if (m.nose) m.nose.count = n[ty].h;
    for (const x of [m.body, m.band, m.bog, m.scr, m.lamp, m.nose]) if (x) { x.instanceMatrix.needsUpdate = true; if (x.instanceColor) x.instanceColor.needsUpdate = true; }
  }
  for (const [uid, s] of labels) if (!seen.has(uid)) { scene.remove(s); dispose(s); labels.delete(uid); }
}
/* the train number above the head car; the selected train also shows its speed */
function placeTag(t, on, x, z, h) {
  const txt = on ? t.no + " · " + t_("v.kmh", { v: Math.round(t.v * 3.6) }) : t.no;
  let s = labels.get(t.uid);
  if (!s || s.userData.txt !== txt) { if (s) { scene.remove(s); dispose(s); } s = label(txt, 40, on ? "#04121c" : "#e6ebf5", on ? "rgba(73,214,255,0.95)" : "rgba(11,18,32,0.8)", 0.9); s.userData.txt = txt; scene.add(s); labels.set(t.uid, s); }
  s.position.set(x, h + 4.6, z);
}

/* ---------- sky and light follow the model's clock ---------- */
const SKY_D = new THREE.Color("#8fb6d8"), SKY_N = new THREE.Color("#17243d"), FOG = new THREE.Color();
function light(fx) {
  const hr = (SIM.S.clock / 3600) % 24, day = Math.max(0, Math.min(1, Math.sin(Math.PI * (hr - 6.5) / 11.5) * 1.6));
  scene.background.copy(SKY_N).lerp(SKY_D, day); FOG.copy(scene.background); scene.fog.color.copy(FOG);
  sun.intensity = 0.25 + 2.3 * day; hemi.intensity = 0.6 + 0.7 * day;
  for (const m of Object.values(trainMesh)) if (m.band) { m.band.material.emissive.set("#ffd98a"); m.band.material.emissiveIntensity = (1 - day) * 0.9; }
  const a = Math.PI * Math.max(0.08, Math.min(0.92, (hr - 6.5) / 11.5));
  sun.position.set(fx - Math.cos(a) * 120, 40 + Math.sin(a) * 160, 90); sun.target.position.set(fx, 0, 0); sun.target.updateMatrixWorld();
  for (const m of Object.values(trainMesh)) m.lamp.material.color.set(day > 0.4 ? "#d8d2c0" : "#fff6d8");
}

/* ---------- focus: the centre of the 2D window or the followed train; dragging along the line moves the 2D window ---------- */
function focusKm() {
  const f = SIM.follow != null ? SIM.S.trains.find(t => t.uid === SIM.follow) : null;
  return f ? f.s : SIM.V.k0 + SIM.V.w / 2;
}
function loop(now) {
  if (!on) return;
  raf = requestAnimationFrame(loop);
  let fk = focusKm();
  if (userPan) {        // the user dragged the view along the line: the 2D window follows
    const k = Math.max(0, Math.min(SIM.LEN, controls.target.x / KM));
    if (Math.abs(k - fk) > 0.0005) { SIM.setFollow(null); SIM.V.k0 = k - SIM.V.w / 2; fk = k; if (now - lastView > 250) { lastView = now; SIM.viewChanged(); } }
  }
  const tgt = new THREE.Vector3(fk * KM, 2, Math.max(-40, Math.min(40, controls.target.z)));
  if (!userPan) camera.position.add(tgt.clone().sub(controls.target));      // the camera keeps its offset from the focus
  controls.target.copy(tgt); lastFocus = fk;
  controls.update();
  placeTrains(fk); placeMasts(fk * KM); placeTrees(fk * KM); placeKmLabels(fk * KM); light(fk * KM);
  ground.position.x = Math.round(fk * KM / 100) * 100;
  for (const s of stLabels) s.visible = Math.abs(s.position.x - fk * KM) < 9000;
  hud.textContent = t_("v3.where", { km: fk.toFixed(2) });
  renderer.render(scene, camera);
}

function resize() {
  const w = host.clientWidth, h = host.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
}
const RAY = new THREE.Raycaster(), PT = new THREE.Vector2();
function hit(e) {
  const r = renderer.domElement.getBoundingClientRect();
  PT.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
  RAY.setFromCamera(PT, camera);
  let best = null;
  for (const ty in trainMesh) {
    const m = trainMesh[ty].body; if (!m.count) continue;
    const h = RAY.intersectObject(m, false)[0];
    if (h && (!best || h.distance < best.d)) {
      let base = 0; for (const t2 in trainMesh) { if (t2 === ty) break; base += trainMesh[t2].body.count; }
      best = { d: h.distance, uid: pick[base + h.instanceId] };
    }
  }
  return best && best.uid;
}

function build() {
  host = document.getElementById("det3c"); hud = document.getElementById("det3h");
  renderer = new THREE.WebGLRenderer({ canvas: host.querySelector("canvas"), antialias: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping;
  scene = new THREE.Scene(); scene.background = new THREE.Color(SKY_D); scene.fog = new THREE.Fog(SKY_D, 2500, 9000);
  camera = new THREE.PerspectiveCamera(42, 2, 0.5, 14000);
  hemi = new THREE.HemisphereLight("#dbe8ff", "#6b5d45", 1.0); scene.add(hemi);
  sun = new THREE.DirectionalLight("#fff3dc", 2.2); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -160, right: 160, top: 160, bottom: -160, near: 1, far: 600 }); sun.shadow.bias = -0.0004;
  scene.add(sun, sun.target);
  const gTex = canvasTex((c, W, H) => { c.fillStyle = "#c9bf95"; c.fillRect(0, 0, W, H); for (let i = 0; i < 2600; i++) { const v = 150 + Math.random() * 60; c.fillStyle = `rgba(${v * 0.85},${v * 0.9},${v * 0.6},0.35)`; c.fillRect(Math.random() * W, Math.random() * H, 3, 3); } }, 256, 256);
  gTex.wrapS = gTex.wrapT = THREE.RepeatWrapping; gTex.repeat.set(1200, 160); gTex.anisotropy = 8;
  ground = new THREE.Mesh(new THREE.PlaneGeometry(24000, 3200), mat("#b3a982", { map: gTex, roughness: 1 })); ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
  scene.add(buildLine()); buildMasts(); buildTrees(); buildKmPosts(); buildTrains();
  controls = new OrbitControls(camera, renderer.domElement);
  Object.assign(controls, { enableDamping: true, dampingFactor: 0.12, screenSpacePanning: false, minDistance: 12, maxDistance: 2500, maxPolarAngle: Math.PI * 0.48 });
  const fx = focusKm() * KM; controls.target.set(fx, 2, 0); camera.position.set(fx - 90, 45, 110);
  controls.addEventListener("start", () => { userPan = false; });
  renderer.domElement.addEventListener("pointerdown", e => { if (e.button === 2 || e.shiftKey || e.ctrlKey || e.metaKey) userPan = true; });
  renderer.domElement.addEventListener("pointerup", () => { setTimeout(() => { userPan = false; }, 0); });
  renderer.domElement.addEventListener("contextmenu", e => e.preventDefault());
  let down = null;
  renderer.domElement.addEventListener("pointerdown", e => { down = [e.clientX, e.clientY]; });
  renderer.domElement.addEventListener("click", e => {
    if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
    const uid = hit(e); if (uid != null) { SIM.select("tr:" + uid); SIM.setFollow(uid); }
  });
  renderer.domElement.addEventListener("dblclick", e => { const uid = hit(e); if (uid != null) SIM.openCab(uid); });
  renderer.domElement.addEventListener("keydown", e => {
    const step = { ArrowLeft: -0.2, ArrowRight: 0.2 }[e.key]; if (!step) return;
    e.preventDefault(); SIM.setFollow(null); SIM.V.k0 = Math.max(-SIM.V.w / 2, Math.min(SIM.LEN - SIM.V.w / 2, SIM.V.k0 + step)); SIM.viewChanged();
  });
  new ResizeObserver(resize).observe(host); resize();
  I18N.onChange(() => { for (const s of stLabels) { const st = SIM.ST[s.userData.st], n = label(SIM.stName(st), 44, "#e6ebf5", "rgba(11,18,32,0.82)", st.big ? 2.2 : st.op ? 1.2 : 1.6); s.material.map.dispose(); s.material.map = n.material.map; s.scale.copy(n.scale); } for (const [, s] of labels) s.userData.txt = ""; });
}

export function show(v) {
  if (v && !renderer) build();
  on = v; cancelAnimationFrame(raf);
  if (on) { resize(); lastFocus = null; raf = requestAnimationFrame(loop); }
}
