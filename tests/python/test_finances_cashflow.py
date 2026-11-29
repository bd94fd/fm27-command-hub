"""Unit tests for R94 full monthly cashflow extraction in public/fm-save-mapper.py."""

from __future__ import annotations

import datetime as dt
import importlib.util
import json
import sys
from pathlib import Path
from types import ModuleType, SimpleNamespace
import unittest

REPO_ROOT = Path(__file__).resolve().parents[2]
MAPPER_PATH = REPO_ROOT / "public" / "fm-save-mapper.py"


def _load_mapper():
    if "fmsave" not in sys.modules:
        stub = ModuleType("fmsave")
        stub.__version__ = "0.14.9"  # type: ignore[attr-defined]
        sys.modules["fmsave"] = stub
    spec = importlib.util.spec_from_file_location("fm_save_mapper_cashflow_test", MAPPER_PATH)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class TestFinancesCashflowExtraction(unittest.TestCase):
    def test_step_3_1_finances_extracts_full_cashflow_fields_and_uses_net(self) -> None:
        mod = _load_mapper()
        rows = [
            SimpleNamespace(
                club_uid=18104898,
                month=dt.date(2027, 5, 1),
                balance=-430391,
                net=128001,
                total_income=259711,
                total_expenditure=131710,
                income_excluding_transfers=259711,
                expenditure_excluding_transfers=131710,
                net_transfers=0,
                wage_bill=100345,
                wage_payroll_weekly=8875,
                wage_budget_weekly=10203,
                transfer_budget_remaining=0,
            ),
            SimpleNamespace(
                club_uid=18104898,
                month=dt.date(2027, 8, 1),
                balance=-749475,
                net=-118278,
                total_income=32351,
                total_expenditure=150629,
                income_excluding_transfers=22783,
                expenditure_excluding_transfers=150629,
                net_transfers=-9568,
                wage_bill=110347,
                wage_payroll_weekly=10257,
                wage_budget_weekly=10203,
                transfer_budget_remaining=1435,
            ),
        ]

        class _FakeSave:
            def finances(self):
                return iter(rows)

        orig_state = dict(mod._STATE)
        orig_fast = mod._extract_club_finances_fast
        try:
            mod._STATE["save"] = _FakeSave()
            mod._STATE["club_uid"] = 18104898
            mod._STATE["warnings"] = []
            mod._extract_club_finances_fast = lambda save, club_uid: None
            res = json.loads(mod.step_3_1_finances())
            self.assertEqual(res["monthlyFinances"], 2)

            monthly = mod._STATE["monthly_finances"]
            self.assertEqual(len(monthly), 2)

            may = monthly[0]
            self.assertEqual(may["month"], "2027-05-01")
            self.assertEqual(may["netCashflow"], 128001.0)
            self.assertEqual(may["totalIncome"], 259711.0)
            self.assertEqual(may["totalExpenditure"], 131710.0)
            self.assertEqual(may["monthlyWageBill"], 100345.0)

            aug = monthly[1]
            self.assertEqual(aug["month"], "2027-08-01")
            self.assertEqual(aug["netCashflow"], -118278.0)
            self.assertEqual(aug["totalIncome"], 32351.0)
            self.assertEqual(aug["totalExpenditure"], 150629.0)
            self.assertEqual(aug["incomeExTransfers"], 22783.0)
            self.assertEqual(aug["expenditureExTransfers"], 150629.0)
            self.assertEqual(aug["netTransfers"], -9568.0)
            self.assertEqual(aug["monthlyWageBill"], 110347.0)
        finally:
            mod._STATE.clear()
            mod._STATE.update(orig_state)
            mod._extract_club_finances_fast = orig_fast


if __name__ == "__main__":
    unittest.main()
