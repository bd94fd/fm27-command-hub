"""Unit tests for Roadmap R524 — Rival club summaries, visible rosters, and agreed deals."""

from __future__ import annotations

from datetime import date
import importlib.util
import json
import os
import sys
import types
import unittest

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
PUBLIC_DIR = os.path.join(REPO_ROOT, "public")


def _install_stub_fmsave() -> types.ModuleType:
    if "fmsave" in sys.modules:
        return sys.modules["fmsave"]
    try:
        import fmsave

        return fmsave
    except Exception:
        pass
    mod = types.ModuleType("fmsave")
    mod.__version__ = "0.20.0"
    mod.open = lambda *_a, **_kw: None  # type: ignore[attr-defined]
    sys.modules["fmsave"] = mod
    return mod


def _load_module(name: str, file_path: str) -> types.ModuleType:
    if name in sys.modules:
        return sys.modules[name]
    if PUBLIC_DIR not in sys.path:
        sys.path.insert(0, PUBLIC_DIR)
    spec = importlib.util.spec_from_file_location(name, file_path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


_install_stub_fmsave()
adapter = _load_module("fm_fmsave_adapter", os.path.join(PUBLIC_DIR, "fm_fmsave_adapter.py"))
mapper = _load_module("fm_save_mapper_r524", os.path.join(PUBLIC_DIR, "fm-save-mapper.py"))


def _make_player(
    uid: int,
    name: str,
    club_uid: int,
    pos: str,
    age: int,
    wage: int,
    market_value: int,
    expires: date | None = None,
    attrs: dict[str, int] | None = None,
    chain: object = None,
    ability_stars: float | None = None,
) -> types.SimpleNamespace:
    attr_ns = types.SimpleNamespace(**(attrs or {}))
    contract_ns = types.SimpleNamespace(
        wage=wage,
        expires=expires,
        end=expires,
        chain=chain,
    )
    return types.SimpleNamespace(
        uid=uid,
        name=name,
        club_uid=club_uid,
        natural_positions=[pos],
        position=pos,
        age=age,
        market_value=market_value,
        attributes=attr_ns,
        contract=contract_ns,
        ability_stars=ability_stars,
        # Deliberate CA/PA decoy attributes that must NEVER leak into output
        ca=165,
        pa=182,
        current_ability=165,
        potential_ability=182,
    )


class TestR524RivalDrilldownAndAgreedDeals(unittest.TestCase):
    def test_build_division_club_summaries_and_zero_ca_pa(self) -> None:
        p1 = _make_player(
            101,
            "I. Meslier",
            20,
            "GK",
            24,
            32000,
            18_000_000,
            expires=date(2026, 6, 30),
            attrs={"reflexes": 16, "one_on_ones": 15, "aerial_reach": 14},
            ability_stars=3.5,
        )
        p2 = _make_player(
            102,
            "J. Piroe",
            20,
            "ST",
            25,
            34000,
            22_000_000,
            expires=date(2027, 6, 30),
            attrs={"finishing": 16, "composure": 15, "off_the_ball": 15},
            ability_stars=4.0,
        )
        p3 = _make_player(
            201,
            "J. Trafford",
            10,
            "GK",
            22,
            25000,
            20_000_000,
            expires=date(2027, 6, 30),
            attrs={"reflexes": 15, "handling": 14, "positioning": 14},
            ability_stars=3.5,
        )

        clubs_meta = {
            10: {"name": "Burnley", "reputation": 7620},
            20: {"name": "Leeds United", "reputation": 7450},
        }
        summaries = adapter.build_division_club_summaries(
            [p1, p2, p3],
            clubs_meta,
            target_clubs={10, 20},
            game_date=date(2025, 3, 10),
            pos_group_fn=mapper._pos_group_for_benchmark,
        )
        self.assertEqual(len(summaries), 2)
        by_uid = {item["clubUid"]: item for item in summaries}
        leeds = by_uid[20]
        self.assertEqual(leeds["clubName"], "Leeds United")
        self.assertEqual(leeds["reputation"], 7450)
        self.assertEqual(leeds["squadValue"], 40_000_000)
        self.assertEqual(leeds["weeklyWageBill"], 66000)
        self.assertEqual(leeds["avgAge"], 24.5)
        self.assertEqual(leeds["playerCount"], 2)
        # Roster sorted by highest wage first
        self.assertEqual(leeds["roster"][0]["name"], "J. Piroe")
        self.assertEqual(leeds["roster"][0]["contractEnd"], "30/06/2027")
        self.assertEqual(leeds["roster"][0]["abilityStars"], 4.0)
        self.assertEqual(len(leeds["roster"][0]["keyAttributes"]), 3)

        serialized = json.dumps(summaries)
        for forbidden in ("current_ability", "potential_ability", '"ca"', '"pa"'):
            self.assertNotIn(forbidden, serialized.lower())

    def test_extract_agreed_incoming_deals_and_malformed_chain_fallback(self) -> None:
        managed_uid = 40
        game_dt = date(2025, 3, 15)

        future_transfer = _make_player(
            301,
            "Lucas Bergvall",
            20,
            "MC",
            19,
            15000,
            12_000_000,
            chain=[
                types.SimpleNamespace(
                    club_uid=20,
                    wage=15000,
                    start=date(2024, 7, 1),
                    end=date(2028, 6, 30),
                    has_terms=True,
                ),
                types.SimpleNamespace(
                    club_uid=managed_uid,
                    wage=9500,
                    start=date(2025, 7, 1),
                    end=date(2029, 6, 30),
                    has_terms=True,
                    transfer_fee=4_500_000,
                ),
            ],
        )
        future_loan = _make_player(
            302,
            "K. Elliott",
            10,
            "AMR",
            20,
            8000,
            6_000_000,
            chain=[
                types.SimpleNamespace(
                    club_uid=managed_uid,
                    wage=5000,
                    start=date(2025, 7, 1),
                    end=date(2026, 6, 30),
                    has_terms=False,
                    kind="loan",
                ),
            ],
        )
        # Renewal for player already at managed club should be skipped
        internal_renewal = _make_player(
            303,
            "Existing Captain",
            managed_uid,
            "DC",
            27,
            12000,
            8_000_000,
            chain=[
                types.SimpleNamespace(
                    club_uid=managed_uid,
                    wage=14000,
                    start=date(2025, 7, 1),
                    end=date(2028, 6, 30),
                    has_terms=True,
                ),
            ],
        )
        # Malformed chains must be ignored gracefully without throwing
        malformed_string_chain = _make_player(304, "Bad Chain Str", 20, "ST", 23, 5000, 1_000_000, chain="corrupt")
        malformed_int_chain = _make_player(305, "Bad Chain Int", 20, "ST", 23, 5000, 1_000_000, chain=12345)
        malformed_entry_chain = _make_player(
            306,
            "Bad Entry Date",
            20,
            "ST",
            23,
            5000,
            1_000_000,
            chain=[None, types.SimpleNamespace(club_uid=managed_uid, start="not-a-date", wage="bad")],
        )

        deals = adapter.extract_agreed_incoming_deals(
            [
                future_transfer,
                future_loan,
                internal_renewal,
                malformed_string_chain,
                malformed_int_chain,
                malformed_entry_chain,
            ],
            managed_uid,
            game_dt,
            club_names={10: "Burnley", 20: "Leeds United"},
        )
        self.assertEqual(len(deals), 2)
        by_name = {d["playerName"]: d for d in deals}
        self.assertEqual(by_name["Lucas Bergvall"]["dealType"], "transfer")
        self.assertEqual(by_name["Lucas Bergvall"]["weeklyWage"], 9500)
        self.assertEqual(by_name["Lucas Bergvall"]["fromClub"], "Leeds United")
        self.assertEqual(by_name["Lucas Bergvall"]["transferDate"], "01/07/2025")
        self.assertEqual(by_name["Lucas Bergvall"]["transferFee"], 4_500_000)

        self.assertEqual(by_name["K. Elliott"]["dealType"], "loan")
        self.assertEqual(by_name["K. Elliott"]["weeklyWage"], 5000)
        self.assertEqual(by_name["K. Elliott"]["fromClub"], "Burnley")

        serialized = json.dumps(deals)
        for forbidden in ("current_ability", "potential_ability", '"ca"', '"pa"'):
            self.assertNotIn(forbidden, serialized.lower())

    def test_compute_division_benchmarks_emits_club_summaries_and_agreed_deals(self) -> None:
        managed_uid = 40
        rival_uid = 20
        mapper._STATE["agreed_deals"] = []
        mapper._STATE["warnings"] = []
        mapper._STATE["game_date"] = date(2025, 3, 15)

        p_rival = _make_player(
            401,
            "W. Gnonto",
            rival_uid,
            "AML",
            21,
            26000,
            19_000_000,
            expires=date(2028, 6, 30),
            attrs={"pace": 17, "acceleration": 17, "dribbling": 16, "finishing": 13},
            chain=[
                types.SimpleNamespace(
                    club_uid=managed_uid,
                    wage=18000,
                    start=date(2025, 7, 1),
                    end=date(2029, 6, 30),
                    has_terms=True,
                ),
            ],
        )
        p_own = _make_player(
            402,
            "H. Wright",
            managed_uid,
            "ST",
            26,
            22000,
            14_000_000,
            expires=date(2027, 6, 30),
            attrs={"pace": 15, "finishing": 15, "acceleration": 15},
        )
        fake_clubs = [
            types.SimpleNamespace(uid=managed_uid, name="Coventry City", reputation=6680),
            types.SimpleNamespace(uid=rival_uid, name="Leeds United", reputation=7450),
        ]
        fake_save = types.SimpleNamespace(
            clubs=lambda: fake_clubs,
            players=lambda: [p_rival, p_own],
        )

        bench = mapper._compute_division_benchmarks(
            fake_save,
            managed_uid,
            {managed_uid, rival_uid},
            "Championship",
            "club_and_division",
        )
        self.assertIsNotNone(bench)
        assert bench is not None
        self.assertEqual(len(bench["clubSummaries"]), 2)
        self.assertEqual(len(mapper._STATE["agreed_deals"]), 1)
        self.assertEqual(mapper._STATE["agreed_deals"][0]["playerName"], "W. Gnonto")
        self.assertEqual(mapper._STATE["agreed_deals"][0]["weeklyWage"], 18000)


if __name__ == "__main__":
    unittest.main()
