# The pictures behind the page

Made with [Blender](https://www.blender.org) 4.5 as a Python package, so no window is needed. Everything is built by the script: no models, photos or AI pictures were used. An NVIDIA card is expected; change `OPTIX` in `kit.py` for another one.

```bash
python3.11 -m venv venv
venv/bin/pip install bpy==4.5.18 pillow
venv/bin/python gate.py layers=room,white,red
venv/bin/python gate.py tall=1 layers=room,white,red
venv/bin/python encode.py gate ../../public/scene 86 room white red
venv/bin/python encode.py gate-tall ../../public/scene 86 room white red
```

The results land in `out/`. The last script saves them as WebP in the page's `scene/` folder. It also prints one scale for each layer, which goes into the page's code. Add `k=0.4 spp=24` for a quick draft.
