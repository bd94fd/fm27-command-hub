"""Regression tests for R929 Python save-parser and mapper accuracy fixes.

Covers:
1. `extract_club_players_fast`: passes required keyword-only `pindex` and `uid`
   to `PlayerDecoder.decode_person`, catches `CorruptSaveError` on corrupt
   ambiguous records, populates `OMITTED_HISTORY_SELECTORS_CACHE_KEY`, and
   causes `extract_club_season_history_fast` to exclude colliding archive selectors.
2. `extract_club_season_stats_fast`: applies `layout.goalkeeper_xg_offsets`
   (`_keeper_xgp` semantics on FM27 `27.2.1+2536568`) so goalkeeper
   `expected_goals_prevented` matches `fmsave.readers.season_stats.build_season_stats`
   on both non-zero adjusted rows and all-zero (`None`) rows.
3. `step_open` & `_append_club_loan_offers`: uses a dedicated loan offer budget
   so 20+ permanent transfer offers never starve or drop active loan offers in
   `activeTransferOffers`.
"""

from __future__ import annotations

import contextlib
import dataclasses
import datetime
import importlib.util
import json
import os
import struct
import sys
import types
import unittest
from typing import Any
from unittest import mock

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
PUBLIC_DIR = os.path.join(REPO_ROOT, "public")
if PUBLIC_DIR not in sys.path:
    sys.path.insert(0, PUBLIC_DIR)

import fm_fmsave_adapter as adapter


_MAPPER_CACHE: Any = None


def _get_mapper() -> Any:
    global _MAPPER_CACHE
    if _MAPPER_CACHE is not None:
        return _MAPPER_CACHE
    spec = importlib.util.spec_from_file_location(
        "fm_save_mapper_r929", os.path.join(PUBLIC_DIR, "fm-save-mapper.py")
    )
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    try:
        spec.loader.exec_module(mod)
    except ModuleNotFoundError:
        fake_fmsave = types.ModuleType("fmsave")
        fake_fmsave.__version__ = "0.26.2"
        with mock.patch.dict(sys.modules, {"fmsave": fake_fmsave}):
            spec.loader.exec_module(mod)
    _MAPPER_CACHE = mod
    return mod

try:
    import fmsave as _real_fmsave
    from fmsave.readers import season_stats as _real_season_stats

    HAS_REAL_FMSAVE = callable(getattr(_real_fmsave, "open", None)) and hasattr(
        _real_fmsave, "__file__"
    )
except Exception:
    _real_fmsave = None  # type: ignore[assignment]
    _real_season_stats = None  # type: ignore[assignment]
    HAS_REAL_FMSAVE = False


def _patch_fmsave_modules(stubs: dict[str, types.ModuleType]) -> Any:
    root = types.ModuleType("fmsave")
    root.__path__ = []  # type: ignore[attr-defined]
    readers = types.ModuleType("fmsave.readers")
    readers.__path__ = []  # type: ignore[attr-defined]
    models = types.ModuleType("fmsave.models")
    models.__path__ = []  # type: ignore[attr-defined]
    full: dict[str, Any] = {
        "fmsave": root,
        "fmsave.readers": readers,
        "fmsave.models": models,
    }
    full.update(stubs)
    return mock.patch.dict(sys.modules, full)


class TestR929AmbiguousOmittedHistorySelectors(unittest.TestCase):
    """Issue 1: ambiguous records must populate OMITTED_HISTORY_SELECTORS_CACHE_KEY."""

    def _run_extract_club_players_with_decoder(
        self,
        decoder_cls: type[Any],
        *,
        ambiguous_positions: frozenset[int],
        corrupt_exc_cls: type[BaseException] | None = None,
    ) -> tuple[Any, dict[str, Any], dict[str, Any]]:
        buf = bytearray(420)
        # Pos 0 (off 20): club player (team 101, uid 1001)
        struct.pack_into("<I", buf, 20, 101)
        # Pos 1 (off 100): ambiguous record 1 (pindex 1, uid 9001) -> valid decode
        struct.pack_into("<I", buf, 100, 202)
        # Pos 2 (off 180): ambiguous record 2 (pindex 2, uid 9002) -> corrupt if tested
        struct.pack_into("<I", buf, 180, 202)
        # Pos 3 (off 260): club player 2 (team 101, uid 1002)
        struct.pack_into("<I", buf, 260, 101)

        ci = types.SimpleNamespace(
            team_to_club={101: (50, 0), 202: (99, 0)},
            clubs=(types.SimpleNamespace(uid=50, parent_club_uid=None),),
            record_spans=(),
        )
        pr = types.SimpleNamespace(
            layout=types.SimpleNamespace(team_id_offset=0),
            record_offsets=(20, 100, 180, 260),
            ambiguous_positions=ambiguous_positions,
            pindexes=(10, 11, 12, 13),
            uids=(1001, 9001, 9002, 1002),
            position_by_pindex={10: 0, 13: 3},
        )

        class _Ctx:
            info = types.SimpleNamespace(
                game="FM27",
                game_date=datetime.date(2027, 3, 1),
                section_schemas={"game_db": 4000},
                build="27.2.1+2536568",
                file_name="test.fm",
            )
            competition_names = False

            def __init__(self) -> None:
                self._cache: dict[str, Any] = {}

            @contextlib.contextmanager
            def section(self, _name: str):
                yield bytes(buf)

            def club_index(self) -> Any:
                return ci

            def player_records(self) -> Any:
                return pr

            def name_pools(self) -> Any:
                return types.SimpleNamespace()

            def cached_value(self, key: str) -> Any:
                return self._cache.get(key)

        ctx = _Ctx()
        save = types.SimpleNamespace(_context=ctx)

        mod_fmsave = types.ModuleType("fmsave")
        mod_fmsave.__path__ = []  # type: ignore[attr-defined]
        if corrupt_exc_cls is not None:
            mod_fmsave.CorruptSaveError = corrupt_exc_cls  # type: ignore[attr-defined]

        mod_layouts = types.ModuleType("fmsave._layouts")
        mod_layouts.ContractLayout = type("ContractLayout", (), {})  # type: ignore[attr-defined]
        mod_layouts.PersonBlockLayout = type("PersonBlockLayout", (), {})  # type: ignore[attr-defined]
        mod_layouts.SuspensionLayout = type("SuspensionLayout", (), {})  # type: ignore[attr-defined]
        mod_layouts.find_layout = lambda *_a, **_kw: types.SimpleNamespace(  # type: ignore[attr-defined]
            layout=types.SimpleNamespace(tag=b"", team_id_offset=None, selector_offset=None)
        )

        mod_save = types.ModuleType("fmsave._save")
        mod_save.GAME_DB_SECTION = "game_db"  # type: ignore[attr-defined]
        mod_save.HISTORY_SELECTORS_CACHE_KEY = "hist_sel"  # type: ignore[attr-defined]
        mod_save.OMITTED_HISTORY_SELECTORS_CACHE_KEY = "omitted_hist_sel"  # type: ignore[attr-defined]
        mod_save.PLAYERS_TABLE_CACHE_KEY = "players_table"  # type: ignore[attr-defined]

        @dataclasses.dataclass
        class _Player:
            uid: int
            name: str
            club_uid: int

        mod_models_players = types.ModuleType("fmsave.models.players")
        mod_models_players.Player = _Player  # type: ignore[attr-defined]

        class _Table:
            def __init__(self, rows: tuple[Any, ...], model: Any) -> None:
                self.rows = rows
                self.model = model

        mod_table = types.ModuleType("fmsave.table")
        mod_table.Table = _Table  # type: ignore[attr-defined]

        mod_pscan = types.ModuleType("fmsave.readers.player_scan")
        mod_pscan.window_end = (  # type: ignore[attr-defined]
            lambda rec, pos, length: rec.record_offsets[pos + 1]
            if pos + 1 < len(rec.record_offsets)
            else length
        )

        decoder_instance = decoder_cls(_Player)
        mod_players = types.ModuleType("fmsave.readers.players")
        mod_players.build_player_decoder = lambda *_a, **_kw: decoder_instance  # type: ignore[attr-defined]

        mod_hist = types.ModuleType("fmsave.readers.season_history")
        mod_hist.find_history_layout = lambda *_a: types.SimpleNamespace()  # type: ignore[attr-defined]
        # Map rec_off 20 -> selector 5 (collides with amb_pos 1 at rec_off 100 -> selector 5!),
        # and rec_off 260 -> selector 9 (does not collide).
        selector_by_off = {20: 5, 100: 5, 180: 7, 260: 9}
        mod_hist.history_selector = lambda _db, _lbs, rec_off, *_a: selector_by_off[rec_off]  # type: ignore[attr-defined]

        mod_susp = types.ModuleType("fmsave.readers.suspensions")
        mod_susp.named_entries = lambda by_pos, _name_for: by_pos  # type: ignore[attr-defined]

        mod_staff = types.ModuleType("fmsave.readers.staff")
        mod_staff.find_staff_layouts = lambda *_a: types.SimpleNamespace(staff=None)  # type: ignore[attr-defined]

        stubs = {
            "fmsave": mod_fmsave,
            "fmsave._layouts": mod_layouts,
            "fmsave._save": mod_save,
            "fmsave.models.players": mod_models_players,
            "fmsave.table": mod_table,
            "fmsave.readers.player_scan": mod_pscan,
            "fmsave.readers.players": mod_players,
            "fmsave.readers.season_history": mod_hist,
            "fmsave.readers.suspensions": mod_susp,
            "fmsave.readers.staff": mod_staff,
        }
        state: dict[str, Any] = {}
        with (
            _patch_fmsave_modules(stubs),
            mock.patch.object(adapter, "locate_club_suspensions_fast", return_value={}),
        ):
            res = adapter.extract_club_players_fast(save, 50, state)
        return res, ctx._cache, state

    def test_strict_fmsave_0262_decode_person_populates_omitted_selectors_and_skips_corrupt(
        self,
    ) -> None:
        class _FakeCorruptSaveError(Exception):
            pass

        calls: list[tuple[int, int, int]] = []

        class _StrictDecoder:
            """Matches fmsave 0.26.2 PlayerDecoder.decode_person(*, pindex, uid)."""

            def __init__(self, player_cls: type[Any]) -> None:
                self._player_cls = player_cls
                self.person_decoder = types.SimpleNamespace(last_block_start=0)

            def closing_header(self, *_a: Any, **_kw: Any) -> Any:
                return None

            def decode_person(
                self,
                game_db: bytes,
                record_offset: int,
                record_window_end: int,
                closing_header: Any,
                *,
                pindex: int,
                uid: int,
            ) -> None:
                calls.append((record_offset, pindex, uid))
                if record_offset == 180:
                    raise _FakeCorruptSaveError("corrupt ambiguous record")
                self.person_decoder.last_block_start = record_offset + 4

            def decode(self, _db: bytes, rec_off: int, *_a: Any, **_kw: Any) -> tuple[Any, None]:
                if rec_off == 20:
                    return self._player_cls(uid=1001, name="Colliding Player", club_uid=50), None
                return self._player_cls(uid=1002, name="Clean Player", club_uid=50), None

        res, cache, _state = self._run_extract_club_players_with_decoder(
            _StrictDecoder,
            ambiguous_positions=frozenset({1, 2}),
            corrupt_exc_cls=_FakeCorruptSaveError,
        )
        self.assertIsNotNone(res)
        self.assertEqual(sorted(calls), [(100, 11, 9001), (180, 12, 9002)])
        # Selector 5 (from amb_pos 1) must be recorded; amb_pos 2 raised CorruptSaveError and was skipped cleanly.
        self.assertEqual(cache["omitted_hist_sel"], frozenset({5}))
        self.assertEqual(cache["hist_sel"], {1001: 5, 1002: 9})

    def test_legacy_four_arg_decode_person_still_populates_omitted_selectors(self) -> None:
        calls: list[int] = []

        class _LegacyDecoder:
            def __init__(self, player_cls: type[Any]) -> None:
                self._player_cls = player_cls
                self.person_decoder = types.SimpleNamespace(last_block_start=0)

            def closing_header(self, *_a: Any, **_kw: Any) -> Any:
                return None

            def decode_person(
                self,
                game_db: bytes,
                record_offset: int,
                record_window_end: int,
                closing_header: Any,
            ) -> None:
                calls.append(record_offset)

            def decode(self, _db: bytes, rec_off: int, *_a: Any, **_kw: Any) -> tuple[Any, None]:
                if rec_off == 20:
                    return self._player_cls(uid=1001, name="Colliding Player", club_uid=50), None
                return self._player_cls(uid=1002, name="Clean Player", club_uid=50), None

        res, cache, _state = self._run_extract_club_players_with_decoder(
            _LegacyDecoder,
            ambiguous_positions=frozenset({1}),
        )
        self.assertIsNotNone(res)
        self.assertEqual(calls, [100])
        self.assertEqual(cache["omitted_hist_sel"], frozenset({5}))

    def test_season_history_fast_excludes_colliding_omitted_selectors(self) -> None:
        archive_hdr = b"ARC!"
        # Build one valid 152-byte archive entry at offset 0 (right after header):
        # _METADATA unpacks (team_id, comp, unk, year) at at + 1
        meta_struct = struct.Struct("<IIIH")
        entry_bytes = bytearray(160)
        meta_struct.pack_into(entry_bytes, 1, 101, 1, 0, 2025)
        entry_bytes[31] = 0  # kind_idx = 0 ("league")
        archive_buf = archive_hdr + bytes(entry_bytes)

        mod_save = types.ModuleType("fmsave._save")
        mod_save.ARCHIVE_SECTION = "archive"  # type: ignore[attr-defined]

        mod_models = types.ModuleType("fmsave.models")
        mod_models.SeasonStatsKind = lambda name: name  # type: ignore[attr-defined]

        mod_hist = types.ModuleType("fmsave.readers.season_history")
        mod_hist._ABSENT = -1  # type: ignore[attr-defined]
        mod_hist._METADATA = meta_struct  # type: ignore[attr-defined]
        mod_hist.find_history_layout = lambda _b: types.SimpleNamespace(  # type: ignore[attr-defined]
            archive_header=archive_hdr,
            kind_names=("league",),
        )

        mod_stats = types.ModuleType("fmsave.readers.season_stats")
        mod_stats._club_fields = lambda tid, t2c, cbu: (50, "Test FC", "TFC", 0)  # type: ignore[attr-defined]
        # [starts, subs, _, rated_apps, avg_rat, _, goals, assists]
        mod_stats.decode_season_line = lambda *_a: [20, 2, 0, 22, 7.15, 0, 5, 3]  # type: ignore[attr-defined]
        mod_stats.find_season_stats_layout = lambda _b: types.SimpleNamespace(  # type: ignore[attr-defined]
            line_bytes=155,
            line_marker=b"\x01\x00",
        )

        save = types.SimpleNamespace(
            _container_index=types.SimpleNamespace(sections={"archive": object()}),
            _context=types.SimpleNamespace(info=types.SimpleNamespace(build="27.2.1+2536568")),
        )
        state = {
            "squad_season_players_by_uid": {
                1001: types.SimpleNamespace(uid=1001, name="Colliding Player", goalkeeper=False),
                1002: types.SimpleNamespace(uid=1002, name="Clean Player", goalkeeper=False),
            },
            "squad_history_selectors": {1001: 5, 1002: 9},
            # Populated by extract_club_players_fast from ambiguous record selector 5
            "squad_omitted_history_selectors": frozenset({5}),
            "club_index_refs": ({101: (50, 0)}, {50: types.SimpleNamespace(name="Test FC", short_name="TFC")}),
        }

        with _patch_fmsave_modules(
            {
                "fmsave._save": mod_save,
                "fmsave.models": mod_models,
                "fmsave.readers.season_history": mod_hist,
                "fmsave.readers.season_stats": mod_stats,
            }
        ):
            out = adapter.extract_club_season_history_fast(
                save,
                state,
                normalize_stat_kind=lambda k: str(k),
                aggregate_competitive_season_history=lambda rows: [
                    {"season": r[0], "club": r[1], "apps": r[3] + r[4], "goals": r[5]}
                    for r in rows
                ],
                read_history_index_fn=lambda _ci, _layout, _wanted: ({5: (0,), 9: (0,)}, 20),
                read_section_prefix_fn=lambda _ci, _name, _n: archive_buf,
            )

        self.assertIsNotNone(out)
        assert out is not None
        # Colliding player 1001 (selector 5 in omitted_selectors) MUST be excluded
        self.assertNotIn("1001", out)
        # Non-colliding player 1002 (selector 9) MUST be retained
        self.assertIn("1002", out)
        self.assertEqual(len(out["1002"]), 1)
        self.assertEqual(out["1002"][0]["season"], 2025)


class TestR929GoalkeeperXgPreventedParity(unittest.TestCase):
    """Issue 2: extract_club_season_stats_fast matches build_season_stats GK xGp."""

    @unittest.skipUnless(HAS_REAL_FMSAVE, "requires real fmsave 0.26.2 wheel")
    def test_fm27_27_2_1_goalkeeper_xgp_matches_build_season_stats(self) -> None:
        assert _real_season_stats is not None
        build = "27.2.1+2536568"
        layout = _real_season_stats.find_season_stats_layout(build)
        self.assertIsNotNone(layout.goalkeeper_xg_offsets)
        assert layout.goalkeeper_xg_offsets is not None
        conceded_off, performance_off = layout.goalkeeper_xg_offsets

        field_offsets = {name: (off, code) for name, off, code, _kind in layout.fields}
        line_size = layout.line_bytes
        slot_count = len(layout.slot_kinds)
        overall_slot = layout.slot_kinds.index("overall")

        def _make_line(
            *,
            minutes: int = 0,
            starts: int = 0,
            goals_allowed: int = 0,
            raw_xgp_scaled: int = 0,
            conceded_xg: int = 0,
            performance_xg: int = 0,
            penalties_faced: int = 0,
            penalties_saved: int = 0,
        ) -> bytearray:
            line = bytearray(line_size)
            struct.pack_into(f"<{field_offsets['minutes'][1]}", line, field_offsets["minutes"][0], minutes)
            struct.pack_into(f"<{field_offsets['starts'][1]}", line, field_offsets["starts"][0], starts)
            struct.pack_into(
                f"<{field_offsets['goals_allowed'][1]}",
                line,
                field_offsets["goals_allowed"][0],
                goals_allowed,
            )
            struct.pack_into(
                f"<{field_offsets['expected_goals_prevented'][1]}",
                line,
                field_offsets["expected_goals_prevented"][0],
                raw_xgp_scaled,
            )
            struct.pack_into(
                f"<{field_offsets['tackles_attempted'][1]}",
                line,
                field_offsets["tackles_attempted"][0],
                penalties_faced,
            )
            struct.pack_into(
                f"<{field_offsets['tackles_completed'][1]}",
                line,
                field_offsets["tackles_completed"][0],
                penalties_saved,
            )
            struct.pack_into("<H", line, conceded_off, conceded_xg)
            struct.pack_into("<H", line, performance_off, performance_xg)
            return line

        # Line 0 (GK 1): non-zero performance_xg=325, goals_allowed=2, raw_xgp_scaled=99
        # Expected adjusted xGp = (325 - 100 * 2) / 100 = 1.25 (NOT raw 0.99)
        gk1_line = _make_line(
            minutes=900,
            starts=10,
            goals_allowed=2,
            raw_xgp_scaled=99,
            conceded_xg=300,
            performance_xg=325,
            penalties_faced=3,
            penalties_saved=1,
        )
        # Line 1 (GK 2): all-zero xG row -> expected_goals_prevented must be None (NOT 0.0)
        gk2_line = _make_line(
            minutes=90,
            starts=1,
            goals_allowed=0,
            raw_xgp_scaled=0,
            conceded_xg=0,
            performance_xg=0,
        )
        # Line 2 (GK 3): performance_xg=0, conceded_xg=150, goals_allowed=2 -> -2.0
        gk3_line = _make_line(
            minutes=180,
            starts=2,
            goals_allowed=2,
            raw_xgp_scaled=0,
            conceded_xg=150,
            performance_xg=0,
        )
        # Line 3 (Outfield): unaffected by goalkeeper_xg_offsets
        outfield_line = _make_line(minutes=450, starts=5)

        body = bytes(gk1_line + gk2_line + gk3_line + outfield_line)

        def _own_lines(offset: int) -> tuple[int | None, ...]:
            slots: list[int | None] = [None] * slot_count
            slots[overall_slot] = offset
            return tuple(slots)

        records = (
            _real_season_stats.RawSeasonRecord(key=1, own_lines=_own_lines(0), other_teams=()),
            _real_season_stats.RawSeasonRecord(
                key=2, own_lines=_own_lines(line_size), other_teams=()
            ),
            _real_season_stats.RawSeasonRecord(
                key=3, own_lines=_own_lines(line_size * 2), other_teams=()
            ),
            _real_season_stats.RawSeasonRecord(
                key=4, own_lines=_own_lines(line_size * 3), other_teams=()
            ),
        )
        walk = _real_season_stats.SeasonStatsWalk(records=records)

        players_by_pindex = {
            0: _real_season_stats.SeasonPlayer(uid=101, name="Keeper One", team_id=1001, goalkeeper=True),
            1: _real_season_stats.SeasonPlayer(uid=102, name="Keeper Zero", team_id=1001, goalkeeper=True),
            2: _real_season_stats.SeasonPlayer(uid=103, name="Keeper Neg", team_id=1001, goalkeeper=True),
            3: _real_season_stats.SeasonPlayer(uid=104, name="Outfield One", team_id=1001, goalkeeper=False),
        }
        club = types.SimpleNamespace(uid=50, name="Test FC", short_name="TFC")
        team_to_club = {1001: (50, 0)}
        club_by_uid = {50: club}

        upstream_rows, _stats = _real_season_stats.build_season_stats(
            walk, body, players_by_pindex, team_to_club, club_by_uid, layout
        )

        save = types.SimpleNamespace(
            _container_index=object(),
            _context=types.SimpleNamespace(info=types.SimpleNamespace(build=build)),
        )
        state = {
            "squad_pindex_map": players_by_pindex,
            "club_index_refs": (team_to_club, club_by_uid),
        }
        fast_rows = adapter.extract_club_season_stats_fast(
            save,
            state,
            read_records_fn=lambda _ci, _layout, _wanted: (body, records),
        )
        self.assertIsNotNone(fast_rows)
        assert fast_rows is not None
        self.assertEqual(len(fast_rows), 4)
        self.assertEqual(fast_rows, list(upstream_rows))

        by_uid = {r.player_uid: r for r in fast_rows}
        self.assertAlmostEqual(by_uid[101].expected_goals_prevented, 1.25)
        self.assertEqual(by_uid[101].penalties_faced, 3)
        self.assertEqual(by_uid[101].penalties_saved, 1)
        self.assertIsNone(by_uid[102].expected_goals_prevented)
        self.assertAlmostEqual(by_uid[103].expected_goals_prevented, -2.0)

    def test_goalkeeper_xg_offsets_adjustment_wheel_independent_stub(self) -> None:
        """Exercises goalkeeper_xg_offsets adjustment without requiring the fmsave wheel."""
        body = bytearray(64)
        # Line 0 (offset 0): conceded_xg=200 at +4, performance_xg=325 at +6 -> (325 - 200) / 100 = 1.25
        struct.pack_into("<HH", body, 4, 200, 325)
        # Line 1 (offset 16): all-zero conceded_xg=0 at +20, performance_xg=0 at +22 -> None
        struct.pack_into("<HH", body, 20, 0, 0)

        @dataclasses.dataclass
        class _FakeStatsRow:
            player_uid: int
            player_name: str
            kind: Any
            team_id: int
            club_uid: int | None
            club_name: str | None
            club_short_name: str | None
            team_slot: int | None
            goals: int
            goals_allowed: int
            expected_goals_prevented: float | None
            minutes_since_last_goal: int | None = None
            penalties_faced: int | None = None
            penalties_saved: int | None = None

        class _FakeKind:
            OVERALL = "overall"

            def __new__(cls, val: str) -> str:
                return val

        mod_models = types.ModuleType("fmsave.models")
        mod_models.PlayerSeasonStats = _FakeStatsRow  # type: ignore[attr-defined]
        mod_models.SeasonStatsKind = _FakeKind  # type: ignore[attr-defined]

        # decoded layout: [goals, goals_allowed, expected_goals_prevented, minutes_since_goal]
        line_reader = types.SimpleNamespace(
            struct_object=types.SimpleNamespace(
                unpack_from=lambda _b, off: (0, 2, 0.99, None) if off == 0 else (0, 0, 0.0, None)
            ),
            start_offset=0,
        )
        mod_ss = types.ModuleType("fmsave.readers.season_stats")
        mod_ss._GOALS_POSITION = 0  # type: ignore[attr-defined]
        mod_ss._GOALS_ALLOWED_POSITION = 1  # type: ignore[attr-defined]
        mod_ss._XGP_POSITION = 2  # type: ignore[attr-defined]
        mod_ss._MINUTES_SINCE_GOAL_POSITION = 3  # type: ignore[attr-defined]
        mod_ss._club_fields = lambda _tid, _t2c, _cbu: (50, "Test FC", "TFC", 0)  # type: ignore[attr-defined]
        mod_ss._decode = lambda values, _lr, _rs: list(values)  # type: ignore[attr-defined]
        mod_ss._line_readers = lambda _layout: (line_reader, line_reader)  # type: ignore[attr-defined]
        mod_ss.find_season_stats_layout = lambda _b: types.SimpleNamespace(  # type: ignore[attr-defined]
            slot_kinds=("overall",),
            rating_scale=100,
            goalkeeper_xg_offsets=(4, 6),
            goalkeeper_penalty_counts=False,
        )

        records = (
            types.SimpleNamespace(key=1, own_lines=(0,), other_teams=()),
            types.SimpleNamespace(key=2, own_lines=(16,), other_teams=()),
        )
        save = types.SimpleNamespace(
            _container_index=object(),
            _context=types.SimpleNamespace(info=types.SimpleNamespace(build="27.2.1+2536568")),
        )
        state = {
            "squad_pindex_map": {
                0: types.SimpleNamespace(uid=101, name="GK Active", team_id=1001, goalkeeper=True),
                1: types.SimpleNamespace(uid=102, name="GK Zero", team_id=1001, goalkeeper=True),
            },
            "club_index_refs": ({1001: (50, 0)}, {50: types.SimpleNamespace(name="Test FC", short_name="TFC")}),
        }

        with _patch_fmsave_modules(
            {
                "fmsave.models": mod_models,
                "fmsave.readers.season_stats": mod_ss,
            }
        ):
            rows = adapter.extract_club_season_stats_fast(
                save,
                state,
                read_records_fn=lambda _ci, _layout, _wanted: (bytes(body), records),
            )

        self.assertIsNotNone(rows)
        assert rows is not None
        self.assertEqual(len(rows), 2)
        self.assertAlmostEqual(rows[0].expected_goals_prevented, 1.25)
        self.assertIsNone(rows[1].expected_goals_prevented)


class TestR929TransferAndLoanOfferCaps(unittest.TestCase):
    """Issue 3: 20+ permanent transfer offers must not starve or drop active loan offers."""

    def setUp(self) -> None:
        self.mapper = _get_mapper()
        self.mapper.step_close()

    def tearDown(self) -> None:
        self.mapper.step_close()

    def test_step_open_preserves_loan_offers_with_25_permanent_offers(self) -> None:
        loan_offers_called = 0

        perm_offers = [
            types.SimpleNamespace(
                id=1000 + i,
                player_uid=5000 + i,
                player_name=f"Permanent Target {i}",
                buyer_club_uid=100 if i % 2 == 0 else 200 + i,
                seller_club_uid=200 + i if i % 2 == 0 else 100,
                buyer_club_name=f"Buyer {i}",
                seller_club_name=f"Seller {i}",
                fee=100_000 * (i + 1),
                installment_fees=(),
                appearance_fees=(),
                international_appearance_fees=(),
                next_sale_profit_percent=None,
                status="pending",
                submitted_on=datetime.date(2027, 1, 10),
                transfer_date=None,
            )
            for i in range(25)
        ]
        # Add an unrelated permanent offer to confirm filtering still applies
        perm_offers.insert(
            0,
            types.SimpleNamespace(
                id=9999,
                player_uid=9999,
                player_name="Other Club Player",
                buyer_club_uid=777,
                seller_club_uid=888,
                buyer_club_name="Other A",
                seller_club_name="Other B",
                fee=50_000,
                installment_fees=(),
                appearance_fees=(),
                international_appearance_fees=(),
                next_sale_profit_percent=None,
                status="pending",
                submitted_on=None,
                transfer_date=None,
            ),
        )

        def _loan_offers() -> list[Any]:
            nonlocal loan_offers_called
            loan_offers_called += 1
            return [
                types.SimpleNamespace(
                    id=2001,
                    player_uid=8001,
                    player_name="Loan In Kid",
                    borrower_club_uid=100,
                    lender_club_uid=300,
                    lender_club_name="Parent FC",
                    borrower_club_name="KVV Zelzate",
                    status="pending",
                    playing_monthly_fee=5_000,
                    unused_monthly_fee=10_000,
                    playing_wage_percent=60,
                    unused_wage_percent=100,
                ),
                types.SimpleNamespace(
                    id=2002,
                    player_uid=8002,
                    player_name="Loan Out Youth",
                    borrower_club_uid=400,
                    lender_club_uid=100,
                    lender_club_name="KVV Zelzate",
                    borrower_club_name="Partner FC",
                    status="accepted",
                    playing_monthly_fee=2_000,
                    unused_monthly_fee=4_000,
                    playing_wage_percent=50,
                    unused_wage_percent=80,
                ),
                types.SimpleNamespace(
                    id=2003,
                    player_uid=8003,
                    player_name="Unrelated Loan",
                    borrower_club_uid=555,
                    lender_club_uid=666,
                    lender_club_name="Unrelated A",
                    borrower_club_name="Unrelated B",
                    status="pending",
                    playing_monthly_fee=0,
                    unused_monthly_fee=0,
                    playing_wage_percent=100,
                    unused_wage_percent=100,
                ),
            ]

        fake_save = types.SimpleNamespace(
            info=types.SimpleNamespace(
                game="FM27",
                build="27.2.1+2536568",
                known_build=True,
                save_name="loan_cap_test.fm",
                game_date=datetime.date(2027, 1, 15),
            ),
            managed_clubs=lambda: [
                types.SimpleNamespace(
                    club_uid=100,
                    club_name="KVV Zelzate",
                    manager_name="Test Manager",
                    manager_uid=1,
                )
            ],
            clubs=lambda: [
                types.SimpleNamespace(
                    uid=100,
                    name="KVV Zelzate",
                    nation_id=1,
                    fa_nation_id=1,
                    teams=[types.SimpleNamespace(team_id=1001, slot=0, is_affiliate=False)],
                )
            ],
            transfer_offers=lambda: perm_offers,
            loan_offers=_loan_offers,
        )

        with mock.patch.object(self.mapper, "_open_save_non_strict", return_value=fake_save):
            summary = json.loads(self.mapper.step_open("/tmp/fake.fm"))

        self.assertEqual(summary["clubName"], "KVV Zelzate")
        self.assertEqual(loan_offers_called, 1, "save.loan_offers() must be called even with 20+ permanent offers")

        offers = self.mapper._STATE["active_transfer_offers"]
        perm_out = [o for o in offers if not o.get("isLoan")]
        loan_out = [o for o in offers if o.get("isLoan")]
        self.assertEqual(len(perm_out), 20)
        self.assertEqual(len(loan_out), 2)
        self.assertEqual([o["playerName"] for o in loan_out], ["Loan In Kid", "Loan Out Youth"])
        self.assertEqual(loan_out[0]["direction"], "incoming")
        self.assertEqual(loan_out[0]["playingWagePercent"], 60)
        self.assertEqual(loan_out[1]["direction"], "outgoing")
        self.assertEqual(loan_out[1]["unusedWagePercent"], 80)

        payload = self.mapper._build_current_payload()
        self.assertEqual(len(payload["activeTransferOffers"]), 22)
        payload_loans = [o for o in payload["activeTransferOffers"] if o.get("isLoan")]
        self.assertEqual(len(payload_loans), 2)

    def test_append_club_loan_offers_respects_dedicated_cap(self) -> None:
        existing_perm = [{"id": i, "isLoan": False} for i in range(20)]
        fake_loans = [
            types.SimpleNamespace(
                id=3000 + i,
                player_uid=9000 + i,
                player_name=f"Loan Player {i}",
                borrower_club_uid=100,
                lender_club_uid=200 + i,
                lender_club_name=f"Club {i}",
                status="pending",
                playing_monthly_fee=1000,
                unused_monthly_fee=2000,
                playing_wage_percent=50,
                unused_wage_percent=100,
            )
            for i in range(25)
        ]
        save = types.SimpleNamespace(loan_offers=lambda: fake_loans)
        result = self.mapper._append_club_loan_offers(save, 100, list(existing_perm))
        self.assertEqual(len(result), 40)
        self.assertEqual(sum(1 for o in result if o.get("isLoan")), 20)


if __name__ == "__main__":
    unittest.main()
