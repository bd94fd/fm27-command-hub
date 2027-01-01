"""Regression tests for R966 Python save-parsing and data accuracy fixes.

Covers:
1. `public/fm-save-mapper.py`: emits explicit boolean `"isLoanedOut"` in `players_out`
   (`True` for club-owned players loaned out to another club or carrying distinct
   `ownerTeamType != teamType` without incoming `parentClub` metadata; `False` for
   permanent players, trialists, and incoming borrowed players).
2. `public/fm_layout_patcher.py` & `public/fm_fmsave_adapter.py`: resolves dynamically
   registered or overridden FM27 builds to their canonical upstream base build
   (`27.0`, `27.1`, `27.2`), preserves all five 27.2.1 capabilities on dynamic future
   patches like `27.2.2+2540000`, propagates/reverts explicit `layout_base` overrides,
   preserves native upstream build pass-through, and keeps runtime wrappers idempotent.
"""

from __future__ import annotations

import datetime
import importlib.util
import json
import os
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
import fm_layout_patcher as patcher

_MAPPER_CACHE: Any = None


def _get_mapper() -> Any:
    global _MAPPER_CACHE
    if _MAPPER_CACHE is not None:
        return _MAPPER_CACHE
    spec = importlib.util.spec_from_file_location(
        "fm_save_mapper_r966", os.path.join(PUBLIC_DIR, "fm-save-mapper.py")
    )
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    try:
        spec.loader.exec_module(mod)
    except ModuleNotFoundError:
        fake_fmsave = types.ModuleType("fmsave")
        fake_fmsave.__version__ = "0.26.4"
        with mock.patch.dict(sys.modules, {"fmsave": fake_fmsave}):
            spec.loader.exec_module(mod)
    _MAPPER_CACHE = mod
    return mod


try:
    import fmsave as _real_fmsave

    HAS_REAL_FMSAVE = callable(getattr(_real_fmsave, "open", None)) and hasattr(
        _real_fmsave, "__file__"
    )
except Exception:
    _real_fmsave = None  # type: ignore[assignment]
    HAS_REAL_FMSAVE = False


def _make_stub_player(
    *,
    uid: int,
    name: str,
    club_uid: int | None,
    on_loan: bool = False,
    on_trial: bool = False,
    team_type: int | None = 0,
    owner_team_type: int | None = None,
    loan_parent_club_uid: int | None = None,
    loan_parent_club_name: str | None = None,
) -> Any:
    contract = types.SimpleNamespace(
        wage=20_000,
        end=datetime.date(2028, 6, 30),
        start=datetime.date(2025, 7, 1),
        type=None,
        loan_start=datetime.date(2026, 8, 1) if on_loan else None,
        loan_end=datetime.date(2027, 6, 30) if on_loan else None,
        loan_parent_club_uid=loan_parent_club_uid,
        loan_parent_club_name=loan_parent_club_name,
        playing_wage_percent=80 if on_loan else None,
        unused_wage_percent=80 if on_loan else None,
        clauses=(),
        bonuses=(),
    )
    return types.SimpleNamespace(
        uid=uid,
        name=name,
        age=23,
        club_uid=club_uid,
        on_loan=on_loan,
        on_trial=on_trial,
        team_slot=0,
        team_id=None,
        team_type=team_type,
        owner_team_type=owner_team_type,
        parent_team_type=None,
        owner_team_id=None,
        loan_parent_team_id=None,
        team_name="First Team",
        team_max_age=None,
        contract=contract,
        positions=types.SimpleNamespace(
            goalkeeper=1,
            defender_left=1,
            defender_center=1,
            defender_right=1,
            wing_back_left=1,
            wing_back_right=1,
            defensive_midfielder=1,
            midfielder_left=1,
            midfielder_center=20,
            midfielder_right=1,
            attacking_midfielder_left=1,
            attacking_midfielder_center=1,
            attacking_midfielder_right=1,
            striker=1,
        ),
        attributes=None,
        condition=10000,
        match_sharpness=9000,
        left_foot=12,
        right_foot=18,
        height=180,
        transfer_value=5_000_000,
        transfer_value_state=None,
        home_grown_club_uids=(),
        home_grown_nation_ids=(),
    )


class TestR966MapperIsLoanedOut(unittest.TestCase):
    def test_step_players_emits_explicit_is_loaned_out_boolean(self) -> None:
        mapper = _get_mapper()
        managed_club_uid = 100

        permanent_p = _make_stub_player(
            uid=1,
            name="Permanent Midfielder",
            club_uid=managed_club_uid,
            on_loan=False,
            team_type=0,
            owner_team_type=0,
        )
        loaned_out_other_club = _make_stub_player(
            uid=2,
            name="Loaned Out Other Club",
            club_uid=200,
            on_loan=True,
            team_type=0,
            owner_team_type=0,
        )
        loaned_out_team_type_diff = _make_stub_player(
            uid=3,
            name="Loaned Out TeamType Diff",
            club_uid=managed_club_uid,
            on_loan=True,
            team_type=5,
            owner_team_type=0,
        )
        incoming_loan = _make_stub_player(
            uid=4,
            name="Incoming Loanee",
            club_uid=managed_club_uid,
            on_loan=True,
            team_type=0,
            owner_team_type=5,
            loan_parent_club_uid=300,
            loan_parent_club_name="Parent FC",
        )

        class _FakePlayerTable(list):
            def where(self, club_uid: int | None = None) -> list[Any]:
                return list(self)

        fake_save = types.SimpleNamespace(
            players=lambda club_uid=None: _FakePlayerTable(
                [
                    permanent_p,
                    loaned_out_other_club,
                    loaned_out_team_type_diff,
                    incoming_loan,
                ]
            ),
            nations=lambda: [],
            clubs=lambda: [types.SimpleNamespace(uid=300, name="Parent FC")],
            teams=lambda club_uid=None: [],
        )

        orig_state = dict(mapper._STATE)
        try:
            mapper._STATE.clear()
            mapper._STATE.update(
                {
                    "save": fake_save,
                    "club_uid": managed_club_uid,
                    "club_name": "Managed FC",
                    "game_date": datetime.date(2027, 1, 1),
                    "save_info": types.SimpleNamespace(build="27.2.1+2536568"),
                    "club_by_uid": {300: "Parent FC"},
                    "club_teams": [],
                    "warnings": [],
                    "step_timings_ms": {},
                }
            )
            with mock.patch.object(mapper, "_fmsave_adapter", None):
                res_raw = mapper.step_players()
            res = json.loads(res_raw) if isinstance(res_raw, str) else res_raw
            self.assertEqual(res.get("playerCount"), 4)
            by_uid = {p["uid"]: p for p in mapper._STATE["players_out"]}

            self.assertIs(by_uid[1]["isLoanedOut"], False)
            self.assertIs(by_uid[1]["onLoan"], False)

            self.assertIs(by_uid[2]["isLoanedOut"], True)
            self.assertIs(by_uid[2]["onLoan"], True)

            self.assertIs(by_uid[3]["isLoanedOut"], True)
            self.assertIs(by_uid[3]["onLoan"], True)

            self.assertIs(by_uid[4]["isLoanedOut"], False)
            self.assertIs(by_uid[4]["onLoan"], True)
        finally:
            mapper._STATE.clear()
            mapper._STATE.update(orig_state)


class TestR966DynamicFM27BuildCapabilities(unittest.TestCase):
    def setUp(self) -> None:
        self._saved_overrides = dict(patcher._ACTIVE_BUILD_OVERRIDES)
        self._saved_synthetic = set(patcher._REGISTERED_SYNTHETIC_BUILDS)
        self._saved_shadowed = set(patcher._SHADOWED_UPSTREAM_BUILDS)
        self._saved_dynamic = list(patcher._PATCH_TELEMETRY.get("dynamicBuilds", []))

    def tearDown(self) -> None:
        patcher._ACTIVE_BUILD_OVERRIDES.clear()
        patcher._ACTIVE_BUILD_OVERRIDES.update(self._saved_overrides)
        patcher._REGISTERED_SYNTHETIC_BUILDS.clear()
        patcher._REGISTERED_SYNTHETIC_BUILDS.update(self._saved_synthetic)
        patcher._SHADOWED_UPSTREAM_BUILDS.clear()
        patcher._SHADOWED_UPSTREAM_BUILDS.update(self._saved_shadowed)
        patcher._PATCH_TELEMETRY["dynamicBuilds"] = list(self._saved_dynamic)

    def test_resolve_effective_fm27_build_and_adapter_capabilities(self) -> None:
        dynamic_build = "27.2.2+2540000"
        native_27_2_1 = "27.2.1+2536568"
        native_27_0_0 = "27.0.0+2486695"

        # Native builds without overrides pass through unchanged
        self.assertEqual(patcher.resolve_effective_fm27_build(native_27_2_1), native_27_2_1)
        self.assertEqual(patcher.resolve_effective_fm27_build(native_27_0_0), native_27_0_0)
        self.assertEqual(patcher.resolve_effective_fm27_build("26.0.0+1000"), "26.0.0+1000")

        # Register dynamic 27.2.2 build via override state (works with or without real fmsave)
        patcher._ACTIVE_BUILD_OVERRIDES[dynamic_build] = "27.2"
        patcher._REGISTERED_SYNTHETIC_BUILDS.add(dynamic_build)

        self.assertEqual(patcher.resolve_effective_fm27_build(dynamic_build), native_27_2_1)
        self.assertTrue(adapter.should_read_fm27_grades(4000, dynamic_build))
        self.assertTrue(adapter.should_allow_calendar_variants(dynamic_build))
        self.assertTrue(adapter.has_verified_training_intensity(dynamic_build))

        # Explicit 27.0 override disables 27.2-only and 27.1+ capabilities
        patcher._ACTIVE_BUILD_OVERRIDES[dynamic_build] = "27.0"
        self.assertEqual(patcher.resolve_effective_fm27_build(dynamic_build), native_27_0_0)
        self.assertFalse(adapter.should_read_fm27_grades(4000, dynamic_build))
        self.assertFalse(adapter.should_allow_calendar_variants(dynamic_build))
        self.assertFalse(adapter.has_verified_training_intensity(dynamic_build))

        # Explicit 27.1 override enables grades & training intensity but not 27.2 calendar variants
        patcher._ACTIVE_BUILD_OVERRIDES[dynamic_build] = "27.1"
        self.assertEqual(patcher.resolve_effective_fm27_build(dynamic_build), "27.1.1+2511875")
        self.assertTrue(adapter.should_read_fm27_grades(4000, dynamic_build))
        self.assertFalse(adapter.should_allow_calendar_variants(dynamic_build))
        self.assertTrue(adapter.has_verified_training_intensity(dynamic_build))

        # Synthetic-only registration (without explicit override) and non-string / invalid base edges
        patcher._ACTIVE_BUILD_OVERRIDES.pop(dynamic_build, None)
        self.assertEqual(patcher.resolve_effective_fm27_build(dynamic_build), native_27_2_1)
        self.assertIsNone(patcher.resolve_effective_fm27_build(None))
        self.assertIsNone(patcher._canonical_build_for_base("invalid"))

    def test_stubbed_apply_fmsave_runtime_patches_wraps_season_stats_and_loan_offers(self) -> None:
        """Exercises capability wrapper patching in fm_layout_patcher without requiring fmsave wheel."""
        import dataclasses

        @dataclasses.dataclass(frozen=True)
        class _StubLayout:
            taker_markers: tuple[bytes, ...] = ()

        @dataclasses.dataclass(frozen=True)
        class _StubEntry:
            region: str
            schema: int
            build: str
            layout: Any

        def _make_build_mod(build: str) -> types.ModuleType:
            m = types.ModuleType(f"fmsave._layouts.{build}")
            m.BUILD = build  # type: ignore[attr-defined]
            m.KNOWN_BUILDS = (build,)  # type: ignore[attr-defined]
            m.TACTICS = _StubLayout()  # type: ignore[attr-defined]
            m.CLUB_TABLE = object()  # type: ignore[attr-defined]
            m.LAYOUTS = (_StubEntry("tactics_man", 1, build, m.TACTICS),)  # type: ignore[attr-defined]
            return m

        m27_0 = _make_build_mod("27.0.0+2486695")
        m27_1_0 = _make_build_mod("27.1.0+2505117")
        m27_1_1 = _make_build_mod("27.1.1+2511875")
        m27_2_0 = _make_build_mod("27.2.0+2531741")
        m27_2_1 = _make_build_mod("27.2.1+2536568")

        layouts_mod = types.ModuleType("fmsave._layouts")
        layouts_mod.LayoutEntry = _StubEntry  # type: ignore[attr-defined]
        layouts_mod.fm27_27_0_0 = m27_0  # type: ignore[attr-defined]
        layouts_mod.fm27_27_1_0 = m27_1_0  # type: ignore[attr-defined]
        layouts_mod.fm27_27_1_1 = m27_1_1  # type: ignore[attr-defined]
        layouts_mod.fm27_27_2_0 = m27_2_0  # type: ignore[attr-defined]
        layouts_mod.fm27_27_2_1 = m27_2_1  # type: ignore[attr-defined]
        layouts_mod.known_builds = lambda: (m27_0.BUILD, m27_2_1.BUILD)  # type: ignore[attr-defined]
        layouts_mod._build_modules = lambda: (m27_0, m27_1_0, m27_1_1, m27_2_0, m27_2_1)  # type: ignore[attr-defined]

        seen_ss_builds: list[str] = []
        seen_loan_calls: list[tuple[str, int | None]] = []

        def _orig_find_season_stats_layout(build: str) -> str:
            seen_ss_builds.append(build)
            return f"layout:{build}"

        def _orig_has_verified_loan_offer_layout(build: str, schema: int | None) -> bool:
            seen_loan_calls.append((build, schema))
            return build == m27_2_1.BUILD and schema == 4000

        ss_reader = types.ModuleType("fmsave.readers.season_stats")
        ss_reader.find_season_stats_layout = _orig_find_season_stats_layout  # type: ignore[attr-defined]

        to_reader = types.ModuleType("fmsave.readers.transfer_offers")
        to_reader.has_verified_loan_offer_layout = _orig_has_verified_loan_offer_layout  # type: ignore[attr-defined]

        save_mod = types.ModuleType("fmsave._save")
        save_mod.find_season_stats_layout = _orig_find_season_stats_layout  # type: ignore[attr-defined]
        save_mod.has_verified_loan_offer_layout = _orig_has_verified_loan_offer_layout  # type: ignore[attr-defined]

        context_mod = types.ModuleType("fmsave._context")
        context_mod.find_season_stats_layout = _orig_find_season_stats_layout  # type: ignore[attr-defined]
        context_mod.has_verified_loan_offer_layout = _orig_has_verified_loan_offer_layout  # type: ignore[attr-defined]

        clubs_reader = types.ModuleType("fmsave.readers.clubs")
        clubs_reader.find_club_layouts = lambda schema, build: types.SimpleNamespace(table=m27_0.CLUB_TABLE)  # type: ignore[attr-defined]

        tactics_reader = types.ModuleType("fmsave.readers.tactics")
        tactics_reader._read_selection_part = lambda *a, **kw: None  # type: ignore[attr-defined]
        planner_reader = types.ModuleType("fmsave.readers.squad_planner")
        planner_reader._planner_start = lambda *a, **kw: None  # type: ignore[attr-defined]
        planner_reader.read_planner_selectors = lambda *a, **kw: ()  # type: ignore[attr-defined]
        managed_reader = types.ModuleType("fmsave.readers.managed")
        managed_reader._summary_links = lambda *a, **kw: ()  # type: ignore[attr-defined]
        managed_reader.scouting_budget = lambda *a, **kw: None  # type: ignore[attr-defined]
        scan_mod = types.ModuleType("fmsave._scan")
        scan_mod.decode_date = lambda *a, **kw: None  # type: ignore[attr-defined]

        readers_pkg = types.ModuleType("fmsave.readers")
        readers_pkg.__path__ = []  # type: ignore[attr-defined]
        readers_pkg.clubs = clubs_reader  # type: ignore[attr-defined]
        readers_pkg.tactics = tactics_reader  # type: ignore[attr-defined]
        readers_pkg.squad_planner = planner_reader  # type: ignore[attr-defined]
        readers_pkg.managed = managed_reader  # type: ignore[attr-defined]
        readers_pkg.season_stats = ss_reader  # type: ignore[attr-defined]
        readers_pkg.transfer_offers = to_reader  # type: ignore[attr-defined]

        root_pkg = types.ModuleType("fmsave")
        root_pkg.__path__ = []  # type: ignore[attr-defined]
        root_pkg._layouts = layouts_mod  # type: ignore[attr-defined]
        root_pkg._save = save_mod  # type: ignore[attr-defined]
        root_pkg._context = context_mod  # type: ignore[attr-defined]
        root_pkg._scan = scan_mod  # type: ignore[attr-defined]
        root_pkg.readers = readers_pkg  # type: ignore[attr-defined]

        stub_modules = {
            "fmsave": root_pkg,
            "fmsave._layouts": layouts_mod,
            "fmsave._save": save_mod,
            "fmsave._context": context_mod,
            "fmsave._scan": scan_mod,
            "fmsave.readers": readers_pkg,
            "fmsave.readers.clubs": clubs_reader,
            "fmsave.readers.tactics": tactics_reader,
            "fmsave.readers.squad_planner": planner_reader,
            "fmsave.readers.managed": managed_reader,
            "fmsave.readers.season_stats": ss_reader,
            "fmsave.readers.transfer_offers": to_reader,
        }

        orig_patch_applied = patcher._PATCH_APPLIED
        try:
            with mock.patch.dict(sys.modules, stub_modules):
                patcher._PATCH_APPLIED = False
                self.assertTrue(patcher.apply_fmsave_runtime_patches())
                patcher._ACTIVE_BUILD_OVERRIDES["27.2.2+2540000"] = "27.2"
                patcher._REGISTERED_SYNTHETIC_BUILDS.add("27.2.2+2540000")

                self.assertEqual(
                    ss_reader.find_season_stats_layout("27.2.2+2540000"),
                    f"layout:{m27_2_1.BUILD}",
                )
                self.assertEqual(
                    save_mod.find_season_stats_layout("27.2.2+2540000"),
                    f"layout:{m27_2_1.BUILD}",
                )
                self.assertEqual(
                    context_mod.find_season_stats_layout("27.2.2+2540000"),
                    f"layout:{m27_2_1.BUILD}",
                )
                self.assertTrue(to_reader.has_verified_loan_offer_layout("27.2.2+2540000", 4000))
                self.assertTrue(save_mod.has_verified_loan_offer_layout("27.2.2+2540000", 4000))
                self.assertTrue(context_mod.has_verified_loan_offer_layout("27.2.2+2540000", 4000))
                self.assertEqual(seen_ss_builds[-1], m27_2_1.BUILD)
                self.assertEqual(seen_loan_calls[-1], (m27_2_1.BUILD, 4000))
        finally:
            patcher._PATCH_APPLIED = orig_patch_applied

    def test_real_fmsave_dynamic_build_preserves_27_2_1_reader_capabilities(self) -> None:
        if not HAS_REAL_FMSAVE:
            if os.environ.get("FM27_REQUIRE_FMSAVE", "").strip().lower() in ("1", "true", "yes"):
                self.fail("FM27_REQUIRE_FMSAVE is set but real fmsave is unavailable")
            self.skipTest("fmsave not installed in this Python environment")

        import fmsave._save as save_mod
        import fmsave.readers.season_stats as season_stats_reader
        import fmsave.readers.transfer_offers as transfer_offers_reader

        dynamic_build = "27.2.2+2540000"
        native_27_2_1 = "27.2.1+2536568"
        loan_schema = getattr(transfer_offers_reader, "_LOAN_MONTHLY_FEES_SCHEMA", 4000)

        try:
            self.assertTrue(patcher.apply_fmsave_runtime_patches())
            self.assertTrue(patcher.register_dynamic_fm27_build(dynamic_build))

            # All five 27.2.1 capabilities match native 27.2.1+2536568
            dyn_stats_layout = season_stats_reader.find_season_stats_layout(dynamic_build)
            save_stats_layout = save_mod.find_season_stats_layout(dynamic_build)
            self.assertTrue(dyn_stats_layout.goalkeeper_penalty_counts)
            self.assertEqual(dyn_stats_layout.goalkeeper_xg_offsets, (57, 71))
            self.assertTrue(save_stats_layout.goalkeeper_penalty_counts)
            self.assertEqual(save_stats_layout.goalkeeper_xg_offsets, (57, 71))

            self.assertTrue(
                transfer_offers_reader.has_verified_loan_offer_layout(dynamic_build, loan_schema)
            )
            self.assertTrue(save_mod.has_verified_loan_offer_layout(dynamic_build, loan_schema))
            self.assertTrue(adapter.should_read_fm27_grades(4000, dynamic_build))
            self.assertTrue(adapter.should_allow_calendar_variants(dynamic_build))
            self.assertTrue(adapter.has_verified_training_intensity(dynamic_build))

            # Explicit 27.0 override disables 27.2 capabilities immediately
            self.assertTrue(patcher.register_dynamic_fm27_build(dynamic_build, layout_base="27.0"))
            downgraded_layout = season_stats_reader.find_season_stats_layout(dynamic_build)
            self.assertFalse(downgraded_layout.goalkeeper_penalty_counts)
            self.assertIsNone(downgraded_layout.goalkeeper_xg_offsets)
            self.assertFalse(
                transfer_offers_reader.has_verified_loan_offer_layout(dynamic_build, loan_schema)
            )
            self.assertFalse(adapter.should_allow_calendar_variants(dynamic_build))
            self.assertFalse(adapter.should_read_fm27_grades(4000, dynamic_build))
            self.assertFalse(adapter.has_verified_training_intensity(dynamic_build))

            # Native 27.2.1 override to 27.0 then clean revert back to native pass-through
            self.assertTrue(patcher.register_dynamic_fm27_build(native_27_2_1, layout_base="27.0"))
            self.assertFalse(adapter.should_allow_calendar_variants(native_27_2_1))
            self.assertIsNone(
                season_stats_reader.find_season_stats_layout(native_27_2_1).goalkeeper_xg_offsets
            )
            self.assertTrue(patcher.register_dynamic_fm27_build(native_27_2_1))
            self.assertNotIn(native_27_2_1, patcher._ACTIVE_BUILD_OVERRIDES)
            self.assertTrue(adapter.should_allow_calendar_variants(native_27_2_1))
            self.assertEqual(
                season_stats_reader.find_season_stats_layout(native_27_2_1).goalkeeper_xg_offsets,
                (57, 71),
            )

            # Idempotency: re-applying runtime patches never stacks duplicate wrappers
            wrapped_ss = season_stats_reader.find_season_stats_layout
            wrapped_to = transfer_offers_reader.has_verified_loan_offer_layout
            orig_ss = season_stats_reader._orig_find_season_stats_layout_fn
            orig_to = transfer_offers_reader._orig_has_verified_loan_offer_layout_fn
            patcher._PATCH_APPLIED = False
            self.assertTrue(patcher.apply_fmsave_runtime_patches())
            self.assertIs(season_stats_reader._orig_find_season_stats_layout_fn, orig_ss)
            self.assertIs(transfer_offers_reader._orig_has_verified_loan_offer_layout_fn, orig_to)
            self.assertIs(save_mod.find_season_stats_layout, season_stats_reader.find_season_stats_layout)
            self.assertIs(
                save_mod.has_verified_loan_offer_layout,
                transfer_offers_reader.has_verified_loan_offer_layout,
            )
            self.assertIsNot(wrapped_ss, orig_ss)
            self.assertIsNot(wrapped_to, orig_to)
        finally:
            # Clean up dynamic build registration from fmsave synthetic registry
            patcher.register_dynamic_fm27_build(native_27_2_1)
            patcher._ACTIVE_BUILD_OVERRIDES.pop(dynamic_build, None)
            patcher._REGISTERED_SYNTHETIC_BUILDS.discard(dynamic_build)
            patcher._SHADOWED_UPSTREAM_BUILDS.discard(dynamic_build)
            import fmsave._layouts as layouts_mod

            reg = getattr(layouts_mod, "_synthetic_modules_registry", None)
            if isinstance(reg, list):
                reg[:] = [m for m in reg if getattr(m, "BUILD", None) != dynamic_build]


if __name__ == "__main__":
    unittest.main()
