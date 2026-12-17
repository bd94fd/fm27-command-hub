/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { useState } from 'react';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { HubAccessModal } from '../components/HubAccessModal';
import { resetModalStackForTests } from '../hooks/useModalDialog';

const ROOT = process.cwd();
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

describe('R337: HubAccessModal accessibility and unlock workflow', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    resetModalStackForTests();
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
    resetModalStackForTests();
  });

  test('renders masked token input, plain helper copy without HUB_ACCESS_TOKEN, and submits trimmed token', () => {
    const submitted: string[] = [];
    let cancelled = 0;

    render(
      <HubAccessModal
        isOpen={true}
        onSubmit={(token) => submitted.push(token)}
        onCancel={() => {
          cancelled += 1;
        }}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Unlock Protected Hub' });
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    assert.doesNotMatch(dialog.textContent ?? '', /HUB_ACCESS_TOKEN/);

    const input = screen.getByLabelText('Access token') as HTMLInputElement;
    assert.equal(input.type, 'password');

    const submitButton = screen.getByRole('button', {
      name: 'Unlock & Retry',
    }) as HTMLButtonElement;
    assert.equal(submitButton.disabled, true);

    const toggleButton = screen.getByRole('button', { name: 'Show access token' });
    assert.equal(toggleButton.getAttribute('aria-pressed'), 'false');
    fireEvent.click(toggleButton);
    assert.equal(input.type, 'text');
    assert.equal(
      screen.getByRole('button', { name: 'Hide access token' }).getAttribute('aria-pressed'),
      'true',
    );

    fireEvent.change(input, { target: { value: '  secret-hub-token  ' } });
    assert.equal(submitButton.disabled, false);

    fireEvent.click(submitButton);
    assert.deepEqual(submitted, ['secret-hub-token']);
    assert.equal(cancelled, 0);
  });

  test('Escape and Cancel close HubAccessModal and restore focus to the triggering element', () => {
    let cancelCount = 0;

    function ModalHost() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Trigger Unlock
          </button>
          <HubAccessModal
            isOpen={open}
            onSubmit={() => setOpen(false)}
            onCancel={() => {
              cancelCount += 1;
              setOpen(false);
            }}
          />
        </div>
      );
    }

    render(<ModalHost />);
    const trigger = screen.getByRole('button', { name: 'Trigger Unlock' });
    trigger.focus();
    assert.equal(document.activeElement, trigger);

    fireEvent.click(trigger);
    const input = screen.getByLabelText('Access token');
    assert.equal(document.activeElement, input);

    fireEvent.keyDown(window, { key: 'Escape' });
    assert.equal(cancelCount, 1);
    assert.equal(screen.queryByRole('dialog'), null);
    assert.equal(document.activeElement, trigger);

    fireEvent.click(trigger);
    assert.ok(screen.getByRole('dialog', { name: 'Unlock Protected Hub' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    assert.equal(cancelCount, 2);
    assert.equal(screen.queryByRole('dialog'), null);
    assert.equal(document.activeElement, trigger);
  });
});

describe('R337: workspace copy and auth guardrails', () => {
  test('updated UI components and copy helpers contain zero hardcoded Playbook v2.0 or banned internal jargon', () => {
    const playbookLabelFiles = [
      'src/components/pitch/PreMatchDiagnosticsPanel.tsx',
      'src/components/MatchPrepCard.tsx',
      'src/components/MatchLogArchive.tsx',
      'src/components/MatchLogCard.tsx',
      'src/components/InteractivePitchBuilder.tsx',
      'src/components/player-detail/ContractTab.tsx',
      'src/utils/recruitmentHelpers.ts',
      'src/utils/playerCopyCatalog.ts',
    ];

    for (const relPath of playbookLabelFiles) {
      const src = readSrc(relPath);
      assert.doesNotMatch(src, /Playbook\s+v2\.0/i, `${relPath} must not hardcode Playbook v2.0`);
    }

    const kbSrc = readSrc('src/components/KnowledgeBasePanel.tsx');
    assert.doesNotMatch(kbSrc, /\bgrounding\b/i, 'KnowledgeBasePanel must not expose grounding');
    assert.doesNotMatch(
      kbSrc,
      /User Tactical Heuristics/i,
      'KnowledgeBasePanel must not expose User Tactical Heuristics',
    );

    const blueprintSrc = readSrc('src/components/LastMatchTacticBlueprintCard.tsx');
    assert.doesNotMatch(
      blueprintSrc,
      /binary\s+(?:IP|OOP)\s+setting/i,
      'LastMatchTacticBlueprintCard must not expose binary IP/OOP setting jargon',
    );

    const compatSrc = readSrc('src/components/SaveCompatibilityPanel.tsx');
    assert.doesNotMatch(
      compatSrc,
      /fmsave\s*\{/i,
      'SaveCompatibilityPanel must not render fmsave in UI copy',
    );
    assert.doesNotMatch(
      compatSrc,
      />Layout</,
      'SaveCompatibilityPanel must not render raw Layout tile heading',
    );
    assert.doesNotMatch(
      compatSrc,
      />\s*layout\s*\{/i,
      'SaveCompatibilityPanel must not render raw layout prefix',
    );

    const workspaceSrc = readSrc('src/components/AutoSyncWorkspace.tsx');
    assert.doesNotMatch(
      workspaceSrc,
      /layout health/i,
      'AutoSyncWorkspace must not expose layout health jargon',
    );
  });

  test('hubAuth and HubAccessModal never call window.prompt or expose HUB_ACCESS_TOKEN', () => {
    const hubAuthSrc = readSrc('src/utils/hubAuth.ts');
    assert.doesNotMatch(hubAuthSrc, /window\.prompt/, 'hubAuth.ts must not call window.prompt');
    assert.doesNotMatch(
      hubAuthSrc,
      /HUB_ACCESS_TOKEN/,
      'hubAuth.ts must not expose HUB_ACCESS_TOKEN',
    );

    const modalSrc = readSrc('src/components/HubAccessModal.tsx');
    assert.doesNotMatch(
      modalSrc,
      /HUB_ACCESS_TOKEN/,
      'HubAccessModal.tsx must not expose HUB_ACCESS_TOKEN',
    );
    assert.match(modalSrc, /useModalDialog/, 'HubAccessModal.tsx must reuse useModalDialog');
  });
});
