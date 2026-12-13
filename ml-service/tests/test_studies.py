import copy
import math
from datetime import datetime, timedelta

import numpy as np
import pytest

from evaluation import crossing_errors
from feature_schema import (
    SERVER_NAMES,
    build_training_rows,
    extended_row,
    physical_co2,
    server_matrix,
)
from forecast_models import Forecast
from modeling import train_and_evaluate
from test_modeling import make_measurements


def simulated():
    records = make_measurements(500)
    for i, record in enumerate(records):
        actual = i // 50 % 4
        record["room"] = dict(
            profileId="studio",
            people=actual,
            actualPeople=actual,
            cameraPeople=max(0, actual - 1) if i % 7 == 0 else actual,
            confidence=0.91,
            volumeM3=48 if i < 390 else 72,
            flowM3h=60,
            outdoorCo2=420,
            generationLph=18,
            speed=1,
        )
        record["indoor"]["co2"] = 790 + 90 * math.sin(i / 50) + 15 * actual
    return records


def test_subset_preserves_baseline_and_firmware_and_reports_steps(tmp_path):
    steps = []
    rows = build_training_rows(simulated())
    report = train_and_evaluate(rows, tmp_path, methods=["ridge"], progress=steps.append)
    assert set(report["ranking"]) == {"persistence", "linear_regression", "ridge"}
    assert report["selected_model"] in report["ranking"]
    assert steps == ["validation", "test", "ablations"]
    with pytest.raises(ValueError, match="алгоритмов"):
        train_and_evaluate(rows, tmp_path, methods=["unexpected"])


def test_physics_is_stable_and_uses_effective_minutes():
    assert physical_co2(800, 2, 60, 0, 18, 400, 15) == 950
    assert physical_co2(800, 2, 60, 60, 18, 400, 15) == pytest.approx(
        1000 - 200 * math.exp(-0.25)
    )
    assert physical_co2(800, 2, 60, 1e-12, 18, 400, 15) == pytest.approx(950)
    room = dict(
        people=2, volumeM3=60, flowM3h=0, generationLph=18, outdoorCo2=400, speed=2
    )
    assert extended_row([800] + [0] * 10, dict(room=room), 15)[-1] == 1100


def test_no_cross_room_or_speed_target():
    records = simulated()
    records[80]["room"]["speed"] = 4
    for r in build_training_rows(records):
        for i in [80, 390]:
            change = datetime.fromisoformat(records[i]["timestamp"])
            assert (
                r["timestamp"] - timedelta(minutes=10) > change
                or r["target_timestamp"] < change
                or (i == 390 and r["timestamp"] - timedelta(minutes=10) == change)
            )


def test_missing_camera_is_not_an_empty_room_and_hybrid_corrects_residual():
    records = simulated()
    rows = build_training_rows(records)
    x, _ = server_matrix(rows, 15)
    x = np.asarray(x)
    physics = Forecast("physics", 15, None).fit(x, None)
    target = physics.predict(x) + 13
    hybrid = Forecast("hybrid", 15, 1).fit(x, target)
    np.testing.assert_allclose(hybrid.predict(x), target)
    records[20]["room"]["people"] = None
    missing = np.asarray(server_matrix(build_training_rows(records), 15)[0][:1])
    assert np.isnan(missing[0, SERVER_NAMES.index("people")])
    np.testing.assert_allclose(
        physics.predict(missing),
        Forecast("trend", 15, None).fit(x, None).predict(missing),
    )
    assert math.isfinite(hybrid.predict(missing)[0])


def test_test_labels_never_influence_selection_and_paired_studies_are_independent(
    tmp_path,
):
    rows = build_training_rows(simulated())
    report = train_and_evaluate(rows, tmp_path, data_source="simulator")
    assert len(report["models"]) == 10
    assert len(report["folds"]) == 3
    for f in report["folds"]:
        assert (
            f["train_last_target"]
            < f["valid_start"]
            <= f["valid_last_target"]
            < report["test_start"]
        )
    arms = report["ablations"]
    assert len(arms) == 7
    assert (
        arms["unseen_with_volume"]["samples"]
        == arms["unseen_without_volume"]["samples"]
        > 0
    )
    assert (
        arms["camera_people"]["samples"]
        == arms["known_people"]["samples"]
        == arms["without_people"]["samples"]
    )
    assert sum(bin["count"] for bin in report["histogram"]) == report["test_rows"]
    changed = copy.deepcopy(rows)
    for r in changed[-report["test_rows"] :]:
        r["co2_after_15min"] += 1200
        r["target_co2"] += 1200
    rerun = train_and_evaluate(changed, tmp_path, data_source="simulator")
    assert report["selected_model"] == rerun["selected_model"]
    assert report["validation"] == rerun["validation"]
    assert report["models"]["ridge"]["rmse"] != rerun["models"]["ridge"]["rmse"]


def test_no_duplicate_count_of_threshold_crossings():
    times = [datetime(2026, 1, 1) + timedelta(minutes=i) for i in range(5)]
    result = crossing_errors(
        times, [950, 1100, 950, 1100, 1150], [950, 980, 1100, 1190, 1190]
    )
    assert result == dict(crossing_mae_min=1.0, paired=1, missed=1, extra=0)
