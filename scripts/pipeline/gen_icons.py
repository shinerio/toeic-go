"""Generate minimalist Warm Charcoal Monochrome PNG + ICO app icons using Python stdlib."""

import struct
import zlib
from pathlib import Path

OUT = Path(__file__).resolve().parents[2] / "src-tauri" / "icons"
OUT.mkdir(parents=True, exist_ok=True)


def make_rgba(size: int) -> bytes:
    bg = (20, 20, 19, 255)
    card = (34, 33, 30, 255)
    fg = (243, 242, 238, 255)
    accent = (52, 211, 153, 255)
    buf = bytearray(size * size * 4)
    r_pad = max(2, size // 10)
    corner = max(3, size // 5)

    for y in range(size):
        for x in range(size):
            # Rounded square check
            in_card = True
            if x < r_pad or x >= size - r_pad or y < r_pad or y >= size - r_pad:
                in_card = False
            else:
                cx = min(x - r_pad, size - 1 - r_pad - x)
                cy = min(y - r_pad, size - 1 - r_pad - y)
                if cx < corner and cy < corner:
                    dx = corner - cx
                    dy = corner - cy
                    if dx * dx + dy * dy > corner * corner:
                        in_card = False

            col = card if in_card else bg
            # Crisp geometric "T" letterform in center
            nx = x / size
            ny = y / size
            if 0.28 <= nx <= 0.72 and 0.28 <= ny <= 0.38:
                col = fg
            elif 0.44 <= nx <= 0.56 and 0.36 <= ny <= 0.72:
                col = fg
            # Subtle emerald dot at bottom-right of T
            elif (nx - 0.68) ** 2 + (ny - 0.68) ** 2 <= 0.045 ** 2:
                col = accent

            idx = (y * size + x) * 4
            buf[idx : idx + 4] = bytes(col)
    return bytes(buf)


def encode_png(size: int, rgba: bytes) -> bytes:
    def chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    raw = bytearray()
    stride = size * 4
    for y in range(size):
        raw.append(0)
        raw.extend(rgba[y * stride : (y + 1) * stride])

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        + chunk(b"IEND", b"")
    )


def write_ico(path: Path, png_map: dict[int, bytes]) -> None:
    sizes = sorted(png_map.keys())
    header = struct.pack("<HHH", 0, 1, len(sizes))
    offset = 6 + 16 * len(sizes)
    entries = bytearray()
    blobs = bytearray()
    for sz in sizes:
        data = png_map[sz]
        w = 0 if sz >= 256 else sz
        entries.extend(struct.pack("<BBBBHHII", w, w, 0, 0, 1, 32, len(data), offset))
        blobs.extend(data)
        offset += len(data)
    path.write_bytes(header + bytes(entries) + bytes(blobs))


def write_icns(path: Path, png_map: dict[int, bytes]) -> None:
    """Write a macOS .icns container embedding PNG icon payloads (10.7+ standard)."""
    # Standard PNG-backed Apple ICNS OSType tags
    tag_map = [
        (32, b"icp5"),
        (64, b"icp6"),
        (128, b"ic07"),
        (256, b"ic08"),
        (512, b"ic09"),
        (1024, b"ic10"),
    ]
    body = bytearray()
    for sz, tag in tag_map:
        if sz in png_map:
            data = png_map[sz]
            body.extend(tag)
            body.extend(struct.pack(">I", len(data) + 8))
            body.extend(data)
    header = b"icns" + struct.pack(">I", len(body) + 8)
    path.write_bytes(header + bytes(body))


def main() -> None:
    pngs = {}
    for sz in (32, 64, 128, 256, 512, 1024):
        pngs[sz] = encode_png(sz, make_rgba(sz))

    (OUT / "32x32.png").write_bytes(pngs[32])
    (OUT / "128x128.png").write_bytes(pngs[128])
    (OUT / "128x128@2x.png").write_bytes(pngs[256])
    (OUT / "icon.png").write_bytes(pngs[256])
    write_ico(OUT / "icon.ico", {32: pngs[32], 64: pngs[64], 128: pngs[128], 256: pngs[256]})
    write_icns(OUT / "icon.icns", pngs)
    print("Generated icons (PNG + ICO + ICNS) in", OUT)


if __name__ == "__main__":
    main()
