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

**Draw your own shapes**

1. Pick a flat face, or nothing for the ground plane, and press **Draw** under **Add** or **Cut**.
2. Draw with the **Pen**. Strokes turn into straight lines, arcs and circles. **Line**, **Arc**, **Circle** and **Box** are there for exact shapes.
3. Click lines or points with **Select**, then use **Constrain**: **Size** sets a length, angle or diameter, the others make lines level, parallel, equal and so on. Drag to see what can still move. Green means that everything is defined.
4. **Finish** builds the shape. **Edit sketch** opens it again.

To turn a drawn shape around an axis, add a **Revolve** and set its **Shape** to **Drawn**.

| | Controllers | Bare hands |
|---|---|---|
| Click, or pick a face or edge | Trigger | Pinch, or touch a panel |
| Right click on the laptop screen | B or Y | |
| Add to the selection | Hold B or Y, then trigger | |
| Draw on an open sketch | Hold the trigger | Hold a pinch, or draw on it with a fingertip |
| Scroll the laptop screen | Thumbstick | |
| Move and turn the model | Grip | Fist |
| Scale the model | Grip with both hands | Two fists |
| Move the laptop screen | Point at it and grip | Point at it and make a fist |
| Toolbar | Look at the back of your left forearm | Same |

The toolbar has every command of the laptop app, undo and redo, and − / + for the selected feature's dimensions. The menu can move it to the right arm or show your room behind the model.

Documents and exports (STEP, STL) go to `Documents/VR CAD`.

## Limits

- A sketch cannot use the edges of the body yet, only its own lines, the origin and the axes.
- In a sketch, at most two lines can meet at a point. Turn extra ones into guides.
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
