"""Unit tests for R716/R736 bounded former-player ("Where Are They Now?") decoder lookup
and Stage 4 season-stats contract."""

from __future__ import annotations

import dataclasses
import datetime
import importlib.util
import json
import struct
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest import mock


REPO_ROOT = Path(__file__).resolve().parents[2]


def _load_module(name: str, rel_path: str):
    spec = importlib.util.spec_from_file_location(name, REPO_ROOT / rel_path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


ADAPTER = _load_module("fm_fmsave_adapter_r716", "public/fm_fmsave_adapter.py")
MAPPER = _load_module("fm_save_mapper_r716", "public/fm-save-mapper.py")

try:
    from fmsave.models.season_stats import PlayerSeasonStats, SeasonStatsKind
    from fmsave.readers.season_stats import SeasonPlayer

    HAS_FMSAVE = True
except ImportError:
    HAS_FMSAVE = False


class TestR716FormerPlayersLookup(unittest.TestCase):
    def test_normalize_historical_player_uids_bounds_and_dedupes(self):
        self.assertEqual(
            MAPPER._normalize_historical_player_uids('[101, 202, 101, -5, 0, "bad"]'),
            [101, 202],
        )
        self.assertEqual(MAPPER._normalize_historical_player_uids("10, 20, 30"), [10, 20, 30])
        self.assertEqual(MAPPER._normalize_historical_player_uids(None), [])
        self.assertEqual(MAPPER._normalize_historical_player_uids(""), [])
        many = list(range(1, 300))
        normalized = MAPPER._normalize_historical_player_uids(many)
        self.assertEqual(len(normalized), MAPPER._MAX_FORMER_PLAYER_UIDS)
        self.assertEqual(normalized[0], 1)

    def test_build_former_player_dict_covers_active_loan_free_agent_and_zero_ca_pa(self):
        def _make_player(
            uid: int,
            name: str,
            club_uid: int | None,
            *,
            on_loan: bool = False,
            parent_club_uid: int | None = None,
            wage: int = 0,
            transfer_value: int | None = None,
        ):
            return SimpleNamespace(
                uid=uid,
                name=name,
                club_uid=club_uid,
                club_name="",
                age=25,
                on_loan=on_loan,
                parent_club_uid=parent_club_uid,
                wage=wage,
                transfer_value=transfer_value,
                transfer_value_state="ok" if transfer_value else "unset",
                current_ability=145,
                potential_ability=160,
                ca=145,
                pa=160,
                natural_positions=["ST (C)"],
                accomplished_positions=["AM (C)"],
                attributes=SimpleNamespace(
                    finishing=15,
                    passing=14,
                    pace=16,
                    acceleration=15,
                    stamina=15,
                    decisions=14,
                    anticipation=15,
                    composure=14,
                    first_touch=14,
                    technique=14,
                    work_rate=15,
                    determination=16,
                    leadership=13,
                ),
                appearances=18,
                goals=9,
                assists=4,
                average_rating=7.25,
            )

        club_by_uid = {
            10: SimpleNamespace(name="Club Brugge"),
            20: SimpleNamespace(name="Anderlecht"),
        }

        # 1. Active at new club
        p_active = _make_player(
            501,
            "Sold Striker",
            10,
            wage=12000,
            transfer_value=4_500_000,
        )
        d_active = MAPPER._build_former_player_dict(p_active, None, club_by_uid)
        self.assertIsNotNone(d_active)
        assert d_active is not None
        self.assertEqual(d_active["status"], "at_new_club")
        self.assertEqual(d_active["currentClub"], "Club Brugge")
        self.assertFalse(d_active["onLoan"])
        self.assertFalse(d_active["isFreeAgent"])
        self.assertEqual(d_active["marketValue"], 4_500_000)
        self.assertEqual(d_active["wagePw"], 12000)
        self.assertEqual(d_active["seasonStats"]["goals"], 9)
        self.assertEqual(d_active["seasonStats"]["averageRating"], 7.25)
        self.assertEqual(d_active["seasonStats"]["minutes"], 0)
        self.assertEqual(d_active["seasonStats"]["starts"], 18)
        self.assertEqual(d_active["seasonStats"]["subApps"], 0)
        self.assertNotIn("rating", d_active["seasonStats"])
        self.assertIsInstance(d_active["ability"], float)
        self.assertGreaterEqual(d_active["ability"], 0.5)
        self.assertLessEqual(d_active["ability"], 5.0)
        self.assertNotIn("ca", d_active)
        self.assertNotIn("pa", d_active)
        self.assertNotIn("currentAbility", d_active)
        self.assertNotIn("potentialAbility", d_active)

        # 2. On loan at another club with parent club
        p_loan = _make_player(
            502,
            "Loaned Striker",
            20,
            on_loan=True,
            parent_club_uid=10,
            wage=8000,
            transfer_value=2_000_000,
        )
        d_loan = MAPPER._build_former_player_dict(p_loan, None, club_by_uid)
        self.assertIsNotNone(d_loan)
        assert d_loan is not None
        self.assertEqual(d_loan["status"], "on_loan")
        self.assertTrue(d_loan["onLoan"])
        self.assertEqual(d_loan["currentClub"], "Anderlecht")
        self.assertEqual(d_loan["parentClub"], "Club Brugge")

        # 3. Free agent
        p_free = _make_player(503, "Released Midfielder", None)
        d_free = MAPPER._build_former_player_dict(p_free, None, club_by_uid)
        self.assertIsNotNone(d_free)
        assert d_free is not None
        self.assertEqual(d_free["status"], "free_agent")
        self.assertTrue(d_free["isFreeAgent"])
        self.assertIsNone(d_free["currentClub"])

    def test_extract_former_players_lookup_marks_unmatched_uids_retired_or_removed(self):
        p_found = SimpleNamespace(
            uid=701,
            name="Moved Wingback",
            club_uid=10,
            club_name="",
            age=24,
            on_loan=False,
            wage=9500,
            transfer_value=1_800_000,
            transfer_value_state="ok",
            natural_positions=["D/WB (R)"],
            attributes=SimpleNamespace(pace=15, crossing=14, tackling=13),
        )

        class _FakeSave:
            def players(self):
                return [p_found]

        orig_clubs = MAPPER._STATE.get("club_meta_by_uid")
        try:
            MAPPER._STATE["club_meta_by_uid"] = {10: {"name": "KAA Gent"}}
            results = MAPPER._extract_former_players_lookup(
                save=_FakeSave(),
                game_date=None,
                historical_uids=[700, 701, 702],
                current_squad_uids={700},  # still at managed club -> skipped
            )
            by_uid = {item["uid"]: item for item in results}
            self.assertNotIn(700, by_uid)
            self.assertEqual(by_uid[701]["status"], "at_new_club")
            self.assertEqual(by_uid[701]["currentClub"], "KAA Gent")
            self.assertEqual(by_uid[702]["status"], "retired_or_removed")
            self.assertIsNone(by_uid[702]["currentClub"])
        finally:
            MAPPER._STATE["club_meta_by_uid"] = orig_clubs

    def test_extract_former_players_fast_calls_decode_and_populates_season_player_map(self):
        if not HAS_FMSAVE:
            self.skipTest("fmsave not installed in this Python interpreter")
        # Build a tiny game_db buffer with two records; second record matches target UID 8801
        buf = bytearray(64)
        struct.pack_into("<I", buf, 0, 1111)
        struct.pack_into("<I", buf, 32, 8801)

        decoded_calls: list[dict] = []

        class _NonCallableDecoder:
            """Mirrors real fmsave.readers.players.PlayerDecoder: not callable, requires .decode(...)."""

            def decode(
                self,
                game_db,
                rec_off,
                rec_end,
                *,
                is_last_record,
                suspension_entries,
                next_record_ambiguous=False,
            ):
                decoded_calls.append({
                    "rec_off": rec_off,
                    "rec_end": rec_end,
                    "is_last_record": is_last_record,
                    "next_record_ambiguous": next_record_ambiguous,
                    "suspension_entries": suspension_entries,
                })
                player = SimpleNamespace(
                    uid=8801,
                    name="Departed Keeper",
                    club_uid=10,
                    team_id=101,
                    club_name="Club Brugge",
                    age=26,
                    on_loan=False,
                    wage=11_000,
                    transfer_value=3_000_000,
                    transfer_value_state="ok",
                    natural_positions=["GK"],
                    accomplished_positions=[],
                    attributes=SimpleNamespace(reflexes=15, handling=14, positioning=14),
                )
                return (player, None)

        pr = SimpleNamespace(
            layout=SimpleNamespace(uid_offset=0),
            record_offsets=[0, 32],
            ambiguous_positions=set(),
            pindexes=[40, 41],
        )
        ci = SimpleNamespace(
            team_to_club={101: (10, 0)},
            club_by_uid={10: SimpleNamespace(name="Club Brugge")},
        )

        class _SectionCM:
            def __enter__(self):
                return bytes(buf)

            def __exit__(self, *args):
                return False

        ctx = SimpleNamespace(
            info=SimpleNamespace(
                game_date=datetime.date(2026, 12, 22),
                section_schemas={},
                build="27.2.1",
                file_name="test.fm",
            ),
            section=lambda _name: _SectionCM(),
            club_index=lambda: ci,
            player_records=lambda: pr,
            name_pools=lambda: SimpleNamespace(),
        )
        save = SimpleNamespace(_context=ctx)
        state: dict = {}
        fallbacks: list[tuple[str, Exception]] = []

        with (
            mock.patch("fmsave._layouts.find_layout", return_value=SimpleNamespace(layout=SimpleNamespace())),
            mock.patch("fmsave.readers.players.build_player_decoder", return_value=_NonCallableDecoder()),
            mock.patch("fmsave.readers.player_scan.window_end", return_value=64),
        ):
            results = ADAPTER.extract_former_players_fast(
                save,
                datetime.date(2026, 12, 22),
                state,
                target_uids={8801},
                build_former_player=MAPPER._build_former_player_dict,
                record_fallback=lambda tag, exc: fallbacks.append((tag, exc)),
            )

        self.assertEqual(fallbacks, [])
        self.assertIsNotNone(results)
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]["uid"], 8801)
        self.assertEqual(len(decoded_calls), 1)
        self.assertTrue(decoded_calls[0]["is_last_record"])
        self.assertEqual(decoded_calls[0]["suspension_entries"], ())
        # former_pindex_map must map pidx (41) -> SeasonPlayer(uid=8801, goalkeeper=True)
        fp_map = state.get("former_pindex_map")
        self.assertIn(41, fp_map)
        sp = fp_map[41]
        self.assertIsInstance(sp, SeasonPlayer)
        self.assertEqual(sp.uid, 8801)
        self.assertEqual(sp.team_id, 101)
        self.assertTrue(sp.goalkeeper)

    def test_extract_club_season_stats_fast_merges_former_pindex_map_with_squad_precedence(self):
        if not HAS_FMSAVE:
            self.skipTest("fmsave not installed in this Python interpreter")

        former_sp = SeasonPlayer(uid=8801, name="Departed Striker", team_id=101, goalkeeper=False)
        squad_sp = SeasonPlayer(uid=9999, name="Squad Override", team_id=202, goalkeeper=False)
        captured_keys: list[set[int]] = []

        def _fake_reader(_container_index, _layout, wanted_keys):
            captured_keys.append(set(wanted_keys))
            return b"", []

        ctx = SimpleNamespace(info=SimpleNamespace(build="27.2.1"))
        save = SimpleNamespace(_context=ctx, _container_index=SimpleNamespace())

        # Case 1: only former_pindex_map is populated
        state_only_former = {
            "former_pindex_map": {41: former_sp},
            "club_index_refs": ({101: (10, 0)}, {10: SimpleNamespace(name="Club Brugge", short_name="Brugge")}),
        }
        rows = ADAPTER.extract_club_season_stats_fast(
            save,
            state_only_former,
            read_records_fn=_fake_reader,
        )
        self.assertEqual(rows, [])
        self.assertEqual(captured_keys[-1], {42})

        # Case 2: squad_pindex_map takes precedence over former_pindex_map for same pidx
        state_both = {
            "former_pindex_map": {41: former_sp},
            "squad_pindex_map": {41: squad_sp},
            "club_index_refs": ({202: (20, 0)}, {20: SimpleNamespace(name="My Club", short_name="My")}),
        }
        rows2 = ADAPTER.extract_club_season_stats_fast(
            save,
            state_both,
            read_records_fn=_fake_reader,
        )
        self.assertEqual(rows2, [])
        self.assertEqual(captured_keys[-1], {42})

    def test_step_4_1_season_stats_real_dataclass_stream_guards_and_early_return_cleanup(self):
        if not HAS_FMSAVE:
            self.skipTest("fmsave not installed in this Python interpreter")

        former_stat = PlayerSeasonStats(
            player_uid=8801,
            player_name="Departed Striker",
            kind=SeasonStatsKind.OVERALL,
            team_id=101,
            club_uid=10,
            club_name="Club Brugge",
            club_short_name="Brugge",
            team_slot=0,
            starts=14,
            substitute_appearances=3,
            minutes=1260,
            rated_appearances=16,
            average_rating=7.34,
            player_of_the_match=2,
            goals=8,
            assists=5,
            expected_goals=6.5,
            non_penalty_expected_goals=6.0,
            expected_assists=4.1,
            shots=32,
            shots_on_target=18,
            shots_outside_box=6,
            goals_outside_box=1,
            free_kick_shots=1,
            penalties_taken=1,
            penalties_scored=1,
            passes_attempted=400,
            passes_completed=340,
            progressive_passes=42,
            key_passes=21,
            open_play_key_passes=19,
            clear_cut_chances_created=6,
            crosses_attempted=12,
            crosses_completed=4,
            open_play_crosses_attempted=10,
            open_play_crosses_completed=3,
            dribbles=25,
            offsides=4,
            distance_km=140.5,
            high_intensity_sprints=220,
            aerial_challenges_attempted=30,
            headers_won=16,
            key_headers=4,
            tackles_attempted=15,
            tackles_completed=11,
            key_tackles=2,
            interceptions=9,
            possession_won=45,
            possession_lost=60,
            pressures_attempted=120,
            pressures_completed=48,
            blocks=3,
            shots_blocked=1,
            clearances=4,
            fouls_made=10,
            fouls_against=18,
            yellow_cards=2,
            red_cards=0,
            mistakes_leading_to_goal=0,
            clean_sheets=0,
            goals_allowed=0,
            saves_held=0,
            saves_parried=0,
            saves_tipped=0,
            shots_on_target_faced=0,
            expected_goals_prevented=None,
            minutes_since_last_goal=45,
            penalties_faced=0,
            penalties_saved=0,
        )
        squad_stat = dataclasses.replace(
            former_stat,
            player_uid=1001,
            player_name="Squad Player",
            club_uid=100,
            club_name="My Club",
            kind=SeasonStatsKind.LEAGUE,
        )

        class _ScopedTable:
            def __init__(self, rows):
                self._rows = rows
                self.unscoped_iterated = False

            def where(self, **_kwargs):
                # Scoped stream only yields squad_stat (misses former player at external club 10)
                return iter([squad_stat])

            def __iter__(self):
                self.unscoped_iterated = True
                return iter(self._rows)

        table = _ScopedTable([squad_stat, former_stat])
        fake_save = SimpleNamespace(player_season_stats=lambda: table)
        reconcile_calls: list[bool] = []

        orig_state = dict(MAPPER._STATE)
        orig_reconcile = MAPPER._reconcile_player_match_stats_with_season_stats
        try:
            MAPPER.step_close()
            MAPPER._STATE["save"] = fake_save
            MAPPER._STATE["club_uid"] = 100
            MAPPER._STATE["squad_uids"] = {1001}
            MAPPER._STATE["players_out"] = [
                {"uid": 1001, "teamSlot": 0, "minutes": 0, "abilityStars": 3.5}
            ]
            MAPPER._STATE["former_players"] = [
                {"uid": 8801, "name": "Departed Striker", "status": "at_new_club", "seasonStats": None}
            ]
            MAPPER._STATE["former_pindex_map"] = {41: SeasonPlayer(uid=8801, name="Departed Striker", team_id=101, goalkeeper=False)}
            MAPPER._reconcile_player_match_stats_with_season_stats = lambda: reconcile_calls.append(True)

            out = json.loads(MAPPER.step_4_1_season_stats(fast_sync=False))
            self.assertFalse(out.get("skipped", False))
            self.assertEqual(out["matchedStats"], 1)
            # Scoped stream missed former player -> unscoped fallback rescan must have run
            self.assertTrue(table.unscoped_iterated)
            # Match-stats reconciliation must not be aborted by AttributeError
            self.assertEqual(reconcile_calls, [True])
            fp_stats = MAPPER._STATE["former_players"][0]["seasonStats"]
            self.assertEqual(
                fp_stats,
                {
                    "minutes": 1260,
                    "starts": 14,
                    "subApps": 3,
                    "appearances": 17,
                    "averageRating": 7.34,
                    "goals": 8,
                    "assists": 5,
                },
            )
            self.assertEqual(MAPPER._STATE["former_pindex_map"], {})

            # Early return 1: fast_sync=True must clear former_pindex_map
            MAPPER._STATE["former_pindex_map"] = {41: "stale"}
            MAPPER.step_4_1_season_stats(fast_sync=True)
            self.assertEqual(MAPPER._STATE["former_pindex_map"], {})

            # Early return 2: empty all_stat_uids / save=None must clear former_pindex_map
            MAPPER.step_close()
            MAPPER._STATE["former_pindex_map"] = {41: "stale"}
            MAPPER.step_4_1_season_stats(fast_sync=False)
            self.assertEqual(MAPPER._STATE["former_pindex_map"], {})
        finally:
            MAPPER._reconcile_player_match_stats_with_season_stats = orig_reconcile
            MAPPER._STATE.clear()
            MAPPER._STATE.update(orig_state)


if __name__ == "__main__":
    unittest.main()
