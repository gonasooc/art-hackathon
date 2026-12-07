"""Build the mobile forest from the pinned, pre-mobile GLB using cwebp."""
import hashlib
import json
import struct
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ASSET = "metaverse/assets/models/forest.glb"
REVISION = "77431e12e288ddffe0177a63aa7b64a78a0872e8"
# Preserve the terrain topology, transform hierarchy, material slots and image roles.
TEXTURE_WIDTHS = {
    "rock_surface_normal": 1024,
    "rock_surface_diff": 1024,
    "rock_surface_rough": 1024,
}


def encode_image(folder, image, data):
    source = folder / (image["name"] + (".png" if image["mimeType"] == "image/png" else ".jpg"))
    source.write_bytes(data)
    width = str(TEXTURE_WIDTHS[image["name"]])
    return subprocess.check_output(
        ["cwebp", "-quiet", "-resize", width, width, "-q", "82", str(source), "-o", "-"]
    )


def quantize_normals(data, accessor):
    if accessor["componentType"] != 5126 or accessor["type"] != "VEC3" or accessor["count"] * 12 != len(data):
        raise ValueError("Expected tightly packed float32 normal triples")
    packed = bytearray()
    for xyz in struct.iter_unpack("<3f", data):
        packed.extend(struct.pack("<3bx", *(max(-127, min(127, round(v * 127))) for v in xyz)))
    accessor.update(componentType=5120, normalized=True)
    accessor.pop("min", None)
    accessor.pop("max", None)
    return packed


def main():
    raw = subprocess.check_output(["git", "show", f"{REVISION}:{ASSET}"], cwd=ROOT)
    n = struct.unpack_from("<I", raw, 12)[0]
    doc = json.loads(raw[20:20 + n])
    source = raw[28 + n:]
    normal_views = {}
    for mesh in doc["meshes"]:
        for primitive in mesh["primitives"]:
            accessor = doc["accessors"][primitive["attributes"]["NORMAL"]]
            normal_views[accessor["bufferView"]] = accessor
    images = {image["bufferView"]: image for image in doc["images"]}
    binary = bytearray()
    with tempfile.TemporaryDirectory() as folder:
        for i, view in enumerate(doc["bufferViews"]):
            start = view.get("byteOffset", 0)
            data = source[start:start + view["byteLength"]]
            if i in images:
                image = images[i]
                data = encode_image(Path(folder), image, data)
                image["mimeType"] = "image/webp"
            elif i in normal_views:
                if view.get("byteStride") or normal_views[i].get("byteOffset"):
                    raise ValueError("Unexpected interleaved input normals")
                data = quantize_normals(data, normal_views[i])
                view["byteStride"] = 4
            binary.extend(bytes(-len(binary) % 4))
            view.update(byteOffset=len(binary), byteLength=len(data))
            binary.extend(data)
    for texture in doc["textures"]:
        texture.setdefault("extensions", {})["EXT_texture_webp"] = {"source": texture.pop("source")}
    for field in ("extensionsRequired", "extensionsUsed"):
        doc.setdefault(field, []).extend(["EXT_texture_webp", "KHR_mesh_quantization"])
    doc["buffers"][0]["byteLength"] = len(binary)
    binary.extend(bytes(-len(binary) % 4))
    meta = json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode()
    meta += b" " * (-len(meta) % 4)
    result = (struct.pack("<4sII", b"glTF", 2, 28 + len(meta) + len(binary))
              + struct.pack("<I4s", len(meta), b"JSON") + meta
              + struct.pack("<I4s", len(binary), b"BIN\0") + binary)
    (ROOT / ASSET).write_bytes(result)
    print(f"{ASSET}: {len(result):,} bytes, SHA-256 {hashlib.sha256(result).hexdigest()}")


if __name__ == "__main__":
    main()
