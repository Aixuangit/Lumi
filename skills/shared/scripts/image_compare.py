#!/usr/bin/env python3
"""Compare image content, ignoring file format and minor global tone changes.

Near-identical is a review signal, not proof that an image was newly generated.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
from pathlib import Path


def compare_images(source: str | Path, output: str | Path) -> dict:
    from PIL import Image, ImageOps

    source, output = Path(source), Path(output)
    with Image.open(source) as image:
        a = ImageOps.exif_transpose(image).convert("RGB")
    with Image.open(output) as image:
        b = ImageOps.exif_transpose(image).convert("RGB")
    same_bytes = hashlib.sha256(source.read_bytes()).digest() == hashlib.sha256(output.read_bytes()).digest()
    same_pixels = a.size == b.size and a.tobytes() == b.tobytes()
    # Ignore narrow border/watermark differences when checking scene structure.
    def samples(image):
        w, h = image.size
        image = image.crop((int(w*.05), int(h*.05), int(w*.95), int(h*.95)))
        return list(image.convert("L").resize((128, 128), Image.Resampling.LANCZOS).tobytes())
    x, y = samples(a), samples(b)
    mx, my = sum(x)/len(x), sum(y)/len(y)
    vx, vy = sum((v-mx)**2 for v in x), sum((v-my)**2 for v in y)
    correlation = sum((u-mx)*(v-my) for u,v in zip(x,y))/math.sqrt(vx*vy) if vx and vy else 0.0
    centered_mae = sum(abs((u-mx)-(v-my)) for u,v in zip(x,y))/len(x)
    # A flat colour output is not considered unchanged solely by centered MAE.
    near = correlation >= .995 and centered_mae <= 3.0
    status = "identical" if same_bytes or same_pixels else "near_identical" if near else "different"
    return {"status":status, "same_bytes":same_bytes, "same_pixels":same_pixels,
            "source_size":list(a.size), "output_size":list(b.size),
            "structure_correlation":round(correlation,6), "centered_mae":round(centered_mae,6)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    result = compare_images(args.source, args.output)
    print(json.dumps(result, ensure_ascii=False))
    raise SystemExit(0 if result["status"] == "different" else 3)


if __name__ == "__main__":
    main()
