/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import { WorkspaceSessionProvider } from '../../context/WorkspaceSessionContext';
import { createMemoryStorage, type StorageLike } from '../../utils/browserStorage';
import {
  __resetFeedbackBusForTests,
  subscribeFeedback,
  type FeedbackMessage,
} from '../../utils/feedbackBus';
import {
  BUILT_IN_PLAYBOOK_TEMPLATES,
  PERSONAL_PLAYBOOK_STORAGE_KEY,
  readPersonalPlaybookStore,
  writePersonalPlaybookStore,
} from '../../utils/personalPlaybook';
import { PersonalPlaybookManager } from './PersonalPlaybookManager';

function renderManager(
  opts: {
    storage?: StorageLike | null;
    isDemoMode?: boolean;
    sessionResetNonce?: number;
  } = {},
) {
  return render(
    <WorkspaceSessionProvider
      isDemoMode={opts.isDemoMode ?? false}
      clubKey="club:kvv-zelzate"
      sessionResetNonce={opts.sessionResetNonce ?? 0}
      storage={opts.storage}
    >
      <PersonalPlaybookManager />
    </WorkspaceSessionProvider>,
  );
}

describe('R591 PersonalPlaybookManager behavioral DOM suite', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 900 });
    __resetFeedbackBusForTests();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('switches active built-in playbooks and updates aria-pressed state and persistence', () => {
    const storage = createMemoryStorage();
    renderManager({ storage });

    const firstTemplate = BUILT_IN_PLAYBOOK_TEMPLATES[0];
    const secondTemplate = BUILT_IN_PLAYBOOK_TEMPLATES[1];
    assert.ok(secondTemplate, 'Expected at least 2 built-in playbook templates');

    const firstBtn = screen.getByRole('button', {
      name: new RegExp(firstTemplate.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    });
    const secondBtn = screen.getByRole('button', {
      name: new RegExp(secondTemplate.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    });

    assert.equal(firstBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(secondBtn.getAttribute('aria-pressed'), 'false');

    fireEvent.click(secondBtn);
    assert.equal(secondBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(firstBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(readPersonalPlaybookStore(storage).activePlaybookId, secondTemplate.id);
  });

  test('supports Use as Template, New Custom creation, editing, and persistence', () => {
    const storage = createMemoryStorage();
    renderManager({ storage });

    // 1. Open via Use as Template, then cancel
    fireEvent.click(screen.getByRole('button', { name: /Use as Template/i }));
    assert.ok(screen.getByText(/Customise Your Playbook/i));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    assert.equal(screen.queryByText(/Customise Your Playbook/i), null);

    // 2. Create blank custom playbook and submit
    fireEvent.click(screen.getByRole('button', { name: /New Custom/i }));
    fireEvent.change(screen.getByLabelText(/Playbook Name/i), {
      target: { value: 'Zelzate High Press Blueprint' },
    });
    fireEvent.change(screen.getByLabelText(/Preferred Formation/i), {
      target: { value: '4-2-3-1 DM Wide' },
    });
    fireEvent.change(screen.getByLabelText(/Playing Style/i), {
      target: { value: 'Aggressive counter-press with vertical wingers.' },
    });
    fireEvent.change(screen.getByLabelText(/Club Aims/i), {
      target: { value: 'Win promotion while staying under wage cap.' },
    });
    fireEvent.change(screen.getByLabelText(/Recruitment & Transfer Philosophy/i), {
      target: { value: 'Free transfers and U23 loans with high Work Rate.' },
    });
    fireEvent.change(screen.getByLabelText(/Non-Negotiable Rules/i), {
      target: { value: 'Never overpay on wages\nAlways keep 2 U21 starters\n' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Save & Activate Playbook/i }));

    assert.equal(screen.queryByText(/Customise Your Playbook/i), null);
    assert.ok(screen.getByRole('heading', { name: 'Zelzate High Press Blueprint' }));
    assert.ok(screen.getByText('4-2-3-1 DM Wide'));
    assert.ok(screen.getByText('Never overpay on wages'));
    assert.ok(screen.getByText('Always keep 2 U21 starters'));

    const persisted = readPersonalPlaybookStore(storage);
    assert.equal(persisted.customPlaybooks.length, 1);
    assert.equal(persisted.customPlaybooks[0].name, 'Zelzate High Press Blueprint');

    // 3. Edit the saved custom playbook and update it in place
    fireEvent.click(screen.getByRole('button', { name: /Edit This Playbook/i }));
    fireEvent.change(screen.getByLabelText(/Playbook Name/i), {
      target: { value: 'Zelzate Updated Blueprint' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save & Activate Playbook/i }));

    assert.ok(screen.getByRole('heading', { name: 'Zelzate Updated Blueprint' }));
    const updatedStore = readPersonalPlaybookStore(storage);
    assert.equal(updatedStore.customPlaybooks.length, 1);
    assert.equal(updatedStore.customPlaybooks[0].name, 'Zelzate Updated Blueprint');
  });

  test('guards custom playbook deletion with two-step inline confirmation and cancel', () => {
    const storage = createMemoryStorage();
    writePersonalPlaybookStore(
      {
        activePlaybookId: 'custom-1',
        customPlaybooks: [
          {
            id: 'custom-1',
            name: 'Delete Me Playbook',
            subtitle: 'Temporary custom blueprint',
            source: 'custom',
            preferredShape: '4-3-3 DM Wide',
            playingStyle: 'Direct',
            clubAims: 'Stay up',
            recruitmentPhilosophy: 'Youth first',
            nonNegotiables: ['Press high'],
            rules: [],
            updatedAt: '2027-03-14',
          },
        ],
      },
      storage,
    );

    renderManager({ storage });

    // Arm delete -> shows Tap Again to Delete + Cancel
    fireEvent.click(screen.getByRole('button', { name: /^Delete$/i }));
    assert.ok(screen.getByRole('button', { name: /Tap Again to Delete/i }));
    const cancelBtn = screen.getByRole('button', { name: /^Cancel$/i });

    // Cancel disarms without deleting
    fireEvent.click(cancelBtn);
    assert.ok(screen.getByRole('button', { name: /^Delete$/i }));
    assert.equal(readPersonalPlaybookStore(storage).customPlaybooks.length, 1);

    // Arm again and confirm deletion -> reverts to first built-in template
    fireEvent.click(screen.getByRole('button', { name: /^Delete$/i }));
    fireEvent.click(screen.getByRole('button', { name: /Tap Again to Delete/i }));

    const afterDelete = readPersonalPlaybookStore(storage);
    assert.equal(afterDelete.customPlaybooks.length, 0);
    assert.equal(afterDelete.activePlaybookId, BUILT_IN_PLAYBOOK_TEMPLATES[0].id);
  });

  test('emits storage quota warning when persisting playbook fails', () => {
    const failingStorage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      },
      removeItem: () => {},
    };

    const messages: FeedbackMessage[] = [];
    const unsub = subscribeFeedback((msg) => messages.push(msg));
    try {
      renderManager({ storage: failingStorage });
      const secondTemplate = BUILT_IN_PLAYBOOK_TEMPLATES[1];
      fireEvent.click(
        screen.getByRole('button', {
          name: new RegExp(secondTemplate.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
        }),
      );

      assert.ok(
        messages.some((m) => /Personal playbooks could not be saved/i.test(m.text)),
        'Expected storage quota warning toast',
      );
    } finally {
      unsub();
    }
  });

  test('syncs playbooks from another tab via storage event and emits info feedback', () => {
    const messages: FeedbackMessage[] = [];
    const unsub = subscribeFeedback((msg) => messages.push(msg));
    try {
      renderManager({ isDemoMode: false });

      const remoteStore = {
        activePlaybookId: 'remote-pb',
        customPlaybooks: [
          {
            id: 'remote-pb',
            name: 'Synced Tab Playbook',
            subtitle: 'Synced from another browser tab',
            source: 'custom' as const,
            preferredShape: '3-4-2-1',
            playingStyle: 'Wingback overload',
            clubAims: 'Top 6',
            recruitmentPhilosophy: 'Athletic defenders',
            nonNegotiables: [],
            rules: [],
            updatedAt: '2027-03-14',
          },
        ],
      };

      const serialized = JSON.stringify(remoteStore);
      harness.window.localStorage.setItem(PERSONAL_PLAYBOOK_STORAGE_KEY, serialized);

      act(() => {
        const storageEvt = new harness.window.Event('storage') as StorageEvent;
        Object.defineProperty(storageEvt, 'key', { value: PERSONAL_PLAYBOOK_STORAGE_KEY });
        Object.defineProperty(storageEvt, 'newValue', { value: serialized });
        harness.window.dispatchEvent(storageEvt);
      });

      assert.ok(screen.getByRole('heading', { name: 'Synced Tab Playbook' }));
      assert.ok(
        messages.some((m) => /Personal playbooks updated from another tab/i.test(m.text)),
        'Expected cross-tab sync info toast',
      );
    } finally {
      unsub();
    }
  });
});
