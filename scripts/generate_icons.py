#!/usr/bin/env python3
"""Write simple PNG icons (no Pillow)."""

from __future__ import annotations

import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "extension" / "icons"


def png_rgba(size: int, rgba: bytes) -> bytes:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    raw = b"".join(b"\x00" + rgba[y * size * 4 : (y + 1) * size * 4] for y in range(size))
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")


def pixel(size: int, x: int, y: int) -> tuple[int, int, int, int]:
    cx, cy = (size - 1) / 2, (size - 1) / 2
    dx, dy = x - cx, y - cy
    r = (dx * dx + dy * dy) ** 0.5
    outer = size * 0.46
    ring = size * 0.32
    core = size * 0.12
    navy = (11, 39, 68, 255)
    gold = (196, 163, 90, 255)
    white = (232, 238, 248, 255)
    if r > outer:
        return navy
    if r > ring:
        return gold
    if r < core:
        return white
    return navy


def main() -> None:
    ROOT.mkdir(parents=True, exist_ok=True)
    for size in (16, 32, 48, 128):
        buf = bytearray()
        for y in range(size):
            for x in range(size):
                buf.extend(pixel(size, x, y))
        (ROOT / f"icon{size}.png").write_bytes(png_rgba(size, bytes(buf)))


if __name__ == "__main__":
    main()
