"""Duck-typed unit tests for major decoder steps and runtime layout patcher.

Runs cleanly both locally (without the `fmsave` wheel) and in CI (`FM27_REQUIRE_FMSAVE=1`),
and keeps all `fmsave` mocking isolated so `test_fmsave_private_surface.py` always
inspects pristine upstream `fmsave.*` callables.
"""

from __future__ import annotations

import contextlib
import dataclasses
import errno
import importlib.util
import io
import json
import os
import struct
import subprocess
import sys
import tempfile
import types
import unittest
from datetime import date
from typing import Any
from unittest import mock


REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
PUBLIC_DIR = os.path.join(REPO_ROOT, "public")
MAPPER_PATH = os.path.join(PUBLIC_DIR, "fm-save-mapper.py")
PATCHER_PATH = os.path.join(PUBLIC_DIR, "fm_layout_patcher.py")


def _ensure_fmsave_importable() -> None:
    if "fmsave" in sys.modules:
        return
    try:
        import fmsave  # noqa: F401
        return
    except Exception:
        pass
    stub = types.ModuleType("fmsave")
    stub.__version__ = "0.18.6"
    stub.open = lambda *_a, **_kw: None  # type: ignore[attr-defined]
    sys.modules["fmsave"] = stub


def _load_module(name: str, file_path: str) -> types.ModuleType:
    spec = importlib.util.spec_from_file_location(name, file_path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


_ensure_fmsave_importable()
mapper = _load_module("fm_save_mapper_cov_under_test", MAPPER_PATH)


def _encode_fm_date(d: date) -> bytes:
    day_of_year = (d - date(d.year, 1, 1)).days + 1
    return struct.pack("<HH", day_of_year, d.year)


def _decode_fm_date_stub(buf: bytes, offset: int) -> date | None:
    if offset < 0 or offset + 4 > len(buf):
        return None
    doy, year = struct.unpack_from("<HH", buf, offset)
    if not (1950 <= year <= 2100) or not (1 <= doy <= 366):
        return None
    try:
        return date.fromordinal(date(year, 1, 1).toordinal() + doy - 1)
    except ValueError:
        return None


class _MapperStateMixin(unittest.TestCase):
    def setUp(self) -> None:
        self._saved_state = dict(mapper._STATE)
        mapper.step_close()

    def tearDown(self) -> None:
        mapper._STATE.clear()
        mapper._STATE.update(self._saved_state)


class TestDeferredRuntimePatching(_MapperStateMixin):
    def test_import_does_not_apply_runtime_patches_and_open_applies_lazily(self) -> None:
        mock_patcher = mock.MagicMock()
        mock_patcher.apply_fmsave_runtime_patches.return_value = True
        with mock.patch.dict(sys.modules, {"fm_layout_patcher": mock_patcher}):
            fresh = _load_module("_fm_save_mapper_lazy_check", MAPPER_PATH)
            try:
                mock_patcher.apply_fmsave_runtime_patches.assert_not_called()
                fake_save = types.SimpleNamespace(info=types.SimpleNamespace(build="27.2.0+2531741"))
                with mock.patch.object(fresh.fmsave, "open", return_value=fake_save) as open_mock:
                    opened = fresh._open_save_non_strict("/tmp/fake.fm")
                self.assertIs(opened, fake_save)
                mock_patcher.apply_fmsave_runtime_patches.assert_called_once()
                open_mock.assert_called_once()
            finally:
                sys.modules.pop("_fm_save_mapper_lazy_check", None)

    def test_open_save_non_strict_records_warning_if_patcher_raises(self) -> None:
        mock_patcher = mock.MagicMock()
        mock_patcher.apply_fmsave_runtime_patches.side_effect = RuntimeError("boom")
        fake_save = object()
        with (
            mock.patch.object(mapper, "_layout_patcher", mock_patcher),
            mock.patch.object(mapper.fmsave, "open", return_value=fake_save),
        ):
            opened = mapper._open_save_non_strict("/tmp/fake.fm")
        self.assertIs(opened, fake_save)
        self.assertTrue(any("layout_patcher_apply" in w for w in mapper._STATE["warnings"]))


class TestStep33TacticsAndMentoring(_MapperStateMixin):
    def test_returns_zero_when_save_is_none(self) -> None:
        mapper._STATE["save"] = None
        res = json.loads(mapper.step_3_3_tactics_and_mentoring())
        self.assertEqual(res["tactics"], 0)
        self.assertEqual(res["mentoring"], 0)

    def test_extracts_selections_set_pieces_tactics_and_mentoring(self) -> None:
        mapper._STATE["club_uid"] = 50
        mapper._STATE["players_out"] = [
            {"uid": 100 + i, "name": f"Player {i}"} for i in range(11)
        ] + [{"uid": 200, "name": "Sub Keeper"}]

        selections_rows = [
            # Other club & reserve team rows must be ignored
            types.SimpleNamespace(club_uid=99, team_slot=0, slot=1, player_uid=999, substitute=False),
            types.SimpleNamespace(club_uid=50, team_slot=1, slot=1, player_uid=998, substitute=False),
            types.SimpleNamespace(club_uid=50, team_slot=0, slot=None, player_uid=997, substitute=False),
        ] + [
            # 1-based starters (slots 1..11)
            types.SimpleNamespace(
                club_uid=50, team_slot=0, slot=i + 1, player_uid=100 + i, player_name=None, substitute=False
            )
            for i in range(11)
        ] + [
            types.SimpleNamespace(
                club_uid=50, team_slot=0, slot=12, player_uid=200, player_name="Sub Keeper", substitute=True
            )
        ]

        set_pieces_rows = [
            types.SimpleNamespace(club_uid=99, team_slot=0, slot=0, name="Other Club"),
            types.SimpleNamespace(club_uid=50, team_slot=0, slot=0, name="Near Post Corner"),
            types.SimpleNamespace(club_uid=50, team_slot=0, slot=None, index=1, name=""),
        ]

        setting_unit = types.SimpleNamespace(
            head_byte=0x03, first_bits=1, second_bits_low=2, second_bits_middle=0, second_bits_high=0
        )
        obj_setting_on = types.SimpleNamespace(name="tackle_harder", value=True)
        obj_setting_off = types.SimpleNamespace(name="stay_wider", value=False)
        obj_setting_val = types.SimpleNamespace(name="passing_risk", value="Take More Risks")

        positions_11 = ["GK", "DR", "DC", "DC", "DL", "DM", "MC", "MC", "AMR", "AML", "STC"]
        slots = []
        for idx, pos in enumerate(positions_11):
            slots.append(
                types.SimpleNamespace(
                    position=pos,
                    in_possession_positions=None,
                    in_possession_mask=0,
                    out_of_possession_positions=None,
                    out_of_possession_mask=0,
                    out_of_possession_position_index=idx if idx % 2 == 0 else None,
                    player_uid=None,
                    player_name=None,
                    in_possession_role="Ball-Playing Defender" if pos == "DC" else None,
                    out_of_possession_role="Centre-Back" if pos == "DC" else None,
                    in_possession_settings=(setting_unit, obj_setting_on, obj_setting_off, obj_setting_val),
                    out_of_possession_settings={"press_more": "Active", "hold_position": False, "1": "ignored"},
                    unknown={
                        "out_of_possession_position_index": idx,
                        "in_possession_role_bits": 0x12,
                        "in_possession_trail_bits": 0x04,
                        "out_of_possession_role_bits": 0x22,
                        "out_of_possession_trail_bits": 0x05,
                    },
                )
            )

        # Build 19 team instruction bytes exercising IP, TR, and OOP flags + FourCC "GEGE"
        ti_bytes = [0] * 19
        ti_bytes[2] = 5  # Positive
        ti_bytes[6] = 0x08 | 0x20 | 0x80  # Shorter Passing, Pass Into Space, Play Through Press
        ti_bytes[7] = 0x20 | 0x08 | 0x80  # Run At Defence, Whipped Crosses, Shoot On Sight
        ti_bytes[8] = 0x02 | 0x04 | 0x08 | 0x20  # Work Ball Into Box, Play For Set Pieces, Counter-Attack, Focus Left
        ti_bytes[9] = 0x10  # Overlap Both Flanks
        ti_bytes[10] = 0x08  # Distribute to Centre-Backs
        ti_bytes[11] = 0x80 | 0x04 | 0x10  # Higher Tempo, Distribute Quickly, Short Goal Kicks
        ti_bytes[12] = 0x08 | 0x40  # Wider, Be More Expressive
        ti_bytes[13] = 0x20 | 0x02  # High Press, Higher Defensive Line
        ti_bytes[14] = 0x40 | 0x04 | 0x20  # Counter-Press, Trigger Press More Often, Prevent Short GK
        ti_bytes[15] = 0x80 | 0x10 | 0x01  # Waste Time Less Often, Step Up More, Get Stuck In
        ti_bytes[16] = 0x04 | 0x02  # Stop Crosses, Trap Outside
        ti_unknown = {f"team_instruction_{i:02d}": b for i, b in enumerate(ti_bytes)}
        ti_unknown["style_code"] = int.from_bytes(b"GEGE", "big")

        tactic_row = types.SimpleNamespace(
            club_uid=50,
            team_slot=0,
            index=0,
            name="4-3-3 Press",
            style_name="",
            mentality="Balanced",
            play_out_of_defence=True,
            counter_press=True,
            step_up=True,
            dribbling="Run At Defence",
            gk_distribution="Short",
            tackling="Get Stuck In",
            in_possession_instructions=[("overlap_left", "On"), "Be Expressive", 42, True],
            slots=slots,
            unknown=ti_unknown,
        )

        mentoring_rows = [
            types.SimpleNamespace(club_uid=99, team_slot=0, group_number=1, label="Other", member_names=["X"]),
            types.SimpleNamespace(
                club_uid=50, team_slot=0, group_number=1, label="Attacking Unit", member_names=["Player 8", "Player 9"]
            ),
        ]

        class _ScopedTable:
            def __init__(self, rows: list[Any], *, fail_where: bool = False) -> None:
                self._rows = rows
                self._fail_where = fail_where

            def where(self, **_kw: Any) -> Any:
                if self._fail_where:
                    raise RuntimeError("scoped query unsupported")
                return iter(())  # triggers fallback to full table

            def __iter__(self) -> Any:
                return iter(self._rows)

        save = types.SimpleNamespace(
            _context=None,
            selections=lambda: selections_rows,
            set_pieces=lambda: set_pieces_rows,
            tactics=lambda: _ScopedTable([tactic_row], fail_where=True),
            mentoring=lambda: _ScopedTable(mentoring_rows, fail_where=False),
        )
        mapper._STATE["save"] = save

        res = json.loads(mapper.step_3_3_tactics_and_mentoring())
        self.assertEqual(res["tactics"], 1)
        self.assertEqual(res["mentoring"], 1)

        self.assertEqual(len(mapper._STATE["selections"]["starters"]), 11)
        self.assertEqual(len(mapper._STATE["selections"]["substitutes"]), 1)
        self.assertEqual(mapper._STATE["set_pieces"]["totalSlots"], 2)
        self.assertEqual(mapper._STATE["set_pieces"]["routines"][0]["name"], "Near Post Corner")

        tac = mapper._STATE["tactics"][0]
        self.assertEqual(tac["name"], "4-3-3 Press")
        self.assertEqual(tac["styleName"], "Gegenpress")
        self.assertEqual(tac["mentality"], "Positive")
        self.assertEqual(len(tac["slots"]), 11)
        self.assertEqual(tac["slots"][0]["playerUid"], 100)
        self.assertEqual(tac["slots"][0]["playerName"], "Player 0")
        self.assertIsNotNone(tac["slots"][0]["ipBinaryFingerprint"])
        self.assertEqual(len(tac["slots"][0]["ipSettingUnits"]), 1)
        ti = tac["teamInstructions"]
        self.assertIn("Shorter Passing", ti["inPossession"])
        self.assertIn("Counter-Attack", ti["inTransition"])
        self.assertIn("High Press", ti["outOfPossession"])
        self.assertEqual(mapper._STATE["mentoring"][0]["members"], ["Player 8", "Player 9"])


class TestRunBinaryForensicsScan(_MapperStateMixin):
    def test_handles_missing_context_cleanly(self) -> None:
        mapper._STATE["meta"] = {"build": "27.2.0+2531741", "fmsaveVersion": "0.18.6"}
        mapper._run_binary_forensics_scan(types.SimpleNamespace(_context=None), {})
        bf = mapper._STATE["binary_forensics"]
        self.assertEqual(bf["fmBuild"], "27.2.0+2531741")
        self.assertEqual(bf["sections"], [])

    def test_scans_humans_and_promises_and_promotes_manager_contract(self) -> None:
        game_dt = date(2027, 3, 15)
        exp_dt = date(2029, 6, 30)
        promise_dt = date(2027, 6, 1)

        mapper._STATE["game_date"] = game_dt
        mapper._STATE["club_uid"] = 50
        mapper._STATE["club_unique_id"] = 500050
        mapper._STATE["first_team_id"] = 51
        mapper._STATE["manager_staff_uid"] = 700
        mapper._STATE["squad_uids"] = {1001}
        mapper._STATE["meta"] = {
            "build": "27.2.0+2531741",
            "fmsaveVersion": "0.18.6",
            "managerName": "Bobby Dean",
        }
        mapper._STATE["governance"] = {
            "managerContract": {"available": False, "wagePw": None, "expires": None, "contractExpiryMonths": None},
            "binaryProbedFields": [],
        }
        mapper._STATE["staff_out"] = [
            {"uid": 700, "name": "Bobby Dean", "wagePw": 2500, "expires": "30/06/2029", "contractExpiryMonths": 27}
        ]

        # Build synthetic `humans` buffer containing UTF-16 manager name, expiry date, wage,
        # scouting planner anchor, club_uid, club_unique_id, first_team_id, and player promise
        humans_buf = bytearray(b"\x00" * 40)
        humans_buf.extend("Bobby Dean".encode("utf-16-le"))
        humans_buf.extend(b"\x00" * 6)
        humans_buf.extend(_encode_fm_date(exp_dt))
        humans_buf.extend(b"\x00" * 2)
        humans_buf.extend(struct.pack("<I", 2500))
        humans_buf.extend(b"\x00" * 8)
        humans_buf.extend(b"\x0f\x2d\x07\x64")
        humans_buf.extend(struct.pack("<III", 50, 500050, 51))
        humans_buf.extend(b"\x00" * 8)
        humans_buf.extend(struct.pack("<I", 1001))
        humans_buf.extend(bytes((0x07, 0x01)))
        humans_buf.extend(_encode_fm_date(promise_dt))
        humans_buf.extend(b"\x00" * 16)

        @contextlib.contextmanager
        def _section(name: str) -> Any:
            if name == "humans":
                yield bytes(humans_buf)
            elif name == "board_broken":
                raise OSError("corrupt section")
            else:
                yield b""

        ctx = types.SimpleNamespace(
            info=types.SimpleNamespace(
                section_schemas={
                    "game_db": 4000,
                    "humans": 10,
                    "board_broken": 2,
                    "save_game_summary": 1,
                }
            ),
            section=_section,
        )
        fake_adapter = types.SimpleNamespace(decode_fm_date=_decode_fm_date_stub)
        with mock.patch.object(mapper, "_fmsave_adapter", fake_adapter):
            mapper._run_binary_forensics_scan(types.SimpleNamespace(_context=ctx), {1001: "Star Striker"})

        bf = mapper._STATE["binary_forensics"]
        self.assertGreaterEqual(len(bf["sections"]), 4)
        self.assertGreater(len(bf["governanceProbes"]), 0)
        self.assertGreater(len(bf["managerContractProbes"]), 0)
        self.assertGreater(len(bf["promiseCandidates"]), 0)
        self.assertEqual(bf["promiseCandidates"][0]["playerName"], "Star Striker")
        mc = mapper._STATE["governance"]["managerContract"]
        self.assertTrue(mc["available"])
        self.assertEqual(mc["wagePw"], 2500)
        self.assertEqual(mc["expires"], "30/06/2029")
        self.assertTrue(any("section_scan_board_broken" in w for w in mapper._STATE["warnings"]))


class TestStepFixturesAndTeamMatchStats(_MapperStateMixin):
    def test_step_fixtures_full_sync_and_fast_sync(self) -> None:
        mapper._STATE["club_uid"] = 50
        mapper._STATE["game_date"] = date(2027, 3, 15)
        mapper._STATE["comp_name_by_id"] = {10: "Belgian First Amateur"}

        tms_rows = [
            types.SimpleNamespace(
                club_uid=50,
                match_id="m1",
                date=date(2027, 3, 1),
                opponent_name="RFC Liege",
                is_home=True,
                goals_for=2,
                goals_against=1,
                xg_for=1.84,
                xg_against=0.72,
                shots=15,
                shots_on_target=7,
                possession=58.4,
                pass_completion=86.2,
            ),
            types.SimpleNamespace(club_uid=99, match_id="other"),
        ]

        fixtures = [
            types.SimpleNamespace(
                id="m1",
                date=date(2027, 3, 1),
                home_club_uid=50,
                home_team_slot=0,
                away_club_uid=60,
                away_team_slot=0,
                home_club_name="KVV Zelzate",
                away_club_name="RFC Liege",
                competition_id=10,
                competition_name=None,
                is_friendly=False,
                played=True,
                home_goals=2,
                away_goals=1,
            ),
            types.SimpleNamespace(
                id="m2",
                date=date(2027, 3, 8),
                home_club_uid=70,
                home_team_slot=0,
                away_club_uid=50,
                away_team_slot=0,
                home_club_name="KSC Lokeren",
                away_club_name="KVV Zelzate",
                competition_id=0,
                competition_name=None,
                is_friendly=True,
                played=True,
                home_goals=1,
                away_goals=1,
            ),
            types.SimpleNamespace(
                id="m3",
                date=date(2027, 3, 12),
                home_club_uid=50,
                home_team_slot=0,
                away_club_uid=80,
                away_team_slot=0,
                home_club_name="KVV Zelzate",
                away_club_name="RAAL",
                competition_id=999,
                competition_name=None,
                is_friendly=False,
                played=True,
                home_goals=0,
                away_goals=2,
            ),
            types.SimpleNamespace(
                id="m4",
                date=date(2027, 3, 22),
                home_club_uid=50,
                home_team_slot=0,
                away_club_uid=90,
                away_team_slot=0,
                home_club_name="KVV Zelzate",
                away_club_name="Olympic Charleroi",
                competition_id=10,
                competition_name=None,
                is_friendly=False,
                played=False,
                home_goals=None,
                away_goals=None,
            ),
        ]

        class _TmsTable:
            def where(self, **_kw: Any) -> Any:
                return iter(())

            def __iter__(self) -> Any:
                return iter(tms_rows)

        save = types.SimpleNamespace(
            team_match_stats=lambda: _TmsTable(),
            fixtures=lambda: fixtures,
        )
        mapper._STATE["save"] = save

        with mock.patch.object(mapper, "_extract_club_fixtures_fast", return_value=None):
            res = json.loads(mapper.step_fixtures(fast_sync=False))

        self.assertEqual(res["playedCount"], 3)
        self.assertEqual(res["upcomingCount"], 1)
        self.assertEqual(res["teamMatchStatsCount"], 1)

        played_by_id = {m["matchId"]: m for m in mapper._STATE["played_matches"]}
        self.assertEqual(played_by_id["m1"]["result"], "W")
        self.assertEqual(played_by_id["m1"]["xGFor"], 1.84)
        self.assertEqual(played_by_id["m1"]["shotsFor"], "15 (7)")
        self.assertEqual(played_by_id["m2"]["result"], "D")
        self.assertEqual(played_by_id["m2"]["competition"], "Friendly")
        self.assertEqual(played_by_id["m3"]["result"], "L")
        self.assertEqual(played_by_id["m3"]["competition"], "Unclassified Match")
        self.assertEqual(mapper._STATE["upcoming_fixtures"][0]["opponent"], "Olympic Charleroi")

        # Fast Sync skips team_match_stats
        with mock.patch.object(mapper, "_extract_club_fixtures_fast", return_value=fixtures):
            fast_res = json.loads(mapper.step_fixtures(fast_sync=True))
        self.assertEqual(fast_res["teamMatchStatsCount"], 0)
        self.assertEqual(fast_res["playedCount"], 3)

    def test_step_team_match_stats_pairs_ours_and_opp_and_enriches_played_matches(self) -> None:
        # Fast sync skips immediately
        skip_res = json.loads(mapper.step_team_match_stats(fast_sync=True))
        self.assertTrue(skip_res["skipped"])

        mapper._STATE["club_uid"] = 50
        mapper._STATE["first_team_id"] = 500
        mapper._STATE["club_name_by_team_id"] = {600: "RFC Liege"}
        mapper._STATE["played_matches"] = [
            {
                "matchId": "2027-03-01-500-600",
                "dateIso": "2027-03-01",
                "opponent": "RFC Liege",
                "venue": "H",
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

        rows = [
            types.SimpleNamespace(
                home_team_id=500,
                away_team_id=600,
                team_id=500,
                club_uid=50,
                date=date(2027, 3, 1),
                expected_goals=2.15,
                shots=16,
                shots_on_target=8,
                possession_percent=61.5,
                passes_attempted=500,
                passes_completed=435,
                clear_cut_chances=3,
                distance_km=112.4,
                goals_for=2,
                goals_against=0,
            ),
            types.SimpleNamespace(
                home_team_id=500,
                away_team_id=600,
                team_id=600,
                club_uid=60,
                date=date(2027, 3, 1),
                expected_goals=0.45,
                shots=5,
                shots_on_target=2,
                clear_cut_chances=0,
            ),
            # Unrelated match ignored
            types.SimpleNamespace(home_team_id=700, away_team_id=800, team_id=700, club_uid=70, date=date(2027, 3, 1)),
        ]
        save = types.SimpleNamespace(team_match_stats=lambda: rows)
        mapper._STATE["save"] = save

        with mock.patch.object(mapper, "_extract_club_team_match_stats_fast", return_value=None):
            res = json.loads(mapper.step_team_match_stats(fast_sync=False))

        self.assertFalse(res["skipped"])
        self.assertEqual(res["teamMatchStatsCount"], 1)
        pm = mapper._STATE["played_matches"][0]
        self.assertEqual(pm["xGFor"], 2.15)
        self.assertEqual(pm["xGAgainst"], 0.45)
        self.assertEqual(pm["possession"], 61.5)
        self.assertEqual(pm["passCompletion"], 87.0)
        self.assertEqual(pm["shotsFor"], "16 (8)")
        self.assertEqual(pm["shotsAgainst"], "5 (2)")
        self.assertEqual(pm["cccFor"], 3)
        self.assertEqual(pm["cccAgainst"], 0)
        self.assertEqual(pm["distanceKm"], 112.4)

    def test_extract_club_match_stats_fast_delegates_to_adapter(self) -> None:
        with mock.patch.object(mapper, "_fmsave_adapter", None):
            self.assertIsNone(mapper._extract_club_match_stats_fast(object()))

        fake_adapter = mock.MagicMock()
        fake_adapter.extract_club_match_stats_fast.return_value = {"1001": [{"rating": 7.4}]}
        with mock.patch.object(mapper, "_fmsave_adapter", fake_adapter):
            out = mapper._extract_club_match_stats_fast(object())
        self.assertEqual(out, {"1001": [{"rating": 7.4}]})
        fake_adapter.extract_club_match_stats_fast.assert_called_once()


class TestFmLayoutPatcherIsolated(unittest.TestCase):
    """Exercise public/fm_layout_patcher.py against a synthetic fmsave module tree."""

    def _build_synthetic_fmsave_tree(self) -> dict[str, types.ModuleType]:
        @dataclasses.dataclass(frozen=True)
        class _LayoutEntry:
            region: str
            schema: int | None
            build: str
            layout: Any

        @dataclasses.dataclass(frozen=True)
        class _TacticsLayout:
            block_marker: bytes = b"TBLK"
            name_length_range: tuple[int, int] = (1, 64)
            selection_slot_count: int = 2
            selection_end_marker: bytes = b"SEND"
            list_item_lead_byte: int = 0xAA
            taker_markers: tuple[bytes, ...] = (b"\x01\x05\x02",)

        @dataclasses.dataclass(frozen=True)
        class _SquadPlannerLayout:
            lead_tail: bytes = b"\x01\x02\x00\x04"
            group_marker: bytes = b"\x03\x1b"
            set_marker: bytes = b"\x04\x1b"
            footer_marker: bytes = b"\xfe\xff"

        @dataclasses.dataclass(frozen=True)
        class _LayoutMatch:
            layout: Any
            exact: bool
            source_build: str
            source_schema: int | None

        @dataclasses.dataclass(frozen=True)
        class _ClubTableLayout:
            tail_bytes: int

        @dataclasses.dataclass(frozen=True)
        class _ClubLayouts:
            table: _ClubTableLayout
            fallback: _LayoutMatch | None = None

        @dataclasses.dataclass(frozen=True)
        class _LegacyClubLayouts:
            table: _ClubTableLayout
            fallback_table: _ClubTableLayout | None = None

        @dataclasses.dataclass(frozen=True)
        class _StadiumLayout:
            row_bytes: int

        class _CorruptSaveError(Exception):
            pass

        class _SummaryLink:
            def __init__(self, club: Any, manager_name: str | None) -> None:
                self.club = club
                self.manager_name = manager_name

        fmsave_mod = types.ModuleType("fmsave")
        fmsave_mod.CorruptSaveError = _CorruptSaveError  # type: ignore[attr-defined]

        layouts_mod = types.ModuleType("fmsave._layouts")
        layouts_mod.LayoutEntry = _LayoutEntry  # type: ignore[attr-defined]
        layouts_mod.LayoutMatch = _LayoutMatch  # type: ignore[attr-defined]
        layouts_mod._LegacyClubLayouts = _LegacyClubLayouts  # type: ignore[attr-defined]

        def _make_build_mod(name: str, build: str, known: tuple[str, ...], layouts: tuple[Any, ...]) -> types.ModuleType:
            m = types.ModuleType(f"fmsave._layouts.{name}")
            m.BUILD = build  # type: ignore[attr-defined]
            m.KNOWN_BUILDS = known  # type: ignore[attr-defined]
            m.LAYOUTS = layouts  # type: ignore[attr-defined]
            return m

        tactics_layout = _TacticsLayout()
        club_table_270 = _ClubTableLayout(tail_bytes=0)
        club_table_271 = _ClubTableLayout(tail_bytes=5)

        m_27_0_0 = _make_build_mod(
            "fm27_27_0_0",
            "27.0.0+2486695",
            ("27.0.0+2486695",),
            (
                _LayoutEntry("tactics_man", None, "27.0.0+2486695", tactics_layout),
                _LayoutEntry("game_db", 4000, "27.0.0+2486695", _StadiumLayout(181)),
            ),
        )
        m_27_0_0.TACTICS = tactics_layout  # type: ignore[attr-defined]
        m_27_0_0.CLUB_TABLE = club_table_270  # type: ignore[attr-defined]

        m_27_1_0 = _make_build_mod(
            "fm27_27_1_0",
            "27.1.0+2505117",
            (),
            (_LayoutEntry("game_db", 4000, "27.1.0+2505117", _StadiumLayout(182)),),
        )
        m_27_1_0.CLUB_TABLE = club_table_271  # type: ignore[attr-defined]

        m_27_1_1 = _make_build_mod(
            "fm27_27_1_1",
            "27.1.1+2511875",
            ("27.1.1+2511875",),
            (),
        )
        m_27_2_0 = _make_build_mod(
            "fm27_27_2_0",
            "27.2.0+2531741",
            ("27.2.0+2531741",),
            (
                _LayoutEntry("tactics_man", None, "27.2.0+2531741", tactics_layout),
                _LayoutEntry("game_db", 4000, "27.2.0+2531741", _StadiumLayout(184)),
            ),
        )
        m_27_2_0.TACTICS = tactics_layout  # type: ignore[attr-defined]
        m_27_2_1 = _make_build_mod(
            "fm27_27_2_1",
            "27.2.1+2536568",
            ("27.2.1+2536568",),
            (_LayoutEntry("game_db", 4000, "27.2.1+2536568", _StadiumLayout(184)),),
        )

        all_mods = (m_27_0_0, m_27_1_0, m_27_1_1, m_27_2_0, m_27_2_1)
        layouts_mod.fm27_27_0_0 = m_27_0_0  # type: ignore[attr-defined]
        layouts_mod.fm27_27_1_0 = m_27_1_0  # type: ignore[attr-defined]
        layouts_mod.fm27_27_1_1 = m_27_1_1  # type: ignore[attr-defined]
        layouts_mod.fm27_27_2_0 = m_27_2_0  # type: ignore[attr-defined]
        layouts_mod.fm27_27_2_1 = m_27_2_1  # type: ignore[attr-defined]
        layouts_mod._build_modules = lambda: all_mods  # type: ignore[attr-defined]
        layouts_mod.registered_fm27_builds = lambda: ("27.0.0+2486695", "27.1.1+2511875")  # type: ignore[attr-defined]
        layouts_mod.known_builds = lambda: tuple(b for m in layouts_mod._build_modules() for b in m.KNOWN_BUILDS)  # type: ignore[attr-defined]

        context_mod = types.ModuleType("fmsave._context")
        save_mod = types.ModuleType("fmsave._save")

        class _UnsupportedGameError(Exception):
            pass

        class _HumansLayout:
            pass

        class _FakeSave:
            def _fm27_manager_humans_layout(self) -> Any:
                if getattr(self._info, "build", "") in ("27.1.1+2511875", "27.2.0+2531741"):
                    return _HumansLayout()
                return None

            def _read_agent_contract_discussions(self) -> Any:
                return ()

            def _read_pending_contract_renewals(self) -> Any:
                return ()

        save_mod.Save = _FakeSave  # type: ignore[attr-defined]
        save_mod.HumansLayout = _HumansLayout  # type: ignore[attr-defined]
        save_mod.UnsupportedGameError = _UnsupportedGameError  # type: ignore[attr-defined]
        save_mod.HUMANS_SECTION = "humans"  # type: ignore[attr-defined]
        save_mod.GAME_DB_SECTION = "game_db"  # type: ignore[attr-defined]
        save_mod.AGENT_DISCUSSIONS_SCHEMA = 24  # type: ignore[attr-defined]
        save_mod.CONTRACT_RENEWALS_SECTION = "contract_man"  # type: ignore[attr-defined]
        save_mod.CONTRACT_RENEWALS_SCHEMA = 14  # type: ignore[attr-defined]
        save_mod.EDIT_SESSION_SECTION = "edit_session_man"  # type: ignore[attr-defined]
        save_mod.EDIT_SESSION_SCHEMA = 176  # type: ignore[attr-defined]
        save_mod.CAPTAINCY_SCHEMAS_BY_BUILD = {"27.2.0+2531741": (24, 27)}  # type: ignore[attr-defined]
        save_mod.find_layout = lambda *_a, **_kw: types.SimpleNamespace(layout=_HumansLayout())  # type: ignore[attr-defined]
        save_mod.first_human = lambda *_a, **_kw: (1, 999)  # type: ignore[attr-defined]
        save_mod.Table = lambda rows, _cls: tuple(rows)  # type: ignore[attr-defined]
        save_mod.AgentContractDiscussion = object  # type: ignore[attr-defined]
        save_mod.PendingContractRenewal = object  # type: ignore[attr-defined]
        save_mod.read_agent_contract_discussions = lambda _h, _fn, *, counted_terms=False: (("ad", counted_terms),)  # type: ignore[attr-defined]
        save_mod.build_agent_contract_discussions = lambda disc, *_a: disc  # type: ignore[attr-defined]
        save_mod.read_pending_renewal_markers = lambda *_a: ("m1",)  # type: ignore[attr-defined]
        save_mod.resolve_renewal_players = lambda *_a: ("p1",)  # type: ignore[attr-defined]
        save_mod.build_pending_contract_renewals = lambda _m, _s, _c, _t, _mgr, _fn, *, has_competition_terms=False: (("pr", has_competition_terms),)  # type: ignore[attr-defined]
        scan_mod = types.ModuleType("fmsave._scan")
        scan_mod.decode_date = _decode_fm_date_stub  # type: ignore[attr-defined]

        readers_pkg = types.ModuleType("fmsave.readers")

        clubs_reader = types.ModuleType("fmsave.readers.clubs")
        clubs_reader.find_club_layouts = (  # type: ignore[attr-defined]
            lambda schema, _build: _LegacyClubLayouts(table=club_table_271)
            if schema == 3999
            else _ClubLayouts(table=club_table_271)
        )
        context_mod.find_club_layouts = clubs_reader.find_club_layouts  # type: ignore[attr-defined]

        tactics_reader = types.ModuleType("fmsave.readers.tactics")

        def _orig_read_selection_part(
            section: bytes, block_start: int, block_end: int, layout: Any, file_name: str
        ) -> Any:
            if b"\x7f\x05\x02" not in layout.taker_markers:
                raise ValueError("unexpected set-piece marker")
            return ("recovered", len(layout.taker_markers))

        tactics_reader._read_selection_part = _orig_read_selection_part  # type: ignore[attr-defined]
        tactics_reader._read_text = lambda sec, cur, _end, _fn, _what, length_range=None: ("Sel", cur + 4)  # type: ignore[attr-defined]
        tactics_reader._expect_bytes = lambda sec, cur, expected, _fn, _what: cur + len(expected)  # type: ignore[attr-defined]
        tactics_reader._read_selector_list = lambda sec, cur, _end, _lay, _fn, _nm: ([1], cur + 2)  # type: ignore[attr-defined]

        planner_reader = types.ModuleType("fmsave.readers.squad_planner")
        planner_reader._planner_start = lambda *_a, **_kw: None  # type: ignore[attr-defined]

        def _orig_read_planner_selectors(*_a: Any, **_kw: Any) -> Any:
            raise ValueError("missing planner lead")

        planner_reader.read_planner_selectors = _orig_read_planner_selectors  # type: ignore[attr-defined]
        save_mod.read_planner_selectors = _orig_read_planner_selectors  # type: ignore[attr-defined]

        managed_reader = types.ModuleType("fmsave.readers.managed")
        managed_reader._SummaryLink = _SummaryLink  # type: ignore[attr-defined]
        managed_reader._summary_links = lambda _s, _l, _c: []  # type: ignore[attr-defined]
        managed_reader.scouting_budget = lambda _h, _l: None  # type: ignore[attr-defined]

        def _scan_summary_strings(summary: bytes, _layout: Any) -> list[Any]:
            mgr_start = summary.find(b"Bobby Dean")
            club_start = summary.find(b"KVV Zelzate")
            items = []
            if mgr_start >= 0:
                items.append(
                    types.SimpleNamespace(
                        text="Bobby Dean",
                        length_offset=mgr_start,
                        end_offset=mgr_start + len(b"Bobby Dean"),
                    )
                )
            if club_start >= 0:
                items.append(
                    types.SimpleNamespace(
                        text="KVV Zelzate",
                        length_offset=club_start,
                        end_offset=club_start + len(b"KVV Zelzate"),
                    )
                )
            return items

        managed_reader._scan_summary_strings = _scan_summary_strings  # type: ignore[attr-defined]

        return {
            "fmsave": fmsave_mod,
            "fmsave._layouts": layouts_mod,
            "fmsave._layouts.fm27_27_0_0": m_27_0_0,
            "fmsave._layouts.fm27_27_1_0": m_27_1_0,
            "fmsave._layouts.fm27_27_1_1": m_27_1_1,
            "fmsave._layouts.fm27_27_2_0": m_27_2_0,
            "fmsave._layouts.fm27_27_2_1": m_27_2_1,
            "fmsave._context": context_mod,
            "fmsave._save": save_mod,
            "fmsave._scan": scan_mod,
            "fmsave.readers": readers_pkg,
            "fmsave.readers.clubs": clubs_reader,
            "fmsave.readers.tactics": tactics_reader,
            "fmsave.readers.squad_planner": planner_reader,
            "fmsave.readers.managed": managed_reader,
        }

    def test_full_runtime_patcher_wrappers_and_dynamic_registration(self) -> None:
        fake_tree = self._build_synthetic_fmsave_tree()
        with mock.patch.dict(sys.modules, fake_tree, clear=False):
            patcher = _load_module("_fm_layout_patcher_isolated_cov", PATCHER_PATH)
            try:
                # Before patching
                self.assertEqual(patcher._layout_status("26.0.0"), "not-fm27")
                self.assertEqual(patcher._layout_status("27.9.0+999"), "unknown")
                self.assertIsNone(patcher._parse_fm27_major_minor("bad"))
                self.assertIsNone(patcher._parse_fm27_major_minor("27.x"))
                self.assertIsNone(patcher._layout_base_for_build("26.0.0"))
                self.assertEqual(patcher._layout_base_for_build("27.0.1+1"), "27.0")
                self.assertEqual(patcher._layout_base_for_build("27.1.0+1"), "27.1")
                self.assertEqual(patcher._layout_base_for_build("27.3.0+1"), "27.2")
                self.assertFalse(patcher.register_dynamic_fm27_build("26.0.0"))

                pre_summary = patcher.build_patch_compatibility_summary(
                    "27.9.0+1", {"players": True, "staff": False}, layout_base="27.2"
                )
                self.assertEqual(pre_summary["layoutStatus"], "dynamic")
                self.assertFalse(pre_summary["runtimePatchesApplied"])

                # Apply runtime patches (and confirm idempotency)
                self.assertTrue(patcher.apply_fmsave_runtime_patches())
                self.assertTrue(patcher.apply_fmsave_runtime_patches())

                layouts_mod = fake_tree["fmsave._layouts"]
                tactics_reader = fake_tree["fmsave.readers.tactics"]
                planner_reader = fake_tree["fmsave.readers.squad_planner"]
                managed_reader = fake_tree["fmsave.readers.managed"]
                clubs_reader = fake_tree["fmsave.readers.clubs"]
                fmsave_mod = fake_tree["fmsave"]

                self.assertEqual(layouts_mod.registered_fm27_builds(), ("27.0.0+2486695",))
                self.assertEqual(len(layouts_mod.fm27_27_0_0.TACTICS.taker_markers), 63)

                # 1. _patched_read_selection_part dynamic marker recovery
                sel_layout = layouts_mod.fm27_27_0_0.TACTICS
                sec = bytearray()
                sec.extend(b"\x00" * 4 + sel_layout.block_marker)  # block_start + 8
                sec.extend(b"text")  # _read_text (+4)
                sec.extend(struct.pack("<II", 11, 22))  # 2 selection slots (+8)
                sec.extend(sel_layout.selection_end_marker)  # (+4)
                sec.extend(b"\x00\x00\x00\x00")  # two selector lists (+2 each)
                sec.extend(bytes([sel_layout.list_item_lead_byte]) + struct.pack("<I", 33))  # (+5)
                sec.extend(b"\x7f\x05\x02")  # dynamic 3-byte taker marker
                recovered = tactics_reader._read_selection_part(bytes(sec), 0, len(sec), sel_layout, "t.fm")
                self.assertEqual(recovered[0], "recovered")

                # 2. _patched_planner_start + _patched_read_planner_selectors full decode
                sp_layout = types.SimpleNamespace(
                    lead_tail=b"\x01\x02\x00\x04",
                    group_marker=b"\x03\x1b",
                    set_marker=b"\x04\x1b",
                    footer_marker=b"\xfe\xff",
                )
                humans = bytearray(b"\x00" * 4)
                humans.extend(_encode_fm_date(date(2027, 3, 15)))  # offset 4 = marker_at(16) - 12
                humans.extend(b"\x00" * 12)  # pad to offset 20 (marker_at + 4)
                humans.extend(b"\x0f\x2d\x07\x64")
                humans.extend(b"\x00" * 19)  # pad to offset 43 (marker_at + 27)
                humans.extend(sp_layout.lead_tail)  # offset 43..47
                for _g in range(4):
                    for marker in (sp_layout.group_marker, sp_layout.set_marker, sp_layout.set_marker):
                        humans.extend(marker)
                        for slot_i in range(27):
                            if slot_i == 0:
                                humans.append(1)
                                humans.extend(struct.pack("<I", 1001))
                            else:
                                humans.append(0)
                humans.extend(b"\x00" * 26)
                humans.extend(sp_layout.footer_marker)
                groups = planner_reader.read_planner_selectors(bytes(humans), 0, sp_layout, b"\x00", "ok.fm")
                self.assertEqual(len(groups), 3)
                self.assertEqual(groups[0][0], (1001,))

                with self.assertRaises(fmsave_mod.CorruptSaveError):
                    planner_reader.read_planner_selectors(b"\x00" * 16, 0, sp_layout, b"\x00", "bad.fm")

                # 3. _patched_summary_links fallback (by unique_id)
                club_obj = types.SimpleNamespace(uid=50, unique_id=18108473, short_name="KVV Zelzate", name="KVV Zelzate")
                club_index = types.SimpleNamespace(club_by_uid={50: club_obj}, clubs=(club_obj,))
                summary_bytes = b"Bobby DeanKVV Zelzate" + struct.pack("<I", 18108473)
                links = managed_reader._summary_links(summary_bytes, None, club_index)
                self.assertEqual(len(links), 1)
                self.assertEqual(links[0].club.uid, 50)
                self.assertEqual(links[0].manager_name, "Bobby Dean")

                # 4. _patched_scouting_budget fallback
                sb_humans = bytearray()
                sb_humans.extend(_encode_fm_date(date(2027, 3, 1)))  # hit - 16
                sb_humans.extend(b"\x00" * 12)
                sb_humans.extend(b"\x0f\x2d\x07\x64")  # hit = 16
                sb_humans.extend(struct.pack("<Ii", 250000, 120000))
                sb_res = managed_reader.scouting_budget(
                    bytes(sb_humans), types.SimpleNamespace(scouting_budget_maximum=100_000_000)
                )
                self.assertEqual(sb_res, (250000, 120000))

                # 5. _patched_find_club_layouts preventive fallback (0.19.0+/0.20.0 LayoutMatch + legacy fallback_table)
                club_layouts = clubs_reader.find_club_layouts(4000, "27.2.0+2531741")
                self.assertIsInstance(club_layouts.fallback, layouts_mod.LayoutMatch)
                self.assertIs(club_layouts.fallback.layout, layouts_mod.fm27_27_0_0.CLUB_TABLE)
                self.assertFalse(club_layouts.fallback.exact)
                self.assertEqual(club_layouts.fallback.source_build, "27.0.0+2486695")
                self.assertEqual(club_layouts.fallback.source_schema, 4000)

                # Legacy 0.18.7 fallback_table schema still supported
                legacy_club_layouts = clubs_reader.find_club_layouts(3999, "27.1.1+2511875")
                self.assertIs(legacy_club_layouts.fallback_table, layouts_mod.fm27_27_0_0.CLUB_TABLE)

                # 6. register_dynamic_fm27_build (new build + upstream override + restore)
                save_mod = fake_tree["fmsave._save"]
                self.assertEqual(save_mod.CAPTAINCY_SCHEMAS_BY_BUILD.get("27.2.1+2536568"), (24, 27))
                self.assertTrue(patcher.register_dynamic_fm27_build("27.2.5+9999999"))
                self.assertIn("27.2.5+9999999", layouts_mod.known_builds())
                self.assertEqual(save_mod.CAPTAINCY_SCHEMAS_BY_BUILD.get("27.2.5+9999999"), (24, 27))
                self.assertTrue(patcher.register_dynamic_fm27_build("27.2.0+2531741", layout_base="27.0"))
                self.assertEqual(save_mod.CAPTAINCY_SCHEMAS_BY_BUILD.get("27.2.0+2531741"), (24, 26))
                self.assertGreater(len(layouts_mod._build_modules()), 5)
                self.assertTrue(patcher.register_dynamic_fm27_build("27.2.0+2531741", layout_base="27.2"))
                self.assertEqual(save_mod.CAPTAINCY_SCHEMAS_BY_BUILD.get("27.2.0+2531741"), (24, 27))

                # 6b. Patched Save._fm27_manager_humans_layout, _read_agent_contract_discussions, _read_pending_contract_renewals
                import contextlib

                fake_club = types.SimpleNamespace(teams=(types.SimpleNamespace(team_id=50),))
                fake_ctx = types.SimpleNamespace(
                    section=lambda _nm: contextlib.nullcontext(b""),
                    club_index=lambda: types.SimpleNamespace(club_by_uid={50: fake_club}),
                    player_records=lambda: object(),
                )
                for bld, exp_flag in (("27.2.1+2536568", True), ("27.2.5+9999999", True), ("27.1.1+2511875", False)):
                    fs = types.SimpleNamespace(
                        _context=fake_ctx,
                        _info=types.SimpleNamespace(
                            game="FM27",
                            build=bld,
                            file_name=f"{bld}.fm",
                            section_schemas={
                                "humans": 24,
                                "contract_man": 14,
                                "edit_session_man": 176,
                            },
                        ),
                        managed_clubs=lambda: (types.SimpleNamespace(club_uid=50),),
                    )
                    fs._fm27_manager_humans_layout = save_mod.Save._fm27_manager_humans_layout.__get__(fs)
                    self.assertIsNotNone(fs._fm27_manager_humans_layout())
                    self.assertEqual(save_mod.Save._read_agent_contract_discussions(fs), (("ad", exp_flag),))
                    self.assertEqual(save_mod.Save._read_pending_contract_renewals(fs), (("pr", exp_flag),))

                bad_fs = types.SimpleNamespace(
                    _context=fake_ctx,
                    _info=types.SimpleNamespace(game="FM26", build="26.0.0+1", file_name="x.fm", section_schemas={}),
                    managed_clubs=lambda: (),
                )
                bad_fs._fm27_manager_humans_layout = save_mod.Save._fm27_manager_humans_layout.__get__(bad_fs)
                self.assertIsNone(bad_fs._fm27_manager_humans_layout())
                with self.assertRaises(save_mod.UnsupportedGameError):
                    save_mod.Save._read_agent_contract_discussions(bad_fs)
                with self.assertRaises(save_mod.UnsupportedGameError):
                    save_mod.Save._read_pending_contract_renewals(bad_fs)

                # 7. Telemetry, degraded sections & compatibility summary with fallbacks + non-FM27
                patcher._note_patch_diagnostic("test_diag", ValueError("x"))
                patcher.record_degraded_section("captaincy", save_mod.UnsupportedGameError("unsupported"))
                telem = patcher.get_patch_telemetry()
                self.assertTrue(telem["patchesApplied"])
                self.assertGreater(telem["fallbacks"].get("tactics_set_piece", 0), 0)
                self.assertEqual(telem["degradedSections"].get("captaincy"), "_UnsupportedGameError")
                deg_summary = patcher.build_patch_compatibility_summary(
                    "27.2.1+2536568", {"players": True, "captaincy": False}
                )
                self.assertIn("Club captaincy", deg_summary["advisory"] or "")
                untested_deg = patcher.build_patch_compatibility_summary(
                    "27.2.5+9999999", {"players": True}, degraded_sections={"competition_objectives": "ReaderCheckError"}
                )
                self.assertIn("Board competition objectives", untested_deg["advisory"] or "")
                patcher.reset_patch_telemetry()
                self.assertEqual(patcher.get_patch_telemetry()["degradedSections"], {})
                patcher._note_fallback("tactics_set_piece")
                fb_summary = patcher.build_patch_compatibility_summary(
                    "27.2.0+2531741", {"players": True, "tactics_set_piece": True}
                )
                self.assertIn("Runtime fallbacks covered this save", fb_summary["advisory"] or "")
                non_fm27 = patcher.build_patch_compatibility_summary("26.0.0+1", {})
                self.assertEqual(non_fm27["layoutStatus"], "not-fm27")
                patcher.reset_patch_telemetry()
                self.assertEqual(patcher.get_patch_telemetry()["fallbacks"], {})
            finally:
                sys.modules.pop("_fm_layout_patcher_isolated_cov", None)

    def _build_valid_planner_humans(self, sp_layout: Any) -> bytearray:
        humans = bytearray(b"\x00" * 4)
        humans.extend(_encode_fm_date(date(2027, 3, 15)))  # offset 4 = marker_at(16) - 12
        humans.extend(b"\x00" * 12)  # pad to offset 20 (marker_at + 4)
        humans.extend(b"\x0f\x2d\x07\x64")
        humans.extend(b"\x00" * 19)  # pad to offset 43 (marker_at + 27)
        humans.extend(sp_layout.lead_tail)  # offset 43..47
        for _g in range(4):
            for marker in (sp_layout.group_marker, sp_layout.set_marker, sp_layout.set_marker):
                humans.extend(marker)
                for slot_i in range(27):
                    if slot_i == 0:
                        humans.append(1)
                        humans.extend(struct.pack("<I", 1001))
                    else:
                        humans.append(0)
        humans.extend(b"\x00" * 26)
        humans.extend(sp_layout.footer_marker)
        return humans

    def test_patcher_truncation_guards_and_error_reraises(self) -> None:
        fake_tree = self._build_synthetic_fmsave_tree()
        with mock.patch.dict(sys.modules, fake_tree, clear=False):
            patcher = _load_module("_fm_layout_patcher_guards_cov", PATCHER_PATH)
            try:
                self.assertTrue(patcher.apply_fmsave_runtime_patches())
                layouts_mod = fake_tree["fmsave._layouts"]
                tactics_reader = fake_tree["fmsave.readers.tactics"]
                planner_reader = fake_tree["fmsave.readers.squad_planner"]
                fmsave_mod = fake_tree["fmsave"]
                sel_layout = layouts_mod.fm27_27_0_0.TACTICS

                # --- _patched_read_selection_part malformed buffer error re-raises ---
                # 1a. Truncated before selection_slot_count * 4 bytes (cursor + slots_bytes > block_end)
                short_slots = b"\x00" * 4 + sel_layout.block_marker + b"text" + b"\x00" * 4
                with self.assertRaisesRegex(ValueError, "unexpected set-piece marker"):
                    tactics_reader._read_selection_part(short_slots, 0, len(short_slots), sel_layout, "t.fm")

                # 1b. Truncated before list_item_lead_byte + u32 (cursor + 5 > block_end)
                prefix = (
                    b"\x00" * 4
                    + sel_layout.block_marker
                    + b"text"
                    + struct.pack("<II", 11, 22)
                    + sel_layout.selection_end_marker
                    + b"\x00\x00\x00\x00"
                )
                with self.assertRaisesRegex(ValueError, "unexpected set-piece marker"):
                    tactics_reader._read_selection_part(prefix + b"\xaa\x01", 0, len(prefix) + 2, sel_layout, "t.fm")

                # 1c. Wrong list_item_lead_byte
                bad_lead = prefix + bytes([0xFF]) + struct.pack("<I", 33) + b"\x7f\x05\x02"
                with self.assertRaisesRegex(ValueError, "unexpected set-piece marker"):
                    tactics_reader._read_selection_part(bad_lead, 0, len(bad_lead), sel_layout, "t.fm")

                # 1d. Truncated before 3-byte dynamic taker marker (cursor + 3 > block_end)
                short_marker = prefix + bytes([sel_layout.list_item_lead_byte]) + struct.pack("<I", 33) + b"\x7f\x05"
                with self.assertRaisesRegex(ValueError, "unexpected set-piece marker"):
                    tactics_reader._read_selection_part(short_marker, 0, len(short_marker), sel_layout, "t.fm")

                # --- _patched_read_planner_selectors: all 4 _raise_corrupt guards + _note_fallback ---
                sp_layout = types.SimpleNamespace(
                    lead_tail=b"\x01\x02\x00\x04",
                    group_marker=b"\x03\x1b",
                    set_marker=b"\x04\x1b",
                    footer_marker=b"\xfe\xff",
                )
                valid_humans = self._build_valid_planner_humans(sp_layout)
                # Offset 47 is the start of group 0's group_marker (marker_at=16, 16+31=47)
                lead_prefix = bytes(valid_humans[:47])

                # Guard 1: truncated or unexpected squad planner marker (bad set_marker after first group)
                bad_marker = bytearray(lead_prefix)
                bad_marker.extend(sp_layout.group_marker)
                bad_marker.extend(b"\x00" * 27)  # 27 empty slots
                bad_marker.extend(b"\x99\x99")  # wrong set_marker
                with self.assertRaisesRegex(fmsave_mod.CorruptSaveError, "truncated or unexpected squad planner marker"):
                    planner_reader.read_planner_selectors(bytes(bad_marker), 0, sp_layout, b"\x00", "m.fm")

                # Guard 2: truncated squad planner slot count (buffer ends mid-27 slots)
                trunc_slot_count = bytearray(lead_prefix)
                trunc_slot_count.extend(sp_layout.group_marker)
                trunc_slot_count.extend(b"\x00" * 5)  # only 5 of 27 slots
                with self.assertRaisesRegex(fmsave_mod.CorruptSaveError, "truncated squad planner slot count"):
                    planner_reader.read_planner_selectors(bytes(trunc_slot_count), 0, sp_layout, b"\x00", "sc.fm")

                # Guard 3: truncated squad planner slot entries (count=3 requires 12 bytes, only 4 present)
                trunc_slot_entries = bytearray(lead_prefix)
                trunc_slot_entries.extend(sp_layout.group_marker)
                trunc_slot_entries.append(3)
                trunc_slot_entries.extend(b"\x00" * 4)
                with self.assertRaisesRegex(fmsave_mod.CorruptSaveError, "truncated squad planner slot entries"):
                    planner_reader.read_planner_selectors(bytes(trunc_slot_entries), 0, sp_layout, b"\x00", "se.fm")

                # Guard 4: truncated or missing squad planner footer
                bad_footer = bytearray(valid_humans[:-2]) + b"\x00\x00"
                with self.assertRaisesRegex(fmsave_mod.CorruptSaveError, "truncated or missing squad planner footer"):
                    planner_reader.read_planner_selectors(bytes(bad_footer), 0, sp_layout, b"\x00", "ft.fm")

                # Duplicate needle break in _patched_planner_start
                doubled = bytes(valid_humans) + bytes(valid_humans)
                self.assertEqual(planner_reader._planner_start(doubled, 0, sp_layout, "dup.fm"), 47)
                # No needle returns None when orig_planner_start returns None
                self.assertIsNone(planner_reader._planner_start(b"\x00" * 16, 0, sp_layout, "none.fm"))
            finally:
                sys.modules.pop("_fm_layout_patcher_guards_cov", None)

    def test_patcher_direct_reraises_and_fallback_note(self) -> None:
        """Verify non-set-piece re-raise, _patched_planner_start error re-raise, and _note_fallback."""
        fake_tree = self._build_synthetic_fmsave_tree()
        tactics_reader = fake_tree["fmsave.readers.tactics"]
        planner_reader = fake_tree["fmsave.readers.squad_planner"]
        fmsave_mod = fake_tree["fmsave"]

        # Configure orig_read_selection_part to raise a non-set-piece error
        def _other_sel_err(*_a: Any, **_kw: Any) -> Any:
            raise KeyError("unrelated selection failure")

        tactics_reader._read_selection_part = _other_sel_err  # type: ignore[attr-defined]

        # Configure orig_planner_start to either raise or return a direct offset
        planner_start_mode: dict[str, Any] = {"mode": "raise"}

        def _orig_planner_start(*_a: Any, **_kw: Any) -> Any:
            if planner_start_mode["mode"] == "raise":
                raise RuntimeError("planner lead boom")
            if planner_start_mode["mode"] == "direct":
                return 47
            return None

        def _orig_read_corrupt(*_a: Any, **_kw: Any) -> Any:
            raise fmsave_mod.CorruptSaveError("already corrupt")

        planner_reader._planner_start = _orig_planner_start  # type: ignore[attr-defined]
        planner_reader.read_planner_selectors = _orig_read_corrupt  # type: ignore[attr-defined]

        with mock.patch.dict(sys.modules, fake_tree, clear=False):
            patcher = _load_module("_fm_layout_patcher_reraises_cov", PATCHER_PATH)
            try:
                self.assertTrue(patcher.apply_fmsave_runtime_patches())
                layouts_mod = fake_tree["fmsave._layouts"]
                sp_layout = types.SimpleNamespace(
                    lead_tail=b"\x01\x02\x00\x04",
                    group_marker=b"\x03\x1b",
                    set_marker=b"\x04\x1b",
                    footer_marker=b"\xfe\xff",
                )

                # Non-set-piece error in _patched_read_selection_part re-raises immediately
                with self.assertRaisesRegex(KeyError, "unrelated selection failure"):
                    tactics_reader._read_selection_part(b"", 0, 0, layouts_mod.fm27_27_0_0.TACTICS, "x.fm")

                # _patched_planner_start re-raises orig_exc when no anchor exists
                with self.assertRaisesRegex(RuntimeError, "planner lead boom"):
                    planner_reader._planner_start(b"\x00" * 16, 0, sp_layout, "err.fm")

                # _patched_planner_start returns orig_planner_start result directly, so
                # _patched_read_planner_selectors must call _note_fallback("squad_planner") itself
                planner_start_mode["mode"] = "direct"
                patcher.reset_patch_telemetry()
                valid_humans = bytes(self._build_valid_planner_humans(sp_layout))
                groups = planner_reader.read_planner_selectors(valid_humans, 0, sp_layout, b"\x00", "direct.fm")
                self.assertEqual(len(groups), 3)
                self.assertEqual(patcher.get_patch_telemetry()["fallbacks"].get("squad_planner"), 1)

                # When orig_exc is already CorruptSaveError and lead is invalid, re-raises orig_exc directly
                planner_start_mode["mode"] = "none"
                with self.assertRaisesRegex(fmsave_mod.CorruptSaveError, "already corrupt"):
                    planner_reader.read_planner_selectors(b"\x00" * 16, 0, sp_layout, b"\x00", "orig.fm")
            finally:
                sys.modules.pop("_fm_layout_patcher_reraises_cov", None)

    def test_register_dynamic_fm27_build_27_1_dedupe_and_missing_registry(self) -> None:
        fake_tree = self._build_synthetic_fmsave_tree()
        layouts_mod = fake_tree["fmsave._layouts"]
        # Add an upstream module that already has a LayoutEntry for a non-KNOWN_BUILDS 27.1 build
        # so duplicate (region, type(layout)) filtering is exercised.
        dup_build = "27.1.9+9999999"
        existing_entry = layouts_mod.LayoutEntry(
            "tactics_man", None, dup_build, layouts_mod.fm27_27_0_0.TACTICS
        )
        m_extra = types.ModuleType("fmsave._layouts.fm27_extra")
        m_extra.BUILD = dup_build  # type: ignore[attr-defined]
        m_extra.KNOWN_BUILDS = ()  # type: ignore[attr-defined]
        m_extra.LAYOUTS = (existing_entry,)  # type: ignore[attr-defined]
        orig_bm = layouts_mod._build_modules
        layouts_mod._build_modules = lambda: (*orig_bm(), m_extra)  # type: ignore[attr-defined]

        with mock.patch.dict(sys.modules, fake_tree, clear=False):
            patcher = _load_module("_fm_layout_patcher_reg_cov", PATCHER_PATH)
            try:
                self.assertTrue(patcher.apply_fmsave_runtime_patches())

                # 27.1 base selection + duplicate (region, type(layout)) filtering
                self.assertTrue(patcher.register_dynamic_fm27_build(dup_build))
                registry = layouts_mod._synthetic_modules_registry
                synth = [m for m in registry if m.BUILD == dup_build]
                self.assertEqual(len(synth), 1)
                # tactics_man entry was already present on m_extra, so it must be filtered out
                self.assertFalse(
                    any(e.region == "tactics_man" for e in synth[0].LAYOUTS)
                )
                # Non-duplicate game_db entry from fm27_27_1_1 base is inherited
                self.assertTrue(any(e.region == "game_db" for e in synth[0].LAYOUTS))

                # Unparseable 27.x build string returns False
                self.assertFalse(patcher.register_dynamic_fm27_build("27.bad"))

                # Missing _synthetic_modules_registry returns False
                layouts_mod._synthetic_modules_registry = None  # type: ignore[attr-defined]
                self.assertFalse(patcher.register_dynamic_fm27_build("27.2.9+1234567"))
            finally:
                sys.modules.pop("_fm_layout_patcher_reg_cov", None)


class TestCliPipelineAndRetryHelpers(_MapperStateMixin):
    def test_extract_fm_save_payload_full_sync_fast_sync_and_callback_warnings(self) -> None:
        stage_names = [
            "step_open",
            "step_players",
            "step_3_1_finances",
            "step_3_2_staff",
            "step_3_3_tactics_and_mentoring",
            "step_3_3_injuries",
            "step_3_3_facilities",
            "step_3_3_competition_rules",
            "step_3_3_transfer_windows",
            "step_3_3_secondary_ops",
            "step_4_2_player_match_stats",
            "step_4_4_contracts_and_suspensions",
            "step_3_4_market_scan_and_release_gamedb",
            "step_fixtures",
            "step_league_table",
            "step_team_match_stats",
            "step_4_1_season_stats",
            "step_4_3_season_history",
        ]

        # 1. Full sync with progress & checkpoint callbacks
        calls: list[tuple[str, tuple[Any, ...], dict[str, Any]]] = []
        progress_events: list[tuple[str, str]] = []
        checkpoint_events: list[tuple[str, Any]] = []

        def _make_stub(name: str) -> Any:
            def _stub(*args: Any, **kwargs: Any) -> str:
                calls.append((name, args, kwargs))
                return "{}"

            return _stub

        patches = [mock.patch.object(mapper, name, side_effect=_make_stub(name)) for name in stage_names]
        patches.append(mock.patch.object(mapper, "_build_checkpoint_payload_dict", return_value={"stage": "cp"}))
        patches.append(mock.patch.object(mapper, "_finalize_payload_dict", return_value={"ok": "full"}))

        with contextlib.ExitStack() as stack:
            for p in patches:
                stack.enter_context(p)
            result = mapper.extract_fm_save_payload(
                "/tmp/save.fm",
                preferred_club_hint="Zelzate",
                progress_cb=lambda s, l: progress_events.append((s, l)),
                import_scope="club_and_division",
                fast_sync=False,
                checkpoint_cb=lambda s, p: checkpoint_events.append((s, p)),
                layout_base="27.1",
            )

        self.assertEqual(result, {"ok": "full"})
        called_names = [c[0] for c in calls]
        self.assertEqual(called_names, stage_names)
        self.assertEqual(calls[0][2].get("layout_base_override"), "27.1")
        self.assertEqual(checkpoint_events, [("stage_2_club_core", {"stage": "cp"})])
        self.assertGreaterEqual(len(progress_events), 10)

        # 2. Fast sync skips full-only Stage 3 and Stage 4 steps
        calls.clear()
        with contextlib.ExitStack() as stack:
            for name in stage_names:
                stack.enter_context(mock.patch.object(mapper, name, side_effect=_make_stub(name)))
            stack.enter_context(mock.patch.object(mapper, "_finalize_payload_dict", return_value={"ok": "fast"}))
            fast_result = mapper.extract_fm_save_payload("/tmp/save.fm", fast_sync=True)

        self.assertEqual(fast_result, {"ok": "fast"})
        fast_called = [c[0] for c in calls]
        self.assertIn("step_3_4_market_scan_and_release_gamedb", fast_called)
        self.assertNotIn("step_3_3_injuries", fast_called)
        self.assertNotIn("step_team_match_stats", fast_called)
        self.assertNotIn("step_4_1_season_stats", fast_called)
        self.assertNotIn("step_4_3_season_history", fast_called)
        # step_3_4_market_scan_and_release_gamedb received fast_sync=True
        s34_call = [c for c in calls if c[0] == "step_3_4_market_scan_and_release_gamedb"][0]
        self.assertEqual(s34_call[1], (True,))

        # 3. Callback exceptions record warnings without aborting extraction
        mapper._STATE["warnings"] = []
        with contextlib.ExitStack() as stack:
            for name in stage_names:
                stack.enter_context(mock.patch.object(mapper, name, return_value="{}"))
            stack.enter_context(mock.patch.object(mapper, "_build_checkpoint_payload_dict", return_value={"ok": 1}))
            stack.enter_context(mock.patch.object(mapper, "_finalize_payload_dict", return_value={"ok": "warn"}))
            warn_result = mapper.extract_fm_save_payload(
                "/tmp/save.fm",
                fast_sync=True,
                progress_cb=mock.MagicMock(side_effect=RuntimeError("cb boom")),
                checkpoint_cb=mock.MagicMock(side_effect=ValueError("cp boom")),
            )

        self.assertEqual(warn_result, {"ok": "warn"})
        self.assertTrue(any("progress_cb: RuntimeError" in w for w in mapper._STATE["warnings"]))
        self.assertTrue(any("checkpoint_cb: ValueError" in w for w in mapper._STATE["warnings"]))

    def test_layout_compat_penalty_retry_decision_and_winner_selection(self) -> None:
        # Invalid values
        self.assertEqual(mapper._layout_compat_penalty(None), (10**6, 10**6, 0))
        self.assertEqual(mapper._layout_compat_penalty("bad"), (10**6, 10**6, 0))
        self.assertEqual(mapper._layout_compat_penalty({"sections": "not-a-list"}), (10**6, 10**6, 0))

        compat_clean = {
            "isUntestedBuild": True,
            "sections": [
                {"id": "players", "status": "clean"},
                {"id": "staff", "status": "patched"},
                {"id": "league_table", "status": "unavailable"},
                {"id": "tactics_set_piece", "status": "fallback"},
                {"id": "squad_planner", "status": "fallback"},
                {"id": "scouting_budget", "status": "fallback"},
            ],
        }
        self.assertEqual(mapper._layout_compat_penalty(compat_clean), (1, 3, -2))
        # Bounded non-critical (1 unavailable, 3 fallbacks) does NOT justify retry
        self.assertFalse(mapper.should_try_alternate_layout(compat_clean))

        # Non-dict or tested build -> False
        self.assertFalse(mapper.should_try_alternate_layout(None))
        self.assertFalse(mapper.should_try_alternate_layout({"isUntestedBuild": False, "sections": []}))
        # Untested build with non-list sections -> True
        self.assertTrue(mapper.should_try_alternate_layout({"isUntestedBuild": True, "sections": None}))

        # Missing critical section -> True
        compat_missing_critical = {
            "isUntestedBuild": True,
            "sections": [{"id": "players", "status": "unavailable"}],
        }
        self.assertTrue(mapper.should_try_alternate_layout(compat_missing_critical))

        # > 1 non-critical unavailable -> True
        compat_two_unavail = {
            "isUntestedBuild": True,
            "sections": [
                {"id": "league_table", "status": "unavailable"},
                {"id": "captaincy", "status": "unavailable"},
            ],
        }
        self.assertTrue(mapper.should_try_alternate_layout(compat_two_unavail))

        # > 3 fallbacks -> True
        compat_four_fallbacks = {
            "isUntestedBuild": True,
            "sections": [{"id": f"s{i}", "status": "fallback"} for i in range(4)],
        }
        self.assertTrue(mapper.should_try_alternate_layout(compat_four_fallbacks))

        # Winner selection
        self.assertTrue(mapper.choose_better_layout_compat(compat_two_unavail, compat_clean))
        self.assertFalse(mapper.choose_better_layout_compat(compat_clean, compat_clean))
        self.assertFalse(mapper.choose_better_layout_compat(compat_clean, compat_two_unavail))
        self.assertTrue(mapper.choose_better_layout_compat(None, compat_clean))

    def test_promote_file_to_output_replace_exdev_errors_and_stdout(self) -> None:
        with tempfile.TemporaryDirectory(prefix="fm27-promote-") as tmp_dir:
            # 1. Direct os.replace
            src1 = os.path.join(tmp_dir, "src1.json")
            dst1 = os.path.join(tmp_dir, "dst1.json")
            with open(src1, "w", encoding="utf-8") as fh:
                fh.write('{"a":1}')
            mapper._promote_file_to_output(src1, dst1)
            self.assertFalse(os.path.exists(src1))
            with open(dst1, "r", encoding="utf-8") as fh:
                self.assertEqual(fh.read(), '{"a":1}')

            # 2. EXDEV fallback copies to .tmp, atomically replaces dst, and unlinks src
            src2 = os.path.join(tmp_dir, "src2.json")
            dst2 = os.path.join(tmp_dir, "dst2.json")
            with open(src2, "w", encoding="utf-8") as fh:
                fh.write('{"exdev":true}')
            real_replace = os.replace
            replace_calls = {"n": 0}

            def _exdev_once(s: str, d: str) -> None:
                replace_calls["n"] += 1
                if replace_calls["n"] == 1:
                    raise OSError(errno.EXDEV, "Cross-device link")
                real_replace(s, d)

            with mock.patch.object(os, "replace", side_effect=_exdev_once):
                mapper._promote_file_to_output(src2, dst2)
            self.assertFalse(os.path.exists(src2))
            self.assertFalse(os.path.exists(f"{dst2}.tmp"))
            with open(dst2, "r", encoding="utf-8") as fh:
                self.assertEqual(fh.read(), '{"exdev":true}')

            # 3. Non-EXDEV OSError re-raises immediately
            with mock.patch.object(os, "replace", side_effect=OSError(errno.EACCES, "denied")):
                with self.assertRaises(OSError) as cm:
                    mapper._promote_file_to_output(dst2, os.path.join(tmp_dir, "nope.json"))
                self.assertEqual(cm.exception.errno, errno.EACCES)

            # 4. EXDEV copy error cleans up .tmp and re-raises
            dst4 = os.path.join(tmp_dir, "dst4.json")
            with (
                mock.patch.object(os, "replace", side_effect=OSError(errno.EXDEV, "Cross-device")),
                mock.patch("shutil.copyfile", side_effect=OSError(errno.ENOSPC, "no space")),
            ):
                with self.assertRaises(OSError) as cm:
                    mapper._promote_file_to_output(dst2, dst4)
                self.assertEqual(cm.exception.errno, errno.ENOSPC)
                self.assertFalse(os.path.exists(f"{dst4}.tmp"))

            # 5. Empty output_file streams bytes to sys.stdout.buffer
            fake_buf = io.BytesIO()
            fake_stdout = types.SimpleNamespace(buffer=fake_buf)
            with mock.patch.object(sys, "stdout", fake_stdout):
                mapper._promote_file_to_output(dst2, "")
            self.assertEqual(fake_buf.getvalue(), b'{"exdev":true}')

    def test_run_layout_attempt_streaming_filtering_and_cleanup(self) -> None:
        captured_cmds: list[list[str]] = []

        class _FakeProc:
            def __init__(self, lines: list[str], rc: int = 0, *, raise_mid: bool = False) -> None:
                self._lines = lines
                self._rc = rc
                self._raise_mid = raise_mid
                self._terminated = False
                self._killed = False
                self._running = True
                self.stderr = self._iter_lines()

            def _iter_lines(self) -> Any:
                for line in self._lines:
                    if self._raise_mid and "BOOM" in line:
                        raise RuntimeError("stream interrupted")
                    yield line

            def wait(self, timeout: Any = None) -> int:
                if self._raise_mid and self._terminated and not self._killed:
                    raise subprocess.TimeoutExpired("cmd", timeout or 5)
                self._running = False
                return self._rc

            def poll(self) -> int | None:
                return None if self._running else self._rc

            def terminate(self) -> None:
                self._terminated = True

            def kill(self) -> None:
                self._killed = True

        # 1. relay_checkpoints=False filters CHECKPOINT: lines but streams PROGRESS: lines
        proc1 = _FakeProc(["PROGRESS: step 1\n", "CHECKPOINT: stage_2_club_core\n", "PROGRESS: done\n"], rc=0)

        def _fake_popen(cmd: list[str], **_kw: Any) -> Any:
            captured_cmds.append(cmd)
            return proc1

        err_buf = io.StringIO()
        with (
            mock.patch("subprocess.Popen", side_effect=_fake_popen),
            mock.patch.object(sys, "stderr", err_buf),
        ):
            rc = mapper._run_layout_attempt(
                ["python3", "mapper.py", "--file", "a.fm"],
                "27.1",
                "/tmp/out.json",
                "/tmp/compat.json",
                checkpoint_file="/tmp/cp.json",
                relay_checkpoints=False,
            )
        self.assertEqual(rc, 0)
        self.assertIn("--layout-base", captured_cmds[0])
        self.assertIn("27.1", captured_cmds[0])
        self.assertIn("--checkpoint-file", captured_cmds[0])
        self.assertIn("PROGRESS: step 1\n", err_buf.getvalue())
        self.assertNotIn("CHECKPOINT:", err_buf.getvalue())

        # 2. relay_checkpoints=True relays CHECKPOINT: lines
        proc2 = _FakeProc(["CHECKPOINT: stage_2_club_core\n"], rc=0)
        err_buf2 = io.StringIO()
        with (
            mock.patch("subprocess.Popen", return_value=proc2),
            mock.patch.object(sys, "stderr", err_buf2),
        ):
            rc2 = mapper._run_layout_attempt(["python3", "mapper.py"], None, "/tmp/o.json", "/tmp/c.json")
        self.assertEqual(rc2, 0)
        self.assertIn("CHECKPOINT: stage_2_club_core\n", err_buf2.getvalue())

        # 3. Interrupted stream triggers terminate() and kill() fallback in finally
        proc3 = _FakeProc(["BOOM\n"], rc=1, raise_mid=True)
        with mock.patch("subprocess.Popen", return_value=proc3):
            with self.assertRaisesRegex(RuntimeError, "stream interrupted"):
                mapper._run_layout_attempt(["python3", "mapper.py"], "27.0", "/tmp/o.json", "/tmp/c.json")
        self.assertTrue(proc3._terminated)
        self.assertTrue(proc3._killed)

    def test_read_compat_file_and_copy_stage_checkpoints(self) -> None:
        with tempfile.TemporaryDirectory(prefix="fm27-cp-") as tmp_dir:
            good_compat = os.path.join(tmp_dir, "compat.json")
            with open(good_compat, "w", encoding="utf-8") as fh:
                json.dump({"layoutBase": "27.1"}, fh)
            self.assertEqual(mapper._read_compat_file(good_compat), {"layoutBase": "27.1"})

            list_compat = os.path.join(tmp_dir, "list.json")
            with open(list_compat, "w", encoding="utf-8") as fh:
                json.dump([1, 2, 3], fh)
            self.assertIsNone(mapper._read_compat_file(list_compat))

            bad_compat = os.path.join(tmp_dir, "bad.json")
            with open(bad_compat, "w", encoding="utf-8") as fh:
                fh.write("{not-json")
            self.assertIsNone(mapper._read_compat_file(bad_compat))
            self.assertIsNone(mapper._read_compat_file(os.path.join(tmp_dir, "missing.json")))

            # _copy_stage_checkpoints copies matching stage files and ignores unrelated files
            src_dir = os.path.join(tmp_dir, "src")
            dst_dir = os.path.join(tmp_dir, "dst")
            os.makedirs(src_dir)
            os.makedirs(dst_dir)
            with open(os.path.join(src_dir, "attempt-2-cp-stage_2_club_core.json"), "w", encoding="utf-8") as fh:
                fh.write('{"stage":2}')
            with open(os.path.join(src_dir, "attempt-2-cp-ignore.txt"), "w", encoding="utf-8") as fh:
                fh.write("ignored")
            with open(os.path.join(src_dir, "other-stage_2_club_core.json"), "w", encoding="utf-8") as fh:
                fh.write("other")

            stages = mapper._copy_stage_checkpoints(
                os.path.join(src_dir, "attempt-2-cp.json"),
                os.path.join(dst_dir, "final-cp.json"),
            )
            self.assertEqual(stages, ["stage_2_club_core"])
            copied_path = os.path.join(dst_dir, "final-cp-stage_2_club_core.json")
            self.assertTrue(os.path.exists(copied_path))
            with open(copied_path, "r", encoding="utf-8") as fh:
                self.assertEqual(fh.read(), '{"stage":2}')

            # Missing source directory returns [] cleanly
            self.assertEqual(
                mapper._copy_stage_checkpoints(
                    os.path.join(tmp_dir, "does-not-exist", "cp.json"),
                    os.path.join(dst_dir, "final-cp.json"),
                ),
                [],
            )


class TestAutoTryAndCliModes(_MapperStateMixin):
    def _make_parsed_args(self, save_file: str, **overrides: Any) -> types.SimpleNamespace:
        defaults: dict[str, Any] = {
            "file": save_file,
            "scope": "managed_club_only",
            "fast_sync": "0",
            "club_hint": "Zelzate",
            "layout_base": None,
            "auto_try_layout": True,
            "compat_out": "",
            "filename": "save.fm",
            "checkpoint_file": "",
            "output_file": "",
        }
        defaults.update(overrides)
        return types.SimpleNamespace(**defaults)

    def test_auto_try_iteration_failed_retry_winner_selection_and_checkpoint_promotion(self) -> None:
        with tempfile.TemporaryDirectory(prefix="fm27-autotry-") as tmp_dir:
            save_file = os.path.join(tmp_dir, "save.fm")
            out_file = os.path.join(tmp_dir, "final.json")
            cp_file = os.path.join(tmp_dir, "cp.json")
            custom_tmp = os.path.join(tmp_dir, "custom-auto")
            with open(save_file, "wb") as fh:
                fh.write(b"FM")

            first_payload = {
                "meta": {
                    "patchCompatibility": {
                        "isUntestedBuild": True,
                        "layoutBase": "27.2",
                        "sections": [{"id": "players", "status": "unavailable"}],
                    }
                },
                "source": "first-27.2",
            }
            winning_compat = {
                "isUntestedBuild": True,
                "layoutBase": "27.0",
                "sections": [{"id": "players", "status": "clean"}],
            }

            attempted_bases: list[str] = []

            def _fake_attempt(
                base_cmd: list[str],
                layout_base: str | None,
                output_path: str,
                compat_path: str,
                checkpoint_file: str | None = None,
                relay_checkpoints: bool = True,
            ) -> int:
                assert layout_base is not None
                attempted_bases.append(layout_base)
                self.assertIn("--club-hint", base_cmd)
                self.assertFalse(relay_checkpoints)
                if layout_base == "27.1":
                    return 1  # simulate failed retry
                # 27.0 succeeds with clean compat and writes a stage checkpoint
                with open(output_path, "w", encoding="utf-8") as fh:
                    json.dump({"source": "alt-27.0"}, fh)
                with open(compat_path, "w", encoding="utf-8") as fh:
                    json.dump(winning_compat, fh)
                assert checkpoint_file is not None
                base_cp = checkpoint_file[:-5]
                with open(f"{base_cp}-stage_2_club_core.json", "w", encoding="utf-8") as fh:
                    json.dump({"stage": 2, "source": "alt-27.0"}, fh)
                return 0

            err_buf = io.StringIO()
            parsed = self._make_parsed_args(save_file, checkpoint_file=cp_file, output_file=out_file)
            with (
                mock.patch.dict(os.environ, {"FM27_AUTO_TRY_TEMP_DIR": custom_tmp}),
                mock.patch.object(mapper, "_execute_in_process_cli_decode", return_value=first_payload),
                mock.patch.object(mapper, "_run_layout_attempt", side_effect=_fake_attempt),
                mock.patch.object(sys, "stderr", err_buf),
            ):
                rc = mapper._run_auto_try_layout_cli(parsed, "managed_club_only", False, "save.fm", cp_file, out_file)

            self.assertEqual(rc, 0)
            self.assertEqual(attempted_bases, ["27.1", "27.0"])
            self.assertFalse(os.path.exists(custom_tmp))
            with open(out_file, "r", encoding="utf-8") as fh:
                self.assertEqual(json.load(fh)["source"], "alt-27.0")
            self.assertTrue(os.path.exists(os.path.join(tmp_dir, "cp-stage_2_club_core.json")))
            stderr_txt = err_buf.getvalue()
            self.assertIn("Alternate 27.1 layout attempt failed; kept 27.2 base", stderr_txt)
            self.assertIn("CHECKPOINT: stage_2_club_core", stderr_txt)
            self.assertIn("Auto-tried 27.2, 27.0 layouts; kept 27.0 base", stderr_txt)

    def test_auto_try_early_break_when_first_alternate_is_clean(self) -> None:
        with tempfile.TemporaryDirectory(prefix="fm27-autotry-early-") as tmp_dir:
            save_file = os.path.join(tmp_dir, "save.fm")
            out_file = os.path.join(tmp_dir, "final.json")
            first_payload = {
                "meta": {
                    "patchCompatibility": {
                        "isUntestedBuild": True,
                        "layoutBase": "27.2",
                        "sections": [{"id": "players", "status": "unavailable"}],
                    }
                }
            }
            clean_compat = {
                "isUntestedBuild": True,
                "layoutBase": "27.1",
                "sections": [{"id": "players", "status": "clean"}],
            }
            attempted: list[str] = []

            def _fake_attempt(_cmd: Any, base: str | None, out_p: str, compat_p: str, **_kw: Any) -> int:
                assert base is not None
                attempted.append(base)
                with open(out_p, "w", encoding="utf-8") as fh:
                    json.dump({"winner": base}, fh)
                with open(compat_p, "w", encoding="utf-8") as fh:
                    json.dump(clean_compat, fh)
                return 0

            parsed = self._make_parsed_args(save_file, output_file=out_file)
            with (
                mock.patch.object(mapper, "_execute_in_process_cli_decode", return_value=first_payload),
                mock.patch.object(mapper, "_run_layout_attempt", side_effect=_fake_attempt),
                mock.patch.object(sys, "stderr", io.StringIO()),
            ):
                rc = mapper._run_auto_try_layout_cli(parsed, "managed_club_only", False, "save.fm", "", out_file)

            self.assertEqual(rc, 0)
            self.assertEqual(attempted, ["27.1"])
            with open(out_file, "r", encoding="utf-8") as fh:
                self.assertEqual(json.load(fh)["winner"], "27.1")

    def test_auto_try_first_budget_check_and_second_timeout_check(self) -> None:
        with tempfile.TemporaryDirectory(prefix="fm27-autotry-budget-") as tmp_dir:
            save_file = os.path.join(tmp_dir, "save.fm")
            out_file = os.path.join(tmp_dir, "final.json")
            untested_payload = {
                "meta": {
                    "patchCompatibility": {
                        "isUntestedBuild": True,
                        "layoutBase": "27.2",
                        "sections": [{"id": "players", "status": "unavailable"}],
                    }
                },
                "source": "first",
            }
            parsed = self._make_parsed_args(save_file, output_file=out_file)

            # 1. First attempt exceeds AUTO_TRY_MAX_FIRST_ATTEMPT_SEC -> skips retries
            err_buf = io.StringIO()
            t_vals = iter([100.0, 100.0 + mapper.AUTO_TRY_MAX_FIRST_ATTEMPT_SEC + 5.0])
            with (
                mock.patch.object(mapper.time, "monotonic", side_effect=lambda: next(t_vals)),
                mock.patch.object(mapper, "_execute_in_process_cli_decode", return_value=untested_payload),
                mock.patch.object(mapper, "_run_layout_attempt") as attempt_mock,
                mock.patch.object(sys, "stderr", err_buf),
            ):
                rc = mapper._run_auto_try_layout_cli(parsed, "managed_club_only", False, "save.fm", "", out_file)

            self.assertEqual(rc, 0)
            attempt_mock.assert_not_called()
            self.assertIn("First decode used the time budget; kept 27.2 base without a second attempt", err_buf.getvalue())
            with open(out_file, "r", encoding="utf-8") as fh:
                self.assertEqual(json.load(fh)["source"], "first")

            # 2. Second timeout check: first attempt under budget, loop elapsed >= 2 * budget -> breaks
            out_file2 = os.path.join(tmp_dir, "final2.json")
            t_vals2 = iter([100.0, 150.0, 100.0 + mapper.AUTO_TRY_MAX_FIRST_ATTEMPT_SEC * 2 + 1.0])
            with (
                mock.patch.object(mapper.time, "monotonic", side_effect=lambda: next(t_vals2)),
                mock.patch.object(mapper, "_execute_in_process_cli_decode", return_value=untested_payload),
                mock.patch.object(mapper, "_run_layout_attempt") as attempt_mock2,
                mock.patch.object(sys, "stderr", io.StringIO()),
            ):
                rc2 = mapper._run_auto_try_layout_cli(parsed, "managed_club_only", False, "save.fm", "", out_file2)

            self.assertEqual(rc2, 0)
            attempt_mock2.assert_not_called()
            with open(out_file2, "r", encoding="utf-8") as fh:
                self.assertEqual(json.load(fh)["source"], "first")

            # 3. _AutoTryTerminated cleans up .tmp output and returns 128 + signum
            out_file3 = os.path.join(tmp_dir, "final3.json")
            tmp_out3 = f"{out_file3}.tmp"
            with open(tmp_out3, "w", encoding="utf-8") as fh:
                fh.write("partial")
            with mock.patch.object(
                mapper, "_execute_in_process_cli_decode", side_effect=mapper._AutoTryTerminated(15)
            ):
                rc3 = mapper._run_auto_try_layout_cli(parsed, "managed_club_only", False, "save.fm", "", out_file3)
            self.assertEqual(rc3, 143)
            self.assertFalse(os.path.exists(tmp_out3))

    def test_run_cli_compat_out_empty_args_and_legacy_positional_mode(self) -> None:
        with tempfile.TemporaryDirectory(prefix="fm27-cli-") as tmp_dir:
            save_file = os.path.join(tmp_dir, "save.fm")
            out_file = os.path.join(tmp_dir, "out.json")
            compat_file = os.path.join(tmp_dir, "compat.json")
            with open(save_file, "wb") as fh:
                fh.write(b"FM")

            # 1. --compat-out writes patchCompatibility JSON atomically
            fake_payload = {
                "meta": {
                    "game": "FM27",
                    "build": "27.2.0+2531741",
                    "gameDateDmy": "15/03/2027",
                    "clubName": "KVV Zelzate",
                    "clubUid": 50,
                    "patchCompatibility": {"layoutBase": "27.2", "isUntestedBuild": False, "sections": []},
                },
                "players": [{"uid": 1, "name": "P1", "ca": 120, "pa": 140}],
                "staff": [{"uid": 2}],
                "recruitmentTargets": [{"uid": 3, "ca": 110}],
                "playedMatches": [{"matchId": "m1"}],
                "upcomingFixtures": [{"matchId": "m2"}],
                "leagueStanding": {
                    "competitionName": "Belgian First Amateur",
                    "position": 3,
                    "totalTeams": 16,
                    "points": 52,
                    "played": 26,
                },
                "finances": {"balance": 1_250_000, "wageBudgetWeekly": 45_000},
                "warnings": ["minor_warn"],
            }
            with mock.patch.object(mapper, "extract_fm_save_payload", return_value=json.loads(json.dumps(fake_payload))):
                rc = mapper._run_cli(
                    [
                        "--file",
                        save_file,
                        "--output-file",
                        out_file,
                        "--compat-out",
                        compat_file,
                    ]
                )
            self.assertEqual(rc, 0)
            with open(compat_file, "r", encoding="utf-8") as fh:
                self.assertEqual(json.load(fh)["layoutBase"], "27.2")
            with open(out_file, "r", encoding="utf-8") as fh:
                out_data = json.load(fh)
            self.assertNotIn("ca", out_data["players"][0])
            self.assertNotIn("ca", out_data["recruitmentTargets"][0])

            # 2. Empty arguments print usage to stderr and return 1
            err_buf = io.StringIO()
            with mock.patch.object(sys, "stderr", err_buf):
                rc_empty = mapper._run_cli([])
            self.assertEqual(rc_empty, 1)
            self.assertIn("Usage:", err_buf.getvalue())

            # 3. Legacy positional mode prints summary including league, finances, and warnings
            out_buf = io.StringIO()
            with (
                mock.patch.object(mapper, "extract_fm_save_payload", return_value=fake_payload) as ext_mock,
                mock.patch.object(sys, "stdout", out_buf),
            ):
                rc_pos = mapper._run_cli([save_file, "Zelzate"])
            self.assertEqual(rc_pos, 0)
            ext_mock.assert_called_once()
            # Exercise the progress lambda passed in legacy positional mode
            progress_fn = ext_mock.call_args[0][2]
            with mock.patch.object(sys, "stdout", out_buf):
                progress_fn("Stage 1/4", "Opening...")
            summary_out = out_buf.getvalue()
            self.assertIn("PASS 0 EXTRACTION COMPLETE", summary_out)
            self.assertIn("KVV Zelzate", summary_out)
            self.assertIn("Belgian First Amateur", summary_out)
            self.assertIn("£1,250,000", summary_out)
            self.assertIn("Warnings (1):", summary_out)


class TestR468ForensicsSplitAndChunkedScan(unittest.TestCase):
    def tearDown(self) -> None:
        mapper.step_close()

    def test_stage2_tactics_reads_zero_archive_sections_and_promotes_in_memory_manager_contract(self) -> None:
        """Stage 2 step_3_3_tactics_and_mentoring must not call ctx.section() while still promoting manager contract."""
        opened_sections: list[str] = []

        class _GuardCtx:
            @contextlib.contextmanager
            def section(self, name: str):
                opened_sections.append(name)
                yield b""

        class _MinimalSave:
            _context = _GuardCtx()

            def tactics(self):
                return []

            def mentoring_groups(self):
                return []

        mapper.step_close()
        mapper._STATE.update(
            {
                "save": _MinimalSave(),
                "club_uid": 50,
                "meta": {"managerName": "Bobby Dean", "clubName": "KVV Zelzate"},
                "game_date": date(2027, 3, 15),
                "staff_out": [
                    {
                        "uid": 999,
                        "name": "Bobby Dean",
                        "role": "Manager",
                        "wagePw": 2400,
                        "expires": "30/06/2029",
                        "contractExpiryMonths": 27,
                    }
                ],
                "players_out": [{"uid": 2001, "name": "Sam Peeters"}],
                "governance": {
                    "managerContract": {
                        "available": False,
                        "wagePw": None,
                        "expires": None,
                        "contractExpiryMonths": None,
                    }
                },
            }
        )

        raw_res = mapper.step_3_3_tactics_and_mentoring()
        parsed = json.loads(raw_res)
        self.assertEqual(opened_sections, [])
        self.assertIn("elapsedMs", parsed)
        mc = mapper._STATE["governance"]["managerContract"]
        self.assertTrue(mc["available"])
        self.assertEqual(mc["wagePw"], 2400)
        self.assertEqual(mc["expires"], "30/06/2029")
        self.assertEqual(len(mapper._STATE["stage2_mgr_contract_probes"]), 1)

    def test_stage4_forensics_core_skips_deep_sweep_on_large_humans_and_deep_opt_in_finds_promises(self) -> None:
        """Core Stage 4 scan skips 50-pass squad UID sweep on >1 MB humans; include_deep_forensics=True runs it."""
        chunk_size = mapper._FORENSICS_CHUNK_SIZE
        # Place manager anchor right across the 512 KB chunk boundary and squad UID past 1 MB
        humans_buf = bytearray(1_200_000)
        anchor = b"Bobby Dean"
        anchor_off = chunk_size - 4  # straddles chunk boundary
        humans_buf[anchor_off : anchor_off + len(anchor)] = anchor
        uid_off = 1_100_000
        struct.pack_into("<I", humans_buf, uid_off, 2001)
        humans_buf[uid_off + 8 : uid_off + 12] = _encode_fm_date(date(2027, 6, 30))
        humans_mv = memoryview(humans_buf)

        class _FakeCtx:
            info = types.SimpleNamespace(
                build="27.2.0+2531741",
                section_schemas={"humans": 24},
            )

            @contextlib.contextmanager
            def section(self, name: str):
                if name == "humans":
                    yield humans_mv
                else:
                    raise KeyError(name)

        class _FakeSave:
            _context = _FakeCtx()

        def _seed_state() -> None:
            mapper.step_close()
            mapper._STATE.update(
                {
                    "save": _FakeSave(),
                    "club_uid": 50,
                    "meta": {"build": "27.2.0+2531741", "managerName": "Bobby Dean", "clubName": "KVV Zelzate"},
                    "game_date": date(2027, 3, 15),
                    "players_out": [{"uid": 2001, "name": "Sam Peeters"}],
                    "squad_uids": {2001},
                    "staff_out": [],
                    "governance": {},
                    "stage2_mgr_contract_probes": [
                        {"source": "staff_out_manager_record", "name": "Bobby Dean", "wagePw": 2400}
                    ],
                }
            )

        # 1. Default core mode: finds boundary-straddling anchor, skips 50-pass squad UID sweep on >1 MB humans
        _seed_state()
        core_res = json.loads(mapper.step_4_5_binary_forensics(include_deep_forensics=False))
        self.assertFalse(core_res["deep"])
        self.assertEqual(core_res["promiseCandidates"], 0)
        self.assertGreaterEqual(core_res["governanceProbes"], 1)
        forensics = mapper._STATE["binary_forensics"]
        self.assertTrue(
            any(p.get("anchorOffset") == anchor_off for p in forensics.get("governanceProbes", [])),
            "Chunked scan must match needles straddling the 512 KB chunk boundary",
        )
        self.assertEqual(len(forensics.get("managerContractProbes", [])), 1)

        # 2. Opt-in deep mode: runs 50-pass squad UID sweep and finds promise candidate past 1 MB
        _seed_state()
        with mock.patch.object(
            mapper,
            "_fmsave_adapter",
            types.SimpleNamespace(decode_fm_date=_decode_fm_date_stub),
        ):
            deep_res = json.loads(mapper.step_4_5_binary_forensics(include_deep_forensics=True))
        self.assertTrue(deep_res["deep"])
        self.assertGreaterEqual(deep_res["promiseCandidates"], 1)
        self.assertTrue(
            any(
                c.get("playerUid") == 2001 and c.get("anchorOffset") == uid_off
                for c in mapper._STATE["binary_forensics"].get("promiseCandidates", [])
            )
        )


if __name__ == "__main__":
    unittest.main()
