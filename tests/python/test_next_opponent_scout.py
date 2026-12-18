"""Unit tests for R448 nextOpponentScout extraction in public/fm-save-mapper.py."""

from __future__ import annotations

import importlib.util
import os
import sys
import types
import unittest
from datetime import date
from types import SimpleNamespace
from unittest import mock

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
PUBLIC_DIR = os.path.join(REPO_ROOT, "public")


def _load_mapper() -> types.ModuleType:
    if "fm_save_mapper_under_test" in sys.modules:
        return sys.modules["fm_save_mapper_under_test"]
    if "fmsave" not in sys.modules:
        try:
            import fmsave  # noqa: F401
        except Exception:
            mod = types.ModuleType("fmsave")
            mod.__version__ = "0.18.6"
            mod.open = lambda *_a, **_kw: None  # type: ignore[attr-defined]
            sys.modules["fmsave"] = mod
    spec = importlib.util.spec_from_file_location(
        "fm_save_mapper_under_test", os.path.join(PUBLIC_DIR, "fm-save-mapper.py")
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules["fm_save_mapper_under_test"] = module
    spec.loader.exec_module(module)
    return module


mapper = _load_mapper()


def _collect_all_keys(node: object) -> set[str]:
    keys: set[str] = set()
    if isinstance(node, dict):
        for k, v in node.items():
            keys.add(str(k))
            keys.update(_collect_all_keys(v))
    elif isinstance(node, (list, tuple)):
        for item in node:
            keys.update(_collect_all_keys(item))
    return keys


def _make_player(
    uid: int,
    name: str,
    club_uid: int,
    pos: str,
    *,
    apps: int = 20,
    condition: int = 92,
    pace: int = 14,
    passing: int = 15,
    tackling: int = 13,
    heading: int = 12,
    stamina: int = 14,
    decisions: int = 15,
    injuries: list[object] | None = None,
    suspensions: list[object] | None = None,
) -> SimpleNamespace:
    attrs = SimpleNamespace(
        pace=pace,
        acceleration=pace,
        passing=passing,
        vision=passing,
        first_touch=passing,
        technique=passing,
        tackling=tackling,
        marking=tackling,
        positioning=tackling,
        jumping_reach=heading,
        heading=heading,
        bravery=heading,
        stamina=stamina,
        strength=stamina,
        balance=stamina,
        agility=stamina,
        natural_fitness=stamina,
        decisions=decisions,
        anticipation=decisions,
        composure=decisions,
        concentration=decisions,
        work_rate=decisions,
        teamwork=decisions,
        # Prohibited fields injected to prove zero leakage
        ca=165,
        pa=180,
        current_ability=165,
        potential_ability=180,
        internal_reliability=14,
        hidden_personality=17,
    )
    return SimpleNamespace(
        uid=uid,
        name=name,
        club_uid=club_uid,
        position=pos,
        natural_positions=[pos],
        appearances=apps,
        condition=condition,
        attributes=attrs,
        injuries=injuries or [],
        suspensions=suspensions or [],
        ca=165,
        pa=180,
        current_ability=165,
        potential_ability=180,
        internal_reliability=14,
        hidden_personality=17,
    )


class _StubSave:
    def __init__(
        self,
        *,
        fixtures: list[object] | None = None,
        players: list[object] | None = None,
        injuries: list[object] | None = None,
        suspensions: list[object] | None = None,
    ) -> None:
        self._fixtures = fixtures or []
        self._players = players or []
        self._injuries = injuries or []
        self._suspensions = suspensions or []
        self._context = SimpleNamespace(_cache={})

    def fixtures(self) -> list[object]:
        return list(self._fixtures)

    def players(self) -> list[object]:
        return list(self._players)

    def injuries(self) -> list[object]:
        return list(self._injuries)

    def suspensions(self) -> list[object]:
        return list(self._suspensions)

    def close(self) -> None:
        pass


class TestNextOpponentScout(unittest.TestCase):
    def setUp(self) -> None:
        mapper.step_close()

    def tearDown(self) -> None:
        mapper.step_close()

    def test_full_sync_extracts_last5_absences_and_visible_attributes_with_zero_ca_pa(self) -> None:
        opp_uid = 602
        game_dt = date(2027, 3, 14)

        opp_fixtures = [
            SimpleNamespace(
                date=date(2027, 3, 10),
                played=True,
                home_club_uid=opp_uid,
                away_club_uid=701,
                home_team_slot=0,
                away_team_slot=0,
                home_club_name="Arsenal",
                away_club_name="Chelsea",
                home_goals=2,
                away_goals=0,
                competition_id=11,
                competition_name="Premier League",
                is_friendly=False,
            ),
            SimpleNamespace(
                date=date(2027, 3, 5),
                played=True,
                home_club_uid=702,
                away_club_uid=opp_uid,
                home_team_slot=0,
                away_team_slot=0,
                home_club_name="Fulham",
                away_club_name="Arsenal",
                home_goals=1,
                away_goals=1,
                competition_id=11,
                competition_name="Premier League",
                is_friendly=False,
            ),
            SimpleNamespace(
                date=date(2027, 2, 28),
                played=True,
                home_club_uid=opp_uid,
                away_club_uid=703,
                home_team_slot=0,
                away_team_slot=0,
                home_club_name="Arsenal",
                away_club_name="Liverpool",
                home_goals=0,
                away_goals=1,
                competition_id=11,
                competition_name="Premier League",
                is_friendly=False,
            ),
        ]

        injured_star = _make_player(
            9001,
            "Bukayo Saka",
            opp_uid,
            "AMR",
            pace=18,
            passing=18,
            injuries=[
                SimpleNamespace(
                    type_name="Hamstring strain",
                    date=date(2027, 3, 29),
                    kind="current",
                )
            ],
        )
        suspended_mid = _make_player(
            9002,
            "Declan Rice",
            opp_uid,
            "DM",
            tackling=19,
            suspensions=[
                SimpleNamespace(
                    matches_remaining=1,
                    competition_name="Premier League",
                    reason="10 yellow cards",
                )
            ],
        )
        fit_gk = _make_player(9003, "David Raya", opp_uid, "GK", pace=8, passing=19)
        fit_outfield_1 = _make_player(
            9004,
            "Martin Odegaard",
            opp_uid,
            "AMC",
            apps=28,
            pace=14,
            passing=17,
            tackling=12,
            heading=10,
            stamina=15,
            decisions=17,
        )
        fit_outfield_2 = _make_player(
            9005,
            "William Saliba",
            opp_uid,
            "DC",
            apps=27,
            pace=16,
            passing=13,
            tackling=18,
            heading=16,
            stamina=15,
            decisions=15,
        )

        save = _StubSave(
            fixtures=opp_fixtures,
            players=[injured_star, suspended_mid, fit_gk, fit_outfield_1, fit_outfield_2],
        )

        with mock.patch.object(mapper, "_extract_club_fixtures_fast", return_value=None):
            last5, fix_trunc = mapper._extract_opponent_last5_results(
                save, opp_uid, game_dt, {11: "Premier League"}
            )
        self.assertFalse(fix_trunc)
        self.assertEqual(len(last5), 3)
        self.assertEqual(last5[0]["result"], "W")
        self.assertEqual(last5[0]["score"], "2-0")
        self.assertEqual(last5[1]["result"], "D")
        self.assertEqual(last5[1]["score"], "1-1")
        self.assertEqual(last5[2]["result"], "L")
        self.assertEqual(last5[2]["score"], "0-1")

        with mock.patch.object(mapper, "_fmsave_adapter", None):
            scout = mapper._extract_next_opponent_scout(
                save,
                opp_uid,
                "Arsenal",
                game_dt,
                last5_results=last5,
                fast_sync=False,
            )

        assert scout is not None
        self.assertEqual(scout["clubUid"], opp_uid)
        self.assertEqual(scout["clubName"], "Arsenal")
        self.assertEqual(scout["source"], "full_sync")
        self.assertEqual(len(scout["last5Results"]), 3)
        self.assertEqual(len(scout["absences"]), 2)
        absence_kinds = {a["playerName"]: a["kind"] for a in scout["absences"]}
        self.assertEqual(absence_kinds, {"Bukayo Saka": "injured", "Declan Rice": "suspended"})

        # Outfield averages must exclude GK, injured Saka, and suspended Rice -> average of Odegaard & Saliba
        attrs = scout["outfieldAttributes"]
        assert attrs is not None
        self.assertEqual(attrs["sampleSize"], 2)
        self.assertEqual(attrs["pace"], 15.0)
        self.assertEqual(attrs["passing"], 15.0)
        self.assertEqual(attrs["defending"], 15.0)
        self.assertEqual(attrs["aerial"], 13.0)
        self.assertEqual(attrs["physical"], 15.0)
        self.assertEqual(attrs["mental"], 16.0)

        # Verify zero prohibited CA/PA/hidden keys in nextOpponentScout and final payload
        mapper._STATE["next_opponent_scout"] = scout
        payload = mapper._build_current_payload()
        scout_keys = _collect_all_keys(payload["nextOpponentScout"])
        prohibited = [k for k in scout_keys if mapper._PROHIBITED_CA_PA_KEY_RE.match(k)]
        self.assertEqual(prohibited, [])

    def test_fast_sync_skips_next_opponent_scout_cleanly(self) -> None:
        opp_uid = 602
        save = _StubSave(
            players=[_make_player(9004, "Martin Odegaard", opp_uid, "AMC")],
        )
        scout = mapper._extract_next_opponent_scout(
            save,
            opp_uid,
            "Arsenal",
            date(2027, 3, 14),
            fast_sync=True,
        )
        self.assertIsNone(scout)

        # Also verify step_fixtures skips opponent last5 when fast_sync=True
        mapper._STATE["save"] = save
        mapper._STATE["club_uid"] = 100
        mapper._STATE["fast_sync"] = True
        mapper._STATE["game_date"] = date(2027, 3, 14)
        save._fixtures = [
            SimpleNamespace(
                date=date(2027, 3, 21),
                played=False,
                home_club_uid=100,
                away_club_uid=opp_uid,
                home_team_slot=0,
                away_team_slot=0,
                home_club_name="Brighton",
                away_club_name="Arsenal",
                home_goals=None,
                away_goals=None,
                competition_id=11,
                competition_name="Premier League",
                is_friendly=False,
            )
        ]
        with mock.patch.object(mapper, "_extract_club_fixtures_fast", return_value=None):
            mapper.step_fixtures(fast_sync=True)
        self.assertIsNone(mapper._STATE["next_opponent_last5"])
        self.assertIsNone(mapper._STATE["next_opponent_scout"])

    def test_scan_budget_cap_records_warning_and_marks_truncated(self) -> None:
        opp_uid = 602
        many_players = [_make_player(10000 + i, f"Player {i}", 999, "MC") for i in range(600)]
        save = _StubSave(players=many_players)

        with mock.patch.object(mapper, "_fmsave_adapter", None):
            scout = mapper._extract_next_opponent_scout(
                save,
                opp_uid,
                "Arsenal",
                date(2027, 3, 14),
                budget_sec=0.0,
                fast_sync=False,
            )

        assert scout is not None
        self.assertTrue(scout.get("truncated"))
        self.assertTrue(
            any("next_opponent_scout:" in w and "budget" in w for w in mapper._STATE["warnings"])
        )

    def test_empty_outfield_attribute_groups_emit_none_not_zero(self) -> None:
        opp_uid = 602
        sparse_player = SimpleNamespace(
            uid=9101,
            name="Sparse Winger",
            club_uid=opp_uid,
            natural_positions=["AMR"],
            position="AMR",
            appearances=12,
            condition=90,
            attributes=SimpleNamespace(pace=16, acceleration=14),
            injuries=[],
        )
        save = _StubSave(players=[sparse_player])

        with mock.patch.object(mapper, "_fmsave_adapter", None):
            scout = mapper._extract_next_opponent_scout(
                save,
                opp_uid,
                "Arsenal",
                date(2027, 3, 14),
                fast_sync=False,
            )

        assert scout is not None
        attrs = scout["outfieldAttributes"]
        assert attrs is not None
        self.assertEqual(attrs["sampleSize"], 1)
        self.assertEqual(attrs["pace"], 15.0)
        self.assertIsNone(attrs["passing"])
        self.assertIsNone(attrs["defending"])
        self.assertIsNone(attrs["aerial"])
        self.assertIsNone(attrs["physical"])
        self.assertIsNone(attrs["mental"])


if __name__ == "__main__":
    unittest.main()
