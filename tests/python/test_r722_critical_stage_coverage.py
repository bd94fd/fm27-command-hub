"""Deterministic, wheel-independent unit tests for 8 critical save-decoding stages
in `public/fm-save-mapper.py` and `public/fm_fmsave_adapter.py` (Roadmap: R722).

Covers:
1. `step_players` (fallback scans, position ratings, direct injuries, Stage 4 cache warmup, loans_out)
2. `_safe_call` (warning sanitization, ReaderCheckError/GateCheckError retries, FM27 tactics dedup)
3. `_extract_contract_details` (clauses, extensions, landmark & per-match bonuses, loan contribution)
4. `_extract_typed_team_training` (4-week calendar windowing, schedule dedup, coach assignments, errors)
5. `_extract_squad_planner` (slot position codes, UID name lookup, empty UID skip, errors)
6. `_extract_next_opponent_scout` (bounded injuries/suspensions scans, budget truncation, 12-cap, errors)
7. `_build_current_payload` (tactic instruction counts, governance & coach name enrichment)
8. `read_squad_cache_metadata` (populated caches, None omitted selectors, missing cached_value)

Restores `mapper._STATE` around every test and uses scoped `sys.modules` patching so
wheel-backed CI contract tests (`FM27_REQUIRE_FMSAVE=1`) never observe leaked stubs.
"""

from __future__ import annotations

import contextlib
import dataclasses
import importlib.util
import json
import os
import sys
import types
import unittest
import warnings
from datetime import date, timedelta
from types import SimpleNamespace
from typing import Any
from unittest import mock

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
MAPPER_PATH = os.path.join(REPO_ROOT, "public", "fm-save-mapper.py")
ADAPTER_PATH = os.path.join(REPO_ROOT, "public", "fm_fmsave_adapter.py")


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
    stub.__version__ = "0.22.0"
    stub.open = lambda *_a, **_kw: None  # type: ignore[attr-defined]
    sys.modules["fmsave"] = stub
    try:
        yield
    finally:
        if sys.modules.get("fmsave") is stub:
            sys.modules.pop("fmsave", None)


@contextlib.contextmanager
def _patch_fmsave_modules(stubs: dict[str, types.ModuleType]) -> Any:
    """Temporarily replace all `fmsave` / `fmsave.*` keys in `sys.modules`."""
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


def _load_mapper() -> types.ModuleType:
    with _scoped_fmsave_if_missing():
        spec = importlib.util.spec_from_file_location("_fm_save_mapper_r722_test", MAPPER_PATH)
        assert spec is not None and spec.loader is not None
        module = importlib.util.module_from_spec(spec)
        sys.modules["_fm_save_mapper_r722_test"] = module
        spec.loader.exec_module(module)
        return module


def _load_adapter() -> types.ModuleType:
    spec = importlib.util.spec_from_file_location("_fm_fmsave_adapter_r722_test", ADAPTER_PATH)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules["_fm_fmsave_adapter_r722_test"] = module
    spec.loader.exec_module(module)
    return module


mapper = _load_mapper()
adapter = _load_adapter()


class _MapperStateMixin(unittest.TestCase):
    def setUp(self) -> None:
        self._saved_state = dict(mapper._STATE)
        mapper.step_close()

    def tearDown(self) -> None:
        mapper._STATE.clear()
        mapper._STATE.update(self._saved_state)


class _PlayerTable:
    """Duck-typed save.players() table supporting .where(), iteration, and __len__."""

    def __init__(
        self,
        rows: list[Any],
        *,
        where_rows: list[Any] | None = None,
        fail_where: bool = False,
        fail_iter: bool = False,
    ) -> None:
        self._rows = rows
        self._where_rows = where_rows
        self._fail_where = fail_where
        self._fail_iter = fail_iter

    def where(self, **_kwargs: Any) -> list[Any]:
        if self._fail_where:
            raise RuntimeError("where failed")
        return list(self._where_rows) if self._where_rows is not None else []

    def __iter__(self) -> Any:
        if self._fail_iter:
            raise RuntimeError("iter failed")
        return iter(self._rows)

    def __len__(self) -> int:
        return len(self._rows)


class _BadPositions:
    """Raises AttributeError when positions attributes are inspected."""

    def __getattr__(self, _name: str) -> Any:
        raise AttributeError("corrupt position map")


class _MappingLikeSelectors:
    """Non-dict selector lookup implementing .get(uid)."""

    def __init__(self, data: dict[int, int]) -> None:
        self._data = data

    def get(self, key: int, default: Any = None) -> Any:
        return self._data.get(key, default)


@dataclasses.dataclass
class _StubSeasonPlayer:
    uid: int
    name: str | None
    team_id: int | None
    goalkeeper: bool


class TestSafeCallR722(_MapperStateMixin):
    def test_safe_call_warning_sanitization_and_default_on_none(self) -> None:
        def _emit_warning() -> None:
            warnings.warn("decoded field note with CA=145 PA=160", UserWarning)
            return None

        res = mapper._safe_call(_emit_warning, label="players", default=["fallback"])
        self.assertEqual(res, ["fallback"])
        self.assertTrue(any(w.startswith("players:") for w in mapper._STATE["warnings"]))

    def test_safe_call_reader_check_error_non_strict_retry_succeeds_and_fails(self) -> None:
        class ReaderCheckError(Exception):
            pass

        class GateCheckError(Exception):
            pass

        calls = {"count": 0}

        def _flaky_reader(strict: bool = True) -> list[str]:
            calls["count"] += 1
            if calls["count"] == 1:
                raise ReaderCheckError("strict schema check failed")
            warnings.warn("non-strict fallback warning", UserWarning)
            return ["ok"]

        self.assertEqual(mapper._safe_call(_flaky_reader, label="contracts", default=[]), ["ok"])
        self.assertEqual(calls["count"], 2)
        self.assertTrue(any("contracts:" in w for w in mapper._STATE["warnings"]))

        def _always_fails(strict: bool = True) -> list[str]:
            raise GateCheckError("gate check failed")

        self.assertEqual(mapper._safe_call(_always_fails, label="finances", default=[]), [])
        self.assertTrue(any("retry failed" in w for w in mapper._STATE["warnings"]))
        self.assertTrue(any("Section 'finances' unavailable" in w for w in mapper._STATE["warnings"]))

    def test_safe_call_fm27_tactics_warning_deduplication(self) -> None:
        class ReaderCheckError(Exception):
            pass

        def _broken_tactics() -> list[Any]:
            raise ReaderCheckError("unsupported tactics layout")

        self.assertEqual(mapper._safe_call(_broken_tactics, label="tactics", default=[]), [])
        self.assertEqual(mapper._safe_call(_broken_tactics, label="set_pieces", default={}), {})
        tactics_notes = [w for w in mapper._STATE["warnings"] if "FM27 27.1 tactics/set-pieces" in w]
        self.assertEqual(len(tactics_notes), 1)
        self.assertTrue(mapper._STATE.get("tactics_man_note_recorded"))


class TestExtractContractDetailsR722(_MapperStateMixin):
    def test_extract_contract_details_all_clauses_bonuses_and_clamps(self) -> None:
        clauses = [
            SimpleNamespace(clause_type="league_appearance_extension_avoid_relegation", parameter=15),
            SimpleNamespace(clause_type="salary_after_league_appearances", amount=15000, parameter=20),
            SimpleNamespace(clause_type="salary_after_international_caps", amount=18000, parameter=5),
            SimpleNamespace(clause_type="yearly_salary_rise", parameter=10),
            SimpleNamespace(clause_type="sell_on_fee", parameter=15),
            SimpleNamespace(clause_type="relegation_salary_drop", parameter=25),
            SimpleNamespace(clause_type="optional_extension", parameter=2),
            SimpleNamespace(clause_type="combined_goals_assists_landmark", amount=250000, parameter=20),
            SimpleNamespace(clause_type="assist_landmark", amount=100000, parameter=10),
            SimpleNamespace(clause_type="goal_landmark", amount=150000, parameter=15),
            SimpleNamespace(clause_type="international_cap_bonus", amount=50000, parameter=10),
            SimpleNamespace(clause_type="unused_sub_fee", amount=1200),
            SimpleNamespace(clause_type="clean_sheet_bonus", amount=2500),
            SimpleNamespace(clause_type="goal_bonus", amount=3000),
            SimpleNamespace(clause_type="assist_bonus", amount=2000),
            SimpleNamespace(clause_type="appearance_fee", amount=4000),
            SimpleNamespace(clause_type="loyalty_bonus_unclassified", amount=9999),
            SimpleNamespace(clause_type="minimum_fee_release", amount=50000000),
            # Extra clauses to hit the 12-entry cap in _add_other_clause
            SimpleNamespace(clause_type="salary_after_international_caps", amount=21000, parameter=10),
            SimpleNamespace(clause_type="salary_after_international_caps", amount=22000, parameter=15),
            SimpleNamespace(clause_type="salary_after_international_caps", amount=23000, parameter=20),
            SimpleNamespace(clause_type="salary_after_international_caps", amount=24000, parameter=25),
            SimpleNamespace(clause_type="salary_after_international_caps", amount=25000, parameter=30),
        ]
        contract = SimpleNamespace(
            playing_time="Star Player",
            optional_extension_years=-3,
            clauses=clauses,
            loan_wage_contribution_pct=150,
        )
        details = mapper._extract_contract_details(contract)
        self.assertEqual(details["promisedPlayingTime"], "Star Player")
        self.assertEqual(details["optionalExtensionYears"], 2)
        self.assertEqual(details["loanWageContributionPct"], 100)
        self.assertEqual(len(details["otherClauses"]), 12)
        categories = {c["category"] for c in details["otherClauses"]}
        self.assertTrue({"extension", "wage_rise", "sell_on", "wage_drop", "landmark_bonus"} <= categories)
        self.assertEqual(details["bonuses"]["appearanceFee"], 4000)
        self.assertEqual(details["bonuses"]["unusedSubFee"], 1200)
        self.assertEqual(details["bonuses"]["cleanSheetBonus"], 2500)
        self.assertEqual(details["bonuses"]["assistBonus"], 2000)
        self.assertEqual(details["bonuses"]["goalBonus"], 3000)
        self.assertEqual(details["releaseClauses"][0]["amount"], 50000000)

    def test_extract_contract_details_direct_bonus_attributes_fallback(self) -> None:
        contract = SimpleNamespace(
            clauses=[],
            appearance_fee=1500,
            goal_bonus=2500,
            assist_bonus=1200,
            clean_sheet_bonus=1800,
            unused_sub_fee=500,
            loan_wage_contribution_pct=-10,
        )
        details = mapper._extract_contract_details(contract)
        self.assertEqual(details["bonuses"], {
            "appearanceFee": 1500,
            "goalBonus": 2500,
            "assistBonus": 1200,
            "cleanSheetBonus": 1800,
            "unusedSubFee": 500,
        })
        self.assertEqual(details["loanWageContributionPct"], 0)

    def test_extract_contract_details_landmark_bonuses_do_not_populate_goal_bonus(self) -> None:
        # R858: seasonal goal landmark and combined G+A landmark clauses must write only to
        # otherClauses (category='landmark_bonus') and leave bonuses empty when no per-goal bonus exists.
        goal_landmark_contract = SimpleNamespace(
            clauses=[
                SimpleNamespace(
                    clause_type="SEASONAL_LANDMARK_GOAL_BONUS",
                    amount=500000,
                    parameter=20,
                )
            ]
        )
        goal_details = mapper._extract_contract_details(goal_landmark_contract)
        self.assertEqual(goal_details["bonuses"], {})
        self.assertEqual(
            goal_details["otherClauses"],
            [
                {
                    "category": "landmark_bonus",
                    "label": "Seasonal Goal Landmark Bonus",
                    "amount": 500000,
                    "triggerCount": 20,
                }
            ],
        )

        combined_landmark_contract = SimpleNamespace(
            clauses=[
                SimpleNamespace(
                    clause_type="SEASONAL_LANDMARK_COMBINED_GOALS_AND_ASSISTS",
                    amount=750000,
                    parameter=25,
                )
            ]
        )
        combined_details = mapper._extract_contract_details(combined_landmark_contract)
        self.assertEqual(combined_details["bonuses"], {})
        self.assertEqual(
            combined_details["otherClauses"],
            [
                {
                    "category": "landmark_bonus",
                    "label": "Goals + Assists Landmark Bonus",
                    "amount": 750000,
                    "triggerCount": 25,
                }
            ],
        )

        # Genuine per-goal bonus clause or direct goal_bonus attribute still populates bonuses['goalBonus']
        with_per_goal_clause = SimpleNamespace(
            clauses=[
                SimpleNamespace(
                    clause_type="SEASONAL_LANDMARK_GOAL_BONUS",
                    amount=500000,
                    parameter=20,
                ),
                SimpleNamespace(clause_type="goal_bonus", amount=3500),
            ]
        )
        clause_details = mapper._extract_contract_details(with_per_goal_clause)
        self.assertEqual(clause_details["bonuses"], {"goalBonus": 3500})
        self.assertEqual(len(clause_details["otherClauses"]), 1)

        with_direct_attr = SimpleNamespace(
            clauses=[
                SimpleNamespace(
                    clause_type="SEASONAL_LANDMARK_GOAL_BONUS",
                    amount=500000,
                    parameter=20,
                )
            ],
            goal_bonus=4200,
        )
        attr_details = mapper._extract_contract_details(with_direct_attr)
        self.assertEqual(attr_details["bonuses"], {"goalBonus": 4200})
        self.assertEqual(len(attr_details["otherClauses"]), 1)


class TestStepPlayersR722(_MapperStateMixin):
    def _make_player(self, uid: int, name: str | None, **overrides: Any) -> Any:
        base: dict[str, Any] = {
            "uid": uid,
            "name": name,
            "club_uid": 100,
            "team_club_uid": None,
            "club_name": "KVV Zelzate",
            "team_slot": 0,
            "team_id": 1001,
            "team_type": None,
            "team_name": None,
            "team_max_age": None,
            "natural_positions": ["MC"],
            "accomplished_positions": ["DM"],
            "positions": None,
            "age": 23,
            "ability": SimpleNamespace(current=110, potential=135),
            "attributes": SimpleNamespace(pace=14, passing=15, left_foot=12, right_foot=18),
            "contract": SimpleNamespace(wage=2500, end=date(2028, 6, 30), clauses=[]),
            "personality": SimpleNamespace(description="Professional"),
            "condition": 95,
            "match_sharpness": 90,
            "on_loan": False,
            "loan_parent_club_uid": None,
            "transfer_value": 1_500_000,
            "transfer_value_state": "ok",
            "weaker_foot_training": True,
            "suspensions_count": 0,
            "injuries": None,
            "injury": None,
        }
        base.update(overrides)
        return SimpleNamespace(**base)

    def test_step_players_fallback_scan_positions_injuries_and_stage4_cache(self) -> None:
        p_club_uid = self._make_player(
            1,
            "Map Positions Player",
            positions={"mc": 20, "dm": 15},
            transfer_value=350_000_000,
            transfer_value_state="capped",
            team_name="  First Team  ",
            injuries=[
                SimpleNamespace(
                    type_name="Hamstring",
                    date=date(2027, 4, 10),
                    severity="moderate",
                    cause="match",
                    is_active=True,
                ),
                SimpleNamespace(
                    type_name="Hamstring",
                    date=date(2027, 4, 10),
                    severity="moderate",
                    cause="match",
                    is_active=True,
                ),
                SimpleNamespace(
                    type_name="Old Knock",
                    date=date(2026, 1, 1),
                    is_active=False,
                ),
                None,
            ],
            injury=SimpleNamespace(
                type_name="Ankle Sprain",
                date=date(2027, 4, 20),
                severity="minor",
                cause="training",
                is_active=True,
            ),
        )
        p_attr_positions = self._make_player(
            2,
            "Attr Positions Player",
            club_uid=999,
            team_club_uid=100,
            natural_positions=[],
            accomplished_positions=["AMC"],
            positions=SimpleNamespace(amc=18, stc=14, gk=1),
            transfer_value=0,
            transfer_value_state="zero",
            suspensions=[SimpleNamespace(matches_remaining=0)],
            injuries=SimpleNamespace(
                type_name="Calf Strain",
                date=date(2027, 4, 15),
                is_active=True,
            ),
        )
        p_club_name = self._make_player(
            3,
            "Name Match Player",
            club_uid=999,
            team_club_uid=None,
            club_name="kvv zelzate",
            natural_positions=[],
            accomplished_positions=[],
            positions=SimpleNamespace(),  # empty object -> pos_ratings becomes None
            transfer_value=None,
            owner_team_id=1001,
            suspensions=SimpleNamespace(matches_remaining=1),  # unparsed non-list container -> hint
        )
        p_bad_pos = self._make_player(
            4,
            "Bad Pos Player",
            positions=_BadPositions(),
        )
        p_unnamed = self._make_player(5, None)
        p_loan_out = self._make_player(
            6,
            "Loaned Out Youth",
            club_uid=200,
            club_name="Other Club",
            on_loan=True,
            loan_parent_club_uid=100,
            natural_positions=[],
            accomplished_positions=["AML"],
            contract=SimpleNamespace(wage=800, end=None, clauses=[]),
            contract_expiry_months=None,
            team_id=2001,
        )
        p_loan_out_unnamed = self._make_player(
            7,
            None,
            club_uid=200,
            club_name="Other Club",
            on_loan=True,
            loan_parent_club_uid=100,
        )
        p_loan_out_dup = self._make_player(
            6,
            "Loaned Out Youth Dup",
            club_uid=200,
            club_name="Other Club",
            on_loan=True,
            loan_parent_club_uid=100,
        )

        # Add extra injuries to exercise the 25-injury cap
        many_injuries = [
            SimpleNamespace(type_name=f"Strain {i}", date=date(2027, 4, 1), is_active=True)
            for i in range(26)
        ]
        p_many_inj = self._make_player(8, "Injury Prone", injuries=many_injuries)

        all_rows = [
            p_club_uid,
            p_attr_positions,
            p_club_name,
            p_bad_pos,
            p_unnamed,
            p_loan_out,
            p_loan_out_unnamed,
            p_loan_out_dup,
            p_many_inj,
        ]
        table = _PlayerTable(all_rows, fail_where=True)

        fake_ctx = SimpleNamespace(
            player_records=lambda: SimpleNamespace(
                pindexes=[10, 11, 12, 13, 14, 15],
                position_by_uid={1: 0, 2: 1, 3: 2, 4: 3, 6: 4, 8: 5},
                record_offsets=[100, 200, 300, 400, 500, 600],
                ambiguous_positions=frozenset({2}),
            ),
            club_index=lambda: SimpleNamespace(
                team_to_club={1001: 100},
                club_by_uid={100: SimpleNamespace(name="KVV Zelzate")},
            ),
            cached_value=lambda key: (
                {1: 111, 6: 666} if key == "hist_sel" else [999]
            ),
        )
        fake_save = SimpleNamespace(
            players=lambda: table,
            nations=lambda: [],
            teams=lambda: [
                SimpleNamespace(uid=1001, club_uid=100, team_slot=0, team_type=0, name="Senior", max_age=None)
            ],
            _context=fake_ctx,
        )

        mapper._STATE["save"] = fake_save
        mapper._STATE["club_uid"] = 100
        mapper._STATE["club_name"] = "KVV Zelzate"
        mapper._STATE["game_date"] = date(2027, 3, 15)

        stub_fmsave = types.ModuleType("fmsave")
        stub_fmsave.__path__ = []  # type: ignore[attr-defined]
        stub_save_mod = types.ModuleType("fmsave._save")
        stub_save_mod.GOALKEEPER_POSITION = "GK"  # type: ignore[attr-defined]
        stub_save_mod.HISTORY_SELECTORS_CACHE_KEY = "hist_sel"  # type: ignore[attr-defined]
        stub_save_mod.OMITTED_HISTORY_SELECTORS_CACHE_KEY = "omit_sel"  # type: ignore[attr-defined]
        stub_readers = types.ModuleType("fmsave.readers")
        stub_readers.__path__ = []  # type: ignore[attr-defined]
        stub_season = types.ModuleType("fmsave.readers.season_stats")
        stub_season.SeasonPlayer = _StubSeasonPlayer  # type: ignore[attr-defined]

        stubs = {
            "fmsave": stub_fmsave,
            "fmsave._save": stub_save_mod,
            "fmsave.readers": stub_readers,
            "fmsave.readers.season_stats": stub_season,
        }

        with (
            _patch_fmsave_modules(stubs),
            mock.patch.object(mapper, "_extract_club_players_fast", return_value=None),
            mock.patch.object(mapper, "_fmsave_adapter", adapter),
        ):
            summary = json.loads(mapper.step_players())

        self.assertEqual(summary["playerCount"], 5)
        self.assertEqual(len(mapper._STATE["loans_out"]), 1)
        self.assertEqual(len(mapper._STATE["active_injuries"]), 15)
        self.assertIn(1, mapper._STATE["squad_season_players_by_uid"])
        self.assertIn(6, mapper._STATE["squad_season_players_by_uid"])
        self.assertEqual(mapper._STATE["squad_history_selectors"][1], 111)
        self.assertEqual(mapper._STATE["squad_history_selectors"][6], 666)
        self.assertEqual(mapper._STATE["squad_omitted_history_selectors"], frozenset({999}))
        self.assertNotIn(2, mapper._STATE["suspensions_hint_uids"])
        self.assertIn(3, mapper._STATE["suspensions_hint_uids"])

        by_uid = {p["uid"]: p for p in mapper._STATE["players_out"]}
        self.assertEqual(by_uid[1]["positionRatings"], {"MC": 20, "DM": 15})
        self.assertEqual(by_uid[1]["marketValueState"], "capped")
        self.assertEqual(by_uid[2]["positionRatings"]["AMC"], 18)
        self.assertEqual(by_uid[2]["marketValueState"], "zero")
        self.assertEqual(by_uid[2]["suspensionsCount"], 0)
        self.assertEqual(by_uid[3]["suspensionsCount"], 0)
        self.assertIsNone(by_uid[3]["positionRatings"])
        self.assertIsNone(by_uid[4]["positionRatings"])

    def test_step_players_fallback_errors_and_non_dict_selectors(self) -> None:
        # 1. players_scan exception when where() returns empty and iter() raises
        bad_table = _PlayerTable([], where_rows=[], fail_iter=True)
        mapper._STATE["save"] = SimpleNamespace(players=lambda: bad_table, nations=lambda: [], teams=lambda: [])
        mapper._STATE["club_uid"] = 100
        mapper._STATE["club_name"] = "KVV Zelzate"
        mapper._STATE["game_date"] = date(2027, 3, 15)

        with mock.patch.object(mapper, "_extract_club_players_fast", return_value=None):
            mapper.step_players()
        self.assertTrue(any("players_scan:" in w for w in mapper._STATE["warnings"]))

        # 2. where() succeeds, len <= 5000 loans_out fallback raises, and squad cache warmup raises
        mapper.step_close()
        p1 = self._make_player(10, "Primary Player")
        p_loan = self._make_player(11, "Loaned Out", club_uid=200, on_loan=True, loan_parent_club_uid=100)
        table_where_ok = _PlayerTable([p1, p_loan], where_rows=[p1], fail_iter=True)
        bad_ctx = SimpleNamespace(
            player_records=lambda: (_ for _ in ()).throw(RuntimeError("cache boom")),
        )
        mapper._STATE["save"] = SimpleNamespace(
            players=lambda: table_where_ok,
            nations=lambda: [],
            teams=lambda: [],
            _context=bad_ctx,
        )
        mapper._STATE["club_uid"] = 100
        mapper._STATE["club_name"] = "KVV Zelzate"
        mapper._STATE["game_date"] = date(2027, 3, 15)

        stub_fmsave = types.ModuleType("fmsave")
        stub_fmsave.__path__ = []  # type: ignore[attr-defined]
        stub_save_mod = types.ModuleType("fmsave._save")
        stub_save_mod.GOALKEEPER_POSITION = "GK"  # type: ignore[attr-defined]
        stub_save_mod.HISTORY_SELECTORS_CACHE_KEY = "hist_sel"  # type: ignore[attr-defined]
        stub_save_mod.OMITTED_HISTORY_SELECTORS_CACHE_KEY = "omit_sel"  # type: ignore[attr-defined]
        stub_readers = types.ModuleType("fmsave.readers")
        stub_readers.__path__ = []  # type: ignore[attr-defined]
        stub_season = types.ModuleType("fmsave.readers.season_stats")
        stub_season.SeasonPlayer = _StubSeasonPlayer  # type: ignore[attr-defined]
        stubs = {
            "fmsave": stub_fmsave,
            "fmsave._save": stub_save_mod,
            "fmsave.readers": stub_readers,
            "fmsave.readers.season_stats": stub_season,
        }

        with (
            _patch_fmsave_modules(stubs),
            mock.patch.object(mapper, "_extract_club_players_fast", return_value=None),
            mock.patch.object(mapper, "_fmsave_adapter", adapter),
        ):
            mapper.step_players()
        self.assertTrue(any("players_loans_out_fallback:" in w for w in mapper._STATE["warnings"]))

        # 3. Non-dict selector mapping (.get()) for both squad player and loaned-out player
        mapper.step_close()
        p_squad = self._make_player(20, "Squad Player")
        p_loan2 = self._make_player(21, "Loaned Out 2", club_uid=200, on_loan=True, loan_parent_club_uid=100)
        table_ok = _PlayerTable([p_squad, p_loan2], where_rows=[p_squad])
        selectors_obj = _MappingLikeSelectors({20: 2020, 21: 2121})
        ctx_mapping = SimpleNamespace(
            player_records=lambda: SimpleNamespace(
                pindexes=[30, 31],
                position_by_uid={20: 0, 21: 1},
                record_offsets=[10, 20],
                ambiguous_positions=frozenset(),
            ),
            club_index=lambda: None,
            cached_value=lambda key: selectors_obj if key == "hist_sel" else None,
        )
        mapper._STATE["save"] = SimpleNamespace(
            players=lambda: table_ok,
            nations=lambda: [],
            teams=lambda: [],
            _context=ctx_mapping,
        )
        mapper._STATE["club_uid"] = 100
        mapper._STATE["club_name"] = "KVV Zelzate"
        mapper._STATE["game_date"] = date(2027, 3, 15)
        with (
            _patch_fmsave_modules(stubs),
            mock.patch.object(mapper, "_extract_club_players_fast", return_value=None),
            mock.patch.object(mapper, "_fmsave_adapter", adapter),
        ):
            mapper.step_players()
        self.assertEqual(mapper._STATE["squad_history_selectors"][20], 2020)
        self.assertEqual(mapper._STATE["squad_history_selectors"][21], 2121)


class TestTrainingAndSquadPlannerR722(_MapperStateMixin):
    def test_extract_typed_team_training_windowing_dedup_and_fallbacks(self) -> None:
        weeks = [
            SimpleNamespace(
                week_start=date(2027, 2, 1),
                schedule_name=f"Week {i}",
                days=[
                    SimpleNamespace(
                        day=date(2027, 2, 1 + i),
                        sessions=[1, 2],
                    )
                ],
            )
            for i in range(6)
        ]
        # Give realistic progressive week_start dates
        for idx, wk in enumerate(weeks):
            wk.week_start = date(2027, 2, 1) + timedelta(days=idx * 7)

        schedules = [
            SimpleNamespace(folder="Attacking", name=""),
            SimpleNamespace(folder="Attacking", name="Finishing"),
            SimpleNamespace(folder="Attacking", name="Finishing"),  # duplicate
        ] + [SimpleNamespace(folder="Tactics", name=f"Plan {i}") for i in range(25)]

        tr_wrong_club = SimpleNamespace(club_uid=999, team_slot=0)
        tr_wrong_slot = SimpleNamespace(club_uid=100, team_slot=1)
        tr_match = SimpleNamespace(
            club_uid=100,
            team_slot=0,
            club_name="KVV Zelzate",
            weeks=None,
            calendar=weeks,
            schedule_library=schedules,
            coach_assignments=[
                SimpleNamespace(staff_uid=501, categories=["attacking_tactical", "unknown"]),
                SimpleNamespace(staff_uid=502, categories=["unknown"]),
            ],
        )
        save = SimpleNamespace(training=lambda: [tr_wrong_club, tr_wrong_slot, tr_match])
        out = mapper._extract_typed_team_training(save, club_uid=100, game_date=date(2027, 2, 24))
        self.assertEqual(out["clubUid"], 100)
        self.assertEqual(out["totalWeeks"], 6)
        self.assertEqual(len(out["calendar"]), 4)
        self.assertEqual(len(out["scheduleLibrary"]), 20)
        self.assertEqual(len(out["coachAssignments"]), 1)
        self.assertEqual(out["coachAssignments"][0]["staffUid"], 501)

        # Dict passthrough
        save_dict = SimpleNamespace(training=lambda: [{"clubUid": 100, "calendar": []}])
        self.assertEqual(mapper._extract_typed_team_training(save_dict, club_uid=None, game_date=None), {"clubUid": 100, "calendar": []})

        # No matching club
        save_none = SimpleNamespace(training=lambda: [tr_wrong_club])
        self.assertEqual(mapper._extract_typed_team_training(save_none, club_uid=100, game_date=None), {})

        # Exception inside iteration
        def _bad_training_iter() -> Any:
            yield SimpleNamespace(club_uid=100, team_slot=0, weeks=12345)  # list(12345) raises TypeError

        save_err = SimpleNamespace(training=_bad_training_iter)
        self.assertEqual(mapper._extract_typed_team_training(save_err, club_uid=100, game_date=None), {})
        self.assertTrue(any("training: TypeError" in w for w in mapper._STATE["warnings"]))

    def test_extract_squad_planner_slots_lookup_and_error_handling(self) -> None:
        raw_items = [
            SimpleNamespace(season_offset=0, slot=1, player_uids=[101, 999]),
            SimpleNamespace(season_offset=1, slot=24, player_uids=[]),
            SimpleNamespace(season_offset=2, slot=99, player_uids=[102]),
        ]
        save = SimpleNamespace(squad_planner=lambda: raw_items)
        out = mapper._extract_squad_planner(save, {101: "Keeper One", 102: "Striker Two"})
        self.assertEqual(len(out), 2)
        self.assertEqual(out[0]["positionCode"], "GK")
        self.assertEqual(out[0]["playerNames"], ["Keeper One", "UID 999"])
        self.assertIsNone(out[1]["positionCode"])
        self.assertEqual(out[1]["playerNames"], ["Striker Two"])

        # Non-iterable return from _safe_call triggers except branch
        save_err = SimpleNamespace(squad_planner=lambda: 12345)
        self.assertEqual(mapper._extract_squad_planner(save_err, {}), [])
        self.assertTrue(any("squad_planner: TypeError" in w for w in mapper._STATE["warnings"]))


class TestExtractNextOpponentScoutR722(_MapperStateMixin):
    def _make_opp_player(self, uid: int, name: str, **overrides: Any) -> Any:
        base: dict[str, Any] = {
            "uid": uid,
            "name": name,
            "club_uid": 200,
            "natural_positions": ["MC"],
            "position": "MC",
            "attributes": SimpleNamespace(pace=14, passing=13, tackling=12),
            "appearances": 10,
            "condition": 90,
            "injuries": [],
            "suspensions": [],
        }
        base.update(overrides)
        return SimpleNamespace(**base)

    def test_next_opponent_scout_bounded_injuries_and_suspensions_and_caps(self) -> None:
        opp_players = [
            self._make_opp_player(
                2000 + i,
                f"Opp Player {i}",
                injuries=[
                    SimpleNamespace(type_name="Inactive Knock", date=date(2026, 1, 1), is_active=False),
                ]
                if i == 0
                else [],
                suspensions=[
                    SimpleNamespace(matches_remaining=0, reason="Expired"),
                    SimpleNamespace(matches_remaining=1, reason=None, competition_name=None),
                    SimpleNamespace(matches_remaining=1, reason=None, competition_name=None),  # dup
                ]
                if i == 1
                else [],
                attributes=SimpleNamespace() if i == 2 else SimpleNamespace(pace=14, passing=13),
            )
            for i in range(15)
        ]

        inj_rows = [
            SimpleNamespace(player_uid=9999, club_uid=999, type_name="Other Club", is_active=True),
            SimpleNamespace(player_uid=2002, club_uid=200, type_name="Old Inj", date=date(2026, 1, 1), is_active=False),
        ] + [
            SimpleNamespace(
                player_uid=2002 + i,
                club_uid=200,
                type_name=f"Table Injury {i}",
                date=date(2027, 4, 10),
                is_active=True,
            )
            for i in range(6)
        ]

        susp_rows = [
            SimpleNamespace(player_uid=9999, matches_remaining=2, competition_name="Other"),
            SimpleNamespace(player_uid=2008, matches_remaining=0, competition_name="Zero"),
        ] + [
            SimpleNamespace(
                player_uid=2008 + i,
                matches_remaining=2,
                competition_name="League" if i % 2 == 0 else "",
            )
            for i in range(7)
        ]

        save = SimpleNamespace(
            injuries=lambda: inj_rows,
            suspensions=lambda: susp_rows,
        )

        result = mapper._extract_next_opponent_scout(
            save,
            200,
            "Rival FC",
            date(2027, 3, 15),
            preloaded_players=opp_players,
            budget_sec=5.0,
        )
        self.assertIsNotNone(result)
        assert result is not None
        self.assertEqual(len(result["absences"]), 12)
        kinds = {a["kind"] for a in result["absences"]}
        self.assertEqual(kinds, {"injured", "suspended"})

    def test_next_opponent_scout_budget_truncation_and_warning_fallbacks(self) -> None:
        opp_players = [self._make_opp_player(3001, "Star Rival")]

        # 1. Budget truncation during injuries scan (at seen == 256)
        many_inj = [
            SimpleNamespace(player_uid=9999, club_uid=999, type_name="Skip", is_active=False)
            for _ in range(300)
        ]
        save_trunc_inj = SimpleNamespace(injuries=lambda: many_inj, suspensions=lambda: [])
        times = iter([0.0, 0.1, 10.0, 10.0])
        with mock.patch.object(mapper.time, "monotonic", side_effect=lambda: next(times, 10.0)):
            res_inj = mapper._extract_next_opponent_scout(
                save_trunc_inj,
                200,
                "Rival FC",
                date(2027, 3, 15),
                preloaded_players=opp_players,
                budget_sec=1.0,
            )
        self.assertIsNotNone(res_inj)
        assert res_inj is not None
        self.assertTrue(res_inj["truncated"])

        # 2. Budget truncation during suspensions scan (at seen == 256)
        many_susp = [SimpleNamespace(player_uid=9999, matches_remaining=1) for _ in range(300)]
        save_trunc_susp = SimpleNamespace(injuries=lambda: [], suspensions=lambda: many_susp)
        times2 = iter([0.0, 0.1, 0.2, 10.0, 10.0])
        with mock.patch.object(mapper.time, "monotonic", side_effect=lambda: next(times2, 10.0)):
            res_susp = mapper._extract_next_opponent_scout(
                save_trunc_susp,
                200,
                "Rival FC",
                date(2027, 3, 15),
                preloaded_players=opp_players,
                budget_sec=1.0,
            )
        self.assertIsNotNone(res_susp)
        assert res_susp is not None
        self.assertTrue(res_susp["truncated"])

        # 3. Injuries 12-cap hit inside injuries table + exception warning fallbacks
        opp_many = [self._make_opp_player(4000 + i, f"Opp {i}") for i in range(14)]
        inj_14 = [
            SimpleNamespace(player_uid=4000 + i, club_uid=200, type_name=f"Inj {i}", is_active=True)
            for i in range(14)
        ]
        save_cap = SimpleNamespace(injuries=lambda: inj_14, suspensions=lambda: [])
        res_cap = mapper._extract_next_opponent_scout(
            save_cap,
            200,
            "Rival FC",
            date(2027, 3, 15),
            preloaded_players=opp_many,
            budget_sec=5.0,
        )
        assert res_cap is not None
        self.assertEqual(len(res_cap["absences"]), 12)

        # 4. Warning fallbacks when _open_table_stream raises for injuries and suspensions
        save_err = SimpleNamespace(injuries=lambda: [], suspensions=lambda: [])
        with mock.patch.object(mapper, "_open_table_stream", side_effect=RuntimeError("stream boom")):
            mapper._extract_next_opponent_scout(
                save_err,
                200,
                "Rival FC",
                date(2027, 3, 15),
                preloaded_players=opp_players,
                budget_sec=5.0,
            )
        self.assertTrue(any("next_opponent_injuries: RuntimeError" in w for w in mapper._STATE["warnings"]))
        self.assertTrue(any("next_opponent_suspensions: RuntimeError" in w for w in mapper._STATE["warnings"]))


class TestBuildCurrentPayloadR722(_MapperStateMixin):
    def test_build_current_payload_tactic_counts_and_name_enrichment(self) -> None:
        mapper._STATE["club_uid"] = 100
        mapper._STATE["meta"] = {"clubName": "KVV Zelzate", "build": "27.1.0"}
        mapper._STATE["club_reputation"] = 5500
        mapper._STATE["players_out"] = [
            {"uid": 10, "name": "Captain One", "squadTier": "Senior", "teamSlot": 0},
            {"uid": 11, "name": "Vice Two", "squadTier": "U21", "teamSlot": 1},
        ]
        mapper._STATE["staff_out"] = [
            {"uid": 501, "name": "Coach Alpha", "scoutingKnowledge": [{"nation": "BEL"}]},
        ]
        mapper._STATE["manager_staff_uid"] = 502
        mapper._STATE["tactics"] = [
            {
                "name": "4-3-3 Press",
                "teamInstructions": {
                    "inPossession": ["Shorter Passing", "Work Ball Into Box"],
                    "inTransition": ["Counter-Press"],
                    "outOfPossession": ["High Press"],
                },
                "slots": [
                    {
                        "inPossessionInstructions": ["Take More Risks"],
                        "outOfPossessionInstructions": ["Tackle Harder"],
                    }
                ],
            }
        ]
        mapper._STATE["set_pieces"] = [{"routine": "Near Post"}]
        mapper._STATE["governance"] = {
            "managerContract": {"available": True, "managerName": "Head Manager"},
            "clubPromises": [{"playerUid": 10, "targetName": None}],
            "pendingContractRenewals": [{"playerUid": 11, "playerName": None}],
            "agentContractDiscussions": [{"playerUid": 10, "playerName": None}],
            "captaincy": {
                "captainUid": 10,
                "captainName": None,
                "viceCaptainUid": 11,
                "viceCaptainName": None,
            },
        }
        mapper._STATE["training"] = {
            "coachAssignments": [
                {"staffUid": 501, "staffName": None, "categories": ["Attacking"]},
                {"staffUid": 502, "staffName": None, "categories": ["Tactical"]},
            ]
        }

        payload = mapper._build_current_payload()
        manifest = payload["extractionManifest"]
        self.assertEqual(manifest["seniorSquad"], 1)
        self.assertEqual(manifest["youthReserves"], 1)
        self.assertEqual(manifest["tacticInstructionsCount"], 6)
        self.assertEqual(manifest["setPieceRoutines"], 1)
        self.assertTrue(manifest["hasCaptaincy"])
        self.assertEqual(manifest["scoutingKnowledgeStaffCount"], 1)
        self.assertEqual(payload["meta"]["clubReputation"], 5500)
        self.assertEqual(payload["governance"]["clubPromises"][0]["targetName"], "Captain One")
        self.assertEqual(payload["governance"]["pendingContractRenewals"][0]["playerName"], "Vice Two")
        self.assertEqual(payload["governance"]["agentContractDiscussions"][0]["playerName"], "Captain One")
        self.assertEqual(payload["governance"]["captaincy"]["captainName"], "Captain One")
        self.assertEqual(payload["governance"]["captaincy"]["viceCaptainName"], "Vice Two")
        self.assertEqual(payload["training"]["coachAssignments"][0]["staffName"], "Coach Alpha")
        self.assertEqual(payload["training"]["coachAssignments"][1]["staffName"], "Head Manager")


class TestReadSquadCacheMetadataR722(unittest.TestCase):
    def test_read_squad_cache_metadata_populated_none_and_missing_cached_value(self) -> None:
        stub_fmsave = types.ModuleType("fmsave")
        stub_fmsave.__path__ = []  # type: ignore[attr-defined]
        stub_save_mod = types.ModuleType("fmsave._save")
        stub_save_mod.GOALKEEPER_POSITION = "GK"  # type: ignore[attr-defined]
        stub_save_mod.HISTORY_SELECTORS_CACHE_KEY = "history_selectors"  # type: ignore[attr-defined]
        stub_save_mod.OMITTED_HISTORY_SELECTORS_CACHE_KEY = "omitted_selectors"  # type: ignore[attr-defined]
        stubs = {"fmsave": stub_fmsave, "fmsave._save": stub_save_mod}

        with _patch_fmsave_modules(stubs):
            # 1. Populated caches
            ctx_populated = SimpleNamespace(
                cached_value=lambda key: {1: 101} if key == "history_selectors" else [2, 3]
            )
            selectors, omitted, gk_pos = adapter.read_squad_cache_metadata(ctx_populated)
            self.assertEqual(selectors, {1: 101})
            self.assertEqual(omitted, frozenset({2, 3}))
            self.assertEqual(gk_pos, "GK")

            # 2. None omitted selectors
            ctx_none_omitted = SimpleNamespace(
                cached_value=lambda key: {4: 404} if key == "history_selectors" else None
            )
            selectors2, omitted2, gk_pos2 = adapter.read_squad_cache_metadata(ctx_none_omitted)
            self.assertEqual(selectors2, {4: 404})
            self.assertEqual(omitted2, frozenset())
            self.assertEqual(gk_pos2, "GK")

            # 3. Context without cached_value
            ctx_bare = SimpleNamespace()
            selectors3, omitted3, gk_pos3 = adapter.read_squad_cache_metadata(ctx_bare)
            self.assertIsNone(selectors3)
            self.assertEqual(omitted3, frozenset())
            self.assertEqual(gk_pos3, "GK")


if __name__ == "__main__":
    unittest.main()
