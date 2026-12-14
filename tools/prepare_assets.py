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


# ---------- небо: отделить облака от чистого неба ----------
# Чистое небо -> градиент (assets/sky-gradient.png, 1 px в ширину),
# облака -> отдельные спрайты (assets/clouds/*.webp), которые в игре
# летят в 3D и медленно надвигаются на камеру.
def sky():
    (OUT / "clouds").mkdir(exist_ok=True)
    for f in (OUT / "clouds").glob("*.webp"):
        f.unlink()
    im = np.asarray(Image.open(SRC / "sky.png").convert("RGB").resize((2048, 768), Image.LANCZOS)).astype(np.float32)
    h, w, _ = im.shape
    R = im[:, :, 0]
    bgR = np.percentile(R, 15, axis=1)
    alpha = np.clip((R - bgR[:, None] - 14) / np.maximum(235 - bgR, 25)[:, None], 0, 1)
    # убрать солнце (его рисуем в игре отдельно)
    yy, xx = np.mgrid[0:h, 0:w]
    sun = np.hypot(xx - 66, yy - 52)
    alpha *= np.clip((sun - 150) / 170, 0, 1)
    # облака, обрезанные краем картинки, плавно растворяем к краю
    edge = np.minimum(np.minimum(xx, w - 1 - xx), yy).astype(np.float32)
    alpha *= np.clip(edge / 90, 0, 1)

    # цвет чистого неба по строкам — медиана пикселей без облаков
    clear = np.zeros((h, 3), np.float32)
    for y in range(h):
        m = alpha[y] < 0.04
        clear[y] = np.median(im[y][m], axis=0) if m.sum() > 20 else clear[y - 1]
    clear = ndimage.uniform_filter1d(clear, size=25, axis=0, mode="nearest")
    Image.fromarray(clear[:, None, :].clip(0, 255).astype(np.uint8), "RGB").save(OUT / "sky-gradient.png")

    # «развести» цвет облака с фоном: C = (P - (1-a)*bg) / a
    a3 = np.maximum(alpha, 0.06)[:, :, None]
    col = (im - (1 - a3) * clear[:, None, :]) / a3
    col = np.clip(col, 0, 255)

    lab, n = ndimage.label(ndimage.binary_dilation(alpha > 0.2, iterations=4))
    out = []
    for i, sl in enumerate(ndimage.find_objects(lab)):
        own = lab[sl] == i + 1
        if own.sum() < 3000:
            continue
        own = ndimage.binary_dilation(own, iterations=3)
        a = alpha[sl] * own
        rgba = np.dstack([col[sl], a[:, :, None] * 255]).astype(np.uint8)
        name = f"c{len(out) + 1}.webp"
        Image.fromarray(rgba, "RGBA").save(OUT / "clouds" / name, quality=82, method=4)
        out.append({"file": f"clouds/{name}", "w": rgba.shape[1], "h": rgba.shape[0]})
    return out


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


# ---------- всадник: убрать белый фон, обе картинки в одной рамке ----------
# Правый поворот в игре — зеркало левого.
RIDER = {"straight": "rider-straight.jpg", "left": "rider-left.jpg"}


def cut_white(path):
    im = np.asarray(Image.open(SRC / path).convert("RGB")).astype(np.float32)
    minc = im.min(2)
    # «ядро» — сплошная фигура без тонких краёв: там полностью непрозрачно
    core = minc < 205
    core = ndimage.binary_erosion(core, iterations=5)
    # на краях и в тонких прядях гривы прозрачность по «белизне»
    a = np.clip((250 - minc) / 110, 0, 1)
    a = np.maximum(a, core.astype(np.float32))
    a[a < 0.04] = 0
    # «развести» цвет с белым фоном, чтобы не было светлой каймы
    a3 = np.maximum(a, 0.05)[:, :, None]
    col = np.clip((im - (1 - a3) * 255) / a3, 0, 255)
    return np.dstack([col, a[:, :, None] * 255]).astype(np.uint8)


def rider():
    (OUT / "rider").mkdir(exist_ok=True)
    imgs = {k: cut_white(v) for k, v in RIDER.items()}
    # общая рамка, чтобы кадры совпадали при смене
    ys, xs = np.where(np.any([im[:, :, 3] > 10 for im in imgs.values()], axis=0))
    x0, x1, y0 = xs.min() - 4, xs.max() + 5, max(0, ys.min() - 4)
    info = {}
    for k, im in imgs.items():
        crop = Image.fromarray(im[y0:, x0:x1], "RGBA")
        crop = crop.resize((round(crop.width * 0.75), round(crop.height * 0.75)), Image.LANCZOS)
        crop.save(OUT / "rider" / f"{k}.webp", quality=88, method=4)
        info[k] = f"rider/{k}.webp"
    info["w"], info["h"] = crop.width, crop.height
    # центр всадника по горизонтали (доля ширины) — по картинке «прямо»
    a = imgs["straight"][y0:, x0:x1, 3].astype(np.float32)
    cols = a.sum(0)
    info["cx"] = float((cols * np.arange(len(cols))).sum() / cols.sum() / len(cols))
    return info


if __name__ == "__main__":
    c = sky()
    m = mountains()
    grass()
    p = plants()
    r = rider()
    (OUT / "manifest.json").write_text(json.dumps({"mountains": m, "clouds": c, "plants": p, "rider": r}, ensure_ascii=False, indent=1))
    print("облаков:", len(c), "| горы", m, "| растений:", len(p))
