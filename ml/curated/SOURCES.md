# Curated natural-language data

These files are original SplitSmart examples written on 2026-12-14. They are not rows from the AuroraGate `train.csv` or `test.csv`.

`natural_language_train.csv` is used to fit the improved classifier. `natural_language_eval.csv` is held out. The training script refuses to run if a normalized evaluation description also appears in the training file.

Each row has:

- `source`: the same collection note for every row.
- `purpose`: why that particular sentence was written.
- `evaluation_role`: `train`, `labeled`, or `ambiguous`.

Labeled evaluation rows have one of the ten existing categories. Ambiguous rows are nonsense or placeholder text with no category. They are scored only for the uncertainty check, not for accuracy.

The original merchant file `ml/data/raw/train.csv` is unchanged and remains the merchant-code evaluation set.
