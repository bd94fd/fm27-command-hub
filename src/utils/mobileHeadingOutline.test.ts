import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const tacticalWarRoomSource = readFileSync(
  new URL('../components/TacticalWarRoom.tsx', import.meta.url),
  'utf8'
);
const recruitmentHeaderSource = readFileSync(
  new URL('../components/recruitment/RecruitmentHeader.tsx', import.meta.url),
  'utf8'
);
const squadAnalyticsTableSource = readFileSync(
  new URL('../components/SquadAnalyticsTable.tsx', import.meta.url),
  'utf8'
);
const a11yAuditSource = readFileSync(
  new URL('../../scripts/a11y-audit.mjs', import.meta.url),
  'utf8'
);

test('TacticalWarRoom renders a persistent sr-only h2 driven by subTab while preserving mobile drawers', () => {
  assert.match(tacticalWarRoomSource, /const tacticsSectionTitle =/);
  assert.match(tacticalWarRoomSource, /'Tactics: Match Prep'/);
  assert.match(tacticalWarRoomSource, /'Tactics: Set Pieces'/);
  assert.match(tacticalWarRoomSource, /'Tactics: Pitch XI'/);
  assert.match(
    tacticalWarRoomSource,
    /<div className="space-y-2\.5 sm:space-y-4">\s*<h2 className="sr-only">\{tacticsSectionTitle\}<\/h2>/
  );
  assert.match(
    tacticalWarRoomSource,
    /className=\{showMobileLastMatch \? 'block' : 'hidden md:block'\}/
  );
});

test('RecruitmentHeader exposes a mobile sr-only h2 only when showMobileStrategy is false using a shared title', () => {
  assert.match(recruitmentHeaderSource, /const sectionTitle = 'Transfers & Audit';/);
  assert.match(
    recruitmentHeaderSource,
    /\{!showMobileStrategy && <h2 className="sr-only md:hidden">\{sectionTitle\}<\/h2>\}/
  );
  assert.match(
    recruitmentHeaderSource,
    /<span className="sm:hidden">\{sectionTitle\}<\/span>/
  );
});

test('SquadAnalyticsTable exposes a mobile sr-only h2 above the desktop header row using a shared club-aware title', () => {
  assert.match(
    squadAnalyticsTableSource,
    /const sectionTitle =\s*clubName && clubName !== '--' \? `\$\{clubName\} Squad` : 'Squad Database';/
  );
  assert.match(
    squadAnalyticsTableSource,
    /<h2 className="sr-only sm:hidden">\{sectionTitle\}<\/h2>\s*<div className="hidden sm:flex items-center justify-between sm:justify-start/
  );
});

test('scripts/a11y-audit.mjs checks heading outline order across first-run and loaded-save audits', () => {
  assert.match(a11yAuditSource, /async function runHeadingOutlineChecks\(/);
  assert.match(a11yAuditSource, /h1, h2, h3, h4, h5, h6/);
  assert.match(a11yAuditSource, /aria-hidden="true"/);
  assert.match(a11yAuditSource, /display === 'none'/);
  assert.match(a11yAuditSource, /visibility === 'hidden'/);
  assert.match(a11yAuditSource, /current\.level > prev\.level \+ 1/);
  assert.match(
    a11yAuditSource,
    /await runHeadingOutlineChecks\(\s*client,\s*\{\s*profile: profileName,\s*screen: 'first run'\s*\},\s*results,?\s*\)/
  );
  assert.match(a11yAuditSource, /await runHeadingOutlineChecks\(client, label, results\);/);
});
