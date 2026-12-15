"""FM27 Command Hub — Pass 0 Deep .fm Save Extractor (Groups 1–4).

Runs inside Pyodide 3.14 (with native Python 3.14 zstd support) + fmsave==0.14.4
inside a browser Web Worker or via CLI.
- Mounts save directly with zero-copy WORKERFS (no memory copying).
- Holds ONE shared game_db section borrow across Steps 2-3 (including Group 4
  recruitment scan) so game_db is decompressed ONCE.
- Group 1: All 52 player attributes (incl. 11 GK), readable Player Traits, and
  internal reliability flags converted strictly into qualitative Scout Report
  Badges ('Consistent Performer', 'Big-Game Player', 'Injury-Prone', 'Versatile')
  with ZERO raw CA/PA or raw hidden numbers exposed in the JSON output.
- Group 2: Club-scoped player_match_stats (Last-5 Form ratings), team_match_stats
  (xG, shots, shots on target, possession), and player_season_history.
- Group 3: Club-scoped staff(), last-12-months finances() monthly cash burn/runway,
  and _safe_call extraction for facilities, sponsorships, transfer_windows,
  competition_rules, selections, set_pieces, training, and job_vacancies.
- Group 4: Time-capped (<= 8.0s mobile budget, max 60 targets) scan for signable
  Free Agents and Contracts Expiring <= 6 Months matched to club reputation/wage
  tier with ZERO raw CA/PA exposed.
"""

from __future__ import annotations

import gc
import inspect
import json
import os
import re
import struct
import sys
import time
import warnings
from dataclasses import fields as _dc_fields
from dataclasses import is_dataclass as _is_dataclass
from datetime import date, time as dt_time
from typing import Any

import fmsave

# Ensure sibling modules (e.g. fm_layout_patcher.py) are importable in CLI, spec_from_file_location, and Pyodide
_THIS_DIR = os.path.dirname(os.path.abspath(__file__)) if "__file__" in globals() else ""
if _THIS_DIR and _THIS_DIR not in sys.path:
    sys.path.insert(0, _THIS_DIR)

try:
    import fm_layout_patcher as _layout_patcher

    _layout_patcher.apply_fmsave_runtime_patches()
except Exception:
    _layout_patcher = None  # type: ignore[assignment]

MAPPER_CACHE_BUSTER = "?v=49"

_MATCH_POSITION_SHORT_CODES: dict[str, str] = {
    "GOALKEEPER": "GK",
    "DEFENDER_RIGHT": "DR",
    "DEFENDER_LEFT": "DL",
    "DEFENDER_CENTRE": "DC",
    "WING_BACK_RIGHT": "WBR",
    "WING_BACK_LEFT": "WBL",
    "DEFENSIVE_MIDFIELDER": "DM",
    "MIDFIELDER_RIGHT": "MR",
    "MIDFIELDER_LEFT": "ML",
    "MIDFIELDER_CENTRE": "MC",
    "ATTACKING_MIDFIELDER_RIGHT": "AMR",
    "ATTACKING_MIDFIELDER_LEFT": "AML",
    "ATTACKING_MIDFIELDER_CENTRE": "AMC",
    "STRIKER_CENTRE": "ST",
}


def _format_morale_label(raw_label: Any) -> str | None:
    """Normalise fmsave 0.17.0+ Player.morale ('very_good') to Title Case ('Very Good')."""
    if not isinstance(raw_label, str):
        return None
    cleaned = raw_label.strip().lower()
    if not cleaned or cleaned == "unknown":
        return None
    return cleaned.replace("_", " ").title()


_VALID_TRAINING_INTENSITIES = frozenset({"half", "normal", "double", "automatic"})


def _normalize_individual_training_intensity(raw_val: Any) -> str | None:
    """Normalise fmsave 0.18.0+ Player.individual_training_intensity to canonical lowercase."""
    if not isinstance(raw_val, str):
        return None
    cleaned = raw_val.strip().lower()
    if cleaned in _VALID_TRAINING_INTENSITIES:
        return cleaned
    return None


def _format_match_position_code(
    raw_pos: Any = None,
    position_mask: int | None = None,
    position_labels: Mapping[int, Any] | None = None,
) -> str | None:
    """Resolve fmsave 0.16.0+ MatchPosition (or single-bit mask via layout labels) to FM27 short code."""
    if raw_pos is not None:
        inner = getattr(raw_pos, "value", raw_pos)
        name = getattr(inner, "name", None)
        if isinstance(name, str) and name in _MATCH_POSITION_SHORT_CODES:
            return _MATCH_POSITION_SHORT_CODES[name]
    if (
        isinstance(position_mask, int)
        and position_mask > 0
        and (position_mask & (position_mask - 1)) == 0
        and position_labels
    ):
        member = position_labels.get(position_mask)
        if member is None:
            member = position_labels.get(position_mask.bit_length() - 1)
        name = getattr(member, "name", None) if member is not None else None
        if isinstance(name, str) and name in _MATCH_POSITION_SHORT_CODES:
            return _MATCH_POSITION_SHORT_CODES[name]
    return None

# FM27 27.1.0 native 64-bit in/out-of-possession role bit tables. Bits already claimed by
# _FM27_ROLE_DUTY_MASK are duty bits, not role bits, and are masked out before decoding.
_FM27_ROLE_DUTY_MASK = 0x200000 | 0x400000 | 0x800000 | 0x2000000 | 0x4000000 | 0x400000000
_FM27_IP_ROLE_BY_BIT: dict[int, str] = {
    0: "Goalkeeper", 1: "Centre-Back", 2: "Full-Back", 3: "Wing-Back",
    4: "Defensive Midfielder", 5: "Central Midfielder", 6: "Wide Midfielder", 7: "Winger",
    9: "Attacking Midfielder", 10: "Deep-Lying Forward", 11: "Centre Forward",
    12: "Ball-Playing Goalkeeper", 14: "Advanced Centre-Back", 15: "Deep-Lying Playmaker",
    16: "Box-to-Box Midfielder", 17: "Advanced Playmaker", 18: "Target Forward",
    19: "Poacher", 20: "Complete Forward", 24: "Ball-Playing Centre-Back",
    27: "Inside Forward", 28: "Ball-Winning Midfielder", 29: "No-Nonsense Centre-Back",
    30: "Defensive Winger", 31: "Channel Forward", 32: "Free Role", 33: "Anchor",
    35: "Half-Back", 36: "No-Nonsense Full-Back", 37: "Enganche", 38: "Advanced Wing-Back",
    39: "Regista", 40: "False Nine", 41: "Second Striker", 42: "Wide Target Forward",
    43: "Playmaking Winger", 44: "Inside Wing-Back", 45: "Wide Forward",
    46: "Box-to-Box Playmaker", 47: "Mezzala", 48: "Wide Central Midfielder",
    49: "Inside Winger", 50: "Segundo Volante", 51: "Wide Centre-Back",
    52: "Inside Full-Back", 53: "No-Nonsense Goalkeeper", 54: "Overlapping Centre-Back",
    55: "Playmaking Wing-Back", 56: "Channel Midfielder", 57: "Midfield Playmaker",
}
_FM27_OOP_ROLE_BY_BIT: dict[int, str] = {
    0: "Goalkeeper", 1: "Sweeper Keeper", 2: "Line-Holding Keeper",
    3: "Centre-Back", 4: "Stopping Centre-Back", 5: "Covering Centre-Back",
    6: "Wide Centre-Back", 7: "Stopping Wide Centre-Back", 8: "Covering Wide Centre-Back",
    9: "Full-Back", 10: "Pressing Full-Back", 11: "Holding Full-Back",
    12: "Wing-Back", 13: "Pressing Wing-Back", 14: "Holding Wing-Back",
    15: "Defensive Midfielder", 16: "Dropping Defensive Midfielder",
    17: "Pressing Defensive Midfielder", 18: "Screening Defensive Midfielder",
    19: "Wide Covering Defensive Midfielder", 20: "Central Midfielder",
    27: "Pressing Central Midfielder", 28: "Screening Central Midfielder",
    29: "Wide Covering Central Midfielder", 30: "Attacking Midfielder",
    31: "Tracking Attacking Midfielder", 32: "Central Outlet Attacking Midfielder",
    33: "Splitting Outlet Attacking Midfielder", 35: "Wide Midfielder",
    36: "Tracking Wide Midfielder", 37: "Wide Outlet Wide Midfielder",
    38: "Winger", 39: "Tracking Winger", 40: "Inside Outlet Winger",
    41: "Wide Outlet Winger", 42: "Centre Forward", 43: "Tracking Centre Forward",
    44: "Central Outlet Centre Forward", 45: "Splitting Outlet Centre Forward",
}

# Native 64-bit FM27 (27.1.0) IP & OOP Role Decoder (verified 18/18 against rhiever/fmsave#122)
# Bit tables live at module scope (_FM27_IP_ROLE_BY_BIT / _FM27_OOP_ROLE_BY_BIT) so
# tests/python can parity-check them against fmsave's own role labels.
def _decode_fm27_native_role(phase: str, raw_units_list: list[dict[str, Any]], trail_bits_val: Any) -> str | None:
    table = _FM27_IP_ROLE_BY_BIT if phase == "ip" else _FM27_OOP_ROLE_BY_BIT
    high32 = (int(trail_bits_val) & 0xFFFFFFFF) if isinstance(trail_bits_val, int) and trail_bits_val >= 0 else 0
    candidates_low: list[int] = []
    if raw_units_list:
        for u_item in reversed(raw_units_list):
            sh = u_item.get("secondHigh")
            if isinstance(sh, int) and sh >= 0:
                candidates_low.append(sh & 0xFFFFFFFF)
    if not candidates_low and high32 > 0:
        candidates_low.append(0)
    for low32 in candidates_low:
        mask64 = (high32 << 32) | low32
        role_only = mask64 & ~_FM27_ROLE_DUTY_MASK
        if role_only <= 0:
            continue
        if (role_only & (role_only - 1)) == 0:
            bit_idx = role_only.bit_length() - 1
            if bit_idx in table:
                return table[bit_idx]
        matched_bit = None
        for b_idx in table:
            if role_only & (1 << b_idx):
                if matched_bit is None or b_idx > matched_bit:
                    matched_bit = b_idx
        if matched_bit is not None:
            return table[matched_bit]
    return None


_KNOWN_ROLE_LABELS = frozenset(_FM27_IP_ROLE_BY_BIT.values()) | frozenset(_FM27_OOP_ROLE_BY_BIT.values())


def _resolve_tactic_slot_roles(
    native_ip: str | None,
    native_oop: str | None,
    upstream_ip: str | None,
    upstream_oop: str | None,
) -> tuple[str | None, str | None, str]:
    """Pick the slot role names the Hub shows.

    Native bit labels win, so the UI and the Analyst keep the same role names they used
    before fmsave shipped its own labels. fmsave's label is only a fallback, and only when
    the Hub's own role vocabulary knows it (`fm27Roles.json` drives the matcher, so an
    unknown name would show a role nothing else can resolve). The returned source is
    'native' when every resolved role came from the bit tables, 'upstream' when at least
    one fell back to fmsave, and 'none' when neither side resolved a role.
    """
    fallback_ip = upstream_ip if upstream_ip in _KNOWN_ROLE_LABELS else None
    fallback_oop = upstream_oop if upstream_oop in _KNOWN_ROLE_LABELS else None
    slot_ip = native_ip or fallback_ip
    slot_oop = native_oop or fallback_oop
    used_upstream = bool((slot_ip and not native_ip) or (slot_oop and not native_oop))
    if not slot_ip and not slot_oop:
        source = "none"
    elif used_upstream:
        source = "upstream"
    else:
        source = "native"
    return slot_ip, slot_oop, source


def _staff_contract_fields(s_obj: Any) -> tuple[int | None, str | None]:
    """Weekly wage and contract end for one staff row, or (None, None) when unreadable.

    fmsave's `Staff` model carries the contract flat on the row (`has_contract`, `wage`,
    `contract_end`); only Player has a nested `contract` object. Reading `s.contract`
    returned None for every row, which zeroed all wages and blanked all expiries.
    """
    if getattr(s_obj, "has_contract", None) is False:
        return None, None
    wage = getattr(s_obj, "wage", None)
    end = getattr(s_obj, "contract_end", None)
    if end is None:
        end = getattr(s_obj, "contract_expiry", None)
    if wage is None and end is None:
        nested = getattr(s_obj, "contract", None)
        if nested is not None:
            wage = getattr(nested, "wage", None)
            end = getattr(nested, "end", None)
    return _int(wage, None), _dmy(end)


def _resolve_staff_secondary_job(s_obj: Any) -> str | None:
    """FM27 secondary job on the current contract (fmsave 0.14.4+)."""
    if _fmsave_version_tuple() < (0, 14, 4):
        return None
    return _label(getattr(s_obj, "secondary_job", None))


def _resolve_staff_job_ratings(s_obj: Any) -> dict[str, int | None] | None:
    """FM27 Preferred Jobs ratings (fmsave 0.14.4+); None when the save carries none."""
    if _fmsave_version_tuple() < (0, 14, 4):
        return None
    raw_ratings = getattr(s_obj, "job_ratings", None)
    if raw_ratings is None:
        return None
    out: dict[str, int | None] = {}
    for key in (
        "fitness_coach",
        "goalkeeping_coach",
        "set_piece_coach",
        "loan_manager",
        "physio",
        "sports_scientist",
    ):
        out[key] = _int(getattr(raw_ratings, key, None), None)
    for key in (
        "director_of_football",
        "technical_director",
        "manager",
        "assistant_manager",
        "coach",
        "head_of_youth_development",
        "scout",
        "chief_data_analyst",
    ):
        if hasattr(raw_ratings, key):
            out[key] = _int(getattr(raw_ratings, key, None), None)
    return out if any(v is not None for v in out.values()) else None

# Detect native server Python vs browser Pyodide (emscripten) for realistic budgets
_IS_PYODIDE = sys.platform == "emscripten"

# Step 3/6 strict per-table wall-clock budgets (seconds)
FINANCES_BUDGET_SEC = 10.0
STAFF_BUDGET_SEC = 16.0 if not _IS_PYODIDE else 14.0
CLUB_OPS_TABLE_BUDGET_SEC = 10.0
SCOUT_BUDGET_SEC = 35.0 if not _IS_PYODIDE else 18.0
SCOUT_MAX_CANDIDATES = 500
SCOUT_PER_POSITION_CAP = 50
DIVISION_BENCHMARK_BUDGET_SEC = 8.0
FIXTURES_SCAN_BUDGET_SEC = 20.0

# Step 4/6 strict per-table wall-clock budgets (seconds)
SEASON_STATS_BUDGET_SEC = 60.0 if not _IS_PYODIDE else 40.0
PLAYER_MATCH_STATS_BUDGET_SEC = 45.0 if not _IS_PYODIDE else 30.0
SEASON_HISTORY_BUDGET_SEC = 45.0 if not _IS_PYODIDE else 25.0
NATIVE_SEASON_HISTORY_BUDGET_SEC = 45.0
CONTRACTS_SUSPENSIONS_BUDGET_SEC = 15.0

_STATE: dict[str, Any] = {
    "save": None,
    "game_db_cm": None,
    "meta": None,
    "club_uid": None,
    "club_unique_id": None,
    "club_name": None,
    "club_reputation": None,
    "club_division_id": None,
    "manager_staff_uid": None,
    "first_team_id": None,
    "club_team_ids": set(),
    "club_name_by_team_id": {},
    "prefetched_sponsorships": None,
    "prefetched_match_summaries": None,
    "prefetched_stage_index": None,
    "prefetched_competition_index": None,
    "prefetched_stadium_index": None,
    "span_kept_fixtures": None,
    "defer_competition_rules": False,
    "defer_division_benchmarks": False,
    "tactics_man_note_recorded": False,
    "import_scope": "managed_club_only",
    "fast_sync": False,
    "layout_base_override": None,
    "fast_sync_warning_recorded": False,
    "game_date": None,
    "wage_budget_weekly": None,
    "squad_uids": set(),
    "squad_pindex_map": {},
    "squad_season_players_by_uid": {},
    "squad_history_selectors": {},
    "squad_omitted_history_selectors": frozenset(),
    "squad_match_windows": {},
    "club_index_refs": None,
    "players_fast_decoded": False,
    "missing_contract_uids": set(),
    "suspensions_hint_uids": set(),
    "players_out": [],
    "staff_out": [],
    "played_matches": [],
    "upcoming_fixtures": [],
    "league_standing": None,
    "finances": None,
    "monthly_finances": [],
    "direct_injuries": [],
    "active_injuries": [],
    "active_suspensions": [],
    "tactics": [],
    "governance": None,
    "binary_forensics": None,
    "mentoring": [],
    "facilities": {},
    "sponsorships": [],
    "transfer_windows": {"isOpen": False},
    "active_transfer_offers": [],
    "competition_rules": {},
    "division_benchmarks": None,
    "selections": {},
    "set_pieces": {},
    "training": {},
    "squad_planner": [],
    "job_vacancies": [],
    "player_match_stats": {},
    "team_match_stats": [],
    "player_season_history": {},
    "recruitment_targets": [],
    "warnings": [],
    "step_timings_ms": {},
    "comp_name_by_id": {},
    "nation_lookup": {},
}

# Verified Football Manager canonical competition database_id -> Competition Name lookup
FM_COMPETITION_DB_ID_NAMES: dict[int, str] = {
    # Belgium
    1: "Jupiler Pro League",
    2: "Challenger Pro League",
    3: "Eerste Nationale",
    4: "Tweede Afdeling",
    1301404: "Croky Cup",
    2000370106: "Eerste Nationale VV",
    2000388070: "Eerste Nationale ACFF",
    # England
    11: "Premier League",
    12: "Sky Bet Championship",
    13: "Sky Bet League One",
    14: "Sky Bet League Two",
    1301426: "Emirates FA Cup",
    1301427: "Carabao Cup",
    # UEFA & Major European Leagues
    16: "Ligue 1",
    17: "Ligue 2",
    22: "Bundesliga",
    23: "2. Bundesliga",
    29: "Eredivisie",
    30: "Keuken Kampioen Divisie",
    32: "Serie A",
    33: "Serie B",
    60: "Liga Portugal",
    61: "Liga Portugal 2",
    67: "LaLiga",
    68: "LaLiga Hypermotion",
    1301394: "UEFA Champions League",
    1301395: "UEFA Europa League",
    85060711: "UEFA Conference League",
}

# Extended FM27 Training Session raw code -> human label lookup
# Covers all raw u16 codes observed in FM27 training_man calendars (incl. codes fmsave leaves as UNKNOWN)
FM27_TRAINING_SESSION_CODE_LABELS: dict[int, str] = {
    0: "Passing Style",
    1: "Build-Up Play",
    2: "Chance Creation",
    3: "Attacking Transition",
    4: "Final Third & Finishing",
    5: "Pressing Intensity",
    6: "Pressing Trap",
    7: "Defensive Transition & Shape",
    100: "Defensive Shape",
    101: "Aerial & Box Defending",
    102: "1v1 Defending",
    103: "Defensive Line Control",
    104: "Set-Piece Delivery",
    105: "Set-Piece Defending",
    106: "Attacking Movement & Combinations",
    107: "Attacking Overlap & Width",
    108: "Counter-Attacking Transitions",
    200: "General Outfield",
    201: "Technical Development",
    202: "Tactical Development",
    203: "Physical Development",
    204: "Goalkeeping & Distribution",
    300: "Rest",
    301: "Recovery",
    302: "Light Conditioning",
    303: "Conditioning",
    400: "Match Review & Team Cohesion",
    401: "Match Preparation",
    402: "Travel",
    500: "Match",
    600: "Individual Focus / Unassigned",
}

_PROHIBITED_CA_PA_KEY_RE = re.compile(
    r"^(?:ca|pa|current_?ability|potential_?ability|internal_?reliability|hidden_?personality)$",
    re.IGNORECASE,
)


def deep_scrub_ca_pa(node: Any) -> Any:
    """Recursively strips any raw CA/PA or raw hidden integer keys across the entire JSON graph."""
    if isinstance(node, dict):
        cleaned: dict[str, Any] = {}
        for k, v in node.items():
            ks = str(k)
            if _PROHIBITED_CA_PA_KEY_RE.match(ks):
                continue
            cleaned[ks] = deep_scrub_ca_pa(v)
        return cleaned
    if isinstance(node, list):
        return [deep_scrub_ca_pa(item) for item in node]
    if isinstance(node, tuple):
        return [deep_scrub_ca_pa(item) for item in node]
    return node


# Verified Football Manager canonical nation database_id -> Country Name lookup
# (fmsave stores save-local nation_id joined to Nation.database_id via save.nations()).
FM_NATION_DB_ID_NAMES: dict[int, str] = {
    5: "Algeria", 6: "Angola", 7: "Benin", 8: "Botswana", 9: "Burkina Faso",
    10: "Burundi", 11: "Cameroon", 12: "Cape Verde", 13: "Central African Republic", 14: "Chad",
    15: "Djibouti", 16: "Egypt", 17: "Equatorial Guinea", 18: "Ethiopia", 19: "Gabon",
    20: "Gambia", 21: "Ghana", 22: "Guinea", 23: "Guinea-Bissau", 24: "Ivory Coast",
    25: "Kenya", 26: "Lesotho", 27: "Liberia", 28: "Libya", 29: "Madagascar",
    30: "Malawi", 31: "Mali", 32: "Mauritania", 33: "Mauritius", 34: "Morocco",
    35: "Mozambique", 36: "Namibia", 37: "Niger", 38: "Nigeria", 39: "Rwanda",
    40: "Sao Tome & Principe", 41: "Senegal", 42: "Seychelles", 43: "Sierra Leone", 44: "Somalia",
    45: "South Africa", 46: "Sudan", 47: "Eswatini", 48: "Tanzania", 49: "DR Congo",
    50: "Togo", 51: "Tunisia", 52: "Uganda", 53: "Congo", 54: "Zambia",
    55: "Zimbabwe", 106: "Afghanistan", 107: "Bahrain", 108: "Bangladesh", 109: "Brunei",
    110: "China", 111: "Hong Kong", 112: "India", 113: "Indonesia", 114: "Iran",
    115: "Iraq", 116: "Japan", 117: "Jordan", 118: "Cambodia", 119: "Kazakhstan",
    120: "Kuwait", 121: "Kyrgyzstan", 122: "Laos", 123: "Lebanon", 124: "Macau",
    125: "Malaysia", 126: "Maldives", 127: "Myanmar", 128: "Nepal", 129: "North Korea",
    130: "Oman", 131: "Pakistan", 132: "Qatar", 133: "Saudi Arabia", 134: "Singapore",
    135: "South Korea", 136: "Sri Lanka", 137: "Syria", 138: "Chinese Taipei", 139: "Tajikistan",
    140: "Thailand", 141: "Philippines", 142: "Turkmenistan", 143: "United Arab Emirates", 144: "Uzbekistan",
    145: "Vietnam", 146: "Yemen", 359: "Antigua & Barbuda", 360: "Aruba", 361: "Barbados",
    362: "Belize", 363: "Bermuda", 364: "Canada", 365: "Cayman Islands", 366: "Costa Rica",
    367: "Cuba", 368: "Dominica", 370: "El Salvador", 371: "Grenada", 373: "Guatemala",
    374: "Guyana", 375: "Haiti", 376: "Honduras", 377: "Jamaica", 379: "Mexico",
    380: "Netherlands Antilles", 381: "Nicaragua", 382: "Panama", 383: "Puerto Rico", 384: "St Lucia",
    385: "St Kitts & Nevis", 386: "St Vincent", 387: "Suriname", 388: "Bahamas", 389: "Trinidad & Tobago",
    390: "USA", 752: "Albania", 753: "Andorra", 754: "Armenia", 755: "Austria",
    756: "Azerbaijan", 757: "Belgium", 758: "Belarus", 759: "Bosnia & Herzegovina", 760: "Bulgaria",
    761: "Croatia", 762: "Cyprus", 763: "Czechia", 764: "Denmark", 765: "England",
    766: "Estonia", 767: "Faroe Islands", 768: "Finland", 769: "France", 770: "Georgia",
    771: "Germany", 772: "Greece", 773: "Hungary", 774: "Iceland", 775: "Israel",
    776: "Italy", 777: "Latvia", 778: "Liechtenstein", 779: "Lithuania", 780: "Luxembourg",
    781: "North Macedonia", 782: "Malta", 783: "Moldova", 784: "Netherlands", 785: "Northern Ireland",
    786: "Norway", 787: "Poland", 788: "Portugal", 789: "Republic of Ireland", 790: "Romania",
    791: "Russia", 792: "San Marino", 793: "Scotland", 794: "Slovakia", 795: "Slovenia",
    796: "Spain", 797: "Sweden", 798: "Switzerland", 799: "Turkey", 800: "Ukraine",
    801: "Wales", 802: "Serbia", 804: "Kosovo", 1435: "Australia", 1436: "Cook Islands",
    1437: "Fiji", 1438: "New Zealand", 1439: "Papua New Guinea", 1440: "Solomon Islands", 1441: "Tahiti",
    1442: "Tonga", 1443: "Vanuatu", 1444: "Samoa", 1649: "Argentina", 1650: "Bolivia",
    1651: "Brazil", 1652: "Chile", 1653: "Colombia", 1654: "Ecuador", 1655: "Paraguay",
    1656: "Peru", 1657: "Uruguay", 1658: "Venezuela", 1662: "Palestine", 114502: "Basque Country",
    129504: "American Samoa", 129505: "Mongolia", 129508: "Guam", 129511: "Eritrea", 129514: "Anguilla",
    129517: "British Virgin Islands", 129520: "Montserrat", 129523: "US Virgin Islands", 129526: "Turks and Caicos Islands", 129532: "New Caledonia",
    131012: "Bhutan", 142527: "Dominican Republic", 209002: "Kiribati", 214394: "Gibraltar", 214395: "Bonaire",
    215446: "Crimea", 217945: "Kosovo", 219991: "Kosovo", 917496: "French Guiana", 917498: "Guadeloupe",
    917502: "Martinique", 917506: "Sint Maarten", 917508: "Saint-Martin", 917510: "Reunion", 918740: "Mayotte",
    918745: "Wallis & Futuna", 918748: "St Pierre & Miquelon", 919586: "Comoros", 5626837: "East Timor", 8162661: "Monaco",
    13100103: "Zanzibar", 13113220: "South Sudan", 15064643: "Micronesia", 23008660: "Northern Mariana Islands", 23088616: "Tonga",
    62002127: "Montenegro", 82082526: "St Barthelemy", 2000018151: "Kosovo",
}


def _iso(val: Any) -> str | None:
    if val is None:
        return None
    if isinstance(val, (date, dt_time)):
        return val.isoformat()
    return str(val)


def _dmy(val: Any) -> str | None:
    if val is None:
        return None
    if isinstance(val, date):
        return val.strftime("%d/%m/%Y")
    return str(val)


def _int(val: Any, default: int | None = None) -> int | None:
    if val is None:
        return default
    try:
        return int(val)
    except Exception:
        return default


def _float(val: Any, default: float | None = None) -> float | None:
    if val is None:
        return default
    try:
        return float(val)
    except Exception:
        return default


def _clamp_attr(val: Any, default: int = 10) -> int:
    parsed = _int(val, default)
    if parsed is None:
        return default
    return max(1, min(20, parsed))


def _clamp_pct(val: Any) -> int | None:
    parsed = _int(val, None)
    if parsed is None:
        return None
    if parsed > 100:
        parsed = round(parsed / 100)
    return max(0, min(100, parsed))


def _pct_from_raw(val: Any) -> int | None:
    """Convert a raw 0-10,000 condition/sharpness store to a 0-100 percentage.

    The save keeps these as `u16` fractions of a percent, so a raw 100 means 1%
    and a raw 10,000 means 100%. `_clamp_pct` cannot tell a raw 100 from a scaled
    100, which made a fully-fit player at raw 10,000 and a rusty one at raw 100
    both render as "100%".
    """
    parsed = _int(val, None)
    if parsed is None:
        return None
    if parsed < 0:
        return None
    return max(0, min(100, int(round(parsed / 100))))


def _enum_token(value: Any) -> str:
    """Lowercase token for an enum-or-string field, ignoring any module prefix.

    `InjuryRecordKind` is a StrEnum, so `str()` already yields "typed"; plain
    Enums would yield "Module.Kind.MEMBER". Taking the last dotted segment makes
    both shapes comparable without importing the enum type.
    """
    if value is None:
        return ""
    raw = getattr(value, "value", value)
    return str(raw or "").strip().lower().split(".")[-1]


def _injury_row_state(inj: Any, game_date: Any) -> tuple[bool, str, bool]:
    """Classify one injury row as currently active.

    Returns `(is_active, kind_token, date_is_expected_return)`.

    The save has two injury stores. `history` rows are what happened; `typed`
    rows carry the **expected return date** in the same `date` field. Matching on
    substring "current"/"active" therefore dropped every typed row, because the
    StrEnum value is literally "typed" — which is the only store that says who is
    actually unavailable and for how long.
    """
    kind = _enum_token(getattr(inj, "kind", None))
    if kind in {"history", "past", "previous"}:
        return False, kind, False

    inj_date = getattr(inj, "date", None)
    if kind in {"typed", "current", "active"}:
        is_expected_return = kind == "typed"
        if inj_date is None or game_date is None:
            return True, kind, is_expected_return
        try:
            return inj_date >= game_date, kind, is_expected_return
        except TypeError:
            return True, kind, is_expected_return

    if bool(getattr(inj, "is_active", False)):
        return True, kind or "current", False
    days_rem = _int(_first_attr(inj, ("days_remaining", "days_left", "duration_days")), None)
    if days_rem is not None:
        return days_rem > 0, kind or "current", False
    if not kind:
        if inj_date is not None and game_date is not None:
            try:
                return (game_date - inj_date).days <= 30, "current", False
            except TypeError:
                pass
        return True, "current", False
    return False, kind, False


def _injury_dedup_key(item: dict[str, Any]) -> tuple[Any, str, str]:
    """Dedupe key for one injury row: player, type, and the date shown.

    Keying on (player, type) alone collapsed two separate injuries of the same
    type; the date distinguishes a fresh knock from an older one.
    """
    return (
        item.get("playerUid"),
        str(item.get("typeName") or "").lower(),
        str(item.get("expectedReturn") or item.get("date") or ""),
    )


def _get_attr(obj: Any, attr_name: str, default: Any = None) -> Any:
    if obj is None:
        return default
    try:
        val = getattr(obj, attr_name, default)
        if callable(val):
            val = val()
        return val if val is not None else default
    except Exception:
        return default


def _first_attr(obj: Any, names: tuple[str, ...], default: Any = None) -> Any:
    if obj is None:
        return default
    for name in names:
        val = _get_attr(obj, name, None)
        if val is not None:
            return val
    return default


def _label(coded: Any) -> str | None:
    if coded is None:
        return None
    lbl = getattr(coded, "label", None)
    if lbl is not None:
        name = getattr(lbl, "name", str(lbl))
        return None if name == "UNKNOWN" else name.replace("_", " ").title()
    name_attr = getattr(coded, "name", None)
    if isinstance(name_attr, str) and name_attr.strip():
        return None if name_attr == "UNKNOWN" else name_attr.replace("_", " ").title()
    text = str(coded).strip()
    if not text or text.upper() == "UNKNOWN":
        return None
    return text.replace("_", " ").title() if "_" in text and text.isupper() else text


_NON_STRICT_KWARG_CANDIDATES: dict[str, Any] = {
    "strict": False,
    "check": False,
    "validate": False,
    "skip_checks": True,
    "verify": False,
}


def _sanitize_reader_note(raw: str) -> str:
    """Strip noisy external GitHub issue URLs and fmsave validate boilerplate."""
    text = str(raw or "").strip()
    if not text:
        return ""
    text = re.sub(
        r"\s*Please report (?:it|this) at https?://\S+(?:\s+with the output of[^.]*)?\.?",
        "",
        text,
        flags=re.IGNORECASE,
    )
    text = re.sub(r"\s*\(?https?://[^\s)]+\)?", "", text)
    text = re.sub(r"\s{2,}", " ", text).strip()
    if len(text) > 220:
        text = text[:217].rstrip() + "..."
    return text


def _record_warning(msg: str) -> None:
    clean = _sanitize_reader_note(msg)
    if clean and clean not in _STATE["warnings"]:
        _STATE["warnings"].append(clean)


def _record_fast_fallback(name: str, exc: Exception) -> None:
    """Record fast-path fallback diagnostics on real fmsave builds without polluting stub tests."""
    if hasattr(fmsave, "__path__") or not isinstance(exc, ModuleNotFoundError):
        _record_warning(f"{name}_fast fallback: {type(exc).__name__}")


def _get_non_strict_kwargs(fn: Any) -> dict[str, Any]:
    """Inspect callable signature for any non-strict / bypass-checks parameters."""
    try:
        sig = inspect.signature(fn)
    except Exception:
        return {}
    supported: dict[str, Any] = {}
    for param_name, param in sig.parameters.items():
        if param.kind in (
            inspect.Parameter.POSITIONAL_OR_KEYWORD,
            inspect.Parameter.KEYWORD_ONLY,
        ) and param_name in _NON_STRICT_KWARG_CANDIDATES:
            supported[param_name] = _NON_STRICT_KWARG_CANDIDATES[param_name]
    return supported


def _is_reader_check_error(exc: Exception) -> bool:
    cls_name = type(exc).__name__
    return cls_name in ("ReaderCheckError", "GateCheckError") or "ReaderCheckError" in str(exc)


def _safe_call(fn: Any, label: str = "section", default: Any = ()):
    non_strict_kwargs = _get_non_strict_kwargs(fn)
    try:
        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            result = fn(**non_strict_kwargs) if non_strict_kwargs else fn()
        for w in caught:
            msg = _sanitize_reader_note(str(w.message))
            if msg:
                _record_warning(f"{label}: {msg}")
        return result if result is not None else default
    except Exception as exc:  # noqa: BLE001
        if _is_reader_check_error(exc) and non_strict_kwargs:
            try:
                with warnings.catch_warnings(record=True) as caught_retry:
                    warnings.simplefilter("always")
                    result = fn(**non_strict_kwargs)
                for w in caught_retry:
                    msg = _sanitize_reader_note(str(w.message))
                    if msg:
                        _record_warning(f"{label}: {msg}")
                return result if result is not None else default
            except Exception as retry_exc:  # noqa: BLE001
                exc = retry_exc
        if label in ("tactics", "selections", "set_pieces") and _is_reader_check_error(exc):
            if not _STATE.get("tactics_man_note_recorded"):
                _STATE["tactics_man_note_recorded"] = True
                _record_warning(
                    "FM27 27.1 tactics/set-pieces binary layout is not yet supported by fmsave; Tactical War Room & Best XI are built directly from your squad attributes and positions"
                )
            return default
        _record_warning(f"Section '{label}' unavailable ({type(exc).__name__})")
        return default


def _fmsave_version_tuple() -> tuple[int, ...]:
    raw = str(getattr(fmsave, "__version__", "0.0.0") or "0.0.0")
    parts: list[int] = []
    for tok in re.findall(r"\d+", raw)[:3]:
        parts.append(int(tok))
    while len(parts) < 3:
        parts.append(0)
    return tuple(parts)


def _is_fm27_27_1_unsupported_stats_build(save: Any) -> bool:
    """Detect FM27 27.1.x builds ONLY on older fmsave (< 0.14.3) where upstream fmsave
    raised unbypassable ReaderCheckError on player_season_stats / team_match_stats.
    fmsave 0.14.3+ decodes both tables cleanly on FM27 27.1.0."""
    if _fmsave_version_tuple() >= (0, 14, 3):
        return False
    if save is None:
        return False
    info = getattr(save, "info", None)
    if info is None:
        return False
    game_str = str(getattr(info, "game", "") or "").lower()
    build_str = str(getattr(info, "build", "") or "").lower()
    return ("27" in game_str or build_str.startswith("27.")) and build_str.startswith("27.1")


def _extract_nation_row_key(n: Any) -> int | None:
    """Extract the exact save-local nation key from a save.nations() row (NEVER list index)."""
    for attr in ("nation_id", "nation_uid", "uid", "unique_id"):
        val = getattr(n, attr, None)
        if val is not None:
            parsed = _int(val, None)
            if parsed is not None:
                return parsed
    return None


def _build_nation_lookup(save: Any) -> dict[int, str]:
    """Build exact nation_key -> country name map from save.nations() via _safe_call.
    Maps strictly by exact matching key (nation_id / nation_uid / uid / unique_id) —
    NEVER by list index and NEVER by polluting the map with colliding database_id keys."""
    cached = _STATE.get("nation_lookup")
    if isinstance(cached, dict) and cached:
        return cached
    lookup: dict[int, str] = {}
    nations_fn = getattr(save, "nations", None)
    if callable(nations_fn):
        rows = _safe_call(nations_fn, "nations", default=()) or ()
        for n in rows:
            n_key = _extract_nation_row_key(n)
            if n_key is None:
                continue
            db_id = _int(getattr(n, "database_id", None), None)
            explicit_name = (
                getattr(n, "name", None)
                or getattr(n, "short_name", None)
                or getattr(n, "nationality", None)
            )
            resolved: str | None = None
            if isinstance(explicit_name, str) and explicit_name.strip():
                resolved = explicit_name.strip()
            elif db_id is not None and db_id in FM_NATION_DB_ID_NAMES:
                resolved = FM_NATION_DB_ID_NAMES[db_id]
            if resolved:
                lookup[n_key] = resolved
    _STATE["nation_lookup"] = lookup
    return lookup


def _resolve_player_nationality(
    p: Any, nation_lookup: dict[int, str] | None = None, default: str | None = None
) -> str | None:
    for attr in ("nation_name", "nationality", "country_name"):
        val = getattr(p, attr, None)
        if isinstance(val, str) and val.strip() and val.strip().lower() not in ("unknown", "none", "fm"):
            return val.strip()
    nat_obj = getattr(p, "nation", None)
    if nat_obj is not None:
        if isinstance(nat_obj, str) and nat_obj.strip():
            return nat_obj.strip()
        nat_name = getattr(nat_obj, "name", None)
        if isinstance(nat_name, str) and nat_name.strip():
            return nat_name.strip()
    n_key: int | None = None
    for attr in ("nation_id", "nationality_uid", "nation_uid"):
        raw = getattr(p, attr, None)
        if raw is not None:
            n_key = _int(raw, None)
            if n_key is not None:
                break
    if n_key is not None:
        if nation_lookup and n_key in nation_lookup:
            return nation_lookup[n_key]
        # Never look up a save-local nation_id in FM_NATION_DB_ID_NAMES (causes Algeria/Mali/etc. mismatches)
        return default
    return default


def _extract_staff_scouting_knowledge(
    staff_obj: Any, nation_lookup: dict[int, str] | None = None
) -> list[dict[str, Any]]:
    """Extract fmsave 0.18.0+ Staff.scouting_knowledge into resolved top-5 nations."""
    if staff_obj is None:
        return []
    raw_entries = getattr(staff_obj, "scouting_knowledge", None)
    if not raw_entries:
        return []
    nation_map = nation_lookup if nation_lookup is not None else (_STATE.get("nation_lookup") or {})
    best_by_nation: dict[int, tuple[str, int]] = {}
    try:
        iterator = iter(raw_entries)
    except TypeError:
        return []
    for entry in iterator:
        n_id = _int(getattr(entry, "nation_id", None), None)
        pct = _int(getattr(entry, "raw_knowledge", None), None)
        if pct is None:
            pct = _int(getattr(entry, "knowledge_pct", None), None)
        if n_id is None or pct is None or pct <= 0:
            continue
        nation_name = nation_map.get(n_id)
        if not nation_name or not str(nation_name).strip():
            continue
        clamped_pct = min(100, pct)
        clean_name = str(nation_name).strip()
        prev = best_by_nation.get(n_id)
        if prev is None or clamped_pct > prev[1]:
            best_by_nation[n_id] = (clean_name, clamped_pct)
    ranked = sorted(
        best_by_nation.items(),
        key=lambda item: (-item[1][1], item[1][0]),
    )
    return [
        {"nation": name, "nationId": n_id, "knowledgePct": pct}
        for n_id, (name, pct) in ranked[:5]
    ]


def _to_json_safe(obj: Any, depth: int = 0) -> Any:
    if depth > 3 or obj is None or isinstance(obj, (bool, int, float, str)):
        return obj
    if isinstance(obj, (date, dt_time)):
        return obj.isoformat()
    if isinstance(obj, dict):
        out: dict[str, Any] = {}
        for idx, (k, v) in enumerate(obj.items()):
            if idx >= 40:
                break
            ks = str(k)
            # Never serialize hidden/CA/PA fields even from generic dicts
            if ks.lower() in ("ca", "pa", "current_ability", "potential_ability", "consistency", "important_matches", "injury_proneness", "versatility"):
                continue
            out[ks] = _to_json_safe(v, depth + 1)
        return out
    if isinstance(obj, (list, tuple, set)):
        return [_to_json_safe(v, depth + 1) for v in list(obj)[:40]]
    # fmsave's frozen+slots records carry no __dict__, so without this branch they degrade to
    # a repr string and every field (e.g. Sponsorship.dates_reordered) is lost.
    if _is_dataclass(obj) and not isinstance(obj, type):
        return _to_json_safe(
            {f.name: getattr(obj, f.name, None) for f in _dc_fields(obj)},
            depth + 1,
        )
    if hasattr(obj, "__dict__") and not hasattr(obj, "value"):
        return _to_json_safe(
            {k: v for k, v in vars(obj).items() if not k.startswith("_")},
            depth + 1,
        )
    lbl = _label(obj)
    if lbl is not None and not lbl.startswith("<"):
        return lbl
    return str(obj)


def _months_until(target_date: Any, game_date: Any) -> int:
    if target_date is None:
        return 0
    if isinstance(target_date, date) and isinstance(game_date, date):
        diff_days = (target_date - game_date).days
        if diff_days <= 0:
            return 0
        return max(0, round(diff_days / 30.4375))
    return 12


def _derive_scout_badges(
    consistency: int | None,
    important_matches: int | None,
    injury_proneness: int | None,
    versatility: int | None,
) -> list[str]:
    badges: list[str] = []
    if (consistency or 0) >= 14:
        badges.append("Consistent Performer")
    if (important_matches or 0) >= 14:
        badges.append("Big-Game Player")
    if (injury_proneness or 0) >= 14:
        badges.append("Injury-Prone")
    if (versatility or 0) >= 14:
        badges.append("Versatile")
    return badges


def _compute_relative_star(val: int, squad_median: float) -> float:
    if not val or val <= 0:
        return 2.5
    baseline = squad_median if squad_median > 0 else 90.0
    diff = val - baseline
    stars = 3.0 + (diff / 18.0)
    clamped = max(1.0, min(5.0, stars))
    return round(clamped * 2.0) / 2.0


def _infer_personality_label(det: int, pers: Any) -> str:
    prof = _int(_first_attr(pers, ("professionalism",)), 10) or 10
    amb = _int(_first_attr(pers, ("ambition",)), 10) or 10
    if prof >= 15 and det >= 14:
        return "Model Citizen / Professional"
    if prof >= 15:
        return "Professional"
    if det >= 16:
        return "Determined"
    if det >= 14:
        return "Fairly Determined"
    if amb >= 15:
        return "Ambitious"
    return "Balanced"


def _extract_52_attributes(p: Any, attrs: Any) -> dict[str, int]:
    """Extracts all 52 FM27 player attributes (14 Technical, 14 Mental, 8 Physical,
    11 Goalkeeping + 5 overlapping/alias attributes), strictly clamped to 1–20."""
    src = attrs if attrs is not None else p

    def _a(names: tuple[str, ...], default: int = 10) -> int:
        val = _first_attr(src, names, None)
        if val is None and src is not p:
            val = _first_attr(p, names, None)
        return _clamp_attr(val, default)

    free_kicks = _a(("free_kicks", "free_kick_taking"), 10)
    penalties = _a(("penalties", "penalty_taking"), 10)
    first_touch = _a(("first_touch",), 10)
    passing = _a(("passing",), 10)
    throwing = _a(("throwing", "gk_throwing"), 10)

    return {
        # Technical (14)
        "corners": _a(("corners",)),
        "crossing": _a(("crossing",)),
        "dribbling": _a(("dribbling",)),
        "finishing": _a(("finishing",)),
        "firstTouch": first_touch,
        "freeKicks": free_kicks,
        "heading": _a(("heading",)),
        "longShots": _a(("long_shots",)),
        "longThrows": _a(("long_throws",)),
        "marking": _a(("marking",)),
        "passing": passing,
        "penalties": penalties,
        "tackling": _a(("tackling",)),
        "technique": _a(("technique",)),
        # Mental (14)
        "aggression": _a(("aggression",)),
        "anticipation": _a(("anticipation",)),
        "bravery": _a(("bravery",)),
        "composure": _a(("composure",)),
        "concentration": _a(("concentration",)),
        "decisions": _a(("decisions",)),
        "determination": _a(("determination",)),
        "flair": _a(("flair",)),
        "leadership": _a(("leadership",)),
        "offTheBall": _a(("off_the_ball",)),
        "positioning": _a(("positioning",)),
        "teamwork": _a(("teamwork",)),
        "vision": _a(("vision",)),
        "workRate": _a(("work_rate",)),
        # Physical (8)
        "acceleration": _a(("acceleration",)),
        "agility": _a(("agility",)),
        "balance": _a(("balance",)),
        "jumpingReach": _a(("jumping_reach",)),
        "naturalFitness": _a(("natural_fitness",)),
        "pace": _a(("pace",)),
        "stamina": _a(("stamina",)),
        "strength": _a(("strength",)),
        # Goalkeeping (11)
        "aerialReach": _a(("aerial_reach", "aerial_ability"), 1),
        "commandOfArea": _a(("command_of_area",), 1),
        "communication": _a(("communication",), 1),
        "eccentricity": _a(("eccentricity",), 1),
        "handling": _a(("handling",), 1),
        "kicking": _a(("kicking",), 1),
        "oneOnOnes": _a(("one_on_ones",), 1),
        "punching": _a(("punching", "tendency_to_punch"), 1),
        "reflexes": _a(("reflexes",), 1),
        "rushingOut": _a(("rushing_out", "tendency_to_rush_out", "rushing_out_tendency"), 1),
        "throwing": throwing,
        # Overlapping / Aliases (5) -> 52 total keys
        "firstTouchGk": first_touch,
        "passingGk": passing,
        "throwingDistance": throwing,
        "freeKickTaking": free_kicks,
        "penaltyTaking": penalties,
    }


def _extract_traits(p: Any) -> list[str]:
    raw_traits = (
        _first_attr(p, ("traits", "player_traits", "preferred_moves", "ppms"), [])
        or []
    )
    out: list[str] = []
    try:
        for t in raw_traits:
            lbl = _label(t)
            if lbl and lbl not in out:
                out.append(lbl)
    except Exception:
        pass
    return out


def _extract_reliability_badges(p: Any, pers: Any) -> list[str]:
    attrs = _first_attr(p, ("attributes",), None)
    hidden = _first_attr(p, ("hidden_attributes", "hidden", "reliability"), None)
    consistency = _int(
        _first_attr(p, ("consistency",))
        or _first_attr(attrs, ("consistency",))
        or _first_attr(pers, ("consistency",))
        or _first_attr(hidden, ("consistency",)),
        10,
    )
    important_matches = _int(
        _first_attr(p, ("important_matches",))
        or _first_attr(attrs, ("important_matches",))
        or _first_attr(pers, ("important_matches",))
        or _first_attr(hidden, ("important_matches",)),
        10,
    )
    injury_proneness = _int(
        _first_attr(p, ("injury_proneness",))
        or _first_attr(attrs, ("injury_proneness",))
        or _first_attr(pers, ("injury_proneness",))
        or _first_attr(hidden, ("injury_proneness",)),
        10,
    )
    versatility = _int(
        _first_attr(p, ("versatility",))
        or _first_attr(attrs, ("versatility",))
        or _first_attr(pers, ("versatility",))
        or _first_attr(hidden, ("versatility",)),
        10,
    )
    return _derive_scout_badges(
        consistency, important_matches, injury_proneness, versatility
    )


def _exit_game_db_borrow() -> None:
    cm = _STATE.get("game_db_cm")
    if cm is not None:
        try:
            cm.__exit__(None, None, None)
        except Exception:
            pass
        _STATE["game_db_cm"] = None


def _evict_finished_player_phase_cache(save: Any) -> None:
    if save is None:
        return
    ctx = getattr(save, "_context", None)
    if ctx is not None:
        cache = getattr(ctx, "_cache", None)
        if isinstance(cache, dict):
            keep_tokens = (
                "club", "team", "comp", "stage", "stadium", "managed", "gate",
                "span", "fixture", "league", "rules",
            )
            for k in list(cache.keys()):
                k_str = str(k).lower()
                if not any(tok in k_str for tok in keep_tokens):
                    cache.pop(k, None)
    gc.collect()


def _evict_finished_span_phase_cache(save: Any) -> None:
    """Drop heavy span/fixture/league/stage/stadium context caches once Stage 4 finishes
    while preserving club/team/managed/gate metadata needed by finalize."""
    if save is None:
        return
    ctx = getattr(save, "_context", None)
    if ctx is not None:
        cache = getattr(ctx, "_cache", None)
        if isinstance(cache, dict):
            drop_tokens = ("span", "fixture", "league", "rules", "stage", "stadium")
            keep_tokens = ("club", "team")
            for k in list(cache.keys()):
                k_str = str(k).lower()
                if any(tok in k_str for tok in drop_tokens) and not any(
                    keep in k_str for keep in keep_tokens
                ):
                    cache.pop(k, None)
    gc.collect()


def step_close() -> None:
    _exit_game_db_borrow()
    save = _STATE.get("save")
    if save is not None:
        try:
            save.close()
        except Exception:
            pass
    _STATE["save"] = None
    _STATE["meta"] = None
    _STATE["club_uid"] = None
    _STATE["club_name"] = None
    _STATE["club_reputation"] = None
    _STATE["club_division_id"] = None
    _STATE["manager_staff_uid"] = None
    _STATE["first_team_id"] = None
    _STATE["club_team_ids"] = set()
    _STATE["club_name_by_team_id"] = {}
    _STATE["prefetched_sponsorships"] = None
    _STATE["prefetched_match_summaries"] = None
    _STATE["prefetched_stage_index"] = None
    _STATE["prefetched_competition_index"] = None
    _STATE["prefetched_stadium_index"] = None
    _STATE["span_kept_fixtures"] = None
    _STATE["defer_competition_rules"] = False
    _STATE["defer_division_benchmarks"] = False
    _STATE["tactics_man_note_recorded"] = False
    _STATE["import_scope"] = "managed_club_only"
    _STATE["fast_sync"] = False
    _STATE["layout_base_override"] = None
    _STATE["fast_sync_warning_recorded"] = False
    _STATE["game_date"] = None
    _STATE["wage_budget_weekly"] = None
    _STATE["squad_uids"] = set()
    _STATE["loans_out_uids"] = set()
    _STATE["squad_pindex_map"] = {}
    _STATE["squad_season_players_by_uid"] = {}
    _STATE["squad_history_selectors"] = {}
    _STATE["squad_omitted_history_selectors"] = frozenset()
    _STATE["squad_match_windows"] = {}
    _STATE["club_index_refs"] = None
    _STATE["players_fast_decoded"] = False
    _STATE["missing_contract_uids"] = set()
    _STATE["suspensions_hint_uids"] = set()
    _STATE["players_out"] = []
    _STATE["loans_out"] = []
    _STATE["raw_loans_out"] = []
    _STATE["loans_out_pos_by_uid"] = {}
    _STATE["staff_out"] = []
    _STATE["played_matches"] = []
    _STATE["upcoming_fixtures"] = []
    _STATE["league_standing"] = None
    _STATE["finances"] = None
    _STATE["monthly_finances"] = []
    _STATE["direct_injuries"] = []
    _STATE["active_injuries"] = []
    _STATE["active_suspensions"] = []
    _STATE["tactics"] = []
    _STATE["governance"] = None
    _STATE["binary_forensics"] = None
    _STATE["club_unique_id"] = None
    _STATE["mentoring"] = []
    _STATE["facilities"] = {}
    _STATE["sponsorships"] = []
    _STATE["transfer_windows"] = {"isOpen": False}
    _STATE["active_transfer_offers"] = []
    _STATE["competition_rules"] = {}
    _STATE["division_benchmarks"] = None
    _STATE["selections"] = {}
    _STATE["set_pieces"] = {}
    _STATE["training"] = {}
    _STATE["squad_planner"] = []
    _STATE["job_vacancies"] = []
    _STATE["player_match_stats"] = {}
    _STATE.pop("player_match_stats_raw", None)
    _STATE["team_match_stats"] = []
    _STATE["player_season_history"] = {}
    _STATE["recruitment_targets"] = []
    _STATE["warnings"] = []
    _STATE["step_timings_ms"] = {}
    _STATE["comp_name_by_id"] = {}
    _STATE["nation_lookup"] = {}
    gc.collect()


def _record_fast_sync_skip_note() -> None:
    """Record a single concise Fast Sync note in extractionWarnings once per decode."""
    if not _STATE.get("fast_sync_warning_recorded"):
        _STATE["fast_sync_warning_recorded"] = True
        _STATE["warnings"].append(
            "Fast Sync: skipped global injuries, facilities, competition rules, transfer windows, optional club dumps, market scan, and player_season_stats / match / career history (core club data intact)"
        )


def _record_step_timing(step_key: str, started_ts: float) -> int:
    """Record wall-clock duration in ms for a sub-step so slow tables are immediately visible."""
    elapsed_ms = max(0, int(round((time.monotonic() - started_ts) * 1000)))
    _STATE["step_timings_ms"][step_key] = elapsed_ms
    return elapsed_ms


def _inspect_supported_kwargs(fn: Any, candidates: dict[str, Any]) -> dict[str, Any]:
    """Inspect a callable's signature via inspect.signature and return only
    non-None kwargs accepted by that callable."""
    if not callable(fn):
        return {}
    try:
        sig = inspect.signature(fn)
    except (TypeError, ValueError):
        return {}
    params = sig.parameters
    accepts_var_kw = any(
        p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values()
    )
    matched: dict[str, Any] = {}
    for k, v in candidates.items():
        if v is None:
            continue
        if k in params or accepts_var_kw:
            matched[k] = v
    return matched


def _open_table_stream(
    save: Any,
    method_name: str,
    *,
    club_uid: int | None = None,
    squad_uids: set[int] | None = None,
    try_where_club: bool = True,
) -> tuple[Any, Any, bool]:
    """Open an fmsave table lazily using inspect.signature native filter kwargs
    when supported, and optionally a lazy .where(club_uid=...) view.
    NEVER materializes massive global tables via list(...).
    Returns (primary_iterable, fallback_table_or_none, used_scoped_filter)."""
    fn = getattr(save, method_name, None)
    if not callable(fn):
        return (None, None, False)

    candidates: dict[str, Any] = {}
    if club_uid is not None:
        candidates["club_uid"] = club_uid
        candidates["team_id"] = club_uid
    if squad_uids:
        candidates["player_uids"] = squad_uids
        candidates["uids"] = squad_uids

    native_kwargs = _inspect_supported_kwargs(fn, candidates)
    # If callable accepts **kwargs, prefer canonical fmsave param names only
    if "club_uid" in native_kwargs and "team_id" in native_kwargs:
        native_kwargs.pop("team_id", None)
    if "player_uids" in native_kwargs and "uids" in native_kwargs:
        native_kwargs.pop("uids", None)

    if native_kwargs:
        try:
            scoped_table = fn(**native_kwargs)
            if scoped_table is not None:
                return (scoped_table, None, True)
        except Exception:
            pass

    base_table = _safe_call(fn, method_name, default=None)
    if base_table is None:
        return (None, None, False)

    if try_where_club and club_uid is not None and hasattr(base_table, "where"):
        where_fn = getattr(base_table, "where", None)
        if callable(where_fn):
            where_kwargs = _inspect_supported_kwargs(where_fn, {"club_uid": club_uid})
            if where_kwargs:
                try:
                    scoped_view = where_fn(**where_kwargs)
                    if scoped_view is not None and hasattr(scoped_view, "__iter__"):
                        return (scoped_view, base_table, True)
                except Exception:
                    pass

    return (base_table, None, False)


def _open_save_non_strict(path: str) -> Any:
    """Open .fm save passing strict=False and competition_names whenever fmsave.open supports them."""
    if _layout_patcher is not None:
        try:
            _layout_patcher.apply_fmsave_runtime_patches()
        except Exception:
            pass
    open_kwargs = _get_non_strict_kwargs(fmsave.open)
    comp_kw = _inspect_supported_kwargs(
        fmsave.open, {"competition_names": FM_COMPETITION_DB_ID_NAMES}
    )
    if "competition_names" in comp_kw:
        open_kwargs["competition_names"] = FM_COMPETITION_DB_ID_NAMES
    if open_kwargs:
        return fmsave.open(path, **open_kwargs)
    return fmsave.open(path)


def _collect_patch_section_status() -> dict[str, bool]:
    """Map completed extraction phases to clean/unavailable flags for patch diagnostics."""
    return {
        "players": bool(_STATE.get("players_out")),
        "staff": bool(_STATE.get("staff_out")),
        "finances": _STATE.get("finances") is not None,
        "tactics": bool(_STATE.get("tactics")),
        "selections": bool(_STATE.get("selections")),
        "set_pieces": bool(_STATE.get("set_pieces")),
        "season_stats": bool(
            _STATE.get("player_match_stats")
            or _STATE.get("player_season_history")
            or _STATE.get("team_match_stats")
        ),
        "fixtures": bool(_STATE.get("played_matches") or _STATE.get("upcoming_fixtures")),
        "league_table": _STATE.get("league_standing") is not None,
        "governance": bool(
            ((_STATE.get("governance") or {}).get("managerContract") or {}).get("available")
        ),
        "binary_forensics": _STATE.get("binary_forensics") is not None,
    }


def _build_patch_compatibility(
    build_str: str,
    extracted: dict[str, bool] | None = None,
    layout_base: str | None = None,
) -> dict[str, Any]:
    """Structured, non-fatal patch diagnostics for the loaded build (never raises)."""
    if _layout_patcher is not None:
        try:
            return _layout_patcher.build_patch_compatibility_summary(
                build_str, extracted, layout_base or _STATE.get("layout_base_override")
            )
        except Exception:
            pass
    normalized = str(build_str or "unknown")
    return {
        "detectedBuild": normalized,
        "isFm27": normalized.startswith("27."),
        "layoutStatus": "unknown",
        "layoutBase": None,
        "isUntestedBuild": False,
        "runtimePatchesApplied": False,
        "dynamicBuildRegistered": False,
        "sections": [],
        "summary": f"{normalized} · runtime layout diagnostics unavailable",
        "advisory": None,
        "generatedAtIso": None,
    }


def _extract_captaincy(
    save: Any,
    club_uid: int | None,
    player_name_by_uid: dict[int, str] | None = None,
) -> dict[str, Any] | None:
    """Extract fmsave 0.18.0+ Save.captaincy() captain/vice-captain assignment for the club."""
    captaincy_fn = getattr(save, "captaincy", None)
    if not callable(captaincy_fn):
        return None
    try:
        rows = captaincy_fn() or ()
    except Exception:
        return None
    name_map = player_name_by_uid or {}
    for item in rows:
        item_club = _int(getattr(item, "club_uid", None), None)
        if club_uid is not None and item_club is not None and item_club != club_uid:
            continue
        cap_uid = _int(getattr(item, "captain_uid", None), None)
        vc_uid = _int(getattr(item, "vice_captain_uid", None), None)
        if cap_uid is None and vc_uid is None:
            continue
        return {
            "captainUid": cap_uid,
            "captainName": name_map.get(cap_uid) if cap_uid is not None else None,
            "viceCaptainUid": vc_uid,
            "viceCaptainName": name_map.get(vc_uid) if vc_uid is not None else None,
        }
    return None


def _append_club_loan_offers(
    save: Any,
    club_uid: int | None,
    active_offers_out: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Append active Save.loan_offers() involving club_uid including fmsave 0.18.0 wage %."""
    loan_offers_fn = getattr(save, "loan_offers", None)
    if not callable(loan_offers_fn) or len(active_offers_out) >= 20:
        return active_offers_out
    try:
        raw_loans = loan_offers_fn() or ()
        for item in raw_loans:
            borrower_uid = _int(getattr(item, "borrower_club_uid", None))
            lender_uid = _int(getattr(item, "lender_club_uid", None))
            if club_uid is not None and borrower_uid != club_uid and lender_uid != club_uid:
                continue
            direction = "incoming" if borrower_uid == club_uid else "outgoing"
            other_club = (
                getattr(item, "lender_club_name", None)
                if direction == "incoming"
                else getattr(item, "borrower_club_name", None)
            )
            status_lbl = _label(getattr(item, "status", None))
            monthly_fee = _int(getattr(item, "playing_monthly_fee", None), None)
            unused_monthly_fee = _int(getattr(item, "unused_monthly_fee", None), None)
            playing_wage_pct = _int(getattr(item, "playing_wage_percent", None), None)
            unused_wage_pct = _int(getattr(item, "unused_wage_percent", None), None)
            active_offers_out.append({
                "id": _int(getattr(item, "id", None), len(active_offers_out) + 1),
                "playerUid": _int(getattr(item, "player_uid", None)),
                "playerName": str(getattr(item, "player_name", None) or "Unknown Player"),
                "direction": direction,
                "otherClubName": str(other_club) if other_club else None,
                "fee": 0,
                "installmentsTotal": 0,
                "appearanceFeesTotal": 0,
                "isLoan": True,
                "playingMonthlyFee": monthly_fee,
                "unusedMonthlyFee": unused_monthly_fee,
                "playingWagePercent": playing_wage_pct,
                "unusedWagePercent": unused_wage_pct,
                "status": (
                    status_lbl.replace("_", " ").title()
                    if status_lbl and status_lbl.lower() != "unknown"
                    else "Active"
                ),
            })
            if len(active_offers_out) >= 20:
                break
    except Exception:
        pass
    return active_offers_out


def step_open(
    path: str,
    preferred_club_hint: str = "",
    import_scope: str = "managed_club_only",
    fast_sync: bool = False,
    layout_base_override: str | None = None,
) -> str:
    t0 = time.monotonic()
    step_close()
    save = _open_save_non_strict(path)
    _STATE["save"] = save
    _STATE["import_scope"] = (import_scope or "managed_club_only").strip()
    _STATE["fast_sync"] = bool(fast_sync)
    _STATE["layout_base_override"] = (
        _layout_patcher.normalize_layout_base(layout_base_override)
        if _layout_patcher is not None
        else None
    )

    info = save.info
    build_str = str(getattr(info, "build", "unknown"))
    if _layout_patcher is not None:
        try:
            _layout_patcher.reset_patch_telemetry()
        except Exception:
            pass
        if build_str.startswith("27."):
            try:
                _layout_patcher.register_dynamic_fm27_build(
                    build_str, _STATE.get("layout_base_override")
                )
            except Exception:
                pass

    # Enter ONE shared game_db section borrow across Steps 2-3 (incl. Group 4 & division benchmarks)
    ctx = getattr(save, "_context", None)
    if ctx is not None and hasattr(ctx, "section"):
        try:
            cm = ctx.section("game_db")
            cm.__enter__()
            _STATE["game_db_cm"] = cm
        except Exception:
            _STATE["game_db_cm"] = None

    managed = []
    try:
        managed = list(save.managed_clubs())
    except Exception as exc:
        _STATE["warnings"].append(f"managed_clubs: {type(exc).__name__}")

    target_club = None
    hint_lower = preferred_club_hint.strip().lower()
    if managed:
        if hint_lower:
            for mc in managed:
                cname = (getattr(mc, "club_name", None) or "").lower()
                if hint_lower in cname:
                    target_club = mc
                    break
        if target_club is None:
            target_club = managed[0]

    club_uid = getattr(target_club, "club_uid", None) if target_club else None
    club_name = getattr(target_club, "club_name", None) if target_club else None
    manager_name = getattr(target_club, "manager_name", None) if target_club else None
    manager_staff_uid = _int(getattr(target_club, "manager_staff_uid", None), None) if target_club else None
    club_balance = _int(getattr(target_club, "balance", None)) if target_club else None
    scouting_budget = _int(getattr(target_club, "scouting_budget", None), None) if target_club else None
    scouting_budget_rem = _int(getattr(target_club, "scouting_budget_remaining", None), None) if target_club else None
    club_rep = _int(_first_attr(target_club, ("reputation", "club_reputation")), None)
    club_div_id = _int(
        _first_attr(target_club, ("division_id", "competition_id", "league_id")),
        None,
    )

    # Scan clubs() to index team_id -> club_name, capture first_team_id, club_unique_id, and resolve club reputation/division
    club_name_by_team_id: dict[int, str] = {}
    first_team_id: int | None = None
    club_unique_id: int | None = None
    try:
        for c in save.clubs():
            cid = getattr(c, "uid", None)
            cname = getattr(c, "name", "") or getattr(c, "short_name", "") or ""
            c_teams = getattr(c, "teams", None) or ()
            for tm in c_teams:
                tm_id = _int(getattr(tm, "team_id", None), None)
                if tm_id is not None and cname and not getattr(tm, "is_affiliate", False):
                    club_name_by_team_id[tm_id] = str(cname)
            if club_uid is None and hint_lower and hint_lower in cname.lower():
                club_uid = cid
                club_name = cname
            if club_uid is not None and cid == club_uid:
                if club_unique_id is None:
                    club_unique_id = _int(getattr(c, "unique_id", None), None)
                if club_rep is None:
                    club_rep = _int(_first_attr(c, ("reputation", "world_reputation")), None)
                if club_div_id is None:
                    club_div_id = _int(
                        _first_attr(c, ("division_id", "competition_id", "league_id")),
                        None,
                    )
                for tm in c_teams:
                    if getattr(tm, "slot", None) == 0:
                        first_team_id = _int(getattr(tm, "team_id", None), None)
                        break
                if first_team_id is None and c_teams:
                    first_team_id = _int(getattr(c_teams[0], "team_id", None), None)
    except Exception as exc:
        _STATE["warnings"].append(f"clubs: {type(exc).__name__}")

    _STATE["club_name_by_team_id"] = club_name_by_team_id
    _STATE["club_unique_id"] = club_unique_id
    if first_team_id is not None:
        _STATE["first_team_id"] = first_team_id

    # Pre-index competition names for fast lookup (using explicit name or FM_COMPETITION_DB_ID_NAMES)
    comp_map: dict[int, str] = {}
    try:
        for c in save.competitions():
            cid = _int(getattr(c, "id", None), None)
            if cid is None:
                continue
            cname = getattr(c, "name", None)
            if not cname:
                db_id = _int(getattr(c, "database_id", None), None)
                if db_id is not None and db_id in FM_COMPETITION_DB_ID_NAMES:
                    cname = FM_COMPETITION_DB_ID_NAMES[db_id]
            if cname:
                comp_map[cid] = str(cname)
    except Exception:
        pass
    _STATE["comp_name_by_id"] = comp_map

    game_date = getattr(info, "game_date", None)
    meta = {
        "game": getattr(info, "game", "FM"),
        "build": build_str,
        "knownBuild": bool(getattr(info, "known_build", True)),
        "saveName": getattr(info, "save_name", None) or os.path.basename(path),
        "gameDateIso": _iso(game_date),
        "gameDateDmy": _dmy(game_date),
        "clubUid": club_uid,
        "clubName": club_name or "Managed Club",
        "managerName": manager_name or "Manager",
        "balance": club_balance,
        "scoutingBudget": scouting_budget,
        "scoutingBudgetRemaining": scouting_budget_rem,
        "fmsaveVersion": fmsave.__version__,
        "importScope": _STATE["import_scope"],
        "fastSync": _STATE["fast_sync"],
    }
    meta["patchCompatibility"] = _build_patch_compatibility(
        build_str, layout_base=_STATE.get("layout_base_override")
    )
    if meta["patchCompatibility"].get("isUntestedBuild"):
        untested_note = (
            f"New FM27 build {build_str} detected: dynamic layout inheritance active"
        )
        if untested_note not in _STATE["warnings"]:
            _STATE["warnings"].append(untested_note)

    # Probe managed club & save for any exposed governance fields (board/supporter confidence,
    # objectives, club vision, job security, manager contract, promises — strictly auto-read, never fabricated).
    probed_fields: list[str] = []

    def _probe_attr(obj: Any, names: tuple[str, ...]) -> tuple[str | None, Any]:
        if obj is None:
            return None, None
        for nm in names:
            try:
                val = getattr(obj, nm, None)
            except Exception:
                val = None
            if val is not None and val != "" and val != [] and val != {}:
                return nm, val
        return None, None

    def _extract_confidence(raw_val: Any) -> dict[str, Any]:
        if raw_val is None:
            return {"available": False, "grade": None, "score": None, "summary": None}
        if isinstance(raw_val, dict):
            grade = _label(raw_val.get("grade") or raw_val.get("rating") or raw_val.get("label"))
            score = _int(raw_val.get("score") or raw_val.get("value") or raw_val.get("percentage"), None)
            summary = _label(raw_val.get("summary") or raw_val.get("description") or raw_val.get("status"))
            return {"available": bool(grade or score is not None or summary), "grade": grade, "score": score, "summary": summary}
        if isinstance(raw_val, (int, float)):
            return {"available": True, "grade": None, "score": int(round(raw_val)), "summary": None}
        grade = _label(_first_attr(raw_val, ("grade", "letter_grade", "rating_grade", "label")))
        score = _int(_first_attr(raw_val, ("score", "rating", "percentage", "confidence", "value")), None)
        summary = _label(_first_attr(raw_val, ("summary", "status", "description", "mood")))
        if not grade and score is None and not summary:
            txt = _label(raw_val)
            if txt:
                grade = txt if len(txt) <= 4 else None
                summary = txt if len(txt) > 4 else None
        return {"available": bool(grade or score is not None or summary), "grade": grade, "score": score, "summary": summary}

    board_key, board_raw = _probe_attr(
        target_club,
        ("board_confidence", "board_rating", "board_grade", "confidence_board", "board_satisfaction"),
    )
    if board_key:
        probed_fields.append(f"managed_club.{board_key}")
    supp_key, supp_raw = _probe_attr(
        target_club,
        ("supporter_confidence", "supporters_confidence", "supporter_rating", "fan_confidence", "supporters_rating", "supporter_grade"),
    )
    if supp_key:
        probed_fields.append(f"managed_club.{supp_key}")
    sec_key, job_sec_raw = _probe_attr(
        target_club,
        ("job_security", "manager_job_security", "security", "status"),
    )
    if sec_key:
        probed_fields.append(f"managed_club.{sec_key}")

    board_objectives_out: list[dict[str, Any]] = []
    club_promises_out: list[dict[str, Any]] = []

    def _collect_objectives(raw_items: Any, source_label: str) -> None:
        if raw_items is None:
            return
        try:
            items = list(raw_items) if not isinstance(raw_items, (str, bytes, dict)) else ([raw_items] if isinstance(raw_items, dict) else [])
        except Exception:
            items = []
        for idx_obj, item in enumerate(items[:16]):
            if isinstance(item, dict):
                title = _label(item.get("title") or item.get("competition") or item.get("name") or item.get("category"))
                target = _label(item.get("target") or item.get("expectation") or item.get("description") or item.get("goal"))
                imp = _label(item.get("importance") or item.get("priority"))
            else:
                title = _label(_first_attr(item, ("title", "competition_name", "competition", "name", "category", "type")))
                target = _label(_first_attr(item, ("target", "expectation", "description", "goal", "requirement", "label")))
                imp = _label(_first_attr(item, ("importance", "priority", "weight")))
            if title or target:
                board_objectives_out.append({
                    "id": f"obj_{source_label}_{idx_obj}",
                    "category": "club_vision" if "vision" in source_label else "competition",
                    "title": title or "Board Objective",
                    "target": target or title or "Meet expectation",
                    "importance": imp,
                    "status": "info",
                    "source": "save_binary",
                })

    def _collect_promises(raw_items: Any, source_label: str) -> None:
        if raw_items is None:
            return
        try:
            items = list(raw_items) if not isinstance(raw_items, (str, bytes, dict)) else ([raw_items] if isinstance(raw_items, dict) else [])
        except Exception:
            items = []
        for idx_pr, item in enumerate(items[:20]):
            if isinstance(item, dict):
                subj = _label(item.get("subject") or item.get("type") or item.get("category") or "Club Promise")
                target_nm = _label(item.get("player_name") or item.get("person_name") or item.get("target"))
                summ = _label(item.get("description") or item.get("summary") or item.get("promise"))
                due = _dmy(item.get("due_date") or item.get("expiry") or item.get("deadline"))
                st = (_label(item.get("status")) or "active").lower()
            else:
                subj = _label(_first_attr(item, ("subject", "type", "promise_type", "category"))) or "Club Promise"
                target_nm = _label(_first_attr(item, ("player_name", "person_name", "recipient_name", "target")))
                summ = _label(_first_attr(item, ("description", "summary", "text", "label"))) or subj
                due = _dmy(_first_attr(item, ("due_date", "expiry", "deadline", "end_date")))
                st = (_label(_first_attr(item, ("status", "state"))) or "active").lower()
            norm_st = "breached" if "fail" in st or "brok" in st or "breach" in st else (
                "at_risk" if "risk" in st or "unhappy" in st or "concern" in st else (
                    "met" if "met" in st or "fulfill" in st or "complete" in st else "active"
                )
            )
            if summ:
                club_promises_out.append({
                    "id": f"prom_{source_label}_{idx_pr}",
                    "subject": subj,
                    "targetName": target_nm,
                    "summary": summ,
                    "dueDate": due,
                    "status": norm_st,
                    "source": "save_binary",
                })

    for attr_nm in ("board_objectives", "objectives", "expectations", "club_vision", "vision", "board_expectations"):
        val = getattr(target_club, attr_nm, None) if target_club is not None else None
        if val:
            probed_fields.append(f"managed_club.{attr_nm}")
            _collect_objectives(val, attr_nm)

    for attr_nm in ("promises", "active_promises", "manager_promises"):
        val = getattr(target_club, attr_nm, None) if target_club is not None else None
        if val:
            probed_fields.append(f"managed_club.{attr_nm}")
            _collect_promises(val, attr_nm)

    # Probe optional top-level fmsave table methods if present in newer fmsave versions
    board_requests_out: list[dict[str, Any]] = []
    for tbl_nm in ("board_confidence", "board_expectations", "club_vision", "objectives", "supporter_confidence", "promises", "manager_contracts"):
        fn = getattr(save, tbl_nm, None)
        if callable(fn):
            probed_fields.append(f"save.{tbl_nm}()")
            try:
                rows = _safe_call(fn, tbl_nm, default=()) or ()
                scoped_rows = [
                    r for r in rows
                    if club_uid is None or getattr(r, "club_uid", club_uid) == club_uid
                ]
                if "promise" in tbl_nm:
                    _collect_promises(scoped_rows, tbl_nm)
                elif "expect" in tbl_nm or "vision" in tbl_nm or "objective" in tbl_nm:
                    _collect_objectives(scoped_rows, tbl_nm)
                elif "board" in tbl_nm and scoped_rows and board_raw is None:
                    board_raw = scoped_rows[0]
                elif "supporter" in tbl_nm and scoped_rows and supp_raw is None:
                    supp_raw = scoped_rows[0]
            except Exception:
                pass

    # R163: save.player_promises() triggers ctx.player_records() (~16s cold scan); defer execution
    # to the end of step_players() after player_records is already warm so step_open returns
    # club name, save date, and 22% progress immediately while keeping binaryProbedFields order identical.
    if callable(getattr(save, "player_promises", None)):
        probed_fields.append("save.player_promises()")

    # fmsave 0.17.0+: typed competition_objectives() for managed clubs (Club Vision)
    comp_objectives_fn = getattr(save, "competition_objectives", None)
    if callable(comp_objectives_fn):
        probed_fields.append("save.competition_objectives()")
        try:
            raw_co = comp_objectives_fn() or ()
            seen_co: set[tuple[Any, ...]] = set()
            for idx, item in enumerate(raw_co):
                item_club = getattr(item, "club_uid", None)
                if club_uid is not None and item_club is not None and item_club != club_uid:
                    continue
                kind_obj = getattr(item, "kind", None)
                kind_lbl = _label(kind_obj)
                kind_raw = _int(getattr(kind_obj, "raw", None))
                if kind_lbl and kind_lbl.lower() != "unknown":
                    target_text = kind_lbl.replace("_", " ").title()
                elif kind_raw is not None:
                    target_text = f"Objective #{kind_raw}"
                else:
                    continue
                comp_name = getattr(item, "competition_name", None)
                comp_id = _int(getattr(item, "competition_id", None))
                title_text = str(comp_name).strip() if comp_name else (f"Competition #{comp_id}" if comp_id is not None else "Competition")
                dedup_co = (title_text, target_text)
                if dedup_co in seen_co:
                    continue
                seen_co.add(dedup_co)
                board_objectives_out.append({
                    "id": f"fmsave_comp_obj_{idx}_{comp_id or 0}",
                    "category": "competition",
                    "title": title_text,
                    "target": target_text,
                    "importance": "Club Vision",
                    "status": "info",
                    "source": "save_binary",
                })
                if len(board_objectives_out) >= 16:
                    break
        except Exception:
            pass

    # fmsave 0.17.0+: submitted player contract renewals
    pending_renewals_out: list[dict[str, Any]] = []
    pending_renewals_fn = getattr(save, "pending_contract_renewals", None)
    if callable(pending_renewals_fn):
        probed_fields.append("save.pending_contract_renewals()")
        try:
            raw_pr = pending_renewals_fn() or ()
            for idx, item in enumerate(raw_pr):
                item_club = getattr(item, "club_uid", None)
                if club_uid is not None and item_club is not None and item_club != club_uid:
                    continue
                p_uid = _int(getattr(item, "player_uid", None))
                pt_lbl = _label(getattr(item, "playing_time", None))
                pending_renewals_out.append({
                    "id": f"renewal_{idx}_{p_uid or 0}",
                    "playerUid": p_uid,
                    "playerName": None,
                    "submittedOn": _dmy(getattr(item, "submitted_on", None)),
                    "proposedEnd": _dmy(getattr(item, "proposed_end", None)),
                    "weeklyWage": _int(getattr(item, "weekly_wage", None)),
                    "loyaltyBonus": _int(getattr(item, "loyalty_bonus", None)),
                    "agentFee": _int(getattr(item, "agent_fee", None)),
                    "playingTime": pt_lbl.replace("_", " ").title() if pt_lbl and pt_lbl.lower() != "unknown" else None,
                })
                if len(pending_renewals_out) >= 20:
                    break
        except Exception:
            pending_renewals_out = []

    # fmsave 0.17.0+: saved agent discussions about player contract renewals
    agent_discussions_out: list[dict[str, Any]] = []
    agent_discussions_fn = getattr(save, "agent_contract_discussions", None)
    if callable(agent_discussions_fn):
        probed_fields.append("save.agent_contract_discussions()")
        try:
            raw_ad = agent_discussions_fn() or ()
            for idx, item in enumerate(raw_ad):
                item_club = getattr(item, "club_uid", None)
                if club_uid is not None and item_club is not None and item_club != club_uid:
                    continue
                p_uid = _int(getattr(item, "player_uid", None))
                pt_lbl = _label(getattr(item, "playing_time", None))
                agent_discussions_out.append({
                    "id": f"agent_talk_{idx}_{p_uid or 0}",
                    "playerUid": p_uid,
                    "playerName": None,
                    "discussedOn": _dmy(getattr(item, "discussed_on", None)),
                    "proposedEnd": _dmy(getattr(item, "proposed_end", None)),
                    "weeklyWageMin": _int(getattr(item, "weekly_wage_min", None)),
                    "weeklyWageMax": _int(getattr(item, "weekly_wage_max", None)),
                    "playingTime": pt_lbl.replace("_", " ").title() if pt_lbl and pt_lbl.lower() != "unknown" else None,
                })
                if len(agent_discussions_out) >= 20:
                    break
        except Exception:
            agent_discussions_out = []

    # fmsave 0.15.0+: typed board_requests() for managed clubs
    board_requests_fn = getattr(save, "board_requests", None)
    if callable(board_requests_fn):
        probed_fields.append("save.board_requests()")
        try:
            raw_br = _safe_call(board_requests_fn, "board_requests", default=()) or ()
            for idx, item in enumerate(raw_br):
                item_club = getattr(item, "club_uid", None)
                if club_uid is not None and item_club is not None and item_club != club_uid:
                    continue
                kind_obj = getattr(item, "kind", None)
                kind_lbl = _label(kind_obj)
                kind_raw = _int(getattr(kind_obj, "raw", None))
                if kind_lbl and kind_lbl.lower() != "unknown":
                    kind_text = kind_lbl.replace("_", " ").title()
                elif kind_raw is not None:
                    kind_text = f"Board Request #{kind_raw}"
                else:
                    kind_text = "Board Request"
                status_obj = getattr(item, "status", None)
                status_val = getattr(status_obj, "value", status_obj)
                status_str = str(status_val or "pending").lower()
                board_requests_out.append({
                    "id": f"board_req_{idx}_{kind_raw or 0}",
                    "kind": kind_text,
                    "kindRaw": kind_raw,
                    "status": "in_progress" if "progress" in status_str else "pending",
                    "requestedOn": _dmy(getattr(item, "requested_on", None)),
                    "startedOn": _dmy(getattr(item, "started_on", None)),
                    "expectedCompletionOn": _dmy(getattr(item, "expected_completion_on", None)),
                })
                if len(board_requests_out) >= 16:
                    break
        except Exception:
            pass

    # fmsave 0.15.0+: active transfer_offers() involving managed club (graceful skip on unsupported transfer_man layouts)
    active_offers_out: list[dict[str, Any]] = []
    transfer_offers_fn = getattr(save, "transfer_offers", None)
    if callable(transfer_offers_fn):
        try:
            raw_offers = transfer_offers_fn() or ()
            for item in raw_offers:
                buyer_uid = _int(getattr(item, "buyer_club_uid", None))
                seller_uid = _int(getattr(item, "seller_club_uid", None))
                if club_uid is not None and buyer_uid != club_uid and seller_uid != club_uid:
                    continue
                direction = "incoming" if buyer_uid == club_uid else "outgoing"
                other_club = (
                    getattr(item, "seller_club_name", None)
                    if direction == "incoming"
                    else getattr(item, "buyer_club_name", None)
                )
                status_lbl = _label(getattr(item, "status", None))
                inst_total = sum(
                    (_int(getattr(x, "fee", None), 0) or 0)
                    for x in (getattr(item, "installment_fees", None) or ())
                )
                app_total = sum(
                    (_int(getattr(x, "fee", None), 0) or 0)
                    for x in (getattr(item, "appearance_fees", None) or ())
                )
                active_offers_out.append({
                    "id": _int(getattr(item, "id", None), len(active_offers_out) + 1),
                    "playerUid": _int(getattr(item, "player_uid", None)),
                    "playerName": str(getattr(item, "player_name", None) or "Unknown Player"),
                    "direction": direction,
                    "otherClubName": str(other_club) if other_club else None,
                    "fee": _int(getattr(item, "fee", None), 0) or 0,
                    "installmentsTotal": inst_total,
                    "appearanceFeesTotal": app_total,
                    "nextSaleProfitPercent": _int(getattr(item, "next_sale_profit_percent", None)),
                    "status": status_lbl.replace("_", " ").title() if status_lbl and status_lbl.lower() != "unknown" else "Active",
                    "submittedOn": _dmy(getattr(item, "submitted_on", None)),
                    "transferDate": _dmy(getattr(item, "transfer_date", None)),
                })
                if len(active_offers_out) >= 20:
                    break
        except Exception:
            active_offers_out = []

    # fmsave 0.16.0+ / 0.18.0: active loan_offers() involving managed club (fees + wage %)
    _append_club_loan_offers(save, club_uid, active_offers_out)
    _STATE["active_transfer_offers"] = active_offers_out

    # Defer save.captaincy() into step_players() so step_open() does not trigger the cold
    # ctx.player_records() binary scan before returning club metadata & Stage 1 progress (R171).
    captaincy_out = None

    mgr_contract_obj = getattr(target_club, "manager_contract", None) if target_club is not None else None
    mgr_wage = _int(getattr(mgr_contract_obj, "wage", None), None) if mgr_contract_obj is not None else _int(_first_attr(target_club, ("manager_wage",)), None)
    mgr_end = getattr(mgr_contract_obj, "end", None) if mgr_contract_obj is not None else _first_attr(target_club, ("manager_contract_end", "contract_end"))
    mgr_exp_dmy = _dmy(mgr_end) if mgr_end is not None else None
    mgr_exp_months = _months_until(mgr_end, game_date) if mgr_end is not None else None

    _STATE["governance"] = {
        "managerContract": {
            "available": bool(mgr_wage is not None or mgr_exp_dmy is not None or job_sec_raw is not None),
            "managerName": manager_name or "Manager",
            "staffUid": manager_staff_uid,
            "wagePw": mgr_wage,
            "expires": mgr_exp_dmy,
            "contractExpiryMonths": mgr_exp_months,
            "age": None,
            "nation": None,
            "jobSecurity": _label(job_sec_raw),
        },
        "boardConfidence": _extract_confidence(board_raw),
        "supporterConfidence": _extract_confidence(supp_raw),
        "boardObjectives": board_objectives_out,
        "clubPromises": club_promises_out,
        "boardRequests": board_requests_out,
        "pendingContractRenewals": pending_renewals_out,
        "agentContractDiscussions": agent_discussions_out,
        "captaincy": captaincy_out,
        "binaryProbedFields": probed_fields,
    }

    _STATE["meta"] = meta
    _STATE["club_uid"] = club_uid
    _STATE["club_name"] = club_name
    _STATE["club_reputation"] = club_rep
    _STATE["club_division_id"] = club_div_id
    _STATE["manager_staff_uid"] = manager_staff_uid
    _STATE["game_date"] = game_date
    _record_step_timing("step_1_open", t0)

    return json.dumps(meta)


def _is_player_on_trial(
    player_obj: Any,
    contract_obj: Any,
    game_date: Any = None,
    club_uid: int | None = None,
) -> bool:
    """Detect whether a club-registered player is on a short-term trial rather than a
    permanent, amateur, non-contract, youth, or loan deal.

    Verified across FM27 27.1.0 & 27.1.1 saves:
    - Permanent / Youth / Amateur / Non-Contract players always carry `has_terms=True`
      at their registered club with a non-None `kind` and `squad_status`.
    - Loaned players carry `on_loan=True` with parent-club terms.
    - Contracted trialists (on trial from another club) carry `on_loan=False`, a
      `has_terms=False` / `wage=0` registration entry at the managed club, and a
      parent-club `has_terms=True` entry that `fmsave` promotes onto `contract_obj`.
    - Free-agent trialists carry a club registration (`on_loan=False`), `wage=0`,
      no contract terms (`kind=None`, `squad_status=None`, no `has_terms` chain entry),
      and temporary spell dates (`end_source == "player_record"` or a 1-60 day window).
    """
    if bool(getattr(player_obj, "on_trial", False)) or bool(getattr(contract_obj, "on_trial", False)):
        return True
    if contract_obj is None:
        return False
    kind_tok = _enum_token(getattr(contract_obj, "kind", None))
    if "trial" in kind_tok:
        return True
    if bool(getattr(player_obj, "on_loan", False)) or bool(getattr(contract_obj, "on_loan", False)):
        return False

    chain = getattr(contract_obj, "chain", None) or ()
    resolved_club_uid = club_uid if club_uid is not None else _int(getattr(player_obj, "club_uid", None))
    if resolved_club_uid is not None and chain:
        terms_uids = set(getattr(contract_obj, "chain_club_uids_with_terms", None) or ())
        has_club_terms = resolved_club_uid in terms_uids or any(
            _int(getattr(ch, "club_uid", None)) == resolved_club_uid
            and bool(getattr(ch, "has_terms", False))
            for ch in chain
        )
        has_unpaid_club_reg = any(
            _int(getattr(ch, "club_uid", None)) == resolved_club_uid
            and not bool(getattr(ch, "has_terms", False))
            and (_int(getattr(ch, "wage", None), 0) or 0) <= 0
            for ch in chain
        )
        contract_club_uid = _int(getattr(contract_obj, "club_uid", None))
        if (
            has_unpaid_club_reg
            and not has_club_terms
            and contract_club_uid is not None
            and contract_club_uid != resolved_club_uid
        ):
            return True

    if getattr(contract_obj, "kind", None) is not None:
        return False
    if getattr(contract_obj, "squad_status", None) is not None:
        return False
    if getattr(contract_obj, "chain_club_uids_with_terms", None):
        return False
    if any(bool(getattr(ch, "has_terms", False)) for ch in chain):
        return False
    wage = _int(getattr(contract_obj, "wage", None), 0) or 0
    if wage > 0:
        return False
    end_source_tok = _enum_token(getattr(contract_obj, "end_source", None))
    start_dt = getattr(contract_obj, "start", None)
    end_dt = getattr(contract_obj, "end", None)
    if end_source_tok == "player_record":
        if end_dt is None:
            return False
        if game_date is not None and hasattr(end_dt, "__lt__"):
            try:
                if end_dt < game_date:
                    return False
            except Exception:
                pass
        return True
    if start_dt is not None and end_dt is not None:
        try:
            span_days = (end_dt - start_dt).days
            if 0 < span_days <= 60:
                return True
        except Exception:
            pass
    return False


def _extract_contract_details(
    contract_obj: Any,
    player_obj: Any = None,
    *,
    is_on_trial: bool = False,
) -> dict[str, Any]:
    """Pass 1 Tier-1: Extract promised playing time, true release clauses, optional extensions,
    match bonuses, and loan wage contribution % safely without exposing raw hidden values."""
    if is_on_trial:
        # Trialists have no active club contract terms; never copy parent-club clauses/bonuses.
        return {
            "promisedPlayingTime": "On Trial",
            "releaseClauses": [],
            "otherClauses": [],
            "optionalExtensionYears": 0,
            "bonuses": {},
            "loanWageContributionPct": None,
        }
    promised = (
        _label(_first_attr(contract_obj, ("playing_time", "promised_playing_time", "squad_status", "agreed_playing_time")))
        or _label(_first_attr(player_obj, ("agreed_playing_time", "squad_status")))
        or "Squad Player"
    )
    release_clauses: list[dict[str, Any]] = []
    other_clauses: list[dict[str, Any]] = []
    bonuses: dict[str, Any] = {}
    ext_years = _int(
        _first_attr(
            contract_obj,
            ("optional_extension_years", "club_option_years", "extension_years", "optional_contract_extension"),
        ),
        0,
    ) or 0
    if ext_years < 0:
        ext_years = 0

    def _add_other_clause(
        category: str,
        label_txt: str,
        *,
        amount: int | None = None,
        percentage: int | None = None,
        trigger_count: int | None = None,
    ) -> None:
        if len(other_clauses) >= 12:
            return
        entry: dict[str, Any] = {"category": category, "label": label_txt}
        if amount is not None and amount > 0:
            entry["amount"] = amount
        if percentage is not None and percentage > 0:
            entry["percentage"] = percentage
        if trigger_count is not None and trigger_count > 0:
            entry["triggerCount"] = trigger_count
        if entry not in other_clauses:
            other_clauses.append(entry)

    raw_clauses = _first_attr(contract_obj, ("clauses", "release_clauses", "contract_clauses")) if contract_obj is not None else None
    if isinstance(raw_clauses, (list, tuple)):
        for cl in raw_clauses[:24]:
            cl_type = _label(_first_attr(cl, ("clause_type", "type", "name", "kind"))) or ""
            cl_type_lower = cl_type.lower().replace("_", " ")
            cl_amt = _int(_first_attr(cl, ("amount", "value", "fee", "minimum_fee")), None)
            cl_param = _int(_first_attr(cl, ("parameter", "years")), None)

            # 1. Appearance-triggered extensions & salary rises (must run BEFORE appearance_fee)
            if "league appearance extension" in cl_type_lower:
                avoid_rel = "relegation" in cl_type_lower
                label_txt = (
                    "1-Yr Extension (Avoid Relegation)"
                    if avoid_rel
                    else "1-Yr Extension After League Apps"
                )
                _add_other_clause("extension", label_txt, trigger_count=cl_param)
                continue
            if "salary after league appearances" in cl_type_lower:
                if cl_amt is not None and cl_amt > 0:
                    _add_other_clause(
                        "wage_rise",
                        "Wage After League Apps",
                        amount=cl_amt,
                        trigger_count=cl_param,
                    )
                continue
            if "salary after international caps" in cl_type_lower:
                if cl_amt is not None and cl_amt > 0:
                    _add_other_clause(
                        "wage_rise",
                        "Wage After Int. Caps",
                        amount=cl_amt,
                        trigger_count=cl_param,
                    )
                continue

            # 2. Percentage & automatic wage clauses (fmsave 0.14.10)
            if "yearly salary rise" in cl_type_lower or "yearly wage rise" in cl_type_lower:
                pct = cl_param if (cl_param is not None and cl_param > 0) else cl_amt
                if pct is not None and pct > 0:
                    _add_other_clause("wage_rise", "Yearly Wage Rise", percentage=pct)
                continue
            if "sell on" in cl_type_lower or "sell-on" in cl_type_lower:
                pct = cl_param if (cl_param is not None and cl_param > 0) else cl_amt
                if pct is not None and pct > 0:
                    _add_other_clause("sell_on", "Sell-On Fee %", percentage=pct)
                continue
            if "relegation salary drop" in cl_type_lower or "relegation wage drop" in cl_type_lower:
                pct = cl_param if (cl_param is not None and cl_param > 0) else cl_amt
                if pct is not None and pct > 0:
                    _add_other_clause("wage_drop", "Relegation Wage Drop", percentage=pct)
                continue

            # 3. Optional club extension
            if "optional extension" in cl_type_lower:
                if ext_years == 0 and cl_param is not None and cl_param > 0:
                    ext_years = cl_param
                continue

            # 4. Seasonal landmark & international cap bonuses
            if "landmark" in cl_type_lower:
                if cl_amt is not None and cl_amt > 0:
                    if "combined" in cl_type_lower:
                        lbl = "Goals + Assists Landmark Bonus"
                    elif "assist" in cl_type_lower:
                        lbl = "Seasonal Assist Landmark Bonus"
                    else:
                        lbl = "Seasonal Goal Landmark Bonus"
                    if "goal" in cl_type_lower and "goalBonus" not in bonuses:
                        bonuses["goalBonus"] = cl_amt
                    _add_other_clause(
                        "landmark_bonus",
                        lbl,
                        amount=cl_amt,
                        trigger_count=cl_param,
                    )
                continue
            if "international cap bonus" in cl_type_lower:
                if cl_amt is not None and cl_amt > 0:
                    _add_other_clause(
                        "landmark_bonus",
                        "International Cap Bonus",
                        amount=cl_amt,
                        trigger_count=cl_param,
                    )
                continue

            # 5. Per-match Bonuses (separate from Release Clauses)
            if "appearance" in cl_type_lower:
                if cl_amt is not None and cl_amt > 0:
                    bonuses["appearanceFee"] = cl_amt
                continue
            if "unused" in cl_type_lower and "sub" in cl_type_lower:
                if cl_amt is not None and cl_amt > 0:
                    bonuses["unusedSubFee"] = cl_amt
                continue
            if "clean sheet" in cl_type_lower or "shutout" in cl_type_lower:
                if cl_amt is not None and cl_amt > 0:
                    bonuses["cleanSheetBonus"] = cl_amt
                continue
            if "assist" in cl_type_lower and "bonus" in cl_type_lower:
                if cl_amt is not None and cl_amt > 0:
                    bonuses["assistBonus"] = cl_amt
                continue
            if "goal" in cl_type_lower and "bonus" in cl_type_lower:
                if cl_amt is not None and cl_amt > 0:
                    bonuses["goalBonus"] = cl_amt
                continue
            if any(tok in cl_type_lower for tok in ("bonus", "salary", "wage", "cap")):
                continue

            # 6. True Release Clauses only
            if any(tok in cl_type_lower for tok in ("release", "minimum fee", "buyout")):
                if cl_amt is not None and cl_amt > 0:
                    release_clauses.append({"type": cl_type or "Release Clause", "amount": cl_amt})

    if contract_obj is not None:
        for attr_name, label_txt in (
            ("minimum_fee_release_clause", "Minimum Fee Release"),
            ("release_clause", "Minimum Fee Release"),
            ("relegation_release_clause", "Relegation Release"),
            ("foreign_club_release_clause", "Foreign Club Release"),
            ("non_promotion_release_clause", "Non-Promotion Release"),
        ):
            amt = _int(getattr(contract_obj, attr_name, None), None)
            if amt is not None and amt > 0 and not any(c["type"] == label_txt for c in release_clauses):
                release_clauses.append({"type": label_txt, "amount": amt})

    app_fee = _int(_first_attr(contract_obj, ("appearance_fee", "appearance_bonus")), None)
    goal_bonus = _int(_first_attr(contract_obj, ("goal_bonus",)), None)
    assist_bonus = _int(_first_attr(contract_obj, ("assist_bonus",)), None)
    cs_bonus = _int(_first_attr(contract_obj, ("clean_sheet_bonus", "shutout_bonus")), None)
    unused_fee = _int(_first_attr(contract_obj, ("unused_sub_fee", "unused_substitute_fee")), None)
    if app_fee is not None and app_fee > 0 and "appearanceFee" not in bonuses:
        bonuses["appearanceFee"] = app_fee
    if goal_bonus is not None and goal_bonus > 0 and "goalBonus" not in bonuses:
        bonuses["goalBonus"] = goal_bonus
    if assist_bonus is not None and assist_bonus > 0 and "assistBonus" not in bonuses:
        bonuses["assistBonus"] = assist_bonus
    if cs_bonus is not None and cs_bonus > 0 and "cleanSheetBonus" not in bonuses:
        bonuses["cleanSheetBonus"] = cs_bonus
    if unused_fee is not None and unused_fee > 0 and "unusedSubFee" not in bonuses:
        bonuses["unusedSubFee"] = unused_fee

    loan_pct = _int(
        _first_attr(contract_obj, ("loan_wage_contribution_pct", "wage_contribution_pct", "loan_wage_pct")),
        None,
    )
    if loan_pct is not None:
        loan_pct = max(0, min(100, loan_pct))

    return {
        "promisedPlayingTime": promised,
        "releaseClauses": release_clauses,
        "otherClauses": other_clauses,
        "optionalExtensionYears": ext_years,
        "bonuses": bonuses,
        "loanWageContributionPct": loan_pct,
    }


def _extract_loan_terms(
    player_obj: Any,
    contract_obj: Any,
    borrower_club_uid: int | None,
    game_date: Any,
    contract_details: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Decode real loan terms and wage split without inventing missing values."""
    parent_club_name = getattr(player_obj, "loan_parent_club_name", None) or (
        getattr(contract_obj, "loan_parent_club_name", None) if contract_obj else None
    )
    parent_club_uid = _int(
        getattr(player_obj, "loan_parent_club_uid", None)
        or (getattr(contract_obj, "loan_parent_club_uid", None) if contract_obj else None),
        None,
    )
    loan_start = getattr(player_obj, "loan_start", None) or (
        getattr(contract_obj, "loan_start", None) if contract_obj else None
    )
    loan_end = getattr(player_obj, "loan_end", None) or (
        getattr(contract_obj, "loan_end", None) if contract_obj else None
    )
    loan_months_left = (
        _months_until(loan_end, game_date)
        if (loan_end is not None and game_date is not None)
        else None
    )

    chain = list(getattr(contract_obj, "chain", None) or []) if contract_obj else []
    parent_wage_pw: int | None = None
    borrower_wage_pw: int | None = None

    for entry in chain:
        e_cid = _int(getattr(entry, "club_uid", None), None)
        e_wage = _int(getattr(entry, "wage", None), None)
        e_terms = getattr(entry, "has_terms", None)
        if parent_club_uid is not None and e_cid == parent_club_uid and e_terms is True and e_wage is not None:
            parent_wage_pw = e_wage
        if borrower_club_uid is not None and e_cid == borrower_club_uid and e_wage is not None:
            e_start = getattr(entry, "start", None)
            e_end = getattr(entry, "end", None)
            # FM27 stores the active loan wage split on a chain record with has_terms=False
            # (or end is None / matching loan_start); never mistake a future permanent move
            # starting when the loan ends (has_terms=True) for the current loan wage share.
            if e_terms is False and (loan_start is None or e_start == loan_start or e_end is None):
                borrower_wage_pw = e_wage
            elif borrower_wage_pw is None and e_terms is not True and (e_end is None or (loan_start is not None and e_start == loan_start)):
                borrower_wage_pw = e_wage

    if parent_wage_pw is None and contract_obj is not None:
        fallback_wage = _int(getattr(contract_obj, "wage", None), None)
        if fallback_wage is not None and fallback_wage >= 0:
            parent_wage_pw = fallback_wage

    wage_share_pct: int | None = None
    if (
        parent_wage_pw is not None
        and parent_wage_pw > 0
        and borrower_wage_pw is not None
        and 0 <= borrower_wage_pw <= parent_wage_pw
    ):
        wage_share_pct = round((borrower_wage_pw / parent_wage_pw) * 100)
    else:
        raw_pct = (
            (contract_details or {}).get("loanWageContributionPct")
            if isinstance(contract_details, dict)
            else None
        )
        if raw_pct is None and contract_obj is not None:
            raw_pct = _int(
                _first_attr(
                    contract_obj,
                    ("loan_wage_contribution_pct", "wage_contribution_pct", "loan_wage_pct"),
                ),
                None,
            )
        if isinstance(raw_pct, int) and 0 <= raw_pct <= 100:
            wage_share_pct = raw_pct
            if borrower_wage_pw is None and parent_wage_pw is not None and parent_wage_pw > 0:
                borrower_wage_pw = round(parent_wage_pw * (raw_pct / 100.0))

    return {
        "parentClub": str(parent_club_name) if parent_club_name else None,
        "parentClubUid": parent_club_uid,
        "loanStart": _dmy(loan_start) if loan_start else None,
        "loanEnd": _dmy(loan_end) if loan_end else None,
        "loanMonthsLeft": loan_months_left,
        "parentWagePw": parent_wage_pw,
        "borrowerWagePw": borrower_wage_pw,
        "wageSharePct": wage_share_pct,
    }


def _normalize_suspension_scope(comp_name: str, raw_scope: Any) -> str:
    txt = f"{comp_name} {_label(raw_scope) or ''}".lower()
    if "all" in txt or "global" in txt or "worldwide" in txt:
        return "all"
    if any(tok in txt for tok in ("champions", "europa", "conference", "continental", "uefa")):
        return "continental"
    if any(tok in txt for tok in ("cup", "beker", "trophy", "shield", "fa ", "pokal", "coupe")):
        return "cup"
    return "league"


def _extract_player_object_suspensions(
    raw_players: list[Any] | None,
    squad_uids: set[int],
    player_name_by_uid: dict[int, str],
    comp_map: dict[int, str],
) -> list[dict[str, Any]]:
    """Read suspensions directly off already-extracted squad player objects (zero global scan)."""
    results: list[dict[str, Any]] = []
    seen_keys: set[tuple[int, str, int]] = set()
    if not raw_players:
        return results

    for p in raw_players:
        p_uid = _int(getattr(p, "uid", None), None)
        if p_uid is None or p_uid not in squad_uids:
            continue
        raw_bans = getattr(p, "suspensions", None)
        if not isinstance(raw_bans, (list, tuple)):
            continue
        for b in raw_bans:
            if getattr(b, "is_served", False) or getattr(b, "served", False):
                continue
            matches_rem = _int(
                _first_attr(
                    b,
                    (
                        "matches_remaining",
                        "unserved_matches",
                        "unserved",
                        "matches_left",
                        "games_remaining",
                        "matches",
                        "ban_length",
                        "remaining",
                    ),
                ),
                1,
            ) or 0
            if matches_rem <= 0:
                continue
            comp_id = _int(_first_attr(b, ("competition_id", "comp_id")), None)
            comp_name = (
                getattr(b, "competition_name", None)
                or (comp_map.get(comp_id) if comp_id else None)
                or "Domestic League"
            )
            scope = _normalize_suspension_scope(str(comp_name), _first_attr(b, ("scope", "ban_scope", "kind")))
            reason = (
                _label(_first_attr(b, ("reason", "offence", "cause", "type")))
                or "Disciplinary Suspension"
            )
            dedup_key = (p_uid, str(comp_name), matches_rem)
            if dedup_key in seen_keys:
                continue
            seen_keys.add(dedup_key)
            results.append({
                "playerUid": p_uid,
                "playerName": getattr(b, "player_name", None) or player_name_by_uid.get(p_uid) or "Player",
                "matchesRemaining": matches_rem,
                "competitionName": str(comp_name),
                "scope": scope,
                "reason": str(reason),
            })
    return results


def _extract_structured_suspensions(
    save: Any,
    club_uid: int | None,
    squad_uids: set[int],
    player_name_by_uid: dict[int, str],
    comp_map: dict[int, str],
    raw_players: list[Any] | None = None,
    existing_results: list[dict[str, Any]] | None = None,
    budget_sec: float = CONTRACTS_SUSPENSIONS_BUDGET_SEC,
) -> tuple[list[dict[str, Any]], bool]:
    """Pass 1 Tier-1: Read player.suspensions directly first, then lazily stream
    save.suspensions() with native inspect.signature filters, O(1) squad_uids lookup,
    early exit, and hard wall-clock budget. NEVER calls list(...) on global suspensions."""
    t0 = time.monotonic()
    timed_out = False
    results: list[dict[str, Any]] = []
    seen_keys: set[tuple[int, str, int]] = set()
    resolved_uids: set[int] = set()

    if existing_results:
        for ex in existing_results:
            p_uid = _int(ex.get("playerUid"), None)
            comp_name = str(ex.get("competitionName") or "Domestic League")
            matches_rem = _int(ex.get("matchesRemaining"), 0) or 0
            if p_uid is not None and matches_rem > 0:
                dedup_key = (p_uid, comp_name, matches_rem)
                if dedup_key not in seen_keys:
                    seen_keys.add(dedup_key)
                    results.append(ex)
                    resolved_uids.add(p_uid)

    def _consume_ban(b: Any, fallback_uid: int | None = None) -> None:
        if getattr(b, "is_served", False) or getattr(b, "served", False):
            return
        p_uid = _int(_first_attr(b, ("player_uid", "person_uid", "uid")), fallback_uid)
        if p_uid is None or p_uid not in squad_uids:
            return
        matches_rem = _int(
            _first_attr(
                b,
                (
                    "matches_remaining",
                    "unserved_matches",
                    "unserved",
                    "matches_left",
                    "games_remaining",
                    "matches",
                    "ban_length",
                    "remaining",
                ),
            ),
            1,
        ) or 0
        if matches_rem <= 0:
            return
        comp_id = _int(_first_attr(b, ("competition_id", "comp_id")), None)
        comp_name = (
            getattr(b, "competition_name", None)
            or (comp_map.get(comp_id) if comp_id else None)
            or "Domestic League"
        )
        scope = _normalize_suspension_scope(str(comp_name), _first_attr(b, ("scope", "ban_scope", "kind")))
        reason = (
            _label(_first_attr(b, ("reason", "offence", "cause", "type")))
            or "Disciplinary Suspension"
        )
        dedup_key = (p_uid, str(comp_name), matches_rem)
        if dedup_key in seen_keys:
            return
        seen_keys.add(dedup_key)
        resolved_uids.add(p_uid)
        results.append({
            "playerUid": p_uid,
            "playerName": getattr(b, "player_name", None) or player_name_by_uid.get(p_uid) or "Player",
            "matchesRemaining": matches_rem,
            "competitionName": str(comp_name),
            "scope": scope,
            "reason": str(reason),
        })

    # 1. Read directly off already-extracted squad player objects first
    if raw_players:
        for p in raw_players:
            p_uid = _int(getattr(p, "uid", None), None)
            raw_bans = getattr(p, "suspensions", None)
            if p_uid and isinstance(raw_bans, (list, tuple)):
                for b in raw_bans:
                    _consume_ban(b, fallback_uid=p_uid)

    # 2. Lazily stream global save.suspensions() only for additional/missing bans
    primary_iter, fallback_table, used_scoped = _open_table_stream(
        save,
        "suspensions",
        club_uid=club_uid,
        squad_uids=squad_uids,
        try_where_club=True,
    )
    if primary_iter is not None:
        matched_any = False

        def _scan_iter(it: Any) -> bool:
            nonlocal timed_out, matched_any
            seen = 0
            for row in it:
                seen += 1
                if (seen & 255) == 0 and (time.monotonic() - t0) >= budget_sec:
                    timed_out = True
                    return False
                r_puid = _int(_first_attr(row, ("player_uid", "person_uid")), None)
                if r_puid not in squad_uids:
                    continue
                matched_any = True
                _consume_ban(row, fallback_uid=r_puid)
                if len(resolved_uids) >= len(squad_uids):
                    return True
            return True

        try:
            _scan_iter(primary_iter)
        except Exception:
            if fallback_table is not None and not timed_out:
                try:
                    _scan_iter(fallback_table)
                except Exception:
                    pass
        else:
            if (
                used_scoped
                and not matched_any
                and fallback_table is not None
                and not timed_out
                and (time.monotonic() - t0) < budget_sec
            ):
                try:
                    _scan_iter(fallback_table)
                except Exception:
                    pass

    return results, timed_out


def _pos_group_for_benchmark(pos_str: str) -> str:
    p = (pos_str or "").upper()
    if "GK" in p:
        return "GK"
    if any(tok in p for tok in ("ST", "CF")):
        return "FWD"
    if any(tok in p for tok in ("DC", "DL", "DR", "CB", "WB", "D (")):
        return "DEF"
    return "MID"


def _median_num(vals: list[float]) -> float:
    if not vals:
        return 0.0
    s = sorted(vals)
    n = len(s)
    mid = n // 2
    if n % 2 == 1:
        return round(float(s[mid]), 1)
    return round(float(s[mid - 1] + s[mid]) / 2.0, 1)


def _compute_division_benchmarks(
    save: Any,
    club_uid: int | None,
    division_club_uids: set[int],
    comp_name: str,
    scope: str,
) -> dict[str, Any] | None:
    """Pass 1 Tier-1: Compute division-relative median visible attributes & weekly wages
    grouped by GK/DEF/MID/FWD when scope is club_and_division. ZERO raw CA/PA."""
    if scope not in ("club_and_division", "full_division", "full_league"):
        return None
    target_clubs = set(division_club_uids)
    if club_uid is not None:
        target_clubs.add(club_uid)
    if not target_clubs:
        return None

    t0 = time.monotonic()
    buckets: dict[str, dict[str, list[float]]] = {
        grp: {
            "wages": [],
            "pace": [],
            "acceleration": [],
            "stamina": [],
            "passing": [],
            "finishing": [],
            "tackling": [],
            "decisions": [],
            "jumpingReach": [],
            "reflexes": [],
            "handling": [],
        }
        for grp in ("GK", "DEF", "MID", "FWD")
    }
    sample_counts: dict[str, int] = {"GK": 0, "DEF": 0, "MID": 0, "FWD": 0}
    clubs_seen: set[int] = set()

    def _iter_division_players() -> Any:
        ctx = getattr(save, "_context", None)
        if ctx is not None:
            try:
                from fmsave._layouts import ContractLayout, PersonBlockLayout, find_layout
                from fmsave._save import GAME_DB_SECTION
                from fmsave.readers.player_scan import window_end
                from fmsave.readers.players import build_player_decoder

                save_info = ctx.info
                clock = save_info.game_date
                if clock is not None:
                    game_db_schema = save_info.section_schemas.get(GAME_DB_SECTION)
                    with ctx.section(GAME_DB_SECTION) as game_db:
                        ci = ctx.club_index()
                        div_team_ids: set[int] = set()
                        for tid, entry in ci.team_to_club.items():
                            if entry and entry[0] in target_clubs:
                                div_team_ids.add(tid)
                        if div_team_ids:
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
                                if (len(matched) & 127) == 0 and (time.monotonic() - t0) >= DIVISION_BENCHMARK_BUDGET_SEC:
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
            except Exception:
                pass
        return save.players()

    try:
        p_table = _iter_division_players()
        seen = 0
        for p in p_table:
            seen += 1
            if (seen & 511) == 0 and (time.monotonic() - t0) >= DIVISION_BENCHMARK_BUDGET_SEC:
                break
            c_uid = getattr(p, "club_uid", None)
            if c_uid not in target_clubs:
                continue
            clubs_seen.add(int(c_uid))
            nat_pos = list(getattr(p, "natural_positions", None) or [])
            pos_str = nat_pos[0] if nat_pos else str(getattr(p, "position", None) or "MC")
            grp = _pos_group_for_benchmark(pos_str)
            attrs = getattr(p, "attributes", None)
            contract = getattr(p, "contract", None)
            wage = _int(getattr(contract, "wage", None), 0) if contract else 0
            sample_counts[grp] += 1
            if wage and wage > 0:
                buckets[grp]["wages"].append(float(wage))
            for js_key, py_key in (
                ("pace", "pace"),
                ("acceleration", "acceleration"),
                ("stamina", "stamina"),
                ("passing", "passing"),
                ("finishing", "finishing"),
                ("tackling", "tackling"),
                ("decisions", "decisions"),
                ("jumpingReach", "jumping_reach"),
                ("reflexes", "reflexes"),
                ("handling", "handling"),
            ):
                val = _first_attr(attrs, (py_key,)) if attrs else _first_attr(p, (py_key,))
                if val is not None:
                    buckets[grp][js_key].append(float(_clamp_attr(val, 10)))
    except Exception as exc:
        _STATE["warnings"].append(f"division_benchmarks: {type(exc).__name__}")
        return None

    by_group: dict[str, Any] = {}
    for grp in ("GK", "DEF", "MID", "FWD"):
        b = buckets[grp]
        by_group[grp] = {
            "sampleSize": sample_counts[grp],
            "medianWeeklyWage": int(round(_median_num(b["wages"]))),
            "medianAttributes": {
                k: _median_num(v)
                for k, v in b.items()
                if k != "wages" and len(v) > 0
            },
        }

    return {
        "competitionName": comp_name or "Domestic Division",
        "scope": scope,
        "clubCount": len(clubs_seen) or len(target_clubs),
        "byPositionGroup": by_group,
    }


def _extract_typed_competition_rules(
    save: Any,
    club_uid: int | None,
    comp_id: int | None,
    comp_map: dict[int, str],
) -> dict[str, Any]:
    """Pass 1 Tier-1: Extract typed CompetitionRegistrationRules cleanly via _safe_call."""
    out: dict[str, Any] = {
        "competitionName": comp_map.get(comp_id) if comp_id else None,
        "maxSquadSize": None,
        "minHomegrownClub": None,
        "minHomegrownNation": None,
        "maxForeignPlayers": None,
        "u21Exempt": None,
        "matchdaySubsLimit": None,
        "prizeMoney": None,
        "rounds": None,
    }
    fn = getattr(save, "competition_rules", None)
    if not callable(fn):
        return out
    raw = _safe_call(fn, "competition_rules", default=[])
    if raw is None:
        return out

    rows = []
    if hasattr(raw, "where") and comp_id is not None:
        try:
            rows = list(raw.where(competition_id=comp_id))
        except Exception:
            rows = []
    if not rows:
        if isinstance(raw, (list, tuple)) or (hasattr(raw, "__iter__") and not isinstance(raw, (str, bytes, dict))):
            try:
                for idx, row in enumerate(raw):
                    if idx >= 500:
                        break
                    r_cid = _int(_first_attr(row, ("competition_id", "comp_id", "id")), None)
                    if comp_id is not None and r_cid == comp_id:
                        rows = [row]
                        break
                    if not rows:
                        rows.append(row)
            except Exception:
                pass
        else:
            rows = [raw]

    target = rows[0] if rows else None
    if target is None:
        return out

    out["competitionName"] = (
        getattr(target, "competition_name", None)
        or out["competitionName"]
        or "Domestic League"
    )
    out["maxSquadSize"] = _int(
        _first_attr(target, ("max_squad_size", "squad_size_limit", "max_registered_players", "squad_limit")),
        None,
    )
    out["minHomegrownClub"] = _int(
        _first_attr(target, ("min_homegrown_club", "min_trained_at_club", "homegrown_club_min")),
        None,
    )
    out["minHomegrownNation"] = _int(
        _first_attr(target, ("min_homegrown_nation", "min_trained_in_nation", "homegrown_nation_min")),
        None,
    )
    out["maxForeignPlayers"] = _int(
        _first_attr(target, ("max_foreign_players", "max_non_eu", "foreign_player_limit")),
        None,
    )
    u21_val = _first_attr(target, ("u21_exempt", "under_21_exempt", "youth_exempt"))
    if isinstance(u21_val, bool):
        out["u21Exempt"] = u21_val
    elif u21_val is not None:
        out["u21Exempt"] = bool(u21_val)
    out["matchdaySubsLimit"] = _int(
        _first_attr(target, ("matchday_subs_limit", "max_substitutes", "subs_used_limit", "substitutes_allowed")),
        None,
    )
    out["fixturesPerClub"] = _int(
        _first_attr(target, ("fixtures_per_club", "matches_per_team")),
        None,
    )
    out["promotionPlaces"] = _int(
        _first_attr(target, ("promotion_places", "automatic_promotion_places")),
        None,
    )
    out["playoffPlaces"] = _int(
        _first_attr(target, ("playoff_places", "promotion_playoff_places")),
        None,
    )
    out["relegationPlaces"] = _int(
        _first_attr(target, ("relegation_places", "automatic_relegation_places")),
        None,
    )
    # Prize money is decoded by fmsave inside the same CompetitionRules row we
    # already have in hand, so it costs nothing to surface.
    out["prizeMoney"] = _int(
        _first_attr(target, ("prize_money", "prize_money_total", "prize")),
        None,
    )
    out["rounds"] = _int(_first_attr(target, ("rounds",)), None)
    return out


def _resolve_club_team_ids(club_index: Any, club_uid: int | None) -> set[int]:
    """Return every team_id belonging to club_uid (first team, reserves, youth, affiliates)."""
    team_ids: set[int] = set()
    if club_index is None or club_uid is None:
        return team_ids
    club_obj = getattr(club_index, "club_by_uid", {}).get(club_uid)
    if club_obj is not None:
        for tm in getattr(club_obj, "teams", None) or ():
            tid = _int(getattr(tm, "team_id", None), None)
            if tid is not None:
                team_ids.add(tid)
    for mapping_attr in ("team_to_club", "affiliate_team_to_club"):
        mapping = getattr(club_index, mapping_attr, None)
        if isinstance(mapping, dict):
            for tid, entry in mapping.items():
                if entry and entry[0] == club_uid:
                    team_ids.add(int(tid))
    return team_ids


def _locate_club_suspensions_fast(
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


def _extract_club_players_fast(save: Any, club_uid: int | None) -> list[Any] | None:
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
            club_team_ids = _resolve_club_team_ids(club_index, club_uid)
            _STATE["club_team_ids"] = club_team_ids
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
            player_decoder_kwargs: dict[str, Any] = {}
            try:
                decoder_params = inspect.signature(build_player_decoder).parameters
                if "has_individual_training" in decoder_params:
                    player_decoder_kwargs["has_individual_training"] = (
                        save_info.game == "FM27" and game_db_schema == 4000
                    )
                if "has_verified_training_intensity" in decoder_params:
                    player_decoder_kwargs["has_verified_training_intensity"] = (
                        save_info.build == "27.1.1+2511875"
                    )
            except (TypeError, ValueError):
                pass
            decoder = build_player_decoder(
                layout,
                club_index,
                name_pools,
                clock,
                person_layout,
                contract_layout,
                save_info.file_name,
                **player_decoder_kwargs,
            )

            susp_layout = find_layout(
                SuspensionLayout, GAME_DB_SECTION, game_db_schema, save_info.build
            ).layout
            susp_by_pos = _locate_club_suspensions_fast(
                game_db, player_records, matching_positions, susp_layout
            )
            if susp_by_pos and getattr(ctx, "competition_names", None):
                try:
                    save.competitions()
                    susp_by_pos = dict(
                        named_entries(susp_by_pos, ctx.competition_index().name_for)
                    )
                except Exception:
                    pass

            history_layout = find_history_layout(save_info.build)
            history_selectors: dict[int, int] = {}
            omitted_history_selectors: set[int] = set()
            game_db_length = len(game_db)
            last_position = len(record_offsets) - 1

            # Capture omitted selectors from the small ambiguous_positions set
            for amb_pos in ambiguous_positions:
                rec_off = record_offsets[amb_pos]
                rec_end = window_end(player_records, amb_pos, game_db_length)
                closing = decoder.closing_header(
                    game_db,
                    rec_off,
                    rec_end,
                    player_records.pindexes[amb_pos],
                    player_records.uids[amb_pos],
                    is_last_record=amb_pos == last_position,
                    next_record_ambiguous=(amb_pos + 1) in ambiguous_positions,
                )
                try:
                    decoder.decode_person(game_db, rec_off, rec_end, closing)
                except Exception:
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
                    gap = c_tid_off - len(tag_bytes)
                    alt = b"|".join(re.escape(struct.pack("<I", t)) for t in sorted(club_team_ids))
                    if alt:
                        pat = re.compile(
                            re.escape(bytes(tag_bytes))
                            + rb".{"
                            + str(gap).encode()
                            + rb"}(?:"
                            + alt
                            + rb")",
                            re.DOTALL,
                        )
                        pindex_to_pos = {
                            pi: idx_pos
                            for idx_pos, pi in enumerate(player_records.pindexes)
                            if idx_pos not in ambiguous_positions
                        }
                        club_pos_set = set(matching_positions)
                        scan_start = max(0, record_offsets[0] + int(c_win_start))
                        scan_end = window_end(player_records, last_position, game_db_length)
                        scan_t0 = time.monotonic()
                        cand_positions: list[int] = []
                        seen_cand: set[int] = set()
                        for mo in pat.finditer(game_db, scan_start, scan_end):
                            if len(cand_positions) >= 120 or (time.monotonic() - scan_t0) >= 2.0:
                                break
                            chain_tag_off = mo.start()
                            sel_pos = chain_tag_off + c_sel_off
                            if sel_pos < 0 or sel_pos + 4 > game_db_length:
                                continue
                            pindex = u32_unpack(game_db, sel_pos)[0] - 1
                            pos_cand = pindex_to_pos.get(pindex)
                            if (
                                pos_cand is None
                                or pos_cand in club_pos_set
                                or pos_cand in seen_cand
                            ):
                                continue
                            if u32_unpack(game_db, record_offsets[pos_cand] + team_off)[0] in club_team_ids:
                                continue
                            seen_cand.add(pos_cand)
                            cand_positions.append(pos_cand)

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
                            except Exception:
                                continue
                            if (
                                bool(getattr(p_lo, "on_loan", False))
                                and _int(getattr(p_lo, "loan_parent_club_uid", None), None) == club_uid
                                and _int(getattr(p_lo, "club_uid", None), None) != club_uid
                            ):
                                lo_uid_val = _int(getattr(p_lo, "uid", None), None)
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
            except Exception:
                raw_loans_out = []
                loans_out_pos_by_uid = {}

            _STATE["raw_loans_out"] = raw_loans_out
            _STATE["loans_out_pos_by_uid"] = loans_out_pos_by_uid

            # Seed context caches so tactics(), selections(), mentoring(), and season_history
            # resolve our squad immediately without triggering a 160k global players() decode.
            cache = getattr(ctx, "_cache", None)
            if isinstance(cache, dict):
                cache[PLAYERS_TABLE_CACHE_KEY] = Table(tuple(decoded_club_players), Player)
                cache[HISTORY_SELECTORS_CACHE_KEY] = history_selectors
                cache[OMITTED_HISTORY_SELECTORS_CACHE_KEY] = frozenset(omitted_history_selectors)

            return decoded_club_players
    except Exception as exc:
        _record_fast_fallback("players", exc)
        return None


def step_players() -> str:
    """Group 1: Club-scoped players with all 52 attributes, readable traits,
    qualitative Scout Report Badges, and relative star ratings (ZERO raw CA/PA)."""
    t0 = time.monotonic()
    save = _STATE["save"]
    club_uid = _STATE["club_uid"]
    club_name = _STATE["club_name"]
    game_date = _STATE["game_date"]
    club_name_lower = club_name.lower() if club_name else None

    players_out: list[dict[str, Any]] = []
    squad_uids: set[int] = set()
    _STATE["raw_loans_out"] = []
    _STATE["loans_out_pos_by_uid"] = {}

    raw_players = _extract_club_players_fast(save, club_uid)
    if raw_players is None:
        p_table = save.players()
        raw_players = []
        fallback_loans_out: list[Any] = []
        if club_uid is not None:
            try:
                raw_players = list(p_table.where(club_uid=club_uid))
            except Exception:
                raw_players = []

        if not raw_players:
            try:
                for p in p_table:
                    matches_club = False
                    if club_uid is not None and (
                        getattr(p, "club_uid", None) == club_uid
                        or getattr(p, "team_club_uid", None) == club_uid
                    ):
                        matches_club = True
                    elif (
                        club_name_lower
                        and getattr(p, "club_name", None)
                        and p.club_name.lower() == club_name_lower
                    ):
                        matches_club = True
                    if matches_club:
                        raw_players.append(p)
                    elif (
                        club_uid is not None
                        and bool(getattr(p, "on_loan", False))
                        and _int(getattr(p, "loan_parent_club_uid", None), None) == club_uid
                        and _int(getattr(p, "club_uid", None), None) != club_uid
                    ):
                        fallback_loans_out.append(p)
            except Exception as exc:
                _STATE["warnings"].append(f"players_scan: {type(exc).__name__}: {exc}")
        elif club_uid is not None and hasattr(p_table, "__len__") and len(p_table) <= 5000:
            try:
                for p in p_table:
                    if (
                        bool(getattr(p, "on_loan", False))
                        and _int(getattr(p, "loan_parent_club_uid", None), None) == club_uid
                        and _int(getattr(p, "club_uid", None), None) != club_uid
                    ):
                        fallback_loans_out.append(p)
            except Exception:
                pass
        if fallback_loans_out:
            _STATE["raw_loans_out"] = fallback_loans_out[:40]

    # Compute internal squad median solely for relative 1.0–5.0 star scaling (never emitted raw)
    internal_ca_values: list[int] = []
    for p in raw_players:
        ability = getattr(p, "ability", None)
        ca_val = _int(getattr(ability, "current", None), 0) or 0
        if ca_val > 0:
            internal_ca_values.append(ca_val)
    internal_ca_values.sort()
    squad_median = (
        float(internal_ca_values[len(internal_ca_values) // 2])
        if internal_ca_values
        else 90.0
    )

    # Sort tie-breaker kept locally without exposing raw CA/PA
    sort_keys: dict[int, float] = {}
    nation_lookup = _build_nation_lookup(save)

    for p in raw_players:
        if not getattr(p, "name", None):
            continue
        uid = int(p.uid)
        squad_uids.add(uid)

        attrs = getattr(p, "attributes", None)
        contract = getattr(p, "contract", None)
        ability = getattr(p, "ability", None)
        pers = getattr(p, "personality", None)

        nat_pos = list(getattr(p, "natural_positions", None) or [])
        acc_pos = list(getattr(p, "accomplished_positions", None) or [])
        pos_str = (
            ", ".join(nat_pos)
            if nat_pos
            else (", ".join(acc_pos) if acc_pos else "UTL")
        )
        secondary_pos = [pos for pos in acc_pos if pos not in nat_pos]

        # Prefer the raw 0-10,000 stores and never fall through on a falsy 0:
        # `raw_condition or condition` turned a genuine 0% into the scaled field,
        # and a raw 10,000 into "100" only by luck of the magnitude guess.
        cond_pct = _pct_from_raw(getattr(p, "raw_condition", None))
        if cond_pct is None:
            cond_pct = _clamp_pct(getattr(p, "condition", None))
        sharp_pct = _pct_from_raw(getattr(p, "raw_match_sharpness", None))
        if sharp_pct is None:
            sharp_pct = _clamp_pct(getattr(p, "match_sharpness", None))

        pos_ratings = None
        raw_pos_map = getattr(p, "positions", None) or getattr(p, "position_ratings", None)
        if raw_pos_map is not None:
            try:
                if isinstance(raw_pos_map, dict):
                    pos_ratings = {str(k).upper(): _clamp_attr(v, 1) for k, v in raw_pos_map.items()}
                else:
                    pos_ratings = {}
                    for code, attr_candidates in (
                        ("GK", ("gk", "GK")),
                        ("SW", ("sw", "SW")),
                        ("DL", ("dl", "DL")),
                        ("DC", ("dc", "DC")),
                        ("DR", ("dr", "DR")),
                        ("WBL", ("wbl", "WBL")),
                        ("DM", ("dm", "DM")),
                        ("WBR", ("wbr", "WBR")),
                        ("ML", ("ml", "ML")),
                        ("MC", ("mc", "MC")),
                        ("MR", ("mr", "MR")),
                        ("AML", ("aml", "AML")),
                        ("AMC", ("amc", "AMC")),
                        ("AMR", ("amr", "AMR")),
                        ("ST", ("stc", "st", "STC", "ST")),
                    ):
                        val = None
                        for cand_attr in attr_candidates:
                            val = getattr(raw_pos_map, cand_attr, None)
                            if val is not None:
                                break
                        if val is not None:
                            pos_ratings[code] = _clamp_attr(val, 1)
                    if not pos_ratings:
                        pos_ratings = None
            except Exception:
                pos_ratings = None

        left_foot = _int(
            getattr(p, "left_foot", None)
            or (getattr(attrs, "left_foot", None) if attrs else None)
        )
        right_foot = _int(
            getattr(p, "right_foot", None)
            or (getattr(attrs, "right_foot", None) if attrs else None)
        )
        height_cm = _int(getattr(p, "height", None) or getattr(p, "height_cm", None))

        attr_map = _extract_52_attributes(p, attrs)
        traits_list = _extract_traits(p)
        scout_badges = _extract_reliability_badges(p, pers)

        # Internal-only conversion to relative stars + qualitative personality label (ZERO raw CA/PA emitted)
        ca_internal = _int(getattr(ability, "current", None), 0) or 0
        pa_internal = _int(getattr(ability, "potential", None), 0) or 0
        # Potential is an `i16`: a negative value is a stored range code and the
        # reader reports `potential=None` alongside it. Youth players are the ones
        # usually ranged, so silently treating that as PA 0 flattened their ceiling
        # to their current ability. There is no published code-to-band map, so we
        # flag the uncertainty and keep stars at the current level rather than
        # inventing a midpoint.
        pa_range_code = _int(getattr(ability, "potential_range_code", None), None)
        potential_uncertain = bool(pa_range_code is not None and pa_internal <= 0)
        if potential_uncertain and getattr(ability, "potential", None) is not None:
            potential_uncertain = False
        ability_stars = _compute_relative_star(ca_internal, squad_median)
        potential_stars = max(
            ability_stars, _compute_relative_star(pa_internal, squad_median)
        )
        personality_label = _infer_personality_label(attr_map["determination"], pers)
        sort_keys[uid] = ability_stars

        is_on_trial = _is_player_on_trial(p, contract, game_date, club_uid=club_uid)
        contract_end = (
            None
            if is_on_trial
            else (getattr(contract, "end", None) if contract else None)
        )
        contract_months = (
            None
            if is_on_trial
            else _int(
                getattr(p, "contract_expiry_months", None),
                _months_until(contract_end, game_date) if contract_end else 12,
            )
        )
        wage_pw = (
            0
            if is_on_trial
            else (_int(getattr(contract, "wage", None)) if contract else None)
        )

        # Attach baseline contract details from player.contract (enriched further from save.contracts() below)
        contract_details = _extract_contract_details(contract, p, is_on_trial=is_on_trial)
        is_on_loan = bool(getattr(p, "on_loan", False)) and not is_on_trial
        loan_details = (
            _extract_loan_terms(p, contract, club_uid, game_date, contract_details)
            if is_on_loan
            else None
        )

        raw_tv = getattr(p, "transfer_value", None)
        raw_tv_state = getattr(p, "transfer_value_state", None)
        tv_state_str = _enum_token(raw_tv_state)
        if isinstance(raw_tv, (int, float)) and raw_tv > 0:
            market_value: int | None = int(round(raw_tv))
        elif tv_state_str == "zero":
            market_value = 0
        else:
            market_value = None

        # `u32` value is capped at 300,000,000 in the save, and that same number is
        # shared by genuine superstars and ~1,000 ordinary players, so it reads as
        # "not for sale" rather than a valuation. Flag it instead of ranking on it.
        tv_capped = bool(
            market_value is not None
            and market_value > 0
            and (
                tv_state_str in {"placeholder", "capped", "max"}
                or market_value >= 300_000_000
            )
        )
        if market_value is None:
            market_value_state = "unset"
        elif tv_capped:
            market_value_state = "capped"
        elif tv_state_str == "zero" or market_value == 0:
            market_value_state = "zero"
        else:
            market_value_state = "ok"

        players_out.append({
            "uid": uid,
            "name": p.name,
            "position": pos_str,
            "primaryPosition": nat_pos[0] if nat_pos else (acc_pos[0] if acc_pos else pos_str),
            "secondaryPositions": secondary_pos,
            "age": _int(getattr(p, "age", None)),
            "nation": _resolve_player_nationality(p, nation_lookup),
            "abilityStars": ability_stars,
            "potentialStars": potential_stars,
            "personalityLabel": personality_label,
            "rawMorale": _int(getattr(p, "raw_morale", None)),
            "moraleLabel": _format_morale_label(getattr(p, "morale", None)),
            "weakerFootTraining": (
                getattr(p, "weaker_foot_training", None)
                if isinstance(getattr(p, "weaker_foot_training", None), bool)
                else None
            ),
            "individualTrainingIntensity": _normalize_individual_training_intensity(
                getattr(p, "individual_training_intensity", None)
            ),
            "condition": cond_pct,
            "sharpness": sharp_pct,
            "leftFoot": left_foot,
            "rightFoot": right_foot,
            "heightCm": height_cm,
            "positionRatings": pos_ratings,
            "wagePw": wage_pw,
            "marketValue": market_value,
            "marketValueState": market_value_state,
            "marketValueCapped": tv_capped,
            "potentialUncertain": potential_uncertain,
            "expires": _dmy(contract_end) if contract_end else None,
            "contractExpiryMonths": contract_months,
            "contractDetails": contract_details,
            "onLoan": is_on_loan,
            "loanDetails": loan_details,
            "onTrial": is_on_trial,
            "homeGrownClub": bool(
                club_uid is not None
                and club_uid in (getattr(p, "home_grown_club_uids", None) or ())
            ),
            "homeGrownNation": bool(getattr(p, "home_grown_nation_ids", None) or ()),
            "teamSlot": _int(getattr(p, "team_slot", None), 0),
            "apps": "0",
            "minutes": 0,
            "rating": None,
            "goals": 0,
            "xG": 0.0,
            "xGPer90": 0.0,
            "assists": 0,
            "xA": 0.0,
            "xAPer90": 0.0,
            "drbPer90": 0.0,
            "prPassesPer90": 0.0,
            "hdrPct": 0,
            "intPer90": 0.0,
            "tckPct": 0,
            "distanceKm": 0.0,
            "yellowCards": 0,
            "redCards": 0,
            "xGPrevented": None,
            "savesTotal": None,
            "attributes": attr_map,
            "traits": traits_list,
            "scoutBadges": scout_badges,
            "activeSuspensions": [],
            "suspensionsCount": len(p.suspensions) if getattr(p, "suspensions", None) else 0,
        })

    # Read baseline suspensions and injuries directly off the already-extracted squad player objects first
    # (zero global table queries in Step 2/6; Fast Sync relies on these direct objects without global scans)
    player_name_by_uid = {int(p_rec["uid"]): str(p_rec["name"]) for p_rec in players_out}
    direct_suspensions = _extract_player_object_suspensions(
        raw_players,
        squad_uids,
        player_name_by_uid,
        _STATE.get("comp_name_by_id", {}),
    )
    direct_injuries: list[dict[str, Any]] = []
    seen_direct_inj_keys: set[tuple[int, str, str]] = set()
    for p in raw_players:
        p_uid = _int(getattr(p, "uid", None), None)
        if p_uid is None or p_uid not in squad_uids:
            continue
        raw_inj_list = getattr(p, "injuries", None)
        single_inj = getattr(p, "injury", None)
        candidates_inj: list[Any] = []
        if isinstance(raw_inj_list, (list, tuple)):
            candidates_inj.extend(raw_inj_list)
        elif raw_inj_list is not None:
            candidates_inj.append(raw_inj_list)
        if single_inj is not None:
            candidates_inj.append(single_inj)
        for inj in candidates_inj:
            if inj is None:
                continue
            is_active, kind_str, is_expected_return = _injury_row_state(inj, game_date)
            if not is_active:
                continue
            inj_date = getattr(inj, "date", None)
            type_name = str(
                _first_attr(inj, ("type_name", "injury_type", "name", "description")) or "Injury"
            )
            dedup_key = (p_uid, type_name.lower(), _dmy(inj_date) or "")
            if dedup_key in seen_direct_inj_keys:
                continue
            seen_direct_inj_keys.add(dedup_key)
            direct_injuries.append({
                "playerUid": p_uid,
                "playerName": getattr(inj, "player_name", None) or player_name_by_uid.get(p_uid),
                "typeName": type_name,
                "date": _dmy(inj_date),
                "expectedReturn": _dmy(inj_date) if is_expected_return else None,
                "severity": _label(getattr(inj, "severity", None)),
                "cause": _label(getattr(inj, "cause", None)),
                "kind": kind_str or "current",
            })
            if len(direct_injuries) >= 25:
                break

    bans_by_uid: dict[int, list[dict[str, Any]]] = {}
    for ban in direct_suspensions:
        bans_by_uid.setdefault(int(ban["playerUid"]), []).append(ban)

    missing_contract_uids: set[int] = set()
    suspensions_hint_uids: set[int] = set()
    for p_rec in players_out:
        uid = int(p_rec["uid"])
        p_bans = bans_by_uid.get(uid, [])
        p_rec["activeSuspensions"] = p_bans
        if p_bans:
            p_rec["suspensionsCount"] = len(p_bans)
        elif (p_rec.get("suspensionsCount") or 0) > 0:
            suspensions_hint_uids.add(uid)

        cd = p_rec.get("contractDetails") or {}
        has_rich_contract = bool(
            cd.get("releaseClauses")
            or (cd.get("optionalExtensionYears") or 0) > 0
            or (cd.get("bonuses") and len(cd["bonuses"]) > 0)
            or cd.get("loanWageContributionPct") is not None
            or (cd.get("promisedPlayingTime") and cd.get("promisedPlayingTime") != "Squad Player")
        )
        if not has_rich_contract:
            missing_contract_uids.add(uid)

    # Capture lightweight club-scoped metadata (47 players instead of 100k+ global) while
    # player_records, club_index, and history selectors are already warm in memory.
    # This allows Stage 4 season_stats, player_match_stats, and season_history to decode ONLY
    # our managed club's squad in < 1s without re-opening game_db or re-parsing 100k players.
    squad_pindex_map: dict[int, Any] = {}
    squad_season_players_by_uid: dict[int, Any] = {}
    squad_history_selectors: dict[int, int] = {}
    squad_omitted_selectors: frozenset[int] = frozenset()
    squad_match_windows: dict[int, tuple[int, int, int, Any]] = {}
    club_index_refs = None
    try:
        ctx = getattr(save, "_context", None)
        if ctx is not None and raw_players:
            from fmsave.readers.season_stats import SeasonPlayer
            from fmsave._save import (
                GOALKEEPER_POSITION,
                HISTORY_SELECTORS_CACHE_KEY,
                OMITTED_HISTORY_SELECTORS_CACHE_KEY,
            )

            player_records = ctx.player_records() if hasattr(ctx, "player_records") else None
            club_index = ctx.club_index() if hasattr(ctx, "club_index") else None
            if club_index is not None:
                club_index_refs = (club_index.team_to_club, club_index.club_by_uid)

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
            if raw_omitted is not None:
                squad_omitted_selectors = frozenset(raw_omitted)

            pindexes = getattr(player_records, "pindexes", None) if player_records is not None else None
            pos_by_uid = getattr(player_records, "position_by_uid", None) if player_records is not None else None
            rec_offsets = getattr(player_records, "record_offsets", None) if player_records is not None else None
            ambiguous_pos = getattr(player_records, "ambiguous_positions", frozenset()) if player_records is not None else frozenset()

            loans_out_raw_list: list[Any] = _STATE.get("raw_loans_out") or []
            loans_out_pos_map: dict[int, int] = _STATE.get("loans_out_pos_by_uid") or {}

            for rp in raw_players:
                r_uid = _int(getattr(rp, "uid", None), None)
                if r_uid is None or r_uid not in squad_uids:
                    continue
                sp = SeasonPlayer(
                    uid=r_uid,
                    name=getattr(rp, "name", None),
                    team_id=getattr(rp, "team_id", None),
                    goalkeeper=GOALKEEPER_POSITION in (getattr(rp, "natural_positions", None) or ()),
                )
                squad_season_players_by_uid[r_uid] = sp
                if isinstance(raw_selectors, dict) and r_uid in raw_selectors:
                    squad_history_selectors[r_uid] = raw_selectors[r_uid]
                elif raw_selectors is not None:
                    sel_v = raw_selectors.get(r_uid)
                    if sel_v is not None:
                        squad_history_selectors[r_uid] = sel_v
                if pos_by_uid is not None and pindexes is not None and r_uid in pos_by_uid:
                    pos_idx = pos_by_uid[r_uid]
                    squad_pindex_map[pindexes[pos_idx]] = sp
                    if rec_offsets is not None and pos_idx not in ambiguous_pos:
                        cur_off = rec_offsets[pos_idx]
                        nxt_off = rec_offsets[pos_idx + 1] if (pos_idx + 1) < len(rec_offsets) else -1
                        squad_match_windows[pos_idx] = (cur_off, nxt_off, r_uid, sp)

            for rlo in loans_out_raw_list:
                lo_uid = _int(getattr(rlo, "uid", None), None)
                if lo_uid is None or lo_uid in squad_uids:
                    continue
                sp_lo = SeasonPlayer(
                    uid=lo_uid,
                    name=getattr(rlo, "name", None),
                    team_id=getattr(rlo, "team_id", None),
                    goalkeeper=GOALKEEPER_POSITION in (getattr(rlo, "natural_positions", None) or ()),
                )
                squad_season_players_by_uid[lo_uid] = sp_lo
                if isinstance(raw_selectors, dict) and lo_uid in raw_selectors:
                    squad_history_selectors[lo_uid] = raw_selectors[lo_uid]
                pos_idx_lo = loans_out_pos_map.get(lo_uid)
                if pos_idx_lo is None and pos_by_uid is not None and lo_uid in pos_by_uid:
                    pos_idx_lo = pos_by_uid[lo_uid]
                if pos_idx_lo is not None and pindexes is not None:
                    squad_pindex_map[pindexes[pos_idx_lo]] = sp_lo
                    if rec_offsets is not None and pos_idx_lo not in ambiguous_pos:
                        cur_off = rec_offsets[pos_idx_lo]
                        nxt_off = rec_offsets[pos_idx_lo + 1] if (pos_idx_lo + 1) < len(rec_offsets) else -1
                        squad_match_windows[pos_idx_lo] = (cur_off, nxt_off, lo_uid, sp_lo)
    except Exception:
        pass

    loans_out: list[dict[str, Any]] = []
    loans_out_uids: set[int] = set()
    for p_lo in _STATE.pop("raw_loans_out", []) or []:
        if not getattr(p_lo, "name", None):
            continue
        lo_uid = _int(getattr(p_lo, "uid", None), None)
        if lo_uid is None or lo_uid in squad_uids or lo_uid in loans_out_uids:
            continue
        loans_out_uids.add(lo_uid)
        lo_nat = list(getattr(p_lo, "natural_positions", None) or [])
        lo_acc = list(getattr(p_lo, "accomplished_positions", None) or [])
        lo_pos_str = (
            ", ".join(lo_nat)
            if lo_nat
            else (", ".join(lo_acc) if lo_acc else "UTL")
        )
        lo_ability = getattr(p_lo, "ability", None)
        lo_ca = _int(getattr(lo_ability, "current", None), 0) or 0
        lo_pa = _int(getattr(lo_ability, "potential", None), 0) or 0
        lo_ab_stars = _compute_relative_star(lo_ca, squad_median)
        lo_pot_stars = max(lo_ab_stars, _compute_relative_star(lo_pa, squad_median))
        lo_contract = getattr(p_lo, "contract", None)
        lo_contract_end = getattr(lo_contract, "end", None) if lo_contract else None
        lo_contract_months = (
            _int(
                getattr(p_lo, "contract_expiry_months", None),
                _months_until(lo_contract_end, game_date) if lo_contract_end else None,
            )
            if (lo_contract_end is not None or getattr(p_lo, "contract_expiry_months", None) is not None)
            else None
        )
        borrower_uid = _int(getattr(p_lo, "club_uid", None), None)
        lo_terms = _extract_loan_terms(p_lo, lo_contract, borrower_uid, game_date)
        loans_out.append({
            "uid": lo_uid,
            "name": p_lo.name,
            "position": lo_pos_str,
            "primaryPosition": lo_nat[0] if lo_nat else (lo_acc[0] if lo_acc else lo_pos_str),
            "age": _int(getattr(p_lo, "age", None)),
            "abilityStars": lo_ab_stars,
            "potentialStars": lo_pot_stars,
            "loanClub": getattr(p_lo, "club_name", None) or (getattr(lo_contract, "club_name", None) if lo_contract else None),
            "loanClubUid": borrower_uid,
            "loanStart": lo_terms["loanStart"],
            "loanEnd": lo_terms["loanEnd"],
            "loanMonthsLeft": lo_terms["loanMonthsLeft"],
            "parentContractEnd": _dmy(lo_contract_end) if lo_contract_end else None,
            "parentContractMonthsLeft": lo_contract_months,
            "parentWagePw": lo_terms["parentWagePw"],
            "borrowerWagePw": lo_terms["borrowerWagePw"],
            "wageSharePct": lo_terms["wageSharePct"],
            "apps": "0",
            "starts": 0,
            "subApps": 0,
            "minutes": 0,
            "rating": None,
            "goals": 0,
            "assists": 0,
        })
    _STATE.pop("loans_out_pos_by_uid", None)
    loans_out.sort(key=lambda x: (-(x.get("abilityStars") or 0), x["name"]))

    players_out.sort(key=lambda x: (-sort_keys.get(x["uid"], 0.0), x["name"]))
    _STATE["direct_injuries"] = direct_injuries[:15]
    _STATE["active_injuries"] = list(direct_injuries[:15])
    _STATE["active_suspensions"] = direct_suspensions
    _STATE["missing_contract_uids"] = missing_contract_uids
    _STATE["suspensions_hint_uids"] = suspensions_hint_uids
    _STATE["squad_pindex_map"] = squad_pindex_map
    _STATE["squad_season_players_by_uid"] = squad_season_players_by_uid
    _STATE["squad_history_selectors"] = squad_history_selectors
    _STATE["squad_omitted_history_selectors"] = squad_omitted_selectors
    _STATE["squad_match_windows"] = squad_match_windows
    _STATE["club_index_refs"] = club_index_refs
    _STATE["players_fast_decoded"] = club_index_refs is not None
    _STATE["players_out"] = players_out
    _STATE["loans_out"] = loans_out
    _STATE["squad_uids"] = squad_uids
    _STATE["loans_out_uids"] = loans_out_uids
    _populate_deferred_player_promises(save, club_uid)
    _populate_deferred_captaincy(save, club_uid)
    del raw_players, sort_keys, bans_by_uid
    gc.collect()
    elapsed_ms = _record_step_timing("step_2_players", t0)
    return json.dumps({
        "playerCount": len(players_out),
        "loansOutCount": len(loans_out),
        "suspensionsCount": len(direct_suspensions),
        "directInjuriesCount": len(_STATE["direct_injuries"]),
        "missingContractUidsCount": len(missing_contract_uids),
        "elapsedMs": elapsed_ms,
    })


def _populate_deferred_captaincy(save: Any, club_uid: int | None) -> None:
    """Populate save.captaincy() once step_players() has warmed ctx.player_records()."""
    gov = _STATE.get("governance")
    if not isinstance(gov, dict):
        return
    probed_fields = gov.get("binaryProbedFields")
    captaincy_out = _extract_captaincy(save, club_uid)
    gov["captaincy"] = captaincy_out
    if (
        captaincy_out is not None
        and isinstance(probed_fields, list)
        and "save.captaincy()" not in probed_fields
    ):
        probed_fields.append("save.captaincy()")


def _populate_deferred_player_promises(save: Any, club_uid: int | None) -> None:
    """Populate typed save.player_promises() once step_players() has warmed ctx.player_records()."""
    gov = _STATE.get("governance")
    if not isinstance(gov, dict):
        return
    club_promises_out = gov.get("clubPromises")
    probed_fields = gov.get("binaryProbedFields")
    if not isinstance(club_promises_out, list) or not isinstance(probed_fields, list):
        return
    player_promises_fn = getattr(save, "player_promises", None)
    if not callable(player_promises_fn):
        return
    if "save.player_promises()" not in probed_fields:
        probed_fields.append("save.player_promises()")
    try:
        raw_pp = _safe_call(player_promises_fn, "player_promises", default=()) or ()
        seen_pp: set[tuple[Any, ...]] = set()
        for idx, item in enumerate(raw_pp):
            item_club = getattr(item, "club_uid", None)
            if club_uid is not None and item_club is not None and item_club != club_uid:
                continue
            p_uid = _int(getattr(item, "player_uid", None))
            kind_obj = getattr(item, "kind", None)
            kind_lbl = _label(kind_obj)
            kind_raw = _int(getattr(kind_obj, "raw", None))
            if kind_lbl and kind_lbl.lower() != "unknown":
                subject = kind_lbl.replace("_", " ").title()
            elif kind_raw is not None:
                subject = f"Player Promise #{kind_raw}"
            else:
                subject = "Player Promise"
            pos_obj = getattr(item, "position", None)
            pos_code = _format_match_position_code(pos_obj)
            if not pos_code:
                pos_lbl = _label(pos_obj)
                if pos_lbl and pos_lbl.lower() != "unknown":
                    pos_code = _MATCH_POSITION_SHORT_CODES.get(
                        pos_lbl.upper(), pos_lbl.replace("_", " ").title()
                    )
            raw_role = getattr(item, "role", None)
            role_lbl = str(raw_role).strip() if isinstance(raw_role, str) and raw_role.strip() else None
            made_dmy = _dmy(getattr(item, "made_on", None))
            due_dmy = _dmy(getattr(item, "deadline", None))
            dedup_key = (p_uid, subject, pos_code, role_lbl, made_dmy, due_dmy)
            if dedup_key in seen_pp:
                continue
            seen_pp.add(dedup_key)
            summary_parts = [subject]
            if role_lbl and pos_code:
                summary_parts.append(f"Play as {role_lbl} ({pos_code})")
            elif role_lbl:
                summary_parts.append(f"Play as {role_lbl}")
            elif pos_code:
                summary_parts.append(f"Position: {pos_code}")
            if made_dmy:
                summary_parts.append(f"Made {made_dmy}")
            if due_dmy:
                summary_parts.append(f"Due {due_dmy}")
            club_promises_out.append({
                "id": f"fmsave_promise_{idx}_{p_uid or 0}",
                "playerUid": p_uid,
                "subject": subject,
                "targetName": None,
                "position": pos_code,
                "role": role_lbl,
                "summary": " · ".join(summary_parts),
                "dueDate": due_dmy,
                "madeDate": made_dmy,
                "status": "active",
                "source": "save_binary",
            })
            if len(club_promises_out) >= 16:
                break
    except Exception:
        pass


def _classify_pos_group_py(pos: str) -> str:
    p = (pos or "").upper()
    if "GK" in p:
        return "GK"
    if any(k in p for k in ("ST", "CF")):
        return "FWD"
    if any(k in p for k in ("DC", "CB", "DL", "DR", "WB", "D (")):
        return "DEF"
    return "MID"


def _score_candidate_visible_quality(pos: str, attr_dict: dict[str, int]) -> float:
    """Position-appropriate visible-attribute quality score (0..20 scale, ZERO raw CA/PA)."""
    p = (pos or "").upper()
    if "GK" in p:
        keys = ("reflexes", "handling", "aerialReach", "positioning", "oneOnOnes", "commandOfArea")
    elif any(k in p for k in ("ST", "CF")):
        keys = ("finishing", "offTheBall", "pace", "composure", "acceleration", "firstTouch")
    elif any(k in p for k in ("DC", "CB", "D (C")):
        keys = ("tackling", "marking", "positioning", "jumpingReach", "concentration", "strength")
    elif any(k in p for k in ("DL", "DR", "WB", "D (L", "D (R")):
        keys = ("pace", "stamina", "tackling", "crossing", "positioning", "acceleration")
    elif any(k in p for k in ("AML", "AMR", "AMC", "AM (", "ML", "MR")):
        keys = ("pace", "dribbling", "offTheBall", "passing", "firstTouch", "technique")
    else:
        keys = ("passing", "decisions", "workRate", "stamina", "firstTouch", "vision")
    vals = [float(attr_dict.get(k, 10)) for k in keys]
    return sum(vals) / max(len(vals), 1)


def _compute_squad_group_medians(players_out: list[dict[str, Any]]) -> dict[str, float]:
    by_grp: dict[str, list[float]] = {"GK": [], "DEF": [], "MID": [], "FWD": []}
    for pl in players_out:
        pos = str(pl.get("primaryPosition") or pl.get("position") or "MC")
        grp = _classify_pos_group_py(pos)
        attrs = pl.get("attributes") or {}
        if isinstance(attrs, dict) and attrs:
            by_grp[grp].append(_score_candidate_visible_quality(pos, attrs))
    medians: dict[str, float] = {}
    for grp, scores in by_grp.items():
        if scores:
            s = sorted(scores)
            medians[grp] = s[len(s) // 2]
        else:
            medians[grp] = 10.5
    return medians


def _classify_exact_pos_slot_py(pos: str) -> str:
    p = (pos or "").upper().strip()
    if "GK" in p:
        return "GK"
    if "ST" in p or "CF" in p:
        return "ST"
    if "AML" in p or "ML" in p or "M (L" in p or "AM (L" in p:
        return "AML"
    if "AMR" in p or "MR" in p or "M (R" in p or "AM (R" in p:
        return "AMR"
    if "AMC" in p or "AM (C" in p:
        return "AMC"
    if "DL" in p or "WBL" in p or "D (L" in p:
        return "DL"
    if "DR" in p or "WBR" in p or "D (R" in p:
        return "DR"
    if "DC" in p or "CB" in p or "D (C" in p:
        return "DC"
    if "DM" in p:
        return "DM"
    return "MC"


_EUROPEAN_NATIONS = frozenset({
    "Albania", "Andorra", "Armenia", "Austria", "Azerbaijan", "Belgium", "Belarus",
    "Bosnia & Herzegovina", "Bulgaria", "Croatia", "Cyprus", "Czechia", "Denmark",
    "England", "Estonia", "Faroe Islands", "Finland", "France", "Georgia", "Germany",
    "Greece", "Hungary", "Iceland", "Israel", "Italy", "Kazakhstan", "Kosovo", "Latvia",
    "Liechtenstein", "Lithuania", "Luxembourg", "North Macedonia", "Malta", "Netherlands",
    "Northern Ireland", "Norway", "Poland", "Portugal", "Republic of Ireland", "Romania",
    "Russia", "San Marino", "Scotland", "Serbia", "Slovakia", "Slovenia", "Spain",
    "Sweden", "Switzerland", "Turkey", "Ukraine", "Wales", "Montenegro",
})


def _decode_shortlist_date_4b(buf: bytes, offset: int) -> Any:
    """Decode a 4-byte FM packed date (<HH: packed_doy, year) cleanly without requiring fmsave."""
    if offset < 0 or offset + 4 > len(buf):
        return None
    try:
        from fmsave._scan import decode_date as _fm_dec_dt

        return _fm_dec_dt(buf, offset)
    except Exception:
        pass
    try:
        import calendar
        from datetime import date, timedelta

        packed, year = struct.unpack_from("<HH", buf, offset)
        if not (1900 <= year <= 2150):
            return None
        doy = packed & 0x01FF
        max_days = 366 if calendar.isleap(year) else 365
        if not (1 <= doy <= max_days):
            return None
        return date(year, 1, 1) + timedelta(days=doy - 1)
    except Exception:
        return None


def _try_parse_shortlist_array_at(
    hb: bytes,
    count_off: int,
    valid_pindices: Any = None,
    require_zero_prefix: bool = False,
) -> tuple[list[tuple[int, Any]], int] | None:
    """Validate and parse a `<count: u32>` + `count * <HI4s>` manager shortlist array in `humans`."""
    if count_off < 0 or count_off + 4 > len(hb):
        return None
    cnt = struct.unpack_from("<I", hb, count_off)[0]
    if cnt == 0 or cnt > 2500:
        return None
    end_off = count_off + 4 + cnt * 10
    if end_off > len(hb):
        return None
    if cnt == 1 and require_zero_prefix:
        if count_off < 4 or hb[count_off - 4 : count_off] != b"\x00\x00\x00\x00":
            return None

    player_entries: list[tuple[int, Any]] = []
    valid_player_hits = 0
    player_kind_total = 0

    cur = count_off + 4
    for _ in range(cnt):
        kind, sel = struct.unpack_from("<HI", hb, cur)
        if kind not in (1, 2) or sel <= 0 or sel > 2_500_000:
            return None
        dt = _decode_shortlist_date_4b(hb, cur + 6)
        if dt is None or dt.year < 2020 or dt.year > 2130:
            return None
        if kind == 1:
            player_kind_total += 1
            if valid_pindices is None or (sel - 1) in valid_pindices:
                valid_player_hits += 1
                player_entries.append((sel, dt))
        cur += 10

    if player_kind_total == 0:
        return None
    if valid_pindices is not None and valid_player_hits < max(1, int(player_kind_total * 0.8)):
        return None
    return player_entries, end_off


def _scan_shortlist_entries_from_humans_bytes(
    hb: bytes,
    valid_pindices: Any = None,
) -> list[tuple[int, Any]]:
    """Extract `(selector, date)` player entries strictly from the human manager's own
    in-game Shortlist(s) inside the `humans` section (ignoring un-shortlisted club scout reports)."""
    if not hb or len(hb) < 24:
        return []

    collected: list[tuple[int, Any]] = []
    seen_sels: set[int] = set()
    consumed_ranges: list[tuple[int, int]] = []

    def _add_parsed(res: tuple[list[tuple[int, Any]], int] | None, start_off: int) -> bool:
        if res is None:
            return False
        entries, end_off = res
        consumed_ranges.append((start_off, end_off))
        for sel, dt in entries:
            if sel not in seen_sels:
                seen_sels.add(sel)
                collected.append((sel, dt))
        return True

    # 1. Primary FM27 anchor: right after Recruitment Focus tail `fe 03 ff ff ff ff` + 18 bytes (+24 total)
    focus_tail = b"\xfe\x03\xff\xff\xff\xff"
    pos = hb.find(focus_tail)
    while pos != -1:
        cand_off = pos + 24
        if cand_off + 4 <= len(hb):
            raw_cnt = struct.unpack_from("<I", hb, cand_off)[0]
            if raw_cnt == 0 and cand_off >= 8 and hb[cand_off - 8 : cand_off] == b"\x00" * 8:
                # Explicitly empty default shortlist (0 players) — record consumed range cleanly
                consumed_ranges.append((cand_off, cand_off + 4))
            else:
                parsed = _try_parse_shortlist_array_at(hb, cand_off, valid_pindices, require_zero_prefix=False)
                if _add_parsed(parsed, cand_off) and parsed is not None:
                    # Also check if an additional custom manager shortlist immediately follows
                    next_off = parsed[1]
                    while next_off + 14 <= len(hb):
                        nxt = _try_parse_shortlist_array_at(hb, next_off, valid_pindices, require_zero_prefix=False)
                        if not _add_parsed(nxt, next_off) or nxt is None:
                            break
                        next_off = nxt[1]
        pos = hb.find(focus_tail, pos + 1)

    # 2. Fallback bounded scan (if 0 Recruitment Focuses exist or custom shortlists sit before squad planner)
    budget_marker = b"\x01\x00\x6c\x07\x01\x00\x6c\x07\x40\x00\x00\x02\x0f\x2d\x07\x64"
    scan_limit = hb.find(budget_marker)
    if scan_limit < 0:
        scan_limit = min(len(hb), 22_500)

    def _overlaps_consumed(off: int) -> bool:
        return any(lo <= off < hi for lo, hi in consumed_ranges)

    # Only run unanchored scan if primary anchor did not already find an explicit 0-count or populated shortlist,
    # OR scan for multi-entry custom shortlists (cnt >= 2) before `scan_limit`.
    off = 64
    allow_single = len(consumed_ranges) == 0
    while off + 14 <= scan_limit:
        if _overlaps_consumed(off):
            off += 2
            continue
        cnt = struct.unpack_from("<I", hb, off)[0]
        if (1 if allow_single else 2) <= cnt <= 2500 and off + 4 + cnt * 10 <= scan_limit:
            parsed = _try_parse_shortlist_array_at(
                hb, off, valid_pindices, require_zero_prefix=True
            )
            if _add_parsed(parsed, off) and parsed is not None:
                off = parsed[1]
                continue
        off += 1

    return collected


def _build_shortlist_target_dict(
    p: Any,
    game_date: Any,
    nation_lookup: dict[int, str],
    shortlist_dt: Any = None,
) -> dict[str, Any] | None:
    """Convert a decoded Player object from the manager's in-game shortlist into a sanitized
    `RecruitmentTarget` dict with full personality, traits, transfer value, contract details,
    foot, height, position familiarity, and 52 visible attributes (ZERO raw CA/PA)."""
    p_name = getattr(p, "name", None)
    if not p_name:
        return None

    uid = _int(getattr(p, "uid", None), 0) or 0
    age = _int(getattr(p, "age", None))
    attrs = getattr(p, "attributes", None)
    attr_dict = _extract_52_attributes(p, attrs)
    pers = getattr(p, "personality", None)
    personality_label = _infer_personality_label(attr_dict["determination"], pers)

    nat_pos = [str(x) for x in (getattr(p, "natural_positions", None) or []) if x]
    acc_pos = [str(x) for x in (getattr(p, "accomplished_positions", None) or []) if x]
    fallback_pos = str(getattr(p, "position", None) or "MC")
    primary_pos = nat_pos[0] if nat_pos else (acc_pos[0] if acc_pos else fallback_pos)
    secondary_pos: list[str] = []
    for code in (*nat_pos[1:], *acc_pos):
        if code != primary_pos and code not in secondary_pos:
            secondary_pos.append(code)

    raw_pos_map = getattr(p, "positions", None) or getattr(p, "position_ratings", None)
    pos_ratings: dict[str, int] = {}
    if raw_pos_map is not None:
        for pos_key in (
            "gk", "sw", "dl", "dc", "dr", "wbl", "dm", "wbr", "ml", "mc", "mr",
            "aml", "amc", "amr", "st", "stc", "GK", "SW", "DL", "DC", "DR", "WBL",
            "DM", "WBR", "ML", "MC", "MR", "AML", "AMC", "AMR", "ST", "STC",
        ):
            pv = (
                raw_pos_map.get(pos_key)
                if isinstance(raw_pos_map, dict)
                else getattr(raw_pos_map, pos_key, None)
            )
            if pv is not None:
                norm_key = "ST" if pos_key.upper() == "STC" else pos_key.upper()
                pos_ratings[norm_key] = _clamp_attr(pv, 1)
                if pos_key.upper() == "STC":
                    pos_ratings["STC"] = _clamp_attr(pv, 1)
    for np_code in nat_pos:
        pos_ratings.setdefault(str(np_code).upper(), 20)
    for ap_code in acc_pos:
        pos_ratings.setdefault(str(ap_code).upper(), 16)

    left_foot = _int(
        getattr(p, "left_foot", None)
        or (getattr(attrs, "left_foot", None) if attrs else None)
    )
    right_foot = _int(
        getattr(p, "right_foot", None)
        or (getattr(attrs, "right_foot", None) if attrs else None)
    )
    if (left_foot or 0) >= 15 and (right_foot or 0) >= 15:
        preferred_foot = "Either"
    elif (left_foot or 0) > (right_foot or 0):
        preferred_foot = "Left"
    else:
        preferred_foot = "Right"

    height_cm = _int(getattr(p, "height", None) or getattr(p, "height_cm", None))

    p_club_uid = getattr(p, "club_uid", None)
    club_name_raw = getattr(p, "club_name", None)
    is_unattached = (p_club_uid in (None, 0)) and not club_name_raw
    contract = getattr(p, "contract", None)
    contract_end = getattr(contract, "end", None) if contract else None
    contract_months = _int(
        getattr(p, "contract_expiry_months", None),
        _months_until(contract_end, game_date) if contract_end else (0 if is_unattached else 12),
    )
    if contract_months is None:
        contract_months = 0 if is_unattached else 12

    is_free_agent = is_unattached or (contract is None and not club_name_raw)
    is_already_on_loan = bool(getattr(p, "on_loan", False))
    p_wage = _int(
        (getattr(contract, "wage", None) if contract else None)
        or getattr(p, "wage", None),
        0,
    ) or 0
    demanded_raw = _int(getattr(p, "demanded_wage", None), None)

    is_loan_candidate = bool(
        (not is_free_agent)
        and (not is_already_on_loan)
        and age is not None
        and (16 <= age <= 23)
        and contract_months > 6
    )

    raw_tv = getattr(p, "transfer_value", None)
    raw_tv_state = getattr(p, "transfer_value_state", None)
    tv_state_str = _enum_token(raw_tv_state)
    if isinstance(raw_tv, (int, float)) and raw_tv > 0:
        transfer_value: int | None = int(round(raw_tv))
    elif tv_state_str == "zero":
        transfer_value = 0
    else:
        transfer_value = None

    tv_capped = bool(
        transfer_value is not None
        and transfer_value > 0
        and (
            tv_state_str in {"placeholder", "capped", "max"}
            or transfer_value >= 300_000_000
        )
    )
    if transfer_value is None:
        transfer_value_state = "unset"
    elif tv_capped:
        transfer_value_state = "capped"
    elif tv_state_str == "zero" or transfer_value == 0:
        transfer_value_state = "zero"
    else:
        transfer_value_state = "ok"

    contract_details = _extract_contract_details(contract, p)
    # R141: Never copy current parent-club wage into demandedWageEur — currentWagePw
    # holds the player's current contract wage while demandedWageEur is strictly 0
    # (unknown) unless explicitly decoded from the save.
    est_demanded_wage = demanded_raw if (demanded_raw and demanded_raw > 0) else 0

    attr_dict["keyPace"] = attr_dict["pace"]
    attr_dict["keyVision"] = attr_dict["vision"]
    attr_dict["keyDecision"] = attr_dict["decisions"]
    attr_dict["keyStamina"] = attr_dict["stamina"]

    return {
        "uid": uid,
        "name": str(p_name),
        "age": age,
        "nationality": _resolve_player_nationality(p, nation_lookup, default=""),
        "primaryPosition": primary_pos,
        "secondaryPositions": secondary_pos if secondary_pos else None,
        "positionRatings": pos_ratings if pos_ratings else None,
        "currentClub": "Free Agent" if is_free_agent else (str(club_name_raw) if club_name_raw else "Club"),
        "shortlistOrigin": "in_game_shortlist",
        "shortlistDate": _dmy(shortlist_dt) if shortlist_dt else None,
        "personality": personality_label,
        "preferredFoot": preferred_foot,
        "heightCm": height_cm,
        "currentWagePw": 0 if is_free_agent else p_wage,
        "transferValue": 0 if is_free_agent else transfer_value,
        "transferValueState": "zero" if is_free_agent else transfer_value_state,
        "contractDetails": contract_details,
        "isFreeAgent": is_free_agent,
        "isLoanCandidate": is_loan_candidate,
        "parentClubWagePw": p_wage if is_loan_candidate else None,
        "contractExpiryMonths": 0 if is_free_agent else int(contract_months),
        "expires": (
            "Free"
            if is_free_agent
            else (_dmy(contract_end) or (f"<= {contract_months}m" if contract_months > 0 else None))
        ),
        "demandedWageEur": est_demanded_wage,
        "scoutBadges": _extract_reliability_badges(p, pers),
        "traits": _extract_traits(p),
        "attributes": attr_dict,
    }


def _extract_manager_shortlist(
    save: Any,
    club_uid: int | None,
    game_date: Any,
) -> list[dict[str, Any]]:
    """Extract strictly the human manager's own in-game Shortlist from `humans` via O(1)
    `player_records` offset decoding (zero 160k-player database scan, zero raw CA/PA)."""
    if save is None:
        return []

    nation_lookup = _build_nation_lookup(save)
    squad_uids = {
        int(p.get("uid"))
        for p in (_STATE.get("players_out") or [])
        if p.get("uid") is not None
    }

    ctx = getattr(save, "_context", None)
    if ctx is None:
        # Lightweight test-double support (never falls back to global save.players() dump)
        shortlist_fn = getattr(save, "shortlist", None)
        if callable(shortlist_fn):
            out_mock: list[dict[str, Any]] = []
            seen_mock_uids: set[int] = set()
            for raw_p in shortlist_fn() or ():
                p_cuid = getattr(raw_p, "club_uid", None)
                if club_uid is not None and p_cuid == club_uid:
                    continue
                built = _build_shortlist_target_dict(raw_p, game_date, nation_lookup)
                if built and built["uid"] not in squad_uids and built["uid"] not in seen_mock_uids:
                    seen_mock_uids.add(built["uid"])
                    out_mock.append(built)
            return out_mock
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
            shortlist_entries = _scan_shortlist_entries_from_humans_bytes(
                hb, pr.position_by_pindex
            )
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
            club_team_ids = _STATE.get("club_team_ids") or _resolve_club_team_ids(ci, club_uid)

            results: list[dict[str, Any]] = []
            seen_uids: set[int] = set()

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
                except Exception:
                    continue

                p_uid = _int(getattr(p_obj, "uid", None), 0) or 0
                if p_uid in seen_uids or p_uid in squad_uids:
                    continue
                p_club_uid = getattr(p_obj, "club_uid", None)
                if club_uid is not None and p_club_uid == club_uid:
                    continue
                p_team_id = getattr(p_obj, "team_id", None)
                if p_team_id is not None and p_team_id in club_team_ids:
                    continue

                cand = _build_shortlist_target_dict(p_obj, clock, nation_lookup, entry_dt)
                if cand is not None:
                    seen_uids.add(p_uid)
                    results.append(cand)

            return results
    except Exception as exc:
        _record_warning(f"shortlist_extract: {type(exc).__name__}")
        return []


def _scan_recruitment_targets_group4(
    save: Any,
    club_uid: int | None,
    game_date: Any,
    wage_budget_weekly: int | None,
) -> list[dict[str, Any]]:
    """Group 4: Full-database scan for signable Free Agents and Contracts Expiring <= 12 Months
    using 10 position-balanced top-N min-heaps (up to 500 targets across GK, DC, DL, DR, DM,
    MC, AMC, AML, AMR, ST) with resolved nationalities, realistic club wage/reputation tiering,
    and full 52 visible attributes (ZERO raw CA/PA exposed)."""
    import heapq

    start_ts = time.monotonic()
    nation_lookup = _build_nation_lookup(save)

    players_out = _STATE.get("players_out", [])
    squad_medians = _compute_squad_group_medians(players_out)
    club_wages = [int(p.get("wagePw") or 0) for p in players_out if (p.get("wagePw") or 0) > 0]
    max_club_wage = max(club_wages) if club_wages else 2500
    if wage_budget_weekly and wage_budget_weekly > 0:
        wage_ceiling = max(int(wage_budget_weekly * 0.25), int(max_club_wage * 2.0), 1800)
    else:
        wage_ceiling = max(int(max_club_wage * 2.0), 2500)

    club_rep = _STATE.get("club_reputation")
    rep_max = (club_rep + 1800) if isinstance(club_rep, int) and club_rep > 0 else None
    loan_rep_max = (club_rep + 2600) if isinstance(club_rep, int) and club_rep > 0 else None
    loan_rep_min = max(0, club_rep - 800) if isinstance(club_rep, int) and club_rep > 0 else None
    rep_min = max(0, club_rep - 2800) if isinstance(club_rep, int) and club_rep > 0 else None

    # Pre-compute managed club's dominant nationality ONCE before scanning 160k+ players
    club_nation_name: str | None = None
    if players_out:
        nation_counts: dict[str, int] = {}
        for sp in players_out:
            sn = sp.get("nation")
            if isinstance(sn, str) and sn and sn not in ("Unknown", "FM"):
                nation_counts[sn] = nation_counts.get(sn, 0) + 1
        if nation_counts:
            club_nation_name = max(nation_counts.items(), key=lambda kv: kv[1])[0]
    club_is_european = bool(club_nation_name and club_nation_name in _EUROPEAN_NATIONS)

    pos_heaps: dict[str, list[tuple[float, int, dict[str, Any]]]] = {
        slot: [] for slot in ("GK", "DC", "DL", "DR", "DM", "MC", "AMC", "AML", "AMR", "ST")
    }
    loan_counts: dict[str, int] = {
        slot: 0 for slot in ("GK", "DC", "DL", "DR", "DM", "MC", "AMC", "AML", "AMR", "ST")
    }
    max_loans_per_pos = max(4, int(SCOUT_PER_POSITION_CAP * 0.24))
    per_pos_cap = SCOUT_PER_POSITION_CAP
    tie_counter = 0
    evaluated_count = 0

    def _iter_market_candidates() -> Any:
        ctx = getattr(save, "_context", None)
        if ctx is None:
            yield from save.players()
            return
        try:
            from dataclasses import fields as dc_fields
            from fmsave._layouts import ContractLayout, PersonBlockLayout, find_layout
            from fmsave._save import GAME_DB_SECTION
            from fmsave.models.players import Attributes
            from fmsave.readers._common import MISSING_REFERENCE
            from fmsave.readers.player_scan import window_end
            from fmsave.readers.players import _derived_positions, build_player_decoder

            save_info = ctx.info
            clock = save_info.game_date
            if clock is None:
                yield from save.players()
                return
            game_db_schema = save_info.section_schemas.get(GAME_DB_SECTION)
            with ctx.section(GAME_DB_SECTION) as game_db:
                ci = ctx.club_index()
                pr = ctx.player_records()
                np = ctx.name_pools()
                layout = pr.layout
                person_layout = find_layout(
                    PersonBlockLayout, GAME_DB_SECTION, game_db_schema, save_info.build
                ).layout
                contract_layout = find_layout(
                    ContractLayout, GAME_DB_SECTION, game_db_schema, save_info.build
                ).layout
                decoder = build_player_decoder(
                    layout, ci, np, clock, person_layout, contract_layout, save_info.file_name
                )

                # Build exact raw_attribute_bytes offset table dynamically from Attributes fields
                foot_indices = {layout.left_foot_index, layout.right_foot_index}
                attr_byte_idx: dict[str, int] = {}
                byte_pos = 0
                for f in dc_fields(Attributes):
                    while byte_pos in foot_indices:
                        byte_pos += 1
                    attr_byte_idx[f.name] = byte_pos
                    byte_pos += 1

                # Precompute the 6 byte offsets per position group for ultra-fast visible quality check
                slot_key_offsets: dict[str, tuple[int, ...]] = {
                    "GK": tuple(attr_byte_idx[k] for k in ("reflexes", "handling", "aerial_reach", "positioning", "one_on_ones", "command_of_area")),
                    "ST": tuple(attr_byte_idx[k] for k in ("finishing", "off_the_ball", "pace", "composure", "acceleration", "first_touch")),
                    "DC": tuple(attr_byte_idx[k] for k in ("tackling", "marking", "positioning", "jumping_reach", "concentration", "strength")),
                    "FB": tuple(attr_byte_idx[k] for k in ("pace", "stamina", "tackling", "crossing", "positioning", "acceleration")),
                    "AM": tuple(attr_byte_idx[k] for k in ("pace", "dribbling", "off_the_ball", "passing", "first_touch", "technique")),
                    "MC": tuple(attr_byte_idx[k] for k in ("passing", "decisions", "work_rate", "stamina", "first_touch", "vision")),
                }
                pos_codes = layout.position_codes
                pos_code_info: list[tuple[str, str, str, tuple[int, ...]]] = []
                for code in pos_codes:
                    p_up = code.upper()
                    grp = _classify_pos_group_py(code)
                    slot = _classify_exact_pos_slot_py(code)
                    if "GK" in p_up:
                        k_offs = slot_key_offsets["GK"]
                    elif any(k in p_up for k in ("ST", "CF")):
                        k_offs = slot_key_offsets["ST"]
                    elif any(k in p_up for k in ("DC", "CB", "D (C")):
                        k_offs = slot_key_offsets["DC"]
                    elif any(k in p_up for k in ("DL", "DR", "WB", "D (L", "D (R")):
                        k_offs = slot_key_offsets["FB"]
                    elif any(k in p_up for k in ("AML", "AMR", "AMC", "AM (", "ML", "MR")):
                        k_offs = slot_key_offsets["AM"]
                    else:
                        k_offs = slot_key_offsets["MC"]
                    pos_code_info.append((code, grp, slot, k_offs))

                club_team_ids = _STATE.get("club_team_ids") or _resolve_club_team_ids(ci, club_uid)
                team_fields_get = decoder.team_fields.get
                hdr_unpack = decoder.header_layout.struct_object.unpack_from
                hdr_start = decoder.header_layout.start_offset
                team_idx = decoder.header_layout.team_id_index
                cur_rep_idx = decoder.header_layout.current_reputation_index
                home_rep_idx = decoder.header_layout.home_reputation_index
                uid_idx = decoder.header_layout.uid_index
                pindex_idx = decoder.header_layout.pindex_index
                ratings_off = layout.ratings_offset
                ratings_cnt = layout.ratings_count
                attrs_off = layout.attributes_offset
                scale_table = decoder.scale_table
                contract_dec = decoder.contract_decoder
                offsets = pr.record_offsets
                ambiguous = pr.ambiguous_positions
                db_len = len(game_db)
                last_pos = len(offsets) - 1

                for pos, off in enumerate(offsets):
                    if (pos & 2047) == 0 and (time.monotonic() - start_ts) >= SCOUT_BUDGET_SEC:
                        _record_warning(
                            f"recruitment_scan: {SCOUT_BUDGET_SEC:.0f}s budget reached ({pos} players scanned, {evaluated_count} realistic targets evaluated)"
                        )
                        break
                    if pos in ambiguous:
                        continue

                    hv = hdr_unpack(game_db, off + hdr_start)
                    stored_tid = hv[team_idx]
                    if stored_tid in club_team_ids:
                        continue

                    p_rep_fast = hv[cur_rep_idx] or hv[home_rep_idx]
                    if loan_rep_max is not None:
                        if p_rep_fast > loan_rep_max or (rep_min is not None and p_rep_fast < rep_min):
                            continue

                    # Fast raw-byte primary position + visible quality pre-score
                    r_start = off + ratings_off
                    best_r = -1
                    best_i = 0
                    for ri in range(ratings_cnt):
                        rv = game_db[r_start + ri]
                        if rv > best_r:
                            best_r = rv
                            best_i = ri
                    _code, pos_grp, exact_slot, k_offs = pos_code_info[best_i]

                    a_start = off + attrs_off
                    vis_sum = 0
                    for ko in k_offs:
                        v = scale_table[game_db[a_start + ko]]
                        vis_sum += 20 if v > 20 else (1 if v < 1 else v)
                    vis_q = vis_sum / 6.0
                    squad_med = squad_medians.get(pos_grp, 10.5)
                    if vis_q < max(7.5, squad_med - 2.5):
                        continue

                    # Optimistic heap bound check before decoding contract or person block!
                    # Max possible bonuses: age(2.0) + region(2.4) + contract(0.6) = 5.0
                    bucket = pos_heaps[exact_slot]
                    if len(bucket) >= per_pos_cap:
                        max_possible = (vis_q - squad_med) * 2.0 + vis_q + 5.05
                        if max_possible <= bucket[0][0]:
                            continue

                    rec_end = window_end(pr, pos, db_len)
                    is_free_by_team = stored_tid == MISSING_REFERENCE
                    tf = None if is_free_by_team else team_fields_get(stored_tid)
                    p_club_uid = None if tf is None else tf[0]
                    if club_uid is not None and p_club_uid == club_uid:
                        continue

                    # Check contract expiry or U23 loan eligibility BEFORE decoding person/name block
                    if not is_free_by_team and p_club_uid is not None:
                        contract_obj, _on_loan, *_ = contract_dec.decode(
                            game_db,
                            off,
                            rec_end,
                            pos == last_pos,
                            hv[pindex_idx],
                            hv[uid_idx],
                            None,
                            p_club_uid,
                            registration_missing=False,
                            object_end=None,
                        )
                        if contract_obj is not None:
                            c_end = getattr(contract_obj, "end", None)
                            c_months = _months_until(c_end, game_date) if c_end else 999
                            c_wage = _int(getattr(contract_obj, "wage", None), 0) or 0
                            if c_months > 12:
                                # Allow realistic parent-club U23 loan-in candidates if slot loan quota isn't full
                                if (
                                    _on_loan
                                    or loan_counts[exact_slot] >= max_loans_per_pos
                                    or vis_q < max(8.5, squad_med - 0.5)
                                    or c_wage > int(wage_ceiling * 2.2)
                                    or (loan_rep_min is not None and p_rep_fast and p_rep_fast < loan_rep_min)
                                ):
                                    continue
                            else:
                                if rep_max is not None and p_rep_fast > rep_max:
                                    continue
                                if c_months > 0 and c_wage > wage_ceiling:
                                    continue

                    # Candidate survived all fast filters — decode full Player cleanly
                    p_obj, _ = decoder.decode(
                        game_db,
                        off,
                        rec_end,
                        is_last_record=(pos == last_pos),
                        next_record_ambiguous=(pos + 1) in ambiguous,
                        suspension_entries=(),
                    )
                    yield p_obj
                return
        except Exception:
            yield from save.players()

    try:
        p_table = _iter_market_candidates()
        seen = 0
        for p in p_table:
            seen += 1
            if (seen & 1023) == 0 and (time.monotonic() - start_ts) >= SCOUT_BUDGET_SEC:
                _record_warning(
                    f"recruitment_scan: {SCOUT_BUDGET_SEC:.0f}s budget reached ({seen} players scanned, {evaluated_count} realistic targets evaluated)"
                )
                break

            p_club_uid = getattr(p, "club_uid", None)
            if club_uid is not None and p_club_uid == club_uid:
                continue

            age = _int(getattr(p, "age", None))
            if age is None or age < 16 or age > 34:
                continue

            is_unattached = p_club_uid in (None, 0)
            contract = getattr(p, "contract", None)
            contract_end = getattr(contract, "end", None) if contract else None
            contract_months = _int(
                getattr(p, "contract_expiry_months", None),
                _months_until(contract_end, game_date) if contract_end else (0 if is_unattached else 999),
            )
            if contract_months is None:
                contract_months = 0 if is_unattached else 999

            is_free_agent = is_unattached or (contract is None) or (contract_months == 0)
            is_expiring = (not is_free_agent) and (0 < contract_months <= 12)
            is_already_on_loan = bool(getattr(p, "on_loan", False))
            is_loan_candidate = (
                (not is_free_agent)
                and (not is_expiring)
                and (not is_already_on_loan)
                and (17 <= age <= 23)
                and contract_months > 12
            )
            if not (is_free_agent or is_expiring or is_loan_candidate):
                continue

            p_wage = _int(
                getattr(p, "demanded_wage", None)
                or (getattr(contract, "wage", None) if contract else None),
                0,
            ) or 0
            if is_expiring and p_wage > wage_ceiling:
                continue
            if is_loan_candidate and p_wage > int(wage_ceiling * 2.2):
                continue

            p_rep = _int(_first_attr(p, ("reputation", "current_reputation", "home_reputation")), None)
            if p_rep is not None:
                if is_loan_candidate:
                    if (loan_rep_max is not None and p_rep > loan_rep_max) or (
                        loan_rep_min is not None and p_rep < loan_rep_min
                    ):
                        continue
                elif rep_max is not None:
                    if p_rep > rep_max or (rep_min is not None and p_rep < rep_min):
                        continue

            p_name = getattr(p, "name", None)
            if not p_name:
                continue

            attrs = getattr(p, "attributes", None)
            nat_pos = list(getattr(p, "natural_positions", None) or [])
            acc_pos = list(getattr(p, "accomplished_positions", None) or [])
            primary_pos = nat_pos[0] if nat_pos else (acc_pos[0] if acc_pos else "MC")
            pos_grp = _classify_pos_group_py(primary_pos)
            exact_slot = _classify_exact_pos_slot_py(primary_pos)

            if is_loan_candidate and loan_counts[exact_slot] >= max_loans_per_pos:
                continue

            # Fast pre-scoring before full 52-attr allocation
            attr_dict = _extract_52_attributes(p, attrs)
            if pos_grp != "GK" and age >= 30 and attr_dict["pace"] < 10:
                continue

            vis_quality = _score_candidate_visible_quality(primary_pos, attr_dict)
            squad_med = squad_medians.get(pos_grp, 10.5)
            min_vis_q = max(8.5, squad_med - 0.5) if is_loan_candidate else max(7.5, squad_med - 2.5)
            if vis_quality < min_vis_q:
                continue

            # Prime/U28 age weighting: strongly favor 18-27 over 30+ veterans
            if 18 <= age <= 25:
                age_bonus = 2.0
            elif 26 <= age <= 28:
                age_bonus = 1.2
            elif age in (16, 17, 29):
                age_bonus = 0.6
            elif 30 <= age <= 32:
                age_bonus = -1.6
            else:
                age_bonus = -3.2

            resolved_nation = _resolve_player_nationality(p, nation_lookup, default="")
            region_bonus = 0.0
            if club_nation_name and resolved_nation == club_nation_name:
                region_bonus = 2.4
            elif club_is_european and resolved_nation in _EUROPEAN_NATIONS:
                region_bonus = 1.1

            contract_bonus = (
                0.6
                if is_free_agent
                else (0.3 if (is_expiring and contract_months <= 6) else (0.25 if is_loan_candidate else 0.0))
            )
            rank_score = (vis_quality - squad_med) * 2.0 + vis_quality + age_bonus + region_bonus + contract_bonus

            bucket = pos_heaps[exact_slot]
            evaluated_count += 1
            if len(bucket) >= per_pos_cap and rank_score <= bucket[0][0]:
                continue

            pers = getattr(p, "personality", None)
            raw_pos_map = getattr(p, "positions", None) or getattr(p, "position_ratings", None)
            pos_ratings: dict[str, int] = {}
            if raw_pos_map is not None:
                for pos_key in (
                    "gk", "dl", "dc", "dr", "wbl", "dm", "wbr", "ml", "mc", "mr",
                    "aml", "amc", "amr", "st", "GK", "DL", "DC", "DR", "WBL", "DM",
                    "WBR", "ML", "MC", "MR", "AML", "AMC", "AMR", "ST",
                ):
                    pv = (
                        raw_pos_map.get(pos_key)
                        if isinstance(raw_pos_map, dict)
                        else getattr(raw_pos_map, pos_key, None)
                    )
                    if pv is not None:
                        pos_ratings[pos_key.upper()] = _clamp_attr(pv, 1)
            for np_code in nat_pos:
                pos_ratings.setdefault(str(np_code).upper(), 20)
            for ap_code in acc_pos:
                pos_ratings.setdefault(str(ap_code).upper(), 16)

            attr_dict["keyPace"] = attr_dict["pace"]
            attr_dict["keyVision"] = attr_dict["vision"]
            attr_dict["keyDecision"] = attr_dict["decisions"]
            attr_dict["keyStamina"] = attr_dict["stamina"]

            est_loan_wage = int(round(p_wage * 0.35)) if is_loan_candidate and p_wage > 0 else 0
            candidate = {
                "uid": _int(getattr(p, "uid", None), 0) or 0,
                "name": str(p_name),
                "age": age,
                "nationality": resolved_nation,
                "primaryPosition": primary_pos,
                "positionRatings": pos_ratings if pos_ratings else None,
                "currentClub": (
                    "Free Agent"
                    if is_free_agent
                    else (getattr(p, "club_name", None) or ("Parent Club" if is_loan_candidate else "Expiring Contract"))
                ),
                "isFreeAgent": is_free_agent,
                "isLoanCandidate": is_loan_candidate,
                "parentClubWagePw": p_wage if is_loan_candidate else None,
                "contractExpiryMonths": 0 if is_free_agent else int(contract_months),
                "expires": (
                    "Free"
                    if is_free_agent
                    else (
                        f"Loan ({_dmy(contract_end) or f'{contract_months}m parent deal'})"
                        if is_loan_candidate
                        else (_dmy(contract_end) or f"<= {contract_months}m")
                    )
                ),
                "demandedWageEur": 0 if is_free_agent else (est_loan_wage if is_loan_candidate else p_wage),
                "scoutBadges": _extract_reliability_badges(p, pers),
                "traits": _extract_traits(p),
                "attributes": attr_dict,
            }

            tie_counter += 1
            if len(bucket) < per_pos_cap:
                heapq.heappush(bucket, (rank_score, tie_counter, candidate))
                if is_loan_candidate:
                    loan_counts[exact_slot] += 1
            else:
                evicted = heapq.heapreplace(bucket, (rank_score, tie_counter, candidate))
                if evicted[2].get("isLoanCandidate"):
                    loan_counts[exact_slot] = max(0, loan_counts[exact_slot] - 1)
                if is_loan_candidate:
                    loan_counts[exact_slot] += 1
    except Exception as exc:
        _record_warning(f"recruitment_scan: {type(exc).__name__}")

    prime_ranked: list[tuple[float, dict[str, Any]]] = []
    vet_ranked: list[tuple[float, dict[str, Any]]] = []
    for bucket in pos_heaps.values():
        for score, _tie, cand in bucket:
            if (cand.get("age") or 0) >= 30:
                vet_ranked.append((score, cand))
            else:
                prime_ranked.append((score, cand))

    prime_ranked.sort(key=lambda pair: pair[0], reverse=True)
    vet_ranked.sort(key=lambda pair: pair[0], reverse=True)

    max_total = SCOUT_MAX_CANDIDATES
    prime_selected = [cand for _, cand in prime_ranked[:max_total]]
    max_vets_by_cap = int(max_total * 0.15)
    if len(prime_selected) < max_total:
        max_vets_for_actual = int((len(prime_selected) * 0.15) / 0.85)
        vet_slots = min(max_vets_by_cap, max_vets_for_actual, max_total - len(prime_selected))
    else:
        vet_slots = min(max_vets_by_cap, len(vet_ranked))
        prime_selected = [cand for _, cand in prime_ranked[: max_total - vet_slots]]

    vet_selected = [cand for _, cand in vet_ranked[: max(0, vet_slots)]]
    combined = prime_selected + vet_selected
    return combined[:max_total]


def _extract_club_finances_fast(save: Any, club_uid: int | None) -> list[Any] | None:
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
            months, sponsorships, _stats = read_club_finances(
                game_db, ci, (our_span,), clock, layouts, True
            )
            _STATE["prefetched_sponsorships"] = list(sponsorships)
            return list(months)
    except Exception as exc:
        _record_fast_fallback("finances", exc)
        return None


def _extract_club_staff_fast(save: Any, club_uid: int | None) -> list[Any] | None:
    """Club-scoped direct staff reader: reads ONLY our club's staff_lists + team_id-targeted
    contracts & no-contract roles + human manager, decoding ~40 staff instead of 80,000+."""
    ctx = getattr(save, "_context", None)
    if ctx is None or club_uid is None:
        return None
    try:
        from fmsave._save import GAME_DB_SECTION, HUMANS_SECTION
        from fmsave.readers.contracts import CHAIN_RECORD_CLUB_UID, CHAIN_RECORD_HAS_TERMS, build_contract_decoder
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
            _row_roles,
            find_staff_layouts,
            locate_contracted_header,
            locate_human_header,
            locate_listed_header,
            read_staff_lists,
        )
        try:
            from fmsave.readers.staff import _read_job_ratings
        except ImportError:  # fmsave < 0.14.4
            _read_job_ratings = None  # type: ignore[assignment]
        _job_ratings_arity = (
            len(inspect.signature(_read_job_ratings).parameters)
            if _read_job_ratings is not None
            else 0
        )
        try:
            from fmsave.readers.staff import _read_scouting_knowledge
        except ImportError:  # fmsave < 0.18.0
            _read_scouting_knowledge = None  # type: ignore[assignment]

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
            club_team_ids = _STATE.get("club_team_ids") or _resolve_club_team_ids(ci, club_uid)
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
            gap = sel_off - len(tag)
            tid_alt = b"|".join(re.escape(struct.pack("<I", tid)) for tid in sorted(club_team_ids))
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
            contract_fields_end = max(
                layouts.contracts.wage_offset + _UINT32.size,
                layouts.contracts.selector_offset
                + (offer_marker_offset or 0)
                + len(layouts.contracts.tag),
            )

            if gap >= 0:
                contract_pat = re.compile(
                    re.escape(tag) + (b".{%d}" % gap if gap else b"") + b"....(?:" + tid_alt + b")",
                    re.DOTALL,
                )
                for m in contract_pat.finditer(game_db):
                    tag_offset = m.start()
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

            no_contract_roles: dict[tuple[int, int], tuple[int, int, int | None]] = {}
            nc_sel_off = staff_layout.no_contract_selector_offset
            if nc_sel_off is not None:
                lead = staff_layout.no_contract_lead
                nc_gap = nc_sel_off - len(tag) - len(lead)
                if nc_gap >= 0:
                    nc_pat = re.compile(
                        re.escape(tag)
                        + (b".{%d}" % nc_gap if nc_gap else b"")
                        + re.escape(lead)
                        + b"....(?:" + tid_alt + b")",
                        re.DOTALL,
                    )
                    club_by_tid = contract_decoder.club_by_team_id
                    for m in nc_pat.finditer(game_db):
                        tag_offset = m.start()
                        if _in_closed_club(tag_offset):
                            continue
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
            boundaries = sorted(
                {rec_off + player_header_offset for rec_off in pr.record_offsets}
                | set(header_by_person.values())
            )

            if human_person_id is not None:
                human_header = header_by_person[human_person_id]
                next_header = _next_header_after(boundaries, human_header)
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

            row_persons = {person_id for _c_uid, person_id in rows_by_club_and_person}
            objects: dict[int, Any] = {}
            hdr_reader = _header_reader(staff_layout)
            person_object_fields = {f.name for f in _dc_fields(_PersonObject)}
            for person_id in sorted(row_persons):
                header = header_by_person[person_id]
                header_values = _header_values(game_db, header, hdr_reader, staff_layout)
                if header_values is None:
                    continue
                uid, kind = header_values
                is_human_manager = kind == staff_layout.human_kind
                block = None
                if not is_human_manager:
                    block, *_ = _read_ability_block(game_db, header, staff_layout)
                next_header = _next_header_after(boundaries, header)
                closing = _closing_header(
                    game_db, person_id, header, uid, next_header, staff_layout, ambiguous_player_headers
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
                window_start, window_end = _person_block_window(
                    game_db, header, tag_offset, person_boundary, staff_layout
                )
                person = person_decoder.decode(game_db, window_start, window_end)
                if person is None and is_human_manager and human_floor is not None:
                    person = person_decoder.decode(game_db, window_start, window_end, human_floor)
                object_kwargs: dict[str, Any] = {
                    "header": header,
                    "uid": uid,
                    "unique_id": unique_id,
                    "is_human_manager": is_human_manager,
                    "person": person,
                    "block": block,
                }
                # fmsave 0.14.4+ grew `end` (secondary-job bound), `job_ratings`, and (0.18.0) `scouting_knowledge`.
                if "end" in person_object_fields:
                    object_kwargs["end"] = min(
                        closing_offset or len(game_db), next_header or len(game_db)
                    )
                if "job_ratings" in person_object_fields:
                    if is_human_manager or _read_job_ratings is None:
                        object_kwargs["job_ratings"] = None
                    elif _job_ratings_arity >= 5:
                        object_kwargs["job_ratings"] = _read_job_ratings(
                            game_db,
                            header,
                            tag_offset,
                            person_decoder.last_block_start,
                            layouts,
                        )
                    else:
                        object_kwargs["job_ratings"] = _read_job_ratings(
                            game_db,
                            header if tag_offset is None else tag_offset + contract_fields_end,
                            person_decoder.last_block_start,
                            layouts,
                        )
                if "scouting_knowledge" in person_object_fields:
                    object_kwargs["scouting_knowledge"] = (
                        None
                        if block is None or closing_offset is None or person is None or _read_scouting_knowledge is None
                        else _read_scouting_knowledge(
                            game_db,
                            header,
                            closing_offset,
                            block,
                            staff_layout,
                        )
                    )
                objects[person_id] = _PersonObject(**object_kwargs)

            rows_by_club_and_person = {
                k: v for k, v in rows_by_club_and_person.items() if k[1] in objects
            }
            roles = _row_roles(game_db, rows_by_club_and_person, no_contract_roles, layouts)
            # fmsave 0.14.4 needs the game_db, contract decoder and staff layout to read
            # wages, contract ends and secondary jobs; 0.14.3 took four arguments.
            if len(inspect.signature(_build_rows).parameters) >= 7:
                rows = _build_rows(
                    rows_by_club_and_person,
                    objects,
                    ci,
                    roles,
                    game_db,
                    contract_decoder,
                    staff_layout,
                )
            else:
                rows = _build_rows(rows_by_club_and_person, objects, ci, roles)
            return list(rows)
    except Exception as exc:
        _record_fast_fallback("staff", exc)
        return None


def step_3_1_finances() -> str:
    """Step 3/6 (1/4): Finances & 12-month cash runway — uses club-span direct read (~2ms)
    with lazy stream fallback (NEVER global list())."""
    t0 = time.monotonic()
    save = _STATE["save"]
    club_uid = _STATE["club_uid"]
    latest_finance = None
    monthly_finances: list[dict[str, Any]] = []
    wage_budget_weekly = None
    timed_out = False
    warning_msg: str | None = None

    if club_uid is not None and save is not None:
        club_finances: list[Any] = []

        def _scan_finances(stream: Any) -> None:
            nonlocal timed_out
            seen = 0
            for fn in stream:
                seen += 1
                if (seen & 255) == 0 and (time.monotonic() - t0) >= FINANCES_BUDGET_SEC:
                    timed_out = True
                    break
                if getattr(fn, "club_uid", None) != club_uid:
                    continue
                club_finances.append(fn)

        try:
            fast_finances = _extract_club_finances_fast(save, club_uid)
            if fast_finances is not None:
                club_finances = fast_finances
            else:
                primary_iter, fallback_table, used_scoped = _open_table_stream(
                    save,
                    "finances",
                    club_uid=club_uid,
                    try_where_club=True,
                )
                if primary_iter is not None:
                    try:
                        _scan_finances(primary_iter)
                    except Exception:
                        if fallback_table is not None and not timed_out:
                            _scan_finances(fallback_table)
                    else:
                        if (
                            used_scoped
                            and not club_finances
                            and fallback_table is not None
                            and not timed_out
                            and (time.monotonic() - t0) < FINANCES_BUDGET_SEC
                        ):
                            _scan_finances(fallback_table)

            if timed_out:
                warning_msg = f"finances: {FINANCES_BUDGET_SEC:.0f}s budget reached ({len(club_finances)} snapshots; continuing)"
                _STATE["warnings"].append(warning_msg)

            if club_finances:
                club_finances.sort(key=lambda fn: getattr(fn, "month", None) or date(1900, 1, 1))
                last_12 = club_finances[-12:]
                prev_bal = None
                for fn in last_12:
                    bal = _float(getattr(fn, "balance", None), 0.0) or 0.0
                    wage_w = _float(
                        getattr(fn, "wage_payroll_weekly", None)
                        or getattr(fn, "wage_spend", None),
                        0.0,
                    ) or 0.0
                    net_cf = _float(getattr(fn, "net", None), None)
                    if net_cf is None:
                        net_cf = _float(getattr(fn, "net_cashflow", None), None)
                    if net_cf is None:
                        net_cf = (bal - prev_bal) if prev_bal is not None else 0.0
                    prev_bal = bal
                    tot_inc = _float(getattr(fn, "total_income", None), None)
                    tot_exp = _float(getattr(fn, "total_expenditure", None), None)
                    inc_ex_tr = _float(getattr(fn, "income_excluding_transfers", None), None)
                    exp_ex_tr = _float(getattr(fn, "expenditure_excluding_transfers", None), None)
                    net_tr = _float(getattr(fn, "net_transfers", None), None)
                    wage_bill = _float(getattr(fn, "wage_bill", None), None)
                    row: dict[str, Any] = {
                        "month": _iso(getattr(fn, "month", None)) or "Month",
                        "balance": round(bal, 2),
                        "wageSpend": round(wage_w, 2),
                        "netCashflow": round(net_cf, 2),
                    }
                    if tot_inc is not None:
                        row["totalIncome"] = round(tot_inc, 2)
                    if tot_exp is not None:
                        row["totalExpenditure"] = round(tot_exp, 2)
                    if inc_ex_tr is not None:
                        row["incomeExTransfers"] = round(inc_ex_tr, 2)
                    if exp_ex_tr is not None:
                        row["expenditureExTransfers"] = round(exp_ex_tr, 2)
                    if net_tr is not None:
                        row["netTransfers"] = round(net_tr, 2)
                    if wage_bill is not None:
                        row["monthlyWageBill"] = round(wage_bill, 2)
                    monthly_finances.append(row)
                f_last = club_finances[-1]
                wage_budget_weekly = _int(getattr(f_last, "wage_budget_weekly", None))
                latest_finance = {
                    "month": _iso(getattr(f_last, "month", None)),
                    "balance": _int(getattr(f_last, "balance", None)),
                    "wagePayrollWeekly": _int(getattr(f_last, "wage_payroll_weekly", None)),
                    "wageBudgetWeekly": wage_budget_weekly,
                    "transferBudgetRemaining": _int(getattr(f_last, "transfer_budget_remaining", None)),
                }
        except Exception as exc:
            warning_msg = f"finances: {type(exc).__name__}"
            _STATE["warnings"].append(warning_msg)
        finally:
            del club_finances

    _STATE["finances"] = latest_finance
    _STATE["monthly_finances"] = monthly_finances
    _STATE["wage_budget_weekly"] = wage_budget_weekly
    elapsed_ms = _record_step_timing("step_3_1_finances", t0)
    return json.dumps({
        "monthlyFinances": len(monthly_finances),
        "elapsedMs": elapsed_ms,
        "timedOut": timed_out,
        "warning": warning_msg,
    })


def step_3_2_staff() -> str:
    """Step 3/6 (2/4): Club staff — uses club-scoped direct reader (~0.4s) with lazy stream
    fallback and immediate club_uid != target_club_uid skip (zero global list materialization)."""
    t0 = time.monotonic()
    save = _STATE["save"]
    club_uid = _STATE["club_uid"]
    staff_out: list[dict[str, Any]] = []
    timed_out = False
    warning_msg: str | None = None

    if club_uid is not None and save is not None:
        staff_method = "staff" if callable(getattr(save, "staff", None)) else (
            "non_players" if callable(getattr(save, "non_players", None)) else None
        )
        if staff_method is not None:
            club_name = (_STATE.get("meta") or {}).get("clubName", "")
            staff_nation_lookup = _build_nation_lookup(save)

            FM27_STAFF_JOB_CODE_LABELS: dict[int, str] = {
                22: "Set Piece Coach",
                26: "Fitness Coach",
                38: "Chief Doctor",
                44: "Chief Scout",
                46: "Doctor",
                58: "Recruitment Analyst",
                62: "Head Performance Analyst",
                66: "Owner",
                70: "President",
                86: "Loan Manager",
            }
            mgr_uid_target = _STATE.get("manager_staff_uid")
            mgr_name_fallback = str((_STATE.get("meta") or {}).get("managerName") or "").strip() or "Manager"

            def _resolve_staff_role_label(s_obj: Any, is_human_mgr: bool) -> str | None:
                raw_role_obj = getattr(s_obj, "role", None) or getattr(s_obj, "job", None)
                lbl = _label(raw_role_obj)
                if lbl and lbl.lower() not in ("unknown", "none"):
                    if lbl.lower() == "manager" and not is_human_mgr and mgr_uid_target is not None:
                        s_slot = _int(getattr(s_obj, "team_slot", None), None)
                        if s_slot == 1:
                            return "Reserve Manager"
                        if s_slot == 2:
                            return "U21 Manager"
                        if s_slot is not None and s_slot >= 3:
                            return "U18 Manager"
                        return "Reserve / Youth Manager"
                    return lbl
                raw_code = _int(getattr(raw_role_obj, "code", None), None)
                if raw_code is None:
                    raw_code = _int(getattr(raw_role_obj, "raw", None), None)
                if raw_code is None:
                    raw_code = _int(getattr(s_obj, "job_code", None), None)
                if raw_code is None:
                    s_unk = getattr(s_obj, "unknown", None)
                    if hasattr(s_unk, "get"):
                        raw_code = _int(s_unk.get("job_code") or s_unk.get("role_code"), None)
                if raw_code is not None and raw_code in FM27_STAFF_JOB_CODE_LABELS:
                    resolved = FM27_STAFF_JOB_CODE_LABELS[raw_code]
                    if resolved.lower() == "manager" and not is_human_mgr and mgr_uid_target is not None:
                        return "Reserve / Youth Manager"
                    return resolved
                if is_human_mgr:
                    return "Manager"
                return None

            def _append_staff_row(s: Any) -> None:
                s_uid = _int(getattr(s, "uid", None), 0) or 0
                is_human_mgr = mgr_uid_target is not None and s_uid == mgr_uid_target
                s_name = getattr(s, "name", None)
                if not s_name or not str(s_name).strip():
                    if is_human_mgr:
                        # fmsave#41: human manager staff record often has empty name string;
                        # match by managed_club.manager_staff_uid so contract wage & expiry are recovered.
                        s_name = mgr_name_fallback
                    else:
                        return
                s_attrs = getattr(s, "attributes", None)
                if s_attrs is not None and callable(getattr(s_attrs, "to_display_scale", None)):
                    try:
                        scaled_attrs = s_attrs.to_display_scale()
                        if scaled_attrs is not None:
                            s_attrs = scaled_attrs
                    except Exception:
                        pass
                s_wage, s_expires = _staff_contract_fields(s)
                s_def = _clamp_attr(_first_attr(s_attrs, ("defending", "coaching_defending")) if s_attrs else _first_attr(s, ("coaching_defending", "defending")), 10)
                s_att = _clamp_attr(_first_attr(s_attrs, ("attacking", "coaching_attacking")) if s_attrs else _first_attr(s, ("coaching_attacking", "attacking")), 10)
                s_tac = _clamp_attr(_first_attr(s_attrs, ("tactical", "coaching_tactical")) if s_attrs else _first_attr(s, ("coaching_tactical", "tactical")), 10)
                s_jpa = _clamp_attr(_first_attr(s_attrs, ("judging_player_ability", "judging_ability")) if s_attrs else _first_attr(s, ("judging_player_ability", "judging_ability")), 10)
                s_jpp = _clamp_attr(_first_attr(s_attrs, ("judging_player_potential", "judging_potential")) if s_attrs else _first_attr(s, ("judging_player_potential", "judging_potential")), 10)
                staff_out.append({
                    "uid": s_uid,
                    "name": str(s_name).strip(),
                    "role": _resolve_staff_role_label(s, is_human_mgr),
                    "age": _int(getattr(s, "age", None)),
                    "nation": _resolve_player_nationality(s, staff_nation_lookup),
                    "club": club_name,
                    "wagePw": s_wage,
                    "expires": s_expires,
                    "secondaryJob": _resolve_staff_secondary_job(s),
                    "jobRatings": _resolve_staff_job_ratings(s),
                    "scoutingKnowledge": _extract_staff_scouting_knowledge(s, staff_nation_lookup),
                    "coachingDefending": s_def,
                    "coachingAttacking": s_att,
                    "coachingTactical": s_tac,
                    "judgingAbility": s_jpa,
                    "judgingPotential": s_jpp,
                    "attributes": {
                        "attacking": s_att,
                        "defending": s_def,
                        "fitness": _clamp_attr(_first_attr(s_attrs, ("fitness",)) if s_attrs else 10, 10),
                        "goalkeeping": _clamp_attr(_first_attr(s_attrs, ("goalkeeping",)) if s_attrs else 10, 10),
                        "mental": _clamp_attr(_first_attr(s_attrs, ("mental",)) if s_attrs else 10, 10),
                        "possession": _clamp_attr(_first_attr(s_attrs, ("possession",)) if s_attrs else 10, 10),
                        "set_pieces": _clamp_attr(_first_attr(s_attrs, ("set_pieces",)) if s_attrs else 10, 10),
                        "tactical": s_tac,
                        "technical": _clamp_attr(_first_attr(s_attrs, ("technical",)) if s_attrs else 10, 10),
                        "working_with_youngsters": _clamp_attr(_first_attr(s_attrs, ("working_with_youngsters",)) if s_attrs else 10, 10),
                        "adaptability": _clamp_attr(_first_attr(s_attrs, ("adaptability",)) if s_attrs else 10, 10),
                        "authority": _clamp_attr(_first_attr(s_attrs, ("authority",)) if s_attrs else 10, 10),
                        "determination": _clamp_attr(_first_attr(s_attrs, ("determination",)) if s_attrs else 10, 10),
                        "judging_player_ability": s_jpa,
                        "judging_player_potential": s_jpp,
                        "judging_staff_ability": _clamp_attr(_first_attr(s_attrs, ("judging_staff_ability",)) if s_attrs else 10, 10),
                        "man_management": _clamp_attr(_first_attr(s_attrs, ("people_management", "man_management")) if s_attrs else 10, 10),
                        "motivating": _clamp_attr(_first_attr(s_attrs, ("motivating",)) if s_attrs else 10, 10),
                        "negotiating": _clamp_attr(_first_attr(s_attrs, ("negotiating",)) if s_attrs else 10, 10),
                        "physiotherapy": _clamp_attr(_first_attr(s_attrs, ("physiotherapy",)) if s_attrs else 10, 10),
                        "sports_science": _clamp_attr(_first_attr(s_attrs, ("sports_science",)) if s_attrs else 10, 10),
                        "tactical_knowledge": _clamp_attr(_first_attr(s_attrs, ("tactical_knowledge",)) if s_attrs else 10, 10),
                        "analysing_data": _clamp_attr(_first_attr(s_attrs, ("analysing_data",)) if s_attrs else 10, 10),
                    },
                })

            def _scan_staff(stream: Any) -> None:
                nonlocal timed_out
                seen = 0
                for s in stream:
                    seen += 1
                    if (seen & 255) == 0 and (time.monotonic() - t0) >= STAFF_BUDGET_SEC:
                        timed_out = True
                        break
                    # Immediate O(1) club_uid skip — never allocate for non-club staff
                    if getattr(s, "club_uid", None) != club_uid:
                        continue
                    _append_staff_row(s)
                    if len(staff_out) >= 40:
                        break

            try:
                fast_staff = _extract_club_staff_fast(save, club_uid)
                if fast_staff is not None:
                    _scan_staff(fast_staff)
                else:
                    primary_iter, fallback_table, used_scoped = _open_table_stream(
                        save,
                        staff_method,
                        club_uid=club_uid,
                        try_where_club=True,
                    )
                    if primary_iter is not None:
                        try:
                            _scan_staff(primary_iter)
                        except Exception:
                            if fallback_table is not None and not timed_out:
                                _scan_staff(fallback_table)
                        else:
                            if (
                                used_scoped
                                and not staff_out
                                and fallback_table is not None
                                and not timed_out
                                and (time.monotonic() - t0) < STAFF_BUDGET_SEC
                            ):
                                _scan_staff(fallback_table)
                if timed_out:
                    warning_msg = f"staff: {STAFF_BUDGET_SEC:.0f}s budget reached ({len(staff_out)} club staff captured; continuing)"
                    _STATE["warnings"].append(warning_msg)
            except Exception as exc:
                warning_msg = f"staff: {type(exc).__name__}"
                _STATE["warnings"].append(warning_msg)

    _STATE["staff_out"] = staff_out

    # Enrich manager contract from matched staff record (human manager staff UID / name / Manager role)
    gov = _STATE.get("governance")
    if isinstance(gov, dict):
        mgr_uid = _STATE.get("manager_staff_uid")
        mgr_name_lower = str((_STATE.get("meta") or {}).get("managerName") or "").strip().lower()
        matched_mgr = None
        for st in staff_out:
            st_uid = _int(st.get("uid"), None)
            st_name = str(st.get("name") or "").strip().lower()
            st_role = str(st.get("role") or "").strip().lower()
            if mgr_uid is not None and st_uid == mgr_uid:
                matched_mgr = st
                break
            if mgr_name_lower and mgr_name_lower != "manager" and st_name == mgr_name_lower:
                matched_mgr = st
                break
            if matched_mgr is None and st_role in ("manager", "head coach", "first team manager"):
                matched_mgr = st
        if matched_mgr is not None:
            mc = gov.get("managerContract") or {}
            wage_pw = _int(matched_mgr.get("wagePw"), None)
            exp_str = matched_mgr.get("expires")
            has_exp = bool(exp_str and str(exp_str) not in ("N/A", "--", ""))
            exp_months = mc.get("contractExpiryMonths")
            if has_exp and exp_months is None:
                try:
                    parts = str(exp_str).split("/")
                    if len(parts) == 3 and _STATE.get("game_date") is not None:
                        from datetime import date as _dt_date
                        exp_dt = _dt_date(int(parts[2]), int(parts[1]), int(parts[0]))
                        exp_months = _months_until(exp_dt, _STATE.get("game_date"))
                except Exception:
                    pass
            mc["available"] = bool(mc.get("available") or (wage_pw is not None and wage_pw > 0) or has_exp)
            mc["staffUid"] = mc.get("staffUid") or matched_mgr.get("uid")
            if wage_pw is not None and wage_pw > 0:
                mc["wagePw"] = wage_pw
            if has_exp:
                mc["expires"] = str(exp_str)
            if exp_months is not None:
                mc["contractExpiryMonths"] = exp_months
            mc["age"] = matched_mgr.get("age")
            mc["nation"] = matched_mgr.get("nation")
            gov["managerContract"] = mc
            if "staff.manager_contract" not in (gov.get("binaryProbedFields") or []):
                gov.setdefault("binaryProbedFields", []).append("staff.manager_contract")

    elapsed_ms = _record_step_timing("step_3_2_staff", t0)
    return json.dumps({
        "staff": len(staff_out),
        "elapsedMs": elapsed_ms,
        "timedOut": timed_out,
        "warning": warning_msg,
    })


def _extract_club_scoped_capped(
    save: Any,
    club_uid: int | None,
    method_name: str,
    default_val: Any,
    filter_by_club: bool = True,
) -> Any:
    """Time-capped lazy club-scoped ops table reader (6s cap per table, native club_uid filter)."""
    tbl_t0 = time.monotonic()
    primary_iter, fallback_table, used_scoped = _open_table_stream(
        save,
        method_name,
        club_uid=club_uid if filter_by_club else None,
        try_where_club=filter_by_club,
    )
    if primary_iter is None:
        return default_val
    if isinstance(primary_iter, dict):
        return _to_json_safe(primary_iter)
    if not hasattr(primary_iter, "__iter__") or isinstance(primary_iter, (str, bytes)):
        return _to_json_safe(primary_iter)

    items: list[Any] = []
    tbl_timed_out = False

    def _scan(stream: Any) -> None:
        nonlocal tbl_timed_out
        seen = 0
        for row in stream:
            seen += 1
            if (seen & 127) == 0 and (time.monotonic() - tbl_t0) >= CLUB_OPS_TABLE_BUDGET_SEC:
                tbl_timed_out = True
                break
            if seen >= 2000 and not items:
                break
            r_cid = getattr(row, "club_uid", None)
            if filter_by_club and r_cid is not None and club_uid is not None and r_cid != club_uid:
                continue
            items.append(_to_json_safe(row))
            if len(items) >= (1 if isinstance(default_val, dict) and filter_by_club else 25):
                break

    try:
        _scan(primary_iter)
    except Exception:
        if fallback_table is not None and not tbl_timed_out:
            try:
                _scan(fallback_table)
            except Exception:
                return default_val
        else:
            return default_val
    else:
        if (
            used_scoped
            and not items
            and fallback_table is not None
            and not tbl_timed_out
            and (time.monotonic() - tbl_t0) < CLUB_OPS_TABLE_BUDGET_SEC
        ):
            try:
                _scan(fallback_table)
            except Exception:
                pass

    if tbl_timed_out:
        _STATE["warnings"].append(f"{method_name}: {CLUB_OPS_TABLE_BUDGET_SEC:.0f}s budget reached")

    if isinstance(default_val, dict):
        return items[0] if items and isinstance(items[0], dict) else ({"items": items} if items else default_val)
    return items


def _decode_tactic_slot_position(positions_tuple: Any, mask: int = 0) -> str | None:
    """Decode fmsave TacticSlot in_possession_positions / out_of_possession_positions tuple
    (which contains CodedValue[TacticPosition] items) and lateral bitmask
    (0x200000 = Right-centre, 0x100000 = Left-centre) into an FM position code."""
    if not positions_tuple or not isinstance(positions_tuple, (list, tuple)):
        return None
    pos0 = positions_tuple[0]
    enum_obj = getattr(pos0, "label", pos0)
    raw_name = getattr(enum_obj, "name", None) or str(enum_obj or "")
    p_name = raw_name.strip().upper().split(".")[-1].replace(" ", "_")
    is_right = bool(mask & 0x200000)
    is_left = bool(mask & 0x100000)
    side_suffix = "R" if is_right else ("L" if is_left else "")

    if p_name in ("GOALKEEPER", "GK"):
        return "GK"
    if p_name in ("DEFENDER_RIGHT", "DR"):
        return "DR"
    if p_name in ("DEFENDER_LEFT", "DL"):
        return "DL"
    if p_name in ("DEFENDER_CENTRE", "DC"):
        return f"DC{side_suffix}"
    if p_name in ("WING_BACK_RIGHT", "WBR"):
        return "WBR"
    if p_name in ("WING_BACK_LEFT", "WBL"):
        return "WBL"
    if p_name in ("DEFENSIVE_MIDFIELDER", "DM"):
        return f"DM{side_suffix}" if side_suffix else "DM"
    if p_name in ("MIDFIELDER_RIGHT", "MR"):
        return "MR"
    if p_name in ("MIDFIELDER_LEFT", "ML"):
        return "ML"
    if p_name in ("MIDFIELDER_CENTRE", "MC"):
        return f"MC{side_suffix}"
    if p_name in ("ATTACKING_MIDFIELDER_RIGHT", "AMR"):
        return "AMR"
    if p_name in ("ATTACKING_MIDFIELDER_LEFT", "AML"):
        return "AML"
    if p_name in ("ATTACKING_MIDFIELDER_CENTRE", "AMC"):
        return f"AMC{side_suffix}" if side_suffix else "AMC"
    if p_name in ("STRIKER_CENTRE", "STRIKER", "ST", "STC"):
        return f"STC{side_suffix}" if side_suffix else "STC"
    return _label(pos0)


def _derive_formation_from_positions(pos_codes: list[str]) -> str | None:
    """Derive a clean human-readable FM formation string (e.g. '4-3-3 DM Wide', '4-2-3-1 DM AM Wide')
    from the 11 decoded slot position codes."""
    if not pos_codes:
        return None
    d_cnt = 0
    wb_cnt = 0
    dm_cnt = 0
    m_cnt = 0
    am_cnt = 0
    st_cnt = 0
    has_wide_am = False
    for code in pos_codes:
        c = (code or "").upper().strip()
        if not c or c == "GK" or c.startswith("SLOT"):
            continue
        if c in ("DR", "DL", "DC", "DCR", "DCL"):
            d_cnt += 1
        elif c in ("WBR", "WBL"):
            wb_cnt += 1
        elif c in ("DM", "DMR", "DML"):
            dm_cnt += 1
        elif c in ("MC", "MCR", "MCL", "ML", "MR"):
            m_cnt += 1
        elif c in ("AMC", "AMCR", "AMCL", "AML", "AMR"):
            am_cnt += 1
            if c in ("AML", "AMR"):
                has_wide_am = True
        elif c in ("ST", "STC", "STCR", "STCL"):
            st_cnt += 1

    total_outfield = d_cnt + wb_cnt + dm_cnt + m_cnt + am_cnt + st_cnt
    if total_outfield < 8:
        return None

    if d_cnt == 4 and wb_cnt == 0 and dm_cnt == 1 and m_cnt == 2 and am_cnt == 2 and st_cnt == 1 and has_wide_am:
        return "4-3-3 DM Wide"
    if d_cnt == 4 and wb_cnt == 0 and dm_cnt == 2 and m_cnt == 0 and am_cnt == 3 and st_cnt == 1:
        return "4-2-3-1 DM AM Wide" if has_wide_am else "4-2-3-1 DM"
    if d_cnt == 4 and wb_cnt == 0 and dm_cnt == 0 and m_cnt == 2 and am_cnt == 3 and st_cnt == 1:
        return "4-2-3-1 Wide" if has_wide_am else "4-2-3-1"

    lines = [c for c in (d_cnt, wb_cnt, dm_cnt, m_cnt, am_cnt, st_cnt) if c > 0]
    return "-".join(str(c) for c in lines) if lines else None


def step_3_3_tactics_and_mentoring() -> str:
    """Step 3/6: Tactics, matchday selections, set pieces & mentoring — managed-club-only tables
    (always runs in both Fast Sync & Full Sync)."""
    t0 = time.monotonic()
    save = _STATE["save"]
    club_uid = _STATE["club_uid"]
    if save is None:
        elapsed_ms = _record_step_timing("step_3_3_tactics_mentoring", t0)
        return json.dumps({"tactics": 0, "mentoring": 0, "elapsedMs": elapsed_ms})

    player_name_lookup = {int(p["uid"]): str(p["name"]) for p in _STATE.get("players_out", [])}

    # 0. Extract matchday selections (11 starters + substitutes) and set_pieces from tactics_man
    starters_by_zero_idx: dict[int, dict[str, Any]] = {}
    substitutes_list: list[dict[str, Any]] = []
    try:
        sel_fn = getattr(save, "selections", None)
        if callable(sel_fn):
            raw_sel = _safe_call(sel_fn, "selections", default=()) or ()
            raw_starters: dict[int, dict[str, Any]] = {}
            for sel in raw_sel:
                if club_uid is not None and getattr(sel, "club_uid", None) != club_uid:
                    continue
                if getattr(sel, "team_slot", None) not in (None, 0):
                    continue
                s_slot = _int(getattr(sel, "slot", None), None)
                if s_slot is None:
                    continue
                p_uid = _int(getattr(sel, "player_uid", None), None)
                p_name = getattr(sel, "player_name", None) or (
                    player_name_lookup.get(p_uid) if p_uid is not None else None
                )
                is_sub = bool(getattr(sel, "substitute", False))
                entry = {
                    "slot": s_slot,
                    "substitute": is_sub,
                    "playerUid": p_uid,
                    "playerName": p_name,
                }
                if is_sub:
                    substitutes_list.append(entry)
                else:
                    raw_starters[s_slot] = entry
            if raw_starters:
                if 0 in raw_starters:
                    starters_by_zero_idx = dict(raw_starters)
                else:
                    starters_by_zero_idx = {max(0, k - 1): v for k, v in raw_starters.items()}
        if starters_by_zero_idx or substitutes_list:
            _STATE["selections"] = {
                "starters": [starters_by_zero_idx[k] for k in sorted(starters_by_zero_idx)],
                "substitutes": substitutes_list,
            }
    except Exception as exc:
        _STATE["warnings"].append(f"selections: {type(exc).__name__}")

    try:
        sp_fn = getattr(save, "set_pieces", None)
        if callable(sp_fn):
            raw_sp = _safe_call(sp_fn, "set_pieces", default=()) or ()
            named_routines: list[dict[str, Any]] = []
            all_routines: list[dict[str, Any]] = []
            total_sp = 0
            for sp in raw_sp:
                if club_uid is not None and getattr(sp, "club_uid", None) != club_uid:
                    continue
                if getattr(sp, "team_slot", None) not in (None, 0):
                    continue
                total_sp += 1
                r_name = str(getattr(sp, "name", "") or "").strip()
                raw_slot = getattr(sp, "slot", None)
                if raw_slot is None:
                    raw_slot = getattr(sp, "index", None)
                item = {
                    "slot": _int(raw_slot, total_sp - 1),
                    "name": r_name,
                }
                if r_name:
                    named_routines.append(item)
                elif len(all_routines) < 25:
                    all_routines.append(item)
            if total_sp > 0:
                _STATE["set_pieces"] = {
                    "routines": named_routines if named_routines else all_routines,
                    "totalSlots": total_sp,
                }
    except Exception as exc:
        _STATE["warnings"].append(f"set_pieces: {type(exc).__name__}")

    # 1. Club tactics (6s cap, lazy stream, native club_uid filter)
    tactics_out: list[dict[str, Any]] = []
    tac_t0 = time.monotonic()
    tac_timed_out = False

    def _scan_tactics(stream: Any) -> None:
        nonlocal tac_timed_out
        seen = 0
        for t in stream:
            seen += 1
            if (seen & 255) == 0 and (time.monotonic() - tac_t0) >= CLUB_OPS_TABLE_BUDGET_SEC:
                tac_timed_out = True
                break
            if club_uid is None or getattr(t, "club_uid", None) != club_uid:
                continue
            if getattr(t, "team_slot", None) not in (None, 0):
                continue
            def _humanize_tactic_key(raw_key: Any) -> str:
                txt = str(raw_key or "").strip()
                if not txt:
                    return ""
                if txt.isdigit():
                    return f"Instruction #{txt}"
                return " ".join(w.capitalize() for w in txt.replace("-", "_").split("_") if w)

            def _decode_setting_list(raw_list: Any, default_phase: str) -> tuple[list[str], list[dict[str, str]]]:
                labels: list[str] = []
                structured: list[dict[str, str]] = []
                if raw_list is None:
                    return labels, structured
                seq = raw_list.items() if isinstance(raw_list, dict) else (
                    raw_list if isinstance(raw_list, (list, tuple, set)) else []
                )
                for idx_s, entry in enumerate(seq):
                    if len(structured) >= 32:
                        break
                    k_str = ""
                    v_str = ""
                    if isinstance(raw_list, dict):
                        k_raw, v_raw = entry
                        k_str = str(k_raw)
                        v_str = _label(v_raw) or (str(v_raw) if v_raw is not None else "")
                    elif isinstance(entry, (list, tuple)) and len(entry) >= 2:
                        k_str = str(entry[0])
                        v_str = _label(entry[1]) or (str(entry[1]) if entry[1] is not None else "")
                    elif isinstance(entry, (str, int, float, bool)):
                        if isinstance(entry, (int, float, bool)) and not isinstance(entry, str):
                            # Raw numeric/boolean flags without an exposed instruction name are counted
                            # via settingCountIp/settingCountOop; never fabricate "Setting 1" noise.
                            continue
                        k_str = ""
                        v_str = _label(entry) or str(entry)
                    else:
                        k_raw = _first_attr(entry, ("name", "instruction", "key", "setting", "label", "kind", "option", "description", "type"))
                        v_raw = _first_attr(entry, ("value_name", "value_label", "value", "level", "enabled", "state", "amount"))
                        k_str = _label(k_raw) or (str(k_raw) if isinstance(k_raw, str) else "")
                        if isinstance(v_raw, bool):
                            if not v_raw:
                                continue
                            v_str = "Active"
                        else:
                            v_str = _label(v_raw) or (str(v_raw) if isinstance(v_raw, str) else "")
                    human_k = _humanize_tactic_key(k_str) if k_str else ""
                    if not human_k and not v_str:
                        continue
                    if human_k.startswith("Setting ") or human_k.startswith("Instruction #"):
                        continue
                    if v_str.lower() in ("false", "none", "0", "off", "default", "neutral"):
                        continue
                    if v_str and v_str.lower() not in ("true", "active", "1", "on", human_k.lower()):
                        display = f"{human_k}: {v_str}" if human_k else v_str
                    else:
                        display = human_k or v_str
                    if not display or display.isdigit() or display.lower().startswith("setting "):
                        continue
                    if display not in labels:
                        labels.append(display)
                    structured.append({
                        "key": k_str or display,
                        "label": human_k or display,
                        "value": v_str or "Active",
                        "phase": default_phase,
                    })
                return labels, structured

            def _extract_team_instructions(tac_obj: Any, mentality_lbl: str, style_lbl: str) -> dict[str, Any]:
                ip_list: list[str] = []
                tr_list: list[str] = []
                oop_list: list[str] = []
                raw_all: list[dict[str, str]] = []

                named_ip_attrs = (
                    ("passing_directness", "Passing Directness"),
                    ("tempo", "Tempo"),
                    ("attacking_width", "Attacking Width"),
                    ("width", "Width"),
                    ("build_up", "Build-Up"),
                    ("play_out_of_defence", "Play Out Of Defence"),
                    ("creative_freedom", "Creative Freedom"),
                    ("final_third", "Final Third"),
                    ("crossing", "Crossing"),
                    ("dribbling", "Dribbling"),
                    ("focus_play", "Focus Play"),
                )
                named_tr_attrs = (
                    ("counter_press", "Counter-Press"),
                    ("counter_attack", "Counter-Attack"),
                    ("transition_when_possession_lost", "When Possession Lost"),
                    ("transition_when_possession_won", "When Possession Won"),
                    ("gk_distribution", "GK Distribution"),
                    ("goalkeeper_distribution", "GK Distribution"),
                    ("distribution_speed", "Distribution Tempo"),
                )
                named_oop_attrs = (
                    ("defensive_line", "Defensive Line"),
                    ("line_of_engagement", "Line of Engagement"),
                    ("pressing_intensity", "Trigger Press"),
                    ("trigger_press", "Trigger Press"),
                    ("pressing_trap", "Pressing Trap"),
                    ("tackling", "Tackling"),
                    ("marking", "Marking"),
                    ("step_up", "Step Up More"),
                    ("prevent_short_gk_distribution", "Prevent Short GK Distribution"),
                )

                for attr_nm, disp_lbl in named_ip_attrs:
                    val = getattr(tac_obj, attr_nm, None)
                    if val is True:
                        ip_list.append(disp_lbl)
                        raw_all.append({"key": attr_nm, "label": disp_lbl, "value": "On", "phase": "in_possession"})
                    elif val is not None and val is not False:
                        lbl = _label(val)
                        if lbl:
                            ip_list.append(f"{disp_lbl}: {lbl}")
                            raw_all.append({"key": attr_nm, "label": disp_lbl, "value": lbl, "phase": "in_possession"})

                for attr_nm, disp_lbl in named_tr_attrs:
                    val = getattr(tac_obj, attr_nm, None)
                    if val is True:
                        tr_list.append(disp_lbl)
                        raw_all.append({"key": attr_nm, "label": disp_lbl, "value": "On", "phase": "in_transition"})
                    elif val is not None and val is not False:
                        lbl = _label(val)
                        if lbl:
                            tr_list.append(f"{disp_lbl}: {lbl}")
                            raw_all.append({"key": attr_nm, "label": disp_lbl, "value": lbl, "phase": "in_transition"})

                for attr_nm, disp_lbl in named_oop_attrs:
                    val = getattr(tac_obj, attr_nm, None)
                    if val is True:
                        oop_list.append(disp_lbl)
                        raw_all.append({"key": attr_nm, "label": disp_lbl, "value": "On", "phase": "out_of_possession"})
                    elif val is not None and val is not False:
                        lbl = _label(val)
                        if lbl:
                            oop_list.append(f"{disp_lbl}: {lbl}")
                            raw_all.append({"key": attr_nm, "label": disp_lbl, "value": lbl, "phase": "out_of_possession"})

                for attr_nm, phase_nm, target_list in (
                    ("in_possession_instructions", "in_possession", ip_list),
                    ("in_possession_settings", "in_possession", ip_list),
                    ("ip_instructions", "in_possession", ip_list),
                    ("transition_instructions", "in_transition", tr_list),
                    ("in_transition_instructions", "in_transition", tr_list),
                    ("out_of_possession_instructions", "out_of_possession", oop_list),
                    ("out_of_possession_settings", "out_of_possession", oop_list),
                    ("oop_instructions", "out_of_possession", oop_list),
                    ("team_instructions", "general", ip_list),
                    ("instructions", "general", ip_list),
                    ("settings", "general", ip_list),
                ):
                    raw_val = getattr(tac_obj, attr_nm, None)
                    if raw_val:
                        lbls, structs = _decode_setting_list(raw_val, phase_nm)
                        for l_item in lbls:
                            if l_item not in target_list:
                                target_list.append(l_item)
                        raw_all.extend(structs)

                raw_ti_bytes: list[int] = []
                style_code_val: int | None = None
                t_unknown = getattr(tac_obj, "unknown", None)
                if hasattr(t_unknown, "get"):
                    for ti_idx in range(19):
                        b_val = t_unknown.get(f"team_instruction_{ti_idx:02d}")
                        if isinstance(b_val, int):
                            raw_ti_bytes.append(b_val & 0xFF)
                    sc_raw = t_unknown.get("style_code")
                    if isinstance(sc_raw, int):
                        style_code_val = sc_raw

                # Native deterministic FM27 19-byte Team Instructions & FourCC style decoder
                decoded_passing: str | None = _label(getattr(tac_obj, "passing_directness", None))
                decoded_tempo: str | None = _label(getattr(tac_obj, "tempo", None))
                decoded_width: str | None = _label(_first_attr(tac_obj, ("attacking_width", "width")))
                decoded_def_line: str | None = _label(getattr(tac_obj, "defensive_line", None))
                decoded_loe: str | None = _label(getattr(tac_obj, "line_of_engagement", None))
                decoded_press: str | None = _label(_first_attr(tac_obj, ("pressing_intensity", "trigger_press")))
                decoded_mentality: str = mentality_lbl
                decoded_style: str | None = style_lbl or None

                if not decoded_style and isinstance(style_code_val, int) and style_code_val > 0:
                    u32 = style_code_val & 0xFFFFFFFF
                    sc_bytes = (u32 & 0xFF, (u32 >> 8) & 0xFF, (u32 >> 16) & 0xFF, (u32 >> 24) & 0xFF)
                    if all(32 <= c <= 126 for c in sc_bytes):
                        le_tag = "".join(chr(c) for c in sc_bytes).upper()
                        be_tag = "".join(chr(c) for c in reversed(sc_bytes)).upper()
                        _fourcc_styles = {
                            "GEGE": "Gegenpress",
                            "CONT": "Control Possession",
                            "TIKI": "Tiki-Taka",
                            "VERT": "Vertical Tiki-Taka",
                            "FLUI": "Fluid Counter-Attack",
                            "DIRE": "Direct Counter-Attack",
                            "WING": "Wing Play",
                            "ROUT": "Route One",
                            "CATE": "Catenaccio",
                            "PARK": "Park The Bus",
                            "CUST": "Custom",
                            "NULL": "Custom",
                        }
                        decoded_style = _fourcc_styles.get(be_tag) or _fourcc_styles.get(le_tag)

                if len(raw_ti_bytes) > 2:
                    _ment_map = {
                        1: "Very Defensive",
                        2: "Defensive",
                        3: "Cautious",
                        4: "Balanced",
                        5: "Positive",
                        6: "Attacking",
                        7: "Very Attacking",
                    }
                    if not decoded_mentality or decoded_mentality == "Balanced":
                        decoded_mentality = _ment_map.get(raw_ti_bytes[2], decoded_mentality or "Balanced")

                def _push_unique(target: list[str], item: str | None) -> None:
                    if item and item not in target:
                        target.append(item)

                if len(raw_ti_bytes) >= 17:
                    b6, b7, b8, b9, b10, b11, b12, b13, b14, b15, b16 = raw_ti_bytes[6:17]
                    # In Possession
                    p_code = b6 & 0x1E
                    p_lbl = {0x10: "Much Shorter Passing", 0x08: "Shorter Passing", 0x04: "More Direct Passing", 0x02: "Much More Direct Passing"}.get(p_code)
                    if p_lbl:
                        decoded_passing = decoded_passing or p_lbl
                        _push_unique(ip_list, p_lbl)
                    _push_unique(ip_list, {0x20: "Pass Into Space", 0x40: "Pass To Feet"}.get(b6 & 0x60))
                    _push_unique(ip_list, {0x0100: "Bypass Press", 0x0080: "Play Through Press"}.get((b6 & 0x80) | ((b7 & 0x01) << 8)))
                    _push_unique(ip_list, {0x40: "Dribble Less", 0x20: "Run At Defence"}.get(b7 & 0x60))
                    _push_unique(ip_list, {0x04: "Floated Crosses", 0x10: "Low Crosses", 0x08: "Whipped Crosses"}.get(b7 & 0x1C))
                    _push_unique(ip_list, {0x0200: "Hit Early Crosses", 0x0002: "Work Ball Into Box"}.get(((b7 & 0x02) << 8) | (b8 & 0x02)))
                    _push_unique(ip_list, {0x0100: "Discourage Long Shots", 0x0080: "Shoot On Sight"}.get((b7 & 0x80) | ((b8 & 0x01) << 8)))
                    if (b8 & 0x04) == 0x04:
                        _push_unique(ip_list, "Play For Set Pieces")
                    _push_unique(ip_list, {0x0100: "Focus Play Down Both Flanks", 0x0020: "Focus Play Down Left", 0x0080: "Focus Play Through Middle", 0x0040: "Focus Play Down Right"}.get((b8 & 0xE0) | ((b9 & 0x01) << 8)))
                    _push_unique(ip_list, {0x10: "Overlap Both Flanks", 0x20: "Overlap Left", 0x40: "Overlap Right"}.get(b9 & 0x70))
                    t_lbl = {0x0200: "Much Lower Tempo", 0x0100: "Lower Tempo", 0x0080: "Higher Tempo", 0x0040: "Much Higher Tempo"}.get((b11 & 0xC0) | ((b12 & 0x03) << 8))
                    if t_lbl:
                        decoded_tempo = decoded_tempo or t_lbl
                        _push_unique(ip_list, t_lbl)
                    w_lbl = "Narrower" if (b12 & 0xFC) == 0x50 else {0x20: "Much Narrower", 0x80: "Narrower", 0x08: "Wider", 0x04: "Much Wider"}.get(b12 & 0xAC)
                    if w_lbl:
                        decoded_width = decoded_width or w_lbl
                        _push_unique(ip_list, f"Width: {w_lbl}")
                    _push_unique(ip_list, {0x40: "Be More Expressive", 0x10: "Be More Disciplined"}.get(b12 & 0x50))
                    _push_unique(ip_list, {0x80: "Waste Time Less Often", 0x40: "Waste Time More Often"}.get(b15 & 0xC0))
                    # In Transition
                    if b8 == 0x01:
                        _push_unique(tr_list, "Counter-Attack")
                    else:
                        _push_unique(tr_list, {0x08: "Counter-Attack", 0x10: "Hold Shape"}.get(b8 & 0x18))
                    _push_unique(tr_list, {0x40: "Counter-Press", 0x80: "Regroup"}.get(b14 & 0xC0))
                    _push_unique(tr_list, {0x0008: "Distribute to Centre-Backs", 0x0010: "Distribute to Full-Backs", 0x0020: "Distribute to Flanks", 0x0080: "Distribute to Playmaker", 0x0100: "Distribute to Target Forward"}.get((b10 & 0xB8) | ((b11 & 0x01) << 8)))
                    _push_unique(tr_list, {0x04: "Distribute Quickly", 0x08: "Slow Pace Down"}.get(b11 & 0x0C))
                    _push_unique(tr_list, {0x10: "Short Goal Kicks", 0x20: "Long Goal Kicks"}.get(b11 & 0x30))
                    # Out of Possession
                    loe_lbl = {0x20: "High Press", 0x40: "Mid Block", 0x80: "Low Block"}.get(b13 & 0xE0)
                    if loe_lbl:
                        decoded_loe = decoded_loe or loe_lbl
                        _push_unique(oop_list, loe_lbl)
                    dl_lbl = {0x01: "Much Higher Defensive Line", 0x02: "Higher Defensive Line", 0x04: "Lower Defensive Line", 0x08: "Much Lower Defensive Line"}.get(b13 & 0x0F)
                    if dl_lbl:
                        decoded_def_line = decoded_def_line or dl_lbl
                        _push_unique(oop_list, dl_lbl)
                    pr_lbl = {0x10: "Trigger Press Much Less Often", 0x08: "Trigger Press Less Often", 0x04: "Trigger Press More Often", 0x02: "Trigger Press Much More Often"}.get(b14 & 0x1E)
                    if pr_lbl:
                        decoded_press = decoded_press or pr_lbl
                        _push_unique(oop_list, pr_lbl)
                    if (b14 & 0x20) == 0x20:
                        _push_unique(oop_list, "Prevent Short GK Distribution")
                    _push_unique(oop_list, {0x20: "Drop Off More", 0x10: "Step Up More"}.get(b15 & 0x30))
                    _push_unique(oop_list, {0x01: "Get Stuck In", 0x02: "Stay On Feet"}.get(b15 & 0x03))
                    _push_unique(oop_list, {0x08: "Invite Crosses", 0x04: "Stop Crosses"}.get(b16 & 0x0C))
                    _push_unique(oop_list, {0x01: "Trap Inside", 0x02: "Trap Outside"}.get(b16 & 0x03))

                return {
                    "inPossession": ip_list[:24],
                    "inTransition": tr_list[:16],
                    "outOfPossession": oop_list[:24],
                    "mentality": decoded_mentality,
                    "styleName": decoded_style,
                    "passingDirectness": decoded_passing,
                    "tempo": decoded_tempo,
                    "width": decoded_width,
                    "defensiveLine": decoded_def_line,
                    "lineOfEngagement": decoded_loe,
                    "pressingIntensity": decoded_press,
                    "rawSettings": raw_all[:48],
                    "rawTeamInstructionBytes": raw_ti_bytes,
                    "styleCode": style_code_val,
                }

            # (native role decoder + role tables live at module scope for tests)

            def _extract_setting_units_raw(raw_units: Any) -> list[dict[str, Any]]:
                out_units: list[dict[str, Any]] = []
                if not isinstance(raw_units, (list, tuple)):
                    return out_units
                for u_idx, u in enumerate(raw_units[:24]):
                    hb = getattr(u, "head_byte", None)
                    fb = getattr(u, "first_bits", None)
                    sl_w = getattr(u, "second_bits_low", None)
                    sm_w = getattr(u, "second_bits_middle", None)
                    sh_w = getattr(u, "second_bits_high", None)
                    if all(isinstance(x, int) for x in (hb, fb, sl_w, sm_w, sh_w)):
                        sig = f"{hb:02x}.{fb:x}.{sl_w:x}.{sm_w:x}.{sh_w:x}"
                        out_units.append({
                            "index": u_idx,
                            "headHex": f"0x{hb:02x}",
                            "firstBits": fb,
                            "secondLow": sl_w,
                            "secondMid": sm_w,
                            "secondHigh": sh_w,
                            "signature": sig,
                        })
                return out_units

            def _build_role_core_signature(role_bits_val: Any, trail_bits_val: Any) -> str | None:
                parts: list[str] = []
                if isinstance(role_bits_val, int):
                    parts.append(f"r:{role_bits_val:x}")
                if isinstance(trail_bits_val, int):
                    parts.append(f"t:{trail_bits_val:x}")
                return "|".join(parts) if parts else None

            def _setting_units_fingerprint(role_bits_val: Any, trail_bits_val: Any, raw_units: Any) -> str | None:
                parts: list[str] = []
                if isinstance(role_bits_val, int):
                    parts.append(f"r:{role_bits_val:x}")
                if isinstance(trail_bits_val, int):
                    parts.append(f"t:{trail_bits_val:x}")
                unit_sigs: list[str] = []
                if isinstance(raw_units, (list, tuple)):
                    for u in raw_units:
                        hb = getattr(u, "head_byte", None)
                        fb = getattr(u, "first_bits", None)
                        sl_w = getattr(u, "second_bits_low", None)
                        sm_w = getattr(u, "second_bits_middle", None)
                        sh_w = getattr(u, "second_bits_high", None)
                        if all(isinstance(x, int) for x in (hb, fb, sl_w, sm_w, sh_w)):
                            unit_sigs.append(f"{hb:02x}.{fb:x}.{sl_w:x}.{sm_w:x}.{sh_w:x}")
                if not parts and not unit_sigs:
                    return None
                unit_sigs.sort()
                joined = "|".join(parts + unit_sigs)
                # Compact deterministic 32-bit FNV-1a hex fingerprint (matches across saves & slots)
                h = 0x811C9DC5
                for ch in joined.encode("utf-8"):
                    h = ((h ^ ch) * 0x01000193) & 0xFFFFFFFF
                return f"{h:08x}-{len(unit_sigs)}u"

            ip_form = _label(_first_attr(t, ("in_possession_formation", "ip_formation", "formation", "formation_name"))) or None
            oop_form = _label(_first_attr(t, ("out_of_possession_formation", "oop_formation"))) or None
            raw_slots = _first_attr(t, ("slots", "positions", "lineup", "players", "roles"))
            slots_out = []
            ip_pos_codes: list[str] = []
            oop_pos_codes: list[str] = []
            if isinstance(raw_slots, (list, tuple)):
                slot_seq = list(raw_slots[:11])
                # fmsave#119: out_of_possession_position_index may live on sl OR sl.unknown and forms a 0..10 permutation
                raw_oop_indices: list[int | None] = []
                for sl_item in slot_seq:
                    idx_val = _int(getattr(sl_item, "out_of_possession_position_index", None), None)
                    if idx_val is None:
                        sl_u = getattr(sl_item, "unknown", None)
                        if hasattr(sl_u, "get"):
                            idx_val = _int(sl_u.get("out_of_possession_position_index"), None)
                    raw_oop_indices.append(idx_val)
                valid_oop_perm = (
                    len(slot_seq) == 11
                    and all(isinstance(v, int) and 0 <= v < 11 for v in raw_oop_indices)
                    and len(set(raw_oop_indices)) == 11
                )

                for s_idx, sl in enumerate(slot_seq):
                    explicit_pos = _label(_first_attr(sl, ("position", "slot_position", "pos")))
                    decoded_ip_pos = _decode_tactic_slot_position(
                        getattr(sl, "in_possession_positions", None),
                        _int(getattr(sl, "in_possession_mask", 0), 0) or 0,
                    )
                    sl_pos = explicit_pos or decoded_ip_pos or f"Slot {s_idx + 1}"
                    ip_pos_codes.append(sl_pos)

                    oop_idx = raw_oop_indices[s_idx] if valid_oop_perm else (
                        raw_oop_indices[s_idx]
                        if raw_oop_indices[s_idx] is not None and 0 <= raw_oop_indices[s_idx] < len(slot_seq)
                        else s_idx
                    )
                    oop_ref = (
                        slot_seq[oop_idx]
                        if oop_idx is not None and 0 <= oop_idx < len(slot_seq)
                        else sl
                    )
                    sl_oop_pos = (
                        _decode_tactic_slot_position(
                            getattr(oop_ref, "out_of_possession_positions", None),
                            _int(getattr(oop_ref, "out_of_possession_mask", 0), 0) or 0,
                        )
                        or sl_pos
                    )
                    oop_pos_codes.append(sl_oop_pos)

                    starter_sel = starters_by_zero_idx.get(s_idx) or {}
                    sl_puid = _int(_first_attr(sl, ("player_uid", "person_uid")), None)
                    if sl_puid is None:
                        sl_puid = starter_sel.get("playerUid")
                    sl_pname = (
                        getattr(sl, "player_name", None)
                        or starter_sel.get("playerName")
                        or (player_name_lookup.get(sl_puid) if sl_puid is not None else None)
                    )
                    ip_settings = _first_attr(sl, ("in_possession_settings", "in_possession_instructions", "ip_instructions"))
                    oop_settings = _first_attr(oop_ref, ("out_of_possession_settings", "out_of_possession_instructions", "oop_instructions"))
                    ip_pi_labels, ip_pi_raw = _decode_setting_list(ip_settings, "in_possession")
                    oop_pi_labels, oop_pi_raw = _decode_setting_list(oop_settings, "out_of_possession")

                    sl_unk = getattr(sl, "unknown", None)
                    oop_unk = getattr(oop_ref, "unknown", None)
                    ip_rb = sl_unk.get("in_possession_role_bits") if hasattr(sl_unk, "get") else None
                    ip_tb = sl_unk.get("in_possession_trail_bits") if hasattr(sl_unk, "get") else None
                    oop_rb = oop_unk.get("out_of_possession_role_bits") if hasattr(oop_unk, "get") else None
                    oop_tb = oop_unk.get("out_of_possession_trail_bits") if hasattr(oop_unk, "get") else None
                    ip_fp = _setting_units_fingerprint(ip_rb, ip_tb, ip_settings)
                    oop_fp = _setting_units_fingerprint(oop_rb, oop_tb, oop_settings)
                    ip_core_sig = _build_role_core_signature(ip_rb, ip_tb)
                    oop_core_sig = _build_role_core_signature(oop_rb, oop_tb)
                    ip_units_raw = _extract_setting_units_raw(ip_settings)
                    oop_units_raw = _extract_setting_units_raw(oop_settings)

                    # Native-first: fmsave 0.14.4+ now ships its own role labels, but the Hub
                    # names roles from the verified bit tables so UI and Analyst keep the exact
                    # role names they showed on 0.14.3. Upstream's label rides along for visibility.
                    upstream_ip = _label(_first_attr(sl, ("in_possession_role", "ip_role", "role", "role_name")))
                    upstream_oop = _label(_first_attr(oop_ref, ("out_of_possession_role", "oop_role")))
                    sl_ip, sl_oop, role_label_source = _resolve_tactic_slot_roles(
                        _decode_fm27_native_role("ip", ip_units_raw, ip_tb),
                        _decode_fm27_native_role("oop", oop_units_raw, oop_tb),
                        upstream_ip,
                        upstream_oop,
                    )

                    slots_out.append({
                        "slotIndex": s_idx,
                        "position": sl_pos,
                        "outOfPossessionPosition": sl_oop_pos,
                        "outOfPossessionPositionIndex": oop_idx,
                        "inPossessionRole": sl_ip,
                        "outOfPossessionRole": sl_oop,
                        "upstreamInPossessionRole": upstream_ip,
                        "upstreamOutOfPossessionRole": upstream_oop,
                        "roleLabelSource": role_label_source,
                        "ipRoleBits": f"0x{ip_rb:x}" if isinstance(ip_rb, int) else None,
                        "oopRoleBits": f"0x{oop_rb:x}" if isinstance(oop_rb, int) else None,
                        "ipTrailBits": f"0x{ip_tb:x}" if isinstance(ip_tb, int) else None,
                        "oopTrailBits": f"0x{oop_tb:x}" if isinstance(oop_tb, int) else None,
                        "ipRoleCoreSignature": ip_core_sig,
                        "oopRoleCoreSignature": oop_core_sig,
                        "ipBinaryFingerprint": ip_fp,
                        "oopBinaryFingerprint": oop_fp,
                        "ipSettingUnits": ip_units_raw,
                        "oopSettingUnits": oop_units_raw,
                        "playerUid": sl_puid,
                        "playerName": sl_pname,
                        "settingCountIp": len(ip_settings) if isinstance(ip_settings, (list, tuple, dict)) else len(ip_pi_raw),
                        "settingCountOop": len(oop_settings) if isinstance(oop_settings, (list, tuple, dict)) else len(oop_pi_raw),
                        "inPossessionInstructions": ip_pi_labels,
                        "outOfPossessionInstructions": oop_pi_labels,
                        "rawIpSettings": ip_pi_raw,
                        "rawOopSettings": oop_pi_raw,
                    })
            if ip_form is None:
                ip_form = _derive_formation_from_positions(ip_pos_codes)
            if oop_form is None:
                oop_form = _derive_formation_from_positions(oop_pos_codes)
            mentality_lbl = _label(getattr(t, "mentality", None)) or "Balanced"
            style_lbl = getattr(t, "style_name", "") or ""
            team_instr = _extract_team_instructions(t, mentality_lbl, style_lbl)
            final_style = style_lbl or team_instr.get("styleName") or ""
            final_mentality = team_instr.get("mentality") or mentality_lbl
            tactics_out.append({
                "index": int(getattr(t, "index", len(tactics_out))),
                "name": getattr(t, "name", None) or f"Tactic {len(tactics_out) + 1}",
                "styleName": final_style,
                "mentality": final_mentality,
                "inPossessionFormation": ip_form,
                "outOfPossessionFormation": oop_form,
                "isActive": len(tactics_out) == 0,
                "teamInstructions": team_instr,
                "slots": slots_out,
            })
            if len(tactics_out) >= 3:
                break

    try:
        tac_iter, tac_fb, tac_scoped = _open_table_stream(
            save, "tactics", club_uid=club_uid, try_where_club=True
        )
        if tac_iter is not None:
            try:
                _scan_tactics(tac_iter)
            except Exception:
                if tac_fb is not None and not tac_timed_out:
                    _scan_tactics(tac_fb)
            else:
                if (
                    tac_scoped
                    and not tactics_out
                    and tac_fb is not None
                    and not tac_timed_out
                    and (time.monotonic() - tac_t0) < CLUB_OPS_TABLE_BUDGET_SEC
                ):
                    _scan_tactics(tac_fb)
        if tac_timed_out:
            _STATE["warnings"].append(f"tactics: {CLUB_OPS_TABLE_BUDGET_SEC:.0f}s budget reached")
    except Exception as exc:
        _STATE["warnings"].append(f"tactics: {type(exc).__name__}")

    # 2. Mentoring groups (6s cap, lazy stream, native club_uid filter)
    mentoring_out: list[dict[str, Any]] = []
    mg_t0 = time.monotonic()
    mg_timed_out = False

    def _scan_mentoring(stream: Any) -> None:
        nonlocal mg_timed_out
        seen = 0
        for mg in stream:
            seen += 1
            if (seen & 255) == 0 and (time.monotonic() - mg_t0) >= CLUB_OPS_TABLE_BUDGET_SEC:
                mg_timed_out = True
                break
            if club_uid is None or getattr(mg, "club_uid", None) != club_uid:
                continue
            if getattr(mg, "team_slot", None) not in (None, 0):
                continue
            members = [m for m in (getattr(mg, "member_names", None) or []) if m]
            if members:
                mentoring_out.append({
                    "groupNumber": int(getattr(mg, "group_number", len(mentoring_out) + 1)),
                    "label": getattr(mg, "label", None) or f"Group {len(mentoring_out) + 1}",
                    "members": members,
                })
                if len(mentoring_out) >= 5:
                    break

    try:
        mg_iter, mg_fb, mg_scoped = _open_table_stream(
            save, "mentoring", club_uid=club_uid, try_where_club=True
        )
        if mg_iter is not None:
            try:
                _scan_mentoring(mg_iter)
            except Exception:
                if mg_fb is not None and not mg_timed_out:
                    _scan_mentoring(mg_fb)
            else:
                if (
                    mg_scoped
                    and not mentoring_out
                    and mg_fb is not None
                    and not mg_timed_out
                    and (time.monotonic() - mg_t0) < CLUB_OPS_TABLE_BUDGET_SEC
                ):
                    _scan_mentoring(mg_fb)
        if mg_timed_out:
            _STATE["warnings"].append(f"mentoring: {CLUB_OPS_TABLE_BUDGET_SEC:.0f}s budget reached")
    except Exception as exc:
        _STATE["warnings"].append(f"mentoring: {type(exc).__name__}")

    _STATE["tactics"] = tactics_out[:3]
    _STATE["mentoring"] = mentoring_out[:5]

    # 3. Bounded Deep .fm Binary Forensics Scan (section inventory, anchored governance probes,
    #    human manager contract recovery, and binary promise candidates — strictly <= 1.5s, ZERO CA/PA).
    try:
        _run_binary_forensics_scan(save, player_name_lookup)
    except Exception as exc:
        _STATE["warnings"].append(f"binary_forensics: {type(exc).__name__}")

    del player_name_lookup
    elapsed_ms = _record_step_timing("step_3_3_tactics_mentoring", t0)
    return json.dumps({
        "tactics": len(_STATE["tactics"]),
        "mentoring": len(_STATE["mentoring"]),
        "elapsedMs": elapsed_ms,
    })


def _run_binary_forensics_scan(save: Any, player_name_lookup: dict[int, str]) -> None:
    """Bounded forensic scan of .fm archive sections (humans, save_game_summary, and any
    governance/board/vision/promise sections) to unlock manager contracts, anchored
    governance probe windows for diff-calibration, and binary promise candidates."""
    t_start = time.monotonic()
    budget_sec = 1.5
    ctx = getattr(save, "_context", None)
    meta = _STATE.get("meta") or {}
    fm_build = str(meta.get("build") or "unknown")
    fmsave_ver = str(meta.get("fmsaveVersion") or getattr(fmsave, "__version__", "unknown"))

    sections_out: list[dict[str, Any]] = []
    gov_probes_out: list[dict[str, Any]] = []
    promise_candidates_out: list[dict[str, Any]] = []
    mgr_contract_probes_out: list[dict[str, Any]] = []

    if ctx is None:
        _STATE["binary_forensics"] = {
            "fmBuild": fm_build,
            "fmsaveVersion": fmsave_ver,
            "sections": [],
            "governanceProbes": [],
            "promiseCandidates": [],
            "managerContractProbes": [],
            "scanMs": 0,
        }
        return

    try:
        from fmsave._scan import decode_date as _fm_decode_date
    except Exception:
        _fm_decode_date = None

    info = getattr(ctx, "info", None)
    section_schemas = getattr(info, "section_schemas", None) or {}
    game_date = _STATE.get("game_date")
    club_uid = _STATE.get("club_uid")
    club_unique_id = _STATE.get("club_unique_id")
    first_team_id = _STATE.get("first_team_id")
    manager_name = str(meta.get("managerName") or "").strip()
    manager_staff_uid = _STATE.get("manager_staff_uid")
    squad_uids = set(_STATE.get("squad_uids") or ())

    # 1. Section Schema Inventory
    interesting_section_names: list[str] = []
    for sec_name, sec_schema in section_schemas.items():
        sec_str = str(sec_name)
        sec_schema_int = int(sec_schema) if isinstance(sec_schema, int) else None
        sections_out.append({
            "name": sec_str,
            "schema": sec_schema_int,
            "sizeBytes": None,
        })
        low = sec_str.lower()
        if sec_str in ("humans", "save_game_summary") or any(
            kw in low
            for kw in (
                "board",
                "vision",
                "promise",
                "confidence",
                "human",
                "expect",
                "supporter",
                "contract",
                "club_culture",
                "governance",
            )
        ):
            if sec_str != "game_db":
                interesting_section_names.append(sec_str)

    sections_out.sort(key=lambda x: x["name"])
    sec_entry_by_name = {s["name"]: s for s in sections_out}

    def _capture_probe_window(
        sec_name: str,
        buf: bytes,
        anchor_label: str,
        anchor_offset: int,
        before_bytes: int = 32,
        after_bytes: int = 96,
    ) -> dict[str, Any]:
        win_start = max(0, anchor_offset - before_bytes)
        win_end = min(len(buf), anchor_offset + after_bytes)
        chunk = bytes(buf[win_start:win_end])
        cand_dates: list[dict[str, Any]] = []
        cand_uids: list[dict[str, Any]] = []
        if _fm_decode_date is not None and len(chunk) >= 4:
            for rel in range(0, len(chunk) - 3, 2):
                try:
                    dt = _fm_decode_date(chunk, rel)
                except Exception:
                    dt = None
                if dt is not None and 2020 <= dt.year <= 2055:
                    dmy = _dmy(dt)
                    if dmy:
                        cand_dates.append({"relOffset": rel, "dmy": dmy})
                        if len(cand_dates) >= 8:
                            break
        if len(chunk) >= 4:
            known_uid_labels: dict[int, str] = {}
            if isinstance(club_uid, int) and club_uid > 0:
                known_uid_labels[club_uid] = "club_uid"
            if isinstance(club_unique_id, int) and club_unique_id > 0:
                known_uid_labels[club_unique_id] = "club_unique_id"
            if isinstance(first_team_id, int) and first_team_id > 0:
                known_uid_labels[first_team_id] = "first_team_id"
            if isinstance(manager_staff_uid, int) and manager_staff_uid > 0:
                known_uid_labels[manager_staff_uid] = "manager_staff_uid"
            for rel in range(0, len(chunk) - 3):
                val = struct.unpack_from("<I", chunk, rel)[0]
                if val in known_uid_labels:
                    cand_uids.append({
                        "relOffset": rel,
                        "uid": val,
                        "label": known_uid_labels[val],
                    })
                elif val in squad_uids:
                    cand_uids.append({
                        "relOffset": rel,
                        "uid": val,
                        "label": player_name_lookup.get(val, f"Player #{val}"),
                    })
                if len(cand_uids) >= 8:
                    break

        return {
            "id": f"{sec_name}:{anchor_label}@{anchor_offset}",
            "section": sec_name,
            "anchorLabel": anchor_label,
            "anchorOffset": anchor_offset,
            "windowStart": win_start,
            "bytesHex": chunk.hex(),
            "u8Values": list(chunk),
            "candidateDates": cand_dates,
            "candidateUidHits": cand_uids,
        }

    # 2. Check already-extracted staff list for human manager contract first
    mgr_lower = manager_name.lower()
    for st in _STATE.get("staff_out") or []:
        st_name = str(st.get("name") or "").strip().lower()
        st_uid = _int(st.get("uid"), None)
        if (manager_staff_uid is not None and st_uid == manager_staff_uid) or (
            mgr_lower and mgr_lower != "manager" and st_name == mgr_lower
        ):
            w_pw = _int(st.get("wagePw"), None)
            exp_dmy = st.get("expires") if st.get("expires") not in (None, "", "N/A", "--") else None
            if w_pw or exp_dmy:
                mgr_contract_probes_out.append({
                    "source": "staff_table_match",
                    "wagePw": w_pw,
                    "expiresDmy": exp_dmy,
                    "contractExpiryMonths": _int(st.get("contractExpiryMonths"), None),
                    "staffUid": st_uid,
                    "confidence": "high",
                })
                break

    # 3. Scan humans and governance-related non-game_db sections
    gov_state = _STATE.get("governance") or {}
    probed_fields = list(gov_state.get("binaryProbedFields") or [])
    seen_probe_labels: set[str] = set()
    seen_promise_keys: set[str] = set()

    for sec_name in interesting_section_names[:8]:
        if (time.monotonic() - t_start) >= budget_sec:
            break
        try:
            with ctx.section(sec_name) as raw_buf:
                buf_len = len(raw_buf)
                if sec_name in sec_entry_by_name:
                    sec_entry_by_name[sec_name]["sizeBytes"] = buf_len
                # Skip unexpectedly huge sections (> 24 MB) to protect mobile RAM & latency
                if buf_len <= 0 or buf_len > 24 * 1024 * 1024:
                    continue
                buf_bytes = bytes(raw_buf)
        except Exception:
            continue

        # Define high-signal anchors inside this section
        anchor_needles: list[tuple[str, bytes]] = []
        if manager_name and manager_name.lower() != "manager" and len(manager_name) >= 3:
            anchor_needles.append(("manager_name_utf16", manager_name.encode("utf-16-le", errors="ignore")))
            anchor_needles.append(("manager_name_utf8", manager_name.encode("utf-8", errors="ignore")))
        if sec_name == "humans":
            anchor_needles.append(("scouting_planner_anchor", b"\x0f\x2d\x07\x64"))
        if isinstance(club_uid, int) and club_uid > 0:
            anchor_needles.append(("club_uid_u32", struct.pack("<I", club_uid)))
        if isinstance(club_unique_id, int) and club_unique_id > 0 and club_unique_id != club_uid:
            anchor_needles.append(("club_unique_id_u32", struct.pack("<I", club_unique_id)))
        if isinstance(first_team_id, int) and first_team_id > 0:
            anchor_needles.append(("first_team_id_u32", struct.pack("<I", first_team_id)))

        for base_lbl, needle in anchor_needles:
            if not needle or len(gov_probes_out) >= 16:
                continue
            if (time.monotonic() - t_start) >= budget_sec:
                break
            pos = buf_bytes.find(needle)
            hit_num = 0
            while pos >= 0 and hit_num < 3 and len(gov_probes_out) < 16:
                lbl = f"{base_lbl}_{hit_num}" if hit_num > 0 else base_lbl
                pk = f"{sec_name}::{lbl}"
                if pk not in seen_probe_labels:
                    seen_probe_labels.add(pk)
                    probe_win = _capture_probe_window(sec_name, buf_bytes, lbl, pos)
                    gov_probes_out.append(probe_win)
                    probed_fields.append(f"{sec_name}.{lbl}@{pos}")

                    # Manager contract date + wage probe near manager_name in humans
                    if (
                        sec_name == "humans"
                        and base_lbl.startswith("manager_name")
                        and game_date is not None
                        and _fm_decode_date is not None
                        and len(mgr_contract_probes_out) < 4
                    ):
                        scan_lo = max(0, pos - 96)
                        scan_hi = min(len(buf_bytes), pos + 192)
                        sub = buf_bytes[scan_lo:scan_hi]
                        found_exp = None
                        for rel in range(0, max(0, len(sub) - 3), 2):
                            try:
                                dt = _fm_decode_date(sub, rel)
                            except Exception:
                                dt = None
                            if (
                                dt is not None
                                and dt > game_date
                                and dt.year <= game_date.year + 8
                                and dt.month in (5, 6, 7, 11, 12)
                                and dt.day in (30, 31)
                            ):
                                found_exp = dt
                                break
                        if found_exp is not None:
                            found_wage = None
                            for rel in range(0, max(0, len(sub) - 3), 2):
                                cand_w = struct.unpack_from("<I", sub, rel)[0]
                                if 50 <= cand_w <= 150000 and cand_w % 5 == 0:
                                    found_wage = cand_w
                                    break
                            mgr_contract_probes_out.append({
                                "source": f"{sec_name}.{lbl}",
                                "wagePw": found_wage,
                                "expiresDmy": _dmy(found_exp),
                                "contractExpiryMonths": _months_until(found_exp, game_date),
                                "staffUid": manager_staff_uid,
                                "confidence": "medium" if found_wage else "probe",
                            })
                hit_num += 1
                pos = buf_bytes.find(needle, pos + len(needle))

        # Scan humans / promise sections for squad player_uid paired with valid FM promise due date
        if (
            (sec_name == "humans" or "promise" in sec_name.lower() or "vision" in sec_name.lower())
            and _fm_decode_date is not None
            and game_date is not None
            and squad_uids
            and len(promise_candidates_out) < 24
        ):
            for p_uid in list(squad_uids)[:50]:
                if (time.monotonic() - t_start) >= budget_sec or len(promise_candidates_out) >= 24:
                    break
                if not isinstance(p_uid, int) or p_uid <= 0:
                    continue
                p_needle = struct.pack("<I", p_uid)
                p_pos = buf_bytes.find(p_needle)
                hits_for_player = 0
                while p_pos >= 0 and hits_for_player < 2 and len(promise_candidates_out) < 24:
                    w_lo = max(0, p_pos - 24)
                    w_hi = min(len(buf_bytes), p_pos + 40)
                    w_slice = buf_bytes[w_lo:w_hi]
                    matched_due = None
                    for rel in range(0, max(0, len(w_slice) - 3), 2):
                        try:
                            dt = _fm_decode_date(w_slice, rel)
                        except Exception:
                            dt = None
                        if dt is not None:
                            delta_days = (dt - game_date).days
                            if -30 <= delta_days <= 730:
                                matched_due = dt
                                break
                    if matched_due is not None:
                        due_dmy = _dmy(matched_due)
                        type_byte = buf_bytes[p_pos + 4] if p_pos + 4 < len(buf_bytes) else None
                        status_byte = buf_bytes[p_pos + 5] if p_pos + 5 < len(buf_bytes) else None
                        pkey = f"{sec_name}::{p_uid}::{due_dmy}::{type_byte}"
                        if pkey not in seen_promise_keys:
                            seen_promise_keys.add(pkey)
                            promise_candidates_out.append({
                                "id": f"bprom_{len(promise_candidates_out)}_{p_uid}",
                                "section": sec_name,
                                "anchorOffset": p_pos,
                                "playerUid": p_uid,
                                "playerName": player_name_lookup.get(p_uid, f"Player #{p_uid}"),
                                "dueDateDmy": due_dmy,
                                "typeCode": type_byte,
                                "statusCode": status_byte,
                                "rawHex": w_slice[:32].hex(),
                            })
                        hits_for_player += 1
                    p_pos = buf_bytes.find(p_needle, p_pos + 4)
            del buf_bytes

    # Promote high-confidence manager contract match into governance state if not already populated
    if gov_state and isinstance(gov_state.get("managerContract"), dict):
        mc = gov_state["managerContract"]
        if not mc.get("available"):
            best_probe = next(
                (p for p in mgr_contract_probes_out if p.get("confidence") == "high"),
                None,
            ) or next(
                (p for p in mgr_contract_probes_out if p.get("confidence") == "medium"),
                None,
            )
            if best_probe is not None:
                mc["available"] = True
                if mc.get("wagePw") is None and best_probe.get("wagePw") is not None:
                    mc["wagePw"] = best_probe["wagePw"]
                if mc.get("expires") is None and best_probe.get("expiresDmy") is not None:
                    mc["expires"] = best_probe["expiresDmy"]
                if (
                    mc.get("contractExpiryMonths") is None
                    and best_probe.get("contractExpiryMonths") is not None
                ):
                    mc["contractExpiryMonths"] = best_probe["contractExpiryMonths"]
        gov_state["binaryProbedFields"] = probed_fields[:40]
        _STATE["governance"] = gov_state

    _STATE["binary_forensics"] = {
        "fmBuild": fm_build,
        "fmsaveVersion": fmsave_ver,
        "sections": sections_out,
        "governanceProbes": gov_probes_out,
        "promiseCandidates": promise_candidates_out,
        "managerContractProbes": mgr_contract_probes_out,
        "scanMs": int(round((time.monotonic() - t_start) * 1000)),
    }


def _extract_club_injuries_fast(
    save: Any,
    club_uid: int | None,
    squad_uids: set[int],
    game_date: Any,
) -> list[dict[str, Any]] | None:
    """Club-scoped direct injury_manager reader: checks squad pindex / club team_id BEFORE
    decoding dates or building 100k global InjuryRecord objects (~0.04s instead of 3.7s)."""
    ctx = getattr(save, "_context", None)
    pindex_map = _STATE.get("squad_pindex_map")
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
        except Exception:
            pass

        results: list[dict[str, Any]] = []
        seen_keys: set[tuple[Any, str]] = set()
        with ctx.section(INJURY_MANAGER_SECTION) as section:
            walk = walk_injury_manager(section, layout, save_info.file_name)
            for row_idx in range(walk.typed_rows):
                row_off = walk.typed_offset + row_idx * typed_stride
                fv = unpack_typed(section, row_off)
                pidx = fv[sel_idx] - 1
                sp = pindex_map.get(pidx)
                if sp is None:
                    continue
                inj_date = decode_date(section, row_off + layout.date_offset)
                # Typed rows store expected return date; active if return date >= game_date (or within 30d)
                is_active = (
                    (game_date is not None and inj_date is not None and inj_date >= game_date)
                )
                if not is_active:
                    continue
                type_id = fv[subj_idx]
                type_name = name_by_type_id.get(type_id) or "Injury"
                k = (sp.uid, type_name.lower())
                if k in seen_keys:
                    continue
                seen_keys.add(k)
                results.append({
                    "playerUid": sp.uid,
                    "playerName": sp.name,
                    "typeName": type_name,
                    "date": _dmy(inj_date),
                    "severity": None,
                    "cause": None,
                    "kind": "typed",
                })
                if len(results) >= 25:
                    break
        return results
    except Exception as exc:
        _record_fast_fallback("injuries", exc)
        return None


def _format_facility_rating(val: Any) -> str | None:
    """Format an fmsave ClubFacilities CodedValue or plain integer rating as label or honest N/20."""
    if val is None or isinstance(val, bool):
        return None
    if isinstance(val, int):
        return f"{val}/20" if 1 <= val <= 20 else None
    lbl = _label(val)
    if lbl and lbl.lower() != "unknown":
        return lbl.replace("_", " ").title()
    raw = _int(getattr(val, "raw", None))
    if raw is not None and 1 <= raw <= 20:
        return f"{raw}/20"
    return None


def _extract_club_facilities_fast(save: Any, club_uid: int | None) -> dict[str, Any] | None:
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
                __slots__ = ("clubs",)
                def __init__(self, c: Any) -> None:
                    self.clubs = (c,)

            fin_layouts = find_finance_layouts(game_db_schema, save_info.build).for_clubs(ci)
            fac_layout = find_facility_layout(game_db_schema, save_info.build)
            fac_kwargs: dict[str, Any] = {}
            try:
                if "read_fm27_grades" in inspect.signature(read_club_facilities).parameters:
                    fac_kwargs["read_fm27_grades"] = (
                        save_info.build == "27.1.1+2511875" and game_db_schema == 4000
                    )
            except (TypeError, ValueError):
                pass
            rows, _stats = read_club_facilities(
                game_db, _MiniClubs(our_club), (our_span,), fin_layouts, fac_layout, True, **fac_kwargs  # type: ignore[arg-type]
            )
            facilities: dict[str, Any] = {}
            if rows:
                f0 = rows[0]
                corp = _format_facility_rating(getattr(f0, "corporate_facilities", None))
                trn_raw = getattr(f0, "training_facilities", None)
                if trn_raw is None:
                    trn_raw = getattr(f0, "training", None)
                yth_raw = getattr(f0, "youth_facilities", None)
                if yth_raw is None:
                    yth_raw = getattr(f0, "youth", None)
                trn = _format_facility_rating(trn_raw)
                yth = _format_facility_rating(yth_raw)
                acad = _format_facility_rating(getattr(f0, "academy_coaching", None))
                yrec = _format_facility_rating(getattr(f0, "youth_recruitment", None))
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
        _record_fast_fallback("facilities", exc)
        return None


def step_3_3_injuries(fast_sync: bool | None = None) -> str:
    """Step 3/6: Injuries — uses direct p.injuries / p.injury read in Step 2/6 first;
    then club-scoped injury_manager fast-path in Full Sync."""
    t0 = time.monotonic()
    use_fast = _STATE.get("fast_sync", False) if fast_sync is None else bool(fast_sync)
    direct_injuries = list(_STATE.get("direct_injuries") or [])
    if use_fast:
        _STATE["active_injuries"] = direct_injuries[:15]
        _record_fast_sync_skip_note()
        elapsed_ms = _record_step_timing("step_3_3_injuries", t0)
        return json.dumps({
            "injuries": len(_STATE["active_injuries"]),
            "skippedGlobal": True,
            "elapsedMs": elapsed_ms,
        })

    save = _STATE["save"]
    club_uid = _STATE["club_uid"]
    squad_uids = _STATE["squad_uids"]
    game_date = _STATE["game_date"]
    active_injuries: list[dict[str, Any]] = list(direct_injuries)
    seen_keys: set[tuple[Any, str, str]] = {
        _injury_dedup_key(item) for item in active_injuries
    }
    inj_timed_out = False

    def _scan_injuries(stream: Any) -> None:
        nonlocal inj_timed_out
        seen = 0
        for inj in stream:
            seen += 1
            if (seen & 255) == 0 and (time.monotonic() - t0) >= CLUB_OPS_TABLE_BUDGET_SEC:
                inj_timed_out = True
                break
            p_uid = getattr(inj, "player_uid", None)
            if p_uid not in squad_uids and (club_uid is None or getattr(inj, "club_uid", None) != club_uid):
                continue
            is_active, kind_str, is_expected_return = _injury_row_state(inj, game_date)
            if not is_active:
                continue
            type_name = getattr(inj, "type_name", None) or getattr(inj, "injury_type", None) or "Injury"
            # Two injuries of the same type at different dates are two rows; keying
            # on (player, type) alone silently dropped the second one.
            k = _injury_dedup_key({
                "playerUid": p_uid,
                "typeName": type_name,
                "date": _dmy(getattr(inj, "date", None)),
                "expectedReturn": _dmy(getattr(inj, "date", None)) if is_expected_return else None,
            })
            if k in seen_keys:
                continue
            seen_keys.add(k)
            active_injuries.append({
                "playerUid": p_uid,
                "playerName": getattr(inj, "player_name", None),
                "typeName": type_name,
                "date": _dmy(getattr(inj, "date", None)),
                "expectedReturn": _dmy(getattr(inj, "date", None)) if is_expected_return else None,
                "severity": _label(getattr(inj, "severity", None)),
                "cause": _label(getattr(inj, "cause", None)),
                "kind": kind_str or "current",
            })
            if len(active_injuries) >= 25:
                break

    if save is not None:
        try:
            fast_inj = _extract_club_injuries_fast(save, club_uid, squad_uids, game_date)
            if fast_inj is not None:
                for item in fast_inj:
                    k = _injury_dedup_key(item)
                    if k not in seen_keys:
                        seen_keys.add(k)
                        active_injuries.append(item)
            else:
                inj_iter, inj_fb, inj_scoped = _open_table_stream(
                    save, "injuries", club_uid=club_uid, squad_uids=squad_uids, try_where_club=True
                )
                if inj_iter is not None:
                    try:
                        _scan_injuries(inj_iter)
                    except Exception:
                        if inj_fb is not None and not inj_timed_out:
                            _scan_injuries(inj_fb)
                    else:
                        if (
                            inj_scoped
                            and len(active_injuries) == len(direct_injuries)
                            and inj_fb is not None
                            and not inj_timed_out
                            and (time.monotonic() - t0) < CLUB_OPS_TABLE_BUDGET_SEC
                        ):
                            _scan_injuries(inj_fb)
            if inj_timed_out:
                _STATE["warnings"].append(f"injuries: {CLUB_OPS_TABLE_BUDGET_SEC:.0f}s budget reached")
        except Exception as exc:
            _STATE["warnings"].append(f"injuries: {type(exc).__name__}")

    _STATE["active_injuries"] = active_injuries[:15]
    elapsed_ms = _record_step_timing("step_3_3_injuries", t0)
    return json.dumps({
        "injuries": len(_STATE["active_injuries"]),
        "skippedGlobal": False,
        "elapsedMs": elapsed_ms,
    })


def step_3_3_facilities(fast_sync: bool | None = None) -> str:
    """Step 3/6: Facilities — Full Sync only; uses club-span direct read (~2ms)."""
    t0 = time.monotonic()
    use_fast = _STATE.get("fast_sync", False) if fast_sync is None else bool(fast_sync)
    if use_fast:
        _STATE["facilities"] = {}
        _record_fast_sync_skip_note()
        elapsed_ms = _record_step_timing("step_3_3_facilities", t0)
        return json.dumps({"skipped": True, "elapsedMs": elapsed_ms})

    save = _STATE["save"]
    club_uid = _STATE["club_uid"]
    facilities: dict[str, Any] = {}
    if save is not None and club_uid is not None:
        try:
            fast_fac = _extract_club_facilities_fast(save, club_uid)
            if fast_fac is not None:
                facilities = fast_fac
            else:
                fac_fn = getattr(save, "facilities", None)
                if callable(fac_fn):
                    raw_fac = _safe_call(fac_fn, "facilities", default=[])
                    rows = []
                    if hasattr(raw_fac, "where"):
                        try:
                            rows = list(raw_fac.where(club_uid=club_uid))
                        except Exception:
                            rows = []
                    if not rows and raw_fac is not None:
                        for item in raw_fac:
                            if getattr(item, "club_uid", None) == club_uid:
                                rows.append(item)
                                break
                    if rows:
                        f0 = rows[0]
                        corp = _format_facility_rating(getattr(f0, "corporate_facilities", None))
                        trn_raw = getattr(f0, "training_facilities", None)
                        if trn_raw is None:
                            trn_raw = getattr(f0, "training", None)
                        yth_raw = getattr(f0, "youth_facilities", None)
                        if yth_raw is None:
                            yth_raw = getattr(f0, "youth", None)
                        trn = _format_facility_rating(trn_raw)
                        yth = _format_facility_rating(yth_raw)
                        acad = _format_facility_rating(getattr(f0, "academy_coaching", None))
                        yrec = _format_facility_rating(getattr(f0, "youth_recruitment", None))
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
        except Exception as exc:
            _STATE["warnings"].append(f"facilities: {type(exc).__name__}")

    _STATE["facilities"] = facilities
    elapsed_ms = _record_step_timing("step_3_3_facilities", t0)
    return json.dumps({"skipped": False, "elapsedMs": elapsed_ms})


def step_3_3_competition_rules(fast_sync: bool | None = None) -> str:
    """Stage 3/4 (Full Sync): Competition rules — deferred to Stage 4 step_league_table() on
    real fmsave saves so the 400MB span section is NEVER scanned while game_db is open or scanned twice."""
    t0 = time.monotonic()
    use_fast = _STATE.get("fast_sync", False) if fast_sync is None else bool(fast_sync)
    comp_map = _STATE.get("comp_name_by_id", {})
    ls = _STATE.get("league_standing")
    ls_comp_id = ls.get("competitionId") if isinstance(ls, dict) else None
    ls_comp_name = ls.get("competitionName") if isinstance(ls, dict) else None
    club_div_id = _STATE.get("club_division_id") or ls_comp_id
    empty_rules = {
        "competitionName": (comp_map.get(club_div_id) if club_div_id else None) or ls_comp_name,
        "maxSquadSize": None,
        "minHomegrownClub": None,
        "minHomegrownNation": None,
        "maxForeignPlayers": None,
        "u21Exempt": None,
        "matchdaySubsLimit": None,
        "prizeMoney": None,
        "rounds": None,
    }
    if use_fast:
        _STATE["competition_rules"] = empty_rules
        _STATE["defer_competition_rules"] = False
        _record_fast_sync_skip_note()
        elapsed_ms = _record_step_timing("step_3_3_competition_rules", t0)
        return json.dumps({"skipped": True, "elapsedMs": elapsed_ms})

    save = _STATE["save"]
    club_uid = _STATE["club_uid"]

    # On real fmsave saves, competition_rules() lives inside the span section alongside
    # fixtures() and league_tables(). Deferring resolution to step_league_table() avoids
    # overlapping game_db + span in RAM AND eliminates a duplicate 26s full-span scan.
    if save is not None and getattr(save, "_context", None) is not None and ls is None:
        _STATE["competition_rules"] = empty_rules
        _STATE["defer_competition_rules"] = True
        elapsed_ms = _record_step_timing("step_3_3_competition_rules", t0)
        return json.dumps({"skipped": False, "deferred": True, "elapsedMs": elapsed_ms})

    competition_rules = empty_rules
    if save is not None:
        try:
            competition_rules = _extract_typed_competition_rules(save, club_uid, club_div_id, comp_map)
            if not competition_rules.get("competitionName") and ls_comp_name:
                competition_rules["competitionName"] = ls_comp_name
        except Exception as exc:
            _STATE["warnings"].append(f"competition_rules: {type(exc).__name__}")

    _STATE["competition_rules"] = competition_rules
    _STATE["defer_competition_rules"] = False
    elapsed_ms = _record_step_timing("step_3_3_competition_rules", t0)
    return json.dumps({"skipped": False, "elapsedMs": elapsed_ms})


def step_3_3_transfer_windows(fast_sync: bool | None = None) -> str:
    """Step 3/6: Transfer windows — Full Sync only; skipped cleanly when fast_sync=True."""
    t0 = time.monotonic()
    use_fast = _STATE.get("fast_sync", False) if fast_sync is None else bool(fast_sync)
    if use_fast:
        _STATE["transfer_windows"] = {"isOpen": False}
        _record_fast_sync_skip_note()
        gc.collect()
        elapsed_ms = _record_step_timing("step_3_3_transfer_windows", t0)
        return json.dumps({"skipped": True, "elapsedMs": elapsed_ms})

    save = _STATE["save"]
    game_date = _STATE.get("game_date")
    is_open = False
    parsed_windows: list[dict[str, Any]] = []
    if save is not None:
        try:
            tw_fn = getattr(save, "transfer_windows", None)
            if callable(tw_fn):
                raw_tw = _safe_call(tw_fn, "transfer_windows", default=[]) or []
                seen_keys: set[tuple[int, int, int, int]] = set()
                for tw in raw_tw:
                    sd = _int(getattr(tw, "start_day", None), None)
                    sm = _int(getattr(tw, "start_month", None), None)
                    ed = _int(getattr(tw, "end_day", None), None)
                    em = _int(getattr(tw, "end_month", None), None)
                    if not (sd and sm and ed and em):
                        continue
                    key = (sm, sd, em, ed)
                    if key in seen_keys:
                        continue
                    seen_keys.add(key)
                    win_open = False
                    if isinstance(game_date, date):
                        g_md = (game_date.month, game_date.day)
                        s_md = (sm, sd)
                        e_md = (em, ed)
                        if s_md <= e_md:
                            if s_md <= g_md <= e_md:
                                win_open = True
                                is_open = True
                        else:
                            if g_md >= s_md or g_md <= e_md:
                                win_open = True
                                is_open = True
                    if len(parsed_windows) < 12:
                        ref_year = game_date.year if isinstance(game_date, date) else 2026
                        end_year = ref_year if (sm, sd) <= (em, ed) else ref_year + 1
                        parsed_windows.append({
                            "startDay": sd,
                            "startMonth": sm,
                            "endDay": ed,
                            "endMonth": em,
                            "startDate": f"{ref_year:04d}-{sm:02d}-{sd:02d}",
                            "endDate": f"{end_year:04d}-{em:02d}-{ed:02d}",
                            "isOpen": win_open,
                        })
        except Exception as exc:
            _STATE["warnings"].append(f"transfer_windows: {type(exc).__name__}")

    _STATE["transfer_windows"] = {
        "isOpen": is_open,
        "windows": parsed_windows,
    }
    gc.collect()
    elapsed_ms = _record_step_timing("step_3_3_transfer_windows", t0)
    return json.dumps({"skipped": False, "isOpen": is_open, "elapsedMs": elapsed_ms})


def _format_training_session_code(s: Any) -> str:
    raw_code = _int(getattr(s, "raw", getattr(s, "value", s)), None)
    if raw_code is not None and raw_code in FM27_TRAINING_SESSION_CODE_LABELS:
        return FM27_TRAINING_SESSION_CODE_LABELS[raw_code]
    enum_obj = getattr(s, "label", s)
    name_attr = getattr(enum_obj, "name", None)
    if isinstance(name_attr, str) and name_attr and name_attr.upper() != "UNKNOWN" and not name_attr.isdigit():
        return name_attr.replace("_", " ").title()
    lbl = _label(s)
    if lbl and lbl.upper() != "UNKNOWN" and not lbl.isdigit():
        return lbl
    return f"Session {raw_code}" if raw_code is not None else "Rest"


def _extract_typed_team_training(
    save: Any, club_uid: int | None, game_date: date | None
) -> dict[str, Any]:
    """Extract a clean, typed 4-week team training calendar and deduplicated schedule library
    for the managed club's First Team without _to_json_safe depth truncation."""
    tr_fn = getattr(save, "training", None)
    if not callable(tr_fn):
        return {}
    try:
        raw_tr = _safe_call(tr_fn, "training", default=()) or ()
        target_tr = None
        for item in raw_tr:
            if club_uid is not None and getattr(item, "club_uid", None) != club_uid:
                continue
            if getattr(item, "team_slot", None) not in (None, 0):
                continue
            target_tr = item
            break
        if target_tr is None:
            return {}
        if isinstance(target_tr, dict):
            return target_tr

        raw_calendar = getattr(target_tr, "weeks", None)
        if raw_calendar is None:
            raw_calendar = getattr(target_tr, "calendar", None) or ()
        weeks_list = list(raw_calendar)
        selected_weeks = weeks_list[-4:]
        if isinstance(game_date, date) and weeks_list:
            best_idx = 0
            for idx, wk in enumerate(weeks_list):
                wk_start = getattr(wk, "week_start", None) or getattr(wk, "start_date", None)
                if isinstance(wk_start, date) and wk_start <= game_date:
                    best_idx = idx
            start_slice = max(0, best_idx - 1)
            selected_weeks = weeks_list[start_slice : start_slice + 4]

        calendar_out: list[dict[str, Any]] = []
        for wk in selected_weeks:
            days_out: list[dict[str, Any]] = []
            for d in getattr(wk, "days", None) or ():
                d_date = getattr(d, "day", None) or getattr(d, "date", None)
                days_out.append({
                    "date": _iso(d_date) or "",
                    "dateDmy": _dmy(d_date) or "",
                    "sessions": [
                        _format_training_session_code(s)
                        for s in (getattr(d, "sessions", None) or ())
                    ],
                })
            wk_start = getattr(wk, "week_start", None) or getattr(wk, "start_date", None)
            calendar_out.append({
                "startDate": _iso(wk_start) or "",
                "startDateDmy": _dmy(wk_start) or "",
                "scheduleName": str(getattr(wk, "schedule_name", "") or "Custom Schedule"),
                "days": days_out,
            })

        schedules_out: list[dict[str, Any]] = []
        seen_sched: set[tuple[str, str]] = set()
        for sc in getattr(target_tr, "schedule_library", None) or ():
            folder = str(getattr(sc, "folder", "") or "").strip()
            sname = str(getattr(sc, "name", "") or "").strip()
            if not sname or (folder, sname) in seen_sched:
                continue
            seen_sched.add((folder, sname))
            schedules_out.append({
                "folder": folder,
                "name": sname,
            })
            if len(schedules_out) >= 20:
                break

        coach_assignments_out: list[dict[str, Any]] = []
        for ca in getattr(target_tr, "coach_assignments", None) or ():
            raw_cats = getattr(ca, "categories", None) or ()
            cat_labels: list[str] = []
            for cat in raw_cats:
                cat_lbl = _label(cat)
                if cat_lbl and cat_lbl.lower() != "unknown":
                    cat_labels.append(cat_lbl.replace("_", " ").title())
            if not cat_labels:
                continue
            coach_assignments_out.append({
                "staffUid": _int(getattr(ca, "staff_uid", None)),
                "staffName": None,
                "categories": cat_labels,
            })

        return {
            "clubUid": _int(getattr(target_tr, "club_uid", None), club_uid),
            "teamSlot": _int(getattr(target_tr, "team_slot", None), 0),
            "teamName": str(getattr(target_tr, "club_name", None) or getattr(target_tr, "team_name", "") or ""),
            "totalWeeks": len(weeks_list),
            "calendar": calendar_out,
            "scheduleLibrary": schedules_out,
            "coachAssignments": coach_assignments_out,
        }
    except Exception as exc:
        _STATE["warnings"].append(f"training: {type(exc).__name__}")
        return {}


_SQUAD_PLANNER_SLOT_CODES: dict[int, str] = {
    1: "GK", 2: "SW",
    3: "DR", 4: "DCR", 5: "DC", 6: "DCL", 7: "DL",
    8: "WBR", 9: "DMR", 10: "DM", 11: "DML", 12: "WBL",
    13: "MR", 14: "MCR", 15: "MC", 16: "MCL", 17: "ML",
    18: "AMR", 19: "AMCR", 20: "AMC", 21: "AMCL", 22: "AML",
    23: "STCR", 24: "STC", 25: "STCL",
}


def _extract_squad_planner(
    save: Any, player_name_lookup: dict[int, str]
) -> list[dict[str, Any]]:
    """Extract multi-season squad planner slots (seasons 0..2, slots 0..26) with resolved player names & FM27 position codes."""
    sp_fn = getattr(save, "squad_planner", None)
    if not callable(sp_fn):
        return []
    out: list[dict[str, Any]] = []
    try:
        raw_sp = _safe_call(sp_fn, "squad_planner", default=()) or ()
        for item in raw_sp:
            raw_uids = getattr(item, "player_uids", None) or ()
            p_uids = [_int(u, 0) for u in raw_uids if _int(u, None) is not None]
            if not p_uids:
                continue
            p_names = [
                player_name_lookup.get(u) or f"UID {u}"
                for u in p_uids
            ]
            slot_num = _int(getattr(item, "slot", None), 0) or 0
            out.append({
                "seasonOffset": _int(getattr(item, "season_offset", None), 0) or 0,
                "slot": slot_num,
                "positionCode": _SQUAD_PLANNER_SLOT_CODES.get(slot_num),
                "playerUids": p_uids,
                "playerNames": p_names,
            })
    except Exception as exc:
        _STATE["warnings"].append(f"squad_planner: {type(exc).__name__}")
    return out


def step_3_3_secondary_ops(fast_sync: bool | None = None) -> str:
    """Step 3/6: Optional secondary club dumps (sponsorships, selections, set_pieces,
    training, squad_planner, job_vacancies & division benchmarks) — Full Sync only."""
    t0 = time.monotonic()
    use_fast = _STATE.get("fast_sync", False) if fast_sync is None else bool(fast_sync)
    if use_fast:
        _STATE["sponsorships"] = []
        if not _STATE.get("selections"):
            _STATE["selections"] = {}
        if not _STATE.get("set_pieces"):
            _STATE["set_pieces"] = {}
        _STATE["training"] = {}
        _STATE["squad_planner"] = []
        _STATE["job_vacancies"] = []
        _STATE["division_benchmarks"] = None
        _STATE["defer_division_benchmarks"] = False
        _record_fast_sync_skip_note()
        gc.collect()
        elapsed_ms = _record_step_timing("step_3_3_secondary_ops", t0)
        return json.dumps({"skipped": True, "hasDivisionBenchmarks": False, "elapsedMs": elapsed_ms})

    save = _STATE["save"]
    club_uid = _STATE["club_uid"]
    comp_map = _STATE.get("comp_name_by_id", {})
    club_div_id = _STATE.get("club_division_id")
    competition_rules = _STATE.get("competition_rules") or {}
    player_name_lookup = {int(p["uid"]): str(p["name"]) for p in _STATE.get("players_out", [])}

    sponsorships: Any = []
    selections: Any = _STATE.get("selections") or {}
    set_pieces: Any = _STATE.get("set_pieces") or {}
    training: Any = {}
    squad_planner: list[dict[str, Any]] = []
    job_vacancies: Any = []
    division_benchmarks = None
    _STATE["defer_division_benchmarks"] = False

    if save is not None:
        prefetched_sp = _STATE.get("prefetched_sponsorships")
        if prefetched_sp is not None:
            sponsorships = [_to_json_safe(item) for item in prefetched_sp[:25]]
        else:
            sponsorships = _extract_club_scoped_capped(save, club_uid, "sponsorships", [], filter_by_club=True)
        if not selections:
            selections = _extract_club_scoped_capped(save, club_uid, "selections", {}, filter_by_club=True)
        if not set_pieces:
            set_pieces = _extract_club_scoped_capped(save, club_uid, "set_pieces", {}, filter_by_club=True)
        training = _extract_typed_team_training(save, club_uid, _STATE.get("game_date"))
        if not training:
            training = _extract_club_scoped_capped(save, club_uid, "training", {}, filter_by_club=True)
        squad_planner = _extract_squad_planner(save, player_name_lookup)
        job_vacancies = _extract_club_scoped_capped(save, club_uid, "job_vacancies", [], filter_by_club=False)

        if _STATE.get("import_scope") in ("club_and_division", "full_division", "full_league"):
            div_club_uids: set[int] = set()
            if club_div_id is not None:
                try:
                    for c in save.clubs():
                        c_div = _int(_first_attr(c, ("division_id", "league_id", "competition_id")), None)
                        c_id = _int(getattr(c, "uid", None), None)
                        if c_id is not None and c_div == club_div_id:
                            div_club_uids.add(c_id)
                except Exception:
                    pass
            if not div_club_uids and club_uid is not None and _STATE.get("game_db_cm") is None:
                try:
                    for lt in _safe_call(save.league_tables, "league_tables", default=[]) or []:
                        rows = getattr(lt, "rows", None) or []
                        if any(getattr(r, "club_uid", None) == club_uid for r in rows):
                            for r in rows:
                                r_cid = _int(getattr(r, "club_uid", None), None)
                                if r_cid is not None:
                                    div_club_uids.add(r_cid)
                            break
                except Exception:
                    pass
            if not div_club_uids and _STATE.get("game_db_cm") is not None:
                # Defer division benchmarks to Stage 4 step_league_table() after span
                # is evicted so game_db and span never overlap in RAM.
                _STATE["defer_division_benchmarks"] = True
            else:
                comp_name_for_bench = (
                    (comp_map.get(club_div_id) if club_div_id else None)
                    or competition_rules.get("competitionName")
                    or "Domestic Division"
                )
                division_benchmarks = _compute_division_benchmarks(
                    save, club_uid, div_club_uids, comp_name_for_bench, _STATE["import_scope"]
                )

    _STATE["sponsorships"] = sponsorships if isinstance(sponsorships, list) else []
    _STATE["selections"] = selections if isinstance(selections, dict) else {"items": selections}
    _STATE["set_pieces"] = set_pieces if isinstance(set_pieces, dict) else {"routines": set_pieces}
    _STATE["training"] = training if isinstance(training, dict) else {"schedule": training}
    _STATE["squad_planner"] = squad_planner
    _STATE["job_vacancies"] = job_vacancies if isinstance(job_vacancies, list) else []
    _STATE["division_benchmarks"] = division_benchmarks
    del player_name_lookup

    elapsed_ms = _record_step_timing("step_3_3_secondary_ops", t0)
    return json.dumps({
        "skipped": False,
        "hasDivisionBenchmarks": division_benchmarks is not None,
        "elapsedMs": elapsed_ms,
    })


def step_3_3_club_ops(fast_sync: bool | None = None) -> str:
    """Backwards-compatible Step 3/6 club ops wrapper calling each individual single-table step."""
    use_fast = _STATE.get("fast_sync", False) if fast_sync is None else bool(fast_sync)
    tm = json.loads(step_3_3_tactics_and_mentoring())
    inj = json.loads(step_3_3_injuries(use_fast))
    step_3_3_facilities(use_fast)
    step_3_3_competition_rules(use_fast)
    step_3_3_transfer_windows(use_fast)
    sec = json.loads(step_3_3_secondary_ops(use_fast))
    return json.dumps({
        "injuries": inj.get("injuries", 0),
        "tactics": tm.get("tactics", 0),
        "mentoring": tm.get("mentoring", 0),
        "skippedSecondary": use_fast,
        "hasDivisionBenchmarks": sec.get("hasDivisionBenchmarks", False),
    })


def _prefetch_fixture_gamedb_indexes(save: Any) -> None:
    """Capture lightweight stage_index, competition_index, stadium_index, and match_summary_scores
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
                except Exception:
                    pass
            _STATE["prefetched_stage_index"] = ctx.stage_index()
            _STATE["prefetched_competition_index"] = ctx.competition_index()
            _STATE["prefetched_stadium_index"] = None
            try:
                _STATE["prefetched_match_summaries"] = locate_match_summary_scores(
                    game_db,
                    find_match_summary_layout(
                        save_info.section_schemas.get(GAME_DB_SECTION), save_info.build
                    ),
                )
            except Exception:
                _STATE["prefetched_match_summaries"] = None
    except Exception:
        pass


def step_3_4_market_scan_and_release_gamedb(fast_sync: bool | None = None) -> str:
    """Step 3/6: Extract strictly the manager's own In-Game Shortlist from `humans` via O(1)
    `player_records` offset lookup (< 50ms even in Fast Sync), pre-warm lightweight fixture
    indexes, and release game_db borrow & heavy caches."""
    t0 = time.monotonic()
    use_fast = _STATE.get("fast_sync", False) if fast_sync is None else bool(fast_sync)
    save = _STATE["save"]
    club_uid = _STATE["club_uid"]
    game_date = _STATE["game_date"]

    recruitment_targets: list[dict[str, Any]] = []
    if use_fast:
        _STATE["squad_match_windows"] = {}
        _record_fast_sync_skip_note()
    if save is not None:
        recruitment_targets = _extract_manager_shortlist(
            save, club_uid, game_date
        )

    _STATE["recruitment_targets"] = recruitment_targets

    # Capture stage/stadium/summary indexes while game_db is STILL warm in RAM
    if save is not None:
        _prefetch_fixture_gamedb_indexes(save)

    # Release game_db section borrow & heavy player caches to free RAM
    _exit_game_db_borrow()
    if save is not None:
        _evict_finished_player_phase_cache(save)
    gc.collect()

    elapsed_ms = _record_step_timing("step_3_4_market_scan", t0)
    return json.dumps({
        "skipped": False,
        "recruitmentTargets": len(recruitment_targets),
        "elapsedMs": elapsed_ms,
    })


def step_club_extras_and_release_gamedb(fast_sync: bool | None = None) -> str:
    """Backwards-compatible Step 3/6 wrapper executing all budget-capped sub-steps sequentially."""
    s1 = json.loads(step_3_1_finances())
    s2 = json.loads(step_3_2_staff())
    s3 = json.loads(step_3_3_club_ops(fast_sync))
    s4 = json.loads(step_3_4_market_scan_and_release_gamedb(fast_sync))
    return json.dumps({
        "injuries": s3.get("injuries", 0),
        "tactics": s3.get("tactics", 0),
        "mentoring": s3.get("mentoring", 0),
        "staff": s2.get("staff", 0),
        "monthlyFinances": s1.get("monthlyFinances", 0),
        "recruitmentTargets": s4.get("recruitmentTargets", 0),
        "hasDivisionBenchmarks": s3.get("hasDivisionBenchmarks", False),
    })


def _walk_season_stats_for_keys(
    body: bytes, layout: Any, file_name: str, wanted_keys: set[int]
) -> list[Any]:
    """Walk the season-statistics records but keep only the squad's player keys.

    The section can hold 160k+ records. The old reader built a RawSeasonRecord for every
    one of them, which dominates phone time. This walk skips the payload of unwanted
    records, so only the ~50 wanted records allocate tuples.
    """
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


def _read_season_stats_records_for_keys(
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
            parsed = _walk_season_stats_for_keys(
                body, layout, container_index.file_name, wanted_keys
            )
        except Exception as exc:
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


def _extract_club_season_stats_fast(save: Any) -> list[Any] | None:
    """Club-scoped direct season_stats reader: decodes ONLY our ~47 managed squad players
    from the season_stats section without re-opening game_db, re-parsing 100k global players,
    or validating 400k other-club records. Returns None if fast-path is unavailable."""
    pindex_map = _STATE.get("squad_pindex_map")
    club_refs = _STATE.get("club_index_refs")
    container_index = getattr(save, "_container_index", None)
    ctx = getattr(save, "_context", None)
    if not pindex_map or not club_refs or container_index is None or ctx is None:
        return None
    try:
        from fmsave.models import PlayerSeasonStats, SeasonStatsKind
        from fmsave.readers.season_stats import (
            _GOALS_POSITION,
            _MINUTES_SINCE_GOAL_POSITION,
            _club_fields,
            _decode,
            _line_readers,
            find_season_stats_layout,
        )

        layout = find_season_stats_layout(ctx.info.build)
        wanted_keys = {int(pidx) + 1 for pidx in pindex_map}
        body, records = _read_season_stats_records_for_keys(
            container_index, layout, wanted_keys
        )
        outfield_reader, goalkeeper_reader = _line_readers(layout)
        slot_kinds = tuple(SeasonStatsKind(kind) for kind in layout.slot_kinds)
        rating_scale = layout.rating_scale
        team_to_club, club_by_uid = club_refs

        rows: list[Any] = []
        keys_seen: set[int] = set()
        for record in records:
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
                    decoded = _decode(body, line, line_reader, rating_scale)
                    minutes_since_goal = decoded.pop(_MINUTES_SINCE_GOAL_POSITION)
                    if kind is not SeasonStatsKind.OVERALL or not decoded[_GOALS_POSITION]:
                        minutes_since_goal = None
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
                            minutes_since_last_goal=minutes_since_goal,
                        )
                    )
            if len(keys_seen) >= len(pindex_map):
                break
        return rows
    except Exception as exc:
        _record_fast_fallback("season_stats", exc)
        return None


def _extract_club_match_stats_fast(save: Any) -> dict[str, list[dict[str, Any]]] | None:
    """Club-scoped direct player_match_stats reader: scans ONLY the ~47 managed squad players'
    byte windows inside game_db instead of regex-scanning 800MB across 100k global players."""
    match_windows = _STATE.get("squad_match_windows")
    club_refs = _STATE.get("club_index_refs")
    ctx = getattr(save, "_context", None)
    game_date = _STATE.get("game_date")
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

        def _walk_child_local(game_db: bytes, first_at: int, count: int, end: int):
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
                comp_name_map = _STATE.get("comp_name_by_id") or {}
                uid_key = str(p_uid)
                for rec in player_recs:
                    if not getattr(rec, "has_stats", True):
                        continue
                    if season_start is not None and getattr(rec, "date", None) is not None and rec.date < season_start:
                        continue
                    comp_id = getattr(rec, "competition_id", None)
                    if comp_id == MISSING_REFERENCE:
                        continue
                    comp_name_lower = str(comp_name_map.get(comp_id, "") or "").lower()
                    if any(tok in comp_name_lower for tok in ("friendly", "non-comp", "non_comp", "reserve", "u21", "u19", "u18", "youth", "international")):
                        continue
                    raw_rating = getattr(rec, "rating_raw", None)
                    if raw_rating is None:
                        raw_rating = getattr(rec, "rating", None)
                    if raw_rating is None or raw_rating <= 0:
                        continue
                    rating_v = (
                        float(raw_rating) / float(rating_scale)
                        if (rating_scale and raw_rating > 10)
                        else float(raw_rating)
                    )
                    if rating_v <= 0 or rating_v > 10.5:
                        continue
                    opp_name = ""
                    opp_entry = team_to_club.get(rec.opponent_team_id)
                    if opp_entry is not None:
                        opp_club = club_by_uid.get(opp_entry[0])
                        if opp_club is not None:
                            opp_name = getattr(opp_club, "name", None) or getattr(opp_club, "short_name", None) or ""
                    entry: dict[str, Any] = {
                        "date": _iso(rec.date) or "",
                        "rating": round(rating_v, 2),
                        "goals": _int(getattr(rec, "goals", None), 0) or 0,
                        "assists": _int(getattr(rec, "assists", None), 0) or 0,
                        "opponent": str(opp_name),
                        "minutes": _int(getattr(rec, "minutes", None), 0) or 0,
                        "_compId": comp_id,
                    }
                    pos_code = _format_match_position_code(
                        position_mask=getattr(rec, "position_mask", None),
                        position_labels=pos_labels,
                    )
                    if pos_code:
                        entry["position"] = pos_code
                    out.setdefault(uid_key, []).append(entry)
        return out
    except Exception as exc:
        _record_fast_fallback("match_stats", exc)
        return None


def _normalize_stat_kind(raw_kind: Any) -> str:
    val = str(getattr(raw_kind, "value", raw_kind) or "").lower().strip()
    if "." in val:
        val = val.rsplit(".", 1)[-1]
    return val


def _format_season_label(year: Any) -> str:
    y = _int(year, None)
    if y is not None and 1990 <= y <= 2100:
        return f"{y}/{str(y + 1)[-2:]}"
    return str(year) if year else "Season"


def _aggregate_competitive_season_history(
    raw_rows: list[tuple[int, str, str, int, int, int, int, float]]
) -> list[dict[str, Any]]:
    """Merge competitive history rows (league/cup/continental) per (year, club),
    excluding friendlies/non-competitive, youth/reserve, international, and calendar-year rows."""
    by_key: dict[tuple[int, str], dict[str, Any]] = {}
    for year_num, club_name, kind_val, apps, rated_apps, goals, assists, avg_rat in raw_rows:
        if any(
            tok in kind_val
            for tok in (
                "friendly",
                "non_competitive",
                "non-comp",
                "non_comp",
                "calendar_year",
                "international",
                "reserve",
                "u21",
                "u19",
                "u18",
                "youth",
            )
        ):
            continue
        if apps <= 0:
            continue
        key = (year_num, club_name)
        is_overall = kind_val in ("overall", "competitive")
        existing = by_key.get(key)
        weight = rated_apps if rated_apps > 0 else apps
        if existing is None:
            by_key[key] = {
                "year": year_num,
                "season": _format_season_label(year_num),
                "club": club_name,
                "apps": apps,
                "goals": goals,
                "assists": assists,
                "ratingSum": (avg_rat * weight) if avg_rat > 0 else 0.0,
                "ratingWeight": weight if avg_rat > 0 else 0,
                "isOverall": is_overall,
            }
        elif is_overall and not existing["isOverall"]:
            by_key[key] = {
                "year": year_num,
                "season": _format_season_label(year_num),
                "club": club_name,
                "apps": apps,
                "goals": goals,
                "assists": assists,
                "ratingSum": (avg_rat * weight) if avg_rat > 0 else 0.0,
                "ratingWeight": weight if avg_rat > 0 else 0,
                "isOverall": True,
            }
        elif not existing["isOverall"]:
            existing["apps"] += apps
            existing["goals"] += goals
            existing["assists"] += assists
            if avg_rat > 0:
                existing["ratingSum"] += avg_rat * weight
                existing["ratingWeight"] += weight

    merged = sorted(by_key.values(), key=lambda r: (-r["year"], -r["apps"], r["club"]))
    return [
        {
            "season": r["season"],
            "club": r["club"],
            "apps": r["apps"],
            "goals": r["goals"],
            "assists": r["assists"],
            "avgRating": round(r["ratingSum"] / r["ratingWeight"], 2) if r["ratingWeight"] > 0 else 0.0,
        }
        for r in merged
    ]


def _parse_history_index_for_selectors(
    body: bytes, layout: Any, wanted_selectors: set[int]
) -> tuple[dict[int, tuple[int, ...]], int]:
    """Walk the history index but materialise only the selectors the squad uses.

    The full index holds ~165k lists and ~435k offsets on a 242 MB save. Parsing every
    offset costs tens of seconds inside Pyodide even though only about 50 lists are needed.
    Lists are read in selector order, so the walk stops after the highest wanted selector.
    """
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


def _read_section_prefix(container_index: Any, name: str, min_bytes: int) -> bytes | None:
    """Decompress only the front of a listed section, up to `min_bytes`.

    A zstd frame cannot be random-accessed, but the decoder can stop after the bytes we
    actually need. The season-history archive is 73 MB on a 242 MB save while the squad's
    last history line sits near 59 MB, so reading the whole section wastes phone CPU.
    """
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
    except Exception:
        return None


def _read_history_index_for_selectors(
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
            parsed = _parse_history_index_for_selectors(body, layout, wanted_selectors)
        except Exception as exc:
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


def _extract_club_season_history_fast(save: Any) -> dict[str, list[dict[str, Any]]] | None:
    """Club-scoped direct player_season_history reader: decodes ONLY our ~47 managed squad
    players' history lists from the archive section without re-opening game_db or validating
    500,000 global archive units."""
    players_by_uid = _STATE.get("squad_season_players_by_uid")
    selectors = _STATE.get("squad_history_selectors")
    omitted_selectors = _STATE.get("squad_omitted_history_selectors") or frozenset()
    club_refs = _STATE.get("club_index_refs")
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
        lists_by_selector, list_count = _read_history_index_for_selectors(
            container_index, layout, wanted_selectors
        )
        header_bytes = len(layout.archive_header)
        kinds = tuple(SeasonStatsKind(name) for name in layout.kind_names)
        team_to_club, club_by_uid = club_refs

        out: dict[str, list[dict[str, Any]]] = {}
        prefix_bytes = header_bytes + max(
            (max(offsets) for offsets in lists_by_selector.values() if offsets), default=0
        ) + 152
        archive = _read_section_prefix(container_index, ARCHIVE_SECTION, prefix_bytes)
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
                    _normalize_stat_kind(kinds[kind_idx])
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
                # decoded tuple starts with: starts, substitute_appearances, minutes, rated_appearances, average_rating, potm, goals, assists, ...
                starts = _int(decoded[0], 0) or 0
                subs = _int(decoded[1], 0) or 0
                rated_apps = _int(decoded[3], 0) or 0
                avg_rat = _float(decoded[4], 0.0) or 0.0
                goals = _int(decoded[6], 0) or 0
                assists = _int(decoded[7], 0) or 0
                raw_rows.append((
                    _int(year, 0) or 0,
                    str(c_name or "Club"),
                    kind_val,
                    starts + subs,
                    rated_apps,
                    goals,
                    assists,
                    avg_rat,
                ))
            merged = _aggregate_competitive_season_history(raw_rows)
            if merged:
                out[uid_key] = merged
        return out
    except Exception as exc:
        _record_fast_fallback("season_history", exc)
        return None


def step_4_1_season_stats(fast_sync: bool | None = None) -> str:
    """Stage 4 (Full Sync): Season stats — uses club-scoped direct decode (~47 players,
    < 1s, zero game_db re-open) with graceful fallback to lazy stream on test stubs.
    Skipped immediately when fast_sync=True."""
    use_fast = _STATE.get("fast_sync", False) if fast_sync is None else bool(fast_sync)
    if use_fast:
        _STATE["squad_pindex_map"] = {}
        _record_fast_sync_skip_note()
        _STATE["step_timings_ms"]["step_4_1_season_stats"] = 0
        gc.collect()
        return json.dumps({
            "skipped": True,
            "matchedStats": 0,
            "elapsedSec": 0.0,
            "elapsedMs": 0,
            "timedOut": False,
        })

    save = _STATE["save"]
    club_uid = _STATE["club_uid"]
    squad_uids = _STATE["squad_uids"]
    players_out = _STATE["players_out"]
    loans_out = _STATE.get("loans_out") or []
    loans_out_uids = _STATE.get("loans_out_uids") or set()
    all_stat_uids = set(squad_uids or ()) | set(loans_out_uids)
    loan_club_uid_by_uid = {
        int(lo["uid"]): lo.get("loanClubUid")
        for lo in loans_out
        if lo.get("uid") is not None
    }
    game_date = _STATE.get("game_date")
    t0 = time.monotonic()
    if not all_stat_uids or save is None:
        _STATE["squad_pindex_map"] = {}
        return json.dumps({"skipped": False, "matchedStats": 0, "elapsedSec": 0.0, "elapsedMs": 0, "timedOut": False})

    current_season_year = None
    if game_date:
        current_season_year = game_date.year if game_date.month >= 7 else game_date.year - 1

    best_by_uid: dict[int, tuple[int, int, Any]] = {}
    best_loan_by_uid: dict[int, tuple[tuple[int, int, int, int, int], Any]] = {}
    league_matched_uids: set[int] = set()
    timed_out = False
    warning_msg: str | None = None

    def _row_season_year(row: Any) -> int:
        for attr in ("season_year", "season", "year"):
            v = getattr(row, attr, None)
            if isinstance(v, int) and 1990 <= v <= 2100:
                return v
            if isinstance(v, str) and len(v) >= 4 and v[:4].isdigit():
                return int(v[:4])
        return -1

    def _consume_stat_row(row: Any) -> None:
        p_uid = getattr(row, "player_uid", None)
        if p_uid not in all_stat_uids:
            return
        row_team_slot = getattr(row, "team_slot", None)
        if row_team_slot not in (None, 0):
            return
        if _STATE.get("first_team_id") is None and row_team_slot in (None, 0) and p_uid in squad_uids:
            tid = _int(getattr(row, "team_id", None), None)
            if tid:
                _STATE["first_team_id"] = tid
        kind_val = _normalize_stat_kind(getattr(row, "kind", ""))
        if any(
            tok in kind_val
            for tok in (
                "friendly",
                "non_competitive",
                "non-comp",
                "non_comp",
                "reserve",
                "u21",
                "u19",
                "u18",
                "youth",
                "calendar_year",
                "international",
            )
        ):
            return
        if kind_val in ("overall", "competitive"):
            kind_priority = 2
        elif "league" in kind_val:
            kind_priority = 1
        elif kind_val in ("cup", "continental"):
            kind_priority = 0
        else:
            return

        row_year = _row_season_year(row)
        if current_season_year is not None and row_year > 0 and row_year < current_season_year:
            return

        new_mins = int(getattr(row, "minutes", 0) or 0)
        if p_uid in loans_out_uids:
            expected_loan_club = loan_club_uid_by_uid.get(p_uid)
            club_match = (
                1
                if expected_loan_club is not None
                and getattr(row, "club_uid", None) == expected_loan_club
                else 0
            )
            cand_key = (club_match, row_year, 1 if new_mins > 0 else 0, kind_priority, new_mins)
            prev_loan = best_loan_by_uid.get(p_uid)
            if prev_loan is None or cand_key > prev_loan[0]:
                best_loan_by_uid[p_uid] = (cand_key, row)
            if p_uid not in squad_uids:
                return

        if kind_priority == 2 and new_mins > 0 and (current_season_year is None or row_year == current_season_year):
            league_matched_uids.add(int(p_uid))

        existing = best_by_uid.get(p_uid)
        if existing is None:
            best_by_uid[p_uid] = (row_year, kind_priority, row)
            return

        ex_year, ex_priority, ex_row = existing
        old_mins = int(getattr(ex_row, "minutes", 0) or 0)
        # A zero-minute row (e.g. a fallback stream entry) must never clobber
        # active stats; require at least one minute played to replace them.
        if new_mins < 1 and old_mins >= 1:
            return
        if row_year > ex_year:
            best_by_uid[p_uid] = (row_year, kind_priority, row)
        elif row_year == ex_year:
            if new_mins > 0 and old_mins == 0:
                best_by_uid[p_uid] = (row_year, kind_priority, row)
            elif new_mins == 0 and old_mins > 0:
                return
            elif kind_priority > ex_priority:
                best_by_uid[p_uid] = (row_year, kind_priority, row)
            elif kind_priority == ex_priority:
                if row_year > 0:
                    if new_mins > old_mins:
                        best_by_uid[p_uid] = (row_year, kind_priority, row)
                else:
                    if game_date and game_date.month in (7, 8, 9, 10) and old_mins > 900 and 0 < new_mins <= 900:
                        best_by_uid[p_uid] = (row_year, kind_priority, row)
                    elif new_mins > old_mins:
                        best_by_uid[p_uid] = (row_year, kind_priority, row)

    def _scan_stream(stream: Any) -> None:
        nonlocal timed_out
        seen_count = 0
        for row in stream:
            seen_count += 1
            if (seen_count & 255) == 0 and (time.monotonic() - t0) >= SEASON_STATS_BUDGET_SEC:
                timed_out = True
                break
            # O(1) set lookup immediately at top of loop
            if getattr(row, "player_uid", None) not in all_stat_uids:
                continue
            _consume_stat_row(row)
            if not loans_out_uids and len(league_matched_uids) >= len(squad_uids):
                break

    if _is_fm27_27_1_unsupported_stats_build(save):
        _STATE["squad_pindex_map"] = {}
        _record_warning(
            "player_season_stats: fast-path skipped on FM27 27.1 build (upstream fmsave layout check); using recent match stats fallback"
        )
        _STATE["step_timings_ms"]["step_4_1_season_stats"] = 0
        return json.dumps({
            "skipped": True,
            "fastPathSkipped": True,
            "matched": 0,
            "squadCount": len(squad_uids),
            "elapsedSec": 0.0,
            "elapsedMs": 0,
            "timedOut": False,
        })

    try:
        fast_rows = _extract_club_season_stats_fast(save)
        if fast_rows is not None:
            for row in fast_rows:
                _consume_stat_row(row)
        else:
            primary_iter, fallback_table, used_scoped = _open_table_stream(
                save,
                "player_season_stats",
                club_uid=club_uid,
                squad_uids=all_stat_uids,
                try_where_club=True,
            )
            if primary_iter is not None:
                try:
                    _scan_stream(primary_iter)
                except Exception:
                    if fallback_table is not None and not timed_out:
                        _scan_stream(fallback_table)
                else:
                    if (
                        used_scoped
                        and not best_by_uid
                        and not best_loan_by_uid
                        and fallback_table is not None
                        and not timed_out
                        and (time.monotonic() - t0) < SEASON_STATS_BUDGET_SEC
                    ):
                        _scan_stream(fallback_table)
                    elif (
                        used_scoped
                        and loans_out_uids
                        and any(u not in best_loan_by_uid for u in loans_out_uids)
                        and fallback_table is not None
                        and not timed_out
                        and (time.monotonic() - t0) < SEASON_STATS_BUDGET_SEC
                    ):
                        # R158: club-scoped streams miss rows logged at the
                        # loan club, so rescan unscoped for loaned-out players.
                        _scan_stream(fallback_table)

        if timed_out:
            warning_msg = (
                f"player_season_stats: {SEASON_STATS_BUDGET_SEC:.0f}s budget reached "
                f"({len(best_by_uid)}/{len(squad_uids)} players matched; squad & attributes intact)"
            )
            _STATE["warnings"].append(warning_msg)
    except Exception as exc:
        warning_msg = f"player_season_stats: {type(exc).__name__}"
        _STATE["warnings"].append(warning_msg)

    stats_by_uid = {uid: triple[2] for uid, triple in best_by_uid.items()}
    matched = 0
    for p in players_out:
        st = stats_by_uid.get(p["uid"])
        if not st:
            continue
        matched += 1
        mins = int(st.minutes) if getattr(st, "minutes", None) is not None else 0
        per90 = (90.0 / mins) if mins > 0 else 0.0
        starts = int(st.starts) if getattr(st, "starts", None) is not None else 0
        subs = int(st.substitute_appearances) if getattr(st, "substitute_appearances", None) is not None else 0
        hdr_att = getattr(st, "aerial_challenges_attempted", 0) or 0
        hdr_won = getattr(st, "headers_won", 0) or 0
        tck_att = getattr(st, "tackles_attempted", 0) or 0
        tck_won = getattr(st, "tackles_completed", 0) or 0

        p["apps"] = f"{starts} ({subs})" if subs > 0 else str(starts)
        p["subApps"] = subs
        p["minutes"] = mins
        p["rating"] = round(float(st.average_rating), 2) if getattr(st, "average_rating", None) else None
        p["goals"] = int(getattr(st, "goals", 0) or 0)
        p["xG"] = round(float(getattr(st, "expected_goals", 0.0) or 0.0), 2)
        p["xGPer90"] = round(float(getattr(st, "expected_goals", 0.0) or 0.0) * per90, 2)
        p["assists"] = int(getattr(st, "assists", 0) or 0)
        p["xA"] = round(float(getattr(st, "expected_assists", 0.0) or 0.0), 2)
        p["xAPer90"] = round(float(getattr(st, "expected_assists", 0.0) or 0.0) * per90, 2)
        p["drbPer90"] = round(float(getattr(st, "dribbles", 0) or 0) * per90, 2)
        p["prPassesPer90"] = round(float(getattr(st, "progressive_passes", 0) or 0) * per90, 2)
        p["hdrPct"] = round((hdr_won / hdr_att) * 100) if hdr_att > 0 else 0
        p["intPer90"] = round(float(getattr(st, "interceptions", 0) or 0) * per90, 2)
        p["tckPct"] = round((tck_won / tck_att) * 100) if tck_att > 0 else 0
        p["distanceKm"] = round(float(getattr(st, "distance_km", 0.0) or 0.0), 1)
        p["yellowCards"] = int(getattr(st, "yellow_cards", 0) or 0)
        p["redCards"] = int(getattr(st, "red_cards", 0) or 0)
        raw_xgp = getattr(st, "expected_goals_prevented", None)
        p["xGPrevented"] = (
            round(float(raw_xgp), 2)
            if isinstance(raw_xgp, (int, float))
            else None
        )
        saves_parts = [
            getattr(st, k, None)
            for k in ("saves_held", "saves_parried", "saves_tipped")
        ]
        p["savesTotal"] = (
            sum(int(v) for v in saves_parts if isinstance(v, (int, float)))
            if any(isinstance(v, (int, float)) for v in saves_parts)
            else None
        )
        raw_pa = getattr(st, "pressures_attempted", None)
        raw_pc = getattr(st, "pressures_completed", None)
        if isinstance(raw_pa, (int, float)) and raw_pa > 0:
            pa_int = int(raw_pa)
            pc_int = int(raw_pc) if isinstance(raw_pc, (int, float)) else None
            p["pressuresAttempted"] = pa_int
            p["pressuresCompleted"] = pc_int
            p["pressuresPer90"] = round(float(pa_int) * per90, 2) if mins > 0 else None
            p["pressureSuccessPct"] = (
                round((float(pc_int) / float(pa_int)) * 100)
                if pc_int is not None and pa_int > 0
                else None
            )
        else:
            p["pressuresAttempted"] = None
            p["pressuresCompleted"] = None
            p["pressuresPer90"] = None
            p["pressureSuccessPct"] = None

    for lo in loans_out:
        loan_pair = best_loan_by_uid.get(lo["uid"])
        if not loan_pair:
            continue
        st_lo = loan_pair[1]
        matched += 1
        mins = int(st_lo.minutes) if getattr(st_lo, "minutes", None) is not None else 0
        starts = int(st_lo.starts) if getattr(st_lo, "starts", None) is not None else 0
        subs = int(st_lo.substitute_appearances) if getattr(st_lo, "substitute_appearances", None) is not None else 0
        raw_rat = getattr(st_lo, "average_rating", None)
        lo["apps"] = f"{starts} ({subs})" if subs > 0 else str(starts)
        lo["starts"] = starts
        lo["subApps"] = subs
        lo["minutes"] = mins
        lo["rating"] = round(float(raw_rat), 2) if isinstance(raw_rat, (int, float)) and raw_rat > 0 else None
        lo["goals"] = int(getattr(st_lo, "goals", 0) or 0)
        lo["assists"] = int(getattr(st_lo, "assists", 0) or 0)
        lo["statsSource"] = "Season Stats"

    players_out.sort(
        key=lambda x: (x["teamSlot"] or 0, -(x["minutes"] or 0), -(x.get("abilityStars") or 0))
    )
    _reconcile_player_match_stats_with_season_stats()
    _STATE["squad_pindex_map"] = {}
    del best_by_uid, best_loan_by_uid, stats_by_uid, league_matched_uids
    gc.collect()
    elapsed_ms = _record_step_timing("step_4_1_season_stats", t0)
    return json.dumps({
        "matchedStats": matched,
        "elapsedSec": round(time.monotonic() - t0, 2),
        "elapsedMs": elapsed_ms,
        "timedOut": timed_out,
        "warning": warning_msg,
    })


def _reconcile_player_match_stats_with_season_stats() -> dict[str, list[dict[str, Any]]]:
    """Strip 0-minute players' Last-5 ratings and non-competitive competition IDs once
    competitive season stats are available, without needing a second game_db pass."""
    raw_stats = _STATE.get("player_match_stats_raw")
    if not isinstance(raw_stats, dict):
        return _STATE.get("player_match_stats") or {}

    players_out = _STATE.get("players_out") or []
    loans_out = _STATE.get("loans_out") or []
    season_mins_by_uid = {str(p["uid"]): int(p.get("minutes") or 0) for p in players_out}
    for lo in loans_out:
        season_mins_by_uid.setdefault(str(lo["uid"]), int(lo.get("minutes") or 0))
    any_squad_season_stats = any(m > 0 for m in season_mins_by_uid.values())
    non_comp_ids: set[int] = set()
    if any_squad_season_stats:
        club_div_id = _STATE.get("club_division_id")
        comp_name_map = _STATE.get("comp_name_by_id") or {}
        for uid_key, items in raw_stats.items():
            if season_mins_by_uid.get(uid_key, 0) == 0:
                for it in items:
                    cid = it.get("_compId")
                    if cid is not None and cid != club_div_id and cid not in comp_name_map:
                        non_comp_ids.add(cid)

    cleaned_match_stats: dict[str, list[dict[str, Any]]] = {}
    for uid_key, items in raw_stats.items():
        if any_squad_season_stats and season_mins_by_uid.get(uid_key, 0) == 0:
            continue
        filtered = []
        for it in items:
            cid = it.get("_compId")
            if cid is not None and cid in non_comp_ids:
                continue
            clean_item = {k: v for k, v in it.items() if k != "_compId"}
            filtered.append(clean_item)
        if filtered:
            filtered.sort(key=lambda x: x.get("date") or "")
            cleaned_match_stats[uid_key] = filtered[-5:]

    for p in players_out:
        uid_key = str(p["uid"])
        if uid_key in cleaned_match_stats:
            p["last5Ratings"] = cleaned_match_stats[uid_key]
        else:
            p.pop("last5Ratings", None)

    for lo in loans_out:
        uid_key = str(lo["uid"])
        if uid_key in cleaned_match_stats:
            lo["last5Ratings"] = cleaned_match_stats[uid_key]
        else:
            lo.pop("last5Ratings", None)

    _STATE["player_match_stats"] = cleaned_match_stats
    if any_squad_season_stats:
        _STATE.pop("player_match_stats_raw", None)
    return cleaned_match_stats


def step_4_2_player_match_stats(fast_sync: bool | None = None) -> str:
    """Step 4/6 (2/4): Club-scoped player_match_stats (Last-5 Form ratings) —
    uses club-scoped byte-window direct decode (~47 players) with lazy-stream fallback.
    Skipped immediately when fast_sync=True."""
    use_fast = _STATE.get("fast_sync", False) if fast_sync is None else bool(fast_sync)
    if use_fast:
        _STATE["player_match_stats"] = {}
        _STATE.pop("player_match_stats_raw", None)
        _record_fast_sync_skip_note()
        _STATE["step_timings_ms"]["step_4_2_player_match_stats"] = 0
        gc.collect()
        return json.dumps({"skipped": True, "formPlayers": 0, "elapsedSec": 0.0, "elapsedMs": 0, "timedOut": False})

    save = _STATE["save"]
    club_uid = _STATE["club_uid"]
    squad_uids = _STATE["squad_uids"]
    loans_out_uids = _STATE.get("loans_out_uids") or set()
    all_pms_uids = set(squad_uids or ()) | set(loans_out_uids)
    t0 = time.monotonic()
    if not all_pms_uids or save is None:
        return json.dumps({"skipped": False, "formPlayers": 0, "elapsedSec": 0.0, "timedOut": False})

    player_match_stats: dict[str, list[dict[str, Any]]] = {}
    timed_out = False
    warning_msg: str | None = None
    game_date = _STATE.get("game_date")
    season_start = (
        date(game_date.year if game_date.month >= 7 else game_date.year - 1, 7, 1)
        if isinstance(game_date, date)
        else None
    )
    comp_name_map = _STATE.get("comp_name_by_id") or {}
    _NON_COMP_TOKENS = (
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

    def _consume_pms(stat: Any) -> None:
        p_uid = _int(getattr(stat, "player_uid", None))
        if p_uid not in all_pms_uids:
            return
        if not getattr(stat, "has_stats", True):
            return
        stat_date = getattr(stat, "date", None)
        if season_start is not None and isinstance(stat_date, date) and stat_date < season_start:
            return
        is_comp = getattr(stat, "is_competitive", True)
        kind_str = str(getattr(stat, "kind", "")).lower()
        comp_id = getattr(stat, "competition_id", None)
        comp_name_lower = str(
            getattr(stat, "competition_name", None)
            or comp_name_map.get(comp_id, "")
            or ""
        ).lower()
        if (
            not is_comp
            or any(tok in kind_str for tok in _NON_COMP_TOKENS)
            or any(tok in comp_name_lower for tok in _NON_COMP_TOKENS)
        ):
            return
        rating_v = _float(getattr(stat, "rating", None) or getattr(stat, "match_rating", None), None)
        if rating_v is None or rating_v <= 0:
            return
        opp_name = (
            getattr(stat, "opponent_club_name", None)
            or getattr(stat, "opponent_club_short_name", None)
            or getattr(stat, "opponent_name", None)
            or ""
        )
        uid_key = str(p_uid)
        pms_entry: dict[str, Any] = {
            "date": _iso(stat_date) or "",
            "rating": round(rating_v, 2),
            "goals": _int(getattr(stat, "goals", None), 0) or 0,
            "assists": _int(getattr(stat, "assists", None), 0) or 0,
            "opponent": str(opp_name),
            "minutes": _int(getattr(stat, "minutes", None), 0) or 0,
            "_compId": comp_id,
        }
        pos_code = _format_match_position_code(raw_pos=getattr(stat, "position", None))
        if pos_code:
            pms_entry["position"] = pos_code
        player_match_stats.setdefault(uid_key, []).append(pms_entry)

    def _scan_pms(stream: Any) -> None:
        nonlocal timed_out
        seen = 0
        for row in stream:
            seen += 1
            if (seen & 255) == 0 and (time.monotonic() - t0) >= PLAYER_MATCH_STATS_BUDGET_SEC:
                timed_out = True
                break
            if getattr(row, "player_uid", None) not in all_pms_uids:
                continue
            _consume_pms(row)

    try:
        fast_pms = _extract_club_match_stats_fast(save)
        if fast_pms is not None:
            player_match_stats = fast_pms
        else:
            primary_iter, fallback_table, used_scoped = _open_table_stream(
                save,
                "player_match_stats",
                club_uid=club_uid,
                squad_uids=all_pms_uids,
                try_where_club=True,
            )
            if primary_iter is not None:
                try:
                    _scan_pms(primary_iter)
                except Exception:
                    if fallback_table is not None and not timed_out:
                        _scan_pms(fallback_table)
                else:
                    if (
                        used_scoped
                        and not player_match_stats
                        and fallback_table is not None
                        and not timed_out
                        and (time.monotonic() - t0) < PLAYER_MATCH_STATS_BUDGET_SEC
                    ):
                        _scan_pms(fallback_table)

        if timed_out:
            warning_msg = (
                f"player_match_stats: {PLAYER_MATCH_STATS_BUDGET_SEC:.0f}s budget reached "
                f"(Last-5 form captured for {len(player_match_stats)} players; continuing)"
            )
            _STATE["warnings"].append(warning_msg)
    except Exception as exc:
        warning_msg = f"player_match_stats: {type(exc).__name__}"
        _STATE["warnings"].append(warning_msg)

    _STATE["player_match_stats_raw"] = player_match_stats
    cleaned = _reconcile_player_match_stats_with_season_stats()
    for lo in _STATE.get("loans_out") or []:
        if (lo.get("minutes") or 0) == 0:
            rows = cleaned.get(str(lo["uid"])) or []
            if rows:
                mins_sum = sum(int(r.get("minutes") or 0) for r in rows)
                ratings = [float(r["rating"]) for r in rows if isinstance(r.get("rating"), (int, float)) and r["rating"] > 0]
                lo["starts"] = len(rows)
                lo["apps"] = str(len(rows))
                lo["minutes"] = mins_sum
                lo["goals"] = sum(int(r.get("goals") or 0) for r in rows)
                lo["assists"] = sum(int(r.get("assists") or 0) for r in rows)
                lo["rating"] = round(sum(ratings) / len(ratings), 2) if ratings else None
                lo["statsSource"] = "From Recent Matches"
    form_count = len(cleaned)
    _STATE["squad_match_windows"] = {}
    del player_match_stats
    gc.collect()
    elapsed_ms = _record_step_timing("step_4_2_player_match_stats", t0)
    return json.dumps({
        "skipped": False,
        "formPlayers": form_count,
        "elapsedSec": round(time.monotonic() - t0, 2),
        "elapsedMs": elapsed_ms,
        "timedOut": timed_out,
        "warning": warning_msg,
    })


def step_4_3_season_history(fast_sync: bool | None = None) -> str:
    """Step 4/6 (3/4): Club-scoped player_season_history — uses direct archive decode
    (~47 players, < 1s, zero game_db re-open) with lazy-stream fallback.
    Skipped immediately when fast_sync=True."""
    use_fast = _STATE.get("fast_sync", False) if fast_sync is None else bool(fast_sync)
    if use_fast:
        _STATE["player_season_history"] = {}
        _STATE["squad_season_players_by_uid"] = {}
        _STATE["squad_history_selectors"] = {}
        _STATE["squad_omitted_history_selectors"] = frozenset()
        _STATE["club_index_refs"] = None
        _record_fast_sync_skip_note()
        _STATE["step_timings_ms"]["step_4_3_season_history"] = 0
        gc.collect()
        return json.dumps({"skipped": True, "historyPlayers": 0, "elapsedSec": 0.0, "elapsedMs": 0, "timedOut": False})

    save = _STATE["save"]
    club_uid = _STATE["club_uid"]
    squad_uids = _STATE["squad_uids"]
    players_out = _STATE["players_out"]
    t0 = time.monotonic()
    if not squad_uids or save is None:
        return json.dumps({"skipped": False, "historyPlayers": 0, "elapsedSec": 0.0, "timedOut": False})

    season_history: dict[str, list[dict[str, Any]]] = {}
    timed_out = False
    warning_msg: str | None = None

    def _scan_psh(stream: Any) -> None:
        nonlocal timed_out
        seen = 0
        raw_by_uid: dict[str, list[tuple[int, str, str, int, int, int, int, float]]] = {}
        for h in stream:
            seen += 1
            if (seen & 255) == 0 and (time.monotonic() - t0) >= SEASON_HISTORY_BUDGET_SEC:
                timed_out = True
                break
            p_uid = _int(getattr(h, "player_uid", None))
            if p_uid not in squad_uids:
                continue
            uid_key = str(p_uid)
            kind_val = _normalize_stat_kind(getattr(h, "kind", ""))
            apps_val = _int(getattr(h, "apps", None) or getattr(h, "appearances", None), None)
            if apps_val is None:
                apps_val = (_int(getattr(h, "starts", None), 0) or 0) + (_int(getattr(h, "substitute_appearances", None), 0) or 0)
            rated_apps = _int(getattr(h, "rated_appearances", None), 0) or 0
            raw_yr = getattr(h, "season_year", None) or getattr(h, "year", None) or getattr(h, "season", None)
            yr_num = _int(str(raw_yr)[:4], 0) if raw_yr is not None else 0
            raw_by_uid.setdefault(uid_key, []).append((
                yr_num or 0,
                str(getattr(h, "club_name", None) or "Club"),
                kind_val,
                apps_val,
                rated_apps,
                _int(getattr(h, "goals", None), 0) or 0,
                _int(getattr(h, "assists", None), 0) or 0,
                _float(getattr(h, "avg_rating", None) or getattr(h, "average_rating", None), 0.0) or 0.0,
            ))
        for uid_key, rlist in raw_by_uid.items():
            merged = _aggregate_competitive_season_history(rlist)
            if merged:
                season_history[uid_key] = merged

    try:
        fast_psh = _extract_club_season_history_fast(save)
        if fast_psh is not None:
            season_history = fast_psh
        elif _IS_PYODIDE:
            # On browser Pyodide, falling back to a full global stream scan of
            # player_season_history can exceed the 300s ceiling on large saves.
            warning_msg = (
                "player_season_history: skipped slow global fallback in browser mode "
                "(preserved squad & all other tables)"
            )
            _STATE["warnings"].append(warning_msg)
        else:
            primary_iter, fallback_table, used_scoped = _open_table_stream(
                save,
                "player_season_history",
                club_uid=club_uid,
                squad_uids=squad_uids,
                try_where_club=False,
            )
            if primary_iter is not None:
                try:
                    _scan_psh(primary_iter)
                except Exception:
                    if fallback_table is not None and not timed_out:
                        _scan_psh(fallback_table)
                else:
                    if (
                        used_scoped
                        and not season_history
                        and fallback_table is not None
                        and not timed_out
                        and (time.monotonic() - t0) < SEASON_HISTORY_BUDGET_SEC
                    ):
                        _scan_psh(fallback_table)

        if timed_out:
            warning_msg = (
                f"player_season_history: {SEASON_HISTORY_BUDGET_SEC:.0f}s budget reached "
                f"(career history captured for {len(season_history)} players; continuing)"
            )
            _STATE["warnings"].append(warning_msg)
    except Exception as exc:
        warning_msg = f"player_season_history: {type(exc).__name__}"
        _STATE["warnings"].append(warning_msg)

    for p in players_out:
        uid_key = str(p["uid"])
        if uid_key in season_history:
            p["seasonHistory"] = season_history[uid_key]

    _STATE["player_season_history"] = season_history
    _STATE["squad_season_players_by_uid"] = {}
    _STATE["squad_history_selectors"] = {}
    _STATE["squad_omitted_history_selectors"] = frozenset()
    _STATE["club_index_refs"] = None
    history_count = len(season_history)
    del season_history
    gc.collect()
    elapsed_ms = _record_step_timing("step_4_3_season_history", t0)
    return json.dumps({
        "skipped": False,
        "historyPlayers": history_count,
        "elapsedSec": round(time.monotonic() - t0, 2),
        "elapsedMs": elapsed_ms,
        "timedOut": timed_out,
        "warning": warning_msg,
    })


def step_4_4_contracts_and_suspensions(fast_sync: bool | None = None) -> str:
    """Step 4/6 (4/4): Backfill missing contract clauses & global suspensions lazily
    (after direct p.contract / p.suspensions reads in Step 2/6) with early exit once all
    squad UIDs are resolved, 8.0s hard cap, and GC cleanup. In Fast Sync, retains direct
    p.contract / p.suspensions without querying global tables."""
    use_fast = _STATE.get("fast_sync", False) if fast_sync is None else bool(fast_sync)
    if use_fast:
        _record_fast_sync_skip_note()
        _STATE["step_timings_ms"]["step_4_4_contracts_and_suspensions"] = 0
        gc.collect()
        return json.dumps({
            "skippedGlobal": True,
            "contractsEnriched": 0,
            "suspensionsCount": len(_STATE.get("active_suspensions", [])),
            "elapsedSec": 0.0,
            "elapsedMs": 0,
            "timedOut": False,
        })

    save = _STATE["save"]
    club_uid = _STATE["club_uid"]
    squad_uids = _STATE["squad_uids"]
    players_out = _STATE["players_out"]
    t0 = time.monotonic()
    if not squad_uids or save is None:
        return json.dumps({
            "contractsEnriched": 0,
            "suspensionsCount": len(_STATE.get("active_suspensions", [])),
            "elapsedSec": 0.0,
            "timedOut": False,
        })

    # In real fmsave, players(), contracts(), and suspensions() come from ONE unified decode
    # pass in step_players(), so p.contract and p.suspensions already contain 100% of squad
    # contracts and suspensions. Calling save.contracts()/save.suspensions() after step_3_4
    # evicted the player cache would re-parse all 100k+ global players (~42s) for zero new data.
    if (
        (_STATE.get("players_fast_decoded") or _STATE.get("club_index_refs") is not None)
        and not _STATE.get("suspensions_hint_uids")
    ):
        elapsed_ms = _record_step_timing("step_4_4_contracts_and_suspensions", t0)
        return json.dumps({
            "contractsEnriched": 0,
            "suspensionsCount": len(_STATE.get("active_suspensions", [])),
            "elapsedSec": round(time.monotonic() - t0, 2),
            "elapsedMs": elapsed_ms,
            "timedOut": False,
            "warnings": [],
        })

    contracts_enriched = 0
    contracts_timed_out = False
    suspensions_timed_out = False
    warnings_added: list[str] = []

    # 1. Backfill missing contract details only for squad UIDs lacking rich fields from p.contract
    missing_contract_uids: set[int] = set(_STATE.get("missing_contract_uids") or set())
    if missing_contract_uids:
        contracts_budget = min(4.5, CONTRACTS_SUSPENSIONS_BUDGET_SEC * 0.6)
        contract_by_uid: dict[int, Any] = {}
        remaining_uids = set(missing_contract_uids)

        def _scan_contracts(stream: Any) -> None:
            nonlocal contracts_timed_out
            seen = 0
            for row in stream:
                seen += 1
                if (seen & 255) == 0 and (time.monotonic() - t0) >= contracts_budget:
                    contracts_timed_out = True
                    break
                r_puid = _int(_first_attr(row, ("player_uid", "person_uid")), None)
                if r_puid not in remaining_uids:
                    continue
                contract_by_uid[r_puid] = row
                remaining_uids.discard(r_puid)
                if not remaining_uids:
                    break

        try:
            primary_iter, fallback_table, used_scoped = _open_table_stream(
                save,
                "contracts",
                club_uid=club_uid,
                squad_uids=remaining_uids,
                try_where_club=True,
            )
            if primary_iter is not None:
                try:
                    _scan_contracts(primary_iter)
                except Exception:
                    if fallback_table is not None and not contracts_timed_out and remaining_uids:
                        _scan_contracts(fallback_table)
                else:
                    if (
                        used_scoped
                        and not contract_by_uid
                        and fallback_table is not None
                        and not contracts_timed_out
                        and remaining_uids
                        and (time.monotonic() - t0) < contracts_budget
                    ):
                        _scan_contracts(fallback_table)
        except Exception as exc:
            msg = f"contracts: {type(exc).__name__}"
            _STATE["warnings"].append(msg)
            warnings_added.append(msg)

        for p_rec in players_out:
            c_row = contract_by_uid.get(int(p_rec["uid"]))
            if c_row is not None:
                p_rec["contractDetails"] = _extract_contract_details(
                    c_row, is_on_trial=bool(p_rec.get("onTrial"))
                )
                contracts_enriched += 1

        if contracts_timed_out:
            msg = (
                f"contracts: {contracts_budget:.1f}s budget reached "
                f"(enriched {contracts_enriched} missing contracts; baseline p.contract preserved)"
            )
            _STATE["warnings"].append(msg)
            warnings_added.append(msg)

        del contract_by_uid, remaining_uids

    # 2. Enrich suspensions lazily within remaining budget (guarantee at least 3.0s)
    elapsed_so_far = time.monotonic() - t0
    susp_budget = max(3.0, CONTRACTS_SUSPENSIONS_BUDGET_SEC - elapsed_so_far)
    player_name_by_uid = {int(p_rec["uid"]): str(p_rec["name"]) for p_rec in players_out}
    existing_bans = list(_STATE.get("active_suspensions") or [])
    active_suspensions, suspensions_timed_out = _extract_structured_suspensions(
        save,
        club_uid,
        squad_uids,
        player_name_by_uid,
        _STATE.get("comp_name_by_id", {}),
        raw_players=None,
        existing_results=existing_bans,
        budget_sec=susp_budget,
    )
    if suspensions_timed_out:
        msg = (
            f"suspensions: {CONTRACTS_SUSPENSIONS_BUDGET_SEC:.0f}s budget reached "
            f"(captured {len(active_suspensions)} bans; baseline p.suspensions preserved)"
        )
        _STATE["warnings"].append(msg)
        warnings_added.append(msg)

    bans_by_uid: dict[int, list[dict[str, Any]]] = {}
    for ban in active_suspensions:
        bans_by_uid.setdefault(int(ban["playerUid"]), []).append(ban)
    for p_rec in players_out:
        p_bans = bans_by_uid.get(int(p_rec["uid"]), [])
        p_rec["activeSuspensions"] = p_bans
        p_rec["suspensionsCount"] = len(p_bans)

    _STATE["active_suspensions"] = active_suspensions
    del bans_by_uid, player_name_by_uid, existing_bans
    gc.collect()
    elapsed_ms = _record_step_timing("step_4_4_contracts_and_suspensions", t0)
    return json.dumps({
        "contractsEnriched": contracts_enriched,
        "suspensionsCount": len(active_suspensions),
        "elapsedSec": round(time.monotonic() - t0, 2),
        "elapsedMs": elapsed_ms,
        "timedOut": bool(contracts_timed_out or suspensions_timed_out),
        "warnings": warnings_added,
    })


def step_season_stats() -> str:
    """Backwards-compatible Step 4/6 wrapper executing all 4 budget-capped sub-steps sequentially."""
    s1 = json.loads(step_4_1_season_stats())
    s2 = json.loads(step_4_2_player_match_stats())
    s3 = json.loads(step_4_3_season_history())
    s4 = json.loads(step_4_4_contracts_and_suspensions())
    return json.dumps({
        "matchedStats": s1.get("matchedStats", 0),
        "formPlayers": s2.get("formPlayers", 0),
        "historyPlayers": s3.get("historyPlayers", 0),
        "contractsEnriched": s4.get("contractsEnriched", 0),
        "suspensionsCount": s4.get("suspensionsCount", 0),
    })


def step_fixtures(fast_sync: bool | None = None) -> str:
    """Step 5/6 (1/2): Played results, upcoming fixtures, and (Full Sync) club-scoped
    team_match_stats (xG, shots, shots on target, possession)."""
    step_t0 = time.monotonic()
    use_fast = _STATE.get("fast_sync", False) if fast_sync is None else bool(fast_sync)
    save = _STATE["save"]
    club_uid = _STATE["club_uid"]
    game_date = _STATE["game_date"]
    comp_map = _STATE.get("comp_name_by_id", {})

    # Extract club-scoped team_match_stats lazily in Full Sync only (keeps Step 5/6 (1/2) single-table in Fast Sync)
    team_match_stats: list[dict[str, Any]] = []
    tms_by_key: dict[str, dict[str, Any]] = {}
    if not use_fast and club_uid is not None and save is not None:
        tms_rows: list[Any] = []
        primary_iter = None
        fallback_table = None
        used_scoped = False
        if _is_fm27_27_1_unsupported_stats_build(save):
            _record_warning(
                "team_match_stats: fast-path skipped on FM27 27.1 build (upstream fmsave layout check)"
            )
        else:
            tms_t0 = time.monotonic()

            def _scan_tms(stream: Any) -> None:
                seen = 0
                for row in stream:
                    seen += 1
                    if (seen & 255) == 0 and (time.monotonic() - tms_t0) >= PLAYER_MATCH_STATS_BUDGET_SEC:
                        _STATE["warnings"].append(
                            f"team_match_stats: {PLAYER_MATCH_STATS_BUDGET_SEC:.0f}s budget reached ({len(tms_rows)} rows)"
                        )
                        break
                    t_uid = getattr(row, "club_uid", None) or getattr(row, "team_id", None)
                    if t_uid == club_uid:
                        tms_rows.append(row)

            primary_iter, fallback_table, used_scoped = _open_table_stream(
                save,
                "team_match_stats",
                club_uid=club_uid,
                try_where_club=True,
            )
        if primary_iter is not None:
            try:
                _scan_tms(primary_iter)
            except Exception:
                if fallback_table is not None:
                    try:
                        _scan_tms(fallback_table)
                    except Exception:
                        pass
            else:
                if (
                    used_scoped
                    and not tms_rows
                    and fallback_table is not None
                    and (time.monotonic() - tms_t0) < PLAYER_MATCH_STATS_BUDGET_SEC
                ):
                    try:
                        _scan_tms(fallback_table)
                    except Exception:
                        pass

        for t_stat in tms_rows:
            match_id = str(getattr(t_stat, "match_id", None) or getattr(t_stat, "fixture_id", None) or "")
            date_iso = _iso(getattr(t_stat, "date", None)) or ""
            opponent = str(getattr(t_stat, "opponent_name", None) or "Opponent")
            is_home = bool(getattr(t_stat, "is_home", True))
            xg_for = _float(getattr(t_stat, "xg_for", None) or getattr(t_stat, "expected_goals_for", None), None)
            xg_against = _float(getattr(t_stat, "xg_against", None) or getattr(t_stat, "expected_goals_against", None), None)
            shots = _int(getattr(t_stat, "shots", None) or getattr(t_stat, "shots_for", None), None)
            shots_ot = _int(getattr(t_stat, "shots_on_target", None), None)
            poss = _float(getattr(t_stat, "possession", None), None)
            pass_pct = _float(getattr(t_stat, "pass_completion", None), None)

            entry = {
                "matchId": match_id or f"{date_iso}-{opponent}",
                "date": date_iso,
                "opponent": opponent,
                "isHome": is_home,
                "goalsFor": _int(getattr(t_stat, "goals_for", None), 0) or 0,
                "goalsAgainst": _int(getattr(t_stat, "goals_against", None), 0) or 0,
                "xgFor": round(xg_for, 2) if xg_for is not None else None,
                "xgAgainst": round(xg_against, 2) if xg_against is not None else None,
                "shots": shots,
                "shotsOnTarget": shots_ot,
                "possession": round(poss, 1) if poss is not None else None,
                "passCompletion": round(pass_pct, 1) if pass_pct is not None else None,
            }
            team_match_stats.append(entry)
            if match_id:
                tms_by_key[f"id:{match_id}"] = entry
            if date_iso:
                tms_by_key[f"date:{date_iso}"] = entry
            tms_by_key[f"opp:{opponent.lower()}:{is_home}"] = entry

    _STATE["team_match_stats"] = team_match_stats[-30:]

    club_fixtures = []
    if club_uid is not None:
        # Release game_db borrow before span streaming so game_db and span never overlap in RAM.
        _exit_game_db_borrow()
        fast_fixtures = _extract_club_fixtures_fast(save, club_uid)
        if fast_fixtures is not None:
            club_fixtures = fast_fixtures
        else:
            gc.collect()
            try:
                fix_table = save.fixtures()
                # Start the iteration cap AFTER save.fixtures() finishes decompressing/building
                # the table; 45s cap ensures multi-season saves capture all home & away fixtures.
                t_scan = time.monotonic()
                seen = 0
                for f in fix_table:
                    seen += 1
                    if (seen & 511) == 0 and (time.monotonic() - t_scan) > FIXTURES_SCAN_BUDGET_SEC:
                        _STATE["warnings"].append(f"fixtures: {FIXTURES_SCAN_BUDGET_SEC:.0f}s time cap reached")
                        break
                    is_home = (
                        getattr(f, "home_club_uid", None) == club_uid
                        and getattr(f, "home_team_slot", None) in (None, 0)
                    )
                    is_away = (
                        getattr(f, "away_club_uid", None) == club_uid
                        and getattr(f, "away_team_slot", None) in (None, 0)
                    )
                    if is_home or is_away:
                        club_fixtures.append(f)
            except Exception as exc:
                _STATE["warnings"].append(f"fixtures: {type(exc).__name__}")

    club_fixtures.sort(key=lambda f: f.date or date(1900, 1, 1))

    played_matches: list[dict[str, Any]] = []
    upcoming_fixtures: list[dict[str, Any]] = []
    for f in club_fixtures:
        is_home = (f.home_club_uid == club_uid and f.home_team_slot in (None, 0))
        opp_name = f.away_club_name if is_home else f.home_club_name
        comp_id = _int(getattr(f, "competition_id", None))
        comp_name = getattr(f, "competition_name", None) or (comp_map.get(comp_id) if comp_id else None)
        is_friendly_flag = bool(getattr(f, "is_friendly", False))
        if not comp_name:
            if is_friendly_flag or comp_id is None or comp_id == 0:
                fallback_comp = "Friendly"
            else:
                fallback_comp = "Unclassified Match"
        else:
            fallback_comp = comp_name
        if f.played and f.home_goals is not None and f.away_goals is not None and (game_date is None or f.date is None or f.date <= game_date):
            gf = int(f.home_goals if is_home else f.away_goals)
            ga = int(f.away_goals if is_home else f.home_goals)
            res_char = "W" if gf > ga else ("D" if gf == ga else "L")
            date_iso = _iso(f.date)
            fid = str(getattr(f, "id", None) or getattr(f, "match_id", None) or "")
            tms = (
                tms_by_key.get(f"id:{fid}")
                or (tms_by_key.get(f"date:{date_iso}") if date_iso else None)
                or tms_by_key.get(f"opp:{(opp_name or '').lower()}:{is_home}")
            )
            shots_str = None
            if tms and tms.get("shots") is not None:
                shots_str = (
                    f"{tms['shots']} ({tms['shotsOnTarget']})"
                    if tms.get("shotsOnTarget") is not None
                    else str(tms["shots"])
                )
            played_matches.append({
                "matchId": fid or f"{date_iso}-{opp_name}",
                "dateIso": date_iso,
                "dateDmy": _dmy(f.date),
                "competitionId": comp_id,
                "competition": fallback_comp,
                "opponent": opp_name or "Opponent",
                "venue": "H" if is_home else "A",
                "result": res_char,
                "score": f"{gf} - {ga}",
                "xGFor": tms.get("xgFor") if tms else None,
                "xGAgainst": tms.get("xgAgainst") if tms else None,
                "possession": tms.get("possession") if tms else None,
                "passCompletion": tms.get("passCompletion") if tms else None,
                "shotsFor": shots_str,
                "shotsAgainst": None,
                "cccFor": None,
                "cccAgainst": None,
                "distanceKm": None,
            })
        elif not f.played:
            if game_date is None or (f.date is not None and f.date >= game_date):
                upcoming_fixtures.append({
                    "dateIso": _iso(f.date),
                    "dateDmy": _dmy(f.date),
                    "competitionId": comp_id,
                    "competition": fallback_comp,
                    "opponent": opp_name or "Opponent",
                    "venue": "H" if is_home else "A",
                })

    played_matches.reverse()
    _STATE["played_matches"] = played_matches[:15]
    _STATE["upcoming_fixtures"] = upcoming_fixtures[:8]
    elapsed_ms = _record_step_timing("step_5_fixtures", step_t0)

    return json.dumps({
        "playedCount": len(_STATE["played_matches"]),
        "upcomingCount": len(_STATE["upcoming_fixtures"]),
        "teamMatchStatsCount": len(_STATE["team_match_stats"]),
        "elapsedMs": elapsed_ms,
    })


def _extract_club_fixtures_fast(save: Any, club_uid: int | None) -> list[Any] | None:
    """Club-scoped direct fixture extractor: streams span ONCE, filters 123k raw fixtures down
    to ONLY our managed club's ~40 first-team matches BEFORE constructing Fixture objects, and
    attaches exact scores via save._scored_fixtures() using pre-warmed match_summary_scores
    (zero second game_db decompression)."""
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
        stage_index = _STATE.get("prefetched_stage_index") or ctx.stage_index()
        competition_index = _STATE.get("prefetched_competition_index") or ctx.competition_index()
        stadium_index = _STATE.get("prefetched_stadium_index")
        summaries = _STATE.get("prefetched_match_summaries")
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

        # Save kept_records for step_league_table() competition voting (cleared after step_league_table)
        _STATE["span_kept_fixtures"] = kept_records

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

        # Build set of first-team (slot 0 / None) team IDs for our club
        first_team_ids: set[int] = set()
        first_tid = _STATE.get("first_team_id")
        if first_tid is not None:
            first_team_ids.add(int(first_tid))
        for tid, entry in team_to_club.items():
            if entry and entry[0] == club_uid and entry[1] in (None, 0):
                first_team_ids.add(int(tid))
        if not first_team_ids:
            first_team_ids = set(_STATE.get("club_team_ids") or _resolve_club_team_ids(club_index, club_uid))
        if not first_team_ids:
            return None

        # Filter to ONLY our club's fixtures before constructing Fixture dataclasses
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
        _record_fast_fallback("fixtures", exc)
        return None


def _extract_club_team_match_stats_fast(save: Any, first_team_id: int | None) -> list[Any] | None:
    """Club-scoped direct team_match_stats reader: checks header.home_team_id/away_team_id
    immediately before running regex squad framing & stat decoding (~0.8s instead of 14.1s),
    enforcing a wall-clock cap (newest-first), expansion budget, and immediate memory release."""
    ctx = getattr(save, "_context", None)
    if ctx is None or first_team_id is None:
        return None
    try:
        from collections import Counter
        import inspect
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
        # fmsave 0.18.3+ replaced the regex seed_pattern with raw bytes seed_run (layout.anchor_run).
        squads_params = list(inspect.signature(_squads).parameters.keys())
        uses_seed_run = len(squads_params) >= 3 and squads_params[2] == "seed_run"
        seed_arg: Any = (
            layout.anchor_run
            if uses_seed_run
            else re.compile(b"(?=" + re.escape(layout.anchor_run) + b")")
        )
        check_borrowed = not match.exact or not info.known_build

        scan_t0 = time.monotonic()
        framed: list[tuple[Any, bool, dict[str, Any], dict[str, Any]]] = []
        key_counts: Counter[Any] = Counter()
        trailing_walks = 0
        budget_reached = False

        with ctx.section(MATCH_REPORTS_SECTION) as section:
            entries = index_entries(section, layout, info.file_name, check_borrowed=check_borrowed)
            if not isinstance(entries, (list, tuple)):
                entries = list(entries)
            max_expansion = getattr(layout, "maximum_expansion", None)
            max_report_bytes = getattr(layout, "maximum_report_bytes", None)
            expansion_budget = (
                int(max_expansion) * len(section) + int(max_report_bytes)
                if isinstance(max_expansion, int) and isinstance(max_report_bytes, int)
                else None
            )
            expanded_bytes = 0
            view = memoryview(section)
            try:
                # Scan newest entries first so if a massive multi-season save hits the time cap,
                # the most recent matches are guaranteed to be preserved.
                for idx, (start, size) in enumerate(reversed(entries)):
                    if (idx & 255) == 0 and idx > 0 and (time.monotonic() - scan_t0) >= PLAYER_MATCH_STATS_BUDGET_SEC:
                        budget_reached = True
                        break
                    report = _decompress(view[start : start + size], layout)
                    if report is None:
                        continue
                    if expansion_budget is not None:
                        expanded_bytes += len(report)
                        if expanded_bytes > expansion_budget:
                            _record_warning("team_match_stats: decompression expansion budget reached")
                            break
                    header = _header(report, layout)
                    if header is None:
                        continue
                    # Skip all non-club matches BEFORE expensive regex squad framing & stat decoding!
                    if header.home_team_id != first_team_id and header.away_team_id != first_team_id:
                        continue
                    record_layout = next(
                        (cand for prefix, cand in layout.record_variants if report.startswith(prefix)),
                        layout,
                    )
                    squads = _squads(report, record_layout, seed_arg)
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
            _record_warning(
                f"team_match_stats: {PLAYER_MATCH_STATS_BUDGET_SEC:.0f}s budget reached ({len(framed)} recent matches decoded)"
            )
        if trailing_walks > 0:
            _record_warning(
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
        _record_fast_fallback("team_match_stats", exc)
        return None


def step_team_match_stats(fast_sync: bool | None = None) -> str:
    """Stage 4 (Full Sync): Club-scoped team_match_stats (xG, shots, possession, pass %, CCCs)
    paired by (date, home_team_id, away_team_id) enriching played_matches in place."""
    t0 = time.monotonic()
    use_fast = _STATE.get("fast_sync", False) if fast_sync is None else bool(fast_sync)
    if use_fast:
        _record_fast_sync_skip_note()
        _STATE["step_timings_ms"]["step_4_team_match_stats"] = 0
        return json.dumps({"skipped": True, "teamMatchStatsCount": 0, "elapsedMs": 0})

    save = _STATE["save"]
    club_uid = _STATE["club_uid"]
    first_team_id = _STATE.get("first_team_id")
    if _is_fm27_27_1_unsupported_stats_build(save):
        _record_warning(
            "team_match_stats: fast-path skipped on FM27 27.1 build (older fmsave)"
        )
        _STATE["step_timings_ms"]["step_4_team_match_stats"] = 0
        return json.dumps({"skipped": True, "fastPathSkipped": True, "teamMatchStatsCount": 0, "elapsedMs": 0})

    team_match_stats: list[dict[str, Any]] = []
    tms_by_key: dict[str, dict[str, Any]] = {}
    if club_uid is not None and save is not None:
        tms_t0 = time.monotonic()
        grouped_matches: dict[tuple[str, int, int], dict[str, Any]] = {}

        try:
            fast_tms = _extract_club_team_match_stats_fast(save, first_team_id)
            used_fast_tms = fast_tms is not None
            tms_table = fast_tms if used_fast_tms else _safe_call(save.team_match_stats, "team_match_stats", default=None)
            if tms_table is not None:
                seen = 0
                for row in tms_table:
                    seen += 1
                    if not used_fast_tms and (seen & 511) == 0 and (time.monotonic() - tms_t0) >= PLAYER_MATCH_STATS_BUDGET_SEC:
                        _STATE["warnings"].append(
                            f"team_match_stats: {PLAYER_MATCH_STATS_BUDGET_SEC:.0f}s budget reached ({len(grouped_matches)} matches)"
                        )
                        break
                    r_home_tid = _int(getattr(row, "home_team_id", None), None)
                    r_away_tid = _int(getattr(row, "away_team_id", None), None)
                    r_tid = _int(getattr(row, "team_id", None), None)
                    r_club_uid = _int(getattr(row, "club_uid", None), None)

                    is_our_match = False
                    is_our_row = False
                    if first_team_id is not None and (r_home_tid == first_team_id or r_away_tid == first_team_id):
                        is_our_match = True
                        is_our_row = (r_tid == first_team_id)
                    elif r_club_uid == club_uid or (first_team_id is None and r_tid == club_uid):
                        is_our_match = True
                        is_our_row = True

                    if not is_our_match:
                        continue

                    date_iso = _iso(getattr(row, "date", None)) or ""
                    gkey = (date_iso, r_home_tid or 0, r_away_tid or 0)
                    slot = grouped_matches.setdefault(gkey, {"ours": None, "opp": None})
                    if is_our_row:
                        slot["ours"] = row
                    else:
                        slot["opp"] = row
        except Exception as exc:
            _STATE["warnings"].append(f"team_match_stats: {type(exc).__name__}")

        club_name_by_tid = _STATE.get("club_name_by_team_id") or {}
        for (date_iso, _ht, _at), pair in sorted(grouped_matches.items()):
            ours = pair.get("ours")
            opp = pair.get("opp")
            if ours is None:
                continue

            match_id = str(getattr(ours, "match_id", None) or getattr(ours, "fixture_id", None) or f"{date_iso}-{_ht}-{_at}")
            raw_is_home = getattr(ours, "is_home", None)
            if raw_is_home is not None:
                is_home = bool(raw_is_home)
            elif _ht and getattr(ours, "team_id", None) is not None:
                is_home = (_int(getattr(ours, "team_id", None), None) == _ht)
            elif first_team_id is not None and _ht:
                is_home = (first_team_id == _ht)
            else:
                is_home = True
            opp_tid = _at if is_home else _ht
            opponent = str(
                getattr(ours, "opponent_name", None)
                or getattr(ours, "opponent_club_name", None)
                or (club_name_by_tid.get(opp_tid) if opp_tid else None)
                or "Opponent"
            )
            xg_for = _float(
                getattr(ours, "expected_goals", None)
                if getattr(ours, "expected_goals", None) is not None
                else (getattr(ours, "xg_for", None) or getattr(ours, "expected_goals_for", None)),
                None,
            )
            xg_against = _float(
                getattr(opp, "expected_goals", None)
                if opp is not None and getattr(opp, "expected_goals", None) is not None
                else (getattr(ours, "xg_against", None) or getattr(ours, "expected_goals_against", None)),
                None,
            )
            shots = _int(getattr(ours, "shots", None) or getattr(ours, "shots_for", None), None)
            shots_ot = _int(getattr(ours, "shots_on_target", None), None)
            opp_shots = _int(getattr(opp, "shots", None), None) if opp is not None else None
            opp_shots_ot = _int(getattr(opp, "shots_on_target", None), None) if opp is not None else None
            poss = _float(
                getattr(ours, "possession_percent", None)
                if getattr(ours, "possession_percent", None) is not None
                else getattr(ours, "possession", None),
                None,
            )
            passes_att = _int(getattr(ours, "passes_attempted", None), None)
            passes_cmp = _int(getattr(ours, "passes_completed", None), None)
            pass_pct = _float(getattr(ours, "pass_completion", None), None)
            if pass_pct is None and passes_att and passes_att > 0 and passes_cmp is not None:
                pass_pct = (passes_cmp / passes_att) * 100.0
            ccc_for = _int(getattr(ours, "clear_cut_chances", None), None)
            ccc_against = _int(getattr(opp, "clear_cut_chances", None), None) if opp is not None else None
            dist_km = _float(getattr(ours, "distance_km", None), None)

            entry = {
                "matchId": match_id,
                "date": date_iso,
                "opponent": opponent,
                "isHome": is_home,
                "goalsFor": _int(getattr(ours, "goals_for", 0), 0) or 0,
                "goalsAgainst": _int(getattr(ours, "goals_against", 0), 0) or 0,
                "xgFor": round(xg_for, 2) if xg_for is not None else None,
                "xgAgainst": round(xg_against, 2) if xg_against is not None else None,
                "shots": shots,
                "shotsOnTarget": shots_ot,
                "oppShots": opp_shots,
                "oppShotsOnTarget": opp_shots_ot,
                "possession": round(poss, 1) if poss is not None else None,
                "passCompletion": round(pass_pct, 1) if pass_pct is not None else None,
                "cccFor": ccc_for,
                "cccAgainst": ccc_against,
                "distanceKm": round(dist_km, 1) if dist_km is not None else None,
            }
            team_match_stats.append(entry)
            if match_id:
                tms_by_key[f"id:{match_id}"] = entry
            if date_iso:
                tms_by_key[f"date:{date_iso}:{is_home}"] = entry
                tms_by_key[f"date:{date_iso}"] = entry
            tms_by_key[f"opp:{opponent.lower()}:{is_home}"] = entry

    _STATE["team_match_stats"] = team_match_stats[-30:]

    # Enrich already-extracted played_matches in place
    for pm in _STATE.get("played_matches", []):
        fid = str(pm.get("matchId") or "")
        date_iso = pm.get("dateIso") or ""
        opp_name = (pm.get("opponent") or "").lower()
        is_home = pm.get("venue") == "H"
        tms = (
            (tms_by_key.get(f"id:{fid}") if fid else None)
            or (tms_by_key.get(f"date:{date_iso}:{is_home}") if date_iso else None)
            or (tms_by_key.get(f"date:{date_iso}") if date_iso else None)
            or tms_by_key.get(f"opp:{opp_name}:{is_home}")
        )
        if not tms:
            continue
        if pm.get("xGFor") is None and tms.get("xgFor") is not None:
            pm["xGFor"] = tms["xgFor"]
        if pm.get("xGAgainst") is None and tms.get("xgAgainst") is not None:
            pm["xGAgainst"] = tms["xgAgainst"]
        if pm.get("possession") is None and tms.get("possession") is not None:
            pm["possession"] = tms["possession"]
        if pm.get("passCompletion") is None and tms.get("passCompletion") is not None:
            pm["passCompletion"] = tms["passCompletion"]
        if pm.get("shotsFor") is None and tms.get("shots") is not None:
            pm["shotsFor"] = (
                f"{tms['shots']} ({tms['shotsOnTarget']})"
                if tms.get("shotsOnTarget") is not None
                else str(tms["shots"])
            )
        if pm.get("shotsAgainst") is None and tms.get("oppShots") is not None:
            pm["shotsAgainst"] = (
                f"{tms['oppShots']} ({tms['oppShotsOnTarget']})"
                if tms.get("oppShotsOnTarget") is not None
                else str(tms["oppShots"])
            )
        if pm.get("cccFor") is None and tms.get("cccFor") is not None:
            pm["cccFor"] = tms["cccFor"]
        if pm.get("cccAgainst") is None and tms.get("cccAgainst") is not None:
            pm["cccAgainst"] = tms["cccAgainst"]
        if pm.get("distanceKm") is None and tms.get("distanceKm") is not None:
            pm["distanceKm"] = tms["distanceKm"]

    gc.collect()
    elapsed_ms = _record_step_timing("step_4_team_match_stats", t0)
    return json.dumps({
        "skipped": False,
        "teamMatchStatsCount": len(team_match_stats),
        "elapsedMs": elapsed_ms,
    })


def _enrich_played_matches_extra_time(
    played_matches: list[dict[str, Any]],
    player_match_stats: Mapping[Any, Any] | None,
) -> None:
    """Flag played matches that went to extra time (AET) when any squad player
    logged >= 100 minutes on that exact match date in player_match_stats.

    fmsave 0.14.9 does not decode extra-time or penalty-shootout bytes on Fixture
    records; player match minutes (>90, typically 105-120) are the only verified
    in-save signal for extra time. Never invents True without >= 100 minutes."""
    if not played_matches or not player_match_stats:
        return
    aet_by_date: dict[str, set[str]] = {}
    for entries in player_match_stats.values():
        if not isinstance(entries, list):
            continue
        for entry in entries:
            if not isinstance(entry, dict):
                continue
            mins = _int(entry.get("minutes"), 0) or 0
            if mins < 100:
                continue
            date_iso = str(entry.get("date") or "").strip()
            if not date_iso:
                continue
            opp = str(entry.get("opponent") or "").strip().lower()
            aet_by_date.setdefault(date_iso, set()).add(opp)
    if not aet_by_date:
        return
    for pm in played_matches:
        date_iso = str(pm.get("dateIso") or "").strip()
        if not date_iso or date_iso not in aet_by_date:
            continue
        opps = aet_by_date[date_iso]
        pm_opp = str(pm.get("opponent") or "").strip().lower()
        if (
            "" in opps
            or not pm_opp
            or any(o == pm_opp or (len(o) >= 4 and (o in pm_opp or pm_opp in o)) for o in opps)
        ):
            pm["wentToExtraTime"] = True


def _build_current_payload() -> dict[str, Any]:
    """Assemble a clean JSON-serializable payload from current _STATE without closing the save.
    Used for Progressive Checkpoint Recovery (Stages 1-3) and finalization.
    Strictly contains ZERO raw CA/PA or raw hidden integers."""
    _enrich_played_matches_extra_time(
        _STATE.get("played_matches") or [],
        _STATE.get("player_match_stats"),
    )
    players_out = _STATE["players_out"]
    senior_count = 0
    youth_reserve_count = 0
    for p in players_out:
        sq = str(p.get("squadTier") or p.get("squad") or "").lower()
        team_slot = _int(p.get("teamSlot"), 0) or 0
        if team_slot > 0 or any(tok in sq for tok in ("u18", "u19", "u21", "u23", "youth", "reserve", "b team", "b-team", "jong")):
            youth_reserve_count += 1
        else:
            senior_count += 1

    tactics_list = _STATE.get("tactics") or []
    tactic_instr_count = 0
    for tac in tactics_list:
        if isinstance(tac, dict):
            ti = tac.get("teamInstructions") or {}
            tactic_instr_count += (
                len(ti.get("inPossession") or [])
                + len(ti.get("inTransition") or [])
                + len(ti.get("outOfPossession") or [])
            )
            for sl in tac.get("slots") or []:
                if isinstance(sl, dict):
                    tactic_instr_count += len(sl.get("inPossessionInstructions") or []) + len(sl.get("outOfPossessionInstructions") or [])

    gov_state = _STATE.get("governance") or {}
    set_pieces_obj = _STATE.get("set_pieces") or {}
    set_piece_count = (
        len(set_pieces_obj.get("routines") or [])
        if isinstance(set_pieces_obj, dict)
        else (len(set_pieces_obj) if isinstance(set_pieces_obj, list) else 0)
    )

    extraction_manifest = {
        "seniorSquad": senior_count,
        "youthReserves": youth_reserve_count,
        "totalPlayers": len(players_out),
        "shortlistScouted": len(_STATE.get("recruitment_targets") or []),
        "staff": len(_STATE.get("staff_out") or []),
        "playedMatches": len(_STATE.get("played_matches") or []),
        "upcomingFixtures": len(_STATE.get("upcoming_fixtures") or []),
        "activeInjuries": len(_STATE.get("active_injuries") or []),
        "activeSuspensions": len(_STATE.get("active_suspensions") or []),
        "playerMatchStats": len(_STATE.get("player_match_stats") or {}),
        "playerSeasonHistory": len(_STATE.get("player_season_history") or {}),
        "teamMatchStats": len(_STATE.get("team_match_stats") or {}),
        "tactics": len(tactics_list),
        "tacticInstructionsCount": tactic_instr_count,
        "squadPlannerSlots": len(_STATE.get("squad_planner") or []),
        "setPieceRoutines": set_piece_count,
        "mentoringGroups": len(_STATE.get("mentoring") or []),
        "sponsorships": len(_STATE.get("sponsorships") or []),
        "hasFinances": _STATE.get("finances") is not None,
        "hasLeagueStanding": _STATE.get("league_standing") is not None,
        "hasManagerContract": bool((gov_state.get("managerContract") or {}).get("available")),
        "hasBoardConfidence": bool((gov_state.get("boardConfidence") or {}).get("available")),
        "hasSupporterConfidence": bool((gov_state.get("supporterConfidence") or {}).get("available")),
        "hasBoardObjectives": len(gov_state.get("boardObjectives") or []) > 0,
        "promisesCount": len(gov_state.get("clubPromises") or []),
        "boardRequestsCount": len(gov_state.get("boardRequests") or []),
        "pendingContractRenewalsCount": len(gov_state.get("pendingContractRenewals") or []),
        "agentContractDiscussionsCount": len(gov_state.get("agentContractDiscussions") or []),
        "hasCaptaincy": bool(
            isinstance(gov_state.get("captaincy"), dict)
            and (
                gov_state["captaincy"].get("captainUid") is not None
                or gov_state["captaincy"].get("viceCaptainUid") is not None
            )
        ),
        "scoutingKnowledgeStaffCount": sum(
            1
            for st in (_STATE.get("staff_out") or [])
            if isinstance(st, dict)
            and isinstance(st.get("scoutingKnowledge"), list)
            and len(st["scoutingKnowledge"]) > 0
        ),
        "warningsCount": len(_STATE.get("warnings") or []),
        "fastSync": bool(_STATE.get("fast_sync", False)),
    }

    # Enrich fmsave 0.15.0+ / 0.18.0 governance player names from decoded squad players
    player_name_by_uid: dict[int, str] = {
        int(p["uid"]): str(p["name"])
        for p in players_out
        if isinstance(p, dict) and p.get("uid") is not None and p.get("name")
    }
    if isinstance(gov_state.get("clubPromises"), list):
        for pr in gov_state["clubPromises"]:
            if isinstance(pr, dict) and not pr.get("targetName") and pr.get("playerUid") is not None:
                resolved = player_name_by_uid.get(int(pr["playerUid"]))
                if resolved:
                    pr["targetName"] = resolved
    for gov_key in ("pendingContractRenewals", "agentContractDiscussions"):
        if isinstance(gov_state.get(gov_key), list):
            for entry in gov_state[gov_key]:
                if isinstance(entry, dict) and not entry.get("playerName") and entry.get("playerUid") is not None:
                    resolved = player_name_by_uid.get(int(entry["playerUid"]))
                    if resolved:
                        entry["playerName"] = resolved
    cap_state = gov_state.get("captaincy")
    if isinstance(cap_state, dict):
        if not cap_state.get("captainName") and cap_state.get("captainUid") is not None:
            resolved_cap = player_name_by_uid.get(int(cap_state["captainUid"]))
            if resolved_cap:
                cap_state["captainName"] = resolved_cap
        if not cap_state.get("viceCaptainName") and cap_state.get("viceCaptainUid") is not None:
            resolved_vc = player_name_by_uid.get(int(cap_state["viceCaptainUid"]))
            if resolved_vc:
                cap_state["viceCaptainName"] = resolved_vc

    # Enrich fmsave 0.15.0 training.coachAssignments staffName from decoded club staff
    staff_out = _STATE.get("staff_out", [])
    staff_name_by_uid: dict[int, str] = {
        int(st["uid"]): str(st["name"])
        for st in staff_out
        if isinstance(st, dict) and st.get("uid") is not None and st.get("name")
    }
    mgr_uid = _STATE.get("manager_staff_uid")
    mgr_name = (gov_state.get("managerContract") or {}).get("managerName")
    if mgr_uid is not None and mgr_name:
        staff_name_by_uid.setdefault(int(mgr_uid), str(mgr_name))
    tr_state = _STATE.get("training")
    if isinstance(tr_state, dict) and isinstance(tr_state.get("coachAssignments"), list):
        for ca in tr_state["coachAssignments"]:
            if isinstance(ca, dict) and not ca.get("staffName") and ca.get("staffUid") is not None:
                resolved_st = staff_name_by_uid.get(int(ca["staffUid"]))
                if resolved_st:
                    ca["staffName"] = resolved_st

    meta_out = dict(_STATE.get("meta") or {})
    meta_out["patchCompatibility"] = _build_patch_compatibility(
        str(meta_out.get("build") or "unknown"), _collect_patch_section_status()
    )

    raw_payload = {
        "meta": meta_out,
        "clubUid": _STATE["club_uid"],
        "players": players_out,
        "loansOut": _STATE.get("loans_out", []),
        "staff": staff_out,
        "playedMatches": _STATE["played_matches"],
        "upcomingFixtures": _STATE["upcoming_fixtures"],
        "leagueStanding": _STATE["league_standing"],
        "finances": _STATE["finances"],
        "monthlyFinances": _STATE["monthly_finances"],
        "activeInjuries": _STATE["active_injuries"],
        "activeSuspensions": _STATE["active_suspensions"],
        "divisionBenchmarks": _STATE["division_benchmarks"],
        "tactics": _STATE["tactics"],
        "governance": _STATE.get("governance"),
        "binaryForensics": _STATE.get("binary_forensics"),
        "mentoring": _STATE["mentoring"],
        # Pass 0 Groups 2–4 extended blocks
        "playerMatchStats": _STATE["player_match_stats"],
        "teamMatchStats": _STATE["team_match_stats"],
        "playerSeasonHistory": _STATE["player_season_history"],
        "facilities": _STATE["facilities"],
        "sponsorships": _STATE["sponsorships"],
        "transferWindows": _STATE["transfer_windows"],
        "activeTransferOffers": _STATE.get("active_transfer_offers", []),
        "competitionRules": _STATE["competition_rules"],
        "selections": _STATE["selections"],
        "setPieces": _STATE["set_pieces"],
        "training": _STATE["training"],
        "squadPlanner": _STATE.get("squad_planner", []),
        "jobVacancies": _STATE["job_vacancies"],
        "recruitmentTargets": _STATE["recruitment_targets"],
        "extractionManifest": extraction_manifest,
        "fastSync": bool(_STATE.get("fast_sync", False)),
        "warnings": list(_STATE["warnings"]),
        "extractionWarnings": list(_STATE["warnings"]),
        "stepTimingsMs": dict(_STATE["step_timings_ms"]),
    }
    return deep_scrub_ca_pa(raw_payload)


def _build_checkpoint_payload_dict(stage: str = "") -> dict[str, Any]:
    """Build a scrubbed progressive checkpoint dict without closing the save."""
    payload = _build_current_payload()
    if stage:
        payload["checkpointStage"] = stage
    return payload


def step_snapshot_payload(stage: str = "") -> str:
    """Serialize a progressive checkpoint snapshot of current _STATE without closing the save."""
    return json.dumps(_build_checkpoint_payload_dict(stage))


def _extract_club_league_table_and_rules_fast(
    save: Any, club_uid: int | None
) -> tuple[Any | None, Any | None, dict[str, Any] | None]:
    """Club-scoped direct league table + deferred competition_rules extractor:
    deduplicates & groups span_records.table_blocks ONCE, builds rows ONLY for the group(s)
    containing our managed club's first team, votes competition from span_kept_fixtures ONLY
    for those ~16 clubs, and resolves our club's exact CompetitionRules preamble in ~0.08s."""
    _STATE["league_table_fast_miss"] = False
    ctx = getattr(save, "_context", None)
    if ctx is None or club_uid is None:
        return None, None, None
    try:
        from collections import Counter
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
        stage_index = _STATE.get("prefetched_stage_index") or ctx.stage_index()
        competition_index = _STATE.get("prefetched_competition_index") or ctx.competition_index()
        layout = find_layout(LeagueTableLayout, SPAN_REGION, None, save_info.build).layout
        span_records = ctx.span_records()

        first_team_ids: set[int] = set()
        first_tid = _STATE.get("first_team_id")
        if first_tid is not None:
            first_team_ids.add(int(first_tid))
        for tid, entry in club_index.team_to_club.items():
            if entry and entry[0] == club_uid and entry[1] in (None, 0):
                first_team_ids.add(int(tid))
        if not first_team_ids:
            first_team_ids = set(_STATE.get("club_team_ids") or _resolve_club_team_ids(club_index, club_uid))
        if not first_team_ids:
            return None, None, None

        _STATE["league_table_fast_miss"] = False
        # If no stored table block belongs to this club, no group can contain it.
        # Skip de-duplicating and grouping thousands of other divisions' blocks.
        if not any(block.team_id in first_team_ids for block in span_records.table_blocks):
            _STATE["league_table_fast_miss"] = True
            return None, None, None

        kept_blocks, _dups = distinct_blocks(span_records.table_blocks)
        groups, _sup = drop_superseded_groups(group_blocks(kept_blocks, layout), layout)

        # Keep ONLY groups containing our first team
        candidate_groups = [
            g for g in groups if any(block.team_id in first_team_ids for block in g)
        ]
        if not candidate_groups:
            _STATE["league_table_fast_miss"] = True
            return None, None, None

        # Vote competition ID from kept span fixtures ONLY for teams inside our candidate groups
        relevant_team_ids = {block.team_id for g in candidate_groups for block in g}
        kept_fixtures = _STATE.get("span_kept_fixtures")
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
        best_lt = None
        best_row = None
        for group in candidate_groups:
            rows, _counts = _rows_for(group, club_index, layout)
            my_row = next(
                (r for r in rows if r.club_uid == club_uid and r.team_slot in (None, 0)),
                None,
            )
            if my_row is None:
                continue
            comp_id = _vote_group_comp(group)
            lt = LeagueTable(
                competition_id=comp_id,
                competition_name=name_for(comp_id),
                club_count=len(rows),
                rows=rows,
            )
            lt_size = len(rows)
            best_size = len(best_lt.rows) if best_lt is not None else -1
            if lt_size > best_size or (
                lt_size == best_size
                and int(getattr(my_row, "played", 0)) > int(getattr(best_row, "played", 0))
            ):
                best_lt = lt
                best_row = my_row

        # Resolve deferred competition_rules from span_records.rules_blocks in ~5ms!
        resolved_rules: dict[str, Any] | None = None
        if best_lt is not None and _STATE.get("defer_competition_rules"):
            comp_map = _STATE.get("comp_name_by_id", {})
            lt_comp_id = _int(getattr(best_lt, "competition_id", None), None)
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
            resolved_rules = {
                "competitionName": lt_comp_name,
                "maxSquadSize": None,
                "minHomegrownClub": None,
                "minHomegrownNation": None,
                "maxForeignPlayers": None,
                "u21Exempt": None,
                "matchdaySubsLimit": None,
                "fixturesPerClub": (len(matched_block.rounds) or None) if matched_block is not None else None,
                "promotionPlaces": matched_block.promotion_places if matched_block is not None else None,
                "playoffPlaces": matched_block.playoff_places if matched_block is not None else None,
                "relegationPlaces": matched_block.relegation_places if matched_block is not None else None,
                # The raw span block may not carry prize money under this name yet;
                # getattr keeps the shape stable for the typed path's keys.
                "prizeMoney": _int(getattr(matched_block, "prize_money", None), None) if matched_block is not None else None,
                "rounds": (len(matched_block.rounds) or None) if matched_block is not None else None,
            }
            _STATE["defer_competition_rules"] = False

        if best_lt is None:
            _STATE["league_table_fast_miss"] = True
        return best_lt, best_row, resolved_rules
    except Exception as exc:
        _record_fast_fallback("league_table", exc)
        return None, None, None


def step_league_table() -> str:
    """Stage 4 (2/2): Full domestic league table (all teams) + deferred competition rules
    without closing _STATE, using club-scoped span decoding (~0.08s)."""
    t0 = time.monotonic()
    save = _STATE["save"]
    club_uid = _STATE["club_uid"]
    upcoming_fixtures = _STATE["upcoming_fixtures"]
    comp_map = _STATE.get("comp_name_by_id", {})

    league_standing = None
    best_lt = None
    best_row = None
    deferred_rules = None
    if club_uid is not None and save is not None:
        fast_lt, fast_row, deferred_rules = _extract_club_league_table_and_rules_fast(save, club_uid)
        fast_miss = bool(_STATE.pop("league_table_fast_miss", False))
        if fast_lt is not None and fast_row is not None:
            best_lt = fast_lt
            best_row = fast_row
        elif not fast_miss:
            try:
                for lt in save.league_tables():
                    my_row = next((r for r in lt.rows if r.club_uid == club_uid and r.team_slot in (None, 0)), None)
                    if my_row:
                        lt_size = int(getattr(lt, "club_count", None) or len(lt.rows))
                        best_size = int(getattr(best_lt, "club_count", None) or len(best_lt.rows)) if best_lt else -1
                        if lt_size > best_size or (lt_size == best_size and int(getattr(my_row, "played", 0)) > int(getattr(best_row, "played", 0))):
                            best_lt = lt
                            best_row = my_row
            except Exception as exc:
                _STATE["warnings"].append(f"league_tables: {type(exc).__name__}")

    if deferred_rules is not None:
        _STATE["competition_rules"] = deferred_rules

    if best_lt is not None and best_row is not None:
        lt = best_lt
        my_row = best_row
        if _STATE.get("first_team_id") is None:
            row_tid = _int(getattr(my_row, "team_id", None), None)
            if row_tid:
                _STATE["first_team_id"] = row_tid
        next_opp_name = upcoming_fixtures[0]["opponent"] if upcoming_fixtures else None
        next_opp_row = next(
            (r for r in lt.rows if next_opp_name and getattr(r, "club_name", None) and r.club_name.lower() == next_opp_name.lower()),
            None,
        )
        league_comp_id = _int(getattr(lt, "competition_id", None))
        league_comp_name = (
            getattr(lt, "competition_name", None)
            or (comp_map.get(league_comp_id) if league_comp_id else None)
            or "Domestic League"
        )
        gf = int(getattr(my_row, "goals_for", 0))
        ga = int(getattr(my_row, "goals_against", 0))
        sorted_rows = sorted(lt.rows, key=lambda x: getattr(x, "position", 999))
        full_rows = []
        for r in sorted_rows:
            r_gf = int(getattr(r, "goals_for", 0))
            r_ga = int(getattr(r, "goals_against", 0))
            raw_form = getattr(r, "form", None)
            form_list = (
                [str(ch).upper()[:1] for ch in raw_form if str(ch).strip()][:5]
                if isinstance(raw_form, (list, tuple))
                else ([ch for ch in str(raw_form).upper() if ch in ("W", "D", "L")][:5] if raw_form else [])
            )
            full_rows.append({
                "position": int(getattr(r, "position", 0)),
                "clubUid": _int(getattr(r, "club_uid", None), 0) or 0,
                "clubName": getattr(r, "club_name", "Club"),
                "played": int(getattr(r, "played", 0)),
                "won": int(getattr(r, "won", 0)),
                "drawn": int(getattr(r, "drawn", 0)),
                "lost": int(getattr(r, "lost", 0)),
                "goalsFor": r_gf,
                "goalsAgainst": r_ga,
                "goalDifference": r_gf - r_ga,
                "points": int(getattr(r, "points", 0)),
                "form": form_list,
            })

        def _serialize_league_split(split_obj: Any) -> dict[str, int] | None:
            if split_obj is None:
                return None
            played_val = getattr(split_obj, "played", None)
            if played_val is None:
                return None
            return {
                "played": int(played_val or 0),
                "won": int(getattr(split_obj, "won", 0) or 0),
                "drawn": int(getattr(split_obj, "drawn", 0) or 0),
                "lost": int(getattr(split_obj, "lost", 0) or 0),
                "goalsFor": int(getattr(split_obj, "goals_for", 0) or 0),
                "goalsAgainst": int(getattr(split_obj, "goals_against", 0) or 0),
                "points": int(getattr(split_obj, "points", 0) or 0),
            }

        league_standing = {
            "competitionId": league_comp_id,
            "competitionName": league_comp_name,
            "position": int(my_row.position),
            "totalTeams": int(getattr(lt, "club_count", None) or len(lt.rows)),
            "played": int(getattr(my_row, "played", 0)),
            "won": int(getattr(my_row, "won", 0)),
            "drawn": int(getattr(my_row, "drawn", 0)),
            "lost": int(getattr(my_row, "lost", 0)),
            "goalsFor": gf,
            "goalsAgainst": ga,
            "goalDiff": gf - ga,
            "points": int(getattr(my_row, "points", 0)),
            "homeSplit": _serialize_league_split(getattr(my_row, "home", None)),
            "awaySplit": _serialize_league_split(getattr(my_row, "away", None)),
            "nextOpponentStanding": {
                "clubName": getattr(next_opp_row, "club_name", "Opponent"),
                "position": int(getattr(next_opp_row, "position", 0)),
                "points": int(getattr(next_opp_row, "points", 0)),
                "played": int(getattr(next_opp_row, "played", 0)),
                "goalDiff": int(getattr(next_opp_row, "goals_for", 0) - getattr(next_opp_row, "goals_against", 0)),
            } if next_opp_row else None,
            "top5": [
                {
                    "pos": r["position"],
                    "club": r["clubName"],
                    "played": r["played"],
                    "pts": r["points"],
                    "gd": r["goalDifference"],
                }
                for r in full_rows[:5]
            ],
            "rows": full_rows,
        }

        if isinstance(_STATE.get("competition_rules"), dict) and not _STATE["competition_rules"].get("competitionName"):
            _STATE["competition_rules"]["competitionName"] = league_comp_name

        ambiguous_labels = ("League / Cup", "Unclassified Match", "Cup / Friendly")
        # Group unclassified non-league competition IDs to distinguish friendlies from knockout cups.
        losses_by_comp_id: dict[Any, int] = {}
        first_league_date_iso: str | None = None
        for m in _STATE["played_matches"]:
            cid = m.get("competitionId")
            if league_comp_id is not None and cid == league_comp_id:
                d_iso = m.get("dateIso")
                if d_iso and (first_league_date_iso is None or d_iso < first_league_date_iso):
                    first_league_date_iso = d_iso
            elif cid is not None and m.get("result") == "L":
                losses_by_comp_id[cid] = losses_by_comp_id.get(cid, 0) + 1

        for m in _STATE["played_matches"]:
            if m.get("competition") in ambiguous_labels:
                cid = m.get("competitionId")
                if league_comp_id is not None and cid == league_comp_id:
                    m["competition"] = league_comp_name
                elif cid is None or cid == 0:
                    m["competition"] = "Friendly"
                else:
                    d_iso = m.get("dateIso") or ""
                    is_preseason_date = False
                    if len(d_iso) >= 10:
                        mm_dd = d_iso[5:10]
                        is_preseason_date = ("06-15" <= mm_dd <= "08-15")
                    # A single-elimination domestic cup cannot have 2+ losses in one season.
                    if losses_by_comp_id.get(cid, 0) >= 2 or (
                        is_preseason_date and first_league_date_iso and d_iso < first_league_date_iso
                    ):
                        m["competition"] = "Friendly"
                    else:
                        m["competition"] = "Domestic Cup"
        for uf in _STATE["upcoming_fixtures"]:
            if uf.get("competition") in ambiguous_labels:
                cid = uf.get("competitionId")
                if league_comp_id is not None and cid == league_comp_id:
                    uf["competition"] = league_comp_name
                elif cid is None or cid == 0:
                    uf["competition"] = "Friendly"
                else:
                    uf["competition"] = "Domestic Cup"

    # Free heavy span fixtures, prefetched indexes, and context span caches now that
    # fixtures, league table, and competition rules are complete.
    _STATE["span_kept_fixtures"] = None
    _STATE["prefetched_match_summaries"] = None
    _STATE["prefetched_stage_index"] = None
    _STATE["prefetched_competition_index"] = None
    _STATE["prefetched_stadium_index"] = None
    _STATE["prefetched_sponsorships"] = None
    _STATE["league_standing"] = league_standing
    if save is not None:
        _evict_finished_span_phase_cache(save)
    else:
        gc.collect()

    if _STATE.get("defer_division_benchmarks"):
        _STATE["defer_division_benchmarks"] = False
        if not _STATE.get("fast_sync", False) and save is not None:
            div_club_uids: set[int] = set()
            lt_comp_name: str | None = None
            if isinstance(league_standing, dict):
                raw_comp = league_standing.get("competitionName")
                if isinstance(raw_comp, str) and raw_comp.strip():
                    lt_comp_name = raw_comp.strip()
                for r in league_standing.get("rows") or []:
                    r_cid = _int(r.get("clubUid") if isinstance(r, dict) else None, None)
                    if r_cid is not None and r_cid > 0:
                        div_club_uids.add(r_cid)
            club_div_id = _STATE.get("club_division_id")
            competition_rules = _STATE.get("competition_rules") or {}
            comp_name_for_bench = (
                lt_comp_name
                or (comp_map.get(club_div_id) if club_div_id else None)
                or competition_rules.get("competitionName")
                or "Domestic Division"
            )
            _STATE["division_benchmarks"] = _compute_division_benchmarks(
                save,
                club_uid,
                div_club_uids,
                comp_name_for_bench,
                _STATE.get("import_scope", "managed_club_only"),
            )
            _evict_finished_player_phase_cache(save)

    elapsed_ms = _record_step_timing("step_5_2_league_table", t0)
    return json.dumps({
        "hasStanding": league_standing is not None,
        "teamCount": league_standing["totalTeams"] if league_standing else 0,
        "position": league_standing["position"] if league_standing else None,
        "elapsedMs": elapsed_ms,
    })


def _finalize_payload_dict() -> dict[str, Any]:
    """Finalize extraction, release game_db & save handle, and return scrubbed payload dict."""
    if _STATE.get("fast_sync", False):
        _record_fast_sync_skip_note()
    payload = _build_current_payload()
    step_close()
    gc.collect()
    return payload


def step_finalize() -> str:
    """Finalize extraction, release game_db & save handle, and return complete payload JSON."""
    return json.dumps(_finalize_payload_dict())


def step_league_table_and_finish() -> str:
    """Backwards-compatible wrapper running league table extraction followed by finalization."""
    step_league_table()
    return step_finalize()


def extract_pass_0_data(save_instance: Any, target_club_uid: int | None = None) -> str:
    """Standalone Pass 0 Groups 1–4 extractor over an already-opened fmsave handle.
    Streams all massive tables lazily (never calls list(...) on global tables), strictly
    emits zero raw CA/PA or raw hidden numbers, and obeys the 8.0s / 60 target budget."""
    start_time = time.monotonic()
    extraction_warnings: list[str] = []
    p_iter, _, _ = _open_table_stream(
        save_instance, "players", club_uid=target_club_uid, try_where_club=True
    )
    user_club_uid = target_club_uid
    squad_raw_players: list[Any] = []
    squad_players: list[dict[str, Any]] = []
    squad_uids: set[int] = set()

    def _coalesce_uid(obj: Any, primary: str, fallback: str, default: Any = None) -> Any:
        val = _get_attr(obj, primary, None)
        if val is not None:
            return val
        val = _get_attr(obj, fallback, None)
        return val if val is not None else default

    if p_iter is not None:
        for p in p_iter:
            c_uid = _coalesce_uid(p, "club_uid", "team_id", None)
            if user_club_uid is None and c_uid is not None:
                user_club_uid = c_uid
            if c_uid != user_club_uid:
                continue
            squad_raw_players.append(p)
            p_uid = _int(_coalesce_uid(p, "uid", "id", 0), 0)
            if p_uid is None:
                p_uid = 0
            squad_uids.add(p_uid)
            attrs = getattr(p, "attributes", None)
            pers = getattr(p, "personality", None)
            squad_players.append({
                "uid": p_uid,
                "name": _get_attr(p, "name", "Unknown Player"),
                "age": _int(_get_attr(p, "age", 18), 18) or 18,
                "nationality": _get_attr(p, "nationality", None) or _get_attr(p, "nation_name", "Unknown"),
                "primaryPosition": _get_attr(p, "position", None) or (list(getattr(p, "natural_positions", None) or ["ST"])[0]),
                "secondaryPositions": list(_get_attr(p, "secondary_positions", None) or getattr(p, "accomplished_positions", None) or []),
                "attributes": _extract_52_attributes(p, attrs),
                "traits": _extract_traits(p),
                "scoutBadges": _extract_reliability_badges(p, pers),
                "wageEur": _int(_get_attr(p, "wage", 0), 0) or 0,
                "contractExpiryMonths": _int(_get_attr(p, "contract_expiry_months", 12), 12) or 12,
            })

    pass0_game_date = _get_attr(save_instance, "game_date", None)
    pass0_season_start = (
        date(pass0_game_date.year if pass0_game_date.month >= 7 else pass0_game_date.year - 1, 7, 1)
        if isinstance(pass0_game_date, date)
        else None
    )
    _PASS0_NON_COMP = (
        "friendly",
        "non-comp",
        "non_comp",
        "non_competitive",
        "calendar_year",
        "reserve",
        "u21",
        "u19",
        "u18",
        "youth",
        "international",
    )

    player_match_stats: dict[int, list[dict[str, Any]]] = {}
    pms_iter, _, _ = _open_table_stream(
        save_instance, "player_match_stats", club_uid=user_club_uid, squad_uids=squad_uids, try_where_club=True
    )
    if pms_iter is not None:
        pms_t0 = time.monotonic()
        for idx, stat in enumerate(pms_iter):
            if (idx & 255) == 0 and (time.monotonic() - pms_t0) >= PLAYER_MATCH_STATS_BUDGET_SEC:
                extraction_warnings.append("player_match_stats: budget reached")
                break
            p_uid = _int(_get_attr(stat, "player_uid", 0), 0) or 0
            if p_uid not in squad_uids:
                continue
            stat_date = _get_attr(stat, "date", None)
            if pass0_season_start is not None and isinstance(stat_date, date) and stat_date < pass0_season_start:
                continue
            kind_str = str(_get_attr(stat, "kind", "") or "").lower()
            comp_str = str(_get_attr(stat, "competition_name", "") or "").lower()
            if (
                not _get_attr(stat, "is_competitive", True)
                or any(tok in kind_str for tok in _PASS0_NON_COMP)
                or any(tok in comp_str for tok in _PASS0_NON_COMP)
            ):
                continue
            player_match_stats.setdefault(p_uid, []).append({
                "date": _iso(stat_date) or "",
                "rating": _float(_get_attr(stat, "rating", 6.0), 6.0) or 6.0,
                "goals": _int(_get_attr(stat, "goals", 0), 0) or 0,
                "assists": _int(_get_attr(stat, "assists", 0), 0) or 0,
            })
    for p_uid in player_match_stats:
        player_match_stats[p_uid] = player_match_stats[p_uid][-5:]

    team_match_stats = []
    tms_iter, _, _ = _open_table_stream(
        save_instance, "team_match_stats", club_uid=user_club_uid, try_where_club=True
    )
    if tms_iter is not None:
        for t_stat in tms_iter:
            t_uid = _coalesce_uid(t_stat, "club_uid", "team_id", None)
            if t_uid == user_club_uid:
                team_match_stats.append({
                    "matchId": str(_get_attr(t_stat, "match_id", "")),
                    "opponent": _get_attr(t_stat, "opponent_name", "Opponent"),
                    "isHome": bool(_get_attr(t_stat, "is_home", True)),
                    "goalsFor": _int(_get_attr(t_stat, "goals_for", 0), 0) or 0,
                    "goalsAgainst": _int(_get_attr(t_stat, "goals_against", 0), 0) or 0,
                    "xgFor": _float(_get_attr(t_stat, "xg_for", 0.0), 0.0),
                    "xgAgainst": _float(_get_attr(t_stat, "xg_against", 0.0), 0.0),
                    "shots": _int(_get_attr(t_stat, "shots", 0), 0),
                    "shotsOnTarget": _int(_get_attr(t_stat, "shots_on_target", 0), 0),
                    "possession": _float(_get_attr(t_stat, "possession", 50.0), 50.0),
                })

    season_history: dict[int, list[dict[str, Any]]] = {}
    psh_iter, _, _ = _open_table_stream(
        save_instance, "player_season_history", club_uid=user_club_uid, squad_uids=squad_uids, try_where_club=False
    )
    if psh_iter is not None:
        psh_t0 = time.monotonic()
        for idx, h in enumerate(psh_iter):
            if (idx & 255) == 0 and (time.monotonic() - psh_t0) >= SEASON_HISTORY_BUDGET_SEC:
                extraction_warnings.append("player_season_history: budget reached")
                break
            p_uid = _int(_get_attr(h, "player_uid", 0), 0) or 0
            if p_uid not in squad_uids:
                continue
            h_kind = _normalize_stat_kind(_get_attr(h, "kind", ""))
            if any(tok in h_kind for tok in _PASS0_NON_COMP):
                continue
            season_history.setdefault(p_uid, []).append({
                "season": str(_get_attr(h, "season", "2026/27")),
                "club": str(_get_attr(h, "club_name", "Club")),
                "apps": _int(_get_attr(h, "apps", 0), 0) or 0,
                "goals": _int(_get_attr(h, "goals", 0), 0) or 0,
                "assists": _int(_get_attr(h, "assists", 0), 0) or 0,
                "avgRating": _float(_get_attr(h, "avg_rating", 6.0), 6.0) or 6.0,
            })

    club_staff = []
    staff_iter, _, _ = _open_table_stream(
        save_instance, "staff", club_uid=user_club_uid, try_where_club=True
    )
    if staff_iter is not None:
        for s in staff_iter:
            c_uid = _coalesce_uid(s, "club_uid", "team_id", None)
            if c_uid == user_club_uid:
                s_attrs = getattr(s, "attributes", None)
                if s_attrs is not None and callable(getattr(s_attrs, "to_display_scale", None)):
                    try:
                        scaled = s_attrs.to_display_scale()
                        if scaled is not None:
                            s_attrs = scaled
                    except Exception:
                        pass
                club_staff.append({
                    "uid": _int(_get_attr(s, "uid", 0), 0) or 0,
                    "name": _get_attr(s, "name", "Staff Member"),
                    "role": _label(_get_attr(s, "role", "Coach")) or "Coach",
                    "coachingDefending": _clamp_attr(_first_attr(s_attrs, ("defending", "coaching_defending")) if s_attrs else _get_attr(s, "coaching_defending", 10), 10),
                    "coachingAttacking": _clamp_attr(_first_attr(s_attrs, ("attacking", "coaching_attacking")) if s_attrs else _get_attr(s, "coaching_attacking", 10), 10),
                    "coachingTactical": _clamp_attr(_first_attr(s_attrs, ("tactical", "coaching_tactical")) if s_attrs else _get_attr(s, "coaching_tactical", 10), 10),
                    "judgingAbility": _clamp_attr(_first_attr(s_attrs, ("judging_player_ability", "judging_ability")) if s_attrs else _get_attr(s, "judging_ability", 10), 10),
                    "judgingPotential": _clamp_attr(_first_attr(s_attrs, ("judging_player_potential", "judging_potential")) if s_attrs else _get_attr(s, "judging_potential", 10), 10),
                })

    fin_iter, _, _ = _open_table_stream(
        save_instance, "finances", club_uid=user_club_uid, try_where_club=True
    )
    finances_history = []
    if fin_iter is not None:
        fin_t0 = time.monotonic()
        for f_idx, f in enumerate(fin_iter):
            if (f_idx & 63) == 0 and (time.monotonic() - fin_t0) >= FINANCES_BUDGET_SEC:
                break
            c_uid = _coalesce_uid(f, "club_uid", "team_id", None)
            if c_uid is not None and c_uid != user_club_uid:
                continue
            finances_history.append(f)
    monthly_finances = []
    for f in finances_history[-12:]:
        net_val = _float(_get_attr(f, "net", None), None)
        if net_val is None:
            net_val = _float(_get_attr(f, "net_cashflow", 0.0), 0.0) or 0.0
        row: dict[str, Any] = {
            "month": _iso(_get_attr(f, "month", "Jan")) or "Jan",
            "balance": _float(_get_attr(f, "balance", 0.0), 0.0) or 0.0,
            "wageSpend": _float(
                _get_attr(f, "wage_payroll_weekly", None) or _get_attr(f, "wage_spend", 0.0),
                0.0,
            ) or 0.0,
            "netCashflow": round(net_val, 2),
        }
        for attr_name, key_name in (
            ("total_income", "totalIncome"),
            ("total_expenditure", "totalExpenditure"),
            ("income_excluding_transfers", "incomeExTransfers"),
            ("expenditure_excluding_transfers", "expenditureExTransfers"),
            ("net_transfers", "netTransfers"),
            ("wage_bill", "monthlyWageBill"),
        ):
            val = _float(_get_attr(f, attr_name, None), None)
            if val is not None:
                row[key_name] = round(val, 2)
        monthly_finances.append(row)

    recruitment_targets = _extract_manager_shortlist(save_instance, user_club_uid, None)

    player_name_map = {int(p["uid"]): str(p["name"]) for p in squad_players}
    active_suspensions, _ = _extract_structured_suspensions(
        save_instance, user_club_uid, squad_uids, player_name_map, {}, raw_players=squad_raw_players
    )
    comp_rules = _extract_typed_competition_rules(save_instance, user_club_uid, None, {})

    return json.dumps(deep_scrub_ca_pa({
        "clubUid": user_club_uid,
        "squad": squad_players,
        "activeSuspensions": active_suspensions,
        "playerMatchStats": player_match_stats,
        "teamMatchStats": team_match_stats,
        "playerSeasonHistory": season_history,
        "staff": club_staff,
        "monthlyFinances": monthly_finances,
        "facilities": _to_json_safe(_safe_call(lambda: save_instance.facilities(), "facilities", {"training": "Average", "youth": "Average"})),
        "sponsorships": _to_json_safe(_safe_call(lambda: save_instance.sponsorships(), "sponsorships", [])),
        "transferWindows": _to_json_safe(_safe_call(lambda: save_instance.transfer_windows(), "transfer_windows", {"isOpen": False})),
        "competitionRules": comp_rules,
        "selections": _to_json_safe(_safe_call(lambda: save_instance.selections(), "selections", {})),
        "setPieces": _to_json_safe(_safe_call(lambda: save_instance.set_pieces(), "set_pieces", {})),
        "training": _to_json_safe(_safe_call(lambda: save_instance.training(), "training", {})),
        "jobVacancies": _to_json_safe(_safe_call(lambda: save_instance.job_vacancies(), "job_vacancies", [])),
        "recruitmentTargets": recruitment_targets,
        "extractionWarnings": extraction_warnings,
    }))


def extract_fm_save_payload(
    path: str,
    preferred_club_hint: str = "",
    progress_cb: Any = None,
    import_scope: str = "managed_club_only",
    fast_sync: bool = False,
    checkpoint_cb: Any = None,
    layout_base: str | None = None,
) -> dict[str, Any]:
    """Single-call extractor executing the reordered 4-stage Pass 0/1 pipeline:
    Stage 1: Open save + Club & Squad (52 attributes, traits, badges, direct contract/bans/injuries)
    Stage 2: Finances/12-month cash runway, Club Staff, Tactics & Mentoring
    Stage 3: Full Sync game_db ops + In-Game Shortlist (then releases game_db once)
    Stage 4: Fixtures, League Table, Team xG, Player Season Stats & Career History
    """
    def _emit(step: str, label: str):
        if progress_cb:
            try:
                progress_cb(step, label)
            except Exception:
                pass

    def _emit_checkpoint(stage_name: str):
        if checkpoint_cb:
            try:
                checkpoint_cb(stage_name, _build_checkpoint_payload_dict(stage_name))
            except Exception:
                pass

    # Stage 1: Open save + Club & Squad (game_db borrowed ONCE for entire Phase A)
    _emit("Stage 1/4", "Opening .fm save...")
    step_open(
        path,
        preferred_club_hint,
        import_scope,
        fast_sync,
        layout_base_override=layout_base,
    )

    _emit("Stage 1/4", "Extracting squad & 52 attributes...")
    step_players()

    # Stage 2: Finances, Club Staff, Tactics & Mentoring (reuses borrowed game_db)
    _emit("Stage 2/4", "Reading finances, staff & tactics...")
    step_3_1_finances()
    _emit("Stage 2/4", "Reading club staff...")
    step_3_2_staff()
    _emit("Stage 2/4", "Reading tactics & mentoring...")
    step_3_3_tactics_and_mentoring()
    _emit_checkpoint("stage_2_club_core")

    # Stage 3 (Full Sync ONLY — reuses borrowed game_db BEFORE releasing it once)
    if not fast_sync:
        _emit("Stage 3/4", "Reading injuries, facilities & club ops...")
        step_3_3_injuries(False)
        step_3_3_facilities(False)
        step_3_3_competition_rules(False)
        step_3_3_transfer_windows(False)
        step_3_3_secondary_ops(False)
        _emit("Stage 3/4", "Reading Last-5 match ratings...")
        step_4_2_player_match_stats(False)
        _emit("Stage 3/4", "Reading detailed contracts & suspensions...")
        step_4_4_contracts_and_suspensions(False)
        _emit("Stage 3/4", "Reading your in-game FM27 shortlist...")
        step_3_4_market_scan_and_release_gamedb(False)
    else:
        step_3_4_market_scan_and_release_gamedb(True)

    # Stage 4 (Phase B — game_db is freed; reads span, match_stats, season_stats, archive)
    _emit("Stage 4/4", "Reading fixtures & match results...")
    step_fixtures(True)
    _emit("Stage 4/4", "Reading domestic league table...")
    step_league_table()

    if not fast_sync:
        _emit("Stage 4/4", "Reading team match stats (xG, shots & possession)...")
        step_team_match_stats(False)
        _emit("Stage 4/4", "Reading player season stats...")
        step_4_1_season_stats(False)
        _emit("Stage 4/4", "Reading player career history...")
        step_4_3_season_history(False)

    _emit("Finalizing", "Finalizing decoded club payload...")
    return _finalize_payload_dict()


def _normalize_cli_scope(raw_scope: str) -> str:
    cleaned = (raw_scope or "").strip().lower()
    if cleaned in ("club_and_division", "division"):
        return "club_and_division"
    return "managed_club_only"


def _parse_cli_bool(raw_val: str) -> bool:
    return (raw_val or "").strip().lower() in ("1", "true", "yes", "on")


def _layout_compat_penalty(compat: Any) -> tuple[int, int, int]:
    if not isinstance(compat, dict):
        return (10**6, 10**6, 0)
    sections = compat.get("sections")
    if not isinstance(sections, list):
        return (10**6, 10**6, 0)
    unavailable = sum(1 for section in sections if section.get("status") == "unavailable")
    fallback = sum(1 for section in sections if section.get("status") == "fallback")
    clean = sum(1 for section in sections if section.get("status") in ("clean", "patched"))
    return (unavailable, fallback, -clean)


ALTERNATE_LAYOUT_CRITICAL_SECTIONS = frozenset(
    {"players", "staff", "finances", "tactics", "fixtures"}
)


def should_try_alternate_layout(compat: Any) -> bool:
    """Decide whether an untested build justifies a second full decode.

    A second pass costs about 25s. Bounded fallbacks are already surfaced to the
    user, and on the 27.0.1 save the 27.1 pass produced the same 3 fallbacks and
    the same unavailable league table. Retry only for a missing critical section
    or a clearly worse compatibility summary.
    """
    if not isinstance(compat, dict) or not compat.get("isUntestedBuild"):
        return False
    sections = compat.get("sections")
    if not isinstance(sections, list):
        return True
    for section in sections:
        if (
            section.get("id") in ALTERNATE_LAYOUT_CRITICAL_SECTIONS
            and section.get("status") == "unavailable"
        ):
            return True
    unavailable, fallback, _ = _layout_compat_penalty(compat)
    return unavailable > 1 or fallback > 3


def choose_better_layout_compat(first: Any, second: Any) -> bool:
    """True when the second attempt is strictly better than the first."""
    return _layout_compat_penalty(second) < _layout_compat_penalty(first)


def _run_layout_attempt(
    base_cmd: list[str],
    layout_base: str | None,
    output_path: str,
    compat_path: str,
    checkpoint_file: str | None = None,
    relay_checkpoints: bool = True,
) -> int:
    import subprocess

    cmd = list(base_cmd)
    if layout_base:
        cmd.extend(["--layout-base", layout_base])
    cmd.extend(["--compat-out", compat_path])
    if checkpoint_file:
        cmd.extend(["--checkpoint-file", checkpoint_file])
    with open(output_path, "wb") as out_fh:
        proc = subprocess.Popen(
            cmd,
            stdout=out_fh,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        assert proc.stderr is not None
        for line in proc.stderr:
            if not relay_checkpoints and line.startswith("CHECKPOINT:"):
                continue
            sys.stderr.write(line)
            sys.stderr.flush()
        return proc.wait()


def _read_compat_file(path: str) -> dict[str, Any] | None:
    try:
        with open(path, "r", encoding="utf-8") as fh:
            value = json.load(fh)
        return value if isinstance(value, dict) else None
    except Exception:
        return None


AUTO_TRY_MAX_FIRST_ATTEMPT_SEC = 180


def _copy_stage_checkpoints(source_file: str, target_file: str) -> list[str]:
    import shutil

    source_dir = os.path.dirname(source_file) or "."
    target_dir = os.path.dirname(target_file) or "."
    source_base = os.path.basename(source_file[:-5] if source_file.lower().endswith(".json") else source_file)
    target_base = os.path.basename(target_file[:-5] if target_file.lower().endswith(".json") else target_file)
    copied_stages: list[str] = []
    try:
        for name in os.listdir(source_dir):
            if name.startswith(f"{source_base}-") and name.endswith(".json"):
                suffix = name[len(source_base):]
                shutil.copy2(
                    os.path.join(source_dir, name),
                    os.path.join(target_dir, f"{target_base}{suffix}"),
                )
                copied_stages.append(suffix.lstrip("-").removesuffix(".json"))
    except Exception:
        pass
    return copied_stages


def _run_auto_try_layout_cli(
    parsed_args: Any,
    norm_scope: str,
    use_fast: bool,
    display_name: str,
    checkpoint_file: str = "",
) -> int:
    """Decode normally, then try the other 27.x base only when fallbacks or gaps remain."""
    import shutil
    import tempfile

    with tempfile.TemporaryDirectory(prefix="fm27-auto-try-") as tmp_dir:
        base_cmd = [
            sys.executable,
            os.path.abspath(__file__),
            "--file",
            parsed_args.file,
            "--scope",
            norm_scope,
            "--fast-sync",
            "1" if use_fast else "0",
            "--filename",
            display_name,
        ]
        if parsed_args.club_hint:
            base_cmd.extend(["--club-hint", parsed_args.club_hint])

        first_out = os.path.join(tmp_dir, "first.json")
        first_compat_path = os.path.join(tmp_dir, "first-compat.json")
        first_started = time.monotonic()
        first_code = _run_layout_attempt(
            base_cmd,
            parsed_args.layout_base,
            first_out,
            first_compat_path,
            checkpoint_file=checkpoint_file or None,
        )
        if first_code != 0:
            return first_code
        first_elapsed = time.monotonic() - first_started

        chosen_out = first_out
        chosen_base = parsed_args.layout_base or "default"
        first_compat = _read_compat_file(first_compat_path)
        if first_compat:
            chosen_base = str(first_compat.get("layoutBase") or chosen_base)
            penalty = _layout_compat_penalty(first_compat)
            if should_try_alternate_layout(first_compat):
                if first_elapsed >= AUTO_TRY_MAX_FIRST_ATTEMPT_SEC:
                    sys.stderr.write(
                        "PROGRESS: First decode used the time budget; kept "
                        f"{chosen_base} base without a second attempt\n"
                    )
                    sys.stderr.flush()
                    alternate_base = None
                else:
                    alternate_base = "27.0" if chosen_base != "27.0" else "27.1"
                if alternate_base is not None:
                    second_out = os.path.join(tmp_dir, "second.json")
                    second_compat_path = os.path.join(tmp_dir, "second-compat.json")
                    second_checkpoint = os.path.join(tmp_dir, "second-cp.json")
                    second_code = _run_layout_attempt(
                        base_cmd,
                        alternate_base,
                        second_out,
                        second_compat_path,
                        checkpoint_file=second_checkpoint,
                        relay_checkpoints=False,
                    )
                    second_compat = _read_compat_file(second_compat_path)
                    if second_code == 0 and second_compat:
                        if choose_better_layout_compat(first_compat, second_compat):
                            chosen_out = second_out
                            chosen_base = alternate_base
                            penalty = _layout_compat_penalty(second_compat)
                            if checkpoint_file:
                                for stage in _copy_stage_checkpoints(
                                    second_checkpoint, checkpoint_file
                                ):
                                    sys.stderr.write(f"CHECKPOINT: {stage}\n")
                                    sys.stderr.flush()
                        sys.stderr.write(
                            "PROGRESS: Auto-tried 27.0 and 27.1 layouts; kept "
                            f"{chosen_base} base ({penalty[0]} unavailable, {penalty[1]} fallback)\n"
                        )
                        sys.stderr.flush()
                    else:
                        sys.stderr.write(
                            "PROGRESS: Alternate layout attempt failed; kept the first result\n"
                        )
                        sys.stderr.flush()

        try:
            with open(chosen_out, "rb") as fh:
                shutil.copyfileobj(fh, sys.stdout.buffer)
            sys.stdout.buffer.flush()
        except Exception:
            return 1
        return 0


def _run_cli(argv: list[str] | None = None) -> int:
    import argparse
    from datetime import datetime, timezone

    args_list = list(sys.argv[1:] if argv is None else argv)
    # Flag-based native server CLI mode: prints ONLY JSON to stdout
    if any(a.startswith("--") for a in args_list):
        parser = argparse.ArgumentParser(
            description="FM27 Command Hub native .fm save extractor (Pass 0 + Pass 1)"
        )
        parser.add_argument("--file", required=True, help="Path to .fm save file")
        parser.add_argument(
            "--scope",
            default="managed_club_only",
            help="Import scope: club_only | managed_club_only | club_and_division",
        )
        parser.add_argument(
            "--fast-sync",
            default="0",
            help="0 for Full Sync (all tables, default), 1 for Fast Sync",
        )
        parser.add_argument("--club-hint", default="", help="Optional club name hint")
        parser.add_argument(
            "--layout-base",
            choices=("27.0", "27.1"),
            default=None,
            help="Force a 27.x layout base for diagnostics and auto-try runs",
        )
        parser.add_argument(
            "--auto-try-layout",
            action="store_true",
            help="Try the alternate 27.x base when the first decode has fallbacks or gaps",
        )
        parser.add_argument(
            "--compat-out",
            default="",
            help="Optional path to write the patch compatibility summary",
        )
        parser.add_argument("--filename", default="", help="Original display filename")
        parser.add_argument(
            "--checkpoint-file",
            default="",
            help="Optional temp path to write progressive Stage 2 checkpoint JSON",
        )
        parsed_args = parser.parse_args(args_list)

        t_start = time.monotonic()
        norm_scope = _normalize_cli_scope(parsed_args.scope)
        use_fast = _parse_cli_bool(parsed_args.fast_sync)
        save_file = parsed_args.file
        display_name = parsed_args.filename or os.path.basename(save_file)
        checkpoint_file = (parsed_args.checkpoint_file or "").strip()
        if parsed_args.auto_try_layout:
            return _run_auto_try_layout_cli(
                parsed_args, norm_scope, use_fast, display_name, checkpoint_file
            )

        try:
            file_size_mb = round(os.path.getsize(save_file) / (1024 * 1024), 2)
        except OSError:
            file_size_mb = 0.0

        def _attach_cli_meta(obj: dict[str, Any]) -> None:
            if isinstance(obj.get("meta"), dict):
                obj["meta"]["fileName"] = display_name
                obj["meta"]["fileSizeMb"] = file_size_mb
                obj["meta"]["decodedAtIso"] = datetime.now(timezone.utc).isoformat()
                obj["meta"]["importScope"] = norm_scope
                obj["meta"]["fastSync"] = use_fast
                obj["meta"]["mountMode"] = "NATIVE_SERVER"
            timings = obj.get("stepTimingsMs")
            if not isinstance(timings, dict):
                timings = {}
            timings["totalDecodeMs"] = max(0, int(round((time.monotonic() - t_start) * 1000)))
            obj["stepTimingsMs"] = timings
            for p in obj.get("players") or []:
                if isinstance(p, dict):
                    p.pop("ca", None)
                    p.pop("pa", None)
                    p.pop("internalReliability", None)
                    p.pop("hiddenPersonality", None)
            for t in obj.get("recruitmentTargets") or []:
                if isinstance(t, dict):
                    t.pop("ca", None)
                    t.pop("pa", None)
                    t.pop("internalReliability", None)

        def _stderr_progress(step: str, label: str) -> None:
            try:
                clean_label = str(label or "").strip()
                if clean_label:
                    sys.stderr.write(f"PROGRESS: {clean_label}\n")
                    sys.stderr.flush()
            except Exception:
                pass

        def _write_checkpoint(stage_name: str, snapshot: Any) -> None:
            if not checkpoint_file or not snapshot:
                return
            try:
                snap = json.loads(snapshot) if isinstance(snapshot, str) else snapshot
                if not isinstance(snap, dict):
                    return
                _attach_cli_meta(snap)
                safe_stage = re.sub(r"[^a-zA-Z0-9_-]+", "_", str(stage_name or "stage")).strip("_") or "stage"
                base_cp = checkpoint_file[:-5] if checkpoint_file.lower().endswith(".json") else checkpoint_file
                stage_cp_file = f"{base_cp}-{safe_stage}.json"
                tmp_cp = f"{stage_cp_file}.tmp"
                with open(tmp_cp, "w", encoding="utf-8") as fh:
                    json.dump(snap, fh)
                os.replace(tmp_cp, stage_cp_file)
                sys.stderr.write(f"CHECKPOINT: {stage_name}\n")
                sys.stderr.flush()
            except Exception:
                pass

        global SEASON_HISTORY_BUDGET_SEC
        SEASON_HISTORY_BUDGET_SEC = NATIVE_SEASON_HISTORY_BUDGET_SEC

        payload = extract_fm_save_payload(
            save_file,
            preferred_club_hint=parsed_args.club_hint or "",
            progress_cb=_stderr_progress,
            import_scope=norm_scope,
            fast_sync=use_fast,
            checkpoint_cb=_write_checkpoint if checkpoint_file else None,
            layout_base=parsed_args.layout_base,
        )

        _attach_cli_meta(payload)
        compat_out_file = (parsed_args.compat_out or "").strip()
        if compat_out_file:
            try:
                compat = (payload.get("meta") or {}).get("patchCompatibility")
                if isinstance(compat, dict):
                    tmp_compat = f"{compat_out_file}.tmp"
                    with open(tmp_compat, "w", encoding="utf-8") as fh:
                        json.dump(compat, fh)
                    os.replace(tmp_compat, compat_out_file)
            except Exception:
                pass

        json.dump(payload, sys.stdout)
        sys.stdout.flush()
        return 0

    # Legacy positional interactive CLI mode
    if len(args_list) < 1:
        print(
            "Usage: python3 public/fm-save-mapper.py --file <path> [--scope club_only|club_and_division] [--fast-sync 0|1]",
            file=sys.stderr,
        )
        return 1
    save_file = args_list[0]
    club_hint = args_list[1] if len(args_list) > 1 else ""
    print(f"Extracting FM save from {save_file} (hint='{club_hint}')...")
    payload = extract_fm_save_payload(save_file, club_hint, lambda step, lbl: print(f"[{step}] {lbl}"))
    print("\n--- PASS 0 EXTRACTION COMPLETE ---")
    print(f"Game: {payload['meta']['game']} Build: {payload['meta']['build']} Date: {payload['meta']['gameDateDmy']}")
    print(f"Managed Club: {payload['meta']['clubName']} (UID: {payload['meta']['clubUid']})")
    print(f"Squad Count: {len(payload['players'])} players | Staff: {len(payload.get('staff', []))} | Targets: {len(payload.get('recruitmentTargets', []))}")
    print(f"Played Matches: {len(payload['playedMatches'])} | Upcoming: {len(payload['upcomingFixtures'])}")
    if payload.get("leagueStanding"):
        ls = payload["leagueStanding"]
        print(f"League: {ls['competitionName']} Pos: {ls['position']}/{ls['totalTeams']} (Pts: {ls['points']} Pld: {ls['played']})")
    if payload.get("finances"):
        print(f"Finances Balance: £{payload['finances']['balance']:,} (Wage budget: £{payload['finances']['wageBudgetWeekly']:,}/wk)")
    if payload.get("warnings"):
        print(f"Warnings ({len(payload['warnings'])}):", payload["warnings"][:5])
    return 0


if __name__ == "__main__":
    sys.exit(_run_cli())
