# Backlog

Problems noticed while publishing. Not fixed and not blocking a publish. Line numbers are from
30 December 2026 and may have moved.

## Spells and recognition

- **False cast after closing and reopening the hands.** If both hands close and look about 25–30%
  smaller for roughly 400–660 ms, then reopen, Fireball or Frost can go off with the hands held
  still. Seen only in synthetic runs. It comes from keeping hand sizes while the pose cannot be
  read (`js/pair.js`, `measure` and `usualSizes`).
- **Full-brightness flash at the end of a sideways Fireball throw.** In `spreadThrow.draw`
  (`js/fire.js`, about line 687), `(1 - t) ** 1.3` is `NaN` on the last frame, when `t > 1`, and
  `stamp()` in `js/sprites.js` lets `NaN` through. Likely fix: `Math.max(0, 1 - t) ** 1.3`, and
  have `stamp` reject a `NaN` alpha.

## Diagnostics panel (`?debug`)

- **The recorder's label is incomplete.** It says "Saves hand points only, no video", but the file
  also holds the browser's user agent, the start time and the video size (`js/debug.js`,
  `index.html`).
- **Record works before the camera starts.** It runs for 10 seconds, then saves nothing and shows
  no message (`js/debug.js`).

## Camera and loading

- **A stalled model download is not retried after Cancel then Start.** `landmarkerPromise` is
  cleared only when it is rejected (`js/tracker.js`, about line 145).
- **No message when another app takes the camera.** Only the track's `ended` event is handled, not
  `mute` (`js/tracker.js`, about line 133).
- **No integrity check on the MediaPipe files.** They are loaded from jsDelivr without
  Subresource Integrity or a Content Security Policy.
- **Possible slowness on weak phones.** Detection runs on the main thread, and the skeleton canvas
  uses the full device pixel ratio with `shadowBlur`.

## Site

- **No `404.html`.** Unknown addresses return the main page, and nested ones then show "Could not
  load the page".

## Design (from the design hook, 30 December 2026, `index.html`)

Reported while preparing the auto-recording publish. Not triaged as real problems or false
positives; they may be intentional.

- **Wide letter spacing on body text** (about line 86): above 0.05em.
- **Tiny body text** (about line 94): below 12px.
- **Pulsing status dot**: probably the new REC pill; fine if it pulses only while recording.
- **Coloured glow shadows** on the dark background.
