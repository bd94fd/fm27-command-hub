"""Deterministic, wheel-independent Python unit tests for R601 save-decoded
FIFA U18 birth dates, second nationalities, and managed club country extraction
in `public/fm-save-mapper.py`.

Covers:
1. `_resolve_player_birth_date` (date, datetime, ISO string, empty/invalid omission)
2. `_resolve_player_second_nationality` (direct string, nation UID lookup, primary-duplicate suppression, absent omission)
3. `_build_shortlist_target_dict` (emits `birthDate` and `secondNationality` only when present; zero CA/PA keys)
4. `step_open` (`meta.clubCountry` resolved from managed club via `_build_nation_lookup`, without full player-database scans)
"""

from __future__ import annotations

import contextlib
import importlib.util
import json
import os
import sys
import types
import unittest
from datetime import date, datetime
from typing import Any
from unittest import mock

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
MAPPER_PATH = os.path.join(REPO_ROOT, "public", "fm-save-mapper.py")


@contextlib.contextmanager
def _scoped_fmsave_if_missing() -> Any:
    if "fmsave" in sys.modules:
        yield
        return
    try:
        import fmsave  # noqa: F401
        yield
        return
    except Exception:
        pass
    stub = types.ModuleType("fmsave")
    stub.__version__ = "0.21.0"
    stub.open = lambda *_a, **_kw: None  # type: ignore[attr-defined]
    sys.modules["fmsave"] = stub
    try:
        yield
    finally:
        if sys.modules.get("fmsave") is stub:
            sys.modules.pop("fmsave", None)


def _load_mapper() -> types.ModuleType:
    with _scoped_fmsave_if_missing():
        spec = importlib.util.spec_from_file_location("_fm_save_mapper_r601_test", MAPPER_PATH)
        assert spec is not None and spec.loader is not None
        module = importlib.util.module_from_spec(spec)
        sys.modules["_fm_save_mapper_r601_test"] = module
        spec.loader.exec_module(module)
        return module


mapper = _load_mapper()


class _FakePlayer:
    def __init__(self, **kwargs: Any) -> None:
        self.uid = kwargs.get("uid", 5001)
        self.name = kwargs.get("name", "Endrick Wonderkid")
        self.age = kwargs.get("age", 17)
        self.nation_uid = kwargs.get("nation_uid", 10)
        self.nationality = kwargs.get("nationality", None)
        self.second_nationality = kwargs.get("second_nationality", None)
        self.second_nation_uid = kwargs.get("second_nation_uid", None)
        self.second_nationality_uid = kwargs.get("second_nationality_uid", None)
        self.date_of_birth = kwargs.get("date_of_birth", None)
        self.birth_date = kwargs.get("birth_date", None)
        self.dob = kwargs.get("dob", None)
        self.position = kwargs.get("position", "ST")
        self.club_uid = kwargs.get("club_uid", 99)
        self.wage = kwargs.get("wage", 1500)
        self.value = kwargs.get("value", 2500000)
        self.attributes = kwargs.get("attributes", {})
        self.preferred_foot = kwargs.get("preferred_foot", "Right")
        self.height = kwargs.get("height", 176)
        self.weight = kwargs.get("weight", 71)
        self.personality = kwargs.get("personality", "Model Citizen")
        self.current_ability = 135
        self.potential_ability = 180


class TestR601BirthDateAndPassportExtraction(unittest.TestCase):
    def setUp(self) -> None:
        self._saved_state = dict(mapper._STATE)
        mapper.step_close()

    def tearDown(self) -> None:
        mapper._STATE.clear()
        mapper._STATE.update(self._saved_state)

    def test_resolve_player_birth_date_formats_date_datetime_and_iso_strings(self) -> None:
        p_date = _FakePlayer(date_of_birth=date(2009, 3, 14))
        self.assertEqual(mapper._resolve_player_birth_date(p_date), "2009-03-14")

        p_dt = _FakePlayer(birth_date=datetime(2008, 11, 2, 12, 30, 0))
        self.assertEqual(mapper._resolve_player_birth_date(p_dt), "2008-11-02")

        p_iso = _FakePlayer(dob="2010-02-28T00:00:00Z")
        self.assertEqual(mapper._resolve_player_birth_date(p_iso), "2010-02-28")

        p_missing = _FakePlayer()
        self.assertIsNone(mapper._resolve_player_birth_date(p_missing))

        p_invalid = _FakePlayer(date_of_birth="not-a-date")
        self.assertIsNone(mapper._resolve_player_birth_date(p_invalid))

    def test_resolve_player_second_nationality_uses_nation_lookup_and_suppresses_duplicates(self) -> None:
        nation_lookup = {10: "Brazil", 20: "Italy", 30: "Spain"}

        # Direct string second nationality
        p_str = _FakePlayer(second_nationality="Portugal")
        self.assertEqual(
            mapper._resolve_player_second_nationality(p_str, nation_lookup, primary_nationality="Brazil"),
            "Portugal",
        )

        # Resolved via second_nation_uid in nation_lookup
        p_uid = _FakePlayer(second_nation_uid=20)
        self.assertEqual(
            mapper._resolve_player_second_nationality(p_uid, nation_lookup, primary_nationality="Brazil"),
            "Italy",
        )

        # Resolved via second_nationality_uid in nation_lookup
        p_uid2 = _FakePlayer(second_nationality_uid=30)
        self.assertEqual(
            mapper._resolve_player_second_nationality(p_uid2, nation_lookup, primary_nationality="Brazil"),
            "Spain",
        )

        # Duplicate of primary nationality is suppressed
        p_dup = _FakePlayer(second_nation_uid=10)
        self.assertIsNone(
            mapper._resolve_player_second_nationality(p_dup, nation_lookup, primary_nationality="Brazil"),
        )

        # Absent second nationality returns None cleanly
        p_none = _FakePlayer()
        self.assertIsNone(
            mapper._resolve_player_second_nationality(p_none, nation_lookup, primary_nationality="Brazil"),
        )

    def test_build_shortlist_target_dict_emits_optional_fields_and_never_emits_ca_pa(self) -> None:
        nation_lookup = {10: "Brazil", 20: "Italy"}

        # Target with birthDate and secondNationality
        p_full = _FakePlayer(
            uid=5001,
            name="Lucas Silva",
            age=17,
            nation_uid=10,
            second_nation_uid=20,
            date_of_birth=date(2009, 7, 21),
        )
        full_dict = mapper._build_shortlist_target_dict(
            p_full,
            game_date=date(2026, 8, 1),
            nation_lookup=nation_lookup,
            shortlist_dt=None,
            shortlist_origin="in_game_shortlist",
        )
        self.assertIsNotNone(full_dict)
        assert full_dict is not None
        self.assertEqual(full_dict["nationality"], "Brazil")
        self.assertEqual(full_dict["secondNationality"], "Italy")
        self.assertEqual(full_dict["birthDate"], "2009-07-21")
        # Strictly zero raw CA/PA extraction
        for forbidden in ("currentAbility", "potentialAbility", "ca", "pa", "current_ability", "potential_ability"):
            self.assertNotIn(forbidden, full_dict)

        # Target without birthDate or secondNationality omits keys cleanly
        p_minimal = _FakePlayer(uid=5002, name="Single Nation", age=22, nation_uid=10)
        minimal_dict = mapper._build_shortlist_target_dict(
            p_minimal,
            game_date=date(2026, 8, 1),
            nation_lookup=nation_lookup,
            shortlist_dt=None,
            shortlist_origin="in_game_shortlist",
        )
        self.assertIsNotNone(minimal_dict)
        assert minimal_dict is not None
        self.assertNotIn("birthDate", minimal_dict)
        self.assertNotIn("secondNationality", minimal_dict)

    def test_step_open_resolves_meta_club_country_without_scanning_players(self) -> None:
        class _FakeClub:
            id = 100
            uid = 100
            name = "Arsenal"
            nation_id = 765
            nation_uid = 765

        class _FakeNation:
            id = 765
            uid = 765
            name = "England"

        class _FakeInfo:
            game = "FM27"
            build = "27.2.0"
            known_build = True
            save_name = "arsenal_test.fm"
            game_date = date(2026, 8, 15)
            club_uid = 100
            club_name = "Arsenal"
            manager_name = "Mikel Manager"

        class _FakeSave:
            info = _FakeInfo()

            def clubs(self) -> list[Any]:
                return [_FakeClub()]

            def nations(self) -> list[Any]:
                return [_FakeNation()]

            def players(self) -> Any:
                raise AssertionError("step_open must not trigger a full players() scan")

            def close(self) -> None:
                pass

        with mock.patch.object(mapper, "_open_save_non_strict", return_value=_FakeSave()):
            raw = mapper.step_open("/tmp/fake.fm", preferred_club_hint="Arsenal", fast_sync=True)

        payload = json.loads(raw)
        self.assertEqual(payload["clubName"], "Arsenal")
        self.assertEqual(payload["clubCountry"], "England")
        self.assertEqual(mapper._STATE["meta"]["clubCountry"], "England")


if __name__ == "__main__":
    unittest.main()
