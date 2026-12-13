"""Offline photo or video study. Input media remain local, output only scalars."""
import argparse
import csv
from pathlib import Path
import sys
import json

from detector import Consensus, Detector, cv


def samples(path, interval):
    if path.suffix.lower() in (".png", ".jpg", ".jpeg", ".bmp", ".webp"):
        image = cv.imread(str(path))
        if image is None:
            raise ValueError(f"Cannot read photo {path.name}")
        yield 0.0, image, None
        return

    capture = cv.VideoCapture(str(path))
    try:
        fps = capture.get(cv.CAP_PROP_FPS)
        if not capture.isOpened() or not 0 < fps <= 500:
            raise ValueError("Video with a known constant frame rate required")
        frame = 0
        target = 0.0
        history = Consensus()
        while capture.grab():
            position = frame / fps
            frame += 1
            if position + 1e-6 < target:
                continue
            success, image = capture.retrieve()
            if not success:
                raise ValueError(f"Cannot read frame {frame}")
            yield position, image, history
            target += interval
        if not frame:
            raise ValueError("No readable frames")
    finally:
        capture.release()


def evaluate(path, interval, actual, condition, detector):
    for timestamp, image, history in samples(path, interval):
        estimate = detector.evaluate(image, history, timestamp)
        count = estimate["count"]
        error = None if actual is None or count is None else count - actual
        yield dict(condition=condition, seconds=round(timestamp, 3), interval=interval, actual=actual,
                   **estimate, error=error, abs_error=None if error is None else abs(error))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path)
    parser.add_argument("--interval", type=float, default=1.0, help="sample period, seconds")
    parser.add_argument("--actual", type=int, help="known constant count for this clip")
    parser.add_argument("--condition", default="", help="lighting, angle, occlusion etc.")
    args = parser.parse_args()
    if not args.file.is_file() or not 0.5 <= args.interval <= 5 or (args.actual is not None and args.actual < 0):
        parser.error("Provide a local file, interval 0.5..5 s and nonnegative actual")
    total = valid = exact = absolute = 0
    for row in evaluate(args.file.resolve(), args.interval, args.actual, args.condition, Detector()):
        if not total:
            writer = csv.DictWriter(sys.stdout, row.keys(), lineterminator="\n")
            writer.writeheader()
        writer.writerow(row)
        total += 1
        if row["count"] is not None:
            valid += 1
            if args.actual is not None:
                exact += row["error"] == 0
                absolute += row["abs_error"]
    labelled = valid and args.actual is not None
    print(json.dumps(dict(samples=total, coverage=valid / total,
                          mae=absolute / valid if labelled else None,
                          exact=exact / valid if labelled else None)), file=sys.stderr)


if __name__ == "__main__":
    main()
