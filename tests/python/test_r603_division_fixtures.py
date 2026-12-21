"""R603 unit tests for compact domestic division fixture serialization in step_league_table."""

from __future__ import annotations

import datetime
import importlib.util
import json
import os
import sys
import types
import unittest
from contextlib import contextmanager
from types import SimpleNamespace
from typing import Any


REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
PUBLIC_DIR = os.path.join(REPO_ROOT, "public")
MAPPER_PATH = os.path.join(PUBLIC_DIR, "fm-save-mapper.py")
ADAPTER_PATH = os.path.join(PUBLIC_DIR, "fm_fmsave_adapter.py")


def _load_module(name: str, path: str) -> types.ModuleType:
    if PUBLIC_DIR not in sys.path:
        sys.path.insert(0, PUBLIC_DIR)
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@contextmanager
def _patch_fmsave_modules(stubs: dict[str, types.ModuleType]):
    saved = {k: sys.modules.get(k) for k in stubs}
    try:
        sys.modules.update(stubs)
        yield
    finally:
        for k, prev in saved.items():
            if prev is None:
                sys.modules.pop(k, None)
            else:
                sys.modules[k] = prev


class TestR603DivisionFixtures(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.mapper = _load_module("fm_save_mapper_r603", MAPPER_PATH)
        cls.adapter = _load_module("fm_fmsave_adapter_r603", ADAPTER_PATH)

    def _reset_state(self) -> None:
        st = self.mapper._STATE
        st["save"] = None
        st["club_uid"] = 101
        st["club_division_id"] = 11
        st["first_team_id"] = 1001
        st["fast_sync"] = False
        st["upcoming_fixtures"] = [{"opponent": "Kingsport United", "competition": "Premier League"}]
        st["played_matches"] = []
        st["comp_name_by_id"] = {11: "Premier League", 99: "FA Cup"}
        st["competition_rules"] = {}
        st["warnings"] = []
        st["span_kept_fixtures"] = None
        st["prefetched_match_summaries"] = None
        st["prefetched_stage_index"] = None
        st["prefetched_competition_index"] = None
        st["prefetched_stadium_index"] = None
        st["prefetched_sponsorships"] = None
        st["league_standing"] = None
        st["step_timings_ms"] = {}

    def _make_fake_table(self) -> Any:
        rows = [
            SimpleNamespace(
                position=1,
                club_uid=101,
                club_name="Arsenal",
                team_id=1001,
                team_slot=0,
                played=2,
                won=2,
                drawn=0,
                lost=0,
                goals_for=5,
                goals_against=1,
                points=6,
                form=["W", "W"],
                home=SimpleNamespace(played=1, won=1, drawn=0, lost=0, goals_for=3, goals_against=1, points=3),
                away=SimpleNamespace(played=1, won=1, drawn=0, lost=0, goals_for=2, goals_against=0, points=3),
            ),
            SimpleNamespace(
                position=2,
                club_uid=102,
                club_name="Kingsport United",
                team_id=1002,
                team_slot=0,
                played=2,
                won=1,
                drawn=0,
                lost=1,
                goals_for=3,
                goals_against=3,
                points=3,
                form=["L", "W"],
                home=None,
                away=None,
            ),
            SimpleNamespace(
                position=3,
                club_uid=103,
                club_name="Harbor City",
                team_id=1003,
                team_slot=0,
                played=2,
                won=0,
                drawn=0,
                lost=2,
                goals_for=0,
                goals_against=4,
                points=0,
                form=["L", "L"],
                home=None,
                away=None,
            ),
        ]
        return SimpleNamespace(
            competition_id=11,
            competition_name="Premier League",
            club_count=3,
            rows=rows,
        )

    def test_step_league_table_serializes_compact_fixtures_before_clearing_cache(self) -> None:
        self._reset_state()
        lt = self._make_fake_table()
        fake_save = SimpleNamespace(league_tables=lambda: [lt])
        self.mapper._STATE["save"] = fake_save
        self.mapper._STATE["span_kept_fixtures"] = [
            # Played domestic league match
            SimpleNamespace(
                competition_id=11,
                home_club_uid=101,
                away_club_uid=102,
                home_team_slot=0,
                away_team_slot=0,
                home_goals=3,
                away_goals=1,
                date=datetime.date(2026, 8, 15),
                played=True,
            ),
            # Remaining unplayed domestic league match
            SimpleNamespace(
                competition_id=11,
                home_club_uid=102,
                away_club_uid=101,
                home_team_slot=0,
                away_team_slot=0,
                home_goals=None,
                away_goals=None,
                date=datetime.date(2027, 1, 24),
                played=False,
            ),
            # Duplicate unplayed anchor + scored duplicate (dedup keeps played)
            {
                "competitionId": 11,
                "homeClubUid": 103,
                "awayClubUid": 101,
                "homeGoals": None,
                "awayGoals": None,
                "dateIso": "2026-08-22",
                "played": False,
            },
            {
                "competitionId": 11,
                "homeClubUid": 103,
                "awayClubUid": 101,
                "homeGoals": 0,
                "awayGoals": 2,
                "dateIso": "2026-08-22",
                "played": True,
            },
            # Different competition (FA Cup) — must be excluded
            SimpleNamespace(
                competition_id=99,
                home_club_uid=101,
                away_club_uid=102,
                home_team_slot=0,
                away_team_slot=0,
                home_goals=1,
                away_goals=0,
                date=datetime.date(2026, 9, 10),
                played=True,
            ),
            # Reserve team slot — must be excluded
            SimpleNamespace(
                competition_id=11,
                home_club_uid=101,
                away_club_uid=102,
                home_team_slot=1,
                away_team_slot=0,
                home_goals=2,
                away_goals=2,
                date=datetime.date(2026, 9, 12),
                played=True,
            ),
            # Non-division club — must be excluded
            SimpleNamespace(
                competition_id=11,
                home_club_uid=101,
                away_club_uid=999,
                home_team_slot=0,
                away_team_slot=0,
                home_goals=4,
                away_goals=0,
                date=datetime.date(2026, 9, 14),
                played=True,
            ),
        ]

        orig_fast = self.mapper._extract_club_league_table_and_rules_fast
        orig_evict = self.mapper._evict_finished_span_phase_cache
        try:
            self.mapper._extract_club_league_table_and_rules_fast = lambda _s, _c: (lt, lt.rows[0], None)
            self.mapper._evict_finished_span_phase_cache = lambda _s: None
            raw_json = self.mapper.step_league_table()
        finally:
            self.mapper._extract_club_league_table_and_rules_fast = orig_fast
            self.mapper._evict_finished_span_phase_cache = orig_evict

        result = json.loads(raw_json)
        self.assertIsInstance(result, dict)
        standing = self.mapper._STATE["league_standing"]
        self.assertIsNotNone(standing)
        fixtures = standing.get("fixtures")
        self.assertIsInstance(fixtures, list)
        self.assertEqual(len(fixtures), 3)

        # Sorted chronologically
        self.assertEqual(
            fixtures[0],
            {
                "homeClubUid": 101,
                "awayClubUid": 102,
                "homeGoals": 3,
                "awayGoals": 1,
                "dateIso": "2026-08-15",
                "played": True,
            },
        )
        self.assertEqual(
            fixtures[1],
            {
                "homeClubUid": 103,
                "awayClubUid": 101,
                "homeGoals": 0,
                "awayGoals": 2,
                "dateIso": "2026-08-22",
                "played": True,
            },
        )
        self.assertEqual(
            fixtures[2],
            {
                "homeClubUid": 102,
                "awayClubUid": 101,
                "homeGoals": None,
                "awayGoals": None,
                "dateIso": "2027-01-24",
                "played": False,
            },
        )

        # Zero raw CA/PA keys anywhere in serialized fixtures
        serialized = json.dumps(fixtures).lower()
        for forbidden in ("current_ability", "potential_ability", "rawca", "rawpa"):
            self.assertNotIn(forbidden, serialized)

        # Caches still cleared after extraction
        self.assertIsNone(self.mapper._STATE["span_kept_fixtures"])

    def test_fast_sync_skips_division_fixtures(self) -> None:
        self._reset_state()
        self.mapper._STATE["fast_sync"] = True
        self.mapper._STATE["span_kept_fixtures"] = [
            {
                "competitionId": 11,
                "homeClubUid": 101,
                "awayClubUid": 102,
                "homeGoals": 2,
                "awayGoals": 0,
                "dateIso": "2026-08-15",
                "played": True,
            }
        ]
        fixtures = self.mapper._extract_division_fixtures(None, 11, [{"clubUid": 101}, {"clubUid": 102}])
        self.assertEqual(fixtures, [])

    def test_adapter_extract_division_fixtures_fast_with_raw_span_records(self) -> None:
        # Build wheel-independent fmsave stubs for extract_division_fixtures_fast
        frozen_mod = types.ModuleType("fmsave._frozen")
        frozen_mod.FrozenMapping = dict  # type: ignore[attr-defined]

        layouts_mod = types.ModuleType("fmsave._layouts")
        layouts_mod.FixtureCalendarLayout = object  # type: ignore[attr-defined]
        layouts_mod.find_layout = lambda *_a, **_kw: SimpleNamespace(
            layout=SimpleNamespace(round_index_none_value=0xFFFF)
        )  # type: ignore[attr-defined]

        save_mod = types.ModuleType("fmsave._save")
        save_mod.SPAN_REGION = "span"  # type: ignore[attr-defined]

        scan_mod = types.ModuleType("fmsave._scan")
        scan_mod.decode_date = lambda raw, _off: datetime.date(2026, 8, 15) if raw[0] == 1 else datetime.date(2027, 1, 24)  # type: ignore[attr-defined]

        models_mod = types.ModuleType("fmsave.models")

        class _FakeFixture:
            def __init__(self, **kwargs: Any) -> None:
                for k, v in kwargs.items():
                    setattr(self, k, v)

        models_mod.Fixture = _FakeFixture  # type: ignore[attr-defined]

        readers_fix_mod = types.ModuleType("fmsave.readers.fixtures")
        readers_fix_mod._club_fields = lambda entry, _cbu: (
            (entry[0], f"Club {entry[0]}", f"C{entry[0]}", entry[1]) if entry else (None, None, None, None)
        )  # type: ignore[attr-defined]
        readers_fix_mod.kick_off_time_of = lambda _packed, _layout: datetime.time(15, 0)  # type: ignore[attr-defined]

        readers_res_mod = types.ModuleType("fmsave.readers.results")
        readers_res_mod.find_result_layout = lambda _build: object()  # type: ignore[attr-defined]

        root_mod = types.ModuleType("fmsave")
        readers_mod = types.ModuleType("fmsave.readers")
        root_mod._frozen = frozen_mod  # type: ignore[attr-defined]
        root_mod._layouts = layouts_mod  # type: ignore[attr-defined]
        root_mod._save = save_mod  # type: ignore[attr-defined]
        root_mod._scan = scan_mod  # type: ignore[attr-defined]
        root_mod.models = models_mod  # type: ignore[attr-defined]
        root_mod.readers = readers_mod  # type: ignore[attr-defined]
        readers_mod.fixtures = readers_fix_mod  # type: ignore[attr-defined]
        readers_mod.results = readers_res_mod  # type: ignore[attr-defined]

        stubs = {
            "fmsave": root_mod,
            "fmsave.readers": readers_mod,
            "fmsave._frozen": frozen_mod,
            "fmsave._layouts": layouts_mod,
            "fmsave._save": save_mod,
            "fmsave._scan": scan_mod,
            "fmsave.models": models_mod,
            "fmsave.readers.fixtures": readers_fix_mod,
            "fmsave.readers.results": readers_res_mod,
        }

        raw_records = (
            SimpleNamespace(
                home_team_id=1001,
                away_team_id=1002,
                stage_id=50,
                span_offset=100,
                packed_kick_off=1,
                kick_off_year=2026,
                played=True,
                round_index=1,
                season_start_year=2026,
                match_rules_template=0,
                date2=0,
                phase=0,
                leg=0,
                r39_42=0,
                r47_54=0,
            ),
            SimpleNamespace(
                home_team_id=1002,
                away_team_id=1001,
                stage_id=50,
                span_offset=200,
                packed_kick_off=2,
                kick_off_year=2027,
                played=False,
                round_index=0xFFFF,
                season_start_year=2026,
                match_rules_template=0,
                date2=0,
                phase=0,
                leg=0,
                r39_42=0,
                r47_54=0,
            ),
            # Other competition (cup stage_id=99) — filtered out
            SimpleNamespace(
                home_team_id=1001,
                away_team_id=1002,
                stage_id=99,
                span_offset=300,
                packed_kick_off=1,
                kick_off_year=2026,
                played=True,
                round_index=1,
                season_start_year=2026,
                match_rules_template=0,
                date2=0,
                phase=0,
                leg=0,
                r39_42=0,
                r47_54=0,
            ),
        )

        club_index = SimpleNamespace(
            team_to_club={1001: (101, 0), 1002: (102, 0)},
            club_by_uid={101: "Arsenal", 102: "Kingsport"},
        )
        stage_index = SimpleNamespace(
            stage_by_id={
                50: SimpleNamespace(competition_id=11, round="League"),
                99: SimpleNamespace(competition_id=99, round="Cup"),
            }
        )
        comp_index = SimpleNamespace(name_for=lambda cid: "Premier League" if cid == 11 else "Cup")
        span_records = SimpleNamespace(
            fixture_presence=[
                SimpleNamespace(span_offset=100, played=True),
                SimpleNamespace(span_offset=200, played=False),
            ]
        )

        def _scored(fixtures_tuple: Any, *_args: Any, **_kwargs: Any):
            out = []
            for fx in fixtures_tuple:
                if fx.played:
                    fx.home_goals = 2
                    fx.away_goals = 1
                out.append(fx)
            return tuple(out), {}

        fake_ctx = SimpleNamespace(
            info=SimpleNamespace(build="27.2.0"),
            club_index=lambda: club_index,
            stage_index=lambda: stage_index,
            competition_index=lambda: comp_index,
            span_records=lambda: span_records,
        )
        fake_save = SimpleNamespace(
            info=SimpleNamespace(build="27.2.0"),
            _context=fake_ctx,
            _scored_fixtures=_scored,
        )

        fallbacks: list[str] = []
        state = {
            "span_kept_fixtures": raw_records,
            "prefetched_stage_index": stage_index,
            "prefetched_competition_index": comp_index,
            "prefetched_match_summaries": {},
        }

        with _patch_fmsave_modules(stubs):
            res = self.adapter.extract_division_fixtures_fast(
                fake_save,
                state,
                11,
                {101, 102},
                record_fallback=lambda k, e: fallbacks.append(f"{k}:{type(e).__name__}:{e}"),
            )

        self.assertEqual(fallbacks, [])
        assert res is not None
        self.assertEqual(len(res), 2)
        self.assertEqual(res[0]["homeClubUid"], 101)
        self.assertEqual(res[0]["awayClubUid"], 102)
        self.assertEqual(res[0]["homeGoals"], 2)
        self.assertEqual(res[0]["awayGoals"], 1)
        self.assertTrue(res[0]["played"])
        self.assertEqual(res[1]["homeClubUid"], 102)
        self.assertEqual(res[1]["awayClubUid"], 101)
        self.assertIsNone(res[1]["homeGoals"])
        self.assertFalse(res[1]["played"])

        # Regression: real fmsave==0.21.0 Save shape (@property info + slot _context)
        class RealShapedSave:
            __slots__ = ("_context", "_info", "_scored_fixtures")

            def __init__(self, ctx_obj: Any, info_obj: Any, scored_fn: Any) -> None:
                self._context = ctx_obj
                self._info = info_obj
                self._scored_fixtures = scored_fn

            @property
            def info(self) -> Any:
                return self._info

        real_shaped = RealShapedSave(fake_ctx, SimpleNamespace(build="27.2.0"), _scored)
        real_fallbacks: list[str] = []
        with _patch_fmsave_modules(stubs):
            res_real = self.adapter.extract_division_fixtures_fast(
                real_shaped,
                state,
                11,
                {101, 102},
                record_fallback=lambda k, e: real_fallbacks.append(f"{k}:{type(e).__name__}:{e}"),
            )
        self.assertEqual(real_fallbacks, [])
        assert res_real is not None
        self.assertEqual(len(res_real), 2)
        self.assertTrue(res_real[0]["played"])
        self.assertFalse(res_real[1]["played"])

        # Fallback to ctx.info when save.info is absent
        no_info_save = SimpleNamespace(_context=fake_ctx, _scored_fixtures=_scored)
        no_info_fallbacks: list[str] = []
        with _patch_fmsave_modules(stubs):
            res_no_info = self.adapter.extract_division_fixtures_fast(
                no_info_save,
                state,
                11,
                {101, 102},
                record_fallback=lambda k, e: no_info_fallbacks.append(f"{k}:{type(e).__name__}:{e}"),
            )
        self.assertEqual(no_info_fallbacks, [])
        assert res_no_info is not None
        self.assertEqual(len(res_no_info), 2)

        # Empty/None guard paths (including _context=None returning None with zero fallbacks)
        self.assertIsNone(
            self.adapter.extract_division_fixtures_fast(
                None, state, 11, {101, 102}, record_fallback=lambda k, _e: fallbacks.append(k)
            )
        )
        self.assertIsNone(
            self.adapter.extract_division_fixtures_fast(
                SimpleNamespace(_context=None),
                state,
                11,
                {101, 102},
                record_fallback=lambda k, _e: fallbacks.append(k),
            )
        )
        self.assertEqual(fallbacks, [])


if __name__ == "__main__":
    unittest.main()
