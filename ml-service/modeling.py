from __future__ import annotations

import hashlib
import json
import pickle
from datetime import datetime, timezone
from pathlib import Path
from time import perf_counter
from typing import Any

import joblib
import numpy as np
import sklearn
from threadpoolctl import threadpool_limits

from edge_export import export_linear
from evaluation import (
    THRESHOLD,
    ablations,
    choose,
    crossing_errors,
    diagnostics,
    label_time,
    metrics,
    rmse,
    split,
)
from feature_schema import FEATURE_NAMES, SERVER_NAMES, server_matrix
from forecast_models import Forecast, SEED


def train_and_evaluate(
    rows: list[dict[str, Any]],
    output_dir: str | Path,
    min_training_rows: int = 30,
    model_version: str = "1.0",
    data_source: str = "unknown",
    horizon_minutes: int = 15,
    methods: list[str] | None = None,
    progress=None,
) -> dict[str, Any]:
    if len(rows) < max(3, min_training_rows):
        raise ValueError(
            f"insufficient training rows: {len(rows)} available, {min_training_rows} required"
        )
    rows = sorted(rows, key=lambda row: row["timestamp"])
    train, folds, test = split(rows)
    matrix, target = server_matrix(rows, horizon_minutes)
    x, y = np.asarray(matrix), np.asarray(target)
    times = [label_time(rows[i]) for i in test]
    output_path = Path(output_dir)
    output_path.mkdir(parents=True, exist_ok=True)
    scores = {}
    with threadpool_limits(limits=1):
        if progress:
            progress("validation")
        selected, ranking, validation = choose(
            x,
            y,
            folds,
            horizon_minutes,
            bool(np.isfinite(x[train, SERVER_NAMES.index("physical_co2")]).any()),
            methods,
        )
        if progress:
            progress("test")
        # Freeze the selection before comparing all methods on the last period.
        baseline_rmse = rmse(y[test], x[test, 0])
        for name in ranking:
            parameter = validation[name]["parameter"]
            start = perf_counter()
            model = Forecast(name, horizon_minutes, parameter).fit(x[train], y[train])
            fit_ms = (perf_counter() - start) * 1000
            train_error = rmse(y[train], model.predict(x[train]))
            test_x = x[test]
            start = perf_counter()
            prediction = model.predict(test_x)
            predict_ms = 1000 * (perf_counter() - start) / len(test)
            result = metrics(y[test], prediction)
            scores[name] = dict(
                **result,
                train_rmse=train_error,
                fit_ms=fit_ms,
                predict_ms=predict_ms,
                model_bytes=len(pickle.dumps(model)),
                **crossing_errors(times, y[test], prediction),
                gain_pct=100 * (1 - result["rmse"] / baseline_rmse)
                if baseline_rmse > 0
                else None,
            )
            if name == selected:
                winner = model
                plots = diagnostics(times, y[test], prediction)
            if name == "linear_regression":
                edge_model = model.model
        if progress:
            progress("ablations")
        studies = ablations(rows, x, y, train, test)

    artifact = dict(
        model=winner,
        model_name=selected,
        model_version=model_version,
        feature_names=SERVER_NAMES,
        feature_version=2,
        trained_at=datetime.now(timezone.utc).isoformat(),
        training_rows=len(train),
        test_rows=len(test),
        data_source=data_source,
        schema_version=1,
        horizon_minutes=horizon_minutes,
    )
    joblib.dump(artifact, output_path / "model.joblib")
    baseline = dict(
        name="persistence", mae=scores["persistence"]["mae"], rmse=baseline_rmse
    )
    edge = export_linear(
        edge_model,
        x[test, : len(FEATURE_NAMES)],
        output_path,
        data_source,
        horizon_minutes,
        model_version,
        scores["linear_regression"],
        baseline,
        y[test],
    )
    fingerprint = hashlib.sha256(
        json.dumps(rows, sort_keys=True, default=str).encode()
    ).hexdigest()
    volume = x[:, SERVER_NAMES.index("volume_m3")]
    available = np.isfinite(x[:, SERVER_NAMES.index("physical_co2")])
    report = {
        "trained_at": artifact["trained_at"],
        "feature_names": SERVER_NAMES,
        "feature_version": 2,
        "total_rows": len(rows),
        "train_rows": len(train),
        "test_rows": len(test),
        "split": "time_ordered_80_20_purged",
        "purged_rows": int(test[0]) - len(train),
        "data_from": rows[0]["timestamp"].isoformat(),
        "data_to": label_time(rows[-1]).isoformat(),
        "train_last_target": max(label_time(rows[i]) for i in train).isoformat(),
        "test_start": rows[test[0]]["timestamp"].isoformat(),
        "folds": [
            dict(
                train_rows=len(fit),
                valid_rows=len(valid),
                train_last_target=max(label_time(rows[i]) for i in fit).isoformat(),
                valid_start=rows[valid[0]]["timestamp"].isoformat(),
                valid_last_target=max(label_time(rows[i]) for i in valid).isoformat(),
            )
            for fit, valid in folds
        ],
        "models": scores,
        "selected_model": selected,
        "model_version": model_version,
        "ranking": ranking,
        "validation": validation,
        "source": data_source,
        "schema_version": 1,
        "horizon_minutes": horizon_minutes,
        "baseline": baseline,
        "beats_baseline": scores[selected]["rmse"] < baseline_rmse * 0.95,
        "edge_candidate": {
            key: edge[key]
            for key in (
                "metrics",
                "reference_metrics",
                "quantization_max_error_ppm",
                "qualified",
                "parameter_bytes",
            )
        },
        "ablations": studies,
        "crossing_ppm": THRESHOLD,
        "seed": SEED,
        "sklearn_version": sklearn.__version__,
        "dataset_sha256": fingerprint,
        "initial_co2": float(x[0, 0]),
        "initial_context": rows[0].get("context"),
        "speeds": np.unique(x[:, SERVER_NAMES.index("speed")]).tolist(),
        "volumes_m3": np.unique(volume[np.isfinite(volume)])[:100].tolist(),
        "physical_train": int(available[train].sum()),
        "physical_test": int(available[test].sum()),
        **plots,
    }
    (output_path / "training_metrics.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False),
        encoding="utf-8",
    )
    return report
