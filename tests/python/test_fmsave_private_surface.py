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
ADAPTER = os.path.join(PUBLIC_DIR, "fm_fmsave_adapter.py")
PATCHER = os.path.join(PUBLIC_DIR, "fm_layout_patcher.py")

ADAPTER_ALLOWED_PRIVATE_MODULES = {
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

# Every private fmsave callable imported by public/fm_fmsave_adapter.py or
# public/fm_layout_patcher.py mapped to (positional_param_count, sorted_kwonly_names).
# Dynamic AST discovery in test_private_and_patched_callable_signatures fails if
# any new private callable is imported without adding its contract entry here.
EXPECTED_PRIVATE_CALLABLE_CONTRACTS: dict[tuple[str, str], tuple[int, tuple[str, ...]]] = {
    ("fmsave._container", "open_verified"): (1, ()),
    ("fmsave._container", "read_chosen_region_frames"): (3, ()),
    ("fmsave._container", "read_exact"): (4, ()),
    ("fmsave._container", "region_frame_heads"): (3, ()),
    ("fmsave._layouts", "find_layout"): (4, ()),
    ("fmsave._scan", "decode_date"): (2, ()),
    ("fmsave.readers.fixtures", "_club_fields"): (2, ()),
    ("fmsave.readers.fixtures", "_split_span"): (3, ()),
    ("fmsave.readers.injuries", "_typed_row_fields"): (1, ()),
    ("fmsave.readers.league_tables", "_rows_for"): (3, ()),
    ("fmsave.readers.matches", "_match_search"): (2, ()),
    ("fmsave.readers.matches", "_read_match_record"): (4, ()),
    ("fmsave.readers.rules", "_table_run_after_each_block"): (2, ()),
    ("fmsave.readers.season_stats", "_club_fields"): (3, ()),
    ("fmsave.readers.season_stats", "_decode"): (3, ()),
    ("fmsave.readers.season_stats", "_line_readers"): (1, ()),
    ("fmsave.readers.staff", "_build_rows"): (7, ()),
    ("fmsave.readers.staff", "_closing_header"): (7, ("limit",)),
    ("fmsave.readers.staff", "_contract_header_with_kind"): (5, ()),
    ("fmsave.readers.staff", "_has_candidate_role_evidence"): (5, ()),
    ("fmsave.readers.staff", "_header_reader"): (1, ()),
    ("fmsave.readers.staff", "_header_values"): (4, ()),
    ("fmsave.readers.staff", "_human_records"): (6, ("bound_terms",)),
    ("fmsave.readers.staff", "_independent_headers"): (3, ()),
    ("fmsave.readers.staff", "_job_code"): (3, ()),
    ("fmsave.readers.staff", "_latest_started"): (1, ()),
    ("fmsave.readers.staff", "_merge_membership"): (5, ()),
    ("fmsave.readers.staff", "_next_header_after"): (2, ()),
    ("fmsave.readers.staff", "_person_block_window"): (5, ()),
    ("fmsave.readers.staff", "_read_ability_block"): (3, ("object_end",)),
    ("fmsave.readers.staff", "_read_job_ratings"): (5, ()),
    ("fmsave.readers.staff", "_read_scouting_knowledge"): (5, ()),
    ("fmsave.readers.staff", "_row_roles"): (4, ()),
    ("fmsave.readers.suspensions", "_european_pattern"): (1, ()),
    ("fmsave.readers.suspensions", "_parent_search"): (1, ()),
    ("fmsave.readers.suspensions", "_suspension_search"): (1, ()),
    ("fmsave.readers.team_match_stats", "_decompress"): (2, ()),
    ("fmsave.readers.team_match_stats", "_header"): (2, ()),
    ("fmsave.readers.team_match_stats", "_possession"): (2, ()),
    ("fmsave.readers.team_match_stats", "_shares_half_up"): (2, ()),
    ("fmsave.readers.team_match_stats", "_squads"): (3, ()),
    ("fmsave.readers.team_match_stats", "_team_values"): (4, ()),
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
    adapter_from_imports: list[tuple[str, list[str]]]
    adapter_plain_imports: list[str]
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
        with open(MAPPER, encoding="utf-8") as fh:
            mapper_source = fh.read()
        with open(ADAPTER, encoding="utf-8") as fh:
            adapter_source = fh.read()
        with open(PATCHER, encoding="utf-8") as fh:
            patcher_source = fh.read()
        cls.mapper_from_imports, cls.mapper_plain_imports = _parse_imports(mapper_source)
        cls.adapter_from_imports, cls.adapter_plain_imports = _parse_imports(adapter_source)
        cls.patcher_from_imports, cls.patcher_plain_imports = _parse_imports(patcher_source)

    def test_imports_were_found_in_adapter_and_patcher(self) -> None:
        self.assertGreater(
            len(self.adapter_from_imports),
            15,
            "adapter AST import scan produced too few imports",
        )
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
            ("fm_fmsave_adapter.py", self.adapter_from_imports, self.adapter_plain_imports),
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

    def test_mapper_has_zero_private_fmsave_imports(self) -> None:
        """All private fmsave imports must live in fm_fmsave_adapter.py or fm_layout_patcher.py."""
        mapper_all_mods = {m for m, _ in self.mapper_from_imports} | set(self.mapper_plain_imports)
        mapper_private_mods = sorted(m for m in mapper_all_mods if "._" in m)
        self.assertEqual(
            mapper_private_mods,
            [],
            f"public/fm-save-mapper.py must not import private fmsave modules: {mapper_private_mods}",
        )
        mapper_private_syms = sorted(
            f"{mod}.{name}"
            for mod, names in self.mapper_from_imports
            for name in names
            if name.startswith("_")
        )
        self.assertEqual(
            mapper_private_syms,
            [],
            f"public/fm-save-mapper.py must not import private fmsave symbols: {mapper_private_syms}",
        )

    def test_private_modules_are_allowlisted_for_adapter_and_patcher(self) -> None:
        """Record the private surface for adapter and patcher so new dependencies are visible."""
        adapter_all = {m for m, _ in self.adapter_from_imports} | set(self.adapter_plain_imports)
        adapter_private = {m for m in adapter_all if "._" in m}
        self.assertTrue(
            adapter_private.issubset(ADAPTER_ALLOWED_PRIVATE_MODULES),
            f"unexpected private adapter modules: {sorted(adapter_private - ADAPTER_ALLOWED_PRIVATE_MODULES)}",
        )
        self.assertEqual(adapter_private, ADAPTER_ALLOWED_PRIVATE_MODULES)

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
        import fmsave._save as save_mod
        import fmsave.readers.clubs as clubs_reader
        import fmsave.readers.managed as managed_reader
        import fmsave.readers.squad_planner as planner_reader
        import fmsave.readers.tactics as tactics_reader

        # Dynamically discover EVERY private fmsave callable imported by adapter or patcher.
        discovered: dict[tuple[str, str], Any] = {}
        for from_imports in (self.adapter_from_imports, self.patcher_from_imports):
            for mod_name, names in from_imports:
                mod = importlib.import_module(mod_name)
                for sym in names:
                    if "._" not in mod_name and not sym.startswith("_"):
                        continue
                    obj = getattr(mod, sym, None)
                    if callable(obj) and not isinstance(obj, type):
                        discovered[(mod_name, sym)] = obj

        # Fail if a new unguarded private callable is imported, or if a recorded one went stale.
        discovered_keys = set(discovered.keys())
        expected_keys = set(EXPECTED_PRIVATE_CALLABLE_CONTRACTS.keys())
        self.assertEqual(
            discovered_keys,
            expected_keys,
            f"Private callable contract drift! "
            f"Unguarded={sorted(discovered_keys - expected_keys)}, "
            f"Stale={sorted(expected_keys - discovered_keys)}",
        )

        # Verify positional param count, keyword-only arguments, and pristine fmsave.* ownership for every single one.
        for key, (expected_pos, expected_kwonly) in sorted(EXPECTED_PRIVATE_CALLABLE_CONTRACTS.items()):
            fn = discovered[key]
            fn_module = getattr(fn, "__module__", "")
            self.assertTrue(
                fn_module.startswith("fmsave."),
                f"{key[0]}.{key[1]} was mutated before contract inspection (module={fn_module!r})",
            )
            actual_pos = len(_positional_params(fn))
            actual_kwonly = tuple(sorted(_keyword_only_names(fn)))
            self.assertEqual(
                actual_pos,
                expected_pos,
                f"{key[0]}.{key[1]} positional param count changed: {inspect.signature(fn)}",
            )
            self.assertEqual(
                actual_kwonly,
                expected_kwonly,
                f"{key[0]}.{key[1]} keyword-only params changed: {inspect.signature(fn)}",
            )

        # Layout patcher monkey-patched callables must still be pristine upstream fmsave.* callables
        # before apply_fmsave_runtime_patches() runs (no **kwargs wrapper masking upstream signatures).
        pristine_patched_targets: tuple[tuple[str, Any, int, tuple[str, ...]], ...] = (
            ("fmsave.readers.tactics._read_selection_part", tactics_reader._read_selection_part, 5, ()),
            (
                "fmsave.readers.squad_planner._planner_start",
                planner_reader._planner_start,
                4,
                ("first_multiplayer",),
            ),
            (
                "fmsave.readers.squad_planner.read_planner_selectors",
                planner_reader.read_planner_selectors,
                5,
                ("allow_absent",),
            ),
            ("fmsave.readers.managed._summary_links", managed_reader._summary_links, 3, ()),
            ("fmsave.readers.managed.scouting_budget", managed_reader.scouting_budget, 2, ()),
            ("fmsave.readers.clubs.find_club_layouts", clubs_reader.find_club_layouts, 2, ()),
            ("fmsave._layouts._build_modules", layouts_mod._build_modules, 0, ()),
            (
                "fmsave._save.Save._fm27_manager_humans_layout",
                save_mod.Save._fm27_manager_humans_layout,
                1,
                ("additional_builds",),
            ),
            (
                "fmsave._save.Save._read_agent_contract_discussions",
                save_mod.Save._read_agent_contract_discussions,
                1,
                (),
            ),
            (
                "fmsave._save.Save._read_pending_contract_renewals",
                save_mod.Save._read_pending_contract_renewals,
                1,
                (),
            ),
        )
        for label, fn, expected_pos, expected_kwonly in pristine_patched_targets:
            fn_module = getattr(fn, "__module__", "")
            self.assertTrue(
                fn_module.startswith("fmsave."),
                f"{label} must belong to an fmsave.* module before patching (got {fn_module!r})",
            )
            self.assertEqual(
                len(_positional_params(fn)),
                expected_pos,
                f"{label} positional param count changed: {inspect.signature(fn)}",
            )
            self.assertEqual(
                tuple(sorted(_keyword_only_names(fn))),
                expected_kwonly,
                f"{label} keyword-only params changed: {inspect.signature(fn)}",
            )

        self.assertIn("additional_builds", _keyword_only_names(save_mod.Save._fm27_manager_humans_layout))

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
            (save_mod.Save, "_fm27_manager_humans_layout", save_mod.Save._fm27_manager_humans_layout),
            (save_mod.Save, "_read_agent_contract_discussions", save_mod.Save._read_agent_contract_discussions),
            (save_mod.Save, "_read_pending_contract_renewals", save_mod.Save._read_pending_contract_renewals),
        ]
        orig_captaincy_schemas = dict(save_mod.CAPTAINCY_SCHEMAS_BY_BUILD)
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
            save_mod.CAPTAINCY_SCHEMAS_BY_BUILD.clear()
            save_mod.CAPTAINCY_SCHEMAS_BY_BUILD.update(orig_captaincy_schemas)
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

        # R405: fmsave._save build gates for 27.2.1 and dynamic 27.x builds
        self.assertEqual(save_mod.CAPTAINCY_SCHEMAS_BY_BUILD.get("27.2.1+2536568"), (24, 27))
        self.assertEqual(save_mod.CAPTAINCY_SCHEMAS_BY_BUILD.get("27.2.2+9999999"), (24, 27))

        # Dynamic 27.3.0+9999999 inherits 27.2 base -> (24, 27)
        synth_2730 = "27.3.0+9999999"
        self.assertTrue(patcher.register_dynamic_fm27_build(synth_2730))
        self.assertEqual(save_mod.CAPTAINCY_SCHEMAS_BY_BUILD.get(synth_2730), (24, 27))

        # Explicit 27.0 / 27.1 layout_base override updates CAPTAINCY_SCHEMAS_BY_BUILD and restores cleanly
        self.assertTrue(patcher.register_dynamic_fm27_build("27.2.0+2531741", layout_base="27.0"))
        self.assertEqual(save_mod.CAPTAINCY_SCHEMAS_BY_BUILD.get("27.2.0+2531741"), (24, 26))
        self.assertTrue(patcher.register_dynamic_fm27_build("27.2.0+2531741", layout_base="27.1"))
        self.assertEqual(save_mod.CAPTAINCY_SCHEMAS_BY_BUILD.get("27.2.0+2531741"), (24, 26))
        self.assertTrue(patcher.register_dynamic_fm27_build("27.2.0+2531741", layout_base="27.2"))
        self.assertEqual(save_mod.CAPTAINCY_SCHEMAS_BY_BUILD.get("27.2.0+2531741"), (24, 27))

        # _captaincy_humans_layout() and _fm27_manager_humans_layout() resolve HumansLayout on 27.2.0, 27.2.1, 27.2.2, 27.3.0
        for target_build in (
            "27.2.0+2531741",
            "27.2.1+2536568",
            "27.2.2+9999999",
            "27.3.0+9999999",
        ):
            stub_save = types.SimpleNamespace(
                _info=types.SimpleNamespace(
                    game="FM27",
                    build=target_build,
                    file_name=f"{target_build}.fm",
                    section_schemas={
                        save_mod.HUMANS_SECTION: 24,
                        save_mod.TACTICS_SECTION: 27,
                        save_mod.CONTRACT_RENEWALS_SECTION: save_mod.CONTRACT_RENEWALS_SCHEMA,
                        save_mod.EDIT_SESSION_SECTION: save_mod.EDIT_SESSION_SCHEMA,
                    },
                )
            )
            cap_layout = save_mod.Save._captaincy_humans_layout(stub_save)
            mgr_layout = save_mod.Save._fm27_manager_humans_layout(stub_save)
            self.assertIsInstance(
                cap_layout,
                save_mod.HumansLayout,
                f"_captaincy_humans_layout failed on {target_build}",
            )
            self.assertIsInstance(
                mgr_layout,
                save_mod.HumansLayout,
                f"_fm27_manager_humans_layout failed on {target_build}",
            )

        # R514: Patched find_club_layouts must return a valid ClubLayouts with non-null fallback
        # LayoutMatch across all verified FM27 builds and synthetic 27.2.2+9999999 (fmsave 0.20.0+).
        patcher.reset_patch_telemetry()
        for club_build in (
            "27.1.0+2505117",
            "27.1.1+2511875",
            "27.2.0+2531741",
            "27.2.1+2536568",
            "27.2.2+9999999",
        ):
            club_layouts = clubs_reader.find_club_layouts(None, club_build)
            self.assertIsInstance(
                club_layouts,
                clubs_reader.ClubLayouts,
                f"find_club_layouts must return ClubLayouts on {club_build}",
            )
            if hasattr(club_layouts, "fallback"):
                self.assertIsNotNone(
                    club_layouts.fallback,
                    f"find_club_layouts returned None fallback on {club_build}",
                )
                self.assertIsInstance(
                    club_layouts.fallback,
                    layouts_mod.LayoutMatch,
                    f"find_club_layouts.fallback must be LayoutMatch on {club_build}",
                )
                self.assertIs(
                    club_layouts.fallback.layout,
                    fm27_27_0_0.CLUB_TABLE
                    if club_layouts.table is fm27_27_1_0.CLUB_TABLE
                    else fm27_27_1_0.CLUB_TABLE,
                )
            else:
                self.assertIsNotNone(
                    getattr(club_layouts, "fallback_table", None),
                    f"find_club_layouts returned None fallback_table on {club_build}",
                )
        self.assertEqual(
            patcher._PATCH_TELEMETRY["fallbacks"],
            {},
            "Preventive ClubLayouts fallback must not record calibration fallback events",
        )

        # R452: Patched _fm27_manager_humans_layout must forward keyword-only additional_builds (fmsave 0.18.7+)
        stub_2721 = types.SimpleNamespace(
            _info=types.SimpleNamespace(
                game="FM27",
                build="27.2.1+2536568",
                file_name="27.2.1+2536568.fm",
                section_schemas={save_mod.HUMANS_SECTION: save_mod.AGENT_DISCUSSIONS_SCHEMA},
            )
        )
        mgr_layout_with_kw = save_mod.Save._fm27_manager_humans_layout(
            stub_2721, additional_builds=("27.2.1+2536568",)
        )
        self.assertIsInstance(
            mgr_layout_with_kw,
            save_mod.HumansLayout,
            "_fm27_manager_humans_layout must accept keyword-only additional_builds after patching",
        )

        # Explicit 27.0 override disables _fm27_manager_humans_layout() until restored
        self.assertTrue(patcher.register_dynamic_fm27_build("27.2.1+2536568", layout_base="27.0"))
        stub_overridden = types.SimpleNamespace(
            _info=types.SimpleNamespace(
                game="FM27",
                build="27.2.1+2536568",
                file_name="override.fm",
                section_schemas={save_mod.HUMANS_SECTION: 24, save_mod.TACTICS_SECTION: 26},
            )
        )
        self.assertIsNone(save_mod.Save._fm27_manager_humans_layout(stub_overridden))
        self.assertTrue(patcher.register_dynamic_fm27_build("27.2.1+2536568", layout_base="27.2"))

        # _read_agent_contract_discussions() and _read_pending_contract_renewals() pass 27.2+ term flags
        import contextlib

        captured_counted_terms: list[tuple[str, bool]] = []
        captured_comp_terms: list[tuple[str, bool]] = []
        orig_first_human = save_mod.first_human
        orig_read_ad = save_mod.read_agent_contract_discussions
        orig_read_pr_markers = save_mod.read_pending_renewal_markers
        orig_resolve_rp = save_mod.resolve_renewal_players
        orig_build_pr = save_mod.build_pending_contract_renewals

        def _fake_first_human(_humans: bytes, _layout: Any, _fn: str) -> tuple[int, int]:
            return (1, 999)

        def _spy_read_ad(_humans: bytes, file_name: str, *, counted_terms: bool = False) -> tuple[Any, ...]:
            captured_counted_terms.append((file_name, bool(counted_terms)))
            return ()

        def _fake_read_pr_markers(_contracts: bytes, _fn: str) -> tuple[Any, ...]:
            return (object(),)

        def _fake_resolve_rp(_markers: Any, _gdb: bytes, _pr: Any, _clubs: Any, _uid: int) -> tuple[Any, ...]:
            return (object(),)

        def _spy_build_pr(
            _matched: Any,
            _sessions: bytes,
            _club_uid: int,
            _team_ids: Any,
            _manager: int,
            file_name: str,
            *,
            has_competition_terms: bool = False,
        ) -> tuple[Any, ...]:
            captured_comp_terms.append((file_name, bool(has_competition_terms)))
            return ()

        save_mod.first_human = _fake_first_human
        save_mod.read_agent_contract_discussions = _spy_read_ad
        save_mod.read_pending_renewal_markers = _fake_read_pr_markers
        save_mod.resolve_renewal_players = _fake_resolve_rp
        save_mod.build_pending_contract_renewals = _spy_build_pr
        try:
            fake_club = types.SimpleNamespace(teams=(types.SimpleNamespace(team_id=50),))
            fake_ctx = types.SimpleNamespace(
                section=lambda _name: contextlib.nullcontext(b""),
                club_index=lambda: types.SimpleNamespace(club_by_uid={50: fake_club}),
                player_records=lambda: object(),
            )
            for test_build, expected_flag in (
                ("27.1.1+2511875", False),
                ("27.2.0+2531741", True),
                ("27.2.1+2536568", True),
                ("27.2.2+9999999", True),
                ("27.3.0+9999999", True),
            ):
                fake_save = types.SimpleNamespace(
                    _context=fake_ctx,
                    _info=types.SimpleNamespace(
                        game="FM27",
                        build=test_build,
                        file_name=test_build,
                        section_schemas={
                            save_mod.HUMANS_SECTION: 24,
                            save_mod.CONTRACT_RENEWALS_SECTION: save_mod.CONTRACT_RENEWALS_SCHEMA,
                            save_mod.EDIT_SESSION_SECTION: save_mod.EDIT_SESSION_SCHEMA,
                        },
                    ),
                    managed_clubs=lambda: (types.SimpleNamespace(club_uid=50),),
                )
                fake_save._fm27_manager_humans_layout = (
                    save_mod.Save._fm27_manager_humans_layout.__get__(fake_save)
                )
                save_mod.Save._read_agent_contract_discussions(fake_save)
                save_mod.Save._read_pending_contract_renewals(fake_save)
                self.assertEqual(
                    captured_counted_terms[-1],
                    (test_build, expected_flag),
                    f"counted_terms mismatch on {test_build}",
                )
                self.assertEqual(
                    captured_comp_terms[-1],
                    (test_build, expected_flag),
                    f"has_competition_terms mismatch on {test_build}",
                )
        finally:
            save_mod.first_human = orig_first_human
            save_mod.read_agent_contract_discussions = orig_read_ad
            save_mod.read_pending_renewal_markers = orig_read_pr_markers
            save_mod.resolve_renewal_players = orig_resolve_rp
            save_mod.build_pending_contract_renewals = orig_build_pr

        # Degraded captaincy/governance section surfaces as unavailable with non-empty advisory
        patcher.reset_patch_telemetry()
        patcher.record_degraded_section("captaincy", fmsave.UnsupportedGameError("unsupported"))
        patcher.record_degraded_section(
            "competition_objectives", fmsave.ReaderCheckError("layout mismatch")
        )
        degraded_summary = patcher.build_patch_compatibility_summary(
            "27.2.1+2536568", {"players": True, "governance": True}
        )
        sec_by_id = {s["id"]: s for s in degraded_summary["sections"]}
        self.assertEqual(sec_by_id["captaincy"]["status"], "unavailable")
        self.assertIn("UnsupportedGameError", sec_by_id["captaincy"]["detail"])
        self.assertEqual(sec_by_id["competition_objectives"]["status"], "unavailable")
        self.assertIn("ReaderCheckError", sec_by_id["competition_objectives"]["detail"])
        self.assertIsNotNone(degraded_summary["advisory"])
        self.assertIn("Club captaincy", degraded_summary["advisory"] or "")
        self.assertIn("Board competition objectives", degraded_summary["advisory"] or "")
        patcher.reset_patch_telemetry()
        clean_after_reset = patcher.build_patch_compatibility_summary(
            "27.2.1+2536568", {"players": True, "governance": True}
        )
        self.assertIsNone(clean_after_reset["advisory"])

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
        self.assertIsNone(rows[0].penalties_faced)
        self.assertIsNone(rows[0].penalties_saved)

    def test_season_stats_fast_path_remaps_goalkeeper_penalties_on_27_2_1(self) -> None:
        """Verify extract_club_season_stats_fast mirrors fmsave 27.2.1 GK penalty remapping and clears tackles."""
        import struct

        from fmsave.models import PlayerSeasonStats
        from fmsave.readers.season_stats import _line_readers, find_season_stats_layout

        mapper = _load_fresh_module("_fm_save_mapper_gk_pen_contract", MAPPER)
        layout = find_season_stats_layout("27.2.1+2536568")
        self.assertTrue(getattr(layout, "goalkeeper_penalty_counts", False))
        _outfield_reader, gk_reader = _line_readers(layout)

        line_offset = 16
        body = bytearray(line_offset + gk_reader.start_offset + gk_reader.struct_object.size + 16)
        field_values = {
            "minutes": 900,
            "starts": 10,
            "tackles_attempted": 5,
            "tackles_completed": 2,
            "interceptions": 3,
        }
        for name, offset, fmt, _unit in layout.fields:
            if name in field_values:
                struct.pack_into("<" + fmt, body, line_offset + offset, field_values[name])

        overall_slot = layout.slot_kinds.index("overall")
        own_lines = tuple(
            line_offset if idx == overall_slot else None
            for idx in range(len(layout.slot_kinds))
        )
        gk_record = types.SimpleNamespace(
            key=2,
            own_lines=own_lines,
            other_teams=(),
        )
        outfield_record = types.SimpleNamespace(
            key=3,
            own_lines=own_lines,
            other_teams=(),
        )
        squad_gk = types.SimpleNamespace(uid=2001, name="Squad Keeper", goalkeeper=True, team_id=50)
        outfield_player = types.SimpleNamespace(uid=2002, name="Squad Defender", goalkeeper=False, team_id=50)
        fake_club = types.SimpleNamespace(uid=50, name="KVV Zelzate", short_name="Zelzate")
        fake_save = types.SimpleNamespace(
            _container_index=object(),
            _context=types.SimpleNamespace(info=types.SimpleNamespace(build="27.2.1+2536568")),
        )

        orig_read = mapper._read_season_stats_records_for_keys
        orig_record_fallback = mapper._record_fast_fallback
        fallbacks: list[tuple[str, Exception]] = []

        mapper._read_season_stats_records_for_keys = lambda _ci, _lay, _keys: (
            bytes(body),
            [gk_record, outfield_record],
        )
        mapper._record_fast_fallback = lambda name, exc: fallbacks.append((name, exc))
        mapper._STATE["squad_pindex_map"] = {1: squad_gk, 2: outfield_player}
        mapper._STATE["club_index_refs"] = ({50: (50, 0)}, {50: fake_club})
        try:
            rows = mapper._extract_club_season_stats_fast(fake_save)
        finally:
            mapper._read_season_stats_records_for_keys = orig_read
            mapper._record_fast_fallback = orig_record_fallback
            mapper._STATE.pop("squad_pindex_map", None)
            mapper._STATE.pop("club_index_refs", None)

        self.assertEqual(fallbacks, [], f"season_stats fast path fell back: {fallbacks}")
        self.assertIsNotNone(rows)
        assert rows is not None
        by_uid = {row.player_uid: row for row in rows}
        self.assertIsInstance(by_uid[2001], PlayerSeasonStats)
        self.assertIsNone(by_uid[2001].tackles_attempted)
        self.assertIsNone(by_uid[2001].tackles_completed)
        self.assertEqual(by_uid[2001].penalties_faced, 5)
        self.assertEqual(by_uid[2001].penalties_saved, 2)
        # Outfield players keep tackle counts intact and leave penalties None
        self.assertEqual(by_uid[2002].tackles_attempted, 5)
        self.assertEqual(by_uid[2002].tackles_completed, 2)
        self.assertIsNone(by_uid[2002].penalties_faced)
        self.assertIsNone(by_uid[2002].penalties_saved)

        # Verify downstream step_4_1_season_stats: squad GK gets tckPct=0 and recruitment GK gets tacklesCompleted=None
        orig_fast = mapper._extract_club_season_stats_fast
        target_gk_row = PlayerSeasonStats(
            **{
                **{f.name: getattr(by_uid[2001], f.name) for f in __import__("dataclasses").fields(PlayerSeasonStats)},
                "player_uid": 3001,
                "player_name": "Scouted Keeper",
            }
        )
        mapper._extract_club_season_stats_fast = lambda _save: [by_uid[2001], target_gk_row]
        mapper._STATE["save"] = fake_save
        mapper._STATE["club_uid"] = 50
        mapper._STATE["squad_uids"] = {2001}
        mapper._STATE["players_out"] = [{"uid": 2001, "name": "Squad Keeper", "pos": "GK", "teamSlot": 0}]
        mapper._STATE["loans_out"] = []
        mapper._STATE["loans_out_uids"] = set()
        mapper._STATE["recruitment_targets"] = [{"uid": 3001, "name": "Scouted Keeper", "pos": "GK"}]
        mapper._STATE["former_players"] = []
        mapper._STATE["target_pindex_map"] = {}
        mapper._STATE["former_pindex_map"] = {}
        mapper._STATE["target_league_by_uid"] = {}
        try:
            mapper.step_4_1_season_stats()
            self.assertEqual(mapper._STATE["players_out"][0]["tckPct"], 0)
            target_stats = mapper._STATE["recruitment_targets"][0]["seasonStats"]
            self.assertIsNone(target_stats["tacklesCompleted"])
            # 3 interceptions in 900 mins = 0.30 per 90 (penalties_saved=2 excluded)
            self.assertEqual(target_stats["tacklesIntPer90"], 0.3)
        finally:
            mapper._extract_club_season_stats_fast = orig_fast
            mapper.step_close()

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

    def test_fm27_build_parity_flags_match_fmsave_save(self) -> None:
        """Adapter parity helpers and fast-path kwargs must dynamically match live fmsave._save."""
        import ast
        import datetime as dt

        import fmsave._save as save_mod

        adapter = _load_fresh_module("_fm_fmsave_adapter_parity", ADAPTER)

        save_tree = ast.parse(inspect.getsource(save_mod))
        with open(ADAPTER, encoding="utf-8") as fh:
            adapter_tree = ast.parse(fh.read())

        def _find_call_keywords(tree: ast.AST, func_name: str) -> dict[str, ast.expr]:
            for node in ast.walk(tree):
                if isinstance(node, ast.Call):
                    fn = node.func
                    name = fn.id if isinstance(fn, ast.Name) else (fn.attr if isinstance(fn, ast.Attribute) else None)
                    if name == func_name and node.keywords:
                        return {kw.arg: kw.value for kw in node.keywords if kw.arg is not None}
            raise AssertionError(f"Could not find call to {func_name}()")

        save_fac_kws = _find_call_keywords(save_tree, "read_club_facilities")
        adapter_fac_kws = _find_call_keywords(adapter_tree, "read_club_facilities")
        self.assertTrue(
            set(save_fac_kws).issubset(set(adapter_fac_kws)),
            f"extract_club_facilities_fast missing read_club_facilities kwargs: "
            f"{sorted(set(save_fac_kws) - set(adapter_fac_kws))}",
        )

        save_player_kws = _find_call_keywords(save_tree, "build_player_decoder")
        adapter_player_kws = _find_call_keywords(adapter_tree, "build_player_decoder")
        self.assertTrue(
            set(save_player_kws).issubset(set(adapter_player_kws)),
            f"extract_club_players_fast missing build_player_decoder kwargs: "
            f"{sorted(set(save_player_kws) - set(adapter_player_kws))}",
        )

        fm27_build_constants = {
            name: getattr(save_mod, name)
            for name in dir(save_mod)
            if name.startswith("FM27_") and name.endswith("_BUILD") and isinstance(getattr(save_mod, name), str)
        }
        self.assertTrue(fm27_build_constants, "Expected FM27_*_BUILD constants on fmsave._save")

        def _eval_save_kw(expr: ast.expr, *, game_db_schema: int, build: str) -> bool:
            env: dict[str, Any] = {
                **fm27_build_constants,
                "game_db_schema": game_db_schema,
                "save_info": types.SimpleNamespace(build=build, game="FM27"),
            }
            code = compile(ast.Expression(expr), "<fmsave._save>", "eval")
            return bool(eval(code, {"__builtins__": {}}, env))

        candidate_builds = sorted(set(fm27_build_constants.values()) | {"27.0.0+0000000"})
        expected_verified = {
            b
            for b in candidate_builds
            if _eval_save_kw(save_player_kws["has_verified_training_intensity"], game_db_schema=4000, build=b)
        }
        self.assertEqual(set(adapter.fm27_verified_builds()), expected_verified)

        for build in candidate_builds:
            for schema in (4000, 3999):
                expected_grades = _eval_save_kw(
                    save_fac_kws["read_fm27_grades"], game_db_schema=schema, build=build
                )
                self.assertEqual(
                    adapter.should_read_fm27_grades(schema, build),
                    expected_grades,
                    f"should_read_fm27_grades mismatch on schema={schema}, build={build}",
                )
            expected_cal_variants = _eval_save_kw(
                save_fac_kws["allow_calendar_variants"], game_db_schema=4000, build=build
            )
            self.assertEqual(
                adapter.should_allow_calendar_variants(build),
                expected_cal_variants,
                f"should_allow_calendar_variants mismatch on {build}",
            )
            expected_intensity = _eval_save_kw(
                save_player_kws["has_verified_training_intensity"], game_db_schema=4000, build=build
            )
            self.assertEqual(
                adapter.has_verified_training_intensity(build),
                expected_intensity,
                f"has_verified_training_intensity mismatch on {build}",
            )

        # month_label_clock must match Save._finance_month_label_clock(clock)
        for clock, sim_date in (
            (dt.date(2027, 4, 30), dt.date(2027, 4, 29)),  # month-end rollover -> -1 day
            (dt.date(2027, 4, 30), dt.date(2027, 4, 30)),  # same-day -> unchanged
            (dt.date(2027, 4, 15), dt.date(2027, 4, 14)),  # mid-month -> unchanged
        ):
            fake_save = types.SimpleNamespace(
                _simulation_date=sim_date,
                _finance_month_label_clock=save_mod.Save._finance_month_label_clock.__get__(
                    types.SimpleNamespace(_simulation_date=sim_date)
                ),
            )
            expected_clock = save_mod.Save._finance_month_label_clock(fake_save, clock)
            actual_clock = adapter.resolve_finance_month_label_clock(fake_save, clock)
            self.assertEqual(
                actual_clock,
                expected_clock,
                f"month_label_clock mismatch for clock={clock}, sim={sim_date}",
            )

    def test_adapter_fast_paths_smoke_on_fmsave_0186_without_fallback(self) -> None:
        """Synthetic smoke tests for every adapter fast path verifying zero fallback on fmsave 0.18.6."""
        import contextlib
        import datetime as dt

        adapter = _load_fresh_module("_fm_fmsave_adapter_smoke", ADAPTER)
        fallbacks: list[tuple[str, Exception]] = []
        warnings_list: list[str] = []

        def _rec_fb(name: str, exc: Exception) -> None:
            fallbacks.append((name, exc))

        def _rec_warn(msg: str) -> None:
            warnings_list.append(msg)

        # 1. decode_fm_date (FM dates use 1-indexed day-of-year + u16 year)
        encoded_date = (1).to_bytes(2, "little") + (2027).to_bytes(2, "little")
        self.assertEqual(adapter.decode_fm_date(encoded_date, 0), dt.date(2027, 1, 1))

        # 2. read_squad_cache_metadata (graceful default tuple when container/ctx absent)
        self.assertEqual(
            adapter.read_squad_cache_metadata(types.SimpleNamespace()),
            (None, frozenset(), "GK"),
        )

        # Shared synthetic save/context for game_db-backed fast paths
        from fmsave._layouts import PlayerRecordLayout, SuspensionLayout, find_layout

        build = "27.1.1+2511875"
        game_db_bytes = b"\x00" * 512
        info = types.SimpleNamespace(
            build=build,
            known_build=True,
            file_name="synthetic.fm",
            game_date=dt.date(2027, 3, 15),
            section_schemas={
                "game_db": 4000,
                "injury_man": 0,
                "transfer_man": 0,
                "history_index": 0,
                "match_reports": 0,
                "season_stats": 0,
                "match_stats": 0,
            },
        )
        club_obj = types.SimpleNamespace(
            uid=50,
            name="KVV Zelzate",
            short_name="Zelzate",
            database_id=50,
            nation_id=1,
            fa_nation_id=1,
            division_id=10,
            reputation=5000,
            last_league_position=None,
            parent_club_uid=None,
            team_ids=(50,),
        )
        fake_club_index = types.SimpleNamespace(
            by_uid={50: club_obj},
            club_by_uid={50: club_obj},
            by_id={50: club_obj},
            clubs=(club_obj,),
            team_to_club={50: (50, 0)},
            affiliate_team_to_club={},
            own_club_record_spans={},
            record_spans=(),
            team_name_by_id={50: "KVV Zelzate"},
            by_team_id={50: club_obj},
            by_db_id={50: club_obj},
        )
        player_layout = find_layout(PlayerRecordLayout, "game_db", 4000, build).layout
        fake_player_records = types.SimpleNamespace(
            layout=player_layout,
            records=(),
            record_offsets=(),
            offsets=(),
            person_ids=(),
            uids=(),
            ambiguous_positions=frozenset(),
            ambiguous_pindexes=frozenset(),
            position_by_pindex={},
        )
        fake_club_locations = types.SimpleNamespace(
            own_club_record_spans={}, clubs=(), by_uid={}
        )
        fake_span_records = types.SimpleNamespace(
            fixture_cache_offsets=(),
            fixture_presence=frozenset(),
            table_blocks=(),
            rules_blocks=(),
            fixtures=(),
            match_records=(),
        )
        fake_stage_index = types.SimpleNamespace(stage_by_id={}, by_id={})
        fake_comp_index = types.SimpleNamespace(name_for=lambda _cid: None, by_id={})
        fake_ctx = types.SimpleNamespace(
            info=info,
            file_name="synthetic.fm",
            competition_names={},
            section=lambda _name: contextlib.nullcontext(game_db_bytes),
            club_index=lambda: fake_club_index,
            club_locations=lambda: fake_club_locations,
            own_club_record_spans=lambda: {},
            nation_index=lambda: types.SimpleNamespace(by_id={}, by_db_id={}),
            stage_index=lambda: fake_stage_index,
            competition_index=lambda: fake_comp_index,
            stadium_index=lambda: {},
            name_pools=lambda: types.SimpleNamespace(
                first_names=(), surnames=(), common_names=()
            ),
            person_names=lambda: types.SimpleNamespace(
                first_names={}, surnames={}, common_names={}
            ),
            player_records=lambda: fake_player_records,
            span_records=lambda: fake_span_records,
            contract_decoder=lambda: None,
        )
        fake_save = types.SimpleNamespace(
            _context=fake_ctx,
            _container_index=None,
            _simulation_date=dt.date(2027, 3, 14),
            competitions=lambda: (),
        )

        # 3. iter_division_players_fast
        state: dict[str, Any] = {}
        div_players = adapter.iter_division_players_fast(
            fake_save, {50}, record_fallback=_rec_fb
        )
        self.assertIn(div_players, (None, []))

        # 4. locate_club_suspensions_fast
        susp_layout = find_layout(SuspensionLayout, "game_db", 4000, build).layout
        susp = adapter.locate_club_suspensions_fast(
            game_db_bytes, (), [], susp_layout
        )
        self.assertEqual(susp, {})

        # 5. extract_club_players_fast
        players_res = adapter.extract_club_players_fast(
            fake_save, 50, state, record_fallback=_rec_fb
        )
        self.assertIn(players_res, (None, []))

        # 6. extract_manager_shortlist_fast
        shortlist_res = adapter.extract_manager_shortlist_fast(
            fake_save,
            50,
            info.game_date,
            state,
            squad_uids=set(),
            nation_lookup={},
            scan_shortlist_entries=lambda _b, _d: [],
            build_shortlist_target=lambda *_a: None,
            record_warning=_rec_warn,
        )
        self.assertEqual(shortlist_res, [])

        # 7. extract_club_finances_fast
        fin_res = adapter.extract_club_finances_fast(
            fake_save, 50, state, record_fallback=_rec_fb
        )
        self.assertIn(fin_res, (None, []))

        # 8. extract_club_staff_fast
        staff_res = adapter.extract_club_staff_fast(
            fake_save, 50, state, record_fallback=_rec_fb
        )
        self.assertIn(staff_res, (None, []))

        # 9. extract_club_injuries_fast
        inj_res = adapter.extract_club_injuries_fast(
            fake_save,
            50,
            {1001},
            info.game_date,
            state,
            format_dmy=lambda _d: "",
            injury_dedup_key=lambda row: (row.get("playerUid"), "", ""),
            record_fallback=_rec_fb,
        )
        self.assertIn(inj_res, (None, []))

        # 10. extract_club_facilities_fast
        fac_res = adapter.extract_club_facilities_fast(
            fake_save,
            50,
            format_facility_rating=lambda v: str(v) if v is not None else None,
            record_fallback=_rec_fb,
        )
        self.assertIsNone(fac_res)

        # 11. prefetch_fixture_gamedb_indexes
        adapter.prefetch_fixture_gamedb_indexes(
            fake_save, state, record_fallback=_rec_fb
        )
        self.assertIn("prefetched_stage_index", state)

        # 12. extract_club_match_stats_fast (returns None cleanly when container_index is None)
        self.assertIsNone(
            adapter.extract_club_match_stats_fast(
                fake_save,
                state,
                format_iso=lambda _d: "",
                format_match_position_code=lambda *_a: None,
                record_fallback=_rec_fb,
            )
        )

        # 13. extract_club_season_history_fast (returns None cleanly when container_index is None)
        state["squad_pindex_map"] = {1: types.SimpleNamespace(uid=1001, name="Test")}
        hist_res = adapter.extract_club_season_history_fast(
            fake_save,
            state,
            normalize_stat_kind=lambda _k: "league",
            aggregate_competitive_season_history=lambda _rows: [],
            record_fallback=_rec_fb,
        )
        self.assertIsNone(hist_res)

        # 14. extract_club_fixtures_fast
        fix_res = adapter.extract_club_fixtures_fast(
            fake_save, 50, state, record_fallback=_rec_fb
        )
        self.assertIn(fix_res, (None, []))

        # 15. extract_club_team_match_stats_fast (empty match_reports section)
        tms_res = adapter.extract_club_team_match_stats_fast(
            fake_save,
            50,
            record_warning=_rec_warn,
            record_fallback=_rec_fb,
        )
        self.assertEqual(tms_res, [])

        # 16. extract_club_league_table_and_rules_fast
        lt_res = adapter.extract_club_league_table_and_rules_fast(
            fake_save, 50, state, record_fallback=_rec_fb
        )
        self.assertEqual(lt_res, (None, None, None))

        # 17. extract_agreed_incoming_deals_fast (zero fallbacks on real-shaped _context)
        deals_res = adapter.extract_agreed_incoming_deals_fast(
            fake_save, 50, info.game_date, record_fallback=_rec_fb
        )
        self.assertEqual(deals_res, [])

        # 18. extract_division_fixtures_fast with @property info & slot _context
        class _RealShapedFixtureSave:
            __slots__ = ("_context", "_info")

            def __init__(self, ctx_obj: Any, info_obj: Any) -> None:
                self._context = ctx_obj
                self._info = info_obj

            @property
            def info(self) -> Any:
                return self._info

            def _scored_fixtures(self, fixtures_tuple: Any, *_a: Any, **_kw: Any):
                return fixtures_tuple, {}

        state["span_kept_fixtures"] = [
            types.SimpleNamespace(
                home_team_id=9999,
                away_team_id=9998,
                stage_id=None,
                span_offset=0,
            )
        ]
        div_fix_res = adapter.extract_division_fixtures_fast(
            _RealShapedFixtureSave(fake_ctx, info),
            state,
            11,
            {50, 51},
            record_fallback=_rec_fb,
        )
        self.assertEqual(div_fix_res, [])

        self.assertEqual(
            fallbacks,
            [],
            f"Adapter fast paths triggered unexpected fallbacks on fmsave 0.18.6: {fallbacks}",
        )


class TestStaticExceptionAndImportHygiene(unittest.TestCase):
    """Always-on AST lint tests (no fmsave wheel required)."""

    DIAGNOSTIC_CALLS = {
        "_record_fast_fallback",
        "_record_warning",
        "_note_fallback",
        "record_fallback",
        "record_warning",
    }

    @staticmethod
    def _is_broad_handler(handler: ast.ExceptHandler) -> bool:
        if handler.type is None:
            return True
        if isinstance(handler.type, ast.Name) and handler.type.id in ("Exception", "BaseException"):
            return True
        if isinstance(handler.type, ast.Tuple):
            return any(
                isinstance(elt, ast.Name) and elt.id in ("Exception", "BaseException")
                for elt in handler.type.elts
            )
        return False

    @classmethod
    def _handler_records_or_reraises(cls, handler: ast.ExceptHandler) -> bool:
        for node in ast.walk(handler):
            if isinstance(node, ast.Raise):
                return True
            if isinstance(node, ast.Call):
                fn = node.func
                if isinstance(fn, ast.Name) and fn.id in cls.DIAGNOSTIC_CALLS:
                    return True
                if isinstance(fn, ast.Attribute) and fn.attr in cls.DIAGNOSTIC_CALLS:
                    return True
                if isinstance(fn, ast.Attribute) and fn.attr == "append":
                    if (
                        isinstance(fn.value, ast.Subscript)
                        and isinstance(fn.value.slice, ast.Constant)
                        and fn.value.slice.value in ("warnings", "diagnostics", "fallbacks")
                    ):
                        return True
        return False

    def test_no_silent_broad_exception_handlers_in_public_python(self) -> None:
        """Reject any bare except: or broad except Exception that neither re-raises nor records diagnostics."""
        violations: list[str] = []
        for rel_path, abs_path in (
            ("public/fm-save-mapper.py", MAPPER),
            ("public/fm_fmsave_adapter.py", ADAPTER),
            ("public/fm_layout_patcher.py", PATCHER),
        ):
            with open(abs_path, encoding="utf-8") as fh:
                src = fh.read()
            tree = ast.parse(src, filename=rel_path)
            for node in ast.walk(tree):
                if isinstance(node, ast.ExceptHandler) and self._is_broad_handler(node):
                    if not self._handler_records_or_reraises(node):
                        violations.append(f"{rel_path}:{node.lineno}")
        self.assertEqual(
            violations,
            [],
            f"Silent broad except handler(s) found (narrow the exception type, re-raise, or record a diagnostic): {violations}",
        )

    def test_mapper_has_zero_private_fmsave_imports_static(self) -> None:
        """Always-on guard ensuring public/fm-save-mapper.py never re-introduces private fmsave imports."""
        with open(MAPPER, encoding="utf-8") as fh:
            mapper_source = fh.read()
        from_imports, plain_imports = _parse_imports(mapper_source)
        priv_mods = sorted(
            m for m in ({m for m, _ in from_imports} | set(plain_imports)) if "._" in m
        )
        priv_syms = sorted(
            f"{mod}.{name}"
            for mod, names in from_imports
            for name in names
            if name.startswith("_")
        )
        self.assertEqual(priv_mods, [], f"Private fmsave module imports in mapper: {priv_mods}")
        self.assertEqual(priv_syms, [], f"Private fmsave symbol imports in mapper: {priv_syms}")


if __name__ == "__main__":
    unittest.main()
