"""A single local PDF inference job. Input and output use anonymous pipes."""

import hashlib
import importlib.util
import io
import json
import math
import os
from pathlib import Path
import sys
import time
import types


MAX_BYTES = 2 * 1024 * 1024
MODEL_VERSION = "docsentry-dcf6a318"
TRUSTED = {
    "models/best_model.joblib": "7c2ed4a34eaf54aeb562936683e29dd767643038a04f23ce2adf3012b429c2ea",
    "models/calibrator.joblib": "d1f0e4b9d2b5e306f3420fa5ac5c256f53a10be46c7932651b7f50fcafb769de",
    "models/thresholds.json": "53ae1b916b93f99d673ae2570d9d51d6345e334cfddaf360915a35685cbf4a57",
    "data/processed/feature_names.json": "167fbe031c20e2d72ec938f632e79f971dbbc31e256d2cc7f588ab27f8c58ba7",
    "data/processed/preprocessing_report.json": "ef5be3624a3c2da35b123600e6fe58cc4407fa3eec9fd25efcf77ebfa67a56e0",
    "src/docsentry_extract.py": "319924110eb39e3bc5a8926efa1543b052fdc50c1d9ba70e36c8132cc932e162",
}
FEATURE_MODULE_HASH = "aa9b29e2267a037ebec0b234234edfc2f8d2316e579ab1a0fba6878e70288eca"


class ArtifactError(Exception):
    pass


def verified_bytes(path, expected):
    try:
        with path.open("rb") as source:
            content = source.read(1024 * 1024 + 1)
    except OSError:
        raise ArtifactError() from None
    if len(content) > 1024 * 1024 or hashlib.sha256(content).hexdigest() != expected:
        raise ArtifactError()
    return content


def block_python_network_and_children(event, _args):
    if event.startswith(("socket.", "subprocess.")) or event in {
        "os.system", "os.exec", "os.fork", "os.posix_spawn", "os.spawn"
    }:
        raise PermissionError("Worker networking and subprocesses are disabled")


def load_verified_module(name, source):
    spec = importlib.util.spec_from_loader(name, loader=None)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    exec(compile(source, name, "exec"), module.__dict__)
    return module


def add_virtualenv_packages(virtualenv):
    # -S keeps editable installs and other .pth startup hooks from executing.
    site_packages = (virtualenv / "Lib/site-packages" if sys.platform == "win32" else
                     virtualenv / f"lib/python{sys.version_info.major}.{sys.version_info.minor}/site-packages")
    if not (virtualenv / "pyvenv.cfg").is_file() or not site_packages.is_dir():
        raise ArtifactError()
    sys.path.append(str(site_packages))


def scan(pdf, virtualenv, checkout, ember):
    started = time.perf_counter()
    artifacts = {name: verified_bytes(checkout / name, digest) for name, digest in TRUSTED.items()}
    features_source = verified_bytes(ember / "src/thrember/features.py", FEATURE_MODULE_HASH)
    schema = json.loads(artifacts["data/processed/feature_names.json"])
    preprocessing = json.loads(artifacts["data/processed/preprocessing_report.json"])
    thresholds = json.loads(artifacts["models/thresholds.json"])

    add_virtualenv_packages(virtualenv)
    import joblib
    import numpy as np
    import psutil

    # Import only the pinned feature module. The upstream package initializer
    # imports training and download helpers that are irrelevant to PDF inference.
    package = types.ModuleType("thrember")
    package.__path__ = []
    sys.modules["thrember"] = package
    features = load_verified_module("thrember.features", features_source)
    extractor_module = load_verified_module("docsentry_extract", artifacts["src/docsentry_extract.py"])
    # Build the existing extractor from the verified schema bytes, without
    # reopening either metadata file or importing the SHAP detector class.
    extractor = extractor_module.DocSentryFeatureExtractor.__new__(extractor_module.DocSentryFeatureExtractor)
    extractor.extractor_general = features.GeneralFileInfo()
    extractor.extractor_bytehist = features.ByteHistogram()
    extractor.extractor_entropy = features.ByteEntropyHistogram()
    extractor.extractor_strings = features.StringExtractor()
    extractor.feature_names = schema
    extractor.dropped_features = set(preprocessing["dropped_features_list"])
    extractor.raw_columns_696 = extractor._build_raw_696_columns()

    model = joblib.load(io.BytesIO(artifacts["models/best_model.joblib"]))
    calibrator = joblib.load(io.BytesIO(artifacts["models/calibrator.joblib"]))
    model.set_params(n_jobs=1)
    frame = extractor.extract(pdf)
    if list(frame.columns) != schema or frame.shape != (1, 658) or not np.isfinite(frame.to_numpy()).all():
        raise ValueError("Invalid feature vector")
    raw = float(model.predict_proba(frame)[0, 1])
    probability = float(calibrator.predict(np.array([raw]))[0])
    if not math.isfinite(probability) or not 0 <= probability <= 1:
        raise ValueError("Invalid probability")

    band = thresholds["review_band"]
    verdict = "benign" if probability < band["low"] else (
        "malicious" if probability > band["high"] else "needs_review"
    )
    # These fallback percentiles are from the pinned detector and model card.
    limits = thresholds.get("ood_thresholds", {
        "size_p05": 358.0, "size_p995": 30602208.0,
        "numstrings_p05": 17.0, "numstrings_p995": 181974.5,
    })
    size = float(frame["general_size"].iloc[0])
    strings = float(frame["strings_numstrings"].iloc[0])
    memory = psutil.Process().memory_info()
    if sys.platform == "win32":
        peak_rss = memory.peak_wset
    else:
        import resource
        peak_rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * (1 if sys.platform == "darwin" else 1024)
    return {
        "verdict": verdict,
        "calibrated_probability": probability,
        "ood_warning": not (
            limits["size_p05"] <= size <= limits["size_p995"]
            and limits["numstrings_p05"] <= strings <= limits["numstrings_p995"]
        ),
        "processing_ms": (time.perf_counter() - started) * 1000,
        "peak_rss_bytes": peak_rss,
        "model_version": MODEL_VERSION,
        "worker_pid": os.getpid(),
    }


def main():
    sys.addaudithook(block_python_network_and_children)
    try:
        if len(sys.argv) != 4:
            raise ArtifactError()
        pdf = sys.stdin.buffer.read(MAX_BYTES + 1)
        if len(pdf) > MAX_BYTES or not pdf.startswith(b"%PDF-"):
            print('{"status":"invalid_input"}')
            return
        result = scan(pdf, Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]))
        print(json.dumps(result, allow_nan=False))
    except ArtifactError:
        print('{"status":"artifact_error"}')
    except Exception:
        print('{"status":"unavailable"}')


if __name__ == "__main__":
    main()
