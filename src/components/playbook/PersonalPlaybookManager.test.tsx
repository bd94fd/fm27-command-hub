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
  MAX_PLAYBOOK_NAME_LENGTH,
  MAX_PLAYBOOK_NON_NEGOTIABLE_LENGTH,
  MAX_PLAYBOOK_NON_NEGOTIABLES,
  MAX_PLAYBOOK_SHAPE_LENGTH,
  MAX_PLAYBOOK_TEXTAREA_LENGTH,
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

  test('R695: guards dirty playbook drafts with inline Discard Changes / Keep Editing across Cancel, Escape, template, blank, and switcher actions', () => {
    const storage = createMemoryStorage();
    const { rerender } = renderManager({ storage, sessionResetNonce: 0 });
    const secondTemplate = BUILT_IN_PLAYBOOK_TEMPLATES[1];
    assert.ok(secondTemplate);

    // Clean draft closes in one click without confirmation
    fireEvent.click(screen.getByRole('button', { name: /New Custom/i }));
    assert.ok(screen.getByText(/Customise Your Playbook/i));
    fireEvent.click(screen.getByRole('button', { name: /^Cancel$/i }));
    assert.equal(screen.queryByText(/Customise Your Playbook/i), null);

    // Dirty draft arms inline confirm on Cancel; Keep Editing and Escape keep edits intact
    fireEvent.click(screen.getByRole('button', { name: /New Custom/i }));
    const nameInput = screen.getByLabelText(/Playbook Name/i) as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: 'Unsaved Blueprint' } });

    fireEvent.click(screen.getByRole('button', { name: /^Cancel$/i }));
    assert.ok(screen.getByRole('button', { name: 'Discard Changes' }));
    assert.ok(screen.getByRole('button', { name: 'Keep Editing' }));
    assert.ok(screen.getByText(/Customise Your Playbook/i));

    // Keep Editing disarms without losing text
    fireEvent.click(screen.getByRole('button', { name: 'Keep Editing' }));
    assert.equal(screen.queryByRole('button', { name: 'Discard Changes' }), null);
    assert.equal(
      (screen.getByLabelText(/Playbook Name/i) as HTMLInputElement).value,
      'Unsaved Blueprint',
    );

    // Escape disarms without losing text
    fireEvent.click(screen.getByRole('button', { name: /^Cancel$/i }));
    assert.ok(screen.getByRole('button', { name: 'Discard Changes' }));
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    assert.equal(screen.queryByRole('button', { name: 'Discard Changes' }), null);
    assert.equal(
      (screen.getByLabelText(/Playbook Name/i) as HTMLInputElement).value,
      'Unsaved Blueprint',
    );

    // Reverting field back to clean disarms silently
    fireEvent.click(screen.getByRole('button', { name: /^Cancel$/i }));
    assert.ok(screen.getByRole('button', { name: 'Discard Changes' }));
    fireEvent.change(screen.getByLabelText(/Playbook Name/i), {
      target: { value: 'My Custom Playbook' },
    });
    assert.equal(screen.queryByRole('button', { name: 'Discard Changes' }), null);

    // Dirty draft guards switching active playbook and completes switch on Discard Changes
    fireEvent.change(screen.getByLabelText(/Non-Negotiable Rules/i), {
      target: { value: 'Never sell U21 starters' },
    });
    const secondBtn = screen.getByRole('button', {
      name: new RegExp(secondTemplate.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    });
    fireEvent.click(secondBtn);
    assert.ok(screen.getByRole('button', { name: 'Discard Changes' }));
    assert.equal(
      readPersonalPlaybookStore(storage).activePlaybookId,
      BUILT_IN_PLAYBOOK_TEMPLATES[0].id,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Discard Changes' }));
    assert.equal(screen.queryByText(/Customise Your Playbook/i), null);
    assert.equal(readPersonalPlaybookStore(storage).activePlaybookId, secondTemplate.id);

    // Dirty draft guards Use as Template and New Custom
    fireEvent.click(screen.getByRole('button', { name: /New Custom/i }));
    fireEvent.change(screen.getByLabelText(/Playing Style/i), {
      target: { value: 'High press draft' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Use as Template/i }));
    assert.ok(screen.getByRole('button', { name: 'Discard Changes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard Changes' }));
    assert.ok(screen.getByText(/Customise Your Playbook/i));
    assert.notEqual(
      (screen.getByLabelText(/Playing Style/i) as HTMLTextAreaElement).value,
      'High press draft',
    );

    // Session reset disarms and closes editor silently
    fireEvent.change(screen.getByLabelText(/Club Aims/i), { target: { value: 'Win the title' } });
    fireEvent.click(screen.getByRole('button', { name: /^Cancel$/i }));
    assert.ok(screen.getByRole('button', { name: 'Discard Changes' }));
    rerender(
      <WorkspaceSessionProvider
        isDemoMode={false}
        clubKey="club:kvv-zelzate"
        sessionResetNonce={1}
        storage={storage}
      >
        <PersonalPlaybookManager />
      </WorkspaceSessionProvider>,
    );
    assert.equal(screen.queryByText(/Customise Your Playbook/i), null);
    assert.equal(screen.queryByRole('button', { name: 'Discard Changes' }), null);
  });

  test('emits personal_playbook_* lifecycle events on success and reports storage_write_failed without success events on failure', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../../utils/usageSignals');
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];

    try {
      await initTelemetry(
        { posthogKey: 'phc_personal_playbook' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const storage = createMemoryStorage();
      const view = renderManager({ storage });

      // 1. Activate second built-in template
      const secondTemplate = BUILT_IN_PLAYBOOK_TEMPLATES[1]!;
      const secondBtn = screen.getByRole('button', {
        name: new RegExp(secondTemplate.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      });
      fireEvent.click(secondBtn);
      // Clicking already-active template is a no-op
      fireEvent.click(secondBtn);

      const activateEvents = captured.filter((e) => e.event === 'personal_playbook_activated');
      assert.equal(activateEvents.length, 1);
      assert.equal(activateEvents[0]?.properties?.source, 'template');

      // 2. Open editor via Use as Template -> cancel -> open via New Custom -> save
      fireEvent.click(screen.getByRole('button', { name: /Use as Template/i }));
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      fireEvent.click(screen.getByRole('button', { name: /New Custom/i }));

      const editorEvents = captured.filter((e) => e.event === 'personal_playbook_editor_opened');
      assert.equal(editorEvents.length, 2);
      assert.equal(editorEvents[0]?.properties?.mode, 'template');
      assert.equal(editorEvents[1]?.properties?.mode, 'blank');

      fireEvent.change(screen.getByLabelText(/Playbook Name/i), {
        target: { value: 'Secret Press Plan' },
      });
      fireEvent.change(screen.getByLabelText(/Non-Negotiable Rules/i), {
        target: { value: 'Rule one\nRule two' },
      });
      fireEvent.click(screen.getByRole('button', { name: /Save & Activate Playbook/i }));

      const saveEvents = captured.filter((e) => e.event === 'personal_playbook_saved');
      assert.equal(saveEvents.length, 1);
      assert.equal(saveEvents[0]?.properties?.is_update, false);
      assert.equal(saveEvents[0]?.properties?.rule_count, 2);
      assert.equal(saveEvents[0]?.properties?.custom_count, 1);

      // 3. Edit custom playbook
      fireEvent.click(screen.getByRole('button', { name: /Edit This Playbook/i }));
      assert.equal(
        captured.filter((e) => e.event === 'personal_playbook_editor_opened').at(-1)?.properties
          ?.mode,
        'edit',
      );
      fireEvent.click(screen.getByRole('button', { name: /Save & Activate Playbook/i }));
      assert.equal(
        captured.filter((e) => e.event === 'personal_playbook_saved').at(-1)?.properties?.is_update,
        true,
      );

      // 4. Delete custom playbook
      fireEvent.click(screen.getByRole('button', { name: /^Delete$/i }));
      fireEvent.click(screen.getByRole('button', { name: /Tap Again to Delete/i }));
      const deleteEvents = captured.filter((e) => e.event === 'personal_playbook_deleted');
      assert.equal(deleteEvents.length, 1);
      assert.equal(deleteEvents[0]?.properties?.was_active, true);
      assert.equal(deleteEvents[0]?.properties?.remaining_count, 0);

      // Zero playbook text/names in telemetry
      assert.doesNotMatch(JSON.stringify(captured), /Secret Press Plan|Rule one|Rule two/i);
      view.unmount();

      // 5. Storage write failure emits storage_write_failed (personal_playbook) and suppresses personal_playbook_activated
      captured.length = 0;
      const failingStorage: StorageLike = {
        getItem: () => null,
        setItem: () => {
          const err = new Error('QuotaExceededError');
          err.name = 'QuotaExceededError';
          throw err;
        },
        removeItem: () => {},
      };
      renderManager({ storage: failingStorage });
      fireEvent.click(
        screen.getByRole('button', {
          name: new RegExp(secondTemplate.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
        }),
      );
      assert.equal(
        captured.filter((e) => e.event === 'personal_playbook_activated').length,
        0,
        'Must not emit personal_playbook_activated when storage write fails',
      );
      const failureEvents = captured.filter((e) => e.event === 'storage_write_failed');
      assert.equal(failureEvents.length, 1);
      assert.equal(failureEvents[0]?.properties?.store, 'personal_playbook');
      assert.equal(failureEvents[0]?.properties?.operation, 'put');
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('validates blank names, rule count/length limits, maxLength caps, and emits save confirmation toast', () => {
    const storage = createMemoryStorage();
    const feedbackMessages: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((msg) => feedbackMessages.push(msg));
    try {
      renderManager({ storage });

      fireEvent.click(screen.getByRole('button', { name: /New Custom/i }));

      const nameInput = screen.getByLabelText(/Playbook Name/i) as HTMLInputElement;
      const shapeInput = screen.getByLabelText(/Preferred Formation/i) as HTMLInputElement;
      const styleInput = screen.getByLabelText(/Playing Style/i) as HTMLTextAreaElement;
      const aimsInput = screen.getByLabelText(/Club Aims/i) as HTMLTextAreaElement;
      const recruitInput = screen.getByLabelText(
        /Recruitment & Transfer Philosophy/i,
      ) as HTMLTextAreaElement;
      const rulesInput = screen.getByLabelText(/Non-Negotiable Rules/i) as HTMLTextAreaElement;

      // Verify maxLength attributes match schema constants
      assert.equal(nameInput.maxLength, MAX_PLAYBOOK_NAME_LENGTH);
      assert.equal(shapeInput.maxLength, MAX_PLAYBOOK_SHAPE_LENGTH);
      assert.equal(styleInput.maxLength, MAX_PLAYBOOK_TEXTAREA_LENGTH);
      assert.equal(aimsInput.maxLength, MAX_PLAYBOOK_TEXTAREA_LENGTH);
      assert.equal(recruitInput.maxLength, MAX_PLAYBOOK_TEXTAREA_LENGTH);

      // 1. Whitespace-only name blocks save and shows inline alert instead of defaulting to 'My Custom Playbook'
      fireEvent.change(nameInput, { target: { value: '   ' } });
      fireEvent.click(screen.getByRole('button', { name: /Save & Activate Playbook/i }));

      assert.equal(nameInput.getAttribute('aria-invalid'), 'true');
      assert.equal(nameInput.getAttribute('aria-describedby'), 'playbook-name-error');
      const nameAlert = screen.getByRole('alert');
      assert.match(nameAlert.textContent ?? '', /Enter a playbook name/i);
      assert.equal(readPersonalPlaybookStore(storage).customPlaybooks.length, 0);

      // Typing a valid name clears the name alert
      fireEvent.change(nameInput, { target: { value: '  Gegenpress Identity  ' } });
      assert.equal(nameInput.getAttribute('aria-invalid'), null);

      // 2. Trailing blank lines are ignored when counting rules; 9 non-empty lines triggers live alert and blocks save
      const nineRules = Array.from(
        { length: MAX_PLAYBOOK_NON_NEGOTIABLES + 1 },
        (_, i) => `Rule ${i + 1}`,
      ).join('\n');
      fireEvent.change(rulesInput, { target: { value: `${nineRules}\n\n` } });
      assert.ok(
        screen.getByText(
          `${MAX_PLAYBOOK_NON_NEGOTIABLES + 1} / ${MAX_PLAYBOOK_NON_NEGOTIABLES} rules`,
        ),
      );
      assert.equal(rulesInput.getAttribute('aria-invalid'), 'true');
      assert.match(rulesInput.getAttribute('aria-describedby') ?? '', /playbook-rules-error/);
      assert.match(screen.getByRole('alert').textContent ?? '', /at most 8 non-empty rules/i);

      fireEvent.click(screen.getByRole('button', { name: /Save & Activate Playbook/i }));
      assert.equal(readPersonalPlaybookStore(storage).customPlaybooks.length, 0);

      // 3. Single rule exceeding 180 characters triggers alert and blocks save
      const overLongRule = 'A'.repeat(MAX_PLAYBOOK_NON_NEGOTIABLE_LENGTH + 1);
      fireEvent.change(rulesInput, { target: { value: `Valid rule\n${overLongRule}\n\n` } });
      assert.ok(screen.getByText(`2 / ${MAX_PLAYBOOK_NON_NEGOTIABLES} rules`));
      assert.equal(rulesInput.getAttribute('aria-invalid'), 'true');
      assert.match(
        screen.getByRole('alert').textContent ?? '',
        /Rule 2 exceeds the 180-character limit/i,
      );

      fireEvent.click(screen.getByRole('button', { name: /Save & Activate Playbook/i }));
      assert.equal(readPersonalPlaybookStore(storage).customPlaybooks.length, 0);

      // 4. Valid rules (with trailing blank lines) save cleanly and emit success toast
      fireEvent.change(rulesInput, {
        target: { value: 'Press high\nKeep 3-man rest defence\n\n' },
      });
      assert.ok(screen.getByText(`2 / ${MAX_PLAYBOOK_NON_NEGOTIABLES} rules`));
      assert.equal(rulesInput.getAttribute('aria-invalid'), null);
      assert.equal(screen.queryByRole('alert'), null);

      fireEvent.click(screen.getByRole('button', { name: /Save & Activate Playbook/i }));

      assert.equal(screen.queryByText(/Customise Your Playbook/i), null);
      const savedStore = readPersonalPlaybookStore(storage);
      assert.equal(savedStore.customPlaybooks.length, 1);
      assert.equal(savedStore.customPlaybooks[0]?.name, 'Gegenpress Identity');
      assert.deepEqual(savedStore.customPlaybooks[0]?.nonNegotiables, [
        'Press high',
        'Keep 3-man rest defence',
      ]);
      assert.ok(
        feedbackMessages.some((m) => m.tone === 'success' && /Gegenpress Identity/i.test(m.text)),
        'Expected success feedback toast after saving playbook',
      );
    } finally {
      unsubscribe();
    }
  });
});
