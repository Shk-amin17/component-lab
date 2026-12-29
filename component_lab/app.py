#!/usr/bin/env python3
"""
Component Lab - a local workbench for connected-component object extraction.

Run:
    python app.py                 # opens http://127.0.0.1:8765 in your browser
    python app.py --port 9000     # choose another port
    python app.py --no-browser    # do not open a browser automatically

Everything runs on your own computer. The server listens on 127.0.0.1 only, your
photos are kept in memory, and nothing is uploaded to the internet.

Requirements: Python 3.9+, opencv-python, numpy  (no web framework needed)
"""
from __future__ import annotations

import argparse
import json
import mimetypes
import re
import socket
import sys
import threading
import traceback
import uuid
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

import cv2
import numpy as np

import processing as dip

ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"
MAX_BODY = 250 * 1024 * 1024          # 250 MB upload limit
CSRF_HEADER = "X-Requested-With"       # forces a CORS pre-flight for cross-site pages
CSRF_VALUE = "ComponentLab"


class Library:
    """In-memory store of the photos the user has added."""

    def __init__(self):
        self._items = {}
        self._lock = threading.Lock()

    def add(self, name, img):
        item_id = uuid.uuid4().hex[:8]
        item = {
            "id": item_id, "name": name, "img": img,
            "w": int(img.shape[1]), "h": int(img.shape[0]),
            "thumb": dip.thumbnail_data_url(img), "preview": None,
        }
        with self._lock:
            self._items[item_id] = item
        return item

    def get(self, item_id):
        with self._lock:
            item = self._items.get(item_id)
        if item is None:
            raise KeyError("That photo is no longer loaded. Add it again.")
        return item

    def remove(self, item_id):
        with self._lock:
            self._items.pop(item_id, None)

    def all(self):
        with self._lock:
            return list(self._items.values())


LIB = Library()


def public(item):
    return {k: item[k] for k in ("id", "name", "w", "h", "thumb")}


class ApiError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


class Handler(BaseHTTPRequestHandler):
    server_version = "ComponentLab/1.0"

    # -- plumbing ---------------------------------------------------------
    def log_message(self, fmt, *args):      # keep the console quiet
        pass

    def _send(self, status, body, ctype, extra=None):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _json(self, obj, status=200):
        self._send(status, json.dumps(obj).encode("utf-8"), "application/json; charset=utf-8",
                   {"Cache-Control": "no-store"})

    def _host_ok(self):
        host = (self.headers.get("Host") or "").split(":")[0].strip("[]").lower()
        return host in ("127.0.0.1", "localhost", "::1")

    def _read_body(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_BODY:
            raise ApiError("File is too large (limit 250 MB).", 413)
        return self.rfile.read(length) if length else b""

    def _read_json(self):
        try:
            return json.loads(self._read_body() or b"{}")
        except json.JSONDecodeError:
            raise ApiError("Malformed request.")

    def _dispatch(self, method):
        try:
            if not self._host_ok():
                raise ApiError("Forbidden host.", 403)
            if method != "GET" and self.headers.get(CSRF_HEADER) != CSRF_VALUE:
                raise ApiError("Missing request header.", 403)
            url = urlparse(self.path)
            path = unquote(url.path)
            query = parse_qs(url.query)
            if method == "GET":
                self._get(path, query)
            elif method == "POST":
                self._post(path)
            else:
                self._delete(path)
        except ApiError as e:
            self._json({"error": str(e)}, e.status)
        except KeyError as e:
            self._json({"error": str(e.args[0]) if e.args else "Not found."}, 404)
        except Exception as e:              # pragma: no cover - last-resort guard
            traceback.print_exc()
            self._json({"error": f"Unexpected error: {e}"}, 500)

    def do_GET(self):
        self._dispatch("GET")

    def do_POST(self):
        self._dispatch("POST")

    def do_DELETE(self):
        self._dispatch("DELETE")

    # -- GET --------------------------------------------------------------
    def _get(self, path, query):
        if path == "/":
            path = "/static/index.html"
        if path.startswith("/static/"):
            return self._static(path[len("/static/"):])
        if path == "/api/defaults":
            return self._json(dip.DEFAULTS)
        if path == "/api/images":
            return self._json([public(i) for i in LIB.all()])
        m = re.fullmatch(r"/api/image/([0-9a-f]{8})", path)
        if m:
            item = LIB.get(m.group(1))
            if item["preview"] is None:
                item["preview"] = dip.preview_jpeg(item["img"])
            return self._send(200, item["preview"], "image/jpeg",
                              {"Cache-Control": "private, max-age=31536000, immutable"})
        raise ApiError("Not found.", 404)

    def _static(self, rel):
        target = (STATIC / rel).resolve()
        if STATIC.resolve() not in target.parents or not target.is_file():
            raise ApiError("Not found.", 404)
        ctype = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
            ctype += "; charset=utf-8"
        self._send(200, target.read_bytes(), ctype, {"Cache-Control": "no-cache"})

    # -- POST -------------------------------------------------------------
    def _post(self, path):
        if path == "/api/upload":
            return self._upload()
        if path == "/api/sample":
            body = self._read_json()
            try:
                name, img = dip.make_sample(body.get("kind"))
            except ValueError as e:
                raise ApiError(str(e))
            return self._json(public(LIB.add(name, img)))
        if path == "/api/process":
            body = self._read_json()
            item = LIB.get(body.get("id", ""))
            return self._json(dip.process_for_ui(item["img"], dip.sanitize(body.get("params"))))
        if path == "/api/export":
            return self._export(self._read_json())
        if path == "/api/crop":
            return self._crop(self._read_json())
        if path == "/api/save":
            return self._save(self._read_json())
        raise ApiError("Not found.", 404)

    def _upload(self):
        raw = self._read_body()
        name = unquote(self.headers.get("X-Filename") or "photo.png")[:120]
        img = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
        if img is None:
            raise ApiError(f"Could not read “{name}”. Use PNG, JPG, BMP, TIFF or WebP.")
        self._json(public(LIB.add(name, img)))

    def _download(self, data, filename, ctype):
        self._send(200, data, ctype, {
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
        })

    def _export(self, body):
        p = dip.sanitize(body.get("params"))
        kind = body.get("kind", "zip")
        if kind == "zip":
            items = LIB.all() if body.get("all") else [LIB.get(body.get("id", ""))]
            if not items:
                raise ApiError("Add a photo first.")
            files, used = {}, set()
            for item in items:
                stem = dip.safe_stem(item["name"])
                base, n = stem, 2
                while stem in used:
                    stem, n = f"{base}_{n}", n + 1
                used.add(stem)
                for rel, data in dip.bundle_files(item["img"], p).items():
                    files[f"{stem}/{rel}" if len(items) > 1 else rel] = data
            fname = "component_lab_all.zip" if len(items) > 1 else f"{dip.safe_stem(items[0]['name'])}_objects.zip"
            return self._download(dip.zip_bytes(files), fname, "application/zip")

        item = LIB.get(body.get("id", ""))
        stem = dip.safe_stem(item["name"])
        an = dip.analyze(item["img"], p)
        if kind == "csv":
            return self._download(dip.objects_csv(an), f"{stem}_objects.csv", "text/csv")
        if kind == "annotated":
            return self._download(dip.encode_png(dip.render_result(item["img"], an, p)), f"{stem}_annotated.png", "image/png")
        if kind == "binary":
            return self._download(dip.encode_png(an["mask"]), f"{stem}_binary_mask.png", "image/png")
        if kind == "morphology":
            return self._download(dip.encode_png(an["clean"]), f"{stem}_morphology_mask.png", "image/png")
        if kind == "labels":
            return self._download(dip.encode_png(dip.render_labels(an)), f"{stem}_labels.png", "image/png")
        raise ApiError("Unknown export type.")

    def _crop(self, body):
        p = dip.sanitize(body.get("params"))
        item = LIB.get(body.get("id", ""))
        an = dip.analyze(item["img"], p)
        obj = next((o for o in an["objs"] if o["id"] == body.get("object")), None)
        if obj is None:
            raise ApiError("That object no longer exists. Select it again.")
        transparent = body.get("kind") == "transparent"
        data = dip.crop_png(item["img"], an, obj, p["padding"], transparent)
        suffix = "_cutout" if transparent else ""
        self._download(data, f"{dip.safe_stem(item['name'])}_object_{obj['id']:03d}{suffix}.png", "image/png")

    def _save(self, body):
        p = dip.sanitize(body.get("params"))
        folder = str(body.get("folder") or "").strip() or "extracted_objects"
        target = Path(folder).expanduser()
        if not target.is_absolute():
            target = Path.cwd() / target
        items = LIB.all() if body.get("all") else [LIB.get(body.get("id", ""))]
        if not items:
            raise ApiError("Add a photo first.")
        written, used = 0, set()
        try:
            for item in items:
                stem = dip.safe_stem(item["name"])
                base, n = stem, 2
                while stem in used:
                    stem, n = f"{base}_{n}", n + 1
                used.add(stem)
                dest = target / stem if len(items) > 1 else target
                for rel, data in dip.bundle_files(item["img"], p).items():
                    out = dest / rel
                    out.parent.mkdir(parents=True, exist_ok=True)
                    out.write_bytes(data)
                    written += 1
        except OSError as e:
            raise ApiError(f"Could not write to “{target}”: {e.strerror or e}")
        self._json({"files": written, "path": str(target.resolve())})

    # -- DELETE -----------------------------------------------------------
    def _delete(self, path):
        m = re.fullmatch(r"/api/images/([0-9a-f]{8})", path)
        if not m:
            raise ApiError("Not found.", 404)
        LIB.remove(m.group(1))
        self._json({"ok": True})


def free_port(host, preferred):
    for port in range(preferred, preferred + 50):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            if s.connect_ex((host, port)) != 0:
                return port
    raise SystemExit("No free port found. Use --port to choose one.")


def main():
    ap = argparse.ArgumentParser(description="Component Lab - local connected-component workbench")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--no-browser", action="store_true", help="do not open the browser automatically")
    args = ap.parse_args()

    host = "127.0.0.1"
    port = free_port(host, args.port)
    server = ThreadingHTTPServer((host, port), Handler)
    url = f"http://{host}:{port}"
    print(f"Component Lab is running at {url}")
    print("Press Ctrl+C to stop.")
    if not args.no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
        server.server_close()
        sys.exit(0)


if __name__ == "__main__":
    main()
