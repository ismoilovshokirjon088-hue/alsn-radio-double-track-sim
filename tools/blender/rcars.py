import sys, os, math
sys.argv += ["--rcars"]
exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "make_cars.py")).read())
import bpy, mathutils
offs = {"sedan": (0, 0), "van": (-1, 4.2), "truck": (-8, 3.0)}
for nm, (ox, oy) in offs.items():
    for suf in ("_body", "_trim"):
        o = bpy.data.objects[nm + suf]; o.location = (ox, oy, 0)
    m = vehicles[nm]
    for sx in (-1, 1):
        for sy in (-1, 1):
            c = cyl(f"w{nm}{sx}{sy}", m["r"], 0.2, (ox + sx * m["wb"] / 2 - (0.6 if nm == "truck" and sx < 0 else 0), oy + sy * m["track"] / 2, m["r"]), mat("tyre", (0.03, 0.03, 0.03), 0.8), "Y", 24)
bpy.data.objects["sedan_body"].data.materials[0].node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.9, 0.9, 0.9, 1)
bpy.ops.mesh.primitive_plane_add(size=80); bpy.context.active_object.data.materials.append(mat("asph", (0.08, 0.08, 0.085), 0.8))
w = bpy.data.worlds.new("w"); scene.world = w; w.use_nodes = True; nt = w.node_tree; bg = nt.nodes["Background"]
sky = nt.nodes.new("ShaderNodeTexSky")
for t in ("MULTIPLE_SCATTERING", "NISHITA"):
    try: sky.sky_type = t; break
    except Exception: pass
sky.sun_elevation = math.radians(30); nt.links.new(sky.outputs["Color"], bg.inputs["Color"]); bg.inputs["Strength"].default_value = 0.12
s = bpy.data.lights.new("s", "SUN"); s.energy = 4; so = bpy.data.objects.new("s", s); scene.collection.objects.link(so); so.rotation_euler = (math.radians(55), 0, math.radians(200))
cam = bpy.data.cameras.new("c"); cam.lens = 40; co = bpy.data.objects.new("c", cam); scene.collection.objects.link(co); scene.camera = co
co.location = (7.5, -11, 2.6); d = mathutils.Vector((0, 0, 0.9)) - co.location; co.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
r = scene.render; r.engine = "CYCLES"; scene.cycles.samples = 24; scene.cycles.use_denoising = True; r.resolution_x, r.resolution_y = 1200, 700
scene.view_settings.view_transform = "AgX"; scene.view_settings.exposure = -0.6
r.filepath = "/home/user/blend/out/cars.png"; bpy.ops.render.render(write_still=True); print("rendered")
