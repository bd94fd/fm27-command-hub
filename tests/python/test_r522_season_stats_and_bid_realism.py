"""Unit tests for Roadmap R522 — Recruitment target season stats & bid/reputation metadata."""

from __future__ import annotations

from contextlib import contextmanager
from datetime import date
import importlib.util
import os
import sys
import types
import unittest
from unittest import mock

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
PUBLIC_DIR = os.path.join(REPO_ROOT, "public")


def _install_stub_fmsave() -> types.ModuleType:
    if "fmsave" in sys.modules:
        return sys.modules["fmsave"]
    try:
        import fmsave

        return fmsave
    except Exception:
        pass
    mod = types.ModuleType("fmsave")
    mod.__version__ = "0.20.0"
    mod.open = lambda *_a, **_kw: None  # type: ignore[attr-defined]
    sys.modules["fmsave"] = mod
    return mod


def _load_module(name: str, file_path: str) -> types.ModuleType:
    if name in sys.modules:
        return sys.modules[name]
    spec = importlib.util.spec_from_file_location(name, file_path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


_install_stub_fmsave()
mapper = _load_module("fm_save_mapper_r522_test", os.path.join(PUBLIC_DIR, "fm-save-mapper.py"))


@contextmanager
def _isolated_mapper_state():
    saved = dict(mapper._STATE)
    try:
        for k in list(mapper._STATE.keys()):
            if isinstance(mapper._STATE[k], list):
                mapper._STATE[k] = []
            elif isinstance(mapper._STATE[k], dict):
                mapper._STATE[k] = {}
            elif isinstance(mapper._STATE[k], set):
                mapper._STATE[k] = set()
            elif isinstance(mapper._STATE[k], bool):
                mapper._STATE[k] = False
            else:
                mapper._STATE[k] = None
        yield mapper._STATE
    finally:
        mapper._STATE.clear()
        mapper._STATE.update(saved)


class _DummyRep:
    def __init__(self, current: int):
        self.current = current
        self.home = current
        self.world = current


class _DummyContract:
    def __init__(self, club_uid: int, squad_status: str = "Important Player"):
        self.club_uid = club_uid
        self.wage = 45000
        self.end = date(2028, 6, 30)
        self.squad_status = squad_status
        self.clauses = []


class _DummyPlayer:
    def __init__(
        self,
        uid: int,
        name: str,
        *,
        club_uid: int = 500,
        reputation: int = 7200,
        club_reputation: int = 7400,
        club_country: str = "England",
        squad_status: str = "Important Player",
    ):
        self.uid = uid
        self.name = name
        self.age = 23
        self.nationality = "England"
        self.club_uid = club_uid
        self.club_name = "Brighton"
        self.reputation = _DummyRep(reputation)
        self.player_reputation = reputation
        self.club_reputation = club_reputation
        self.club_country = club_country
        self.current_ability = 152  # MUST NEVER BE EXPOSED
        self.potential_ability = 175  # MUST NEVER BE EXPOSED
        self.transfer_value = 28_000_000
        self.contract = _DummyContract(club_uid, squad_status=squad_status)
        self.positions = {"ST": 20}
        self.attributes = types.SimpleNamespace(
            finishing=15,
            dribbling=14,
            first_touch=14,
            passing=13,
            pace=16,
            acceleration=15,
            determination=15,
        )


def _make_stat_row(
    uid: int,
    *,
    minutes: int,
    starts: int = 0,
    sub_apps: int = 0,
    average_rating: float | None = None,
    goals: int = 0,
    expected_goals: float | None = None,
    assists: int = 0,
    expected_assists: float | None = None,
    key_passes: int = 0,
    tackles_completed: int = 0,
    interceptions: int = 0,
) -> types.SimpleNamespace:
    return types.SimpleNamespace(
        player_uid=uid,
        kind="overall",
        team_slot=0,
        season_year=2026,
        minutes=minutes,
        starts=starts,
        substitute_appearances=sub_apps,
        sub_apps=sub_apps,
        average_rating=average_rating,
        goals=goals,
        expected_goals=expected_goals,
        assists=assists,
        expected_assists=expected_assists,
        key_passes=key_passes,
        tackles_completed=tackles_completed,
        interceptions=interceptions,
    )


class TestR522SeasonStatsAndBidRealism(unittest.TestCase):
    def test_build_shortlist_target_dict_attaches_reputation_and_scrubs_ca_pa(self) -> None:
        player = _DummyPlayer(
            7001,
            "Matteo Conti",
            club_uid=500,
            reputation=7150,
            club_reputation=7400,
            club_country="England",
            squad_status="Star Player",
        )

        target = mapper._build_shortlist_target_dict(player, date(2026, 8, 1), {})

        self.assertIsNotNone(target)
        assert target is not None
        self.assertEqual(target["playerReputation"], 7150)
        self.assertEqual(target["clubReputation"], 7400)
        self.assertEqual(target["squadStatus"], "Star Player")
        self.assertEqual(target["clubCountry"], "England")
        # Strict zero CA/PA compliance
        forbidden = {
            "ca",
            "pa",
            "currentAbility",
            "potentialAbility",
            "current_ability",
            "potential_ability",
        }
        self.assertTrue(forbidden.isdisjoint(target.keys()))

    def test_payload_meta_exports_managed_club_reputation(self) -> None:
        with _isolated_mapper_state() as state:
            state["club_reputation"] = 7850
            state["meta"] = {"clubName": "Arsenal", "saveDate": "2026-08-01"}
            state["players_out"] = []
            state["recruitment_targets"] = []

            payload = mapper._build_current_payload()
            self.assertEqual(payload["meta"]["clubReputation"], 7850)

    def test_step_4_1_season_stats_attaches_target_stats_and_peer_median(self) -> None:
        with _isolated_mapper_state() as state:
            state["fast_sync"] = False
            state["meta"] = {"clubName": "Arsenal"}
            state["players_out"] = []
            state["loans_out"] = []
            state["squad_uids"] = set()
            state["loans_out_uids"] = set()
            state["save"] = object()
            state["club_uid"] = 100
            state["game_date"] = date(2026, 12, 1)

            state["recruitment_targets"] = [
                {"uid": 9001, "name": "Target One"},
                {"uid": 9002, "name": "Target Two"},
                {"uid": 9003, "name": "Target Three"},
                {"uid": 9004, "name": "Target Four"},
                {"uid": 9005, "name": "Target Five"},
                {"uid": 9006, "name": "Low Minutes Target"},
                {"uid": 9007, "name": "Zero Minutes Target"},
                {"uid": 9008, "name": "Small League Target"},
            ]
            state["target_league_by_uid"] = {
                9001: "comp:10",
                9002: "comp:10",
                9003: "comp:10",
                9004: "comp:10",
                9005: "comp:10",
                9006: "comp:10",
                9007: "comp:10",
                9008: "comp:99",  # Only 1 player in comp:99 -> < 5 peers -> None median
            }

            fast_rows = [
                _make_stat_row(
                    9001,
                    minutes=1800,
                    starts=20,
                    sub_apps=2,
                    average_rating=7.40,
                    goals=14,
                    expected_goals=11.2,
                    assists=6,
                    expected_assists=5.0,
                    key_passes=36,
                    tackles_completed=18,
                    interceptions=12,
                ),
                _make_stat_row(9002, minutes=1500, starts=17, sub_apps=1, average_rating=7.10, goals=5),
                _make_stat_row(9003, minutes=1200, starts=14, sub_apps=0, average_rating=7.00, goals=3),
                _make_stat_row(9004, minutes=900, starts=10, sub_apps=0, average_rating=6.90, goals=2),
                _make_stat_row(9005, minutes=600, starts=7, sub_apps=1, average_rating=6.80, goals=1),
                _make_stat_row(
                    9006,
                    minutes=270,
                    starts=3,
                    sub_apps=0,
                    average_rating=7.60,
                    goals=3,
                    expected_goals=1.1,
                ),
                _make_stat_row(9007, minutes=0, starts=0, sub_apps=0, average_rating=None, goals=0),
                _make_stat_row(9008, minutes=1200, starts=14, sub_apps=0, average_rating=7.25, goals=6),
            ]

            with mock.patch.object(mapper, "_extract_club_season_stats_fast", return_value=fast_rows):
                mapper.step_4_1_season_stats()

            by_uid = {t["uid"]: t for t in state["recruitment_targets"]}

            s1 = by_uid[9001]["seasonStats"]
            self.assertEqual(s1["minutes"], 1800)
            self.assertEqual(s1["starts"], 20)
            self.assertEqual(s1["subApps"], 2)
            self.assertAlmostEqual(s1["averageRating"], 7.40, places=2)
            self.assertAlmostEqual(s1["goalsPer90"], 0.70, places=2)
            self.assertAlmostEqual(s1["assistsPer90"], 0.30, places=2)
            self.assertAlmostEqual(s1["xGPer90"], 0.56, places=2)
            self.assertAlmostEqual(s1["xAPer90"], 0.25, places=2)
            self.assertAlmostEqual(s1["keyPassesPer90"], 1.80, places=2)
            self.assertAlmostEqual(s1["tacklesIntPer90"], 1.50, places=2)
            self.assertAlmostEqual(s1["goalsMinusXg"], 2.8, places=2)
            self.assertAlmostEqual(s1["assistsMinusXa"], 1.0, places=2)
            # Median of [6.80, 6.90, 7.00, 7.10, 7.40] = 7.00
            self.assertAlmostEqual(s1["leaguePeerMedianRating"], 7.00, places=2)
            self.assertAlmostEqual(s1["ratingVsLeaguePeer"], 0.40, places=2)

            # < 450 mins: ratingVsLeaguePeer must be None
            s6 = by_uid[9006]["seasonStats"]
            self.assertEqual(s6["minutes"], 270)
            self.assertIsNone(s6["ratingVsLeaguePeer"])

            # 0 mins: per-90 rates must be None (no ZeroDivisionError)
            s7 = by_uid[9007]["seasonStats"]
            self.assertEqual(s7["minutes"], 0)
            self.assertIsNone(s7["goalsPer90"])
            self.assertIsNone(s7["assistsPer90"])

            # < 5 same-league peers: leaguePeerMedianRating & ratingVsLeaguePeer must be None
            s8 = by_uid[9008]["seasonStats"]
            self.assertIsNone(s8["leaguePeerMedianRating"])
            self.assertIsNone(s8["ratingVsLeaguePeer"])

    def test_step_4_1_season_stats_skipped_in_fast_sync(self) -> None:
        with _isolated_mapper_state() as state:
            state["fast_sync"] = True
            state["recruitment_targets"] = [{"uid": 9001, "name": "Target One"}]
            mapper.step_4_1_season_stats()
            self.assertNotIn("seasonStats", state["recruitment_targets"][0])


if __name__ == "__main__":
    unittest.main()
