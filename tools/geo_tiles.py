"""Step C: terrain and map features in 4096 m tiles along the line, a coarse far terrain, real level crossings.
Inputs: Overture (OSM-derived) parquet files, Copernicus GLO-30 (opened), Terrarium tiles for the far terrain."""
import json, math, sys, os, io, base64, numpy as np, requests
import pyarrow.parquet as pq, shapely
from shapely import ops, geometry as sg
from pyproj import Transformer
from scipy import ndimage
from PIL import Image
D, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT + "/t", exist_ok=True)
meta = json.load(open(D + "/meta1.json")); O = meta["origin"]
FW = Transformer.from_crs(4326, 32642, always_xy=True); BW = Transformer.from_crs(32642, 4326, always_xy=True)
R = np.fromfile(D + "/route.bin", np.float32).reshape(-1, 3)
line = sg.LineString(R[:, :2].astype(float))
TS = 4096
def to_scene(g):
    return ops.transform(lambda lon, lat, z=None: (lambda e, n: (np.asarray(e) - O[0], -(np.asarray(n) - O[1])))(*FW.transform(lon, lat)), g)
BUF = {"wide": line.buffer(2600), "mid": line.buffer(1500), "near": line.buffer(700), "rail": line.buffer(40)}
OPEN = np.load(D + "/dem_open.npy")
def dem_xz(x, z):
    lon, lat = BW.transform(np.asarray(x) + O[0], O[1] - np.asarray(z))
    r = (42 - lat) * 3600 - 0.5; c = (lon - 67) * 3600 - 0.5
    return ndimage.map_coordinates(np.nan_to_num(OPEN, nan=300), [r, c], order=1, mode="nearest")
# tiles touching the wide buffer
x0, z0, x1, z1 = BUF["wide"].bounds
tiles = []
for tx in range(math.floor(x0 / TS), math.floor(x1 / TS) + 1):
    for tz in range(math.floor(z0 / TS), math.floor(z1 / TS) + 1):
        b = sg.box(tx * TS, tz * TS, (tx + 1) * TS, (tz + 1) * TS)
        if b.intersects(BUF["wide"]): tiles.append((tx, tz, b))
print(len(tiles), "tiles")
T = {(tx, tz): {"x": tx, "z": tz, "f": {}} for tx, tz, b in tiles}
# terrain: 129 x 129 samples (32 m), decimetres
for tx, tz, b in tiles:
    gx = tx * TS + np.arange(129) * 32.0; gz = tz * TS + np.arange(129) * 32.0
    X, Z = np.meshgrid(gx, gz); H = dem_xz(X.ravel(), Z.ravel()).reshape(129, 129)
    T[(tx, tz)]["h"] = base64.b64encode(np.round(H * 10).astype("<i2").tobytes()).decode()
# features
def q(c, tx, tz): return [int(round((c[0] - tx * TS) * 10)), int(round((c[1] - tz * TS) * 10))]
def add(tx, tz, kind, cls, g, extra=None):
    if g.is_empty: return
    out = T[(tx, tz)]["f"].setdefault(kind, [])
    gs = getattr(g, "geoms", [g])
    for p in gs:
        if p.geom_type == "LineString":
            if p.length < 1: continue
            out.append([cls, sum((q(c, tx, tz) for c in p.coords), [])] + ([extra] if extra is not None else []))
        elif p.geom_type == "Polygon":
            if p.area < 4: continue
            rings = [sum((q(c, tx, tz) for c in p.exterior.coords[:-1]), [])] + [sum((q(c, tx, tz) for c in r.coords[:-1]), []) for r in p.interiors]
            out.append([cls, rings] + ([extra] if extra is not None else []))
        elif p.geom_type == "Point":
            out.append([cls, q(p.coords[0], tx, tz)] + ([extra] if extra is not None else []))
        elif p.geom_type in ("MultiLineString", "MultiPolygon", "GeometryCollection"):
            add(tx, tz, kind, cls, p, extra)
def place(kind, cls, g, buf, simp=0.0, extra=None):
    g = to_scene(g)
    if simp: g = g.simplify(simp)
    if not g.intersects(BUF[buf]): return
    g = g.intersection(BUF[buf])
    if g.is_empty: return
    bx0, bz0, bx1, bz1 = g.bounds
    for tx in range(math.floor(bx0 / TS), math.floor(bx1 / TS) + 1):
        for tz in range(math.floor(bz0 / TS), math.floor(bz1 / TS) + 1):
            if (tx, tz) not in T: continue
            c = g.intersection(sg.box(tx * TS, tz * TS, (tx + 1) * TS, (tz + 1) * TS))
            if not c.is_empty: add(tx, tz, kind, cls, c, extra)
ROAD = {"motorway": "m", "trunk": "t", "primary": "p", "secondary": "s", "tertiary": "e", "unclassified": "u", "residential": "r", "living_street": "l", "service": "v", "track": "k"}
seg = pq.read_table(D + "/seg.parquet").to_pylist()
xs = []                     # real level crossings: roads that meet the main line at grade
for r in seg:
    g = shapely.from_wkb(r["geometry"])
    if r["subtype"] == "road" and r["class"] in ROAD:
        c = ROAD[r["class"]]; fl = set(v for f in (r["road_flags"] or []) for v in f["values"] if f["between"] is None)
        if "is_tunnel" in fl: continue
        buf = "wide" if c in "mtpse" else "mid" if c in "url" else "near"
        place("road", c, g, buf, 0.5, 1 if "is_bridge" in fl else 0)
        if c in "mtpseurlvk" and not ({"is_bridge", "is_tunnel"} & fl):
            gs = to_scene(g)
            if gs.intersects(BUF["rail"]):
                p = gs.intersection(line)
                for pt in getattr(p, "geoms", [p]):
                    if pt.geom_type == "Point": xs.append([round(line.project(pt) / 1000, 3), c, (r["names"] or {}).get("primary")])
    elif r["subtype"] == "rail" and r["class"] in ("standard_gauge", "unknown", "narrow_gauge"):
        fl = set(v for f in (r["rail_flags"] or []) for v in f["values"] if f["between"] is None)
        if fl & {"is_abandoned", "is_disused", "is_tunnel"}: continue
        gs = to_scene(g)
        if gs.within(BUF["rail"].buffer(10)): continue          # the main line itself: the simulator draws it
        gs = gs.difference(BUF["rail"])
        if not gs.is_empty: place("rail", "b" if "is_bridge" in fl else "r", ops.transform(lambda x, z: BW.transform(np.asarray(x) + O[0], O[1] - np.asarray(z)), gs), "mid", 0.5)
xs.sort(); json.dump(xs, open(D + "/crossings_real.json", "w"), ensure_ascii=False)
print("roads done; level crossings found:", len(xs))
WAT = {"river": "R", "canal": "C", "stream": "S", "ditch": "D", "drain": "D"}
for r in pq.read_table(D + "/water.parquet").to_pylist():
    g = shapely.from_wkb(r["geometry"]); c = r["class"]
    if g.geom_type in ("LineString", "MultiLineString"):
        if c in WAT: place("wl", WAT[c], g, "wide" if c in ("river", "canal") else "mid", 0.5)
    elif g.geom_type in ("Polygon", "MultiPolygon") and c not in ("swimming_pool", "reflecting_pool", "fountain"):
        place("wa", "w", g, "wide", 1.0)
LU = {"farmland": "f", "orchard": "o", "vineyard": "o", "residential": "r", "industrial": "i", "commercial": "c", "retail": "c", "cemetery": "y", "grass": "g", "meadow": "g",
      "park": "g", "allotments": "a", "farmyard": "y2", "greenhouse_horticulture": "h", "railway": "x", "construction": "i", "school": "c", "hospital": "c"}
for r in pq.read_table(D + "/land_use.parquet").to_pylist():
    c = LU.get(r["class"])
    if not c: continue
    g = shapely.from_wkb(r["geometry"])
    if g.geom_type in ("Polygon", "MultiPolygon"): place("lu", c, g, "wide", 2.0)
LA = {"wood": "W", "forest": "W", "scrub": "B", "shrub": "B", "heath": "B", "wetland": "M", "grassland": "G", "sand": "Y", "beach": "Y"}
for r in pq.read_table(D + "/land.parquet").to_pylist():
    g = shapely.from_wkb(r["geometry"]); c = r["class"]
    if c == "tree_row": place("tr", "t", g, "mid", 0.5)
    elif c == "tree" and g.geom_type == "Point": place("tp", "t", g, "mid")
    elif c in LA and g.geom_type in ("Polygon", "MultiPolygon"): place("la", LA[c], g, "wide", 2.0)
for r in pq.read_table(D + "/infrastructure.parquet").to_pylist():
    c = r["class"]
    if c not in ("power_tower", "power_pole", "power_line"): continue
    g = shapely.from_wkb(r["geometry"])
    if c == "power_line": place("pl", "l", g, "wide", 1.0)
    else: place("pt", "T" if c == "power_tower" else "P", g, "wide")
print("water, land, power done")
B = pq.read_table(D + "/bld.parquet", columns=["geometry", "height", "num_floors", "class", "bbox"])
bb = B.column("bbox").combine_chunks()
xmin = bb.field("xmin").to_numpy(zero_copy_only=False); ymin = bb.field("ymin").to_numpy(zero_copy_only=False)
e, n = FW.transform(xmin, ymin); sx, sz = e - O[0], -(n - O[1])
near = shapely.contains_xy(BUF["near"].buffer(60), sx, sz)
idx = np.nonzero(near)[0]; print("buildings near the line:", len(idx))
geo = B.column("geometry").to_pylist(); hh = B.column("height").to_pylist(); fl = B.column("num_floors").to_pylist(); cl = B.column("class").to_pylist()
for i in idx:
    g = shapely.from_wkb(geo[i]); h = hh[i] or ((fl[i] or 0) * 3.1 + 1.0 if fl[i] else 0)
    place("bd", cl[i] or "", g, "near", 0.4, round(h, 1))
for k, t in T.items():
    json.dump(t, open(f"{OUT}/t/{k[0]}_{k[1]}.json", "w"), separators=(",", ":"))
tot = sum(os.path.getsize(f"{OUT}/t/{k[0]}_{k[1]}.json") for k in T); print("tiles written", len(T), round(tot / 1e6, 1), "MB")
# far terrain: Terrarium z8 (SRTM/GMTED-based), resampled to a 640 m grid around the line
Z8 = 8; lon0, lon1, lat0, lat1 = 66.4, 71.0, 38.9, 42.4
def tx_(lon): return (lon + 180) / 360 * 2 ** Z8
def ty_(lat): r = math.radians(lat); return (1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * 2 ** Z8
X0, X1, Y0, Y1 = int(tx_(lon0)), int(tx_(lon1)), int(ty_(lat1)), int(ty_(lat0))
mos = np.zeros(((Y1 - Y0 + 1) * 256, (X1 - X0 + 1) * 256), np.float32)
for ty in range(Y0, Y1 + 1):
    for tx in range(X0, X1 + 1):
        im = np.asarray(Image.open(io.BytesIO(requests.get(f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z8}/{tx}/{ty}.png", timeout=60).content)).convert("RGB")).astype(np.float32)
        mos[(ty - Y0) * 256:(ty - Y0 + 1) * 256, (tx - X0) * 256:(tx - X0 + 1) * 256] = im[..., 0] * 256 + im[..., 1] + im[..., 2] / 256 - 32768
FS = 640; fx0, fz0, fx1, fz1 = (v for v in line.buffer(75000).bounds)
gx = np.arange(fx0, fx1, FS); gz = np.arange(fz0, fz1, FS); GX, GZ = np.meshgrid(gx, gz)
lon, lat = BW.transform(GX.ravel() + O[0], O[1] - GZ.ravel())
px = (np.array([tx_(v) for v in lon]) - X0) * 256 - 0.5
py = (np.array([ty_(v) for v in lat]) - Y0) * 256 - 0.5
HF = ndimage.map_coordinates(mos, [py, px], order=1, mode="nearest").reshape(GZ.shape)
np.round(HF).astype("<i2").tofile(OUT + "/far.bin")
far = {"x0": float(gx[0]), "z0": float(gz[0]), "step": FS, "nx": len(gx), "nz": len(gz)}
print("far grid", far, round(HF.min()), round(HF.max()))
R.astype("<f4").tofile(OUT + "/route.bin")
meta.update({"tile": TS, "tiles": sorted([list(k) for k in T]), "far": far,
             "attribution": "© OpenStreetMap contributors (ODbL), via Overture Maps 2026-12-16; terrain: Copernicus DEM GLO-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA; far terrain: Mapzen/Tilezen terrain tiles (SRTM, GMTED2010)"})
json.dump(meta, open(OUT + "/meta.json", "w"), ensure_ascii=False, separators=(",", ":"))
