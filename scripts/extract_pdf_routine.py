"""Extract the DCSE class routine from the official term PDF.

The Fall 2026 PDF has one page per weekday (Saturday..Wednesday), laid out as
a table: a section column on the left, a header row of half-hour time slots
(08:30 AM..06:00 PM), and class cells formatted "SUBJECT/TEACHER/ROOM".
Teacher codes may contain a slash (e.g. "KMN/C2"), so the middle group is
matched greedily.

A few cells are exported with a missing vertical border, so their cell box
extends over an adjacent empty time slot while the text stays centered on the
real time span. The extractor detects off-center class text and recovers the
smallest slot span centered on the text, which also keeps teacher/room
conflicts at zero.

Usage:
    pip install -r scripts/requirements-pdf.txt
    python scripts/extract_pdf_routine.py <official_routine.pdf>          # verify only
    python scripts/extract_pdf_routine.py <official_routine.pdf> --write  # update data

Without --write the script compares the PDF against data/routine_data.json and
exits non-zero on any mismatch or validation error. With --write it updates
both data/routine_data.json and data/img_data.json, preserving hand-managed
fields ("overright" and "exceptions") from the existing routine_data.json.
"""

import argparse
import collections
import json
import os
import re
import sys

import pdfplumber

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ROUTINE_JSON = os.path.join(REPO_ROOT, "data", "routine_data.json")
IMG_JSON = os.path.join(REPO_ROOT, "data", "img_data.json")

DAY_PAGES = ["Saturday", "Sunday", "Monday", "Tuesday", "Wednesday"]
ALL_DAYS = DAY_PAGES + ["Thursday", "Friday"]

CLASS_RE = re.compile(r"^\s*([^/]+?)\s*/\s*(.+?)\s*/\s*([^/]+?)\s*$")
SECTION_RE = re.compile(r"^\d[A-Z]$")
TIME_HEADER_RE = re.compile(
    r"(\d{1,2})(?:[.:](\d{2}))?\s*(?:[ap]\.?\s*m\.?)?\s*-\s*"
    r"(\d{1,2})(?:[.:](\d{2}))?\s*(?:[ap]\.?\s*m\.?)?",
    re.IGNORECASE,
)
TIME_LABEL_RE = re.compile(r"^(\d{1,2}):(\d{2}) (AM|PM)$")


def norm(text):
    return re.sub(r"\s+", " ", text or "").strip()


def resolve_12h(hour12, minute, floor_minutes):
    """Pick the am/pm reading that keeps the schedule moving forward."""
    candidates = []
    for am_pm in ("AM", "PM"):
        h24 = hour12 % 12
        if am_pm == "PM":
            h24 += 12
        candidates.append((h24 * 60 + minute, am_pm))
    candidates.sort()

    if floor_minutes <= 0:
        chosen = next((c for c in candidates if c[1] == "AM"), candidates[0])
    else:
        forward = [c for c in candidates if c[0] >= floor_minutes]
        chosen = min(forward) if forward else min(candidates)

    total, am_pm = chosen
    h12 = (total // 60) % 12 or 12
    return total, f"{h12:02d}:{total % 60:02d} {am_pm}"


def unique_cells(table):
    seen, cells = set(), []
    for cell in table.cells:
        if not cell:
            continue
        key = tuple(round(v, 2) for v in cell)
        if key in seen:
            continue
        seen.add(key)
        cells.append(cell)
    return cells


def parse_header_slots(page, header_cells):
    slots = []
    prev_end = -1
    for cell in sorted(header_cells, key=lambda c: c[0]):
        text = norm(page.crop(cell).extract_text())
        match = TIME_HEADER_RE.search(text)
        if not match:
            raise RuntimeError(f"Cannot parse time header {text!r} at {tuple(round(v, 2) for v in cell)}")
        sh, sm, eh, em = match.groups()
        start_total, start_label = resolve_12h(int(sh), int(sm or 0), prev_end)
        end_total, end_label = resolve_12h(int(eh), int(em or 0), start_total)
        if end_total <= start_total:
            raise RuntimeError(f"Non-positive time slot for header {text!r}")
        if slots and start_total != slots[-1]["end"]:
            raise RuntimeError(f"Time headers are not contiguous at {text!r}")
        slots.append({
            "x0": cell[0],
            "x1": cell[2],
            "start": start_total,
            "end": end_total,
            "start_label": start_label,
            "end_label": end_label,
        })
        prev_end = end_total
    if not slots:
        raise RuntimeError("No time-slot headers found")
    return slots


def extract_page(page, day, page_no):
    tables = page.find_tables()
    if len(tables) != 1:
        raise RuntimeError(f"page {page_no} ({day}): expected 1 table, found {len(tables)}")
    table = tables[0]
    cells = unique_cells(table)

    header_row = None
    for row in table.rows:
        row_cells = [c for c in row.cells if c]
        if any("8.30" in norm(page.crop(c).extract_text()).replace(":", ".") for c in row_cells):
            header_row = row
            break
    if header_row is None:
        raise RuntimeError(f"page {page_no} ({day}): time header row not found")

    header_cells = []
    for cell in header_row.cells:
        if not cell:
            continue
        if TIME_HEADER_RE.search(norm(page.crop(cell).extract_text())):
            header_cells.append(cell)
    slots = parse_header_slots(page, header_cells)
    bounds = [slots[0]["x0"]] + [slot["x1"] for slot in slots]
    grid_x0, grid_x1 = bounds[0], bounds[-1]
    header_bottom = header_row.bbox[3]

    label_points = []
    for cell in cells:
        x0, y0, x1, y1 = cell
        if y0 < header_bottom - 0.5 or x0 >= grid_x0 - 3:
            continue
        words = page.crop(cell).extract_words()
        for word in words:
            if SECTION_RE.match(word["text"]):
                label_points.append({
                    "label": word["text"],
                    "y": (word["top"] + word["bottom"]) / 2,
                    "cell_y0": y0,
                    "cell_y1": y1,
                })
    if not label_points:
        raise RuntimeError(f"page {page_no} ({day}): no section labels found")

    classes, anomalies = [], []
    for cell in cells:
        x0, y0, x1, y1 = cell
        if y0 < header_bottom - 0.5:
            continue
        if x0 < grid_x0 - 3:
            continue  # section column
        if x1 <= grid_x0 + 0.6 or x0 >= grid_x1 - 0.6:
            continue
        if x0 < grid_x0 - 0.6 or x1 > grid_x1 + 0.6:
            continue
        text = norm(page.crop(cell).extract_text())
        if not text:
            continue
        match = CLASS_RE.match(text)
        if not match:
            raise RuntimeError(
                f"page {page_no} ({day}): unexpected non-class grid cell {text!r} "
                f"at {tuple(round(v, 2) for v in cell)}"
            )
        subject, teacher, room = (g.strip() for g in match.groups())

        words = page.crop(cell).extract_words()
        if not words:
            raise RuntimeError(f"page {page_no} ({day}): no text words in {text!r}")
        tx0 = min(w["x0"] for w in words)
        tx1 = max(w["x1"] for w in words)
        text_center = (tx0 + tx1) / 2
        cell_center = (x0 + x1) / 2
        offset = text_center - cell_center

        if abs(offset) <= 1.0:
            sx = min(range(len(bounds)), key=lambda k: abs(bounds[k] - x0))
            ex = min(range(len(bounds)), key=lambda k: abs(bounds[k] - x1))
            if abs(bounds[sx] - x0) > 0.6 or abs(bounds[ex] - x1) > 0.6:
                raise RuntimeError(
                    f"page {page_no} ({day}): cell {text!r} is not aligned to slot bounds "
                    f"x={x0:.2f}-{x1:.2f}"
                )
        else:
            candidates = []
            for i in range(len(slots)):
                for j in range(i + 1, len(slots) + 1):
                    span_center = (bounds[i] + bounds[j]) / 2
                    if (
                        abs(span_center - text_center) <= 0.6
                        and tx0 >= bounds[i] + 1.0
                        and tx1 <= bounds[j] - 1.0
                    ):
                        candidates.append((bounds[j] - bounds[i], i, j, span_center))
            if not candidates:
                raise RuntimeError(
                    f"page {page_no} ({day}): cannot recover time span for {text!r} "
                    f"(text offset {offset:+.2f}pt)"
                )
            candidates.sort()
            _, sx, ex, span_center = candidates[0]
            anomalies.append({
                "day": day,
                "text": text,
                "cell_bbox": [round(v, 2) for v in cell],
                "text_center": round(text_center, 2),
                "recovered_center": round(span_center, 2),
                "offset_pt": round(offset, 2),
                "recovered_time": f"{slots[sx]['start_label']} - {slots[ex - 1]['end_label']}",
            })
        if ex <= sx:
            raise RuntimeError(f"page {page_no} ({day}): invalid slot span for {text!r}")

        cy = (y0 + y1) / 2
        local_labels = [
            p for p in label_points
            if p["cell_y0"] - 0.5 <= cy <= p["cell_y1"] + 0.5
        ]
        if not local_labels:
            raise RuntimeError(f"page {page_no} ({day}): no section label for class {text!r}")
        section = min(local_labels, key=lambda p: abs(p["y"] - cy))["label"]

        entry = {
            "time": f"{slots[sx]['start_label']} - {slots[ex - 1]['end_label']}",
            "subject": subject,
            "teacher": teacher,
            "room": room,
        }
        classes.append((section, slots[sx]["start"], cy, entry))

    by_section = collections.defaultdict(list)
    for section, start, cy, entry in classes:
        by_section[section].append((start, cy, entry))
    for section in by_section:
        by_section[section].sort(key=lambda item: (item[0], item[1]))
    return by_section, anomalies


def extract_pdf(pdf_path):
    weekly = {}
    all_sections = set()
    anomalies = []
    per_page = {}
    with pdfplumber.open(pdf_path) as pdf:
        if len(pdf.pages) < len(DAY_PAGES):
            raise RuntimeError(f"Expected at least {len(DAY_PAGES)} pages, found {len(pdf.pages)}")
        for page_no, day in enumerate(DAY_PAGES, start=1):
            page = pdf.pages[page_no - 1]
            by_section, page_anomalies = extract_page(page, day, page_no)
            anomalies.extend(page_anomalies)
            all_sections.update(by_section)
            for section, items in by_section.items():
                weekly.setdefault(section, {d: [] for d in ALL_DAYS})
                weekly[section][day] = [entry for _, _, entry in items]
            per_page[day] = sum(len(v) for v in by_section.values())
        stray_pages = {}
        for page_no, page in enumerate(pdf.pages[len(DAY_PAGES):], start=len(DAY_PAGES) + 1):
            words = page.extract_words()
            if words:
                stray_pages[page_no] = [w["text"] for w in words]

    def section_key(section):
        return int(section[0]), section[1:]

    sections = sorted(all_sections, key=section_key)
    for section in sections:
        weekly[section] = {d: weekly[section].get(d, []) for d in ALL_DAYS}
    weekly = {section: weekly[section] for section in sections}
    return sections, weekly, anomalies, per_page, stray_pages


def parse_time_label(text):
    match = TIME_LABEL_RE.match(text.strip())
    if not match:
        raise ValueError(f"Bad time label {text!r}")
    hour, minute, am_pm = int(match.group(1)), int(match.group(2)), match.group(3)
    if am_pm == "AM" and hour == 12:
        hour = 0
    elif am_pm == "PM" and hour != 12:
        hour += 12
    return hour * 60 + minute


def parse_time_range(text):
    start, end = text.split(" - ")
    return parse_time_label(start), parse_time_label(end)


def validate_weekly(sections, weekly):
    errors = []
    intervals = []
    if sorted(weekly) != list(sections):
        errors.append("weekly_routine section keys do not match sections list")
    for section in sections:
        if set(weekly[section]) != set(ALL_DAYS):
            errors.append(f"{section}: days are {sorted(weekly[section])}")
        for day in ALL_DAYS:
            prev_start = -1
            prev_end = -1
            prev_time = None
            for entry in weekly[section][day]:
                if set(entry) != {"time", "subject", "teacher", "room"}:
                    errors.append(f"{section} {day}: unexpected keys {sorted(entry)}")
                    continue
                if not entry["subject"] or not entry["teacher"] or not entry["room"]:
                    errors.append(f"{section} {day}: empty field in {entry}")
                try:
                    start, end = parse_time_range(entry["time"])
                except ValueError as exc:
                    errors.append(f"{section} {day}: {exc}")
                    continue
                if end <= start:
                    errors.append(f"{section} {day}: end <= start at {entry['time']}")
                if start < prev_start:
                    errors.append(f"{section} {day}: classes out of order at {entry['time']}")
                if start < prev_end and entry["time"] != prev_time:
                    errors.append(f"{section} {day}: overlapping classes at {entry['time']}")
                prev_start, prev_end, prev_time = start, end, entry["time"]
                intervals.append((day, section, start, end, entry))

    def report_conflicts(kind, field):
        groups = collections.defaultdict(list)
        for item in intervals:
            groups[(item[0], item[4][field])].append(item)
        conflicts = []
        for (day, value), items in groups.items():
            for i in range(len(items)):
                for j in range(i + 1, len(items)):
                    a, b = items[i], items[j]
                    if a[2] < b[3] and b[2] < a[3]:
                        conflicts.append((day, value, a, b))
        for day, value, a, b in conflicts[:10]:
            errors.append(
                f"{kind} conflict on {day}: {value} in {a[1]} {a[4]['time']} "
                f"and {b[1]} {b[4]['time']}"
            )
        return len(conflicts)

    teacher_conflicts = report_conflicts("teacher", "teacher")
    room_conflicts = report_conflicts("room", "room")
    return errors, len(intervals), teacher_conflicts, room_conflicts


def load_routine(path):
    if not os.path.exists(path):
        return {}
    with open(path, "r", encoding="utf-8") as handle:
        return json.load(handle)


def write_routine(path, data_store):
    text = json.dumps(data_store, indent=2) + "\n"
    with open(path, "w", encoding="utf-8", newline="\n") as handle:
        handle.write(text)


def build_data_store(sections, weekly, existing):
    sections_by_semester = {}
    for section in sections:
        sem = section[0]
        sections_by_semester.setdefault(sem, []).append(section)
    semesters = sorted(sections_by_semester, key=int)
    return {
        "overright": existing.get("overright", False),
        "semesters": semesters,
        "sections_by_semester": {sem: sections_by_semester[sem] for sem in semesters},
        "sections": sections,
        "weekly_routine": weekly,
        "exceptions": existing.get("exceptions", {}),
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("pdf", nargs="?", default="routine.pdf", help="path to the official routine PDF")
    parser.add_argument("--write", action="store_true", help="update data/routine_data.json and data/img_data.json")
    args = parser.parse_args(argv)

    if not os.path.exists(args.pdf):
        print(f"Error: PDF not found: {args.pdf}", file=sys.stderr)
        return 1

    try:
        sections, weekly, anomalies, per_page, stray_pages = extract_pdf(args.pdf)
    except Exception as exc:  # extraction errors are always fatal
        print(f"Extraction failed: {exc}", file=sys.stderr)
        return 1

    print("Extracted PDF class counts:", ", ".join(f"{day}={count}" for day, count in per_page.items()))
    print(f"Sections: {len(sections)}, total classes: {sum(per_page.values())}")
    if stray_pages:
        for page_no, words in stray_pages.items():
            print(f"Ignored stray text on page {page_no}: {words}")
    if anomalies:
        print(f"Recovered {len(anomalies)} off-center cell(s) from text centering:")
        for item in anomalies:
            print(
                f"  {item['day']} {item['text']}: border box spans wrong width by "
                f"{item['offset_pt']:+.2f}pt; text centered on {item['recovered_time']}"
            )

    errors, total, teacher_conflicts, room_conflicts = validate_weekly(sections, weekly)
    print(
        f"Validation: classes={total}, teacher_conflicts={teacher_conflicts}, "
        f"room_conflicts={room_conflicts}, errors={len(errors)}"
    )
    for error in errors[:20]:
        print(f"  ERROR: {error}")
    if errors:
        return 1

    existing = load_routine(ROUTINE_JSON)
    matches = (
        existing.get("sections") == sections
        and existing.get("weekly_routine") == weekly
    )
    print(f"Matches existing data/routine_data.json: {matches}")

    if args.write:
        data_store = build_data_store(sections, weekly, existing)
        os.makedirs(os.path.dirname(ROUTINE_JSON), exist_ok=True)
        write_routine(ROUTINE_JSON, data_store)
        write_routine(IMG_JSON, data_store)
        print(f"Wrote {os.path.relpath(ROUTINE_JSON, REPO_ROOT)} and {os.path.relpath(IMG_JSON, REPO_ROOT)}")
        return 0

    return 0 if matches else 1


if __name__ == "__main__":
    sys.exit(main())
