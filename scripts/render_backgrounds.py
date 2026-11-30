import sys
from pathlib import Path

import numpy as np
from PIL import Image

root = Path(__file__).resolve().parent.parent
assets = root / "src" / "ui" / "pages" / "assets"


def hex_rgb(value):
    value = value.lstrip("#")
    return np.array([int(value[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float32) / 255.0


def spline(points):
    xs = np.array([p[0] for p in points], dtype=np.float64)
    ys = np.array([p[1] for p in points], dtype=np.float64)
    n = len(xs)
    h = np.diff(xs)
    matrix = np.zeros((n, n))
    rhs = np.zeros(n)
    matrix[0, 0] = matrix[-1, -1] = 1.0
    for i in range(1, n - 1):
        matrix[i, i - 1] = h[i - 1]
        matrix[i, i] = 2 * (h[i - 1] + h[i])
        matrix[i, i + 1] = h[i]
        rhs[i] = 3 * ((ys[i + 1] - ys[i]) / h[i] - (ys[i] - ys[i - 1]) / h[i - 1])
    c = np.linalg.solve(matrix, rhs)
    b = (ys[1:] - ys[:-1]) / h - h * (2 * c[:-1] + c[1:]) / 3
    d = (c[1:] - c[:-1]) / (3 * h)

    def evaluate(u):
        index = np.clip(np.searchsorted(xs, u, side="right") - 1, 0, n - 2)
        t = u - xs[index]
        value = ys[index] + b[index] * t + c[index] * t * t + d[index] * t ** 3
        slope = b[index] + 2 * c[index] * t + 3 * d[index] * t * t
        return value.astype(np.float32), slope.astype(np.float32)

    return evaluate


def ramp(u, stops):
    positions = [s[0] for s in stops]
    colors = np.stack([hex_rgb(s[1]) for s in stops])
    return np.stack([np.interp(u, positions, colors[:, c]) for c in range(3)], axis=-1).astype(np.float32)


def profile(u, base, spots):
    level = np.full_like(u, base)
    for center, width, gain in spots:
        level = level + gain * np.exp(-((u - center) / width) ** 2)
    return level


RIBBONS = [
    {
        "center": [(0.0, 0.955), (0.3, 1.0), (0.6, 0.965), (0.85, 0.84), (1.0, 0.71)],
        "half": [(0.0, 0.10), (0.5, 0.085), (1.0, 0.13)],
        "gain": 0.36, "rim": 0.55, "lower_rim": 0.10, "halo": 0.05, "occlude": 0.35,
        "dark": [(0.0, "#3f5d86"), (0.5, "#5d7ea8"), (0.85, "#8fb0d8"), (1.0, "#b4cdea")],
        "light": [(0.0, "#bccde4"), (0.5, "#c6d6ea"), (1.0, "#a8c2e2")],
        "level": (0.42, [(0.93, 0.22, 0.55)]),
    },
    {
        "center": [(0.0, 0.875), (0.25, 0.905), (0.5, 0.958), (0.75, 0.935), (1.0, 0.80)],
        "half": [(0.0, 0.085), (0.45, 0.035), (0.75, 0.03), (1.0, 0.05)],
        "gain": 0.42, "rim": 0.50, "lower_rim": 0.18, "halo": 0.06, "occlude": 0.40,
        "dark": [(0.0, "#c26a2c"), (0.3, "#8a6a5e"), (0.6, "#70697a"), (1.0, "#6f86a8")],
        "light": [(0.0, "#f4c79a"), (0.4, "#eed3cb"), (0.75, "#e6d7de"), (1.0, "#cddbec")],
        "level": (0.40, [(0.0, 0.18, 0.60), (0.62, 0.2, 0.25)]),
    },
    {
        "center": [(0.0, 0.725), (0.2, 0.762), (0.45, 0.868), (0.62, 0.878), (0.82, 0.742), (1.0, 0.43)],
        "half": [(0.0, 0.078), (0.3, 0.052), (0.56, 0.020), (0.8, 0.052), (1.0, 0.105)],
        "gain": 0.92, "rim": 1.0, "lower_rim": 0.45, "halo": 0.20, "occlude": 0.55,
        "dark": [(0.0, "#ff8a26"), (0.3, "#96808a"), (0.52, "#e0822c"), (0.72, "#ffae30"), (0.88, "#ffc462"), (1.0, "#f2c58c")],
        "light": [(0.0, "#f5bd78"), (0.3, "#efd0c8"), (0.55, "#f3c296"), (0.74, "#f0b860"), (1.0, "#eed6b8")],
        "level": (0.36, [(0.0, 0.15, 0.85), (0.72, 0.21, 1.0), (1.0, 0.12, 0.30)]),
    },
]


def render(width, height, theme, seed):
    u = ((np.arange(width, dtype=np.float32) + 0.5) / width)[None, :]
    v = ((np.arange(height, dtype=np.float32) + 0.5) / height)[:, None]
    aspect = width / height
    radial = np.sqrt(((u - 0.5) * aspect / 1.6) ** 2 + (v - 0.42) ** 2)

    if theme == "dark":
        top, middle, bottom = hex_rgb("#0c1119"), hex_rgb("#161b25"), hex_rgb("#0d1118")
        fade = 1.0 - 0.34 * np.clip(radial - 0.25, 0, 1) ** 1.6
    else:
        top, middle, bottom = hex_rgb("#e8ecf5"), hex_rgb("#fbfbfd"), hex_rgb("#eceff6")
        fade = 1.0 - 0.05 * np.clip(radial - 0.3, 0, 1) ** 1.5
    blend = (np.clip(v / 0.6, 0, 1) ** 1.25)[..., None]
    lower = (np.clip((v - 0.6) / 0.4, 0, 1) ** 1.5)[..., None]
    image = top[None, None, :] * (1 - blend) + middle[None, None, :] * blend
    image = image * (1 - lower) + bottom[None, None, :] * lower
    image = np.broadcast_to(image * fade[..., None], (height, width, 3)).copy()

    uu = u[0].astype(np.float64)
    for ribbon in RIBBONS:
        center, center_slope = spline(ribbon["center"])(uu)
        half, half_slope = spline(ribbon["half"])(uu)
        top_edge, top_slope = center - half, center_slope - half_slope
        low_edge, low_slope = center + half, center_slope + half_slope
        d_top = (v - top_edge[None, :]) * height / np.sqrt(1.0 + (top_slope * height / width) ** 2)[None, :]
        d_low = (low_edge[None, :] - v) * height / np.sqrt(1.0 + (low_slope * height / width) ** 2)[None, :]
        inside = np.clip(d_top + 0.5, 0.0, 1.0) * np.clip(d_low + 0.5, 0.0, 1.0)
        in_top = np.maximum(d_top, 0.0)
        in_low = np.maximum(d_low, 0.0)
        t = in_top / np.maximum(in_top + in_low, 1e-3)
        outside = (np.maximum(-d_top, 0.0) + np.maximum(-d_low, 0.0)) / height
        level = profile(u[0], *ribbon["level"])[None, :]
        color = ramp(u[0], ribbon[theme])[None, :, :]
        shade = 0.22 + 0.78 * (1.0 - t) ** 1.7
        rim_top = np.exp(-in_top / (0.0024 * height)) * 0.85 + np.exp(-in_top / (0.014 * height)) * 0.30
        rim_low = np.exp(-in_low / (0.0020 * height)) * 0.9
        halo = (np.exp(-outside / 0.018) * 0.7 + np.exp(-outside / 0.085) * 0.3) * (1.0 - inside)

        if theme == "dark":
            image = image * (1.0 - inside * ribbon["occlude"])[..., None]
            strength = inside * (shade * ribbon["gain"] + rim_top * ribbon["rim"] + rim_low * ribbon["lower_rim"]) + halo * ribbon["halo"]
            light = np.clip(color * (strength * level)[..., None], 0.0, 1.0)
            image = 1.0 - (1.0 - image) * (1.0 - light)
        else:
            shadow = np.exp(-np.maximum(-d_low, 0.0) / (0.03 * height)) * np.clip(d_top + 0.5, 0.0, 1.0) * (1.0 - inside) * 0.07
            image = image * (1.0 - shadow * ribbon["occlude"])[..., None]
            tint = inside * (0.35 + 0.65 * shade) * ribbon["gain"] * (0.6 + 0.5 * np.clip(level, 0.0, 1.2))
            image = image * (1.0 - np.clip(tint, 0.0, 1.0)[..., None] * (1.0 - color) * 1.25)
            highlight = inside * (rim_top * 0.60 * ribbon["rim"] + rim_low * 0.35 * ribbon["lower_rim"])
            image = image + (1.0 - image) * np.clip(highlight, 0.0, 1.0)[..., None]
            glow = halo * ribbon["halo"] * np.clip(level - 0.4, 0.0, 1.0) * 0.5
            image = image * (1.0 - glow[..., None] * (1.0 - hex_rgb("#ffdca0"))[None, None, :])

    rng = np.random.default_rng(seed)
    dither = (rng.random(image.shape, dtype=np.float32) - rng.random(image.shape, dtype=np.float32)) / 255.0
    return np.clip(np.rint((image + dither) * 255.0), 0, 255).astype(np.uint8)


if __name__ == "__main__":
    width = int(sys.argv[1]) if len(sys.argv) > 1 else 2944
    height = int(sys.argv[2]) if len(sys.argv) > 2 else 1840
    out = Path(sys.argv[3]) if len(sys.argv) > 3 else assets
    out.mkdir(parents=True, exist_ok=True)
    for index, theme in enumerate(("dark", "light")):
        pixels = render(width, height, theme, 7 + index)
        target = out / f"start-{theme}.webp"
        Image.fromarray(pixels, mode="RGB").save(target, "WEBP", lossless=True, quality=100, method=6)
        print(f"{target.name} {width}x{height} {target.stat().st_size // 1024} KiB")
