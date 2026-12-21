"""Tests for R523: verified open first-team manager vacancies & bounded staff market scan."""

from __future__ import annotations

import datetime
import importlib.util
from pathlib import Path
from types import SimpleNamespace
import unittest

REPO_ROOT = Path(__file__).resolve().parents[2]
PUBLIC_DIR = REPO_ROOT / "public"


def _load_module(name: str, filename: str):
    spec = importlib.util.spec_from_file_location(name, PUBLIC_DIR / filename)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


MAPPER = _load_module("fm_save_mapper_r523", "fm-save-mapper.py")
ADAPTER = _load_module("fm_fmsave_adapter_r523", "fm_fmsave_adapter.py")

PROHIBITED_KEYS = {"ca", "pa", "current_ability", "potential_ability"}


def _assert_no_ca_pa(obj) -> None:
    if isinstance(obj, dict):
        for k, v in obj.items():
            assert str(k).lower() not in PROHIBITED_KEYS, f"Prohibited key leaked: {k}"
            _assert_no_ca_pa(v)
    elif isinstance(obj, list):
        for item in obj:
            _assert_no_ca_pa(item)


class TestJobMarketAndStaffMarket(unittest.TestCase):
    def setUp(self) -> None:
        MAPPER.step_close()
        MAPPER._STATE["club_reputation"] = 7530
        MAPPER._STATE["club_uid"] = 100
        MAPPER._STATE["game_date"] = datetime.date(2027, 3, 15)

    def test_open_manager_vacancies_filters_filled_managed_non_manager_and_joins_data(self) -> None:
        vacancies = [
            # Managed club -> must be excluded
            SimpleNamespace(
                club_uid=100,
                club_name="My Club",
                team_slot=0,
                advertised_date=datetime.date(2027, 3, 10),
                competition_name="Premier League",
                league_position=6,
                unknown={"role": 16},
            ),
            # Filled club -> club 200 already has a first-team manager in save.staff()
            SimpleNamespace(
                club_uid=200,
                club_name="Filled FC",
                team_slot=0,
                advertised_date=datetime.date(2027, 3, 12),
                competition_name="Premier League",
                league_position=5,
                unknown={"role": 16},
            ),
            # Non-manager role -> must be excluded
            SimpleNamespace(
                club_uid=300,
                club_name="Assistant Only FC",
                team_slot=0,
                advertised_date=datetime.date(2027, 3, 12),
                competition_name="La Liga",
                league_position=9,
                unknown={"role": 20},
            ),
            # Reserve team manager -> team_slot != 0 -> must be excluded
            SimpleNamespace(
                club_uid=301,
                club_name="Reserve Only FC",
                team_slot=1,
                advertised_date=datetime.date(2027, 3, 12),
                competition_name="La Liga",
                league_position=9,
                unknown={"role": 16},
            ),
            # Duplicate club 400: older advertised_date should be replaced by newer one
            SimpleNamespace(
                club_uid=400,
                club_name="Aston Villa",
                team_slot=0,
                advertised_date=datetime.date(2027, 3, 1),
                competition_name="Premier League",
                league_position=10,
                unknown={"role": 16},
            ),
            SimpleNamespace(
                club_uid=400,
                club_name="Aston Villa",
                team_slot=0,
                advertised_date=datetime.date(2027, 3, 12),
                competition_name="Premier League",
                league_position=8,
                unknown="{'role': 16}",
            ),
            # Stretch club (delta >= 700)
            SimpleNamespace(
                club_uid=401,
                club_name="Real Sociedad",
                team_slot=0,
                advertised_date=datetime.date(2027, 3, 13),
                competition_name="La Liga",
                league_position=7,
                role_code=16,
            ),
            # Realistic club (delta -20)
            SimpleNamespace(
                club_uid=402,
                club_name="PSV Eindhoven",
                team_slot=0,
                advertised_date=datetime.date(2027, 3, 8),
                competition_name="Eredivisie",
                league_position=2,
                role="Manager",
            ),
            # Rebuilding club (delta < -500)
            SimpleNamespace(
                club_uid=403,
                club_name="Rebuild United",
                team_slot=0,
                advertised_date=datetime.date(2027, 3, 5),
                competition_name="Championship",
                league_position=19,
                role=16,
            ),
        ]
        staff = [
            # Club 200 already employs a first-team manager -> excludes club 200
            SimpleNamespace(club_uid=200, team_slot=0, role="Manager", role_code=16),
            # Club 400 only has an Assistant Manager -> still open!
            SimpleNamespace(club_uid=400, team_slot=0, role="Assistant Manager", role_code=20),
            # Club 401 only has a Reserve Manager (team_slot=1) -> first team still open!
            SimpleNamespace(club_uid=401, team_slot=1, role="Manager", role_code=16),
        ]
        clubs = [
            SimpleNamespace(uid=400, reputation=8150),
            SimpleNamespace(uid=401, reputation=8240),
            SimpleNamespace(uid=402, reputation=7510),
            SimpleNamespace(uid=403, reputation=6800),
        ]
        finances = [
            SimpleNamespace(
                club_uid=400,
                balance=64_200_000,
                transfer_budget_remaining=35_000_000,
                wage_budget_weekly=2_400_000,
            ),
            SimpleNamespace(
                club_uid=401,
                balance=48_500_000,
                transfer_budget_remaining=22_000_000,
                wage_budget_weekly=1_800_000,
            ),
        ]
        players = [
            SimpleNamespace(
                club_uid=400,
                ca=160,
                pa=175,
                attributes=SimpleNamespace(pace=15, passing=14, tackling=13, stamina=15, decisions=14),
            ),
            SimpleNamespace(
                club_uid=401,
                ca=165,
                pa=180,
                attributes=SimpleNamespace(pace=16, passing=15, tackling=14, stamina=15, decisions=15),
            ),
        ]
        fake_save = SimpleNamespace(
            job_vacancies=lambda: vacancies,
            staff=lambda: staff,
            clubs=lambda: clubs,
            finances=lambda: finances,
            players=lambda: players,
        )

        results = MAPPER._extract_open_manager_vacancies(fake_save, club_uid=100)
        _assert_no_ca_pa(results)

        # Sorted by clubReputation desc: Real Sociedad (8240), Aston Villa (8150), PSV (7510), Rebuild (6800)
        self.assertEqual(
            [r["club"] for r in results],
            ["Real Sociedad", "Aston Villa", "PSV Eindhoven", "Rebuild United"],
        )

        sociedad = results[0]
        self.assertEqual(sociedad["clubReputation"], 8240)
        self.assertEqual(sociedad["reputationDelta"], 710)
        self.assertTrue(sociedad["isStepUp"])
        self.assertEqual(sociedad["realismTier"], "Stretch")
        self.assertEqual(sociedad["visibleSquadStrength"], 15.0)
        self.assertTrue(sociedad["verifiedOpenManager"])

        villa = results[1]
        self.assertEqual(villa["advertisedDate"], "2027-03-12")
        self.assertEqual(villa["leaguePosition"], 8)
        self.assertEqual(villa["reputationDelta"], 620)
        self.assertEqual(villa["realismTier"], "Step-Up")
        self.assertEqual(villa["balance"], 64_200_000)
        self.assertEqual(villa["transferBudget"], 35_000_000)
        self.assertEqual(villa["wageBudgetWeekly"], 2_400_000)
        self.assertEqual(villa["visibleSquadStrength"], 14.2)

        psv = results[2]
        self.assertEqual(psv["reputationDelta"], -20)
        self.assertFalse(psv["isStepUp"])
        self.assertEqual(psv["realismTier"], "Realistic")

        rebuild = results[3]
        self.assertEqual(rebuild["realismTier"], "Rebuilding")

    def test_staff_market_scan_filters_free_agents_and_expiring_caps_cohorts_and_scrubs_ca_pa(self) -> None:
        job_ratings_sample = SimpleNamespace(
            fitness_coach=15,
            goalkeeping_coach=4,
            set_piece_coach=18,
            loan_manager=8,
            physio=2,
            sports_scientist=5,
            director_of_football=6,
            technical_director=7,
            manager=12,
            assistant_manager=14,
            coach=20,
            head_of_youth_development=11,
            scout=5,
            chief_data_analyst=4,
        )
        candidates = [
            # Own club -> excluded
            SimpleNamespace(
                uid=1,
                club_uid=100,
                name="Own Coach",
                role="Coach",
                age=40,
                contract=SimpleNamespace(wage=500, end=datetime.date(2027, 5, 1)),
                attributes=SimpleNamespace(attacking=18, defending=18, determination=18, motivating=18, authority=18),
            ),
            # Board member -> excluded
            SimpleNamespace(
                uid=2,
                club_uid=None,
                name="Free Chair",
                role="Chairperson",
                age=55,
                attributes=SimpleNamespace(negotiating=18),
            ),
            # External club expiring in 10 months (> 6m) -> excluded
            SimpleNamespace(
                uid=3,
                club_uid=500,
                club_name="Long Deal FC",
                name="Long Contract Coach",
                role="Coach",
                age=38,
                contract=SimpleNamespace(wage=1200, end=datetime.date(2028, 1, 15)),
                attributes=SimpleNamespace(attacking=18, defending=17),
            ),
            # Free agent Set Piece Coach with raw ca/pa -> included & scrubbed
            SimpleNamespace(
                uid=10,
                club_uid=None,
                name="Marco Setpiece",
                role="Set Piece Coach",
                age=41,
                ca=170,
                pa=180,
                job_ratings=job_ratings_sample,
                attributes=SimpleNamespace(
                    set_pieces=19,
                    attacking=15,
                    defending=16,
                    tactical=16,
                    technical=15,
                    determination=17,
                    authority=16,
                    motivating=17,
                ),
            ),
            # External expiring <= 6m Scout -> included
            SimpleNamespace(
                uid=11,
                club_uid=501,
                club_name="Club Brugge",
                name="Elena Scout",
                role="Scout",
                age=36,
                contract=SimpleNamespace(wage=900, end=datetime.date(2027, 6, 30)),
                job_ratings=job_ratings_sample,
                attributes=SimpleNamespace(
                    judging_player_ability=18,
                    judging_player_potential=19,
                    adaptability=16,
                    determination=15,
                ),
            ),
            # Free agent Physio -> included in medical cohort
            SimpleNamespace(
                uid=12,
                club_uid=0,
                name="Dr. Hans Med",
                role="Physio",
                age=44,
                attributes=SimpleNamespace(physiotherapy=19, sports_science=16, determination=15),
            ),
        ]
        fake_save = SimpleNamespace(
            staff_market_candidates=lambda: candidates,
            nations=lambda: [],
        )

        results = MAPPER._extract_staff_market_scan(
            fake_save,
            club_uid=100,
            game_date=datetime.date(2027, 3, 15),
            time_budget_s=5.0,
            max_targets=6,
        )
        _assert_no_ca_pa(results)

        names = {r["name"] for r in results}
        self.assertEqual(names, {"Marco Setpiece", "Elena Scout", "Dr. Hans Med"})

        marco = next(r for r in results if r["name"] == "Marco Setpiece")
        self.assertEqual(marco["availability"], "free_agent")
        self.assertEqual(marco["club"], "Free Agent")
        self.assertIsNone(marco["wagePw"])
        self.assertEqual(marco["marketCohort"], "coaching")
        self.assertEqual(marco["jobRatings"]["set_piece_coach"], 18)
        self.assertEqual(marco["jobRatings"]["coach"], 20)

        elena = next(r for r in results if r["name"] == "Elena Scout")
        self.assertEqual(elena["availability"], "expiring")
        self.assertEqual(elena["club"], "Club Brugge")
        self.assertEqual(elena["wagePw"], 900)
        self.assertEqual(elena["marketCohort"], "scouting")
        self.assertLessEqual(elena["contractExpiryMonths"], 6)

        hans = next(r for r in results if r["name"] == "Dr. Hans Med")
        self.assertEqual(hans["marketCohort"], "medical")

    def test_fast_sync_skips_job_vacancies_and_staff_market(self) -> None:
        MAPPER._STATE["save"] = SimpleNamespace(
            job_vacancies=lambda: [SimpleNamespace(club_uid=400, team_slot=0, role_code=16)],
            staff_market_candidates=lambda: [SimpleNamespace(uid=99, club_uid=None, name="Free Coach")],
            shortlist=lambda: [],
        )
        MAPPER.step_3_3_secondary_ops(fast_sync=True)
        MAPPER.step_3_4_market_scan_and_release_gamedb(fast_sync=True)
        self.assertEqual(MAPPER._STATE["job_vacancies"], [])
        self.assertEqual(MAPPER._STATE["staff_market"], [])

    def test_select_bounded_staff_market_cohorts_respects_cap(self) -> None:
        by_cohort = {
            "coaching": [{"uid": i, "name": f"C{i}", "availability": "free_agent", "attributes": {"attacking": 16}} for i in range(1, 20)],
            "scouting": [{"uid": 100 + i, "name": f"S{i}", "availability": "free_agent", "attributes": {"judging_player_ability": 16}} for i in range(1, 15)],
            "medical": [{"uid": 200 + i, "name": f"M{i}", "availability": "free_agent", "attributes": {"physiotherapy": 16}} for i in range(1, 10)],
        }
        selected = ADAPTER.select_bounded_staff_market_cohorts(by_cohort, max_targets=10)
        self.assertEqual(len(selected), 10)
        # 50% coaching (5), 30% scouting (3), 20% medical (2)
        self.assertEqual(sum(1 for x in selected if x["name"].startswith("C")), 5)
        self.assertEqual(sum(1 for x in selected if x["name"].startswith("S")), 3)
        self.assertEqual(sum(1 for x in selected if x["name"].startswith("M")), 2)

    def test_vacancy_role_code_and_open_vacancies_support_frozen_mapping_and_real_fmsave_job_vacancy(self) -> None:
        from collections.abc import Mapping

        class _ReadOnlyMap(Mapping):
            def __init__(self, data: dict[str, int]) -> None:
                self._data = dict(data)

            def __getitem__(self, key: str) -> int:
                return self._data[key]

            def __iter__(self):
                return iter(self._data)

            def __len__(self) -> int:
                return len(self._data)

        # Generic Mapping (non-dict) must always work even without fmsave
        generic_vac = SimpleNamespace(
            club_uid=410,
            club_name="Mapping United",
            team_slot=0,
            advertised_date=datetime.date(2027, 3, 14),
            competition_name="Premier League",
            league_position=7,
            unknown=_ReadOnlyMap({"role": 16}),
        )
        self.assertEqual(MAPPER._extract_vacancy_role_code(generic_vac), 16)
        self.assertTrue(ADAPTER.is_mapping(_ReadOnlyMap({"role": 16})))
        self.assertEqual(ADAPTER.mapping_get(_ReadOnlyMap({"role": 16}), "role"), 16)

        vacancies: list[object] = [generic_vac]
        try:
            from fmsave._frozen import FrozenMapping
            from fmsave.models.jobs import JobVacancy

            real_vac = JobVacancy(
                team_id=7001,
                club_uid=411,
                club_name="Real Frozen FC",
                team_slot=0,
                advertised_date=datetime.date(2027, 3, 15),
                competition_id=10,
                competition_name="La Liga",
                league_position=5,
                unknown=FrozenMapping({"role": 16}),
            )
            non_mgr_vac = JobVacancy(
                team_id=7002,
                club_uid=412,
                club_name="Assistant Frozen FC",
                team_slot=0,
                advertised_date=datetime.date(2027, 3, 15),
                competition_id=10,
                competition_name="La Liga",
                league_position=6,
                unknown=FrozenMapping({"role": 20}),
            )
            self.assertNotIsInstance(real_vac.unknown, dict)
            self.assertEqual(MAPPER._extract_vacancy_role_code(real_vac), 16)
            self.assertEqual(MAPPER._extract_vacancy_role_code(non_mgr_vac), 20)
            vacancies.extend([real_vac, non_mgr_vac])
            has_real_fmsave = True
        except ImportError:
            has_real_fmsave = False

        fake_save = SimpleNamespace(
            job_vacancies=lambda: vacancies,
            staff=lambda: [],
            clubs=lambda: [
                SimpleNamespace(uid=410, reputation=7900),
                SimpleNamespace(uid=411, reputation=8300),
            ],
            finances=lambda: [],
            players=lambda: [],
        )
        results = MAPPER._extract_open_manager_vacancies(fake_save, club_uid=100)
        _assert_no_ca_pa(results)

        clubs_found = [r["club"] for r in results]
        self.assertIn("Mapping United", clubs_found)
        if has_real_fmsave:
            self.assertEqual(clubs_found, ["Real Frozen FC", "Mapping United"])
            self.assertNotIn("Assistant Frozen FC", clubs_found)

    def test_staff_market_scan_uses_staff_candidates_and_normalizes_fmsave_employment_and_appointments(self) -> None:
        staff_fallback_called = False

        def _legacy_staff():
            nonlocal staff_fallback_called
            staff_fallback_called = True
            return []

        try:
            import fmsave
            from fmsave.models.common import CodedValue
            from fmsave.models.players import Ability
            from fmsave.models.staff import (
                StaffAppointment,
                StaffAttributes,
                StaffCandidate,
                StaffEmployment,
                StaffJobRatings,
            )

            scout_job = CodedValue(label=fmsave.StaffJob.SCOUT, raw=int(fmsave.StaffJob.SCOUT.value))
            coach_job = CodedValue(label=fmsave.StaffJob.COACH, raw=int(fmsave.StaffJob.COACH.value))

            free_agent_physio = StaffCandidate(
                uid=801,
                unique_id=801,
                is_human_manager=False,
                name="Dr. Free Agent",
                first_name="Free",
                last_name="Agent",
                common_name=None,
                full_name="Dr. Free Agent",
                legal_name=None,
                birth_date=datetime.date(1982, 4, 10),
                age=None,
                nation_id=None,
                ability=Ability(current=160, potential=175, potential_range_code=None),
                personality=None,
                attributes=StaffAttributes(adaptability=14, physiotherapy=18, sports_science=16, determination=15),
                preferences=None,
                employment=StaffEmployment.FREE_AGENT,
                appointments=(),
                job_ratings=StaffJobRatings(
                    fitness_coach=4,
                    goalkeeping_coach=1,
                    set_piece_coach=2,
                    loan_manager=3,
                    physio=19,
                    sports_scientist=15,
                ),
                scouting_knowledge=None,
            )
            expiring_scout = StaffCandidate(
                uid=802,
                unique_id=802,
                is_human_manager=False,
                name="Expiring Scout",
                first_name="Expiring",
                last_name="Scout",
                common_name=None,
                full_name="Expiring Scout",
                legal_name=None,
                birth_date=datetime.date(1988, 6, 1),
                age=38,
                nation_id=None,
                ability=Ability(current=150, potential=165, potential_range_code=None),
                personality=None,
                attributes=StaffAttributes(
                    adaptability=15,
                    judging_player_ability=18,
                    judging_player_potential=17,
                    determination=16,
                ),
                preferences=None,
                employment=StaffEmployment.EMPLOYED,
                appointments=(
                    StaffAppointment(
                        club_uid=555,
                        club_name="Ajax",
                        team_id=5550,
                        team_slot=0,
                        job=scout_job,
                        has_contract=True,
                        wage=1350,
                        contract_start=datetime.date(2024, 7, 1),
                        contract_end=datetime.date(2027, 6, 30),
                    ),
                ),
                job_ratings=None,
                scouting_knowledge=None,
            )
            own_club_coach = StaffCandidate(
                uid=803,
                unique_id=803,
                is_human_manager=False,
                name="Own Club Coach",
                first_name="Own",
                last_name="Coach",
                common_name=None,
                full_name="Own Club Coach",
                legal_name=None,
                birth_date=datetime.date(1985, 1, 1),
                age=42,
                nation_id=None,
                ability=None,
                personality=None,
                attributes=StaffAttributes(adaptability=14, attacking=18, defending=17),
                preferences=None,
                employment=StaffEmployment.EMPLOYED,
                appointments=(
                    StaffAppointment(
                        club_uid=100,
                        club_name="My Club",
                        team_id=1000,
                        team_slot=0,
                        job=coach_job,
                        has_contract=True,
                        wage=2000,
                        contract_start=datetime.date(2024, 7, 1),
                        contract_end=datetime.date(2027, 5, 31),
                    ),
                ),
                job_ratings=None,
                scouting_knowledge=None,
            )
            long_contract_coach = StaffCandidate(
                uid=804,
                unique_id=804,
                is_human_manager=False,
                name="Long Deal Coach",
                first_name="Long",
                last_name="Coach",
                common_name=None,
                full_name="Long Deal Coach",
                legal_name=None,
                birth_date=datetime.date(1985, 1, 1),
                age=42,
                nation_id=None,
                ability=None,
                personality=None,
                attributes=StaffAttributes(adaptability=14, attacking=18, defending=17),
                preferences=None,
                employment=StaffEmployment.EMPLOYED,
                appointments=(
                    StaffAppointment(
                        club_uid=556,
                        club_name="Feyenoord",
                        team_id=5560,
                        team_slot=0,
                        job=coach_job,
                        has_contract=True,
                        wage=2200,
                        contract_start=datetime.date(2025, 7, 1),
                        contract_end=datetime.date(2029, 6, 30),
                    ),
                ),
                job_ratings=None,
                scouting_knowledge=None,
            )
            candidates = [free_agent_physio, expiring_scout, own_club_coach, long_contract_coach]
        except ImportError:
            candidates = [
                SimpleNamespace(
                    uid=801,
                    name="Dr. Free Agent",
                    birth_date=datetime.date(1982, 4, 10),
                    age=None,
                    employment="free_agent",
                    appointments=(),
                    job_ratings=SimpleNamespace(physio=19, sports_scientist=15),
                    attributes=SimpleNamespace(physiotherapy=18, sports_science=16, determination=15),
                    ca=160,
                    pa=175,
                ),
                SimpleNamespace(
                    uid=802,
                    name="Expiring Scout",
                    age=38,
                    employment="employed",
                    appointments=(
                        SimpleNamespace(
                            club_uid=555,
                            club_name="Ajax",
                            team_slot=0,
                            job=SimpleNamespace(label="Scout"),
                            has_contract=True,
                            wage=1350,
                            contract_end=datetime.date(2027, 6, 30),
                        ),
                    ),
                    attributes=SimpleNamespace(judging_player_ability=18, judging_player_potential=17),
                ),
                SimpleNamespace(
                    uid=803,
                    name="Own Club Coach",
                    age=42,
                    employment="employed",
                    appointments=(
                        SimpleNamespace(
                            club_uid=100,
                            club_name="My Club",
                            team_slot=0,
                            job=SimpleNamespace(label="Coach"),
                            has_contract=True,
                            wage=2000,
                            contract_end=datetime.date(2027, 5, 31),
                        ),
                    ),
                    attributes=SimpleNamespace(attacking=18, defending=17),
                ),
            ]

        fake_save = SimpleNamespace(
            staff_candidates=lambda: candidates,
            staff=_legacy_staff,
            nations=lambda: [],
        )
        results = MAPPER._extract_staff_market_scan(
            fake_save,
            club_uid=100,
            game_date=datetime.date(2027, 3, 15),
            time_budget_s=5.0,
            max_targets=10,
        )
        _assert_no_ca_pa(results)
        self.assertFalse(staff_fallback_called, "save.staff() must not be called when save.staff_candidates() exists")

        by_name = {r["name"]: r for r in results}
        self.assertEqual(set(by_name.keys()), {"Dr. Free Agent", "Expiring Scout"})

        physio = by_name["Dr. Free Agent"]
        self.assertEqual(physio["availability"], "free_agent")
        self.assertEqual(physio["club"], "Free Agent")
        self.assertEqual(physio["role"], "Physio")
        self.assertEqual(physio["age"], 44)
        self.assertEqual(physio["marketCohort"], "medical")
        self.assertIsNone(physio["wagePw"])

        scout = by_name["Expiring Scout"]
        self.assertEqual(scout["availability"], "expiring")
        self.assertEqual(scout["club"], "Ajax")
        self.assertEqual(scout["wagePw"], 1350)
        self.assertEqual(scout["expires"], "30/06/2027")
        self.assertEqual(scout["marketCohort"], "scouting")
        self.assertLessEqual(scout["contractExpiryMonths"], 6)

    def test_unknown_employment_not_free_agent_and_skipped_in_staff_market(self) -> None:
        try:
            from fmsave.models import StaffEmployment

            unknown_token = StaffEmployment.UNKNOWN
            free_token = StaffEmployment.FREE_AGENT
        except ImportError:
            unknown_token = "unknown"
            free_token = "free_agent"

        human_unknown = SimpleNamespace(
            uid=901,
            name="Alex Manager",
            age=39,
            employment=unknown_token,
            is_human_manager=True,
            appointments=(),
            job_ratings=SimpleNamespace(manager=18, coach=15),
            attributes=SimpleNamespace(attacking=17, tactical=16, determination=15),
        )
        unconfirmed_staff = SimpleNamespace(
            uid=902,
            name="Unconfirmed Coach",
            age=41,
            employment="unknown",
            appointments=(),
            job_ratings=SimpleNamespace(coach=17),
            attributes=SimpleNamespace(attacking=16, defending=15),
        )
        real_free_agent = SimpleNamespace(
            uid=903,
            name="Verified Free Coach",
            age=45,
            employment=free_token,
            appointments=(),
            job_ratings=SimpleNamespace(coach=18),
            attributes=SimpleNamespace(attacking=18, defending=17),
        )
        legacy_unattached = SimpleNamespace(
            uid=904,
            name="Legacy Free Scout",
            age=40,
            club_uid=None,
            role="Scout",
            attributes=SimpleNamespace(judging_player_ability=17, judging_player_potential=17),
        )

        # normalize_staff_candidate must never mark employment=="unknown" as free_agent
        norm_human = ADAPTER.normalize_staff_candidate(human_unknown)
        self.assertEqual(norm_human["employment"], "unknown")
        self.assertFalse(norm_human["is_free_agent"])

        norm_unconfirmed = ADAPTER.normalize_staff_candidate(unconfirmed_staff)
        self.assertEqual(norm_unconfirmed["employment"], "unknown")
        self.assertFalse(norm_unconfirmed["is_free_agent"])

        # Legacy mock without employment still falls back to resolved_cuid
        norm_legacy = ADAPTER.normalize_staff_candidate(legacy_unattached)
        self.assertEqual(norm_legacy["employment"], "free_agent")
        self.assertTrue(norm_legacy["is_free_agent"])

        # extract_staff_market_scan_fast must skip unknown-employment staff completely
        fake_save = SimpleNamespace(
            staff_candidates=lambda: [human_unknown, unconfirmed_staff, real_free_agent, legacy_unattached],
            nations=lambda: [],
        )
        results = MAPPER._extract_staff_market_scan(
            fake_save,
            club_uid=100,
            game_date=datetime.date(2027, 3, 15),
            time_budget_s=5.0,
            max_targets=10,
        )
        _assert_no_ca_pa(results)
        names = {r["name"] for r in results}
        self.assertNotIn("Alex Manager", names)
        self.assertNotIn("Unconfirmed Coach", names)
        self.assertIn("Verified Free Coach", names)
        self.assertIn("Legacy Free Scout", names)


if __name__ == "__main__":
    unittest.main()
