#!/usr/bin/env python3
"""Convert the downloaded CC0 PBR maps into compact WebP assets."""
import json
import os
import random
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "_incoming_textures")
OUT = os.path.join(ROOT, "assets", "materials", "pbr")
os.makedirs(OUT, exist_ok=True)

NORMAL_HERO = {"brick", "plaster", "stone", "wood", "rust", "concrete", "corrugated", "asphalt"}
NORMAL_SIZE = 512
ROUGH_SIZE = 512


def save_webp(img, name, quality=82):
    path = os.path.join(OUT, name + ".webp")
    img.save(path, "WEBP", quality=quality, method=6)
    print(f"{name}.webp {os.path.getsize(path)//1024} KB  {img.size[0]}x{img.size[1]}")


def load(key, suffix):
    for ext in (".jpg", ".jpeg", ".png"):
        p = os.path.join(SRC, f"{key}_{suffix}{ext}")
        if os.path.exists(p):
            return Image.open(p).convert("RGB")
    raise FileNotFoundError(f"{key}_{suffix}")


def main():
    manifest = json.load(open(os.path.join(SRC, "manifest.json"), encoding="utf-8"))
    for key in manifest:
        diff = load(key, "diff")
        target = 1024
        if max(diff.size) != target:
            diff = diff.resize((target, target), Image.LANCZOS)
        save_webp(diff, f"{key}_diff", 84)

        normal = load(key, "nor")
        nsize = 1024 if key in NORMAL_HERO else NORMAL_SIZE
        if max(normal.size) != nsize:
            normal = normal.resize((nsize, nsize), Image.LANCZOS)
        save_webp(normal, f"{key}_nor", 88)

        rough = load(key, "rough").convert("L")
        if max(rough.size) != ROUGH_SIZE:
            rough = rough.resize((ROUGH_SIZE, ROUGH_SIZE), Image.LANCZOS)
        save_webp(rough.convert("RGB"), f"{key}_rough", 80)

    # Worn road paint: pigmented layer over asphalt, chipped and scrubbed.
    rng = random.Random(417)
    base = load("asphalt", "diff").resize((512, 512), Image.LANCZOS).convert("RGB")
    paint = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
    d = ImageDraw.Draw(paint)
    d.rectangle((0, 0, 512, 512), fill=(197, 158, 67, 210))
    # Worn patches: expose asphalt and darken the remaining paint.
    for _ in range(260):
        x, y = rng.randrange(512), rng.randrange(512)
        w, h = rng.randrange(4, 46), rng.randrange(3, 22)
        a = rng.randrange(30, 220)
        d.ellipse((x, y, x + w, y + h), fill=(70, 66, 58, a))
    for _ in range(90):
        x, y = rng.randrange(512), rng.randrange(512)
        d.line((x, y, x + rng.randrange(-70, 70), y + rng.randrange(-12, 12)),
               fill=(170, 135, 58, rng.randrange(30, 100)), width=rng.randrange(1, 3))
    paint = paint.filter(ImageFilter.GaussianBlur(0.4))
    road = Image.alpha_composite(base.convert("RGBA"), paint).convert("RGB")
    save_webp(road, "road_paint_diff", 84)

    print("DONE")


if __name__ == "__main__":
    main()
