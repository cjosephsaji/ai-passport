#!/usr/bin/env python3
"""
Convert an OpenCV Haar cascade XML into the compact JSON the TypeScript
detector loads.

The upstream XML is ~1 MB of pretty-printed floats describing the same data
about eight times more verbosely than we need. This flattens it to arrays.

Usage:
    python3 scripts/build-cascade.py <cascade.xml> src/lib/face/cascade.json

Source cascade: haarcascade_frontalface_alt.xml from OpenCV (BSD-licensed,
Rainer Lienhart). Stump-based, 20x20, 22 stages, no tilted features.
"""
import json
import re
import sys
import xml.etree.ElementTree as ET


def build(xml_path: str) -> dict:
    root = ET.parse(xml_path).getroot()
    cascade = root.find("cascade")
    if cascade is None:
        raise SystemExit("Not an OpenCV cascade file (no <cascade> element).")

    width = int(cascade.findtext("width"))
    height = int(cascade.findtext("height"))

    features = []
    for feat in cascade.find("features"):
        if (feat.findtext("tilted") or "0").strip() != "0":
            raise SystemExit("Tilted features are not supported by this detector.")
        rects = []
        for r in feat.find("rects"):
            x, y, w, h, weight = r.text.split()
            rects.append([int(x), int(y), int(w), int(h), round(float(weight), 4)])
        features.append(rects)

    stages = []
    for stage in cascade.find("stages"):
        threshold = float(stage.findtext("stageThreshold"))
        nodes = []
        for wc in stage.find("weakClassifiers"):
            internal = wc.findtext("internalNodes").split()
            if len(internal) != 4:
                raise SystemExit(
                    "Only stump classifiers are supported; found a deeper tree."
                )
            leaves = wc.findtext("leafValues").split()
            if len(leaves) != 2:
                raise SystemExit("Expected exactly two leaf values per stump.")
            # internal = [left_child, right_child, feature_index, threshold].
            # Every tree here is a stump, so the child indices are structural
            # only and carry no information — feature index and threshold do.
            nodes.append(
                [
                    int(internal[2]),
                    round(float(internal[3]), 6),
                    round(float(leaves[0]), 6),
                    round(float(leaves[1]), 6),
                ]
            )
        stages.append({"t": round(threshold, 6), "n": nodes})

    return {
        "source": "haarcascade_frontalface_alt.xml (OpenCV, BSD)",
        "width": width,
        "height": height,
        "features": features,
        "stages": stages,
    }


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    data = build(sys.argv[1])
    with open(sys.argv[2], "w") as f:
        json.dump(data, f, separators=(",", ":"))
    n_nodes = sum(len(s["n"]) for s in data["stages"])
    print(
        f"{data['width']}x{data['height']} window, "
        f"{len(data['stages'])} stages, {n_nodes} stumps, "
        f"{len(data['features'])} features -> {sys.argv[2]}"
    )


if __name__ == "__main__":
    main()
