"""Builds data/tests.json from the Engnovate links spreadsheet (one sheet per skill)."""
import re, json, sys, openpyxl
from datetime import date

SRC = sys.argv[1] if len(sys.argv) > 1 else "scripts/engnovate_link.xlsx"
OUT = sys.argv[2] if len(sys.argv) > 2 else "data/tests.json"
SLUG = re.compile(r"^(?P<series>.+?)-(?P<module>academic|general-training)-(?P<skill>reading|listening|writing)-test-(?P<no>\d+)"
                  r"(?:-task-(?P<task>\d))?(?:-questions-(?P<q1>\d+)-(?P<q2>\d+))?$")
BASIC = re.compile(r"^basic-ielts-listening-(?P<no>\d+)-(?P<name>.+)$")
SMALL = {"on", "for", "of", "the", "and", "to"}
SPECIAL = {"ielts": "IELTS", "barrons": "Barron's", "vol": "Vol."}

def pretty(series):
    out = []
    for i, w in enumerate(series.split("-")):
        if w in SPECIAL: out.append(SPECIAL[w])
        elif w in SMALL and i: out.append(w)
        else: out.append(w.capitalize())
    return re.sub(r"\b0+(\d)", r"\1", " ".join(out))

tests, bad, seen = [], [], set()
wb = openpyxl.load_workbook(SRC, read_only=True)
for ws in wb:
    for (cell,) in ws.iter_rows(min_col=1, max_col=1, values_only=True):
        if not cell: continue
        url = str(cell).strip()
        slug = url.rstrip("/").split("/")[-1]
        b = BASIC.match(slug)
        if b and slug not in seen:
            seen.add(slug)
            name = " ".join(w if w in SMALL else w.capitalize() for w in b["name"].split("-"))
            tests.append({"id": slug, "skill": "Listening", "module": "Academic", "series": "Basic IELTS Listening",
                          "seriesKey": "basic-ielts-listening", "book": None, "testNo": int(b["no"]), "task": None,
                          "questions": None, "title": f"Basic IELTS Listening {b['no']} — {name}", "url": url})
            continue
        m = SLUG.match(slug)
        if not m or slug in seen:
            if not m: bad.append(url)
            continue
        seen.add(slug)
        g = m.groupdict()
        skill = g["skill"].capitalize()
        module = "General Training" if g["module"] == "general-training" else "Academic"
        series = pretty(g["series"])
        book = re.search(r"(\d+)", g["series"])
        title = f"{series} — {module} {skill} Test {int(g['no'])}"
        if g["task"]: title += f" · Task {g['task']}"
        if g["q1"]: title += f" · Questions {int(g['q1'])}–{int(g['q2'])}"
        tests.append({
            "id": slug, "skill": skill, "module": module,
            "series": series, "seriesKey": g["series"],
            "book": int(book.group(1)) if book else None,
            "testNo": int(g["no"]),
            "task": int(g["task"]) if g["task"] else None,
            "questions": [int(g["q1"]), int(g["q2"])] if g["q1"] else None,
            "title": title, "url": url,
        })

order = {"Reading": 0, "Listening": 1, "Writing": 2}
tests.sort(key=lambda t: (order[t["skill"]], t["series"], t["testNo"], t["task"] or 0, (t["questions"] or [0])[0]))
counts = {}
for t in tests: counts[t["skill"]] = counts.get(t["skill"], 0) + 1
data = {"meta": {"source": "Engnovate (https://engnovate.com)", "generated": date.today().isoformat(),
                 "total": len(tests), "counts": counts}, "tests": tests}
json.dump(data, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print("tests:", len(tests), counts, "unmatched:", len(bad))
for b in bad[:10]: print("  ", b)
print("series:", len({t['seriesKey'] for t in tests}))
