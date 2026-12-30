#!/usr/bin/env python3
"""Measure the real bridge with synthetic, disposable workspaces."""
import argparse
import json
import os
from pathlib import Path
import statistics
import subprocess
import tempfile
import time

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("binary", type=Path)
parser.add_argument("--layers", type=int, nargs="+", default=[1000, 5000, 10000])
args = parser.parse_args()
binary = str(args.binary.resolve())
for count in args.layers:
    with tempfile.TemporaryDirectory(prefix="forma-bench-") as data:
        process = subprocess.Popen(
            [binary, "--bridge"], env={**os.environ, "FORMA_HOME": data},
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
        )
        def request(**fields):
            started = time.perf_counter()
            process.stdin.write(json.dumps(fields) + "\n")
            process.stdin.flush()
            response = json.loads(process.stdout.readline())
            if "error" in response:
                raise RuntimeError(response["error"])
            return response["data"], (time.perf_counter() - started) * 1000

        try:
            document = {"type": "document", "name": f"{count} layers", "children": [
                {"type": "page", "id": "page", "name": "Canvas", "children": [
                    {"id": f"r{i}", "type": "rect", "name": f"Rectangle {i}",
                     "x": i % 100 * 12, "y": i // 100 * 12,
                     "w": 10, "h": 10, "fill": "#345CF4"}
                    for i in range(count)
                ]}
            ]}
            state, import_ms = request(action="import", doc=document)
            key = state["doc"]["id"]
            timings = []
            for i in range(7):
                state, elapsed = request(action="edit", file=key, rev=state["rev"],
                    ops=[{"op": "update", "id": "r0", "props": {"x": i + 1}}])
                timings.append(elapsed)
            try:
                _, backup_ms = request(action="backup")
                backup_ms = round(backup_ms)
            except RuntimeError:
                backup_ms = None
            print(json.dumps({"layers": count, "import_ms": round(import_ms),
                "edit_median_ms": round(statistics.median(timings)),
                "edit_max_ms": round(max(timings)), "backup_ms": backup_ms}), flush=True)
        finally:
            process.stdin.close()
            process.wait(timeout=15)
