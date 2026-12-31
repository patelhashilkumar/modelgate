"""Light layers (EXR) to WebP: each value is stored as its square root, with one scale per layer."""
import bpy, sys, json, os
import numpy as np
from PIL import Image
tag, dest, q, *names = sys.argv[1:]
os.makedirs(dest, exist_ok=True)
scales = {}
for n in names:
    im = bpy.data.images.load(os.path.abspath(f"out/{tag}-{n}.exr"))
    im.colorspace_settings.name = "Non-Color"
    w, h = im.size
    a = np.empty(w * h * 4, np.float32); im.pixels.foreach_get(a)
    a = np.maximum(a.reshape(h, w, 4)[::-1, :, :3], 0)
    s = float(min(np.percentile(a, 99.9), 16.0)); s = max(s, 0.02)
    scales[n] = round(s, 4)
    e = np.sqrt(np.clip(a / s, 0, 1)) * 255
    e += np.random.default_rng(0).random(e.shape) - 0.5
    Image.fromarray(np.clip(e + .5, 0, 255).astype(np.uint8)).save(f"{dest}/{tag}-{n}.webp", quality=int(q), method=6)
    print(n, w, h, "scale", s, os.path.getsize(f"{dest}/{tag}-{n}.webp") // 1024, "KB")
json.dump(scales, open(f"out/{tag}-scales.json", "w"))
