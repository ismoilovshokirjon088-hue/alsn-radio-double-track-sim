"""Cycles beauty renders of the train models on a piece of track, to check them and to show them.
usage: python3 render.py <shot> [samples]   shots: talgo, ozy, vl80, freight, pass, all"""
import sys, math, os
sys.argv += ["--render"]
shot = sys.argv[1]
samples = int(sys.argv[2]) if len(sys.argv) > 2 and sys.argv[2].isdigit() else 48
exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "make_trains.py")).read())
import bpy, mathutils

byname = {ob.name: ob for ob in models}
for ob in models:
    ob.hide_render = True


def place(name, x, flip=False):
    src = byname[name]
    ob = src.copy()
    ob.data = src.data
    scene.collection.objects.link(ob)
    ob.location = (x, 0, 0)
    ob.rotation_euler = (0, 0, math.pi if flip else 0)
    ob.hide_render = False
    return ob


def train(seq, gap=1.0):
    x = 0
    for name, L, flip in seq:
        place(name, x - L / 2, flip)
        x -= L + gap


# ground, ballast, sleepers and rails
def slab(name, sx, sy, sz, loc, col, rough=0.9):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    o = bpy.context.active_object
    o.scale = (sx, sy, sz)
    o.name = name
    o.data.materials.append(mat(name + "_m", col, rough))
    return o


slab("ground", 600, 600, 0.1, (0, 0, -0.75), (0.36, 0.3, 0.22))
bpy.ops.mesh.primitive_cube_add(size=1, location=(-100, 0, -0.45))
bal = bpy.context.active_object
bal.scale = (400, 4.2, 0.5)
bal.data.materials.append(mat("ballast", (0.27, 0.25, 0.23), 0.95))
sl_m = mat("sleeper", (0.42, 0.41, 0.39), 0.9)
for i in range(-300, 60):
    slab(f"sl{i}", 0.28, 2.7, 0.18, (i * 0.6, 0, -0.12), (0.42, 0.41, 0.39))
for sy in (-0.76, 0.76):
    slab(f"rail{sy}", 400, 0.07, 0.15, (-100, sy, -0.07), (0.4, 0.38, 0.36), 0.35)
# a second track beside it
for i in range(-300, 60, 1):
    pass

world = bpy.data.worlds.new("w")
scene.world = world
world.use_nodes = True
nt = world.node_tree
bg = nt.nodes["Background"]
try:
    sky = nt.nodes.new("ShaderNodeTexSky")
    for t in ("MULTIPLE_SCATTERING", "NISHITA", "HOSEK_WILKIE"):
        try:
            sky.sky_type = t
            break
        except Exception:
            pass
    sky.sun_elevation = math.radians(28)
    sky.sun_rotation = math.radians(140)
    nt.links.new(sky.outputs["Color"], bg.inputs["Color"])
    bg.inputs["Strength"].default_value = 0.12
except Exception as e:
    print("sky", e)
    bg.inputs["Color"].default_value = (0.55, 0.7, 0.95, 1)
sun = bpy.data.lights.new("sun", "SUN")
sun.energy = 4.0
sun.angle = math.radians(1.2)
so = bpy.data.objects.new("sun", sun)
scene.collection.objects.link(so)
so.rotation_euler = (math.radians(58), 0, math.radians(140 + 90))

cam = bpy.data.cameras.new("cam")
cam.lens = 38
co = bpy.data.objects.new("cam", cam)
scene.collection.objects.link(co)
scene.camera = co


def look(pos, at):
    co.location = pos
    d = mathutils.Vector(at) - mathutils.Vector(pos)
    co.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()


r = scene.render
r.engine = "CYCLES"
scene.cycles.samples = samples
scene.cycles.use_denoising = True
scene.cycles.device = "CPU"
r.resolution_x, r.resolution_y = 1400, 760
r.image_settings.file_format = "PNG"
scene.view_settings.view_transform = "AgX"
scene.view_settings.exposure = -0.6
try:
    scene.view_settings.look = "AgX - Medium High Contrast"
except Exception:
    pass

OUTD = "/home/user/blend/out/"
os.makedirs(OUTD, exist_ok=True)
shots = []
if shot in ("talgo", "all"):
    train([("talgo_head", 20.0, False)] + [("talgo_coach", 13.14, False)] * 3, 0.1)
    shots.append(("talgo_34", (16, -9.5, 2.4), (-6, 0, 1.8)))
    shots.append(("talgo_side", (-14, -17, 2.0), (-14, 0, 1.8)))
    shots.append(("talgo_front", (22, -3.5, 1.4), (6, 0, 1.6)))
elif shot == "hsr":
    train([("hsr_head", 26.0, False)] + [("hsr_car", 23.9, False)] * 2, 0.5)
    shots.append(("hsr_34", (18, -10, 2.2), (-4, 0, 1.9)))
    shots.append(("hsr_side", (-20, -24, 2.0), (-20, 0, 1.9)))
    shots.append(("hsr_front", (24, -4, 1.3), (6, 0, 1.6)))
elif shot == "ozy":
    train([("ozy", 22.73, False), ("pcoach", 24.3, False), ("pcoach", 24.3, False)])
    shots.append(("ozy_34", (17, -10, 2.6), (-4, 0, 2.2)))
    shots.append(("ozy_side", (-18, -22, 2.2), (-18, 0, 2.2)))
elif shot == "vl80":
    train([("vl80", 16.42, False), ("vl80", 16.42, True), ("box", 13.9, False), ("tank", 13.9, False), ("gond", 13.9, False)])
    shots.append(("vl80_34", (14, -9.5, 2.6), (-5, 0, 2.2)))
    shots.append(("freight_side", (-40, -24, 3.0), (-40, 0, 2.0)))
elif shot == "int":
    place("int_pcoach", 0); place("int_pcoach", -25.3)
    shots.append(("int_pcoach", (10.5, 0.1, 1.3 + 1.62), (-5, 0, 1.3 + 1.2)))
    place("int_talgo", 40)
    shots.append(("int_talgo", (40 + 5.5, 0.1, 0.8 + 1.62), (30, 0, 0.8 + 1.2)))
    place("int_ozy", 80)
    shots.append(("int_ozy_cab", (80 + 9.6, -0.6, 1.55 + 1.6), (80 + 40, -0.6, 1.55 + 0.9)))
    shots.append(("int_ozy_mr", (80 + 7.0, 0, 1.55 + 1.6), (80 - 10, 0, 1.55 + 1.2)))
elif shot == "emu":
    train([("emu", 25.6, False), ("emu", 25.6, True)])
    shots.append(("emu_34", (16, -10, 2.6), (-4, 0, 2.2)))
for nm, pos, at in shots:
    look(pos, at)
    r.filepath = OUTD + nm + ".png"
    bpy.ops.render.render(write_still=True)
    print("rendered", r.filepath)
