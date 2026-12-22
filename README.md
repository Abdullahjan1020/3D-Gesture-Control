# 3D Gesture-Controlled Terminal Viewer

An interactive 3D bus terminal viewer built with **Three.js**, **MediaPipe Hands**, and vanilla HTML/CSS/JavaScript, adapted from the **SAFAR-26: The Bus Terminal Assistant** HCI & Computer Graphics course project (with instructor-approved solo margin).

## What It Does
- **Procedural 3D Terminal Scene:** Stone platform, road, glass shelter, `BUS` sign, and multi-part bus with shadows, Day/Evening lighting (`L`), Grid toggle (`G`), and Wireframe toggle (`W`).
- **Hand Gesture Tracking:** Webcam capture with MediaPipe Hands (`maxNumHands: 1`) running inside a dedicated worker (`handTrackingWorker.js` + `handTracker.js`), 2D hand skeleton overlay, and status/retry/stop controls.
- **Stabilized Gestures (`gestureInterpreter.js`):** Open-hand rotation, pinch zoom with distance clamps and hysteresis, smoothing/deadzone, ~300 ms hold gating, and one-shot fist reset.
- **HCI Assistant Panel (Deterministic, No LLM):** Target/bay highlighting (`Shelter`, `Bus`, `BUS Sign`), live status/density readouts, bounded **Undo Last**, **Reset View**, full `Tab` / `Enter` keyboard navigation, **Large Text / High-Contrast** mode, and a collapsible gesture/control cheat-sheet.
- **Graceful Fallback:** Mouse orbit/pan/zoom and keyboard shortcuts remain active whenever hand tracking is off or unavailable.

## Project Structure
- `config.js` — Centralized `CONFIG` (scene, lighting, gestures, assistant metadata, accessibility settings).
- `main.js` — Three.js scene setup, procedural assembly, highlights, undo stack, and UI bindings.
- `handTracker.js` — Webcam stream lifecycle and MediaPipe integration.
- `handTrackingWorker.js` — Worker-based hand landmark inference.
- `gestureInterpreter.js` — Pinch hysteresis, smoothing, hold gating, and gesture classification.
- `index.html` & `style.css` — Layout, accessible controls, focus rings, and non-neon palette.

## Running Locally
ES modules and webcam access require a local server (not `file://`):

```bash
# Python
python -m http.server 8080
