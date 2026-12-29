# Component Lab

**An interactive local workbench for connected-component object extraction.**

Built with Python, OpenCV, and NumPy — zero web frameworks required. Load any image, tune every stage of the classical Digital Image Processing (DIP) pipeline with live previews, inspect individual detected components, and export masks, crops, measurements, and parameter presets.

![Python](https://img.shields.io/badge/Python-3.9%2B-3776AB?logo=python&logoColor=white)
![OpenCV](https://img.shields.io/badge/OpenCV-4.5%2B-5C3EE8?logo=opencv&logoColor=white)
![NumPy](https://img.shields.io/badge/NumPy-1.21%2B-013243?logo=numpy&logoColor=white)
![Runs Locally](https://img.shields.io/badge/Privacy-100%25%20Local-E3A53D)

---

## Pipeline Overview

Component Lab exposes a classic five-stage object-extraction pipeline where every intermediate output is visible and configurable:

```
Input Image → Preprocessing → Thresholding → Binary Morphology → Connected Component Labeling → Filtering & Export
```

| Stage 1 · Grayscale & Smooth | Stage 2 · Otsu Threshold | Stage 3 · Morphology | Stage 4 · CCL Labels |
| :---: | :---: | :---: | :---: |
| ![Grayscale](docs/assets/stage-1-grayscale.png) | ![Threshold](docs/assets/stage-2-threshold.png) | ![Morphology](docs/assets/stage-3-morphology.png) | ![Labels](docs/assets/stage-4-labels.png) |

### Final Annotated Output

<p align="center">
  <img src="docs/assets/stage-5-result.png" alt="Annotated connected-component output" width="760">
</p>

> **Note:** On the sample photo above (mixed pink/cyan lighting), switching from luminance to the red channel yields 5 retained connected regions (`#1`–`#5`). Connected components capture connected foreground regions in the binary mask rather than semantic objects — channel choice and threshold settings strongly affect the output.

---

## Features

| Stage / Area | Capabilities |
| :--- | :--- |
| **Preprocessing** | Grayscale source selection (luminance, R, G, B, Lab lightness, HSV saturation), contrast enhancement (CLAHE, histogram equalization, contrast stretch), smoothing (Gaussian, median, bilateral) |
| **Thresholding** | Otsu, triangle, manual, adaptive mean, adaptive Gaussian; auto or forced polarity |
| **Binary Morphology** | Configurable opening/closing (kernel size, iterations, order), ellipse / rectangle / cross structuring elements, fill interior holes |
| **Connected Components** | 4- or 8-connectivity; OpenCV default, Wu (SAUF), Grana (BBDT), and Bolelli (Spaghetti) algorithms |
| **Object Filters** | Min/max area, circularity, aspect ratio, remove border-touching objects, custom numbering order |
| **Interactive Viewer** | Live 6-stage pipeline strip (`1`–`6`), side-by-side compare (`S`), zoom/pan, clickable object inspector with measurements & histogram |
| **Export** | One-click ZIP bundle, CSV measurements, annotated image, raw binary mask, morphology mask, colored label map, per-object crops & transparent cut-outs, `parameters.json` |

Includes **6 built-in presets**, **3 synthetic sample generators** (coins on paper, fluorescence cells, uneven lighting), light/dark theme toggle, and inline **`?`** theory notes for each section.

---

## Quick Start

```bash
git clone https://github.com/Shk-amin17/component-lab.git
cd component-lab/component_lab
pip install -r requirements.txt
python app.py
```

Your browser opens automatically at `http://127.0.0.1:8765`.

**CLI options:**
- `python app.py --port 9000` — run on a custom port
- `python app.py --no-browser` — start the server without launching a browser tab

Press `Ctrl+C` in the terminal to stop.

---

## Project Structure

```text
component-lab/
├── component_lab/              # Interactive local web workbench
│   ├── app.py                  # Local HTTP server (Python stdlib only)
│   ├── processing.py           # DIP pipeline, rendering & export engine
│   ├── requirements.txt        # opencv-python, numpy
│   ├── cat.jpg                 # Sample demo photograph
│   ├── README.md               # App-specific usage guide
│   └── static/                 # Vanilla HTML / CSS / JS frontend
│       ├── index.html
│       ├── style.css
│       └── app.js
├── docs/                       # Project documentation
│   ├── presentation.pdf        # Slide deck (PDF)
│   ├── presentation.pptx       # Slide deck (PowerPoint)
│   ├── research-paper.pdf      # Research paper (PDF)
│   ├── research-paper.docx     # Research paper (Word)
│   └── assets/                 # Pipeline preview images
└── README.md
```

---

## Documentation

- **Presentation Deck:** [PDF](docs/presentation.pdf) · [PPTX](docs/presentation.pptx)
- **Research Paper:** [PDF](docs/research-paper.pdf) · [DOCX](docs/research-paper.docx)
- **App Guide:** [component_lab/README.md](component_lab/README.md)

---

## Privacy

The server binds exclusively to `127.0.0.1`. All uploaded photos are processed in memory on your machine and are never sent over the network.

---

## References

1. R. C. Gonzalez and R. E. Woods, *Digital Image Processing*, 4th ed., Pearson, 2018.
2. N. Otsu, "A threshold selection method from gray-level histograms," *IEEE Trans. Syst., Man, Cybern.*, vol. 9, no. 1, pp. 62–66, 1979.
3. OpenCV Documentation — [Image Thresholding, Morphological Transformations, and Structural Analysis](https://docs.opencv.org/).
4. R. M. Haralick and L. G. Shapiro, *Computer and Robot Vision*, Vol. I, Addison-Wesley, 1992.

---

## Author

**Sheikh Amin Rehman**  
B.Tech Computer Science and Engineering (Cyber Security) · Digital Image Processing, Semester 5
