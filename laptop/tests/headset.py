# SPDX-License-Identifier: LGPL-2.1-or-later
"""A stand-in for the headset app, used by the tests."""

import json
import socket
import struct
import time

from vrcad_link import protocol


class Headset:
    def __init__(self, port, code="123456"):
        self.socket = socket.create_connection(("127.0.0.1", port), timeout=20)
        self.reader = protocol.Reader(limit=64 * 1024 * 1024)
        self.waiting = []
        self.frame = None
        self.frames = 0
        self.meshes = {}
        self.state = {}
        self.errors = []
        hello = self.next("hello")
        self.send(t="auth", version=1, proof=protocol.proof(code, hello["nonce"]))

    def send(self, **message):
        self.socket.sendall(protocol.pack_json(message))

    def close(self):
        self.socket.close()

    def _pump(self, deadline):
        self.socket.settimeout(max(deadline - time.monotonic(), 0.01))
        data = self.socket.recv(1 << 20)
        if not data:
            raise ConnectionError("closed")
        for kind, payload in self.reader.feed(data):
            if kind == protocol.JSON:
                message = json.loads(payload)
                if message["t"] == "state":
                    self.state = message
                elif message["t"] == "error":
                    self.errors.append(message["text"])
                elif message["t"] == "remove":
                    self.meshes.pop(message["id"], None)
                self.waiting.append(message)
            elif kind == protocol.FRAME:
                seq, width, height = struct.unpack_from("<IHH", payload)
                self.frame = (width, height, payload[8:])
                self.frames += 1
                self.send(t="ack", seq=seq)
            else:
                (size,) = struct.unpack_from("<I", payload)
                header = json.loads(payload[4 : 4 + size])
                header["data"] = payload[4 + size :]
                self.meshes[header["id"]] = header

    def next(self, kind, timeout=20):
        deadline = time.monotonic() + timeout
        while True:
            for index, message in enumerate(self.waiting):
                if message["t"] == kind:
                    del self.waiting[: index + 1]
                    return message
            if time.monotonic() > deadline:
                raise TimeoutError(f"no {kind}")
            self._pump(deadline)

    def until(self, check, what, timeout=20):
        deadline = time.monotonic() + timeout
        while not check():
            if time.monotonic() > deadline:
                raise TimeoutError(f"{what}; state: {self.state}, errors: {self.errors}")
            try:
                self._pump(deadline)
            except TimeoutError:
                pass

    def settle(self, seconds=0.8):
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            try:
                self._pump(end)
            except TimeoutError:
                pass
