"""Run separately from the control plane tests, using vision/requirements.txt."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from unittest.mock import patch

import numpy as np
from fastapi.testclient import TestClient

import api
from detector import Consensus, Estimate, cv, people
from replay import evaluate


def valid(n):
    return Estimate(n, 0.9, "ok", n)


def test_quorum_expiry_and_dropouts():
    history = Consensus()
    assert history.apply(valid(2), 0).count is None
    assert history.apply(valid(2), 1).count is None
    assert history.apply(valid(0), 2) == Estimate(2, 0.6, "ok", 0)
    assert history.apply(valid(1), 3).status == "uncertain"
    assert history.apply(valid(1), 4).count == 1
    assert history.apply(valid(1), 15).status == "warming"
    assert history.apply(Estimate(None, None, "obscured", None), 16).count is None
    assert history.apply(valid(0), 17).count is None
    assert history.apply(valid(0), 18).count is None
    assert history.apply(valid(0), 19).count == 0


def test_nms_and_weak_signal():
    tensor = np.zeros((3549, 85), dtype=np.float32)
    tensor[:2, :6] = [[4, 4, 2, 2, 0.9, 0.9], [3, 4, 2, 2, 0.9, 0.8]]
    assert people(tensor, 416, 416).count == 1
    tensor[:2, 5] = 0.3
    assert people(tensor, 416, 416).status == "uncertain"


def room():
    # A textured, empty synthetic scene only tests decoding and negative detection.
    image = np.full((240, 320, 3), 180, np.uint8)
    cv.rectangle(image, (0, 175), (320, 240), (130, 110, 93), -1)
    cv.rectangle(image, (40, 30), (90, 110), (235, 230, 215), -1)
    return image


def test_jpeg_and_separate_test_history():
    headers = {"Content-Type": "image/jpeg"}
    with TestClient(api.app) as client, patch.object(api, "history", Consensus()):
        assert client.get("/health").status_code == 200
        assert client.post("/frame", content=b"bad", headers=headers).status_code == 422
        assert client.post("/test", content=b"x" * (api.LIMIT + 1), headers=headers).status_code == 413
        assert client.post("/test", content=b"x").status_code == 415
        image = cv.imencode(".jpg", room())[1].tobytes()
        dark = cv.imencode(".jpg", room() * 0)[1].tobytes()
        assert client.post("/frame", content=image, headers=headers).json()["count"] is None
        assert client.post("/test", content=image, headers=headers).json()["count"] == 0
        assert client.post("/frame", content=image, headers=headers).json()["count"] is None
        assert client.post("/frame", content=image, headers=headers).json()["count"] == 0
        assert client.post("/frame", content=dark, headers=headers).json()["status"] == "obscured"


def test_video_replay(tmp_path: Path):
    path = tmp_path / "empty.avi"
    writer = cv.VideoWriter(str(path), cv.VideoWriter_fourcc(*"MJPG"), 5, (320, 240))
    assert writer.isOpened()
    for _ in range(16):
        writer.write(room())
    writer.release()
    rows = list(evaluate(path, 1, 0, "empty", api.detector))
    assert [row["error"] for row in rows] == [None, None, 0, 0]


def test_saturation_rejects_without_queue_and_health_still_works():
    started, release = Event(), Event()

    def wait_for_inference(data, live):
        started.set()
        assert release.wait(5)
        return {"count": 1}

    def post():
        return client.post("/frame", content=b"bytes", headers={"Content-Type": "image/jpeg"})

    with TestClient(api.app) as client, patch.object(api, "process", wait_for_inference):
        with ThreadPoolExecutor(max_workers=1) as pool:
            first = pool.submit(post)
            try:
                assert started.wait(5)
                assert post().status_code == 429
                assert client.get("/health").status_code == 200
            finally:
                release.set()
            assert first.result().json() == {"count": 1}


def test_digest_rejects_unexpected_weights():
    import pytest
    from model import check

    with pytest.raises(ValueError, match="digest"):
        check(b"bad")
