#!/usr/bin/env python3
"""Open the xHP adapter's raw port for this site (or any allowed Origin).

Chrome cannot open that port itself. On the computer that has joined the
adapter Wi-Fi, run:

    python3 xhp-bridge.py

Then press Connect xHP Wi-Fi. Leave this window open while you use the car.

Origin policy (default): allow requests with no Origin (CLI tools), or whose
Origin host is localhost / 127.0.0.1 / [::1] (any port, http or https), or that
match an --allow-origin entry. Everything else gets HTTP 403. Use
--allow-any-origin only when you intentionally trust every page.

Busy sessions: a live TCP adapter link is never evicted. A newcomer waits up to
~1.5 s for it to leave, then is rejected with a text frame + close frame.

Listen address defaults to 127.0.0.1:8770; override with --listen-host /
--listen-port (or XHP_BRIDGE_HOST / XHP_BRIDGE_PORT).
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import hashlib
import os
import socket
import struct
import sys

GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
MAX_PAYLOAD = 1024 * 1024  # 1 MiB
BUSY_GRACE_S = 1.5
BUSY_MESSAGE = b"The adapter is already in use by another connection."
LOCAL_HOSTS = {"localhost", "127.0.0.1", "[::1]", "::1"}


def accept_key(request: bytes):
    key = ""
    upgrade = False
    origin = None  # type: ignore[var-annotated]
    for line in request.decode("latin1", "replace").split("\r\n"):
        lower = line.lower()
        if lower.startswith("sec-websocket-key:"):
            key = line.split(":", 1)[1].strip()
        elif lower.startswith("upgrade:") and "websocket" in lower:
            upgrade = True
        elif lower.startswith("origin:"):
            origin = line.split(":", 1)[1].strip()
    if not key or not upgrade:
        return None, origin
    digest = hashlib.sha1((key + GUID).encode()).digest()
    accept = base64.b64encode(digest).decode()
    response = (
        "HTTP/1.1 101 Switching Protocols\r\n"
        "Upgrade: websocket\r\n"
        "Connection: Upgrade\r\n"
        "Sec-WebSocket-Accept: {}\r\n\r\n".format(accept)
    ).encode()
    return response, origin


def frame(data: bytes, opcode: int) -> bytes:
    length = len(data)
    if length < 126:
        head = bytes([0x80 | opcode, length])
    elif length < 65536:
        head = bytes([0x80 | opcode, 126]) + struct.pack("!H", length)
    else:
        head = bytes([0x80 | opcode, 127]) + struct.pack("!Q", length)
    return head + data


def unmask_payload(payload: bytes, mask: bytes) -> bytes:
    """XOR-unmask; int.from_bytes over the whole payload (any length, including empty)."""
    n = len(payload)
    if n == 0:
        return b""
    full_mask = (mask * ((n + 3) // 4))[:n]
    return (int.from_bytes(payload, "big") ^ int.from_bytes(full_mask, "big")).to_bytes(n, "big")


def origin_host(origin: str):
    # Minimal parse: scheme://host[:port]
    try:
        if "://" not in origin:
            return None
        rest = origin.split("://", 1)[1]
        hostport = rest.split("/", 1)[0]
        if hostport.startswith("["):
            end = hostport.find("]")
            if end < 0:
                return None
            return hostport[: end + 1].lower()
        return hostport.split(":", 1)[0].lower()
    except Exception:
        return None


def origin_allowed(origin, allow_any, allow_origins):
    if allow_any:
        return True
    if origin is None or origin == "":
        # CLI / non-browser clients often omit Origin.
        return True
    if origin in allow_origins:
        return True
    host = origin_host(origin)
    if host is not None and host in LOCAL_HOSTS:
        return True
    return False


async def read_frame(reader: asyncio.StreamReader):
    first, second = await reader.readexactly(2)
    fin = (first & 0x80) != 0
    rsv = first & 0x70
    opcode = first & 0x0F
    if rsv != 0:
        raise ValueError("RSV bits must be clear")
    if (3 <= opcode <= 7) or (0xB <= opcode <= 0xF):
        raise ValueError("unknown opcode")
    masked = (second & 0x80) != 0
    length = second & 0x7F
    if length == 126:
        length = struct.unpack("!H", await reader.readexactly(2))[0]
    elif length == 127:
        raw = await reader.readexactly(8)
        high, low = struct.unpack("!II", raw)
        if high != 0 or low > MAX_PAYLOAD:
            raise ValueError("payload too large")
        length = low
    if length > MAX_PAYLOAD:
        raise ValueError("payload too large")
    if not masked:
        raise ValueError("unmasked client frame")
    mask = await reader.readexactly(4)
    payload = await reader.readexactly(length) if length else b""
    payload = unmask_payload(payload, mask)
    return opcode, fin, payload


async def pipe_tcp(tcp: asyncio.StreamReader, web: asyncio.StreamWriter) -> None:
    while True:
        data = await tcp.read(4096)
        if not data:
            return
        web.write(frame(data, 2))
        await web.drain()


async def pipe_web(web_reader: asyncio.StreamReader, web_writer: asyncio.StreamWriter, tcp: asyncio.StreamWriter) -> None:
    pending_opcode = None
    parts = []
    total = 0
    while True:
        opcode, fin, payload = await read_frame(web_reader)
        if opcode in (0x8, 0x9, 0xA):
            if not fin:
                raise ValueError("fragmented control frame")
            if opcode == 0x8:
                try:
                    web_writer.write(frame(payload, 0x8))
                    await web_writer.drain()
                except (ConnectionError, OSError):
                    pass
                return
            if opcode == 0x9:
                web_writer.write(frame(payload, 0xA))
                await web_writer.drain()
            continue
        if opcode == 0x0:
            if pending_opcode is None:
                raise ValueError("unexpected continuation")
            total += len(payload)
            if total > MAX_PAYLOAD:
                raise ValueError("payload too large")
            parts.append(payload)
            if fin:
                data = b"".join(parts)
                pending_opcode = None
                parts = []
                total = 0
                if data:
                    tcp.write(data)
                    await tcp.drain()
            continue
        if opcode in (0x1, 0x2):
            if pending_opcode is not None:
                raise ValueError("new message before prior finished")
            if fin:
                if payload:
                    tcp.write(payload)
                    await tcp.drain()
            else:
                pending_opcode = opcode
                parts = [payload]
                total = len(payload)
                if total > MAX_PAYLOAD:
                    raise ValueError("payload too large")
            continue
        raise ValueError("unknown opcode")


class BridgeState:
    def __init__(self):
        self.active = None  # type: ignore[var-annotated]
        self.lock = asyncio.Lock()


worked = None  # type: ignore[var-annotated]
closed_ports = set()  # type: ignore[var-annotated]
told_wifi = False


def unreachable(err: OSError) -> bool:
    win = getattr(err, "winerror", None)
    return win in (1231, 1232) or err.errno in (51, 64, 65, 101, 113)


def enable_keepalive(tcp_writer: asyncio.StreamWriter) -> None:
    sock = tcp_writer.get_extra_info("socket")
    if sock is None:
        return
    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)
    except OSError:
        pass
    try:
        sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    except OSError:
        pass


def session_busy(state: BridgeState) -> bool:
    sess = state.active
    if sess is None:
        return False
    return bool(sess.get("tcp_writer") is not None and not sess.get("done"))


async def reject_busy(writer: asyncio.StreamWriter) -> None:
    try:
        writer.write(frame(BUSY_MESSAGE, 1))
        writer.write(frame(b"", 0x8))
        await writer.drain()
    except (ConnectionError, OSError):
        pass


async def open_adapter(targets):
    global worked, told_wifi
    order = sorted(targets, key=lambda item: 0 if item[1] == worked else 1)
    for host, port in order:
        if port in closed_ports:
            continue
        try:
            tcp_reader, tcp_writer = await asyncio.wait_for(asyncio.open_connection(host, port), 3)
            enable_keepalive(tcp_writer)
            worked = port
            told_wifi = False
            print("Adapter open at {}:{}".format(host, port))
            return tcp_reader, tcp_writer
        except ConnectionRefusedError:
            closed_ports.add(port)
            print("Port {} is closed on this adapter. It will not be tried again.".format(port))
        except OSError as err:
            if unreachable(err):
                if not told_wifi:
                    told_wifi = True
                    print("Windows left the adapter Wi-Fi because that network has no internet.")
                    print("Turn off Connect automatically on your home Wi-Fi, join the adapter again, and press Connect.")
                    print("Leave the scanner plugged in.")
            else:
                print("No adapter at {}:{} ({})".format(host, port, err))
    return None, None


async def handle(reader, writer, targets, state: BridgeState, allow_any, allow_origins) -> None:
    tcp_writer = None
    session = {"tcp_writer": None, "done": False}
    try:
        request = await reader.readuntil(b"\r\n\r\n")
        response, origin = accept_key(request)
        if response is None:
            writer.write(b"HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n")
            await writer.drain()
            return

        if not origin_allowed(origin, allow_any, allow_origins):
            shown = origin or "(missing)"
            print(
                "Blocked page {}. If it is yours, run: python xhp-bridge.py --allow-origin {}".format(
                    shown, shown if origin else "https://your-origin"
                )
            )
            writer.write(b"HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n")
            await writer.drain()
            return

        writer.write(response)
        await writer.drain()

        # If a live TCP session exists, wait briefly then reject without touching it.
        if session_busy(state):
            loop = asyncio.get_running_loop()
            deadline = loop.time() + BUSY_GRACE_S
            while session_busy(state) and loop.time() < deadline:
                await asyncio.sleep(0.05)
            if session_busy(state):
                await reject_busy(writer)
                return

        # Replace a same-policy session that has no TCP link yet (still opening).
        async with state.lock:
            if session_busy(state):
                await reject_busy(writer)
                return
            prev = state.active
            if prev is not None and not prev.get("done") and prev.get("tcp_writer") is None:
                prev["done"] = True
            state.active = session

        tcp_reader, tcp_writer = await open_adapter(targets)
        if session.get("done"):
            if tcp_writer is not None:
                tcp_writer.close()
            return
        if tcp_reader is None or tcp_writer is None:
            writer.write(frame(b"The adapter port did not answer. Join its Wi-Fi and leave this running.", 1))
            await writer.drain()
            return

        session["tcp_writer"] = tcp_writer
        writer.write(frame(b"ok", 1))
        await writer.drain()
        done, pending = await asyncio.wait(
            {
                asyncio.create_task(pipe_tcp(tcp_reader, writer)),
                asyncio.create_task(pipe_web(reader, writer, tcp_writer)),
            },
            return_when=asyncio.FIRST_COMPLETED,
        )
        for task in pending:
            task.cancel()
        for task in done:
            task.cancel()
        tcp_writer.close()
        try:
            await tcp_writer.wait_closed()
        except OSError:
            pass
        tcp_writer = None
        session["tcp_writer"] = None
    except (asyncio.IncompleteReadError, ConnectionError, OSError, ValueError):
        pass
    finally:
        session["done"] = True
        session["tcp_writer"] = None
        if state.active is session:
            state.active = None
        if tcp_writer is not None:
            tcp_writer.close()
        writer.close()
        try:
            await writer.wait_closed()
        except OSError:
            pass


async def main() -> None:
    parser = argparse.ArgumentParser(description="xHP Wi-Fi adapter WebSocket bridge")
    parser.add_argument("--host", default="192.168.4.1")
    parser.add_argument("--ports", default="23,35000")
    parser.add_argument(
        "--listen-host",
        default=os.environ.get("XHP_BRIDGE_HOST", "127.0.0.1"),
        help="Bridge listen host (default 127.0.0.1; or XHP_BRIDGE_HOST)",
    )
    parser.add_argument(
        "--listen-port",
        type=int,
        default=int(os.environ.get("XHP_BRIDGE_PORT", "8770")),
        help="Bridge listen port (default 8770; or XHP_BRIDGE_PORT)",
    )
    parser.add_argument(
        "--allow-origin",
        action="append",
        default=[],
        metavar="ORIGIN",
        help="Allow this Origin (repeatable). Also see --allow-any-origin.",
    )
    parser.add_argument(
        "--allow-any-origin",
        action="store_true",
        help="Allow every Origin (insecure; for local debugging only).",
    )
    args = parser.parse_args()
    targets = [(args.host, int(port)) for port in args.ports.split(",") if port]
    allow_origins = set(args.allow_origin or [])
    state = BridgeState()
    listen = (args.listen_host, args.listen_port)
    try:
        server = await asyncio.start_server(
            lambda r, w: handle(r, w, targets, state, args.allow_any_origin, allow_origins),
            listen[0],
            listen[1],
        )
    except OSError as err:
        if getattr(err, "errno", None) in (98, 48, 10048) or getattr(err, "winerror", None) == 10048:
            print(
                "Port {}:{} is already in use. Close the other bridge and try again.".format(listen[0], listen[1]),
                file=sys.stderr,
            )
            raise SystemExit(2)
        print("Could not listen on {}:{} ({})".format(listen[0], listen[1], err), file=sys.stderr)
        raise SystemExit(2)
    print("Bridge on {}:{}. Press Connect xHP Wi-Fi in Chrome. Ctrl+C to stop.".format(listen[0], listen[1]), flush=True)
    try:
        async with server:
            await server.serve_forever()
    except asyncio.CancelledError:
        pass


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\nBridge stopped.")
        raise SystemExit(0)
