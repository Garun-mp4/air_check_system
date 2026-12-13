"""Reproduce the CPU/brightness smoke test on local JPEGs, without writing frames."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
from detector import Detector, decode, np


def benchmark(model, data, repeats=12):
    image = decode(data)
    levels = {level: model.evaluate((image * level).astype(np.uint8))
              for level in (1, 0.5, 0.1, 0)}
    times = [model.evaluate(image)["inference_ms"] for _ in range(repeats)]
    median, p95 = np.percentile(times, [50, 95])
    return {"sha256": sha256(data).hexdigest(), "repeats": repeats, "brightness": levels,
            "median_ms": round(float(median), 2), "p95_ms": round(float(p95), 2)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("images", type=Path, nargs="+")
    args = parser.parse_args()
    detector = Detector()
    for path in args.images:
        print(json.dumps(benchmark(detector, path.read_bytes())))
