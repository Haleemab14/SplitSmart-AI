"""Train and compare expense-category classifiers on train.csv only.

Validation predictions are out-of-fold. Training-set accuracy is not reported.
"""

import json
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.base import clone
from sklearn.compose import ColumnTransformer
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler
from sklearn.svm import LinearSVC

from evaluate import (
    KEYWORD_CROSSWALK,
    conflicting_description_report,
    keyword_category,
    keyword_category_crosswalk,
    normalize_description,
    score_predictions,
)

SEED = 42
N_SPLITS = 5
ROOT = Path(__file__).resolve().parent
TRAIN_PATH = ROOT / "data" / "raw" / "train.csv"
MODEL_DIR = ROOT / "models"
METRICS_PATH = MODEL_DIR / "category_metrics.json"
MODEL_PATH = MODEL_DIR / "category_classifier.joblib"
REPORT_PATH = ROOT / "MODEL_REPORT.md"
MACRO_F1_MINIMUM = 0.65

FEATURE_COLUMNS = ["description_norm", "amount", "day_of_week"]


def load_training_frame():
    frame = pd.read_csv(TRAIN_PATH)
    expected = {
        "transaction_id",
        "date",
        "description",
        "amount",
        "day_of_week",
        "category",
    }
    missing = expected.difference(frame.columns)
    if missing:
        raise SystemExit(f"train.csv is missing columns: {sorted(missing)}")
    frame = frame.copy()
    frame["description_norm"] = frame["description"].map(normalize_description)
    frame["amount"] = pd.to_numeric(frame["amount"], errors="raise")
    return frame


def make_features():
    return ColumnTransformer(
        transformers=[
            (
                "description",
                TfidfVectorizer(ngram_range=(1, 2), min_df=1, sublinear_tf=True),
                "description_norm",
            ),
            ("amount", StandardScaler(), ["amount"]),
            (
                "day_of_week",
                OneHotEncoder(handle_unknown="ignore"),
                ["day_of_week"],
            ),
        ],
        remainder="drop",
    )


def make_logistic_regression():
    return Pipeline(
        steps=[
            ("features", make_features()),
            (
                "classifier",
                LogisticRegression(
                    max_iter=2000,
                    class_weight="balanced",
                    solver="saga",
                    random_state=SEED,
                ),
            ),
        ]
    )


def make_linear_svc():
    return Pipeline(
        steps=[
            ("features", make_features()),
            (
                "classifier",
                LinearSVC(
                    class_weight="balanced",
                    dual="auto",
                    random_state=SEED,
                    max_iter=5000,
                ),
            ),
        ]
    )


def out_of_fold_predictions(frame, estimator):
    labels = frame["category"].to_numpy()
    groups = frame["description_norm"].to_numpy()
    splitter = StratifiedGroupKFold(
        n_splits=N_SPLITS,
        shuffle=True,
        random_state=SEED,
    )
    predictions = np.empty(len(frame), dtype=object)
    folds = []
    features = frame[FEATURE_COLUMNS]

    for fold_number, (train_index, valid_index) in enumerate(
        splitter.split(features, labels, groups),
        start=1,
    ):
        train_groups = set(groups[train_index])
        valid_groups = set(groups[valid_index])
        if not train_groups.isdisjoint(valid_groups):
            raise RuntimeError("A normalized description leaked across the fold.")

        model = clone(estimator)
        model.fit(features.iloc[train_index], labels[train_index])
        predictions[valid_index] = model.predict(features.iloc[valid_index])
        folds.append(
            {
                "fold": fold_number,
                "validation_rows": int(len(valid_index)),
                "validation_descriptions": int(len(valid_groups)),
            }
        )

    if any(value is None for value in predictions):
        raise RuntimeError("Out-of-fold prediction did not cover every training row.")
    return predictions, folds


def acceptance(model_metrics, baseline_macro_f1):
    macro_f1 = model_metrics["macro_f1"]
    checks = {
        "macro_f1_at_least_0_65": macro_f1 >= MACRO_F1_MINIMUM,
        "macro_f1_exceeds_keyword_baseline": macro_f1 > baseline_macro_f1,
        "no_category_has_zero_recall": not model_metrics["zero_recall_categories"],
    }
    checks["passed"] = all(checks.values())
    return checks


def write_report(payload):
    selected = payload["selected_model"]
    lines = [
        "# Expense category model",
        "",
        "This file records one real training run. The metrics are out-of-fold validation scores on `train.csv`. They are not training-set scores, and `test.csv` was not used.",
        "",
        "## Dataset",
        "",
        "- Source: AuroraGate Expense Categorization Challenge, hosted by Shoroogh Ahmadi on Kaggle.",
        "- Training file: `ml/data/raw/train.csv` only.",
        "- License verification: not verified. The local files and the public competition overview do not name a dataset license. See `ml/DATASET_REPORT.md`.",
        "",
        "## Features and validation",
        "",
        "- Text feature: `description`, lowercased with whitespace collapsed. Digits and merchant tokens are kept.",
        "- Additional features: `amount` (scaled inside each fold) and `day_of_week` (one-hot encoded inside each fold).",
        "- Excluded: `transaction_id`. It numbers the official split and is not a spending feature.",
        "- Validation: 5-fold `StratifiedGroupKFold`, shuffle on, `random_state` 42.",
        "- Group: the normalized description, so every repeat of a description stays in one fold.",
        f"- Validation rows: {payload['validation']['validation_rows']}.",
        "",
        "## Models compared",
        "",
        "Both models use the same preprocessing pipeline.",
        "",
        "- TF-IDF (word unigrams and bigrams) + logistic regression (`solver='saga'`, `class_weight='balanced'`).",
        "- TF-IDF (word unigrams and bigrams) + `LinearSVC`, `class_weight='balanced'`.",
        "",
        "The keyword baseline is the existing `detectCategory` rule order from `backend/routes/analyticsRoutes.js` and `backend/services/finnyAi.js`. Those files were not edited. The rules emit Food, Transport, Entertainment, Shopping, Accommodation, Utilities, Health, or Other. AuroraGate uses ten different names, so the comparison below maps each rule output onto one AuroraGate name. That mapping is only for scoring:",
        "",
    ]
    for source, target in KEYWORD_CROSSWALK.items():
        lines.append(f"- `{source}` -> `{target}`")
    lines.extend(
        [
            "",
            "The Food rule also matches grocery words, and the Transport rule also matches travel words. After this mapping those rows are scored as Food & Dining or Transportation. Subscriptions has no rule, so unmatched text becomes Miscellaneous.",
            "",
        ]
    )
    exact = payload["keyword_baseline"]["exact_rule_labels_against_dataset_names"]
    lines.extend(
        [
            f"Scored with the rule names left unchanged, accuracy is {exact['accuracy']:.4f} and macro F1 is {exact['macro_f1']:.4f}. Only Entertainment and Shopping use the same string in both taxonomies, so that exact-name score is not a useful comparison. The acceptance check uses the crosswalk scores below.",
            "",
            "## Validation metrics",
            "",
            "| Model | Accuracy | Macro F1 | Weighted F1 | Zero-recall categories | Passed |",
            "| --- | ---: | ---: | ---: | --- | --- |",
        ]
    )
    baseline = payload["keyword_baseline"]["crosswalk_to_dataset_labels"]
    lines.append(
        "| Keyword rules (crosswalk) | "
        f"{baseline['accuracy']:.4f} | {baseline['macro_f1']:.4f} | "
        f"{baseline['weighted_f1']:.4f} | "
        f"{', '.join(baseline['zero_recall_categories']) or 'none'} | n/a |"
    )
    for name, result in payload["models"].items():
        metrics = result["validation"]
        lines.append(
            f"| {name} | {metrics['accuracy']:.4f} | {metrics['macro_f1']:.4f} | "
            f"{metrics['weighted_f1']:.4f} | "
            f"{', '.join(metrics['zero_recall_categories']) or 'none'} | "
            f"{'yes' if result['acceptance']['passed'] else 'no'} |"
        )
    lines.extend(
        [
            "",
            "Keyword rules after the crosswalk, on the same "
            f"{payload['validation']['validation_rows']} rows:",
            "",
            "| Category | Precision | Recall | F1 | Support |",
            "| --- | ---: | ---: | ---: | ---: |",
        ]
    )
    for label, row in baseline["per_category"].items():
        lines.append(
            f"| {label} | {row['precision']:.4f} | {row['recall']:.4f} | "
            f"{row['f1']:.4f} | {row['support']} |"
        )
    lines.extend(["", "### Per-category scores", ""])
    for name, result in payload["models"].items():
        lines.extend([f"#### {name}", "", "| Category | Precision | Recall | F1 | Support |", "| --- | ---: | ---: | ---: | ---: |"])
        for label, row in result["validation"]["per_category"].items():
            lines.append(
                f"| {label} | {row['precision']:.4f} | {row['recall']:.4f} | "
                f"{row['f1']:.4f} | {row['support']} |"
            )
        lines.append("")
        labels = result["validation"]["confusion_matrix"]["labels"]
        lines.append(
            "Confusion matrix rows are true labels and columns are predictions, in this order: "
            + ", ".join(labels)
            + "."
        )
        lines.append("")
        for row in result["validation"]["confusion_matrix"]["rows_are_true_labels"]:
            lines.append("- " + ", ".join(str(value) for value in row))
        lines.append("")

    conflict = payload["conflicting_descriptions"]
    lines.extend(
        [
            "## Conflicting labels",
            "",
            f"{conflict['descriptions']} normalized descriptions in `train.csv` have more than one category, covering {conflict['rows']} rows.",
            f"The best constant label for each of those descriptions would be right on {conflict['majority_label_ceiling_accuracy']:.4f} of those rows. A description-only classifier cannot beat that ceiling. The models below also use amount and weekday, and on these rows they still land under it.",
            "Keeping a description inside one fold prevents a repeated string from being both fitted and scored. It does not remove the contradiction: when the group is in the fitting fold, the same text is shown with different labels; when it is in the validation fold, the model has not seen that string.",
            "",
        ]
    )
    for name, metrics in conflict["models"].items():
        lines.append(
            f"- {name} on conflicting rows: accuracy {metrics['accuracy']:.4f}, "
            f"macro F1 {metrics['macro_f1']:.4f}."
        )
    lines.extend(
        [
            "",
            "## Acceptance",
            "",
            "A classifier is ready to consider for integration only when its out-of-fold macro F1 is at least 0.65, that score is higher than the crosswalk keyword baseline, and every category has recall above zero.",
            "",
        ]
    )
    if selected is None:
        lines.append("Neither model passed. No Joblib file was written.")
    else:
        chosen = payload["models"][selected]
        lines.append(
            f"`{selected}` passed. The saved pipeline was refit on all {payload['validation']['validation_rows']} training rows after the out-of-fold comparison. The metrics above are still the out-of-fold scores, not scores from that refit."
        )
        lines.append(f"Artifact: `{chosen['artifact']}`.")
    lines.extend(
        [
            "",
            "## Limitations",
            "",
            "- This is not a Kaggle leaderboard score. `test.csv` and `sample_submission.csv` were not used for training or model selection.",
            "- 1,120 official test rows reuse a training description, and 130 shared descriptions have conflicting training labels. The grouped split does not let the model memorize those strings during validation.",
            "- `day_of_week` is determined by `date`, so the raw date was not added as another feature.",
            "- The keyword crosswalk is an evaluation aid. It is not a change to the Node.js rules, and it collapses Groceries into Food & Dining and Travel words into Transportation.",
            "- The dataset license is still unverified.",
            "- These scores describe the AuroraGate training file. They do not measure SplitSmart users' own expense wording.",
            "- FastAPI was not changed and does not load this file.",
            "",
        ]
    )
    REPORT_PATH.write_text("\n".join(lines), encoding="utf-8")


def main():
    if MODEL_PATH.exists():
        raise SystemExit(
            "Refusing to replace ml/models/category_classifier.joblib. "
            "Use ml/train_improved.py, which keeps this file unless its acceptance checks pass."
        )
    frame = load_training_frame()
    labels = sorted(frame["category"].unique())
    y_true = frame["category"].to_numpy()

    exact_keyword = frame["description"].map(keyword_category).to_numpy()
    mapped_keyword = frame["description"].map(keyword_category_crosswalk).to_numpy()

    candidates = {
        "tfidf_logistic_regression": make_logistic_regression(),
        "tfidf_linear_svc": make_linear_svc(),
    }
    model_results = {}
    predictions_by_model = {}
    for name, estimator in candidates.items():
        predictions, folds = out_of_fold_predictions(frame, estimator)
        predictions_by_model[name] = predictions
        metrics = score_predictions(y_true, predictions, labels)
        model_results[name] = {
            "validation": metrics,
            "folds": folds,
            "artifact": None,
        }

    baseline_exact = score_predictions(y_true, exact_keyword, labels)
    baseline_mapped = score_predictions(y_true, mapped_keyword, labels)
    for name, result in model_results.items():
        result["acceptance"] = acceptance(
            result["validation"],
            baseline_mapped["macro_f1"],
        )

    passing = [
        name
        for name, result in model_results.items()
        if result["acceptance"]["passed"]
    ]
    selected = None
    if passing:
        selected = max(
            passing,
            key=lambda name: model_results[name]["validation"]["macro_f1"],
        )
        MODEL_DIR.mkdir(parents=True, exist_ok=True)
        refit = clone(candidates[selected])
        refit.fit(frame[FEATURE_COLUMNS], frame["category"])
        joblib.dump(
            {
                "pipeline": refit,
                "model_type": selected,
                "seed": SEED,
                "features": FEATURE_COLUMNS,
                "excluded_features": ["transaction_id"],
                "training_rows": int(len(frame)),
                "metrics_are_out_of_fold": True,
            },
            MODEL_PATH,
        )
        model_results[selected]["artifact"] = "ml/models/category_classifier.joblib"

    conflict_models = {
        name: conflicting_description_report(frame, predictions)[
            "model_metrics_on_these_rows"
        ]
        for name, predictions in predictions_by_model.items()
    }
    conflict = conflicting_description_report(
        frame,
        predictions_by_model[selected or next(iter(predictions_by_model))],
    )
    conflict["models"] = conflict_models
    conflict.pop("model_metrics_on_these_rows", None)

    payload = {
        "dataset": "ml/data/raw/train.csv",
        "dataset_source": "AuroraGate Expense Categorization Challenge",
        "license_verification": "unverified",
        "seed": SEED,
        "features": [
            "description (normalized text, TF-IDF unigrams and bigrams)",
            "amount",
            "day_of_week",
        ],
        "excluded": [
            "transaction_id",
            "ml/data/raw/test.csv",
            "ml/data/raw/sample_submission.csv",
        ],
        "validation": {
            "method": "StratifiedGroupKFold",
            "n_splits": N_SPLITS,
            "shuffle": True,
            "random_state": SEED,
            "group": "normalized description",
            "validation_rows": int(len(frame)),
            "note": "Every reported model score uses out-of-fold predictions. Training-fold accuracy is not included.",
        },
        "keyword_baseline": {
            "source": [
                "backend/routes/analyticsRoutes.js",
                "backend/services/finnyAi.js",
            ],
            "crosswalk": KEYWORD_CROSSWALK,
            "exact_rule_labels_against_dataset_names": baseline_exact,
            "crosswalk_to_dataset_labels": baseline_mapped,
        },
        "models": model_results,
        "conflicting_descriptions": conflict,
        "selected_model": selected,
    }
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    METRICS_PATH.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    write_report(payload)
    print(json.dumps({
        "selected_model": selected,
        "logistic_regression_macro_f1": model_results["tfidf_logistic_regression"]["validation"]["macro_f1"],
        "linear_svc_macro_f1": model_results["tfidf_linear_svc"]["validation"]["macro_f1"],
        "keyword_crosswalk_macro_f1": baseline_mapped["macro_f1"],
        "keyword_exact_macro_f1": baseline_exact["macro_f1"],
        "passed": {
            name: result["acceptance"]["passed"]
            for name, result in model_results.items()
        },
    }, indent=2))


if __name__ == "__main__":
    main()
