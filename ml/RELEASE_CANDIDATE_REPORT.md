# Release candidate

The improved classifier and manual category persistence are isolated on branch `ml-category-release`. Nothing has been committed, pushed, or deployed. The Python classifier and model files were not changed or retrained for category persistence. Render settings were not changed.

## 1. Base branch and commit

| Item | Value |
| --- | --- |
| Worktree | `C:\Users\Hp\projects\SplitSmartAI\ml-category-release` |
| Branch | `ml-category-release` |
| HEAD | `21417e844655e5d4bb565db9c347831afe675527` |
| Base branch | `ml-category-deployment` |
| Base commit message | `fix: match existing Render service name` |
| Original repo | `C:\Users\Hp\projects\SplitSmartAI\splitsmart-ai` |
| Original branch | `master` at `7e2b6d0bb66aad585855c4630ba3a2fc2ac6c5e4` |

`ml-category-release` was created from `ml-category-deployment`. HEAD is still that base commit. The classifier work and the category-persistence work below are uncommitted.

## 2. Changed, added, and removed files

No files were deleted. The classifier port remains uncommitted, and category persistence adds columns, validation, and history display on top of it.

Classifier and suggestion files already present before persistence:

- `backend/routes/mlRoutes.js`
- `backend/tests/ml-category-proxy.js`
- `ml/.gitignore`
- `ml/app/main.py`
- `ml/evaluate.py`
- `ml/models/category_classifier.joblib` (1,517,686 bytes; previous file was 1,453,451 bytes)
- `ml/models/category_metrics.json`
- `ml/tests/test_api.py`
- `ml/DIAGNOSTIC_REPORT.md`
- `ml/IMPROVEMENT_REPORT.md`
- `ml/PRE_DEPLOYMENT_AUDIT.md`
- `ml/curated/SOURCES.md`
- `ml/curated/build_curated.py`
- `ml/curated/natural_language_eval.csv`
- `ml/curated/natural_language_train.csv`
- `ml/models/improvement_metrics.json`
- `ml/train_category.py`
- `ml/train_improved.py`

Category persistence:

- `backend/database/schema.sql` — nullable `category TEXT` on `expenses` and `personal_expenses`
- `backend/database/db.js` — `addColumnIfMissing` for both columns
- `backend/services/expenseCategory.js` — the ten allowed names and blank-to-null validation
- `backend/routes/expenseRoutes.js` — optional category on group create; edits do not write the column
- `backend/routes/personalExpenseRoutes.js` — optional category on personal create
- `backend/tests/expense-category-persistence.js`
- `backend/tests/category-review.js`
- `backend/tests/personal-expense-save.js`
- `frontend/js/categoryReview.js`
- `frontend/js/expenses.js`
- `frontend/expenses.html`
- `frontend/css/style.css`
- `ml/RELEASE_CANDIDATE_REPORT.md`

Present on disk and gitignored:

- `ml/models/category_classifier_previous.joblib` (1,453,451 bytes)
- `ml/.venv`, a local junction to the existing project virtualenv, used only to run tests

Removed: none. `mlRoutes.js`, the Python service, the joblib, receipt SQL, Finny SQL, keyword `detectCategory`, and `render.yaml` were not changed for persistence.

## 3. Original master worktree

This verification did not read or modify the original worktree. It remains the dirty `master` worktree that existed before the release worktree was created. The release worktree does not contain that unrelated session-stamp, authentication, dashboard, or `render.yaml` work.

## 4. Training data and evaluation

The saved model is `tfidf_linear_svc`, seed 42, with 8,587 training rows. It was copied into this worktree. It was not retrained here, and this verification did not replace it.

| Source | Rows | Role |
| --- | ---: | --- |
| AuroraGate merchant codes | 8,400 | Original training file, preserved and not copied into this worktree |
| `ml/curated/natural_language_train.csv` | 187 | Hand-written sentences used for fitting |
| `ml/curated/natural_language_eval.csv` | 68 | 60 labeled held-out sentences and 8 ambiguous sentences, not used for fitting |

Merchant scores are 5-fold grouped out-of-fold scores on the merchant descriptions. Natural-language scores are a separate held-out file. A merchant score does not measure sentence wording. LinearSVC margins are not probabilities.

| Evaluation | Previous model | Improved model |
| --- | ---: | ---: |
| Merchant grouped accuracy | 0.8960 | 0.8955 |
| Merchant grouped macro F1 | 0.8890 | 0.8888 |
| Merchant grouped weighted F1 | — | 0.8959 |
| Natural-language held-out accuracy | 0.4333 | 0.9333 |
| Natural-language held-out macro F1 | 0.4430 | 0.9321 |

Improved merchant grouped F1 by category: Bills & Utilities 0.897, Entertainment 0.835, Food & Dining 0.925, Groceries 0.919, Health & Fitness 0.904, Miscellaneous 0.896, Shopping 0.894, Subscriptions 0.826, Transportation 0.925, Travel 0.865. No merchant category has zero recall.

Held-out natural-language F1, six labeled rows per category: Bills & Utilities 1.000, Entertainment 0.800, Food & Dining 1.000, Groceries 0.923, Health & Fitness 1.000, Miscellaneous 0.923, Shopping 0.909, Subscriptions 1.000, Transportation 0.857, Travel 0.909. The previous model had zero Entertainment recall on this same file.

All documented acceptance checks in `ml/models/improvement_metrics.json` are true, including merchant and natural-language accuracy and macro F1 floors, no zero recall, natural-language macro F1 above the previous model, the 10 canonical sentences correct and certain, and at least 80% of the ambiguous sentences uncertain.

## 5. Uncertainty and manual category persistence

A suggestion is uncertain when the winning LinearSVC margin is negative. The stored rule is `minimum_winning_margin` 0.0 and `minimum_margin_gap` 0.0. On 8,400 merchant out-of-fold rows, 176 had a negative margin and 51.7% of those were wrong. Positive-margin predictions were wrong 9.6% of the time. The gap between the top two classes was not used, because it did not separate correct and incorrect positive margins without hiding too many correct answers.

`prediction_score` remains that winning margin. The API also returns `uncertain`. An uncertain response includes `review_message`. The Node proxy forwards `uncertain` only when it is a boolean, and forwards `review_message` only when `uncertain` is true.

On both the group and personal expense forms:

- A confident suggestion is blue, names the category, and does not block recording. Its category is not sent.
- An uncertain suggestion is gray. An ocean-blue panel requires one of the 10 classifier names before Record is enabled.
- The save sends `category` only when the suggestion state is `uncertain` and the selected value is one of those ten names.
- A value left in the hidden review control does not count. A confident or idle save omits `category` even if that control still holds a previous name.
- The suggestion clears when the form resets, the description or amount changes, or the person switches between group and personal expenses.
- The panel says Finny's guess is not saved automatically and the category the person chooses is saved with the expense.

Stored values are the ten classifier names: Bills & Utilities, Entertainment, Food & Dining, Groceries, Health & Fitness, Miscellaneous, Shopping, Subscriptions, Transportation, and Travel. Omitted, null, empty, and whitespace-only values are stored as null. Any other non-empty value returns HTTP 400 and creates no row. `predicted_category` is never stored.

Migration:

- New databases get nullable `category TEXT` from `schema.sql`.
- Existing databases get the same columns at startup through `addColumnIfMissing`.
- Existing rows stay null. Amounts, shares, and balances are not rewritten.
- Group edits update description, amount, and payer only, so the saved category remains.
- Receipt creates and Finny `prepare_expense_creation` omit the column, so those new expenses stay null. Their update statements also omit the column, so they do not clear a category that was already saved.

Browser check on a temporary database, then stopped:

- A reviewed group expense for `qqqq zzz expense note` saved and displayed Groceries.
- A later confident group save, with Groceries still selected in the hidden review control, stored `category` null and showed a blank category cell.
- Editing that reviewed expense to a new description and $24 kept Groceries in the grid.
- A reviewed personal expense displayed `Category: Shopping`. A confident personal save with Shopping still selected in the hidden control stored null and showed no category line.
- During those review and save requests, the page recorded no console errors and no failed network responses.

## 6. Test results

`package.json` has no test script. The relevant suites are the standalone Node files in `backend/tests` and `ml/tests/test_api.py`. There is no Jest, Vitest, or Playwright suite.

Run in this worktree during final verification:

| Test | Result |
| --- | --- |
| `ml/tests/test_api.py` | 16 tests, OK |
| `backend/tests/ml-category-proxy.js` | 17 checks passed |
| `backend/tests/expense-category-persistence.js` | 10 checks passed, including an existing database |
| Fresh-database route check | 5 checks passed |
| `backend/tests/category-review.js` | 9 checks passed |
| `backend/tests/personal-expense-save.js` | 3 checks passed |
| `backend/tests/demo-wallet.js` | 18 checks passed |
| `backend/tests/demo-wallet-followup.js` | 4 checks passed |
| `backend/tests/paypal-sdk-load.js` | 3 checks passed |
| `backend/tests/paypal-unpaid-on-failure.js` | 3 checks passed |
| `backend/tests/group-creation-fk.js` | Did not finish |
| `backend/tests/group-creation-ui.js` | Did not finish |

The persistence suite covers valid manual categories, omitted categories, whitespace, `predicted_category` alone, invalid values with no new row, edit preservation, receipt- and Finny-shaped inserts, and an old database whose existing expense and share total stay unchanged.

The fresh-database check created an empty file, let startup apply `schema.sql`, and confirmed both category columns are nullable. Through the real routes it then confirmed a group edit keeps Groceries, a receipt create is null, a receipt edit of the categorized expense keeps Groceries, a Finny `prepare_expense_creation` approval is null, a Finny `prepare_expense_update` approval keeps Groceries, and a personal history row returns Shopping.

`backend/tests/group-creation-fk.js` and `backend/tests/group-creation-ui.js` throw `table users has no column named session_stamp`. Those tests insert `session_stamp` themselves. The release schema has no such column. This is not caused by the category migration, and those tests were not changed.

## 7. Previous-model backup and restoration

`ml/models/category_classifier_previous.joblib` is the previous production model: `tfidf_linear_svc`, seed 42, 8,400 training rows, no uncertainty block, 1,453,451 bytes. It is gitignored. The same bytes are the `ml/models/category_classifier.joblib` blob in commit `21417e844655e5d4bb565db9c347831afe675527`.

The running service loads both `ml/models/category_classifier.joblib` and `ml/models/category_metrics.json`. Restoring the joblib alone leaves the improved metrics file in place. To return this worktree to the previous pair, stop the Python service, then restore both files from that commit:

```
git checkout 21417e844655e5d4bb565db9c347831afe675527 -- ml/models/category_classifier.joblib ml/models/category_metrics.json
```

The local backup can replace the joblib instead:

```
Copy-Item ml\models\category_classifier_previous.joblib ml\models\category_classifier.joblib -Force
```

The metrics file must still be restored from the base commit. This report does not perform either restore. `ml/train_category.py` exits before training if `category_classifier.joblib` already exists, so the old trainer will not replace the improved file by accident.

## 8. Remaining risks and limitations

- Nothing on this branch is committed. `origin/ml-category-deployment` still serves the previous model until a later commit and push, which has not been approved.
- `ml/MODEL_REPORT.md` on the base commit still describes the original merchant-only run. The current numbers are in `ml/IMPROVEMENT_REPORT.md` and `ml/models/improvement_metrics.json`.
- The held-out natural-language file has six labeled rows per category. Four labeled sentences were still wrong: `evening at the movies` and `hostel during the trip` as Transportation, `museum entry fee` as Miscellaneous, and `gift from the mall` as Groceries. Two of the four wrong answers have a positive margin, so they are shown as ordinary suggestions.
- Merchant grouped accuracy near 0.90 does not measure sentence wording. The validation fields returned by the API are the merchant out-of-fold scores.
- `NETFLIX.COM` remains Entertainment in AuroraGate, while a sentence such as `Netflix monthly subscription` is Subscriptions.
- Spending charts still use the eight keyword labels from `detectCategory`. A stored classifier name such as Groceries or Food & Dining does not change those charts.
- Editing a description or amount leaves the previously chosen category in place. There is no separate category editor.
- An invalid category rejects the whole save. Receipt and Finny creates remain uncategorized.
- The group-creation tests still expect a `session_stamp` column that this release schema does not have.
- The AuroraGate license is still unverified.
- The previous-model backup in this worktree is gitignored. Recovery of those exact bytes also exists in the base commit.

Ready for review as an isolated release candidate. Not deployed. Waiting for approval before any commit, push, or Render change.
