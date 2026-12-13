"""One COCO person detector, used by live frames, the virtual camera and replay."""
from collections import Counter, deque
from dataclasses import asdict, dataclass
import os
from time import perf_counter

# Limit allocation before the JPEG decoder sees a raster.
os.environ["OPENCV_IO_MAX_IMAGE_WIDTH"] = "1920"
os.environ["OPENCV_IO_MAX_IMAGE_HEIGHT"] = "1920"
os.environ["OPENCV_IO_MAX_IMAGE_PIXELS"] = "2073600"

import cv2 as cv
import numpy as np
from model import PATH, SHA256, check

MODEL = "yolox-tiny-0.1.1rc0-" + SHA256[:8] + "/count-v1"
SIDE = 416
cv.setNumThreads(2)


@dataclass(frozen=True)
class Estimate:
    count: int | None
    confidence: float | None
    status: str
    raw_count: int | None


class Consensus:
    """Live only. Drop history after an interruption, never keep a stale zero."""

    def __init__(self):
        self.window = deque(maxlen=3)
        self.last = None

    def apply(self, sample, now):
        if self.last is None or now - self.last > 8 or sample.count is None:
            self.window.clear()
        self.last = now
        if sample.count is None:
            return sample
        self.window.append(sample)
        if len(self.window) < 3:
            return Estimate(None, None, "warming", sample.count)
        winner, votes = Counter(item.count for item in self.window).most_common(1)[0]
        if votes < 2:
            return Estimate(None, None, "uncertain", sample.count)
        score = sum(item.confidence for item in self.window if item.count == winner) / 3
        return Estimate(winner, round(score, 3), "ok", sample.count)


def head_grid():
    # Flatten P3, P4, P5 in row-major order, as in the Megvii export.
    grids, scales = [], []
    for stride in (8, 16, 32):
        side = SIDE // stride
        y, x = np.indices((side, side))
        grids.append(np.stack([x, y], axis=-1).reshape(-1, 2))
        scales.append(np.full(side * side, stride))
    return np.concatenate(grids), np.concatenate(scales)[:, None]


GRID, SCALE = head_grid()


def people(prediction, width, height):
    # Objectness times P(person | object). Ignore the padded part of the tensor.
    scores = prediction[:, 4] * prediction[:, 5]
    indices = np.flatnonzero(scores > 0.18)
    centers = (prediction[indices, :2] + GRID[indices]) * SCALE[indices]
    sizes = np.exp(prediction[indices, 2:4]) * SCALE[indices]
    start = np.maximum(centers - sizes / 2, 0)
    end = np.minimum(centers + sizes / 2, [width, height])
    visible = np.all(end - start >= 3, axis=1)
    boxes = np.hstack([start, end - start])[visible]
    scores = scores[indices][visible]
    keep = cv.dnn.NMSBoxes(boxes.tolist(), scores.tolist(), 0.18, 0.48)
    strong = [float(scores[i]) for i in keep if scores[i] >= 0.35]
    if not strong and len(keep):
        return Estimate(None, None, "uncertain", 0)
    # For no proposals, this is a conservative reliability index, not P(empty).
    score = sum(strong) / len(strong) if strong else 0.75
    if len(keep) > len(strong):
        score *= 0.85
    return Estimate(len(strong), round(score, 3), "ok", len(strong))


class Detector:
    def __init__(self):
        weights = np.frombuffer(check(PATH.read_bytes()), dtype=np.uint8)
        self.net = cv.dnn.readNetFromONNX(weights)
        self.net.setPreferableTarget(cv.dnn.DNN_TARGET_CPU)

    def estimate(self, image):
        height, width = image.shape[:2]
        ratio = SIDE / max(height, width)
        w, h = max(1, int(width * ratio)), max(1, int(height * ratio))
        small = cv.resize(image, (w, h))
        gray = cv.cvtColor(small, cv.COLOR_BGR2GRAY)
        if min(w, h) < 48 or not 15 < gray.mean() < 240 or gray.std() < 8:
            return Estimate(None, None, "obscured", None)
        # Official ONNX input: BGR, unnormalised floats, upper-left aligned.
        tensor = np.full((SIDE, SIDE, 3), 114, dtype=np.uint8)
        tensor[:h, :w] = small
        self.net.setInput(cv.dnn.blobFromImage(tensor))
        return people(self.net.forward()[0], w, h)

    def evaluate(self, image, history=None, timestamp=None):
        start = perf_counter()
        sample = self.estimate(image)
        if history is not None:
            sample = history.apply(sample, timestamp if timestamp is not None else start)
        return {**asdict(sample), "model": MODEL, "inference_ms": round((perf_counter() - start) * 1000, 2)}


def decode(data):
    if not data.startswith(b"\xff\xd8\xff") or not data.endswith(b"\xff\xd9"):
        raise ValueError("Invalid JPEG markers")
    try:
        image = cv.imdecode(np.frombuffer(data, np.uint8), cv.IMREAD_COLOR)
    except cv.error as exc:
        raise ValueError("Unsupported JPEG") from exc
    if image is None:
        raise ValueError("Invalid JPEG")
    return image
