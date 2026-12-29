import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { PlayerRecord } from '../types/fm27';
import { FORMATION_PRESETS, type FormationPresetKey, type SolvedSlot } from './bestXiSolver';
import { analyzeRestDefenseMatrix } from './restDefenseEngine';
import {
  buildBenchRailPlayers,
  formatMobileSurname,
  resolveCompleteCardColumns,
  resolveMobilePitchCoordinates,
} from './mobilePitchLayout';
import { buildPitchTileLensBadge } from './pitchLensHelpers';

function makePlayer(overrides: Partial<PlayerRecord> & { id: string; name: string }): PlayerRecord {
  return {
    position: 'MC',
    age: 23,
    ability: 3.5,
    potential: 4.0,
    status: 'First Team',
    wagePw: 1200,
    expires: '2028',
    personality: 'Professional',
    ipRole: 'Box-to-Box Midfielder',
    oopRole: 'Pressing Central Midfielder',
    apps: 12,
    minutes: 960,
    goals: 2,
    assists: 3,
    avgRating: 7.1,
    condition: 95,
    sharpness: 92,
    morale: 'Good',
    attributes: {
      pace: 13,
      acceleration: 13,
      stamina: 14,
      naturalFitness: 14,
      jumpingReach: 11,
      passing: 13,
      firstTouch: 13,
      finishing: 10,
      tackling: 12,
      decisions: 13,
      determination: 14,
      workRate: 14,
      offTheBall: 12,
    },
    ...overrides,
  } as PlayerRecord;
}

function makeSlot(slotId: string, player: PlayerRecord | null): SolvedSlot {
  return {
    slotId,
    label: slotId,
    positionGroup: 'Midfielder',
    flank: 'C',
    x: 50,
    y: 50,
    ipRole: 'Box-to-Box Midfielder',
    oopRole: 'Pressing Central Midfielder',
    player,
    ipFitPct: 80,
    oopFitPct: 78,
    combinedFitPct: 79,
    isNaturalPosition: true,
    warnings: [],
  };
}

describe('resolveMobilePitchCoordinates', () => {
  it('clamps extreme coordinates safely inside mobile pitch bounds', () => {
    const resolved = resolveMobilePitchCoordinates([
      { slotId: 'LW', x: 2, y: 3 },
      { slotId: 'RW', x: 98, y: 97 },
    ]);
    const lw = resolved.get('LW')!;
    const rw = resolved.get('RW')!;
    assert.ok(
      lw.x >= 12 && lw.y >= 9,
      `Expected LW clamped inside bounds, got ${JSON.stringify(lw)}`,
    );
    assert.ok(
      rw.x <= 88 && rw.y <= 91,
      `Expected RW clamped inside bounds, got ${JSON.stringify(rw)}`,
    );
  });

  it('separates overlapping nodes in cramped Rest Defence shapes so no two badges collide', () => {
    // 5 players clustered tightly around the midfield/backline in Rest Defence
    const cramped = [
      { slotId: 'LB', x: 28, y: 66 },
      { slotId: 'LCB', x: 35, y: 69 },
      { slotId: 'DM', x: 48, y: 66 },
      { slotId: 'RCB', x: 56, y: 69 },
      { slotId: 'RB', x: 64, y: 66 },
    ];
    const resolved = resolveMobilePitchCoordinates(cramped);
    const pts = cramped.map((c) => resolved.get(c.slotId)!);

    for (let i = 0; i < pts.length; i += 1) {
      for (let j = i + 1; j < pts.length; j += 1) {
        const dx = Math.abs(pts[i].x - pts[j].x);
        const dy = Math.abs(pts[i].y - pts[j].y);
        const overlapping = dx < 18 && dy < 12;
        assert.equal(
          overlapping,
          false,
          `Nodes ${cramped[i].slotId} and ${cramped[j].slotId} still overlap: dx=${dx}, dy=${dy}`,
        );
      }
    }
  });

  it('produces zero bounding-box overlaps or clipping across all four formations and three phases at 270px and 340px pitch widths', () => {
    const formations: FormationPresetKey[] = [
      '4-3-3 DM Wide',
      '4-2-3-1 DM AM Wide',
      '4-4-2',
      '3-4-2-1',
    ];
    const phases = ['ip', 'oop', 'rest-defense'] as const;
    const viewportConfigs = [
      { pitchWidthPx: 270, pitchHeightPx: 470, nodeWidthPx: 60, nodeHeightPx: 54, minGapPx: 4 },
      { pitchWidthPx: 340, pitchHeightPx: 470, nodeWidthPx: 66, nodeHeightPx: 54, minGapPx: 4 },
    ];

    for (const shape of formations) {
      const slots: SolvedSlot[] = FORMATION_PRESETS[shape].map((tpl) => ({
        slotId: tpl.slotId,
        label: tpl.label,
        positionGroup: tpl.positionGroup,
        flank: tpl.flank,
        x: tpl.x,
        y: tpl.y,
        ipRole: tpl.defaultIpRole,
        oopRole: tpl.defaultOopRole,
        player: null,
        ipFitPct: 80,
        oopFitPct: 78,
        combinedFitPct: 79,
        isNaturalPosition: true,
        warnings: [],
      }));
      const matrix = analyzeRestDefenseMatrix(slots, shape);
      const restMap = new Map(matrix.nodes.map((n) => [n.slotId, n]));

      for (const phase of phases) {
        const rawCoords = slots.map((slot) => {
          const restNode = restMap.get(slot.slotId);
          const x =
            phase === 'ip'
              ? (restNode?.ipX ?? slot.x)
              : phase === 'oop'
                ? (restNode?.oopX ?? slot.x)
                : (restNode?.restX ?? slot.x);
          const y =
            phase === 'ip'
              ? (restNode?.ipY ?? slot.y)
              : phase === 'oop'
                ? (restNode?.oopY ?? slot.y)
                : (restNode?.restY ?? slot.y);
          return { slotId: slot.slotId, x, y };
        });

        for (const cfg of viewportConfigs) {
          const resolved = resolveMobilePitchCoordinates(rawCoords, cfg);
          const boxes = rawCoords.map((c) => {
            const pt = resolved.get(c.slotId)!;
            const cx = (pt.x / 100) * cfg.pitchWidthPx;
            const cy = (pt.y / 100) * cfg.pitchHeightPx;
            return {
              slotId: c.slotId,
              left: cx - cfg.nodeWidthPx / 2,
              right: cx + cfg.nodeWidthPx / 2,
              top: cy - cfg.nodeHeightPx / 2,
              bottom: cy + cfg.nodeHeightPx / 2,
            };
          });

          for (const box of boxes) {
            assert.ok(
              box.left >= 0 && box.right <= cfg.pitchWidthPx,
              `${shape} (${phase}, ${cfg.pitchWidthPx}px): ${box.slotId} clips horizontally [${box.left.toFixed(1)}, ${box.right.toFixed(1)}]`,
            );
            assert.ok(
              box.top >= 0 && box.bottom <= cfg.pitchHeightPx,
              `${shape} (${phase}, ${cfg.pitchWidthPx}px): ${box.slotId} clips vertically [${box.top.toFixed(1)}, ${box.bottom.toFixed(1)}]`,
            );
          }

          for (let i = 0; i < boxes.length; i += 1) {
            for (let j = i + 1; j < boxes.length; j += 1) {
              const a = boxes[i];
              const b = boxes[j];
              const overlapsX = a.left < b.right && b.left < a.right;
              const overlapsY = a.top < b.bottom && b.top < a.bottom;
              assert.equal(
                overlapsX && overlapsY,
                false,
                `${shape} (${phase}, ${cfg.pitchWidthPx}px): ${a.slotId} overlaps ${b.slotId}`,
              );
            }
          }
        }
      }
    }
  });

  it('produces zero bounding-box overlaps or clipping at 200% text zoom (nodeHeightPx 140, pitchHeightPx 1344) across all formations and phases', () => {
    const formations: FormationPresetKey[] = [
      '4-3-3 DM Wide',
      '4-2-3-1 DM AM Wide',
      '4-4-2',
      '3-4-2-1',
    ];
    const phases = ['ip', 'oop', 'rest-defense'] as const;
    const zoomedConfigs = [
      { pitchWidthPx: 270, pitchHeightPx: 1344, nodeWidthPx: 60, nodeHeightPx: 140, minGapPx: 4 },
      { pitchWidthPx: 340, pitchHeightPx: 1344, nodeWidthPx: 66, nodeHeightPx: 140, minGapPx: 4 },
    ];

    for (const shape of formations) {
      const slots: SolvedSlot[] = FORMATION_PRESETS[shape].map((tpl) => ({
        slotId: tpl.slotId,
        label: tpl.label,
        positionGroup: tpl.positionGroup,
        flank: tpl.flank,
        x: tpl.x,
        y: tpl.y,
        ipRole: tpl.defaultIpRole,
        oopRole: tpl.defaultOopRole,
        player: null,
        ipFitPct: 80,
        oopFitPct: 78,
        combinedFitPct: 79,
        isNaturalPosition: true,
        warnings: [],
      }));
      const matrix = analyzeRestDefenseMatrix(slots, shape);
      const restMap = new Map(matrix.nodes.map((n) => [n.slotId, n]));

      for (const phase of phases) {
        const rawCoords = slots.map((slot) => {
          const restNode = restMap.get(slot.slotId);
          const x =
            phase === 'ip'
              ? (restNode?.ipX ?? slot.x)
              : phase === 'oop'
                ? (restNode?.oopX ?? slot.x)
                : (restNode?.restX ?? slot.x);
          const y =
            phase === 'ip'
              ? (restNode?.ipY ?? slot.y)
              : phase === 'oop'
                ? (restNode?.oopY ?? slot.y)
                : (restNode?.restY ?? slot.y);
          return { slotId: slot.slotId, x, y };
        });

        for (const cfg of zoomedConfigs) {
          const resolved = resolveMobilePitchCoordinates(rawCoords, cfg);
          const boxes = rawCoords.map((c) => {
            const pt = resolved.get(c.slotId)!;
            const cx = (pt.x / 100) * cfg.pitchWidthPx;
            const cy = (pt.y / 100) * cfg.pitchHeightPx;
            return {
              slotId: c.slotId,
              left: cx - cfg.nodeWidthPx / 2,
              right: cx + cfg.nodeWidthPx / 2,
              top: cy - cfg.nodeHeightPx / 2,
              bottom: cy + cfg.nodeHeightPx / 2,
            };
          });

          for (const box of boxes) {
            assert.ok(
              box.left >= 0 && box.right <= cfg.pitchWidthPx,
              `200% zoom ${shape} (${phase}, ${cfg.pitchWidthPx}px): ${box.slotId} clips horizontally`,
            );
            assert.ok(
              box.top >= 0 && box.bottom <= cfg.pitchHeightPx,
              `200% zoom ${shape} (${phase}, ${cfg.pitchWidthPx}px): ${box.slotId} clips vertically`,
            );
          }

          for (let i = 0; i < boxes.length; i += 1) {
            for (let j = i + 1; j < boxes.length; j += 1) {
              const a = boxes[i];
              const b = boxes[j];
              const overlapsX = a.left < b.right && b.left < a.right;
              const overlapsY = a.top < b.bottom && b.top < a.bottom;
              assert.equal(
                overlapsX && overlapsY,
                false,
                `200% zoom ${shape} (${phase}, ${cfg.pitchWidthPx}px): ${a.slotId} overlaps ${b.slotId}`,
              );
            }
          }
        }
      }
    }
  });
});

describe('formatMobileSurname', () => {
  it('preserves short Dutch/European particles and handles single names cleanly', () => {
    assert.equal(formatMobileSurname('Virgil van Dijk'), 'van Dijk');
    assert.equal(formatMobileSurname('Kevin De Bruyne'), 'De Bruyne');
    assert.equal(formatMobileSurname('Rodri'), 'Rodri');
    assert.equal(formatMobileSurname(''), 'Empty');
  });
});

describe('buildBenchRailPlayers', () => {
  it('excludes starters, injured, and league-banned players, keeps cup-ban-only eligible, puts GK first, and respects Surplus Law', () => {
    const starter = makePlayer({ id: 'p1', name: 'Starter Mid', position: 'MC', ability: 4.0 });
    const injured = makePlayer({
      id: 'p2',
      name: 'Injured Striker',
      position: 'ST',
      status: 'Injured',
      ability: 4.5,
    });
    const leagueBanned = makePlayer({
      id: 'p3',
      name: 'League Banned',
      position: 'DC',
      ability: 4.2,
      activeSuspensions: [
        {
          playerUid: 3003,
          playerName: 'League Banned',
          matchesRemaining: 1,
          competitionName: 'Belgian National Division 1',
          scope: 'league',
          reason: 'Yellow cards',
        },
      ],
    });
    const cupBanned = makePlayer({
      id: 'p4',
      name: 'Cup Banned Wing',
      position: 'AMR',
      ability: 3.4,
      activeSuspensions: [
        {
          playerUid: 4004,
          playerName: 'Cup Banned Wing',
          matchesRemaining: 1,
          competitionName: 'Croky Cup',
          scope: 'cup',
          reason: 'Red card',
        },
      ],
    });
    const backupGk = makePlayer({ id: 'p5', name: 'Backup Keeper', position: 'GK', ability: 3.0 });
    const surplusStar = makePlayer({
      id: 'p6',
      name: 'Surplus Veteran',
      position: 'MC',
      status: 'Surplus',
      ability: 4.5,
    });
    const activeCover = makePlayer({
      id: 'p7',
      name: 'Active Mid',
      position: 'MC',
      status: 'Rotation',
      ability: 3.2,
    });

    const bench = buildBenchRailPlayers(
      [starter, injured, leagueBanned, cupBanned, backupGk, surplusStar, activeCover],
      [makeSlot('MC', starter)],
      [],
      'Belgian National Division 1',
      9,
    );

    const ids = bench.map((b) => b.player.id);
    assert.ok(!ids.includes('p1'), 'Starter must not appear on bench');
    assert.ok(!ids.includes('p2'), 'Injured player must not appear on bench');
    assert.ok(!ids.includes('p3'), 'League-banned player must not appear on bench');
    assert.equal(bench[0].player.id, 'p5', 'Eligible backup GK must occupy first bench slot');

    const cupEntry = bench.find((b) => b.player.id === 'p4');
    assert.ok(cupEntry, 'Cup-ban-only player must remain eligible for league bench');
    assert.equal(cupEntry.cupBanOnly, true);

    const activeIdx = ids.indexOf('p7');
    const surplusIdx = ids.indexOf('p6');
    assert.ok(
      activeIdx < surplusIdx,
      'Active cover must rank ahead of Surplus player per Surplus Law',
    );
  });

  it('handles unencoded null stamina without NaN and preserves Unrated durability label', () => {
    const starter = makePlayer({ id: 's1', name: 'Starter Striker', position: 'ST', ability: 4.0 });
    const unratedHigh = makePlayer({
      id: 'u1',
      name: 'Unrated Star',
      position: 'MC',
      ability: 3.8,
      attributes: undefined,
    });
    const unratedLow = makePlayer({
      id: 'u2',
      name: 'Unrated Squad',
      position: 'MC',
      ability: 3.2,
      attributes: undefined,
    });

    const bench = buildBenchRailPlayers(
      [starter, unratedLow, unratedHigh],
      [makeSlot('ST', starter)],
      [],
      null,
      9,
    );

    assert.equal(bench.length, 2);
    assert.equal(bench[0].player.id, 'u1');
    assert.equal(bench[0].stamina, null);
    assert.equal(bench[0].durabilityLabel, 'Unrated');
    assert.equal(bench[1].player.id, 'u2');
    assert.equal(bench[1].stamina, null);
    assert.equal(bench[1].durabilityLabel, 'Unrated');
  });
});

describe('resolveCompleteCardColumns', () => {
  it('pads 3-metric presets to 4 unique KPIs while preserving preset order', () => {
    const overviewCols = resolveCompleteCardColumns(['durability', 'dna', 'wage'], 'overview');
    assert.equal(overviewCols.length, 4);
    assert.deepEqual(overviewCols.slice(0, 3), ['durability', 'dna', 'wage']);
    assert.equal(new Set(overviewCols).size, 4);

    const statsCols = resolveCompleteCardColumns(
      ['apps', 'rating', 'goalsXg', 'assistsXa'],
      'stats',
    );
    assert.deepEqual(statsCols, ['apps', 'rating', 'goalsXg', 'assistsXa']);
  });
});

describe('buildPitchTileLensBadge', () => {
  it('renders neutral slate -- badge for Unrated durability without sharpness', () => {
    const unrated = makePlayer({
      id: 'u-lens',
      name: 'Unrated Striker',
      position: 'ST',
      sharpness: undefined,
      attributes: undefined,
    });
    const badge = buildPitchTileLensBadge('status', makeSlot('ST', unrated), 'ip');
    assert.deepEqual(badge, {
      text: '--',
      tone: 'slate',
      ariaLabel: 'Durability unrated',
    });
  });
});
