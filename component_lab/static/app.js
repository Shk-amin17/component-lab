/* ==========================================================================
   Component Lab - front-end
   Talks to the local Python server (app.py); all image processing happens there.
   ========================================================================== */
(() => {
  'use strict';

  /* ------------------------------------------------------------------ *
   *  Small helpers
   * ------------------------------------------------------------------ */
  const $ = (s, r = document) => r.querySelector(s);

  /** Tiny hyperscript: h('div', {class:'x', onclick: fn}, child, ...). Text is always set safely. */
  function h(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k === 'html') n.innerHTML = v;            // trusted, developer-written strings only
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) n.append(c.nodeType ? c : document.createTextNode(c));
    return n;
  }
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const decimals = (step) => (String(step).split('.')[1] || '').length;

  /** Fire fn on a desktop double-click OR two touch taps close in time and space
   * (native 'dblclick' synthesis from touch is unreliable on several mobile browsers). */
  function onDoubleTap(el, fn) {
    let last = null;
    el.addEventListener('dblclick', (e) => { if (e.pointerType !== 'touch') fn(e); });
    el.addEventListener('pointerup', (e) => {
      if (e.pointerType === 'mouse') return;
      const now = performance.now();
      if (last && now - last.t < 350 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 24) { last = null; fn(e); }
      else last = { t: now, x: e.clientX, y: e.clientY };
    });
  }

  const ICONS = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    x: '<path d="M18 6L6 18M6 6l12 12"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
    reset: '<path d="M1 4v6h6M3.5 15a9 9 0 1 0 2.1-9.4L1 10"/>',
    fit: '<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/>',
    split: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 3v18"/>',
    help: '<circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01"/>',
    folder: '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>',
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6"/>',
    layers: '<path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/>',
    chevron: '<path d="M9 18l6-6-6-6"/>',
    sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
    grid: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>',
  };
  const icon = (name, size = 16) =>
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  const ico = (name, size) => h('span', { class: 'ico', html: icon(name, size) });
  /** Fill an existing button with an icon and a text label. */
  function label(btn, name, text, size = 16) {
    btn.replaceChildren(ico(name, size), ...(text ? [h('span', { text })] : []));
  }

  /* ------------------------------------------------------------------ *
   *  Parameter schema - drives the whole settings panel
   * ------------------------------------------------------------------ */
  const on = (key, ...vals) => (p) => vals.includes(p[key]);
  const SECTIONS = [
    {
      id: 'pre', title: 'Preprocessing', open: true,
      help: '<b>Grayscale</b> collapses colour into one intensity value (luminance Y = 0.299 R + 0.587 G + 0.114 B). ' +
        '<b>CLAHE</b> or equalisation stretch the contrast. <b>Blurring</b> suppresses noise before thresholding: ' +
        'Gaussian for smooth noise, median for salt-and-pepper, bilateral to keep edges sharp.',
      fields: [
        { key: 'channel', label: 'Grayscale source', type: 'select', options: [
          ['luminance', 'Luminance (weighted RGB)'], ['red', 'Red channel'], ['green', 'Green channel'],
          ['blue', 'Blue channel'], ['lightness', 'Lightness (Lab L)'], ['saturation', 'Saturation (HSV S)']] },
        { key: 'enhance', label: 'Contrast enhancement', type: 'select', options: [
          ['none', 'None'], ['clahe', 'CLAHE (local)'], ['equalize', 'Histogram equalisation'], ['stretch', 'Contrast stretch']] },
        { key: 'clahe_clip', label: 'CLAHE clip limit', type: 'range', min: 1, max: 10, step: 0.5, showIf: on('enhance', 'clahe') },
        { key: 'blur', label: 'Smoothing filter', type: 'select', options: [
          ['none', 'None'], ['gaussian', 'Gaussian blur'], ['median', 'Median blur'], ['bilateral', 'Bilateral (edge-preserving)']] },
        { key: 'blur_size', label: 'Kernel size', type: 'range', min: 1, max: 31, step: 2, odd: true, unit: 'px', showIf: (p) => p.blur !== 'none' },
      ],
    },
    {
      id: 'thr', title: 'Thresholding', open: true,
      help: '<b>Thresholding</b> turns intensity into a binary mask. <b>Otsu</b> chooses the T that maximises the between-class variance. ' +
        '<b>Triangle</b> suits histograms with one dominant peak. <b>Adaptive</b> compares each pixel with the mean of its neighbourhood, ' +
        'which copes with uneven lighting. <b>Polarity</b> says whether objects are darker or brighter than the background.',
      fields: [
        { key: 'thresh_method', label: 'Method', type: 'select', options: [
          ['otsu', "Otsu's automatic threshold"], ['triangle', 'Triangle'], ['manual', 'Manual threshold'],
          ['adaptive_mean', 'Adaptive (local mean)'], ['adaptive_gaussian', 'Adaptive (Gaussian-weighted)']] },
        { key: 'polarity', label: 'Objects are', type: 'select', options: [
          ['auto', 'Auto-detect'], ['dark', 'Darker than background'], ['bright', 'Brighter than background']] },
        { key: 'manual_t', label: 'Threshold T', type: 'range', min: 0, max: 255, step: 1, showIf: on('thresh_method', 'manual') },
        { key: 'adaptive_block', label: 'Neighbourhood size', type: 'range', min: 3, max: 301, step: 2, odd: true, unit: 'px',
          showIf: on('thresh_method', 'adaptive_mean', 'adaptive_gaussian') },
        { key: 'adaptive_c', label: 'Offset C', type: 'range', min: -30, max: 30, step: 1,
          showIf: on('thresh_method', 'adaptive_mean', 'adaptive_gaussian') },
      ],
    },
    {
      id: 'morph', title: 'Binary morphology', open: true,
      help: '<b>Opening</b> (erode, then dilate) deletes specks smaller than the structuring element. ' +
        '<b>Closing</b> (dilate, then erode) fills small holes and gaps. Bigger kernels remove bigger defects but can distort small objects. ' +
        'A size of 1 or 0 iterations skips that step.',
      fields: [
        { key: 'kernel_shape', label: 'Structuring element', type: 'select', options: [
          ['ellipse', 'Ellipse'], ['rect', 'Rectangle'], ['cross', 'Cross']] },
        { key: 'morph_order', label: 'Order', type: 'select', options: [
          ['open_close', 'Opening, then closing'], ['close_open', 'Closing, then opening']] },
        { key: 'open_size', label: 'Opening kernel', type: 'range', min: 1, max: 21, step: 1, unit: 'px' },
        { key: 'open_iter', label: 'Opening iterations', type: 'range', min: 0, max: 5, step: 1 },
        { key: 'close_size', label: 'Closing kernel', type: 'range', min: 1, max: 21, step: 1, unit: 'px' },
        { key: 'close_iter', label: 'Closing iterations', type: 'range', min: 0, max: 5, step: 1 },
        { key: 'fill_holes', label: 'Fill interior holes', type: 'switch' },
      ],
    },
    {
      id: 'ccl', title: 'Connected components', open: false,
      help: '<b>Connected component labeling</b> gives each group of touching foreground pixels its own id. ' +
        '<b>8-connectivity</b> also joins diagonal neighbours, <b>4-connectivity</b> does not. ' +
        'All algorithms return the same labels; they only differ in speed.',
      fields: [
        { key: 'connectivity', label: 'Connectivity', type: 'select', numeric: true, options: [
          [8, '8-connected (includes diagonals)'], [4, '4-connected (edges only)']] },
        { key: 'ccl_algo', label: 'Algorithm', type: 'select', options: [
          ['default', 'OpenCV default'], ['wu', 'Wu (SAUF, two-pass)'], ['grana', 'Grana (BBDT)'], ['bolelli', 'Bolelli (Spaghetti)']] },
      ],
    },
    {
      id: 'filter', title: 'Object filters', open: true,
      help: '<b>Area</b> filtering removes leftover noise blobs. <b>Circularity</b> = 4πA / P² is 1 for a perfect circle. ' +
        '<b>Aspect ratio</b> = width / height. Set a limit to 0 to switch it off.',
      fields: [
        { key: 'min_area', label: 'Minimum area', type: 'range', min: 0, max: 5000, step: 10, unit: 'px', hardMax: 50000000 },
        { key: 'max_area', label: 'Maximum area (0 = no limit)', type: 'range', min: 0, max: 200000, step: 500, unit: 'px', hardMax: 500000000 },
        { key: 'min_circularity', label: 'Minimum circularity', type: 'range', min: 0, max: 1, step: 0.05 },
        { key: 'min_aspect', label: 'Minimum aspect ratio', type: 'range', min: 0, max: 10, step: 0.1 },
        { key: 'max_aspect', label: 'Maximum aspect ratio', type: 'range', min: 0, max: 10, step: 0.1 },
        { key: 'clear_border', label: 'Remove objects touching the border', type: 'switch' },
        { key: 'sort_by', label: 'Number objects by', type: 'select', options: [
          ['area_desc', 'Largest first'], ['area_asc', 'Smallest first'], ['position', 'Reading order'], ['circularity_desc', 'Most circular first']] },
      ],
    },
    {
      id: 'display', title: 'Display', open: false, display: true,
      help: 'Choose how detected objects are drawn on the result image. Changing these never alters which objects are found.',
      fields: [
        { key: 'box_style', label: 'Outline style', type: 'select', options: [
          ['rect', 'Bounding box'], ['rotated', 'Rotated bounding box'], ['contour', 'Exact contour'], ['none', 'None']] },
        { key: 'box_color', label: 'Outline colour', type: 'color' },
        { key: 'box_thickness', label: 'Line thickness', type: 'range', min: 1, max: 8, step: 1, unit: 'px' },
        { key: 'fill_opacity', label: 'Fill opacity', type: 'range', min: 0, max: 0.8, step: 0.05 },
        { key: 'show_id', label: 'Show object numbers', type: 'switch' },
        { key: 'show_area', label: 'Show areas', type: 'switch' },
        { key: 'show_centroid', label: 'Show centroids', type: 'switch' },
        { key: 'font_scale', label: 'Text size', type: 'range', min: 0.3, max: 2, step: 0.1 },
      ],
    },
    {
      id: 'export', title: 'Cropping', open: false, display: true,
      help: '<b>Padding</b> adds a margin around each crop. <b>Cut-outs</b> are PNGs that keep only the pixels of that component and make everything else transparent.',
      fields: [
        { key: 'padding', label: 'Crop padding', type: 'range', min: 0, max: 100, step: 1, unit: 'px', hardMax: 300 },
        { key: 'crop_format', label: 'Save as', type: 'select', options: [
          ['both', 'Plain crop and transparent cut-out'], ['bbox', 'Plain crop only'], ['transparent', 'Transparent cut-out only']] },
      ],
    },
  ];
  const FIELD = {};
  const DISPLAY_KEYS = new Set();
  for (const s of SECTIONS) for (const f of s.fields) { FIELD[f.key] = f; if (s.display) DISPLAY_KEYS.add(f.key); }

  const PRESETS = [
    { id: 'default', label: 'Default', values: {} },
    { id: 'dark', label: 'Dark on light', values: { polarity: 'dark', thresh_method: 'otsu', blur: 'gaussian', blur_size: 5, open_size: 3, close_size: 3, fill_holes: true, min_area: 150 } },
    { id: 'bright', label: 'Bright on dark', values: { polarity: 'bright', thresh_method: 'otsu', blur: 'gaussian', blur_size: 5, open_size: 3, close_size: 5, fill_holes: true, min_area: 60 } },
    { id: 'noisy', label: 'Noisy photo', values: { blur: 'median', blur_size: 5, open_size: 5, open_iter: 2, close_size: 5, min_area: 300 } },
    { id: 'uneven', label: 'Uneven lighting', values: { thresh_method: 'adaptive_gaussian', adaptive_block: 101, adaptive_c: 10, blur: 'gaussian', blur_size: 5, fill_holes: true, min_area: 300 } },
    { id: 'fine', label: 'Small details', values: { blur: 'gaussian', blur_size: 3, open_size: 1, close_size: 1, min_area: 12 } },
  ];

  const STAGES = [
    { id: 'original', name: 'Original', info: 'Your photo, unchanged.' },
    { id: 'gray', name: 'Grayscale', info: 'Enhanced and smoothed grayscale, the image the thresholder actually sees.' },
    { id: 'binary', name: 'Threshold', info: 'Thresholding splits pixels into object (white) and background (black).' },
    { id: 'morph', name: 'Morphology', info: 'Opening removes specks, closing fills holes.' },
    { id: 'labels', name: 'Labels', info: 'Each connected component gets its own colour. Grey blobs were rejected by the filters.' },
    { id: 'result', name: 'Result', info: 'Kept objects with outlines. Click one to inspect it.' },
  ];

  const SAMPLES = [
    ['coins', 'Coins on paper', 'Dark objects, salt-and-pepper noise, one hole'],
    ['cells', 'Cells in fluorescence', 'Bright objects on a dark background'],
    ['uneven', 'Uneven lighting', 'Where a single global threshold fails'],
  ];

  /* ------------------------------------------------------------------ *
   *  State
   * ------------------------------------------------------------------ */
  const state = {
    defaults: {}, params: {}, preset: 'default',
    images: [], currentId: null,
    result: null, stage: 'result', split: false,
    selected: null, sort: { key: 'id', dir: 1 },
    view: { k: 1, x: 0, y: 0 }, userZoomed: false,
    orig: null,
  };

  const els = {};
  const fieldEls = {};
  const STORE = 'componentlab.v1';
  const store = {
    get() { try { return JSON.parse(localStorage.getItem(STORE) || '{}'); } catch { return {}; } },
    set(patch) { try { localStorage.setItem(STORE, JSON.stringify({ ...store.get(), ...patch })); } catch { /* storage unavailable */ } },
  };

  /* ------------------------------------------------------------------ *
   *  API
   * ------------------------------------------------------------------ */
  const HDR = { 'X-Requested-With': 'ComponentLab' };
  async function request(url, opts = {}) {
    let res;
    try { res = await fetch(url, opts); } catch { throw new Error('Cannot reach the local server. Is app.py still running?'); }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return res;
  }
  const api = {
    get: async (url) => (await request(url)).json(),
    post: async (url, body, signal) => (await request(url, { method: 'POST', headers: { ...HDR, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal })).json(),
    del: async (url) => (await request(url, { method: 'DELETE', headers: HDR })).json(),
    async download(url, body, fallback) {
      const res = await request(url, { method: 'POST', headers: { ...HDR, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const m = /filename="?([^";]+)"?/.exec(res.headers.get('Content-Disposition') || '');
      saveBlob(await res.blob(), m ? m[1] : fallback);
    },
  };
  function saveBlob(blob, name) {
    const a = h('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  function toast(msg, type = 'ok') {
    const t = h('div', { class: 'toast ' + type, text: msg });
    els.toasts.append(t);
    setTimeout(() => t.remove(), type === 'error' ? 6500 : 3600);
  }

  /* ------------------------------------------------------------------ *
   *  Settings panel
   * ------------------------------------------------------------------ */
  function buildControls() {
    const root = els.controls;
    root.replaceChildren();
    for (const s of SECTIONS) {
      const help = h('div', { class: 'section-help', html: s.help, hidden: true });
      const helpBtn = h('button', {
        class: 'help-btn', type: 'button', 'aria-expanded': 'false', title: 'What does this step do?', 'aria-label': `About ${s.title}`,
        html: icon('help', 15),
        onclick: (e) => {
          e.preventDefault(); e.stopPropagation();
          help.hidden = !help.hidden;
          helpBtn.setAttribute('aria-expanded', String(!help.hidden));
        },
      });
      const fields = h('div', { class: 'fields' });
      for (const f of s.fields) fields.append(buildField(f));
      const det = h('details', { class: 'section', open: s.open },
        h('summary', {}, h('span', { class: 'chev', html: icon('chevron', 14) }), h('span', { text: s.title }), helpBtn),
        help, fields);
      root.append(det);
    }
    syncControls();
  }

  function buildField(f) {
    const row = h('div', { class: 'field ' + f.type + '-field' });
    let input;
    if (f.type === 'select') {
      input = h('select', { id: 'f_' + f.key, onchange: () => setParam(f.key, f.numeric ? Number(input.value) : input.value) },
        f.options.map(([v, t]) => h('option', { value: v, text: t })));
      row.append(h('label', { class: 'lab', for: 'f_' + f.key, text: f.label }), input);
    } else if (f.type === 'range') {
      const num = h('input', { type: 'number', min: f.min, max: f.hardMax ?? f.max, step: f.step, 'aria-label': f.label });
      const rng = h('input', { type: 'range', min: f.min, max: f.max, step: f.step, id: 'f_' + f.key, 'aria-label': f.label });
      const pct = () => rng.style.setProperty('--p', `${((clamp(Number(rng.value), f.min, f.max) - f.min) / (f.max - f.min)) * 100}%`);
      rng.addEventListener('input', () => { num.value = fmt(Number(rng.value), f.step); pct(); setParam(f.key, Number(rng.value)); });
      num.addEventListener('change', () => {
        let v = Number(num.value);
        if (!Number.isFinite(v)) v = state.params[f.key];
        v = clamp(v, f.min, f.hardMax ?? f.max);
        if (f.odd && v % 2 === 0) v += 1;
        num.value = fmt(v, f.step); rng.value = v; pct(); setParam(f.key, v);
      });
      input = { rng, num, pct };
      row.append(h('label', { class: 'lab', for: 'f_' + f.key }, h('span', { text: f.label }), f.unit ? h('small', { text: f.unit }) : null),
        h('div', { class: 'range-row' }, rng, num));
    } else if (f.type === 'switch') {
      input = h('input', { type: 'checkbox', id: 'f_' + f.key, onchange: () => setParam(f.key, input.checked) });
      row.append(h('label', { for: 'f_' + f.key, text: f.label }), h('span', { class: 'switch' }, input, h('i')));
    } else if (f.type === 'color') {
      input = h('input', { type: 'color', id: 'f_' + f.key, oninput: () => setParam(f.key, input.value) });
      row.append(h('label', { for: 'f_' + f.key, text: f.label }), input);
    }
    fieldEls[f.key] = { row, input, f };
    return row;
  }
  const fmt = (v, step) => (decimals(step) ? Number(v).toFixed(decimals(step)) : String(Math.round(v)));

  /** Push state.params into every input and show/hide dependent rows. */
  function syncControls() {
    for (const { row, input, f } of Object.values(fieldEls)) {
      const v = state.params[f.key];
      if (f.type === 'range') { input.rng.value = v; input.num.value = fmt(v, f.step); input.pct(); }
      else if (f.type === 'switch') input.checked = !!v;
      else input.value = v;
      row.hidden = f.showIf ? !f.showIf(state.params) : false;
    }
    els.presetSel.value = state.preset;
  }

  let timer = null;
  function setParam(key, value) {
    state.params[key] = value;
    state.preset = 'custom';
    store.set({ params: state.params });
    syncControls();
    schedule();
  }

  function applyPreset(id) {
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return;
    const next = { ...state.defaults };
    for (const k of DISPLAY_KEYS) next[k] = state.params[k];          // keep how things are drawn
    Object.assign(next, p.values);
    state.params = next;
    state.preset = id;
    store.set({ params: state.params });
    syncControls();
    schedule(0);
  }

  function resetAll() {
    state.params = { ...state.defaults };
    state.preset = 'default';
    store.set({ params: state.params });
    syncControls();
    schedule(0);
    toast('All settings restored to their defaults.');
  }

  /* ------------------------------------------------------------------ *
   *  Photo library
   * ------------------------------------------------------------------ */
  function renderLibrary() {
    els.libCount.textContent = state.images.length;
    els.libGrid.replaceChildren();
    if (!state.images.length) {
      els.libGrid.append(h('div', { class: 'lib-empty', text: 'No photos yet. Add one, drop it in the window, or paste from the clipboard.' }));
    }
    for (const it of state.images) {
      const rm = h('button', {
        class: 'rm', type: 'button', title: 'Remove this photo', 'aria-label': `Remove ${it.name}`, html: icon('x', 12),
        onclick: (e) => { e.stopPropagation(); removeImage(it.id); },
      });
      els.libGrid.append(h('div', {
        class: 'thumb' + (it.id === state.currentId ? ' active' : ''), role: 'button', tabindex: '0', title: `${it.name} (${it.w} × ${it.h})`,
        onclick: () => selectImage(it.id),
        onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectImage(it.id); } },
      }, h('img', { src: it.thumb, alt: it.name, draggable: 'false' }), rm));
    }
    els.empty.hidden = state.images.length > 0;
    for (const id of ['btnSave', 'btnSplit']) els[id].disabled = !state.images.length;
    for (const b of els.exportGrid.children) b.disabled = !state.images.length;
  }

  async function removeImage(id) {
    try { await api.del('/api/images/' + id); } catch (e) { toast(e.message, 'error'); return; }
    state.images = state.images.filter((i) => i.id !== id);
    if (state.currentId === id) {
      if (state.images.length) selectImage(state.images[0].id);
      else { state.currentId = null; state.result = null; state.selected = null; clearViewer(); renderAll(); }
    }
    renderLibrary();
  }

  async function addFiles(files) {
    const list = [...files].filter((f) => f.type.startsWith('image/') || /\.(png|jpe?g|bmp|tiff?|webp)$/i.test(f.name));
    if (!list.length) { toast('Those files are not images. Use PNG, JPG, BMP, TIFF or WebP.', 'error'); return; }
    let first = null;
    for (const f of list) {
      try {
        const res = await request('/api/upload', { method: 'POST', headers: { ...HDR, 'X-Filename': encodeURIComponent(f.name) }, body: f });
        const item = await res.json();
        state.images.push(item);
        first = first || item;
      } catch (e) { toast(e.message, 'error'); }
    }
    if (first) { renderLibrary(); selectImage(first.id); }
  }

  async function addSample(kind) {
    try {
      const item = await api.post('/api/sample', { kind });
      state.images.push(item);
      renderLibrary();
      selectImage(item.id);
      if (kind === 'uneven') { toast('Tip: try the "Uneven lighting" preset on this sample.'); }
    } catch (e) { toast(e.message, 'error'); }
  }

  function selectImage(id) {
    const item = state.images.find((i) => i.id === id);
    if (!item) return;
    state.currentId = id;
    state.result = null;
    state.selected = null;
    state.userZoomed = false;
    els.empty.hidden = true;
    for (const st of [els.stageA, els.stageB]) { st.style.width = item.w + 'px'; st.style.height = item.h + 'px'; }
    const img = new Image();
    state.orig = img;
    img.onload = () => { if (state.orig === img) { if (!state.userZoomed) fit(); redrawThumbs(); renderSelected(); } };
    img.src = originalSrc();
    renderLibrary();
    renderAll();
    refreshViewer();
    schedule(0);
  }

  const currentItem = () => state.images.find((i) => i.id === state.currentId);
  const originalSrc = () => `/api/image/${state.currentId}`;

  /* ------------------------------------------------------------------ *
   *  Processing
   * ------------------------------------------------------------------ */
  let seq = 0;
  let controller = null;
  function schedule(delay = 170) {
    clearTimeout(timer);
    timer = setTimeout(run, delay);
  }
  async function run() {
    if (!state.currentId) return;
    const mine = ++seq;
    if (controller) controller.abort();
    controller = new AbortController();
    els.progress.classList.add('on');
    try {
      const r = await api.post('/api/process', { id: state.currentId, params: state.params }, controller.signal);
      if (mine !== seq) return;
      state.result = r;
      if (state.selected != null && !r.objects.some((o) => o.id === state.selected)) state.selected = null;
      renderAll();
      refreshViewer();
    } catch (e) {
      if (e.name === 'AbortError' || mine !== seq) return;
      toast(e.message, 'error');
    } finally {
      if (mine === seq) els.progress.classList.remove('on');
    }
  }

  /* ------------------------------------------------------------------ *
   *  Viewer: images, pan / zoom, selection
   * ------------------------------------------------------------------ */
  const imgToken = new WeakMap();
  function setImg(img, src) {
    if (img.dataset.src === src) return;
    const token = Symbol();
    imgToken.set(img, token);
    const tmp = new Image();
    tmp.src = src;
    const apply = () => { if (imgToken.get(img) === token) { img.src = src; img.dataset.src = src; } };
    (tmp.decode ? tmp.decode() : Promise.resolve()).then(apply, apply);
  }

  function stageSrc(id) {
    if (id === 'original' || !state.result) return originalSrc();
    return state.result.stages[id] || originalSrc();
  }

  function refreshViewer() {
    if (!state.currentId) return;
    const cur = STAGES.find((s) => s.id === state.stage);
    if (state.split) {
      setImg(els.imgA, originalSrc());
      setImg(els.imgB, stageSrc(state.stage));
      els.tagB.textContent = cur.name;
    } else {
      setImg(els.imgA, stageSrc(state.stage));
    }
    els.paneB.hidden = !state.split;
    els.tagA.hidden = !state.split;
    els.stageName.textContent = cur.name;
    els.stageInfo.textContent = cur.info;
    updateHighlight();
    applyView();
  }

  function clearViewer() {
    els.imgA.removeAttribute('src'); els.imgB.removeAttribute('src');
    delete els.imgA.dataset.src; delete els.imgB.dataset.src;
    els.empty.hidden = false;
    els.pipe.querySelectorAll('img').forEach((i) => i.remove());
  }

  function setStage(id) {
    state.stage = id;
    els.pipe.querySelectorAll('.step').forEach((b) => {
      const on_ = b.dataset.id === id;
      b.classList.toggle('active', on_);
      b.setAttribute('aria-selected', String(on_));
    });
    refreshViewer();
  }

  function paneSize() {
    const r = els.paneA.getBoundingClientRect();
    return { w: r.width, h: r.height };
  }
  function fit() {
    const it = currentItem();
    if (!it) return;
    const { w, h: ph } = paneSize();
    if (!w || !ph) return;
    const k = clamp(Math.min((w - 40) / it.w, (ph - 40) / it.h), 0.02, 32);
    state.view = { k, x: (w - it.w * k) / 2, y: (ph - it.h * k) / 2 };
    applyView();
  }
  function applyView() {
    const { k, x, y } = state.view;
    const t = `translate(${x}px, ${y}px) scale(${k})`;
    for (const st of [els.stageA, els.stageB]) { st.style.transform = t; st.classList.toggle('pixel', k >= 4); }
    els.zoomReadout.textContent = Math.round(k * 100) + '%';
    for (const hl of [els.hlA, els.hlB]) { hl.style.borderWidth = 2 / k + 'px'; hl.style.boxShadow = `0 0 0 ${1 / k}px rgba(255,255,255,.85)`; }
  }
  function zoomAt(factor, cx, cy) {
    const v = state.view;
    const k = clamp(v.k * factor, 0.02, 32);
    const f = k / v.k;
    state.view = { k, x: cx - (cx - v.x) * f, y: cy - (cy - v.y) * f };
    state.userZoomed = true;
    applyView();
  }
  function zoomCentre(factor) { const { w, h: ph } = paneSize(); zoomAt(factor, w / 2, ph / 2); }
  function actualSize() {
    const { w, h: ph } = paneSize(); const it = currentItem(); if (!it) return;
    state.view = { k: 1, x: (w - it.w) / 2, y: (ph - it.h) / 2 }; state.userZoomed = true; applyView();
  }
  function zoomToObject(o) {
    const { w, h: ph } = paneSize();
    const k = clamp(Math.min(w / (o.w * 1.8), ph / (o.h * 1.8)), 0.02, 12);
    state.view = { k, x: w / 2 - (o.x + o.w / 2) * k, y: ph / 2 - (o.y + o.h / 2) * k };
    state.userZoomed = true; applyView();
  }

  function toImage(e, pane) {
    const r = pane.getBoundingClientRect();
    return { x: (e.clientX - r.left - state.view.x) / state.view.k, y: (e.clientY - r.top - state.view.y) / state.view.k };
  }
  function hit(pt) {
    if (!state.result) return null;
    let best = null;
    for (const o of state.result.objects) {
      if (pt.x >= o.x && pt.x <= o.x + o.w && pt.y >= o.y && pt.y <= o.y + o.h && (!best || o.w * o.h < best.w * best.h)) best = o;
    }
    return best;
  }

  function bindViewer() {
    const vp = els.viewport;
    vp.style.touchAction = 'none';     // we handle pan/zoom ourselves (mouse drag + wheel + touch pinch)
    let drag = null;                   // single-pointer pan/tap
    let pinch = null;                  // two-pointer pinch-zoom
    const active = new Map();          // pointerId -> {x, y} for every pointer currently down
    let lastTap = null;                // {t, x, y} for manual double-tap detection (touch dblclick is unreliable)

    vp.addEventListener('wheel', (e) => {
      if (!state.currentId) return;
      e.preventDefault();
      const pane = e.target.closest('.pane') || els.paneA;
      const r = pane.getBoundingClientRect();
      zoomAt(Math.pow(1.0018, -e.deltaY), e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });

    function pinchFrom(pane) {
      const pts = [...active.values()];
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
      const r = pane.getBoundingClientRect();
      const mid = { x: (pts[0].x + pts[1].x) / 2 - r.left, y: (pts[0].y + pts[1].y) / 2 - r.top };
      return { pane, dist, mid, startK: state.view.k, startX: state.view.x, startY: state.view.y };
    }

    vp.addEventListener('pointerdown', (e) => {
      const pane = e.target.closest('.pane');
      if (!pane || !state.currentId) return;
      active.set(e.pointerId, { x: e.clientX, y: e.clientY });
      pane.setPointerCapture(e.pointerId);
      if (active.size >= 2) {
        drag = null;
        pane.classList.remove('dragging');
        pinch = pinchFrom(pane);
      } else if (e.button === 0 || e.pointerType !== 'mouse') {
        drag = { pane, sx: e.clientX, sy: e.clientY, ox: state.view.x, oy: state.view.y, moved: 0 };
        pane.classList.add('dragging');
      }
    });
    vp.addEventListener('pointermove', (e) => {
      if (!active.has(e.pointerId)) { trackCoords(e); return; }
      active.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && active.size >= 2) {
        const pts = [...active.values()];
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
        const r = pinch.pane.getBoundingClientRect();
        const mid = { x: (pts[0].x + pts[1].x) / 2 - r.left, y: (pts[0].y + pts[1].y) / 2 - r.top };
        const k = clamp(pinch.startK * (dist / pinch.dist), 0.02, 32);
        state.view = { k, x: mid.x - ((pinch.mid.x - pinch.startX) / pinch.startK) * k, y: mid.y - ((pinch.mid.y - pinch.startY) / pinch.startK) * k };
        state.userZoomed = true;
        applyView();
        return;
      }
      if (drag) {
        const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
        drag.moved = Math.max(drag.moved, Math.hypot(dx, dy));
        if (drag.moved > 3) { state.view.x = drag.ox + dx; state.view.y = drag.oy + dy; state.userZoomed = true; applyView(); }
      }
      trackCoords(e);
    });
    function trackCoords(e) {
      const pane = e.target.closest('.pane');
      const it = currentItem();
      if (pane && it) {
        const p = toImage(e, pane);
        const inside = p.x >= 0 && p.y >= 0 && p.x < it.w && p.y < it.h;
        els.statusRight.textContent = inside ? `x ${Math.floor(p.x)}, y ${Math.floor(p.y)}` : '';
      }
    }
    const release = (e) => {
      active.delete(e.pointerId);
      if (pinch && active.size < 2) pinch = null;   // pinchFrom() needs two points; lifting a finger just ends the pinch
      if (!drag) return;
      const { pane, moved } = drag;
      pane.classList.remove('dragging');
      drag = null;
      if (moved <= 3 && active.size === 0) {
        const now = performance.now();
        const isDoubleTap = e.pointerType !== 'mouse' && lastTap && now - lastTap.t < 350 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 24;
        lastTap = { t: now, x: e.clientX, y: e.clientY };
        if (isDoubleTap) { lastTap = null; state.userZoomed = false; fit(); return; }
        const o = hit(toImage(e, pane));
        select(o ? o.id : null);
      }
    };
    vp.addEventListener('pointerup', release);
    vp.addEventListener('pointercancel', (e) => {
      active.delete(e.pointerId);
      pinch = null;
      if (drag) { drag.pane.classList.remove('dragging'); drag = null; }
    });
    vp.addEventListener('dblclick', (e) => { if (e.pointerType !== 'touch') { state.userZoomed = false; fit(); } });
    new ResizeObserver(() => { if (!state.userZoomed) fit(); }).observe(vp);
  }

  /* ------------------------------------------------------------------ *
   *  Selection
   * ------------------------------------------------------------------ */
  const objById = (id) => state.result && state.result.objects.find((o) => o.id === id);
  function select(id) {
    state.selected = id;
    updateHighlight();
    renderSelected();
    for (const tr of els.objTable.tBodies[0].rows) tr.classList.toggle('sel', Number(tr.dataset.id) === id);
    const row = els.objTable.tBodies[0].querySelector('tr.sel');
    if (row) row.scrollIntoView({ block: 'nearest' });
  }
  function updateHighlight() {
    const o = state.selected != null ? objById(state.selected) : null;
    for (const hl of [els.hlA, els.hlB]) {
      hl.hidden = !o;
      if (o) Object.assign(hl.style, { left: o.x + 'px', top: o.y + 'px', width: o.w + 'px', height: o.h + 'px' });
    }
  }

  /** Draw the bounding box of an object, magnified, onto a canvas. */
  function drawCrop(cv, o) {
    const img = state.orig, r = state.result;
    if (!img || !img.complete || !img.naturalWidth || !r) return;
    const s = r.scale, ctx = cv.getContext('2d');
    const pad = Math.round(0.08 * Math.max(o.w, o.h));
    const x0 = Math.max(0, (o.x - pad) * s), y0 = Math.max(0, (o.y - pad) * s);
    const x1 = Math.min(img.naturalWidth, (o.x + o.w + pad) * s), y1 = Math.min(img.naturalHeight, (o.y + o.h + pad) * s);
    const sw = x1 - x0, sh = y1 - y0;
    if (sw <= 0 || sh <= 0) return;
    const f = Math.min(cv.width / sw, cv.height / sh);
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.drawImage(img, x0, y0, sw, sh, (cv.width - sw * f) / 2, (cv.height - sh * f) / 2, sw * f, sh * f);
  }

  /* ------------------------------------------------------------------ *
   *  Results panel
   * ------------------------------------------------------------------ */
  function renderAll() {
    renderPipeline();
    renderSummary();
    renderHistogram();
    renderTable();
    renderSelected();
    const it = currentItem();
    els.statusLeft.textContent = it ? `${it.name}, ${it.w} × ${it.h} px` : 'No photo loaded';
    if (!it) els.statusRight.textContent = '';
  }

  function buildPipeline() {
    els.pipe.replaceChildren();
    STAGES.forEach((s, i) => {
      if (i) els.pipe.append(h('span', { class: 'arrow', html: icon('chevron', 16) }));
      els.pipe.append(h('button', {
        class: 'step' + (s.id === state.stage ? ' active' : ''), type: 'button', role: 'tab', 'data-id': s.id, title: s.info,
        'aria-selected': String(s.id === state.stage), onclick: () => setStage(s.id),
      }, h('div', { class: 'tn wait', text: '' }), h('div', { class: 'nm', text: s.name }), h('div', { class: 'cap', text: '' })));
    });
  }

  function pipelineCaption(id) {
    const r = state.result, p = state.params;
    if (id === 'original') { const it = currentItem(); return it ? `${it.w} × ${it.h} px` : ''; }
    if (!r) return '';
    if (id === 'gray') return p.blur === 'none' ? 'No smoothing' : `${p.blur} ${p.blur_size}×${p.blur_size}`;
    if (id === 'binary') {
      const names = { otsu: 'Otsu', triangle: 'Triangle', manual: 'Manual', adaptive_mean: 'Adaptive mean', adaptive_gaussian: 'Adaptive Gaussian' };
      return r.threshold == null ? names[p.thresh_method] : `T = ${Math.round(r.threshold)}, ${names[p.thresh_method]}`;
    }
    if (id === 'morph') return `open ${p.open_size}, close ${p.close_size}` + (p.fill_holes ? ', fill' : '');
    if (id === 'labels') return `${r.summary.components} components`;
    return `${r.summary.kept} objects`;
  }

  function renderPipeline() {
    els.pipe.querySelectorAll('.step').forEach((b) => {
      const id = b.dataset.id, tn = b.querySelector('.tn');
      const src = state.currentId ? (id === 'original' ? originalSrc() : state.result ? state.result.stages[id] : null) : null;
      let img = tn.querySelector('img');
      if (!src) { if (img) img.remove(); tn.classList.add('wait'); tn.textContent = state.currentId ? 'Processing…' : ''; }
      else {
        tn.classList.remove('wait');
        if (!img) { tn.textContent = ''; img = h('img', { alt: '', draggable: 'false' }); tn.append(img); }
        if (img.getAttribute('src') !== src) img.src = src;
      }
      b.querySelector('.cap').textContent = pipelineCaption(id);
    });
  }

  function renderSummary() {
    const dl = els.summary;
    dl.replaceChildren();
    const r = state.result;
    if (!r) { dl.append(h('div', {}, h('dt', { text: state.currentId ? 'Processing…' : 'Add a photo to see results.' }))); els.histHint.textContent = ''; return; }
    const s = r.summary, rej = s.rejected;
    const rejTotal = rej.small + rej.large + rej.border + rej.shape;
    const parts = [['small', rej.small], ['too large', rej.large], ['on border', rej.border], ['wrong shape', rej.shape]].filter(([, n]) => n > 0).map(([t, n]) => `${n} ${t}`);
    const row = (t, v, cls) => h('div', { class: cls || '' }, h('dt', { text: t }), h('dd', {}, ...(Array.isArray(v) ? v : [v])));
    dl.append(
      row('Objects kept', String(s.kept), 'big'),
      row('Components found', String(s.components)),
      row('Rejected', [String(rejTotal), parts.length > 1 ? h('small', { text: ` (${parts.join(', ')})` }) : null]),
      row('Foreground coverage', `${s.coverage}%`),
      row('Objects are', r.objects_dark ? 'Darker than background' : 'Brighter than background'),
    );
    if (s.truncated) dl.append(h('div', { class: 'warn', text: 'Very many objects: only the largest 1,500 are measured. Raise the minimum area.' }));
    els.statusRight.textContent = `Processed in ${s.ms} ms`;
  }

  function renderHistogram() {
    const cv = els.hist, r = state.result;
    const dpr = window.devicePixelRatio || 1;
    const W = cv.clientWidth, H = cv.clientHeight;
    if (!W) return;
    cv.width = W * dpr; cv.height = H * dpr;
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const css = getComputedStyle(document.documentElement);
    const accent = css.getPropertyValue('--accent').trim(), muted = css.getPropertyValue('--muted').trim(), track = css.getPropertyValue('--track').trim();
    if (!r) { els.histHint.textContent = ''; return; }
    const hist = r.histogram, max = Math.sqrt(Math.max(...hist, 1));
    const T = r.threshold, bw = W / 256, base = H - 16, top = 6;
    for (let i = 0; i < 256; i++) {
      const hgt = (Math.sqrt(hist[i]) / max) * (base - top);
      const isObj = T != null && (r.objects_dark ? i <= T : i > T);
      ctx.fillStyle = isObj ? accent : track;
      ctx.fillRect(i * bw, base - hgt, Math.ceil(bw), hgt);
    }
    ctx.fillStyle = muted; ctx.font = '10.5px system-ui, sans-serif'; ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left'; ctx.fillText('0', 2, H - 3);
    ctx.textAlign = 'right'; ctx.fillText('255', W - 2, H - 3);
    if (T != null) {
      const x = ((T + 0.5) / 256) * W;
      ctx.strokeStyle = css.getPropertyValue('--text').trim(); ctx.lineWidth = 1.25;
      ctx.beginPath(); ctx.moveTo(x, top - 2); ctx.lineTo(x, base); ctx.stroke();
      ctx.fillStyle = css.getPropertyValue('--text').trim(); ctx.textAlign = x > W / 2 ? 'right' : 'left';
      ctx.fillText(`T = ${Math.round(T)}`, x + (x > W / 2 ? -4 : 4), top + 8);
      els.histHint.textContent = 'object pixels highlighted';
    } else {
      els.histHint.textContent = 'adaptive: one threshold per pixel';
    }
  }

  const COLS = [
    { key: 'thumb', label: '', nosort: true },
    { key: 'id', label: '#' },
    { key: 'area', label: 'Area' },
    { key: 'size', label: 'Size', get: (o) => o.w * o.h },
    { key: 'circularity', label: 'Circ.' },
  ];
  let thumbObserver = null;
  function renderTable() {
    const table = els.objTable, r = state.result;
    els.objCount.textContent = r ? r.objects.length : 0;
    const head = h('tr', {}, COLS.map((c) => h('th', {
      class: state.sort.key === c.key ? 'sorted' : '', text: c.label + (state.sort.key === c.key ? (state.sort.dir > 0 ? ' ▲' : ' ▼') : ''),
      onclick: c.nosort ? null : () => { state.sort = { key: c.key, dir: state.sort.key === c.key ? -state.sort.dir : 1 }; renderTable(); },
    })));
    table.tHead.replaceChildren(head);
    const body = table.tBodies[0];
    body.replaceChildren();
    if (thumbObserver) thumbObserver.disconnect();
    if (!r || !r.objects.length) {
      body.append(h('tr', {}, h('td', { class: 'table-empty', colspan: COLS.length, text: r ? 'No objects found. Try lowering the minimum area or changing the threshold.' : 'Results appear here.' })));
      return;
    }
    thumbObserver = new IntersectionObserver((entries) => {
      for (const en of entries) if (en.isIntersecting) { const o = objById(Number(en.target.dataset.id)); if (o) drawCrop(en.target, o); thumbObserver.unobserve(en.target); }
    }, { root: els.tableWrap });
    const col = COLS.find((c) => c.key === state.sort.key);
    const val = col.get || ((o) => o[col.key]);
    const rows = [...r.objects].sort((a, b) => (val(a) - val(b)) * state.sort.dir);
    for (const o of rows) {
      const cv = h('canvas', { width: 68, height: 68, 'data-id': o.id });
      const tr = h('tr', {
        'data-id': o.id, class: o.id === state.selected ? 'sel' : '',
        onclick: () => select(o.id),
      }, h('td', {}, cv), h('td', { text: o.id }), h('td', { text: o.area.toLocaleString() }),
      h('td', { text: `${o.w}×${o.h}` }), h('td', { text: o.circularity.toFixed(2) }));
      onDoubleTap(tr, () => zoomToObject(o));
      body.append(tr);
      thumbObserver.observe(cv);
    }
  }
  function redrawThumbs() {
    els.objTable.querySelectorAll('canvas').forEach((cv) => { const o = objById(Number(cv.dataset.id)); if (o) drawCrop(cv, o); });
  }

  function renderSelected() {
    const body = els.selectedBody;
    body.replaceChildren();
    const o = state.selected != null ? objById(state.selected) : null;
    if (!o) {
      body.append(h('p', { class: 'none', text: state.result ? 'Click an object in the image, or a row in the table, to inspect it. Double-click a row to zoom in.' : 'Objects you select appear here.' }));
      return;
    }
    const cv = h('canvas', { width: 168, height: 168 });
    const kv = (k, v) => [h('dt', { text: k }), h('dd', {}, v)];
    body.append(
      h('div', { class: 'sel-top' }, cv, h('dl', { class: 'sel-grid' },
        kv('Object', `#${o.id}`), kv('Area', `${o.area.toLocaleString()} px`), kv('Size', `${o.w} × ${o.h} px`),
        kv('Centroid', `${o.cx.toFixed(1)}, ${o.cy.toFixed(1)}`), kv('Circularity', o.circularity.toFixed(3)),
        kv('Solidity', o.solidity.toFixed(3)), kv('Aspect ratio', o.aspect.toFixed(2)), kv('Perimeter', `${o.perimeter.toFixed(1)} px`),
        kv('Mean colour', [h('span', { class: 'swatch', style: `background:${o.color_hex}` }), o.color_hex]))),
      h('div', { class: 'sel-actions' },
        h('button', { class: 'btn sm', type: 'button', onclick: () => cropDownload(o.id, 'bbox'), html: icon('download', 14) + '<span>Crop</span>' }),
        h('button', { class: 'btn sm', type: 'button', onclick: () => cropDownload(o.id, 'transparent'), html: icon('download', 14) + '<span>Cut-out (transparent)</span>' }),
        h('button', { class: 'btn sm', type: 'button', onclick: () => zoomToObject(o), html: icon('fit', 14) + '<span>Zoom</span>' })),
    );
    drawCrop(cv, o);
  }

  /* ------------------------------------------------------------------ *
   *  Export
   * ------------------------------------------------------------------ */
  async function guard(fn, okMsg) {
    try { await fn(); if (okMsg) toast(okMsg); } catch (e) { toast(e.message, 'error'); }
  }
  const cropDownload = (obj, kind) => guard(() => api.download('/api/crop', { id: state.currentId, object: obj, kind, params: state.params }, `object_${obj}.png`));
  const exportKind = (kind) => guard(() => api.download('/api/export', { id: state.currentId, kind, all: kind === 'zip' && els.expAll.checked, params: state.params }, `export.${kind === 'csv' ? 'csv' : kind === 'zip' ? 'zip' : 'png'}`));
  function saveFolder() {
    const folder = els.folderInput.value.trim();
    store.set({ folder });
    return guard(async () => {
      const r = await api.post('/api/save', { id: state.currentId, folder, all: els.expAll.checked, params: state.params });
      toast(`Saved ${r.files} files to ${r.path}`);
    });
  }
  function buildExport() {
    label(els.btnSave, 'folder', 'Save to folder');
    const items = [
      ['ZIP', 'download', () => exportKind('zip')],
      ['CSV', 'file', () => exportKind('csv')],
      ['Annotated', 'image', () => exportKind('annotated')],
      ['Mask', 'image', () => exportKind('binary')],
      ['Morphology', 'image', () => exportKind('morphology')],
      ['Labels', 'layers', () => exportKind('labels')],
      ['Settings', 'sliders', () => saveBlob(new Blob([JSON.stringify(state.params, null, 2)], { type: 'application/json' }), 'component_lab_settings.json')],
    ];
    els.exportGrid.replaceChildren(...items.map(([t, i, fn]) => {
      const b = h('button', { class: 'btn sm', type: 'button', title: t === 'ZIP' ? 'Download crops, masks, CSV and settings as a ZIP' : t === 'Settings' ? 'Download the current settings as JSON' : 'Download ' + t.toLowerCase(), onclick: fn }); label(b, i, t, 14); return b;
    }));
    els.folderInput.value = store.get().folder || '';
  }

  /* ------------------------------------------------------------------ *
   *  Theme, menus, drag & drop, keyboard
   * ------------------------------------------------------------------ */
  function setTheme(t) {
    document.documentElement.dataset.theme = t;
    label(els.btnTheme, t === 'dark' ? 'sun' : 'moon', '', 17);
    store.set({ theme: t });
    renderHistogram();
  }

  function buildSamples() {
    const menu = els.menuSamples;
    menu.replaceChildren(...SAMPLES.map(([kind, name, desc]) => h('button', {
      type: 'button', role: 'menuitem', onclick: () => { toggleMenu(false); addSample(kind); },
    }, h('strong', { text: name }), h('span', { text: desc }))));
    els.emptySamples.replaceChildren(...SAMPLES.map(([kind, name]) => h('button', { class: 'btn', type: 'button', text: name, onclick: () => addSample(kind) })));
  }
  function toggleMenu(open) {
    els.menuSamples.hidden = !open;
    els.btnSamples.setAttribute('aria-expanded', String(open));
  }

  function bindGlobal() {
    const pick = () => els.fileInput.click();
    for (const b of [els.btnAdd, els.btnAdd2, els.btnAdd3]) b.addEventListener('click', pick);
    els.fileInput.addEventListener('change', () => { addFiles(els.fileInput.files); els.fileInput.value = ''; });
    els.btnSamples.addEventListener('click', (e) => { e.stopPropagation(); toggleMenu(els.menuSamples.hidden); });
    document.addEventListener('click', (e) => { if (!e.target.closest('.menu-wrap')) toggleMenu(false); });
    els.btnTheme.addEventListener('click', () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
    els.btnReset.addEventListener('click', resetAll);
    els.presetSel.addEventListener('change', () => { if (els.presetSel.value !== 'custom') applyPreset(els.presetSel.value); });
    els.btnFit.addEventListener('click', () => { state.userZoomed = false; fit(); });
    els.btnZoomIn.addEventListener('click', () => zoomCentre(1.25));
    els.btnZoomOut.addEventListener('click', () => zoomCentre(0.8));
    els.zoomReadout.addEventListener('click', actualSize);
    els.btnSplit.addEventListener('click', toggleSplit);
    els.btnSave.addEventListener('click', saveFolder);

    let depth = 0;
    const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    window.addEventListener('dragenter', (e) => { if (hasFiles(e)) { depth++; els.dropzone.hidden = false; } });
    window.addEventListener('dragleave', (e) => { if (hasFiles(e) && --depth <= 0) { depth = 0; els.dropzone.hidden = true; } });
    window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
    window.addEventListener('drop', (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth = 0; els.dropzone.hidden = true; addFiles(e.dataTransfer.files); });
    window.addEventListener('paste', (e) => {
      const files = [...(e.clipboardData?.items || [])].filter((i) => i.kind === 'file' && i.type.startsWith('image/')).map((i) => i.getAsFile());
      if (files.length) addFiles(files);
    });
    window.addEventListener('resize', renderHistogram);

    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target.closest('input, select, textarea')) return;
      const k = e.key.toLowerCase();
      if (k >= '1' && k <= '6') setStage(STAGES[Number(k) - 1].id);
      else if (k === 'f') { state.userZoomed = false; fit(); }
      else if (k === '0') actualSize();
      else if (k === '+' || k === '=') zoomCentre(1.25);
      else if (k === '-') zoomCentre(0.8);
      else if (k === 's') toggleSplit();
      else if (k === 'escape') { select(null); toggleMenu(false); }
    });
  }

  function toggleSplit() {
    if (!state.currentId) return;
    state.split = !state.split;
    els.btnSplit.setAttribute('aria-pressed', String(state.split));
    refreshViewer();
    requestAnimationFrame(() => { if (!state.userZoomed) fit(); });
  }

  /* ------------------------------------------------------------------ *
   *  Boot
   * ------------------------------------------------------------------ */
  async function init() {
    for (const el of document.querySelectorAll('[id]')) els[el.id] = el;
    els.hist = $('#hist'); els.tableWrap = $('.table-wrap'); els.pipe = $('#pipe'); els.objTable = $('#objTable');

    label(els.btnAdd, 'plus', 'Add photos');
    label(els.btnAdd2, 'plus', 'Add');
    label(els.btnAdd3, 'plus', 'Add photos');
    label(els.btnSamples, 'image', 'Samples');
    label(els.btnReset, 'reset', 'Reset');
    label(els.btnSplit, 'split', 'Compare');
    label(els.btnZoomOut, 'minus', '', 14);
    label(els.btnZoomIn, 'plus', '', 14);
    label(els.btnFit, 'fit', '', 14);

    const saved = store.get();
    setTheme(saved.theme || 'dark');
    els.presetSel.replaceChildren(
      ...PRESETS.map((p) => h('option', { value: p.id, text: p.label })),
      h('option', { value: 'custom', text: 'Custom (edited)' }));

    try { state.defaults = await api.get('/api/defaults'); }
    catch (e) { toast(e.message, 'error'); return; }
    state.params = { ...state.defaults, ...(saved.params || {}) };
    state.preset = saved.params ? 'custom' : 'default';

    buildControls();
    buildPipeline();
    buildExport();
    buildSamples();
    bindGlobal();
    bindViewer();
    renderAll();

    try {
      state.images = await api.get('/api/images');
    } catch { state.images = []; }
    renderLibrary();
    if (state.images.length) selectImage(state.images[0].id);
  }

  init();
})();
