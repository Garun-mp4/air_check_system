"""Download only at build time. Always validate before model deserialization."""
from hashlib import sha256
from pathlib import Path
from urllib.request import urlopen

PATH = Path(__file__).with_name("yolox_tiny.onnx")
URL = "https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_tiny.onnx"
SHA256 = "427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7"


def check(data):
    if sha256(data).hexdigest() != SHA256:
        raise ValueError("Unexpected YOLOX-Tiny model digest")
    return data


if __name__ == "__main__":
    if PATH.exists():
        check(PATH.read_bytes())
    else:
        with urlopen(URL, timeout=90) as response:
            PATH.write_bytes(check(response.read(21_000_000)))
    print("Verified", SHA256)
