# Component Lab

A local workbench for **connected component based object extraction**.
Add photos, tune every step of the pipeline with live preview, inspect each detected
object, and export crops, masks and measurements. Everything runs on your own computer.

## Quick start

```
pip install -r requirements.txt
python app.py
```

Your browser opens at http://127.0.0.1:8765. (Use `python app.py --port 9000` for another
port, or `--no-browser` to skip opening the browser.) Press Ctrl+C in the terminal to stop.

Requires Python 3.9+ with `opencv-python` and `numpy`. No other packages, no internet.

## Adding photos

* **Add photos** button (multiple files allowed), drag and drop onto the window, or paste from the clipboard.
* **Samples** menu: coins on paper, cells in fluorescence, uneven lighting.
* Formats: PNG, JPG, BMP, TIFF, WebP.

## What you can adjust

| Section | Options |
|---|---|
| Preprocessing | grayscale source (luminance, R, G, B, Lab lightness, HSV saturation), CLAHE / histogram equalisation / contrast stretch, Gaussian / median / bilateral smoothing |
| Thresholding | Otsu, triangle, manual, adaptive mean, adaptive Gaussian; auto or forced polarity |
| Binary morphology | opening and closing (size, iterations, order), ellipse / rectangle / cross element, fill interior holes |
| Connected components | 4- or 8-connectivity, Wu / Grana / Bolelli algorithms |
| Object filters | min / max area, circularity, aspect ratio, remove border objects, numbering order |
| Display | bounding box, rotated box or exact contour, colour, thickness, fill opacity, ids, areas, centroids |
| Cropping | padding, plain crop and/or transparent cut-out |

Each section has a **?** button that explains the DIP theory behind it.
Six presets cover common situations and **Reset** restores the defaults.

## Viewer

* The strip under the image shows every pipeline stage live. Click a stage (or press 1 to 6) to inspect it.
* **Compare** (S) shows the original beside the current stage.
* Scroll to zoom, drag to pan, double-click to fit, 0 for actual size, F to fit.
* Click an object (or a table row) to see its measurements. Double-click a row to zoom to it.

## Export

* **Save to folder** writes crops, both masks, `objects.csv` and `parameters.json` to a folder on disk.
* **ZIP**, **CSV**, **Annotated**, **Mask** (the thresholded binary mask), **Morphology** (the same mask after opening/closing), **Labels** download individual results — the two masks are kept as separate files so the effect of morphological cleanup can be compared directly.
* "Include all photos" applies ZIP and Save to folder to every loaded photo.
* Per-object **Crop** and **Cut-out** buttons appear when an object is selected.

## Project layout

```
app.py          local web server (standard library only)
processing.py   the DIP pipeline, rendering, export (OpenCV + NumPy), heavily commented
static/         the user interface (index.html, style.css, app.js)
```

## Privacy

The server listens on 127.0.0.1 only. Photos are held in memory while the app runs and are never uploaded anywhere.
