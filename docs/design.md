# Design

## What it is for

Working on a parametric model in a Quest as if at a desk: the laptop's CAD window on one side, the model as an object on the other, tools on the back of the forearm.

## Decisions

**Our own CAD app on the laptop.** An earlier version of this branch linked the headset to FreeCAD. The owner chose an app of our own instead. It has far fewer tools than FreeCAD, and gains one design for both screens. The geometry comes from OpenCascade, the same kernel FreeCAD uses.

**The laptop owns the document.** The headset never edits geometry. It shows what the laptop sends and sends back clicks, commands, picks and dimensions.

**Only our window is streamed.** The picture and the input go through Chromium's DevTools protocol for this one window. Compared with capturing the desktop this needs no screen permission, works while the window is covered, and gives the headset no control over the rest of the laptop. So everything must be drawn inside the page: no system dialogs, and menus styled with `appearance: base-select`.

**The model is sent as geometry, not video.** It is a real object in the headset, and picks are exact.

**Picks survive changes.** OpenCascade renumbers faces and edges on every rebuild. A pick is stored as the kind of face or edge, its direction and its place within the body's bounding box, and found again by that (`src/kernel/refs.ts`). If nothing close fits, the feature reports it. Two similar edges side by side can still be confused after a large change.

**One list of commands.** `src/app/commands.ts` makes both the window's toolbar and the forearm's.

**Godot with OpenXR.** It is open source, builds a native Quest APK, and has mature VR parts to reuse. Unity has more VR modelling code (Open Brush, Open Blocks) but is not open source. Where that code was the best reference it was ported.

**JPEG pictures over TCP.** The next picture is sent only when the headset has shown the last one, and only if something changed. That stays current on slow Wi-Fi without a video codec. If text or motion is not good enough on a real headset, hardware H.264 is the next step.

## Forearm

With bare hands the forearm comes from the wrist and knuckle joints. With controllers it comes from the grip pose and the usual angle between handle and forearm (`HANDLE_LEAN` in `hand.gd`). The toolbar shows only while the back of the arm faces the eyes, and only the other hand can use it.

## Next

A sketcher with constraints, on FreeCAD's solver (PlaneGCS, `@salusoft89/planegcs`).

## Not verified yet

Everything was tested with simulated hands. A real Quest still has to confirm: forearm angle and offset with controllers, pinch and fist thresholds, text sharpness, frame rate and passthrough.
