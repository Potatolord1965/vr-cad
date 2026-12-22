# VR CAD

Parametric CAD on your laptop and in a Meta Quest headset. The native Quest app shows the laptop's live window on one side, the 3D model on the other, and a toolbar on the back of your forearm.

```
src/, desktop/     Laptop app (TypeScript, OpenCascade, Electron)
quest/             Native Quest app (Godot 4.8, OpenXR)
```

## Install

**Laptop**

1. Download `vr-cad-windows`, `vr-cad-macos` (Apple chips) or `vr-cad-linux` from the newest [Laptop app run](../../actions/workflows/ci.yml), unzip it and install.
2. The builds are not signed. Windows: **More info > Run anyway**. macOS: **System Settings > Privacy & Security > Open Anyway**. Linux: make the AppImage executable.
3. Open **VR CAD** and press **Connect headset**. It shows a 6 digit code. If the firewall asks, allow private networks (TCP 47810, UDP 47811).

**Quest** (2, 3, 3S or Pro, with developer mode on)

1. Download `vr-cad-quest` from the newest [Quest app run](../../actions/workflows/quest.yml) and unzip it.
2. Install it: `adb install vr-cad.apk`, or drag it into SideQuest. To update, uninstall the old version first, because every build is signed with a new test key.
3. Open **VR CAD** (under Unknown Sources) on the same Wi-Fi, pick your laptop and enter the code.

## Use

Pick a flat face, then a shape under **Add** or **Cut**. Pick edges, then **Fillet** or **Chamfer**. Every number can be changed later, and can be a formula of the named parameters.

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

The toolbar has every command of the laptop app, undo and redo, and − / + for the selected feature's dimensions. The menu can move it to the right arm or show your room behind the model.

Documents and exports (STEP, STL) go to `Documents/VR CAD`.

## Limits

- No freehand sketching yet. Shapes are rectangles, circles, polygons and slots.
- One body per document.
- One headset at a time, on a network you trust. The code keeps strangers out, but the picture and model are not encrypted.
- Don't minimize the laptop window while the headset is connected. Covering it is fine.

## Develop

See [docs/design.md](docs/design.md) and [docs/protocol.md](docs/protocol.md).

```sh
npm ci && npm test
npm start                                         # laptop app
tools/get_openxr_vendors.sh                       # Quest plugin, needed once
godot --headless --path quest --import
godot --headless --path quest --xr-mode off --script tests/unit.gd
GODOT=/path/to/godot npx vitest run test/headset.test.ts
```

The last command runs both real apps together with simulated hands. It needs `npm run build` first and a display (`xvfb-run` works).

Code taken from other projects is listed in [THIRD_PARTY.md](THIRD_PARTY.md).
