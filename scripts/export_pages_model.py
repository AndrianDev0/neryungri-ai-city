"""Export the trained local classifier to a browser-readable static asset."""

import json
from pathlib import Path

from app.classifier import CATEGORIES, model


def export_model(destination_path: Path):
    pipeline = model()
    vectorizer, classifier = [step for _, step in pipeline.steps]
    data = {
        "labels": CATEGORIES,
        "classes": classifier.classes_.tolist(),
        "terms": vectorizer.get_feature_names_out().tolist(),
        "idf": vectorizer.idf_.round(8).tolist(),
        "weights": classifier.coef_.round(8).tolist(),
        "intercept": classifier.intercept_.round(8).tolist(),
    }
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    destination_path.write_text(f"'use strict';\nwindow.CITY_MODEL={payload};\n", encoding="utf-8")
