from __future__ import annotations

import math
from bisect import bisect_left, bisect_right
from datetime import datetime, timedelta, timezone
from typing import Any


FEATURE_NAMES = [
    "current_co2",
    "indoor_temperature",
    "indoor_humidity",
    "indoor_pm25",
    "outdoor_temperature",
    "outdoor_humidity",
    "outdoor_pm25",
    "window_open",
    "co2_change_5min",
    "co2_change_10min",
    "hour",
]

PREDICTION_FIELDS = [
    "co2",
    "temperature",
    "humidity",
    "indoor_pm25",
    "outdoor_temperature",
    "outdoor_humidity",
    "outdoor_pm25",
    "window_open",
    "co2_change_5min",
    "co2_change_10min",
    "hour",
]

LOOKBACK_5_MINUTES = timedelta(minutes=5)
LOOKBACK_10_MINUTES = timedelta(minutes=10)
HORIZON_15_MINUTES = timedelta(minutes=15)
MAX_LOOKBACK_GAP = timedelta(minutes=2)
MAX_TARGET_GAP = timedelta(minutes=2)


class FeatureError(ValueError):
    pass


class InsufficientHistoryError(FeatureError):
    pass


def parse_timestamp(value: Any) -> datetime:
    if not isinstance(value, str) or not value.strip():
        raise FeatureError("timestamp is required")
    normalized = value.strip().replace("Z", "+00:00")
    try:
        parsed = datetime.fromisoformat(normalized)
    except ValueError as exc:
        raise FeatureError("timestamp must be RFC3339") from exc
    if parsed.tzinfo is None:
        raise FeatureError("timestamp must include a timezone")
    return parsed.astimezone(timezone.utc)


def validate_prediction_payload(payload: Any) -> None:
    if not isinstance(payload, dict):
        raise FeatureError("JSON body must be an object")
    missing = [field for field in PREDICTION_FIELDS if field not in payload]
    if missing:
        raise FeatureError("missing fields: " + ", ".join(missing))
    if type(payload["window_open"]) is not bool:
        raise FeatureError("window_open must be boolean")
    for field in PREDICTION_FIELDS:
        if field == "window_open":
            continue
        value = payload[field]
        if (
            isinstance(value, bool)
            or not isinstance(value, (int, float))
            or not math.isfinite(float(value))
        ):
            raise FeatureError(f"{field} must be a finite number")
    if payload["co2"] < 0:
        raise FeatureError("co2 must be non-negative")
    if not 0 <= payload["hour"] <= 23:
        raise FeatureError("hour must be between 0 and 23")


def feature_row_from_prediction_payload(payload: dict[str, Any]) -> list[float]:
    validate_prediction_payload(payload)
    return [
        float(payload["co2"]),
        float(payload["temperature"]),
        float(payload["humidity"]),
        float(payload["indoor_pm25"]),
        float(payload["outdoor_temperature"]),
        float(payload["outdoor_humidity"]),
        float(payload["outdoor_pm25"]),
        1.0 if payload["window_open"] else 0.0,
        float(payload["co2_change_5min"]),
        float(payload["co2_change_10min"]),
        float(payload["hour"]),
    ]


def _number(value: Any, field: str) -> float:
    if (
        isinstance(value, bool)
        or not isinstance(value, (int, float))
        or not math.isfinite(float(value))
    ):
        raise FeatureError(f"{field} must be a finite number")
    return float(value)


def flatten_measurement(measurement: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(measurement, dict):
        raise FeatureError("measurement must be an object")
    indoor = measurement.get("indoor") or {}
    outdoor = measurement.get("outdoor") or {}
    if not isinstance(indoor, dict) or not isinstance(outdoor, dict):
        raise FeatureError("indoor and outdoor must be objects")

    def value(nested: dict[str, Any], nested_key: str, flat_key: str) -> Any:
        if nested_key in nested:
            return nested[nested_key]
        return measurement.get(flat_key)

    timestamp = parse_timestamp(measurement.get("timestamp"))
    window_open = measurement.get("window_open")
    outdoor_time = measurement.get("outdoor_timestamp")
    if (
        outdoor_time
        and not -5 <= (timestamp - parse_timestamp(outdoor_time)).total_seconds() <= 15
    ):
        raise FeatureError("stale outdoor sample")
    if type(window_open) is not bool:
        raise FeatureError("window_open must be boolean")
    return {
        "timestamp": timestamp,
        "room": measurement.get("room") or {},
        "ventilation_on": measurement.get("ventilation_on"),
        "co2": _number(value(indoor, "co2", "indoor_co2"), "indoor.co2"),
        "temperature": _number(
            value(indoor, "temperature", "indoor_temperature"), "indoor.temperature"
        ),
        "humidity": _number(
            value(indoor, "humidity", "indoor_humidity"), "indoor.humidity"
        ),
        "indoor_pm25": _number(value(indoor, "pm25", "indoor_pm25"), "indoor.pm25"),
        "outdoor_temperature": _number(
            value(outdoor, "temperature", "outdoor_temperature"), "outdoor.temperature"
        ),
        "outdoor_humidity": _number(
            value(outdoor, "humidity", "outdoor_humidity"), "outdoor.humidity"
        ),
        "outdoor_pm25": _number(value(outdoor, "pm25", "outdoor_pm25"), "outdoor.pm25"),
        "window_open": window_open,
    }


def _measurement_sort_key(record: dict[str, Any]) -> tuple[datetime, int]:
    return record["timestamp"], int(record.get("id", 0))


def _lookup_at_or_before(
    records: list[dict[str, Any]], target: datetime, max_gap: timedelta
) -> dict[str, Any] | None:
    for record in reversed(records):
        if record["timestamp"] > target:
            continue
        if target - record["timestamp"] > max_gap:
            return None
        return record
    return None


def _lookup_at_or_after(
    records: list[dict[str, Any]], target: datetime, max_gap: timedelta
) -> dict[str, Any] | None:
    for record in records:
        if record["timestamp"] < target:
            continue
        if record["timestamp"] - target > max_gap:
            return None
        return record
    return None


def build_training_rows(
    measurements: list[dict[str, Any]], horizon_minutes: int = 15
) -> list[dict[str, Any]]:
    if horizon_minutes not in (15, 20):
        raise ValueError("Forecast horizon must be 15 or 20 minutes")
    records = sorted(
        (
            flatten_measurement(item) | {"id": item.get("id", 0)}
            for item in measurements
        ),
        key=_measurement_sort_key,
    )
    records = list({record["timestamp"]: record for record in records}.values())
    times = [record["timestamp"] for record in records]
    previous_key = None
    segment = 0
    for record in records:
        room = record["room"]
        if not isinstance(room, dict):
            raise FeatureError("room must be an object")
        key = (room.get("profileId"), room.get("volumeM3"), room.get("speed"))
        if key != previous_key:
            segment += 1
        record["segment"] = segment
        previous_key = key
    rows: list[dict[str, Any]] = []
    for index, current in enumerate(records):

        def before(lookback):
            at = current["timestamp"] - lookback
            selected = bisect_right(times, at, 0, index + 1) - 1
            return (
                records[selected]
                if selected >= 0 and at - times[selected] <= MAX_LOOKBACK_GAP
                else None
            )

        previous_5, previous_10 = (
            before(LOOKBACK_5_MINUTES),
            before(LOOKBACK_10_MINUTES),
        )
        at = current["timestamp"] + timedelta(minutes=horizon_minutes)
        selected = bisect_left(times, at, index + 1)
        target = (
            records[selected]
            if selected < len(records) and times[selected] - at <= MAX_TARGET_GAP
            else None
        )
        if previous_5 is None or previous_10 is None or target is None:
            continue
        if previous_10["segment"] != target["segment"]:
            continue
        features = {
            "current_co2": current["co2"],
            "indoor_temperature": current["temperature"],
            "indoor_humidity": current["humidity"],
            "indoor_pm25": current["indoor_pm25"],
            "outdoor_temperature": current["outdoor_temperature"],
            "outdoor_humidity": current["outdoor_humidity"],
            "outdoor_pm25": current["outdoor_pm25"],
            "window_open": 1.0 if current["window_open"] is True else 0.0,
            "co2_change_5min": current["co2"] - previous_5["co2"],
            "co2_change_10min": current["co2"] - previous_10["co2"],
            "hour": float(current["timestamp"].hour),
        }
        rows.append(
            {
                "timestamp": current["timestamp"],
                "features": features,
                "context": training_context(current, previous_5, previous_10),
                "co2_after_15min": target["co2"],
                "target_co2": target["co2"],
                "horizon_minutes": horizon_minutes,
                "target_timestamp": target["timestamp"],
            }
        )
    return rows


def rows_to_matrix(rows: list[dict[str, Any]]) -> tuple[list[list[float]], list[float]]:
    matrix = [[float(row["features"][name]) for name in FEATURE_NAMES] for row in rows]
    target = [float(row["co2_after_15min"]) for row in rows]
    return matrix, target


# v1 remains the wire and firmware contract. v2 appends a separately named
# extension only for server-side estimators, including existing history.
EXTENDED_NAMES = [
    "mean_three_co2",
    "slope_ppm_min",
    "weekday",
    "fan_on",
    "people",
    "people_change_5min",
    "confidence",
    "volume_m3",
    "flow_m3h",
    "generation_lph",
    "outdoor_co2",
    "people_per_m3",
    "ach",
    "speed",
    "window_percent",
    "physical_co2",
]
SERVER_NAMES = FEATURE_NAMES + EXTENDED_NAMES


def optional_number(value, low=0, high=math.inf):
    if type(value) in (int, float) and math.isfinite(value) and low <= value <= high:
        return float(value)
    return math.nan


def training_context(current, previous_5, previous_10):
    room = current["room"]
    if not isinstance(room, dict) or not isinstance(previous_5["room"], dict):
        raise FeatureError("room must be an object")
    change = optional_number(room.get("people")) - optional_number(
        previous_5["room"].get("people")
    )
    return {
        "room": room,
        "weekday": current["timestamp"].weekday() if room else None,
        "ventilation_on": current["ventilation_on"] if room else None,
        "people_change_5min": change if math.isfinite(change) else None,
        "lookback_minutes": (
            current["timestamp"] - previous_10["timestamp"]
        ).total_seconds()
        / 60
        if room
        else 10,
    }


def physical_co2(co2, people, volume, flow, emission, outside, minutes):
    """Exact well-mixed balance at constant source and flow, ppm."""
    if not all(math.isfinite(x) for x in (people, volume, flow, emission, outside)):
        return math.nan
    into_ppm = 1000 * people * emission
    if flow == 0:
        return co2 + into_ppm * minutes / (60 * volume)
    fraction = -math.expm1(-flow * minutes / (60 * volume))
    return co2 + ((outside - co2) + into_ppm / flow) * fraction


def extended_row(base, context, minutes):
    room = context.get("room") or {}
    if not isinstance(room, dict):
        raise FeatureError("room must be an object")
    co2, delta5, delta10 = base[0], base[8], base[9]
    span = optional_number(context.get("lookback_minutes"), 10, 12)
    people = optional_number(room.get("people"))
    volume = optional_number(room.get("volumeM3"), 1e-3)
    flow = optional_number(room.get("flowM3h"))
    emission = optional_number(room.get("generationLph"))
    outside = optional_number(room.get("outdoorCo2"))
    fan = context.get("ventilation_on")
    speed = optional_number(room.get("speed", 1), 1, 60)
    return [
        *base,
        co2 - (delta5 + delta10) / 3,
        delta10 / (span if math.isfinite(span) else 10),
        optional_number(context.get("weekday"), 0, 6),
        float(fan) if type(fan) is bool else math.nan,
        people,
        optional_number(context.get("people_change_5min"), -math.inf),
        optional_number(room.get("confidence"), 0, 1),
        volume,
        flow,
        emission,
        outside,
        people / volume,
        flow / volume,
        speed,
        optional_number(room.get("windowPercent"), 0, 100),
        physical_co2(co2, people, volume, flow, emission, outside, minutes * speed),
    ]


def server_matrix(rows, minutes):
    matrix, target = rows_to_matrix(rows)
    return [
        extended_row(base, row.get("context", {}), minutes)
        for base, row in zip(matrix, rows)
    ], target
