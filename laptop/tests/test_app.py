# SPDX-License-Identifier: LGPL-2.1-or-later
"""The real headset app against a real FreeCAD. Set FREECAD and GODOT to run."""

import os
import subprocess

import pytest
from test_link import FREECAD, REPO, ports  # noqa: F401

GODOT = os.environ.get("GODOT")


@pytest.mark.skipif(not (FREECAD and GODOT), reason="set FREECAD and GODOT to run")
def test_headset_app(ports):  # noqa: F811
    result = subprocess.run(
        [GODOT, "--path", str(REPO / "quest"), "--xr-mode", "off", "--audio-driver", "Dummy",
         "--script", "tests/e2e.gd"],
        env=dict(os.environ, VRCAD_TCP=str(ports[0])),
        capture_output=True, text=True, timeout=200,
    )  # fmt: skip
    print(result.stdout[-6000:], result.stderr[-6000:])
    assert result.returncode == 0
    assert "SCRIPT ERROR" not in result.stderr
