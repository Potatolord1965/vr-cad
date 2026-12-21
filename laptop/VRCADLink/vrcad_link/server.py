# SPDX-License-Identifier: LGPL-2.1-or-later
"""Serves one headset from FreeCAD's own event loop."""

import json
import secrets
import socket
import time

import FreeCAD as App
import FreeCADGui as Gui
from PySide import QtCore, QtNetwork

from . import commands, protocol
from .capture import Capture, pull_dialogs_inside
from .remote_input import KEYS, RemoteInput
from .scene import Scene, dimensions, set_dimension

FAST_MS = 60  # while the picture changes or the user points at it
SLOW_MS = 250  # while nothing happens
SETTLE_MS = 80  # wait for a burst of model changes to end
MAX_FAILURES = 5
HANDSHAKE_MS = 10_000
MAX_UNSENT = 8 * 1024 * 1024


def new_code():
    return f"{secrets.randbelow(10**6):06d}"


def number(message, key, default=None):
    value = message.get(key, default)
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value != value:
        raise protocol.ProtocolError(f"{key} is not a number")
    return float(value)


class LinkServer(QtCore.QObject):
    status_changed = QtCore.Signal()

    def __init__(self, main, tcp_port=protocol.TCP_PORT, udp_port=protocol.UDP_PORT):
        super().__init__(main)
        self.main = main
        self.code = new_code()
        self.connected = False
        self._ports = (tcp_port, udp_port)
        self._failures = 0
        self._socket = None
        self._capture = Capture(main)
        self._input = RemoteInput(main)
        self._scene = Scene()
        self._tcp = QtNetwork.QTcpServer(self)
        self._tcp.newConnection.connect(self._accept)
        self._udp = QtNetwork.QUdpSocket(self)
        self._udp.readyRead.connect(self._answer_discovery)
        self._frame_timer = QtCore.QTimer(self, singleShot=True)
        self._frame_timer.timeout.connect(self._send_frame)
        self._scene_timer = QtCore.QTimer(self, singleShot=True, interval=SETTLE_MS)
        self._scene_timer.timeout.connect(self._send_scene)
        self._handshake_timer = QtCore.QTimer(self, singleShot=True, interval=HANDSHAKE_MS)
        self._handshake_timer.timeout.connect(self._drop)
        self._observing = False
        self._native_dialogs = None
        self._clear()

    def _clear(self):
        self._reader = protocol.Reader()
        self._nonce = secrets.token_hex(16)
        self._seq = 0
        self._acked = 0
        self._busy_until = 0.0
        self._last_state = None
        self._sending_scene = False

    # Lifetime

    def start(self):
        tcp, udp = self._ports
        if not self._tcp.listen(QtNetwork.QHostAddress.AnyIPv4, tcp):
            raise OSError(self._tcp.errorString())
        # Without discovery the user can still type the address.
        self._udp.bind(QtNetwork.QHostAddress.AnyIPv4, udp)
        self._observe(True)

    def stop(self):
        self._observe(False)
        self._drop()
        self._tcp.close()
        self._udp.close()

    @property
    def port(self):
        return self._tcp.serverPort()

    def addresses(self):
        found = []
        for interface in QtNetwork.QNetworkInterface.allInterfaces():
            flags = interface.flags()
            if not flags & QtNetwork.QNetworkInterface.IsRunning:
                continue
            if flags & QtNetwork.QNetworkInterface.IsLoopBack:
                continue
            for entry in interface.addressEntries():
                if entry.ip().protocol() == QtNetwork.QAbstractSocket.IPv4Protocol:
                    found.append(entry.ip().toString())
        return found

    def _answer_discovery(self):
        while self._udp.hasPendingDatagrams():
            datagram = self._udp.receiveDatagram(64)
            if bytes(datagram.data()) == protocol.DISCOVERY_QUERY:
                answer = {"name": socket.gethostname(), "port": self.port}
                self._udp.writeDatagram(datagram.makeReply(json.dumps(answer).encode()))

    # Connection

    def _accept(self):
        while self._tcp.hasPendingConnections():
            client = self._tcp.nextPendingConnection()
            if self._socket is not None:
                client.write(protocol.pack_json({"t": "refused", "reason": "busy"}))
                client.disconnectFromHost()
                client.disconnected.connect(client.deleteLater)
                continue
            self._clear()
            self._socket = client
            client.setSocketOption(QtNetwork.QAbstractSocket.LowDelayOption, 1)
            client.readyRead.connect(self._read)
            client.disconnected.connect(self._drop)
            self._handshake_timer.start()
            self._send({"t": "hello", "version": protocol.VERSION, "nonce": self._nonce})

    def _drop(self):
        client, self._socket = self._socket, None
        if client is None:
            return
        self._handshake_timer.stop()
        self._frame_timer.stop()
        self._scene_timer.stop()
        client.readyRead.disconnect(self._read)
        client.disconnected.disconnect(self._drop)
        # Closes once everything written so far has left, such as a refusal.
        client.disconnected.connect(client.deleteLater)
        client.disconnectFromHost()
        if self.connected:
            self.connected = False
            self._input.release_all()
            self._use_native_dialogs(True)
        self.status_changed.emit()

    def _send(self, message):
        self._write(protocol.pack_json(message))

    def _write(self, data):
        if self._socket is not None:
            self._socket.write(data)

    def _read(self):
        try:
            for kind, payload in self._reader.feed(bytes(self._socket.readAll())):
                if kind != protocol.JSON:
                    raise protocol.ProtocolError("unexpected message kind")
                message = protocol.decode_json(payload)
                if self.connected:
                    self._handle(message)
                else:
                    self._authenticate(message)
                if self._socket is None:
                    return
        except protocol.ProtocolError as error:
            App.Console.PrintWarning(f"VR CAD Link: {error}, disconnecting\n")
            self._drop()

    def _authenticate(self, message):
        if message["t"] != "auth":
            raise protocol.ProtocolError("not paired")
        if message.get("version") != protocol.VERSION:
            self._send({"t": "refused", "reason": "version"})
            self._drop()
        elif protocol.proof_matches(self.code, self._nonce, message.get("proof")):
            self._failures = 0
            self._handshake_timer.stop()
            self._welcome()
        else:
            self._failures += 1
            if self._failures >= MAX_FAILURES:  # stop guessing
                self._failures = 0
                self.code = new_code()
            self._send({"t": "refused", "reason": "code"})
            self._drop()

    def _welcome(self):
        self.connected = True
        self._use_native_dialogs(False)
        commands.load_workbenches()
        self._scene.reset()
        self._capture.reset()
        self._send({"t": "welcome", "name": socket.gethostname()})
        self._send(commands.catalog())
        self._scene_timer.start()
        self._frame_timer.start(0)
        self.status_changed.emit()

    def _use_native_dialogs(self, allow):
        """The system's file dialogs are not Qt widgets, so a headset can't see them."""
        group = App.ParamGet("User parameter:BaseApp/Preferences/Dialog")
        if not allow:
            if self._native_dialogs is None:
                self._native_dialogs = group.GetBool("DontUseNativeDialog", False)
            group.SetBool("DontUseNativeDialog", True)
        elif self._native_dialogs is not None:
            group.SetBool("DontUseNativeDialog", self._native_dialogs)
            self._native_dialogs = None

    # From the headset

    def _handle(self, message):
        kind = message["t"]
        if kind == "ack":
            self._acked = int(number(message, "seq"))
            return
        # Run outside this handler: a command can open a dialog that blocks,
        # and the headset must still be able to click in it.
        action = {
            "pointer": self._on_pointer,
            "key": self._on_key,
            "command": self._on_command,
            "select": self._on_select,
            "dimension": self._on_dimension,
        }.get(kind)
        if action is None:
            raise protocol.ProtocolError(f"unknown message {kind!r}")
        call = action(message)
        QtCore.QTimer.singleShot(0, lambda: self._act(call))

    def _act(self, call):
        if not self.connected:
            return
        try:
            call()
        except Exception as error:
            App.Console.PrintError(f"VR CAD Link: {error}\n")
            self._send({"t": "error", "text": str(error)[:300]})
        self._busy_until = time.monotonic() + 1.0
        if self.connected and self._frame_timer.remainingTime() > FAST_MS:
            self._frame_timer.start(FAST_MS)

    def _on_pointer(self, message):
        action, button = message.get("action"), message.get("button", "left")
        if action not in ("move", "down", "up", "wheel") or button not in (
            "left", "right", "middle",
        ):  # fmt: skip
            raise protocol.ProtocolError("bad pointer message")
        x, y, steps = number(message, "x"), number(message, "y"), number(message, "steps", 0)
        return lambda: self._input.pointer(action, x, y, button, steps)

    def _on_key(self, message):
        name, text = message.get("key", ""), message.get("text", "")
        if not isinstance(text, str) or (name and name not in KEYS):
            raise protocol.ProtocolError("bad key message")
        return lambda: self._input.key(name, text)

    def _on_command(self, message):
        name = message.get("name")
        if name not in commands.ALLOWED:
            raise protocol.ProtocolError(f"command {name!r} is not on the toolbar")
        return lambda: commands.run(name)

    def _on_select(self, message):
        name, part = message.get("id", ""), message.get("part", "")
        add = message.get("add") is True
        if not isinstance(name, str) or not isinstance(part, str):
            raise protocol.ProtocolError("bad select message")
        return lambda: self._select(name, part, add)

    def _select(self, name, part, add):
        doc = Gui.ActiveDocument.Document if Gui.ActiveDocument else None
        obj = doc.getObject(name) if doc and name else None
        if not add:
            Gui.Selection.clearSelection()
        if obj is None:
            return
        # Name the object the way a click in FreeCAD's 3D view does, starting
        # from the outermost container: ("Part", "Body.Pad.Face3").
        from .scene import parents

        path = [p.Name for p in reversed(parents(obj))] + [obj.Name]
        sub = "".join(f"{step}." for step in path[1:]) + part
        if add and part and self._is_selected(obj, part):
            Gui.Selection.removeSelection(doc.Name, path[0], sub)
        else:
            Gui.Selection.addSelection(doc.Name, path[0], sub)

    @staticmethod
    def _is_selected(obj, part):
        return any(
            entry.Object == obj and part in entry.SubElementNames
            for entry in Gui.Selection.getSelectionEx()
        )

    def _on_dimension(self, message):
        name, prop, value = message.get("id"), message.get("prop"), number(message, "value")
        if not isinstance(name, str) or not isinstance(prop, str):
            raise protocol.ProtocolError("bad dimension message")

        def change():
            doc = App.ActiveDocument
            if doc and not set_dimension(doc, name, prop, value):
                raise ValueError(f"{prop} cannot be {value:g}")

        return change

    # To the headset

    def _send_frame(self):
        if not self.connected:
            return
        try:
            waiting = self._seq - self._acked
            if waiting < 2 and self._socket.bytesToWrite() < MAX_UNSENT:
                pull_dialogs_inside(self.main)
                changed = self._capture.changed_jpeg()
                if changed:
                    self._seq += 1
                    self._write(protocol.pack_frame(self._seq, *changed))
                    self._busy_until = time.monotonic() + 1.0
                self._send_state()
        finally:
            if self.connected:
                busy = time.monotonic() < self._busy_until
                self._frame_timer.start(FAST_MS if busy else SLOW_MS)

    def _send_state(self):
        selection, focus = [], None
        for entry in Gui.Selection.getSelectionEx():
            selection.append({"id": entry.ObjectName, "parts": list(entry.SubElementNames)})
            focus = entry.Object
        feature = None
        if focus is not None and len(selection) == 1:
            feature = {"id": focus.Name, "label": focus.Label, "dimensions": dimensions(focus)}
        state = {
            "t": "state",
            "document": App.ActiveDocument.Label if App.ActiveDocument else "",
            "selection": selection,
            "feature": feature,
            "enabled": commands.enabled(),
            "typing": self._input.wants_text(),
        }
        if state != self._last_state:
            self._last_state = state
            self._send(state)

    def _send_scene(self):
        if not self.connected or self._sending_scene:
            return
        self._sending_scene = True
        try:
            for data in self._scene.update(App.ActiveDocument):
                self._write(data)
            self._send({"t": "scene_done"})
        finally:
            self._sending_scene = False

    # FreeCAD calls these when a document changes

    def _observe(self, on):
        if on != self._observing:
            self._observing = on
            if on:
                App.addDocumentObserver(self)
                Gui.addDocumentObserver(self)
            else:
                App.removeDocumentObserver(self)
                Gui.removeDocumentObserver(self)

    def _model_changed(self):
        if self.connected:
            self._scene_timer.start()

    def slotChangedObject(self, _obj, prop):
        if prop in SCENE_PROPERTIES:
            self._model_changed()

    def slotRecomputedDocument(self, _doc):
        self._model_changed()

    def slotDeletedObject(self, _obj):
        self._model_changed()

    def slotActivateDocument(self, _doc):
        self._model_changed()

    def slotDeletedDocument(self, _doc):
        self._model_changed()


SCENE_PROPERTIES = frozenset(
    ("Shape", "Mesh", "Placement", "Visibility", "ShapeAppearance", "Transparency", "Label")
)
