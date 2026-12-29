"""Step A: the real alignment. Rail graph from Overture transportation segments (OSM rail, abandoned/disused left out),
shortest path through every station of the simulator's line in order, station chainages."""
import pyarrow.parquet as pq, shapely, numpy as np, networkx as nx, math, json, sys, re
D = sys.argv[1]
R = 6371008.8
def dist(a, b):
    la = math.radians((a[1] + b[1]) / 2); return R * math.hypot(math.radians(b[0] - a[0]) * math.cos(la), math.radians(b[1] - a[1]))
seg = pq.read_table(D + "/seg.parquet").to_pylist()
G = nx.Graph()
for r in seg:
    if r["subtype"] != "rail" or r["class"] not in ("standard_gauge", "unknown"): continue
    fl = r["rail_flags"] or []
    if any(f["between"] is None and set(f["values"]) & {"is_abandoned", "is_disused"} for f in fl): continue
    br = [tuple(f["between"] or (0, 1)) for f in fl if "is_bridge" in f["values"]]
    g = shapely.from_wkb(r["geometry"]); cs = list(g.coords); L = sum(dist(a, b) for a, b in zip(cs, cs[1:])) or 1; c = 0
    for p, q in zip(cs, cs[1:]):
        d = dist(p, q); f0, f1 = c / L, (c + d) / L; c += d
        bridge = any(a <= (f0 + f1) / 2 <= b for a, b in br)
        G.add_edge((round(p[0], 7), round(p[1], 7)), (round(q[0], 7), round(q[1], 7)), w=d, br=bridge)
NL = list(G.nodes()); N = np.array(NL)
def near(lon, lat):
    d = np.hypot((N[:, 0] - lon) * math.cos(math.radians(lat)), N[:, 1] - lat); i = d.argmin(); return NL[i], d[i] * 111000
inf = pq.read_table(D + "/infrastructure.parquet").to_pylist()
def key(s): return re.sub(r"[^a-zа-я0-9]", "", s.lower().replace("ʻ", "").replace("'", "").replace("’", ""))
stn = {}
for x in inf:
    if x["class"] not in ("railway_station", "railway_halt"): continue
    n = x["names"] or {}; c = dict(n.get("common") or [])
    g = shapely.from_wkb(x["geometry"]).centroid
    for s in (n.get("primary"), c.get("ru"), c.get("uz")):
        if s: stn.setdefault(key(s), []).append((g.x, g.y))
# the simulator's station table (ru names), read from index.html
html = open(sys.argv[2], encoding="utf-8").read()
ST = [(float(k), ru, uz) for k, ru, uz in re.findall(r'\{ k: ([\d.]+), ru: "([^"]+)", uz: "([^"]+)"', html)]
ALIAS = {"Ташкент-Пассажирский": "Ташкент-Пассажирский", "Янгиер-Новый": "Янгиер-Новый", "Разъезд № 6": "Разъезд №6", "Разъезд № 9": "Разъезд №9", "Реф-депо": "Реф. Депо",
         "Шуризак": "Шурузяк", "Улгуржи": "Ulgurji", "Робот": "Работ", "Узбекистан": "Узбекистан"}
pts = []
for k, ru, uz in ST:
    cand = (stn.get(key(ALIAS.get(ru, ru))) or []) + (stn.get(key(uz)) or [])
    if not cand: print("no coords:", ru, uz); continue
    prev = pts[-1][2] if pts else cand[0]
    p = min(cand, key=lambda c: dist(c, prev))
    pts.append((k, ru, p))
MAJOR = {"Ташкент-Пассажирский", "Ташкент-Южный", "Янгиюль", "Чиназ", "Сырдарья", "Гулистан", "Янгиер-Новый", "Робот", "Даштабад", "Джизак"}
path = []
for k, ru, p in pts:
    if ru not in MAJOR: continue
    s, d0 = near(*p)
    if not path: path = [s]; continue
    path += nx.shortest_path(G, path[-1], s, weight="w")[1:]
P = np.array(path); cum = np.r_[0, np.cumsum([dist(a, b) for a, b in zip(path, path[1:])])]
ch = {}
for k, ru, p in pts:      # each station: the nearest point of the path, searched forward from the previous station
    lo = ch[list(ch)[-1]][3] if ch else 0
    dd = np.hypot((P[lo:, 0] - p[0]) * math.cos(math.radians(p[1])), P[lo:, 1] - p[1]) * 111000
    i = lo + int(dd.argmin()); ch[ru] = (k, cum[i], round(dd.min()), i)
for ru, (k, c, d0, i) in ch.items(): print(f"{ru:24s} sim {k:6.1f}  real {c/1000:7.2f}  off {d0} m")
br = [G.edges[a, b]["br"] for a, b in zip(path, path[1:])]
json.dump({"path": path, "bridge": br, "stations": [[ru, k, c] for ru, (k, c, d0, i) in ch.items()]}, open(D + "/route_a.json", "w"))
