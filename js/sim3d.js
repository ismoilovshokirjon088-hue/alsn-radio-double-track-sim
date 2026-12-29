/* 3D view of the same model: the double track with ballast, sleepers and rails, station side tracks, platforms,
   buildings, the overhead line on concrete masts, the trains, and (stage 2) signals, KPTSh cabinets, base stations,
   radio links and fibre cables. It only draws: every train, signal and code comes from the 2D model through window.SIM.
   The line is drawn straight, as in the 2D scheme (km along the x axis, 1 unit = 1 m). Surfaces use the textures in
   tex/ (made by tools/gen_textures.py) and canvas textures drawn here; nothing is downloaded from elsewhere. */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const SIM = window.SIM, t_ = (k, v) => I18N.t(k, v);
/* track layout, metres: track centres 4.1 m apart on the stretch, station tracks 5.3 m apart, gauge 1520 mm */
const TRZ = { 1: -2.05, 2: 2.05 }, SIDZ = { "3": -7.35, "5": -12.65, "4": 7.35, "6": 12.65 }, G2 = 0.79;
const RAIL_TOP = 0.735;                          // rail head above the formation
const NEAR = 6.5, KM = 1000;

let renderer, scene, camera, controls, host, hud, sun, hemi, ground, skyMesh, raf = 0, on = false;
let trainMesh = {}, bodies = [], labels = new Map(), stLabels = [], kmPosts = null, mastsL, mastsR, wires, wireAt = null;
let userPan = false, lastView = 0, lastFocus = null, envAt = -1;
const TEX = {};

/* ---------- small helpers ---------- */
const mat = (c, o = {}) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.85, metalness: 0.0 }, o));
function box(w, h, d, m, x = 0, y = 0, z = 0, cast = true) {
  const g = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); g.position.set(x, y, z); g.castShadow = cast; g.receiveShadow = true; return g;
}
function canvasTex(draw, w, h, srgb = true) { const c = document.createElement("canvas"); c.width = w; c.height = h; draw(c.getContext("2d"), w, h); const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; }
function label(text, px = 44, fg = "#e6ebf5", bg = "rgba(11,18,32,0.82)", scale = 1) {
  const f = `600 ${px}px "IBM Plex Sans Condensed", "IBM Plex Sans", sans-serif`, m = document.createElement("canvas").getContext("2d"); m.font = f;
  const w = Math.ceil(m.measureText(text).width) + px, h = Math.ceil(px * 1.5);
  const tex = canvasTex((c, W, H) => { c.fillStyle = bg; c.beginPath(); c.roundRect(0, 0, W, H, px * 0.3); c.fill(); c.font = f; c.fillStyle = fg; c.textBaseline = "middle"; c.textAlign = "center"; c.fillText(text, W / 2, H / 2 + 1); }, w, h);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, transparent: true }));
  s.scale.set(w / px * 2.2 * scale, h / px * 2.2 * scale, 1); s.renderOrder = 5; return s;
}
const dispose = o => o.traverse(x => { if (x.geometry) x.geometry.dispose(); if (x.material) { if (x.material.map) x.material.map.dispose(); x.material.dispose(); } });
const rnd = i => { const v = Math.sin(i * 12.9898 + 78.233) * 43758.5453; return v - Math.floor(v); };

/* textures from tex/: loaded once, shared, repeat set per use through a clone */
function tex(name, srgb = true) {
  if (!TEX[name]) {
    const url = new URL("../tex/" + name + ".jpg", import.meta.url).href;
    const t = (globalThis.LOADTEX || (u => new THREE.TextureLoader().load(u)))(url);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    TEX[name] = t;
  }
  return TEX[name];
}
const texR = (name, rx, ry, srgb = true) => { const t = tex(name, srgb).clone(); t.repeat.set(rx, ry); t.needsUpdate = true; return t; };

/* ---------- sky: a dome whose colours follow the sun; it also lights the scene through an environment map ---------- */
const skyUni = { sunDir: { value: new THREE.Vector3(0, 1, 0) }, top: { value: new THREE.Color() }, hor: { value: new THREE.Color() }, sunC: { value: new THREE.Color() } };
function buildSky() {
  const m = new THREE.ShaderMaterial({ uniforms: skyUni, side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: "varying vec3 vD; void main(){ vD = normalize(position); vec4 p = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w; }",
    fragmentShader: `uniform vec3 sunDir, top, hor, sunC; varying vec3 vD;
      void main(){ vec3 d = normalize(vD); float h = max(d.y, 0.0);
        vec3 c = mix(hor, top, pow(h, 0.45));
        float s = max(dot(d, normalize(sunDir)), 0.0);
        c += sunC * (pow(s, 600.0) * 6.0 + pow(s, 12.0) * 0.35 + pow(s, 3.0) * 0.12 * (1.0 - h));
        if (d.y < 0.0) c = mix(hor, hor * 0.82, min(-d.y * 6.0, 1.0));
        gl_FragColor = vec4(c, 1.0); }` });
  skyMesh = new THREE.Mesh(new THREE.SphereGeometry(10000, 32, 16), m); skyMesh.frustumCulled = false; skyMesh.renderOrder = -1; scene.add(skyMesh);
}

/* ---------- the permanent way ----------
   Ballast prism 0.45 m high, 3.4 m wide on top with 1:1.5 slopes, UVs restarted every km so the texture stays sharp along
   the 237 km; rails as head, web and foot; concrete sleepers (1840 per km) only near the focus. */
function ballastGeo(x0, x1, z, top = 3.4, hgt = 0.45) {
  const P = [], U = [], s = top / 2, b = s + hgt * 1.5, prof = [[-b, 0], [-s, hgt], [s, hgt], [b, 0]];
  const across = [0, Math.hypot(b - s, hgt)]; across.push(across[1] + top); across.push(across[2] + across[1]);
  for (let a = x0; a < x1 - 1e-6; a = Math.min(x1, Math.floor(a / KM) * KM + KM)) {
    const e = Math.min(x1, Math.floor(a / KM) * KM + KM), ua = a - Math.floor(a / KM) * KM, ue = ua + (e - a);
    for (let q = 0; q < 3; q++) {
      const [z0, y0] = prof[q], [z1, y1] = prof[q + 1], v0 = across[q], v1 = across[q + 1];
      P.push(a, y0, z + z0, e, y0, z + z0, e, y1, z + z1, a, y0, z + z0, e, y1, z + z1, a, y1, z + z1);
      U.push(ua, v0, ue, v0, ue, v1, ua, v0, ue, v1, ua, v1);
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2)); g.computeVertexNormals(); return g;
}
let M = {};
function materials() {
  M.ballast = mat("#ffffff", { map: texR("ballast", 1, 1), normalMap: texR("ballast_n", 1, 1, false), normalScale: new THREE.Vector2(1.2, 1.2), roughness: 0.95 });
  M.concrete = mat("#ffffff", { map: texR("concrete", 0.5, 0.5), normalMap: texR("concrete_n", 0.5, 0.5, false), roughness: 0.9 });
  M.sleeper = mat("#b7b3aa", { map: texR("concrete", 1, 0.3), roughness: 0.9 });
  M.railTop = mat("#c8ccd2", { metalness: 0.95, roughness: 0.22 });
  M.railSide = mat("#5b4535", { metalness: 0.4, roughness: 0.8 });
  M.mast = mat("#bdbab2", { map: texR("concrete", 0.2, 2), roughness: 0.85 });
  M.steel = mat("#8d949c", { metalness: 0.7, roughness: 0.45 });
  M.dark = mat("#1b1f24", { roughness: 0.6, metalness: 0.3 });
}
function rails(grp, x0, x1, z) {
  const len = x1 - x0, cx = (x0 + x1) / 2;
  for (const s of [-1, 1]) {
    grp.add(box(len, 0.045, 0.075, M.railTop, cx, RAIL_TOP - 0.022, z + s * G2, false));
    grp.add(box(len, 0.11, 0.018, M.railSide, cx, RAIL_TOP - 0.1, z + s * G2, false));
    grp.add(box(len, 0.014, 0.15, M.railSide, cx, 0.562, z + s * G2, false));
  }
}
function track(grp, x0, x1, z) {
  const b = new THREE.Mesh(ballastGeo(x0, x1, z), M.ballast); b.receiveShadow = true; grp.add(b); rails(grp, x0, x1, z);
  TRACKS.push([x0, x1, z]);
}
function diag(grp, xa, za, xb, zb) {      // turnout: ballast and rails from one track to another
  const len = Math.hypot(xb - xa, zb - za), ang = Math.atan2(zb - za, xb - xa), g = new THREE.Group();
  const b = new THREE.Mesh(ballastGeo(-len / 2, len / 2, 0, 3.2), M.ballast); b.receiveShadow = true; g.add(b); rails(g, -len / 2, len / 2, 0);
  g.position.set((xa + xb) / 2, 0, (za + zb) / 2); g.rotation.y = -ang; grp.add(g);
}
const TRACKS = [];                            // [x0, x1, z] of every straight track, for the sleepers

/* sleepers near the focus: one instanced mesh, refilled when the focus moves 100 m */
const SLP_N = 9000; let sleepers, slpAt = null;
function buildSleepers() {
  const g = new THREE.BoxGeometry(0.28, 0.2, 2.7); g.translate(0, 0.45, 0);
  sleepers = new THREE.InstancedMesh(g, M.sleeper, SLP_N); sleepers.receiveShadow = true; sleepers.frustumCulled = false; scene.add(sleepers);
}
function placeSleepers(fx) {
  const c = Math.round(fx / 100) * 100; if (slpAt === c) return; slpAt = c;
  let n = 0;
  for (const [x0, x1, z] of TRACKS) {
    const a = Math.max(x0, c - 450), b = Math.min(x1, c + 450);
    for (let x = Math.ceil(a / 0.543) * 0.543; x < b && n < SLP_N; x += 0.543) { V3.set(x, 0, z); M4.compose(V3, Q.identity(), SC); sleepers.setMatrixAt(n++, M4); }
  }
  sleepers.count = n; sleepers.instanceMatrix.needsUpdate = true;
}

/* station buildings: plastered walls with windows drawn on a canvas */
function facadeTex(big) {
  return canvasTex((c, W, H) => {
    c.fillStyle = big ? "#e3dccd" : "#dcd5c6"; c.fillRect(0, 0, W, H);
    for (let i = 0; i < 1600; i++) { c.fillStyle = `rgba(0,0,0,${Math.random() * 0.05})`; c.fillRect(Math.random() * W, Math.random() * H, 3, 3); }
    c.fillStyle = "#b9ae98"; c.fillRect(0, H - 28, W, 28);
    const rows = big ? 2 : 1, cols = big ? 14 : 6, ww = W / cols;
    for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) {
      const x = k * ww + ww * 0.22, y = (r + 0.25) * (H - 28) / rows, w = ww * 0.56, h = (H - 28) / rows * 0.55;
      c.fillStyle = "#cfc6b2"; c.fillRect(x - 5, y - 5, w + 10, h + 10);
      const gr = c.createLinearGradient(x, y, x + w, y + h); gr.addColorStop(0, "#26313c"); gr.addColorStop(0.6, "#3f5163"); gr.addColorStop(1, "#1b232b");
      c.fillStyle = gr; c.fillRect(x, y, w, h); c.fillStyle = "#e9e4d8"; c.fillRect(x + w / 2 - 2, y, 4, h); c.fillRect(x, y + h * 0.35, w, 3);
    }
  }, 1024, 256);
}
function buildLine() {
  const L = SIM.LEN * KM, grp = new THREE.Group();
  track(grp, 0, L, TRZ[1]); track(grp, 0, L, TRZ[2]);
  const edgeM = mat("#d9c24a", { roughness: 0.7 }), roofM = mat("#aeb4ba", { metalness: 0.55, roughness: 0.4 }), wallB = facadeTex(true), wallS = facadeTex(false);
  SIM.ST.forEach((st, i) => {
    const k = st.k * KM, h = SIM.yardHalf(st) * KM, th = SIM.THR * KM;
    const sid = [["3", 1], ["4", 2], ["5", 3], ["6", 4]].filter(([, need]) => !st.op && st.y >= need).map(([n]) => n);
    for (const n of sid) {
      const z = SIDZ[n], zm = TRZ[z < 0 ? 1 : 2];
      track(grp, Math.max(0, k - h), Math.min(L, k + h), z);
      if (k - h - th > 0) diag(grp, k - h - th, zm, k - h, z);
      if (k + h + th < L) diag(grp, k + h, z, k + h + th, zm);
    }
    /* platforms beside the outermost track on each side, 1.1 m high; 400 m at stations, the halt's length at halts */
    const pl = Math.min(2 * h, 400), zOut = s => Math.max(...[2.05, ...sid.map(n => SIDZ[n] * s).filter(v => v > 0)]);
    for (const s of [-1, 1]) {
      const z = s * (zOut(s) + 1.75 + 2.4), p = box(pl, 1.1, 4.8, M.concrete, k, 0.55, z); grp.add(p);
      grp.add(box(pl, 0.012, 0.35, edgeM, k, 1.106, z - s * 2.0, false));
      if (st.big) {        // canopy on columns over the platform
        const cl = Math.min(pl, 160);
        for (let x = k - cl / 2; x <= k + cl / 2 + 0.1; x += 12) grp.add(box(0.25, 3.4, 0.25, M.steel, x, 2.8, z + s * 0.8));
        grp.add(box(cl + 2, 0.18, 4.2, roofM, k, 4.6, z + s * 0.4));
      }
    }
    if (!st.op) {     // station building on the track I side, larger at large stations
      const bw = st.big ? 64 : 24, bd = st.big ? 16 : 10, bh = st.big ? 10 : 5.5, z = -(zOut(-1) + 4.15 + 2.4 + 6 + bd / 2);
      const wm = mat("#ffffff", { map: (st.big ? wallB : wallS), roughness: 0.9 }), side = mat(st.big ? "#e3dccd" : "#dcd5c6", { roughness: 0.9 });
      const b = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), [side, side, roofM, roofM, wm, wm]); b.position.set(k, bh / 2, z); b.castShadow = b.receiveShadow = true; grp.add(b);
      grp.add(box(bw + 1.2, 0.5, bd + 1.2, roofM, k, bh + 0.25, z));
      grp.add(box(bw + 8, 0.06, bd + 10, M.concrete, k, 0.03, z, false));
    }
    const lb = label(SIM.stName(st), 44, "#e6ebf5", "rgba(11,18,32,0.72)", st.big ? 2.0 : st.op ? 1.1 : 1.5);
    lb.position.set(k, st.op ? 9 : st.big ? 20 : 12, -(zOut(-1) + 14)); lb.userData.st = i; grp.add(lb); stLabels.push(lb);
  });
  return grp;
}

/* ---------- overhead line: concrete masts every 65 m with cantilevers; catenary wire with droppers, built near the focus ---------- */
const MAST_N = 260, MAST_STEP = 65, CW = 6.25, MW = 7.65;
function buildMasts() {
  const mast = new THREE.CylinderGeometry(0.15, 0.22, 9.6, 10); mast.translate(0, 4.8, 0);
  mastsL = new THREE.InstancedMesh(mast, M.mast, MAST_N); mastsR = new THREE.InstancedMesh(mast, M.mast, MAST_N);
  const arm = new THREE.CylinderGeometry(0.035, 0.035, 1, 6); arm.rotateX(Math.PI / 2);
  mastsL.userData.arm = new THREE.InstancedMesh(arm, M.steel, MAST_N * 2); mastsR.userData.arm = new THREE.InstancedMesh(arm, M.steel, MAST_N * 2);
  for (const x of [mastsL, mastsR, mastsL.userData.arm, mastsR.userData.arm]) { x.castShadow = true; x.frustumCulled = false; scene.add(x); }
  wires = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: "#3a3f46" })); wires.frustumCulled = false; scene.add(wires);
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
      const zo = outerZ(km, s), z = s * (zo + 3.1), reach = zo + 3.1 - 2.05 + 0.6;
      V3.set(x, ok ? 0 : -60, z); M4.compose(V3, Q.identity(), SC); im.setMatrixAt(i, M4);
      for (const [y, q] of [[MW + 0.3, 0], [CW + 0.4, 1]]) {      // two cantilever tubes reaching over the main track
        V3.set(x, ok ? y : -60, s * (zo + 3.1 - reach / 2)); SC.set(1, 1, reach); M4.compose(V3, Q, SC); im.userData.arm.setMatrixAt(i * 2 + q, M4); SC.set(1, 1, 1);
      }
    }
  }
  for (const m of [mastsL, mastsR, mastsL.userData.arm, mastsR.userData.arm]) m.instanceMatrix.needsUpdate = true;
  const c = Math.round(fx / 1000) * 1000; if (wireAt === c) return; wireAt = c;
  const P = [], a0 = Math.max(0, Math.floor((c - 7000) / MAST_STEP) * MAST_STEP), a1 = Math.min(SIM.LEN * KM, c + 7000);
  for (const [tx0, tx1, z] of TRACKS) {
    for (let x = Math.max(a0, Math.ceil(tx0 / MAST_STEP) * MAST_STEP); x + MAST_STEP <= Math.min(a1, tx1); x += MAST_STEP) {
      const st = ((x / MAST_STEP) % 2 ? 0.3 : -0.3), st2 = -st, N = 8;        // contact wire staggered ±0.3 m from mast to mast
      for (let q = 0; q < N; q++) {
        const f0 = q / N, f1 = (q + 1) / N, y0 = MW - 1.1 * 4 * f0 * (1 - f0), y1 = MW - 1.1 * 4 * f1 * (1 - f1);
        P.push(x + f0 * MAST_STEP, y0, z, x + f1 * MAST_STEP, y1, z);
        P.push(x + f0 * MAST_STEP, CW, z + st + (st2 - st) * f0, x + f1 * MAST_STEP, CW, z + st + (st2 - st) * f1);
        if (q > 0) P.push(x + f0 * MAST_STEP, y0, z, x + f0 * MAST_STEP, CW, z + st + (st2 - st) * f0);
      }
    }
  }
  wires.geometry.dispose(); wires.geometry = new THREE.BufferGeometry(); wires.geometry.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
}

/* ---------- landscape: steppe soil, poplar windbreaks along the fields, low shrubs ---------- */
const TREE_N = 900, SHRUB_N = 1400, TREE_STEP = 8;
let trees, crowns, shrubs;
function crownGeo() {        // a slim poplar crown: a stretched icosphere with its vertices pushed in and out
  const g = new THREE.IcosahedronGeometry(1, 3), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), n = 0.82 + 0.3 * rnd(i * 3.1) ; p.setXYZ(i, x * 1.5 * n, y * 6 * (0.9 + 0.1 * n) + 8, z * 1.5 * n); }
  g.computeVertexNormals(); return g;
}
function buildLandscape() {
  const trunk = new THREE.CylinderGeometry(0.12, 0.25, 4, 6); trunk.translate(0, 2, 0);
  trees = new THREE.InstancedMesh(trunk, mat("#4b3a2a"), TREE_N);
  crowns = new THREE.InstancedMesh(crownGeo(), mat("#ffffff", { roughness: 0.95 }), TREE_N); crowns.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(TREE_N * 3), 3);
  const sg = new THREE.IcosahedronGeometry(0.7, 1); sg.scale(1, 0.55, 1); sg.translate(0, 0.3, 0);
  shrubs = new THREE.InstancedMesh(sg, mat("#ffffff", { roughness: 1 }), SHRUB_N); shrubs.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(SHRUB_N * 3), 3);
  for (const x of [trees, crowns, shrubs]) { x.castShadow = true; x.receiveShadow = true; x.frustumCulled = false; scene.add(x); }
}
const nearestSt = km => { let b = 1e9, k0 = 0; for (const st of SIM.ST) { const d = Math.abs(st.k - km); if (d < b) { b = d; k0 = st.k; } } return k0; };
const LEAF = [new THREE.Color("#55703a"), new THREE.Color("#6d7f3e"), new THREE.Color("#7c7a45"), new THREE.Color("#4d6634")], SHR = [new THREE.Color("#8a8455"), new THREE.Color("#6f7449"), new THREE.Color("#9a8f63")];
let landAt = null;
function placeLandscape(fx) {
  const c = Math.round(fx / 50) * 50; if (landAt === c) return; landAt = c;
  const i0 = Math.floor(c / TREE_STEP) - TREE_N / 4, Cc = new THREE.Color();
  for (let q = 0; q < TREE_N; q++) {
    const row = q % 2, i = i0 + (q >> 1), x = i * TREE_STEP + rnd(i * 7 + row) * 3, gap = rnd(i * 3 + row * 11) < 0.15 || Math.abs(x / KM - nearestSt(x / KM)) < 0.8;
    const z = (row ? 1 : -1) * (46 + rnd(i + row * 5) * 5), sc = 0.75 + rnd(i * 5 + row) * 0.55;
    Q.setFromAxisAngle(YAX, rnd(i) * 6.28); V3.set(x, gap ? -80 : 0, z); SC.set(sc, sc * (0.85 + rnd(i * 9) * 0.3), sc); M4.compose(V3, Q, SC);
    trees.setMatrixAt(q, M4); crowns.setMatrixAt(q, M4); crowns.setColorAt(q, Cc.copy(LEAF[Math.floor(rnd(i * 13 + row) * 4)]).multiplyScalar(0.85 + rnd(i * 17) * 0.3));
  }
  for (let q = 0; q < SHRUB_N; q++) {
    const i = Math.floor(c / 9) - SHRUB_N / 2 + q, x = i * 9 + rnd(i * 2.3) * 9, side = rnd(i * 1.7) < 0.5 ? -1 : 1, z = side * (18 + rnd(i * 4.1) * 120);
    const near = Math.abs(z) < 30 && Math.abs(x / KM - nearestSt(x / KM)) < 0.9, sc = 0.6 + rnd(i * 6.1) * 1.4;
    Q.setFromAxisAngle(YAX, rnd(i * 8) * 6.28); V3.set(x, near ? -80 : 0, z); SC.set(sc, sc, sc); M4.compose(V3, Q, SC);
    shrubs.setMatrixAt(q, M4); shrubs.setColorAt(q, SHR[Math.floor(rnd(i * 5.5) * 3)]);
  }
  SC.set(1, 1, 1);
  for (const m of [trees, crowns, shrubs]) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
}

/* distant ranges on both horizons, softened by the haze; they move with the camera along the line */
let hills;
function buildHills() {
  const N = 256, P = [], I = [], R = 9000;
  for (let i = 0; i <= N; i++) {
    const a = i / N * Math.PI * 2, x = Math.cos(a), z = Math.sin(a);
    const h = Math.max(0, (Math.abs(z) > 0.25 ? 1 : 0) * (180 + 420 * Math.abs(Math.sin(a * 3.1) * 0.6 + Math.sin(a * 11.7) * 0.25 + Math.sin(a * 29.3) * 0.12)) * (z > 0 ? 1.4 : 0.8));
    P.push(x * R, -40, z * R, x * R, h, z * R);
    if (i < N) { const b = i * 2; I.push(b, b + 2, b + 1, b + 1, b + 2, b + 3); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I); g.computeVertexNormals();
  hills = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: "#7f8fa3", side: THREE.DoubleSide, fog: false, transparent: true, opacity: 0.55, depthWrite: false })); hills.renderOrder = 0; scene.add(hills);
}

/* km posts: a white post every km on the track II side, its number shown when near */
function buildKmPosts() {
  const n = Math.floor(SIM.LEN) + 1, g = new THREE.BoxGeometry(0.16, 1.4, 0.16); g.translate(0, 0.7, 0);
  kmPosts = new THREE.InstancedMesh(g, mat("#f2f5fa"), n);
  for (let k = 0; k < n; k++) { V3.set(k * KM, 0, 2.05 + 3.9); M4.compose(V3, Q.identity(), SC); kmPosts.setMatrixAt(k, M4); }
  scene.add(kmPosts); kmPosts.userData.lab = new Map();
}
function placeKmLabels(fx) {
  const want = new Set(); for (let k = Math.max(0, Math.round(fx / KM) - 1); k <= Math.min(SIM.LEN, Math.round(fx / KM) + 1); k++) want.add(k);
  const m = kmPosts.userData.lab;
  for (const [k, s] of m) if (!want.has(k)) { scene.remove(s); dispose(s); m.delete(k); }
  for (const k of want) if (!m.has(k)) { const s = label(String(k), 40, "#0a1120", "rgba(242,245,250,0.95)", 0.32); s.position.set(k * KM, 1.75, 5.95); scene.add(s); m.set(k, s); }
}

/* ---------- trains ----------
   Car bodies are extruded from a cross-section with a rounded roof; their sides carry a livery drawn on a canvas
   (windows, doors, stripes; the windows glow at night). Every car has two bogies with four wheels that turn with
   the distance run; electric locomotives, the high-speed head car and every other suburban car carry a pantograph. */
const BASE = RAIL_TOP + 0.95;
const KIND = {
  speed: { w: 3.15, h: 3.75, r: 0.9 }, pass: { w: 3.25, h: 4.05, r: 0.8 }, sub: { w: 3.3, h: 4.0, r: 0.7 },
  locoP: { w: 3.2, h: 3.95, r: 0.45 }, locoF: { w: 3.2, h: 3.95, r: 0.45 }, box: { w: 3.15, h: 3.6, r: 0.25 }, gond: { w: 3.2, h: 2.1 }, tank: { w: 3.0, h: 3.0 }
};
function bodyGeo(len, w, h, r) {
  const s = new THREE.Shape(), hw = w / 2;
  s.moveTo(-hw + 0.08, 0); s.lineTo(hw - 0.08, 0); s.lineTo(hw, 0.25); s.lineTo(hw, h - r); s.quadraticCurveTo(hw, h, hw - r * 1.4, h); s.lineTo(-hw + r * 1.4, h); s.quadraticCurveTo(-hw, h, -hw, h - r); s.lineTo(-hw, 0.25); s.closePath();
  const uv = {
    generateTopUV: (g, v, a, b, c) => [a, b, c].map(i => new THREE.Vector2(v[i * 3] / w + 0.5, v[i * 3 + 1] / h)),
    generateSideWallUV: (g, v, a, b, c, d) => [a, b, c, d].map(i => new THREE.Vector2(v[i * 3 + 2] / len, v[i * 3 + 1] / h))
  };
  const g = new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false, UVGenerator: uv, curveSegments: 6 });
  g.translate(0, 0, -len / 2); g.rotateY(Math.PI / 2); return g;
}
function gondGeo(len, w, h) {          // open wagon: a U section
  const s = new THREE.Shape(), hw = w / 2, t = 0.08;
  s.moveTo(-hw, 0); s.lineTo(hw, 0); s.lineTo(hw, h); s.lineTo(hw - t, h); s.lineTo(hw - t, 0.25); s.lineTo(-hw + t, 0.25); s.lineTo(-hw + t, h); s.lineTo(-hw, h); s.closePath();
  const uv = { generateTopUV: (g, v, a, b, c) => [a, b, c].map(i => new THREE.Vector2(v[i * 3] / w + 0.5, v[i * 3 + 1] / h)), generateSideWallUV: (g, v, a, b, c, d) => [a, b, c, d].map(i => new THREE.Vector2(v[i * 3 + 2] / len, v[i * 3 + 1] / h)) };
  const g = new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false, UVGenerator: uv }); g.translate(0, 0, -len / 2); g.rotateY(Math.PI / 2); return g;
}
function tankGeo(len, w) {
  const g = new THREE.CylinderGeometry(w / 2, w / 2, len - 0.6, 24, 1, false); g.rotateZ(Math.PI / 2); g.translate(0, w / 2 + 0.55, 0);
  const cap = new THREE.SphereGeometry(w / 2, 20, 10); cap.scale(0.35, 1, 1);
  const c1 = cap.clone().translate(-(len - 0.6) / 2, w / 2 + 0.55, 0), c2 = cap.clone().translate((len - 0.6) / 2, w / 2 + 0.55, 0);
  const dome = new THREE.CylinderGeometry(0.45, 0.5, 0.5, 14).translate(0, w + 0.75, 0), frame = new THREE.BoxGeometry(len - 0.4, 0.35, w * 0.8).translate(0, 0.35, 0);
  return merge([g, c1, c2, dome, frame]);
}
function merge(list) {         // non-indexed merge of position, normal and uv, enough for these few parts
  const gs = list.map(g => g.index ? g.toNonIndexed() : g), out = new THREE.BufferGeometry();
  for (const n of ["position", "normal", "uv"]) {
    const sz = n === "uv" ? 2 : 3, arr = new Float32Array(gs.reduce((s, g) => s + g.attributes.position.count * sz, 0)); let o = 0;
    for (const g of gs) { const a = g.attributes[n]; if (a) arr.set(a.array, o); o += g.attributes.position.count * sz; }
    out.setAttribute(n, new THREE.BufferAttribute(arr, sz));
  }
  return out;
}
/* liveries: the side of a car is the canvas, length along x, height along y (bottom of the canvas = floor) */
function livery(kind) {
  const W = 1024, H = 256;
  const draw = (c, glow) => {
    const Y = f => H - f * H, band = (a, b, col) => { c.fillStyle = col; c.fillRect(0, Y(b), W, (b - a) * H); };
    const win = (x, a, b, w, frame) => { if (glow) { c.fillStyle = "#fff"; c.fillRect(x, Y(b), w, (b - a) * H); return; } if (frame) { c.fillStyle = frame; c.fillRect(x - 3, Y(b) - 3, w + 6, (b - a) * H + 6); } const g = c.createLinearGradient(x, Y(b), x + w * 0.6, Y(a)); g.addColorStop(0, "#5d7385"); g.addColorStop(0.45, "#1d2730"); g.addColorStop(1, "#11171d"); c.fillStyle = g; c.fillRect(x, Y(b), w, (b - a) * H); };
    const door = (x, w, col) => { if (glow) { c.fillStyle = "#fff"; c.fillRect(x + w * 0.2, Y(0.74), w * 0.6, 0.16 * H); return; } c.strokeStyle = "rgba(0,0,0,0.55)"; c.lineWidth = 3; c.strokeRect(x, Y(0.86), w, 0.8 * H); c.fillStyle = col; c.fillRect(x + 2, Y(0.86) + 2, w - 4, 0.8 * H - 4); win(x + w * 0.2, 0.58, 0.74, w * 0.6); c.beginPath(); c.moveTo(x + w / 2, Y(0.86)); c.lineTo(x + w / 2, Y(0.06)); c.stroke(); };
    if (glow) { c.fillStyle = "#000"; c.fillRect(0, 0, W, H); }
    else {
      const base = { speed: "#eef1f3", pass: "#dfe3e5", sub: "#2e6a3b", locoP: "#9a2424", locoF: "#9a2424", box: "#6a3d2a", gond: "#5d3b29", tank: "#2a2c2f" }[kind];
      c.fillStyle = base; c.fillRect(0, 0, W, H);
      for (let i = 0; i < 2500; i++) { c.fillStyle = `rgba(${Math.random() < 0.5 ? "0,0,0" : "255,255,255"},${Math.random() * 0.035})`; c.fillRect(Math.random() * W, Math.random() * H, 4, 2); }
      const dirt = c.createLinearGradient(0, H, 0, H * 0.55); dirt.addColorStop(0, "rgba(70,55,40,0.45)"); dirt.addColorStop(1, "rgba(70,55,40,0)"); c.fillStyle = dirt; c.fillRect(0, H * 0.55, W, H * 0.45);
      band(0, 0.06, "#2a2d31"); if (kind !== "gond") band(0.9, 1, "#7d838a");
    }
    if (kind === "speed") {
      if (!glow) { band(0.38, 0.45, "#1b5fa8"); band(0.46, 0.48, "#5aa7dc"); }
      win(60, 0.52, 0.72, W - 120); if (!glow) { c.fillStyle = "#eef1f3"; for (let x = 60; x < W - 60; x += 58) c.fillRect(x, Y(0.72), 5, 0.2 * H); }
      door(W - 70, 44, "#e7eaec");
    } else if (kind === "pass") {
      if (!glow) { band(0.22, 0.31, "#1f4f78"); band(0.315, 0.335, "#b1222a"); }
      for (let k = 0; k < 11; k++) win(100 + k * 76, 0.5, 0.74, 52, "#c9ced2");
      door(14, 56, "#d6dade"); door(W - 70, 56, "#d6dade");
    } else if (kind === "sub") {
      if (!glow) { band(0.48, 0.8, "#e7dfc4"); band(0.45, 0.48, "#c9a43a"); }
      for (let k = 0; k < 14; k++) if (k % 5 !== 2) win(40 + k * 70, 0.52, 0.76, 48, "#d8d1b6");
      door(W * 0.27 - 40, 80, "#2a5f35"); door(W * 0.73 - 40, 80, "#2a5f35");
    } else if (kind === "locoP" || kind === "locoF") {
      if (!glow) { band(0.3, 0.38, "#c9c9c4"); c.fillStyle = "rgba(0,0,0,0.5)"; for (let x = 260; x < W - 260; x += 14) c.fillRect(x, Y(0.82), 6, 0.3 * H); }
      win(70, 0.6, 0.8, 90, "#7a1d1d"); win(W - 160, 0.6, 0.8, 90, "#7a1d1d"); door(180, 46, "#8a2020"); door(W - 226, 46, "#8a2020");
    } else if (kind === "box" && !glow) {
      c.fillStyle = "rgba(0,0,0,0.28)"; for (let x = 0; x < W; x += 34) c.fillRect(x, Y(0.92), 7, 0.86 * H);
      c.strokeStyle = "rgba(0,0,0,0.5)"; c.lineWidth = 5; c.strokeRect(W * 0.38, Y(0.88), W * 0.24, 0.8 * H);
      c.fillStyle = "rgba(240,240,235,0.85)"; c.fillRect(W * 0.1, Y(0.5), 90, 12); c.fillRect(W * 0.1, Y(0.43), 60, 10); c.fillRect(W * 0.78, Y(0.5), 80, 12);
    } else if (kind === "gond" && !glow) {
      c.fillStyle = "rgba(0,0,0,0.35)"; for (let x = 0; x < W; x += 85) c.fillRect(x, 0, 12, H);
      for (let i = 0; i < 60; i++) { c.fillStyle = `rgba(130,70,30,${Math.random() * 0.4})`; c.fillRect(Math.random() * W, Math.random() * H, 30 + Math.random() * 60, 8 + Math.random() * 30); }
    } else if (kind === "tank" && !glow) {
      for (let i = 0; i < 40; i++) { c.fillStyle = `rgba(120,120,115,${Math.random() * 0.25})`; c.fillRect(Math.random() * W, Math.random() * H, 80 + Math.random() * 120, 20 + Math.random() * 40); }
    }
  };
  const map = canvasTex(c => draw(c, false), W, H), glow = canvasTex(c => draw(c, true), W, H);
  return { map, glow };
}
function capTex(kind) {         // the end walls: a cab front with its windscreen, or a gangway door
  return canvasTex((c, W, H) => {
    const base = { speed: "#eef1f3", pass: "#dfe3e5", sub: "#2e6a3b", locoP: "#9a2424", locoF: "#9a2424", box: "#6a3d2a", gond: "#5d3b29", tank: "#2a2c2f" }[kind];
    c.fillStyle = base; c.fillRect(0, 0, W, H); c.fillStyle = "#2a2d31"; c.fillRect(0, H * 0.94, W, H * 0.06);
    if (kind === "locoP" || kind === "locoF" || kind === "sub") {
      if (kind === "sub") { c.fillStyle = "#d9b23a"; c.fillRect(0, H * 0.45, W, H * 0.3); }
      const g = c.createLinearGradient(0, H * 0.18, 0, H * 0.42); g.addColorStop(0, "#506273"); g.addColorStop(1, "#141b22"); c.fillStyle = g;
      c.fillRect(W * 0.12, H * 0.18, W * 0.34, H * 0.24); c.fillRect(W * 0.54, H * 0.18, W * 0.34, H * 0.24);
      c.fillStyle = "#f3eccc"; c.beginPath(); c.arc(W * 0.2, H * 0.78, W * 0.05, 0, 7); c.arc(W * 0.8, H * 0.78, W * 0.05, 0, 7); c.fill();
    } else { c.fillStyle = "rgba(0,0,0,0.35)"; c.fillRect(W * 0.36, H * 0.1, W * 0.28, H * 0.82); }
  }, 128, 160);
}
let wheels, bogies, pantos, gangs, headL, tailL, noseM, scrM;
function buildTrains() {
  for (const k in KIND) {
    const K = KIND[k], len = { speed: 24, pass: 24.3, sub: 25.6, locoP: 21, locoF: 14.0, box: 13.9, gond: 13.9, tank: 13.9 }[k];
    const geo = k === "gond" ? gondGeo(len, K.w, K.h) : k === "tank" ? tankGeo(len, K.w) : bodyGeo(len, K.w, K.h, K.r);
    const L = livery(k), side = mat("#ffffff", { map: L.map, roughness: k === "tank" ? 0.5 : 0.45, metalness: k === "speed" || k === "tank" ? 0.25 : 0.1, emissive: new THREE.Color("#ffdca0"), emissiveMap: L.glow, emissiveIntensity: 0 });
    const cap = mat("#ffffff", { map: capTex(k), roughness: 0.5 });
    const m = new THREE.InstancedMesh(geo, k === "tank" ? side : [cap, side], 220); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; m.count = 0; scene.add(m);
    trainMesh[k] = { m, len, K, side, uids: [] }; bodies.push(trainMesh[k]);
  }
  const wg = new THREE.CylinderGeometry(0.475, 0.475, 0.14, 18); wg.rotateX(Math.PI / 2);
  wheels = new THREE.InstancedMesh(wg, mat("#3a3634", { metalness: 0.8, roughness: 0.45 }), 6000);
  bogies = new THREE.InstancedMesh(new THREE.BoxGeometry(2.9, 0.55, 2.3), M.dark, 1600);
  const pg = merge([new THREE.BoxGeometry(1.6, 0.12, 1.4).translate(0, 0.06, 0), new THREE.BoxGeometry(1.5, 0.06, 0.06).rotateZ(0.65).translate(-0.1, 0.55, 0), new THREE.BoxGeometry(1.5, 0.06, 0.06).rotateZ(-0.65).translate(0.45, 1.4, 0), new THREE.BoxGeometry(0.1, 0.08, 1.8).translate(0.95, 1.95, 0)]);
  pantos = new THREE.InstancedMesh(pg, M.steel, 300);
  gangs = new THREE.InstancedMesh(new THREE.BoxGeometry(1.2, 2.6, 1.9), M.dark, 600);
  headL = new THREE.InstancedMesh(new THREE.SphereGeometry(0.13, 10, 8), new THREE.MeshBasicMaterial({ color: "#fff3cf" }), 120);
  tailL = new THREE.InstancedMesh(new THREE.SphereGeometry(0.1, 8, 6), new THREE.MeshBasicMaterial({ color: "#ff3b30" }), 120);
  const ns = new THREE.Shape(), K = KIND.speed; ns.moveTo(0, 0); ns.lineTo(0, K.h); ns.bezierCurveTo(3.5, K.h, 6.5, K.h * 0.6, 8.5, K.h * 0.16); ns.lineTo(8.5, 0.05); ns.lineTo(0, 0);
  const ng = new THREE.ExtrudeGeometry(ns, { depth: K.w - 0.5, bevelEnabled: true, bevelThickness: 0.25, bevelSize: 0.25, bevelSegments: 4, curveSegments: 16 }); ng.translate(0, 0, -(K.w - 0.5) / 2);
  { const p = ng.attributes.position; for (let i = 0; i < p.count; i++) { const f = Math.max(0, p.getX(i)) / 8.5; p.setZ(i, p.getZ(i) * (1 - 0.42 * f * f)); p.setY(i, p.getY(i) * (1 - 0.08 * f)); } ng.computeVertexNormals(); }   // narrow the nose towards its tip
  noseM = new THREE.InstancedMesh(ng, mat("#eef1f3", { roughness: 0.35, metalness: 0.25 }), 30);
  const sg = new THREE.BoxGeometry(2.6, 0.06, K.w - 0.9); sg.rotateZ(-0.42); scrM = new THREE.InstancedMesh(sg, mat("#141c24", { roughness: 0.15, metalness: 0.7 }), 30);
  for (const x of [wheels, bogies, pantos, gangs, headL, tailL, noseM, scrM]) { x.castShadow = x !== headL && x !== tailL; x.receiveShadow = true; x.frustumCulled = false; x.count = 0; scene.add(x); }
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
const kindOf = (t, i) => t.type === "speed" ? "speed" : t.type === "sub" ? "sub" : t.type === "pass" ? (i === 0 ? "locoP" : "pass") : i === 0 ? "locoF" : ["box", "box", "tank", "gond"][Math.floor(rnd(t.uid * 31 + i) * 4)];
const QW = new THREE.Quaternion(), QZ = new THREE.Quaternion(), ZAX = new THREE.Vector3(0, 0, 1);
function placeTrains(fk) {
  for (const b of bodies) { b.m.count = 0; b.uids = []; }
  let nw = 0, nb = 0, np = 0, ng = 0, nh = 0, nt = 0, nn = 0;
  const sel = SIM.SEL, seen = new Set();
  const put = (im, n, x, y, z, q, sx = 1) => { V3.set(x, y, z); SC.set(sx, 1, 1); M4.compose(V3, q, SC); im.setMatrixAt(n, M4); SC.set(1, 1, 1); };
  for (const t of SIM.S.trains) {
    if (Math.abs(t.s - fk) > NEAR && Math.abs(SIM.tailOf(t) - fk) > NEAR) continue;
    const T = t.ty, cl = T.len / T.cars / KM, spin = (t.s * KM / 0.475) % (Math.PI * 2);
    QZ.setFromAxisAngle(ZAX, -spin * t.dir);
    for (let i = 0; i < T.cars; i++) {
      const km = t.s - t.dir * (i + 0.5) * cl;
      if (km < -0.05 || km > SIM.LEN + 0.05) continue;
      const k = kindOf(t, i), B = trainMesh[k], [z, yaw] = zAt(t, km), x = km * KM, cs = Math.cos(yaw), sn = Math.sin(yaw);
      if (B.m.count >= 220) continue;
      Q.setFromAxisAngle(YAX, yaw + (t.dir < 0 ? Math.PI : 0));
      put(B.m, B.m.count, x, k === "tank" || k === "gond" ? RAIL_TOP + 0.95 : BASE, z, Q); B.uids.push(t.uid); B.m.count++;
      const half = B.len / 2, bo = k === "box" || k === "gond" || k === "tank" || k === "locoF" ? half - 1.9 : half - 3.3, ax = k === "box" || k === "gond" || k === "tank" ? 0.9 : 1.25;
      for (const bc of [-bo, bo]) {
        if (nb < 1600) put(bogies, nb++, x + bc * cs, RAIL_TOP + 0.55, z - bc * sn, Q);
        for (const a of [-ax, ax]) for (const g of [-G2, G2]) if (nw < 6000) {
          const d = bc + a; QW.copy(Q).multiply(QZ); put(wheels, nw++, x + d * cs + g * sn, RAIL_TOP + 0.475, z - d * sn + g * cs, QW);
        }
      }
      const panto = k === "locoP" || k === "locoF" || (k === "speed" && (i === 1 || i === T.cars - 2)) || (k === "sub" && i % 2 === 1);
      if (panto && np < 300) put(pantos, np++, x, BASE + B.K.h, z, Q);
      if (i < T.cars - 1 && (k === "speed" || k === "pass" || k === "sub") && ng < 600) { const gx = x - t.dir * cl * KM / 2 * cs; put(gangs, ng++, gx, BASE + 1.4, z + t.dir * cl * KM / 2 * sn, Q); }
    }
    /* the front: headlights, and the high-speed train's long nose with its windscreen; tail lights at the back */
    const [zf] = zAt(t, t.s), xf = t.s * KM, qd = new THREE.Quaternion().setFromAxisAngle(YAX, t.dir > 0 ? 0 : Math.PI);
    if (t.type === "speed" && nn < 30) { const xn = xf - t.dir * (cl * KM / 2 - 12.0); put(noseM, nn, xn, BASE, zf, qd); put(scrM, nn++, xn + t.dir * 2.3, BASE + KIND.speed.h * 0.8, zf, qd); }
    const tip = t.type === "speed" ? xf + t.dir * 0.4 : xf - t.dir * 0.5;
    for (const g of [-0.85, 0.85]) if (nh < 120) put(headL, nh++, tip + t.dir * 0.05, BASE + (t.type === "speed" ? 0.75 : 0.85), zf + g, Q.identity());
    const xt = SIM.tailOf(t) * KM + t.dir * 0.5, [zt] = zAt(t, SIM.tailOf(t));
    for (const g of [-1.1, 1.1]) if (nt < 120) put(tailL, nt++, xt - t.dir * 0.05, BASE + 0.9, zt + g, Q.identity());
    seen.add(t.uid);
    if (sel === "tr:" + t.uid) placeTag(t, xf, zf);
  }
  wheels.count = nw; bogies.count = nb; pantos.count = np; gangs.count = ng; headL.count = nh; tailL.count = nt; noseM.count = scrM.count = nn;
  for (const x of [wheels, bogies, pantos, gangs, headL, tailL, noseM, scrM, ...bodies.map(b => b.m)]) x.instanceMatrix.needsUpdate = true;
  for (const [uid, s] of labels) if (!seen.has(uid) || sel !== "tr:" + uid) { scene.remove(s); dispose(s); labels.delete(uid); }
}
/* the selected train: its number and speed above the head car */
function placeTag(t, x, z) {
  const txt = t.no + " · " + t_("v.kmh", { v: Math.round(t.v * 3.6) });
  let s = labels.get(t.uid);
  if (!s || s.userData.txt !== txt) { if (s) { scene.remove(s); dispose(s); } s = label(txt, 40, "#04121c", "rgba(73,214,255,0.92)", 0.8); s.userData.txt = txt; scene.add(s); labels.set(t.uid, s); }
  s.position.set(x, BASE + 7.5, z);
}

/* ---------- stage 2: signals, KPTSh-5/7 with sensors, base stations, radio links, fibre cables ----------
   Signals stand on the right of their track for the direction of travel (the outer side), their lamps show the aspect the
   2D model gives; KPTSh cabinets stand beside their block joint, the lamp on top shows the sensor state; base-station towers
   stand 30 m from the line on alternate sides, with an orange link to every train they serve; cable A runs on the track I
   side, cable B on the track II side, red where cut. Everything is drawn only near the focus. */
const SIG_N = 260, SEN_N = 160, BS_N = 16, LINK_N = 48;
const ASPC = {};
let sigMast, sigHead1, sigHead2, sigLamp, senBox, senLed, bsTower, bsAnt, bsHut, linkLines, linkDots, cableLines, picks2 = { sig: [], sen: [], bs: [] };
function latticeTex() {
  const t = canvasTex((c, W, H) => { c.clearRect(0, 0, W, H); c.strokeStyle = "#b8c0cc"; c.lineWidth = 5; c.beginPath(); c.moveTo(0, 0); c.lineTo(W, H); c.moveTo(W, 0); c.lineTo(0, H); c.moveTo(0, 2); c.lineTo(W, 2); c.stroke(); c.lineWidth = 8; c.beginPath(); c.moveTo(3, 0); c.lineTo(3, H); c.moveTo(W - 3, 0); c.lineTo(W - 3, H); c.stroke(); }, 64, 64);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1, 14); return t;
}
function buildStage2() {
  const add = (m, cast = true) => { m.castShadow = cast; m.receiveShadow = true; m.frustumCulled = false; m.count = 0; scene.add(m); return m; };
  const mast = new THREE.CylinderGeometry(0.09, 0.12, 5.4, 6); mast.translate(0, 2.7, 0);
  sigMast = add(new THREE.InstancedMesh(mast, mat("#c9d1df", { metalness: 0.4 }), SIG_N));
  const h1 = new THREE.BoxGeometry(0.38, 0.75, 0.55); h1.translate(0, 5.6, 0);
  const h2 = new THREE.BoxGeometry(0.38, 1.35, 0.55); h2.translate(0, 5.9, 0);
  sigHead1 = add(new THREE.InstancedMesh(h1, mat("#11161d"), SIG_N)); sigHead2 = add(new THREE.InstancedMesh(h2, mat("#11161d"), SIG_N));
  sigLamp = add(new THREE.InstancedMesh(new THREE.SphereGeometry(0.15, 10, 8), new THREE.MeshBasicMaterial({ color: "#ffffff" }), SIG_N * 2), false);
  sigLamp.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(SIG_N * 6), 3);
  const box = new THREE.BoxGeometry(0.7, 1.1, 0.5); box.translate(0, 0.55 + 0.3, 0);
  senBox = add(new THREE.InstancedMesh(box, mat("#2a3a58", { roughness: 0.6 }), SEN_N));
  senLed = add(new THREE.InstancedMesh(new THREE.SphereGeometry(0.12, 8, 6), new THREE.MeshBasicMaterial({ color: "#ffffff" }), SEN_N), false);
  senLed.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(SEN_N * 3), 3);
  const tw = new THREE.CylinderGeometry(0.35, 1.7, 32, 4, 1, true); tw.translate(0, 16, 0);
  bsTower = add(new THREE.InstancedMesh(tw, mat("#b8c0cc", { map: latticeTex(), alphaTest: 0.5, side: THREE.DoubleSide, metalness: 0.5 }), BS_N));
  const ant = new THREE.BoxGeometry(0.32, 1.6, 0.14); ant.translate(0, 31, 0.75);
  bsAnt = add(new THREE.InstancedMesh(ant, mat("#eef2f7"), BS_N * 3));
  bsAnt.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(BS_N * 9), 3);
  const hut = new THREE.BoxGeometry(3, 2.6, 2.4); hut.translate(2.6, 1.3, 0);
  bsHut = add(new THREE.InstancedMesh(hut, mat("#e2e6ec"), BS_N));
  const lg = new THREE.BufferGeometry(); lg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(LINK_N * 6), 3));
  linkLines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: "#ffb347", transparent: true, opacity: 0.55 })); linkLines.frustumCulled = false; scene.add(linkLines);
  linkDots = add(new THREE.InstancedMesh(new THREE.SphereGeometry(0.35, 8, 6), new THREE.MeshBasicMaterial({ color: "#ffd08a" }), LINK_N), false);
  const cg = new THREE.BufferGeometry(); cg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(400 * 6), 3)); cg.setAttribute("color", new THREE.BufferAttribute(new Float32Array(400 * 6), 3));
  cableLines = new THREE.LineSegments(cg, new THREE.LineBasicMaterial({ vertexColors: true })); cableLines.frustumCulled = false; scene.add(cableLines);
  for (const k in SIM.ASP) ASPC[k] = new THREE.Color(SIM.ASP[k]);
}
const DARK = new THREE.Color("#1a2333"), C_OFF = new THREE.Color("#5a1d1d"), C_FALSE = new THREE.Color("#d14cff"), C_LIT = new THREE.Color("#3d8bff"), C_IDLE = new THREE.Color("#7ee787"), C_BAD = new THREE.Color("#ff453a");
const C_ANT = new THREE.Color("#eef2f7"), C_CA = new THREE.Color("#5e5a52"), C_CUT = new THREE.Color("#ff453a"), C_DEAD = new THREE.Color("#3e3b36");
const BSZ = top => top ? -30 : 30;
function sideZ(tr, km, extra) { const s = tr === 1 ? -1 : 1; return s * (outerZ(km, s) + extra); }
function placeStage2(fk, now) {
  const T = SIM.T, S = SIM.S, near = (km, r) => Math.abs(km - fk) < r;
  /* signals */
  let n = 0, n1 = 0, n2 = 0, nl = 0; picks2.sig = [];
  for (const sg of T.sig) {
    if (!near(sg.km, 3) || n >= SIG_N) continue;
    const d = sg.tr === 2 ? 1 : -1, z = sg.sid ? SIDZ[sg.sid] + (sg.tr === 1 ? -2.1 : 2.1) : sideZ(sg.tr, sg.km, 2.3), x = sg.km * KM;
    Q.setFromAxisAngle(YAX, 0); V3.set(x, 0, z); M4.compose(V3, Q, SC); sigMast.setMatrixAt(n, M4);
    const two = sg.kind === "entry"; (two ? sigHead2 : sigHead1).setMatrixAt(two ? n2++ : n1++, M4);
    const a = SIM.aspect(sg), face = x - d * 0.3;
    V3.set(face, two ? 6.3 : 5.6, z); M4.compose(V3, Q, SC); sigLamp.setMatrixAt(nl, M4); sigLamp.setColorAt(nl++, ASPC[a] || DARK);
    if (two) { V3.set(face, 5.6, z); M4.compose(V3, Q, SC); sigLamp.setMatrixAt(nl, M4); sigLamp.setColorAt(nl++, a === "ЖЖ" ? ASPC["Ж"] : DARK); }
    picks2.sig.push(sg.key); n++;
    tag("sig:" + sg.key, sg.name, x, two ? 7.6 : 6.8, z, near(sg.km, 0.35), 0.45);
  }
  sigMast.count = n; sigHead1.count = n1; sigHead2.count = n2; sigLamp.count = nl;
  /* KPTSh-5/7 cabinets with their sensors */
  n = 0; picks2.sen = [];
  for (const s of T.sen) {
    if (!near(s.km, 3) || n >= SEN_N) continue;
    const z = sideZ(s.tr, s.km, 4.4), x = s.km * KM + (s.tr === 1 ? -6 : 6), st = SIM.senState(s), ok = SIM.senRoute(s), lit = SIM.senLit(s);
    V3.set(x, 0, z); M4.compose(V3, Q.identity(), SC); senBox.setMatrixAt(n, M4);
    V3.set(x, 1.5, z); M4.compose(V3, Q, SC); senLed.setMatrixAt(n, M4);
    senLed.setColorAt(n, st === "off" ? C_OFF : st === "false" ? C_FALSE : !ok ? C_BAD : lit ? C_LIT : C_IDLE);
    picks2.sen.push(s.key); n++;
    tag("sen:" + s.key, SIM.disp(s.id), x, 2.4, z, near(s.km, 0.3), 0.4);
  }
  senBox.count = senLed.count = n;
  /* base stations */
  n = 0; let na = 0; picks2.bs = []; const bsPos = {};
  for (const b of T.bs) {
    if (!near(b.km, NEAR + 2) || n >= BS_N) continue;
    const x = b.km * KM, z = BSZ(b.top), off = S.bsOff.has(b.i);
    V3.set(x, 0, z); M4.compose(V3, Q.identity(), SC); bsTower.setMatrixAt(n, M4); bsHut.setMatrixAt(n, M4);
    for (let k = 0; k < 3; k++) { Q.setFromAxisAngle(YAX, k * Math.PI * 2 / 3); M4.compose(V3, Q, SC); bsAnt.setMatrixAt(na, M4); bsAnt.setColorAt(na++, off ? C_BAD : C_ANT); }
    Q.identity(); bsPos[b.i] = [x, 31, z]; picks2.bs.push(b.i); n++;
    tag("bs:" + b.i, SIM.disp(b.id) + (off ? " ✕" : ""), x, 36, z, near(b.km, 4), 1.1);
  }
  bsTower.count = bsHut.count = n; bsAnt.count = na;
  /* radio links: train antenna to its base station, with a pulse travelling down the link */
  const lp = linkLines.geometry.attributes.position; let nk = 0;
  for (const t of S.trains) {
    if (nk >= LINK_N || t.bs == null || t.radioFail || !near(t.s, NEAR) || SIM.SEL !== "tr:" + t.uid) continue;
    const B = T.bs[t.bs]; if (!B) continue;
    const p = bsPos[t.bs] || [B.km * KM, 31, BSZ(B.top)], [z] = zAt(t, t.s), h = [t.s * KM - t.dir * 3, BASE + 4.3, z];
    lp.setXYZ(nk * 2, p[0], p[1], p[2]); lp.setXYZ(nk * 2 + 1, h[0], h[1], h[2]);
    const f = ((now / 900) + t.uid * 0.37) % 1;
    V3.set(p[0] + (h[0] - p[0]) * f, p[1] + (h[1] - p[1]) * f, p[2] + (h[2] - p[2]) * f); M4.compose(V3, Q, SC); linkDots.setMatrixAt(nk, M4);
    nk++;
  }
  linkLines.geometry.setDrawRange(0, nk * 2); lp.needsUpdate = true; linkDots.count = nk;
  /* fibre cables A and B, span by span */
  const cp = cableLines.geometry.attributes.position, cc = cableLines.geometry.attributes.color; let nc = 0;
  for (const g of T.seg) {
    if (g.k1 < fk - NEAR - 2 || g.k0 > fk + NEAR + 2 || nc >= 398) continue;
    const reach = SIM.nodeOk(g.a.i) || SIM.nodeOk(g.b.i);
    for (const [cab, z] of [["A", -26], ["B", 26]]) {
      const cut = (cab === "A" ? S.cutA : S.cutB).has(g.j), c = cut ? C_CUT : reach ? C_CA : C_DEAD;
      if (!cut) continue;                // the cables are buried: only a cut span is marked, in red
      cp.setXYZ(nc * 2, g.k0 * KM, 0.15, z); cp.setXYZ(nc * 2 + 1, g.k1 * KM, 0.15, z);
      cc.setXYZ(nc * 2, c.r, c.g, c.b); cc.setXYZ(nc * 2 + 1, c.r, c.g, c.b); nc++;
    }
  }
  cableLines.geometry.setDrawRange(0, nc * 2); cp.needsUpdate = cc.needsUpdate = true;
  for (const m of [sigMast, sigHead1, sigHead2, sigLamp, senBox, senLed, bsTower, bsAnt, bsHut, linkDots]) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
}
/* labels of fixed objects: made once, shown only when near */
const TAGS = new Map();
function tag(key, text, x, y, z, show, scale) {
  let s = TAGS.get(key);
  if (!show) { if (s) s.visible = false; return; }
  if (!s || s.userData.txt !== text) { if (s) { scene.remove(s); dispose(s); } s = label(text, 36, "#e6ebf5", "rgba(11,18,32,0.78)", scale); s.userData.txt = text; scene.add(s); TAGS.set(key, s); }
  s.position.set(x, y, z); s.visible = true; s.userData.seen = true;
}
function sweepTags() { for (const [k, s] of TAGS) { if (!s.userData.seen) s.visible = false; s.userData.seen = false; } }

/* ---------- stage 3: level crossings, road traffic, CCTV ----------
   Each crossing is built as a guarded crossing with automatic crossing signalling (the Instruction on signalling;
   Uzbek crossing rules, MinTrans order No. 4 of 10.03.2022): asphalt road with a rubber deck over the tracks, crossing
   lights (two red flashing, white flashing while open) facing the road on both sides, automatic barriers, barrier
   plates (УЗП) that rise from the road, the attendant's booth, barrier signals for the trains 50 m before the crossing
   on each track, and the "С" whistle sign 1 km before. Barriers, lights, plates and cars follow the 2D model. */
const XB = [];                // per crossing: { x, root, arms[], red[], white[], uzp[], bsig[] }
let carBody, carGlass, carWheel, camPole, camHead, xgPick = [];
function asphaltTex() {
  return canvasTex((c, W, H) => {
    c.fillStyle = "#4a4b4c"; c.fillRect(0, 0, W, H);
    for (let i = 0; i < 9000; i++) { const v = 50 + Math.random() * 60; c.fillStyle = `rgba(${v},${v},${v},0.5)`; c.fillRect(Math.random() * W, Math.random() * H, 2, 2); }
    for (let i = 0; i < 30; i++) { c.strokeStyle = "rgba(20,20,20,0.35)"; c.lineWidth = 2; c.beginPath(); let x = Math.random() * W, y = Math.random() * H; c.moveTo(x, y); for (let k = 0; k < 6; k++) { x += (Math.random() - 0.5) * 60; y += Math.random() * 40; c.lineTo(x, y); } c.stroke(); }
    c.fillStyle = "#e8e6df"; c.fillRect(8, 0, 10, H); c.fillRect(W - 18, 0, 10, H);
    for (let y = 0; y < H; y += 128) c.fillRect(W / 2 - 5, y, 10, 64);
  }, 256, 512);
}
function plateTex(txt, bg, fg) { return canvasTex((c, W, H) => { c.fillStyle = bg; c.fillRect(0, 0, W, H); c.strokeStyle = fg; c.lineWidth = 8; c.strokeRect(6, 6, W - 12, H - 12); c.fillStyle = fg; c.font = "700 150px 'IBM Plex Sans', sans-serif"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(txt, W / 2, H / 2 + 8); }, 256, 256); }
function armTex() { return canvasTex((c, W, H) => { for (let x = 0; x < W; x += 64) { c.fillStyle = (x / 64) % 2 ? "#f2f2ee" : "#d22b2b"; c.fillRect(x, 0, 64, H); } }, 512, 16); }
function buildCrossings() {
  const asph = asphaltTex(), roadM = mat("#ffffff", { map: asph, roughness: 0.9 }), deckM = mat("#2b2b2c", { roughness: 0.95 }), armM = mat("#ffffff", { map: armTex(), roughness: 0.5 });
  const postM = mat("#e9e9e4", { roughness: 0.6 }), blk = mat("#15181c"), boothM = mat("#d9d3c3"), sM = mat("#ffffff", { map: plateTex("С", "#f4f4f0", "#111") }), uzpM = mat("#e0b632", { metalness: 0.5, roughness: 0.5 });
  for (const x of SIM.XG) {
    const X0 = x.km * KM, root = new THREE.Group(); root.position.set(X0, 0, 0); scene.add(root);
    const zo = Math.max(outerZ(x.km, -1), outerZ(x.km, 1));
    const road = new THREE.Mesh(new THREE.PlaneGeometry(7, 600), roadM); road.material.map.repeat.set(1, 600 / 14); road.material.map.wrapT = THREE.RepeatWrapping;
    road.rotation.x = -Math.PI / 2; road.position.y = 0.03; road.receiveShadow = true; root.add(road);
    for (const z of [TRZ[1], TRZ[2]]) { const d = box(7, 0.09, 3.0, deckM, 0, RAIL_TOP - 0.05, z, false); root.add(d); }
    const B = { x: X0, root, arms: [], red: [], white: [], uzp: [], bsig: [], id: x.id };
    for (const s of [-1, 1]) {
      const zs = s * (zo + 8), xr = -s * 4.3;                  // traffic towards the tracks keeps right: the barrier stands on its right
      /* crossing light: post, two red lamps and a white one above, facing the oncoming road traffic */
      const post = box(0.14, 3.2, 0.14, postM, xr - s * 0.6, 1.6, zs - s * 0.4); root.add(post);
      const head = box(1.1, 0.42, 0.25, blk, xr - s * 0.6, 2.75, zs - s * 0.55); root.add(head);
      for (const dx of [-0.32, 0.32]) { const l = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 8), new THREE.MeshBasicMaterial({ color: "#331513" })); l.position.set(xr - s * 0.6 + dx, 2.75, zs - s * 0.7); root.add(l); B.red.push(l); }
      const w = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), new THREE.MeshBasicMaterial({ color: "#2a2f3a" })); w.position.set(xr - s * 0.6, 3.15, zs - s * 0.7); root.add(w); B.white.push(w);
      /* barrier: drive box and a 6.5 m striped arm pivoting about the road's axis */
      root.add(box(0.5, 1.0, 0.5, postM, xr, 0.5, zs));
      const piv = new THREE.Group(); piv.position.set(xr, 1.0, zs); if (s > 0) piv.rotation.y = Math.PI; root.add(piv);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(6.6, 0.11, 0.09), armM); arm.position.x = 3.3; arm.castShadow = true; piv.add(arm); B.arms.push(piv);
      /* barrier plates (УЗП) across the incoming lane, raised when the crossing is closed */
      const u = box(3.4, 0.08, 1.4, uzpM, -s * 1.75, 0.03, s * (zo + 5.2)); root.add(u); B.uzp.push(u);
    }
    /* the attendant's booth */
    const bz = -(zo + 15); root.add(box(4, 3, 3, boothM, 11, 1.5, bz)); root.add(box(4.6, 0.25, 3.6, mat("#5a6068"), 11, 3.1, bz));
    /* barrier signals for the trains 50 m before the crossing on each track, and the "С" sign 1 km before */
    for (const tr of [1, 2]) {
      const d = tr === 2 ? 1 : -1, z = (tr === 1 ? -1 : 1) * (outerZ(x.km - d * 0.05, tr === 1 ? -1 : 1) + 2.4), bx = -d * 50;
      root.add(box(0.12, 4.6, 0.12, postM, bx, 2.3, z)); root.add(box(0.36, 0.7, 0.5, blk, bx - d * 0.05, 4.4, z));
      const l = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), new THREE.MeshBasicMaterial({ color: "#1a2333" })); l.position.set(bx - d * 0.3, 4.4, z); root.add(l); B.bsig.push(l);
      const sx = -d * 1000; root.add(box(0.08, 2.2, 0.08, postM, sx, 1.1, z + (tr === 1 ? -1 : 1) * 1.2));
      const p = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.7), sM); p.position.set(sx - d * 0.05, 2.4, z + (tr === 1 ? -1 : 1) * 1.2); p.rotation.y = d > 0 ? -Math.PI / 2 : Math.PI / 2; root.add(p);
    }
    root.traverse(o => { if (o.isMesh) { o.castShadow = o.castShadow || false; o.receiveShadow = true; o.userData.xg = x.id; } });
    XB.push(B);
  }
  /* cars: one instanced mesh each for bodies, glass and wheels */
  const s = new THREE.Shape(); s.moveTo(-2.2, 0.25); s.lineTo(2.2, 0.25); s.quadraticCurveTo(2.35, 0.3, 2.3, 0.75); s.lineTo(1.25, 0.85); s.lineTo(0.55, 1.42); s.lineTo(-1.2, 1.44); s.lineTo(-2.15, 0.95); s.lineTo(-2.3, 0.4); s.closePath();
  const cg = new THREE.ExtrudeGeometry(s, { depth: 1.7, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.08, bevelSegments: 3 }); cg.translate(0, 0, -0.85); cg.rotateY(Math.PI / 2);
  carBody = new THREE.InstancedMesh(cg, mat("#ffffff", { roughness: 0.25, metalness: 0.6 }), 160); carBody.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(480), 3);
  const gg = new THREE.BoxGeometry(1.72, 0.5, 1.6); gg.translate(0, 1.12, 0.05); carGlass = new THREE.InstancedMesh(gg, mat("#1a232c", { roughness: 0.1, metalness: 0.8 }), 160);
  const wg = new THREE.CylinderGeometry(0.32, 0.32, 0.22, 14); wg.rotateZ(Math.PI / 2); carWheel = new THREE.InstancedMesh(wg, mat("#1d1d1d", { roughness: 0.8 }), 640);
  const pg = new THREE.CylinderGeometry(0.08, 0.1, 6, 8); pg.translate(0, 3, 0); camPole = new THREE.InstancedMesh(pg, M.steel, 60);
  const hg = new THREE.BoxGeometry(0.22, 0.22, 0.5); hg.translate(0, 6.1, 0.3); camHead = new THREE.InstancedMesh(hg, mat("#e9ecef", { roughness: 0.4 }), 60);
  for (const m of [carBody, carGlass, carWheel, camPole, camHead]) { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; m.count = 0; scene.add(m); }
}
const CARC = ["#f2f2ef", "#f2f2ef", "#c9ccd0", "#8e949a", "#1c1f24", "#2d3f5c", "#7a1f22", "#f2f2ef"].map(c => new THREE.Color(c));
function placeCrossings(fk, now) {
  const S = SIM.S, blink = Math.floor(now / 500) % 2;
  let nc = 0, nw = 0;
  const car = (x, z, dirZ, col) => {
    if (nc >= 160) return;
    Q.setFromAxisAngle(YAX, dirZ > 0 ? 0 : Math.PI); V3.set(x, 0, z); M4.compose(V3, Q, SC);
    carBody.setMatrixAt(nc, M4); carGlass.setMatrixAt(nc, M4); carBody.setColorAt(nc, col);
    for (const [wx, wz] of [[-0.8, 1.45], [0.8, 1.45], [-0.8, -1.4], [0.8, -1.4]]) { V3.set(x + wx * (dirZ > 0 ? 1 : -1), 0.32, z + wz * dirZ); M4.compose(V3, Q, SC); carWheel.setMatrixAt(nw++, M4); }
    nc++;
  };
  for (const B of XB) {
    const x = SIM.XG[B.id], vis = Math.abs(x.km - fk) < 4;
    B.root.visible = vis; if (!vis) continue;
    const st = SIM.xState(x), dt = x.t0 == null ? 0 : S.clock - x.t0, on = st !== "open";
    const down = st === "closed" ? 1 : st === "lower" ? Math.min(1, (dt - SIM.XWARN_S) / (SIM.XLOWER_S - SIM.XWARN_S)) : 0;
    for (const a of B.arms) a.rotation.z = (1 - down) * Math.PI / 2 * (a.rotation.y ? -1 : 1);
    B.red.forEach((l, i) => l.material.color.set(on && (i % 2 ? !blink : blink) ? "#ff3b30" : "#331513"));
    B.white.forEach(l => l.material.color.set(!on && blink ? "#f4f4ff" : "#2a2f3a"));
    const up = st === "closed" && dt > SIM.XLOWER_S + 2; B.uzp.forEach(u => { u.position.y = up ? 0.28 : 0.03; u.rotation.x = up ? (u.position.z < 0 ? 0.6 : -0.6) : 0; });
    B.bsig.forEach(l => l.material.color.set(S.xObst.has(x.id) ? "#ff3b30" : "#1a2333"));
    /* cars: the queue at each stop line, the ones crossing, and a car stalled on a track */
    const zo = Math.max(outerZ(x.km, -1), outerZ(x.km, 1)), stop = zo + 10;
    for (let n = 0; n < Math.min(6, x.q[0]); n++) car(B.x - 1.75, -(stop + 3 + n * 6.5), 1, CARC[(n + x.id) % 8]);
    for (let n = 0; n < Math.min(6, x.q[1]); n++) car(B.x + 1.75, stop + 3 + n * 6.5, -1, CARC[(n + x.id + 3) % 8]);
    for (const c of x.cars) {
      const p = Math.min(1, (S.rt - c.t0) / SIM.CAR_T), d = c.side === 0 ? 1 : -1;
      const z = c.stuck ? TRZ[c.side === 0 ? 1 : 2] : d * (-stop + p * (2 * stop + 6));
      car(B.x + (c.side === 0 ? -1.75 : 1.75), z, d, c.stuck ? CARC[6] : CARC[(Math.round(c.t0) + x.id) % 8]);
    }
  }
  carBody.count = carGlass.count = nc; carWheel.count = nw;
  /* CCTV cameras on poles, near the focus */
  let np = 0; const T = SIM.T;
  for (const c of T.cam) {
    if (Math.abs(c.km - fk) > 3 || np >= 60) continue;
    const z = c.top ? -(outerZ(c.km, -1) + 6) : outerZ(c.km, 1) + 6, aim = c.aim >= c.km ? 1 : -1;
    Q.setFromAxisAngle(YAX, aim > 0 ? Math.PI / 2 : -Math.PI / 2); V3.set(c.km * KM, 0, z); M4.compose(V3, Q, SC); camPole.setMatrixAt(np, M4); camHead.setMatrixAt(np, M4); np++;
  }
  camPole.count = camHead.count = np;
  for (const m of [carBody, carGlass, carWheel, camPole, camHead]) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
}

/* ---------- light: sun and sky follow the model's clock (Tashkent, December: sunrise about 7:50, sunset about 17:00) ---------- */
const C = (h) => new THREE.Color(h);
const SKY = { dayTop: C("#4d7fb8"), dayHor: C("#c9d8e4"), duskTop: C("#2b3d66"), duskHor: C("#e7a56f"), nightTop: C("#050a16"), nightHor: C("#121c30") };
const TOP = new THREE.Color(), HOR = new THREE.Color(), SUNC = new THREE.Color();
let pmrem = null, envRT = null, envScene = null;
function light(fx) {
  const hr = (SIM.S.clock / 3600) % 24, el = Math.sin(Math.PI * (hr - 7.8) / 9.2), up = Math.max(0, el), dusk = Math.max(0, 1 - Math.abs(el) * 4);
  const day = Math.min(1, Math.max(0, el * 3 + 0.25));
  TOP.copy(SKY.nightTop).lerp(SKY.dayTop, day).lerp(SKY.duskTop, dusk * 0.5); HOR.copy(SKY.nightHor).lerp(SKY.dayHor, day).lerp(SKY.duskHor, dusk * 0.7);
  SUNC.set("#ffe7c0").lerp(C("#ff8a3d"), dusk).multiplyScalar(day);
  skyUni.top.value.copy(TOP); skyUni.hor.value.copy(HOR); skyUni.sunC.value.copy(SUNC);
  const az = Math.PI * Math.max(0, Math.min(1, (hr - 7.8) / 9.2)), dir = new THREE.Vector3(-Math.cos(az), Math.max(0.04, Math.sin(az) * 0.55), 0.55).normalize();
  skyUni.sunDir.value.copy(dir);
  scene.fog.color.copy(HOR); scene.fog.density = 0.00011 + 0.00006 * (1 - day);
  sun.color.set("#fff1dc").lerp(C("#ffb070"), dusk); sun.intensity = 3.0 * day * (0.35 + 0.65 * up);
  sun.position.copy(dir).multiplyScalar(400).add(new THREE.Vector3(fx, 0, 0)); sun.target.position.set(fx, 0, 0); sun.target.updateMatrixWorld();
  hemi.color.copy(TOP).lerp(C("#ffffff"), 0.4); hemi.groundColor.set("#6e5f45"); hemi.intensity = 0.25 + 0.9 * day;
  renderer.toneMappingExposure = 0.85 + 0.5 * (1 - day);
  const night = 1 - day;
  wires.material.color.set("#3a3f46").multiplyScalar(0.25 + 0.75 * day);
  for (const b of bodies) b.side.emissiveIntensity = night * 1.4;
  /* the environment map (reflections, sky light on the surfaces) follows the sky, refreshed every quarter of an hour */
  const q = Math.round(hr * 4);
  if (q !== envAt && pmrem) {
    envAt = q; if (!envScene) { envScene = new THREE.Scene(); envScene.add(new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), skyMesh.material)); }
    if (envRT) envRT.dispose(); envRT = pmrem.fromScene(envScene, 0.02); scene.environment = envRT.texture; scene.environmentIntensity = 0.35 + 0.65 * day;
  }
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
  const fx = fk * KM;
  placeTrains(fk); placeStage2(fk, now); placeCrossings(fk, now); sweepTags(); placeMasts(fx); placeLandscape(fx); placeSleepers(fx); placeKmLabels(fx); light(fx);
  ground.position.x = Math.round(fx / 8) * 8; skyMesh.position.copy(camera.position); hills.position.set(camera.position.x, 0, camera.position.z); hills.material.color.copy(HOR).lerp(TOP, 0.35).multiplyScalar(0.92);
  for (const s of stLabels) s.visible = Math.abs(s.position.x - fx) < 6000;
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
  for (const b of bodies) {
    if (!b.m.count) continue;
    const h = RAY.intersectObject(b.m, false)[0];
    if (h && (!best || h.distance < best.d)) best = { d: h.distance, uid: b.uids[h.instanceId] };
  }
  if (best) return { tr: best.uid };
  let o = null;
  for (const [m, list, pre] of [[sigMast, picks2.sig, "sig:"], [senBox, picks2.sen, "sen:"], [bsTower, picks2.bs, "bs:"], [bsHut, picks2.bs, "bs:"]]) {
    if (!m.count) continue;
    const h = RAY.intersectObject(m, false)[0];
    if (h && (!o || h.distance < o.d)) o = { d: h.distance, id: pre + list[h.instanceId] };
  }
  if (!o) { const vis = XB.filter(B => B.root.visible).map(B => B.root); const h = RAY.intersectObjects(vis, true)[0]; if (h) { let r = h.object; while (r && r.userData.xg == null) r = r.parent; if (r) return { obj: "xg:" + r.userData.xg }; } }
  return o ? { obj: o.id } : null;
}

function build() {
  host = document.getElementById("det3c"); hud = document.getElementById("det3h");
  renderer = new THREE.WebGLRenderer({ canvas: host.querySelector("canvas"), antialias: true, logarithmicDepthBuffer: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping;
  pmrem = new THREE.PMREMGenerator(renderer);
  scene = new THREE.Scene(); scene.fog = new THREE.FogExp2("#c9d8e4", 0.00012);
  camera = new THREE.PerspectiveCamera(38, 2, 0.3, 20000);
  hemi = new THREE.HemisphereLight("#dbe8ff", "#6b5d45", 1.0); scene.add(hemi);
  sun = new THREE.DirectionalLight("#fff3dc", 2.6); sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096);
  Object.assign(sun.shadow.camera, { left: -140, right: 140, top: 140, bottom: -140, near: 1, far: 900 }); sun.shadow.bias = -0.0003; sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);
  buildSky(); materials(); buildHills();
  /* ground: Poly Haven "Sandy Gravel 02" (CC0), 6 m tile */
  const soil = mat("#ffffff", { map: texR("ground", 4000, 533), normalMap: texR("ground_n", 4000, 533, false), roughness: 1 });
  /* break the tiling: a second, large-scale soil map (with dry-grass patches) tints the photo texture, which is also toned down */
  const macro = texR("soil", 1, 1);
  soil.onBeforeCompile = sh => {
    sh.uniforms.macroMap = { value: macro };
    sh.fragmentShader = "uniform sampler2D macroMap;\n" + sh.fragmentShader.replace("#include <map_fragment>", "#include <map_fragment>\n vec3 mc = texture2D( macroMap, vMapUv * 0.0187 ).rgb; float lum = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));\n diffuseColor.rgb = mix(diffuseColor.rgb, vec3(lum), 0.4) * mc * 2.15;");
  };
  ground = new THREE.Mesh(new THREE.PlaneGeometry(24000, 3200, 240, 32), soil); ground.rotation.x = -Math.PI / 2; ground.position.y = -0.02; ground.receiveShadow = true; scene.add(ground);
  scene.add(buildLine()); buildSleepers(); buildMasts(); buildLandscape(); buildKmPosts(); buildTrains(); buildStage2(); buildCrossings();
  controls = new OrbitControls(camera, renderer.domElement);
  Object.assign(controls, { enableDamping: true, dampingFactor: 0.12, screenSpacePanning: false, minDistance: 6, maxDistance: 2500, maxPolarAngle: Math.PI * 0.495 });
  const fx = focusKm() * KM; controls.target.set(fx, 2, 0); camera.position.set(fx - 60, 14, 38);
  renderer.domElement.addEventListener("pointerdown", e => { if (e.button === 2 || e.shiftKey || e.ctrlKey || e.metaKey) userPan = true; });
  renderer.domElement.addEventListener("pointerup", () => { setTimeout(() => { userPan = false; }, 0); });
  renderer.domElement.addEventListener("contextmenu", e => e.preventDefault());
  let down = null;
  renderer.domElement.addEventListener("pointerdown", e => { down = [e.clientX, e.clientY]; });
  renderer.domElement.addEventListener("click", e => {
    if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
    const h = hit(e); if (!h) return;
    if (h.tr != null) { SIM.select("tr:" + h.tr); SIM.setFollow(h.tr); } else SIM.select(h.obj);
  });
  renderer.domElement.addEventListener("dblclick", e => { const h = hit(e); if (!h) return; if (h.tr != null) SIM.openCab(h.tr); else SIM.openObj(h.obj); });
  renderer.domElement.addEventListener("keydown", e => {
    const step = { ArrowLeft: -0.2, ArrowRight: 0.2 }[e.key]; if (!step) return;
    e.preventDefault(); SIM.setFollow(null); SIM.V.k0 = Math.max(-SIM.V.w / 2, Math.min(SIM.LEN - SIM.V.w / 2, SIM.V.k0 + step)); SIM.viewChanged();
  });
  new ResizeObserver(resize).observe(host); resize();
  I18N.onChange(() => { for (const s of stLabels) { const st = SIM.ST[s.userData.st], n = label(SIM.stName(st), 44, "#e6ebf5", "rgba(11,18,32,0.72)", st.big ? 2.0 : st.op ? 1.1 : 1.5); s.material.map.dispose(); s.material.map = n.material.map; s.scale.copy(n.scale); } for (const [, s] of labels) s.userData.txt = ""; });
}

export function show(v) {
  if (v && !renderer) build();
  on = v; cancelAnimationFrame(raf);
  if (on) { resize(); lastFocus = null; raf = requestAnimationFrame(loop); }
}
