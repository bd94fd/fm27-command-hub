import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const appSource = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
const scoutTargetSource = readFileSync(
  new URL('./scoutTargetFromPlayer.ts', import.meta.url),
  'utf8'
);
const summariesSource = readFileSync(
  new URL('../hooks/useCampaignSummaries.ts', import.meta.url),
  'utf8'
);

test('App shell imports display and summary helpers without the heavy squad engines', () => {
  // The shell is App.tsx plus the hooks it imports directly; display formatting
  // now lives in the scout-target builder and the league summary in the
  // campaign summaries hook.
  assert.match(scoutTargetSource, /from '\.\/displayValue'/);
  assert.match(summariesSource, /from '\.\.\/utils\/competitiveSummary'/);
  assert.doesNotMatch(summariesSource, /from '\.\.\/utils\/clubFinances'/);
  assert.doesNotMatch(appSource, /from '\.\/utils\/squadViewHelpers'/);
  assert.doesNotMatch(appSource, /from '\.\/utils\/fmSyncEngine'/);
});

test('R148: SharedReportView stays lazy and ingest-only helpers load dynamically', () => {
  const overlaysSource = readFileSync(
    new URL('../components/shell/AppOverlays.tsx', import.meta.url),
    'utf8'
  );
  const ingestSource = readFileSync(
    new URL('../hooks/useFmFileIngest.ts', import.meta.url),
    'utf8'
  );
  const shareModalSource = readFileSync(
    new URL('../components/ShareReportModal.tsx', import.meta.url),
    'utf8'
  );

  assert.match(overlaysSource, /const SharedReportView = lazy\(/);
  assert.match(shareModalSource, /buildFinancesPanelFromSave/);
  assert.doesNotMatch(ingestSource, /^import\s+\{[^}]*assertValidDecodedFmSavePayload/m);
  assert.doesNotMatch(ingestSource, /^import\s+\{[^}]*recordFm27BuildRun/m);
  assert.doesNotMatch(ingestSource, /^import\s+\{[^}]*compressImageFile/m);
});

test('R152: src/index.css loads only latin and latin-ext font subsets without cyrillic, greek, or vietnamese woff2', () => {
  const indexCss = readFileSync(new URL('../index.css', import.meta.url), 'utf8');

  assert.doesNotMatch(indexCss, /@import\s+["']@fontsource-variable\/plus-jakarta-sans["']/);
  assert.doesNotMatch(indexCss, /@import\s+["']@fontsource-variable\/jetbrains-mono["']/);
  assert.match(indexCss, /@import\s+["']@fontsource-variable\/outfit["'];/);

  assert.match(indexCss, /plus-jakarta-sans-latin-ext-wght-normal\.woff2/);
  assert.match(indexCss, /plus-jakarta-sans-latin-wght-normal\.woff2/);
  assert.match(indexCss, /jetbrains-mono-latin-ext-wght-normal\.woff2/);
  assert.match(indexCss, /jetbrains-mono-latin-wght-normal\.woff2/);

  assert.doesNotMatch(indexCss, /cyrillic|greek|vietnamese/i);
});
