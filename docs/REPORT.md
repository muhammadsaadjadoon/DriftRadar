# Feature Stability Under Distribution Shift: report

This report covers the case study that is built into DriftRadar. The same steps run on any table a user uploads.

## 1. Problem

A model is trained on the past and used in the future. When the world changes in between, it has to answer questions about rows it has never seen the like of.

**Data:** 150,000 real complaints to US banks, 14 features that are known when a complaint reaches the bank.

**Target:** does the customer get money back?

**Training:** 2018-01-01 to 2023-07-31, 62,497 rows, of which 40,000 are used. **Test:** 2026-01-01 to 2026-10-31, 26,683 rows. The two and a half years in between are left out, because a model that is not retrained really has to live through such a gap.

## 2. Degraded performance

| | AUC | 95% range |
|---|---|---|
| In training (five-fold, on unseen rows) | 0.797 | 0.791 to 0.801 |
| In 2026 | 0.780 | 0.774 to 0.788 |
| Difference | −0.016 | −0.025 to −0.006 |

![Diagnosis of the bank model](screenshots/06-diagnosis.png)

## 3. Detecting covariate shift

1. **Population stability index (PSI)** for each feature, in ten equal groups for numbers and the common values for text. Below 0.1 is stable, above 0.25 has drifted. Two corrections make it reliable: the value that pure chance would give for samples of this size is taken off, and for columns with many names the expected share of new names is estimated with the Good-Turing method.
2. **Kolmogorov-Smirnov or chi-square test**, corrected for the number of features with Holm's method. With this many rows almost every difference is significant, so the decision uses PSI, which measures the size.
3. **Old against new.** A model tries to tell old rows from new ones. Its AUC is 1.00. It only needs `form_version`, because the bureau changed its form.
4. **Usual movement.** The PSI between the two halves of the training period shows how much a feature always moved.

## 4. Unstable features

"Weight" is the share of the model's skill that is lost when the feature is shuffled. "Without it" is the change of the 2026 score when only this feature is removed.

| Feature | PSI | Inside training | Weight | Decision | Without it |
|---|---|---|---|---|---|
| `form_version` | 10+ | 0.00 | 0% | Drop | 0.000 |
| `company_complaints_30d` | 1.14 | 0.48 | 1% | Drop | +0.010 |
| `company_complaints_1y` | 0.96 | 0.83 | 1% | Drop | −0.002 |
| `issue` | 0.40 | 0.08 | 40% | Watch | −0.043 |
| `company_late_rate` | 0.35 | 0.31 | 0% | Drop | +0.003 |
| `company_payout_rate` | 0.33 | 0.28 | 42% | Watch | −0.022 |
| `submitted_via` | 0.27 | 0.12 | 0% | Drop | −0.002 |
| `sub_product` | 0.22 | 0.09 | 2% | Watch |  |
| `company` | 0.21 | 0.04 | 13% | Watch |  |
| `product_group` | 0.11 | 0.06 | 0% | Watch |  |
| `days_to_route` | 0.09 | 0.08 | 0% | Keep |  |
| `state` | 0.04 | 0.04 | 0% | Keep |  |
| `is_older_american` | 0.00 | 0.01 | 0% | Keep |  |
| `is_servicemember` | 0.00 | 0.00 | 0% | Keep |  |

## 5. Selecting the stable features

**Rule:** drop a feature when it has drifted **and** carries less than 5% of the model's skill. If it has drifted but carries more, keep it and watch it.

The rule uses only the features of both periods and the results of the training period. It never looks at a result from the test period. An automatic test turns every future result around and checks that the plan stays the same.

Dropped: `form_version`, `company_complaints_30d`, `company_complaints_1y`, `company_late_rate`, `submitted_via`.

**Why not drop everything that drifted?** `issue` and `company_payout_rate` have drifted too, but together they carry most of the skill. Without them the score falls to 0.727. Drift tells you where to look, not what to delete.

## 6. Retraining

Every version has the same model type and settings and is tested on the same rows. Ranges come from 200 bootstrap rounds.

| Version | Features | AUC in 2026 | Against the original |
|---|---|---|---|
| Original model | 14 | 0.780 (0.774 to 0.788) |  |
| **Stable plan** | 9 | 0.795 (0.789 to 0.801) | +0.014 (+0.011 to +0.017) |
| Every drifted feature dropped | 7 | 0.727 (0.719 to 0.736) | −0.053 (−0.061 to −0.047) |
| Weighted to look like today | 14 | 0.775 (0.769 to 0.783) | −0.005 (−0.010 to −0.002) |
| Recent history only | 14 | 0.775 (0.769 to 0.782) | −0.006 (−0.010 to −0.003) |
| Trained on the new data | 14 | 0.811 (0.804 to 0.818) | +0.030 (+0.024 to +0.036) |

The stable plan wins back 88% of the loss with 5 features less and without a single new label. In the training period it costs 0.002 AUC. New labels would help more.

## 7. Is it luck?

The same rule on six other choices of dates:

| Trained until | Tested on | In training | Original | Stable plan | Difference | All drifted dropped |
|---|---|---|---|---|---|---|
| 2021-01-01 | 2023-01-01 to 2023-12-31 | 0.784 | 0.766 | 0.762 | −0.004 | 0.693 |
| 2021-01-01 | 2026-01-01 to 2026-10-31 | 0.784 | 0.768 | 0.770 | +0.003, could be chance | 0.701 |
| 2022-01-01 | 2024-01-01 to 2024-12-31 | 0.795 | 0.810 | 0.807 | −0.003, could be chance | 0.719 |
| 2022-01-01 | 2026-01-01 to 2026-10-31 | 0.795 | 0.754 | 0.786 | +0.032 | 0.717 |
| 2023-08-01 | 2025-06-01 to 2026-05-31 | 0.797 | 0.802 | 0.808 | +0.006 | 0.748 |
| 2024-01-01 | 2026-01-01 to 2026-10-31 | 0.798 | 0.787 | 0.797 | +0.010 | 0.777 |

It is clearly better in 3 of 6 cases and clearly worse in 1. It helps most where the original model lost most. Dropping every drifted feature was worse every time.

## 8. Is the alarm reliable?

With all dates mixed up, nothing can have drifted. 1,680 checks:

| Rows then and now | Checks | Called moving | Called drifted |
|---|---|---|---|
| 500 | 560 | 0 | 0 |
| 2,000 | 560 | 0 | 0 |
| 10,000 | 560 | 0 | 0 |

A normal feature moved by a known amount, 200 times each with 2,000 rows:

| Moved by | PSI | Moving or drifted | Drifted |
|---|---|---|---|
| 0.0 SD | 0.00 | 0% | 0% |
| 0.2 SD | 0.04 | 0% | 0% |
| 0.4 SD | 0.15 | 98% | 0% |
| 0.6 SD | 0.34 | 100% | 100% |
| 0.8 SD | 0.60 | 100% | 100% |

Shifts of 0.2 standard deviations or less stay below the limit. That is intended, because they hardly change a model.

## 9. Conclusion

- The model lost 0.016 AUC in 2026. 7 of 14 features had drifted.
- Dropping the unneeded drifted features repaired most of it. Dropping all of them made it much worse.
- When the results themselves change, as in the bike rental sample, no choice of features helps. Only new labels do.

## 10. Limits

- Only gradient boosted trees were tested.
- The ranges do not include the luck of training a model once.
- The 5% limit was chosen while working with this dataset. Other data should confirm it.
- With strongly related features, shuffling one of them underestimates its weight.

To repeat the study: `cd backend && python -m driftradar.case_study.run`
