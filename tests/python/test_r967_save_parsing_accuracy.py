"""Regression tests for Roadmap R967: human manager staff prioritization & pre-cap contract enrichment.

Covers:
1. `_decode_staff_rows_from_membership` in `public/fm_fmsave_adapter.py`:
   orders human manager rows ahead of non-human staff rows regardless of `person_id`
   magnitude while preserving deterministic ascending `person_id` ordering within each group.
2. `step_3_2_staff` in `public/fm-save-mapper.py`:
   on a 45-staff club with the human manager at index 42, both fast-path
   (`_extract_club_staff_fast`) and fallback-stream (`_open_table_stream`) capture
   40 staff rows, include the human manager in `staff_out`, and populate
   `governance.managerContract` (wage, expiry, remaining months, `staffUid`, `available`).
"""

from __future__ import annotations

import contextlib
import datetime
import importlib.util
import json
import os
import sys
import types
import unittest
from typing import Any
from unittest import mock

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
MAPPER_PATH = os.path.join(REPO_ROOT, "public", "fm-save-mapper.py")
ADAPTER_PATH = os.path.join(REPO_ROOT, "public", "fm_fmsave_adapter.py")


def _load_module(name: str, path: str) -> types.ModuleType:
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


mapper = _load_module("_fm_save_mapper_r967_test", MAPPER_PATH)
adapter = _load_module("_fm_fmsave_adapter_r967_test", ADAPTER_PATH)


@contextlib.contextmanager
def _patch_fmsave_modules(stubs: dict[str, types.ModuleType]) -> Any:
    saved = {
        name: mod
        for name, mod in list(sys.modules.items())
        if name == "fmsave" or name.startswith("fmsave.")
    }
    for name in saved:
        sys.modules.pop(name, None)
    sys.modules.update(stubs)
    try:
        yield
    finally:
        for name in list(sys.modules):
            if name == "fmsave" or name.startswith("fmsave."):
                sys.modules.pop(name, None)
        sys.modules.update(saved)


class _ScopedTable:
    def __init__(self, rows: list[Any], *, where_rows: list[Any] | None = None) -> None:
        self._rows = rows
        self._where_rows = where_rows

    def where(self, **_kwargs: Any) -> Any:
        target = self._rows if self._where_rows is None else self._where_rows
        return iter(target)

    def __iter__(self) -> Any:
        return iter(self._rows)


class TestR967HumanManagerStaffPrioritization(unittest.TestCase):
    def setUp(self) -> None:
        self._saved_state = dict(mapper._STATE)

    def tearDown(self) -> None:
        mapper._STATE.clear()
        mapper._STATE.update(self._saved_state)

    @staticmethod
    def _make_staff(
        uid: int,
        name: str,
        *,
        club_uid: int = 100,
        role: str = "Coach",
        wage: int = 2000,
        expires: datetime.date | None = None,
    ) -> Any:
        return types.SimpleNamespace(
            uid=uid,
            name=name,
            club_uid=club_uid,
            role=role,
            age=42,
            nationality="England",
            wage=wage,
            contract_end=expires or datetime.date(2028, 6, 30),
            attributes=None,
        )

    def test_decode_staff_rows_from_membership_orders_humans_first_deterministically(self) -> None:
        stubs: dict[str, types.ModuleType] = {}
        for name in ("fmsave", "fmsave.readers"):
            mod = types.ModuleType(name)
            mod.__path__ = []  # type: ignore[attr-defined]
            stubs[name] = mod

        staff_mod = types.ModuleType("fmsave.readers.staff")
        decoded_order: list[int] = []

        class _PersonObject:
            def __init__(self, **kwargs: Any) -> None:
                for k, v in kwargs.items():
                    setattr(self, k, v)

        # Header values map: offset -> (uid, kind); human_kind = 99
        header_info = {
            10: (1001, 1),   # regular staff, person_id=5
            20: (1002, 1),   # regular staff, person_id=12
            30: (9001, 99),  # human manager, person_id=500 (high person_id)
            40: (9002, 99),  # second human manager, person_id=250
            50: (1003, 1),   # regular staff, person_id=3
        }

        staff_mod._PersonObject = _PersonObject
        staff_mod._header_reader = lambda _layout: None
        staff_mod._header_values = lambda _db, header, _reader, _layout: header_info.get(header)
        staff_mod._next_header_after = lambda _bounds, _off: None
        staff_mod._read_ability_block = lambda _db, _header, _layout: (None,)
        staff_mod._closing_header = lambda _db, pid, _h, uid, *_a: (
            decoded_order.append(pid) or types.SimpleNamespace(uid=uid, offset=None)
        )
        staff_mod._latest_started = lambda recs: recs[0]
        staff_mod._person_block_window = lambda _db, h, _t, _b, _l: (h, h + 4)
        staff_mod._read_job_ratings = lambda *_a: None
        staff_mod._read_scouting_knowledge = lambda *_a: None
        staff_mod._row_roles = lambda *_a: {}

        # Simulate _build_rows returning rows in ascending person_id order (human last)
        # to verify _decode_staff_rows_from_membership guarantees human-first output.
        def _fake_build_rows(filtered_rows: dict[Any, Any], objects: dict[int, Any], *_a: Any) -> list[Any]:
            return [
                types.SimpleNamespace(uid=objects[pid].uid, person_id=pid)
                for _club_uid, pid in sorted(filtered_rows.keys(), key=lambda k: k[1])
            ]

        staff_mod._build_rows = _fake_build_rows
        stubs["fmsave.readers.staff"] = staff_mod

        layouts = types.SimpleNamespace(
            staff=types.SimpleNamespace(human_kind=99, human_personality_floor=None),
            person_blocks=types.SimpleNamespace(require_unique_candidate=False),
        )
        pr = types.SimpleNamespace(
            layout=types.SimpleNamespace(pindex_offset=0),
            record_offsets=(),
            ambiguous_positions=frozenset(),
        )
        header_by_person = {5: 10, 12: 20, 500: 30, 250: 40, 3: 50}
        rows_by_club_and_person = {
            (100, 3): (1,),
            (100, 5): (2,),
            (100, 12): (3,),
            (100, 250): (4,),
            (100, 500): (5,),
        }
        person_decoder = types.SimpleNamespace(
            last_block_start=0,
            decode=lambda *_a: types.SimpleNamespace(name="Person"),
        )

        with _patch_fmsave_modules(stubs):
            rows = adapter._decode_staff_rows_from_membership(
                b"\x00" * 128,
                rows_by_club_and_person,
                header_by_person,
                {},
                {},
                ci=types.SimpleNamespace(),
                pr=pr,
                layouts=layouts,
                contract_decoder=types.SimpleNamespace(),
                person_decoder=person_decoder,
                include_extras=False,
                skip_humans=False,
            )

        # Decode loop visited humans first (250, 500), then regular staff (3, 5, 12)
        self.assertEqual(decoded_order, [250, 500, 3, 5, 12])
        # Returned rows place human managers ahead of regular staff in deterministic ascending person_id order
        self.assertEqual([r.uid for r in rows], [9002, 9001, 1003, 1001, 1002])
        self.assertEqual([r.person_id for r in rows], [250, 500, 3, 5, 12])

    def test_step_3_2_staff_45_staff_club_manager_at_index_42_fast_path(self) -> None:
        staff_rows = [
            self._make_staff(1000 + i, f"Coach {i}", role="Coach", wage=1500)
            for i in range(45)
        ]
        # Place human manager at index 42 with distinct contract details
        staff_rows[42] = self._make_staff(
            99042,
            "Alex Boss",
            role="Manager",
            wage=35000,
            expires=datetime.date(2029, 6, 30),
        )
        save = types.SimpleNamespace(staff=lambda: _ScopedTable(staff_rows), nations=lambda: [])
        mapper._STATE.update(
            {
                "save": save,
                "club_uid": 100,
                "manager_staff_uid": 99042,
                "game_date": datetime.date(2026, 6, 30),
                "meta": {"clubName": "Big FC", "managerName": "Alex Boss"},
                "governance": {"managerContract": {}, "binaryProbedFields": []},
                "warnings": [],
            }
        )

        with mock.patch.object(mapper, "_extract_club_staff_fast", return_value=staff_rows):
            payload = json.loads(mapper.step_3_2_staff())

        self.assertEqual(payload["staff"], 40)
        self.assertFalse(payload["timedOut"])
        self.assertIsNone(payload["warning"])
        self.assertEqual(len(mapper._STATE["staff_out"]), 40)
        uids = [s["uid"] for s in mapper._STATE["staff_out"]]
        self.assertIn(99042, uids)

        mc = mapper._STATE["governance"]["managerContract"]
        self.assertTrue(mc["available"])
        self.assertEqual(mc["staffUid"], 99042)
        self.assertEqual(mc["wagePw"], 35000)
        self.assertEqual(mc["expires"], "30/06/2029")
        self.assertEqual(mc["contractExpiryMonths"], 36)
        self.assertIn("staff.manager_contract", mapper._STATE["governance"]["binaryProbedFields"])

    def test_step_3_2_staff_45_staff_club_manager_at_index_42_fallback_stream(self) -> None:
        # Test fallback _open_table_stream path with manager matched by managerName and by role
        for mode in ("by_name", "by_role"):
            staff_rows = [
                self._make_staff(2000 + i, f"Analyst {i}", role="Scout", wage=1200)
                for i in range(45)
            ]
            staff_rows[42] = self._make_staff(
                88042,
                "Jordan Gaffer" if mode == "by_name" else "Unlisted Boss",
                role="Coach" if mode == "by_name" else "Manager",
                wage=28000,
                expires=datetime.date(2028, 6, 30),
            )
            save = types.SimpleNamespace(
                staff=lambda rows=staff_rows: _ScopedTable(rows),
                nations=lambda: [],
            )
            mapper._STATE.update(
                {
                    "save": save,
                    "club_uid": 100,
                    "manager_staff_uid": None,
                    "game_date": datetime.date(2026, 6, 30),
                    "meta": {
                        "clubName": "Big FC",
                        "managerName": "Jordan Gaffer" if mode == "by_name" else "Manager",
                    },
                    "governance": {"managerContract": {}, "binaryProbedFields": []},
                    "warnings": [],
                }
            )

            with mock.patch.object(mapper, "_extract_club_staff_fast", return_value=None):
                payload = json.loads(mapper.step_3_2_staff())

            self.assertEqual(payload["staff"], 40, msg=mode)
            self.assertFalse(payload["timedOut"], msg=mode)
            self.assertEqual(len(mapper._STATE["staff_out"]), 40, msg=mode)
            self.assertIn(88042, [s["uid"] for s in mapper._STATE["staff_out"]], msg=mode)

            mc = mapper._STATE["governance"]["managerContract"]
            self.assertTrue(mc["available"], msg=mode)
            self.assertEqual(mc["staffUid"], 88042, msg=mode)
            self.assertEqual(mc["wagePw"], 28000, msg=mode)
            self.assertEqual(mc["expires"], "30/06/2028", msg=mode)
            self.assertEqual(mc["contractExpiryMonths"], 24, msg=mode)


if __name__ == "__main__":
    unittest.main()
