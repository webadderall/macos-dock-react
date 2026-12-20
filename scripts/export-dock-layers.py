"""Export selected Dock layers from a local CAAR without loading image pixels."""

import argparse
import hashlib
import json
import math
import plistlib
from pathlib import Path


class Archive:
    def __init__(self, path):
        with path.open("rb") as source:
            archive = plistlib.load(source)
        self.objects = archive["$objects"]
        self.root = self.dictionary(archive["$top"]["root"])["rootLayer"]

    def get(self, value):
        return self.objects[value.data] if isinstance(value, plistlib.UID) else value

    def kind(self, value):
        node = self.get(value)
        if not isinstance(node, dict):
            return None
        return self.get(node.get("$class", {})).get("$classname")

    def array(self, value):
        node = self.get(value)
        if self.kind(node) == "LKNSArrayCodingProxy":
            node = self.get(node["array"])
        return [self.get(item) for item in (node or {}).get("NS.objects", [])]

    def dictionary(self, value):
        node = self.get(value)
        if self.kind(node) == "LKNSDictionaryCodingProxy":
            node = self.get(node["dict"])
        return {self.get(key): self.get(item) for key, item in zip(node["NS.keys"], node["NS.objects"], strict=True)}

    def parameters(self, node):
        if isinstance(node, dict):
            kind = self.kind(node)
            if kind in ("LKNSDictionaryCodingProxy", "NSDictionary", "NSMutableDictionary"):
                return {key: self.parameters(value) for key, value in self.dictionary(node).items()}
            if kind in ("LKNSArrayCodingProxy", "NSArray", "NSMutableArray"):
                return [self.parameters(value) for value in self.array(node)]
            if kind not in ("LKNSValueCodingProxy", "LKCGColorCodingProxy", "CASDFOutputEffect", "CASDFKeyFillHighlightEffect"):
                raise ValueError(f"Unsupported parameter class {kind}")
            return {
                key: self.parameters(self.get(value))
                for key, value in node.items()
                if key not in ("$class", "__CACodingContents")
            }
        if isinstance(node, (str, int, float, bool)) or node is None:
            return node
        raise ValueError("Unsupported filter parameter")

    def children(self, layer):
        return self.array(layer.get("sublayers"))

    def frame(self, layer):
        bounds = self.get(layer["bounds"])
        position = self.get(layer["position"])
        anchor = self.get(layer.get("anchorPoint")) or {"x": 0.5, "y": 0.5}
        w, h = bounds["width"], bounds["height"]
        return {
            "x": position["x"] - w * anchor["x"],
            "y": position["y"] - h * anchor["y"],
            "width": w, "height": h,
        }

    def raster(self, layer):
        image = self.get(layer["contents"])
        if self.kind(image) != "LKCGImageCodingProxy":
            raise ValueError("Expected a serialized CGImage")
        return self.get(self.get(image["data"])["NS.data"])

    def filters(self, layer):
        return [
            {
                "type": self.get(item["CAFilterType"]),
                "name": self.get(item["CAFilterName"]),
                "inputs": self.parameters(self.get(item["CAFilterInputs"])),
            }
            for item in self.array(layer.get("filters"))
        ]


def child_of_kind(archive, layer, kind):
    return next(item for item in archive.children(layer) if archive.kind(item) == kind)


def export(archive, state, output):
    root_children = archive.children(archive.root)
    shelf, floor, backdrop = next(
        (shelf, floor, child)
        for shelf in root_children
        for floor in archive.children(shelf)
        for child in archive.children(floor)
        if archive.kind(child) == "CABackdropLayer" and archive.get(child.get("groupName")) == "dock-bar"
    )
    floor_shape = child_of_kind(
        archive, child_of_kind(archive, backdrop, "CASDFLayer"), "CALayer"
    )
    shape = child_of_kind(archive, floor_shape, "CASDFElementLayer")
    highlight = child_of_kind(archive, floor, "CASDFLayer")
    shelf_box, floor_box = archive.frame(shelf), archive.frame(floor)
    floor_left, floor_top = shelf_box["x"] + floor_box["x"], shelf_box["y"] + floor_box["y"] + floor_box["height"]
    if floor_box["width"] != state["hitBounds"]["width"] or floor_box["height"] != state["hitBounds"]["height"]:
        raise ValueError("Archive shelf bounds differ from the live accessibility export")

    # The root uses a bottom-left origin. Tile layers are its direct children.
    # Match by position instead of layer order, which changes during activation.
    tile_layers = [
        layer for layer in root_children if layer is not shelf
        and "bounds" in layer and "position" in layer
        and archive.frame(layer)["height"] == 33
    ]
    tile_layers.sort(key=lambda layer: archive.frame(layer)["x"])
    if len(tile_layers) != len(state["items"]):
        raise ValueError("Root layer count differs from the live accessibility export")

    tiles = []
    assets = {}
    for layer, item in zip(tile_layers, state["items"], strict=True):
        outer = archive.frame(layer)
        hit = item["hitBounds"]
        native_center = outer["x"] + outer["width"] / 2
        hit_center = hit["x"] + hit["width"] / 2
        if not math.isclose(native_center, hit_center, rel_tol=0, abs_tol=1):
            raise ValueError(f"Archive tile position differs for {item['id']}")
        if item["kind"] not in ("app", "folder", "trash"):
            continue
        image_layer = next(
            child for child in archive.children(layer)
            if archive.kind(child.get("contents")) == "LKCGImageCodingProxy"
        )
        pixels = archive.raster(image_layer)
        if not pixels.startswith(b"\x89PNG\r\n\x1a\n"):
            raise ValueError(f"Unsupported native tile image format for {item['id']}")
        inner = archive.frame(image_layer)
        filename = f"archive-{hashlib.sha256(pixels).hexdigest()}.png"
        assets[filename] = pixels
        tiles.append({
            "id": item["id"],
            "icon": f"/dock-icons/{filename}",
            "frame": {
                "x": outer["x"] + inner["x"] - floor_left,
                "y": floor_top - (outer["y"] + inner["y"] + inner["height"]),
                "width": inner["width"], "height": inner["height"],
            },
        })

    separators = []
    for child in archive.children(shelf):
        if "backgroundColor" not in child or archive.frame(child)["width"] != 1:
            continue
        box = archive.frame(child)
        separators.append({
            "frame": {
                "x": shelf_box["x"] + box["x"] - floor_left,
                "y": floor_top - (shelf_box["y"] + box["y"] + box["height"]),
                "width": box["width"], "height": box["height"],
            },
            "color": archive.parameters(archive.get(child["backgroundColor"])),
            "compositingFilter": archive.get(child.get("compositingFilter")),
        })

    data = {
        "source": "macOS Dock layer archive",
        "macOSBuild": state["macOSBuild"],
        "itemOrder": [{"id": item["id"], "label": item.get("label"), "kind": item["kind"]} for item in state["items"]],
        "tiles": tiles,
        "shelf": {
            "width": floor_box["width"], "height": floor_box["height"],
            "cornerCurve": archive.get(shape["cornerCurve"]),
            "cornerRadius": archive.get(shape["cornerRadius"]),
            "backdropScale": archive.get(backdrop["scale"]),
            "filters": archive.filters(backdrop),
            "highlight": archive.parameters(archive.get(highlight["effect"])),
            "highlightFilters": archive.filters(highlight),
        },
        "separators": separators,
    }
    if (
        state["macOSBuild"] == "26B5091g"
        and state["settings"].get("tileSize") == 31
        and shelf_box["y"] == -45
        and floor_top == -5
        and floor_left == state["hitBounds"]["x"]
    ):
        # DockBar's reveal branch moves the bottom Dock by 50 points.
        display_height = state["hitBounds"]["y"]
        data["frameLayout"] = {
            "displayWidth": floor_left * 2 + floor_box["width"],
            "displayHeight": display_height,
            "shelfX": floor_left,
            "shelfY": display_height - (floor_top + 50),
        }
    content = json.dumps(data, indent=2, allow_nan=False) + "\n"
    icons = output.parent / "dock-icons"
    icons.mkdir(parents=True, exist_ok=True)
    for name, pixels in assets.items():
        (icons / name).write_bytes(pixels)
    temporary = output.with_suffix(".json.tmp")
    temporary.write_text(content, encoding="utf-8")
    temporary.replace(output)
    print(f"Exported {len(tiles)} native tile images, {len(separators)} separators and the shelf filter graph.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--state", type=Path, default=Path("public/dock-state.json"))
    parser.add_argument("--output", type=Path, default=Path("public/dock-layers.json"))
    options = parser.parse_args()
    export(Archive(options.archive), json.loads(options.state.read_text(encoding="utf-8")), options.output)
