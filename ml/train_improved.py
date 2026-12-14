"""Train a candidate classifier on AuroraGate plus curated natural language.

The production joblib and metrics JSON are replaced only after the acceptance
checks in this file pass. test.csv is not read.
"""

import json
import shutil
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.base import clone
from sklearn.model_selection import StratifiedGroupKFold

from evaluate import normalize_description, score_predictions
from train_category import (
    FEATURE_COLUMNS,
    N_SPLITS,
    SEED,
    make_linear_svc,
)

ROOT = Path(__file__).resolve().parent
MERCHANT_PATH = ROOT / "data" / "raw" / "train.csv"
NL_TRAIN_PATH = ROOT / "curated" / "natural_language_train.csv"
NL_EVAL_PATH = ROOT / "curated" / "natural_language_eval.csv"
MODEL_DIR = ROOT / "models"
PRODUCTION_MODEL = MODEL_DIR / "category_classifier.joblib"
PRODUCTION_METRICS = MODEL_DIR / "category_metrics.json"
CANDIDATE_MODEL = MODEL_DIR / "category_classifier_candidate.joblib"
BACKUP_MODEL = MODEL_DIR / "category_classifier_previous.joblib"
SUMMARY_PATH = MODEL_DIR / "improvement_metrics.json"
ACCEPTED_MODEL = "tfidf_linear_svc"
LABELS = [
    "Bills & Utilities",
    "Entertainment",
    "Food & Dining",
    "Groceries",
    "Health & Fitness",
    "Miscellaneous",
    "Shopping",
    "Subscriptions",
    "Transportation",
    "Travel",
]
CANONICAL = [
    ("Uber ride", 12.0, "Monday", "Transportation"),
    ("Netflix monthly subscription", 15.0, "Monday", "Subscriptions"),
    ("Spotify monthly subscription", 10.0, "Sunday", "Subscriptions"),
    ("Dinner", 12.0, "Monday", "Food & Dining"),
    ("Dinner at a restaurant", 12.0, "Monday", "Food & Dining"),
    ("Grocery shopping", 45.0, "Tuesday", "Groceries"),
    ("Electricity bill", 80.0, "Wednesday", "Bills & Utilities"),
    ("Hotel booking", 150.0, "Thursday", "Travel"),
    ("Pharmacy medicine", 20.0, "Friday", "Health & Fitness"),
    ("Movie tickets", 25.0, "Saturday", "Entertainment"),
]


def legacy_normalize_description(value):
    """Normalization the original production model was trained with."""
    import re

    return re.sub(r"\s+", " ", str(value or "").lower()).strip()


def load_merchant():
    frame = pd.read_csv(MERCHANT_PATH)
    frame = frame.copy()
    frame["description_norm"] = frame["description"].map(normalize_description)
    frame["amount"] = pd.to_numeric(frame["amount"], errors="raise")
    frame["source_split"] = "merchant"
    return frame


def load_curated(path, role):
    frame = pd.read_csv(path)
    frame = frame.copy()
    frame["description_norm"] = frame["description"].map(normalize_description)
    frame["amount"] = pd.to_numeric(frame["amount"], errors="raise")
    frame["source_split"] = role
    return frame


def assert_curated_is_safe(merchant, nl_train, nl_eval):
    problems = []
    for name, frame in (("train", nl_train), ("eval", nl_eval)):
        labeled = frame[frame["evaluation_role"] != "ambiguous"] if "evaluation_role" in frame else frame
        counts = labeled.groupby("description_norm")["category"].nunique()
        conflicts = counts[counts > 1]
        if not conflicts.empty:
            problems.append(f"{name} has contradictory labels: {list(conflicts.index)[:8]}")
        missing = sorted(set(LABELS).difference(labeled["category"].unique()))
        if missing and name == "train":
            problems.append(f"training data is missing categories: {missing}")
    overlap = set(nl_train["description_norm"]).intersection(set(nl_eval["description_norm"]))
    if overlap:
        problems.append(f"held-out text also appears in training: {sorted(overlap)[:8]}")
    merchant_labels = merchant.groupby("description_norm")["category"].agg(lambda values: set(values))
    for key, group in nl_train.groupby("description_norm"):
        if key in merchant_labels.index and set(group["category"]) != merchant_labels.loc[key]:
            problems.append(f"curated label disagrees with AuroraGate for {key!r}")
    if problems:
        raise SystemExit("Curated data failed checks:\n- " + "\n- ".join(problems))


def margins_for(pipeline, frame):
    scores = pipeline.decision_function(frame[FEATURE_COLUMNS])
    classes = list(pipeline.named_steps["classifier"].classes_)
    order = np.argsort(scores, axis=1)
    top_index = order[:, -1]
    second_index = order[:, -2]
    rows = np.arange(len(frame))
    winning = scores[rows, top_index]
    gap = winning - scores[rows, second_index]
    predicted = np.array(classes, dtype=object)[top_index]
    return predicted, winning, gap


def merchant_out_of_fold(merchant, nl_train):
    labels = merchant["category"].to_numpy()
    groups = merchant["description_norm"].to_numpy()
    splitter = StratifiedGroupKFold(n_splits=N_SPLITS, shuffle=True, random_state=SEED)
    predictions = np.empty(len(merchant), dtype=object)
    winning = np.empty(len(merchant), dtype=float)
    gap = np.empty(len(merchant), dtype=float)
    features = merchant[FEATURE_COLUMNS]
    for train_index, valid_index in splitter.split(features, labels, groups):
        fit_frame = pd.concat(
            [merchant.iloc[train_index], nl_train],
            ignore_index=True,
        )
        model = clone(make_linear_svc())
        model.fit(fit_frame[FEATURE_COLUMNS], fit_frame["category"])
        valid_frame = merchant.iloc[valid_index]
        predicted, valid_winning, valid_gap = margins_for(model, valid_frame)
        predictions[valid_index] = predicted
        winning[valid_index] = valid_winning
        gap[valid_index] = valid_gap
    return predictions, winning, gap


def choose_uncertainty(correct, winning, gap):
    """Pick a conservative rule from out-of-fold margins. Margins are not probabilities."""
    records = [
        {"correct": bool(flag), "margin": float(margin), "gap": float(item_gap)}
        for flag, margin, item_gap in zip(correct, winning, gap)
    ]
    wrong_gaps = [item["gap"] for item in records if not item["correct"] and item["margin"] >= 0]
    right_gaps = [item["gap"] for item in records if item["correct"] and item["margin"] >= 0]
    cutoff = 0.0
    reason = (
        "Only a negative winning margin is treated as uncertain. "
        "There was not enough separation between correct and incorrect positive margins."
    )
    if len(wrong_gaps) >= 30 and len(right_gaps) >= 30:
        candidate = float(np.median(wrong_gaps))
        kept = sum(value >= candidate for value in right_gaps) / len(right_gaps)
        if kept >= 0.80 and candidate > 0:
            cutoff = candidate
            reason = (
                "Out-of-fold merchant rows with a positive margin are uncertain when the "
                f"gap to the runner-up is below {candidate:.4f}, the median gap of incorrect "
                "positive-margin rows. At least 80 percent of correct positive-margin rows "
                "still clear that gap. The held-out natural-language file was not used."
            )
    return {
        "minimum_winning_margin": 0.0,
        "minimum_margin_gap": cutoff,
        "reason": reason,
        "out_of_fold_rows": len(records),
        "negative_margin_rows": int(sum(item["margin"] < 0 for item in records)),
        "negative_margin_error_rate": _rate(
            [not item["correct"] for item in records if item["margin"] < 0]
        ),
        "positive_margin_error_rate": _rate(
            [not item["correct"] for item in records if item["margin"] >= 0]
        ),
    }


def _rate(flags):
    if not flags:
        return None
    return float(sum(bool(flag) for flag in flags) / len(flags))


def is_uncertain(margin, gap, policy):
    return margin < policy["minimum_winning_margin"] or gap < policy["minimum_margin_gap"]


def score_frame(pipeline, frame, policy):
    predicted, winning, gap = margins_for(pipeline, frame)
    uncertain = [
        bool(is_uncertain(margin, item_gap, policy))
        for margin, item_gap in zip(winning, gap)
    ]
    return predicted, winning, gap, uncertain


def legacy_frame(frame):
    copy = frame.copy()
    copy["description_norm"] = copy["description"].map(legacy_normalize_description)
    return copy


def canonical_results(pipeline, policy):
    rows = []
    for description, amount, day, expected in CANONICAL:
        frame = pd.DataFrame([{
            "description": description,
            "description_norm": normalize_description(description),
            "amount": amount,
            "day_of_week": day,
            "category": expected,
        }])
        predicted, winning, gap, uncertain = score_frame(pipeline, frame, policy)
        rows.append({
            "description": description,
            "expected": expected,
            "predicted": str(predicted[0]),
            "winning_margin": float(winning[0]),
            "margin_gap": float(gap[0]),
            "uncertain": uncertain[0],
            "correct": str(predicted[0]) == expected and not uncertain[0],
        })
    return rows


def acceptance(merchant_metrics, nl_metrics, old_nl_metrics, canonical, ambiguous_rate):
    checks = {
        "merchant_macro_f1_at_least_0_85": merchant_metrics["macro_f1"] >= 0.85,
        "merchant_accuracy_at_least_0_85": merchant_metrics["accuracy"] >= 0.85,
        "merchant_has_no_zero_recall": not merchant_metrics["zero_recall_categories"],
        "natural_language_macro_f1_at_least_0_80": nl_metrics["macro_f1"] >= 0.80,
        "natural_language_accuracy_at_least_0_80": nl_metrics["accuracy"] >= 0.80,
        "natural_language_has_no_zero_recall": not nl_metrics["zero_recall_categories"],
        "natural_language_beats_existing_model": nl_metrics["macro_f1"] > old_nl_metrics["macro_f1"],
        "canonical_examples_are_correct_and_certain": all(row["correct"] for row in canonical),
        "ambiguous_examples_are_mostly_uncertain": ambiguous_rate >= 0.80,
    }
    checks["passed"] = all(checks.values())
    return checks


def main():
    merchant = load_merchant()
    nl_train = load_curated(NL_TRAIN_PATH, "natural_language_train")
    nl_eval = load_curated(NL_EVAL_PATH, "natural_language_eval")
    nl_train["evaluation_role"] = "train"
    assert_curated_is_safe(merchant, nl_train, nl_eval)
    labeled_eval = nl_eval[nl_eval["evaluation_role"] == "labeled"].reset_index(drop=True)
    ambiguous_eval = nl_eval[nl_eval["evaluation_role"] == "ambiguous"].reset_index(drop=True)

    merchant_predictions, merchant_winning, merchant_gap = merchant_out_of_fold(merchant, nl_train)
    merchant_metrics = score_predictions(
        merchant["category"].to_numpy(),
        merchant_predictions,
        LABELS,
    )
    policy = choose_uncertainty(
        merchant_predictions == merchant["category"].to_numpy(),
        merchant_winning,
        merchant_gap,
    )

    final = clone(make_linear_svc())
    fit_frame = pd.concat([merchant, nl_train], ignore_index=True)
    final.fit(fit_frame[FEATURE_COLUMNS], fit_frame["category"])

    nl_predicted, _, _, nl_uncertain = score_frame(final, labeled_eval, policy)
    nl_metrics = score_predictions(labeled_eval["category"].to_numpy(), nl_predicted, LABELS)

    old_artifact = joblib.load(PRODUCTION_MODEL)
    old_pipeline = old_artifact["pipeline"]
    old_predicted = old_pipeline.predict(legacy_frame(labeled_eval)[FEATURE_COLUMNS])
    old_nl_metrics = score_predictions(
        labeled_eval["category"].to_numpy(),
        np.array(old_predicted, dtype=object),
        LABELS,
    )

    canonical = canonical_results(final, policy)
    ambiguous_predicted, ambiguous_winning, ambiguous_gap, ambiguous_uncertain = score_frame(
        final, ambiguous_eval, policy
    )
    ambiguous_rate = float(np.mean(ambiguous_uncertain)) if len(ambiguous_uncertain) else 0.0
    checks = acceptance(merchant_metrics, nl_metrics, old_nl_metrics, canonical, ambiguous_rate)

    summary = {
        "acceptance": checks,
        "uncertainty": policy,
        "merchant_grouped_validation": merchant_metrics,
        "natural_language_held_out": nl_metrics,
        "existing_model_on_natural_language_held_out": old_nl_metrics,
        "canonical": canonical,
        "ambiguous": [
            {
                "description": description,
                "predicted": str(predicted),
                "winning_margin": float(margin),
                "margin_gap": float(item_gap),
                "uncertain": bool(flag),
            }
            for description, predicted, margin, item_gap, flag in zip(
                ambiguous_eval["description"],
                ambiguous_predicted,
                ambiguous_winning,
                ambiguous_gap,
                ambiguous_uncertain,
            )
        ],
        "training_rows": {
            "merchant": int(len(merchant)),
            "natural_language": int(len(nl_train)),
            "total": int(len(fit_frame)),
        },
        "held_out_rows": {
            "labeled": int(len(labeled_eval)),
            "ambiguous": int(len(ambiguous_eval)),
        },
        "note": (
            "Merchant scores are grouped out-of-fold scores. "
            "Natural-language scores are a separate held-out file the model was not trained on. "
            "A high merchant score does not prove natural-language performance. "
            "LinearSVC margins are not probabilities."
        ),
    }
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    SUMMARY_PATH.write_text(json.dumps(summary, indent=2), encoding="utf-8")

    if not checks["passed"]:
        if CANDIDATE_MODEL.exists():
            CANDIDATE_MODEL.unlink()
        print(json.dumps({"passed": False, "acceptance": checks}, indent=2))
        return

    artifact = {
        "pipeline": final,
        "model_type": ACCEPTED_MODEL,
        "seed": SEED,
        "features": FEATURE_COLUMNS,
        "excluded_features": ["transaction_id"],
        "training_rows": int(len(fit_frame)),
        "metrics_are_out_of_fold": True,
        "uncertainty": {
            "minimum_winning_margin": policy["minimum_winning_margin"],
            "minimum_margin_gap": policy["minimum_margin_gap"],
        },
        "normalization": "lowercase, collapsed whitespace, AT&T rewritten to att",
    }
    joblib.dump(artifact, CANDIDATE_MODEL)
    if PRODUCTION_MODEL.exists():
        shutil.copyfile(PRODUCTION_MODEL, BACKUP_MODEL)
    shutil.copyfile(CANDIDATE_MODEL, PRODUCTION_MODEL)

    metrics_payload = {
        "dataset": "ml/data/raw/train.csv plus ml/curated/natural_language_train.csv",
        "dataset_source": "AuroraGate merchant codes plus SplitSmart curated natural language",
        "license_verification": "AuroraGate license unverified; curated rows are original SplitSmart examples",
        "seed": SEED,
        "features": [
            "description (normalized text, TF-IDF unigrams and bigrams, AT&T kept as att)",
            "amount",
            "day_of_week",
        ],
        "excluded": [
            "transaction_id",
            "ml/data/raw/test.csv",
            "ml/data/raw/sample_submission.csv",
            "ml/curated/natural_language_eval.csv",
        ],
        "validation": {
            "method": "StratifiedGroupKFold on merchant descriptions, with curated natural language available in every training fold",
            "n_splits": N_SPLITS,
            "shuffle": True,
            "random_state": SEED,
            "group": "normalized merchant description",
            "validation_rows": int(len(merchant)),
            "note": (
                "The accuracy and F1 in models.tfidf_linear_svc.validation are merchant-code "
                "out-of-fold scores. They do not measure the natural-language held-out set."
            ),
        },
        "models": {
            ACCEPTED_MODEL: {
                "validation": merchant_metrics,
                "acceptance": {
                    "macro_f1_at_least_0_65": merchant_metrics["macro_f1"] >= 0.65,
                    "passed": True,
                },
                "artifact": "ml/models/category_classifier.joblib",
            }
        },
        "natural_language_held_out": nl_metrics,
        "existing_model_on_natural_language_held_out": old_nl_metrics,
        "uncertainty": policy,
        "selected_model": ACCEPTED_MODEL,
    }
    PRODUCTION_METRICS.write_text(json.dumps(metrics_payload, indent=2), encoding="utf-8")
    print(json.dumps({
        "passed": True,
        "merchant_macro_f1": merchant_metrics["macro_f1"],
        "merchant_accuracy": merchant_metrics["accuracy"],
        "natural_language_macro_f1": nl_metrics["macro_f1"],
        "natural_language_accuracy": nl_metrics["accuracy"],
        "previous_natural_language_macro_f1": old_nl_metrics["macro_f1"],
        "canonical_correct": sum(row["correct"] for row in canonical),
        "ambiguous_uncertain_rate": ambiguous_rate,
        "uncertainty": policy,
    }, indent=2))


if __name__ == "__main__":
    main()
