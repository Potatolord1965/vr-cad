# VR CAD

Parametric CAD that runs in the browser on desktop and in VR on Meta Quest (WebXR).

## Stack

- **TypeScript + Vite**, **Three.js** for rendering and WebXR
- **OpenCascade (OCCT)** B-rep kernel compiled to WASM, via [replicad](https://replicad.xyz), running in a **Web Worker**
- **PlaneGCS** (FreeCAD's 2D constraint solver, WASM) for sketches — validated in the spike, UI integration next
- Documents are a **JSON feature tree** with persistent IDs, rebuilt deterministically by the kernel

## Run it

```bash
npm install
npm run dev        # https://localhost:5173 (self-signed cert)
npm test           # unit + kernel tests (OCCT runs in Node)
npm run build
```

### On a Meta Quest

WebXR needs HTTPS. `npm run dev` serves HTTPS on your LAN:

1. Run `npm run dev` on your PC; note the `Network:` URL (e.g. `https://192.168.1.20:5173`).
2. Open that URL in the Quest Browser (same Wi-Fi), accept the certificate warning.
3. Press **Enter VR**.

## Features (phase 1)

| Area | What works |
|---|---|
| Features | Extrude, Revolve (new / join / cut / intersect), Fillet, Chamfer, Shell |
| Profiles | Rectangle (rounded), circle, polygon, slot; placed on XY/XZ/YZ with offset and center |
| Parameters | Named parameters; every field takes expressions (`width / 2 + 3`); renaming a parameter rewrites references |
| Tree | Reorder, suppress, roll back, delete, rename; failed features show the error and the rest still build |
| Edges | Semantic edge sets (all / vertical / top / bottom / circular) — stable across rebuilds; unblendable edges are skipped with a warning |
| Files | Autosave to browser storage, save/open `.vrcad.json`, export **STEP** and **STL** |
| Desktop | Orbit/pan/zoom, view presets, undo/redo (Ctrl+Z / Ctrl+Shift+Z), Delete, `F` to fit |
| VR | Grip to grab the model, both grips to scale, right stick ↔ turn; select a feature with A/B and push the right stick ↕ to change its main dimension with live rebuild; X/Y undo/redo; wrist panel on the left controller |

In VR, if a feature's value is a bare parameter (e.g. `thickness`), the stick edits the parameter so design intent is kept.

## Layout

```
src/model/    document types, expressions, parameters, undo store (no 3D deps)
src/kernel/   feature-tree evaluation with OCCT, meshing, worker + client
src/app/      desktop UI and Three.js viewport
src/xr/       WebXR session, controller input, wrist HUD
test/         Vitest; kernel tests load the OCCT WASM in Node
```

## Roadmap

1. ✅ Spike + desktop core (this)
2. Constraint sketcher (PlaneGCS): lines/arcs/circles with dimensions → profiles for extrude/revolve
3. Face/edge picking with persistent references; sketch on face
4. VR editing: in-headset sketching, direct-manipulation handles, radial menus
5. Polish: assemblies, measurement, Quest performance tuning
