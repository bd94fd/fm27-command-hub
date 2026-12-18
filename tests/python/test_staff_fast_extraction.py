"""Parity and regression tests for `extract_club_staff_fast` (Roadmap: R352).

Verifies:
1. Exact parity for contracted staff, no-contract roles, and `header_by_person`
   precedence when a person has an earlier no-contract match and a later contract match.
2. Dual-matching offsets (where both contract and no-contract tails match at the same
   `tag_offset`), including when the contract branch skips due to `HAS_TERMS=False` or
   `selector == 0`.
3. Lookahead safety when a nested `tag` appears inside a match's tail bytes.
4. Single-branch modes: contract-only, no-contract-only, and neither enabled.
5. Human manager boundary handling (both when records are found and when none are found
   and the human manager is removed from `header_by_person` after `staff_boundaries` is built).
6. Dual-bisect boundary resolution for empty `record_offsets`, player-before-staff,
   staff-before-player, and `offset < player_header_offset`.
7. Regression guard confirming at most one regex scan over `game_db` and zero full
   iteration over `pr.record_offsets`.
"""

from __future__ import annotations

import contextlib
import dataclasses
import datetime
import importlib.util
import os
import re
import struct
import sys
import types
import unittest
from bisect import bisect_left
from typing import Any
from unittest import mock

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
ADAPTER_PATH = os.path.join(REPO_ROOT, "public", "fm_fmsave_adapter.py")

TAG = b"\x01\x00l\x07"
NC_LEAD = b"\x05\x05"
SEL_OFF = 5  # gap = 1
NC_SEL_OFF = 16  # nc_gap = 10
ID_OFFSET = 1
CLUB_UID = 50
TEAM_ID = 101
OTHER_TEAM_ID = 202


def _load_adapter() -> types.ModuleType:
    spec = importlib.util.spec_from_file_location("_fm_fmsave_adapter_r352_test", ADAPTER_PATH)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


adapter = _load_adapter()


class _NoIterRecordOffsets:
    """Sorted sequence that permits O(log N) bisect indexing but forbids full iteration."""

    def __init__(self, values: tuple[int, ...]) -> None:
        self._values = values
        self.getitem_calls = 0

    def __len__(self) -> int:
        return len(self._values)

    def __getitem__(self, index: int) -> int:
        self.getitem_calls += 1
        return self._values[index]

    def __iter__(self) -> Any:
        raise AssertionError("extract_club_staff_fast must not iterate all pr.record_offsets")


@dataclasses.dataclass
class _StubPersonObject:
    header: int
    uid: int
    unique_id: int | None
    is_human_manager: bool
    person: Any
    block: Any
    end: int
    job_ratings: Any
    scouting_knowledge: Any


def _stub_next_header_after(headers: Any, header: int) -> int | None:
    pos = bisect_left(headers, header + 1)
    return headers[pos] if pos < len(headers) else None


def _build_fmsave_stubs(
    *,
    tag: bytes = TAG,
    sel_off: int = SEL_OFF,
    nc_sel_off: int | None = NC_SEL_OFF,
    nc_lead: bytes = NC_LEAD,
    offer_marker_offset: int | None = None,
    listed_pairs: list[tuple[int, int]] | None = None,
    human_info: tuple[Any, int] | None = None,
    human_header: int | None = None,
    human_records_result: list[tuple[int, Any]] | None = None,
    has_terms_by_offset: dict[int, bool] | None = None,
    header_by_person_and_offset: dict[tuple[int, int], int | None] | None = None,
    listed_header_by_person: dict[int, int | None] | None = None,
    captured: dict[str, Any] | None = None,
) -> dict[str, types.ModuleType]:
    """Create isolated stub `fmsave.*` modules for deterministic unit tests."""
    cap = captured if captured is not None else {}

    fmsave_pkg = types.ModuleType("fmsave")
    fmsave_pkg.__path__ = []  # type: ignore[attr-defined]
    fmsave_save = types.ModuleType("fmsave._save")
    fmsave_save.GAME_DB_SECTION = "game_db"  # type: ignore[attr-defined]
    fmsave_save.HUMANS_SECTION = "humans"  # type: ignore[attr-defined]

    fmsave_readers = types.ModuleType("fmsave.readers")
    fmsave_readers.__path__ = []  # type: ignore[attr-defined]

    fmsave_player_scan = types.ModuleType("fmsave.readers.player_scan")

    def _window_end(player_records: Any, pos: int, db_len: int) -> int:
        offsets = player_records.record_offsets
        return offsets[pos + 1] if pos + 1 < len(offsets) else db_len

    fmsave_player_scan.window_end = _window_end  # type: ignore[attr-defined]
    fmsave_readers.player_scan = fmsave_player_scan  # type: ignore[attr-defined]

    fmsave_contracts = types.ModuleType("fmsave.readers.contracts")
    fmsave_contracts.CHAIN_RECORD_CLUB_UID = 0  # type: ignore[attr-defined]
    fmsave_contracts.CHAIN_RECORD_HAS_TERMS = 1  # type: ignore[attr-defined]

    class _ContractDecoder:
        def __init__(self) -> None:
            self.club_by_team_id = {
                TEAM_ID: (CLUB_UID, "First Team"),
                OTHER_TEAM_ID: (999, "Other Club"),
            }

        def decode_chain_record(self, _buf: bytes, tag_offset: int) -> tuple[int, bool]:
            has_terms = True
            if has_terms_by_offset is not None:
                has_terms = has_terms_by_offset.get(tag_offset, True)
            return (CLUB_UID, has_terms)

    fmsave_contracts.build_contract_decoder = lambda *_a: _ContractDecoder()  # type: ignore[attr-defined]

    fmsave_managed = types.ModuleType("fmsave.readers.managed")
    fmsave_managed.first_human = lambda *_a: human_info  # type: ignore[attr-defined]

    fmsave_persons = types.ModuleType("fmsave.readers.persons")

    class _PersonDecoder:
        last_block_start = 0

        def decode(self, _buf: bytes, window_start: int, window_end: int, *_extra: Any) -> dict[str, int]:
            return {"window_start": window_start, "window_end": window_end}

    fmsave_persons.build_person_block_decoder = lambda *_a: _PersonDecoder()  # type: ignore[attr-defined]

    fmsave_staff = types.ModuleType("fmsave.readers.staff")
    fmsave_staff._AMBIGUOUS = object()  # type: ignore[attr-defined]
    fmsave_staff._ID_OFFSET = ID_OFFSET  # type: ignore[attr-defined]
    fmsave_staff._PersonObject = _StubPersonObject  # type: ignore[attr-defined]
    fmsave_staff._SELECTOR_TEAM = struct.Struct("<II")  # type: ignore[attr-defined]
    fmsave_staff._UINT32 = struct.Struct("<I")  # type: ignore[attr-defined]
    fmsave_staff._contract_header_with_kind = lambda *_a: None  # type: ignore[attr-defined]
    fmsave_staff._header_reader = lambda _layout: None  # type: ignore[attr-defined]
    fmsave_staff._next_header_after = _stub_next_header_after  # type: ignore[attr-defined]

    def _find_staff_layouts(_schemas: Any, _build: Any) -> Any:
        return types.SimpleNamespace(
            contracts=types.SimpleNamespace(tag=tag, selector_offset=sel_off),
            staff=types.SimpleNamespace(
                offer_marker_offset=offer_marker_offset,
                no_contract_selector_offset=nc_sel_off,
                no_contract_lead=nc_lead,
                human_personality_floor=None,
                human_kind=99,
            ),
            person_blocks=types.SimpleNamespace(require_unique_candidate=False),
            humans=types.SimpleNamespace(),
        )

    def _read_staff_lists(*_a: Any) -> tuple[list[tuple[int, int]], dict[Any, Any], dict[Any, Any]]:
        return (list(listed_pairs or []), {}, {})

    def _locate_contracted_header(_buf: bytes, person_id: int, tag_offset: int, _layout: Any) -> int | None:
        if header_by_person_and_offset is not None and (person_id, tag_offset) in header_by_person_and_offset:
            return header_by_person_and_offset[(person_id, tag_offset)]
        return tag_offset - 20

    def _locate_listed_header(_buf: bytes, person_id: int, _pr: Any, _layout: Any) -> int | None:
        if listed_header_by_person is not None:
            return listed_header_by_person.get(person_id)
        return None

    def _locate_human_header(*_a: Any) -> int | None:
        return human_header

    def _header_values(_buf: bytes, header: int, _reader: Any, _layout: Any) -> tuple[int, int]:
        kind = 99 if (human_header is not None and header == human_header) else 1
        return (10_000 + header, kind)

    def _closing_header(
        _buf: bytes,
        person_id: int,
        header: int,
        _uid: int,
        next_header: int | None,
        _layout: Any,
        _ambiguous: Any,
    ) -> Any:
        cap.setdefault("closing_next_headers", {})[person_id] = next_header
        return None

    def _human_records(
        _buf: bytes,
        h_header: int,
        object_end: int,
        _selector: int,
        _decoder: Any,
        _layouts: Any,
    ) -> list[tuple[int, Any]]:
        cap["human_object_end"] = object_end
        cap["human_header_seen"] = h_header
        return list(human_records_result or [])

    def _job_code(_buf: bytes, selector_at: int, _layout: Any) -> int:
        return selector_at

    def _latest_started(recs: list[tuple[int, Any]]) -> tuple[int, Any]:
        return recs[-1]

    def _merge_membership(
        listed: Any,
        records_by_person: dict[int, list[tuple[int, Any]]],
        header_by_person: dict[int, int],
        _ci: Any,
        no_contract_roles: dict[tuple[int, int], tuple[int, int, int | None]],
    ) -> tuple[dict[tuple[int, int], Any], dict[Any, Any]]:
        cap["records_by_person"] = {k: list(v) for k, v in records_by_person.items()}
        cap["header_by_person"] = dict(header_by_person)
        cap["no_contract_roles"] = dict(no_contract_roles)
        rows: dict[tuple[int, int], Any] = {}
        for pid, recs in records_by_person.items():
            rows[(CLUB_UID, pid)] = (recs[-1], (), None)
        for (c_uid, pid), nc_info in no_contract_roles.items():
            rows.setdefault((c_uid, pid), (None, (), nc_info))
        for c_uid, pid in listed:
            if pid in header_by_person:
                rows.setdefault((c_uid, pid), (None, (), None))
        return rows, {}

    def _person_block_window(
        _buf: bytes,
        header: int,
        _tag_offset: int | None,
        person_boundary: int | None,
        _layout: Any,
    ) -> tuple[int, int]:
        return (header, person_boundary if person_boundary is not None else -1)

    def _build_rows(
        rows_by_club_and_person: dict[tuple[int, int], Any],
        objects: dict[int, Any],
        _ci: Any,
        _roles: Any,
        _game_db: bytes,
        _contract_decoder: Any,
        _staff_layout: Any,
    ) -> list[dict[str, Any]]:
        out = []
        for (_c_uid, pid), entry in sorted(rows_by_club_and_person.items()):
            obj = objects[pid]
            out.append(
                {
                    "person_id": pid,
                    "header": obj.header,
                    "end": obj.end,
                    "is_human": obj.is_human_manager,
                    "entry": entry,
                }
            )
        return out

    fmsave_staff.find_staff_layouts = _find_staff_layouts  # type: ignore[attr-defined]
    fmsave_staff.read_staff_lists = _read_staff_lists  # type: ignore[attr-defined]
    fmsave_staff.locate_contracted_header = _locate_contracted_header  # type: ignore[attr-defined]
    fmsave_staff.locate_listed_header = _locate_listed_header  # type: ignore[attr-defined]
    fmsave_staff.locate_human_header = _locate_human_header  # type: ignore[attr-defined]
    fmsave_staff._header_values = _header_values  # type: ignore[attr-defined]
    fmsave_staff._closing_header = _closing_header  # type: ignore[attr-defined]
    fmsave_staff._human_records = _human_records  # type: ignore[attr-defined]
    fmsave_staff._job_code = _job_code  # type: ignore[attr-defined]
    fmsave_staff._latest_started = _latest_started  # type: ignore[attr-defined]
    fmsave_staff._merge_membership = _merge_membership  # type: ignore[attr-defined]
    fmsave_staff._person_block_window = _person_block_window  # type: ignore[attr-defined]
    fmsave_staff._read_ability_block = lambda *_a: (None,)  # type: ignore[attr-defined]
    fmsave_staff._read_job_ratings = lambda *_a: None  # type: ignore[attr-defined]
    fmsave_staff._read_scouting_knowledge = lambda *_a: None  # type: ignore[attr-defined]
    fmsave_staff._row_roles = lambda *_a: {}  # type: ignore[attr-defined]
    fmsave_staff._build_rows = _build_rows  # type: ignore[attr-defined]

    return {
        "fmsave": fmsave_pkg,
        "fmsave._save": fmsave_save,
        "fmsave.readers": fmsave_readers,
        "fmsave.readers.contracts": fmsave_contracts,
        "fmsave.readers.managed": fmsave_managed,
        "fmsave.readers.persons": fmsave_persons,
        "fmsave.readers.player_scan": fmsave_player_scan,
        "fmsave.readers.staff": fmsave_staff,
    }


@contextlib.contextmanager
def _patch_fmsave_modules(stubs: dict[str, types.ModuleType]) -> Any:
    """Temporarily replace all `fmsave` / `fmsave.*` entries in `sys.modules` without touching stdlib."""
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


def _make_fake_save(
    game_db: bytes,
    *,
    record_offsets: Any = (),
    pindex_offset: int = 12,
    closed_spans: tuple[tuple[int, int, int], ...] = ((99, 0, 100), (CLUB_UID, 100, 120)),
) -> Any:
    spans = tuple(
        types.SimpleNamespace(club_uid=uid, record_start=start, record_end=end)
        for uid, start, end in closed_spans
    )
    ci = types.SimpleNamespace(
        clubs=(types.SimpleNamespace(uid=CLUB_UID, parent_club_uid=None),),
        record_spans=spans,
    )
    pr = types.SimpleNamespace(
        position_by_pindex={},
        ambiguous_pindexes=set(),
        ambiguous_positions=(),
        record_offsets=record_offsets,
        layout=types.SimpleNamespace(pindex_offset=pindex_offset),
    )

    class _Ctx:
        info = types.SimpleNamespace(
            game_date=datetime.date(2026, 8, 1),
            section_schemas={"game_db": 4000, "humans": 24},
            build="27.2.0+2531741",
            file_name="test.fm",
        )

        @contextlib.contextmanager
        def section(self, name: str) -> Any:
            yield game_db if name == "game_db" else b""

        def club_index(self) -> Any:
            return ci

        def player_records(self) -> Any:
            return pr

        def name_pools(self) -> Any:
            return types.SimpleNamespace()

    return types.SimpleNamespace(_context=_Ctx())


def _write_contract(buf: bytearray, offset: int, person_id: int, team_id: int = TEAM_ID) -> None:
    buf[offset : offset + len(TAG)] = TAG
    struct.pack_into("<II", buf, offset + SEL_OFF, person_id + ID_OFFSET, team_id)


def _write_no_contract(buf: bytearray, offset: int, person_id: int, team_id: int = TEAM_ID) -> None:
    buf[offset : offset + len(TAG)] = TAG
    lead_pos = offset + NC_SEL_OFF - len(NC_LEAD)
    buf[lead_pos : lead_pos + len(NC_LEAD)] = NC_LEAD
    struct.pack_into("<II", buf, offset + NC_SEL_OFF, person_id + ID_OFFSET, team_id)


class TestExtractClubStaffFastR352(unittest.TestCase):
    def test_contracted_no_contract_and_precedence_parity(self) -> None:
        buf = bytearray(1200)
        # Closed club decoys inside [0, 100) must be ignored
        _write_contract(buf, 20, person_id=1)
        _write_no_contract(buf, 50, person_id=2)

        # Contracted staff only (person 10)
        _write_contract(buf, 200, person_id=10)
        # No-contract role only (person 20)
        _write_no_contract(buf, 300, person_id=20)
        # Person 30 has an EARLIER no-contract match (400) and a LATER contract match (500).
        # Contract header (500 - 20 = 480) must take precedence over no-contract header (400 - 20 = 380).
        _write_no_contract(buf, 400, person_id=30)
        _write_contract(buf, 500, person_id=30)
        # Contract with HAS_TERMS=False (person 40) must be skipped
        _write_contract(buf, 600, person_id=40)
        # Contract with offer marker at tag_offset + sel_off + 20 (person 50) must be skipped
        _write_contract(buf, 700, person_id=50)
        buf[700 + SEL_OFF + 20 : 700 + SEL_OFF + 20 + len(TAG)] = TAG

        captured: dict[str, Any] = {}
        stubs = _build_fmsave_stubs(
            offer_marker_offset=20,
            has_terms_by_offset={600: False},
            captured=captured,
        )
        save = _make_fake_save(bytes(buf), record_offsets=(250, 900))

        with _patch_fmsave_modules(stubs):
            rows = adapter.extract_club_staff_fast(save, CLUB_UID, {"club_team_ids": {TEAM_ID}})

        assert rows is not None
        by_pid = {r["person_id"]: r for r in rows}
        self.assertEqual(sorted(by_pid.keys()), [10, 20, 30])
        self.assertEqual(captured["header_by_person"][10], 180)
        self.assertEqual(captured["header_by_person"][20], 280)
        # Contract match at 500 wins header precedence over earlier no-contract match at 400
        self.assertEqual(captured["header_by_person"][30], 480)
        self.assertIn((CLUB_UID, 20), captured["no_contract_roles"])
        self.assertIn((CLUB_UID, 30), captured["no_contract_roles"])
        self.assertEqual(captured["no_contract_roles"][(CLUB_UID, 30)][0], 400)

    def test_dual_matching_offset_both_branches_and_contract_skip(self) -> None:
        buf = bytearray(800)
        # Offset 200 matches BOTH contract_tail (person 100) AND nc_tail (person 101)
        _write_contract(buf, 200, person_id=100)
        _write_no_contract(buf, 200, person_id=101)

        # Offset 350 matches BOTH, but contract has HAS_TERMS=False (person 102);
        # no-contract at the same offset (person 103) must still be captured!
        _write_contract(buf, 350, person_id=102)
        _write_no_contract(buf, 350, person_id=103)

        # Offset 500 matches BOTH, but contract selector == 0 (raw 0);
        # no-contract at the same offset (person 104) must still be captured!
        _write_contract(buf, 500, person_id=-1)  # selector = 0
        _write_no_contract(buf, 500, person_id=104)

        captured: dict[str, Any] = {}
        stubs = _build_fmsave_stubs(has_terms_by_offset={350: False}, captured=captured)
        save = _make_fake_save(bytes(buf), record_offsets=())

        with _patch_fmsave_modules(stubs):
            rows = adapter.extract_club_staff_fast(save, CLUB_UID, {"club_team_ids": {TEAM_ID}})

        assert rows is not None
        pids = sorted(r["person_id"] for r in rows)
        self.assertEqual(pids, [100, 101, 103, 104])
        self.assertEqual(captured["no_contract_roles"][(CLUB_UID, 101)][0], 200)
        self.assertEqual(captured["no_contract_roles"][(CLUB_UID, 103)][0], 350)
        self.assertEqual(captured["no_contract_roles"][(CLUB_UID, 104)][0], 500)

    def test_nested_tag_inside_tail_bytes_is_not_skipped(self) -> None:
        buf = bytearray(500)
        # First match: no-contract at offset 200 (tail spans 204..224)
        # Second match: contract nested inside its tail at offset 204!
        # Wait: contract at 204 writes bytes 204..217 (sel at 209..213, tid at 213..217).
        # No-contract at 200 reads lead at 214..216 and sel+tid at 216..224.
        # Use a shorter contract match at 200 (spans 200..213) and nested contract at 205
        # or place no-contract at 200 with nested tag at 204 using custom layout offsets.
        buf[200:204] = TAG
        # Nested TAG right at 204 (inside no-contract tail of offset 200)
        _write_contract(buf, 204, person_id=77)
        # Complete no-contract lead + selector + team_id for offset 200 at nc_sel_off=24 (lead at 222..224)
        buf[222:224] = NC_LEAD
        struct.pack_into("<II", buf, 224, 88 + ID_OFFSET, TEAM_ID)

        captured: dict[str, Any] = {}
        stubs = _build_fmsave_stubs(nc_sel_off=24, captured=captured)
        save = _make_fake_save(bytes(buf), record_offsets=())

        with _patch_fmsave_modules(stubs):
            rows = adapter.extract_club_staff_fast(save, CLUB_UID, {"club_team_ids": {TEAM_ID}})

        assert rows is not None
        pids = sorted(r["person_id"] for r in rows)
        self.assertEqual(pids, [77, 88])

    def test_single_branch_modes_contract_only_nc_only_and_neither(self) -> None:
        buf = bytearray(600)
        _write_contract(buf, 200, person_id=11)
        _write_no_contract(buf, 300, person_id=22)

        # 1. Contract-only (nc_sel_off=None)
        stubs_c = _build_fmsave_stubs(nc_sel_off=None)
        save = _make_fake_save(bytes(buf), record_offsets=())
        with _patch_fmsave_modules(stubs_c):
            rows_c = adapter.extract_club_staff_fast(save, CLUB_UID, {"club_team_ids": {TEAM_ID}})
        assert rows_c is not None
        self.assertEqual([r["person_id"] for r in rows_c], [11])

        # 2. No-contract-only (sel_off < len(TAG) => gap < 0)
        stubs_nc = _build_fmsave_stubs(sel_off=1, nc_sel_off=NC_SEL_OFF)
        with _patch_fmsave_modules(stubs_nc):
            rows_nc = adapter.extract_club_staff_fast(save, CLUB_UID, {"club_team_ids": {TEAM_ID}})
        assert rows_nc is not None
        self.assertEqual([r["person_id"] for r in rows_nc], [22])

        # 3. Neither enabled (gap < 0 and nc_sel_off=None), listed staff still decoded
        stubs_none = _build_fmsave_stubs(
            sel_off=1,
            nc_sel_off=None,
            listed_pairs=[(CLUB_UID, 33)],
            listed_header_by_person={33: 410},
        )
        with _patch_fmsave_modules(stubs_none):
            rows_none = adapter.extract_club_staff_fast(save, CLUB_UID, {"club_team_ids": {TEAM_ID}})
        assert rows_none is not None
        self.assertEqual([r["person_id"] for r in rows_none], [33])

    def test_human_manager_boundaries_with_and_without_records(self) -> None:
        buf = bytearray(1000)
        _write_contract(buf, 200, person_id=10)  # header = 180

        # Case A: Human manager at header 300 WITH found records; player header at 350 + 12 = 362
        cap_with: dict[str, Any] = {}
        stubs_with = _build_fmsave_stubs(
            human_info=("Boss", 900 + ID_OFFSET),
            human_header=300,
            human_records_result=[(320, (CLUB_UID, True))],
            captured=cap_with,
        )
        save_a = _make_fake_save(bytes(buf), record_offsets=(350, 700), pindex_offset=12)
        with _patch_fmsave_modules(stubs_with):
            rows_a = adapter.extract_club_staff_fast(save_a, CLUB_UID, {"club_team_ids": {TEAM_ID}})
        assert rows_a is not None
        by_pid_a = {r["person_id"]: r for r in rows_a}
        self.assertEqual(sorted(by_pid_a.keys()), [10, 900])
        self.assertEqual(cap_with["human_object_end"], 362)
        self.assertEqual(by_pid_a[10]["end"], 300)  # human_header is next boundary after 180
        self.assertEqual(by_pid_a[900]["end"], 362)  # player header 362 is next boundary after 300

        # Case B: Human manager at header 300 WITHOUT found records (removed from header_by_person).
        # Because staff_boundaries is built BEFORE deletion, staff person 10 (header 180)
        # must still see 300 as its next_header boundary!
        cap_without: dict[str, Any] = {}
        stubs_without = _build_fmsave_stubs(
            human_info=("Boss", 900 + ID_OFFSET),
            human_header=300,
            human_records_result=[],
            captured=cap_without,
        )
        save_b = _make_fake_save(bytes(buf), record_offsets=(500,), pindex_offset=12)
        with _patch_fmsave_modules(stubs_without):
            rows_b = adapter.extract_club_staff_fast(save_b, CLUB_UID, {"club_team_ids": {TEAM_ID}})
        assert rows_b is not None
        self.assertEqual([r["person_id"] for r in rows_b], [10])
        self.assertEqual(rows_b[0]["end"], 300)
        self.assertEqual(cap_without["closing_next_headers"][10], 300)

    def test_dual_bisect_empty_players_and_boundary_ordering(self) -> None:
        buf = bytearray(1000)
        _write_contract(buf, 200, person_id=10)  # header 180
        _write_contract(buf, 500, person_id=20)  # header 480

        # 1. Empty record_offsets: falls back cleanly to staff_boundaries (and len(game_db) at end)
        cap_empty: dict[str, Any] = {}
        stubs_empty = _build_fmsave_stubs(captured=cap_empty)
        save_empty = _make_fake_save(bytes(buf), record_offsets=(), pindex_offset=12)
        with _patch_fmsave_modules(stubs_empty):
            rows_empty = adapter.extract_club_staff_fast(save_empty, CLUB_UID, {"club_team_ids": {TEAM_ID}})
        assert rows_empty is not None
        by_pid_empty = {r["person_id"]: r for r in rows_empty}
        self.assertEqual(cap_empty["closing_next_headers"][10], 480)
        self.assertIsNone(cap_empty["closing_next_headers"][20])
        self.assertEqual(by_pid_empty[10]["end"], 480)
        self.assertEqual(by_pid_empty[20]["end"], len(buf))

        # 2. Player header closer than staff header (250+12=262 < 480) AND offset < player_header_offset
        cap_mix: dict[str, Any] = {}
        stubs_mix = _build_fmsave_stubs(
            listed_pairs=[(CLUB_UID, 5)],
            listed_header_by_person={5: 4},  # < player_header_offset (12)
            captured=cap_mix,
        )
        # Player headers at 10+12=22, 250+12=262, 600+12=612
        save_mix = _make_fake_save(bytes(buf), record_offsets=(10, 250, 600), pindex_offset=12)
        with _patch_fmsave_modules(stubs_mix):
            rows_mix = adapter.extract_club_staff_fast(save_mix, CLUB_UID, {"club_team_ids": {TEAM_ID}})
        assert rows_mix is not None
        self.assertEqual(cap_mix["closing_next_headers"][5], 22)
        self.assertEqual(cap_mix["closing_next_headers"][10], 262)
        self.assertEqual(cap_mix["closing_next_headers"][20], 612)

    def test_single_regex_scan_and_no_full_player_boundary_materialization(self) -> None:
        buf = bytearray(1000)
        _write_contract(buf, 200, person_id=10)
        _write_no_contract(buf, 350, person_id=20)

        no_iter_offsets = _NoIterRecordOffsets(tuple(i * 50 for i in range(1, 500)))
        save = _make_fake_save(bytes(buf), record_offsets=no_iter_offsets, pindex_offset=12)
        stubs = _build_fmsave_stubs()

        finditer_calls = 0
        real_compile = re.compile

        class _CountingPattern:
            def __init__(self, inner: re.Pattern[bytes]) -> None:
                self._inner = inner

            def finditer(self, data: bytes, *args: Any, **kwargs: Any) -> Any:
                nonlocal finditer_calls
                if data is save._context.section_buf:
                    finditer_calls += 1
                return self._inner.finditer(data, *args, **kwargs)

            def __getattr__(self, name: str) -> Any:
                return getattr(self._inner, name)

        # Stash reference to the exact game_db bytes object for identity check
        game_db_bytes = bytes(buf)
        save = _make_fake_save(game_db_bytes, record_offsets=no_iter_offsets, pindex_offset=12)
        save._context.section_buf = game_db_bytes

        def _spy_compile(pattern: Any, flags: int = 0) -> Any:
            return _CountingPattern(real_compile(pattern, flags))

        with _patch_fmsave_modules(stubs), mock.patch.object(adapter.re, "compile", side_effect=_spy_compile):
            rows = adapter.extract_club_staff_fast(save, CLUB_UID, {"club_team_ids": {TEAM_ID}})

        assert rows is not None
        self.assertEqual(sorted(r["person_id"] for r in rows), [10, 20])
        # Must scan game_db at most once (exactly once here)
        self.assertEqual(finditer_calls, 1)
        # Dual bisect used O(log N) indexing, never full iteration
        self.assertGreater(no_iter_offsets.getitem_calls, 0)
        self.assertLess(no_iter_offsets.getitem_calls, 50)

    def test_patch_fmsave_modules_isolates_prepopulated_player_scan_module(self) -> None:
        buf = bytearray(600)
        _write_contract(buf, 200, person_id=10)
        save = _make_fake_save(bytes(buf), record_offsets=(250, 500))
        stubs = _build_fmsave_stubs()

        sentinel = types.ModuleType("fmsave.readers.player_scan")

        def _sentinel_window_end(*_a: Any, **_kw: Any) -> int:
            raise AssertionError("pre-populated fmsave.readers.player_scan leaked into stubbed run")

        sentinel.window_end = _sentinel_window_end  # type: ignore[attr-defined]
        had_prev = "fmsave.readers.player_scan" in sys.modules
        prev_mod = sys.modules.get("fmsave.readers.player_scan")
        sys.modules["fmsave.readers.player_scan"] = sentinel
        try:
            with _patch_fmsave_modules(stubs):
                self.assertIsNot(sys.modules.get("fmsave.readers.player_scan"), sentinel)
                rows = adapter.extract_club_staff_fast(save, CLUB_UID, {"club_team_ids": {TEAM_ID}})
            self.assertIs(sys.modules.get("fmsave.readers.player_scan"), sentinel)
        finally:
            if had_prev and prev_mod is not None:
                sys.modules["fmsave.readers.player_scan"] = prev_mod
            else:
                sys.modules.pop("fmsave.readers.player_scan", None)

        assert rows is not None
        self.assertEqual([r["person_id"] for r in rows], [10])


if __name__ == "__main__":
    unittest.main()
