# DocSentry feasibility — measured local review, 30 November 2026

> Final release documentation navigation: this feature guide/report is preserved as dated engineering evidence. Current integrated commands, provisioning, deployment status and verification are indexed in [INDEX.md](INDEX.md); [FINAL-RELEASE-READINESS.md](FINAL-RELEASE-READINESS.md) records the final checkpoint. Historical simulation, storage and test-count descriptions below must be read with their dated integration updates.

**Decision: keep DocSentry disabled and disconnected from normal MedReach uploads.** A separate, authenticated, bounded **advisory** Python worker is technically feasible for a college-project demonstration after owner approval. Mandatory ML blocking and co-locating the current full pipeline with Node on a free instance are not recommended. No service was deployed, listening scanner started, real document scanned or MedReach dependency/configuration changed for this evaluation.

This replaces the historical unmeasured report. Upload hardening and remaining format-validation limits are documented in [Upload security review](UPLOAD-SECURITY-REVIEW.md).

## Inspected source and actual detection

Reference: [DocSentry source](https://github.com/Pragun3691/DocSentry/tree/dcf6a318707dcf3d37d4e7671db63354643a3da5), commit **dcf6a318707dcf3d37d4e7671db63354643a3da5**. Reviewed README, MODEL_CARD, requirements, `src/docsentry_extract.py`, `src/docsentry_infer.py`, `app/main.py`, thresholds/schema/model artifacts and synthetic generator. The pinned upstream [EMBER2024 feature module](https://github.com/FutureComputing4AI/EMBER2024/blob/0ef753e81d98bf209f71b03cd331dfc190b5b54d/src/thrember/features.py) is commit **0ef753e81d98bf209f71b03cd331dfc190b5b54d**.

DocSentry is a **PDF-only static statistical risk classifier**, not a complete antivirus engine. It checks a `%PDF` prefix, extracts general byte/size/entropy, byte histogram, byte-entropy histogram, printable-string distribution and 77 regex indicators, reduces 696 raw features to the trained 658-feature order, predicts with XGBoost, applies an isotonic calibrator and assigns a three-way review band. The full path additionally constructs SHAP explanations and OOD warnings. The champion model is only **416,384 bytes** and calibrator **1,047 bytes**; their size does not represent runtime dependency/RAM requirements.

It does not render/execute PDF objects, validate a complete PDF structure, decrypt or decompress every object stream, emulate a reader, identify every exploit/CVE/malware family, authenticate medical content or inspect JPEG/PNG as medical images. Static analysis reduces exposure but is not proof of immunity from implementation/dependency bugs. SHAP explains model attribution, not causation or an exploit finding; OOD is a distribution warning, not a safety certificate.

## Accuracy evidence and limitations

The pinned [model card](https://github.com/Pragun3691/DocSentry/blob/dcf6a318707dcf3d37d4e7671db63354643a3da5/MODEL_CARD.md) reports a temporally split EMBER2024 PDF dataset, with a 12,000-file balanced test set. At calibrated threshold 0.4083 it reports accuracy **95.38%**, precision **97.92%**, recall **92.73%**, false-positive rate **1.97%**, false-negative rate **7.27%** and review rate **3.77%**. The review band is **[0.290, 0.550]**; threshold metrics and three-way verdict counts are different quantities.

These are repository-reported results, **not independently reproduced accuracy metrics** here. No malware corpus or real medical document was used. The card reports **5.65%** FPR for benign files below 100 KB versus **0.25%** above that size, significant `/URI` dependence, weaker recall on some link-free/large-file subsets and temporal/calibration drift. A balanced benchmark does not establish predictive value for a low-malware-prevalence clinical population. The review band does not catch every error, and calibration can change outside its training distribution.

Local synthetic evaluation reproduced `needs_review` for a 335-byte blank PDF and `malicious` for harmless 832-byte one-page and 3,684-byte twenty-page reports. The benign link fixture and harmless `app.alert` keyword fixture also received `malicious`; none was executed or opened in a reader. A harmless whitespace-padded 2 MiB report received `malicious`. These demonstrate domain sensitivity, **not a six-file accuracy estimate**. Automatic rejection of Patient uploads is unsuitable without independent domain evaluation and a review/appeal policy.

## Actual local measurements

Raw non-medical measurements, model/schema/source hashes, versions and parity checks are committed in [synthetic benchmark evidence](evidence/docsentry-synthetic-benchmark.json). Reference checkout, temporary Python environment, runner scripts, synthetic-only fixtures and raw logs remain at `C:/Users/pragu/AppData/Local/Temp/medreach-docsentry-review-940680102acf444781e8b951c6595317/`. No model binary or PDF was copied into MedReach.

Method: Windows 11, Python **3.13.2**, separate sequential child processes for the three successful modes, OMP/BLAS/MKL threads limited to one, external network blocked. MedReach regression work shared the host; this was not a controlled idle-machine/container benchmark. Artifacts were already in the OS cache. Each of six fixtures had one warm-up plus **three timed warm calls**. Peak RSS uses Windows working-set sampling plus the process high-water mark, includes imports/model/input/extraction/inference, and is not interchangeable with Linux container accounting. Full API measurements call the original async endpoint directly with an in-memory UploadFile: **HTTP, TLS, multipart parsing/spooling, concurrency and hosting cold start are excluded**.

| Measured mode | Startup | Loaded RSS | Peak RSS | Warm medians, 335–7,147 B | Warm median, 2 MiB |
| --- | --- | --- | --- | --- | --- |
| Original FastAPI initialization + extraction + model/calibration + SHAP + response | 5.50 s | 240.2 MiB | **282.8 MiB** | 110–133 ms | **1,910 ms** |
| Same feature classes + model/calibration, no SHAP/API/training re-exports | 2.96 s | 158.1 MiB | **201.0 MiB** | 69–91 ms | **1,916 ms** |
| Model/calibrator scoring of cached 658-dimensional synthetic vectors only | 3.74 s | 141.8 MiB | **145.8 MiB** | 1.6–2.1 ms | 1.7 ms |

The no-SHAP extractor mode bypasses only the upstream package's unrelated training/download re-exports; it uses identical pinned feature classes, original feature ordering and artifacts. All six feature hashes and three-way verdicts matched across modes; probabilities matched within the original API's four-decimal rounding. No feature/model was ported to Node. Scoring-only timings **exclude extraction** and cannot be presented as scan latency. The three-sample maximum (stored as nearest-rank `p95_ms`) is not a reliable production p95. Startup variation is observational, not evidence that cached scoring intrinsically starts slower.

### Bounded resource probe

A separate parent process enforced a **five-second extraction deadline** on a harmless valid **2,095,534-byte** PDF containing repeated synthetic comment lines. Extraction did not finish by **5.02 seconds**; the parent terminated only its benchmark children. Observed RSS reached **219.2 MiB** before termination. An earlier 5,500,811-byte supplied synthetic fixture, outside MedReach's 2 MiB policy but inside DocSentry's API limit, also exceeded 30 seconds in the upstream string regex loop and was stopped; its incomplete run is excluded from the timing table.

The pinned `StringExtractor.raw_features` applies its regex set to each extracted printable string. Composition/string count matters, not just model size or byte cap. This probe is **not** a proof of asymptotic ReDoS or a worst-case bound, but it shows that removing SHAP and limiting files to 2 MiB do not guarantee the Node client's three-second deadline. CPU work needs a separately killable worker, not just an HTTP abort.

## Service, privacy and resource audit

- **Authentication:** `/scan` has no API-key/mTLS/service-token verification. The MedReach PoC's optional `X-Scanner-Token` is not enforced by the reference service. Localhost CORS is not authentication; server-side clients bypass browser CORS.
- **Request limits:** the endpoint reads at most 20 MiB + 1 after multipart handling; the extractor independently permits 50 MiB. Both exceed MedReach's 2 MiB policy. There is no scan semaphore, bounded queue, per-caller admission or hard CPU deadline. `async def scan_pdf` invokes synchronous extraction/inference/SHAP, blocking its event loop.
- **Temporary storage:** the route does not explicitly save uploads, but FastAPI/Starlette UploadFile uses a spooled temporary file (the inspected runtime has a **1 MiB spool threshold**). Files can spill to disk **before** the endpoint size check. “Never writes to disk” is not a valid HTTP privacy guarantee, and a late read cap does not cap incoming multipart/disk use.
- **Logs/results:** source logs hash/size/verdict/timing and returns a sanitized display filename; errors include exception text. Hashes and filenames can identify documents. Production access/error logs, redaction, retention, temporary cleanup and encryption need a deliberate policy. This review used source/model/report artifacts and generated synthetic buffers, never Patient documents or their filenames.
- **Artifacts:** joblib is executable deserialization. Only load reviewed, integrity-pinned artifacts from trusted read-only packaging; never accept user-uploaded models. Artifact SHA-256 values are recorded in the evidence.
- **Dependencies:** full requirements include notebook, plotting, Arrow/Polars, LightGBM and development tools beyond scoring needs. Normal `thrember` imports load unrelated model/download modules. A serving package needs reviewed inference-only dependencies, reproducible Linux wheels and parity tests. Temporary benchmark installs changed no MedReach manifest/lockfile.
- **Existing Node PoC:** remains unwired and disabled by default, with a three-second AbortSignal and graceful failure states. Before use it needs strict finite/range/type validation of probability/timing/OOD, artifact/version binding, fixed authenticated endpoint policy and explicit owner-controlled enablement. A benign verdict must never grant ownership/sharing access or mean malware-free.

## Free deployment feasibility and recommendation

At review time, Render's [compute plans](https://render.com/docs/compute-plans) document Free web services with **512 MB RAM / 0.1 CPU**. Its [free-service limits](https://render.com/docs/free) document idle spin-down after 15 minutes, about a minute to wake, ephemeral local files and a shared 750-hour monthly workspace allowance. Two continuously running free services can exceed that allowance. These are published limits, **not a verified deployment**.

The measured standalone Windows processes suggest a stripped single-worker demonstration **might** fit a separate 512 MB instance. They do not prove Linux/container headroom, concurrent capacity or latency. Dependencies, Node co-location, native allocator peaks, CPU throttling, multipart buffers/spools and cold starts can invalidate the estimate. Do not co-locate the full pipeline with Node on this evidence. A future trial should use one worker/one in-flight scan, a small bounded queue, a 2 MiB end-to-end cap, hard process/memory/time limits and Linux measurements. Reserve capacity beyond observed peaks plus hosting overhead; do not promise that 512 MB is sufficient. No purchase or deployment is authorized here.

For this college project, **the implemented deterministic upload protections plus documented limitations are practical now**. Keep DocSentry as a separate synthetic/offline explanation demonstration. If the owner later approves integration:

1. Keep validation, normalization, private storage, ownership and appointment consent authoritative in MedReach. Only an accepted PDF is eligible for optional scanning.
2. Use internal authenticated TLS or an isolated Python worker with a fixed endpoint, mandatory verified credentials and no public arbitrary scan access. Send PDF bytes and an opaque job ID; omit original filename, Patient identity and clinical metadata. Define privacy/retention/consent and log policy first.
3. Enforce 2 MiB **before multipart buffering** (or use bounded raw-body streaming), gateway body/time/connection limits, bounded admission and worker CPU/RAM limits. A hard deadline must terminate/recycle the worker; HTTP abort/disconnect alone does not cancel inference.
4. Separate no-SHAP scoring from optional offline/Admin explanation. Preserve exact extraction/calibration/verdict parity and pin artifacts. Do not rewrite features/model into Node incidentally.
5. Store advisory `not_scanned`/`unavailable`/`needs_review` results with model version and audited decisions. Timeout must not silently mean benign. Representative consented evaluation requires a separately approved protocol, with false-positive/false-negative and privacy measurements; none was performed here.

The next integration decision belongs to the project owner. This checkpoint leaves DocSentry disabled, starts no scanner server and makes no medical-safety guarantee.
