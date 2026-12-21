# SPDX-License-Identifier: LGPL-2.1-or-later
"""Pictures of the FreeCAD window.

Only FreeCAD's own widgets are drawn, never the desktop. That keeps other apps
private, works while FreeCAD is covered, and needs no screen recording
permission on macOS or Wayland.
"""

import zlib

from PySide import QtCore, QtGui, QtWidgets

MAX_WIDTH = 1920
QUALITY = 80


def windows(main):
    """FreeCAD's visible windows, bottom first."""

    def layer(widget):
        kind = widget.windowType()
        if kind == QtCore.Qt.ToolTip:
            return 3
        if kind == QtCore.Qt.Popup:
            return 2
        return 1 if widget.isModal() else 0

    others = [
        w
        for w in QtWidgets.QApplication.topLevelWidgets()
        if w is not main
        and w.isVisible()
        and not w.testAttribute(QtCore.Qt.WA_DontShowOnScreen)
        and w.windowType() != QtCore.Qt.Desktop
    ]
    popup = QtWidgets.QApplication.activePopupWidget()
    # sorted() is stable, so windows on one layer keep Qt's order.
    return [main] + sorted(others, key=lambda w: (layer(w), w is popup))


def origin(main):
    return main.mapToGlobal(QtCore.QPoint(0, 0))


def pull_dialogs_inside(main):
    """A dialog outside the main window would be cut off in the headset."""
    area = QtCore.QRect(origin(main), main.size())
    for window in windows(main)[1:]:
        if window.windowType() in (QtCore.Qt.Popup, QtCore.Qt.ToolTip):
            continue
        frame = window.frameGeometry()
        if area.contains(frame):
            continue
        x = max(area.left(), min(frame.x(), area.right() - frame.width()))
        y = max(area.top(), min(frame.y(), area.bottom() - frame.height()))
        if (x, y) != (frame.x(), frame.y()):
            window.move(x, y)


class Capture:
    def __init__(self, main):
        self.main = main
        self._last = None

    def reset(self):
        self._last = None

    def image(self):
        base = origin(self.main)
        picture = self.main.grab()
        ratio = picture.devicePixelRatio()
        painter = QtGui.QPainter(picture)
        for window in windows(self.main)[1:]:
            painter.drawPixmap(window.mapToGlobal(QtCore.QPoint(0, 0)) - base, window.grab())
        painter.end()
        image = picture.toImage()
        image.setDevicePixelRatio(1)
        if image.width() > MAX_WIDTH:
            image = image.scaledToWidth(MAX_WIDTH, QtCore.Qt.SmoothTransformation)
        return image.convertToFormat(QtGui.QImage.Format_RGB32), ratio

    def changed_jpeg(self):
        """(width, height, jpeg), or None when nothing moved since last time."""
        image, _ratio = self.image()
        digest = (image.width(), image.height(), zlib.crc32(image.constBits()))
        if digest == self._last:
            return None
        self._last = digest
        data = QtCore.QByteArray()
        buffer = QtCore.QBuffer(data)
        buffer.open(QtCore.QIODevice.WriteOnly)
        image.save(buffer, "JPG", QUALITY)
        return image.width(), image.height(), bytes(data)
