#!/usr/bin/env python3
"""Open the xHP adapter's raw port for this site.

Chrome cannot open that port itself. On the computer that has joined the
adapter Wi-Fi, run:

    python3 xhp-bridge.py

Then press Connect xHP Wi-Fi. Leave this window open while you use the car.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import hashlib
import socket
import struct
import sys

GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
LISTEN = ("127.0.0.1", 8770)
MAX_PAYLOAD = 1024 * 1024  # 1 MiB


def accept_key(request: bytes):
    key = ""
    upgrade = False
    for line in request.decode("latin1", "replace").split("\r\n"):
        lower = line.lower()
        if lower.startswith("sec-websocket-key:"):
            key = line.split(":", 1)[1].strip()
        elif lower.startswith("upgrade:") and "websocket" in lower:
            upgrade = True
    if not key or not upgrade:
        return None
    digest = hashlib.sha1((key + GUID).encode()).digest()
    accept = base64.b64encode(digest).decode()
    return (
        "HTTP/1.1 101 Switching Protocols\r\n"
        "Upgrade: websocket\r\n"
        "Connection: Upgrade\r\n"
        f"Sec-WebSocket-Accept: {accept}\r\n\r\n"
    ).encode()


def frame(data: bytes, opcode: int) -> bytes:
    length = len(data)
    if length < 126:
        head = bytes([0x80 | opcode, length])
    elif length < 65536:
        head = bytes([0x80 | opcode, 126]) + struct.pack("!H", length)
    else:
        head = bytes([0x80 | opcode, 127]) + struct.pack("!Q", length)
    return head + data


async def read_frame(reader: asyncio.StreamReader):
    first, second = await reader.readexactly(2)
    fin = (first & 0x80) != 0
    opcode = first & 0x0F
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
    payload = bytes(byte ^ mask[index % 4] for index, byte in enumerate(payload))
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


busy = asyncio.Lock()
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


async def handle(reader: asyncio.StreamReader, writer: asyncio.StreamWriter, targets) -> None:
    global worked, told_wifi
    tcp_writer = None
    try:
        request = await reader.readuntil(b"\r\n\r\n")
        response = accept_key(request)
        if response is None:
            writer.write(b"HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n")
            await writer.drain()
            return
        writer.write(response)
        await writer.drain()
        async with busy:
            order = sorted(targets, key=lambda item: 0 if item[1] == worked else 1)
            tcp_reader = None
            for host, port in order:
                if port in closed_ports:
                    continue
                try:
                    tcp_reader, tcp_writer = await asyncio.wait_for(asyncio.open_connection(host, port), 3)
                    enable_keepalive(tcp_writer)
                    worked = port
                    told_wifi = False
                    print("Adapter open at {}:{}".format(host, port))
                    break
                except ConnectionRefusedError:
                    closed_ports.add(port)
                    print("Port {} is closed on this adapter. It will not be tried again.".format(port))
                    tcp_reader = None
                    tcp_writer = None
                except OSError as err:
                    tcp_reader = None
                    tcp_writer = None
                    if unreachable(err):
                        if not told_wifi:
                            told_wifi = True
                            print("Windows left the adapter Wi-Fi because that network has no internet.")
                            print("Turn off Connect automatically on your home Wi-Fi, join the adapter again, and press Connect.")
                            print("Leave the scanner plugged in.")
                    else:
                        print("No adapter at {}:{} ({})".format(host, port, err))
            if tcp_reader is None or tcp_writer is None:
                writer.write(frame(b"The adapter port did not answer. Join its Wi-Fi and leave this running.", 1))
                await writer.drain()
                return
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
    except (asyncio.IncompleteReadError, ConnectionError, OSError, ValueError):
        pass
    finally:
        if tcp_writer is not None:
            tcp_writer.close()
        writer.close()
        try:
            await writer.wait_closed()
        except OSError:
            pass


async def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="192.168.4.1")
    parser.add_argument("--ports", default="23,35000")
    args = parser.parse_args()
    targets = [(args.host, int(port)) for port in args.ports.split(",") if port]
    try:
        server = await asyncio.start_server(lambda r, w: handle(r, w, targets), LISTEN[0], LISTEN[1])
    except OSError as err:
        if getattr(err, "errno", None) in (98, 48, 10048) or getattr(err, "winerror", None) == 10048:
            print(
                "Port {}:{} is already in use. Close the other bridge and try again.".format(LISTEN[0], LISTEN[1]),
                file=sys.stderr,
            )
            raise SystemExit(2)
        print("Could not listen on {}:{} ({})".format(LISTEN[0], LISTEN[1], err), file=sys.stderr)
        raise SystemExit(2)
    print("Bridge on {}:{}. Press Connect xHP Wi-Fi in Chrome. Ctrl+C to stop.".format(LISTEN[0], LISTEN[1]))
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
