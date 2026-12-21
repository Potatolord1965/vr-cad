# Design

## What it is for

Working on a parametric model in a Quest as if at a desk: the laptop's CAD window on one side, the model as an object on the other, tools on the back of the forearm.

## Decisions

**FreeCAD does the CAD.** It already has the sketcher, constraint solver, feature tree and file formats. A new CAD core would take years to match it. FreeCAD needs a desktop, so it runs on the laptop and the headset is a second view of the same document. The headset never edits geometry itself.

**An add-on inside FreeCAD, not a general remote desktop.** The add-on draws FreeCAD's own widgets and sends Qt events to them. Compared with capturing the desktop this needs no screen permission, works while the window is covered, and gives the headset no control over the rest of the laptop.

**The model is sent as geometry, not video.** Each face and edge keeps FreeCAD's name, so "Edge4" picked in the headset is Edge4 in FreeCAD, and Fillet works on it. Only objects that changed are sent again.

**Godot with OpenXR.** It is open source, builds a native Quest APK, and has mature VR parts to reuse. Unity has more VR modelling code (Open Brush, Open Blocks) but is not open source. Where that code was the best reference it was ported.

**JPEG pictures over TCP.** The next picture is sent only when the headset has shown the last one or two, and only if something changed. That stays current on slow Wi-Fi without a video codec. If text or motion is not good enough on a real headset, hardware H.264 is the next step.

## Forearm

With bare hands the forearm comes from the wrist and knuckle joints. With controllers it comes from the grip pose and the usual angle between handle and forearm (`HANDLE_LEAN` in `hand.gd`). The toolbar shows only while the back of the arm faces the eyes, and only the other hand can use it.

## Not verified yet

Everything was tested on Linux with simulated hands. A real Quest still has to confirm: forearm angle and offset with controllers, pinch and fist thresholds, text sharpness, frame rate and passthrough.
