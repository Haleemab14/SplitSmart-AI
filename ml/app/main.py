"""SplitSmart ML service.

The category pipeline is loaded at startup only when the metrics file says the
accepted model is tfidf_linear_svc. Otherwise prediction stays unavailable.
"""

import hashlib
import hmac
import json
import logging
import math
import os
import sys
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import joblib
import pandas as pd
from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel, ConfigDict, field_validator
from sklearn.pipeline import Pipeline
from sklearn.svm import LinearSVC

from evaluate import normalize_description

LOGGER = logging.getLogger("splitsmart.ml")
ML_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_MODEL_PATH = ML_ROOT / "models" / "category_classifier.joblib"
DEFAULT_METRICS_PATH = ML_ROOT / "models" / "category_metrics.json"
ACCEPTED_MODEL = "tfidf_linear_svc"
FEATURE_COLUMNS = ["description_norm", "amount", "day_of_week"]
WEEKDAYS = (
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday",
)
MODEL_UNAVAILABLE = "No trained model is available."
SERVICE_NOT_CONFIGURED = "The category service is not configured."
UNAUTHORIZED = "Unauthorized."


def configured_service_token() -> str | None:
    """Shared secret from the environment. Empty values are treated as unset."""
    value = os.environ.get("ML_SERVICE_TOKEN")
    if not isinstance(value, str):
        return None
    token = value.strip()
    return token or None


def bearer_token(header: str) -> str | None:
    prefix = "bearer "
    if len(header) <= len(prefix) or header[: len(prefix)].lower() != prefix:
        return None
    token = header[len(prefix) :]
    if not token or any(character.isspace() for character in token):
        return None
    return token


def tokens_match(presented: str, expected: str) -> bool:
    presented_digest = hashlib.sha256(presented.encode("utf-8")).digest()
    expected_digest = hashlib.sha256(expected.encode("utf-8")).digest()
    return hmac.compare_digest(presented_digest, expected_digest)


def require_service_token(request: Request) -> None:
    expected = configured_service_token()
    if expected is None:
        raise HTTPException(status_code=503, detail=SERVICE_NOT_CONFIGURED)
    presented = bearer_token(request.headers.get("authorization", ""))
    if presented is None or not tokens_match(presented, expected):
        raise HTTPException(status_code=401, detail=UNAUTHORIZED)


@dataclass(frozen=True)
class LoadedModel:
    pipeline: Pipeline
    model_name: str
    model_version: str
    validation_accuracy: float
    validation_macro_f1: float
    validation_weighted_f1: float
    minimum_winning_margin: float
    minimum_margin_gap: float


def _finite_unit_interval(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    number = float(value)
    if not math.isfinite(number) or not 0.0 <= number <= 1.0:
        return None
    return number


def _rejection(reason: str) -> None:
    LOGGER.warning("Category model was not loaded: %s", reason)


def load_accepted_model(model_path: Path, metrics_path: Path) -> LoadedModel | None:
    """Return the accepted pipeline, or None when the files do not qualify."""
    if not metrics_path.is_file():
        _rejection("metrics file is missing")
        return None
    if not model_path.is_file():
        _rejection("model file is missing")
        return None

    try:
        metrics = json.loads(metrics_path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError):
        _rejection("metrics file is unreadable")
        return None
    if not isinstance(metrics, dict):
        _rejection("metrics file has the wrong shape")
        return None
    if metrics.get("selected_model") != ACCEPTED_MODEL:
        _rejection("metrics selected a different model")
        return None

    record = metrics.get("models")
    if not isinstance(record, dict):
        _rejection("metrics file has no model record")
        return None
    selected = record.get(ACCEPTED_MODEL)
    if not isinstance(selected, dict):
        _rejection("metrics file has no record for the accepted model")
        return None
    acceptance = selected.get("acceptance")
    if not isinstance(acceptance, dict) or acceptance.get("passed") is not True:
        _rejection("acceptance.passed is not true")
        return None
    validation = selected.get("validation")
    if not isinstance(validation, dict):
        _rejection("validation metrics are missing")
        return None
    accuracy = _finite_unit_interval(validation.get("accuracy"))
    macro_f1 = _finite_unit_interval(validation.get("macro_f1"))
    weighted_f1 = _finite_unit_interval(validation.get("weighted_f1"))
    if accuracy is None or macro_f1 is None or weighted_f1 is None:
        _rejection("validation metrics are invalid")
        return None

    try:
        artifact = joblib.load(model_path)
    except Exception:
        _rejection("model file could not be read")
        return None
    if not isinstance(artifact, dict) or artifact.get("model_type") != ACCEPTED_MODEL:
        _rejection("artifact model type does not match tfidf_linear_svc")
        return None
    if artifact.get("features") != FEATURE_COLUMNS:
        _rejection("artifact features do not match the training columns")
        return None
    if artifact.get("excluded_features") != ["transaction_id"]:
        _rejection("artifact exclusions do not match the training run")
        return None
    if artifact.get("metrics_are_out_of_fold") is not True:
        _rejection("artifact metrics are not marked as out-of-fold")
        return None
    seed = artifact.get("seed")
    training_rows = artifact.get("training_rows")
    if isinstance(seed, bool) or not isinstance(seed, int):
        _rejection("artifact seed is missing")
        return None
    if isinstance(training_rows, bool) or not isinstance(training_rows, int) or training_rows < 1:
        _rejection("artifact training row count is missing")
        return None

    pipeline = artifact.get("pipeline")
    classifier = None
    if isinstance(pipeline, Pipeline):
        classifier = pipeline.named_steps.get("classifier")
    if not isinstance(classifier, LinearSVC) or not hasattr(pipeline, "decision_function"):
        _rejection("artifact classifier is not the trained LinearSVC")
        return None

    uncertainty = artifact.get("uncertainty")
    minimum_winning_margin = -math.inf
    minimum_margin_gap = 0.0
    if isinstance(uncertainty, dict):
        winning = uncertainty.get("minimum_winning_margin")
        gap = uncertainty.get("minimum_margin_gap")
        if isinstance(winning, (int, float)) and not isinstance(winning, bool) and math.isfinite(float(winning)):
            minimum_winning_margin = float(winning)
        if isinstance(gap, (int, float)) and not isinstance(gap, bool) and math.isfinite(float(gap)) and float(gap) >= 0:
            minimum_margin_gap = float(gap)

    return LoadedModel(
        pipeline=pipeline,
        model_name=ACCEPTED_MODEL,
        model_version=f"{ACCEPTED_MODEL}-seed{seed}-rows{training_rows}",
        validation_accuracy=accuracy,
        validation_macro_f1=macro_f1,
        validation_weighted_f1=weighted_f1,
        minimum_winning_margin=minimum_winning_margin,
        minimum_margin_gap=minimum_margin_gap,
    )


def _positive_amount(value: Any) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError("amount must be a finite number greater than zero")
    number = float(value)
    if not math.isfinite(number) or number <= 0:
        raise ValueError("amount must be a finite number greater than zero")
    return number


class PredictRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    description: str
    amount: float
    day_of_week: str

    @field_validator("amount", mode="before")
    @classmethod
    def amount_is_positive(cls, value: Any) -> float:
        return _positive_amount(value)

    @field_validator("description")
    @classmethod
    def description_has_text(cls, value: str) -> str:
        if not normalize_description(value):
            raise ValueError("description must contain text")
        return value

    @field_validator("day_of_week")
    @classmethod
    def day_is_a_weekday(cls, value: str) -> str:
        canonical = {day.lower(): day for day in WEEKDAYS}.get(value.strip().lower())
        if canonical is None:
            raise ValueError(
                "day_of_week must be Monday, Tuesday, Wednesday, Thursday, Friday, Saturday, or Sunday"
            )
        return canonical


class PredictResponse(BaseModel):
    predicted_category: str
    model_name: str
    model_version: str
    validation_accuracy: float
    validation_macro_f1: float
    validation_weighted_f1: float
    prediction_score: float | None = None
    uncertain: bool = False
    review_message: str | None = None


def class_margins(pipeline: Pipeline, frame: pd.DataFrame) -> tuple[str, float, float] | None:
    """Return the top class, its LinearSVC margin, and the gap to the runner-up.

    Margins are not probabilities.
    """
    try:
        scores = pipeline.decision_function(frame)
        classes = list(pipeline.named_steps["classifier"].classes_)
    except Exception:
        return None
    row = scores[0]
    try:
        values = [float(value) for value in row]
    except (TypeError, ValueError):
        return None
    if len(values) < 2 or len(values) != len(classes) or any(not math.isfinite(value) for value in values):
        return None
    order = sorted(range(len(values)), key=lambda index: values[index], reverse=True)
    winning = values[order[0]]
    gap = winning - values[order[1]]
    return classes[order[0]], winning, gap


def decision_score(pipeline: Pipeline, frame: pd.DataFrame, predicted: str) -> float | None:
    """LinearSVC margin for the predicted class. This is not a probability."""
    summary = class_margins(pipeline, frame)
    if summary is None or summary[0] != predicted:
        return None
    return summary[1]


def create_app(
    model_path: Path | None = None,
    metrics_path: Path | None = None,
) -> FastAPI:
    resolved_model = Path(model_path) if model_path is not None else DEFAULT_MODEL_PATH
    resolved_metrics = Path(metrics_path) if metrics_path is not None else DEFAULT_METRICS_PATH

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if configured_service_token() is None:
            LOGGER.warning("ML_SERVICE_TOKEN is not configured. Category prediction is disabled.")
        app.state.loaded = load_accepted_model(resolved_model, resolved_metrics)
        yield
        app.state.loaded = None

    app = FastAPI(title="SplitSmart ML", version="0.1.0", lifespan=lifespan)
    app.state.loaded = None

    @app.get("/health")
    def health(request: Request) -> dict[str, Any]:
        loaded = getattr(request.app.state, "loaded", None)
        body: dict[str, Any] = {
            "status": "ok",
            "service": "splitsmart-ml",
            "modelLoaded": isinstance(loaded, LoadedModel),
            "python": sys.version.split()[0],
        }
        if not isinstance(loaded, LoadedModel):
            body["message"] = MODEL_UNAVAILABLE
            return body
        body["model_name"] = loaded.model_name
        body["model_version"] = loaded.model_version
        body["validation_accuracy"] = loaded.validation_accuracy
        body["validation_macro_f1"] = loaded.validation_macro_f1
        body["validation_weighted_f1"] = loaded.validation_weighted_f1
        return body

    @app.get("/ready")
    def ready(request: Request) -> dict[str, Any]:
        loaded = getattr(request.app.state, "loaded", None)
        if not isinstance(loaded, LoadedModel):
            raise HTTPException(status_code=503, detail=MODEL_UNAVAILABLE)
        return {"status": "ready", "modelLoaded": True}

    @app.post("/predict", response_model=PredictResponse, response_model_exclude_none=True)
    def predict(body: PredictRequest, request: Request) -> dict[str, Any]:
        require_service_token(request)
        loaded = getattr(request.app.state, "loaded", None)
        if not isinstance(loaded, LoadedModel):
            raise HTTPException(status_code=503, detail=MODEL_UNAVAILABLE)
        frame = pd.DataFrame(
            [
                {
                    "description_norm": normalize_description(body.description),
                    "amount": body.amount,
                    "day_of_week": body.day_of_week,
                }
            ]
        )
        predicted = str(loaded.pipeline.predict(frame)[0])
        summary = class_margins(loaded.pipeline, frame)
        if summary is not None and summary[0] != predicted:
            summary = None
        winning_margin = None if summary is None else summary[1]
        margin_gap = None if summary is None else summary[2]
        uncertain = summary is None or (
            winning_margin < loaded.minimum_winning_margin
            or margin_gap < loaded.minimum_margin_gap
        )
        payload: dict[str, Any] = {
            "predicted_category": predicted,
            "model_name": loaded.model_name,
            "model_version": loaded.model_version,
            "validation_accuracy": loaded.validation_accuracy,
            "validation_macro_f1": loaded.validation_macro_f1,
            "validation_weighted_f1": loaded.validation_weighted_f1,
            "uncertain": uncertain,
        }
        if winning_margin is not None:
            payload["prediction_score"] = winning_margin
        if uncertain:
            payload["review_message"] = (
                "This category suggestion is uncertain and was not saved. "
                "Review the description before relying on it."
            )
        return payload

    return app


app = create_app()
