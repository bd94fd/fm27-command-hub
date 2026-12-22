"""Unit tests for R716 bounded former-player ("Where Are They Now?") decoder lookup."""

from __future__ import annotations

import importlib.util
from pathlib import Path
from types import SimpleNamespace
import unittest


REPO_ROOT = Path(__file__).resolve().parents[2]


def _load_module(name: str, rel_path: str):
    spec = importlib.util.spec_from_file_location(name, REPO_ROOT / rel_path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


MAPPER = _load_module("fm_save_mapper_r716", "public/fm-save-mapper.py")


class TestR716FormerPlayersLookup(unittest.TestCase):
    def test_normalize_historical_player_uids_bounds_and_dedupes(self):
        self.assertEqual(
            MAPPER._normalize_historical_player_uids('[101, 202, 101, -5, 0, "bad"]'),
            [101, 202],
        )
        self.assertEqual(MAPPER._normalize_historical_player_uids("10, 20, 30"), [10, 20, 30])
        self.assertEqual(MAPPER._normalize_historical_player_uids(None), [])
        self.assertEqual(MAPPER._normalize_historical_player_uids(""), [])
        many = list(range(1, 300))
        normalized = MAPPER._normalize_historical_player_uids(many)
        self.assertEqual(len(normalized), MAPPER._MAX_FORMER_PLAYER_UIDS)
        self.assertEqual(normalized[0], 1)

    def test_build_former_player_dict_covers_active_loan_free_agent_and_zero_ca_pa(self):
        def _make_player(
            uid: int,
            name: str,
            club_uid: int | None,
            *,
            on_loan: bool = False,
            parent_club_uid: int | None = None,
            wage: int = 0,
            transfer_value: int | None = None,
        ):
            return SimpleNamespace(
                uid=uid,
                name=name,
                club_uid=club_uid,
                club_name="",
                age=25,
                on_loan=on_loan,
                parent_club_uid=parent_club_uid,
                wage=wage,
                transfer_value=transfer_value,
                transfer_value_state="ok" if transfer_value else "unset",
                current_ability=145,
                potential_ability=160,
                ca=145,
                pa=160,
                natural_positions=["ST (C)"],
                accomplished_positions=["AM (C)"],
                attributes=SimpleNamespace(
                    finishing=15,
                    passing=14,
                    pace=16,
                    acceleration=15,
                    stamina=15,
                    decisions=14,
                    anticipation=15,
                    composure=14,
                    first_touch=14,
                    technique=14,
                    work_rate=15,
                    determination=16,
                    leadership=13,
                ),
                appearances=18,
                goals=9,
                assists=4,
                average_rating=7.25,
            )

        club_by_uid = {
            10: SimpleNamespace(name="Club Brugge"),
            20: SimpleNamespace(name="Anderlecht"),
        }

        # 1. Active at new club
        p_active = _make_player(
            501,
            "Sold Striker",
            10,
            wage=12000,
            transfer_value=4_500_000,
        )
        d_active = MAPPER._build_former_player_dict(p_active, None, club_by_uid)
        self.assertIsNotNone(d_active)
        assert d_active is not None
        self.assertEqual(d_active["status"], "at_new_club")
        self.assertEqual(d_active["currentClub"], "Club Brugge")
        self.assertFalse(d_active["onLoan"])
        self.assertFalse(d_active["isFreeAgent"])
        self.assertEqual(d_active["marketValue"], 4_500_000)
        self.assertEqual(d_active["wagePw"], 12000)
        self.assertEqual(d_active["seasonStats"]["goals"], 9)
        self.assertIsInstance(d_active["ability"], float)
        self.assertGreaterEqual(d_active["ability"], 0.5)
        self.assertLessEqual(d_active["ability"], 5.0)
        self.assertNotIn("ca", d_active)
        self.assertNotIn("pa", d_active)
        self.assertNotIn("currentAbility", d_active)
        self.assertNotIn("potentialAbility", d_active)

        # 2. On loan at another club with parent club
        p_loan = _make_player(
            502,
            "Loaned Striker",
            20,
            on_loan=True,
            parent_club_uid=10,
            wage=8000,
            transfer_value=2_000_000,
        )
        d_loan = MAPPER._build_former_player_dict(p_loan, None, club_by_uid)
        self.assertIsNotNone(d_loan)
        assert d_loan is not None
        self.assertEqual(d_loan["status"], "on_loan")
        self.assertTrue(d_loan["onLoan"])
        self.assertEqual(d_loan["currentClub"], "Anderlecht")
        self.assertEqual(d_loan["parentClub"], "Club Brugge")

        # 3. Free agent
        p_free = _make_player(503, "Released Midfielder", None)
        d_free = MAPPER._build_former_player_dict(p_free, None, club_by_uid)
        self.assertIsNotNone(d_free)
        assert d_free is not None
        self.assertEqual(d_free["status"], "free_agent")
        self.assertTrue(d_free["isFreeAgent"])
        self.assertIsNone(d_free["currentClub"])

    def test_extract_former_players_lookup_marks_unmatched_uids_retired_or_removed(self):
        p_found = SimpleNamespace(
            uid=701,
            name="Moved Wingback",
            club_uid=10,
            club_name="",
            age=24,
            on_loan=False,
            wage=9500,
            transfer_value=1_800_000,
            transfer_value_state="ok",
            natural_positions=["D/WB (R)"],
            attributes=SimpleNamespace(pace=15, crossing=14, tackling=13),
        )

        class _FakeSave:
            def players(self):
                return [p_found]

        orig_clubs = MAPPER._STATE.get("club_meta_by_uid")
        try:
            MAPPER._STATE["club_meta_by_uid"] = {10: {"name": "KAA Gent"}}
            results = MAPPER._extract_former_players_lookup(
                save=_FakeSave(),
                game_date=None,
                historical_uids=[700, 701, 702],
                current_squad_uids={700},  # still at managed club -> skipped
            )
            by_uid = {item["uid"]: item for item in results}
            self.assertNotIn(700, by_uid)
            self.assertEqual(by_uid[701]["status"], "at_new_club")
            self.assertEqual(by_uid[701]["currentClub"], "KAA Gent")
            self.assertEqual(by_uid[702]["status"], "retired_or_removed")
            self.assertIsNone(by_uid[702]["currentClub"])
        finally:
            MAPPER._STATE["club_meta_by_uid"] = orig_clubs


if __name__ == "__main__":
    unittest.main()
