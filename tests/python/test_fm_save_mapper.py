"""Unit tests for public/fm-save-mapper.py and public/fm_layout_patcher.py.

Uses lightweight stub modules so tests run cleanly in CI and local Python 3.12+
without requiring the real fmsave wheel or a binary .fm save file.
"""

from __future__ import annotations

import importlib.util
import json
import os
import struct
import sys
import types
import unittest
from datetime import date, datetime, timezone
from unittest import mock


REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
PUBLIC_DIR = os.path.join(REPO_ROOT, "public")


def _install_stub_fmsave() -> types.ModuleType:
    """Install a minimal stub fmsave module tree if fmsave is not installed."""
    if "fmsave" in sys.modules:
        return sys.modules["fmsave"]
    try:
        import fmsave  # real wheel wins when installed (Docker/CI with the dependency)

        return fmsave
    except Exception:
        pass
    mod = types.ModuleType("fmsave")
    mod.__version__ = "0.18.5"
    mod.open = lambda *_a, **_kw: None  # type: ignore[attr-defined]
    sys.modules["fmsave"] = mod
    return mod


def _load_module(name: str, file_path: str) -> types.ModuleType:
    spec = importlib.util.spec_from_file_location(name, file_path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


_install_stub_fmsave()
layout_patcher = _load_module(
    "fm_layout_patcher", os.path.join(PUBLIC_DIR, "fm_layout_patcher.py")
)
mapper = _load_module(
    "fm_save_mapper_under_test", os.path.join(PUBLIC_DIR, "fm-save-mapper.py")
)


class _DummyContext:
    def __init__(self, cache: dict[str, object]) -> None:
        self._cache = cache


class _DummySave:
    def __init__(self, cache: dict[str, object]) -> None:
        self._context = _DummyContext(cache)

    def close(self) -> None:
        pass


class _TrackableMemoryView:
    """Tracks whether memoryview-like object is explicitly released."""

    def __init__(self, data: bytes) -> None:
        self._mv = memoryview(data)
        self.released = False

    def __len__(self) -> int:
        return len(self._mv)

    def __getitem__(self, key: object) -> object:
        return self._mv[key]  # type: ignore[index]

    def release(self) -> None:
        self.released = True
        self._mv.release()


class TestFmSaveMapperHardening(unittest.TestCase):
    def setUp(self) -> None:
        mapper.step_close()
        layout_patcher.reset_patch_telemetry()

    def tearDown(self) -> None:
        mapper.step_close()
        layout_patcher.reset_patch_telemetry()

    def test_evict_finished_span_phase_cache_drops_span_keeps_club_and_team(self) -> None:
        cache = {
            "span_records": [1, 2, 3],
            "fixture_index": {"a": 1},
            "league_table_cache": {"b": 2},
            "competition_rules_map": {"c": 3},
            "stage_index": {"d": 4},
            "stadium_names": {"e": 5},
            "club_index": {"keep": True},
            "club_span_bridge": {"keep_club": True},
            "team_index": {"keep_team": True},
            "managed_gate": {"keep_other": True},
        }
        save = _DummySave(cache)
        mapper._evict_finished_span_phase_cache(save)

        for dropped in (
            "span_records",
            "fixture_index",
            "league_table_cache",
            "competition_rules_map",
            "stage_index",
            "stadium_names",
        ):
            self.assertNotIn(dropped, cache)

        self.assertIn("club_index", cache)
        self.assertIn("club_span_bridge", cache)
        self.assertIn("team_index", cache)
        self.assertIn("managed_gate", cache)

    def test_step_close_clears_player_match_stats_raw_and_players_fast_decoded(self) -> None:
        mapper._STATE["player_match_stats_raw"] = {"101": [{"rating": 7.5}]}
        mapper._STATE["players_fast_decoded"] = True
        mapper.step_close()

        self.assertNotIn("player_match_stats_raw", mapper._STATE)
        self.assertFalse(mapper._STATE.get("players_fast_decoded"))

    def test_finalize_payload_dict_and_step_finalize_scrub_ca_pa_identically(self) -> None:
        def _seed() -> None:
            mapper._STATE["meta"] = {
                "saveName": "test.fm",
                "clubName": "KVV Zelzate",
                "gameDate": "2027-02-15",
                "build": "27.1.0",
            }
            mapper._STATE["players_out"] = [
                {
                    "uid": 101,
                    "name": "Test Striker",
                    "ca": 145,
                    "pa": 165,
                    "currentAbility": 145,
                    "potentialAbility": 165,
                    "ability": 3.5,
                    "attributes": {"finishing": 15},
                }
            ]

        fixed_now = datetime(2027, 2, 15, 12, 0, 0, tzinfo=timezone.utc)

        class _FixedDateTime(datetime):
            @classmethod
            def now(cls, tz: timezone | None = None) -> datetime:
                return fixed_now if tz is None else fixed_now.astimezone(tz)

        with mock.patch.object(layout_patcher, "datetime", _FixedDateTime):
            _seed()
            dict_payload = mapper._finalize_payload_dict()
            _seed()
            step_payload = json.loads(mapper.step_finalize())

        self.assertEqual(dict_payload, step_payload)
        self.assertEqual(
            step_payload["meta"]["patchCompatibility"]["generatedAtIso"],
            "2027-02-15T12:00:00+00:00",
        )
        p0 = step_payload["players"][0]
        self.assertNotIn("ca", p0)
        self.assertNotIn("pa", p0)
        self.assertNotIn("currentAbility", p0)
        self.assertNotIn("potentialAbility", p0)
        self.assertEqual(p0["name"], "Test Striker")
        self.assertEqual(p0["ability"], 3.5)

    def test_step_4_4_respects_players_fast_decoded_after_step_4_3_clears_club_index_refs(
        self,
    ) -> None:
        calls = {"contracts": 0, "bans": 0}

        class _FailIfCalledSave:
            def contracts(self) -> list[object]:
                calls["contracts"] += 1
                return []

            def bans(self) -> list[object]:
                calls["bans"] += 1
                return []

        mapper._STATE["save"] = _FailIfCalledSave()
        mapper._STATE["squad_uids"] = {101}
        mapper._STATE["players_out"] = [{"uid": 101, "name": "Test Player", "wagePw": 500}]
        mapper._STATE["club_index_refs"] = None  # cleared by step_4_3_season_history
        mapper._STATE["players_fast_decoded"] = True
        mapper._STATE["missing_contract_uids"] = set()
        mapper._STATE["suspensions_hint_uids"] = set()

        result = json.loads(mapper.step_4_4_contracts_and_suspensions(fast_sync=False))
        self.assertEqual(calls["contracts"], 0)
        self.assertEqual(calls["bans"], 0)
        self.assertEqual(result["suspensionsCount"], 0)

    def test_staff_people_management_preferred_over_legacy_man_management(self) -> None:
        class _StaffAttrs:
            people_management = 18
            attacking = 15
            tactical = 14
            judging_player_ability = 13
            judging_player_potential = 13

        class _StaffRow:
            uid = 501
            name = "Head Coach"
            role = "Assistant Manager"
            club_uid = 77
            age = 42
            nationality = "BEL"
            wage = 900
            contract_expiry = date(2028, 6, 30)
            attributes = _StaffAttrs()

        class _StaffSave:
            def staff(self) -> list[object]:
                return [_StaffRow()]

            def clubs(self) -> list[object]:
                return []

        mapper._STATE["save"] = _StaffSave()
        mapper._STATE["club_uid"] = 77
        mapper._STATE["club_name"] = "KVV Zelzate"
        mapper._STATE["game_date"] = date(2027, 2, 15)

        mapper.step_3_2_staff()
        staff_out = mapper._STATE["staff_out"]
        self.assertEqual(len(staff_out), 1)
        self.assertEqual(staff_out[0]["attributes"]["man_management"], 18)

    def test_team_match_stats_fast_handles_generator_and_releases_memoryview(self) -> None:
        """Verify _extract_club_team_match_stats_fast coerces generators before reversed(),
        returns newest-first entries, and always releases the section memoryview."""
        from datetime import datetime

        mod_names = (
            "fmsave._layouts",
            "fmsave._save",
            "fmsave.models",
            "fmsave.models.team_match_stats",
            "fmsave.readers",
            "fmsave.readers.team_match_stats",
        )
        saved_modules = {k: sys.modules.get(k) for k in mod_names}
        view_holder: dict[str, _TrackableMemoryView] = {}

        class _FakeHeader:
            def __init__(self, idx: int, team_id: int) -> None:
                self.idx = idx
                self.competition_id = 1
                self.home_team_id = team_id
                self.away_team_id = 999
                self.kick_off = datetime(2027, 2, 1 + idx, 15, 0)

            def __hash__(self) -> int:
                return hash((self.idx, self.home_team_id, self.away_team_id))

            def __eq__(self, other: object) -> bool:
                return isinstance(other, _FakeHeader) and self.idx == other.idx

        class _FakeSectionCtx:
            def __enter__(self) -> bytes:
                return b"\x00\x01\x02\x03" * 8

            def __exit__(self, *_args: object) -> None:
                pass

        class _FakeCtx:
            info = types.SimpleNamespace(
                section_schemas={"match_reports": object()},
                build="27.1.0",
                known_build=True,
                file_name="test.fm",
            )

            def section(self, _name: str) -> _FakeSectionCtx:
                return _FakeSectionCtx()

        class _FakeSave:
            _context = _FakeCtx()

        fake_layout = types.SimpleNamespace(
            anchor_run=b"ANCH",
            record_variants=(),
            maximum_expansion=10,
            maximum_report_bytes=4096,
        )

        layouts_mod = types.ModuleType("fmsave._layouts")
        layouts_mod.MatchReportLayout = object  # type: ignore[attr-defined]
        layouts_mod.find_layout = lambda *_a: types.SimpleNamespace(  # type: ignore[attr-defined]
            layout=fake_layout, exact=True
        )

        save_mod = types.ModuleType("fmsave._save")
        save_mod.MATCH_REPORTS_SECTION = "match_reports"  # type: ignore[attr-defined]

        models_pkg = types.ModuleType("fmsave.models")
        tms_model_mod = types.ModuleType("fmsave.models.team_match_stats")
        tms_model_mod.TeamMatchStats = lambda **kw: types.SimpleNamespace(**kw)  # type: ignore[attr-defined]

        readers_pkg = types.ModuleType("fmsave.readers")
        tms_mod = types.ModuleType("fmsave.readers.team_match_stats")
        tms_mod.index_entries = lambda *_a, **_kw: ((i * 4, 4) for i in range(4))  # type: ignore[attr-defined]
        tms_mod._decompress = lambda chunk, _l: bytes([chunk[0]]) + b"RPT"  # type: ignore[attr-defined]
        tms_mod._header = lambda report, _l: _FakeHeader(report[0], 42)  # type: ignore[attr-defined]
        tms_mod._squads = lambda *_a: types.SimpleNamespace(  # type: ignore[attr-defined]
            home="H", away="A", detailed=True, trailing_walk=False
        )
        tms_mod._team_values = lambda *_a: {  # type: ignore[attr-defined]
            "passes_completed": 100,
            "ball_distribution_units": 50,
            "xg": 1.2,
        }
        tms_mod._possession = lambda h, a: (50, 50)  # type: ignore[attr-defined]
        tms_mod._shares_half_up = lambda h, a: (50, 50)  # type: ignore[attr-defined]

        # Encode index 0..3 into bytes 0, 4, 8, 12 of section buffer
        section_bytes = bytearray(16)
        for i in range(4):
            section_bytes[i * 4] = i

        class _IndexedSectionCtx(_FakeSectionCtx):
            def __enter__(self) -> bytes:
                return bytes(section_bytes)

        _FakeCtx.section = lambda self, _n: _IndexedSectionCtx()  # type: ignore[method-assign]

        sys.modules["fmsave._layouts"] = layouts_mod
        sys.modules["fmsave._save"] = save_mod
        sys.modules["fmsave.models"] = models_pkg
        sys.modules["fmsave.models.team_match_stats"] = tms_model_mod
        sys.modules["fmsave.readers"] = readers_pkg
        sys.modules["fmsave.readers.team_match_stats"] = tms_mod

        orig_mv = mapper.__dict__.get("memoryview")

        def _fake_mv(buf: bytes) -> _TrackableMemoryView:
            mv = _TrackableMemoryView(buf)
            view_holder["mv"] = mv
            return mv

        mapper.__dict__["memoryview"] = _fake_mv
        try:
            rows = mapper._extract_club_team_match_stats_fast(_FakeSave(), 42)
            self.assertIsNotNone(rows)
            assert rows is not None
            home_days = [r.date.day for r in rows if r.is_home]
            # Entries 0..3 iterated newest-first -> days 4, 3, 2, 1
            self.assertEqual(home_days, [4, 3, 2, 1])
            self.assertIn("mv", view_holder)
            self.assertTrue(view_holder["mv"].released)
        finally:
            if orig_mv is None:
                mapper.__dict__.pop("memoryview", None)
            else:
                mapper.__dict__["memoryview"] = orig_mv
            for k, v in saved_modules.items():
                if v is None:
                    sys.modules.pop(k, None)
                else:
                    sys.modules[k] = v

    def test_layout_patcher_reset_telemetry_and_clean_status(self) -> None:
        layout_patcher._note_fallback("test_section")
        self.assertEqual(layout_patcher._fallback_count("test_section"), 1)

        layout_patcher.reset_patch_telemetry()
        self.assertEqual(layout_patcher._PATCH_TELEMETRY["fallbacks"], {})
        summary = layout_patcher.build_patch_compatibility_summary("27.1.0+2505117")
        club_table_sec = next(
            s for s in summary["sections"] if s["id"] == "club_table"
        )
        self.assertNotEqual(club_table_sec["status"], "fallback")

    def test_degraded_captaincy_reader_rejection_surfaces_in_patch_compatibility(self) -> None:
        class UnsupportedGameError(Exception):
            pass

        class ReaderCheckError(Exception):
            pass

        mapper.step_close()
        layout_patcher.reset_patch_telemetry()
        try:
            failing_save = types.SimpleNamespace(
                captaincy=lambda: (_ for _ in ()).throw(
                    UnsupportedGameError("captaincy unsupported")
                )
            )
            self.assertIsNone(mapper._extract_captaincy(failing_save, 50))
            mapper._record_degraded_section(
                "pending_contract_renewals", ReaderCheckError("bad marker")
            )

            section_status = mapper._collect_patch_section_status()
            self.assertFalse(section_status["captaincy"])
            self.assertFalse(section_status["pending_contract_renewals"])

            compat = mapper._build_patch_compatibility("27.2.1+2536568", section_status)
            sec_by_id = {s["id"]: s for s in compat["sections"]}
            self.assertEqual(sec_by_id["captaincy"]["status"], "unavailable")
            self.assertIn("UnsupportedGameError", sec_by_id["captaincy"]["detail"])
            self.assertEqual(sec_by_id["pending_contract_renewals"]["status"], "unavailable")
            self.assertIn("ReaderCheckError", sec_by_id["pending_contract_renewals"]["detail"])
            self.assertTrue(bool(compat["advisory"]))
        finally:
            mapper.step_close()
            layout_patcher.reset_patch_telemetry()

    def test_scan_shortlist_entries_from_humans_bytes_anchored_and_empty(self) -> None:
        import struct

        # Pack FM 4-byte date: day 102 of 2027 -> 2027-04-12
        dt_bytes = struct.pack("<HH", (0x6A00 | 102), 2027)
        focus_prefix = b"\x00" * 128 + b"\xfe\x03\xff\xff\xff\xff" + struct.pack("<I", 28000) + (b"\x00" * 14)

        # 1. Populated shortlist: 2 valid players (with duplicate) + 1 staff entry (kind=2, ignored)
        entries_buf = (
            struct.pack("<I", 4)
            + struct.pack("<HI", 1, 101) + dt_bytes
            + struct.pack("<HI", 2, 555) + dt_bytes
            + struct.pack("<HI", 1, 202) + dt_bytes
            + struct.pack("<HI", 1, 101) + dt_bytes
        )
        hb = focus_prefix + entries_buf + (b"\x00" * 64)
        parsed = mapper._scan_shortlist_entries_from_humans_bytes(hb, valid_pindices={100, 201})
        self.assertEqual([sel for sel, _ in parsed], [101, 202])
        self.assertEqual(str(parsed[0][1]), "2027-04-12")

        # 2. Explicitly empty shortlist (count=0): returns []
        hb_empty = focus_prefix + struct.pack("<I", 0) + (b"\x00" * 64)
        self.assertEqual(mapper._scan_shortlist_entries_from_humans_bytes(hb_empty, valid_pindices={100}), [])

    def test_extract_manager_shortlist_rich_fields_and_zero_ca_pa(self) -> None:
        from datetime import date

        mapper.step_close()
        mapper._STATE["players_out"] = [{"uid": 9001, "name": "Already Ours"}]

        class _Clause:
            def __init__(self, kind: str, value: int) -> None:
                self.kind = kind
                self.value = value
                self.parameter = None

        class _Contract:
            def __init__(self, wage: int, end_dt: date) -> None:
                self.wage = wage
                self.end = end_dt
                self.squad_status = "REGULAR_STARTER"
                self.clauses = [_Clause("MINIMUM_FEE_RELEASE", 45000)]

        class _Attrs:
            def __init__(self) -> None:
                for k in (
                    "corners", "crossing", "dribbling", "finishing", "first_touch",
                    "free_kick_taking", "heading", "long_shots", "long_throws", "marking",
                    "passing", "penalty_taking", "tackling", "technique", "aggression",
                    "anticipation", "bravery", "composure", "concentration", "decisions",
                    "determination", "flair", "leadership", "off_the_ball", "positioning",
                    "teamwork", "vision", "work_rate", "acceleration", "agility", "balance",
                    "jumping_reach", "natural_fitness", "pace", "stamina", "strength",
                    "aerial_reach", "command_of_area", "communication", "eccentricity",
                    "handling", "kicking", "one_on_ones", "punching", "reflexes",
                    "rushing_out", "throwing",
                ):
                    setattr(self, k, 14)
                self.determination = 17
                self.left_foot = 18
                self.right_foot = 8

        class _ShortlistPlayer:
            def __init__(self, uid: int, name: str, club_uid: int | None, club_name: str | None, wage: int, tv: int | None) -> None:
                self.uid = uid
                self.name = name
                self.age = 21
                self.nation_id = 0
                self.club_uid = club_uid
                self.club_name = club_name
                self.natural_positions = ("DR",)
                self.accomplished_positions = ("WBR", "DL")
                self.positions = {"dr": 20, "wbr": 17, "dl": 15}
                self.attributes = _Attrs()
                self.personality = types.SimpleNamespace(professionalism=17, ambition=15, consistency=16, important_matches=15, injury_proneness=5, versatility=16)
                self.traits = ("Gets Forward Whenever Possible",)
                self.height = 182
                self.transfer_value = tv
                self.transfer_value_state = "ok" if tv else "zero"
                self.contract = _Contract(wage, date(2028, 6, 30)) if club_uid else None
                self.ability = types.SimpleNamespace(current=115, potential=142)

        class _MockSave:
            def nations(self) -> list[object]:
                return [types.SimpleNamespace(nation_id=0, database_id=757)]

            def shortlist(self) -> list[object]:
                return [
                    _ShortlistPlayer(501, "Arne De Schepper", 777, "SK Roeselare", 260, 12000),
                    _ShortlistPlayer(502, "Benoit Olivier", None, None, 0, None),
                    _ShortlistPlayer(999, "Own Club Player", 18104898, "KVV Zelzate", 300, 15000),
                    _ShortlistPlayer(9001, "Already Ours", 888, "Other FC", 200, 5000),
                ]

        out = mapper.deep_scrub_ca_pa(
            mapper._extract_manager_shortlist(_MockSave(), club_uid=18104898, game_date=date(2027, 9, 15))
        )
        self.assertEqual([t["name"] for t in out], ["Arne De Schepper", "Benoit Olivier"])
        first = out[0]
        self.assertEqual(first["shortlistOrigin"], "in_game_shortlist")
        self.assertEqual(first["nationality"], "Belgium")
        self.assertEqual(first["preferredFoot"], "Left")
        self.assertEqual(first["heightCm"], 182)
        self.assertEqual(first["currentWagePw"], 260)
        self.assertEqual(first["transferValue"], 12000)
        self.assertEqual(first["transferValueState"], "ok")
        self.assertEqual(first["secondaryPositions"], ["WBR", "DL"])
        self.assertEqual(first["contractDetails"]["releaseClauses"][0]["amount"], 45000)
        self.assertTrue(bool(first["personality"]))
        self.assertIn("Consistent Performer", first["scoutBadges"])
        self.assertNotIn("ca", first)
        self.assertNotIn("pa", first)


class TestFmsave0144Adoption(unittest.TestCase):
    """fmsave 0.14.4 additions: staff jobs, native-first role labels, sponsorship flags."""

    class _StaffJob:
        def __init__(self, name: str) -> None:
            self.label = types.SimpleNamespace(name=name)

    def _staff(self, with_new_fields: bool) -> object:
        staff = types.SimpleNamespace(uid=77, name="Kris De Vos")
        if with_new_fields:
            staff.secondary_job = self._StaffJob("SET_PIECE_COACH")
            staff.job_ratings = types.SimpleNamespace(
                fitness_coach=12,
                goalkeeping_coach=4,
                set_piece_coach=17,
                loan_manager=None,
                physio=3,
                sports_scientist=9,
            )
        return staff

    def test_staff_secondary_job_and_job_ratings_extracted_directly(self) -> None:
        staff = self._staff(with_new_fields=True)
        self.assertEqual(mapper._resolve_staff_secondary_job(staff), "Set Piece Coach")
        self.assertEqual(
            mapper._resolve_staff_job_ratings(staff),
            {
                "fitness_coach": 12,
                "goalkeeping_coach": 4,
                "set_piece_coach": 17,
                "loan_manager": None,
                "physio": 3,
                "sports_scientist": 9,
            },
        )

    def test_staff_job_ratings_absent_when_save_carries_none(self) -> None:
        self.assertIsNone(mapper._resolve_staff_job_ratings(self._staff(with_new_fields=False)))
        self.assertIsNone(mapper._resolve_staff_secondary_job(self._staff(with_new_fields=False)))

    def test_role_labels_stay_native_first_and_report_their_source(self) -> None:
        # Native wins even when fmsave disagrees, so the UI keeps its verified names.
        self.assertEqual(
            mapper._resolve_tactic_slot_roles("Inside Winger", "Tracking Winger", "Inverted Winger", "Wide Midfielder"),
            ("Inside Winger", "Tracking Winger", "native"),
        )
        # Upstream fills the gaps where the bit table has no role for the slot — but only with
        # names the Hub's own vocabulary knows ("Inverted Winger" is not in fm27Roles.json).
        self.assertEqual(
            mapper._resolve_tactic_slot_roles(None, "Tracking Winger", "Inverted Winger", "Wide Midfielder"),
            (None, "Tracking Winger", "native"),
        )
        self.assertEqual(
            mapper._resolve_tactic_slot_roles(None, None, "Inverted Winger", "Wide Midfielder"),
            (None, "Wide Midfielder", "upstream"),
        )
        self.assertEqual(
            mapper._resolve_tactic_slot_roles(None, None, None, None),
            (None, None, "none"),
        )

    def test_native_role_decoder_reads_the_slot_role_bits(self) -> None:
        # 0x400004 (DR, FB) decodes through the slot's secondHigh word, as upstream reports it.
        self.assertEqual(
            mapper._decode_fm27_native_role("ip", [{"secondHigh": 0x400004}], 0),
            "Full-Back",
        )
        self.assertEqual(
            mapper._decode_fm27_native_role("oop", [{"secondHigh": 0x800002}], 0),
            "Sweeper Keeper",
        )
        self.assertIsNone(mapper._decode_fm27_native_role("ip", [{"secondHigh": 0x400000}], 0))

    def test_staff_contract_fields_read_flat_fmsave_staff_row(self) -> None:
        # fmsave's Staff row carries the contract flat (has_contract/wage/contract_end);
        # reading s.contract returned None for every row and zeroed the whole staff payroll.
        row = types.SimpleNamespace(has_contract=True, wage=1250, contract_end=date(2027, 6, 30))
        self.assertEqual(mapper._staff_contract_fields(row), (1250, "30/06/2027"))

        expired = types.SimpleNamespace(has_contract=False, wage=900, contract_end=date(2026, 1, 1))
        self.assertEqual(mapper._staff_contract_fields(expired), (None, None))

        unreadable = types.SimpleNamespace(has_contract=True)
        self.assertEqual(mapper._staff_contract_fields(unreadable), (None, None))

    def test_staff_contract_fields_fall_back_to_nested_contract(self) -> None:
        nested = types.SimpleNamespace(
            has_contract=True,
            contract=types.SimpleNamespace(wage=800, end=date(2028, 1, 15)),
        )
        self.assertEqual(mapper._staff_contract_fields(nested), (800, "15/01/2028"))

    def test_sponsorship_dataclass_serializes_dates_reordered(self) -> None:
        from dataclasses import dataclass

        @dataclass(frozen=True, slots=True)
        class FakeSponsorship:
            club_uid: int
            start: date
            end: date
            dates_reordered: bool

        out = mapper._to_json_safe(
            FakeSponsorship(club_uid=9, start=date(2026, 7, 1), end=date(2027, 6, 30), dates_reordered=True)
        )
        self.assertEqual(
            out,
            {
                "club_uid": 9,
                "start": "2026-07-01",
                "end": "2027-06-30",
                "dates_reordered": True,
            },
        )


class _FakeSeasonModules:
    """Install lightweight fmsave season modules for parser-only tests."""

    def __init__(self) -> None:
        self._saved: dict[str, types.ModuleType] = {}

    def __enter__(self) -> None:
        import fmsave

        history = types.ModuleType("fmsave.readers.season_history")
        history._ABSENT = 0xFFFFFFFF  # type: ignore[attr-defined]
        stats = types.ModuleType("fmsave.readers.season_stats")
        stats.RawSeasonRecord = lambda key, own, other: (key, own, other)  # type: ignore[attr-defined]
        stats._LIST_END = 0  # type: ignore[attr-defined]
        stats._RECORD_PRESENT = 1  # type: ignore[attr-defined]
        stats._SECTION_MAGIC = b"STAT"  # type: ignore[attr-defined]
        stats._SECTION_HEADER_BYTES = 6  # type: ignore[attr-defined]
        stats._U32 = struct.Struct("<I")  # type: ignore[attr-defined]
        readers = types.ModuleType("fmsave.readers")
        readers.season_history = history  # type: ignore[attr-defined]
        readers.season_stats = stats  # type: ignore[attr-defined]
        for name, module in (
            ("fmsave.readers", readers),
            ("fmsave.readers.season_history", history),
            ("fmsave.readers.season_stats", stats),
        ):
            self._saved[name] = sys.modules.get(name)  # type: ignore[assignment]
            sys.modules[name] = module
        self._fmsave = fmsave

    def __exit__(self, *exc: object) -> None:
        for name, module in self._saved.items():
            if module is None:
                sys.modules.pop(name, None)
            else:
                sys.modules[name] = module


class SelectiveParserTests(unittest.TestCase):
    def test_history_index_materialises_only_wanted_selectors(self) -> None:
        layout = types.SimpleNamespace(
            index_header=b"IDX", footer=b"END", unit_bytes=4
        )
        body = b"".join(
            [
                b"IDX",
                struct.pack("<I", 0),  # singles
                struct.pack("<I", 3),  # lists
                struct.pack("<I", 0),  # selector 0, empty
                struct.pack("<I", 2) + struct.pack("<I", 10) + struct.pack("<I", 5),
                struct.pack("<I", 1) + struct.pack("<I", 7),
                struct.pack("<I", 0),  # free list
                struct.pack("<I", 4),  # unit bytes
                b"END",
            ]
        )
        with _FakeSeasonModules():
            lists, count = mapper._fmsave_adapter.parse_history_index_for_selectors(body, layout, {1})
        self.assertEqual(count, 3)
        self.assertEqual(lists, {1: (10, 15)})

    def test_season_stats_walk_keeps_only_wanted_players(self) -> None:
        layout = types.SimpleNamespace(
            section_schema=7,
            line_bytes=2,
            line_marker=b"L",
            header_bytes=2,
            own_slots=2,
            block_bytes=2,
            maximum_other_teams=0,
            other_team_lead_bytes=0,
            other_team_slots=0,
            maximum_rating_items=0,
            rating_item_bytes=0,
            maximum_form_entries=0,
            form_entry_bytes=0,
            footer_bytes=2,
        )

        def record(key: int) -> bytes:
            return b"".join(
                [
                    b"\x01",
                    struct.pack("<I", key),
                    b"HH",  # header_bytes
                    b"Lx",  # slot 0: a line
                    b"\x00",  # slot 1: absent
                    b"bb",  # block_bytes
                    struct.pack("<I", 0),  # other teams
                    struct.pack("<I", 0),  # rating items
                    b"\x00",  # form entries
                ]
            )

        body = (
            b"STAT"
            + struct.pack("<H", 7)
            + record(5)
            + record(9)
            + b"\x00"
            + b"FF"
        )
        with _FakeSeasonModules():
            rows = mapper._fmsave_adapter.walk_season_stats_for_keys(body, layout, "fake.fm", {9})
            both = mapper._fmsave_adapter.walk_season_stats_for_keys(body, layout, "fake.fm", {5, 9})
        self.assertEqual([row[0] for row in rows], [9])
        self.assertEqual([row[0] for row in both], [5, 9])


class TestOnTrialPlayerDetection(unittest.TestCase):
    """BUG-011: Verify free-agent trialists are detected without false positives on
    amateur, non-contract, youth, part-time, full-time, or loaned players."""

    def test_detects_fm27_free_agent_trialist_and_labels_promised_playing_time(self) -> None:
        from datetime import date
        from types import SimpleNamespace

        chain_entry = SimpleNamespace(
            club_uid=5103643,
            club_name="Eastbourne Borough",
            team_id=7872,
            wage=0,
            start=date(2027, 9, 12),
            end=None,
            has_terms=False,
        )
        contract = SimpleNamespace(
            wage=0,
            start=date(2027, 9, 12),
            end=date(2027, 10, 17),
            end_source="player_record",
            squad_status=None,
            kind=None,
            on_loan=False,
            chain=(chain_entry,),
            chain_club_uids_with_terms=(),
            clauses=(),
        )
        player = SimpleNamespace(on_loan=False, contract=contract)

        is_trial = mapper._is_player_on_trial(player, contract, date(2027, 9, 15))
        self.assertTrue(is_trial)

        details = mapper._extract_contract_details(contract, player, is_on_trial=is_trial)
        self.assertEqual(details["promisedPlayingTime"], "On Trial")

    def test_does_not_flag_amateur_or_non_contract_zero_wage_players(self) -> None:
        from datetime import date
        from types import SimpleNamespace

        for raw_kind in (2, 4):  # 2 = Amateur, 4 = Non-Contract
            chain_entry = SimpleNamespace(has_terms=True)
            contract = SimpleNamespace(
                wage=0,
                start=date(2027, 5, 29),
                end=None,
                end_source="none",
                squad_status=SimpleNamespace(raw=10, value="breakthrough_prospect"),
                kind=SimpleNamespace(raw=raw_kind, value=-1),
                on_loan=False,
                chain=(chain_entry,),
                chain_club_uids_with_terms=(18104898,),
            )
            player = SimpleNamespace(on_loan=False, contract=contract)
            self.assertFalse(
                mapper._is_player_on_trial(player, contract, date(2027, 9, 15)),
                f"kind={raw_kind} should not be flagged as on trial",
            )

    def test_does_not_flag_loaned_or_paid_permanent_players(self) -> None:
        from datetime import date
        from types import SimpleNamespace

        loan_contract = SimpleNamespace(
            wage=0,
            start=date(2027, 9, 1),
            end=date(2027, 10, 1),
            end_source="player_record",
            squad_status=None,
            kind=None,
            on_loan=True,
            chain=(SimpleNamespace(has_terms=False),),
            chain_club_uids_with_terms=(),
        )
        self.assertFalse(
            mapper._is_player_on_trial(
                SimpleNamespace(on_loan=True), loan_contract, date(2027, 9, 15)
            )
        )

        paid_contract = SimpleNamespace(
            wage=452,
            start=date(2027, 4, 15),
            end=date(2028, 6, 30),
            end_source="contract",
            squad_status=SimpleNamespace(raw=4, value="squad_player"),
            kind=SimpleNamespace(raw=0, value=-1),
            on_loan=False,
            chain=(SimpleNamespace(has_terms=True),),
            chain_club_uids_with_terms=(18104898,),
        )
        self.assertFalse(
            mapper._is_player_on_trial(
                SimpleNamespace(on_loan=False), paid_contract, date(2027, 9, 15)
            )
        )

    def test_detects_contracted_trialist_from_another_club_and_scrubs_parent_clauses(self) -> None:
        """BUG-012: A player contracted to another club who is on trial at the managed
        club has chain[0] at the managed club (has_terms=False, wage=0) and chain[1] at
        the parent club (has_terms=True, wage>0), with on_loan=False. fmsave promotes
        the parent club's terms onto player.contract — we must detect the trial and
        never copy the parent club's clauses or bonuses."""
        from datetime import date
        from types import SimpleNamespace

        trial_reg = SimpleNamespace(
            club_uid=18104898,
            club_name="KVV Zelzate",
            team_id=13943,
            wage=0,
            start=date(2027, 10, 3),
            end=None,
            has_terms=False,
        )
        parent_contract = SimpleNamespace(
            club_uid=13135380,
            club_name="FC Lubumbashi Sport",
            team_id=12177,
            wage=851,
            start=date(2027, 7, 16),
            end=date(2029, 6, 30),
            has_terms=True,
        )
        parent_clause = SimpleNamespace(
            kind=SimpleNamespace(label="MINIMUM_FEE_RELEASE_DOMESTIC", raw=18),
            parameter=None,
            value=132358,
        )
        contract = SimpleNamespace(
            club_uid=13135380,
            club_name="FC Lubumbashi Sport",
            wage=851,
            start=date(2027, 7, 16),
            end=date(2029, 6, 30),
            end_source="contract",
            squad_status=SimpleNamespace(raw=2, label="IMPORTANT_PLAYER"),
            kind=None,
            on_loan=False,
            chain=(trial_reg, parent_contract),
            chain_club_uids_with_terms=(13135380,),
            clauses=(parent_clause,),
            appearance_fee=340,
        )
        player = SimpleNamespace(club_uid=18104898, on_loan=False, contract=contract)

        is_trial = mapper._is_player_on_trial(
            player, contract, date(2027, 10, 3), club_uid=18104898
        )
        self.assertTrue(is_trial)

        details = mapper._extract_contract_details(contract, player, is_on_trial=is_trial)
        self.assertEqual(details["promisedPlayingTime"], "On Trial")
        self.assertEqual(details["releaseClauses"], [])
        self.assertEqual(details["otherClauses"], [])
        self.assertEqual(details["bonuses"], {})
        self.assertEqual(details["optionalExtensionYears"], 0)

    def test_does_not_flag_player_with_future_transfer_out_or_loaned_in_multi_chain(self) -> None:
        from datetime import date
        from types import SimpleNamespace

        # Managed-club player who has agreed a future move to another club
        future_out_contract = SimpleNamespace(
            club_uid=18104898,
            wage=0,
            start=date(2027, 6, 4),
            end=None,
            end_source="none",
            squad_status=SimpleNamespace(raw=11, label="FUTURE_PROSPECT"),
            kind=SimpleNamespace(raw=4, label="UNKNOWN"),
            on_loan=False,
            chain=(
                SimpleNamespace(club_uid=18104898, wage=0, has_terms=True),
                SimpleNamespace(club_uid=296, wage=0, has_terms=True),
            ),
            chain_club_uids_with_terms=(18104898, 296),
        )
        self.assertFalse(
            mapper._is_player_on_trial(
                SimpleNamespace(club_uid=18104898, on_loan=False),
                future_out_contract,
                date(2027, 10, 3),
                club_uid=18104898,
            )
        )

        # Loaned-in player: has_terms=False at managed club + parent club terms, but on_loan=True
        loaned_in_contract = SimpleNamespace(
            club_uid=13135380,
            wage=851,
            start=date(2027, 7, 16),
            end=date(2029, 6, 30),
            end_source="contract",
            squad_status=SimpleNamespace(raw=2, label="IMPORTANT_PLAYER"),
            kind=None,
            on_loan=True,
            chain=(
                SimpleNamespace(club_uid=18104898, wage=0, has_terms=False),
                SimpleNamespace(club_uid=13135380, wage=851, has_terms=True),
            ),
            chain_club_uids_with_terms=(13135380,),
        )
        self.assertFalse(
            mapper._is_player_on_trial(
                SimpleNamespace(club_uid=18104898, on_loan=True),
                loaned_in_contract,
                date(2027, 10, 3),
                club_uid=18104898,
            )
        )

    def test_trial_detection_ignores_unaccepted_unpaid_chain_entries(self) -> None:
        from datetime import date
        from types import SimpleNamespace

        # Accepted parent contract plus trailing NOT_ACCEPTED and OPEN unpaid entries at our club
        for rejected_status in (
            SimpleNamespace(raw=3, label=SimpleNamespace(name="NOT_ACCEPTED"), label_text="NOT_ACCEPTED"),
            SimpleNamespace(raw=1, label=SimpleNamespace(name="OPEN"), label_text="OPEN"),
        ):
            contract = SimpleNamespace(
                club_uid=13135380,
                wage=851,
                start=date(2027, 7, 16),
                end=date(2029, 6, 30),
                end_source="contract",
                squad_status=SimpleNamespace(raw=2, label="IMPORTANT_PLAYER"),
                kind=None,
                on_loan=False,
                chain=(
                    SimpleNamespace(
                        club_uid=13135380,
                        wage=851,
                        has_terms=True,
                        offer_status=SimpleNamespace(raw=2, label=SimpleNamespace(name="ACCEPTED")),
                    ),
                    SimpleNamespace(
                        club_uid=18104898,
                        wage=0,
                        has_terms=False,
                        offer_status=rejected_status,
                    ),
                ),
                chain_club_uids_with_terms=(13135380,),
            )
            player = SimpleNamespace(club_uid=18104898, on_loan=False, contract=contract)
            self.assertFalse(
                mapper._is_player_on_trial(
                    player, contract, date(2027, 10, 3), club_uid=18104898
                )
            )

        # _accepted_contract_chain handles None, strings, and non-iterables cleanly
        self.assertEqual(mapper._accepted_contract_chain(None), [])
        self.assertEqual(mapper._accepted_contract_chain(SimpleNamespace(chain="not-a-chain")), [])
        self.assertEqual(mapper._accepted_contract_chain(SimpleNamespace(chain=12345)), [])

    def test_free_agent_trialist_with_open_offer_keeps_on_trial_status(self) -> None:
        from datetime import date
        from types import SimpleNamespace

        open_status = SimpleNamespace(raw=1, label=SimpleNamespace(name="OPEN"), label_text="OPEN")
        accepted_status = SimpleNamespace(
            raw=2, label=SimpleNamespace(name="ACCEPTED"), label_text="ACCEPTED"
        )

        # Case 1: Free-agent trialist with an accepted unpaid trial registration and an OPEN offer
        trial_with_open_offer = SimpleNamespace(
            club_uid=18104898,
            wage=0,
            start=date(2027, 9, 12),
            end=date(2027, 10, 17),
            end_source="player_record",
            squad_status=None,
            kind=None,
            on_loan=False,
            chain=(
                SimpleNamespace(
                    club_uid=18104898,
                    wage=0,
                    has_terms=False,
                    offer_status=accepted_status,
                ),
                SimpleNamespace(
                    club_uid=18104898,
                    wage=1200,
                    has_terms=True,
                    offer_status=open_status,
                ),
            ),
            chain_club_uids_with_terms=(18104898,),
            clauses=(),
        )
        player = SimpleNamespace(club_uid=18104898, on_loan=False, contract=trial_with_open_offer)
        is_trial = mapper._is_player_on_trial(
            player, trial_with_open_offer, date(2027, 9, 15), club_uid=18104898
        )
        self.assertTrue(is_trial)
        details = mapper._extract_contract_details(
            trial_with_open_offer, player, is_on_trial=is_trial
        )
        self.assertEqual(details["promisedPlayingTime"], "On Trial")

        # Case 2: All chain entries are unaccepted offers (filtered chain is empty)
        only_open_offer = SimpleNamespace(
            club_uid=18104898,
            wage=0,
            start=date(2027, 9, 12),
            end=date(2027, 10, 17),
            end_source="player_record",
            squad_status=None,
            kind=None,
            on_loan=False,
            chain=(
                SimpleNamespace(
                    club_uid=18104898,
                    wage=1200,
                    has_terms=True,
                    offer_status=open_status,
                ),
            ),
            chain_club_uids_with_terms=(18104898,),
            clauses=(),
        )
        self.assertTrue(
            mapper._is_player_on_trial(
                SimpleNamespace(club_uid=18104898, on_loan=False, contract=only_open_offer),
                only_open_offer,
                date(2027, 9, 15),
                club_uid=18104898,
            )
        )

        # Case 3: Legacy/mock contract with chain=None still respects chain_club_uids_with_terms
        legacy_contract = SimpleNamespace(
            club_uid=18104898,
            wage=0,
            start=date(2027, 9, 12),
            end=date(2027, 10, 17),
            end_source="player_record",
            squad_status=None,
            kind=None,
            on_loan=False,
            chain=None,
            chain_club_uids_with_terms=(18104898,),
            clauses=(),
        )
        self.assertFalse(
            mapper._is_player_on_trial(
                SimpleNamespace(club_uid=18104898, on_loan=False, contract=legacy_contract),
                legacy_contract,
                date(2027, 9, 15),
                club_uid=18104898,
            )
        )

    def test_contracted_trialist_with_not_accepted_offer_scrubs_parent_clauses(self) -> None:
        from datetime import date
        from types import SimpleNamespace

        accepted_status = SimpleNamespace(
            raw=2, label=SimpleNamespace(name="ACCEPTED"), label_text="ACCEPTED"
        )
        rejected_status = SimpleNamespace(
            raw=3, label=SimpleNamespace(name="NOT_ACCEPTED"), label_text="NOT_ACCEPTED"
        )
        parent_clause = SimpleNamespace(
            kind=SimpleNamespace(label="MINIMUM_FEE_RELEASE", raw=18),
            parameter=None,
            value=5_000_000,
        )
        contract = SimpleNamespace(
            club_uid=13135380,
            club_name="FC Lubumbashi Sport",
            wage=851,
            start=date(2027, 7, 16),
            end=date(2029, 6, 30),
            end_source="contract",
            squad_status=SimpleNamespace(raw=2, label="IMPORTANT_PLAYER"),
            kind=None,
            on_loan=False,
            chain=(
                SimpleNamespace(
                    club_uid=18104898,
                    wage=0,
                    has_terms=False,
                    offer_status=accepted_status,
                ),
                SimpleNamespace(
                    club_uid=13135380,
                    wage=851,
                    has_terms=True,
                    offer_status=accepted_status,
                ),
                SimpleNamespace(
                    club_uid=18104898,
                    wage=1200,
                    has_terms=True,
                    offer_status=rejected_status,
                ),
            ),
            # fmsave 0.26.0 populates chain_club_uids_with_terms for all has_terms=True entries
            chain_club_uids_with_terms=(13135380, 18104898),
            clauses=(parent_clause,),
            appearance_fee=340,
        )
        player = SimpleNamespace(club_uid=18104898, on_loan=False, contract=contract)

        is_trial = mapper._is_player_on_trial(
            player, contract, date(2027, 10, 3), club_uid=18104898
        )
        self.assertTrue(is_trial)

        details = mapper._extract_contract_details(contract, player, is_on_trial=is_trial)
        self.assertEqual(details["promisedPlayingTime"], "On Trial")
        self.assertEqual(details["releaseClauses"], [])
        self.assertEqual(details["otherClauses"], [])
        self.assertEqual(details["bonuses"], {})
        self.assertEqual(details["optionalExtensionYears"], 0)


class TestFmsave0150Upgrades(unittest.TestCase):
    def test_format_facility_rating_handles_named_and_numeric_coded_values(self):
        from types import SimpleNamespace

        named = SimpleNamespace(label=SimpleNamespace(name="FAIRLY_BASIC"), raw=5)
        self.assertEqual(mapper._format_facility_rating(named), "Fairly Basic")

        unknown_valid = SimpleNamespace(label=SimpleNamespace(name="UNKNOWN"), raw=10)
        self.assertEqual(mapper._format_facility_rating(unknown_valid), "10/20")

        unknown_out_of_range = SimpleNamespace(label=SimpleNamespace(name="UNKNOWN"), raw=0)
        self.assertIsNone(mapper._format_facility_rating(unknown_out_of_range))
        self.assertIsNone(mapper._format_facility_rating(None))

    def test_extract_typed_team_training_includes_coach_assignments(self):
        from datetime import date
        from types import SimpleNamespace

        ca_active = SimpleNamespace(
            staff_uid=18006326,
            categories=(
                SimpleNamespace(label=SimpleNamespace(name="POSSESSION_TACTICAL"), raw=4),
                SimpleNamespace(label=SimpleNamespace(name="SET_PIECES"), raw=8),
            ),
        )
        ca_empty = SimpleNamespace(staff_uid=999, categories=())
        fake_save = SimpleNamespace(
            training=lambda: [
                SimpleNamespace(
                    club_uid=18104898,
                    team_slot=0,
                    club_name="KVV Zelzate",
                    weeks=(),
                    schedule_library=(),
                    coach_assignments=(ca_active, ca_empty),
                )
            ]
        )
        res = mapper._extract_typed_team_training(fake_save, 18104898, date(2027, 10, 3))
        self.assertEqual(len(res["coachAssignments"]), 1)
        self.assertEqual(res["coachAssignments"][0]["staffUid"], 18006326)
        self.assertEqual(
            res["coachAssignments"][0]["categories"],
            ["Possession Tactical", "Set Pieces"],
        )


def _get_fmsave_models_for_tests():
    """Return real fmsave.models types when available, else exact shape-compatible fallbacks."""
    try:
        from fmsave.models import (
            CodedValue,
            MatchPosition,
            PlayerSuspension,
            Suspension,
            SuspensionScope,
            TransferValueState,
        )

        return (
            CodedValue,
            MatchPosition,
            PlayerSuspension,
            Suspension,
            SuspensionScope,
            TransferValueState,
        )
    except ImportError:
        from dataclasses import dataclass
        from enum import IntEnum, StrEnum

        @dataclass(frozen=True)
        class CodedValue:  # type: ignore[no-redef]
            label: object
            raw: int

        class MatchPosition(IntEnum):  # type: ignore[no-redef]
            UNKNOWN = -1
            GOALKEEPER = 0
            DEFENDER_RIGHT = 2
            DEFENDER_LEFT = 3
            DEFENDER_CENTRE = 4
            WING_BACK_RIGHT = 5
            WING_BACK_LEFT = 6
            DEFENSIVE_MIDFIELDER = 7
            MIDFIELDER_RIGHT = 8
            MIDFIELDER_LEFT = 9
            MIDFIELDER_CENTRE = 10
            ATTACKING_MIDFIELDER_RIGHT = 11
            ATTACKING_MIDFIELDER_LEFT = 12
            ATTACKING_MIDFIELDER_CENTRE = 13
            STRIKER_CENTRE = 14

        class SuspensionScope(StrEnum):  # type: ignore[no-redef]
            COMPETITION = "competition"
            NATION = "nation"
            EUROPE = "europe"
            UNKNOWN = "unknown"

        @dataclass(frozen=True)
        class PlayerSuspension:  # type: ignore[no-redef]
            scope: SuspensionScope
            scope_code: int
            competition_id: int | None
            competition_name: str | None
            nation_id: int | None
            issued_date: date

        @dataclass(frozen=True)
        class Suspension:  # type: ignore[no-redef]
            player_uid: int
            player_name: str | None
            club_uid: int | None
            club_name: str | None
            scope: SuspensionScope
            scope_code: int
            competition_id: int | None
            competition_name: str | None
            nation_id: int | None
            issued_date: date
            unknown: dict[str, int]

        class TransferValueState(StrEnum):  # type: ignore[no-redef]
            OK = "ok"
            UNSET = "unset"
            PLACEHOLDER = "placeholder"
            ZERO = "zero"

        return (
            CodedValue,
            MatchPosition,
            PlayerSuspension,
            Suspension,
            SuspensionScope,
            TransferValueState,
        )


class TestFmsave0160Parity(unittest.TestCase):
    def test_format_match_position_code_handles_enum_and_single_bit_mask(self):
        from types import SimpleNamespace

        CodedValue, MatchPosition, *_ = _get_fmsave_models_for_tests()

        # Real fmsave CodedValue (exposes .label, not .value) and direct MatchPosition IntEnum
        st_coded = CodedValue(label=MatchPosition.STRIKER_CENTRE, raw=int(MatchPosition.STRIKER_CENTRE))
        self.assertEqual(mapper._format_match_position_code(raw_pos=st_coded), "ST")
        gk_coded = CodedValue(label=MatchPosition.GOALKEEPER, raw=int(MatchPosition.GOALKEEPER))
        self.assertEqual(mapper._format_match_position_code(raw_pos=gk_coded), "GK")
        dc_coded = CodedValue(label=MatchPosition.DEFENDER_CENTRE, raw=int(MatchPosition.DEFENDER_CENTRE))
        self.assertEqual(mapper._format_match_position_code(raw_pos=dc_coded), "DC")
        self.assertEqual(mapper._format_match_position_code(raw_pos=MatchPosition.STRIKER_CENTRE), "ST")
        self.assertEqual(mapper._format_match_position_code(raw_pos=MatchPosition.GOALKEEPER), "GK")
        self.assertEqual(mapper._format_match_position_code(raw_pos=MatchPosition.DEFENDER_CENTRE), "DC")
        self.assertEqual(mapper._format_match_position_code(raw_pos=MatchPosition.WING_BACK_RIGHT), "WBR")

        # Edge cases: UNKNOWN, CodedValue(label=None), raw integer, None, legacy wrapper
        unknown_coded = CodedValue(label=MatchPosition.UNKNOWN, raw=-1)
        self.assertIsNone(mapper._format_match_position_code(raw_pos=unknown_coded))
        self.assertIsNone(mapper._format_match_position_code(raw_pos=MatchPosition.UNKNOWN))
        self.assertIsNone(mapper._format_match_position_code(raw_pos=CodedValue(label=None, raw=-1)))
        self.assertIsNone(mapper._format_match_position_code(raw_pos=14))
        self.assertIsNone(mapper._format_match_position_code(raw_pos=None))
        legacy_coded = SimpleNamespace(value=SimpleNamespace(name="DEFENDER_CENTRE"))
        self.assertEqual(mapper._format_match_position_code(raw_pos=legacy_coded), "DC")

        # Raw single-bit position_mask + layout labels path
        labels = {
            0: MatchPosition.GOALKEEPER,
            4: MatchPosition.DEFENDER_CENTRE,
            14: MatchPosition.STRIKER_CENTRE,
        }
        self.assertEqual(
            mapper._format_match_position_code(position_mask=1 << 4, position_labels=labels),
            "DC",
        )
        self.assertEqual(
            mapper._format_match_position_code(position_mask=1 << 14, position_labels=labels),
            "ST",
        )
        # Zero, multi-bit, or unnamed masks return None (never invent a position)
        self.assertIsNone(mapper._format_match_position_code(position_mask=0, position_labels=labels))
        self.assertIsNone(
            mapper._format_match_position_code(position_mask=(1 << 4) | (1 << 14), position_labels=labels)
        )
        self.assertIsNone(mapper._format_match_position_code(position_mask=1 << 9, position_labels=labels))


class TestFmsave0170Parity(unittest.TestCase):
    def test_wide_match_positions_and_verified_morale_label_formatting(self):
        CodedValue, MatchPosition, *_ = _get_fmsave_models_for_tests()

        for enum_member, expected_code in (
            (MatchPosition.WING_BACK_RIGHT, "WBR"),
            (MatchPosition.WING_BACK_LEFT, "WBL"),
            (MatchPosition.MIDFIELDER_RIGHT, "MR"),
            (MatchPosition.MIDFIELDER_LEFT, "ML"),
        ):
            coded = CodedValue(label=enum_member, raw=int(enum_member))
            self.assertEqual(mapper._format_match_position_code(raw_pos=coded), expected_code)
            self.assertEqual(mapper._format_match_position_code(raw_pos=enum_member), expected_code)

        self.assertEqual(mapper._format_morale_label("very_good"), "Very Good")
        self.assertEqual(mapper._format_morale_label("fairly_okay"), "Fairly Okay")
        self.assertIsNone(mapper._format_morale_label("unknown"))
        self.assertIsNone(mapper._format_morale_label(None))


class TestR158LoanWatchDecoder(unittest.TestCase):
    def setUp(self) -> None:
        mapper.step_close()

    def tearDown(self) -> None:
        mapper.step_close()

    def test_extract_loan_terms_reads_wage_share_without_picking_future_permanent_chain_entry(self) -> None:
        from types import SimpleNamespace

        chain = (
            SimpleNamespace(club_uid=685, club_name="Middlesbrough", wage=40000, start=date(2026, 7, 1), end=date(2030, 6, 30), has_terms=True),
            SimpleNamespace(club_uid=645, club_name="Derby County", wage=36000, start=date(2027, 9, 1), end=None, has_terms=False),
            SimpleNamespace(club_uid=645, club_name="Derby County", wage=20000, start=date(2028, 6, 29), end=date(2030, 6, 30), has_terms=True),
        )
        contract = SimpleNamespace(wage=40000, chain=chain)
        player = SimpleNamespace(
            loan_parent_club_name="Middlesbrough",
            loan_parent_club_uid=685,
            loan_start=date(2027, 9, 1),
            loan_end=date(2028, 6, 29),
        )
        terms = mapper._extract_loan_terms(player, contract, 645, date(2027, 9, 15))
        self.assertEqual(terms["parentClub"], "Middlesbrough")
        self.assertEqual(terms["parentClubUid"], 685)
        self.assertEqual(terms["loanStart"], "01/09/2027")
        self.assertEqual(terms["loanEnd"], "29/06/2028")
        self.assertEqual(terms["loanMonthsLeft"], 9)
        self.assertEqual(terms["parentWagePw"], 40000)
        self.assertEqual(terms["borrowerWagePw"], 36000)
        self.assertEqual(terms["wageSharePct"], 90)

        zero_contract = SimpleNamespace(
            wage=1000,
            chain=(
                SimpleNamespace(club_uid=263, wage=1000, start=date(2027, 7, 1), end=date(2029, 6, 30), has_terms=True),
                SimpleNamespace(club_uid=1003, wage=0, start=date(2027, 9, 1), end=None, has_terms=False),
            ),
        )
        zero_player = SimpleNamespace(
            loan_parent_club_name="Charleroi",
            loan_parent_club_uid=263,
            loan_start=date(2027, 9, 1),
            loan_end=date(2028, 6, 29),
        )
        zero_terms = mapper._extract_loan_terms(zero_player, zero_contract, 1003, date(2027, 9, 15))
        self.assertEqual(zero_terms["borrowerWagePw"], 0)
        self.assertEqual(zero_terms["wageSharePct"], 0)

        missing_terms = mapper._extract_loan_terms(SimpleNamespace(), None, 999, date(2027, 9, 15))
        self.assertIsNone(missing_terms["parentClub"])
        self.assertIsNone(missing_terms["borrowerWagePw"])
        self.assertIsNone(missing_terms["wageSharePct"])

    def test_extract_loan_terms_ignores_not_accepted_and_open_chain_offers(self) -> None:
        from types import SimpleNamespace

        accepted = SimpleNamespace(raw=2, label=SimpleNamespace(name="ACCEPTED"), label_text="ACCEPTED")
        not_accepted = SimpleNamespace(raw=3, label=SimpleNamespace(name="NOT_ACCEPTED"), label_text="NOT_ACCEPTED")
        open_offer = SimpleNamespace(raw=1, label=SimpleNamespace(name="OPEN"), label_text="OPEN")

        chain = (
            SimpleNamespace(
                club_uid=685,
                club_name="Parent FC",
                wage=50000,
                start=date(2026, 7, 1),
                end=date(2030, 6, 30),
                has_terms=True,
                offer_status=accepted,
            ),
            SimpleNamespace(
                club_uid=645,
                club_name="Borrower FC",
                wage=25000,
                start=date(2027, 9, 1),
                end=None,
                has_terms=False,
                offer_status=accepted,
            ),
            SimpleNamespace(
                club_uid=685,
                club_name="Parent FC",
                wage=100000,
                start=date(2027, 9, 10),
                end=date(2031, 6, 30),
                has_terms=True,
                offer_status=not_accepted,
            ),
            SimpleNamespace(
                club_uid=645,
                club_name="Borrower FC",
                wage=45000,
                start=date(2027, 9, 1),
                end=None,
                has_terms=False,
                offer_status=open_offer,
            ),
        )
        contract = SimpleNamespace(wage=50000, chain=chain)
        player = SimpleNamespace(
            loan_parent_club_name="Parent FC",
            loan_parent_club_uid=685,
            loan_start=date(2027, 9, 1),
            loan_end=date(2028, 6, 29),
        )
        terms = mapper._extract_loan_terms(player, contract, 645, date(2027, 9, 15))
        self.assertEqual(terms["parentWagePw"], 50000)
        self.assertEqual(terms["borrowerWagePw"], 25000)
        self.assertEqual(terms["wageSharePct"], 50)

    def test_step_players_and_season_stats_emit_loans_out_without_polluting_players(self) -> None:
        from types import SimpleNamespace

        class FakeTable(list):
            def where(self, **_kw):
                return [p for p in self if p.club_uid == _kw.get("club_uid")]

        perm_player = SimpleNamespace(
            uid=1,
            name="Club Starter",
            club_uid=100,
            team_club_uid=100,
            club_name="My Club",
            natural_positions=("MC",),
            accomplished_positions=(),
            age=24,
            on_loan=False,
            ability=SimpleNamespace(current=110, potential=120),
            contract=SimpleNamespace(wage=500, start=date(2026, 7, 1), end=date(2029, 6, 30), squad_status="FIRST_TEAM", clauses=(), chain=()),
            attributes=SimpleNamespace(determination=14),
            personality=None,
        )
        loan_in_player = SimpleNamespace(
            uid=2,
            name="Borrowed Winger",
            club_uid=100,
            team_club_uid=100,
            club_name="My Club",
            natural_positions=("AMR",),
            accomplished_positions=(),
            age=20,
            on_loan=True,
            loan_parent_club_name="Parent FC",
            loan_parent_club_uid=200,
            loan_start=date(2027, 8, 1),
            loan_end=date(2028, 6, 30),
            ability=SimpleNamespace(current=108, potential=135),
            contract=SimpleNamespace(
                wage=2000,
                start=date(2026, 7, 1),
                end=date(2030, 6, 30),
                squad_status="SQUAD_PLAYER",
                clauses=(),
                chain=(
                    SimpleNamespace(club_uid=200, wage=2000, start=date(2026, 7, 1), end=date(2030, 6, 30), has_terms=True),
                    SimpleNamespace(club_uid=100, wage=1000, start=date(2027, 8, 1), end=None, has_terms=False),
                ),
            ),
            attributes=SimpleNamespace(determination=13),
            personality=None,
        )
        loan_out_player = SimpleNamespace(
            uid=3,
            name="Developing Striker",
            club_uid=300,
            team_club_uid=300,
            club_name="Loan Partner FC",
            natural_positions=("ST",),
            accomplished_positions=(),
            age=19,
            on_loan=True,
            loan_parent_club_name="My Club",
            loan_parent_club_uid=100,
            loan_start=date(2027, 8, 1),
            loan_end=date(2028, 6, 30),
            ability=SimpleNamespace(current=98, potential=138),
            contract=SimpleNamespace(
                wage=400,
                start=date(2026, 7, 1),
                end=date(2028, 6, 30),
                squad_status="BREAKTHROUGH_PROSPECT",
                clauses=(),
                chain=(
                    SimpleNamespace(club_uid=100, wage=400, start=date(2026, 7, 1), end=date(2028, 6, 30), has_terms=True),
                    SimpleNamespace(club_uid=300, wage=200, start=date(2027, 8, 1), end=None, has_terms=False),
                ),
            ),
            attributes=SimpleNamespace(determination=15),
            personality=None,
        )
        stat_rows = FakeTable([
            SimpleNamespace(player_uid=1, club_uid=100, team_slot=0, kind="overall", season_year=2027, starts=8, substitute_appearances=0, minutes=720, average_rating=7.1, goals=2, assists=3),
            SimpleNamespace(player_uid=3, club_uid=300, team_slot=0, kind="overall", season_year=2027, starts=7, substitute_appearances=1, minutes=640, average_rating=7.15, goals=5, assists=1),
        ])
        fake_save = SimpleNamespace(
            players=lambda: FakeTable([perm_player, loan_in_player, loan_out_player]),
            player_season_stats=lambda: stat_rows,
            nations=lambda: [],
        )
        mapper.step_close()
        mapper._STATE["save"] = fake_save
        mapper._STATE["club_uid"] = 100
        mapper._STATE["club_name"] = "My Club"
        mapper._STATE["game_date"] = date(2027, 10, 15)

        step2_res = json.loads(mapper.step_players())
        self.assertEqual(step2_res["playerCount"], 2)
        self.assertEqual(step2_res["loansOutCount"], 1)

        mapper.step_4_1_season_stats()
        payload = mapper._build_current_payload()

        self.assertEqual([p["name"] for p in payload["players"]], ["Club Starter", "Borrowed Winger"])
        borrowed = payload["players"][1]
        self.assertTrue(borrowed["onLoan"])
        self.assertEqual(borrowed["loanDetails"]["parentClub"], "Parent FC")
        self.assertEqual(borrowed["loanDetails"]["wageSharePct"], 50)
        self.assertEqual(len(payload["loansOut"]), 1)
        out_entry = payload["loansOut"][0]
        self.assertEqual(out_entry["name"], "Developing Striker")
        self.assertEqual(out_entry["loanClub"], "Loan Partner FC")
        self.assertEqual(out_entry["wageSharePct"], 50)
        self.assertEqual(out_entry["apps"], "7 (1)")
        self.assertEqual(out_entry["minutes"], 640)
        self.assertEqual(out_entry["rating"], 7.15)
        self.assertNotIn("ca", out_entry)
        self.assertNotIn("pa", out_entry)


class AutoTryLayoutCleanupTests(unittest.TestCase):
    @unittest.skipIf(os.name == "nt", "POSIX SIGTERM process cleanup test")
    def test_sigterm_terminates_grandchild_and_removes_auto_try_temp_dir(self) -> None:
        import signal
        import subprocess
        import tempfile
        import time

        with tempfile.TemporaryDirectory(prefix="fm27-sigterm-test-") as root:
            tmp_root = os.path.join(root, "tmp")
            stub_dir = os.path.join(root, "stub")
            os.makedirs(tmp_root, exist_ok=True)
            os.makedirs(stub_dir, exist_ok=True)

            pid_file = os.path.join(root, "grandchild.pid")
            save_file = os.path.join(root, "dummy.fm")
            out_file = os.path.join(root, "out.json")
            with open(save_file, "wb") as fh:
                fh.write(b"FM27TEST")

            # Use a tiny wrapper that runs the real _run_cli with a stubbed
            # extract_fm_save_payload: first in-process pass returns an untested
            # build with a missing critical section so Python spawns an isolated
            # alternate-layout retry grandchild inside fm27-auto-try-*, and the
            # retry grandchild sleeps until SIGTERM arrives.
            runner_path = os.path.join(root, "run_retry_sigterm.py")
            with open(os.path.join(stub_dir, "fmsave.py"), "w", encoding="utf-8") as fh:
                fh.write(
                    "import builtins, os, sys, time\n"
                    "__version__ = '0.18.6-stub'\n"
                    "def open(*args, **kwargs):\n"
                    f"    with builtins.open({pid_file!r}, 'w', encoding='utf-8') as pf:\n"
                    "        pf.write(str(os.getpid()))\n"
                    "    time.sleep(30)\n"
                )
            with open(runner_path, "w", encoding="utf-8") as fh:
                fh.write(
                    "import importlib.util, sys\n"
                    f"spec = importlib.util.spec_from_file_location('fm_save_mapper', {os.path.join(PUBLIC_DIR, 'fm-save-mapper.py')!r})\n"
                    "mapper = importlib.util.module_from_spec(spec)\n"
                    "spec.loader.exec_module(mapper)\n"
                    "def _first_needs_retry(*args, **kwargs):\n"
                    "    return {\n"
                    "        'meta': {\n"
                    "            'layoutBase': '27.1',\n"
                    "            'patchCompatibility': {\n"
                    "                'isUntestedBuild': True,\n"
                    "                'layoutBase': '27.1',\n"
                    "                'sections': [{'id': 'players', 'status': 'unavailable'}],\n"
                    "            },\n"
                    "        },\n"
                    "        'players': [],\n"
                    "        'recruitmentTargets': [],\n"
                    "    }\n"
                    "mapper.extract_fm_save_payload = _first_needs_retry\n"
                    "sys.exit(mapper._run_cli(sys.argv[1:]))\n"
                )

            env = os.environ.copy()
            env["TMPDIR"] = tmp_root
            env["PYTHONPATH"] = stub_dir + (
                os.pathsep + env["PYTHONPATH"] if env.get("PYTHONPATH") else ""
            )
            env.pop("FM27_AUTO_TRY_TEMP_DIR", None)

            proc = subprocess.Popen(
                [
                    sys.executable,
                    runner_path,
                    "--file",
                    save_file,
                    "--scope",
                    "club_only",
                    "--auto-try-layout",
                    "--output-file",
                    out_file,
                ],
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
            )
            grandchild_pid = 0
            try:
                deadline = time.monotonic() + 10.0
                auto_dirs: list[str] = []
                while time.monotonic() < deadline:
                    if os.path.exists(pid_file):
                        with open(pid_file, "r", encoding="utf-8") as pf:
                            raw = pf.read().strip()
                        if raw.isdigit():
                            grandchild_pid = int(raw)
                    auto_dirs = [
                        name
                        for name in os.listdir(tmp_root)
                        if name.startswith("fm27-auto-try-")
                    ]
                    if grandchild_pid > 0 and auto_dirs:
                        break
                    time.sleep(0.05)

                self.assertGreater(grandchild_pid, 0, "grandchild worker did not start")
                self.assertNotEqual(grandchild_pid, proc.pid, "retry worker must be a grandchild process")
                self.assertTrue(auto_dirs, "fm27-auto-try-* directory was not created")

                proc.send_signal(signal.SIGTERM)
                rc = proc.wait(timeout=10)
                self.assertNotEqual(rc, 0)

                reap_deadline = time.monotonic() + 3.0
                alive = True
                while time.monotonic() < reap_deadline:
                    try:
                        os.kill(grandchild_pid, 0)
                        time.sleep(0.05)
                    except ProcessLookupError:
                        alive = False
                        break
                self.assertFalse(alive, "grandchild process survived SIGTERM")

                remaining = [
                    name
                    for name in os.listdir(tmp_root)
                    if name.startswith("fm27-auto-try-")
                ]
                self.assertEqual(remaining, [], f"leaked auto-try temp dirs: {remaining}")
                self.assertFalse(os.path.exists(f"{out_file}.tmp"))
            finally:
                if proc.poll() is None:
                    proc.kill()
                    proc.wait(timeout=5)
                if proc.stdout is not None:
                    proc.stdout.close()
                if proc.stderr is not None:
                    proc.stderr.close()
                if grandchild_pid > 0:
                    try:
                        os.kill(grandchild_pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass

    @unittest.skipIf(os.name == "nt", "POSIX SIGTERM process cleanup test")
    def test_sigterm_during_single_process_decode_exits_cleanly_without_temp_dirs(self) -> None:
        import signal
        import subprocess
        import tempfile
        import time

        with tempfile.TemporaryDirectory(prefix="fm27-sigterm-single-") as root:
            tmp_root = os.path.join(root, "tmp")
            stub_dir = os.path.join(root, "stub")
            os.makedirs(tmp_root, exist_ok=True)
            os.makedirs(stub_dir, exist_ok=True)

            pid_file = os.path.join(root, "worker.pid")
            save_file = os.path.join(root, "dummy.fm")
            out_file = os.path.join(root, "out.json")
            with open(save_file, "wb") as fh:
                fh.write(b"FM27TEST")

            with open(os.path.join(stub_dir, "fmsave.py"), "w", encoding="utf-8") as fh:
                fh.write(
                    "import builtins, os, time\n"
                    "__version__ = '0.18.6-stub'\n"
                    "def open(*args, **kwargs):\n"
                    f"    with builtins.open({pid_file!r}, 'w', encoding='utf-8') as pf:\n"
                    "        pf.write(str(os.getpid()))\n"
                    "    time.sleep(30)\n"
                )

            env = os.environ.copy()
            env["TMPDIR"] = tmp_root
            env["PYTHONPATH"] = stub_dir + (
                os.pathsep + env["PYTHONPATH"] if env.get("PYTHONPATH") else ""
            )
            env.pop("FM27_AUTO_TRY_TEMP_DIR", None)

            mapper_path = os.path.join(PUBLIC_DIR, "fm-save-mapper.py")
            proc = subprocess.Popen(
                [
                    sys.executable,
                    mapper_path,
                    "--file",
                    save_file,
                    "--scope",
                    "club_only",
                    "--auto-try-layout",
                    "--output-file",
                    out_file,
                ],
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
            )
            try:
                worker_pid = 0
                deadline = time.monotonic() + 10.0
                while time.monotonic() < deadline:
                    if os.path.exists(pid_file):
                        with open(pid_file, "r", encoding="utf-8") as pf:
                            raw = pf.read().strip()
                        if raw.isdigit():
                            worker_pid = int(raw)
                            break
                    time.sleep(0.05)

                self.assertEqual(
                    worker_pid,
                    proc.pid,
                    "first --auto-try-layout decode must run in-process (same PID, no grandchild)",
                )
                self.assertEqual(
                    [n for n in os.listdir(tmp_root) if n.startswith("fm27-auto-try-")],
                    [],
                    "single-process first decode must not create fm27-auto-try-* directories",
                )

                proc.send_signal(signal.SIGTERM)
                rc = proc.wait(timeout=10)
                self.assertNotEqual(rc, 0)
                self.assertFalse(os.path.exists(f"{out_file}.tmp"))
            finally:
                if proc.poll() is None:
                    proc.kill()
                    proc.wait(timeout=5)
                if proc.stdout is not None:
                    proc.stdout.close()
                if proc.stderr is not None:
                    proc.stderr.close()

    def test_auto_try_layout_first_pass_runs_in_process_without_grandchild_or_temp_dir(self) -> None:
        import io
        import json
        import subprocess
        import tempfile
        from unittest import mock

        with tempfile.TemporaryDirectory(prefix="fm27-single-pass-") as root:
            tmp_root = os.path.join(root, "tmp")
            os.makedirs(tmp_root, exist_ok=True)
            save_file = os.path.join(root, "verified.fm")
            out_file = os.path.join(root, "out.json")
            cp_file = os.path.join(root, "cp.json")
            with open(save_file, "wb") as fh:
                fh.write(b"FM27VERIFIED")

            def _fake_extract(path, **kwargs):
                progress_cb = kwargs.get("progress_cb")
                checkpoint_cb = kwargs.get("checkpoint_cb")
                if progress_cb:
                    progress_cb("step1", "Decoding verified save")
                if checkpoint_cb:
                    checkpoint_cb(
                        "stage_2_club_core",
                        {"meta": {"clubName": "In-Process FC"}, "players": [{"uid": 1, "ca": 150}]},
                    )
                return {
                    "meta": {
                        "clubName": "In-Process FC",
                        "patchCompatibility": {
                            "isUntestedBuild": False,
                            "layoutBase": "27.2",
                            "sections": [{"id": "players", "status": "clean"}],
                        },
                    },
                    "players": [{"uid": 1, "name": "Striker", "ca": 150, "pa": 170}],
                    "recruitmentTargets": [{"uid": 2, "ca": 140, "pa": 160}],
                }

            captured_stdout = io.StringIO()
            captured_stderr = io.StringIO()
            prev_tmp = os.environ.get("TMPDIR")
            prev_custom = os.environ.pop("FM27_AUTO_TRY_TEMP_DIR", None)
            os.environ["TMPDIR"] = tmp_root
            try:
                with (
                    mock.patch.object(mapper, "extract_fm_save_payload", side_effect=_fake_extract),
                    mock.patch.object(
                        subprocess,
                        "Popen",
                        side_effect=AssertionError("first pass must not spawn a grandchild process"),
                    ),
                    mock.patch.object(sys, "stdout", captured_stdout),
                    mock.patch.object(sys, "stderr", captured_stderr),
                ):
                    rc = mapper._run_cli(
                        [
                            "--file",
                            save_file,
                            "--scope",
                            "club_only",
                            "--filename",
                            "verified.fm",
                            "--checkpoint-file",
                            cp_file,
                            "--output-file",
                            out_file,
                            "--auto-try-layout",
                        ]
                    )
            finally:
                if prev_tmp is None:
                    os.environ.pop("TMPDIR", None)
                else:
                    os.environ["TMPDIR"] = prev_tmp
                if prev_custom is not None:
                    os.environ["FM27_AUTO_TRY_TEMP_DIR"] = prev_custom

            self.assertEqual(rc, 0)
            self.assertEqual(captured_stdout.getvalue(), "", "stdout must be empty when --output-file is set")
            self.assertIn("PROGRESS: Decoding verified save", captured_stderr.getvalue())
            self.assertIn("CHECKPOINT: stage_2_club_core", captured_stderr.getvalue())
            self.assertEqual(
                [n for n in os.listdir(tmp_root) if n.startswith("fm27-auto-try-")],
                [],
                "no fm27-auto-try-* temp dir may be created when no retry is needed",
            )
            self.assertTrue(os.path.exists(out_file))
            self.assertFalse(os.path.exists(f"{out_file}.tmp"))
            with open(out_file, "r", encoding="utf-8") as fh:
                payload = json.load(fh)
            self.assertEqual(payload["meta"]["clubName"], "In-Process FC")
            self.assertEqual(payload["meta"]["mountMode"], "NATIVE_SERVER")
            self.assertNotIn("ca", payload["players"][0])
            self.assertNotIn("pa", payload["players"][0])
            self.assertNotIn("ca", payload["recruitmentTargets"][0])
            self.assertTrue(os.path.exists(os.path.join(root, "cp-stage_2_club_core.json")))

    def test_cli_output_file_atomic_write_and_stdout_default(self) -> None:
        import io
        import json
        import tempfile
        from unittest import mock

        with tempfile.TemporaryDirectory(prefix="fm27-out-file-") as root:
            save_file = os.path.join(root, "sample.fm")
            out_file = os.path.join(root, "direct.json")
            with open(save_file, "wb") as fh:
                fh.write(b"FM27")

            def _fake_extract(*args, **kwargs):
                return {"meta": {"clubName": "Direct FC"}, "players": [], "recruitmentTargets": []}

            # 1. With --output-file: writes JSON to file, nothing to stdout
            stdout_buf = io.StringIO()
            with (
                mock.patch.object(mapper, "extract_fm_save_payload", side_effect=_fake_extract),
                mock.patch.object(sys, "stdout", stdout_buf),
            ):
                rc = mapper._run_cli(["--file", save_file, "--output-file", out_file])
            self.assertEqual(rc, 0)
            self.assertEqual(stdout_buf.getvalue(), "")
            self.assertFalse(os.path.exists(f"{out_file}.tmp"))
            with open(out_file, "r", encoding="utf-8") as fh:
                self.assertEqual(json.load(fh)["meta"]["clubName"], "Direct FC")

            # 2. Without --output-file: writes JSON to stdout (backward compatible)
            stdout_buf = io.StringIO()
            with (
                mock.patch.object(mapper, "extract_fm_save_payload", side_effect=_fake_extract),
                mock.patch.object(sys, "stdout", stdout_buf),
            ):
                rc = mapper._run_cli(["--file", save_file])
            self.assertEqual(rc, 0)
            self.assertEqual(json.loads(stdout_buf.getvalue())["meta"]["clubName"], "Direct FC")

    def test_deep_scrub_ca_pa_in_place_matches_pure_and_preserves_purity(self) -> None:
        import copy

        sample = {
            "players": [
                {
                    "uid": 1,
                    "name": "A. Striker",
                    "ca": 140,
                    "PA": 165,
                    "currentAbility": 140,
                    "potential_ability": 165,
                    "internalReliability": 99,
                    "hidden_personality": {"ambition": 18},
                    "nestedTuple": ({"ca": 120, "ok": True}, {42: {"pa": 150, "keep": "yes"}}),
                }
            ],
            7: {"current_ability": 100, "value": 12},
            "meta": {"build": "27.1.0", "ca": 999},
        }
        pure_input = copy.deepcopy(sample)
        pure_before = copy.deepcopy(sample)
        pure_out = mapper.deep_scrub_ca_pa(pure_input)
        # Pure helper must not mutate caller input
        self.assertEqual(pure_input, pure_before)

        in_place_input = copy.deepcopy(sample)
        in_place_out = mapper.deep_scrub_ca_pa_in_place(in_place_input)
        self.assertIs(in_place_out, in_place_input)
        self.assertEqual(in_place_out, pure_out)
        self.assertNotIn("ca", in_place_out["players"][0])
        self.assertNotIn("PA", in_place_out["players"][0])
        self.assertIn("7", in_place_out)
        self.assertNotIn(7, in_place_out)
        self.assertIsInstance(in_place_out["players"][0]["nestedTuple"], list)

    def test_snapshot_and_finalize_scrub_unchanged_sections_once_and_rescrub_dirty(self) -> None:
        mapper.step_close()
        mapper._STATE["meta"] = {"saveName": "snap.fm", "clubName": "KVV Zelzate", "build": "27.1.0"}
        mapper._STATE["players_out"] = [{"uid": 1, "name": "P1", "ca": 130, "ability": 3.0}]
        mapper._STATE["staff_out"] = [{"uid": 10, "name": "S1", "pa": 140}]

        scrub_calls: list[int] = []
        original_in_place = mapper.deep_scrub_ca_pa_in_place

        def _counting_scrub(node):
            scrub_calls.append(id(node))
            return original_in_place(node)

        players_id = id(mapper._STATE["players_out"])
        staff_id = id(mapper._STATE["staff_out"])

        mapper.deep_scrub_ca_pa_in_place = _counting_scrub
        try:
            snap1 = json.loads(mapper.step_snapshot_payload("stage_1_squad"))
            self.assertNotIn("ca", snap1["players"][0])
            self.assertNotIn("pa", snap1["staff"][0])
            self.assertEqual(scrub_calls.count(players_id), 1)
            self.assertEqual(scrub_calls.count(staff_id), 1)

            # Second snapshot without mutating players_out or staff_out must NOT re-scrub them
            snap2 = json.loads(mapper.step_snapshot_payload("stage_2_club_core"))
            self.assertEqual(scrub_calls.count(players_id), 1)
            self.assertEqual(scrub_calls.count(staff_id), 1)
            self.assertEqual(snap2["players"][0]["name"], "P1")

            # Mutating players_out in-place and marking dirty forces a fresh scrub on finalize
            mapper._STATE["players_out"][0]["currentAbility"] = 145
            mapper._mark_section_dirty("players_out")
            final_payload = json.loads(mapper.step_finalize())
            self.assertNotIn("currentAbility", final_payload["players"][0])
            self.assertEqual(scrub_calls.count(players_id), 2)
            self.assertEqual(scrub_calls.count(staff_id), 1)
        finally:
            mapper.deep_scrub_ca_pa_in_place = original_in_place
            mapper.step_close()


class DomesticLeagueTableAndClubScopedStatsTests(unittest.TestCase):
    def _make_table_rows(
        self,
        club_uids: list[int],
        *,
        managed_uid: int = 100,
        played: int = 10,
        extra_names: dict[int, str] | None = None,
    ) -> list[Any]:
        from types import SimpleNamespace

        names = extra_names or {}
        rows = []
        for idx, cid in enumerate(club_uids, start=1):
            rows.append(
                SimpleNamespace(
                    position=idx,
                    team_id=cid * 10 + 1,
                    club_uid=cid,
                    team_slot=0,
                    club_name=names.get(cid, "Managed FC" if cid == managed_uid else f"Club {cid}"),
                    played=played,
                    won=played // 2,
                    drawn=1,
                    lost=max(0, played - (played // 2) - 1),
                    goals_for=played * 2,
                    goals_against=played,
                    points=(played // 2) * 3 + 1,
                )
            )
        return rows

    def test_is_continental_competition_and_selector_ranking(self) -> None:
        from types import SimpleNamespace
        import fm_fmsave_adapter as adapter

        self.assertTrue(adapter.is_continental_competition(1301394, None))
        self.assertTrue(adapter.is_continental_competition(1301395, None))
        self.assertTrue(adapter.is_continental_competition(85060711, None))
        self.assertTrue(adapter.is_continental_competition(99, "UEFA Champions League"))
        self.assertTrue(adapter.is_continental_competition(99, "Europa League"))
        self.assertTrue(adapter.is_continental_competition(99, "Conference League"))
        self.assertFalse(adapter.is_continental_competition(12, "Sky Bet Championship"))
        self.assertFalse(adapter.is_continental_competition(11, "Premier League"))
        self.assertFalse(adapter.is_continental_competition(None, None))

        playoff_lt = SimpleNamespace(
            competition_id=11,
            competition_name="Premier League Playoff",
            club_count=6,
            rows=self._make_table_rows([100] + list(range(501, 506)), played=4),
        )
        full_domestic_lt = SimpleNamespace(
            competition_id=11,
            competition_name="Premier League",
            club_count=20,
            rows=self._make_table_rows([100] + list(range(201, 220)), played=12),
        )
        uefa_lt = SimpleNamespace(
            competition_id=99,
            competition_name="UEFA Champions League",
            club_count=36,
            rows=self._make_table_rows([100] + list(range(301, 336)), played=6),
        )

        # Matching club_division_id picks full domestic league over both playoff and 36-team UEFA
        best_lt, best_row = adapter.select_best_club_league_table(
            [uefa_lt, playoff_lt, full_domestic_lt], 100, club_division_id=11
        )
        self.assertIs(best_lt, full_domestic_lt)
        self.assertIsNotNone(best_row)

        # Without club_division_id, domestic still beats 36-team UEFA, and 20-team beats 6-team playoff
        best_lt_no_div, _ = adapter.select_best_club_league_table(
            [uefa_lt, playoff_lt, full_domestic_lt], 100, club_division_id=None
        )
        self.assertIs(best_lt_no_div, full_domestic_lt)

    def test_step_league_table_fallback_picks_domestic_over_uefa_and_preserves_consumers(self) -> None:
        from types import SimpleNamespace

        domestic_club_uids = [100] + list(range(201, 220))
        uefa_club_uids = [100] + list(range(301, 336))

        uefa_lt = SimpleNamespace(
            competition_id=99,
            competition_name="UEFA Champions League",
            club_count=36,
            rows=self._make_table_rows(uefa_club_uids, played=6),
        )
        domestic_lt = SimpleNamespace(
            competition_id=11,
            competition_name="Premier League",
            club_count=20,
            rows=self._make_table_rows(
                domestic_club_uids,
                played=10,
                extra_names={201: "Domestic Rival FC"},
            ),
        )
        import struct

        rec_bytes = struct.Struct("<BI10B").pack(2, 5000, 14, 14, 14, 14, 14, 14, 14, 14, 14, 14)
        compact_benchmarks = {
            cid: rec_bytes
            for cid in set(domestic_club_uids) | set(uefa_club_uids)
        }
        fake_save = SimpleNamespace(
            league_tables=lambda: [uefa_lt, domestic_lt],
        )

        for club_div_id in (11, None):
            mapper.step_close()
            mapper._STATE["save"] = fake_save
            mapper._STATE["club_uid"] = 100
            mapper._STATE["club_division_id"] = club_div_id
            mapper._STATE["import_scope"] = "club_and_division"
            mapper._STATE["defer_division_benchmarks"] = True
            mapper._STATE["compact_club_benchmarks"] = compact_benchmarks
            mapper._STATE["comp_name_by_id"] = {11: "Premier League", 99: "UEFA Champions League"}
            mapper._STATE["upcoming_fixtures"] = [
                {
                    "opponent": "Domestic Rival FC",
                    "opponentClubUid": 201,
                    "competition": "League / Cup",
                    "competitionId": 11,
                    "dateIso": "2026-11-01",
                }
            ]
            mapper._STATE["played_matches"] = [
                {
                    "opponent": "Club 202",
                    "competition": "League / Cup",
                    "competitionId": 11,
                    "result": "L",
                    "dateIso": "2026-09-10",
                },
                {
                    "opponent": "Club 203",
                    "competition": "League / Cup",
                    "competitionId": 11,
                    "result": "L",
                    "dateIso": "2026-09-20",
                },
            ]
            try:
                mapper.step_league_table()
                ls = mapper._STATE["league_standing"]
                self.assertIsNotNone(ls)
                assert ls is not None
                self.assertEqual(ls["competitionId"], 11)
                self.assertEqual(ls["competitionName"], "Premier League")
                self.assertEqual(ls["totalTeams"], 20)
                self.assertIsNotNone(ls["nextOpponentStanding"])
                self.assertEqual(ls["nextOpponentStanding"]["clubName"], "Domestic Rival FC")
                self.assertEqual(mapper._STATE["upcoming_fixtures"][0]["competition"], "Premier League")
                self.assertEqual(mapper._STATE["played_matches"][0]["competition"], "Premier League")
                self.assertEqual(mapper._STATE["played_matches"][1]["competition"], "Premier League")
                bench = mapper._STATE["division_benchmarks"]
                self.assertIsNotNone(bench)
                assert bench is not None
                self.assertEqual(bench["competitionName"], "Premier League")
                self.assertEqual(bench["clubCount"], 20)
            finally:
                mapper.step_close()

    def test_secondary_ops_division_league_tables_fallback_picks_domestic_over_uefa(self) -> None:
        from types import SimpleNamespace

        domestic_club_uids = [100] + list(range(201, 220))
        uefa_club_uids = [100] + list(range(301, 336))
        uefa_lt = SimpleNamespace(
            competition_id=1301394,
            competition_name="UEFA Champions League",
            club_count=36,
            rows=self._make_table_rows(uefa_club_uids, played=6),
        )
        domestic_lt = SimpleNamespace(
            competition_id=11,
            competition_name="Premier League",
            club_count=20,
            rows=self._make_table_rows(domestic_club_uids, played=10),
        )
        fake_save = SimpleNamespace(
            league_tables=lambda: [uefa_lt, domestic_lt],
            clubs=lambda: [],
        )
        captured_div_uids: list[set[int]] = []
        orig_compute = mapper._compute_division_benchmarks

        def _capture_benchmarks(_save, _club_uid, div_uids, comp_name, _scope, **_kw):
            captured_div_uids.append(set(div_uids))
            return {"competitionName": comp_name, "clubsAnalysed": len(div_uids)}

        mapper.step_close()
        mapper._STATE["save"] = fake_save
        mapper._STATE["club_uid"] = 100
        mapper._STATE["club_division_id"] = None
        mapper._STATE["import_scope"] = "club_and_division"
        mapper._STATE["game_db_cm"] = None
        mapper._compute_division_benchmarks = _capture_benchmarks
        try:
            mapper.step_3_3_secondary_ops()
            self.assertEqual(len(captured_div_uids), 1)
            self.assertEqual(captured_div_uids[0], set(domestic_club_uids))
        finally:
            mapper._compute_division_benchmarks = orig_compute
            mapper.step_close()

    def test_season_stats_prefers_managed_club_over_previous_club_and_guards_first_team_id(self) -> None:
        from types import SimpleNamespace

        prev_club_row = SimpleNamespace(
            player_uid=303,
            club_uid=200,
            team_id=2001,
            team_slot=0,
            kind="overall",
            season_year=2027,
            starts=18,
            substitute_appearances=0,
            minutes=1620,
            average_rating=7.4,
            goals=11,
            assists=4,
        )
        managed_club_row = SimpleNamespace(
            player_uid=303,
            club_uid=100,
            team_id=1001,
            team_slot=0,
            kind="overall",
            season_year=2027,
            starts=4,
            substitute_appearances=0,
            minutes=360,
            average_rating=6.8,
            goals=1,
            assists=0,
        )

        for ordered_rows in (
            [prev_club_row, managed_club_row],
            [managed_club_row, prev_club_row],
        ):
            mapper.step_close()
            mapper._STATE["save"] = SimpleNamespace(player_season_stats=lambda rows=ordered_rows: rows)
            mapper._STATE["club_uid"] = 100
            mapper._STATE["squad_uids"] = {303}
            mapper._STATE["first_team_id"] = None
            mapper._STATE["game_date"] = date(2028, 2, 15)
            mapper._STATE["players_out"] = [{"uid": 303, "name": "January Signing", "teamSlot": 0, "minutes": 0}]
            mapper._STATE["loans_out"] = []
            try:
                mapper.step_4_1_season_stats()
                p = mapper._STATE["players_out"][0]
                self.assertEqual(p["minutes"], 360)
                self.assertEqual(p["goals"], 1)
                self.assertEqual(p["rating"], 6.8)
                self.assertEqual(mapper._STATE["first_team_id"], 1001)
            finally:
                mapper.step_close()

        # Previous-club row alone must NOT populate first_team_id when club_uid is known
        mapper.step_close()
        mapper._STATE["save"] = SimpleNamespace(player_season_stats=lambda: [prev_club_row])
        mapper._STATE["club_uid"] = 100
        mapper._STATE["squad_uids"] = {303}
        mapper._STATE["first_team_id"] = None
        mapper._STATE["game_date"] = date(2028, 2, 15)
        mapper._STATE["players_out"] = [{"uid": 303, "name": "January Signing", "teamSlot": 0, "minutes": 0}]
        mapper._STATE["loans_out"] = []
        try:
            mapper.step_4_1_season_stats()
            self.assertIsNone(mapper._STATE["first_team_id"])
        finally:
            mapper.step_close()

        # When club_uid is None, fallback behavior still works safely
        mapper.step_close()
        mapper._STATE["save"] = SimpleNamespace(player_season_stats=lambda: [prev_club_row])
        mapper._STATE["club_uid"] = None
        mapper._STATE["squad_uids"] = {303}
        mapper._STATE["first_team_id"] = None
        mapper._STATE["game_date"] = date(2028, 2, 15)
        mapper._STATE["players_out"] = [{"uid": 303, "name": "January Signing", "teamSlot": 0, "minutes": 0}]
        mapper._STATE["loans_out"] = []
        try:
            mapper.step_4_1_season_stats()
            self.assertEqual(mapper._STATE["first_team_id"], 2001)
            self.assertEqual(mapper._STATE["players_out"][0]["minutes"], 1620)
        finally:
            mapper.step_close()

    def test_step_players_loaned_out_history_selectors_support_frozen_mapping_and_zero(self) -> None:
        from types import SimpleNamespace
        from unittest import mock

        try:
            from fmsave._frozen import FrozenMapping
        except ImportError:
            from collections.abc import Mapping

            class FrozenMapping(Mapping):  # type: ignore[no-redef]
                def __init__(self, data: dict) -> None:
                    self._data = dict(data)

                def __getitem__(self, key):
                    return self._data[key]

                def __iter__(self):
                    return iter(self._data)

                def __len__(self):
                    return len(self._data)

        squad_player = SimpleNamespace(
            uid=101,
            name="Squad Midfielder",
            club_uid=100,
            team_club_uid=100,
            team_id=1000,
            club_name="My Club",
            natural_positions=("MC",),
            accomplished_positions=(),
            age=24,
            on_loan=False,
            contract=SimpleNamespace(wage=1500, start=date(2026, 7, 1), end=date(2029, 6, 30), squad_status="FIRST_TEAM", clauses=(), chain=()),
            attributes=SimpleNamespace(determination=14),
            personality=None,
        )
        loanee_zero = SimpleNamespace(
            uid=202,
            name="Loanee Zero Selector",
            club_uid=300,
            team_club_uid=300,
            team_id=3000,
            club_name="Loan Partner FC",
            natural_positions=("ST",),
            accomplished_positions=(),
            age=19,
            on_loan=True,
            loan_parent_club_name="My Club",
            loan_parent_club_uid=100,
            loan_start=date(2026, 8, 1),
            loan_end=date(2027, 6, 30),
            contract=SimpleNamespace(wage=600, start=date(2025, 7, 1), end=date(2028, 6, 30), squad_status="YOUNGSTER", clauses=(), chain=()),
            attributes=SimpleNamespace(determination=15),
            personality=None,
        )
        loanee_nonzero = SimpleNamespace(
            uid=203,
            name="Loanee Nonzero Selector",
            club_uid=301,
            team_club_uid=301,
            team_id=3001,
            club_name="Second Loan FC",
            natural_positions=("DC",),
            accomplished_positions=(),
            age=20,
            on_loan=True,
            loan_parent_club_name="My Club",
            loan_parent_club_uid=100,
            loan_start=date(2026, 8, 1),
            loan_end=date(2027, 6, 30),
            contract=SimpleNamespace(wage=700, start=date(2025, 7, 1), end=date(2028, 6, 30), squad_status="YOUNGSTER", clauses=(), chain=()),
            attributes=SimpleNamespace(determination=14),
            personality=None,
        )

        # 1. FrozenMapping cache (as returned by fmsave==0.21.0 HISTORY_SELECTORS_CACHE_KEY)
        frozen_selectors = FrozenMapping({101: 7, 202: 0, 203: 42})

        class _GetOnlyCache:
            def __init__(self, data: dict) -> None:
                self._data = data

            def get(self, key, default=None):
                return self._data.get(key, default)

        for label, selectors_obj, expected in (
            ("FrozenMapping", frozen_selectors, {101: 7, 202: 0, 203: 42}),
            ("GetOnly", _GetOnlyCache({101: 7, 202: 0, 203: 42}), {101: 7, 202: 0, 203: 42}),
            ("None", None, {}),
        ):
            mapper.step_close()
            fake_ctx = SimpleNamespace(
                cached_value=lambda _key: None,
                player_records=lambda: SimpleNamespace(
                    position_by_uid={101: 0, 202: 1, 203: 2},
                    pindexes=(10, 20, 30),
                    record_offsets=(100, 200, 300),
                    ambiguous_positions=frozenset(),
                ),
            )
            fake_save = SimpleNamespace(
                _context=fake_ctx,
                players=lambda: [squad_player],
            )
            mapper._STATE["save"] = fake_save
            mapper._STATE["club_uid"] = 100
            mapper._STATE["club_name"] = "My Club"
            mapper._STATE["game_date"] = date(2027, 2, 1)
            mapper._STATE["raw_loans_out"] = [loanee_zero, loanee_nonzero]
            mapper._STATE["loans_out_pos_by_uid"] = {202: 1, 203: 2}
            def _fake_extract_club_players(_save, _cid, state, **_kw):
                state["raw_loans_out"] = [loanee_zero, loanee_nonzero]
                state["loans_out_pos_by_uid"] = {202: 1, 203: 2}
                return [squad_player]

            stub_mods: dict[str, object] = {}
            try:
                import fmsave.readers.season_stats  # noqa: F401
            except ImportError:
                import types as _types

                _ss_mod = _types.ModuleType("fmsave.readers.season_stats")
                _ss_mod.SeasonPlayer = SimpleNamespace  # type: ignore[attr-defined]
                stub_mods["fmsave.readers.season_stats"] = _ss_mod

            try:
                with (
                    mock.patch.dict(sys.modules, stub_mods),
                    mock.patch.object(
                        mapper._fmsave_adapter,
                        "extract_club_players_fast",
                        side_effect=_fake_extract_club_players,
                    ),
                    mock.patch.object(
                        mapper._fmsave_adapter,
                        "read_squad_cache_metadata",
                        return_value=(selectors_obj, frozenset(), "GK"),
                    ),
                ):
                    mapper.step_players()
                self.assertEqual(
                    mapper._STATE["squad_history_selectors"],
                    expected,
                    f"Failed for selector cache type: {label}",
                )
            finally:
                mapper.step_close()


class TestR780SaveMapperAccuracy(unittest.TestCase):
    def setUp(self) -> None:
        mapper.step_close()

    def tearDown(self) -> None:
        mapper.step_close()

    def test_opponent_scout_retains_fmsave_0240_suspensions_and_skips_served_or_zero(self) -> None:
        from types import SimpleNamespace

        _, _, PlayerSuspension, Suspension, SuspensionScope, _ = _get_fmsave_models_for_tests()

        direct_susp = PlayerSuspension(
            scope=SuspensionScope.COMPETITION,
            scope_code=1,
            competition_id=11,
            competition_name="Premier League",
            nation_id=None,
            issued_date=date(2027, 3, 10),
        )
        stream_susp = Suspension(
            player_uid=7002,
            player_name="Stream Banned",
            club_uid=200,
            club_name="Rival FC",
            scope=SuspensionScope.NATION,
            scope_code=2,
            competition_id=None,
            competition_name=None,
            nation_id=765,
            issued_date=date(2027, 3, 11),
            unknown={},
        )
        # Duplicate of direct_susp on save.suspensions() must deduplicate cleanly
        dup_stream_susp = Suspension(
            player_uid=7001,
            player_name="Direct Banned",
            club_uid=200,
            club_name="Rival FC",
            scope=SuspensionScope.COMPETITION,
            scope_code=1,
            competition_id=11,
            competition_name="Premier League",
            nation_id=None,
            issued_date=date(2027, 3, 10),
            unknown={},
        )
        # Served and explicit 0 match-count suspensions must be skipped by both loops
        served_direct = SimpleNamespace(is_served=True, competition_name="Served Direct")
        zero_direct = SimpleNamespace(matches_remaining=0, competition_name="Zero Direct")
        served_stream = SimpleNamespace(player_uid=7003, served=True, competition_name="Served Stream")
        zero_stream = SimpleNamespace(player_uid=7003, matches_remaining=0, competition_name="Zero Stream")

        def _opp_player(uid: int, name: str, susps: list[object]) -> SimpleNamespace:
            return SimpleNamespace(
                uid=uid,
                name=name,
                club_uid=200,
                natural_positions=["MC"],
                position="MC",
                appearances=20,
                condition=95,
                attributes=SimpleNamespace(
                    pace=15,
                    acceleration=15,
                    passing=15,
                    vision=15,
                    first_touch=15,
                    technique=15,
                    tackling=14,
                    marking=14,
                    positioning=14,
                    jumping_reach=13,
                    heading=13,
                    bravery=13,
                    stamina=15,
                    strength=14,
                    balance=14,
                    agility=14,
                    natural_fitness=14,
                    decisions=15,
                    anticipation=15,
                    composure=15,
                    concentration=15,
                    work_rate=15,
                    teamwork=15,
                ),
                injuries=[],
                suspensions=susps,
            )

        # Scenario A: 2 opponent outfield players, both banned (one direct, one stream) -> sampleSize drops from 2 to 0 (None)
        p1 = _opp_player(7001, "Direct Banned", [direct_susp, served_direct, zero_direct])
        p2 = _opp_player(7002, "Stream Banned", [])
        save_both_banned = SimpleNamespace(
            injuries=lambda: [],
            suspensions=lambda: [dup_stream_susp, stream_susp],
        )
        scout = mapper._extract_next_opponent_scout(
            save_both_banned,
            200,
            "Rival FC",
            date(2027, 3, 14),
            preloaded_players=[p1, p2],
            budget_sec=5.0,
        )
        assert scout is not None
        self.assertEqual(len(scout["absences"]), 2)
        by_uid = {a["playerUid"]: a for a in scout["absences"]}
        self.assertEqual(by_uid[7001]["kind"], "suspended")
        self.assertEqual(by_uid[7001]["detail"], "1-match ban (Premier League)")
        self.assertEqual(by_uid[7002]["kind"], "suspended")
        self.assertEqual(by_uid[7002]["detail"], "1-match ban (Nation)")
        # Both banned outfielders entered unavailable_uids -> 0 fit outfielders -> None
        self.assertIsNone(scout["outfieldAttributes"])

        # Scenario B: Player with only served/0-match bans stays fit and is NOT added to absences
        p3 = _opp_player(7003, "Fit Midfielder", [served_direct, zero_direct])
        save_served_only = SimpleNamespace(
            injuries=lambda: [],
            suspensions=lambda: [served_stream, zero_stream],
        )
        scout_fit = mapper._extract_next_opponent_scout(
            save_served_only,
            200,
            "Rival FC",
            date(2027, 3, 14),
            preloaded_players=[p3],
            budget_sec=5.0,
        )
        assert scout_fit is not None
        self.assertEqual(scout_fit["absences"], [])
        assert scout_fit["outfieldAttributes"] is not None
        self.assertEqual(scout_fit["outfieldAttributes"]["sampleSize"], 1)

        # Direct detail helper formatting branches
        self.assertEqual(
            mapper._format_opponent_suspension_detail(SimpleNamespace(reason="Red Card"), 2),
            "2-match ban (Red Card)",
        )
        self.assertEqual(
            mapper._format_opponent_suspension_detail(SimpleNamespace(reason="3-match ban"), 3),
            "3-match ban",
        )
        self.assertEqual(
            mapper._format_opponent_suspension_detail(SimpleNamespace(), 1),
            "1-match ban",
        )

    def test_placeholder_transfer_value_classified_capped_across_all_three_builders(self) -> None:
        from types import SimpleNamespace

        _, _, _, _, _, TransferValueState = _get_fmsave_models_for_tests()

        def _make_player(
            uid: int,
            name: str,
            tv: int | None,
            tv_state: object,
            *,
            club_uid: int = 100,
            market_value: int | None = None,
        ) -> SimpleNamespace:
            return SimpleNamespace(
                uid=uid,
                name=name,
                club_uid=club_uid,
                club_name="Test FC",
                team_slot=0,
                position="MC",
                natural_positions=["MC"],
                age=24,
                nationality="England",
                transfer_value=tv,
                transfer_value_state=tv_state,
                market_value=market_value,
                contract=SimpleNamespace(
                    club_uid=club_uid,
                    wage=15_000,
                    expires=date(2029, 6, 30),
                ),
                attributes=SimpleNamespace(pace=14, vision=14, decisions=14, stamina=14),
            )

        placeholder_player = _make_player(8001, "Not For Sale", None, TransferValueState.PLACEHOLDER)
        unset_player = _make_player(8002, "Unvalued", None, TransferValueState.UNSET)
        zero_player = _make_player(8003, "Zero Val", None, TransferValueState.ZERO)
        ok_player = _make_player(8004, "Normal Val", 12_500_000, TransferValueState.OK)
        capped_num_player = _make_player(8005, "Max Val", 300_000_000, TransferValueState.OK)

        # Test both imported _fmsave_adapter and standalone Pyodide (_fmsave_adapter=None)
        adapter_modes = [("adapter", mapper._fmsave_adapter), ("standalone", None)]
        for mode_label, adapter_val in adapter_modes:
            with mock.patch.object(mapper, "_fmsave_adapter", adapter_val):
                # 1. Shared helper direct checks
                self.assertEqual(
                    mapper._resolve_player_transfer_value(placeholder_player),
                    (None, "capped", True),
                    mode_label,
                )
                self.assertEqual(
                    mapper._resolve_player_transfer_value(unset_player),
                    (None, "unset", False),
                    mode_label,
                )
                self.assertEqual(
                    mapper._resolve_player_transfer_value(zero_player),
                    (0, "zero", False),
                    mode_label,
                )
                self.assertEqual(
                    mapper._resolve_player_transfer_value(ok_player),
                    (12_500_000, "ok", False),
                    mode_label,
                )
                self.assertEqual(
                    mapper._resolve_player_transfer_value(capped_num_player),
                    (300_000_000, "capped", True),
                    mode_label,
                )

                # 2. step_players
                mapper.step_close()
                mapper._STATE["save"] = SimpleNamespace(
                    players=lambda: [placeholder_player, unset_player, zero_player, ok_player, capped_num_player],
                    clubs=lambda: [],
                )
                mapper._STATE["club_uid"] = 100
                mapper._STATE["club_name"] = "Test FC"
                mapper._STATE["game_date"] = date(2027, 3, 14)
                mapper.step_players()
                by_uid = {p["uid"]: p for p in mapper._STATE["players_out"]}
                self.assertIsNone(by_uid[8001]["marketValue"], mode_label)
                self.assertTrue(by_uid[8001]["marketValueCapped"], mode_label)
                self.assertEqual(by_uid[8001]["marketValueState"], "capped", mode_label)
                self.assertIsNone(by_uid[8002]["marketValue"], mode_label)
                self.assertFalse(by_uid[8002]["marketValueCapped"], mode_label)
                self.assertEqual(by_uid[8002]["marketValueState"], "unset", mode_label)
                self.assertEqual(by_uid[8003]["marketValue"], 0, mode_label)
                self.assertEqual(by_uid[8003]["marketValueState"], "zero", mode_label)
                self.assertEqual(by_uid[8004]["marketValue"], 12_500_000, mode_label)
                self.assertEqual(by_uid[8004]["marketValueState"], "ok", mode_label)
                self.assertEqual(by_uid[8005]["marketValue"], 300_000_000, mode_label)
                self.assertTrue(by_uid[8005]["marketValueCapped"], mode_label)
                self.assertEqual(by_uid[8005]["marketValueState"], "capped", mode_label)

                # 3. _build_shortlist_target_dict
                sl_placeholder = mapper._build_shortlist_target_dict(
                    placeholder_player, date(2027, 3, 14), {100: "Test FC"}
                )
                self.assertIsNone(sl_placeholder["transferValue"], mode_label)
                self.assertEqual(sl_placeholder["transferValueState"], "capped", mode_label)
                sl_unset = mapper._build_shortlist_target_dict(
                    unset_player, date(2027, 3, 14), {100: "Test FC"}
                )
                self.assertIsNone(sl_unset["transferValue"], mode_label)
                self.assertEqual(sl_unset["transferValueState"], "unset", mode_label)

                # 4. _build_former_player_dict
                fp_placeholder = mapper._build_former_player_dict(
                    placeholder_player, date(2027, 3, 14), {100: "Test FC"}
                )
                self.assertIsNone(fp_placeholder["marketValue"], mode_label)
                self.assertEqual(fp_placeholder["marketValueState"], "capped", mode_label)
                fp_unset = mapper._build_former_player_dict(
                    unset_player, date(2027, 3, 14), {100: "Test FC"}
                )
                self.assertIsNone(fp_unset["marketValue"], mode_label)
                self.assertEqual(fp_unset["marketValueState"], "unset", mode_label)

        # Standalone legacy attribute fallback (when transfer_value and transfer_value_state are None)
        with mock.patch.object(mapper, "_fmsave_adapter", None):
            legacy_ok = _make_player(8006, "Legacy", None, None, market_value=4_000_000)
            legacy_cap = _make_player(8007, "Legacy Cap", None, None, market_value=350_000_000)
            self.assertEqual(mapper._resolve_player_transfer_value(legacy_ok), (4_000_000, "ok", False))
            self.assertEqual(mapper._resolve_player_transfer_value(legacy_cap), (350_000_000, "capped", True))

    def test_step_4_2_match_stats_sets_position_from_real_coded_value_and_enum(self) -> None:
        from types import SimpleNamespace

        CodedValue, MatchPosition, *_ = _get_fmsave_models_for_tests()

        stats = [
            SimpleNamespace(
                player_uid=9001,
                date=date(2027, 3, 1),
                rating=7.6,
                goals=2,
                assists=0,
                minutes=90,
                opponent_name="Rival A",
                competition_id=11,
                position=CodedValue(label=MatchPosition.STRIKER_CENTRE, raw=14),
            ),
            SimpleNamespace(
                player_uid=9001,
                date=date(2027, 3, 8),
                rating=7.1,
                goals=0,
                assists=0,
                minutes=90,
                opponent_name="Rival B",
                competition_id=11,
                position=MatchPosition.GOALKEEPER,
            ),
            SimpleNamespace(
                player_uid=9001,
                date=date(2027, 3, 12),
                rating=6.8,
                goals=0,
                assists=0,
                minutes=45,
                opponent_name="Rival C",
                competition_id=11,
                position=CodedValue(label=MatchPosition.UNKNOWN, raw=-1),
            ),
        ]
        mapper._STATE["save"] = SimpleNamespace(player_match_stats=lambda: stats)
        mapper._STATE["club_uid"] = 100
        mapper._STATE["squad_uids"] = {9001}
        mapper._STATE["game_date"] = date(2027, 3, 14)
        mapper._STATE["comp_name_by_id"] = {11: "Premier League"}
        with mock.patch.object(mapper, "_fmsave_adapter", None):
            mapper.step_4_2_player_match_stats(fast_sync=False)

        entries = mapper._STATE["player_match_stats"]["9001"]
        by_opp = {e["opponent"]: e for e in entries}
        self.assertEqual(by_opp["Rival A"].get("position"), "ST")
        self.assertEqual(by_opp["Rival B"].get("position"), "GK")
        self.assertNotIn("position", by_opp["Rival C"])

    def test_r859_step_league_table_emits_none_for_non_positive_club_uid(self) -> None:
        from types import SimpleNamespace

        rows = [
            SimpleNamespace(
                position=1,
                club_uid=100,
                club_name="Managed FC",
                played=10,
                won=7,
                drawn=2,
                lost=1,
                goals_for=20,
                goals_against=8,
                points=23,
                form="WWDWW",
            ),
            SimpleNamespace(
                position=2,
                club_uid=0,
                club_name="Zero UID FC",
                played=10,
                won=6,
                drawn=2,
                lost=2,
                goals_for=18,
                goals_against=10,
                points=20,
                form="WDWLW",
            ),
            SimpleNamespace(
                position=3,
                club_uid=None,
                club_name="None UID FC",
                played=10,
                won=5,
                drawn=3,
                lost=2,
                goals_for=15,
                goals_against=11,
                points=18,
                form="DWWDL",
            ),
            SimpleNamespace(
                position=4,
                club_uid=-7,
                club_name="Negative UID FC",
                played=10,
                won=4,
                drawn=2,
                lost=4,
                goals_for=12,
                goals_against=14,
                points=14,
                form="LWDWL",
            ),
            SimpleNamespace(
                position=5,
                club_uid=42,
                club_name="Positive Rival FC",
                played=10,
                won=3,
                drawn=3,
                lost=4,
                goals_for=10,
                goals_against=15,
                points=12,
                form="DLLWD",
            ),
        ]
        lt = SimpleNamespace(
            competition_id=11,
            competition_name="First Division",
            rows=rows,
        )
        mapper.step_close()
        mapper._STATE["save"] = SimpleNamespace(league_tables=lambda: [lt])
        mapper._STATE["club_uid"] = 100
        mapper._STATE["club_division_id"] = 11
        mapper._STATE["comp_name_by_id"] = {11: "First Division"}
        try:
            mapper.step_league_table()
            ls = mapper._STATE["league_standing"]
            self.assertIsNotNone(ls)
            assert ls is not None
            by_name = {r["clubName"]: r["clubUid"] for r in ls["rows"]}
            self.assertEqual(by_name["Managed FC"], 100)
            self.assertIsNone(by_name["Zero UID FC"])
            self.assertIsNone(by_name["None UID FC"])
            self.assertIsNone(by_name["Negative UID FC"])
            self.assertEqual(by_name["Positive Rival FC"], 42)
        finally:
            mapper.step_close()


if __name__ == "__main__":
    unittest.main()


