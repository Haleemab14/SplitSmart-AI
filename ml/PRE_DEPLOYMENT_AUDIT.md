# Pre-deployment audit

Recommendation: **not ready for deployment**.

The improved classifier behaves as described in `ml/IMPROVEMENT_REPORT.md`. Browser checks, the Python API tests, and the Node proxy tests passed. This working tree is not a deployable snapshot. The classifier changes are uncommitted, they sit beside unrelated edits, and `origin/ml-category-deployment` still contains the previous model. No commit, push, Render change, or model retrain was made for this audit.

## Files reviewed

Classifier and suggestion path:

- `ml/IMPROVEMENT_REPORT.md`
- `ml/evaluate.py`
- `ml/train_improved.py`
- `ml/train_category.py`
- `ml/app/main.py`
- `ml/tests/test_api.py`
- `ml/models/category_metrics.json`
- `ml/models/improvement_metrics.json`
- `ml/models/category_classifier.joblib`
- `ml/models/category_classifier_previous.joblib`
- `ml/.gitignore`
- `ml/curated/SOURCES.md`
- `ml/curated/build_curated.py`
- `ml/curated/natural_language_train.csv`
- `ml/curated/natural_language_eval.csv`
- `backend/routes/mlRoutes.js`
- `backend/server.js` (mount of `/api/ai` only)
- `backend/tests/ml-category-proxy.js`
- `backend/tests/personal-expense-save.js`
- `frontend/expenses.html`
- `frontend/js/expenses.js`
- `frontend/css/style.css`

The complete Git diff on `master` was inspected. `ml/` is untracked, so Git does not show a diff for the Python service. Those files were read directly. The pushed branch `origin/ml-category-deployment` at `21417e844655e5d4bb565db9c347831afe675527` was compared only for the saved model bytes.

## Unrelated changes

`frontend/js/expenses.js` contains the category suggestion and a separate owner-access change:

- Owner-only group entry, receipt entry, and edit controls.
- Group and receipt selectors prefer the first group the user owns.
- Personal insight rendering is guarded and anchored to the history list.
- The suggestion block at the end of the file is the classifier UI.

`frontend/css/style.css` contains both the suggestion styles and unrelated dashboard status styles:

- `.dashboard-system-status` error color for the server status dot and text.
- `.category-suggest-button` and `.category-suggestion`, including the uncertain state.

The rest of the dirty `master` tree is also unrelated to this classifier. It includes session stamps, authentication, expense and group access, receipts, Finny, search, health status, Demo USD follow-up edits, dashboard markup, and `render.yaml`. Those files were not edited for this audit. Deploying the working tree would ship them together with the classifier.

The suggestion code does not write a category into group or personal save requests. Group save sends `description`, `amount`, and `payerId`. Personal save sends `description` and `amount`.

## Previous model and the old trainer

The previous model is recoverable.

- `ml/models/category_classifier_previous.joblib` is the prior artifact: `tfidf_linear_svc`, seed 42, 8,400 training rows, no uncertainty settings.
- The current artifact has 8,587 training rows and `minimum_winning_margin` 0.0.
- The backup file is gitignored by `*.joblib`. The exception is only `models/category_classifier.joblib`.
- The joblib stored on `origin/ml-category-deployment` is byte-identical to the local backup (1,453,451 bytes, same SHA-256). That branch does not contain the improved model.

`ml/train_category.py` raises `SystemExit` at the start of `main()` when `category_classifier.joblib` already exists, before it fits a model or writes the file. The trainer was not executed. Running it was skipped so this audit could not retrain or replace the model.

## Uncertain predictions

Both expense forms use the same suggestion function. The suggest buttons are `type="button"`, so they do not submit the form. An uncertain result sets `data-state="uncertain"` and shows gray text (`rgb(100, 116, 139)`, weight 500):

> Finny is not confident about a category. The closest match is Shopping. Please review it yourself. This suggestion is not saved.

A confident result stays blue (`rgb(3, 105, 161)`, weight 600) and names the category in bold. Neither path copies the category into the description or amount.

The Record button stays enabled. Saving still records the expense the person typed. It does not record the category. In the browser, recording the uncertain example sent only:

`{"description":"qqqq zzz expense note","amount":20,"payerId":23}`

The history row showed that description, the group, `$20.00 Demo USD`, the payer, and the date. It did not show Shopping. Personal expense tests separately confirm a category field in a save request is not stored.

The suggestion paragraph is not cleared when the form resets after a successful save, so an old suggestion can remain on screen.

## Browser test results

A local Node server and the Python service were started only for this check, then stopped. No Render settings were changed. A local account named `audit_classifier` was created, along with a group named Audit Circle and one group expense using the nonsense description above.

Desktop viewport, group form:

| Description | Result | State |
| --- | --- | --- |
| Netflix monthly subscription | Subscriptions | ready |
| Dinner at a restaurant | Food & Dining | ready |
| Electricity bill | Bills & Utilities | ready |
| Uber ride | Transportation | ready |
| qqqq zzz expense note | closest match Shopping | uncertain |

Each suggestion sent only `POST /api/ai/predict-category`. The description field was left unchanged.

Personal form, after switching to Personal Bill:

| Description | Result | State |
| --- | --- | --- |
| Netflix monthly subscription | Subscriptions | ready |
| qqqq zzz expense note | closest match Shopping | uncertain |

Mobile layout was checked at 390×844 CSS pixels on the personal form. The uncertain text wraps inside the card. The page did not overflow horizontally (`scrollWidth` 390). The description and amount fields stay on one row and remain readable. The uncertain text is visibly quieter than a confident suggestion, and it is still easy to miss because it is only a color and weight change.

## API compatibility

`POST /predict` still returns `predicted_category`, `model_name`, `model_version`, `validation_accuracy`, `validation_macro_f1`, `validation_weighted_f1`, and `prediction_score`. `prediction_score` remains the winning LinearSVC margin, not a probability. The response also includes `uncertain`. An uncertain response adds `review_message`. Confident responses omit `review_message`.

The Node proxy keeps those existing fields. It forwards `uncertain` only when it is a boolean, and it forwards `review_message` only when `uncertain` is true. A non-boolean `uncertain` is rejected. Extra Python fields are not forwarded. `/api/ai` stays behind the existing login check.

`GET /health` returned 200 without a token, with the loaded model `tfidf_linear_svc-seed42-rows8587` and the merchant validation scores. `GET /ready` returned 200 and `{"status":"ready","modelLoaded":true}`.

Tests run during this audit:

- `ml/tests/test_api.py`: 16 tests, OK. The logged “model was not loaded” lines are the negative cases.
- `backend/tests/ml-category-proxy.js`: 17 checks passed, including the natural-language categories and an uncertain response that does not create an expense.
- `backend/tests/personal-expense-save.js`: 3 checks passed.

## Remaining risks

- This master working tree is mixed. A deploy of the current files would include session stamps, owner access, health status, Finny, search, and other unfinished edits.
- Starting the local server ran the existing session-stamp migration and added stamps for 9 existing local accounts. That behavior is in the unrelated `backend/database/db.js` change, not in the classifier.
- `origin/ml-category-deployment` still serves the previous model. The improved joblib is only in this working tree.
- The local backup is gitignored. The same bytes are on the deploy branch, so recovery does not depend on the ignored file alone.
- `ml/MODEL_REPORT.md` still describes the original merchant-only run. The current numbers are in `ml/IMPROVEMENT_REPORT.md` and `ml/models/improvement_metrics.json`.
- Four held-out natural-language sentences are still wrong, and two of those wrong answers have a positive margin, so they are shown as ordinary suggestions. The held-out set has six labeled rows per category.
- Merchant grouped accuracy near 0.90 does not measure sentence wording. The validation fields returned by the API are the merchant out-of-fold scores.
- The AuroraGate license is still unverified.
- The uncertain style is readable, but it does not block Record. A person can save the typed expense without treating the closest category as a decision.

## Recommendation

Not ready for deployment.

The classifier can be considered for a later, separate deployment after the unrelated working-tree changes are kept out of that release and the improved model is explicitly approved. This audit did not commit, push, deploy, retrain, or change Render settings.
