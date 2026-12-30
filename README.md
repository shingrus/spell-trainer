# Spell Trainer

A spell book trainer in the browser. You repeat hand movements in front of the webcam and, when they are
recognised, a spell is cast.

**Live site: https://spell-trainer.pages.dev**

## How it works

1. The browser opens the camera.
2. Google's [MediaPipe Hand Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker)
   finds up to two hands in each video frame. It uses two models, packed in one file: a palm detection model
   finds the hands, and a hand landmark model then places 21 points on each of them. The library is the package
   `@mediapipe/tasks-vision` 0.10.35, loaded from jsDelivr; the model file `hand_landmarker.task` is loaded from
   Google's storage.
3. Plain JavaScript reads those points over time to recognise the gestures:
   - **Fireball**: two hands hold an invisible ball and stroke it, then push it toward the camera (or fling
     apart).
   - **Lightning**: pinch thumb and index finger, draw a Z, open the pinch.
   - **Frost**: wiggle the fingers of an open hand, make a fist, spring it open.
4. The effects are drawn on a canvas over the mirrored video.

Everything runs in the browser, and no video leaves the device.

Google's documentation for the Hand Landmarker:
https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker

## Run locally

```sh
python3 serve.py 8791
```

Then open http://localhost:8791 and click **Start camera**. If port 8791 is busy, pass another one
(`python3 serve.py 8800`) and use it in the address. The camera works only on `localhost` or over `https`,
so opening the page from a phone by the computer's IP address will not work without https.

The first start downloads MediaPipe (from jsDelivr) and the hand model (from Google storage), so it needs
an internet connection.

Tests:

```sh
node --test
```

## Spells

All are always armed. The **Spells** checkbox turns them off.

- **Fireball** (two hands): **hold** your hands as if around a ball, then **stroke** that ball: slide your palms
  around it. There is no flame until the stroking is recognised, so just holding your hands together does nothing;
  the ring between your hands fills as the stroking takes. The flame then appears small and grows the longer you
  keep it. Keep your hands moving around it: left alone it sputters and goes out. **Throw** it: push both hands
  toward the camera, or fling them apart sideways. Fists do not count. Push before there is a flame to throw
  and the ball **fizzles**: draw your hands back and begin again with the hold.
- **Frost** (either hand): hold an open hand roughly still and **wiggle** the fingers, bending them a little in turn.
  Cold gathers around them and grows the longer you wiggle (full at 2.5 s; at least 0.4 s). Close the hand into a
  **fist** within half a second of stopping, then **spring it open** wide: the ice shatters and frost creeps over the
  picture. A fist left closed for more than 1.5 s, or opened slowly, drops the spell: start again. A fist that opens
  without wiggling before it does nothing. A wiggling hand leaves a ball that is only held; the hands of a burning
  ball cannot make Frost. After a cast that hand rests for 0.9 s.
- **Lightning** (either hand): **pinch** your thumb and index fingertips together and hold for a moment, draw a
  letter Z in the air with the pinch (three strokes, left and right in turn, going down), and **open the pinch**
  at the end of the last stroke. The bolt strikes along what you drew. The other fingers may be curled or not.
  Nothing casts while the pinch stays closed: once the trail crackles, open it within 0.7 s. Open it quickly, in
  one snap; opening before the Z is complete, turning back into a fourth stroke, or taking more than 1.8 s from
  the first stroke to the release drops the spell: start again. A pinching hand holds no Fireball and starts no
  Frost. After a cast that hand rests for 0.9 s.

Distances are measured in palm lengths, so they follow the size of your hands.
Thresholds are constants at the top of `js/sphere.js`, `js/frost.js`, `js/strike.js`, `js/pinch.js`, `js/zigzag.js`, `js/spells.js` and
`js/pose.js`.

## Clips

Every cast is recorded as a short video. Recording starts with the first step of a spell (a red **REC** shows),
runs for about 2 s after the cast, and is thrown away if the attempt ends without one; a clip is at most 20 s.
The clip holds the camera picture as the stage shows it (mirrored, with the hand skeleton and the effects, plus
the site's address), with no sound and none of the page's controls. A preview appears in a corner with **Share** (where the
browser can share files), **Save** and a close button; the next clip replaces it. Clips stay in your browser:
nothing is uploaded. Browsers without `MediaRecorder` or `canvas.captureStream` simply record nothing.

## Debugging

Open http://localhost:8791/?debug. A panel in the top left shows, for every camera frame:

- tracking FPS, and for each hand its handedness, track id, palm length and tilt-proof size (% of the
  image height) and whether it reads as pointing, fist-like or open;
- for Fireball: the step, charge, the gap, why the pair does not fit, and the **push**: each hand's size divided
  by its usual size, the smaller of the two (`min`), whether it is `rising`, and the highest `min` of the last
  2 s (`peak`). A push needs `min` 1.11 while rising, or 1.25;
- for each hand's Frost: the step, charge, the wiggle score against what it takes, how many fingers are wiggling,
  how open and how still the hand is, whether it is a fist, the time since the fist closed, and why it is not
  getting further;
- for each hand's Lightning: the pinch (gap between the two fingertips in palms; closed up to 0.3, open from
  0.6), the bend of the index finger (a pinch needs at most 70°), the step, strokes, whether the Z is ready and for
  how long, and why it is not getting further or what dropped it.

**Record 10 s** stores what the tracker sees (**Stop & save** ends it early) and downloads
`spellbook-recording-<date>-<time>.json` to the browser's Downloads folder. It holds hand points only, no
image or video. Start recording **before** you make the gesture: the replay starts with no memory of earlier frames.

Replay a recording through the same recognition code:

```sh
node tools/replay.mjs ~/Downloads/spellbook-recording-….json
node tools/replay.mjs recording.json --spell fireball --from 2000 --to 6000
```

It prints a line per frame, marks every progress change, cast and fizzle, and ends with a summary that says why
each near-push did not cast, how far Frost got and what dropped Lightning. `--from` and `--to` (ms from the first frame) only limit what is printed and summarised.

## Code

- `js/tracker.js` — camera and hand detection; `onFrame(callback)` delivers `{timestamp, aspect, hands}`.
- `js/draw.js` — draws a frame on a canvas.
- `js/pose.js` — hand shapes: fist, open, pointing.
- `js/pinch.js` — the pinch of thumb and index.
- `js/spells.js` — follows each hand by position, and reports progress and casts.
- `js/strike.js` — the one-hand Lightning gesture.
- `js/pair.js` — the two-hand side of Fireball: following a pair, charging, spotting a push.
- `js/sphere.js` — the two-hand Fireball gesture.
- `js/frost.js` — the one-hand Frost gesture.
- `js/zigzag.js` — reads strokes and the zig-zag out of a trail of points.
- `js/measure.js` — distances, palm centre, and holding a pose.
- `js/effects.js` — the effects canvas and its animation loop.
- `js/fire.js`, `js/lightning.js`, `js/ice.js` — how each spell looks while building up and when cast.
- `js/particles.js`, `js/sprites.js` — the capped particle pool and the pre-rendered glows.
- `js/hints.js` — the animated hand hints.
- `js/panel.js` — spell cards.
- `js/clipLogic.js`, `js/clip.js` — when to record a clip of a cast, and the recorder and preview card.
- `js/debug.js`, `js/debugText.js`, `js/recording.js` — the `?debug` panel, its text and the recording format.
- `tools/replay.mjs` — replays a recording in Node.
- `js/main.js` — wiring.
- `serve.py` — the local development server.
