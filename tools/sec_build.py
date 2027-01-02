"""One section of the Uzbek network for the simulator: alignment from OpenRailRouting over the OSM rails, stations and
track count from OSM (via Overture Maps), formation profile and terrain from Copernicus GLO-30, map tiles as geo_tiles.py.
Usage: python3 sec_build.py <key> <work dir with Overture parquet files> <out dir>
env: NET (dir with rail_uz.parquet, stations_uz.json), DEMD (Copernicus tiles), ORR (OpenRailRouting url)."""
import json, math, sys, os, glob, re, io, base64, numpy as np, tifffile, requests, urllib.request as U
import pyarrow.parquet as pq, shapely
from shapely import ops, geometry as sg
from pyproj import Transformer
from scipy import ndimage
from PIL import Image
KEY, W, OUT = sys.argv[1:4]
CFG = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "sections.json")))[KEY]
NET = os.environ.get("NET", "/home/user/net"); DEMD = os.environ.get("DEMD", "/home/user/sec/dem"); ORR = os.environ.get("ORR", "http://localhost:8989")
os.makedirs(OUT + "/t", exist_ok=True)
# ---------- A. alignment ----------
op = U.build_opener(U.ProxyHandler({}))
q = ORR + "/route?profile=all_tracks&points_encoded=false&" + "&".join(f"point={a},{b}" for a, b in CFG["via"])
LL = np.array(json.load(op.open(q))["paths"][0]["points"]["coordinates"])
LON0 = round(float(LL[:, 0].mean()) * 2) / 2
PROJ = f"+proj=tmerc +lat_0=0 +lon_0={LON0} +k=0.9996 +x_0=500000 +y_0=0 +datum=WGS84 +units=m +no_defs"
FW = Transformer.from_crs(4326, PROJ, always_xy=True); BW = Transformer.from_crs(PROJ, 4326, always_xy=True)
E, N = FW.transform(LL[:, 0], LL[:, 1]); P = np.c_[E, N]
d = np.r_[0, np.cumsum(np.hypot(*np.diff(P, axis=0).T))]; keep = np.r_[True, np.diff(d) > 0.01]; P, d = P[keep], d[keep]
s2 = np.arange(0, d[-1], 2.0)
x2 = ndimage.gaussian_filter1d(np.interp(s2, d, P[:, 0]), 20, mode="nearest"); z2 = ndimage.gaussian_filter1d(np.interp(s2, d, P[:, 1]), 20, mode="nearest")
d2 = np.r_[0, np.cumsum(np.hypot(np.diff(x2), np.diff(z2)))]
S = np.arange(0, d2[-1], 10.0); X = np.interp(S, d2, x2); Z = np.interp(S, d2, z2)
LINE = sg.LineString(np.c_[X, Z]); LENM = LINE.length
print(KEY, "alignment", round(LENM / 1000, 2), "km, tmerc lon_0", LON0)
# OSM rails near the line (metric): bridges and the number of parallel tracks
rt = pq.read_table(NET + "/rail_uz.parquet").to_pylist() + (pq.read_table(NET + "/rail_near.parquet").to_pylist() if os.path.exists(NET + "/rail_near.parquet") else [])     # Uzbekistan and its neighbours near the border
lon0, lat0, lon1, lat1 = LL[:, 0].min() - .05, LL[:, 1].min() - .05, LL[:, 0].max() + .05, LL[:, 1].max() + .05
def flags(r, k): return set(v for f in (r.get(k) or []) for v in f["values"] if f["between"] is None)
def flag_parts(g, r, k, v):       # the parts of line g that carry flag v (a flag may cover only a share of the segment)
    out = []
    for f in (r.get(k) or []):
        if v not in f["values"]: continue
        if f["between"] is None: out.append(g)
        else: out.append(ops.substring(g, f["between"][0], f["between"][1], normalized=True))
    return out
rails, brs, tns = [], [], []
for r in rt:
    b = r["bbox"]
    if b["xmax"] < lon0 or b["xmin"] > lon1 or b["ymax"] < lat0 or b["ymin"] > lat1: continue
    fl = flags(r, "rail_flags")
    if fl & {"is_abandoned", "is_disused"}: continue
    g = ops.transform(lambda x, y, z=None: FW.transform(x, y), shapely.from_wkb(r["geometry"]))
    rails.append(g)
    brs += flag_parts(g, r, "rail_flags", "is_bridge"); tns += flag_parts(g, r, "rail_flags", "is_tunnel")
RAILS = shapely.union_all(rails); shapely.prepare(RAILS)
BRG = shapely.union_all(brs).buffer(8) if brs else sg.Polygon(); shapely.prepare(BRG)
BR = shapely.contains_xy(BRG, X, Z) if brs else np.zeros(len(X), bool)
TNG = shapely.union_all(tns).buffer(12) if tns else sg.Polygon(); shapely.prepare(TNG)
TN = shapely.contains_xy(TNG, X, Z) if tns else np.zeros(len(X), bool)
TN = ndimage.binary_closing(TN, np.ones(5)) if TN.any() else TN     # short gaps between tunnel ways are one tunnel
hd = np.arctan2(np.gradient(Z), np.gradient(X)); NX, NZ = -np.sin(hd), np.cos(hd)     # left normal
def ntracks(i, w):
    t = sg.LineString([(X[i] - NX[i] * w, Z[i] - NZ[i] * w), (X[i] + NX[i] * w, Z[i] + NZ[i] * w)])
    p = t.intersection(RAILS); return len(getattr(p, "geoms", [p])) if not p.is_empty else 0
SI = list(range(50, len(X) - 50, 20)); samp = [ntracks(i, 30) for i in SI]     # ±30 m: also a second track laid a little apart
TRACKS = int(np.median(samp)) if samp else 1
def single_share(ka, kb):     # share of transects between two chainages (km) that cross one track only
    v = [n == 1 for i, n in zip(SI, samp) if ka * 100 <= i <= kb * 100]; return float(np.mean(v)) if v else 0.0
print("main tracks (median of", len(samp), "transects ±30 m):", TRACKS, "share single", round(np.mean(np.array(samp) == 1), 2))
# ---------- stations ----------
TR = dict(zip("абвгдеёжзийклмнопрстуфхцчшщъыьэюяўқғҳҷӣӯәөүұің", ["a","b","v","g","d","e","yo","zh","z","i","y","k","l","m","n","o","p","r","s","t","u","f","kh","ts","ch","sh","shch","","y","","e","yu","ya","u","k","g","kh","j","i","u","a","o","u","u","i","ng"]))
def lat_ru(s):
    o = ""
    for c in s:
        lc = c.lower(); t = TR.get(lc, c)
        o += t.capitalize() if c != lc and t else t
    return o
EN = {"Джизак": "Jizzakh", "Ташкент-Пассажирский": "Tashkent-Passazhirsky", "Бухара-1": "Bukhara-1", "Карши": "Karshi", "Термез": "Termez", "Коканд": "Kokand", "Андижан-1": "Andijan-1", "Ургенч": "Urgench", "Хива": "Khiva", "Навои": "Navoi"}
UZ = dict(zip("абвгдеёжзийклмнопрстуфхцчшщъыьэюяўқғҳҷӣӯәөүұің", ["a","b","v","g","d","e","yo","j","z","i","y","k","l","m","n","o","p","r","s","t","u","f","x","s","ch","sh","sh","","i","","e","yu","ya","oʻ","q","gʻ","h","j","i","u","a","o","u","u","i","ng"]))
def uzl(t): return "".join((UZ.get(c.lower(), c).capitalize() if c != c.lower() else UZ.get(c, c)) for c in t)
sts = []
for s in json.load(open(NET + "/stations_uz.json")) + [dict(x, cls="railway_station") for x in (json.load(open(NET + "/stations_near.json")) if os.path.exists(NET + "/stations_near.json") else [])]:
    e, n = FW.transform(s["lon"], s["lat"]); pt = sg.Point(e, n)
    if LINE.distance(pt) > 400: continue
    k = LINE.project(pt) / 1000; ru = s["ru"] or s["name"] or ""; nm = s["name"] or s["ru"] or ""
    m = re.search(r"(?:Разъезд|No\.?)\s*№?\s*(\d+)", ru + " " + nm)
    if m: rec = {"ru": "Разъезд № " + m.group(1), "uz": m.group(1) + "-razyezd", "en": "Passing loop " + m.group(1)}
    elif ru in EN: rec = {"ru": ru, "uz": s["uz"] or nm, "en": EN[ru]}
    else: rec = {"ru": ru, "uz": s["uz"] or (nm if re.match(r"[A-Za-zʻʼ'‘’ -]+$", nm) else lat_ru(ru)), "en": lat_ru(ru) if re.search("[а-яА-Я]", ru) else nm}
    if re.search("[а-яА-ЯёЁ]", rec["uz"]): rec["uz"] = uzl(rec["uz"])
    rec.update(k=round(k, 2), cls=s["cls"], off=round(LINE.distance(pt)))
    if any(abs(o["k"] - rec["k"]) < 1.0 and o["ru"] == rec["ru"] for o in sts): continue
    sts.append(rec)
sts.sort(key=lambda r: r["k"])
if sts and sts[0]["k"] < 0.6: sts[0]["k"] = 0
if sts and LENM / 1000 - sts[-1]["k"] < 0.6: sts[-1]["k"] = round(LENM / 1000, 2)
# single-track stretches: between neighbouring stations (halts included) where most transects cross one track
SGL = []
for a, b in zip(sts, sts[1:]):
    if single_share(a["k"] + 0.4, b["k"] - 0.4) > 0.5: SGL.append([a["k"], b["k"]])
ST = []
for j, r in enumerate(sts):
    i = int(min(len(X) - 1, r["k"] * 100))
    yard = max(ntracks(max(0, min(len(X) - 1, i + o)), 60) for o in (-20, -10, 0, 10, 20))
    near_single = sum(1 for a, b in SGL if abs(a - r["k"]) < 1e-6 or abs(b - r["k"]) < 1e-6)
    nside = (1 if j > 0 else 0) + (1 if j < len(sts) - 1 else 0); mains = 1 if nside and near_single == nside else 2
    y = int(max(0, min(4, yard - mains))); halt = r["cls"] == "railway_halt" or y == 0
    st = {"k": r["k"], "ru": r["ru"], "uz": r["uz"], "en": r["en"], "esr": "—", "y": y}
    if halt: st["op"] = True
    if j in (0, len(sts) - 1) or y >= 3: st["big"] = True
    ST.append(st); print(f"  {r['k']:7.2f} {r['ru']:22s} {r['uz']:16s} {r['en']:18s} off {r['off']:4d} m  yard {yard} -> y {y}{' halt' if halt else ''}")
# ---------- B. profile ----------
tiles = []
for f in glob.glob(DEMD + "/*.tif"):
    la = int(re.search(r"_N(\d\d)_", f).group(1)); lo = int(re.search(r"_E(\d\d\d)_", f).group(1))
    if la + 1 < lat0 - .1 or la > lat1 + .1 or lo + 1 < lon0 - .1 or lo > lon1 + .1: continue
    tiles.append((la, lo, f))
LAT_T = max(t[0] for t in tiles) + 1; LON_L = min(t[1] for t in tiles)
nr = (LAT_T - min(t[0] for t in tiles)) * 3600; nc = (max(t[1] for t in tiles) + 1 - LON_L) * 3600
DEM = np.full((nr, nc), np.nan, np.float32)
for la, lo, f in tiles:
    a = tifffile.imread(f); r0 = (LAT_T - (la + 1)) * 3600; c0 = (lo - LON_L) * 3600
    if a.shape[1] != 3600: a = np.asarray(Image.fromarray(a).resize((3600, 3600), Image.BILINEAR))
    DEM[r0:r0 + 3600, c0:c0 + 3600] = a
fill = np.where(np.isnan(DEM), np.nanmean(DEM), DEM)
OPEN = ndimage.grey_opening(fill, size=(5, 5)).astype(np.float32); del fill, DEM
def dem(lon, lat):
    return ndimage.map_coordinates(OPEN, [(LAT_T - np.asarray(lat)) * 3600 - 0.5, (np.asarray(lon) - LON_L) * 3600 - 0.5], order=1, mode="nearest")
lon, lat = BW.transform(X, Z); G = dem(lon, lat)
H = ndimage.median_filter(G, 31, mode="nearest"); H = ndimage.uniform_filter1d(H, 61, mode="nearest")
# in a tunnel the line runs straight (in grade) between the portals, under the ground the surface model shows
i = 0
while i < len(TN):
    if TN[i]:
        j = i
        while j < len(TN) and TN[j]: j += 1
        a, b = max(i - 5, 0), min(j + 5, len(G) - 1); H[a:b + 1] = np.linspace(H[a], H[b], b - a + 1); i = j
    i += 1
i = 0
while i < len(BR):
    if BR[i]:
        j = i
        while j < len(BR) and BR[j]: j += 1
        a, b = max(i - 3, 0), min(j + 3, len(H) - 1); H[a:b + 1] = np.linspace(H[a], H[b], b - a + 1); i = j
    i += 1
H = ndimage.uniform_filter1d(H, 21, mode="nearest")
# a main line's formation has no short steep pitches the surface model shows over cuttings and fills: smooth where
# the 1 km mean grade is above 12 per mille, over 1.5 km
g1 = np.abs(np.gradient(ndimage.uniform_filter1d(H, 100))) / 10 * 1000
Hs = ndimage.uniform_filter1d(H, 151, mode="nearest"); wgt = np.clip((ndimage.maximum_filter1d(g1, 151) - 12) / 6, 0, 1)
H = H * (1 - wgt) + Hs * wgt + 0.6
O = (float(X[0]), float(Z[0]))
R = np.c_[X - O[0], -(Z - O[1]), H].astype(np.float32)
spans = []; i = 0
while i < len(BR):
    if BR[i]:
        j = i
        while j < len(BR) and BR[j]: j += 1
        spans.append([round(i * 0.01, 3), round(j * 0.01, 3)]); i = j
    i += 1
grade = np.abs(np.diff(ndimage.uniform_filter1d(H, 100))) / 10 * 1000
print("tunnels (km):", [[round(a), round(b)] for a, b in []] if not TN.any() else int(TN.sum()) / 100)
print("formation", round(H.min()), "-", round(H.max()), "m; max grade (1 km mean)", round(grade.max(), 1), "‰; bridges", len(spans))
# ---------- C. tiles ----------
line = sg.LineString(R[:, :2].astype(float)); TS = 4096
def to_scene(g): return ops.transform(lambda lo_, la_, z=None: (lambda e, n: (np.asarray(e) - O[0], -(np.asarray(n) - O[1])))(*FW.transform(lo_, la_)), g)
BUF = {"wide": line.buffer(2600), "mid": line.buffer(1500), "near": line.buffer(700), "rail": line.buffer(40)}
for b in BUF.values(): shapely.prepare(b)
def dem_xz(x, z):
    lo_, la_ = BW.transform(np.asarray(x) + O[0], O[1] - np.asarray(z)); return dem(lo_, la_)
x0, z0, x1, z1 = BUF["wide"].bounds; T = {}
for tx in range(math.floor(x0 / TS), math.floor(x1 / TS) + 1):
    for tz in range(math.floor(z0 / TS), math.floor(z1 / TS) + 1):
        if sg.box(tx * TS, tz * TS, (tx + 1) * TS, (tz + 1) * TS).intersects(BUF["wide"]): T[(tx, tz)] = {"x": tx, "z": tz, "f": {}}
for (tx, tz), t in T.items():
    gx = tx * TS + np.arange(129) * 32.0; gz = tz * TS + np.arange(129) * 32.0
    GX, GZ = np.meshgrid(gx, gz); t["h"] = base64.b64encode(np.round(dem_xz(GX.ravel(), GZ.ravel()).reshape(129, 129) * 10).astype("<i2").tobytes()).decode()
print(len(T), "tiles")
def qq(c, tx, tz): return [int(round((c[0] - tx * TS) * 10)), int(round((c[1] - tz * TS) * 10))]
def add(tx, tz, kind, cls, g, extra=None):
    if g.is_empty: return
    out = T[(tx, tz)]["f"].setdefault(kind, [])
    for p in getattr(g, "geoms", [g]):
        if p.geom_type == "LineString":
            if p.length >= 1: out.append([cls, sum((qq(c, tx, tz) for c in p.coords), [])] + ([extra] if extra is not None else []))
        elif p.geom_type == "Polygon":
            if p.area >= 4: out.append([cls, [sum((qq(c, tx, tz) for c in p.exterior.coords[:-1]), [])] + [sum((qq(c, tx, tz) for c in r.coords[:-1]), []) for r in p.interiors]] + ([extra] if extra is not None else []))
        elif p.geom_type == "Point": out.append([cls, qq(p.coords[0], tx, tz)] + ([extra] if extra is not None else []))
        elif p.geom_type in ("MultiLineString", "MultiPolygon", "GeometryCollection"): add(tx, tz, kind, cls, p, extra)
ONLY = os.environ.get("ONLY") == "sec"      # only section.js (stations, tracks, crossings): no tiles
def place(kind, cls, g, buf, simp=0.0, extra=None, scene=False):
    if ONLY: return
    if not scene: g = to_scene(g)
    if simp: g = g.simplify(simp)
    if not BUF[buf].intersects(g): return
    g = g.intersection(BUF[buf])
    if g.is_empty: return
    bx0, bz0, bx1, bz1 = g.bounds
    for tx in range(math.floor(bx0 / TS), math.floor(bx1 / TS) + 1):
        for tz in range(math.floor(bz0 / TS), math.floor(bz1 / TS) + 1):
            if (tx, tz) in T:
                c = g.intersection(sg.box(tx * TS, tz * TS, (tx + 1) * TS, (tz + 1) * TS))
                if not c.is_empty: add(tx, tz, kind, cls, c, extra)
ROAD = {"motorway": "m", "trunk": "t", "primary": "p", "secondary": "s", "tertiary": "e", "unclassified": "u", "residential": "r", "living_street": "l", "service": "v", "track": "k"}
xs = []
for r in pq.read_table(W + "/seg.parquet").to_pylist():
    g = shapely.from_wkb(r["geometry"])
    if r["subtype"] == "road" and r["class"] in ROAD:
        c = ROAD[r["class"]]; fl = flags(r, "road_flags")
        if "is_tunnel" in fl: continue
        place("road", c, g, "wide" if c in "mtpse" else "mid" if c in "url" else "near", 0.5, 1 if "is_bridge" in fl else 0)
        if c in "mtpseurlvk" and not ({"is_bridge", "is_tunnel"} & fl):
            gs = to_scene(g)
            if BUF["rail"].intersects(gs):
                p = gs.intersection(line)
                for pt in getattr(p, "geoms", [p]):
                    if pt.geom_type == "Point": xs.append([round(line.project(pt) / 1000, 3), c, (r["names"] or {}).get("primary")])
    elif r["subtype"] == "rail" and r["class"] in ("standard_gauge", "unknown", "narrow_gauge"):
        fl = flags(r, "rail_flags")
        if fl & {"is_abandoned", "is_disused", "is_tunnel"}: continue
        gs = to_scene(g)
        if gs.within(BUF["rail"].buffer(10)): continue
        gs = gs.difference(BUF["rail"])
        if not gs.is_empty: place("rail", "b" if "is_bridge" in fl else "r", gs, "mid", 0.5, scene=True)
xs.sort(); print("roads done; level crossings at grade:", len(xs))
if ONLY:
    XG = []
    for km, c, nm in sorted(xs):
        if c not in "mtpseur" or any(a - 0.03 <= km <= b + 0.03 for a, b in spans): continue
        if XG and km - XG[-1][0] < 0.08: continue
        XG.append([km, c, nm])
    sec = json.loads(open(OUT + "/section.js").read().split("=", 1)[1].strip().rstrip(";"))
    sec.update(tracks=TRACKS, single=SGL, st=ST, xg=XG, len=round(LENM / 1000, 2))
    open(OUT + "/section.js", "w").write("/* generated by tools/sec_build.py: OSM data via Overture Maps (ODbL), OpenRailRouting, Copernicus GLO-30 */\nwindow.SEC = " + json.dumps(sec, ensure_ascii=False) + ";\n")
    print("done (section only)", KEY, sec["len"], "km,", len(ST), "stations,", len(XG), "crossings, single stretches", len(SGL), "km", round(sum(b - a for a, b in SGL), 1)); sys.exit(0)
WAT = {"river": "R", "canal": "C", "stream": "S", "ditch": "D", "drain": "D"}
for r in pq.read_table(W + "/water.parquet").to_pylist():
    g = shapely.from_wkb(r["geometry"]); c = r["class"]
    if g.geom_type in ("LineString", "MultiLineString"):
        if c in WAT: place("wl", WAT[c], g, "wide" if c in ("river", "canal") else "mid", 0.5)
    elif g.geom_type in ("Polygon", "MultiPolygon") and c not in ("swimming_pool", "reflecting_pool", "fountain"): place("wa", "w", g, "wide", 1.0)
LU = {"farmland": "f", "orchard": "o", "vineyard": "o", "residential": "r", "industrial": "i", "commercial": "c", "retail": "c", "cemetery": "y", "grass": "g", "meadow": "g",
      "park": "g", "allotments": "a", "farmyard": "y2", "greenhouse_horticulture": "h", "railway": "x", "construction": "i", "school": "c", "hospital": "c"}
for r in pq.read_table(W + "/land_use.parquet").to_pylist():
    c = LU.get(r["class"]); g = shapely.from_wkb(r["geometry"])
    if c and g.geom_type in ("Polygon", "MultiPolygon"): place("lu", c, g, "wide", 2.0)
LA = {"wood": "W", "forest": "W", "scrub": "B", "shrub": "B", "heath": "B", "wetland": "M", "grassland": "G", "sand": "Y", "beach": "Y"}
for r in pq.read_table(W + "/land.parquet").to_pylist():
    g = shapely.from_wkb(r["geometry"]); c = r["class"]
    if c == "tree_row": place("tr", "t", g, "mid", 0.5)
    elif c == "tree" and g.geom_type == "Point": place("tp", "t", g, "mid")
    elif c in LA and g.geom_type in ("Polygon", "MultiPolygon"): place("la", LA[c], g, "wide", 2.0)
for r in pq.read_table(W + "/infrastructure.parquet").to_pylist():
    c = r["class"]
    if c not in ("power_tower", "power_pole", "power_line"): continue
    g = shapely.from_wkb(r["geometry"])
    if c == "power_line": place("pl", "l", g, "wide", 1.0)
    else: place("pt", "T" if c == "power_tower" else "P", g, "wide")
print("water, land, power done")
B = pq.read_table(W + "/bld.parquet", columns=["geometry", "height", "num_floors", "class", "bbox"])
bb = B.column("bbox").combine_chunks()
e, n = FW.transform(bb.field("xmin").to_numpy(zero_copy_only=False), bb.field("ymin").to_numpy(zero_copy_only=False))
idx = np.nonzero(shapely.contains_xy(BUF["near"].buffer(60), e - O[0], -(n - O[1])))[0]; print("buildings near the line:", len(idx))
geo = B.column("geometry").to_pylist(); hh = B.column("height").to_pylist(); fl_ = B.column("num_floors").to_pylist(); cl = B.column("class").to_pylist()
for i in idx:
    h = hh[i] or ((fl_[i] or 0) * 3.1 + 1.0 if fl_[i] else 0)
    place("bd", cl[i] or "", shapely.from_wkb(geo[i]), "near", 0.4, round(h, 1))
import gzip      # tiles gzip-compressed, served as plain bytes (.jz) and unpacked in the browser
for k, t in T.items(): open(f"{OUT}/t/{k[0]}_{k[1]}.jz", "wb").write(gzip.compress(json.dumps(t, separators=(",", ":")).encode(), 9, mtime=0))
for f in glob.glob(OUT + "/t/*.json"): os.remove(f)
print("tiles written", round(sum(os.path.getsize(f"{OUT}/t/{k[0]}_{k[1]}.jz") for k in T) / 1e6, 1), "MB")
# far terrain from Terrarium z8 on a 640 m grid, 75 km around the line
Z8 = 8
def tx_(lo_): return (lo_ + 180) / 360 * 2 ** Z8
def ty_(la_): r = math.radians(la_); return (1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * 2 ** Z8
FS = 640; fx0, fz0, fx1, fz1 = line.buffer(75000).bounds
gx = np.arange(fx0, fx1, FS); gz = np.arange(fz0, fz1, FS); GX, GZ = np.meshgrid(gx, gz)
flon, flat = BW.transform(GX.ravel() + O[0], O[1] - GZ.ravel())
X0, X1, Y0, Y1 = int(tx_(flon.min())), int(tx_(flon.max())), int(ty_(flat.max())), int(ty_(flat.min()))
mos = np.zeros(((Y1 - Y0 + 1) * 256, (X1 - X0 + 1) * 256), np.float32)
for ty in range(Y0, Y1 + 1):
    for tx in range(X0, X1 + 1):
        im = np.asarray(Image.open(io.BytesIO(requests.get(f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z8}/{tx}/{ty}.png", timeout=60).content)).convert("RGB")).astype(np.float32)
        mos[(ty - Y0) * 256:(ty - Y0 + 1) * 256, (tx - X0) * 256:(tx - X0 + 1) * 256] = im[..., 0] * 256 + im[..., 1] + im[..., 2] / 256 - 32768
px = (np.array([tx_(v) for v in flon]) - X0) * 256 - 0.5; py = (np.array([ty_(v) for v in flat]) - Y0) * 256 - 0.5
HF = ndimage.map_coordinates(mos, [py, px], order=1, mode="nearest").reshape(GZ.shape)
np.round(HF).astype("<i2").tofile(OUT + "/far.bin")
R.astype("<f4").tofile(OUT + "/route.bin")
tunnels = []; i = 0
while i < len(TN):
    if TN[i]:
        j = i
        while j < len(TN) and TN[j]: j += 1
        if j - i >= 5: tunnels.append([round(i * 0.01, 3), round(j * 0.01, 3)])
        i = j
    i += 1
meta = {"key": KEY, "proj": PROJ, "origin": O, "step": 10, "n": len(R), "len_km": round(LENM / 1000, 3), "bridges": spans, "tunnels": tunnels,
        "stations": [[s["ru"], s["k"], s["k"]] for s in ST], "hmin": float(H.min()), "hmax": float(H.max()), "tile": TS,
        "tiles": sorted([list(k) for k in T]), "tz": 1, "far": {"x0": float(gx[0]), "z0": float(gz[0]), "step": FS, "nx": len(gx), "nz": len(gz)},
        "attribution": "© OpenStreetMap contributors (ODbL), via Overture Maps 2026-12-16; route: OpenRailRouting (GraphHopper) over the OSM rails; terrain: Copernicus DEM GLO-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA; far terrain: Mapzen/Tilezen terrain tiles (SRTM, GMTED2010)"}
json.dump(meta, open(OUT + "/meta.json", "w"), ensure_ascii=False, separators=(",", ":"))
# level crossings for the simulator: public roads only (not service roads or field tracks), not under a rail bridge,
# the two carriageways of one road taken as one crossing
XG = []
for km, c, nm in xs:
    if c not in "mtpseur" or any(a - 0.03 <= km <= b + 0.03 for a, b in spans): continue
    if XG and km - XG[-1][0] < 0.08: continue
    XG.append([km, c, nm])
sec = {"key": KEY, "name": {k: CFG[k] for k in ("ru", "uz", "en")}, "len": round(LENM / 1000, 2), "tracks": TRACKS, "single": SGL, "st": ST,
       "xg": XG, "types": CFG.get("types"), "grade": round(float(grade.max()), 1)}
open(OUT + "/section.js", "w").write("/* generated by tools/sec_build.py: OSM data via Overture Maps (ODbL), OpenRailRouting, Copernicus GLO-30 */\nwindow.SEC = " + json.dumps(sec, ensure_ascii=False) + ";\n")
print("done", KEY, sec["len"], "km,", len(ST), "stations,", len(XG), "crossings, tracks", TRACKS, "single stretches", len(SGL), "km", round(sum(b - a for a, b in SGL), 1))
