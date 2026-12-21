# SPDX-License-Identifier: LGPL-2.1-or-later
"""Runs inside FreeCAD: builds a part, starts the link and prints its port."""

import os
import sys

import FreeCAD as App
import FreeCADGui as Gui
import Part
from FreeCAD import Vector
from PySide import QtCore

sys.path.insert(0, os.path.join(os.environ["VRCAD_REPO"], "laptop", "VRCADLink"))


def build():
    doc = App.newDocument("Bracket")
    body = doc.addObject("PartDesign::Body", "Body")
    sketch = body.newObject("Sketcher::SketchObject", "Sketch")
    corners = [Vector(0, 0), Vector(60, 0), Vector(60, 40), Vector(0, 40)]
    for i in range(4):
        sketch.addGeometry(Part.LineSegment(corners[i], corners[(i + 1) % 4]))
    sketch.addGeometry(Part.Circle(Vector(30, 20), Vector(0, 0, 1), 8))
    pad = body.newObject("PartDesign::Pad", "Pad")
    pad.Profile = sketch
    pad.Length = 10
    sketch.Visibility = False
    body.Placement.Base = Vector(5, 0, 0)
    doc.recompute()
    Gui.ActiveDocument.ActiveView.setActiveObject("pdbody", body)
    Gui.ActiveDocument.ActiveView.viewIsometric()
    Gui.SendMsgToActiveView("ViewFit")


def main():
    from vrcad_link import gui
    from vrcad_link.server import LinkServer

    gui.register()
    window = Gui.getMainWindow()
    window.resize(1280, 800)
    build()
    server = LinkServer(
        window, int(os.environ.get("VRCAD_TCP", "0")), int(os.environ.get("VRCAD_UDP", "0"))
    )
    server.code = "123456"
    server.start()
    main.server = server
    with open(os.environ["VRCAD_READY"], "w") as ready:
        ready.write(f"{server.port} {server._udp.localPort()}")


QtCore.QTimer.singleShot(1500, main)
