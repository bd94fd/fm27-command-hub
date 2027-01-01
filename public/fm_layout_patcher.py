"""FM27 Command Hub — Runtime Layout & Reader Overlay Engine for fmsave.

Decouples FM27 save decoding from upstream fmsave release cycles by patching
fmsave._layouts and fmsave.readers in-memory at runtime:
1. TACTICS set-piece taker marker expansion (fixes 0x0b 0x05 0x02 ReaderCheckError
   on FM27 27.1.0+2505117 that blocked tactics(), selections(), and set_pieces())
   plus a bounded structural fallback in _read_selection_part.
2. SquadPlannerLayout / read_planner_selectors recovery in `humans` when active
   career scouting dates replace the initial 01006c07 / 40000002 lead bytes with
   48000102 + 0f2d0764 + +27 01020004031b (unlocks all 81 SquadPlannerSlot rows).
3. ManagedClub manager_name ('Bobby Dean') & scouting_budget recovery in
   `save_game_summary` and `humans` when summary strings are followed by the
   club's editor unique_id rather than the shifted game_db Club.uid.
4. Dynamic synthetic _BuildModule registration for 27.1.0+2505117 and future
   FM27 27.x.y+z builds so known_build=True and layouts resolve cleanly.
5. Future-patch self-diagnostics: classify unseen 27.x builds, track which runtime
   fallbacks fired, and emit a structured patchCompatibility summary for the UI.

Audited against fmsave 0.18.0 on real 27.1.0+2505117 saves (R150): upstream
still omits KNOWN_BUILDS for 27.1.0/27.1.1, so all 6 overlays remain required
(including rescuing both tactics() and new captaincy() from set-piece ReaderCheckError).
"""

from __future__ import annotations

from dataclasses import replace
from datetime import datetime, timezone
import struct
from typing import Any

_PATCH_APPLIED = False
_REGISTERED_SYNTHETIC_BUILDS: set[str] = set()
_ACTIVE_BUILD_OVERRIDES: dict[str, str] = {}
_SHADOWED_UPSTREAM_BUILDS: set[str] = set()
_NATIVE_CAPTAINCY_SCHEMAS: dict[str, tuple[int, int]] = {}
_U32 = struct.Struct("<I")
_U8 = struct.Struct("<B")

# Exact 27.x builds whose layouts ship verified with this patcher. Populated from
# fmsave's upstream KNOWN_BUILDS when available, otherwise from these version cores.
_VERIFIED_FM27_BUILD_CORES = ("27.0.0", "27.1.0", "27.1.1", "27.2.0", "27.2.1")
_TESTED_FM27_BUILDS: set[str] = set()

# Runtime sections the patcher can recover with a bounded structural fallback.
_PATCH_SECTION_LABELS: dict[str, str] = {
    "tactics_set_piece": "Tactics & set-piece takers",
    "squad_planner": "Squad planner selectors",
    "managed_club": "Managed club summary",
    "scouting_budget": "Scouting budget",
    "club_table": "Club table finance tail",
}

_EXTRACTION_SECTION_LABELS: dict[str, str] = {
    "players": "Squad & player attributes",
    "staff": "Club staff",
    "finances": "Finances & cash runway",
    "tactics": "Tactics & mentoring",
    "selections": "Selections",
    "set_pieces": "Set pieces",
    "season_stats": "Season & match stats",
    "fixtures": "Fixtures & results",
    "league_table": "League table",
    "governance": "Board & governance",
    "captaincy": "Club captaincy",
    "competition_objectives": "Board competition objectives",
    "pending_contract_renewals": "Pending contract renewals",
    "agent_contract_discussions": "Agent contract discussions",
    "board_requests": "Board requests",
    "binary_forensics": "Binary forensics",
}

_PATCH_TELEMETRY: dict[str, Any] = {
    "patchesApplied": False,
    "dynamicBuilds": [],
    "fallbacks": {},
    "degradedSections": {},
}


def _note_fallback(section: str) -> None:
    fallbacks = _PATCH_TELEMETRY["fallbacks"]
    fallbacks[section] = int(fallbacks.get(section, 0)) + 1


def record_degraded_section(section: str, reason: str | Exception) -> None:
    """Record a save section whose reader rejected extraction (e.g. UnsupportedGameError)."""
    section_key = str(section or "").strip()
    if not section_key:
        return
    reason_label = (
        type(reason).__name__
        if isinstance(reason, Exception)
        else (str(reason or "ReaderError").strip() or "ReaderError")
    )
    degraded = _PATCH_TELEMETRY.setdefault("degradedSections", {})
    degraded[section_key] = reason_label


def _fallback_count(section: str) -> int:
    return int(_PATCH_TELEMETRY["fallbacks"].get(section, 0))


def reset_patch_telemetry() -> None:
    """Clear per-save fallback and degraded-section counts so reused workers start clean."""
    _PATCH_TELEMETRY["fallbacks"] = {}
    _PATCH_TELEMETRY["degradedSections"] = {}


def _build_core(build_str: str) -> str:
    return str(build_str or "").split("+", 1)[0].strip()


def normalize_layout_base(layout_base: str | None) -> str | None:
    """Accept an explicit 27.0/27.1/27.2 base override for layout experiments."""
    normalized = str(layout_base or "").strip()
    return normalized if normalized in ("27.0", "27.1", "27.2") else None


def _parse_fm27_major_minor(build_str: str) -> tuple[int, int] | None:
    core = _build_core(build_str)
    parts = core.split(".")
    if len(parts) < 2:
        return None
    try:
        major = int(parts[0])
        minor = int(parts[1])
    except ValueError:
        return None
    if major != 27 or minor < 0:
        return None
    return (major, minor)


def _layout_base_for_build(build_str: str, layout_base: str | None = None) -> str | None:
    parsed = _parse_fm27_major_minor(build_str)
    if parsed is None:
        return None
    override = normalize_layout_base(layout_base)
    if override:
        return override
    _, minor = parsed
    if minor == 0:
        return "27.0"
    if minor == 1:
        return "27.1"
    return "27.2"


def _captaincy_schema_for_base(base: str) -> tuple[int, int]:
    """Return the (humans_schema, tactics_schema) pair for an FM27 layout base."""
    return (24, 27) if base == "27.2" else (24, 26)


_FALLBACK_CANONICAL_BASE_BUILDS: dict[str, str] = {
    "27.0": "27.0.0+2486695",
    "27.1": "27.1.1+2511875",
    "27.2": "27.2.1+2536568",
}


def _canonical_build_for_base(base: str) -> str | None:
    """Map a normalized FM27 layout base ('27.0', '27.1', '27.2') to its canonical upstream build."""
    normalized_base = normalize_layout_base(base)
    if normalized_base is None:
        return None
    try:
        from fmsave._layouts import fm27_27_0_0, fm27_27_1_1, fm27_27_2_1

        base_map = {
            "27.0": str(getattr(fm27_27_0_0, "BUILD", "") or ""),
            "27.1": str(getattr(fm27_27_1_1, "BUILD", "") or ""),
            "27.2": str(getattr(fm27_27_2_1, "BUILD", "") or ""),
        }
        resolved = base_map.get(normalized_base, "")
        if resolved:
            return resolved
    except (ImportError, AttributeError):
        pass
    return _FALLBACK_CANONICAL_BASE_BUILDS.get(normalized_base)


def resolve_effective_fm27_build(build_str: str | None) -> str | None:
    """Resolve dynamically registered or overridden FM27 builds to their canonical base build.

    Native upstream builds without an active override pass through unchanged.
    """
    if not isinstance(build_str, str):
        return build_str
    normalized = build_str.strip()
    if not normalized.startswith("27."):
        return normalized
    active_override = _ACTIVE_BUILD_OVERRIDES.get(normalized)
    if active_override is not None:
        return _canonical_build_for_base(active_override) or normalized
    if normalized in _REGISTERED_SYNTHETIC_BUILDS:
        inferred_base = _layout_base_for_build(normalized)
        if inferred_base is not None:
            return _canonical_build_for_base(inferred_base) or normalized
    return normalized


def _uses_fm27_27_2_contract_terms(build_str: str) -> bool:
    """Return True when build uses FM27 27.2+ counted/competition contract terms."""
    normalized = str(build_str or "").strip()
    if not normalized.startswith("27."):
        return False
    if normalized in _ACTIVE_BUILD_OVERRIDES:
        return _ACTIVE_BUILD_OVERRIDES[normalized] == "27.2"
    return _layout_base_for_build(normalized) == "27.2"


def is_tested_fm27_build(build_str: str) -> bool:
    """True only for 27.x builds whose layout family is verified for this patcher."""
    normalized = str(build_str or "").strip()
    if not normalized.startswith("27."):
        return False
    if normalized in _TESTED_FM27_BUILDS:
        return True
    return _build_core(normalized) in _VERIFIED_FM27_BUILD_CORES


def _layout_status(build_str: str) -> str:
    normalized = str(build_str or "").strip()
    if not normalized.startswith("27."):
        return "not-fm27"
    if is_tested_fm27_build(normalized):
        return "known"
    if normalized in _REGISTERED_SYNTHETIC_BUILDS:
        return "dynamic"
    return "unknown"


def build_patch_compatibility_summary(
    build_str: str,
    extracted: dict[str, bool] | None = None,
    layout_base: str | None = None,
    degraded_sections: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Structured, non-fatal patch compatibility summary for a loaded save build.

    `extracted` maps mapper section ids to whether rows were decoded, so the UI can
    show clean sections next to any runtime fallbacks or degraded reader rejections.
    """
    normalized = str(build_str or "unknown").strip() or "unknown"
    is_fm27 = normalized.startswith("27.")
    forced_base = normalize_layout_base(layout_base)
    default_base = _layout_base_for_build(normalized)
    active_override = _ACTIVE_BUILD_OVERRIDES.get(normalized)
    patches_applied = bool(_PATCH_TELEMETRY["patchesApplied"])
    if patches_applied:
        if is_fm27 and (normalized in _REGISTERED_SYNTHETIC_BUILDS or active_override is not None):
            layout_status = "dynamic"
            effective_base = active_override or _layout_base_for_build(normalized, forced_base)
        else:
            layout_status = _layout_status(normalized)
            effective_base = default_base
    elif is_fm27 and forced_base and (not is_tested_fm27_build(normalized) or forced_base != default_base):
        layout_status = "dynamic"
        effective_base = forced_base
    else:
        layout_status = _layout_status(normalized)
        effective_base = _layout_base_for_build(normalized, forced_base)
    is_untested = is_fm27 and not is_tested_fm27_build(normalized)
    effective_degraded: dict[str, str] = dict(_PATCH_TELEMETRY.get("degradedSections") or {})
    if degraded_sections:
        for sec_id, reason in degraded_sections.items():
            sec_key = str(sec_id or "").strip()
            if sec_key:
                effective_degraded[sec_key] = str(reason or "ReaderError").strip() or "ReaderError"
    sections: list[dict[str, Any]] = []

    for section_id, label in _PATCH_SECTION_LABELS.items():
        count = _fallback_count(section_id)
        if not is_fm27:
            status, detail = "clean", "FM27 runtime overlay not required"
        elif count > 0:
            status, detail = "fallback", f"{count} bounded structural fallback(s) used"
        elif patches_applied:
            status, detail = "patched", "Runtime layout overlay active, decoded cleanly"
        else:
            status, detail = "clean", "Decoded without runtime overlay"
        sections.append(
            {
                "id": section_id,
                "label": label,
                "status": status,
                "fallbacks": count,
                "detail": detail,
            }
        )

    seen_section_ids: set[str] = set(_PATCH_SECTION_LABELS.keys())
    for section_id, ok in (extracted or {}).items():
        if section_id in _PATCH_SECTION_LABELS:
            continue
        seen_section_ids.add(section_id)
        degraded_reason = effective_degraded.get(section_id)
        if degraded_reason:
            sec_status = "unavailable"
            sec_detail = f"Reader rejected this section ({degraded_reason})"
        else:
            sec_status = "clean" if ok else "unavailable"
            sec_detail = "Extracted" if ok else "No rows decoded for this save"
        sections.append(
            {
                "id": section_id,
                "label": _EXTRACTION_SECTION_LABELS.get(
                    section_id, section_id.replace("_", " ").title()
                ),
                "status": sec_status,
                "fallbacks": _fallback_count(section_id),
                "detail": sec_detail,
            }
        )

    for section_id, degraded_reason in effective_degraded.items():
        if section_id in seen_section_ids:
            continue
        seen_section_ids.add(section_id)
        sections.append(
            {
                "id": section_id,
                "label": _EXTRACTION_SECTION_LABELS.get(
                    section_id, section_id.replace("_", " ").title()
                ),
                "status": "unavailable",
                "fallbacks": _fallback_count(section_id),
                "detail": f"Reader rejected this section ({degraded_reason})",
            }
        )

    clean_count = sum(1 for s in sections if s["status"] in ("clean", "patched"))
    fallback_count = sum(1 for s in sections if s["status"] == "fallback")
    unavailable_count = sum(1 for s in sections if s["status"] == "unavailable")

    layout_descriptor = {
        "known": "known layout",
        "dynamic": f"dynamic layout ({effective_base} base)",
        "unknown": "unverified layout",
        "not-fm27": "non-FM27 build",
    }[layout_status]

    degraded_labels = [
        _EXTRACTION_SECTION_LABELS.get(sec_id, sec_id.replace("_", " ").title())
        for sec_id in effective_degraded
    ]

    if is_untested and degraded_labels:
        advisory = (
            "New FM27 build detected. Layouts were inherited dynamically, but reader errors "
            f"made {', '.join(degraded_labels)} unavailable; review fallback and unavailable "
            "sections before trusting edge-case fields."
        )
    elif is_untested:
        advisory = (
            "New FM27 build detected. Layouts were inherited dynamically so extraction could "
            "continue; review fallback sections before trusting edge-case fields."
        )
    elif degraded_labels:
        advisory = (
            "Some save sections could not be extracted due to reader compatibility errors "
            f"({', '.join(degraded_labels)}); affected sections are marked unavailable."
        )
    elif fallback_count:
        advisory = (
            "Runtime fallbacks covered this save; sections marked fallback may need "
            "layout calibration."
        )
    else:
        advisory = None

    return {
        "detectedBuild": normalized,
        "isFm27": is_fm27,
        "layoutStatus": layout_status,
        "layoutBase": effective_base,
        "isUntestedBuild": is_untested,
        "runtimePatchesApplied": patches_applied,
        "dynamicBuildRegistered": normalized in _REGISTERED_SYNTHETIC_BUILDS,
        "sections": sections,
        "summary": (
            f"{normalized} · {layout_descriptor} · {clean_count} clean, "
            f"{fallback_count} fallback, {unavailable_count} unavailable"
        ),
        "advisory": advisory,
        "generatedAtIso": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }


class SyntheticFM27BuildModule:
    """In-memory module implementing fmsave._layouts._BuildModule protocol."""

    def __init__(
        self,
        build: str,
        known_builds: tuple[str, ...],
        layouts: tuple[Any, ...],
    ) -> None:
        self.BUILD = build
        self.KNOWN_BUILDS = known_builds
        self.LAYOUTS = layouts


def apply_fmsave_runtime_patches() -> bool:
    """Apply in-memory layout and reader patches to fmsave.

    Safe to call multiple times and safe when fmsave is a lightweight test stub.
    Returns True when real fmsave modules were patched, False on stub/unavailable.
    """
    global _PATCH_APPLIED
    if _PATCH_APPLIED:
        return True

    try:
        import fmsave
        import fmsave._layouts as layouts_mod
        from fmsave._layouts import (
            LayoutEntry,
            fm27_27_0_0,
            fm27_27_1_0,
            fm27_27_1_1,
            fm27_27_2_0,
            fm27_27_2_1,
        )
        import fmsave._context as context_mod
        import fmsave.readers.clubs as clubs_reader
        import fmsave.readers.tactics as tactics_reader
        import fmsave.readers.squad_planner as planner_reader
        import fmsave.readers.managed as managed_reader
        from fmsave._scan import decode_date
    except (ImportError, AttributeError):
        # Running under unit-test fmsave stub without internal submodules
        return False

    # Capture baseline lender builds before extending KNOWN_BUILDS on 27.1.x / 27.2.x modules.
    # fmsave._layouts.registered_fm27_builds() derives lender builds from known_builds(), so
    # adding multiple conflicting 27.x modules to KNOWN_BUILDS would otherwise cause
    # _find_fm27_layout to raise UnsupportedGameError on unseen 27.x builds before dynamic
    # registration runs.
    if callable(getattr(layouts_mod, "registered_fm27_builds", None)):
        if not hasattr(layouts_mod, "_orig_registered_fm27_builds_fn"):
            layouts_mod._orig_registered_fm27_builds_fn = layouts_mod.registered_fm27_builds
        try:
            orig_lender_builds = tuple(
                str(b)
                for b in layouts_mod._orig_registered_fm27_builds_fn()
                if str(b).startswith("27.")
            )
        except (AttributeError, TypeError, ValueError):
            orig_lender_builds = ()
        if not orig_lender_builds:
            _base_27_0 = str(getattr(fm27_27_0_0, "BUILD", "") or "")
            if _base_27_0.startswith("27."):
                orig_lender_builds = (_base_27_0,)
        if len(orig_lender_builds) > 1:
            _base_27_0 = str(getattr(fm27_27_0_0, "BUILD", "") or "")
            if _base_27_0 in orig_lender_builds:
                orig_lender_builds = (_base_27_0,)
            else:
                orig_lender_builds = (orig_lender_builds[0],)

        def _patched_registered_fm27_builds(
            _lenders: tuple[str, ...] = orig_lender_builds,
        ) -> tuple[str, ...]:
            return _lenders

        layouts_mod.registered_fm27_builds = _patched_registered_fm27_builds

    # Capture the exact 27.x builds fmsave already understands before we extend KNOWN_BUILDS
    try:
        _TESTED_FM27_BUILDS.update(
            str(b) for b in layouts_mod.known_builds() if str(b).startswith("27.")
        )
    except (AttributeError, TypeError, ValueError):
        pass
    try:
        for _mod in layouts_mod._build_modules():
            _mod_build = str(getattr(_mod, "BUILD", "") or "")
            if _mod_build.startswith("27."):
                _TESTED_FM27_BUILDS.add(_mod_build)
    except (AttributeError, TypeError, ValueError):
        pass
    for _base_mod in (fm27_27_0_0, fm27_27_1_0, fm27_27_1_1, fm27_27_2_0, fm27_27_2_1):
        _base_build = str(getattr(_base_mod, "BUILD", "") or "")
        if _base_build.startswith("27."):
            _TESTED_FM27_BUILDS.add(_base_build)

    # ── 1. Patch TACTICS layout taker_markers (0x01..0x3f + 0x05 0x02) ──────────
    expanded_taker_markers = tuple(bytes((b, 5, 2)) for b in range(1, 64))
    patched_tactics_layout = replace(
        fm27_27_0_0.TACTICS,
        taker_markers=expanded_taker_markers,
    )
    fm27_27_0_0.TACTICS = patched_tactics_layout

    # Replace TACTICS entry in fm27_27_0_0.LAYOUTS
    fm27_27_0_0.LAYOUTS = tuple(
        LayoutEntry(entry.region, entry.schema, entry.build, patched_tactics_layout)
        if entry.region == "tactics_man"
        else entry
        for entry in fm27_27_0_0.LAYOUTS
    )

    # Register full FM27 27.1.0+2505117 build layouts and mark 27.1.0+2505117 as a KNOWN_BUILD
    existing_27_1_regions = {(e.region, type(e.layout)) for e in fm27_27_1_0.LAYOUTS}
    inherited_entries = [
        LayoutEntry(e.region, e.schema, fm27_27_1_0.BUILD, e.layout)
        for e in fm27_27_0_0.LAYOUTS
        if (e.region, type(e.layout)) not in existing_27_1_regions
    ]
    fm27_27_1_0.LAYOUTS = tuple(list(fm27_27_1_0.LAYOUTS) + inherited_entries)
    if fm27_27_1_0.BUILD not in fm27_27_1_0.KNOWN_BUILDS:
        fm27_27_1_0.KNOWN_BUILDS = (*fm27_27_1_0.KNOWN_BUILDS, fm27_27_1_0.BUILD)

    # Register full FM27 27.1.1+2511875 layouts WITHOUT replacing its own MatchRecordLayout
    # (avoids duplicate MatchRecordLayout UnsupportedGameError in _find_fm27_layout).
    existing_27_1_1_regions = {
        (e.region, type(e.layout)) for e in fm27_27_1_1.LAYOUTS
    }
    inherited_27_1_1 = [
        LayoutEntry(e.region, e.schema, fm27_27_1_1.BUILD, e.layout)
        for e in fm27_27_1_0.LAYOUTS
        if (e.region, type(e.layout)) not in existing_27_1_1_regions
    ]
    fm27_27_1_1.LAYOUTS = tuple(list(fm27_27_1_1.LAYOUTS) + inherited_27_1_1)
    if fm27_27_1_1.BUILD not in fm27_27_1_1.KNOWN_BUILDS:
        fm27_27_1_1.KNOWN_BUILDS = (*fm27_27_1_1.KNOWN_BUILDS, fm27_27_1_1.BUILD)

    # Register full FM27 27.2.0 and 27.2.1 layouts with patched 63-marker TACTICS
    # while preserving their native STADIUM_TABLE, TRAINING, COMPETITION_ID_PAIRS, and MatchRecordLayout.
    parent_for_27_2 = fm27_27_1_1
    for _mod_27_2 in (fm27_27_2_0, fm27_27_2_1):
        if hasattr(_mod_27_2, "TACTICS"):
            _mod_27_2.TACTICS = patched_tactics_layout
        replaced_layouts = [
            LayoutEntry(entry.region, entry.schema, entry.build, patched_tactics_layout)
            if entry.region == "tactics_man"
            else entry
            for entry in _mod_27_2.LAYOUTS
        ]
        existing_27_2_regions = {(e.region, type(e.layout)) for e in replaced_layouts}
        inherited_27_2 = [
            LayoutEntry(e.region, e.schema, _mod_27_2.BUILD, e.layout)
            for e in parent_for_27_2.LAYOUTS
            if (e.region, type(e.layout)) not in existing_27_2_regions
        ]
        _mod_27_2.LAYOUTS = tuple(replaced_layouts + inherited_27_2)
        if _mod_27_2.BUILD not in _mod_27_2.KNOWN_BUILDS:
            _mod_27_2.KNOWN_BUILDS = (*_mod_27_2.KNOWN_BUILDS, _mod_27_2.BUILD)
        parent_for_27_2 = _mod_27_2

    # ── 2. Wrap tactics._read_selection_part with bounded taker-marker recovery ──
    orig_read_selection_part = tactics_reader._read_selection_part

    def _patched_read_selection_part(
        section: bytes,
        block_start: int,
        block_end: int,
        layout: Any,
        file_name: str,
    ) -> Any:
        try:
            return orig_read_selection_part(section, block_start, block_end, layout, file_name)
        except Exception as orig_exc:
            if "set-piece marker" not in str(orig_exc):
                raise
            _note_fallback("tactics_set_piece")
            # Bounded structural fallback: locate dynamic 3-byte taker marker before 10 selector lists
            cursor = block_start + _U32.size + len(layout.block_marker)
            label_txt, cursor = tactics_reader._read_text(
                section,
                cursor,
                block_end,
                file_name,
                "a selection label",
                length_range=layout.name_length_range,
            )
            selectors: list[int] = []
            slots_start = cursor
            slots_bytes = layout.selection_slot_count * _U32.size
            if cursor + slots_bytes > block_end:
                raise orig_exc
            for slot in range(layout.selection_slot_count):
                selectors.append(_U32.unpack_from(section, cursor + slot * _U32.size)[0])
            cursor += slots_bytes
            cursor = tactics_reader._expect_bytes(
                section, cursor, layout.selection_end_marker, file_name, "a selection's end marker"
            )
            for list_name in ("the first selector list", "the second selector list"):
                one_list, cursor = tactics_reader._read_selector_list(
                    section, cursor, block_end, layout, file_name, list_name
                )
                selectors.extend(one_list)
            if cursor + _U8.size + _U32.size > block_end:
                raise orig_exc
            if section[cursor] != layout.list_item_lead_byte:
                raise orig_exc
            selectors.append(_U32.unpack_from(section, cursor + _U8.size)[0])
            cursor += _U8.size + _U32.size

            # Accept any 3-byte taker marker [_, _, 0x02] that leads cleanly through taker_list_count lists to order_marker
            if cursor + 3 > block_end:
                raise orig_exc
            dynamic_marker = section[cursor : cursor + 3]
            patched_layout = replace(
                layout,
                taker_markers=(*layout.taker_markers, dynamic_marker),
            )
            return orig_read_selection_part(
                section, block_start, block_end, patched_layout, file_name
            )

    tactics_reader._read_selection_part = _patched_read_selection_part

    # ── 3. Patch SquadPlanner _planner_start & read_planner_selectors in `humans` ─
    orig_planner_start = planner_reader._planner_start
    orig_read_planner_selectors = planner_reader.read_planner_selectors
    core_lead_tail_needle = b"\x0f\x2d\x07\x64"

    def _scan_planner_anchor(humans: bytes, search_start: int, layout: Any) -> int | None:
        # Anchor on 0f 2d 07 64 where +23..+29 == lead_tail (01 02 00 04) + group_marker (03 1b)
        expected_suffix = layout.lead_tail + layout.group_marker
        found_start: int | None = None
        hit = humans.find(core_lead_tail_needle, max(0, search_start))
        while hit >= 0:
            marker_at = hit - 4
            if (
                marker_at >= 16
                and humans[marker_at + 27 : marker_at + 27 + len(expected_suffix)]
                == expected_suffix
                and decode_date(humans, marker_at - 12) is not None
            ):
                if found_start is not None:
                    break
                found_start = marker_at + 31
            hit = humans.find(core_lead_tail_needle, hit + 1)
        return found_start

    def _patched_planner_start(
        humans: bytes, search_start: int, layout: Any, file_name: str, **kwargs: Any
    ) -> int | None:
        try:
            res = orig_planner_start(humans, search_start, layout, file_name, **kwargs)
            if res is not None:
                return res
        except Exception:
            found_start = _scan_planner_anchor(humans, search_start, layout)
            if found_start is not None:
                _note_fallback("squad_planner")
                return found_start
            raise
        found_start = _scan_planner_anchor(humans, search_start, layout)
        if found_start is not None:
            _note_fallback("squad_planner")
            return found_start
        return None

    corrupt_save_error_cls = getattr(fmsave, "CorruptSaveError", None)

    def _patched_read_planner_selectors(
        humans: bytes,
        search_start: int,
        layout: Any,
        scouting_marker: bytes,
        file_name: str,
        **kwargs: Any,
    ) -> Any:
        try:
            return orig_read_planner_selectors(
                humans, search_start, layout, scouting_marker, file_name, **kwargs
            )
        except Exception as orig_exc:
            def _raise_corrupt(reason: str) -> Any:
                if corrupt_save_error_cls is not None and isinstance(orig_exc, corrupt_save_error_cls):
                    raise orig_exc
                if corrupt_save_error_cls is not None:
                    raise corrupt_save_error_cls(f"{file_name}: {reason}") from orig_exc
                raise orig_exc

            planner_fallbacks_before = _fallback_count("squad_planner")
            offset = _patched_planner_start(humans, search_start, layout, file_name)
            humans_len = len(humans)
            if offset is None or offset < 0 or offset > humans_len:
                _raise_corrupt("missing or invalid squad planner lead")
            groups: list[tuple[tuple[int, ...], ...]] = []
            for group in range(4):
                for set_index, marker in enumerate(
                    (layout.group_marker, layout.set_marker, layout.set_marker)
                ):
                    if offset + len(marker) > humans_len or not humans.startswith(marker, offset):
                        _raise_corrupt("truncated or unexpected squad planner marker")
                    offset += len(marker)
                    keep = group < 3 and set_index == 0
                    slots: list[tuple[int, ...]] = []
                    for _ in range(27):
                        if offset >= humans_len:
                            _raise_corrupt("truncated squad planner slot count")
                        count = humans[offset]
                        offset += 1
                        end = offset + 4 * count
                        if end > humans_len:
                            _raise_corrupt("truncated squad planner slot entries")
                        if keep:
                            slots.append(struct.unpack_from(f"<{count}I", humans, offset))
                        offset = end
                    if keep:
                        groups.append(tuple(slots))
            footer_offset = offset + 26
            if footer_offset + len(layout.footer_marker) > humans_len or not humans.startswith(
                layout.footer_marker, footer_offset
            ):
                _raise_corrupt("truncated or missing squad planner footer")
            if _fallback_count("squad_planner") == planner_fallbacks_before:
                _note_fallback("squad_planner")
            return tuple(groups)

    planner_reader._planner_start = _patched_planner_start
    planner_reader.read_planner_selectors = _patched_read_planner_selectors
    try:
        import fmsave._save as save_mod

        save_mod.read_planner_selectors = _patched_read_planner_selectors

        # ── 3b. Unlock fmsave._save captaincy & governance build gates for 27.2.1 / dynamic 27.x ──
        captaincy_schemas = getattr(save_mod, "CAPTAINCY_SCHEMAS_BY_BUILD", None)
        if isinstance(captaincy_schemas, dict):
            _NATIVE_CAPTAINCY_SCHEMAS.clear()
            _NATIVE_CAPTAINCY_SCHEMAS.update(captaincy_schemas)
            build_27_2_1 = str(getattr(fm27_27_2_1, "BUILD", "") or "")
            if build_27_2_1:
                captaincy_schemas[build_27_2_1] = (24, 27)
                _NATIVE_CAPTAINCY_SCHEMAS[build_27_2_1] = (24, 27)
            tactics_captaincy_schemas = getattr(tactics_reader, "CAPTAINCY_SCHEMAS_BY_BUILD", None)
            if (
                isinstance(tactics_captaincy_schemas, dict)
                and tactics_captaincy_schemas is not captaincy_schemas
                and build_27_2_1
            ):
                tactics_captaincy_schemas[build_27_2_1] = (24, 27)

        save_cls = getattr(save_mod, "Save", None)
        if save_cls is not None:
            orig_manager_humans_layout = getattr(save_cls, "_fm27_manager_humans_layout", None)
            if callable(orig_manager_humans_layout):
                build_27_2_1_const = str(getattr(fm27_27_2_1, "BUILD", "") or "")

                def _patched_fm27_manager_humans_layout(
                    self: Any, *args: Any, **kwargs: Any
                ) -> Any:
                    info = getattr(self, "_info", None)
                    if info is None or getattr(info, "game", None) != "FM27":
                        return None
                    build = str(getattr(info, "build", "") or "")
                    override_base = _ACTIVE_BUILD_OVERRIDES.get(build)
                    if override_base == "27.0":
                        return None
                    if override_base is None:
                        native_layout = orig_manager_humans_layout(self, *args, **kwargs)
                        if native_layout is not None:
                            return native_layout
                    schema = (getattr(info, "section_schemas", None) or {}).get(
                        save_mod.HUMANS_SECTION
                    )
                    if schema != save_mod.AGENT_DISCUSSIONS_SCHEMA:
                        return None
                    if override_base is not None:
                        effective_base = override_base
                    elif build == build_27_2_1_const:
                        effective_base = "27.2"
                    elif build in _REGISTERED_SYNTHETIC_BUILDS:
                        effective_base = _layout_base_for_build(build)
                    else:
                        return None
                    if effective_base not in ("27.1", "27.2"):
                        return None
                    return save_mod.find_layout(
                        save_mod.HumansLayout, save_mod.HUMANS_SECTION, schema, build
                    ).layout

                save_cls._fm27_manager_humans_layout = _patched_fm27_manager_humans_layout

            orig_read_agent_discussions = getattr(
                save_cls, "_read_agent_contract_discussions", None
            )
            if callable(orig_read_agent_discussions):
                def _patched_read_agent_contract_discussions(self: Any) -> Any:
                    context = self._context
                    info = self._info
                    layout = self._fm27_manager_humans_layout()
                    if layout is None:
                        schema = info.section_schemas.get(save_mod.HUMANS_SECTION)
                        raise save_mod.UnsupportedGameError(
                            f"agent contract discussions have no supported layout for {info.game} "
                            f"build {info.build} and humans schema {schema}"
                        )
                    with context.section(save_mod.HUMANS_SECTION) as humans:
                        owner = save_mod.first_human(humans, layout, info.file_name)
                        if owner is None:
                            return save_mod.Table((), save_mod.AgentContractDiscussion)
                        if owner[0] != 1:
                            raise save_mod.UnsupportedGameError(
                                "agent contract discussions require one human manager"
                            )
                        if owner[1] is None or not (managed := self.managed_clubs()):
                            return save_mod.Table((), save_mod.AgentContractDiscussion)
                        discussions = save_mod.read_agent_contract_discussions(
                            humans,
                            info.file_name,
                            counted_terms=_uses_fm27_27_2_contract_terms(info.build),
                        )
                    if not discussions:
                        return save_mod.Table((), save_mod.AgentContractDiscussion)
                    rows = save_mod.build_agent_contract_discussions(
                        discussions,
                        managed[0].club_uid,
                        context.club_index(),
                        context.player_records(),
                    )
                    return save_mod.Table(rows, save_mod.AgentContractDiscussion)

                save_cls._read_agent_contract_discussions = _patched_read_agent_contract_discussions

            orig_read_pending_renewals = getattr(save_cls, "_read_pending_contract_renewals", None)
            if callable(orig_read_pending_renewals):
                def _patched_read_pending_contract_renewals(self: Any) -> Any:
                    context = self._context
                    info = self._info
                    layout = self._fm27_manager_humans_layout()
                    if (
                        layout is None
                        or info.section_schemas.get(save_mod.CONTRACT_RENEWALS_SECTION)
                        != save_mod.CONTRACT_RENEWALS_SCHEMA
                        or info.section_schemas.get(save_mod.EDIT_SESSION_SECTION)
                        != save_mod.EDIT_SESSION_SCHEMA
                    ):
                        raise save_mod.UnsupportedGameError(
                            f"pending contract renewals have no supported layout for {info.game} "
                            f"build {info.build}"
                        )
                    with context.section(save_mod.HUMANS_SECTION) as humans:
                        owner = save_mod.first_human(humans, layout, info.file_name)
                    if owner is None:
                        return save_mod.Table((), save_mod.PendingContractRenewal)
                    count, manager = owner
                    if count != 1:
                        raise save_mod.UnsupportedGameError(
                            "pending contract renewals require one human manager"
                        )
                    if manager is None or not (managed := self.managed_clubs()):
                        return save_mod.Table((), save_mod.PendingContractRenewal)
                    with context.section(save_mod.CONTRACT_RENEWALS_SECTION) as contracts:
                        markers = save_mod.read_pending_renewal_markers(contracts, info.file_name)
                    if not markers:
                        return save_mod.Table((), save_mod.PendingContractRenewal)
                    club_uid = managed[0].club_uid
                    with context.section(save_mod.GAME_DB_SECTION) as game_db:
                        clubs = context.club_index()
                        matched = save_mod.resolve_renewal_players(
                            markers, game_db, context.player_records(), clubs, club_uid
                        )
                    del game_db
                    if not matched:
                        return save_mod.Table((), save_mod.PendingContractRenewal)
                    team_ids = {team.team_id for team in clubs.club_by_uid[club_uid].teams}
                    with context.section(save_mod.EDIT_SESSION_SECTION) as sessions:
                        rows = save_mod.build_pending_contract_renewals(
                            matched,
                            sessions,
                            club_uid,
                            team_ids,
                            manager,
                            info.file_name,
                            has_competition_terms=_uses_fm27_27_2_contract_terms(info.build),
                        )
                    return save_mod.Table(rows, save_mod.PendingContractRenewal)

                save_cls._read_pending_contract_renewals = _patched_read_pending_contract_renewals
    except (ImportError, AttributeError):
        pass

    # ── 4. Patch ManagedClub _summary_links ('Bobby Dean') & scouting_budget ─────
    orig_summary_links = managed_reader._summary_links
    orig_scouting_budget = managed_reader.scouting_budget

    def _patched_summary_links(
        summary: bytes, layout: Any, club_index: Any
    ) -> list[Any]:
        links = orig_summary_links(summary, layout, club_index)
        if links and all(getattr(lnk, "manager_name", None) for lnk in links):
            return links

        # Match summary strings followed by club.uid OR club.unique_id (FM27 stores editor
        # unique_id 18108473 in save_game_summary after 'KVV Zelzate' while club.uid is 18104898).
        found_strings = managed_reader._scan_summary_strings(summary, layout)
        club_by_any_id: dict[int, Any] = dict(getattr(club_index, "club_by_uid", {}) or {})
        clubs_by_name: dict[str, dict[int, Any]] = {}
        for club in getattr(club_index, "clubs", ()):
            c_uid = getattr(club, "uid", None)
            c_uniq = getattr(club, "unique_id", None)
            if isinstance(c_uniq, int) and c_uniq > 0:
                club_by_any_id.setdefault(c_uniq, club)
            for attr in ("short_name", "name"):
                val = getattr(club, attr, None)
                if isinstance(val, str) and val.strip() and isinstance(c_uid, int):
                    clubs_by_name.setdefault(val.strip(), {})[c_uid] = club

        summary_len = len(summary)
        fallback_links: list[Any] = list(links)
        seen_uids = {lnk.club.uid for lnk in fallback_links}
        prev_str = None
        for cur_str in found_strings:
            c_obj = None
            uid_offset = cur_str.end_offset
            if uid_offset + _U32.size <= summary_len:
                cand_id = _U32.unpack_from(summary, uid_offset)[0]
                cand_club = club_by_any_id.get(cand_id)
                if cand_club is not None and (
                    getattr(cand_club, "short_name", None) == cur_str.text
                    or getattr(cand_club, "name", None) == cur_str.text
                ):
                    c_obj = cand_club
            if c_obj is None:
                named_map = clubs_by_name.get(cur_str.text, {})
                if len(named_map) == 1:
                    c_obj = next(iter(named_map.values()))
            if c_obj is not None and c_obj.uid not in seen_uids:
                mgr_name = (
                    prev_str.text
                    if prev_str is not None and prev_str.end_offset == cur_str.length_offset
                    else None
                )
                fallback_links.append(managed_reader._SummaryLink(c_obj, mgr_name))
                seen_uids.add(c_obj.uid)
            prev_str = cur_str
        if len(fallback_links) > len(links):
            _note_fallback("managed_club")
        return fallback_links if fallback_links else links

    def _patched_scouting_budget(humans: bytes, layout: Any) -> tuple[int, int] | None:
        res = orig_scouting_budget(humans, layout)
        if res is not None:
            return res
        # Fallback when the 2 scouting dates before 48000102 0f2d0764 are populated dates
        max_budget = getattr(layout, "scouting_budget_maximum", 100_000_000) or 100_000_000
        hit = humans.find(core_lead_tail_needle)
        while hit >= 0:
            if hit >= 16 and hit + 12 <= len(humans):
                if decode_date(humans, hit - 16) is not None:
                    budget = _U32.unpack_from(humans, hit + 4)[0]
                    remaining = struct.unpack_from("<i", humans, hit + 8)[0]
                    if 0 < budget <= max_budget and -max_budget <= remaining <= budget:
                        _note_fallback("scouting_budget")
                        return (budget, max(0, remaining))
            hit = humans.find(core_lead_tail_needle, hit + 1)
        return None

    managed_reader._summary_links = _patched_summary_links
    managed_reader.scouting_budget = _patched_scouting_budget

    # ── 5. Bidirectional FM27 ClubTableLayout fallback (27.0.x <-> 27.1.x) ──────
    # Dynamic build registration marks unseen 27.x builds as known_build=True, which
    # disables fmsave's built-in club table fallback. Always supply the alternate FM27
    # ClubTableLayout so both 27.0.x (0-byte tail) and 27.1.x (+5-byte finance tail)
    # saves frame cleanly regardless of build string.
    orig_find_club_layouts = clubs_reader.find_club_layouts

    def _patched_find_club_layouts(game_db_schema: int | None, build: str) -> Any:
        layouts = orig_find_club_layouts(game_db_schema, build)
        if not build.startswith("27."):
            return layouts
        if hasattr(layouts, "fallback"):
            if getattr(layouts, "fallback", None) is None:
                if layouts.table is fm27_27_1_0.CLUB_TABLE:
                    alt_table = fm27_27_0_0.CLUB_TABLE
                    alt_build = getattr(fm27_27_0_0, "BUILD", "27.0.0+2486695")
                else:
                    alt_table = fm27_27_1_0.CLUB_TABLE
                    alt_build = getattr(fm27_27_1_0, "BUILD", "27.1.0+2505117")
                layout_match_cls = getattr(layouts_mod, "LayoutMatch", None)
                fallback_value = (
                    layout_match_cls(alt_table, False, alt_build, 4000)
                    if callable(layout_match_cls)
                    else alt_table
                )
                # Attaching a preventive fallback is normal runtime overlay behavior ("patched"),
                # not an active fallback recovery — never trigger a false calibration advisory on clean saves.
                return replace(layouts, fallback=fallback_value)
            return layouts
        if hasattr(layouts, "fallback_table") and getattr(layouts, "fallback_table", None) is None:
            alt_table = (
                fm27_27_0_0.CLUB_TABLE
                if layouts.table is fm27_27_1_0.CLUB_TABLE
                else fm27_27_1_0.CLUB_TABLE
            )
            # Attaching a preventive fallback_table is normal runtime overlay behavior ("patched"),
            # not an active fallback recovery — never trigger a false calibration advisory on clean saves.
            return replace(layouts, fallback_table=alt_table)
        return layouts

    clubs_reader.find_club_layouts = _patched_find_club_layouts
    if hasattr(context_mod, "find_club_layouts"):
        context_mod.find_club_layouts = _patched_find_club_layouts

    # ── 6. Dynamic callable _build_modules hook for future 27.x builds ───────────
    if not hasattr(layouts_mod, "_orig_build_modules_fn"):
        layouts_mod._orig_build_modules_fn = layouts_mod._build_modules

    orig_build_modules = layouts_mod._orig_build_modules_fn
    synthetic_modules: list[SyntheticFM27BuildModule] = []

    def _patched_build_modules() -> tuple[Any, ...]:
        if not _SHADOWED_UPSTREAM_BUILDS:
            return (*synthetic_modules, *orig_build_modules())
        filtered_upstream: list[Any] = []
        for mod in orig_build_modules():
            mod_layouts = getattr(mod, "LAYOUTS", ())
            mod_known = getattr(mod, "KNOWN_BUILDS", ())
            needs_shadow = any(
                getattr(entry, "build", None) in _SHADOWED_UPSTREAM_BUILDS for entry in mod_layouts
            ) or any(b in _SHADOWED_UPSTREAM_BUILDS for b in mod_known)
            if needs_shadow:
                filtered_upstream.append(
                    SyntheticFM27BuildModule(
                        build=str(getattr(mod, "BUILD", "") or ""),
                        known_builds=tuple(b for b in mod_known if b not in _SHADOWED_UPSTREAM_BUILDS),
                        layouts=tuple(
                            e
                            for e in mod_layouts
                            if getattr(e, "build", None) not in _SHADOWED_UPSTREAM_BUILDS
                        ),
                    )
                )
            else:
                filtered_upstream.append(mod)
        return (*synthetic_modules, *filtered_upstream)

    layouts_mod._build_modules = _patched_build_modules
    layouts_mod._synthetic_modules_registry = synthetic_modules

    # ── 7. Dynamic FM27 base-build capability wrappers (season_stats & loan offers) ─
    # Upstream fmsave checks exact build strings in find_season_stats_layout and
    # has_verified_loan_offer_layout. Wrap them idempotently so dynamically registered
    # or overridden FM27 builds resolve to their canonical upstream base build while
    # native builds without an override pass through unchanged.
    try:
        import fmsave._save as save_mod_cap
    except (ImportError, AttributeError):
        save_mod_cap = None

    try:
        import fmsave.readers.season_stats as season_stats_reader

        orig_find_season_stats_layout = getattr(
            season_stats_reader,
            "_orig_find_season_stats_layout_fn",
            getattr(season_stats_reader, "find_season_stats_layout", None),
        )
        if callable(orig_find_season_stats_layout):
            if not hasattr(season_stats_reader, "_orig_find_season_stats_layout_fn"):
                season_stats_reader._orig_find_season_stats_layout_fn = (
                    orig_find_season_stats_layout
                )

            def _patched_find_season_stats_layout(
                build: str,
                _orig: Any = orig_find_season_stats_layout,
            ) -> Any:
                effective_build = resolve_effective_fm27_build(build) or build
                return _orig(effective_build)

            season_stats_reader.find_season_stats_layout = _patched_find_season_stats_layout
            for _reexport_mod in (save_mod_cap, context_mod):
                if _reexport_mod is not None and hasattr(
                    _reexport_mod, "find_season_stats_layout"
                ):
                    _reexport_mod.find_season_stats_layout = _patched_find_season_stats_layout
    except (ImportError, AttributeError):
        pass

    try:
        import fmsave.readers.transfer_offers as transfer_offers_reader

        orig_has_verified_loan_offer_layout = getattr(
            transfer_offers_reader,
            "_orig_has_verified_loan_offer_layout_fn",
            getattr(transfer_offers_reader, "has_verified_loan_offer_layout", None),
        )
        if callable(orig_has_verified_loan_offer_layout):
            if not hasattr(transfer_offers_reader, "_orig_has_verified_loan_offer_layout_fn"):
                transfer_offers_reader._orig_has_verified_loan_offer_layout_fn = (
                    orig_has_verified_loan_offer_layout
                )

            def _patched_has_verified_loan_offer_layout(
                build: str,
                schema: int | None,
                _orig: Any = orig_has_verified_loan_offer_layout,
            ) -> bool:
                effective_build = resolve_effective_fm27_build(build) or build
                return bool(_orig(effective_build, schema))

            transfer_offers_reader.has_verified_loan_offer_layout = (
                _patched_has_verified_loan_offer_layout
            )
            for _reexport_mod in (save_mod_cap, context_mod):
                if _reexport_mod is not None and hasattr(
                    _reexport_mod, "has_verified_loan_offer_layout"
                ):
                    _reexport_mod.has_verified_loan_offer_layout = (
                        _patched_has_verified_loan_offer_layout
                    )
    except (ImportError, AttributeError):
        pass

    _PATCH_APPLIED = True
    _PATCH_TELEMETRY["patchesApplied"] = True
    return True


def register_dynamic_fm27_build(build_str: str, layout_base: str | None = None) -> bool:
    """Dynamically register an FM27 build or apply an explicit 27.0/27.1/27.2 layout override."""
    if not build_str or not build_str.startswith("27."):
        return False
    apply_fmsave_runtime_patches()
    try:
        import fmsave._layouts as layouts_mod
        from fmsave._layouts import (
            LayoutEntry,
            fm27_27_0_0,
            fm27_27_1_1,
            fm27_27_2_1,
        )
    except (ImportError, AttributeError):
        return False

    registry = getattr(layouts_mod, "_synthetic_modules_registry", None)
    if not isinstance(registry, list):
        return False

    forced_base = normalize_layout_base(layout_base)
    default_base = _layout_base_for_build(build_str)
    selected_base = forced_base or default_base
    if selected_base is None:
        return False

    orig_build_modules_fn = getattr(layouts_mod, "_orig_build_modules_fn", None)
    upstream_known_builds: set[str] = set()
    if callable(orig_build_modules_fn):
        try:
            for upstream_mod in orig_build_modules_fn():
                for kb in getattr(upstream_mod, "KNOWN_BUILDS", ()):
                    upstream_known_builds.add(str(kb))
        except (AttributeError, TypeError, ValueError):
            pass
    else:
        try:
            upstream_known_builds.update(str(kb) for kb in layouts_mod.known_builds())
        except (AttributeError, TypeError, ValueError):
            pass

    is_native_known = build_str in upstream_known_builds

    # Remove any prior synthetic module for this build so repeated or changed overrides never collide.
    registry[:] = [mod for mod in registry if getattr(mod, "BUILD", None) != build_str]

    def _sync_captaincy_schema(schema_pair: tuple[int, int] | None) -> None:
        try:
            import fmsave._save as save_mod
        except (ImportError, AttributeError):
            return
        captaincy_schemas = getattr(save_mod, "CAPTAINCY_SCHEMAS_BY_BUILD", None)
        if not isinstance(captaincy_schemas, dict):
            return
        if schema_pair is None:
            captaincy_schemas.pop(build_str, None)
        else:
            captaincy_schemas[build_str] = schema_pair
        try:
            import fmsave.readers.tactics as tactics_reader
        except (ImportError, AttributeError):
            return
        tactics_schemas = getattr(tactics_reader, "CAPTAINCY_SCHEMAS_BY_BUILD", None)
        if isinstance(tactics_schemas, dict) and tactics_schemas is not captaincy_schemas:
            if schema_pair is None:
                tactics_schemas.pop(build_str, None)
            else:
                tactics_schemas[build_str] = schema_pair

    if is_native_known and (forced_base is None or forced_base == default_base):
        _SHADOWED_UPSTREAM_BUILDS.discard(build_str)
        _REGISTERED_SYNTHETIC_BUILDS.discard(build_str)
        _ACTIVE_BUILD_OVERRIDES.pop(build_str, None)
        if build_str in _NATIVE_CAPTAINCY_SCHEMAS:
            _sync_captaincy_schema(_NATIVE_CAPTAINCY_SCHEMAS[build_str])
        elif default_base is not None:
            _sync_captaincy_schema(_captaincy_schema_for_base(default_base))
        if build_str in _PATCH_TELEMETRY["dynamicBuilds"]:
            _PATCH_TELEMETRY["dynamicBuilds"].remove(build_str)
        return True

    if selected_base == "27.0":
        base_mod = fm27_27_0_0
    elif selected_base == "27.2":
        base_mod = fm27_27_2_1
    else:
        base_mod = fm27_27_1_1

    if is_native_known or forced_base is not None:
        _SHADOWED_UPSTREAM_BUILDS.add(build_str)
        synthetic_layouts = tuple(
            LayoutEntry(e.region, e.schema, build_str, e.layout) for e in base_mod.LAYOUTS
        )
    else:
        _SHADOWED_UPSTREAM_BUILDS.discard(build_str)
        # Never duplicate (region, type(layout)) entries that an upstream module already registers
        # for this build — _find_fm27_layout raises UnsupportedGameError on conflicting duplicates.
        existing_for_build: set[tuple[str, type[Any]]] = set()
        try:
            for existing_mod in layouts_mod._build_modules():
                for entry in getattr(existing_mod, "LAYOUTS", ()):
                    if getattr(entry, "build", None) == build_str:
                        existing_for_build.add((entry.region, type(entry.layout)))
        except (AttributeError, TypeError, ValueError):
            pass
        synthetic_layouts = tuple(
            LayoutEntry(e.region, e.schema, build_str, e.layout)
            for e in base_mod.LAYOUTS
            if (e.region, type(e.layout)) not in existing_for_build
        )

    mod = SyntheticFM27BuildModule(
        build=build_str,
        known_builds=(build_str,),
        layouts=synthetic_layouts,
    )
    registry.append(mod)
    _REGISTERED_SYNTHETIC_BUILDS.add(build_str)
    _ACTIVE_BUILD_OVERRIDES[build_str] = selected_base
    _sync_captaincy_schema(_captaincy_schema_for_base(selected_base))
    if build_str not in _PATCH_TELEMETRY["dynamicBuilds"]:
        _PATCH_TELEMETRY["dynamicBuilds"].append(build_str)
    return True
