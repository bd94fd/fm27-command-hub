"""Deterministic, wheel-independent unit tests for 4 low-coverage decoding helpers
in `public/fm-save-mapper.py` (Roadmap: R584).

Covers:
1. `step_3_2_staff`
2. `_resolve_staff_role_label` (nested inside `step_3_2_staff`)
3. `_extract_club_scoped_capped`
4. `_decode_tactic_slot_position`

Restores `mapper._STATE` around every test and never leaks stub `fmsave` modules
into `sys.modules`.
"""

from __future__ import annotations

import contextlib
import enum
import importlib.util
import json
import os
import sys
import types
import unittest
from datetime import date
from typing import Any
from unittest import mock

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
MAPPER_PATH = os.path.join(REPO_ROOT, "public", "fm-save-mapper.py")


@contextlib.contextmanager
def _scoped_fmsave_if_missing() -> Any:
    """Provide a minimal `fmsave` module only during mapper import when the wheel is absent."""
    if "fmsave" in sys.modules:
        yield
        return
    try:
        import fmsave  # noqa: F401
        yield
        return
    except Exception:
        pass
    stub = types.ModuleType("fmsave")
    stub.__version__ = "0.20.0"
    stub.open = lambda *_a, **_kw: None  # type: ignore[attr-defined]
    sys.modules["fmsave"] = stub
    try:
        yield
    finally:
        if sys.modules.get("fmsave") is stub:
            sys.modules.pop("fmsave", None)


def _load_mapper() -> types.ModuleType:
    with _scoped_fmsave_if_missing():
        spec = importlib.util.spec_from_file_location("_fm_save_mapper_r584_test", MAPPER_PATH)
        assert spec is not None and spec.loader is not None
        module = importlib.util.module_from_spec(spec)
        sys.modules["_fm_save_mapper_r584_test"] = module
        spec.loader.exec_module(module)
        return module


mapper = _load_mapper()


class _MapperStateMixin(unittest.TestCase):
    def setUp(self) -> None:
        self._saved_state = dict(mapper._STATE)
        mapper.step_close()

    def tearDown(self) -> None:
        mapper._STATE.clear()
        mapper._STATE.update(self._saved_state)


class _ScopedTable:
    """Duck-typed fmsave table supporting `.where(club_uid=...)` and full iteration."""

    def __init__(
        self,
        rows: list[Any],
        *,
        where_rows: list[Any] | None = None,
        fail_primary_iter: bool = False,
        fail_fallback_iter: bool = False,
    ) -> None:
        self._rows = rows
        self._where_rows = where_rows
        self._fail_primary_iter = fail_primary_iter
        self._fail_fallback_iter = fail_fallback_iter

    def where(self, **_kw: Any) -> Any:
        rows = self._where_rows if self._where_rows is not None else self._rows
        fail = self._fail_primary_iter

        def _gen() -> Any:
            if fail:
                raise RuntimeError("primary stream failure")
            yield from rows

        return _gen()

    def __iter__(self) -> Any:
        if self._fail_fallback_iter:
            raise RuntimeError("fallback stream failure")
        return iter(self._rows)


class _ScaleAttrs:
    def __init__(self, scaled: Any = None, *, fail: bool = False) -> None:
        self._scaled = scaled
        self._fail = fail
        self.defending = 8
        self.attacking = 9
        self.tactical = 10
        self.judging_player_ability = 11
        self.judging_player_potential = 12

    def to_display_scale(self) -> Any:
        if self._fail:
            raise ValueError("cannot scale")
        return self._scaled


class TestStep32StaffAndRoleLabel(_MapperStateMixin):
    def _make_staff(
        self,
        uid: int,
        name: str | None,
        *,
        club_uid: int = 100,
        role: Any = None,
        job: Any = None,
        job_code: int | None = None,
        unknown: dict[str, Any] | None = None,
        team_slot: int | None = None,
        age: int = 42,
        wage: int | None = 5000,
        expires: date | None = date(2028, 6, 30),
        attributes: Any = None,
    ) -> Any:
        return types.SimpleNamespace(
            uid=uid,
            name=name,
            club_uid=club_uid,
            role=role,
            job=job,
            job_code=job_code,
            unknown=unknown,
            team_slot=team_slot,
            age=age,
            nationality="England",
            wage=wage,
            contract_end=expires,
            attributes=attributes,
        )

    def test_role_label_remapping_job_codes_empty_manager_name_and_scaling(self) -> None:
        scaled_obj = types.SimpleNamespace(
            defending=17,
            attacking=16,
            tactical=18,
            judging_player_ability=15,
            judging_player_potential=14,
            fitness=13,
            goalkeeping=12,
            mental=14,
            possession=15,
            set_pieces=11,
            technical=16,
            working_with_youngsters=14,
            adaptability=13,
            authority=12,
            determination=17,
            judging_staff_ability=11,
            people_management=15,
            motivating=16,
            negotiating=10,
            physiotherapy=8,
            sports_science=9,
            tactical_knowledge=17,
            analysing_data=12,
        )
        rows = [
            # Non-club staff skipped immediately
            self._make_staff(999, "Other Club Coach", club_uid=999, role="Coach"),
            # Non-human with empty name skipped
            self._make_staff(998, "   ", club_uid=100, role="Coach"),
            # Human manager with empty name & unknown role -> recovered name + "Manager"
            self._make_staff(
                1,
                "",
                role=types.SimpleNamespace(label="Unknown"),
                wage=25000,
                expires=date(2028, 6, 30),
                attributes=_ScaleAttrs(scaled=scaled_obj),
            ),
            # Non-human managers with team_slot 1, 2, 3, None
            self._make_staff(2, "Res Boss", role="Manager", team_slot=1, attributes=_ScaleAttrs(fail=True)),
            self._make_staff(3, "U21 Boss", role="Manager", team_slot=2),
            self._make_staff(4, "U18 Boss", role="Manager", team_slot=3),
            self._make_staff(5, "Youth Boss", role="Manager", team_slot=None),
            # FM27_STAFF_JOB_CODE_LABELS fallbacks via .code, .raw, .job_code, .unknown
            self._make_staff(6, "SP Coach", role=types.SimpleNamespace(label="Unknown", code=22)),
            self._make_staff(7, "Fit Coach", role=types.SimpleNamespace(label="None", raw=26)),
            self._make_staff(8, "Chief Doc", role=None, job_code=38),
            self._make_staff(9, "Loan Mgr", role=None, unknown={"job_code": 86}),
            self._make_staff(10, "Unknown Role", role=None, unknown={"role_code": 9999}),
            # Normal labelled role
            self._make_staff(11, "Asst Mgr", role="Assistant Manager"),
        ]
        save = types.SimpleNamespace(
            staff=lambda: _ScopedTable(rows),
            nations=lambda: [],
        )
        mapper._STATE.update(
            {
                "save": save,
                "club_uid": 100,
                "manager_staff_uid": 1,
                "game_date": date(2026, 6, 30),
                "meta": {"clubName": "AFC Test", "managerName": "Alex Boss"},
                "governance": {"managerContract": {}, "binaryProbedFields": []},
                "warnings": [],
            }
        )

        with mock.patch.object(mapper, "_extract_club_staff_fast", return_value=rows):
            payload = json.loads(mapper.step_3_2_staff())

        self.assertEqual(payload["staff"], 11)
        self.assertFalse(payload["timedOut"])
        by_uid = {r["uid"]: r for r in mapper._STATE["staff_out"]}
        self.assertEqual(by_uid[1]["name"], "Alex Boss")
        self.assertEqual(by_uid[1]["role"], "Manager")
        self.assertEqual(by_uid[1]["coachingDefending"], 17)
        self.assertEqual(by_uid[2]["role"], "Reserve Manager")
        self.assertEqual(by_uid[2]["coachingDefending"], 8)  # fallback when to_display_scale raises
        self.assertEqual(by_uid[3]["role"], "U21 Manager")
        self.assertEqual(by_uid[4]["role"], "U18 Manager")
        self.assertEqual(by_uid[5]["role"], "Reserve / Youth Manager")
        self.assertEqual(by_uid[6]["role"], "Set Piece Coach")
        self.assertEqual(by_uid[7]["role"], "Fitness Coach")
        self.assertEqual(by_uid[8]["role"], "Chief Doctor")
        self.assertEqual(by_uid[9]["role"], "Loan Manager")
        self.assertIsNone(by_uid[10]["role"])
        self.assertEqual(by_uid[11]["role"], "Assistant Manager")

        # Governance managerContract enriched from human manager
        mc = mapper._STATE["governance"]["managerContract"]
        self.assertTrue(mc["available"])
        self.assertEqual(mc["staffUid"], 1)
        self.assertEqual(mc["wagePw"], 25000)
        self.assertEqual(mc["expires"], "30/06/2028")
        self.assertEqual(mc["contractExpiryMonths"], 24)
        self.assertIn("staff.manager_contract", mapper._STATE["governance"]["binaryProbedFields"])

    def test_scoped_stream_fallbacks_non_players_cap_timeout_and_outer_error(self) -> None:
        # 1. Scoped stream empty -> falls back to full table via non_players method,
        #    plus managerContract matched by managerName and by role
        fb_rows = [
            self._make_staff(20, "Pat Head", role="Head Coach", wage=12000, expires=date(2027, 6, 30)),
        ]
        save_empty_scoped = types.SimpleNamespace(
            non_players=lambda: _ScopedTable(fb_rows, where_rows=[]),
            nations=lambda: [],
        )
        mapper._STATE.update(
            {
                "save": save_empty_scoped,
                "club_uid": 100,
                "manager_staff_uid": None,
                "game_date": date(2026, 6, 30),
                "meta": {"clubName": "AFC Test", "managerName": "Other Name"},
                "governance": {"managerContract": {}},
                "warnings": [],
            }
        )
        with mock.patch.object(mapper, "_extract_club_staff_fast", return_value=None):
            payload = json.loads(mapper.step_3_2_staff())
        self.assertEqual(payload["staff"], 1)
        self.assertEqual(mapper._STATE["governance"]["managerContract"]["staffUid"], 20)

        # 2. Primary scan raises -> falls back to fallback_table; 40-staff cap enforced;
        #    managerContract matched by managerName
        many_rows = [
            self._make_staff(100 + i, "Named Boss" if i == 0 else f"Coach {i}", role="Coach")
            for i in range(45)
        ]
        save_primary_fail = types.SimpleNamespace(
            staff=lambda: _ScopedTable(many_rows, fail_primary_iter=True),
            nations=lambda: [],
        )
        mapper._STATE.update(
            {
                "save": save_primary_fail,
                "club_uid": 100,
                "manager_staff_uid": None,
                "meta": {"clubName": "AFC Test", "managerName": "Named Boss"},
                "governance": {"managerContract": {}},
                "warnings": [],
            }
        )
        with mock.patch.object(mapper, "_extract_club_staff_fast", return_value=None):
            payload = json.loads(mapper.step_3_2_staff())
        self.assertEqual(payload["staff"], 40)
        self.assertEqual(mapper._STATE["governance"]["managerContract"]["staffUid"], 100)

        # 3. Budget timeout warning when seen == 256 and elapsed >= STAFF_BUDGET_SEC
        many_other_club = [
            self._make_staff(i, f"Other {i}", club_uid=999, role="Coach") for i in range(260)
        ]
        save_timeout = types.SimpleNamespace(staff=lambda: many_other_club, nations=lambda: [])
        mapper._STATE.update(
            {
                "save": save_timeout,
                "club_uid": 100,
                "meta": {"clubName": "AFC Test"},
                "warnings": [],
            }
        )
        with (
            mock.patch.object(mapper, "_extract_club_staff_fast", return_value=many_other_club),
            mock.patch.object(mapper, "STAFF_BUDGET_SEC", 0.0),
        ):
            payload = json.loads(mapper.step_3_2_staff())
        self.assertTrue(payload["timedOut"])
        self.assertIn("budget reached", payload["warning"])
        self.assertTrue(any("budget reached" in w for w in mapper._STATE["warnings"]))

        # 4. Outer exception records warning cleanly
        mapper._STATE.update(
            {
                "save": types.SimpleNamespace(staff=lambda: [], nations=lambda: []),
                "club_uid": 100,
                "meta": {"clubName": "AFC Test"},
                "warnings": [],
            }
        )
        with mock.patch.object(mapper, "_extract_club_staff_fast", side_effect=RuntimeError("boom")):
            payload = json.loads(mapper.step_3_2_staff())
        self.assertEqual(payload["warning"], "staff: RuntimeError")


class TestExtractClubScopedCapped(_MapperStateMixin):
    def test_none_dict_and_scalar_streams(self) -> None:
        save_none = types.SimpleNamespace()
        self.assertEqual(mapper._extract_club_scoped_capped(save_none, 100, "missing", []), [])

        save_dict = types.SimpleNamespace(board=lambda: {"confidence": "B+"})
        self.assertEqual(
            mapper._extract_club_scoped_capped(save_dict, 100, "board", {}),
            {"confidence": "B+"},
        )

        save_scalar = types.SimpleNamespace(tag=lambda: "club-tag")
        self.assertEqual(
            mapper._extract_club_scoped_capped(save_scalar, 100, "tag", None),
            "club-tag",
        )

        save_int = types.SimpleNamespace(num=lambda: 42)
        self.assertEqual(mapper._extract_club_scoped_capped(save_int, 100, "num", 0), 42)

    def test_club_filtering_caps_and_dict_vs_list_returns(self) -> None:
        # List mode: filters out club_uid != 100 and caps at 25 items
        rows = [
            types.SimpleNamespace(club_uid=999, idx=-1),
            *[types.SimpleNamespace(club_uid=100, idx=i) for i in range(30)],
        ]
        save = types.SimpleNamespace(items=lambda: rows)
        res = mapper._extract_club_scoped_capped(save, 100, "items", [], filter_by_club=True)
        self.assertEqual(len(res), 25)
        self.assertEqual(res[0]["idx"], 0)

        # Dict mode with filter_by_club=True caps at 1 item and unwraps dict
        res_dict = mapper._extract_club_scoped_capped(save, 100, "items", {}, filter_by_club=True)
        self.assertEqual(res_dict["idx"], 0)

        # Dict mode where item is non-dict wraps in {"items": [...]}
        save_scalar_rows = types.SimpleNamespace(vals=lambda: ["only-one"])
        res_wrapped = mapper._extract_club_scoped_capped(save_scalar_rows, 100, "vals", {}, filter_by_club=True)
        self.assertEqual(res_wrapped, {"items": ["only-one"]})

        # Dict mode with no matching items returns default_val
        save_other = types.SimpleNamespace(vals=lambda: [types.SimpleNamespace(club_uid=999)])
        self.assertEqual(
            mapper._extract_club_scoped_capped(save_other, 100, "vals", {"empty": True}, filter_by_club=True),
            {"empty": True},
        )

    def test_2000_row_empty_cap_fallbacks_and_timeout(self) -> None:
        # 1. 2000-row empty-scan cap stops before scanning the 2005th matching row
        rows_2005 = [types.SimpleNamespace(club_uid=999, i=i) for i in range(2004)] + [
            types.SimpleNamespace(club_uid=100, i=2004)
        ]
        save_2000 = types.SimpleNamespace(ops=lambda: rows_2005)
        self.assertEqual(mapper._extract_club_scoped_capped(save_2000, 100, "ops", []), [])

        # 2. Primary scan raises -> fallback_table succeeds
        fb_item = [types.SimpleNamespace(club_uid=100, ok=True)]
        save_fb = types.SimpleNamespace(ops=lambda: _ScopedTable(fb_item, fail_primary_iter=True))
        res_fb = mapper._extract_club_scoped_capped(save_fb, 100, "ops", [])
        self.assertEqual(len(res_fb), 1)
        self.assertTrue(res_fb[0]["ok"])

        # 3. Primary scan raises AND fallback_table raises -> warning + default_val
        mapper._STATE["warnings"] = []
        save_both_fail = types.SimpleNamespace(
            ops=lambda: _ScopedTable(fb_item, fail_primary_iter=True, fail_fallback_iter=True)
        )
        self.assertEqual(mapper._extract_club_scoped_capped(save_both_fail, 100, "ops", ["def"]), ["def"])
        self.assertTrue(any("ops_fallback_scan" in w for w in mapper._STATE["warnings"]))

        # 4. Primary scan raises with NO fallback_table -> default_val
        def _bad_gen() -> Any:
            raise RuntimeError("boom")
            yield  # pragma: no cover

        save_no_fb = types.SimpleNamespace(ops=lambda: _bad_gen())
        self.assertEqual(mapper._extract_club_scoped_capped(save_no_fb, 100, "ops", ["def"]), ["def"])

        # 5. Scoped stream empty -> falls back to fallback_table (both success and error)
        save_empty_scoped = types.SimpleNamespace(ops=lambda: _ScopedTable(fb_item, where_rows=[]))
        res_scoped_fb = mapper._extract_club_scoped_capped(save_empty_scoped, 100, "ops", [])
        self.assertEqual(len(res_scoped_fb), 1)

        mapper._STATE["warnings"] = []
        save_empty_scoped_err = types.SimpleNamespace(
            ops=lambda: _ScopedTable(fb_item, where_rows=[], fail_fallback_iter=True)
        )
        self.assertEqual(mapper._extract_club_scoped_capped(save_empty_scoped_err, 100, "ops", []), [])
        self.assertTrue(any("ops_fallback_scan" in w for w in mapper._STATE["warnings"]))

        # 6. Budget timeout warning when seen == 128 and budget == 0.0
        mapper._STATE["warnings"] = []
        rows_140 = [types.SimpleNamespace(club_uid=999, i=i) for i in range(140)]
        save_timeout = types.SimpleNamespace(ops=lambda: rows_140)
        with mock.patch.object(mapper, "CLUB_OPS_TABLE_BUDGET_SEC", 0.0):
            mapper._extract_club_scoped_capped(save_timeout, 100, "ops", [])
        self.assertTrue(any("ops: 0s budget reached" in w for w in mapper._STATE["warnings"]))


class TestDecodeTacticSlotPosition(unittest.TestCase):
    def test_empty_and_invalid_inputs(self) -> None:
        self.assertIsNone(mapper._decode_tactic_slot_position(None))
        self.assertIsNone(mapper._decode_tactic_slot_position(()))
        self.assertIsNone(mapper._decode_tactic_slot_position([]))
        self.assertIsNone(mapper._decode_tactic_slot_position("DC"))
        self.assertIsNone(mapper._decode_tactic_slot_position(123))

    def test_all_standard_positions_and_lateral_bitmasks(self) -> None:
        class _Pos(enum.Enum):
            GOALKEEPER = 1
            DEFENDER_RIGHT = 2
            DEFENDER_LEFT = 3
            DEFENDER_CENTRE = 4
            WING_BACK_RIGHT = 5
            WING_BACK_LEFT = 6
            DEFENSIVE_MIDFIELDER = 7
            MIDFIELDER_RIGHT = 8
            MIDFIELDER_LEFT = 9
            MIDFIELDER_CENTRE = 10
            ATTACKING_MIDFIELDER_RIGHT = 11
            ATTACKING_MIDFIELDER_LEFT = 12
            ATTACKING_MIDFIELDER_CENTRE = 13
            STRIKER_CENTRE = 14

        def _coded(p: _Pos) -> tuple[Any, ...]:
            return (types.SimpleNamespace(label=p),)

        cases = [
            (_Pos.GOALKEEPER, 0, "GK"),
            (_Pos.DEFENDER_RIGHT, 0, "DR"),
            (_Pos.DEFENDER_LEFT, 0, "DL"),
            (_Pos.DEFENDER_CENTRE, 0, "DC"),
            (_Pos.DEFENDER_CENTRE, 0x200000, "DCR"),
            (_Pos.DEFENDER_CENTRE, 0x100000, "DCL"),
            (_Pos.WING_BACK_RIGHT, 0, "WBR"),
            (_Pos.WING_BACK_LEFT, 0, "WBL"),
            (_Pos.DEFENSIVE_MIDFIELDER, 0, "DM"),
            (_Pos.DEFENSIVE_MIDFIELDER, 0x200000, "DMR"),
            (_Pos.DEFENSIVE_MIDFIELDER, 0x100000, "DML"),
            (_Pos.MIDFIELDER_RIGHT, 0, "MR"),
            (_Pos.MIDFIELDER_LEFT, 0, "ML"),
            (_Pos.MIDFIELDER_CENTRE, 0, "MC"),
            (_Pos.MIDFIELDER_CENTRE, 0x200000, "MCR"),
            (_Pos.MIDFIELDER_CENTRE, 0x100000, "MCL"),
            (_Pos.ATTACKING_MIDFIELDER_RIGHT, 0, "AMR"),
            (_Pos.ATTACKING_MIDFIELDER_LEFT, 0, "AML"),
            (_Pos.ATTACKING_MIDFIELDER_CENTRE, 0, "AMC"),
            (_Pos.ATTACKING_MIDFIELDER_CENTRE, 0x200000, "AMCR"),
            (_Pos.ATTACKING_MIDFIELDER_CENTRE, 0x100000, "AMCL"),
            (_Pos.STRIKER_CENTRE, 0, "STC"),
            (_Pos.STRIKER_CENTRE, 0x200000, "STCR"),
            (_Pos.STRIKER_CENTRE, 0x100000, "STCL"),
        ]
        for pos_enum, mask, expected in cases:
            with self.subTest(pos=pos_enum.name, mask=hex(mask)):
                self.assertEqual(mapper._decode_tactic_slot_position(_coded(pos_enum), mask), expected)

        # Fallback to _label for unrecognized position token
        custom = types.SimpleNamespace(label="Libero")
        self.assertEqual(mapper._decode_tactic_slot_position((custom,), 0), "Libero")


class TestPerFunctionCoverageRunner(unittest.TestCase):
    def test_ast_ranges_and_floor_computation(self) -> None:
        runner_path = os.path.join(REPO_ROOT, "scripts", "run-python-tests.py")
        spec = importlib.util.spec_from_file_location("_run_python_tests_r584_check", runner_path)
        assert spec is not None and spec.loader is not None
        runner_mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(runner_mod)

        # Every tracked critical function must exist in its target file's AST
        for rel, func_floors in runner_mod.CRITICAL_FUNCTION_FLOORS.items():
            abs_path = os.path.join(REPO_ROOT, rel)
            ranges = runner_mod.collect_function_line_ranges(abs_path)
            exec_lines = runner_mod.collect_executable_lines(abs_path)
            stats, missing = runner_mod.compute_function_coverage(
                exec_lines, set(), ranges, func_floors
            )
            self.assertEqual(missing, [], f"Missing tracked functions in {rel}: {missing}")
            self.assertEqual(len(stats), len(func_floors))
            for func_name, covered, total, pct, floor in stats:
                self.assertEqual(covered, 0)
                self.assertGreater(total, 0, f"{rel}:{func_name} should have executable lines")
                self.assertEqual(pct, 0.0)
                self.assertGreaterEqual(floor, 70.0)

        # Verify missing function detection
        _, missing_check = runner_mod.compute_function_coverage(
            {1, 2}, {1}, {"real_fn": (1, 2)}, {"nonexistent_fn": 75.0}
        )
        self.assertEqual(missing_check, ["nonexistent_fn"])


if __name__ == "__main__":
    unittest.main()
