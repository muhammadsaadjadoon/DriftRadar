<div align="center">

<img src="frontend/public/logo.svg" alt="DriftRadar logo" width="116">

# DriftRadar

### Your model didn't change. The world did.

**A full-stack machine learning workspace that shows which features moved since training, what that costs, and how to retrain on the ones that held still.**

[![CI](https://github.com/muhammadsaadjadoon/DriftRadar/actions/workflows/ci.yml/badge.svg)](https://github.com/muhammadsaadjadoon/DriftRadar/actions/workflows/ci.yml)
![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB?style=flat-square&logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-Backend-009688?style=flat-square&logo=fastapi&logoColor=white)
![scikit-learn](https://img.shields.io/badge/scikit--learn-ML-F7931E?style=flat-square&logo=scikitlearn&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=111)
![TypeScript](https://img.shields.io/badge/TypeScript-Web%20app-3178C6?style=flat-square&logo=typescript&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-Storage-003B57?style=flat-square&logo=sqlite&logoColor=white)

[Quick start](#quick-start) · [Product tour](#product-tour) · [How it works](#how-it-works) · [Results](#results) · [Accuracy](#accuracy) · [API](#api)

<img src="docs/screenshots/readme-feature.png" alt="DriftRadar: your model did not change, the world did" width="100%">

</div>

## Overview

A model learns from the past and works in the future. Customers change, forms change, prices change, and the score slowly falls. By the time somebody notices, nobody knows which feature is to blame.

Upload one table with old and new rows. DriftRadar tells you:

1. **How much the model really lost**, and whether chance could explain it.
2. **Which features moved**, when they moved and how far.
3. **What to do**: drop the right features, collect new labels, or leave it alone.

It works for yes/no targets, classes and numbers, and reads CSV, Excel and Parquet files.

## Features

| Area | What it does |
|---|---|
| **Monitors** | Every model in one list with its state, its score over time and the next step |
| **Date cutter** | Drag two markers over your data to set where the past ends and the test begins |
| **Timeline** | The score and all features on one time axis, like the tracks of a recording. Drag through the years |
| **Inspector** | Each feature as a 3D sculpture of paper sheets, its spread then and now, and its link to the result |
| **Retrain** | Five remedies on the same test rows, with a range for each, and a reason for every feature |
| **New data** | Drop this month's file on a monitor and see at once what moved |
| **Export** | A standalone retraining script, the feature table, and a report to print or save as PDF |
| **Guide** | A small world to play with: move the rows, change the rules, and watch the model fail |
| **Search** | `Ctrl K` jumps to any monitor or page |
| **Accounts** | Sign up, sign in, profile with picture, password change, guest mode that can become an account |
| **Look** | Light and dark themes, WebGL, and layouts for desktop and phone |

## Quick start

**You need** [Python 3.11 or newer](https://www.python.org/downloads/) and [Node.js LTS](https://nodejs.org) (22.22 or newer).

```bash
git clone https://github.com/muhammadsaadjadoon/DriftRadar.git
cd DriftRadar
python run.py
```

On Windows you can also double-click `start_windows.bat`. In VS Code, press `Ctrl+Shift+B`.

The first start creates its own environment, installs the packages and builds the web app. That takes a few minutes. After that it starts in seconds at **http://localhost:8000**.

No dataset at hand? Choose **Try it first** and open one of the three samples.

| Command | Purpose |
|---|---|
| `python run.py` | Start the app |
| `python run.py --port 8001` | Use another port |
| `python run.py --no-browser` | Start without opening the browser |
| `docker build -t driftradar .` then `docker run -p 8000:8000 -v driftradar:/data driftradar` | Run it in Docker |

## Product tour

### A bank model meets 2026

![150,000 complaints to US banks as a paper sculpture, one sheet for each quarter](docs/screenshots/readme-case-study.jpg)

**150,000 complaints to US banks.** A model learns until July 2023 who gets money back, then has to work in 2026. The orange sheet is early 2025, when half of all complaints were suddenly about money transfers.

### Which features moved

![Every feature, how far it moved from the training period, its PSI and the plan](docs/screenshots/readme-features.png)

**Every feature on one timeline.** How far it moved, its stability index, how much the model needs it, and the decision: keep, watch or drop.

### Diagnosis in dark theme

![Diagnosis with the score over time and the feature inspector](docs/screenshots/readme-diagnosis-dark.png)

**The score and the features together.** Training against newer data, with the reason for every decision beside it.

### Does it work with other dates?

![The stable plan tested on six other choices of dates, with false alarm and missed drift checks](docs/screenshots/readme-accuracy.png)

**One good result could be luck.** The same plan was tested on six other choices of dates, and checked for false alarms and missed drift.

### Guide: two ways a model goes wrong

![Move the sliders: the rows move, or the rules change](docs/screenshots/readme-guide.png)

**Move the sliders.** The first failure is visible in the features. The second is not.

### Settings in dark theme

![Profile, password and appearance settings in dark theme](docs/screenshots/readme-settings-dark.png)

**Your account, your computer.** Profile, password and appearance, with light and dark themes.

<details>
<summary><b>More screens</b></summary>

| | |
|---|---|
| **Monitors** ![Monitors](docs/screenshots/03-monitors.png) | **Scan in progress** ![Scan](docs/screenshots/05-scanning.png) |
| **New data** ![New data](docs/screenshots/08-new-data.png) | **Export** ![Export](docs/screenshots/09-export.png) |
| **Report** ![Report](docs/screenshots/10-report.png) | **Search** ![Search](docs/screenshots/11-search.png) |
| **Guide** ![Guide](docs/screenshots/12-guide.png) | **Settings** ![Settings](docs/screenshots/14-settings.png) |
| **Create account** ![Create account](docs/screenshots/02-create-account.png) | **Dark theme** ![Dark theme](docs/screenshots/15-dark.png) |

</details>

## How it works

```mermaid
flowchart LR
  A[Table with dates] --> B[Train on the past]
  B --> C[Score past and future]
  C --> D[Measure every feature]
  D --> E[Old or new? test]
  E --> F[Plan, without future results]
  F --> G[Retrain and compare]
  G --> H[Advice, script, report]
```

| Question | Method |
|---|---|
| Did the model get worse? | Five-fold score on the training period against the score on the test period, with bootstrap ranges |
| Did a feature move? | Population stability index, minus what chance would give. New names are expected at the rate that Good and Turing predict |
| Is it significant? | Kolmogorov-Smirnov or chi-square, with Holm's correction |
| Did everything move together? | A model tries to tell old rows from new ones |
| Does the model need the feature? | Permutation importance on training rows the model did not see |
| Did its link to the result change? | The lesson of the past applied to new rows, group by group |

### The stable plan

| Moved | Weight in the model | Decision |
|---|---|---|
| PSI below 0.1 | Any | Keep |
| PSI 0.1 to 0.25 | Any | Keep and watch |
| PSI above 0.25 | 5% or more | Keep and watch |
| PSI above 0.25 | Below 5% | **Drop** |

The plan never looks at a result from the test period, so the comparison afterwards is fair.

## Results

The app includes a study of **150,000 real complaints to US banks**: trained until July 2023, used in 2026. The score fell from 0.797 to 0.780 AUC.

| Version | Features | AUC in 2026 | Against the original |
|---|---|---|---|
| Original model | 14 | 0.780 (0.774 to 0.788) |  |
| **Stable plan** | 9 | 0.795 (0.789 to 0.801) | +0.014 (+0.011 to +0.017) |
| Every drifted feature dropped | 7 | 0.727 (0.719 to 0.736) | -0.053 (-0.061 to -0.047) |
| Weighted to look like today | 14 | 0.775 (0.769 to 0.783) | -0.005 (-0.010 to -0.002) |
| Recent history only | 14 | 0.775 (0.769 to 0.782) | -0.006 (-0.010 to -0.003) |
| Trained on the new data | 14 | 0.811 (0.804 to 0.818) | +0.030 (+0.024 to +0.036) |

Dropping everything that drifted is the obvious repair, and it makes the model much worse. Dropping only what it hardly needs wins back most of the loss.

On six other choices of dates the plan was clearly better 3 times and clearly worse once. Full write-up: [docs/REPORT.md](docs/REPORT.md). Data: [data/README.md](data/README.md).

## Accuracy

**False alarms:** 0 in 1,680 checks on real features with mixed-up dates, where nothing can have drifted.

**Missed drift**, for a normal feature that was moved on purpose:

| Moved by | PSI | Moving or drifted | Drifted |
|---|---|---|---|
| 0.0 SD | 0.00 | 0% | 0% |
| 0.2 SD | 0.04 | 0% | 0% |
| 0.4 SD | 0.15 | 98% | 0% |
| 0.6 SD | 0.34 | 100% | 100% |
| 0.8 SD | 0.60 | 100% | 100% |

## Project structure

```text
driftradar/
├── run.py                     start everything with one command
├── start_windows.bat          the same, with a double-click
├── backend/
│   ├── driftradar/
│   │   ├── engine/
│   │   │   ├── data.py        read files, dates and features
│   │   │   ├── model.py       the model, scores and ranges
│   │   │   ├── drift.py       stability index, tests, shapes
│   │   │   ├── scan.py        one scan from start to advice
│   │   │   └── codegen.py     writes the retraining script
│   │   ├── case_study/        the bank complaints study
│   │   ├── api.py             FastAPI routes
│   │   ├── db.py              SQLAlchemy tables
│   │   ├── jobs.py            background scans and files
│   │   └── security.py        passwords and sessions
│   ├── samples/               two small sample tables
│   └── tests/
├── frontend/
│   └── src/
│       ├── parts/             sculpture, timeline, inspector, date cutter
│       ├── screens/           one file per screen
│       └── css/
├── data/                      case study dataset
├── docs/                      report and screenshots
└── scripts/                   how the datasets were made
```

## API

Interactive documentation runs at http://localhost:8000/docs.

| Method and path | Purpose |
|---|---|
| `POST /api/auth/register`, `/login`, `/guest`, `/logout` | Accounts |
| `POST /api/datasets` | Upload a file |
| `POST /api/scans` | Start a scan |
| `GET /api/scans/{id}` | Progress, result and checks |
| `POST /api/scans/{id}/rerun` | Scan again, with the same or with new dates |
| `POST /api/scans/{id}/checks` | Compare a newer file with the training period |
| `GET /api/scans/{id}/retrain.py` | Retraining script |
| `GET /api/scans/{id}/features.csv` | Feature table |

Requests that change something need the header `X-DriftRadar: 1`.

## Develop

```bash
# Terminal 1: backend with auto reload
cd backend
python -m venv .venv
.venv\Scripts\activate            # macOS and Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
uvicorn driftradar.api:app --reload

# Terminal 2: web app with auto reload at http://localhost:5173
cd frontend
npm ci
npm run dev
```

## Tests

```bash
cd backend && python -m pytest     # drift, scores, plan, API, security, generated scripts
cd frontend && npm test            # screens, user flows, the guide
```

The tests plant known changes and check that exactly those are found, turn all future results around to prove that the plan does not use them, compare the scores with scikit-learn, and run every generated script. GitHub Actions runs them on Windows and Linux.

## Privacy and limits

- Files, accounts and monitors stay in `backend/storage` on your computer. Nothing is sent anywhere.
- A table needs a date in every row and at least 400 rows.
- At most 40,000 rows are used to train and 30,000 to test, so large files stay fast.
- The model is always a gradient boosted tree with standard settings. The scores are for comparison, not a tuned benchmark.
- Small differences between two versions can also come from the luck of training once.
- There is no email check and no password reset. Read [SECURITY.md](SECURITY.md) before you put it online.

## Author

**Muhammad Saad Jadoon**, AI Engineer
[GitHub](https://github.com/muhammadsaadjadoon) · [LinkedIn](https://www.linkedin.com/in/muhammad-saad-jadoon/) · [Portfolio](https://muhammadsaadjadoon.netlify.app)

## Rights

© 2027 Muhammad Saad Jadoon. All rights reserved. This project is not open source. The complaint data comes from the US Consumer Financial Protection Bureau. The bike data is by H. Fanaee-T and J. Gama, CC BY 4.0.
