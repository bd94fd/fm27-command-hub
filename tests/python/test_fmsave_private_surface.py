"""Contract test for every fmsave symbol the mapper and layout patcher import, private ones included.

The club-scoped fast paths and runtime layout patcher deliberately reach into
`fmsave._layouts`, `fmsave._context`, `fmsave._save`, `fmsave._scan`, and several
`readers.*` modules to decode one club instead of the whole save and patch FM27
layouts in memory. That keeps a 250 MB save inside a small instance, but it also
means an upstream patch release can break decoding without touching any public API.

This test AST-scans both `public/fm-save-mapper.py` and `public/fm_layout_patcher.py`
for `from fmsave... import ...` and `import fmsave...` statements, asserts every
module and symbol still resolves, and verifies `inspect.signature` compatibility
for patched and private callables so an upgrade fails in CI rather than on an upload.

Skipped when the real fmsave wheel is absent and `FM27_REQUIRE_FMSAVE` is unset.
When `FM27_REQUIRE_FMSAVE=1` is set (CI `verify`), a missing wheel raises
`AssertionError` instead of skipping.
"""

from __future__ import annotations

import ast
import importlib
import importlib.util
import inspect
import os
import types
import unittest
from typing import Any


REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
PUBLIC_DIR = os.path.join(REPO_ROOT, "public")
MAPPER = os.path.join(PUBLIC_DIR, "fm-save-mapper.py")
PATCHER = os.path.join(PUBLIC_DIR, "fm_layout_patcher.py")

MAPPER_ALLOWED_PRIVATE_MODULES = {
    "fmsave._container",
    "fmsave._frozen",
    "fmsave._layouts",
    "fmsave._save",
    "fmsave._scan",
    "fmsave.readers._common",
}

PATCHER_ALLOWED_PRIVATE_MODULES = {
    "fmsave._context",
    "fmsave._layouts",
    "fmsave._save",
    "fmsave._scan",
}


def _require_fmsave() -> bool:
    return os.environ.get("FM27_REQUIRE_FMSAVE", "").strip().lower() in ("1", "true", "yes")


def _has_real_fmsave() -> bool:
    try:
        import fmsave

        return callable(getattr(fmsave, "open", None)) and hasattr(fmsave, "__file__")
    except Exception:
        return False


HAS_FMSAVE = _has_real_fmsave()


def _parse_imports(source: str) -> tuple[list[tuple[str, list[str]]], list[str]]:
    """AST-scan Python source for `from fmsave... import ...` and `import fmsave...`."""
    tree = ast.parse(source)
    from_imports: list[tuple[str, list[str]]] = []
    plain_imports: list[str] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom):
            module = node.module or ""
            if module == "fmsave" or module.startswith("fmsave."):
                names = [alias.name for alias in node.names if alias.name != "*"]
                if names:
                    from_imports.append((module, names))
        elif isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name == "fmsave" or alias.name.startswith("fmsave."):
                    plain_imports.append(alias.name)
    return from_imports, plain_imports


def _load_fresh_module(name: str, file_path: str) -> Any:
    spec = importlib.util.spec_from_file_location(name, file_path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _positional_params(fn: Any) -> list[inspect.Parameter]:
    return [
        p
        for p in inspect.signature(fn).parameters.values()
        if p.kind in (inspect.Parameter.POSITIONAL_ONLY, inspect.Parameter.POSITIONAL_OR_KEYWORD)
    ]


def _keyword_only_names(fn: Any) -> set[str]:
    return {
        p.name
        for p in inspect.signature(fn).parameters.values()
        if p.kind is inspect.Parameter.KEYWORD_ONLY
    }


class TestFmsavePrivateSurface(unittest.TestCase):
    mapper_from_imports: list[tuple[str, list[str]]]
    mapper_plain_imports: list[str]
    patcher_from_imports: list[tuple[str, list[str]]]
    patcher_plain_imports: list[str]

    @classmethod
    def setUpClass(cls) -> None:
        if not HAS_FMSAVE:
            if _require_fmsave():
                raise AssertionError(
                    "FM27_REQUIRE_FMSAVE=1 is set, but real fmsave wheel is not installed"
                )
            raise unittest.SkipTest("real fmsave wheel not installed")
        mapper_source = open(MAPPER, encoding="utf-8").read()
        patcher_source = open(PATCHER, encoding="utf-8").read()
        cls.mapper_from_imports, cls.mapper_plain_imports = _parse_imports(mapper_source)
        cls.patcher_from_imports, cls.patcher_plain_imports = _parse_imports(patcher_source)

    def test_imports_were_found_in_mapper_and_patcher(self) -> None:
        self.assertGreater(len(self.mapper_from_imports), 15, "mapper AST import scan produced too few imports")
        patcher_modules = {m for m, _ in self.patcher_from_imports} | set(self.patcher_plain_imports)
        for expected_mod in (
            "fmsave._layouts",
            "fmsave._context",
            "fmsave._save",
            "fmsave._scan",
            "fmsave.readers.clubs",
            "fmsave.readers.tactics",
            "fmsave.readers.squad_planner",
            "fmsave.readers.managed",
        ):
            self.assertIn(expected_mod, patcher_modules, f"AST scan missed {expected_mod} in patcher")

    def test_every_imported_symbol_still_exists(self) -> None:
        missing: list[str] = []
        for label, from_imports, plain_imports in (
            ("fm-save-mapper.py", self.mapper_from_imports, self.mapper_plain_imports),
            ("fm_layout_patcher.py", self.patcher_from_imports, self.patcher_plain_imports),
        ):
            for module_name in sorted(set(plain_imports)):
                try:
                    importlib.import_module(module_name)
                except Exception as exc:
                    missing.append(f"{label}: {module_name}: module import failed ({exc})")
            for module_name, names in from_imports:
                try:
                    module = importlib.import_module(module_name)
                except Exception as exc:
                    missing.append(f"{label}: {module_name}: module import failed ({exc})")
                    continue
                for name in names:
                    if not hasattr(module, name):
                        # Submodule imports (e.g. `from fmsave._layouts import fm27_27_2_1`)
                        try:
                            importlib.import_module(f"{module_name}.{name}")
                        except Exception:
                            missing.append(f"{label}: {module_name}.{name}")
        self.assertEqual(missing, [], "fmsave moved or renamed symbols the Hub needs")

    def test_private_modules_are_allowlisted_for_mapper_and_patcher(self) -> None:
        """Record the private surface for both mapper and patcher so new dependencies are visible."""
        mapper_all = {m for m, _ in self.mapper_from_imports} | set(self.mapper_plain_imports)
        mapper_private = {m for m in mapper_all if "._" in m}
        self.assertTrue(
            mapper_private.issubset(MAPPER_ALLOWED_PRIVATE_MODULES),
            f"unexpected private mapper modules: {sorted(mapper_private - MAPPER_ALLOWED_PRIVATE_MODULES)}",
        )
        self.assertIn("fmsave._layouts", mapper_private)
        self.assertIn("fmsave._save", mapper_private)
        self.assertIn("fmsave._scan", mapper_private)

        patcher_all = {m for m, _ in self.patcher_from_imports} | set(self.patcher_plain_imports)
        patcher_private = {m for m in patcher_all if "._" in m}
        self.assertTrue(
            patcher_private.issubset(PATCHER_ALLOWED_PRIVATE_MODULES),
            f"unexpected private patcher modules: {sorted(patcher_private - PATCHER_ALLOWED_PRIVATE_MODULES)}",
        )
        self.assertEqual(patcher_private, PATCHER_ALLOWED_PRIVATE_MODULES)

    def test_private_and_patched_callable_signatures(self) -> None:
        """Catch callable arity or signature drift in fmsave before it hits runtime."""
        import fmsave._layouts as layouts_mod
        import fmsave.readers.clubs as clubs_reader
        import fmsave.readers.managed as managed_reader
        import fmsave.readers.season_stats as season_stats_reader
        import fmsave.readers.squad_planner as planner_reader
        import fmsave.readers.tactics as tactics_reader

        # Mapper private callables (season_stats._decode changed 4 -> 3 params in 0.18.6)
        decode_pos = _positional_params(season_stats_reader._decode)
        self.assertEqual(
            len(decode_pos),
            3,
            f"season_stats._decode positional arg count changed: {inspect.signature(season_stats_reader._decode)}",
        )
        self.assertEqual(len(_positional_params(season_stats_reader._line_readers)), 1)
        self.assertEqual(len(_positional_params(season_stats_reader._club_fields)), 3)

        # Layout patcher monkey-patched callables
        def _accepts_kwarg(fn: Any, kw_name: str) -> bool:
            params = inspect.signature(fn).parameters.values()
            return kw_name in _keyword_only_names(fn) or any(
                p.kind is inspect.Parameter.VAR_KEYWORD for p in params
            )

        self.assertEqual(len(_positional_params(tactics_reader._read_selection_part)), 5)
        self.assertEqual(len(_positional_params(planner_reader._planner_start)), 4)
        self.assertTrue(_accepts_kwarg(planner_reader._planner_start, "first_multiplayer"))
        self.assertEqual(len(_positional_params(planner_reader.read_planner_selectors)), 5)
        self.assertTrue(_accepts_kwarg(planner_reader.read_planner_selectors, "allow_absent"))
        self.assertEqual(len(_positional_params(managed_reader._summary_links)), 3)
        self.assertEqual(len(_positional_params(managed_reader.scouting_budget)), 2)
        self.assertEqual(len(_positional_params(clubs_reader.find_club_layouts)), 2)
        self.assertEqual(len(_positional_params(layouts_mod._build_modules)), 0)

    def test_fm27_27_2_layouts_and_dynamic_registration(self) -> None:
        """Verify 27.2.0, 27.2.1, and synthetic 27.2.2 layouts + 63-marker TACTICS on fmsave 0.18.6."""
        import fmsave._context as context_mod
        import fmsave._layouts as layouts_mod
        from fmsave._layouts import (
            fm27_27_0_0,
            fm27_27_1_0,
            fm27_27_1_1,
            fm27_27_2_0,
            fm27_27_2_1,
        )
        import fmsave._save as save_mod
        import fmsave.readers.clubs as clubs_reader
        import fmsave.readers.managed as managed_reader
        import fmsave.readers.squad_planner as planner_reader
        import fmsave.readers.tactics as tactics_reader

        # Snapshot mutable upstream attributes so we restore them cleanly
        saved_state = [
            (fm27_27_0_0, "TACTICS", fm27_27_0_0.TACTICS),
            (fm27_27_0_0, "LAYOUTS", fm27_27_0_0.LAYOUTS),
            (fm27_27_1_0, "LAYOUTS", fm27_27_1_0.LAYOUTS),
            (fm27_27_1_0, "KNOWN_BUILDS", fm27_27_1_0.KNOWN_BUILDS),
            (fm27_27_1_1, "LAYOUTS", fm27_27_1_1.LAYOUTS),
            (fm27_27_1_1, "KNOWN_BUILDS", fm27_27_1_1.KNOWN_BUILDS),
            (fm27_27_2_0, "LAYOUTS", fm27_27_2_0.LAYOUTS),
            (fm27_27_2_0, "KNOWN_BUILDS", fm27_27_2_0.KNOWN_BUILDS),
            (fm27_27_2_1, "LAYOUTS", fm27_27_2_1.LAYOUTS),
            (fm27_27_2_1, "KNOWN_BUILDS", fm27_27_2_1.KNOWN_BUILDS),
            (tactics_reader, "_read_selection_part", tactics_reader._read_selection_part),
            (planner_reader, "_planner_start", planner_reader._planner_start),
            (planner_reader, "read_planner_selectors", planner_reader.read_planner_selectors),
            (save_mod, "read_planner_selectors", save_mod.read_planner_selectors),
            (managed_reader, "_summary_links", managed_reader._summary_links),
            (managed_reader, "scouting_budget", managed_reader.scouting_budget),
            (clubs_reader, "find_club_layouts", clubs_reader.find_club_layouts),
            (context_mod, "find_club_layouts", getattr(context_mod, "find_club_layouts", None)),
            (layouts_mod, "_build_modules", layouts_mod._build_modules),
            (layouts_mod, "registered_fm27_builds", layouts_mod.registered_fm27_builds),
        ]
        had_orig_fn = hasattr(layouts_mod, "_orig_build_modules_fn")
        had_orig_lenders_fn = hasattr(layouts_mod, "_orig_registered_fm27_builds_fn")
        had_registry = hasattr(layouts_mod, "_synthetic_modules_registry")
        orig_2720_tactics = getattr(fm27_27_2_0, "TACTICS", None)
        had_2720_tactics = hasattr(fm27_27_2_0, "TACTICS")
        orig_2721_tactics = getattr(fm27_27_2_1, "TACTICS", None)
        had_2721_tactics = hasattr(fm27_27_2_1, "TACTICS")

        def _restore() -> None:
            for obj, attr, val in saved_state:
                setattr(obj, attr, val)
            if not had_orig_fn and hasattr(layouts_mod, "_orig_build_modules_fn"):
                delattr(layouts_mod, "_orig_build_modules_fn")
            if not had_orig_lenders_fn and hasattr(layouts_mod, "_orig_registered_fm27_builds_fn"):
                delattr(layouts_mod, "_orig_registered_fm27_builds_fn")
            if not had_registry and hasattr(layouts_mod, "_synthetic_modules_registry"):
                delattr(layouts_mod, "_synthetic_modules_registry")
            if had_2720_tactics:
                fm27_27_2_0.TACTICS = orig_2720_tactics
            elif hasattr(fm27_27_2_0, "TACTICS"):
                delattr(fm27_27_2_0, "TACTICS")
            if had_2721_tactics:
                fm27_27_2_1.TACTICS = orig_2721_tactics
            elif hasattr(fm27_27_2_1, "TACTICS"):
                delattr(fm27_27_2_1, "TACTICS")

        self.addCleanup(_restore)

        patcher = _load_fresh_module("_fm_layout_patcher_contract", PATCHER)
        self.assertTrue(patcher.apply_fmsave_runtime_patches())

        def _resolve_fm27(layout_type: type[Any], region: str, build: str) -> Any:
            candidates = [
                entry
                for mod in layouts_mod._build_modules()
                for entry in getattr(mod, "LAYOUTS", ())
                if entry.region == region and isinstance(entry.layout, layout_type)
            ]
            return layouts_mod._find_fm27_layout(
                candidates, layout_type, region, None, build
            ).layout

        # Known 27.2 builds
        for build in ("27.2.0+2531741", "27.2.1+2536568"):
            summary = patcher.build_patch_compatibility_summary(build, {"players": True})
            self.assertEqual(summary["layoutStatus"], "known")
            self.assertEqual(summary["layoutBase"], "27.2")
            self.assertIn(build, layouts_mod.known_builds())
            tactics_layout = _resolve_fm27(type(fm27_27_0_0.TACTICS), "tactics_man", build)
            self.assertEqual(len(tactics_layout.taker_markers), 63)

        # Synthetic unseen 27.2.2+9999999 build inherits native 27.2.1 layouts
        synthetic_build = "27.2.2+9999999"
        self.assertTrue(patcher.register_dynamic_fm27_build(synthetic_build))
        synth_summary = patcher.build_patch_compatibility_summary(synthetic_build, {"players": True})
        self.assertEqual(synth_summary["layoutStatus"], "dynamic")
        self.assertEqual(synth_summary["layoutBase"], "27.2")
        self.assertTrue(synth_summary["isUntestedBuild"])

        stadium_layout = _resolve_fm27(type(fm27_27_2_0.STADIUM_TABLE), "game_db", synthetic_build)
        self.assertEqual(stadium_layout.row_bytes, 184)

        training_layout = _resolve_fm27(type(fm27_27_2_0.TRAINING), "training_man", synthetic_build)
        self.assertEqual(training_layout.week_lead_byte, 0x0C)
        self.assertEqual(training_layout.week_record_fixed_bytes, 81)

        comp_layout = _resolve_fm27(type(fm27_27_2_0.COMPETITION_ID_PAIRS), "game_db", synthetic_build)
        self.assertEqual(comp_layout.compact_tail_stride, 191)

        synth_tactics = _resolve_fm27(type(fm27_27_0_0.TACTICS), "tactics_man", synthetic_build)
        self.assertEqual(len(synth_tactics.taker_markers), 63)

        # R259: Numeric (major, minor) layout base defaults (27.3+ -> 27.2)
        self.assertEqual(patcher._layout_base_for_build("27.0.1+2486695"), "27.0")
        self.assertEqual(patcher._layout_base_for_build("27.1.2+9999999"), "27.1")
        self.assertEqual(patcher._layout_base_for_build("27.2.9+9999999"), "27.2")
        self.assertEqual(patcher._layout_base_for_build("27.3.0+9999999"), "27.2")

        # R259: Unseen 27.2.9+9999999 resolves ClubTableLayout cleanly BEFORE dynamic registration
        self.assertEqual(layouts_mod.registered_fm27_builds(), ("27.0.0+2486695",))
        unseen_club = layouts_mod.find_layout(
            type(fm27_27_0_0.CLUB_TABLE), "game_db", 4000, "27.2.9+9999999"
        )
        self.assertIsNotNone(unseen_club.layout)

        # R259: Explicit layout_base override on known build 27.2.0+2531741 shadows upstream cleanly
        native_stadium = _resolve_fm27(
            type(fm27_27_2_0.STADIUM_TABLE), "game_db", "27.2.0+2531741"
        )
        self.assertEqual(native_stadium.row_bytes, 184)
        self.assertTrue(
            patcher.register_dynamic_fm27_build("27.2.0+2531741", layout_base="27.0")
        )
        overridden_stadium = _resolve_fm27(
            type(fm27_27_2_0.STADIUM_TABLE), "game_db", "27.2.0+2531741"
        )
        self.assertEqual(overridden_stadium.row_bytes, 181)
        overridden_summary = patcher.build_patch_compatibility_summary(
            "27.2.0+2531741", {"players": True}, layout_base="27.0"
        )
        self.assertEqual(overridden_summary["layoutStatus"], "dynamic")
        self.assertEqual(overridden_summary["layoutBase"], "27.0")
        # Restoring native 27.2 base clears override and returns layoutStatus to known
        self.assertTrue(
            patcher.register_dynamic_fm27_build("27.2.0+2531741", layout_base="27.2")
        )
        restored_stadium = _resolve_fm27(
            type(fm27_27_2_0.STADIUM_TABLE), "game_db", "27.2.0+2531741"
        )
        self.assertEqual(restored_stadium.row_bytes, 184)
        restored_summary = patcher.build_patch_compatibility_summary(
            "27.2.0+2531741", {"players": True}, layout_base="27.2"
        )
        self.assertEqual(restored_summary["layoutStatus"], "known")
        self.assertEqual(restored_summary["layoutBase"], "27.2")

        # R259: _patched_read_planner_selectors raises CorruptSaveError on missing lead or truncated buffer
        import fmsave

        with self.assertRaises(fmsave.CorruptSaveError):
            planner_reader.read_planner_selectors(
                b"\x00" * 32, 0, fm27_27_0_0.SQUAD_PLANNER, b"\x00", "missing_lead.fm"
            )
        # Construct a buffer whose fallback anchor matches lead_tail + group_marker but truncates mid-slot
        layout_sp = fm27_27_0_0.SQUAD_PLANNER
        # Valid FM date at offset 4 (marker_at - 12 where marker_at = 16): day=1, year=2027 (little-endian)
        date_bytes = (1).to_bytes(2, "little") + (2027).to_bytes(2, "little")
        truncated_humans = (
            b"\x00" * 4
            + date_bytes
            + b"\x00" * 12  # marker_at = 16, hit = 20
            + b"\x0f\x2d\x07\x64"  # core_lead_tail_needle at offset 20 (marker_at + 4)
            + b"\x00" * 19  # pad to marker_at + 27 = 43
            + layout_sp.lead_tail
            + layout_sp.group_marker  # marker_at + 31 = 47 -> group_marker starts here
            + b"\x05\x01"  # claims 5 entries (20 bytes) but only 1 byte follows
        )
        with self.assertRaises(fmsave.CorruptSaveError):
            planner_reader.read_planner_selectors(
                truncated_humans, 0, layout_sp, b"\x00", "truncated_planner.fm"
            )

    def test_season_stats_fast_path_decodes_on_fmsave_0186_without_fallback(self) -> None:
        """Verify _extract_club_season_stats_fast handles fmsave 0.18.6's 3-arg _decode cleanly."""
        from fmsave.models import PlayerSeasonStats
        from fmsave.readers.season_stats import _line_readers, find_season_stats_layout

        mapper = _load_fresh_module("_fm_save_mapper_contract", MAPPER)
        layout = find_season_stats_layout("27.1.1+2511875")
        outfield_reader, _gk_reader = _line_readers(layout)

        # Build a valid zeroed line buffer of the right length for the outfield struct
        line_offset = 16
        body = bytes(line_offset + outfield_reader.start_offset + outfield_reader.struct_object.size + 16)
        fake_record = types.SimpleNamespace(
            key=2,
            own_lines=(line_offset,) + (None,) * (len(layout.slot_kinds) - 1),
            other_teams=(),
        )
        fake_player = types.SimpleNamespace(
            uid=1001,
            name="Test Striker",
            goalkeeper=False,
            team_id=50,
        )
        fake_club = types.SimpleNamespace(uid=50, name="KVV Zelzate", short_name="Zelzate")
        fake_save = types.SimpleNamespace(
            _container_index=object(),
            _context=types.SimpleNamespace(info=types.SimpleNamespace(build="27.1.1+2511875")),
        )

        orig_read = mapper._read_season_stats_records_for_keys
        orig_record_fallback = mapper._record_fast_fallback
        fallbacks: list[tuple[str, Exception]] = []

        def _fake_read(_ci: Any, _layout: Any, _keys: set[int]) -> tuple[bytes, list[Any]]:
            return body, [fake_record]

        def _spy_fallback(name: str, exc: Exception) -> None:
            fallbacks.append((name, exc))

        mapper._read_season_stats_records_for_keys = _fake_read
        mapper._record_fast_fallback = _spy_fallback
        mapper._STATE["squad_pindex_map"] = {1: fake_player}
        mapper._STATE["club_index_refs"] = ({50: (50, "first_team")}, {50: fake_club})
        try:
            rows = mapper._extract_club_season_stats_fast(fake_save)
        finally:
            mapper._read_season_stats_records_for_keys = orig_read
            mapper._record_fast_fallback = orig_record_fallback
            mapper._STATE.pop("squad_pindex_map", None)
            mapper._STATE.pop("club_index_refs", None)

        self.assertEqual(fallbacks, [], f"season_stats fast path fell back: {fallbacks}")
        self.assertIsNotNone(rows)
        self.assertEqual(len(rows), 1)
        self.assertIsInstance(rows[0], PlayerSeasonStats)
        self.assertEqual(rows[0].player_uid, 1001)

    def test_injury_record_kinds_are_the_two_we_handle(self) -> None:
        from fmsave.models.injuries import InjuryRecordKind

        values = {member.value for member in InjuryRecordKind}
        self.assertEqual(values, {"history", "typed"})

    def test_positions_field_names(self) -> None:
        import dataclasses

        from fmsave.models.players import Positions

        names = {f.name for f in dataclasses.fields(Positions)}
        self.assertEqual(
            names,
            {
                "gk", "sw", "dl", "dc", "dr", "dm", "ml", "mc", "mr",
                "aml", "amc", "amr", "stc", "wbl", "wbr",
            },
        )

    def test_ability_reports_a_range_code_for_ranged_potential(self) -> None:
        import dataclasses

        from fmsave.models.players import Ability

        names = {f.name for f in dataclasses.fields(Ability)}
        self.assertIn("potential_range_code", names)

    def test_market_value_states(self) -> None:
        from fmsave.models.players import TransferValueState

        values = {member.value for member in TransferValueState}
        # The mapper treats "placeholder" (the 300m cap) and "zero" specially.
        self.assertIn("placeholder", values)
        self.assertIn("zero", values)

    def test_condition_and_sharpness_are_still_raw_u16(self) -> None:
        import dataclasses

        from fmsave.models.players import Player

        names = {f.name for f in dataclasses.fields(Player)}
        for field in ("raw_condition", "raw_match_sharpness"):
            self.assertIn(field, names)

    def test_potential_is_optional_so_range_codes_survive(self) -> None:
        """A ranged potential must stay distinguishable from a known one."""
        from fmsave.models.players import Ability

        annotations = Ability.__annotations__
        self.assertIn("potential_range_code", annotations)
        # `potential` is Optional[int]: None means "the save stored a range code".
        self.assertTrue(
            "None" in str(annotations.get("potential")),
            f"potential annotation changed: {annotations.get('potential')}",
        )

    def test_documented_traps_are_still_documented(self) -> None:
        """The mapper's comments cite fmsave's own warnings; keep them honest."""
        import fmsave.models.players as players_module

        doc = (players_module.__doc__ or "") + (
            getattr(players_module.Ability, "__doc__", "") or ""
        )
        self.assertIn("range code", doc)


if __name__ == "__main__":
    unittest.main()
