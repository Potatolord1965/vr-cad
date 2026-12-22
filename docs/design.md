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

**A sketch belongs to its feature.** A drawn shape is one more kind of profile beside rectangle and circle, so extruding, revolving, formulas and undo work as before. Two features cannot share a sketch.

**Curves that meet share a point.** There is no rule for "these ends coincide" that could break, and closed outlines are found by following points.

**PlaneGCS solves sketches.** It is the solver of FreeCAD's sketcher. The window solves while you draw, and the geometry worker solves again when building, because sizes can be formulas. A rule that repeats or contradicts others is refused with a reason.

**The pen guesses, then the solver tidies.** A stroke is split into the few lines and arcs that explain it best (`src/sketch/recognize.ts`). Nearly level, upright, square or smooth becomes a rule, and is dropped if it does not fit. A freehand hexagon usually reads as a circle; use **Line** for those.

**One set of drawing tools.** `src/sketch/editor.ts` takes pointer events in millimetres and returns what to draw. The window and the headset are two views of it, so the headset still never edits geometry. While a sketch is open, the headset turns the model so that the sketch faces the wearer, and puts it back afterwards.

**Godot with OpenXR.** It is open source, builds a native Quest APK, and has mature VR parts to reuse. Unity has more VR modelling code (Open Brush, Open Blocks) but is not open source. Where that code was the best reference it was ported.

**JPEG pictures over TCP.** The next picture is sent only when the headset has shown the last one, and only if something changed. That stays current on slow Wi-Fi without a video codec. If text or motion is not good enough on a real headset, hardware H.264 is the next step.

## Forearm

With bare hands the forearm comes from the wrist and knuckle joints. With controllers it comes from the grip pose and the usual angle between handle and forearm (`HANDLE_LEAN` in `hand.gd`). The toolbar shows only while the back of the arm faces the eyes, and only the other hand can use it.

## Next

Sketching against edges of the body, then more than one body.

## Not verified yet

Everything was tested with simulated hands. A real Quest still has to confirm: forearm angle and offset with controllers, pinch and fist thresholds, text sharpness, frame rate and passthrough. For sketching: whether a pen stroke at arm's length is steady enough, and whether the line keeps up with the hand over Wi-Fi.
