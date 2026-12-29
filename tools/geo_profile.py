"""Step B: alignment in UTM 42N resampled every 10 m, station chainages, the formation profile from Copernicus GLO-30."""
import json, math, sys, glob, numpy as np, tifffile
from pyproj import Transformer
from scipy import ndimage
D = sys.argv[1]
A = json.load(open(D + "/route_a.json"))
FW = Transformer.from_crs(4326, 32642, always_xy=True); BW = Transformer.from_crs(32642, 4326, always_xy=True)
ll = np.array(A["path"]); E, N = FW.transform(ll[:, 0], ll[:, 1])
br = np.array(A["bridge"] + [False])
# drop repeated points, resample every 2 m, smooth (crossovers between the two main tracks make 4 m kinks), resample every 10 m
P = np.c_[E, N]; d = np.r_[0, np.cumsum(np.hypot(*np.diff(P, axis=0).T))]
keep = np.r_[True, np.diff(d) > 0.01]; P, d, br = P[keep], d[keep], br[keep]
s2 = np.arange(0, d[-1], 2.0)
x2 = np.interp(s2, d, P[:, 0]); z2 = np.interp(s2, d, P[:, 1]); b2 = np.interp(s2, d, br.astype(float)) > 0.5
x2 = ndimage.gaussian_filter1d(x2, 20, mode="nearest"); z2 = ndimage.gaussian_filter1d(z2, 20, mode="nearest")   # sigma 40 m
d2 = np.r_[0, np.cumsum(np.hypot(np.diff(x2), np.diff(z2)))]
S = np.arange(0, d2[-1], 10.0)
X = np.interp(S, d2, x2); Z = np.interp(S, d2, z2); BR = np.interp(S, d2, b2.astype(float)) > 0.5
# stations: project their snapped points onto the new line
sta = []
for ru, k, c in A["stations"]:
    sta.append([ru, k, round(float(np.interp(c, d, np.interp(d, d, d))) / 1000, 3)])
# chainage of the raw path maps to the smoothed one in proportion
ratio = d2[-1] / d[-1]
for s in sta: s[2] = round(s[2] * ratio, 2)
# DEM mosaic, lat 40..42, lon 67..70 at 1"
DEM = np.full((7200, 10800), np.nan, np.float32)
for f in glob.glob(D + "/dem/*.tif"):
    la = int(f.split("_N")[1][:2]); lo = int(f.split("_E0")[1][:2])
    a = tifffile.imread(f); r0 = (42 - (la + 1)) * 3600; c0 = (lo - 67) * 3600
    DEM[r0:r0 + 3600, c0:c0 + 3600] = a
# remove narrow tall things (tree rows, houses: the DEM is a surface model) by a grey opening over 5 px (~120 m)
fill = np.where(np.isnan(DEM), np.nanmean(DEM), DEM)
OPEN = ndimage.grey_opening(fill, size=(5, 5)).astype(np.float32)
OPEN[np.isnan(DEM)] = np.nan
np.save(D + "/dem_open.npy", OPEN)
def dem(lon, lat, A=OPEN):
    r = (42 - lat) * 3600 - 0.5; c = (lon - 67) * 3600 - 0.5
    return ndimage.map_coordinates(A, [r, c], order=1, mode="nearest")
lon, lat = BW.transform(X, Z); G = dem(lon, lat)
# formation: rolling median 300 m, then mean 600 m; bridges carried straight between their ends
H = ndimage.median_filter(G, 31, mode="nearest"); H = ndimage.uniform_filter1d(H, 61, mode="nearest")
i = 0
while i < len(BR):
    if BR[i]:
        j = i
        while j < len(BR) and BR[j]: j += 1
        a, b = max(i - 3, 0), min(j + 3, len(H) - 1); H[a:b + 1] = np.linspace(H[a], H[b], b - a + 1); i = j
    i += 1
H = ndimage.uniform_filter1d(H, 21, mode="nearest") + 0.6        # formation about 0.6 m above the natural ground
O = (float(X[0]), float(Z[0]))
out = np.c_[X - O[0], -(Z - O[1]), H].astype(np.float32)     # scene: x east, z south, y up
out.tofile(D + "/route.bin")
spans = []; i = 0
while i < len(BR):
    if BR[i]:
        j = i
        while j < len(BR) and BR[j]: j += 1
        spans.append([round(i * 0.01, 3), round(j * 0.01, 3)]); i = j
    i += 1
meta = {"utm": 32642, "origin": O, "step": 10, "n": len(S), "len_km": round(S[-1] / 1000, 3), "bridges": spans, "stations": sta,
        "hmin": float(H.min()), "hmax": float(H.max())}
json.dump(meta, open(D + "/meta1.json", "w"), ensure_ascii=False, indent=0)
print(meta["len_km"], "km", len(S), "pts; height", round(H.min()), "-", round(H.max()), "m; bridges", len(spans), spans[:12])
for s in sta: print(s)
# curvature check
hd = np.unwrap(np.arctan2(np.diff(Z), np.diff(X))); k = np.abs(np.diff(hd)) / 10
Rm = 1 / np.maximum(ndimage.uniform_filter1d(k, 30), 1e-9)
print("min radius (300 m window) m:", int(Rm.min()), "at km", round(Rm.argmin() * 0.01, 1))
