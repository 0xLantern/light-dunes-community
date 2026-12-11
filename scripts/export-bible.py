"""Export the open Bible texts the study helper shows (BSB, KJV) from Nerem.

  python scripts/export-bible.py            write public/bible/<VERSION>/<osis>.json and api/bible-index.json
  python scripts/export-bible.py --check    check the written files

Nerem's database is opened read-only. Run this on the machine that holds Nerem;
the output is committed, so the app itself never needs Nerem.
"""
import argparse
import json
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
NEREM_DB = r"C:\Users\xerxe\Documents\Nerem\data\library.sqlite"
OUT_FILES = ROOT / "public" / "bible"
OUT_INDEX = ROOT / "api" / "bible-index.json"
# Nerem edition id -> resource id. Both are public domain (Nerem: offline_eligible = 1).
VERSIONS = {"BSB": "bsb", "KJV": "kjv"}


def clean(text: str) -> str:
    text = text.strip()
    return text[1:].strip() if text.startswith("\u00b6") else text


def export(db_path: str) -> None:
    db = sqlite3.connect(f"file:{Path(db_path).as_posix()}?mode=ro", uri=True)
    books = db.execute("SELECT osis, name FROM book ORDER BY ord").fetchall()
    index = {}
    files = 0
    for version, resource in VERSIONS.items():
        name, credit = db.execute("SELECT title, credit FROM resource WHERE id = ?", (resource,)).fetchone()
        entry = {"name": name.split(" (")[0], "credit": credit, "books": {}}
        (OUT_FILES / version).mkdir(parents=True, exist_ok=True)
        for osis, book_name in books:
            text = {}
            for chapter, verse, body in db.execute(
                "SELECT chapter, verse, text FROM verse WHERE edition = ? AND book = ? ORDER BY chapter, verse",
                (version, osis),
            ):
                text.setdefault(str(chapter), {})[str(verse)] = clean(body)
            chapters = [max(map(int, text[str(c)])) for c in range(1, len(text) + 1)]
            missing = [f"{c}:{v}" for c in range(1, len(chapters) + 1)
                       for v in range(1, chapters[c - 1] + 1) if str(v) not in text[str(c)]]
            entry["books"][book_name] = {"osis": osis, "chapters": chapters, "missing": missing}
            (OUT_FILES / version / f"{osis}.json").write_text(json.dumps(text, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
            files += 1
        index[version] = entry
    OUT_INDEX.write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{files} book files, index written")


def check() -> None:
    index = json.loads(OUT_INDEX.read_text(encoding="utf-8"))

    def book(version: str, name: str) -> dict:
        osis = index[version]["books"][name]["osis"]
        return json.loads((OUT_FILES / version / f"{osis}.json").read_text(encoding="utf-8"))

    assert len(index["BSB"]["books"]) == 66 and len(index["KJV"]["books"]) == 66
    assert book("BSB", "John")["3"]["16"].startswith("For God so loved the world that He gave")
    assert book("KJV", "John")["21"]["15"].startswith("So when they had dined"), "pilcrow removed"
    assert "17:21" in index["BSB"]["books"]["Matthew"]["missing"]
    assert index["KJV"]["books"]["Matthew"]["missing"] == []
    assert sum(len(b["missing"]) for b in index["BSB"]["books"].values()) <= 16
    assert index["BSB"]["name"] == "Berean Standard Bible" and index["KJV"]["name"] == "King James Version"
    assert index["BSB"]["credit"] and index["KJV"]["credit"]
    print("check passed")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--db", default=NEREM_DB)
    args = ap.parse_args()
    check() if args.check else export(args.db)
