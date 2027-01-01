"""Run the same regression checks locally and on pull requests."""
import argparse
import csv
import hashlib
import json
import os
import re
import subprocess
import tempfile
import unittest
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BACKUP = "c3607295ab7b554e518f4b02eacdf18c19f07e1b:qa/f004/backup.json"
BACKUP_SHA256 = "bf399478a1aea64ffd3f3fd9c1bf768bb33b0cb9068a52312f0babcbfcac3611"
BUILD = {"build.test.mjs": 6}
NODE = {"core.test.cjs": 24, "recovery.test.cjs": 6}
BROWSER = {"quantity_ui": 16, "count_ui": 16, "quote_ui": 17, "cost_ui": 17,
           "field_e2e": 1, "recovery_ui": 24, "output_update_ui": 32}

NODE["estimate.test.cjs"] = 16
BROWSER["estimate_ui"] = 22
NODE["backup.test.cjs"] = 17
BROWSER["backup_ui"] = 17
NODE["billing.test.cjs"] = 117
BROWSER["closing_ui"] = 16
BROWSER["worklog_ui"] = 5
NODE["days.test.cjs"] = 10
BROWSER["days_ui"] = 17
NODE["invoice-check.test.cjs"] = 4
BROWSER["invoice_check_ui"] = 4
NODE["invoices.test.cjs"] = 51
BROWSER["invoices_ui"] = 31
NODE["company.test.cjs"] = 12
NODE["company-https.test.mjs"] = 8
NODE["company-startup.test.mjs"] = 7
NODE["auto-backup.test.cjs"] = 12
BROWSER = {"company_ui": 16, **BROWSER}

# Restore behavior has separate in-memory and browser regression suites.
NODE["phase2.test.cjs"] = 7
BROWSER["phase2_browser"] = 17
NODE["phase2c.test.cjs"] = 7
BROWSER["phase2c_browser"] = 9
BROWSER["quote_preview_ui"] = 7


def report(line):
    print(line, flush=True)
    if path := os.getenv("GITHUB_STEP_SUMMARY"):
        with open(path, "a", encoding="utf-8") as out:
            print(line, file=out)


def stage_backup(folder):
    if source := os.getenv("F004_BACKUP"):
        data = Path(source).read_bytes()
    else:
        data = subprocess.check_output(["git", "show", BACKUP], cwd=ROOT)
    if hashlib.sha256(data).hexdigest() != BACKUP_SHA256:
        raise ValueError("F-004 backup SHA-256 mismatch")
    path = folder / "backup.json"
    path.write_bytes(data)
    os.environ["F004_BACKUP"] = str(path)


def run_node(name):
    result = subprocess.run(["node", "--test", "--test-reporter=tap", "tests/" + name],
                            cwd=ROOT, text=True, stdout=subprocess.PIPE)
    print(result.stdout, flush=True)
    result.check_returncode()
    counts = dict(re.findall(r"^# (\w+) (\d+)$", result.stdout, re.MULTILINE))
    if (counts["pass"] != counts["tests"] or
            any(int(counts[k]) for k in ("fail", "cancelled", "skipped", "todo"))):
        raise ValueError(f"{name} incomplete: {counts}")
    return int(counts["pass"])


def run_browser(name):
    suite = unittest.defaultTestLoader.loadTestsFromName(name)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    if not result.wasSuccessful() or result.skipped or result.expectedFailures:
        raise ValueError(f"{name} failed or skipped tests")
    return result.testsRun


def run_suites(suites, run):
    total = 0
    for name, minimum in suites.items():
        count = run(name)
        if count < minimum:
            raise ValueError(f"{name}: ran {count}, expected at least {minimum}")
        report(f"- {name}　{count} 件合格")
        total += count
    return total


def check_field_results(folder):
    with (folder / "results.csv").open(encoding="utf-8-sig", newline="") as stream:
        rows = csv.reader(stream)
        if next(rows) != ["現場", "検査項目", "期待値", "実測値", "判定"]:
            raise ValueError("Unexpected E2E columns")
        checks = set()
        for site, label, expected, actual, verdict in rows:
            if not label or not expected or expected != actual or verdict != "一致":
                raise ValueError(f"E2E mismatch: {site} {label}")
            if (site, label) in checks:
                raise ValueError(f"Duplicate E2E check: {site} {label}")
            checks.add((site, label))
    if Counter(site for site, _ in checks) != {"QA-01": 13, "QA-02": 24, "QA-03": 11}:
        raise ValueError("Expected 13 + 24 + 11 E2E checks")
    projects = json.loads((folder / "backup.json").read_bytes())["workspace"]["projects"]
    if [len(p["history"]) for p in projects] != [23, 78, 11]:
        raise ValueError("Expected 23 + 78 + 11 revisions in the new backup")
    report("- 3 現場　48 項目一致、履歴 112 版を確認")


def main():
    engines = {"chromium": "Chromium", "webkit": "WebKit"}
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", choices=engines, default="chromium")
    args = parser.parse_args()
    report(f"## TC's System 回帰テスト（{engines[args.browser]}）")
    subprocess.run(["node", "tools/build.mjs", "--check"], cwd=ROOT, check=True)
    from quantity_ui import BrowserCase
    BrowserCase.browser_name = args.browser
    build = run_suites(BUILD, run_node)
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        stage_backup(folder)
        report("- F-004 復元用 JSON　SHA-256 一致")
        os.environ["QA_DIR"] = str(folder / "field")
        core = run_suites(NODE, run_node)
        browser = run_suites(BROWSER, run_browser)
        check_field_results(folder / "field")
    report(f"\n**合計 {build + core + browser} 件合格**"
           f"（ビルド {build} 件、Node {core} 件、{engines[args.browser]} {browser} 件）")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        report("\n**回帰テストを完了できませんでした。** 失敗したステップのログを確認してください。")
        raise
