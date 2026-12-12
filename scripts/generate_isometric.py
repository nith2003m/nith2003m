#!/usr/bin/env python3
"""Daily dark-theme isometric GitHub contribution image.
The cube projection follows the original Isometric Contributions extension.
Profile composition, Montserrat styling, data pipeline and automation by Nithish.
"""

from __future__ import annotations

import argparse
import html
import json
import os
import shutil
import sys
import urllib.error
import urllib.request
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OBELISK_JS = ROOT / "renderer" / "obelisk.min.js"
OUTPUT = ROOT / "isometric-contributions.png"
USERNAME = os.environ.get("GITHUB_USERNAME", "nith2003m")
TOKEN = os.environ.get("METRICS_TOKEN") or os.environ.get("GH_TOKEN")

DARK_PALETTE = {
    0: "161b22",
    1: "0e4429",
    2: "006d32",
    3: "26a641",
    4: "39d353",
}

GRAPHQL_QUERY = """
query($login: String!, $from: DateTime!, $to: DateTime!) {
  user(login: $login) {
    contributionsCollection(from: $from, to: $to) {
      contributionCalendar {
        weeks {
          contributionDays {
            date
            contributionCount
            contributionLevel
          }
        }
      }
    }
  }
}
"""


@dataclass(frozen=True)
class Day:
    date: date
    count: int
    level: int = 0


def graphql_calendar(year: int, end_day: date, token: str) -> tuple[list[list[Day]], list[Day]]:
    start_day = date(year, 1, 1)
    if end_day.year != year:
        end_day = date(year, 12, 31)

    payload = {
        "query": GRAPHQL_QUERY,
        "variables": {
            "login": USERNAME,
            "from": f"{start_day.isoformat()}T00:00:00Z",
            "to": f"{end_day.isoformat()}T23:59:59Z",
        },
    }
    request = urllib.request.Request(
        "https://api.github.com/graphql",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "User-Agent": "nith2003m-isometric-contributions-image",
        },
        method="POST",
    )

    try:
        with urllib.request.urlopen(request, timeout=45) as response:
            result = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")
        raise RuntimeError(f"GitHub GraphQL returned HTTP {exc.code}: {detail}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Could not reach GitHub GraphQL: {exc}") from exc

    if result.get("errors"):
        messages = "; ".join(error.get("message", "GraphQL error") for error in result["errors"])
        raise RuntimeError(f"GitHub GraphQL error: {messages}")

    calendar = (result.get("data", {}).get("user") or {}).get("contributionsCollection", {}).get("contributionCalendar")
    if not calendar:
        raise RuntimeError(f"No GitHub contribution calendar returned for @{USERNAME}.")

    level_map = {
        "NONE": 0,
        "FIRST_QUARTILE": 1,
        "SECOND_QUARTILE": 2,
        "THIRD_QUARTILE": 3,
        "FOURTH_QUARTILE": 4,
    }
    weeks: list[list[Day]] = []
    all_days: list[Day] = []
    for raw_week in calendar.get("weeks", []):
        week: list[Day] = []
        for raw_day in raw_week.get("contributionDays", []):
            day_date = date.fromisoformat(raw_day["date"])
            day = Day(
                day_date,
                int(raw_day.get("contributionCount", 0)),
                level_map.get(raw_day.get("contributionLevel", "NONE"), 0),
            )
            if start_day <= day_date <= end_day:
                week.append(day)
                all_days.append(day)
        if week:
            weeks.append(week)

    if not all_days:
        raise RuntimeError(f"GitHub returned an empty contribution calendar for {year}.")
    return weeks, all_days


def get_historical_streak_days(current_year_days: list[Day], token: str) -> list[Day]:
    combined = list(current_year_days)
    if not combined or combined[0].count <= 0:
        return combined

    current_year = combined[0].date.year
    for offset in range(1, 11):
        year = current_year - offset
        try:
            _, prior_days = graphql_calendar(year, date(year, 12, 31), token)
        except Exception as exc:
            print(f"Warning: historical streak lookup for {year} skipped: {exc}", file=sys.stderr)
            break

        boundary = combined[0].date
        earlier_days = [day for day in prior_days if day.date < boundary]
        if not earlier_days:
            break

        expected = date(year, 1, 1)
        date_map = {day.date: day for day in earlier_days}
        continuous: list[Day] = []
        while expected < boundary:
            if expected not in date_map:
                return combined
            continuous.append(date_map[expected])
            expected += timedelta(days=1)

        combined = continuous + combined
        if any(day.count == 0 for day in continuous):
            break

    return combined


def fmt_day(value: date, include_year: bool = False) -> str:
    return value.strftime("%b %-d, %Y" if include_year else "%b %-d")


def format_streak_dates(start: date, end: date, streak_length: int) -> str:
    include_year = streak_length > 365
    return f"{fmt_day(start, include_year)} → {fmt_day(end, include_year)}"


def calculate_stats(days: list[Day], historical_days: list[Day], current_week: list[Day]) -> dict[str, Any]:
    if not days:
        raise RuntimeError("No contribution days available to summarize.")

    today = days[-1].date
    first_day = days[0].date
    last_day = today
    year_total = sum(day.count for day in days)
    max_count = max((day.count for day in days), default=0)
    best_day = next((day.date for day in days if day.count == max_count and max_count > 0), None)

    week = current_week or [days[-1]]
    week_total = sum(day.count for day in week)
    week_start = week[0].date if week else days[-1].date
    day_difference = (last_day - first_day).days
    average = round(year_total / day_difference, 2) if day_difference > 0 else 0.0

    longest = 0
    longest_start = None
    longest_end = None
    run = 0
    run_start = None
    for day in historical_days:
        if day.count > 0:
            if run == 0:
                run_start = day.date
            run += 1
            if run >= longest:
                longest = run
                longest_start = run_start
                longest_end = day.date
        else:
            run = 0
            run_start = None

    current = 0
    current_start = None
    current_end = today
    reverse_days = list(reversed(days))
    start_index = 0
    if reverse_days and reverse_days[0].count == 0 and len(reverse_days) > 1:
        current_end = reverse_days[1].date
        start_index = 1
    for day in reverse_days[start_index:]:
        if day.count > 0:
            current += 1
            current_start = day.date
        else:
            break

    longest_dates = (
        format_streak_dates(longest_start, longest_end, longest)
        if longest and longest_start and longest_end
        else "No longest streak"
    )
    current_dates = (
        format_streak_dates(current_start, current_end, current)
        if current and current_start
        else "No current streak"
    )

    return {
        "year": today.year,
        "total": year_total,
        "week_total": week_total,
        "week_start": week_start,
        "last_day": last_day,
        "best_count": max_count,
        "best_day": fmt_day(best_day) if best_day else "No activity found",
        "average": average,
        "longest": longest,
        "longest_dates": longest_dates,
        "current": current,
        "current_dates": current_dates,
    }


def level_for_count(count: int) -> int:
    if count <= 0:
        return 0
    if count <= 3:
        return 1
    if count <= 6:
        return 2
    if count <= 9:
        return 3
    return 4


def number(value: int) -> str:
    return f"{int(value):,}"


def build_html(stats: dict[str, Any]) -> str:
    def safe(value: Any) -> str:
        return html.escape(str(value))

    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=1000, initial-scale=1">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@400;500;600;700;800&display=swap" rel="stylesheet">
<style>
* {{ box-sizing: border-box; }}
html, body {{ margin: 0; width: 1000px; height: 600px; overflow: hidden; background: #0d1117; }}
body {{ color: #c9d1d9; font-family: 'Montserrat', Arial, sans-serif; }}
#frame {{ position: relative; width: 1000px; height: 600px; overflow: hidden; background: #0d1117; }}
#isometric-canvas {{ position: absolute; inset: 0; width: 1000px; height: 600px; display: block; }}
#topbar {{ position: absolute; z-index: 3; left: 20px; right: 20px; top: 14px; display: flex; align-items: center; justify-content: space-between; }}
#year-title {{ font-size: 19px; line-height: 1.3; font-weight: 700; color: #f0f6fc; letter-spacing: -.3px; }}
#nav {{ display: flex; align-items: center; gap: 4px; }}
.view {{ height: 24px; min-width: 29px; display: inline-flex; align-items: center; justify-content: center; padding: 0 7px; border: 1px solid #30363d; border-radius: 6px; background: #161b22; color: #c9d1d9; font-size: 10px; font-weight: 700; }}
.view.selected {{ background: #30363d; border-color: #8b949e; color: #ffffff; }}
.year {{ height: 27px; min-width: 64px; margin-left: 10px; padding: 0 13px; display: inline-flex; align-items: center; justify-content: center; border-radius: 6px; background: #1f6feb; color: #ffffff; font-size: 11px; font-weight: 700; }}
#contributions {{ position: absolute; top: 62px; right: 18px; z-index: 2; width: 390px; color: #c9d1d9; }}
h5 {{ font-size: 16px; line-height: 1.3; font-weight: 700; margin: 0 0 6px 0; color: #c9d1d9; }}
.stats-card {{ display: flex; justify-content: space-between; border: 1px solid #30363d; border-radius: 8px; background: rgba(13,17,23,.96); padding: 6px 7px 4px; }}
.stat {{ flex: 1; min-width: 0; padding: 4px 6px 3px; }}
.stat-number {{ display: block; color: #39d353; font-size: 29px; line-height: 1.12; font-weight: 800; letter-spacing: -.8px; white-space: nowrap; }}
.stat-label {{ display: block; color: #f0f6fc; font-size: 11px; line-height: 1.4; font-weight: 700; }}
.stat-date {{ display: block; color: #8b949e; font-size: 9px; line-height: 1.35; font-weight: 500; white-space: nowrap; }}
.average {{ text-align: right; font-size: 11px; color: #c9d1d9; margin: 5px 8px 0 0; font-weight: 500; }}
.average strong {{ color: #39d353; font-weight: 800; }}
#streaks {{ position: absolute; bottom: 18px; left: 18px; z-index: 2; width: 342px; color: #c9d1d9; }}
.streaks-card {{ display: flex; border: 1px solid #30363d; border-radius: 8px; background: rgba(13,17,23,.96); padding: 6px 7px; }}
.streak {{ flex: 1; min-width: 0; padding: 4px 7px 3px; }}
.streak-count {{ display: block; color: #39d353; font-size: 27px; line-height: 1.1; font-weight: 800; }}
.streak-count small {{ font-size: 12px; font-weight: 700; }}
.streak-label {{ display: block; color: #f0f6fc; font-size: 11px; line-height: 1.5; font-weight: 700; }}
.streak-dates {{ display: block; color: #8b949e; font-size: 9px; line-height: 1.4; font-weight: 500; white-space: nowrap; }}
#credit {{ position: absolute; right: 18px; bottom: 12px; color: #8b949e; font-size: 10px; font-weight: 600; z-index: 2; }}
</style>
</head>
<body>
<div id="frame">
  <canvas id="isometric-canvas" width="1000" height="600"></canvas>
  <header id="topbar">
    <div id="year-title">{number(stats['total'])} contributions in {stats['year']}</div>
    <nav id="nav" aria-label="View style">
      <span class="view">2D</span><span class="view selected">3D</span><span class="view">Both</span>
      <span class="year">{stats['year']}</span>
    </nav>
  </header>
  <section id="contributions">
    <h5>Contributions</h5>
    <div class="stats-card">
      <div class="stat">
        <span class="stat-number">{number(stats['total'])}</span>
        <span class="stat-label">Total</span>
        <span class="stat-date">Jan 1 → {safe(fmt_day(stats['last_day']))}</span>
      </div>
      <div class="stat">
        <span class="stat-number">{number(stats['week_total'])}</span>
        <span class="stat-label">This week</span>
        <span class="stat-date">{safe(fmt_day(stats['week_start']))} → {safe(fmt_day(stats['last_day']))}</span>
      </div>
      <div class="stat">
        <span class="stat-number">{number(stats['best_count'])}</span>
        <span class="stat-label">Best day</span>
        <span class="stat-date">{safe(stats['best_day'])}</span>
      </div>
    </div>
    <p class="average">Average: <strong>{stats['average']:.1f}</strong> / day</p>
  </section>
  <section id="streaks">
    <h5>Streaks</h5>
    <div class="streaks-card">
      <div class="streak">
        <span class="streak-count">{stats['longest']} <small>days</small></span>
        <span class="streak-label">Longest</span>
        <span class="streak-dates">{safe(stats['longest_dates'])}</span>
      </div>
      <div class="streak">
        <span class="streak-count">{stats['current']} <small>days</small></span>
        <span class="streak-label">Current</span>
        <span class="streak-dates">{safe(stats['current_dates'])}</span>
      </div>
    </div>
  </section>
  <div id="credit">Nithish</div>
</div>
</body>
</html>"""


def render_png(weeks: list[list[Day]], days: list[Day], stats: dict[str, Any], out_path: Path) -> None:
    if not OBELISK_JS.exists():
        raise RuntimeError(f"Missing original Obelisk renderer: {OBELISK_JS}")

    payload = {
        "weeks": [[{"date": item.date.isoformat(), "count": item.count, "color": DARK_PALETTE[item.level if item.level in DARK_PALETTE else level_for_count(item.count)]} for item in week] for week in weeks],
        "maxCount": max((day.count for day in days), default=0),
    }

    draw_js = r"""(payload) => {
      if (!window.obelisk) throw new Error('Obelisk.js did not initialize');
      const canvas = document.getElementById('isometric-canvas');
      const context = canvas.getContext('2d');
      context.clearRect(0, 0, canvas.width, canvas.height);
      const SIZE = 16;
      const MAX_HEIGHT = 100;
      const GH_OFFSET = 14;
      const point = new obelisk.Point(130, 90);
      const pixelView = new obelisk.PixelView(canvas, point);
      let transform = GH_OFFSET;
      for (const week of payload.weeks) {
        const x = transform / (GH_OFFSET + 1);
        transform += GH_OFFSET;
        let offsetY = 0;
        for (const day of week) {
          const y = offsetY / GH_OFFSET;
          offsetY += 13;
          let cubeHeight = 3;
          if (payload.maxCount > 0) {
            cubeHeight += Number.parseInt((MAX_HEIGHT / payload.maxCount) * day.count, 10);
          }
          const dimension = new obelisk.CubeDimension(SIZE, SIZE, cubeHeight);
          const color = new obelisk.CubeColor().getByHorizontalColor(Number.parseInt(day.color, 16));
          const cube = new obelisk.Cube(dimension, color, false);
          const p3d = new obelisk.Point3D(SIZE * x, SIZE * y, 0);
          pixelView.renderObject(cube, p3d);
        }
      }
      return { canvasWidth: canvas.width, canvasHeight: canvas.height };
    }"""

    html_doc = build_html(stats)
    with sync_playwright() as playwright:
        chromium_path = os.environ.get("CHROMIUM_PATH") or shutil.which("chromium") or shutil.which("chromium-browser")
        launch_options = {"headless": True, "args": ["--no-sandbox", "--disable-dev-shm-usage"]}
        if chromium_path:
            launch_options["executable_path"] = chromium_path
        browser = playwright.chromium.launch(**launch_options)
        page = browser.new_page(viewport={"width": 1000, "height": 600}, device_scale_factor=2)
        page.set_content(html_doc, wait_until="domcontentloaded")
        page.add_script_tag(path=str(OBELISK_JS))
        page.evaluate(draw_js, payload)
        try:
            page.evaluate("async () => { await Promise.all([document.fonts.load('800 29px Montserrat'), document.fonts.load('700 16px Montserrat'), document.fonts.load('500 11px Montserrat')]); await document.fonts.ready; }")
        except Exception:
            pass
        page.screenshot(path=str(out_path), type="png", full_page=False)
        browser.close()


def demo_data() -> tuple[list[list[Day]], list[Day]]:
    today = date.today()
    start = date(today.year, 1, 1)
    all_days: list[Day] = []
    current = start
    pattern = [0, 0, 1, 0, 2, 4, 0, 3, 1, 0, 0, 5, 0, 2, 8, 0, 3, 0, 1, 0, 0, 6]
    i = 0
    while current <= today:
        value = pattern[(i * 7 + current.month * 3 + current.day) % len(pattern)]
        if current.day in (4, 15, 21) and current.month in (2, 5, 8, 11):
            value = 20 + (current.day % 12)
        all_days.append(Day(current, value, level_for_count(value)))
        current += timedelta(days=1)
        i += 1
    weeks: list[list[Day]] = []
    for d in all_days:
        if not weeks or d.date.weekday() == 6:
            weeks.append([])
        weeks[-1].append(d)
    return weeks, all_days


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate a daily isometric GitHub contribution PNG.")
    parser.add_argument("--demo", action="store_true", help="Render sample data to validate the layout; does not use GitHub.")
    args = parser.parse_args()
    if args.demo:
        weeks, days = demo_data()
        historical = days
    else:
        if not TOKEN:
            raise RuntimeError("Set METRICS_TOKEN to a GitHub token with permission to read your contribution data.")
        today = datetime.now(timezone.utc).date()
        weeks, days = graphql_calendar(today.year, today, TOKEN)
        historical = get_historical_streak_days(days, TOKEN)
    stats = calculate_stats(days, historical, weeks[-1] if weeks else [])
    render_png(weeks, days, stats, OUTPUT)
    print(
        f"Generated {OUTPUT.name}: {number(stats['total'])} contributions in {stats['year']}; "
        f"longest streak {stats['longest']} days; current streak {stats['current']} days."
    )


if __name__ == "__main__":
    main()
