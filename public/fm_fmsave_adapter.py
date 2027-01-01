"""FM27 Command Hub — Typed adapter isolating all private fmsave internals.

Every private `fmsave._*` module import and underscore `fmsave.readers.*` helper used by
the club-scoped fast paths lives in this module so `public/fm-save-mapper.py` stays strictly
on the public `fmsave` surface and CI (`tests/python/test_fmsave_private_surface.py`) can
verify every private callable signature, parity flag, and fast-path smoke test in one place.

Safe to import under lightweight unit-test `fmsave` stubs when `FM27_REQUIRE_FMSAVE` is unset:
all `fmsave` internal imports are deferred to function bodies.
"""

from __future__ import annotations

import calendar
from collections import Counter
from collections.abc import Mapping, Sequence
from dataclasses import is_dataclass, replace
from datetime import date, time as dt_time, timedelta
import gc
import inspect
import re
import struct
import time
from types import SimpleNamespace
from typing import Any, Callable
import zlib


_FALLBACK_FM27_27_2_1_BUILD: str = "27.2.1+2536568"
_FALLBACK_FM27_VERIFIED_BUILDS: tuple[str, ...] = (
    "27.1.1+2511875",
    "27.2.0+2531741",
    _FALLBACK_FM27_27_2_1_BUILD,
)


def _noop_fallback(_name: str, _exc: Exception) -> None:
    return None


def _noop_warning(_msg: str) -> None:
    return None


_ACCEPTED_OFFER_STATUS_CODE = 2
_ACCEPTED_OFFER_STATUS_NAMES = frozenset({"accepted"})
_REJECTED_OFFER_STATUS_CODES = frozenset({-1, 1, 3})
_REJECTED_OFFER_STATUS_NAMES = frozenset({"open", "not_accepted", "unknown"})

NON_COMPETITIVE_MATCH_TOKENS: tuple[str, ...] = (
    "friendly",
    "non-comp",
    "non_comp",
    "non_competitive",
    "reserve",
    "u21",
    "u19",
    "u18",
    "youth",
    "international",
)


def _normalize_status_token(raw: str) -> str:
    return re.sub(r"[\s\-]+", "_", raw.strip().lower())


def _candidate_decode_errors() -> tuple[type[BaseException], ...]:
    """Return per-candidate decode exception types including fmsave.CorruptSaveError when available."""
    errors: tuple[type[BaseException], ...] = (
        ValueError,
        TypeError,
        IndexError,
        struct.error,
    )
    try:
        import fmsave as _fmsave_pkg
    except ImportError:
        return errors
    corrupt_save_error = getattr(_fmsave_pkg, "CorruptSaveError", None)
    if isinstance(corrupt_save_error, type) and issubclass(
        corrupt_save_error, BaseException
    ):
        return (*errors, corrupt_save_error)
    return errors


def is_accepted_offer_status(raw_status: Any) -> bool:
    """Return True when a contract offer_status is ACCEPTED or absent (None).

    Supports fmsave 0.25.0 `CodedValue[ContractOfferStatus]`, `ContractOfferStatus`
    `IntEnum` values, integer status codes (`2` = ACCEPTED, `1` = OPEN,
    `3` = NOT_ACCEPTED, `-1` = UNKNOWN), and string labels. Preserves backward
    compatibility by returning `True` when `raw_status` is `None`.
    """
    if raw_status is None:
        return True
    if isinstance(raw_status, bool):
        return False
    if isinstance(raw_status, int):
        return int(raw_status) == _ACCEPTED_OFFER_STATUS_CODE

    raw_attr = getattr(raw_status, "raw", None)
    if isinstance(raw_attr, int) and not isinstance(raw_attr, bool):
        return int(raw_attr) == _ACCEPTED_OFFER_STATUS_CODE

    label_attr = getattr(raw_status, "label", None)
    if isinstance(label_attr, int) and not isinstance(label_attr, bool):
        return int(label_attr) == _ACCEPTED_OFFER_STATUS_CODE

    label_text = getattr(raw_status, "label_text", None)
    if isinstance(label_text, str):
        token = _normalize_status_token(label_text)
        if token in _ACCEPTED_OFFER_STATUS_NAMES:
            return True
        if token in _REJECTED_OFFER_STATUS_NAMES:
            return False

    label_name = getattr(label_attr, "name", None) if label_attr is not None else None
    if isinstance(label_name, str):
        token = _normalize_status_token(label_name)
        if token in _ACCEPTED_OFFER_STATUS_NAMES:
            return True
        if token in _REJECTED_OFFER_STATUS_NAMES:
            return False

    raw_name = getattr(raw_status, "name", None)
    if isinstance(raw_name, str):
        token = _normalize_status_token(raw_name)
        if token in _ACCEPTED_OFFER_STATUS_NAMES:
            return True
        if token in _REJECTED_OFFER_STATUS_NAMES:
            return False

    if isinstance(raw_status, str):
        token = _normalize_status_token(raw_status)
        if token in _ACCEPTED_OFFER_STATUS_NAMES:
            return True
        if token in _REJECTED_OFFER_STATUS_NAMES:
            return False
        parsed_int = _to_int(token, None)
        if parsed_int is not None:
            return parsed_int == _ACCEPTED_OFFER_STATUS_CODE
        return False

    return False


def is_accepted_contract_chain_entry(entry: Any) -> bool:
    """Return True when a ContractChainEntry has an accepted or absent offer_status."""
    if entry is None:
        return False
    return is_accepted_offer_status(getattr(entry, "offer_status", None))


def normalize_competition_prize_money(raw_prize: Any) -> int | None:
    """Normalize fmsave tuple[int, ...] or scalar prize_money to the top positive int payout."""
    if raw_prize is None or isinstance(raw_prize, bool):
        return None
    if isinstance(raw_prize, Sequence) and not isinstance(raw_prize, (str, bytes, bytearray)):
        best: int | None = None
        for item in raw_prize:
            val = _to_int(item, None)
            if val is not None and val > 0 and (best is None or val > best):
                best = val
        return best
    val = _to_int(raw_prize, None)
    return val if (val is not None and val > 0) else None


def normalize_competition_rounds(raw_rounds: Any) -> int | None:
    """Normalize fmsave tuple[RulesRound | RawRulesRound, ...] or scalar rounds to an int count."""
    if raw_rounds is None or isinstance(raw_rounds, bool):
        return None
    if isinstance(raw_rounds, Sequence) and not isinstance(raw_rounds, (str, bytes, bytearray)):
        return len(raw_rounds) or None
    val = _to_int(raw_rounds, None)
    return val if (val is not None and val > 0) else None


def is_competitive_match_record(
    comp_id: Any,
    comp_name_map: Mapping[int, str] | None = None,
    *,
    missing_reference: int = 0xFFFFFFFF,
) -> bool:
    """Return True when a PlayerMatchStats record belongs to a competitive club match.

    Rejects `competition_id == MISSING_REFERENCE` (`0xFFFFFFFF`, used by FM27 for
    friendlies and unlisted competitions) and competitions whose resolved name
    contains non-competitive tokens.
    """
    if comp_id == missing_reference:
        return False
    if comp_name_map is not None and comp_id is not None:
        comp_name_lower = str(comp_name_map.get(comp_id, "") or "").lower()
        if comp_name_lower and any(tok in comp_name_lower for tok in NON_COMPETITIVE_MATCH_TOKENS):
            return False
    return True


def is_mapping(obj: Any) -> bool:
    """Return True for dict and any collections.abc.Mapping (e.g. fmsave FrozenMapping)."""
    return isinstance(obj, Mapping)


def as_mapping(obj: Any) -> Mapping[Any, Any] | None:
    """Return `obj` when it implements collections.abc.Mapping, else None."""
    return obj if isinstance(obj, Mapping) else None


def mapping_get(obj: Any, *keys: Any, default: Any = None) -> Any:
    """Return the first present key from a Mapping (including FrozenMapping), else default."""
    if not isinstance(obj, Mapping):
        return default
    for key in keys:
        if key in obj:
            return obj[key]
    return default


def _to_int(val: Any, default: int | None = None) -> int | None:
    if val is None or isinstance(val, bool):
        return default
    try:
        return int(val)
    except (ValueError, TypeError):
        return default


def _to_float(val: Any, default: float | None = None) -> float | None:
    if val is None or isinstance(val, bool):
        return default
    try:
        return float(val)
    except (ValueError, TypeError):
        return default


def _resolve_team_club_uid(club_ref: Any) -> int | None:
    """Extract integer club UID from a `team_to_club` entry (`(club_uid, slot)` tuple, int, or object)."""
    if club_ref is None:
        return None
    if isinstance(club_ref, (tuple, list)):
        if not club_ref:
            return None
        club_ref = club_ref[0]
    return _to_int(getattr(club_ref, "uid", club_ref), None)


def _is_owned_loanee(player_obj: Any, club_uid: int | None) -> bool:
    """Return True when `player_obj` is owned by `club_uid` and currently loaned out."""
    if club_uid is None or player_obj is None:
        return False
    if _to_int(getattr(player_obj, "loan_parent_club_uid", None), None) == club_uid:
        return True
    contract_obj = getattr(player_obj, "contract", None)
    if (
        contract_obj is not None
        and _to_int(getattr(contract_obj, "loan_parent_club_uid", None), None) == club_uid
    ):
        return True
    return False


def _default_resolve_club_team_ids(club_index: Any, club_uid: int | None) -> set[int]:
    if club_index is None or club_uid is None:
        return set()
    team_ids: set[int] = set()
    club = getattr(club_index, "club_by_uid", {}).get(club_uid)
    if club is not None:
        for team in getattr(club, "teams", ()) or ():
            tid = _to_int(getattr(team, "team_id", getattr(team, "id", None)), None)
            if tid is not None:
                team_ids.add(tid)
    for tid, entry in (getattr(club_index, "team_to_club", None) or {}).items():
        if entry and entry[0] == club_uid:
            tid_int = _to_int(tid, None)
            if tid_int is not None:
                team_ids.add(tid_int)
    return team_ids


def fm27_verified_builds() -> tuple[str, ...]:
    """Return FM27 builds with verified training intensity and secondary facility grades."""
    try:
        from fmsave._save import (
            FM27_27_1_1_BUILD,
            FM27_27_2_0_BUILD,
            FM27_27_2_1_BUILD,
        )

        builds = tuple(
            b
            for b in (FM27_27_1_1_BUILD, FM27_27_2_0_BUILD, FM27_27_2_1_BUILD)
            if isinstance(b, str) and b
        )
        if builds:
            return builds
    except (ImportError, AttributeError):
        pass
    return _FALLBACK_FM27_VERIFIED_BUILDS


def _resolve_effective_fm27_build(build: str | None) -> str | None:
    """Resolve dynamically registered/overridden FM27 builds to their canonical base build."""
    if not build:
        return build
    try:
        from fm_layout_patcher import resolve_effective_fm27_build

        return resolve_effective_fm27_build(build)
    except (ImportError, AttributeError):
        return build


def should_read_fm27_grades(game_db_schema: int | None, build: str | None) -> bool:
    """Parity helper matching `fmsave._save.Save.facilities()` `read_fm27_grades` flag."""
    effective_build = _resolve_effective_fm27_build(build)
    return (
        game_db_schema == 4000
        and bool(effective_build)
        and effective_build in fm27_verified_builds()
    )


def should_allow_calendar_variants(build: str | None) -> bool:
    """Parity helper matching `fmsave._save.Save.facilities()` `allow_calendar_variants` flag."""
    effective_build = _resolve_effective_fm27_build(build)
    if not effective_build:
        return False
    try:
        from fmsave._save import FM27_27_2_0_BUILD, FM27_27_2_1_BUILD

        builds = tuple(
            b for b in (FM27_27_2_0_BUILD, FM27_27_2_1_BUILD) if isinstance(b, str) and b
        )
        if builds:
            return effective_build in builds
    except (ImportError, AttributeError):
        pass
    return effective_build in ("27.2.0+2531741", _FALLBACK_FM27_27_2_1_BUILD)


def has_verified_training_intensity(build: str | None) -> bool:
    """Parity helper matching `fmsave._save.Save.players()` `has_verified_training_intensity`."""
    effective_build = _resolve_effective_fm27_build(build)
    return bool(effective_build) and effective_build in fm27_verified_builds()


def resolve_finance_month_label_clock(save: Any, clock: date) -> date:
    """Parity helper matching `fmsave._save.Save._finance_month_label_clock(clock)`."""
    label_clock_fn = getattr(save, "_finance_month_label_clock", None)
    if callable(label_clock_fn):
        try:
            resolved_clock = label_clock_fn(clock)
            if resolved_clock is not None:
                return resolved_clock
        except (AttributeError, TypeError, ValueError):
            pass
    return clock


def decode_fm_date(buf: bytes | bytearray | memoryview, offset: int) -> date | None:
    """Decode a 4-byte FM packed date via `fmsave._scan.decode_date` when available."""
    try:
        from fmsave._scan import decode_date as _fm_decode_date

        return _fm_decode_date(buf, offset)
    except (ImportError, AttributeError, ValueError, TypeError, IndexError, struct.error):
        return None


def read_squad_cache_metadata(ctx: Any) -> tuple[Any, frozenset[int], str]:
    """Read cached history selectors, omitted selectors, and GK position token from context."""
    from fmsave._save import (
        GOALKEEPER_POSITION,
        HISTORY_SELECTORS_CACHE_KEY,
        OMITTED_HISTORY_SELECTORS_CACHE_KEY,
    )

    raw_selectors = (
        ctx.cached_value(HISTORY_SELECTORS_CACHE_KEY)
        if hasattr(ctx, "cached_value")
        else None
    )
    raw_omitted = (
        ctx.cached_value(OMITTED_HISTORY_SELECTORS_CACHE_KEY)
        if hasattr(ctx, "cached_value")
        else None
    )
    omitted = frozenset(raw_omitted) if raw_omitted is not None else frozenset()
    return raw_selectors, omitted, GOALKEEPER_POSITION


def iter_division_players_fast(
    save: Any,
    target_clubs: set[int],
    *,
    budget_sec: float = 8.0,
    started_at: float | None = None,
    record_fallback: Callable[[str, Exception], None] = _noop_fallback,
) -> list[Any] | None:
    """Club-filtered fast player iterator for division benchmarks (avoids 160k global decode)."""
    ctx = getattr(save, "_context", None)
    if ctx is None or not target_clubs:
        return None
    t0 = started_at if started_at is not None else time.monotonic()
    try:
        from fmsave._layouts import ContractLayout, PersonBlockLayout, find_layout
        from fmsave._save import GAME_DB_SECTION
        from fmsave.readers.player_scan import window_end
        from fmsave.readers.players import build_player_decoder

        save_info = ctx.info
        clock = save_info.game_date
        if clock is None:
            return None
        game_db_schema = save_info.section_schemas.get(GAME_DB_SECTION)
        with ctx.section(GAME_DB_SECTION) as game_db:
            ci = ctx.club_index()
            div_team_ids: set[int] = set()
            for tid, entry in ci.team_to_club.items():
                if entry and entry[0] in target_clubs:
                    div_team_ids.add(tid)
            if not div_team_ids:
                return None
            pr = ctx.player_records()
            np = ctx.name_pools()
            layout = pr.layout
            team_off = layout.team_id_offset
            u32_unpack = struct.Struct("<I").unpack_from
            person_layout = find_layout(
                PersonBlockLayout, GAME_DB_SECTION, game_db_schema, save_info.build
            ).layout
            contract_layout = find_layout(
                ContractLayout, GAME_DB_SECTION, game_db_schema, save_info.build
            ).layout
            decoder = build_player_decoder(
                layout, ci, np, clock, person_layout, contract_layout, save_info.file_name
            )
            offsets = pr.record_offsets
            ambiguous = pr.ambiguous_positions
            db_len = len(game_db)
            last_pos = len(offsets) - 1
            matched: list[Any] = []
            for pos, off in enumerate(offsets):
                if pos in ambiguous:
                    continue
                if u32_unpack(game_db, off + team_off)[0] not in div_team_ids:
                    continue
                if (len(matched) & 127) == 0 and (time.monotonic() - t0) >= budget_sec:
                    break
                p_obj, _ = decoder.decode(
                    game_db,
                    off,
                    window_end(pr, pos, db_len),
                    is_last_record=(pos == last_pos),
                    next_record_ambiguous=(pos + 1) in ambiguous,
                    suspension_entries=(),
                )
                matched.append(p_obj)
            return matched
    except Exception as exc:
        record_fallback("division_benchmarks", exc)
        return None


_RIVAL_KEY_ATTRS_BY_GROUP: dict[str, tuple[tuple[str, str, str], ...]] = {
    "GK": (
        ("reflexes", "reflexes", "Ref"),
        ("one_on_ones", "oneOnOnes", "One"),
        ("aerial_reach", "aerialReach", "Aer"),
        ("handling", "handling", "Han"),
        ("positioning", "positioning", "Pos"),
    ),
    "DEF": (
        ("tackling", "tackling", "Tac"),
        ("marking", "marking", "Mar"),
        ("pace", "pace", "Pac"),
        ("jumping_reach", "jumpingReach", "Jum"),
        ("passing", "passing", "Pas"),
        ("composure", "composure", "Com"),
    ),
    "MID": (
        ("passing", "passing", "Pas"),
        ("vision", "vision", "Vis"),
        ("tackling", "tackling", "Tac"),
        ("work_rate", "workRate", "Wor"),
        ("stamina", "stamina", "Sta"),
        ("decisions", "decisions", "Dec"),
    ),
    "FWD": (
        ("finishing", "finishing", "Fin"),
        ("pace", "pace", "Pac"),
        ("acceleration", "acceleration", "Acc"),
        ("dribbling", "dribbling", "Dri"),
        ("off_the_ball", "offTheBall", "Off"),
        ("composure", "composure", "Com"),
    ),
}


def _clamp_visible_attr(val: Any) -> int | None:
    if isinstance(val, bool) or val is None:
        return None
    try:
        n = int(round(float(val)))
    except (TypeError, ValueError):
        return None
    if 1 <= n <= 20:
        return n
    return None


def _coerce_date_value(raw: Any) -> date | None:
    if raw is None:
        return None
    if isinstance(raw, date):
        return date(raw.year, raw.month, raw.day)
    if isinstance(raw, str):
        text = raw.strip()
        if not text:
            return None
        for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y"):
            try:
                parts = text.split("T", 1)[0]
                if fmt == "%Y-%m-%d" and len(parts) >= 10:
                    y, m, d = parts[:10].split("-")
                    return date(int(y), int(m), int(d))
                if fmt == "%d/%m/%Y" and "/" in parts:
                    d, m, y = parts.split("/")
                    return date(int(y), int(m), int(d))
                if fmt == "%d-%m-%Y" and parts.count("-") == 2:
                    d, m, y = parts.split("-")
                    if len(y) == 4:
                        return date(int(y), int(m), int(d))
            except (TypeError, ValueError):
                continue
    return None


def _format_dmy_date(raw: Any) -> str | None:
    coerced = _coerce_date_value(raw)
    if coerced is not None:
        return f"{coerced.day:02d}/{coerced.month:02d}/{coerced.year:04d}"
    if isinstance(raw, str) and raw.strip():
        return raw.strip()
    return None


def _extract_visible_rival_key_attrs(player_obj: Any, pos_group: str) -> list[dict[str, Any]]:
    """Extract up to 3 visible 1-20 attributes for a rival player (strictly zero CA/PA)."""
    attrs = getattr(player_obj, "attributes", None)
    candidates = _RIVAL_KEY_ATTRS_BY_GROUP.get(pos_group, _RIVAL_KEY_ATTRS_BY_GROUP["MID"])
    scored: list[tuple[int, str, str]] = []
    for py_key, js_key, short_label in candidates:
        raw_val = getattr(attrs, py_key, None) if attrs is not None else None
        if raw_val is None:
            raw_val = getattr(player_obj, py_key, None)
        clamped = _clamp_visible_attr(raw_val)
        if clamped is not None:
            scored.append((clamped, js_key, short_label))
    scored.sort(key=lambda item: (-item[0], item[2]))
    return [
        {"key": js_key, "label": short_label, "value": val}
        for val, js_key, short_label in scored[:3]
    ]


def _enum_state_token(val: Any) -> str:
    if val is None:
        return ""
    inner = getattr(val, "value", val)
    return str(inner).strip().lower()


def _extract_player_age(player_obj: Any, game_date: date | None) -> int | None:
    raw_age = _to_int(getattr(player_obj, "age", None), None)
    if raw_age is not None and 14 <= raw_age <= 55:
        return raw_age
    dob = _coerce_date_value(
        getattr(player_obj, "birth_date", None)
        or getattr(player_obj, "date_of_birth", None)
        or getattr(player_obj, "dob", None)
    )
    resolved_game_date = _coerce_date_value(game_date)
    if dob is not None and resolved_game_date is not None:
        years = resolved_game_date.year - dob.year - (
            (resolved_game_date.month, resolved_game_date.day) < (dob.month, dob.day)
        )
        if 14 <= years <= 55:
            return years
    return None


def extract_player_transfer_value(player_obj: Any) -> tuple[int | None, str]:
    """Resolve fmsave 0.20.0+ `transfer_value` with `transfer_value_state` validation,
    retaining legacy attribute fallbacks.

    Returns `(value, state)` where `state` is one of `"ok"`, `"zero"`, `"capped"`, `"unset"`.
    """
    raw_tv = getattr(player_obj, "transfer_value", None)
    raw_tv_state = getattr(player_obj, "transfer_value_state", None)
    tv_state_str = _enum_state_token(raw_tv_state)

    if tv_state_str == "unset":
        return None, "unset"

    if isinstance(raw_tv, (int, float)) and not isinstance(raw_tv, bool) and raw_tv > 0:
        tv_int = int(round(raw_tv))
        if tv_state_str in {"placeholder", "capped", "max"} or tv_int >= 300_000_000:
            return tv_int, "capped"
        return tv_int, "ok"

    if tv_state_str == "zero":
        return 0, "zero"
    if tv_state_str in {"placeholder", "capped", "max"}:
        return None, "capped"

    for attr in ("market_value", "value", "asking_price", "estimated_value"):
        val = _to_int(getattr(player_obj, attr, None), None)
        if val is not None and val > 0:
            if val >= 300_000_000:
                return val, "capped"
            return val, "ok"
    return None, "unset"


def _extract_player_market_value(player_obj: Any) -> int | None:
    val, state = extract_player_transfer_value(player_obj)
    if state != "ok" or val is None or val <= 0:
        return None
    return val


def _extract_player_name(player_obj: Any) -> str:
    for attr in ("full_name", "name", "common_name"):
        val = getattr(player_obj, attr, None)
        if isinstance(val, str) and val.strip():
            return val.strip()
    first = getattr(player_obj, "first_name", None) or ""
    last = getattr(player_obj, "last_name", None) or ""
    combined = f"{first} {last}".strip()
    if combined:
        return combined
    uid = _to_int(getattr(player_obj, "uid", None), None)
    return f"Player #{uid}" if uid is not None else "Unknown Player"


def build_division_club_summaries(
    players: list[Any],
    clubs_meta: dict[int, dict[str, Any]],
    *,
    target_clubs: set[int],
    game_date: date | None = None,
    pos_group_fn: Callable[[str], str] | None = None,
    max_roster_per_club: int = 35,
) -> list[dict[str, Any]]:
    """Aggregate per-club reputation, squad value, weekly wages, avg age, and visible rival rosters.

    Strictly read-only with zero raw CA/PA or hidden attributes.
    """
    per_club_players: dict[int, list[dict[str, Any]]] = {cid: [] for cid in target_clubs}
    per_club_ages: dict[int, list[int]] = {cid: [] for cid in target_clubs}
    per_club_value: dict[int, int] = {cid: 0 for cid in target_clubs}
    per_club_wages: dict[int, int] = {cid: 0 for cid in target_clubs}
    per_club_counts: dict[int, int] = {cid: 0 for cid in target_clubs}

    for p in players:
        c_uid = _to_int(getattr(p, "club_uid", None), None)
        if c_uid is None or c_uid not in target_clubs:
            continue
        per_club_counts[c_uid] = per_club_counts.get(c_uid, 0) + 1
        nat_pos = list(getattr(p, "natural_positions", None) or [])
        pos_str = str(nat_pos[0]) if nat_pos else str(getattr(p, "position", None) or "MC")
        grp = pos_group_fn(pos_str) if pos_group_fn is not None else "MID"
        contract = getattr(p, "contract", None)
        wage = _to_int(getattr(contract, "wage", None), None) if contract is not None else None
        if wage is not None and wage > 0:
            per_club_wages[c_uid] = per_club_wages.get(c_uid, 0) + wage
        else:
            wage = None
        mval = _extract_player_market_value(p)
        if mval is not None and mval > 0:
            per_club_value[c_uid] = per_club_value.get(c_uid, 0) + mval
        age = _extract_player_age(p, game_date)
        if age is not None:
            per_club_ages.setdefault(c_uid, []).append(age)
        contract_end = (
            _format_dmy_date(getattr(contract, "expires", None) or getattr(contract, "end", None))
            if contract is not None
            else None
        )
        raw_stars = getattr(p, "ability_stars", None)
        if raw_stars is None:
            raw_stars = getattr(p, "star_rating", None)
        ability_stars: float | None = None
        if raw_stars is not None and not isinstance(raw_stars, bool):
            try:
                s_val = float(raw_stars)
                if 0.5 <= s_val <= 5.0:
                    ability_stars = round(s_val * 2.0) / 2.0
            except (TypeError, ValueError):
                ability_stars = None

        p_uid = _to_int(getattr(p, "uid", None), 0) or 0
        per_club_players.setdefault(c_uid, []).append(
            {
                "uid": p_uid,
                "name": _extract_player_name(p),
                "position": pos_str,
                "positionGroup": grp,
                "age": age,
                "abilityStars": ability_stars,
                "wagePw": wage,
                "marketValue": mval,
                "contractEnd": contract_end,
                "keyAttributes": _extract_visible_rival_key_attrs(p, grp),
            }
        )

    summaries: list[dict[str, Any]] = []
    for c_uid in sorted(target_clubs):
        meta = clubs_meta.get(c_uid) or {}
        club_name = str(meta.get("name") or f"Club #{c_uid}").strip()
        rep = _to_int(meta.get("reputation"), None)
        ages = per_club_ages.get(c_uid) or []
        avg_age = round(sum(ages) / len(ages), 1) if ages else None
        roster = per_club_players.get(c_uid) or []
        roster.sort(
            key=lambda item: (
                -(item["wagePw"] or 0),
                -(item["marketValue"] or 0),
                item["name"].lower(),
            )
        )
        count = per_club_counts.get(c_uid, 0)
        summaries.append(
            {
                "clubUid": c_uid,
                "clubName": club_name,
                "reputation": rep if (rep is not None and rep > 0) else None,
                "squadValue": per_club_value.get(c_uid, 0) if count > 0 else None,
                "weeklyWageBill": per_club_wages.get(c_uid, 0) if count > 0 else None,
                "avgAge": avg_age,
                "playerCount": count,
                "roster": roster[:max_roster_per_club],
            }
        )
    return summaries


def extract_agreed_incoming_deals(
    players: Any,
    club_uid: int | None,
    game_date: date | None,
    *,
    club_names: dict[int, str] | None = None,
    budget_sec: float = 2.0,
    record_fallback: Callable[[str, Exception], None] = _noop_fallback,
) -> list[dict[str, Any]]:
    """Decode agreed future incoming transfers and loans for `club_uid` from `contract.chain`.

    Gracefully skips players with missing or malformed `contract.chain` entries and
    emits strictly read-only visible fields (zero raw CA/PA).
    """
    if club_uid is None or players is None:
        return []
    t0 = time.monotonic()
    resolved_game_date = _coerce_date_value(game_date)
    deals_with_dates: list[tuple[date, dict[str, Any]]] = []
    seen_keys: set[tuple[int, str, str]] = set()
    try:
        for idx, p in enumerate(players):
            if (idx & 255) == 0 and (time.monotonic() - t0) >= budget_sec:
                break
            contract = getattr(p, "contract", None)
            if contract is None:
                continue
            raw_chain = getattr(contract, "chain", None)
            if raw_chain is None or isinstance(raw_chain, (str, bytes, bytearray)):
                continue
            try:
                chain_entries = list(raw_chain)
            except TypeError:
                continue
            if not chain_entries:
                continue

            current_club_uid = _to_int(getattr(p, "club_uid", None), None)
            for entry in chain_entries:
                if entry is None:
                    continue
                if not is_accepted_contract_chain_entry(entry):
                    continue
                entry_club_uid = _to_int(getattr(entry, "club_uid", None), None)
                if entry_club_uid != club_uid:
                    continue
                entry_start = _coerce_date_value(
                    getattr(entry, "start", None) or getattr(entry, "transfer_date", None)
                )
                is_future_date = (
                    entry_start is not None
                    and resolved_game_date is not None
                    and entry_start > resolved_game_date
                )
                # Accept if start date is strictly in the future, OR if player is currently at
                # another club and chain has a future-dated/pending incoming contract entry.
                if not is_future_date:
                    continue
                if current_club_uid == club_uid and getattr(entry, "is_future", None) is not True:
                    # Skip renewals for players already at the managed club unless explicitly marked future transfer
                    continue

                raw_kind = str(
                    getattr(entry, "kind", None)
                    or getattr(entry, "contract_type", None)
                    or ""
                ).lower()
                is_loan = bool(getattr(entry, "is_loan", False)) or ("loan" in raw_kind)
                deal_type = "loan" if is_loan else "transfer"

                wage_raw = _to_int(getattr(entry, "wage", None), None)
                weekly_wage = wage_raw if (wage_raw is not None and wage_raw > 0) else None
                fee_raw = _to_int(
                    getattr(entry, "transfer_fee", None) or getattr(entry, "fee", None),
                    None,
                )
                transfer_fee = fee_raw if (fee_raw is not None and fee_raw > 0) else None

                p_uid = _to_int(getattr(p, "uid", None), None)
                p_name = _extract_player_name(p)
                t_date_str = _format_dmy_date(entry_start)
                dedup_key = (p_uid or 0, p_name.lower(), t_date_str or "")
                if dedup_key in seen_keys:
                    continue
                seen_keys.add(dedup_key)

                nat_pos = list(getattr(p, "natural_positions", None) or [])
                pos_str = str(nat_pos[0]) if nat_pos else str(getattr(p, "position", None) or "")
                from_club = None
                if current_club_uid is not None and club_names:
                    from_club = club_names.get(current_club_uid)
                if not from_club:
                    raw_from = getattr(p, "club_name", None)
                    if isinstance(raw_from, str) and raw_from.strip():
                        from_club = raw_from.strip()

                deals_with_dates.append(
                    (
                        entry_start,
                        {
                            "playerUid": p_uid,
                            "playerName": p_name,
                            "position": pos_str or None,
                            "age": _extract_player_age(p, resolved_game_date),
                            "fromClub": from_club,
                            "dealType": deal_type,
                            "weeklyWage": weekly_wage,
                            "transferDate": t_date_str,
                            "contractEnd": _format_dmy_date(getattr(entry, "end", None)),
                            "transferFee": transfer_fee,
                        },
                    )
                )
    except Exception as exc:
        record_fallback("agreed_incoming_deals", exc)
    deals_with_dates.sort(
        key=lambda item: (item[0], -(item[1].get("weeklyWage") or 0), item[1]["playerName"])
    )
    return [item[1] for item in deals_with_dates]


def extract_agreed_incoming_deals_fast(
    save: Any,
    club_uid: int | None,
    game_date: date | None,
    *,
    club_names: dict[int, str] | None = None,
    budget_sec: float = 2.0,
    started_at: float | None = None,
    monotonic_fn: Callable[[], float] = time.monotonic,
    on_game_db_open: Callable[[], None] | None = None,
    record_fallback: Callable[[str, Exception], None] = _noop_fallback,
) -> list[dict[str, Any]] | None:
    """Targeted fast extractor for agreed incoming deals via `contract_layout.tag` scan.

    Avoids calling `save.players()` (which eagerly decodes all 60k-250k world players)
    by scanning `GAME_DB_SECTION` for contract chain tags referencing `club_uid`'s team IDs,
    resolving candidate player positions via `ctx.player_records()`, skipping players
    already at the managed club, and decoding only matching candidates within `budget_sec`.
    """
    ctx = getattr(save, "_context", None)
    if ctx is None or club_uid is None:
        return None
    t0 = started_at if started_at is not None else monotonic_fn()
    if budget_sec <= 0 or (monotonic_fn() - t0) >= budget_sec:
        return []
    try:
        from fmsave._layouts import ContractLayout, PersonBlockLayout, find_layout
        from fmsave._save import GAME_DB_SECTION
        from fmsave.readers.player_scan import window_end
        from fmsave.readers.players import build_player_decoder

        save_info = getattr(save, "info", None) or ctx.info
        clock = save_info.game_date
        if clock is None:
            return []
        resolved_game_date = game_date if game_date is not None else clock
        game_db_schema = save_info.section_schemas.get(GAME_DB_SECTION)
        with ctx.section(GAME_DB_SECTION) as game_db:
            if callable(on_game_db_open):
                on_game_db_open()
            if (monotonic_fn() - t0) >= budget_sec:
                return []
            ci = ctx.club_index()
            club_team_ids: set[int] = set()
            for tid, entry in ci.team_to_club.items():
                if entry and entry[0] == club_uid:
                    club_team_ids.add(tid)
            if not club_team_ids:
                return []

            pr = ctx.player_records()
            offsets = pr.record_offsets
            if not offsets:
                return []
            ambiguous = pr.ambiguous_positions
            layout = pr.layout
            team_off = layout.team_id_offset

            contract_layout = find_layout(
                ContractLayout, GAME_DB_SECTION, game_db_schema, save_info.build
            ).layout
            tag_bytes = getattr(contract_layout, "tag", b"")
            c_sel_off = getattr(contract_layout, "selector_offset", None)
            c_tid_off = getattr(contract_layout, "team_id_offset", None)
            if c_tid_off is None and isinstance(c_sel_off, int):
                c_tid_off = c_sel_off + 4
            if (
                not isinstance(tag_bytes, (bytes, bytearray))
                or len(tag_bytes) == 0
                or not isinstance(c_sel_off, int)
                or not isinstance(c_tid_off, int)
            ):
                return []

            db_len = len(game_db)
            tag = bytes(tag_bytes)
            tag_len = len(tag)
            u32_unpack = struct.Struct("<I").unpack_from
            c_win_start = int(getattr(contract_layout, "chain_window_start_offset", -30))
            player_scan_start = max(0, offsets[0] + c_win_start)
            player_scan_end = window_end(pr, len(offsets) - 1, db_len)
            if player_scan_start >= player_scan_end:
                return []

            existing_pindex_map = getattr(pr, "position_by_pindex", None)
            if is_mapping(existing_pindex_map):
                pindex_to_pos = existing_pindex_map
            else:
                pindex_to_pos = _resolve_pindex_to_pos(pr, ambiguous)

            if c_tid_off >= tag_len:
                tid_gap = c_tid_off - tag_len
                tid_alt = b"|".join(
                    re.escape(struct.pack("<I", tid)) for tid in sorted(club_team_ids)
                )
                gap_pat = (b".{%d}" % tid_gap) if tid_gap else b""
                scan_pat = re.compile(
                    re.escape(tag) + b"(?=" + gap_pat + b"(?:" + tid_alt + b"))",
                    re.DOTALL,
                )
                check_tid = False
            else:
                scan_pat = re.compile(re.escape(tag))
                check_tid = True

            max_off = max(c_sel_off, c_tid_off) + 4
            candidate_positions: list[int] = []
            seen_pos: set[int] = set()
            hits = 0
            for m in scan_pat.finditer(game_db, player_scan_start, player_scan_end):
                if (hits & 63) == 0 and (monotonic_fn() - t0) >= budget_sec:
                    break
                hits += 1
                tag_offset = m.start()
                if tag_offset + max_off > db_len or tag_offset + min(c_sel_off, c_tid_off) < 0:
                    continue
                if check_tid and u32_unpack(game_db, tag_offset + c_tid_off)[0] not in club_team_ids:
                    continue
                sel = u32_unpack(game_db, tag_offset + c_sel_off)[0]
                if sel == 0:
                    continue
                pos = pindex_to_pos.get(sel - 1)
                if pos is None or pos in ambiguous or pos in seen_pos:
                    continue
                off = offsets[pos]
                if (
                    off + team_off + 4 <= db_len
                    and u32_unpack(game_db, off + team_off)[0] in club_team_ids
                ):
                    continue
                seen_pos.add(pos)
                candidate_positions.append(pos)

            if not candidate_positions or (monotonic_fn() - t0) >= budget_sec:
                return []

            person_layout = find_layout(
                PersonBlockLayout, GAME_DB_SECTION, game_db_schema, save_info.build
            ).layout
            np = ctx.name_pools()
            decoder = build_player_decoder(
                layout, ci, np, clock, person_layout, contract_layout, save_info.file_name
            )
            last_pos = len(offsets) - 1
            decode_person_errors = _candidate_decode_errors()
            candidates: list[Any] = []
            skipped_corrupt_candidates = 0
            first_decode_exc: Exception | None = None
            for pos in candidate_positions:
                if (monotonic_fn() - t0) >= budget_sec:
                    break
                off = offsets[pos]
                try:
                    p_obj, _ = decoder.decode(
                        game_db,
                        off,
                        window_end(pr, pos, db_len),
                        is_last_record=(pos == last_pos),
                        next_record_ambiguous=(pos + 1) in ambiguous,
                        suspension_entries=(),
                    )
                except decode_person_errors as exc:
                    skipped_corrupt_candidates += 1
                    if first_decode_exc is None:
                        first_decode_exc = (
                            exc if isinstance(exc, Exception) else RuntimeError(str(exc))
                        )
                    continue
                candidates.append(p_obj)
            if skipped_corrupt_candidates > 0 and first_decode_exc is not None:
                record_fallback("agreed_incoming_deals_candidate", first_decode_exc)

        if not candidates:
            return []
        remaining_budget = max(0.05, budget_sec - (monotonic_fn() - t0))
        return extract_agreed_incoming_deals(
            candidates,
            club_uid,
            resolved_game_date,
            club_names=club_names,
            budget_sec=remaining_budget,
            record_fallback=record_fallback,
        )
    except Exception as exc:
        record_fallback("agreed_incoming_deals_fast", exc)
        return None


BENCHMARK_POS_GROUPS: tuple[str, ...] = ("GK", "DEF", "MID", "FWD")
BENCHMARK_ATTR_FIELDS: tuple[str, ...] = (
    "pace",
    "acceleration",
    "stamina",
    "passing",
    "finishing",
    "tackling",
    "decisions",
    "jumping_reach",
    "reflexes",
    "handling",
)
COMPACT_BENCHMARK_RECORD_STRUCT = struct.Struct("<BI10B")


def _resolve_pindex_to_pos(player_records: Any, ambiguous: Any) -> dict[int, int]:
    """Reuse `player_records.position_by_pindex` when available instead of rebuilding a 160k dict."""
    existing = getattr(player_records, "position_by_pindex", None)
    if isinstance(existing, dict):
        return existing
    return {
        pi: idx_pos
        for idx_pos, pi in enumerate(getattr(player_records, "pindexes", ()))
        if idx_pos not in ambiguous
    }


MIN_CROSS_LEAGUE_PRICED_PLAYERS = 30
_TRANSFER_VALUE_CAPPED_THRESHOLD = 300_000_000
COMPACT_CROSS_LEAGUE_RECORD_STRUCT = struct.Struct("<BIIB")

_FIRST_TEAM_TYPE_TOKENS = frozenset({"first_team", "senior", "first"})

_TEAM_TYPE_NAME_TO_CODE: dict[str, int] = {
    "first_team": 0,
    "senior": 0,
    "first": 0,
    "reserves": 1,
    "b_team": 3,
    "u23": 9,
    "u21": 10,
    "u19": 11,
    "u18": 12,
    "c_team": 13,
    "amateur": 14,
    "team_ii": 15,
    "team_2": 16,
    "team_iii": 17,
    "u20": 18,
}


def extract_team_type_code(raw_team_type: Any) -> int | None:
    """Canonical TeamType code extractor for fmsave CodedValue, IntEnum, int, or name.

    Reads real `fmsave.models.common.CodedValue` fields (`.raw`, `.label`, `.label_text`)
    before checking plain `int`/`IntEnum` and string/enum names. Rejects booleans and
    negative integers (such as `TeamType.UNKNOWN == -1`) while preserving `0`
    (`TeamType.FIRST_TEAM`).
    """
    if raw_team_type is None or isinstance(raw_team_type, bool):
        return None
    if isinstance(raw_team_type, int):
        return int(raw_team_type) if raw_team_type >= 0 else None

    raw_attr = getattr(raw_team_type, "raw", None)
    if isinstance(raw_attr, int) and not isinstance(raw_attr, bool):
        return int(raw_attr) if raw_attr >= 0 else None

    label_attr = getattr(raw_team_type, "label", None)
    if isinstance(label_attr, int) and not isinstance(label_attr, bool):
        return int(label_attr) if label_attr >= 0 else None

    label_text = getattr(raw_team_type, "label_text", None)
    if isinstance(label_text, str):
        token = label_text.strip().lower()
        if token in _TEAM_TYPE_NAME_TO_CODE:
            return _TEAM_TYPE_NAME_TO_CODE[token]

    label_name = getattr(label_attr, "name", None) if label_attr is not None else None
    if isinstance(label_name, str):
        token = label_name.strip().lower()
        if token in _TEAM_TYPE_NAME_TO_CODE:
            return _TEAM_TYPE_NAME_TO_CODE[token]

    raw_name = getattr(raw_team_type, "name", None)
    if isinstance(raw_name, str):
        token = raw_name.strip().lower()
        if token in _TEAM_TYPE_NAME_TO_CODE:
            return _TEAM_TYPE_NAME_TO_CODE[token]

    if isinstance(raw_team_type, str):
        token = raw_team_type.strip().lower()
        if token in _TEAM_TYPE_NAME_TO_CODE:
            return _TEAM_TYPE_NAME_TO_CODE[token]

    return None


_extract_team_type_int = extract_team_type_code


def _classify_team_is_first_team(team: Any, idx_t: int = 0) -> bool:
    """Classify whether a Club.teams entry is a First Team, prioritizing team.team_type."""
    raw_type = getattr(team, "team_type", None)
    if raw_type is not None:
        label_obj = getattr(raw_type, "label", None)
        label_text = getattr(raw_type, "label_text", None)
        token_raw: Any = None
        if isinstance(label_text, str) and label_text.strip():
            token_raw = label_text
        elif label_obj is not None and isinstance(getattr(label_obj, "name", None), str):
            token_raw = getattr(label_obj, "name", None)
        elif isinstance(getattr(raw_type, "name", None), str):
            token_raw = getattr(raw_type, "name", None)
        elif isinstance(raw_type, str):
            token_raw = raw_type
        token = str(token_raw or "").strip().lower()
        is_explicit_unknown = token == "unknown" or (
            isinstance(label_obj, int) and not isinstance(label_obj, bool) and int(label_obj) < 0
        )
        if not is_explicit_unknown:
            if token:
                return token in _FIRST_TEAM_TYPE_TOKENS
            code = extract_team_type_code(raw_type)
            if code is not None:
                return code == 0
    t_is_affiliate = getattr(team, "is_affiliate", None)
    if t_is_affiliate is True:
        return False
    t_slot = _to_int(getattr(team, "slot", None), None)
    if t_slot is not None:
        return t_slot == 0
    is_first = getattr(team, "is_first_team", None)
    if isinstance(is_first, bool):
        return is_first
    return idx_t == 0


def _median_float(values: list[float]) -> float:
    if not values:
        return 0.0
    s = sorted(values)
    n = len(s)
    mid = n // 2
    if n % 2 == 1:
        return float(s[mid])
    return float(s[mid - 1] + s[mid]) / 2.0


def build_cross_league_value_index(
    records: list[tuple[int, str, str, bool, str, int, int, int]],
    *,
    min_priced_players: int = MIN_CROSS_LEAGUE_PRICED_PLAYERS,
    managed_competition_id: int | None = None,
) -> dict[str, Any] | None:
    """Aggregate cross-league transfer value ratios from strictly visible 1-20 attribute tiers.

    Each record is:
    `(comp_id, comp_name, nation_name, is_managed, pos_group, transfer_value, weekly_wage, attr_tier)`.
    ZERO raw CA, raw PA, or hidden attributes are ever read or emitted.
    """
    if not records:
        return None

    # Save-wide peer median transfer value per (pos_group, attr_tier) and per pos_group fallback
    tier_values: dict[tuple[str, int], list[float]] = {}
    group_values: dict[str, list[float]] = {}
    for _cid, _cname, _nname, _is_m, pos_group, tv, _wage, tier in records:
        if tv <= 0:
            continue
        tier_values.setdefault((pos_group, tier), []).append(float(tv))
        group_values.setdefault(pos_group, []).append(float(tv))

    group_medians: dict[str, float] = {
        g: _median_float(vals) for g, vals in group_values.items() if vals
    }
    tier_medians: dict[tuple[str, int], float] = {
        k: _median_float(vals) for k, vals in tier_values.items() if len(vals) >= 3
    }

    # Group player ratios by competition
    by_comp: dict[int, dict[str, Any]] = {}
    for cid, cname, nname, is_managed, pos_group, tv, wage, tier in records:
        if tv <= 0:
            continue
        peer_median = tier_medians.get((pos_group, tier)) or group_medians.get(pos_group) or 0.0
        if peer_median <= 0:
            continue
        ratio = float(tv) / peer_median
        bucket = by_comp.get(cid)
        if bucket is None:
            bucket = {
                "competitionId": cid,
                "competitionName": cname,
                "nationName": nname,
                "isManagedLeague": bool(is_managed),
                "ratios": [],
                "values": [],
                "wages": [],
                "byPos": {},
            }
            by_comp[cid] = bucket
        elif is_managed:
            bucket["isManagedLeague"] = True
        bucket["ratios"].append(ratio)
        bucket["values"].append(float(tv))
        if wage > 0:
            bucket["wages"].append(float(wage))
        pos_bucket = bucket["byPos"].setdefault(pos_group, {"ratios": [], "values": [], "wages": []})
        pos_bucket["ratios"].append(ratio)
        pos_bucket["values"].append(float(tv))
        if wage > 0:
            pos_bucket["wages"].append(float(wage))

    leagues_out: list[dict[str, Any]] = []
    total_priced = 0
    resolved_managed_comp = managed_competition_id
    for cid, b in by_comp.items():
        count = len(b["ratios"])
        if count < min_priced_players:
            continue
        total_priced += count
        if b["isManagedLeague"] and resolved_managed_comp is None:
            resolved_managed_comp = cid
        by_pos_out: dict[str, dict[str, Any]] = {}
        for pg in BENCHMARK_POS_GROUPS:
            pb = b["byPos"].get(pg)
            if not pb or not pb["ratios"]:
                continue
            by_pos_out[pg] = {
                "pricedPlayers": len(pb["ratios"]),
                "medianValueRatio": round(_median_float(pb["ratios"]), 2),
                "medianTransferValue": int(round(_median_float(pb["values"]))),
                "medianWeeklyWage": int(round(_median_float(pb["wages"]))) if pb["wages"] else 0,
            }
        leagues_out.append({
            "competitionId": cid,
            "competitionName": b["competitionName"],
            "nationName": b["nationName"],
            "isManagedLeague": bool(b["isManagedLeague"]),
            "pricedPlayers": count,
            "medianValueRatio": round(_median_float(b["ratios"]), 2),
            "medianTransferValue": int(round(_median_float(b["values"]))),
            "medianWeeklyWage": int(round(_median_float(b["wages"]))) if b["wages"] else 0,
            "byPositionGroup": by_pos_out,
        })

    if not leagues_out:
        return None

    leagues_out.sort(
        key=lambda row: (
            row["medianValueRatio"],
            row["medianTransferValue"],
            row["competitionName"],
        )
    )
    return {
        "minPricedPlayers": min_priced_players,
        "totalQualifyingLeagues": len(leagues_out),
        "totalPricedPlayers": total_priced,
        "managedCompetitionId": resolved_managed_comp,
        "leagues": leagues_out,
    }


def resolve_club_competitions_from_tables(
    tables: Any,
    *,
    comp_name_by_id: dict[int, str] | None = None,
    continental_comp_ids: frozenset[int] | set[int] | tuple[int, ...] | None = None,
) -> dict[int, tuple[int, str]]:
    """Resolve `club_uid -> (competition_id, competition_name)` from domestic division-shaped tables.

    Follows `fmsave` 0.24.0 `LeagueTable` division-shape rules (`fmsave/models/league_tables.py`):
    excludes continental competitions, small (< 8 club) cup groups / 1-club fragments,
    tables whose `rounds_per_venue` disagrees with `club_count - 1`, and multi-group cup
    competitions where one `competition_id` names multiple disjoint group tables.
    """
    if not tables:
        return {}
    if continental_comp_ids is None:
        continental_comp_ids = CONTINENTAL_COMPETITION_DB_IDS
    comp_map = comp_name_by_id or {}
    parsed_tables: list[tuple[int, str, int, int, int, set[int], list[tuple[int, int]]]] = []
    club_sets_by_comp: dict[int, list[set[int]]] = {}

    for lt in tables:
        if lt is None:
            continue
        comp_id = _to_int(getattr(lt, "competition_id", None), None)
        if comp_id is None:
            continue
        rows = getattr(lt, "rows", None) or ()
        n_rows = _to_int(getattr(lt, "club_count", None), None) or len(rows)
        if n_rows < 8 or not rows:
            continue
        comp_name = (
            getattr(lt, "competition_name", None)
            or comp_map.get(comp_id)
            or f"League {comp_id}"
        )
        if is_continental_competition(
            comp_id,
            comp_name,
            continental_comp_ids=continental_comp_ids,
        ):
            continue
        rounds_vals = [
            int(getattr(r, "rounds_per_venue"))
            for r in rows
            if isinstance(getattr(r, "rounds_per_venue", None), int)
            and not isinstance(getattr(r, "rounds_per_venue", None), bool)
        ]
        if rounds_vals and not any(rv == n_rows - 1 for rv in rounds_vals):
            continue

        row_entries: list[tuple[int, int]] = []
        club_uids: set[int] = set()
        for r in rows:
            t_slot = getattr(r, "team_slot", None)
            if t_slot not in (None, 0):
                continue
            r_cuid = _to_int(getattr(r, "club_uid", None), None)
            if r_cuid is None or r_cuid <= 0:
                continue
            played = _to_int(getattr(r, "played", 0), 0) or 0
            club_uids.add(r_cuid)
            row_entries.append((r_cuid, played))
        if not club_uids:
            continue
        is_standard_div_size = 1 if (10 <= n_rows <= 26) else 0
        has_exact_rounds = 1 if (rounds_vals and any(rv == n_rows - 1 for rv in rounds_vals)) else 0
        parsed_tables.append(
            (comp_id, str(comp_name), is_standard_div_size, has_exact_rounds, n_rows, club_uids, row_entries)
        )
        club_sets_by_comp.setdefault(comp_id, []).append(club_uids)

    # Identify cup group stages: one competition_id naming multiple disjoint group tables.
    multi_group_cup_comp_ids: set[int] = set()
    for cid, csets in club_sets_by_comp.items():
        if len(csets) < 2:
            continue
        has_disjoint_pair = False
        for i in range(len(csets)):
            for j in range(i + 1, len(csets)):
                if not (csets[i] & csets[j]):
                    has_disjoint_pair = True
                    break
            if has_disjoint_pair:
                break
        if has_disjoint_pair:
            multi_group_cup_comp_ids.add(cid)

    best_by_club: dict[int, tuple[tuple[int, int, int, int], int, str]] = {}
    for comp_id, comp_name, is_std_size, has_exact_rounds, n_rows, _csets, row_entries in parsed_tables:
        if comp_id in multi_group_cup_comp_ids:
            continue
        for r_cuid, played in row_entries:
            rank = (has_exact_rounds, is_std_size, n_rows, played)
            prev = best_by_club.get(r_cuid)
            if prev is None or rank > prev[0]:
                best_by_club[r_cuid] = (rank, comp_id, comp_name)

    return {cuid: (cid, cname) for cuid, (_rank, cid, cname) in best_by_club.items()}


def build_cross_league_value_index_from_compact(
    compact_by_club: dict[int, bytearray],
    club_comp_by_uid: dict[int, tuple[int, str]],
    *,
    club_nation_by_uid: dict[int, int] | None = None,
    comp_name_by_id: dict[int, str] | None = None,
    nation_lookup: dict[int, str] | None = None,
    managed_competition_id: int | None = None,
    min_priced_players: int = MIN_CROSS_LEAGUE_PRICED_PLAYERS,
) -> dict[str, Any] | None:
    """Join Stage 3 compact per-club priced first-team records with Stage 4 league-table
    competition mappings and build the cross-league Bargain Markets value index.

    Strictly visible fields only (position group, transfer value, weekly wage, 1-20 attribute tier).
    ZERO raw CA, raw PA, or hidden attributes are ever read or emitted.
    """
    if not compact_by_club or not club_comp_by_uid:
        return None
    nations = nation_lookup or {}
    comp_names = comp_name_by_id or {}
    club_nations = club_nation_by_uid or {}
    iter_unpack = COMPACT_CROSS_LEAGUE_RECORD_STRUCT.iter_unpack
    pos_groups = BENCHMARK_POS_GROUPS
    n_pos_groups = len(pos_groups)

    records: list[tuple[int, str, str, bool, str, int, int, int]] = []
    for c_uid, raw_buf in compact_by_club.items():
        comp_meta = club_comp_by_uid.get(c_uid)
        if comp_meta is None or not raw_buf:
            continue
        cid, resolved_cname = comp_meta
        cname = comp_names.get(cid) or resolved_cname or f"League {cid}"
        c_nid = club_nations.get(c_uid)
        nname = nations.get(c_nid, "") if c_nid is not None else ""
        is_managed_div = managed_competition_id is not None and cid == managed_competition_id
        for grp_idx, tv, wage, attr_tier in iter_unpack(raw_buf):
            pos_grp = pos_groups[grp_idx] if grp_idx < n_pos_groups else "MID"
            records.append((cid, cname, nname, is_managed_div, pos_grp, int(tv), int(wage), int(attr_tier)))

    return build_cross_league_value_index(
        records,
        min_priced_players=min_priced_players,
        managed_competition_id=managed_competition_id,
    )


def extract_compact_club_benchmarks_fast(
    save: Any,
    *,
    pos_group_fn: Callable[[str], str],
    shared_contract_index: dict[str, Any] | None = None,
    budget_sec: float = 8.0,
    started_at: float | None = None,
    record_fallback: Callable[[str, Exception], None] = _noop_fallback,
    state: dict[str, Any] | None = None,
    managed_club_uid: int | None = None,
    comp_name_by_id: dict[int, str] | None = None,
    nation_lookup: dict[int, str] | None = None,
) -> dict[int, bytearray] | None:
    """Single-pass Stage 3 extractor building a compact per-club benchmark index while
    `game_db` is warm in memory. Stores 15 bytes per club player (`<BI10B`: position group
    code, weekly wage, and 10 clamped visible attributes) keyed by `club_uid`.
    When `state` is provided, also populates `state['cross_league_value_index']` using
    strictly validated transfer values (`transfer_value_state == 'ok'`) and visible 1-20
    attribute tiers across loaded competitions with >= 30 priced first-team players."""
    ctx = getattr(save, "_context", None)
    if ctx is None:
        return None
    t0 = started_at if started_at is not None else time.monotonic()
    try:
        from fmsave._layouts import ContractLayout, find_layout
        from fmsave._save import GAME_DB_SECTION
        from fmsave.models.common import round_attribute_for_display
        from fmsave.readers.player_scan import window_end

        save_info = ctx.info
        if save_info.game_date is None:
            return None
        game_db_schema = save_info.section_schemas.get(GAME_DB_SECTION)

        shared_wages: dict[int, int] | None = None
        if isinstance(shared_contract_index, dict) and not shared_contract_index.get("fast_sync"):
            raw_shared_wages = shared_contract_index.get("player_weekly_wages")
            if isinstance(raw_shared_wages, dict):
                shared_wages = raw_shared_wages

        with ctx.section(GAME_DB_SECTION) as game_db:
            ci = ctx.club_index()
            pr = ctx.player_records()
            layout = pr.layout
            offsets = pr.record_offsets
            if not offsets:
                return {}
            ambiguous = pr.ambiguous_positions
            pindexes = pr.pindexes

            # Map team_id -> fielding club_uid (matching fmsave build_player_decoder)
            team_to_club_uid: dict[int, int] = {}
            affiliate_map = getattr(ci, "affiliate_team_to_club", None) or {}
            for tid, entry in (getattr(ci, "team_to_club", None) or {}).items():
                fielding = affiliate_map.get(tid)
                if fielding is not None and fielding[0] is not None:
                    team_to_club_uid[tid] = int(fielding[0])
                elif entry and entry[0] is not None:
                    team_to_club_uid[tid] = int(entry[0])
            if not team_to_club_uid:
                return None

            # Optional cross-league bargain markets Stage 3 buffer (zero extra GAME_DB_SECTION
            # scans, zero SPAN_REGION overlap). Competition resolution is deferred to Stage 4
            # league tables because fmsave 0.24.0 Club objects carry no division_id field.
            collect_cross_league = isinstance(state, dict)
            tv_off = getattr(layout, "transfer_value_offset", None)
            tv_placeholder = getattr(layout, "transfer_value_placeholder", None)
            can_read_tv = (
                collect_cross_league
                and isinstance(tv_off, int)
                and tv_off >= 0
            )
            first_team_ids: set[int] = set()
            club_nation_by_uid: dict[int, int] = {}
            if can_read_tv:
                club_by_uid_map = getattr(ci, "club_by_uid", None) or {}
                for c_uid_raw, c_obj in club_by_uid_map.items():
                    c_uid_int = _to_int(c_uid_raw, None)
                    if c_uid_int is None:
                        continue
                    for idx_t, tm in enumerate(getattr(c_obj, "teams", None) or ()):
                        t_id = _to_int(getattr(tm, "team_id", None), None)
                        if t_id is not None and _classify_team_is_first_team(tm, idx_t):
                            first_team_ids.add(t_id)
                    c_nid = _to_int(
                        getattr(c_obj, "fa_nation_id", None)
                        or getattr(c_obj, "nation_id", None),
                        None,
                    )
                    if c_nid is not None:
                        club_nation_by_uid[c_uid_int] = c_nid
            cross_league_by_club: dict[int, bytearray] = {}
            pack_cross_league = COMPACT_CROSS_LEAGUE_RECORD_STRUCT.pack

            team_off = layout.team_id_offset
            ratings_off = layout.ratings_offset
            ratings_cnt = layout.ratings_count
            pos_codes = layout.position_codes
            attr_off = layout.attributes_offset
            attr_count = layout.attribute_count
            attr_order = layout.attribute_field_order
            left_foot = layout.left_foot_index
            right_foot = layout.right_foot_index

            non_foot_indices = [
                i for i in range(attr_count) if i != left_foot and i != right_foot
            ]
            field_to_raw_idx = {
                name: non_foot_indices[i]
                for i, name in enumerate(attr_order)
                if i < len(non_foot_indices)
            }
            a0, a1, a2, a3, a4, a5, a6, a7, a8, a9 = (
                attr_off + field_to_raw_idx[fname] for fname in BENCHMARK_ATTR_FIELDS
            )

            scale_table = tuple(
                max(1, min(20, int(round_attribute_for_display(v)))) for v in range(256)
            )
            group_to_idx = {g: i for i, g in enumerate(BENCHMARK_POS_GROUPS)}
            pos_code_group = tuple(
                group_to_idx.get(pos_group_fn(code), 2) for code in pos_codes
            )
            default_grp = group_to_idx.get(pos_group_fn("MC"), 2)

            use_bytes_find = isinstance(game_db, (bytes, bytearray))
            has_wage_scan = False
            c_sel_off: int | None = None
            c_tid_off: int | None = None
            c_wage_off: int | None = None
            c_win_start = -30
            c_win_end = 0
            c_tag_bytes = b""
            c_tag_len = 0
            c_tag_pat = None
            if shared_wages is None:
                contract_layout = find_layout(
                    ContractLayout, GAME_DB_SECTION, game_db_schema, save_info.build
                ).layout
                c_tag = getattr(contract_layout, "tag", b"")
                c_sel_off = getattr(contract_layout, "selector_offset", None)
                c_tid_off = getattr(contract_layout, "team_id_offset", None)
                c_wage_off = getattr(contract_layout, "wage_offset", None)
                c_win_start = int(getattr(contract_layout, "chain_window_start_offset", -30))
                c_win_end = int(getattr(contract_layout, "chain_window_end_offset", 0))
                has_wage_scan = (
                    isinstance(c_tag, (bytes, bytearray))
                    and len(c_tag) > 0
                    and isinstance(c_sel_off, int)
                    and isinstance(c_wage_off, int)
                )
                c_tag_bytes = bytes(c_tag) if has_wage_scan else b""
                c_tag_len = len(c_tag_bytes)
                c_tag_pat = re.compile(re.escape(c_tag_bytes)) if (has_wage_scan and not use_bytes_find) else None

            db_len = len(game_db)
            u32_unpack = struct.Struct("<I").unpack_from
            pack_rec = COMPACT_BENCHMARK_RECORD_STRUCT.pack
            shared_wages_get = shared_wages.get if shared_wages is not None else None
            per_club: dict[int, bytearray] = {}

            for pos, off in enumerate(offsets):
                if (pos & 511) == 0 and (time.monotonic() - t0) >= budget_sec:
                    return None
                if pos in ambiguous:
                    continue
                t_pos = off + team_off
                if t_pos + 4 > db_len:
                    continue
                team_id = u32_unpack(game_db, t_pos)[0]
                c_uid = team_to_club_uid.get(team_id)
                if c_uid is None:
                    continue

                # Primary natural position group (best rating >= 18, ties in array order)
                r_start = off + ratings_off
                r_end = r_start + ratings_cnt
                if r_end > db_len or off + attr_off + attr_count > db_len:
                    continue
                if ratings_cnt > 0:
                    ratings_slice = game_db[r_start:r_end] if use_bytes_find else bytes(game_db[r_start:r_end])
                    best_rating = max(ratings_slice)
                    grp_idx = (
                        pos_code_group[ratings_slice.index(best_rating)]
                        if best_rating > 17
                        else default_grp
                    )
                else:
                    grp_idx = default_grp

                # Weekly wage: O(1) lookup from shared_contract_index when available,
                # falling back to bounded per-player contract scan otherwise.
                if shared_wages_get is not None:
                    wage = shared_wages_get(pindexes[pos], 0)
                else:
                    wage = 0
                    if has_wage_scan:
                        assert c_sel_off is not None and c_wage_off is not None
                        target_sel = pindexes[pos] + 1
                        w_lo = off + c_win_start
                        if w_lo < 0:
                            w_lo = 0
                        w_hi = window_end(pr, pos, db_len) + c_win_end
                        if w_hi > db_len:
                            w_hi = db_len
                        fallback_wage = 0
                        matched_club_wage = 0
                        cur = game_db.find(c_tag_bytes, w_lo, w_hi) if use_bytes_find else -1
                        it = None if use_bytes_find else (c_tag_pat.finditer(game_db, w_lo, w_hi) if c_tag_pat is not None else iter(()))
                        while True:
                            if use_bytes_find:
                                if cur < 0:
                                    break
                                hit = cur
                                cur = game_db.find(c_tag_bytes, cur + c_tag_len, w_hi)
                            else:
                                mo = next(it, None)  # type: ignore[arg-type]
                                if mo is None:
                                    break
                                hit = mo.start()
                            sel_at = hit + c_sel_off
                            w_at = hit + c_wage_off
                            if (
                                sel_at >= 0
                                and w_at >= 0
                                and sel_at + 4 <= db_len
                                and w_at + 4 <= db_len
                                and u32_unpack(game_db, sel_at)[0] == target_sel
                            ):
                                w_raw = u32_unpack(game_db, w_at)[0]
                                if w_raw != 0xFFFFFFFF and w_raw > 0:
                                    if fallback_wage == 0:
                                        fallback_wage = w_raw
                                    if isinstance(c_tid_off, int) and hit + c_tid_off + 4 <= db_len:
                                        if team_to_club_uid.get(u32_unpack(game_db, hit + c_tid_off)[0]) == c_uid:
                                            matched_club_wage = w_raw
                                            break
                        wage = matched_club_wage or fallback_wage

                v0 = scale_table[game_db[off + a0]]
                v1 = scale_table[game_db[off + a1]]
                v2 = scale_table[game_db[off + a2]]
                v3 = scale_table[game_db[off + a3]]
                v4 = scale_table[game_db[off + a4]]
                v5 = scale_table[game_db[off + a5]]
                v6 = scale_table[game_db[off + a6]]
                v7 = scale_table[game_db[off + a7]]
                v8 = scale_table[game_db[off + a8]]
                v9 = scale_table[game_db[off + a9]]

                buf = per_club.get(c_uid)
                if buf is None:
                    buf = bytearray()
                    per_club[c_uid] = buf
                buf.extend(
                    pack_rec(
                        grp_idx,
                        wage,
                        v0,
                        v1,
                        v2,
                        v3,
                        v4,
                        v5,
                        v6,
                        v7,
                        v8,
                        v9,
                    )
                )

                if (
                    can_read_tv
                    and (not first_team_ids or team_id in first_team_ids)
                ):
                    tv_pos = off + tv_off
                    if tv_pos + 4 <= db_len:
                        raw_tv = u32_unpack(game_db, tv_pos)[0]
                        if (
                            0 < raw_tv < _TRANSFER_VALUE_CAPPED_THRESHOLD
                            and raw_tv != 0xFFFFFFFF
                            and (tv_placeholder is None or raw_tv != tv_placeholder)
                        ):
                            attr_tier = (v0 + v1 + v2 + v3 + v4 + v5 + v6 + v7 + v8 + v9 + 5) // 10
                            cl_buf = cross_league_by_club.get(c_uid)
                            if cl_buf is None:
                                cl_buf = bytearray()
                                cross_league_by_club[c_uid] = cl_buf
                            cl_buf.extend(
                                pack_cross_league(
                                    grp_idx,
                                    int(raw_tv),
                                    int(wage),
                                    attr_tier,
                                )
                            )

            if collect_cross_league and isinstance(state, dict):
                state["compact_cross_league_by_club"] = cross_league_by_club
                state["cross_league_club_nations"] = club_nation_by_uid

            return per_club
    except Exception as exc:
        record_fallback("compact_division_benchmarks", exc)
        return None


def build_shared_contract_index(
    game_db: bytes | memoryview,
    *,
    club_uid: int | None,
    club_team_ids: set[int],
    club_index: Any,
    player_records: Any,
    contract_layout: Any,
    staff_layout: Any | None,
    clock_date: date | None,
    state: dict[str, Any],
    fast_sync: bool = False,
    max_expiring_pre: int = 720,
    max_non_expiring_pre: int = 1440,
    max_staff_market_pre: int = 360,
    budget_sec: float = 3.0,
    monotonic_fn: Callable[[], float] = time.monotonic,
    started_at: float | None = None,
) -> dict[str, Any] | None:
    """Single-pass sync-mode-aware scan of `game_db` for `contract_layout.tag`.

    Collects:
      - `club_loan_tag_offsets`: club-team-id contract hits in the player record span
      - `staff_contract_offsets` & `staff_nc_offsets`: full-`game_db` club staff contract
        and no-contract role hits
      - (when `fast_sync=False`) bounded `market_expiring` and `market_non_expiring`
        candidates using existing tail-date validation and budget caps.

    Stores only compact integer offsets and bounded tuples (< 1 MiB) in
    `state["shared_contract_index"]` with zero references to `game_db`.
    """
    if clock_date is not None and hasattr(clock_date, "date") and callable(clock_date.date):
        clock_date = clock_date.date()
    club_team_ids = set(club_team_ids or ())
    tag_bytes = getattr(contract_layout, "tag", b"")
    c_sel_off = getattr(contract_layout, "selector_offset", None)
    c_tid_off = getattr(contract_layout, "team_id_offset", None)
    if c_tid_off is None and isinstance(c_sel_off, int):
        c_tid_off = c_sel_off + 4
    if (
        not isinstance(tag_bytes, (bytes, bytearray))
        or len(tag_bytes) == 0
        or not isinstance(c_sel_off, int)
        or not isinstance(c_tid_off, int)
        or (fast_sync and not club_team_ids)
    ):
        return None

    t0 = started_at if started_at is not None else monotonic_fn()
    db_len = len(game_db)
    u32_unpack = struct.Struct("<I").unpack_from
    tag = bytes(tag_bytes)
    tag_len = len(tag)
    record_offsets = getattr(player_records, "record_offsets", ()) or ()
    ambiguous = getattr(player_records, "ambiguous_positions", frozenset())
    c_win_start = int(getattr(contract_layout, "chain_window_start_offset", -30))
    if len(record_offsets) > 0:
        from fmsave.readers.player_scan import window_end

        player_scan_start = max(0, record_offsets[0] + c_win_start)
        player_scan_end = window_end(player_records, len(record_offsets) - 1, db_len)
    else:
        player_scan_start = 0
        player_scan_end = 0

    # Staff no-contract layout fields (optional if staff_layout unavailable)
    has_contract = (c_sel_off - tag_len) >= 0 and c_tid_off >= tag_len
    nc_sel_off = getattr(staff_layout, "no_contract_selector_offset", None) if staff_layout is not None else None
    nc_lead = getattr(staff_layout, "no_contract_lead", b"") if staff_layout is not None else b""
    nc_lead_bytes = bytes(nc_lead) if isinstance(nc_lead, (bytes, bytearray)) else b""
    nc_gap = (nc_sel_off - tag_len - len(nc_lead_bytes)) if isinstance(nc_sel_off, int) else -1
    has_nc = isinstance(nc_sel_off, int) and nc_gap >= 0
    has_staff_scan = staff_layout is not None and (has_contract or has_nc)
    nc_lead_off = tag_len + nc_gap
    nc_lead_len = len(nc_lead_bytes)

    club_loan_tag_offsets: list[int] = []
    staff_contract_offsets: list[int] = []
    staff_nc_offsets: list[int] = []
    staff_market_contract_offsets: list[int] = []
    market_expiring: dict[int, tuple[bool, int, int]] = {}
    market_non_expiring: dict[int, tuple[int, int]] = {}
    player_weekly_wages: dict[int, int] | None = None

    if fast_sync:
        # Fast Sync: targeted regex matching ONLY our club's team_ids — skips non-club tails.
        gap = c_sel_off - tag_len
        tid_alt = b"|".join(re.escape(struct.pack("<I", tid)) for tid in sorted(club_team_ids))
        tag_esc = re.escape(tag)
        contract_tail = (
            (b".{%d}" % gap if gap else b"") + b"....(?:" + tid_alt + b")"
            if has_contract
            else b""
        )
        nc_tail = (
            (b".{%d}" % nc_gap if nc_gap else b"")
            + re.escape(nc_lead_bytes)
            + b"....(?:"
            + tid_alt
            + b")"
            if has_nc
            else b""
        )
        combined_pat: re.Pattern[bytes] | None = None
        nc_tail_pat: re.Pattern[bytes] | None = None
        if has_contract and has_nc:
            combined_pat = re.compile(
                tag_esc + b"(?=(?P<c>" + contract_tail + b")|(?P<nc>" + nc_tail + b"))",
                re.DOTALL,
            )
            nc_tail_pat = re.compile(nc_tail, re.DOTALL)
        elif has_contract:
            combined_pat = re.compile(tag_esc + b"(?=" + contract_tail + b")", re.DOTALL)
        elif has_nc:
            combined_pat = re.compile(tag_esc + b"(?=" + nc_tail + b")", re.DOTALL)

        if combined_pat is not None:
            seen = 0
            for m in combined_pat.finditer(game_db):
                if (seen & 255) == 0 and (monotonic_fn() - t0) >= budget_sec:
                    break
                seen += 1
                tag_offset = m.start()
                if not has_contract or (has_nc and m.lastgroup == "nc"):
                    staff_nc_offsets.append(tag_offset)
                    continue
                if nc_tail_pat is not None and nc_tail_pat.match(game_db, tag_offset + tag_len) is not None:
                    staff_nc_offsets.append(tag_offset)
                staff_contract_offsets.append(tag_offset)
                if (
                    player_scan_start <= tag_offset < player_scan_end
                    and len(club_loan_tag_offsets) < 512
                ):
                    club_loan_tag_offsets.append(tag_offset)

        can_scan_market = False
    else:
        # Full Sync: ONE scan of game_db for contract_layout.tag feeding players, staff, benchmarks, and market.
        c_wage_off = getattr(contract_layout, "wage_offset", None)
        c_win_end = int(getattr(contract_layout, "chain_window_end_offset", 0))
        wage_scan_end = min(db_len, player_scan_end + max(0, c_win_end))
        can_scan_wages = isinstance(c_wage_off, int) and len(record_offsets) > 0
        tail_vals = tuple(
            getattr(contract_layout, k, None)
            for k in (
                "tail_base_offset",
                "tail_step_bytes",
                "tail_sentinel_byte_offset",
                "tail_sentinel_byte_value",
                "tail_sentinel_word_offset",
                "tail_sentinel_word_value",
                "tail_event_count_offset",
                "tail_end_offset",
            )
        )
        tail_max_ev = int(getattr(contract_layout, "tail_max_event_count", 0) or 0)
        can_scan_market = (
            isinstance(clock_date, date)
            and len(record_offsets) > 0
            and all(isinstance(v, int) for v in tail_vals)
        )
        cutoff_12m = (clock_date + timedelta(days=366)) if isinstance(clock_date, date) else None
        cutoff_6m = (clock_date + timedelta(days=186)) if isinstance(clock_date, date) else None
        ambiguous_pindexes = getattr(player_records, "ambiguous_pindexes", frozenset()) or frozenset()
        can_scan_staff_market = (
            has_staff_scan
            and isinstance(clock_date, date)
            and all(isinstance(v, int) for v in tail_vals)
        )
        pindex_to_pos = (
            _resolve_pindex_to_pos(player_records, ambiguous)
            if (can_scan_market or can_scan_wages or can_scan_staff_market)
            else {}
        )
        team_off = getattr(getattr(player_records, "layout", None), "team_id_offset", None)
        our_club_rep = _to_int(state.get("club_reputation"), None)
        if can_scan_market:
            reserve_team_ids, bigger_club_uids, league_pool_club_uids = _build_market_club_pools(
                club_index, club_uid, our_club_rep
            )
            team_to_club = getattr(club_index, "team_to_club", None) or {}
        else:
            reserve_team_ids = bigger_club_uids = league_pool_club_uids = set()
            team_to_club = getattr(club_index, "team_to_club", None) or {}

        team_to_club_uid: dict[int, int] = {}
        if can_scan_wages:
            affiliate_map = getattr(club_index, "affiliate_team_to_club", None) or {}
            for tid, entry in team_to_club.items():
                fielding_uid = _resolve_team_club_uid(affiliate_map.get(tid))
                if fielding_uid is not None:
                    team_to_club_uid[tid] = fielding_uid
                else:
                    entry_uid = _resolve_team_club_uid(entry)
                    if entry_uid is not None:
                        team_to_club_uid[tid] = entry_uid
            player_weekly_wages = {}
        player_wage_matched: set[int] = set()

        pat = re.compile(re.escape(tag))
        seen = 0
        market_budget_exhausted = False
        for mo in pat.finditer(game_db):
            if (seen & 255) == 0 and (monotonic_fn() - t0) >= budget_sec:
                market_budget_exhausted = True
            seen += 1
            tag_offset = mo.start()

            if has_nc and tag_offset + nc_sel_off + 8 <= db_len:
                if (
                    (nc_lead_len == 0 or game_db[tag_offset + nc_lead_off : tag_offset + nc_lead_off + nc_lead_len] == nc_lead_bytes)
                    and u32_unpack(game_db, tag_offset + nc_sel_off + 4)[0] in club_team_ids
                ):
                    staff_nc_offsets.append(tag_offset)

            tid_pos = tag_offset + c_tid_off
            if tid_pos < 0 or tid_pos + 4 > db_len:
                continue
            contract_team_id = u32_unpack(game_db, tid_pos)[0]

            # Record compact weekly wage per player before managed-club and market-cap guards
            # so Stage 3 benchmark extraction can read wages in O(1) without rescanning game_db.
            if (
                player_weekly_wages is not None
                and player_scan_start <= tag_offset < wage_scan_end
            ):
                assert isinstance(c_wage_off, int)
                w_sel_pos = tag_offset + c_sel_off
                w_val_pos = tag_offset + c_wage_off
                if (
                    w_sel_pos >= 0
                    and w_val_pos >= 0
                    and w_sel_pos + 4 <= db_len
                    and w_val_pos + 4 <= db_len
                ):
                    w_pindex = u32_unpack(game_db, w_sel_pos)[0] - 1
                    if w_pindex not in player_wage_matched:
                        w_pos = pindex_to_pos.get(w_pindex)
                        if w_pos is not None and w_pos not in ambiguous:
                            w_raw = u32_unpack(game_db, w_val_pos)[0]
                            if w_raw != 0xFFFFFFFF and w_raw > 0:
                                if w_pindex not in player_weekly_wages:
                                    player_weekly_wages[w_pindex] = int(w_raw)
                                if isinstance(team_off, int):
                                    rec_t_pos = record_offsets[w_pos] + team_off
                                    if rec_t_pos + 4 <= db_len:
                                        player_c_uid = team_to_club_uid.get(
                                            u32_unpack(game_db, rec_t_pos)[0]
                                        )
                                        if (
                                            player_c_uid is not None
                                            and team_to_club_uid.get(contract_team_id) == player_c_uid
                                        ):
                                            player_weekly_wages[w_pindex] = int(w_raw)
                                            player_wage_matched.add(w_pindex)

            if contract_team_id in club_team_ids:
                staff_contract_offsets.append(tag_offset)
                if (
                    player_scan_start <= tag_offset < player_scan_end
                    and len(club_loan_tag_offsets) < 512
                ):
                    club_loan_tag_offsets.append(tag_offset)
                continue

            if (
                can_scan_staff_market
                and not market_budget_exhausted
                and len(staff_market_contract_offsets) < max_staff_market_pre
            ):
                sm_sel_pos = tag_offset + c_sel_off
                if 0 <= sm_sel_pos and sm_sel_pos + 4 <= db_len:
                    sm_sel = u32_unpack(game_db, sm_sel_pos)[0]
                    if sm_sel > 0:
                        sm_pid = sm_sel - 1
                        if sm_pid not in pindex_to_pos and sm_pid not in ambiguous_pindexes:
                            sm_end_dt = _locate_contract_tail_end_date(
                                game_db,
                                tag_offset,
                                db_len,
                                tail_vals,
                                tail_max_ev,
                                u32_unpack,  # type: ignore[arg-type]
                            )
                            if (
                                sm_end_dt is not None
                                and clock_date is not None
                                and cutoff_6m is not None
                                and clock_date <= sm_end_dt <= cutoff_6m
                            ):
                                staff_market_contract_offsets.append(tag_offset)
                            continue

            if (
                not can_scan_market
                or market_budget_exhausted
                or tag_offset < player_scan_start
                or tag_offset >= player_scan_end
                or (
                    len(market_expiring) >= max_expiring_pre
                    and len(market_non_expiring) >= max_non_expiring_pre
                )
            ):
                continue
            sel_pos = tag_offset + c_sel_off
            if sel_pos < 0 or sel_pos + 4 > db_len:
                continue
            pindex = u32_unpack(game_db, sel_pos)[0] - 1
            pos_cand = pindex_to_pos.get(pindex)
            if pos_cand is None or pos_cand in ambiguous:
                continue
            rec_team_id = (
                u32_unpack(game_db, record_offsets[pos_cand] + team_off)[0]
                if isinstance(team_off, int)
                and record_offsets[pos_cand] + team_off + 4 <= db_len
                else None
            )
            if rec_team_id is not None and rec_team_id in club_team_ids:
                continue

            end_dt = _locate_contract_tail_end_date(
                game_db, tag_offset, db_len, tail_vals, tail_max_ev, u32_unpack  # type: ignore[arg-type]
            )
            if end_dt is None:
                continue
            wage_raw = 0
            if isinstance(c_wage_off, int):
                w_pos = tag_offset + c_wage_off
                if 0 <= w_pos and w_pos + 4 <= db_len:
                    wage_raw = u32_unpack(game_db, w_pos)[0]
                    if wage_raw == 0xFFFFFFFF:
                        wage_raw = 0

            assert clock_date is not None and cutoff_12m is not None
            if clock_date <= end_dt <= cutoff_12m:
                if len(market_expiring) < max_expiring_pre or pos_cand in market_expiring:
                    days_left = (end_dt - clock_date).days
                    months_left = max(1, min(12, (days_left + 29) // 30))
                    prev = market_expiring.get(pos_cand)
                    if prev is None or months_left < prev[1]:
                        market_expiring[pos_cand] = (False, months_left, int(wage_raw))
                    market_non_expiring.pop(pos_cand, None)
            elif (
                end_dt > cutoff_12m
                and pos_cand not in market_expiring
                and len(market_non_expiring) < max_non_expiring_pre
            ):
                is_reserve = (
                    (rec_team_id is not None and rec_team_id in reserve_team_ids)
                    or contract_team_id in reserve_team_ids
                )
                club_ref = team_to_club.get(contract_team_id)
                if club_ref is None and rec_team_id is not None:
                    club_ref = team_to_club.get(rec_team_id)
                ref_club_uid = _resolve_team_club_uid(club_ref)
                in_pool = ref_club_uid is not None and (
                    ref_club_uid in league_pool_club_uids or ref_club_uid in bigger_club_uids
                )
                pool_tier = 0 if is_reserve else (1 if in_pool else 2)
                cand_key = (pool_tier, int(wage_raw))
                prev_ne = market_non_expiring.get(pos_cand)
                if prev_ne is None or cand_key < prev_ne:
                    market_non_expiring[pos_cand] = cand_key

    result = {
        "club_uid": club_uid,
        "club_team_ids": frozenset(club_team_ids),
        "fast_sync": bool(fast_sync),
        "has_staff_scan": has_staff_scan,
        "has_market_scan": can_scan_market,
        "club_loan_tag_offsets": club_loan_tag_offsets,
        "staff_contract_offsets": staff_contract_offsets,
        "staff_nc_offsets": staff_nc_offsets,
        "staff_market_contract_offsets": staff_market_contract_offsets,
        "market_expiring": market_expiring,
        "market_non_expiring": market_non_expiring,
        "player_weekly_wages": player_weekly_wages,
    }
    state["shared_contract_index"] = result
    return result


def locate_club_suspensions_fast(
    game_db: bytes,
    player_records: Any,
    matching_positions: list[int],
    layout: Any,
) -> dict[int, tuple[Any, ...]]:
    """Scan suspensions ONLY inside our club's ~47 player byte windows instead of all 342 MB."""
    from fmsave._scan import decode_date
    from fmsave.models.suspensions import SuspensionScope
    from fmsave.readers.suspensions import (
        SuspensionEntry,
        _european_pattern,
        _parent_search,
        _suspension_search,
    )

    if not matching_positions:
        return {}

    search = _suspension_search(layout)
    offsets = player_records.record_offsets
    n_offsets = len(offsets)
    db_len = len(game_db)
    scope_for_code = search.scope_by_code.get
    unknown_scope = SuspensionScope.UNKNOWN
    owner_back = search.owner_back_offset
    entries_by_pos: dict[int, list[tuple[int, SuspensionEntry]]] = {}

    parent_pattern, core_signature = _parent_search(layout)
    prefix_bytes = len(layout.parent_prefix)
    header_bytes = prefix_bytes + 1
    euro_pattern = _european_pattern(layout) if layout.european_signature else None
    euro_prefix_len = len(layout.parent_prefix) + 1
    euro_entry_len = layout.entry_core_bytes + len(layout.null_suffix)

    for pos in matching_positions:
        win_start = max(0, offsets[pos] - owner_back)
        win_end = (
            offsets[pos + 1] - owner_back
            if pos + 1 < n_offsets
            else db_len
        )
        if win_end <= win_start:
            continue

        found: list[tuple[int, SuspensionEntry]] = []

        # 1. Standalone null-suffix entries inside this player's window
        cur = win_start + search.pattern_offset
        while cur < win_end:
            m = search.pattern.search(game_db, cur, win_end)
            if m is None:
                break
            entry_offset = m.start() - search.pattern_offset
            cur = m.start() + 1
            if entry_offset < win_start or entry_offset + search.fields_struct.size > win_end:
                continue
            field_values = search.fields_struct.unpack_from(game_db, entry_offset)
            scope_id = field_values[search.scope_id_index]
            if not search.scope_id_lower_bound < scope_id < search.scope_id_upper_bound:
                continue
            issued = decode_date(game_db, entry_offset + search.issued_date_offset)
            if issued is None:
                continue
            scope_code = field_values[search.scope_code_index]
            found.append((
                entry_offset,
                SuspensionEntry(
                    scope_for_code(scope_code, unknown_scope),
                    scope_code,
                    scope_id,
                    issued,
                    field_values[search.e7_index],
                ),
            ))

        # 2. Counted attached entries inside this player's window
        attached_offsets: set[int] = set()
        m_par = parent_pattern.search(game_db, win_start, win_end)
        while m_par is not None:
            parent_at = m_par.start()
            m_par = parent_pattern.search(game_db, parent_at + 1, win_end)
            cursor = parent_at + header_bytes
            count = game_db[parent_at + prefix_bytes]
            if not count:
                continue
            pending: list[tuple[int, SuspensionEntry]] = []
            ok = True
            for _ in range(count):
                if cursor + max(layout.entry_core_bytes, search.fields_struct.size) > win_end:
                    ok = False
                    break
                if any(game_db[cursor + off] != val for off, val in core_signature):
                    ok = False
                    break
                values = search.fields_struct.unpack_from(game_db, cursor)
                scope_id = values[search.scope_id_index]
                issued = decode_date(game_db, cursor + search.issued_date_offset)
                if issued is None or not search.scope_id_lower_bound < scope_id < search.scope_id_upper_bound:
                    ok = False
                    break
                suffix_at = cursor + layout.entry_core_bytes
                null_end = suffix_at + len(layout.null_suffix)
                linked = False
                if null_end <= win_end and game_db[suffix_at:null_end] == layout.null_suffix:
                    next_cursor = null_end
                elif (
                    cursor + layout.linked_entry_bytes <= win_end
                    and all(game_db[cursor + off] == val for off, val in layout.linked_signature)
                    and game_db[cursor + layout.linked_flag_offset] in layout.linked_flag_values
                    and decode_date(game_db, cursor + layout.linked_date_offset) is not None
                ):
                    next_cursor = cursor + layout.linked_entry_bytes
                    linked = True
                else:
                    ok = False
                    break
                if linked:
                    scope_code = values[search.scope_code_index]
                    pending.append((
                        cursor,
                        SuspensionEntry(
                            scope_for_code(scope_code, unknown_scope),
                            scope_code,
                            scope_id,
                            issued,
                            values[search.e7_index],
                        ),
                    ))
                cursor = next_cursor
            if ok and pending:
                for entry_off, entry in pending:
                    if entry_off not in attached_offsets:
                        attached_offsets.add(entry_off)
                        found.append((entry_off, entry))

        # 3. Singleton European entries inside this player's window
        if euro_pattern is not None:
            for m_eu in euro_pattern.finditer(game_db, win_start, win_end):
                entry_offset = m_eu.start() + euro_prefix_len
                if entry_offset + euro_entry_len > win_end:
                    continue
                issued = decode_date(game_db, entry_offset + search.issued_date_offset)
                if issued is None:
                    continue
                fields = search.fields_struct.unpack_from(game_db, entry_offset)
                found.append((
                    entry_offset,
                    SuspensionEntry(
                        SuspensionScope.EUROPE,
                        fields[search.scope_code_index],
                        None,
                        issued,
                        fields[search.e7_index],
                    ),
                ))

        if found:
            found.sort(key=lambda item: item[0])
            entries_by_pos[pos] = found

    return {
        pos: tuple(entry for _, entry in items)
        for pos, items in entries_by_pos.items()
    }


def extract_club_players_fast(
    save: Any,
    club_uid: int | None,
    state: dict[str, Any],
    *,
    resolve_club_team_ids: Callable[[Any, int | None], set[int]] = _default_resolve_club_team_ids,
    record_fallback: Callable[[str, Exception], None] = _noop_fallback,
) -> list[Any] | None:
    """Club-scoped direct player decoder: prefilters player_records by 4-byte stored team_id
    and decodes ONLY our ~47 managed club players (+ their suspensions & history selectors)
    instead of decoding 160,000+ global players. Caches the club-scoped Table in context so
    tactics/selections/mentoring resolve squad names in 0ms without triggering global players()."""
    ctx = getattr(save, "_context", None)
    if ctx is None or club_uid is None:
        return None
    try:
        from fmsave._layouts import (
            ContractLayout,
            PersonBlockLayout,
            SuspensionLayout,
            find_layout,
        )
        from fmsave._save import (
            GAME_DB_SECTION,
            HISTORY_SELECTORS_CACHE_KEY,
            OMITTED_HISTORY_SELECTORS_CACHE_KEY,
            PLAYERS_TABLE_CACHE_KEY,
        )
        from fmsave.models.players import Player
        from fmsave.readers.player_scan import window_end
        from fmsave.readers.players import build_player_decoder
        from fmsave.readers.season_history import find_history_layout, history_selector
        from fmsave.readers.suspensions import named_entries
        from fmsave.table import Table

        save_info = ctx.info
        clock = save_info.game_date
        if clock is None:
            return None
        game_db_schema = save_info.section_schemas.get(GAME_DB_SECTION)

        with ctx.section(GAME_DB_SECTION) as game_db:
            club_index = ctx.club_index()
            club_team_ids = resolve_club_team_ids(club_index, club_uid)
            state["club_team_ids"] = club_team_ids
            if not club_team_ids:
                return None

            player_records = ctx.player_records()
            name_pools = ctx.name_pools()
            layout = player_records.layout
            record_offsets = player_records.record_offsets
            ambiguous_positions = player_records.ambiguous_positions
            team_off = layout.team_id_offset
            u32_unpack = struct.Struct("<I").unpack_from

            matching_positions: list[int] = []
            for pos, off in enumerate(record_offsets):
                if pos in ambiguous_positions:
                    continue
                if u32_unpack(game_db, off + team_off)[0] in club_team_ids:
                    matching_positions.append(pos)

            if not matching_positions:
                return None

            person_layout = find_layout(
                PersonBlockLayout, GAME_DB_SECTION, game_db_schema, save_info.build
            ).layout
            contract_layout = find_layout(
                ContractLayout, GAME_DB_SECTION, game_db_schema, save_info.build
            ).layout
            decoder = build_player_decoder(
                layout,
                club_index,
                name_pools,
                clock,
                person_layout,
                contract_layout,
                save_info.file_name,
                has_individual_training=save_info.game == "FM27" and game_db_schema == 4000,
                has_verified_training_intensity=has_verified_training_intensity(save_info.build),
            )

            susp_layout = find_layout(
                SuspensionLayout, GAME_DB_SECTION, game_db_schema, save_info.build
            ).layout
            susp_by_pos = locate_club_suspensions_fast(
                game_db, player_records, matching_positions, susp_layout
            )
            if susp_by_pos and getattr(ctx, "competition_names", None):
                try:
                    save.competitions()
                    susp_by_pos = dict(
                        named_entries(susp_by_pos, ctx.competition_index().name_for)
                    )
                except Exception as exc:
                    record_fallback("players_suspension_names", exc)

            history_layout = find_history_layout(save_info.build)
            history_selectors: dict[int, int] = {}
            omitted_history_selectors: set[int] = set()
            game_db_length = len(game_db)
            last_position = len(record_offsets) - 1

            decode_person_errors = _candidate_decode_errors()

            decode_person_fn = decoder.decode_person
            try:
                dp_params = inspect.signature(decode_person_fn).parameters
                decode_person_takes_pindex_uid = (
                    "pindex" in dp_params and "uid" in dp_params
                ) or any(
                    param.kind is inspect.Parameter.VAR_KEYWORD
                    for param in dp_params.values()
                )
            except (TypeError, ValueError):
                decode_person_takes_pindex_uid = True

            # Capture omitted selectors from the small ambiguous_positions set
            for amb_pos in ambiguous_positions:
                rec_off = record_offsets[amb_pos]
                rec_end = window_end(player_records, amb_pos, game_db_length)
                amb_pindex = player_records.pindexes[amb_pos]
                amb_uid = player_records.uids[amb_pos]
                closing = decoder.closing_header(
                    game_db,
                    rec_off,
                    rec_end,
                    amb_pindex,
                    amb_uid,
                    is_last_record=amb_pos == last_position,
                    next_record_ambiguous=(amb_pos + 1) in ambiguous_positions,
                )
                try:
                    if decode_person_takes_pindex_uid:
                        decode_person_fn(
                            game_db,
                            rec_off,
                            rec_end,
                            closing,
                            pindex=amb_pindex,
                            uid=amb_uid,
                        )
                    else:
                        decode_person_fn(game_db, rec_off, rec_end, closing)
                except decode_person_errors:
                    continue
                omitted_history_selectors.add(
                    history_selector(
                        game_db,
                        decoder.person_decoder.last_block_start,
                        rec_off,
                        rec_end,
                        history_layout,
                    )
                )

            decoded_club_players: list[Player] = []
            for pos in matching_positions:
                rec_off = record_offsets[pos]
                rec_end = window_end(player_records, pos, game_db_length)
                susp_entries = susp_by_pos.get(pos, ())
                player, _contract = decoder.decode(
                    game_db,
                    rec_off,
                    rec_end,
                    is_last_record=pos == last_position,
                    next_record_ambiguous=(pos + 1) in ambiguous_positions,
                    suspension_entries=susp_entries,
                )
                history_selectors[player.uid] = history_selector(
                    game_db,
                    decoder.person_decoder.last_block_start,
                    rec_off,
                    rec_end,
                    history_layout,
                )
                decoded_club_players.append(player)

            raw_loans_out: list[Any] = []
            loans_out_pos_by_uid: dict[int, int] = {}
            try:
                tag_bytes = getattr(contract_layout, "tag", b"")
                c_tid_off = getattr(contract_layout, "team_id_offset", None)
                c_sel_off = getattr(contract_layout, "selector_offset", None)
                c_win_start = getattr(contract_layout, "chain_window_start_offset", -30)
                if (
                    isinstance(tag_bytes, (bytes, bytearray))
                    and len(tag_bytes) > 0
                    and isinstance(c_tid_off, int)
                    and isinstance(c_sel_off, int)
                    and len(record_offsets) > 0
                    and c_tid_off >= len(tag_bytes)
                ):
                    pindex_to_pos = _resolve_pindex_to_pos(player_records, ambiguous_positions)
                    club_pos_set = set(matching_positions)
                    scan_t0 = time.monotonic()
                    cand_positions: list[int] = []
                    seen_cand: set[int] = set()

                    # Build/reuse coalesced single-pass contract tag index in `state`
                    shared_idx = state.get("shared_contract_index")
                    use_fast_sync = bool(state.get("fast_sync", False))
                    if not (
                        isinstance(shared_idx, dict)
                        and shared_idx.get("club_uid") == club_uid
                        and shared_idx.get("club_team_ids") == frozenset(club_team_ids)
                    ):
                        staff_layout_for_scan = None
                        try:
                            from fmsave.readers.staff import find_staff_layouts

                            staff_layout_for_scan = find_staff_layouts(
                                save_info.section_schemas, save_info.build
                            ).staff
                        except Exception as exc:
                            record_fallback("shared_contract_staff_layout", exc)
                            staff_layout_for_scan = None
                        clock_date = (
                            clock.date() if hasattr(clock, "date") and callable(clock.date) else clock
                        )
                        shared_idx = build_shared_contract_index(
                            game_db,
                            club_uid=club_uid,
                            club_team_ids=club_team_ids,
                            club_index=club_index,
                            player_records=player_records,
                            contract_layout=contract_layout,
                            staff_layout=staff_layout_for_scan,
                            clock_date=clock_date if isinstance(clock_date, date) else None,
                            state=state,
                            fast_sync=use_fast_sync,
                        )

                    if isinstance(shared_idx, dict):
                        loan_offsets = shared_idx.get("club_loan_tag_offsets") or ()
                        for chain_tag_off in loan_offsets:
                            if len(cand_positions) >= 120:
                                break
                            sel_pos = chain_tag_off + c_sel_off
                            if sel_pos < 0 or sel_pos + 4 > game_db_length:
                                continue
                            pindex = u32_unpack(game_db, sel_pos)[0] - 1
                            pos_cand = pindex_to_pos.get(pindex)
                            if (
                                pos_cand is None
                                or pos_cand in ambiguous_positions
                                or pos_cand in club_pos_set
                                or pos_cand in seen_cand
                            ):
                                continue
                            if u32_unpack(game_db, record_offsets[pos_cand] + team_off)[0] in club_team_ids:
                                continue
                            seen_cand.add(pos_cand)
                            cand_positions.append(pos_cand)

                    skipped_corrupt_loans = 0
                    first_loan_decode_exc: Exception | None = None
                    for pos_cand in cand_positions:
                        if len(raw_loans_out) >= 40 or (time.monotonic() - scan_t0) >= 2.5:
                            break
                        rec_off_c = record_offsets[pos_cand]
                        rec_end_c = window_end(player_records, pos_cand, game_db_length)
                        try:
                            p_lo, _c_lo = decoder.decode(
                                game_db,
                                rec_off_c,
                                rec_end_c,
                                is_last_record=(pos_cand == last_position),
                                next_record_ambiguous=((pos_cand + 1) in ambiguous_positions),
                                suspension_entries=(),
                            )
                        except decode_person_errors as exc:
                            skipped_corrupt_loans += 1
                            if first_loan_decode_exc is None:
                                first_loan_decode_exc = (
                                    exc
                                    if isinstance(exc, Exception)
                                    else RuntimeError(str(exc))
                                )
                            continue
                        if (
                            bool(getattr(p_lo, "on_loan", False))
                            and _to_int(getattr(p_lo, "loan_parent_club_uid", None), None) == club_uid
                            and _to_int(getattr(p_lo, "club_uid", None), None) != club_uid
                        ):
                            lo_uid_val = _to_int(getattr(p_lo, "uid", None), None)
                            if lo_uid_val is not None:
                                raw_loans_out.append(p_lo)
                                loans_out_pos_by_uid[lo_uid_val] = pos_cand
                                history_selectors[lo_uid_val] = history_selector(
                                    game_db,
                                    decoder.person_decoder.last_block_start,
                                    rec_off_c,
                                    rec_end_c,
                                    history_layout,
                                )
                    if skipped_corrupt_loans > 0 and first_loan_decode_exc is not None:
                        record_fallback("players_loans_out_candidate", first_loan_decode_exc)
            except Exception as exc:
                record_fallback("players_loans_out", exc)
                raw_loans_out = []
                loans_out_pos_by_uid = {}

            state["raw_loans_out"] = raw_loans_out
            state["loans_out_pos_by_uid"] = loans_out_pos_by_uid

            # Seed context caches so tactics(), selections(), mentoring(), and season_history
            # resolve our squad immediately without triggering a 160k global players() decode.
            cache = getattr(ctx, "_cache", None)
            if isinstance(cache, dict):
                cache[PLAYERS_TABLE_CACHE_KEY] = Table(tuple(decoded_club_players), Player)
                cache[HISTORY_SELECTORS_CACHE_KEY] = history_selectors
                cache[OMITTED_HISTORY_SELECTORS_CACHE_KEY] = frozenset(omitted_history_selectors)

            return decoded_club_players
    except Exception as exc:
        record_fallback("players", exc)
        return None


def extract_manager_shortlist_fast(
    save: Any,
    club_uid: int | None,
    game_date: Any,
    state: dict[str, Any],
    *,
    squad_uids: set[int],
    nation_lookup: dict[int, str],
    scan_shortlist_entries: Callable[[bytes, Any], list[tuple[int, Any]]],
    build_shortlist_target: Callable[[Any, Any, dict[int, str], Any], dict[str, Any] | None],
    resolve_club_team_ids: Callable[[Any, int | None], set[int]] = _default_resolve_club_team_ids,
    record_warning: Callable[[str], None] = _noop_warning,
) -> list[dict[str, Any]]:
    """Extract strictly the human manager's own in-game Shortlist from `humans` via O(1)
    `player_records` offset decoding (zero 160k-player database scan, zero raw CA/PA)."""
    ctx = getattr(save, "_context", None)
    if ctx is None:
        return []
    try:
        from fmsave._layouts import ContractLayout, PersonBlockLayout, find_layout
        from fmsave._save import GAME_DB_SECTION
        from fmsave.readers._common import HUMANS_SECTION
        from fmsave.readers.player_scan import window_end
        from fmsave.readers.players import build_player_decoder

        with ctx.section(HUMANS_SECTION) as raw_humans:
            if len(raw_humans) <= 0 or len(raw_humans) > 24 * 1024 * 1024:
                return []
            hb = bytes(raw_humans)

        save_info = ctx.info
        clock = game_date or save_info.game_date
        if clock is None:
            return []

        game_db_schema = save_info.section_schemas.get(GAME_DB_SECTION)
        with ctx.section(GAME_DB_SECTION) as game_db:
            ci = ctx.club_index()
            pr = ctx.player_records()
            np = ctx.name_pools()
            shortlist_entries = scan_shortlist_entries(hb, pr.position_by_pindex)
            if not shortlist_entries:
                return []

            person_layout = find_layout(
                PersonBlockLayout, GAME_DB_SECTION, game_db_schema, save_info.build
            ).layout
            contract_layout = find_layout(
                ContractLayout, GAME_DB_SECTION, game_db_schema, save_info.build
            ).layout
            decoder = build_player_decoder(
                pr.layout, ci, np, clock, person_layout, contract_layout, save_info.file_name
            )
            offsets = pr.record_offsets
            ambiguous = pr.ambiguous_positions
            db_len = len(game_db)
            last_pos = len(offsets) - 1
            club_team_ids = state.get("club_team_ids") or resolve_club_team_ids(ci, club_uid)

            results: list[dict[str, Any]] = []
            seen_uids: set[int] = set()
            club_by_uid = getattr(ci, "club_by_uid", None) or {}
            if state.get("club_index_refs") is None and hasattr(ci, "team_to_club"):
                state["club_index_refs"] = (ci.team_to_club, club_by_uid)
            pindexes = getattr(pr, "pindexes", None)
            target_pindex_map = state.setdefault("target_pindex_map", {})
            target_league_by_uid = state.setdefault("target_league_by_uid", {})

            for sel, entry_dt in shortlist_entries:
                pos = pr.position_by_pindex.get(sel - 1)
                if pos is None or pos in ambiguous:
                    continue
                off = offsets[pos]
                rec_end = window_end(pr, pos, db_len)
                try:
                    p_obj, _ = decoder.decode(
                        game_db,
                        off,
                        rec_end,
                        is_last_record=(pos == last_pos),
                        next_record_ambiguous=(pos + 1) in ambiguous,
                        suspension_entries=(),
                    )
                except (ValueError, TypeError, IndexError, struct.error):
                    continue

                p_uid = _to_int(getattr(p_obj, "uid", None), 0) or 0
                if p_uid in seen_uids or p_uid in squad_uids:
                    continue
                p_club_uid = getattr(p_obj, "club_uid", None)
                if club_uid is not None and p_club_uid == club_uid:
                    continue
                p_team_id = getattr(p_obj, "team_id", None)
                if p_team_id is not None and p_team_id in club_team_ids:
                    continue

                cand = build_shortlist_target(p_obj, clock, nation_lookup, entry_dt)
                if cand is not None:
                    _enrich_target_from_club_index(
                        cand, p_obj, club_by_uid, nation_lookup, managed_club_uid=club_uid
                    )
                    pidx = (
                        int(pindexes[pos])
                        if pindexes is not None and pos < len(pindexes)
                        else int(sel - 1)
                    )
                    target_pindex_map[pidx] = _build_target_season_player(p_obj, p_uid)
                    league_key = _resolve_target_league_key(p_obj, club_by_uid)
                    if league_key is not None:
                        target_league_by_uid[p_uid] = league_key
                    seen_uids.add(p_uid)
                    results.append(cand)

            return results
    except Exception as exc:
        record_warning(f"shortlist_extract: {type(exc).__name__}")
        return []


def _decode_fm_game_date(buf: Any, offset: int, buf_len: int) -> date | None:
    """Decode a 4-byte FM packed game date (u16 day_of_year + u16 year) without private imports."""
    if offset < 0 or offset + 4 > buf_len:
        return None
    packed, year = struct.unpack_from("<HH", buf, offset)
    day_of_year = packed & 0x1FF
    if year < 1900 or year > 2200:
        return None
    max_day = 366 if calendar.isleap(year) else 365
    if day_of_year < 1 or day_of_year > max_day:
        return None
    return date(year, 1, 1) + timedelta(days=day_of_year - 1)


def _locate_contract_tail_end_date(
    game_db: Any,
    chain_tag_off: int,
    db_len: int,
    tail_vals: tuple[int, int, int, int, int, int, int, int],
    tail_max_event_count: int,
    u32_unpack: Callable[[Any, int], tuple[int, ...]],
) -> date | None:
    """Locate a contract chain record's tail block and decode its contract end date."""
    (
        tail_base_offset,
        tail_step_bytes,
        sentinel_byte_off,
        sentinel_byte_val,
        sentinel_word_off,
        sentinel_word_val,
        event_count_off,
        end_off,
    ) = tail_vals
    for event_count in range(tail_max_event_count + 1):
        tail_off = chain_tag_off - tail_base_offset - tail_step_bytes * event_count
        if tail_off < 0:
            break
        sb_pos = tail_off + sentinel_byte_off
        sw_pos = tail_off + sentinel_word_off
        ev_pos = tail_off + event_count_off
        end_pos = tail_off + end_off
        if (
            sb_pos < 0
            or sw_pos < 0
            or ev_pos < 0
            or end_pos < 0
            or sb_pos >= db_len
            or sw_pos + 4 > db_len
            or ev_pos >= db_len
            or end_pos + 4 > db_len
        ):
            continue
        if (
            game_db[sb_pos] == sentinel_byte_val
            and u32_unpack(game_db, sw_pos)[0] == sentinel_word_val
            and game_db[ev_pos] == event_count
        ):
            return _decode_fm_game_date(game_db, end_pos, db_len)
    return None


MARKET_COHORT_EXPIRING = "expiring"
MARKET_COHORT_RELEASE_CLAUSE = "release_clause"
MARKET_COHORT_SURPLUS_POOL = "surplus_pool"
MARKET_COHORT_ORDER: tuple[str, str, str] = (
    MARKET_COHORT_EXPIRING,
    MARKET_COHORT_RELEASE_CLAUSE,
    MARKET_COHORT_SURPLUS_POOL,
)

_SURPLUS_PLAYING_TIME_TOKENS: tuple[str, ...] = (
    "surplus",
    "fringe",
    "emergency",
    "not needed",
    "reserve",
    "backup",
    "squad player",
    "breakthrough",
    "impact sub",
    "youngster",
    "future prospect",
)


def _wage_affordability_tier(wage_pw: int, club_wage_cap_pw: int, *, is_free_agent: bool = False) -> int:
    if is_free_agent or wage_pw <= 0:
        return 0
    if club_wage_cap_pw > 0:
        if wage_pw <= club_wage_cap_pw:
            return 0
        if wage_pw <= int(club_wage_cap_pw * 1.35):
            return 1
        return 2
    return 0


def _market_candidate_priority_key(
    is_free_agent: bool,
    months_left: int,
    wage_pw: int,
    club_wage_cap_pw: int,
) -> tuple[int, int, int, int]:
    """Rank expiring-contract & free-agent candidates by club-relative wage affordability
    and expiry urgency (lower tuple = higher priority)."""
    affordability_tier = _wage_affordability_tier(
        wage_pw, club_wage_cap_pw, is_free_agent=is_free_agent
    )
    if is_free_agent:
        urgency_tier = 0
    elif months_left <= 6:
        urgency_tier = 1
    else:
        urgency_tier = 2

    return (affordability_tier, urgency_tier, max(0, months_left), max(0, wage_pw))


def _extract_min_release_clause(target_dict: dict[str, Any]) -> int | None:
    """Return the lowest positive release clause amount from a sanitized target dict, if any."""
    details = target_dict.get("contractDetails")
    if not isinstance(details, dict):
        return None
    clauses = details.get("releaseClauses")
    if not isinstance(clauses, list):
        return None
    best: int | None = None
    for clause in clauses:
        if not isinstance(clause, dict):
            continue
        amt = _to_int(clause.get("amount"), None)
        if amt is not None and amt > 0 and (best is None or amt < best):
            best = amt
    return best


def _is_surplus_or_league_pool_player(
    player_obj: Any,
    target_dict: dict[str, Any],
    *,
    club_wage_cap_pw: int = 0,
    reserve_team_ids: set[int] | None = None,
    bigger_club_uids: set[int] | None = None,
    league_pool_club_uids: set[int] | None = None,
) -> bool:
    """Return True when a contracted external player qualifies for the Surplus / League Pool cohort."""
    for flag_name in (
        "transfer_listed",
        "is_transfer_listed",
        "loan_listed",
        "is_loan_listed",
        "is_reserve",
        "is_surplus",
        "in_league_pool",
    ):
        if bool(getattr(player_obj, flag_name, False)):
            return True

    raw_status = getattr(player_obj, "transfer_status", None)
    if raw_status is not None:
        status_txt = str(raw_status).lower()
        if any(tok in status_txt for tok in ("listed", "surplus", "loan", "available")):
            return True

    details = target_dict.get("contractDetails")
    playing_time_parts: list[str] = []
    if isinstance(details, dict) and details.get("agreedPlayingTime"):
        playing_time_parts.append(str(details["agreedPlayingTime"]).lower())
    contract_obj = getattr(player_obj, "contract", None)
    for raw_pt in (
        getattr(contract_obj, "squad_status", None) if contract_obj is not None else None,
        getattr(contract_obj, "playing_time", None) if contract_obj is not None else None,
        getattr(player_obj, "squad_status", None),
    ):
        if raw_pt is not None:
            playing_time_parts.append(str(raw_pt).lower())
    if any(
        tok in pt_text
        for pt_text in playing_time_parts
        for tok in _SURPLUS_PLAYING_TIME_TOKENS
    ):
        return True

    p_team_id = _to_int(getattr(player_obj, "team_id", None), None)
    if reserve_team_ids and p_team_id is not None and p_team_id in reserve_team_ids:
        return True

    p_club_uid = _to_int(getattr(player_obj, "club_uid", None), None)
    wage_pw = _to_int(target_dict.get("currentWagePw"), 0) or 0
    within_wage_reach = club_wage_cap_pw <= 0 or wage_pw <= int(club_wage_cap_pw * 1.35)
    if within_wage_reach and p_club_uid is not None:
        if league_pool_club_uids and p_club_uid in league_pool_club_uids:
            return True
        if bigger_club_uids and p_club_uid in bigger_club_uids:
            return True
    return False


def classify_market_scan_cohort(
    player_obj: Any,
    target_dict: dict[str, Any],
    *,
    club_wage_cap_pw: int = 0,
    reserve_team_ids: set[int] | None = None,
    bigger_club_uids: set[int] | None = None,
    league_pool_club_uids: set[int] | None = None,
) -> str | None:
    """Classify a decoded external target into one of the three bounded market cohorts."""
    is_fa = bool(target_dict.get("isFreeAgent"))
    exp_m = _to_int(target_dict.get("contractExpiryMonths"), 0) or 0
    if is_fa or (0 < exp_m <= 12):
        return MARKET_COHORT_EXPIRING

    if _extract_min_release_clause(target_dict) is not None:
        return MARKET_COHORT_RELEASE_CLAUSE

    if _is_surplus_or_league_pool_player(
        player_obj,
        target_dict,
        club_wage_cap_pw=club_wage_cap_pw,
        reserve_team_ids=reserve_team_ids,
        bigger_club_uids=bigger_club_uids,
        league_pool_club_uids=league_pool_club_uids,
    ):
        return MARKET_COHORT_SURPLUS_POOL

    return None


def market_cohort_sort_key(
    cohort: str,
    target_dict: dict[str, Any],
    club_wage_cap_pw: int,
) -> tuple[int, int, int, int]:
    """Cohort-specific priority sort key (lower tuple = higher priority)."""
    wage_pw = _to_int(target_dict.get("currentWagePw") or target_dict.get("demandedWageEur"), 0) or 0
    if cohort == MARKET_COHORT_EXPIRING:
        return _market_candidate_priority_key(
            bool(target_dict.get("isFreeAgent")),
            int(target_dict.get("contractExpiryMonths") or 0),
            wage_pw,
            club_wage_cap_pw,
        )
    affordability = _wage_affordability_tier(wage_pw, club_wage_cap_pw)
    if cohort == MARKET_COHORT_RELEASE_CLAUSE:
        min_clause = _extract_min_release_clause(target_dict) or 0x7FFFFFFF
        return (affordability, min_clause, max(0, wage_pw), int(target_dict.get("uid") or 0))
    # Surplus / League Pool: affordable first, then lower wage, then shorter remaining contract
    exp_m = _to_int(target_dict.get("contractExpiryMonths"), 60) or 60
    return (affordability, max(0, wage_pw), max(0, exp_m), int(target_dict.get("uid") or 0))


def select_bounded_market_cohorts(
    by_cohort: dict[str, list[dict[str, Any]]],
    max_targets: int,
) -> list[dict[str, Any]]:
    """Partition `max_targets` across the three market cohorts (40% expiring, 30% release_clause,
    30% surplus_pool) and redistribute unused slots when any cohort has fewer candidates."""
    if max_targets <= 0:
        return []

    q_exp = max(1, int(round(max_targets * 0.40))) if max_targets >= 3 else max_targets
    q_rc = max(1, int(round(max_targets * 0.30))) if max_targets >= 3 else 0
    q_surplus = max(0, max_targets - q_exp - q_rc)
    base_quotas = {
        MARKET_COHORT_EXPIRING: q_exp,
        MARKET_COHORT_RELEASE_CLAUSE: q_rc,
        MARKET_COHORT_SURPLUS_POOL: q_surplus,
    }

    selected: dict[str, list[dict[str, Any]]] = {}
    leftovers: dict[str, list[dict[str, Any]]] = {}
    total_selected = 0
    for cohort in MARKET_COHORT_ORDER:
        items = by_cohort.get(cohort) or []
        quota = base_quotas[cohort]
        selected[cohort] = list(items[:quota])
        leftovers[cohort] = list(items[quota:])
        total_selected += len(selected[cohort])

    # Redistribute unused quota across cohorts with remaining candidates
    remaining = max_targets - total_selected
    while remaining > 0:
        progressed = False
        for cohort in MARKET_COHORT_ORDER:
            if remaining <= 0:
                break
            if leftovers[cohort]:
                selected[cohort].append(leftovers[cohort].pop(0))
                remaining -= 1
                progressed = True
        if not progressed:
            break

    merged: list[dict[str, Any]] = []
    for cohort in MARKET_COHORT_ORDER:
        merged.extend(selected[cohort])
    return merged[:max_targets]


_DOMESTIC_PEER_REPUTATION_BAND = 1500


def _club_division_ref(club_obj: Any) -> Any:
    if club_obj is None:
        return None
    for attr in ("division_uid", "division_id", "league_uid", "competition_id", "league_id"):
        val = getattr(club_obj, attr, None)
        if val is not None:
            return val
    return None


def _club_reputation_int(club_obj: Any) -> int | None:
    if club_obj is None:
        return None
    rep = _to_int(getattr(club_obj, "reputation", None), None)
    if rep is None:
        rep = _to_int(getattr(club_obj, "world_reputation", None), None)
    return rep


def _build_target_season_player(p_obj: Any, p_uid: int) -> Any:
    """Build a lightweight SeasonPlayer-compatible record for Stage 4 target season-stats decoding."""
    nat_positions = getattr(p_obj, "natural_positions", None) or ()
    is_gk = any(
        str(getattr(pos_c, "name", None) or getattr(pos_c, "value", None) or pos_c).upper() == "GK"
        for pos_c in nat_positions
    )
    name = getattr(p_obj, "name", None)
    team_id = getattr(p_obj, "team_id", None)
    try:
        from fmsave.readers.season_stats import SeasonPlayer

        return SeasonPlayer(uid=p_uid, name=name, team_id=team_id, goalkeeper=is_gk)
    except ImportError:
        return SimpleNamespace(uid=p_uid, name=name, team_id=team_id, goalkeeper=is_gk)


def _resolve_target_league_key(p_obj: Any, club_by_uid: dict[int, Any]) -> str | None:
    """Resolve a stable competition/league grouping key from warm club_index metadata."""
    p_club_uid = getattr(p_obj, "club_uid", None)
    club_obj = club_by_uid.get(p_club_uid) if p_club_uid is not None else None
    div_ref = _club_division_ref(club_obj)
    if div_ref is not None:
        return f"div:{div_ref}"
    for attr in ("club_division_id", "division_id", "competition_id", "league_id"):
        p_div = getattr(p_obj, attr, None)
        if p_div is not None:
            return f"div:{p_div}"
    nation_id = _to_int(
        getattr(p_obj, "club_fa_nation_id", None)
        or getattr(p_obj, "club_nation_id", None)
        or (getattr(club_obj, "fa_nation_id", None) if club_obj is not None else None)
        or (getattr(club_obj, "nation_id", None) if club_obj is not None else None),
        None,
    )
    if nation_id is not None:
        return f"nation:{nation_id}"
    return None


def _enrich_target_from_club_index(
    cand: dict[str, Any],
    p_obj: Any,
    club_by_uid: dict[int, Any],
    nation_lookup: dict[int, str],
    managed_club_uid: int | None = None,
) -> None:
    """Attach clubReputation, clubCountry, and agreedTransferClub from warm club_index."""
    agreed_dest_uid = _to_int(cand.pop("_agreedTransferClubUid", None), None)
    if agreed_dest_uid is not None:
        if managed_club_uid is not None and agreed_dest_uid == managed_club_uid:
            cand.pop("hasAgreedFutureTransfer", None)
            cand.pop("agreedTransferClub", None)
            cand.pop("agreedTransferDate", None)
            cand.pop("agreedTransferType", None)
        elif not cand.get("agreedTransferClub"):
            dest_club = club_by_uid.get(agreed_dest_uid)
            dest_name = str(getattr(dest_club, "name", None) or "").strip() if dest_club is not None else ""
            if dest_name:
                cand["agreedTransferClub"] = dest_name

    if cand.get("isFreeAgent"):
        return
    p_club_uid = getattr(p_obj, "club_uid", None)
    club_obj = club_by_uid.get(p_club_uid) if p_club_uid is not None else None
    if cand.get("clubReputation") is None and club_obj is not None:
        c_rep = _club_reputation_int(club_obj)
        if c_rep is not None and c_rep > 0:
            cand["clubReputation"] = c_rep
    if not cand.get("clubCountry") and club_obj is not None:
        c_nid = _to_int(
            getattr(club_obj, "fa_nation_id", None) or getattr(club_obj, "nation_id", None),
            None,
        )
        if c_nid is not None and c_nid in nation_lookup:
            cand["clubCountry"] = nation_lookup[c_nid]


def _build_market_club_pools(
    club_index: Any,
    club_uid: int | None,
    our_club_rep: int | None = None,
) -> tuple[set[int], set[int], set[int]]:
    """Derive reserve team IDs, bigger-club UIDs, and same-division / domestic peer club UIDs from `club_index`."""
    reserve_team_ids: set[int] = set()
    bigger_club_uids: set[int] = set()
    league_pool_club_uids: set[int] = set()
    club_by_uid = getattr(club_index, "club_by_uid", None)
    if not isinstance(club_by_uid, dict) or not club_by_uid:
        return reserve_team_ids, bigger_club_uids, league_pool_club_uids

    our_club = club_by_uid.get(club_uid) if club_uid is not None else None
    our_div = _club_division_ref(our_club)
    our_nation_id = _to_int(getattr(our_club, "nation_id", None), None) if our_club is not None else None
    if our_club_rep is None and our_club is not None:
        our_club_rep = _club_reputation_int(our_club)

    for c_uid_raw, club_obj in club_by_uid.items():
        c_uid = _to_int(c_uid_raw, None)
        if c_uid is None or (club_uid is not None and c_uid == club_uid):
            continue
        c_rep = _club_reputation_int(club_obj)
        if our_div is not None:
            c_div = _club_division_ref(club_obj)
            if c_div is not None and c_div == our_div:
                league_pool_club_uids.add(c_uid)
        elif our_nation_id is not None and our_club_rep is not None:
            c_nation_id = _to_int(getattr(club_obj, "nation_id", None), None)
            if (
                c_nation_id is not None
                and c_nation_id == our_nation_id
                and c_rep is not None
                and abs(c_rep - our_club_rep) <= _DOMESTIC_PEER_REPUTATION_BAND
            ):
                league_pool_club_uids.add(c_uid)
        if our_club_rep is not None and c_rep is not None and c_rep > our_club_rep:
            bigger_club_uids.add(c_uid)

        teams = getattr(club_obj, "teams", None) or ()
        for idx_t, team in enumerate(teams):
            t_id = _to_int(getattr(team, "team_id", None), None)
            if t_id is None:
                continue
            if not _classify_team_is_first_team(team, idx_t):
                reserve_team_ids.add(t_id)

    return reserve_team_ids, bigger_club_uids, league_pool_club_uids


def extract_expiring_market_scan_fast(
    save: Any,
    club_uid: int | None,
    game_date: Any,
    state: dict[str, Any],
    *,
    squad_uids: set[int],
    existing_shortlist_uids: set[int],
    nation_lookup: dict[int, str],
    build_shortlist_target: Callable[[Any, Any, dict[int, str], Any], dict[str, Any] | None],
    club_wage_cap_pw: int = 0,
    time_budget_s: float = 4.0,
    max_targets: int = 360,
    resolve_club_team_ids: Callable[[Any, int | None], set[int]] = _default_resolve_club_team_ids,
    record_warning: Callable[[str], None] = _noop_warning,
    monotonic_fn: Callable[[], float] = time.monotonic,
) -> list[dict[str, Any]]:
    """Bounded single-pass read-only scan of GAME_DB_SECTION while warm in memory to surface
    external targets across three cohorts:
      - `expiring`: free agents and contracts expiring within 12 months
      - `release_clause`: contracted external players with a positive release clause
      - `surplus_pool`: transfer-listed / surplus / reserve / league-pool players within reach

    Pre-filters via `player_records` and `contract_layout` offsets without decoding all
    160k players, excludes managed squad / club team IDs / manager's in-game shortlist,
    and terminates immediately when `time_budget_s` or `max_targets` is reached."""
    ctx = getattr(save, "_context", None)
    if ctx is None or max_targets <= 0 or time_budget_s <= 0:
        return []
    try:
        from fmsave._layouts import ContractLayout, PersonBlockLayout, find_layout
        from fmsave._save import GAME_DB_SECTION
        from fmsave.readers.player_scan import window_end
        from fmsave.readers.players import build_player_decoder

        t0 = monotonic_fn()
        save_info = ctx.info
        clock = game_date or save_info.game_date
        if clock is None:
            return []
        clock_date = clock.date() if hasattr(clock, "date") and callable(clock.date) else clock
        if not isinstance(clock_date, date):
            return []
        cutoff_12m = clock_date + timedelta(days=366)

        game_db_schema = save_info.section_schemas.get(GAME_DB_SECTION)
        with ctx.section(GAME_DB_SECTION) as game_db:
            ci = ctx.club_index()
            pr = ctx.player_records()
            np = ctx.name_pools()
            record_offsets = pr.record_offsets
            if not record_offsets:
                return []

            person_layout = find_layout(
                PersonBlockLayout, GAME_DB_SECTION, game_db_schema, save_info.build
            ).layout
            contract_layout = find_layout(
                ContractLayout, GAME_DB_SECTION, game_db_schema, save_info.build
            ).layout
            decoder = build_player_decoder(
                pr.layout, ci, np, clock, person_layout, contract_layout, save_info.file_name
            )

            db_len = len(game_db)
            ambiguous = pr.ambiguous_positions
            last_pos = len(record_offsets) - 1
            club_team_ids = state.get("club_team_ids") or resolve_club_team_ids(ci, club_uid)
            excluded_uids = set(squad_uids) | set(existing_shortlist_uids)
            our_club_rep = _to_int(state.get("club_reputation"), None)
            reserve_team_ids, bigger_club_uids, league_pool_club_uids = _build_market_club_pools(
                ci, club_uid, our_club_rep
            )
            team_to_club = getattr(ci, "team_to_club", None) or {}
            u32_unpack = struct.Struct("<I").unpack_from
            team_off = getattr(pr.layout, "team_id_offset", None)
            uids_arr = getattr(pr, "uids", ())

            # Expiring candidate map: pos -> (is_free_agent, months_left, wage_raw)
            expiring_candidates: dict[int, tuple[bool, int, int]] = {}
            # Non-expiring candidate map (for release_clause + surplus_pool):
            # pos -> (pool_priority_tier, affordability_tier, wage_raw)
            non_expiring_candidates: dict[int, tuple[int, int, int]] = {}
            max_expiring_pre = max(max_targets * 2, 300)
            max_non_expiring_pre = max(max_targets * 2, 300)
            contract_phase_budget = time_budget_s * 0.55
            free_agent_phase_budget = time_budget_s * 0.70

            # Phase A: Consume prebuilt shared contract index when available, otherwise build
            # it on demand via build_shared_contract_index (single bounded byte-level scan).
            shared_idx = state.get("shared_contract_index")
            if not (
                isinstance(shared_idx, dict)
                and shared_idx.get("has_market_scan") is True
                and shared_idx.get("club_uid") == club_uid
                and shared_idx.get("club_team_ids") == frozenset(club_team_ids)
            ):
                shared_idx = build_shared_contract_index(
                    game_db,
                    club_uid=club_uid,
                    club_team_ids=club_team_ids,
                    club_index=ci,
                    player_records=pr,
                    contract_layout=contract_layout,
                    staff_layout=None,
                    clock_date=clock_date,
                    state=state,
                    fast_sync=False,
                    budget_sec=contract_phase_budget,
                    started_at=t0,
                    max_expiring_pre=max_expiring_pre,
                    max_non_expiring_pre=max_non_expiring_pre,
                    monotonic_fn=monotonic_fn,
                )
            if isinstance(shared_idx, dict) and shared_idx.get("has_market_scan") is True:
                for pos_cand, exp_tuple in (shared_idx.get("market_expiring") or {}).items():
                    if len(expiring_candidates) >= max_expiring_pre:
                        break
                    if pos_cand in ambiguous:
                        continue
                    if pos_cand < len(uids_arr) and uids_arr[pos_cand] in excluded_uids:
                        continue
                    expiring_candidates[pos_cand] = exp_tuple
                for pos_cand, ne_raw in (shared_idx.get("market_non_expiring") or {}).items():
                    if len(non_expiring_candidates) >= max_non_expiring_pre:
                        break
                    if pos_cand in ambiguous or pos_cand in expiring_candidates:
                        continue
                    if pos_cand < len(uids_arr) and uids_arr[pos_cand] in excluded_uids:
                        continue
                    pool_tier, wage_raw = ne_raw
                    affordability = _wage_affordability_tier(int(wage_raw), club_wage_cap_pw)
                    if affordability > 1 and club_wage_cap_pw > 0:
                        continue
                    non_expiring_candidates[pos_cand] = (pool_tier, affordability, int(wage_raw))

            # Phase B: Bounded pass over player_records for unattached free agents
            if isinstance(team_off, int) and (monotonic_fn() - t0) < free_agent_phase_budget:
                free_agent_cap = max(max_targets // 2, 60)
                free_agents_found = 0
                seen_b = 0
                for idx_pos, rec_off in enumerate(record_offsets):
                    if (
                        free_agents_found >= free_agent_cap
                        or len(expiring_candidates) >= max_expiring_pre + free_agent_cap
                        or ((seen_b & 255) == 0 and (monotonic_fn() - t0) >= free_agent_phase_budget)
                    ):
                        break
                    seen_b += 1
                    if idx_pos in ambiguous or idx_pos in expiring_candidates:
                        continue
                    if idx_pos < len(uids_arr) and uids_arr[idx_pos] in excluded_uids:
                        continue
                    t_pos = rec_off + team_off
                    if t_pos < 0 or t_pos + 4 > db_len:
                        continue
                    tid = u32_unpack(game_db, t_pos)[0]
                    if tid in (0, 0xFFFFFFFF):
                        expiring_candidates[idx_pos] = (True, 0, 0)
                        non_expiring_candidates.pop(idx_pos, None)
                        free_agents_found += 1

            if not expiring_candidates and not non_expiring_candidates:
                return []

            # Phase C: Interleave prioritized expiring and non-expiring candidates so all
            # three cohorts decode fairly within the single wall-clock budget.
            ranked_expiring = [
                pos
                for pos, _meta in sorted(
                    expiring_candidates.items(),
                    key=lambda item: _market_candidate_priority_key(
                        item[1][0], item[1][1], item[1][2], club_wage_cap_pw
                    ),
                )
            ]
            ranked_non_expiring = [
                pos
                for pos, _meta in sorted(
                    non_expiring_candidates.items(),
                    key=lambda item: item[1],
                )
            ]

            decode_order: list[int] = []
            max_pair = max(len(ranked_expiring), len(ranked_non_expiring))
            for idx in range(max_pair):
                if idx < len(ranked_expiring):
                    decode_order.append(ranked_expiring[idx])
                if idx < len(ranked_non_expiring):
                    decode_order.append(ranked_non_expiring[idx])

            by_cohort: dict[str, list[dict[str, Any]]] = {
                MARKET_COHORT_EXPIRING: [],
                MARKET_COHORT_RELEASE_CLAUSE: [],
                MARKET_COHORT_SURPLUS_POOL: [],
            }
            seen_uids: set[int] = set(excluded_uids)
            per_cohort_collect_cap = max_targets
            club_by_uid = getattr(ci, "club_by_uid", None) or {}
            if state.get("club_index_refs") is None and hasattr(ci, "team_to_club"):
                state["club_index_refs"] = (ci.team_to_club, club_by_uid)
            pindexes = getattr(pr, "pindexes", None)
            cand_meta_by_uid: dict[int, tuple[int, Any, str | None]] = {}

            seen_c = 0
            for pos_cand in decode_order:
                if (seen_c & 255) == 0 and (monotonic_fn() - t0) >= time_budget_s:
                    break
                seen_c += 1
                if (
                    len(by_cohort[MARKET_COHORT_EXPIRING]) >= max(1, int(round(max_targets * 0.40)))
                    and len(by_cohort[MARKET_COHORT_RELEASE_CLAUSE])
                    >= max(1, int(round(max_targets * 0.30)))
                    and len(by_cohort[MARKET_COHORT_SURPLUS_POOL])
                    >= max(1, max_targets - int(round(max_targets * 0.40)) - int(round(max_targets * 0.30)))
                ):
                    break
                off = record_offsets[pos_cand]
                rec_end = window_end(pr, pos_cand, db_len)
                try:
                    p_obj, _ = decoder.decode(
                        game_db,
                        off,
                        rec_end,
                        is_last_record=(pos_cand == last_pos),
                        next_record_ambiguous=(pos_cand + 1) in ambiguous,
                        suspension_entries=(),
                    )
                except (ValueError, TypeError, IndexError, struct.error):
                    continue

                p_uid = _to_int(getattr(p_obj, "uid", None), 0) or 0
                if p_uid in seen_uids:
                    continue
                p_club_uid = getattr(p_obj, "club_uid", None)
                if club_uid is not None and p_club_uid == club_uid:
                    continue
                if _is_owned_loanee(p_obj, club_uid):
                    continue
                p_team_id = getattr(p_obj, "team_id", None)
                if p_team_id is not None and p_team_id in club_team_ids:
                    continue

                cand = build_shortlist_target(p_obj, clock_date, nation_lookup, None)
                if cand is None:
                    continue
                _enrich_target_from_club_index(
                    cand, p_obj, club_by_uid, nation_lookup, managed_club_uid=club_uid
                )
                cohort = classify_market_scan_cohort(
                    p_obj,
                    cand,
                    club_wage_cap_pw=club_wage_cap_pw,
                    reserve_team_ids=reserve_team_ids,
                    bigger_club_uids=bigger_club_uids,
                    league_pool_club_uids=league_pool_club_uids,
                )
                if cohort is None:
                    continue
                if len(by_cohort[cohort]) >= per_cohort_collect_cap:
                    continue
                cand["shortlistOrigin"] = "save_market_scan"
                cand["marketCohort"] = cohort
                seen_uids.add(p_uid)
                if pindexes is not None and pos_cand < len(pindexes):
                    pidx = int(pindexes[pos_cand])
                    cand_meta_by_uid[p_uid] = (
                        pidx,
                        _build_target_season_player(p_obj, p_uid),
                        _resolve_target_league_key(p_obj, club_by_uid),
                    )
                by_cohort[cohort].append(cand)

            for cohort in MARKET_COHORT_ORDER:
                by_cohort[cohort].sort(
                    key=lambda target, c=cohort: market_cohort_sort_key(c, target, club_wage_cap_pw)
                )
            selected = select_bounded_market_cohorts(by_cohort, max_targets)
            target_pindex_map = state.setdefault("target_pindex_map", {})
            target_league_by_uid = state.setdefault("target_league_by_uid", {})
            for item in selected:
                uid_val = _to_int(item.get("uid"), None)
                if uid_val is not None and uid_val in cand_meta_by_uid:
                    pidx, sp, league_key = cand_meta_by_uid[uid_val]
                    target_pindex_map.setdefault(pidx, sp)
                    if league_key is not None:
                        target_league_by_uid.setdefault(uid_val, league_key)
            return selected
    except Exception as exc:
        record_warning(f"market_scan_extract: {type(exc).__name__}")
        return []


def extract_club_finances_fast(
    save: Any,
    club_uid: int | None,
    state: dict[str, Any],
    *,
    record_fallback: Callable[[str, Exception], None] = _noop_fallback,
) -> list[Any] | None:
    """Club-span direct finances + sponsorships reader (~0.002s instead of scanning 38k clubs)."""
    ctx = getattr(save, "_context", None)
    if ctx is None or club_uid is None:
        return None
    try:
        from fmsave._save import GAME_DB_SECTION
        from fmsave.readers.finances import find_finance_layouts, read_club_finances

        save_info = ctx.info
        clock = save_info.game_date
        if clock is None:
            return None
        game_db_schema = save_info.section_schemas.get(GAME_DB_SECTION)
        with ctx.section(GAME_DB_SECTION) as game_db:
            ci = ctx.club_index()
            spans = ctx.own_club_record_spans()
            our_span = next((sp for sp in spans if sp.club_uid == club_uid), None)
            if our_span is None:
                return None
            layouts = find_finance_layouts(game_db_schema, save_info.build).for_clubs(ci)
            month_label_clock = resolve_finance_month_label_clock(save, clock)
            months, sponsorships, _stats = read_club_finances(
                game_db, ci, (our_span,), clock, layouts, True, month_label_clock=month_label_clock
            )
            state["prefetched_sponsorships"] = list(sponsorships)
            return list(months)
    except Exception as exc:
        record_fallback("finances", exc)
        return None


def extract_club_staff_fast(
    save: Any,
    club_uid: int | None,
    state: dict[str, Any],
    *,
    resolve_club_team_ids: Callable[[Any, int | None], set[int]] = _default_resolve_club_team_ids,
    record_fallback: Callable[[str, Exception], None] = _noop_fallback,
) -> list[Any] | None:
    """Club-scoped direct staff reader: reads ONLY our club's staff_lists + team_id-targeted
    contracts & no-contract roles + human manager, decoding ~40 staff instead of 80,000+."""
    ctx = getattr(save, "_context", None)
    if ctx is None or club_uid is None:
        return None
    try:
        from fmsave._save import GAME_DB_SECTION, HUMANS_SECTION
        from fmsave.readers.contracts import (
            CHAIN_RECORD_CLUB_UID,
            CHAIN_RECORD_HAS_TERMS,
            build_contract_decoder,
        )
        from fmsave.readers.managed import first_human
        from fmsave.readers.persons import build_person_block_decoder
        from fmsave.readers.staff import (
            _AMBIGUOUS,
            _ID_OFFSET,
            _PersonObject,
            _SELECTOR_TEAM,
            _UINT32,
            _build_rows,
            _closing_header,
            _contract_header_with_kind,
            _header_reader,
            _header_values,
            _human_records,
            _job_code,
            _latest_started,
            _merge_membership,
            _next_header_after,
            _person_block_window,
            _read_ability_block,
            _read_job_ratings,
            _read_scouting_knowledge,
            _row_roles,
            find_staff_layouts,
            locate_contracted_header,
            locate_human_header,
            locate_listed_header,
            read_staff_lists,
        )

        # Keep reference to _contract_header_with_kind used by staff reader contract gate
        _ = _contract_header_with_kind

        save_info = ctx.info
        clock = save_info.game_date
        if clock is None:
            return None
        layouts = find_staff_layouts(save_info.section_schemas, save_info.build)
        staff_layout = layouts.staff

        with ctx.section(GAME_DB_SECTION) as game_db:
            ci = ctx.club_index()
            pr = ctx.player_records()
            np = ctx.name_pools()
            club_team_ids = state.get("club_team_ids") or resolve_club_team_ids(ci, club_uid)
            if not club_team_ids:
                return None

            # Include affiliate clubs whose parent is our club
            relevant_club_uids = {club_uid}
            for c in ci.clubs:
                if getattr(c, "parent_club_uid", None) == club_uid:
                    relevant_club_uids.add(c.uid)

            # 1. Read staff lists ONLY for our club (+ its affiliate sides)
            class _MiniClubIndex:
                __slots__ = ("record_spans",)

                def __init__(self, spans: tuple[Any, ...]) -> None:
                    self.record_spans = spans

            our_spans = tuple(sp for sp in ci.record_spans if sp.club_uid in relevant_club_uids)
            listed_pairs, _lists_by_club, _list_counts = read_staff_lists(
                game_db, _MiniClubIndex(our_spans), pr, staff_layout  # type: ignore[arg-type]
            )

            contract_decoder = build_contract_decoder(layouts.contracts, ci, clock, save_info.file_name)
            person_decoder = build_person_block_decoder(layouts.person_blocks, np, ci, clock, save_info.file_name)
            with ctx.section(HUMANS_SECTION) as humans:
                human_info = first_human(humans, layouts.humans, save_info.file_name)
                human_selector = human_info[1] if human_info is not None else None

            # 2. Targeted contract & no-contract role scan ONLY for our club's ~5 team_ids!
            tag = layouts.contracts.tag
            sel_off = layouts.contracts.selector_offset
            pindex_positions = pr.position_by_pindex
            ambiguous_pindexes = pr.ambiguous_pindexes
            closed_clubs = ci.record_spans[:-1]

            def _in_closed_club(offset: int) -> bool:
                lo, hi = 0, len(closed_clubs)
                while lo < hi:
                    mid = (lo + hi) // 2
                    if closed_clubs[mid].record_end <= offset:
                        lo = mid + 1
                    else:
                        hi = mid
                return lo < len(closed_clubs) and closed_clubs[lo].record_start <= offset

            records_by_person: dict[int, list[tuple[int, Any]]] = {}
            header_by_person: dict[int, int] = {}
            offer_marker_offset = staff_layout.offer_marker_offset
            no_contract_roles: dict[tuple[int, int], tuple[int, int, int | None]] = {}
            nc_sel_off = staff_layout.no_contract_selector_offset
            nc_tag_offsets: list[int] = []
            shared_idx = state.get("shared_contract_index")
            if not (
                isinstance(shared_idx, dict)
                and shared_idx.get("has_staff_scan") is True
                and shared_idx.get("club_uid") == club_uid
                and shared_idx.get("club_team_ids") == frozenset(club_team_ids)
            ):
                shared_idx = build_shared_contract_index(
                    game_db,
                    club_uid=club_uid,
                    club_team_ids=club_team_ids,
                    club_index=ci,
                    player_records=pr,
                    contract_layout=layouts.contracts,
                    staff_layout=staff_layout,
                    clock_date=clock.date() if hasattr(clock, "date") and callable(clock.date) else None,
                    state=state,
                    fast_sync=True,
                )
            if isinstance(shared_idx, dict):
                for tag_offset in shared_idx.get("staff_nc_offsets") or ():
                    if not _in_closed_club(tag_offset):
                        nc_tag_offsets.append(tag_offset)
                for tag_offset in shared_idx.get("staff_contract_offsets") or ():
                    if _in_closed_club(tag_offset):
                        continue
                    selector = _UINT32.unpack_from(game_db, tag_offset + sel_off)[0]
                    if selector == 0 or selector == human_selector:
                        continue
                    person_id = selector - _ID_OFFSET
                    if person_id in pindex_positions or person_id in ambiguous_pindexes:
                        continue
                    record = contract_decoder.decode_chain_record(game_db, tag_offset)
                    if not record[CHAIN_RECORD_HAS_TERMS]:
                        continue
                    if offer_marker_offset is not None and game_db.startswith(
                        tag, tag_offset + sel_off + offer_marker_offset
                    ):
                        continue
                    own_records = records_by_person.get(person_id)
                    if own_records is None:
                        header = locate_contracted_header(game_db, person_id, tag_offset, staff_layout)
                        if header is None:
                            continue
                        header_by_person[person_id] = header
                        own_records = records_by_person[person_id] = []
                    own_records.append((tag_offset, record))

            if nc_tag_offsets:
                assert nc_sel_off is not None
                club_by_tid = contract_decoder.club_by_team_id
                for tag_offset in nc_tag_offsets:
                    selector_at = tag_offset + nc_sel_off
                    selector, team_id = _SELECTOR_TEAM.unpack_from(game_db, selector_at)
                    if selector == 0 or selector == human_selector:
                        continue
                    person_id = selector - _ID_OFFSET
                    if person_id in pindex_positions or person_id in ambiguous_pindexes:
                        continue
                    r_club_uid = club_by_tid.get(team_id, (None, None))[0]
                    if r_club_uid != club_uid or (r_club_uid, person_id) in no_contract_roles:
                        continue
                    header = header_by_person.get(person_id)
                    if header is None:
                        header = locate_contracted_header(game_db, person_id, tag_offset, staff_layout)
                        if header is None:
                            continue
                        header_by_person[person_id] = header
                    no_contract_roles[(r_club_uid, person_id)] = (
                        tag_offset,
                        team_id,
                        _job_code(game_db, selector_at, staff_layout),
                    )

            for _c_uid, person_id in listed_pairs:
                if person_id in header_by_person:
                    continue
                located = locate_listed_header(game_db, person_id, pr, staff_layout)
                if located is not _AMBIGUOUS and located is not None:
                    header_by_person[person_id] = int(located)

            human_person_id: int | None = None
            if human_selector is not None:
                human_header = locate_human_header(game_db, human_selector, staff_layout)
                if human_header is not None:
                    human_person_id = human_selector - _ID_OFFSET
                    header_by_person[human_person_id] = human_header

            player_header_offset = pr.layout.pindex_offset
            ambiguous_player_headers = frozenset(
                pr.record_offsets[p_pos] + player_header_offset
                for p_pos in pr.ambiguous_positions
            )
            staff_boundaries = sorted(set(header_by_person.values()))

            def _next_boundary_after(offset: int) -> int | None:
                next_staff = _next_header_after(staff_boundaries, offset)
                next_player_rec = _next_header_after(pr.record_offsets, offset - player_header_offset)
                next_player = (
                    None if next_player_rec is None else next_player_rec + player_header_offset
                )
                if next_staff is None:
                    return next_player
                if next_player is None:
                    return next_staff
                return next_staff if next_staff < next_player else next_player

            if human_person_id is not None:
                human_header = header_by_person[human_person_id]
                next_header = _next_boundary_after(human_header)
                object_end = next_header or len(game_db)
                if (
                    layouts.person_blocks.require_unique_candidate
                    or staff_layout.human_personality_floor is not None
                ):
                    human_values = _header_values(
                        game_db, human_header, _header_reader(staff_layout), staff_layout
                    )
                    if human_values is not None:
                        closing = _closing_header(
                            game_db,
                            human_person_id,
                            human_header,
                            human_values[0],
                            next_header,
                            staff_layout,
                            ambiguous_player_headers,
                        )
                        if closing is not None and closing.offset is not None:
                            object_end = min(object_end, closing.offset)
                found_records = _human_records(
                    game_db, human_header, object_end, human_selector, contract_decoder, layouts
                )
                if found_records:
                    records_by_person[human_person_id] = found_records
                else:
                    del header_by_person[human_person_id]
                    human_person_id = None

            rows_by_club_and_person, _membership = _merge_membership(
                listed_pairs, records_by_person, header_by_person, ci, no_contract_roles
            )
            if human_person_id is not None:
                human_record = _latest_started(records_by_person[human_person_id])
                human_club_uid = human_record[1][CHAIN_RECORD_CLUB_UID]
                if human_club_uid == club_uid:
                    rows_by_club_and_person[(human_club_uid, human_person_id)] = (human_record, (), None)

            # Restrict strictly to our managed club before decoding person & ability blocks
            rows_by_club_and_person = {
                k: v for k, v in rows_by_club_and_person.items() if k[0] == club_uid
            }
            if not rows_by_club_and_person:
                return None

            return _decode_staff_rows_from_membership(
                game_db,
                rows_by_club_and_person,
                header_by_person,
                records_by_person,
                no_contract_roles,
                ci=ci,
                pr=pr,
                layouts=layouts,
                contract_decoder=contract_decoder,
                person_decoder=person_decoder,
                include_extras=True,
                skip_humans=False,
                staff_boundaries=staff_boundaries,
            )
    except Exception as exc:
        record_fallback("staff", exc)
        return None


def _in_closed_club_spans(closed_clubs: Any, offset: int) -> bool:
    lo, hi = 0, len(closed_clubs)
    while lo < hi:
        mid = (lo + hi) // 2
        if closed_clubs[mid].record_end <= offset:
            lo = mid + 1
        else:
            hi = mid
    return lo < len(closed_clubs) and closed_clubs[lo].record_start <= offset


def _decode_staff_rows_from_membership(
    game_db: Any,
    rows_by_club_and_person: dict[tuple[int, int], Any],
    header_by_person: dict[int, int],
    records_by_person: dict[int, list[tuple[int, Any]]],
    no_contract_roles: dict[tuple[int, int], tuple[int, int, int | None]],
    *,
    ci: Any,
    pr: Any,
    layouts: Any,
    contract_decoder: Any,
    person_decoder: Any,
    include_extras: bool = True,
    skip_humans: bool = False,
    staff_boundaries: list[int] | None = None,
    time_budget_s: float | None = None,
    t0: float | None = None,
    monotonic_fn: Callable[[], float] = time.monotonic,
) -> list[Any]:
    """Decode bounded staff `_PersonObject`s and build staff rows from pre-merged membership."""
    if not rows_by_club_and_person:
        return []
    from fmsave.readers.staff import (
        _PersonObject,
        _build_rows,
        _closing_header,
        _header_reader,
        _header_values,
        _latest_started,
        _next_header_after,
        _person_block_window,
        _read_ability_block,
        _read_job_ratings,
        _read_scouting_knowledge,
        _row_roles,
    )

    staff_layout = layouts.staff
    db_len = len(game_db)
    player_header_offset = pr.layout.pindex_offset
    ambiguous_player_headers = frozenset(
        pr.record_offsets[p_pos] + player_header_offset
        for p_pos in pr.ambiguous_positions
    )
    resolved_staff_boundaries = (
        staff_boundaries
        if staff_boundaries is not None
        else sorted(set(header_by_person.values()))
    )

    def _next_boundary_after(offset: int) -> int | None:
        next_staff = _next_header_after(resolved_staff_boundaries, offset)
        next_player_rec = _next_header_after(
            pr.record_offsets, offset - player_header_offset
        )
        next_player = (
            None if next_player_rec is None else next_player_rec + player_header_offset
        )
        if next_staff is None:
            return next_player
        if next_player is None:
            return next_staff
        return next_staff if next_staff < next_player else next_player

    row_persons = {person_id for _c_uid, person_id in rows_by_club_and_person}
    objects: dict[int, Any] = {}
    hdr_reader = _header_reader(staff_layout)
    human_entries: list[tuple[int, int, int, bool]] = []
    regular_entries: list[tuple[int, int, int, bool]] = []
    for person_id in sorted(row_persons):
        header = header_by_person[person_id]
        header_values = _header_values(game_db, header, hdr_reader, staff_layout)
        if header_values is None:
            continue
        uid, kind = header_values
        is_human_manager = kind == staff_layout.human_kind
        if skip_humans and is_human_manager:
            continue
        if is_human_manager:
            human_entries.append((person_id, header, uid, True))
        else:
            regular_entries.append((person_id, header, uid, False))

    for idx, (person_id, header, uid, is_human_manager) in enumerate(
        human_entries + regular_entries
    ):
        if (
            time_budget_s is not None
            and t0 is not None
            and (idx & 31) == 0
            and (monotonic_fn() - t0) >= time_budget_s
        ):
            break
        block = None
        if not is_human_manager:
            block, *_ = _read_ability_block(game_db, header, staff_layout)
        next_header = _next_boundary_after(header)
        closing = _closing_header(
            game_db,
            person_id,
            header,
            uid,
            next_header,
            staff_layout,
            ambiguous_player_headers,
        )
        unique_id = None if closing is None else closing.uid
        closing_offset = None if closing is None else closing.offset
        human_floor = staff_layout.human_personality_floor
        person_boundary = next_header
        if closing_offset is not None and (
            layouts.person_blocks.require_unique_candidate
            or (is_human_manager and human_floor is not None)
        ):
            person_boundary = closing_offset
        own_records = records_by_person.get(person_id)
        tag_offset = None if own_records is None else _latest_started(own_records)[0]
        window_start, window_end_off = _person_block_window(
            game_db, header, tag_offset, person_boundary, staff_layout
        )
        person = person_decoder.decode(game_db, window_start, window_end_off)
        if person is None and is_human_manager and human_floor is not None:
            person = person_decoder.decode(game_db, window_start, window_end_off, human_floor)
        objects[person_id] = _PersonObject(
            header=header,
            uid=uid,
            unique_id=unique_id,
            is_human_manager=is_human_manager,
            person=person,
            block=block,
            end=min(closing_offset or db_len, next_header or db_len),
            job_ratings=(
                None
                if (not include_extras or is_human_manager)
                else _read_job_ratings(
                    game_db,
                    header,
                    tag_offset,
                    person_decoder.last_block_start,
                    layouts,
                )
            ),
            scouting_knowledge=(
                None
                if (not include_extras or block is None or closing_offset is None or person is None)
                else _read_scouting_knowledge(
                    game_db,
                    header,
                    closing_offset,
                    block,
                    staff_layout,
                )
            ),
        )

    ordered_row_keys = sorted(
        (k for k in rows_by_club_and_person if k[1] in objects),
        key=lambda k: (0 if objects[k[1]].is_human_manager else 1, k[1], k[0]),
    )
    filtered_rows = {k: rows_by_club_and_person[k] for k in ordered_row_keys}
    if not filtered_rows:
        return []
    roles = _row_roles(game_db, filtered_rows, no_contract_roles, layouts)
    rows = _build_rows(
        filtered_rows,
        objects,
        ci,
        roles,
        game_db,
        contract_decoder,
        staff_layout,
    )
    rows_list = list(rows)
    if len(rows_list) > 1:
        person_sort_by_uid: dict[int, tuple[int, int]] = {}
        for person_id, obj in objects.items():
            sort_key = (0 if obj.is_human_manager else 1, person_id)
            for candidate_uid in (obj.unique_id, obj.uid):
                if candidate_uid is not None and candidate_uid not in person_sort_by_uid:
                    person_sort_by_uid[candidate_uid] = sort_key
        rows_list.sort(
            key=lambda row: person_sort_by_uid.get(
                _to_int(getattr(row, "uid", None), None),  # type: ignore[arg-type]
                (1, 1 << 62),
            )
        )
    return rows_list


def _is_first_team_manager_staff_row(st: Any) -> bool:
    """Return True if a decoded staff row represents an active first-team manager."""
    st_slot = _to_int(getattr(st, "team_slot", None), None)
    if st_slot is not None and st_slot != 0:
        return False
    raw_role_code = _to_int(getattr(st, "role_code", None), None)
    if raw_role_code is None:
        raw_unknown = getattr(st, "unknown", None)
        if is_mapping(raw_unknown):
            raw_role_code = _to_int(raw_unknown.get("role"), None)
    if raw_role_code == 16:
        return True
    raw_role = getattr(st, "role", None) or getattr(st, "job", None)
    role_lbl = (_extract_role_label(raw_role) or "").strip().lower()
    return role_lbl in ("manager", "head coach", "first team manager")


def extract_open_manager_vacancy_enrichment_fast(
    save: Any,
    candidate_club_uids: set[int],
    *,
    time_budget_s: float = 5.0,
    started_at: float | None = None,
    monotonic_fn: Callable[[], float] = time.monotonic,
    record_fallback: Callable[[str, Exception], None] = _noop_fallback,
) -> dict[str, Any] | None:
    """Club-scoped manager vacancy enrichment inside ONE GAME_DB_SECTION borrow.

    Replaces four full-table scans (`save.staff()`, `save.clubs()`, `save.finances()`,
    `save.players()`) with direct candidate-club lookups:
      1. Scoped staff check (listed + targeted contracts + no-contract roles + human manager)
      2. Direct `ci.club_by_uid` reputation lookup
      3. Scoped `read_club_finances` on open club record spans (latest row per club)
      4. `team_id`-prefiltered `pr.record_offsets` player decode (max 25 per open club)
    """
    ctx = getattr(save, "_context", None)
    if ctx is None or not candidate_club_uids or time_budget_s <= 0:
        return None
    t0 = started_at if started_at is not None else monotonic_fn()
    try:
        from fmsave._layouts import ContractLayout, PersonBlockLayout, find_layout
        from fmsave._save import GAME_DB_SECTION, HUMANS_SECTION
        from fmsave.readers.contracts import (
            CHAIN_RECORD_CLUB_UID,
            CHAIN_RECORD_HAS_TERMS,
            build_contract_decoder,
        )
        from fmsave.readers.finances import find_finance_layouts, read_club_finances
        from fmsave.readers.managed import first_human
        from fmsave.readers.persons import build_person_block_decoder
        from fmsave.readers.player_scan import window_end
        from fmsave.readers.players import build_player_decoder
        from fmsave.readers.staff import (
            _AMBIGUOUS,
            _ID_OFFSET,
            _SELECTOR_TEAM,
            _UINT32,
            _human_records,
            _job_code,
            _latest_started,
            _merge_membership,
            _next_header_after,
            find_staff_layouts,
            locate_contracted_header,
            locate_human_header,
            locate_listed_header,
            read_staff_lists,
        )

        save_info = getattr(save, "info", None) or ctx.info
        clock = save_info.game_date
        if clock is None:
            return None
        game_db_schema = save_info.section_schemas.get(GAME_DB_SECTION)
        staff_layouts = find_staff_layouts(save_info.section_schemas, save_info.build)
        staff_layout = staff_layouts.staff

        with ctx.section(GAME_DB_SECTION) as game_db:
            ci = ctx.club_index()
            pr = ctx.player_records()
            np = ctx.name_pools()
            db_len = len(game_db)
            u32_unpack = struct.Struct("<I").unpack_from

            candidate_team_ids: set[int] = set()
            for tid, entry in ci.team_to_club.items():
                if entry and entry[0] in candidate_club_uids:
                    candidate_team_ids.add(tid)

            class _MiniClubIndex:
                __slots__ = ("record_spans",)

                def __init__(self, spans: tuple[Any, ...]) -> None:
                    self.record_spans = spans

            candidate_spans = tuple(
                sp for sp in ci.record_spans if sp.club_uid in candidate_club_uids
            )
            listed_pairs, _lists_by_club, _list_counts = read_staff_lists(
                game_db, _MiniClubIndex(candidate_spans), pr, staff_layout  # type: ignore[arg-type]
            )

            contract_decoder = build_contract_decoder(
                staff_layouts.contracts, ci, clock, save_info.file_name
            )
            person_decoder = build_person_block_decoder(
                staff_layouts.person_blocks, np, ci, clock, save_info.file_name
            )
            human_selector: int | None = None
            with ctx.section(HUMANS_SECTION) as humans:
                human_info = first_human(humans, staff_layouts.humans, save_info.file_name)
                if human_info is not None:
                    human_selector = human_info[1]

            filled_club_uids: set[int] = set()
            tag = bytes(staff_layouts.contracts.tag)
            tag_len = len(tag)
            sel_off = staff_layouts.contracts.selector_offset
            pindex_positions = pr.position_by_pindex
            ambiguous_pindexes = pr.ambiguous_pindexes
            closed_clubs = ci.record_spans[:-1]

            records_by_person: dict[int, list[tuple[int, Any]]] = {}
            header_by_person: dict[int, int] = {}
            no_contract_roles: dict[tuple[int, int], tuple[int, int, int | None]] = {}
            offer_marker_offset = staff_layout.offer_marker_offset
            nc_sel_off = staff_layout.no_contract_selector_offset
            nc_lead = getattr(staff_layout, "no_contract_lead", b"")
            nc_lead_bytes = bytes(nc_lead) if isinstance(nc_lead, (bytes, bytearray)) else b""

            if candidate_team_ids and (monotonic_fn() - t0) < time_budget_s * 0.65:
                tid_alt = b"|".join(
                    re.escape(struct.pack("<I", tid)) for tid in sorted(candidate_team_ids)
                )
                tag_esc = re.escape(tag)
                gap = sel_off - tag_len
                has_contract = gap >= 0
                nc_gap = (
                    (nc_sel_off - tag_len - len(nc_lead_bytes))
                    if isinstance(nc_sel_off, int)
                    else -1
                )
                has_nc = isinstance(nc_sel_off, int) and nc_gap >= 0
                contract_tail = (
                    (b".{%d}" % gap if gap else b"") + b"....(?:" + tid_alt + b")"
                    if has_contract
                    else b""
                )
                nc_tail = (
                    (b".{%d}" % nc_gap if nc_gap else b"")
                    + re.escape(nc_lead_bytes)
                    + b"....(?:"
                    + tid_alt
                    + b")"
                    if has_nc
                    else b""
                )
                combined_pat: re.Pattern[bytes] | None = None
                if has_contract and has_nc:
                    combined_pat = re.compile(
                        tag_esc + b"(?=(?P<c>" + contract_tail + b")|(?P<nc>" + nc_tail + b"))",
                        re.DOTALL,
                    )
                elif has_contract:
                    combined_pat = re.compile(tag_esc + b"(?=" + contract_tail + b")", re.DOTALL)
                elif has_nc:
                    combined_pat = re.compile(tag_esc + b"(?=" + nc_tail + b")", re.DOTALL)

                club_by_tid = contract_decoder.club_by_team_id
                if combined_pat is not None:
                    seen_m = 0
                    for m in combined_pat.finditer(game_db):
                        if (seen_m & 255) == 0 and (monotonic_fn() - t0) >= time_budget_s * 0.65:
                            break
                        seen_m += 1
                        tag_offset = m.start()
                        if _in_closed_club_spans(closed_clubs, tag_offset):
                            continue
                        if has_nc and (not has_contract or m.lastgroup == "nc"):
                            assert nc_sel_off is not None
                            selector_at = tag_offset + nc_sel_off
                            selector, team_id = _SELECTOR_TEAM.unpack_from(game_db, selector_at)
                            if selector == 0 or selector == human_selector:
                                continue
                            person_id = selector - _ID_OFFSET
                            if person_id in pindex_positions or person_id in ambiguous_pindexes:
                                continue
                            r_club_uid = club_by_tid.get(team_id, (None, None))[0]
                            if (
                                r_club_uid not in candidate_club_uids
                                or (r_club_uid, person_id) in no_contract_roles
                            ):
                                continue
                            header = header_by_person.get(person_id)
                            if header is None:
                                header = locate_contracted_header(
                                    game_db, person_id, tag_offset, staff_layout
                                )
                                if header is None:
                                    continue
                                header_by_person[person_id] = header
                            no_contract_roles[(r_club_uid, person_id)] = (
                                tag_offset,
                                team_id,
                                _job_code(game_db, selector_at, staff_layout),
                            )
                            continue
                        selector = _UINT32.unpack_from(game_db, tag_offset + sel_off)[0]
                        if selector == 0 or selector == human_selector:
                            continue
                        person_id = selector - _ID_OFFSET
                        if person_id in pindex_positions or person_id in ambiguous_pindexes:
                            continue
                        record = contract_decoder.decode_chain_record(game_db, tag_offset)
                        if not record[CHAIN_RECORD_HAS_TERMS]:
                            continue
                        if offer_marker_offset is not None and game_db.startswith(
                            tag, tag_offset + sel_off + offer_marker_offset
                        ):
                            continue
                        own_records = records_by_person.get(person_id)
                        if own_records is None:
                            header = locate_contracted_header(
                                game_db, person_id, tag_offset, staff_layout
                            )
                            if header is None:
                                continue
                            header_by_person[person_id] = header
                            own_records = records_by_person[person_id] = []
                        own_records.append((tag_offset, record))

            for _c_uid, person_id in listed_pairs:
                if person_id in header_by_person:
                    continue
                located = locate_listed_header(game_db, person_id, pr, staff_layout)
                if located is not _AMBIGUOUS and located is not None:
                    header_by_person[person_id] = int(located)

            human_person_id: int | None = None
            if human_selector is not None:
                human_header = locate_human_header(game_db, human_selector, staff_layout)
                if human_header is not None:
                    human_person_id = human_selector - _ID_OFFSET
                    header_by_person[human_person_id] = human_header

            player_header_offset = pr.layout.pindex_offset
            ambiguous_player_headers = frozenset(
                pr.record_offsets[p_pos] + player_header_offset
                for p_pos in pr.ambiguous_positions
            )
            staff_boundaries = sorted(set(header_by_person.values()))

            def _next_boundary_after(offset: int) -> int | None:
                next_staff = _next_header_after(staff_boundaries, offset)
                next_player_rec = _next_header_after(
                    pr.record_offsets, offset - player_header_offset
                )
                next_player = (
                    None
                    if next_player_rec is None
                    else next_player_rec + player_header_offset
                )
                if next_staff is None:
                    return next_player
                if next_player is None:
                    return next_staff
                return next_staff if next_staff < next_player else next_player

            if human_person_id is not None:
                human_header = header_by_person[human_person_id]
                next_header = _next_boundary_after(human_header)
                object_end = next_header or db_len
                found_records = _human_records(
                    game_db,
                    human_header,
                    object_end,
                    human_selector,
                    contract_decoder,
                    staff_layouts,
                )
                if found_records:
                    human_club_uid = _latest_started(found_records)[1][CHAIN_RECORD_CLUB_UID]
                    if human_club_uid in candidate_club_uids:
                        filled_club_uids.add(human_club_uid)
                del header_by_person[human_person_id]

            rows_by_club_and_person, _membership = _merge_membership(
                listed_pairs, records_by_person, header_by_person, ci, no_contract_roles
            )
            rows_by_club_and_person = {
                k: v
                for k, v in rows_by_club_and_person.items()
                if k[0] in candidate_club_uids and k[0] not in filled_club_uids
            }

            if rows_by_club_and_person:
                staff_rows = _decode_staff_rows_from_membership(
                    game_db,
                    rows_by_club_and_person,
                    header_by_person,
                    records_by_person,
                    no_contract_roles,
                    ci=ci,
                    pr=pr,
                    layouts=staff_layouts,
                    contract_decoder=contract_decoder,
                    person_decoder=person_decoder,
                    include_extras=False,
                    staff_boundaries=staff_boundaries,
                    time_budget_s=time_budget_s * 0.65,
                    t0=t0,
                    monotonic_fn=monotonic_fn,
                )
                for st in staff_rows:
                    st_cuid = _to_int(getattr(st, "club_uid", None), None)
                    if st_cuid in candidate_club_uids and _is_first_team_manager_staff_row(st):
                        filled_club_uids.add(st_cuid)

            open_club_uids = candidate_club_uids - filled_club_uids
            if not open_club_uids:
                return {
                    "filled_club_uids": filled_club_uids,
                    "club_rep_by_uid": {},
                    "finances_by_uid": {},
                    "open_club_players": {},
                }

            # 2. Direct club_by_uid reputation lookup (0 full-table club scans)
            club_rep_by_uid: dict[int, int] = {}
            club_by_uid = getattr(ci, "club_by_uid", None) or {}
            for c_uid in open_club_uids:
                rep = _club_reputation_int(club_by_uid.get(c_uid))
                if rep is not None and rep > 0:
                    club_rep_by_uid[c_uid] = rep

            # 3. Scoped club finances for open club spans (latest monthly row per club)
            finances_by_uid: dict[int, tuple[int | None, int | None, int | None]] = {}
            open_spans = tuple(sp for sp in candidate_spans if sp.club_uid in open_club_uids)
            if open_spans and (monotonic_fn() - t0) < time_budget_s * 0.88:
                fin_layouts = find_finance_layouts(game_db_schema, save_info.build).for_clubs(ci)
                month_label_clock = resolve_finance_month_label_clock(save, clock)
                months, _sponsorships, _fin_stats = read_club_finances(
                    game_db,
                    ci,
                    open_spans,
                    clock,
                    fin_layouts,
                    False,
                    month_label_clock=month_label_clock,
                )
                for f in months:
                    f_cuid = _to_int(getattr(f, "club_uid", None), None)
                    if f_cuid not in open_club_uids:
                        continue
                    bal_raw = getattr(f, "balance", None)
                    if bal_raw is None:
                        bal_raw = getattr(f, "bank_balance", None)
                    t_raw = getattr(f, "transfer_budget_remaining", None)
                    if t_raw is None:
                        t_raw = getattr(f, "transfer_budget", None)
                    w_raw = getattr(f, "wage_budget_weekly", None)
                    if w_raw is None:
                        w_raw = getattr(f, "wage_budget", None)
                    bal = _to_int(bal_raw, None)
                    t_bud = _to_int(t_raw, None)
                    w_bud = _to_int(w_raw, None)
                    finances_by_uid[f_cuid] = (bal, t_bud, w_bud)

            # 4. Raw team_id-prefiltered player decode (max 25 per open club, early break)
            open_club_players: dict[int, list[Any]] = {uid: [] for uid in open_club_uids}
            open_team_to_club: dict[int, int] = {}
            for tid, entry in ci.team_to_club.items():
                if entry and entry[0] in open_club_uids:
                    open_team_to_club[tid] = entry[0]

            if open_team_to_club and (monotonic_fn() - t0) < time_budget_s:
                layout = pr.layout
                team_off = layout.team_id_offset
                person_layout = find_layout(
                    PersonBlockLayout, GAME_DB_SECTION, game_db_schema, save_info.build
                ).layout
                contract_layout = find_layout(
                    ContractLayout, GAME_DB_SECTION, game_db_schema, save_info.build
                ).layout
                player_decoder = build_player_decoder(
                    layout, ci, np, clock, person_layout, contract_layout, save_info.file_name
                )
                offsets = pr.record_offsets
                ambiguous = pr.ambiguous_positions
                last_pos = len(offsets) - 1
                saturated_clubs: set[int] = set()
                decoded_players = 0
                for pos, off in enumerate(offsets):
                    if pos in ambiguous:
                        continue
                    tid = u32_unpack(game_db, off + team_off)[0]
                    c_uid = open_team_to_club.get(tid)
                    if c_uid is None or c_uid in saturated_clubs:
                        continue
                    if (decoded_players & 63) == 0 and (monotonic_fn() - t0) >= time_budget_s:
                        break
                    p_obj, _ = player_decoder.decode(
                        game_db,
                        off,
                        window_end(pr, pos, db_len),
                        is_last_record=(pos == last_pos),
                        next_record_ambiguous=(pos + 1) in ambiguous,
                        suspension_entries=(),
                    )
                    decoded_players += 1
                    club_list = open_club_players[c_uid]
                    club_list.append(p_obj)
                    if len(club_list) >= 25:
                        saturated_clubs.add(c_uid)
                        if len(saturated_clubs) == len(open_club_uids):
                            break

            return {
                "filled_club_uids": filled_club_uids,
                "club_rep_by_uid": club_rep_by_uid,
                "finances_by_uid": finances_by_uid,
                "open_club_players": open_club_players,
            }
    except Exception as exc:
        record_fallback("job_vacancies_enrichment", exc)
        return None


def extract_club_injuries_fast(
    save: Any,
    club_uid: int | None,
    squad_uids: set[int],
    game_date: Any,
    state: dict[str, Any],
    *,
    format_dmy: Callable[[Any], str | None],
    injury_dedup_key: Callable[[dict[str, Any]], tuple[Any, str, str]],
    record_fallback: Callable[[str, Exception], None] = _noop_fallback,
) -> list[dict[str, Any]] | None:
    """Club-scoped direct injury_manager reader: checks squad pindex / club team_id BEFORE
    decoding dates or building 100k global InjuryRecord objects (~0.04s instead of 3.7s)."""
    _ = club_uid
    ctx = getattr(save, "_context", None)
    pindex_map = state.get("squad_pindex_map")
    if ctx is None or not pindex_map:
        return None
    try:
        from fmsave._save import INJURY_MANAGER_SECTION
        from fmsave._scan import decode_date
        from fmsave.readers.injuries import (
            _NO_TEAM,
            _typed_row_fields,
            find_injury_manager_layout,
            walk_injury_manager,
        )

        _ = _NO_TEAM

        save_info = ctx.info
        if INJURY_MANAGER_SECTION not in save_info.section_schemas:
            return []
        layout = find_injury_manager_layout(
            save_info.section_schemas.get(INJURY_MANAGER_SECTION), save_info.build
        )
        typed_fields = _typed_row_fields(layout)
        typed_stride = layout.array_strides[layout.typed_array_index]
        unpack_typed = typed_fields.fields_struct.unpack_from
        sel_idx = typed_fields.selector_index
        subj_idx = typed_fields.subject_index

        name_by_type_id: dict[int, str] = {}
        try:
            for it in save.injury_types():
                name_by_type_id[it.id] = it.name
        except Exception as exc:
            record_fallback("injuries_types", exc)

        results: list[dict[str, Any]] = []
        seen_keys: set[tuple[Any, str, str]] = set()
        with ctx.section(INJURY_MANAGER_SECTION) as section:
            walk = walk_injury_manager(section, layout, save_info.file_name)
            for row_idx in range(walk.typed_rows):
                row_off = walk.typed_offset + row_idx * typed_stride
                fv = unpack_typed(section, row_off)
                pidx = fv[sel_idx] - 1
                sp = pindex_map.get(pidx)
                if sp is None:
                    continue
                if squad_uids and sp.uid not in squad_uids:
                    continue
                inj_date = decode_date(section, row_off + layout.date_offset)
                # Typed rows store expected return date; active if return date is unset or >= game_date
                if inj_date is None or game_date is None:
                    is_active = True
                else:
                    try:
                        is_active = inj_date >= game_date
                    except TypeError:
                        is_active = True
                if not is_active:
                    continue
                type_id = fv[subj_idx]
                type_name = name_by_type_id.get(type_id) or "Injury"
                formatted_date = format_dmy(inj_date)
                row = {
                    "playerUid": sp.uid,
                    "playerName": sp.name,
                    "typeName": type_name,
                    "date": formatted_date,
                    "expectedReturn": formatted_date,
                    "severity": None,
                    "cause": None,
                    "kind": "typed",
                }
                k = injury_dedup_key(row)
                if k in seen_keys:
                    continue
                seen_keys.add(k)
                results.append(row)
                if len(results) >= 25:
                    break
        return results
    except Exception as exc:
        record_fallback("injuries", exc)
        return None


def extract_club_facilities_fast(
    save: Any,
    club_uid: int | None,
    *,
    format_facility_rating: Callable[[Any], str | None],
    record_fallback: Callable[[str, Exception], None] = _noop_fallback,
) -> dict[str, Any] | None:
    """Club-span direct facilities reader (~0.002s instead of scanning 38k clubs)."""
    ctx = getattr(save, "_context", None)
    if ctx is None or club_uid is None:
        return None
    try:
        from fmsave._save import GAME_DB_SECTION
        from fmsave.readers.facilities import find_facility_layout, read_club_facilities
        from fmsave.readers.finances import find_finance_layouts

        save_info = ctx.info
        game_db_schema = save_info.section_schemas.get(GAME_DB_SECTION)
        with ctx.section(GAME_DB_SECTION) as game_db:
            ci = ctx.club_index()
            spans = ctx.own_club_record_spans()
            our_span = next((sp for sp in spans if sp.club_uid == club_uid), None)
            our_club = ci.club_by_uid.get(club_uid)
            if our_span is None or our_club is None:
                return None

            class _MiniClubs:
                __slots__ = (
                    "clubs",
                    "table_layout",
                    "uid_by_club_index",
                    "table_row_count",
                    "record_spans",
                )

                def __init__(self, c: Any, src_ci: Any) -> None:
                    self.clubs = (c,)
                    self.table_layout = getattr(src_ci, "table_layout", None)
                    self.uid_by_club_index = getattr(src_ci, "uid_by_club_index", {})
                    self.table_row_count = getattr(src_ci, "table_row_count", 0)
                    self.record_spans = getattr(src_ci, "record_spans", ())

            last_span = spans[-1]
            facility_spans = (
                (our_span,)
                if last_span.club_uid == our_span.club_uid
                else (our_span, last_span)
            )
            fin_layouts = find_finance_layouts(game_db_schema, save_info.build).for_clubs(ci)
            fac_layout = find_facility_layout(game_db_schema, save_info.build)
            rows, _stats = read_club_facilities(
                game_db,
                _MiniClubs(our_club, ci),
                facility_spans,
                fin_layouts,
                fac_layout,
                True,
                read_fm27_grades=should_read_fm27_grades(game_db_schema, save_info.build),
                allow_calendar_variants=should_allow_calendar_variants(save_info.build),
            )
            facilities: dict[str, Any] = {}
            if rows:
                f0 = rows[0]
                corp = format_facility_rating(getattr(f0, "corporate_facilities", None))
                trn_raw = getattr(f0, "training_facilities", None)
                if trn_raw is None:
                    trn_raw = getattr(f0, "training", None)
                yth_raw = getattr(f0, "youth_facilities", None)
                if yth_raw is None:
                    yth_raw = getattr(f0, "youth", None)
                trn = format_facility_rating(trn_raw)
                yth = format_facility_rating(yth_raw)
                acad = format_facility_rating(getattr(f0, "academy_coaching", None))
                yrec = format_facility_rating(getattr(f0, "youth_recruitment", None))
                if corp:
                    facilities["corporate"] = corp
                if trn:
                    facilities["training"] = trn
                if yth:
                    facilities["youth"] = yth
                if acad:
                    facilities["academyCoaching"] = acad
                if yrec:
                    facilities["youthRecruitment"] = yrec
            return facilities
    except Exception as exc:
        record_fallback("facilities", exc)
        return None


def prefetch_fixture_gamedb_indexes(
    save: Any,
    state: dict[str, Any],
    *,
    record_fallback: Callable[[str, Exception], None] = _noop_fallback,
) -> None:
    """Capture lightweight stage_index, competition_index, and match_summary_scores
    while game_db is STILL warm in RAM so Stage 4 step_fixtures NEVER re-decompresses game_db."""
    ctx = getattr(save, "_context", None)
    if ctx is None:
        return
    try:
        from fmsave._save import GAME_DB_SECTION
        from fmsave.readers.match_summaries import (
            find_match_summary_layout,
            locate_match_summary_scores,
        )

        save_info = ctx.info
        with ctx.section(GAME_DB_SECTION) as game_db:
            if getattr(ctx, "competition_names", None):
                try:
                    save.competitions()
                except Exception as exc:
                    record_fallback("prefetch_competitions", exc)
            state["prefetched_stage_index"] = ctx.stage_index()
            state["prefetched_competition_index"] = ctx.competition_index()
            state["prefetched_stadium_index"] = None
            try:
                state["prefetched_match_summaries"] = locate_match_summary_scores(
                    game_db,
                    find_match_summary_layout(
                        save_info.section_schemas.get(GAME_DB_SECTION), save_info.build
                    ),
                )
            except Exception as exc:
                state["prefetched_match_summaries"] = None
                record_fallback("prefetch_match_summaries", exc)
    except Exception as exc:
        record_fallback("prefetch_fixture_indexes", exc)


def walk_season_stats_for_keys(
    body: bytes, layout: Any, file_name: str, wanted_keys: set[int]
) -> list[Any]:
    """Walk the season-statistics records but keep only the squad's player keys."""
    from fmsave.readers.season_stats import (
        RawSeasonRecord,
        _LIST_END,
        _RECORD_PRESENT,
        _SECTION_HEADER_BYTES,
        _SECTION_MAGIC,
        _U32,
    )

    if not body.startswith(_SECTION_MAGIC + struct.pack("<H", layout.section_schema)):
        raise ValueError("season stats header mismatch")
    end = len(body)
    line_bytes = layout.line_bytes
    line_marker = layout.line_marker
    header_bytes = layout.header_bytes
    own_slot_count = layout.own_slots
    other_slot_count = layout.other_team_slots
    lead_bytes = layout.other_team_lead_bytes

    def read_slots(position: int, count: int, keep: bool) -> tuple[tuple[int | None, ...] | None, int]:
        lines: list[int | None] | None = [] if keep else None
        for _ in range(count):
            if position >= end:
                raise ValueError("season stats slot past frame")
            if body[position] == 0:
                if lines is not None:
                    lines.append(None)
                position += 1
            elif body.startswith(line_marker, position) and position + line_bytes <= end:
                if lines is not None:
                    lines.append(position)
                position += line_bytes
            else:
                raise ValueError(f"{file_name}: season stats slot is invalid")
        return (tuple(lines) if lines is not None else None), position

    def read_count(position: int, maximum: int) -> int:
        if position + 4 > end:
            raise ValueError("season stats count past frame")
        count = _U32.unpack_from(body, position)[0]
        if count > maximum:
            raise ValueError("season stats count above maximum")
        return count

    records: list[Any] = []
    position = _SECTION_HEADER_BYTES
    while True:
        if position >= end:
            raise ValueError("season stats records past frame")
        marker = body[position]
        if marker == _LIST_END:
            break
        if marker != _RECORD_PRESENT or position + 1 + 4 + header_bytes > end:
            raise ValueError(f"{file_name}: season stats record header invalid")
        key = _U32.unpack_from(body, position + 1)[0]
        keep = key in wanted_keys
        position += 1 + 4 + header_bytes
        own_lines, position = read_slots(position, own_slot_count, keep)
        position += layout.block_bytes
        other_count = read_count(position, layout.maximum_other_teams)
        position += 4
        other_teams: list[tuple[int, tuple[int | None, ...]]] = []
        for _ in range(other_count):
            team_at = position + lead_bytes
            if team_at + 4 > end:
                raise ValueError("season stats team id past frame")
            team_id = _U32.unpack_from(body, team_at)[0] if keep else 0
            team_lines, position = read_slots(team_at + 4, other_slot_count, keep)
            if keep:
                other_teams.append((team_id, team_lines or ()))
        item_count = read_count(position, layout.maximum_rating_items)
        position += 4 + item_count * layout.rating_item_bytes
        if position >= end:
            raise ValueError("season stats form list past frame")
        form_entries = body[position]
        if form_entries > layout.maximum_form_entries:
            raise ValueError("season stats form list too long")
        position += 1 + form_entries * layout.form_entry_bytes
        if keep:
            records.append(RawSeasonRecord(key, own_lines or (), tuple(other_teams)))
    footer_end = position + 1 + layout.footer_bytes
    if footer_end != end:
        raise ValueError(f"{file_name}: season stats footer mismatch")
    return records


def read_season_stats_records_for_keys(
    container_index: Any, layout: Any, wanted_keys: set[int]
) -> tuple[bytes, list[Any]]:
    from fmsave._container import read_chosen_region_frames, region_frame_heads
    from fmsave.readers._common import SPAN_REGION
    from fmsave.readers.season_stats import _SECTION_MAGIC

    header = _SECTION_MAGIC + struct.pack("<H", layout.section_schema)
    candidates = [
        span
        for span, head in region_frame_heads(container_index, SPAN_REGION, len(header))
        if head == header
    ]
    if not candidates:
        raise ValueError("no season stats frame found")
    accepted: tuple[bytes, list[Any]] | None = None
    first_error: Exception | None = None
    for body in read_chosen_region_frames(container_index, SPAN_REGION, candidates):
        try:
            parsed = walk_season_stats_for_keys(
                body, layout, container_index.file_name, wanted_keys
            )
        except (ValueError, IndexError, struct.error) as exc:
            if first_error is None:
                first_error = exc
            continue
        if accepted is not None:
            raise ValueError("2 frames each walk as season stats")
        accepted = (body, parsed)
    if accepted is None:
        if first_error is not None:
            raise first_error
        raise ValueError("no season stats frame walked")
    return accepted


def extract_club_season_stats_fast(
    save: Any,
    state: dict[str, Any],
    *,
    read_records_fn: Callable[[Any, Any, set[int]], tuple[bytes, list[Any]]] | None = None,
    record_fallback: Callable[[str, Exception], None] = _noop_fallback,
    time_budget_s: float | None = None,
    monotonic_fn: Callable[[], float] = time.monotonic,
) -> list[Any] | None:
    """Club- and shortlist-scoped direct season_stats reader: decodes managed squad,
    loans out, and recruitment targets in one bounded pass."""
    squad_pindex_map = state.get("squad_pindex_map") or {}
    target_pindex_map = state.get("target_pindex_map") or {}
    former_pindex_map = state.get("former_pindex_map") or {}
    pindex_map: dict[int, Any] = {**former_pindex_map, **target_pindex_map, **squad_pindex_map}
    club_refs = state.get("club_index_refs")
    container_index = getattr(save, "_container_index", None)
    ctx = getattr(save, "_context", None)
    if not pindex_map or not club_refs or container_index is None or ctx is None:
        return None
    reader_fn = read_records_fn or read_season_stats_records_for_keys
    t0 = monotonic_fn()
    try:
        from fmsave.models import PlayerSeasonStats, SeasonStatsKind
        from fmsave.readers import season_stats as _season_stats_reader
        from fmsave.readers.season_stats import (
            _GOALS_POSITION,
            _MINUTES_SINCE_GOAL_POSITION,
            _club_fields,
            _decode,
            _line_readers,
            find_season_stats_layout,
        )

        tackles_attempted_pos = getattr(_season_stats_reader, "_TACKLES_ATTEMPTED_POSITION", None)
        tackles_completed_pos = getattr(_season_stats_reader, "_TACKLES_COMPLETED_POSITION", None)
        xgp_pos = getattr(_season_stats_reader, "_XGP_POSITION", None)
        goals_allowed_pos = getattr(_season_stats_reader, "_GOALS_ALLOWED_POSITION", None)

        layout = find_season_stats_layout(ctx.info.build)
        gk_xg_offsets = getattr(layout, "goalkeeper_xg_offsets", None)
        u16_unpack = struct.Struct("<H").unpack_from
        gk_penalty_counts = bool(getattr(layout, "goalkeeper_penalty_counts", False))
        supports_penalty_kwargs = (
            gk_penalty_counts
            or hasattr(PlayerSeasonStats, "penalties_faced")
            or (
                hasattr(PlayerSeasonStats, "__dataclass_fields__")
                and "penalties_faced" in PlayerSeasonStats.__dataclass_fields__
            )
        )
        wanted_keys = {int(pidx) + 1 for pidx in pindex_map}
        body, records = reader_fn(container_index, layout, wanted_keys)
        outfield_reader, goalkeeper_reader = _line_readers(layout)
        slot_kinds = tuple(SeasonStatsKind(kind) for kind in layout.slot_kinds)
        rating_scale = layout.rating_scale
        team_to_club, club_by_uid = club_refs

        rows: list[Any] = []
        keys_seen: set[int] = set()
        for rec_idx, record in enumerate(records):
            if (
                time_budget_s is not None
                and (rec_idx & 63) == 0
                and (monotonic_fn() - t0) >= time_budget_s
            ):
                break
            pidx = record.key - 1
            player = pindex_map.get(pidx)
            if player is None or record.key in keys_seen:
                continue
            keys_seen.add(record.key)
            line_reader = goalkeeper_reader if player.goalkeeper else outfield_reader
            teams = [(player.team_id, record.own_lines), *record.other_teams]
            for team_id, team_lines in teams:
                c_uid, c_name, c_short, t_slot = _club_fields(
                    team_id, team_to_club, club_by_uid
                )
                for slot, line in enumerate(team_lines):
                    if line is None:
                        continue
                    kind = slot_kinds[slot]
                    values = line_reader.struct_object.unpack_from(
                        body, line + line_reader.start_offset
                    )
                    decoded = _decode(values, line_reader, rating_scale)
                    if (
                        player.goalkeeper
                        and gk_xg_offsets is not None
                        and xgp_pos is not None
                        and goals_allowed_pos is not None
                    ):
                        conceded_offset, performance_offset = gk_xg_offsets
                        performance_xg = u16_unpack(body, line + performance_offset)[0]
                        if (
                            not performance_xg
                            and not decoded[xgp_pos]
                            and not u16_unpack(body, line + conceded_offset)[0]
                        ):
                            decoded[xgp_pos] = None
                        else:
                            decoded[xgp_pos] = (
                                performance_xg - 100 * decoded[goals_allowed_pos]
                            ) / 100
                    penalties_faced = None
                    penalties_saved = None
                    if (
                        player.goalkeeper
                        and gk_penalty_counts
                        and tackles_attempted_pos is not None
                        and tackles_completed_pos is not None
                    ):
                        penalties_faced = decoded[tackles_attempted_pos]
                        penalties_saved = decoded[tackles_completed_pos]
                        decoded[tackles_attempted_pos] = None
                        decoded[tackles_completed_pos] = None
                    minutes_since_goal = decoded.pop(_MINUTES_SINCE_GOAL_POSITION)
                    if kind is not SeasonStatsKind.OVERALL or not decoded[_GOALS_POSITION]:
                        minutes_since_goal = None
                    extra_kwargs: dict[str, Any] = {
                        "minutes_since_last_goal": minutes_since_goal,
                    }
                    if supports_penalty_kwargs:
                        extra_kwargs["penalties_faced"] = penalties_faced
                        extra_kwargs["penalties_saved"] = penalties_saved
                    rows.append(
                        PlayerSeasonStats(
                            player.uid,
                            player.name,
                            kind,
                            team_id,
                            c_uid,
                            c_name,
                            c_short,
                            t_slot,
                            *decoded,
                            **extra_kwargs,
                        )
                    )
            if len(keys_seen) >= len(pindex_map):
                break
        return rows
    except Exception as exc:
        record_fallback("season_stats", exc)
        return None


def extract_club_match_stats_fast(
    save: Any,
    state: dict[str, Any],
    *,
    format_iso: Callable[[Any], str | None],
    format_match_position_code: Callable[..., str | None],
    record_fallback: Callable[[str, Exception], None] = _noop_fallback,
) -> dict[str, list[dict[str, Any]]] | None:
    """Club-scoped direct player_match_stats reader: scans ONLY managed squad byte windows."""
    match_windows = state.get("squad_match_windows")
    club_refs = state.get("club_index_refs")
    ctx = getattr(save, "_context", None)
    game_date = state.get("game_date")
    if not match_windows or not club_refs or ctx is None or game_date is None:
        return None
    try:
        from fmsave._save import GAME_DB_SECTION
        from fmsave._scan import decode_date
        from fmsave.readers import matches as _matches_reader
        from fmsave.readers.matches import (
            MISSING_REFERENCE,
            _match_search,
            _read_match_record,
            find_match_record_layout,
        )

        save_info = ctx.info
        layout = find_match_record_layout(
            save_info.section_schemas.get(GAME_DB_SECTION), save_info.build
        )
        if not layout.nonempty_supported:
            return {}
        search = _match_search(layout, game_date.year)
        _pos_labels_fn = getattr(_matches_reader, "_position_labels", None)
        _pos_bits = getattr(layout, "position_bits", None)
        pos_labels = _pos_labels_fn(_pos_bits) if callable(_pos_labels_fn) and _pos_bits else None
        team_to_club, club_by_uid = club_refs
        rating_scale = layout.rating_scale

        out: dict[str, list[dict[str, Any]]] = {}

        def _walk_child_local(game_db: bytes, first_at: int, count: int, end: int) -> tuple[list[Any], int] | None:
            if count > (end - first_at) // search.header_bytes:
                return None
            at = first_at
            recs = []
            for _ in range(count):
                decoded = _read_match_record(game_db, at, search, end)
                if decoded is None:
                    return None
                rec, size = decoded
                at += size
                if (
                    game_date.year - layout.years_before_clock
                    <= rec.date.year
                    <= game_date.year + layout.years_after_clock
                    and search.lowest_team_id <= rec.opponent_team_id <= search.highest_team_id
                    and search.lowest_competition_id <= rec.competition_id <= search.highest_competition_id
                ):
                    recs.append(rec)
            return recs, at

        with ctx.section(GAME_DB_SECTION) as game_db:
            db_len = len(game_db)
            for _pos_idx, (cur_off, nxt_off, p_uid, _sp) in match_windows.items():
                owned_start = max(0, cur_off - search.owner_back_offset)
                end = (
                    max(owned_start, nxt_off - search.owner_back_offset)
                    if nxt_off >= 0
                    else db_len
                )
                cursor = owned_start
                player_recs = []
                while cursor < end:
                    hit = search.parent_pattern.search(game_db, cursor, end)
                    if hit is None:
                        break
                    parent_at = hit.start()
                    cursor = parent_at + 1
                    list_at = parent_at + layout.parent_header_bytes
                    first_at = list_at + search.list_header_bytes
                    if first_at + search.header_bytes > end:
                        continue
                    if decode_date(game_db, first_at + search.date_offset) is None:
                        continue
                    first_header = search.header_struct.unpack_from(game_db, first_at)
                    if not (
                        search.lowest_team_id
                        <= first_header[search.opponent_team_id_index]
                        <= search.highest_team_id
                    ):
                        continue
                    first_comp = first_header[search.competition_id_index]
                    if not (
                        0 <= first_comp <= search.highest_competition_id
                        or first_comp == MISSING_REFERENCE
                    ):
                        continue
                    child_count = game_db[parent_at + layout.parent_count_offset]
                    recs_batch = []
                    ok = True
                    for _ in range(child_count):
                        if (
                            list_at + search.list_header_bytes > end
                            or game_db[list_at : list_at + 2] not in layout.list_markers
                        ):
                            ok = False
                            break
                        _team, cnt = search.list_header_struct.unpack_from(game_db, list_at)
                        if cnt == 0:
                            ok = False
                            break
                        walked = _walk_child_local(
                            game_db, list_at + search.list_header_bytes, cnt, end
                        )
                        if walked is None:
                            ok = False
                            break
                        child_recs, list_at = walked
                        recs_batch.extend(child_recs)
                        cursor = list_at
                    if ok and recs_batch:
                        cursor = list_at
                        player_recs.extend(recs_batch)

                season_start = (
                    date(game_date.year if game_date.month >= 7 else game_date.year - 1, 7, 1)
                    if game_date is not None
                    else None
                )
                comp_name_map = state.get("comp_name_by_id") or {}
                uid_key = str(p_uid)
                for rec in player_recs:
                    if not getattr(rec, "has_stats", True):
                        continue
                    if season_start is not None and getattr(rec, "date", None) is not None and rec.date < season_start:
                        continue
                    comp_id = getattr(rec, "competition_id", None)
                    if not is_competitive_match_record(
                        comp_id,
                        comp_name_map,
                        missing_reference=MISSING_REFERENCE,
                    ):
                        continue
                    raw_rating = getattr(rec, "rating_raw", None)
                    if raw_rating is not None:
                        if raw_rating <= 0:
                            continue
                        rating_v = (
                            float(raw_rating) / float(rating_scale)
                            if (rating_scale is not None and rating_scale > 0)
                            else float(raw_rating)
                        )
                    else:
                        prescaled_rating = getattr(rec, "rating", None)
                        if prescaled_rating is None or prescaled_rating <= 0:
                            continue
                        rating_v = float(prescaled_rating)
                    if rating_v <= 0 or rating_v > 10.5:
                        continue
                    opp_name = ""
                    opp_entry = team_to_club.get(rec.opponent_team_id)
                    if opp_entry is not None:
                        opp_club = club_by_uid.get(opp_entry[0])
                        if opp_club is not None:
                            opp_name = getattr(opp_club, "name", None) or getattr(opp_club, "short_name", None) or ""
                    entry: dict[str, Any] = {
                        "date": format_iso(rec.date) or "",
                        "rating": round(rating_v, 2),
                        "goals": _to_int(getattr(rec, "goals", None), 0) or 0,
                        "assists": _to_int(getattr(rec, "assists", None), 0) or 0,
                        "opponent": str(opp_name),
                        "minutes": _to_int(getattr(rec, "minutes", None), 0) or 0,
                        "_compId": comp_id,
                    }
                    pos_code = format_match_position_code(
                        position_mask=getattr(rec, "position_mask", None),
                        position_labels=pos_labels,
                    )
                    if pos_code:
                        entry["position"] = pos_code
                    out.setdefault(uid_key, []).append(entry)
        return out
    except Exception as exc:
        record_fallback("match_stats", exc)
        return None


def parse_history_index_for_selectors(
    body: bytes, layout: Any, wanted_selectors: set[int]
) -> tuple[dict[int, tuple[int, ...]], int]:
    """Walk the history index but materialise only the selectors the squad uses."""
    if not body.startswith(layout.index_header):
        raise ValueError("history index header mismatch")
    from fmsave.readers.season_history import _ABSENT

    position = len(layout.index_header)
    end = len(body)

    def u32() -> int:
        nonlocal position
        if position + 4 > end:
            raise ValueError("history index word past frame")
        value = struct.unpack_from("<I", body, position)[0]
        position += 4
        return value

    singles_count = u32()
    if singles_count > (end - position) // 4:
        raise ValueError("history index singles past frame")
    position += singles_count * 4

    list_count = u32()
    if list_count > (end - position) // 4:
        raise ValueError("history index list count past frame")
    wanted = sorted(wanted_selectors)
    max_selector = wanted[-1] if wanted else -1
    lists: dict[int, tuple[int, ...]] = {}
    for selector in range(list_count):
        if selector > max_selector:
            return lists, list_count
        count = u32()
        if count > (end - position) // 4:
            raise ValueError("history index list past frame")
        if selector in wanted_selectors:
            values: list[int] = []
            previous = 0
            for _ in range(count):
                value = u32()
                values.append((value + previous) & _ABSENT)
                previous = value
            lists[selector] = tuple(values)
        else:
            position += count * 4

    free_count = u32()
    if free_count > (end - position) // 4:
        raise ValueError("history index free list past frame")
    position += free_count * 4
    if u32() != layout.unit_bytes:
        raise ValueError("history index unit size mismatch")
    if body[position:] != layout.footer:
        raise ValueError("history index footer mismatch")
    return lists, list_count


def read_section_prefix(
    container_index: Any,
    name: str,
    min_bytes: int,
    *,
    record_fallback: Callable[[str, Exception], None] = _noop_fallback,
) -> bytes | None:
    """Decompress only the front of a listed section, up to `min_bytes`."""
    entry = container_index.sections.get(name)
    if entry is None or min_bytes <= 0:
        return None
    try:
        from fmsave._container import open_verified, read_exact, zstd

        with open_verified(container_index) as save_file:
            compressed = read_exact(
                save_file,
                entry.frame_offset,
                entry.compressed_size,
                container_index.file_name,
            )
        decompressor = zstd.ZstdDecompressor()
        return decompressor.decompress(compressed, max_length=min_bytes)
    except Exception as exc:
        record_fallback("season_history_prefix", exc)
        return None


def read_history_index_for_selectors(
    container_index: Any, layout: Any, wanted_selectors: set[int]
) -> tuple[dict[int, tuple[int, ...]], int]:
    from fmsave._container import read_chosen_region_frames, region_frame_heads
    from fmsave._save import SPAN_REGION

    header = layout.index_header
    candidates = [
        span
        for span, head in region_frame_heads(container_index, SPAN_REGION, len(header))
        if head == header
    ]
    accepted: tuple[dict[int, tuple[int, ...]], int] | None = None
    first_error: Exception | None = None
    for body in read_chosen_region_frames(container_index, SPAN_REGION, candidates):
        try:
            parsed = parse_history_index_for_selectors(body, layout, wanted_selectors)
        except (ValueError, IndexError, struct.error) as exc:
            if first_error is None:
                first_error = exc
            continue
        if accepted is not None:
            raise ValueError("2 frames each walk as the history index")
        accepted = parsed
    if accepted is None:
        if first_error is not None:
            raise first_error
        raise ValueError("no history index frame found")
    return accepted


def extract_club_season_history_fast(
    save: Any,
    state: dict[str, Any],
    *,
    normalize_stat_kind: Callable[[Any], str],
    aggregate_competitive_season_history: Callable[[list[tuple[int, str, str, int, int, int, int, float]]], list[dict[str, Any]]],
    read_history_index_fn: Callable[[Any, Any, set[int]], tuple[dict[int, tuple[int, ...]], int]] | None = None,
    read_section_prefix_fn: Callable[[Any, str, int], bytes | None] | None = None,
    record_fallback: Callable[[str, Exception], None] = _noop_fallback,
) -> dict[str, list[dict[str, Any]]] | None:
    """Club-scoped direct player_season_history reader."""
    players_by_uid = state.get("squad_season_players_by_uid")
    selectors = state.get("squad_history_selectors")
    omitted_selectors = state.get("squad_omitted_history_selectors") or frozenset()
    club_refs = state.get("club_index_refs")
    container_index = getattr(save, "_container_index", None)
    ctx = getattr(save, "_context", None)
    if (
        not players_by_uid
        or not selectors
        or not club_refs
        or container_index is None
        or ctx is None
    ):
        return None
    index_reader = read_history_index_fn or read_history_index_for_selectors
    prefix_reader = read_section_prefix_fn or (
        lambda ci, name, n: read_section_prefix(ci, name, n, record_fallback=record_fallback)
    )
    try:
        from fmsave._save import ARCHIVE_SECTION
        from fmsave.models import SeasonStatsKind
        from fmsave.readers.season_history import (
            _ABSENT,
            _METADATA,
            find_history_layout,
        )
        from fmsave.readers.season_stats import (
            _club_fields as season_club_fields,
            decode_season_line,
            find_season_stats_layout,
        )

        if ARCHIVE_SECTION not in container_index.sections:
            return {}
        layout = find_history_layout(ctx.info.build)
        stat_layout = find_season_stats_layout(ctx.info.build)
        wanted_selectors = {
            int(selector)
            for selector in selectors.values()
            if isinstance(selector, int) and selector >= 0
        }
        lists_by_selector, list_count = index_reader(
            container_index, layout, wanted_selectors
        )
        header_bytes = len(layout.archive_header)
        kinds = tuple(SeasonStatsKind(name) for name in layout.kind_names)
        team_to_club, club_by_uid = club_refs

        out: dict[str, list[dict[str, Any]]] = {}
        prefix_bytes = header_bytes + max(
            (max(offsets) for offsets in lists_by_selector.values() if offsets), default=0
        ) + 152
        archive = prefix_reader(container_index, ARCHIVE_SECTION, prefix_bytes)
        if archive is None or len(archive) < prefix_bytes:
            with ctx.section(ARCHIVE_SECTION) as full_archive:
                archive = full_archive
        if not archive.startswith(layout.archive_header):
            return None
        arch_len = len(archive)
        for uid, player in players_by_uid.items():
            selector = selectors.get(uid, _ABSENT)
            if (
                selector == _ABSENT
                or selector in omitted_selectors
                or not (0 <= selector < list_count)
            ):
                continue
            offsets = lists_by_selector.get(selector)
            if not offsets:
                continue
            uid_key = str(uid)
            raw_rows: list[tuple[int, str, str, int, int, int, int, float]] = []
            for offset in offsets:
                at = header_bytes + offset
                if at + 152 > arch_len:
                    continue
                kind_idx = archive[at + 31]
                kind_val = (
                    normalize_stat_kind(kinds[kind_idx])
                    if kind_idx < len(kinds)
                    else ""
                )
                team_id, _comp, _unk, year = _METADATA.unpack_from(archive, at + 1)
                team_id = None if team_id == _ABSENT else team_id
                _c_uid, c_name, _c_short, _t_slot = season_club_fields(
                    team_id, team_to_club, club_by_uid
                )
                line = bytearray(stat_layout.line_bytes)
                line[:2] = stat_layout.line_marker
                line[2:6] = archive[at + 13 : at + 17]
                line[6:11] = archive[at + 24 : at + 29]
                line[11:14] = archive[at + 17 : at + 20]
                line[14] = archive[at + 29]
                line[15:19] = archive[at + 20 : at + 24]
                line[19:139] = archive[at + 32 : at + 152]
                decoded = decode_season_line(bytes(line), 0, player.goalkeeper, stat_layout)
                starts = _to_int(decoded[0], 0) or 0
                subs = _to_int(decoded[1], 0) or 0
                rated_apps = _to_int(decoded[3], 0) or 0
                avg_rat = _to_float(decoded[4], 0.0) or 0.0
                goals = _to_int(decoded[6], 0) or 0
                assists = _to_int(decoded[7], 0) or 0
                raw_rows.append((
                    _to_int(year, 0) or 0,
                    str(c_name or "Club"),
                    kind_val,
                    starts + subs,
                    rated_apps,
                    goals,
                    assists,
                    avg_rat,
                ))
            merged = aggregate_competitive_season_history(raw_rows)
            if merged:
                out[uid_key] = merged
        return out
    except Exception as exc:
        record_fallback("season_history", exc)
        return None


def extract_club_fixtures_fast(
    save: Any,
    club_uid: int | None,
    state: dict[str, Any],
    *,
    resolve_club_team_ids: Callable[[Any, int | None], set[int]] = _default_resolve_club_team_ids,
    record_fallback: Callable[[str, Exception], None] = _noop_fallback,
) -> list[Any] | None:
    """Club-scoped direct fixture extractor."""
    ctx = getattr(save, "_context", None)
    if ctx is None or club_uid is None:
        return None
    try:
        from fmsave._frozen import FrozenMapping
        from fmsave._layouts import FixtureCalendarLayout, find_layout
        from fmsave._save import SPAN_REGION
        from fmsave._scan import decode_date
        from fmsave.models.fixtures import Fixture
        from fmsave.readers.fixtures import (
            _DATE_WORDS,
            _club_fields,
            _split_span,
            kick_off_time_of,
        )
        from fmsave.readers.results import find_result_layout

        save_info = ctx.info
        club_index = ctx.club_index()
        stage_index = state.get("prefetched_stage_index") or ctx.stage_index()
        competition_index = state.get("prefetched_competition_index") or ctx.competition_index()
        stadium_index = state.get("prefetched_stadium_index")
        summaries = state.get("prefetched_match_summaries")
        calendar = find_layout(FixtureCalendarLayout, SPAN_REGION, None, save_info.build)
        layout = calendar.layout

        span_records = ctx.span_records()
        cache_offsets = frozenset(span_records.fixture_cache_offsets)
        split_span = _split_span(span_records.fixtures, layout.cluster_gap_bytes, cache_offsets)
        kept_records = split_span.kept
        if kept_records:
            anchor_offsets = {record.span_offset for record in kept_records}
            recovered: dict[int, Any] = {}
            for continuation in span_records.fixture_continuations:
                if (
                    continuation.left_offset in anchor_offsets
                    and continuation.right_offset in anchor_offsets
                ):
                    for record in continuation.fixtures:
                        if (
                            continuation.left_offset < record.span_offset < continuation.right_offset
                            and record.span_offset not in cache_offsets
                        ):
                            recovered.setdefault(record.span_offset, record)
            for anchor in kept_records:
                recovered.pop(anchor.span_offset, None)
            if recovered:
                kept_records = tuple(
                    sorted((*kept_records, *recovered.values()), key=lambda r: r.span_offset)
                )

        state["span_kept_fixtures"] = kept_records

        team_to_club = club_index.team_to_club
        club_by_uid = club_index.club_by_uid
        stage_by_id = stage_index.stage_by_id
        name_for = competition_index.name_for
        uid_by_ordinal = stadium_index.uid_by_ordinal if stadium_index is not None else {}
        name_by_ordinal = (
            {row.ordinal: row.name for row in stadium_index.rows if row.name is not None}
            if stadium_index is not None
            else {}
        )
        round_index_none_value = layout.round_index_none_value

        first_team_ids: set[int] = set()
        first_tid = state.get("first_team_id")
        if first_tid is not None:
            first_team_ids.add(int(first_tid))
        for tid, entry in team_to_club.items():
            if entry and entry[0] == club_uid and entry[1] in (None, 0):
                first_team_ids.add(int(tid))
        if not first_team_ids:
            first_team_ids = set(state.get("club_team_ids") or resolve_club_team_ids(club_index, club_uid))
        if not first_team_ids:
            return None

        club_raw = [
            rec for rec in kept_records
            if rec.home_team_id in first_team_ids or rec.away_team_id in first_team_ids
        ]

        played_by_offset: dict[int, bool | None] = {}
        club_raw_offsets = {rec.span_offset for rec in club_raw}
        for presence in span_records.fixture_presence:
            if presence.span_offset not in club_raw_offsets:
                continue
            if (
                presence.span_offset in played_by_offset
                and played_by_offset[presence.span_offset] != presence.played
            ):
                played_by_offset[presence.span_offset] = None
            else:
                played_by_offset[presence.span_offset] = presence.played

        built_pairs: list[tuple[Any, int]] = []
        for raw_fixture in club_raw:
            kick_off_date = decode_date(
                _DATE_WORDS.pack(raw_fixture.packed_kick_off, raw_fixture.kick_off_year), 0
            )
            kick_off_time = kick_off_time_of(raw_fixture.packed_kick_off, layout)
            home_club = team_to_club.get(raw_fixture.home_team_id)
            away_club = team_to_club.get(raw_fixture.away_team_id)
            home_uid, home_name, home_short_name, home_slot = _club_fields(home_club, club_by_uid)
            away_uid, away_name, away_short_name, away_slot = _club_fields(away_club, club_by_uid)
            is_home = home_uid == club_uid and home_slot in (None, 0)
            is_away = away_uid == club_uid and away_slot in (None, 0)
            if not (is_home or is_away):
                continue
            stage_id = raw_fixture.stage_id
            stage = None if stage_id is None else stage_by_id.get(stage_id)
            competition_id = None if stage is None else stage.competition_id
            owned_played = played_by_offset.get(raw_fixture.span_offset)
            played = raw_fixture.played if owned_played is None else owned_played
            stored_round_index = raw_fixture.round_index
            stadium_ordinal = raw_fixture.stadium_ordinal
            fx = Fixture(
                stage_id=stage_id,
                competition_id=competition_id,
                competition_name=name_for(competition_id),
                round=None if stage is None else stage.round,
                round_index=(
                    None if stored_round_index == round_index_none_value else stored_round_index
                ),
                date=kick_off_date,
                kick_off_time=kick_off_time,
                season_start_year=raw_fixture.season_start_year,
                home_team_id=raw_fixture.home_team_id,
                home_club_uid=home_uid,
                home_club_name=home_name,
                home_club_short_name=home_short_name,
                home_team_slot=home_slot,
                away_team_id=raw_fixture.away_team_id,
                away_club_uid=away_uid,
                away_club_name=away_name,
                away_club_short_name=away_short_name,
                away_team_slot=away_slot,
                home_goals=None,
                away_goals=None,
                played=played,
                is_neutral_venue=None,
                stadium_uid=(
                    None if stadium_ordinal is None else uid_by_ordinal.get(stadium_ordinal)
                ),
                stadium_name=(
                    None if stadium_ordinal is None else name_by_ordinal.get(stadium_ordinal)
                ),
                referee_id=raw_fixture.referee_id if played and calendar.exact else None,
                match_rules_template=raw_fixture.match_rules_template,
                unknown=FrozenMapping({
                    "date2": raw_fixture.date2,
                    "phase": raw_fixture.phase,
                    "leg": raw_fixture.leg,
                    "r39_42": raw_fixture.r39_42,
                    "r47_54": raw_fixture.r47_54,
                }),
            )
            built_pairs.append((fx, raw_fixture.span_offset))

        built_pairs.sort(
            key=lambda pair: (
                pair[0].date or date(1900, 1, 1),
                pair[0].kick_off_time or dt_time(0, 0),
                pair[1],
            )
        )
        if not built_pairs:
            return []

        fixtures_tuple = tuple(p[0] for p in built_pairs)
        offsets_tuple = tuple(p[1] for p in built_pairs)
        scored, _res_stats = save._scored_fixtures(
            fixtures_tuple,
            span_records,
            stage_index,
            find_result_layout(save_info.build),
            summaries=summaries,
            fixture_offsets=offsets_tuple,
        )
        return list(scored)
    except Exception as exc:
        record_fallback("fixtures", exc)
        return None


_ZSTD_FRAME_MAGIC = b"\x28\xb5\x2f\xfd"


def _resolve_zstd_module() -> Any | None:
    """Resolve Zstd module from Python 3.14 stdlib `compression.zstd` or `fmsave._container`."""
    try:
        from compression import zstd as stdlib_zstd

        return stdlib_zstd
    except ImportError:
        pass
    try:
        from fmsave._container import zstd as container_zstd

        return container_zstd
    except ImportError:
        return None


def _decompress_match_report_prefix(
    frame: bytes | memoryview,
    max_bytes: int,
    *,
    zstd_mod: Any | None = None,
) -> bytes | None:
    """Decompress only the front `max_bytes` of a Zstd or zlib/deflate match report payload.

    Returns `None` on unfamiliar codecs, mock payloads, or decompression errors so the caller
    can fall back transparently to full `_decompress`.
    """
    if max_bytes <= 0 or len(frame) < 2:
        return None
    if len(frame) >= 4 and bytes(frame[:4]) == _ZSTD_FRAME_MAGIC:
        mod = zstd_mod if zstd_mod is not None else _resolve_zstd_module()
        if mod is None:
            return None
        zstd_err = getattr(mod, "ZstdError", ValueError)
        try:
            decompressor = mod.ZstdDecompressor()
            prefix = decompressor.decompress(frame, max_length=max_bytes)
        except (zstd_err, ValueError, TypeError):
            return None
        return prefix if isinstance(prefix, bytes) and prefix else None
    b0 = frame[0]
    b1 = frame[1]
    if (b0 & 0x0F) == 8 and (b0 >> 4) <= 7 and (((b0 << 8) | b1) % 31) == 0:
        try:
            decompressor = zlib.decompressobj()
            prefix = decompressor.decompress(frame, max_bytes)
        except (zlib.error, ValueError, TypeError):
            return None
        return prefix if isinstance(prefix, bytes) and prefix else None
    return None


def extract_club_team_match_stats_fast(
    save: Any,
    first_team_id: int | None,
    *,
    budget_sec: float = 20.0,
    record_warning: Callable[[str], None] = _noop_warning,
    record_fallback: Callable[[str, Exception], None] = _noop_fallback,
    memoryview_fn: Any = memoryview,
) -> list[Any] | None:
    """Club-scoped direct team_match_stats reader."""
    ctx = getattr(save, "_context", None)
    if ctx is None or first_team_id is None:
        return None
    try:
        from fmsave._layouts import MatchReportLayout, find_layout
        from fmsave._save import MATCH_REPORTS_SECTION
        from fmsave.models.team_match_stats import TeamMatchStats
        from fmsave.readers.team_match_stats import (
            _decompress,
            _header,
            _possession,
            _shares_half_up,
            _squads,
            _team_values,
            index_entries,
        )

        info = ctx.info
        schema = info.section_schemas.get(MATCH_REPORTS_SECTION)
        if schema is None:
            return []
        match = find_layout(MatchReportLayout, MATCH_REPORTS_SECTION, schema, info.build)
        layout = match.layout
        check_borrowed = not match.exact or not info.known_build

        scan_t0 = time.monotonic()
        framed: list[tuple[Any, bool, dict[str, Any], dict[str, Any]]] = []
        key_counts: Counter[Any] = Counter()
        trailing_walks = 0
        budget_reached = False
        zstd_mod = _resolve_zstd_module()
        team_search_start = getattr(layout, "team_search_start", None)
        team_entry_bytes = getattr(layout, "team_entry_bytes", None)
        prefix_bytes = (
            max(
                512,
                int(team_search_start) * 4
                + (int(team_entry_bytes) * 2 if isinstance(team_entry_bytes, int) else 64),
            )
            if isinstance(team_search_start, int) and team_search_start > 0
            else 512
        )

        with ctx.section(MATCH_REPORTS_SECTION) as section:
            entries = index_entries(section, layout, info.file_name, check_borrowed=check_borrowed)
            if not isinstance(entries, (list, tuple)):
                entries = list(entries)
            max_expansion = getattr(layout, "maximum_expansion", None)
            max_report_bytes = getattr(layout, "maximum_report_bytes", None)
            if isinstance(max_report_bytes, int) and max_report_bytes > 0:
                prefix_bytes = min(prefix_bytes, max_report_bytes)
            expansion_budget = (
                int(max_expansion) * len(section) + int(max_report_bytes)
                if isinstance(max_expansion, int) and isinstance(max_report_bytes, int)
                else None
            )
            expanded_bytes = 0
            view = memoryview_fn(section)
            try:
                for idx, (start, size) in enumerate(reversed(entries)):
                    if (idx & 255) == 0 and idx > 0 and (time.monotonic() - scan_t0) >= budget_sec:
                        budget_reached = True
                        break
                    chunk = view[start : start + size]
                    prefix = _decompress_match_report_prefix(
                        chunk, prefix_bytes, zstd_mod=zstd_mod
                    )
                    if prefix is not None:
                        prefix_header = _header(prefix, layout)
                        if (
                            prefix_header is not None
                            and prefix_header.home_team_id != first_team_id
                            and prefix_header.away_team_id != first_team_id
                        ):
                            if expansion_budget is not None:
                                expanded_bytes += len(prefix)
                                if expanded_bytes > expansion_budget:
                                    record_warning(
                                        "team_match_stats: decompression expansion budget reached"
                                    )
                                    break
                            continue
                    report = _decompress(chunk, layout)
                    if report is None:
                        continue
                    if expansion_budget is not None:
                        expanded_bytes += len(report)
                        if expanded_bytes > expansion_budget:
                            record_warning("team_match_stats: decompression expansion budget reached")
                            break
                    header = _header(report, layout)
                    if header is None:
                        continue
                    if header.home_team_id != first_team_id and header.away_team_id != first_team_id:
                        continue
                    record_layout = next(
                        (cand for prefix, cand in layout.record_variants if report.startswith(prefix)),
                        layout,
                    )
                    squads = _squads(report, record_layout, layout.anchor_run)
                    if squads is None:
                        continue
                    if getattr(squads, "trailing_walk", False):
                        trailing_walks += 1
                    try:
                        home = _team_values(report, squads.home, squads.detailed, record_layout)
                        away = _team_values(report, squads.away, squads.detailed, record_layout)
                    except struct.error:
                        continue
                    key_counts[header] += 1
                    framed.append((header, squads.detailed, home, away))
            finally:
                view.release()
                del view
            del entries
        del section
        gc.collect()

        if budget_reached:
            record_warning(
                f"team_match_stats: {budget_sec:.0f}s budget reached ({len(framed)} recent matches decoded)"
            )
        if trailing_walks > 0:
            record_warning(
                f"team_match_stats: {trailing_walks} match report(s) used trailing-walk recovery"
            )

        rows: list[Any] = []
        for header, is_detailed, home, away in framed:
            if key_counts[header] > 1:
                continue
            home_poss, away_poss = _possession(
                int(home["passes_completed"] or 0), int(away["passes_completed"] or 0)
            )
            home_ball, away_ball = _shares_half_up(
                int(home.pop("ball_distribution_units") or 0),
                int(away.pop("ball_distribution_units") or 0),
            )
            for tid, is_home, values, poss, ball in (
                (header.home_team_id, True, home, home_poss, home_ball),
                (header.away_team_id, False, away, away_poss, away_ball),
            ):
                rows.append(
                    TeamMatchStats(
                        competition_id=header.competition_id,
                        home_team_id=header.home_team_id,
                        away_team_id=header.away_team_id,
                        date=header.kick_off.date(),
                        kick_off_time=header.kick_off.time(),
                        team_id=tid,
                        is_home=is_home,
                        detailed_report=is_detailed,
                        possession_percent=poss,
                        ball_distribution_percent=ball,
                        **values,
                    )
                )
        return rows
    except Exception as exc:
        record_fallback("team_match_stats", exc)
        return None


CONTINENTAL_COMPETITION_DB_IDS: frozenset[int] = frozenset({
    1301394,  # UEFA Champions League
    1301395,  # UEFA Europa League
    85060711,  # UEFA Conference League
})

_CONTINENTAL_COMPETITION_NAME_RE = re.compile(
    r"\b(?:champions|europa|conference|continental|uefa|libertadores|sudamericana)\b",
    re.IGNORECASE,
)


def is_continental_competition(
    comp_id: int | None,
    comp_name: str | None = None,
    *,
    continental_comp_ids: frozenset[int] | set[int] | tuple[int, ...] = CONTINENTAL_COMPETITION_DB_IDS,
) -> bool:
    """Return True when a competition ID or name identifies a continental competition."""
    cid = _to_int(comp_id, None)
    if cid is not None and cid in continental_comp_ids:
        return True
    if isinstance(comp_name, str) and comp_name.strip():
        return bool(_CONTINENTAL_COMPETITION_NAME_RE.search(comp_name))
    return False


def select_best_club_league_table(
    tables: Any,
    club_uid: int | None,
    *,
    club_division_id: int | None = None,
    comp_name_by_id: dict[int, str] | None = None,
    continental_comp_ids: frozenset[int] | set[int] | tuple[int, ...] = CONTINENTAL_COMPETITION_DB_IDS,
) -> tuple[Any | None, Any | None]:
    """Select the best league table and managed-club row with domestic-first ranking.

    Ranking priority:
    1. Table whose competition_id matches club_division_id.
    2. Domestic competitions ahead of continental competitions (by ID or name).
    3. Larger table club_count (so full season tables beat smaller playoff/group tables).
    4. Higher managed-club played count.
    """
    if club_uid is None or tables is None:
        return None, None
    target_div_id = _to_int(club_division_id, None)
    comp_map = comp_name_by_id or {}
    best_lt: Any | None = None
    best_row: Any | None = None
    best_rank: tuple[int, int, int, int] | None = None

    for lt in tables:
        if lt is None:
            continue
        rows = getattr(lt, "rows", None) or ()
        if not rows:
            continue
        my_row = next(
            (
                r
                for r in rows
                if getattr(r, "club_uid", None) == club_uid
                and getattr(r, "team_slot", None) in (None, 0)
            ),
            None,
        )
        if my_row is None:
            continue
        comp_id = _to_int(getattr(lt, "competition_id", None), None)
        comp_name = getattr(lt, "competition_name", None)
        if not comp_name and comp_id is not None:
            comp_name = comp_map.get(comp_id)
        matches_club_div = (
            1
            if target_div_id is not None and comp_id is not None and comp_id == target_div_id
            else 0
        )
        is_domestic = (
            0
            if is_continental_competition(
                comp_id,
                comp_name,
                continental_comp_ids=continental_comp_ids,
            )
            else 1
        )
        lt_size = _to_int(getattr(lt, "club_count", None), None)
        if not lt_size or lt_size <= 0:
            lt_size = len(rows)
        played = _to_int(getattr(my_row, "played", 0), 0) or 0
        rank = (matches_club_div, is_domestic, lt_size, played)
        if best_rank is None or rank > best_rank:
            best_rank = rank
            best_lt = lt
            best_row = my_row

    return best_lt, best_row


def extract_club_league_table_and_rules_fast(
    save: Any,
    club_uid: int | None,
    state: dict[str, Any],
    *,
    resolve_club_team_ids: Callable[[Any, int | None], set[int]] = _default_resolve_club_team_ids,
    record_fallback: Callable[[str, Exception], None] = _noop_fallback,
) -> tuple[Any | None, Any | None, dict[str, Any] | None]:
    """Club-scoped direct league table + deferred competition_rules extractor."""
    state["league_table_fast_miss"] = False
    ctx = getattr(save, "_context", None)
    if ctx is None or club_uid is None:
        return None, None, None
    try:
        from fmsave._layouts import LeagueTableLayout, find_layout
        from fmsave._save import SPAN_REGION
        from fmsave.models.league_tables import LeagueTable
        from fmsave.readers.league_tables import (
            _rows_for,
            distinct_blocks,
            drop_superseded_groups,
            group_blocks,
        )
        from fmsave.readers.rules import _table_run_after_each_block

        save_info = ctx.info
        club_index = ctx.club_index()
        stage_index = state.get("prefetched_stage_index") or ctx.stage_index()
        competition_index = state.get("prefetched_competition_index") or ctx.competition_index()
        layout = find_layout(LeagueTableLayout, SPAN_REGION, None, save_info.build).layout
        span_records = ctx.span_records()

        first_team_ids: set[int] = set()
        first_tid = state.get("first_team_id")
        if first_tid is not None:
            first_team_ids.add(int(first_tid))
        for tid, entry in club_index.team_to_club.items():
            if entry and entry[0] == club_uid and entry[1] in (None, 0):
                first_team_ids.add(int(tid))
        if not first_team_ids:
            first_team_ids = set(state.get("club_team_ids") or resolve_club_team_ids(club_index, club_uid))
        if not first_team_ids:
            return None, None, None

        state["league_table_fast_miss"] = False
        if not any(block.team_id in first_team_ids for block in span_records.table_blocks):
            state["league_table_fast_miss"] = True
            return None, None, None

        kept_blocks, _dups = distinct_blocks(span_records.table_blocks)
        groups, _sup = drop_superseded_groups(group_blocks(kept_blocks, layout), layout)

        candidate_groups = [
            g for g in groups if any(block.team_id in first_team_ids for block in g)
        ]
        need_cross_league_comps = bool(
            state.get("compact_cross_league_by_club") and not state.get("fast_sync")
        )
        cross_league_groups = (
            [g for g in groups if len(g) >= 8] if need_cross_league_comps else []
        )
        if not candidate_groups and not cross_league_groups:
            state["league_table_fast_miss"] = True
            return None, None, None

        relevant_team_ids = {block.team_id for g in candidate_groups for block in g}
        if cross_league_groups:
            for g in cross_league_groups:
                for block in g:
                    relevant_team_ids.add(block.team_id)
        kept_fixtures = state.get("span_kept_fixtures")
        if kept_fixtures is None:
            kept_fixtures = span_records.fixtures
        stage_by_id = stage_index.stage_by_id
        team_comp_counts: dict[int, Counter[int]] = {}
        pair_comp_counts: dict[tuple[int, int], Counter[int]] = {}
        for rf in kept_fixtures:
            ht = rf.home_team_id
            at = rf.away_team_id
            if ht not in relevant_team_ids and at not in relevant_team_ids:
                continue
            st = None if rf.stage_id is None else stage_by_id.get(rf.stage_id)
            cid = None if st is None else st.competition_id
            if cid is None:
                continue
            if ht in relevant_team_ids:
                team_comp_counts.setdefault(ht, Counter())[cid] += 1
            if at in relevant_team_ids:
                team_comp_counts.setdefault(at, Counter())[cid] += 1
            if ht in relevant_team_ids and at in relevant_team_ids:
                pk = (ht, at) if ht <= at else (at, ht)
                pair_comp_counts.setdefault(pk, Counter())[cid] += 1

        def _vote_group_comp(group: tuple[Any, ...]) -> int | None:
            members = {b.team_id for b in group}
            member_coverage: Counter[int] = Counter()
            for tid in members:
                for cid in team_comp_counts.get(tid, ()):
                    member_coverage[cid] += 1
            min_cov = (len(members) + 1) // 2
            eligible = [cid for cid, cov in member_coverage.items() if cov >= min_cov]
            if not eligible:
                return None
            meeting_counts: Counter[int] = Counter()
            member_list = sorted(members)
            for i in range(len(member_list)):
                ti = member_list[i]
                for j in range(i + 1, len(member_list)):
                    tj = member_list[j]
                    pc = pair_comp_counts.get((ti, tj))
                    if pc:
                        for cid in eligible:
                            if cid in pc:
                                meeting_counts[cid] += pc[cid]
            return max(
                eligible,
                key=lambda cid: (member_coverage[cid], meeting_counts[cid], -cid),
            )

        name_for = competition_index.name_for
        comp_map = state.get("comp_name_by_id") or {}
        club_div_id = _to_int(state.get("club_division_id"), None)
        decoded_tables_by_gid: dict[int, Any] = {}
        candidate_tables: list[Any] = []
        for group in candidate_groups:
            rows, _counts = _rows_for(group, club_index, layout)
            comp_id = _vote_group_comp(group)
            lt = LeagueTable(
                competition_id=comp_id,
                competition_name=name_for(comp_id),
                club_count=len(rows),
                rows=rows,
            )
            decoded_tables_by_gid[id(group)] = lt
            my_row = next(
                (r for r in rows if r.club_uid == club_uid and r.team_slot in (None, 0)),
                None,
            )
            if my_row is None:
                continue
            candidate_tables.append(lt)

        if cross_league_groups:
            all_div_tables: list[Any] = []
            for group in cross_league_groups:
                lt = decoded_tables_by_gid.get(id(group))
                if lt is None:
                    rows, _counts = _rows_for(group, club_index, layout)
                    comp_id = _vote_group_comp(group)
                    lt = LeagueTable(
                        competition_id=comp_id,
                        competition_name=name_for(comp_id),
                        club_count=len(rows),
                        rows=rows,
                    )
                all_div_tables.append(lt)
            state["stage4_club_comp_by_uid"] = resolve_club_competitions_from_tables(
                all_div_tables,
                comp_name_by_id=comp_map,
            )

        if not candidate_groups:
            state["league_table_fast_miss"] = True
            return None, None, None

        best_lt, best_row = select_best_club_league_table(
            candidate_tables,
            club_uid,
            club_division_id=club_div_id,
            comp_name_by_id=comp_map,
        )

        resolved_rules: dict[str, Any] | None = None
        if best_lt is not None and state.get("defer_competition_rules"):
            comp_map = state.get("comp_name_by_id", {})
            lt_comp_id = _to_int(getattr(best_lt, "competition_id", None), None)
            lt_comp_name = (
                getattr(best_lt, "competition_name", None)
                or (comp_map.get(lt_comp_id) if lt_comp_id else None)
                or "Domestic League"
            )
            target_team_set = frozenset(r.team_id for r in best_lt.rows)
            matched_block = None
            if span_records.rules_blocks:
                runs = _table_run_after_each_block(
                    span_records.rules_blocks, span_records.table_blocks
                )
                for block, run in zip(span_records.rules_blocks, runs):
                    if run == target_team_set:
                        matched_block = block
                        break
            rounds_count = (
                normalize_competition_rounds(getattr(matched_block, "rounds", None))
                if matched_block is not None
                else None
            )
            resolved_rules = {
                "competitionName": lt_comp_name,
                "maxSquadSize": None,
                "minHomegrownClub": None,
                "minHomegrownNation": None,
                "maxForeignPlayers": None,
                "u21Exempt": None,
                "matchdaySubsLimit": None,
                "fixturesPerClub": rounds_count,
                "promotionPlaces": matched_block.promotion_places if matched_block is not None else None,
                "playoffPlaces": matched_block.playoff_places if matched_block is not None else None,
                "relegationPlaces": matched_block.relegation_places if matched_block is not None else None,
                "prizeMoney": (
                    normalize_competition_prize_money(getattr(matched_block, "prize_money", None))
                    if matched_block is not None
                    else None
                ),
                "rounds": rounds_count,
            }
            state["defer_competition_rules"] = False

        if best_lt is None:
            state["league_table_fast_miss"] = True
        return best_lt, best_row, resolved_rules
    except Exception as exc:
        record_fallback("league_table", exc)
        return None, None, None


def extract_division_fixtures_fast(
    save: Any,
    state: dict[str, Any],
    competition_id: int | None,
    division_club_uids: set[int] | frozenset[int],
    *,
    record_fallback: Callable[[str, Exception], None],
) -> list[dict[str, Any]] | None:
    """Serialize compact played and remaining domestic division fixtures from span_kept_fixtures.

    Reuses already-decoded span fixtures, prefetched stage/competition indexes, and
    match summaries before step_league_table clears span caches. Strictly read-only
    with zero raw CA/PA fields.
    """
    kept_fixtures = state.get("span_kept_fixtures")
    if save is None or not kept_fixtures or not division_club_uids:
        return None
    ctx = getattr(save, "_context", None)
    if ctx is None:
        return None
    try:
        from datetime import date, time as dt_time
        from fmsave._frozen import FrozenMapping
        from fmsave._layouts import FixtureCalendarLayout, find_layout
        from fmsave._save import SPAN_REGION
        from fmsave._scan import decode_date
        from fmsave.models import Fixture
        from fmsave.readers.fixtures import _club_fields, kick_off_time_of
        from fmsave.readers.results import find_result_layout

        date_words = struct.Struct("<HH")

        save_info = getattr(save, "info", None) or ctx.info
        club_index = ctx.club_index()
        stage_index = state.get("prefetched_stage_index") or ctx.stage_index()
        competition_index = state.get("prefetched_competition_index") or ctx.competition_index()
        summaries = state.get("prefetched_match_summaries")
        calendar = find_layout(FixtureCalendarLayout, SPAN_REGION, None, save_info.build)
        layout = calendar.layout
        span_records = ctx.span_records()

        team_to_club = club_index.team_to_club
        club_by_uid = club_index.club_by_uid
        stage_by_id = stage_index.stage_by_id
        name_for = competition_index.name_for
        round_index_none_value = layout.round_index_none_value

        div_raw: list[tuple[Any, int, int, int | None]] = []
        for rf in kept_fixtures:
            home_club = team_to_club.get(rf.home_team_id)
            away_club = team_to_club.get(rf.away_team_id)
            home_uid, _hn, _hsn, home_slot = _club_fields(home_club, club_by_uid)
            away_uid, _an, _asn, away_slot = _club_fields(away_club, club_by_uid)
            if (
                home_uid is None
                or away_uid is None
                or home_uid == away_uid
                or home_uid not in division_club_uids
                or away_uid not in division_club_uids
                or home_slot not in (None, 0)
                or away_slot not in (None, 0)
            ):
                continue
            stage_id = rf.stage_id
            stage = None if stage_id is None else stage_by_id.get(stage_id)
            fx_comp_id = None if stage is None else stage.competition_id
            if competition_id is not None and fx_comp_id != competition_id:
                continue
            div_raw.append((rf, int(home_uid), int(away_uid), fx_comp_id))

        if not div_raw:
            return []

        div_offsets = {rf.span_offset for rf, _h, _a, _c in div_raw}
        played_by_offset: dict[int, bool | None] = {}
        for presence in span_records.fixture_presence:
            if presence.span_offset not in div_offsets:
                continue
            if (
                presence.span_offset in played_by_offset
                and played_by_offset[presence.span_offset] != presence.played
            ):
                played_by_offset[presence.span_offset] = None
            else:
                played_by_offset[presence.span_offset] = presence.played

        built_pairs: list[tuple[Any, int]] = []
        for rf, home_uid, away_uid, fx_comp_id in div_raw:
            kick_off_date = decode_date(
                date_words.pack(rf.packed_kick_off, rf.kick_off_year), 0
            )
            kick_off_time = kick_off_time_of(rf.packed_kick_off, layout)
            stage_id = rf.stage_id
            stage = None if stage_id is None else stage_by_id.get(stage_id)
            owned_played = played_by_offset.get(rf.span_offset)
            played = rf.played if owned_played is None else owned_played
            stored_round_index = rf.round_index
            fx = Fixture(
                stage_id=stage_id,
                competition_id=fx_comp_id,
                competition_name=name_for(fx_comp_id),
                round=None if stage is None else stage.round,
                round_index=(
                    None if stored_round_index == round_index_none_value else stored_round_index
                ),
                date=kick_off_date,
                kick_off_time=kick_off_time,
                season_start_year=rf.season_start_year,
                home_team_id=rf.home_team_id,
                home_club_uid=home_uid,
                home_club_name=None,
                home_club_short_name=None,
                home_team_slot=0,
                away_team_id=rf.away_team_id,
                away_club_uid=away_uid,
                away_club_name=None,
                away_club_short_name=None,
                away_team_slot=0,
                home_goals=None,
                away_goals=None,
                played=played,
                is_neutral_venue=None,
                stadium_uid=None,
                stadium_name=None,
                referee_id=None,
                match_rules_template=rf.match_rules_template,
                unknown=FrozenMapping({
                    "date2": rf.date2,
                    "phase": rf.phase,
                    "leg": rf.leg,
                    "r39_42": rf.r39_42,
                    "r47_54": rf.r47_54,
                }),
            )
            built_pairs.append((fx, rf.span_offset))

        built_pairs.sort(
            key=lambda pair: (
                pair[0].date or date(1900, 1, 1),
                pair[0].kick_off_time or dt_time(0, 0),
                pair[1],
            )
        )
        fixtures_tuple = tuple(p[0] for p in built_pairs)
        offsets_tuple = tuple(p[1] for p in built_pairs)
        scored, _res_stats = save._scored_fixtures(
            fixtures_tuple,
            span_records,
            stage_index,
            find_result_layout(save_info.build),
            summaries=summaries,
            fixture_offsets=offsets_tuple,
        )

        deduped: dict[tuple[int, int, str | None], dict[str, Any]] = {}
        for fx in scored:
            h_uid = _to_int(getattr(fx, "home_club_uid", None), None)
            a_uid = _to_int(getattr(fx, "away_club_uid", None), None)
            if h_uid is None or a_uid is None or h_uid == a_uid:
                continue
            h_goals = _to_int(getattr(fx, "home_goals", None), None)
            a_goals = _to_int(getattr(fx, "away_goals", None), None)
            fx_date = getattr(fx, "date", None)
            date_iso = fx_date.isoformat() if hasattr(fx_date, "isoformat") else (str(fx_date) if fx_date else None)
            has_score = h_goals is not None and a_goals is not None
            is_played = bool(getattr(fx, "played", False) or has_score)
            entry = {
                "homeClubUid": h_uid,
                "awayClubUid": a_uid,
                "homeGoals": h_goals if is_played else None,
                "awayGoals": a_goals if is_played else None,
                "dateIso": date_iso,
                "played": is_played,
            }
            key = (h_uid, a_uid, date_iso)
            prev = deduped.get(key)
            if prev is None or (not prev["played"] and entry["played"]):
                deduped[key] = entry

        return sorted(
            deduped.values(),
            key=lambda item: (item["dateIso"] or "9999-12-31", item["homeClubUid"], item["awayClubUid"]),
        )
    except Exception as exc:
        record_fallback("division_fixtures", exc)
        return None


STAFF_MARKET_COHORT_COACHING = "coaching"
STAFF_MARKET_COHORT_SCOUTING = "scouting"
STAFF_MARKET_COHORT_MEDICAL = "medical"

_STAFF_MARKET_BOARD_ROLES = frozenset({
    "chairperson",
    "chairman",
    "owner",
    "president",
    "director",
    "managing director",
    "board",
    "general manager",
})


def classify_staff_market_cohort(candidate: dict[str, Any]) -> str:
    """Classify a decoded staff market candidate into coaching, scouting, or medical."""
    role = str(candidate.get("role") or "").strip().lower()
    if any(k in role for k in ("physio", "doctor", "sports scien", "medical")):
        return STAFF_MARKET_COHORT_MEDICAL
    if any(k in role for k in ("scout", "analyst", "recruitment", "director of football", "technical director")):
        return STAFF_MARKET_COHORT_SCOUTING
    attrs = candidate.get("attributes") if isinstance(candidate.get("attributes"), dict) else {}
    med_peak = max(int(attrs.get("physiotherapy") or 0), int(attrs.get("sports_science") or 0))
    scout_peak = max(
        int(attrs.get("judging_player_ability") or 0),
        int(attrs.get("judging_player_potential") or 0),
        int(attrs.get("analysing_data") or 0),
    )
    coach_peak = max(
        int(attrs.get("attacking") or 0),
        int(attrs.get("defending") or 0),
        int(attrs.get("tactical") or 0),
        int(attrs.get("technical") or 0),
        int(attrs.get("goalkeeping") or 0),
        int(attrs.get("fitness") or 0),
        int(attrs.get("set_pieces") or 0),
    )
    if med_peak >= 13 and med_peak > coach_peak and med_peak >= scout_peak:
        return STAFF_MARKET_COHORT_MEDICAL
    if scout_peak >= 13 and scout_peak > coach_peak:
        return STAFF_MARKET_COHORT_SCOUTING
    return STAFF_MARKET_COHORT_COACHING


def _staff_market_quality_score(candidate: dict[str, Any]) -> float:
    """Deterministic visible-attribute quality score (1-20 scale, zero CA/PA)."""
    attrs = candidate.get("attributes") if isinstance(candidate.get("attributes"), dict) else {}
    if not attrs:
        return 0.0
    vals = sorted(
        (float(v) for v in attrs.values() if isinstance(v, (int, float)) and 1 <= v <= 20),
        reverse=True,
    )
    if not vals:
        return 0.0
    top = vals[:5]
    return round(sum(top) / len(top), 2)


def select_bounded_staff_market_cohorts(
    by_cohort: dict[str, list[dict[str, Any]]],
    max_targets: int = 60,
) -> list[dict[str, Any]]:
    """Select a balanced bounded pool across coaching (50%), scouting (30%), and medical (20%)."""
    if max_targets <= 0:
        return []
    for items in by_cohort.values():
        items.sort(
            key=lambda c: (
                -_staff_market_quality_score(c),
                0 if c.get("availability") == "free_agent" else 1,
                int(c.get("wagePw") or 0),
                str(c.get("name") or ""),
            )
        )
    quotas = {
        STAFF_MARKET_COHORT_COACHING: max(1, int(round(max_targets * 0.50))),
        STAFF_MARKET_COHORT_SCOUTING: max(1, int(round(max_targets * 0.30))),
        STAFF_MARKET_COHORT_MEDICAL: max(
            1,
            max_targets - int(round(max_targets * 0.50)) - int(round(max_targets * 0.30)),
        ),
    }
    selected: list[dict[str, Any]] = []
    seen_uids: set[int] = set()
    leftovers: list[dict[str, Any]] = []
    for cohort in (
        STAFF_MARKET_COHORT_COACHING,
        STAFF_MARKET_COHORT_SCOUTING,
        STAFF_MARKET_COHORT_MEDICAL,
    ):
        items = by_cohort.get(cohort) or []
        quota = quotas[cohort]
        taken = 0
        for item in items:
            uid = int(item.get("uid") or 0)
            if uid and uid in seen_uids:
                continue
            if taken < quota and len(selected) < max_targets:
                if uid:
                    seen_uids.add(uid)
                selected.append(item)
                taken += 1
            else:
                leftovers.append(item)
    if len(selected) < max_targets and leftovers:
        leftovers.sort(
            key=lambda c: (
                -_staff_market_quality_score(c),
                0 if c.get("availability") == "free_agent" else 1,
                int(c.get("wagePw") or 0),
            )
        )
        for item in leftovers:
            if len(selected) >= max_targets:
                break
            uid = int(item.get("uid") or 0)
            if uid and uid in seen_uids:
                continue
            if uid:
                seen_uids.add(uid)
            selected.append(item)
    return selected[:max_targets]


_STAFF_JOB_RATING_LABELS: tuple[tuple[str, str], ...] = (
    ("set_piece_coach", "Set Piece Coach"),
    ("fitness_coach", "Fitness Coach"),
    ("goalkeeping_coach", "Goalkeeping Coach"),
    ("physio", "Physio"),
    ("sports_scientist", "Sports Scientist"),
    ("scout", "Scout"),
    ("chief_data_analyst", "Chief Data Analyst"),
    ("director_of_football", "Director of Football"),
    ("technical_director", "Technical Director"),
    ("head_of_youth_development", "Head of Youth Development"),
    ("assistant_manager", "Assistant Manager"),
    ("loan_manager", "Loan Manager"),
    ("coach", "Coach"),
    ("manager", "Manager"),
)


def _extract_role_label(raw_role: Any) -> str | None:
    if raw_role is None:
        return None
    lbl = getattr(raw_role, "label", None)
    if lbl is not None and lbl is not raw_role:
        name = getattr(lbl, "name", None)
        if isinstance(name, str) and name.strip():
            return None if name.upper() == "UNKNOWN" else name.replace("_", " ").title()
        if isinstance(lbl, str) and lbl.strip():
            return None if lbl.strip().upper() == "UNKNOWN" else lbl.strip()
    name_attr = getattr(raw_role, "name", None)
    if isinstance(name_attr, str) and name_attr.strip():
        return None if name_attr.upper() == "UNKNOWN" else name_attr.replace("_", " ").title()
    disp = getattr(raw_role, "display_name", None)
    if isinstance(disp, str) and disp.strip():
        return disp.strip()
    if isinstance(raw_role, str) and raw_role.strip():
        txt = raw_role.strip()
        return None if txt.upper() == "UNKNOWN" else txt
    return None


def _infer_role_from_job_ratings(job_ratings: Any) -> str | None:
    if job_ratings is None:
        return None
    best_label: str | None = None
    best_score = 9
    for field_name, label in _STAFF_JOB_RATING_LABELS:
        score = _to_int(getattr(job_ratings, field_name, None), None)
        if score is not None and score > best_score:
            best_score = score
            best_label = label
    return best_label


def normalize_staff_candidate(s_obj: Any) -> dict[str, Any]:
    """Normalize fmsave 0.20.0+ `StaffCandidate` (`employment` + `appointments`) and
    legacy `Staff`/mock objects into a single canonical contract dictionary."""
    employment = _enum_state_token(getattr(s_obj, "employment", None))

    raw_appointments = getattr(s_obj, "appointments", None)
    appointments: list[Any] = []
    if raw_appointments is not None and not isinstance(raw_appointments, (str, bytes, bytearray, Mapping)):
        try:
            appointments = [ap for ap in raw_appointments if ap is not None]
        except TypeError:
            appointments = []

    club_uids: set[int] = set()
    primary_appt: Any = None
    for ap in appointments:
        ap_cuid = _to_int(getattr(ap, "club_uid", None), None)
        if ap_cuid is not None and ap_cuid > 0:
            club_uids.add(ap_cuid)
            if primary_appt is None:
                primary_appt = ap
            elif _to_int(getattr(primary_appt, "team_slot", None), None) != 0 and _to_int(
                getattr(ap, "team_slot", None), None
            ) == 0:
                primary_appt = ap
    if primary_appt is None and appointments:
        primary_appt = appointments[0]

    legacy_cuid = _to_int(getattr(s_obj, "club_uid", None), None)
    if legacy_cuid is not None and legacy_cuid > 0:
        club_uids.add(legacy_cuid)

    resolved_cuid = (
        _to_int(getattr(primary_appt, "club_uid", None), None)
        if primary_appt is not None
        else None
    )
    if resolved_cuid is None or resolved_cuid <= 0:
        resolved_cuid = legacy_cuid if (legacy_cuid is not None and legacy_cuid > 0) else None

    if employment == "free_agent" and not club_uids:
        is_free_agent = True
    elif employment in ("employed", "unknown"):
        is_free_agent = False
    elif not employment:
        is_free_agent = resolved_cuid is None or resolved_cuid <= 0
    else:
        is_free_agent = False

    raw_club_name = (
        getattr(primary_appt, "club_name", None)
        if primary_appt is not None
        else None
    ) or getattr(s_obj, "club_name", None) or getattr(s_obj, "club", None)
    club_name = str(raw_club_name).strip() if isinstance(raw_club_name, str) and raw_club_name.strip() else None

    raw_role = (
        (getattr(primary_appt, "job", None) or getattr(primary_appt, "role", None))
        if primary_appt is not None
        else None
    )
    if raw_role is None:
        raw_role = getattr(s_obj, "role", None) or getattr(s_obj, "job", None)
    role_label = _extract_role_label(raw_role)
    if (not role_label or role_label.lower() in ("unknown", "none")) and is_free_agent:
        role_label = _infer_role_from_job_ratings(getattr(s_obj, "job_ratings", None))

    secondary_job = getattr(s_obj, "secondary_job", None)
    if secondary_job is None and len(appointments) > 1:
        for ap in appointments:
            if ap is primary_appt:
                continue
            cand_job = getattr(ap, "job", None) or getattr(ap, "role", None)
            cand_lbl = _extract_role_label(cand_job)
            if cand_lbl and cand_lbl != role_label:
                secondary_job = cand_lbl
                break

    wage: int | None = None
    contract_end: Any = None
    if primary_appt is not None:
        if getattr(primary_appt, "has_contract", None) is not False:
            wage = _to_int(getattr(primary_appt, "wage", None), None)
            contract_end = (
                getattr(primary_appt, "contract_end", None)
                or getattr(primary_appt, "contract_expiry", None)
            )
    else:
        if getattr(s_obj, "has_contract", None) is not False:
            raw_contract = getattr(s_obj, "contract", None)
            wage = _to_int(getattr(s_obj, "wage", None), None)
            if wage is None and raw_contract is not None:
                wage = _to_int(getattr(raw_contract, "wage", None), None)
            contract_end = (
                getattr(raw_contract, "end", None)
                or getattr(raw_contract, "expires", None)
                or getattr(s_obj, "contract_end", None)
                or getattr(s_obj, "contract_expiry", None)
                or getattr(s_obj, "contract_expires", None)
                or getattr(s_obj, "expires", None)
            )

    return {
        "employment": employment or ("free_agent" if is_free_agent else "employed"),
        "is_free_agent": is_free_agent,
        "club_uid": resolved_cuid,
        "club_uids": club_uids,
        "club_name": club_name,
        "role": role_label,
        "raw_role": raw_role,
        "secondary_job": secondary_job,
        "wage": wage,
        "contract_end": contract_end,
    }


def _decode_staff_market_from_shared_index(
    save: Any,
    club_uid: int | None,
    state: dict[str, Any],
    *,
    time_budget_s: float,
    t0: float,
    monotonic_fn: Callable[[], float],
    record_fallback: Callable[[str, Exception], None],
) -> list[Any] | None:
    """Decode only binary-prefiltered external expiring staff candidates using
    `state["shared_contract_index"]["staff_market_contract_offsets"]`."""
    ctx = getattr(save, "_context", None)
    if ctx is None:
        return None
    shared_idx = state.get("shared_contract_index")
    if not (
        isinstance(shared_idx, dict)
        and shared_idx.get("has_staff_scan") is True
        and shared_idx.get("fast_sync") is False
        and "staff_market_contract_offsets" in shared_idx
    ):
        return None
    raw_offsets = shared_idx.get("staff_market_contract_offsets") or ()
    if not raw_offsets:
        return None
    try:
        from fmsave._save import GAME_DB_SECTION, HUMANS_SECTION
        from fmsave.readers.contracts import (
            CHAIN_RECORD_HAS_TERMS,
            build_contract_decoder,
        )
        from fmsave.readers.managed import first_human
        from fmsave.readers.persons import build_person_block_decoder
        from fmsave.readers.staff import (
            _ID_OFFSET,
            _UINT32,
            _merge_membership,
            find_staff_layouts,
            locate_contracted_header,
        )

        save_info = getattr(save, "info", None) or ctx.info
        clock = save_info.game_date
        if clock is None:
            return None
        layouts = find_staff_layouts(save_info.section_schemas, save_info.build)
        staff_layout = layouts.staff

        with ctx.section(GAME_DB_SECTION) as game_db:
            ci = ctx.club_index()
            pr = ctx.player_records()
            np = ctx.name_pools()
            contract_decoder = build_contract_decoder(
                layouts.contracts, ci, clock, save_info.file_name
            )
            person_decoder = build_person_block_decoder(
                layouts.person_blocks, np, ci, clock, save_info.file_name
            )
            human_selector: int | None = None
            with ctx.section(HUMANS_SECTION) as humans:
                human_info = first_human(humans, layouts.humans, save_info.file_name)
                if human_info is not None:
                    human_selector = human_info[1]

            tag = bytes(layouts.contracts.tag)
            sel_off = layouts.contracts.selector_offset
            pindex_positions = pr.position_by_pindex
            ambiguous_pindexes = pr.ambiguous_pindexes
            offer_marker_offset = staff_layout.offer_marker_offset
            closed_clubs = ci.record_spans[:-1]

            records_by_person: dict[int, list[tuple[int, Any]]] = {}
            header_by_person: dict[int, int] = {}
            for idx, tag_offset in enumerate(raw_offsets):
                if (idx & 63) == 0 and (monotonic_fn() - t0) >= time_budget_s:
                    break
                if _in_closed_club_spans(closed_clubs, tag_offset):
                    continue
                selector = _UINT32.unpack_from(game_db, tag_offset + sel_off)[0]
                if selector == 0 or selector == human_selector:
                    continue
                person_id = selector - _ID_OFFSET
                if person_id in pindex_positions or person_id in ambiguous_pindexes:
                    continue
                record = contract_decoder.decode_chain_record(game_db, tag_offset)
                if not record[CHAIN_RECORD_HAS_TERMS]:
                    continue
                if offer_marker_offset is not None and game_db.startswith(
                    tag, tag_offset + sel_off + offer_marker_offset
                ):
                    continue
                own_records = records_by_person.get(person_id)
                if own_records is None:
                    header = locate_contracted_header(
                        game_db, person_id, tag_offset, staff_layout
                    )
                    if header is None:
                        continue
                    header_by_person[person_id] = header
                    own_records = records_by_person[person_id] = []
                own_records.append((tag_offset, record))

            if not records_by_person:
                return None

            rows_by_club_and_person, _membership = _merge_membership(
                {}, records_by_person, header_by_person, ci, {}
            )
            if club_uid is not None:
                rows_by_club_and_person = {
                    k: v for k, v in rows_by_club_and_person.items() if k[0] != club_uid
                }
            return _decode_staff_rows_from_membership(
                game_db,
                rows_by_club_and_person,
                header_by_person,
                records_by_person,
                {},
                ci=ci,
                pr=pr,
                layouts=layouts,
                contract_decoder=contract_decoder,
                person_decoder=person_decoder,
                include_extras=True,
                skip_humans=True,
                time_budget_s=time_budget_s,
                t0=t0,
                monotonic_fn=monotonic_fn,
            )
    except Exception as exc:
        record_fallback("staff_market_scan", exc)
        return None


def _decode_free_agent_staff_fast(
    save: Any,
    *,
    max_candidates: int,
    time_budget_s: float,
    t0: float,
    monotonic_fn: Callable[[], float],
    record_fallback: Callable[[str, Exception], None],
) -> list[Any] | None:
    """Bounded Stage 3.4 discovery of unattached free-agent staff via `fmsave.readers.staff`
    independent header helpers. Returns None when unavailable or on error so the caller can
    fall back to `save.staff_candidates()`."""
    ctx = getattr(save, "_context", None)
    if ctx is None or max_candidates <= 0:
        return None
    try:
        from fmsave._save import GAME_DB_SECTION
        from fmsave.readers.persons import build_person_block_decoder
        from fmsave.readers.staff import (
            _ID_OFFSET,
            _PERSON_AGE,
            _PERSON_BIRTH_DATE,
            _PERSON_COMMON_NAME,
            _PERSON_FIRST_NAME,
            _PERSON_FULL_NAME,
            _PERSON_LAST_NAME,
            _PERSON_LEGAL_NAME,
            _PERSON_NAME,
            _PERSON_NATION_ID,
            _PERSON_PERSONALITY,
            _ROLE_KEY,
            StaffAttributes,
            StaffCandidate,
            StaffEmployment,
            _closing_header,
            _has_candidate_role_evidence,
            _header_reader,
            _header_values,
            _independent_headers,
            _person_block_window,
            _read_ability_block,
            _read_job_ratings,
            _read_scouting_knowledge,
            find_staff_layouts,
            read_staff_lists,
        )

        save_info = getattr(save, "info", None) or ctx.info
        clock = save_info.game_date
        if clock is None:
            return None
        layouts = find_staff_layouts(save_info.section_schemas, save_info.build)
        staff_layout = layouts.staff
        if not getattr(staff_layout, "candidate_free_agent_supported", False):
            return None

        with ctx.section(GAME_DB_SECTION) as game_db:
            ci = ctx.club_index()
            pr = ctx.player_records()
            np = ctx.name_pools()
            pb_layout = (
                replace(layouts.person_blocks, require_unique_candidate=True)
                if is_dataclass(layouts.person_blocks)
                else layouts.person_blocks
            )
            person_decoder = build_person_block_decoder(
                pb_layout, np, ci, clock, save_info.file_name
            )
            listed_pairs, _, _ = read_staff_lists(game_db, ci, pr, staff_layout)
            listed_person_ids = {person_id for _club_uid, person_id in listed_pairs}
            pindex_positions = pr.position_by_pindex
            ambiguous_pindexes = pr.ambiguous_pindexes
            player_uid_positions = getattr(pr, "position_by_uid", None) or {}
            reader = _header_reader(staff_layout)
            db_len = len(game_db)
            list_only_search = getattr(staff_layout, "list_only_block_search_bytes", 16384)
            contract_header_search = getattr(staff_layout, "contract_header_search_bytes", 16384)
            empty_ambiguous: frozenset[int] = frozenset()

            free_agents: list[Any] = []
            seen_person_ids: set[int] = set()
            for idx, (person_id, header, shifted) in enumerate(
                _independent_headers(game_db, ci, staff_layout)
            ):
                if (idx & 31) == 0 and (monotonic_fn() - t0) >= time_budget_s:
                    break
                if shifted:
                    continue
                if (
                    person_id in seen_person_ids
                    or person_id in listed_person_ids
                    or person_id in pindex_positions
                    or person_id in ambiguous_pindexes
                ):
                    continue
                values = _header_values(game_db, header, reader, staff_layout)
                if values is None:
                    continue
                uid, kind = values
                if kind == staff_layout.human_kind or uid in player_uid_positions:
                    continue
                seen_person_ids.add(person_id)
                closing = _closing_header(
                    game_db,
                    person_id,
                    header,
                    uid,
                    None,
                    staff_layout,
                    empty_ambiguous,
                    limit=min(header + list_only_search, db_len),
                )
                if closing is None or closing.offset is None:
                    continue
                object_end = min(closing.offset, header + contract_header_search)
                if object_end != closing.offset:
                    continue
                if _has_candidate_role_evidence(
                    game_db, header, object_end, person_id + _ID_OFFSET, layouts
                ):
                    continue
                block, _, _, _ = _read_ability_block(
                    game_db, header, staff_layout, object_end=object_end
                )
                if block is None or block.unknown.get(_ROLE_KEY, 0) == 0:
                    continue
                start, end = _person_block_window(
                    game_db, header, None, object_end, staff_layout
                )
                person = person_decoder.decode(game_db, start, end)
                if person is None or person[_PERSON_NAME] is None:
                    continue
                personality = person[_PERSON_PERSONALITY]
                free_agents.append(
                    StaffCandidate(
                        uid=uid,
                        unique_id=closing.uid,
                        is_human_manager=False,
                        name=person[_PERSON_NAME],
                        first_name=person[_PERSON_FIRST_NAME],
                        last_name=person[_PERSON_LAST_NAME],
                        common_name=person[_PERSON_COMMON_NAME],
                        full_name=person[_PERSON_FULL_NAME],
                        legal_name=person[_PERSON_LEGAL_NAME],
                        birth_date=person[_PERSON_BIRTH_DATE],
                        age=person[_PERSON_AGE],
                        nation_id=person[_PERSON_NATION_ID],
                        ability=None,
                        personality=personality,
                        attributes=(
                            None
                            if personality is None
                            else StaffAttributes(personality.adaptability, **block.ratings)
                        ),
                        preferences=block.preferences,
                        employment=StaffEmployment.FREE_AGENT,
                        appointments=(),
                        job_ratings=_read_job_ratings(
                            game_db, header, None, person_decoder.last_block_start, layouts
                        ),
                        scouting_knowledge=_read_scouting_knowledge(
                            game_db, header, object_end, block, staff_layout
                        ),
                    )
                )
                if len(free_agents) >= max_candidates:
                    break
            return free_agents
    except Exception as exc:
        record_fallback("staff_market_scan", exc)
        return None


def _interleave_streams(first: Any, second: Any) -> Any:
    """Alternately yield items from two iterables so neither stream starves the other."""
    it1 = iter(first)
    it2 = iter(second)
    alive1 = True
    alive2 = True
    while alive1 or alive2:
        if alive1:
            try:
                yield next(it1)
            except StopIteration:
                alive1 = False
        if alive2:
            try:
                yield next(it2)
            except StopIteration:
                alive2 = False


def extract_staff_market_scan_fast(
    save: Any,
    club_uid: int | None,
    game_date: Any,
    state: dict[str, Any],
    *,
    build_staff_candidate: Callable[[Any, str, int | None], dict[str, Any] | None],
    months_until_fn: Callable[[Any, Any], int | None],
    time_budget_s: float = 4.0,
    max_targets: int = 60,
    monotonic_fn: Callable[[], float] = time.monotonic,
    record_fallback: Callable[[str, Exception], None] = _noop_fallback,
) -> list[dict[str, Any]]:
    """Bounded Stage 3 Full Sync scan of unattached free-agent staff and external staff
    expiring within 6 months while game_db is warm in RAM. Never materializes all staff."""
    if save is None or max_targets <= 0 or time_budget_s <= 0:
        return []

    t0 = monotonic_fn()
    by_cohort: dict[str, list[dict[str, Any]]] = {
        STAFF_MARKET_COHORT_COACHING: [],
        STAFF_MARKET_COHORT_SCOUTING: [],
        STAFF_MARKET_COHORT_MEDICAL: [],
    }
    collect_cap = max(max_targets, 60)
    seen_uids: set[int] = set()
    club_staff_uids = {
        int(st.get("uid"))
        for st in (state.get("staff_out") or [])
        if isinstance(st, dict) and st.get("uid") is not None
    }
    seen_uids.update(club_staff_uids)

    # Priority: explicit `staff_market_candidates` mock hook -> binary pre-filtered
    # `shared_contract_index` (expiring) + bounded independent-header free-agent discovery
    # (avoids materializing 56k+ staff) -> bounded stream fallback via `save.staff_candidates()`.
    stream: Any = None
    explicit_market_fn = getattr(save, "staff_market_candidates", None)
    if callable(explicit_market_fn):
        try:
            stream = explicit_market_fn()
        except Exception as exc:
            record_fallback("staff_market_scan", exc)
            return []
    else:
        shared_idx = state.get("shared_contract_index")
        has_valid_shared_index = bool(
            getattr(save, "_context", None) is not None
            and isinstance(shared_idx, dict)
            and shared_idx.get("has_staff_scan") is True
            and shared_idx.get("fast_sync") is False
            and "staff_market_contract_offsets" in shared_idx
        )
        shared_offsets_empty = has_valid_shared_index and not (
            shared_idx.get("staff_market_contract_offsets") or ()
        )
        prefiltered = _decode_staff_market_from_shared_index(
            save,
            club_uid,
            state,
            time_budget_s=time_budget_s,
            t0=t0,
            monotonic_fn=monotonic_fn,
            record_fallback=record_fallback,
        )
        free_agents = _decode_free_agent_staff_fast(
            save,
            max_candidates=max(collect_cap * 3, 180),
            time_budget_s=time_budget_s,
            t0=t0,
            monotonic_fn=monotonic_fn,
            record_fallback=record_fallback,
        )
        if prefiltered is not None and free_agents is not None:
            stream = _interleave_streams(prefiltered, free_agents)
        elif prefiltered is None and free_agents is not None and shared_offsets_empty:
            stream = free_agents
        else:
            staff_fn = getattr(save, "staff_candidates", None)
            if not callable(staff_fn):
                staff_fn = getattr(save, "staff", None)
            fallback_stream: Any = None
            if callable(staff_fn):
                try:
                    fallback_stream = staff_fn()
                except Exception as exc:
                    record_fallback("staff_market_scan", exc)
                    fallback_stream = None
            if prefiltered is not None and fallback_stream is not None:
                stream = _interleave_streams(prefiltered, fallback_stream)
            elif free_agents is not None and fallback_stream is not None:
                stream = _interleave_streams(free_agents, fallback_stream)
            elif fallback_stream is not None:
                stream = fallback_stream
            elif prefiltered is not None or free_agents is not None:
                stream = _interleave_streams(prefiltered or (), free_agents or ())
            else:
                return []

    if stream is None:
        return []

    try:
        scanned = 0
        for s_obj in stream:
            scanned += 1
            if (scanned & 127) == 0 and (monotonic_fn() - t0) >= time_budget_s:
                break
            s_uid = _to_int(getattr(s_obj, "uid", None), 0) or 0
            if s_uid and s_uid in seen_uids:
                continue
            norm = normalize_staff_candidate(s_obj)
            if norm["employment"] == "unknown":
                continue
            if club_uid is not None and (
                norm["club_uid"] == club_uid or club_uid in norm["club_uids"]
            ):
                continue

            # Reject board roles and full role cohorts BEFORE calling build_staff_candidate
            pre_role_lbl = str(norm.get("role") or "").strip()
            pre_role_lower = pre_role_lbl.lower()
            if pre_role_lower in _STAFF_MARKET_BOARD_ROLES:
                continue
            if pre_role_lbl:
                pre_cohort = classify_staff_market_cohort({"role": pre_role_lbl})
                if len(by_cohort[pre_cohort]) >= collect_cap:
                    continue

            is_free_agent = bool(norm["is_free_agent"])
            expiry_months: int | None = None
            if not is_free_agent:
                raw_exp = norm["contract_end"]
                if raw_exp is None:
                    continue
                expiry_months = months_until_fn(raw_exp, game_date)
                if expiry_months is None or expiry_months < 0 or expiry_months > 6:
                    continue

            availability = "free_agent" if is_free_agent else "expiring"
            cand = build_staff_candidate(s_obj, availability, expiry_months)
            if cand is None:
                continue
            role_lower = str(cand.get("role") or "").strip().lower()
            if role_lower in _STAFF_MARKET_BOARD_ROLES:
                continue
            cohort = classify_staff_market_cohort(cand)
            cand["marketCohort"] = cohort
            if len(by_cohort[cohort]) < collect_cap:
                if s_uid:
                    seen_uids.add(s_uid)
                by_cohort[cohort].append(cand)
            if (
                len(by_cohort[STAFF_MARKET_COHORT_COACHING]) >= max(1, int(round(max_targets * 0.50)))
                and len(by_cohort[STAFF_MARKET_COHORT_SCOUTING]) >= max(1, int(round(max_targets * 0.30)))
                and len(by_cohort[STAFF_MARKET_COHORT_MEDICAL]) >= max(1, int(round(max_targets * 0.20)))
                and scanned >= max_targets * 4
            ):
                break
    except Exception as exc:
        record_fallback("staff_market_scan", exc)
        return select_bounded_staff_market_cohorts(by_cohort, max_targets)

    return select_bounded_staff_market_cohorts(by_cohort, max_targets)


def extract_former_players_fast(
    save: Any,
    game_date: Any,
    state: dict[str, Any],
    *,
    target_uids: set[int],
    build_former_player: Callable[[Any, Any, dict[int, Any]], dict[str, Any] | None],
    time_budget_s: float = 0.85,
    record_fallback: Callable[[str, Exception], None] = _noop_fallback,
) -> list[dict[str, Any]] | None:
    """Bounded former-player lookup reusing the active `game_db` borrow.
    Matches departed historical UIDs against `player_records.record_offsets` via
    `uid_offset` and decodes ONLY the matched records (zero full-world decode).
    """
    if not target_uids:
        return []
    ctx = getattr(save, "_context", None)
    if ctx is None:
        return None
    try:
        from fmsave._layouts import ContractLayout, PersonBlockLayout, find_layout
        from fmsave._save import GAME_DB_SECTION
        from fmsave.readers.player_scan import window_end
        from fmsave.readers.players import build_player_decoder

        save_info = ctx.info
        clock = game_date or save_info.game_date
        if clock is None:
            return None

        game_db_schema = save_info.section_schemas.get(GAME_DB_SECTION)
        t0 = time.monotonic()
        with ctx.section(GAME_DB_SECTION) as game_db:
            ci = ctx.club_index()
            pr = ctx.player_records()
            np = ctx.name_pools()
            layout = pr.layout
            uid_off = getattr(layout, "uid_offset", None)
            if not isinstance(uid_off, int):
                return None

            offsets = pr.record_offsets
            ambiguous = pr.ambiguous_positions
            db_len = len(game_db)
            last_pos = len(offsets) - 1
            u32_unpack = struct.Struct("<I").unpack_from

            matched_positions: list[tuple[int, int]] = []
            found_uids: set[int] = set()
            for pos, off in enumerate(offsets):
                if pos in ambiguous:
                    continue
                if off + uid_off + 4 > db_len:
                    continue
                p_uid = u32_unpack(game_db, off + uid_off)[0]
                if p_uid in target_uids and p_uid not in found_uids:
                    found_uids.add(p_uid)
                    matched_positions.append((pos, p_uid))
                    if len(found_uids) >= len(target_uids):
                        break
                if (pos & 0x3FFF) == 0 and (time.monotonic() - t0) > time_budget_s:
                    break

            if not matched_positions:
                return []

            person_layout = find_layout(
                PersonBlockLayout, GAME_DB_SECTION, game_db_schema, save_info.build
            ).layout
            contract_layout = find_layout(
                ContractLayout, GAME_DB_SECTION, game_db_schema, save_info.build
            ).layout
            decoder = build_player_decoder(
                layout, ci, np, clock, person_layout, contract_layout, save_info.file_name
            )
            club_by_uid = getattr(ci, "club_by_uid", None) or {}
            if state.get("club_index_refs") is None and hasattr(ci, "team_to_club"):
                state["club_index_refs"] = (ci.team_to_club, club_by_uid)
            pindexes = getattr(pr, "pindexes", None)
            former_pindex_map = state.setdefault("former_pindex_map", {})
            results: list[dict[str, Any]] = []

            for pos, p_uid in matched_positions:
                if (time.monotonic() - t0) > time_budget_s:
                    break
                rec_off = offsets[pos]
                rec_end = window_end(pr, pos, db_len) if pos < last_pos else db_len
                try:
                    decoded_p, _contract = decoder.decode(
                        game_db,
                        rec_off,
                        rec_end,
                        is_last_record=(pos == last_pos),
                        next_record_ambiguous=(pos + 1) in ambiguous,
                        suspension_entries=(),
                    )
                except (ValueError, TypeError, IndexError, struct.error):
                    continue
                if decoded_p is None:
                    continue
                if pindexes is not None and pos < len(pindexes):
                    pidx = int(pindexes[pos])
                    former_pindex_map[pidx] = _build_target_season_player(decoded_p, p_uid)
                built = build_former_player(decoded_p, clock, club_by_uid)
                if built is not None:
                    results.append(built)

            return results
    except Exception as exc:
        record_fallback("former_players_lookup", exc)
        return None
