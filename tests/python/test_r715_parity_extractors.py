"""R715/R736 unit tests for TeamType CodedValue parsing, external contract.chain agreed deals,
and Stage 4 deferred cross-league Bargain Markets value index extraction."""

from __future__ import annotations

import dataclasses
import datetime
import enum
import importlib.util
import struct
import sys
import types
import unittest
from contextlib import nullcontext
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]


def _load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, str(path))
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


ADAPTER = _load_module("fm_fmsave_adapter_r715", ROOT / "public" / "fm_fmsave_adapter.py")
MAPPER = _load_module("fm_save_mapper_r715", ROOT / "public" / "fm-save-mapper.py")

try:
    from fmsave.models.clubs import Club as RealClub, Team as RealTeam, TeamType as RealTeamType
    from fmsave.models.common import CodedValue as RealCodedValue
    from fmsave.models.contracts import (
        Contract as RealContract,
        ContractChainEntry as RealContractChainEntry,
    )
    from fmsave.models.league_tables import (
        LeagueTable as RealLeagueTable,
        LeagueTableRow as RealLeagueTableRow,
        LeagueTableSplit as RealLeagueTableSplit,
    )

    HAS_FMSAVE = True
except ImportError:
    HAS_FMSAVE = False

    class RealTeamType(enum.IntEnum):  # type: ignore[no-redef]
        UNKNOWN = -1
        FIRST_TEAM = 0
        RESERVES = 1
        B_TEAM = 3
        U23 = 9
        U21 = 10
        U19 = 11
        U18 = 12

    class RealCodedValue:  # type: ignore[no-redef]
        """Fallback matching fmsave.models.common.CodedValue (label, raw, label_text)."""

        __slots__ = ("label", "raw")

        def __init__(self, label: enum.IntEnum, raw: int):
            self.label = label
            self.raw = raw

        @property
        def label_text(self) -> str:
            return self.label.name.lower()

    @dataclasses.dataclass(slots=True)
    class RealTeam:  # type: ignore[no-redef]
        team_id: int
        slot: int
        club_uid: int
        is_affiliate: bool
        team_type: RealCodedValue | None
        raw_max_age: int
        name: str
        short_name: str

    @dataclasses.dataclass(slots=True)
    class RealClub:  # type: ignore[no-redef]
        uid: int
        name: str
        short_name: str
        nation_id: int | None
        fa_nation_id: int | None
        city_id: int | None
        teams: tuple[RealTeam, ...]
        parent_club_uid: int | None
        parent_club_name: str | None
        reputation: int | None
        last_league_position: int | None
        unique_id: int
        gender: object

    @dataclasses.dataclass(slots=True)
    class RealLeagueTableSplit:  # type: ignore[no-redef]
        played: int
        won: int
        drawn: int
        lost: int
        goals_for: int
        goals_against: int
        points: int

    @dataclasses.dataclass(slots=True)
    class RealLeagueTableRow:  # type: ignore[no-redef]
        position: int
        team_id: int
        club_uid: int
        club_name: str
        club_short_name: str
        team_slot: int
        played: int
        won: int
        drawn: int
        lost: int
        goals_for: int
        goals_against: int
        points: int
        home: RealLeagueTableSplit
        away: RealLeagueTableSplit
        first_half: RealLeagueTableSplit
        second_half: RealLeagueTableSplit
        rounds_per_venue: int | None
        matches: tuple
        unknown: dict

    @dataclasses.dataclass(slots=True)
    class RealLeagueTable:  # type: ignore[no-redef]
        competition_id: int
        competition_name: str
        club_count: int
        rows: tuple[RealLeagueTableRow, ...]


def _coded(label: RealTeamType, raw: int | None = None) -> RealCodedValue:
    return RealCodedValue(label=label, raw=int(label) if raw is None else raw)


class TestR715TeamTypeClassification(unittest.TestCase):
    def test_classify_team_prioritizes_real_coded_value_over_slot_and_affiliate(self):
        # CodedValue(label=TeamType.FIRST_TEAM, raw=0) wins even when slot=1 or is_affiliate=True
        t_first_slot1 = types.SimpleNamespace(
            team_id=10,
            slot=1,
            is_affiliate=True,
            team_type=_coded(RealTeamType.FIRST_TEAM, 0),
        )
        self.assertTrue(ADAPTER._classify_team_is_first_team(t_first_slot1, 1))

        # CodedValue(label=TeamType.B_TEAM, raw=3) is NOT first team even when slot=0
        t_bteam_slot0 = types.SimpleNamespace(
            team_id=11,
            slot=0,
            is_affiliate=False,
            team_type=_coded(RealTeamType.B_TEAM, 3),
        )
        self.assertFalse(ADAPTER._classify_team_is_first_team(t_bteam_slot0, 0))

        # CodedValue(label=TeamType.U21, raw=10) is NOT first team
        t_u21 = types.SimpleNamespace(
            team_id=18,
            slot=0,
            is_affiliate=False,
            team_type=_coded(RealTeamType.U21, 10),
        )
        self.assertFalse(ADAPTER._classify_team_is_first_team(t_u21, 0))

        # CodedValue(label=TeamType.UNKNOWN, raw=-1) falls back to is_affiliate/slot
        t_unknown_slot0 = types.SimpleNamespace(
            team_id=19,
            slot=0,
            is_affiliate=False,
            team_type=_coded(RealTeamType.UNKNOWN, -1),
        )
        self.assertTrue(ADAPTER._classify_team_is_first_team(t_unknown_slot0, 0))
        t_unknown_slot1 = types.SimpleNamespace(
            team_id=20,
            slot=1,
            is_affiliate=False,
            team_type=_coded(RealTeamType.UNKNOWN, -1),
        )
        self.assertFalse(ADAPTER._classify_team_is_first_team(t_unknown_slot1, 1))

        # String enum fallback when CodedValue is absent
        t_str_first = types.SimpleNamespace(team_id=12, slot=2, team_type="first_team")
        self.assertTrue(ADAPTER._classify_team_is_first_team(t_str_first, 2))
        t_str_u21 = types.SimpleNamespace(team_id=13, slot=0, team_type="u21")
        self.assertFalse(ADAPTER._classify_team_is_first_team(t_str_u21, 0))

        # Fallback when team_type is None
        t_aff = types.SimpleNamespace(team_id=14, slot=0, is_affiliate=True, team_type=None)
        self.assertFalse(ADAPTER._classify_team_is_first_team(t_aff, 0))
        t_slot0 = types.SimpleNamespace(team_id=15, slot=0, is_affiliate=False, team_type=None)
        self.assertTrue(ADAPTER._classify_team_is_first_team(t_slot0, 0))
        t_is_first = types.SimpleNamespace(team_id=16, is_first_team=False, team_type=None)
        self.assertFalse(ADAPTER._classify_team_is_first_team(t_is_first, 0))
        t_idx = types.SimpleNamespace(team_id=17, team_type=None)
        self.assertTrue(ADAPTER._classify_team_is_first_team(t_idx, 0))
        self.assertFalse(ADAPTER._classify_team_is_first_team(t_idx, 1))

    def test_build_market_club_pools_uses_real_coded_value_team_type(self):
        club_a = types.SimpleNamespace(
            uid=200,
            nation_id=10,
            reputation=7000,
            teams=[
                types.SimpleNamespace(
                    team_id=2001,
                    slot=0,
                    is_affiliate=False,
                    team_type=_coded(RealTeamType.B_TEAM, 3),
                ),
                types.SimpleNamespace(
                    team_id=2002,
                    slot=1,
                    is_affiliate=False,
                    team_type=_coded(RealTeamType.FIRST_TEAM, 0),
                ),
            ],
        )
        our_club = types.SimpleNamespace(uid=100, nation_id=10, reputation=6500, teams=[])
        ci = types.SimpleNamespace(club_by_uid={100: our_club, 200: club_a})
        reserve_ids, bigger_uids, _league_uids = ADAPTER._build_market_club_pools(ci, 100, 6500)
        self.assertIn(2001, reserve_ids)
        self.assertNotIn(2002, reserve_ids)
        self.assertIn(200, bigger_uids)

    def test_canonical_and_mapper_extract_team_type_code_and_club_teams_lookup(self):
        for fn in (ADAPTER.extract_team_type_code, MAPPER._extract_team_type_code):
            self.assertEqual(fn(0), 0)
            self.assertEqual(fn(RealTeamType.FIRST_TEAM), 0)
            self.assertEqual(fn(_coded(RealTeamType.FIRST_TEAM, 0)), 0)
            self.assertEqual(fn(_coded(RealTeamType.B_TEAM, 3)), 3)
            self.assertEqual(fn(_coded(RealTeamType.U21, 10)), 10)
            self.assertEqual(fn("u18"), 12)
            self.assertIsNone(fn(_coded(RealTeamType.UNKNOWN, -1)))
            self.assertIsNone(fn(RealTeamType.UNKNOWN))
            self.assertIsNone(fn(-1))
            self.assertIsNone(fn(True))
            self.assertIsNone(fn(False))
            self.assertIsNone(fn("nonsense"))

        # Standalone fallback when _fmsave_adapter is None
        orig_adapter = MAPPER._fmsave_adapter
        try:
            MAPPER._fmsave_adapter = None
            self.assertEqual(MAPPER._extract_team_type_code(_coded(RealTeamType.FIRST_TEAM, 0)), 0)
            self.assertEqual(MAPPER._extract_team_type_code(_coded(RealTeamType.U21, 10)), 10)
            self.assertIsNone(MAPPER._extract_team_type_code(_coded(RealTeamType.UNKNOWN, -1)))
            self.assertIsNone(MAPPER._extract_team_type_code(True))
        finally:
            MAPPER._fmsave_adapter = orig_adapter

        club = types.SimpleNamespace(
            uid=100,
            teams=[
                types.SimpleNamespace(
                    team_id=1000,
                    slot=0,
                    team_type=_coded(RealTeamType.FIRST_TEAM, 0),
                    short_name="First Team",
                    name="BVB",
                    max_age=255,
                    is_affiliate=False,
                ),
                types.SimpleNamespace(
                    team_id=1001,
                    slot=1,
                    team_type=_coded(RealTeamType.B_TEAM, 3),
                    short_name="BVB II",
                    name="Borussia Dortmund II",
                    max_age=23,
                    is_affiliate=True,
                ),
                types.SimpleNamespace(
                    team_id=1002,
                    slot=2,
                    team_type=_coded(RealTeamType.U19, 11),
                    short_name="BVB U19",
                    name="Borussia Dortmund U19",
                    max_age=19,
                    is_affiliate=False,
                ),
            ],
        )
        ctx = types.SimpleNamespace(club_index=lambda: types.SimpleNamespace(club_by_uid={100: club}))
        save = types.SimpleNamespace(_context=ctx)
        by_id, by_slot = MAPPER._build_managed_club_teams_lookup(save, 100)
        self.assertEqual(by_id[1000]["teamType"], 0)
        self.assertIsNone(by_id[1000]["teamMaxAge"])
        self.assertEqual(by_id[1001]["teamType"], 3)
        self.assertEqual(by_id[1001]["teamName"], "BVB II")
        self.assertEqual(by_id[1001]["teamMaxAge"], 23)
        self.assertEqual(by_slot[2]["teamType"], 11)

    def test_owner_team_type_zero_preserved_over_parent_team_type(self):
        # Verify explicit `is not None` selection preserves 0 and TeamType.FIRST_TEAM
        p_int_zero = types.SimpleNamespace(
            uid=5001,
            name="Loaned Senior",
            age=22,
            club_uid=100,
            team_id=1000,
            team_slot=0,
            team_type=_coded(RealTeamType.FIRST_TEAM, 0),
            owner_team_type=0,
            parent_team_type=10,
            natural_positions=["MC"],
            accomplished_positions=[],
            attributes=types.SimpleNamespace(passing=14, vision=14, pace=13),
        )
        p_enum_zero = types.SimpleNamespace(
            uid=5002,
            name="Loaned Enum Senior",
            age=23,
            club_uid=100,
            team_id=1000,
            team_slot=0,
            team_type=_coded(RealTeamType.FIRST_TEAM, 0),
            owner_team_type=RealTeamType.FIRST_TEAM,
            parent_team_type=10,
            natural_positions=["MC"],
            accomplished_positions=[],
            attributes=types.SimpleNamespace(passing=14, vision=14, pace=13),
        )
        p_coded_zero = types.SimpleNamespace(
            uid=5003,
            name="Loaned Coded Senior",
            age=24,
            club_uid=100,
            team_id=1000,
            team_slot=0,
            team_type=_coded(RealTeamType.FIRST_TEAM, 0),
            owner_team_type=_coded(RealTeamType.FIRST_TEAM, 0),
            parent_team_type=_coded(RealTeamType.U21, 10),
            natural_positions=["MC"],
            accomplished_positions=[],
            attributes=types.SimpleNamespace(passing=14, vision=14, pace=13),
        )

        fake_save = types.SimpleNamespace(
            players=lambda: [p_int_zero, p_enum_zero, p_coded_zero],
            contracts=lambda: [],
            injuries=lambda: [],
            suspensions=lambda: [],
            player_match_stats=lambda: [],
            player_season_history=lambda: [],
        )
        orig_state = dict(MAPPER._STATE)
        try:
            MAPPER.step_close()
            MAPPER._STATE["save"] = fake_save
            MAPPER._STATE["club_uid"] = 100
            MAPPER._STATE["game_date"] = datetime.date(2026, 12, 22)
            MAPPER.step_players()
            by_uid = {p["uid"]: p for p in MAPPER._STATE["players_out"]}
            self.assertEqual(by_uid[5001]["ownerTeamType"], 0)
            self.assertEqual(by_uid[5002]["ownerTeamType"], 0)
            self.assertEqual(by_uid[5003]["ownerTeamType"], 0)
            self.assertEqual(by_uid[5001]["teamType"], 0)
        finally:
            MAPPER._STATE.clear()
            MAPPER._STATE.update(orig_state)


class TestR715ExternalContractChainAgreedTransfers(unittest.TestCase):
    def _make_player(self, *, club_uid=500, club_name="Porto", chain=None):
        contract = types.SimpleNamespace(
            wage=15000,
            end=datetime.date(2027, 6, 30),
            chain=chain,
        )
        return types.SimpleNamespace(
            uid=9001,
            name="Rafa Silva",
            age=26,
            club_uid=club_uid,
            club_name=club_name,
            position="AMC",
            natural_positions=["AMC"],
            accomplished_positions=["AMR"],
            contract=contract,
            transfer_value=8_500_000,
            transfer_value_state="ok",
            attributes=types.SimpleNamespace(
                pace=15, vision=16, decisions=14, stamina=14, determination=15
            ),
        )

    def test_contracted_player_future_third_party_deal_and_club_enrichment(self):
        game_date = datetime.date(2026, 12, 22)
        chain = [
            types.SimpleNamespace(
                club_uid=777,
                start=datetime.date(2027, 7, 1),
                kind="permanent",
                is_loan=False,
            )
        ]
        p = self._make_player(club_uid=500, club_name="Porto", chain=chain)
        cand = MAPPER._build_shortlist_target_dict(p, game_date, {}, managed_club_uid=100)
        self.assertIsNotNone(cand)
        self.assertTrue(cand.get("hasAgreedFutureTransfer"))
        self.assertEqual(cand.get("_agreedTransferClubUid"), 777)
        self.assertEqual(cand.get("agreedTransferType"), "permanent")
        self.assertTrue(cand.get("agreedTransferDate"))
        self.assertNotIn("currentAbility", cand)
        self.assertNotIn("potentialAbility", cand)

        club_by_uid = {777: types.SimpleNamespace(name="Benfica", reputation=8200)}
        ADAPTER._enrich_target_from_club_index(cand, p, club_by_uid, {}, managed_club_uid=100)
        self.assertEqual(cand.get("agreedTransferClub"), "Benfica")
        self.assertNotIn("_agreedTransferClubUid", cand)

    def test_free_agent_pending_chain_and_managed_club_exclusion(self):
        game_date = datetime.date(2026, 12, 22)
        # Free agent with pending loan deal to club 888
        fa_chain = [
            types.SimpleNamespace(
                club_uid=888,
                transfer_date=datetime.date(2027, 1, 1),
                kind="loan",
                is_loan=True,
            )
        ]
        fa = self._make_player(club_uid=None, club_name=None, chain=fa_chain)
        cand_fa = MAPPER._build_shortlist_target_dict(fa, game_date, {}, managed_club_uid=100)
        self.assertTrue(cand_fa.get("isFreeAgent"))
        self.assertTrue(cand_fa.get("hasAgreedFutureTransfer"))
        self.assertEqual(cand_fa.get("agreedTransferType"), "loan")
        ADAPTER._enrich_target_from_club_index(
            cand_fa, fa, {888: types.SimpleNamespace(name="Sporting CP")}, {}, managed_club_uid=100
        )
        self.assertEqual(cand_fa.get("agreedTransferClub"), "Sporting CP")

        # Destination == managed club must be excluded
        own_chain = [
            types.SimpleNamespace(
                club_uid=100,
                start=datetime.date(2027, 7, 1),
                is_loan=False,
            )
        ]
        p_own = self._make_player(club_uid=500, club_name="Porto", chain=own_chain)
        cand_own = MAPPER._build_shortlist_target_dict(p_own, game_date, {}, managed_club_uid=100)
        self.assertFalse(cand_own.get("hasAgreedFutureTransfer", False))

    def test_free_agent_expired_missing_date_and_mixed_real_contract_chains(self):
        game_date = datetime.date(2026, 12, 22)

        def _make_chain_entry(club_uid, club_name, start, end):
            if HAS_FMSAVE:
                return RealContractChainEntry(
                    club_uid=club_uid,
                    club_name=club_name,
                    team_id=club_uid * 10 if club_uid is not None else None,
                    wage=10_000,
                    start=start,
                    end=end,
                    has_terms=True,
                )
            return types.SimpleNamespace(
                club_uid=club_uid,
                club_name=club_name,
                team_id=club_uid * 10 if club_uid is not None else None,
                wage=10_000,
                start=start,
                end=end,
                has_terms=True,
            )

        def _make_contract(chain_entries):
            if HAS_FMSAVE:
                return RealContract(
                    player_uid=9001,
                    player_name="Free Agent",
                    club_uid=None,
                    club_name=None,
                    team_id=None,
                    wage=0,
                    start=None,
                    end=None,
                    end_source=None,
                    squad_status=None,
                    kind=None,
                    clauses=(),
                    on_loan=False,
                    loan_parent_club_uid=None,
                    loan_parent_club_name=None,
                    loan_start=None,
                    loan_end=None,
                    event_count=len(chain_entries),
                    chain=tuple(chain_entries),
                    chain_club_uids=tuple(e.club_uid for e in chain_entries if e.club_uid is not None),
                    chain_club_names=tuple(e.club_name for e in chain_entries if e.club_name is not None),
                    chain_club_uids_with_terms=tuple(e.club_uid for e in chain_entries if e.club_uid is not None),
                    chain_club_names_with_terms=tuple(e.club_name for e in chain_entries if e.club_name is not None),
                    unknown={},
                )
            return types.SimpleNamespace(chain=tuple(chain_entries))

        # 1. Expired historical chain entry (start < game_date) -> False
        expired = _make_contract([
            _make_chain_entry(10, "Arsenal", datetime.date(2023, 7, 1), datetime.date(2026, 6, 30)),
        ])
        self.assertEqual(
            MAPPER._extract_agreed_future_transfer(
                expired, game_date, is_free_agent=True, current_club_uid=None, managed_club_uid=100
            ),
            (False, None, None, None, None),
        )

        # 2. Same-day start (start == game_date) -> False
        same_day = _make_contract([
            _make_chain_entry(10, "Arsenal", game_date, datetime.date(2028, 6, 30)),
        ])
        self.assertEqual(
            MAPPER._extract_agreed_future_transfer(
                same_day, game_date, is_free_agent=True, current_club_uid=None, managed_club_uid=100
            ),
            (False, None, None, None, None),
        )

        # 3. Missing start date (start=None) -> False
        missing_date = _make_contract([
            _make_chain_entry(10, "Arsenal", None, datetime.date(2028, 6, 30)),
        ])
        self.assertEqual(
            MAPPER._extract_agreed_future_transfer(
                missing_date, game_date, is_free_agent=True, current_club_uid=None, managed_club_uid=100
            ),
            (False, None, None, None, None),
        )

        # 4. Missing game_date -> False
        future_only = _make_contract([
            _make_chain_entry(20, "Milan", datetime.date(2027, 7, 1), datetime.date(2030, 6, 30)),
        ])
        self.assertEqual(
            MAPPER._extract_agreed_future_transfer(
                future_only, None, is_free_agent=True, current_club_uid=None, managed_club_uid=100
            ),
            (False, None, None, None, None),
        )

        # 5. Mixed chain: one expired entry + one future entry -> returns ONLY the future deal
        mixed = _make_contract([
            _make_chain_entry(10, "Arsenal", datetime.date(2023, 7, 1), datetime.date(2026, 6, 30)),
            _make_chain_entry(20, "Milan", datetime.date(2027, 1, 15), datetime.date(2029, 6, 30)),
            _make_chain_entry(30, "Roma", datetime.date(2027, 7, 1), datetime.date(2030, 6, 30)),
        ])
        res = MAPPER._extract_agreed_future_transfer(
            mixed, game_date, is_free_agent=True, current_club_uid=None, managed_club_uid=100
        )
        self.assertEqual(res, (True, 20, "Milan", "15/01/2027", "permanent"))

    def test_malformed_chain_and_same_club_renewal_ignored(self):
        game_date = datetime.date(2026, 12, 22)
        # Non-iterable chain
        p_bad = self._make_player(chain=12345)
        cand_bad = MAPPER._build_shortlist_target_dict(p_bad, game_date, {}, managed_club_uid=100)
        self.assertFalse(cand_bad.get("hasAgreedFutureTransfer", False))

        # String chain
        p_str = self._make_player(chain="invalid")
        cand_str = MAPPER._build_shortlist_target_dict(p_str, game_date, {}, managed_club_uid=100)
        self.assertFalse(cand_str.get("hasAgreedFutureTransfer", False))

        # Same club renewal (dest == current club) and past date ignored
        p_renew = self._make_player(
            club_uid=500,
            chain=[
                types.SimpleNamespace(club_uid=500, start=datetime.date(2027, 7, 1)),
                types.SimpleNamespace(club_uid=777, start=datetime.date(2026, 7, 1)),
            ],
        )
        cand_renew = MAPPER._build_shortlist_target_dict(p_renew, game_date, {}, managed_club_uid=100)
        self.assertFalse(cand_renew.get("hasAgreedFutureTransfer", False))


class TestR715CrossLeagueBargainMarketsIndex(unittest.TestCase):
    def test_build_cross_league_value_index_filters_and_sorts_cheapest_first(self):
        records = []
        # League 1 (Managed, expensive): 32 players, transfer values ~2,000,000
        for i in range(32):
            pos = ("GK", "DEF", "MID", "FWD")[i % 4]
            records.append((1, "Premier League", "England", True, pos, 2_000_000, 40_000, 14))
        # League 2 (Bargain, cheap): 32 players, transfer values ~800,000
        for i in range(32):
            pos = ("GK", "DEF", "MID", "FWD")[i % 4]
            records.append((2, "Eredivisie", "Netherlands", False, pos, 800_000, 12_000, 14))
        # League 3 (Too small: 10 players < 30): excluded
        for i in range(10):
            records.append((3, "Small League", "Iceland", False, "MID", 200_000, 1_000, 14))

        idx = ADAPTER.build_cross_league_value_index(records, managed_competition_id=1)
        self.assertIsNotNone(idx)
        self.assertEqual(idx["minPricedPlayers"], 30)
        self.assertEqual(idx["totalQualifyingLeagues"], 2)
        self.assertEqual(idx["totalPricedPlayers"], 64)
        self.assertEqual(idx["managedCompetitionId"], 1)
        leagues = idx["leagues"]
        self.assertEqual(len(leagues), 2)
        # Cheapest first: Eredivisie before Premier League
        self.assertEqual(leagues[0]["competitionName"], "Eredivisie")
        self.assertFalse(leagues[0]["isManagedLeague"])
        self.assertLess(leagues[0]["medianValueRatio"], leagues[1]["medianValueRatio"])
        self.assertEqual(leagues[1]["competitionName"], "Premier League")
        self.assertTrue(leagues[1]["isManagedLeague"])
        self.assertEqual(leagues[0]["byPositionGroup"]["MID"]["pricedPlayers"], 8)
        self.assertEqual(leagues[0]["medianWeeklyWage"], 12_000)

    def test_build_cross_league_value_index_empty_returns_none(self):
        self.assertIsNone(ADAPTER.build_cross_league_value_index([]))
        too_few = [(1, "L1", "Eng", True, "MID", 1_000_000, 10_000, 12)] * 5
        self.assertIsNone(ADAPTER.build_cross_league_value_index(too_few))

    def test_stage3_and_stage4_real_club_objects_build_cross_league_index_and_exclude_cups(self):
        # Build a synthetic game_db buffer with 64 first-team players across 2 clubs
        # plus 4 capped/zero/reserve players that must be excluded from crossLeagueValueIndex
        rec_size = 64
        attr_off = 24
        tv_off = 56
        n_total = 68
        buf = bytearray(n_total * rec_size)
        offsets = []
        pindexes = []

        for i in range(n_total):
            off = i * rec_size
            offsets.append(off)
            pindexes.append(i)
            if i < 32:
                team_id = 1001  # Club 100 (Premier League, expensive)
                tv = 2_500_000
            elif i < 64:
                team_id = 2001  # Club 200 (Liga Portugal, bargain)
                tv = 750_000
            elif i == 64:
                team_id = 2002  # Reserve team of Club 200 -> excluded
                tv = 500_000
            elif i == 65:
                team_id = 2001  # Capped 300M -> excluded
                tv = 300_000_000
            elif i == 66:
                team_id = 2001  # Zero -> excluded
                tv = 0
            else:
                team_id = 2001  # Placeholder -> excluded
                tv = 0xDEADBEEF

            struct.pack_into("<I", buf, off + 0, team_id)
            buf[off + 4 + (i % 4)] = 20
            for j in range(10):
                buf[off + attr_off + j] = 70
            struct.pack_into("<I", buf, off + tv_off, tv)

        layout = types.SimpleNamespace(
            team_id_offset=0,
            ratings_offset=4,
            ratings_count=4,
            position_codes=("GK", "DC", "MC", "ST"),
            attributes_offset=attr_off,
            attribute_count=10,
            attribute_field_order=ADAPTER.BENCHMARK_ATTR_FIELDS,
            left_foot_index=-1,
            right_foot_index=-1,
            transfer_value_offset=tv_off,
            transfer_value_placeholder=0xDEADBEEF,
        )
        pr = types.SimpleNamespace(
            layout=layout,
            record_offsets=offsets,
            ambiguous_positions=set(),
            pindexes=pindexes,
        )
        # Real fmsave 0.24.0 Club & Team instances (slots=True, NO synthetic division_id!)
        club_100 = RealClub(
            uid=100,
            name="Arsenal",
            short_name="Arsenal",
            nation_id=1,
            fa_nation_id=1,
            city_id=1,
            teams=(
                RealTeam(
                    team_id=1001,
                    slot=0,
                    club_uid=100,
                    is_affiliate=False,
                    team_type=RealCodedValue(label=RealTeamType.FIRST_TEAM, raw=0),
                    raw_max_age=255,
                    name="Arsenal",
                    short_name="Arsenal",
                ),
            ),
            parent_club_uid=None,
            parent_club_name=None,
            reputation=8500,
            last_league_position=2,
            unique_id=100,
            gender=None,
        )
        club_200 = RealClub(
            uid=200,
            name="Sporting CP",
            short_name="Sporting",
            nation_id=2,
            fa_nation_id=2,
            city_id=2,
            teams=(
                RealTeam(
                    team_id=2001,
                    slot=0,
                    club_uid=200,
                    is_affiliate=False,
                    team_type=RealCodedValue(label=RealTeamType.FIRST_TEAM, raw=0),
                    raw_max_age=255,
                    name="Sporting CP",
                    short_name="Sporting",
                ),
                RealTeam(
                    team_id=2002,
                    slot=1,
                    club_uid=200,
                    is_affiliate=True,
                    team_type=RealCodedValue(label=RealTeamType.B_TEAM, raw=3),
                    raw_max_age=23,
                    name="Sporting B",
                    short_name="Sporting B",
                ),
            ),
            parent_club_uid=None,
            parent_club_name=None,
            reputation=7500,
            last_league_position=1,
            unique_id=200,
            gender=None,
        )
        self.assertFalse(hasattr(club_100, "division_id"))
        self.assertFalse(hasattr(club_200, "division_id"))

        ci = types.SimpleNamespace(
            team_to_club={1001: (100, 0), 2001: (200, 0), 2002: (200, 1)},
            affiliate_team_to_club={},
            club_by_uid={100: club_100, 200: club_200},
        )

        class _SectionCM:
            def __enter__(self):
                return bytes(buf)

            def __exit__(self, *args):
                return False

        ctx = types.SimpleNamespace(
            info=types.SimpleNamespace(
                game_date=datetime.date(2026, 12, 22), section_schemas={}, build="27.2.1"
            ),
            section=lambda _name: _SectionCM(),
            club_index=lambda: ci,
            player_records=lambda: pr,
        )
        save = types.SimpleNamespace(_context=ctx)
        state: dict = {}
        shared_idx = {"fast_sync": False, "player_weekly_wages": {i: 15_000 for i in range(n_total)}}

        def _pos_grp(code: str) -> str:
            return {"GK": "GK", "DC": "DEF", "MC": "MID", "ST": "FWD"}.get(code, "MID")

        # Stage 3: populates compact per-club buffer without requiring division_id or SPAN_REGION
        if HAS_FMSAVE:
            fmsave_ctx = nullcontext()
        else:
            stub_layouts = types.ModuleType("fmsave._layouts")
            stub_layouts.ContractLayout = object
            stub_layouts.find_layout = lambda *_a, **_kw: None
            stub_save = types.ModuleType("fmsave._save")
            stub_save.GAME_DB_SECTION = "game_db"
            stub_common = types.ModuleType("fmsave.models.common")
            stub_common.round_attribute_for_display = lambda raw: max(1, min(20, (raw + 2) // 5))
            stub_scan = types.ModuleType("fmsave.readers.player_scan")
            stub_scan.window_end = lambda offsets, i, total: offsets[i + 1] if i + 1 < len(offsets) else total
            fmsave_ctx = mock.patch.dict(
                sys.modules,
                {
                    "fmsave": types.ModuleType("fmsave"),
                    "fmsave._layouts": stub_layouts,
                    "fmsave._save": stub_save,
                    "fmsave.models": types.ModuleType("fmsave.models"),
                    "fmsave.models.common": stub_common,
                    "fmsave.readers": types.ModuleType("fmsave.readers"),
                    "fmsave.readers.player_scan": stub_scan,
                },
            )

        with fmsave_ctx:
            per_club = ADAPTER.extract_compact_club_benchmarks_fast(
                save,
                pos_group_fn=_pos_grp,
                shared_contract_index=shared_idx,
                state=state,
                managed_club_uid=100,
                comp_name_by_id={10: "Premier League", 20: "Liga Portugal"},
                nation_lookup={1: "England", 2: "Portugal"},
            )
        self.assertIsNotNone(per_club)
        self.assertIn(100, per_club)
        self.assertIn(200, per_club)
        compact_cl = state.get("compact_cross_league_by_club")
        self.assertIsInstance(compact_cl, dict)
        # 32 valid first-team players per club * 10 bytes (<BIIB>) = 320 bytes each
        self.assertEqual(len(compact_cl[100]), 32 * ADAPTER.COMPACT_CROSS_LEAGUE_RECORD_STRUCT.size)
        self.assertEqual(len(compact_cl[200]), 32 * ADAPTER.COMPACT_CROSS_LEAGUE_RECORD_STRUCT.size)

        # Stage 4: build real LeagueTable objects including domestic divisions AND cup groups
        zero_split = RealLeagueTableSplit(
            played=10, won=6, drawn=2, lost=2, goals_for=18, goals_against=10, points=20
        )

        def _make_row(pos: int, c_uid: int, t_id: int, name: str, rounds_pv: int | None):
            return RealLeagueTableRow(
                position=pos,
                team_id=t_id,
                club_uid=c_uid,
                club_name=name,
                club_short_name=name,
                team_slot=0,
                played=10,
                won=6,
                drawn=2,
                lost=2,
                goals_for=18,
                goals_against=10,
                points=20,
                home=zero_split,
                away=zero_split,
                first_half=zero_split,
                second_half=zero_split,
                rounds_per_venue=rounds_pv,
                matches=(),
                unknown={},
            )

        # Domestic League 10 (20 clubs, rounds_per_venue=19) containing Club 100
        pl_rows = tuple(
            _make_row(idx + 1, 100 if idx == 0 else 1000 + idx, 1001 + idx, "Arsenal" if idx == 0 else f"PL {idx}", 19)
            for idx in range(20)
        )
        pl_table = RealLeagueTable(
            competition_id=10, competition_name="Premier League", club_count=20, rows=pl_rows
        )

        # Domestic League 20 (18 clubs, rounds_per_venue=17) containing Club 200
        lp_rows = tuple(
            _make_row(idx + 1, 200 if idx == 0 else 2000 + idx, 2001 + idx, "Sporting CP" if idx == 0 else f"LP {idx}", 17)
            for idx in range(18)
        )
        lp_table = RealLeagueTable(
            competition_id=20, competition_name="Liga Portugal", club_count=18, rows=lp_rows
        )

        # Cup group tables that MUST be excluded (4-team cup group + multi-table disjoint cup + UCL)
        cup_group_small = RealLeagueTable(
            competition_id=99,
            competition_name="Domestic League Cup Group A",
            club_count=4,
            rows=tuple(_make_row(i + 1, 100 if i == 0 else 9000 + i, 9000 + i, f"Cup {i}", 3) for i in range(4)),
        )
        multi_group_a = RealLeagueTable(
            competition_id=88,
            competition_name="Cup Group Stage",
            club_count=8,
            rows=tuple(_make_row(i + 1, 200 if i == 0 else 8100 + i, 8100 + i, f"GrpA {i}", 7) for i in range(8)),
        )
        multi_group_b = RealLeagueTable(
            competition_id=88,
            competition_name="Cup Group Stage",
            club_count=8,
            rows=tuple(_make_row(i + 1, 8200 + i, 8200 + i, f"GrpB {i}", 7) for i in range(8)),
        )
        ucl_table = RealLeagueTable(
            competition_id=1301394,
            competition_name="UEFA Champions League",
            club_count=36,
            rows=tuple(_make_row(i + 1, 100 if i == 0 else 7000 + i, 7000 + i, f"UCL {i}", 4) for i in range(36)),
        )

        all_tables = [cup_group_small, multi_group_a, multi_group_b, ucl_table, pl_table, lp_table]

        # Run Stage 4 step_league_table end-to-end with fallback league_tables()
        fake_stage4_save = types.SimpleNamespace(league_tables=lambda: all_tables)
        orig_state = dict(MAPPER._STATE)
        try:
            MAPPER.step_close()
            MAPPER._STATE["save"] = fake_stage4_save
            MAPPER._STATE["club_uid"] = 100
            MAPPER._STATE["comp_name_by_id"] = {10: "Premier League", 20: "Liga Portugal"}
            MAPPER._STATE["nation_lookup"] = {1: "England", 2: "Portugal"}
            MAPPER._STATE["compact_cross_league_by_club"] = dict(compact_cl)
            MAPPER._STATE["cross_league_club_nations"] = dict(state["cross_league_club_nations"])
            MAPPER.step_league_table()

            # Stage 3 temporary buffer must be cleared before step_league_table returns
            self.assertIsNone(MAPPER._STATE.get("compact_cross_league_by_club"))
            self.assertIsNone(MAPPER._STATE.get("cross_league_club_nations"))

            ls = MAPPER._STATE.get("league_standing")
            self.assertIsNotNone(ls)
            cli = MAPPER._STATE.get("cross_league_value_index")
            self.assertIsNotNone(cli)
            self.assertEqual(cli["managedCompetitionId"], ls["competitionId"])
            self.assertEqual(cli["managedCompetitionId"], 10)
            self.assertEqual(cli["totalQualifyingLeagues"], 2)
            self.assertEqual(cli["totalPricedPlayers"], 64)
            self.assertEqual(cli["leagues"][0]["competitionId"], 20)
            self.assertEqual(cli["leagues"][0]["competitionName"], "Liga Portugal")
            self.assertEqual(cli["leagues"][0]["nationName"], "Portugal")
            self.assertFalse(cli["leagues"][0]["isManagedLeague"])
            self.assertEqual(cli["leagues"][1]["competitionId"], 10)
            self.assertEqual(cli["leagues"][1]["competitionName"], "Premier League")
            self.assertEqual(cli["leagues"][1]["nationName"], "England")
            self.assertTrue(cli["leagues"][1]["isManagedLeague"])

            # fast_sync mode degrades cleanly to None and clears temporary buffer
            MAPPER.step_close()
            MAPPER._STATE["save"] = fake_stage4_save
            MAPPER._STATE["club_uid"] = 100
            MAPPER._STATE["fast_sync"] = True
            MAPPER._STATE["compact_cross_league_by_club"] = dict(compact_cl)
            MAPPER.step_league_table()
            self.assertIsNone(MAPPER._STATE.get("cross_league_value_index"))
            self.assertIsNone(MAPPER._STATE.get("compact_cross_league_by_club"))
        finally:
            MAPPER._STATE.clear()
            MAPPER._STATE.update(orig_state)


if __name__ == "__main__":
    unittest.main()
