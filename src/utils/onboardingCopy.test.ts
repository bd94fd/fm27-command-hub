import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NAV_TABS } from './navigationUrl';
import {
  DECODE_HELP,
  FAST_SYNC_HELP,
  FIRST_TASKS,
  ONBOARDING_INTRO,
  ONBOARDING_STEPS,
  ONBOARDING_UPLOAD_HELPER,
  SAVE_FILE_FALLBACK,
  SAVE_FILE_LOCATIONS,
  SQUAD_VIEW_EXPORT_STEPS,
} from './onboardingCopy';

const readSrc = (relPath: string) => fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');

test('the first-run steps read in the order a new user needs them', () => {
  assert.deepEqual(
    ONBOARDING_STEPS.map((step) => step.id),
    ['find', 'import', 'wait'],
  );
  for (const step of ONBOARDING_STEPS) {
    assert.ok(step.title.length > 0 && step.title.length <= 40, step.id);
    assert.ok(step.body.length > 0 && step.body.length <= 200, step.id);
  }
});

test('the save file locations name the folder a user has to open', () => {
  assert.deepEqual(
    SAVE_FILE_LOCATIONS.map((location) => location.platform),
    ['Windows', 'Mac'],
  );
  for (const location of SAVE_FILE_LOCATIONS) {
    assert.match(location.path, /Football Manager 27/);
    assert.match(location.path, /games$/);
  }
  assert.match(SAVE_FILE_FALLBACK, /\.fm/);
});

test('the first-run copy explains the file, the privacy choice and the next tap', () => {
  const copy = [
    ONBOARDING_INTRO,
    ...ONBOARDING_STEPS.flatMap((step) => [step.title, step.body]),
    ...Object.values(DECODE_HELP),
    FAST_SYNC_HELP,
    ...FIRST_TASKS.flatMap((task) => [task.label, task.hint]),
  ].join(' ');
  assert.match(copy, /save/);
  assert.match(copy, /device|browser/);
  assert.match(copy, /nothing is uploaded|never uploaded/);
  assert.match(copy, /deleted afterwards/);
});

test('the first-run copy drops the shorthand that only existing users understood', () => {
  const copy = [
    ONBOARDING_INTRO,
    ...ONBOARDING_STEPS.flatMap((step) => [step.title, step.body]),
    ...Object.values(DECODE_HELP),
    FAST_SYNC_HELP,
    ...FIRST_TASKS.flatMap((task) => [task.label, task.hint]),
  ].join(' ');
  for (const jargon of [
    'IP/OOP',
    'Club DNA',
    'Playbook v2.0',
    'Render',
    'dual-phase',
    'utilise',
    'leverage',
    'facilitate',
    'in order to',
  ]) {
    assert.doesNotMatch(copy, new RegExp(jargon.replace(/[/.]/g, '\\$&'), 'i'), jargon);
  }
});

test('every first task points at a tab that exists', () => {
  const seen = new Set<string>();
  for (const task of FIRST_TASKS) {
    assert.ok((NAV_TABS as readonly string[]).includes(task.tab), task.tab);
    assert.ok(!seen.has(task.tab), `duplicate tab ${task.tab}`);
    seen.add(task.tab);
    assert.ok(task.label.length > 0 && task.label.length <= 40);
  }
  assert.deepEqual([...seen], ['squad', 'tactics', 'recruitment']);
});

test('the Hub renders the first-run copy instead of its own hardcoded pitch', () => {
  const hub = readSrc('src/components/AutoSyncWorkspace.tsx');
  const onboardingCard = readSrc('src/components/analyst/HubOnboardingCard.tsx');
  const app = readSrc('src/components/shell/AppMainContent.tsx');

  assert.match(hub, /<HubOnboardingCard/);
  assert.match(onboardingCard, /ONBOARDING_TITLE/);
  assert.match(onboardingCard, /ONBOARDING_STEPS\.map/);
  assert.match(onboardingCard, /sm:grid-cols-3/);
  assert.match(onboardingCard, /SAVE_FILE_LOCATIONS\.map/);
  assert.match(onboardingCard, /FIRST_TASKS\.map/);
  assert.doesNotMatch(onboardingCard, /onNavigate/);
  assert.match(onboardingCard, /<summary[\s\S]{0,200}Where is my save file\?/);
  assert.match(onboardingCard, /<summary[\s\S]{0,200}How to export a squad view<\/span>/);
  assert.match(onboardingCard, /<summary[\s\S]{0,200}Import &amp; privacy options/);
  assert.match(onboardingCard, /Import \.fm Save or Squad View/);
  assert.match(ONBOARDING_INTRO, /\.fm/);
  assert.match(ONBOARDING_INTRO, /\.html/);
  assert.match(ONBOARDING_INTRO, /\.rtf/);
  assert.match(ONBOARDING_INTRO, /\.csv/);
  assert.doesNotMatch(ONBOARDING_INTRO, /Ctrl\+P/i);
  assert.doesNotMatch(ONBOARDING_UPLOAD_HELPER, /Ctrl\+P/i);
  assert.doesNotMatch(ONBOARDING_STEPS.map((s) => `${s.title} ${s.body}`).join(' '), /Ctrl\+P/i);
  assert.match(SQUAD_VIEW_EXPORT_STEPS.join(' '), /Ctrl\+P/);
  assert.match(ONBOARDING_STEPS[2].body, /Squad views load instantly/i);
  assert.match(ONBOARDING_STEPS[2].body, /panel by panel/i);
  const composer = readSrc('src/components/analyst/AnalystComposer.tsx');
  assert.doesNotMatch(composer, /Ctrl\+P/i);
  assert.match(hub, /FIRST_TASKS\.map/);
  assert.match(hub, /onNavigate\?\.\(task\.tab\)/);
  assert.match(hub, /mobileHubView === 'finances'/);
  assert.match(hub, /mobileHubView === 'data'/);
  assert.match(hub, /mobileHubView === 'journey'/);
  assert.match(app, /onNavigate=\{onSelectTab\}/);
  assert.doesNotMatch(hub, /500-target Club DNA scouting/);
  assert.doesNotMatch(hub, /dual-phase IP\/OOP pitch/);
});

test('user-facing status and sync copy avoids internal decoder and QA jargon', () => {
  const clearData = readSrc('src/hooks/useClearAllData.ts');
  const baseline = readSrc('src/components/shell/ClubBaselineStrip.tsx');
  const proofCard = readSrc('src/components/LiveFmSaveProofCard.tsx');
  const governance = readSrc('src/components/ClubGovernanceBanner.tsx');
  const workspace = readSrc('src/components/AutoSyncWorkspace.tsx');

  assert.match(clearData, /All saved data and cached snapshots cleared\./);
  assert.doesNotMatch(clearData, /ready to test fresh/i);

  assert.match(baseline, /Live save data · FM27 \$\{VERIFIED_FM27_PATCH_LABEL\}/);
  assert.doesNotMatch(baseline, /Zero Mock Baseline|Decoded locally via fmsave/i);

  assert.match(proofCard, /departed player.*removed\s+on sync:/);
  assert.match(proofCard, /Load timings/);
  assert.match(proofCard, /No squad players found for this club\./);
  assert.match(proofCard, /Decoded save data \(loaded locally in your browser\):/);
  assert.doesNotMatch(
    proofCard,
    /UID-first hydration|Decode Timings|No players extracted for club UID|Raw decoded output from local fmsave/i,
  );

  assert.match(governance, /Not recorded in this save/);
  assert.doesNotMatch(governance, /Strict auto-extract mode/i);

  assert.match(workspace, /Save Data Check:/);
  assert.match(workspace, /Some club details could not be read/);
  assert.doesNotMatch(workspace, /Pre-Flight Payload Check|Core Fields Failed Extraction/i);
});
