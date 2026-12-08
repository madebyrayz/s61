# thin air

Week assignment: *"Use an image or video as input to make a drawing (using computer vision), or create a code based drawing tool that augments or extends the movements of the human body."*

The webcam feed is the canvas. You draw in the air with your fingers, your lines float in 3D in front of you, the computer works out what you drew, and the drawing comes alive and reacts to your body. A butterfly lands on your shoulder, a hat sits on your head, a fish swims away from your hand.

## Run it

```bash
cd ~/code/courses/mas-s61/site/docs/thin-air     # or wherever this folder is
python3 -m http.server 5201
```

Open <http://localhost:5201> in Chrome, click **Start camera**, allow the camera.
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

**Doodle → 3D (Harold and the Purple Crayon).** Two ways, switched with the **Live 3D** button (key 3):

- **Spatialize (default):** doodle in 2D; each doodle is named and comes alive as a flat line creature. Press **✦ Spatialize** (key S) and every doodle *morphs* into a 3D model of what the AI recognised, drawn in crayon tubes (`js/models3d.js` has ~145 recipes: chair, table, house, tree, flower, car, bus, bicycle, boat, plane, fish, bird, butterfly, cat, dog, elephant, snowman, star, sun, moon, cloud, cup, umbrella, guitar…). Things the AI doesn't have a model for become your own lines made thick in 3D.
- **Live 3D:** lines are 3D crayon tubes while you draw, and each drawing morphs as soon as you finish.

The AI then places each object in the scene: houses, trees, furniture, cars and animals stand on the floor; suns, clouds, birds and planes float up to the sky; fish and boats sit low. Then it animates them: wings flap, wheels and blades spin, cars drive, fish swim, trees sway. In 3D you can also pinch with both hands for a ribbon, hold one hand open for a colour palette (one person only), and pinch a 3D object to carry it; drop it on the 🗑 bin to delete it. Click an object to try the AI's next guess.

When something comes alive its name and the AI's confidence float above it ("house 53% · or hexagon 17% · barn 14%"). **Overlay** (V) shows this for everything, plus each person's number.

**Sound (🔊 / M).** Every recognised thing gets a voice, synthesised live with the Web Audio API (no sound files, no model): birds chirp, bees buzz, dragons roar, cars honk and rumble, fish blub, trees rustle, stars sparkle.

**Who drew what.** Each person gets a number (1, 2, 3) and a crayon colour. The app remembers each person's look (the colours of their top and hair), so if the body tracker loses you for a moment, you come back with the same number and colour. A hand stays with its owner unless another person's wrist is clearly closer for half a second.

**Gesture pen (G key).** The older way: ✊ fist toggles the pen (pen off = comes alive), ☝️ point draws, ✌️ erases.

Several people can draw at once: each person is tracked and gets their own ink colour, pen and drawing.

| Key / button | |
|---|---|
| **Enter** / ✨ | finish (for mouse drawing) |
| **E** / eraser button | mouse eraser |
| **Space** / ❙❙ | pause / play all animation |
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
5. **Show what it sees** (`js/sight.js`): the overlay draws the machine's perception and its intentions on top of the camera.

Everything is stored in this folder (`lib/`, `models/`) so it runs offline. No build step.

## Credits

- MediaPipe Tasks Vision 0.10.35 (hand + pose landmarkers), Google, Apache 2.0
- DoodleNet (Yining Shi, ml5.js), trained on Google's Quick, Draw! dataset (CC BY 4.0)
- TensorFlow.js 4.22, Apache 2.0
- three.js r170, MIT
