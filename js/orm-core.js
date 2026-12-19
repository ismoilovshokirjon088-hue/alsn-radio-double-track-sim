/* Pure helpers for the map simulation: OSM rail graph, shortest route, stations along the route, ALSN code.
   No DOM. Works in the browser (window.ORM) and in Node (module.exports) for tests. */
(function (root) {
  "use strict";
  const R = 6371.0088;   // km
  const rad = d => d * Math.PI / 180;

  function hav(a, b) {   // a, b = [lat, lon] -> km
    const dLa = rad(b[0] - a[0]), dLo = rad(b[1] - a[1]);
    const s = Math.sin(dLa / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLo / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
  }

  /* Overpass JSON (ways with nodes + geometry) -> adjacency graph */
  function buildGraph(elements) {
    const pos = new Map(), adj = new Map();
    const link = (a, b, d) => { if (!adj.has(a)) adj.set(a, []); adj.get(a).push([b, d]); };
    for (const e of elements) {
      if (e.type !== "way" || !e.nodes || !e.geometry || e.nodes.length !== e.geometry.length) continue;
      for (let i = 0; i < e.nodes.length; i++) {
        const g = e.geometry[i];
        if (g && !pos.has(e.nodes[i])) pos.set(e.nodes[i], [g.lat, g.lon]);
      }
      for (let i = 1; i < e.nodes.length; i++) {
        const a = e.nodes[i - 1], b = e.nodes[i];
        if (!pos.has(a) || !pos.has(b)) continue;
        const d = hav(pos.get(a), pos.get(b));
        link(a, b, d); link(b, a, d);
      }
    }
    return { pos, adj };
  }

  /* Join loose way ends that OSM did not connect (gaps up to maxKm) */
  function bridgeGaps(G, maxKm) {
    const ends = [];
    for (const [id, nb] of G.adj) if (nb.length === 1) ends.push(id);
    const cell = 0.004, grid = new Map(), key = (la, lo) => Math.floor(la / cell) + ":" + Math.floor(lo / cell);
    for (const id of G.adj.keys()) { const p = G.pos.get(id), k = key(p[0], p[1]); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(id); }
    let added = 0;
    for (const a of ends) {
      const p = G.pos.get(a), ci = Math.floor(p[0] / cell), cj = Math.floor(p[1] / cell);
      let best = null, bd = maxKm;
      for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) for (const b of grid.get((ci + di) + ":" + (cj + dj)) || []) {
        if (b === a || G.adj.get(a).some(x => x[0] === b)) continue;
        const d = hav(p, G.pos.get(b)); if (d < bd) { bd = d; best = b; }
      }
      if (best !== null) { G.adj.get(a).push([best, bd]); G.adj.get(best).push([a, bd]); added++; }
    }
    return added;
  }

  function nearestNode(G, p) {
    let best = null, bd = Infinity;
    for (const id of G.adj.keys()) { const d = hav(p, G.pos.get(id)); if (d < bd) { bd = d; best = id; } }
    return { id: best, km: bd };
  }

  /* Dijkstra with a binary heap -> list of [lat, lon] or null */
  function route(G, from, to) {
    const dist = new Map([[from, 0]]), prev = new Map(), heap = [[0, from]];
    const push = x => { heap.push(x); let i = heap.length - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    while (heap.length) {
      const [d, u] = pop();
      if (u === to) break;
      if (d > (dist.get(u) ?? Infinity)) continue;
      for (const [v, w] of G.adj.get(u) || []) { const nd = d + w; if (nd < (dist.get(v) ?? Infinity)) { dist.set(v, nd); prev.set(v, u); push([nd, v]); } }
    }
    if (!dist.has(to)) return null;
    const ids = [to]; while (ids[ids.length - 1] !== from) ids.push(prev.get(ids[ids.length - 1]));
    return ids.reverse().map(id => G.pos.get(id));
  }

  /* Drop points closer than minKm to the last kept one (keeps first and last) */
  function thin(pts, minKm) {
    const out = [pts[0]];
    for (let i = 1; i < pts.length - 1; i++) if (hav(out[out.length - 1], pts[i]) >= minKm) out.push(pts[i]);
    out.push(pts[pts.length - 1]);
    return out;
  }

  function chainage(pts) { const km = [0]; for (let i = 1; i < pts.length; i++) km.push(km[i - 1] + hav(pts[i - 1], pts[i])); return km; }

  /* point at distance s (km) along the route */
  function at(line, s) {
    const { pts, km } = line;
    if (s <= 0) return pts[0];
    if (s >= km[km.length - 1]) return pts[pts.length - 1];
    let lo = 0, hi = km.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (km[m] <= s) lo = m; else hi = m; }
    const f = (s - km[lo]) / ((km[hi] - km[lo]) || 1);
    return [pts[lo][0] + (pts[hi][0] - pts[lo][0]) * f, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * f];
  }

  /* project p onto the route -> { s: chainage km, d: distance km } (local flat approximation per segment) */
  function project(line, p) {
    const { pts, km } = line;
    let best = { s: 0, d: Infinity };
    const kx = 111.32 * Math.cos(rad(p[0])), ky = 110.57;
    for (let i = 1; i < pts.length; i++) {
      const ax = (pts[i - 1][1] - p[1]) * kx, ay = (pts[i - 1][0] - p[0]) * ky, bx = (pts[i][1] - p[1]) * kx, by = (pts[i][0] - p[0]) * ky;
      const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
      let t = L2 ? -(ax * dx + ay * dy) / L2 : 0; t = Math.max(0, Math.min(1, t));
      const x = ax + dx * t, y = ay + dy * t, d = Math.hypot(x, y);
      if (d < best.d) best = { s: km[i - 1] + (km[i] - km[i - 1]) * t, d };
    }
    return best;
  }

  /* stations near the route, ordered by chainage, one per name, at least minGap km apart */
  function stationsAlong(line, elements, maxKm, minGap) {
    const cand = [];
    for (const e of elements) {
      if (e.type !== "node" || !e.tags) continue;
      const kind = e.tags.railway; if (kind !== "station" && kind !== "halt") continue;
      const name = e.tags["name:ru"] || e.tags.name; if (!name) continue;
      const nm = { ru: name, uz: e.tags["name:uz"] || e.tags["name:uz-Latn"] || e.tags.name || name, en: e.tags["name:en"] || e.tags["name:uz-Latn"] || e.tags["name:uz"] || name };
      const pr = project(line, [e.lat, e.lon]);
      if (pr.d <= maxKm) cand.push({ name, nm, kind, lat: e.lat, lon: e.lon, s: pr.s });
    }
    cand.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "station" ? -1 : 1) || a.s - b.s);
    const out = [];
    for (const c of cand) if (!out.some(o => o.name === c.name || Math.abs(o.s - c.s) < minGap)) out.push(c);
    return out.sort((a, b) => a.s - b.s);
  }

  /* ALSN code for a train: dir = +1 moves to higher chainage. occ = Set of occupied block numbers on its track */
  function alsnCode(block, dir, occ, nb) {
    const n1 = block + dir, n2 = block + 2 * dir;
    if (n1 >= 0 && n1 < nb && occ.has(n1)) return "КЖ";
    if (n2 >= 0 && n2 < nb && occ.has(n2)) return "Ж";
    return "З";
  }

  /* station node whose name matches re, nearest to near (within maxKm) -> [lat, lon] or null */
  function findStation(elements, re, near, maxKm) {
    let best = null, bd = maxKm;
    for (const e of elements) {
      if (e.type !== "node" || !e.tags || e.tags.railway !== "station") continue;
      const names = [e.tags["name:ru"], e.tags.name, e.tags["name:uz"], e.tags["name:en"]].filter(Boolean).join(" ");
      if (!re.test(names)) continue;
      const d = hav(near, [e.lat, e.lon]); if (d < bd) { bd = d; best = [e.lat, e.lon]; }
    }
    return best;
  }

  /* whole pipeline: Overpass elements -> { pts, km, length, stations } */
  function buildLine(elements, from, to, opts = {}) {
    const G = buildGraph(elements);
    if (!G.adj.size) throw new Error("В ответе OSM нет путей");
    const a = nearestNode(G, from), b = nearestNode(G, to);
    let path = route(G, a.id, b.id);
    if (!path) { bridgeGaps(G, opts.gapKm ?? 0.25); path = route(G, a.id, b.id); }
    if (!path) throw new Error("Не удалось связать пути между конечными станциями");
    const pts = thin(path, opts.thinKm ?? 0.03), km = chainage(pts), line = { pts, km, length: km[km.length - 1] };
    line.stations = stationsAlong(line, elements, opts.stationKm ?? 0.6, opts.stationGap ?? 1.5);
    return line;
  }

  const api = { findStation, hav, buildGraph, bridgeGaps, nearestNode, route, thin, chainage, at, project, stationsAlong, alsnCode, buildLine };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.ORM = api;
})(typeof self !== "undefined" ? self : this);
