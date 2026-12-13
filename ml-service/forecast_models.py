"""Bounded, CPU-only estimators with shared preprocessing at fit and prediction."""

import numpy as np
from sklearn.ensemble import (
    ExtraTreesRegressor,
    RandomForestRegressor,
    HistGradientBoostingRegressor,
)
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LinearRegression, Ridge
from sklearn.neighbors import KNeighborsRegressor
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from feature_schema import FEATURE_NAMES, SERVER_NAMES

SEED = 42
# Ordered by implementation complexity. This deterministic cost proxy is
# preferable to timing noise when comparing nearly indistinguishable scores.
PARAMETERS = {
    "persistence": [None],
    "trend": [None],
    "physics": [None],
    "linear_regression": [None],
    "ridge": [1.0, 20.0],
    "hybrid": [1.0, 20.0],
    "knn": [9],
    "hist_gradient": [15],
    "extra_trees": [32],
    "random_forest": [32],
}


def standardized(estimator):
    return make_pipeline(
        SimpleImputer(strategy="median", add_indicator=True, keep_empty_features=True),
        StandardScaler(),
        estimator,
    )


def estimator(name, parameter, size):
    if name == "linear_regression":
        return LinearRegression()
    if name in ("ridge", "hybrid"):
        return standardized(Ridge(alpha=parameter))
    if name == "knn":
        return standardized(
            KNeighborsRegressor(n_neighbors=min(size, parameter), weights="distance")
        )
    if name == "hist_gradient":
        return HistGradientBoostingRegressor(
            max_iter=50,
            max_leaf_nodes=parameter,
            early_stopping=False,
            random_state=SEED,
        )
    if name in ("extra_trees", "random_forest"):
        tree = ExtraTreesRegressor if name == "extra_trees" else RandomForestRegressor
        return make_pipeline(
            SimpleImputer(
                strategy="median", add_indicator=True, keep_empty_features=True
            ),
            tree(
                n_estimators=parameter,
                min_samples_leaf=3,
                max_depth=10,
                random_state=SEED,
                n_jobs=1,
            ),
        )
    return None


class Forecast:
    def __init__(self, name, minutes, parameter):
        self.name = name
        self.minutes = minutes
        self.parameter = parameter

    def _base(self, x):
        if self.name == "persistence":
            return x[:, 0]
        trend = np.maximum(
            0, x[:, 0] + self.minutes * x[:, SERVER_NAMES.index("slope_ppm_min")]
        )
        if self.name == "trend":
            return trend
        physics = x[:, SERVER_NAMES.index("physical_co2")]
        return np.where(np.isfinite(physics), physics, trend)

    def _features(self, x):
        if self.name == "linear_regression":
            return x[:, : len(FEATURE_NAMES)]
        return x

    def fit(self, x, y):
        self.model = estimator(self.name, self.parameter, len(x))
        if self.model is not None:
            self.model.fit(
                self._features(x), y - self._base(x) if self.name == "hybrid" else y
            )
        return self

    def predict(self, x):
        x = np.asarray(x, dtype=float)
        if self.model is None:
            return self._base(x)
        pred = np.asarray(self.model.predict(self._features(x)))
        if self.name == "hybrid":
            pred = pred + self._base(x)
        return np.maximum(0, pred)
