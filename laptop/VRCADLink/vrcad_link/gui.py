# SPDX-License-Identifier: LGPL-2.1-or-later
"""The "Connect headset" command and its small window."""

import FreeCAD as App
import FreeCADGui as Gui
from PySide import QtCore, QtWidgets

_server = None
_panel = None


class Panel(QtWidgets.QDialog):
    def __init__(self, server, parent):
        super().__init__(parent)
        self.server = server
        self.setWindowTitle("VR CAD Link")
        self.status = QtWidgets.QLabel()
        self.code = QtWidgets.QLabel()
        self.code.setStyleSheet("font-size: 36pt; font-weight: bold;")
        self.address = QtWidgets.QLabel()
        for label in (self.status, self.code, self.address):
            label.setAlignment(QtCore.Qt.AlignCenter)
        stop = QtWidgets.QPushButton("Turn off")
        stop.clicked.connect(turn_off)
        layout = QtWidgets.QVBoxLayout(self)
        for widget in (self.status, self.code, self.address, stop):
            layout.addWidget(widget)
        server.status_changed.connect(self.refresh)
        self.refresh()

    def refresh(self):
        if self.server.connected:
            self.status.setText("A headset is connected.")
            self.code.hide()
            self.address.hide()
            self.hide()
            return
        self.status.setText("Open VR CAD on the headset and enter this code:")
        self.code.setText(self.server.code)
        self.code.show()
        places = " or ".join(self.server.addresses()) or "no network found"
        self.address.setText(f"This laptop: {places}")
        self.address.show()


def turn_on():
    global _server, _panel
    from .server import LinkServer

    if _server is None:
        server = LinkServer(Gui.getMainWindow())
        try:
            server.start()
        except OSError as error:
            App.Console.PrintError(f"VR CAD Link could not start: {error}\n")
            QtWidgets.QMessageBox.warning(Gui.getMainWindow(), "VR CAD Link", str(error))
            return
        _server = server
        _panel = Panel(server, Gui.getMainWindow())
    _panel.show()


def turn_off():
    global _server, _panel
    if _server is not None:
        _server.stop()
        _server.deleteLater()
        _panel.close()
        _panel.deleteLater()
        _server = _panel = None


class ToggleLink:
    def GetResources(self):
        return {
            "MenuText": "Connect headset",
            "ToolTip": "Show FreeCAD and this model in VR CAD on a Meta Quest",
            "Pixmap": "Std_ViewIvStereoRedGreen",
        }

    def IsActive(self):
        return True

    def Activated(self):
        turn_on()


class _Everywhere:
    """Puts the command in the Tools menu of every workbench."""

    def modifyMenuBar(self):
        return [{"insert": "VRCAD_ToggleLink", "menuItem": "Std_DlgCustomize"}]


def register():
    Gui.addCommand("VRCAD_ToggleLink", ToggleLink())
    Gui.addWorkbenchManipulator(_Everywhere())
