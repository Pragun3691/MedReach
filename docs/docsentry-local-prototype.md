# Local DocSentry advisory prototype

The prototype runs only through a synthetic demo command. MedReach uploads, video consultations and downloads have no scanner hook. Existing file validation and authorization remain authoritative. A statistical verdict never approves, rejects, quarantines or shares a file.

## Reproduce the synthetic demo

1. Use the trusted local checkout of DocSentry at `dcf6a318707dcf3d37d4e7671db63354643a3da5` and EMBER2024 at `0ef753e81d98bf209f71b03cd331dfc190b5b54d`. Keep both in read-only or owner-controlled directories. The worker accepts only the bundled hashes for the model, calibrator, feature schema, preprocessing report, thresholds, DocSentry extractor, and upstream feature module.
2. Use an existing trusted DocSentry virtual environment. The local reference uses Python 3.13.2, NumPy 2.5.5, pandas 3.1.1, XGBoost 3.4.1, scikit-learn 1.9.1, joblib 1.6.0 and psutil 7.2.2, plus the pinned `pefile` and `signify` dependencies of the feature module. For a fresh Windows environment, review and use the pinned requirements from that DocSentry checkout. Dependency installation is a separate setup step. The prototype does not install anything, and scanning does not require the training dataset.
3. From the MedReach root, configure absolute paths in a separate PowerShell process. Set `DOCSENTRY_PYTHON` to the actual base interpreter and `DOCSENTRY_VENV` to the trusted dependency environment. To locate the base executable on Windows, run the virtualenv interpreter with `-I -B -S -c "import sys; print(sys._base_executable)"`. Use the resulting path for the worker so its deadline terminates inference directly, including on Windows.

```powershell
$env:DOCSENTRY_PYTHON = 'C:/path/to/Python/python.exe'
$env:DOCSENTRY_VENV = 'C:/path/to/DocSentry/.venv'
$env:DOCSENTRY_CHECKOUT = 'C:/path/to/DocSentry'
$env:DOCSENTRY_EMBER_CHECKOUT = 'C:/path/to/EMBER2024'
$env:DOCSENTRY_LOCAL_ENABLED = 'true'
npm --prefix server run docsentry:local
```

The flag defaults to off. The demo accepts no file arguments. It generates PDFs in memory, checks two scores against the recorded reference, tests concurrent admission and the input limit, and demonstrates recovery after a missing artifact bundle and a forced timeout. Output uses fixed synthetic fixture labels and aggregate timing and memory figures. Clear the flag when finished. It has no effect on normal application startup.

## Runtime boundaries

- Node starts one disposable Python subprocess per scan. One Node process accepts one scan at a time and returns `busy` during an existing scan. There is no queue. Node refuses input over 2 MiB before spawning, bounds child output at 4 KiB, and kills the child at the wall-clock deadline. The admission slot is released after the child closes. The demo defaults to 30 seconds including cold startup. To measure a slower host, set `DOCSENTRY_DEMO_DEADLINE_MS` to at most 120000. The forced-timeout check uses a separate 25 ms deadline.
- The worker repeats the input cap, verifies artifacts before executing the extractor or deserializing either joblib file, and loads the verified bytes directly. It runs with Python isolated mode, bytecode and site startup hooks disabled, an allowlisted environment, and one native compute thread. A Python audit hook denies socket and child-process operations. These controls do not substitute for OS-enforced isolation of native dependencies.
- The prototype uses anonymous local pipes. It starts no network listener and writes no input, original filenames, file hashes or document identifiers to disk or logs. Worker standard error is discarded, and output is restricted to status or validated advisory fields and measurements. The older HTTP adapter remains disconnected.
- The worker runs the pinned feature extractor, XGBoost prediction, isotonic calibration, review-band logic, and the pinned detector’s distribution warning thresholds without loading SHAP. The Node adapter strictly checks types, ranges, and the local model version. Timeout, busy, unavailable, invalid input, artifact error and malformed response are separate from predictions.

## Limits before any enablement

The demo verifies parity for two synthetic reference scores. It cannot establish detection accuracy for medical documents. The classifier’s highest-risk label on a harmless fixture is a false alert. The timing and peak resident-memory measurements cover a cold subprocess on the test host. They do not establish production percentiles, Linux container headroom, or Render suitability. The concurrency limit applies to a single supervisor. A production-scale design also needs a separately approved privacy and review workflow, OS-enforced resource and network isolation, a reproducible inference-only dependency package, and benchmark results for that package. This task does not authorize scanning patient uploads.

See the [read-only feasibility evidence](docsentry-feasibility.md) and the [historical synthetic benchmark](evidence/docsentry-synthetic-benchmark.json).

## Observed synthetic run

One Windows run used the local Python 3.13.2 environment, the direct base interpreter, one native thread, and a 120-second configured ceiling. Each row started a new worker. Wall time includes process startup and exit. Peak resident memory is the child’s peak working set.

| Synthetic input | Wall time | Peak resident memory |
| --- | ---: | ---: |
| 335-byte blank PDF | 14.82 s | 176.6 MiB |
| 832-byte text PDF | 14.67 s | 176.7 MiB |
| 2 MiB padded text PDF | 21.25 s | 209.7 MiB |
| Blank PDF after failure recovery | 16.26 s | 177.0 MiB |

The blank and text scores matched the historical estimates within the recorded rounding, at 0.4082 and 0.9808 respectively. The harmless text fixture produced a high-risk verdict. The 25 ms forced deadline reported a timeout and reaped the worker in 50 ms wall time. Busy admission, oversize rejection, missing-artifact rejection, and the subsequent successful scan also passed. These single-run observations include startup and cannot be used as production percentiles.
