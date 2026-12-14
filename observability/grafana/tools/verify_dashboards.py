import base64
import glob
import json
import os
import sys
import time
import urllib.error
import urllib.request

GRAFANA_URL = os.environ.get("GRAFANA_URL", "http://localhost:3000")
AUTH = base64.b64encode(os.environ.get("GRAFANA_AUTH", "admin:admin").encode()).decode()

VAR_DEFAULTS = {
    "$__rate_interval": "1m",
    "$__interval": "30s",
    "$__auto": "30s",
    "$__range": "30m",
    "$service": "hookroute-.*",
    "$level": "INFO|WARN|ERROR|DEBUG",
    "$search": "",
    "$eventId": ".*",
    "$jobId": ".*",
    "$correlationId": ".*",
}


def substitute(text: str) -> str:
    if not isinstance(text, str):
        return text
    out = text
    for k, v in VAR_DEFAULTS.items():
        out = out.replace(k, v)
    return out


def grafana_post(path: str, payload: dict) -> dict:
    req = urllib.request.Request(
        GRAFANA_URL + path,
        data=json.dumps(payload).encode(),
        headers={"Authorization": f"Basic {AUTH}", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.load(resp)


def count_rows(result: dict) -> int:
    rows = 0
    for frame in result.get("frames", []):
        values = frame.get("data", {}).get("values", [])
        if values and isinstance(values[0], list):
            if len(values) >= 2 and isinstance(values[1], list):
                valid = [v for v in values[1] if v is not None and str(v) != "NaN"]
                rows += len(valid)
            else:
                rows += len(values[0])
    return rows


def verify_dashboard(path: str) -> tuple[int, int, list[str]]:
    with open(path) as handle:
        dash = json.load(handle)
    uid = dash["uid"]
    now_ms = int(time.time() * 1000)
    from_ms = now_ms - 30 * 60 * 1000
    total_targets = 0
    populated_panels = 0
    errors = []

    for panel in dash.get("panels", []):
        if panel.get("type") in ("row", "text"):
            continue
        targets = panel.get("targets", [])
        if not targets:
            continue
        panel_rows = 0
        for target in targets:
            total_targets += 1
            ds = target.get("datasource") or panel.get("datasource")
            q = dict(target)
            if ds and ds.get("type") == "tempo" and q.get("queryType") == "serviceMap":
                ds = {"type": "prometheus", "uid": "mimir"}
                q = {"refId": q.get("refId", "A"), "expr": "traces_service_graph_request_total", "range": True}
            q["datasource"] = ds
            q["intervalMs"] = 15000
            q["maxDataPoints"] = 200
            if "expr" in q:
                q["expr"] = substitute(q["expr"])
            if "query" in q:
                q["query"] = substitute(q["query"])
            ref = q.get("refId", "A")
            try:
                res = grafana_post("/api/ds/query", {"from": str(from_ms), "to": str(now_ms), "queries": [q]})
                r = res.get("results", {}).get(ref, {})
                if r.get("error"):
                    errors.append(f"[{uid}] {panel['title']} ({ref}): {r['error']}")
                panel_rows += count_rows(r)
            except urllib.error.HTTPError as err:
                body = err.read().decode("utf-8", errors="replace")[:300]
                errors.append(f"[{uid}] {panel['title']} ({ref}): HTTP {err.code} {body}")
            except Exception as err:
                errors.append(f"[{uid}] {panel['title']} ({ref}): {err}")
        status = "OK" if panel_rows > 0 else "EMPTY"
        if panel_rows > 0:
            populated_panels += 1
        print(f"  [{status:5s}] {uid:20s} | {panel['title']:45s} | rows={panel_rows}")
    return total_targets, populated_panels, errors


def main() -> int:
    dash_dir = os.path.join(os.path.dirname(__file__), "..", "dashboards")
    files = sorted(glob.glob(os.path.join(dash_dir, "*.json")))
    if not files:
        print("No dashboard JSON files found!", file=sys.stderr)
        return 1

    grand_targets = 0
    grand_populated = 0
    all_errors = []
    for path in files:
        print(f"\n=== Verifying {os.path.basename(path)} ===")
        t, p, errs = verify_dashboard(path)
        grand_targets += t
        grand_populated += p
        all_errors.extend(errs)

    print(f"\nSummary: {grand_targets} targets executed, {grand_populated} panels populated, {len(all_errors)} errors.")
    if all_errors:
        print("\nERRORS:")
        for e in all_errors:
            print(" -", e)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
