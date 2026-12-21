# SPDX-License-Identifier: LGPL-2.1-or-later
"""Turns headset pointer and keyboard input into Qt events for FreeCAD.

The events go to FreeCAD's widgets directly and never to the operating system,
so a headset can use FreeCAD but nothing else on the laptop.
"""

import time

from PySide import QtCore, QtGui, QtWidgets

from . import capture

Qt = QtCore.Qt

BUTTONS = {"left": Qt.LeftButton, "right": Qt.RightButton, "middle": Qt.MiddleButton}
KEYS = {
    "Enter": (Qt.Key_Return, "\r"),
    "Escape": (Qt.Key_Escape, ""),
    "Tab": (Qt.Key_Tab, "\t"),
    "Backspace": (Qt.Key_Backspace, "\b"),
    "Delete": (Qt.Key_Delete, ""),
    "Left": (Qt.Key_Left, ""),
    "Right": (Qt.Key_Right, ""),
    "Up": (Qt.Key_Up, ""),
    "Down": (Qt.Key_Down, ""),
    "Home": (Qt.Key_Home, ""),
    "End": (Qt.Key_End, ""),
}
TEXT_WIDGETS = (
    QtWidgets.QLineEdit,
    QtWidgets.QAbstractSpinBox,
    QtWidgets.QTextEdit,
    QtWidgets.QPlainTextEdit,
)


def _alive(widget):
    try:
        return widget is not None and widget.isVisible()
    except RuntimeError:  # Qt deleted the widget
        return False


class RemoteInput:
    def __init__(self, main):
        self.main = main
        self._pressed = None  # gets every event until the button is released
        self._button = Qt.NoButton
        self._hover = None
        self._window = main
        self._last_click = (0.0, None, Qt.NoButton)

    def _target(self, spot):
        popup = QtWidgets.QApplication.activePopupWidget()
        modal = QtWidgets.QApplication.activeModalWidget()
        for window in reversed(capture.windows(self.main)):
            if window.windowType() == Qt.ToolTip:
                continue
            if not window.rect().contains(window.mapFromGlobal(spot)):
                continue
            if popup is None and modal is not None and window is not modal:
                return None  # blocked by the dialog, as on the laptop itself
            return window.childAt(window.mapFromGlobal(spot)) or window
        return popup  # a press outside a menu closes it

    def _send(self, widget, kind, spot, button, buttons):
        event = QtGui.QMouseEvent(
            kind,
            QtCore.QPointF(widget.mapFromGlobal(spot)),
            QtCore.QPointF(spot),
            button,
            buttons,
            Qt.NoModifier,
        )
        QtWidgets.QApplication.sendEvent(widget, event)

    def _set_hover(self, widget, spot):
        if widget is self._hover:
            return
        if _alive(self._hover):
            QtWidgets.QApplication.sendEvent(self._hover, QtCore.QEvent(QtCore.QEvent.Leave))
        self._hover = widget
        if widget is not None:
            local = QtCore.QPointF(widget.mapFromGlobal(spot))
            QtWidgets.QApplication.sendEvent(
                widget, QtGui.QEnterEvent(local, local, QtCore.QPointF(spot))
            )

    def pointer(self, action, x, y, button="left", steps=0.0):
        """`x` and `y` run from 0 to 1 across the FreeCAD window."""
        size = self.main.size()
        x, y = min(max(x, 0.0), 1.0), min(max(y, 0.0), 1.0)
        spot = capture.origin(self.main) + QtCore.QPoint(
            round(x * (size.width() - 1)), round(y * (size.height() - 1))
        )
        if not _alive(self._pressed):
            self._pressed, self._button = None, Qt.NoButton
        target = self._pressed or self._target(spot)
        if target is None:
            return
        if action == "move":
            self._set_hover(target, spot)
            self._send(target, QtCore.QEvent.MouseMove, spot, Qt.NoButton, self._button)
        elif action == "down" and self._pressed is None:
            self._press(target, spot, BUTTONS[button])
        elif action == "up" and self._pressed is not None:
            released, self._pressed, self._button = self._button, None, Qt.NoButton
            self._send(target, QtCore.QEvent.MouseButtonRelease, spot, released, Qt.NoButton)
        elif action == "wheel":
            event = QtGui.QWheelEvent(
                QtCore.QPointF(target.mapFromGlobal(spot)),
                QtCore.QPointF(spot),
                QtCore.QPoint(),
                QtCore.QPoint(0, round(120 * min(max(steps, -10.0), 10.0))),
                self._button,
                Qt.NoModifier,
                Qt.NoScrollPhase,
                False,
            )
            QtWidgets.QApplication.sendEvent(target, event)

    def _press(self, target, spot, button):
        # Remember the press first: a click can open a dialog that blocks here
        # while later events arrive.
        self._pressed, self._button = target, button
        self._window = target.window()
        if self._window.windowType() != Qt.Popup:
            self._window.activateWindow()
        focus = target
        while focus is not None and not focus.focusPolicy() & Qt.ClickFocus:
            focus = None if focus.isWindow() else focus.parentWidget()
        if focus is not None:
            focus.setFocus(Qt.MouseFocusReason)
        now = time.monotonic()
        when, widget, last = self._last_click
        interval = QtWidgets.QApplication.doubleClickInterval() / 1000
        double = widget is target and last == button and now - when < interval
        self._last_click = (0.0, None, Qt.NoButton) if double else (now, target, button)
        kind = QtCore.QEvent.MouseButtonDblClick if double else QtCore.QEvent.MouseButtonPress
        self._send(target, kind, spot, button, button)

    def release_all(self):
        """The headset went away: do not leave a button held down."""
        if _alive(self._pressed):
            spot = self._pressed.mapToGlobal(self._pressed.rect().center())
            self._send(
                self._pressed,
                QtCore.QEvent.MouseButtonRelease,
                spot,
                self._button,
                Qt.NoButton,
            )
        self._pressed, self._button, self._hover = None, Qt.NoButton, None

    def _focus(self):
        app = QtWidgets.QApplication
        popup, modal = app.activePopupWidget(), app.activeModalWidget()
        if popup is not None:
            return popup.focusWidget() or popup
        window = modal or (self._window if _alive(self._window) else self.main)
        return app.focusWidget() or window.focusWidget() or window

    def wants_text(self):
        widget = self._focus()
        return isinstance(widget, TEXT_WIDGETS) and widget.isEnabled()

    def key(self, name="", text=""):
        if name:
            code, text = KEYS[name]
            self._key(code, text)
            return
        for character in text[:256]:
            if character.isprintable():
                self._key(Qt.Key(0) if ord(character) > 126 else Qt.Key(ord(character.upper())), character)

    def _key(self, code, text):
        for kind in (QtCore.QEvent.KeyPress, QtCore.QEvent.KeyRelease):
            widget = self._focus()
            QtWidgets.QApplication.sendEvent(
                widget, QtGui.QKeyEvent(kind, code, Qt.NoModifier, text)
            )
