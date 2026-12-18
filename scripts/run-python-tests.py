#!/usr/bin/env python3
"""Zero-dependency Python unittest + stdlib line coverage runner for FM27 Command Hub.

Uses `sys.settrace` and `code.co_lines()` to measure executable line coverage across
`public/fm-save-mapper.py`, `public/fm_layout_patcher.py`, and
`public/fm_fmsave_adapter.py` during `unittest discover -s tests/python`, failing
non-zero if any test fails or if combined or per-file line coverage drops below
the configured ratchet floors.
"""

from __future__ import annotations

import argparse
import os
import sys
import types
import unittest
from typing import Any


REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
TESTS_DIR = os.path.join(REPO_ROOT, "tests", "python")

TARGET_FILES: tuple[str, ...] = (
    "public/fm-save-mapper.py",
    "public/fm_layout_patcher.py",
    "public/fm_fmsave_adapter.py",
)

# Minimum executable line coverage floors (%).
# Local runs without the `fmsave` wheel skip contract/adapter tests; CI sets
# `FM27_REQUIRE_FMSAVE=1` and enforces the stricter full-suite floors.
# Floors leave ~2-3 percentage points of headroom below Python 3.14 CI numbers
# so minor cross-version `sys.settrace` + `co_lines()` differences do not flake.
BASE_FLOORS: dict[str, float] = {
    "combined": 80.0,
    "public/fm-save-mapper.py": 80.5,
    "public/fm_layout_patcher.py": 88.5,
    "public/fm_fmsave_adapter.py": 77.0,
}

STRICT_FMSAVE_FLOORS: dict[str, float] = {
    "combined": 81.0,
    "public/fm-save-mapper.py": 81.0,
    "public/fm_layout_patcher.py": 89.5,
    "public/fm_fmsave_adapter.py": 81.5,
}


def _require_fmsave() -> bool:
    return os.environ.get("FM27_REQUIRE_FMSAVE", "").strip().lower() in ("1", "true", "yes")


def collect_executable_lines(file_path: str) -> set[int]:
    """Collect executable line numbers from a Python source file using `code.co_lines()`.

    Skips PEP 649 (`__annotate__`) code objects introduced in Python 3.14 so
    deferred type-annotation lines that are never evaluated at import time do
    not inflate the executable line denominator.
    """
    with open(file_path, encoding="utf-8") as fh:
        source = fh.read()
    root_code = compile(source, file_path, "exec")
    lines: set[int] = set()
    stack: list[types.CodeType] = [root_code]
    while stack:
        code = stack.pop()
        if code.co_name == "__annotate__":
            continue
        for _start, _end, lineno in code.co_lines():
            if lineno is not None and lineno > 0:
                lines.add(lineno)
        for const in code.co_consts:
            if isinstance(const, types.CodeType):
                stack.append(const)
    return lines


def _build_tracer(
    target_by_realpath: dict[str, str],
    executed: dict[str, set[int]],
) -> Any:
    """Create a fast `sys.settrace` callback that only traces line events in target files."""
    filename_cache: dict[str, str | None] = {}
    line_tracers: dict[str, Any] = {}

    for rel_path in executed:
        hit_set = executed[rel_path]

        def _make_line_tracer(hits: set[int]) -> Any:
            def _trace_lines(frame: types.FrameType, event: str, _arg: Any) -> Any:
                if event == "line":
                    hits.add(frame.f_lineno)
                return _trace_lines

            return _trace_lines

        line_tracers[rel_path] = _make_line_tracer(hit_set)

    def _trace_calls(frame: types.FrameType, event: str, _arg: Any) -> Any:
        if event != "call":
            return None
        co_filename = frame.f_code.co_filename
        rel_path = filename_cache.get(co_filename)
        if rel_path is None and co_filename not in filename_cache:
            try:
                resolved = os.path.realpath(co_filename)
            except OSError:
                resolved = co_filename
            rel_path = target_by_realpath.get(resolved)
            filename_cache[co_filename] = rel_path
        if rel_path is None:
            return None
        executed[rel_path].add(frame.f_lineno)
        return line_tracers[rel_path]

    return _trace_calls


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Run Python unit tests with stdlib executable line coverage gating."
    )
    parser.add_argument("-v", "--verbose", action="store_true", help="Verbose unittest output")
    parser.add_argument("-q", "--quiet", action="store_true", help="Minimal unittest output")
    parser.add_argument(
        "--no-fail-under",
        action="store_true",
        help="Report coverage without failing on threshold violations",
    )
    args = parser.parse_args(argv)

    verbosity = 2 if args.verbose else (0 if args.quiet else 1)

    target_abs = {rel: os.path.join(REPO_ROOT, rel) for rel in TARGET_FILES}
    target_by_realpath = {os.path.realpath(abs_path): rel for rel, abs_path in target_abs.items()}
    executable = {rel: collect_executable_lines(abs_path) for rel, abs_path in target_abs.items()}
    executed: dict[str, set[int]] = {rel: set() for rel in TARGET_FILES}

    if REPO_ROOT not in sys.path:
        sys.path.insert(0, REPO_ROOT)

    tracer = _build_tracer(target_by_realpath, executed)
    sys.settrace(tracer)
    try:
        loader = unittest.TestLoader()
        suite = loader.discover(start_dir=TESTS_DIR)
        runner = unittest.TextTestRunner(verbosity=verbosity)
        result = runner.run(suite)
    finally:
        sys.settrace(None)

    strict_mode = _require_fmsave()
    floors = STRICT_FMSAVE_FLOORS if strict_mode else BASE_FLOORS
    mode_label = "strict/fmsave" if strict_mode else "local"

    per_file_stats: dict[str, tuple[int, int, float]] = {}
    total_covered = 0
    total_executable = 0
    for rel in TARGET_FILES:
        exec_lines = executable[rel]
        cov_lines = executed[rel] & exec_lines
        covered = len(cov_lines)
        total = len(exec_lines)
        pct = (covered / total * 100.0) if total else 100.0
        per_file_stats[rel] = (covered, total, pct)
        total_covered += covered
        total_executable += total

    combined_pct = (total_covered / total_executable * 100.0) if total_executable else 100.0

    file_summaries = " | ".join(
        f"{os.path.basename(rel)} {per_file_stats[rel][2]:.2f}% "
        f"({per_file_stats[rel][0]}/{per_file_stats[rel][1]}, floor >= {floors[rel]:.1f}%)"
        for rel in TARGET_FILES
    )
    print(
        f"Python coverage ({mode_label}): combined {combined_pct:.2f}% "
        f"({total_covered}/{total_executable}, floor >= {floors['combined']:.1f}%) | "
        f"{file_summaries}"
    )

    if not result.wasSuccessful():
        return 1

    if not args.no_fail_under:
        violations: list[str] = []
        if combined_pct < floors["combined"]:
            violations.append(
                f"combined line coverage {combined_pct:.2f}% < floor {floors['combined']:.1f}%"
            )
        for rel in TARGET_FILES:
            _, _, pct = per_file_stats[rel]
            if pct < floors[rel]:
                violations.append(
                    f"{rel} line coverage {pct:.2f}% < floor {floors[rel]:.1f}%"
                )
        if violations:
            print("FAIL: Python coverage floor violation:", file=sys.stderr)
            for v in violations:
                print(f"  - {v}", file=sys.stderr)
            return 1

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
