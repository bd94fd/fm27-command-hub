import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const tacticalWarRoomSource = readFileSync(
  new URL('../components/TacticalWarRoom.tsx', import.meta.url),
  'utf8',
);
const recruitmentHeaderSource = readFileSync(
  new URL('../components/recruitment/RecruitmentHeader.tsx', import.meta.url),
  'utf8',
);
const squadAnalyticsTableSource = readFileSync(
  new URL('../components/SquadAnalyticsTable.tsx', import.meta.url),
  'utf8',
);
const a11yAuditSource = readFileSync(
  new URL('../../scripts/a11y-audit.mjs', import.meta.url),
  'utf8',
);
const headingHierarchySource = readFileSync(
  new URL('../../scripts/lib/heading-hierarchy.mjs', import.meta.url),
  'utf8',
);

test('TacticalWarRoom renders a visible desktop SectionHeading h1 driven by subTab while preserving mobile drawers', () => {
  assert.match(tacticalWarRoomSource, /const tacticsSectionTitle =/);
  assert.match(tacticalWarRoomSource, /'Tactics: Match Prep'/);
  assert.match(tacticalWarRoomSource, /'Tactics: Set Pieces'/);
  assert.match(tacticalWarRoomSource, /'Tactics: Pitch XI'/);
  assert.match(
    tacticalWarRoomSource,
    /<SectionHeading[\s\S]*?level=\{1\}[\s\S]*?scale="section"[\s\S]*?>\s*\{tacticsSectionTitle\}\s*<\/SectionHeading>/,
  );
  assert.doesNotMatch(
    tacticalWarRoomSource,
    /<SectionHeading level=\{1\} scale="page" className="sr-only">/,
  );
  assert.match(
    tacticalWarRoomSource,
    /className=\{\s*showMobileLastMatch \? 'block' : 'hidden desktop-shell:block'\s*\}/,
  );
});

test('RecruitmentHeader exposes a mobile sr-only h1 via SectionHeading only when showMobileStrategy is false using a shared title', () => {
  assert.match(recruitmentHeaderSource, /const sectionTitle = 'Transfers & Audit';/);
  assert.match(
    recruitmentHeaderSource,
    /\{isMobileMd && !showMobileStrategy && \(\s*<SectionHeading level=\{1\} scale="page" className="sr-only desktop-shell:hidden">\s*\{sectionTitle\}\s*<\/SectionHeading>\s*\)\}/,
  );
  assert.match(recruitmentHeaderSource, /<span className="sm:hidden">\{sectionTitle\}<\/span>/);
});

test('SquadAnalyticsTable exposes a mobile sr-only h1 via SectionHeading above the desktop header row using a shared club-aware title', () => {
  assert.match(
    squadAnalyticsTableSource,
    /const sectionTitle =\s*clubName && clubName !== '--' \? `\$\{clubName\} Squad` : 'Squad Database';/,
  );
  assert.match(
    squadAnalyticsTableSource,
    /\{isMobileSm && \(\s*<SectionHeading level=\{1\} scale="page" className="sr-only sm:hidden">\s*\{sectionTitle\}\s*<\/SectionHeading>\s*\)\}\s*<div className="hidden sm:flex items-center justify-between sm:justify-start/,
  );
});

test('scripts/a11y-audit.mjs checks heading outline order across first-run and loaded-save audits', () => {
  assert.match(
    a11yAuditSource,
    /import \{ HEADING_HIERARCHY_AUDIT_EXPR \} from '\.\/lib\/heading-hierarchy\.mjs';/,
  );
  assert.match(a11yAuditSource, /async function runHeadingOutlineChecks\(/);
  assert.match(a11yAuditSource, /client\.evaluate\(HEADING_HIERARCHY_AUDIT_EXPR\)/);
  assert.match(headingHierarchySource, /h1, h2, h3, h4, h5, h6/);
  assert.match(headingHierarchySource, /aria-hidden="true"/);
  assert.match(headingHierarchySource, /display === 'none'/);
  assert.match(headingHierarchySource, /visibility === 'hidden'/);
  assert.match(headingHierarchySource, /current\.level > prev\.level \+ 1/);
  assert.match(
    a11yAuditSource,
    /await runHeadingOutlineChecks\(\s*client,\s*\{\s*profile: profileName,\s*screen: 'first run'\s*\},\s*results,?\s*\)/,
  );
  assert.match(a11yAuditSource, /await runHeadingOutlineChecks\(client, label, results\);/);
});
