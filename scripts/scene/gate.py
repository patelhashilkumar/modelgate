"""ModelGate: a steel wall with one round opening. Lights are rendered apart, so that the page can mix them live.
python gate.py [tall=1] [all=1] [layers=room,white,red]"""
from kit import *
import json

tall = ARGS.get("tall") == "1"
s = fresh(*((900, 1500) if tall else (1920, 1080)), 192, look="AgX - Medium High Contrast")
s.cycles.sample_clamp_indirect = 8
s.cycles.max_bounces = 8
world("#000000", 0)
TAU = math.pi * 2
# x = along the way of the requests (left to right), z = up. The wall stands across the way, at x = 0.
steel = mat("steel", "#8d9299", rough=0.30, metal=1)
n = noise_bump(steel, 3, 0.05, 8, 0.02, (0.4, 30, 0.4))
r = ramp(steel, n.outputs[0], [(0.3, "#585c62"), (0.7, "#a9aeb5")])
link(steel, r.outputs[0], bsdf(steel).inputs["Base Color"])
dark = mat("dark", "#5b6067", rough=0.36, metal=1)
noise_bump(dark, 26, 0.12, 6, 0.02)
bright = mat("bright", "#d9dde2", rough=0.14, metal=1)
floor_m = mat("floor", "#0b0c0e", rough=0.16, coat=0.4)
fn = noise_bump(floor_m, 0.8, 0.10, 9, 0.05)
fr = ramp(floor_m, fn.outputs[0], [(0.35, "#5c5c5c"), (0.65, "#8c8c8c")])
link(floor_m, fr.outputs[0], bsdf(floor_m).inputs["Roughness"])
bsdf(floor_m).inputs["Base Color"].default_value = (*rgb("#0b0c0e"), 1)
RAD, HZ, THICK = 1.55, 3.25, 1.5
box("floor", (120, 120, 0.2), (0, 0, -0.1), floor_m, 0)

# a drum of dark steel with a round opening, standing on a plinth
W2 = THICK / 2
drum = lathe("drum", [(RAD + 0.5, -W2), (RAD + 1.02, -W2), (RAD + 1.08, -W2 + 0.05), (RAD + 1.08, -W2 + 0.22), (RAD + 1.42, -W2 + 0.26), (RAD + 1.48, -W2 + 0.32), (RAD + 1.48, W2 - 0.32), (RAD + 1.42, W2 - 0.26), (RAD + 1.08, W2 - 0.22), (RAD + 1.08, W2 - 0.05), (RAD + 1.02, W2), (RAD + 0.5, W2)], dark, 220)
drum.rotation_euler = (0, math.pi / 2, 0)
drum.location = (0, 0, HZ)
sm = drum.modifiers.new("e", "EDGE_SPLIT")
sm.split_angle = math.radians(35)
for i in range(36):
    t = i / 36 * TAU
    o = box("rib", (THICK - 0.75, 0.16, 0.16), (0, math.cos(t) * (RAD + 1.52), HZ + math.sin(t) * (RAD + 1.52)), steel, 0.03, (t, 0, 0))
box("plinth", (THICK + 1.1, 3.6, 0.5), (0, 0, 0.12), dark, 0.06)
box("saddle", (THICK - 0.5, 2.7, 0.8), (0, 0, 0.3), steel, 0.08)
# stepped rings around the hole, like a bank vault
for i, (R, rr, xx, m) in enumerate([(RAD + 0.36, 0.17, -THICK / 2 - 0.02, steel), (RAD + 0.36, 0.17, THICK / 2 + 0.02, steel), (RAD + 0.72, 0.05, -THICK / 2 - 0.02, bright), (RAD + 0.72, 0.05, THICK / 2 + 0.02, bright)]):
    torus("ring", R, rr, (xx, 0, HZ), m, (0, math.pi / 2, 0), 200, 40)
tube = lathe("sleeve", [(RAD + 0.52, -THICK / 2 - 0.1), (RAD + 0.12, -THICK / 2 - 0.1), (RAD + 0.12, THICK / 2 + 0.1), (RAD + 0.52, THICK / 2 + 0.1)], steel, 200)
tube.rotation_euler = (0, math.pi / 2, 0)
tube.location = (0, 0, HZ)
for i in range(20):
    t = (i + 0.5) / 20 * TAU
    for sd in (-1, 1):
        cyl("bolt", 0.10, 0.07, (sd * (W2 + 0.03), math.cos(t) * (RAD + 0.93), HZ + math.sin(t) * (RAD + 0.93)), bright, (0, math.pi / 2, 0), 0.02, 6)
# a rail in the floor on both sides
for y in (-0.55, 0.55):
    box("rail", (60, 0.10, 0.10), (0, y, 0.05), bright, 0.03)

# the light rings, set into the sleeve
rings = {}
for name, col, xx in (("white", "#cfe6ff", -THICK / 2 - 0.16), ("red", "#ff1e0a", -THICK / 2 - 0.16)):
    m = mat(name, "#000", emit=col, power=0)
    rings[name] = m
    t = torus(name, RAD + 0.12, 0.055, (xx, 0, HZ), m, (0, math.pi / 2, 0), 200, 20)
    t2 = torus(name, RAD + 0.12, 0.055, (-xx, 0, HZ), m, (0, math.pi / 2, 0), 200, 20)
    rings[name + "o"] = (t, t2)

key = area((-10, -8, 12), (0, 0, 3), 5, 3600, "#dbe7ff", 12)
side = area((7, -15, 9), (0, 0, 3), 5, 2600, "#c9d8f5", 9)
rim = area((9, 9, 9), (0, 0, 3), 3, 1900, "#ffffff", 9)
back = area((3, 14, 9), (0, 0, 2), 12, 2200, "#8fb0ff", 5)
# far haze, so that the ring stands out from the dark
hz = mat("haze", "#000", rough=1)
hc = node(hz, "ShaderNodeTexCoord")
hg = node(hz, "ShaderNodeTexGradient", gradient_type="SPHERICAL")
hm = node(hz, "ShaderNodeMapping")
hm.inputs["Scale"].default_value = (1 / 34, 1, 1 / 15)
link(hz, hc.outputs["Object"], hm.inputs[0])
link(hz, hm.outputs[0], hg.inputs[0])
hr = ramp(hz, hg.outputs[0], [(0.0, "#000000"), (1.0, "#4a6796")])
link(hz, hr.outputs[0], bsdf(hz).inputs["Emission Color"])
sky = box("sky", (160, 0.1, 80), (0, 34, 0), hz, 0)

at, to, lens = ((-6.6, -14.2, 3.3), (0.0, 0, 2.95), 42) if not tall else ((-9.5, -15.0, 4.6), (0.1, 0, 3.4), 58)
c = camera(at, to, lens)
c.visible_glossy = False
tag = "gate-tall" if tall else "gate"
json.dump({"at": at, "to": to, "lens": lens, "rad": RAD, "z": HZ, "thick": THICK}, open(os.path.join(OUT, tag + ".json"), "w"))


def only(name):
    key.hide_render = side.hide_render = rim.hide_render = back.hide_render = name not in ("room", "all")
    bsdf(hz).inputs["Emission Strength"].default_value = 0.55 if name in ("room", "all") else 0
    for q, w in (("white", 60), ("red", 75)):
        on = name == q or (name == "all" and q == ARGS.get("lit", "white"))
        bsdf(rings[q]).inputs["Emission Strength"].default_value = w if on else 0
        for o in rings[q + "o"]:
            o.hide_render = not on


if ARGS.get("all"):
    only("all")
    render(f"{tag}-all.png")
for name in ARGS.get("layers", "").split(","):
    if name:
        only(name)
        s.view_settings.view_transform = "Raw"
        s.view_settings.look = "None"
        s.render.image_settings.file_format = "OPEN_EXR"
        s.render.image_settings.color_depth = "16"
        render(f"{tag}-{name}.exr")
