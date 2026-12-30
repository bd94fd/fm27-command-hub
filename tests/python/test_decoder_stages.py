"""Per-stage fake-save unit tests for step_open, Stage 3 club operations, Stage 4
player history pipelines, and division benchmarks.

Uses Python stdlib only (`unittest`, `types`, `unittest.mock`), restores `mapper._STATE`
via `_MapperStateMixin`, and keeps all `fmsave` mocks isolated so
`test_fmsave_private_surface.py` always inspects pristine upstream `fmsave` callables.
"""

from __future__ import annotations

import importlib.util
import json
import os
import sys
import types
import unittest
from datetime import date
from typing import Any
from unittest import mock


REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
PUBLIC_DIR = os.path.join(REPO_ROOT, "public")
MAPPER_PATH = os.path.join(PUBLIC_DIR, "fm-save-mapper.py")


def _ensure_fmsave_importable() -> None:
    if "fmsave" in sys.modules:
        return
    try:
        import fmsave  # noqa: F401
        return
    except Exception:
        pass
    stub = types.ModuleType("fmsave")
    stub.__version__ = "0.18.6"
    stub.open = lambda *_a, **_kw: None  # type: ignore[attr-defined]
    sys.modules["fmsave"] = stub


def _load_module(name: str, file_path: str) -> types.ModuleType:
    spec = importlib.util.spec_from_file_location(name, file_path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


_ensure_fmsave_importable()
mapper = _load_module("fm_save_mapper_stages_under_test", MAPPER_PATH)


class _MapperStateMixin(unittest.TestCase):
    def setUp(self) -> None:
        self._saved_state = dict(mapper._STATE)
        mapper.step_close()

    def tearDown(self) -> None:
        mapper._STATE.clear()
        mapper._STATE.update(self._saved_state)


class _ScopedIterable:
    """Duck-typed fmsave table supporting `.where(...)` and fallback full iteration."""

    def __init__(
        self,
        rows: list[Any],
        *,
        where_rows: list[Any] | None = None,
        fail_where: bool = False,
        fail_primary_iter: bool = False,
        fail_fallback_iter: bool = False,
    ) -> None:
        self._rows = rows
        self._where_rows = where_rows
        self._fail_where = fail_where
        self._fail_primary_iter = fail_primary_iter
        self._fail_fallback_iter = fail_fallback_iter

    def where(self, **_kw: Any) -> Any:
        if self._fail_where:
            raise RuntimeError("where unsupported")
        if self._fail_primary_iter:
            def _boom() -> Any:
                raise RuntimeError("primary stream failed")
                yield  # pragma: no cover

            return _boom()
        if self._where_rows is not None:
            return iter(self._where_rows)
        return iter(())

    def __iter__(self) -> Any:
        if self._fail_fallback_iter:
            raise RuntimeError("fallback stream failed")
        return iter(self._rows)


class ReaderCheckError(RuntimeError):
    """Named exception matching mapper._is_reader_degradation_error."""


class _ExplodingAttr:
    """Object whose attribute access raises to exercise `_probe_attr` error handling."""

    @property
    def board_confidence(self) -> Any:
        raise ValueError("corrupt field")

    board_rating = "A+"


class TestStepOpen(_MapperStateMixin):
    def _make_base_save(self, **overrides: Any) -> types.SimpleNamespace:
        info = types.SimpleNamespace(
            game="FM27",
            build="27.2.0+2531741",
            known_build=True,
            save_name="ajax_save.fm",
            game_date=date(2026, 8, 15),
        )
        base: dict[str, Any] = {
            "info": info,
            "_context": None,
            "managed_clubs": lambda: [],
            "clubs": lambda: [],
            "competitions": lambda: [],
        }
        base.update(overrides)
        return types.SimpleNamespace(**base)

    def test_club_hint_indexing_game_db_pin_layout_and_governance(self) -> None:
        entered: list[str] = []
        exited: list[str] = []

        class _FakeSectionCM:
            def __enter__(self) -> str:
                entered.append("game_db")
                return "game_db"

            def __exit__(self, *_exc: Any) -> None:
                exited.append("game_db")

        class _FakeContext:
            def section(self, name: str) -> _FakeSectionCM:
                assert name == "game_db"
                return _FakeSectionCM()

        managed_1 = types.SimpleNamespace(
            club_uid=10,
            club_name="PSV Eindhoven",
            manager_name="Other Boss",
            balance=1_000_000,
        )
        managed_2 = types.SimpleNamespace(
            club_uid=20,
            club_name="AFC Ajax",
            manager_name="Alex Manager",
            manager_staff_uid=7001,
            balance=25_000_000,
            scouting_budget=1_500_000,
            scouting_budget_remaining=900_000,
            reputation=None,
            division_id=None,
            board_confidence={"grade": "A", "score": 88, "summary": "Delighted"},
            supporter_confidence=74.6,
            job_security="Very Secure",
            board_objectives=[
                {"title": "Eredivisie", "target": "Win Title", "importance": "Required"},
                types.SimpleNamespace(
                    competition_name="KNVB Beker",
                    expectation="Reach Semi-Finals",
                    priority="Desired",
                ),
            ],
            club_vision={"title": "Youth Policy", "goal": "Develop U21s", "importance": "Core"},
            promises=[
                {
                    "subject": "Playing Time",
                    "player_name": "K. Taylor",
                    "description": "Start next 5 matches",
                    "due_date": date(2026, 10, 1),
                    "status": "at_risk",
                },
                types.SimpleNamespace(
                    subject="New Contract",
                    player_name="J. Hato",
                    summary="Offer improved terms",
                    deadline=date(2026, 9, 15),
                    status="fulfilled",
                ),
                {
                    "subject": "Trophy",
                    "description": "Win Cup",
                    "status": "broken",
                },
                {
                    "subject": "Squad Depth",
                    "description": "Sign a striker",
                    "status": "ongoing",
                },
            ],
            manager_contract=types.SimpleNamespace(wage=35_000, end=date(2028, 6, 30)),
        )

        clubs = [
            types.SimpleNamespace(
                uid=10,
                name="PSV Eindhoven",
                teams=[
                    types.SimpleNamespace(team_id=101, slot=0, is_affiliate=False),
                    types.SimpleNamespace(team_id=102, slot=1, is_affiliate=True),
                ],
            ),
            types.SimpleNamespace(
                uid=20,
                name="AFC Ajax",
                unique_id=1009,
                world_reputation=8200,
                competition_id=501,
                teams=[
                    types.SimpleNamespace(team_id=201, slot=1, is_affiliate=False),
                    types.SimpleNamespace(team_id=200, slot=0, is_affiliate=False),
                ],
            ),
        ]

        first_db_id = next(iter(mapper.FM_COMPETITION_DB_ID_NAMES))
        competitions = [
            types.SimpleNamespace(id=None, name="Ignored"),
            types.SimpleNamespace(id=501, name="Eredivisie", database_id=999999),
            types.SimpleNamespace(id=502, name="", database_id=first_db_id),
        ]

        comp_obj_rows = [
            types.SimpleNamespace(
                club_uid=10,
                competition_id=501,
                competition_name="Other Club Comp",
                kind=types.SimpleNamespace(label="win_league", raw=1),
            ),
            types.SimpleNamespace(
                club_uid=20,
                competition_id=501,
                competition_name="Eredivisie",
                kind=types.SimpleNamespace(label="qualify_champions_league", raw=2),
            ),
            # Duplicate should be skipped
            types.SimpleNamespace(
                club_uid=20,
                competition_id=501,
                competition_name="Eredivisie",
                kind=types.SimpleNamespace(label="qualify_champions_league", raw=2),
            ),
            types.SimpleNamespace(
                club_uid=20,
                competition_id=502,
                competition_name=None,
                kind=types.SimpleNamespace(label="unknown", raw=7),
            ),
            # Missing both label and raw -> skipped
            types.SimpleNamespace(
                club_uid=20,
                competition_id=503,
                competition_name="Skip Me",
                kind=types.SimpleNamespace(label="unknown", raw=None),
            ),
        ]

        pending_renewals = [
            types.SimpleNamespace(club_uid=10, player_uid=1),
            types.SimpleNamespace(
                club_uid=20,
                player_uid=301,
                submitted_on=date(2026, 8, 10),
                proposed_end=date(2030, 6, 30),
                weekly_wage=45_000,
                loyalty_bonus=250_000,
                agent_fee=120_000,
                playing_time="important_player",
            ),
        ]

        agent_discussions = [
            types.SimpleNamespace(club_uid=10, player_uid=1),
            types.SimpleNamespace(
                club_uid=20,
                player_uid=302,
                discussed_on=date(2026, 8, 12),
                proposed_end=date(2029, 6, 30),
                weekly_wage_min=30_000,
                weekly_wage_max=40_000,
                playing_time="squad_player",
            ),
        ]

        board_requests = [
            types.SimpleNamespace(club_uid=10, kind=types.SimpleNamespace(label="stadium", raw=1)),
            types.SimpleNamespace(
                club_uid=20,
                kind=types.SimpleNamespace(label="improve_training", raw=3),
                status=types.SimpleNamespace(value="in_progress"),
                requested_on=date(2026, 7, 1),
                started_on=date(2026, 7, 15),
                expected_completion_on=date(2027, 1, 15),
            ),
            types.SimpleNamespace(
                club_uid=20,
                kind=types.SimpleNamespace(label="unknown", raw=9),
                status="pending",
            ),
            types.SimpleNamespace(
                club_uid=20,
                kind=None,
                status="pending",
            ),
        ]

        transfer_offers = [
            types.SimpleNamespace(buyer_club_uid=10, seller_club_uid=99, player_uid=1),
            types.SimpleNamespace(
                id=11,
                buyer_club_uid=20,
                seller_club_uid=99,
                seller_club_name="FC Utrecht",
                player_uid=401,
                player_name="Target Striker",
                fee=8_000_000,
                installment_fees=[types.SimpleNamespace(fee=2_000_000)],
                appearance_fees=[types.SimpleNamespace(fee=500_000)],
                international_appearance_fees=[
                    types.SimpleNamespace(fee=1_500_000),
                    types.SimpleNamespace(fee=None),
                    types.SimpleNamespace(fee="not-a-number"),
                ],
                next_sale_profit_percent=10,
                status="accepted",
                submitted_on=date(2026, 8, 1),
                transfer_date=date(2026, 8, 20),
            ),
            types.SimpleNamespace(
                id=12,
                buyer_club_uid=88,
                seller_club_uid=20,
                buyer_club_name="AC Milan",
                player_uid=402,
                player_name="Outbound Midfielder",
                fee=12_000_000,
                international_appearance_fees=None,
                status="unknown",
            ),
            types.SimpleNamespace(
                id=13,
                buyer_club_uid=20,
                seller_club_uid=77,
                seller_club_name="PSV",
                player_uid=403,
                player_name="International Winger",
                fee=6_000_000,
                appearance_fees=None,
                international_appearance_fees=[types.SimpleNamespace(fee=750_000)],
                status="accepted",
            ),
        ]

        loan_offers = [
            types.SimpleNamespace(borrower_club_uid=10, lender_club_uid=99, player_uid=1),
            types.SimpleNamespace(
                id=21,
                borrower_club_uid=20,
                lender_club_uid=77,
                lender_club_name="Arsenal",
                player_uid=501,
                player_name="Loan Winger",
                playing_monthly_fee=100_000,
                unused_monthly_fee=150_000,
                playing_wage_percent=80,
                unused_wage_percent=100,
                status="negotiating",
            ),
            types.SimpleNamespace(
                id=22,
                borrower_club_uid=66,
                lender_club_uid=20,
                borrower_club_name="NEC",
                player_uid=502,
                player_name="Young Defender",
                status="unknown",
            ),
        ]

        save = self._make_base_save(
            _context=_FakeContext(),
            managed_clubs=lambda: [managed_1, managed_2],
            clubs=lambda: clubs,
            competitions=lambda: competitions,
            player_promises=lambda: [],
            competition_objectives=lambda: comp_obj_rows,
            pending_contract_renewals=lambda: pending_renewals,
            agent_contract_discussions=lambda: agent_discussions,
            board_requests=lambda: board_requests,
            transfer_offers=lambda: transfer_offers,
            loan_offers=lambda: loan_offers,
        )

        mock_patcher = mock.MagicMock()
        mock_patcher.normalize_layout_base.return_value = "27.1.1"
        mock_patcher.register_dynamic_fm27_build.return_value = True

        with (
            mock.patch.object(mapper, "_open_save_non_strict", return_value=save),
            mock.patch.object(mapper, "_layout_patcher", mock_patcher),
            mock.patch.object(
                mapper,
                "_build_patch_compatibility",
                return_value={"isUntestedBuild": True, "level": "untested"},
            ),
        ):
            meta = json.loads(
                mapper.step_open(
                    "/tmp/ajax_save.fm",
                    preferred_club_hint="ajax",
                    import_scope="club_and_division",
                    fast_sync=False,
                    layout_base_override="27.1.1",
                )
            )

        self.assertEqual(meta["clubUid"], 20)
        self.assertEqual(meta["clubName"], "AFC Ajax")
        self.assertEqual(meta["managerName"], "Alex Manager")
        self.assertEqual(meta["importScope"], "club_and_division")
        self.assertEqual(entered, ["game_db"])
        self.assertEqual(mapper._STATE["first_team_id"], 200)
        self.assertEqual(mapper._STATE["club_unique_id"], 1009)
        self.assertEqual(mapper._STATE["club_reputation"], 8200)
        self.assertEqual(mapper._STATE["club_division_id"], 501)
        self.assertIn(101, mapper._STATE["club_name_by_team_id"])
        self.assertNotIn(102, mapper._STATE["club_name_by_team_id"])
        self.assertEqual(mapper._STATE["comp_name_by_id"][501], "Eredivisie")
        self.assertEqual(
            mapper._STATE["comp_name_by_id"][502],
            mapper.FM_COMPETITION_DB_ID_NAMES[first_db_id],
        )

        mock_patcher.reset_patch_telemetry.assert_called_once()
        mock_patcher.register_dynamic_fm27_build.assert_called_once_with(
            "27.2.0+2531741", "27.1.1"
        )
        self.assertTrue(
            any("New FM27 build 27.2.0+2531741 detected" in w for w in mapper._STATE["warnings"])
        )

        gov = mapper._STATE["governance"]
        self.assertEqual(gov["boardConfidence"], {"available": True, "grade": "A", "score": 88, "summary": "Delighted"})
        self.assertEqual(gov["supporterConfidence"], {"available": True, "grade": None, "score": 75, "summary": None})
        self.assertEqual(gov["managerContract"]["wagePw"], 35_000)
        self.assertEqual(gov["managerContract"]["jobSecurity"], "Very Secure")
        self.assertEqual(len(gov["boardObjectives"]), 5)
        self.assertEqual(
            [p["status"] for p in gov["clubPromises"]],
            ["at_risk", "met", "breached", "active"],
        )
        self.assertEqual(len(gov["boardRequests"]), 3)
        self.assertEqual(gov["boardRequests"][0]["status"], "in_progress")
        self.assertEqual(gov["boardRequests"][1]["kind"], "Board Request #9")
        self.assertEqual(gov["boardRequests"][2]["kind"], "Board Request")
        self.assertEqual(len(gov["pendingContractRenewals"]), 1)
        self.assertEqual(len(gov["agentContractDiscussions"]), 1)
        self.assertIn("save.player_promises()", gov["binaryProbedFields"])

        offers = mapper._STATE["active_transfer_offers"]
        self.assertEqual(len(offers), 5)
        self.assertEqual(offers[0]["direction"], "incoming")
        self.assertEqual(offers[0]["installmentsTotal"], 2_000_000)
        self.assertEqual(offers[0]["appearanceFeesTotal"], 2_000_000)
        self.assertEqual(offers[1]["direction"], "outgoing")
        self.assertEqual(offers[1]["appearanceFeesTotal"], 0)
        self.assertEqual(offers[2]["direction"], "incoming")
        self.assertEqual(offers[2]["appearanceFeesTotal"], 750_000)
        self.assertTrue(offers[3]["isLoan"])
        self.assertEqual(offers[3]["playingWagePercent"], 80)
        self.assertEqual(offers[4]["direction"], "outgoing")

        # Cleanup closes pinned game_db context manager cleanly
        mapper.step_close()
        self.assertEqual(exited, ["game_db"])

    def test_step_open_fallback_club_matching_confidence_variants_and_tables(self) -> None:
        # Exercises: managed_clubs empty -> club hint match in clubs(), first_team_id fallback
        # when no slot==0 team exists, top-level save.* governance tables, object/string confidence.
        save = self._make_base_save(
            info=types.SimpleNamespace(
                game="FM27",
                build="26.4.0+100",
                known_build=True,
                save_name=None,
                game_date=date(2026, 9, 1),
            ),
            managed_clubs=lambda: [],
            clubs=lambda: [
                types.SimpleNamespace(
                    uid=55,
                    name="Feyenoord",
                    teams=[types.SimpleNamespace(team_id=550, slot=2, is_affiliate=False)],
                )
            ],
            board_confidence=lambda: [types.SimpleNamespace(club_uid=55, grade="B+", score=78, summary="Pleased")],
            supporter_confidence=lambda: [types.SimpleNamespace(club_uid=55, label="Delighted Supporters")],
            board_expectations=lambda: [types.SimpleNamespace(club_uid=55, title="League", target="Top 2")],
            promises=lambda: [types.SimpleNamespace(club_uid=55, subject="Youth", description="Play U21s")],
        )

        with (
            mock.patch.object(mapper, "_open_save_non_strict", return_value=save),
            mock.patch.object(mapper, "_layout_patcher", None),
        ):
            meta = json.loads(mapper.step_open("/tmp/my_save.fm", preferred_club_hint="feyenoord"))

        self.assertEqual(meta["clubUid"], 55)
        self.assertEqual(meta["clubName"], "Feyenoord")
        self.assertEqual(meta["saveName"], "my_save.fm")
        self.assertEqual(mapper._STATE["first_team_id"], 550)
        gov = mapper._STATE["governance"]
        self.assertEqual(gov["boardConfidence"]["grade"], "B+")
        self.assertEqual(gov["boardConfidence"]["score"], 78)
        self.assertEqual(gov["supporterConfidence"]["grade"], "Delighted Supporters")
        self.assertEqual(len(gov["boardObjectives"]), 1)
        self.assertEqual(len(gov["clubPromises"]), 1)

    def test_step_open_warning_and_degradation_paths(self) -> None:
        class _BadContext:
            def section(self, _name: str) -> Any:
                raise RuntimeError("pin failed")

        # Exercise _probe_attr exception handling + short/long plain string confidence + non-iterable objectives/promises
        target_club = _ExplodingAttr()
        target_club.club_uid = 30  # type: ignore[attr-defined]
        target_club.club_name = "AZ Alkmaar"  # type: ignore[attr-defined]
        target_club.manager_name = "Boss"  # type: ignore[attr-defined]
        target_club.supporter_confidence = "Very happy with attacking play"  # type: ignore[attr-defined]
        target_club.board_objectives = 12345  # type: ignore[attr-defined]
        target_club.promises = 12345  # type: ignore[attr-defined]
        target_club.manager_wage = 12_000  # type: ignore[attr-defined]
        target_club.manager_contract_end = date(2027, 6, 30)  # type: ignore[attr-defined]

        def _raise_degraded() -> Any:
            raise ReaderCheckError("bad section")

        def _raise_runtime() -> Any:
            raise RuntimeError("table failed")

        save = self._make_base_save(
            _context=_BadContext(),
            managed_clubs=lambda: [target_club],
            clubs=_raise_runtime,
            competitions=_raise_runtime,
            board_confidence=_raise_runtime,
            competition_objectives=_raise_degraded,
            pending_contract_renewals=_raise_degraded,
            agent_contract_discussions=_raise_degraded,
            board_requests=_raise_degraded,
            transfer_offers=_raise_runtime,
            loan_offers=_raise_runtime,
        )

        mock_patcher = mock.MagicMock()
        mock_patcher.normalize_layout_base.return_value = None
        mock_patcher.reset_patch_telemetry.side_effect = RuntimeError("reset fail")
        mock_patcher.register_dynamic_fm27_build.side_effect = RuntimeError("reg fail")

        with (
            mock.patch.object(mapper, "_open_save_non_strict", return_value=save),
            mock.patch.object(mapper, "_layout_patcher", mock_patcher),
            mock.patch.object(
                mapper,
                "_build_patch_compatibility",
                return_value={"isUntestedBuild": False, "level": "verified"},
            ),
        ):
            meta = json.loads(mapper.step_open("/tmp/broken.fm", preferred_club_hint="nomatch"))

        # Falls back to managed[0] when hint doesn't match
        self.assertEqual(meta["clubUid"], 30)
        warnings = mapper._STATE["warnings"]
        for expected in (
            "layout_patcher_reset",
            "layout_patcher_register",
            "game_db_pin",
            "clubs: RuntimeError",
            "competitions_index: RuntimeError",
            "competition_objectives: ReaderCheckError",
            "pending_renewals: ReaderCheckError",
            "agent_discussions: ReaderCheckError",
            "board_requests: ReaderCheckError",
            "transfer_offers: RuntimeError",
            "loan_offers: RuntimeError",
        ):
            self.assertTrue(
                any(expected in w for w in warnings),
                f"Expected warning containing {expected!r} in {warnings}",
            )
        degraded = mapper._STATE.get("degraded_sections", {})
        self.assertIn("competition_objectives", degraded)
        self.assertIn("pending_contract_renewals", degraded)
        self.assertIn("agent_contract_discussions", degraded)
        self.assertIn("board_requests", degraded)

        gov = mapper._STATE["governance"]
        # _probe_attr skipped exploding board_confidence and picked board_rating="A+"
        self.assertEqual(gov["boardConfidence"]["grade"], "A+")
        self.assertIsNone(gov["boardConfidence"]["summary"])
        # Long plain string -> summary
        self.assertIsNone(gov["supporterConfidence"]["grade"])
        self.assertEqual(gov["supporterConfidence"]["summary"], "Very happy with attacking play")
        self.assertEqual(gov["managerContract"]["wagePw"], 12_000)

    def test_step_open_managed_clubs_exception(self) -> None:
        save = self._make_base_save(managed_clubs=mock.Mock(side_effect=RuntimeError("no managed")))
        with (
            mock.patch.object(mapper, "_open_save_non_strict", return_value=save),
            mock.patch.object(mapper, "_layout_patcher", None),
        ):
            meta = json.loads(mapper.step_open("/tmp/empty.fm"))
        self.assertIsNone(meta["clubUid"])
        self.assertTrue(any("managed_clubs: RuntimeError" in w for w in mapper._STATE["warnings"]))


class TestStage3ClubOperations(_MapperStateMixin):
    def test_step_3_3_injuries_fast_sync_fast_path_and_stream_fallbacks(self) -> None:
        # 1. Fast Sync retains direct_injuries only
        mapper._STATE["direct_injuries"] = [
            {"playerUid": 1, "typeName": "Hamstring", "date": "20/08/2026", "expectedReturn": "20/08/2026"}
        ]
        res_fast = json.loads(mapper.step_3_3_injuries(fast_sync=True))
        self.assertTrue(res_fast["skippedGlobal"])
        self.assertEqual(res_fast["injuries"], 1)

        # 2. Full Sync fast-path with deduplication
        mapper._STATE["save"] = types.SimpleNamespace()
        mapper._STATE["club_uid"] = 20
        mapper._STATE["squad_uids"] = {1, 2}
        mapper._STATE["game_date"] = date(2026, 8, 15)
        fast_items = [
            # Duplicate of direct_injuries -> ignored
            {"playerUid": 1, "typeName": "Hamstring", "date": "20/08/2026", "expectedReturn": "20/08/2026"},
            {"playerUid": 2, "typeName": "Ankle Sprain", "date": "25/08/2026", "expectedReturn": "25/08/2026"},
        ]
        with mock.patch.object(mapper, "_extract_club_injuries_fast", return_value=fast_items):
            res_fp = json.loads(mapper.step_3_3_injuries(fast_sync=False))
        self.assertFalse(res_fp["skippedGlobal"])
        self.assertEqual(res_fp["injuries"], 2)

        # 3. Full Sync stream fallback: scoped empty -> fallback scan, inactive/other-club skipped, deduped
        inj_rows = [
            # Other club & not in squad -> skipped
            types.SimpleNamespace(player_uid=999, club_uid=99, kind="typed", date=date(2026, 8, 28), type_name="Cold"),
            # History -> inactive -> skipped
            types.SimpleNamespace(player_uid=2, club_uid=20, kind="history", date=date(2026, 5, 1), type_name="Old Knock"),
            # Active typed injury -> kept
            types.SimpleNamespace(
                player_uid=2,
                club_uid=20,
                player_name="Player Two",
                kind="typed",
                date=date(2026, 9, 1),
                type_name="Groin Strain",
                severity="moderate",
                cause="training",
            ),
            # Duplicate of above -> skipped
            types.SimpleNamespace(
                player_uid=2,
                club_uid=20,
                player_name="Player Two",
                kind="typed",
                date=date(2026, 9, 1),
                type_name="Groin Strain",
            ),
        ]
        save_scoped_empty = types.SimpleNamespace(
            injuries=lambda: _ScopedIterable(inj_rows, where_rows=[])
        )
        mapper._STATE["save"] = save_scoped_empty
        with mock.patch.object(mapper, "_extract_club_injuries_fast", return_value=None):
            res_stream = json.loads(mapper.step_3_3_injuries(fast_sync=False))
        self.assertEqual(res_stream["injuries"], 2)
        self.assertEqual(mapper._STATE["active_injuries"][1]["typeName"], "Groin Strain")
        self.assertEqual(mapper._STATE["active_injuries"][1]["expectedReturn"], "01/09/2026")

        # 4. Primary scan raises -> falls back to inj_fb
        save_primary_err = types.SimpleNamespace(
            injuries=lambda: _ScopedIterable(inj_rows, fail_primary_iter=True)
        )
        mapper._STATE["save"] = save_primary_err
        with mock.patch.object(mapper, "_extract_club_injuries_fast", return_value=None):
            res_err = json.loads(mapper.step_3_3_injuries(fast_sync=False))
        self.assertEqual(res_err["injuries"], 2)
        self.assertTrue(any("injuries_primary_scan" in w for w in mapper._STATE["warnings"]))

        # 5. Outer exception records warning
        with mock.patch.object(mapper, "_extract_club_injuries_fast", side_effect=RuntimeError("boom")):
            mapper.step_3_3_injuries(fast_sync=False)
        self.assertTrue(any("injuries: RuntimeError" in w for w in mapper._STATE["warnings"]))

    def test_step_3_3_facilities_fast_sync_fast_path_and_fallback(self) -> None:
        # 1. Fast Sync
        res_fast = json.loads(mapper.step_3_3_facilities(fast_sync=True))
        self.assertTrue(res_fast["skipped"])
        self.assertEqual(mapper._STATE["facilities"], {})

        # 2. Full Sync fast path
        mapper._STATE["save"] = types.SimpleNamespace()
        mapper._STATE["club_uid"] = 20
        with mock.patch.object(
            mapper,
            "_extract_club_facilities_fast",
            return_value={"training": "State Of The Art"},
        ):
            res_fp = json.loads(mapper.step_3_3_facilities(fast_sync=False))
        self.assertFalse(res_fp["skipped"])
        self.assertEqual(mapper._STATE["facilities"]["training"], "State Of The Art")

        # 3. Full Sync fallback: .where() fails -> iterates full table, uses training/youth fallback attrs
        fac_row = types.SimpleNamespace(
            club_uid=20,
            corporate_facilities=16,
            training_facilities=None,
            training=types.SimpleNamespace(label="superb_training", raw=18),
            youth_facilities=None,
            youth=types.SimpleNamespace(label="unknown", raw=15),
            academy_coaching=types.SimpleNamespace(label="exceptional", raw=20),
            youth_recruitment=17,
        )
        save_fac = types.SimpleNamespace(
            facilities=lambda: _ScopedIterable(
                [types.SimpleNamespace(club_uid=99), fac_row], fail_where=True
            )
        )
        mapper._STATE["save"] = save_fac
        with mock.patch.object(mapper, "_extract_club_facilities_fast", return_value=None):
            mapper.step_3_3_facilities(fast_sync=False)

        self.assertEqual(
            mapper._STATE["facilities"],
            {
                "corporate": "16/20",
                "training": "Superb Training",
                "youth": "15/20",
                "academyCoaching": "Exceptional",
                "youthRecruitment": "17/20",
            },
        )
        self.assertTrue(any("facilities_where" in w for w in mapper._STATE["warnings"]))

        # Verify _format_facility_rating edge cases
        self.assertIsNone(mapper._format_facility_rating(None))
        self.assertIsNone(mapper._format_facility_rating(True))
        self.assertIsNone(mapper._format_facility_rating(0))
        self.assertIsNone(mapper._format_facility_rating(25))
        self.assertIsNone(mapper._format_facility_rating(types.SimpleNamespace(label="unknown", raw=99)))

        # 4. Outer exception warning
        with mock.patch.object(mapper, "_extract_club_facilities_fast", side_effect=RuntimeError("fac fail")):
            mapper.step_3_3_facilities(fast_sync=False)
        self.assertTrue(any("facilities: RuntimeError" in w for w in mapper._STATE["warnings"]))

    def test_step_3_3_competition_rules_and_typed_extractor(self) -> None:
        mapper._STATE["club_uid"] = 20
        mapper._STATE["club_division_id"] = 501
        mapper._STATE["comp_name_by_id"] = {501: "Eredivisie"}

        # 1. Fast Sync skip
        res_fast = json.loads(mapper.step_3_3_competition_rules(fast_sync=True))
        self.assertTrue(res_fast["skipped"])
        self.assertEqual(mapper._STATE["competition_rules"]["competitionName"], "Eredivisie")

        # 2. Deferred on real fmsave context when league_standing is None
        mapper._STATE["save"] = types.SimpleNamespace(_context=object())
        mapper._STATE["league_standing"] = None
        res_def = json.loads(mapper.step_3_3_competition_rules(fast_sync=False))
        self.assertTrue(res_def["deferred"])
        self.assertTrue(mapper._STATE["defer_competition_rules"])

        # 3. Full Sync extraction via .where() failure -> iterable scan matching comp_id
        rule_other = types.SimpleNamespace(competition_id=999, competition_name="Other League")
        rule_match = types.SimpleNamespace(
            competition_id=501,
            competition_name="Eredivisie",
            max_squad_size=25,
            min_homegrown_club=4,
            min_homegrown_nation=8,
            max_foreign_players=5,
            u21_exempt=True,
            matchday_subs_limit=5,
            fixtures_per_club=34,
            promotion_places=0,
            playoff_places=4,
            relegation_places=2,
            prize_money=(10_000_000, 8_000_000, 6_000_000),
            rounds=(types.SimpleNamespace(number=1), types.SimpleNamespace(number=2)),
        )
        save_rules = types.SimpleNamespace(
            _context=None,
            competition_rules=lambda: _ScopedIterable([rule_other, rule_match], fail_where=True),
        )
        mapper._STATE["save"] = save_rules
        res_full = json.loads(mapper.step_3_3_competition_rules(fast_sync=False))
        self.assertFalse(res_full["skipped"])
        self.assertFalse(mapper._STATE["defer_competition_rules"])
        rules = mapper._STATE["competition_rules"]
        self.assertEqual(rules["competitionName"], "Eredivisie")
        self.assertEqual(rules["maxSquadSize"], 25)
        self.assertEqual(rules["minHomegrownClub"], 4)
        self.assertEqual(rules["minHomegrownNation"], 8)
        self.assertEqual(rules["maxForeignPlayers"], 5)
        self.assertTrue(rules["u21Exempt"])
        self.assertEqual(rules["matchdaySubsLimit"], 5)
        self.assertEqual(rules["fixturesPerClub"], 34)
        self.assertEqual(rules["relegationPlaces"], 2)
        self.assertEqual(rules["prizeMoney"], 10_000_000)
        self.assertEqual(rules["rounds"], 2)

        # 4. Single non-iterable rule object with truthy non-bool u21_exempt and ls_comp_name fallback
        single_rule = types.SimpleNamespace(
            competition_id=501,
            competition_name=None,
            u21_exempt=1,
            squad_limit=23,
        )
        mapper._STATE["comp_name_by_id"] = {}
        mapper._STATE["club_division_id"] = None
        mapper._STATE["league_standing"] = {"competitionId": None, "competitionName": "Fallback League"}
        mapper._STATE["save"] = types.SimpleNamespace(
            _context=None, competition_rules=lambda: single_rule
        )
        mapper.step_3_3_competition_rules(fast_sync=False)
        self.assertEqual(mapper._STATE["competition_rules"]["maxSquadSize"], 23)
        self.assertTrue(mapper._STATE["competition_rules"]["u21Exempt"])
        self.assertEqual(mapper._STATE["competition_rules"]["competitionName"], "Domestic League")

        # 5. Missing competition_rules method & scan error
        empty = mapper._extract_typed_competition_rules(types.SimpleNamespace(), 20, 501, {})
        self.assertIsNone(empty["maxSquadSize"])
        bad_iter_save = types.SimpleNamespace(
            competition_rules=lambda: _ScopedIterable([], fail_where=True, fail_fallback_iter=True)
        )
        mapper._extract_typed_competition_rules(bad_iter_save, 20, 501, {})
        self.assertTrue(any("league_rules_scan" in w for w in mapper._STATE["warnings"]))

    def test_step_3_3_transfer_windows_fast_sync_wrap_dedup_and_error(self) -> None:
        # 1. Fast Sync skip
        res_fast = json.loads(mapper.step_3_3_transfer_windows(fast_sync=True))
        self.assertTrue(res_fast["skipped"])
        self.assertEqual(mapper._STATE["transfer_windows"], {"isOpen": False})

        # 2. Full Sync: same-year window (open), duplicate skipped, invalid skipped, year-wrap window
        windows = [
            types.SimpleNamespace(start_day=None, start_month=6, end_day=31, end_month=8),
            types.SimpleNamespace(start_day=10, start_month=6, end_day=1, end_month=9),
            # Duplicate of above
            types.SimpleNamespace(start_day=10, start_month=6, end_day=1, end_month=9),
            # Year-wrap window: Dec 20 -> Jan 31
            types.SimpleNamespace(start_day=20, start_month=12, end_day=31, end_month=1),
        ]
        mapper._STATE["save"] = types.SimpleNamespace(transfer_windows=lambda: windows)
        mapper._STATE["game_date"] = date(2026, 8, 15)
        res_open = json.loads(mapper.step_3_3_transfer_windows(fast_sync=False))
        self.assertTrue(res_open["isOpen"])
        parsed = mapper._STATE["transfer_windows"]["windows"]
        self.assertEqual(len(parsed), 2)
        self.assertTrue(parsed[0]["isOpen"])
        self.assertEqual(parsed[0]["startDate"], "2026-06-10")
        self.assertEqual(parsed[0]["endDate"], "2026-09-01")
        self.assertFalse(parsed[1]["isOpen"])
        self.assertEqual(parsed[1]["startDate"], "2026-12-20")
        self.assertEqual(parsed[1]["endDate"], "2027-01-31")

        # 3. Year-wrap window open in January
        mapper._STATE["game_date"] = date(2027, 1, 10)
        res_jan = json.loads(mapper.step_3_3_transfer_windows(fast_sync=False))
        self.assertTrue(res_jan["isOpen"])
        self.assertTrue(mapper._STATE["transfer_windows"]["windows"][1]["isOpen"])

        # 4. Exception warning
        mapper._STATE["save"] = types.SimpleNamespace(
            transfer_windows=lambda: _ScopedIterable([], fail_fallback_iter=True)
        )
        mapper.step_3_3_transfer_windows(fast_sync=False)
        self.assertTrue(any("transfer_windows: RuntimeError" in w for w in mapper._STATE["warnings"]))


class TestStage4PipelinesAndBenchmarks(_MapperStateMixin):
    def test_step_4_2_player_match_stats_and_reconciliation(self) -> None:
        # 1. Fast Sync skip
        res_fast = json.loads(mapper.step_4_2_player_match_stats(fast_sync=True))
        self.assertTrue(res_fast["skipped"])

        # 2. Empty squad early return
        mapper._STATE["save"] = None
        mapper._STATE["squad_uids"] = set()
        res_empty = json.loads(mapper.step_4_2_player_match_stats(fast_sync=False))
        self.assertEqual(res_empty["formPlayers"], 0)

        # 3. Full Sync stream + reconciliation (strips 0-min player & non-comp compId, backfills loan)
        mapper._STATE["club_uid"] = 20
        mapper._STATE["club_division_id"] = 501
        mapper._STATE["comp_name_by_id"] = {501: "Eredivisie", 999: "U21 Cup"}
        mapper._STATE["game_date"] = date(2026, 10, 15)
        mapper._STATE["squad_uids"] = {101, 102}
        mapper._STATE["loans_out_uids"] = {201}
        mapper._STATE["players_out"] = [
            {"uid": 101, "name": "Starter", "minutes": 540},
            {"uid": 102, "name": "Unused Sub", "minutes": 0},
        ]
        mapper._STATE["loans_out"] = [
            {"uid": 201, "name": "Loanee", "minutes": 0},
        ]

        rows = [
            # Non-squad -> ignored
            types.SimpleNamespace(player_uid=999, date=date(2026, 9, 1), rating=7.5),
            # has_stats=False -> ignored
            types.SimpleNamespace(player_uid=101, has_stats=False, date=date(2026, 9, 1), rating=7.5),
            # Pre-season (before July 1) -> ignored
            types.SimpleNamespace(player_uid=101, date=date(2026, 5, 1), rating=7.5),
            # Friendly (MISSING_REFERENCE 0xFFFFFFFF) -> ignored
            types.SimpleNamespace(player_uid=101, date=date(2026, 7, 15), competition_id=0xFFFFFFFF, rating=8.0),
            # U21 comp name (resolved via comp_name_by_id) -> ignored
            types.SimpleNamespace(
                player_uid=101, date=date(2026, 7, 20), competition_id=999, rating=8.0
            ),
            # Zero rating -> ignored
            types.SimpleNamespace(player_uid=101, date=date(2026, 8, 1), rating=0.0),
            # 0-minute player played in unknown comp 888 -> marks 888 as non-comp!
            types.SimpleNamespace(
                player_uid=102, date=date(2026, 8, 5), competition_id=888, rating=6.9, minutes=90
            ),
            # Starter also has row in comp 888 -> stripped by reconciliation!
            types.SimpleNamespace(
                player_uid=101, date=date(2026, 8, 5), competition_id=888, rating=7.9, minutes=90
            ),
            # 6 valid Eredivisie rows for Starter -> capped to last 5 sorted by date
            *[
                types.SimpleNamespace(
                    player_uid=101,
                    date=date(2026, 8, 1 + i * 5),
                    competition_id=501,
                    rating=7.0 + i * 0.1,
                    goals=1 if i == 5 else 0,
                    assists=0,
                    opponent_club_name=f"Opp {i}",
                    minutes=90,
                    position="MC",
                )
                for i in range(6)
            ],
            # 2 valid rows for Loanee (backfilled into loans_out because minutes==0)
            types.SimpleNamespace(
                player_uid=201,
                date=date(2026, 9, 10),
                competition_id=501,
                rating=7.4,
                goals=1,
                assists=1,
                opponent_name="Rival A",
                minutes=80,
            ),
            types.SimpleNamespace(
                player_uid=201,
                date=date(2026, 9, 17),
                competition_id=501,
                rating=7.6,
                goals=0,
                assists=1,
                opponent_name="Rival B",
                minutes=90,
            ),
        ]

        # Test scoped-empty fallback path
        mapper._STATE["save"] = types.SimpleNamespace(
            player_match_stats=lambda: _ScopedIterable(rows, where_rows=[])
        )
        with mock.patch.object(mapper, "_extract_club_match_stats_fast", return_value=None):
            res = json.loads(mapper.step_4_2_player_match_stats(fast_sync=False))

        # Player 101 kept (5 rows), Player 102 stripped (0 mins), Loanee 201 stripped by
        # reconciliation because any_squad_season_stats=True and loanee minutes==0.
        self.assertEqual(res["formPlayers"], 1)
        self.assertEqual(len(mapper._STATE["players_out"][0]["last5Ratings"]), 5)
        self.assertNotIn("last5Ratings", mapper._STATE["players_out"][1])
        self.assertEqual(mapper._STATE["players_out"][0]["last5Ratings"][-1]["goals"], 1)

        # Now test loanee backfill when no season stats exist yet (any_squad_season_stats=False)
        mapper._STATE["players_out"] = [{"uid": 101, "name": "Starter", "minutes": 0}]
        mapper._STATE["loans_out"] = [{"uid": 201, "name": "Loanee", "minutes": 0}]
        mapper._STATE["save"] = types.SimpleNamespace(
            player_match_stats=lambda: _ScopedIterable(rows, fail_primary_iter=True)
        )
        with mock.patch.object(mapper, "_extract_club_match_stats_fast", return_value=None):
            mapper.step_4_2_player_match_stats(fast_sync=False)
        loanee = mapper._STATE["loans_out"][0]
        self.assertEqual(loanee["statsSource"], "From Recent Matches")
        self.assertEqual(loanee["minutes"], 170)
        self.assertEqual(loanee["goals"], 1)
        self.assertEqual(loanee["assists"], 2)
        self.assertEqual(loanee["rating"], 7.5)
        self.assertTrue(any("match_stats_primary_scan" in w for w in mapper._STATE["warnings"]))

        # Fast-path return + outer exception warning
        mapper._STATE["players_out"][0]["minutes"] = 90
        with mock.patch.object(
            mapper, "_extract_club_match_stats_fast", return_value={"101": [{"date": "2026-09-01", "rating": 7.2}]}
        ):
            res_fp = json.loads(mapper.step_4_2_player_match_stats(fast_sync=False))
        self.assertEqual(res_fp["formPlayers"], 1)

        with mock.patch.object(mapper, "_extract_club_match_stats_fast", side_effect=RuntimeError("pms err")):
            res_err = json.loads(mapper.step_4_2_player_match_stats(fast_sync=False))
        self.assertEqual(res_err["warning"], "player_match_stats: RuntimeError")

    def test_aggregate_competitive_season_history_and_step_4_3(self) -> None:
        # 1. Direct unit test of _aggregate_competitive_season_history
        agg = mapper._aggregate_competitive_season_history([
            # Excluded non-competitive / youth / zero-app rows
            (2025, "Ajax", "friendly", 5, 5, 2, 1, 7.5),
            (2025, "Ajax", "u21_league", 10, 10, 3, 2, 7.2),
            (2025, "Ajax", "international", 4, 4, 1, 0, 7.0),
            (2025, "Ajax", "league", 0, 0, 0, 0, 0.0),
            # League + Cup merged with weighted rating
            (2024, "Ajax", "league", 30, 30, 10, 5, 7.2),
            (2024, "Ajax", "cup", 5, 5, 2, 1, 7.9),
            # Overall row overrides earlier league row and ignores subsequent cup row
            (2025, "Ajax", "league", 20, 20, 8, 4, 7.1),
            (2025, "Ajax", "overall", 28, 25, 12, 6, 7.4),
            (2025, "Ajax", "cup", 8, 5, 4, 2, 7.8),
        ])
        self.assertEqual(len(agg), 2)
        self.assertEqual(agg[0]["season"], "2025/26")
        self.assertEqual(agg[0]["apps"], 28)
        self.assertEqual(agg[0]["goals"], 12)
        self.assertEqual(agg[0]["avgRating"], 7.4)
        self.assertEqual(agg[1]["season"], "2024/25")
        self.assertEqual(agg[1]["apps"], 35)
        self.assertEqual(agg[1]["goals"], 12)
        self.assertEqual(agg[1]["avgRating"], 7.3)

        # 2. step_4_3 Fast Sync skip & empty early return
        res_fast = json.loads(mapper.step_4_3_season_history(fast_sync=True))
        self.assertTrue(res_fast["skipped"])

        mapper._STATE["save"] = None
        mapper._STATE["squad_uids"] = set()
        res_empty = json.loads(mapper.step_4_3_season_history(fast_sync=False))
        self.assertEqual(res_empty["historyPlayers"], 0)

        # 3. Pyodide skip warning when fast path returns None
        mapper._STATE["save"] = types.SimpleNamespace()
        mapper._STATE["club_uid"] = 20
        mapper._STATE["squad_uids"] = {101}
        mapper._STATE["players_out"] = [{"uid": 101, "name": "Midfielder"}]
        with (
            mock.patch.object(mapper, "_extract_club_season_history_fast", return_value=None),
            mock.patch.object(mapper, "_IS_PYODIDE", True),
        ):
            res_pyo = json.loads(mapper.step_4_3_season_history(fast_sync=False))
        self.assertIn("browser mode", res_pyo["warning"])

        # 4. Stream fallback (_scan_psh): primary error -> fallback scan
        psh_rows = [
            types.SimpleNamespace(player_uid=999, season_year=2025, club_name="Other", kind="league", apps=10),
            types.SimpleNamespace(
                player_uid=101,
                season_year=2025,
                club_name="AFC Ajax",
                kind="league",
                starts=20,
                substitute_appearances=5,
                rated_appearances=24,
                goals=7,
                assists=9,
                average_rating=7.35,
            ),
        ]
        def _failing_psh_iter() -> Any:
            raise RuntimeError("primary psh failed")
            yield  # pragma: no cover

        mapper._STATE["save"] = types.SimpleNamespace(
            player_season_history=lambda: psh_rows
        )
        with (
            mock.patch.object(mapper, "_extract_club_season_history_fast", return_value=None),
            mock.patch.object(mapper, "_IS_PYODIDE", False),
            mock.patch.object(
                mapper,
                "_open_table_stream",
                return_value=(_failing_psh_iter(), psh_rows, True),
            ),
        ):
            res_stream = json.loads(mapper.step_4_3_season_history(fast_sync=False))
        self.assertEqual(res_stream["historyPlayers"], 1)
        self.assertEqual(mapper._STATE["players_out"][0]["seasonHistory"][0]["apps"], 25)
        self.assertTrue(any("season_history_primary_scan" in w for w in mapper._STATE["warnings"]))

        # Scoped empty -> fallback scan
        with (
            mock.patch.object(mapper, "_extract_club_season_history_fast", return_value=None),
            mock.patch.object(mapper, "_IS_PYODIDE", False),
            mock.patch.object(
                mapper,
                "_open_table_stream",
                return_value=(iter(()), psh_rows, True),
            ),
        ):
            res_scoped = json.loads(mapper.step_4_3_season_history(fast_sync=False))
        self.assertEqual(res_scoped["historyPlayers"], 1)

        # 5. Fast-path return & outer exception warning
        with mock.patch.object(
            mapper,
            "_extract_club_season_history_fast",
            return_value={"101": [{"season": "2025/26", "club": "AFC Ajax", "apps": 30, "goals": 5, "assists": 4, "avgRating": 7.2}]},
        ):
            res_fp = json.loads(mapper.step_4_3_season_history(fast_sync=False))
        self.assertEqual(res_fp["historyPlayers"], 1)

        with mock.patch.object(mapper, "_extract_club_season_history_fast", side_effect=RuntimeError("psh err")):
            res_err = json.loads(mapper.step_4_3_season_history(fast_sync=False))
        self.assertEqual(res_err["warning"], "player_season_history: RuntimeError")

    def test_extract_player_object_suspensions(self) -> None:
        self.assertEqual(mapper._extract_player_object_suspensions([], {1}, {}, {}), [])
        raw_players = [
            types.SimpleNamespace(uid=999, suspensions=[types.SimpleNamespace(matches_remaining=2)]),
            types.SimpleNamespace(uid=101, suspensions=None),
            types.SimpleNamespace(
                uid=101,
                suspensions=[
                    types.SimpleNamespace(is_served=True, matches_remaining=1),
                    types.SimpleNamespace(matches_remaining=0),
                    types.SimpleNamespace(
                        matches_remaining=2,
                        competition_id=501,
                        reason="Red Card",
                    ),
                    # Duplicate -> skipped
                    types.SimpleNamespace(
                        matches_remaining=2,
                        competition_id=501,
                        reason="Red Card",
                    ),
                    types.SimpleNamespace(
                        matches_remaining=1,
                        competition_name="UEFA Champions League",
                        reason="Yellow Accumulation",
                    ),
                    types.SimpleNamespace(
                        matches_remaining=3,
                        competition_name="KNVB Beker Cup",
                        scope="all",
                        reason="Violent Conduct",
                    ),
                ],
            ),
        ]
        bans = mapper._extract_player_object_suspensions(
            raw_players,
            {101},
            {101: "Defender One"},
            {501: "Eredivisie"},
        )
        self.assertEqual(len(bans), 3)
        self.assertEqual(bans[0]["competitionName"], "Eredivisie")
        self.assertEqual(bans[0]["scope"], "league")
        self.assertEqual(bans[1]["scope"], "continental")
        self.assertEqual(bans[2]["scope"], "all")

    def test_extract_structured_suspensions_and_warning_label_regression(self) -> None:
        # 1. Seeded existing results + raw_players + scoped-empty fallback scan
        existing = [
            {
                "playerUid": 101,
                "playerName": "P1",
                "matchesRemaining": 1,
                "competitionName": "Eredivisie",
                "scope": "league",
                "reason": "Red Card",
            }
        ]
        raw_players = [
            types.SimpleNamespace(
                uid=102,
                suspensions=[
                    types.SimpleNamespace(
                        matches_remaining=2,
                        competition_name="KNVB Cup",
                        reason="Two Yellows",
                    )
                ],
            )
        ]
        table_rows = [
            types.SimpleNamespace(player_uid=999, matches_remaining=1),
            types.SimpleNamespace(
                player_uid=103,
                matches_remaining=3,
                competition_id=501,
                reason="Straight Red",
            ),
        ]
        save = types.SimpleNamespace(
            suspensions=lambda: _ScopedIterable(table_rows, where_rows=[])
        )
        bans, timed_out = mapper._extract_structured_suspensions(
            save,
            20,
            {101, 102, 103},
            {101: "P1", 102: "P2", 103: "P3"},
            {501: "Eredivisie"},
            raw_players=raw_players,
            existing_results=existing,
        )
        self.assertFalse(timed_out)
        self.assertEqual(len(bans), 3)
        self.assertEqual({b["playerUid"] for b in bans}, {101, 102, 103})

        # 2. Regression test: primary scan error logs `suspensions_primary_scan`
        #    AND fallback scan error logs `suspensions_fallback_scan` (never `fixtures_*`).
        mapper._STATE["warnings"].clear()
        save_both_fail = types.SimpleNamespace(
            suspensions=lambda: _ScopedIterable(
                [], fail_primary_iter=True, fail_fallback_iter=True
            )
        )
        mapper._extract_structured_suspensions(
            save_both_fail, 20, {101}, {101: "P1"}, {}
        )
        warnings_both = list(mapper._STATE["warnings"])
        self.assertTrue(
            any("suspensions_primary_scan" in w for w in warnings_both),
            f"Missing suspensions_primary_scan in {warnings_both}",
        )
        self.assertTrue(
            any("suspensions_fallback_scan: RuntimeError" in w for w in warnings_both),
            f"Missing suspensions_fallback_scan in {warnings_both}",
        )
        self.assertFalse(any("fixtures_primary_scan" in w for w in warnings_both))
        self.assertFalse(any("fixtures_fallback_scan" in w for w in warnings_both))

        # 3. Regression test: scoped-empty fallback scan error also logs `suspensions_fallback_scan`
        mapper._STATE["warnings"].clear()
        save_scoped_fb_fail = types.SimpleNamespace(
            suspensions=lambda: _ScopedIterable([], where_rows=[], fail_fallback_iter=True)
        )
        mapper._extract_structured_suspensions(
            save_scoped_fb_fail, 20, {101}, {101: "P1"}, {}
        )
        warnings_fb = list(mapper._STATE["warnings"])
        self.assertTrue(
            any("suspensions_fallback_scan: RuntimeError" in w for w in warnings_fb),
            f"Missing suspensions_fallback_scan in {warnings_fb}",
        )
        self.assertFalse(any("fixtures_fallback_scan" in w for w in warnings_fb))

    def test_suspension_ban_extraction_parity_and_early_exit_gating(self) -> None:
        # Verify fallback matches_rem/reason keys, served flags, zero-match filtering,
        # p.uid precedence on player-attached bans, and resolved_uids early-exit gating.
        ban_list = [
            types.SimpleNamespace(served=True, unserved_matches=2, offence="Served Ban"),
            types.SimpleNamespace(is_served=True, ban_length=3, cause="Already Served"),
            types.SimpleNamespace(remaining=0, type="Zero Remaining"),
            types.SimpleNamespace(
                uid=9999,
                unserved_matches=2,
                comp_id=501,
                offence="Dissent",
            ),
            # Duplicate of the active ban above -> ignored
            types.SimpleNamespace(
                uid=9999,
                matches_left=2,
                competition_name="Eredivisie",
                cause="Dissent",
            ),
            types.SimpleNamespace(
                ban_length=4,
                competition_name="UEFA Europa League",
                type="Serious Foul Play",
            ),
        ]
        raw_players = [types.SimpleNamespace(uid=101, suspensions=ban_list)]
        player_names = {101: "Midfielder One"}
        comp_map = {501: "Eredivisie"}

        direct_bans = mapper._extract_player_object_suspensions(
            raw_players,
            {101},
            player_names,
            comp_map,
        )
        self.assertEqual(
            direct_bans,
            [
                {
                    "playerUid": 101,
                    "playerName": "Midfielder One",
                    "matchesRemaining": 2,
                    "competitionName": "Eredivisie",
                    "scope": "league",
                    "reason": "Dissent",
                },
                {
                    "playerUid": 101,
                    "playerName": "Midfielder One",
                    "matchesRemaining": 4,
                    "competitionName": "UEFA Europa League",
                    "scope": "continental",
                    "reason": "Serious Foul Play",
                },
            ],
        )

        # In _extract_structured_suspensions, served/zero-match bans for player 101
        # must NOT add 101 to resolved_uids or trigger early exit before an active ban.
        stream_rows = [
            types.SimpleNamespace(player_uid=101, served=True, unserved_matches=2, offence="Served"),
            types.SimpleNamespace(player_uid=101, remaining=0, type="Zero"),
            types.SimpleNamespace(
                player_uid=101,
                unserved_matches=2,
                comp_id=501,
                offence="Dissent",
            ),
            # Once 101 is resolved and squad_uids == {101}, scan exits early before this row.
            types.SimpleNamespace(
                player_uid=101,
                ban_length=4,
                competition_name="UEFA Europa League",
                type="Serious Foul Play",
            ),
        ]
        save = types.SimpleNamespace(suspensions=lambda: _ScopedIterable(stream_rows))
        structured_bans, timed_out = mapper._extract_structured_suspensions(
            save,
            20,
            {101},
            player_names,
            comp_map,
        )
        self.assertFalse(timed_out)
        self.assertEqual(structured_bans, [direct_bans[0]])

    def test_step_4_4_contracts_and_suspensions(self) -> None:
        # 1. Fast Sync skip
        mapper._STATE["active_suspensions"] = [{"playerUid": 101}]
        res_fast = json.loads(mapper.step_4_4_contracts_and_suspensions(fast_sync=True))
        self.assertTrue(res_fast["skippedGlobal"])
        self.assertEqual(res_fast["suspensionsCount"], 1)

        # 2. Empty squad early return
        mapper._STATE["save"] = None
        mapper._STATE["squad_uids"] = set()
        res_empty = json.loads(mapper.step_4_4_contracts_and_suspensions(fast_sync=False))
        self.assertEqual(res_empty["contractsEnriched"], 0)

        # 3. Fast-decoded skip when players_fast_decoded=True and no suspensions_hint_uids
        mapper._STATE["save"] = types.SimpleNamespace()
        mapper._STATE["squad_uids"] = {101}
        mapper._STATE["players_out"] = [{"uid": 101, "name": "P1"}]
        mapper._STATE["players_fast_decoded"] = True
        mapper._STATE["suspensions_hint_uids"] = set()
        res_skip = json.loads(mapper.step_4_4_contracts_and_suspensions(fast_sync=False))
        self.assertEqual(res_skip["contractsEnriched"], 0)

        # 4. Full Sync backfill of missing contracts + suspensions enrichment
        mapper._STATE["players_fast_decoded"] = False
        mapper._STATE["club_uid"] = 20
        mapper._STATE["squad_uids"] = {101, 102}
        mapper._STATE["missing_contract_uids"] = {101}
        mapper._STATE["active_suspensions"] = []
        mapper._STATE["players_out"] = [
            {"uid": 101, "name": "P1", "onTrial": False},
            {"uid": 102, "name": "P2", "onTrial": False},
        ]
        contract_row = types.SimpleNamespace(
            player_uid=101,
            wage=25_000,
            release_clause=15_000_000,
            appearance_fee=1_500,
        )
        susp_row = types.SimpleNamespace(
            player_uid=102,
            matches_remaining=2,
            competition_name="Eredivisie",
            reason="Red Card",
        )
        mapper._STATE["save"] = types.SimpleNamespace(
            contracts=lambda: _ScopedIterable([contract_row], fail_primary_iter=True),
            suspensions=lambda: _ScopedIterable([susp_row], where_rows=[susp_row]),
        )
        res_full = json.loads(mapper.step_4_4_contracts_and_suspensions(fast_sync=False))
        self.assertEqual(res_full["contractsEnriched"], 1)
        self.assertEqual(res_full["suspensionsCount"], 1)
        self.assertIn("contractDetails", mapper._STATE["players_out"][0])
        self.assertEqual(mapper._STATE["players_out"][1]["suspensionsCount"], 1)
        self.assertTrue(any("contracts_primary_scan" in w for w in mapper._STATE["warnings"]))

    def test_step_players_served_only_bans_reset_count_and_preserve_full_sync_skip(self) -> None:
        served_only = types.SimpleNamespace(
            uid=42,
            name="Served Only",
            club_uid=20,
            suspensions=[
                types.SimpleNamespace(matches_remaining=0, is_served=True),
                types.SimpleNamespace(matches_remaining=2, is_served=True),
            ],
        )
        mixed_bans = types.SimpleNamespace(
            uid=43,
            name="Mixed Bans",
            club_uid=20,
            suspensions=[
                types.SimpleNamespace(matches_remaining=0, is_served=True),
                types.SimpleNamespace(matches_remaining=2, is_served=False, competition_name="Eredivisie"),
            ],
        )
        suspensions_called = False

        def _fail_suspensions() -> list[Any]:
            nonlocal suspensions_called
            suspensions_called = True
            return []

        mapper._STATE["club_uid"] = 20
        mapper._STATE["club_name"] = "Test FC"
        mapper._STATE["game_date"] = date(2027, 3, 15)
        mapper._STATE["save"] = types.SimpleNamespace(
            players=lambda: [served_only, mixed_bans],
            nations=lambda: [],
            teams=lambda: [],
            suspensions=_fail_suspensions,
        )

        with mock.patch.object(
            mapper, "_extract_club_players_fast", return_value=[served_only, mixed_bans]
        ):
            mapper.step_players()

        by_uid = {p["uid"]: p for p in mapper._STATE["players_out"]}
        self.assertEqual(by_uid[42]["activeSuspensions"], [])
        self.assertEqual(by_uid[42]["suspensionsCount"], 0)
        self.assertEqual(len(by_uid[43]["activeSuspensions"]), 1)
        self.assertEqual(by_uid[43]["suspensionsCount"], 1)
        self.assertEqual(mapper._STATE["suspensions_hint_uids"], set())

        # Full Sync must take the fast-path skip without invoking save.suspensions()
        mapper._STATE["players_fast_decoded"] = True
        res = json.loads(mapper.step_4_4_contracts_and_suspensions(fast_sync=False))
        self.assertFalse(suspensions_called)
        self.assertEqual(res["suspensionsCount"], 1)

    def test_step_players_unparsed_suspension_container_queues_hint_with_zero_count(self) -> None:
        opaque_player = types.SimpleNamespace(
            uid=77,
            name="Opaque Container",
            club_uid=20,
            suspensions=types.SimpleNamespace(matches_remaining=1),
        )
        suspensions_called = False

        def _scan_suspensions() -> list[Any]:
            nonlocal suspensions_called
            suspensions_called = True
            return [
                types.SimpleNamespace(
                    player_uid=77,
                    matches_remaining=1,
                    competition_name="Eredivisie",
                    reason="Yellow Cards",
                )
            ]

        mapper._STATE["club_uid"] = 20
        mapper._STATE["club_name"] = "Test FC"
        mapper._STATE["game_date"] = date(2027, 3, 15)
        mapper._STATE["save"] = types.SimpleNamespace(
            players=lambda: [opaque_player],
            nations=lambda: [],
            teams=lambda: [],
            contracts=lambda: [],
            suspensions=_scan_suspensions,
        )

        with mock.patch.object(mapper, "_extract_club_players_fast", return_value=[opaque_player]):
            mapper.step_players()

        rec = mapper._STATE["players_out"][0]
        self.assertEqual(rec["activeSuspensions"], [])
        self.assertEqual(rec["suspensionsCount"], 0)
        self.assertEqual(mapper._STATE["suspensions_hint_uids"], {77})

        # Unparsed container hint must force Full Sync to fall back to save.suspensions()
        mapper._STATE["players_fast_decoded"] = True
        res = json.loads(mapper.step_4_4_contracts_and_suspensions(fast_sync=False))
        self.assertTrue(suspensions_called)
        self.assertEqual(res["suspensionsCount"], 1)
        self.assertEqual(mapper._STATE["players_out"][0]["suspensionsCount"], 1)

    def test_compute_division_benchmarks_and_iter_division_players(self) -> None:
        # 1. Unsupported scope / empty clubs -> None
        self.assertIsNone(
            mapper._compute_division_benchmarks(types.SimpleNamespace(), 20, {21}, "Eredivisie", "managed_club_only")
        )
        self.assertIsNone(
            mapper._compute_division_benchmarks(types.SimpleNamespace(), None, set(), "Eredivisie", "club_and_division")
        )

        # 2. Fallback save.players() across all 4 position groups (GK/DEF/MID/FWD) with even & odd wages
        players = [
            # Other division club -> skipped
            types.SimpleNamespace(club_uid=999, natural_positions=["ST"], contract=types.SimpleNamespace(wage=99_000)),
            types.SimpleNamespace(
                club_uid=20,
                natural_positions=["GK"],
                attributes=types.SimpleNamespace(reflexes=15, handling=14, pace=9),
                contract=types.SimpleNamespace(wage=20_000),
            ),
            types.SimpleNamespace(
                club_uid=21,
                natural_positions=["DC"],
                attributes=types.SimpleNamespace(tackling=14, jumping_reach=15, pace=12),
                contract=types.SimpleNamespace(wage=10_000),
            ),
            types.SimpleNamespace(
                club_uid=21,
                natural_positions=[],
                position="DR",
                # Direct attributes on player (no .attributes object)
                attributes=None,
                tackling=16,
                jumping_reach=13,
                pace=14,
                contract=types.SimpleNamespace(wage=14_000),
            ),
            types.SimpleNamespace(
                club_uid=20,
                natural_positions=["MC"],
                attributes=types.SimpleNamespace(passing=15, stamina=16, decisions=14),
                contract=types.SimpleNamespace(wage=18_000),
            ),
            types.SimpleNamespace(
                club_uid=21,
                natural_positions=["STC"],
                attributes=types.SimpleNamespace(finishing=16, acceleration=15, pace=15),
                contract=types.SimpleNamespace(wage=22_000),
            ),
        ]
        save = types.SimpleNamespace(players=lambda: players)
        with mock.patch.object(mapper, "_fmsave_adapter", None):
            bench = mapper._compute_division_benchmarks(
                save, 20, {21}, "Eredivisie", "club_and_division"
            )
        assert bench is not None
        self.assertEqual(bench["competitionName"], "Eredivisie")
        self.assertEqual(bench["clubCount"], 2)
        self.assertEqual(bench["byPositionGroup"]["GK"]["sampleSize"], 1)
        self.assertEqual(bench["byPositionGroup"]["GK"]["medianWeeklyWage"], 20_000)
        self.assertEqual(bench["byPositionGroup"]["GK"]["medianAttributes"]["reflexes"], 15.0)
        self.assertEqual(bench["byPositionGroup"]["DEF"]["sampleSize"], 2)
        self.assertEqual(bench["byPositionGroup"]["DEF"]["medianWeeklyWage"], 12_000)
        self.assertEqual(bench["byPositionGroup"]["DEF"]["medianAttributes"]["tackling"], 15.0)
        self.assertEqual(bench["byPositionGroup"]["MID"]["medianAttributes"]["passing"], 15.0)
        self.assertEqual(bench["byPositionGroup"]["FWD"]["medianAttributes"]["finishing"], 16.0)

        # 3. Fast adapter path (_fmsave_adapter.iter_division_players_fast)
        fake_adapter = mock.MagicMock()
        fake_adapter.iter_division_players_fast.return_value = iter(players[:2])
        with mock.patch.object(mapper, "_fmsave_adapter", fake_adapter):
            bench_fast = mapper._compute_division_benchmarks(
                save, 20, {21}, "Eredivisie", "full_division"
            )
        assert bench_fast is not None
        self.assertEqual(bench_fast["byPositionGroup"]["GK"]["sampleSize"], 1)
        fake_adapter.iter_division_players_fast.assert_called_once()

        # 4. Exception records warning and returns None
        bad_save = types.SimpleNamespace(players=mock.Mock(side_effect=RuntimeError("bench boom")))
        with mock.patch.object(mapper, "_fmsave_adapter", None):
            res_err = mapper._compute_division_benchmarks(
                bad_save, 20, {21}, "Eredivisie", "full_league"
            )
        self.assertIsNone(res_err)
        self.assertTrue(any("division_benchmarks: RuntimeError" in w for w in mapper._STATE["warnings"]))

    def test_stage4_single_gamedb_borrow_scenarios_a_b_c_and_warm_agreed_deals(self) -> None:
        import contextlib
        import fm_fmsave_adapter as adapter

        def _make_instrumented_save(players_by_club: dict[int, list[Any]]):
            state_counts = {
                "cold_decompressions": 0,
                "active_borrows": 0,
                "clubs_calls": 0,
                "players_calls": 0,
                "iter_fast_calls": 0,
            }
            ctx_cache: dict[str, Any] = {}

            @contextlib.contextmanager
            def _section(name: str):
                if name == "game_db":
                    if state_counts["active_borrows"] == 0:
                        state_counts["cold_decompressions"] += 1
                    state_counts["active_borrows"] += 1
                    ctx_cache["player_records"] = object()
                    ctx_cache["name_pools"] = object()
                    try:
                        yield b"\x00" * 64
                    finally:
                        state_counts["active_borrows"] -= 1
                else:
                    yield b""

            fake_info = types.SimpleNamespace(
                game_date=date(2026, 11, 1),
                build="27.2.0",
                file_name="test.fm",
                section_schemas={"game_db": 4000},
            )
            fake_ctx = types.SimpleNamespace(
                info=fake_info,
                section=_section,
                _cache=ctx_cache,
            )

            def _clubs():
                state_counts["clubs_calls"] += 1
                return [
                    types.SimpleNamespace(uid=20, name="Club 20", reputation=6000),
                    types.SimpleNamespace(uid=21, name="Club 21", reputation=5800),
                    types.SimpleNamespace(uid=22, name="Club 22", reputation=5500),
                ]

            def _players():
                state_counts["players_calls"] += 1
                return [p for plist in players_by_club.values() for p in plist]

            def _injuries():
                with fake_ctx.section("game_db"):
                    return [
                        types.SimpleNamespace(
                            player_uid=2101,
                            club_uid=21,
                            player_name="Opp Striker",
                            type_name="Hamstring",
                            date=date(2026, 11, 20),
                        )
                    ]

            def _suspensions():
                with fake_ctx.section("game_db"):
                    return []

            fake_save = types.SimpleNamespace(
                info=fake_info,
                _context=fake_ctx,
                clubs=_clubs,
                players=_players,
                injuries=_injuries,
                suspensions=_suspensions,
            )

            def _fake_iter_fast(save_arg, target_clubs, **_kw):
                state_counts["iter_fast_calls"] += 1
                with save_arg._context.section("game_db"):
                    out = []
                    for c_uid in target_clubs:
                        out.extend(players_by_club.get(c_uid, []))
                    return out

            return fake_save, state_counts, ctx_cache, _fake_iter_fast

        players_by_club = {
            20: [
                types.SimpleNamespace(
                    uid=2001,
                    club_uid=20,
                    name="Home Mid",
                    natural_positions=["MC"],
                    attributes=types.SimpleNamespace(passing=15, stamina=15, decisions=14),
                    contract=types.SimpleNamespace(wage=10_000),
                )
            ],
            21: [
                types.SimpleNamespace(
                    uid=2101,
                    club_uid=21,
                    name="Opp Striker",
                    natural_positions=["STC"],
                    attributes=types.SimpleNamespace(
                        pace=15, acceleration=15, stamina=14, finishing=16, passing=12, tackling=7, decisions=13
                    ),
                    contract=types.SimpleNamespace(wage=12_000),
                )
            ],
        }
        compact_rec_20 = adapter.COMPACT_BENCHMARK_RECORD_STRUCT.pack(
            2, 10_000, 14, 14, 15, 15, 12, 11, 14, 12, 5, 5
        )
        compact_rec_21 = adapter.COMPACT_BENCHMARK_RECORD_STRUCT.pack(
            3, 12_000, 15, 15, 14, 12, 16, 7, 13, 12, 5, 5
        )
        fake_row_20 = types.SimpleNamespace(
            club_uid=20, club_name="Club 20", team_slot=0, team_id=200,
            position=1, played=10, won=7, drawn=2, lost=1,
            goals_for=20, goals_against=8, goal_difference=12, points=23,
        )
        fake_row_21 = types.SimpleNamespace(
            club_uid=21, club_name="Club 21", team_slot=0, team_id=210,
            position=2, played=10, won=6, drawn=2, lost=2,
            goals_for=18, goals_against=10, goal_difference=8, points=20,
        )
        fake_lt = types.SimpleNamespace(
            competition_id=50,
            competition_name="Eredivisie",
            club_count=2,
            rows=[fake_row_20, fake_row_21],
        )

        # Warm Step 3.3 pre-extracts agreed deals while game_db_cm is active
        warm_save, warm_counts, _warm_cache, _ = _make_instrumented_save(players_by_club)
        mapper.step_close()
        warm_deal = [{"playerName": "Incoming Star", "fromClub": "Ajax", "dealType": "transfer"}]
        mapper._STATE.update(
            {
                "save": warm_save,
                "game_db_cm": contextlib.nullcontext(),
                "club_uid": 20,
                "club_division_id": None,
                "game_date": date(2026, 11, 1),
                "fast_sync": False,
                "import_scope": "club_and_division",
                "club_meta_by_uid": {
                    20: {"name": "Club 20", "reputation": 6000},
                    21: {"name": "Club 21", "reputation": 5800},
                },
            }
        )
        with (
            mock.patch.object(mapper, "_extract_compact_club_benchmarks_fast", return_value={20: bytearray(compact_rec_20), 21: bytearray(compact_rec_21)}),
            mock.patch.object(mapper, "_extract_open_manager_vacancies", return_value=[]),
            mock.patch.object(mapper, "_extract_squad_planner", return_value=[]),
            mock.patch.object(mapper, "_extract_typed_team_training", return_value={}),
            mock.patch.object(mapper, "_extract_club_scoped_capped", return_value=[]),
            mock.patch.object(adapter, "extract_agreed_incoming_deals_fast", return_value=warm_deal) as mock_warm_deals,
        ):
            mapper.step_3_3_secondary_ops(fast_sync=False)
        self.assertTrue(mapper._STATE["defer_division_benchmarks"])
        self.assertTrue(mapper._STATE["agreed_deals_extracted"])
        self.assertEqual(mapper._STATE["agreed_deals"], warm_deal)
        mock_warm_deals.assert_called_once()

        # Scenario A: deferred compact benchmarks + upcoming fixture -> 1 cold game_db borrow,
        # 1 combined iter_division_players_fast call, 0 save.clubs(), 0 save.players(), 0 leaked cache keys.
        save_a, counts_a, cache_a, iter_fast_a = _make_instrumented_save(players_by_club)
        mapper._STATE.update(
            {
                "save": save_a,
                "game_db_cm": None,
                "club_uid": 20,
                "club_name": "Club 20",
                "club_division_id": 50,
                "game_date": date(2026, 11, 1),
                "fast_sync": False,
                "import_scope": "club_and_division",
                "defer_division_benchmarks": True,
                "compact_club_benchmarks": {
                    20: bytearray(compact_rec_20),
                    21: bytearray(compact_rec_21),
                },
                "agreed_deals_extracted": True,
                "agreed_deals": warm_deal,
                "club_meta_by_uid": {
                    20: {"name": "Club 20", "reputation": 6000},
                    21: {"name": "Club 21", "reputation": 5800},
                },
                "competition_rules": {},
                "comp_name_by_id": {50: "Eredivisie"},
                "played_matches": [],
                "upcoming_fixtures": [{"opponentClubUid": 21, "opponent": "Club 21"}],
            }
        )
        with (
            mock.patch.object(mapper, "_extract_club_league_table_and_rules_fast", return_value=(fake_lt, fake_row_20, {})),
            mock.patch.object(adapter, "iter_division_players_fast", side_effect=iter_fast_a),
            mock.patch.object(adapter, "extract_agreed_incoming_deals_fast", side_effect=AssertionError("agreed deals should not rerun in Stage 4")),
        ):
            mapper.step_league_table()

        self.assertEqual(counts_a["cold_decompressions"], 1)
        self.assertEqual(counts_a["iter_fast_calls"], 1)
        self.assertEqual(counts_a["clubs_calls"], 0)
        self.assertEqual(counts_a["players_calls"], 0)
        self.assertNotIn("player_records", cache_a)
        self.assertNotIn("name_pools", cache_a)
        self.assertIsNotNone(mapper._STATE["division_benchmarks"])
        self.assertIsNotNone(mapper._STATE["next_opponent_scout"])
        self.assertEqual(mapper._STATE["agreed_deals"], warm_deal)
        self.assertEqual(len(mapper._STATE["next_opponent_scout"]["absences"]), 1)

        # Scenario B: deferred compact benchmarks + empty upcoming_fixtures -> <= 1 decompression, 0 leaked keys.
        save_b, counts_b, cache_b, iter_fast_b = _make_instrumented_save(players_by_club)
        mapper._STATE.update(
            {
                "save": save_b,
                "defer_division_benchmarks": True,
                "compact_club_benchmarks": {
                    20: bytearray(compact_rec_20),
                    21: bytearray(compact_rec_21),
                },
                "agreed_deals_extracted": True,
                "upcoming_fixtures": [],
            }
        )
        with (
            mock.patch.object(mapper, "_extract_club_league_table_and_rules_fast", return_value=(fake_lt, fake_row_20, {})),
            mock.patch.object(adapter, "iter_division_players_fast", side_effect=iter_fast_b),
        ):
            mapper.step_league_table()

        self.assertLessEqual(counts_b["cold_decompressions"], 1)
        self.assertEqual(counts_b["clubs_calls"], 0)
        self.assertEqual(counts_b["players_calls"], 0)
        self.assertNotIn("player_records", cache_b)
        self.assertNotIn("name_pools", cache_b)
        self.assertIsNone(mapper._STATE["next_opponent_scout"])

        # Scenario C: no deferred benchmarks + upcoming fixture -> 1 shared game_db decompression, 0 leaked keys.
        save_c, counts_c, cache_c, iter_fast_c = _make_instrumented_save(players_by_club)
        mapper._STATE.update(
            {
                "save": save_c,
                "defer_division_benchmarks": False,
                "compact_club_benchmarks": None,
                "upcoming_fixtures": [{"opponentClubUid": 21, "opponent": "Club 21"}],
            }
        )
        with (
            mock.patch.object(mapper, "_extract_club_league_table_and_rules_fast", return_value=(fake_lt, fake_row_20, {})),
            mock.patch.object(adapter, "iter_division_players_fast", side_effect=iter_fast_c),
        ):
            mapper.step_league_table()

        self.assertEqual(counts_c["cold_decompressions"], 1)
        self.assertEqual(counts_c["iter_fast_calls"], 1)
        self.assertNotIn("player_records", cache_c)
        self.assertNotIn("name_pools", cache_c)
        self.assertIsNotNone(mapper._STATE["next_opponent_scout"])

        # Fast Sync: 0 game_db decompressions in Stage 4
        save_fast, counts_fast, _cache_fast, _ = _make_instrumented_save(players_by_club)
        mapper._STATE.update(
            {
                "save": save_fast,
                "fast_sync": True,
                "defer_division_benchmarks": True,
                "upcoming_fixtures": [{"opponentClubUid": 21, "opponent": "Club 21"}],
            }
        )
        with mock.patch.object(mapper, "_extract_club_league_table_and_rules_fast", return_value=(fake_lt, fake_row_20, {})):
            mapper.step_league_table()
        self.assertEqual(counts_fast["cold_decompressions"], 0)


if __name__ == "__main__":
    unittest.main()
