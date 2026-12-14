# Expense-category improvement

The production classifier was replaced only after the checks in `ml/train_improved.py` passed. `test.csv` was not used. LinearSVC margins are not probabilities.

## What changed

- `ml/evaluate.py` rewrites `AT&T` and `at & t` to the single token `att` before the word tokenizer runs. The English word `at` is unchanged.
- `ml/curated/natural_language_train.csv` adds 187 hand-written sentences across the same 10 categories. AuroraGate `train.csv` was not edited.
- `ml/curated/natural_language_eval.csv` holds 60 labeled sentences and 8 nonsense sentences. None of those normalized descriptions are in the training file.
- Netflix and Spotify sentences in the curated data are labeled Subscriptions. Movie and cinema sentences are labeled Entertainment. The original `NETFLIX.COM` and `SPOTIFY USA` merchant rows stay Entertainment, because those AuroraGate labels were not changed.
- The saved model is still `tfidf_linear_svc`. It was refit on the 8,400 merchant rows plus the 187 curated rows. Grouped out-of-fold scores on the merchant descriptions decide the merchant metrics. The natural-language file is scored once, after that refit, and was not part of training.
- A suggestion is `uncertain` when the winning LinearSVC margin is negative. On the merchant out-of-fold rows, 176 of 8,400 predictions had a negative margin and 51.7% of those were wrong. Positive-margin predictions were wrong 9.6% of the time. The gap between the top two classes did not separate correct and incorrect rows well enough to add a second cutoff without hiding more than 20% of the correct positive-margin predictions, so no gap cutoff is used.
- The API still returns `predicted_category`, `model_name`, `model_version`, the three validation scores, and `prediction_score`. It also returns `uncertain`. An uncertain response includes `review_message` and still includes the closest category for review. The page shows that closest category as something to review, and it does not write the suggestion into the expense form.

## Why it changed

The previous model was accurate on uppercase merchant codes and weak on sentences. `Dinner` had no known tokens. `Dinner at a restaurant` was read as a utility bill because `AT&T` was tokenized as the word `at`. Netflix and Spotify were labeled Entertainment in the merchant data, so those names alone pointed away from Subscriptions.

## Dataset additions

Every curated row records the same source note and its own purpose. The source is: hand-written SplitSmart examples on 2026-12-14, not copied from AuroraGate or `test.csv`.

| File | Rows | Role |
| --- | ---: | --- |
| `ml/data/raw/train.csv` | 8400 | Unchanged merchant codes. Grouped validation only. |
| `ml/curated/natural_language_train.csv` | 187 | Fit the improved model. |
| `ml/curated/natural_language_eval.csv` | 60 labeled + 8 ambiguous | Not used for training or for choosing the margin rule. |

The curated training file has no duplicate normalized description and no description whose label contradicts AuroraGate. The one merchant string that collided, `atm withdrawal`, was not reused.

## Evaluation methodology

Merchant validation is 5-fold `StratifiedGroupKFold` on normalized merchant descriptions, seed 42. Each fold trains on that fold's merchant rows plus all 187 curated training rows, then scores the held-out merchant descriptions. A merchant description never appears in both sides of a fold.

Natural-language evaluation fits one model on all merchant rows and all curated training rows, then scores the 60 labeled held-out sentences. The 8 ambiguous sentences are not included in accuracy or F1. They are only checked for the uncertainty flag.

The previous production model was scored on the same 60 sentences with the old normalization it was trained with. Its merchant numbers below are the earlier grouped out-of-fold scores, not a new run.

These are the acceptance checks. All of them passed:

- Merchant grouped macro F1 and accuracy at least 0.85, with no category at zero recall.
- Held-out natural-language macro F1 and accuracy at least 0.80, with no category at zero recall.
- Held-out natural-language macro F1 higher than the previous model on the same sentences.
- The 10 required sentences are the expected category and are not uncertain.
- At least 80% of the nonsense sentences are uncertain.

A high merchant score is not treated as evidence about sentences. The two evaluations are reported separately.

## Before and after

| Evaluation | Previous model | Improved model |
| --- | ---: | ---: |
| Merchant grouped accuracy | 0.8960 | 0.8955 |
| Merchant grouped macro F1 | 0.8890 | 0.8888 |
| Natural-language held-out accuracy | 0.4333 | 0.9333 |
| Natural-language held-out macro F1 | 0.4430 | 0.9321 |

Merchant per-category scores for the improved model, from grouped out-of-fold predictions:

| Category | Precision | Recall | F1 | Support |
| --- | ---: | ---: | ---: | ---: |
| Bills & Utilities | 0.895 | 0.900 | 0.897 | 768 |
| Entertainment | 0.827 | 0.842 | 0.835 | 711 |
| Food & Dining | 0.929 | 0.921 | 0.925 | 1096 |
| Groceries | 0.930 | 0.908 | 0.919 | 1191 |
| Health & Fitness | 0.880 | 0.930 | 0.904 | 697 |
| Miscellaneous | 0.888 | 0.905 | 0.896 | 684 |
| Shopping | 0.939 | 0.854 | 0.894 | 1082 |
| Subscriptions | 0.805 | 0.848 | 0.826 | 599 |
| Transportation | 0.942 | 0.909 | 0.925 | 1138 |
| Travel | 0.802 | 0.940 | 0.865 | 434 |

Merchant confusion is still concentrated between Entertainment and Subscriptions: 55 Entertainment rows predicted as Subscriptions, and 41 Subscriptions rows predicted as Entertainment. That comes from the unchanged AuroraGate labels, including `NETFLIX.COM` as Entertainment and `OPENAI *SUBSCRIPTION` as Subscriptions.

Held-out natural-language scores for the improved model:

| Category | Precision | Recall | F1 | Support |
| --- | ---: | ---: | ---: | ---: |
| Bills & Utilities | 1.000 | 1.000 | 1.000 | 6 |
| Entertainment | 1.000 | 0.667 | 0.800 | 6 |
| Food & Dining | 1.000 | 1.000 | 1.000 | 6 |
| Groceries | 0.857 | 1.000 | 0.923 | 6 |
| Health & Fitness | 1.000 | 1.000 | 1.000 | 6 |
| Miscellaneous | 0.857 | 1.000 | 0.923 | 6 |
| Shopping | 1.000 | 0.833 | 0.909 | 6 |
| Subscriptions | 1.000 | 1.000 | 1.000 | 6 |
| Transportation | 0.750 | 1.000 | 0.857 | 6 |
| Travel | 1.000 | 0.833 | 0.909 | 6 |

The 10 required sentences were correct, with positive winning margins from 0.288 (`Dinner`) to 2.015 (`Uber ride`). `AT&T wireless payment` was also correct and certain. All 8 nonsense sentences had a negative winning margin and were marked uncertain.

Of the 60 labeled held-out sentences, 56 have the right top category. Ten of those right answers still have a negative margin, so the page asks for review instead of presenting them as firm. Two of the four wrong answers have a positive margin and are still shown as ordinary suggestions: the uncertainty rule does not catch every mistake.

The previous model on these same 60 sentences had zero Entertainment recall. Its Subscriptions recall was 0.500 and its Food & Dining recall was 0.333.

## Required sentences

| Description | Predicted | Winning margin | Uncertain |
| --- | --- | ---: | --- |
| Uber ride | Transportation | 2.015 | no |
| Netflix monthly subscription | Subscriptions | 0.793 | no |
| Spotify monthly subscription | Subscriptions | 0.853 | no |
| Dinner | Food & Dining | 0.288 | no |
| Dinner at a restaurant | Food & Dining | 0.536 | no |
| Grocery shopping | Groceries | 1.627 | no |
| Electricity bill | Bills & Utilities | 0.877 | no |
| Hotel booking | Travel | 1.396 | no |
| Pharmacy medicine | Health & Fitness | 1.042 | no |
| Movie tickets | Entertainment | 1.070 | no |

## Remaining limitations

- The held-out natural-language set has only six labeled rows per category. Four were wrong: `evening at the movies` was Transportation, `museum entry fee` was Miscellaneous, `hostel during the trip` was Transportation, and `gift from the mall` was Groceries. Those errors are real. The 0.933 accuracy is not a large-sample guarantee.
- Merchant-code grouped accuracy near 0.90 still does not measure sentence wording. The two tables above are separate claims.
- `NETFLIX.COM` remains Entertainment in AuroraGate, while a sentence such as `Netflix monthly subscription` is Subscriptions. The same merchant name can point two ways depending on the surrounding words.
- Uncertainty only catches a negative margin. A wrong answer with a positive margin, including the four misses above, is still shown as a normal suggestion.
- A known word such as `fee` or `purchase` is evidence the model was given. It is not treated as ambiguous.
- The curated sentences were written for this project. They are not a sample of real SplitSmart users.
- The AuroraGate license is still unverified.
- `ml/train_category.py` will not replace the production file while it exists. `ml/train_improved.py` is the training entry for this model.
