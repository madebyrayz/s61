# thin air

Week assignment: *"Use an image or video as input to make a drawing (using computer vision), or create a code based drawing tool that augments or extends the movements of the human body."*

The webcam feed is the canvas. You draw in the air with your fingers, your lines float in 3D in front of you, the computer works out what you drew, and the drawing comes alive and reacts to your body. A butterfly lands on your shoulder, a hat sits on your head, a fish swims away from your hand.

## Run it

```bash
cd ~/code/courses/mas-s61/thin-air     # or wherever this folder is
python3 server.py                     # serves on http://localhost:5201
```

Open <http://localhost:5201> in Chrome, click **Start camera**, allow the camera.
(`python3 -m http.server 5201` still works too; you just won't have the Claude step.)

**Optional: let Claude build the 3D models.** In the same terminal, before `python3 server.py`:

```bash
pip install anthropic
ant auth login            # or: export ANTHROPIC_API_KEY=...
```

The key stays in your terminal: it is never saved in this folder or sent to the browser. When it works, the server prints `Claude: on` and a **Claude** switch appears in the dock.
Live version (once merged): <https://madebyrayz.github.io/s61/thin-air/>

**Drawing: pinch, like holding an invisible pen.** Touching thumb and index finger is the hand signal the camera reads most reliably (much steadier than telling a fist from a pointing finger).

| Hand | What happens |
|---|---|
| 🤏 Pinch (thumb touches index) | pen down: the point between your fingertips draws. A ring around your fingertips shrinks as they come together and snaps into a dot when the pen is down |
| 🖐 Open the fingers | pen up. Move, pinch again for the next line |
| Stop drawing for ~2 s | the drawing is named and comes alive |
| ✌️ Two fingers (held a moment) | eraser |
| Sweep a hand fast past a drawing | it gets startled and then calms down. Your hand never pushes it |

How the pinch stays steady: it is measured in real 3D and divided by the size of your hand (so it works near or far, at any angle); it has two thresholds (closer than 0.33 hand-sizes = down, wider than 0.48 = up), so it can't flicker; and the pen tip hangs on a short invisible string behind your fingers ("lazy brush"), so trembles don't wobble the line.

**Refine (on by default, R).** After the AI names your doodle, your lines flow into a cleaner doodle of the same thing. We ship 12 clean drawings per category from Google's *Quick, Draw!* dataset (`models/quickdraw.json`, 1.2 MB). The app picks the one most like yours (it compares small pictures of the two and also tries the mirror image), puts it where you drew, at your size, in your colour, and morphs your lines into it in under a second. No training, no internet. Turn Refine off and every drawing flows back to exactly what you drew.

**2D / 3D (Harold and the Purple Crayon).** One button (key 3) switches the mode:

- **3D (default):** lines are 3D crayon tubes while you draw, and each drawing becomes a *solid 3D model* of what the AI recognised, built piece by piece in front of you. `js/solids.js` has a small low-poly recipe for **all 345 things DoodleNet knows**, made of clay-like shapes (balls, boxes, cylinders, cones, rings): a crab is a flat red shell with eight legs, two claws and eyes on stalks; a tree is a trunk with a round canopy; a car has wheels that turn. **The scene keeps evolving by itself:** a moment after each new drawing, the story is re-imagined with everything in it, so objects glide to new places, the light and weather change and the caption is rewritten. Objects never overlap (they gently push each other apart), and their motion is small and calm: a snowman stands still, plants lean in the breeze, birds make slow little loops.
- **2D:** the earlier build. Doodles are named, refined and come alive as flat line creatures. Switching to 3D turns them all into 3D models.
- **Claude** (only when `server.py` has Claude): Claude writes a JSON list of shapes for the model (`server.py` → `js/solids.js` `buildSpec`), using your doodle as a hint for the pose. Off: our recipes are used and Claude only fills gaps. On: Claude builds every model. Every model Claude makes is saved in `models/claude/`, so it works offline next time.

The AI then places each object in the scene: houses, trees, furniture, cars and animals stand on the floor; suns, clouds, birds and planes float up to the sky; fish and boats sit low. Then it animates them: wings flap, wheels and blades spin, cars drive, fish swim, trees sway. In 3D you can also pinch with both hands for a ribbon, hold one hand open for a colour palette (one person only), Hands only draw: the 3D objects are placed, sized and animated by the story, never by your hands. (The mouse eraser and Undo, Clear or a voice command remove them.) Click an object to try the AI's next guess.

**Acted-out stories (with Claude).** Everything on screen is something someone drew: nothing is ever added. Every time you draw, Claude writes the next beat of a picture-book story about everything in the scene (borrowing from tales, myths and films), picks the light, decides where everyone stands, and writes 3 to 8 *beats* the toys act out in a loop: approach, hover over, enter, circle, bump, chase, flee, open / close a lid, spin a drill bit or wheels, shake, hop, nod, celebrate, grow, shrink, sleep. Claude also builds each model fresh for this scene, with parts it can move (a toilet lid on a hinge, a drill bit that spins). The built-in model shows at once and is swapped for Claude's when it arrives (a few seconds).

**Stories (offline).** In 3D the story is retold after every new drawing (and with S any time). It looks at everything in the scene, picks a story that fits (garden, starry night, under the sea, village, road trip, sky, farm, cozy room, first snow), arranges the objects to tell it (the chair under the tree, the butterfly circling it), and sets the light. This part is rules, instant and offline (`js/story.js`). If `server.py` has Claude, Claude then writes a freer title and one-line caption that connects everything and may change the mood; it replaces the rule-based text a second or two later.

**Talk (T).** Press 🎙 Talk and say what should change: "make the crab bigger", "move the house left", "make the fish red", "the dog can fly", "make it night", "tell a story", "remove the car". Join several with "and". Chrome turns speech into text (Web Speech API; needs Chrome and the microphone). Simple word rules understand the common sentences instantly (`js/voice.js`); anything they don't understand goes to Claude through `server.py` (`/api/command`), which answers with the same kind of edits. Voice edits the 3D scene, so Talk is only shown in 3D mode. Note: Chrome's speech recognition sends the audio to Google to transcribe.

**Drawings land on people (B).** Off by default, so drawings stay where you drew them. Press B to let butterflies land on shoulders and hats sit on heads (2D drawings).

When something comes alive its name and the AI's confidence float above it ("house 53% · or hexagon 17% · barn 14%"). **Overlay** (V) shows this for everything (tags never overlap), plus each person's number.

**Sound (M).** In 3D the sound is a living soundscape that follows the motion: every moving thing has a continuous voice (a flying saucer's whoosh rises with its speed, a car's engine pitch follows it, a crab's feet tick faster when it scuttles, leaves hiss), panned to where it is and quieter far away; and story beats make their own sounds (a bump thuds, a lid creaks open and clunks shut, a toilet flushes when something dives in, a drill whirrs, a hop boings). Also, every recognised thing gets a voice, synthesised live with the Web Audio API (no sound files, no model): birds chirp, bees buzz, dragons roar, cars honk and rumble, fish blub, trees rustle, stars sparkle.

**Who drew what.** Each person gets a seat: number 1, 2 or 3 and a crayon colour. A new person takes the lowest free seat once they have been seen for 3 frames, so if you are alone you are always **1**. If the tracker loses you for a moment you keep your seat; after about half a second away it frees up, and when you come back the app prefers the seat whose remembered look (colour of top and hair) matches you. A hand stays with its owner unless another person's wrist is clearly closer for half a second. Drawings belong to seats, so one person's lines never split into several drawings.

**Gesture pen (G key).** The older way: ✊ fist toggles the pen (pen off = comes alive), ☝️ point draws, ✌️ erases.

Several people can draw at once: each person is tracked and gets their own ink colour, pen and drawing.

| Key / button | |
|---|---|
| **Enter** | finish now (for mouse drawing) |
| **R** / Refine | 2D: lines flow into a clean doodle (on by default) |
| **S** | retell the 3D story now (from 2D: switch to 3D) |
| **3** / 2D · 3D | switch mode |
| **A** / Claude | Claude builds every 3D model (needs `server.py` + sign-in) |
| **T** / Talk | voice commands (Chrome) |
| **F** / Filter | a drawing the AI sees as just a line, squiggle or zigzag (or below 8% sure) disappears instead of coming alive (on by default) |
| **B** | drawings can land on people (off by default) |
| **M** / Sound | sound on / off |
| **E** / eraser button | mouse eraser |
| **Space** / Pause | pause / play all animation |
| **G** | switch between pinch pen and gesture pen |
| **V** / Overlay | what the AI sees: hand skeletons + gesture, body points, landing spots, each drawing's name, confidence and intention, the recognizer's 28×28 input and top guesses |
| **D** | depth parallax (drawings shift as you move your head), off by default |
| Click a drawing, then **Delete** | delete it (click again to cycle the AI's other guesses) |
| **Z** / **C** / **H** | undo / clear / hide the interface |

The mouse also draws, so it works without a camera too.

## The plan (how it works)

1. **See** (`js/vision.js`): Google MediaPipe finds 21 points on each hand and 33 on each body (up to 3 people), live, on your laptop's GPU. Gestures are read from the hand's real 3D shape (how straight each finger is) and must hold for a few frames before they count. Hands are matched to the nearest body, so each person gets a colour. Hand size = depth. From the body points we build *anchors*: top of head, eyes, upper lip, neck, both shoulders.
2. **Draw** (`js/ink.js`): every point has x, y and z. A small perspective camera draws them, and it follows your eyes, so lines in front of the screen move differently from lines behind it.
3. **Name** (`js/recognize.js`): when you turn the pen off, your strokes are painted into a 28×28 picture and fed to *DoodleNet*, a small neural network trained on Google's *Quick, Draw!* doodles (345 categories). It runs locally with TensorFlow.js. No internet, no API key.
4. **Live** (`js/creatures.js`, `js/effects.js`): each drawing lives where you drew it. Its category gives it a tiny agent brain, reactions (startled → calm) and generated effects drawn in your ink (water from a hydrant, drips from ice cream, steam, flames, smoke, notes, rain, bubbles…). Brains: *flutter* (wander, choose a free landing spot on you, land, rest, take off when startled), *wear* (glue to your face and follow its tilt), *swim*, *sky*, *grow*, *fall*, *crawl*, *dangle*, *buzz*, *cruise*. Your own strokes are bent in 3D: wings fold towards you, bodies wave, stems sway. Anything else (345 things!) floats and slowly turns.
5. **Refine** (`js/refine.js`): finds the closest clean Quick, Draw! drawing of the same thing and morphs your lines into it.
6. **3D** (`js/world3d.js`, `js/solids.js`, `server.py`): three.js scene with the same camera as the ink; low-poly models from recipes or from Claude; scene placement and stories (`js/story.js`); voice commands (`js/voice.js`); sound (`js/sounds.js`).
7. **Show what it sees** (`js/sight.js`): the overlay draws the machine's perception and its intentions on top of the camera.

Everything is stored in this folder (`lib/`, `models/`) so it runs offline. No build step.

## Credits

- MediaPipe Tasks Vision 0.10.35 (hand + pose landmarkers), Google, Apache 2.0
- DoodleNet (Yining Shi, ml5.js), trained on Google's Quick, Draw! dataset (CC BY 4.0)
- TensorFlow.js 4.22, Apache 2.0
- three.js r170, MIT
- Quick, Draw! dataset (12 drawings per category, used by Refine), Google Creative Lab, CC BY 4.0, <https://github.com/googlecreativelab/quickdraw-dataset>
- 3D models: our own low-poly recipes (`js/solids.js`); optional models generated by Claude (Anthropic API) through `server.py`
