/* 3D view of the same model: the double track with ballast, sleepers and rails, station side tracks, platforms,
   buildings, the overhead line on concrete masts, the trains, and (stage 2) signals, KPTSh cabinets, base stations,
   radio links and fibre cables, (stage 3) level crossings and road traffic. It only draws: every train, signal and code
   comes from the 2D model through window.SIM. The line lies on its real OpenStreetMap alignment with the real terrain,
   roads, canals, buildings, tree rows and power lines around it (geo/, made by tools/geo_*.py; 1 unit = 1 m).
   Surfaces use the textures in tex/ (tools/gen_textures.py, Poly Haven CC0) and canvas textures drawn here. */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const SIM = window.SIM, t_ = (k, v) => I18N.t(k, v);
/* track layout, metres: track centres 4.1 m apart on the stretch, station tracks 5.3 m apart, gauge 1520 mm */
const TRZ = { 1: -2.05, 2: 2.05 }, SIDZ = { "3": -7.35, "5": -12.65, "4": 7.35, "6": 12.65 }, G2 = 0.79;
const RAIL_TOP = 0.735;                          // rail head above the formation
const NEAR = 6.5, KM = 1000;

let composer = null, bloom = null, slowMs = 0, renderer, scene, camera, controls, host, hud, sun, hemi, ground, skyMesh, raf = 0, on = false;
let trainMesh = {}, bodies = [], labels = new Map(), stLabels = [], kmPosts = null, mastsL, mastsR, wires, wireAt = null, treesAt = null;
let userPan = false, lastView = 0, lastFocus = null, envAt = -1;
const TEX = {};

/* ---------- small helpers ---------- */
const mat = (c, o = {}) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.85, metalness: 0.0 }, o));
function box(w, h, d, m, x = 0, y = 0, z = 0, cast = true) {
  const g = new THREE.Mesh(new THREE.BoxGeometry(w, h, d, Math.max(1, Math.ceil(w / 10)), 1, Math.max(1, Math.ceil(d / 10))), m); g.position.set(x, y, z); g.castShadow = cast; g.receiveShadow = true; return g;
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

/* ---------- the real line ----------
   geo/route.bin: the OpenStreetMap alignment of the line (via Overture Maps), UTM 42N, one point every 10 m: x east,
   z south, formation height (Copernicus GLO-30, smoothed). Everything along the line is built in "line coordinates"
   (x = metres along the line, z = metres to the right of the line's direction, y = metres above the formation) and
   bent onto the real curve here. A floating origin ORG near the focus keeps the numbers small for the GPU. */
const GEO = { ok: false, n: 0, step: 10, P: null, C: null, S: null, scale: 1, meta: null, base: "", rp: "" };
const ORG = { x: 0, z: 0 };
async function loadGeo() {
  try {
    GEO.base = new URL("../geo/", import.meta.url).href;
    GEO.rp = globalThis.SEC && /^[a-z0-9-]+$/.test(globalThis.SEC.key || "") ? "r/" + globalThis.SEC.key + "/" : "";   // a section of the network: its own alignment and tiles
    const get = u => (u = GEO.rp + u, globalThis.LOADGEO) ? globalThis.LOADGEO(u) : fetch(GEO.base + u).then(r => { if (!r.ok) throw new Error(u + " " + r.status); return u.endsWith(".json") ? r.json() : r.arrayBuffer(); });
    const [meta, buf] = await Promise.all([get("meta.json"), get("route.bin")]);
    const a = new Float32Array(buf), n = a.length / 3, C = new Float32Array(n), S = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const p = Math.max(0, i - 1), q = Math.min(n - 1, i + 1), dx = a[q * 3] - a[p * 3], dz = a[q * 3 + 1] - a[p * 3 + 1], l = Math.hypot(dx, dz) || 1;
      C[i] = dx / l; S[i] = dz / l;
    }
    Object.assign(GEO, { ok: true, n, P: a, C, S, meta, step: meta.step, scale: (n - 1) * meta.step / (SIM.LEN * KM) });
  } catch (e) { console.warn("3D: no real alignment, drawing the line straight", e); GEO.ok = false; }
}
/* absolute frame at x metres along the line: point, heading (c, s = cos, sin), formation height */
const FA = { x: 0, y: 0, z: 0, c: 1, s: 0 };
function frameA(xm) {
  if (!GEO.ok) { FA.x = xm; FA.z = 0; FA.y = 0; FA.c = 1; FA.s = 0; return FA; }
  const P = GEO.P, n = GEO.n, u = xm * GEO.scale / GEO.step;
  if (u <= 0 || u >= n - 1) {             // beyond the ends: straight on along the end tangent
    const i = u <= 0 ? 0 : n - 1, d = (u - i) * GEO.step;
    FA.c = GEO.C[i]; FA.s = GEO.S[i]; FA.x = P[i * 3] + FA.c * d; FA.z = P[i * 3 + 1] + FA.s * d; FA.y = P[i * 3 + 2]; return FA;
  }
  const i = Math.floor(u), f = u - i, j = i + 1;
  FA.x = P[i * 3] + (P[j * 3] - P[i * 3]) * f; FA.z = P[i * 3 + 1] + (P[j * 3 + 1] - P[i * 3 + 1]) * f; FA.y = P[i * 3 + 2] + (P[j * 3 + 2] - P[i * 3 + 2]) * f;
  const c = GEO.C[i] + (GEO.C[j] - GEO.C[i]) * f, s = GEO.S[i] + (GEO.S[j] - GEO.S[i]) * f, l = Math.hypot(c, s) || 1; FA.c = c / l; FA.s = s / l;
  return FA;
}
/* line coordinates to scene coordinates (relative to the floating origin) */
function W(x, y, z, out = new THREE.Vector3()) { const F = frameA(x); return out.set(F.x - F.s * z - ORG.x, F.y + y, F.z + F.c * z - ORG.z); }
const MR = new THREE.Matrix4(), MWW = new THREE.Matrix4();
function wM(m) {        // a matrix composed in line coordinates, as a scene matrix (m is left unchanged)
  MWW.copy(m); const e = MWW.elements, x = e[12], y = e[13], z = e[14], F = frameA(x);
  e[12] = e[13] = e[14] = 0; MR.set(F.c, 0, -F.s, 0, 0, 1, 0, 0, F.s, 0, F.c, 0, 0, 0, 0, 1); MWW.premultiply(MR);
  e[12] = F.x - F.s * z - ORG.x; e[13] = F.y + y; e[14] = F.z + F.c * z - ORG.z; return MWW;
}
/* bend a group built in line coordinates onto the curve; its meshes get geometry relative to the point at x0 */
function bend(grp, x0) {
  grp.updateMatrixWorld(true);
  const o = frameA(x0), ox = o.x, oy = o.y, oz = o.z, inv = new THREE.Matrix4().copy(grp.matrixWorld).invert(), m = new THREE.Matrix4();
  const list = []; grp.traverse(o => { if (o.isMesh) list.push(o); });
  for (const mesh of list) {
    m.multiplyMatrices(inv, mesh.matrixWorld);
    let g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
    g.applyMatrix4(m);
    const p = g.attributes.position, nr = g.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), F = frameA(x);
      p.setXYZ(i, F.x - F.s * z - ox, F.y + y - oy, F.z + F.c * z - oz);
      if (nr) { const a = nr.getX(i), b = nr.getZ(i); nr.setXYZ(i, F.c * a - F.s * b, nr.getY(i), F.s * a + F.c * b); }
    }
    mesh.geometry.dispose(); mesh.geometry = g; mesh.position.set(0, 0, 0); mesh.rotation.set(0, 0, 0); mesh.scale.set(1, 1, 1);
    if (mesh.parent !== grp) { mesh.parent.remove(mesh); grp.add(mesh); }
  }
  for (const c of [...grp.children]) if (!c.isMesh && !c.isSprite) grp.remove(c);
  grp.userData.o = [ox, oz]; grp.position.set(ox - ORG.x, oy, oz - ORG.z);
  return grp;
}
/* chainage (sim km) of a scene point, searched near a km */
function kmAt(px, pz, near) {
  if (!GEO.ok) return (px + ORG.x) / KM;
  const P = GEO.P, n = GEO.n, x = px + ORG.x, z = pz + ORG.z, c = Math.round(near * KM * GEO.scale / GEO.step);
  let best = 1e18, bi = c;
  for (let i = Math.max(0, c - 400); i <= Math.min(n - 1, c + 400); i++) { const d = (P[i * 3] - x) ** 2 + (P[i * 3 + 1] - z) ** 2; if (d < best) { best = d; bi = i; } }
  const i = bi, j = Math.min(n - 1, i + 1), dx = P[j * 3] - P[i * 3], dz = P[j * 3 + 1] - P[i * 3 + 1], l2 = dx * dx + dz * dz || 1;
  const f = Math.max(-1, Math.min(1, ((x - P[i * 3]) * dx + (z - P[i * 3 + 1]) * dz) / l2));
  return (i + f) * GEO.step / GEO.scale / KM;
}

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
  for (let a = x0; a < x1 - 1e-6; a = Math.min(x1, Math.floor(a / 10 + 1e-9) * 10 + 10)) {
    const e = Math.min(x1, Math.floor(a / 10 + 1e-9) * 10 + 10), ua = a - Math.floor(a / KM) * KM, ue = ua + (e - a);
    for (let q = 0; q < 3; q++) {
      const [z0, y0] = prof[q], [z1, y1] = prof[q + 1], v0 = across[q], v1 = across[q + 1];
      P.push(a, y0, z + z0, e, y1, z + z1, e, y0, z + z0, a, y0, z + z0, a, y1, z + z1, e, y1, z + z1);       // faces outwards and up
      U.push(ua, v0, ue, v1, ue, v0, ua, v0, ua, v1, ue, v1);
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
  M.edge = mat("#d9c24a", { roughness: 0.7 }); M.roof = mat("#aeb4ba", { metalness: 0.55, roughness: 0.4 });
  M.earth = mat("#ffffff", { map: texR("ground", 1, 1), normalMap: texR("ground_n", 1, 1, false), roughness: 1, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 });
  M.earth.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace("#include <map_fragment>", "#include <map_fragment>\n float lum = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11)); float l0 = dot(texture2D(map, vMapUv * 0.029).rgb, vec3(0.33)), l1 = dot(texture2D(map, vMapUv * 0.137 + 0.31).rgb, vec3(0.33)); float gr = clamp(0.5 + (l0 - l1) * 5.0, 0.0, 1.0); diffuseColor.rgb = mix(vec3(0.235, 0.19, 0.125), vec3(0.3, 0.27, 0.18), gr) * (0.45 + 1.1 * lum); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.88, 0.92) * (0.75 + 0.35 * lum), snowAmt);"); sh.uniforms.snowAmt = WEA.snow; sh.fragmentShader = "uniform float snowAmt;\n" + sh.fragmentShader; };
  M.asphalt = mat("#5b5b5a", { roughness: 0.92, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  /* roads by class, with GOST-style markings: motorways and trunk roads four lanes with a double solid centre line,
     primary and secondary two lanes with edge lines and a dashed centre, tertiary a dashed centre only, the rest none;
     one texture repeat is 12 m of road (3 m dash, 9 m gap) */
  const road = (lanes, edges, w, worn) => { const t = roadTex(lanes, edges, worn); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; t.repeat.set(1, w / 12); return mat("#ffffff", { map: t, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }); };
  M.road = { m: road(4, true, RW.m), t: road(4, true, RW.t), p: road(2, true, RW.p), s: road(2, true, RW.s), e: road(2, false, RW.e), u: road(0, false, RW.u, true), r: road(0, false, RW.r), l: road(0, false, RW.l, true) };
  M.dirt = mat("#9b8a6c", { map: texR("soil", 0.12, 0.12), roughness: 1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  M.water = mat("#4d6670", { roughness: 0.05, metalness: 0.35, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 });
  M.building = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
}
function rails(grp, x0, x1, z) {
  const len = x1 - x0, cx = (x0 + x1) / 2;
  for (const s of [-1, 1]) {
    grp.add(box(len, 0.045, 0.075, M.railTop, cx, RAIL_TOP - 0.022, z + s * G2, false));      // box() subdivides every 10 m for the bend
    grp.add(box(len, 0.11, 0.018, M.railSide, cx, RAIL_TOP - 0.1, z + s * G2, false));
    grp.add(box(len, 0.014, 0.15, M.railSide, cx, 0.562, z + s * G2, false));
  }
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
    for (let x = Math.ceil(a / 0.543) * 0.543; x < b && n < SLP_N; x += 0.543) { V3.set(x, 0, z); M4.compose(V3, Q.identity(), SC); sleepers.setMatrixAt(n++, wM(M4)); }
  }
  sleepers.count = n; sleepers.instanceMatrix.needsUpdate = true;
}

/* station buildings: plastered walls with windows drawn on a canvas */
const LAY = { tracks: [], diags: [], st: [], bridges: [], tunnels: [] };
function layout() {
  const L = SIM.LEN * KM;
  LAY.tracks.push([0, L, TRZ[1]]);
  { let x = 0; for (const [a, b] of [...SGLR()].sort((p, q) => p[0] - q[0])) { if (a * KM > x) LAY.tracks.push([x, a * KM, TRZ[2]]); x = Math.max(x, b * KM); } if (x < L) LAY.tracks.push([x, L, TRZ[2]]); }
  SIM.ST.forEach((st, i) => {
    const k = st.k * KM, h = SIM.yardHalf(st) * KM, th = SIM.THR * KM;
    const sid = [["3", 1], ["4", 2], ["5", 3], ["6", 4]].filter(([, need]) => !st.op && st.y >= need).map(([n]) => n);
    for (const n of sid) {
      const z = SIDZ[n], zm = z < 0 || sglAt(st.k) ? TRZ[1] : TRZ[2];
      LAY.tracks.push([Math.max(0, k - h), Math.min(L, k + h), z]);
      if (k - h - th > 0) LAY.diags.push([k - h - th, zm, k - h, z]);
      if (k + h + th < L) LAY.diags.push([k + h, z, k + h + th, zm]);
    }
    LAY.st.push({ st, i, k, h, sid });
  });
  if (GEO.ok) for (const [a, b] of GEO.meta.bridges) LAY.bridges.push([a * KM / GEO.scale, b * KM / GEO.scale]);
  if (GEO.ok) for (const [a, b] of GEO.meta.tunnels || []) LAY.tunnels.push([a * KM / GEO.scale, b * KM / GEO.scale]);
  TRACKS.push(...LAY.tracks);
}
const onBridge = x => LAY.bridges.some(([a, b]) => x > a - 2 && x < b + 2);
const inTunnel = x => LAY.tunnels.some(([a, b]) => x > a + 12 && x < b - 12);      // the ground stays over the line there
/* single-track stretches of a network section (SIM.sglRanges, km): one main track there, the one at TRZ[1]; trains of
   track II move over to it through the station throat (ramp of 150 m) */
const SGLR = () => SIM.sglRanges || [];
const sglAt = km => SGLR().some(([a, b]) => km >= a && km <= b);
function sglW(km) { let w = 0; for (const [a, b] of SGLR()) w = Math.max(w, Math.min(1, Math.max(0, Math.min(km - a, b - km) / 0.15 + 0.5))); return w; }
const trz = (tr, km) => tr === 1 ? TRZ[1] : TRZ[2] + (TRZ[1] - TRZ[2]) * sglW(km);
/* half width of the formation on one side: the outermost track, the platform, the station square */
function formHalf(km, side) {
  let w = outerZ(km, side) + 3.6;
  for (const L of LAY.st) if (Math.abs(km - L.st.k) < Math.min(L.h, 0.2) + 0.05) w = Math.max(w, outerZ(km, side) + (side < 0 && !L.st.op ? 34 : 8.5));
  return w;
}
let wallMats = null;
/* station walls: light render with cornices; arched windows on the hall and wings of a big station, a door in the
   middle of a small one; all seen from the tracks */
function stationTex(kind) {
  return canvasTex((c, W, H) => {
    c.fillStyle = kind === "small" ? "#e7e1d3" : "#ece6d8"; c.fillRect(0, 0, W, H);
    for (let i = 0; i < 2600; i++) { c.fillStyle = `rgba(90,80,60,${Math.random() * 0.05})`; c.fillRect(Math.random() * W, Math.random() * H, 2 + Math.random() * 4, 2 + Math.random() * 4); }
    c.fillStyle = "#c9bea6"; c.fillRect(0, H - H * 0.09, W, H * 0.09); c.fillStyle = "#d6ccb6"; c.fillRect(0, 0, W, H * 0.06); c.fillRect(0, H * 0.06, W, 4);
    const win = (x, y, w, h, arch) => {
      c.fillStyle = "#cdbf9f"; c.beginPath(); if (arch) { c.moveTo(x - 6, y + h + 6); c.lineTo(x - 6, y + w / 2); c.arc(x + w / 2, y + w / 2, w / 2 + 6, Math.PI, 0); c.lineTo(x + w + 6, y + h + 6); } else c.rect(x - 6, y - 6, w + 12, h + 12); c.fill();
      const g = c.createLinearGradient(x, y, x + w, y + h); g.addColorStop(0, "#2b3946"); g.addColorStop(0.55, "#4d6275"); g.addColorStop(1, "#1d2731"); c.fillStyle = g;
      c.beginPath(); if (arch) { c.moveTo(x, y + h); c.lineTo(x, y + w / 2); c.arc(x + w / 2, y + w / 2, w / 2, Math.PI, 0); c.lineTo(x + w, y + h); } else c.rect(x, y, w, h); c.fill();
      c.fillStyle = "#efe9dc"; c.fillRect(x + w / 2 - 2, y + (arch ? 0 : 0), 4, h); c.fillRect(x, y + h * 0.62, w, 3);
    };
    if (kind === "hall") {          // a tall arched window over the doors, pilasters beside it
      const aw = W * 0.34, ax = W / 2 - aw / 2; win(ax, H * 0.14, aw, H * 0.58, true);
      c.fillStyle = "#3a2c22"; for (let k = 0; k < 3; k++) c.fillRect(ax + aw * (0.08 + k * 0.31), H * 0.74, aw * 0.22, H * 0.17);
      c.fillStyle = "#e0d7c4"; for (const x of [ax - 60, ax + aw + 30]) c.fillRect(x, H * 0.08, 30, H * 0.83);
      for (const x of [W * 0.06, W * 0.17, W * 0.74, W * 0.85]) { win(x, H * 0.2, W * 0.075, H * 0.22, true); win(x, H * 0.55, W * 0.075, H * 0.22, false); }
    } else if (kind === "wing") {
      for (let k = 0; k < 6; k++) { const x = W * (0.04 + k * 0.163); win(x, H * 0.16, W * 0.09, H * 0.26, true); win(x, H * 0.55, W * 0.09, H * 0.26, false); }
    } else {
      for (let k = 0; k < 6; k++) { if (k === 2 || k === 3) continue; win(W * (0.05 + k * 0.16), H * 0.3, W * 0.1, H * 0.38, false); }
      c.fillStyle = "#cdbf9f"; c.fillRect(W * 0.38, H * 0.22, W * 0.24, H * 0.7); c.fillStyle = "#3a2c22"; c.fillRect(W * 0.41, H * 0.42, W * 0.18, H * 0.49);
      c.fillStyle = "#9aa8b5"; c.fillRect(W * 0.41, H * 0.28, W * 0.18, H * 0.1);
    }
  }, 1024, 256);
}
/* a station's name board: white capitals on blue, in Uzbek (Latin), as on the line's stations */
const NAMET = new Map();
function nameMat(st) {
  const key = st.uz; if (NAMET.has(key)) return NAMET.get(key);
  const txt = st.uz.toLocaleUpperCase("uz");
  const t = canvasTex((c, W, H) => {
    c.fillStyle = "#1f4a8c"; c.fillRect(0, 0, W, H); c.strokeStyle = "#f4f6f8"; c.lineWidth = 8; c.strokeRect(10, 10, W - 20, H - 20);
    let fs = 96; c.font = `700 ${fs}px "IBM Plex Sans Condensed", "Arial Narrow", Arial, sans-serif`; while (c.measureText(txt).width > W - 80 && fs > 30) { fs -= 4; c.font = `700 ${fs}px "IBM Plex Sans Condensed", "Arial Narrow", Arial, sans-serif`; }
    c.fillStyle = "#f4f6f8"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(txt, W / 2, H / 2 + 4);
  }, 1024, 160);
  const m = [mat("#1f4a8c", { roughness: 0.6 }), mat("#1f4a8c", { roughness: 0.6 }), mat("#1f4a8c", { roughness: 0.6 }), mat("#1f4a8c", { roughness: 0.6 }), mat("#ffffff", { map: t, roughness: 0.5, emissive: new THREE.Color("#ffffff"), emissiveMap: t, emissiveIntensity: 0.08 }), mat("#ffffff", { map: t, roughness: 0.5 })];
  NAMET.set(key, m); return m;
}
function board(grp, st, x, z, w, y, face) {        // a board on two posts; face +1 reads from +z
  const b = new THREE.Mesh(new THREE.BoxGeometry(w, w * 0.156, 0.1), face >= 0 ? nameMat(st) : nameMat(st).slice(0, 4).concat([nameMat(st)[5], nameMat(st)[4]]));
  b.position.set(x, y, z); b.castShadow = true; grp.add(b);
  if (face !== 0) for (const dx of [-w * 0.38, w * 0.38]) grp.add(box(0.1, y - 1.1 + 0.1, 0.1, M.steel, x + dx, (y + 1.1) / 2 - 0.1, z - 0.08 * Math.sign(face)));
}
function canopy(grp, x0, len, z, y, w, posts) {        // posts down the platform's middle and a gable roof with white fascias
  for (let x = x0; x <= x0 + len + 0.1; x += posts) { grp.add(box(0.26, y - 1.1, 0.26, M.canopy, x, 1.1 + (y - 1.1) / 2, z)); grp.add(box(0.2, 0.3, w * 0.86, M.canopy, x, y - 0.1, z)); }
  for (const s of [-1, 1]) {
    const r = new THREE.Mesh(new THREE.BoxGeometry(len + 2, 0.12, w / 2 + 0.2, Math.ceil(len / 10), 1, 1), M.roof); r.position.set(x0 + len / 2, y + 0.18, z + s * w / 4); r.rotation.x = s * 0.12; r.castShadow = true; r.receiveShadow = true; grp.add(r);
    grp.add(box(len + 2.2, 0.32, 0.06, M.fascia, x0 + len / 2, y + 0.08, z + s * (w / 2 + 0.15)));
  }
}
function stationParts(grp, L) {
  const { st, k, h, sid } = L, edgeM = M.edge, roofM = M.roof;
  if (!wallMats) {
    const tx = { hall: stationTex("hall"), wing: stationTex("wing"), small: stationTex("small") }, plain = mat("#e3dccd", { roughness: 0.9 });
    wallMats = { hall: mat("#ffffff", { map: tx.hall, roughness: 0.9 }), wing: mat("#ffffff", { map: tx.wing, roughness: 0.9 }), small: mat("#ffffff", { map: tx.small, roughness: 0.9 }), plain, trim: mat("#cfc4ad", { roughness: 0.85 }) };
    M.canopy = mat("#dfe3e8", { metalness: 0.4, roughness: 0.5 }); M.fascia = mat("#f2f3f1", { roughness: 0.6 });
  }
  const pl = Math.min(2 * h, 400), zOut = s => Math.max(...[2.05, ...sid.map(n => SIDZ[n] * s).filter(v => v > 0)]);
  const zB = -(zOut(-1) + 4.15 + 2.4 + 6);            // the building's front, beyond the platform on the left
  for (const s of [-1, 1]) {
    const z = s * (zOut(s) + 1.75 + 2.4); grp.add(box(pl, 1.1, 4.8, M.concrete, k, 0.55, z));
    grp.add(box(pl, 0.012, 0.35, edgeM, k, 1.106, z - s * 2.0, false));
    const cl = st.big ? Math.min(pl - 20, 200) : st.op ? 12 : Math.min(pl - 20, 42);
    canopy(grp, k - cl / 2, cl, z + s * 0.4, st.big ? 4.9 : 4.2, 4.6, st.big ? 12 : 6);
    /* name boards on the platform: at both ends and, on longer platforms, in the middle; read from the tracks */
    const xs = st.op ? [k - cl / 2 - 6, k + cl / 2 + 6] : [k - pl / 2 + 14, k + pl / 2 - 14].concat(pl > 160 ? [k - cl / 2 - 8, k + cl / 2 + 8] : []);
    for (const x of xs) board(grp, st, x, z + s * 1.9, 4.6, 3.0, -s);
    if (st.op) { grp.add(box(cl - 1, 2.2, 0.08, M.glass || (M.glass = mat("#9fb3c4", { transparent: true, opacity: 0.35, roughness: 0.1, metalness: 0.3 })), k, 2.2, z + s * 2.2, false)); grp.add(box(3.2, 0.45, 0.5, M.dark, k, 1.55, z + s * 1.8)); }
  }
  if (st.op) return;
  const front = (bw, bh, bd, x, z, wm, y0 = 0) => {           // a block whose track side (+z) carries the facade picture
    const b = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd, Math.ceil(bw / 10), 1, 1), [wallMats.plain, wallMats.plain, roofM, roofM, wm, wallMats.plain]);
    b.position.set(x, y0 + bh / 2, z - bd / 2); b.castShadow = b.receiveShadow = true; grp.add(b);
    grp.add(box(bw + 0.6, 0.45, bd + 0.6, wallMats.trim, x, y0 + bh + 0.22, z - bd / 2)); grp.add(box(bw + 0.2, 0.7, 0.3, wallMats.trim, x, y0 + bh + 0.8, z - 0.15));     // cornice and parapet
  };
  if (st.big) {
    front(28, 17, 18, k, zB, wallMats.hall); front(30, 10, 14, k - 29, zB - 1.5, wallMats.wing); front(30, 10, 14, k + 29, zB - 1.5, wallMats.wing);
    board(grp, st, k, zB + 0.2, 20, 15.2, 0);
    grp.add(box(7, 3.6, 1.2, wallMats.trim, k, 19.8, zB - 0.6));
    const clk = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, 0.2, 32), [M.dark, mat("#f4f1e8", { roughness: 0.5 }), M.dark]); clk.rotation.x = Math.PI / 2; clk.position.set(k, 19.8, zB + 0.1); grp.add(clk);
    grp.add(box(30, 0.9, 4, roofM, k, 5.2, zB + 2)); for (const x of [k - 13, k - 4.3, k + 4.3, k + 13]) grp.add(box(0.5, 5, 0.5, wallMats.trim, x, 2.5, zB + 3.7));      // entrance canopy on columns
  } else {
    front(24, 6, 10, k, zB, wallMats.small); front(8, 7.2, 11, k, zB + 0.5, wallMats.small);
    board(grp, st, k, zB + 0.62, 7.4, 6.2, 0);
    grp.add(box(10, 0.3, 2.6, roofM, k, 3.5, zB + 1.8));
  }
  grp.add(box(st.big ? 100 : 34, 0.06, st.big ? 30 : 16, M.concrete, k, 0.03, zB - (st.big ? 8 : 4), false));
}
function formation(grp, a, b) {
  const P = [], U = [];
  for (const side of [-1, 1]) {
    let prev = null;
    for (let x = a; x <= b + 1e-6; x += 10) {
      const km = x / KM, F = frameA(x), hw = formHalf(km, side), cut = [];
      const gAt = n => groundA(F.x - F.s * n * side, F.z + F.c * n * side) - F.y;
      const g1 = gAt(hw + 6), toe = hw + Math.max(0.8, Math.abs(g1) * 1.5);
      const ns = [0, hw, toe, hw + 26, hw + 46], ys = [0, 0, gAt(toe), gAt(hw + 26), gAt(hw + 46)];
      const br = onBridge(x);
      for (let q = 0; q < ns.length; q++) cut.push([ns[q] * side, br && q < 3 ? -60 : ys[q] - (q === 0 || q === 1 ? 0.02 : 0)]);
      if (prev) for (let q = 0; q < ns.length - 1; q++) {
        const [z0, y0] = prev.c[q], [z1, y1] = prev.c[q + 1], [w0, v0] = cut[q], [w1, v1] = cut[q + 1];
        if (y0 < -50 || v0 < -50 || y1 < -50 || v1 < -50) continue;
        const o = side > 0;      // keep the faces up
        const A = [prev.x, y0, z0], B = [prev.x, y1, z1], C = [x, v1, w1], D = [x, v0, w0];
        const tri = o ? [A, B, C, A, C, D] : [A, C, B, A, D, C];
        for (const t of tri) { P.push(...t); U.push(t[0] / 6, t[2] / 6); }
      }
      prev = { x, c: cut };
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2)); g.computeVertexNormals();
  const m = new THREE.Mesh(g, M.earth); m.receiveShadow = true; grp.add(m);
}
/* tunnel portals: a concrete frame with the dark bore behind it, at both ends of a tunnel OpenStreetMap shows */
let boreM = null;
function tunnelParts(grp, a, b) {
  if (!boreM) boreM = new THREE.MeshBasicMaterial({ color: "#050505" });
  for (const [x0, x1] of LAY.tunnels) for (const [x, o] of [[x0 + 12, 1], [x1 - 12, -1]]) {
    if (x < a || x >= b) continue;
    for (const z of [-5.6, 5.6]) grp.add(box(2.4, 9.5, 2.2, M.concrete, x, 4.75, z));
    grp.add(box(2.4, 3.2, 13.4, M.concrete, x, 10.4, 0));
    grp.add(box(0.3, 8.8, 9.0, boreM, x + o * 1.4, 4.4, 0));
  }
}
/* bridges: a concrete deck with parapets on piers every 22 m */
function bridgeParts(grp, a, b) {
  for (const [x0, x1] of LAY.bridges) {
    const s = Math.max(a, x0 - 4), e = Math.min(b, x1 + 4); if (e <= s) continue;
    grp.add(box(e - s, 1.6, 13.2, M.concrete, (s + e) / 2, -0.85, 0));
    for (const z of [-6.5, 6.5]) grp.add(box(e - s, 1.1, 0.25, M.concrete, (s + e) / 2, 0.55, z));
    for (let x = Math.ceil(x0 / 22) * 22; x < Math.min(e, x1); x += 22) {
      if (x < s) continue;
      const F = frameA(x), depth = Math.max(2, F.y - groundA(F.x, F.z) + 1);
      for (const z of [-4.2, 4.2]) grp.add(box(1.4, depth, 1.4, M.concrete, x, -1.6 - depth / 2, z));
    }
  }
}
const CHUNKS = new Map();
function buildChunk(c) {
  const a = c * KM, b = Math.min(SIM.LEN * KM, a + KM), grp = new THREE.Group();
  for (const [x0, x1, z] of LAY.tracks) {
    const s = Math.max(x0, a), e = Math.min(x1, b); if (e - s < 0.01) continue;
    const bl = new THREE.Mesh(ballastGeo(s, e, z), M.ballast); bl.receiveShadow = true; grp.add(bl); rails(grp, s, e, z);
  }
  for (const d of LAY.diags) if (d[0] >= a && d[0] < b) diag(grp, ...d);
  for (const L of LAY.st) if (L.k >= a && L.k < b) stationParts(grp, L);
  formation(grp, a, b); bridgeParts(grp, a, b); tunnelParts(grp, a, b);
  bend(grp, a); scene.add(grp); return grp;
}
function chunks(fk) {
  const lo = Math.max(0, Math.floor(fk - NEAR - 0.5)), hi = Math.min(Math.ceil(SIM.LEN) - 1, Math.floor(fk + NEAR + 0.5));
  let built = 0;
  for (let c = lo; c <= hi && built < 2; c++) if (!CHUNKS.has(c) && tilesReady(c)) { CHUNKS.set(c, buildChunk(c)); built++; }
  for (const [c, g] of CHUNKS) if (c < fk - NEAR - 3 || c > fk + NEAR + 3) { scene.remove(g); g.traverse(o => { if (o.geometry) o.geometry.dispose(); }); CHUNKS.delete(c); }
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
  let z = side > 0 && sglAt(km) ? -2.05 : 2.05;
  for (const st of SIM.ST) {
    if (st.op || Math.abs(km - st.k) > SIM.yardHalf(st) + SIM.THR) continue;
    if (side < 0) { if (st.y >= 3) z = 12.65; else if (st.y >= 1) z = Math.max(z, 7.35); }
    else { if (st.y >= 4) z = 12.65; else if (st.y >= 2) z = Math.max(z, 7.35); }
  }
  return z;
}
const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), V3 = new THREE.Vector3(), SC = new THREE.Vector3(1, 1, 1), YAX = new THREE.Vector3(0, 1, 0), VW = new THREE.Vector3();
const pw = (P, x, y, z) => { W(x, y, z, VW); P.push(VW.x, VW.y, VW.z); };
function placeMasts(fx) {
  const x0 = Math.floor(fx / MAST_STEP) * MAST_STEP - (MAST_N / 2) * MAST_STEP;
  for (let i = 0; i < MAST_N; i++) {
    const x0k = x0 + i * MAST_STEP, km = x0k / KM, x = x0k;
    for (const [im, s] of [[mastsL, -1], [mastsR, 1]]) {
      const ok = x >= 0 && x <= SIM.LEN * KM && !(s > 0 && sglAt(km));      // a single-track stretch has masts on one side only
      const zo = outerZ(km, s), z = s * (zo + 3.1), reach = zo + 3.1 - 2.05 + 0.6;
      V3.set(x, ok ? 0 : -60, z); M4.compose(V3, Q.identity(), SC); im.setMatrixAt(i, wM(M4));
      for (const [y, q] of [[MW + 0.3, 0], [CW + 0.4, 1]]) {      // two cantilever tubes reaching over the main track
        V3.set(x, ok ? y : -60, s * (zo + 3.1 - reach / 2)); SC.set(1, 1, reach); M4.compose(V3, Q, SC); im.userData.arm.setMatrixAt(i * 2 + q, wM(M4)); SC.set(1, 1, 1);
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
        pw(P, x + f0 * MAST_STEP, y0, z); pw(P, x + f1 * MAST_STEP, y1, z);
        pw(P, x + f0 * MAST_STEP, CW, z + st + (st2 - st) * f0); pw(P, x + f1 * MAST_STEP, CW, z + st + (st2 - st) * f1);
        if (q > 0) { pw(P, x + f0 * MAST_STEP, y0, z); pw(P, x + f0 * MAST_STEP, CW, z + st + (st2 - st) * f0); }
      }
    }
  }
  wires.geometry.dispose(); wires.geometry = new THREE.BufferGeometry(); wires.geometry.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
}

/* ---------- the ground: real terrain and map features in 4096 m tiles ----------
   geo/t/<tx>_<tz>.json: heights every 32 m (Copernicus GLO-30, opened to take out tree rows and houses), and the
   OpenStreetMap features near the line (via Overture Maps): roads, canals and rivers, water, land use, woods, tree
   rows, power lines and towers, buildings. Far away, geo/far.bin (640 m grid) gives the ranges on the horizon. */
const TS = 4096, TN = 129, TSTEP = 32;
const TILES = new Map(), TILEWANT = new Set();
let FAR = null, farMesh = null, groundMat = {}, RH = null;
function tileKey(tx, tz) { return tx + "_" + tz; }
function farH(x, z) {
  if (!FAR) return 0;
  const u = (x - FAR.x0) / FAR.step, v = (z - FAR.z0) / FAR.step, i = Math.max(0, Math.min(FAR.nx - 2, Math.floor(u))), j = Math.max(0, Math.min(FAR.nz - 2, Math.floor(v)));
  const f = Math.max(0, Math.min(1, u - i)), g = Math.max(0, Math.min(1, v - j)), H = FAR.h, n = FAR.nx;
  return (H[j * n + i] * (1 - f) + H[j * n + i + 1] * f) * (1 - g) + (H[(j + 1) * n + i] * (1 - f) + H[(j + 1) * n + i + 1] * f) * g;
}
function demA(x, z) {        // natural ground at an absolute point
  const t = TILES.get(tileKey(Math.floor(x / TS), Math.floor(z / TS)));
  if (!t || !t.h) return farH(x, z);
  const u = (x - t.x * TS) / TSTEP, v = (z - t.z * TS) / TSTEP, i = Math.min(TN - 2, Math.floor(u)), j = Math.min(TN - 2, Math.floor(v)), f = u - i, g = v - j, H = t.h;
  return ((H[j * TN + i] * (1 - f) + H[j * TN + i + 1] * f) * (1 - g) + (H[(j + 1) * TN + i] * (1 - f) + H[(j + 1) * TN + i + 1] * f) * g) / 10;
}
/* the route, hashed in 100 m cells, for the nearest point of the line */
function routeHash() {
  RH = new Map(); if (!GEO.ok) return;
  const P = GEO.P;
  for (let i = 0; i < GEO.n; i++) { const k = Math.floor(P[i * 3] / 100) + ":" + Math.floor(P[i * 3 + 1] / 100); let a = RH.get(k); if (!a) RH.set(k, a = []); a.push(i); }
}
const NR = { d: 1e9, i: 0, n: 0, km: 0 };
function nearRoute(x, z) {      // lateral distance (signed, + to the right) and km of the nearest point of the line, if within 150 m
  NR.d = 1e9; if (!RH) return NR;
  const cx = Math.floor(x / 100), cz = Math.floor(z / 100), P = GEO.P; let best = 1e18, bi = -1;
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const L = RH.get((cx + a) + ":" + (cz + b)); if (L) for (const i of L) { const d = (P[i * 3] - x) ** 2 + (P[i * 3 + 1] - z) ** 2; if (d < best) { best = d; bi = i; } } }
  if (bi < 0) return NR;
  const i = Math.min(GEO.n - 2, bi), dx = P[i * 3 + 3] - P[i * 3], dz = P[i * 3 + 4] - P[i * 3 + 1], l = Math.hypot(dx, dz) || 1;
  const t = ((x - P[i * 3]) * dx + (z - P[i * 3 + 1]) * dz) / l, n = (-(x - P[i * 3]) * dz + (z - P[i * 3 + 1]) * dx) / l;
  NR.d = Math.abs(n); NR.n = n; NR.km = (i * GEO.step + t) / GEO.scale / KM; return NR;
}
/* ground under draped things: the formation and its slopes near the line, the natural ground elsewhere */
function groundA(x, z) {
  const g = demA(x, z), r = nearRoute(x, z);
  if (r.d > 120 || r.km < 0 || r.km > SIM.LEN || onBridge(r.km * KM) || inTunnel(r.km * KM)) return g;
  const F = frameA(r.km * KM), hw = formHalf(r.km, r.n < 0 ? -1 : 1);
  if (r.d <= hw) return F.y;
  const toe = hw + Math.max(0.8, Math.abs(g - F.y) * 1.5);
  return r.d >= toe ? g : F.y + (g - F.y) * (r.d - hw) / (toe - hw);
}
function tilesReady(c) {
  if (!GEO.ok) return true;
  for (const x of [c * KM, c * KM + 500, c * KM + KM]) { const F = frameA(x), k = tileKey(Math.floor(F.x / TS), Math.floor(F.z / TS)); const t = TILES.get(k); if (GEO.tiles.has(k) && !(t && (t.h || t.failed))) return false; }
  return true;
}
/* land-use colours for December: ploughed fields, stubble and winter wheat, orchards, villages, water */
const LUC = { f: ["#7b6851", "#857358", "#6d7748", "#8d7d62", "#756a50"], o: ["#5d5f43"], r: ["#867d6e"], i: ["#8b8a85"], c: ["#8e877c"], y: ["#7a735f"], y2: ["#8a7f6c"], g: ["#717850"], a: ["#6b684b"], h: ["#b7bcc0"], x: ["#86795d"] };
const LAC = { W: "#4f5937", B: "#6f6d4e", M: "#5b6450", G: "#87825d", Y: "#bfae88" };
/* the ground picture of a tile, 4 m a pixel. Open land is cut into fields the way the irrigated Syrdarya plain is:
   blocks along the canals, each split into long strips; in December a strip is cotton stubble, autumn ploughing,
   young winter wheat or a wet (leached) field. The alpha channel carries each strip's furrow direction for the shader. */
const FIELD = [["#7a6753", "#82705a", "#736150"], ["#5f4b39", "#67523e", "#584634"], ["#6a7344", "#737c4b", "#63693f"], ["#4f4436", "#574b3b"], ["#8b7c60", "#86785e"]];
const FIELD_P = [0.35, 0.65, 0.9, 0.95, 1];        // cumulative shares: stubble, ploughed, wheat, wet, fallow
function gridAngle(f) {         // the main direction of canals (else roads) in the tile, folded into 0..90 degrees
  let cx = 0, sx = 0;
  const add = pts => { for (let i = 2; i < pts.length; i += 2) { const dx = pts[i] - pts[i - 2], dz = pts[i + 1] - pts[i - 1], l = Math.hypot(dx, dz), a = Math.atan2(dz, dx) * 4; cx += Math.cos(a) * l; sx += Math.sin(a) * l; } };
  for (const [cls, pts] of f.wl || []) if (cls !== "R") add(pts);
  if (Math.hypot(cx, sx) < 1) for (const [cls, pts] of f.road || []) add(pts);
  return Math.atan2(sx, cx) / 4;
}
function tileCanvas(t) {
  return canvasTex((c, Wd, Hd) => {
    const s = Wd / 40960, f = t.f, seed = t.x * 7919 + t.z * 104729;
    const path = (cx, rings) => { cx.beginPath(); for (const r of rings) { for (let i = 0; i < r.length; i += 2) cx[i ? "lineTo" : "moveTo"](r[i] * s, r[i + 1] * s); cx.closePath(); } };
    const mk = document.createElement("canvas"); mk.width = Wd; mk.height = Hd; const m = mk.getContext("2d");
    m.fillStyle = "#000"; m.fillRect(0, 0, Wd, Hd);
    c.fillStyle = "#7d6c55"; c.fillRect(0, 0, Wd, Hd);
    /* fields: blocks 380-620 m by 300-460 m on the canal grid, strips 90-160 m wide along the long side */
    const th = gridAngle(f), ca = Math.cos(th), sa = Math.sin(th), px = Wd / TS, R = TS * 0.75, cen = TS / 2;
    const pt = (u, v) => [(cen + u * ca - v * sa) * px, (cen + u * sa + v * ca) * px];
    const quad = (cx, u0, v0, u1, v1) => { cx.beginPath(); const q = [pt(u0, v0), pt(u1, v0), pt(u1, v1), pt(u0, v1)]; cx.moveTo(q[0][0], q[0][1]); for (let i = 1; i < 4; i++) cx.lineTo(q[i][0], q[i][1]); cx.closePath(); };
    let bi = 0;
    for (let v = -R; v < R; bi++) {
      const bh = 300 + rnd(seed + bi * 3.1) * 160;
      for (let u = -R, bj = 0; u < R; bj++) {
        const bw = 380 + rnd(seed + bi * 17.3 + bj * 5.7) * 240, along = rnd(seed + bi * 2.9 + bj * 11.1) < 0.5;        // strips run along u or along v
        const span = along ? bh : bw; let o = 0, k = 0;
        while (o < span - 20) {
          const w = Math.min(span - o, 90 + rnd(seed + bi * 7 + bj * 13 + k * 3.7) * 70), h = rnd(seed + bi * 31 + bj * 47 + k * 19);
          let ty = 0; while (h > FIELD_P[ty]) ty++;
          const pal = FIELD[ty]; c.fillStyle = pal[Math.floor(rnd(h * 97) * pal.length)];
          const [u0, v0, u1, v1] = along ? [u + 6, v + o + 2, u + bw - 6, v + o + w - 2] : [u + o + 2, v + 6, u + o + w - 2, v + bh - 6];
          quad(c, u0, v0, u1, v1); c.fill();
          if (ty !== 4) { const code = 8 + ((along ? 0 : 8) + Math.floor(th / Math.PI * 16 + 16)) % 16 * 15; m.fillStyle = `rgb(${code},${code},${code})`; quad(m, u0, v0, u1, v1); m.fill(); }
          o += w; k++;
        }
        u += bw;
      }
      v += bh;
    }
    /* grain over everything: two sizes of soft specks */
    for (let i = 0; i < 6000; i++) { const g = rnd(seed + i * 1.37), r = g < 0.8 ? 1 + g * 2 : 3 + g * 8; c.fillStyle = `rgba(${70 + rnd(i * 3.3) * 80},${60 + rnd(i * 5.1) * 60},${45 + rnd(i * 7.7) * 40},0.16)`; c.fillRect(rnd(i * 9.1 + seed) * Wd, rnd(i * 4.3 - seed) * Hd, r, r); }
    /* what is not a field: villages, orchards, industry, then scrub, wood, sand; grassland only tints */
    const none = rings => { m.fillStyle = "#000"; path(m, rings); m.fill("evenodd"); };
    for (const [cls, rings] of f.lu || []) {
      if (cls === "f") continue; const pal = LUC[cls] || ["#8b7c60"], h = Math.abs((rings[0][0] * 7 + rings[0][1] * 13) % 997); c.fillStyle = pal[h % pal.length]; path(c, rings); c.fill("evenodd"); none(rings);
      if (cls === "x" || cls === "g") {          // railway land and grass: dry winter grass in patches, not a flat colour
        c.save(); path(c, rings); c.clip("evenodd");
        let bx0 = 1e9, bx1 = -1e9, by0 = 1e9, by1 = -1e9; for (let i = 0; i < rings[0].length; i += 2) { bx0 = Math.min(bx0, rings[0][i] * s); bx1 = Math.max(bx1, rings[0][i] * s); by0 = Math.min(by0, rings[0][i + 1] * s); by1 = Math.max(by1, rings[0][i + 1] * s); }
        const na = Math.min(4000, (bx1 - bx0) * (by1 - by0) / 6);
        for (let i = 0; i < na; i++) { const g = rnd(h + i * 2.17); c.fillStyle = g < 0.5 ? `rgba(${150 + g * 60},${135 + g * 50},${95 + g * 30},0.35)` : `rgba(${75 + g * 30},${72 + g * 25},${50},0.3)`; const r = 1 + rnd(i * 5.3 + h) * 5; c.beginPath(); c.ellipse(bx0 + rnd(i * 1.7 + h) * (bx1 - bx0), by0 + rnd(i * 3.9 - h) * (by1 - by0), r, r * 0.7, rnd(i) * 3, 0, 6.3); c.fill(); }
        c.restore();
      }
    }
    for (const [cls, rings] of f.la || []) {
      c.globalAlpha = cls === "G" ? 0.3 : cls === "B" ? 0.55 : cls === "M" ? 0.7 : 1; c.fillStyle = LAC[cls] || "#6f6d4e"; path(c, rings); c.fill("evenodd"); c.globalAlpha = 1;
      if (cls !== "G") none(rings);
    }
    c.lineCap = "round"; c.lineJoin = "round";
    for (const [cls, pts] of f.wl || []) { c.strokeStyle = cls === "D" ? "rgba(62,70,58,0.9)" : "#4b5a5e"; c.lineWidth = Math.max(1, (cls === "D" ? 2.5 : cls === "S" ? 5 : cls === "C" ? 12 : 30) * s * 10); c.beginPath(); for (let i = 0; i < pts.length; i += 2) c[i ? "lineTo" : "moveTo"](pts[i] * s, pts[i + 1] * s); c.stroke(); }
    for (const [cls, rings] of f.wa || []) { c.fillStyle = "#43535a"; path(c, rings); c.fill("evenodd"); none(rings); }
    m.strokeStyle = "#000"; m.lineCap = "round";
    for (const [cls, pts] of f.road || []) {
      c.strokeStyle = "kv".includes(cls) ? "#9c8b6e" : "#5e5d5b"; c.lineWidth = Math.max(1, (RW[cls] || 5) * s * 10); m.lineWidth = c.lineWidth + 2;
      for (const cx of [c, m]) { cx.beginPath(); for (let i = 0; i < pts.length; i += 2) cx[i ? "lineTo" : "moveTo"](pts[i] * s, pts[i + 1] * s); cx.stroke(); }
    }
    /* the furrow mask goes into the alpha channel: 255 = no furrows, else 136 + 7 * direction (16 directions over 180 degrees) */
    const im = c.getImageData(0, 0, Wd, Hd), mm = m.getImageData(0, 0, Wd, Hd).data, d = im.data;
    for (let i = 0; i < d.length; i += 4) { const g = mm[i]; d[i + 3] = g < 4 ? 255 : 136 + 7 * Math.max(0, Math.min(15, Math.round((g - 8) / 15))); }
    c.putImageData(im, 0, 0);
  }, 1024, 1024);
}
const RW = { m: 22, t: 15, p: 11, s: 9, e: 7.5, u: 6, r: 6, l: 5, v: 4, k: 3.5 };
const WW = { R: 28, C: 10, S: 4.5 };
function terrainMat(t) {
  const m = mat("#ffffff", { map: texR("ground", TS / 6, TS / 6), normalMap: texR("ground_n", TS / 6, TS / 6, false), roughness: 1 }), macro = tileCanvas(t);
  macro.anisotropy = 8;
  m.onBeforeCompile = sh => {
    sh.uniforms.macroMap = { value: macro };
    sh.fragmentShader = "uniform sampler2D macroMap;\n" + sh.fragmentShader.replace("#include <map_fragment>",
      `#include <map_fragment>
       vec2 muv = vMapUv * ${(6 / TS).toFixed(8)}; vec4 mt = texture2D( macroMap, muv ); vec3 mc = mt.rgb; float lum = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
       diffuseColor.rgb = mc * (0.45 + 1.1 * lum);
       float fa = mt.a * 255.0;
       if (fa < 251.0) {          // a field: rows 0.9 m apart across its direction, and wider tractor passes, faded out with distance
         float ang = floor((fa - 136.0) / 7.0 + 0.5) * 0.19635, q = dot(vec2(muv.x, 1.0 - muv.y) * ${TS.toFixed(1)}, vec2(-sin(ang), cos(ang)));
         float fw = fwidth(q), rows = 0.5 + 0.5 * sin(q * 6.9813), pass = 0.5 + 0.5 * sin(q * 0.3491 + sin(q * 0.013) * 2.0);
         diffuseColor.rgb *= mix(1.0, 0.8 + 0.3 * rows, clamp(1.0 - fw * 1.4, 0.0, 1.0) * 0.85) * mix(1.0, 0.94 + 0.1 * pass, clamp(1.0 - fw * 0.05, 0.0, 1.0));
       } diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.88, 0.92) * (0.75 + 0.35 * lum), snowAmt);`);
    sh.uniforms.snowAmt = WEA.snow; sh.fragmentShader = "uniform float snowAmt;\n" + sh.fragmentShader;
  };
  m.userData.macro = macro; return m;
}
/* draped ribbons: roads, canals; y from the ground plus a lift */
function ribbon(P, U, pts, ox, oz, w, lift, yAt, C) {
  const n = pts.length / 2; if (n < 2) return;
  const X = [], Z = [];
  for (let i = 0; i < n; i++) { X.push(pts[i * 2] / 10 + ox); Z.push(pts[i * 2 + 1] / 10 + oz); }
  // resample every 8 m so the ribbon follows the ground
  const RX = [X[0]], RZ = [Z[0]];
  for (let i = 1; i < n; i++) { const d = Math.hypot(X[i] - X[i - 1], Z[i] - Z[i - 1]), k = Math.ceil(d / 8); for (let q = 1; q <= k; q++) { RX.push(X[i - 1] + (X[i] - X[i - 1]) * q / k); RZ.push(Z[i - 1] + (Z[i] - Z[i - 1]) * q / k); } }
  let v = 0;
  const L = [];
  for (let i = 0; i < RX.length; i++) {
    const a = Math.max(0, i - 1), b = Math.min(RX.length - 1, i + 1), dx = RX[b] - RX[a], dz = RZ[b] - RZ[a], l = Math.hypot(dx, dz) || 1, nx = -dz / l * w / 2, nz = dx / l * w / 2;
    const y = yAt(RX[i], RZ[i]) + lift;
    if (i) v += Math.hypot(RX[i] - RX[i - 1], RZ[i] - RZ[i - 1]);
    if (C) C.push(RX[i], y, RZ[i], v);
    L.push([RX[i] + nx, y, RZ[i] + nz, RX[i] - nx, y, RZ[i] - nz, v]);
  }
  for (let i = 1; i < L.length; i++) {
    const p = L[i - 1], q = L[i];
    const A = [p[0], p[1], p[2]], B = [p[3], p[4], p[5]], C = [q[3], q[4], q[5]], D = [q[0], q[1], q[2]];
    for (const [t, uv] of [[A, [0, p[6]]], [C, [1, q[6]]], [B, [1, p[6]]], [A, [0, p[6]]], [D, [0, q[6]]], [C, [1, q[6]]]]) { P.push(t[0], t[1], t[2]); U.push(uv[0], uv[1] / w); }
  }
}
function meshOf(P, U, m, C) {
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  if (U) g.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2)); if (C) g.setAttribute("color", new THREE.Float32BufferAttribute(C, 3));
  g.computeVertexNormals(); const x = new THREE.Mesh(g, m); x.receiveShadow = true; return x;
}
const WALLC = ["#d8cfbf", "#cfc3ad", "#e2dccf", "#bfb4a0", "#d3c7b1", "#a99d88", "#c9bba3"].map(c => new THREE.Color(c)), ROOFC = ["#7d8085", "#9a6a52", "#6a6e72", "#b0b3b5", "#8c8f92", "#85584a"].map(c => new THREE.Color(c));
function buildTile(t) {
  const grp = new THREE.Group(), ox = t.x * TS, oz = t.z * TS, H = t.h;
  /* terrain grid, pushed under the formation near the line */
  const P = new Float32Array(TN * TN * 3), U = new Float32Array(TN * TN * 2), I = [];
  for (let j = 0; j < TN; j++) for (let i = 0; i < TN; i++) {
    const k = j * TN + i, x = ox + i * TSTEP, z = oz + j * TSTEP; let y = H[k] / 10;
    const r = nearRoute(x, z);
    if (r.d < 150 && r.km > -0.2 && r.km < SIM.LEN + 0.2 && !onBridge(r.km * KM) && !inTunnel(r.km * KM)) { const F = frameA(r.km * KM), hw = formHalf(Math.max(0, Math.min(SIM.LEN, r.km)), r.n < 0 ? -1 : 1); if (r.d < hw + 22) y = Math.min(y, F.y - 1.2); }
    P[k * 3] = i * TSTEP; P[k * 3 + 1] = y; P[k * 3 + 2] = j * TSTEP; U[k * 2] = i / (TN - 1); U[k * 2 + 1] = j / (TN - 1);
    if (i < TN - 1 && j < TN - 1) I.push(k, k + TN, k + 1, k + 1, k + TN, k + TN + 1);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(P, 3)); g.setAttribute("uv", new THREE.BufferAttribute(U, 2)); g.setIndex(I); g.computeVertexNormals();
  const tm = terrainMat(t), ter = new THREE.Mesh(g, tm); ter.receiveShadow = true; grp.add(ter);
  const yG = (x, z) => groundA(x, z) - 0;
  const f = t.f, lp = (x, z) => [x - ox, z - oz];
  /* roads: asphalt and dirt; bridges over the railway raised above the overhead line, with their ramps */
  const ends = [];
  for (const [cls, pts, br] of f.road || []) if (br) {
    for (let i = 0; i < pts.length; i += 2) { const x = pts[i] / 10 + ox, z = pts[i + 1] / 10 + oz, r = nearRoute(x, z); if (r.d < 40) { const F = frameA(r.km * KM); ends.push({ pts, h: F.y + 9.0 }); break; } }
  }
  const lift = (x, z, base) => {
    let y = base;
    for (const e of ends) for (let i = 0; i < e.pts.length; i += 2) { const d = Math.hypot(e.pts[i] / 10 + ox - x, e.pts[i + 1] / 10 + oz - z); if (d < 160) y = Math.max(y, e.h - (e.h - base) * Math.min(1, d / 160) ** 1.2); }
    return y;
  };
  const RB = {}, RD = [], RDU = [], lanes = [];
  for (const [cls, pts, br] of f.road || []) {
    const dirt = "kv".includes(cls), w = RW[cls] || 5, key = M.road[cls] ? cls : "l", b = RB[key] || (RB[key] = [[], []]), C = "mtps".includes(cls) ? [] : null;
    ribbon(dirt ? RD : b[0], dirt ? RDU : b[1], pts, ox, oz, w, dirt ? 0.12 : 0.18, (x, z) => lift(x, z, yG(x, z)), C);
    if (C && C.length > 6) {          // the centre line of a main road, for the cars; points near the railway marked, unless on a bridge
      const n = C.length / 4, bad = new Uint8Array(n); let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
      for (let i = 0; i < n; i++) { const x = C[i * 4], z = C[i * 4 + 2], r = nearRoute(x, z); x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); if (r.d < 30 && C[i * 4 + 1] < frameA(r.km * KM).y + 5) bad[i] = 1; }
      lanes.push({ cls, w, C, bad, bb: [x0, x1, z0, z1], id: lanes.length + t.x * 131 + t.z * 977 });
    }
  }
  const shift = arr => { for (let i = 0; i < arr.length; i += 3) { arr[i] -= ox; arr[i + 2] -= oz; } return arr; };
  for (const k in RB) if (RB[k][0].length) grp.add(meshOf(shift(RB[k][0]), RB[k][1], M.road[k]));
  if (RD.length) grp.add(meshOf(shift(RD), RDU, M.dirt));
  t.lanes = lanes;
  /* water: canals, streams and rivers as ribbons, lakes and river areas as flat surfaces */
  const WP = [];
  for (const [cls, pts] of f.wl || []) if (WW[cls]) ribbon(WP, [], pts, ox, oz, WW[cls], 0.08, (x, z) => demA(x, z) - 0.4);
  for (const [cls, rings] of f.wa || []) {
    const outer = rings[0], cont = [], holes = [];
    let ymin = 1e9; for (let i = 0; i < outer.length; i += 2) { cont.push(new THREE.Vector2(outer[i] / 10, outer[i + 1] / 10)); ymin = Math.min(ymin, demA(outer[i] / 10 + ox, outer[i + 1] / 10 + oz)); }
    for (const r of rings.slice(1)) { const h = []; for (let i = 0; i < r.length; i += 2) h.push(new THREE.Vector2(r[i] / 10, r[i + 1] / 10)); holes.push(h); }
    if (cont.length < 3) continue;
    const all = cont.concat(...holes), tris = THREE.ShapeUtils.triangulateShape(cont, holes);
    for (const tr of tris) for (const q of [tr[0], tr[2], tr[1]]) WP.push(all[q].x + ox, ymin - 0.25, all[q].y + oz);
  }
  if (WP.length) { const wm = meshOf(shift(WP), null, M.water); wm.renderOrder = 1; grp.add(wm); }
  /* buildings: walls and flat roofs on the lowest corner */
  const BP = [], BC = [];
  for (const [cls, rings, h0] of f.bd || []) {
    const r = rings[0], n = r.length / 2; if (n < 3) continue;
    const cont = []; let area = 0, base = 1e9;
    for (let i = 0; i < n; i++) { const x = r[i * 2] / 10, z = r[i * 2 + 1] / 10; cont.push(new THREE.Vector2(x, z)); base = Math.min(base, yG(x + ox, z + oz)); }
    for (let i = 0; i < n; i++) { const a = cont[i], b = cont[(i + 1) % n]; area += a.x * b.y - b.x * a.y; }
    area = Math.abs(area) / 2; if (area < 6) continue;
    const hgt = h0 > 0 ? h0 : area < 50 ? 2.8 : area < 250 ? 3.6 + (Math.abs(r[0]) % 3) * 0.4 : area < 1200 ? 6.5 : 8.5, top = base + hgt + 0.25, bot = base - 0.6;
    const hsh = Math.abs(r[0] * 31 + r[1] * 17), wc = WALLC[hsh % WALLC.length], rc = ROOFC[(hsh >> 3) % ROOFC.length];
    for (let i = 0; i < n; i++) {
      const a = cont[i], b = cont[(i + 1) % n], sh = 0.86 + 0.14 * Math.abs(Math.sin(i * 1.7 + hsh));
      for (const [x, y, z] of [[a.x, bot, a.y], [b.x, bot, b.y], [b.x, top, b.y], [a.x, bot, a.y], [b.x, top, b.y], [a.x, top, a.y]]) { BP.push(x, y, z); BC.push(wc.r * sh, wc.g * sh, wc.b * sh); }
    }
    const tris = THREE.ShapeUtils.triangulateShape(cont, []);
    for (const tr of tris) for (const q of [tr[0], tr[2], tr[1]]) { BP.push(cont[q].x, top, cont[q].y); BC.push(rc.r, rc.g, rc.b); }
  }
  if (BP.length) { const bm = meshOf(BP, null, M.building, BC); bm.castShadow = true; grp.add(bm); }
  grp.userData.o = [ox, oz]; grp.position.set(ox - ORG.x, 0, oz - ORG.z);
  /* trees and power, kept as absolute points for the instanced meshes near the focus */
  const tr = { pop: [], rnd: [], shr: [] }, R = (x) => x;
  for (const [cls, pts] of f.tr || []) for (let i = 2; i < pts.length; i += 2) {
    const x0 = pts[i - 2] / 10 + ox, z0 = pts[i - 1] / 10 + oz, x1 = pts[i] / 10 + ox, z1 = pts[i + 1] / 10 + oz, d = Math.hypot(x1 - x0, z1 - z0);
    for (let s = 0; s < d; s += 7) tr.pop.push(x0 + (x1 - x0) * s / d + (rnd(s + i) - 0.5), z0 + (z1 - z0) * s / d + (rnd(s * 3 + i) - 0.5));
  }
  for (const [cls, p] of f.tp || []) tr.rnd.push(p[0] / 10 + ox, p[1] / 10 + oz);
  const scatter = (rings, step, out, cap) => {
    const r = rings[0]; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]); }
    const inside = (x, z) => { let c = false; for (const q of rings) for (let i = 0, j = q.length - 2; i < q.length; j = i, i += 2) { if (((q[i + 1] > z) !== (q[j + 1] > z)) && x < (q[j] - q[i]) * (z - q[i + 1]) / (q[j + 1] - q[i + 1]) + q[i]) c = !c; } return c; };
    let n = 0;
    for (let z = z0; z < z1 && n < cap; z += step * 10) for (let x = x0; x < x1 && n < cap; x += step * 10) { const jx = x + (rnd(x * 0.13 + z) - 0.5) * step * 8, jz = z + (rnd(z * 0.17 + x) - 0.5) * step * 8; if (inside(jx, jz)) { out.push(jx / 10 + ox, jz / 10 + oz); n++; } }
  };
  for (const [cls, rings] of f.la || []) if (cls === "W") scatter(rings, 7, tr.rnd, 3000); else if (cls === "B") scatter(rings, 9, tr.shr, 1500);
  for (const [cls, rings] of f.lu || []) if (cls === "o") scatter(rings, 6, tr.rnd, 2500);
  const pw = { t: [], lines: [] }, pk = new Map();
  for (const [cls, p] of f.pt || []) { const x = p[0] / 10 + ox, z = p[1] / 10 + oz; pw.t.push(x, z, cls === "T" ? 1 : 0); pk.set(p[0] + ":" + p[1], cls); }
  for (const [cls, pts] of f.pl || []) { const L = []; let tall = 0; for (let i = 0; i < pts.length; i += 2) { L.push(pts[i] / 10 + ox, pts[i + 1] / 10 + oz); if (pk.get(pts[i] + ":" + pts[i + 1]) === "T") tall++; } pw.lines.push({ L, tall: tall * 2 >= L.length / 2 }); }
  t.trees = tr; t.pw = pw; return grp;
}
/* a section's tiles are gzip-compressed JSON (.jz), unpacked here (a server that sends them already unpacked also works) */
async function jzTile(u) {
  let b = globalThis.LOADGEO ? await globalThis.LOADGEO(u) : await (await fetch(GEO.base + u)).arrayBuffer();
  const v = new Uint8Array(b);
  if (v[0] === 0x1f && v[1] === 0x8b) b = await new Response(new Blob([v]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  return JSON.parse(new TextDecoder().decode(b));
}
async function loadTile(k) {
  const t = TILES.get(k); if (t.loading || t.h) return; t.loading = true;
  try {
    const d = GEO.meta.tz ? await jzTile(GEO.rp + "t/" + k + ".jz") : globalThis.LOADGEO ? await globalThis.LOADGEO(GEO.rp + "t/" + k + ".json") : await (await fetch(GEO.base + GEO.rp + "t/" + k + ".json")).json();
    const b = atob(d.h), a = new Int16Array(TN * TN); for (let i = 0; i < a.length; i++) a[i] = (b.charCodeAt(i * 2) | (b.charCodeAt(i * 2 + 1) << 8)) << 16 >> 16;
    Object.assign(t, { x: d.x, z: d.z, f: d.f, h: a });
  } catch (e) { console.warn("3D tile", k, e); t.failed = true; }
  t.loading = false;
}
let tileBuilt = 0;
function tilesNear(fw) {       // fw: absolute focus point
  if (!GEO.ok) return;
  const R = [4000, 6000, NEAR * KM + 1500][QL], a0 = Math.floor((fw.x - R) / TS), a1 = Math.floor((fw.x + R) / TS), b0 = Math.floor((fw.z - R) / TS), b1 = Math.floor((fw.z + R) / TS);
  let built = 0;
  for (let a = a0; a <= a1; a++) for (let b = b0; b <= b1; b++) {
    const k = tileKey(a, b); if (!GEO.tiles.has(k)) continue;
    const cx = a * TS + TS / 2, cz = b * TS + TS / 2; if (Math.hypot(cx - fw.x, cz - fw.z) > R + TS * 0.71) continue;
    if (!TILES.has(k)) TILES.set(k, {});
    const t = TILES.get(k); t.seen = performance.now();
    if (!t.h && !t.failed) loadTile(k);
    else if (t.h && !t.grp && built < 1 && !t.failed) { t.grp = buildTile(t); scene.add(t.grp); built++; treesAt = null; }
  }
  for (const [k, t] of TILES) if (t.grp && performance.now() - t.seen > 20000) { scene.remove(t.grp); t.grp.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material && o.material.userData.macro) { o.material.userData.macro.dispose(); o.material.dispose(); } }); t.grp = null; }
}
/* the far ranges: one coarse mesh, its colour by height (snow above 2600 m in December), in its own thin haze */
function buildFar() {
  if (!FAR) return;
  const { nx, nz, step, x0, z0, h } = FAR, P = new Float32Array(nx * nz * 3), Cc = new Float32Array(nx * nz * 3), I = [], c = new THREE.Color();
  const lo = new THREE.Color("#8d7d5f"), mid = new THREE.Color("#7a6f5e"), rock = new THREE.Color("#6e6a66"), snow = new THREE.Color("#e9edf2");
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i, y = h[k]; P[k * 3] = x0 + i * step; P[k * 3 + 1] = y - 6; P[k * 3 + 2] = z0 + j * step;
    if (y < 600) c.copy(lo); else if (y < 1500) c.copy(lo).lerp(mid, (y - 600) / 900); else if (y < 2500) c.copy(mid).lerp(rock, (y - 1500) / 1000); else c.copy(rock).lerp(snow, Math.min(1, (y - 2500) / 400));
    Cc[k * 3] = c.r; Cc[k * 3 + 1] = c.g; Cc[k * 3 + 2] = c.b;
    if (i < nx - 1 && j < nz - 1) I.push(k, k + nx, k + 1, k + 1, k + nx, k + nx + 1);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(P, 3)); g.setAttribute("color", new THREE.BufferAttribute(Cc, 3)); g.setIndex(I); g.computeVertexNormals();
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, fog: false });
  m.onBeforeCompile = sh => {
    sh.uniforms.haze = farHaze; sh.uniforms.hazeK = { value: 1 / 26000 };
    sh.vertexShader = "varying float vDist;\n" + sh.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\n vDist = -mvPosition.z;");
    sh.fragmentShader = "uniform vec3 haze; uniform float hazeK; varying float vDist;\n" + sh.fragmentShader.replace("#include <dithering_fragment>", "#include <dithering_fragment>\n gl_FragColor.rgb = mix(haze, gl_FragColor.rgb, exp(-vDist * hazeK));");
  };
  farMesh = new THREE.Mesh(g, m); farMesh.receiveShadow = false; farMesh.frustumCulled = false; scene.add(farMesh);
}
const farHaze = { value: new THREE.Color("#c9d8e4") };

/* ---------- trees: OpenStreetMap tree rows (poplars), single trees, woods and orchards, scrub; bare in December ---------- */
const POP_N = 9000, RND_N = 9000, SHR_N = 5000;
let trunks, crowns, rtrunks, rcrowns, shrubs;
function crownGeo(tall) {        // a crown: a stretched icosphere with its vertices pushed in and out (poplar slim and tall)
  const g = new THREE.IcosahedronGeometry(1, 3), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), n = 0.78 + 0.34 * rnd(i * 3.1); p.setXYZ(i, x * (tall ? 1.5 : 3.2) * n, y * (tall ? 6 : 2.8) * (0.9 + 0.1 * n) + (tall ? 8 : 5.2), z * (tall ? 1.5 : 3.2) * n); }
  g.computeVertexNormals(); return g;
}
function buildLandscape() {
  const trunk = new THREE.CylinderGeometry(0.12, 0.25, 4, 6); trunk.translate(0, 2, 0);
  const crownM = mat("#ffffff", { roughness: 0.95, transparent: true, opacity: 0.9 });
  trunks = new THREE.InstancedMesh(trunk, mat("#4b3a2a"), POP_N); crowns = new THREE.InstancedMesh(crownGeo(true), crownM, POP_N);
  const rt = new THREE.CylinderGeometry(0.16, 0.3, 3.6, 6); rt.translate(0, 1.8, 0);
  rtrunks = new THREE.InstancedMesh(rt, mat("#4a3b2e"), RND_N); rcrowns = new THREE.InstancedMesh(crownGeo(false), crownM, RND_N);
  const sg = new THREE.IcosahedronGeometry(0.8, 1); sg.scale(1, 0.55, 1); sg.translate(0, 0.35, 0);
  shrubs = new THREE.InstancedMesh(sg, mat("#ffffff", { roughness: 1 }), SHR_N);
  for (const m of [crowns, rcrowns, shrubs]) m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(m.count * 3), 3);
  for (const x of [trunks, crowns, rtrunks, rcrowns, shrubs]) { x.castShadow = true; x.receiveShadow = true; x.frustumCulled = false; x.count = 0; scene.add(x); }
}
const BARE = [new THREE.Color("#6b6156"), new THREE.Color("#5f574c"), new THREE.Color("#746a5c"), new THREE.Color("#57513f")], SHR = [new THREE.Color("#7c7655"), new THREE.Color("#6a6a48"), new THREE.Color("#8a7f5e")];
function placeTrees(fw) {        // fw: absolute focus; refilled when it moves 120 m or a tile arrives
  const key = Math.round(fw.x / 120) + ":" + Math.round(fw.z / 120) + ":" + ORG.x + ":" + ORG.z; if (treesAt === key) return; treesAt = key;
  const Rr = TREE_R, Cc = new THREE.Color(); let np = 0, nr = 0, ns = 0;
  const put = (im, cm, n, x, z, i, sc, pal) => {
    const y = groundA(x, z); Q.setFromAxisAngle(YAX, rnd(i) * 6.28); V3.set(x - ORG.x, y - 0.1, z - ORG.z); SC.set(sc, sc * (0.85 + rnd(i * 9) * 0.3), sc); M4.compose(V3, Q, SC);
    im.setMatrixAt(n, M4); if (cm) { cm.setMatrixAt(n, M4); cm.setColorAt(n, Cc.copy(pal[Math.floor(rnd(i * 13) * pal.length)]).multiplyScalar(0.85 + rnd(i * 17) * 0.3)); } else im.setColorAt(n, pal[Math.floor(rnd(i * 5.5) * pal.length)]);
  };
  for (const [, t] of TILES) {
    if (!t.trees || !t.grp) continue;
    const T = t.trees;
    for (let i = 0; i < T.pop.length && np < POP_N; i += 2) { const x = T.pop[i], z = T.pop[i + 1]; if (Math.abs(x - fw.x) > Rr || Math.abs(z - fw.z) > Rr) continue; const r = nearRoute(x, z); if (r.d < formHalf(Math.max(0, Math.min(SIM.LEN, r.km)), r.n < 0 ? -1 : 1) + 6) continue; if (TREE_F < 1 && rnd(x * 0.37 + z * 1.91) > TREE_F) continue; put(trunks, crowns, np++, x, z, x * 0.7 + z, 0.75 + rnd(x + z) * 0.55, BARE); }
    for (let i = 0; i < T.rnd.length && nr < RND_N; i += 2) { const x = T.rnd[i], z = T.rnd[i + 1]; if (Math.abs(x - fw.x) > Rr || Math.abs(z - fw.z) > Rr) continue; const r = nearRoute(x, z); if (r.d < formHalf(Math.max(0, Math.min(SIM.LEN, r.km)), r.n < 0 ? -1 : 1) + 6) continue; if (TREE_F < 1 && rnd(x * 0.37 + z * 1.91) > TREE_F) continue; put(rtrunks, rcrowns, nr++, x, z, x * 1.3 + z, 0.7 + rnd(x * 2 + z) * 0.6, BARE); }
    for (let i = 0; i < T.shr.length && ns < SHR_N; i += 2) { const x = T.shr[i], z = T.shr[i + 1]; if (Math.abs(x - fw.x) > Rr || Math.abs(z - fw.z) > Rr) continue; if (TREE_F < 1 && rnd(x * 0.37 + z * 1.91) > TREE_F) continue; put(shrubs, null, ns++, x, z, x + z * 1.1, 0.6 + rnd(x - z) * 1.2, SHR); }
  }
  SC.set(1, 1, 1);
  trunks.count = crowns.count = np; rtrunks.count = rcrowns.count = nr; shrubs.count = ns;
  for (const m of [trunks, crowns, rtrunks, rcrowns, shrubs]) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
}
/* power lines: lattice towers (or poles) at the line's points, three wires with sag between them */
const PT_N = 400; let towers, poles, pwLines, pwAt = null;
function buildPower() {
  const tg = new THREE.CylinderGeometry(0.5, 3.2, 30, 4, 1, true); tg.translate(0, 15, 0);
  const arm = new THREE.BoxGeometry(0.35, 0.35, 11); arm.translate(0, 26, 0);
  towers = new THREE.InstancedMesh(merge([tg.toNonIndexed(), arm.toNonIndexed()]), mat("#9aa2aa", { map: latticeTex(), alphaTest: 0.5, side: THREE.DoubleSide, metalness: 0.5 }), PT_N);
  const pg = new THREE.CylinderGeometry(0.13, 0.17, 10, 6); pg.translate(0, 5, 0);
  poles = new THREE.InstancedMesh(pg, mat("#b6b1a7"), PT_N);
  for (const m of [towers, poles]) { m.castShadow = true; m.frustumCulled = false; m.count = 0; scene.add(m); }
  pwLines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: "#2e3237" })); pwLines.frustumCulled = false; scene.add(pwLines);
}
function placePower(fw) {
  const key = Math.round(fw.x / 300) + ":" + Math.round(fw.z / 300) + ":" + ORG.x + ":" + ORG.z + ":" + TILES.size; if (pwAt === key) return; pwAt = key;
  const R = 5000, P = []; let nt = 0, np = 0;
  for (const [, t] of TILES) {
    if (!t.pw || !t.grp) continue;
    const pt = t.pw.t;
    for (let i = 0; i < pt.length; i += 3) {
      const x = pt[i], z = pt[i + 1]; if (Math.abs(x - fw.x) > R || Math.abs(z - fw.z) > R) continue;
      V3.set(x - ORG.x, groundA(x, z) - 0.3, z - ORG.z); Q.identity(); M4.compose(V3, Q, SC);
      if (pt[i + 2]) { if (nt < PT_N) towers.setMatrixAt(nt++, M4); } else if (np < PT_N) poles.setMatrixAt(np++, M4);
    }
    for (const { L, tall } of t.pw.lines) {
      for (let i = 2; i < L.length; i += 2) {
        const x0 = L[i - 2], z0 = L[i - 1], x1 = L[i], z1 = L[i + 1];
        if (Math.min(Math.abs(x0 - fw.x), Math.abs(x1 - fw.x)) > R || Math.min(Math.abs(z0 - fw.z), Math.abs(z1 - fw.z)) > R) continue;
        const d = Math.hypot(x1 - x0, z1 - z0); if (d < 5 || d > 700) continue;
        const nx = -(z1 - z0) / d, nz = (x1 - x0) / d, hh = tall ? 25.8 : 9.4, y0 = groundA(x0, z0) + hh, y1 = groundA(x1, z1) + hh, sag = tall ? d * 0.03 : d * 0.02, N = 8;
        for (const off of tall ? [-5, 0, 5] : [-0.6, 0.6]) for (let q = 0; q < N; q++) {
          const f0 = q / N, f1 = (q + 1) / N;
          P.push(x0 + (x1 - x0) * f0 + nx * off - ORG.x, y0 + (y1 - y0) * f0 - sag * 4 * f0 * (1 - f0), z0 + (z1 - z0) * f0 + nz * off - ORG.z,
                 x0 + (x1 - x0) * f1 + nx * off - ORG.x, y0 + (y1 - y0) * f1 - sag * 4 * f1 * (1 - f1), z0 + (z1 - z0) * f1 + nz * off - ORG.z);
        }
      }
    }
  }
  towers.count = nt; poles.count = np; towers.instanceMatrix.needsUpdate = poles.instanceMatrix.needsUpdate = true;
  pwLines.geometry.dispose(); pwLines.geometry = new THREE.BufferGeometry(); pwLines.geometry.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
}

/* km posts: a white post every km on the track II side, its number shown when near */
function buildKmPosts() {
  const n = Math.floor(SIM.LEN) + 1, g = new THREE.BoxGeometry(0.16, 1.4, 0.16); g.translate(0, 0.7, 0);
  kmPosts = new THREE.InstancedMesh(g, mat("#f2f5fa"), n);
  kmPosts.count = 0; kmPosts.frustumCulled = false; scene.add(kmPosts); kmPosts.userData.lab = new Map();
}
function placeKmLabels(fx) {
  let n = 0; for (let k = Math.max(0, Math.floor(fx / KM) - 8); k <= Math.min(SIM.LEN, Math.floor(fx / KM) + 8); k++) { V3.set(k * KM, 0, 2.05 + 3.9); M4.compose(V3, Q.identity(), SC); kmPosts.setMatrixAt(n++, wM(M4)); }
  kmPosts.count = n; kmPosts.instanceMatrix.needsUpdate = true;
  const want = new Set(); for (let k = Math.max(0, Math.round(fx / KM) - 1); k <= Math.min(SIM.LEN, Math.round(fx / KM) + 1); k++) want.add(k);
  const m = kmPosts.userData.lab;
  for (const [k, s] of m) if (!want.has(k)) { scene.remove(s); dispose(s); m.delete(k); }
  for (const k of want) if (!m.has(k)) { const s = label(String(k), 40, "#0a1120", "rgba(242,245,250,0.95)", 0.32); scene.add(s); m.set(k, s); }
  for (const [k, s] of m) W(k * KM, 1.75, 5.95, s.position);
}

/* ---------- trains ----------
   Car bodies are extruded from a cross-section with a rounded roof; their sides carry a livery drawn on a canvas
   (windows, doors, stripes; the windows glow at night). Every car has two bogies with four wheels that turn with
   the distance run; electric locomotives, the high-speed head car and every other suburban car carry a pantograph. */
const BASE = RAIL_TOP + 0.95;
const KIND = {
  speed: { w: 2.94, h: 3.0, y: -0.6 }, speedEnd: { w: 2.96, h: 3.45, y: -0.4 }, hsr: { w: 3.1, h: 3.0, y: -0.45 }, hsrEnd: { w: 3.1, h: 3.45, y: -0.45 }, pass: { w: 3.25, h: 4.05, r: 0.8 }, sub: { w: 3.3, h: 4.0, r: 0.7 },
  locoP: { w: 3.1, h: 3.3, r: 0.45 }, locoF: { w: 3.16, h: 3.3, r: 0.45 }, box: { w: 3.15, h: 3.6, r: 0.25 }, gond: { w: 3.2, h: 2.1 }, tank: { w: 3.0, h: 3.0 }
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
/* the high-speed train (Afrosiyob, a Talgo 250): every car is lofted from one cross-section (a flat-bottomed,
   round-roofed superellipse). The power head's front 8.5 m is the Talgo "duck" nose: the roof falls steeply over a
   long raked windscreen, then runs out into a low, wide, gently sloping snout whose tip is rounded off; the skirt
   reaches down to the rails. Coaches are the short, low Talgo coaches. The ring is resampled by arc length so the
   livery (u along the car, v around the section) keeps its proportions on the sides, the roof and the nose. */
const HST_NR = 56, HST_NOSE = 8.5;
const sstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function hstRing(hw, bot, top, nT, nB) {
  const yc = (bot + top) / 2, a = (top - bot) / 2, P = [], M = 480;
  for (let i = 0; i <= M; i++) {
    const th = -Math.PI / 2 + (i / M) * Math.PI * 2, c = Math.cos(th), sn = Math.sin(th), n = sn > 0 ? nT : nB;
    P.push([hw * Math.sign(c) * Math.abs(c) ** (2 / n), yc + a * Math.sign(sn) * Math.abs(sn) ** (2 / n)]);
  }
  const L = [0]; for (let i = 1; i < P.length; i++) L.push(L[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
  const out = []; let k = 0;
  for (let j = 0; j <= HST_NR; j++) { const d = L[L.length - 1] * j / HST_NR; while (k < L.length - 2 && L[k + 1] < d) k++; const f = (d - L[k]) / (L[k + 1] - L[k] || 1); out.push([P[k][0] + (P[k + 1][0] - P[k][0]) * f, P[k][1] + (P[k + 1][1] - P[k][1]) * f]); }
  return out;                       // HST_NR + 1 points, the last one repeating the first (the UV seam)
}
const HST_TIP = 1.3;                    // height of the snout's top at its tip
function hstSection(u, w, h) {          // u = 0 at the start of the nose, 1 at its tip
  const e = Math.max(0, Math.min(1, u));
  const f = 0.62 * (1 - sstep(0.06, 0.62, e)) + 0.38 * (1 - e) ** 0.9;             // the roof line: a steep fall over the windscreen, then the long snout
  const hw = w / 2 * (1 - 0.16 * e ** 1.5) * (1 - 0.48 * sstep(0.78, 1, e) ** 1.3);  // the snout stays wide and is rounded off at its tip
  const bot = 0.15 - 0.5 * Math.min(1, e / 0.3) + 0.38 * sstep(0.84, 1, e);          // the skirt and deflector
  return hstRing(hw, bot, HST_TIP + (h - HST_TIP) * f, 3.0 - 0.7 * e, 8 - 5 * e);
}
function hstGeo(L, w, h, nose, y0) {
  const xs = [], secs = [], a = L / 2;
  if (nose) { xs.push(-a, a - HST_NOSE); for (let i = 1; i <= 30; i++) xs.push(a - HST_NOSE + HST_NOSE * (1 - (1 - i / 30) ** 1.3)); }
  else xs.push(-a, a);
  for (const x of xs) secs.push(nose && x > a - HST_NOSE ? hstSection((x - (a - HST_NOSE)) / HST_NOSE, w, h) : hstSection(0, w, h));
  const pos = [], uv = [], idx = [], R = HST_NR + 1;
  xs.forEach((x, i) => secs[i].forEach(([z, y], j) => { pos.push(x, y, z); uv.push((x + a) / L, j / HST_NR); }));
  for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < HST_NR; j++) { const A = i * R + j, B = (i + 1) * R + j; idx.push(A, B, A + 1, B, B + 1, A + 1); }
  const sideN = idx.length;
  const cap = (i, sgn, dx) => {        // a fan over an end section: the gangway end, or the snout's tip
    const c = pos.length / 3, sec = secs[i], yc = sec.reduce((m, p) => m + p[1], 0) / sec.length;
    pos.push(xs[i] + dx, yc, 0); uv.push(0.5, 0.5);
    const b = pos.length / 3, y1 = Math.min(...sec.map(p => p[1])), y2 = Math.max(...sec.map(p => p[1]));
    sec.forEach(([z, y]) => { pos.push(xs[i], y, z); uv.push(z / w + 0.5, (y - y1) / (y2 - y1 || 1)); });
    for (let j = 0; j < HST_NR; j++) sgn < 0 ? idx.push(c, b + j, b + j + 1) : idx.push(c, b + j + 1, b + j);
  };
  cap(0, -1, 0); cap(xs.length - 1, 1, nose ? 0.32 : 0);
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  g.addGroup(0, sideN, 0); g.addGroup(sideN, idx.length - sideN, 1); g.computeVertexNormals(); g.translate(0, y0 || 0, 0); return g;
}
/* the Afrosiyob livery, as on the Talgo 250 sets of O'zbekiston temir yo'llari: a white body; on the power head a
   sky-blue cap over the roof that sweeps down over the cab to frame the windscreen; a low stripe in the flag's
   colours (blue, white, green, with thin red lines) along every car; a gold emblem on the snout. */
function hstLivery(end, L, w, h) {
  const ring = hstSection(0, w, h), vy = y => { let best = 0, bd = 1e9; for (let j = 0; j <= HST_NR / 2; j++) { const d = Math.abs(ring[j][1] - y) + (ring[j][0] < 0 ? 9 : 0); if (d < bd) { bd = d; best = j; } } return best / HST_NR; };
  const nose0 = end ? (L - HST_NOSE) / L : 2, nU = HST_NOSE / L, eU = e => nose0 + e * nU;
  const vSkirt = vy(0.32), vS0 = vy(0.5), vS1 = vy(0.92), vWin0 = vy(end ? 1.55 : 1.2), vWin1 = vy(end ? 2.25 : 1.95), vCap = vy(h - 0.95);
  const W = 2048, H = 1024;
  const draw = (c, glow) => {
    const X = u => u * W, Y = v => H - v * H;
    const both = (u0, u1, v0, v1, f) => { for (const [a, b] of [[v0, v1], [1 - v1, 1 - v0]]) f(X(u0), Y(b), X(u1) - X(u0), (b - a) * H); };
    const rect = (u0, u1, v0, v1, col) => both(u0, u1, v0, v1, (x, y, ww, hh) => { c.fillStyle = col; c.fillRect(x, y, ww, hh); });
    const glass = (u0, u1, v0, v1, rad) => both(u0, u1, v0, v1, (x, y, ww, hh) => {
      if (glow) { c.fillStyle = "#fff"; c.beginPath(); c.roundRect(x, y, ww, hh, rad); c.fill(); return; }
      c.fillStyle = "#b9c0c6"; c.beginPath(); c.roundRect(x - 3, y - 3, ww + 6, hh + 6, rad + 2); c.fill();
      const g = c.createLinearGradient(x, y, x + ww * 0.5, y + hh); g.addColorStop(0, "#6c8395"); g.addColorStop(0.4, "#1d2832"); g.addColorStop(1, "#0e141a");
      c.fillStyle = g; c.beginPath(); c.roundRect(x, y, ww, hh, rad); c.fill();
    });
    if (glow) { c.fillStyle = "#000"; c.fillRect(0, 0, W, H); }
    else {
      c.fillStyle = "#f2f4f5"; c.fillRect(0, 0, W, H);
      for (let i = 0; i < 6000; i++) { c.fillStyle = `rgba(${Math.random() < 0.5 ? "0,0,0" : "255,255,255"},${Math.random() * 0.025})`; c.fillRect(Math.random() * W, Math.random() * H, 6, 3); }
      rect(0, 1, 0, vSkirt, "#44494f");                                        // underframe and skirt
      rect(0, 1, 0.47, 0.5, "#d9dde0");                                        // roof walkway
      /* the flag stripe: blue, red line, white, red line, green (top to bottom) */
      const sH = vS1 - vS0, st = [[0.62, 1, "#0099b5"], [0.56, 0.62, "#ce1126"], [0.44, 0.56, "#ffffff"], [0.38, 0.44, "#ce1126"], [0, 0.38, "#1eb53a"]];
      for (const [p0, p1, col] of st) rect(0, end ? nose0 + nU * 0.9 : 1, vS0 + sH * p0, vS0 + sH * p1, col);
      if (end) {
        /* the sky-blue cap: over the whole roof, coming down lower over the cab */
        for (const m of [0, 1]) { c.fillStyle = "#3f9ad8"; c.beginPath();
          const V = v => Y(m ? 1 - v : v), pts = [];
          for (let i = 0; i <= 60; i++) { const u = i / 60, r = sstep(nose0 - 0.12, nose0 + nU * 0.2, u) * (1 - sstep(nose0 + nU * 0.62, nose0 + nU * 0.74, u)); pts.push([u, vCap - 0.11 * r]); }
          c.moveTo(X(0), V(0.5)); pts.forEach(p => c.lineTo(X(p[0]), V(p[1]))); c.lineTo(X(1), V(0.5)); c.closePath(); c.fill(); }
        /* roof-side grilles of the power head */
        for (let u = 0.08; u < nose0 - 0.1; u += 0.11) both(u, u + 0.085, vWin0 + 0.01, vWin1 - 0.01, (x, y, ww, hh) => { c.fillStyle = "#cfd4d8"; c.fillRect(x, y, ww, hh); c.fillStyle = "rgba(40,48,56,0.55)"; for (let k = 0; k < ww; k += 7) c.fillRect(x + k, y + 4, 3, hh - 8); });
        /* gold emblem on top of the snout */
        c.fillStyle = "#c9a23c"; c.beginPath(); c.ellipse(X(eU(0.9)), Y(0.5), 0.018 * W, 0.03 * H, 0, 0, 7); c.fill();
        c.strokeStyle = "#8a6a1c"; c.lineWidth = 3; c.stroke();
      } else {
        rect(0, 1, vWin0 - 0.018, vWin0 - 0.01, "#3f9ad8");                       // a thin sky-blue line under the windows
      }
    }
    if (end) {
      /* the windscreen: one raked pane over the top of the nose, inside the blue cap */
      const wu0 = eU(0.13), wu1 = eU(0.56);
      if (!glow) { for (const [v0, v1] of [[0.37, 0.63]]) { c.fillStyle = "#0f161c"; c.beginPath(); c.roundRect(X(wu0), Y(v1), X(wu1) - X(wu0), (v1 - v0) * H, 50); c.fill();
          const g = c.createLinearGradient(0, Y(v1), 0, Y(v0)); g.addColorStop(0, "rgba(130,160,185,0.5)"); g.addColorStop(0.5, "rgba(30,45,58,0)"); g.addColorStop(1, "rgba(130,160,185,0.3)"); c.fillStyle = g; c.fill(); } }
      else { c.fillStyle = "rgba(255,255,255,0.2)"; c.fillRect(X(wu0), Y(0.63), X(wu1) - X(wu0), 0.26 * H); }
      glass(nose0 - 0.02, nose0 + 0.04, vWin0, vWin1 - 0.02, 16);              // cab side window
      both(nose0 - 0.09, nose0 - 0.05, vSkirt + 0.01, vWin1, (x, y, ww, hh) => { if (glow) return; c.strokeStyle = "rgba(0,0,0,0.45)"; c.lineWidth = 3; c.strokeRect(x, y, ww, hh); });   // crew door
    } else {
      for (let k = 0; k < 6; k++) glass(0.2 + k * 0.118, 0.2 + k * 0.118 + 0.085, vWin0, vWin1, 12);                  // passenger windows
      both(0.04, 0.13, vSkirt + 0.005, vWin1 + 0.02, (x, y, ww, hh) => { if (glow) return; c.strokeStyle = "rgba(0,0,0,0.45)"; c.lineWidth = 4; c.strokeRect(x, y, ww, hh); });
      glass(0.06, 0.11, vWin0 + 0.01, vWin1, 8);                                // door window
    }
  };
  return { map: canvasTex(c => draw(c, false), W, H), glow: canvasTex(c => draw(c, true), W, H) };
}
function hstTipTex() {            // the front of the snout: white with the gold emblem and two headlamp clusters
  return canvasTex((c, W, H) => {
    c.fillStyle = "#f2f4f5"; c.fillRect(0, 0, W, H); c.fillStyle = "#44494f"; c.fillRect(0, H * 0.86, W, H * 0.14);
    c.fillStyle = "#c9a23c"; c.beginPath(); c.arc(W / 2, H * 0.32, W * 0.09, 0, 7); c.fill();
    for (const x of [0.2, 0.8]) { c.fillStyle = "#1b2128"; c.beginPath(); c.roundRect(W * x - W * 0.1, H * 0.5, W * 0.2, H * 0.14, 10); c.fill(); c.fillStyle = "#f4f0da"; c.beginPath(); c.arc(W * x, H * 0.57, W * 0.035, 0, 7); c.fill(); }
  }, 256, 256);
}
/* electric locomotives, drawn from the side profile and extruded across the width with rounded edges.
   "y" is the passenger O'Z-Y (Zhuzhou/Siemens, one section, a cab at both ends; 22.73 m long, 3.10 m wide): the front
   is raked, bulges forward at the lamp cluster and leans back more steeply over the two windscreens.
   "f" is one section of a VL80S freight locomotive (16.42 m): an upright cab front with slightly inclined windscreens
   at +x, the inner end square. */
function locoGeo(L, w, h, type) {
  const s = new THREE.Shape(), a = L / 2;
  const front = type === "y" ? [[0.32, 0], [0.07, 0.42], [0, 1.0], [0.03, 1.32], [0.36, 1.72], [1.02, 2.76], [1.3, h - 0.18]] : [[0.3, 0], [0, 0.35], [0, 1.5], [0.12, 1.72], [0.42, 2.76], [0.5, h - 0.14]];
  const top = type === "y" ? 1.65 : 0.8;
  s.moveTo(-a + (type === "y" ? front[0][0] : 0), 0);
  for (const [dx, y] of front) s.lineTo(a - dx, y);
  s.quadraticCurveTo(a - top + 0.1, h, a - top, h);
  if (type === "y") { s.lineTo(-a + top, h); s.quadraticCurveTo(-a + top - 0.1, h, -a + front[front.length - 1][0], front[front.length - 1][1]); for (let i = front.length - 2; i >= 0; i--) s.lineTo(-a + front[i][0], front[i][1]); }
  else { s.lineTo(-a + 0.3, h); s.lineTo(-a, h - 0.3); s.lineTo(-a, 0); }
  s.closePath();
  const ww = w - 0.2, cabX = type === "y" ? 2.0 : 1.2, uv = {
    generateTopUV: (g, v, i, j, k) => [i, j, k].map(n => new THREE.Vector2((v[n * 3] + a) / L, v[n * 3 + 1] / h)),
    generateSideWallUV: (g, v, i, j, k, l) => {
      const P = [i, j, k, l], xm = P.reduce((m, n) => m + v[n * 3], 0) / 4, ym = P.reduce((m, n) => m + v[n * 3 + 1], 0) / 4;
      const cab = (xm > a - cabX || (type === "y" && xm < -a + cabX)) && ym < h - 0.12, rear = xm < 0;
      return P.map(n => { const zu = Math.max(0, Math.min(1, v[n * 3 + 2] / ww)); return cab ? new THREE.Vector2(rear ? 1 - zu : zu, v[n * 3 + 1] / h) : new THREE.Vector2(zu, ym > h / 2 ? 0.985 : 0.01); });
    }
  };
  const g = new THREE.ExtrudeGeometry(s, { depth: ww, bevelEnabled: true, bevelThickness: 0.1, bevelSize: 0.1, bevelSegments: 3, curveSegments: 8, UVGenerator: uv });
  g.translate(0, 0, -ww / 2);
  const p = g.attributes.position, q = g.attributes.uv, nar = x => { const d = type === "y" ? Math.abs(x) : x; return Math.max(0, (d - (a - 2.4)) / 2.4); };
  for (let i = 0; i < p.count; i++) { const f = nar(p.getX(i)); p.setZ(i, p.getZ(i) * (1 - (type === "y" ? 0.1 : 0.06) * f * f)); }     // the cab narrows towards the front
  const g0 = g.groups[0]; for (let i = g0.start; i < g0.start + g0.count; i++) if (p.getZ(i) < 0) q.setX(i, 1 - q.getX(i));   // both sides read left to right
  g.computeVertexNormals(); return g;
}
const LOCO_COL = { y: { lo: "#1d4e9a", hi: "#1d4e9a", band: "#f3f5f6", red: "#c8202a" }, f: { lo: "#2f5b3b", hi: "#2f5b3b", band: "#2f5b3b", red: "#c8402a" } };
function locoLivery(type) {    // the side: livery bands, cab windows and doors, grilles; a glow map for the cab windows
  const W = 1024, H = 256, C = LOCO_COL[type], y = type === "y";
  const draw = (c, glow) => {
    const Y = f => H - f * H, cabs = y ? [[0.055, 0.1], [0.9, 0.945]] : [[0.87, 0.93]];
    const win = (u0, u1, v0, v1) => { if (glow) { c.fillStyle = "#fff"; c.fillRect(W * u0, Y(v1), W * (u1 - u0), (v1 - v0) * H); return; }
      c.fillStyle = "#1a1d21"; c.fillRect(W * u0 - 3, Y(v1) - 3, W * (u1 - u0) + 6, (v1 - v0) * H + 6);
      const g = c.createLinearGradient(0, Y(v1), 0, Y(v0)); g.addColorStop(0, "#60778a"); g.addColorStop(1, "#131a21"); c.fillStyle = g; c.fillRect(W * u0, Y(v1), W * (u1 - u0), (v1 - v0) * H); };
    if (glow) { c.fillStyle = "#000"; c.fillRect(0, 0, W, H); for (const [u0, u1] of cabs) win(u0, u1, 0.6, 0.8); return; }
    c.fillStyle = C.lo; c.fillRect(0, 0, W, H);
    for (let i = 0; i < 2500; i++) { c.fillStyle = `rgba(${Math.random() < 0.5 ? "0,0,0" : "255,255,255"},${Math.random() * 0.03})`; c.fillRect(Math.random() * W, Math.random() * H, 4, 2); }
    if (y) {
      c.fillStyle = C.band; c.fillRect(0, Y(0.72), W, 0.33 * H);                 // white band, blue above and below
      c.fillStyle = C.red; c.fillRect(0, Y(0.39), W, 0.03 * H);                  // thin red stripe
      c.fillStyle = C.lo; c.font = "bold 44px Arial, sans-serif"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText("O'ZBEKISTON", W / 2, Y(0.555));
      c.fillStyle = "rgba(0,0,0,0.35)"; for (const x0 of [0.2, 0.62]) for (let x = W * x0; x < W * (x0 + 0.18); x += 9) c.fillRect(x, Y(0.93), 4, 0.17 * H);   // roof-side grilles
    } else {
      c.fillStyle = C.red; c.fillRect(0, Y(0.3), W, 0.08 * H); c.fillStyle = "#e3bf34"; c.fillRect(0, Y(0.31), W, 0.012 * H); c.fillRect(0, Y(0.225), W, 0.012 * H);   // red band lined in yellow
      c.fillStyle = "rgba(0,0,0,0.42)"; for (const x0 of [0.14, 0.4, 0.64]) for (let x = W * x0; x < W * (x0 + 0.18); x += 11) c.fillRect(x, Y(0.86), 5, 0.38 * H);  // louvres
      c.fillStyle = "rgba(210,215,210,0.8)"; for (let k = 0; k < 6; k++) c.fillRect(W * (0.18 + k * 0.1), Y(0.42), W * 0.05, 0.05 * H);
    }
    c.fillStyle = "#24272b"; c.fillRect(0, Y(0.08), W, 0.08 * H);                // underframe
    c.strokeStyle = "rgba(0,0,0,0.5)"; c.lineWidth = 3;
    for (const [u0, u1] of cabs) { win(u0, u1, 0.6, 0.8); const du = u0 < 0.5 ? u1 + 0.02 : u0 - 0.065; c.strokeRect(W * du, Y(0.84), W * 0.045, 0.74 * H); win(du + 0.008, du + 0.037, 0.62, 0.78); }
  };
  return { map: canvasTex(c => draw(c, false), W, H), glow: canvasTex(c => draw(c, true), W, H) };
}
function locoFront(type) {      // the cab end, by height: windscreens, lamps, livery bands, the buffer beam
  return canvasTex((c, W, H) => {
    const Y = f => H - f * H, C = LOCO_COL[type], y = type === "y", h = 3.3;
    const screen = (x0, x1, v0, v1) => { const g = c.createLinearGradient(0, Y(v1), 0, Y(v0)); g.addColorStop(0, "#7590a4"); g.addColorStop(0.5, "#1c2731"); g.addColorStop(1, "#0d1318"); c.fillStyle = g; c.fillRect(W * x0, Y(v1), W * (x1 - x0), (v1 - v0) * H); };
    const lamp = (x, v, r, col) => { c.fillStyle = col; c.beginPath(); c.arc(W * x, Y(v), r, 0, 7); c.fill(); };
    c.fillStyle = C.lo; c.fillRect(0, 0, W, H);
    if (y) {
      c.fillStyle = C.band; c.fillRect(0, Y(1.72 / h), W, (1.72 - 1.08) / h * H);    // white round the lamps, red stripe under it
      c.fillStyle = C.red; c.fillRect(0, Y(1.08 / h), W, 0.035 * H);
      c.fillStyle = "#15181c"; c.fillRect(W * 0.05, Y(2.8 / h), W * 0.9, (2.8 - 1.7) / h * H);
      screen(0.07, 0.485, 1.75 / h, 2.75 / h); screen(0.515, 0.93, 1.75 / h, 2.75 / h);
      c.strokeStyle = "#0a0c0e"; c.lineWidth = 3; c.beginPath(); c.moveTo(W * 0.27, Y(1.78 / h)); c.lineTo(W * 0.15, Y(2.5 / h)); c.moveTo(W * 0.73, Y(1.78 / h)); c.lineTo(W * 0.85, Y(2.5 / h)); c.stroke();   // wipers
      c.fillStyle = "#15181c"; c.fillRect(W * 0.4, Y(3.05 / h), W * 0.2, 0.05 * H); lamp(0.45, 3.0 / h, 6, "#fbf6df"); lamp(0.55, 3.0 / h, 6, "#fbf6df");   // twin top headlight
      c.fillStyle = "#1a1d21"; c.fillRect(W * 0.1, Y(1.45 / h), W * 0.8, 0.07 * H);  // lamp cluster: white inside, red outside
      lamp(0.33, 1.34 / h, 8, "#fbf6df"); lamp(0.67, 1.34 / h, 8, "#fbf6df"); lamp(0.16, 1.34 / h, 7, "#d2261f"); lamp(0.84, 1.34 / h, 7, "#d2261f");
      c.fillStyle = "#f3f5f6"; c.fillRect(W * 0.35, Y(0.96 / h), W * 0.3, 0.07 * H);  // number plate
      c.fillStyle = "#1d4e9a"; c.font = "bold 17px Arial, sans-serif"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText("O'Z-Y0105", W / 2, Y(0.85 / h));
    } else {
      c.fillStyle = C.red; c.fillRect(0, Y(1.5 / h), W, 1.15 / h * H); c.fillStyle = "#e3bf34"; c.fillRect(0, Y(1.52 / h), W, 0.02 * H); c.fillRect(0, Y(0.38 / h), W, 0.02 * H);
      c.fillStyle = "#15181c"; c.fillRect(W * 0.06, Y(2.78 / h), W * 0.88, (2.78 - 1.72) / h * H);
      screen(0.08, 0.48, 1.78 / h, 2.72 / h); screen(0.52, 0.92, 1.78 / h, 2.72 / h);
      lamp(0.5, 3.02 / h, 11, "#fbf6df"); lamp(0.18, 1.1 / h, 9, "#fbf6df"); lamp(0.82, 1.1 / h, 9, "#fbf6df"); lamp(0.3, 1.1 / h, 6, "#d2261f"); lamp(0.7, 1.1 / h, 6, "#d2261f");
    }
    c.fillStyle = "#24272b"; c.fillRect(0, Y(0.32 / h), W, 0.32 / h * H);        // buffer beam
    c.fillStyle = C.lo; c.fillRect(0, Y(0.985) - 2, W, 0.03 * H + 4);             // roof colour, sampled by the roof
    c.fillStyle = "#24272b"; c.fillRect(0, Y(0.02), W, 0.03 * H);
  }, 256, 256);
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
/* the train models made in Blender (tools/blender/make_trains.py): geo/trains.glb holds the geometry, UVs and the
   material names of each model, geo/trains.json its bogies, wheel size and pantographs; the liveries are tex/tr_*.
   A small GLB reader is enough here: one mesh per model, one primitive per material. */
const MODEL_OF = { hsrEnd: "hsr_head", hsr: "hsr_car", speedEnd: "talgo_head", speed: "talgo_coach", locoP: "ozy", locoF: "vl80", pass: "pcoach", sub: "emu", box: "box", tank: "tank", gond: "gond" };
let TRM = null;
async function loadTrainModels() {
  try {
    const get = u => globalThis.LOADGEO ? globalThis.LOADGEO(u) : fetch(GEO.base + u).then(r => { if (!r.ok) throw new Error(u + " " + r.status); return u.endsWith(".json") ? r.json() : r.arrayBuffer(); });
    const [meta, buf, cmeta, cbuf] = await Promise.all([get("trains.json"), get("trains.glb"), get("cars.json").catch(() => null), get("cars.glb").catch(() => null)]);
    const out = readGLB(buf, meta.models);
    TRM = { models: out, textured: new Set(meta.textured) };
    if (cbuf && cmeta) { const c = readGLB(cbuf, {}); VEHM = Object.keys(cmeta).map(k => ({ name: k, body: c[k + "_body"], trim: c[k + "_trim"], meta: cmeta[k] })).filter(v => v.body && v.trim); }
  } catch (e) { console.warn("3D train models", e); TRM = null; }
}
let VEHM = null;
function readGLB(buf, metas) {
  {
    const dv = new DataView(buf), jl = dv.getUint32(12, true), J = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jl))), bin = 20 + jl + 8;
    const acc = i => { const a = J.accessors[i], v = J.bufferViews[a.bufferView], n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type], off = bin + (v.byteOffset || 0) + (a.byteOffset || 0);
      const T = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array, 5121: Uint8Array }[a.componentType]; return new T(buf.slice(off, off + a.count * n * T.BYTES_PER_ELEMENT)); };
    const out = {};
    for (const node of J.nodes) {
      if (node.mesh == null) continue;
      const geos = [], names = [];
      for (const pr of J.meshes[node.mesh].primitives) {
        const g = new THREE.BufferGeometry(), uv = acc(pr.attributes.TEXCOORD_0);
        for (let i = 1; i < uv.length; i += 2) uv[i] = 1 - uv[i];           // glTF keeps v flipped; undo it so the textures load the usual way
        g.setAttribute("position", new THREE.BufferAttribute(acc(pr.attributes.POSITION), 3)); g.setAttribute("normal", new THREE.BufferAttribute(acc(pr.attributes.NORMAL), 3)); g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
        g.setIndex(new THREE.BufferAttribute(acc(pr.indices), 1)); geos.push(g); names.push(J.materials[pr.material].name);
      }
      const n = geos.reduce((m, g) => m + g.index.count, 0), I = new Uint32Array(n), g = new THREE.BufferGeometry();
      const P = [], N = [], U = []; let vo = 0, io = 0;
      geos.forEach((q, k) => { P.push(q.attributes.position.array); N.push(q.attributes.normal.array); U.push(q.attributes.uv.array); const ix = q.index.array; for (let i = 0; i < ix.length; i++) I[io + i] = ix[i] + vo; g.addGroup(io, ix.length, k); io += ix.length; vo += q.attributes.position.count; });
      const cat = (L, sz) => { const a = new Float32Array(L.reduce((m, x) => m + x.length, 0)); let o = 0; for (const x of L) { a.set(x, o); o += x.length; } return new THREE.BufferAttribute(a, sz); };
      g.setAttribute("position", cat(P, 3)); g.setAttribute("normal", cat(N, 3)); g.setAttribute("uv", cat(U, 2)); g.setIndex(new THREE.BufferAttribute(I, 1));
      out[node.name] = { geo: g, mats: names, gm: names.map(nm => J.materials.find(m => m.name === nm)), meta: metas[node.name] };
    }
    return out;
  }
}
const TRMAT = {};
function trainMat(name, gm) {
  if (TRMAT[name]) return TRMAT[name];
  let m;
  if (name === "int_light") m = new THREE.MeshBasicMaterial({ color: "#fff4e2" });
  else if (TRM.textured.has(name)) {
    const t = n => { const x = tex(n, n.endsWith("_c")); return x; };
    m = new THREE.MeshStandardMaterial({ map: t(name + "_c"), roughnessMap: t(name + "_m"), metalnessMap: t(name + "_m"), roughness: 1, metalness: 1, normalMap: t(name + "_n"), normalScale: new THREE.Vector2(0.8, 0.8),
      emissive: new THREE.Color("#ffdca0"), emissiveMap: t(name + "_e"), emissiveIntensity: 0, envMapIntensity: 1.1 });
  } else {
    const p = (gm && gm.pbrMetallicRoughness) || {}, c = p.baseColorFactor || [0.5, 0.5, 0.5, 1];
    m = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(c[0], c[1], c[2], THREE.LinearSRGBColorSpace), roughness: p.roughnessFactor ?? 0.5, metalness: p.metallicFactor ?? 0 });
  }
  return (TRMAT[name] = m);
}
let wheels, bogies, pantos, gangs, headL, tailL, coilBox, coilLed, roofKit, couplers; const CODEC = new THREE.Color();
function buildTrains() {
  for (const k in KIND) {
    const K = KIND[k], len = { hsr: 23.9, hsrEnd: 26.0, speed: 13.14, speedEnd: 20.0, pass: 24.3, sub: 25.6, locoP: 22.73, locoF: 16.42, box: 13.9, gond: 13.9, tank: 13.9 }[k];
    const loco = k === "locoP" || k === "locoF", hst = k === "speed" || k === "speedEnd" || k === "hsr" || k === "hsrEnd";
    if (TRM && TRM.models[MODEL_OF[k]]) { const md = TRM.models[MODEL_OF[k]], ms = md.mats.map((nm, i) => trainMat(nm, md.gm[i])), m = new THREE.InstancedMesh(md.geo, ms, 220); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; m.count = 0; scene.add(m);
      trainMesh[k] = { m, len: md.meta.len, K, side: ms[0], uids: [], md: md.meta, glb: true }; bodies.push(trainMesh[k]); continue; }
    const geo = hst ? hstGeo(len, K.w, K.h, k === "speedEnd", K.y) : k === "gond" ? gondGeo(len, K.w, K.h) : k === "tank" ? tankGeo(len, K.w) : loco ? locoGeo(len, K.w, K.h, k === "locoP" ? "y" : "f") : bodyGeo(len, K.w, K.h, K.r);
    const L = loco ? locoLivery(k === "locoP" ? "y" : "f") : hst ? hstLivery(k === "speedEnd", len, K.w, K.h) : livery(k), side = mat("#ffffff", { map: L.map, roughness: k === "tank" ? 0.5 : hst ? 0.3 : 0.45, metalness: hst || k === "tank" ? 0.25 : 0.1, emissive: new THREE.Color("#ffdca0"), emissiveMap: L.glow, emissiveIntensity: 0 });
    const cap = mat("#ffffff", { map: loco ? locoFront(k === "locoP" ? "y" : "f") : k === "speedEnd" ? hstTipTex() : capTex(hst ? "speed" : k), roughness: loco ? 0.35 : 0.5, metalness: loco ? 0.2 : 0 });
    const m = new THREE.InstancedMesh(geo, k === "tank" ? side : loco || hst ? [side, cap] : [cap, side], 220); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; m.count = 0; scene.add(m);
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
  /* the ALSN receiving coils: one over each rail, about 0.18 m above the rail head, hung from the leading bogie's frame
     ahead of the first wheelset; a lamp strip on the housing lights in the colour of the code the coil picks up,
     in the code's pulses */
  coilBox = new THREE.InstancedMesh(merge([new THREE.BoxGeometry(0.42, 0.2, 0.3).translate(0, 0.1, 0).toNonIndexed(), new THREE.BoxGeometry(0.06, 0.62, 0.06).translate(0, 0.5, 0).toNonIndexed()]), mat("#202326", { metalness: 0.4, roughness: 0.6 }), 400);
  coilLed = new THREE.InstancedMesh(new THREE.BoxGeometry(0.44, 0.05, 0.32), new THREE.MeshBasicMaterial({ color: "#ffffff" }), 400); coilLed.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(1200), 3);
  roofKit = new THREE.InstancedMesh(merge([new THREE.BoxGeometry(3.2, 0.42, 1.5).translate(-2.2, 0.21, 0).toNonIndexed(), new THREE.BoxGeometry(2.0, 0.32, 1.1).translate(2.6, 0.16, 0).toNonIndexed(), new THREE.CylinderGeometry(0.09, 0.09, 0.55, 8).translate(0.6, 0.27, 0.45).toNonIndexed(), new THREE.CylinderGeometry(0.09, 0.09, 0.55, 8).translate(0.6, 0.27, -0.45).toNonIndexed()]), mat("#5d6166", { metalness: 0.5, roughness: 0.5 }), 200);
  couplers = new THREE.InstancedMesh(merge([new THREE.BoxGeometry(1.9, 0.28, 0.32).toNonIndexed(), new THREE.BoxGeometry(0.5, 0.5, 0.5).translate(0.95, 0, 0).toNonIndexed(), new THREE.BoxGeometry(0.5, 0.5, 0.5).translate(-0.95, 0, 0).toNonIndexed()]), M.dark, 900);
  for (const x of [wheels, bogies, pantos, gangs, headL, tailL, coilBox, coilLed, roofKit, couplers]) { x.castShadow = x !== headL && x !== tailL; x.receiveShadow = true; x.frustumCulled = false; x.count = 0; scene.add(x); }
}
/* lateral position of a point of a train: on its siding inside the yard, moving across the throat, else on its track */
function zAt(t, km) {
  const zm = trz(t.tr, km);
  if (!t.sid || t.sidSt == null) return [zm, 0];
  const st = SIM.ST[t.sidSt], h = SIM.yardHalf(st), d = Math.abs(km - st.k), zs = SIDZ[t.sid];
  if (d <= h) return [zs, 0];
  if (d >= h + SIM.THR) return [zm, 0];
  const f = (d - h) / SIM.THR, s = Math.sign(km - st.k);
  return [zs + (zm - zs) * f, Math.atan2((zm - zs) * s, SIM.THR * KM)];
}
const kindOf = (t, i) => t.type === "hsr" ? (i === 0 || i === t.ty.cars - 1 ? "hsrEnd" : "hsr") : t.type === "speed" ? (i === 0 || i === t.ty.cars - 1 ? "speedEnd" : "speed") : t.type === "sub" ? "sub" : t.type === "pass" ? (i === 0 ? "locoP" : "pass") : i <= 1 ? "locoF" : ["box", "box", "tank", "gond"][Math.floor(rnd(t.uid * 31 + i) * 4)];
const QW = new THREE.Quaternion(), QZ = new THREE.Quaternion(), ZAX = new THREE.Vector3(0, 0, 1);
function placeTrains(fk) {
  for (const b of bodies) { b.m.count = 0; b.uids = []; }
  for (const k in intMesh) intMesh[k].count = 0;
  let nw = 0, nb = 0, np = 0, ng = 0, nh = 0, nt = 0, nk = 0, nq = 0, nc = 0;
  const sel = SIM.SEL, seen = new Set();
  const put = (im, n, x, y, z, q, sx = 1, sy = 1, sz = 1) => { V3.set(x, y, z); SC.set(sx, sy, sz); M4.compose(V3, q, SC); im.setMatrixAt(n, wM(M4)); SC.set(1, 1, 1); };
  for (const t of SIM.S.trains) {
    if (Math.abs(t.s - fk) > NEAR && Math.abs(SIM.tailOf(t) - fk) > NEAR) continue;
    const T = t.ty, cl = T.len / T.cars / KM, spin = (t.s * KM / 0.475) % (Math.PI * 2);
    QZ.setFromAxisAngle(ZAX, -spin * t.dir);
    /* cars one after another by their own lengths, with a 1 m coupling gap, from the head of the train backwards */
    let acc = 0, cx0 = null; const talgo = t.type === "speed", gap = talgo ? 0.1 : t.type === "hsr" ? 0.5 : 1.0;      // Talgo coaches are articulated, almost touching
    for (let i = 0; i < T.cars; i++) {
      const k = kindOf(t, i), B = trainMesh[k], at = acc + B.len / 2, km = t.s - t.dir * at / KM;
      if (i > 0 && !talgo && nc < 900) { const xg = t.s * KM - t.dir * (acc - 0.5), [zg] = zAt(t, xg / KM); put(couplers, nc++, xg, RAIL_TOP + 0.98, zg, Q); }
      acc += B.len + gap;
      if (i === 0) cx0 = km * KM;
      if (km < -0.05 || km > SIM.LEN + 0.05) continue;
      const [z, yaw] = zAt(t, km), x = km * KM, cs = Math.cos(yaw), sn = Math.sin(yaw);
      if (B.m.count >= 220) continue;
      Q.setFromAxisAngle(YAX, yaw + (t.dir < 0 ? Math.PI : 0) + (k === "locoF" && i === 1 || (k === "speedEnd" || k === "hsrEnd") && i > 0 ? Math.PI : 0));     // the second section of a freight locomotive faces back
      if (walk && walk.uid === t.uid && Math.abs(i - walk.ci) <= 2) {        // walking inside: this car's interior instead of its shell
        const im = intMesh[INT_OF[k]]; if (im && im.count < 8) { put(im, im.count++, x, RAIL_TOP, z, Q); }
        if (Math.abs(i - walk.ci) <= 1 && B.glb) { const md = B.md, ws = md.r / 0.475, flip = ((k === "speedEnd" || k === "hsrEnd") && i > 0) ? -1 : 1;
          for (const bc0 of md.bog) { const bc = bc0 * flip * t.dir; for (const a0 of md.ax) for (const g of [-G2, G2]) if (nw < 6000) { const d = bc + a0 * t.dir; QW.copy(Q).multiply(QZ); put(wheels, nw++, x + d * cs + g * sn, RAIL_TOP + md.r, z - d * sn + g * cs, QW, ws, ws, 1); } }
          continue; }
      }
      put(B.m, B.m.count, x, B.glb ? RAIL_TOP : k === "tank" || k === "gond" ? RAIL_TOP + 0.95 : BASE, z, Q); B.uids.push(t.uid); B.m.count++;
      if (B.glb) {       // the Blender model carries its bogie frames, roof gear and gangways; the wheels turn, so they stay separate
        const md = B.md, ws = md.r / 0.475, flip = (k === "locoF" && i === 1 || (k === "speedEnd" || k === "hsrEnd") && i > 0) ? -1 : 1;
        for (const bc0 of md.bog) { const bc = bc0 * flip * t.dir; for (const a0 of md.ax) for (const g of [-G2, G2]) if (nw < 6000) {
          const d = bc + a0 * t.dir; QW.copy(Q).multiply(QZ); put(wheels, nw++, x + d * cs + g * sn, RAIL_TOP + md.r, z - d * sn + g * cs, QW, ws, ws, 1); } }
        for (const [px, pz] of md.panto || []) if (np < 300 && (k !== "hsr" || i === 1 || i === T.cars - 2)) { const d = px * flip * t.dir; put(pantos, np++, x + d * cs, RAIL_TOP + pz, z - d * sn, Q); }
        if (k === "sub" && i % 2 === 1 && np < 300) put(pantos, np++, x, RAIL_TOP + md.top, z, Q);
        if (i < T.cars - 1 && k === "sub" && ng < 600) { const gl = B.len / 2 + gap / 2, gx = x - t.dir * gl * cs; put(gangs, ng++, gx, RAIL_TOP + 2.55, z + t.dir * gl * sn, Q); }
        continue;
      }
      const half = B.len / 2, bo = k === "box" || k === "gond" || k === "tank" ? half - 1.9 : k === "locoF" ? half - 3.4 : k === "locoP" ? half - 4.2 : half - 3.3, ax = k === "box" || k === "gond" || k === "tank" ? 0.9 : k === "locoP" ? 1.9 : 1.3;
      const axles = k === "locoP" ? [-ax, 0, ax] : k === "speed" ? [0] : [-ax, ax];      // the passenger locomotive runs on three-axle bogies; a Talgo coach on one axle pair at its rear
      for (const bc of k === "speed" ? [-half + 0.55] : [-bo, bo]) {
        if (nb < 1600 && k !== "speed") put(bogies, nb++, x + bc * cs, RAIL_TOP + 0.55, z - bc * sn, Q, k === "locoP" ? 1.6 : 1);
        for (const a of axles) for (const g of [-G2, G2]) if (nw < 6000) {
          const d = bc + a; QW.copy(Q).multiply(QZ); put(wheels, nw++, x + d * cs + g * sn, RAIL_TOP + 0.475, z - d * sn + g * cs, QW);
        }
      }
      const panto = k === "locoP" || k === "locoF" || k === "speedEnd" || (k === "sub" && i % 2 === 1);
      if (panto && np < 300) put(pantos, np++, k === "speedEnd" ? x - (i === 0 ? 1 : -1) * t.dir * 4.5 * cs : x, BASE + B.K.h + (B.K.y || 0), k === "speedEnd" ? z + (i === 0 ? 1 : -1) * t.dir * 4.5 * sn : z, Q);
      if ((k === "locoP" || k === "locoF") && nk < 200) put(roofKit, nk++, x, BASE + B.K.h, z, Q);
      if (i < T.cars - 1 && (k === "speed" || k === "speedEnd" || k === "pass" || k === "sub") && ng < 600) { const gl = B.len / 2 + gap / 2, gx = x - t.dir * gl * cs; put(gangs, ng++, gx, BASE + (talgo ? 0.5 : 1.4), z + t.dir * gl * sn, Q); }
    }
    /* the front: headlights, and the high-speed train's long nose with its windscreen; tail lights at the back */
    const [zf] = zAt(t, t.s), xf = t.s * KM;
    /* the receiving coils ahead of the leading wheelset (1.0 m behind the nose tip of the high-speed train, 1.4 m behind the front of the others) */
    if (nq < 398) {
      const xq = xf - t.dir * (t.type === "speed" || t.type === "hsr" ? 1.0 : 1.4), [zq] = zAt(t, xq / KM), c = t.rail ? SIM.CODES[t.rail] : null;
      const ph = (performance.now() / 1000) % 1.6, np2 = { "З": 3, "Ж": 2, "КЖ": 1 }[t.rail] || 0;
      const lit = !c ? false : t.rail === "КЖ" ? ph < 0.75 : Math.floor(ph / 0.32) < np2 && ph % 0.32 < 0.2;
      const col = c ? (t.rail === "КЖ" && Math.floor(performance.now() / 400) % 2 ? c[1] : c[0]) : "#3a3f46";
      for (const g of [-G2, G2]) { put(coilBox, nq, xq, RAIL_TOP + 0.18, zq + g, Q.identity()); put(coilLed, nq, xq, RAIL_TOP + 0.4, zq + g, Q.identity()); coilLed.setColorAt(nq++, CODEC.set(col).multiplyScalar(lit ? 1.6 : 0.18)); }
    }
    /* head and tail lamps: on the Talgo snout, low on its front; on the locomotives, in the lamp cluster under the windscreens */
    const hs = t.type === "speed" || t.type === "hsr", glb = !!trainMesh.locoP.glb;
    const [lx, ly, lz] = glb ? (t.type === "hsr" ? [0.05, 1.33, 0.52] : hs ? [0.2, 1.19, 0.55] : t.type === "pass" ? [0.02, 2.25, 0.53] : t.type === "sub" ? [0.02, 1.9, 1.0] : [0.02, 2.05, 0.99]) : [hs ? -0.2 : 0.02, hs ? 0.9 : t.type === "pass" ? 2.29 : 2.05, hs ? 0.5 : 0.55];
    for (const g of [-lz, lz]) if (nh < 120) put(headL, nh++, xf + t.dir * lx, RAIL_TOP + ly, zf + g, Q.identity());
    const xe = t.s * KM - t.dir * (acc - gap), xt = xe - t.dir * (hs ? lx : 0.02), [zt] = zAt(t, xt / KM), [ty, tz] = hs ? [ly, lz] : t.type === "sub" ? [1.9, 1.0] : [1.85, 1.1];
    for (const g of [-tz, tz]) if (nt < 120) put(tailL, nt++, xt, RAIL_TOP + ty, zt + g, Q.identity());
    seen.add(t.uid);
    if (sel === "tr:" + t.uid) { if (lastShot === "cab" || shot === "walk") { const s = labels.get(t.uid); if (s) s.visible = false; } else placeTag(t, xf, zf); }
  }
  couplers.count = nc; couplers.instanceMatrix.needsUpdate = true;
  for (const k in intMesh) intMesh[k].instanceMatrix.needsUpdate = true;
  roofKit.count = nk; roofKit.instanceMatrix.needsUpdate = true; wheels.count = nw; bogies.count = nb; pantos.count = np; gangs.count = ng; headL.count = nh; tailL.count = nt; coilBox.count = coilLed.count = nq; coilLed.instanceColor.needsUpdate = true;
  for (const x of [wheels, bogies, pantos, gangs, headL, tailL, coilBox, coilLed, ...bodies.map(b => b.m)]) x.instanceMatrix.needsUpdate = true;
  for (const [uid, s] of labels) if (!seen.has(uid) || sel !== "tr:" + uid) { scene.remove(s); dispose(s); labels.delete(uid); }
}
/* the selected train: its number and speed above the head car */
function placeTag(t, x, z) {
  const txt = t.no + " · " + t_("v.kmh", { v: Math.round(t.v * 3.6) }) + " · ALSN " + (t.rail ? SIM.disp(t.rail) : "—");
  let s = labels.get(t.uid);
  if (!s || s.userData.txt !== txt) { if (s) { scene.remove(s); dispose(s); } s = label(txt, 40, "#04121c", "rgba(73,214,255,0.92)", 0.8); s.userData.txt = txt; scene.add(s); labels.set(t.uid, s); }
  W(x, BASE + 7.5, z, s.position); s.visible = true;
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
    Q.setFromAxisAngle(YAX, 0); V3.set(x, 0, z); M4.compose(V3, Q, SC); sigMast.setMatrixAt(n, wM(M4));
    const two = sg.kind === "entry"; (two ? sigHead2 : sigHead1).setMatrixAt(two ? n2++ : n1++, wM(M4));
    const a = SIM.aspect(sg), face = x - d * 0.3;
    V3.set(face, two ? 6.3 : 5.6, z); M4.compose(V3, Q, SC); sigLamp.setMatrixAt(nl, wM(M4)); sigLamp.setColorAt(nl++, ASPC[a] || DARK);
    if (two) { V3.set(face, 5.6, z); M4.compose(V3, Q, SC); sigLamp.setMatrixAt(nl, wM(M4)); sigLamp.setColorAt(nl++, a === "ЖЖ" ? ASPC["Ж"] : DARK); }
    picks2.sig.push(sg.key); n++;
    tag("sig:" + sg.key, sg.name, x, two ? 7.6 : 6.8, z, near(sg.km, 0.35), 0.45);
  }
  sigMast.count = n; sigHead1.count = n1; sigHead2.count = n2; sigLamp.count = nl;
  /* KPTSh-5/7 cabinets with their sensors */
  n = 0; picks2.sen = [];
  for (const s of T.sen) {
    if (!near(s.km, 3) || n >= SEN_N) continue;
    const z = sideZ(s.tr, s.km, 4.4), x = s.km * KM + (s.tr === 1 ? -6 : 6), st = SIM.senState(s), ok = SIM.senRoute(s), lit = SIM.senLit(s);
    V3.set(x, 0, z); M4.compose(V3, Q.identity(), SC); senBox.setMatrixAt(n, wM(M4));
    V3.set(x, 1.5, z); M4.compose(V3, Q, SC); senLed.setMatrixAt(n, wM(M4));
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
    V3.set(x, 0, z); M4.compose(V3, Q.identity(), SC); bsTower.setMatrixAt(n, wM(M4)); bsHut.setMatrixAt(n, wM(M4));
    for (let k = 0; k < 3; k++) { Q.setFromAxisAngle(YAX, k * Math.PI * 2 / 3); M4.compose(V3, Q, SC); bsAnt.setMatrixAt(na, wM(M4)); bsAnt.setColorAt(na++, off ? C_BAD : C_ANT); }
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
    W(p[0], p[1], p[2], VW); lp.setXYZ(nk * 2, VW.x, VW.y, VW.z); W(h[0], h[1], h[2], VW); lp.setXYZ(nk * 2 + 1, VW.x, VW.y, VW.z);
    const f = ((now / 900) + t.uid * 0.37) % 1;
    V3.set(p[0] + (h[0] - p[0]) * f, p[1] + (h[1] - p[1]) * f, p[2] + (h[2] - p[2]) * f); M4.compose(V3, Q, SC); linkDots.setMatrixAt(nk, wM(M4));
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
      W(g.k0 * KM, 0.15, z, VW); cp.setXYZ(nc * 2, VW.x, VW.y, VW.z); W(g.k1 * KM, 0.15, z, VW); cp.setXYZ(nc * 2 + 1, VW.x, VW.y, VW.z);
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
  W(x, y, z, s.position); s.visible = true; s.userData.seen = true;
}
function sweepTags() { for (const [k, s] of TAGS) { if (!s.userData.seen) s.visible = false; s.userData.seen = false; } }

/* ---------- stage 3: level crossings, road traffic, CCTV ----------
   Each crossing is built as a guarded crossing with automatic crossing signalling (the Instruction on signalling;
   Uzbek crossing rules, MinTrans order No. 4 of 10.03.2022): asphalt road with a rubber deck over the tracks, crossing
   lights (two red flashing, white flashing while open) facing the road on both sides, automatic barriers, barrier
   plates (УЗП) that rise from the road, the attendant's booth, barrier signals for the trains 50 m before the crossing
   on each track, and the "С" whistle sign 1 km before. Barriers, lights, plates and cars follow the 2D model. */
const XB = [];                // per crossing: { x, root, arms[], red[], white[], uzp[], bsig[] }
let carBody, carGlass, carWheel, camPole, camHead, xgPick = [], camPick = [];
function roadTex(lanes, edges, worn) {
  return canvasTex((c, W, H) => {
    const base = worn ? [112, 108, 100] : [74, 75, 76];
    c.fillStyle = `rgb(${base})`; c.fillRect(0, 0, W, H);
    for (let i = 0; i < 7000; i++) { const v = (worn ? 80 : 45) + Math.random() * 60; c.fillStyle = `rgba(${v},${v},${v - 4},0.45)`; c.fillRect(Math.random() * W, Math.random() * H, 1 + Math.random() * 2, 1 + Math.random() * 2); }
    const wheel = lanes ? lanes : 2;         // darker, smoother wheel tracks in each lane
    for (let l = 0; l < wheel; l++) for (const o of [0.28, 0.72]) { const x = (l + o) / wheel * W; c.fillStyle = "rgba(25,25,25,0.16)"; c.fillRect(x - W * 0.035 / wheel * 2, 0, W * 0.07 / wheel * 2, H); }
    if (worn) for (let i = 0; i < 14; i++) { c.fillStyle = `rgba(${60 + Math.random() * 30},${55 + Math.random() * 25},45,0.35)`; c.beginPath(); c.ellipse(Math.random() * W, Math.random() * H, 6 + Math.random() * 20, 4 + Math.random() * 12, Math.random() * 3, 0, 6.3); c.fill(); }
    c.fillStyle = "#e6e4dc"; const lw = Math.max(2, W * 0.016);
    const solid = x => c.fillRect(x - lw / 2, 0, lw, H), dash = x => c.fillRect(x - lw / 2, 0, lw, H / 4);
    if (edges) { solid(W * 0.035); solid(W * 0.965); }
    if (lanes === 2) dash(W / 2);
    if (lanes === 4) { solid(W / 2 - lw); solid(W / 2 + lw); dash(W / 4); dash(W * 3 / 4); }
  }, 256, 256);
}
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
    const X0 = x.km * KM, root = new THREE.Group(); scene.add(root);
    const zo = Math.max(outerZ(x.km, -1), outerZ(x.km, 1));
    const RL = 2 * (zo + 48), road = new THREE.Mesh(new THREE.PlaneGeometry(7, RL), roadM); road.material.map.repeat.set(1, RL / 14); road.material.map.wrapT = THREE.RepeatWrapping;
    road.rotation.x = -Math.PI / 2; road.position.y = 0.03; road.receiveShadow = true; root.add(road);
    for (const z of [TRZ[1], TRZ[2]]) { const d = box(7, 0.09, 3.0, deckM, 0, RAIL_TOP - 0.05, z, false); root.add(d); }
    const B = { x: X0, root, arms: [], red: [], white: [], uzp: [], bsig: [], id: x.id, far: [] };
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
      const gs = new THREE.Group(); scene.add(gs); B.far.push([gs, X0 + bx, z]);        // barrier signal, 50 m before the crossing
      gs.add(box(0.12, 4.6, 0.12, postM, 0, 2.3, 0)); gs.add(box(0.36, 0.7, 0.5, blk, -d * 0.05, 4.4, 0));
      const l = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), new THREE.MeshBasicMaterial({ color: "#1a2333" })); l.position.set(-d * 0.3, 4.4, 0); gs.add(l); B.bsig.push(l);
      const sx = -d * 1000, zs = z + (tr === 1 ? -1 : 1) * 1.2, gw = new THREE.Group(); scene.add(gw); B.far.push([gw, X0 + sx, zs]);     // the whistle sign, 1 km before
      gw.add(box(0.08, 2.2, 0.08, postM, 0, 1.1, 0));
      const p = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.7), sM); p.position.set(-d * 0.05, 2.4, 0); p.rotation.y = d > 0 ? -Math.PI / 2 : Math.PI / 2; gw.add(p);
      for (const g of [gs, gw]) g.traverse(o => { if (o.isMesh) o.userData.xg = x.id; });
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
  /* the vehicles made in Blender (geo/cars.glb): a sedan, a microvan and a small truck; the paint takes each car's colour,
     the trim (glass, lamps, bumpers) keeps its own. Turned so that the front faces -z, as the road traffic expects. */
  if (VEHM && TRM) {
    const paint = mat("#ffffff", { roughness: 0.28, metalness: 0.5 });
    for (const v of VEHM) {
      for (const g of [v.body.geo, v.trim.geo]) if (!g.userData.turned) { g.rotateY(Math.PI / 2); g.userData.turned = true; }
      const mk = (g, m, n, col) => { const im = new THREE.InstancedMesh(g, m, n); if (col) im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3); im.castShadow = im.receiveShadow = true; im.frustumCulled = false; im.count = 0; scene.add(im); return im; };
      v.xb = mk(v.body.geo, paint, 80, true); v.xt = mk(v.trim.geo, v.trim.mats.map((nm, i) => trainMat(nm, v.trim.gm[i])), 80);
      v.rb = mk(v.body.geo, paint, RC_N, true); v.rt = mk(v.trim.geo, v.trim.mats.map((nm, i) => trainMat(nm, v.trim.gm[i])), RC_N);
    }
    carWheel.count = 0;
  }
  /* traffic on the main roads near the focus: the same car, its own instances */
  rcBody = new THREE.InstancedMesh(cg, carBody.material, RC_N); rcBody.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(RC_N * 3), 3);
  rcGlass = new THREE.InstancedMesh(gg, carGlass.material, RC_N); rcWheel = new THREE.InstancedMesh(wg, carWheel.material, RC_N * 4);
  for (const m of [rcBody, rcGlass, rcWheel]) { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; m.count = 0; scene.add(m); }
}
const RC_N = 260; let rcBody, rcGlass, rcWheel;
const RCM = new THREE.Matrix4(), RCW = new THREE.Matrix4(), RCQ = new THREE.Quaternion(), RCV = new THREE.Vector3(), RCS = new THREE.Vector3(1, 1, 1), RCE = new THREE.Euler();
function placeRoadCars(fw, now) {
  if (!rcBody) return;
  const veh = VEHM && VEHM[0].rb; if (veh) for (const v of VEHM) v.rb.count = v.rt.count = 0;
  const ts = now / 1000, RR = [700, 1100, 1500][QL]; let n = 0, nw = 0;
  for (const [, t] of TILES) {
    if (!t.grp || !t.lanes) continue;
    for (const L of t.lanes) {
      const [x0, x1, z0, z1] = L.bb; if (fw.x < x0 - RR || fw.x > x1 + RR || fw.z < z0 - RR || fw.z > z1 + RR) continue;
      const C = L.C, np = C.length / 4, len = C[C.length - 1], four = L.cls === "m" || L.cls === "t", spacing = four ? 110 : L.cls === "p" ? 180 : 280;
      for (const dir of [1, -1]) for (let ln = 0; ln < (four ? 2 : 1); ln++) {
        const v = (four ? (ln ? 27 : 21) : 17) * (0.9 + 0.2 * rnd(L.id * 7 + ln * 3 + dir)), off = L.w * (four ? (ln ? 0.125 : 0.375) : 0.25);
        const cnt = Math.floor(len / spacing);
        for (let k = 0; k < cnt && n < RC_N; k++) {
          const h = rnd(L.id * 13.1 + k * 3.7 + ln * 1.9 + dir * 5.3);
          let sp = ((k + h * 0.7) * spacing + v * ts) % len; if (dir < 0) sp = len - sp;
          let a = 0, b = np - 1; while (b - a > 1) { const m = (a + b) >> 1; if (C[m * 4 + 3] <= sp) a = m; else b = m; }
          if (L.bad[a] || L.bad[b]) continue;
          const sl = C[b * 4 + 3] - C[a * 4 + 3] || 1, q = (sp - C[a * 4 + 3]) / sl;
          let dx = (C[b * 4] - C[a * 4]) / sl * dir, dz = (C[b * 4 + 2] - C[a * 4 + 2]) / sl * dir;
          const x = C[a * 4] + (C[b * 4] - C[a * 4]) * q - dz * off, z = C[a * 4 + 2] + (C[b * 4 + 2] - C[a * 4 + 2]) * q + dx * off;
          if (Math.abs(x - fw.x) > RR || Math.abs(z - fw.z) > RR) continue;
          const y = C[a * 4 + 1] + (C[b * 4 + 1] - C[a * 4 + 1]) * q - 0.02;
          RCQ.setFromEuler(RCE.set(0, Math.atan2(-dx, -dz), 0)); RCV.set(x - ORG.x, y, z - ORG.z); RCM.compose(RCV, RCQ, RCS);
          if (veh) {
            const kk = Math.floor(h * 1000) % 20, v = VEHM[kk < 14 ? 0 : kk < 17 ? 1 : 2] || VEHM[0], j = v.rb.count, m = v.meta, ws = m.r / 0.32;
            v.rb.setMatrixAt(j, RCM); v.rt.setMatrixAt(j, RCM); v.rb.setColorAt(j, CARC[Math.floor(h * 97) % CARC.length]); v.rb.count++; v.rt.count++;
            for (const wx of [-m.track / 2, m.track / 2]) for (const wz of [-m.wb / 2, m.wb / 2]) { RCW.compose(RCV.set(wx, m.r, wz), RCQ.identity(), RCS.set(ws, ws, ws)); rcWheel.setMatrixAt(nw++, RCW.premultiply(RCM)); }
            RCS.set(1, 1, 1); RCQ.setFromEuler(RCE.set(0, Math.atan2(-dx, -dz), 0)); n++; continue;
          }
          rcBody.setMatrixAt(n, RCM); rcGlass.setMatrixAt(n, RCM); rcBody.setColorAt(n, CARC[Math.floor(h * 97) % CARC.length]);
          for (const [wx, wz] of [[-0.8, 1.45], [0.8, 1.45], [-0.8, -1.4], [0.8, -1.4]]) { RCW.makeTranslation(wx, 0.32, wz); rcWheel.setMatrixAt(nw++, RCW.premultiply(RCM)); }
          n++;
        }
      }
    }
  }
  rcBody.count = rcGlass.count = veh ? 0 : n; rcWheel.count = nw;
  if (veh) for (const v of VEHM) for (const im of [v.rb, v.rt]) { im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; }
  for (const m of [rcBody, rcGlass, rcWheel]) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
}
const CARC = ["#f2f2ef", "#f2f2ef", "#c9ccd0", "#8e949a", "#1c1f24", "#2d3f5c", "#7a1f22", "#f2f2ef"].map(c => new THREE.Color(c));
function placeCrossings(fk, now) {
  const S = SIM.S, blink = Math.floor(now / 500) % 2;
  let nc = 0, nw = 0;
  if (VEHM && VEHM[0].xb) for (const v of VEHM) v.xb.count = v.xt.count = 0;
  const car = (x, z, dirZ, col, kind) => {
    if (VEHM && VEHM[0].xb) {          // a Blender vehicle: a sedan mostly, now and then a microvan or a small truck
      const v = VEHM[kind % 10 < 7 ? 0 : kind % 10 < 9 ? 1 : 2] || VEHM[0], n = v.xb.count; if (n >= 80 || nw >= 630) return;
      Q.setFromAxisAngle(YAX, dirZ > 0 ? Math.PI : 0); V3.set(x, 0, z); M4.compose(V3, Q, SC); const CM = wM(M4).clone();
      v.xb.setMatrixAt(n, CM); v.xt.setMatrixAt(n, CM); v.xb.setColorAt(n, col); v.xb.count++; v.xt.count++;
      const m = v.meta, ws = m.r / 0.32;
      for (const wx of [-m.track / 2, m.track / 2]) for (const wz of [-m.wb / 2, m.wb / 2]) { RCW.compose(RCV.set(wx, m.r, wz), RCQ.identity(), RCS.set(ws, ws, ws)); carWheel.setMatrixAt(nw++, RCW.premultiply(CM)); }
      RCS.set(1, 1, 1); return;
    }
    if (nc >= 160) return;
    Q.setFromAxisAngle(YAX, dirZ > 0 ? 0 : Math.PI); V3.set(x, 0, z); M4.compose(V3, Q, SC);
    carBody.setMatrixAt(nc, wM(M4)); carGlass.setMatrixAt(nc, wM(M4)); carBody.setColorAt(nc, col);
    for (const [wx, wz] of [[-0.8, 1.45], [0.8, 1.45], [-0.8, -1.4], [0.8, -1.4]]) { V3.set(x + wx * (dirZ > 0 ? 1 : -1), 0.32, z + wz * dirZ); M4.compose(V3, Q, SC); carWheel.setMatrixAt(nw++, wM(M4)); }
    nc++;
  };
  for (const B of XB) {
    const x = SIM.XG[B.id], vis = Math.abs(x.km - fk) < 4;
    B.root.visible = vis; for (const [g] of B.far) g.visible = vis; if (!vis) continue;
    { const F = frameA(B.x); W(B.x, 0, 0, B.root.position); B.root.rotation.y = -Math.atan2(F.s, F.c); }
    for (const [g, gx, gz] of B.far) { const F = frameA(gx); W(gx, 0, gz, g.position); g.rotation.y = -Math.atan2(F.s, F.c); }
    const st = SIM.xState(x), dt = x.t0 == null ? 0 : S.clock - x.t0, on = st !== "open";
    const down = st === "closed" ? 1 : st === "lower" ? Math.min(1, (dt - SIM.XWARN_S) / (SIM.XLOWER_S - SIM.XWARN_S)) : 0;
    for (const a of B.arms) a.rotation.z = (1 - down) * Math.PI / 2 * (a.rotation.y ? -1 : 1);
    B.red.forEach((l, i) => l.material.color.set(on && (i % 2 ? !blink : blink) ? "#ff3b30" : "#331513"));
    B.white.forEach(l => l.material.color.set(!on && blink ? "#f4f4ff" : "#2a2f3a"));
    const up = st === "closed" && dt > SIM.XLOWER_S + 2; B.uzp.forEach(u => { u.position.y = up ? 0.28 : 0.03; u.rotation.x = up ? (u.position.z < 0 ? 0.6 : -0.6) : 0; });
    B.bsig.forEach(l => l.material.color.set(S.xObst.has(x.id) ? "#ff3b30" : "#1a2333"));
    /* cars: the queue at each stop line, the ones crossing, and a car stalled on a track */
    const zo = Math.max(outerZ(x.km, -1), outerZ(x.km, 1)), stop = zo + 10;
    for (let n = 0; n < Math.min(6, x.q[0]); n++) car(B.x - 1.75, -(stop + 3 + n * 6.5), 1, CARC[(n + x.id) % 8], n * 7 + x.id * 3);
    for (let n = 0; n < Math.min(6, x.q[1]); n++) car(B.x + 1.75, stop + 3 + n * 6.5, -1, CARC[(n + x.id + 3) % 8], n * 5 + x.id * 7 + 1);
    for (const c of x.cars) {
      const p = Math.min(1, (S.rt - c.t0) / SIM.CAR_T), d = c.side === 0 ? 1 : -1;
      const z = c.stuck ? TRZ[c.side === 0 ? 1 : 2] : d * (-stop + p * (2 * stop + 6));
      car(B.x + (c.side === 0 ? -1.75 : 1.75), z, d, c.stuck ? CARC[6] : CARC[(Math.round(c.t0) + x.id) % 8], c.stuck ? 0 : Math.round(c.t0) * 3 + x.id);
    }
  }
  carBody.count = carGlass.count = nc; carWheel.count = nw;
  if (VEHM && VEHM[0].xb) for (const v of VEHM) for (const im of [v.xb, v.xt]) { im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; }
  /* CCTV cameras on poles, near the focus */
  let np = 0; const T = SIM.T;
  for (const c of T.cam) {
    if (Math.abs(c.km - fk) > 3 || np >= 60) continue;
    const z = c.top ? -(outerZ(c.km, -1) + 6) : outerZ(c.km, 1) + 6, aim = c.aim >= c.km ? 1 : -1;
    Q.setFromAxisAngle(YAX, aim > 0 ? Math.PI / 2 : -Math.PI / 2); V3.set(c.km * KM, 0, z); M4.compose(V3, Q, SC); camPole.setMatrixAt(np, wM(M4)); camHead.setMatrixAt(np, wM(M4)); camPick[np] = c.n; np++;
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
  const day = Math.min(1, Math.max(0, el * 3 + 0.25)), ov = { clear: 0, fog: 0.7, snow: 0.8, rain: 0.85 }[WEA.kind];
  TOP.copy(SKY.nightTop).lerp(SKY.dayTop, day).lerp(SKY.duskTop, dusk * 0.5); HOR.copy(SKY.nightHor).lerp(SKY.dayHor, day).lerp(SKY.duskHor, dusk * 0.7);
  { const grey = C("#9aa3ad").multiplyScalar(0.15 + 0.85 * day); TOP.lerp(grey, ov); HOR.lerp(grey.clone().multiplyScalar(1.08), ov); }
  SUNC.set("#ffe7c0").lerp(C("#ff8a3d"), dusk).multiplyScalar(day * (1 - ov));
  skyUni.top.value.copy(TOP); skyUni.hor.value.copy(HOR); skyUni.sunC.value.copy(SUNC);
  const az = Math.PI * Math.max(0, Math.min(1, (hr - 7.8) / 9.2)), dir = new THREE.Vector3(-Math.cos(az), Math.max(0.04, Math.sin(az) * 0.55), 0.55).normalize();
  skyUni.sunDir.value.copy(dir);
  scene.fog.color.copy(HOR); scene.fog.density = WEA.kind === "clear" ? 0.00011 + 0.00006 * (1 - day) : { fog: 0.0045, snow: 0.0014, rain: 0.001 }[WEA.kind];
  sun.color.set("#fff1dc").lerp(C("#ffb070"), dusk); sun.intensity = 3.0 * day * (0.35 + 0.65 * up) * (1 - 0.8 * ov);
  W(fx, 0, 0, sun.target.position); sun.position.copy(dir).multiplyScalar(400).add(sun.target.position); sun.target.updateMatrixWorld(); farHaze.value.copy(HOR);
  hemi.color.copy(TOP).lerp(C("#ffffff"), 0.4); hemi.groundColor.set("#6e5f45"); hemi.intensity = 0.25 + 0.9 * day;
  renderer.toneMappingExposure = 0.85 + 0.5 * (1 - day);
  const night = 1 - day; NIGHT = night;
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
/* ---------- camera shots: free orbit, or a shot that follows a train (cab, chase, trackside, aerial, wheel level), or "auto",
   which cuts from shot to shot every 9 s like a film crew would ---------- */
const SHOTS = ["free", "auto", "cab", "walk", "chase", "side", "air", "low"], AUTO = ["chase", "side", "cab", "air", "low", "side"];
const SHOTK = { free: "v3.cFree", auto: "v3.cAuto", cab: "v3.cCab", walk: "v3.cWalk", chase: "v3.cChase", side: "v3.cSide", air: "v3.cAir", low: "v3.cLow" };
let shot = "free", autoI = 0, autoT = 0, sidePt = null, camBar = null, lastShot = null;
const CP = new THREE.Vector3(), CL = new THREE.Vector3(), CLs = new THREE.Vector3();
function buildCamBar() {
  camBar = document.createElement("div"); camBar.className = "cam3d"; camBar.setAttribute("role", "group");
  for (const d of [-1, 1]) { const b = document.createElement("button"); b.type = "button"; b.dataset.step = d; b.textContent = d < 0 ? "◀" : "▶"; camBar.appendChild(b); }
  for (const k of SHOTS) { const b = document.createElement("button"); b.type = "button"; b.dataset.shot = k; camBar.appendChild(b); }
  { const b = document.createElement("button"); b.type = "button"; b.dataset.fs = "1"; b.textContent = "⛶"; camBar.appendChild(b); }
  camBar.addEventListener("click", e => { const b = e.target.closest("[data-shot],[data-step],[data-fs]"); if (!b) return; if (b.dataset.fs) toggleFull(); else if (b.dataset.step) stepTrain(+b.dataset.step); else setShot(b.dataset.shot); });
  host.appendChild(camBar); labelCamBar();
}
/* full screen: the 3D view (with its buttons and panels) fills the screen; F toggles it, Esc leaves */
function toggleFull() {
  const d = document, on = d.fullscreenElement || d.webkitFullscreenElement;
  if (on) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
  else { const r = host.requestFullscreen || host.webkitRequestFullscreen; if (r) r.call(host).catch?.(() => {}); }
}
function labelCamBar() {
  camBar.setAttribute("aria-label", t_("v3.cam"));
  for (const b of camBar.children) {
    if (b.dataset.fs) { const full = !!(document.fullscreenElement || document.webkitFullscreenElement), t = t_(full ? "v3.fsOff" : "v3.fsOn"); b.title = t; b.setAttribute("aria-label", t); b.setAttribute("aria-pressed", String(full)); continue; }
    if (b.dataset.step) { const t = t_(+b.dataset.step < 0 ? "v3.prevT" : "v3.nextT"); b.title = t; b.setAttribute("aria-label", t); continue; }
    b.textContent = t_(SHOTK[b.dataset.shot]); b.setAttribute("aria-pressed", String(b.dataset.shot === shot));
  }
}
function setShot(k) {
  if (shot === "cctv" && k !== "cctv") { camera.fov = 38; camera.updateProjectionMatrix(); if (cctvBox) cctvBox.hidden = true; }
  if (shot === "walk" && k !== "walk") walkEnd();
  if (k === "walk" && !walkStart()) k = "cab";
  shot = k; autoI = 0; autoT = performance.now(); sidePt = null; lastShot = null; controls.enabled = k === "free";
  if (k === "free") { const fk = focusKm(); W(fk * KM, 2, 0, controls.target); }
  labelCamBar();
}
/* the previous or next train along the line from the one followed (or from the focus); the camera moves to it */
function stepTrain(d) {
  const L = SIM.S.trains.slice().sort((a, b) => a.s - b.s); if (!L.length) return;
  const cur = SIM.follow != null ? L.find(t => t.uid === SIM.follow) : null, ref = cur ? cur.s : focusKm();
  let t = d > 0 ? L.find(x => x.s > ref + 1e-6 && x !== cur) : [...L].reverse().find(x => x.s < ref - 1e-6 && x !== cur);
  if (!t) t = d > 0 ? L[0] : L[L.length - 1];
  SIM.select("tr:" + t.uid); SIM.setFollow(t.uid); sidePt = null; lastShot = null;
  if (shot === "free") { const fa = W(t.s * KM, 2, 0); camera.position.add(fa.clone().sub(controls.target)); controls.target.copy(fa); }
}
function shotTrain() {        // the followed train, else the selected one, else the nearest to the focus (then followed)
  const S = SIM.S; let t = SIM.follow != null ? S.trains.find(x => x.uid === SIM.follow) : null;
  if (!t && SIM.SEL && SIM.SEL.startsWith("tr:")) t = S.trains.find(x => "tr:" + x.uid === SIM.SEL);
  if (!t) { const fk = focusKm(); t = S.trains.slice().sort((a, b) => Math.abs(a.s - fk) - Math.abs(b.s - fk))[0]; }
  if (t && SIM.follow !== t.uid) { SIM.select("tr:" + t.uid); SIM.setFollow(t.uid); }
  return t;
}
function placeShot(now) {
  if (shot === "cctv") { placeCctv(now); return; }
  if (shot === "walk") { placeWalk(now); return; }
  const t = shotTrain(); if (!t) return;
  let k = shot;
  if (shot === "auto") { if (now - autoT > 9000) { autoT = now; autoI = (autoI + 1) % AUTO.length; sidePt = null; } k = AUTO[autoI]; }
  const xf = t.s * KM, d = t.dir, [z] = zAt(t, t.s), cut = k !== lastShot; lastShot = k;
  const gy = (x, zz) => { const P = W(x, 0, zz); return groundA(P.x + ORG.x, P.z + ORG.z) - frameA(x).y; };     // ground below a point, relative to the formation
  if (k === "cab") {         // the driver's seat: right-hand side of the leading cab, at eye height
    const [bx, by] = t.type === "hsr" ? [6.3, 1.9] : t.type === "speed" ? [6.2, 1.75] : t.type === "sub" ? [1.7, 2.1] : [1.8, 2.3];
    W(xf - d * bx, BASE + by, z + d * 0.55, CP); W(xf + d * 200, BASE + by - 1.2, z + d * 0.55, CL);
  }
  else if (k === "chase") { W(xf - d * 70, Math.max(BASE + 13, gy(xf - d * 70, z + 16) + 8), z + 16, CP); W(xf + d * 25, BASE + 1.5, z, CL); }      // kept above the ground in the mountains
  else if (k === "air") { W(xf - d * 260, Math.max(BASE + 140, gy(xf - d * 260, z + 190) + 60), z + 190, CP); W(xf + d * 60, 0, z, CL); }
  else if (k === "low") { W(xf + d * 36, 0.55, z + d * 3.6, CP); W(xf, BASE + 1.4, z, CL); }
  else if (k === "side") {
    if (!sidePt || (sidePt.x - xf) * d < -140) { const x = xf + d * (220 + rnd(xf) * 120), zz = (rnd(xf * 3) < 0.5 ? -1 : 1) * (22 + rnd(xf * 7) * 14); sidePt = { x, z: zz, y: Math.max(gy(x, zz), -6) + 1.7 }; }
    W(sidePt.x, sidePt.y, sidePt.z, CP); W(xf - d * 10, BASE + 1.2, z, CL);
  }
  if (cut || k === "cab" || k === "low" || k === "side") { camera.position.copy(CP); CLs.copy(CL); }
  else { camera.position.lerp(CP, 0.12); CLs.lerp(CL, 0.2); }
  camera.lookAt(CLs); controls.target.copy(CLs);
}

/* the ALSN code in the rails: on each block section of the two main tracks the code runs along both rails as pulses,
   from the feed end of the section (its far end for the direction of traffic) towards the train, in the colour of the
   code the 2D model feeds: З green, three pulses in a cycle; Ж yellow, two; КЖ red-yellow, one long (the numeric code's
   pulse pattern; the cycle is the KPTSh-5 1.6 s, slowed here so the eye can follow it). A dim line marks the section. */
const CODE_N = 9000, PULSE = { "З": 3, "Ж": 2, "КЖ": 1 }, CYC = 1.6, VIS = 45;
let codeStrip;
function buildCodes() {
  const g = new THREE.BoxGeometry(1, 0.03, 0.09); g.translate(0.5, 0, 0);
  codeStrip = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.9, depthWrite: false }), CODE_N);
  codeStrip.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CODE_N * 3), 3); codeStrip.frustumCulled = false; codeStrip.count = 0; codeStrip.renderOrder = 2; scene.add(codeStrip);
}
function placeCodes(fk, now) {
  let n = 0; const C = CODEC, BJ = SIM.BJ, t = now / 1000, slow = 2.5, STEP = 3;
  if (!WEA.codes) { codeStrip.count = 0; return; }
  const seg = (x0, x1, tr, col) => {        // one dash on both rail heads, cut into short pieces so that it follows curves and grades
    C.set(col);
    for (let a = x0; a < x1 - 0.05; a += STEP) { const b = Math.min(x1, a + STEP);
      for (const g of [-G2, G2]) { if (n >= CODE_N) return; V3.set(a, RAIL_TOP + 0.012, trz(tr, a / KM) + g); SC.set(b - a + 0.02, 1, 1); M4.compose(V3, Q.identity(), SC); codeStrip.setMatrixAt(n, wM(M4)); codeStrip.setColorAt(n++, C); } }
  };
  for (const tr of [1, 2]) {
    const d = tr === 2 ? 1 : -1, on = SIM.S.trains.filter(q => q.tr === tr), all = SIM.S.trains;
    for (let b = 0; b < SIM.NB; b++) {
      const a0 = BJ[b] * KM, e0 = BJ[b + 1] * KM; if (e0 < (fk - 3) * KM || a0 > (fk + 3) * KM) continue;
      const one = SIM.sglBlock && SIM.sglBlock(b); if (one && SIM.blockDir(b) !== d) continue;     // single track: the code of the direction set
      const code = SIM.railCode(tr, b), c = SIM.CODES[code], np = PULSE[code] || 0, lo = Math.max(a0, (fk - 3) * KM), hi = Math.min(e0, (fk + 3) * KM);
      if (!c || !np) continue;
      const feed = d > 0 ? e0 : a0, blen = e0 - a0;
      /* the code current runs from the feed end only as far as the first wheelset of a train in the block: the wheels shunt it, so there is none under or behind the train */
      let uMax = blen;
      for (const q of one ? all : on) { const h = q.s * KM, tl = SIM.tailOf(q) * KM, uh = d * (feed - h), ut = d * (feed - tl), u0 = Math.min(uh, ut), u1 = Math.max(uh, ut);
        if (u1 < 0 || u0 > blen) continue; uMax = Math.min(uMax, Math.max(0, u0)); }
      if (uMax < 0.5) continue;
      const span = VIS * CYC * slow, pl = code === "КЖ" ? 0.55 * span : 0.16 * span, gap = 0.08 * span;
      const off = (t * VIS) % span;       // the pattern moves away from the feed end, towards the train
      const col = code === "КЖ" ? (Math.floor(t / 0.4) % 2 ? c[1] : c[0]) : c[0];
      for (let k = -1; k * span < blen + span; k++) for (let p = 0; p < np; p++) {
        const u0 = Math.max(0, k * span + off + p * (pl + gap)), u1 = Math.min(uMax, k * span + off + p * (pl + gap) + pl);          // distance from the feed end
        if (u1 - u0 < 0.3) continue;
        let x0 = feed - d * u1, x1 = feed - d * u0; if (x0 > x1) [x0, x1] = [x1, x0];
        x0 = Math.max(x0, lo); x1 = Math.min(x1, hi); if (x1 - x0 < 0.3) continue;
        seg(x0, x1, tr, col);
      }
    }
  }
  SC.set(1, 1, 1); codeStrip.count = n; codeStrip.instanceMatrix.needsUpdate = true; codeStrip.instanceColor.needsUpdate = true;
}

/* ---------- passengers: people waiting on the platforms, and getting off and on a stopped train through its doors ----------
   Everyone moves in simulation time, so at ×1 they walk at a normal pace (1.2–1.5 m/s) and the boarding fits in the stop. */
const PPL_N = 700, COAT = ["#1d2430", "#2c2f36", "#3b3f47", "#4a3a2e", "#5b2a2f", "#2f3d2c", "#6b6255", "#24344f", "#7a6a52", "#3a2f45", "#8a8d92", "#5a4636"],
  TROU = ["#1b1e24", "#2a2d33", "#23283a", "#3a3430", "#2e3138"], HAIR = ["#15110e", "#1f1812", "#2b2118", "#3b2d22", "#6e6a66", "#1a1a1a", "#4a3a2c"], SKIN = ["#c99a76", "#b5835f", "#d8ab86", "#a8754f", "#e0b896"];
let ppl = null;
/* the seats of each saloon as the Blender script lays them out: length, floor, vestibule, seat pitch, seat rows across; hsrEnd's saloon sits 4.9 m back */
const SEAT_N = 420, SEATS = { int_pcoach: [24.3, 1.3, 1.6, 1.05, [-1.08, -0.6, 0.6, 1.08]], int_talgo: [13.14, 0.8, 1.2, 1.0, [-0.98, -0.5, 0.5, 0.98]],
  int_emu: [25.6, 1.35, 2.0, 1.9, [-1.2, -0.75, 0.6, 1.1]], int_hsr_car: [23.9, 1.25, 1.5, 1.0, [-1.05, -0.58, 0.58, 1.05]], int_hsr_head: [16.0, 1.25, 1.3, 1.0, [-1.05, -0.58, 0.58, 1.05], -4.9] };
const SEATXY = {};
function seatsOf(nm) {
  if (SEATXY[nm]) return SEATXY[nm]; const S = SEATS[nm]; if (!S) return (SEATXY[nm] = []);
  const [L, zf, vest, pitch, cols, off = 0] = S, a = L / 2, n = Math.floor((L - 2 * vest - 0.6) / pitch), out = [];
  let x = -a + vest + 0.55;
  for (let r = 0; r < n; r++) { const f = x < 0 ? 1 : -1; for (const y of cols) out.push([x + 0.3 + off, y, f, zf]); x += pitch; }
  return (SEATXY[nm] = out);
}
function buildPeople() {
  const mk = (g, n) => { const m = new THREE.InstancedMesh(g, mat("#ffffff", { roughness: 0.85 }), n); m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3); m.castShadow = true; m.frustumCulled = false; m.count = 0; scene.add(m); return m; };
  const torso = new THREE.CylinderGeometry(0.17, 0.2, 0.68, 10); torso.translate(0, 1.2, 0); torso.scale(1, 1, 0.72);
  const head = new THREE.SphereGeometry(0.105, 12, 10); head.translate(0, 1.66, 0);
  const leg = new THREE.CylinderGeometry(0.075, 0.058, 0.88, 8); leg.translate(0, -0.44, 0);
  const arm = new THREE.CylinderGeometry(0.048, 0.04, 0.6, 6); arm.translate(0, -0.3, 0);
  const hair = new THREE.SphereGeometry(0.113, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55); hair.translate(0, 1.672, -0.004);
  ppl = { torso: mk(torso, PPL_N), head: mk(head, PPL_N), leg: mk(leg, PPL_N * 2), arm: mk(arm, PPL_N * 2), crowds: new Map(),
    sT: mk(torso, SEAT_N), sH: mk(head, SEAT_N), sL: mk(leg, SEAT_N * 4), sA: mk(arm, SEAT_N * 2), hair: mk(hair, PPL_N), sHr: mk(hair, SEAT_N) };
}
const PM = new THREE.Matrix4(), PM2 = new THREE.Matrix4(), PQ = new THREE.Quaternion(), PV = new THREE.Vector3(), PS = new THREE.Vector3(1, 1, 1), PAX = new THREE.Vector3(0, 0, 1), PYX = new THREE.Vector3(0, 1, 0);
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const hashS = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
/* the platform beside a track at a station: side, the z of its edge by the track, length; null where the track has no platform beside it */
function platformBy(L, z) {
  const s = Math.sign(z), zo = Math.max(...[2.05, ...L.sid.map(n => SIDZ[n] * s).filter(v => v > 0)]);
  if (Math.abs(Math.abs(z) - zo) > 0.3) return null;
  return { s, edge: s * (zo + 1.75), far: s * (zo + 1.75 + 4.6), pl: Math.min(2 * L.h, 400), k: L.k, big: L.st.big, op: L.st.op };
}
function doorsOf(t) {            // distance of each door from the head of the train (metres), on the passenger cars
  const out = []; if (!["pass", "sub", "speed", "hsr"].includes(t.type)) return out;
  const gap = t.type === "speed" ? 0.1 : t.type === "hsr" ? 0.5 : 1.0; let acc = 0;
  for (let i = 0; i < t.ty.cars; i++) { const k = kindOf(t, i), L = trainMesh[k].len, a = acc, b = acc + L; acc += L + gap;
    if (k === "locoP") continue;
    if (k === "sub") out.push(a + L * 0.27, a + L * 0.73);
    else if (k === "speed") out.push(a + 1.0);
    else if (k === "speedEnd" || k === "hsrEnd") out.push(i === 0 ? b - 2.2 : a + 2.2);
    else out.push(a + 1.3, b - 1.3);
  }
  return out;
}
function crowdFor(t, L, P, clock) {
  const key = t.uid + ":" + L.i; let c = ppl.crowds.get(key); if (c) return c;
  const R = rng(hashS(key)), dw = Math.max(t.dwell, 20), T0 = clock, list = [];
  for (const dd of doorsOf(t)) {
    const x = t.s * KM - t.dir * dd; if (Math.abs(x - P.k) > P.pl / 2 - 2) continue;        // this door is off the end of the platform
    const nOff = Math.floor(R() * (P.big ? 5 : P.op ? 2 : 3)), nOn = Math.floor(R() * (P.big ? 5 : P.op ? 2 : 3));
    for (let j = 0; j < nOff; j++) { const ex = x + (R() < 0.5 ? -1 : 1) * (10 + R() * 25), v = 1.2 + R() * 0.3;
      list.push({ off: true, x, ex, t0: T0 + 2 + R() * dw * 0.35 + j * 1.6, v, zw: P.edge + P.s * (1.2 + R() * 2.2), c: [R(), R(), R()] }); }
    for (let j = 0; j < nOn; j++) { const wx = x + (R() - 0.5) * 8, v = 1.2 + R() * 0.3;
      list.push({ off: false, x, wx, wz: P.edge + P.s * (0.9 + R() * 2.6), t0: T0 + dw * (0.3 + R() * 0.45) + j * 1.4, v, c: [R(), R(), R()] }); }
  }
  c = { list, P, dir: t.dir, zt: 0 }; ppl.crowds.set(key, c); return c;
}
/* walking through a train: people in a share of the seats of the cars round you; who sits where changes at every stop */
const SQ = new THREE.Quaternion(), SM = new THREE.Matrix4(), SL = new THREE.Matrix4(), SR = new THREE.Matrix4(), SV = new THREE.Vector3(), SS = new THREE.Vector3();
function placeSeated() {
  let n = 0;
  const t = walk && SIM.S.trains.find(x => x.uid === walk.uid);
  if (t) {
    const gap = t.type === "speed" ? 0.1 : t.type === "hsr" ? 0.5 : 1.0, share = t.type === "sub" ? 0.35 : t.type === "pass" ? 0.55 : 0.7; let acc = 0;
    for (let i = 0; i < t.ty.cars && n < SEAT_N; i++) {
      const k = kindOf(t, i), B = trainMesh[k], at = acc + B.len / 2; acc += B.len + gap;
      if (Math.abs(i - walk.ci) > 2) continue;
      const seats = seatsOf(INT_OF[k]); if (!seats.length) continue;
      const km = t.s - t.dir * at / KM, [z, yaw] = zAt(t, km);
      SQ.setFromAxisAngle(YAX, yaw + (t.dir < 0 ? Math.PI : 0) + ((k === "speedEnd" || k === "hsrEnd") && i > 0 ? Math.PI : 0));
      SV.set(km * KM, RAIL_TOP, z); SS.set(1, 1, 1); SM.compose(SV, SQ, SS);
      const R = rng(hashS(t.uid + ":" + i + ":" + t.lastStop));
      for (const [sx, sy, f, zf] of seats) {
        if (R() > share || n >= SEAT_N) continue;
        const col = [R(), R(), R()], lean = 0.06 + R() * 0.1, turn = (R() - 0.5) * 0.5, armF = 0.25 + R() * 0.2;
        /* the person in the car's frame: hips on the cushion, facing the way the seat faces */
        SQ.setFromAxisAngle(YAX, (f > 0 ? 0 : Math.PI)); SV.set(sx - f * 0.04, zf - 0.33, -sy); SL.compose(SV, SQ, SS);
        const P = SM.clone().multiply(SL);
        SR.makeRotationZ(-lean); const Pt = P.clone().multiply(SR);
        ppl.sT.setMatrixAt(n, wM(Pt)); CODEC.set(COAT[Math.floor(col[0] * COAT.length)]); ppl.sT.setColorAt(n, CODEC);
        SR.makeRotationY(turn); const Ph = Pt.clone().multiply(SR); ppl.sH.setMatrixAt(n, wM(Ph)); CODEC.set(SKIN[Math.floor(col[1] * SKIN.length)]); ppl.sH.setColorAt(n, CODEC);
        ppl.sHr.setMatrixAt(n, wM(Ph)); CODEC.set(HAIR[Math.floor(((col[1] * 7.31) % 1) * HAIR.length)]); ppl.sHr.setColorAt(n, CODEC);
        for (const [j, side] of [[0, -1], [1, 1]]) {
          SR.makeRotationZ(Math.PI / 2); SR.scale(SV.set(1, 0.52, 1)); SR.setPosition(0, 0.88, side * 0.1);          // thigh, forward along the cushion
          ppl.sL.setMatrixAt(4 * n + 2 * j, wM(P.clone().multiply(SR)));
          SR.makeScale(1, 0.56, 1); SR.setPosition(0.45, 0.88, side * 0.1);                                           // shin, down to the floor
          ppl.sL.setMatrixAt(4 * n + 2 * j + 1, wM(P.clone().multiply(SR)));
          CODEC.set(TROU[Math.floor(col[2] * TROU.length)]); ppl.sL.setColorAt(4 * n + 2 * j, CODEC); ppl.sL.setColorAt(4 * n + 2 * j + 1, CODEC);
          SR.makeRotationZ(armF); SR.setPosition(0.02, 1.48, side * 0.17); ppl.sA.setMatrixAt(2 * n + j, wM(Pt.clone().multiply(SR)));
          CODEC.set(COAT[Math.floor(col[0] * COAT.length)]); ppl.sA.setColorAt(2 * n + j, CODEC);
        }
        n++;
      }
    }
  }
  for (const [m, q] of [[ppl.sT, 1], [ppl.sH, 1], [ppl.sHr, 1], [ppl.sL, 4], [ppl.sA, 2]]) { m.count = n * q; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
}
function placePeople(fk, now) {
  if (!ppl) return;
  const S = SIM.S, clock = S.clock, near = [];
  let n = 0;
  const put = (x, y, z, fx, fz, walk, ph, col) => {       // one person at line coordinates, facing (fx, fz); walk 0..1 sets the stride
    if (n >= PPL_N) return;
    const yaw = Math.atan2(-fz, fx), sw = walk * 0.42 * Math.sin(ph), bob = walk * 0.025 * Math.abs(Math.cos(ph));
    PQ.setFromAxisAngle(PYX, yaw); PV.set(x, y + bob, z); PM.compose(PV, PQ, PS);
    ppl.torso.setMatrixAt(n, wM(PM)); ppl.head.setMatrixAt(n, wM(PM)); ppl.hair.setMatrixAt(n, wM(PM)); CODEC.set(HAIR[Math.floor(((col[1] * 7.31) % 1) * HAIR.length)]); ppl.hair.setColorAt(n, CODEC);
    CODEC.set(COAT[Math.floor(col[0] * COAT.length)]); ppl.torso.setColorAt(n, CODEC);
    CODEC.set(SKIN[Math.floor(col[1] * SKIN.length)]); ppl.head.setColorAt(n, CODEC);
    for (const [j, side] of [[0, -1], [1, 1]]) {
      PM2.makeRotationZ(side * sw); PM2.setPosition(0, 0.88, side * 0.095); const L = PM.clone().multiply(PM2);
      ppl.leg.setMatrixAt(2 * n + j, wM(L)); CODEC.set(TROU[Math.floor(col[2] * TROU.length)]); ppl.leg.setColorAt(2 * n + j, CODEC);
      PM2.makeRotationZ(-side * sw * 0.8); PM2.setPosition(0, 1.5, side * 0.2); const A = PM.clone().multiply(PM2);
      ppl.arm.setMatrixAt(2 * n + j, wM(A)); CODEC.set(COAT[Math.floor(col[0] * COAT.length)]); ppl.arm.setColorAt(2 * n + j, CODEC);
    }
    n++;
  };
  /* people waiting on the platforms of the stations near the view: a few stand about, some walk slowly up and down */
  for (const L of LAY.st) {
    if (Math.abs(L.k / KM - fk) > 1.6) continue;
    for (const s of [-1, 1]) {
      const P = platformBy(L, s * Math.max(...[2.05, ...L.sid.map(q => SIDZ[q] * s).filter(v => v > 0)])); if (!P) continue;
      const R = rng(hashS("amb" + L.i + ":" + s)), m = P.big ? 18 : P.op ? 4 : 7, span = Math.min(P.pl, P.big ? 160 : P.op ? 14 : 50);
      for (let j = 0; j < m; j++) {
        const x0 = P.k + (R() - 0.5) * span, z = P.edge + P.s * (1.0 + R() * 3.2), col = [R(), R(), R()], walker = R() < 0.3;
        if (walker) { const len = 6 + R() * 14, sp = 0.9 + R() * 0.4, u = (clock * sp / len + R()) % 2, f = u < 1 ? u : 2 - u, dirx = u < 1 ? 1 : -1;
          put(x0 + (f - 0.5) * len, 1.1, z, dirx, 0, 1, clock * sp * 2.6 + j, col); }
        else put(x0, 1.1, z, (R() - 0.5) * 0.6, -P.s, 0, 0, col);
      }
    }
  }
  /* trains standing at a platform: people get off through the doors, then the waiting ones get on */
  const live = new Set();
  for (const t of S.trains) {
    if (t.dwell <= 0 || Math.abs(t.s - fk) > 1.5 || !doorsOf(t).length) continue;
    const L = LAY.st.find(q => Math.abs(q.k - t.s * KM) < Math.min(2 * q.h, 400)); if (!L) continue;
    const [zt] = zAt(t, t.s - t.dir * 30 / KM), P = platformBy(L, zt); if (!P) continue;
    const c = crowdFor(t, L, P, clock); live.add(t.uid + ":" + L.i); c.zt = zt;
    const zd = zt + P.s * 1.45, yd = RAIL_TOP + 1.3;
    for (const q of c.list) {
      const e = clock - q.t0;
      if (q.off) {
        if (e < 0) continue;
        const d1 = Math.abs(P.edge + P.s * 0.6 - zd), d2 = Math.abs(q.zw - (P.edge + P.s * 0.6)), d3 = Math.abs(q.ex - q.x), dist = e * q.v;
        if (dist > d1 + d2 + d3) continue;                         // walked off along the platform
        if (dist < d1) { const f = dist / d1; put(q.x, yd + (1.1 - yd) * f, zd + (P.edge + P.s * 0.6 - zd) * f, 0, P.s, 1, dist * 2.6, q.c); }
        else if (dist < d1 + d2) { const f = (dist - d1) / d2; put(q.x, 1.1, P.edge + P.s * 0.6 + (q.zw - P.edge - P.s * 0.6) * f, 0, P.s, 1, dist * 2.6, q.c); }
        else { const f = (dist - d1 - d2) / d3; put(q.x + (q.ex - q.x) * f, 1.1, q.zw, Math.sign(q.ex - q.x), 0, 1, dist * 2.6, q.c); }
      } else {
        if (e < 0) { put(q.wx, 1.1, q.wz, q.x - q.wx, zd - q.wz, 0, 0, q.c); continue; }      // waiting near the door, facing it
        const d1 = Math.hypot(q.x - q.wx, (P.edge + P.s * 0.5) - q.wz), d2 = Math.abs(P.edge + P.s * 0.5 - zd), dist = e * q.v;
        if (dist > d1 + d2) continue;                             // inside
        if (dist < d1) { const f = dist / d1; put(q.wx + (q.x - q.wx) * f, 1.1, q.wz + (P.edge + P.s * 0.5 - q.wz) * f, q.x - q.wx, (P.edge + P.s * 0.5) - q.wz, 1, dist * 2.6, q.c); }
        else { const f = (dist - d1) / d2; put(q.x, 1.1 + (yd - 1.1) * f, P.edge + P.s * 0.5 + (zd - P.edge - P.s * 0.5) * f, 0, -P.s, 1, dist * 2.6, q.c); }
      }
    }
  }
  for (const k of ppl.crowds.keys()) if (!live.has(k)) ppl.crowds.delete(k);
  placeSeated();
  for (const m of [ppl.torso, ppl.head, ppl.hair]) { m.count = n; m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; }
  for (const m of [ppl.leg, ppl.arm]) { m.count = 2 * n; m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; }
}
/* ---------- extras: faults shown where they are, weather, night lighting, sound ---------- */
const WEA = { kind: "clear", snow: { value: 0 }, wet: 0, codes: true };
/* picture quality: low / medium / high, or auto (starts by the screen, steps down by itself when frames get slow) */
const QK = ["auto", "low", "mid", "high"]; let qSet = "auto", QL = 2, qSlow = 0, qLast = 0, qAt = 0, qFrame = 0, TREE_R = 1700, TREE_F = 1;
try { const s = localStorage.getItem("alsn3dQ"); if (QK.includes(s)) qSet = s; } catch (e) { }
function qAuto() { const d = window.devicePixelRatio || 1, sc = globalThis.screen, small = !!sc && Math.min(sc.width, sc.height) < 820 && (globalThis.navigator && navigator.maxTouchPoints) > 0; return small || d > 2.2 ? 1 : 2; }
function applyQ() {
  renderer.setPixelRatio(Math.min([1, 1.5, 2][QL], window.devicePixelRatio || 1));
  const n = [1024, 2048, 4096][QL];
  if (sun.shadow.mapSize.x !== n) { sun.shadow.mapSize.set(n, n); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } }
  renderer.shadowMap.autoUpdate = QL > 0; renderer.shadowMap.needsUpdate = true;
  TREE_R = [1000, 1400, 1700][QL]; TREE_F = [0.45, 0.75, 1][QL]; treesAt = null;
  qSlow = 0; qAt = performance.now(); resize();
}
function qTick(now) {          // called every frame: average frame time; in auto, one step down after 4 s of slow frames
  const dt = qLast ? now - qLast : 0; qLast = now;
  if (dt > 0 && dt < 400) qSlow = qSlow ? qSlow * 0.95 + dt * 0.05 : dt;
  if (QL === 0 && ++qFrame % 3 === 0) renderer.shadowMap.needsUpdate = true;
  if (qSet === "auto" && QL > 0 && qSlow > 40 && now - qAt > 4000) { QL--; console.warn("3D: slow frames, quality lowered to", QK[QL + 1]); applyQ(); labelEnvBar(); }
}
const ENV = ["clear", "fog", "snow", "rain"], ENVK = { clear: "v3.wClear", fog: "v3.wFog", snow: "v3.wSnow", rain: "v3.wRain" };
let envBar = null, NIGHT = 0, beacons, faultList = [], precip = null, halo = null, lampPoles, lampHeads, headSpot, pLights = [], snd = null;
function buildExtras() {
  /* the second bar: weather, sound, map */
  envBar = document.createElement("div"); envBar.className = "cam3d env3d";
  for (const k of ENV) { const b = document.createElement("button"); b.type = "button"; b.dataset.env = k; envBar.appendChild(b); }
  for (const k of ["codes", "snd", "q"]) { const b = document.createElement("button"); b.type = "button"; b.dataset.tog = k; envBar.appendChild(b); }
  envBar.addEventListener("click", e => {
    const b = e.target.closest("[data-env],[data-tog]"); if (!b) return;
    if (b.dataset.env) WEA.kind = b.dataset.env; else if (b.dataset.tog === "snd") toggleSound();
    else if (b.dataset.tog === "q") { qSet = QK[(QK.indexOf(qSet) + 1) % 4]; QL = qSet === "auto" ? qAuto() : QK.indexOf(qSet) - 1; try { localStorage.setItem("alsn3dQ", qSet); } catch (e) { } applyQ(); }
    else { WEA.codes = !WEA.codes; }
    labelEnvBar();
  });
  host.appendChild(envBar);
  /* fault beacons: a pulsing red column with a lamp on top */
  const bg = new THREE.CylinderGeometry(0.35, 0.35, 1, 10, 1, true); bg.translate(0, 0.5, 0);
  beacons = new THREE.InstancedMesh(bg, new THREE.MeshBasicMaterial({ color: "#ff3b30", transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide }), 80);
  beacons.frustumCulled = false; beacons.count = 0; scene.add(beacons);
  /* glows: one point cloud for signal lamps, head and tail lights, platform lamps, flashing crossing lights */
  const gt = canvasTex((c, W, H) => { const g = c.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, W / 2); g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.25, "rgba(255,255,255,0.55)"); g.addColorStop(1, "rgba(255,255,255,0)"); c.fillStyle = g; c.fillRect(0, 0, W, H); }, 64, 64);
  const hg = new THREE.BufferGeometry(); hg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(1500 * 3), 3)); hg.setAttribute("color", new THREE.BufferAttribute(new Float32Array(1500 * 3), 3));
  halo = new THREE.Points(hg, new THREE.PointsMaterial({ size: 3.2, map: gt, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true }));
  halo.frustumCulled = false; halo.renderOrder = 6; scene.add(halo);
  /* platform lamps */
  const pg = new THREE.CylinderGeometry(0.06, 0.09, 6, 6); pg.translate(0, 3, 0);
  lampPoles = new THREE.InstancedMesh(pg, M.steel, 300); lampHeads = new THREE.InstancedMesh(new THREE.BoxGeometry(0.7, 0.16, 0.3).translate(0.25, 6.05, 0), new THREE.MeshStandardMaterial({ color: "#d8d8d0", emissive: new THREE.Color("#ffd9a0"), emissiveIntensity: 0 }), 300);
  for (const m of [lampPoles, lampHeads]) { m.frustumCulled = false; m.count = 0; m.castShadow = true; scene.add(m); }
  /* a fixed number of lights, so the shaders never change: the followed train's headlight and four lamps near the focus */
  headSpot = new THREE.SpotLight("#fff2d6", 0, 420, 0.28, 0.5, 1.2); scene.add(headSpot, headSpot.target);
  for (let i = 0; i < 4; i++) { const l = new THREE.PointLight("#ffd9a0", 0, 45, 1.6); scene.add(l); pLights.push(l); }
  labelEnvBar();
}
function labelEnvBar() {
  envBar.setAttribute("aria-label", t_("v3.weather"));
  for (const b of envBar.children) {
    if (b.dataset.env) { b.textContent = t_(ENVK[b.dataset.env]); b.setAttribute("aria-pressed", String(WEA.kind === b.dataset.env)); }
    else if (b.dataset.tog === "snd") { b.textContent = t_("v3.snd"); b.setAttribute("aria-pressed", String(!!(snd && snd.on))); }
    else if (b.dataset.tog === "q") { b.textContent = t_("v3.q") + ": " + t_("v3.q_" + qSet) + (qSet === "auto" ? " (" + t_("v3.q_" + QK[QL + 1]).toLowerCase() + ")" : ""); b.title = t_("v3.qHint"); }
    else { b.textContent = t_("v3.codes"); b.setAttribute("aria-pressed", String(WEA.codes)); }
  }
}
/* faults: where the 2D model has them, near the focus as beacons and labels, all of them on the map */
function collectFaults() {
  const S = SIM.S, T = SIM.T, F = [];
  for (const b of T.bs) if (S.bsOff.has(b.i)) F.push({ x: b.km * KM, z: BSZ(b.top), h: 40, k: "v3.fBs", key: "bs" + b.i });
  for (const g of T.seg) for (const [cab, z] of [["A", -26], ["B", 26]]) if ((cab === "A" ? S.cutA : S.cutB).has(g.j)) F.push({ x: (g.k0 + g.k1) / 2 * KM, z, h: 8, k: "v3.fCut", key: "c" + cab + g.j });
  for (const s of T.sen) { const st = SIM.senState(s); if (st !== "ok") F.push({ x: s.km * KM + (s.tr === 1 ? -6 : 6), z: sideZ(s.tr, s.km, 4.4), h: 6, k: st === "false" ? "v3.fSenF" : "v3.fSen", key: "s" + s.key }); }
  for (const c of T.cam) if (S.camOff.has(c.n)) F.push({ x: c.km * KM, z: c.top ? -(outerZ(c.km, -1) + 6) : outerZ(c.km, 1) + 6, h: 9, k: "v3.fCam", key: "cam" + c.n });
  for (const x of SIM.XG) if (x.stuck || S.xObst.has(x.id)) F.push({ x: x.km * KM, z: 0, h: 8, k: "v3.fX", key: "x" + x.id });
  for (const t of S.trains) { const k = t.radioFail ? "v3.fRadio" : t.alsnFail ? "v3.fAlsn" : t.dmrFail ? "v3.fDmr" : null; if (k) F.push({ x: t.s * KM, z: zAt(t, t.s)[0], h: 12, k, key: "t" + t.uid, y0: BASE + 4.5 }); }
  return F;
}
function placeFaults(fk, now) {
  faultList = collectFaults(); let n = 0; const pulse = 0.75 + 0.25 * Math.sin(now / 180);
  for (const f of faultList) {
    if (Math.abs(f.x / KM - fk) > NEAR || n >= 80) continue;
    V3.set(f.x, f.y0 || 0, f.z); SC.set(pulse * 1.6, f.h, pulse * 1.6); M4.compose(V3, Q.identity(), SC); beacons.setMatrixAt(n++, wM(M4)); SC.set(1, 1, 1);
    tag("f:" + f.key, "✕ " + t_(f.k), f.x, (f.y0 || 0) + f.h + 2.5, f.z, Math.abs(f.x / KM - fk) < 3, 0.6);
  }
  beacons.count = n; beacons.instanceMatrix.needsUpdate = true;
}
/* weather: fog thickens the haze, snow whitens the ground and falls, rain darkens the sky and falls in streaks */
function buildPrecip(kind) {
  if (precip) { scene.remove(precip); precip.geometry.dispose(); precip.material.dispose(); precip = null; }
  if (kind !== "snow" && kind !== "rain") return;
  const N = kind === "snow" ? 7000 : 9000, P = new Float32Array(N * (kind === "rain" ? 6 : 3));
  for (let i = 0; i < N; i++) { const x = (Math.random() - 0.5) * 160, y = Math.random() * 70, z = (Math.random() - 0.5) * 160; if (kind === "rain") P.set([x, y, z, x + 0.05, y - 0.9, z], i * 6); else P.set([x, y, z], i * 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(P, 3));
  precip = kind === "snow" ? new THREE.Points(g, new THREE.PointsMaterial({ color: "#ffffff", size: 0.09, transparent: true, opacity: 0.9, depthWrite: false }))
    : new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: "#aab6c4", transparent: true, opacity: 0.45, depthWrite: false }));
  precip.frustumCulled = false; precip.userData.kind = kind; scene.add(precip);
}
let lastT = 0;
function weather(now) {
  const dt = Math.min(0.1, (now - (lastT || now)) / 1000); lastT = now;
  if ((precip ? precip.userData.kind : "none") !== (WEA.kind === "snow" || WEA.kind === "rain" ? WEA.kind : "none")) buildPrecip(WEA.kind);
  WEA.snow.value += ((WEA.kind === "snow" ? 0.75 : 0) - WEA.snow.value) * Math.min(1, dt * 0.6);
  if (!precip) return;
  const p = precip.geometry.attributes.position, A = p.array, rain = precip.userData.kind === "rain", v = rain ? 22 : 1.3, step = rain ? 6 : 3;
  for (let i = 0; i < A.length; i += step) {
    const dy = v * dt; A[i + 1] -= dy; if (rain) A[i + 4] -= dy; else { A[i] += Math.sin(now / 900 + i) * 0.01; }
    if (A[i + 1] < 0) { A[i + 1] += 70; if (rain) A[i + 4] += 70; }
  }
  p.needsUpdate = true; precip.position.set(camera.position.x, camera.position.y - 30, camera.position.z);
}
/* night: glows on every lamp, platform lamps near the focus, the followed train's headlight */
function placeLights(fk, now) {
  const hp = halo.geometry.attributes.position, hc = halo.geometry.attributes.color, glowK = Math.max(NIGHT, WEA.kind === "fog" ? 0.55 : WEA.kind === "clear" ? 0 : 0.3);
  let n = 0; const C = new THREE.Color();
  const add = (x, y, z, col, k = 1) => { if (n >= 1500) return; W(x, y, z, VW); hp.setXYZ(n, VW.x, VW.y, VW.z); C.set(col).multiplyScalar(glowK * k); hc.setXYZ(n, C.r, C.g, C.b); n++; };
  if (glowK > 0.02) {
    for (const sg of SIM.T.sig) {
      if (Math.abs(sg.km - fk) > 3) continue;
      const d = sg.tr === 2 ? 1 : -1, z = sg.sid ? SIDZ[sg.sid] + (sg.tr === 1 ? -2.1 : 2.1) : sideZ(sg.tr, sg.km, 2.3), a = SIM.aspect(sg), two = sg.kind === "entry";
      add(sg.km * KM - d * 0.4, two ? 6.3 : 5.6, z, SIM.ASP[a] || "#000", 1.2);
      if (two && a === "ЖЖ") add(sg.km * KM - d * 0.4, 5.6, z, SIM.ASP["Ж"], 1.2);
    }
    for (const t of SIM.S.trains) {
      if (Math.abs(t.s - fk) > NEAR) continue;
      const [zf] = zAt(t, t.s), tip = t.s * KM + t.dir * 0.6, tl = SIM.tailOf(t) * KM - t.dir * 0.6, [zt] = zAt(t, SIM.tailOf(t));
      for (const g of [-0.85, 0.85]) add(tip, BASE + 0.85, zf + g, "#fff4d8", 1.4);
      add(tip, BASE + 3.2, zf, "#fff4d8", 1.1);
      for (const g of [-1.1, 1.1]) add(tl, BASE + 0.9, zt + g, "#ff3b30", 0.9);
    }
    const blink = Math.floor(now / 500) % 2;
    for (const x of SIM.XG) {
      if (Math.abs(x.km - fk) > 3) continue;
      const on = SIM.xState(x) !== "open", zo = Math.max(outerZ(x.km, -1), outerZ(x.km, 1));
      for (const s of [-1, 1]) { const xr = -s * 4.3 - s * 0.6; add(x.km * KM + xr + (blink ? -0.32 : 0.32), 2.75, s * (zo + 8) - s * 0.7, on ? "#ff3b30" : (blink ? "#f4f4ff" : "#000"), on ? 1.3 : 0.8); }
    }
  }
  /* platform lamps every 30 m along the platforms of stations near the focus */
  let nl = 0, np = 0; const lampsAt = [];
  for (const L of LAY.st) {
    if (Math.abs(L.st.k - fk) > 2.5) continue;
    const pl = Math.min(2 * L.h * KM, 400), zOut = s => Math.max(...[2.05, ...L.sid.map(q => SIDZ[q] * s).filter(v => v > 0)]);
    for (const s of [-1, 1]) for (let x = L.k - pl / 2 + 10; x <= L.k + pl / 2 - 10 && nl < 300; x += 30) {
      const z = s * (zOut(s) + 1.75 + 2.4 + 1.6); Q.setFromAxisAngle(YAX, s > 0 ? Math.PI / 2 : -Math.PI / 2); V3.set(x, 1.1, z); M4.compose(V3, Q, SC);
      lampPoles.setMatrixAt(nl, wM(M4)); lampHeads.setMatrixAt(nl, wM(M4)); nl++;
      if (glowK > 0.02) add(x, 7.0, z - s * 0.25, "#ffd9a0", 1.0);
      lampsAt.push([x, z - s * 0.3]);
    }
  }
  lampPoles.count = lampHeads.count = nl; lampPoles.instanceMatrix.needsUpdate = lampHeads.instanceMatrix.needsUpdate = true;
  lampHeads.material.emissiveIntensity = NIGHT * 2.2;
  const fx = fk * KM; lampsAt.sort((a, b) => Math.abs(a[0] - fx) - Math.abs(b[0] - fx));
  pLights.forEach((l, i) => { const p = lampsAt[i]; if (!p || NIGHT < 0.05) { l.intensity = 0; return; } W(p[0], 7.1, p[1], l.position); l.intensity = NIGHT * 90; });
  hp.needsUpdate = hc.needsUpdate = true; halo.geometry.setDrawRange(0, n);
  /* the headlight of the followed train */
  const t = SIM.follow != null ? SIM.S.trains.find(x => x.uid === SIM.follow) : null;
  if (t && NIGHT > 0.05) { const [z] = zAt(t, t.s); W(t.s * KM + t.dir * 1, BASE + 1.6, z, headSpot.position); W(t.s * KM + t.dir * 120, 0, z, headSpot.target.position); headSpot.target.updateMatrixWorld(); headSpot.intensity = NIGHT * 900; }
  else headSpot.intensity = 0;
}
/* sound, made in the browser (no recordings): the rumble and wheel beats of the nearest train, its horn before
   crossings and stations, the crossing bell while the crossing closes; it starts only when the button is pressed */
function toggleSound() {
  if (!snd) {
    const A = new (window.AudioContext || window.webkitAudioContext)(), out = A.createGain(); out.gain.value = 0.6; out.connect(A.destination);
    const nb = A.createBuffer(1, A.sampleRate * 2, A.sampleRate), d = nb.getChannelData(0); let last = 0;
    for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
    const src = A.createBufferSource(); src.buffer = nb; src.loop = true; const lp = A.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 260;
    const rg = A.createGain(); rg.gain.value = 0; src.connect(lp); lp.connect(rg); rg.connect(out); src.start();
    snd = { A, out, rg, lp, nb, on: true, nextBeat: 0, horned: new Set(), bellAt: 0 };
  } else { snd.on = !snd.on; snd.on ? snd.A.resume() : snd.A.suspend(); }
}
function burst(f, q, dur, gain, delay = 0) {
  const { A, out, nb } = snd, s = A.createBufferSource(); s.buffer = nb; const bp = A.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = f; bp.Q.value = q;
  const g = A.createGain(), t0 = A.currentTime + delay; g.gain.setValueAtTime(gain, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  s.connect(bp); bp.connect(g); g.connect(out); s.start(t0, Math.random()); s.stop(t0 + dur + 0.05);
}
function tone(freqs, dur, gain, type = "sawtooth") {
  const { A, out } = snd, t0 = A.currentTime, g = A.createGain(), lp = A.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 1800;
  g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(gain, t0 + 0.05); g.gain.setValueAtTime(gain, t0 + dur - 0.1); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  lp.connect(g); g.connect(out); for (const f of freqs) { const o = A.createOscillator(); o.type = type; o.frequency.value = f; o.connect(lp); o.start(t0); o.stop(t0 + dur + 0.05); }
}
function sound(fk) {
  if (!snd || !snd.on) return;
  const A = snd.A, cam = camera.position, S = SIM.S;
  let best = null;
  const ck = kmAt(cam.x, cam.z, fk);
  for (const t of S.trains) { if (Math.abs(t.s - fk) > 3) continue; const lo = Math.min(t.s, SIM.tailOf(t)), hi = Math.max(t.s, SIM.tailOf(t)), k = Math.max(lo, Math.min(hi, ck)), P = W(k * KM, BASE, zAt(t, k)[0]), d = P.distanceTo(cam); if (!best || d < best.d) best = { t, d }; }
  const v = best ? best.t.v : 0, near = best ? 1 / (1 + best.d / 40) : 0;
  snd.rg.gain.setTargetAtTime(Math.min(1, v / 40) * near * 0.9, A.currentTime, 0.2); snd.lp.frequency.setTargetAtTime(160 + v * 6, A.currentTime, 0.3);
  if (best && v > 1 && A.currentTime > snd.nextBeat) {      // two bogies over a rail joint every 25 m
    const g = Math.min(0.8, near * 1.2); burst(900, 2.5, 0.07, g); burst(700, 2.5, 0.07, g * 0.8, 2.6 / v); snd.nextBeat = A.currentTime + 25 / v;
  }
  /* horn: the followed train, 600 m before a crossing or a station it does not stop at */
  const t = SIM.follow != null ? S.trains.find(x => x.uid === SIM.follow) : null;
  if (t && t.v > 5) {
    for (const x of SIM.XG) { const ah = (x.km - t.s) * t.dir, key = t.uid + ":x" + x.id; if (ah > 0.45 && ah < 0.6 && !snd.horned.has(key)) { snd.horned.add(key); tone([311, 370], 1.6, 0.18); } }
    for (const st of SIM.ST) { const ah = (st.k - t.s) * t.dir, key = t.uid + ":s" + st.k; if (ah > 0.45 && ah < 0.6 && !snd.horned.has(key)) { snd.horned.add(key); tone([311, 370], 0.9, 0.15); } }
  }
  /* the crossing bell */
  for (const x of SIM.XG) {
    if (SIM.xState(x) === "open") continue;
    const P = W(x.km * KM, 2, 0), d = P.distanceTo(cam); if (d > 500) continue;
    if (A.currentTime > snd.bellAt) { snd.bellAt = A.currentTime + 0.5; tone([1400, 2800], 0.35, 0.12 / (1 + d / 60), "sine"); }
  }
}
let panKm = null;
function loop(now) {
  if (!on) return;
  raf = requestAnimationFrame(loop); qTick(now);
  let fk = focusKm();
  if (userPan) {        // the user dragged the view along the line: the 2D window follows
    const k = Math.max(0, Math.min(SIM.LEN, kmAt(controls.target.x, controls.target.z, panKm == null ? fk : panKm))); panKm = k;
    if (Math.abs(k - fk) > 0.0005) { SIM.setFollow(null); SIM.V.k0 = k - SIM.V.w / 2; fk = k; if (now - lastView > 250) { lastView = now; SIM.viewChanged(); } }
  } else panKm = null;
  /* the floating origin: moved when the focus is 2 km away from it; everything is shifted with it */
  const fa = frameA(fk * KM), fw = { x: fa.x, z: fa.z };
  if (Math.hypot(fw.x - ORG.x, fw.z - ORG.z) > 2000) {
    const dx = Math.round(fw.x) - ORG.x, dz = Math.round(fw.z) - ORG.z; ORG.x += dx; ORG.z += dz;
    camera.position.x -= dx; camera.position.z -= dz; controls.target.x -= dx; controls.target.z -= dz;
    for (const [, g] of CHUNKS) g.position.set(g.userData.o[0] - ORG.x, g.position.y, g.userData.o[1] - ORG.z);
    for (const [, t] of TILES) if (t.grp) t.grp.position.set(t.grp.userData.o[0] - ORG.x, 0, t.grp.userData.o[1] - ORG.z);
    if (farMesh) farMesh.position.set(-ORG.x, 0, -ORG.z);
    slpAt = wireAt = treesAt = pwAt = null;
  }
  tilesNear(fw); chunks(fk);
  if (shot === "free") {
    const tgt = W(fk * KM, 2, 0);
    if (!userPan) camera.position.add(tgt.clone().sub(controls.target));      // the camera keeps its offset from the focus
    else tgt.copy(controls.target);
    controls.target.copy(tgt); controls.update();
  } else placeShot(now);
  lastFocus = fk;
  /* the camera never goes under the ground */
  const gy = groundA(camera.position.x + ORG.x, camera.position.z + ORG.z) + (shot === "low" ? 0.35 : shot === "free" ? 1.6 : 0.8); if (camera.position.y < gy) camera.position.y = gy;
  const fx = fk * KM;
  placeTrains(fk); placeStage2(fk, now); placeCrossings(fk, now); sweepTags(); placeMasts(fx); placeTrees(fw); placeRoadCars(fw, now); placePower(fw); placeSleepers(fx); placeKmLabels(fx); placeFaults(fk, now); placeCodes(fk, now); placePeople(fk, now); placeDesk(now); weather(now); light(fx); placeLights(fk, now); sound(fk);
  skyMesh.position.copy(camera.position);
  for (const s of stLabels) { s.visible = Math.abs(s.userData.x - fx) < 6000; if (s.visible) W(s.userData.x, s.userData.y, s.userData.z, s.position); }
  hud.textContent = t_("v3.where", { km: fk.toFixed(2) });
  if (composer && QL === 2) {
    bloom.strength = 0.18 + 0.75 * NIGHT; bloom.threshold = 0.92 - 0.35 * NIGHT;
    const t0 = performance.now();
    try { composer.render(); } catch (e) { console.warn("3D: after-effects off", e); composer = null; renderer.render(scene, camera); }
    slowMs = slowMs * 0.97 + (performance.now() - t0) * 0.03; if (slowMs > 28) { console.warn("3D: after-effects off, the frame is slow"); composer = null; }
  } else renderer.render(scene, camera);
}

function resize() {
  const w = host.clientWidth, h = host.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); if (composer) composer.setSize(w, h);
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
  for (const [m, list, pre] of [[sigMast, picks2.sig, "sig:"], [senBox, picks2.sen, "sen:"], [bsTower, picks2.bs, "bs:"], [bsHut, picks2.bs, "bs:"], [camHead, camPick, "cam:"], [camPole, camPick, "cam:"]]) {
    if (!m.count) continue;
    const h = RAY.intersectObject(m, false)[0];
    if (h && (!o || h.distance < o.d)) o = { d: h.distance, id: pre + list[h.instanceId] };
  }
  if (!o) { const vis = XB.filter(B => B.root.visible).map(B => B.root); const h = RAY.intersectObjects(vis, true)[0]; if (h) { let r = h.object; while (r && r.userData.xg == null) r = r.parent; if (r) return { obj: "xg:" + r.userData.xg }; } }
  return o ? { obj: o.id } : null;
}

/* a CCTV camera's own picture: from the camera head on its pole, looking along the line at the crossing or the platform
   it watches, wider lens, with the recorder's caption (camera, place, time) and a REC mark; a camera switched off or
   cut off from the recorder shows no picture */
let cctvN = -1, cctvBox = null, cctvT = 0;
function cctv(n) {
  const c = SIM.T.cam[n]; if (!c) return;
  cctvN = n; SIM.setFollow(null); SIM.V.k0 = c.km - SIM.V.w / 2; SIM.viewChanged(); SIM.select("cam:" + n);
  if (!cctvBox) {
    cctvBox = document.createElement("div"); cctvBox.className = "cctv3d";
    cctvBox.innerHTML = '<div class="cc-scan"></div><div class="cc-tl"></div><div class="cc-tr"></div><div class="cc-rec">● REC</div><div class="cc-off"></div><button type="button" class="cc-x"></button>';
    cctvBox.querySelector(".cc-x").addEventListener("click", () => setShot("free"));
    host.appendChild(cctvBox);
  }
  setShot("cctv"); camera.fov = 46; camera.updateProjectionMatrix(); cctvBox.hidden = false; cctvT = 0;
}
function placeCctv(now) {
  const c = SIM.T.cam[cctvN]; if (!c) { setShot("free"); return; }
  const aim = c.aim >= c.km ? 1 : -1, z = c.top ? -(outerZ(c.km, -1) + 6) : outerZ(c.km, 1) + 6, x = c.km * KM;
  W(x + aim * 0.55, 6.05, z, CP); W(c.aim * KM, 0.8, 0, CL);
  camera.position.copy(CP); camera.lookAt(CL); controls.target.copy(CL);
  if (now - cctvT < 250) return; cctvT = now;
  const st = SIM.camState(cctvN), S = SIM.S;
  cctvBox.querySelector(".cc-tl").textContent = SIM.disp(c.id) + " · " + SIM.camPlace(cctvN);
  cctvBox.querySelector(".cc-tr").textContent = new Date().toISOString().slice(0, 10) + "  " + SIM.hms(S.clock);
  cctvBox.querySelector(".cc-rec").style.visibility = st === "ok" && Math.floor(now / 700) % 2 ? "visible" : "hidden";
  const off = cctvBox.querySelector(".cc-off"); off.hidden = st === "ok"; off.textContent = st === "off" ? t_("v3.ccOff") : t_("v3.ccLink");
  cctvBox.querySelector(".cc-x").textContent = "✕ " + t_("v3.ccClose");
}
/* the cab seen from the driver's seat: windscreen frame, pillars, roof edge and the desk, held in front of the camera
   and drawn over the scene; on the desk the ALSN locomotive signal (the lamp of the code the train runs on), the
   speedometer with the permitted speed, and the two codes compared (from the rails, by radio) */
let desk = null, deskT = 0, cab = null, cabPanel = null, cabCtx = null, cabKind = "", cabAspect = 0, radioPanel = null, radioCtx = null, ctrlPanel = null, ctrlCtx = null;
const CAB_D = 0.5, CAB_H = CAB_D * Math.tan(19 * Math.PI / 180);       // half the view's height at the frame's distance (fov 38)
function buildDesk() {
  desk = document.createElement("div"); desk.className = "desk3d"; desk.hidden = true; host.appendChild(desk);
  cab = new THREE.Group(); cab.visible = false; camera.add(cab); scene.add(camera);
  const cv = document.createElement("canvas"); cv.width = 1280; cv.height = 220; cabCtx = cv.getContext("2d");
  const tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = 8;
  cabPanel = new THREE.Mesh(new THREE.PlaneGeometry(1, 220 / 1280), new THREE.MeshBasicMaterial({ map: tx, depthTest: false, depthWrite: false, transparent: true, toneMapped: false }));
  cabPanel.renderOrder = 62; cab.userData.tx = tx;
  /* beside it: the train radio on the right, the brake gauges, driver's brake valve, controller and vigilance button on the left */
  const side = () => { const c2 = document.createElement("canvas"); c2.width = 640; c2.height = 340; const t2 = panelTex(c2);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 340 / 640), new THREE.MeshBasicMaterial({ map: t2, depthTest: false, depthWrite: false, transparent: true, toneMapped: false })); m.renderOrder = 62; return [m, c2.getContext("2d")]; };
  [radioPanel, radioCtx] = side(); [ctrlPanel, ctrlCtx] = side();
}
function panelTex(cv) { const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; }
function refreshTex(m, ctx) { m.material.map.needsUpdate = true; }
function cabMat(c, e = 0.09) { return new THREE.MeshStandardMaterial({ color: c, roughness: 0.75, metalness: 0.15, emissive: new THREE.Color(c), emissiveIntensity: e, depthTest: false, depthWrite: false, transparent: true, side: THREE.DoubleSide }); }
function layoutCab(kind) {        // rebuilt when the view's shape or the kind of cab changes
  const A = camera.aspect, hw = CAB_H * A, hh = CAB_H;
  if (kind === cabKind && Math.abs(A - cabAspect) < 0.01) return; cabKind = kind; cabAspect = A;
  for (const o of cab.children.slice()) { cab.remove(o); if (o !== cabPanel) { o.geometry.dispose(); o.material.dispose(); } }
  const hst = kind === "speed", top = hh * (hst ? 0.62 : 0.72), dash = -hh * (hst ? 0.36 : 0.42);
  const wl = hw * (hst ? 0.9 : 0.86), wb = hw * (hst ? 0.97 : 0.9), r = hh * 0.12;
  /* the frame: everything outside the windscreen */
  const fr = new THREE.Shape(); fr.moveTo(-hw * 2, -hh * 2); fr.lineTo(hw * 2, -hh * 2); fr.lineTo(hw * 2, hh * 2); fr.lineTo(-hw * 2, hh * 2); fr.closePath();
  const ws = new THREE.Path(); ws.moveTo(-wb + r, dash); ws.lineTo(wb - r, dash); ws.quadraticCurveTo(wb, dash, wb - r * 0.3, dash + r); ws.lineTo(wl, top - r); ws.quadraticCurveTo(wl - r * 0.2, top, wl - r, top);
  ws.lineTo(-wl + r, top); ws.quadraticCurveTo(-wl + r * 0.2, top, -wl, top - r); ws.lineTo(-wb + r * 0.3, dash + r); ws.quadraticCurveTo(-wb, dash, -wb + r, dash); fr.holes.push(ws);
  const frame = new THREE.Mesh(new THREE.ShapeGeometry(fr, 8), cabMat(hst ? "#3b4149" : "#4a5058")); frame.position.z = -CAB_D; frame.renderOrder = 60; cab.add(frame);
  /* rubber seal round the glass, a sun visor, the centre post of a two-pane windscreen */
  const wp = ws.getPoints(8), ring = new THREE.Shape(wp.map(p => p.clone().multiplyScalar(1.02))); ring.holes.push(new THREE.Path(wp));
  const seal = new THREE.Mesh(new THREE.ShapeGeometry(ring, 8), cabMat("#15171a", 0.02)); seal.position.z = -CAB_D * 0.999; seal.renderOrder = 61; cab.add(seal);
  const vis = new THREE.Mesh(new THREE.PlaneGeometry(hw * 0.46, hh * 0.16), cabMat("#1f2a33", 0.02)); vis.material.transparent = true; vis.material.opacity = 0.72;
  vis.position.set(hw * 0.2, top - hh * 0.07, -CAB_D * 0.98); vis.rotation.x = -0.35; vis.renderOrder = 61; cab.add(vis);
  if (kind === "pass" || kind === "cargo") { const post = new THREE.Mesh(new THREE.PlaneGeometry(hw * 0.045, top - dash), cabMat("#4a5058")); post.position.set(-hw * 0.18, (top + dash) / 2, -CAB_D * 0.999); post.renderOrder = 61; cab.add(post); }
  /* the desk: a dark top with a lighter front edge, the instrument panel set into it in front of the driver */
  const dk = new THREE.Shape(); dk.moveTo(-hw * 1.5, dash - hh * 0.02); dk.quadraticCurveTo(0, dash + hh * 0.05, hw * 1.5, dash - hh * 0.02); dk.lineTo(hw * 1.5, -hh * 1.5); dk.lineTo(-hw * 1.5, -hh * 1.5); dk.closePath();
  const dm = new THREE.Mesh(new THREE.ShapeGeometry(dk, 12), cabMat("#2a2f35", 0.06)); dm.position.z = -CAB_D * 0.97; dm.renderOrder = 61; cab.add(dm);
  const edge = new THREE.Mesh(new THREE.PlaneGeometry(hw * 3, hh * 0.018), cabMat("#6a717a", 0.08)); edge.position.set(0, dash + hh * 0.008, -CAB_D * 0.965); edge.renderOrder = 61; cab.add(edge);
  const pw = Math.min(hw * 0.92, hh * 2.4); cabPanel.scale.set(pw, pw, 1); cabPanel.position.set(0, dash - hh * 0.06 - pw * 110 / 1280, -CAB_D * 0.95); cabPanel.rotation.x = -0.18; cab.add(cabPanel);
  const sw = Math.min((hw - pw / 2) * 0.86, pw * 0.4), sy = dash - hh * 0.04 - sw * 170 / 640;
  ctrlPanel.scale.set(sw, sw, 1); ctrlPanel.position.set(-(pw / 2 + sw / 2 + hw * 0.01), sy, -CAB_D * 0.95); ctrlPanel.rotation.set(-0.2, 0.18, 0); cab.add(ctrlPanel);
  radioPanel.scale.set(sw, sw, 1); radioPanel.position.set(pw / 2 + sw / 2 + hw * 0.01, sy, -CAB_D * 0.95); radioPanel.rotation.set(-0.2, -0.18, 0); cab.add(radioPanel);
}
/* the train radio: LCD with the data link (system, base station, frequencies) and the DMR voice channel, link lamps, keys, the handset */
function drawRadio(c, t, now) {
  c.setTransform(2, 0, 0, 2, 0, 0); c.clearRect(0, 0, 320, 170);
  const rr = (x, y, w, h, r, fill, stroke) => { c.beginPath(); c.roundRect(x, y, w, h, r); if (fill) { c.fillStyle = fill; c.fill(); } if (stroke) { c.strokeStyle = stroke; c.lineWidth = 1.2; c.stroke(); } };
  const txt = (s, x, y, size, col, al = "left", w = 600) => { c.font = `${w} ${size}px "IBM Plex Sans Condensed", "Arial Narrow", sans-serif`; c.fillStyle = col; c.textAlign = al; c.fillText(s, x, y); };
  const g = c.createLinearGradient(0, 0, 0, 170); g.addColorStop(0, "#3a3f46"); g.addColorStop(1, "#22262b"); rr(2, 2, 316, 166, 10, null, null); c.fillStyle = g; c.fill(); rr(2, 2, 316, 166, 10, null, "#555c65");
  txt(t_("v3.rTitle"), 14, 17, 10, "#c4cbd4", "left", 700);
  /* handset in its cradle on the left, with a coiled cord */
  rr(12, 28, 44, 118, 12, "#15171a", "#4a5058"); rr(20, 34, 28, 22, 8, "#2a2e33"); rr(20, 116, 28, 24, 8, "#2a2e33"); c.fillStyle = "#1c1f23"; c.fillRect(27, 56, 14, 60);
  rr(24, 80, 20, 14, 3, "#8e2a2a"); txt("PTT", 34, 90, 7.5, "#f2f2f2", "center", 700);
  c.strokeStyle = "#15171a"; c.lineWidth = 2; c.beginPath(); for (let i = 0; i <= 24; i++) { const y = 146 + i * 0.8, x = 34 + Math.sin(i * 1.3) * 4; i ? c.lineTo(x, y) : c.moveTo(x, y); } c.stroke();
  /* LCD */
  rr(66, 24, 240, 78, 6, "#0c1410", "#4a5058"); const lcd = c.createLinearGradient(0, 28, 0, 98); lcd.addColorStop(0, "#1d3a28"); lcd.addColorStop(1, "#13281b"); rr(70, 28, 232, 70, 4, null, null); c.fillStyle = lcd; c.fill();
  const L = SIM.freqText ? SIM.freqText(t) : [];
  L.slice(0, 3).forEach((s, i) => { let f = 10.5; c.font = `600 ${f}px "IBM Plex Mono", monospace`; while (c.measureText(s).width > 222 && f > 7) { f -= 0.5; c.font = `600 ${f}px "IBM Plex Mono", monospace`; } c.fillStyle = "#8df5b0"; c.textAlign = "left"; c.fillText(s, 76, 44 + i * 20); });
  /* link lamps: data link and DMR voice */
  const lampR = (x, on, lbl, col) => { c.save(); if (on) { c.shadowColor = col; c.shadowBlur = 10; } c.beginPath(); c.arc(x, 116, 6, 0, 6.2832); c.fillStyle = on ? col : "#1a1d21"; c.fill(); c.restore(); c.beginPath(); c.arc(x, 116, 6, 0, 6.2832); c.strokeStyle = "#4a5058"; c.stroke(); txt(lbl, x + 11, 120, 9, "#c4cbd4"); };
  const dataOk = !!t.radio && !t.radioFail, dmrOk = SIM.dmrFor ? !!SIM.dmrFor(t) : !t.dmrFail;
  lampR(76, dataOk, t_("v3.rData"), "#30d158"); lampR(190, dmrOk, t_("v3.rVoice"), "#30d158");
  if (!dataOk || !dmrOk) { const bl = Math.floor(now / 500) % 2; if (bl) lampR(!dataOk ? 76 : 190, true, !dataOk ? t_("v3.rData") : t_("v3.rVoice"), "#ff453a"); }
  /* keys */
  const keys = ["1", "2", "3", "4", "5", "6", "ДСП", "ЭЦ", "SOS"];
  keys.forEach((k, i) => { const x = 72 + i * 26, isS = k === "SOS"; rr(x, 132, 22, 18, 3, isS ? "#7a1f1f" : "#2a2e33", "#555c65"); txt(k, x + 11, 145, k.length > 2 ? 7 : 9, "#e6ebf5", "center", 700); });
}
/* the driver's left: brake pipe, main reservoir and brake cylinder gauges, driver's brake valve (No. 395) and controller positions, the vigilance button */
function drawCtrl(c, t, now) {
  c.setTransform(2, 0, 0, 2, 0, 0); c.clearRect(0, 0, 320, 170);
  const rr = (x, y, w, h, r, fill, stroke) => { c.beginPath(); c.roundRect(x, y, w, h, r); if (fill) { c.fillStyle = fill; c.fill(); } if (stroke) { c.strokeStyle = stroke; c.lineWidth = 1.2; c.stroke(); } };
  const txt = (s, x, y, size, col, al = "center", w = 600) => { c.font = `${w} ${size}px "IBM Plex Sans Condensed", "Arial Narrow", sans-serif`; c.fillStyle = col; c.textAlign = al; c.fillText(s, x, y); };
  const g = c.createLinearGradient(0, 0, 0, 170); g.addColorStop(0, "#2e3339"); g.addColorStop(1, "#1a1d21"); rr(2, 2, 316, 166, 10, null, null); c.fillStyle = g; c.fill(); rr(2, 2, 316, 166, 10, null, "#4a5058");
  const a = t._acc || 0, brake = a < -0.12 && t.v > 0.3, hard = a < -0.6, drive = a > 0.03;
  const tm = brake ? (hard ? 3.6 : 4.5) : 5.0, tc = brake ? (hard ? 3.8 : 1.6) : t.v < 0.2 ? 2.5 : 0, gr = 8.8;
  const gauge = (cx, cy, r, v, max, lbl, red) => {
    c.beginPath(); c.arc(cx, cy, r, 0, 6.2832); c.fillStyle = "#f1efe8"; c.fill(); c.strokeStyle = "#111"; c.lineWidth = 2; c.stroke();
    const A = x => Math.PI * 0.75 + (x / max) * Math.PI * 1.5;
    c.strokeStyle = "#222"; c.lineWidth = 1; for (let i = 0; i <= max; i++) { const an = A(i); c.beginPath(); c.moveTo(cx + Math.cos(an) * r * 0.78, cy + Math.sin(an) * r * 0.78); c.lineTo(cx + Math.cos(an) * r * 0.92, cy + Math.sin(an) * r * 0.92); c.stroke(); }
    for (let i = 0; i <= max; i += 2) { const an = A(i); txt(String(i), cx + Math.cos(an) * r * 0.6, cy + Math.sin(an) * r * 0.6 + 3, 7, "#222"); }
    const an = A(v); c.strokeStyle = red ? "#c0392b" : "#111"; c.lineWidth = 2; c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + Math.cos(an) * r * 0.85, cy + Math.sin(an) * r * 0.85); c.stroke();
    c.beginPath(); c.arc(cx, cy, 3, 0, 6.2832); c.fillStyle = "#111"; c.fill(); txt(lbl, cx, cy + r * 0.45, 8, "#333", "center", 700);
  };
  gauge(42, 46, 32, tm, 10, "ТМ", true); gauge(114, 46, 32, gr, 10, "ГР", false); gauge(186, 46, 32, tc, 10, "ТЦ", true);
  txt(t_("v3.cBar"), 114, 92, 8, "#9aa3ad");
  /* driver's brake valve: handle over its positions I–VI */
  const pos = brake ? (hard ? 5 : 4) : 2, PX = i => 18 + (i - 1) * 22;
  txt(t_("v3.c395"), 74, 108, 8.5, "#c4cbd4", "center", 700);
  ["I", "II", "III", "IV", "V", "VI"].forEach((n, i) => { rr(PX(i + 1) - 9, 114, 18, 14, 3, i + 1 === pos ? "#ffd60a" : "#23272c", "#4a5058"); txt(n, PX(i + 1), 124.5, 8, i + 1 === pos ? "#111" : "#c4cbd4", "center", 700); });
  /* controller: traction notches 0–16 */
  const notch = drive ? Math.min(16, Math.round(2 + a * 40)) : 0;
  txt(t_("v3.cKM") + " " + notch, 74, 146, 8.5, "#c4cbd4", "center", 700);
  rr(14, 151, 120, 8, 4, "#23272c", "#4a5058"); rr(14, 151, 120 * notch / 16, 8, 4, drive ? "#30d158" : "#23272c");
  /* vigilance button: flashes when the cab signal shows yellow or red-yellow, as the driver must confirm it */
  const vig = t.eff === "Ж" || t.eff === "КЖ", on = vig && Math.floor(now / 450) % 2 === 0;
  c.save(); if (on) { c.shadowColor = "#ffd60a"; c.shadowBlur = 16; } c.beginPath(); c.arc(262, 46, 24, 0, 6.2832); c.fillStyle = on ? "#ffd60a" : "#6b5a17"; c.fill(); c.restore();
  c.beginPath(); c.arc(262, 46, 24, 0, 6.2832); c.strokeStyle = "#111"; c.lineWidth = 2; c.stroke(); txt("РБ", 262, 50, 12, "#111", "center", 700);
  txt(t_("v3.cRB"), 262, 84, 8, "#c4cbd4");
  rr(238, 104, 48, 24, 5, "#2a2e33", "#4a5058"); txt(t_("v3.cHorn"), 262, 120, 8.5, "#e6ebf5", "center", 700);
  rr(238, 136, 48, 22, 5, "#2a2e33", "#4a5058"); txt(t_("v3.cSand"), 262, 151, 8.5, "#e6ebf5", "center", 700);
}
function drawPanel(c, t) {          // the same instruments as the desk's SVG, painted for the 3D panel (canvas units: 640 x 110, drawn at 2x)
  const code = t.eff, V = Math.round(t.v * 3.6), lim = Math.round(Math.min(t.vlim || t.ty.vmax, t.allow * 3.6)), vmax = t.ty.vmax > 200 ? 400 : t.ty.vmax > 120 ? 200 : 140;
  c.setTransform(2, 0, 0, 2, 0, 0);
  const g = c.createLinearGradient(0, 0, 0, 110); g.addColorStop(0, "#2a2f35"); g.addColorStop(1, "#15181c"); c.fillStyle = g; c.fillRect(0, 0, 640, 110);
  const rr = (x, y, w, h, r, fill, stroke) => { c.beginPath(); c.roundRect(x, y, w, h, r); if (fill) { c.fillStyle = fill; c.fill(); } if (stroke) { c.strokeStyle = stroke; c.lineWidth = 1.5; c.stroke(); } };
  const txt = (s, x, y, size, col, w = 600) => { c.font = `${w} ${size}px "IBM Plex Sans Condensed", "Arial Narrow", sans-serif`; c.fillStyle = col; c.textAlign = "center"; c.fillText(s, x, y); };
  rr(1, 1, 638, 108, 10, null, "#3a3f46");
  rr(8, 20, 198, 66, 10, "#0c0e10", "#3a3f46"); txt(t_("v3.dSig"), 107, 14, 10.5, "#9aa3ad");
  const glow = (x, col) => { c.save(); c.shadowColor = col; c.shadowBlur = 14; c.beginPath(); c.arc(x, 46, 15, 0, 6.2832); c.fillStyle = col; c.fill(); c.restore(); };
  const lamp = (x, on, col, lbl) => { if (on) glow(x, col); else { c.beginPath(); c.arc(x, 46, 15, 0, 6.2832); c.fillStyle = "#1a1d21"; c.fill(); } c.beginPath(); c.arc(x, 46, 15, 0, 6.2832); c.strokeStyle = "#3a3f46"; c.lineWidth = 2; c.stroke(); txt(lbl, x, 78, 10.5, "#9aa3ad"); };
  lamp(30, code === "З", "#30d158", SIM.disp("З")); lamp(68, code === "Ж", "#ffd60a", SIM.disp("Ж"));
  if (code === "КЖ") { c.save(); c.shadowColor = "#ff8a3a"; c.shadowBlur = 14; c.beginPath(); c.arc(106, 46, 15, Math.PI, 0); c.fillStyle = "#ffd60a"; c.fill(); c.beginPath(); c.arc(106, 46, 15, 0, Math.PI); c.fillStyle = "#ff453a"; c.fill(); c.restore(); }
  else { c.beginPath(); c.arc(106, 46, 15, 0, 6.2832); c.fillStyle = "#1a1d21"; c.fill(); }
  c.beginPath(); c.arc(106, 46, 15, 0, 6.2832); c.strokeStyle = "#3a3f46"; c.stroke(); txt(SIM.disp("КЖ"), 106, 78, 10.5, "#9aa3ad");
  lamp(144, false, "#ff453a", t_("v3.dRed")); lamp(182, code === "Б", "#f2f2f2", SIM.disp("Б"));
  /* speedometer */
  const ang = v => Math.PI * (1 - Math.min(1, v / vmax)), P = (v, r) => [330 + r * Math.cos(ang(v)), 86 - r * Math.sin(ang(v))];
  c.beginPath(); c.arc(330, 86, 66, Math.PI, 0); c.strokeStyle = "#3a3f46"; c.lineWidth = 2; c.stroke();
  c.strokeStyle = "#9aa3ad"; c.lineWidth = 1.5; for (let v = 0; v <= vmax + 0.1; v += vmax / 10) { const [a, b] = P(v, 58), [d, e] = P(v, 66); c.beginPath(); c.moveTo(a, b); c.lineTo(d, e); c.stroke(); }
  for (const v of [0, vmax / 2, vmax]) { const [a, b] = P(v, 46); txt(String(v), a, b + 4, 10.5, "#9aa3ad"); }
  { const [a, b] = P(lim, 70), [d, e] = P(lim, 56); c.strokeStyle = "#ff453a"; c.lineWidth = 4; c.beginPath(); c.moveTo(a, b); c.lineTo(d, e); c.stroke(); }
  { const [a, b] = P(V, 56); c.strokeStyle = "#f2f2f2"; c.lineWidth = 3; c.lineCap = "round"; c.beginPath(); c.moveTo(330, 86); c.lineTo(a, b); c.stroke(); c.lineCap = "butt"; c.beginPath(); c.arc(330, 86, 5, 0, 6.2832); c.fillStyle = "#f2f2f2"; c.fill(); }
  txt(V + " " + t_("v3.kmh"), 330, 106, 13, "#f2f2f2", 700); txt(t_("v3.dLim") + " " + lim, 330, 14, 10.5, "#9aa3ad");
  /* the two codes and whether they match */
  const cd = (x, lbl, cc) => { txt(lbl, x, 30, 10.5, "#9aa3ad"); rr(x - 26, 38, 52, 24, 4, cc ? SIM.CODES[cc][0] : "#1a1d21", "#3a3f46"); if (cc === "КЖ") { c.fillStyle = SIM.CODES[cc][1]; c.fillRect(x - 26, 50, 52, 12); } txt(cc ? SIM.disp(cc) : "—", x, 55, 13, cc ? "#0b0f14" : "#9aa3ad", 700); };
  cd(468, t_("v3.dRail"), t.rail); cd(560, t_("v3.dRadio"), t.radio);
  const cmp = t.rail && t.radio ? (t.rail === t.radio ? ["#30d158", t_("v3.dOk")] : ["#ff453a", t_("v3.dMis")]) : ["#ffd60a", t_("v3.dOne")];
  txt(cmp[1], 514, 90, 12, cmp[0], 700);
}
/* walking through a passenger train, from the driver's cab back through the coaches: the camera stands in the aisle at
   eye height above each car's floor and moves with the train; the cars round it show their interiors (seats, racks,
   lights, windows) in place of their shells. W/S or the arrow keys walk, A/D or a drag turn the head, Esc leaves.
   A real train has no passage from the locomotive into the coaches; here it is left open so the whole train can be walked. */
const INT_OF = { hsrEnd: "int_hsr_head", hsr: "int_hsr_car", locoP: "int_ozy", pass: "int_pcoach", speedEnd: "int_talgo_head", speed: "int_talgo", sub: "int_emu" };
const intMesh = {}; let walk = null, walkBox = null, walkLamp = null; const walkKeys = new Set();
function buildInteriors() {
  if (!TRM) return;
  for (const nm of new Set(Object.values(INT_OF))) { const md = TRM.models[nm]; if (!md) continue;
    const m = new THREE.InstancedMesh(md.geo, md.mats.map((n, i) => trainMat(n, md.gm[i])), 8); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; m.count = 0; m.userData.floor = md.meta.floor; scene.add(m); intMesh[nm] = m; }
}
function walkCars(t) {         // the cars of a train: kind, front and back (metres from the head), as placeTrains lays them out
  const out = [], gap = t.type === "speed" ? 0.1 : t.type === "hsr" ? 0.5 : 1.0; let acc = 0;
  for (let i = 0; i < t.ty.cars; i++) { const k = kindOf(t, i), L = trainMesh[k].len; out.push({ k, a: acc, b: acc + L }); acc += L + gap; }
  return out;
}
function walkStart() {
  if (!Object.keys(intMesh).length) return false;
  let t = shotTrain(); const ok = x => x && (x.type === "pass" || x.type === "speed" || x.type === "hsr" || x.type === "sub");
  if (!ok(t)) { const fk = focusKm(); t = SIM.S.trains.filter(ok).sort((a, b) => Math.abs(a.s - fk) - Math.abs(b.s - fk))[0]; if (!t) return false; SIM.select("tr:" + t.uid); SIM.setFollow(t.uid); }
  const cab = t.type === "hsr" ? 6.3 : t.type === "speed" ? 6.2 : t.type === "sub" ? 1.7 : 1.8;
  walk = { uid: t.uid, d: cab, look: 0, pitch: -0.08, ci: 0, y: null, last: performance.now() };
  camera.near = 0.05; camera.updateProjectionMatrix();
  if (!walkBox) {
    walkBox = document.createElement("div"); walkBox.className = "walk3d";
    walkBox.innerHTML = '<div class="wk-t"></div><div class="wk-h"></div><div class="wk-b"><button type="button" data-w="f">▲</button><button type="button" data-w="l">◀</button><button type="button" data-w="r">▶</button><button type="button" data-w="b">▼</button><button type="button" class="wk-x"></button></div><div class="wk-j"><button type="button" data-j="-1"></button><button type="button" data-j="1"></button></div><div class="wk-n"></div>';
    host.appendChild(walkBox);
    walkBox.querySelector(".wk-x").addEventListener("click", () => setShot("cab"));
    for (const b of walkBox.querySelectorAll("[data-j]")) b.addEventListener("click", () => walkJump(+b.dataset.j));
    for (const b of walkBox.querySelectorAll("[data-w]")) {
      const k = { f: "w", b: "s", l: "a", r: "d" }[b.dataset.w];
      b.addEventListener("pointerdown", e => { e.preventDefault(); walkKeys.add(k); }); for (const ev of ["pointerup", "pointerleave", "pointercancel"]) b.addEventListener(ev, () => walkKeys.delete(k));
    }
    window.addEventListener("keydown", e => { if (shot !== "walk") return; const k = { w: "w", W: "w", ArrowUp: "w", s: "s", S: "s", ArrowDown: "s", a: "a", A: "a", ArrowLeft: "a", d: "d", D: "d", ArrowRight: "d", Shift: "shift" }[e.key];
      if (e.key === "Escape") { setShot("cab"); return; }
      if (e.key === "n" || e.key === "N" || e.key === "PageDown") { e.preventDefault(); walkJump(1); return; }
      if (e.key === "p" || e.key === "P" || e.key === "PageUp") { e.preventDefault(); walkJump(-1); return; }
      if (!k) return; e.preventDefault(); e.stopPropagation(); walkKeys.add(k); }, true);
    window.addEventListener("keyup", e => { const k = { w: "w", W: "w", ArrowUp: "w", s: "s", S: "s", ArrowDown: "s", a: "a", A: "a", ArrowLeft: "a", d: "d", D: "d", ArrowRight: "d", Shift: "shift" }[e.key]; if (k) walkKeys.delete(k); });
    let drag = null;
    renderer.domElement.addEventListener("pointerdown", e => { if (shot === "walk") drag = [e.clientX, e.clientY]; });
    window.addEventListener("pointermove", e => { if (!drag || shot !== "walk" || !walk) return; walk.look -= (e.clientX - drag[0]) * 0.005; walk.pitch = Math.max(-1.1, Math.min(1.1, walk.pitch - (e.clientY - drag[1]) * 0.004)); drag = [e.clientX, e.clientY]; });
    window.addEventListener("pointerup", () => { drag = null; });
  }
  walkBox.hidden = false; return true;
}
function walkEnd() { if (walkLamp) walkLamp.visible = false; walk = null; walkKeys.clear(); if (walkBox) walkBox.hidden = true; camera.near = 0.3; camera.updateProjectionMatrix(); }
/* jump to the next car back (+1) or the one ahead (-1): you stand just inside its door, looking down the aisle the way you go */
function walkJump(dir) {
  const t = walk && SIM.S.trains.find(x => x.uid === walk.uid); if (!t) return;
  const cars = walkCars(t); let ci = cars.findIndex(c => walk.d < c.b + 0.5); if (ci < 0) ci = cars.length - 1;
  const ni = Math.max(0, Math.min(cars.length - 1, ci + dir));
  if (ni === 0) { walk.d = t.type === "hsr" ? 6.3 : t.type === "speed" ? 6.2 : t.type === "sub" ? 1.7 : 1.8; walk.look = 0; }       // back to the driver's seat
  else { const c = cars[ni]; walk.d = dir > 0 ? c.a + 1.6 : c.b - 1.6; walk.look = dir > 0 ? Math.PI : 0; }
  walk.pitch = -0.08; walk.y = null;
}
function placeWalk(now) {
  const t = walk && SIM.S.trains.find(x => x.uid === walk.uid); if (!t) { setShot("free"); return; }
  const dt = Math.min(0.1, (now - walk.last) / 1000); walk.last = now;
  const cars = walkCars(t), total = cars[cars.length - 1].b, v = (walkKeys.has("shift") ? 3.2 : 1.4) * dt;
  if (walkKeys.has("a")) walk.look += 1.6 * dt; if (walkKeys.has("d")) walk.look -= 1.6 * dt;
  const mv = (walkKeys.has("w") ? 1 : 0) - (walkKeys.has("s") ? 1 : 0), fwd = Math.cos(walk.look);
  const dmin = t.type === "speed" || t.type === "hsr" ? 5.2 : 1.1;
  walk.d = Math.max(dmin, Math.min(total - 1.0, walk.d - mv * v * Math.sign(fwd || 1) * Math.max(0.35, Math.abs(fwd))));
  let ci = cars.findIndex(c => walk.d < c.b + 0.5); if (ci < 0) ci = cars.length - 1; walk.ci = ci;
  const c = cars[ci], im = intMesh[INT_OF[c.k]], fl = im ? im.userData.floor : 1.3;
  const cabZone = ci === 0 && walk.d < (t.type === "speed" ? 7.2 : t.type === "hsr" ? 7.9 : 2.6), lat = cabZone ? 0.55 : 0;
  const ty = RAIL_TOP + fl + (cabZone ? 1.5 : 1.62); walk.y = walk.y == null ? ty : walk.y + (ty - walk.y) * Math.min(1, dt * 6);
  const km = t.s - t.dir * walk.d / KM, [z] = zAt(t, km), x = km * KM, d = t.dir;
  W(x, walk.y, z + d * lat, CP);
  const lx = Math.cos(walk.look), lz = Math.sin(walk.look), cp = Math.cos(walk.pitch);
  W(x + d * lx * 10 * cp, walk.y + Math.sin(walk.pitch) * 10, z + d * lat + d * lz * 10 * cp, CL);
  camera.position.copy(CP); camera.lookAt(CL); controls.target.copy(CL);
  lastShot = cabZone && Math.abs(Math.sin(walk.look / 2)) < 0.35 && Math.abs(walk.pitch) < 0.4 ? "cab" : "walk";      // looking ahead from the cab: the driver's desk with its ALSN signal
  if (!walkLamp) { walkLamp = new THREE.PointLight("#fff1dc", 14, 16, 1.2); scene.add(walkLamp); }
  walkLamp.visible = true; walkLamp.position.set(CP.x, CP.y + 0.3, CP.z);
  if (now - (walk.hudT || 0) > 200) { walk.hudT = now;
    const nCar = cars.filter((q, i) => i <= ci && q.k !== "locoP" && q.k !== "speedEnd").length, nAll = cars.filter(q => q.k !== "locoP" && q.k !== "speedEnd").length;
    walkBox.querySelector(".wk-t").textContent = t.no + " · " + (c.k === "locoP" || c.k === "speedEnd" ? t_(cabZone ? "v3.wkCab" : "v3.wkLoco") : t_("v3.wkCar", { n: nCar, m: nAll }));
    walkBox.querySelector(".wk-h").textContent = t_("v3.wkHint"); walkBox.querySelector(".wk-x").textContent = "✕ " + t_("v3.wkExit");
    { const [bp, bn] = walkBox.querySelectorAll("[data-j]"); bp.textContent = "⏮ " + t_(ci <= 1 ? "v3.wkToCab" : "v3.wkPrev"); bn.textContent = t_("v3.wkNext") + " ⏭"; bp.disabled = ci === 0; bn.disabled = ci === cars.length - 1; }
    walkBox.querySelector(".wk-n").textContent = c.k === "locoP" || c.k === "speedEnd" || ci === 1 && walk.d < cars[1].a + 1 ? t_("v3.wkNote") : "";
  }
}
function placeDesk(now) {
  const t = lastShot === "cab" && shot !== "free" && shot !== "cctv" ? shotTrain() : null;
  if (!desk.hidden) desk.hidden = true;
  if (!t) { cab.visible = false; return; }
  layoutCab(t.type === "speed" || t.type === "hsr" ? "speed" : t.type === "sub" ? "sub" : t.type === "pass" ? "pass" : "cargo"); cab.visible = true;
  if (now - deskT < 150) return; const dts = (now - deskT) / 1000; deskT = now; drawPanel(cabCtx, t); cab.userData.tx.needsUpdate = true;
  const acc = t._pv == null ? 0 : (t.v - t._pv) / Math.max(0.05, dts * (SIM.S.k || 1)); t._pv = t.v; t._acc = (t._acc || 0) * 0.7 + acc * 0.3;
  drawRadio(radioCtx, t, now); refreshTex(radioPanel, radioCtx); drawCtrl(ctrlCtx, t, now); refreshTex(ctrlPanel, ctrlCtx);
}

async function build() {
  const step = async n => { if (hud) hud.textContent = t_("v3.load") + " " + n + "%"; await new Promise(r => setTimeout(r, 0)); };      // let the page show how far the loading got
  host = document.getElementById("det3c"); hud = document.getElementById("det3h");
  renderer = new THREE.WebGLRenderer({ canvas: host.querySelector("canvas"), antialias: true, logarithmicDepthBuffer: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping;
  pmrem = new THREE.PMREMGenerator(renderer);
  scene = new THREE.Scene(); scene.fog = new THREE.FogExp2("#c9d8e4", 0.00012);
  camera = new THREE.PerspectiveCamera(38, 2, 0.3, 160000);
  hemi = new THREE.HemisphereLight("#dbe8ff", "#6b5d45", 1.0); scene.add(hemi);
  sun = new THREE.DirectionalLight("#fff3dc", 2.6); sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096);
  Object.assign(sun.shadow.camera, { left: -140, right: 140, top: 140, bottom: -140, near: 1, far: 900 }); sun.shadow.bias = -0.0003; sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);
  buildSky(); materials();
  await step(5); await loadGeo(); routeHash(); await step(20);
  if (GEO.ok) {
    GEO.tiles = new Set(GEO.meta.tiles.map(([a, b]) => tileKey(a, b)));
    try {
      const fb = globalThis.LOADGEO ? await globalThis.LOADGEO(GEO.rp + "far.bin") : await (await fetch(GEO.base + GEO.rp + "far.bin")).arrayBuffer();
      FAR = Object.assign({}, GEO.meta.far, { h: new Int16Array(fb) }); buildFar();
    } catch (e) { console.warn("3D far terrain", e); }
  }
  const fa0 = frameA(focusKm() * KM); ORG.x = Math.round(fa0.x); ORG.z = Math.round(fa0.z); if (farMesh) farMesh.position.set(-ORG.x, 0, -ORG.z);
  await step(35); layout(); buildSleepers(); buildMasts(); buildLandscape(); buildPower(); buildKmPosts(); await step(50); await loadTrainModels(); buildTrains(); buildStage2(); buildCrossings(); await step(60);
  SIM.ST.forEach((st, i) => {
    const lb = label(SIM.stName(st), 44, "#e6ebf5", "rgba(11,18,32,0.72)", st.big ? 2.0 : st.op ? 1.1 : 1.5);
    Object.assign(lb.userData, { st: i, x: st.k * KM, y: st.op ? 9 : st.big ? 20 : 12, z: -(outerZ(st.k, -1) + 14) }); scene.add(lb); stLabels.push(lb);
  });
  controls = new OrbitControls(camera, renderer.domElement);
  Object.assign(controls, { enableDamping: true, dampingFactor: 0.12, screenSpacePanning: false, minDistance: 6, maxDistance: 2500, maxPolarAngle: Math.PI * 0.495 });
  const fx = focusKm() * KM; W(fx, 2, 0, controls.target); camera.position.copy(W(fx - 60, 14, 38));
  renderer.domElement.addEventListener("pointerdown", e => { if (shot !== "free") { setShot("free"); controls.enabled = true; } if (e.button === 2 || e.shiftKey || e.ctrlKey || e.metaKey) userPan = true; });
  renderer.domElement.addEventListener("pointerup", () => { setTimeout(() => { userPan = false; }, 0); });
  renderer.domElement.addEventListener("contextmenu", e => e.preventDefault());
  let down = null;
  renderer.domElement.addEventListener("pointerdown", e => { down = [e.clientX, e.clientY]; });
  renderer.domElement.addEventListener("click", e => {
    if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
    const h = hit(e); if (!h) return;
    if (h.tr != null) { SIM.select("tr:" + h.tr); SIM.setFollow(h.tr); } else SIM.select(h.obj);
  });
  renderer.domElement.addEventListener("dblclick", e => { const h = hit(e); if (!h) return; if (h.tr != null) SIM.openCab(h.tr); else if (h.obj.startsWith("cam:")) cctv(+h.obj.slice(4)); else SIM.openObj(h.obj); });
  document.addEventListener("fullscreenchange", () => { labelCamBar(); resize(); });
  document.addEventListener("webkitfullscreenchange", () => { labelCamBar(); resize(); });
  renderer.domElement.addEventListener("keydown", e => {
    if ((e.key === "f" || e.key === "F") && shot !== "walk") { e.preventDefault(); toggleFull(); return; }
    if (e.key === "[" || e.key === "]" || e.key === "PageUp" || e.key === "PageDown") { e.preventDefault(); stepTrain(e.key === "]" || e.key === "PageDown" ? 1 : -1); return; }
    const step = { ArrowLeft: -0.2, ArrowRight: 0.2 }[e.key]; if (!step) return;
    e.preventDefault(); SIM.setFollow(null); SIM.V.k0 = Math.max(-SIM.V.w / 2, Math.min(SIM.LEN - SIM.V.w / 2, SIM.V.k0 + step)); SIM.viewChanged();
  });
  buildCamBar(); buildExtras(); buildCodes(); buildPeople(); buildDesk(); buildInteriors();
  /* after-effects where the browser has WebGL 2: a 4x multisampled frame, a soft glow (bloom) on lamps, lit windows and the
     sun's glints, then tone mapping; switched off by itself if the frame rate drops */
  if (renderer.capabilities.isWebGL2 && !globalThis.LOADGEO) try {
    const [{ EffectComposer }, { RenderPass }, { UnrealBloomPass }, { OutputPass }] = await Promise.all([import("three/addons/postprocessing/EffectComposer.js"), import("three/addons/postprocessing/RenderPass.js"), import("three/addons/postprocessing/UnrealBloomPass.js"), import("three/addons/postprocessing/OutputPass.js")]);
    const rt = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, samples: 4 });
    composer = new EffectComposer(renderer, rt); composer.addPass(new RenderPass(scene, camera));
    bloom = new UnrealBloomPass(new THREE.Vector2(256, 128), 0.3, 0.5, 0.9); composer.addPass(bloom); composer.addPass(new OutputPass());
  } catch (e) { console.warn("3D: no after-effects", e); composer = null; }
  QL = qSet === "auto" ? qAuto() : QK.indexOf(qSet) - 1; applyQ();
  new ResizeObserver(resize).observe(host); resize();
  { const fw = { x: fa0.x, z: fa0.z }, end = performance.now() + 15000;
    for (;;) {
      tilesNear(fw); chunks(focusKm());
      let all = 0, ready = 0; for (const [, t] of TILES) { all++; if (t.grp || t.failed) ready++; }
      if (hud) hud.textContent = t_("v3.load") + " " + Math.round(60 + 40 * (all ? ready / all : 1)) + "%";
      if (ready >= all || performance.now() > end) break;
      await new Promise(r => setTimeout(r, 0));
    } }
  I18N.onChange(() => { labelCamBar(); labelEnvBar(); for (const s of stLabels) { const st = SIM.ST[s.userData.st], n = label(SIM.stName(st), 44, "#e6ebf5", "rgba(11,18,32,0.72)", st.big ? 2.0 : st.op ? 1.1 : 1.5); s.material.map.dispose(); s.material.map = n.material.map; s.scale.copy(n.scale); } for (const [, s] of labels) s.userData.txt = ""; });
}

let building = null, built = false;
export async function show(v) {
  if (v && !renderer) { if (!building) building = build(); await building; built = true; }
  else if (building) await building;
  on = v; cancelAnimationFrame(raf);
  if (on) { resize(); lastFocus = null; raf = requestAnimationFrame(loop); }
}
/* for tests: the camera, the line frame and the focus */
export const ready = () => built;
export { cctv };
export function focus(uid) { SIM.select("tr:" + uid); SIM.setFollow(uid); setShot("chase"); }
export const debug = { pplPos: k => { const m = new THREE.Matrix4(), v = new THREE.Vector3(), o = []; for (let i = 0; i < Math.min(k, ppl.torso.count); i++) { ppl.torso.getMatrixAt(i, m); v.setFromMatrixPosition(m); o.push(v.toArray().map(a => +a.toFixed(1))); } return o; }, pplN: () => ppl ? ppl.torso.count : -1, pplAt: () => { if (!ppl) return null; for (const c of ppl.crowds.values()) if (c.list.length) return { x: c.list[c.list.length >> 1].x, z: c.P.edge, s: c.P.s, n: c.list.length }; return null; }, walkTo(d, look = 0, pitch = -0.08) { if (walk) Object.assign(walk, { d, look, pitch }); }, get walk() { return walk; }, setQ: k => { qSet = k; QL = k === "auto" ? qAuto() : QK.indexOf(k) - 1; applyQ(); labelEnvBar(); }, q: () => ({ set: qSet, QL, slow: Math.round(qSlow) }), setShot: k => setShot(k), setWeather: k => { WEA.kind = k; labelEnvBar(); }, get camera() { return camera; }, get controls() { return controls; }, W, focusKm, get chunks() { return CHUNKS; }, get tiles() { return TILES; } };
