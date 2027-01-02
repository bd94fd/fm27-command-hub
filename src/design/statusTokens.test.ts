import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  STATUS_PILL_CAPS,
  STATUS_PRIORITY,
  STATUS_TONE_CLASSES,
  attrColorClass,
  getAssignedSlotTone,
  getAvailabilityTone,
  getClubDnaFitTone,
  getCountAwareTone,
  getDurabilityTone,
  getMetaTierTone,
  getPhysicalScoreTone,
  getPhysicalTierTone,
  getPositionalDepthCountTone,
  getPositionalDepthTone,
  getPpgTone,
  getRenewalRiskTone,
  getRoleFitTone,
  getSignedMetricTone,
  getSignedWageRoomTone,
  getStaffStarSuitabilityTone,
  getStatusBadgeClass,
  getStatusInteractiveBadgeClass,
  getStatusTextClass,
  getTransferVerdictTone,
  mapLegacyColorToSemanticTone,
  partitionStatusPills,
  type PrioritizedStatusPill,
  type SemanticTone,
} from './statusTokens';

const DISALLOWED_HUE_RE = /\b(?:purple|indigo|cyan|orange|violet|fuchsia|pink|teal)-/;

describe('statusTokens (R192 semantic status registry)', () => {
  it('restricts all 5 semantic tones to rose, amber, emerald, sky, and slate only', () => {
    const tones: SemanticTone[] = ['critical', 'warning', 'positive', 'info', 'neutral'];
    for (const tone of tones) {
      const style = STATUS_TONE_CLASSES[tone];
      assert.equal(getStatusBadgeClass(tone), style.badge);
      assert.equal(getStatusInteractiveBadgeClass(tone), style.interactiveBadge);
      assert.equal(getStatusTextClass(tone), style.text);
      for (const value of [style.badge, style.interactiveBadge, style.text, style.dot]) {
        assert.doesNotMatch(value, DISALLOWED_HUE_RE);
      }
    }
    assert.match(getStatusBadgeClass('critical'), /rose-/);
    assert.match(getStatusBadgeClass('warning'), /amber-/);
    assert.match(getStatusBadgeClass('positive'), /emerald-/);
    assert.match(getStatusBadgeClass('info'), /sky-/);
    assert.match(getStatusBadgeClass('neutral'), /slate-/);
  });

  it('maps availability states consistently (Injured/Banned -> critical rose, Loan/Trial -> info sky)', () => {
    assert.equal(getAvailabilityTone('banned'), 'critical');
    assert.equal(getAvailabilityTone('injured'), 'critical');
    assert.equal(getAvailabilityTone('surplus'), 'critical');
    assert.equal(getAvailabilityTone('cup-ban'), 'warning');
    assert.equal(getAvailabilityTone('loan'), 'info');
    assert.equal(getAvailabilityTone('trial'), 'info');
    assert.equal(getAvailabilityTone('available'), 'positive');
  });

  it('maps transfer verdicts onto the 4 semantic hues + neutral slate', () => {
    assert.equal(getTransferVerdictTone('Sell / Transfer List'), 'critical');
    assert.equal(getTransferVerdictTone('Replace Before Selling'), 'warning');
    assert.equal(getTransferVerdictTone('Let Expire'), 'warning');
    assert.equal(getTransferVerdictTone('Renew Now'), 'positive');
    assert.equal(getTransferVerdictTone('Protect Youth Asset'), 'info');
    assert.equal(getTransferVerdictTone('Loan Out'), 'info');
    assert.equal(getTransferVerdictTone('Hold'), 'neutral');
  });

  it('maps durability tiers, renewal risks, meta tiers, and legacy hues deterministically', () => {
    assert.equal(getDurabilityTone('Ironman'), 'positive');
    assert.equal(getDurabilityTone('Reliable'), 'info');
    assert.equal(getDurabilityTone('Manage Load'), 'warning');
    assert.equal(getDurabilityTone('Fragile'), 'critical');

    assert.equal(getRenewalRiskTone('Expiring Soon'), 'critical');
    assert.equal(getRenewalRiskTone('Monitor'), 'warning');
    assert.equal(getRenewalRiskTone('Secure'), 'positive');

    assert.equal(getMetaTierTone('Elite'), 'positive');
    assert.equal(getMetaTierTone('Strong'), 'info');
    assert.equal(getMetaTierTone('Solid'), 'neutral');
    assert.equal(getMetaTierTone('Unrated'), 'neutral');
    assert.equal(getMetaTierTone('Below Par'), 'warning');

    assert.equal(mapLegacyColorToSemanticTone('rose'), 'critical');
    assert.equal(mapLegacyColorToSemanticTone('amber'), 'warning');
    assert.equal(mapLegacyColorToSemanticTone('orange'), 'warning');
    assert.equal(mapLegacyColorToSemanticTone('emerald'), 'positive');
    assert.equal(mapLegacyColorToSemanticTone('sky'), 'info');
    assert.equal(mapLegacyColorToSemanticTone('indigo'), 'info');
    assert.equal(mapLegacyColorToSemanticTone('cyan'), 'info');
    assert.equal(mapLegacyColorToSemanticTone('purple'), 'info');
    assert.equal(mapLegacyColorToSemanticTone('slate'), 'neutral');
  });

  it('partitions pills by urgency priority and enforces card (2) and modal header (3) caps', () => {
    assert.equal(STATUS_PILL_CAPS.card, 2);
    assert.equal(STATUS_PILL_CAPS.modalHeader, 3);

    const pills: PrioritizedStatusPill[] = [
      {
        id: 'meta',
        label: 'Meta 74',
        ariaLabel: 'Meta 74',
        tone: 'neutral',
        priority: STATUS_PRIORITY.secondaryMeta,
      },
      {
        id: 'loan',
        label: 'On Loan',
        ariaLabel: 'On Loan',
        tone: 'info',
        priority: STATUS_PRIORITY.availabilityInfo,
      },
      {
        id: 'contract',
        label: 'Exp 2026',
        ariaLabel: 'Expiring 2026',
        tone: 'critical',
        priority: STATUS_PRIORITY.contractCritical,
      },
      {
        id: 'inj',
        label: 'Injured',
        ariaLabel: 'Injured',
        tone: 'critical',
        priority: STATUS_PRIORITY.availabilityCritical,
      },
      {
        id: 'verdict',
        label: 'Renew Now',
        ariaLabel: 'Renew Now',
        tone: 'positive',
        priority: STATUS_PRIORITY.verdictOrFit,
      },
    ];

    const cardSplit = partitionStatusPills(pills, STATUS_PILL_CAPS.card);
    assert.deepEqual(
      cardSplit.visible.map((p) => p.id),
      ['inj', 'contract'],
    );
    assert.deepEqual(
      cardSplit.overflow.map((p) => p.id),
      ['verdict', 'loan', 'meta'],
    );

    const modalSplit = partitionStatusPills(pills, STATUS_PILL_CAPS.modalHeader);
    assert.deepEqual(
      modalSplit.visible.map((p) => p.id),
      ['inj', 'contract', 'verdict'],
    );
    assert.deepEqual(
      modalSplit.overflow.map((p) => p.id),
      ['loan', 'meta'],
    );

    const zeroSplit = partitionStatusPills(pills, -2);
    assert.deepEqual(zeroSplit.visible, []);
    assert.equal(zeroSplit.overflow.length, 5);
  });

  it('preserves input order when two pills share the same priority', () => {
    const pills: PrioritizedStatusPill[] = [
      { id: 'first', label: 'First', ariaLabel: 'First', tone: 'info', priority: 50 },
      { id: 'second', label: 'Second', ariaLabel: 'Second', tone: 'info', priority: 50 },
    ];
    const split = partitionStatusPills(pills, 2);
    assert.deepEqual(
      split.visible.map((p) => p.id),
      ['first', 'second'],
    );
    assert.deepEqual(split.overflow, []);
  });

  it('R877: maps Club DNA Fit score bands to canonical semantic tones', () => {
    assert.equal(getClubDnaFitTone(100), 'positive');
    assert.equal(getClubDnaFitTone(80), 'positive');
    assert.equal(getClubDnaFitTone(79), 'info');
    assert.equal(getClubDnaFitTone(65), 'info');
    assert.equal(getClubDnaFitTone(64), 'warning');
    assert.equal(getClubDnaFitTone(50), 'warning');
    assert.equal(getClubDnaFitTone(49), 'critical');
    assert.equal(getClubDnaFitTone(0), 'critical');
    assert.equal(getClubDnaFitTone(null), 'neutral');
    assert.equal(getClubDnaFitTone(undefined), 'neutral');
    assert.equal(getClubDnaFitTone(Number.NaN), 'neutral');
  });

  it('R877: maps staff star suitability ratings to canonical semantic tones', () => {
    assert.equal(getStaffStarSuitabilityTone(5.0), 'positive');
    assert.equal(getStaffStarSuitabilityTone(4.5), 'positive');
    assert.equal(getStaffStarSuitabilityTone(4.4), 'info');
    assert.equal(getStaffStarSuitabilityTone(3.5), 'info');
    assert.equal(getStaffStarSuitabilityTone(3.4), 'neutral');
    assert.equal(getStaffStarSuitabilityTone(1.0), 'neutral');
    assert.equal(getStaffStarSuitabilityTone(null), 'neutral');
    assert.equal(getStaffStarSuitabilityTone(undefined), 'neutral');
    assert.equal(getStaffStarSuitabilityTone(Number.NaN), 'neutral');
  });

  it('R930: maps Physical tier labels and numeric scores to canonical semantic tones', () => {
    assert.equal(getPhysicalTierTone('Elite'), 'positive');
    assert.equal(getPhysicalTierTone('Strong'), 'info');
    assert.equal(getPhysicalTierTone('Average'), 'neutral');
    assert.equal(getPhysicalTierTone('Below Par'), 'warning');
    assert.equal(getPhysicalTierTone('Unrated'), 'neutral');
    assert.equal(getPhysicalTierTone(null), 'neutral');
    assert.equal(getPhysicalTierTone(undefined), 'neutral');

    assert.equal(getPhysicalScoreTone(90), 'positive');
    assert.equal(getPhysicalScoreTone(72), 'positive');
    assert.equal(getPhysicalScoreTone(71), 'info');
    assert.equal(getPhysicalScoreTone(58), 'info');
    assert.equal(getPhysicalScoreTone(57), 'neutral');
    assert.equal(getPhysicalScoreTone(45), 'neutral');
    assert.equal(getPhysicalScoreTone(44), 'warning');
    assert.equal(getPhysicalScoreTone(0), 'warning');
    assert.equal(getPhysicalScoreTone(null), 'neutral');
    assert.equal(getPhysicalScoreTone(undefined), 'neutral');
    assert.equal(getPhysicalScoreTone(Number.NaN), 'neutral');
  });

  it('R937: maps role fit percentages to canonical semantic tones', () => {
    assert.equal(getRoleFitTone(100), 'positive');
    assert.equal(getRoleFitTone(80), 'positive');
    assert.equal(getRoleFitTone(79), 'info');
    assert.equal(getRoleFitTone(65), 'info');
    assert.equal(getRoleFitTone(64), 'warning');
    assert.equal(getRoleFitTone(0), 'warning');
    assert.equal(getRoleFitTone(null), 'neutral');
    assert.equal(getRoleFitTone(undefined), 'neutral');
    assert.equal(getRoleFitTone(Number.NaN), 'neutral');
  });

  it('R978: maps signed wage room, PPG bands, signed metrics, assigned slots, and count-aware tones', () => {
    // Signed wage room
    assert.equal(getSignedWageRoomTone(5000), 'positive');
    assert.equal(getSignedWageRoomTone(0), 'neutral');
    assert.equal(getSignedWageRoomTone(-200), 'critical');
    assert.equal(getSignedWageRoomTone(null), 'neutral');
    assert.equal(getSignedWageRoomTone(undefined), 'neutral');
    assert.equal(getSignedWageRoomTone(Number.NaN), 'neutral');

    // PPG bands
    assert.equal(getPpgTone(2.35), 'positive');
    assert.equal(getPpgTone(1.8), 'positive');
    assert.equal(getPpgTone(1.79), 'info');
    assert.equal(getPpgTone(1.3), 'info');
    assert.equal(getPpgTone(1.29), 'warning');
    assert.equal(getPpgTone(1.0), 'warning');
    assert.equal(getPpgTone(0.99), 'critical');
    assert.equal(getPpgTone(0), 'critical');
    assert.equal(getPpgTone(null), 'neutral');
    assert.equal(getPpgTone(undefined), 'neutral');
    assert.equal(getPpgTone(Number.NaN), 'neutral');

    // Signed metrics (e.g. competitive xGD)
    assert.equal(getSignedMetricTone(0.42), 'positive');
    assert.equal(getSignedMetricTone(0), 'neutral');
    assert.equal(getSignedMetricTone(-0.35), 'critical');
    assert.equal(getSignedMetricTone(null), 'neutral');
    assert.equal(getSignedMetricTone(undefined), 'neutral');
    assert.equal(getSignedMetricTone(Number.NaN), 'neutral');

    // Assigned slot (e.g. penalty taker)
    assert.equal(getAssignedSlotTone('B. Saka'), 'positive');
    assert.equal(getAssignedSlotTone('Unassigned'), 'warning');
    assert.equal(getAssignedSlotTone('  unassigned  '), 'warning');
    assert.equal(getAssignedSlotTone(''), 'warning');
    assert.equal(getAssignedSlotTone('   '), 'warning');
    assert.equal(getAssignedSlotTone(null), 'warning');
    assert.equal(getAssignedSlotTone(undefined), 'warning');

    // Count-aware zero downgrade & positional depth companion
    assert.equal(getCountAwareTone(3, 'critical'), 'critical');
    assert.equal(getCountAwareTone(1, 'warning'), 'warning');
    assert.equal(getCountAwareTone(0, 'critical'), 'neutral');
    assert.equal(getCountAwareTone(0, 'warning'), 'neutral');
    assert.equal(getCountAwareTone(0, 'positive'), 'neutral');
    assert.equal(getCountAwareTone(-1, 'critical'), 'neutral');
    assert.equal(getCountAwareTone(null, 'critical'), 'neutral');
    assert.equal(getCountAwareTone(undefined, 'warning'), 'neutral');
    assert.equal(getCountAwareTone(Number.NaN, 'positive'), 'neutral');

    assert.equal(getPositionalDepthTone('Need Signing'), 'critical');
    assert.equal(getPositionalDepthCountTone('Need Signing', 2), 'critical');
    assert.equal(getPositionalDepthCountTone('Need Signing', 0), 'neutral');
    assert.equal(getPositionalDepthCountTone('Promote Internal', 1), 'positive');
    assert.equal(getPositionalDepthCountTone('Promote Internal', 0), 'neutral');
    assert.equal(getPositionalDepthCountTone('Succession Gap', 1), 'info');
    assert.equal(getPositionalDepthCountTone('Succession Gap', 0), 'neutral');
    assert.equal(getPositionalDepthCountTone('Overstocked', 1), 'warning');
    assert.equal(getPositionalDepthCountTone('Overstocked', 0), 'neutral');
  });

  it('R983: attrColorClass maps 1-20 attribute tiers and null values to approved semantic classes', () => {
    assert.equal(attrColorClass(null), 'text-slate-400');
    assert.equal(attrColorClass(20), 'text-emerald-300 font-bold');
    assert.equal(attrColorClass(16), 'text-emerald-300 font-bold');
    assert.equal(attrColorClass(15), 'text-sky-300 font-semibold');
    assert.equal(attrColorClass(13), 'text-sky-300 font-semibold');
    assert.equal(attrColorClass(12), 'text-amber-200');
    assert.equal(attrColorClass(10), 'text-amber-200');
    assert.equal(attrColorClass(9), 'text-slate-400');
    assert.equal(attrColorClass(1), 'text-slate-400');
  });
});
