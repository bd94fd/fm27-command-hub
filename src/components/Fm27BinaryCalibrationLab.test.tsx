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
  waitFor,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { makeComponentHydratedSave } from '../test/componentFixtures';
import type { DecodedFmSavePayload } from '../utils/fmSaveHydrator';
import type { DeepTacticRecord } from '../types/fmSave';
import { PLAYER_COPY } from '../utils/playerCopyCatalog';
import {
  FM27_DICTIONARY_STORAGE_KEY,
  FM27_PLAYER_INSTRUCTION_CATALOG,
  loadFm27BinaryDictionary,
} from '../utils/fm27BinaryDictionary';
import {
  __resetFeedbackBusForTests,
  subscribeFeedback,
  type FeedbackMessage,
} from '../utils/feedbackBus';
import { Fm27BinaryCalibrationLab } from './Fm27BinaryCalibrationLab';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../utils/lazyModuleCache';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';

function makeRawTiBytes(overrides: Record<number, number> = {}): number[] {
  const bytes = new Array<number>(19).fill(0);
  bytes[0] = 0x04;
  bytes[2] = 0x11;
  bytes[5] = 0x22;
  for (const [k, v] of Object.entries(overrides)) {
    bytes[Number(k)] = v;
  }
  return bytes;
}

function makeTactic(overrides: Partial<DeepTacticRecord> = {}): DeepTacticRecord {
  return {
    index: 0,
    name: '4-3-3 Press',
    styleName: 'Gegenpress',
    mentality: 'Positive',
    inPossessionFormation: '4-3-3 DM Wide',
    outOfPossessionFormation: '4-4-2',
    isActive: true,
    teamInstructions: {
      styleCode: 7,
      rawTeamInstructionBytes: makeRawTiBytes(),
    },
    slots: [
      {
        slotIndex: 0,
        position: 'ST (C)',
        outOfPossessionPosition: 'ST (C)',
        playerUid: 2011,
        playerName: 'Sam Peeters',
        ipRoleBits: '00001010',
        oopRoleBits: '00001100',
        ipTrailBits: '0101',
        oopTrailBits: '0110',
        ipRoleCoreSignature: 'core-ip-st-1',
        oopRoleCoreSignature: 'core-oop-st-1',
        ipSettingUnits: [
          {
            index: 0,
            headHex: '0x1a',
            firstBits: 3,
            secondLow: 1,
            secondMid: 2,
            secondHigh: 0,
            signature: 'u-ip-01',
          },
        ],
        oopSettingUnits: [
          {
            index: 0,
            headHex: '0x2b',
            firstBits: 5,
            secondLow: 2,
            secondMid: 1,
            secondHigh: 0,
            signature: 'u-oop-01',
          },
        ],
      },
      {
        slotIndex: 1,
        position: 'M (C)',
        outOfPossessionPosition: 'DM',
        playerUid: 2007,
        playerName: 'Milo Vermeulen',
        ipRoleBits: '00110011',
        oopRoleBits: '00110101',
        ipRoleCoreSignature: 'core-ip-mc-1',
        oopRoleCoreSignature: 'core-oop-dm-1',
        ipSettingUnits: [],
        oopSettingUnits: [],
      },
    ],
    ...overrides,
  };
}

function makeDecodedPayload(overrides: Partial<DecodedFmSavePayload> = {}): DecodedFmSavePayload {
  const base = makeComponentHydratedSave().decodedPayload!;
  return {
    ...base,
    meta: {
      ...base.meta,
      build: '27.9.0-test',
      knownBuild: false,
      patchCompatibility: {
        detectedBuild: '27.9.0-test',
        isFm27: true,
        layoutStatus: 'dynamic',
        layoutBase: '27.2',
        isUntestedBuild: true,
        runtimePatchesApplied: true,
        dynamicBuildRegistered: true,
        sections: [{ id: 'tactics', label: 'Tactics', status: 'clean' }],
        summary: 'Dynamic layout inheritance active for 27.9.0-test',
      },
    },
    tactics: [
      makeTactic({ index: 0, name: '4-3-3 Press' }),
      makeTactic({
        index: 1,
        name: '5-3-2 Block',
        slots: [
          {
            slotIndex: 0,
            position: 'D (C)',
            outOfPossessionPosition: 'D (C)',
            playerUid: 2003,
            playerName: 'Bram Maes',
            ipRoleBits: '10000001',
            oopRoleBits: '10000010',
            ipRoleCoreSignature: 'core-ip-dc-2',
            oopRoleCoreSignature: 'core-oop-dc-2',
            ipSettingUnits: [],
            oopSettingUnits: [],
          },
        ],
      }),
    ],
    binaryForensics: {
      fmBuild: '27.9.0-test',
      fmsaveVersion: '0.18.6',
      sections: [{ name: 'tactics', schema: 12, sizeBytes: 4096 }],
      governanceProbes: [
        {
          id: 'probe-1',
          section: 'club_governance',
          anchorLabel: 'board_block',
          anchorOffset: 100,
          windowStart: 96,
          bytesHex: '00460000',
          u8Values: [0, 70, 0, 0],
        },
      ],
      promiseCandidates: [],
      managerContractProbes: [],
    },
    ...overrides,
  };
}

function makeValidFmFile(name = 'compare.fm'): File {
  // Valid FMF header: 0x02 0x01 'f' 'm' 'f' '.' plus padding >= 8 bytes
  const header = new Uint8Array([0x02, 0x01, 0x66, 0x6d, 0x66, 0x2e, 0x00, 0x00, 0x01, 0x02]);
  return new File([header], name, { type: 'application/octet-stream' });
}

describe('Fm27BinaryCalibrationLab interactive handlers', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 900 });
    harness.window.localStorage.clear();
  });

  afterEach(() => {
    harness.window.localStorage.clear();
    harness.cleanup();
  });

  test('switches tabs (roles, instructions, diff, governance), switches tactic slots, and toggles technical details', async () => {
    const payload = makeDecodedPayload();
    let closeCalls = 0;

    render(
      <Fm27BinaryCalibrationLab
        isOpen={true}
        decodedPayload={payload}
        onClose={() => {
          closeCalls += 1;
        }}
        onDictionaryChanged={() => {}}
      />,
    );

    // Roles tab active initially with Slot 1 player
    assert.ok(screen.getByText('Sam Peeters'));

    // Switch tactic slot to Slot 2
    fireEvent.click(screen.getByRole('button', { name: 'Slot 2: 5-3-2 Block' }));
    assert.ok(screen.getByText('Bram Maes'));
    fireEvent.click(screen.getByRole('button', { name: 'Slot 1: 4-3-3 Press' }));
    assert.ok(screen.getByText('Sam Peeters'));

    // Toggle Technical Details disclosure footer
    const techBtn = screen.getByRole('button', {
      name: new RegExp(PLAYER_COPY.calibration.technicalDetailsLabel),
    });
    assert.equal(techBtn.getAttribute('aria-expanded'), 'false');
    fireEvent.click(techBtn);
    assert.equal(techBtn.getAttribute('aria-expanded'), 'true');
    assert.ok(screen.getByText('IP Core Signature'));
    assert.ok(screen.getByText('OOP Core Signature'));

    // Switch to instructions tab
    fireEvent.click(
      screen.getByRole('tab', { name: new RegExp(PLAYER_COPY.calibration.tabs.instructions) }),
    );
    assert.ok(screen.getByText(/19-Byte Team Instruction Matrix/));

    // Switch to diff tab
    fireEvent.click(
      screen.getByRole('tab', { name: new RegExp(PLAYER_COPY.calibration.tabs.diff) }),
    );
    assert.ok(screen.getByText('Pure .fm-to-.fm Binary Diff Engine'));

    // Switch to governance tab and await lazy Suspense resolution
    fireEvent.click(
      screen.getByRole('tab', { name: new RegExp(PLAYER_COPY.calibration.tabs.governance) }),
    );
    await waitFor(
      () => {
        assert.ok(screen.getByText('Patch Compatibility Self-Diagnostics'));
      },
      { timeout: 5000 },
    );

    // Close modal button
    fireEvent.click(screen.getByRole('button', { name: PLAYER_COPY.calibration.closeAriaLabel }));
    assert.equal(closeCalls, 1);
    await act(async () => {
      await harness.flushMicrotasks(10);
    });
  });

  test('executes handleBindRole, handleBindTiByte, handleBindPiUnit, and handleCopyPatchDiagnosticReport', async () => {
    const payload = makeDecodedPayload();
    let dictChangedCount = 0;

    render(
      <Fm27BinaryCalibrationLab
        isOpen={true}
        decodedPayload={payload}
        onClose={() => {}}
        onDictionaryChanged={() => {
          dictChangedCount += 1;
        }}
      />,
    );

    // 1. handleBindRole (IP and OOP)
    const ipSelect = screen.getByLabelText('Bind IP Role for Sam Peeters') as HTMLSelectElement;
    const firstIpOption = Array.from(ipSelect.options).find((o) => o.value !== '');
    assert.ok(firstIpOption, 'Expected at least one valid IP role option');
    fireEvent.change(ipSelect, { target: { value: firstIpOption.value } });
    assert.equal(dictChangedCount, 1);
    assert.ok(screen.getByText(new RegExp(`Bound ST \\(C\\) IP.*${firstIpOption.value}`)));

    const oopSelect = screen.getByLabelText('Bind OOP Role for Sam Peeters') as HTMLSelectElement;
    const firstOopOption = Array.from(oopSelect.options).find((o) => o.value !== '');
    assert.ok(firstOopOption, 'Expected at least one valid OOP role option');
    fireEvent.change(oopSelect, { target: { value: firstOopOption.value } });
    assert.equal(dictChangedCount, 2);

    // 2. handleCopyPatchDiagnosticReport (success + failure)
    const copyBannerBtn = screen.getByRole('button', { name: /Copy Patch Diagnostic Report/i });
    fireEvent.click(copyBannerBtn);
    await waitFor(() => {
      assert.ok(screen.getByText('Patch diagnostic report copied to clipboard.'));
    });
    assert.equal(harness.clipboard.writtenTexts.length, 1);

    harness.clipboard.setFailNext(true);
    fireEvent.click(copyBannerBtn);
    await waitFor(() => {
      assert.ok(screen.getByText('Could not copy the patch diagnostic report automatically.'));
    });

    // 3. Switch to Instructions tab -> styleCode, handleBindTiByte, handleBindPiUnit
    fireEvent.click(
      screen.getByRole('tab', { name: new RegExp(PLAYER_COPY.calibration.tabs.instructions) }),
    );

    const styleSelect = screen.getByLabelText('Map tactical preset styleCode') as HTMLSelectElement;
    const firstStyle = Array.from(styleSelect.options).find((o) => o.value !== '');
    assert.ok(firstStyle);
    fireEvent.change(styleSelect, { target: { value: firstStyle.value } });
    assert.equal(dictChangedCount, 3);

    // Select TI[02] byte and bind it
    const ti02Button = screen.getByRole('button', { name: /TI\[02\]/ });
    fireEvent.click(ti02Button);
    fireEvent.change(screen.getByLabelText('Phase'), { target: { value: 'out_of_possession' } });
    fireEvent.change(screen.getByLabelText('Match type'), { target: { value: 'bitmask' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Rule' }));
    assert.equal(dictChangedCount, 4);
    assert.ok(screen.getByText(/Bound TI\[02\] = 0x11/));

    // Close TI editor
    fireEvent.click(screen.getByRole('button', { name: 'Close editor' }));
    assert.equal(screen.queryByRole('button', { name: 'Save Rule' }), null);

    // 4. handleBindPiUnit (IP and OOP)
    const ipUnitSelect = screen.getByLabelText(
      /Mapped FM27 IP player instruction for unit u-ip-01/,
    ) as HTMLSelectElement;
    const firstIpPi = Array.from(ipUnitSelect.options).find((o) => o.value !== '');
    assert.ok(firstIpPi);
    fireEvent.change(ipUnitSelect, { target: { value: firstIpPi.value } });
    assert.equal(dictChangedCount, 5);
    assert.ok(screen.getByText(/Bound IP unit u-ip-01/));

    fireEvent.click(screen.getByRole('button', { name: 'OOP Units' }));
    const oopUnitSelect = screen.getByLabelText(
      /Mapped FM27 OOP player instruction for unit u-oop-01/,
    ) as HTMLSelectElement;
    const firstOopPi = Array.from(oopUnitSelect.options).find((o) => o.value !== '');
    assert.ok(firstOopPi);
    fireEvent.change(oopUnitSelect, { target: { value: firstOopPi.value } });
    assert.equal(dictChangedCount, 6);
    assert.ok(screen.getByText(/Bound OOP unit u-oop-01/));

    await act(async () => {
      await harness.flushMicrotasks(10);
    });
  });

  test('executes handleLoadComparisonFmSave (success + handleBindGovOffset) and error path', async () => {
    const payloadA = makeDecodedPayload();
    const payloadB = makeDecodedPayload({
      meta: {
        ...payloadA.meta,
        gameDateDmy: '21/03/2027',
        saveName: 'compare.fm',
      },
      tactics: [
        makeTactic({
          index: 0,
          name: '4-3-3 Press',
          teamInstructions: {
            styleCode: 7,
            rawTeamInstructionBytes: makeRawTiBytes({ 2: 0x33 }),
          },
          slots: [
            {
              ...payloadA.tactics![0].slots![0],
              ipRoleBits: '00001111',
              ipRoleCoreSignature: 'core-ip-st-changed',
              ipSettingUnits: [
                {
                  index: 0,
                  headHex: '0x1a',
                  firstBits: 3,
                  secondLow: 1,
                  secondMid: 2,
                  secondHigh: 0,
                  signature: 'u-ip-01',
                },
                {
                  index: 1,
                  headHex: '0x4c',
                  firstBits: 7,
                  secondLow: 3,
                  secondMid: 0,
                  secondHigh: 0,
                  signature: 'u-ip-added',
                },
              ],
            },
          ],
        }),
      ],
      binaryForensics: {
        ...payloadA.binaryForensics!,
        governanceProbes: [
          {
            id: 'probe-1',
            section: 'club_governance',
            anchorLabel: 'board_block',
            anchorOffset: 100,
            windowStart: 96,
            bytesHex: '00550000',
            u8Values: [0, 85, 0, 0],
          },
        ],
      },
    });

    const serverDecodeUrls: string[] = [];
    harness.fetchStub.setHandler((url) => {
      if (url.includes('/api/fm27/decode-save/')) {
        serverDecodeUrls.push(url);
        return new Response(JSON.stringify({ error: 'unexpected server decode' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return undefined;
    });

    const postedMessages: Array<Record<string, unknown>> = [];
    class FakeComparisonWorker {
      private readonly listeners = new Map<string, Set<(event: unknown) => void>>();

      addEventListener(type: string, listener: (event: unknown) => void): void {
        const set = this.listeners.get(type) ?? new Set();
        set.add(listener);
        this.listeners.set(type, set);
      }

      removeEventListener(type: string, listener: (event: unknown) => void): void {
        this.listeners.get(type)?.delete(listener);
      }

      postMessage(msg: Record<string, unknown>): void {
        postedMessages.push(msg);
        if (msg.type === 'parse_fm') {
          const requestId = msg.requestId;
          queueMicrotask(() => {
            for (const listener of [...(this.listeners.get('message') ?? [])]) {
              listener({ data: { type: 'result', requestId, data: payloadB } });
            }
          });
        }
      }

      terminate(): void {}
    }

    const prevWorker = globalThis.Worker;
    const prevWindowWorker = (harness.window as unknown as { Worker?: typeof Worker }).Worker;
    globalThis.Worker = FakeComparisonWorker as unknown as typeof Worker;
    (harness.window as unknown as { Worker?: typeof Worker }).Worker =
      FakeComparisonWorker as unknown as typeof Worker;

    try {
      let dictChangedCount = 0;
      render(
        <Fm27BinaryCalibrationLab
          isOpen={true}
          initialTab="diff"
          decodedPayload={payloadA}
          onClose={() => {}}
          onDictionaryChanged={() => {
            dictChangedCount += 1;
          }}
        />,
      );

      const fileInput = screen.getByLabelText('Load comparison .fm save') as HTMLInputElement;
      fireEvent.change(fileInput, { target: { files: [makeValidFmFile('compare.fm')] } });

      await waitFor(() => {
        assert.ok(screen.getByText('Loaded compare.fm for side-by-side binary diffing.'));
      });

      assert.equal(
        serverDecodeUrls.length,
        0,
        'Comparison .fm save decode must stay on-device with zero /api/fm27/decode-save/* requests',
      );
      const parseMsg = postedMessages.find((m) => m.type === 'parse_fm');
      assert.ok(parseMsg, 'Expected comparison decode to post parse_fm to the local worker');
      assert.equal(parseMsg.fastSync, true);
      assert.equal(parseMsg.includeDeepForensics, true);

      // Verify diff sections rendered
      assert.ok(screen.getByText(/Changed Slot Role Bitfields/));
      assert.ok(screen.getByText(/Changed Team Instruction Bytes/));
      assert.ok(screen.getByText(/Changed Governance Binary Probe Offsets \(1\)/));

      // Bind governance offset via handleBindGovOffset
      fireEvent.change(screen.getByLabelText('Governance probe target field'), {
        target: { value: 'supporter_confidence' },
      });
      fireEvent.change(screen.getByLabelText('Governance probe value encoding'), {
        target: { value: 'u8_grade_0_12' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Bind Offset' }));
      assert.equal(dictChangedCount, 1);
      assert.ok(screen.getByText(/Bound club_governance\.board_block \+1 → supporter_confidence/));

      // Now test decode failure error path (invalid .fm file fails prevalidation)
      const badFile = new File([new Uint8Array([0x00, 0x01, 0x02])], 'corrupt.fm', {
        type: 'application/octet-stream',
      });
      fireEvent.change(fileInput, { target: { files: [badFile] } });

      await waitFor(() => {
        assert.ok(screen.getByText(/NotAFmSaveError/));
      });
      assert.equal(serverDecodeUrls.length, 0);
      await act(async () => {
        await harness.flushMicrotasks(10);
      });
    } finally {
      globalThis.Worker = prevWorker;
      (harness.window as unknown as { Worker?: typeof Worker }).Worker = prevWindowWorker;
    }
  });

  test('renders disabled option for legacy PI mapping while keeping selectable options canonical', async () => {
    harness.window.localStorage.setItem(
      FM27_DICTIONARY_STORAGE_KEY,
      JSON.stringify({
        schemaVersion: 1,
        fmBuild: '27.2.1',
        updatedAtIso: '2027-03-01T10:00:00.000Z',
        roleMappings: {},
        teamInstructionMappings: {},
        styleCodeMappings: {},
        playerInstructionMappings: {
          'ip::u-ip-01': {
            key: 'ip::u-ip-01',
            phase: 'ip',
            unitSignature: 'u-ip-01',
            label: 'Roam From Position',
            provenance: 'user_confirmed',
            updatedAtIso: '2027-03-01T10:00:00.000Z',
          },
        },
        governanceOffsetRules: {},
      }),
    );

    render(
      <Fm27BinaryCalibrationLab
        isOpen={true}
        initialTab="instructions"
        decodedPayload={makeDecodedPayload()}
        onClose={() => {}}
        onDictionaryChanged={() => {}}
      />,
    );

    const ipUnitSelect = screen.getByLabelText(
      /Mapped FM27 IP player instruction for unit u-ip-01/,
    ) as HTMLSelectElement;
    assert.equal(ipUnitSelect.value, 'Free Movement (Legacy)');

    const options = Array.from(ipUnitSelect.options);
    const legacyOption = options.find((o) => o.value === 'Free Movement (Legacy)');
    assert.ok(legacyOption, 'Expected disabled legacy option to be rendered');
    assert.equal(legacyOption.disabled, true);

    const selectableValues = options
      .filter((o) => o.value !== '' && !o.disabled)
      .map((o) => o.value);
    assert.deepEqual(selectableValues, FM27_PLAYER_INSTRUCTION_CATALOG.ip);
    assert.equal(selectableValues.includes('Roam From Position'), false);
    assert.equal(selectableValues.includes('Pass It Shorter'), false);

    // Rebinding to a canonical instruction replaces the legacy option
    fireEvent.change(ipUnitSelect, { target: { value: 'Shorter Passing' } });
    assert.equal(ipUnitSelect.value, 'Shorter Passing');
    assert.equal(
      Array.from(ipUnitSelect.options).some((o) => o.value === 'Free Movement (Legacy)'),
      false,
    );

    await act(async () => {
      await harness.flushMicrotasks(10);
    });
  });

  test('renders IP/OOP core status labels, disabled selects on empty coreKey, position fallbacks, and custom fallback options', async () => {
    const payload = makeDecodedPayload({
      tactics: [
        makeTactic({
          index: 0,
          name: 'Phase Coverage Tactic',
          slots: [
            // Row 0: empty coreKey in both phases, empty position/playerName -> Slot 1 fallback, settingCount fallback, custom non-catalog roles
            {
              slotIndex: 0,
              position: '',
              outOfPossessionPosition: '',
              playerName: '',
              inPossessionRole: 'Custom IP Fallback Role',
              outOfPossessionRole: 'Custom OOP Fallback Role',
              settingCountIp: 3,
              settingCountOop: 2,
            },
            // Row 1: native Auto-Decoded IP (bit 11 -> Centre Forward) and OOP (bit 0 -> Goalkeeper), OOP position falls back to IP position
            {
              slotIndex: 1,
              position: 'ST (C)',
              outOfPossessionPosition: '',
              playerName: 'Auto Decoded Player',
              ipRoleBits: '00000001',
              oopRoleBits: '00000010',
              ipTrailBits: '00000000',
              oopTrailBits: '00000000',
              ipRoleCoreSignature: 'core-ip-auto',
              oopRoleCoreSignature: 'core-oop-auto',
              ipSettingUnits: [
                {
                  index: 0,
                  headHex: '0x1a',
                  firstBits: 0,
                  secondLow: 0,
                  secondMid: 0,
                  secondHigh: 1 << 11,
                  signature: 'u-ip-auto',
                },
              ],
              oopSettingUnits: [
                {
                  index: 0,
                  headHex: '0x2b',
                  firstBits: 0,
                  secondLow: 0,
                  secondMid: 0,
                  secondHigh: 1 << 0,
                  signature: 'u-oop-auto',
                },
              ],
            },
          ],
        }),
      ],
    });

    render(
      <Fm27BinaryCalibrationLab
        isOpen={true}
        decodedPayload={payload}
        onClose={() => {}}
        onDictionaryChanged={() => {}}
      />,
    );

    // Row 0: position fallback ("Slot 1"), disabled selects when coreKey is empty, custom fallback <option> in both phases
    const fallbackIpSelect = screen.getByLabelText('Bind IP Role for Slot 1') as HTMLSelectElement;
    const fallbackOopSelect = screen.getByLabelText(
      'Bind OOP Role for Slot 1',
    ) as HTMLSelectElement;
    assert.equal(fallbackIpSelect.disabled, true);
    assert.equal(fallbackOopSelect.disabled, true);
    assert.equal(fallbackIpSelect.value, 'Custom IP Fallback Role');
    assert.equal(fallbackOopSelect.value, 'Custom OOP Fallback Role');
    assert.ok(
      Array.from(fallbackIpSelect.options).some((o) => o.value === 'Custom IP Fallback Role'),
      'Expected custom IP fallback <option> to be rendered',
    );
    assert.ok(
      Array.from(fallbackOopSelect.options).some((o) => o.value === 'Custom OOP Fallback Role'),
      'Expected custom OOP fallback <option> to be rendered',
    );
    assert.match(fallbackIpSelect.className, /focus:border-emerald-500/);
    assert.match(fallbackOopSelect.className, /focus:border-sky-500/);

    // Toggle Technical Details to inspect IP/OOP core signature columns
    const techBtn = screen.getByRole('button', {
      name: new RegExp(PLAYER_COPY.calibration.technicalDetailsLabel),
    });
    fireEvent.click(techBtn);

    // Verify "No bits", unit counts, Unmapped, and Auto-Decoded status labels
    assert.equal(screen.getAllByText('No bits').length, 2);
    assert.ok(screen.getByText('3 units · Unmapped'));
    assert.ok(screen.getByText('2 units · Unmapped'));
    assert.ok(screen.getByText('1 units · Auto-Decoded (bit 11)'));
    assert.ok(screen.getByText('1 units · Auto-Decoded (bit 0)'));

    // Bind IP and OOP roles on Row 1 and verify Custom Override appears in both core columns
    const autoIpSelect = screen.getByLabelText(
      'Bind IP Role for Auto Decoded Player',
    ) as HTMLSelectElement;
    const autoOopSelect = screen.getByLabelText(
      'Bind OOP Role for Auto Decoded Player',
    ) as HTMLSelectElement;
    assert.equal(autoIpSelect.disabled, false);
    assert.equal(autoOopSelect.disabled, false);

    const ipOption = Array.from(autoIpSelect.options).find((o) => o.value !== '');
    const oopOption = Array.from(autoOopSelect.options).find((o) => o.value !== '');
    assert.ok(ipOption);
    assert.ok(oopOption);
    fireEvent.change(autoIpSelect, { target: { value: ipOption.value } });
    fireEvent.change(autoOopSelect, { target: { value: oopOption.value } });

    assert.equal(screen.getAllByText('1 units · Custom Override').length, 2);

    await act(async () => {
      await harness.flushMicrotasks(10);
    });
  });

  test('R794: Fm27BinaryCalibrationLab syncs binaryDictionary and snapshotHistory on peer-tab updates in live mode, ignores them in Demo Mode, and cancels stale snapshot reads', async () => {
    const { WorkspaceSessionProvider } = await import('../context/WorkspaceSessionContext');
    const { createMemoryStorage } = await import('../utils/browserStorage');
    const { CROSS_TAB_IDB_BEACON_KEYS, resetCrossTabSyncForTests } =
      await import('../services/crossTabSync');
    resetCrossTabSyncForTests('tab-calib-lab');

    const makeHistoryPoint = (cacheKey: string, clubName: string, inGameDate: string) => ({
      cacheKey,
      saveName: `${clubName}.fm`,
      clubName,
      inGameDate,
      capturedAt: '2027-08-01T12:00:00.000Z',
      playerCount: 20,
      avgAbility: 3.0,
      avgPotential: 3.5,
      totalWagePw: 50_000,
      totalValue: 10_000_000,
      transferBudget: 1_000_000,
      bankBalance: 3_000_000,
      leaguePosition: 5,
      points: 10,
      goalsFor: 8,
      goalsAgainst: 6,
      xgDiff: 1.5,
      players: [],
      binaryDiffSnapshot: {
        schemaVersion: 1,
        clubName,
        inGameDate,
        tactics: [],
        governanceProbes: [],
      },
    });

    const idbStore = new Map<string, ReturnType<typeof makeHistoryPoint>>();
    let deferNextRead = false;
    let resolveDeferredRead: (() => void) | null = null;
    const originalIndexedDb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    const fakeDb = {
      objectStoreNames: { contains: (name: string) => name === 'snapshot_history' },
      transaction: () => ({
        objectStore: () => ({
          getAll: () => {
            const req: { result: unknown[]; onsuccess: (() => void) | null } = {
              result: [...idbStore.values()],
              onsuccess: null,
            };
            if (deferNextRead) {
              deferNextRead = false;
              const snapshotAtCall = [...idbStore.values()];
              resolveDeferredRead = () => {
                req.result = snapshotAtCall;
                req.onsuccess?.();
              };
            } else {
              queueMicrotask(() => req.onsuccess?.());
            }
            return req;
          },
        }),
      }),
      close: () => {},
    };
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      value: {
        open: () => {
          const req: { result: unknown; onsuccess: (() => void) | null } = {
            result: fakeDb,
            onsuccess: null,
          };
          queueMicrotask(() => req.onsuccess?.());
          return req;
        },
      },
    });

    try {
      idbStore.set('snap-live-1', makeHistoryPoint('snap-live-1', 'Live FC', '01/08/2027'));

      // 1. Live mode: peer-tab binaryDictionary and snapshotHistory events refresh UI
      const view = render(
        <WorkspaceSessionProvider isDemoMode={false} clubKey="club:live-fc" sessionResetNonce={0}>
          <Fm27BinaryCalibrationLab
            isOpen={true}
            initialTab="diff"
            decodedPayload={makeDecodedPayload()}
            onClose={() => {}}
            onDictionaryChanged={() => {}}
          />
        </WorkspaceSessionProvider>,
      );

      assert.ok((await screen.findAllByText(/2027-08-01 · Live FC\.fm/)).length > 0);

      // Peer tab adds a second snapshot + writes a binaryDictionary update
      idbStore.set('snap-live-2', makeHistoryPoint('snap-live-2', 'Peer Tab FC', '15/08/2027'));
      const peerDictPayload = JSON.stringify({
        schemaVersion: 1,
        fmBuild: '27.2.1',
        updatedAtIso: '2027-08-15T10:00:00.000Z',
        roleMappings: {
          'ST::ip::core:peer-role': {
            key: 'ST::ip::core:peer-role',
            positionBucket: 'ST',
            phase: 'ip',
            roleName: 'Poacher',
            provenance: 'user_confirmed',
            updatedAtIso: '2027-08-15T10:00:00.000Z',
          },
        },
        teamInstructionMappings: {},
        styleCodeMappings: {},
        playerInstructionMappings: {},
        governanceOffsetRules: {},
      });
      window.localStorage.setItem(FM27_DICTIONARY_STORAGE_KEY, peerDictPayload);

      const StorageEventCtor = harness.window.StorageEvent;
      await act(async () => {
        harness.window.dispatchEvent(
          new StorageEventCtor('storage', {
            key: CROSS_TAB_IDB_BEACON_KEYS.snapshotHistory,
            newValue: JSON.stringify({
              storeId: 'snapshotHistory',
              revision: 1,
              sourceTabId: 'peer-tab-calib-1',
              syncedAt: new Date(Date.now() + 1000).toISOString(),
            }),
          }),
        );
        harness.window.dispatchEvent(
          new StorageEventCtor('storage', {
            key: FM27_DICTIONARY_STORAGE_KEY,
            newValue: peerDictPayload,
          }),
        );
      });

      assert.ok(
        (await screen.findAllByText(/2027-08-15 · Peer Tab FC\.fm/)).length > 0,
        'Peer-tab snapshotHistory event must reload Diff Lab history snapshots',
      );

      // 2. Stale in-flight snapshot read is canceled when switching into Demo Mode
      deferNextRead = true;
      await act(async () => {
        harness.window.dispatchEvent(
          new StorageEventCtor('storage', {
            key: CROSS_TAB_IDB_BEACON_KEYS.snapshotHistory,
            newValue: JSON.stringify({
              storeId: 'snapshotHistory',
              revision: 2,
              sourceTabId: 'peer-tab-calib-2',
              syncedAt: new Date(Date.now() + 2000).toISOString(),
            }),
          }),
        );
      });
      await waitFor(() => {
        assert.ok(resolveDeferredRead, 'Expected deferred IndexedDB read to be in flight');
      });

      const demoStorage = createMemoryStorage();
      view.rerender(
        <WorkspaceSessionProvider
          isDemoMode={true}
          clubKey="club:fc-northbridge"
          sessionResetNonce={1}
          storage={demoStorage}
        >
          <Fm27BinaryCalibrationLab
            isOpen={true}
            initialTab="diff"
            decodedPayload={makeDecodedPayload()}
            onClose={() => {}}
            onDictionaryChanged={() => {}}
          />
        </WorkspaceSessionProvider>,
      );

      await act(async () => {
        await harness.flushMicrotasks(16);
      });

      // Now resolve the stale live-mode IndexedDB read after switching to Demo Mode
      await act(async () => {
        resolveDeferredRead?.();
        await harness.flushMicrotasks(16);
      });

      assert.equal(
        screen.queryAllByText(/15\/08\/2027 · Peer Tab FC\.fm/).length,
        0,
        'Late live-mode IndexedDB read must not overwrite Demo Mode historySnapshots',
      );
    } finally {
      resetCrossTabSyncForTests();
      if (originalIndexedDb) {
        Object.defineProperty(globalThis, 'indexedDB', originalIndexedDb);
      } else {
        Reflect.deleteProperty(globalThis, 'indexedDB');
      }
    }
  });

  test('emits Calibration Lab workflow telemetry and tracks all 3 JSON exports (success & failure)', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const capturedExceptions: Array<{ error: unknown; context?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    await initTelemetry(
      { posthogKey: 'phc_calib_lab_test', sentryDsn: 'https://abc@o1.ingest.sentry.io/1' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
        loadSentry: async () => ({
          init: () => {},
          captureException: (error, context) => {
            capturedExceptions.push({ error, context });
          },
        }),
      },
    );

    const originalClipboard = navigator.clipboard;
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;

    try {
      let clipboardShouldSucceed = true;
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async () => {
            if (!clipboardShouldSucceed) throw new Error('clipboard denied');
          },
        },
      });
      URL.createObjectURL = () => 'blob:mock-calib-json';
      URL.revokeObjectURL = () => {};

      const payload = makeDecodedPayload();
      const view = render(
        <Fm27BinaryCalibrationLab
          isOpen={true}
          decodedPayload={payload}
          onClose={() => {}}
          onDictionaryChanged={() => {}}
        />,
      );

      // 1. Tab switch emits calibration_tab_viewed; clicking active tab again emits nothing
      const instructionsTab = screen.getByRole('tab', { name: /Team & Player Instructions/i });
      fireEvent.click(instructionsTab);
      fireEvent.click(instructionsTab);
      const tabEvents = captured.filter((e) => e.event === 'calibration_tab_viewed');
      assert.equal(tabEvents.length, 1);
      assert.deepEqual(tabEvents[0].properties, {
        app_version: '1.0.0',
        tab: 'instructions',
        has_decoded_save: true,
      });

      // 2. StyleCode binding emits calibration_rule_bound (style_code, user_confirmed)
      captured.length = 0;
      const styleSelect = screen.getByLabelText(
        'Map tactical preset styleCode',
      ) as HTMLSelectElement;
      fireEvent.change(styleSelect, { target: { value: 'Gegenpress' } });
      const styleEvents = captured.filter((e) => e.event === 'calibration_rule_bound');
      assert.equal(styleEvents.length, 1);
      assert.deepEqual(styleEvents[0].properties, {
        app_version: '1.0.0',
        kind: 'style_code',
        provenance: 'user_confirmed',
      });

      // 3. Header JSON export emits report_exported (calibration_dictionary, json)
      captured.length = 0;
      fireEvent.click(screen.getByRole('button', { name: PLAYER_COPY.calibration.exportRules }));
      const headerExportEvents = captured.filter((e) => e.event === 'report_exported');
      assert.equal(headerExportEvents.length, 1);
      assert.deepEqual(headerExportEvents[0].properties, {
        app_version: '1.0.0',
        report_kind: 'calibration_dictionary',
        format: 'json',
      });

      // 4. Technical details diagnostic copy (success + failure) and raw JSON export (failure when createObjectURL throws)
      fireEvent.click(
        screen.getByRole('button', {
          name: new RegExp(PLAYER_COPY.calibration.technicalDetailsLabel),
        }),
      );
      captured.length = 0;
      fireEvent.click(
        screen.getAllByRole('button', { name: PLAYER_COPY.calibration.copyPatchReport })[0],
      );
      await waitFor(() => {
        assert.equal(captured.filter((e) => e.event === 'calibration_diagnostic_copied').length, 1);
      });
      assert.deepEqual(
        captured.find((e) => e.event === 'calibration_diagnostic_copied')?.properties,
        { app_version: '1.0.0', kind: 'patch_report', succeeded: true },
      );

      // Force downloadTextFile to fail by making URL.createObjectURL throw
      URL.createObjectURL = () => {
        throw new Error('blob quota exceeded');
      };
      captured.length = 0;
      fireEvent.click(screen.getByRole('button', { name: PLAYER_COPY.calibration.exportRawJson }));
      const rawFailEvents = captured.filter((e) => e.event === 'report_export_failed');
      assert.equal(rawFailEvents.length, 1);
      assert.deepEqual(rawFailEvents[0].properties, {
        app_version: '1.0.0',
        report_kind: 'calibration_dictionary',
        format: 'json',
        stage: 'download',
      });

      // Restore URL.createObjectURL and switch to Governance tab
      URL.createObjectURL = () => 'blob:mock-calib-json';
      fireEvent.click(
        screen.getByRole('tab', { name: new RegExp(PLAYER_COPY.calibration.tabs.governance) }),
      );
      await waitFor(() => {
        assert.ok(screen.getByRole('button', { name: /Export Anonymized Probe/i }));
      });

      // 5. Governance probe export emits report_exported (calibration_probe, json)
      captured.length = 0;
      fireEvent.click(screen.getByRole('button', { name: /Export Anonymized Probe/i }));
      const probeEvents = captured.filter((e) => e.event === 'report_exported');
      assert.equal(probeEvents.length, 1);
      assert.deepEqual(probeEvents[0].properties, {
        app_version: '1.0.0',
        report_kind: 'calibration_probe',
        format: 'json',
      });

      // 6. Agent handoff copy failure emits succeeded: false
      clipboardShouldSucceed = false;
      captured.length = 0;
      fireEvent.click(screen.getByRole('button', { name: /Copy Agent Handoff/i }));
      await waitFor(() => {
        assert.equal(captured.filter((e) => e.event === 'calibration_diagnostic_copied').length, 1);
      });
      assert.deepEqual(
        captured.find((e) => e.event === 'calibration_diagnostic_copied')?.properties,
        { app_version: '1.0.0', kind: 'agent_handoff', succeeded: false },
      );

      // 7. Dictionary import: invalid JSON then valid merge
      captured.length = 0;
      const pasteBox = screen.getByLabelText('Paste calibration dictionary JSON');
      fireEvent.change(pasteBox, { target: { value: '{not-valid-json' } });
      assert.deepEqual(
        captured.find((e) => e.event === 'calibration_dictionary_imported')?.properties,
        { app_version: '1.0.0', outcome: 'invalid_json' },
      );

      captured.length = 0;
      const validDictJson = JSON.stringify({
        schemaVersion: 2,
        fmBuild: '27.9.0-test',
        updatedAtIso: '2027-03-01T00:00:00.000Z',
        roleMappings: {
          'ST::ip::new-core': {
            key: 'ST::ip::new-core',
            positionBucket: 'ST',
            phase: 'ip',
            roleBits: '0011',
            trailBits: '01',
            roleCoreSignature: 'new-core',
            roleName: 'Channel Forward',
            provenance: 'user_confirmed',
            updatedAtIso: '2027-03-01T00:00:00.000Z',
          },
        },
        teamInstructionMappings: {},
        styleCodeMappings: {},
        playerInstructionMappings: {},
        governanceOffsetRules: {},
      });
      fireEvent.change(pasteBox, { target: { value: validDictJson } });
      fireEvent.click(screen.getByRole('button', { name: 'Apply Merge' }));
      assert.deepEqual(
        captured.find((e) => e.event === 'calibration_dictionary_imported')?.properties,
        {
          app_version: '1.0.0',
          outcome: 'merged',
          new_rule_count: 1,
          conflict_count: 0,
          overwrite_conflicts: false,
        },
      );

      // 8. Comparison save decode failure calls reportWorkflowFailure without leaking file.name
      fireEvent.click(
        screen.getByRole('tab', { name: new RegExp(PLAYER_COPY.calibration.tabs.diff) }),
      );
      const diffInput = harness.document.querySelector(
        'input[type="file"][accept*=".fm"]',
      ) as HTMLInputElement | null;
      if (diffInput) {
        capturedExceptions.length = 0;
        const badFile = new File([new Uint8Array([1, 2, 3])], 'secret_club_career.fm');
        fireEvent.change(diffInput, { target: { files: [badFile] } });
        await waitFor(() => {
          assert.ok(capturedExceptions.length >= 1);
        });
        assert.equal(
          JSON.stringify(capturedExceptions).includes('secret_club_career.fm'),
          false,
          'Comparison save failure telemetry must never leak the .fm filename',
        );
      }

      view.unmount();
    } finally {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: originalClipboard,
      });
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      resetTelemetryStateForTests();
    }
  });

  test('R888: CalibrationGovernanceTab chunk rejection triggers Calibration Governance & Dictionary LazyBoundary and recovers on Reload View', async () => {
    const origError = console.error;
    console.error = () => {};
    try {
      const clearFault = injectLazyModuleFault({
        kind: 'component',
        key: 'CalibrationGovernanceTab',
        error: new Error('Simulated CalibrationGovernanceTab chunk failure'),
        times: Number.POSITIVE_INFINITY,
      });

      render(
        <Fm27BinaryCalibrationLab
          isOpen={true}
          initialTab="governance"
          decodedPayload={makeDecodedPayload()}
          onClose={() => {}}
          onDictionaryChanged={() => {}}
        />,
      );

      await waitFor(() => {
        assert.ok(
          screen.getByText(
            /Calibration Governance & Dictionary encountered an unexpected data issue/i,
          ),
        );
      });

      clearFault();
      fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

      await waitFor(() => {
        assert.equal(
          screen.queryByText(
            /Calibration Governance & Dictionary encountered an unexpected data issue/i,
          ),
          null,
        );
        assert.equal(screen.queryByRole('button', { name: 'Reload View' }), null);
      });
    } finally {
      console.error = origError;
      resetLazyModuleFaults();
    }
  });

  test('clicking Undo after resetting the dictionary restores storage, updates UI, and triggers onDictionaryChanged', async () => {
    __resetFeedbackBusForTests();
    const feedbackMessages: FeedbackMessage[] = [];
    const unsubFeedback = subscribeFeedback((msg) => feedbackMessages.push(msg));
    let dictChangedCount = 0;

    harness.window.localStorage.setItem(
      FM27_DICTIONARY_STORAGE_KEY,
      JSON.stringify({
        schemaVersion: 2,
        fmBuild: '27.9.0-test',
        updatedAtIso: '2027-03-01T10:00:00.000Z',
        roleMappings: {
          'ST::ip::core-ip-st-1': {
            key: 'ST::ip::core-ip-st-1',
            positionBucket: 'ST',
            phase: 'ip',
            roleBits: '00001010',
            trailBits: '0101',
            roleCoreSignature: 'core-ip-st-1',
            roleName: 'Channel Forward',
            provenance: 'user_confirmed',
            updatedAtIso: '2027-03-01T10:00:00.000Z',
          },
        },
        teamInstructionMappings: {},
        styleCodeMappings: {},
        playerInstructionMappings: {},
        governanceOffsetRules: {},
      }),
    );

    try {
      render(
        <Fm27BinaryCalibrationLab
          isOpen={true}
          initialTab="governance"
          decodedPayload={makeDecodedPayload()}
          onClose={() => {}}
          onDictionaryChanged={() => {
            dictChangedCount += 1;
          }}
        />,
      );

      await waitFor(() => {
        assert.ok(screen.getByText('Channel Forward'));
      });

      // Two-step Reset clears dictionary and emits feedback.undo
      fireEvent.click(screen.getByRole('button', { name: /^Reset$/i }));
      fireEvent.click(screen.getByRole('button', { name: 'Confirm reset' }));

      assert.equal(dictChangedCount, 1);
      assert.equal(screen.queryByText('Channel Forward'), null);
      assert.deepEqual(loadFm27BinaryDictionary(harness.window.localStorage).roleMappings, {});

      const undoMsg = feedbackMessages.at(-1);
      assert.equal(undoMsg?.isUndo, true);
      assert.equal(undoMsg?.action?.label, 'Undo');

      // Invoking Undo restores the dictionary in storage, updates UI, and invokes onDictionaryChanged
      act(() => {
        undoMsg?.action?.run();
      });

      assert.equal(dictChangedCount, 2);
      assert.ok(screen.getByText('Channel Forward'));
      assert.equal(
        loadFm27BinaryDictionary(harness.window.localStorage).roleMappings['ST::ip::core-ip-st-1']
          ?.roleName,
        'Channel Forward',
      );
    } finally {
      unsubFeedback();
      __resetFeedbackBusForTests();
    }
  });

  test('stacks and constrains styleCode selector and reflows 19-byte TI matrix on narrow mobile viewports', async () => {
    render(
      <Fm27BinaryCalibrationLab
        isOpen={true}
        initialTab="instructions"
        decodedPayload={makeDecodedPayload()}
        onClose={() => {}}
        onDictionaryChanged={() => {}}
      />,
    );

    const styleSelect = screen.getByLabelText('Map tactical preset styleCode') as HTMLSelectElement;
    assert.match(styleSelect.className, /\bw-full\b/);
    assert.match(styleSelect.className, /\bsm:w-auto\b/);
    assert.match(styleSelect.className, /\bmax-w-full\b/);
    assert.match(styleSelect.className, /\bmin-w-0\b/);

    const styleWrapper = styleSelect.parentElement;
    assert.ok(styleWrapper, 'expected styleCode wrapper container');
    assert.match(styleWrapper.className, /\bflex-col\b/);
    assert.match(styleWrapper.className, /\bsm:flex-row\b/);
    assert.match(styleWrapper.className, /\bw-full\b/);
    assert.match(styleWrapper.className, /\bsm:w-auto\b/);
    assert.match(styleWrapper.className, /\bmax-w-full\b/);
    assert.match(styleWrapper.className, /\bmin-w-0\b/);

    const ti00Button = screen.getByRole('button', { name: /TI\[00\]/ });
    assert.match(ti00Button.className, /\bmin-w-0\b/);
    assert.match(ti00Button.className, /\bw-full\b/);

    const matrixGrid = ti00Button.parentElement;
    assert.ok(matrixGrid, 'expected 19-byte TI matrix grid container');
    assert.equal(
      matrixGrid.classList.contains('grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))]'),
      true,
    );
    assert.equal(matrixGrid.classList.contains('grid-cols-3'), false);

    const headerRow = ti00Button.firstElementChild;
    assert.ok(headerRow, 'expected byte header row inside TI button');
    assert.match(headerRow.className, /\bflex-wrap\b/);
    assert.match(headerRow.className, /\bgap-x-1\b/);

    const binaryRow = ti00Button.children[1];
    assert.ok(binaryRow, 'expected binary string row inside TI button');
    assert.match(binaryRow.className, /\bbreak-words\b/);

    await act(async () => {
      await harness.flushMicrotasks(10);
    });
  });
});
