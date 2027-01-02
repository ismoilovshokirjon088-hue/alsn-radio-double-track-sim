"""Train models for the ALSN simulator, built in Blender (bpy) from real dimensions.
Each model: length along +X (front at +X), lateral Y, up Z, rail top at Z = 0, centred on X = 0.
Exported as one GLB of geometry, UVs and named materials; the liveries are painted by paint.py into tex/.
Sources for shapes and dimensions (viewed as reference only, nothing copied):
  Talgo 250 "Afrosiyob" (Renfe class 130 family): power car 20.0 m, coaches 13.14 m, 11 coaches, 183.6 m.
  O'Z-Y (Zhuzhou/Siemens): 22.73 x 3.10 m, one section, a cab at each end, Co-Co.
  VL80S: two sections of 16.42 m, 3.16 m wide, Bo-Bo each.
"""
import bpy, bmesh, math, sys, json, os
import numpy as np
sys.path.insert(0, os.path.dirname(__file__))
from paint import Painter

REPO = "/home/claude/alsn-radio-double-track-sim/"
TEX = REPO + "tex/"
OUT = REPO + "geo/trains.glb"
RENDER = "--render" in sys.argv

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
MATS = {}


def mat(name, col=(0.5, 0.5, 0.5), rough=0.5, metal=0.0, tex=None, emis=None):
    if name in MATS:
        return MATS[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    p = nt.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = (*col, 1)
    p.inputs["Roughness"].default_value = rough
    p.inputs["Metallic"].default_value = metal
    if tex and RENDER:
        def img(path, non_color=False):
            n = nt.nodes.new("ShaderNodeTexImage")
            n.image = bpy.data.images.load(path)
            if non_color:
                n.image.colorspace_settings.name = "Non-Color"
            return n
        c = img(tex + "_c.jpg")
        nt.links.new(c.outputs["Color"], p.inputs["Base Color"])
        o = img(tex + "_m.jpg", True)
        sep = nt.nodes.new("ShaderNodeSeparateColor")
        nt.links.new(o.outputs["Color"], sep.inputs["Color"])
        nt.links.new(sep.outputs["Green"], p.inputs["Roughness"])
        nt.links.new(sep.outputs["Blue"], p.inputs["Metallic"])
        nm = img(tex + "_n.jpg", True)
        nn = nt.nodes.new("ShaderNodeNormalMap")
        nt.links.new(nm.outputs["Color"], nn.inputs["Color"])
        nt.links.new(nn.outputs["Normal"], p.inputs["Normal"])
        p.inputs["Coat Weight"].default_value = 0.35
        p.inputs["Coat Roughness"].default_value = 0.12
    MATS[name] = m
    return m


M_DARK = lambda: mat("dark", (0.045, 0.048, 0.052), 0.7, 0.2)
M_BOGIE = lambda: mat("bogie", (0.07, 0.065, 0.06), 0.75, 0.3)
M_RUBBER = lambda: mat("rubber", (0.02, 0.02, 0.022), 0.85, 0.0)
M_STEEL = lambda: mat("steel", (0.55, 0.56, 0.58), 0.35, 0.9)
M_GLASS = lambda: mat("glass", (0.02, 0.03, 0.04), 0.04, 0.9)


# ---------------------------------------------------------------- helpers
def superring(hw, bot, top, nT, nB, N=64):
    """a flat-bottomed, round-roofed superellipse, resampled by arc length: N + 1 points (y, z), starting at the
    bottom centre, going up the +Y side, over the roof and down the -Y side"""
    yc, a, P = (bot + top) / 2, (top - bot) / 2, []
    for i in range(961):
        th = -math.pi / 2 + i / 960 * math.pi * 2
        c, s = math.cos(th), math.sin(th)
        n = nT if s > 0 else nB
        P.append((hw * math.copysign(abs(c) ** (2 / n), c), yc + a * math.copysign(abs(s) ** (2 / n), s)))
    L = [0.0]
    for i in range(1, len(P)):
        L.append(L[-1] + math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]))
    out, k = [], 0
    for j in range(N + 1):
        d = L[-1] * j / N
        while k < len(L) - 2 and L[k + 1] < d:
            k += 1
        f = (d - L[k]) / ((L[k + 1] - L[k]) or 1)
        out.append((P[k][0] + (P[k + 1][0] - P[k][0]) * f, P[k][1] + (P[k + 1][1] - P[k][1]) * f))
    return out


def new_obj(name, bm):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    scene.collection.objects.link(ob)
    return ob


def loft(name, xs, secs, L, mats, tip=None, caps=(True, True)):
    """a body lofted through cross-sections secs[i] at xs[i]; UV u along the car, v around the section.
    Material 0 on the sides, 1 on the end caps. tip: (dx) pulls the front cap's centre forward into a point."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    N = len(secs[0]) - 1
    rows = [[bm.verts.new((x, y, z)) for (y, z) in sec[:-1]] for x, sec in zip(xs, secs)]
    a = L / 2
    for i in range(len(xs) - 1):
        for j in range(N):
            j2 = (j + 1) % N
            f = bm.faces.new((rows[i][j], rows[i][j2], rows[i + 1][j2], rows[i + 1][j]))
            f.material_index = 0
            f.smooth = True
            for lp, (ii, jj) in zip(f.loops, ((i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j))):
                lp[uv].uv = ((xs[ii] + a) / L, jj / N)
    def cap(i, sign, dx):
        sec = secs[i]
        zs = [p[1] for p in sec]
        z0, z1 = min(zs), max(zs)
        w = max(abs(p[0]) for p in sec) * 2 or 1
        cen = bm.verts.new((xs[i] + dx, 0, sum(zs[:-1]) / N))
        for j in range(N):
            j2 = (j + 1) % N
            vs = (cen, rows[i][j], rows[i][j2]) if sign > 0 else (cen, rows[i][j2], rows[i][j])
            f = bm.faces.new(vs)
            f.material_index = 1
            f.smooth = dx != 0
            for lp in f.loops:
                co = lp.vert.co
                lp[uv].uv = (co.y / w + 0.5, (co.z - z0) / ((z1 - z0) or 1))
    if caps[0]:
        cap(0, -1, 0)
    if caps[1]:
        cap(len(xs) - 1, 1, tip or 0)
    for e in bm.edges:
        if len(e.link_faces) == 2 and e.link_faces[0].material_index != e.link_faces[1].material_index and not tip:
            e.smooth = False
    ob = new_obj(name, bm)
    for m in mats:
        ob.data.materials.append(m)
    return ob


def box(name, sx, sy, sz, loc, m, bevel=0.0, rot=None, seg=2):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(sx, sy, sz), verts=bm.verts)
    if rot:
        bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=__import__("mathutils").Matrix.Rotation(rot[1], 3, rot[0]))
    bmesh.ops.translate(bm, vec=loc, verts=bm.verts)
    uvl = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        for lp in f.loops:
            lp[uvl].uv = (0.5, 0.5)
    ob = new_obj(name, bm)
    ob.data.materials.append(m)
    if bevel:
        md = ob.modifiers.new("b", "BEVEL")
        md.width = bevel
        md.segments = seg
    return ob


def cyl(name, r, depth, loc, m, axis="Y", seg=14):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r, radius2=r, depth=depth)
    import mathutils
    if axis == "Y":
        bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=mathutils.Matrix.Rotation(math.pi / 2, 3, "X"))
    elif axis == "X":
        bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=mathutils.Matrix.Rotation(math.pi / 2, 3, "Y"))
    bmesh.ops.translate(bm, vec=loc, verts=bm.verts)
    uvl = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        f.smooth = True
        for lp in f.loops:
            lp[uvl].uv = (0.5, 0.5)
    ob = new_obj(name, bm)
    ob.data.materials.append(m)
    return ob


def bogie(name, xc, axles, wb, frame_z=0.62, gauge_y=0.98):
    """bogie side frames with axle boxes and coil springs (the wheels are drawn by the simulator)"""
    parts = []
    span = wb * (len(axles) - 1) / 2 + 0.75
    for sy in (-1, 1):
        parts.append(box(f"{name}f{sy}", span * 2, 0.16, 0.3, (xc, sy * gauge_y, frame_z), M_BOGIE(), 0.03))
        for ax in axles:
            parts.append(box(f"{name}ab{sy}{ax}", 0.34, 0.22, 0.3, (xc + ax, sy * (gauge_y + 0.03), 0.47), M_BOGIE(), 0.03))
            parts.append(cyl(f"{name}sp{sy}{ax}", 0.1, 0.28, (xc + ax, sy * (gauge_y + 0.03), 0.78), M_STEEL(), "Z", 10))
    parts.append(box(f"{name}bol", 0.5, gauge_y * 2, 0.24, (xc, 0, frame_z + 0.02), M_BOGIE(), 0.02))
    return parts


def join(name, parts):
    bpy.ops.object.select_all(action="DESELECT")
    for p in parts:
        p.select_set(True)
        bpy.context.view_layer.objects.active = p
        for md in list(p.modifiers):
            bpy.ops.object.modifier_apply(modifier=md.name)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = name
    ob.data.name = name
    return ob


def sstep(a, b, x):
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------- Talgo 250 "Afrosiyob"
NOSE, TIP = 8.5, 1.3


def talgo_sec(e, w, h, z0):
    e = max(0.0, min(1.0, e))
    f = 0.62 * (1 - sstep(0.06, 0.62, e)) + 0.38 * (1 - e) ** 0.9
    hw = w / 2 * (1 - 0.16 * e ** 1.5) * (1 - 0.48 * sstep(0.78, 1, e) ** 1.3)
    bot = 0.15 - 0.5 * min(1, e / 0.3) + 0.38 * sstep(0.84, 1, e)
    return [(y, z + z0) for (y, z) in superring(hw, bot, TIP + (h - TIP) * f, 3.0 - 0.7 * e, 8 - 5 * e)]


def vy_of(ring, z):
    """the v (arc fraction round the section) where the +Y side of the section reaches height z, interpolated"""
    N = len(ring) - 1
    for j in range(N // 2):
        z0, z1 = ring[j][1], ring[j + 1][1]
        if (z0 - z) * (z1 - z) <= 0 and z1 != z0:
            return (j + (z - z0) / (z1 - z0)) / N
    return 0.25


def both(P, u0, u1, v0, v1, **k):
    P.rect(u0, u1, v0, v1, **k)
    P.rect(u0, u1, 1 - v1, 1 - v0, **k)


def both_glass(P, u0, u1, v0, v1, **k):
    P.glass(u0, u1, v0, v1, **k)
    P.glass(u0, u1, 1 - v1, 1 - v0, **k)


FONT_B = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FLAG = [(0.62, 1, (0, 153, 181)), (0.56, 0.62, (206, 17, 38)), (0.44, 0.56, (255, 255, 255)), (0.38, 0.44, (206, 17, 38)), (0, 0.38, (30, 181, 58))]
SKY = (63, 154, 216)
WHITE = (240, 242, 243)


def talgo_head():
    L, w, h, z0 = 20.0, 2.96, 3.45, 0.55
    a = L / 2
    xs = [-a, -a + 0.6] + [a - NOSE + NOSE * (1 - (1 - i / 40) ** 1.3) for i in range(41)]
    secs = [talgo_sec((x - (a - NOSE)) / NOSE if x > a - NOSE else 0, w, h, z0) for x in xs]
    body = loft("talgo_head", xs, secs, L, [mat("tr_talgo_head", tex=TEX + "tr_talgo_head"), mat("tr_talgo_tip", tex=TEX + "tr_talgo_tip")], tip=0.32)
    # livery
    ring = talgo_sec(0, w, h, z0)
    P = Painter(2048, 1024, WHITE, rough=0.3, metal=0.2, seed=3)
    nose0, nU = (L - NOSE) / L, NOSE / L
    eU = lambda e: nose0 + e * nU
    vSk, vS0, vS1 = vy_of(ring, z0 + 0.32), vy_of(ring, z0 + 0.5), vy_of(ring, z0 + 0.92)
    vW0, vW1, vCap = vy_of(ring, z0 + 1.55), vy_of(ring, z0 + 2.25), vy_of(ring, z0 + h - 0.95)
    both(P, 0, 1, 0, vSk, col=(60, 64, 70), rough=0.7, metal=0.1)
    both(P, 0, 1, 0.47, 0.5, col=(214, 218, 221), rough=0.55)
    sH = vS1 - vS0
    for p0, p1, col in FLAG:
        both(P, 0, nose0 + nU * 0.9, vS0 + sH * p0, vS0 + sH * p1, col=col)
    # the sky-blue cap over the roof, coming lower over the cab
    for m in (0, 1):
        pts = []
        for i in range(121):
            u = i / 120
            r = sstep(nose0 - 0.12, nose0 + nU * 0.2, u) * (1 - sstep(nose0 + nU * 0.62, nose0 + nU * 0.74, u))
            v = vCap - 0.11 * r
            pts.append((P.X(u), P.Y(1 - v if m else v)))
        poly = [(P.X(0), P.Y(0.5))] + pts + [(P.X(1), P.Y(0.5))]
        P.d["c"].polygon(poly, fill=SKY)
    for u in np.arange(0.08, nose0 - 0.1, 0.11):
        for vv0, vv1 in ((vW0 + 0.01, vW1 - 0.01), (1 - vW1 + 0.01, 1 - vW0 - 0.01)):
            P.louvres(u, u + 0.085, vv0, vv1, step=8)
    P.d["c"].ellipse(P.box(eU(0.9) - 0.018, eU(0.9) + 0.018, 0.47, 0.53), fill=(201, 162, 60), outline=(138, 106, 28), width=3)
    P.d["m"].ellipse(P.box(eU(0.9) - 0.018, eU(0.9) + 0.018, 0.47, 0.53), fill=230)
    P.glass(eU(0.13), eU(0.56), 0.37, 0.63, rad=60, lit=False)                   # the raked windscreen over the nose
    both_glass(P, nose0 - 0.02, nose0 + 0.04, vW0, vW1 - 0.02, rad=16)             # cab side windows
    for vv0, vv1 in ((vSk + 0.01, vW1), (1 - vW1, 1 - vSk - 0.01)):
        P.seam(nose0 - 0.09, nose0 - 0.05, vv0, vv1)                               # crew doors
    for u in (0.02, 0.36, 0.62):
        P.seam(u, u + 0.002, 0.08, 0.92, w=2, depth=30)
    P.grime(0.05, 0.22)
    P.save(TEX + "tr_talgo_head")
    T = Painter(256, 256, WHITE, rough=0.3, metal=0.2)
    T.rect(0, 1, 0, 0.14, col=(60, 64, 70))
    T.d["c"].ellipse(T.box(0.43, 0.57, 0.62, 0.76), fill=(201, 162, 60), outline=(150, 115, 35), width=2)
    for x0, x1 in ((0.02, 0.26), (0.74, 0.98)):
        T.d["c"].rounded_rectangle(T.box(x0, x1, 0.44, 0.52), radius=10, fill=(150, 158, 165))
        T.d["c"].rounded_rectangle(T.box(x0 + 0.015, x1 - 0.015, 0.455, 0.505), radius=8, fill=(236, 238, 232))
        T.d["e"].rounded_rectangle(T.box(x0 + 0.015, x1 - 0.015, 0.455, 0.505), radius=8, fill=255)
        T.d["m"].rounded_rectangle(T.box(x0, x1, 0.44, 0.52), radius=10, fill=230)
        T.d["r"].rounded_rectangle(T.box(x0, x1, 0.44, 0.52), radius=10, fill=20)
    T.save(TEX + "tr_talgo_tip")
    parts = [body]
    for xc in (-6.4, 6.4):
        parts += bogie(f"th_b{xc}", xc, [-1.35, 1.35], 2.7)
    parts.append(box("th_roof", 6.0, 1.2, 0.18, (-3.0, 0, z0 + h + 0.03), mat("tr_roofcover", (0.75, 0.77, 0.79), 0.4, 0.3), 0.08))
    return join("talgo_head", parts)


def talgo_coach():
    L, w, h, z0 = 13.14, 2.94, 3.0, 0.35
    a = L / 2
    xs = [-a, -a + 0.35, a - 0.35, a]
    sec = lambda s: [(y * s, z + z0) for (y, z) in superring(w / 2, 0.15, h, 3.0, 8)]
    secs = [sec(0.93), sec(1.0), sec(1.0), sec(0.93)]
    body = loft("talgo_coach", xs, secs, L, [mat("tr_talgo_coach", tex=TEX + "tr_talgo_coach"), mat("tr_talgo_end", tex=TEX + "tr_talgo_end")])
    ring = secs[1]
    P = Painter(2048, 1024, WHITE, rough=0.3, metal=0.2, seed=5)
    vSk, vS0, vS1 = vy_of(ring, z0 + 0.3), vy_of(ring, z0 + 0.45), vy_of(ring, z0 + 0.85)
    vW0, vW1 = vy_of(ring, z0 + 1.2), vy_of(ring, z0 + 1.95)
    both(P, 0, 1, 0, vSk, col=(60, 64, 70), rough=0.7)
    both(P, 0, 1, 0.47, 0.5, col=(214, 218, 221), rough=0.55)
    sH = vS1 - vS0
    for p0, p1, col in FLAG:
        both(P, 0, 1, vS0 + sH * p0, vS0 + sH * p1, col=col)
    both(P, 0, 1, vW0 - 0.018, vW0 - 0.01, col=SKY)
    for k in range(6):
        both_glass(P, 0.2 + k * 0.118, 0.2 + k * 0.118 + 0.085, vW0, vW1, rad=12)
    for vv0, vv1 in ((vSk + 0.005, vW1 + 0.02), (1 - vW1 - 0.02, 1 - vSk - 0.005)):
        P.seam(0.04, 0.13, vv0, vv1, w=4)
    both_glass(P, 0.06, 0.11, vW0 + 0.01, vW1, rad=8)
    P.grime(0.05, 0.2)
    P.save(TEX + "tr_talgo_coach")
    E = Painter(256, 256, (200, 204, 208), rough=0.6)
    E.rect(0.3, 0.7, 0.1, 0.9, col=(40, 44, 48))
    E.save(TEX + "tr_talgo_end")
    parts = [body]
    # the bellows gangway at the front end, and a low skirt over the single axle at the rear
    parts.append(box("tc_gw", 0.5, 2.2, 2.3, (a + 0.05, 0, z0 + 1.45), M_RUBBER(), 0.08))
    return join("talgo_coach", parts)


# ---------------------------------------------------------------- Hyundai Rotem high-speed EMU "Jaloliddin Manguberdi"
# 7 cars, 175 m, 250 km/h, derived from the KTX-Eum. Width and height are not published in the sources found:
# 3.10 m wide and a 3.9 m roof are assumed (the 1520 mm loading gauge allows them).
HNOSE, HTIP = 9.5, 1.25
HSR_W, HSR_H, HSR_Z0 = 3.1, 3.4, 0.5
TEAL, GREEN, RED = (24, 161, 166), (58, 161, 74), (206, 17, 38)
PEARL = (236, 239, 240)
HSR_WIN_HEAD = [(-11.6 + k * 1.95, -11.6 + k * 1.95 + 1.25) for k in range(8)]            # saloon windows of the end car (metres from its centre)
HSR_WIN_CAR = [(-10.4 + k * 1.95, -10.4 + k * 1.95 + 1.25) for k in range(11)]


def hsr_sec(e, w, h, z0):
    e = max(0.0, min(1.0, e))
    f = min(1.0, (1 - e) ** 1.4 * (1 + 1.4 * e))                 # one smooth dome from the roof down to the snout
    hw = w / 2 * (1 - 0.5 * e ** 2.2) * (1 - 0.35 * sstep(0.86, 1, e))
    bot = 0.15 - 0.45 * min(1, e / 0.25) + 0.36 * sstep(0.88, 1, e)
    return [(y, z + z0) for (y, z) in superring(hw, bot, HTIP + (h - HTIP) * f, 2.8 - 0.8 * e, 8 - 5 * e)]


def hsr_livery(name, L, head, wins):
    ring = hsr_sec(0, HSR_W, HSR_H, HSR_Z0)
    vz = lambda z: vy_of(ring, HSR_Z0 + z)
    P = Painter(2048, 1024, PEARL, rough=0.24, metal=0.3, seed=21)
    a = L / 2
    U = lambda x: (x + a) / L
    nose0, nU = ((L - HNOSE) / L, HNOSE / L) if head else (2, 0)
    eU = lambda e: nose0 + e * nU
    vSk, vW0, vW1, vRoof = vz(0.3), vz(1.6), vz(2.42), vz(HSR_H - 0.42)
    both(P, 0, 1, 0, vSk, col=(58, 62, 68), rough=0.7)
    both(P, 0, 1, 0.47, 0.5, col=(206, 210, 213), rough=0.5)
    # the teal line low along the body, rising from the snout on the end car
    for m in (0, 1):
        pts_a, pts_b = [], []
        for i in range(161):
            u = i / 160
            lift = -0.055 * sstep(nose0 - 0.02, nose0 + nU * 0.85, u) if head else 0
            va, vb = vz(0.52) + lift, vz(0.62) + lift
            pts_a.append((P.X(u), P.Y(1 - va if m else va)))
            pts_b.append((P.X(u), P.Y(1 - vb if m else vb)))
        P.d["c"].polygon(pts_a + pts_b[::-1], fill=TEAL)
        # a thin teal line along the roof edge
        P.d["c"].rectangle(P.box(0, 1, 1 - vRoof - 0.006 if m else vRoof, 1 - vRoof if m else vRoof + 0.006), fill=TEAL)
    for x0, x1 in wins:
        both_glass(P, U(x0), U(x1), vW0, vW1, rad=14)
    doors = [-a + 0.55, a - 1.6] if not head else [-a + 0.55, a - HNOSE - 1.6]
    for x in doors:
        for vv0, vv1 in ((vSk + 0.005, vz(2.55)), (1 - vz(2.55), 1 - vSk - 0.005)):
            P.seam(U(x), U(x + 1.0), vv0, vv1, w=4)
        both_glass(P, U(x + 0.25), U(x + 0.75), vz(1.75), vz(2.4), rad=8)
    if head:
        # the big raked windscreen, framed by a teal line
        P.d["c"].rounded_rectangle(P.box(eU(0.2) - 0.004, eU(0.53) + 0.004, 0.355, 0.645), radius=70, fill=TEAL)
        P.glass(eU(0.2), eU(0.53), 0.365, 0.635, rad=64, lit=False)
        # the cab side window, with a green band and a thin red line under it
        both_glass(P, nose0 - 0.015, nose0 + 0.05, vz(1.7), vz(2.45), rad=20)
        both(P, nose0 - 0.1, nose0 + 0.06, vz(1.45), vz(1.55), col=GREEN)
        both(P, nose0 - 0.1, nose0 + 0.06, vz(1.57), vz(1.6), col=RED)
        side_text(P, "Jaloliddin Manguberdi", U(a - HNOSE - 5.5), vz(1.3), 36, TEAL)
    P.grime(0.04, 0.2)
    P.save(TEX + name)


def side_text(P, s, u, v, size, col):
    """a name on both sides of a lofted car, so that it reads left to right from either side: on the +Y half of the
    texture (v < 0.5) it is mirrored, on the -Y half turned upside down"""
    from PIL import Image, ImageDraw, ImageFont
    f = ImageFont.truetype(FONT_B, size)
    w, h = int(f.getlength(s)) + 8, size + 12
    im = Image.new("L", (w, h), 0)
    ImageDraw.Draw(im).text((4, 2), s, font=f, fill=255)
    for img, vv in ((im.transpose(Image.FLIP_LEFT_RIGHT), v), (im.transpose(Image.FLIP_TOP_BOTTOM), 1 - v)):
        x, y = int(P.X(u) - w / 2), int(P.Y(vv) - h / 2)
        P.c.paste(Image.new("RGB", (w, h), col), (x, y), img)
    P.d["c"] = ImageDraw.Draw(P.c)


def hsr_tip_tex():
    T = Painter(256, 256, PEARL, rough=0.25, metal=0.3)
    T.rect(0, 1, 0, 0.16, col=(58, 62, 68))
    for x0, x1 in ((0.04, 0.3), (0.7, 0.96)):
        T.d["c"].rounded_rectangle(T.box(x0, x1, 0.5, 0.6), radius=12, fill=(30, 34, 38))
        T.d["c"].rounded_rectangle(T.box(x0 + 0.02, x1 - 0.02, 0.52, 0.58), radius=10, fill=(240, 242, 236))
        T.d["e"].rounded_rectangle(T.box(x0 + 0.02, x1 - 0.02, 0.52, 0.58), radius=10, fill=255)
    T.save(TEX + "tr_hsr_tip")


def hsr_head():
    L, w, h, z0 = 26.0, HSR_W, HSR_H, HSR_Z0
    a = L / 2
    xs = [-a, -a + 0.4] + [a - HNOSE + HNOSE * (1 - (1 - i / 44) ** 1.25) for i in range(45)]
    secs = [hsr_sec((x - (a - HNOSE)) / HNOSE if x > a - HNOSE else 0, w, h, z0) for x in xs]
    secs[0] = [(y * 0.95, z) for y, z in secs[0]]
    body = loft("hsr_head", xs, secs, L, [mat("tr_hsr_head", tex=TEX + "tr_hsr_head"), mat("tr_hsr_tip", tex=TEX + "tr_hsr_tip")], tip=0.3)
    hsr_livery("tr_hsr_head", L, True, HSR_WIN_HEAD)
    hsr_tip_tex()
    parts = [body]
    for xc in (-9.5, 8.6):
        parts += bogie(f"hh_b{xc}", xc, [-1.3, 1.3], 2.6)
    parts.append(box("hh_uf", 10.0, 2.3, 0.45, (-1.5, 0, z0 + 0.05), M_DARK(), 0.04))
    parts.append(box("hh_gw", 0.4, 1.4, 2.2, (-a - 0.15, 0, z0 + 1.4), M_RUBBER(), 0.05))
    return join("hsr_head", parts)


def hsr_car():
    L, w, h, z0 = 23.9, HSR_W, HSR_H, HSR_Z0
    a = L / 2
    xs = [-a, -a + 0.35, a - 0.35, a]
    secs = [hsr_sec(0, w * s, h - t, z0) for s, t in ((0.95, 0.04), (1, 0), (1, 0), (0.95, 0.04))]
    body = loft("hsr_car", xs, secs, L, [mat("tr_hsr_car", tex=TEX + "tr_hsr_car"), mat("tr_coach_end", tex=TEX + "tr_coach_end")])
    hsr_livery("tr_hsr_car", L, False, HSR_WIN_CAR)
    parts = [body]
    for xc in (-9.2, 9.2):
        parts += bogie(f"hc_b{xc}", xc, [-1.3, 1.3], 2.6)
    parts.append(box("hc_uf", L - 7.0, 2.3, 0.45, (0, 0, z0 + 0.05), M_DARK(), 0.04))
    parts.append(box("hc_gw", 0.4, 1.4, 2.2, (a + 0.15, 0, z0 + 1.4), M_RUBBER(), 0.05))
    return join("hsr_car", parts)


# ---------------------------------------------------------------- electric locomotives
def profile_body(name, pts, w, narrow, cab_x, mats, two_cabs, z0):
    """a side profile (x, z) extruded across the width, bevelled; cabs narrow towards the front.
    Materials: 0 body sides and roof, 1 cab fronts."""
    bm = bmesh.new()
    vs = [bm.verts.new((x, -w / 2, z + z0)) for x, z in pts]
    f = bm.faces.new(vs)
    bmesh.ops.recalc_face_normals(bm, faces=[f])
    r = bmesh.ops.extrude_face_region(bm, geom=[f])
    nv = [g for g in r["geom"] if isinstance(g, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, vec=(0, w, 0), verts=nv)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.verts.layers.float.new("dummy")
    ob = new_obj(name, bm)
    md = ob.modifiers.new("bev", "BEVEL")
    md.width = 0.11
    md.segments = 4
    md.limit_method = "ANGLE"
    md.angle_limit = math.radians(25)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.modifier_apply(modifier="bev")
    # subdivide the long flat faces a little so the cab narrowing bends smoothly
    me = ob.data
    bm = bmesh.new()
    bm.from_mesh(me)
    xs = [v.co.x for v in bm.verts]
    a = (max(xs) - min(xs)) / 2
    for v in bm.verts:
        d = abs(v.co.x) if two_cabs else v.co.x
        f = max(0.0, (d - (a - 2.6)) / 2.6)
        v.co.y *= 1 - narrow * f * f
    uv = bm.loops.layers.uv.new("UVMap")
    zmin = min(v.co.z for v in bm.verts)
    zmax = max(v.co.z for v in bm.verts)
    h = zmax - z0
    for f in bm.faces:
        n = f.normal
        c = f.calc_center_median()
        cab = (c.x > a - cab_x or (two_cabs and c.x < -a + cab_x)) and abs(n.y) < 0.6 and c.z < zmax - 0.08 and abs(n.z) < 0.85
        f.material_index = 1 if cab else 0
        f.smooth = True
        for lp in f.loops:
            co = lp.vert.co
            if cab:
                zu = co.y / w + 0.5
                u = 1 - zu if c.x < 0 else zu
                lp[uv].uv = (u, (co.z - z0) / h)
            elif abs(n.y) >= 0.5:
                u = (co.x + a) / (2 * a)
                lp[uv].uv = (1 - u if n.y > 0 else u, (co.z - z0) / h)
            else:
                lp[uv].uv = ((co.x + a) / (2 * a), 0.995 if c.z > (z0 + zmax) / 2 else 0.004)
    for e in bm.edges:
        if len(e.link_faces) == 2 and e.calc_face_angle(0) > math.radians(40):
            e.smooth = False
    bm.to_mesh(me)
    bm.free()
    for m in mats:
        me.materials.append(m)
    return ob


LC = {"y": dict(lo=(29, 78, 154), band=(243, 245, 246), red=(200, 32, 42)), "f": dict(lo=(47, 91, 59), band=(47, 91, 59), red=(200, 64, 42))}


def loco_side(kind, L, h, cabs):
    C = LC[kind]
    P = Painter(2048, 512, C["lo"], rough=0.35, metal=0.15, seed=7)
    if kind == "y":
        P.rect(0, 1, 0.39, 0.72, col=C["band"])
        P.rect(0, 1, 0.36, 0.39, col=C["red"])
        P.text("O'ZBEKISTON", 0.5, 0.555, 64, C["lo"])
        for x0 in (0.2, 0.62):
            P.louvres(x0, x0 + 0.18, 0.76, 0.93, step=10)
    else:
        P.rect(0, 1, 0.22, 0.3, col=C["red"])
        P.rect(0, 1, 0.298, 0.31, col=(227, 191, 52))
        P.rect(0, 1, 0.222, 0.234, col=(227, 191, 52))
        for x0 in (0.14, 0.4, 0.64):
            P.louvres(x0, x0 + 0.18, 0.48, 0.86, step=12)
    P.rect(0, 1, 0, 0.08, col=(36, 39, 43), rough=0.7)
    P.rect(0, 1, 0.99, 1, col=C["lo"] if kind == "f" else (29, 78, 154))
    P.rect(0, 1, 0, 0.008, col=(30, 32, 35))
    for u0, u1 in cabs:
        P.glass(u0, u1, 0.6, 0.8, rad=8)
        du = u1 + 0.02 if u0 < 0.5 else u0 - 0.065
        P.seam(du, du + 0.045, 0.1, 0.84, w=4)
        P.glass(du + 0.008, du + 0.037, 0.62, 0.78, rad=5)
        P.rect(du + 0.047, du + 0.05, 0.12, 0.7, col=(200, 200, 200), metal=0.9, rough=0.3)   # grab rail
    for u in np.arange(0.12, 0.9, 0.19):
        P.seam(u, u + 0.001, 0.1, 0.98, w=2, depth=25)
    P.grime(0.06, 0.3)
    P.save(TEX + f"tr_loco_{kind}")


def loco_front(kind, h):
    C = LC[kind]
    P = Painter(512, 512, C["lo"], rough=0.35, metal=0.15, seed=9)
    Z = lambda z: z / h
    lamp = lambda x, z, r, col, glow: (P.d["c"].ellipse([P.X(x) - r, P.Y(Z(z)) - r, P.X(x) + r, P.Y(Z(z)) + r], fill=col), glow and P.d["e"].ellipse([P.X(x) - r, P.Y(Z(z)) - r, P.X(x) + r, P.Y(Z(z)) + r], fill=255))
    if kind == "y":
        P.rect(0, 1, Z(1.08), Z(1.72), col=C["band"])
        P.rect(0, 1, Z(0.96), Z(1.08), col=C["red"])
        P.rect(0.05, 0.95, Z(1.7), Z(2.8), col=(21, 24, 28))
        P.glass(0.07, 0.485, Z(1.75), Z(2.75), rad=14, lit=False)
        P.glass(0.515, 0.93, Z(1.75), Z(2.75), rad=14, lit=False)
        P.d["c"].line([P.X(0.27), P.Y(Z(1.78)), P.X(0.15), P.Y(Z(2.5))], fill=(10, 12, 14), width=4)
        P.d["c"].line([P.X(0.73), P.Y(Z(1.78)), P.X(0.85), P.Y(Z(2.5))], fill=(10, 12, 14), width=4)
        P.rect(0.4, 0.6, Z(2.92), Z(3.08), col=(21, 24, 28), rad=6)
        lamp(0.45, 3.0, 10, (251, 246, 223), False)
        lamp(0.55, 3.0, 10, (251, 246, 223), False)
        P.rect(0.1, 0.9, Z(1.26), Z(1.44), col=(26, 29, 33), rad=8)
        for x, col in ((0.33, (251, 246, 223)), (0.67, (251, 246, 223)), (0.16, (210, 38, 31)), (0.84, (210, 38, 31))):
            lamp(x, 1.35, 14 if col[0] > 240 else 12, col, False)
        P.rect(0.33, 0.67, Z(0.62), Z(0.86), col=(243, 245, 246), rad=4)
        P.text("O'Z-Y0105", 0.5, Z(0.74), 34, (29, 78, 154))
    else:
        P.rect(0, 1, Z(0.38), Z(1.5), col=C["red"])
        P.rect(0, 1, Z(1.5), Z(1.54), col=(227, 191, 52))
        P.rect(0, 1, Z(0.38), Z(0.42), col=(227, 191, 52))
        P.rect(0.06, 0.94, Z(1.72), Z(2.78), col=(21, 24, 28))
        P.glass(0.08, 0.48, Z(1.78), Z(2.72), rad=10, lit=False)
        P.glass(0.52, 0.92, Z(1.78), Z(2.72), rad=10, lit=False)
        lamp(0.5, 3.02, 18, (251, 246, 223), False)
        for x, col, r in ((0.18, (251, 246, 223), 16), (0.82, (251, 246, 223), 16), (0.3, (210, 38, 31), 11), (0.7, (210, 38, 31), 11)):
            lamp(x, 1.1, r, col, False)
        P.rect(0.38, 0.62, Z(0.58), Z(0.78), col=(235, 235, 230), rad=4)
        P.text("ВЛ80С", 0.5, Z(0.68), 30, (30, 30, 30))
    P.rect(0, 1, 0, Z(0.32), col=(36, 39, 43), rough=0.7)
    P.rect(0, 1, 0.985, 1, col=C["lo"])
    P.rect(0, 1, 0, 0.012, col=(30, 32, 35))
    P.grime(0.06, 0.2)
    P.save(TEX + f"tr_front_{kind}")


def roof_gear(pref, xs, z):
    parts = []
    for i, x in enumerate(xs):
        parts.append(box(f"{pref}rb{i}", 2.6, 1.3, 0.34, (x, 0, z + 0.17), M_DARK(), 0.06))
        for dy in (-0.45, 0.45):
            parts.append(cyl(f"{pref}in{i}{dy}", 0.08, 0.36, (x + 1.5, dy, z + 0.2), mat("insulator", (0.75, 0.72, 0.68), 0.4), "Z", 10))
    return parts


def ozy():
    L, w, h, z0 = 22.73, 3.1, 3.25, 0.9
    a = L / 2
    front = [(0.32, 0), (0.07, 0.42), (0.0, 1.0), (0.03, 1.32), (0.36, 1.72), (1.02, 2.76), (1.3, h - 0.18), (1.65, h)]
    pts = [(a - dx, z) for dx, z in front] + [(-a + dx, z) for dx, z in reversed(front)]
    body = profile_body("ozy", pts[::-1], w, 0.1, 2.0, [mat("tr_loco_y", tex=TEX + "tr_loco_y"), mat("tr_front_y", tex=TEX + "tr_front_y")], True, z0)
    loco_side("y", L, h, [(0.055, 0.1), (0.9, 0.945)])
    loco_front("y", h)
    parts = [body]
    for xc in (-7.0, 7.0):
        parts += bogie(f"oz_b{xc}", xc, [-1.9, 0, 1.9], 1.9)
    parts += roof_gear("oz", [-4.0, 4.0], z0 + h)
    parts.append(box("oz_tank", 9.5, 2.3, 0.55, (0, 0, z0 - 0.15), M_DARK(), 0.05))
    for sx in (-1, 1):                              # snowploughs and buffer beams
        parts.append(box(f"oz_pl{sx}", 0.3, 2.5, 0.42, (sx * (a - 0.3), 0, 0.34), M_DARK(), 0.04))
    return join("ozy", parts)


def vl80():
    L, w, h, z0 = 16.42, 3.16, 3.35, 0.95
    a = L / 2
    front = [(0.3, 0), (0.0, 0.35), (0.0, 1.5), (0.12, 1.72), (0.42, 2.76), (0.5, h - 0.14), (0.8, h)]
    pts = [(-a, 0)] + [(a - dx, z) for dx, z in front] + [(-a + 0.3, h), (-a, h - 0.3)]
    body = profile_body("vl80", pts[::-1], w, 0.06, 1.2, [mat("tr_loco_f", tex=TEX + "tr_loco_f"), mat("tr_front_f", tex=TEX + "tr_front_f")], False, z0)
    loco_side("f", L, h, [(0.87, 0.93)])
    loco_front("f", h)
    parts = [body]
    for xc in (-4.2, 4.2):
        parts += bogie(f"vl_b{xc}", xc, [-1.5, 1.5], 3.0)
    parts += roof_gear("vl", [-3.0, 2.2], z0 + h)
    parts.append(box("vl_tank", 6.5, 2.3, 0.5, (0, 0, z0 - 0.15), M_DARK(), 0.05))
    parts.append(box("vl_pl", 0.3, 2.5, 0.42, (a - 0.3, 0, 0.36), M_DARK(), 0.04))
    parts.append(box("vl_gw", 0.4, 1.3, 2.1, (-a - 0.15, 0, z0 + 1.3), M_RUBBER(), 0.05))
    return join("vl80", parts)


# ---------------------------------------------------------------- coaches and wagons
def coach(name, L, w, h, z0, livery, windows, doors, nT=2.6, endmat="tr_coach_end", gangway=True):
    a = L / 2
    xs = [-a, -a + 0.25, a - 0.25, a]
    sec = lambda s, t: [(y * s, z + z0) for (y, z) in superring(w / 2, 0.0, h - t, nT, 12)]
    secs = [sec(0.96, 0.05), sec(1, 0), sec(1, 0), sec(0.96, 0.05)]
    body = loft(name, xs, secs, L, [mat(f"tr_{name}", tex=TEX + f"tr_{name}"), mat(endmat, tex=TEX + endmat)])
    ring = secs[1]
    base, bands = livery
    P = Painter(2048, 1024, base, rough=0.35, metal=0.12, seed=hash(name) % 100)
    vz = lambda z: vy_of(ring, z0 + z)
    both(P, 0, 1, 0, vz(0.25), col=(48, 52, 56), rough=0.7)
    both(P, 0, 1, 0.46, 0.5, col=(120, 126, 132), rough=0.6)
    for z1, z2, col in bands:
        both(P, 0, 1, vz(z1), vz(z2), col=col)
    wv0, wv1 = vz(1.15), vz(2.05)
    for u0, u1 in windows:
        both_glass(P, u0, u1, wv0, wv1, rad=10)
    for u in doors:
        for vv0, vv1 in ((vz(0.3), vz(2.55)), (1 - vz(2.55), 1 - vz(0.3))):
            P.seam(u, u + 0.04, vv0, vv1, w=4)
        both_glass(P, u + 0.008, u + 0.032, vz(1.3), vz(2.0), rad=6)
    P.grime(0.05, 0.25)
    P.save(TEX + f"tr_{name}")
    parts = [body]
    bx = a - 2.6
    for xc in (-bx, bx):
        parts += bogie(f"{name}b{xc}", xc, [-1.25, 1.25], 2.5)
    parts.append(box(f"{name}uf", L - 7.5, 2.2, 0.45, (0, 0, z0 - 0.05), M_DARK(), 0.04))
    if gangway:
        parts.append(box(f"{name}gw", 0.45, 1.5, 2.3, (a + 0.1, 0, z0 + 1.45), M_RUBBER(), 0.06))
    return join(name, parts)


def pass_coach():
    L = 24.3
    wins = [(0.07 + k * 0.078, 0.07 + k * 0.078 + 0.052) for k in range(11)]
    # pale grey with a blue band and a red line, as on the O'Z-Y it runs behind
    return coach("pcoach", L, 3.1, 3.4, 1.05, ((222, 226, 229), [(0.55, 0.9, (31, 79, 120)), (0.9, 0.96, (177, 34, 42))]), wins, [0.015, 0.945])


def emu_car():
    L = 25.6
    wins = [(0.04 + k * 0.068, 0.04 + k * 0.068 + 0.046) for k in range(14) if k % 5 != 2]
    E = Painter(256, 256, (46, 106, 59), rough=0.4, metal=0.1)        # the cab end of the commuter unit
    E.rect(0, 1, 0.45, 1, col=(231, 223, 196))
    E.rect(0, 1, 0.42, 0.45, col=(201, 164, 58))
    E.glass(0.1, 0.46, 0.55, 0.8, rad=8, lit=False)
    E.glass(0.54, 0.9, 0.55, 0.8, rad=8, lit=False)
    for x in (0.2, 0.8):
        E.d["c"].ellipse(E.box(x - 0.045, x + 0.045, 0.26, 0.34), fill=(244, 240, 218))
    E.rect(0, 1, 0, 0.06, col=(36, 39, 43))
    E.grime(0.05, 0.2)
    E.save(TEX + "tr_emu_end")
    return coach("emu", L, 3.3, 3.3, 1.1, ((46, 106, 59), [(1.5, 2.65, (231, 223, 196)), (1.4, 1.5, (201, 164, 58))]), wins, [0.23, 0.69], endmat="tr_emu_end", gangway=False)


def end_texture():
    E = Painter(256, 256, (205, 208, 212), rough=0.6)
    E.rect(0.35, 0.65, 0.08, 0.92, col=(40, 44, 48))
    E.save(TEX + "tr_coach_end")


def boxcar():
    L, w, h, z0 = 13.9, 3.15, 3.55, 1.05
    bm_pts = [(-L / 2, 0), (L / 2, 0), (L / 2, h - 0.25), (L / 2 - 0.2, h), (-L / 2 + 0.2, h), (-L / 2, h - 0.25)]
    # a box: extrude the side outline across the width
    body = profile_body("box", bm_pts, w, 0.0, 0.0, [mat("tr_box", tex=TEX + "tr_box"), mat("tr_box", tex=TEX + "tr_box")], False, z0)
    P = Painter(1024, 256, (106, 61, 42), rough=0.65, metal=0.1, seed=11)
    for x in np.arange(0, 1, 0.033):
        P.rect(x, x + 0.007, 0.04, 0.96, col=(78, 45, 31), h=150)
    P.seam(0.38, 0.62, 0.06, 0.92, w=6)
    P.rect(0.1, 0.19, 0.46, 0.51, col=(240, 240, 235))
    P.rect(0.1, 0.16, 0.39, 0.43, col=(240, 240, 235))
    P.rect(0.78, 0.86, 0.46, 0.51, col=(240, 240, 235))
    P.rect(0, 1, 0.99, 1, col=(120, 110, 100))
    P.grime(0.1, 0.4)
    P.save(TEX + "tr_box")
    parts = [body]
    for xc in (-4.4, 4.4):
        parts += bogie(f"bx{xc}", xc, [-0.92, 0.92], 1.85)
    parts.append(box("bxf", L, 2.4, 0.3, (0, 0, z0 - 0.15), M_DARK()))
    return join("box", parts)


def tank():
    L, r = 13.9, 1.5
    parts = [cyl("tk", r, L - 0.9, (0, 0, 1.2 + r), mat("tr_tank", (0.12, 0.125, 0.13), 0.45, 0.35), "X", 40)]
    import mathutils
    for sx in (-1, 1):
        s = cyl(f"tkc{sx}", r, 0.5, (sx * (L - 0.9) / 2, 0, 1.2 + r), mat("tr_tank"), "X", 40)
        parts.append(s)
    parts.append(cyl("tkd", 0.45, 0.5, (0, 0, 1.2 + 2 * r + 0.2), mat("tr_tank"), "Z", 16))
    parts.append(box("tkf", L - 0.3, 2.5, 0.35, (0, 0, 1.0), M_DARK()))
    for xc in (-4.4, 4.4):
        parts += bogie(f"tk{xc}", xc, [-0.92, 0.92], 1.85)
    parts.append(box("tkw", 1.0, 3.0, 0.08, (0, 0, 1.2 + 2 * r + 0.02), M_STEEL()))
    return join("tank", parts)


def gondola():
    L, w, h, z0 = 13.9, 3.2, 2.1, 1.05
    t = 0.08
    parts = []
    gm = mat("tr_gond", (0.33, 0.21, 0.15), 0.7, 0.15)
    for sy in (-1, 1):
        parts.append(box(f"gs{sy}", L, t, h, (0, sy * (w / 2 - t / 2), z0 + h / 2), gm))
        for x in np.arange(-L / 2 + 0.6, L / 2, 1.2):
            parts.append(box(f"gr{sy}{x}", 0.1, 0.05, h, (x, sy * (w / 2 + 0.02), z0 + h / 2), gm))
    for sx in (-1, 1):
        parts.append(box(f"ge{sx}", t, w, h, (sx * (L / 2 - t / 2), 0, z0 + h / 2), gm))
    parts.append(box("gf", L, w, 0.3, (0, 0, z0 + 0.15), gm))
    parts.append(box("gload", L - 0.3, w - 0.3, 0.5, (0, 0, z0 + h - 0.35), mat("coal", (0.03, 0.03, 0.03), 0.9), 0.15))
    for xc in (-4.4, 4.4):
        parts += bogie(f"gd{xc}", xc, [-0.92, 0.92], 1.85)
    return join("gond", parts)


# ---------------------------------------------------------------- interiors, for walking through a passenger train
M_WALL = lambda: mat("int_wall", (0.78, 0.76, 0.71), 0.6)
M_CEIL = lambda: mat("int_ceil", (0.88, 0.88, 0.86), 0.5)
M_FLOOR = lambda: mat("int_floor", (0.2, 0.21, 0.23), 0.8)
M_AISLE = lambda: mat("int_aisle", (0.32, 0.1, 0.09), 0.9)
M_LIGHT = lambda: mat("int_light", (1, 0.97, 0.9), 0.5)
M_FRAME = lambda: mat("int_frame", (0.3, 0.31, 0.33), 0.4, 0.6)


def seat(pref, x, y, facing, m, wid=0.46, zf=0.0):
    f = facing
    return [box(pref + "c", 0.48, wid, 0.13, (x, y, zf + 0.44), m, 0.04, seg=1),
            box(pref + "b", 0.1, wid, 0.72, (x - f * 0.24, y, zf + 0.84), m, 0.04, rot=("Y", -f * 0.2), seg=1),
            box(pref + "h", 0.12, wid * 0.7, 0.18, (x - f * 0.31, y, zf + 1.28), m, 0.04, rot=("Y", -f * 0.2), seg=1),
            box(pref + "l", 0.36, 0.05, 0.42, (x, y + (wid / 2 + 0.03) * (1 if y > 0 else -1), zf + 0.22), M_FRAME())]


def side_walls(pref, x0, x1, yw, zf, zc, wins, wz):
    """both side walls from x0 to x1 with window openings (x ranges) between heights wz"""
    parts = []
    for sy in (-1, 1):
        y = sy * yw
        parts.append(box(f"{pref}lo{sy}", x1 - x0, 0.06, wz[0] - zf, ((x0 + x1) / 2, y, (zf + wz[0]) / 2), M_WALL()))
        parts.append(box(f"{pref}hi{sy}", x1 - x0, 0.06, zc - wz[1], ((x0 + x1) / 2, y, (wz[1] + zc) / 2), M_WALL()))
        edges = [x0] + [e for w in sorted(wins) for e in w] + [x1]
        for i in range(0, len(edges), 2):
            a, b = edges[i], edges[i + 1]
            if b - a > 0.01:
                parts.append(box(f"{pref}p{sy}{i}", b - a, 0.06, wz[1] - wz[0], ((a + b) / 2, y, (wz[0] + wz[1]) / 2), M_WALL()))
        for w in wins:      # a thin frame round each window
            parts.append(box(f"{pref}fs{sy}{w[0]:.2f}", w[1] - w[0] + 0.06, 0.08, 0.04, ((w[0] + w[1]) / 2, y, wz[0]), M_FRAME()))
    return parts


def end_wall(pref, x, yw, zf, zc, door=0.8, dh=2.0):
    return [box(pref + "a", 0.06, yw - door / 2, zc - zf, (x, (yw + door / 2) / 2, (zf + zc) / 2), M_WALL()),
            box(pref + "b", 0.06, yw - door / 2, zc - zf, (x, -(yw + door / 2) / 2, (zf + zc) / 2), M_WALL()),
            box(pref + "c", 0.06, door, zc - zf - dh, (x, 0, (zf + dh + zc) / 2), M_WALL())]


def tunnel(pref, a, sx, zf, ln):
    """the covered gangway to the next car: a floor plate, bellows walls and a roof, beyond the end door"""
    x = sx * (a + ln / 2 - 0.05)
    return [box(pref + "tf", ln + 0.1, 0.95, 0.04, (x, 0, zf - 0.02), M_STEEL()),
            box(pref + "tw1", ln + 0.1, 0.05, 2.05, (x, 0.5, zf + 1.02), M_RUBBER()), box(pref + "tw2", ln + 0.1, 0.05, 2.05, (x, -0.5, zf + 1.02), M_RUBBER()),
            box(pref + "tr", ln + 0.1, 1.05, 0.05, (x, 0, zf + 2.05), M_RUBBER())]


def saloon(name, L, w_in, zf, zc, wins_u, wz, vest, seatm, pitch, cols):
    a = L / 2
    yw = w_in / 2
    wins = [((u0 - 0.5) * L, (u1 - 0.5) * L) for u0, u1 in wins_u]
    parts = [box(f"{name}fl", L - 0.1, w_in, 0.05, (0, 0, zf - 0.025), M_FLOOR()),
             box(f"{name}ai", L - 0.2, 0.62, 0.01, (0, 0, zf + 0.005), M_AISLE()),
             box(f"{name}ce", L - 0.1, w_in, 0.04, (0, 0, zc), M_CEIL())]
    for sy in (-1, 1):      # the ceiling's curved edges as two sloped panels
        parts.append(box(f"{name}cv{sy}", L - 0.1, 0.36, 0.04, (0, sy * (yw - 0.16), zc - 0.12), M_CEIL(), rot=("X", sy * 0.6)))
        parts.append(box(f"{name}rk{sy}", L - 2 * vest - 0.4, 0.38, 0.03, (0, sy * (yw - 0.25), zf + 1.9), M_STEEL()))
    parts.append(box(f"{name}lt", L - 2 * vest, 0.16, 0.03, (0, 0, zc - 0.03), M_LIGHT()))
    parts += side_walls(name, -a + 0.05, a - 0.05, yw, zf, zc, wins, wz)
    parts += end_wall(name + "e1", a - 0.05, yw, zf, zc) + end_wall(name + "e2", -a + 0.05, yw, zf, zc)
    parts += end_wall(name + "v1", a - vest, yw, zf, zc) + end_wall(name + "v2", -a + vest, yw, zf, zc)
    parts += tunnel(name, a, 1, zf, 0.55 if L > 20 else 0.2)
    n = int((L - 2 * vest - 0.6) / pitch)
    x = -a + vest + 0.55
    for r in range(n):
        f = 1 if x < 0 else -1       # seats face the middle of the car
        for y in cols:
            parts += seat(f"{name}s{r}{y}", x + 0.3, y, f, seatm, zf=zf)
        x += pitch
    return join(name, parts)


def loco_interior(name, L, w_in, zf, zc, cabs, cab_len, side_win, wz):
    """the driver's cab (both ends where there are two) and the machine room between, with a corridor through it"""
    a = L / 2
    yw = w_in / 2
    parts = [box(f"{name}fl", L - 0.6, w_in, 0.05, (0, 0, zf - 0.025), M_FLOOR()), box(f"{name}ce", L - 0.6, w_in - 0.3, 0.04, (0, 0, zc), M_CEIL())]
    mr0, mr1 = (-a + cab_len if -1 in cabs else -a + 0.3), (a - cab_len if 1 in cabs else a - 0.3)
    parts += side_walls(name + "m", mr0, mr1, yw, zf, zc, [], (zf + 0.9, zf + 1.6))
    eq = mat("int_equip", (0.5, 0.53, 0.55), 0.5, 0.3)
    x = mr0 + 0.4
    while x < mr1 - 1.2:       # equipment cabinets on both sides of the corridor
        for sy in (-1, 1):
            parts.append(box(f"{name}eq{x:.1f}{sy}", 1.1, yw - 0.42, zc - zf - 0.1, (x + 0.55, sy * (yw + 0.42) / 2, (zf + zc) / 2 - 0.05), eq, 0.02))
        x += 1.2
    parts.append(box(f"{name}lt", mr1 - mr0, 0.12, 0.03, (0, 0, zc - 0.03), M_LIGHT()))
    for sx in cabs:
        xb = sx * (a - cab_len)
        parts += end_wall(f"{name}cw{sx}", xb, yw, zf, zc, door=0.7)
        parts += side_walls(f"{name}cs{sx}", min(xb, sx * (a - 0.9)), max(xb, sx * (a - 0.9)), yw, zf, zc, [tuple(sorted((sx * side_win[0], sx * side_win[1])))], wz)
        dm = mat("int_desk", (0.16, 0.17, 0.18), 0.6, 0.2)
        parts.append(box(f"{name}dk{sx}", 0.8, w_in - 0.3, 0.95, (sx * (a - 1.25), 0, zf + 0.47), dm, 0.05))
        parts.append(box(f"{name}dp{sx}", 0.5, w_in - 0.5, 0.06, (sx * (a - 1.05), 0, zf + 1.0), dm, 0.02, rot=("Y", sx * 0.35)))
        for y in (-0.6, 0.6):
            parts += seat(f"{name}cs{sx}{y}", sx * (a - 2.0), y, sx, mat("int_cabseat", (0.12, 0.12, 0.13), 0.8), 0.5, zf)
    parts += tunnel(name, a, -1, zf, 0.55)         # towards the coaches behind
    return join(name, parts)


def interiors():
    out = []
    # O'Z-Y coach: windows as on the outside, 2 + 2 seats
    wins = [(0.07 + k * 0.078, 0.07 + k * 0.078 + 0.052) for k in range(11)]
    out.append(saloon("int_pcoach", 24.3, 2.92, 1.3, 3.72, wins, (1.05 + 1.15, 1.05 + 2.05), 1.6, mat("int_seat", (0.07, 0.14, 0.32), 0.9), 1.05, [-1.08, -0.6, 0.6, 1.08]))
    wins = [(0.2 + k * 0.118, 0.2 + k * 0.118 + 0.085) for k in range(6)]
    out.append(saloon("int_talgo", 13.14, 2.72, 0.8, 2.95, wins, (0.35 + 1.2, 0.35 + 1.95), 1.2, mat("int_seat_t", (0.11, 0.13, 0.2), 0.85), 1.0, [-0.98, -0.5, 0.5, 0.98]))
    wins = [(0.04 + k * 0.068, 0.04 + k * 0.068 + 0.046) for k in range(14) if k % 5 != 2]
    out.append(saloon("int_emu", 25.6, 3.12, 1.35, 3.8, wins, (1.1 + 1.15, 1.1 + 2.05), 2.0, mat("int_seat_e", (0.36, 0.22, 0.12), 0.7), 1.9, [-1.2, -0.75, 0.6, 1.1]))
    out.append(loco_interior("int_ozy", 22.73, 2.9, 1.55, 3.9, [-1, 1], 2.6, (22.73 * 0.4, 22.73 * 0.445), (0.9 + 0.6 * 3.25, 0.9 + 0.8 * 3.25)))
    out.append(loco_interior("int_talgo_head", 20.0, 2.7, 1.1, 3.55, [1], 7.2, (20.0 * (0.575 - 0.5 - 0.02), 20.0 * (0.575 - 0.5 + 0.04)), (0.55 + 1.55, 0.55 + 2.23)))
    # Hyundai Rotem EMU: economy 2 + 2 seats; the end car has the cab in its nose and a saloon behind
    fl, wz = 1.25, (HSR_Z0 + 1.6, HSR_Z0 + 2.42)
    L = 23.9
    out.append(saloon("int_hsr_car", L, 2.9, fl, 3.5, [((x0 + L / 2) / L, (x1 + L / 2) / L) for x0, x1 in HSR_WIN_CAR], wz, 1.5, mat("int_seat_h", (0.1, 0.2, 0.3), 0.85), 1.0, [-1.05, -0.58, 0.58, 1.05]))
    L, ls = 26.0, 16.0
    sal = saloon("int_hsr_sal", ls, 2.9, fl, 3.5, [((x0 + 4.9 + ls / 2) / ls, (x1 + 4.9 + ls / 2) / ls) for x0, x1 in HSR_WIN_HEAD if x1 < 2.9], wz, 1.3, mat("int_seat_h"), 1.0, [-1.05, -0.58, 0.58, 1.05])
    for v in sal.data.vertices:
        v.co.x -= 4.9
    a = L / 2
    cab = [box("ihc_fl", 6.0, 2.6, 0.05, (a - 6.0, 0, fl - 0.025), M_FLOOR()),
           box("ihc_dk", 0.9, 2.3, 0.9, (a - 5.2, 0, fl + 0.45), mat("int_desk", (0.16, 0.17, 0.18), 0.6, 0.2), 0.05),
           box("ihc_dp", 0.6, 2.0, 0.06, (a - 4.95, 0, fl + 0.95), mat("int_desk"), 0.02, rot=("Y", 0.4))]
    cab += seat("ihc_s", a - 6.4, 0.55, 1, mat("int_cabseat", (0.12, 0.12, 0.13), 0.8), 0.5, fl)
    cab += end_wall("ihc_w", a - 8.0, 1.45, fl, 3.3, door=0.7)
    out.append(join("int_hsr_head", [sal] + cab))
    return out


# ---------------------------------------------------------------- build all and export
end_texture()
models = [talgo_head(), talgo_coach(), hsr_head(), hsr_car(), ozy(), vl80(), pass_coach(), emu_car(), boxcar(), tank(), gondola()] + interiors()
for ob in models:
    ob.data.materials.update()
META = {
    "talgo_head": dict(len=20.0, bog=[-6.4, 6.4], ax=[-1.35, 1.35], r=0.5, panto=[[-3.0, 4.12]], top=4.0),
    "talgo_coach": dict(len=13.14, bog=[-6.0], ax=[0], r=0.44, top=3.35),
    "hsr_head": dict(len=26.0, bog=[-9.5, 8.6], ax=[-1.3, 1.3], r=0.43, top=3.9),
    "hsr_car": dict(len=23.9, bog=[-9.2, 9.2], ax=[-1.3, 1.3], r=0.43, panto=[[-5.0, 3.95]], top=3.9),
    "int_hsr_head": dict(len=26.0, floor=1.25), "int_hsr_car": dict(len=23.9, floor=1.25),
    "ozy": dict(len=22.73, bog=[-7.0, 7.0], ax=[-1.9, 0, 1.9], r=0.625, panto=[[-5.5, 4.15]], top=4.15),
    "vl80": dict(len=16.42, bog=[-4.2, 4.2], ax=[-1.5, 1.5], r=0.625, panto=[[4.6, 4.3]], top=4.3),
    "pcoach": dict(len=24.3, bog=[-9.55, 9.55], ax=[-1.25, 1.25], r=0.475, top=4.45),
    "emu": dict(len=25.6, bog=[-10.2, 10.2], ax=[-1.25, 1.25], r=0.475, top=4.4),
    "box": dict(len=13.9, bog=[-4.4, 4.4], ax=[-0.92, 0.92], r=0.475, top=4.6),
    "tank": dict(len=13.9, bog=[-4.4, 4.4], ax=[-0.92, 0.92], r=0.475, top=4.4),
    "gond": dict(len=13.9, bog=[-4.4, 4.4], ax=[-0.92, 0.92], r=0.475, top=3.15),
    "int_pcoach": dict(len=24.3, floor=1.3), "int_talgo": dict(len=13.14, floor=0.8), "int_emu": dict(len=25.6, floor=1.35),
    "int_ozy": dict(len=22.73, floor=1.55), "int_talgo_head": dict(len=20.0, floor=1.1),
}
TEXTURED = sorted({m.name for ob in models for m in ob.data.materials if os.path.exists(TEX + m.name + "_c.jpg")})
json.dump({"models": META, "textured": TEXTURED}, open(REPO + "geo/trains.json", "w"), indent=1)
info = {ob.name: dict(tris=sum(len(p.vertices) - 2 for p in ob.data.polygons), mats=[m.name for m in ob.data.materials]) for ob in models}
print(json.dumps(info))
if not RENDER:
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", use_selection=True, export_image_format="NONE", export_yup=True, export_apply=True, export_normals=True, export_texcoords=True, export_materials="EXPORT")
    print("exported", OUT, os.path.getsize(OUT))
