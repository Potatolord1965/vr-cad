# SPDX-License-Identifier: LGPL-2.1-or-later
"""End to end: a real FreeCAD on one side, a stand-in headset on the other.

FREECAD=/path/to/freecad python -m pytest laptop/tests
"""

import os
import pathlib
import shutil
import socket
import struct
import subprocess
import sys
import time

import pytest

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path[:0] = [str(REPO / "laptop" / "VRCADLink"), str(REPO / "laptop" / "tests")]

from headset import Headset  # noqa: E402
from vrcad_link import protocol  # noqa: E402

FREECAD = os.environ.get("FREECAD") or shutil.which("freecad")
needs_freecad = pytest.mark.skipif(not FREECAD, reason="set FREECAD to run")


def test_reader_joins_split_messages():
    data = protocol.pack_json({"t": "a"}) + protocol.pack_json({"t": "b"})
    reader = protocol.Reader()
    got = [m for i in range(len(data)) for m in reader.feed(data[i : i + 1])]
    assert [protocol.decode_json(p)["t"] for _k, p in got] == ["a", "b"]


@pytest.mark.parametrize("length", [0, protocol.MAX_INBOUND + 1])
def test_reader_rejects_bad_lengths(length):
    with pytest.raises(protocol.ProtocolError):
        protocol.Reader().feed(struct.pack("<I", length))


def test_proof():
    assert protocol.proof_matches("123456", "n", protocol.proof("123456", "n"))
    for bad in (protocol.proof("123457", "n"), protocol.proof("123456", "m"), None, "é"):
        assert not protocol.proof_matches("123456", "n", bad)


@pytest.fixture(scope="module")
def ports(tmp_path_factory):
    home = tmp_path_factory.mktemp("home")
    ready = home / "ready"
    env = dict(os.environ, HOME=str(home), VRCAD_REPO=str(REPO), VRCAD_READY=str(ready))
    env.setdefault("LIBGL_ALWAYS_SOFTWARE", "1")
    log = open(home / "freecad.log", "w")
    process = subprocess.Popen(
        [FREECAD, str(REPO / "laptop" / "tests" / "host.py")], env=env, stdout=log, stderr=log
    )
    deadline = time.monotonic() + 90
    while not (ready.exists() and ready.read_text()):
        if process.poll() is not None or time.monotonic() > deadline:
            process.kill()
            pytest.fail((home / "freecad.log").read_text()[-3000:])
        time.sleep(0.2)
    yield tuple(map(int, ready.read_text().split()))
    process.kill()
    print((home / "freecad.log").read_text()[-3000:])


@pytest.fixture
def headset(ports):
    link = Headset(ports[0])
    link.next("welcome")
    link.toolbar = link.next("toolbar")
    link.next("scene_done")
    link.settle()
    yield link
    link.close()
    time.sleep(0.3)


@needs_freecad
def test_discovery(ports):
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as udp:
        udp.settimeout(5)
        udp.sendto(protocol.DISCOVERY_QUERY, ("127.0.0.1", ports[1]))
        assert str(ports[0]).encode() in udp.recv(500)


@needs_freecad
def test_wrong_code_is_refused(ports):
    link = Headset(ports[0], code="000000")
    assert link.next("refused")["reason"] == "code"
    link.close()


@needs_freecad
def test_commands_need_pairing(ports):
    link = Headset.__new__(Headset)
    link.socket = socket.create_connection(("127.0.0.1", ports[0]))
    link.send(t="command", name="Std_New")
    link.socket.settimeout(5)
    data = b""
    while chunk := link.socket.recv(4096):
        data += chunk
    assert b"welcome" not in data


@needs_freecad
def test_toolbar_is_complete(headset):
    source = (REPO / "laptop/VRCADLink/vrcad_link/commands.py").read_text()
    offered = [c for g in headset.toolbar["groups"] for c in g["commands"]]
    assert all(c["label"] and c["icon"] for c in offered + headset.toolbar["fixed"]), [
        c["name"] for c in offered if not c["icon"]
    ]
    assert all(f'"{c["name"]}"' in source for c in offered)
    assert sum(len(g["commands"]) for g in headset.toolbar["groups"]) == 47


@needs_freecad
def test_model_geometry(headset):
    mesh = headset.meshes["Pad"]
    assert set(headset.meshes) == {"Pad"}  # the hidden sketch stays out
    assert len(mesh["faces"]) == 7 and len(mesh["edges"]) == 15
    assert mesh["matrix"][3] == 5  # the Body's placement
    assert sum(mesh["faces"]) == mesh["triangles"]
    assert sum(mesh["edges"]) == mesh["lines"]
    count = mesh["points"]
    points = struct.unpack_from(f"<{3 * count}f", mesh["data"])
    normals = struct.unpack_from(f"<{3 * count}f", mesh["data"], 12 * count)
    index = struct.unpack_from(f"<{3 * mesh['triangles']}i", mesh["data"], 24 * count)
    assert (min(points[0::3]), max(points[0::3])) == (0, 60)
    assert max(points[2::3]) == 10
    volume = 0
    for i in range(0, len(index), 3):
        a, b, c = (points[3 * j : 3 * j + 3] for j in index[i : i + 3])
        n = normals[3 * index[i] : 3 * index[i] + 3]
        cross = [
            (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
            (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
            (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
        ]
        assert sum(x * y for x, y in zip(cross, n)) < 0  # clockwise seen from outside
        volume -= sum(x * y for x, y in zip(cross, a)) / 6
    assert volume == pytest.approx((60 * 40 - 3.14159 * 64) * 10, rel=0.01)


@needs_freecad
def test_screen(headset):
    headset.until(lambda: headset.frame, "no picture")
    width, height, jpeg = headset.frame
    assert (width, height) == (1280, 800) and jpeg[:2] == b"\xff\xd8"
    if out := os.environ.get("VRCAD_SHOTS"):
        pathlib.Path(out, "freecad.jpg").write_bytes(jpeg)


@needs_freecad
def test_select_then_change_length(headset):
    headset.send(t="select", id="Pad", part="Face6")
    headset.until(lambda: headset.state.get("feature"), "nothing selected")
    assert headset.state["selection"] == [{"id": "Pad", "parts": ["Face6"]}]
    lengths = {d["name"]: d["value"] for d in headset.state["feature"]["dimensions"]}
    assert lengths["Length"] == 10
    assert "PartDesign_Fillet" in headset.state["enabled"]

    old = headset.meshes["Pad"]
    headset.send(t="dimension", id="Pad", prop="Length", value=25)
    headset.until(lambda: headset.meshes["Pad"] is not old, "model did not update")
    mesh = headset.meshes["Pad"]
    points = struct.unpack_from(f"<{3 * mesh['points']}f", mesh["data"])
    assert max(points[2::3]) == 25

    old = mesh
    headset.send(t="command", name="Std_Undo")
    headset.until(lambda: headset.meshes["Pad"] is not old, "undo did nothing")
    points = struct.unpack_from(f"<{3 * mesh['points']}f", headset.meshes["Pad"]["data"])
    assert max(points[2::3]) == 10


@needs_freecad
def test_bad_dimension_is_undone(headset):
    headset.send(t="dimension", id="Pad", prop="Length", value=0)
    headset.until(lambda: headset.errors, "no error")
    headset.settle()
    points = struct.unpack_from(
        f"<{3 * headset.meshes['Pad']['points']}f", headset.meshes["Pad"]["data"]
    )
    assert max(points[2::3]) == 10


@needs_freecad
def test_fillet_from_edge_with_the_dialog(headset):
    """Pick an edge in 3D, run Fillet, press OK in FreeCAD's own dialog."""
    headset.send(t="select", id="Pad", part="Edge1")
    headset.until(lambda: headset.state["selection"], "nothing selected")
    headset.send(t="command", name="PartDesign_Fillet")
    headset.settle(1.5)
    if out := os.environ.get("VRCAD_SHOTS"):
        pathlib.Path(out, "fillet.jpg").write_bytes(headset.frame[2])
    assert "Pad" in headset.meshes  # shown while the fillet is edited
    ok = {"x": 974 / 1280, "y": 315 / 800}
    headset.send(t="pointer", action="move", **ok)
    headset.send(t="pointer", action="down", **ok)
    headset.send(t="pointer", action="up", **ok)
    headset.until(lambda: "Fillet" in headset.meshes, "no fillet")
    headset.until(lambda: "Pad" not in headset.meshes, "Pad still shown")
    assert len(headset.meshes["Fillet"]["faces"]) == 8
    headset.send(t="command", name="Std_Undo")
    headset.until(lambda: "Pad" in headset.meshes, "undo did nothing")


@needs_freecad
def test_picture_rate(headset):
    """Turning the 3D view must feel live, even with software rendering."""
    headset.send(t="pointer", action="move", x=0.4, y=0.6)
    headset.send(t="pointer", action="down", x=0.4, y=0.6, button="middle")
    start, seen = time.monotonic(), headset.frames
    for step in range(60):
        headset.send(t="pointer", action="move", x=0.4 + step / 400, y=0.6)
        headset.settle(0.05)
    rate = (headset.frames - seen) / (time.monotonic() - start)
    headset.send(t="pointer", action="up", x=0.55, y=0.6, button="middle")
    print(f"{rate:.1f} pictures per second")
    assert rate > 4


@needs_freecad
def test_click_on_the_screen_selects(headset):
    """A click in the middle of the 3D view, through the streamed window."""
    headset.send(t="select", id="")
    headset.settle()
    for y in (0.55, 0.6, 0.5, 0.45, 0.65):
        for x in (0.55, 0.6, 0.65, 0.5):
            headset.send(t="pointer", action="move", x=x, y=y)
            headset.settle(0.15)
            headset.send(t="pointer", action="down", x=x, y=y)
            headset.send(t="pointer", action="up", x=x, y=y)
            headset.settle(0.4)
            if headset.state["selection"]:
                assert headset.state["selection"][0]["parts"]
                return
    if out := os.environ.get("VRCAD_SHOTS"):
        pathlib.Path(out, "click.jpg").write_bytes(headset.frame[2])
    pytest.fail(f"no click hit the part: {headset.state}")


@needs_freecad
def test_menu_opens_and_closes(headset):
    seen = headset.frames
    headset.send(t="pointer", action="down", x=0.012, y=0.012)
    headset.send(t="pointer", action="up", x=0.012, y=0.012)
    headset.until(lambda: headset.frames > seen, "menu not drawn")
    headset.settle()
    if out := os.environ.get("VRCAD_SHOTS"):
        pathlib.Path(out, "menu.jpg").write_bytes(headset.frame[2])
    seen = headset.frames
    headset.send(t="key", key="Escape")
    headset.until(lambda: headset.frames > seen, "menu not closed")


@needs_freecad
def test_unlisted_command_disconnects(headset):
    headset.send(t="command", name="Std_Quit")
    with pytest.raises(ConnectionError):
        headset.settle(5)
