"""Unit and fmsave 0.18.6 parity tests for the four club-scoped fast extractors (R254).

Covers:
1. `fm_fmsave_adapter.fm27_verified_builds()` reading `FM27_27_1_1_BUILD` / `FM27_27_2_0_BUILD` from
   `fmsave._save` with clean fallback when stubbed.
2. `_extract_club_facilities_fast` passing `table_layout`, `uid_by_club_index`, and the
   full club-table end offset `spans[-1].record_end` to `read_club_facilities`, with
   `read_fm27_grades=True` on both `27.1.1+2511875` and `27.2.0+2531741` (`schema == 4000`).
3. `_extract_club_players_fast` passing `has_verified_training_intensity=True` on
   `27.1.1+2511875` and `27.2.0+2531741`, and `False` on `27.0.0` / `27.1.0`.
4. `_extract_club_finances_fast` computing `month_label_clock` via
   `save._finance_month_label_clock(clock)` and forwarding it to `read_club_finances`.
5. `_extract_club_injuries_fast` emitting `expectedReturn` on active typed injury rows
   and deduplicating with `_injury_dedup_key` so repeat injuries with different return dates
   are preserved.
"""

from __future__ import annotations

import contextlib
import datetime
import importlib.util
import os
import struct
import sys
import types
import unittest
from typing import Any
from unittest import mock

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
PUBLIC_DIR = os.path.join(REPO_ROOT, "public")
MAPPER_PATH = os.path.join(PUBLIC_DIR, "fm-save-mapper.py")


def _require_fmsave() -> bool:
    return os.environ.get("FM27_REQUIRE_FMSAVE", "").strip().lower() in ("1", "true", "yes")


def _has_real_fmsave() -> bool:
    try:
        import fmsave

        return callable(getattr(fmsave, "open", None)) and hasattr(fmsave, "__file__")
    except Exception:
        return False


HAS_FMSAVE = _has_real_fmsave()


def _install_stub_fmsave_if_needed() -> None:
    if "fmsave" in sys.modules or HAS_FMSAVE:
        return
    mod = types.ModuleType("fmsave")
    mod.__version__ = "0.18.6"
    mod.open = lambda *_a, **_kw: None  # type: ignore[attr-defined]
    sys.modules["fmsave"] = mod


def _load_mapper() -> types.ModuleType:
    _install_stub_fmsave_if_needed()
    spec = importlib.util.spec_from_file_location("fm_save_mapper_r254_test", MAPPER_PATH)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


mapper = _load_mapper()


def _encode_fm_date(value: datetime.date) -> bytes:
    """Encode a date into fmsave's 4-byte little-endian (day_of_year, year) format."""
    day_of_year = (value - datetime.date(value.year, 1, 1)).days + 1
    return struct.pack("<HH", day_of_year, value.year)


def _build_synthetic_facilities_game_db(
    build: str,
    *,
    our_club_uid: int = 50,
    our_club_index: int = 3,
    other_club_uid: int = 99,
    other_club_index: int = 4,
    corporate_raw: int = 14,
    training_grade: int = 16,
    youth_grade: int = 13,
) -> tuple[bytes, Any, tuple[Any, ...]]:
    """Construct a real fmsave 0.18.6 binary game_db buffer for club facilities parity tests.

    Layout:
      - [0 .. our_end): our club's record span with a valid 3-row finance chain + corporate byte.
      - [our_end .. other_end): second club's span (so spans[-1].record_end > our_span.record_end),
        containing a decoy secondary grade block with wrong grades (training=2, youth=3) to prove
        that `_secondary_club_grades` starts at `spans[-1].record_end`.
      - [other_end .. EOF): valid secondary grade block for `our_club_index` with
        `(training_grade, youth_grade)`.
    """
    from fmsave.readers.clubs import Club, ClubRecordSpan
    from fmsave.readers.facilities import (
        _CALENDAR_BYTES,
        _CALENDAR_SEPARATOR,
        _POST_LIST_HEADER_BYTES,
        _YOUTH_EXTENSION_FLAG,
        _YOUTH_FLAGS_OFFSET,
        _YOUTH_PREFIX_BYTES,
        find_facility_layout,
    )
    from fmsave.readers.finances import find_finance_layouts

    dummy_table_layout = types.SimpleNamespace(count_range=(1, 100))
    clubs = (
        Club(
            uid=our_club_uid,
            name="KVV Zelzate",
            short_name="Zelzate",
            nation_id=1,
            fa_nation_id=1,
            city_id=1,
            teams=(),
            parent_club_uid=None,
            parent_club_name=None,
            reputation=5000,
            last_league_position=None,
        ),
        Club(
            uid=other_club_uid,
            name="Other FC",
            short_name="Other",
            nation_id=1,
            fa_nation_id=1,
            city_id=1,
            teams=(),
            parent_club_uid=None,
            parent_club_name=None,
            reputation=4000,
            last_league_position=None,
        ),
    )
    ci = types.SimpleNamespace(
        clubs=clubs,
        club_by_uid={c.uid: c for c in clubs},
        uid_by_club_index={our_club_index: our_club_uid, other_club_index: other_club_uid},
        table_layout=dummy_table_layout,
    )
    fin_layouts = find_finance_layouts(4000, build).for_clubs(ci)
    chain_layout = fin_layouts.chains
    fac_layout = find_facility_layout(4000, build)

    row_count = chain_layout.count_range[0]
    head_offset = max(64, -min(chain_layout.count_offset, 0) + 16)
    rating_offset = head_offset + chain_layout.row_bytes * row_count + fac_layout.offset_after_chain
    our_end = max(chain_layout.minimum_record_bytes + 64, rating_offset + 64)

    buf = bytearray(our_end)
    struct.pack_into("<I", buf, head_offset + chain_layout.count_offset, row_count)
    for idx in range(row_count):
        buf[head_offset + idx * chain_layout.row_bytes] = chain_layout.tag
    buf[rating_offset] = corporate_raw

    def _make_secondary_block(selector: int, trn: int, yth: int) -> bytes:
        block = bytearray()
        # Header: selector (4B) + training_grade (1B) + byte5 (1B) + 0x00 (1B) + count=0 (2B)
        block.extend(struct.pack("<IBBBH", selector, trn, 0, 0, 0))
        # Post-list header (10B, first byte == 1)
        block.append(1)
        block.extend(bytes(_POST_LIST_HEADER_BYTES - 1))
        # Calendar 1 (24B: valid date + 16B null dates + 4B separator head)
        cal_date = _encode_fm_date(datetime.date(2026, 7, 1))
        null_date = b"\x01\x00l\x07"
        cal = cal_date + null_date * 5
        assert len(cal) == _CALENDAR_BYTES
        # Separator is last 4B of cal (null_date) + b"\x01", followed by identical 24B cal
        block.extend(cal)
        block.append(1)
        block.extend(cal)
        assert _CALENDAR_SEPARATOR.search(block) is not None
        cal_end = len(block)
        # Pad up to youth extension flag (0 = no extra selector) and youth flags/date/grade
        youth_flags_start = cal_end + _YOUTH_FLAGS_OFFSET
        youth_date_start = youth_flags_start + 24
        youth_grade_start = youth_date_start + _YOUTH_PREFIX_BYTES
        total_len = youth_grade_start + 9 + 16
        block.extend(bytes(total_len - cal_end))
        block[cal_end + _YOUTH_EXTENSION_FLAG] = 0
        # Match _YOUTH_FLAGS: [\x01\x02][\x01-\x04]{7}[\x01-\x03][\x01-\x04]{10}\x00\x01{4}
        youth_flags = bytes([1]) + bytes([1] * 7) + bytes([1]) + bytes([1] * 10) + b"\x00" + b"\x01" * 4
        block[youth_flags_start : youth_flags_start + 24] = youth_flags
        block[youth_date_start : youth_date_start + 4] = cal_date
        block[youth_grade_start] = yth
        block[youth_grade_start + 1] = 0
        block[youth_grade_start + 2] = 0
        block[youth_grade_start + 3] = 0
        block[youth_grade_start + 4 : youth_grade_start + 9] = b"\xff" * 5
        return bytes(block)

    # Decoy secondary block inside the second club's span (BEFORE spans[-1].record_end)
    decoy_start = len(buf)
    buf.extend(bytes(32))
    buf.extend(_make_secondary_block(our_club_index, 2, 3))
    buf.extend(bytes(32))
    other_end = len(buf)

    # Real secondary block AFTER spans[-1].record_end
    buf.extend(bytes(32))
    buf.extend(_make_secondary_block(our_club_index, training_grade, youth_grade))
    buf.extend(bytes(32))

    our_span = ClubRecordSpan(
        club_uid=our_club_uid,
        record_start=0,
        record_end=our_end,
        team_list_end=0,
        youth_ratings=(12, 11),
        training_stadium_ordinal=None,
    )
    other_span = ClubRecordSpan(
        club_uid=other_club_uid,
        record_start=decoy_start,
        record_end=other_end,
        team_list_end=decoy_start,
        youth_ratings=None,
        training_stadium_ordinal=None,
    )
    return bytes(buf), ci, (our_span, other_span)


class TestVerifiedBuildHelperUnit(unittest.TestCase):
    def test_fm27_verified_builds_reads_from_fmsave_or_falls_back(self) -> None:
        builds = mapper._fmsave_adapter.fm27_verified_builds()
        self.assertIn("27.1.1+2511875", builds)
        self.assertIn("27.2.0+2531741", builds)
        self.assertIn("27.2.1+2536568", builds)

    def test_fm27_verified_builds_fallback_when_fmsave_save_missing_constants(self) -> None:
        stub_save_mod = types.ModuleType("fmsave._save")
        with mock.patch.dict(sys.modules, {"fmsave._save": stub_save_mod}):
            builds = mapper._fmsave_adapter.fm27_verified_builds()
            self.assertTrue(mapper._fmsave_adapter.should_read_fm27_grades(4000, "27.2.1+2536568"))
            self.assertFalse(mapper._fmsave_adapter.should_read_fm27_grades(3999, "27.2.1+2536568"))
            self.assertTrue(mapper._fmsave_adapter.has_verified_training_intensity("27.2.1+2536568"))
            self.assertTrue(mapper._fmsave_adapter.should_allow_calendar_variants("27.2.1+2536568"))
            self.assertFalse(mapper._fmsave_adapter.should_allow_calendar_variants("27.1.1+2511875"))
            self.assertFalse(mapper._fmsave_adapter.should_allow_calendar_variants("27.2.0+2531741"))
            self.assertFalse(mapper._fmsave_adapter.should_allow_calendar_variants(None))
        self.assertEqual(builds, ("27.1.1+2511875", "27.2.0+2531741", "27.2.1+2536568"))


class TestFastExtractorsFmsave0186Parity(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        if not HAS_FMSAVE:
            if _require_fmsave():
                raise AssertionError(
                    "FM27_REQUIRE_FMSAVE=1 is set, but real fmsave wheel is not installed"
                )
            raise unittest.SkipTest("real fmsave wheel not installed")

    def _capture_fallbacks(self) -> list[tuple[str, Exception]]:
        fallbacks: list[tuple[str, Exception]] = []
        orig = mapper._record_fast_fallback

        def _spy(name: str, exc: Exception) -> None:
            fallbacks.append((name, exc))

        mapper._record_fast_fallback = _spy
        self.addCleanup(setattr, mapper, "_record_fast_fallback", orig)
        return fallbacks

    def test_facilities_fast_parity_on_27_1_1_and_27_2_0_with_secondary_grades(self) -> None:
        from fmsave._save import FM27_27_1_1_BUILD, FM27_27_2_0_BUILD, FM27_27_2_1_BUILD, GAME_DB_SECTION

        for build in (FM27_27_1_1_BUILD, FM27_27_2_0_BUILD, FM27_27_2_1_BUILD):
            with self.subTest(build=build):
                fallbacks = self._capture_fallbacks()
                game_db, ci, spans = _build_synthetic_facilities_game_db(
                    build,
                    our_club_uid=50,
                    our_club_index=3,
                    corporate_raw=14,
                    training_grade=16,
                    youth_grade=13,
                )

                @contextlib.contextmanager
                def _section(_name: str) -> Any:
                    yield game_db

                ctx = types.SimpleNamespace(
                    info=types.SimpleNamespace(
                        build=build,
                        game="FM27",
                        file_name="test.fm",
                        section_schemas={GAME_DB_SECTION: 4000},
                    ),
                    section=_section,
                    club_index=lambda: ci,
                    own_club_record_spans=lambda: spans,
                )
                save = types.SimpleNamespace(_context=ctx)

                result = mapper._extract_club_facilities_fast(save, 50)
                self.assertEqual(fallbacks, [], f"unexpected facilities fallback on {build}: {fallbacks}")
                self.assertIsNotNone(result)
                assert result is not None
                self.assertEqual(result.get("training"), "16/20")
                self.assertEqual(result.get("youth"), "13/20")
                self.assertIn("corporate", result)

    def test_facilities_fast_passes_allow_calendar_variants_per_build(self) -> None:
        import fmsave.readers.facilities as facilities_reader
        from fmsave._save import FM27_27_1_1_BUILD, FM27_27_2_0_BUILD, FM27_27_2_1_BUILD, GAME_DB_SECTION

        for build, expected_grades, expected_cal_variants in (
            (FM27_27_1_1_BUILD, True, False),
            (FM27_27_2_0_BUILD, True, False),
            (FM27_27_2_1_BUILD, True, True),
        ):
            with self.subTest(build=build):
                fallbacks = self._capture_fallbacks()
                game_db, ci, spans = _build_synthetic_facilities_game_db(
                    build,
                    our_club_uid=50,
                    our_club_index=3,
                    corporate_raw=14,
                    training_grade=16,
                    youth_grade=13,
                )
                captured_kwargs: dict[str, Any] = {}
                orig_read = facilities_reader.read_club_facilities

                def _spy_read_club_facilities(*args: Any, **kwargs: Any) -> Any:
                    captured_kwargs.update(kwargs)
                    return orig_read(*args, **kwargs)

                @contextlib.contextmanager
                def _section(_name: str) -> Any:
                    yield game_db

                ctx = types.SimpleNamespace(
                    info=types.SimpleNamespace(
                        build=build,
                        game="FM27",
                        file_name="test.fm",
                        section_schemas={GAME_DB_SECTION: 4000},
                    ),
                    section=_section,
                    club_index=lambda: ci,
                    own_club_record_spans=lambda: spans,
                )
                save = types.SimpleNamespace(_context=ctx)

                with mock.patch.object(
                    facilities_reader, "read_club_facilities", side_effect=_spy_read_club_facilities
                ):
                    result = mapper._extract_club_facilities_fast(save, 50)

                self.assertEqual(fallbacks, [])
                self.assertIsNotNone(result)
                self.assertEqual(captured_kwargs.get("read_fm27_grades"), expected_grades)
                self.assertEqual(captured_kwargs.get("allow_calendar_variants"), expected_cal_variants)

    def test_facilities_fast_disables_fm27_grades_on_unverified_build(self) -> None:
        from fmsave._layouts import fm27_27_1_0
        from fmsave._save import GAME_DB_SECTION

        unverified_build = next(iter(fm27_27_1_0.KNOWN_BUILDS), fm27_27_1_0.BUILD)
        fallbacks = self._capture_fallbacks()
        game_db, ci, spans = _build_synthetic_facilities_game_db(
            unverified_build,
            our_club_uid=50,
            our_club_index=3,
            corporate_raw=14,
            training_grade=16,
            youth_grade=13,
        )

        @contextlib.contextmanager
        def _section(_name: str) -> Any:
            yield game_db

        ctx = types.SimpleNamespace(
            info=types.SimpleNamespace(
                build=unverified_build,
                game="FM27",
                file_name="test.fm",
                section_schemas={GAME_DB_SECTION: 4000},
            ),
            section=_section,
            club_index=lambda: ci,
            own_club_record_spans=lambda: spans,
        )
        save = types.SimpleNamespace(_context=ctx)

        result = mapper._extract_club_facilities_fast(save, 50)
        self.assertEqual(fallbacks, [])
        self.assertIsNotNone(result)
        assert result is not None
        self.assertNotIn("training", result)
        self.assertNotIn("youth", result)
        self.assertIn("corporate", result)

    def test_players_fast_sets_has_verified_training_intensity_per_build(self) -> None:
        import fmsave.readers.players as players_reader
        from fmsave._save import FM27_27_1_1_BUILD, FM27_27_2_0_BUILD, FM27_27_2_1_BUILD, GAME_DB_SECTION

        cases = [
            (FM27_27_1_1_BUILD, True),
            (FM27_27_2_0_BUILD, True),
            (FM27_27_2_1_BUILD, True),
            ("27.0.0+2490000", False),
            ("27.1.0+2500000", False),
        ]

        for build, expected_flag in cases:
            with self.subTest(build=build):
                captured_kwargs: dict[str, Any] = {}

                def _spy_build_player_decoder(
                    layout: Any,
                    club_index: Any,
                    name_pools: Any,
                    clock: Any,
                    person_layout: Any,
                    contract_layout: Any,
                    file_name: str,
                    *,
                    has_individual_training: bool = False,
                    has_verified_training_intensity: bool = False,
                ) -> Any:
                    captured_kwargs["has_individual_training"] = has_individual_training
                    captured_kwargs["has_verified_training_intensity"] = has_verified_training_intensity
                    raise RuntimeError("stop-after-capture")

                @contextlib.contextmanager
                def _section(_name: str) -> Any:
                    yield struct.pack("<I", 10) + b"\x00" * 60

                fake_records = types.SimpleNamespace(
                    record_offsets=(0,),
                    ambiguous_positions=set(),
                    layout=types.SimpleNamespace(team_id_offset=0),
                )
                ctx = types.SimpleNamespace(
                    info=types.SimpleNamespace(
                        build=build,
                        game="FM27",
                        file_name="test.fm",
                        game_date=datetime.date(2026, 10, 15),
                        section_schemas={GAME_DB_SECTION: 4000},
                    ),
                    section=_section,
                    club_index=lambda: types.SimpleNamespace(
                        club_by_uid={50: types.SimpleNamespace(uid=50, name="KVV Zelzate", teams=())},
                        team_to_club={10: (50, "first_team")},
                        affiliate_team_to_club={},
                    ),
                    name_pools=lambda: object(),
                    player_records=lambda: fake_records,
                )
                save = types.SimpleNamespace(_context=ctx)
                self._capture_fallbacks()

                with mock.patch.object(
                    players_reader, "build_player_decoder", side_effect=_spy_build_player_decoder
                ):
                    mapper._extract_club_players_fast(save, 50)

                self.assertEqual(
                    captured_kwargs.get("has_verified_training_intensity"),
                    expected_flag,
                    f"build={build} captured={captured_kwargs}",
                )
                self.assertTrue(captured_kwargs.get("has_individual_training"))

    def test_finances_fast_passes_month_label_clock_on_month_end_save(self) -> None:
        import fmsave.readers.finances as finances_reader
        from fmsave._save import FM27_27_2_0_BUILD, GAME_DB_SECTION, Save

        fallbacks = self._capture_fallbacks()
        captured: dict[str, Any] = {}

        def _spy_read_club_finances(*args: Any, **kwargs: Any) -> tuple[tuple[Any, ...], tuple[Any, ...], Any]:
            captured["args"] = args
            captured["kwargs"] = kwargs
            return ((), (), None)

        @contextlib.contextmanager
        def _section(_name: str) -> Any:
            yield b"\x00" * 64

        club = types.SimpleNamespace(uid=50, name="KVV Zelzate")
        ci = types.SimpleNamespace(
            clubs=(club,),
            club_by_uid={50: club},
            uid_by_club_index={0: 50},
            table_layout=types.SimpleNamespace(count_range=(1, 10)),
        )
        span = types.SimpleNamespace(club_uid=50, record_start=0, record_end=64)
        ctx = types.SimpleNamespace(
            info=types.SimpleNamespace(
                build=FM27_27_2_0_BUILD,
                game="FM27",
                file_name="test.fm",
                game_date=datetime.date(2026, 10, 31),
                section_schemas={GAME_DB_SECTION: 4000},
            ),
            section=_section,
            club_index=lambda: ci,
            own_club_record_spans=lambda: (span,),
        )

        # Bind the real fmsave Save._finance_month_label_clock to our fake save
        fake_save = types.SimpleNamespace(
            _context=ctx,
            _simulation_date=datetime.date(2026, 10, 30),
        )
        fake_save._finance_month_label_clock = Save._finance_month_label_clock.__get__(fake_save, object)

        with mock.patch.object(finances_reader, "read_club_finances", side_effect=_spy_read_club_finances):
            res = mapper._extract_club_finances_fast(fake_save, 50)

        self.assertEqual(fallbacks, [])
        self.assertEqual(res, [])
        self.assertEqual(captured["kwargs"].get("month_label_clock"), datetime.date(2026, 10, 30))

    def test_finances_fast_falls_back_cleanly_when_month_label_clock_helper_absent(self) -> None:
        import fmsave.readers.finances as finances_reader
        from fmsave._save import FM27_27_2_0_BUILD, GAME_DB_SECTION

        fallbacks = self._capture_fallbacks()
        captured: dict[str, Any] = {}

        def _spy_read_club_finances(*args: Any, **kwargs: Any) -> tuple[tuple[Any, ...], tuple[Any, ...], Any]:
            captured["kwargs"] = kwargs
            return ((), (), None)

        @contextlib.contextmanager
        def _section(_name: str) -> Any:
            yield b"\x00" * 64

        club = types.SimpleNamespace(uid=50, name="KVV Zelzate")
        ci = types.SimpleNamespace(
            clubs=(club,),
            club_by_uid={50: club},
            uid_by_club_index={0: 50},
            table_layout=types.SimpleNamespace(count_range=(1, 10)),
        )
        span = types.SimpleNamespace(club_uid=50, record_start=0, record_end=64)
        ctx = types.SimpleNamespace(
            info=types.SimpleNamespace(
                build=FM27_27_2_0_BUILD,
                game="FM27",
                file_name="test.fm",
                game_date=datetime.date(2026, 10, 31),
                section_schemas={GAME_DB_SECTION: 4000},
            ),
            section=_section,
            club_index=lambda: ci,
            own_club_record_spans=lambda: (span,),
        )
        fake_save = types.SimpleNamespace(_context=ctx)

        with mock.patch.object(finances_reader, "read_club_finances", side_effect=_spy_read_club_finances):
            res = mapper._extract_club_finances_fast(fake_save, 50)

        self.assertEqual(fallbacks, [])
        self.assertEqual(res, [])
        self.assertEqual(captured["kwargs"].get("month_label_clock"), datetime.date(2026, 10, 31))

    def test_injuries_fast_emits_expected_return_and_preserves_repeat_active_injuries(self) -> None:
        import fmsave.readers.injuries as injuries_reader
        from fmsave._save import FM27_27_2_0_BUILD, INJURY_MANAGER_SECTION

        fallbacks = self._capture_fallbacks()
        layout = injuries_reader.find_injury_manager_layout(None, FM27_27_2_0_BUILD)
        typed_stride = layout.array_strides[layout.typed_array_index]

        # Build 4 typed injury rows for the same player (pidx=7 -> selector=8, type_id=42):
        # 1. Active injury returning 15/11/2026
        # 2. Exact duplicate of #1 (same player, type, return date) -> deduplicated
        # 3. Repeat active injury of same type returning 01/12/2026 -> kept!
        # 4. Past/inactive injury returning 01/10/2026 (< game_date 20/10/2026) -> excluded
        row_dates = [
            datetime.date(2026, 11, 15),
            datetime.date(2026, 11, 15),
            datetime.date(2026, 12, 1),
            datetime.date(2026, 10, 1),
        ]
        typed_offset = 16
        section = bytearray(typed_offset + len(row_dates) * typed_stride + 16)
        for idx, rdate in enumerate(row_dates):
            base = typed_offset + idx * typed_stride
            section[base + layout.date_offset : base + layout.date_offset + 4] = _encode_fm_date(rdate)
            struct.pack_into("<I", section, base + layout.selector_offset, 8)
            struct.pack_into("<H", section, base + layout.typed_type_offset, 42)

        fake_walk = types.SimpleNamespace(typed_offset=typed_offset, typed_rows=len(row_dates))
        fake_player = types.SimpleNamespace(uid=1001, name="Quinten Boudry")

        @contextlib.contextmanager
        def _section(_name: str) -> Any:
            yield bytes(section)

        ctx = types.SimpleNamespace(
            info=types.SimpleNamespace(
                build=FM27_27_2_0_BUILD,
                game="FM27",
                file_name="test.fm",
                section_schemas={INJURY_MANAGER_SECTION: None},
            ),
            section=_section,
        )
        fake_save = types.SimpleNamespace(
            _context=ctx,
            injury_types=lambda: (types.SimpleNamespace(id=42, name="Hamstring Strain"),),
        )

        orig_pindex_map = mapper._STATE.get("squad_pindex_map")
        mapper._STATE["squad_pindex_map"] = {7: fake_player}
        try:
            with mock.patch.object(injuries_reader, "walk_injury_manager", return_value=fake_walk):
                rows = mapper._extract_club_injuries_fast(
                    fake_save, 50, {1001}, datetime.date(2026, 10, 20)
                )
        finally:
            if orig_pindex_map is None:
                mapper._STATE.pop("squad_pindex_map", None)
            else:
                mapper._STATE["squad_pindex_map"] = orig_pindex_map

        self.assertEqual(fallbacks, [])
        self.assertIsNotNone(rows)
        assert rows is not None
        self.assertEqual(len(rows), 2)
        self.assertEqual([r["expectedReturn"] for r in rows], ["15/11/2026", "01/12/2026"])
        self.assertEqual([r["date"] for r in rows], ["15/11/2026", "01/12/2026"])
        self.assertTrue(all(r["playerUid"] == 1001 and r["typeName"] == "Hamstring Strain" for r in rows))

    def test_injuries_fast_excludes_loaned_out_player_in_squad_pindex_map(self) -> None:
        import fmsave._scan as fmsave_scan
        import fmsave.readers.injuries as injuries_reader
        from fmsave._save import FM27_27_2_0_BUILD, INJURY_MANAGER_SECTION

        fallbacks = self._capture_fallbacks()
        layout = injuries_reader.find_injury_manager_layout(None, FM27_27_2_0_BUILD)
        typed_stride = layout.array_strides[layout.typed_array_index]

        # Row 0: managed player (pidx=7 -> selector=8, uid=1001)
        # Row 1: loaned-out player present in squad_pindex_map (pidx=8 -> selector=9, uid=202)
        typed_offset = 16
        section = bytearray(typed_offset + 2 * typed_stride + 16)
        for idx, (selector, type_id, rdate) in enumerate((
            (8, 42, datetime.date(2026, 11, 15)),
            (9, 43, datetime.date(2026, 12, 10)),
        )):
            base = typed_offset + idx * typed_stride
            section[base + layout.date_offset : base + layout.date_offset + 4] = _encode_fm_date(rdate)
            struct.pack_into("<I", section, base + layout.selector_offset, selector)
            struct.pack_into("<H", section, base + layout.typed_type_offset, type_id)

        fake_walk = types.SimpleNamespace(typed_offset=typed_offset, typed_rows=2)
        managed_player = types.SimpleNamespace(uid=1001, name="Quinten Boudry")
        loaned_out_player = types.SimpleNamespace(uid=202, name="Loaned Striker")

        @contextlib.contextmanager
        def _section(_name: str) -> Any:
            yield bytes(section)

        ctx = types.SimpleNamespace(
            info=types.SimpleNamespace(
                build=FM27_27_2_0_BUILD,
                game="FM27",
                file_name="test.fm",
                section_schemas={INJURY_MANAGER_SECTION: None},
            ),
            section=_section,
        )
        fake_save = types.SimpleNamespace(
            _context=ctx,
            injury_types=lambda: (
                types.SimpleNamespace(id=42, name="Hamstring Strain"),
                types.SimpleNamespace(id=43, name="Torn Hamstring"),
            ),
        )

        orig_pindex_map = mapper._STATE.get("squad_pindex_map")
        mapper._STATE["squad_pindex_map"] = {7: managed_player, 8: loaned_out_player}
        try:
            with (
                mock.patch.object(injuries_reader, "walk_injury_manager", return_value=fake_walk),
                mock.patch.object(fmsave_scan, "decode_date", wraps=fmsave_scan.decode_date) as decode_spy,
            ):
                rows = mapper._extract_club_injuries_fast(
                    fake_save, 50, {1001}, datetime.date(2026, 10, 20)
                )
        finally:
            if orig_pindex_map is None:
                mapper._STATE.pop("squad_pindex_map", None)
            else:
                mapper._STATE["squad_pindex_map"] = orig_pindex_map

        self.assertEqual(fallbacks, [])
        self.assertIsNotNone(rows)
        assert rows is not None
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["playerUid"], 1001)
        self.assertEqual(rows[0]["typeName"], "Hamstring Strain")
        # Loaned-out player row must be skipped BEFORE decode_date is invoked
        self.assertEqual(decode_spy.call_count, 1)

    def test_league_table_and_rules_fast_prefers_domestic_over_36_team_uefa(self) -> None:
        import fmsave.readers.league_tables as lt_reader
        import fmsave.readers.rules as rules_reader
        from fmsave._save import FM27_27_2_0_BUILD

        fallbacks = self._capture_fallbacks()

        # Team 1001 belongs to managed club_uid=100
        uefa_team_ids = [1001] + [2000 + i for i in range(35)]
        domestic_team_ids = [1001] + [3000 + i for i in range(19)]

        uefa_group = tuple(types.SimpleNamespace(team_id=tid) for tid in uefa_team_ids)
        domestic_group = tuple(types.SimpleNamespace(team_id=tid) for tid in domestic_team_ids)

        def _make_rows(team_ids: list[int], played: int) -> list[Any]:
            out = []
            for idx, tid in enumerate(team_ids, start=1):
                cid = 100 if tid == 1001 else tid
                out.append(
                    types.SimpleNamespace(
                        position=idx,
                        team_id=tid,
                        club_uid=cid,
                        team_slot=0,
                        club_name="Managed FC" if cid == 100 else f"Club {cid}",
                        played=played,
                        won=played // 2,
                        drawn=0,
                        lost=played - (played // 2),
                        goals_for=played * 2,
                        goals_against=played,
                        points=(played // 2) * 3,
                    )
                )
            return out

        uefa_rows = _make_rows(uefa_team_ids, played=6)
        domestic_rows = _make_rows(domestic_team_ids, played=10)

        # Fixtures so _vote_group_comp resolves UEFA group -> 1301394 and domestic group -> 11
        fixtures = []
        for tid in uefa_team_ids:
            fixtures.append(types.SimpleNamespace(home_team_id=tid, away_team_id=1001, stage_id=900))
        for tid in domestic_team_ids:
            fixtures.append(types.SimpleNamespace(home_team_id=tid, away_team_id=1001, stage_id=100))

        stage_index = types.SimpleNamespace(
            stage_by_id={
                900: types.SimpleNamespace(competition_id=1301394),
                100: types.SimpleNamespace(competition_id=11),
            }
        )
        comp_names = {1301394: "UEFA Champions League", 11: "Premier League"}
        comp_index = types.SimpleNamespace(name_for=lambda cid: comp_names.get(cid))
        club_index = types.SimpleNamespace(team_to_club={1001: (100, 0)})

        uefa_rule_block = types.SimpleNamespace(
            rounds=[1] * 8, promotion_places=8, playoff_places=16, relegation_places=0, prize_money=10_000_000
        )
        domestic_rule_block = types.SimpleNamespace(
            rounds=[1] * 38, promotion_places=0, playoff_places=0, relegation_places=3, prize_money=50_000_000
        )
        span_records = types.SimpleNamespace(
            table_blocks=list(uefa_group) + list(domestic_group),
            fixtures=fixtures,
            rules_blocks=[uefa_rule_block, domestic_rule_block],
        )
        ctx = types.SimpleNamespace(
            info=types.SimpleNamespace(build=FM27_27_2_0_BUILD, game="FM27", file_name="test.fm"),
            club_index=lambda: club_index,
            stage_index=lambda: stage_index,
            competition_index=lambda: comp_index,
            span_records=lambda: span_records,
        )
        fake_save = types.SimpleNamespace(_context=ctx)

        def _fake_rows_for(group: tuple[Any, ...], _ci: Any, _layout: Any) -> tuple[list[Any], dict[str, int]]:
            if len(group) == 36:
                return uefa_rows, {}
            return domestic_rows, {}

        fake_runs = [frozenset(uefa_team_ids), frozenset(domestic_team_ids)]

        for club_div_id in (11, None):
            mapper.step_close()
            mapper._STATE["club_division_id"] = club_div_id
            mapper._STATE["first_team_id"] = 1001
            mapper._STATE["defer_competition_rules"] = True
            mapper._STATE["comp_name_by_id"] = dict(comp_names)
            with (
                mock.patch.object(lt_reader, "distinct_blocks", return_value=(span_records.table_blocks, 0)),
                mock.patch.object(lt_reader, "group_blocks", return_value=[uefa_group, domestic_group]),
                mock.patch.object(lt_reader, "drop_superseded_groups", return_value=([uefa_group, domestic_group], 0)),
                mock.patch.object(lt_reader, "_rows_for", side_effect=_fake_rows_for),
                mock.patch.object(rules_reader, "_table_run_after_each_block", return_value=fake_runs),
            ):
                best_lt, best_row, rules = mapper._extract_club_league_table_and_rules_fast(fake_save, 100)

            self.assertEqual(fallbacks, [])
            self.assertIsNotNone(best_lt)
            self.assertIsNotNone(best_row)
            self.assertIsNotNone(rules)
            assert best_lt is not None and rules is not None
            self.assertEqual(best_lt.competition_id, 11)
            self.assertEqual(best_lt.competition_name, "Premier League")
            self.assertEqual(best_lt.club_count, 20)
            self.assertEqual(rules["competitionName"], "Premier League")
            self.assertEqual(rules["relegationPlaces"], 3)
            self.assertEqual(rules["fixturesPerClub"], 38)


if __name__ == "__main__":
    unittest.main()
