# SPDX-License-Identifier: LGPL-2.1-or-later
"""FreeCAD commands offered on the forearm toolbar.

The headset can only run what is listed here. Icons and texts come from
FreeCAD, so they match the laptop.
"""

import base64

import FreeCADGui as Gui
from PySide import QtCore, QtWidgets

ICON_SIZE = 64

GROUPS = (
    ("Sketch", (
        "PartDesign_Body", "PartDesign_NewSketch", "Sketcher_EditSketch",
        "Sketcher_CreatePolyline", "Sketcher_CreateLine", "Sketcher_CreateRectangle",
        "Sketcher_CreateCircle", "Sketcher_CreateArc", "Sketcher_CreateSlot",
        "Sketcher_Dimension", "Sketcher_ConstrainCoincidentUnified",
        "Sketcher_ConstrainHorVer", "Sketcher_ConstrainEqual", "Sketcher_ConstrainTangent",
        "Sketcher_Trimming", "Sketcher_ToggleConstruction", "Sketcher_LeaveSketch",
    )),
    ("Add", (
        "PartDesign_Pad", "PartDesign_Revolution", "PartDesign_AdditiveLoft",
        "PartDesign_AdditivePipe", "PartDesign_AdditiveHelix", "PartDesign_Boolean",
    )),
    ("Cut", (
        "PartDesign_Pocket", "PartDesign_Hole", "PartDesign_Groove",
        "PartDesign_SubtractiveLoft", "PartDesign_SubtractivePipe",
        "PartDesign_SubtractiveHelix",
    )),
    ("Modify", (
        "PartDesign_Fillet", "PartDesign_Chamfer", "PartDesign_Draft",
        "PartDesign_Thickness", "PartDesign_Mirrored", "PartDesign_LinearPattern",
        "PartDesign_PolarPattern", "PartDesign_MultiTransform", "Std_Edit", "Std_Delete",
    )),
    ("File", (
        "Std_New", "Std_Open", "Std_Save", "Std_SaveAs", "Std_Export", "Std_Refresh",
        "Std_Measure", "Std_ToggleVisibility",
    )),
)  # fmt: skip

# Always reachable, whatever group is open.
FIXED = ("Std_Undo", "Std_Redo")

ALLOWED = frozenset(FIXED).union(*(names for _title, names in GROUPS))


def _text(value):
    return value.replace("&", "").replace("…", "").strip()


def _icon(pixmap):
    icon = Gui.getIcon(pixmap) if pixmap else None
    if icon is None or icon.isNull():
        return ""
    data = QtCore.QByteArray()
    buffer = QtCore.QBuffer(data)
    buffer.open(QtCore.QIODevice.WriteOnly)
    icon.pixmap(QtCore.QSize(ICON_SIZE, ICON_SIZE), 1.0).save(buffer, "PNG")
    return base64.b64encode(bytes(data)).decode()


def load_workbenches():
    """Commands exist only after their workbench has been opened once."""
    current = Gui.activeWorkbench().name()
    for name in ("SketcherWorkbench", "PartDesignWorkbench"):
        Gui.activateWorkbench(name)
    if current not in ("NoneWorkbench", "StartWorkbench", "PartDesignWorkbench"):
        Gui.activateWorkbench(current)


def _describe(name):
    command = Gui.Command.get(name)
    if command is None:
        return None
    info = command.getInfo()
    return {
        "name": name,
        "label": _text(info["menuText"]),
        "tip": _text(info["toolTip"]),
        "icon": _icon(info["pixmap"]),
    }


def catalog():
    groups = [
        {"title": title, "commands": [c for c in map(_describe, names) if c]}
        for title, names in GROUPS
    ]
    return {"t": "toolbar", "groups": groups, "fixed": [c for c in map(_describe, FIXED) if c]}


def enabled():
    if QtWidgets.QApplication.activeModalWidget() is not None:
        return []
    result = []
    for name in sorted(ALLOWED):
        command = Gui.Command.get(name)
        if command is not None and command.isActive():
            result.append(name)
    return result


def run(name):
    if name in enabled():
        Gui.runCommand(name)
