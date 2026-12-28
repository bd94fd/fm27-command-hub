"""Unit tests for the mapper's scale, enum, market-value, and injury semantics.

These cover the small pure helpers that decide what the UI shows for condition,
sharpness, transfer value, potential, and injuries. No .fm save is required: the
helpers take plain values or duck-typed rows, so a regression shows up in CI
instead of on someone's 250 MB upload.
"""

from __future__ import annotations

import importlib.util
import json
import os
import sys
import types
import unittest
from dataclasses import dataclass
from datetime import date
from enum import StrEnum
from types import SimpleNamespace


REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
PUBLIC_DIR = os.path.join(REPO_ROOT, "public")


def _install_stub_fmsave() -> None:
    """Stub fmsave only when the real wheel is unavailable.

    The other test module in this directory installs a stub unconditionally, so
    order matters; preferring the real package keeps the private-surface contract
    test running wherever fmsave is actually installed.
    """
    if "fmsave" in sys.modules:
        return
    try:
        import fmsave  # noqa: F401

        return
    except Exception:
        pass
    mod = types.ModuleType("fmsave")
    mod.__version__ = "0.18.5"
    mod.open = lambda *_a, **_kw: None  # type: ignore[attr-defined]
    sys.modules["fmsave"] = mod


def _load(name: str, filename: str) -> types.ModuleType:
    spec = importlib.util.spec_from_file_location(name, os.path.join(PUBLIC_DIR, filename))
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


_install_stub_fmsave()
mapper = _load("fm_save_mapper_under_test_correctness", "fm-save-mapper.py")


class InjuryRecordKind(StrEnum):
    """Mirror of fmsave.models.injuries.InjuryRecordKind."""

    HISTORY = "history"
    TYPED = "typed"


@dataclass
class FakeInjury:
    kind: object
    date: date | None = None
    type_name: str = "Hamstring Strain"
    player_uid: int = 1001
    is_active: bool = False


class TestPercentScaling(unittest.TestCase):
    def test_raw_store_is_fractional_percent(self) -> None:
        self.assertEqual(mapper._pct_from_raw(10000), 100)
        self.assertEqual(mapper._pct_from_raw(100), 1)
        self.assertEqual(mapper._pct_from_raw(5060), 51)
        self.assertEqual(mapper._pct_from_raw(0), 0)

    def test_exactly_one_hundred_raw_is_not_one_hundred_percent(self) -> None:
        # The old magnitude guess (`if parsed > 100`) passed 100 through as 100%.
        self.assertEqual(mapper._pct_from_raw(100), 1)
        self.assertNotEqual(mapper._pct_from_raw(100), 100)

    def test_negative_and_missing_are_none(self) -> None:
        self.assertIsNone(mapper._pct_from_raw(None))
        self.assertIsNone(mapper._pct_from_raw(-1))

    def test_scaled_fallback_still_clamps(self) -> None:
        self.assertIsNone(mapper._clamp_pct(None))
        self.assertEqual(mapper._clamp_pct(55), 55)
        # Documents the legacy magnitude guess that _pct_from_raw replaces:
        # a raw 255 here is read as 2.55% and rounded, not as an overloaded 100.
        self.assertEqual(mapper._clamp_pct(255), 3)


class TestEnumToken(unittest.TestCase):
    def test_strenum_and_plain_string(self) -> None:
        self.assertEqual(mapper._enum_token(InjuryRecordKind.TYPED), "typed")
        self.assertEqual(mapper._enum_token("History"), "history")
        self.assertEqual(mapper._enum_token(None), "")

    def test_plain_enum_style_dotted_value(self) -> None:
        self.assertEqual(mapper._enum_token("Kind.TYPED"), "typed")


class TestInjuryClassification(unittest.TestCase):
    GAME_DATE = date(2031, 3, 1)

    def test_typed_row_in_future_is_active(self) -> None:
        inj = FakeInjury(kind=InjuryRecordKind.TYPED, date=date(2031, 3, 20))
        is_active, kind, expected = mapper._injury_row_state(inj, self.GAME_DATE)
        self.assertTrue(is_active, "typed rows are the only current-availability store")
        self.assertEqual(kind, "typed")
        self.assertTrue(expected, "typed date is the expected return date")

    def test_typed_row_in_past_is_not_active(self) -> None:
        inj = FakeInjury(kind=InjuryRecordKind.TYPED, date=date(2031, 1, 5))
        is_active, _, _ = mapper._injury_row_state(inj, self.GAME_DATE)
        self.assertFalse(is_active)

    def test_history_row_never_active(self) -> None:
        inj = FakeInjury(kind=InjuryRecordKind.HISTORY, date=date(2031, 2, 28))
        is_active, _, expected = mapper._injury_row_state(inj, self.GAME_DATE)
        self.assertFalse(is_active)
        self.assertFalse(expected)

    def test_string_kind_still_classifies(self) -> None:
        inj = FakeInjury(kind="typed", date=date(2031, 4, 1))
        self.assertTrue(mapper._injury_row_state(inj, self.GAME_DATE)[0])

    def test_unknown_kind_falls_back_to_flags(self) -> None:
        active = FakeInjury(kind="", date=date(2031, 2, 25), is_active=True)
        self.assertTrue(mapper._injury_row_state(active, self.GAME_DATE)[0])
        stale = FakeInjury(kind="", date=date(2030, 1, 1))
        self.assertFalse(mapper._injury_row_state(stale, self.GAME_DATE)[0])

    def test_dedupe_keeps_two_injuries_of_one_type(self) -> None:
        first = {"playerUid": 7, "typeName": "Hamstring", "date": "01/02/2031"}
        second = {"playerUid": 7, "typeName": "Hamstring", "date": "20/02/2031"}
        self.assertNotEqual(mapper._injury_dedup_key(first), mapper._injury_dedup_key(second))

    def test_dedupe_matches_identical_rows(self) -> None:
        row = {"playerUid": 7, "typeName": "Hamstring", "date": "01/02/2031"}
        self.assertEqual(mapper._injury_dedup_key(row), mapper._injury_dedup_key(dict(row)))


class TestPositionRatings(unittest.TestCase):
    def test_sw_is_read_from_positions(self) -> None:
        """fmsave exposes `sw` on Positions; the mapper skipped it."""
        with open(os.path.join(PUBLIC_DIR, "fm-save-mapper.py"), encoding="utf-8") as fh:
            source = fh.read()
        self.assertIn('("SW", ("sw", "SW"))', source)
        self.assertIn('("ST", ("stc", "st", "STC", "ST"))', source)

    def test_positions_object_shape(self) -> None:
        # Guards against fmsave renaming stc/sw, which would blank those ratings.
        expected = {
            "gk", "sw", "dl", "dc", "dr", "dm", "ml", "mc", "mr",
            "aml", "amc", "amr", "stc", "wbl", "wbr",
        }
        try:
            from fmsave.models.players import Positions
        except Exception as exc:
            if os.environ.get("FM27_REQUIRE_FMSAVE", "").strip().lower() in ("1", "true", "yes"):
                self.fail(f"FM27_REQUIRE_FMSAVE=1 is set, but real fmsave is not installed: {exc}")
            self.skipTest("real fmsave not installed")
        import dataclasses

        names = {f.name for f in dataclasses.fields(Positions)}
        self.assertEqual(names, expected, "Positions field names changed upstream")


class TestPotentialAndValueSemantics(unittest.TestCase):
    def test_market_value_state_labels_are_present_in_source(self) -> None:
        with open(os.path.join(PUBLIC_DIR, "fm-save-mapper.py"), encoding="utf-8") as fh:
            source = fh.read()
        for label in ("marketValueState", "marketValueCapped", "potentialUncertain"):
            self.assertIn(label, source)

    def test_cap_threshold_is_the_documented_u32_ceiling(self) -> None:
        with open(os.path.join(PUBLIC_DIR, "fm-save-mapper.py"), encoding="utf-8") as fh:
            source = fh.read()
        self.assertIn("300_000_000", source)


class TestNationLookupTable(unittest.TestCase):
    def test_canonical_nation_ids_are_accurate_and_unshifted(self) -> None:
        nations = mapper.FM_NATION_DB_ID_NAMES
        self.assertGreaterEqual(len(nations), 220)
        # Regression: 29 and 30 previously both mapped to "Malawi" and Africa/Asia/UEFA were shifted
        self.assertEqual(nations[29], "Madagascar")
        self.assertEqual(nations[30], "Malawi")
        self.assertEqual(nations[31], "Mali")
        self.assertEqual(nations[106], "Afghanistan")
        self.assertEqual(nations[116], "Japan")
        self.assertEqual(nations[1435], "Australia")
        self.assertEqual(nations[1438], "New Zealand")
        self.assertEqual(nations[757], "Belgium")
        self.assertEqual(nations[765], "England")
        self.assertEqual(nations[777], "Latvia")


class TestMissingDecodedDefaults(unittest.TestCase):
    def test_unresolvable_nationality_is_none(self) -> None:
        self.assertIsNone(mapper._resolve_player_nationality(types.SimpleNamespace(), {}))
        self.assertIsNone(mapper._resolve_player_nationality(types.SimpleNamespace(nation_id=999999), {}))

    def test_player_and_staff_extractors_do_not_force_guesses(self) -> None:
        with open(os.path.join(PUBLIC_DIR, "fm-save-mapper.py"), encoding="utf-8") as fh:
            source = fh.read()
        for forced in (
            '"age": _int(getattr(p, "age", None), 22)',
            '"age": _int(getattr(s, "age", None), 35)',
            '"wagePw": _int(getattr(contract, "wage", None), 0) if contract else 0',
            'default="Unknown"',
            'default="N/A"',
            'return "Coach"',
        ):
            self.assertNotIn(forced, source)


class TestExtraTimeDetection(unittest.TestCase):
    def test_marks_match_aet_when_player_logs_100_plus_minutes(self) -> None:
        played = [
            {
                "dateIso": "2027-09-12",
                "competition": "Croky Cup",
                "opponent": "Club Brugge",
                "result": "D",
                "score": "1 - 1",
            },
            {
                "dateIso": "2027-09-19",
                "competition": "Challenger Pro League",
                "opponent": "KRC Genk",
                "result": "D",
                "score": "0 - 0",
            },
        ]
        pms = {
            "101": [
                {"date": "2027-09-12", "opponent": "Club Brugge", "minutes": 120},
                {"date": "2027-09-19", "opponent": "KRC Genk", "minutes": 90},
            ],
        }
        mapper._enrich_played_matches_extra_time(played, pms)
        self.assertTrue(played[0].get("wentToExtraTime"))
        self.assertNotIn("wentToExtraTime", played[1])

    def test_does_not_flag_aet_when_opponent_mismatches_or_stats_absent(self) -> None:
        played = [
            {
                "dateIso": "2027-09-12",
                "competition": "Croky Cup",
                "opponent": "Anderlecht",
                "result": "D",
                "score": "2 - 2",
            },
        ]
        mapper._enrich_played_matches_extra_time(played, {})
        self.assertNotIn("wentToExtraTime", played[0])

        pms_wrong_opp = {
            "101": [{"date": "2027-09-12", "opponent": "Club Brugge", "minutes": 120}],
        }
        mapper._enrich_played_matches_extra_time(played, pms_wrong_opp)
        self.assertNotIn("wentToExtraTime", played[0])


class TestScoutBadgesAndDivisionBenchmarks(unittest.TestCase):
    def test_extract_reliability_badges_reads_fmsave_player_attributes(self) -> None:
        attrs = SimpleNamespace(
            consistency=16,
            important_matches=15,
            injury_proneness=14,
            versatility=15,
        )
        player = SimpleNamespace(attributes=attrs)
        badges = mapper._extract_reliability_badges(player, None)
        self.assertEqual(
            badges,
            [
                "Consistent Performer",
                "Big-Game Player",
                "Injury-Prone",
                "Versatile",
            ],
        )

    def test_extract_reliability_badges_returns_empty_for_neutral_attributes(self) -> None:
        attrs = SimpleNamespace(
            consistency=10,
            important_matches=11,
            injury_proneness=8,
            versatility=12,
        )
        player = SimpleNamespace(attributes=attrs)
        self.assertEqual(mapper._extract_reliability_badges(player, None), [])

    def test_division_benchmarks_uses_fast_league_table_rival_clubs(self) -> None:
        fast_lt_calls = 0
        compute_calls = 0
        orig_fast_lt = mapper._extract_club_league_table_and_rules_fast
        orig_compute = mapper._compute_division_benchmarks
        try:
            def fake_fast_lt(save, cid):
                nonlocal fast_lt_calls
                fast_lt_calls += 1
                raise AssertionError(
                    "Stage 3 must not call _extract_club_league_table_and_rules_fast while game_db_cm is open"
                )

            def fake_compute(save, cid, div_uids, comp_name, scope):
                nonlocal compute_calls
                compute_calls += 1
                return {"competitionName": comp_name, "clubCount": len(div_uids)}

            mapper._extract_club_league_table_and_rules_fast = fake_fast_lt
            mapper._compute_division_benchmarks = fake_compute
            mapper._STATE.update(
                {
                    "save": SimpleNamespace(clubs=lambda: []),
                    "club_uid": 1001,
                    "club_division_id": None,
                    "import_scope": "club_and_division",
                    "fast_sync": False,
                    "game_db_cm": object(),  # open game_db borrow in Stage 3
                    "prefetched_sponsorships": [],
                    "selections": {"items": []},
                    "set_pieces": {"routines": []},
                    "competition_rules": {},
                    "comp_name_by_id": {},
                    "players_out": [],
                    "defer_division_benchmarks": False,
                    "division_benchmarks": None,
                }
            )
            result = json.loads(mapper.step_3_3_secondary_ops(fast_sync=False))
            self.assertEqual(fast_lt_calls, 0)
            self.assertEqual(compute_calls, 0)
            self.assertTrue(mapper._STATE.get("defer_division_benchmarks"))
            self.assertIsNone(mapper._STATE.get("division_benchmarks"))
            self.assertFalse(result["hasDivisionBenchmarks"])
        finally:
            mapper._extract_club_league_table_and_rules_fast = orig_fast_lt
            mapper._compute_division_benchmarks = orig_compute
            mapper._STATE["defer_division_benchmarks"] = False
            mapper._STATE["game_db_cm"] = None

    def test_stage_4_step_league_table_computes_deferred_division_benchmarks_after_span_eviction(
        self,
    ) -> None:
        events: list[str] = []
        captured: dict[str, object] = {}
        fast_lt_calls = 0
        orig_fast_lt = mapper._extract_club_league_table_and_rules_fast
        orig_compute = mapper._compute_division_benchmarks
        orig_evict_span = mapper._evict_finished_span_phase_cache
        orig_evict_player = mapper._evict_finished_player_phase_cache
        try:
            rows = [
                SimpleNamespace(
                    position=1,
                    club_uid=1001,
                    club_name="Club Alpha",
                    team_id=101,
                    played=10,
                    won=7,
                    drawn=2,
                    lost=1,
                    goals_for=20,
                    goals_against=8,
                    points=23,
                    form="WWDWW",
                    home=None,
                    away=None,
                ),
                SimpleNamespace(
                    position=2,
                    club_uid=1002,
                    club_name="Club Beta",
                    team_id=102,
                    played=10,
                    won=6,
                    drawn=2,
                    lost=2,
                    goals_for=18,
                    goals_against=10,
                    points=20,
                    form="WLWDW",
                    home=None,
                    away=None,
                ),
                SimpleNamespace(
                    position=3,
                    club_uid=1003,
                    club_name="Club Gamma",
                    team_id=103,
                    played=10,
                    won=5,
                    drawn=3,
                    lost=2,
                    goals_for=15,
                    goals_against=11,
                    points=18,
                    form="DWWLD",
                    home=None,
                    away=None,
                ),
            ]
            fake_lt = SimpleNamespace(
                competition_id=50,
                competition_name="Eerste Nationale VV",
                club_count=3,
                rows=rows,
            )

            def fake_fast_lt(save, cid):
                nonlocal fast_lt_calls
                fast_lt_calls += 1
                events.append("fast_lt")
                resolved_rules = None
                if mapper._STATE.get("defer_competition_rules"):
                    resolved_rules = {
                        "competitionName": "Eerste Nationale VV",
                        "promotionPlaces": 1,
                        "playoffPlaces": 4,
                        "relegationPlaces": 3,
                        "rounds": 30,
                    }
                    mapper._STATE["defer_competition_rules"] = False
                return fake_lt, rows[0], resolved_rules

            def fake_evict_span(save):
                events.append("evict_span")

            def fake_compute(save, cid, div_uids, comp_name, scope):
                events.append("compute_benchmarks")
                captured["div_uids"] = set(div_uids)
                captured["comp_name"] = comp_name
                captured["scope"] = scope
                return {"competitionName": comp_name, "clubCount": len(div_uids)}

            def fake_evict_player(save):
                events.append("evict_player")

            mapper._extract_club_league_table_and_rules_fast = fake_fast_lt
            mapper._evict_finished_span_phase_cache = fake_evict_span
            mapper._compute_division_benchmarks = fake_compute
            mapper._evict_finished_player_phase_cache = fake_evict_player

            mapper._STATE.update(
                {
                    "save": SimpleNamespace(clubs=lambda: []),
                    "club_uid": 1001,
                    "club_division_id": None,
                    "import_scope": "club_and_division",
                    "fast_sync": False,
                    "game_db_cm": None,
                    "defer_competition_rules": True,
                    "defer_division_benchmarks": True,
                    "competition_rules": {},
                    "division_benchmarks": None,
                    "comp_name_by_id": {},
                    "played_matches": [],
                    "upcoming_fixtures": [],
                }
            )
            mapper.step_league_table()

            self.assertEqual(fast_lt_calls, 1)
            self.assertEqual(
                events,
                ["fast_lt", "evict_span", "compute_benchmarks", "evict_player"],
            )
            self.assertEqual(captured.get("div_uids"), {1001, 1002, 1003})
            self.assertEqual(captured.get("comp_name"), "Eerste Nationale VV")
            self.assertEqual(captured.get("scope"), "club_and_division")
            self.assertEqual(
                mapper._STATE.get("division_benchmarks"),
                {"competitionName": "Eerste Nationale VV", "clubCount": 3},
            )
            self.assertFalse(mapper._STATE.get("defer_division_benchmarks"))
            self.assertFalse(mapper._STATE.get("defer_competition_rules"))
            self.assertEqual(
                mapper._STATE.get("competition_rules"),
                {
                    "competitionName": "Eerste Nationale VV",
                    "promotionPlaces": 1,
                    "playoffPlaces": 4,
                    "relegationPlaces": 3,
                    "rounds": 30,
                },
            )
        finally:
            mapper._extract_club_league_table_and_rules_fast = orig_fast_lt
            mapper._compute_division_benchmarks = orig_compute
            mapper._evict_finished_span_phase_cache = orig_evict_span
            mapper._evict_finished_player_phase_cache = orig_evict_player
            mapper._STATE["defer_division_benchmarks"] = False
            mapper._STATE["defer_competition_rules"] = False

    def test_stage_4_deferred_benchmarks_handles_missing_league_standing(self) -> None:
        captured: dict[str, object] = {}
        orig_fast_lt = mapper._extract_club_league_table_and_rules_fast
        orig_compute = mapper._compute_division_benchmarks
        orig_evict_span = mapper._evict_finished_span_phase_cache
        orig_evict_player = mapper._evict_finished_player_phase_cache
        try:
            def fake_fast_lt(save, cid):
                mapper._STATE["league_table_fast_miss"] = True
                return None, None, None

            def fake_compute(save, cid, div_uids, comp_name, scope):
                captured["div_uids"] = set(div_uids)
                captured["comp_name"] = comp_name
                return {"competitionName": comp_name, "clubCount": 1}

            mapper._extract_club_league_table_and_rules_fast = fake_fast_lt
            mapper._evict_finished_span_phase_cache = lambda save: None
            mapper._compute_division_benchmarks = fake_compute
            mapper._evict_finished_player_phase_cache = lambda save: None
            mapper._STATE.update(
                {
                    "save": SimpleNamespace(clubs=lambda: []),
                    "club_uid": 1001,
                    "club_division_id": 77,
                    "import_scope": "club_and_division",
                    "fast_sync": False,
                    "defer_division_benchmarks": True,
                    "competition_rules": {},
                    "division_benchmarks": None,
                    "comp_name_by_id": {77: "Preseason Division"},
                    "played_matches": [],
                    "upcoming_fixtures": [],
                }
            )
            mapper.step_league_table()

            self.assertEqual(captured.get("div_uids"), set())
            self.assertEqual(captured.get("comp_name"), "Preseason Division")
            self.assertFalse(mapper._STATE.get("defer_division_benchmarks"))
        finally:
            mapper._extract_club_league_table_and_rules_fast = orig_fast_lt
            mapper._compute_division_benchmarks = orig_compute
            mapper._evict_finished_span_phase_cache = orig_evict_span
            mapper._evict_finished_player_phase_cache = orig_evict_player
            mapper._STATE["defer_division_benchmarks"] = False

    def test_stage_3_computes_benchmarks_immediately_when_clubs_expose_division_id(
        self,
    ) -> None:
        captured: dict[str, object] = {}
        orig_compute = mapper._compute_division_benchmarks
        try:
            def fake_compute(save, cid, div_uids, comp_name, scope):
                captured["div_uids"] = set(div_uids)
                captured["comp_name"] = comp_name
                return {"competitionName": comp_name, "clubCount": len(div_uids)}

            mapper._compute_division_benchmarks = fake_compute
            fake_clubs = [
                SimpleNamespace(uid=1001, division_id=50),
                SimpleNamespace(uid=1002, division_id=50),
                SimpleNamespace(uid=2001, division_id=99),
            ]
            mapper._STATE.update(
                {
                    "save": SimpleNamespace(clubs=lambda: fake_clubs),
                    "club_uid": 1001,
                    "club_division_id": 50,
                    "import_scope": "club_and_division",
                    "fast_sync": False,
                    "game_db_cm": object(),
                    "prefetched_sponsorships": [],
                    "selections": {"items": []},
                    "set_pieces": {"routines": []},
                    "competition_rules": {},
                    "comp_name_by_id": {50: "Premier League"},
                    "players_out": [],
                    "defer_division_benchmarks": False,
                    "division_benchmarks": None,
                }
            )
            mapper.step_3_3_secondary_ops(fast_sync=False)
            self.assertFalse(mapper._STATE.get("defer_division_benchmarks"))
            self.assertEqual(captured.get("div_uids"), {1001, 1002})
            self.assertEqual(captured.get("comp_name"), "Premier League")
        finally:
            mapper._compute_division_benchmarks = orig_compute
            mapper._STATE["game_db_cm"] = None
            mapper._STATE["defer_division_benchmarks"] = False


class TestContractClauses01410(unittest.TestCase):
    def test_extracts_new_01410_clauses_without_misclassifying_appearance_fee(self) -> None:
        contract = SimpleNamespace(
            squad_status="IMPORTANT_PLAYER",
            clauses=[
                SimpleNamespace(kind="LEAGUE_APPEARANCE_EXTENSION", value=0, parameter=20),
                SimpleNamespace(kind="SALARY_AFTER_LEAGUE_APPEARANCES", value=1800, parameter=15),
                SimpleNamespace(kind="YEARLY_SALARY_RISE", value=0, parameter=10),
                SimpleNamespace(kind="SELL_ON_FEE_PERCENTAGE", value=0, parameter=25),
                SimpleNamespace(kind="ASSIST_BONUS", value=250, parameter=None),
                SimpleNamespace(kind="APPEARANCE_FEE", value=300, parameter=None),
                SimpleNamespace(kind="MINIMUM_FEE_RELEASE", value=750000, parameter=None),
            ],
        )
        details = mapper._extract_contract_details(contract)
        self.assertEqual(details["bonuses"].get("appearanceFee"), 300)
        self.assertEqual(details["bonuses"].get("assistBonus"), 250)
        self.assertEqual(len(details["releaseClauses"]), 1)
        self.assertEqual(details["releaseClauses"][0]["amount"], 750000)

        by_label = {c["label"]: c for c in details["otherClauses"]}
        self.assertEqual(by_label["1-Yr Extension After League Apps"]["triggerCount"], 20)
        self.assertEqual(by_label["Wage After League Apps"]["amount"], 1800)
        self.assertEqual(by_label["Wage After League Apps"]["triggerCount"], 15)
        self.assertEqual(by_label["Yearly Wage Rise"]["percentage"], 10)
        self.assertEqual(by_label["Sell-On Fee %"]["percentage"], 25)


class TestR468CompactDivisionBenchmarks(unittest.TestCase):
    def tearDown(self) -> None:
        mapper.step_close()

    def test_compact_benchmarks_parity_with_iter_division_players_fast(self) -> None:
        """Compact per-club benchmark index must match direct _compute_division_benchmarks medians exactly."""
        import fm_fmsave_adapter as adapter

        # 10 benchmark attributes in BENCHMARK_ATTR_FIELDS order:
        # (pace, acceleration, stamina, passing, finishing, tackling, decisions, jumping_reach, reflexes, handling)
        fake_players = [
            (101, 0, 4000, (11, 12, 13, 12, 4, 8, 13, 14, 16, 15), "GK"),
            (101, 1, 8000, (14, 13, 15, 12, 7, 16, 13, 15, 3, 2), "DC"),
            (102, 2, 12000, (13, 14, 16, 17, 11, 12, 15, 11, 2, 2), "MC"),
            (102, 3, 16000, (17, 18, 14, 12, 18, 6, 14, 13, 2, 2), "ST"),
            # Club 999 outside division (must be ignored when filtering div_uids={101, 102})
            (999, 3, 99000, (20, 20, 20, 20, 20, 20, 20, 20, 20, 20), "ST"),
        ]
        compact_index: dict[int, bytearray] = {}
        direct_iter_rows = []
        for cid, pg_idx, wage, attrs, pos_code in fake_players:
            compact_index.setdefault(cid, bytearray()).extend(
                adapter.COMPACT_BENCHMARK_RECORD_STRUCT.pack(pg_idx, wage, *attrs)
            )
            if cid in {101, 102}:
                direct_iter_rows.append(
                    SimpleNamespace(
                        uid=cid * 10 + pg_idx,
                        club_uid=cid,
                        natural_positions=[pos_code],
                        position=pos_code,
                        contract=SimpleNamespace(wage=wage),
                        attributes=SimpleNamespace(
                            pace=attrs[0],
                            acceleration=attrs[1],
                            stamina=attrs[2],
                            passing=attrs[3],
                            finishing=attrs[4],
                            tackling=attrs[5],
                            decisions=attrs[6],
                            jumping_reach=attrs[7],
                            reflexes=attrs[8],
                            handling=attrs[9],
                        ),
                    )
                )

        orig_iter_div = mapper._fmsave_adapter.iter_division_players_fast
        try:
            mapper._fmsave_adapter.iter_division_players_fast = lambda _save, _div_uids, **_kw: direct_iter_rows
            fake_save = SimpleNamespace(clubs=lambda: [])
            from_compact = mapper._compute_division_benchmarks(
                fake_save, 101, {101, 102}, "Test League", "club_and_division",
                compact_index=compact_index,
            )
            from_direct = mapper._compute_division_benchmarks(
                fake_save, 101, {101, 102}, "Test League", "club_and_division",
                compact_index=None,
            )
            self.assertEqual(from_compact, from_direct)
            self.assertEqual(from_compact["clubCount"], 2)
            self.assertEqual(from_compact["byPositionGroup"]["GK"]["sampleSize"], 1)
            self.assertEqual(from_compact["byPositionGroup"]["GK"]["medianWeeklyWage"], 4000)
            self.assertEqual(from_compact["byPositionGroup"]["FWD"]["medianWeeklyWage"], 16000)
        finally:
            mapper._fmsave_adapter.iter_division_players_fast = orig_iter_div

    def test_stage4_step_league_table_uses_compact_index_without_opening_gamedb_and_clears_state(self) -> None:
        """Deferred Stage 4 benchmarks must not reopen game_db or call player_records when compact index exists."""
        import fm_fmsave_adapter as adapter

        opened_sections: list[str] = []
        player_records_calls = 0

        class _GuardCtx:
            def section(self, name: str):
                opened_sections.append(name)
                raise AssertionError(f"game_db should not be opened in Stage 4 (tried {name})")

            def player_records(self):
                nonlocal player_records_calls
                player_records_calls += 1
                raise AssertionError("player_records() should not be called in Stage 4")

        compact_rec_101 = adapter.COMPACT_BENCHMARK_RECORD_STRUCT.pack(
            1, 8000, 14, 13, 15, 14, 12, 11, 16, 15, 7, 13
        )
        compact_rec_102 = adapter.COMPACT_BENCHMARK_RECORD_STRUCT.pack(
            2, 12000, 13, 14, 16, 15, 17, 16, 12, 11, 11, 15
        )
        compact_index = {
            101: bytearray(compact_rec_101),
            102: bytearray(compact_rec_102),
        }

        row_101 = SimpleNamespace(
            club_uid=101,
            club_name="Club A",
            team_slot=0,
            team_id=1010,
            position=1,
            played=10,
            won=7,
            drawn=2,
            lost=1,
            goals_for=20,
            goals_against=8,
            goal_difference=12,
            points=23,
        )
        row_102 = SimpleNamespace(
            club_uid=102,
            club_name="Club B",
            team_slot=0,
            team_id=1020,
            position=2,
            played=10,
            won=6,
            drawn=2,
            lost=2,
            goals_for=18,
            goals_against=10,
            goal_difference=8,
            points=20,
        )
        fake_lt = SimpleNamespace(
            competition_id=50,
            competition_name="First Division",
            club_count=2,
            rows=[row_101, row_102],
        )

        orig_fast_lt = mapper._extract_club_league_table_and_rules_fast
        orig_evict_span = mapper._evict_finished_span_phase_cache
        orig_evict_player = mapper._evict_finished_player_phase_cache
        evict_player_calls = 0
        try:
            mapper._extract_club_league_table_and_rules_fast = lambda _s, _c: (
                fake_lt,
                row_101,
                {},
            )
            mapper._evict_finished_span_phase_cache = lambda _s: None

            def _track_evict(_s):
                nonlocal evict_player_calls
                evict_player_calls += 1

            mapper._evict_finished_player_phase_cache = _track_evict
            mapper._STATE.update(
                {
                    "save": SimpleNamespace(_context=_GuardCtx(), clubs=lambda: []),
                    "club_uid": 101,
                    "club_division_id": 50,
                    "import_scope": "club_and_division",
                    "fast_sync": False,
                    "defer_division_benchmarks": True,
                    "compact_club_benchmarks": compact_index,
                    "competition_rules": {},
                    "division_benchmarks": None,
                    "comp_name_by_id": {50: "First Division"},
                    "played_matches": [],
                    "upcoming_fixtures": [],
                }
            )

            mapper.step_league_table()

            self.assertEqual(opened_sections, [])
            self.assertEqual(player_records_calls, 0)
            self.assertEqual(evict_player_calls, 0)
            self.assertIsNone(mapper._STATE.get("compact_club_benchmarks"))
            self.assertFalse(mapper._STATE.get("defer_division_benchmarks"))
            bm = mapper._STATE.get("division_benchmarks")
            self.assertIsNotNone(bm)
            self.assertEqual(bm["clubCount"], 2)
            self.assertEqual(bm["byPositionGroup"]["DEF"]["sampleSize"], 1)
            self.assertEqual(bm["byPositionGroup"]["DEF"]["medianWeeklyWage"], 8000)
            self.assertEqual(bm["byPositionGroup"]["MID"]["medianWeeklyWage"], 12000)
            self.assertEqual(bm["competitionName"], "First Division")

            # Verify step_close() also clears compact_club_benchmarks
            mapper._STATE["compact_club_benchmarks"] = {101: bytearray(compact_rec_101)}
            mapper.step_close()
            self.assertIsNone(mapper._STATE.get("compact_club_benchmarks"))
        finally:
            mapper._extract_club_league_table_and_rules_fast = orig_fast_lt
            mapper._evict_finished_span_phase_cache = orig_evict_span
            mapper._evict_finished_player_phase_cache = orig_evict_player


class _FakeSuspensionScope(StrEnum):
    EUROPE = "europe"
    LEAGUE = "league"
    CUP = "cup"
    ALL = "all"


class _FakeMatchOutcome(StrEnum):
    WIN = "win"
    DRAW = "draw"
    LOSS = "loss"


class TestSuspensionScopeAndFallback(unittest.TestCase):
    def test_normalize_suspension_scope_recognizes_europe_token(self) -> None:
        self.assertEqual(mapper._normalize_suspension_scope("", _FakeSuspensionScope.EUROPE), "continental")
        self.assertEqual(mapper._normalize_suspension_scope("", "europe"), "continental")
        self.assertEqual(mapper._normalize_suspension_scope("UEFA Champions League", None), "continental")
        self.assertEqual(mapper._normalize_suspension_scope("UEFA Europa League", None), "continental")
        self.assertEqual(mapper._normalize_suspension_scope("FA Cup", _FakeSuspensionScope.CUP), "cup")
        self.assertEqual(mapper._normalize_suspension_scope("", _FakeSuspensionScope.ALL), "all")
        self.assertEqual(mapper._normalize_suspension_scope("Premier League", _FakeSuspensionScope.LEAGUE), "league")

    def test_append_suspension_ban_classifies_unnamed_europe_ban_as_continental(self) -> None:
        results: list[dict[str, object]] = []
        seen: set[tuple[int, str, int]] = set()
        players = {101: "Alice", 102: "Bob", 103: "Carol", 104: "Dan"}

        # Unnamed SuspensionScope.EUROPE ban -> continental / "European Competition"
        euro_ban = SimpleNamespace(
            competition_id=None,
            competition_name=None,
            scope=_FakeSuspensionScope.EUROPE,
            matches_remaining=2,
            reason="Red Card",
        )
        self.assertTrue(mapper._append_suspension_ban(euro_ban, 101, players, {}, seen, results))
        # Duplicate is deduplicated
        self.assertFalse(mapper._append_suspension_ban(euro_ban, 101, players, {}, seen, results))

        # Named UEFA competition preserves exact competition name
        ucl_ban = SimpleNamespace(
            competition_id=500,
            competition_name=None,
            scope=_FakeSuspensionScope.EUROPE,
            matches_remaining=1,
            reason="Yellow Cards",
        )
        self.assertTrue(
            mapper._append_suspension_ban(ucl_ban, 102, players, {500: "UEFA Champions League"}, seen, results)
        )

        # Named cup ban remains cup
        cup_ban = SimpleNamespace(
            competition_id=None,
            competition_name="Croky Cup",
            scope=_FakeSuspensionScope.CUP,
            matches_remaining=1,
            reason="Two Bookings",
        )
        self.assertTrue(mapper._append_suspension_ban(cup_ban, 103, players, {}, seen, results))

        # Unnamed domestic league ban keeps "Domestic League" / "league"
        league_ban = SimpleNamespace(
            competition_id=None,
            competition_name=None,
            scope=_FakeSuspensionScope.LEAGUE,
            matches_remaining=3,
            reason="Violent Conduct",
        )
        self.assertTrue(mapper._append_suspension_ban(league_ban, 104, players, {}, seen, results))

        self.assertEqual(len(results), 4)
        self.assertEqual(results[0]["scope"], "continental")
        self.assertEqual(results[0]["competitionName"], "European Competition")
        self.assertEqual(results[1]["scope"], "continental")
        self.assertEqual(results[1]["competitionName"], "UEFA Champions League")
        self.assertEqual(results[2]["scope"], "cup")
        self.assertEqual(results[2]["competitionName"], "Croky Cup")
        self.assertEqual(results[3]["scope"], "league")
        self.assertEqual(results[3]["competitionName"], "Domestic League")


class TestLeagueTableFormDerivation(unittest.TestCase):
    def test_step_league_table_derives_form_from_matches_and_preserves_legacy_form(self) -> None:
        row_short = SimpleNamespace(
            club_uid=101,
            club_name="Short Matches FC",
            position=1,
            played=3,
            won=2,
            drawn=1,
            lost=0,
            goals_for=6,
            goals_against=2,
            points=7,
            matches=[
                SimpleNamespace(outcome=_FakeMatchOutcome.WIN),
                SimpleNamespace(outcome=_FakeMatchOutcome.DRAW),
                SimpleNamespace(outcome=None),
                SimpleNamespace(outcome="cancelled"),
                SimpleNamespace(outcome=_FakeMatchOutcome.WIN),
            ],
        )
        row_long = SimpleNamespace(
            club_uid=102,
            club_name="Long Matches FC",
            position=2,
            played=7,
            won=4,
            drawn=1,
            lost=2,
            goals_for=12,
            goals_against=8,
            points=13,
            matches=[
                SimpleNamespace(outcome=_FakeMatchOutcome.LOSS),
                SimpleNamespace(outcome=_FakeMatchOutcome.LOSS),
                SimpleNamespace(outcome=_FakeMatchOutcome.WIN),
                SimpleNamespace(outcome=_FakeMatchOutcome.DRAW),
                SimpleNamespace(outcome=_FakeMatchOutcome.WIN),
                SimpleNamespace(outcome=_FakeMatchOutcome.WIN),
                SimpleNamespace(outcome=_FakeMatchOutcome.LOSS),
            ],
        )
        row_empty = SimpleNamespace(
            club_uid=103,
            club_name="Empty Matches FC",
            position=3,
            played=0,
            won=0,
            drawn=0,
            lost=0,
            goals_for=0,
            goals_against=0,
            points=0,
            matches=[],
        )
        row_legacy = SimpleNamespace(
            club_uid=104,
            club_name="Legacy Form FC",
            position=4,
            played=4,
            won=2,
            drawn=1,
            lost=1,
            goals_for=5,
            goals_against=4,
            points=7,
            form=["w", "d", "l", "w"],
        )
        fake_lt = SimpleNamespace(
            competition_id=50,
            competition_name="First Division",
            club_count=4,
            rows=[row_short, row_long, row_empty, row_legacy],
        )

        orig_fast_lt = mapper._extract_club_league_table_and_rules_fast
        orig_evict_span = mapper._evict_finished_span_phase_cache
        orig_evict_player = mapper._evict_finished_player_phase_cache
        saved_state = dict(mapper._STATE)
        try:
            mapper._extract_club_league_table_and_rules_fast = lambda _s, _c: (fake_lt, row_short, {})
            mapper._evict_finished_span_phase_cache = lambda _s: None
            mapper._evict_finished_player_phase_cache = lambda _s: None
            mapper._STATE.update(
                {
                    "save": SimpleNamespace(clubs=lambda: []),
                    "club_uid": 101,
                    "club_division_id": 50,
                    "import_scope": "club_only",
                    "fast_sync": True,
                    "defer_division_benchmarks": False,
                    "compact_club_benchmarks": None,
                    "competition_rules": {},
                    "division_benchmarks": None,
                    "comp_name_by_id": {50: "First Division"},
                    "played_matches": [],
                    "upcoming_fixtures": [],
                }
            )

            mapper.step_league_table()

            rows_by_uid = {r["clubUid"]: r for r in mapper._STATE["league_standing"]["rows"]}
            self.assertEqual(rows_by_uid[101]["form"], ["W", "D", "W"])
            self.assertEqual(rows_by_uid[102]["form"], ["W", "D", "W", "W", "L"])
            self.assertEqual(rows_by_uid[103]["form"], [])
            self.assertEqual(rows_by_uid[104]["form"], ["W", "D", "L", "W"])
        finally:
            mapper._extract_club_league_table_and_rules_fast = orig_fast_lt
            mapper._evict_finished_span_phase_cache = orig_evict_span
            mapper._evict_finished_player_phase_cache = orig_evict_player
            mapper._STATE.clear()
            mapper._STATE.update(saved_state)


class TestStepFixturesTeamMatchStatsDelegation(unittest.TestCase):
    def test_step_fixtures_full_sync_skips_team_match_stats_and_avoids_colliding_team_id_corruption(self) -> None:
        tms_calls = 0

        def _fail_if_called() -> list[object]:
            nonlocal tms_calls
            tms_calls += 1
            return [SimpleNamespace(team_id=500, date=date(2027, 3, 1))]

        fixtures = [
            SimpleNamespace(
                id="m1",
                date=date(2027, 3, 1),
                home_club_uid=500,
                home_team_slot=0,
                away_club_uid=600,
                away_team_slot=0,
                home_club_name="My Club",
                away_club_name="Rival FC",
                competition_id=10,
                competition_name=None,
                is_friendly=False,
                played=True,
                home_goals=2,
                away_goals=1,
            ),
        ]
        sentinel_tms = [{"matchId": "existing", "opponent": "Real Opponent"}]

        orig_fast_fix = mapper._extract_club_fixtures_fast
        saved_state = dict(mapper._STATE)
        try:
            mapper._extract_club_fixtures_fast = lambda _s, _c: None
            mapper._STATE.update(
                {
                    "save": SimpleNamespace(
                        team_match_stats=_fail_if_called,
                        fixtures=lambda: fixtures,
                    ),
                    "club_uid": 500,
                    "first_team_id": 9999,
                    "game_date": date(2027, 3, 15),
                    "comp_name_by_id": {10: "First Division"},
                    "team_match_stats": list(sentinel_tms),
                    "played_matches": [],
                    "upcoming_fixtures": [],
                    "warnings": [],
                    "step_timings_ms": {},
                }
            )

            res = json.loads(mapper.step_fixtures(fast_sync=False))

            self.assertEqual(tms_calls, 0, "step_fixtures must not scan save.team_match_stats()")
            self.assertEqual(mapper._STATE["team_match_stats"], sentinel_tms)
            self.assertEqual(res["playedCount"], 1)
            self.assertEqual(res["upcomingCount"], 0)
            played = mapper._STATE["played_matches"][0]
            self.assertEqual(played["opponent"], "Rival FC")
            self.assertIsNone(played["xGFor"])
            self.assertIsNone(played["xGAgainst"])
            self.assertIsNone(played["possession"])
            self.assertIsNone(played["passCompletion"])
            self.assertIsNone(played["shotsFor"])
        finally:
            mapper._extract_club_fixtures_fast = orig_fast_fix
            mapper._STATE.clear()
            mapper._STATE.update(saved_state)


if __name__ == "__main__":
    unittest.main()
