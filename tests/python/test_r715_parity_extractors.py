"""R715 unit tests for TeamType metadata, external contract.chain agreed deals,
and cross-league Bargain Markets value index extraction."""

from __future__ import annotations

import datetime
import struct
import types
import unittest
from pathlib import Path
import importlib.util

ROOT = Path(__file__).resolve().parents[2]


def _load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, str(path))
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


ADAPTER = _load_module("fm_fmsave_adapter_r715", ROOT / "public" / "fm_fmsave_adapter.py")
MAPPER = _load_module("fm_save_mapper_r715", ROOT / "public" / "fm-save-mapper.py")


class _CodedVal:
    def __init__(self, code: int, name: str = ""):
        self.code = code
        self.value = types.SimpleNamespace(name=name)


class TestR715TeamTypeClassification(unittest.TestCase):
    def test_classify_team_prioritizes_team_type_over_slot_and_affiliate(self):
        # team_type=FIRST_TEAM (0) wins even when slot=1 or is_affiliate=True
        t_first_slot1 = types.SimpleNamespace(
            team_id=10, slot=1, is_affiliate=False, team_type=_CodedVal(0, "FIRST_TEAM")
        )
        self.assertTrue(ADAPTER._classify_team_is_first_team(t_first_slot1, 1))

        # team_type=B_TEAM (3) is NOT first team even when slot=0
        t_bteam_slot0 = types.SimpleNamespace(
            team_id=11, slot=0, is_affiliate=False, team_type=_CodedVal(3, "B_TEAM")
        )
        self.assertFalse(ADAPTER._classify_team_is_first_team(t_bteam_slot0, 0))

        # String enum fallback when code is absent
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

    def test_build_market_club_pools_uses_team_type(self):
        club_a = types.SimpleNamespace(
            uid=200,
            division_id=1,
            nation_id=10,
            reputation=7000,
            teams=[
                types.SimpleNamespace(team_id=2001, slot=0, is_affiliate=False, team_type=_CodedVal(3, "B_TEAM")),
                types.SimpleNamespace(team_id=2002, slot=1, is_affiliate=False, team_type=_CodedVal(0, "FIRST_TEAM")),
            ],
        )
        our_club = types.SimpleNamespace(uid=100, division_id=1, nation_id=10, reputation=6500, teams=[])
        ci = types.SimpleNamespace(club_by_uid={100: our_club, 200: club_a})
        reserve_ids, bigger_uids, league_uids = ADAPTER._build_market_club_pools(ci, 100, 6500)
        self.assertIn(2001, reserve_ids)
        self.assertNotIn(2002, reserve_ids)
        self.assertIn(200, bigger_uids)
        self.assertIn(200, league_uids)

    def test_mapper_extract_team_type_code_and_club_teams_lookup(self):
        self.assertEqual(MAPPER._extract_team_type_code(0), 0)
        self.assertEqual(MAPPER._extract_team_type_code(_CodedVal(3, "B_TEAM")), 3)
        self.assertEqual(MAPPER._extract_team_type_code(types.SimpleNamespace(value=10)), 10)
        self.assertEqual(MAPPER._extract_team_type_code("u18"), 12)
        self.assertIsNone(MAPPER._extract_team_type_code(-1))
        self.assertIsNone(MAPPER._extract_team_type_code(True))
        self.assertIsNone(MAPPER._extract_team_type_code("nonsense"))

        club = types.SimpleNamespace(
            uid=100,
            teams=[
                types.SimpleNamespace(
                    team_id=1000, slot=0, team_type=_CodedVal(0, "FIRST_TEAM"),
                    short_name="First Team", name="BVB", max_age=255, is_affiliate=False,
                ),
                types.SimpleNamespace(
                    team_id=1001, slot=1, team_type=_CodedVal(3, "B_TEAM"),
                    short_name="BVB II", name="Borussia Dortmund II", max_age=23, is_affiliate=True,
                ),
                types.SimpleNamespace(
                    team_id=1002, slot=2, team_type=_CodedVal(11, "U19"),
                    short_name="BVB U19", name="Borussia Dortmund U19", max_age=19, is_affiliate=False,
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
            attributes=types.SimpleNamespace(pace=15, vision=16, decisions=14, stamina=14, determination=15),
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

    def test_extract_compact_club_benchmarks_fast_populates_cross_league_index(self):
        try:
            from fmsave._layouts import ContractLayout, find_layout  # noqa: F401
            from fmsave._save import GAME_DB_SECTION  # noqa: F401
            from fmsave.models.common import round_attribute_for_display  # noqa: F401
            from fmsave.readers.player_scan import window_end  # noqa: F401
        except ImportError:
            self.skipTest("fmsave internal modules not installed in this Python interpreter")
        # Build a synthetic game_db buffer with 64 first-team players across 2 leagues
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
                team_id = 1001  # Club 100 (League 10, expensive)
                tv = 2_500_000
            elif i < 64:
                team_id = 2001  # Club 200 (League 20, bargain)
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
            # ratings at off + 4..8 (4 positions: GK, DC, MC, ST)
            buf[off + 4 + (i % 4)] = 20
            # 10 attributes at off + 24..34 (raw 1-100 scale -> display ~14)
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
        club_100 = types.SimpleNamespace(
            uid=100,
            division_id=10,
            nation_id=1,
            teams=[types.SimpleNamespace(team_id=1001, slot=0, team_type=_CodedVal(0, "FIRST_TEAM"))],
        )
        club_200 = types.SimpleNamespace(
            uid=200,
            division_id=20,
            nation_id=2,
            teams=[
                types.SimpleNamespace(team_id=2001, slot=0, team_type=_CodedVal(0, "FIRST_TEAM")),
                types.SimpleNamespace(team_id=2002, slot=1, team_type=_CodedVal(3, "B_TEAM")),
            ],
        )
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
            info=types.SimpleNamespace(game_date=datetime.date(2026, 12, 22), section_schemas={}, build="27.2.1"),
            section=lambda _name: _SectionCM(),
            club_index=lambda: ci,
            player_records=lambda: pr,
        )
        save = types.SimpleNamespace(_context=ctx)
        state: dict = {}
        shared_idx = {"fast_sync": False, "player_weekly_wages": {i: 15_000 for i in range(n_total)}}

        def _pos_grp(code: str) -> str:
            return {"GK": "GK", "DC": "DEF", "MC": "MID", "ST": "FWD"}.get(code, "MID")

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
        cli = state.get("cross_league_value_index")
        self.assertIsNotNone(cli)
        self.assertEqual(cli["totalQualifyingLeagues"], 2)
        self.assertEqual(cli["totalPricedPlayers"], 64)
        self.assertEqual(cli["leagues"][0]["competitionName"], "Liga Portugal")
        self.assertEqual(cli["leagues"][0]["nationName"], "Portugal")
        self.assertEqual(cli["leagues"][1]["competitionName"], "Premier League")
        self.assertTrue(cli["leagues"][1]["isManagedLeague"])


if __name__ == "__main__":
    unittest.main()
