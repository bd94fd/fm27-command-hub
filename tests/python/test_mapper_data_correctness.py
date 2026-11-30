"""Unit tests for the mapper's scale, enum, market-value, and injury semantics.

These cover the small pure helpers that decide what the UI shows for condition,
sharpness, transfer value, potential, and injuries. No .fm save is required: the
helpers take plain values or duck-typed rows, so a regression shows up in CI
instead of on someone's 250 MB upload.
"""

from __future__ import annotations

import importlib.util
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
    mod.__version__ = "0.14.4"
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
        except Exception:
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
        captured: dict[str, object] = {}
        orig_fast_lt = mapper._extract_club_league_table_and_rules_fast
        orig_compute = mapper._compute_division_benchmarks
        try:
            fake_lt = SimpleNamespace(
                competition_name="Eerste Nationale VV",
                rows=[
                    SimpleNamespace(club_uid=1001),
                    SimpleNamespace(club_uid=1002),
                    SimpleNamespace(club_uid=1003),
                ],
            )
            mapper._extract_club_league_table_and_rules_fast = (
                lambda save, cid: (fake_lt, None, None)
            )

            def fake_compute(save, cid, div_uids, comp_name, scope):
                captured["div_uids"] = set(div_uids)
                captured["comp_name"] = comp_name
                captured["scope"] = scope
                return {"competitionName": comp_name, "clubCount": len(div_uids)}

            mapper._compute_division_benchmarks = fake_compute
            mapper._STATE.update(
                {
                    "save": SimpleNamespace(clubs=lambda: []),
                    "club_uid": 1001,
                    "club_div_id": None,
                    "import_scope": "club_and_division",
                    "fast_sync": False,
                    "game_db_cm": object(),  # open game_db borrow in Stage 3
                    "prefetched_sponsorships": [],
                    "selections": {"items": []},
                    "set_pieces": {"routines": []},
                    "competition_rules": {},
                    "comp_map": {},
                    "players": [],
                }
            )
            mapper.step_3_3_secondary_ops(fast_sync=False)
            self.assertEqual(captured.get("div_uids"), {1001, 1002, 1003})
            self.assertEqual(captured.get("comp_name"), "Eerste Nationale VV")
            self.assertEqual(
                mapper._STATE.get("division_benchmarks"),
                {"competitionName": "Eerste Nationale VV", "clubCount": 3},
            )
        finally:
            mapper._extract_club_league_table_and_rules_fast = orig_fast_lt
            mapper._compute_division_benchmarks = orig_compute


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


if __name__ == "__main__":
    unittest.main()
