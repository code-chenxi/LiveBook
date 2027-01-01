#!/usr/bin/env python3
"""Build the static workbench index from ../docs.

Copies every Markdown file under docs/ into workbench/content/ and writes
workbench/index.json (title, group, excerpt, plain text for search).
Stdlib only. Run from anywhere: python3 workbench/build.py
"""
import json
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs"
OUT = Path(__file__).resolve().parent
CONTENT = OUT / "content"

GROUPS = [
    ("livebook/history", "历史记录"),
    ("livebook", "设计与计划"),
    ("shared", "共享规范"),
]


def group_of(rel: str) -> str:
    for prefix, name in GROUPS:
        if rel.startswith(prefix + "/"):
            return name
    return "其他"


def plain(md: str) -> str:
    text = re.sub(r"```.*?```", " ", md, flags=re.S)
    text = re.sub(r"[#>*`|_\[\]()!-]", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def main() -> None:
    if CONTENT.exists():
        shutil.rmtree(CONTENT)
    entries = []
    for path in sorted(DOCS.rglob("*.md")):
        rel = path.relative_to(DOCS).as_posix()
        md = path.read_text(encoding="utf-8")
        dest = CONTENT / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(md, encoding="utf-8")
        title_match = re.search(r"^#\s+(.+)$", md, flags=re.M)
        title = title_match.group(1).strip() if title_match else path.stem
        date_match = re.search(r"(20\d{2})(\d{2})(\d{2})", path.name)
        date = "-".join(date_match.groups()) if date_match else ""
        text = plain(md)
        entries.append({
            "path": rel,
            "title": title,
            "group": group_of(rel),
            "date": date,
            "excerpt": text[:140] + ("…" if len(text) > 140 else ""),
            "text": text,
        })
    entries.sort(key=lambda e: (e["date"], e["path"]), reverse=True)
    (OUT / "index.json").write_text(
        json.dumps({"count": len(entries), "docs": entries}, ensure_ascii=False),
        encoding="utf-8",
    )
    print(f"indexed {len(entries)} docs -> {OUT / 'index.json'}")


if __name__ == "__main__":
    main()
