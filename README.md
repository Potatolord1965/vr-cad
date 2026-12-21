# VR CAD

Parametric CAD in a Meta Quest headset. FreeCAD runs on your laptop. The native Quest app shows its live window on one side, the 3D model on the other, and a toolbar on the back of your forearm.

```
laptop/VRCADLink   FreeCAD add-on: streams the window and model, takes input
quest/             Native Quest app (Godot 4.8, OpenXR)
```

## Install

**Laptop** (FreeCAD 1.1 or newer; tested with 26.3 on Linux)

1. Copy `laptop/VRCADLink` into FreeCAD's `Mod` folder. To find it, run `App.getUserAppDataDir()` in FreeCAD's Python console.
2. Restart FreeCAD and choose **Tools > Connect headset**. It shows a 6 digit code.
3. If the firewall asks, allow FreeCAD on private networks (TCP 47810, UDP 47811).

**Quest** (2, 3, 3S or Pro, with developer mode on)

1. Download `vr-cad-quest` from the newest [Quest app run](../../actions/workflows/quest.yml) and unzip it.
2. Install it: `adb install vr-cad.apk`, or drag it into SideQuest. To update, uninstall the old version first, because every build is signed with a new test key.
3. Open **VR CAD** (under Unknown Sources) on the same Wi-Fi, pick your laptop and enter the code.

## Use

| | Controllers | Bare hands |
|---|---|---|
| Click, or pick a face or edge | Trigger | Pinch, or touch a panel |
| Right click on the laptop screen | B or Y | |
| Add to the selection | Hold B or Y, then trigger | |
| Scroll the laptop screen | Thumbstick | |
| Move and turn the model | Grip | Fist |
| Scale the model | Grip with both hands | Two fists |
| Move the laptop screen | Point at it and grip | Point at it and make a fist |
| Toolbar | Look at the back of your left forearm | Same |

The toolbar has FreeCAD's sketch, add, cut, modify and file commands, undo and redo, and − / + for the selected feature's dimensions. The menu can move it to the right arm or show your room behind the model.

## Limits

- One headset at a time, on a network you trust. The code keeps strangers out, but the picture and model are not encrypted.
- Only FreeCAD's own window is shown and controlled, never the rest of the laptop.
- On macOS the menu bar at the top of the screen is not part of FreeCAD's window, so the headset can't see it.
- Planes, axes and origins are not drawn in 3D yet.

## Develop

See [docs/design.md](docs/design.md) and [docs/protocol.md](docs/protocol.md).

```sh
tools/get_openxr_vendors.sh                       # Quest plugin, needed once
godot --headless --path quest --import
godot --headless --path quest --xr-mode off --script tests/unit.gd
FREECAD=/path/to/freecad GODOT=/path/to/godot python -m pytest laptop/tests
```

The last command runs the real app against a real FreeCAD with simulated hands. It needs a display (`xvfb-run` works).

Code taken from other projects is listed in [THIRD_PARTY.md](THIRD_PARTY.md). The earlier browser prototype is in pull request 1.
