import json
from itertools import count

MIMIR = {"type": "prometheus", "uid": "mimir"}
LOKI = {"type": "loki", "uid": "loki"}
TEMPO = {"type": "tempo", "uid": "tempo"}

GREEN, YELLOW, ORANGE, RED, BLUE, PURPLE, GREY = (
    "green", "yellow", "orange", "red", "blue", "purple", "semi-dark-blue")


class Dashboard:
    def __init__(self, uid, title, description, tags, refresh="10s", time_from="now-30m"):
        self.uid, self.title, self.description, self.tags = uid, title, description, tags
        self.refresh, self.time_from = refresh, time_from
        self.panels, self.variables, self.links, self._ids = [], [], [], count(1)
        self._y = 0

    def row(self, title, collapsed=False):
        self.panels.append({"id": next(self._ids), "type": "row", "title": title, "collapsed": collapsed,
                            "gridPos": {"h": 1, "w": 24, "x": 0, "y": self._y}, "panels": []})
        self._y += 1

    def add(self, panel, x, w, h):
        panel["id"] = next(self._ids)
        panel["gridPos"] = {"h": h, "w": w, "x": x, "y": self._y}
        self.panels.append(panel)

    def next_line(self, h):
        self._y += h

    def query_var(self, name, label, query, datasource=MIMIR, multi=True, include_all=True, regex=""):
        self.variables.append({
            "name": name, "label": label, "type": "query", "datasource": datasource,
            "query": {"query": query, "refId": f"var-{name}"} if datasource is not LOKI else query,
            "definition": query, "refresh": 2, "sort": 1, "multi": multi, "includeAll": include_all,
            "allValue": ".*", "regex": regex, "current": {"selected": True, "text": "All", "value": "$__all"} if include_all else {},
        })

    def custom_var(self, name, label, values, default):
        self.variables.append({
            "name": name, "label": label, "type": "custom", "query": ",".join(values),
            "current": {"selected": True, "text": default, "value": default},
            "options": [{"selected": v == default, "text": v, "value": v} for v in values],
        })

    def textbox_var(self, name, label, default=""):
        self.variables.append({"name": name, "label": label, "type": "textbox", "query": default,
                               "current": {"text": default, "value": default}, "options": []})

    def to_json(self):
        return {
            "uid": self.uid, "title": self.title, "description": self.description, "tags": self.tags,
            "schemaVersion": 41, "version": 1, "editable": True, "graphTooltip": 1, "timezone": "browser",
            "refresh": self.refresh, "time": {"from": self.time_from, "to": "now"},
            "timepicker": {"refresh_intervals": ["5s", "10s", "30s", "1m", "5m"]},
            "templating": {"list": self.variables},
            "annotations": {"list": [{
                "builtIn": 1, "datasource": {"type": "grafana", "uid": "-- Grafana --"}, "enable": True,
                "hide": True, "iconColor": "rgba(0, 211, 255, 1)", "name": "Annotations & Alerts", "type": "dashboard"}]},
            "links": self.links, "panels": self.panels,
        }

    def write(self, path):
        with open(path, "w") as handle:
            json.dump(self.to_json(), handle, indent=2)
            handle.write("\n")


def prom(expr, legend="", ref="A", instant=False, fmt="time_series", exemplar=False):
    target = {"datasource": MIMIR, "expr": expr, "legendFormat": legend, "refId": ref,
              "instant": instant, "range": not instant, "format": fmt}
    if exemplar:
        target["exemplar"] = True
    return target


def loki(expr, legend="", ref="A", qtype="range", max_lines=None):
    target = {"datasource": LOKI, "expr": expr, "legendFormat": legend, "refId": ref, "queryType": qtype}
    if max_lines:
        target["maxLines"] = max_lines
    return target


def tempo(query, ref="A", query_type="traceql", limit=20, table_type="traces"):
    return {"datasource": TEMPO, "query": query, "queryType": query_type, "refId": ref, "limit": limit,
            "tableType": table_type, "filters": []}


def thresholds(*steps):
    return {"mode": "absolute", "steps": [{"color": color, "value": value} for value, color in steps]}


def _base(title, kind, targets, datasource, description="", unit=None):
    panel = {"title": title, "type": kind, "datasource": datasource, "targets": targets,
             "description": description, "fieldConfig": {"defaults": {}, "overrides": []}, "options": {}}
    if unit:
        panel["fieldConfig"]["defaults"]["unit"] = unit
    return panel


def stat(title, targets, unit="short", steps=None, description="", decimals=None, graph=True, color_mode="background",
         mappings=None, datasource=MIMIR, text_mode="auto"):
    panel = _base(title, "stat", targets, datasource, description, unit)
    defaults = panel["fieldConfig"]["defaults"]
    defaults["thresholds"] = steps or thresholds((None, GREEN))
    defaults["color"] = {"mode": "thresholds"}
    if decimals is not None:
        defaults["decimals"] = decimals
    if mappings:
        defaults["mappings"] = mappings
    panel["options"] = {"reduceOptions": {"calcs": ["lastNotNull"], "fields": "", "values": False},
                        "colorMode": color_mode, "graphMode": "area" if graph else "none",
                        "textMode": text_mode, "justifyMode": "auto", "orientation": "auto"}
    return panel


def timeseries(title, targets, unit="short", description="", stack=False, fill=15, min_value=None, max_value=None,
               overrides=None, legend="list", legend_calcs=None, draw="line", datasource=MIMIR, steps=None,
               threshold_style="off", decimals=None):
    panel = _base(title, "timeseries", targets, datasource, description, unit)
    defaults = panel["fieldConfig"]["defaults"]
    defaults["custom"] = {
        "drawStyle": draw, "lineWidth": 2, "fillOpacity": fill, "showPoints": "never", "spanNulls": True,
        "stacking": {"mode": "normal" if stack else "none", "group": "A"}, "lineInterpolation": "smooth",
        "thresholdsStyle": {"mode": threshold_style}, "barAlignment": 0,
    }
    defaults["color"] = {"mode": "palette-classic"}
    defaults["thresholds"] = steps or thresholds((None, GREEN))
    if min_value is not None:
        defaults["min"] = min_value
    if max_value is not None:
        defaults["max"] = max_value
    if decimals is not None:
        defaults["decimals"] = decimals
    panel["fieldConfig"]["overrides"] = overrides or []
    panel["options"] = {
        "legend": {"displayMode": legend if legend != "hidden" else "list", "placement": "bottom",
                   "showLegend": legend != "hidden", "calcs": legend_calcs or []},
        "tooltip": {"mode": "multi", "sort": "desc"},
    }
    return panel


def color_override(name, color, matcher="byName"):
    return {"matcher": {"id": matcher, "options": name},
            "properties": [{"id": "color", "value": {"mode": "fixed", "fixedColor": color}}]}


def bargauge(title, targets, unit="short", description="", steps=None, orientation="horizontal", min_value=0,
             max_value=None, display="gradient", datasource=MIMIR):
    panel = _base(title, "bargauge", targets, datasource, description, unit)
    defaults = panel["fieldConfig"]["defaults"]
    defaults["thresholds"] = steps or thresholds((None, BLUE))
    defaults["color"] = {"mode": "continuous-GrYlRd"} if steps else {"mode": "palette-classic"}
    defaults["min"] = min_value
    if max_value is not None:
        defaults["max"] = max_value
    panel["options"] = {"reduceOptions": {"calcs": ["lastNotNull"], "fields": "", "values": False},
                        "orientation": orientation, "displayMode": display, "showUnfilled": True,
                        "valueMode": "color", "namePlacement": "auto", "minVizHeight": 12, "minVizWidth": 8}
    return panel


def table(title, targets, description="", unit=None, overrides=None, transformations=None, datasource=MIMIR,
          sort_by=None):
    panel = _base(title, "table", targets, datasource, description, unit)
    panel["fieldConfig"]["overrides"] = overrides or []
    panel["transformations"] = transformations or []
    panel["options"] = {"showHeader": True, "cellHeight": "sm", "footer": {"show": False},
                        "sortBy": [{"displayName": sort_by, "desc": True}] if sort_by else []}
    return panel


def heatmap(title, targets, description="", unit="s", datasource=MIMIR):
    panel = _base(title, "heatmap", targets, datasource, description, unit)
    panel["options"] = {
        "calculate": False, "color": {"mode": "scheme", "scheme": "Turbo", "fill": "dark-orange", "scale": "exponential",
                                      "exponent": 0.5, "steps": 64, "reverse": False},
        "cellGap": 1, "yAxis": {"axisPlacement": "left", "unit": unit}, "legend": {"show": True},
        "tooltip": {"mode": "single", "yHistogram": False, "showColorScale": False},
        "rowsFrame": {"layout": "auto"}, "filterValues": {"le": 1e-9}, "showValue": "never",
    }
    for target in panel["targets"]:
        target["format"] = "heatmap"
    return panel


def logs(title, targets, description="", datasource=LOKI):
    panel = _base(title, "logs", targets, datasource, description)
    panel["options"] = {"showTime": True, "showLabels": False, "showCommonLabels": False, "wrapLogMessage": True,
                        "prettifyLogMessage": True, "enableLogDetails": True, "dedupStrategy": "none",
                        "sortOrder": "Descending", "enableInfiniteScrolling": False, "syntaxHighlighting": True}
    return panel


def traces_table(title, query, description="", limit=20):
    panel = _base(title, "table", [tempo(query, limit=limit)], TEMPO, description)
    panel["fieldConfig"]["overrides"] = [{
        "matcher": {"id": "byName", "options": "traceID"},
        "properties": [{"id": "links", "value": [{
            "title": "Open trace", "url": "/explore?left=%7B%22datasource%22:%22tempo%22,%22queries%22:%5B%7B%22refId%22:%22A%22,%22queryType%22:%22traceql%22,%22query%22:%22${__value.raw}%22%7D%5D%7D"}]}]}]
    return panel


def node_graph(title, targets, description=""):
    return _base(title, "nodeGraph", targets, MIMIR, description)
