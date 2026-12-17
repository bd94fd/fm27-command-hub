"""Duck-typed unit tests for major decoder steps and runtime layout patcher.

Runs cleanly both locally (without the `fmsave` wheel) and in CI (`FM27_REQUIRE_FMSAVE=1`),
and keeps all `fmsave` mocking isolated so `test_fmsave_private_surface.py` always
inspects pristine upstream `fmsave.*` callables.
"""

from __future__ import annotations

import contextlib
import dataclasses
import importlib.util
import json
import os
import struct
import sys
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
        class _ClubTableLayout:
            tail_bytes: int

        @dataclasses.dataclass(frozen=True)
        class _ClubLayouts:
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
        clubs_reader.find_club_layouts = lambda _schema, _build: _ClubLayouts(table=club_table_271)  # type: ignore[attr-defined]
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

                # 5. _patched_find_club_layouts preventive fallback_table
                club_layouts = clubs_reader.find_club_layouts(4000, "27.2.0+2531741")
                self.assertIs(club_layouts.fallback_table, layouts_mod.fm27_27_0_0.CLUB_TABLE)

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


if __name__ == "__main__":
    unittest.main()
