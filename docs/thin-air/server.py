#!/usr/bin/env python3
"""
server.py: serves Thin Air on localhost and, if you want, lets Claude build
3D models.

Run it from this folder:
    python3 server.py            # then open http://localhost:5201

It does these jobs:
  1. It serves the files, the same as `python3 -m http.server 5201`, but tells
     the browser never to keep old copies (so a normal reload is always fresh).
  2. POST /api/model {label, image}: asks Claude for a small low-poly model of
     that thing, as a JSON list of shapes (sphere, box, cylinder…). The page
     (js/solids.js → buildSpec) turns that list into real three.js meshes.
     Every answer is saved in models/claude/<label>.json, so the next time
     (and with no internet) it is instant.
  3. POST /api/story {labels, previous, vocab}: Claude continues the scene's
     story (title, one line, mood, and up to 3 props to add).
  4. POST /api/command {text, scene, vocab}: a spoken sentence ("make the cat
     bigger and add a moon") becomes a short list of scene edits.

Claude is optional. Without it, the page uses its own built-in models.
To turn it on:
    pip install anthropic
    ant auth login          # or: export ANTHROPIC_API_KEY=...   (in your terminal)
    # or put the key alone in ~/.config/thin-air/anthropic-key (outside this folder)
The key is never sent to the browser.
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
# optional key file, kept OUTSIDE the served folder
KEY_FILE = os.path.expanduser("~/.config/thin-air/anthropic-key")
try:
    import anthropic

    key = os.environ.get("ANTHROPIC_API_KEY")
    if not key and os.path.exists(KEY_FILE):
        with open(KEY_FILE) as f:
            key = f.read().strip()
    # picks up the key (environment or .anthropic-key), else `ant auth login`
    client = anthropic.Anthropic(api_key=key) if key else anthropic.Anthropic()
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
                    "group": {"type": "string", "enum": ["body", "wingL", "wingR", "spin", "hinge"]},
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
- group: "body" for most parts; "wingL" / "wingR" for wings that should flap (the left wing at +z, the right wing at -z); "spin" for wheels, propellers, drill bits or blades that should turn around their own centre (wheels: rotation [1.5708, 0, 0] so they face the viewer); "hinge" for ONE part that can swing open (a toilet lid, a box lid, a door, a hatch, a beak or mouth): it opens upward around its back top edge, so give it to the lid itself.

Make it instantly recognisable from the side with a slight 3/4 view: get the silhouette and the 2-4 defining features right (a crab: wide flat red shell, two big claws in front, eight thin legs, eyes on stalks; a giraffe: very long neck and legs, spots). Use 10 to 40 parts. Mirror left/right parts with +z/-z. Eyes are small dark spheres. No text, no ground plane, no base unless it is part of the thing."""


def safe(label):
    return re.sub(r"[^a-zA-Z0-9_\-]", "_", label)[:60]


def call_claude(system, content, schema, max_tokens=16000):
    """One Claude call that must answer with JSON matching `schema`."""
    params = dict(
        model=MODEL,
        max_tokens=max_tokens,
        system=system,
        messages=[{"role": "user", "content": content}],
        output_config={"effort": "low", "format": {"type": "json_schema", "schema": schema}},
    )
    try:   # with a server-side fallback in case the main model declines
        resp = client.beta.messages.create(betas=["server-side-fallback-2026-07-01"], fallbacks="default", **params)
    except anthropic.BadRequestError:
        resp = client.messages.create(**params)
    if resp.stop_reason == "refusal":
        return None
    text = next((b.text for b in resp.content if b.type == "text"), "")
    return json.loads(text)


def ask_claude(label, image_b64=None, scene=None, story=""):
    name = label.replace("_", " ")
    content = []
    if image_b64:
        content.append({"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": image_b64}})
        content.append({"type": "text", "text": f"Someone drew this doodle; a recogniser says it is a \"{name}\". Build a clean low-poly 3D model of a {name} (you may follow the pose of the doodle)."})
    else:
        content.append({"type": "text", "text": f"Build a clean low-poly 3D model of a {name}."})
    if scene:
        others = ", ".join(l.replace("_", " ") for l in scene if l != label)[:400]
        content.append({"type": "text", "text": (
            f"It lives in a little scene with: {others or 'nothing else yet'}."
            + (f" The story so far: \"{story}\"." if story else "")
            + " Make a fresh, characterful take that fits this scene and story (pose, colours, small props or costume), different from a generic version, but still instantly recognisable.")})
    return call_claude(SYSTEM, content, SCHEMA)


# ── stories: Claude names the scene and writes one line about it ─────────────
MOODS = ["garden", "night", "sea", "village", "road", "sky", "farm", "room", "snow", "day"]
ACTIONS = ["approach", "hover_over", "enter", "circle", "bump", "chase", "flee", "open", "close", "spin", "shake", "hop", "nod", "celebrate", "grow", "shrink", "sleep"]
STORY_SCHEMA = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "caption": {"type": "string"},
        "mood": {"type": "string", "enum": MOODS},
        "layout": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "label": {"type": "string"},
                    "spot": {"type": "string", "enum": ["center", "left", "right", "front_left", "front_right", "back_left", "back_right", "sky_left", "sky_right", "sky"]},
                },
                "required": ["label", "spot"],
                "additionalProperties": False,
            },
        },
        "beats": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "actor": {"type": "string"},
                    "action": {"type": "string", "enum": ACTIONS},
                    "target": {"type": "string"},
                },
                "required": ["actor", "action", "target"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["title", "caption", "mood", "layout", "beats"],
    "additionalProperties": False,
}
STORY_SYSTEM = """You are the playful storyteller and set designer of a live drawing app shown at an art-school final presentation. People draw doodles in the air; they become little 3D toys in one shared scene, and the story is retold every time something new is drawn.

The tone is a children's fantasy picture book: wonder, small adventures, talking animals and objects, quests, friendship, a little magic.

IMPORTANT: everything in the scene was drawn by the people. Use ONLY the things listed. Never add, invent or mention any other character, prop or object (no extra sun, moon, stars, friends or villains). The drawn things themselves are the whole cast; your job is to give THEM a story, motion and interactions with each other.

Given the things in the scene (and the previous story, if any), write the NEXT beat of a fun, surprising story that connects ALL of them. Borrow freely from well-known tales, myths, fables, films, songs and nursery rhymes that relate to these objects (an angel + a snail + a smiley face might become a tortoise-and-hare race to heaven; a crab + an umbrella might become a Little Mermaid parody). Be witty and specific, never generic. Never call it "a small world" and never say things "meet for the first time".

Answer with:
- title: 2-6 words, like a picture-book or film title.
- caption: ONE sentence, at most 26 words, present tense, mentioning every drawn thing by name, with a twist or a joke.
- mood: the light and weather that fits best (garden = warm afternoon with falling leaves, night = moon and stars, sea = underwater with bubbles, village, road, sky, farm, room = cozy indoors, snow, day = plain bright day).
- layout: where each thing in the scene should stand so the picture tells the story: center (the hero), left, right, front_left, front_right, back_left, back_right, sky_left, sky_right, sky. Characters who talk to each other stand close; things that fly go in the sky.
- beats: the story ACTED OUT by the 3D toys, 3 to 8 short beats played in order and looped, each about 3 seconds: actor (a thing in the scene) does action to target (another thing, or "" when none). Actions: approach (go next to target), hover_over (float above target), enter (go into target, like a saucer diving into a toilet, then pop out), circle (fly around target), bump (bump into target, which wobbles), chase / flee (target), open / close (its own lid, door or mouth swings), spin (its wheels, drill bit or blades whirr and it vibrates, e.g. a drill fixing something: approach first, then spin), shake, hop, nod, celebrate, grow, shrink, sleep. Make the beats tell the caption's story with cause and effect (the toilet opens, the saucer enters, the toilet shakes, the drill approaches and spins to fix it, everyone celebrates).
No emoji, no quotes."""


def ask_story(labels, draft, vocab=None, previous=""):
    things = ", ".join(l.replace("_", " ") for l in labels[:20])
    text = f"Things in the scene: {things}."
    if previous:
        text += f" The previous story: \"{previous}\". Continue it with the new things."
    if vocab:
        text += f"\nLabels the app can add: {', '.join(vocab)}."
    return call_claude(STORY_SYSTEM, [{"type": "text", "text": text}], STORY_SCHEMA, 3000)


# ── voice: a spoken sentence → a short list of scene edits ───────────────────
OPS = ["remove", "grow", "move", "color", "motion", "mood", "story", "clear"]
COMMAND_SCHEMA = {
    "type": "object",
    "properties": {
        "actions": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "op": {"type": "string", "enum": OPS},
                    "target": {"type": "string"},
                    "value": {"type": "string"},
                },
                "required": ["op", "target", "value"],
                "additionalProperties": False,
            },
        },
        "reply": {"type": "string"},
    },
    "required": ["actions", "reply"],
    "additionalProperties": False,
}
COMMAND_SYSTEM = """You turn what someone SAYS into edits of a small 3D scene of doodles. Answer with a list of actions (usually 1 to 4) and a short friendly reply (at most 10 words).

Each action has op, target and value (use "" when not needed):
- remove: target = the thing to remove.
- grow: target = the thing; value = a size factor like "1.6" (bigger) or "0.6" (smaller).
- move: target = the thing; value = left | right | up | down | closer | farther.
- color: target = the thing; value = a hex colour like "#ff5a4e".
- motion: target = the thing; value = fly | swim | walk | bounce | spin | sway | drive.
- mood: value = garden | night | sea | village | road | sky | farm | room | snow | day.
- story: tell a new story about the scene (no target).
- clear: remove everything.
target is a label of a thing in the scene, "all", or "last" (the newest). Everything in the scene must be something the people drew: you can never add new things. If the person asks for something the app cannot do (like adding a new thing: tell them to draw it), return no actions and say so kindly in the reply."""


def ask_command(text, scene, vocab):
    msg = (f"Things in the scene now (oldest first): {', '.join(scene) or 'nothing'}.\n"
           f"Labels the app can add: {', '.join(vocab)}.\n"
           f"The person said: \"{text}\"")
    return call_claude(COMMAND_SYSTEM, [{"type": "text", "text": msg}], COMMAND_SCHEMA, 2000)


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=HERE, **k)

    def log_message(self, fmt, *args):   # quieter: only API calls
        if args and "/api/" in str(args[0]):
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
        from urllib.parse import unquote, urlsplit
        if "/." in unquote(urlsplit(self.path).path):   # never serve hidden files (even written as %2E)
            return self.send_json(404, {"error": "not found"})
        if self.path.startswith("/api/status"):
            cached = [f[:-5] for f in os.listdir(CACHE) if f.endswith(".json")] if os.path.isdir(CACHE) else []
            return self.send_json(200, {"ai": client is not None, "model": MODEL if client else "", "cached": cached})
        return super().do_GET()

    def read_json(self):
        n = int(self.headers.get("Content-Length", "0"))
        return json.loads(self.rfile.read(min(n, 2_000_000)) or b"{}")

    def do_POST(self):
        try:
            if self.path.startswith("/api/model"):
                return self.post_model(self.read_json())
            if self.path.startswith("/api/story") or self.path.startswith("/api/command"):
                if client is None:
                    return self.send_json(503, {"error": "Claude is off"})
                req = self.read_json()
                if self.path.startswith("/api/story"):
                    labels = [safe(str(l)) for l in req.get("labels", [])][:20]
                    out = ask_story(labels, "", None, str(req.get("previous", ""))[:300]) if labels else None
                    if out:   # only the things that were drawn can appear or act
                        out["layout"] = [x for x in out.get("layout", []) if safe(x.get("label", "")) in labels]
                        out["beats"] = [b for b in out.get("beats", []) if safe(b.get("actor", "")) in labels and (not b.get("target") or safe(b["target"]) in labels)]
                else:
                    text = str(req.get("text", ""))[:300]
                    scene = [safe(str(l)) for l in req.get("scene", [])][:30]
                    vocab = [safe(str(l)) for l in req.get("vocab", [])][:400]
                    print(f"  voice: {text}")
                    out = ask_command(text, scene, vocab) if text else None
                return self.send_json(200 if out else 502, out or {"error": "no answer"})
            return self.send_json(404, {"error": "not found"})
        except Exception as e:
            print("  Claude error:", e.__class__.__name__, e)
            return self.send_json(500, {"error": e.__class__.__name__})

    def post_model(self, req):
        label = safe(str(req.get("label", "")))
        if not label:
            return self.send_json(400, {"error": "no label"})
        path = os.path.join(CACHE, label + ".json")
        fresh = bool(req.get("fresh")) and client is not None
        if os.path.exists(path) and not fresh:          # made before: instant
            with open(path) as f:
                return self.send_json(200, json.load(f))
        if client is None:
            return self.send_json(503, {"error": "Claude is off"})
        scene = [safe(str(l)) for l in req.get("scene", [])][:20]
        story = str(req.get("story", ""))[:300]
        print(f"  asking Claude for a {label}" + (" (fresh, for this scene)" if fresh else "") + "…")
        spec = ask_claude(label, req.get("image"), scene, story)
        if not spec or not spec.get("parts"):
            return self.send_json(502, {"error": "no model"})
        os.makedirs(CACHE, exist_ok=True)              # the latest one is kept for offline use
        with open(path, "w") as f:
            json.dump(spec, f, separators=(",", ":"))
        return self.send_json(200, spec)


if __name__ == "__main__":
    print(f"Thin Air on http://localhost:{PORT}   (Claude: {'on, ' + MODEL if client else 'off'})")
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
