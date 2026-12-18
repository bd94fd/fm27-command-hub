"""Unit tests for Roadmap R368 — Bounded expiring-contract market scan.

Verifies:
1. Bounded wall-clock budget enforcement and 250-target cap.
2. Exclusion of managed squad UIDs, club team IDs, managed club UID, and in-game shortlist UIDs.
3. Prioritization by club-relative wage affordability and expiry urgency.
4. Strict ZERO raw CA/PA and ZERO hidden attribute keys on every `save_market_scan` target.
5. Fast Sync skip vs Full Sync execution in `step_3_4_market_scan_and_release_gamedb`,
   including `game_db` borrow release before Stage 4.
6. Byte-level `extract_expiring_market_scan_fast` scanning of `GAME_DB_SECTION` with
   `player_records` and `contract_layout` offsets.
"""

from __future__ import annotations

from contextlib import contextmanager
from datetime import date, datetime
import importlib.util
import json
import os
import struct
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
    mod.__version__ = "0.18.6"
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
adapter = _load_module("fm_fmsave_adapter", os.path.join(PUBLIC_DIR, "fm_fmsave_adapter.py"))
mapper = _load_module("fm_save_mapper_r368_test", os.path.join(PUBLIC_DIR, "fm-save-mapper.py"))


def _pack_fm_date(d: date) -> bytes:
    day_of_year = d.timetuple().tm_yday
    return struct.pack("<HH", day_of_year & 0x1FF, d.year)


def _make_player_obj(
    uid: int,
    name: str,
    *,
    club_uid: int | None = 999,
    club_name: str | None = "Rival FC",
    team_id: int | None = 5000,
    wage: int = 20_000,
    contract_end: date | None = date(2027, 6, 30),
    is_free_agent: bool = False,
    age: int = 24,
    pos: str = "MC",
) -> types.SimpleNamespace:
    if is_free_agent:
        club_uid = None
        club_name = None
        team_id = 0
        contract = None
    else:
        contract = types.SimpleNamespace(end=contract_end, wage=wage)
    return types.SimpleNamespace(
        uid=uid,
        name=name,
        age=age,
        position=pos,
        natural_positions=[pos],
        accomplished_positions=[],
        club_uid=club_uid,
        club_name=club_name,
        team_id=team_id,
        contract=contract,
        wage=wage,
        # Intentionally attach prohibited raw fields to prove they are never emitted
        ca=165,
        pa=182,
        current_ability=165,
        potential_ability=182,
        internal_reliability=19,
        hidden_personality={"professionalism": 18},
        attributes=types.SimpleNamespace(
            pace=14,
            vision=15,
            decisions=14,
            stamina=15,
            passing=15,
            determination=16,
            ca=165,
            pa=182,
        ),
        personality=types.SimpleNamespace(
            professionalism=18,
            consistency=16,
            important_matches=15,
        ),
    )


def _assert_zero_prohibited_keys(node: object, path: str = "root") -> None:
    prohibited = {
        "ca",
        "pa",
        "current_ability",
        "currentability",
        "potential_ability",
        "potentialability",
        "internal_reliability",
        "internalreliability",
        "hidden_personality",
        "hiddenpersonality",
    }
    if isinstance(node, dict):
        for k, v in node.items():
            assert str(k).lower() not in prohibited, f"Prohibited key {k!r} leaked at {path}"
            _assert_zero_prohibited_keys(v, f"{path}.{k}")
    elif isinstance(node, list):
        for i, item in enumerate(node):
            _assert_zero_prohibited_keys(item, f"{path}[{i}]")


class TestExpiringMarketScan(unittest.TestCase):
    def setUp(self) -> None:
        mapper.step_close()

    def tearDown(self) -> None:
        mapper.step_close()

    def test_decode_fm_game_date_and_priority_ordering(self) -> None:
        raw = _pack_fm_date(date(2027, 6, 30))
        self.assertEqual(adapter._decode_fm_game_date(raw, 0, len(raw)), date(2027, 6, 30))
        self.assertIsNone(adapter._decode_fm_game_date(b"\x00\x00\x00\x00", 0, 4))

        # Club wage cap 50k: affordable free agent < affordable 4m Bosman < affordable 10m < expensive 4m
        fa_key = adapter._market_candidate_priority_key(True, 0, 0, 50_000)
        bosman_affordable = adapter._market_candidate_priority_key(False, 4, 35_000, 50_000)
        exp12_affordable = adapter._market_candidate_priority_key(False, 10, 35_000, 50_000)
        bosman_over_cap = adapter._market_candidate_priority_key(False, 4, 150_000, 50_000)
        self.assertLess(fa_key, bosman_affordable)
        self.assertLess(bosman_affordable, exp12_affordable)
        self.assertLess(exp12_affordable, bosman_over_cap)

    def test_full_sync_vs_fast_sync_and_exclusions_in_step_3_4(self) -> None:
        clock = date(2027, 1, 15)
        squad_player = _make_player_obj(101, "Own Squad Star", club_uid=10, team_id=1001, contract_end=date(2027, 6, 30))
        club_team_player = _make_player_obj(102, "Own U21 Star", club_uid=99, team_id=1002, contract_end=date(2027, 6, 30))
        shortlist_player = _make_player_obj(201, "Shortlisted Target", club_uid=20, team_id=2001, contract_end=date(2027, 6, 30))
        bosman_affordable = _make_player_obj(301, "Bosman Bargain", club_uid=30, team_id=3001, wage=30_000, contract_end=date(2027, 6, 30))
        free_agent = _make_player_obj(302, "Free Agent Gem", is_free_agent=True)
        exp12_expensive = _make_player_obj(303, "Expensive Expiring", club_uid=31, team_id=3002, wage=180_000, contract_end=date(2027, 11, 30))
        long_contract = _make_player_obj(304, "Long Deal Player", club_uid=32, team_id=3003, wage=20_000, contract_end=date(2029, 6, 30))

        class _FakeSave:
            def shortlist(self):
                return [shortlist_player]

            def market_scan_candidates(self):
                return [
                    squad_player,
                    club_team_player,
                    shortlist_player,
                    exp12_expensive,
                    bosman_affordable,
                    free_agent,
                    long_contract,
                ]

        # Full Sync: runs market scan, excludes squad / club_team_ids / shortlist / >12m contracts
        mapper._STATE["save"] = _FakeSave()
        mapper._STATE["club_uid"] = 10
        mapper._STATE["game_date"] = clock
        mapper._STATE["club_team_ids"] = {1001, 1002}
        mapper._STATE["players_out"] = [{"uid": 101, "wagePw": 45_000}]

        exited_borrow = {"called": False}

        def _fake_exit_borrow() -> None:
            exited_borrow["called"] = True

        with mock.patch.object(mapper, "_exit_game_db_borrow", side_effect=_fake_exit_borrow):
            summary = json.loads(mapper.step_3_4_market_scan_and_release_gamedb(fast_sync=False))

        self.assertTrue(exited_borrow["called"])
        self.assertFalse(summary["marketScanSkipped"])
        self.assertEqual(summary["inGameTargets"], 1)
        self.assertEqual(summary["marketScanTargets"], 3)
        self.assertEqual(summary["recruitmentTargets"], 4)

        targets = mapper._STATE["recruitment_targets"]
        in_game = [t for t in targets if t["shortlistOrigin"] == "in_game_shortlist"]
        market = [t for t in targets if t["shortlistOrigin"] == "save_market_scan"]
        self.assertEqual([t["uid"] for t in in_game], [201])
        # Free agent first, then affordable Bosman <=6m, then expensive 11m
        self.assertEqual([t["uid"] for t in market], [302, 301, 303])
        _assert_zero_prohibited_keys(targets)

        # Fast Sync: skips whole-save market scan while preserving in-game shortlist
        mapper.step_close()
        mapper._STATE["save"] = _FakeSave()
        mapper._STATE["club_uid"] = 10
        mapper._STATE["game_date"] = clock
        mapper._STATE["club_team_ids"] = {1001, 1002}
        mapper._STATE["players_out"] = [{"uid": 101, "wagePw": 45_000}]

        fast_summary = json.loads(mapper.step_3_4_market_scan_and_release_gamedb(fast_sync=True))
        self.assertTrue(fast_summary["marketScanSkipped"])
        self.assertEqual(fast_summary["inGameTargets"], 1)
        self.assertEqual(fast_summary["marketScanTargets"], 0)
        self.assertEqual(
            [t["shortlistOrigin"] for t in mapper._STATE["recruitment_targets"]],
            ["in_game_shortlist"],
        )

    def test_250_target_cap_enforced(self) -> None:
        clock = date(2027, 1, 15)
        candidates = [
            _make_player_obj(
                1000 + i,
                f"Expiring Player {i}",
                club_uid=500 + i,
                team_id=9000 + i,
                wage=10_000 + i * 100,
                contract_end=date(2027, 6, 30),
            )
            for i in range(320)
        ]

        class _ManySave:
            def market_scan_candidates(self):
                return candidates

        results = mapper._extract_expiring_market_scan(
            _ManySave(),
            club_uid=10,
            game_date=clock,
            existing_shortlist_uids=set(),
            time_budget_s=6.0,
            max_targets=250,
        )
        self.assertEqual(len(results), 250)
        self.assertTrue(all(t["shortlistOrigin"] == "save_market_scan" for t in results))
        _assert_zero_prohibited_keys(results)

    def test_byte_level_adapter_scan_and_wall_clock_budget_cap(self) -> None:
        clock = date(2027, 1, 15)
        tag = b"\x01\x00\x6c\x07"
        # Build a synthetic game_db buffer with 3 player records:
        # pos 0 (uid 501, pindex 0): expiring in 5m (2027-06-30), external team 7001
        # pos 1 (uid 502, pindex 1): free agent (team_id=0), external
        # pos 2 (uid 503, pindex 2): managed club team_id=1001 (must be excluded)
        buf = bytearray(512)
        rec_offsets = [64, 192, 320]
        team_off = 8
        # Write player record team_ids
        struct.pack_into("<I", buf, rec_offsets[0] + team_off, 7001)
        struct.pack_into("<I", buf, rec_offsets[1] + team_off, 0xFFFFFFFF)  # unattached FA
        struct.pack_into("<I", buf, rec_offsets[2] + team_off, 1001)  # own club team

        # Write a contract chain record for pos 0 at offset 120, with tail at 120 - 32 = 88
        chain_off = 120
        tail_off = chain_off - 32
        buf[tail_off + 0] = 0xAA  # sentinel byte
        struct.pack_into("<I", buf, tail_off + 1, 0x11223344)  # sentinel word
        buf[tail_off + 5] = 0  # event_count == 0
        buf[tail_off + 8 : tail_off + 12] = _pack_fm_date(date(2027, 6, 30))
        buf[chain_off : chain_off + 4] = tag
        struct.pack_into("<I", buf, chain_off + 4, 1)  # selector = pindex + 1 = 1 -> pindex 0
        struct.pack_into("<I", buf, chain_off + 8, 7001)  # contract team_id
        struct.pack_into("<I", buf, chain_off + 12, 25_000)  # wage

        game_db_bytes = bytes(buf)

        pr = types.SimpleNamespace(
            record_offsets=rec_offsets,
            pindexes=[0, 1, 2],
            uids=[501, 502, 503],
            ambiguous_positions=frozenset(),
            layout=types.SimpleNamespace(team_id_offset=team_off),
        )
        contract_layout = types.SimpleNamespace(
            tag=tag,
            chain_window_start_offset=-30,
            selector_offset=4,
            team_id_offset=8,
            wage_offset=12,
            tail_base_offset=32,
            tail_step_bytes=16,
            tail_max_event_count=2,
            tail_sentinel_byte_offset=0,
            tail_sentinel_byte_value=0xAA,
            tail_sentinel_word_offset=1,
            tail_sentinel_word_value=0x11223344,
            tail_event_count_offset=5,
            tail_end_offset=8,
        )

        decoded_by_off = {
            rec_offsets[0]: _make_player_obj(
                501, "Byte Scanned Bosman", club_uid=70, team_id=7001, wage=25_000, contract_end=date(2027, 6, 30)
            ),
            rec_offsets[1]: _make_player_obj(502, "Byte Scanned FA", is_free_agent=True),
            rec_offsets[2]: _make_player_obj(
                503, "Own Club Excluded", club_uid=10, team_id=1001, contract_end=date(2027, 6, 30)
            ),
        }

        class _FakeDecoder:
            def decode(self, _db, off, _end, **_kw):
                return decoded_by_off[off], None

        class _FakeCtx:
            info = types.SimpleNamespace(
                game_date=clock,
                section_schemas={"game_db": None},
                build="27.2.0+2531741",
                file_name="test.fm",
            )

            @contextmanager
            def section(self, _name):
                yield game_db_bytes

            def club_index(self):
                return types.SimpleNamespace(club_by_uid={})

            def player_records(self):
                return pr

            def name_pools(self):
                return None

        fake_save = types.SimpleNamespace(_context=_FakeCtx())

        fake_layouts_mod = types.ModuleType("fmsave._layouts")
        fake_layouts_mod.ContractLayout = object
        fake_layouts_mod.PersonBlockLayout = object
        fake_layouts_mod.find_layout = lambda cls, *_a, **_kw: types.SimpleNamespace(
            layout=contract_layout
        )

        fake_save_mod = types.ModuleType("fmsave._save")
        fake_save_mod.GAME_DB_SECTION = "game_db"

        fake_pscan_mod = types.ModuleType("fmsave.readers.player_scan")
        fake_pscan_mod.window_end = lambda _pr, pos, db_len: (
            rec_offsets[pos + 1] if pos + 1 < len(rec_offsets) else db_len
        )

        fake_players_mod = types.ModuleType("fmsave.readers.players")
        fake_players_mod.build_player_decoder = lambda *_a, **_kw: _FakeDecoder()

        with mock.patch.dict(
            sys.modules,
            {
                "fmsave._layouts": fake_layouts_mod,
                "fmsave._save": fake_save_mod,
                "fmsave.readers.player_scan": fake_pscan_mod,
                "fmsave.readers.players": fake_players_mod,
            },
        ):
            results = adapter.extract_expiring_market_scan_fast(
                fake_save,
                club_uid=10,
                game_date=clock,
                state={"club_team_ids": {1001}},
                squad_uids=set(),
                existing_shortlist_uids=set(),
                nation_lookup={},
                build_shortlist_target=mapper._build_shortlist_target_dict,
                club_wage_cap_pw=50_000,
                time_budget_s=4.0,
                max_targets=250,
            )
            self.assertEqual([t["uid"] for t in results], [502, 501])
            self.assertTrue(all(t["shortlistOrigin"] == "save_market_scan" for t in results))

            # Simulate wall-clock budget exhaustion: monotonic jumps past 4.0s immediately after t0
            ticks = iter([100.0, 105.0, 106.0, 107.0])
            timed_out = adapter.extract_expiring_market_scan_fast(
                fake_save,
                club_uid=10,
                game_date=clock,
                state={"club_team_ids": {1001}},
                squad_uids=set(),
                existing_shortlist_uids=set(),
                nation_lookup={},
                build_shortlist_target=mapper._build_shortlist_target_dict,
                club_wage_cap_pw=50_000,
                time_budget_s=4.0,
                max_targets=250,
                monotonic_fn=lambda: next(ticks, 200.0),
            )
            self.assertEqual(timed_out, [])

    def test_r399_ceiling_months_and_no_12m_fallback(self) -> None:
        clock = date(2027, 6, 20)

        # _months_until ceiling math: 0..30 days -> 1, past-due -> 0, missing -> 0
        self.assertEqual(mapper._months_until(date(2027, 6, 20), clock), 1)  # 0-day
        self.assertEqual(mapper._months_until(date(2027, 6, 30), clock), 1)  # 10-day
        self.assertEqual(mapper._months_until(date(2027, 7, 5), clock), 1)  # 15-day
        self.assertEqual(mapper._months_until(date(2027, 7, 6), clock), 1)  # 16-day
        self.assertEqual(mapper._months_until(date(2027, 8, 5), clock), 2)  # 46-day
        self.assertEqual(mapper._months_until(date(2027, 6, 19), clock), 0)  # past-date
        self.assertEqual(mapper._months_until(None, clock), 0)  # missing-date

        # _build_shortlist_target_dict: imminent contracts -> 1m + date; missing end -> 0m + None; FA preserved
        p_0d = _make_player_obj(9000, "Expires Today", club_uid=90, team_id=9000, contract_end=date(2027, 6, 20))
        p_10d = _make_player_obj(9001, "Expires In 10d", club_uid=91, team_id=9001, contract_end=date(2027, 6, 30))
        p_15d = _make_player_obj(9002, "Expires In 15d", club_uid=92, team_id=9002, contract_end=date(2027, 7, 5))
        p_16d = _make_player_obj(9004, "Expires In 16d", club_uid=94, team_id=9004, contract_end=date(2027, 7, 6))
        p_past = _make_player_obj(9005, "Past Due", club_uid=95, team_id=9005, contract_end=date(2027, 6, 19))
        p_missing = _make_player_obj(9003, "Missing End Date", club_uid=93, team_id=9003, contract_end=None)
        p_fa = _make_player_obj(9006, "True Free Agent", is_free_agent=True)

        d_10d = mapper._build_shortlist_target_dict(p_10d, clock, {})
        assert d_10d is not None
        self.assertEqual(d_10d["contractExpiryMonths"], 1)
        self.assertEqual(d_10d["expires"], "30/06/2027")
        self.assertFalse(d_10d["isFreeAgent"])

        d_missing = mapper._build_shortlist_target_dict(p_missing, clock, {})
        assert d_missing is not None
        self.assertEqual(d_missing["contractExpiryMonths"], 0)
        self.assertIsNone(d_missing["expires"])
        self.assertFalse(d_missing["isFreeAgent"])

        d_fa = mapper._build_shortlist_target_dict(p_fa, clock, {})
        assert d_fa is not None
        self.assertTrue(d_fa["isFreeAgent"])
        self.assertEqual(d_fa["contractExpiryMonths"], 0)
        self.assertEqual(d_fa["expires"], "Free")

        # Market scan retains 0d/10d/15d/16d imminent contracts + FA, excludes past-date and missing-date
        class _R399Save:
            def market_scan_candidates(self):
                return [p_0d, p_10d, p_15d, p_16d, p_past, p_missing, p_fa]

        results = mapper._extract_expiring_market_scan(
            _R399Save(),
            club_uid=10,
            game_date=clock,
            existing_shortlist_uids=set(),
            time_budget_s=6.0,
            max_targets=250,
        )
        returned_uids = {t["uid"] for t in results}
        self.assertEqual(returned_uids, {9000, 9001, 9002, 9004, 9006})
        self.assertNotIn(9003, returned_uids)
        self.assertNotIn(9005, returned_uids)

    def test_r451_multi_cohort_classification_quotas_fast_sync_and_scrubbing(self) -> None:
        clock = date(2027, 1, 15)
        expiring_p = _make_player_obj(
            401, "Expiring Mid", club_uid=40, team_id=4001, wage=25_000, contract_end=date(2027, 6, 30)
        )
        rc_low = _make_player_obj(
            402, "Release Clause Bargain", club_uid=41, team_id=4002, wage=18_000, contract_end=date(2029, 6, 30)
        )
        rc_low.contract.minimum_fee_release_clause = 6_500_000
        rc_high = _make_player_obj(
            403, "Release Clause Higher", club_uid=42, team_id=4003, wage=22_000, contract_end=date(2029, 6, 30)
        )
        rc_high.contract.clauses = [types.SimpleNamespace(type="Minimum Fee Release", amount=14_000_000)]

        surplus_listed = _make_player_obj(
            404, "Transfer Listed Reserve", club_uid=43, team_id=4004, wage=15_000, contract_end=date(2029, 6, 30)
        )
        surplus_listed.transfer_listed = True
        surplus_fringe = _make_player_obj(
            405, "Bigger Club Fringe", club_uid=44, team_id=4005, wage=28_000, contract_end=date(2030, 6, 30)
        )
        surplus_fringe.contract.squad_status = "Fringe Player"

        plain_long = _make_player_obj(
            406, "Untouchable Star", club_uid=45, team_id=4006, wage=90_000, contract_end=date(2030, 6, 30)
        )

        class _MultiCohortSave:
            def shortlist(self):
                return []

            def market_scan_candidates(self):
                return [expiring_p, rc_high, rc_low, surplus_fringe, surplus_listed, plain_long]

        mapper._STATE["save"] = _MultiCohortSave()
        mapper._STATE["club_uid"] = 10
        mapper._STATE["game_date"] = clock
        mapper._STATE["club_team_ids"] = {1001}
        mapper._STATE["players_out"] = [{"uid": 101, "wagePw": 40_000}]

        summary = json.loads(mapper.step_3_4_market_scan_and_release_gamedb(fast_sync=False))
        self.assertFalse(summary["marketScanSkipped"])
        self.assertEqual(summary["marketScanTargets"], 5)
        self.assertEqual(
            summary["marketCohortCounts"],
            {"expiring": 1, "release_clause": 2, "surplus_pool": 2},
        )

        targets = mapper._STATE["recruitment_targets"]
        self.assertTrue(all(t["shortlistOrigin"] == "save_market_scan" for t in targets))
        cohorts_by_uid = {t["uid"]: t["marketCohort"] for t in targets}
        self.assertEqual(
            cohorts_by_uid,
            {
                401: "expiring",
                402: "release_clause",
                403: "release_clause",
                404: "surplus_pool",
                405: "surplus_pool",
            },
        )
        # Release clauses sorted lowest clause first within affordability tier
        rc_uids = [t["uid"] for t in targets if t["marketCohort"] == "release_clause"]
        self.assertEqual(rc_uids, [402, 403])
        _assert_zero_prohibited_keys(targets)

        # Fast Sync skips all 3 cohorts cleanly
        mapper.step_close()
        mapper._STATE["save"] = _MultiCohortSave()
        mapper._STATE["club_uid"] = 10
        mapper._STATE["game_date"] = clock
        mapper._STATE["club_team_ids"] = {1001}
        mapper._STATE["players_out"] = [{"uid": 101, "wagePw": 40_000}]
        fast_summary = json.loads(mapper.step_3_4_market_scan_and_release_gamedb(fast_sync=True))
        self.assertTrue(fast_summary["marketScanSkipped"])
        self.assertEqual(fast_summary["marketScanTargets"], 0)
        self.assertEqual(
            fast_summary["marketCohortCounts"],
            {"expiring": 0, "release_clause": 0, "surplus_pool": 0},
        )

    def test_r451_single_pass_byte_adapter_extracts_all_three_cohorts_and_caps_budget(self) -> None:
        clock = date(2027, 1, 15)
        tag = b"\x01\x00\x6c\x07"
        buf = bytearray(1024)
        rec_offsets = [64, 192, 320, 448, 576]
        team_off = 8
        # pos 0 (uid 601): expiring 5m, external team 7001
        # pos 1 (uid 602): long contract + release clause, external team 7002
        # pos 2 (uid 603): long contract + reserve team 7102 (bigger club reserve), external
        # pos 3 (uid 604): free agent (team_id=0)
        # pos 4 (uid 605): own club team 1001 (must be excluded)
        struct.pack_into("<I", buf, rec_offsets[0] + team_off, 7001)
        struct.pack_into("<I", buf, rec_offsets[1] + team_off, 7002)
        struct.pack_into("<I", buf, rec_offsets[2] + team_off, 7102)
        struct.pack_into("<I", buf, rec_offsets[3] + team_off, 0)
        struct.pack_into("<I", buf, rec_offsets[4] + team_off, 1001)

        def _write_contract(chain_off: int, pindex: int, team_id: int, wage: int, end_dt: date) -> None:
            tail_off = chain_off - 32
            buf[tail_off + 0] = 0xAA
            struct.pack_into("<I", buf, tail_off + 1, 0x11223344)
            buf[tail_off + 5] = 0
            buf[tail_off + 8 : tail_off + 12] = _pack_fm_date(end_dt)
            buf[chain_off : chain_off + 4] = tag
            struct.pack_into("<I", buf, chain_off + 4, pindex + 1)
            struct.pack_into("<I", buf, chain_off + 8, team_id)
            struct.pack_into("<I", buf, chain_off + 12, wage)

        _write_contract(120, 0, 7001, 20_000, date(2027, 6, 30))
        _write_contract(248, 1, 7002, 22_000, date(2029, 6, 30))
        _write_contract(376, 2, 7102, 16_000, date(2029, 6, 30))
        _write_contract(632, 4, 1001, 15_000, date(2027, 6, 30))

        game_db_bytes = bytes(buf)
        pr = types.SimpleNamespace(
            record_offsets=rec_offsets,
            pindexes=[0, 1, 2, 3, 4],
            uids=[601, 602, 603, 604, 605],
            ambiguous_positions=frozenset(),
            layout=types.SimpleNamespace(team_id_offset=team_off),
        )
        contract_layout = types.SimpleNamespace(
            tag=tag,
            chain_window_start_offset=-30,
            selector_offset=4,
            team_id_offset=8,
            wage_offset=12,
            tail_base_offset=32,
            tail_step_bytes=16,
            tail_max_event_count=2,
            tail_sentinel_byte_offset=0,
            tail_sentinel_byte_value=0xAA,
            tail_sentinel_word_offset=1,
            tail_sentinel_word_value=0x11223344,
            tail_event_count_offset=5,
            tail_end_offset=8,
        )

        p_exp = _make_player_obj(601, "Expiring Target", club_uid=70, team_id=7001, wage=20_000, contract_end=date(2027, 6, 30))
        p_rc = _make_player_obj(602, "Clause Target", club_uid=71, team_id=7002, wage=22_000, contract_end=date(2029, 6, 30))
        p_rc.contract.minimum_fee_release_clause = 9_500_000
        p_surplus = _make_player_obj(603, "Reserve Target", club_uid=72, team_id=7102, wage=16_000, contract_end=date(2029, 6, 30))
        p_fa = _make_player_obj(604, "Free Agent Target", is_free_agent=True)
        p_own = _make_player_obj(605, "Own Club Player", club_uid=10, team_id=1001, contract_end=date(2027, 6, 30))

        decoded_by_off = {
            rec_offsets[0]: p_exp,
            rec_offsets[1]: p_rc,
            rec_offsets[2]: p_surplus,
            rec_offsets[3]: p_fa,
            rec_offsets[4]: p_own,
        }

        our_club = types.SimpleNamespace(uid=10, division_uid=500, reputation=6500, teams=[types.SimpleNamespace(team_id=1001, is_first_team=True)])
        bigger_club = types.SimpleNamespace(
            uid=72,
            division_uid=500,
            reputation=8500,
            teams=[
                types.SimpleNamespace(team_id=7101, is_first_team=True),
                types.SimpleNamespace(team_id=7102, is_first_team=False),
            ],
        )

        class _FakeDecoder:
            def decode(self, _db, off, _end, **_kw):
                return decoded_by_off[off], None

        class _FakeCtx:
            info = types.SimpleNamespace(
                game_date=clock,
                section_schemas={"game_db": None},
                build="27.2.0+2531741",
                file_name="test.fm",
            )

            @contextmanager
            def section(self, _name):
                yield game_db_bytes

            def club_index(self):
                return types.SimpleNamespace(
                    club_by_uid={10: our_club, 72: bigger_club},
                    team_to_club={7102: bigger_club},
                )

            def player_records(self):
                return pr

            def name_pools(self):
                return None

        fake_save = types.SimpleNamespace(_context=_FakeCtx())
        fake_layouts_mod = types.ModuleType("fmsave._layouts")
        fake_layouts_mod.ContractLayout = object
        fake_layouts_mod.PersonBlockLayout = object
        fake_layouts_mod.find_layout = lambda cls, *_a, **_kw: types.SimpleNamespace(layout=contract_layout)
        fake_save_mod = types.ModuleType("fmsave._save")
        fake_save_mod.GAME_DB_SECTION = "game_db"
        fake_pscan_mod = types.ModuleType("fmsave.readers.player_scan")
        fake_pscan_mod.window_end = lambda _pr, pos, db_len: (
            rec_offsets[pos + 1] if pos + 1 < len(rec_offsets) else db_len
        )
        fake_players_mod = types.ModuleType("fmsave.readers.players")
        fake_players_mod.build_player_decoder = lambda *_a, **_kw: _FakeDecoder()

        with mock.patch.dict(
            sys.modules,
            {
                "fmsave._layouts": fake_layouts_mod,
                "fmsave._save": fake_save_mod,
                "fmsave.readers.player_scan": fake_pscan_mod,
                "fmsave.readers.players": fake_players_mod,
            },
        ):
            results = adapter.extract_expiring_market_scan_fast(
                fake_save,
                club_uid=10,
                game_date=clock,
                state={"club_team_ids": {1001}, "club_reputation": 6500},
                squad_uids=set(),
                existing_shortlist_uids=set(),
                nation_lookup={},
                build_shortlist_target=mapper._build_shortlist_target_dict,
                club_wage_cap_pw=50_000,
                time_budget_s=4.0,
                max_targets=360,
            )

        cohorts_by_uid = {t["uid"]: t["marketCohort"] for t in results}
        self.assertEqual(
            cohorts_by_uid,
            {604: "expiring", 601: "expiring", 602: "release_clause", 603: "surplus_pool"},
        )
        self.assertNotIn(605, cohorts_by_uid)
        self.assertTrue(all(t["shortlistOrigin"] == "save_market_scan" for t in results))
        _assert_zero_prohibited_keys(results)

        # Verify bounded 360-target quota partitioning across abundant 3-cohort candidates
        abundant = {
            "expiring": [{"uid": i, "marketCohort": "expiring"} for i in range(1, 250)],
            "release_clause": [{"uid": 1000 + i, "marketCohort": "release_clause"} for i in range(1, 250)],
            "surplus_pool": [{"uid": 2000 + i, "marketCohort": "surplus_pool"} for i in range(1, 250)],
        }
        bounded = adapter.select_bounded_market_cohorts(abundant, 360)
        self.assertEqual(len(bounded), 360)
        self.assertEqual(sum(1 for t in bounded if t["marketCohort"] == "expiring"), 144)
        self.assertEqual(sum(1 for t in bounded if t["marketCohort"] == "release_clause"), 108)
        self.assertEqual(sum(1 for t in bounded if t["marketCohort"] == "surplus_pool"), 108)

    def test_r468_shared_contract_index_coalesces_scans_reuses_pindex_and_evicts_cleanly(self) -> None:
        """Shared contract index scans game_db once across players, staff, and market, batches monotonic_fn, and evicts."""
        clock = date(2027, 1, 15)
        tag = b"\x01\x00\x6c\x07"
        buf = bytearray(2048)
        rec_offsets = [64, 192, 320, 448]
        team_off = 8
        # pos 0 (uid 601, pindex 0): expiring external player (team 7001)
        # pos 1 (uid 602, pindex 1): own-club player (team 1001)
        # pos 2 (uid 603, pindex 2): loan-in candidate (team 7002, contract team_id=1001)
        # pos 3 (uid 604, pindex 3): free agent (team 0)
        struct.pack_into("<I", buf, rec_offsets[0] + team_off, 7001)
        struct.pack_into("<I", buf, rec_offsets[1] + team_off, 1001)
        struct.pack_into("<I", buf, rec_offsets[2] + team_off, 7002)
        struct.pack_into("<I", buf, rec_offsets[3] + team_off, 0)

        def _write_contract(chain_off: int, pindex: int, team_id: int, wage: int, end_dt: date) -> None:
            tail_off = chain_off - 32
            buf[tail_off + 0] = 0xAA
            struct.pack_into("<I", buf, tail_off + 1, 0x11223344)
            buf[tail_off + 5] = 0
            buf[tail_off + 8 : tail_off + 12] = _pack_fm_date(end_dt)
            buf[chain_off : chain_off + 4] = tag
            struct.pack_into("<I", buf, chain_off + 4, pindex + 1)
            struct.pack_into("<I", buf, chain_off + 8, team_id)
            struct.pack_into("<I", buf, chain_off + 12, wage)

        _write_contract(120, 0, 7001, 20_000, date(2027, 6, 30))
        _write_contract(248, 1, 1001, 15_000, date(2028, 6, 30))
        _write_contract(376, 2, 1001, 18_000, date(2027, 6, 30))

        # Count raw tag scans via re.compile(re.escape(tag)).finditer(...)
        import re as _re
        find_calls = {"count": 0}
        orig_compile = _re.compile
        tag_pattern = _re.escape(tag)

        class _CountingPattern:
            def __init__(self, real_pat):
                self._real = real_pat

            def finditer(self, *args, **kwargs):
                find_calls["count"] += 1
                return self._real.finditer(*args, **kwargs)

            def __getattr__(self, name):
                return getattr(self._real, name)

        def _counting_compile(pattern, *args, **kwargs):
            compiled = orig_compile(pattern, *args, **kwargs)
            if pattern == tag_pattern:
                return _CountingPattern(compiled)
            return compiled

        tracked_db = bytes(buf)
        pindex_map = {0: 0, 1: 1, 2: 2, 3: 3}
        pr = types.SimpleNamespace(
            record_offsets=rec_offsets,
            pindexes=[0, 1, 2, 3],
            position_by_pindex=pindex_map,
            uids=[601, 602, 603, 604],
            ambiguous_positions=frozenset(),
            layout=types.SimpleNamespace(team_id_offset=team_off),
        )
        contract_layout = types.SimpleNamespace(
            tag=tag,
            selector_offset=4,
            team_id_offset=8,
            wage_offset=12,
            wage_max=5_000_000,
            tail_base_offset=32,
            tail_step_bytes=16,
            tail_max_event_count=2,
            tail_sentinel_byte_offset=0,
            tail_sentinel_byte_value=0xAA,
            tail_sentinel_word_offset=1,
            tail_sentinel_word_value=0x11223344,
            tail_event_count_offset=5,
            tail_end_offset=8,
        )
        decoded_by_off = {
            rec_offsets[0]: _make_player_obj(601, "Expiring Target", club_uid=70, team_id=7001, wage=20_000, contract_end=date(2027, 6, 30)),
            rec_offsets[1]: _make_player_obj(602, "Club Starter", club_uid=10, team_id=1001, wage=15_000, contract_end=date(2028, 6, 30)),
            rec_offsets[2]: _make_player_obj(603, "Loan Target", club_uid=10, team_id=7002, wage=18_000, contract_end=date(2027, 6, 30)),
            rec_offsets[3]: _make_player_obj(604, "Free Agent", is_free_agent=True),
        }
        our_club = types.SimpleNamespace(
            uid=10,
            division_uid=500,
            reputation=6500,
            teams=[types.SimpleNamespace(team_id=1001, is_first_team=True)],
        )

        class _FakeDecoder:
            def decode(self, _db, off, _end, **_kw):
                return decoded_by_off[off], None

        class _FakeCtx:
            info = types.SimpleNamespace(
                game_date=clock,
                section_schemas={"game_db": None},
                build="27.2.0+2531741",
                file_name="test.fm",
            )

            @contextmanager
            def section(self, _name):
                yield tracked_db

            def club_index(self):
                return types.SimpleNamespace(
                    club_by_uid={10: our_club},
                    team_to_club={1001: our_club},
                )

            def player_records(self):
                return pr

            def name_pools(self):
                return None

        fake_save = types.SimpleNamespace(_context=_FakeCtx())
        fake_layouts_mod = types.ModuleType("fmsave._layouts")
        fake_layouts_mod.ContractLayout = object
        fake_layouts_mod.PersonBlockLayout = object
        fake_layouts_mod.StaffContractLayout = object
        fake_layouts_mod.find_layout = lambda cls, *_a, **_kw: types.SimpleNamespace(layout=contract_layout)
        fake_save_mod = types.ModuleType("fmsave._save")
        fake_save_mod.GAME_DB_SECTION = "game_db"
        fake_pscan_mod = types.ModuleType("fmsave.readers.player_scan")
        fake_pscan_mod.window_end = lambda _pr, pos, db_len: (
            rec_offsets[pos + 1] if pos + 1 < len(rec_offsets) else db_len
        )
        fake_players_mod = types.ModuleType("fmsave.readers.players")
        fake_players_mod.build_player_decoder = lambda *_a, **_kw: _FakeDecoder()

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
            mock.patch.object(_re, "compile", side_effect=_counting_compile),
        ):
            # 1. Verify _resolve_pindex_to_pos reuses position_by_pindex directly (identity check)
            self.assertIs(adapter._resolve_pindex_to_pos(pr, frozenset()), pindex_map)

            # 2. Full Sync shared state: build_shared_contract_index scans once, market scan consumes it with 0 extra scans
            shared_state: dict[str, object] = {
                "club_team_ids": {1001},
                "club_reputation": 6500,
                "fast_sync": False,
                "game_db_buf": tracked_db,
            }
            shared_idx = adapter.build_shared_contract_index(
                tracked_db,
                club_uid=10,
                club_team_ids={1001},
                club_index=fake_save._context.club_index(),
                player_records=pr,
                contract_layout=contract_layout,
                staff_layout=None,
                clock_date=clock,
                state=shared_state,
                fast_sync=False,
            )
            self.assertIsNotNone(shared_idx)
            self.assertIs(shared_state.get("shared_contract_index"), shared_idx)
            self.assertTrue(shared_idx["has_market_scan"])
            self.assertIn(248, shared_idx["club_loan_tag_offsets"])
            self.assertIn(376, shared_idx["club_loan_tag_offsets"])
            finds_after_index = find_calls["count"]
            self.assertGreater(finds_after_index, 0)

            monotonic_calls = {"count": 0}

            def _counting_monotonic() -> float:
                monotonic_calls["count"] += 1
                return 100.0

            market_shared = adapter.extract_expiring_market_scan_fast(
                fake_save,
                club_uid=10,
                game_date=clock,
                state=shared_state,
                squad_uids={602, 603},
                existing_shortlist_uids=set(),
                nation_lookup={},
                build_shortlist_target=mapper._build_shortlist_target_dict,
                club_wage_cap_pw=50_000,
                time_budget_s=4.0,
                max_targets=360,
                monotonic_fn=_counting_monotonic,
            )
            # Zero additional tag scans during market scan when shared_contract_index is populated!
            self.assertEqual(find_calls["count"], finds_after_index)
            # Batched monotonic check: t0 + at most 1 check per 256 items
            self.assertLessEqual(monotonic_calls["count"], 4)

            # 3. Standalone fallback (empty state without prebuilt index) yields identical market results
            market_standalone = adapter.extract_expiring_market_scan_fast(
                fake_save,
                club_uid=10,
                game_date=clock,
                state={"club_team_ids": {1001}, "club_reputation": 6500},
                squad_uids={602, 603},
                existing_shortlist_uids=set(),
                nation_lookup={},
                build_shortlist_target=mapper._build_shortlist_target_dict,
                club_wage_cap_pw=50_000,
                time_budget_s=4.0,
                max_targets=360,
            )
            self.assertEqual([t["uid"] for t in market_shared], [t["uid"] for t in market_standalone])
            self.assertEqual([t["uid"] for t in market_shared], [604, 601])

            # 4. Fast Sync skips collecting expiring market candidates
            fast_state: dict[str, object] = {
                "club_team_ids": {1001},
                "fast_sync": True,
                "game_db_buf": tracked_db,
            }
            idx_fast = adapter.build_shared_contract_index(
                tracked_db,
                club_uid=10,
                club_team_ids={1001},
                club_index=fake_save._context.club_index(),
                player_records=pr,
                contract_layout=contract_layout,
                staff_layout=None,
                clock_date=clock,
                state=fast_state,
                fast_sync=True,
            )
            self.assertIsNotNone(idx_fast)
            self.assertFalse(idx_fast["has_market_scan"])
            self.assertEqual(idx_fast["market_expiring"], {})
            self.assertEqual(idx_fast["market_non_expiring"], {})

            # 5. Eviction in step_3_4_market_scan_and_release_gamedb() and step_close()
            mapper.step_close()
            mapper._STATE["save"] = types.SimpleNamespace(shortlist=lambda: [], market_scan_candidates=lambda: [])
            mapper._STATE["club_uid"] = 10
            mapper._STATE["game_date"] = clock
            mapper._STATE["club_team_ids"] = {1001}
            mapper._STATE["shared_contract_index"] = idx_fast
            mapper.step_3_4_market_scan_and_release_gamedb(fast_sync=True)
            self.assertIsNone(mapper._STATE.get("shared_contract_index"))

            mapper._STATE["shared_contract_index"] = idx_fast
            mapper.step_close()
            self.assertIsNone(mapper._STATE.get("shared_contract_index"))

    def test_r479_tuple_unpacking_and_club_pool_classification(self) -> None:
        """Unpack (club_uid, slot) tuples, classify reserves by slot/is_affiliate, and derive domestic peers."""
        our_club = types.SimpleNamespace(
            uid=10,
            nation_id=765,
            reputation=6500,
            teams=[types.SimpleNamespace(team_id=1001, slot=0, is_affiliate=False)],
        )
        bigger_club = types.SimpleNamespace(
            uid=20,
            nation_id=765,
            reputation=8200,
            teams=[
                # Affiliate at index 0 must enter reserve_team_ids; first team at index 1 must NOT.
                types.SimpleNamespace(team_id=2002, slot=2, is_affiliate=True),
                types.SimpleNamespace(team_id=2001, slot=0, is_affiliate=False),
            ],
        )
        domestic_peer = types.SimpleNamespace(
            uid=30,
            nation_id=765,
            reputation=5800,
            teams=[
                types.SimpleNamespace(team_id=3001, slot=0, is_affiliate=False),
                types.SimpleNamespace(team_id=3002, slot=1, is_affiliate=False),
            ],
        )
        domestic_lower = types.SimpleNamespace(
            uid=40,
            nation_id=765,
            reputation=2500,
            teams=[types.SimpleNamespace(team_id=4001, slot=0, is_affiliate=False)],
        )
        foreign_club = types.SimpleNamespace(
            uid=50,
            nation_id=796,
            reputation=6400,
            teams=[types.SimpleNamespace(team_id=5001, slot=0, is_affiliate=False)],
        )
        legacy_club = types.SimpleNamespace(
            uid=60,
            nation_id=796,
            reputation=6000,
            teams=[
                types.SimpleNamespace(team_id=6001, is_first_team=True),
                types.SimpleNamespace(team_id=6002, is_first_team=False),
                types.SimpleNamespace(team_id=6003, team_type="u21"),
                types.SimpleNamespace(team_id=6004),
            ],
        )

        club_index = types.SimpleNamespace(
            club_by_uid={
                10: our_club,
                20: bigger_club,
                30: domestic_peer,
                40: domestic_lower,
                50: foreign_club,
                60: legacy_club,
            },
            team_to_club={
                1001: (10, 0),
                2001: (20, 0),
                2002: (20, 2),
                3001: (30, 0),
                3002: (30, 1),
                4001: (40, 0),
                5001: (50, 0),
                # Legacy int & object entries still supported for backward compatibility
                7001: 20,
                7002: domestic_peer,
            },
        )

        reserve_ids, bigger_uids, league_uids = adapter._build_market_club_pools(club_index, 10, 6500)
        self.assertIn(2002, reserve_ids)
        self.assertNotIn(2001, reserve_ids)
        self.assertIn(3002, reserve_ids)
        self.assertNotIn(3001, reserve_ids)
        self.assertNotIn(6001, reserve_ids)
        self.assertTrue({6002, 6003, 6004}.issubset(reserve_ids))
        self.assertEqual(bigger_uids, {20})
        self.assertEqual(league_uids, {30})
        self.assertNotIn(40, league_uids)
        self.assertNotIn(50, league_uids)

        # Explicit division_uid takes precedence over domestic peer fallback
        div_club_index = types.SimpleNamespace(
            club_by_uid={
                10: types.SimpleNamespace(uid=10, division_uid=500, nation_id=765, reputation=6500, teams=[]),
                30: types.SimpleNamespace(uid=30, division_uid=500, nation_id=765, reputation=3000, teams=[]),
                31: types.SimpleNamespace(uid=31, division_uid=501, nation_id=765, reputation=6500, teams=[]),
            }
        )
        _, _, explicit_league_uids = adapter._build_market_club_pools(div_club_index, 10, 6500)
        self.assertEqual(explicit_league_uids, {30})

        # Verify pool_tier assignment inside build_shared_contract_index with (club_uid, slot) tuples
        clock = date(2027, 1, 15)
        tag = b"\x01\x00\x6c\x07"
        buf = bytearray(2048)
        rec_offsets = [64, 192, 320, 448, 576, 704, 832]
        team_off = 8
        team_ids = [2001, 3001, 5001, 2002, 4001, 7001, 7002]
        for idx, tid in enumerate(team_ids):
            struct.pack_into("<I", buf, rec_offsets[idx] + team_off, tid)
            chain_off = rec_offsets[idx] + 56
            tail_off = chain_off - 32
            buf[tail_off + 0] = 0xAA
            struct.pack_into("<I", buf, tail_off + 1, 0x11223344)
            buf[tail_off + 5] = 0
            buf[tail_off + 8 : tail_off + 12] = _pack_fm_date(date(2029, 6, 30))
            buf[chain_off : chain_off + 4] = tag
            struct.pack_into("<I", buf, chain_off + 4, idx + 1)
            struct.pack_into("<I", buf, chain_off + 8, tid)
            struct.pack_into("<I", buf, chain_off + 12, 20_000)

        pr = types.SimpleNamespace(
            record_offsets=rec_offsets,
            pindexes=list(range(len(rec_offsets))),
            uids=[801 + i for i in range(len(rec_offsets))],
            ambiguous_positions=frozenset(),
            layout=types.SimpleNamespace(team_id_offset=team_off),
        )
        contract_layout = types.SimpleNamespace(
            tag=tag,
            chain_window_start_offset=-30,
            selector_offset=4,
            team_id_offset=8,
            wage_offset=12,
            tail_base_offset=32,
            tail_step_bytes=16,
            tail_max_event_count=2,
            tail_sentinel_byte_offset=0,
            tail_sentinel_byte_value=0xAA,
            tail_sentinel_word_offset=1,
            tail_sentinel_word_value=0x11223344,
            tail_event_count_offset=5,
            tail_end_offset=8,
        )
        fake_pscan_mod = types.ModuleType("fmsave.readers.player_scan")
        fake_pscan_mod.window_end = lambda _pr, pos, db_len: (
            rec_offsets[pos + 1] if pos + 1 < len(rec_offsets) else db_len
        )
        with mock.patch.dict(sys.modules, {"fmsave.readers.player_scan": fake_pscan_mod}):
            idx_result = adapter.build_shared_contract_index(
                bytes(buf),
                club_uid=10,
                club_team_ids={1001},
                club_index=club_index,
                player_records=pr,
                contract_layout=contract_layout,
                staff_layout=None,
                clock_date=clock,
                state={"club_reputation": 6500},
                fast_sync=False,
            )

        assert idx_result is not None
        non_exp = idx_result["market_non_expiring"]
        self.assertEqual(non_exp[0][0], 1)  # bigger club via (20, 0) tuple
        self.assertEqual(non_exp[1][0], 1)  # domestic peer via (30, 0) tuple
        self.assertEqual(non_exp[2][0], 2)  # foreign club via (50, 0) tuple
        self.assertEqual(non_exp[3][0], 0)  # affiliate team (slot=2, is_affiliate=True) at index 0
        self.assertEqual(non_exp[4][0], 2)  # domestic lower-rep club outside band
        self.assertEqual(non_exp[5][0], 1)  # legacy int entry
        self.assertEqual(non_exp[6][0], 1)  # legacy object entry

    def test_r479_datetime_clock_and_unemployed_full_sync(self) -> None:
        """Normalize datetime clocks to date and allow empty club_team_ids on Full Sync only."""
        clock_dt = datetime(2027, 1, 15, 14, 30, 0)
        tag = b"\x01\x00\x6c\x07"
        buf = bytearray(512)
        rec_offsets = [64, 192]
        team_off = 8
        struct.pack_into("<I", buf, rec_offsets[0] + team_off, 7001)
        struct.pack_into("<I", buf, rec_offsets[1] + team_off, 0)

        chain_off = 120
        tail_off = chain_off - 32
        buf[tail_off + 0] = 0xAA
        struct.pack_into("<I", buf, tail_off + 1, 0x11223344)
        buf[tail_off + 5] = 0
        buf[tail_off + 8 : tail_off + 12] = _pack_fm_date(date(2027, 6, 30))
        buf[chain_off : chain_off + 4] = tag
        struct.pack_into("<I", buf, chain_off + 4, 1)
        struct.pack_into("<I", buf, chain_off + 8, 7001)
        struct.pack_into("<I", buf, chain_off + 12, 18_000)

        game_db_bytes = bytes(buf)
        pr = types.SimpleNamespace(
            record_offsets=rec_offsets,
            pindexes=[0, 1],
            uids=[901, 902],
            ambiguous_positions=frozenset(),
            layout=types.SimpleNamespace(team_id_offset=team_off),
        )
        contract_layout = types.SimpleNamespace(
            tag=tag,
            chain_window_start_offset=-30,
            selector_offset=4,
            team_id_offset=8,
            wage_offset=12,
            tail_base_offset=32,
            tail_step_bytes=16,
            tail_max_event_count=2,
            tail_sentinel_byte_offset=0,
            tail_sentinel_byte_value=0xAA,
            tail_sentinel_word_offset=1,
            tail_sentinel_word_value=0x11223344,
            tail_event_count_offset=5,
            tail_end_offset=8,
        )
        decoded_by_off = {
            rec_offsets[0]: _make_player_obj(
                901, "Datetime Expiring", club_uid=70, team_id=7001, wage=18_000, contract_end=date(2027, 6, 30)
            ),
            rec_offsets[1]: _make_player_obj(902, "Datetime FA", is_free_agent=True),
        }

        class _FakeDecoder:
            def decode(self, _db, off, _end, **_kw):
                return decoded_by_off[off], None

        class _FakeCtx:
            info = types.SimpleNamespace(
                game_date=clock_dt,
                section_schemas={"game_db": None},
                build="27.2.0+2531741",
                file_name="unemployed.fm",
            )

            @contextmanager
            def section(self, _name):
                yield game_db_bytes

            def club_index(self):
                return types.SimpleNamespace(club_by_uid={}, team_to_club={})

            def player_records(self):
                return pr

            def name_pools(self):
                return None

        fake_save = types.SimpleNamespace(_context=_FakeCtx())
        fake_layouts_mod = types.ModuleType("fmsave._layouts")
        fake_layouts_mod.ContractLayout = object
        fake_layouts_mod.PersonBlockLayout = object
        fake_layouts_mod.find_layout = lambda cls, *_a, **_kw: types.SimpleNamespace(layout=contract_layout)
        fake_save_mod = types.ModuleType("fmsave._save")
        fake_save_mod.GAME_DB_SECTION = "game_db"
        fake_pscan_mod = types.ModuleType("fmsave.readers.player_scan")
        fake_pscan_mod.window_end = lambda _pr, pos, db_len: (
            rec_offsets[pos + 1] if pos + 1 < len(rec_offsets) else db_len
        )
        fake_players_mod = types.ModuleType("fmsave.readers.players")
        fake_players_mod.build_player_decoder = lambda *_a, **_kw: _FakeDecoder()

        with mock.patch.dict(
            sys.modules,
            {
                "fmsave._layouts": fake_layouts_mod,
                "fmsave._save": fake_save_mod,
                "fmsave.readers.player_scan": fake_pscan_mod,
                "fmsave.readers.players": fake_players_mod,
            },
        ):
            # Full Sync with datetime clock and empty club_team_ids (unemployed save) succeeds
            unemployed_idx = adapter.build_shared_contract_index(
                game_db_bytes,
                club_uid=None,
                club_team_ids=set(),
                club_index=fake_save._context.club_index(),
                player_records=pr,
                contract_layout=contract_layout,
                staff_layout=None,
                clock_date=clock_dt,
                state={},
                fast_sync=False,
            )
            self.assertIsNotNone(unemployed_idx)
            assert unemployed_idx is not None
            self.assertTrue(unemployed_idx["has_market_scan"])
            self.assertIn(0, unemployed_idx["market_expiring"])

            # Fast Sync with empty club_team_ids still returns None
            fast_empty_idx = adapter.build_shared_contract_index(
                game_db_bytes,
                club_uid=None,
                club_team_ids=set(),
                club_index=fake_save._context.club_index(),
                player_records=pr,
                contract_layout=contract_layout,
                staff_layout=None,
                clock_date=clock_dt,
                state={},
                fast_sync=True,
            )
            self.assertIsNone(fast_empty_idx)

            # extract_expiring_market_scan_fast with datetime clock and unemployed save returns targets
            warnings: list[str] = []
            results = adapter.extract_expiring_market_scan_fast(
                fake_save,
                club_uid=None,
                game_date=clock_dt,
                state={"club_team_ids": set()},
                squad_uids=set(),
                existing_shortlist_uids=set(),
                nation_lookup={},
                build_shortlist_target=mapper._build_shortlist_target_dict,
                club_wage_cap_pw=0,
                time_budget_s=4.0,
                max_targets=50,
                record_warning=warnings.append,
            )
            self.assertEqual(warnings, [])
            self.assertEqual([t["uid"] for t in results], [902, 901])
            _assert_zero_prohibited_keys(results)

    def test_r479_own_loanee_exclusion_in_mapper_and_adapter(self) -> None:
        """Exclude own loaned-out players via loans_out, loans_out_uids, and loan_parent_club_uid."""
        clock = date(2027, 1, 15)
        lo_state_dict = _make_player_obj(2001, "Loaned Via State Dict", club_uid=81, team_id=8101, contract_end=date(2027, 6, 30))
        lo_state_uid = _make_player_obj(2002, "Loaned Via State UID", club_uid=82, team_id=8201, contract_end=date(2027, 6, 30))
        lo_player_attr = _make_player_obj(2003, "Loaned Via Player Attr", club_uid=83, team_id=8301, contract_end=date(2027, 6, 30))
        lo_player_attr.loan_parent_club_uid = 10
        lo_contract_attr = _make_player_obj(2004, "Loaned Via Contract Attr", club_uid=84, team_id=8401, contract_end=date(2027, 6, 30))
        lo_contract_attr.contract.loan_parent_club_uid = 10
        other_club_loanee = _make_player_obj(2005, "Other Club Loanee", club_uid=85, team_id=8501, contract_end=date(2027, 6, 30))
        other_club_loanee.loan_parent_club_uid = 999

        class _LoanSave:
            def market_scan_candidates(self):
                return [lo_state_dict, lo_state_uid, lo_player_attr, lo_contract_attr, other_club_loanee]

        mapper._STATE["players_out"] = [{"uid": 101, "wagePw": 40_000}]
        mapper._STATE["loans_out"] = [{"uid": 2001, "name": "Loaned Via State Dict"}]
        mapper._STATE["loans_out_uids"] = {2002}
        mapper._STATE["club_team_ids"] = {1001}

        mapper_results = mapper._extract_expiring_market_scan(
            _LoanSave(),
            club_uid=10,
            game_date=clock,
            existing_shortlist_uids=set(),
            time_budget_s=4.0,
            max_targets=50,
        )
        self.assertEqual([t["uid"] for t in mapper_results], [2005])
        _assert_zero_prohibited_keys(mapper_results)

        # Also verify byte-level extract_expiring_market_scan_fast rejects own loanees even when squad_uids is empty
        tag = b"\x01\x00\x6c\x07"
        buf = bytearray(1024)
        rec_offsets = [64, 192, 320]
        team_off = 8
        for idx, tid in enumerate([8301, 8401, 8501]):
            struct.pack_into("<I", buf, rec_offsets[idx] + team_off, tid)
            chain_off = rec_offsets[idx] + 56
            tail_off = chain_off - 32
            buf[tail_off + 0] = 0xAA
            struct.pack_into("<I", buf, tail_off + 1, 0x11223344)
            buf[tail_off + 5] = 0
            buf[tail_off + 8 : tail_off + 12] = _pack_fm_date(date(2027, 6, 30))
            buf[chain_off : chain_off + 4] = tag
            struct.pack_into("<I", buf, chain_off + 4, idx + 1)
            struct.pack_into("<I", buf, chain_off + 8, tid)
            struct.pack_into("<I", buf, chain_off + 12, 15_000)

        game_db_bytes = bytes(buf)
        pr = types.SimpleNamespace(
            record_offsets=rec_offsets,
            pindexes=[0, 1, 2],
            uids=[2003, 2004, 2005],
            ambiguous_positions=frozenset(),
            layout=types.SimpleNamespace(team_id_offset=team_off),
        )
        contract_layout = types.SimpleNamespace(
            tag=tag,
            chain_window_start_offset=-30,
            selector_offset=4,
            team_id_offset=8,
            wage_offset=12,
            tail_base_offset=32,
            tail_step_bytes=16,
            tail_max_event_count=2,
            tail_sentinel_byte_offset=0,
            tail_sentinel_byte_value=0xAA,
            tail_sentinel_word_offset=1,
            tail_sentinel_word_value=0x11223344,
            tail_event_count_offset=5,
            tail_end_offset=8,
        )
        decoded_by_off = {
            rec_offsets[0]: lo_player_attr,
            rec_offsets[1]: lo_contract_attr,
            rec_offsets[2]: other_club_loanee,
        }

        class _FakeDecoder:
            def decode(self, _db, off, _end, **_kw):
                return decoded_by_off[off], None

        class _FakeCtx:
            info = types.SimpleNamespace(
                game_date=clock,
                section_schemas={"game_db": None},
                build="27.2.0+2531741",
                file_name="loans.fm",
            )

            @contextmanager
            def section(self, _name):
                yield game_db_bytes

            def club_index(self):
                return types.SimpleNamespace(club_by_uid={}, team_to_club={})

            def player_records(self):
                return pr

            def name_pools(self):
                return None

        fake_save = types.SimpleNamespace(_context=_FakeCtx())
        fake_layouts_mod = types.ModuleType("fmsave._layouts")
        fake_layouts_mod.ContractLayout = object
        fake_layouts_mod.PersonBlockLayout = object
        fake_layouts_mod.find_layout = lambda cls, *_a, **_kw: types.SimpleNamespace(layout=contract_layout)
        fake_save_mod = types.ModuleType("fmsave._save")
        fake_save_mod.GAME_DB_SECTION = "game_db"
        fake_pscan_mod = types.ModuleType("fmsave.readers.player_scan")
        fake_pscan_mod.window_end = lambda _pr, pos, db_len: (
            rec_offsets[pos + 1] if pos + 1 < len(rec_offsets) else db_len
        )
        fake_players_mod = types.ModuleType("fmsave.readers.players")
        fake_players_mod.build_player_decoder = lambda *_a, **_kw: _FakeDecoder()

        with mock.patch.dict(
            sys.modules,
            {
                "fmsave._layouts": fake_layouts_mod,
                "fmsave._save": fake_save_mod,
                "fmsave.readers.player_scan": fake_pscan_mod,
                "fmsave.readers.players": fake_players_mod,
            },
        ):
            adapter_results = adapter.extract_expiring_market_scan_fast(
                fake_save,
                club_uid=10,
                game_date=clock,
                state={"club_team_ids": {1001}},
                squad_uids=set(),
                existing_shortlist_uids=set(),
                nation_lookup={},
                build_shortlist_target=mapper._build_shortlist_target_dict,
                club_wage_cap_pw=50_000,
                time_budget_s=4.0,
                max_targets=50,
            )
        self.assertEqual([t["uid"] for t in adapter_results], [2005])
        _assert_zero_prohibited_keys(adapter_results)


if __name__ == "__main__":
    unittest.main()
