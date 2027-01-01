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
import { makeComponentSquad } from '../../test/componentFixtures';
import {
  DEFAULT_ROLE_WEIGHT_PROFILE_ID,
  ROLE_WEIGHT_PROFILES_STORAGE_KEY,
  exportRoleWeightProfileJson,
  getActiveRoleWeightMapForClub,
  getClubRoleWeightState,
  normalizeRoleWeightProfilesStore,
  parseImportedRoleWeightProfileJson,
  readRoleWeightProfilesStore,
  writeRoleWeightProfilesStore,
  type RoleWeightProfile,
} from '../../utils/roleWeightProfilesSchema';
import {
  useRoleWeightProfiles,
  type UseRoleWeightProfilesResult,
} from '../../hooks/useRoleWeightProfiles';
import type { StorageLike } from '../../utils/browserStorage';
import { RoleWeightEditorDrawer } from './RoleWeightEditorDrawer';
import { WorkspaceSessionProvider } from '../../context/WorkspaceSessionContext';
import { __resetFeedbackBusForTests, subscribeFeedback } from '../../utils/feedbackBus';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & {
  dump: () => Record<string, string>;
} {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

describe('R717: RoleWeightEditorDrawer, useRoleWeightProfiles & roleWeightProfilesSchema', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('roleWeightProfilesSchema covers normalization, storage I/O error branches, and JSON import/export', () => {
    const emptyStore = { version: 1, clubs: {} };
    // Empty / non-object inputs
    assert.deepEqual(normalizeRoleWeightProfilesStore(null), emptyStore);
    assert.deepEqual(normalizeRoleWeightProfilesStore({ clubs: 'invalid' }), emptyStore);

    // Sanitizes malformed club entries, caps profiles, strips invalid keys and empty roles
    const manyProfiles = Array.from({ length: 15 }, (_, idx) => ({
      id: idx === 0 ? '' : `prof-${idx}`,
      name: idx === 1 ? '   ' : `Profile ${idx}`,
      updatedAt: idx === 2 ? '' : '2027-02-14T12:00:00.000Z',
      roles: {
        'invalid-key-without-phase': { pace: 5 },
        'in::': { pace: 5 },
        'in::Centre Forward':
          idx === 3
            ? { currentAbility: 5, potentialAbility: 5, pace: 0 }
            : { pace: 5.8, acceleration: -1, finishing: 2.3, dirtiness: 5 },
        'out::Pressing Centre Forward': 'not-an-object',
      },
    }));

    const normalized = normalizeRoleWeightProfilesStore({
      version: 99,
      clubs: {
        '': { activeProfileId: 'x', profiles: [] },
        'club:bad': null,
        'club:test': {
          activeProfileId: 'non-existent-id',
          profiles: ['bad-profile', ...manyProfiles],
        },
      },
    });

    assert.equal(Object.keys(normalized.clubs).length, 1);
    const clubState = getClubRoleWeightState(normalized, 'club:test');
    assert.equal(clubState.activeProfileId, DEFAULT_ROLE_WEIGHT_PROFILE_ID);
    assert.ok(clubState.profiles.length > 0 && clubState.profiles.length <= 12);
    assert.deepEqual(getActiveRoleWeightMapForClub(normalized, 'club:test'), {});

    // Missing club falls back to default state
    const missingClub = getClubRoleWeightState(normalized, 'club:missing');
    assert.equal(missingClub.activeProfileId, DEFAULT_ROLE_WEIGHT_PROFILE_ID);
    assert.deepEqual(missingClub.profiles, []);

    // Storage read/write edge branches (null, corrupt JSON, throwing storage, quota error)
    assert.deepEqual(readRoleWeightProfilesStore(null), emptyStore);
    const corruptStorage = createMemoryStorage({
      [ROLE_WEIGHT_PROFILES_STORAGE_KEY]: '{broken-json',
    });
    assert.deepEqual(readRoleWeightProfilesStore(corruptStorage), emptyStore);

    const throwingReadStorage: StorageLike = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {},
      removeItem: () => {},
    };
    assert.deepEqual(readRoleWeightProfilesStore(throwingReadStorage), emptyStore);

    assert.equal(writeRoleWeightProfilesStore(normalized, null).ok, false);
    const mem = createMemoryStorage();
    assert.equal(writeRoleWeightProfilesStore(normalized, mem).ok, true);
    assert.equal(
      getClubRoleWeightState(readRoleWeightProfilesStore(mem), 'club:test').profiles.length,
      clubState.profiles.length,
    );

    const quotaStorage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      },
      removeItem: () => {},
    };
    const quotaResult = writeRoleWeightProfilesStore(normalized, quotaStorage);
    assert.equal(quotaResult.ok, false);
    assert.equal(quotaResult.quotaExceeded, true);

    // Import JSON validation branches
    assert.equal(parseImportedRoleWeightProfileJson('').ok, false);
    assert.equal(parseImportedRoleWeightProfileJson('[]').ok, false);
    assert.equal(parseImportedRoleWeightProfileJson('{"schema":"wrong"}').ok, false);
    assert.equal(
      parseImportedRoleWeightProfileJson(
        JSON.stringify({ schema: 'fm27_role_weight_profile_v1', name: 'Bad', roles: 'nope' }),
      ).ok,
      false,
    );
    const validProfile: RoleWeightProfile = {
      id: 'p-export',
      name: 'Direct Counter',
      updatedAt: '2027-02-14T12:00:00.000Z',
      roles: { 'in::Centre Forward': { pace: 5, acceleration: 4.5 } },
    };
    const exported = exportRoleWeightProfileJson(validProfile);
    const parsed = parseImportedRoleWeightProfileJson(exported);
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      assert.equal(parsed.profile.name, 'Direct Counter');
      assert.deepEqual(parsed.profile.roles['in::Centre Forward'], { pace: 5, acceleration: 4.5 });
    }
  });

  test('useRoleWeightProfiles manages profile CRUD, role weights, reset, and JSON import', () => {
    const storage = createMemoryStorage();
    const latestRef: { current: UseRoleWeightProfilesResult | null } = { current: null };

    function HookHost() {
      latestRef.current = useRoleWeightProfiles('club:zelzate', storage);
      return null;
    }

    render(<HookHost />);
    assert.ok(latestRef.current);
    assert.equal(latestRef.current.activeProfileId, DEFAULT_ROLE_WEIGHT_PROFILE_ID);
    assert.equal(latestRef.current.hasAnyCustomWeights, false);

    // Saving weights while on default auto-creates a custom profile
    act(() => {
      latestRef.current!.saveRoleWeights('in', 'Centre Forward', { pace: 5, acceleration: 4.5 });
    });
    assert.equal(latestRef.current!.profiles.length, 1);
    assert.equal(latestRef.current!.hasAnyCustomWeights, true);
    assert.deepEqual(latestRef.current!.activeRoleWeights['in::Centre Forward'], {
      pace: 5,
      acceleration: 4.5,
    });

    // Create a second named profile and switch between them
    let secondId = '';
    act(() => {
      const created = latestRef.current!.createProfile('Gegenpress Meta');
      secondId = created.id;
    });
    assert.equal(latestRef.current!.profiles.length, 2);
    assert.equal(latestRef.current!.activeProfileId, secondId);

    act(() => {
      latestRef.current!.saveRoleWeights('out', 'Pressing Centre Forward', {
        workRate: 5,
        stamina: 4.5,
      });
    });
    assert.deepEqual(latestRef.current!.activeRoleWeights['out::Pressing Centre Forward'], {
      workRate: 5,
      stamina: 4.5,
    });

    // Reset single role weights
    act(() => {
      latestRef.current!.resetRoleWeights('out', 'Pressing Centre Forward');
    });
    assert.equal(latestRef.current!.activeRoleWeights['out::Pressing Centre Forward'], undefined);

    // Save again then resetAllRoles
    act(() => {
      latestRef.current!.saveRoleWeights('in', 'Centre Forward', { finishing: 5 });
    });
    act(() => {
      latestRef.current!.resetAllRoles();
    });
    assert.equal(latestRef.current!.hasAnyCustomWeights, false);

    // Import valid & invalid JSON
    const badRes = latestRef.current!.importProfileJson('not-json');
    assert.equal(badRes.ok, false);

    const validJson = exportRoleWeightProfileJson({
      name: 'Imported Press',
      roles: { 'in::Centre Forward': { pace: 5, offTheBall: 4 } },
    });
    const goodResRef: {
      current: ReturnType<UseRoleWeightProfilesResult['importProfileJson']> | null;
    } = { current: null };
    act(() => {
      goodResRef.current = latestRef.current!.importProfileJson(validJson);
    });
    assert.equal(goodResRef.current?.ok, true);
    assert.equal(latestRef.current!.activeProfile?.name, 'Imported Press');

    // Select default and delete a profile
    const toDelete = latestRef.current!.activeProfileId;
    act(() => {
      latestRef.current!.selectProfile(DEFAULT_ROLE_WEIGHT_PROFILE_ID);
    });
    assert.equal(latestRef.current!.activeProfileId, DEFAULT_ROLE_WEIGHT_PROFILE_ID);

    act(() => {
      latestRef.current!.deleteProfile(toDelete);
    });
    assert.ok(!latestRef.current!.profiles.some((p) => p.id === toDelete));
  });

  test('RoleWeightEditorDrawer renders interactive tabs, sliders, profile CRUD, and JSON import/export', () => {
    const squad = makeComponentSquad();
    const profile: RoleWeightProfile = {
      id: 'p1',
      name: 'High-Press Meta',
      updatedAt: '2027-02-14T12:00:00.000Z',
      roles: { 'in::Centre Forward': { pace: 5, acceleration: 4.5 } },
    };

    const calls = {
      closed: 0,
      selectedProfile: '',
      createdProfile: '',
      deletedProfile: '',
      saved: 0,
      resetRole: 0,
      resetAll: 0,
    };

    // Closed state renders nothing
    const closedView = render(
      <RoleWeightEditorDrawer
        isOpen={false}
        onClose={() => {
          calls.closed += 1;
        }}
        slotLabel="ST"
        ipRoleName="Centre Forward"
        oopRoleName="Pressing Centre Forward"
        players={squad}
        profiles={[profile]}
        activeProfileId={profile.id}
        activeProfile={profile}
        activeRoleWeights={profile.roles}
        onSelectProfile={(id) => {
          calls.selectedProfile = id;
        }}
        onCreateProfile={(name) => {
          calls.createdProfile = name;
          return { ...profile, id: 'p-new', name };
        }}
        onDeleteProfile={(id) => {
          calls.deletedProfile = id;
        }}
        onSaveRoleWeights={() => {
          calls.saved += 1;
        }}
        onResetRoleWeights={() => {
          calls.resetRole += 1;
        }}
        onResetAllWeights={() => {
          calls.resetAll += 1;
        }}
        onImportProfileJson={(raw) => parseImportedRoleWeightProfileJson(raw)}
      />,
    );
    assert.equal(closedView.container.innerHTML, '');
    closedView.unmount();

    // Open state exercises phase switch, category tabs, slider change, save/reset, profile actions, import/export
    render(
      <RoleWeightEditorDrawer
        isOpen
        onClose={() => {
          calls.closed += 1;
        }}
        slotLabel="ST"
        ipRoleName="Centre Forward"
        oopRoleName="Pressing Centre Forward"
        players={squad}
        profiles={[profile]}
        activeProfileId={profile.id}
        activeProfile={profile}
        activeRoleWeights={profile.roles}
        onSelectProfile={(id) => {
          calls.selectedProfile = id;
        }}
        onCreateProfile={(name) => {
          calls.createdProfile = name;
          return { ...profile, id: 'p-new', name };
        }}
        onDeleteProfile={(id) => {
          calls.deletedProfile = id;
        }}
        onSaveRoleWeights={() => {
          calls.saved += 1;
        }}
        onResetRoleWeights={() => {
          calls.resetRole += 1;
        }}
        onResetAllWeights={() => {
          calls.resetAll += 1;
        }}
        onImportProfileJson={(raw) => parseImportedRoleWeightProfileJson(raw)}
      />,
    );

    // Switch category tabs (Physical -> Mental -> Technical -> Goalkeeping)
    fireEvent.click(screen.getByRole('tab', { name: /Mental/i }));
    fireEvent.click(screen.getByRole('tab', { name: /Technical/i }));
    fireEvent.click(screen.getByRole('tab', { name: /Goalkeeping/i }));
    fireEvent.click(screen.getByRole('tab', { name: /Physical/i }));

    // Adjust a slider and save
    const sliders = screen.getAllByRole('slider');
    assert.ok(sliders.length > 0);
    fireEvent.change(sliders[0], { target: { value: '4.5' } });
    fireEvent.click(screen.getByTestId('save-role-weights-btn'));
    assert.equal(calls.saved, 1);

    // Click Reset Role on IP phase (has persisted weights), confirm inline banner, confirm discard on OOP switch, and confirm Reset All
    fireEvent.click(screen.getByRole('button', { name: /Reset Role/i }));
    assert.equal(calls.resetRole, 0);
    fireEvent.click(screen.getByRole('button', { name: /Confirm Reset Role/i }));
    assert.equal(calls.resetRole, 1);
    fireEvent.click(screen.getByRole('button', { name: /OOP: Pressing Centre Forward/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard Changes' }));
    fireEvent.click(screen.getByRole('button', { name: /Reset All/i }));
    assert.equal(calls.resetAll, 0);
    fireEvent.click(screen.getByRole('button', { name: /Confirm Reset All/i }));
    assert.equal(calls.resetAll, 1);

    // Profile selector, New profile form, Delete profile (two-step inline confirmation)
    fireEvent.change(screen.getByRole('combobox'), {
      target: { value: DEFAULT_ROLE_WEIGHT_PROFILE_ID },
    });
    assert.equal(calls.selectedProfile, DEFAULT_ROLE_WEIGHT_PROFILE_ID);

    const newProfileBtn = screen.getByRole('button', { name: /New/i });
    assert.equal(newProfileBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(newProfileBtn.getAttribute('aria-controls'), null);

    fireEvent.click(newProfileBtn);
    assert.equal(newProfileBtn.getAttribute('aria-expanded'), 'true');
    const newProfileControlsId = newProfileBtn.getAttribute('aria-controls');
    assert.ok(newProfileControlsId, 'Expanded New button should expose aria-controls');
    const newProfileFormEl = document.getElementById(newProfileControlsId);
    assert.ok(newProfileFormEl && newProfileFormEl.tagName === 'FORM');

    const nameInput = screen.getByLabelText(/New profile name/i);
    fireEvent.change(nameInput, { target: { value: 'Direct 4-4-2' } });
    fireEvent.click(screen.getByRole('button', { name: /^Create$/i }));
    assert.equal(calls.createdProfile, 'Direct 4-4-2');
    assert.equal(newProfileBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(newProfileBtn.getAttribute('aria-controls'), null);
    assert.equal(document.getElementById(newProfileControlsId), null);

    fireEvent.click(screen.getByRole('button', { name: /Delete profile High-Press Meta/i }));
    assert.equal(calls.deletedProfile, '');
    fireEvent.click(screen.getByRole('button', { name: /Confirm Delete/i }));
    assert.equal(calls.deletedProfile, 'p1');

    // Import JSON (invalid then valid) & Export JSON
    const importJsonBtn = screen.getByRole('button', { name: /Import JSON/i });
    assert.equal(importJsonBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(importJsonBtn.getAttribute('aria-controls'), null);

    fireEvent.click(importJsonBtn);
    assert.equal(importJsonBtn.getAttribute('aria-expanded'), 'true');
    const importControlsId = importJsonBtn.getAttribute('aria-controls');
    assert.ok(importControlsId, 'Expanded Import JSON button should expose aria-controls');
    const importPanelEl = document.getElementById(importControlsId);
    assert.ok(importPanelEl && importPanelEl.tagName === 'DIV');

    const textarea = screen.getByLabelText(/Paste role weight profile JSON/i);
    fireEvent.change(textarea, { target: { value: '{bad-json' } });
    fireEvent.click(screen.getByRole('button', { name: /Apply Import/i }));
    assert.ok(screen.getAllByRole('status').length >= 1);

    fireEvent.change(textarea, { target: { value: exportRoleWeightProfileJson(profile) } });
    fireEvent.click(screen.getByRole('button', { name: /Apply Import/i }));
    assert.equal(importJsonBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(importJsonBtn.getAttribute('aria-controls'), null);
    assert.equal(document.getElementById(importControlsId), null);

    fireEvent.click(screen.getByRole('button', { name: /Export JSON/i }));
  });

  test('R740: useRoleWeightProfiles reports storage_write_failed on persistence errors and emits lifecycle events without duplicate created on import', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../../utils/usageSignals');

    const capturedEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const capturedExceptions: Array<{ err: unknown; ctx?: unknown }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        {
          posthogKey: 'phc_r740_role_weights_hook',
          sentryDsn: 'https://public@o123.ingest.sentry.io/456',
        },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              capturedEvents.push({ event, properties });
            },
          }),
          loadSentry: async () => ({
            init: () => {},
            captureException: (err, ctx) => {
              capturedExceptions.push({ err, ctx });
            },
          }),
        },
      );

      let failWrites = false;
      const memory = new Map<string, string>();
      const flakyStorage = {
        getItem: (k: string) => memory.get(k) ?? null,
        setItem: (k: string, v: string) => {
          if (failWrites) {
            const quotaErr = new Error('QuotaExceededError');
            quotaErr.name = 'QuotaExceededError';
            throw quotaErr;
          }
          memory.set(k, v);
        },
        removeItem: (k: string) => {
          memory.delete(k);
        },
      };

      const latestRef: { current: UseRoleWeightProfilesResult | null } = { current: null };
      function Harness() {
        const api = useRoleWeightProfiles('club:test', flakyStorage);
        latestRef.current = api;
        return null;
      }

      render(<Harness />);

      // Create profile, save role, reset role, reset all
      act(() => {
        latestRef.current!.createProfile('Secret Club Meta');
      });
      act(() => {
        latestRef.current!.saveRoleWeights('in', 'Centre Forward', { finishing: 5, pace: 4 });
      });
      act(() => {
        latestRef.current!.resetRoleWeights('in', 'Centre Forward');
      });
      act(() => {
        latestRef.current!.resetAllRoles();
      });

      // Import invalid then valid JSON -> valid import must NOT emit duplicate role_weight_profile_created
      const createdBeforeImport = capturedEvents.filter(
        (e) => e.event === 'role_weight_profile_created',
      ).length;
      act(() => {
        latestRef.current!.importProfileJson('{invalid', 'paste');
      });
      const validJson = exportRoleWeightProfileJson({
        name: 'Imported File Profile',
        roles: { 'in::Centre Forward': { pace: 5 } },
      });
      act(() => {
        latestRef.current!.importProfileJson(validJson, 'file');
      });
      const createdAfterImport = capturedEvents.filter(
        (e) => e.event === 'role_weight_profile_created',
      ).length;
      assert.equal(
        createdAfterImport,
        createdBeforeImport,
        'importProfileJson must not emit duplicate role_weight_profile_created',
      );

      // Select default & delete imported profile
      const importedId = latestRef.current!.activeProfileId;
      act(() => {
        latestRef.current!.selectProfile(DEFAULT_ROLE_WEIGHT_PROFILE_ID);
      });
      act(() => {
        latestRef.current!.deleteProfile(importedId);
      });

      // Storage write failure triggers reportWorkflowFailure with store: 'role_weight_profiles'
      failWrites = true;
      const exceptionsBefore = capturedExceptions.length;
      act(() => {
        latestRef.current!.createProfile('Quota Fail Profile');
      });
      assert.equal(capturedExceptions.length, exceptionsBefore + 1);
      assert.ok(
        capturedEvents.some(
          (e) =>
            e.event === 'storage_write_failed' &&
            e.properties?.store === 'role_weight_profiles' &&
            e.properties?.operation === 'put',
        ),
      );

      for (const expected of [
        'role_weight_profile_created',
        'role_weight_profile_saved',
        'role_weight_profile_reset',
        'role_weight_profile_import_failed',
        'role_weight_profile_imported',
        'role_weight_profile_selected',
        'role_weight_profile_deleted',
      ]) {
        assert.ok(
          capturedEvents.some((e) => e.event === expected),
          `Expected ${expected} event`,
        );
      }
      assert.doesNotMatch(
        JSON.stringify(capturedEvents),
        /Secret Club Meta|Imported File Profile|Quota Fail Profile|Centre Forward/,
      );
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R740: RoleWeightEditorDrawer handles export success/failure and FileReader.onerror with telemetry and inline status', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../../utils/usageSignals');

    const capturedEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const capturedExceptions: Array<{ err: unknown; ctx?: unknown }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    const originalFileReader = globalThis.FileReader;
    let revokeCalls = 0;

    try {
      await initTelemetry(
        {
          posthogKey: 'phc_r740_role_weights_drawer',
          sentryDsn: 'https://public@o123.ingest.sentry.io/456',
        },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              capturedEvents.push({ event, properties });
            },
          }),
          loadSentry: async () => ({
            init: () => {},
            captureException: (err, ctx) => {
              capturedExceptions.push({ err, ctx });
            },
          }),
        },
      );

      URL.createObjectURL = () => 'blob:mock-rw-url';
      URL.revokeObjectURL = () => {
        revokeCalls += 1;
      };

      const squad = makeComponentSquad();
      const profile: RoleWeightProfile = {
        id: 'p1',
        name: 'High-Press Meta',
        updatedAt: '2027-02-14T12:00:00.000Z',
        roles: { 'in::Centre Forward': { pace: 5, acceleration: 4.5 } },
      };
      const importSources: string[] = [];

      render(
        <RoleWeightEditorDrawer
          isOpen
          onClose={() => {}}
          slotLabel="ST"
          ipRoleName="Centre Forward"
          oopRoleName="Pressing Centre Forward"
          players={squad}
          profiles={[profile]}
          activeProfileId={profile.id}
          activeProfile={profile}
          activeRoleWeights={profile.roles}
          onSelectProfile={() => {}}
          onCreateProfile={(name) => ({ ...profile, id: 'p-new', name })}
          onDeleteProfile={() => {}}
          onSaveRoleWeights={() => {}}
          onResetRoleWeights={() => {}}
          onResetAllWeights={() => {}}
          onImportProfileJson={(raw, source) => {
            if (source) importSources.push(source);
            return parseImportedRoleWeightProfileJson(raw);
          }}
        />,
      );

      // 1. Export JSON success emits role_weight_profile_exported and revokes URL
      fireEvent.click(screen.getByRole('button', { name: /Export JSON/i }));
      assert.ok(
        capturedEvents.some(
          (e) => e.event === 'role_weight_profile_exported' && e.properties?.role_count === 1,
        ),
      );
      assert.equal(revokeCalls, 1);

      // 2. Export JSON error calls reportWorkflowFailure and shows inline status
      const exceptionsBeforeExportErr = capturedExceptions.length;
      URL.createObjectURL = () => {
        throw new Error('Blob create failed');
      };
      fireEvent.click(screen.getByRole('button', { name: /Export JSON/i }));
      assert.equal(capturedExceptions.length, exceptionsBeforeExportErr + 1);
      assert.ok(capturedEvents.some((e) => e.event === 'role_weight_profile_export_failed'));
      assert.ok(
        screen
          .getAllByRole('alert')
          .some((el: HTMLElement) =>
            /Could not export the role weight profile/i.test(el.textContent ?? ''),
          ),
      );

      // 3. Paste import passes source: 'paste'
      fireEvent.click(screen.getByRole('button', { name: /Import JSON/i }));
      const textarea = screen.getByLabelText(/Paste role weight profile JSON/i);
      fireEvent.change(textarea, { target: { value: exportRoleWeightProfileJson(profile) } });
      fireEvent.click(screen.getByRole('button', { name: /Apply Import/i }));
      assert.deepEqual(importSources, ['paste']);

      // 4. FileReader.onerror shows inline error status and calls reportWorkflowFailure
      class FailingFileReader {
        result: string | ArrayBuffer | null = null;
        error: DOMException | null = new DOMException('Disk read failed', 'NotReadableError');
        onload: ((this: FileReader, ev: ProgressEvent<FileReader>) => unknown) | null = null;
        onerror: ((this: FileReader, ev: ProgressEvent<FileReader>) => unknown) | null = null;
        readAsText() {
          this.onerror?.call(
            this as unknown as FileReader,
            new Event('error') as ProgressEvent<FileReader>,
          );
        }
      }
      globalThis.FileReader = FailingFileReader as unknown as typeof FileReader;

      const exceptionsBeforeReadErr = capturedExceptions.length;
      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
      const jsonFile = new File(['{}'], 'broken-profile.json', { type: 'application/json' });
      fireEvent.change(fileInput, { target: { files: [jsonFile] } });

      assert.equal(capturedExceptions.length, exceptionsBeforeReadErr + 1);
      assert.ok(
        capturedEvents.some(
          (e) =>
            e.event === 'role_weight_profile_import_failed' &&
            e.properties?.source === 'file' &&
            e.properties?.reason === 'file_read_error',
        ),
      );
      assert.ok(
        screen
          .getAllByRole('alert')
          .some((el: HTMLElement) =>
            /Could not read the selected role weight profile file/i.test(el.textContent ?? ''),
          ),
      );
    } finally {
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      globalThis.FileReader = originalFileReader;
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R745: pins role-weight-live-preview in MobileSheetFrame subHeader outside the scrollable sheet body', () => {
    const squad = makeComponentSquad();
    render(
      <RoleWeightEditorDrawer
        isOpen
        onClose={() => {}}
        slotLabel="ST"
        ipRoleName="Channel Forward"
        oopRoleName="Central Outlet Centre Forward"
        players={squad}
        profiles={[]}
        activeProfileId={DEFAULT_ROLE_WEIGHT_PROFILE_ID}
        activeProfile={null}
        activeRoleWeights={{}}
        onSelectProfile={() => {}}
        onCreateProfile={() => ({
          id: 'p1',
          name: 'Custom',
          updatedAt: '2027-02-14T12:00:00.000Z',
          roles: {},
        })}
        onDeleteProfile={() => {}}
        onSaveRoleWeights={() => {}}
        onResetRoleWeights={() => {}}
        onResetAllWeights={() => {}}
        onImportProfileJson={() => ({ ok: false as const, error: 'noop' })}
      />,
    );

    const preview = screen.getByTestId('role-weight-live-preview');
    const scrollBody = harness.document.querySelector('[data-scrollable-sheet-body="true"]');
    assert.ok(scrollBody, 'Expected MobileSheetFrame scrollable body');
    assert.equal(
      scrollBody.contains(preview),
      false,
      'role-weight-live-preview must be pinned in subHeader outside the scrollable sheet body',
    );
    assert.match(preview.textContent ?? '', /Live Impact Preview \(Top 3 Squad Fits\)/);
  });

  test('R746: enforces 44px mobile touch targets on sliders, Delete, and Choose File, and prevents New profile form overflow', () => {
    const squad = makeComponentSquad();
    const customProfile: RoleWeightProfile = {
      id: 'p-mobile',
      name: 'High Press Mobile',
      updatedAt: '2027-02-14T12:00:00.000Z',
      roles: { 'in::Channel Forward': { pace: 4.5 } },
    };

    render(
      <RoleWeightEditorDrawer
        isOpen
        onClose={() => {}}
        slotLabel="ST"
        ipRoleName="Channel Forward"
        oopRoleName="Central Outlet Centre Forward"
        players={squad}
        profiles={[customProfile]}
        activeProfileId={customProfile.id}
        activeProfile={customProfile}
        activeRoleWeights={customProfile.roles}
        onSelectProfile={() => {}}
        onCreateProfile={() => customProfile}
        onDeleteProfile={() => {}}
        onSaveRoleWeights={() => {}}
        onResetRoleWeights={() => {}}
        onResetAllWeights={() => {}}
        onImportProfileJson={() => ({ ok: false as const, error: 'noop' })}
      />,
    );

    // Attribute weight sliders use 44px mobile / 36px desktop hit areas with transparent background
    const sliders = harness.document.querySelectorAll('input[type="range"]');
    assert.ok(sliders.length > 0, 'Expected attribute weight sliders');
    for (const slider of Array.from(sliders)) {
      assert.match(slider.className, /\brole-weight-slider\b/);
      assert.match(slider.className, /\bmin-h-\[44px\]/);
      assert.match(slider.className, /\bdesktop-shell:min-h-\[36px\]/);
      assert.match(slider.className, /\bbg-transparent\b/);
      assert.doesNotMatch(slider.className, /\bh-2\b/);
      assert.doesNotMatch(slider.className, /\bbg-slate-700\b/);
    }

    // Delete profile button meets 44x44px mobile / 36x36px desktop touch target
    const deleteBtn = screen.getByRole('button', { name: 'Delete profile High Press Mobile' });
    assert.match(deleteBtn.className, /\bmin-w-\[44px\]/);
    assert.match(deleteBtn.className, /\bdesktop-shell:min-w-\[36px\]/);
    assert.match(deleteBtn.className, /\bmin-h-\[44px\]/);
    assert.match(deleteBtn.className, /\bshrink-0\b/);

    // New profile form wraps safely with min-w-0 w-full input and shrink-0 Create button
    fireEvent.click(screen.getByRole('button', { name: /New/i }));
    const nameInput = screen.getByLabelText('New profile name');
    const createBtn = screen.getByRole('button', { name: 'Create' });
    const newProfileForm = nameInput.closest('form');
    assert.ok(newProfileForm, 'Expected New profile form');
    assert.match(newProfileForm.className, /\bflex-wrap\b/);
    assert.match(nameInput.className, /\bmin-w-0\b/);
    assert.match(nameInput.className, /\bw-full\b/);
    assert.match(createBtn.className, /\bshrink-0\b/);

    // Choose File button uses 44px mobile / 36px desktop target inside a flex-wrap row
    fireEvent.click(screen.getByRole('button', { name: /Import JSON/i }));
    const chooseFileBtn = screen.getByRole('button', { name: 'Choose File' });
    const chooseFileRow = chooseFileBtn.parentElement;
    assert.ok(chooseFileRow, 'Expected Choose File parent row');
    assert.match(chooseFileRow.className, /\bflex-wrap\b/);
    assert.match(chooseFileBtn.className, /\binline-flex\b/);
    assert.match(chooseFileBtn.className, /\bitems-center\b/);
    assert.match(chooseFileBtn.className, /\bjustify-center\b/);
    assert.match(chooseFileBtn.className, /\bshrink-0\b/);
    assert.match(chooseFileBtn.className, /\bmin-h-\[44px\]/);
    assert.match(chooseFileBtn.className, /\bdesktop-shell:min-h-\[36px\]/);
    assert.match(chooseFileBtn.className, /\bpx-3\b/);
    assert.match(chooseFileBtn.className, /\brounded-lg\b/);
  });

  test('R756: useRoleWeightProfiles syncs sibling hooks in the same tab, isolates Demo Mode memory storage, and rolls back with quota warning on write failure', async () => {
    const { subscribeFeedback, __resetFeedbackBusForTests } =
      await import('../../utils/feedbackBus');
    const { subscribeRoleWeightProfilesUpdates } =
      await import('../../utils/roleWeightProfilesSchema');

    __resetFeedbackBusForTests();

    const backingPersistent = new Map<string, string>();
    const persistentStorage = {
      getItem: (k: string) => backingPersistent.get(k) ?? null,
      setItem: (k: string, v: string) => {
        backingPersistent.set(k, v);
      },
      removeItem: (k: string) => {
        backingPersistent.delete(k);
      },
    };
    const demoStorage = createMemoryStorage();

    const hookARef: { current: UseRoleWeightProfilesResult | null } = { current: null };
    const hookBRef: { current: UseRoleWeightProfilesResult | null } = { current: null };
    const demoARef: { current: UseRoleWeightProfilesResult | null } = { current: null };
    const demoBRef: { current: UseRoleWeightProfilesResult | null } = { current: null };

    function SiblingHarness() {
      hookARef.current = useRoleWeightProfiles('club:kvv-zelzate', persistentStorage);
      hookBRef.current = useRoleWeightProfiles('club:kvv-zelzate', persistentStorage);
      demoARef.current = useRoleWeightProfiles('club:kvv-zelzate', demoStorage);
      demoBRef.current = useRoleWeightProfiles('club:kvv-zelzate', demoStorage);
      return null;
    }

    render(<SiblingHarness />);

    // 1. Same-tab edit in hookA immediately syncs hookB without affecting Demo Mode hooks
    act(() => {
      hookARef.current!.saveRoleWeights('in', 'Centre Forward', { finishing: 5, pace: 4 });
    });
    assert.deepEqual(hookBRef.current!.activeRoleWeights, {
      'in::Centre Forward': { finishing: 5, pace: 4 },
    });
    assert.equal(hookBRef.current!.hasAnyCustomWeights, true);
    assert.deepEqual(demoARef.current!.activeRoleWeights, {});
    assert.deepEqual(demoBRef.current!.activeRoleWeights, {});

    // 2. Demo Mode same-tab edit syncs demoB without affecting persistent hooks
    act(() => {
      demoARef.current!.saveRoleWeights('out', 'Tracking Winger', { workRate: 5, stamina: 4.5 });
    });
    assert.deepEqual(demoBRef.current!.activeRoleWeights, {
      'out::Tracking Winger': { workRate: 5, stamina: 4.5 },
    });
    assert.deepEqual(hookBRef.current!.activeRoleWeights, {
      'in::Centre Forward': { finishing: 5, pace: 4 },
    });

    // 3. Direct unsubscribe cleans up listener set cleanly
    let directHits = 0;
    const unsubDirect = subscribeRoleWeightProfilesUpdates(() => {
      directHits += 1;
    }, persistentStorage);
    act(() => {
      hookARef.current!.resetRoleWeights('in', 'Centre Forward');
    });
    assert.equal(directHits, 1);
    assert.deepEqual(hookBRef.current!.activeRoleWeights, {});
    unsubDirect();

    // 4. QuotaExceededError during mutation keeps last persisted state and emits quota warning toast
    let failWrites = false;
    const quotaBacking = new Map<string, string>();
    const quotaStorage = {
      getItem: (k: string) => quotaBacking.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (failWrites) {
          const err = new Error('QuotaExceededError');
          err.name = 'QuotaExceededError';
          throw err;
        }
        quotaBacking.set(k, v);
      },
      removeItem: (k: string) => {
        quotaBacking.delete(k);
      },
    };

    const quotaRef: { current: UseRoleWeightProfilesResult | null } = { current: null };
    function QuotaHarness() {
      quotaRef.current = useRoleWeightProfiles('club:quota-fc', quotaStorage);
      return null;
    }

    render(<QuotaHarness />);

    act(() => {
      quotaRef.current!.saveRoleWeights('in', 'Centre Forward', { finishing: 4.5 });
    });
    const persistedProfileId = quotaRef.current!.activeProfileId;
    const persistedCount = quotaRef.current!.profiles.length;
    assert.equal(persistedCount, 1);

    const feedbackMessages: Array<{ tone: string; text: string }> = [];
    const unsubFeedback = subscribeFeedback((msg) => {
      feedbackMessages.push({ tone: msg.tone, text: msg.text });
    });

    try {
      failWrites = true;
      act(() => {
        quotaRef.current!.saveRoleWeights('in', 'Centre Forward', { finishing: 1, pace: 5 });
      });

      // Previous persisted state must remain intact
      assert.equal(quotaRef.current!.activeProfileId, persistedProfileId);
      assert.equal(quotaRef.current!.profiles.length, persistedCount);
      assert.deepEqual(quotaRef.current!.activeRoleWeights, {
        'in::Centre Forward': { finishing: 4.5 },
      });

      // Quota warning toast must have fired
      assert.ok(
        feedbackMessages.some(
          (m) =>
            m.tone === 'error' &&
            /Role weight profiles/i.test(m.text) &&
            /browser storage is full/i.test(m.text),
        ),
        `Expected quota warning toast, got: ${JSON.stringify(feedbackMessages)}`,
      );

      // Importing JSON while storage is full returns ok: false and does not commit
      const validJson = exportRoleWeightProfileJson({
        name: 'Blocked Import',
        roles: { 'in::Centre Forward': { pace: 5 } },
      });
      let importResult: ReturnType<UseRoleWeightProfilesResult['importProfileJson']> | null = null;
      act(() => {
        importResult = quotaRef.current!.importProfileJson(validJson, 'paste');
      });
      assert.equal(importResult!.ok, false);
      assert.equal(quotaRef.current!.profiles.length, persistedCount);
    } finally {
      unsubFeedback();
    }
  });

  test('R758: RoleWeightEditorDrawer guards unsaved edits on close/phase/profile switch and confirms Reset All & Delete profile with Escape disarm', () => {
    const squad = makeComponentSquad();
    const profile: RoleWeightProfile = {
      id: 'p1',
      name: 'High-Press Meta',
      updatedAt: '2027-02-14T12:00:00.000Z',
      roles: { 'in::Centre Forward': { pace: 5, acceleration: 4.5 } },
    };
    let closeCalls = 0;
    let selectedProfile = profile.id;
    let resetAllCalls = 0;
    let deletedProfileId = '';

    render(
      <RoleWeightEditorDrawer
        isOpen
        onClose={() => {
          closeCalls += 1;
        }}
        slotLabel="ST"
        ipRoleName="Centre Forward"
        oopRoleName="Pressing Centre Forward"
        players={squad}
        profiles={[profile]}
        activeProfileId={profile.id}
        activeProfile={profile}
        activeRoleWeights={profile.roles}
        onSelectProfile={(id) => {
          selectedProfile = id;
        }}
        onCreateProfile={(name) => ({ ...profile, id: 'p2', name })}
        onDeleteProfile={(id) => {
          deletedProfileId = id;
        }}
        onSaveRoleWeights={() => {}}
        onResetRoleWeights={() => {}}
        onResetAllWeights={() => {
          resetAllCalls += 1;
        }}
        onImportProfileJson={(raw) => parseImportedRoleWeightProfileJson(raw)}
      />,
    );

    // Edit a slider to create unsaved changes
    const firstSlider = screen.getAllByRole('slider')[0] as HTMLInputElement;
    fireEvent.change(firstSlider, { target: { value: '2.5' } });
    assert.equal(firstSlider.value, '2.5');

    // 1. Clicking Close arms discard confirmation instead of closing
    fireEvent.click(screen.getByRole('button', { name: 'Close role weight editor' }));
    assert.equal(closeCalls, 0);
    assert.ok(screen.getByTestId('role-weight-discard-confirm'));

    // 2. Pressing Escape while armed disarms confirmation without closing drawer and preserves draft
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    assert.equal(closeCalls, 0);
    assert.equal(screen.queryByTestId('role-weight-discard-confirm'), null);
    assert.equal((screen.getAllByRole('slider')[0] as HTMLInputElement).value, '2.5');

    // 3. Switching phase while dirty arms discard confirmation; Keep Editing preserves edits
    fireEvent.click(screen.getByRole('button', { name: /OOP: Pressing Centre Forward/i }));
    assert.ok(screen.getByTestId('role-weight-discard-confirm'));
    fireEvent.click(screen.getByRole('button', { name: 'Keep Editing' }));
    assert.equal(screen.queryByTestId('role-weight-discard-confirm'), null);
    assert.equal((screen.getAllByRole('slider')[0] as HTMLInputElement).value, '2.5');

    // 4. Switching profile while dirty arms discard confirmation; Discard Changes executes switch
    fireEvent.change(screen.getByRole('combobox'), {
      target: { value: DEFAULT_ROLE_WEIGHT_PROFILE_ID },
    });
    assert.equal(selectedProfile, profile.id);
    assert.ok(screen.getByTestId('role-weight-discard-confirm'));
    fireEvent.click(screen.getByRole('button', { name: 'Discard Changes' }));
    assert.equal(selectedProfile, DEFAULT_ROLE_WEIGHT_PROFILE_ID);

    // 5. Reset All arms inline confirmation naming profile; Escape disarms without closing drawer
    const resetAllBtn = screen.getByRole('button', { name: /Reset All/i });
    fireEvent.click(resetAllBtn);
    assert.equal(resetAllCalls, 0);
    const resetConfirmBox = screen.getByTestId('role-weight-reset-all-confirm');
    assert.match(resetConfirmBox.textContent ?? '', /High-Press Meta/);
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    assert.equal(closeCalls, 0);
    assert.equal(screen.queryByTestId('role-weight-reset-all-confirm'), null);
    assert.equal(harness.document.activeElement, resetAllBtn);

    // 6. Delete profile arms inline confirmation naming profile; Cancel restores focus; Confirm deletes
    const deleteProfileBtn = screen.getByRole('button', {
      name: /Delete profile High-Press Meta/i,
    });
    fireEvent.click(deleteProfileBtn);
    assert.equal(deletedProfileId, '');
    const deleteConfirmBox = screen.getByTestId('role-weight-delete-profile-confirm');
    assert.match(deleteConfirmBox.textContent ?? '', /High-Press Meta/);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    assert.equal(deletedProfileId, '');
    assert.equal(harness.document.activeElement, deleteProfileBtn);

    fireEvent.click(deleteProfileBtn);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));
    assert.equal(deletedProfileId, 'p1');
    assert.ok(
      screen
        .getAllByRole('status')
        .some((el: HTMLElement) => /Deleted profile "High-Press Meta"/i.test(el.textContent ?? '')),
    );
  });

  test('R877: keeps sticky footer CTA as sole solid emerald primary button when New Profile and Import JSON panels are open', () => {
    const squad = makeComponentSquad();
    const { container } = render(
      <RoleWeightEditorDrawer
        isOpen={true}
        onClose={() => {}}
        slotLabel="ST"
        ipRoleName="Centre Forward"
        oopRoleName="Pressing Centre Forward"
        players={squad}
        profiles={[]}
        activeProfileId={DEFAULT_ROLE_WEIGHT_PROFILE_ID}
        activeProfile={null}
        activeRoleWeights={{}}
        onSelectProfile={() => {}}
        onCreateProfile={(name) => ({
          id: 'p-new',
          name,
          updatedAt: '2027-02-14T12:00:00.000Z',
          roles: {},
        })}
        onDeleteProfile={() => {}}
        onSaveRoleWeights={() => {}}
        onResetRoleWeights={() => {}}
        onResetAllWeights={() => {}}
        onImportProfileJson={(raw) => parseImportedRoleWeightProfileJson(raw)}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /New/i }));
    fireEvent.click(screen.getByRole('button', { name: /Import JSON/i }));

    const createBtn = screen.getByRole('button', { name: 'Create' });
    const applyImportBtn = screen.getByRole('button', { name: 'Apply Import' });
    assert.doesNotMatch(createBtn.className, /(?:^|\s)bg-emerald-500(?:\s|$)/);
    assert.doesNotMatch(applyImportBtn.className, /(?:^|\s)bg-emerald-500(?:\s|$)/);
    assert.match(createBtn.className, /\bmin-h-\[44px\]/);
    assert.match(createBtn.className, /\bdesktop-shell:min-h-\[36px\]/);
    assert.match(applyImportBtn.className, /\bmin-h-\[44px\]/);
    assert.match(applyImportBtn.className, /\bdesktop-shell:min-h-\[36px\]/);

    const solidPrimaryBtns = Array.from(container.querySelectorAll('button')).filter((btn) =>
      /(?:^|\s)bg-emerald-500(?:\s|$)/.test(btn.className),
    );
    assert.equal(solidPrimaryBtns.length, 1);
    assert.equal(solidPrimaryBtns[0].getAttribute('data-testid'), 'save-role-weights-btn');
  });

  test('allows attribute slider headers, labels, and tier badges to wrap cleanly at 200% mobile text scaling', () => {
    const squad = makeComponentSquad();
    render(
      <RoleWeightEditorDrawer
        isOpen={true}
        onClose={() => {}}
        slotLabel="ST"
        ipRoleName="Centre Forward"
        oopRoleName="Pressing Centre Forward"
        players={squad}
        profiles={[]}
        activeProfileId={DEFAULT_ROLE_WEIGHT_PROFILE_ID}
        activeProfile={null}
        activeRoleWeights={{ 'in::Centre Forward': { acceleration: 4.5 } }}
        onSelectProfile={() => {}}
        onCreateProfile={(name) => ({
          id: 'p-new',
          name,
          updatedAt: '2027-02-14T12:00:00.000Z',
          roles: {},
        })}
        onDeleteProfile={() => {}}
        onSaveRoleWeights={() => {}}
        onResetRoleWeights={() => {}}
        onResetAllWeights={() => {}}
        onImportProfileJson={(raw) => parseImportedRoleWeightProfileJson(raw)}
      />,
    );

    const accelLabel = screen.getByText('Acceleration');
    assert.equal(accelLabel.tagName, 'LABEL');
    assert.doesNotMatch(accelLabel.className, /\btruncate\b/);
    assert.match(accelLabel.className, /\bbreak-words\b/);
    assert.match(accelLabel.className, /\bleading-snug\b/);

    const innerGroup = accelLabel.parentElement as HTMLElement;
    assert.match(innerGroup.className, /\bflex-wrap\b/);
    assert.match(innerGroup.className, /\bgap-y-1\b/);
    assert.match(innerGroup.className, /\bmin-w-0\b/);

    const outerHeader = innerGroup.parentElement as HTMLElement;
    assert.match(outerHeader.className, /\bflex-wrap\b/);
    assert.match(outerHeader.className, /\bgap-y-1\b/);

    // Modified amber indicator dot stays inside the wrapping label group
    const amberDot = innerGroup.querySelector('.bg-amber-400');
    assert.ok(amberDot, 'modified attribute should render amber indicator dot inside label group');

    // Tier StatusBadge uses default wrapping (whitespace-normal break-words max-w-full, no whitespace-nowrap)
    const tierBadge = Array.from(innerGroup.querySelectorAll('span')).find((el) =>
      /^(Key|Pref|Extra)\s+\(\d+\.\d\)$/.test(el.textContent?.trim() ?? ''),
    );
    assert.ok(tierBadge, 'attribute header should render tier StatusBadge');
    assert.match(tierBadge.className, /\bwhitespace-normal\b/);
    assert.match(tierBadge.className, /\bbreak-words\b/);
    assert.doesNotMatch(tierBadge.className, /\bwhitespace-nowrap\b/);

    // Trailing multiplier stays shrink-0 and right-aligned via ml-auto
    const multiplier = outerHeader.lastElementChild as HTMLElement;
    assert.equal(multiplier.textContent?.trim(), '4.5x');
    assert.match(multiplier.className, /\bshrink-0\b/);
    assert.match(multiplier.className, /\bml-auto\b/);

    // Slider preserves 44px mobile touch target
    const accelSlider = screen.getByRole('slider', { name: /Acceleration weight/i });
    assert.match(accelSlider.className, /\bmin-h-\[44px\]/);
  });

  test('R947/R952: widens desktop modal to lg:max-w-4xl, stretches phase and profile cards equally, splits Profile actions into two rows without lg:min-w-0, and exposes full-label select tooltip', () => {
    const squad = makeComponentSquad();
    let exportedProfile = false;
    const savedCalls: Array<{ phase: string; roleName: string }> = [];
    const customProfile = {
      id: 'p-custom',
      name: 'High Press Gegenpress System',
      updatedAt: '2027-02-14T12:00:00.000Z',
      roles: {
        'in::Channel Forward': { acceleration: 4.5 },
      },
    };
    const { rerender } = render(
      <RoleWeightEditorDrawer
        isOpen={true}
        onClose={() => {}}
        slotLabel="ST"
        ipRoleName="Channel Forward"
        oopRoleName="Central Outlet Centre Forward"
        players={squad}
        profiles={[customProfile]}
        activeProfileId={DEFAULT_ROLE_WEIGHT_PROFILE_ID}
        activeProfile={null}
        activeRoleWeights={{}}
        onSelectProfile={() => {}}
        onCreateProfile={(name) => ({
          id: 'p-new',
          name,
          updatedAt: '2027-02-14T12:00:00.000Z',
          roles: {},
        })}
        onDeleteProfile={() => {}}
        onSaveRoleWeights={(phase, roleName) => {
          savedCalls.push({ phase, roleName });
        }}
        onResetRoleWeights={() => {}}
        onResetAllWeights={() => {}}
        onImportProfileJson={(raw) => {
          exportedProfile = true;
          return parseImportedRoleWeightProfileJson(raw);
        }}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: /Role weight editor for Channel Forward/i });
    const sheetSurface = dialog.firstElementChild as HTMLElement;
    assert.ok(sheetSurface, 'Expected dialog sheet surface element');
    assert.match(sheetSurface.className, /\bsm:max-w-2xl\b/);
    assert.match(sheetSurface.className, /\blg:max-w-4xl\b/);
    assert.doesNotMatch(sheetSurface.className, /\bsm:max-w-xl\b/);

    // Phase switcher and profile bar sit inside responsive 1-col / lg:12-col control row with items-stretch
    const controlsRow = screen.getByTestId('role-weight-controls-row');
    assert.match(controlsRow.className, /\bgrid-cols-1\b/);
    assert.match(controlsRow.className, /\blg:grid-cols-12\b/);
    assert.match(controlsRow.className, /\bitems-stretch\b/);
    assert.doesNotMatch(controlsRow.className, /\bitems-start\b/);

    const ipBtn = screen.getByRole('button', { name: /IP: Channel Forward/i });
    const oopBtn = screen.getByRole('button', { name: /OOP: Central Outlet Centre Forward/i });
    assert.match(oopBtn.className, /\bbreak-words\b/);
    assert.match(oopBtn.className, /\bmax-w-full\b/);

    // Profile select keeps min-w-40 without lg:min-w-0, exposes full-label title tooltip, and Import/Export sit on a dedicated second sibling row
    const profileSelect = screen.getByLabelText('Profile');
    const importBtn = screen.getByRole('button', { name: /Import JSON/i });
    const exportBtn = screen.getByRole('button', { name: /Export JSON/i });
    assert.match(profileSelect.className, /\bmin-w-40\b/);
    assert.doesNotMatch(profileSelect.className, /\blg:min-w-0\b/);
    assert.doesNotMatch(profileSelect.parentElement?.className ?? '', /\blg:flex-nowrap\b/);
    assert.equal(profileSelect.getAttribute('title'), 'FM27 Default (3:1)');
    assert.notEqual(
      profileSelect.parentElement,
      importBtn.parentElement,
      'Import/Export JSON should occupy a dedicated sibling row below the profile select row',
    );
    assert.equal(
      profileSelect.parentElement?.parentElement,
      importBtn.parentElement?.parentElement,
      'Profile select row and Import/Export row should be siblings inside the Profile card',
    );
    assert.equal(importBtn.parentElement, exportBtn.parentElement);

    // Slider panel switches to 1-col mobile / 2-col desktop grid
    const tabPanel = screen.getByRole('tabpanel');
    assert.match(tabPanel.className, /\bgrid\b/);
    assert.match(tabPanel.className, /\bgrid-cols-1\b/);
    assert.match(tabPanel.className, /\blg:grid-cols-2\b/);
    assert.match(tabPanel.className, /\bgap-2\b/);

    // Interactive phase switching, import panel toggle, and slider editing remain wired
    fireEvent.click(oopBtn);
    assert.equal(oopBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(ipBtn.getAttribute('aria-pressed'), 'false');

    fireEvent.click(importBtn);
    const jsonTextarea = screen.getByLabelText('Paste role weight profile JSON');
    fireEvent.change(jsonTextarea, { target: { value: '{bad-json' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply Import' }));
    assert.equal(exportedProfile, true);

    const accelSlider = screen.getByRole('slider', { name: /Acceleration weight/i });
    fireEvent.change(accelSlider, { target: { value: '4.5' } });
    fireEvent.click(screen.getByTestId('save-role-weights-btn'));
    assert.equal(savedCalls.length, 1);
    assert.equal(savedCalls[0]?.phase, 'out');

    // Custom profile updates the select title tooltip with role count
    rerender(
      <RoleWeightEditorDrawer
        isOpen={true}
        onClose={() => {}}
        slotLabel="ST"
        ipRoleName="Channel Forward"
        oopRoleName="Central Outlet Centre Forward"
        players={squad}
        profiles={[customProfile]}
        activeProfileId={customProfile.id}
        activeProfile={customProfile}
        activeRoleWeights={customProfile.roles}
        onSelectProfile={() => {}}
        onCreateProfile={(name) => ({
          id: 'p-new',
          name,
          updatedAt: '2027-02-14T12:00:00.000Z',
          roles: {},
        })}
        onDeleteProfile={() => {}}
        onSaveRoleWeights={(phase, roleName) => {
          savedCalls.push({ phase, roleName });
        }}
        onResetRoleWeights={() => {}}
        onResetAllWeights={() => {}}
        onImportProfileJson={(raw) => {
          exportedProfile = true;
          return parseImportedRoleWeightProfileJson(raw);
        }}
      />,
    );
    assert.equal(
      screen.getByLabelText('Profile').getAttribute('title'),
      'High Press Gegenpress System (1 role)',
    );
  });

  test('R974: Reset Role hands focus to Save Role Weights when disabled and announces reset in polite status region', () => {
    const squad = makeComponentSquad();
    let resetCalls = 0;

    render(
      <RoleWeightEditorDrawer
        isOpen={true}
        onClose={() => {}}
        slotLabel="ST"
        ipRoleName="Channel Forward"
        oopRoleName="Central Outlet Centre Forward"
        players={squad}
        profiles={[]}
        activeProfileId={DEFAULT_ROLE_WEIGHT_PROFILE_ID}
        activeProfile={null}
        activeRoleWeights={{}}
        onSelectProfile={() => {}}
        onCreateProfile={(name) => ({
          id: 'p-new',
          name,
          updatedAt: '2027-02-14T12:00:00.000Z',
          roles: {},
        })}
        onDeleteProfile={() => {}}
        onSaveRoleWeights={() => {}}
        onResetRoleWeights={() => {
          resetCalls += 1;
        }}
        onResetAllWeights={() => {}}
        onImportProfileJson={(raw) => parseImportedRoleWeightProfileJson(raw)}
      />,
    );

    const resetRoleBtn = screen.getByRole('button', { name: 'Reset Role' }) as HTMLButtonElement;
    assert.equal(resetRoleBtn.disabled, true);

    // Edit an attribute weight so Reset Role becomes enabled
    const accelSlider = screen.getByRole('slider', { name: /Acceleration weight/i });
    fireEvent.change(accelSlider, { target: { value: '5' } });
    assert.equal(resetRoleBtn.disabled, false);

    // Focus and activate Reset Role -> arms inline confirmation without resetting yet
    resetRoleBtn.focus();
    assert.equal(document.activeElement, resetRoleBtn);
    fireEvent.click(resetRoleBtn);

    assert.equal(resetCalls, 0);
    const confirmResetRoleBtn = screen.getByRole('button', { name: 'Confirm Reset Role' });
    assert.equal(document.activeElement, confirmResetRoleBtn);

    // Confirm Reset Role -> resets role, disables Reset Role, and hands focus to Save Role Weights
    fireEvent.click(confirmResetRoleBtn);
    assert.equal(resetCalls, 1);
    assert.equal(resetRoleBtn.disabled, true);

    // Focus must move deterministically to Save Role Weights (not document.body)
    const saveBtn = screen.getByTestId('save-role-weights-btn');
    assert.equal(document.activeElement, saveBtn);
    assert.notEqual(document.activeElement, document.body);

    // Polite status region announces the reset
    const statusRegions = screen.getAllByRole('status');
    assert.ok(
      statusRegions.some((node: HTMLElement) =>
        /Reset Channel Forward weights to default 3:1\./.test(node.textContent ?? ''),
      ),
      'Expected polite status region to announce role weight reset',
    );
  });

  test('R975: Reset Role inline confirmation supports Cancel, Escape disarm without closing drawer, mutual exclusion, and feedback.undo recovery', () => {
    __resetFeedbackBusForTests();
    const squad = makeComponentSquad();
    const profile: RoleWeightProfile = {
      id: 'p1',
      name: 'High-Press Meta',
      updatedAt: '2027-02-14T12:00:00.000Z',
      roles: { 'in::Centre Forward': { pace: 5, acceleration: 4.5 } },
    };
    let closeCalls = 0;
    let resetRoleCalls = 0;

    const { unmount } = render(
      <RoleWeightEditorDrawer
        isOpen={true}
        onClose={() => {
          closeCalls += 1;
        }}
        slotLabel="ST"
        ipRoleName="Centre Forward"
        oopRoleName="Pressing Centre Forward"
        players={squad}
        profiles={[profile]}
        activeProfileId={profile.id}
        activeProfile={profile}
        activeRoleWeights={profile.roles}
        onSelectProfile={() => {}}
        onCreateProfile={(name) => ({ ...profile, id: 'p2', name })}
        onDeleteProfile={() => {}}
        onSaveRoleWeights={() => {}}
        onResetRoleWeights={() => {
          resetRoleCalls += 1;
        }}
        onResetAllWeights={() => {}}
        onImportProfileJson={(raw) => parseImportedRoleWeightProfileJson(raw)}
      />,
    );

    const resetRoleBtn = screen.getByRole('button', { name: 'Reset Role' });

    // 1. Clicking Reset Role arms inline confirmation naming the active role
    fireEvent.click(resetRoleBtn);
    assert.equal(resetRoleCalls, 0);
    const confirmBanner = screen.getByTestId('role-weight-reset-role-confirm');
    assert.match(confirmBanner.textContent ?? '', /Centre Forward/);
    assert.equal(
      document.activeElement,
      screen.getByRole('button', { name: 'Confirm Reset Role' }),
    );

    // 2. Clicking Cancel disarms and restores focus to Reset Role
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    assert.equal(resetRoleCalls, 0);
    assert.equal(screen.queryByTestId('role-weight-reset-role-confirm'), null);
    assert.equal(document.activeElement, resetRoleBtn);

    // 3. Pressing Escape disarms without closing the drawer and restores focus to Reset Role
    fireEvent.click(resetRoleBtn);
    assert.ok(screen.getByTestId('role-weight-reset-role-confirm'));
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    assert.equal(closeCalls, 0);
    assert.equal(resetRoleCalls, 0);
    assert.equal(screen.queryByTestId('role-weight-reset-role-confirm'), null);
    assert.equal(document.activeElement, resetRoleBtn);

    // 4. Mutual exclusion: arming Reset All disarms Reset Role, and arming Reset Role disarms Reset All
    fireEvent.click(resetRoleBtn);
    assert.ok(screen.getByTestId('role-weight-reset-role-confirm'));
    fireEvent.click(screen.getByRole('button', { name: /Reset All/i }));
    assert.equal(screen.queryByTestId('role-weight-reset-role-confirm'), null);
    assert.ok(screen.getByTestId('role-weight-reset-all-confirm'));
    fireEvent.click(resetRoleBtn);
    assert.equal(screen.queryByTestId('role-weight-reset-all-confirm'), null);
    assert.ok(screen.getByTestId('role-weight-reset-role-confirm'));

    unmount();

    // 5. useRoleWeightProfiles.resetRoleWeights emits feedback.undo for persisted overrides, restores on Undo, and skips toast when absent
    const storage = createMemoryStorage();
    const undoEvents: Array<{ text: string; run: () => void }> = [];
    const unsubscribe = subscribeFeedback((msg) => {
      if (msg.isUndo && msg.action) {
        undoEvents.push({
          text: msg.text,
          run: () => {
            void msg.action!.run();
          },
        });
      }
    });

    const hookApiRef: { current: ReturnType<typeof useRoleWeightProfiles> | null } = {
      current: null,
    };
    const HookProbe: React.FC = () => {
      hookApiRef.current = useRoleWeightProfiles();
      return null;
    };

    try {
      render(
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:r975-undo"
          sessionResetNonce={1}
          storage={storage}
        >
          <HookProbe />
        </WorkspaceSessionProvider>,
      );

      assert.ok(hookApiRef.current);
      // Save custom weights for Centre Forward (auto-creates a profile)
      act(() => {
        hookApiRef.current!.saveRoleWeights('in', 'Centre Forward', { pace: 5, acceleration: 4.5 });
      });
      assert.deepEqual(hookApiRef.current!.activeRoleWeights['in::Centre Forward'], {
        pace: 5,
        acceleration: 4.5,
      });

      // Resetting a role with NO saved override performs no write and emits no undo toast
      act(() => {
        hookApiRef.current!.resetRoleWeights('out', 'Pressing Centre Forward');
      });
      assert.equal(undoEvents.length, 0);

      // Resetting a saved role clears it and emits an undo toast
      act(() => {
        hookApiRef.current!.resetRoleWeights('in', 'Centre Forward');
      });
      assert.equal(hookApiRef.current!.activeRoleWeights['in::Centre Forward'], undefined);
      assert.equal(undoEvents.length, 1);
      assert.match(undoEvents[0].text, /Reset Centre Forward weights to default 3:1/);

      // Invoking Undo restores the saved weights
      act(() => {
        undoEvents[0].run();
      });
      assert.deepEqual(hookApiRef.current!.activeRoleWeights['in::Centre Forward'], {
        pace: 5,
        acceleration: 4.5,
      });

      // Reset again, delete the profile, then invoke Undo -> no-ops cleanly without recreating profile
      act(() => {
        hookApiRef.current!.resetRoleWeights('in', 'Centre Forward');
      });
      assert.equal(undoEvents.length, 2);
      const profileId = hookApiRef.current!.activeProfileId;
      act(() => {
        hookApiRef.current!.deleteProfile(profileId);
      });
      act(() => {
        undoEvents[1].run();
      });
      assert.equal(hookApiRef.current!.profiles.length, 0);
    } finally {
      unsubscribe();
      __resetFeedbackBusForTests();
    }
  });
});
