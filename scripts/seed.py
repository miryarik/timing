#!/usr/bin/env python3
"""Fill a database with ~90 days of plausible sample data.

Usage: python3 scripts/seed.py | psql -d timing_dev
Deterministic (fixed seed). WIPES existing entries, categories and tags.

Built-in patterns, so the analytics have something real to find:
- sleep runs longer after later bedtimes (oversleep past an 8h daily limit)
- social media has a 30 min daily limit and tends to follow meetings
- some scrolling sessions are flagged negative by hand
- an exercise habit grows over the period
"""
import random
from datetime import date, datetime, timedelta

random.seed(7)
TZ = "Asia/Kolkata"
DAYS = 90

categories = [  # name, color slot, weekly target minutes, daily limit minutes
    ("Deep work", 1, 20 * 60, None),
    ("Meetings", 2, None, None),
    ("Admin", 3, None, None),
    ("Learning", 4, 5 * 60, None),
    ("Exercise", 5, 3 * 60, None),
    ("Social media", 6, None, 30),
    ("Sleep", 7, None, 8 * 60),
]
CID = {c[0]: i + 1 for i, c in enumerate(categories)}
activities = {
    "Deep work": ["timing app backend", "analytics queries", "code review", "design doc"],
    "Meetings": ["standup", "1:1", "planning", "client call"],
    "Admin": ["email", "invoices", "expenses"],
    "Learning": ["rust book", "postgres internals", "course: statistics"],
    "Exercise": ["run", "gym", "yoga"],
    "Social media": ["twitter", "reddit", "youtube"],
    "Sleep": ["sleep"],
}
tags = {"Deep work": "focus", "Learning": "reading", "Meetings": "team"}

out = ["begin;", "truncate entry_tag, entry, tag, category restart identity cascade;"]
for name, slot, target, limit in categories:
    t = "null" if target is None else str(target)
    l = "null" if limit is None else str(limit)
    out.append(f"insert into category (name, color_slot, weekly_target_minutes, daily_limit_minutes) values ('{name}', {slot}, {t}, {l});")
for tg in sorted(set(tags.values())):
    out.append(f"insert into tag (name) values ('{tg}');")


def entry(cat, start, end, desc=None, flagged=False):
    desc = (desc or random.choice(activities[cat])).replace("'", "''")
    tag = (f"insert into entry_tag select e.id, t.id from e, tag t where t.name = '{tags[cat]}';"
           if cat in tags else "insert into entry_tag select e.id, null from e where false;")
    out.append(
        "with e as (insert into entry (description, category_id, started_at, ended_at, flagged) values "
        f"('{desc}', {CID[cat]}, '{start}'::timestamp at time zone '{TZ}', '{end}'::timestamp at time zone '{TZ}', "
        f"{'true' if flagged else 'false'}) returning id) " + tag)


today = date.today()
for d in range(DAYS, 0, -1):
    day = today - timedelta(days=d)
    weekend = day.weekday() >= 5
    progress = (DAYS - d) / DAYS          # 0 -> 1 across the period
    midnight = datetime.combine(day, datetime.min.time())

    # the night before: later bedtime -> longer sleep (with noise)
    late = random.uniform(0, 3.5) + (1.0 if day.weekday() in (5, 6) else 0)   # hours after 22:30
    bedtime = midnight - timedelta(hours=1.5) + timedelta(hours=late)
    sleep_h = 7.0 + 0.55 * max(0, late - 1) + random.gauss(0, 0.5)
    wake = bedtime + timedelta(hours=max(5.5, sleep_h))
    entry("Sleep", bedtime, wake)

    t = wake + timedelta(minutes=random.choice([30, 45, 60]))
    plan = []
    if not weekend:
        plan += [("Meetings", 15)]
        plan += [("Deep work", random.choice([50, 75, 90, 120]))]
        plan += [("Admin", random.choice([20, 30, 45]))]
        plan += [("Meetings", random.choice([30, 45, 60]))] if random.random() < 0.5 else []
        plan += [("Deep work", random.choice([40, 60, 90]))]
        plan += [("Learning", random.choice([20, 30, 45]))] if random.random() < 0.55 else []
    else:
        plan += [("Learning", random.choice([30, 60, 90]))] if random.random() < 0.6 else []
        plan += [("Social media", random.choice([20, 40, 60]))]
    if random.random() < 0.15 + 0.6 * progress:
        plan += [("Exercise", random.choice([30, 40, 50, 60]))]

    for cat, minutes in plan:
        minutes = max(3, int(minutes * random.uniform(0.8, 1.2)))
        start, end = t, t + timedelta(minutes=minutes)
        entry(cat, start, end)
        t = end + timedelta(minutes=random.choice([0, 0, 5, 10]))
        # after meetings, scrolling often follows; sometimes it's a binge you flag
        if cat == "Meetings" and random.random() < 0.6:
            binge = random.random() < 0.35
            m = random.choice([25, 40, 55]) if binge else random.choice([5, 10, 15])
            entry("Social media", t, t + timedelta(minutes=m), "doom scrolling" if binge else None, flagged=binge)
            t += timedelta(minutes=m + random.choice([0, 5]))
out.append("commit;")
print("\n".join(out))
