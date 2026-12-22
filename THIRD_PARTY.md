# Code from other projects

| Project | License | What is used here |
|---|---|---|
| [FreeCAD](https://github.com/FreeCAD/FreeCAD) | LGPL-2.1-or-later | The toolbar icons in `src/icons`, unmodified, and its constraint solver PlaneGCS for drawn sketches, as WebAssembly from [planegcs](https://github.com/Salusoft89/planegcs). It is a separate file in the app and can be replaced. |
| [Open CASCADE](https://github.com/Open-Cascade-SAS/OCCT) | LGPL-2.1 with exception | All geometry, as WebAssembly from [replicad-opencascadejs](https://github.com/sgenoud/replicad). It is a separate file in the app and can be replaced. |
| [replicad](https://github.com/sgenoud/replicad) | MIT | Interface to Open CASCADE. |
| [Three.js](https://github.com/mrdoob/three.js) | MIT | 3D view on the laptop. |
| [Comlink](https://github.com/GoogleChromeLabs/comlink) | Apache-2.0 | Talks to the geometry worker. |
| [Electron](https://github.com/electron/electron) | MIT | Makes the laptop app a desktop app. |
| [Open Blocks](https://github.com/icosa-foundation/open-blocks) (was Google Blocks) | Apache-2.0 | `quest/scripts/mover.gd` is a port of `Zoomer.cs`: moving, turning and scaling with two hands. |
| [Godot XR Tools](https://github.com/GodotVR/godot-xr-tools) 4.6.0-dev | MIT | `quest/addons/godot-xr-tools` (panels, keyboard, pointer events) and `quest/openxr_action_map.tres`. One change, marked "VR CAD" in `viewport_2d_in_3d_body.gd`. |
| [Godot OpenXR Vendors](https://github.com/GodotVR/godot_openxr_vendors) 5.2.1 | MIT, with Meta's SDK licence for its loader | Quest support. Downloaded by `tools/get_openxr_vendors.sh`. |
| [Godot Engine](https://github.com/godotengine/godot) 4.8 | MIT | Engine of the Quest app. |

The licence texts are in `src/icons/LICENSE` and `quest/licenses`.
