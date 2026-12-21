# Code from other projects

| Project | License | What is used here |
|---|---|---|
| [FreeCAD](https://github.com/FreeCAD/FreeCAD) | LGPL-2.1-or-later | Runs on the laptop, unmodified, and does all modelling. `laptop/VRCADLink/vrcad_link/scene.py` ports its mesh and normal code (`ViewProviderPartExt::setupCoinGeometry`, `Part::Tools::getDeflection`). Icons and texts on the toolbar come from the running FreeCAD. |
| [Open Blocks](https://github.com/icosa-foundation/open-blocks) (was Google Blocks) | Apache-2.0 | `quest/scripts/mover.gd` is a port of `Zoomer.cs`: moving, turning and scaling with two hands. |
| [Godot XR Tools](https://github.com/GodotVR/godot-xr-tools) 4.6.0-dev | MIT | `quest/addons/godot-xr-tools` (panels, keyboard, pointer events) and `quest/openxr_action_map.tres`. One change, marked "VR CAD" in `viewport_2d_in_3d_body.gd`. |
| [Godot OpenXR Vendors](https://github.com/GodotVR/godot_openxr_vendors) 5.2.1 | MIT, with Meta's SDK licence for its loader | Quest support. Downloaded by `tools/get_openxr_vendors.sh`. |
| [Godot Engine](https://github.com/godotengine/godot) 4.8 | MIT | Engine of the Quest app. |

`laptop/VRCADLink` is LGPL-2.1-or-later, like FreeCAD. The licence texts are next to the code and in `quest/licenses`.
