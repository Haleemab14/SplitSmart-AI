# Expense-category diagnostic

Diagnostic only. The saved model, metrics, and application code were not changed. `test.csv` was not used. LinearSVC decision scores below are margins, not probabilities. A larger margin means the model places that class farther on the correct side of its boundary. A negative winning margin means every class is on the weak side, and the predicted label is only the least weak one. These scores do not add up to 1 and are not confidence percentages.

The local artifact `ml/models/category_classifier.joblib` was loaded with the project virtual environment. Predictions use the same fields the live API sends: a description, an amount in dollars, and a full English weekday. Text is lowercased and whitespace is collapsed by the same `normalize_description` function used in training.

## What the website sends

The expense form does not ask for a weekday. `frontend/js/expenses.js` sends the description, the numeric amount, and the browser's local weekday (`Sunday` through `Saturday`). Node trims and collapses spaces, then forwards those three fields only. It does not lowercase the text and does not convert the amount to cents. FastAPI lowercases the description, checks that the amount is a positive finite number, and canonicalizes the weekday. The model then receives `description_norm`, `amount`, and `day_of_week`.

Those names, types, and category strings match training:

- Training and inference both call `normalize_description`.
- The amount stays in dollars. Training amounts run from 3.00 to 900.00, with mean 53.35. The saved scaler uses that same mean and a scale of 80.13.
- Weekdays are the seven full English names the one-hot encoder saw.
- The response category is the model's own label. Node does not rename it.

This is not a train/serve mismatch of preprocessing, feature names, units, or label strings.

## Test predictions

Each row uses the amount and weekday in the request. The margin is the winning class only. The next class is the runner-up.

| Description | Amount | Day | Expected | Predicted | Winning margin | Runner-up | Runner-up margin | Match |
| --- | ---: | --- | --- | --- | ---: | --- | ---: | --- |
| Uber ride | 12 | Monday | Transportation | Transportation | 1.851 | Food & Dining | -0.725 | yes |
| Netflix monthly subscription | 15 | Monday | Subscriptions | Entertainment | -0.015 | Subscriptions | -0.466 | no |
| Dinner | 12 | Monday | Food & Dining | Shopping | -0.461 | Food & Dining | -0.539 | no |
| Dinner at a restaurant | 12 | Monday | Food & Dining | Bills & Utilities | 0.566 | Subscriptions | -0.712 | no |
| Grocery shopping | 45 | Tuesday | Groceries | Groceries | 1.282 | Miscellaneous | -0.937 | yes |
| Electricity bill | 80 | Wednesday | Bills & Utilities | Groceries | -0.588 | Subscriptions | -0.773 | no |
| Hotel booking | 150 | Thursday | Travel | Travel | 1.408 | Groceries | -0.657 | yes |
| Pharmacy medicine | 20 | Friday | Health & Fitness | Health & Fitness | 0.910 | Food & Dining | -0.947 | yes |
| Movie tickets | 25 | Saturday | Entertainment | Shopping | -0.484 | Food & Dining | -0.678 | no |
| Monthly Spotify subscription | 10 | Sunday | Subscriptions | Entertainment | -0.347 | Subscriptions | -0.372 | no |

Four of the ten match the expected category. The four correct answers have clearly positive margins (0.91 to 1.85). Four of the six mistakes have negative winning margins, so the model is not strongly committed. Netflix is effectively a tie: Entertainment wins by 0.015 over a negative score.

Changing only the weekday, while keeping the description and amount fixed, flips two phrases:

- `Dinner` is Shopping on Monday through Thursday, Saturday, and Sunday. It is Food & Dining on Friday only. Every one of those margins is about -0.46 to -0.50.
- `Monthly Spotify subscription` is Entertainment on six days and Subscriptions on Friday. The two margins stay within about 0.15 of each other.

The other eight phrases do not change category across the week. The website always sends today's weekday, so those two phrases can change for the same user on a different day even though the form has no day field.

## Why each phrase lands where it does

The vectorizer keeps word unigrams and bigrams of at least two characters. Tokens it never saw during training contribute nothing. Coefficients below are the LinearSVC weight of that one token toward a class.

| Phrase | Tokens the model recognizes | Tokens it has never seen | What decides the label |
| --- | --- | --- | --- |
| Uber ride | `uber`, `ride` | the bigram `uber ride` | Both known tokens point to Transportation (`uber` 1.55, `ride` 2.09). |
| Netflix monthly subscription | `netflix`, `subscription` | `monthly` and both bigrams | `netflix` weights Entertainment at 1.46 and Subscriptions at -0.34. `subscription` weights Subscriptions at 1.14. Entertainment wins. |
| Dinner | none | `dinner` | Amount and weekday only. |
| Dinner at a restaurant | `at` | `dinner`, `restaurant`, and both bigrams | `at` weights Bills & Utilities at 1.62 and Food & Dining at -0.35. |
| Grocery shopping | `grocery` | `shopping` and the bigram | `grocery` weights Groceries at 1.99. |
| Electricity bill | `bill` | `electricity` and the bigram | Training uses `electric` for utilities (weight 1.00). The word `bill` instead weights Subscriptions at 0.78. No class is positive; Groceries wins a negative margin. |
| Hotel booking | `booking` | `hotel` and the bigram | `booking` weights Travel at 2.27. The plural `hotels` exists and also points to Travel, but this phrase does not contain it. |
| Pharmacy medicine | `pharmacy` | `medicine` and the bigram | `pharmacy` weights Health & Fitness at 1.79. |
| Movie tickets | none | `movie`, `tickets`, and the bigram | Amount and weekday only. |
| Monthly Spotify subscription | `spotify`, `subscription` | `monthly` and both bigrams | `spotify` weights Entertainment at 1.00 and Subscriptions at -0.10. It nearly ties the subscription token, and Friday flips the result. |

## Relevant training examples

`train.csv` has 8,400 rows, 6,125 distinct descriptions, and 10 category names. Every raw description is entirely uppercase. The median description is 3 tokens and the longest is 5. About 2.3% contain the letters `at`. There are no sentence-style descriptions.

Food, dinner, and restaurants:

- Rows containing `dinner`: 0.
- Rows containing `restaurant`: 0.
- Rows containing the word `food`: 0.
- Food & Dining examples are merchant codes: `KFC #3958`, `STARBUCKS STORE 8571`, `MCDONALDS #6856`, `DOORDASH *3386`, `UBER EATS 5172`, `CHIPOTLE 3286`, `PANERA BREAD`.
- Food & Dining amounts sit low: median 10.39, range 5.00 to 65.00. An amount of 12 is plausible for that class, but the word `dinner` never appears, so the amount cannot rescue it.

Streaming and subscriptions:

- `NETFLIX.COM` and dated or regional variants: 76 rows. 68 are Entertainment. 0 are Subscriptions. The repeated description `NETFLIX.COM` itself is conflicting: 21 Entertainment, plus one each of Transportation, Bills & Utilities, and Health & Fitness.
- `SPOTIFY USA` and variants: 82 rows. 73 are Entertainment. None of the counted rows are Subscriptions. `SPOTIFY USA` is conflicting: 28 Entertainment, plus single rows in other classes.
- Rows containing `stream`: 0.
- Rows containing `subscri`: 70, of which 62 are Subscriptions. The dominant text is `OPENAI *SUBSCRIPTION`, not Netflix or Spotify.
- Other Subscriptions examples: `ADOBE CREATIVE CLD`, `MICROSOFT 365`, `NOTION LABS`, `AMAZON.COM PRIME MEMBER`, `APPLE.COM/BILL`, `LINKEDIN PREMIUM`.
- The word `monthly` is not in the vocabulary.

Groceries, bills, travel, health, and transport:

- `grocery` appears mainly as `WALMART GROCERY`: 130 rows, 124 labeled Groceries.
- `electricity` does not occur. `PG&E ELECTRIC` does: 98 rows, 86 labeled Bills & Utilities. The shorter token `electric` carries the utilities signal. The token `bill` does not: descriptions containing `bill` are mostly `APPLE.COM/BILL` (Subscriptions) and entertainment charges. Of 133 such rows, 59 are Entertainment and 57 are Subscriptions. Only 1 is Bills & Utilities.
- `hotel` as a singular word is not in the vocabulary. `MARRIOTT HOTELS` accounts for the travel signal: 59 rows containing `hotel`, 42 labeled Travel. `booking` is a strong Travel token, largely from `BOOKING.COM`, which also appears at least once under Bills & Utilities.
- `pharmacy` appears as `CVS *PHARMACY`: 188 rows, 148 labeled Health & Fitness. `medicine` does not occur.
- `movie` does not occur. Entertainment merchant examples include `TICKETMASTER`, `AMC THEATRES`, `HULU`, `STEAM GAMES`, and `DISNEY PLUS`.
- `UBER *TRIP`: 216 rows, 204 Transportation. `UBER EATS`: 67 rows, 63 Food & Dining. `Uber ride` is correct because both `uber` and `ride` point to Transportation. `ride` also matches `LYFT *RIDE`.

The English word `at` is the same vocabulary entry as the `at` token split out of `AT&T`. The default tokenizer treats `&` as a break, so `AT&T WIRELESS` becomes the token `at` plus `wireless`. That token occurs on 192 training rows, and 172 of them are Bills & Utilities. Its weight toward Bills & Utilities is 1.62. Its weight toward Food & Dining is -0.35. That is why `Dinner at a restaurant` is predicted as a utility bill: `dinner` and `restaurant` are invisible, and `at` is an AT&T feature.

## Category imbalance

Counts and amount ranges in `train.csv`:

| Category | Rows | Share | Distinct descriptions | Amount median | Amount range |
| --- | ---: | ---: | ---: | ---: | --- |
| Groceries | 1191 | 14.2% | 1105 | 36.92 | 15.01–220 |
| Transportation | 1138 | 13.5% | 988 | 12.12 | 3–90 |
| Food & Dining | 1096 | 13.0% | 931 | 10.39 | 5–65 |
| Shopping | 1082 | 12.9% | 955 | 33.70 | 10–350 |
| Bills & Utilities | 768 | 9.1% | 397 | 67.16 | 30.03–260 |
| Entertainment | 711 | 8.5% | 442 | 17.37 | 8–75 |
| Health & Fitness | 697 | 8.3% | 598 | 28.89 | 10–180 |
| Miscellaneous | 684 | 8.1% | 424 | 37.85 | 5.05–500 |
| Subscriptions | 599 | 7.1% | 265 | 13.21 | 5.01–55 |
| Travel | 434 | 5.2% | 260 | 138.65 | 60.44–900 |

The largest class is about 2.7 times the smallest. Training used `class_weight="balanced"`. Every class has hundreds of rows, so this is not an empty-class failure. Subscriptions is the second-smallest class and has fewer distinct descriptions (265) than Food & Dining (931). The practical gap is coverage, not row count: Subscriptions is represented by software and membership merchants, while Netflix and Spotify are present in volume but labeled Entertainment. Food & Dining is large, but only as restaurant and delivery merchant codes. Travel amounts start at 60.44, so a 150 hotel charge is in range; a cheap dinner amount is not what separates Travel from Food.

146 normalized descriptions, covering 1,754 rows, have more than one category. On those rows the majority label is right at most 85.3% of the time. The out-of-fold LinearSVC accuracy on that subset is 83.2%. Repeated merchants such as `NETFLIX.COM`, `SPOTIFY USA`, `AT&T WIRELESS`, and `MARRIOTT HOTELS` are internally inconsistent. The model follows the majority label. It cannot be perfect on those strings from text alone.

## Confusion matrix

Out-of-fold results for `tfidf_linear_svc`, grouped by normalized description, 8,400 training rows, seed 42:

- Accuracy 0.896
- Macro F1 0.889
- Weighted F1 0.896
- No class has zero recall
- Subscriptions is the weakest class: precision 0.800, recall 0.843, F1 0.821, support 599
- Entertainment is next: precision 0.826, recall 0.845, F1 0.835, support 711
- Food & Dining looks strong inside this set: precision 0.932, recall 0.921, F1 0.926, support 1,096

Largest off-diagonal counts, true label then predicted label:

| True label | Predicted label | Rows |
| --- | --- | ---: |
| Entertainment | Subscriptions | 53 |
| Subscriptions | Entertainment | 44 |
| Shopping | Entertainment | 32 |
| Shopping | Travel | 27 |
| Shopping | Food & Dining | 21 |
| Groceries | Miscellaneous | 18 |
| Food & Dining | Subscriptions | 15 |
| Bills & Utilities | Groceries | 10 |

Entertainment and Subscriptions are the main pair. Of the Entertainment rows the model missed, 53 of about 110 went to Subscriptions. Of the Subscriptions rows it missed, 44 of 94 went to Entertainment. That matches the training labels: streaming merchants are mostly Entertainment, while `subscription` and `APPLE.COM/BILL` are Subscriptions, and the two vocabularies overlap in ordinary words such as `bill`.

Food & Dining's errors are small and spread out. The matrix does not show a Dinner-to-Shopping problem, because no training description is the word dinner. The live failures on everyday sentences sit outside the distribution that produced the 0.896 accuracy.

## Why validation hides these failures

`StratifiedGroupKFold` keeps a normalized description entirely inside one fold. That stops `NETFLIX.COM` from being memorized in training and then scored on the same string. It still tests descriptions of the same kind: uppercase merchant codes of one to five tokens, often with store numbers, dates, and state abbreviations.

It does not test:

- lowercase or sentence descriptions such as `Dinner at a restaurant`
- words absent from the merchant vocabulary (`dinner`, `restaurant`, `movie`, `electricity`, `monthly`, `hotel`)
- the English word `at`, which is common in user text and rare in the training text except as the AT&T fragment

A model can score 0.896 on held-out merchant codes and still have no feature for the phrases people type into SplitSmart. Acceptance compared that merchant-code score with a keyword baseline and a 0.65 macro-F1 floor. Those checks passed. They do not measure this live behavior.

## Causes

Confirmed from the artifact and `train.csv`:

1. The live mistakes reproduce locally. Uber, grocery, hotel booking, and pharmacy match the expected class with positive margins. Netflix, both dinner phrases, the electricity bill, movie tickets, and Spotify do not.
2. Training and inference use the same normalization, feature names, dollar amounts, weekday names, and category strings. The proxy does not rename categories.
3. `dinner`, `restaurant`, `food`, `movie`, `tickets`, `electricity`, `monthly`, and singular `hotel` are absent from the training vocabulary. For `Dinner` and `Movie tickets`, the text contributes no features. Amount and weekday alone choose the class, the winning margin is negative, and the weekday can change Dinner's label.
4. `Dinner at a restaurant` is Bills & Utilities because its only known token is `at`, and that token was learned from `AT&T` payment descriptions (172 of 192 rows).
5. Netflix and Spotify are labeled Entertainment in the training data (68 of 76 Netflix rows, 73 of 82 Spotify rows, and zero Netflix rows labeled Subscriptions). The model coefficients follow that majority. Calling the prediction incorrect assumes a product label the dataset does not use.
6. `subscription` does point to Subscriptions, but in these sentences it loses to `netflix` or `spotify`, except Spotify on Friday, where the two margins are close enough for the weekday feature to flip the class.
7. `Electricity bill` misses Bills & Utilities because the utilities evidence is the token `electric`, as in `PG&E ELECTRIC`, while `bill` mostly marks Apple and other non-utility charges.
8. Several wrong answers are low-margin decisions. The API exposes only the winning margin, under the name `prediction_score`, and the page displays the winning category as a suggestion without that margin.
9. Grouped cross-validation never sees this writing style, so the published accuracy does not contradict these failures.

Hypotheses, not yet tested by a new model:

- Adding user-written phrases, with an explicit label for each phrase, would give the missing tokens a class. That requires a label decision for streaming services before any retraining.
- Keeping merchant codes such as `AT&T` as one token would stop the English word `at` from inheriting the utility weight. It could also change AT&T predictions, so it needs a before-and-after check on those rows.
- Returning no suggestion, or marking it uncertain, when the winning margin is negative or the top two classes are close would hide the least reliable guesses. Dinner, movie tickets, the electricity bill, and Spotify are in that region. Uber, grocery, hotel booking, and pharmacy are not.
- A keyword override could force these ten phrases to the expected labels. It would also hide the missing vocabulary, disagree with the Netflix and Spotify majorities in `train.csv`, and create a second classifier beside the model. That is not recommended as the fix.

## Recommended improvements

Do these only after the label policy is chosen. Do not retrain on `test.csv`.

1. Decide whether streaming merchants stay Entertainment, as the current majority labels say, or become Subscriptions, as the product examples expect. The model cannot satisfy both.
2. Add a small set of everyday descriptions for food, groceries, bills, travel, health, entertainment, and subscriptions. Label them under that policy. Keep them separate from `test.csv`, and do not score a new model on the same sentences used to design it.
3. Revisit tokenization so `AT&T` is not stored as the word `at`. Check AT&T rows and the sentence `Dinner at a restaurant` together.
4. Treat a negative or near-tie margin as an uncertain suggestion instead of a firm category.
5. Keep reporting grouped out-of-fold scores, and add a separate check on user-style phrases so merchant-code accuracy cannot pass a model that has never seen those phrases.

No source file, model, metric file, Render setting, or category name was changed for this diagnosis.
