"""Package the browser client without local data, documents or credentials."""
import argparse
import os
from datetime import timedelta

import hashlib
import json
import re
import shutil
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]


def browser_assets(directory):
    from app import main
    from scripts.export_pages_model import export_model

    export_model(directory / "model.js")
    reports = []
    for index, (text, address, lat, lon, status, age) in enumerate(main.DEMO, 1):
        analysis = main.analyze(text)
        reports.append(dict(id=index, problem_id=index, demo=True, text=text, address=address,
                            lat=lat, lon=lon, status=status, category=analysis["category"],
                            priority=analysis["priority"], analysis=analysis, assignee="",
                            created_at=(main.now() - timedelta(days=age, minutes=31)).isoformat(),
                            recurrence_of=None, resolved_at=None, repair_confirmed=False,
                            resolution_note="", priority_note="", source_text="", bundle_id=None,
                            due_date=None))
    seed = {"meta": main.meta(), "reports": reports}
    seed["meta"]["temporary_storage"] = False
    (directory / "seed.js").write_text(
        "window.CITY_SEED = " + json.dumps(seed, ensure_ascii=False) + ";", encoding="utf-8")
    return {"mode": "local", "mapKey": os.getenv("YANDEX_MAPS_BROWSER_KEY", "").strip()}


def build(api_base: str, destination: Path):
    address = urlsplit(api_base)
    if api_base and (address.scheme != "https" or not address.hostname or address.username
            or address.password or address.query or address.fragment or address.path not in ("", "/")):
        raise ValueError("Укажите HTTPS-адрес сервера без пути, пароля и параметров")
    destination.mkdir(parents=True, exist_ok=True)
    shutil.copytree(ROOT / "static", destination / "static", dirs_exist_ok=True)
    shutil.copyfile(ROOT / "static" / "index.html", destination / "index.html")
    config = {"apiBase": api_base.rstrip("/")} if api_base else browser_assets(destination / "static")
    (destination / "static" / "config.js").write_text(
        "'use strict';\nwindow.CITY_CONFIG = " + json.dumps(config) + ";\n", encoding="utf-8")
    html_path = destination / "index.html"
    html = html_path.read_text(encoding="utf-8")
    if not api_base:
        scripts = ["seed", "model", "local-analysis", "local-reports", "local-api"]
        tags = "".join(f'<script src="static/{name}.js"></script>\n  ' for name in scripts)
        marker = '<script src="static/connection.js'
        html = html.replace(marker, tags + marker, 1)
    def version_asset(match):
        attribute, path = match.group(1), match.group(2)
        version = hashlib.sha256((destination / path).read_bytes()).hexdigest()[:12]
        return f'{attribute}="{path}?v={version}"'
    html_path.write_text(re.sub(r'(src|href)="(static/[^"?]+\.(?:js|css))(?:\?[^\"]*)?"', version_asset,
                               html), encoding="utf-8")
    (destination / ".nojekyll").write_text("", encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--api-base", default="")
    parser.add_argument("--output", type=Path, default=ROOT / "output" / "pages")
    args = parser.parse_args()
    build(args.api_base, args.output)
