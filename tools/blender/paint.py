"""Livery textures for the train models, painted with PIL.
Each livery is a set of layers drawn together: colour, roughness, metalness, height (for the normal map) and glow
(the windows that light up at night). Coordinates are u (0..1 across the image) and v (0..1 up the image)."""
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import random

FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"


class Painter:
    def __init__(self, W, H, base, rough=0.38, metal=0.15, seed=1):
        self.W, self.H = W, H
        self.c = Image.new("RGB", (W, H), base)
        self.r = Image.new("L", (W, H), int(rough * 255))
        self.m = Image.new("L", (W, H), int(metal * 255))
        self.h = Image.new("L", (W, H), 128)
        self.e = Image.new("L", (W, H), 0)
        self.d = {k: ImageDraw.Draw(getattr(self, k)) for k in "crmhe"}
        self.rng = random.Random(seed)

    def X(self, u):
        return u * self.W

    def Y(self, v):
        return self.H - v * self.H

    def box(self, u0, u1, v0, v1):
        return [self.X(u0), self.Y(v1), self.X(u1), self.Y(v0)]

    def rect(self, u0, u1, v0, v1, col=None, rough=None, metal=None, h=None, glow=None, rad=0):
        b = self.box(u0, u1, v0, v1)
        for k, val in (("c", col), ("r", rough), ("m", metal), ("h", h), ("e", glow)):
            if val is None:
                continue
            v = val if k == "c" else int(val * 255)
            if rad:
                self.d[k].rounded_rectangle(b, radius=rad, fill=v)
            else:
                self.d[k].rectangle(b, fill=v)

    def seam(self, u0, u1, v0, v1, w=3, depth=60):
        """a panel seam or a door outline: a thin groove in the height map and a dark line in colour"""
        b = self.box(u0, u1, v0, v1)
        self.d["h"].rectangle(b, outline=128 - depth, width=w)
        self.d["c"].rectangle(b, outline=(40, 44, 48), width=max(1, w - 1))

    def glass(self, u0, u1, v0, v1, rad=10, frame=(25, 28, 32), lit=True, tint=((108, 131, 149), (29, 40, 50), (14, 20, 26))):
        """a window: a dark rubber frame, glass with a sky reflection, smooth and metallic so it mirrors the sky"""
        b = self.box(u0, u1, v0, v1)
        pad = 4
        self.d["c"].rounded_rectangle([b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad], radius=rad + 3, fill=frame)
        self.d["h"].rounded_rectangle([b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad], radius=rad + 3, fill=70)
        x0, y0, x1, y1 = [int(t) for t in b]
        hgt = max(1, y1 - y0)
        grad = Image.new("RGB", (max(1, x1 - x0), hgt))
        gd = ImageDraw.Draw(grad)
        for yy in range(hgt):
            f = yy / hgt
            if f < 0.4:
                a, c2, t = tint[0], tint[1], f / 0.4
            else:
                a, c2, t = tint[1], tint[2], (f - 0.4) / 0.6
            gd.line([(0, yy), (x1 - x0, yy)], fill=tuple(int(a[i] + (c2[i] - a[i]) * t) for i in range(3)))
        mask = Image.new("L", grad.size, 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, grad.size[0] - 1, grad.size[1] - 1], radius=rad, fill=255)
        self.c.paste(grad, (x0, y0), mask)
        self.d["r"].rounded_rectangle(b, radius=rad, fill=int(0.06 * 255))
        self.d["m"].rounded_rectangle(b, radius=rad, fill=int(0.9 * 255))
        self.d["h"].rounded_rectangle(b, radius=rad, fill=90)
        if lit:
            self.d["e"].rounded_rectangle(b, radius=rad, fill=255)

    def text(self, s, u, v, size, col, anchor="mm"):
        f = ImageFont.truetype(FONT, size)
        self.d["c"].text((self.X(u), self.Y(v)), s, font=f, fill=col, anchor=anchor)
        self.d["h"].text((self.X(u), self.Y(v)), s, font=f, fill=140, anchor=anchor)

    def louvres(self, u0, u1, v0, v1, step=7, col=(50, 56, 62)):
        self.rect(u0, u1, v0, v1, h=110)
        x = self.X(u0)
        while x < self.X(u1) - 2:
            self.d["c"].rectangle([x, self.Y(v1) + 3, x + step * 0.45, self.Y(v0) - 3], fill=col)
            self.d["h"].rectangle([x, self.Y(v1) + 3, x + step * 0.45, self.Y(v0) - 3], fill=80)
            x += step

    def grime(self, amount=0.05, bottom=0.25):
        """fine paint noise and road dirt towards the bottom, so the paint does not look like plastic"""
        a = np.asarray(self.c).astype(np.float32)
        H, W = a.shape[:2]
        n = np.random.default_rng(self.rng.randint(0, 9999)).normal(0, 1, (H // 4 + 1, W // 4 + 1))
        n = np.kron(n, np.ones((4, 4)))[:H, :W]
        a *= (1 + amount * 0.25 * n[..., None])
        ys = np.linspace(1, 0, H)[:, None]
        dirt = np.clip((bottom - ys) / bottom, 0, 1) ** 1.6 * 0.35
        a = a * (1 - dirt[..., None]) + np.array([78, 66, 52]) * dirt[..., None]
        self.c = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
        self.d["c"] = ImageDraw.Draw(self.c)
        r = np.asarray(self.r).astype(np.float32) + dirt * 120
        self.r = Image.fromarray(np.clip(r, 0, 255).astype(np.uint8))
        self.d["r"] = ImageDraw.Draw(self.r)

    def save(self, stem, normal_strength=2.0):
        self.c.save(stem + "_c.jpg", quality=90)
        orm = Image.merge("RGB", (Image.new("L", self.c.size, 255), self.r, self.m))
        orm.save(stem + "_m.jpg", quality=92)
        h = np.asarray(self.h.filter(ImageFilter.GaussianBlur(1.2))).astype(np.float32) / 255.0
        gy, gx = np.gradient(h)
        nx, ny, nz = -gx * normal_strength * 10, gy * normal_strength * 10, np.ones_like(h)
        ln = np.sqrt(nx * nx + ny * ny + nz * nz)
        nrm = np.stack([(nx / ln + 1) * 127.5, (ny / ln + 1) * 127.5, (nz / ln + 1) * 127.5], -1)
        Image.fromarray(nrm.astype(np.uint8)).save(stem + "_n.jpg", quality=92)
        self.e.save(stem + "_e.jpg", quality=88)
