# SPDX-License-Identifier: LGPL-2.1-or-later
"""Wire format shared with the headset app (quest/scripts/protocol.gd).

Every message is: u32 length of what follows, u8 kind, payload. Little endian.
"""

import hashlib
import hmac
import json
import struct

VERSION = 1
TCP_PORT = 47810
UDP_PORT = 47811
DISCOVERY_QUERY = b"VRCAD?1"

JSON = 1
FRAME = 2
MESH = 3

# The headset only ever sends small JSON messages.
MAX_INBOUND = 64 * 1024


class ProtocolError(Exception):
    pass


def pack(kind, payload):
    return struct.pack("<IB", len(payload) + 1, kind) + payload


def pack_json(message):
    return pack(JSON, json.dumps(message, separators=(",", ":")).encode())


def pack_frame(seq, width, height, jpeg):
    return pack(FRAME, struct.pack("<IHH", seq, width, height) + jpeg)


def pack_mesh(header, *blobs):
    """`header` is JSON, padded so that the float data after it is aligned."""
    text = json.dumps(header, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    return pack(MESH, struct.pack("<I", len(text)) + text + b"".join(blobs))


class Reader:
    """Splits a byte stream into (kind, payload) messages."""

    def __init__(self, limit=MAX_INBOUND):
        self._buffer = bytearray()
        self._limit = limit

    def feed(self, data):
        self._buffer += data
        messages = []
        while len(self._buffer) >= 4:
            (length,) = struct.unpack_from("<I", self._buffer)
            if not 1 <= length <= self._limit:
                raise ProtocolError(f"bad message length {length}")
            if len(self._buffer) < 4 + length:
                break
            messages.append((self._buffer[4], bytes(self._buffer[5 : 4 + length])))
            del self._buffer[: 4 + length]
        return messages


def decode_json(payload):
    try:
        message = json.loads(payload)
    except ValueError as error:
        raise ProtocolError("bad JSON") from error
    if not isinstance(message, dict) or not isinstance(message.get("t"), str):
        raise ProtocolError("message has no type")
    return message


def proof(code, nonce):
    """What the headset sends to show that its user typed the pairing code."""
    return hmac.new(code.encode(), nonce.encode(), hashlib.sha256).hexdigest()


def proof_matches(code, nonce, answer):
    return isinstance(answer, str) and hmac.compare_digest(
        proof(code, nonce).encode(), answer.encode()
    )
