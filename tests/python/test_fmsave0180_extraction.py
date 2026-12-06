"""TDD unit tests for fmsave 0.18.0 extraction helpers in fm-save-mapper.py (R150)."""

from __future__ import annotations

import importlib.util
import os
import sys
import types
import unittest

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
PUBLIC_DIR = os.path.join(REPO_ROOT, "public")


def _install_stub_fmsave() -> None:
    if "fmsave" in sys.modules:
        return
    try:
        import fmsave  # noqa: F401

        return
    except Exception:
        pass
    mod = types.ModuleType("fmsave")
    mod.__version__ = "0.18.0"
    mod.open = lambda *_a, **_kw: None  # type: ignore[attr-defined]
    sys.modules["fmsave"] = mod


def _load_mapper() -> types.ModuleType:
    _install_stub_fmsave()
    spec = importlib.util.spec_from_file_location(
        "fm_save_mapper_0180_test", os.path.join(PUBLIC_DIR, "fm-save-mapper.py")
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


mapper = _load_mapper()


class TestFmsave0180Extraction(unittest.TestCase):
    def test_format_facility_rating_handles_plain_ints_and_zero_safely(self) -> None:
        self.assertEqual(mapper._format_facility_rating(12), "12/20")
        self.assertEqual(mapper._format_facility_rating(1), "1/20")
        self.assertEqual(mapper._format_facility_rating(20), "20/20")
        self.assertIsNone(mapper._format_facility_rating(0))
        self.assertIsNone(mapper._format_facility_rating(-3))
        self.assertIsNone(mapper._format_facility_rating(21))
        self.assertIsNone(mapper._format_facility_rating(True))
        self.assertIsNone(mapper._format_facility_rating(False))

        coded_label = types.SimpleNamespace(label=types.SimpleNamespace(name="GOOD"), raw=14)
        self.assertEqual(mapper._format_facility_rating(coded_label), "Good")

        coded_unknown = types.SimpleNamespace(label=types.SimpleNamespace(name="UNKNOWN"), raw=14)
        self.assertEqual(mapper._format_facility_rating(coded_unknown), "14/20")

    def test_extract_captaincy_resolves_names_and_handles_unsupported_gracefully(self) -> None:
        save_ok = types.SimpleNamespace(
            captaincy=lambda: [
                types.SimpleNamespace(club_uid=999, captain_uid=1, vice_captain_uid=2),
                types.SimpleNamespace(club_uid=100, captain_uid=11, vice_captain_uid=22),
            ]
        )
        res = mapper._extract_captaincy(save_ok, 100, {11: "Quinten Boudry", 22: "Bram Peeters"})
        self.assertEqual(
            res,
            {
                "captainUid": 11,
                "captainName": "Quinten Boudry",
                "viceCaptainUid": 22,
                "viceCaptainName": "Bram Peeters",
            },
        )

        # Partial (captain only, unresolved name stays None until step_finalize)
        save_partial = types.SimpleNamespace(
            captaincy=lambda: [types.SimpleNamespace(club_uid=100, captain_uid=11, vice_captain_uid=None)]
        )
        self.assertEqual(
            mapper._extract_captaincy(save_partial, 100),
            {
                "captainUid": 11,
                "captainName": None,
                "viceCaptainUid": None,
                "viceCaptainName": None,
            },
        )

        # Both None -> returns None
        save_empty = types.SimpleNamespace(
            captaincy=lambda: [types.SimpleNamespace(club_uid=100, captain_uid=None, vice_captain_uid=None)]
        )
        self.assertIsNone(mapper._extract_captaincy(save_empty, 100))

        # Raises error -> returns None cleanly
        def _boom() -> None:
            raise RuntimeError("unsupported build")

        save_err = types.SimpleNamespace(captaincy=_boom)
        self.assertIsNone(mapper._extract_captaincy(save_err, 100))

    def test_extract_staff_scouting_knowledge_resolves_nations_drops_unknowns_and_caps_top5(self) -> None:
        nations = {
            1: "Belgium",
            2: "France",
            3: "Netherlands",
            4: "Germany",
            5: "England",
            6: "Spain",
        }
        staff_obj = types.SimpleNamespace(
            scouting_knowledge=(
                types.SimpleNamespace(nation_id=9999, raw_knowledge=100),  # unknown nation dropped
                types.SimpleNamespace(nation_id=3, raw_knowledge=45),
                types.SimpleNamespace(nation_id=1, raw_knowledge=95),
                types.SimpleNamespace(nation_id=6, raw_knowledge=0),  # zero knowledge dropped
                types.SimpleNamespace(nation_id=4, raw_knowledge=60),
                types.SimpleNamespace(nation_id=2, raw_knowledge=80),
                types.SimpleNamespace(nation_id=5, raw_knowledge=50),
                types.SimpleNamespace(nation_id=6, raw_knowledge=15),
            )
        )
        out = mapper._extract_staff_scouting_knowledge(staff_obj, nations)
        self.assertEqual(
            out,
            [
                {"nation": "Belgium", "nationId": 1, "knowledgePct": 95},
                {"nation": "France", "nationId": 2, "knowledgePct": 80},
                {"nation": "Germany", "nationId": 4, "knowledgePct": 60},
                {"nation": "England", "nationId": 5, "knowledgePct": 50},
                {"nation": "Netherlands", "nationId": 3, "knowledgePct": 45},
            ],
        )
        self.assertEqual(mapper._extract_staff_scouting_knowledge(types.SimpleNamespace(scouting_knowledge=None), nations), [])

    def test_normalize_individual_training_intensity_whitelists_valid_tokens(self) -> None:
        self.assertEqual(mapper._normalize_individual_training_intensity("Double"), "double")
        self.assertEqual(mapper._normalize_individual_training_intensity("half"), "half")
        self.assertEqual(mapper._normalize_individual_training_intensity("NORMAL"), "normal")
        self.assertEqual(mapper._normalize_individual_training_intensity("automatic"), "automatic")
        self.assertIsNone(mapper._normalize_individual_training_intensity("unknown"))
        self.assertIsNone(mapper._normalize_individual_training_intensity(""))
        self.assertIsNone(mapper._normalize_individual_training_intensity(None))
        self.assertIsNone(mapper._normalize_individual_training_intensity(3))

    def test_extract_loan_offer_wage_percents_preserve_ints(self) -> None:
        save = types.SimpleNamespace(
            loan_offers=lambda: [
                types.SimpleNamespace(
                    id=7,
                    player_uid=101,
                    player_name="Kobe Maes",
                    borrower_club_uid=100,
                    lender_club_uid=200,
                    lender_club_name="Club Brugge",
                    status="Pending",
                    playing_monthly_fee=2500,
                    unused_monthly_fee=5000,
                    playing_wage_percent=50,
                    unused_wage_percent=100,
                )
            ]
        )
        offers = mapper._append_club_loan_offers(save, 100, [])
        self.assertEqual(len(offers), 1)
        self.assertEqual(offers[0]["playingMonthlyFee"], 2500)
        self.assertEqual(offers[0]["unusedMonthlyFee"], 5000)
        self.assertEqual(offers[0]["playingWagePercent"], 50)
        self.assertEqual(offers[0]["unusedWagePercent"], 100)


if __name__ == "__main__":
    unittest.main()
