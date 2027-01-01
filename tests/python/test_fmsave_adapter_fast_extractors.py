"""Deterministic unit tests for `public/fm_fmsave_adapter.py` fast extractors (Roadmap: R509).

Covers:
1. `extract_compact_club_benchmarks_fast`
2. `locate_club_suspensions_fast`
3. `extract_club_players_fast`
4. `extract_manager_shortlist_fast`
5. `extract_club_injuries_fast`
6. `extract_club_facilities_fast`
7. `extract_club_match_stats_fast`
8. `extract_club_fixtures_fast`
9. `extract_club_league_table_and_rules_fast`

All `fmsave.*` stubs are strictly scoped inside `_patch_fmsave_modules(...)` so
`tests/python/test_fmsave_private_surface.py` always sees pristine upstream `fmsave` in CI.
"""

from __future__ import annotations

import contextlib
import dataclasses
import datetime
import enum
import importlib.util
import os
import re
import struct
import sys
import types
import unittest
from typing import Any
from unittest import mock

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
ADAPTER_PATH = os.path.join(REPO_ROOT, "public", "fm_fmsave_adapter.py")


def _load_adapter() -> types.ModuleType:
    spec = importlib.util.spec_from_file_location("_fm_fmsave_adapter_r509_test", ADAPTER_PATH)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


adapter = _load_adapter()


@contextlib.contextmanager
def _patch_fmsave_modules(stubs: dict[str, types.ModuleType]) -> Any:
    """Temporarily replace all `fmsave` / `fmsave.*` keys in `sys.modules` without touching stdlib."""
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


def _encode_fm_date(d: datetime.date) -> bytes:
    doy = (d - datetime.date(d.year, 1, 1)).days + 1
    return struct.pack("<HH", doy, d.year)


def _decode_fm_date(buf: bytes | memoryview, offset: int) -> datetime.date | None:
    if offset < 0 or offset + 4 > len(buf):
        return None
    doy, year = struct.unpack_from("<HH", buf, offset)
    if not (1950 <= year <= 2100) or not (1 <= doy <= 366):
        return None
    try:
        return datetime.date(year, 1, 1) + datetime.timedelta(days=doy - 1)
    except ValueError:
        return None


def _stub_window_end(player_records: Any, pos: int, db_len: int) -> int:
    offsets = player_records.record_offsets
    return offsets[pos + 1] if pos + 1 < len(offsets) else db_len


class TestExtractCompactClubBenchmarksFast(unittest.TestCase):
    def _build_layout_and_stubs(
        self,
        *,
        c_tag: bytes = b"\x01\x00l\x07",
        c_sel_off: int = 5,
        c_tid_off: int | None = 9,
        c_wage_off: int = 13,
    ) -> tuple[Any, dict[str, types.ModuleType]]:
        attr_fields = list(adapter.BENCHMARK_ATTR_FIELDS)
        # Insert 2 foot indices (at 2 and 7) so non_foot_indices skips them
        attr_count = len(attr_fields) + 2
        player_layout = types.SimpleNamespace(
            team_id_offset=0,
            ratings_offset=8,
            ratings_count=4,
            position_codes=("GK", "DC", "MC", "ST"),
            attributes_offset=16,
            attribute_count=attr_count,
            attribute_field_order=tuple(attr_fields),
            left_foot_index=2,
            right_foot_index=7,
        )
        contract_layout = types.SimpleNamespace(
            tag=c_tag,
            selector_offset=c_sel_off,
            team_id_offset=c_tid_off,
            wage_offset=c_wage_off,
            chain_window_start_offset=-20,
            chain_window_end_offset=0,
        )

        stubs = _make_stub_packages()
        mod_layouts = types.ModuleType("fmsave._layouts")
        mod_layouts.ContractLayout = object  # type: ignore[attr-defined]
        mod_layouts.find_layout = lambda *_a, **_kw: types.SimpleNamespace(layout=contract_layout)  # type: ignore[attr-defined]
        mod_save = types.ModuleType("fmsave._save")
        mod_save.GAME_DB_SECTION = "game_db"  # type: ignore[attr-defined]
        mod_common = types.ModuleType("fmsave.models.common")
        # Map raw 0..100 -> 1..20 (clamped by extractor)
        mod_common.round_attribute_for_display = lambda v: max(0, round(v / 5))  # type: ignore[attr-defined]
        mod_pscan = types.ModuleType("fmsave.readers.player_scan")
        mod_pscan.window_end = _stub_window_end  # type: ignore[attr-defined]

        stubs.update(
            {
                "fmsave._layouts": mod_layouts,
                "fmsave._save": mod_save,
                "fmsave.models.common": mod_common,
                "fmsave.readers.player_scan": mod_pscan,
            }
        )
        return player_layout, stubs

    @staticmethod
    def _pos_group(code: str) -> str:
        if code == "GK":
            return "GK"
        if code == "DC":
            return "DEF"
        if code == "ST":
            return "FWD"
        return "MID"

    def _write_player_record(
        self,
        buf: bytearray,
        off: int,
        *,
        team_id: int,
        ratings: tuple[int, int, int, int],
        attrs_raw: tuple[int, ...],
        layout: Any,
    ) -> None:
        struct.pack_into("<I", buf, off + layout.team_id_offset, team_id)
        for i, rv in enumerate(ratings):
            buf[off + layout.ratings_offset + i] = rv
        non_foot = [
            i for i in range(layout.attribute_count) if i not in (layout.left_foot_index, layout.right_foot_index)
        ]
        for idx, val in zip(non_foot, attrs_raw):
            buf[off + layout.attributes_offset + idx] = val

    def test_scaling_position_groups_wages_affiliate_and_memoryview_path(self) -> None:
        layout, stubs = self._build_layout_and_stubs()
        buf = bytearray(600)

        # Player 0 at offset 40: GK (rating 20), team 100 -> club 10, two contracts:
        # first is another club (fallback wage 1500), second matches club 10 (wage 3200)
        self._write_player_record(
            buf,
            40,
            team_id=100,
            ratings=(20, 1, 1, 1),
            attrs_raw=(0, 50, 75, 100, 120, 60, 80, 90, 95, 85),
            layout=layout,
        )
        # Contract 1 at 100 (other team 999 -> club 99, wage 1500)
        buf[100:104] = b"\x01\x00l\x07"
        struct.pack_into("<III", buf, 105, 1, 999, 1500)  # sel = pindex 0 + 1
        # Contract 2 at 130 (club team 100 -> club 10, wage 3200)
        buf[130:134] = b"\x01\x00l\x07"
        struct.pack_into("<III", buf, 135, 1, 100, 3200)

        # Player 1 at offset 200: affiliate team 200 -> overridden to club 20, all ratings < 18 -> default MID,
        # contract has 0xFFFFFFFF wage (skipped) and fallback wage 2100 for other club
        self._write_player_record(
            buf,
            200,
            team_id=200,
            ratings=(10, 12, 15, 17),
            attrs_raw=(70, 70, 70, 70, 70, 70, 70, 70, 70, 70),
            layout=layout,
        )
        buf[260:264] = b"\x01\x00l\x07"
        struct.pack_into("<III", buf, 265, 2, 200, 0xFFFFFFFF)
        buf[290:294] = b"\x01\x00l\x07"
        struct.pack_into("<III", buf, 295, 2, 999, 2100)

        # Player 2 at offset 360: ambiguous position (must be skipped)
        self._write_player_record(
            buf,
            360,
            team_id=100,
            ratings=(1, 20, 1, 1),
            attrs_raw=(50,) * 10,
            layout=layout,
        )

        # Player 3 at offset 440: unknown team_id 777 (must be skipped)
        self._write_player_record(
            buf,
            440,
            team_id=777,
            ratings=(1, 1, 1, 20),
            attrs_raw=(50,) * 10,
            layout=layout,
        )

        # Player 4 at offset 598: out of bounds for team_id (must be skipped)
        # Player 5 at offset 585: team_id fits (585+4<=600) but attributes exceed db_len (must be skipped)
        struct.pack_into("<I", buf, 585, 100)

        ci = types.SimpleNamespace(
            team_to_club={100: (10, 0), 200: (999, 0), 999: (99, 0)},
            affiliate_team_to_club={200: (20, 0)},
        )
        pr = types.SimpleNamespace(
            layout=layout,
            record_offsets=(40, 200, 360, 440, 598, 585),
            ambiguous_positions=frozenset({2}),
            pindexes=(0, 1, 2, 3, 4, 5),
        )

        for as_memoryview in (False, True):
            raw_db: bytes | memoryview = memoryview(bytes(buf)) if as_memoryview else bytes(buf)

            class _Ctx:
                info = types.SimpleNamespace(
                    game_date=datetime.date(2026, 8, 1),
                    section_schemas={"game_db": 4000},
                    build="27.2.0",
                )

                @contextlib.contextmanager
                def section(self, _name: str) -> Any:
                    yield raw_db

                def club_index(self) -> Any:
                    return ci

                def player_records(self) -> Any:
                    return pr

            save = types.SimpleNamespace(_context=_Ctx())
            with _patch_fmsave_modules(stubs):
                out = adapter.extract_compact_club_benchmarks_fast(
                    save, pos_group_fn=self._pos_group
                )

            assert out is not None
            self.assertEqual(sorted(out.keys()), [10, 20])
            rec0 = adapter.COMPACT_BENCHMARK_RECORD_STRUCT.unpack_from(out[10], 0)
            # grp=0 (GK), wage=3200, pace=clamp(0->1), ..., finishing=clamp(24->20)
            self.assertEqual(rec0[0], 0)
            self.assertEqual(rec0[1], 3200)
            self.assertEqual(rec0[2], 1)
            self.assertEqual(rec0[3], 10)
            self.assertEqual(rec0[5], 20)
            self.assertEqual(rec0[6], 20)

            rec1 = adapter.COMPACT_BENCHMARK_RECORD_STRUCT.unpack_from(out[20], 0)
            # grp=2 (MID default), fallback wage=2100
            self.assertEqual(rec1[0], 2)
            self.assertEqual(rec1[1], 2100)
            self.assertEqual(rec1[2:], (14,) * 10)

    def test_edge_cases_budget_exit_and_error_fallback(self) -> None:
        # 1. Missing context
        self.assertIsNone(
            adapter.extract_compact_club_benchmarks_fast(object(), pos_group_fn=self._pos_group)
        )

        layout, stubs = self._build_layout_and_stubs()

        # 2. game_date is None
        class _NoDateCtx:
            info = types.SimpleNamespace(game_date=None, section_schemas={"game_db": 4000}, build="27.2.0")

        with _patch_fmsave_modules(stubs):
            self.assertIsNone(
                adapter.extract_compact_club_benchmarks_fast(
                    types.SimpleNamespace(_context=_NoDateCtx()), pos_group_fn=self._pos_group
                )
            )

        # 3. Empty offsets -> {}
        class _EmptyOffsetsCtx:
            info = types.SimpleNamespace(
                game_date=datetime.date(2026, 8, 1), section_schemas={"game_db": 4000}, build="27.2.0"
            )

            @contextlib.contextmanager
            def section(self, _name: str) -> Any:
                yield b""

            def club_index(self) -> Any:
                return types.SimpleNamespace(team_to_club={100: (10, 0)})

            def player_records(self) -> Any:
                return types.SimpleNamespace(
                    layout=layout, record_offsets=(), ambiguous_positions=frozenset(), pindexes=()
                )

        with _patch_fmsave_modules(stubs):
            self.assertEqual(
                adapter.extract_compact_club_benchmarks_fast(
                    types.SimpleNamespace(_context=_EmptyOffsetsCtx()), pos_group_fn=self._pos_group
                ),
                {},
            )

        # 4. Empty team_to_club -> None
        class _EmptyTeamsCtx(_EmptyOffsetsCtx):
            def club_index(self) -> Any:
                return types.SimpleNamespace(team_to_club={})

            def player_records(self) -> Any:
                return types.SimpleNamespace(
                    layout=layout, record_offsets=(0,), ambiguous_positions=frozenset(), pindexes=(0,)
                )

        with _patch_fmsave_modules(stubs):
            self.assertIsNone(
                adapter.extract_compact_club_benchmarks_fast(
                    types.SimpleNamespace(_context=_EmptyTeamsCtx()), pos_group_fn=self._pos_group
                )
            )

        # 5. Budget exceeded immediately (pos=0, budget_sec=0.0) -> None
        class _BudgetCtx(_EmptyOffsetsCtx):
            @contextlib.contextmanager
            def section(self, _name: str) -> Any:
                yield bytes(128)

            def player_records(self) -> Any:
                return types.SimpleNamespace(
                    layout=layout, record_offsets=(0,), ambiguous_positions=frozenset(), pindexes=(0,)
                )

        with _patch_fmsave_modules(stubs):
            self.assertIsNone(
                adapter.extract_compact_club_benchmarks_fast(
                    types.SimpleNamespace(_context=_BudgetCtx()),
                    pos_group_fn=self._pos_group,
                    budget_sec=0.0,
                )
            )

        # 6. Exception triggers record_fallback
        fallbacks: list[tuple[str, Exception]] = []

        class _BoomCtx:
            info = types.SimpleNamespace(
                game_date=datetime.date(2026, 8, 1), section_schemas={"game_db": 4000}, build="27.2.0"
            )

            @contextlib.contextmanager
            def section(self, _name: str) -> Any:
                raise RuntimeError("boom")
                yield b""  # pragma: no cover

        with _patch_fmsave_modules(stubs):
            res = adapter.extract_compact_club_benchmarks_fast(
                types.SimpleNamespace(_context=_BoomCtx()),
                pos_group_fn=self._pos_group,
                record_fallback=lambda step, exc: fallbacks.append((step, exc)),
            )
        self.assertIsNone(res)
        self.assertEqual(len(fallbacks), 1)
        self.assertEqual(fallbacks[0][0], "compact_division_benchmarks")


class TestLocateClubSuspensionsFast(unittest.TestCase):
    def test_standalone_attached_european_and_edge_cases(self) -> None:
        class _Scope(enum.Enum):
            DOMESTIC = "domestic"
            EUROPE = "europe"
            UNKNOWN = "unknown"

        @dataclasses.dataclass(frozen=True)
        class _SuspEntry:
            scope: Any
            scope_code: int
            scope_id: int | None
            issued: datetime.date
            e7: int

        # Entry layout: 16 bytes core: <BBHI4sI -> (marker=0xAA, scope_code, e7, scope_id, date4, pad)
        # fields_struct: <BBHI (8 bytes): idx 1=scope_code, idx 2=e7, idx 3=scope_id; issued_date_offset=8
        fields_struct = struct.Struct("<BBHI")
        search = types.SimpleNamespace(
            pattern=re.compile(b"\xAA\xBB"),
            pattern_offset=0,
            fields_struct=fields_struct,
            scope_id_index=3,
            scope_code_index=1,
            e7_index=2,
            scope_id_lower_bound=0,
            scope_id_upper_bound=10000,
            issued_date_offset=8,
            scope_by_code={0xBB: _Scope.DOMESTIC, 0xCC: _Scope.DOMESTIC},
            owner_back_offset=10,
        )
        layout = types.SimpleNamespace(
            parent_prefix=b"\xDE\xAD",
            entry_core_bytes=12,
            null_suffix=b"\x00\x00",
            linked_entry_bytes=20,
            linked_signature=((12, 0x55),),
            linked_flag_offset=13,
            linked_flag_values=(1,),
            linked_date_offset=14,
            european_signature=b"\xEE\xFF",
        )

        stubs = _make_stub_packages()
        mod_scan = types.ModuleType("fmsave._scan")
        mod_scan.decode_date = _decode_fm_date  # type: ignore[attr-defined]
        mod_models_susp = types.ModuleType("fmsave.models.suspensions")
        mod_models_susp.SuspensionScope = _Scope  # type: ignore[attr-defined]
        mod_readers_susp = types.ModuleType("fmsave.readers.suspensions")
        mod_readers_susp.SuspensionEntry = _SuspEntry  # type: ignore[attr-defined]
        mod_readers_susp._suspension_search = lambda _l: search  # type: ignore[attr-defined]
        mod_readers_susp._parent_search = lambda _l: (re.compile(re.escape(b"\xDE\xAD")), ((0, 0xCC),))  # type: ignore[attr-defined]
        mod_readers_susp._european_pattern = lambda _l: re.compile(re.escape(b"\xDE\xAD\x01\xEE\xFF"))  # type: ignore[attr-defined]
        stubs.update(
            {
                "fmsave._scan": mod_scan,
                "fmsave.models.suspensions": mod_models_susp,
                "fmsave.readers.suspensions": mod_readers_susp,
            }
        )

        d1 = datetime.date(2026, 9, 10)
        d2 = datetime.date(2026, 9, 15)
        d3 = datetime.date(2026, 9, 20)
        buf = bytearray(400)

        # Player 0 window: offsets[0]=20 -> win_start=10; offsets[1]=250 -> win_end=240
        # 1a. Standalone valid at offset 20
        fields_struct.pack_into(buf, 20, 0xAA, 0xBB, 2, 500)
        buf[28:32] = _encode_fm_date(d1)
        # 1b. Standalone out-of-range scope_id at offset 45 (skipped)
        fields_struct.pack_into(buf, 45, 0xAA, 0xBB, 1, 99999)
        buf[53:57] = _encode_fm_date(d1)
        # 1c. Standalone invalid date at offset 65 (skipped)
        fields_struct.pack_into(buf, 65, 0xAA, 0xBB, 1, 500)
        buf[73:77] = b"\x00\x00\x00\x00"

        # 2a. Parent with count=0 at offset 85 (skipped)
        buf[85:88] = b"\xDE\xAD\x00"
        # 2b. Parent with count=2 at offset 95: entry 1 has null_suffix (not linked), entry 2 is linked
        buf[95:98] = b"\xDE\xAD\x02"
        # Entry 1 at 98..112 (12 core + 2 null_suffix)
        fields_struct.pack_into(buf, 98, 0xCC, 0xCC, 1, 600)
        buf[106:110] = _encode_fm_date(d2)
        buf[110:112] = b"\x00\x00"
        # Entry 2 at 112..132 (linked_entry_bytes=20)
        fields_struct.pack_into(buf, 112, 0xCC, 0xCC, 3, 601)
        buf[120:124] = _encode_fm_date(d2)
        buf[124] = 0x55
        buf[125] = 1
        buf[126:130] = _encode_fm_date(d2)
        # 2c. Parent with bad core signature at offset 140 (aborted)
        buf[140:143] = b"\xDE\xAD\x01"
        buf[143] = 0x99

        # 3. Singleton European entry at offset 170 (prefix len 3 -> entry at 173)
        buf[170:175] = b"\xDE\xAD\x01\xEE\xFF"
        fields_struct.pack_into(buf, 173, 0xEE, 0xFF, 4, 0)
        buf[181:185] = _encode_fm_date(d3)

        pr = types.SimpleNamespace(record_offsets=(20, 250, 250))

        with _patch_fmsave_modules(stubs):
            # Empty matching_positions -> {}
            self.assertEqual(adapter.locate_club_suspensions_fast(bytes(buf), pr, [], layout), {})
            # Position 0 has 3 entries sorted by offset; position 1 has win_end <= win_start (240 <= 240)
            res = adapter.locate_club_suspensions_fast(bytes(buf), pr, [0, 1], layout)

        self.assertEqual(list(res.keys()), [0])
        entries = res[0]
        self.assertEqual(len(entries), 3)
        self.assertEqual(entries[0].scope, _Scope.DOMESTIC)
        self.assertEqual(entries[0].scope_id, 500)
        self.assertEqual(entries[1].scope, _Scope.DOMESTIC)
        self.assertEqual(entries[1].scope_id, 601)
        self.assertEqual(entries[2].scope, _Scope.EUROPE)
        self.assertIsNone(entries[2].scope_id)
        self.assertEqual(entries[2].issued, d3)


class TestExtractClubPlayersFast(unittest.TestCase):
    def _build_stubs(
        self,
        *,
        susp_by_pos: dict[int, tuple[Any, ...]] | None = None,
        raise_on_comp_names: bool = False,
        raise_on_staff_layout: bool = False,
        raise_on_decode_amb: bool = False,
        raise_on_loan_decode: bool = False,
    ) -> dict[str, types.ModuleType]:
        stubs = _make_stub_packages()

        contract_layout = types.SimpleNamespace(
            tag=b"\x01\x00l\x07",
            selector_offset=5,
            team_id_offset=9,
            chain_window_start_offset=-10,
            wage_offset=13,
            expiry_offset=None,
        )
        mod_layouts = types.ModuleType("fmsave._layouts")
        mod_layouts.ContractLayout = type("ContractLayout", (), {})  # type: ignore[attr-defined]
        mod_layouts.PersonBlockLayout = type("PersonBlockLayout", (), {})  # type: ignore[attr-defined]
        mod_layouts.SuspensionLayout = type("SuspensionLayout", (), {})  # type: ignore[attr-defined]

        def _find_layout(cls: Any, *_a: Any, **_kw: Any) -> Any:
            if cls is mod_layouts.ContractLayout:
                return types.SimpleNamespace(layout=contract_layout)
            return types.SimpleNamespace(layout=types.SimpleNamespace())

        mod_layouts.find_layout = _find_layout  # type: ignore[attr-defined]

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
            on_loan: bool = False
            loan_parent_club_uid: int | None = None

        mod_models_players = types.ModuleType("fmsave.models.players")
        mod_models_players.Player = _Player  # type: ignore[attr-defined]

        class _Table:
            def __init__(self, rows: tuple[Any, ...], model: Any) -> None:
                self.rows = rows
                self.model = model

        mod_table = types.ModuleType("fmsave.table")
        mod_table.Table = _Table  # type: ignore[attr-defined]

        mod_pscan = types.ModuleType("fmsave.readers.player_scan")
        mod_pscan.window_end = _stub_window_end  # type: ignore[attr-defined]

        class _Decoder:
            def __init__(self) -> None:
                self.person_decoder = types.SimpleNamespace(last_block_start=12)

            def closing_header(self, *_a: Any, **_kw: Any) -> int:
                return 0

            def decode_person(self, *_a: Any, **_kw: Any) -> None:
                if raise_on_decode_amb:
                    raise ValueError("corrupt ambiguous person")

            def decode(self, game_db: bytes, rec_off: int, *_a: Any, **_kw: Any) -> tuple[Any, None]:
                if rec_off == 200 and raise_on_loan_decode:
                    raise ValueError("corrupt loan player")
                if rec_off == 20:
                    return _Player(uid=1001, name="Squad One", club_uid=50), None
                if rec_off == 200:
                    return (
                        _Player(
                            uid=2002,
                            name="Loaned Out",
                            club_uid=99,
                            on_loan=True,
                            loan_parent_club_uid=50,
                        ),
                        None,
                    )
                return _Player(uid=3003, name="Not Ours", club_uid=88), None

        mod_players = types.ModuleType("fmsave.readers.players")
        mod_players.build_player_decoder = lambda *_a, **_kw: _Decoder()  # type: ignore[attr-defined]

        mod_hist = types.ModuleType("fmsave.readers.season_history")
        mod_hist.find_history_layout = lambda *_a: types.SimpleNamespace()  # type: ignore[attr-defined]
        mod_hist.history_selector = lambda _db, _lbs, rec_off, *_a: rec_off + 7  # type: ignore[attr-defined]

        mod_susp = types.ModuleType("fmsave.readers.suspensions")
        mod_susp.named_entries = lambda by_pos, name_for: (  # type: ignore[attr-defined]
            {k: tuple(f"{name_for(1)}:{x}" for x in v) for k, v in by_pos.items()}
            if not raise_on_comp_names
            else (_ for _ in ()).throw(RuntimeError("comp_names_boom"))
        )

        mod_staff = types.ModuleType("fmsave.readers.staff")
        if raise_on_staff_layout:
            mod_staff.find_staff_layouts = lambda *_a: (_ for _ in ()).throw(RuntimeError("no staff"))  # type: ignore[attr-defined]
        else:
            mod_staff.find_staff_layouts = lambda *_a: types.SimpleNamespace(staff=None)  # type: ignore[attr-defined]

        stubs.update(
            {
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
        )
        return stubs

    def test_decodes_club_players_ambiguous_selectors_loans_out_and_caches(self) -> None:
        buf = bytearray(360)
        # Pos 0 (off 20): club player (team 101)
        struct.pack_into("<I", buf, 20, 101)
        # Pos 1 (off 100): ambiguous position
        struct.pack_into("<I", buf, 100, 101)
        # Pos 2 (off 200): loaned-out player currently at other team 202, with club 50 contract tag at 220
        struct.pack_into("<I", buf, 200, 202)
        buf[220:224] = b"\x01\x00l\x07"
        struct.pack_into("<II", buf, 225, 3, 101)  # sel = pindex 2 + 1, team_id = 101
        # Pos 3 (off 300): other club player (team 202) with contract tag at 310 (not on loan from us)
        struct.pack_into("<I", buf, 300, 202)
        buf[310:314] = b"\x01\x00l\x07"
        struct.pack_into("<II", buf, 315, 4, 101)

        ci = types.SimpleNamespace(
            team_to_club={101: (50, 0), 202: (99, 0)},
            clubs=(types.SimpleNamespace(uid=50, parent_club_uid=None),),
            record_spans=(),
        )
        pr = types.SimpleNamespace(
            layout=types.SimpleNamespace(team_id_offset=0),
            record_offsets=(20, 100, 200, 300),
            ambiguous_positions=frozenset({1}),
            pindexes=(0, 1, 2, 3),
            uids=(1001, 9999, 2002, 3003),
            position_by_pindex={0: 0, 2: 2, 3: 3},
        )

        class _Ctx:
            info = types.SimpleNamespace(
                game="FM27",
                game_date=datetime.date(2026, 8, 1),
                section_schemas={"game_db": 4000},
                build="27.2.0",
                file_name="test.fm",
            )
            competition_names = True

            def __init__(self) -> None:
                self._cache: dict[str, Any] = {}

            @contextlib.contextmanager
            def section(self, _name: str) -> Any:
                yield bytes(buf)

            def club_index(self) -> Any:
                return ci

            def player_records(self) -> Any:
                return pr

            def name_pools(self) -> Any:
                return types.SimpleNamespace()

            def competition_index(self) -> Any:
                return types.SimpleNamespace(name_for=lambda _cid: "Premier League")

        ctx = _Ctx()
        save = types.SimpleNamespace(_context=ctx, competitions=lambda: [])
        state: dict[str, Any] = {"fast_sync": True}
        stubs = self._build_stubs(raise_on_staff_layout=True)
        fallbacks: list[str] = []

        with (
            _patch_fmsave_modules(stubs),
            unittest.mock.patch.object(
                adapter, "locate_club_suspensions_fast", return_value={0: ("ban1",)}
            ),
        ):
            players = adapter.extract_club_players_fast(
                save,
                50,
                state,
                record_fallback=lambda step, _exc: fallbacks.append(step),
            )

        assert players is not None
        self.assertEqual([p.uid for p in players], [1001])
        self.assertEqual([p.uid for p in state["raw_loans_out"]], [2002])
        self.assertEqual(state["loans_out_pos_by_uid"], {2002: 2})
        self.assertIn("players_table", ctx._cache)
        self.assertEqual(ctx._cache["hist_sel"], {1001: 27, 2002: 207})
        self.assertEqual(ctx._cache["omitted_hist_sel"], frozenset({107}))
        self.assertIn("shared_contract_staff_layout", fallbacks)

    def test_early_returns_and_fallback_branches(self) -> None:
        self.assertIsNone(adapter.extract_club_players_fast(object(), 50, {}))
        self.assertIsNone(adapter.extract_club_players_fast(types.SimpleNamespace(_context=object()), None, {}))

        stubs = self._build_stubs(raise_on_comp_names=True, raise_on_decode_amb=True, raise_on_loan_decode=True)
        buf = bytearray(320)
        struct.pack_into("<I", buf, 20, 101)
        struct.pack_into("<I", buf, 100, 101)
        struct.pack_into("<I", buf, 200, 202)

        ci = types.SimpleNamespace(team_to_club={101: (50, 0), 202: (99, 0)}, clubs=(), record_spans=())
        pr = types.SimpleNamespace(
            layout=types.SimpleNamespace(team_id_offset=0),
            record_offsets=(20, 100, 200),
            ambiguous_positions=frozenset({1}),
            pindexes=(0, 1, 2),
            uids=(1001, 9999, 2002),
            position_by_pindex={0: 0, 2: 2},
        )

        class _Ctx:
            info = types.SimpleNamespace(
                game="FM27",
                game_date=datetime.date(2026, 8, 1),
                section_schemas={"game_db": 4000},
                build="27.2.0",
                file_name="test.fm",
            )
            competition_names = True
            _cache: dict[str, Any] = {}

            @contextlib.contextmanager
            def section(self, _name: str) -> Any:
                yield bytes(buf)

            def club_index(self) -> Any:
                return ci

            def player_records(self) -> Any:
                return pr

            def name_pools(self) -> Any:
                return types.SimpleNamespace()

            def competition_index(self) -> Any:
                return types.SimpleNamespace(name_for=lambda _cid: "League")

        fallbacks: list[str] = []
        state: dict[str, Any] = {
            "shared_contract_index": {
                "club_uid": 50,
                "club_team_ids": frozenset({101}),
                "club_loan_tag_offsets": [220],
            }
        }
        buf[225:229] = struct.pack("<I", 3)

        save = types.SimpleNamespace(_context=_Ctx(), competitions=lambda: [])
        with (
            _patch_fmsave_modules(stubs),
            unittest.mock.patch.object(
                adapter, "locate_club_suspensions_fast", return_value={0: ("ban1",)}
            ),
        ):
            players = adapter.extract_club_players_fast(
                save,
                50,
                state,
                record_fallback=lambda step, _exc: fallbacks.append(step),
            )
        assert players is not None
        self.assertIn("players_suspension_names", fallbacks)
        self.assertEqual(state["raw_loans_out"], [])

        # Outer exception fallback
        class _BoomCtx:
            info = types.SimpleNamespace(game_date=datetime.date(2026, 8, 1), section_schemas={}, build="27.2.0")

            @contextlib.contextmanager
            def section(self, _name: str) -> Any:
                raise RuntimeError("section error")
                yield b""  # pragma: no cover

        outer_fb: list[str] = []
        with _patch_fmsave_modules(stubs):
            self.assertIsNone(
                adapter.extract_club_players_fast(
                    types.SimpleNamespace(_context=_BoomCtx()),
                    50,
                    {},
                    record_fallback=lambda step, _exc: outer_fb.append(step),
                )
            )
        self.assertEqual(outer_fb, ["players"])


class TestExtractManagerShortlistFast(unittest.TestCase):
    def test_filtering_dedup_decode_errors_and_warning_fallback(self) -> None:
        self.assertEqual(
            adapter.extract_manager_shortlist_fast(
                object(),
                50,
                datetime.date(2026, 8, 1),
                {},
                squad_uids=set(),
                nation_lookup={},
                scan_shortlist_entries=lambda _hb, _pm: [],
                build_shortlist_target=lambda *_a: None,
            ),
            [],
        )

        stubs = _make_stub_packages()
        mod_layouts = types.ModuleType("fmsave._layouts")
        mod_layouts.ContractLayout = object  # type: ignore[attr-defined]
        mod_layouts.PersonBlockLayout = object  # type: ignore[attr-defined]
        mod_layouts.find_layout = lambda *_a, **_kw: types.SimpleNamespace(layout=object())  # type: ignore[attr-defined]
        mod_save = types.ModuleType("fmsave._save")
        mod_save.GAME_DB_SECTION = "game_db"  # type: ignore[attr-defined]
        mod_common = types.ModuleType("fmsave.readers._common")
        mod_common.HUMANS_SECTION = "humans"  # type: ignore[attr-defined]
        mod_pscan = types.ModuleType("fmsave.readers.player_scan")
        mod_pscan.window_end = _stub_window_end  # type: ignore[attr-defined]

        by_off = {
            10: types.SimpleNamespace(uid=101, club_uid=99, team_id=999, name="Valid Target"),
            20: types.SimpleNamespace(uid=101, club_uid=99, team_id=999, name="Duplicate UID"),
            30: types.SimpleNamespace(uid=202, club_uid=99, team_id=999, name="In Squad"),
            40: types.SimpleNamespace(uid=303, club_uid=50, team_id=888, name="Own Club"),
            50: types.SimpleNamespace(uid=404, club_uid=77, team_id=100, name="Own Team"),
            60: types.SimpleNamespace(uid=505, club_uid=88, team_id=777, name="Filtered Builder"),
        }

        class _Decoder:
            def decode(self, _db: bytes, off: int, *_a: Any, **_kw: Any) -> tuple[Any, None]:
                if off == 70:
                    raise ValueError("bad decode")
                return by_off[off], None

        mod_players = types.ModuleType("fmsave.readers.players")
        mod_players.build_player_decoder = lambda *_a, **_kw: _Decoder()  # type: ignore[attr-defined]
        stubs.update(
            {
                "fmsave._layouts": mod_layouts,
                "fmsave._save": mod_save,
                "fmsave.readers._common": mod_common,
                "fmsave.readers.player_scan": mod_pscan,
                "fmsave.readers.players": mod_players,
            }
        )

        pr = types.SimpleNamespace(
            layout=object(),
            record_offsets=(10, 20, 30, 40, 50, 60, 70, 80),
            ambiguous_positions=frozenset({7}),
            position_by_pindex={i: i for i in range(8)},
        )

        class _Ctx:
            info = types.SimpleNamespace(
                game_date=datetime.date(2026, 8, 1),
                section_schemas={"game_db": 4000},
                build="27.2.0",
                file_name="test.fm",
            )

            @contextlib.contextmanager
            def section(self, name: str) -> Any:
                yield b"HUMANS_DATA" if name == "humans" else bytes(120)

            def club_index(self) -> Any:
                return types.SimpleNamespace(team_to_club={100: (50, 0)})

            def player_records(self) -> Any:
                return pr

            def name_pools(self) -> Any:
                return types.SimpleNamespace()

        entries = [
            (1, "2026-08-01"),  # pos 0 -> valid
            (2, "2026-08-01"),  # pos 1 -> duplicate uid
            (3, "2026-08-01"),  # pos 2 -> in squad_uids
            (4, "2026-08-01"),  # pos 3 -> own club_uid
            (5, "2026-08-01"),  # pos 4 -> own team_id
            (6, "2026-08-01"),  # pos 5 -> build_shortlist_target returns None
            (7, "2026-08-01"),  # pos 6 -> decode raises ValueError
            (8, "2026-08-01"),  # pos 7 -> ambiguous
            (999, "2026-08-01"),  # missing pos
        ]

        with _patch_fmsave_modules(stubs):
            out = adapter.extract_manager_shortlist_fast(
                types.SimpleNamespace(_context=_Ctx()),
                50,
                None,
                {"club_team_ids": {100}},
                squad_uids={202},
                nation_lookup={1: "England"},
                scan_shortlist_entries=lambda _hb, _pm: entries,
                build_shortlist_target=lambda p, _clk, _nl, dt: (
                    None if p.uid == 505 else {"uid": p.uid, "name": p.name, "added": dt}
                ),
            )
        self.assertEqual(out, [{"uid": 101, "name": "Valid Target", "added": "2026-08-01"}])

        # Empty humans section -> []
        class _EmptyHumansCtx(_Ctx):
            @contextlib.contextmanager
            def section(self, name: str) -> Any:
                yield b"" if name == "humans" else bytes(120)

        with _patch_fmsave_modules(stubs):
            self.assertEqual(
                adapter.extract_manager_shortlist_fast(
                    types.SimpleNamespace(_context=_EmptyHumansCtx()),
                    50,
                    datetime.date(2026, 8, 1),
                    {},
                    squad_uids=set(),
                    nation_lookup={},
                    scan_shortlist_entries=lambda _hb, _pm: entries,
                    build_shortlist_target=lambda *_a: {"ok": True},
                ),
                [],
            )

        # Warning fallback on exception
        warnings: list[str] = []

        class _BoomCtx(_Ctx):
            @contextlib.contextmanager
            def section(self, _name: str) -> Any:
                raise RuntimeError("humans unreadable")
                yield b""  # pragma: no cover

        with _patch_fmsave_modules(stubs):
            res = adapter.extract_manager_shortlist_fast(
                types.SimpleNamespace(_context=_BoomCtx()),
                50,
                datetime.date(2026, 8, 1),
                {},
                squad_uids=set(),
                nation_lookup={},
                scan_shortlist_entries=lambda _hb, _pm: [],
                build_shortlist_target=lambda *_a: None,
                record_warning=warnings.append,
            )
        self.assertEqual(res, [])
        self.assertEqual(warnings, ["shortlist_extract: RuntimeError"])


class TestExtractClubInjuriesFast(unittest.TestCase):
    def test_active_dedup_cap_missing_section_and_fallbacks(self) -> None:
        self.assertIsNone(
            adapter.extract_club_injuries_fast(
                object(),
                50,
                set(),
                datetime.date(2026, 8, 1),
                {},
                format_dmy=lambda d: d.isoformat() if d else None,
                injury_dedup_key=lambda r: (r["playerUid"], r["typeName"], r["date"] or ""),
            )
        )

        # Row format: 12 bytes: <II4s (selector, subject_type_id, fm_date)
        row_struct = struct.Struct("<II")
        layout = types.SimpleNamespace(
            array_strides=(12,),
            typed_array_index=0,
            date_offset=8,
        )
        typed_fields = types.SimpleNamespace(
            fields_struct=row_struct,
            selector_index=0,
            subject_index=1,
        )

        stubs = _make_stub_packages()
        mod_save = types.ModuleType("fmsave._save")
        mod_save.INJURY_MANAGER_SECTION = "injury_manager"  # type: ignore[attr-defined]
        mod_scan = types.ModuleType("fmsave._scan")
        mod_scan.decode_date = _decode_fm_date  # type: ignore[attr-defined]
        mod_inj = types.ModuleType("fmsave.readers.injuries")
        mod_inj._NO_TEAM = -1  # type: ignore[attr-defined]
        mod_inj._typed_row_fields = lambda _l: typed_fields  # type: ignore[attr-defined]
        mod_inj.find_injury_manager_layout = lambda *_a: layout  # type: ignore[attr-defined]
        mod_inj.walk_injury_manager = lambda sec, _l, _fn: types.SimpleNamespace(  # type: ignore[attr-defined]
            typed_offset=0, typed_rows=len(sec) // 12
        )
        stubs.update(
            {
                "fmsave._save": mod_save,
                "fmsave._scan": mod_scan,
                "fmsave.readers.injuries": mod_inj,
            }
        )

        game_date = datetime.date(2026, 8, 10)
        buf = bytearray()
        # 1. Unknown player (pidx=99) -> skipped
        buf += row_struct.pack(100, 1) + _encode_fm_date(datetime.date(2026, 8, 20))
        # 2. Past injury (pidx=0, return 2026-08-01 < game_date) -> skipped
        buf += row_struct.pack(1, 1) + _encode_fm_date(datetime.date(2026, 8, 1))
        # 3. Active injury (pidx=0, type 1="Hamstring", return 2026-08-25)
        buf += row_struct.pack(1, 1) + _encode_fm_date(datetime.date(2026, 8, 25))
        # 4. Duplicate of #3 -> skipped
        buf += row_struct.pack(1, 1) + _encode_fm_date(datetime.date(2026, 8, 25))
        # 5. Active injury with unknown type 999 -> "Injury"
        buf += row_struct.pack(2, 999) + _encode_fm_date(datetime.date(2026, 9, 1))

        class _Ctx:
            info = types.SimpleNamespace(
                section_schemas={"injury_manager": 1},
                build="27.2.0",
                file_name="test.fm",
            )

            @contextlib.contextmanager
            def section(self, _name: str) -> Any:
                yield bytes(buf)

        pindex_map = {
            0: types.SimpleNamespace(uid=1001, name="Player A"),
            1: types.SimpleNamespace(uid=1002, name="Player B"),
        }
        save = types.SimpleNamespace(
            _context=_Ctx(),
            injury_types=lambda: [types.SimpleNamespace(id=1, name="Hamstring")],
        )

        with _patch_fmsave_modules(stubs):
            rows = adapter.extract_club_injuries_fast(
                save,
                50,
                {1001, 1002},
                game_date,
                {"squad_pindex_map": pindex_map},
                format_dmy=lambda d: d.strftime("%d/%m/%Y") if d else None,
                injury_dedup_key=lambda r: (r["playerUid"], r["typeName"], r["date"] or ""),
            )

        assert rows is not None
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]["typeName"], "Hamstring")
        self.assertEqual(rows[0]["expectedReturn"], "25/08/2026")
        self.assertEqual(rows[1]["typeName"], "Injury")

        # Missing section -> []
        class _NoSecCtx(_Ctx):
            info = types.SimpleNamespace(section_schemas={}, build="27.2.0", file_name="test.fm")

        with _patch_fmsave_modules(stubs):
            self.assertEqual(
                adapter.extract_club_injuries_fast(
                    types.SimpleNamespace(_context=_NoSecCtx()),
                    50,
                    set(),
                    game_date,
                    {"squad_pindex_map": pindex_map},
                    format_dmy=lambda d: str(d),
                    injury_dedup_key=lambda r: (r["playerUid"], r["typeName"], r["date"] or ""),
                ),
                [],
            )

        # injury_types() failure records injuries_types fallback and still decodes rows
        fb: list[str] = []
        save_bad_types = types.SimpleNamespace(
            _context=_Ctx(),
            injury_types=lambda: (_ for _ in ()).throw(RuntimeError("no types")),
        )
        with _patch_fmsave_modules(stubs):
            rows_fb = adapter.extract_club_injuries_fast(
                save_bad_types,
                50,
                set(),
                game_date,
                {"squad_pindex_map": pindex_map},
                format_dmy=lambda d: str(d),
                injury_dedup_key=lambda r: (r["playerUid"], r["typeName"], r["date"] or ""),
                record_fallback=lambda step, _exc: fb.append(step),
            )
        assert rows_fb is not None
        self.assertEqual(fb, ["injuries_types"])
        self.assertEqual(rows_fb[0]["typeName"], "Injury")

        # Outer exception fallback
        class _BoomCtx(_Ctx):
            @contextlib.contextmanager
            def section(self, _name: str) -> Any:
                raise RuntimeError("corrupt")
                yield b""  # pragma: no cover

        fb2: list[str] = []
        with _patch_fmsave_modules(stubs):
            self.assertIsNone(
                adapter.extract_club_injuries_fast(
                    types.SimpleNamespace(_context=_BoomCtx(), injury_types=lambda: []),
                    50,
                    set(),
                    game_date,
                    {"squad_pindex_map": pindex_map},
                    format_dmy=lambda d: str(d),
                    injury_dedup_key=lambda r: (r["playerUid"], r["typeName"], r["date"] or ""),
                    record_fallback=lambda step, _exc: fb2.append(step),
                )
            )
        self.assertEqual(fb2, ["injuries"])

    def test_typed_injuries_without_return_date_or_game_date_are_active_and_deduped(self) -> None:
        row_struct = struct.Struct("<II")
        layout = types.SimpleNamespace(
            array_strides=(12,),
            typed_array_index=0,
            date_offset=8,
        )
        typed_fields = types.SimpleNamespace(
            fields_struct=row_struct,
            selector_index=0,
            subject_index=1,
        )

        stubs = _make_stub_packages()
        mod_save = types.ModuleType("fmsave._save")
        mod_save.INJURY_MANAGER_SECTION = "injury_manager"  # type: ignore[attr-defined]
        mod_scan = types.ModuleType("fmsave._scan")
        mod_scan.decode_date = _decode_fm_date  # type: ignore[attr-defined]
        mod_inj = types.ModuleType("fmsave.readers.injuries")
        mod_inj._NO_TEAM = -1  # type: ignore[attr-defined]
        mod_inj._typed_row_fields = lambda _l: typed_fields  # type: ignore[attr-defined]
        mod_inj.find_injury_manager_layout = lambda *_a: layout  # type: ignore[attr-defined]
        mod_inj.walk_injury_manager = lambda sec, _l, _fn: types.SimpleNamespace(  # type: ignore[attr-defined]
            typed_offset=0, typed_rows=len(sec) // 12
        )
        stubs.update(
            {
                "fmsave._save": mod_save,
                "fmsave._scan": mod_scan,
                "fmsave.readers.injuries": mod_inj,
            }
        )

        game_date = datetime.date(2026, 8, 10)
        unset_date_bytes = struct.pack("<HH", 0, 0)  # decodes to None
        buf = bytearray()
        # 1. Active typed injury with unset return date (inj_date=None) -> active
        buf += row_struct.pack(1, 1) + unset_date_bytes
        # 2. Duplicate of #1 -> deduplicated
        buf += row_struct.pack(1, 1) + unset_date_bytes
        # 3. Future return date -> active
        buf += row_struct.pack(2, 2) + _encode_fm_date(datetime.date(2026, 9, 1))
        # 4. Expired return date -> filtered out when game_date is set, kept when game_date is None
        buf += row_struct.pack(2, 1) + _encode_fm_date(datetime.date(2026, 8, 1))

        class _Ctx:
            info = types.SimpleNamespace(
                section_schemas={"injury_manager": 1},
                build="27.2.0",
                file_name="test.fm",
            )

            @contextlib.contextmanager
            def section(self, _name: str) -> Any:
                yield bytes(buf)

        pindex_map = {
            0: types.SimpleNamespace(uid=1001, name="Player A"),
            1: types.SimpleNamespace(uid=1002, name="Player B"),
        }
        save = types.SimpleNamespace(
            _context=_Ctx(),
            injury_types=lambda: [
                types.SimpleNamespace(id=1, name="Cruciate Ligament"),
                types.SimpleNamespace(id=2, name="Ankle Sprain"),
            ],
        )

        with _patch_fmsave_modules(stubs):
            rows_with_gd = adapter.extract_club_injuries_fast(
                save,
                50,
                {1001, 1002},
                game_date,
                {"squad_pindex_map": pindex_map},
                format_dmy=lambda d: d.strftime("%d/%m/%Y") if d else None,
                injury_dedup_key=lambda r: (r["playerUid"], r["typeName"].lower(), r["expectedReturn"] or r["date"] or ""),
            )
            rows_without_gd = adapter.extract_club_injuries_fast(
                save,
                50,
                {1001, 1002},
                None,
                {"squad_pindex_map": pindex_map},
                format_dmy=lambda d: d.strftime("%d/%m/%Y") if d else None,
                injury_dedup_key=lambda r: (r["playerUid"], r["typeName"].lower(), r["expectedReturn"] or r["date"] or ""),
            )
            # Incomparable game_date triggers TypeError -> defaults to active (matching _injury_row_state)
            rows_type_err = adapter.extract_club_injuries_fast(
                save,
                50,
                {1001, 1002},
                "2026-08-10",
                {"squad_pindex_map": pindex_map},
                format_dmy=lambda d: d.strftime("%d/%m/%Y") if d else None,
                injury_dedup_key=lambda r: (r["playerUid"], r["typeName"].lower(), r["expectedReturn"] or r["date"] or ""),
            )

        assert rows_with_gd is not None
        self.assertEqual(len(rows_with_gd), 2)
        self.assertEqual(rows_with_gd[0]["playerUid"], 1001)
        self.assertEqual(rows_with_gd[0]["typeName"], "Cruciate Ligament")
        self.assertIsNone(rows_with_gd[0]["date"])
        self.assertIsNone(rows_with_gd[0]["expectedReturn"])
        self.assertEqual(rows_with_gd[1]["playerUid"], 1002)
        self.assertEqual(rows_with_gd[1]["expectedReturn"], "01/09/2026")

        assert rows_without_gd is not None
        self.assertEqual(len(rows_without_gd), 3)
        assert rows_type_err is not None
        self.assertEqual(len(rows_type_err), 3)


class TestExtractClubFacilitiesFast(unittest.TestCase):
    def test_facilities_formatting_span_selection_and_fallbacks(self) -> None:
        self.assertIsNone(
            adapter.extract_club_facilities_fast(object(), 50, format_facility_rating=str)
        )

        captured: dict[str, Any] = {}
        stubs = _make_stub_packages()
        mod_save = types.ModuleType("fmsave._save")
        mod_save.GAME_DB_SECTION = "game_db"  # type: ignore[attr-defined]
        mod_fin = types.ModuleType("fmsave.readers.finances")
        mod_fin.find_finance_layouts = lambda *_a: types.SimpleNamespace(for_clubs=lambda _ci: "fin_l")  # type: ignore[attr-defined]
        mod_fac = types.ModuleType("fmsave.readers.facilities")

        def _read_club_facilities(
            _db: bytes,
            mini_clubs: Any,
            facility_spans: tuple[Any, ...],
            *_a: Any,
            **_kw: Any,
        ) -> tuple[list[Any], dict[str, Any]]:
            captured["span_count"] = len(facility_spans)
            captured["club_count"] = len(mini_clubs.clubs)
            return captured["rows_to_return"], {}

        mod_fac.find_facility_layout = lambda *_a: "fac_l"  # type: ignore[attr-defined]
        mod_fac.read_club_facilities = _read_club_facilities  # type: ignore[attr-defined]
        stubs.update(
            {
                "fmsave._save": mod_save,
                "fmsave.readers.finances": mod_fin,
                "fmsave.readers.facilities": mod_fac,
            }
        )

        spans = (
            types.SimpleNamespace(club_uid=50, record_start=0, record_end=100),
            types.SimpleNamespace(club_uid=99, record_start=100, record_end=200),
        )
        ci = types.SimpleNamespace(
            club_by_uid={50: types.SimpleNamespace(uid=50)},
            table_layout=None,
            uid_by_club_index={},
        )

        class _Ctx:
            info = types.SimpleNamespace(section_schemas={"game_db": 4000}, build="27.2.0")

            @contextlib.contextmanager
            def section(self, _name: str) -> Any:
                yield b"DB"

            def club_index(self) -> Any:
                return ci

            def own_club_record_spans(self) -> Any:
                return spans

        # Case 1: uses fallback `training` and `youth` attributes, two spans
        captured["rows_to_return"] = [
            types.SimpleNamespace(
                corporate_facilities=16,
                training_facilities=None,
                training=18,
                youth_facilities=None,
                youth=15,
                academy_coaching=17,
                youth_recruitment=14,
            )
        ]
        with _patch_fmsave_modules(stubs):
            res = adapter.extract_club_facilities_fast(
                types.SimpleNamespace(_context=_Ctx()),
                50,
                format_facility_rating=lambda v: f"R{v}" if v is not None else None,
            )
        self.assertEqual(
            res,
            {
                "corporate": "R16",
                "training": "R18",
                "youth": "R15",
                "academyCoaching": "R17",
                "youthRecruitment": "R14",
            },
        )
        self.assertEqual(captured["span_count"], 2)
        self.assertEqual(captured["club_count"], 1)

        # Case 2: missing club -> None
        with _patch_fmsave_modules(stubs):
            self.assertIsNone(
                adapter.extract_club_facilities_fast(
                    types.SimpleNamespace(_context=_Ctx()),
                    999,
                    format_facility_rating=lambda v: str(v) if v is not None else None,
                )
            )

        # Case 3: exception -> record_fallback
        fb: list[str] = []

        class _BoomCtx(_Ctx):
            @contextlib.contextmanager
            def section(self, _name: str) -> Any:
                raise RuntimeError("fac boom")
                yield b""  # pragma: no cover

        with _patch_fmsave_modules(stubs):
            self.assertIsNone(
                adapter.extract_club_facilities_fast(
                    types.SimpleNamespace(_context=_BoomCtx()),
                    50,
                    format_facility_rating=str,
                    record_fallback=lambda step, _exc: fb.append(step),
                )
            )
        self.assertEqual(fb, ["facilities"])


class TestExtractClubMatchStatsFast(unittest.TestCase):
    def test_walks_match_windows_filters_and_formats_ratings(self) -> None:
        self.assertIsNone(
            adapter.extract_club_match_stats_fast(
                object(),
                {},
                format_iso=lambda d: d.isoformat(),
                format_match_position_code=lambda **_kw: None,
            )
        )

        # Binary layout:
        # parent: b"\xFA\xFB" + <B child_count (parent_header_bytes=3, parent_count_offset=2)
        # list header: b"\x11\x22" + <HH (team, count) -> list_header_bytes=6, list_header_struct unpacks at list_at+0 via <2xHH
        # match record (12 bytes): 4s date + <HHBBH (opp_team, comp_id, rating_raw, goals, pos_mask)
        header_struct = struct.Struct("<4xHH")
        list_header_struct = struct.Struct("<2xHH")
        rec_struct = struct.Struct("<4sHHBBH")

        layout = types.SimpleNamespace(
            nonempty_supported=True,
            position_bits=(1, 2),
            rating_scale=10.0,
            years_before_clock=1,
            years_after_clock=1,
            parent_header_bytes=3,
            parent_count_offset=2,
            list_markers=(b"\x11\x22",),
        )
        search = types.SimpleNamespace(
            owner_back_offset=0,
            header_bytes=12,
            list_header_bytes=6,
            list_header_struct=list_header_struct,
            header_struct=header_struct,
            date_offset=0,
            opponent_team_id_index=0,
            competition_id_index=1,
            lowest_team_id=1,
            highest_team_id=5000,
            lowest_competition_id=1,
            highest_competition_id=500,
            parent_pattern=re.compile(b"\xFA\xFB"),
        )

        def _read_match_record(game_db: bytes, at: int, _search: Any, end: int) -> tuple[Any, int] | None:
            if at + 12 > end:
                return None
            raw_date, opp_tid, comp_id, rating_raw, goals, pos_mask = rec_struct.unpack_from(game_db, at)
            dt = _decode_fm_date(raw_date, 0)
            if dt is None:
                return None
            return (
                types.SimpleNamespace(
                    date=dt,
                    opponent_team_id=opp_tid,
                    competition_id=comp_id,
                    has_stats=(rating_raw != 255),
                    rating_raw=rating_raw,
                    goals=goals,
                    assists=1,
                    minutes=90,
                    position_mask=pos_mask,
                ),
                12,
            )

        stubs = _make_stub_packages()
        mod_save = types.ModuleType("fmsave._save")
        mod_save.GAME_DB_SECTION = "game_db"  # type: ignore[attr-defined]
        mod_scan = types.ModuleType("fmsave._scan")
        mod_scan.decode_date = _decode_fm_date  # type: ignore[attr-defined]
        mod_matches = types.ModuleType("fmsave.readers.matches")
        mod_matches.MISSING_REFERENCE = 0xFFFF  # type: ignore[attr-defined]
        mod_matches._match_search = lambda _l, _yr: search  # type: ignore[attr-defined]
        mod_matches._read_match_record = _read_match_record  # type: ignore[attr-defined]
        mod_matches.find_match_record_layout = lambda *_a: layout  # type: ignore[attr-defined]
        mod_matches._position_labels = lambda bits: {b: f"P{b}" for b in bits}  # type: ignore[attr-defined]
        stubs["fmsave.readers"].matches = mod_matches  # type: ignore[attr-defined]
        stubs.update(
            {
                "fmsave._save": mod_save,
                "fmsave._scan": mod_scan,
                "fmsave.readers.matches": mod_matches,
            }
        )

        # Build buffer with 1 valid parent containing 5 records:
        # 1) valid competitive match (rating 75 -> 7.5, comp 10="Premier League", opp 200="Rival FC")
        # 2) friendly match (comp 20="Club Friendly" -> skipped)
        # 3) previous season match (2026-05-01 < 2026-07-01 -> skipped)
        # 4) has_stats=False (rating_raw=255 -> skipped)
        # 5) rating_raw=0 -> skipped
        buf = bytearray(b"\x00" * 10)
        buf += b"\xFA\xFB\x01"  # parent, child_count=1
        buf += b"\x11\x22" + struct.pack("<HH", 101, 5)
        buf += rec_struct.pack(_encode_fm_date(datetime.date(2026, 9, 12)), 200, 10, 75, 2, 1)
        buf += rec_struct.pack(_encode_fm_date(datetime.date(2026, 8, 12)), 200, 20, 80, 1, 1)
        buf += rec_struct.pack(_encode_fm_date(datetime.date(2026, 5, 1)), 200, 10, 72, 0, 1)
        buf += rec_struct.pack(_encode_fm_date(datetime.date(2026, 9, 19)), 200, 10, 255, 0, 1)
        buf += rec_struct.pack(_encode_fm_date(datetime.date(2026, 9, 26)), 200, 10, 0, 0, 1)

        class _Ctx:
            info = types.SimpleNamespace(section_schemas={"game_db": 4000}, build="27.2.0")

            @contextlib.contextmanager
            def section(self, _name: str) -> Any:
                yield bytes(buf)

        state = {
            "squad_match_windows": {0: (0, -1, 1001, None)},
            "club_index_refs": (
                {200: (20, 0)},
                {20: types.SimpleNamespace(name="Rival FC", short_name="Rival")},
            ),
            "game_date": datetime.date(2026, 10, 1),
            "comp_name_by_id": {10: "Premier League", 20: "Club Friendly"},
        }

        with _patch_fmsave_modules(stubs):
            out = adapter.extract_club_match_stats_fast(
                types.SimpleNamespace(_context=_Ctx()),
                state,
                format_iso=lambda d: d.isoformat(),
                format_match_position_code=lambda position_mask=None, position_labels=None: (
                    position_labels.get(position_mask) if position_labels else None
                ),
            )

        assert out is not None
        self.assertEqual(list(out.keys()), ["1001"])
        self.assertEqual(len(out["1001"]), 1)
        self.assertEqual(
            out["1001"][0],
            {
                "date": "2026-09-12",
                "rating": 7.5,
                "goals": 2,
                "assists": 1,
                "opponent": "Rival FC",
                "minutes": 90,
                "_compId": 10,
                "position": "P1",
            },
        )

        # nonempty_supported=False -> {}
        layout.nonempty_supported = False
        with _patch_fmsave_modules(stubs):
            self.assertEqual(
                adapter.extract_club_match_stats_fast(
                    types.SimpleNamespace(_context=_Ctx()),
                    state,
                    format_iso=lambda d: d.isoformat(),
                    format_match_position_code=lambda **_kw: None,
                ),
                {},
            )

        # Exception fallback
        layout.nonempty_supported = True
        fb: list[str] = []

        class _BoomCtx(_Ctx):
            @contextlib.contextmanager
            def section(self, _name: str) -> Any:
                raise RuntimeError("match stats boom")
                yield b""  # pragma: no cover

        with _patch_fmsave_modules(stubs):
            self.assertIsNone(
                adapter.extract_club_match_stats_fast(
                    types.SimpleNamespace(_context=_BoomCtx()),
                    state,
                    format_iso=lambda d: d.isoformat(),
                    format_match_position_code=lambda **_kw: None,
                    record_fallback=lambda step, _exc: fb.append(step),
                )
            )
        self.assertEqual(fb, ["match_stats"])

    def test_scales_raw_ratings_unconditionally_and_preserves_prescaled_fallback(self) -> None:
        header_struct = struct.Struct("<4xHH")
        list_header_struct = struct.Struct("<2xHH")
        rec_struct = struct.Struct("<4sHHBBH")

        layout = types.SimpleNamespace(
            nonempty_supported=True,
            position_bits=(1,),
            rating_scale=10.0,
            years_before_clock=1,
            years_after_clock=1,
            parent_header_bytes=3,
            parent_count_offset=2,
            list_markers=(b"\x11\x22",),
        )
        search = types.SimpleNamespace(
            owner_back_offset=0,
            header_bytes=12,
            list_header_bytes=6,
            list_header_struct=list_header_struct,
            header_struct=header_struct,
            date_offset=0,
            opponent_team_id_index=0,
            competition_id_index=1,
            lowest_team_id=1,
            highest_team_id=5000,
            lowest_competition_id=1,
            highest_competition_id=500,
            parent_pattern=re.compile(b"\xFA\xFB"),
        )

        # Encode special sentinel codes in rating_raw byte:
        # 250 -> rating_raw=None, rating=6.5 (prescaled fallback)
        # 251 -> rating_raw=None, rating=0 (skipped)
        # 252 -> rating_raw=0, rating=7.2 (rating_raw=0 must skip, not fall through)
        def _read_match_record(game_db: bytes, at: int, _search: Any, end: int) -> tuple[Any, int] | None:
            if at + 12 > end:
                return None
            raw_date, opp_tid, comp_id, rating_code, goals, pos_mask = rec_struct.unpack_from(game_db, at)
            dt = _decode_fm_date(raw_date, 0)
            if dt is None:
                return None
            if rating_code == 250:
                rating_raw: int | None = None
                prescaled: float | None = 6.5
            elif rating_code == 251:
                rating_raw = None
                prescaled = 0.0
            elif rating_code == 252:
                rating_raw = 0
                prescaled = 7.2
            else:
                rating_raw = rating_code
                prescaled = None
            return (
                types.SimpleNamespace(
                    date=dt,
                    opponent_team_id=opp_tid,
                    competition_id=comp_id,
                    has_stats=True,
                    rating_raw=rating_raw,
                    rating=prescaled,
                    goals=goals,
                    assists=0,
                    minutes=90,
                    position_mask=pos_mask,
                ),
                12,
            )

        stubs = _make_stub_packages()
        mod_save = types.ModuleType("fmsave._save")
        mod_save.GAME_DB_SECTION = "game_db"  # type: ignore[attr-defined]
        mod_scan = types.ModuleType("fmsave._scan")
        mod_scan.decode_date = _decode_fm_date  # type: ignore[attr-defined]
        mod_matches = types.ModuleType("fmsave.readers.matches")
        mod_matches.MISSING_REFERENCE = 0xFFFF  # type: ignore[attr-defined]
        mod_matches._match_search = lambda _l, _yr: search  # type: ignore[attr-defined]
        mod_matches._read_match_record = _read_match_record  # type: ignore[attr-defined]
        mod_matches.find_match_record_layout = lambda *_a: layout  # type: ignore[attr-defined]
        mod_matches._position_labels = lambda bits: {b: f"P{b}" for b in bits}  # type: ignore[attr-defined]
        stubs["fmsave.readers"].matches = mod_matches  # type: ignore[attr-defined]
        stubs.update(
            {
                "fmsave._save": mod_save,
                "fmsave._scan": mod_scan,
                "fmsave.readers.matches": mod_matches,
            }
        )

        buf = bytearray(b"\x00" * 10)
        buf += b"\xFA\xFB\x01"
        buf += b"\x11\x22" + struct.pack("<HH", 101, 6)
        # 1) rating_raw=10 -> 1.0 (previously emitted 10.0)
        buf += rec_struct.pack(_encode_fm_date(datetime.date(2026, 9, 1)), 200, 10, 10, 0, 1)
        # 2) rating_raw=5 -> 0.5
        buf += rec_struct.pack(_encode_fm_date(datetime.date(2026, 9, 5)), 200, 10, 5, 0, 1)
        # 3) rating_raw=100 -> 10.0
        buf += rec_struct.pack(_encode_fm_date(datetime.date(2026, 9, 10)), 200, 10, 100, 3, 1)
        # 4) rating_raw=0 with rating=7.2 -> skipped
        buf += rec_struct.pack(_encode_fm_date(datetime.date(2026, 9, 15)), 200, 10, 252, 0, 1)
        # 5) rating_raw=None with rating=6.5 -> 6.5 (prescaled fallback)
        buf += rec_struct.pack(_encode_fm_date(datetime.date(2026, 9, 20)), 200, 10, 250, 1, 1)
        # 6) rating_raw=None with rating=0.0 -> skipped
        buf += rec_struct.pack(_encode_fm_date(datetime.date(2026, 9, 25)), 200, 10, 251, 0, 1)

        class _Ctx:
            info = types.SimpleNamespace(section_schemas={"game_db": 4000}, build="27.2.1+2536568")

            @contextlib.contextmanager
            def section(self, _name: str) -> Any:
                yield bytes(buf)

        state = {
            "squad_match_windows": {0: (0, -1, 1001, None)},
            "club_index_refs": (
                {200: (20, 0)},
                {20: types.SimpleNamespace(name="Rival FC", short_name="Rival")},
            ),
            "game_date": datetime.date(2026, 10, 1),
            "comp_name_by_id": {10: "Premier League"},
        }

        with _patch_fmsave_modules(stubs):
            out = adapter.extract_club_match_stats_fast(
                types.SimpleNamespace(_context=_Ctx()),
                state,
                format_iso=lambda d: d.isoformat(),
                format_match_position_code=lambda **_kw: None,
            )

        assert out is not None
        ratings_by_date = {row["date"]: row["rating"] for row in out["1001"]}
        self.assertEqual(
            ratings_by_date,
            {
                "2026-09-01": 1.0,
                "2026-09-05": 0.5,
                "2026-09-10": 10.0,
                "2026-09-20": 6.5,
            },
        )


class TestExtractClubFixturesFast(unittest.TestCase):
    def test_continuations_presence_override_sorting_and_fallback(self) -> None:
        self.assertIsNone(adapter.extract_club_fixtures_fast(object(), 50, {}))

        @dataclasses.dataclass
        class _Fixture:
            stage_id: Any
            competition_id: Any
            competition_name: Any
            round: Any
            round_index: Any
            date: Any
            kick_off_time: Any
            season_start_year: Any
            home_team_id: Any
            home_club_uid: Any
            home_club_name: Any
            home_club_short_name: Any
            home_team_slot: Any
            away_team_id: Any
            away_club_uid: Any
            away_club_name: Any
            away_club_short_name: Any
            away_team_slot: Any
            home_goals: Any
            away_goals: Any
            played: Any
            is_neutral_venue: Any
            stadium_uid: Any
            stadium_name: Any
            referee_id: Any
            match_rules_template: Any
            unknown: Any

        stubs = _make_stub_packages()
        mod_frozen = types.ModuleType("fmsave._frozen")
        mod_frozen.FrozenMapping = dict  # type: ignore[attr-defined]
        mod_layouts = types.ModuleType("fmsave._layouts")
        mod_layouts.FixtureCalendarLayout = object  # type: ignore[attr-defined]
        mod_layouts.find_layout = lambda *_a: types.SimpleNamespace(  # type: ignore[attr-defined]
            exact=True,
            layout=types.SimpleNamespace(cluster_gap_bytes=64, round_index_none_value=255),
        )
        mod_save = types.ModuleType("fmsave._save")
        mod_save.SPAN_REGION = "span"  # type: ignore[attr-defined]
        mod_scan = types.ModuleType("fmsave._scan")
        mod_scan.decode_date = _decode_fm_date  # type: ignore[attr-defined]
        mod_models_fx = types.ModuleType("fmsave.models.fixtures")
        mod_models_fx.Fixture = _Fixture  # type: ignore[attr-defined]
        mod_readers_fx = types.ModuleType("fmsave.readers.fixtures")
        mod_readers_fx._DATE_WORDS = struct.Struct("<HH")  # type: ignore[attr-defined]
        mod_readers_fx._club_fields = lambda entry, by_uid: (  # type: ignore[attr-defined]
            (entry[0], by_uid[entry[0]].name, by_uid[entry[0]].short_name, entry[1])
            if entry is not None
            else (None, None, None, None)
        )
        mod_readers_fx._split_span = lambda fixtures, _gap, _cache: types.SimpleNamespace(kept=tuple(fixtures))  # type: ignore[attr-defined]
        mod_readers_fx.kick_off_time_of = lambda _packed, _layout: datetime.time(15, 0)  # type: ignore[attr-defined]
        mod_results = types.ModuleType("fmsave.readers.results")
        mod_results.find_result_layout = lambda _b: "res_layout"  # type: ignore[attr-defined]
        stubs.update(
            {
                "fmsave._frozen": mod_frozen,
                "fmsave._layouts": mod_layouts,
                "fmsave._save": mod_save,
                "fmsave._scan": mod_scan,
                "fmsave.models.fixtures": mod_models_fx,
                "fmsave.readers.fixtures": mod_readers_fx,
                "fmsave.readers.results": mod_results,
            }
        )

        def _raw_fx(
            span_offset: int,
            d: datetime.date,
            home_tid: int,
            away_tid: int,
            *,
            played: bool = False,
            round_index: int = 1,
            stadium_ordinal: int | None = 1,
        ) -> Any:
            doy = (d - datetime.date(d.year, 1, 1)).days + 1
            return types.SimpleNamespace(
                span_offset=span_offset,
                packed_kick_off=doy,
                kick_off_year=d.year,
                home_team_id=home_tid,
                away_team_id=away_tid,
                stage_id=10,
                played=played,
                round_index=round_index,
                stadium_ordinal=stadium_ordinal,
                season_start_year=2026,
                referee_id=77,
                match_rules_template=1,
                date2=0,
                phase=0,
                leg=0,
                r39_42=0,
                r47_54=0,
            )

        fx1 = _raw_fx(100, datetime.date(2026, 9, 20), 101, 202, played=False, round_index=255)
        fx_rec = _raw_fx(150, datetime.date(2026, 9, 10), 202, 101, played=True, round_index=2)
        fx2 = _raw_fx(200, datetime.date(2026, 9, 25), 303, 202, played=False)  # other club -> ignored
        fx_res = _raw_fx(220, datetime.date(2026, 9, 28), 102, 202, played=False)  # reserve slot=1 -> ignored

        span_records = types.SimpleNamespace(
            fixtures=(fx1, fx2, fx_res),
            fixture_cache_offsets=(),
            fixture_continuations=(
                types.SimpleNamespace(left_offset=100, right_offset=200, fixtures=(fx_rec,)),
            ),
            fixture_presence=(
                # Conflicting presence on offset 100 -> falls back to raw_fixture.played (False)
                types.SimpleNamespace(span_offset=100, played=True),
                types.SimpleNamespace(span_offset=100, played=False),
                # Non-matching offset ignored
                types.SimpleNamespace(span_offset=999, played=True),
            ),
        )
        ci = types.SimpleNamespace(
            team_to_club={101: (50, 0), 102: (50, 1), 202: (60, 0), 303: (70, 0)},
            club_by_uid={
                50: types.SimpleNamespace(name="Our FC", short_name="Our"),
                60: types.SimpleNamespace(name="Rival FC", short_name="Rival"),
                70: types.SimpleNamespace(name="Third FC", short_name="Third"),
            },
        )
        stage_index = types.SimpleNamespace(
            stage_by_id={10: types.SimpleNamespace(competition_id=5, round="League")}
        )
        comp_index = types.SimpleNamespace(name_for=lambda cid: "Premier League" if cid == 5 else None)
        stadium_index = types.SimpleNamespace(
            uid_by_ordinal={1: 500},
            rows=(types.SimpleNamespace(ordinal=1, name="Main Arena"),),
        )

        class _Ctx:
            info = types.SimpleNamespace(build="27.2.0")

            def club_index(self) -> Any:
                return ci

            def stage_index(self) -> Any:
                return stage_index

            def competition_index(self) -> Any:
                return comp_index

            def span_records(self) -> Any:
                return span_records

        save = types.SimpleNamespace(
            _context=_Ctx(),
            _scored_fixtures=lambda fxs, *_a, **_kw: (fxs, {}),
        )
        state: dict[str, Any] = {"prefetched_stadium_index": stadium_index}

        with _patch_fmsave_modules(stubs):
            out = adapter.extract_club_fixtures_fast(save, 50, state)

        assert out is not None
        self.assertEqual(len(out), 2)
        # Sorted chronologically: recovered 2026-09-10 first, then 2026-09-20
        self.assertEqual(out[0].date, datetime.date(2026, 9, 10))
        self.assertEqual(out[0].referee_id, 77)
        self.assertEqual(out[0].stadium_name, "Main Arena")
        self.assertEqual(out[1].date, datetime.date(2026, 9, 20))
        self.assertIsNone(out[1].round_index)
        self.assertIsNone(out[1].referee_id)
        self.assertEqual(len(state["span_kept_fixtures"]), 4)

        # Exception fallback
        fb: list[str] = []

        class _BoomCtx(_Ctx):
            def span_records(self) -> Any:
                raise RuntimeError("span boom")

        with _patch_fmsave_modules(stubs):
            self.assertIsNone(
                adapter.extract_club_fixtures_fast(
                    types.SimpleNamespace(_context=_BoomCtx()),
                    50,
                    {},
                    record_fallback=lambda step, _exc: fb.append(step),
                )
            )
        self.assertEqual(fb, ["fixtures"])


class TestExtractClubLeagueTableAndRulesFast(unittest.TestCase):
    def test_comp_voting_best_table_selection_deferred_rules_and_misses(self) -> None:
        self.assertEqual(
            adapter.extract_club_league_table_and_rules_fast(object(), 50, {}),
            (None, None, None),
        )

        @dataclasses.dataclass
        class _LeagueTable:
            competition_id: Any
            competition_name: Any
            club_count: int
            rows: tuple[Any, ...]

        stubs = _make_stub_packages()
        mod_layouts = types.ModuleType("fmsave._layouts")
        mod_layouts.LeagueTableLayout = object  # type: ignore[attr-defined]
        mod_layouts.find_layout = lambda *_a: types.SimpleNamespace(layout="lt_layout")  # type: ignore[attr-defined]
        mod_save = types.ModuleType("fmsave._save")
        mod_save.SPAN_REGION = "span"  # type: ignore[attr-defined]
        mod_models_lt = types.ModuleType("fmsave.models.league_tables")
        mod_models_lt.LeagueTable = _LeagueTable  # type: ignore[attr-defined]

        mod_readers_lt = types.ModuleType("fmsave.readers.league_tables")
        mod_readers_lt.distinct_blocks = lambda blocks: (tuple(blocks), 0)  # type: ignore[attr-defined]
        mod_readers_lt.group_blocks = lambda blocks, _l: (  # type: ignore[attr-defined]
            tuple(b for b in blocks if b.group == 1),
            tuple(b for b in blocks if b.group == 2),
        )
        mod_readers_lt.drop_superseded_groups = lambda groups, _l: (groups, 0)  # type: ignore[attr-defined]

        def _rows_for(group: tuple[Any, ...], _ci: Any, _l: Any) -> tuple[tuple[Any, ...], dict[str, int]]:
            rows = tuple(
                types.SimpleNamespace(
                    club_uid=b.club_uid,
                    team_id=b.team_id,
                    team_slot=b.team_slot,
                    played=b.played,
                )
                for b in group
            )
            return rows, {}

        mod_readers_lt._rows_for = _rows_for  # type: ignore[attr-defined]

        mod_rules = types.ModuleType("fmsave.readers.rules")
        mod_rules._table_run_after_each_block = lambda rules_blocks, _tblocks: [  # type: ignore[attr-defined]
            frozenset(rb.team_ids) for rb in rules_blocks
        ]
        stubs.update(
            {
                "fmsave._layouts": mod_layouts,
                "fmsave._save": mod_save,
                "fmsave.models.league_tables": mod_models_lt,
                "fmsave.readers.league_tables": mod_readers_lt,
                "fmsave.readers.rules": mod_rules,
            }
        )

        # Two candidate groups of same size (3 teams): group 2 has more played (10 > 5) so wins!
        table_blocks = (
            types.SimpleNamespace(group=1, team_id=101, club_uid=50, team_slot=0, played=5),
            types.SimpleNamespace(group=1, team_id=202, club_uid=60, team_slot=0, played=5),
            types.SimpleNamespace(group=1, team_id=303, club_uid=70, team_slot=0, played=5),
            types.SimpleNamespace(group=2, team_id=101, club_uid=50, team_slot=0, played=10),
            types.SimpleNamespace(group=2, team_id=202, club_uid=60, team_slot=0, played=10),
            types.SimpleNamespace(group=2, team_id=303, club_uid=70, team_slot=0, played=10),
        )
        # Fixtures: comp 7 has 2 head-to-head meetings, comp 8 has 1 -> comp 7 wins voting
        fixtures = (
            types.SimpleNamespace(home_team_id=101, away_team_id=202, stage_id=1),
            types.SimpleNamespace(home_team_id=202, away_team_id=303, stage_id=1),
            types.SimpleNamespace(home_team_id=101, away_team_id=303, stage_id=2),
            types.SimpleNamespace(home_team_id=999, away_team_id=888, stage_id=1),
        )
        rules_blocks = (
            types.SimpleNamespace(
                team_ids=(101, 202, 303),
                rounds=(1, 2, 3, 4),
                promotion_places=2,
                playoff_places=4,
                relegation_places=3,
                prize_money=(5000000, 4000000, 3000000),
            ),
        )

        span_records = types.SimpleNamespace(
            table_blocks=table_blocks,
            fixtures=fixtures,
            rules_blocks=rules_blocks,
        )
        ci = types.SimpleNamespace(team_to_club={101: (50, 0), 202: (60, 0), 303: (70, 0)})
        stage_index = types.SimpleNamespace(
            stage_by_id={
                1: types.SimpleNamespace(competition_id=7),
                2: types.SimpleNamespace(competition_id=8),
            }
        )
        comp_index = types.SimpleNamespace(name_for=lambda cid: {7: "Premier League", 8: "Cup"}.get(cid))

        class _Ctx:
            info = types.SimpleNamespace(build="27.2.0")

            def club_index(self) -> Any:
                return ci

            def stage_index(self) -> Any:
                return stage_index

            def competition_index(self) -> Any:
                return comp_index

            def span_records(self) -> Any:
                return span_records

        state: dict[str, Any] = {"defer_competition_rules": True}
        with _patch_fmsave_modules(stubs):
            best_lt, best_row, rules = adapter.extract_club_league_table_and_rules_fast(
                types.SimpleNamespace(_context=_Ctx()), 50, state
            )

        assert best_lt is not None and best_row is not None and rules is not None
        self.assertEqual(best_lt.competition_id, 7)
        self.assertEqual(best_lt.competition_name, "Premier League")
        self.assertEqual(best_row.played, 10)
        self.assertEqual(rules["competitionName"], "Premier League")
        self.assertEqual(rules["promotionPlaces"], 2)
        self.assertEqual(rules["playoffPlaces"], 4)
        self.assertEqual(rules["relegationPlaces"], 3)
        self.assertEqual(rules["prizeMoney"], 5000000)
        self.assertEqual(rules["rounds"], 4)
        self.assertFalse(state["defer_competition_rules"])
        self.assertFalse(state["league_table_fast_miss"])

        # Fast miss when club not in any table_blocks
        miss_state: dict[str, Any] = {}
        empty_span = types.SimpleNamespace(table_blocks=(), fixtures=(), rules_blocks=())

        class _MissCtx(_Ctx):
            def span_records(self) -> Any:
                return empty_span

        with _patch_fmsave_modules(stubs):
            res_miss = adapter.extract_club_league_table_and_rules_fast(
                types.SimpleNamespace(_context=_MissCtx()), 50, miss_state
            )
        self.assertEqual(res_miss, (None, None, None))
        self.assertTrue(miss_state["league_table_fast_miss"])

        # Exception fallback
        fb: list[str] = []

        class _BoomCtx(_Ctx):
            def span_records(self) -> Any:
                raise RuntimeError("lt boom")

        with _patch_fmsave_modules(stubs):
            res_boom = adapter.extract_club_league_table_and_rules_fast(
                types.SimpleNamespace(_context=_BoomCtx()),
                50,
                {},
                record_fallback=lambda step, _exc: fb.append(step),
            )
        self.assertEqual(res_boom, (None, None, None))
        self.assertEqual(fb, ["league_table"])


class TestR540MatchReportPrefixDecompression(unittest.TestCase):
    """R540 Part 1: Bounded prefix decompression before full match report expansion."""

    @staticmethod
    def _make_report_bytes(
        home_tid: int,
        away_tid: int,
        day: int,
        *,
        total_size: int = 16384,
        marker_offset: int = 120,
    ) -> bytes:
        buf = bytearray(total_size)
        buf[37] = 0xAA  # competition_marker
        struct.pack_into("<I", buf, 11, day)
        struct.pack_into("<I", buf, 38, 1)
        buf[marker_offset : marker_offset + 2] = b"\x03\x02"
        struct.pack_into("<I", buf, marker_offset + 2, home_tid)
        buf[marker_offset + 23 : marker_offset + 25] = b"\x03\x02"
        struct.pack_into("<I", buf, marker_offset + 25, away_tid)
        return bytes(buf)

    @staticmethod
    def _parse_header(report: bytes, layout: Any) -> Any:
        if len(report) < layout.team_search_start * 2 or report[37] != 0xAA:
            return None
        home_at = report.find(b"\x03\x02", layout.team_search_start)
        while home_at >= 0 and not report.startswith(b"\x03\x02", home_at + 23):
            home_at = report.find(b"\x03\x02", home_at + 1)
        if home_at < 0 or home_at + 23 + 6 > len(report):
            return None
        day = struct.unpack_from("<I", report, 11)[0]
        home_tid = struct.unpack_from("<I", report, home_at + 2)[0]
        away_tid = struct.unpack_from("<I", report, home_at + 25)[0]
        return types.SimpleNamespace(
            competition_id=1,
            home_team_id=home_tid,
            away_team_id=away_tid,
            kick_off=datetime.datetime(2027, 1, 1 + day, 15, 0),
        )

    def _run_extract(
        self,
        compressed_frames: list[bytes],
        *,
        first_team_id: int = 42,
        decompress_fn: Any,
        max_expansion: int | None = 32,
        max_report_bytes: int | None = 65536,
    ) -> tuple[list[Any] | None, list[str], int]:
        section_buf = bytearray()
        entries: list[tuple[int, int]] = []
        for frame in compressed_frames:
            start = len(section_buf)
            section_buf.extend(frame)
            entries.append((start, len(frame)))
        section_bytes = bytes(section_buf)

        full_decompress_calls = 0

        def _counting_decompress(chunk: Any, layout: Any) -> bytes | None:
            nonlocal full_decompress_calls
            full_decompress_calls += 1
            return decompress_fn(chunk, layout)

        class _HashableHeader:
            def __init__(self, inner: Any) -> None:
                self.competition_id = inner.competition_id
                self.home_team_id = inner.home_team_id
                self.away_team_id = inner.away_team_id
                self.kick_off = inner.kick_off

            def __hash__(self) -> int:
                return hash((self.competition_id, self.home_team_id, self.away_team_id, self.kick_off))

            def __eq__(self, other: object) -> bool:
                return (
                    isinstance(other, _HashableHeader)
                    and self.competition_id == other.competition_id
                    and self.home_team_id == other.home_team_id
                    and self.away_team_id == other.away_team_id
                    and self.kick_off == other.kick_off
                )

        def _header_wrapper(report: bytes, layout: Any) -> Any:
            parsed = self._parse_header(report, layout)
            return _HashableHeader(parsed) if parsed is not None else None

        fake_layout = types.SimpleNamespace(
            anchor_run=b"ANCH",
            record_variants=(),
            maximum_expansion=max_expansion,
            maximum_report_bytes=max_report_bytes,
            team_search_start=100,
            team_entry_bytes=23,
        )

        class _Ctx:
            info = types.SimpleNamespace(
                section_schemas={"match_reports": 1},
                build="27.2.0",
                known_build=True,
                file_name="r540.fm",
            )

            @contextlib.contextmanager
            def section(self, _name: str) -> Any:
                yield section_bytes

        stubs = _make_stub_packages()
        layouts_mod = types.ModuleType("fmsave._layouts")
        layouts_mod.MatchReportLayout = object  # type: ignore[attr-defined]
        layouts_mod.find_layout = lambda *_a: types.SimpleNamespace(layout=fake_layout, exact=True)  # type: ignore[attr-defined]
        stubs["fmsave._layouts"] = layouts_mod

        save_mod = types.ModuleType("fmsave._save")
        save_mod.MATCH_REPORTS_SECTION = "match_reports"  # type: ignore[attr-defined]
        stubs["fmsave._save"] = save_mod

        tms_model_mod = types.ModuleType("fmsave.models.team_match_stats")
        tms_model_mod.TeamMatchStats = lambda **kw: types.SimpleNamespace(**kw)  # type: ignore[attr-defined]
        stubs["fmsave.models.team_match_stats"] = tms_model_mod

        tms_reader_mod = types.ModuleType("fmsave.readers.team_match_stats")
        tms_reader_mod.index_entries = lambda *_a, **_kw: entries  # type: ignore[attr-defined]
        tms_reader_mod._decompress = _counting_decompress  # type: ignore[attr-defined]
        tms_reader_mod._header = _header_wrapper  # type: ignore[attr-defined]
        tms_reader_mod._squads = lambda *_a: types.SimpleNamespace(  # type: ignore[attr-defined]
            home="H", away="A", detailed=True, trailing_walk=False
        )
        tms_reader_mod._team_values = lambda *_a: {  # type: ignore[attr-defined]
            "passes_completed": 100,
            "ball_distribution_units": 50,
            "xg": 1.5,
        }
        tms_reader_mod._possession = lambda _h, _a: (50, 50)  # type: ignore[attr-defined]
        tms_reader_mod._shares_half_up = lambda _h, _a: (50, 50)  # type: ignore[attr-defined]
        stubs["fmsave.readers.team_match_stats"] = tms_reader_mod
        warnings: list[str] = []
        with _patch_fmsave_modules(stubs):
            rows = adapter.extract_club_team_match_stats_fast(
                types.SimpleNamespace(_context=_Ctx()),
                first_team_id,
                record_warning=warnings.append,
            )
        return rows, warnings, full_decompress_calls

    def test_zlib_and_zstd_prefix_filtering_skips_non_matching_full_decompress(self) -> None:
        import zlib

        raw_reports = [
            self._make_report_bytes(10, 20, 1),  # non-matching
            self._make_report_bytes(42, 99, 2),  # matching (home)
            self._make_report_bytes(30, 40, 3),  # non-matching
            self._make_report_bytes(77, 42, 4),  # matching (away)
            self._make_report_bytes(50, 60, 5),  # non-matching
        ]
        # 1. zlib codec
        zlib_frames = [zlib.compress(r) for r in raw_reports]
        rows, warnings, full_calls = self._run_extract(
            zlib_frames,
            decompress_fn=lambda chunk, _l: zlib.decompress(chunk),
        )
        assert rows is not None
        self.assertEqual(warnings, [])
        # Only the 2 matching club reports should invoke full _decompress
        self.assertEqual(full_calls, 2)
        home_days = [r.date.day for r in rows if r.is_home]
        # Newest-first ordering: day 5 (Jan 5) then day 3 (Jan 3)
        self.assertEqual(home_days, [5, 3])

        # 2. Zstd codec (when available in runtime, e.g., Python 3.14 / Pyodide 3.14)
        zstd_mod = adapter._resolve_zstd_module()
        if zstd_mod is not None and hasattr(zstd_mod, "compress"):
            zstd_frames = [zstd_mod.compress(r) for r in raw_reports]
            rows_z, warnings_z, full_calls_z = self._run_extract(
                zstd_frames,
                decompress_fn=lambda chunk, _l: zstd_mod.decompress(chunk),
            )
            assert rows_z is not None
            self.assertEqual(warnings_z, [])
            self.assertEqual(full_calls_z, 2)
            self.assertEqual([r.date.day for r in rows_z if r.is_home], [5, 3])

    def test_codec_fallback_for_unknown_corrupt_and_late_marker_payloads(self) -> None:
        import zlib

        # Unknown/mock payload (neither Zstd nor zlib header)
        mock_report = self._make_report_bytes(42, 88, 1)
        unknown_frame = b"MOCK" + mock_report

        # Corrupt zlib-looking header (0x78 0x9c passes RFC 1950 check, body is invalid)
        corrupt_zlib_frame = b"\x78\x9c\xff\xff\xff\xff"
        corrupt_fallback_report = self._make_report_bytes(42, 89, 2)

        # Valid zlib payload whose team markers sit past the 512-byte prefix window
        late_marker_report = self._make_report_bytes(42, 90, 3, marker_offset=700)
        late_marker_frame = zlib.compress(late_marker_report)

        def _fallback_decompress(chunk: Any, _layout: Any) -> bytes | None:
            raw = bytes(chunk)
            if raw.startswith(b"MOCK"):
                return raw[4:]
            if raw == corrupt_zlib_frame:
                return corrupt_fallback_report
            return zlib.decompress(raw)

        rows, warnings, full_calls = self._run_extract(
            [unknown_frame, corrupt_zlib_frame, late_marker_frame],
            decompress_fn=_fallback_decompress,
        )
        assert rows is not None
        self.assertEqual(warnings, [])
        self.assertEqual(full_calls, 3)
        self.assertEqual([r.date.day for r in rows if r.is_home], [4, 3, 2])

    def test_expansion_budget_tracks_prefix_bytes_for_skipped_and_full_for_matched(self) -> None:
        import zlib

        # 20 non-matching 16 KiB reports + 1 matching 16 KiB report.
        # Full decompression would expand 21 * 16384 = 344,064 bytes.
        # Prefix filtering expands 20 * 512 + 16384 = 26,624 bytes.
        frames = [zlib.compress(self._make_report_bytes(10 + i, 20 + i, i % 20)) for i in range(20)]
        frames.append(zlib.compress(self._make_report_bytes(42, 99, 25)))

        # Budget = 0 * len(section) + 30000 -> enough for prefix filtering (26,624), far below full (344,064)
        rows_ok, warnings_ok, full_calls_ok = self._run_extract(
            frames,
            decompress_fn=lambda chunk, _l: zlib.decompress(chunk),
            max_expansion=0,
            max_report_bytes=30000,
        )
        assert rows_ok is not None
        self.assertEqual(warnings_ok, [])
        self.assertEqual(full_calls_ok, 1)
        self.assertEqual(len(rows_ok), 2)

        # Tight budget = 0 * len(section) + 18000 -> 1 matched (16,384) + 4 skipped prefixes (2,048) exceeds 18,000
        rows_cap, warnings_cap, full_calls_cap = self._run_extract(
            frames,
            decompress_fn=lambda chunk, _l: zlib.decompress(chunk),
            max_expansion=0,
            max_report_bytes=18000,
        )
        assert rows_cap is not None
        self.assertEqual(full_calls_cap, 1)
        self.assertTrue(any("expansion budget reached" in w for w in warnings_cap))


class TestR540SharedWageBenchmarksOptimization(unittest.TestCase):
    """R540 Part 2: Reuse shared contract wages and optimize Stage 3 benchmark inner loop."""

    @staticmethod
    def _pos_group(code: str) -> str:
        return {"GK": "GK", "DC": "DEF", "MC": "MID", "ST": "FWD"}.get(code, "MID")

    @staticmethod
    def _build_fixture() -> tuple[bytes, Any, Any, Any, dict[str, types.ModuleType]]:
        layout = types.SimpleNamespace(
            team_id_offset=0,
            ratings_offset=8,
            ratings_count=4,
            position_codes=("GK", "DC", "MC", "ST"),
            attributes_offset=16,
            attribute_count=12,
            attribute_field_order=adapter.BENCHMARK_ATTR_FIELDS,
            left_foot_index=10,
            right_foot_index=11,
        )
        contract_layout = types.SimpleNamespace(
            tag=b"CTAG",
            selector_offset=4,
            team_id_offset=8,
            wage_offset=12,
            chain_window_start_offset=-10,
            chain_window_end_offset=0,
        )

        def _window_end(pr: Any, pos: int, db_len: int) -> int:
            return pr.record_offsets[pos + 1] if pos + 1 < len(pr.record_offsets) else db_len

        stubs = _make_stub_packages()
        layouts_mod = types.ModuleType("fmsave._layouts")
        layouts_mod.ContractLayout = object  # type: ignore[attr-defined]
        layouts_mod.find_layout = lambda *_a: types.SimpleNamespace(layout=contract_layout)  # type: ignore[attr-defined]
        stubs["fmsave._layouts"] = layouts_mod

        save_mod = types.ModuleType("fmsave._save")
        save_mod.GAME_DB_SECTION = "game_db"  # type: ignore[attr-defined]
        stubs["fmsave._save"] = save_mod

        common_mod = types.ModuleType("fmsave.models.common")
        common_mod.round_attribute_for_display = lambda v: v // 5  # type: ignore[attr-defined]
        stubs["fmsave.models.common"] = common_mod

        ps_mod = types.ModuleType("fmsave.readers.player_scan")
        ps_mod.window_end = _window_end  # type: ignore[attr-defined]
        stubs["fmsave.readers.player_scan"] = ps_mod

        buf = bytearray(900)

        def _write_player(off: int, team_id: int, ratings: tuple[int, ...], attrs_raw: tuple[int, ...]) -> None:
            struct.pack_into("<I", buf, off, team_id)
            buf[off + 8 : off + 8 + len(ratings)] = bytes(ratings)
            buf[off + 16 : off + 16 + len(attrs_raw)] = bytes(attrs_raw)

        # Player 0 (managed club 10, team 100): tie ratings (19, 19, 10, 10) -> GK (index 0);
        # contracts: sentinel 0xFFFFFFFF (ignored), non-club 1000 (fallback), club-matched 3200 (wins!), later club-matched 9999 (ignored)
        _write_player(40, 100, (19, 19, 10, 10), (50, 55, 60, 65, 70, 75, 80, 85, 90, 95))
        buf[90:94] = b"CTAG"
        struct.pack_into("<III", buf, 94, 1, 100, 0xFFFFFFFF)
        buf[110:114] = b"CTAG"
        struct.pack_into("<III", buf, 114, 1, 999, 1000)
        buf[130:134] = b"CTAG"
        struct.pack_into("<III", buf, 134, 1, 100, 3200)
        buf[150:154] = b"CTAG"
        struct.pack_into("<III", buf, 154, 1, 100, 9999)

        # Player 1 (affiliate club 20, team 200): all ratings <= 17 -> default MID (2);
        # only non-club contract wage 2100 -> fallback wins
        _write_player(220, 200, (17, 17, 15, 10), (70,) * 10)
        buf[280:284] = b"CTAG"
        struct.pack_into("<III", buf, 284, 2, 999, 2100)

        # Player 2 (rival club 30, team 300): tie ratings (18, 20, 20, 18) -> DC/DEF (index 1);
        # only 0xFFFFFFFF sentinel wage -> maps to 0
        _write_player(360, 300, (18, 20, 20, 18), (60,) * 10)
        buf[420:424] = b"CTAG"
        struct.pack_into("<III", buf, 424, 3, 300, 0xFFFFFFFF)

        # Player 3 (rival club 30, team 300): ratings (5, 5, 5, 19) -> ST/FWD (index 3);
        # club-matched wage 4500 (must be captured even when market caps are 0)
        _write_player(500, 300, (5, 5, 5, 19), (80,) * 10)
        buf[560:564] = b"CTAG"
        struct.pack_into("<III", buf, 564, 4, 300, 4500)

        ci = types.SimpleNamespace(
            team_to_club={100: (10, 0), 200: (999, 0), 300: (30, 0), 999: (99, 0)},
            affiliate_team_to_club={200: (20, 0)},
        )
        pr = types.SimpleNamespace(
            layout=layout,
            record_offsets=(40, 220, 360, 500),
            ambiguous_positions=frozenset(),
            pindexes=(0, 1, 2, 3),
        )
        return bytes(buf), ci, pr, contract_layout, stubs

    def test_shared_wage_reuse_zero_find_calls_and_exact_byte_parity(self) -> None:
        raw_db, ci, pr, contract_layout, stubs = self._build_fixture()

        class _CountingBytes(bytes):
            find_calls = 0

            def find(self, sub: Any, start: Any = None, end: Any = None) -> int:  # type: ignore[override]
                type(self).find_calls += 1
                return super().find(sub, start, end)

        state: dict[str, Any] = {}
        with _patch_fmsave_modules(stubs):
            shared_idx = adapter.build_shared_contract_index(
                raw_db,
                club_uid=10,
                club_team_ids={100},
                club_index=ci,
                player_records=pr,
                contract_layout=contract_layout,
                staff_layout=None,
                clock_date=datetime.date(2026, 8, 1),
                state=state,
                fast_sync=False,
                max_expiring_pre=0,
                max_non_expiring_pre=0,
            )

        assert shared_idx is not None
        wages = shared_idx.get("player_weekly_wages")
        self.assertIsInstance(wages, dict)
        # Managed club player 0 (club-matched 3200 > fallback 1000), affiliate player 1 (2100),
        # sentinel player 2 omitted (-> 0), post-market-cap rival player 3 (4500)
        self.assertEqual(wages, {0: 3200, 1: 2100, 3: 4500})
        # Verify zero game_db bytes references stored inside shared_contract_index
        for val in shared_idx.values():
            self.assertNotIsInstance(val, (bytes, bytearray, memoryview))

        counting_db = _CountingBytes(raw_db)

        class _Ctx:
            info = types.SimpleNamespace(
                game_date=datetime.date(2026, 8, 1),
                section_schemas={"game_db": 4000},
                build="27.2.0",
            )

            @contextlib.contextmanager
            def section(self, _name: str) -> Any:
                yield counting_db

            def club_index(self) -> Any:
                return ci

            def player_records(self) -> Any:
                return pr

        save = types.SimpleNamespace(_context=_Ctx())
        _CountingBytes.find_calls = 0
        with _patch_fmsave_modules(stubs):
            out_shared = adapter.extract_compact_club_benchmarks_fast(
                save, pos_group_fn=self._pos_group, shared_contract_index=shared_idx
            )
        # Zero game_db.find calls when shared_contract_index provides player_weekly_wages
        self.assertEqual(_CountingBytes.find_calls, 0)

        # Fallback path when shared_contract_index is None must produce byte-for-byte identical output
        _CountingBytes.find_calls = 0
        with _patch_fmsave_modules(stubs):
            out_fallback = adapter.extract_compact_club_benchmarks_fast(
                save, pos_group_fn=self._pos_group, shared_contract_index=None
            )
        self.assertGreater(_CountingBytes.find_calls, 0)
        self.assertEqual(out_shared, out_fallback)

        assert out_shared is not None
        rec0 = adapter.COMPACT_BENCHMARK_RECORD_STRUCT.unpack_from(out_shared[10], 0)
        rec1 = adapter.COMPACT_BENCHMARK_RECORD_STRUCT.unpack_from(out_shared[20], 0)
        rec2 = adapter.COMPACT_BENCHMARK_RECORD_STRUCT.unpack_from(out_shared[30], 0)
        rec3 = adapter.COMPACT_BENCHMARK_RECORD_STRUCT.unpack_from(out_shared[30], 15)
        self.assertEqual((rec0[0], rec0[1]), (0, 3200))  # GK tie -> index 0, club-matched wage
        self.assertEqual((rec1[0], rec1[1]), (2, 2100))  # <=17 -> MID default, fallback wage
        self.assertEqual((rec2[0], rec2[1]), (1, 0))     # DEF tie -> index 1, 0xFFFFFFFF -> 0
        self.assertEqual((rec3[0], rec3[1]), (3, 4500))  # FWD, post-market-cap wage

        # Fast Sync build_shared_contract_index leaves player_weekly_wages as None
        with _patch_fmsave_modules(stubs):
            fast_idx = adapter.build_shared_contract_index(
                raw_db,
                club_uid=10,
                club_team_ids={100},
                club_index=ci,
                player_records=pr,
                contract_layout=contract_layout,
                staff_layout=None,
                clock_date=datetime.date(2026, 8, 1),
                state={},
                fast_sync=True,
            )
        assert fast_idx is not None
        self.assertIsNone(fast_idx.get("player_weekly_wages"))


class TestR967CorruptSaveErrorPerCandidate(unittest.TestCase):
    """Regression tests for R967: per-candidate CorruptSaveError handling in loans_out and agreed incoming deals."""

    def test_candidate_decode_errors_includes_corrupt_save_error_and_falls_back(self) -> None:
        class _FakeCorruptSaveError(Exception):
            pass

        stubs_with = _make_stub_packages()
        stubs_with["fmsave"].CorruptSaveError = _FakeCorruptSaveError  # type: ignore[attr-defined]
        with _patch_fmsave_modules(stubs_with):
            errs = adapter._candidate_decode_errors()
        self.assertIn(_FakeCorruptSaveError, errs)
        self.assertIn(ValueError, errs)
        self.assertIn(struct.error, errs)

        stubs_without = _make_stub_packages()
        with _patch_fmsave_modules(stubs_without):
            errs_no_attr = adapter._candidate_decode_errors()
        self.assertEqual(errs_no_attr, (ValueError, TypeError, IndexError, struct.error))

    def test_loans_out_survives_corrupt_save_error_on_second_candidate(self) -> None:
        class _FakeCorruptSaveError(Exception):
            pass

        stubs = _make_stub_packages("fmsave._layouts", "fmsave._save")
        stubs["fmsave"].CorruptSaveError = _FakeCorruptSaveError  # type: ignore[attr-defined]

        contract_layout = types.SimpleNamespace(
            tag=b"\x01\x00l\x07",
            selector_offset=5,
            team_id_offset=9,
            wage_offset=13,
        )
        layouts_mod = stubs["fmsave._layouts"]
        layouts_mod.ContractLayout = type("ContractLayout", (), {})
        layouts_mod.PersonBlockLayout = type("PersonBlockLayout", (), {})
        layouts_mod.SuspensionLayout = type("SuspensionLayout", (), {})
        layouts_mod.StaffLayout = type("StaffLayout", (), {})
        layouts_mod.find_layout = lambda cls, *_a, **_kw: types.SimpleNamespace(
            layout=contract_layout if cls is layouts_mod.ContractLayout else types.SimpleNamespace()
        )
        stubs["fmsave._save"].GAME_DB_SECTION = "game_db"
        stubs["fmsave._save"].HISTORY_SELECTORS_CACHE_KEY = "hist_sel"
        stubs["fmsave._save"].OMITTED_HISTORY_SELECTORS_CACHE_KEY = "omitted_hist_sel"
        stubs["fmsave._save"].PLAYERS_TABLE_CACHE_KEY = "players_table"

        clock_mod = types.ModuleType("fmsave._clock")
        clock_mod.SaveClock = lambda d: types.SimpleNamespace(game_date=d)
        stubs["fmsave._clock"] = clock_mod

        pscan_mod = types.ModuleType("fmsave.readers.player_scan")
        pscan_mod.window_end = _stub_window_end
        stubs["fmsave.readers.player_scan"] = pscan_mod

        hist_mod = types.ModuleType("fmsave.readers.season_history")
        hist_mod.find_history_layout = lambda _b: types.SimpleNamespace()
        hist_mod.history_selector = lambda _db, _lbs, off, _end, _hl: off + 7
        stubs["fmsave.readers.season_history"] = hist_mod

        models_players_mod = types.ModuleType("fmsave.models.players")
        models_players_mod.Player = types.SimpleNamespace
        stubs["fmsave.models.players"] = models_players_mod

        table_mod = types.ModuleType("fmsave.table")
        table_mod.Table = lambda rows, *_a, **_kw: list(rows)
        stubs["fmsave.table"] = table_mod

        susp_mod = types.ModuleType("fmsave.readers.suspensions")
        susp_mod.named_entries = lambda by_pos, _fn: by_pos
        stubs["fmsave.readers.suspensions"] = susp_mod

        class _Decoder:
            person_decoder = types.SimpleNamespace(last_block_start=0)

            def closing_header(self, *_a: Any, **_kw: Any) -> Any:
                return types.SimpleNamespace()

            def decode_person(self, *_a: Any, **_kw: Any) -> None:
                return None

            def decode(self, _db: Any, off: int, *_a: Any, **_kw: Any) -> tuple[Any, Any]:
                if off == 20:
                    return (
                        types.SimpleNamespace(
                            uid=1001,
                            club_uid=50,
                            on_loan=False,
                            loan_parent_club_uid=None,
                        ),
                        None,
                    )
                if off == 120:
                    return (
                        types.SimpleNamespace(
                            uid=2002,
                            club_uid=99,
                            on_loan=True,
                            loan_parent_club_uid=50,
                        ),
                        None,
                    )
                if off == 220:
                    raise _FakeCorruptSaveError("corrupt loan candidate")
                raise AssertionError(f"unexpected decode offset {off}")

        players_mod = types.ModuleType("fmsave.readers.players")
        players_mod.build_player_decoder = lambda *_a, **_kw: _Decoder()
        stubs["fmsave.readers.players"] = players_mod

        buf = bytearray(340)
        struct.pack_into("<I", buf, 20, 101)   # pos 0: managed club player
        struct.pack_into("<I", buf, 120, 202)  # pos 1: valid loaned-out player
        struct.pack_into("<I", buf, 220, 202)  # pos 2: corrupt loan candidate
        # Contract tag offsets for pos 1 (sel=2) and pos 2 (sel=3)
        buf[150:154] = contract_layout.tag
        struct.pack_into("<II", buf, 155, 2, 101)
        buf[250:254] = contract_layout.tag
        struct.pack_into("<II", buf, 255, 3, 101)

        ci = types.SimpleNamespace(
            team_to_club={101: (50, 0), 202: (99, 0)},
            clubs=(types.SimpleNamespace(uid=50, parent_club_uid=None),),
            record_spans=(),
        )
        pr = types.SimpleNamespace(
            layout=types.SimpleNamespace(team_id_offset=0),
            record_offsets=(20, 120, 220),
            ambiguous_positions=frozenset(),
            pindexes=(0, 1, 2),
            uids=(1001, 2002, 3003),
            position_by_pindex={0: 0, 1: 1, 2: 2},
        )

        class _Ctx:
            info = types.SimpleNamespace(
                game="FM27",
                game_date=datetime.date(2026, 8, 1),
                section_schemas={"game_db": 4000},
                build="27.2.1",
                file_name="test.fm",
            )
            competition_names = False

            def __init__(self) -> None:
                self._cache: dict[str, Any] = {}

            @contextlib.contextmanager
            def section(self, _name: str) -> Any:
                yield bytes(buf)

            def club_index(self) -> Any:
                return ci

            def player_records(self) -> Any:
                return pr

            def name_pools(self) -> Any:
                return types.SimpleNamespace()

        ctx = _Ctx()
        save = types.SimpleNamespace(_context=ctx, competitions=lambda: [])
        state: dict[str, Any] = {
            "shared_contract_index": {
                "club_uid": 50,
                "club_team_ids": frozenset({101}),
                "club_loan_tag_offsets": [150, 250],
            }
        }
        fallbacks: list[tuple[str, str]] = []

        with (
            _patch_fmsave_modules(stubs),
            mock.patch.object(adapter, "locate_club_suspensions_fast", return_value={}),
        ):
            players = adapter.extract_club_players_fast(
                save,
                50,
                state,
                record_fallback=lambda step, exc: fallbacks.append((step, type(exc).__name__)),
            )

        assert players is not None
        self.assertEqual([p.uid for p in players], [1001])
        # Valid loaned-out player MUST survive CorruptSaveError on the following candidate
        self.assertEqual([p.uid for p in state["raw_loans_out"]], [2002])
        self.assertEqual(state["loans_out_pos_by_uid"], {2002: 1})
        self.assertEqual(ctx._cache["hist_sel"], {1001: 27, 2002: 127})
        self.assertIn(("players_loans_out_candidate", "_FakeCorruptSaveError"), fallbacks)
        self.assertNotIn("players_loans_out", [step for step, _ in fallbacks])

    def test_agreed_incoming_deals_fast_survives_corrupt_save_error_and_preserves_outer_fallback(self) -> None:
        class _FakeCorruptSaveError(Exception):
            pass

        managed_uid = 40
        managed_tid = 400
        foreign_uid = 999
        foreign_tid = 9990
        game_dt = datetime.date(2026, 11, 1)
        tag = b"\x01\x00\x6c\x07"

        buf = bytearray(256)
        # Pos 0 (off 16): valid foreign candidate with agreed deal to managed_uid
        struct.pack_into("<I", buf, 16 + 4, foreign_tid)
        buf[32:36] = tag
        struct.pack_into("<II", buf, 36, 1, managed_tid)  # sel = pindex 0 + 1
        # Pos 1 (off 96): corrupt candidate
        struct.pack_into("<I", buf, 96 + 4, foreign_tid)
        buf[112:116] = tag
        struct.pack_into("<II", buf, 116, 2, managed_tid)  # sel = pindex 1 + 1
        game_db_bytes = bytes(buf)

        fake_pr = types.SimpleNamespace(
            record_offsets=(16, 96),
            pindexes=(0, 1),
            position_by_pindex={0: 0, 1: 1},
            ambiguous_positions=frozenset(),
            layout=types.SimpleNamespace(team_id_offset=4),
        )
        fake_ci = types.SimpleNamespace(
            team_to_club={
                managed_tid: (managed_uid, 0),
                foreign_tid: (foreign_uid, 0),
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
            build="27.2.1",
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
        fake_save = types.SimpleNamespace(info=fake_info, _context=fake_ctx)

        valid_player = types.SimpleNamespace(
            uid=701,
            name="Joao Neves",
            club_uid=foreign_uid,
            positions="MC",
            age=21,
            wage=22000,
            value=35_000_000,
            contract=types.SimpleNamespace(
                chain=(
                    types.SimpleNamespace(
                        club_uid=managed_uid,
                        wage=30000,
                        start=datetime.date(2027, 7, 1),
                        end=datetime.date(2031, 6, 30),
                        has_terms=True,
                        transfer_fee=12_000_000,
                    ),
                )
            ),
        )

        def _make_stubs(decode_fn: Any) -> dict[str, types.ModuleType]:
            stubs = _make_stub_packages("fmsave._layouts", "fmsave._save")
            stubs["fmsave"].CorruptSaveError = _FakeCorruptSaveError  # type: ignore[attr-defined]
            stubs["fmsave._layouts"].ContractLayout = type("ContractLayout", (), {})
            stubs["fmsave._layouts"].PersonBlockLayout = type("PersonBlockLayout", (), {})
            stubs["fmsave._layouts"].find_layout = lambda cls, *_a, **_kw: types.SimpleNamespace(
                layout=fake_contract_layout
                if cls is stubs["fmsave._layouts"].ContractLayout
                else types.SimpleNamespace()
            )
            stubs["fmsave._save"].GAME_DB_SECTION = "game_db"
            pscan_mod = types.ModuleType("fmsave.readers.player_scan")
            pscan_mod.window_end = _stub_window_end
            stubs["fmsave.readers.player_scan"] = pscan_mod
            players_mod = types.ModuleType("fmsave.readers.players")
            players_mod.build_player_decoder = lambda *_a, **_kw: types.SimpleNamespace(
                decode=decode_fn
            )
            stubs["fmsave.readers.players"] = players_mod
            return stubs

        # Case 1: One valid candidate + one CorruptSaveError candidate -> valid deal survives + telemetry recorded
        fallbacks: list[tuple[str, str]] = []

        def _decode_mixed(_db: Any, off: int, *_a: Any, **_kw: Any) -> tuple[Any, Any]:
            if off == 16:
                return valid_player, None
            raise _FakeCorruptSaveError("corrupt transfer candidate")

        with _patch_fmsave_modules(_make_stubs(_decode_mixed)):
            deals = adapter.extract_agreed_incoming_deals_fast(
                fake_save,
                managed_uid,
                game_dt,
                club_names={foreign_uid: "SL Benfica"},
                budget_sec=4.0,
                record_fallback=lambda k, e: fallbacks.append((k, type(e).__name__)),
            )

        assert deals is not None
        self.assertEqual(len(deals), 1)
        self.assertEqual(deals[0]["playerName"], "Joao Neves")
        self.assertEqual(fallbacks, [("agreed_incoming_deals_candidate", "_FakeCorruptSaveError")])

        # Case 2: Every candidate raises CorruptSaveError -> returns [] (not None) + telemetry recorded
        all_corrupt_fb: list[tuple[str, str]] = []

        def _decode_all_corrupt(_db: Any, _off: int, *_a: Any, **_kw: Any) -> tuple[Any, Any]:
            raise _FakeCorruptSaveError("all corrupt")

        with _patch_fmsave_modules(_make_stubs(_decode_all_corrupt)):
            empty_deals = adapter.extract_agreed_incoming_deals_fast(
                fake_save,
                managed_uid,
                game_dt,
                club_names={foreign_uid: "SL Benfica"},
                budget_sec=4.0,
                record_fallback=lambda k, e: all_corrupt_fb.append((k, type(e).__name__)),
            )

        self.assertEqual(empty_deals, [])
        self.assertEqual(
            all_corrupt_fb, [("agreed_incoming_deals_candidate", "_FakeCorruptSaveError")]
        )

        # Case 3: Unexpected non-decode RuntimeError still hits outer fallback and returns None
        unexpected_fb: list[tuple[str, str]] = []

        def _decode_runtime_err(_db: Any, _off: int, *_a: Any, **_kw: Any) -> tuple[Any, Any]:
            raise RuntimeError("unexpected decoder bug")

        with _patch_fmsave_modules(_make_stubs(_decode_runtime_err)):
            none_deals = adapter.extract_agreed_incoming_deals_fast(
                fake_save,
                managed_uid,
                game_dt,
                club_names={foreign_uid: "SL Benfica"},
                budget_sec=4.0,
                record_fallback=lambda k, e: unexpected_fb.append((k, type(e).__name__)),
            )

        self.assertIsNone(none_deals)
        self.assertEqual(unexpected_fb, [("agreed_incoming_deals_fast", "RuntimeError")])


if __name__ == "__main__":
    unittest.main()
