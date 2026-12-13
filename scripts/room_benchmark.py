"""Paired, deterministic simulator study. Never write into a running installation."""
from __future__ import annotations

import argparse
import csv
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import random
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "ml-service")]

from aircheck_simulator_3d.app.config import load_config
from aircheck_simulator_3d.devices.device_layer import DeviceLayer
from aircheck_simulator_3d.simulation.factory import create_initial_state
from aircheck_simulator_3d.simulation.room_model import RoomModel
from feature_schema import build_training_rows
from modeling import train_and_evaluate

VOLUMES = (48, 36, 80.64, 48, 64)
SEED = 42
MINUTES = 360


def generate():
    config = load_config(ROOT / "aircheck_simulator_3d" / "config", {})
    physics = RoomModel(config.physics, config.scene)
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    rng = random.Random(SEED)
    for episode, volume in enumerate(VOLUMES):
        state = create_initial_state(config)
        state.room_volume_m3 = volume
        fans = DeviceLayer(state, config.devices)
        for minute in range(MINUTES):
            if minute % 30 == 0:
                state.environment.occupancy = rng.randint(0, 4)
            if minute % 45 == 0:
                enabled = rng.random() < 0.6
                fans.set_intake_enabled(enabled)
                fans.set_exhaust_enabled(enabled)
            physics.step(state, 60)
            room = dict(
                profileId=f"case-{episode}", volumeM3=volume, speed=1,
                flowM3h=state.airflow.total_effective_m3_h,
                people=state.environment.occupancy, actualPeople=state.environment.occupancy,
                source="simulation", outdoorCo2=state.outdoor.co2_ppm,
                generationLph=60 * state.environment.co2_generation_l_min_per_person,
                windowPercent=0,
            )
            yield dict(
                timestamp=(start + timedelta(minutes=episode * MINUTES + minute + 1)).isoformat(),
                data_source="simulator", room=room, ventilation_on=enabled, window_open=False,
                indoor=dict(co2=state.indoor.co2_ppm, temperature=state.indoor.temperature_c,
                            humidity=state.indoor.humidity_percent, pm25=state.indoor.pm25_ug_m3),
                outdoor=dict(temperature=state.outdoor.temperature_c, humidity=state.outdoor.humidity_percent,
                             pm25=state.outdoor.pm25_ug_m3),
            )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="New directory for data, metrics and comparisons")
    output = parser.parse_args().output
    output.mkdir(exist_ok=False, parents=True)
    records = list(generate())
    (output / "simulation.json").write_text(json.dumps(records), encoding="utf-8")
    with tempfile.TemporaryDirectory() as work:
        result = train_and_evaluate(build_training_rows(records), work, model_version="room-bench-1",
                                    data_source="simulator")
    result["simulation"] = dict(volumes=VOLUMES, minutes=MINUTES, seed=SEED, initial_ppm=650)
    (output / "report.json").write_text(json.dumps(result, indent=2, allow_nan=False), encoding="utf-8")
    with (output / "comparison.csv").open("w", newline="", encoding="utf-8-sig") as file:
        writer = csv.writer(file, delimiter=";")
        writer.writerow(["group", "method", "validation_score", "test_n", "mae", "rmse", "p95", "r2"])
        for group in ("models", "ablations"):
            for name, metrics in result[group].items():
                writer.writerow([group, name, result["validation"].get(name, {}).get("score"),
                                 *[metrics[k] for k in ("samples", "mae", "rmse", "p95", "r2")]])
    print(result["selected_model"], result["models"][result["selected_model"]]["rmse"])


if __name__ == "__main__":
    main()
