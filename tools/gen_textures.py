"""Procedural, tiling textures for the 3D view (js/sim3d.js): ballast gravel, steppe soil, concrete.
Made here from noise, so they carry no third-party licence. Run: python3 tools/gen_textures.py  (writes tex/*.jpg)."""
import numpy as np
from PIL import Image

rng = np.random.default_rng(7)

def fft_noise(n, beta, seed):
    """Periodic 2D noise with a 1/f^beta spectrum, scaled to 0..1."""
    r = np.random.default_rng(seed)
    f = np.fft.fftfreq(n)
    fx, fy = np.meshgrid(f, f)
    k = np.sqrt(fx ** 2 + fy ** 2); k[0, 0] = 1
    spec = (r.normal(size=(n, n)) + 1j * r.normal(size=(n, n))) / k ** beta
    spec[0, 0] = 0
    x = np.real(np.fft.ifft2(spec))
    return (x - x.min()) / (x.max() - x.min())

def normal_map(h, strength):
    """Tangent-space normal map from a periodic height field."""
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * strength
    dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * strength
    nz = np.ones_like(h)
    l = np.sqrt(dx ** 2 + dy ** 2 + nz ** 2)
    return np.stack([(-dx / l + 1) / 2, (dy / l + 1) / 2, (nz / l + 1) / 2], -1)

def save(a, name, q=88):
    Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8)).save(f"tex/{name}.jpg", quality=q)

def voronoi(n, cells, seed):
    """Jittered-grid Voronoi on a torus: distance to the nearest and second-nearest point and the nearest cell's id."""
    r = np.random.default_rng(seed)
    jit = r.random((cells, cells, 2))
    yy, xx = np.mgrid[0:n, 0:n] / n * cells
    cx, cy = np.floor(xx).astype(int), np.floor(yy).astype(int)
    d1 = np.full((n, n), 9.0); d2 = np.full((n, n), 9.0); idn = np.zeros((n, n), int)
    for oy in (-1, 0, 1):
        for ox in (-1, 0, 1):
            gx, gy = cx + ox, cy + oy
            px = gx + jit[gy % cells, gx % cells, 0]; py = gy + jit[gy % cells, gx % cells, 1]
            d = np.sqrt((xx - px) ** 2 + (yy - py) ** 2)
            ids = (gy % cells) * cells + (gx % cells)
            closer = d < d1
            d2 = np.where(closer, d1, np.minimum(d2, d)); idn = np.where(closer, ids, idn); d1 = np.where(closer, d, d1)
    return d1, d2, idn

# ballast: angular crushed stone, 1 m tile, ~ 40 mm stones
n = 1024
d1, d2, idn = voronoi(n, 26, 1)
d1b, d2b, idb = voronoi(n, 52, 2)                       # a second, finer layer of stones between the big ones
edge = np.clip((d2 - d1) * 5.0, 0, 1)
edgeb = np.clip((d2b - d1b) * 5.0, 0, 1)
h = np.maximum(edge ** 0.6, 0.55 * edgeb ** 0.6) + 0.08 * fft_noise(n, 1.2, 3)
tone = rng.random(26 * 26)[idn] * 0.5 + 0.5 * rng.random(52 * 52)[idb] * (edge < 0.3)
base = np.stack([0.42 + 0.12 * tone, 0.40 + 0.11 * tone, 0.37 + 0.10 * tone], -1)
rust = fft_noise(n, 1.4, 4)[..., None] * np.array([0.10, 0.05, 0.0])   # brake dust and rust stains
col = base * (0.35 + 0.65 * h[..., None]) + rust * 0.6
col *= (0.92 + 0.16 * fft_noise(n, 0.4, 5))[..., None]
save(col, "ballast"); save(normal_map(h, 6.0), "ballast_n")

# steppe soil: loess with dry grass patches and pebbles, 8 m tile
n = 1024
big = fft_noise(n, 1.6, 10); mid = fft_noise(n, 1.1, 11); fine = fft_noise(n, 0.3, 12)
grass = np.clip((big - 0.48) * 4, 0, 1) * (0.6 + 0.4 * mid)
soil = np.stack([0.66, 0.58, 0.44]) * (0.82 + 0.3 * mid[..., None])
dry = np.stack([0.55, 0.53, 0.33]) * (0.75 + 0.4 * fine[..., None])
col = soil * (1 - grass[..., None]) + dry * grass[..., None]
col *= (0.9 + 0.2 * fine[..., None])
pe, pe2, pid = voronoi(n, 90, 13)
peb = (pe < 0.12) & (rng.random(90 * 90)[pid] > 0.85)
col[peb] = col[peb] * 0.75 + 0.12
save(col, "soil"); save(normal_map(0.6 * mid + 0.4 * fine + 0.3 * peb, 3.0), "soil_n")

# concrete: platforms, sleepers, building plinths; 2 m tile
n = 512
c1 = fft_noise(n, 1.3, 20); c2 = fft_noise(n, 0.2, 21)
pits = (fft_noise(n, 0.0, 22) > 0.86)
col = np.stack([0.70, 0.69, 0.66]) * (0.85 + 0.2 * c1[..., None]) * (0.95 + 0.08 * c2[..., None])
col[pits] *= 0.7
save(col, "concrete"); save(normal_map(0.5 * c1 + 0.5 * c2 - 0.3 * pits, 2.0), "concrete_n")
print("ok")
