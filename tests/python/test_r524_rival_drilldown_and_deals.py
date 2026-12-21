"""Unit tests for Roadmap R524 — Rival club summaries, visible rosters, and agreed deals."""

from __future__ import annotations

from datetime import date
import importlib.util
import json
import os
import sys
import types
import unittest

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
    if PUBLIC_DIR not in sys.path:
        sys.path.insert(0, PUBLIC_DIR)
    spec = importlib.util.spec_from_file_location(name, file_path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


_install_stub_fmsave()
adapter = _load_module("fm_fmsave_adapter", os.path.join(PUBLIC_DIR, "fm_fmsave_adapter.py"))
mapper = _load_module("fm_save_mapper_r524", os.path.join(PUBLIC_DIR, "fm-save-mapper.py"))


def _make_player(
    uid: int,
    name: str,
    club_uid: int,
    pos: str,
    age: int,
    wage: int,
    market_value: int,
    expires: date | None = None,
    attrs: dict[str, int] | None = None,
    chain: object = None,
    ability_stars: float | None = None,
) -> types.SimpleNamespace:
    attr_ns = types.SimpleNamespace(**(attrs or {}))
    contract_ns = types.SimpleNamespace(
        wage=wage,
        expires=expires,
        end=expires,
        chain=chain,
    )
    return types.SimpleNamespace(
        uid=uid,
        name=name,
        club_uid=club_uid,
        natural_positions=[pos],
        position=pos,
        age=age,
        market_value=market_value,
        attributes=attr_ns,
        contract=contract_ns,
        ability_stars=ability_stars,
        # Deliberate CA/PA decoy attributes that must NEVER leak into output
        ca=165,
        pa=182,
        current_ability=165,
        potential_ability=182,
    )


class TestR524RivalDrilldownAndAgreedDeals(unittest.TestCase):
    def test_build_division_club_summaries_and_zero_ca_pa(self) -> None:
        p1 = _make_player(
            101,
            "I. Meslier",
            20,
            "GK",
            24,
            32000,
            18_000_000,
            expires=date(2026, 6, 30),
            attrs={"reflexes": 16, "one_on_ones": 15, "aerial_reach": 14},
            ability_stars=3.5,
        )
        p2 = _make_player(
            102,
            "J. Piroe",
            20,
            "ST",
            25,
            34000,
            22_000_000,
            expires=date(2027, 6, 30),
            attrs={"finishing": 16, "composure": 15, "off_the_ball": 15},
            ability_stars=4.0,
        )
        p3 = _make_player(
            201,
            "J. Trafford",
            10,
            "GK",
            22,
            25000,
            20_000_000,
            expires=date(2027, 6, 30),
            attrs={"reflexes": 15, "handling": 14, "positioning": 14},
            ability_stars=3.5,
        )

        clubs_meta = {
            10: {"name": "Burnley", "reputation": 7620},
            20: {"name": "Leeds United", "reputation": 7450},
        }
        summaries = adapter.build_division_club_summaries(
            [p1, p2, p3],
            clubs_meta,
            target_clubs={10, 20},
            game_date=date(2025, 3, 10),
            pos_group_fn=mapper._pos_group_for_benchmark,
        )
        self.assertEqual(len(summaries), 2)
        by_uid = {item["clubUid"]: item for item in summaries}
        leeds = by_uid[20]
        self.assertEqual(leeds["clubName"], "Leeds United")
        self.assertEqual(leeds["reputation"], 7450)
        self.assertEqual(leeds["squadValue"], 40_000_000)
        self.assertEqual(leeds["weeklyWageBill"], 66000)
        self.assertEqual(leeds["avgAge"], 24.5)
        self.assertEqual(leeds["playerCount"], 2)
        # Roster sorted by highest wage first
        self.assertEqual(leeds["roster"][0]["name"], "J. Piroe")
        self.assertEqual(leeds["roster"][0]["contractEnd"], "30/06/2027")
        self.assertEqual(leeds["roster"][0]["abilityStars"], 4.0)
        self.assertEqual(len(leeds["roster"][0]["keyAttributes"]), 3)

        serialized = json.dumps(summaries)
        for forbidden in ("current_ability", "potential_ability", '"ca"', '"pa"'):
            self.assertNotIn(forbidden, serialized.lower())

    def test_extract_agreed_incoming_deals_and_malformed_chain_fallback(self) -> None:
        managed_uid = 40
        game_dt = date(2025, 3, 15)

        future_transfer = _make_player(
            301,
            "Lucas Bergvall",
            20,
            "MC",
            19,
            15000,
            12_000_000,
            chain=[
                types.SimpleNamespace(
                    club_uid=20,
                    wage=15000,
                    start=date(2024, 7, 1),
                    end=date(2028, 6, 30),
                    has_terms=True,
                ),
                types.SimpleNamespace(
                    club_uid=managed_uid,
                    wage=9500,
                    start=date(2025, 7, 1),
                    end=date(2029, 6, 30),
                    has_terms=True,
                    transfer_fee=4_500_000,
                ),
            ],
        )
        future_loan = _make_player(
            302,
            "K. Elliott",
            10,
            "AMR",
            20,
            8000,
            6_000_000,
            chain=[
                types.SimpleNamespace(
                    club_uid=managed_uid,
                    wage=5000,
                    start=date(2025, 7, 1),
                    end=date(2026, 6, 30),
                    has_terms=False,
                    kind="loan",
                ),
            ],
        )
        # Renewal for player already at managed club should be skipped
        internal_renewal = _make_player(
            303,
            "Existing Captain",
            managed_uid,
            "DC",
            27,
            12000,
            8_000_000,
            chain=[
                types.SimpleNamespace(
                    club_uid=managed_uid,
                    wage=14000,
                    start=date(2025, 7, 1),
                    end=date(2028, 6, 30),
                    has_terms=True,
                ),
            ],
        )
        # Malformed chains must be ignored gracefully without throwing
        malformed_string_chain = _make_player(304, "Bad Chain Str", 20, "ST", 23, 5000, 1_000_000, chain="corrupt")
        malformed_int_chain = _make_player(305, "Bad Chain Int", 20, "ST", 23, 5000, 1_000_000, chain=12345)
        malformed_entry_chain = _make_player(
            306,
            "Bad Entry Date",
            20,
            "ST",
            23,
            5000,
            1_000_000,
            chain=[None, types.SimpleNamespace(club_uid=managed_uid, start="not-a-date", wage="bad")],
        )

        deals = adapter.extract_agreed_incoming_deals(
            [
                future_transfer,
                future_loan,
                internal_renewal,
                malformed_string_chain,
                malformed_int_chain,
                malformed_entry_chain,
            ],
            managed_uid,
            game_dt,
            club_names={10: "Burnley", 20: "Leeds United"},
        )
        self.assertEqual(len(deals), 2)
        by_name = {d["playerName"]: d for d in deals}
        self.assertEqual(by_name["Lucas Bergvall"]["dealType"], "transfer")
        self.assertEqual(by_name["Lucas Bergvall"]["weeklyWage"], 9500)
        self.assertEqual(by_name["Lucas Bergvall"]["fromClub"], "Leeds United")
        self.assertEqual(by_name["Lucas Bergvall"]["transferDate"], "01/07/2025")
        self.assertEqual(by_name["Lucas Bergvall"]["transferFee"], 4_500_000)

        self.assertEqual(by_name["K. Elliott"]["dealType"], "loan")
        self.assertEqual(by_name["K. Elliott"]["weeklyWage"], 5000)
        self.assertEqual(by_name["K. Elliott"]["fromClub"], "Burnley")

        serialized = json.dumps(deals)
        for forbidden in ("current_ability", "potential_ability", '"ca"', '"pa"'):
            self.assertNotIn(forbidden, serialized.lower())

    def test_compute_division_benchmarks_emits_club_summaries_and_agreed_deals(self) -> None:
        managed_uid = 40
        rival_uid = 20
        mapper._STATE["agreed_deals"] = []
        mapper._STATE["warnings"] = []
        mapper._STATE["game_date"] = date(2025, 3, 15)

        p_rival = _make_player(
            401,
            "W. Gnonto",
            rival_uid,
            "AML",
            21,
            26000,
            19_000_000,
            expires=date(2028, 6, 30),
            attrs={"pace": 17, "acceleration": 17, "dribbling": 16, "finishing": 13},
            chain=[
                types.SimpleNamespace(
                    club_uid=managed_uid,
                    wage=18000,
                    start=date(2025, 7, 1),
                    end=date(2029, 6, 30),
                    has_terms=True,
                ),
            ],
        )
        p_own = _make_player(
            402,
            "H. Wright",
            managed_uid,
            "ST",
            26,
            22000,
            14_000_000,
            expires=date(2027, 6, 30),
            attrs={"pace": 15, "finishing": 15, "acceleration": 15},
        )
        fake_clubs = [
            types.SimpleNamespace(uid=managed_uid, name="Coventry City", reputation=6680),
            types.SimpleNamespace(uid=rival_uid, name="Leeds United", reputation=7450),
        ]
        fake_save = types.SimpleNamespace(
            clubs=lambda: fake_clubs,
            players=lambda: [p_rival, p_own],
        )

        bench = mapper._compute_division_benchmarks(
            fake_save,
            managed_uid,
            {managed_uid, rival_uid},
            "Championship",
            "club_and_division",
        )
        self.assertIsNotNone(bench)
        assert bench is not None
        self.assertEqual(len(bench["clubSummaries"]), 2)
        self.assertEqual(len(mapper._STATE["agreed_deals"]), 1)
        self.assertEqual(mapper._STATE["agreed_deals"][0]["playerName"], "W. Gnonto")
        self.assertEqual(mapper._STATE["agreed_deals"][0]["weeklyWage"], 18000)

    def test_rival_summaries_read_fmsave_transfer_value_and_birth_date_and_skip_sentinels(self) -> None:
        game_dt = date(2027, 3, 15)
        try:
            import dataclasses
            from fmsave._frozen import FrozenMapping
            from fmsave.models.contracts import Contract, ContractEndSource
            from fmsave.models.players import (
                Ability,
                Attributes,
                Player,
                Positions,
                Reputation,
                TransferValueState,
            )

            def _make_real_player(
                uid: int,
                name: str,
                club_uid: int,
                birth_date: date,
                transfer_value: int | None,
                tv_state: TransferValueState,
                wage: int,
            ) -> Player:
                attr_kwargs = {f.name: 12 for f in dataclasses.fields(Attributes)}
                attr_kwargs.update({"pace": 16, "finishing": 15, "passing": 15})
                pos_kwargs = {f.name: 1 for f in dataclasses.fields(Positions)}
                pos_kwargs["stc"] = 20
                contract = Contract(
                    player_uid=uid,
                    player_name=name,
                    club_uid=club_uid,
                    club_name="Rival FC",
                    team_id=club_uid * 10,
                    wage=wage,
                    start=date(2025, 7, 1),
                    end=date(2029, 6, 30),
                    end_source=ContractEndSource.CONTRACT,
                    squad_status=None,
                    kind=None,
                    clauses=(),
                    on_loan=False,
                    loan_parent_club_uid=None,
                    loan_parent_club_name=None,
                    loan_start=None,
                    loan_end=None,
                    event_count=None,
                    chain=(),
                    chain_club_uids=(),
                    chain_club_names=(),
                    chain_club_uids_with_terms=(),
                    chain_club_names_with_terms=(),
                    unknown=FrozenMapping({}),
                )
                return Player(
                    uid=uid,
                    unique_id=uid,
                    name=name,
                    first_name=name.split()[0],
                    last_name=name.split()[-1],
                    common_name=None,
                    full_name=name,
                    legal_name=None,
                    birth_date=birth_date,
                    age=None,
                    nation_id=None,
                    second_nation_ids=(),
                    home_grown_nation_ids=(),
                    home_grown_club_uids=(),
                    home_grown_club_names=(),
                    height_cm=182,
                    ability=Ability(current=162, potential=178, potential_range_code=None),
                    reputation=Reputation(bucket=1, home=7000, current=7200, world=7100),
                    club_uid=club_uid,
                    club_name="Rival FC",
                    club_short_name="Rival",
                    club_nation_id=None,
                    club_fa_nation_id=None,
                    club_reputation=7500,
                    club_last_league_position=2,
                    team_id=club_uid * 10,
                    team_slot=0,
                    team_club_uid=club_uid,
                    team_club_name="Rival FC",
                    club_join_date=date(2025, 7, 1),
                    natural_positions=("ST",),
                    accomplished_positions=(),
                    personality=None,
                    attributes=Attributes(**attr_kwargs),
                    raw_attributes=Attributes(**attr_kwargs),
                    left_foot=12,
                    right_foot=18,
                    raw_left_foot=12,
                    raw_right_foot=18,
                    positions=Positions(**pos_kwargs),
                    transfer_value=transfer_value,
                    transfer_value_state=tv_state,
                    raw_condition=10000,
                    raw_match_sharpness=10000,
                    traits=(),
                    trait_bits=None,
                    on_loan=False,
                    loan_parent_club_uid=None,
                    loan_parent_club_name=None,
                    loan_start=None,
                    loan_end=None,
                    contract=contract,
                    suspensions=None,
                )

            p_star = _make_real_player(
                501, "Bukayo Star", 20, date(2001, 9, 5), 120_000_000, TransferValueState.OK, 200_000
            )
            p_capped = _make_real_player(
                502, "Capped Sentinel", 20, date(1999, 1, 10), 300_000_000, TransferValueState.PLACEHOLDER, 80_000
            )
            p_unset = _make_real_player(
                503, "Unset Value", 20, date(2003, 5, 20), 50_000_000, TransferValueState.UNSET, 40_000
            )
        except ImportError:
            p_star = types.SimpleNamespace(
                uid=501,
                name="Bukayo Star",
                club_uid=20,
                natural_positions=("ST",),
                age=None,
                birth_date=date(2001, 9, 5),
                transfer_value=120_000_000,
                transfer_value_state="ok",
                contract=types.SimpleNamespace(wage=200_000, end=date(2029, 6, 30)),
                attributes=types.SimpleNamespace(pace=16, finishing=15, passing=15),
                ca=162,
                pa=178,
            )
            p_capped = types.SimpleNamespace(
                uid=502,
                name="Capped Sentinel",
                club_uid=20,
                natural_positions=("ST",),
                age=None,
                birth_date=date(1999, 1, 10),
                transfer_value=300_000_000,
                transfer_value_state="placeholder",
                contract=types.SimpleNamespace(wage=80_000, end=date(2029, 6, 30)),
                attributes=types.SimpleNamespace(pace=14, finishing=14, passing=14),
            )
            p_unset = types.SimpleNamespace(
                uid=503,
                name="Unset Value",
                club_uid=20,
                natural_positions=("ST",),
                age=None,
                birth_date=date(2003, 5, 20),
                transfer_value=50_000_000,
                transfer_value_state="unset",
                contract=types.SimpleNamespace(wage=40_000, end=date(2029, 6, 30)),
                attributes=types.SimpleNamespace(pace=13, finishing=13, passing=13),
            )

        summaries = adapter.build_division_club_summaries(
            [p_star, p_capped, p_unset],
            {20: {"name": "Rival FC", "reputation": 7500}},
            target_clubs={20},
            game_date=game_dt,
            pos_group_fn=mapper._pos_group_for_benchmark,
        )
        self.assertEqual(len(summaries), 1)
        rival = summaries[0]
        # Only Bukayo Star's 120M counts; placeholder/capped (300M) and unset (50M) must be excluded
        self.assertEqual(rival["squadValue"], 120_000_000)
        # Ages on 2027-03-15: 25, 28, 23 -> average 25.3
        self.assertEqual(rival["avgAge"], 25.3)
        by_name = {p["name"]: p for p in rival["roster"]}
        self.assertEqual(by_name["Bukayo Star"]["marketValue"], 120_000_000)
        self.assertEqual(by_name["Bukayo Star"]["age"], 25)
        self.assertIsNone(by_name["Capped Sentinel"]["marketValue"])
        self.assertIsNone(by_name["Unset Value"]["marketValue"])

        serialized = json.dumps(summaries)
        for forbidden in ("current_ability", "potential_ability", '"ca"', '"pa"'):
            self.assertNotIn(forbidden, serialized.lower())

    def test_agreed_deals_scans_foreign_clubs_fixes_has_terms_and_sorts_chronologically(self) -> None:
        managed_uid = 40
        rival_uid = 20
        foreign_uid = 999
        game_dt = date(2026, 11, 1)
        mapper._STATE["agreed_deals"] = []
        mapper._STATE["warnings"] = []
        mapper._STATE["game_date"] = game_dt

        try:
            from fmsave.models.contracts import ContractChainEntry

            july_entry = ContractChainEntry(
                club_uid=managed_uid,
                club_name="Coventry City",
                team_id=400,
                wage=25000,
                start=date(2027, 7, 1),
                end=date(2031, 6, 30),
                has_terms=False,
            )
            jan_entry = ContractChainEntry(
                club_uid=managed_uid,
                club_name="Coventry City",
                team_id=400,
                wage=18000,
                start=date(2027, 1, 15),
                end=date(2030, 6, 30),
                has_terms=False,
            )
        except ImportError:
            july_entry = types.SimpleNamespace(
                club_uid=managed_uid,
                wage=25000,
                start=date(2027, 7, 1),
                end=date(2031, 6, 30),
                has_terms=False,
            )
            jan_entry = types.SimpleNamespace(
                club_uid=managed_uid,
                wage=18000,
                start=date(2027, 1, 15),
                end=date(2030, 6, 30),
                has_terms=False,
            )

        p_foreign_july = types.SimpleNamespace(
            uid=601,
            name="Summer Foreign Signing",
            club_uid=foreign_uid,
            club_name="SL Benfica",
            natural_positions=("MC",),
            age=None,
            birth_date=date(2004, 3, 10),
            transfer_value=15_000_000,
            transfer_value_state="ok",
            attributes=types.SimpleNamespace(passing=15, decisions=14),
            contract=types.SimpleNamespace(wage=14000, end=date(2028, 6, 30), chain=(july_entry,)),
            ca=155,
            pa=175,
        )
        p_foreign_jan = types.SimpleNamespace(
            uid=602,
            name="Winter Foreign Signing",
            club_uid=foreign_uid + 1,
            club_name="Boca Juniors",
            natural_positions=("ST",),
            age=None,
            birth_date=date(2005, 8, 20),
            transfer_value=10_000_000,
            transfer_value_state="ok",
            attributes=types.SimpleNamespace(finishing=15, pace=16),
            contract=types.SimpleNamespace(wage=9000, end=date(2028, 6, 30), chain=(jan_entry,)),
            ca=148,
            pa=172,
        )
        p_rival = _make_player(
            603, "Division Rival", rival_uid, "DC", 25, 20000, 12_000_000, expires=date(2028, 6, 30)
        )

        fake_clubs = [
            types.SimpleNamespace(uid=managed_uid, name="Coventry City", reputation=6680),
            types.SimpleNamespace(uid=rival_uid, name="Leeds United", reputation=7450),
            types.SimpleNamespace(uid=foreign_uid, name="SL Benfica", reputation=8100),
            types.SimpleNamespace(uid=foreign_uid + 1, name="Boca Juniors", reputation=7900),
        ]
        fake_save = types.SimpleNamespace(
            clubs=lambda: fake_clubs,
            players=lambda: [p_foreign_july, p_rival, p_foreign_jan],
        )

        bench = mapper._compute_division_benchmarks(
            fake_save,
            managed_uid,
            {managed_uid, rival_uid},
            "Championship",
            "club_and_division",
        )
        self.assertIsNotNone(bench)
        deals = mapper._STATE["agreed_deals"]
        self.assertEqual(len(deals), 2)
        # Chronological sort: 15/01/2027 must come strictly before 01/07/2027
        self.assertEqual([d["transferDate"] for d in deals], ["15/01/2027", "01/07/2027"])
        self.assertEqual([d["playerName"] for d in deals], ["Winter Foreign Signing", "Summer Foreign Signing"])
        # has_terms=False without loan indicator must be classified as "transfer", not "loan"
        self.assertEqual(deals[0]["dealType"], "transfer")
        self.assertEqual(deals[1]["dealType"], "transfer")
        self.assertEqual(deals[0]["fromClub"], "Boca Juniors")
        self.assertEqual(deals[1]["fromClub"], "SL Benfica")
        self.assertEqual(deals[0]["age"], 21)
        self.assertEqual(deals[1]["age"], 22)

        serialized = json.dumps(deals)
        for forbidden in ("current_ability", "potential_ability", '"ca"', '"pa"'):
            self.assertNotIn(forbidden, serialized.lower())

    def test_extract_agreed_incoming_deals_fast_finds_foreign_transfers_and_zero_save_players(self) -> None:
        import contextlib
        import struct
        from unittest import mock

        managed_uid = 40
        managed_tid = 400
        foreign_uid = 999
        foreign_tid = 9990
        game_dt = date(2026, 11, 1)

        # Synthetic game_db layout:
        # Record 0 (pindex=0, at offset 16): managed club player (team_id=managed_tid) -> MUST be skipped
        # Record 1 (pindex=1, at offset 64): foreign player (team_id=foreign_tid) with contract tag for managed_tid -> MUST be decoded
        tag = b"\x01\x00\x6c\x07"
        buf = bytearray(256)
        # Record 0 at offset 16: team_id at +4
        struct.pack_into("<I", buf, 16 + 4, managed_tid)
        # Contract tag for pindex=0 (sel=1) at offset 28: tag(4) + sel(4) + tid(4)
        buf[28:32] = tag
        struct.pack_into("<II", buf, 32, 1, managed_tid)
        # Record 1 at offset 64: team_id at +4
        struct.pack_into("<I", buf, 64 + 4, foreign_tid)
        # Contract tag for pindex=1 (sel=2) at offset 80: tag(4) + sel(4) + tid(4)
        buf[80:84] = tag
        struct.pack_into("<II", buf, 84, 2, managed_tid)
        game_db_bytes = bytes(buf)

        fake_pr = types.SimpleNamespace(
            record_offsets=(16, 64),
            pindexes=(0, 1),
            position_by_pindex={0: 0, 1: 1},
            ambiguous_positions=frozenset(),
            layout=types.SimpleNamespace(team_id_offset=4),
        )
        fake_ci = types.SimpleNamespace(
            team_to_club={
                managed_tid: (managed_uid, "Coventry City"),
                foreign_tid: (foreign_uid, "SL Benfica"),
            }
        )
        fake_contract_layout = types.SimpleNamespace(
            tag=tag,
            selector_offset=4,
            team_id_offset=8,
            chain_window_start_offset=0,
        )
        fake_info = types.SimpleNamespace(
            game_date=game_dt,
            build="27.2.0",
            file_name="test.fm",
            section_schemas={"game_db": 4000},
        )
        fake_ctx = types.SimpleNamespace(
            info=fake_info,
            section=lambda _name: contextlib.nullcontext(game_db_bytes),
            club_index=lambda: fake_ci,
            player_records=lambda: fake_pr,
            name_pools=lambda: types.SimpleNamespace(),
        )

        decoded_offsets: list[int] = []
        foreign_player = _make_player(
            701,
            "Joao Neves",
            foreign_uid,
            "MC",
            21,
            22000,
            35_000_000,
            chain=(
                types.SimpleNamespace(
                    club_uid=managed_uid,
                    wage=30000,
                    start=date(2027, 7, 1),
                    end=date(2031, 6, 30),
                    has_terms=True,
                    transfer_fee=12_000_000,
                ),
            ),
        )

        class FakeDecoder:
            def decode(self, _db, off, _end, **_kw):
                decoded_offsets.append(off)
                return foreign_player, None

        players_calls = 0

        def _forbidden_players():
            nonlocal players_calls
            players_calls += 1
            raise AssertionError("save.players() must never be called on a context-backed save")

        fake_save = types.SimpleNamespace(
            info=fake_info,
            _context=fake_ctx,
            clubs=lambda: [
                types.SimpleNamespace(uid=managed_uid, name="Coventry City", reputation=6680),
                types.SimpleNamespace(uid=foreign_uid, name="SL Benfica", reputation=8100),
            ],
            players=_forbidden_players,
        )

        # Patch fmsave modules for deterministic test independent of binary layout details
        fake_layouts_mod = types.ModuleType("fmsave._layouts")
        fake_layouts_mod.ContractLayout = type("ContractLayout", (), {})
        fake_layouts_mod.PersonBlockLayout = type("PersonBlockLayout", (), {})
        fake_layouts_mod.find_layout = lambda cls, *_a, **_kw: types.SimpleNamespace(
            layout=fake_contract_layout if cls is fake_layouts_mod.ContractLayout else types.SimpleNamespace()
        )
        fake_save_mod = types.ModuleType("fmsave._save")
        fake_save_mod.GAME_DB_SECTION = "game_db"
        fake_pscan_mod = types.ModuleType("fmsave.readers.player_scan")
        fake_pscan_mod.window_end = lambda pr, pos, db_len: (
            pr.record_offsets[pos + 1] if pos + 1 < len(pr.record_offsets) else db_len
        )
        fake_players_mod = types.ModuleType("fmsave.readers.players")
        fake_players_mod.build_player_decoder = lambda *_a, **_kw: FakeDecoder()

        patched_mods = {
            "fmsave._layouts": fake_layouts_mod,
            "fmsave._save": fake_save_mod,
            "fmsave.readers.player_scan": fake_pscan_mod,
            "fmsave.readers.players": fake_players_mod,
        }
        fallbacks: list[str] = []
        with mock.patch.dict(sys.modules, patched_mods):
            # Direct fast extractor check
            deals = adapter.extract_agreed_incoming_deals_fast(
                fake_save,
                managed_uid,
                game_dt,
                club_names={foreign_uid: "SL Benfica"},
                budget_sec=4.0,
                record_fallback=lambda k, e: fallbacks.append(f"{k}:{e}"),
            )
            self.assertEqual(fallbacks, [])
            self.assertEqual(decoded_offsets, [64])  # Only foreign candidate decoded; own player skipped
            assert deals is not None
            self.assertEqual(len(deals), 1)
            self.assertEqual(deals[0]["playerName"], "Joao Neves")
            self.assertEqual(deals[0]["fromClub"], "SL Benfica")
            self.assertEqual(deals[0]["dealType"], "transfer")
            self.assertEqual(deals[0]["transferDate"], "01/07/2027")
            serialized = json.dumps(deals)
            for forbidden in ("current_ability", "potential_ability", '"ca"', '"pa"'):
                self.assertNotIn(forbidden, serialized.lower())

            # Via _compute_division_benchmarks: zero save.players() calls even with compact_index
            mapper._STATE["agreed_deals"] = []
            mapper._STATE["warnings"] = []
            mapper._STATE["game_date"] = game_dt
            decoded_offsets.clear()
            bench = mapper._compute_division_benchmarks(
                fake_save,
                managed_uid,
                {managed_uid},
                "Championship",
                "club_and_division",
                compact_index={},
            )
            self.assertIsNotNone(bench)
            self.assertEqual(players_calls, 0)
            self.assertEqual(len(mapper._STATE["agreed_deals"]), 1)
            self.assertEqual(mapper._STATE["agreed_deals"][0]["playerName"], "Joao Neves")

    def test_extract_agreed_incoming_deals_fast_budget_expiry(self) -> None:
        import contextlib
        import struct
        from unittest import mock

        managed_uid = 40
        managed_tid = 400
        foreign_tid = 9990
        game_dt = date(2026, 11, 1)
        tag = b"\x01\x00\x6c\x07"
        buf = bytearray(256)
        struct.pack_into("<I", buf, 16 + 4, foreign_tid)
        buf[28:32] = tag
        struct.pack_into("<II", buf, 32, 1, managed_tid)
        struct.pack_into("<I", buf, 80 + 4, foreign_tid)
        buf[96:100] = tag
        struct.pack_into("<II", buf, 100, 2, managed_tid)
        game_db_bytes = bytes(buf)

        fake_pr = types.SimpleNamespace(
            record_offsets=(16, 80),
            pindexes=(0, 1),
            position_by_pindex={0: 0, 1: 1},
            ambiguous_positions=frozenset(),
            layout=types.SimpleNamespace(team_id_offset=4),
        )
        fake_ci = types.SimpleNamespace(team_to_club={managed_tid: (managed_uid, "Coventry City")})
        fake_contract_layout = types.SimpleNamespace(
            tag=tag, selector_offset=4, team_id_offset=8, chain_window_start_offset=0
        )
        fake_info = types.SimpleNamespace(
            game_date=game_dt, build="27.2.0", file_name="test.fm", section_schemas={"game_db": 4000}
        )
        fake_ctx = types.SimpleNamespace(
            info=fake_info,
            section=lambda _name: contextlib.nullcontext(game_db_bytes),
            club_index=lambda: fake_ci,
            player_records=lambda: fake_pr,
            name_pools=lambda: types.SimpleNamespace(),
        )
        fake_save = types.SimpleNamespace(info=fake_info, _context=fake_ctx)

        # 1. Immediate budget expiry (budget_sec=0.0) returns [] without scanning
        res_zero = adapter.extract_agreed_incoming_deals_fast(
            fake_save, managed_uid, game_dt, budget_sec=0.0
        )
        self.assertEqual(res_zero, [])

        # 2. Mid-decode budget expiry stops after 1st candidate and returns already-found deal
        p1 = _make_player(
            801,
            "First Deal",
            999,
            "ST",
            22,
            10000,
            5_000_000,
            chain=(
                types.SimpleNamespace(
                    club_uid=managed_uid,
                    wage=12000,
                    start=date(2027, 7, 1),
                    end=date(2030, 6, 30),
                    has_terms=True,
                ),
            ),
        )
        p2 = _make_player(
            802,
            "Second Deal",
            999,
            "MC",
            23,
            11000,
            6_000_000,
            chain=(
                types.SimpleNamespace(
                    club_uid=managed_uid,
                    wage=13000,
                    start=date(2027, 8, 1),
                    end=date(2030, 6, 30),
                    has_terms=True,
                ),
            ),
        )
        decoded_count = 0
        clock_val = [0.0]

        def _fake_monotonic() -> float:
            return clock_val[0]

        class TimedDecoder:
            def decode(self, _db, off, _end, **_kw):
                nonlocal decoded_count
                decoded_count += 1
                clock_val[0] = 5.0  # Expire budget after decoding first candidate
                return (p1 if off == 16 else p2), None

        fake_layouts_mod = types.ModuleType("fmsave._layouts")
        fake_layouts_mod.ContractLayout = type("ContractLayout", (), {})
        fake_layouts_mod.PersonBlockLayout = type("PersonBlockLayout", (), {})
        fake_layouts_mod.find_layout = lambda cls, *_a, **_kw: types.SimpleNamespace(
            layout=fake_contract_layout if cls is fake_layouts_mod.ContractLayout else types.SimpleNamespace()
        )
        fake_save_mod = types.ModuleType("fmsave._save")
        fake_save_mod.GAME_DB_SECTION = "game_db"
        fake_pscan_mod = types.ModuleType("fmsave.readers.player_scan")
        fake_pscan_mod.window_end = lambda pr, pos, db_len: (
            pr.record_offsets[pos + 1] if pos + 1 < len(pr.record_offsets) else db_len
        )
        fake_players_mod = types.ModuleType("fmsave.readers.players")
        fake_players_mod.build_player_decoder = lambda *_a, **_kw: TimedDecoder()

        with mock.patch.dict(
            sys.modules,
            {
                "fmsave._layouts": fake_layouts_mod,
                "fmsave._save": fake_save_mod,
                "fmsave.readers.player_scan": fake_pscan_mod,
                "fmsave.readers.players": fake_players_mod,
            },
        ):
            res_partial = adapter.extract_agreed_incoming_deals_fast(
                fake_save,
                managed_uid,
                game_dt,
                budget_sec=3.0,
                monotonic_fn=_fake_monotonic,
            )
            self.assertEqual(decoded_count, 1)
            assert res_partial is not None
            self.assertEqual([d["playerName"] for d in res_partial], ["First Deal"])

    def test_step_league_table_compact_index_evicts_player_phase_cache(self) -> None:
        import contextlib
        from unittest import mock

        evicted_saves: list[object] = []
        fake_info = types.SimpleNamespace(
            game_date=date(2026, 11, 1),
            build="27.2.0",
            file_name="test.fm",
            section_schemas={"game_db": 4000},
        )
        fake_ctx = types.SimpleNamespace(
            info=fake_info,
            section=lambda _name: contextlib.nullcontext(b"\x00" * 32),
            club_index=lambda: types.SimpleNamespace(team_to_club={}),
        )
        fake_save = types.SimpleNamespace(info=fake_info, _context=fake_ctx, clubs=lambda: [])
        fake_row = types.SimpleNamespace(
            club_uid=40,
            club_name="Coventry City",
            team_slot=0,
            team_id=400,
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
        fake_lt = types.SimpleNamespace(
            competition_id=50,
            competition_name="Championship",
            club_count=1,
            rows=[fake_row],
        )
        mapper.step_close()
        mapper._STATE.update(
            {
                "save": fake_save,
                "club_uid": 40,
                "club_name": "Coventry City",
                "club_division_id": 50,
                "game_date": date(2026, 11, 1),
                "fast_sync": False,
                "import_scope": "club_and_division",
                "defer_division_benchmarks": True,
                "compact_club_benchmarks": {40: bytearray()},
                "competition_rules": {},
                "comp_name_by_id": {50: "Championship"},
                "played_matches": [],
                "upcoming_fixtures": [],
            }
        )
        fake_layouts_mod = types.ModuleType("fmsave._layouts")
        fake_layouts_mod.ContractLayout = type("ContractLayout", (), {})
        fake_layouts_mod.PersonBlockLayout = type("PersonBlockLayout", (), {})
        fake_layouts_mod.find_layout = lambda *_a, **_kw: types.SimpleNamespace(layout=types.SimpleNamespace())
        fake_save_mod = types.ModuleType("fmsave._save")
        fake_save_mod.GAME_DB_SECTION = "game_db"
        fake_pscan_mod = types.ModuleType("fmsave.readers.player_scan")
        fake_pscan_mod.window_end = lambda _pr, _pos, db_len: db_len
        fake_players_mod = types.ModuleType("fmsave.readers.players")
        fake_players_mod.build_player_decoder = lambda *_a, **_kw: None
        try:
            with (
                mock.patch.dict(
                    sys.modules,
                    {
                        "fmsave._layouts": fake_layouts_mod,
                        "fmsave._save": fake_save_mod,
                        "fmsave.readers.player_scan": fake_pscan_mod,
                        "fmsave.readers.players": fake_players_mod,
                    },
                ),
                mock.patch.object(
                    mapper,
                    "_extract_club_league_table_and_rules_fast",
                    return_value=(fake_lt, fake_row, {}),
                ),
                mock.patch.object(mapper, "_evict_finished_span_phase_cache", return_value=None),
                mock.patch.object(
                    mapper,
                    "_evict_finished_player_phase_cache",
                    side_effect=lambda s: evicted_saves.append(s),
                ),
            ):
                mapper.step_league_table()
            self.assertEqual(evicted_saves, [fake_save])
        finally:
            mapper.step_close()


if __name__ == "__main__":
    unittest.main()
