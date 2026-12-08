#!/usr/bin/env python3
"""
server.py: serves Thin Air on localhost and, if you want, lets Claude build
3D models.

Run it from this folder:
    python3 server.py            # then open http://localhost:5201

It does two jobs:
  1. It serves the files, the same as `python3 -m http.server 5201`.
  2. POST /api/model {label, image}: asks Claude for a small low-poly model of
     that thing, as a JSON list of shapes (sphere, box, cylinder…). The page
     (js/solids.js → buildSpec) turns that list into real three.js meshes.
     Every answer is saved in models/claude/<label>.json, so the next time
     (and with no internet) it is instant.

Claude is optional. Without it, the page uses its own built-in models.
To turn it on:
    pip install anthropic
    ant auth login          # or: export ANTHROPIC_API_KEY=...   (in your terminal)
The key stays in your terminal. It is never written into this folder or sent
to the browser.
"""

import json
import os
import re
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("PORT", "5201"))
HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, "models", "claude")
MODEL = os.environ.get("THIN_AIR_MODEL", "claude-opus-5-5")

# ── Claude (optional) ────────────────────────────────────────────────────────
client = None
try:
    import anthropic

    client = anthropic.Anthropic()   # picks up `ant auth login` or ANTHROPIC_API_KEY
    client.models.retrieve(MODEL)    # a quick check that the sign-in works
except Exception as e:  # not installed, no credentials, or offline
    client = None
    print(f"  (Claude is off: {e.__class__.__name__}. Built-in models only.)")

SHAPES = ["sphere", "box", "cylinder", "cone", "torus", "capsule"]
VEC3 = {"type": "array", "items": {"type": "number"}}
SCHEMA = {
    "type": "object",
    "properties": {
        "parts": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "shape": {"type": "string", "enum": SHAPES},
                    "color": {"type": "string"},
                    "position": VEC3,
                    "scale": VEC3,
                    "rotation": VEC3,
                    "group": {"type": "string", "enum": ["body", "wingL", "wingR", "spin"]},
                },
                "required": ["shape", "color", "position", "scale", "rotation", "group"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["parts"],
    "additionalProperties": False,
}

SYSTEM = """You build tiny low-poly 3D toy models out of primitive shapes, for a live drawing app made with three.js.

Space: the model is about 1 unit tall, stands on the ground at y = 0, and faces RIGHT (+x is the front: head, nose, headlights). +y is up, +z points towards the viewer. Keep everything inside x, z in [-0.8, 0.8] and y in [0, 1.6].

Each part has:
- shape: sphere | box | cylinder | cone | torus | capsule. Cylinders, cones and capsules stand along y before rotation; a cone's tip points to +y.
- position: the centre [x, y, z].
- scale: the full size [width, height, depth] (a sphere with [0.4, 0.4, 0.4] is 0.4 across; flatten or stretch freely).
- rotation: [x, y, z] in radians (Euler XYZ).
- color: a hex colour like "#e9564b". Use natural, friendly colours (cartoon / clay look).
- group: "body" for most parts; "wingL" / "wingR" for wings that should flap (the left wing at +z, the right wing at -z); "spin" for wheels, propellers or blades that should turn around their own centre (wheels: rotation [1.5708, 0, 0] so they face the viewer).

Make it instantly recognisable from the side with a slight 3/4 view: get the silhouette and the 2-4 defining features right (a crab: wide flat red shell, two big claws in front, eight thin legs, eyes on stalks; a giraffe: very long neck and legs, spots). Use 10 to 40 parts. Mirror left/right parts with +z/-z. Eyes are small dark spheres. No text, no ground plane, no base unless it is part of the thing."""


def safe(label):
    return re.sub(r"[^a-zA-Z0-9_\-]", "_", label)[:60]


def ask_claude(label, image_b64=None):
    content = []
    if image_b64:
        content.append({"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": image_b64}})
        content.append({"type": "text", "text": f"Someone drew this doodle; a recogniser says it is a \"{label.replace('_', ' ')}\". Build a clean low-poly 3D model of a {label.replace('_', ' ')} (you may follow the pose of the doodle)."})
    else:
        content.append({"type": "text", "text": f"Build a clean low-poly 3D model of a {label.replace('_', ' ')}."})
    params = dict(
        model=MODEL,
        max_tokens=16000,
        system=SYSTEM,
        messages=[{"role": "user", "content": content}],
        output_config={"effort": "low", "format": {"type": "json_schema", "schema": SCHEMA}},
    )
    try:   # with a server-side fallback in case the main model declines
        resp = client.beta.messages.create(betas=["server-side-fallback-2026-07-01"], fallbacks="default", **params)
    except anthropic.BadRequestError:
        resp = client.messages.create(**params)
    if resp.stop_reason == "refusal":
        return None
    text = next((b.text for b in resp.content if b.type == "text"), "")
    return json.loads(text)


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=HERE, **k)

    def log_message(self, fmt, *args):   # quieter: only API calls
        if "/api/" in (args[0] if args else ""):
            sys.stderr.write("  " + fmt % args + "\n")

    def send_json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def end_headers(self):   # always fresh files while you develop
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        if self.path.startswith("/api/status"):
            cached = [f[:-5] for f in os.listdir(CACHE) if f.endswith(".json")] if os.path.isdir(CACHE) else []
            return self.send_json(200, {"ai": client is not None, "model": MODEL if client else "", "cached": cached})
        return super().do_GET()

    def do_POST(self):
        if not self.path.startswith("/api/model"):
            return self.send_json(404, {"error": "not found"})
        try:
            n = int(self.headers.get("Content-Length", "0"))
            req = json.loads(self.rfile.read(min(n, 2_000_000)) or b"{}")
            label = safe(str(req.get("label", "")))
            if not label:
                return self.send_json(400, {"error": "no label"})
            path = os.path.join(CACHE, label + ".json")
            if os.path.exists(path):                       # made before: instant
                with open(path) as f:
                    return self.send_json(200, json.load(f))
            if client is None:
                return self.send_json(503, {"error": "Claude is off"})
            print(f"  asking Claude for a {label}…")
            spec = ask_claude(label, req.get("image"))
            if not spec or not spec.get("parts"):
                return self.send_json(502, {"error": "no model"})
            os.makedirs(CACHE, exist_ok=True)
            with open(path, "w") as f:
                json.dump(spec, f, separators=(",", ":"))
            return self.send_json(200, spec)
        except Exception as e:
            print("  Claude error:", e.__class__.__name__, e)
            return self.send_json(500, {"error": e.__class__.__name__})


if __name__ == "__main__":
    print(f"Thin Air on http://localhost:{PORT}   (Claude: {'on, ' + MODEL if client else 'off'})")
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
