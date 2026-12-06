#!/usr/bin/env python3
"""Fill the database with ~60 days of plausible sample data.

Usage: python3 scripts/seed.py | psql -d timing
Deterministic (fixed seed). Wipes existing entries, categories and tags.
"""
import random
from datetime import date, datetime, timedelta

random.seed(7)
TZ = "Asia/Kolkata"
DAYS = 60

categories = [  # name, color slot, weekly target minutes
    ("Deep work", 1, 20 * 60),
    ("Meetings", 2, None),
    ("Admin", 3, None),
    ("Learning", 4, 5 * 60),
    ("Exercise", 5, 3 * 60),
    ("Social media", 6, None),
]
activities = {
    "Deep work": ["timing app backend", "analytics queries", "code review", "design doc"],
    "Meetings": ["standup", "1:1", "planning", "client call"],
    "Admin": ["email", "invoices", "expenses"],
    "Learning": ["rust book", "postgres internals", "course: statistics"],
    "Exercise": ["run", "gym", "yoga"],
    "Social media": ["twitter", "reddit", "youtube"],
}
tags = {"Deep work": ["#focus"], "Learning": ["#reading"], "Meetings": ["#team"]}

out = ["begin;",
       "truncate entry_tag, entry, tag, category restart identity cascade;"]
for name, slot, target in categories:
    t = "null" if target is None else str(target)
    out.append(f"insert into category (name, color_slot, weekly_target_minutes) values ('{name}', {slot}, {t});")
for tg in sorted({t for ts in tags.values() for t in ts}):
    out.append(f"insert into tag (name) values ('{tg[1:]}');")

today = date.today()
for d in range(DAYS, 0, -1):
    day = today - timedelta(days=d)
    weekend = day.weekday() >= 5
    progress = (DAYS - d) / DAYS          # 0 -> 1 across the period
    t = datetime.combine(day, datetime.min.time()) + timedelta(hours=random.choice([8, 8.5, 9, 9.5]))
    plan = []
    if not weekend:
        plan += [("Meetings", 15)]
        plan += [("Deep work", random.choice([50, 75, 90, 120]))]
        plan += [("Social media", random.choice([5, 10, 20]))] if random.random() < 0.6 else []
        plan += [("Admin", random.choice([20, 30, 45]))]
        plan += [("Meetings", random.choice([30, 45, 60]))] if random.random() < 0.5 else []
        plan += [("Deep work", random.choice([40, 60, 90]))]
        plan += [("Social media", random.choice([5, 10, 15, 25]))] if random.random() < 0.5 else []
        plan += [("Learning", random.choice([20, 30, 45]))] if random.random() < 0.55 else []
    else:
        plan += [("Learning", random.choice([30, 60, 90]))] if random.random() < 0.6 else []
        plan += [("Social media", random.choice([20, 40, 60]))]
    # exercise habit grows over the period
    if random.random() < 0.15 + 0.6 * progress:
        plan += [("Exercise", random.choice([30, 40, 50, 60]))]
    for cat, minutes in plan:
        minutes = max(3, int(minutes * random.uniform(0.8, 1.2)))
        start, end = t, t + timedelta(minutes=minutes)
        desc = random.choice(activities[cat]).replace("'", "''")
        cid = [c[0] for c in categories].index(cat) + 1
        out.append(
            "with e as (insert into entry (description, category_id, started_at, ended_at) values "
            f"('{desc}', {cid}, '{start}'::timestamp at time zone '{TZ}', '{end}'::timestamp at time zone '{TZ}') returning id) "
            + (f"insert into entry_tag select e.id, t.id from e, tag t where t.name = '{tags[cat][0][1:]}';"
               if cat in tags else "select 1 from e;"))
        t = end + timedelta(minutes=random.choice([0, 0, 5, 10, 20]))
out.append("commit;")
print("\n".join(out))
