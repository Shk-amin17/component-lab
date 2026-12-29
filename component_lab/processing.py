"""
processing.py - image-processing engine for Component Lab
==========================================================

Everything that touches pixels lives here, so the web layer (app.py) stays a
thin shell.  The pipeline mirrors the classic Digital Image Processing chain:

    colour image
      -> grayscale conversion  (choose which channel carries the contrast)
      -> contrast enhancement  (optional: CLAHE / equalisation / stretch)
      -> smoothing             (Gaussian / median / bilateral)
      -> thresholding          (Otsu / triangle / manual / adaptive)
      -> binary morphology     (opening + closing, optional hole filling)
      -> connected component labeling (4- or 8-connectivity)
      -> object filtering      (area, circularity, aspect ratio, border)
      -> visualisation + export (bounding boxes, crops, CSV, ZIP)

Every function is small and documented with the DIP theory behind it, because
this project is meant to be explained in a university report.
"""
from __future__ import annotations

import base64
import csv
import io
import json
import math
import re
import time
import zipfile

import cv2
import numpy as np

PREVIEW_MAX = 1600      # longest side (px) of images sent to the browser
MAX_OBJECTS = 1500      # safety cap on the number of measured objects
FONT = cv2.FONT_HERSHEY_SIMPLEX

# ---------------------------------------------------------------------------
# Parameters
# ---------------------------------------------------------------------------
DEFAULTS = {
    # preprocessing
    "channel": "luminance",
    "enhance": "none",
    "clahe_clip": 2.0,
    "blur": "gaussian",
    "blur_size": 5,
    # thresholding
    "thresh_method": "otsu",
    "polarity": "auto",
    "manual_t": 127,
    "adaptive_block": 35,
    "adaptive_c": 5,
    # morphology
    "kernel_shape": "ellipse",
    "morph_order": "open_close",
    "open_size": 3,
    "open_iter": 1,
    "close_size": 3,
    "close_iter": 1,
    "fill_holes": False,
    # connected components
    "connectivity": 8,
    "ccl_algo": "default",
    # object filters
    "min_area": 100,
    "max_area": 0,
    "min_circularity": 0.0,
    "min_aspect": 0.0,
    "max_aspect": 0.0,
    "clear_border": False,
    "sort_by": "area_desc",
    # display
    "box_style": "rect",
    "box_color": "#ffb400",
    "box_thickness": 2,
    "show_id": True,
    "show_area": False,
    "show_centroid": True,
    "fill_opacity": 0.0,
    "font_scale": 0.6,
    # cropping / export
    "padding": 5,
    "crop_format": "both",
}

_SPEC = {
    "channel": ("choice", ["luminance", "red", "green", "blue", "lightness", "saturation"]),
    "enhance": ("choice", ["none", "clahe", "equalize", "stretch"]),
    "clahe_clip": ("float", 1.0, 10.0),
    "blur": ("choice", ["none", "gaussian", "median", "bilateral"]),
    "blur_size": ("odd", 1, 31),
    "thresh_method": ("choice", ["otsu", "triangle", "manual", "adaptive_mean", "adaptive_gaussian"]),
    "polarity": ("choice", ["auto", "dark", "bright"]),
    "manual_t": ("int", 0, 255),
    "adaptive_block": ("odd", 3, 301),
    "adaptive_c": ("float", -50, 50),
    "kernel_shape": ("choice", ["ellipse", "rect", "cross"]),
    "morph_order": ("choice", ["open_close", "close_open"]),
    "open_size": ("int", 1, 51),
    "open_iter": ("int", 0, 10),
    "close_size": ("int", 1, 51),
    "close_iter": ("int", 0, 10),
    "fill_holes": ("bool",),
    "connectivity": ("choice", [4, 8]),
    "ccl_algo": ("choice", ["default", "wu", "grana", "bolelli"]),
    "min_area": ("int", 0, 50_000_000),
    "max_area": ("int", 0, 500_000_000),
    "min_circularity": ("float", 0.0, 1.0),
    "min_aspect": ("float", 0.0, 100.0),
    "max_aspect": ("float", 0.0, 100.0),
    "clear_border": ("bool",),
    "sort_by": ("choice", ["area_desc", "area_asc", "position", "circularity_desc"]),
    "box_style": ("choice", ["rect", "rotated", "contour", "none"]),
    "box_color": ("color",),
    "box_thickness": ("int", 1, 12),
    "show_id": ("bool",),
    "show_area": ("bool",),
    "show_centroid": ("bool",),
    "fill_opacity": ("float", 0.0, 0.85),
    "font_scale": ("float", 0.3, 3.0),
    "padding": ("int", 0, 300),
    "crop_format": ("choice", ["both", "bbox", "transparent"]),
}


def _clamp(v, lo, hi, default):
    try:
        x = float(v)
    except (TypeError, ValueError):
        return default
    if math.isnan(x):
        return default
    return max(lo, min(hi, x))


def sanitize(raw):
    """Validate user-supplied parameters; unknown or invalid values fall back to defaults."""
    raw = raw if isinstance(raw, dict) else {}
    out = {}
    for key, default in DEFAULTS.items():
        spec = _SPEC[key]
        v = raw.get(key, default)
        kind = spec[0]
        if kind == "choice":
            opts = spec[1]
            if isinstance(opts[0], int):
                try:
                    v = int(v)
                except (TypeError, ValueError):
                    v = default
            out[key] = v if v in opts else default
        elif kind == "int":
            out[key] = int(_clamp(v, spec[1], spec[2], default))
        elif kind == "float":
            out[key] = float(_clamp(v, spec[1], spec[2], default))
        elif kind == "odd":
            n = int(_clamp(v, spec[1], spec[2], default))
            if n % 2 == 0:
                n = n + 1 if n < spec[2] else n - 1
            out[key] = n
        elif kind == "bool":
            out[key] = bool(v)
        elif kind == "color":
            out[key] = v if isinstance(v, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", v) else default
    return out


# ---------------------------------------------------------------------------
# Step 1 - Preprocessing
# ---------------------------------------------------------------------------
def _to_gray(img, channel):
    """
    Collapse a 3-channel image to one channel.

    Luminance uses Y = 0.299 R + 0.587 G + 0.114 B (eye sensitivity weights).
    Picking a single channel (or Lab lightness / HSV saturation) can raise the
    object-vs-background contrast when the colours differ but the luminance does not.
    """
    if channel == "luminance":
        g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    elif channel == "red":
        g = img[:, :, 2]
    elif channel == "green":
        g = img[:, :, 1]
    elif channel == "blue":
        g = img[:, :, 0]
    elif channel == "lightness":
        g = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)[:, :, 0]
    else:  # saturation
        g = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)[:, :, 1]
    return np.ascontiguousarray(g)


def _enhance(gray, p):
    """
    Optional contrast enhancement.

    * Histogram equalisation spreads the intensity histogram over 0..255 using
      the cumulative distribution function.
    * CLAHE does it per tile with a clip limit, so noise is not over-amplified.
    * Contrast stretching linearly maps [min, max] to [0, 255].
    """
    mode = p["enhance"]
    if mode == "clahe":
        return cv2.createCLAHE(clipLimit=p["clahe_clip"], tileGridSize=(8, 8)).apply(gray)
    if mode == "equalize":
        return cv2.equalizeHist(gray)
    if mode == "stretch":
        return cv2.normalize(gray, None, 0, 255, cv2.NORM_MINMAX)
    return gray


def _smooth(gray, p):
    """
    Spatial smoothing before thresholding.

    Gaussian = weighted average (removes Gaussian-like noise, blurs edges).
    Median   = rank filter (best against salt-and-pepper, keeps edges).
    Bilateral = edge-preserving (weights by distance AND intensity difference).
    """
    k = p["blur_size"]
    if p["blur"] == "none" or k <= 1:
        return gray
    if p["blur"] == "gaussian":
        return cv2.GaussianBlur(gray, (k, k), 0)
    if p["blur"] == "median":
        return cv2.medianBlur(gray, k)
    return cv2.bilateralFilter(gray, min(k, 15), 75, 75)


def _objects_are_dark(gray, p):
    """Decide the polarity: True when objects are darker than the background."""
    if p["polarity"] == "dark":
        return True
    if p["polarity"] == "bright":
        return False
    # Auto: the border of a photo is normally background. Split with Otsu and
    # check which class dominates the border ring.
    _, bright = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    ring = max(1, min(gray.shape[:2]) // 50)
    border = np.concatenate([
        bright[:ring, :].ravel(), bright[-ring:, :].ravel(),
        bright[:, :ring].ravel(), bright[:, -ring:].ravel(),
    ])
    return float(np.mean(border > 0)) > 0.5


# ---------------------------------------------------------------------------
# Step 1b - Thresholding
# ---------------------------------------------------------------------------
def _threshold(gray, p):
    """
    Segment by intensity. Returns (mask, T, objects_dark) with objects = 255.

    Otsu chooses T that maximises the between-class variance
        sigma_B^2(T) = w0 * w1 * (mu0 - mu1)^2
    (equivalently minimises the within-class variance). Triangle is better for
    unimodal histograms. Adaptive methods compare each pixel with the mean (or
    Gaussian-weighted mean) of its neighbourhood, which copes with uneven lighting.
    """
    method = p["thresh_method"]
    dark = _objects_are_dark(gray, p)
    T = None

    if method in ("otsu", "triangle", "manual"):
        if method == "manual":
            T = float(p["manual_t"])
            _, bright = cv2.threshold(gray, T, 255, cv2.THRESH_BINARY)
        else:
            flag = cv2.THRESH_OTSU if method == "otsu" else cv2.THRESH_TRIANGLE
            T, bright = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY + flag)
        mask = cv2.bitwise_not(bright) if dark else bright
    else:
        kind = cv2.ADAPTIVE_THRESH_MEAN_C if method == "adaptive_mean" else cv2.ADAPTIVE_THRESH_GAUSSIAN_C
        src = gray if dark else cv2.bitwise_not(gray)
        # INV: pixel is an object if it is darker than (local mean - C).
        mask = cv2.adaptiveThreshold(src, 255, kind, cv2.THRESH_BINARY_INV,
                                     p["adaptive_block"], p["adaptive_c"])
    return mask, T, dark


# ---------------------------------------------------------------------------
# Step 2 - Binary morphology
# ---------------------------------------------------------------------------
def _morphology(mask, p):
    """
    Opening  = erosion then dilation  -> removes specks smaller than the structuring element.
    Closing  = dilation then erosion  -> fills holes / gaps smaller than the structuring element.
    """
    shape = {"ellipse": cv2.MORPH_ELLIPSE, "rect": cv2.MORPH_RECT, "cross": cv2.MORPH_CROSS}[p["kernel_shape"]]

    def apply(m, op, size, iters):
        if size <= 1 or iters <= 0:
            return m
        se = cv2.getStructuringElement(shape, (size, size))
        return cv2.morphologyEx(m, op, se, iterations=iters)

    steps = [(cv2.MORPH_OPEN, p["open_size"], p["open_iter"]),
             (cv2.MORPH_CLOSE, p["close_size"], p["close_iter"])]
    if p["morph_order"] == "close_open":
        steps.reverse()
    out = mask
    for op, size, iters in steps:
        out = apply(out, op, size, iters)

    if p["fill_holes"]:
        contours, _ = cv2.findContours(out, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        filled = np.zeros_like(out)
        cv2.drawContours(filled, contours, -1, 255, thickness=cv2.FILLED)
        out = filled
    return out


# ---------------------------------------------------------------------------
# Step 3 - Connected component labeling
# ---------------------------------------------------------------------------
def _label(mask, p):
    """
    Give every group of touching foreground pixels its own integer label.

    4-connectivity joins only horizontal/vertical neighbours, 8-connectivity
    also joins diagonals. OpenCV offers several equivalent algorithms
    (Wu/SAUF, Grana/BBDT, Bolelli/Spaghetti); they differ only in speed.
    Returns (num_labels incl. background, labels, stats, centroids).
    """
    conn = p["connectivity"]
    algo = {"default": cv2.CCL_DEFAULT, "wu": cv2.CCL_WU,
            "grana": cv2.CCL_GRANA, "bolelli": cv2.CCL_BOLELLI}[p["ccl_algo"]]
    try:
        return cv2.connectedComponentsWithStatsWithAlgorithm(mask, conn, cv2.CV_32S, algo)
    except cv2.error:
        # Some algorithms only support 8-connectivity; fall back to the default.
        return cv2.connectedComponentsWithStats(mask, connectivity=conn, ltype=cv2.CV_32S)


# ---------------------------------------------------------------------------
# Step 4 - Filtering and measurement
# ---------------------------------------------------------------------------
def _palette(n):
    """Visually distinct BGR colours (golden-angle hue steps)."""
    colors = []
    for i in range(n):
        hue = int(((i * 0.61803398875) % 1.0) * 179)
        hsv = np.uint8([[[hue, 165, 240]]])
        colors.append(tuple(int(c) for c in cv2.cvtColor(hsv, cv2.COLOR_HSV2BGR)[0, 0]))
    return colors


def _filter_and_measure(img, n, labels, stats, cents, p):
    H, W = labels.shape
    rej = {"small": 0, "large": 0, "border": 0, "shape": 0}
    if n <= 1:
        return [], rej, False

    xs, ys, ws, hs, areas = stats[1:].T
    ids = np.arange(1, n)

    small = areas < p["min_area"]
    rej["small"] = int(small.sum())
    live = ~small

    if p["max_area"] > 0:
        large = live & (areas > p["max_area"])
        rej["large"] = int(large.sum())
        live &= ~large
    if p["clear_border"]:
        border = live & ((xs <= 0) | (ys <= 0) | (xs + ws >= W) | (ys + hs >= H))
        rej["border"] = int(border.sum())
        live &= ~border

    cand = ids[live]
    truncated = False
    if len(cand) > MAX_OBJECTS:
        order = np.argsort(-stats[cand, cv2.CC_STAT_AREA])[:MAX_OBJECTS]
        cand = cand[order]
        truncated = True

    objs = []
    for lab in cand:
        x, y, w, h, area = (int(v) for v in stats[lab])
        roi = (labels[y:y + h, x:x + w] == lab).astype(np.uint8)
        contours, _ = cv2.findContours(roi, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        if not contours:
            continue
        c = max(contours, key=cv2.contourArea)
        perim = float(cv2.arcLength(c, True))
        circ = min(1.0, 4.0 * math.pi * area / (perim * perim)) if perim > 0 else 0.0
        hull_area = cv2.contourArea(cv2.convexHull(c))
        solidity = min(1.0, area / hull_area) if hull_area > 0 else 1.0
        aspect = w / h if h else 0.0

        if circ < p["min_circularity"]:
            rej["shape"] += 1
            continue
        if aspect < p["min_aspect"] or (p["max_aspect"] > 0 and aspect > p["max_aspect"]):
            rej["shape"] += 1
            continue

        offset = np.array([[[x, y]]], dtype=np.int32)
        box = cv2.boxPoints(cv2.minAreaRect(c)) + np.array([x, y], dtype=np.float32)
        mean_bgr = cv2.mean(img[y:y + h, x:x + w], mask=roi * 255)[:3]
        objs.append({
            "label": int(lab), "x": x, "y": y, "w": w, "h": h, "area": area,
            "cx": float(cents[lab][0]), "cy": float(cents[lab][1]),
            "perimeter": perim, "circularity": circ, "solidity": solidity,
            "aspect": aspect,
            "color_hex": "#{:02x}{:02x}{:02x}".format(int(mean_bgr[2]), int(mean_bgr[1]), int(mean_bgr[0])),
            "_contour": c + offset, "_box": box,
        })

    key = {
        "area_desc": lambda o: -o["area"],
        "area_asc": lambda o: o["area"],
        "circularity_desc": lambda o: -o["circularity"],
        "position": lambda o: (int(o["cy"] // max(1, H * 0.05)), o["cx"]),
    }[p["sort_by"]]
    objs.sort(key=key)
    colors = _palette(len(objs))
    for i, o in enumerate(objs, start=1):
        o["id"] = i
        o["color"] = colors[i - 1]
    return objs, rej, truncated


def analyze(img, p):
    """Run the full pipeline and return every intermediate result."""
    t0 = time.perf_counter()
    gray0 = _to_gray(img, p["channel"])
    gray = _smooth(_enhance(gray0, p), p)
    mask, T, dark = _threshold(gray, p)
    clean = _morphology(mask, p)
    n, labels, stats, cents = _label(clean, p)
    objs, rej, truncated = _filter_and_measure(img, n, labels, stats, cents, p)
    return {
        "gray": gray, "mask": mask, "clean": clean, "labels": labels, "n": n,
        "objs": objs, "rejected": rej, "truncated": truncated,
        "T": T, "dark": dark, "ms": (time.perf_counter() - t0) * 1000.0,
    }


# ---------------------------------------------------------------------------
# Rendering
# ---------------------------------------------------------------------------
def _hex_to_bgr(h):
    return (int(h[5:7], 16), int(h[3:5], 16), int(h[1:3], 16))


def render_labels(an):
    """Colour every kept object; components that were filtered out show as dim grey."""
    labels = an["labels"]
    lut = np.zeros((an["n"], 3), np.uint8)
    lut[1:] = (70, 70, 70)
    for o in an["objs"]:
        lut[o["label"]] = o["color"]
    return lut[labels]


def _put_tag(img, text, x, y, scale, thick, bg):
    (tw, th), base = cv2.getTextSize(text, FONT, scale, thick)
    H, W = img.shape[:2]
    x = int(max(0, min(x, W - tw - 6)))
    y = int(max(th + 6, min(y, H - base - 2)))
    cv2.rectangle(img, (x, y - th - 5), (x + tw + 6, y + base), bg, -1)
    lum = 0.114 * bg[0] + 0.587 * bg[1] + 0.299 * bg[2]
    fg = (20, 20, 20) if lum > 150 else (255, 255, 255)
    cv2.putText(img, text, (x + 3, y - 2), FONT, scale, fg, thick, cv2.LINE_AA)


def render_result(img, an, p):
    """Original photo with fills, boxes / outlines, ids, areas and centroids drawn on top."""
    out = img.copy()
    H, W = out.shape[:2]
    objs = an["objs"]
    s = max(1.0, max(H, W) / 1000.0)
    thick = max(1, int(round(p["box_thickness"] * s)))
    fscale = p["font_scale"] * s
    fthick = max(1, int(round(s)))
    box_bgr = _hex_to_bgr(p["box_color"])

    if p["fill_opacity"] > 0 and objs:
        lut = np.zeros((an["n"], 3), np.uint8)
        keep = np.zeros(an["n"], bool)
        for o in objs:
            lut[o["label"]] = o["color"]
            keep[o["label"]] = True
        tint = lut[an["labels"]]
        m = keep[an["labels"]]
        blended = cv2.addWeighted(out, 1 - p["fill_opacity"], tint, p["fill_opacity"], 0)
        out[m] = blended[m]

    for o in objs:
        x, y, w, h = o["x"], o["y"], o["w"], o["h"]
        if p["box_style"] == "rect":
            cv2.rectangle(out, (x, y), (x + w, y + h), box_bgr, thick, cv2.LINE_AA)
        elif p["box_style"] == "rotated":
            cv2.polylines(out, [np.round(o["_box"]).astype(np.int32)], True, box_bgr, thick, cv2.LINE_AA)
        elif p["box_style"] == "contour":
            cv2.drawContours(out, [o["_contour"]], -1, box_bgr, thick, cv2.LINE_AA)

        if p["show_centroid"]:
            c = (int(round(o["cx"])), int(round(o["cy"])))
            r = max(3, int(round(3 * s)))
            cv2.circle(out, c, r + 2, (255, 255, 255), -1, cv2.LINE_AA)
            cv2.circle(out, c, r, box_bgr, -1, cv2.LINE_AA)

        parts = []
        if p["show_id"]:
            parts.append(f"#{o['id']}")
        if p["show_area"]:
            parts.append(f"{o['area']}px")
        if parts:
            _put_tag(out, "  ".join(parts), x, y - 2, fscale, fthick, box_bgr)
    return out


# ---------------------------------------------------------------------------
# Encoding helpers
# ---------------------------------------------------------------------------
def encode_png(img):
    ok, buf = cv2.imencode(".png", img, [cv2.IMWRITE_PNG_COMPRESSION, 3])
    if not ok:
        raise RuntimeError("PNG encoding failed")
    return buf.tobytes()


def encode_jpg(img, quality=86):
    ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, quality])
    if not ok:
        raise RuntimeError("JPEG encoding failed")
    return buf.tobytes()


def _data_url(img, fmt, nearest=False, scale=1.0):
    if scale < 1.0:
        interp = cv2.INTER_NEAREST if nearest else cv2.INTER_AREA
        img = cv2.resize(img, None, fx=scale, fy=scale, interpolation=interp)
    if fmt == "png":
        return "data:image/png;base64," + base64.b64encode(encode_png(img)).decode()
    return "data:image/jpeg;base64," + base64.b64encode(encode_jpg(img, 84)).decode()


def preview_scale(img):
    return min(1.0, PREVIEW_MAX / max(img.shape[:2]))


def preview_jpeg(img):
    s = preview_scale(img)
    if s < 1.0:
        img = cv2.resize(img, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
    return encode_jpg(img, 88)


def thumbnail_data_url(img, width=200):
    h, w = img.shape[:2]
    s = min(1.0, width / max(w, h))
    small = cv2.resize(img, None, fx=s, fy=s, interpolation=cv2.INTER_AREA) if s < 1 else img
    return "data:image/jpeg;base64," + base64.b64encode(encode_jpg(small, 80)).decode()


# ---------------------------------------------------------------------------
# UI payload
# ---------------------------------------------------------------------------
def public_object(o):
    return {k: (round(v, 4) if isinstance(v, float) else v)
            for k, v in o.items() if not k.startswith("_") and k not in ("color", "label")}


def process_for_ui(img, p):
    """Return the JSON-serialisable payload the browser needs for one image."""
    an = analyze(img, p)
    H, W = img.shape[:2]
    sc = preview_scale(img)
    result = render_result(img, an, p)

    total = H * W
    kept_area = sum(o["area"] for o in an["objs"])
    hist = cv2.calcHist([an["gray"]], [0], None, [256], [0, 256]).ravel().astype(int).tolist()

    return {
        "width": W, "height": H, "scale": sc,
        "stages": {
            "gray": _data_url(an["gray"], "jpg", scale=sc),
            "binary": _data_url(an["mask"], "png", nearest=True, scale=sc),
            "morph": _data_url(an["clean"], "png", nearest=True, scale=sc),
            "labels": _data_url(render_labels(an), "png", nearest=True, scale=sc),
            "result": _data_url(result, "jpg", scale=sc),
        },
        "histogram": hist,
        "threshold": None if an["T"] is None else float(an["T"]),
        "objects_dark": bool(an["dark"]),
        "summary": {
            "components": int(an["n"] - 1),
            "kept": len(an["objs"]),
            "rejected": an["rejected"],
            "coverage": round(100.0 * kept_area / total, 2) if total else 0.0,
            "truncated": an["truncated"],
            "ms": round(an["ms"], 1),
        },
        "objects": [public_object(o) for o in an["objs"]],
    }


# ---------------------------------------------------------------------------
# Export
# ---------------------------------------------------------------------------
def _crop_bounds(o, pad, H, W):
    return max(0, o["x"] - pad), max(0, o["y"] - pad), min(W, o["x"] + o["w"] + pad), min(H, o["y"] + o["h"] + pad)


def crop_png(img, an, obj, pad, transparent):
    """Crop one object. Transparent mode keeps only the pixels of this component."""
    H, W = img.shape[:2]
    x0, y0, x1, y1 = _crop_bounds(obj, pad, H, W)
    crop = img[y0:y1, x0:x1]
    if not transparent:
        return encode_png(crop)
    rgba = cv2.cvtColor(crop, cv2.COLOR_BGR2BGRA)
    rgba[:, :, 3] = (an["labels"][y0:y1, x0:x1] == obj["label"]).astype(np.uint8) * 255
    return encode_png(rgba)


def objects_csv(an):
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["id", "x", "y", "width", "height", "area_px", "centroid_x", "centroid_y",
                "perimeter_px", "circularity", "solidity", "aspect_ratio", "mean_color"])
    for o in an["objs"]:
        w.writerow([o["id"], o["x"], o["y"], o["w"], o["h"], o["area"],
                    round(o["cx"], 2), round(o["cy"], 2), round(o["perimeter"], 2),
                    round(o["circularity"], 4), round(o["solidity"], 4),
                    round(o["aspect"], 4), o["color_hex"]])
    return buf.getvalue().encode("utf-8")


def bundle_files(img, p):
    """All export artefacts for one image as {relative_path: bytes}."""
    an = analyze(img, p)
    files = {
        "annotated.png": encode_png(render_result(img, an, p)),
        # Two distinct stages, saved separately: thresholding produces the binary mask;
        # morphology then cleans it. Conflating them under one file loses the comparison
        # the pipeline is built to show.
        "binary_mask.png": encode_png(an["mask"]),
        "morphology_mask.png": encode_png(an["clean"]),
        "labels_colored.png": encode_png(render_labels(an)),
        "objects.csv": objects_csv(an),
        "parameters.json": json.dumps(p, indent=2).encode("utf-8"),
    }
    for o in an["objs"]:
        stem = f"crops/object_{o['id']:03d}"
        if p["crop_format"] in ("both", "bbox"):
            files[f"{stem}.png"] = crop_png(img, an, o, p["padding"], False)
        if p["crop_format"] in ("both", "transparent"):
            files[f"{stem}_transparent.png"] = crop_png(img, an, o, p["padding"], True)
    return files


def zip_bytes(files):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for name, data in files.items():
            zf.writestr(name, data)
    return buf.getvalue()


def safe_stem(name):
    stem = re.sub(r"\.[A-Za-z0-9]{1,5}$", "", name or "image")
    return re.sub(r"[^A-Za-z0-9._-]+", "_", stem).strip("._") or "image"


# ---------------------------------------------------------------------------
# Built-in sample images (so the app is usable before you load a photo)
# ---------------------------------------------------------------------------
def _noise(img, rng, sigma, salt=0.003):
    out = img.astype(np.float32) + rng.normal(0, sigma, img.shape)
    out = np.clip(out, 0, 255).astype(np.uint8)
    H, W = out.shape[:2]
    n = int(H * W * salt)
    ys, xs = rng.integers(0, H, n), rng.integers(0, W, n)
    out[ys, xs] = rng.choice([0, 255], size=(n, 1))
    return out


def make_sample(kind):
    """Return (display_name, BGR image) for a built-in sample."""
    H, W = 620, 900
    if kind == "coins":
        rng = np.random.default_rng(1)
        img = np.full((H, W, 3), (226, 232, 236), np.uint8)
        coins = [(140, 150, 62), (300, 140, 48), (470, 170, 70), (660, 130, 44), (790, 270, 52),
                 (190, 340, 55), (380, 385, 66), (560, 430, 50), (720, 490, 58), (110, 520, 40), (300, 545, 36)]
        for cx, cy, r in coins:
            cv2.circle(img, (cx + 5, cy + 6), r + 3, (198, 204, 208), -1, cv2.LINE_AA)
            cv2.circle(img, (cx, cy), r, (58, 86, 150), -1, cv2.LINE_AA)
            cv2.circle(img, (cx, cy), int(r * 0.78), (78, 112, 180), 2, cv2.LINE_AA)
        cv2.circle(img, (470, 170), 14, (226, 232, 236), -1, cv2.LINE_AA)   # a hole to fill
        for _ in range(40):                                                  # dust specks
            cv2.circle(img, (int(rng.integers(0, W)), int(rng.integers(0, H))), int(rng.integers(1, 3)), (60, 60, 60), -1)
        return "sample_coins.png", _noise(img, rng, 5)

    if kind == "cells":
        rng = np.random.default_rng(2)
        img = np.full((H, W, 3), (30, 24, 22), np.uint8)
        for _ in range(34):
            c = (int(rng.integers(50, W - 50)), int(rng.integers(50, H - 50)))
            ax = (int(rng.integers(18, 40)), int(rng.integers(14, 32)))
            shade = int(rng.integers(150, 235))
            cv2.ellipse(img, c, ax, int(rng.integers(0, 180)), 0, 360, (shade * 0.45, shade, shade * 0.55), -1, cv2.LINE_AA)
        img = cv2.GaussianBlur(img, (7, 7), 0)
        for _ in range(60):
            cv2.circle(img, (int(rng.integers(0, W)), int(rng.integers(0, H))), 2, (120, 150, 120), -1)
        return "sample_cells.png", _noise(img, rng, 7)

    if kind == "uneven":
        rng = np.random.default_rng(3)
        mask = np.zeros((H, W), np.uint8)
        placed = []

        def free(cx, cy, r):
            return all((cx - ox) ** 2 + (cy - oy) ** 2 > (r + orad + 14) ** 2 for ox, oy, orad in placed)

        while len(placed) < 15:
            r = int(rng.integers(20, 42))
            cx, cy = int(rng.integers(r + 20, W - r - 20)), int(rng.integers(r + 20, H - r - 20))
            if not free(cx, cy, r):
                continue
            placed.append((cx, cy, r))
            if len(placed) % 2:
                cv2.circle(mask, (cx, cy), r, 255, -1)
            else:
                cv2.rectangle(mask, (cx - r, cy - int(r * 0.7)), (cx + r, cy + int(r * 0.7)), 255, -1)
        grad = np.linspace(0.30, 1.0, W, dtype=np.float32)[None, :, None]
        base = np.full((H, W, 3), (232, 236, 238), np.float32) * grad
        ink = np.full((H, W, 3), (70, 74, 82), np.float32) * grad
        img = np.where(mask[:, :, None] > 0, ink, base).astype(np.uint8)
        return "sample_uneven_lighting.png", _noise(img, rng, 4)

    raise ValueError("Unknown sample")
