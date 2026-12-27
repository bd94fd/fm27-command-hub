"""Deterministic, wheel-independent unit tests for 8 uncovered fast extractors
and index readers in `public/fm_fmsave_adapter.py` (Roadmap: R584).

Covers:
1. `iter_division_players_fast`
2. `extract_club_finances_fast`
3. `prefetch_fixture_gamedb_indexes`
4. `read_season_stats_records_for_keys`
5. `extract_club_season_stats_fast`
6. `read_section_prefix`
7. `read_history_index_for_selectors`
8. `extract_club_season_history_fast`

All `fmsave` / `fmsave.*` stubs are strictly scoped inside `_patch_fmsave_modules(...)`
so wheel-backed CI contract tests (`FM27_REQUIRE_FMSAVE=1`) never observe leaked stubs.
"""

from __future__ import annotations

import contextlib
import dataclasses
import datetime
import enum
import importlib.util
import io
import os
import struct
import sys
import types
import unittest
from typing import Any
from unittest import mock

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
ADAPTER_PATH = os.path.join(REPO_ROOT, "public", "fm_fmsave_adapter.py")


def _load_adapter() -> types.ModuleType:
    spec = importlib.util.spec_from_file_location("_fm_fmsave_adapter_r584_test", ADAPTER_PATH)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


adapter = _load_adapter()


@contextlib.contextmanager
def _patch_fmsave_modules(stubs: dict[str, types.ModuleType]) -> Any:
    """Temporarily replace all `fmsave` / `fmsave.*` keys in `sys.modules`."""
    saved = {
        name: mod
        for name, mod in list(sys.modules.items())
        if name == "fmsave" or name.startswith("fmsave.")
    }
    for name in saved:
        sys.modules.pop(name, None)
    sys.modules.update(stubs)
    try:
        yield
    finally:
        for name in list(sys.modules):
            if name == "fmsave" or name.startswith("fmsave."):
                sys.modules.pop(name, None)
        sys.modules.update(saved)


def _make_stub_packages(*extra_packages: str) -> dict[str, types.ModuleType]:
    """Create closed stub package modules (`__path__ = []`) for `fmsave` and subpackages."""
    mods: dict[str, types.ModuleType] = {}
    for name in ("fmsave", "fmsave.models", "fmsave.readers", *extra_packages):
        mod = types.ModuleType(name)
        mod.__path__ = []  # type: ignore[attr-defined]
        mods[name] = mod
    mods["fmsave"].models = mods["fmsave.models"]  # type: ignore[attr-defined]
    mods["fmsave"].readers = mods["fmsave.readers"]  # type: ignore[attr-defined]
    return mods


@contextlib.contextmanager
def _section_cm(data: bytes) -> Any:
    yield data


def _stub_window_end(player_records: Any, pos: int, db_len: int) -> int:
    offsets = player_records.record_offsets
    return offsets[pos + 1] if pos + 1 < len(offsets) else db_len


class TestIterDivisionPlayersFast(unittest.TestCase):
    def _build_stubs(self) -> tuple[dict[str, types.ModuleType], list[dict[str, Any]]]:
        stubs = _make_stub_packages()
        decode_calls: list[dict[str, Any]] = []

        layouts_mod = types.ModuleType("fmsave._layouts")
        layouts_mod.ContractLayout = type("ContractLayout", (), {})  # type: ignore[attr-defined]
        layouts_mod.PersonBlockLayout = type("PersonBlockLayout", (), {})  # type: ignore[attr-defined]
        layouts_mod.find_layout = lambda cls, _sec, _schema, _build: types.SimpleNamespace(  # type: ignore[attr-defined]
            layout=f"layout:{cls.__name__}"
        )
        stubs["fmsave._layouts"] = layouts_mod

        save_mod = types.ModuleType("fmsave._save")
        save_mod.GAME_DB_SECTION = "game_db"  # type: ignore[attr-defined]
        stubs["fmsave._save"] = save_mod

        pscan_mod = types.ModuleType("fmsave.readers.player_scan")
        pscan_mod.window_end = _stub_window_end  # type: ignore[attr-defined]
        stubs["fmsave.readers.player_scan"] = pscan_mod

        class _Decoder:
            def decode(
                self,
                game_db: bytes,
                off: int,
                win_end: int,
                *,
                is_last_record: bool,
                next_record_ambiguous: bool,
                suspension_entries: tuple[Any, ...],
            ) -> tuple[Any, Any]:
                tid = struct.unpack_from("<I", game_db, off)[0]
                decode_calls.append(
                    {
                        "off": off,
                        "win_end": win_end,
                        "team_id": tid,
                        "is_last_record": is_last_record,
                        "next_record_ambiguous": next_record_ambiguous,
                        "suspension_entries": suspension_entries,
                    }
                )
                return types.SimpleNamespace(uid=1000 + off, team_id=tid), None

        players_mod = types.ModuleType("fmsave.readers.players")
        players_mod.build_player_decoder = lambda *_a, **_kw: _Decoder()  # type: ignore[attr-defined]
        stubs["fmsave.readers.players"] = players_mod
        return stubs, decode_calls

    def _build_save(
        self,
        *,
        game_date: datetime.date | None = datetime.date(2026, 9, 1),
        team_to_club: dict[int, tuple[int, ...]] | None = None,
        team_ids_in_db: tuple[int, ...] = (10, 20, 30, 10),
        ambiguous_positions: set[int] | None = None,
    ) -> Any:
        # Each record is 16 bytes, with team_id at offset 0.
        buf = b"".join(struct.pack("<I", tid) + b"\x00" * 12 for tid in team_ids_in_db)
        offsets = tuple(i * 16 for i in range(len(team_ids_in_db)))
        pr = types.SimpleNamespace(
            layout=types.SimpleNamespace(team_id_offset=0),
            record_offsets=offsets,
            ambiguous_positions=ambiguous_positions if ambiguous_positions is not None else {1},
        )
        ci = types.SimpleNamespace(
            team_to_club=team_to_club
            if team_to_club is not None
            else {10: (100, "Club A"), 20: (200, "Club B"), 30: (300, "Other")},
        )
        info = types.SimpleNamespace(
            game_date=game_date,
            section_schemas={"game_db": 4000},
            build="27.2.0",
            file_name="test.fm",
        )
        ctx = types.SimpleNamespace(
            info=info,
            section=lambda _sec: _section_cm(buf),
            club_index=lambda: ci,
            player_records=lambda: pr,
            name_pools=lambda: types.SimpleNamespace(),
        )
        return types.SimpleNamespace(_context=ctx)

    def test_guards_missing_context_empty_clubs_missing_date_and_empty_teams(self) -> None:
        self.assertIsNone(adapter.iter_division_players_fast(types.SimpleNamespace(), {100}))
        save = self._build_save()
        self.assertIsNone(adapter.iter_division_players_fast(save, set()))

        stubs, _ = self._build_stubs()
        with _patch_fmsave_modules(stubs):
            save_no_date = self._build_save(game_date=None)
            self.assertIsNone(adapter.iter_division_players_fast(save_no_date, {100}))

            save_no_match = self._build_save(team_to_club={99: (999, "Unrelated")})
            self.assertIsNone(adapter.iter_division_players_fast(save_no_match, {100}))

    def test_filters_teams_skips_ambiguous_and_passes_record_flags(self) -> None:
        stubs, decode_calls = self._build_stubs()
        # pos 0: team 10 (target), pos 1: team 20 (ambiguous -> skipped),
        # pos 2: team 30 (not in target_clubs -> skipped), pos 3: team 10 (target, last)
        save = self._build_save(
            team_ids_in_db=(10, 20, 30, 10),
            ambiguous_positions={1},
        )
        with _patch_fmsave_modules(stubs):
            matched = adapter.iter_division_players_fast(save, {100, 200}, budget_sec=30.0)

        self.assertIsNotNone(matched)
        assert matched is not None
        self.assertEqual([p.uid for p in matched], [1000, 1048])
        self.assertEqual(len(decode_calls), 2)
        self.assertFalse(decode_calls[0]["is_last_record"])
        self.assertTrue(decode_calls[0]["next_record_ambiguous"])
        self.assertTrue(decode_calls[1]["is_last_record"])
        self.assertFalse(decode_calls[1]["next_record_ambiguous"])

    def test_budget_exhaustion_breaks_early(self) -> None:
        stubs, decode_calls = self._build_stubs()
        save = self._build_save(team_ids_in_db=(10, 10), ambiguous_positions=set())
        with _patch_fmsave_modules(stubs):
            # len(matched) == 0 -> (0 & 127) == 0, and budget_sec=0.0 triggers immediate break
            matched = adapter.iter_division_players_fast(
                save, {100}, budget_sec=0.0, started_at=0.0
            )
        self.assertEqual(matched, [])
        self.assertEqual(decode_calls, [])

    def test_exception_invokes_record_fallback(self) -> None:
        stubs, _ = self._build_stubs()
        save = self._build_save()
        save._context.club_index = mock.Mock(side_effect=RuntimeError("boom"))
        fallbacks: list[tuple[str, Exception]] = []
        with _patch_fmsave_modules(stubs):
            result = adapter.iter_division_players_fast(
                save, {100}, record_fallback=lambda k, e: fallbacks.append((k, e))
            )
        self.assertIsNone(result)
        self.assertEqual(len(fallbacks), 1)
        self.assertEqual(fallbacks[0][0], "division_benchmarks")
        self.assertIsInstance(fallbacks[0][1], RuntimeError)


class TestExtractClubFinancesFast(unittest.TestCase):
    def _build_stubs(self) -> tuple[dict[str, types.ModuleType], list[dict[str, Any]]]:
        stubs = _make_stub_packages()
        calls: list[dict[str, Any]] = []

        save_mod = types.ModuleType("fmsave._save")
        save_mod.GAME_DB_SECTION = "game_db"  # type: ignore[attr-defined]
        stubs["fmsave._save"] = save_mod

        fin_mod = types.ModuleType("fmsave.readers.finances")

        class _Layouts:
            def for_clubs(self, ci: Any) -> str:
                return f"club-layouts:{ci}"

        def _find_finance_layouts(schema: Any, build: Any) -> _Layouts:
            calls.append({"find_schema": schema, "find_build": build})
            return _Layouts()

        def _read_club_finances(
            game_db: bytes,
            ci: Any,
            spans: tuple[Any, ...],
            clock: datetime.date,
            layouts: Any,
            include_sponsorships: bool,
            *,
            month_label_clock: datetime.date,
        ) -> tuple[tuple[dict[str, Any], ...], tuple[dict[str, Any], ...], dict[str, Any]]:
            calls.append(
                {
                    "game_db": game_db,
                    "spans": spans,
                    "clock": clock,
                    "layouts": layouts,
                    "include_sponsorships": include_sponsorships,
                    "month_label_clock": month_label_clock,
                }
            )
            return ({"month": "2026-09", "balance": 5000000},), ({"sponsor": "Kit", "value": 100000},), {}

        fin_mod.find_finance_layouts = _find_finance_layouts  # type: ignore[attr-defined]
        fin_mod.read_club_finances = _read_club_finances  # type: ignore[attr-defined]
        stubs["fmsave.readers.finances"] = fin_mod
        return stubs, calls

    def test_guards_missing_context_club_date_and_span(self) -> None:
        state: dict[str, Any] = {}
        self.assertIsNone(adapter.extract_club_finances_fast(types.SimpleNamespace(), 100, state))
        self.assertIsNone(
            adapter.extract_club_finances_fast(types.SimpleNamespace(_context=object()), None, state)
        )

        stubs, _ = self._build_stubs()
        with _patch_fmsave_modules(stubs):
            ctx_no_date = types.SimpleNamespace(
                info=types.SimpleNamespace(game_date=None, section_schemas={}, build="27.2.0")
            )
            self.assertIsNone(
                adapter.extract_club_finances_fast(types.SimpleNamespace(_context=ctx_no_date), 100, state)
            )

            ctx_no_span = types.SimpleNamespace(
                info=types.SimpleNamespace(
                    game_date=datetime.date(2026, 9, 15),
                    section_schemas={"game_db": 4000},
                    build="27.2.0",
                ),
                section=lambda _sec: _section_cm(b"db"),
                club_index=lambda: "ci",
                own_club_record_spans=lambda: (types.SimpleNamespace(club_uid=999),),
            )
            self.assertIsNone(
                adapter.extract_club_finances_fast(types.SimpleNamespace(_context=ctx_no_span), 100, state)
            )

    def test_wires_month_label_clock_and_captures_sponsorships(self) -> None:
        stubs, calls = self._build_stubs()
        clock = datetime.date(2026, 9, 15)
        shifted_clock = datetime.date(2026, 10, 1)
        span = types.SimpleNamespace(club_uid=100)
        ctx = types.SimpleNamespace(
            info=types.SimpleNamespace(
                game_date=clock,
                section_schemas={"game_db": 4000},
                build="27.2.0",
            ),
            section=lambda _sec: _section_cm(b"game_db_bytes"),
            club_index=lambda: "ci_ref",
            own_club_record_spans=lambda: (types.SimpleNamespace(club_uid=50), span),
        )
        save = types.SimpleNamespace(
            _context=ctx,
            _finance_month_label_clock=lambda _c: shifted_clock,
        )
        state: dict[str, Any] = {}
        with _patch_fmsave_modules(stubs):
            months = adapter.extract_club_finances_fast(save, 100, state)

        self.assertEqual(months, [{"month": "2026-09", "balance": 5000000}])
        self.assertEqual(state["prefetched_sponsorships"], [{"sponsor": "Kit", "value": 100000}])
        self.assertEqual(calls[1]["month_label_clock"], shifted_clock)
        self.assertEqual(calls[1]["spans"], (span,))
        self.assertTrue(calls[1]["include_sponsorships"])

    def test_exception_fallback(self) -> None:
        stubs, _ = self._build_stubs()
        ctx = types.SimpleNamespace(
            info=types.SimpleNamespace(
                game_date=datetime.date(2026, 9, 15),
                section_schemas={"game_db": 4000},
                build="27.2.0",
            ),
            section=mock.Mock(side_effect=OSError("bad section")),
        )
        fallbacks: list[tuple[str, Exception]] = []
        with _patch_fmsave_modules(stubs):
            res = adapter.extract_club_finances_fast(
                types.SimpleNamespace(_context=ctx),
                100,
                {},
                record_fallback=lambda k, e: fallbacks.append((k, e)),
            )
        self.assertIsNone(res)
        self.assertEqual(fallbacks[0][0], "finances")
        self.assertIsInstance(fallbacks[0][1], OSError)


class TestPrefetchFixtureGamedbIndexes(unittest.TestCase):
    def _build_stubs(self, *, fail_summaries: bool = False) -> dict[str, types.ModuleType]:
        stubs = _make_stub_packages()
        save_mod = types.ModuleType("fmsave._save")
        save_mod.GAME_DB_SECTION = "game_db"  # type: ignore[attr-defined]
        stubs["fmsave._save"] = save_mod

        ms_mod = types.ModuleType("fmsave.readers.match_summaries")
        ms_mod.find_match_summary_layout = lambda schema, build: f"ms_layout:{schema}:{build}"  # type: ignore[attr-defined]
        if fail_summaries:
            ms_mod.locate_match_summary_scores = mock.Mock(side_effect=ValueError("no summary"))  # type: ignore[attr-defined]
        else:
            ms_mod.locate_match_summary_scores = lambda db, layout: {"len": len(db), "layout": layout}  # type: ignore[attr-defined]
        stubs["fmsave.readers.match_summaries"] = ms_mod
        return stubs

    def test_missing_context_is_noop(self) -> None:
        state: dict[str, Any] = {}
        adapter.prefetch_fixture_gamedb_indexes(types.SimpleNamespace(), state)
        self.assertEqual(state, {})

    def test_happy_path_and_competition_error_isolation(self) -> None:
        stubs = self._build_stubs(fail_summaries=False)
        comp_called = mock.Mock(side_effect=RuntimeError("comp err"))
        ctx = types.SimpleNamespace(
            info=types.SimpleNamespace(section_schemas={"game_db": 4000}, build="27.2.0"),
            section=lambda _sec: _section_cm(b"12345"),
            competition_names={1: "Premier League"},
            stage_index=lambda: "stage_idx",
            competition_index=lambda: "comp_idx",
        )
        save = types.SimpleNamespace(_context=ctx, competitions=comp_called)
        state: dict[str, Any] = {}
        fallbacks: list[tuple[str, Exception]] = []
        with _patch_fmsave_modules(stubs):
            adapter.prefetch_fixture_gamedb_indexes(
                save, state, record_fallback=lambda k, e: fallbacks.append((k, e))
            )

        comp_called.assert_called_once()
        self.assertEqual(state["prefetched_stage_index"], "stage_idx")
        self.assertEqual(state["prefetched_competition_index"], "comp_idx")
        self.assertIsNone(state["prefetched_stadium_index"])
        self.assertEqual(
            state["prefetched_match_summaries"],
            {"len": 5, "layout": "ms_layout:4000:27.2.0"},
        )
        self.assertEqual([k for k, _ in fallbacks], ["prefetch_competitions"])

    def test_match_summary_failure_isolated_and_outer_fallback(self) -> None:
        stubs = self._build_stubs(fail_summaries=True)
        ctx = types.SimpleNamespace(
            info=types.SimpleNamespace(section_schemas={"game_db": 4000}, build="27.2.0"),
            section=lambda _sec: _section_cm(b"abc"),
            competition_names=None,
            stage_index=lambda: "stage_idx",
            competition_index=lambda: "comp_idx",
        )
        state: dict[str, Any] = {}
        fallbacks: list[tuple[str, Exception]] = []
        with _patch_fmsave_modules(stubs):
            adapter.prefetch_fixture_gamedb_indexes(
                types.SimpleNamespace(_context=ctx),
                state,
                record_fallback=lambda k, e: fallbacks.append((k, e)),
            )
        self.assertEqual(state["prefetched_stage_index"], "stage_idx")
        self.assertIsNone(state["prefetched_match_summaries"])
        self.assertEqual([k for k, _ in fallbacks], ["prefetch_match_summaries"])

        # Outer exception fallback
        bad_ctx = types.SimpleNamespace(
            info=types.SimpleNamespace(section_schemas={}, build="27.2.0"),
            section=mock.Mock(side_effect=RuntimeError("outer")),
        )
        outer_fallbacks: list[tuple[str, Exception]] = []
        with _patch_fmsave_modules(stubs):
            adapter.prefetch_fixture_gamedb_indexes(
                types.SimpleNamespace(_context=bad_ctx),
                {},
                record_fallback=lambda k, e: outer_fallbacks.append((k, e)),
            )
        self.assertEqual([k for k, _ in outer_fallbacks], ["prefetch_fixture_indexes"])


class TestSeasonStatsReadersAndExtractor(unittest.TestCase):
    def _build_season_stats_layout(self, *, goalkeeper_penalty_counts: bool = False) -> Any:
        return types.SimpleNamespace(
            section_schema=7,
            line_bytes=8,
            line_marker=b"\xaa\xbb",
            header_bytes=2,
            own_slots=2,
            other_team_slots=1,
            other_team_lead_bytes=1,
            block_bytes=2,
            maximum_other_teams=4,
            maximum_rating_items=4,
            rating_item_bytes=2,
            maximum_form_entries=4,
            form_entry_bytes=1,
            footer_bytes=2,
            slot_kinds=("overall", "league"),
            rating_scale=10.0,
            goalkeeper_penalty_counts=goalkeeper_penalty_counts,
        )

    def _build_valid_season_stats_frame(self, layout: Any, keys: tuple[int, ...] = (2,)) -> bytes:
        magic = b"SSTS"
        buf = bytearray(magic + struct.pack("<H", layout.section_schema))
        for key in keys:
            buf.append(1)  # _RECORD_PRESENT
            buf.extend(struct.pack("<I", key))
            buf.extend(b"\x00" * layout.header_bytes)
            # own_slots: slot 0 present, slot 1 absent
            buf.extend(layout.line_marker + b"\x00" * (layout.line_bytes - 2))
            buf.append(0)
            buf.extend(b"\x00" * layout.block_bytes)
            # other_teams: 0
            buf.extend(struct.pack("<I", 0))
            # rating items: 0
            buf.extend(struct.pack("<I", 0))
            # form entries: 0
            buf.append(0)
        buf.append(0xFF)  # _LIST_END
        buf.extend(b"\x00" * layout.footer_bytes)
        return bytes(buf)

    def _build_season_stats_stubs(
        self,
        *,
        region_heads: list[tuple[str, bytes]] | None = None,
        chosen_bodies: list[bytes] | None = None,
        goalkeeper_penalty_counts: bool = False,
        include_penalty_surface: bool = True,
    ) -> dict[str, types.ModuleType]:
        stubs = _make_stub_packages()

        class _SeasonStatsKind(enum.Enum):
            OVERALL = "overall"
            LEAGUE = "league"

        if include_penalty_surface:
            @dataclasses.dataclass
            class _PlayerSeasonStats:
                player_uid: int
                player_name: str
                kind: Any
                team_id: int
                club_uid: int | None
                club_name: str | None
                club_short: str | None
                team_slot: int | None
                apps: int | None
                goals: int | None
                minutes_since_last_goal: int | None = None
                penalties_faced: int | None = None
                penalties_saved: int | None = None
        else:
            @dataclasses.dataclass
            class _PlayerSeasonStats:
                player_uid: int
                player_name: str
                kind: Any
                team_id: int
                club_uid: int | None
                club_name: str | None
                club_short: str | None
                team_slot: int | None
                apps: int | None
                goals: int | None
                minutes_since_last_goal: int | None = None

        stubs["fmsave.models"].SeasonStatsKind = _SeasonStatsKind  # type: ignore[attr-defined]
        stubs["fmsave.models"].PlayerSeasonStats = _PlayerSeasonStats  # type: ignore[attr-defined]

        container_mod = types.ModuleType("fmsave._container")
        container_mod.region_frame_heads = lambda _ci, _region, _n: region_heads or []  # type: ignore[attr-defined]
        container_mod.read_chosen_region_frames = lambda _ci, _region, _cands: chosen_bodies or []  # type: ignore[attr-defined]
        stubs["fmsave._container"] = container_mod

        common_mod = types.ModuleType("fmsave.readers._common")
        common_mod.SPAN_REGION = "span"  # type: ignore[attr-defined]
        stubs["fmsave.readers._common"] = common_mod

        @dataclasses.dataclass
        class _RawSeasonRecord:
            key: int
            own_lines: tuple[int | None, ...]
            other_teams: tuple[tuple[int, tuple[int | None, ...]], ...]

        ss_mod = types.ModuleType("fmsave.readers.season_stats")
        ss_mod.RawSeasonRecord = _RawSeasonRecord  # type: ignore[attr-defined]
        ss_mod._SECTION_MAGIC = b"SSTS"  # type: ignore[attr-defined]
        ss_mod._SECTION_HEADER_BYTES = 6  # type: ignore[attr-defined]
        ss_mod._RECORD_PRESENT = 1  # type: ignore[attr-defined]
        ss_mod._LIST_END = 0xFF  # type: ignore[attr-defined]
        ss_mod._U32 = struct.Struct("<I")  # type: ignore[attr-defined]
        ss_mod._GOALS_POSITION = 1  # type: ignore[attr-defined]
        ss_mod._MINUTES_SINCE_GOAL_POSITION = 2  # type: ignore[attr-defined]
        if include_penalty_surface:
            ss_mod._TACKLES_ATTEMPTED_POSITION = 0  # type: ignore[attr-defined]
            ss_mod._TACKLES_COMPLETED_POSITION = 1  # type: ignore[attr-defined]
        ss_mod._club_fields = lambda tid, t2c, _cbu: (t2c.get(tid, (None,))[0], f"Club {tid}", f"C{tid}", 0)  # type: ignore[attr-defined]

        outfield_reader = types.SimpleNamespace(
            struct_object=struct.Struct("<HHH"),
            start_offset=2,
            role="outfield",
        )
        gk_reader = types.SimpleNamespace(
            struct_object=struct.Struct("<HHH"),
            start_offset=2,
            role="gk",
        )
        ss_mod._line_readers = lambda _layout: (outfield_reader, gk_reader)  # type: ignore[attr-defined]
        ss_mod._decode = lambda values, reader, _scale: [  # type: ignore[attr-defined]
            values[0] + (100 if reader.role == "gk" else 0),
            values[1],
            values[2],
        ]
        ss_mod.find_season_stats_layout = lambda _build: self._build_season_stats_layout(  # type: ignore[attr-defined]
            goalkeeper_penalty_counts=goalkeeper_penalty_counts
        )
        stubs["fmsave.readers"].season_stats = ss_mod  # type: ignore[attr-defined]
        stubs["fmsave.readers.season_stats"] = ss_mod
        return stubs

    def test_read_season_stats_records_for_keys_all_branches(self) -> None:
        layout = self._build_season_stats_layout()
        header = b"SSTS" + struct.pack("<H", layout.section_schema)
        valid_body = self._build_valid_season_stats_frame(layout, keys=(2,))
        bad_body = header + b"\x99\x99"
        ci = types.SimpleNamespace(file_name="save.fm")

        # 1. No candidate header
        stubs = self._build_season_stats_stubs(region_heads=[("s0", b"NOPE\x00\x00")])
        with _patch_fmsave_modules(stubs):
            with self.assertRaisesRegex(ValueError, "no season stats frame found"):
                adapter.read_season_stats_records_for_keys(ci, layout, {2})

        # 2. Malformed candidate skipped, second valid candidate returned
        stubs = self._build_season_stats_stubs(
            region_heads=[("s0", header), ("s1", header)],
            chosen_bodies=[bad_body, valid_body],
        )
        with _patch_fmsave_modules(stubs):
            body, recs = adapter.read_season_stats_records_for_keys(ci, layout, {2})
        self.assertEqual(body, valid_body)
        self.assertEqual(len(recs), 1)
        self.assertEqual(recs[0].key, 2)

        # 3. All candidates malformed -> re-raises first error
        stubs = self._build_season_stats_stubs(
            region_heads=[("s0", header)],
            chosen_bodies=[bad_body],
        )
        with _patch_fmsave_modules(stubs):
            with self.assertRaises(ValueError):
                adapter.read_season_stats_records_for_keys(ci, layout, {2})

        # 4. Duplicate valid frames rejected
        stubs = self._build_season_stats_stubs(
            region_heads=[("s0", header), ("s1", header)],
            chosen_bodies=[valid_body, valid_body],
        )
        with _patch_fmsave_modules(stubs):
            with self.assertRaisesRegex(ValueError, "2 frames each walk"):
                adapter.read_season_stats_records_for_keys(ci, layout, {2})

        # 5. Candidate header matched but chosen_bodies empty
        stubs = self._build_season_stats_stubs(
            region_heads=[("s0", header)],
            chosen_bodies=[],
        )
        with _patch_fmsave_modules(stubs):
            with self.assertRaisesRegex(ValueError, "no season stats frame walked"):
                adapter.read_season_stats_records_for_keys(ci, layout, {2})

    def test_extract_club_season_stats_fast_guards_and_decoding(self) -> None:
        # Missing state guards
        self.assertIsNone(adapter.extract_club_season_stats_fast(types.SimpleNamespace(), {}))

        stubs = self._build_season_stats_stubs()
        # Construct body containing 4 8-byte lines:
        # offset 0: outfield overall with goals=3, mins_since_goal=45 -> preserved
        # offset 8: outfield league with goals=3, mins_since_goal=45 -> cleared (non-overall)
        # offset 16: outfield other_team overall with goals=0, mins_since_goal=90 -> cleared (zero goals)
        # offset 24: gk overall with goals=1, mins_since_goal=12 -> uses gk reader (+100 apps)
        body = (
            b"\xaa\xbb" + struct.pack("<HHH", 10, 3, 45)
            + b"\xaa\xbb" + struct.pack("<HHH", 8, 3, 45)
            + b"\xaa\xbb" + struct.pack("<HHH", 4, 0, 90)
            + b"\xaa\xbb" + struct.pack("<HHH", 5, 1, 12)
        )
        rec_outfield = types.SimpleNamespace(
            key=2,  # pidx = 1
            own_lines=(0, 8),
            other_teams=((20, (16, None)),),
        )
        rec_duplicate = types.SimpleNamespace(key=2, own_lines=(0, None), other_teams=())
        rec_unknown = types.SimpleNamespace(key=99, own_lines=(0, None), other_teams=())
        rec_gk = types.SimpleNamespace(key=3, own_lines=(24, None), other_teams=())

        state = {
            "squad_pindex_map": {
                1: types.SimpleNamespace(uid=501, name="Striker", team_id=10, goalkeeper=False),
                2: types.SimpleNamespace(uid=502, name="Keeper", team_id=10, goalkeeper=True),
            },
            "club_index_refs": ({10: (100,), 20: (200,)}, {}),
        }
        save = types.SimpleNamespace(
            _container_index=types.SimpleNamespace(file_name="save.fm"),
            _context=types.SimpleNamespace(info=types.SimpleNamespace(build="27.2.0")),
        )

        with _patch_fmsave_modules(stubs):
            rows = adapter.extract_club_season_stats_fast(
                save,
                state,
                read_records_fn=lambda _ci, _lay, _wk: (
                    body,
                    [rec_unknown, rec_outfield, rec_duplicate, rec_gk],
                ),
            )

        self.assertIsNotNone(rows)
        assert rows is not None
        self.assertEqual(len(rows), 4)
        # Outfield OVERALL with goals=3 preserves minutes_since_last_goal
        self.assertEqual(rows[0].player_uid, 501)
        self.assertEqual(rows[0].apps, 10)
        self.assertEqual(rows[0].minutes_since_last_goal, 45)
        # Outfield LEAGUE clears minutes_since_last_goal
        self.assertIsNone(rows[1].minutes_since_last_goal)
        # Outfield other_team OVERALL with 0 goals clears minutes_since_last_goal
        self.assertEqual(rows[2].team_id, 20)
        self.assertIsNone(rows[2].minutes_since_last_goal)
        # GK OVERALL uses goalkeeper_reader (+100 apps)
        self.assertEqual(rows[3].player_uid, 502)
        self.assertEqual(rows[3].apps, 105)
        self.assertEqual(rows[3].minutes_since_last_goal, 12)
        self.assertIsNone(rows[3].penalties_faced)
        self.assertIsNone(rows[3].penalties_saved)

    def test_extract_club_season_stats_fast_gk_penalty_counts_remapping_and_legacy_stub(self) -> None:
        # 1. With goalkeeper_penalty_counts=True, GK tackle positions remap to penalties and clear to None
        stubs = self._build_season_stats_stubs(goalkeeper_penalty_counts=True, include_penalty_surface=True)
        body = (
            b"\xaa\xbb" + struct.pack("<HHH", 10, 3, 45)  # outfield
            + b"\xaa\xbb" + struct.pack("<HHH", 5, 2, 12)  # gk: decoded[0]=105, decoded[1]=2
        )
        state = {
            "squad_pindex_map": {
                1: types.SimpleNamespace(uid=501, name="Striker", team_id=10, goalkeeper=False),
                2: types.SimpleNamespace(uid=502, name="Keeper", team_id=10, goalkeeper=True),
            },
            "club_index_refs": ({10: (100,)}, {}),
        }
        save = types.SimpleNamespace(
            _container_index=types.SimpleNamespace(file_name="save.fm"),
            _context=types.SimpleNamespace(info=types.SimpleNamespace(build="27.2.1+2536568")),
        )
        recs = [
            types.SimpleNamespace(key=2, own_lines=(0, None), other_teams=()),
            types.SimpleNamespace(key=3, own_lines=(8, None), other_teams=()),
        ]
        fallbacks: list[tuple[str, Exception]] = []
        with _patch_fmsave_modules(stubs):
            rows = adapter.extract_club_season_stats_fast(
                save,
                state,
                read_records_fn=lambda _ci, _lay, _wk: (body, recs),
                record_fallback=lambda step, exc: fallbacks.append((step, exc)),
            )
        self.assertEqual(fallbacks, [])
        self.assertIsNotNone(rows)
        assert rows is not None
        # Outfield untouched
        self.assertEqual(rows[0].apps, 10)
        self.assertEqual(rows[0].goals, 3)
        self.assertIsNone(rows[0].penalties_faced)
        self.assertIsNone(rows[0].penalties_saved)
        # GK remapped & cleared
        self.assertIsNone(rows[1].apps)
        self.assertIsNone(rows[1].goals)
        self.assertEqual(rows[1].penalties_faced, 105)
        self.assertEqual(rows[1].penalties_saved, 2)

        # 2. Minimal/older stub without _TACKLES_*_POSITION or penalties_faced field must not fall back
        legacy_stubs = self._build_season_stats_stubs(goalkeeper_penalty_counts=False, include_penalty_surface=False)
        with _patch_fmsave_modules(legacy_stubs):
            legacy_rows = adapter.extract_club_season_stats_fast(
                save,
                state,
                read_records_fn=lambda _ci, _lay, _wk: (body, recs),
                record_fallback=lambda step, exc: fallbacks.append((step, exc)),
            )
        self.assertEqual(fallbacks, [])
        self.assertIsNotNone(legacy_rows)
        assert legacy_rows is not None
        self.assertEqual(len(legacy_rows), 2)

    def test_extract_club_season_stats_fast_budget_and_exception(self) -> None:
        stubs = self._build_season_stats_stubs()
        state = {
            "squad_pindex_map": {
                1: types.SimpleNamespace(uid=501, name="Striker", team_id=10, goalkeeper=False),
            },
            "club_index_refs": ({10: (100,)}, {}),
        }
        save = types.SimpleNamespace(
            _container_index=types.SimpleNamespace(file_name="save.fm"),
            _context=types.SimpleNamespace(info=types.SimpleNamespace(build="27.2.0")),
        )
        # Time budget immediately exhausted on rec_idx == 0
        clock_vals = iter([10.0, 15.0])
        with _patch_fmsave_modules(stubs):
            rows = adapter.extract_club_season_stats_fast(
                save,
                state,
                read_records_fn=lambda _ci, _lay, _wk: (
                    b"",
                    [types.SimpleNamespace(key=2, own_lines=(None, None), other_teams=())],
                ),
                time_budget_s=1.0,
                monotonic_fn=lambda: next(clock_vals),
            )
        self.assertEqual(rows, [])

        # Exception fallback
        fallbacks: list[tuple[str, Exception]] = []
        with _patch_fmsave_modules(stubs):
            res = adapter.extract_club_season_stats_fast(
                save,
                state,
                read_records_fn=mock.Mock(side_effect=ValueError("corrupt")),
                record_fallback=lambda k, e: fallbacks.append((k, e)),
            )
        self.assertIsNone(res)
        self.assertEqual(fallbacks[0][0], "season_stats")


class TestReadSectionPrefixAndHistoryIndex(unittest.TestCase):
    def test_read_section_prefix_all_branches(self) -> None:
        ci = types.SimpleNamespace(
            file_name="save.fm",
            sections={"archive": types.SimpleNamespace(frame_offset=10, compressed_size=6)},
        )
        self.assertIsNone(adapter.read_section_prefix(ci, "missing", 100))
        self.assertIsNone(adapter.read_section_prefix(ci, "archive", 0))
        self.assertIsNone(adapter.read_section_prefix(ci, "archive", -10))

        stubs = _make_stub_packages()
        container_mod = types.ModuleType("fmsave._container")
        container_mod.open_verified = lambda _ci: contextlib.nullcontext(io.BytesIO(b"0123456789ABCDEF"))  # type: ignore[attr-defined]
        container_mod.read_exact = lambda fh, off, size, _fn: (fh.seek(off), fh.read(size))[1]  # type: ignore[attr-defined]

        class _Decompressor:
            def decompress(self, data: bytes, *, max_length: int) -> bytes:
                return (data * 4)[:max_length]

        container_mod.zstd = types.SimpleNamespace(ZstdDecompressor=_Decompressor)  # type: ignore[attr-defined]
        stubs["fmsave._container"] = container_mod

        with _patch_fmsave_modules(stubs):
            out = adapter.read_section_prefix(ci, "archive", 8)
        self.assertEqual(out, b"ABCDEFAB")

        # Exception fallback
        container_mod.read_exact = mock.Mock(side_effect=OSError("truncated"))  # type: ignore[attr-defined]
        fallbacks: list[tuple[str, Exception]] = []
        with _patch_fmsave_modules(stubs):
            out_err = adapter.read_section_prefix(
                ci, "archive", 8, record_fallback=lambda k, e: fallbacks.append((k, e))
            )
        self.assertIsNone(out_err)
        self.assertEqual(fallbacks[0][0], "season_history_prefix")

    def _build_history_index_frame(self, layout: Any, selector_offsets: list[tuple[int, ...]]) -> bytes:
        buf = bytearray(layout.index_header)
        buf.extend(struct.pack("<I", 0))  # singles_count
        buf.extend(struct.pack("<I", len(selector_offsets)))  # list_count
        for offsets in selector_offsets:
            buf.extend(struct.pack("<I", len(offsets)))
            prev = 0
            for off in offsets:
                # parse_history_index_for_selectors computes (value + previous) & 0xFFFFFFFF
                val = (off - prev) & 0xFFFFFFFF
                buf.extend(struct.pack("<I", val))
                prev = val
        buf.extend(struct.pack("<I", 0))  # free_count
        buf.extend(struct.pack("<I", layout.unit_bytes))
        buf.extend(layout.footer)
        return bytes(buf)

    def test_read_history_index_for_selectors_all_branches(self) -> None:
        layout = types.SimpleNamespace(
            index_header=b"HIDX",
            unit_bytes=152,
            footer=b"END!",
        )
        valid_frame = self._build_history_index_frame(layout, [(0,), (152,)])
        bad_frame = b"HIDX\xff\xff\xff\xff"
        ci = types.SimpleNamespace(file_name="save.fm")

        def _make_stubs(heads: list[tuple[str, bytes]], bodies: list[bytes]) -> dict[str, types.ModuleType]:
            stubs = _make_stub_packages()
            c_mod = types.ModuleType("fmsave._container")
            c_mod.region_frame_heads = lambda _ci, _reg, _n: heads  # type: ignore[attr-defined]
            c_mod.read_chosen_region_frames = lambda _ci, _reg, _c: bodies  # type: ignore[attr-defined]
            stubs["fmsave._container"] = c_mod
            s_mod = types.ModuleType("fmsave._save")
            s_mod.SPAN_REGION = "span"  # type: ignore[attr-defined]
            stubs["fmsave._save"] = s_mod
            h_mod = types.ModuleType("fmsave.readers.season_history")
            h_mod._ABSENT = 0xFFFFFFFF  # type: ignore[attr-defined]
            stubs["fmsave.readers.season_history"] = h_mod
            return stubs

        # 1. Missing frame
        with _patch_fmsave_modules(_make_stubs([("s0", b"NOPE")], [])):
            with self.assertRaisesRegex(ValueError, "no history index frame found"):
                adapter.read_history_index_for_selectors(ci, layout, {1})

        # 2. Invalid candidate skipped, valid frame returned
        with _patch_fmsave_modules(
            _make_stubs([("s0", b"HIDX"), ("s1", b"HIDX")], [bad_frame, valid_frame])
        ):
            lists, count = adapter.read_history_index_for_selectors(ci, layout, {1})
        self.assertEqual(count, 2)
        self.assertEqual(lists, {1: (152,)})

        # 3. All candidates invalid -> re-raises first error
        with _patch_fmsave_modules(_make_stubs([("s0", b"HIDX")], [bad_frame])):
            with self.assertRaises(ValueError):
                adapter.read_history_index_for_selectors(ci, layout, {1})

        # 4. Duplicate valid frames rejected
        with _patch_fmsave_modules(
            _make_stubs([("s0", b"HIDX"), ("s1", b"HIDX")], [valid_frame, valid_frame])
        ):
            with self.assertRaisesRegex(ValueError, "2 frames each walk"):
                adapter.read_history_index_for_selectors(ci, layout, {1})


class TestExtractClubSeasonHistoryFast(unittest.TestCase):
    def _build_archive_record(
        self,
        *,
        team_id: int,
        year: int,
        kind_idx: int,
        seg_13_17: bytes = b"AAAA",
        seg_17_20: bytes = b"BBB",
        seg_20_24: bytes = b"CCCC",
        seg_24_29: bytes = b"DDDDD",
        byte_29: int = 0x55,
        seg_32_152: bytes | None = None,
    ) -> bytes:
        rec = bytearray(152)
        struct.pack_into("<IIHH", rec, 1, team_id, 1, 0, year)
        rec[13:17] = seg_13_17
        rec[17:20] = seg_17_20
        rec[20:24] = seg_20_24
        rec[24:29] = seg_24_29
        rec[29] = byte_29
        rec[31] = kind_idx
        rec[32:152] = seg_32_152 if seg_32_152 is not None else bytes([0x7A] * 120)
        return bytes(rec)

    def _build_stubs(self) -> tuple[dict[str, types.ModuleType], list[bytes]]:
        stubs = _make_stub_packages()
        sliced_lines: list[bytes] = []

        class _SeasonStatsKind(enum.Enum):
            LEAGUE = "league"
            CUP = "cup"

        stubs["fmsave.models"].SeasonStatsKind = _SeasonStatsKind  # type: ignore[attr-defined]

        save_mod = types.ModuleType("fmsave._save")
        save_mod.ARCHIVE_SECTION = "archive"  # type: ignore[attr-defined]
        stubs["fmsave._save"] = save_mod

        hist_mod = types.ModuleType("fmsave.readers.season_history")
        hist_mod._ABSENT = 0xFFFFFFFF  # type: ignore[attr-defined]
        hist_mod._METADATA = struct.Struct("<IIHH")  # type: ignore[attr-defined]
        hist_mod.find_history_layout = lambda _build: types.SimpleNamespace(  # type: ignore[attr-defined]
            archive_header=b"ARCH",
            kind_names=("league", "cup"),
        )
        stubs["fmsave.readers.season_history"] = hist_mod

        ss_mod = types.ModuleType("fmsave.readers.season_stats")
        ss_mod.find_season_stats_layout = lambda _build: types.SimpleNamespace(  # type: ignore[attr-defined]
            line_bytes=140,
            line_marker=b"\xfe\xed",
        )
        ss_mod._club_fields = lambda tid, t2c, _cbu: (  # type: ignore[attr-defined]
            (None, None, None, None) if tid is None else (t2c.get(tid, (100,))[0], f"Club {tid}", "C", 0)
        )

        def _decode_season_line(line: bytes, _off: int, is_gk: bool, _layout: Any) -> tuple[Any, ...]:
            sliced_lines.append(line)
            # (starts, subs, _, rated_apps, avg_rat, _, goals, assists)
            return (10, 2, 0, 11, 7.25, 0, 0 if is_gk else 5, 3)

        ss_mod.decode_season_line = _decode_season_line  # type: ignore[attr-defined]
        stubs["fmsave.readers.season_stats"] = ss_mod
        return stubs, sliced_lines

    def test_guards_and_missing_archive_section(self) -> None:
        self.assertIsNone(
            adapter.extract_club_season_history_fast(
                types.SimpleNamespace(),
                {},
                normalize_stat_kind=lambda k: k.value,
                aggregate_competitive_season_history=lambda rows: [],
            )
        )

        stubs, _ = self._build_stubs()
        state = {
            "squad_season_players_by_uid": {1: types.SimpleNamespace(goalkeeper=False)},
            "squad_history_selectors": {1: 0},
            "club_index_refs": ({}, {}),
        }
        save = types.SimpleNamespace(
            _container_index=types.SimpleNamespace(sections={}),
            _context=types.SimpleNamespace(info=types.SimpleNamespace(build="27.2.0")),
        )
        with _patch_fmsave_modules(stubs):
            self.assertEqual(
                adapter.extract_club_season_history_fast(
                    save,
                    state,
                    normalize_stat_kind=lambda k: k.value,
                    aggregate_competitive_season_history=lambda rows: [],
                ),
                {},
            )

    def test_prefix_read_byte_slicing_selector_filtering_and_fallback(self) -> None:
        stubs, sliced_lines = self._build_stubs()
        rec0 = self._build_archive_record(team_id=10, year=2025, kind_idx=0)
        rec1 = self._build_archive_record(team_id=0xFFFFFFFF, year=2024, kind_idx=9)  # absent team & out-of-range kind
        archive_bytes = b"ARCH" + rec0 + rec1

        state = {
            "squad_season_players_by_uid": {
                1: types.SimpleNamespace(goalkeeper=False),  # valid selector 0
                2: types.SimpleNamespace(goalkeeper=True),   # omitted selector 1
                3: types.SimpleNamespace(goalkeeper=False),  # out-of-range selector 99
                4: types.SimpleNamespace(goalkeeper=False),  # absent selector
                5: types.SimpleNamespace(goalkeeper=False),  # selector 2 with empty offsets
            },
            "squad_history_selectors": {1: 0, 2: 1, 3: 99, 5: 2},
            "squad_omitted_history_selectors": frozenset({1}),
            "club_index_refs": ({10: (100,)}, {}),
        }
        save = types.SimpleNamespace(
            _container_index=types.SimpleNamespace(sections={"archive": object()}),
            _context=types.SimpleNamespace(
                info=types.SimpleNamespace(build="27.2.0"),
                section=lambda _sec: _section_cm(archive_bytes),
            ),
        )

        # Prefix returns full archive (no full-archive fallback needed)
        with _patch_fmsave_modules(stubs):
            out = adapter.extract_club_season_history_fast(
                save,
                state,
                normalize_stat_kind=lambda k: k.value,
                aggregate_competitive_season_history=lambda rows: [
                    {"year": r[0], "club": r[1], "kind": r[2], "apps": r[3], "goals": r[5]}
                    for r in rows
                ],
                read_history_index_fn=lambda _ci, _lay, _ws: (
                    {0: (0, 152, 9999), 2: ()},  # 9999 exceeds arch_len -> skipped
                    3,
                ),
                read_section_prefix_fn=lambda _ci, _name, _n: archive_bytes,
            )

        self.assertIsNotNone(out)
        assert out is not None
        self.assertEqual(list(out.keys()), ["1"])
        self.assertEqual(
            out["1"],
            [
                {"year": 2025, "club": "Club 10", "kind": "league", "apps": 12, "goals": 5},
                {"year": 2024, "club": "Club", "kind": "", "apps": 12, "goals": 5},
            ],
        )
        # Verify exact binary byte slicing into decode_season_line for rec0
        line0 = sliced_lines[0]
        self.assertEqual(line0[:2], b"\xfe\xed")
        self.assertEqual(line0[2:6], b"AAAA")
        self.assertEqual(line0[6:11], b"DDDDD")
        self.assertEqual(line0[11:14], b"BBB")
        self.assertEqual(line0[14], 0x55)
        self.assertEqual(line0[15:19], b"CCCC")
        self.assertEqual(line0[19:139], bytes([0x7A] * 120))

        # Full-archive fallback when prefix is None or short
        full_section_called = mock.Mock(return_value=_section_cm(archive_bytes))
        save._context.section = full_section_called
        with _patch_fmsave_modules(stubs):
            out_fb = adapter.extract_club_season_history_fast(
                save,
                state,
                normalize_stat_kind=lambda k: k.value,
                aggregate_competitive_season_history=lambda rows: [{"count": len(rows)}],
                read_history_index_fn=lambda _ci, _lay, _ws: ({0: (0,)}, 3),
                read_section_prefix_fn=lambda _ci, _name, _n: None,
            )
        full_section_called.assert_called_once_with("archive")
        self.assertEqual(out_fb, {"1": [{"count": 1}]})

        # Invalid archive header returns None
        with _patch_fmsave_modules(stubs):
            out_bad_hdr = adapter.extract_club_season_history_fast(
                save,
                state,
                normalize_stat_kind=lambda k: k.value,
                aggregate_competitive_season_history=lambda rows: [],
                read_history_index_fn=lambda _ci, _lay, _ws: ({0: (0,)}, 3),
                read_section_prefix_fn=lambda _ci, _name, _n: b"BAD!" + b"\x00" * 200,
            )
        self.assertIsNone(out_bad_hdr)

        # Exception fallback
        fallbacks: list[tuple[str, Exception]] = []
        with _patch_fmsave_modules(stubs):
            out_exc = adapter.extract_club_season_history_fast(
                save,
                state,
                normalize_stat_kind=lambda k: k.value,
                aggregate_competitive_season_history=lambda rows: [],
                read_history_index_fn=mock.Mock(side_effect=RuntimeError("index boom")),
                record_fallback=lambda k, e: fallbacks.append((k, e)),
            )
        self.assertIsNone(out_exc)
        self.assertEqual(fallbacks[0][0], "season_history")


class TestScopedFmsaveStubIsolation(unittest.TestCase):
    def test_patch_fmsave_modules_restores_preexisting_surface_without_leaks(self) -> None:
        sentinel_root = types.ModuleType("fmsave")
        sentinel_sub = types.ModuleType("fmsave._sentinel")
        saved = {
            k: v
            for k, v in list(sys.modules.items())
            if k == "fmsave" or k.startswith("fmsave.")
        }
        try:
            for k in list(saved):
                sys.modules.pop(k, None)
            sys.modules["fmsave"] = sentinel_root
            sys.modules["fmsave._sentinel"] = sentinel_sub

            stubs = _make_stub_packages("fmsave._temporary")
            with _patch_fmsave_modules(stubs):
                self.assertIs(sys.modules["fmsave"], stubs["fmsave"])
                self.assertNotIn("fmsave._sentinel", sys.modules)
                self.assertIn("fmsave._temporary", sys.modules)

            self.assertIs(sys.modules.get("fmsave"), sentinel_root)
            self.assertIs(sys.modules.get("fmsave._sentinel"), sentinel_sub)
            self.assertNotIn("fmsave._temporary", sys.modules)
        finally:
            for k in list(sys.modules):
                if k == "fmsave" or k.startswith("fmsave."):
                    sys.modules.pop(k, None)
            sys.modules.update(saved)


if __name__ == "__main__":
    unittest.main()
