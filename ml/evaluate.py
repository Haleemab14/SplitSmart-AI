"""Evaluation helpers for the expense-category models.

The keyword rules are a direct port of detectCategory in
backend/routes/analyticsRoutes.js and backend/services/finnyAi.js.
Those Node files are not modified.
"""

import re

from sklearn.metrics import (
    accuracy_score,
    classification_report,
    confusion_matrix,
    f1_score,
)

# First matching rule wins, matching the JavaScript if-statement order.
KEYWORD_RULES = (
    (
        "Food",
        re.compile(
            r"restaurant|food|pizza|burger|coffee|cafe|lunch|dinner|breakfast|meal|snack|drink|grocery|groceries|supermarket"
        ),
    ),
    (
        "Transport",
        re.compile(
            r"uber|taxi|bus|train|metro|fuel|petrol|parking|transport|flight|travel"
        ),
    ),
    (
        "Entertainment",
        re.compile(
            r"movie|cinema|game|concert|party|netflix|entertainment|museum"
        ),
    ),
    (
        "Shopping",
        re.compile(r"shirt|shoes|clothes|shopping|store|mall|jacket|dress"),
    ),
    (
        "Accommodation",
        re.compile(r"hotel|hostel|airbnb|accommodation|rent"),
    ),
    (
        "Utilities",
        re.compile(r"electricity|water bill|internet|wifi|gas bill|utility"),
    ),
    (
        "Health",
        re.compile(r"medicine|pharmacy|doctor|medical|hospital"),
    ),
)

# Used only to compare the existing rule logic with AuroraGate labels.
# The Node functions still return the names on the left.
KEYWORD_CROSSWALK = {
    "Food": "Food & Dining",
    "Transport": "Transportation",
    "Entertainment": "Entertainment",
    "Shopping": "Shopping",
    "Accommodation": "Travel",
    "Utilities": "Bills & Utilities",
    "Health": "Health & Fitness",
    "Other": "Miscellaneous",
}


# The default word tokenizer splits on "&", so "AT&T" would become the ordinary
# word "at". Rewrite the merchant name before that split. The English word "at"
# has no ampersand and is left unchanged.
_ATT_MERCHANT = re.compile(r"\bat\s*&\s*t\b")


def normalize_description(value):
    """Lowercase, collapse whitespace, and keep AT&T as one merchant token."""
    text = re.sub(r"\s+", " ", str(value or "").lower()).strip()
    text = _ATT_MERCHANT.sub("att", text)
    return re.sub(r"\s+", " ", text).strip()


def keyword_category(description):
    """Return the same label detectCategory returns in the Node services."""
    text = str(description or "").lower()
    for label, pattern in KEYWORD_RULES:
        if pattern.search(text):
            return label
    return "Other"


def keyword_category_crosswalk(description):
    return KEYWORD_CROSSWALK[keyword_category(description)]


def score_predictions(y_true, y_pred, labels):
    report = classification_report(
        y_true,
        y_pred,
        labels=labels,
        output_dict=True,
        zero_division=0,
    )
    per_category = {}
    zero_recall = []
    for label in labels:
        row = report[label]
        per_category[label] = {
            "precision": row["precision"],
            "recall": row["recall"],
            "f1": row["f1-score"],
            "support": int(row["support"]),
        }
        if row["support"] > 0 and row["recall"] == 0:
            zero_recall.append(label)

    matrix = confusion_matrix(y_true, y_pred, labels=labels)
    return {
        "accuracy": float(accuracy_score(y_true, y_pred)),
        "macro_f1": float(
            f1_score(y_true, y_pred, labels=labels, average="macro", zero_division=0)
        ),
        "weighted_f1": float(
            f1_score(
                y_true, y_pred, labels=labels, average="weighted", zero_division=0
            )
        ),
        "per_category": per_category,
        "confusion_matrix": {
            "labels": list(labels),
            "rows_are_true_labels": matrix.tolist(),
        },
        "validation_rows": int(len(y_true)),
        "zero_recall_categories": zero_recall,
    }


def conflicting_description_report(frame, predictions, label_name="category"):
    """Score rows whose normalized description has more than one true label."""
    counts = frame.groupby("description_norm")[label_name].nunique()
    conflict_keys = set(counts[counts > 1].index)
    mask = frame["description_norm"].isin(conflict_keys)
    subset = frame.loc[mask]
    if subset.empty:
        return {
            "descriptions": 0,
            "rows": 0,
            "majority_label_ceiling_accuracy": None,
        }

    ceiling_hits = 0
    for key, group in subset.groupby("description_norm"):
        ceiling_hits += int(group[label_name].value_counts().iloc[0])

    labels = sorted(frame[label_name].unique())
    metrics = score_predictions(
        subset[label_name].to_numpy(),
        predictions[mask.to_numpy()],
        labels,
    )
    return {
        "descriptions": int(len(conflict_keys)),
        "rows": int(len(subset)),
        "majority_label_ceiling_accuracy": ceiling_hits / len(subset),
        "note": (
            "A repeated description with more than one category cannot be "
            "classified perfectly from the text alone. The ceiling is the "
            "share of those rows that match the description's most common label."
        ),
        "model_metrics_on_these_rows": {
            "accuracy": metrics["accuracy"],
            "macro_f1": metrics["macro_f1"],
            "weighted_f1": metrics["weighted_f1"],
            "zero_recall_categories": metrics["zero_recall_categories"],
        },
    }


def main():
    import json
    from pathlib import Path

    metrics_path = Path(__file__).resolve().parent / "models" / "category_metrics.json"
    if not metrics_path.exists():
        raise SystemExit(
            "No metrics file yet. Run ml/train_category.py first. "
            "This script does not train and does not read test.csv."
        )
    payload = json.loads(metrics_path.read_text(encoding="utf-8"))
    print(f"validation_rows: {payload['validation']['validation_rows']}")
    print(f"selected_model: {payload['selected_model']}")
    baseline = payload["keyword_baseline"]["crosswalk_to_dataset_labels"]
    print(
        "keyword_crosswalk "
        f"accuracy={baseline['accuracy']:.4f} "
        f"macro_f1={baseline['macro_f1']:.4f} "
        f"weighted_f1={baseline['weighted_f1']:.4f}"
    )
    for name, result in payload["models"].items():
        metrics = result["validation"]
        print(
            f"{name} "
            f"accuracy={metrics['accuracy']:.4f} "
            f"macro_f1={metrics['macro_f1']:.4f} "
            f"weighted_f1={metrics['weighted_f1']:.4f} "
            f"passed={result['acceptance']['passed']}"
        )


if __name__ == "__main__":
    main()
