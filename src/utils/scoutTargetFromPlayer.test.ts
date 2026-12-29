import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveTargetContractExpiryMonths } from './contractExpiryHelper';
import { formatTargetContractSummary } from './recruitmentHelpers';
import { buildScoutTargetFromPlayer } from './scoutTargetFromPlayer';
import type { ShortlistTargetAdvice } from './shortlistAdviceEngine';
import { isShortlistBosman6m, isShortlistExpiring12m } from './shortlistFilterEngine';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';

const player = (overrides: Partial<PlayerRecord> = {}): PlayerRecord =>
  ({
    id: 'p1',
    uid: 42,
    name: 'René Vanden Borre',
    age: 23,
    nation: 'Belgium',
    position: 'GK',
    wagePw: 1250,
    expires: '30/06/2028',
    contractExpiryMonths: 20,
    ...overrides,
  }) as PlayerRecord;

const target = (overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget =>
  ({
    uid: 42,
    name: 'René Vanden Borre',
    age: 23,
    nationality: 'Belgium',
    primaryPosition: 'GK',
    isFreeAgent: false,
    contractExpiryMonths: 20,
    expires: '30/06/2028',
    demandedWageEur: 1250,
    ...overrides,
  }) as RecruitmentTarget;

test('a player already in the scout pool keeps that pool entry', () => {
  const pooled = target({ name: 'René Vanden Borre', scoutBadges: [] });
  const result = buildScoutTargetFromPlayer(player(), [pooled]);
  assert.equal(result, pooled, 'the pool row is reused, not rebuilt');
});

test('the pool is matched by uid even when the name differs', () => {
  const pooled = target({ uid: 42, name: 'R. Vanden Borre' });
  assert.equal(buildScoutTargetFromPlayer(player(), [pooled]), pooled);
});

test('the pool is matched by name when the player has no uid', () => {
  const pooled = target({ uid: 999, name: '  rené vanden borre  ' });
  const result = buildScoutTargetFromPlayer(player({ uid: undefined }), [pooled]);
  assert.equal(result, pooled);
});

test('an unmatched player becomes a scout target built from the squad row', () => {
  const result = buildScoutTargetFromPlayer(player(), []);
  assert.equal(result.uid, 42);
  assert.equal(result.name, 'René Vanden Borre');
  assert.equal(result.age, 23);
  assert.equal(result.nationality, 'Belgium');
  assert.equal(result.primaryPosition, 'GK');
  assert.equal(result.contractExpiryMonths, 20);
  assert.equal(result.expires, '30/06/2028');
  assert.equal(result.demandedWageEur, 1250);
  assert.equal(result.isFreeAgent, false);
});

test('a player on zero wage without free-agent expiry text is not marked as a free agent', () => {
  const result = buildScoutTargetFromPlayer(player({ wagePw: 0 }), []);
  assert.equal(result.isFreeAgent, false);
});

test('a player with a free-transfer expiry counts as a free agent', () => {
  const result = buildScoutTargetFromPlayer(player({ expires: 'Free transfer' }), []);
  assert.equal(result.isFreeAgent, true);
});

test('a missing expiry does not fabricate a zero or six-month contract length when saveDate is omitted', () => {
  const result = buildScoutTargetFromPlayer(player({ contractExpiryMonths: undefined }), []);
  assert.equal(result.contractExpiryMonths, -1);
});

test('a player with no uid falls back to zero so the row still renders', () => {
  const result = buildScoutTargetFromPlayer(player({ uid: undefined }), []);
  assert.equal(result.uid, 0);
});

test('R859: a uid 0 squad player does not match an unrelated uid 0 scout pool entry and falls back to name', () => {
  const unrelatedPoolEntry = target({ uid: 0, name: 'Unrelated Striker', primaryPosition: 'ST' });
  const sameNamePoolEntry = target({ uid: 0, name: 'Squad Midfielder', primaryPosition: 'M (C)' });
  const squadMid = player({
    uid: 0,
    name: 'Squad Midfielder',
    position: 'M (C)',
    wagePw: 0,
    expires: '30/06/2028',
    contractExpiryMonths: undefined,
  });

  const unmatched = buildScoutTargetFromPlayer(squadMid, [unrelatedPoolEntry]);
  assert.notEqual(unmatched, unrelatedPoolEntry);
  assert.equal(unmatched.name, 'Squad Midfielder');
  assert.equal(unmatched.isFreeAgent, false);
  assert.equal(unmatched.contractExpiryMonths, -1);

  const matchedByName = buildScoutTargetFromPlayer(squadMid, [
    unrelatedPoolEntry,
    sameNamePoolEntry,
  ]);
  assert.equal(matchedByName, sameNamePoolEntry);
});

test('R906: buildScoutTargetFromPlayer derives missing contractExpiryMonths from expires + saveDate and avoids false Bosman classification', () => {
  const multiYearPlayer = player({
    expires: '2029-06-30',
    contractExpiryMonths: undefined,
  });

  const asAdvice = (t: RecruitmentTarget): ShortlistTargetAdvice =>
    ({
      target: t,
      budget: { dealRoute: t.isFreeAgent ? 'free_agent' : 'transfer_fee' },
    }) as ShortlistTargetAdvice;

  // Without saveDate: falls back to -1 (unknown), never Bosman or Expiring <= 1m
  const withoutSaveDate = buildScoutTargetFromPlayer(multiYearPlayer, []);
  assert.equal(withoutSaveDate.contractExpiryMonths, -1);
  assert.equal(resolveTargetContractExpiryMonths(withoutSaveDate), null);
  assert.equal(formatTargetContractSummary(withoutSaveDate).primaryLabel, 'Contract Unknown');
  assert.equal(isShortlistBosman6m(asAdvice(withoutSaveDate)), false);
  assert.equal(isShortlistExpiring12m(asAdvice(withoutSaveDate)), false);

  // With saveDate: derives accurate remaining months from expires
  const withSaveDate = buildScoutTargetFromPlayer(multiYearPlayer, [], '2026-10-01');
  assert.equal(withSaveDate.contractExpiryMonths, 33);
  assert.equal(resolveTargetContractExpiryMonths(withSaveDate), 33);
  assert.equal(formatTargetContractSummary(withSaveDate).primaryLabel, 'Expiring <= 33m');
  assert.equal(isShortlistBosman6m(asAdvice(withSaveDate)), false);
  assert.equal(isShortlistExpiring12m(asAdvice(withSaveDate)), false);

  // With saveDate and imminent 4-month expiry: matches Bosman & Expiring 12m accurately
  const expiringPlayer = player({
    expires: '2027-06-30',
    contractExpiryMonths: undefined,
  });
  const expiringTarget = buildScoutTargetFromPlayer(expiringPlayer, [], '2027-03-01');
  assert.equal(expiringTarget.contractExpiryMonths, 4);
  assert.equal(resolveTargetContractExpiryMonths(expiringTarget), 4);
  assert.equal(formatTargetContractSummary(expiringTarget).primaryLabel, 'Expiring <= 4m');
  assert.equal(isShortlistBosman6m(asAdvice(expiringTarget)), true);
  assert.equal(isShortlistExpiring12m(asAdvice(expiringTarget)), true);

  // Explicit 0 contractExpiryMonths with a valid imminent expires date is preserved
  const explicitZero = buildScoutTargetFromPlayer(
    player({ expires: '2027-06-30', contractExpiryMonths: 0 }),
    [],
    '2027-06-15',
  );
  assert.equal(explicitZero.contractExpiryMonths, 0);
  assert.equal(resolveTargetContractExpiryMonths(explicitZero), 1);
  assert.equal(formatTargetContractSummary(explicitZero).primaryLabel, 'Expiring <= 1m');
});
