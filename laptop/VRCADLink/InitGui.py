# SPDX-License-Identifier: LGPL-2.1-or-later
import FreeCADGui as Gui


class VRCADLinkWorkbench(Gui.Workbench):
    MenuText = "VR CAD Link"
    ToolTip = "Work on this model in a Meta Quest headset"

    def Initialize(self):
        self.appendMenu("VR CAD", ["VRCAD_ToggleLink"])
        self.appendToolbar("VR CAD", ["VRCAD_ToggleLink"])

    def GetClassName(self):
        return "Gui::PythonWorkbench"


def _register():
    from vrcad_link import gui

    gui.register()


_register()
Gui.addWorkbench(VRCADLinkWorkbench())
