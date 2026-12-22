# Protocol, version 2

TCP port 47810, started by the headset. Little endian. Each message is `u32 length`, `u8 kind`, payload; `length` counts the kind and the payload.

| Kind | Payload | Direction |
|---|---|---|
| 1 | JSON object with its type in `t` | both |
| 2 | Picture: `u32 seq`, `u16 width`, `u16 height`, JPEG | to headset |
| 3 | Mesh: `u32 size`, JSON header of that size, then arrays | to headset |

**Finding the laptop.** The headset broadcasts `VRCAD?1` to UDP 47811. The laptop answers `{"name", "port"}`.

**Pairing.** Laptop: `hello {version, nonce}`. Headset: `auth {version, proof}` where `proof` is the hex HMAC-SHA256 of the nonce, keyed with the 6 digit code. Laptop: `welcome {name}` or `refused {reason}` (`code`, `busy`, `version`). Five wrong codes make a new code. A newly paired headset replaces the one before; `busy` means too many are waiting to pair. Anything else before pairing closes the connection.

**Mesh.** The header has `id`, `label`, `matrix` (row major, millimetres, Z up), `color`, the counts `points`, `triangles`, `lines`, and `faces` (triangles per face), `edges` (points per edge), `borders` (edges around each face). Then: positions `f32x3`, normals `f32x3`, triangles `i32x3` (clockwise from outside), edge points `f32x3`. Face and edge *n* are called `Face(n+1)` and `Edge(n+1)`. A mesh replaces the one with the same `id`.

| To headset | |
|---|---|
| `toolbar {groups, fixed}` | Commands with label, tip and PNG icon. Groups with `sketch` replace the others while a sketch is open |
| `state {document, selection, feature, enabled, typing, sketching, active, hint}` | On every change. `feature` has the dimensions of the selection. `active` is the drawing tool in use |
| `sketch {id, matrix, extent, curves, dots, labels}` | The open sketch as it should look; `id` is null when none is open. `matrix` places it in the body, `extent` is half the board's side, and coordinates are millimetres on it |
| `remove {id}`, `scene_done`, `error {text}` | |

| To laptop | |
|---|---|
| `ack {seq}` | Picture shown |
| `pointer {action, x, y, button, steps}` | `move`, `down`, `up`, `wheel`; `x` and `y` from 0 to 1 |
| `key {key}` or `key {text}` | |
| `command {name}` | Only commands on the toolbar |
| `select {id, part, add}` | |
| `dimension {id, prop, value}` | |
| `sketch {action, x, y, reach}` | `move`, `down`, `up`, `leave` on the open sketch, in its millimetres. `reach` is how close counts as touching |
