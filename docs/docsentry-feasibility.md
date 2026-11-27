# DocSentry Integration Feasibility Report

This report evaluates integrating [DocSentry](https://github.com/Pragun3691/DocSentry) as a PDF risk-triage layer for MedReach based on read-only inspection of DocSentry's source code, model card, artifacts, and test outputs. **DocSentry is not enabled or wired into MedReach's upload workflow yet.**

## 1. Inspected DocSentry Capabilities & Artifacts

- **Inference Pipeline** (`src/docsentry_extract.py`, `src/docsentry_infer.py`, `app/main.py`):
  - Reuses `thrember.features` (`GeneralFileInfo`, `ByteHistogram`, `ByteEntropyHistogram`, `StringExtractor`) to extract 658 static numeric features strictly from raw byte streams without parsing, rendering, or executing PDF objects.
  - Runs calibrated XGBoost (`models/best_model.joblib`, `416 KB`) + `IsotonicRegression` (`models/calibrator.joblib`, `1 KB`) + `shap.TreeExplainer` with a manual-review band `[0.290, 0.550]` (`benign`, `needs_review`, `malicious`) and out-of-distribution (OOD) envelope checks.
- **In-Memory Buffer Support**: `app/main.py` (`POST /scan`) reads uploaded bytes into memory (`await file.read(MAX_UPLOAD_SIZE + 1)`, capped at 20 MB), checks the `%PDF` header, calls `extractor.extract(content)` on raw `bytes`, and returns JSON without writing files to disk.
- **Privacy & Network Calls**: DocSentry makes **zero external network calls** during inference (all model/schema artifacts are local) and logs only `sha256`, byte size, verdict, probability, and latency. However, `POST /scan` currently has **no built-in service authentication**, so cross-service calls require an internal network or shared-secret token + TLS.

## 2. Accuracy, False-Positive & Synthetic-PDF Findings

From DocSentry's `MODEL_CARD.md` and `reports/demo_scan_results.csv`:
- **Benchmark Performance (EMBER2024 test split, N = 12,000, calibrated t = 0.4083)**: Accuracy `95.38%`, Precision `97.92%`, Recall `92.73%`, FPR `1.97%`, FNR `7.27%`, Review Rate `3.77%`.
- **Sub-100 KB Benign False-Positive Penalty**: Benign files `< 100 KB` (`n = 743`) have a **5.65% FPR** vs **0.25% FPR** for files `>= 100 KB` (`22.86x` disparity).
- **Synthetic / Small PDF Behavior**: In `reports/demo_scan_results.csv`, small synthetic PDFs triggered `needs_review` (`synthetic_a_minimal_blank.pdf`, 335 B, `P = 0.4082`, `ood_warning = True`) or false-positive `malicious` verdicts (`synthetic_b_one_page_text.pdf`, 832 B, `P = 0.9808`; `synthetic_c_20_page_report.pdf`, 3,684 B, `P = 0.7826`).
- **Real User PDF Sample (`user_pdf_1`–`user_pdf_9`)**: `7/9` classified `benign`, `2/9` routed to `needs_review` (driven by `/URI` and `/EmbeddedFile` indicators).
- **Implication for MedReach**: Using DocSentry as a **hard upload blocker** would reject legitimate small medical reports, prescriptions, or lab PDFs under 100 KB. Any benign classification is a statistical risk estimate, **not** a guarantee of safety or a substitute for signature-based antivirus.

## 3. Runtime & Render Free-Tier Assessment

- **Local Environment Measurement**: In this workspace's Python 3.13.2 environment, `fastapi`, `uvicorn`, `numpy`, and `psutil` were present, while `xgboost`, `shap`, `thrember`, `joblib`, and `pandas` were not installed; therefore live startup RAM, peak RSS, and per-PDF latency were not executed here.
- **Render Free-Tier (512 MB RAM) Compatibility**:
  - DocSentry's full `requirements.txt` includes `jupyter`, `matplotlib`, `seaborn`, `pyarrow`, `polars`, `lightgbm`, `xgboost`, `shap`, `scikit-learn`, and `thrember` (`signify<0.8.0`, `pefile`). Co-locating that Python stack with Node.js/Express in a single 512 MB container is **not viable**.
  - Even as a separate service, a stripped inference-only `requirements-serve.txt` (dropping notebook/plotting/polars/lightgbm packages) is necessary to fit comfortably inside 512 MB RAM and avoid slow cold starts.

## 4. Architecture Options Comparison

| Option | Pros | Cons | Recommendation |
|---|---|---|---|
| **1. Separate Authenticated FastAPI Service** | Isolates Python/ML memory and crashes from Node.js API; independent scaling; clean HTTP boundary. | Extra service deployment, cold-start latency, requires service auth + TLS for PHI transport. | **Recommended** if deployed as an asynchronous/advisory scanner with a stripped inference requirements file. |
| **2. Local Python Worker (`child_process`)** | No network hop. | Shares 512 MB container RAM with Node.js; high OOM risk on Render Free Tier. | Not recommended on 512 MB tier. |
| **3. Extracted Minimal Inference Engine (ONNX / JS)** | Single Node.js runtime. | Reimplementing `thrember` (`StringExtractor` regexes, `ByteEntropyHistogram`) and `IsotonicRegression` risks feature drift and violates reuse guarantees. | Not recommended without an official feature-parity test suite. |

## 5. Isolated Proof of Concept & Required Configuration

- An isolated, **disabled-by-default** Node.js client is available in `server/src/security/docsentry-scanner.js` (covered by `server/test/docsentry-scanner.test.js`).
- It activates **only** when `DOCSENTRY_URL` is configured, uses `FormData` + `AbortSignal.timeout` (no new dependencies), sends optional `X-Scanner-Token`, and degrades gracefully on timeouts, malformed responses, or 5xx errors.
- **Required Before Any Production Rollout**:
  1. Strip DocSentry's `requirements.txt` to inference-only dependencies and benchmark peak RSS + latency on target hardware.
  2. Add shared-secret / mTLS authentication to DocSentry's `/scan` endpoint.
  3. Decide policy: **advisory flagging / Admin review queue** (recommended) rather than hard-blocking patient uploads under 100 KB.
