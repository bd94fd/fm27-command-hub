"""Regression tests for R815 Python Save Parser & Adapter Accuracy fixes.

Covers all four confirmed fmsave 0.25.0 save-decoding fixes:
1. Filtering future contract chains by accepted offer_status (incoming & rival).
2. Matching player home-grown nations against club registration nation (FA-first).
3. Normalizing tuple prize_money and rounds in shared helpers (fast & fallback).
4. Unifying competitive match filters (0xFFFFFFFF + non-comp names) and preserving
   shots=0 + backfilling teamMatchStats goalsFor/goalsAgainst from played_matches.
"""

from __future__ import annotations

from dataclasses import fields as dc_fields
from datetime import date
import importlib.util
import json
import os
import sys
import types
import unittest
from unittest import mock

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
PUBLIC_DIR = os.path.join(REPO_ROOT, "public")
if PUBLIC_DIR not in sys.path:
    sys.path.insert(0, PUBLIC_DIR)

import fm_fmsave_adapter as adapter


def _load_mapper():
    spec = importlib.util.spec_from_file_location(
        "fm_save_mapper_r815", os.path.join(PUBLIC_DIR, "fm-save-mapper.py")
    )
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    try:
        spec.loader.exec_module(mod)
    except ModuleNotFoundError:
        fake_fmsave = types.ModuleType("fmsave")
        fake_fmsave.__version__ = "0.25.0"
        with mock.patch.dict(sys.modules, {"fmsave": fake_fmsave}):
            spec.loader.exec_module(mod)
    return mod


mapper = _load_mapper()

try:
    from fmsave.models.common import CodedValue as RealCodedValue
    from fmsave.models.contracts import (
        ContractChainEntry as RealContractChainEntry,
        ContractOfferStatus as RealContractOfferStatus,
    )
    from fmsave.models.rules import (
        CompetitionRules as RealCompetitionRules,
        RulesRound as RealRulesRound,
    )
    from fmsave.models.team_match_stats import TeamMatchStats as RealTeamMatchStats
    from fmsave.models.matches import PlayerMatchStats as RealPlayerMatchStats

    HAS_REAL_FMSAVE = True
except Exception:
    HAS_REAL_FMSAVE = False


def _make_chain_entry(
    *,
    club_uid: int,
    start: date,
    offer_status: object = None,
    wage: int = 5000,
    club_name: str = "Target FC",
    omit_offer_status: bool = False,
) -> object:
    if HAS_REAL_FMSAVE and not omit_offer_status:
        return RealContractChainEntry(
            club_uid=club_uid,
            club_name=club_name,
            team_id=club_uid * 10,
            wage=wage,
            start=start,
            end=date(start.year + 3, 6, 30),
            has_terms=True,
            offer_status=offer_status,  # type: ignore[arg-type]
        )
    ns = types.SimpleNamespace(
        club_uid=club_uid,
        club_name=club_name,
        team_id=club_uid * 10,
        wage=wage,
        start=start,
        end=date(start.year + 3, 6, 30),
        has_terms=True,
    )
    if not omit_offer_status:
        ns.offer_status = offer_status
    return ns


class TestR815OfferStatusFiltering(unittest.TestCase):
    def test_is_accepted_offer_status_all_representations(self) -> None:
        # Backward compatibility: None -> accepted
        self.assertTrue(adapter.is_accepted_offer_status(None))
        self.assertFalse(adapter.is_accepted_offer_status(True))
        self.assertFalse(adapter.is_accepted_offer_status(False))

        # Integer codes
        self.assertTrue(adapter.is_accepted_offer_status(2))
        self.assertFalse(adapter.is_accepted_offer_status(1))
        self.assertFalse(adapter.is_accepted_offer_status(3))
        self.assertFalse(adapter.is_accepted_offer_status(-1))
        self.assertFalse(adapter.is_accepted_offer_status(99))

        # String labels
        self.assertTrue(adapter.is_accepted_offer_status("accepted"))
        self.assertTrue(adapter.is_accepted_offer_status("ACCEPTED"))
        self.assertTrue(adapter.is_accepted_offer_status(" 2 "))
        self.assertFalse(adapter.is_accepted_offer_status("open"))
        self.assertFalse(adapter.is_accepted_offer_status("not_accepted"))
        self.assertFalse(adapter.is_accepted_offer_status("not-accepted"))
        self.assertFalse(adapter.is_accepted_offer_status("Not Accepted"))
        self.assertFalse(adapter.is_accepted_offer_status("unknown"))
        self.assertFalse(adapter.is_accepted_offer_status("1"))
        self.assertFalse(adapter.is_accepted_offer_status("3"))
        self.assertFalse(adapter.is_accepted_offer_status("-1"))
        self.assertFalse(adapter.is_accepted_offer_status("invalid_label"))

        # CodedValue-like wrapper objects covering .raw, .label, .label_text, .name
        self.assertTrue(adapter.is_accepted_offer_status(types.SimpleNamespace(raw=2)))
        self.assertFalse(adapter.is_accepted_offer_status(types.SimpleNamespace(raw=1)))
        self.assertTrue(adapter.is_accepted_offer_status(types.SimpleNamespace(label=2)))
        self.assertFalse(adapter.is_accepted_offer_status(types.SimpleNamespace(label=3)))
        self.assertTrue(adapter.is_accepted_offer_status(types.SimpleNamespace(label_text="accepted")))
        self.assertFalse(adapter.is_accepted_offer_status(types.SimpleNamespace(label_text="open")))
        self.assertTrue(
            adapter.is_accepted_offer_status(
                types.SimpleNamespace(label=types.SimpleNamespace(name="ACCEPTED"))
            )
        )
        self.assertFalse(
            adapter.is_accepted_offer_status(
                types.SimpleNamespace(label=types.SimpleNamespace(name="NOT_ACCEPTED"))
            )
        )
        self.assertTrue(adapter.is_accepted_offer_status(types.SimpleNamespace(name="ACCEPTED")))
        self.assertFalse(adapter.is_accepted_offer_status(types.SimpleNamespace(name="UNKNOWN")))
        self.assertFalse(adapter.is_accepted_offer_status(object()))

        # Entry helper
        self.assertFalse(adapter.is_accepted_contract_chain_entry(None))
        self.assertTrue(adapter.is_accepted_contract_chain_entry(types.SimpleNamespace()))

        # Real fmsave 0.25.0 CodedValue + ContractOfferStatus
        if HAS_REAL_FMSAVE:
            self.assertTrue(
                adapter.is_accepted_offer_status(
                    RealCodedValue(raw=2, label=RealContractOfferStatus.ACCEPTED)
                )
            )
            self.assertFalse(
                adapter.is_accepted_offer_status(
                    RealCodedValue(raw=1, label=RealContractOfferStatus.OPEN)
                )
            )
            self.assertFalse(
                adapter.is_accepted_offer_status(
                    RealCodedValue(raw=3, label=RealContractOfferStatus.NOT_ACCEPTED)
                )
            )
            self.assertFalse(
                adapter.is_accepted_offer_status(
                    RealCodedValue(raw=-1, label=RealContractOfferStatus.UNKNOWN)
                )
            )
            self.assertTrue(adapter.is_accepted_offer_status(RealContractOfferStatus.ACCEPTED))
            self.assertFalse(adapter.is_accepted_offer_status(RealContractOfferStatus.OPEN))

    def test_mapper_standalone_offer_status_fallback_matches_adapter(self) -> None:
        with mock.patch.object(mapper, "_fmsave_adapter", None):
            self.assertFalse(mapper._is_accepted_contract_chain_entry(None))
            self.assertTrue(mapper._is_accepted_contract_chain_entry(types.SimpleNamespace()))
            self.assertFalse(
                mapper._is_accepted_contract_chain_entry(types.SimpleNamespace(offer_status=True))
            )
            self.assertTrue(
                mapper._is_accepted_contract_chain_entry(types.SimpleNamespace(offer_status=2))
            )
            self.assertFalse(
                mapper._is_accepted_contract_chain_entry(types.SimpleNamespace(offer_status=1))
            )
            self.assertTrue(
                mapper._is_accepted_contract_chain_entry(
                    types.SimpleNamespace(offer_status=types.SimpleNamespace(raw=2))
                )
            )
            self.assertTrue(
                mapper._is_accepted_contract_chain_entry(
                    types.SimpleNamespace(offer_status=types.SimpleNamespace(label=2))
                )
            )
            self.assertTrue(
                mapper._is_accepted_contract_chain_entry(
                    types.SimpleNamespace(offer_status="accepted")
                )
            )
            self.assertFalse(
                mapper._is_accepted_contract_chain_entry(
                    types.SimpleNamespace(offer_status="not_accepted")
                )
            )
            self.assertTrue(
                mapper._is_accepted_contract_chain_entry(
                    types.SimpleNamespace(offer_status="2")
                )
            )
            self.assertFalse(
                mapper._is_accepted_contract_chain_entry(
                    types.SimpleNamespace(offer_status=object())
                )
            )

    def test_extract_agreed_incoming_deals_excludes_open_not_accepted_unknown(self) -> None:
        game_date = date(2027, 1, 15)
        future_dt = date(2027, 7, 1)

        if HAS_REAL_FMSAVE:
            st_open = RealCodedValue(raw=1, label=RealContractOfferStatus.OPEN)
            st_acc = RealCodedValue(raw=2, label=RealContractOfferStatus.ACCEPTED)
            st_rej = RealCodedValue(raw=3, label=RealContractOfferStatus.NOT_ACCEPTED)
            st_unk = RealCodedValue(raw=-1, label=RealContractOfferStatus.UNKNOWN)
        else:
            st_open = types.SimpleNamespace(raw=1, label_text="open")
            st_acc = types.SimpleNamespace(raw=2, label_text="accepted")
            st_rej = types.SimpleNamespace(raw=3, label_text="not_accepted")
            st_unk = types.SimpleNamespace(raw=-1, label_text="unknown")

        players = [
            types.SimpleNamespace(
                uid=101,
                name="Open Bid",
                club_uid=99,
                contract=types.SimpleNamespace(
                    chain=(_make_chain_entry(club_uid=50, start=future_dt, offer_status=st_open),)
                ),
            ),
            types.SimpleNamespace(
                uid=102,
                name="Rejected Bid",
                club_uid=99,
                contract=types.SimpleNamespace(
                    chain=(_make_chain_entry(club_uid=50, start=future_dt, offer_status=st_rej),)
                ),
            ),
            types.SimpleNamespace(
                uid=103,
                name="Unknown Bid",
                club_uid=99,
                contract=types.SimpleNamespace(
                    chain=(_make_chain_entry(club_uid=50, start=future_dt, offer_status=st_unk),)
                ),
            ),
            types.SimpleNamespace(
                uid=104,
                name="Confirmed Signing",
                club_uid=99,
                contract=types.SimpleNamespace(
                    chain=(_make_chain_entry(club_uid=50, start=future_dt, offer_status=st_acc),)
                ),
            ),
            types.SimpleNamespace(
                uid=105,
                name="Legacy Fixture",
                club_uid=99,
                contract=types.SimpleNamespace(
                    chain=(_make_chain_entry(club_uid=50, start=future_dt, omit_offer_status=True),)
                ),
            ),
        ]

        deals = adapter.extract_agreed_incoming_deals(players, 50, game_date, club_names={99: "Seller FC"})
        uids = [d["playerUid"] for d in deals]
        self.assertEqual(uids, [104, 105])

    def test_extract_agreed_future_transfer_filters_unaccepted_rival_offers(self) -> None:
        game_date = date(2027, 1, 15)
        future_dt = date(2027, 7, 1)

        if HAS_REAL_FMSAVE:
            st_open = RealCodedValue(raw=1, label=RealContractOfferStatus.OPEN)
            st_acc = RealCodedValue(raw=2, label=RealContractOfferStatus.ACCEPTED)
            st_rej = RealCodedValue(raw=3, label=RealContractOfferStatus.NOT_ACCEPTED)
            st_unk = RealCodedValue(raw=-1, label=RealContractOfferStatus.UNKNOWN)
        else:
            st_open = types.SimpleNamespace(raw=1, label_text="open")
            st_acc = types.SimpleNamespace(raw=2, label_text="accepted")
            st_rej = types.SimpleNamespace(raw=3, label_text="not_accepted")
            st_unk = types.SimpleNamespace(raw=-1, label_text="unknown")

        for bad_status in (st_open, st_rej, st_unk):
            contract = types.SimpleNamespace(
                chain=(_make_chain_entry(club_uid=200, start=future_dt, offer_status=bad_status),)
            )
            res = mapper._extract_agreed_future_transfer(
                contract, game_date, current_club_uid=100, is_free_agent=False, managed_club_uid=50
            )
            self.assertEqual(res, (False, None, None, None, None))

        acc_contract = types.SimpleNamespace(
            chain=(
                _make_chain_entry(club_uid=200, start=future_dt, offer_status=st_open),
                _make_chain_entry(club_uid=201, start=future_dt, offer_status=st_acc, club_name="Rival FC"),
            )
        )
        res_acc = mapper._extract_agreed_future_transfer(
            acc_contract, game_date, current_club_uid=100, is_free_agent=False, managed_club_uid=50
        )
        self.assertTrue(res_acc[0])
        self.assertEqual(res_acc[1], 201)
        self.assertEqual(res_acc[2], "Rival FC")


class TestR815HomeGrownNationMatching(unittest.TestCase):
    def setUp(self) -> None:
        mapper.step_close()

    def _make_player(
        self,
        uid: int,
        name: str,
        *,
        home_grown_nation_ids: tuple[int, ...] = (),
        club_nation_id: int | None = None,
        club_fa_nation_id: int | None = None,
    ) -> types.SimpleNamespace:
        return types.SimpleNamespace(
            uid=uid,
            name=name,
            club_uid=50,
            owner_club_uid=50,
            team_slot=0,
            home_grown_club_uids=(),
            home_grown_nation_ids=home_grown_nation_ids,
            club_nation_id=club_nation_id,
            club_fa_nation_id=club_fa_nation_id,
            date_of_birth=date(2002, 5, 1),
            position="MC",
            contract=None,
            is_on_loan=False,
        )

    def test_open_save_persists_club_nation_id_preferring_fa_nation(self) -> None:
        managed = types.SimpleNamespace(
            club_uid=50,
            club_name="Cardiff City",
            fa_nation_id=765,
            nation_id=799,
            manager_uid=1,
            manager_name="Boss",
        )
        fake_save = types.SimpleNamespace(
            info=types.SimpleNamespace(game_date=date(2027, 1, 10), build="27.2.1"),
            managed_clubs=lambda: [managed],
            clubs=lambda: [],
            competitions=lambda: [],
            nations=lambda: [],
        )
        with mock.patch.object(mapper, "_open_save_non_strict", return_value=fake_save):
            mapper.step_open("/tmp/dummy.fm", "")
        self.assertEqual(mapper._STATE["club_nation_id"], 765)

    def test_step_players_home_grown_nation_checks_registration_nation(self) -> None:
        mapper._STATE["club_uid"] = 50
        mapper._STATE["club_nation_id"] = 765  # England
        mapper._STATE["game_date"] = date(2027, 1, 10)
        mapper._STATE["nation_lookup"] = {765: "England", 769: "France", 799: "Wales"}

        foreign_trained = self._make_player(
            1, "Jean Dupont", home_grown_nation_ids=(769,), club_nation_id=765, club_fa_nation_id=765
        )
        domestic_trained = self._make_player(
            2, "Harry Smith", home_grown_nation_ids=(765,), club_nation_id=765, club_fa_nation_id=765
        )
        mapper._STATE["save"] = types.SimpleNamespace(
            players=lambda: [foreign_trained, domestic_trained],
            nations=lambda: [],
        )
        with mock.patch.object(mapper, "_extract_club_players_fast", return_value=None):
            mapper.step_players()

        by_uid = {p["uid"]: p for p in mapper._STATE["players_out"]}
        self.assertFalse(by_uid[1]["homeGrownNation"])
        self.assertTrue(by_uid[2]["homeGrownNation"])

    def test_step_players_cross_border_fa_and_missing_nation_id(self) -> None:
        mapper._STATE["club_uid"] = 50
        mapper._STATE["club_nation_id"] = None  # Force fallback to player club_fa_nation_id / club_nation_id
        mapper._STATE["game_date"] = date(2027, 1, 10)
        mapper._STATE["nation_lookup"] = {}

        # Welsh club in English FA: club_fa_nation_id=765 takes precedence over club_nation_id=799
        fa_match = self._make_player(
            10, "English Trained", home_grown_nation_ids=(765,), club_nation_id=799, club_fa_nation_id=765
        )
        fa_mismatch = self._make_player(
            11, "Welsh Trained Only", home_grown_nation_ids=(799,), club_nation_id=799, club_fa_nation_id=765
        )
        # Fallback to club_nation_id when club_fa_nation_id is None
        nation_fallback = self._make_player(
            12, "Fallback Match", home_grown_nation_ids=(799,), club_nation_id=799, club_fa_nation_id=None
        )
        # Missing everywhere -> False even with non-empty home_grown_nation_ids
        no_club_nation = self._make_player(
            13, "Unknown Club Nation", home_grown_nation_ids=(769,), club_nation_id=None, club_fa_nation_id=None
        )

        mapper._STATE["save"] = types.SimpleNamespace(
            players=lambda: [fa_match, fa_mismatch, nation_fallback, no_club_nation],
            nations=lambda: [],
        )
        with mock.patch.object(mapper, "_extract_club_players_fast", return_value=None):
            mapper.step_players()

        by_uid = {p["uid"]: p for p in mapper._STATE["players_out"]}
        self.assertTrue(by_uid[10]["homeGrownNation"])
        self.assertFalse(by_uid[11]["homeGrownNation"])
        self.assertTrue(by_uid[12]["homeGrownNation"])
        self.assertFalse(by_uid[13]["homeGrownNation"])


class TestR815CompetitionRulesTupleNormalization(unittest.TestCase):
    def test_normalizer_helpers_and_standalone_fallbacks(self) -> None:
        # Prize money
        self.assertEqual(adapter.normalize_competition_prize_money((60_000_000, 56_000_000, 52_000_000)), 60_000_000)
        self.assertEqual(adapter.normalize_competition_prize_money((10_000_000, 60_000_000)), 60_000_000)
        self.assertIsNone(adapter.normalize_competition_prize_money(()))
        self.assertIsNone(adapter.normalize_competition_prize_money((0, -500)))
        self.assertEqual(adapter.normalize_competition_prize_money(5_000_000), 5_000_000)
        self.assertIsNone(adapter.normalize_competition_prize_money(0))
        self.assertIsNone(adapter.normalize_competition_prize_money(None))
        self.assertIsNone(adapter.normalize_competition_prize_money(True))

        # Rounds
        self.assertEqual(adapter.normalize_competition_rounds(tuple(range(38))), 38)
        self.assertIsNone(adapter.normalize_competition_rounds(()))
        self.assertEqual(adapter.normalize_competition_rounds(34), 34)
        self.assertIsNone(adapter.normalize_competition_rounds(0))
        self.assertIsNone(adapter.normalize_competition_rounds(None))
        self.assertIsNone(adapter.normalize_competition_rounds(False))

        # Standalone fallbacks in mapper
        with mock.patch.object(mapper, "_fmsave_adapter", None):
            self.assertEqual(mapper._normalize_competition_prize_money((60_000_000, 56_000_000)), 60_000_000)
            self.assertIsNone(mapper._normalize_competition_prize_money(()))
            self.assertEqual(mapper._normalize_competition_prize_money(5_000_000), 5_000_000)
            self.assertIsNone(mapper._normalize_competition_prize_money(True))
            self.assertEqual(mapper._normalize_competition_rounds((1, 2, 3)), 3)
            self.assertIsNone(mapper._normalize_competition_rounds(()))
            self.assertEqual(mapper._normalize_competition_rounds(38), 38)
            self.assertIsNone(mapper._normalize_competition_rounds(False))

    def test_typed_competition_rules_real_fmsave_tuples_and_empty_tuples(self) -> None:
        if HAS_REAL_FMSAVE:
            rounds_38 = tuple(
                RealRulesRound(number=i + 1, date=date(2026, 8, 15), match_count=10, unknown={})
                for i in range(38)
            )
            comp_rule = RealCompetitionRules(
                kind=1,
                competition_id=11,
                competition_name="Premier League",
                fixtures_per_club=38,
                promotion_places=0,
                playoff_places=0,
                relegation_places=3,
                prize_money=(60_000_000, 56_000_000, 52_000_000),
                rounds=rounds_38,
                unknown={},
            )
            empty_rule = RealCompetitionRules(
                kind=1,
                competition_id=12,
                competition_name="Empty Cup",
                fixtures_per_club=None,
                promotion_places=0,
                playoff_places=0,
                relegation_places=0,
                prize_money=(),
                rounds=(),
                unknown={},
            )
        else:
            comp_rule = types.SimpleNamespace(
                competition_id=11,
                competition_name="Premier League",
                fixtures_per_club=38,
                promotion_places=0,
                playoff_places=0,
                relegation_places=3,
                prize_money=(60_000_000, 56_000_000, 52_000_000),
                rounds=tuple(types.SimpleNamespace(number=i + 1) for i in range(38)),
            )
            empty_rule = types.SimpleNamespace(
                competition_id=12,
                competition_name="Empty Cup",
                prize_money=(),
                rounds=(),
            )

        save = types.SimpleNamespace(competition_rules=lambda: [comp_rule, empty_rule])
        out = mapper._extract_typed_competition_rules(save, 50, 11, {11: "Premier League"})
        self.assertEqual(out["prizeMoney"], 60_000_000)
        self.assertEqual(out["rounds"], 38)

        out_empty = mapper._extract_typed_competition_rules(save, 50, 12, {12: "Empty Cup"})
        self.assertIsNone(out_empty["prizeMoney"])
        self.assertIsNone(out_empty["rounds"])


class TestR815MatchStatsEdgeAndParity(unittest.TestCase):
    def setUp(self) -> None:
        mapper.step_close()

    def test_step_team_match_stats_preserves_zero_shots_and_backfills_goals(self) -> None:
        mapper._STATE["club_uid"] = 50
        mapper._STATE["first_team_id"] = 500
        mapper._STATE["club_name_by_team_id"] = {600: "City FC", 700: "Unmatched FC"}
        mapper._STATE["played_matches"] = [
            {
                "matchId": "2027-03-10-500-600",
                "dateIso": "2027-03-10",
                "opponent": "City FC",
                "venue": "H",
                "score": "0 - 3",
                "xGFor": None,
                "xGAgainst": None,
                "possession": None,
                "passCompletion": None,
                "shotsFor": None,
                "shotsAgainst": None,
                "cccFor": None,
                "cccAgainst": None,
                "distanceKm": None,
            }
        ]

        if HAS_REAL_FMSAVE:
            base_tms = {f.name: None for f in dc_fields(RealTeamMatchStats)}
            ours_zero = RealTeamMatchStats(
                **{
                    **base_tms,
                    "competition_id": 11,
                    "home_team_id": 500,
                    "away_team_id": 600,
                    "date": date(2027, 3, 10),
                    "team_id": 500,
                    "is_home": True,
                    "detailed_report": True,
                    "players": (),
                    "shots": 0,
                    "shots_on_target": 0,
                    "expected_goals": 0.0,
                    "possession_percent": 32.5,
                }
            )
            opp_three = RealTeamMatchStats(
                **{
                    **base_tms,
                    "competition_id": 11,
                    "home_team_id": 500,
                    "away_team_id": 600,
                    "date": date(2027, 3, 10),
                    "team_id": 600,
                    "is_home": False,
                    "detailed_report": True,
                    "players": (),
                    "shots": 18,
                    "shots_on_target": 7,
                    "expected_goals": 2.9,
                    "possession_percent": 67.5,
                }
            )
            unmatched_ours = RealTeamMatchStats(
                **{
                    **base_tms,
                    "competition_id": 11,
                    "home_team_id": 500,
                    "away_team_id": 700,
                    "date": date(2027, 3, 17),
                    "team_id": 500,
                    "is_home": True,
                    "detailed_report": True,
                    "players": (),
                    "shots": 4,
                    "shots_on_target": 1,
                    "expected_goals": 0.35,
                }
            )
        else:
            ours_zero = types.SimpleNamespace(
                home_team_id=500,
                away_team_id=600,
                team_id=500,
                date=date(2027, 3, 10),
                shots=0,
                shots_on_target=0,
                expected_goals=0.0,
                possession_percent=32.5,
            )
            opp_three = types.SimpleNamespace(
                home_team_id=500,
                away_team_id=600,
                team_id=600,
                date=date(2027, 3, 10),
                shots=18,
                shots_on_target=7,
                expected_goals=2.9,
            )
            unmatched_ours = types.SimpleNamespace(
                home_team_id=500,
                away_team_id=700,
                team_id=500,
                date=date(2027, 3, 17),
                shots=4,
                shots_on_target=1,
                expected_goals=0.35,
            )

        mapper._STATE["save"] = types.SimpleNamespace(
            team_match_stats=lambda: [ours_zero, opp_three, unmatched_ours]
        )
        with mock.patch.object(mapper, "_extract_club_team_match_stats_fast", return_value=None):
            res = json.loads(mapper.step_team_match_stats(fast_sync=False))

        self.assertFalse(res["skipped"])
        self.assertEqual(res["teamMatchStatsCount"], 2)

        by_date = {e["date"]: e for e in mapper._STATE["team_match_stats"]}
        matched_entry = by_date["2027-03-10"]
        self.assertEqual(matched_entry["shots"], 0)
        self.assertEqual(matched_entry["shotsOnTarget"], 0)
        self.assertEqual(matched_entry["xgFor"], 0.0)
        self.assertEqual(matched_entry["goalsFor"], 0)
        self.assertEqual(matched_entry["goalsAgainst"], 3)

        unmatched_entry = by_date["2027-03-17"]
        self.assertIsNone(unmatched_entry["goalsFor"])
        self.assertIsNone(unmatched_entry["goalsAgainst"])

        pm = mapper._STATE["played_matches"][0]
        self.assertEqual(pm["shotsFor"], "0 (0)")
        self.assertEqual(pm["shotsAgainst"], "18 (7)")

    def test_step_team_match_stats_blocks_cross_date_opponent_fallback_and_enforces_one_to_one(
        self,
    ) -> None:
        # 1. Repeat home fixture against Arsenal: newer FA Cup loss lacks a report;
        # older league win has a report. Must NOT bleed league xG into cup fixture or overwrite league score.
        mapper._STATE["club_uid"] = 50
        mapper._STATE["first_team_id"] = 500
        mapper._STATE["club_name_by_team_id"] = {600: "Arsenal"}
        mapper._STATE["played_matches"] = [
            {
                "matchId": "cup-2026-11-18",
                "dateIso": "2026-11-18",
                "opponent": "Arsenal",
                "venue": "H",
                "score": "0 - 2",
                "xGFor": None,
                "xGAgainst": None,
                "possession": None,
                "passCompletion": None,
                "shotsFor": None,
                "shotsAgainst": None,
                "cccFor": None,
                "cccAgainst": None,
                "distanceKm": None,
            },
            {
                "matchId": "league-2026-10-10",
                "dateIso": "2026-10-10",
                "opponent": "Arsenal",
                "venue": "H",
                "score": "3 - 1",
                "xGFor": None,
                "xGAgainst": None,
                "possession": None,
                "passCompletion": None,
                "shotsFor": None,
                "shotsAgainst": None,
                "cccFor": None,
                "cccAgainst": None,
                "distanceKm": None,
            },
        ]
        league_report = types.SimpleNamespace(
            home_team_id=500,
            away_team_id=600,
            team_id=500,
            date=date(2026, 10, 10),
            shots=14,
            shots_on_target=6,
            expected_goals=2.45,
            possession_percent=58.0,
        )
        mapper._STATE["save"] = types.SimpleNamespace(
            team_match_stats=lambda: [league_report]
        )
        with mock.patch.object(mapper, "_extract_club_team_match_stats_fast", return_value=None):
            res = json.loads(mapper.step_team_match_stats(fast_sync=False))

        self.assertFalse(res["skipped"])
        cup_pm, league_pm = mapper._STATE["played_matches"]
        self.assertIsNone(cup_pm["xGFor"])
        self.assertIsNone(cup_pm["shotsFor"])
        self.assertEqual(league_pm["xGFor"], 2.45)
        self.assertEqual(league_pm["shotsFor"], "14 (6)")
        self.assertEqual(mapper._STATE["team_match_stats"][0]["goalsFor"], 3)
        self.assertEqual(mapper._STATE["team_match_stats"][0]["goalsAgainst"], 1)

    def test_step_team_match_stats_repeat_fixtures_both_have_reports(self) -> None:
        mapper._STATE["club_uid"] = 50
        mapper._STATE["first_team_id"] = 500
        mapper._STATE["club_name_by_team_id"] = {600: "Arsenal"}
        mapper._STATE["played_matches"] = [
            {
                "matchId": "cup-2026-11-18",
                "dateIso": "2026-11-18",
                "opponent": "Arsenal",
                "venue": "H",
                "score": "0 - 2",
                "xGFor": None,
                "xGAgainst": None,
                "possession": None,
                "passCompletion": None,
                "shotsFor": None,
                "shotsAgainst": None,
                "cccFor": None,
                "cccAgainst": None,
                "distanceKm": None,
            },
            {
                "matchId": "league-2026-10-10",
                "dateIso": "2026-10-10",
                "opponent": "Arsenal",
                "venue": "H",
                "score": "3 - 1",
                "xGFor": None,
                "xGAgainst": None,
                "possession": None,
                "passCompletion": None,
                "shotsFor": None,
                "shotsAgainst": None,
                "cccFor": None,
                "cccAgainst": None,
                "distanceKm": None,
            },
        ]
        rep_oct = types.SimpleNamespace(
            home_team_id=500,
            away_team_id=600,
            team_id=500,
            date=date(2026, 10, 10),
            expected_goals=2.45,
        )
        rep_nov = types.SimpleNamespace(
            home_team_id=500,
            away_team_id=600,
            team_id=500,
            date=date(2026, 11, 18),
            expected_goals=0.62,
        )
        mapper._STATE["save"] = types.SimpleNamespace(
            team_match_stats=lambda: [rep_oct, rep_nov]
        )
        with mock.patch.object(mapper, "_extract_club_team_match_stats_fast", return_value=None):
            mapper.step_team_match_stats(fast_sync=False)

        cup_pm, league_pm = mapper._STATE["played_matches"]
        self.assertEqual(cup_pm["xGFor"], 0.62)
        self.assertEqual(league_pm["xGFor"], 2.45)
        by_date = {e["date"]: e for e in mapper._STATE["team_match_stats"]}
        self.assertEqual((by_date["2026-11-18"]["goalsFor"], by_date["2026-11-18"]["goalsAgainst"]), (0, 2))
        self.assertEqual((by_date["2026-10-10"]["goalsFor"], by_date["2026-10-10"]["goalsAgainst"]), (3, 1))

    def test_step_team_match_stats_dateless_fallback_unique_vs_ambiguous(self) -> None:
        # Case A: dateless fixture with one unambiguous unclaimed report -> matches
        mapper._STATE["club_uid"] = 50
        mapper._STATE["first_team_id"] = 500
        mapper._STATE["club_name_by_team_id"] = {600: "Arsenal"}
        mapper._STATE["played_matches"] = [
            {
                "matchId": "",
                "dateIso": "",
                "opponent": "Arsenal",
                "venue": "H",
                "score": "2 - 0",
                "xGFor": None,
                "xGAgainst": None,
                "possession": None,
                "passCompletion": None,
                "shotsFor": None,
                "shotsAgainst": None,
                "cccFor": None,
                "cccAgainst": None,
                "distanceKm": None,
            }
        ]
        only_report = types.SimpleNamespace(
            home_team_id=500,
            away_team_id=600,
            team_id=500,
            date=date(2026, 10, 10),
            expected_goals=1.85,
        )
        mapper._STATE["save"] = types.SimpleNamespace(team_match_stats=lambda: [only_report])
        with mock.patch.object(mapper, "_extract_club_team_match_stats_fast", return_value=None):
            mapper.step_team_match_stats(fast_sync=False)

        self.assertEqual(mapper._STATE["played_matches"][0]["xGFor"], 1.85)
        self.assertEqual(mapper._STATE["team_match_stats"][0]["goalsFor"], 2)
        self.assertEqual(mapper._STATE["team_match_stats"][0]["goalsAgainst"], 0)

        # Case B: dateless fixture with two unclaimed reports for same opponent & venue -> stays unenriched
        mapper.step_close()
        mapper._STATE["club_uid"] = 50
        mapper._STATE["first_team_id"] = 500
        mapper._STATE["club_name_by_team_id"] = {600: "Arsenal"}
        mapper._STATE["played_matches"] = [
            {
                "matchId": "",
                "dateIso": "",
                "opponent": "Arsenal",
                "venue": "H",
                "score": "1 - 1",
                "xGFor": None,
                "xGAgainst": None,
                "possession": None,
                "passCompletion": None,
                "shotsFor": None,
                "shotsAgainst": None,
                "cccFor": None,
                "cccAgainst": None,
                "distanceKm": None,
            }
        ]
        rep_1 = types.SimpleNamespace(
            home_team_id=500, away_team_id=600, team_id=500, date=date(2026, 10, 10), expected_goals=1.85
        )
        rep_2 = types.SimpleNamespace(
            home_team_id=500, away_team_id=600, team_id=500, date=date(2026, 11, 18), expected_goals=0.75
        )
        mapper._STATE["save"] = types.SimpleNamespace(team_match_stats=lambda: [rep_1, rep_2])
        with mock.patch.object(mapper, "_extract_club_team_match_stats_fast", return_value=None):
            mapper.step_team_match_stats(fast_sync=False)

        self.assertIsNone(mapper._STATE["played_matches"][0]["xGFor"])
        self.assertTrue(all(e["goalsFor"] is None for e in mapper._STATE["team_match_stats"]))

    def test_competitive_match_filter_parity_and_missing_reference(self) -> None:
        comp_map = {11: "Premier League", 88: "Club Friendly", 99: "Reserve League"}
        cases = [
            (0xFFFFFFFF, False),
            (11, True),
            (88, False),
            (99, False),
            (777, True),
            (None, True),
        ]
        for comp_id, expected in cases:
            self.assertEqual(adapter.is_competitive_match_record(comp_id, comp_map), expected)
            self.assertEqual(mapper._is_competitive_match_record(comp_id, comp_map), expected)
            with mock.patch.object(mapper, "_fmsave_adapter", None):
                self.assertEqual(mapper._is_competitive_match_record(comp_id, comp_map), expected)

        # Fallback step_4_2_player_match_stats excludes 0xFFFFFFFF friendly
        mapper._STATE["club_uid"] = 50
        mapper._STATE["game_date"] = date(2026, 10, 15)
        mapper._STATE["comp_name_by_id"] = comp_map
        mapper._STATE["squad_uids"] = {101}
        mapper._STATE["players_out"] = [{"uid": 101, "name": "Starter", "minutes": 180}]

        if HAS_REAL_FMSAVE:
            rows = [
                RealPlayerMatchStats(
                    player_uid=101,
                    player_name="Starter",
                    date=date(2026, 7, 25),
                    competition_id=0xFFFFFFFF,
                    opponent_team_id=600,
                    opponent_club_uid=60,
                    opponent_club_name="Friendly FC",
                    opponent_club_short_name="FRI",
                    opponent_team_slot=0,
                    has_stats=True,
                    position=None,
                    minutes=90,
                    left_at_minute=None,
                    goals=2,
                    assists=1,
                    rating=8.8,
                    passes_attempted=40,
                    passes_completed=35,
                    stats_in_range=True,
                    unknown={},
                ),
                RealPlayerMatchStats(
                    player_uid=101,
                    player_name="Starter",
                    date=date(2026, 8, 15),
                    competition_id=11,
                    opponent_team_id=601,
                    opponent_club_uid=61,
                    opponent_club_name="League Rival",
                    opponent_club_short_name="LGR",
                    opponent_team_slot=0,
                    has_stats=True,
                    position=None,
                    minutes=90,
                    left_at_minute=None,
                    goals=1,
                    assists=0,
                    rating=7.6,
                    passes_attempted=50,
                    passes_completed=45,
                    stats_in_range=True,
                    unknown={},
                ),
            ]
        else:
            rows = [
                types.SimpleNamespace(
                    player_uid=101, date=date(2026, 7, 25), competition_id=0xFFFFFFFF,
                    has_stats=True, rating=8.8, goals=2, assists=1, minutes=90, opponent_club_name="Friendly FC",
                ),
                types.SimpleNamespace(
                    player_uid=101, date=date(2026, 8, 15), competition_id=11,
                    has_stats=True, rating=7.6, goals=1, assists=0, minutes=90, opponent_club_name="League Rival",
                ),
            ]

        mapper._STATE["save"] = types.SimpleNamespace(player_match_stats=lambda: rows)
        with mock.patch.object(mapper, "_extract_club_match_stats_fast", return_value=None):
            mapper.step_4_2_player_match_stats(fast_sync=False)

        entries = mapper._STATE["player_match_stats"]["101"]
        self.assertEqual(len(entries), 1)
        self.assertEqual(entries[0]["opponent"], "League Rival")
        self.assertEqual(entries[0]["rating"], 7.6)

    def test_parse_match_score_edge_cases(self) -> None:
        self.assertEqual(mapper._parse_match_score("0 - 3"), (0, 3))
        self.assertEqual(mapper._parse_match_score("2-1"), (2, 1))
        self.assertEqual(mapper._parse_match_score("1–1"), (1, 1))
        self.assertIsNone(mapper._parse_match_score(None))
        self.assertIsNone(mapper._parse_match_score("N/A"))


if __name__ == "__main__":
    unittest.main()
