"""Готовит игровые картинки из исходников в art-src/.

Запуск из корня проекта:  python3 tools/prepare_assets.py
Результат складывается в assets/ (его и использует игра).
"""
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "art-src"
OUT = ROOT / "assets"
(OUT / "plants").mkdir(parents=True, exist_ok=True)


# ---------- небо ----------
def sky():
    im = Image.open(SRC / "sky.png").convert("RGB")
    im = im.resize((2048, 768), Image.LANCZOS)
    im.save(OUT / "sky.jpg", quality=86)


# ---------- горы: убрать белый фон над хребтом и пустоту снизу ----------
def mountains():
    im = Image.open(SRC / "mountains.png").convert("RGB")
    a = np.asarray(im).astype(np.int16)
    h, w, _ = a.shape
    blur = np.asarray(im.filter(ImageFilter.GaussianBlur(1.2))).astype(np.int16)
    diff = np.abs(blur - np.array([254, 254, 255])).sum(2)
    solid = diff > 14

    # нижний край: последняя строка, где картинка заполнена по всей ширине
    full_rows = np.where(solid.mean(1) > 0.98)[0]
    bottom = int(full_rows.max()) + 1

    # линия хребта: первая непрозрачная строка в каждом столбце
    ridge = np.full(w, bottom, dtype=np.float32)
    for x in range(w):
        ys = np.where(solid[:bottom, x])[0]
        if len(ys):
            ridge[x] = ys[0]
    # убрать одиночные выбросы и сделать линию плавнее
    ridge = ndimage.median_filter(ridge, size=7)
    ridge = ndimage.uniform_filter1d(ridge, size=3)

    yy = np.arange(h)[:, None].astype(np.float32)
    alpha = np.clip((yy - ridge[None, :] + 1.0) / 2.0, 0, 1)  # мягкий край ~2 px
    alpha[bottom:, :] = 0

    top = max(0, int(ridge.min()) - 4)
    rgba = np.dstack([a.astype(np.uint8), (alpha * 255).astype(np.uint8)])
    out = Image.fromarray(rgba, "RGBA").crop((0, top, w, bottom))
    out.save(OUT / "mountains.webp", quality=88, method=4)
    return {"w": out.width, "h": out.height}


# ---------- текстура травы для земли ----------
def grass():
    im = Image.open(SRC / "grass.png").convert("RGB")
    # размер-степень двойки, чтобы видеокарта строила mip-уровни
    im = im.resize((1024, 512), Image.LANCZOS)
    im.save(OUT / "grass.jpg", quality=88)


# ---------- растения: вырезать каждое в отдельный спрайт ----------
# Порядок на листах: слева направо, сверху вниз.
SHEETS = {
    "plants-sheet-1.png": ["grass", "grass", "grass", "shrub", "sage", "drybush", "flowers", "tulips"],
    "plants-sheet-2.png": ["grass", "grass", "grass", "shrub", "sage", "drybush", "flowers", "tulips"],
}
# высота растения в игровом мире, метры
HEIGHT_M = {"grass": 0.85, "shrub": 0.75, "sage": 0.6, "drybush": 0.7, "flowers": 0.35, "tulips": 0.4}


def plants():
    manifest = []
    for sheet, kinds in SHEETS.items():
        im = Image.open(SRC / sheet).convert("RGBA")
        a = np.asarray(im)
        mask = a[:, :, 3] > 24
        # слегка склеить травинки, крупные области — это растения,
        # мелкие обрывки присоединяем к ближайшему крупному
        merged = ndimage.binary_dilation(mask, iterations=5)
        labels, n = ndimage.label(merged)
        boxes = ndimage.find_objects(labels)
        areas = ndimage.sum(merged, labels, range(1, n + 1))
        seeds = [[sl[0].start, sl[0].stop, sl[1].start, sl[1].stop]
                 for sl, ar in zip(boxes, areas) if ar >= 20000]
        for sl, ar in zip(boxes, areas):
            if ar >= 20000 or ar < 60:
                continue
            cy, cx = (sl[0].start + sl[0].stop) / 2, (sl[1].start + sl[1].stop) / 2
            best = None
            for s in seeds:
                dx = max(s[2] - cx, 0, cx - s[3])
                dy = max(s[0] - cy, 0, cy - s[1])
                d = dx * dx + dy * dy
                if d < 40 * 40 and (best is None or d < best[0]):
                    best = (d, s)
            if best:
                s = best[1]
                s[0], s[1] = min(s[0], sl[0].start), max(s[1], sl[0].stop)
                s[2], s[3] = min(s[2], sl[1].start), max(s[3], sl[1].stop)
        items = [(slice(s[0], s[1]), slice(s[2], s[3])) for s in seeds]
        # сортировка: ряд (по центру по высоте), затем x
        mid = a.shape[0] / 2
        items.sort(key=lambda s: (0 if (s[0].start + s[0].stop) / 2 < mid else 1, s[1].start))
        if len(items) != len(kinds):
            print(f"  {sheet}: найдено {len(items)} растений, ожидалось {len(kinds)}")
        for idx, sl in enumerate(items):
            kind = kinds[idx] if idx < len(kinds) else "grass"
            # точная рамка по реальным пикселям внутри области
            sub = mask[sl]
            ys, xs = np.where(sub)
            y0, y1 = sl[0].start + ys.min(), sl[0].start + ys.max() + 1
            x0, x1 = sl[1].start + xs.min(), sl[1].start + xs.max() + 1
            crop = im.crop((x0 - 2, y0 - 2, x1 + 2, y1 + 1))
            # подчистить белёсую кайму по краю
            c = np.asarray(crop).astype(np.float32)
            al = c[:, :, 3:4] / 255.0
            whiteness = np.clip((c[:, :, :3].min(2, keepdims=True) - 200) / 55.0, 0, 1)
            edge = (al < 0.85) & (whiteness > 0)
            c[:, :, 3:4] = np.where(edge, c[:, :, 3:4] * (1 - whiteness * 0.8), c[:, :, 3:4])
            crop = Image.fromarray(c.astype(np.uint8), "RGBA")
            # не больше 320 px по высоте — хватает и для крупного плана
            scale = min(1.0, 320 / crop.height)
            if scale < 1:
                crop = crop.resize((round(crop.width * scale), round(crop.height * scale)), Image.LANCZOS)
            name = f"{Path(sheet).stem.replace('plants-sheet-', 's')}-{idx + 1}-{kind}.webp"
            crop.save(OUT / "plants" / name, quality=85, method=4)
            manifest.append({"file": f"plants/{name}", "kind": kind, "h": HEIGHT_M[kind],
                             "w": crop.width, "px": crop.height})
    return manifest


if __name__ == "__main__":
    sky()
    m = mountains()
    grass()
    p = plants()
    (OUT / "manifest.json").write_text(json.dumps({"mountains": m, "plants": p}, ensure_ascii=False, indent=1))
    print("горы", m, "| растений:", len(p))
