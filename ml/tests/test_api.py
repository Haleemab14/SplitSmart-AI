"""HTTP tests for the category model service.

Missing-file cases use a temporary directory. The real Joblib artifact is only opened.
"""

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

import joblib
import pandas as pd
from fastapi.testclient import TestClient
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import Pipeline

ML_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ML_ROOT))

from app.main import (  # noqa: E402
    DEFAULT_METRICS_PATH,
    DEFAULT_MODEL_PATH,
    create_app,
)
from evaluate import normalize_description  # noqa: E402

VALID_BODY = {
    "description": "Coffee at a cafe",
    "amount": 12.50,
    "day_of_week": "Monday",
}
TEST_TOKEN = "unit-test-ml-token"


def accepted_metrics():
    return {
        "selected_model": "tfidf_linear_svc",
        "models": {
            "tfidf_linear_svc": {
                "acceptance": {"passed": True},
                "validation": {
                    "accuracy": 0.5,
                    "macro_f1": 0.5,
                    "weighted_f1": 0.5,
                },
            }
        },
    }


def write_json(directory: Path, name: str, payload: dict) -> Path:
    path = directory / name
    path.write_text(json.dumps(payload), encoding="utf-8")
    return path


class CategoryApiTests(unittest.TestCase):
    def setUp(self):
        self._temporary = tempfile.TemporaryDirectory()
        self.temp = Path(self._temporary.name)
        self._saved_token = os.environ.get("ML_SERVICE_TOKEN")
        os.environ["ML_SERVICE_TOKEN"] = TEST_TOKEN

    def tearDown(self):
        self._temporary.cleanup()
        if self._saved_token is None:
            os.environ.pop("ML_SERVICE_TOKEN", None)
        else:
            os.environ["ML_SERVICE_TOKEN"] = self._saved_token

    def _client(self, model_path: Path, metrics_path: Path) -> TestClient:
        return TestClient(create_app(model_path, metrics_path))

    def _predict(self, client: TestClient, body: dict, token: str | None = TEST_TOKEN):
        headers = {}
        if token is not None:
            headers["Authorization"] = f"Bearer {token}"
        return client.post("/predict", json=body, headers=headers)

    def test_valid_prediction_matches_saved_artifact(self):
        artifact = joblib.load(DEFAULT_MODEL_PATH)
        pipeline = artifact["pipeline"]
        frame = pd.DataFrame(
            [
                {
                    "description_norm": normalize_description(VALID_BODY["description"]),
                    "amount": VALID_BODY["amount"],
                    "day_of_week": VALID_BODY["day_of_week"],
                }
            ]
        )
        expected_category = str(pipeline.predict(frame)[0])
        expected_score = float(
            pipeline.decision_function(frame)[0][
                list(pipeline.named_steps["classifier"].classes_).index(expected_category)
            ]
        )
        metrics = json.loads(DEFAULT_METRICS_PATH.read_text(encoding="utf-8"))
        validation = metrics["models"]["tfidf_linear_svc"]["validation"]

        with self._client(DEFAULT_MODEL_PATH, DEFAULT_METRICS_PATH) as client:
            response = self._predict(client, VALID_BODY)

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["predicted_category"], expected_category)
        self.assertEqual(body["model_name"], "tfidf_linear_svc")
        self.assertEqual(
            body["model_version"],
            f"tfidf_linear_svc-seed{artifact['seed']}-rows{artifact['training_rows']}",
        )
        self.assertEqual(body["validation_accuracy"], validation["accuracy"])
        self.assertEqual(body["validation_macro_f1"], validation["macro_f1"])
        self.assertEqual(body["validation_weighted_f1"], validation["weighted_f1"])
        self.assertNotIn("probability", body)
        self.assertNotIn("confidence", body)
        self.assertAlmostEqual(body["prediction_score"], expected_score)

    def test_empty_description(self):
        with self._client(DEFAULT_MODEL_PATH, DEFAULT_METRICS_PATH) as client:
            empty = self._predict(client, {**VALID_BODY, "description": ""})
            blank = self._predict(client, {**VALID_BODY, "description": "   "})
        self.assertEqual(empty.status_code, 422)
        self.assertEqual(blank.status_code, 422)

    def test_invalid_amount(self):
        with self._client(DEFAULT_MODEL_PATH, DEFAULT_METRICS_PATH) as client:
            negative = self._predict(client, {**VALID_BODY, "amount": -12.5})
            zero = self._predict(client, {**VALID_BODY, "amount": 0})
            text = self._predict(client, {**VALID_BODY, "amount": "twelve"})
        self.assertEqual(negative.status_code, 422)
        self.assertEqual(zero.status_code, 422)
        self.assertEqual(text.status_code, 422)

    def test_invalid_day(self):
        with self._client(DEFAULT_MODEL_PATH, DEFAULT_METRICS_PATH) as client:
            response = self._predict(client, {**VALID_BODY, "day_of_week": "Funday"})
        self.assertEqual(response.status_code, 422)

    def test_rejects_transaction_id_and_category(self):
        with self._client(DEFAULT_MODEL_PATH, DEFAULT_METRICS_PATH) as client:
            transaction = self._predict(client, {**VALID_BODY, "transaction_id": 10})
            category = self._predict(client, {**VALID_BODY, "category": "Travel"})
        self.assertEqual(transaction.status_code, 422)
        self.assertEqual(category.status_code, 422)

    def test_missing_model_file(self):
        metrics_path = write_json(self.temp, "metrics.json", accepted_metrics())
        with self._client(self.temp / "missing.joblib", metrics_path) as client:
            health = client.get("/health")
            predict = self._predict(client, VALID_BODY)
        self.assertEqual(health.status_code, 200)
        self.assertFalse(health.json()["modelLoaded"])
        self.assertEqual(predict.status_code, 503)
        self.assertTrue(DEFAULT_MODEL_PATH.is_file())

    def test_missing_metrics_file(self):
        with self._client(DEFAULT_MODEL_PATH, self.temp / "missing.json") as client:
            health = client.get("/health")
            predict = self._predict(client, VALID_BODY)
        self.assertFalse(health.json()["modelLoaded"])
        self.assertEqual(predict.status_code, 503)
        self.assertTrue(DEFAULT_METRICS_PATH.is_file())

    def test_acceptance_passed_false(self):
        payload = accepted_metrics()
        payload["models"]["tfidf_linear_svc"]["acceptance"]["passed"] = False
        metrics_path = write_json(self.temp, "metrics.json", payload)
        with self._client(DEFAULT_MODEL_PATH, metrics_path) as client:
            health = client.get("/health")
            predict = self._predict(client, VALID_BODY)
        self.assertFalse(health.json()["modelLoaded"])
        self.assertEqual(predict.status_code, 503)
        self.assertNotIn("predicted_category", predict.json())

    def test_wrong_model_type(self):
        other_metrics = {
            "selected_model": "tfidf_logistic_regression",
            "models": {
                "tfidf_logistic_regression": {
                    "acceptance": {"passed": True},
                    "validation": {
                        "accuracy": 0.9,
                        "macro_f1": 0.9,
                        "weighted_f1": 0.9,
                    },
                }
            },
        }
        metrics_path = write_json(self.temp, "other-metrics.json", other_metrics)
        with self._client(DEFAULT_MODEL_PATH, metrics_path) as client:
            self.assertFalse(client.get("/health").json()["modelLoaded"])
            self.assertEqual(self._predict(client, VALID_BODY).status_code, 503)

        disguised = self.temp / "disguised.joblib"
        joblib.dump(
            {
                "model_type": "tfidf_linear_svc",
                "features": ["description_norm", "amount", "day_of_week"],
                "excluded_features": ["transaction_id"],
                "metrics_are_out_of_fold": True,
                "seed": 42,
                "training_rows": 10,
                "pipeline": Pipeline([("classifier", LogisticRegression())]),
            },
            disguised,
        )
        linear_metrics = write_json(self.temp, "linear-metrics.json", accepted_metrics())
        with self._client(disguised, linear_metrics) as client:
            self.assertFalse(client.get("/health").json()["modelLoaded"])
            self.assertEqual(self._predict(client, VALID_BODY).status_code, 503)

    def test_health_with_model_loaded(self):
        metrics = json.loads(DEFAULT_METRICS_PATH.read_text(encoding="utf-8"))
        validation = metrics["models"]["tfidf_linear_svc"]["validation"]
        with self._client(DEFAULT_MODEL_PATH, DEFAULT_METRICS_PATH) as client:
            response = client.get("/health")
        body = response.json()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(body["status"], "ok")
        self.assertTrue(body["modelLoaded"])
        self.assertEqual(body["model_name"], "tfidf_linear_svc")
        loaded = joblib.load(DEFAULT_MODEL_PATH)
        self.assertEqual(
            body["model_version"],
            f"tfidf_linear_svc-seed{loaded['seed']}-rows{loaded['training_rows']}",
        )
        self.assertEqual(body["validation_accuracy"], validation["accuracy"])
        self.assertEqual(body["validation_macro_f1"], validation["macro_f1"])
        self.assertEqual(body["validation_weighted_f1"], validation["weighted_f1"])
        encoded = json.dumps(body)
        self.assertNotIn("joblib", encoded.lower())
        self.assertNotIn(str(DEFAULT_MODEL_PATH), encoded)
        self.assertNotIn("message", body)

    def test_health_without_model(self):
        with self._client(self.temp / "missing.joblib", self.temp / "missing.json") as client:
            response = client.get("/health")
        body = response.json()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(body["status"], "ok")
        self.assertEqual(body["service"], "splitsmart-ml")
        self.assertFalse(body["modelLoaded"])
        self.assertEqual(body["message"], "No trained model is available.")
        self.assertNotIn("model_name", body)
        self.assertNotIn("model_version", body)
        self.assertNotIn("validation_accuracy", body)

    def test_missing_or_incorrect_token_is_rejected(self):
        with self._client(DEFAULT_MODEL_PATH, DEFAULT_METRICS_PATH) as client:
            missing = self._predict(client, VALID_BODY, token=None)
            incorrect = self._predict(client, VALID_BODY, token="incorrect-token")
        self.assertEqual(missing.status_code, 401)
        self.assertEqual(incorrect.status_code, 401)
        self.assertEqual(missing.json(), {"detail": "Unauthorized."})
        self.assertEqual(incorrect.json(), {"detail": "Unauthorized."})
        encoded = json.dumps(missing.json()) + json.dumps(incorrect.json())
        self.assertNotIn(TEST_TOKEN, encoded)
        self.assertNotIn("incorrect-token", encoded)

    def test_unconfigured_token_rejects_prediction(self):
        os.environ.pop("ML_SERVICE_TOKEN", None)
        with self._client(DEFAULT_MODEL_PATH, DEFAULT_METRICS_PATH) as client:
            response = self._predict(client, VALID_BODY)
            health = client.get("/health")
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()["detail"], "The category service is not configured.")
        self.assertNotIn("predicted_category", response.json())
        self.assertNotIn(TEST_TOKEN, json.dumps(response.json()))
        self.assertEqual(health.status_code, 200)

    def test_health_stays_public(self):
        with self._client(DEFAULT_MODEL_PATH, DEFAULT_METRICS_PATH) as client:
            response = client.get("/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["status"], "ok")
        self.assertNotIn(TEST_TOKEN, json.dumps(response.json()))

    def test_ready_requires_a_loaded_model(self):
        with self._client(self.temp / "missing.joblib", self.temp / "missing.json") as client:
            unavailable = client.get("/ready")
        self.assertEqual(unavailable.status_code, 503)
        self.assertNotIn(TEST_TOKEN, json.dumps(unavailable.json()))

        with self._client(DEFAULT_MODEL_PATH, DEFAULT_METRICS_PATH) as client:
            ready = client.get("/ready")
        self.assertEqual(ready.status_code, 200)
        self.assertEqual(ready.json(), {"status": "ready", "modelLoaded": True})
        self.assertNotIn(TEST_TOKEN, json.dumps(ready.json()))

    def test_natural_language_categories_and_uncertainty(self):
        from evaluate import normalize_description

        cases = [
            ("Uber ride", 12, "Monday", "Transportation"),
            ("Netflix monthly subscription", 15, "Monday", "Subscriptions"),
            ("Spotify monthly subscription", 10, "Sunday", "Subscriptions"),
            ("Dinner", 12, "Monday", "Food & Dining"),
            ("Dinner at a restaurant", 12, "Monday", "Food & Dining"),
            ("Grocery shopping", 45, "Tuesday", "Groceries"),
            ("Electricity bill", 80, "Wednesday", "Bills & Utilities"),
            ("Hotel booking", 150, "Thursday", "Travel"),
            ("Pharmacy medicine", 20, "Friday", "Health & Fitness"),
            ("Movie tickets", 25, "Saturday", "Entertainment"),
        ]
        varied = [
            ("weekly supermarket trip", 58.20, "Saturday", "Groceries", True),
            ("AT&T wireless payment", 88, "Friday", "Bills & Utilities", False),
            ("paid the power company", 96.50, "Thursday", "Bills & Utilities", True),
            ("cab to the station", 19, "Thursday", "Transportation", False),
        ]
        with self._client(DEFAULT_MODEL_PATH, DEFAULT_METRICS_PATH) as client:
            for description, amount, day, expected in cases:
                response = self._predict(client, {
                    "description": description,
                    "amount": amount,
                    "day_of_week": day,
                })
                body = response.json()
                self.assertEqual(response.status_code, 200, description)
                self.assertEqual(body["predicted_category"], expected, description)
                self.assertFalse(body["uncertain"], description)
                self.assertNotIn("review_message", body)
            for description, amount, day, expected, uncertain in varied:
                response = self._predict(client, {
                    "description": description,
                    "amount": amount,
                    "day_of_week": day,
                })
                body = response.json()
                self.assertEqual(response.status_code, 200, description)
                self.assertEqual(body["predicted_category"], expected, description)
                self.assertEqual(body["uncertain"], uncertain, description)

            ambiguous = self._predict(client, {
                "description": "qqqq zzz expense note",
                "amount": 20,
                "day_of_week": "Monday",
            })
        ambiguous_body = ambiguous.json()
        self.assertEqual(ambiguous.status_code, 200)
        self.assertTrue(ambiguous_body["uncertain"])
        self.assertIn("not saved", ambiguous_body["review_message"].lower())
        self.assertIn("predicted_category", ambiguous_body)
        self.assertEqual(
            normalize_description("AT&T wireless payment"),
            "att wireless payment",
        )
        self.assertNotIn(" at ", f" {normalize_description('AT&T wireless')} ")
        self.assertIn(" at ", f" {normalize_description('Dinner at a restaurant')} ")


if __name__ == "__main__":
    unittest.main()
