"""Road vehicles for the simulator, built in Blender (bpy): a compact sedan, a microvan and a small cab-over truck,
the kinds most seen on Uzbek roads (generic shapes, no brand details). Front at +X, up Z, ground at Z = 0.
Each vehicle is two objects: <name>_body (the paint, tinted per car by the simulator) and <name>_trim
(glass, lamps, bumpers, grille, tyres' arches). The wheels are drawn by the simulator (cars.json gives them)."""
import bpy, bmesh, math, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.argv = [a for a in sys.argv if a != "--render"]
exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "make_trains.py")).read().split("# ---------------------------------------------------------------- Talgo 250")[0])

OUTC = REPO + "geo/cars.glb"
PAINT = lambda: mat("car_paint", (0.85, 0.85, 0.85), 0.28, 0.5)
GL = lambda: mat("car_glass", (0.015, 0.02, 0.025), 0.05, 0.85)
PL = lambda: mat("car_plastic", (0.04, 0.04, 0.045), 0.65, 0.0)
HL = lambda: mat("car_head", (0.9, 0.9, 0.85), 0.15, 0.6)
TL = lambda: mat("car_tail", (0.55, 0.03, 0.03), 0.25, 0.1)
CH = lambda: mat("car_chrome", (0.7, 0.7, 0.72), 0.2, 1.0)


def rbox_loft(name, prof, w_of, m, n=40, nT=4.5, nB=6):
    """a rounded body lofted along X through sections (bottom, top) from prof(x), width from w_of(x)"""
    xs = [prof[0][0] + (prof[-1][0] - prof[0][0]) * i / n for i in range(n + 1)]
    def lerp(x, col):
        for (x0, *a), (x1, *b) in zip(prof, prof[1:]):
            if x0 <= x <= x1:
                f = (x - x0) / ((x1 - x0) or 1)
                return a[col] + (b[col] - a[col]) * f
        return prof[-1][col + 1]
    secs = [[(y, z) for y, z in superring(w_of(x) / 2, lerp(x, 0), lerp(x, 1), nT, nB, 40)] for x in xs]
    L = xs[-1] - xs[0]
    ob = loft(name, xs, secs, L, [m, m])
    ob.location.x = 0
    return ob


def split_cabin(ob, belt, paint_name, glass_name, bx=None):
    """split a lofted cabin into its painted part (roof, pillars) and its glass; returns (paint object, glass object)"""
    import mathutils
    gl = ob.copy(); gl.data = ob.data.copy(); scene.collection.objects.link(gl)
    def is_paint(f):
        n, c = f.normal, f.calc_center_median()
        return (n.z > 0.72 and abs(n.x) < 0.42) or c.z < belt + 0.05 or (abs(n.y) > 0.45 and abs(n.x) > 0.3) or (bx is not None and abs(n.y) > 0.6 and abs(c.x - bx) < 0.05)
    for o, keep_paint in ((ob, True), (gl, False)):
        bm = bmesh.new(); bm.from_mesh(o.data); bm.normal_update()
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if is_paint(f) != keep_paint], context="FACES")
        bm.to_mesh(o.data); bm.free()
    ob.data.materials.clear(); ob.data.materials.append(PAINT())
    gl.data.materials.clear(); gl.data.materials.append(GL())
    for o in (ob, gl):
        for pl in o.data.polygons: pl.material_index = 0
    return ob, gl


def sedan():
    L, W, H, wb, r = 4.48, 1.73, 1.51, 2.62, 0.31
    a = L / 2
    # lower body: bottom and top (belt line: hood, then the belt along the cabin, then the trunk)
    low = [(-a, 0.38, 0.86), (-a + 0.25, 0.3, 0.98), (-1.2, 0.27, 1.0), (1.05, 0.27, 0.95), (a - 0.35, 0.3, 0.82), (a, 0.42, 0.7)]
    body = rbox_loft("sedan_body", low, lambda x: W * (0.93 + 0.07 * (1 - (abs(x) / a) ** 4)), PAINT(), 40, 7, 8)
    # the cabin: from the foot of the windscreen to the rear window; its roof and pillars painted, the rest glass
    cab = [(-1.62, 0.9, 0.97), (-1.0, 0.9, 1.45), (0.3, 0.9, 1.5), (1.02, 0.9, 0.96)]
    cabo = rbox_loft("sedan_gh", cab, lambda x: W * (0.88 - 0.03 * abs(x)), GL(), 30, 3.2, 8)
    cp, glass = split_cabin(cabo, 0.97, "car_paint", "car_glass", bx=-0.3)
    parts = [glass]
    for sy in (-1, 1):
        parts.append(box(f"s_m{sy}", 0.14, 0.12, 0.08, (0.6, sy * (W / 2 + 0.05), 1.03), PAINT(), 0.02))
        parts.append(box(f"s_h{sy}", 0.12, 0.34, 0.13, (a - 0.06, sy * 0.58, 0.78), HL(), 0.03))
        parts.append(box(f"s_t{sy}", 0.08, 0.34, 0.14, (-a + 0.05, sy * 0.58, 0.82), TL(), 0.03))
    parts.append(box("s_gr", 0.06, 0.62, 0.14, (a - 0.02, 0, 0.58), PL(), 0.02))
    parts.append(box("s_fb", 0.18, W * 0.96, 0.2, (a - 0.08, 0, 0.42), PAINT(), 0.06))
    parts.append(box("s_rb", 0.16, W * 0.96, 0.22, (-a + 0.08, 0, 0.46), PAINT(), 0.06))
    parts.append(box("s_pl", 0.02, 0.52, 0.11, (-a - 0.01, 0, 0.62), mat("car_plate", (0.9, 0.9, 0.9), 0.5)))
    for sx in (-1, 1):
        for sy in (-1, 1):
            parts.append(cyl(f"s_arch{sx}{sy}", r + 0.05, 0.08, (sx * wb / 2, sy * (W / 2 - 0.08), r), PL(), "Y", 18))
    return join("sedan_body", [body, cp]), join("sedan_trim", parts), dict(len=L, wb=wb, r=r, track=W - 0.27)


def microvan():
    L, W, H, wb, r = 3.5, 1.4, 1.9, 1.84, 0.27
    a = L / 2
    low = [(-a, 0.3, 1.85), (-a + 0.08, 0.28, 1.9), (a - 0.55, 0.28, 1.9), (a - 0.12, 0.3, 1.05), (a, 0.34, 0.8)]
    body = rbox_loft("van_body", low, lambda x: W, PAINT(), 40, 6, 8)
    parts = []
    for sy in (-1, 1):       # side windows, windscreen
        parts.append(box(f"v_w{sy}", 1.9, 0.02, 0.5, (-0.25, sy * (W / 2 + 0.005), 1.42), GL()))
        parts.append(box(f"v_h{sy}", 0.06, 0.22, 0.14, (a - 0.02, sy * 0.48, 0.74), HL(), 0.02))
        parts.append(box(f"v_t{sy}", 0.05, 0.14, 0.3, (-a - 0.005, sy * 0.58, 0.95), TL(), 0.02))
    parts.append(box("v_ws", 0.02, W * 0.86, 0.62, (a - 0.36, 0, 1.45), GL(), rot=("Y", -0.55)))
    parts.append(box("v_rw", 0.02, W * 0.8, 0.5, (-a - 0.005, 0, 1.45), GL()))
    parts.append(box("v_fb", 0.12, W * 0.98, 0.18, (a - 0.02, 0, 0.4), PL(), 0.04))
    parts.append(box("v_rb", 0.1, W * 0.98, 0.18, (-a + 0.02, 0, 0.4), PL(), 0.04))
    parts.append(box("v_pl", 0.02, 0.44, 0.1, (-a - 0.02, 0, 0.62), mat("car_plate", (0.9, 0.9, 0.9), 0.5)))
    for sx in (-1, 1):
        for sy in (-1, 1):
            parts.append(cyl(f"v_arch{sx}{sy}", r + 0.04, 0.06, (sx * wb / 2, sy * (W / 2 - 0.06), r), PL(), "Y", 16))
    return join("van_body", [body]), join("van_trim", parts), dict(len=L, wb=wb, r=r, track=W - 0.2)


def truck():
    L, W, wb, r = 6.0, 2.0, 3.4, 0.4
    a = L / 2
    cab = [(a - 1.7, 0.55, 2.35), (a - 0.35, 0.55, 2.35), (a - 0.05, 0.6, 1.4), (a, 0.65, 1.0)]
    body = rbox_loft("truck_body", cab, lambda x: W - 0.05, PAINT(), 24, 6, 8)
    parts = [box("t_box", L - 1.85, W + 0.05, 2.1, (-0.9, 0, 1.0 + 1.05), mat("truck_box", (0.78, 0.79, 0.8), 0.5, 0.2), 0.04),
             box("t_fr", L - 0.2, 0.9, 0.22, (-0.1, 0, 0.78), PL()),
             box("t_ws", 0.02, W * 0.86, 0.75, (a - 0.24, 0, 1.9), GL(), rot=("Y", -0.22))]
    for sy in (-1, 1):
        parts.append(box(f"t_sw{sy}", 0.75, 0.02, 0.5, (a - 0.9, sy * (W / 2 - 0.02), 1.95), GL()))
        parts.append(box(f"t_h{sy}", 0.06, 0.32, 0.16, (a - 0.01, sy * 0.7, 0.88), HL(), 0.02))
        parts.append(box(f"t_t{sy}", 0.05, 0.22, 0.12, (-a + 0.01, sy * 0.8, 0.95), TL(), 0.02))
        parts.append(box(f"t_m{sy}", 0.06, 0.08, 0.32, (a - 0.35, sy * (W / 2 + 0.2), 1.85), PL()))
    parts.append(box("t_gr", 0.04, 1.2, 0.3, (a, 0, 1.15), PL(), 0.02))
    parts.append(box("t_fb", 0.16, W, 0.25, (a - 0.02, 0, 0.55), PL(), 0.04))
    return join("truck_body", [body]), join("truck_trim", parts), dict(len=L, wb=wb, r=r, track=W - 0.3, wheels_rear_dual=True)


vehicles = {}
for fn, nm in ((sedan, "sedan"), (microvan, "van"), (truck, "truck")):
    b, t, meta = fn()
    vehicles[nm] = meta
objs = [o for o in bpy.data.objects if o.name.endswith("_body") or o.name.endswith("_trim")]
print(json.dumps({o.name: sum(len(p.vertices) - 2 for p in o.data.polygons) for o in objs}))
json.dump(vehicles, open(REPO + "geo/cars.json", "w"), indent=1)
if "--rcars" in sys.argv:
    pass
else:
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=OUTC, export_format="GLB", use_selection=True, export_image_format="NONE", export_yup=True, export_apply=True, export_materials="EXPORT")
    print("exported", OUTC, os.path.getsize(OUTC))
