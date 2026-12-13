"""Forward-only splits and paired studies. No model selection on the holdout."""

from datetime import timedelta
import numpy as np
from sklearn.metrics import r2_score
from sklearn.linear_model import Ridge

from feature_schema import optional_number, SERVER_NAMES
from forecast_models import PARAMETERS, Forecast, standardized

THRESHOLD = 1000


def label_time(row):
    return row.get("target_timestamp", row["timestamp"])


def split(rows):
    end = int(0.8 * len(rows))
    development = [
        i for i in range(end) if label_time(rows[i]) < rows[end]["timestamp"]
    ]
    if len(development) < 2:
        raise ValueError("insufficient independent training rows after temporal purge")
    # Leave room for at least 2 training labels even on short series.
    start = max(
        len(development) // 2,
        next(
            (i for i in development if rows[i]["timestamp"] > label_time(rows[1])),
            len(development),
        ),
    )
    folds = []
    for valid in np.array_split(development[start:], 3):
        if not len(valid):
            break
        train = [
            i for i in development if label_time(rows[i]) < rows[valid[0]]["timestamp"]
        ]
        if len(train) >= 2:
            folds.append((train, valid))
    return development, folds, np.arange(end, len(rows))


def rmse(actual, predicted):
    return float(np.sqrt(np.mean(np.square(actual - predicted))))


def selected_methods(requested):
    if requested is None:
        return list(PARAMETERS)
    if not isinstance(requested, list) or len(requested) > len(PARAMETERS) or any(
        not isinstance(name, str) or name not in PARAMETERS for name in requested
    ):
        raise ValueError("Недопустимый список алгоритмов")
    # Keep the paired baseline and linear firmware export for every run.
    return [name for name in PARAMETERS if name in requested or name in ("persistence", "linear_regression")]


def choose(x, y, folds, minutes, has_physics=True, methods=None):
    enabled = selected_methods(methods)
    validations = {}
    for complexity, (name, parameters) in enumerate(PARAMETERS.items()):
        if name not in enabled:
            continue
        if not has_physics and name in ("physics", "hybrid"):
            continue
        best = None
        for parameter in parameters:
            scores = []
            for train, valid in folds:
                model = Forecast(name, minutes, parameter).fit(x[train], y[train])
                scores.append(rmse(y[valid], model.predict(x[valid])))
            mean = float(np.mean(scores)) if scores else None
            deviation = float(np.std(scores)) if scores else None
            score = mean + 0.1 * deviation if scores else None
            if best is None or score < best["score"]:
                best = dict(
                    parameter=parameter,
                    folds=scores,
                    mean=mean,
                    deviation=deviation,
                    score=score,
                    complexity=complexity,
                )
            if not scores:
                break
        validations[name] = best
    # When history cannot sustain even a single independent fold, a fixed
    # comparator is reported. The test period must never become validation.
    if not folds:
        return "persistence", list(validations), validations
    ranked = sorted(validations, key=lambda n: validations[n]["score"])
    cutoff = validations[ranked[0]]["score"] * 1.01 + 1e-8
    selected = next(n for n, result in validations.items() if result["score"] <= cutoff)
    return selected, [selected] + [n for n in ranked if n != selected], validations


def crossing_errors(times, actual, prediction):
    def events(values):
        return [
            t
            for i, t in enumerate(times)
            if i
            and times[i - 1] < t <= times[i - 1] + timedelta(minutes=5)
            and values[i - 1] < THRESHOLD <= values[i]
        ]

    measured, predicted = events(actual), events(prediction)
    offsets = []
    for time in measured:
        if not predicted:
            break
        closest = min(predicted, key=lambda t: abs(t - time))
        if abs(closest - time) <= timedelta(minutes=30):
            offsets.append(abs(closest - time).total_seconds() / 60)
            predicted.remove(closest)
    return dict(
        crossing_mae_min=float(np.mean(offsets)) if offsets else None,
        paired=len(offsets),
        missed=len(measured) - len(offsets),
        extra=len(predicted),
    )


def metrics(actual, predicted):
    absolute = np.abs(actual - predicted)
    return dict(
        mae=float(np.mean(absolute)),
        rmse=rmse(actual, predicted),
        r2=float(r2_score(actual, predicted)) if np.ptp(actual) > 0 else None,
        p95=float(np.percentile(absolute, 95)),
        samples=len(actual),
    )


def ablations(rows, x, y, train, test):
    """Fixed ridge for each arm. Camera and labels are never inputs to the production model together."""
    output = {}
    index = SERVER_NAMES.index

    def paired(arms, eligible, holdout=None):
        fit = [i for i in train if eligible[i]]
        evaluate = [i for i in test if eligible[i] and (holdout is None or holdout[i])]
        if len(fit) < 2 or not evaluate:
            return
        for key, matrix in arms.items():
            regressor = standardized(Ridge(alpha=1.0))
            regressor.fit(matrix[fit], y[fit])
            pred = np.maximum(0, regressor.predict(matrix[evaluate]))
            output[key] = dict(train_rows=len(fit), **metrics(y[evaluate], pred))

    # Old rows with no room context are handled as missing, never zero.
    rooms = [r.get("context", {}).get("room", {}) for r in rows]
    actual = np.asarray([optional_number(r.get("actualPeople")) for r in rooms])
    vision = np.asarray([optional_number(r.get("virtualPeople", r.get("cameraPeople"))) for r in rooms])
    volumes = x[:, index("volume_m3")]
    joint = np.isfinite(actual) & np.isfinite(vision)
    past_and_weather = np.delete(
        x,
        [
            index(n)
            for n in (
                "people",
                "people_change_5min",
                "confidence",
                "people_per_m3",
                "physical_co2",
            )
        ],
        axis=1,
    )

    def people_matrix(count):
        return np.column_stack((past_and_weather, count, count / volumes))

    if np.count_nonzero(joint[train]) >= 2 and joint[test].any():
        paired(
            {
                "without_people": past_and_weather,
                "known_people": people_matrix(actual),
                "camera_people": people_matrix(vision),
            },
            joint,
        )
    else:
        paired(
            {"without_people": past_and_weather, "known_people": people_matrix(actual)},
            np.isfinite(actual),
        )
    without_volume = np.delete(
        x,
        [index(n) for n in ("volume_m3", "people_per_m3", "ach", "physical_co2")],
        axis=1,
    )
    eligible = np.isfinite(volumes)
    paired({"without_volume": without_volume, "with_volume": x}, eligible)
    unseen = ~np.isin(volumes, volumes[train])
    paired(
        {"unseen_without_volume": without_volume, "unseen_with_volume": x},
        eligible,
        unseen,
    )
    return output


def diagnostics(times, actual, prediction):
    errors = np.abs(actual - prediction)
    labels = [0, 10, 25, 50, 100, 200]
    counts = np.histogram(errors, bins=labels + [np.inf])[0]
    indices = np.linspace(0, len(actual) - 1, num=min(len(actual), 200), dtype=int)
    return dict(
        histogram=[dict(from_ppm=l, count=int(n)) for l, n in zip(labels, counts)],
        timeline=[
            dict(
                gap=bool(
                    k
                    and any(
                        times[j] - times[j - 1] > timedelta(minutes=5)
                        for j in range(indices[k - 1] + 1, i + 1)
                    )
                ),
                target_time=times[i].isoformat(),
                actual=float(actual[i]),
                forecast=float(prediction[i]),
            )
            for k, i in enumerate(indices)
        ],
    )
