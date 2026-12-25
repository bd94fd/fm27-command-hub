/**
 * FM27 Command Hub — Browser Web Worker for local FM26/FM27 .fm Save Parsing.
 *
 * Uses Pyodide 3.14 (with native Python 3.14 zstd/zlib support) + fmsave (0.25.0)
 * + zero-copy WORKERFS so large 50–300 MB .fm save files are mounted and read
 * directly from disk inside the browser with zero network upload and zero ArrayBuffer copies.
 */

const PYODIDE_VERSION = '314.0.8';
const FMSAVE_VERSION = '0.25.0';
const FMSAVE_WHEEL_URL =
  'https://files.pythonhosted.org/packages/76/fe/cb65d30020612453408b13987c7a8df52bf2b54f6987c2dfbf2b3f8d87d9/fmsave-0.25.0-py3-none-any.whl';
const FMSAVE_WHEEL_SHA256 = '06ef083a3e6ffef252d0da80ea730db837c6c2a452a9d22dffcaf71b629c3457';
const PYODIDE_INDEX_URL = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;
const MOUNT_DIR = '/mnt_save';
// WORKERFS is the strict zero-copy path. Copying a large ArrayBuffer into MEMFS
// doubles peak RAM on mobile, so refuse anything above this threshold.
const MAX_MEMFS_BUFFER_BYTES = 64 * 1024 * 1024;

let pyodide = null;
let bootPromise = null;
let mapperModule = null;
let activeParseLock = false;
const activeBootReplies = new Set();
let latestBootStage = null;

function emitBootStage(stagePayload) {
  latestBootStage = stagePayload;
  for (const notify of activeBootReplies) {
    notify(stagePayload);
  }
}

const yieldTick = () => new Promise((resolve) => setTimeout(resolve, 0));

async function computeSha256Hex(bytes) {
  if (typeof crypto === 'undefined' || !crypto?.subtle?.digest) {
    const err = new Error('Web Crypto SHA-256 verification is unavailable in this browser worker.');
    err.code = 'worker_init_failed';
    throw err;
  }
  const digestBuffer = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digestBuffer), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function readValidatedPythonScript(resp, scriptName) {
  const contentType = resp.headers?.get?.('content-type') || '';
  if (/\btext\/html\b|\bapplication\/xhtml\+xml\b/i.test(contentType)) {
    const err = new Error(
      `Failed to load ${scriptName}: received HTML (${contentType.trim()}) instead of Python source.`,
    );
    err.code = 'worker_init_failed';
    throw err;
  }
  const source = await resp.text();
  const leading = source.replace(/^\uFEFF/, '').trimStart();
  if (/^(?:<!doctype\s+html\b|<html\b)/i.test(leading)) {
    const err = new Error(
      `Failed to load ${scriptName}: received HTML fallback markup instead of Python source.`,
    );
    err.code = 'worker_init_failed';
    throw err;
  }
  return source;
}

async function ensureBooted(reply, origin) {
  if (pyodide && mapperModule) return pyodide;
  activeBootReplies.add(reply);
  if (bootPromise && latestBootStage) {
    reply(latestBootStage);
  }
  if (!bootPromise) {
    bootPromise = (async () => {
      emitBootStage({
        type: 'stage',
        stage: 'boot',
        stageCode: 'boot',
        step: 'Preparing save reader',
        label: 'Starting the local save reader on your device…',
        technicalDetail: `Booting local WebAssembly Python 3.14 runtime (Pyodide ${PYODIDE_VERSION})`,
      });

      const resolvedOrigin = origin || self.location.origin;
      const patcherUrl = new URL('/fm_layout_patcher.py?v=103', resolvedOrigin).href;
      const adapterUrl = new URL('/fm_fmsave_adapter.py?v=103', resolvedOrigin).href;
      const mapperUrl = new URL('/fm-save-mapper.py?v=103', resolvedOrigin).href;

      // Kick off independent asset fetches (wheel + SHA-256 verification and the
      // three versioned Python scripts) immediately so they run in parallel with
      // Pyodide module import, runtime initialization, and micropip loading.
      const wheelBytesPromise = (async () => {
        // Direct wheel URL skips the PyPI JSON index round-trip and hits
        // Workbox CacheFirst (fm-python-wheels) on warm & offline phone boots.
        const wheelResp = await fetch(FMSAVE_WHEEL_URL);
        if (!wheelResp.ok) {
          const fetchErr = new Error(
            `Failed to download fmsave ${FMSAVE_VERSION} wheel (HTTP ${wheelResp.status}).`,
          );
          fetchErr.code = 'worker_init_failed';
          throw fetchErr;
        }
        const wheelBytes = new Uint8Array(await wheelResp.arrayBuffer());
        const actualSha256 = await computeSha256Hex(wheelBytes);
        if (actualSha256 !== FMSAVE_WHEEL_SHA256) {
          const integrityErr = new Error(
            `fmsave ${FMSAVE_VERSION} wheel integrity check failed (expected SHA-256 ${FMSAVE_WHEEL_SHA256}, got ${actualSha256}).`,
          );
          integrityErr.code = 'worker_init_failed';
          throw integrityErr;
        }
        return wheelBytes;
      })();

      const patcherSourcePromise = (async () => {
        let patcherResp = null;
        try {
          patcherResp = await fetch(patcherUrl);
        } catch {
          // Optional runtime layout patcher; mapper degrades gracefully if absent
          return null;
        }
        if (!patcherResp?.ok) return null;
        return readValidatedPythonScript(patcherResp, 'fm_layout_patcher.py');
      })();

      const adapterSourcePromise = (async () => {
        const adapterResp = await fetch(adapterUrl);
        if (!adapterResp.ok) {
          const adapterErr = new Error(
            `Failed to load fmsave adapter script (HTTP ${adapterResp.status}).`,
          );
          adapterErr.code = 'worker_init_failed';
          throw adapterErr;
        }
        return readValidatedPythonScript(adapterResp, 'fm_fmsave_adapter.py');
      })();

      const mapperSourcePromise = (async () => {
        const mapperResp = await fetch(mapperUrl);
        if (!mapperResp.ok) {
          const mapperErr = new Error(
            `Failed to load save reader script (HTTP ${mapperResp.status}).`,
          );
          mapperErr.code = 'worker_init_failed';
          throw mapperErr;
        }
        return readValidatedPythonScript(mapperResp, 'fm-save-mapper.py');
      })();

      // Attach no-op rejection handlers immediately so an early failure in
      // Pyodide, micropip, or wheel verification never emits unhandled rejections
      // from in-flight asset promises.
      const noop = () => {};
      wheelBytesPromise.catch(noop);
      patcherSourcePromise.catch(noop);
      adapterSourcePromise.catch(noop);
      mapperSourcePromise.catch(noop);

      const { loadPyodide } = await import(PYODIDE_INDEX_URL + 'pyodide.mjs');
      const instance = await loadPyodide({ indexURL: PYODIDE_INDEX_URL });

      // Protect WORKERFS reads if the file is modified while being read
      const ops = instance.FS.filesystems.WORKERFS.stream_ops;
      const origRead = ops.read;
      ops.read = function (...args) {
        try {
          return origRead.apply(this, args);
        } catch (err) {
          if (err instanceof instance.FS.ErrnoError) throw err;
          throw new instance.FS.ErrnoError(29);
        }
      };

      emitBootStage({
        type: 'stage',
        stage: 'install',
        stageCode: 'install',
        step: 'Preparing save reader',
        label: 'Loading Football Manager save tools on your device…',
        technicalDetail: `Loading fmsave ${FMSAVE_VERSION} decoder in browser (zero server upload)`,
      });
      await instance.loadPackage('micropip');
      const micropip = instance.pyimport('micropip');
      try {
        const wheelBytes = await wheelBytesPromise;
        const wheelFilename =
          FMSAVE_WHEEL_URL.split('/').pop() || `fmsave-${FMSAVE_VERSION}-py3-none-any.whl`;
        const verifiedWheelPath = `/tmp/${wheelFilename}`;
        instance.FS.writeFile(verifiedWheelPath, wheelBytes);
        try {
          await micropip.install(`emfs:${verifiedWheelPath}`);
        } finally {
          try {
            instance.FS.unlink(verifiedWheelPath);
          } catch {
            // ignore cleanup errors
          }
        }
      } finally {
        micropip.destroy?.();
      }

      const [patcherSource, adapterSource, mapperSource] = await Promise.all([
        patcherSourcePromise,
        adapterSourcePromise,
        mapperSourcePromise,
      ]);
      if (patcherSource !== null) {
        instance.FS.writeFile('/home/pyodide/fm_layout_patcher.py', patcherSource);
      }
      instance.FS.writeFile('/home/pyodide/fm_fmsave_adapter.py', adapterSource);
      instance.FS.writeFile('/home/pyodide/fm_save_mapper.py', mapperSource);
      mapperModule = instance.pyimport('fm_save_mapper');

      pyodide = instance;
      latestBootStage = null;
      return instance;
    })().catch((err) => {
      bootPromise = null;
      pyodide = null;
      mapperModule = null;
      latestBootStage = null;
      throw err;
    });
  }
  try {
    return await bootPromise;
  } finally {
    activeBootReplies.delete(reply);
  }
}

function safeUnmount(instance) {
  if (!instance) return;
  try {
    instance.FS.unmount(MOUNT_DIR);
  } catch {
    // ignore
  }
}

self.onmessage = async (event) => {
  const {
    type,
    file,
    buffer,
    fileName,
    requestId,
    clubHint,
    scope,
    origin,
    fastSync,
    layoutBase,
    historicalPlayerUids,
    includeDeepForensics,
  } = event.data || {};
  const useFastSync = Boolean(fastSync);
  const useDeepForensics = Boolean(includeDeepForensics);
  const reply = (payload) => self.postMessage({ ...payload, requestId });

  if (type === 'warmup') {
    try {
      await ensureBooted(reply, origin);
      reply({ type: 'ready', fmsaveVersion: FMSAVE_VERSION, pyodideVersion: PYODIDE_VERSION });
    } catch (err) {
      const isIntegrityError = /integrity check failed/i.test(err?.message || '');
      reply({
        type: 'error',
        errorCode: 'worker_init_failed',
        message: isIntegrityError
          ? 'Could not verify the local save reader package integrity. Reload and try again.'
          : 'Could not start the local save reader on your device. Check your connection and try again.',
        technicalDetail:
          err?.message || 'Could not initialize the local fmsave WebAssembly engine.',
      });
    }
    return;
  }

  if ((type === 'parse_fm' || type === 'parse') && (file || buffer)) {
    if (activeParseLock) {
      reply({
        type: 'error',
        errorCode: 'parse_busy',
        message: 'Another save import is already running. Wait for it to finish and try again.',
        technicalDetail:
          'Rejected overlapping parse_fm request while an active parse holds the worker lock.',
      });
      return;
    }
    activeParseLock = true;
    let instance = null;
    let activeStep = 'Initialization';
    let tempBufferPath = null;
    const parseStartMs = Date.now();
    const elapsedSec = () => Number(((Date.now() - parseStartMs) / 1000).toFixed(1));
    const resolvedFileName = file?.name || fileName || 'save.fm';
    const resolvedFileSize = file?.size ?? (buffer instanceof ArrayBuffer ? buffer.byteLength : 0);
    const cleanupTempBuffer = () => {
      if (instance && tempBufferPath) {
        try {
          instance.FS.unlink(tempBufferPath);
        } catch {
          // ignore
        }
        tempBufferPath = null;
      }
    };
    try {
      instance = await ensureBooted(reply, origin);

      const attachRuntimeMeta = (payload) => {
        if (!payload || typeof payload !== 'object') return payload;
        if (payload.meta) {
          payload.meta.fileName = resolvedFileName;
          payload.meta.fileSizeMb = Number(((resolvedFileSize || 0) / (1024 * 1024)).toFixed(2));
          payload.meta.decodedAtIso = new Date().toISOString();
          if (scope) payload.meta.importScope = scope;
          payload.meta.fastSync = useFastSync;
          payload.meta.mountMode = file ? 'WORKERFS' : 'BUFFER_TMP';
        }
        payload.stepTimingsMs = {
          ...(payload.stepTimingsMs || {}),
          totalDecodeMs: Math.max(0, Date.now() - parseStartMs),
        };
        return payload;
      };

      const emitCheckpoint = (stageName) => {
        try {
          let snapshotStr = mapperModule.step_snapshot_payload(stageName);
          const snapshot = attachRuntimeMeta(JSON.parse(snapshotStr));
          snapshotStr = null;
          reply({
            type: 'checkpoint',
            stage: stageName,
            payload: snapshot,
          });
          instance.runPython('import gc; gc.collect()');
        } catch {
          // Non-fatal: continue extraction even if a checkpoint snapshot fails
        }
      };

      // ── STAGE 1: Open save + Club & Squad (52 attrs, traits, badges, direct contract/bans/injuries)
      activeStep = 'Opening save file';
      let savePath;
      if (file) {
        safeUnmount(instance);
        instance.FS.mkdirTree(MOUNT_DIR);
        instance.FS.mount(instance.FS.filesystems.WORKERFS, { files: [file] }, MOUNT_DIR);
        savePath = `${MOUNT_DIR}/${resolvedFileName}`;
      } else {
        const bufferBytes =
          buffer instanceof ArrayBuffer
            ? buffer.byteLength
            : buffer && typeof buffer.byteLength === 'number'
              ? buffer.byteLength
              : 0;
        if (bufferBytes > MAX_MEMFS_BUFFER_BYTES) {
          const bufferMb = (bufferBytes / (1024 * 1024)).toFixed(1);
          const limitMb = Math.round(MAX_MEMFS_BUFFER_BYTES / (1024 * 1024));
          reply({
            type: 'stage',
            stage: 'read',
            stageCode: 'memfs_limit',
            step: 'Save file too large for quick buffer',
            label:
              'Pick your .fm save directly from the file picker so it can be read without extra device memory.',
            technicalDetail: `Refusing to copy ${bufferMb} MB into MEMFS — zero-copy WORKERFS (File) is required above ${limitMb} MB on mobile.`,
          });
          const limitErr = new Error(
            `Refusing to copy a ${bufferMb} MB ArrayBuffer into MEMFS BUFFER_TMP (limit ${limitMb} MB). Re-import the .fm file from the file picker so zero-copy WORKERFS is used.`,
          );
          limitErr.code = 'memfs_limit';
          throw limitErr;
        }
        activeStep = 'Preparing save file';
        tempBufferPath = `/tmp/fm_save_${requestId || Date.now()}.fm`;
        let bytes = new Uint8Array(buffer);
        instance.FS.writeFile(tempBufferPath, bytes);
        bytes = null;
        savePath = tempBufferPath;
      }

      const totalMb = ((resolvedFileSize || 0) / (1024 * 1024)).toFixed(1);
      reply({
        type: 'stage',
        stage: 'read',
        stageCode: 'open_save',
        step: 'Step 1 of 4 · Opening save',
        phase: 'open_save',
        progressPct: 10,
        elapsedSec: elapsedSec(),
        label: `Opening ${resolvedFileName} (${totalMb} MB)…`,
        technicalDetail: `Stage 1/4: Opening ${resolvedFileName} (${totalMb} MB) via ${file ? 'zero-copy WORKERFS' : 'temp buffer'}`,
      });
      await yieldTick();

      const metaJson = mapperModule.step_open(
        savePath,
        clubHint || '',
        scope || 'managed_club_only',
        useFastSync,
        layoutBase || null,
        Array.isArray(historicalPlayerUids) && historicalPlayerUids.length > 0
          ? JSON.stringify(historicalPlayerUids)
          : null,
      );
      const meta = JSON.parse(metaJson);

      activeStep = 'Reading squad';
      reply({
        type: 'stage',
        stage: 'parse',
        stageCode: 'squad',
        step: 'Step 1 of 4 · Reading squad',
        phase: 'squad',
        progressPct: 22,
        elapsedSec: elapsedSec(),
        label: `Opened ${meta.clubName} (${meta.gameDateDmy || 'live'}) — reading squad, attributes, contracts & injuries (${elapsedSec()}s)…`,
        technicalDetail: `Stage 1/4: Opened ${meta.game} (${meta.gameDateDmy || 'live'} · ${meta.clubName}) — extracting squad, 52 attributes, traits & direct contracts/bans/injuries (${elapsedSec()}s)`,
      });
      await yieldTick();
      const pSummary = JSON.parse(mapperModule.step_players());
      emitCheckpoint('stage_1_squad');

      // ── STAGE 2: Finances / 12-month cash runway, Club Staff, Tactics & Mentoring
      activeStep = 'Reading finances';
      reply({
        type: 'stage',
        stage: 'parse',
        stageCode: 'finances',
        step: 'Step 2 of 4 · Reading finances',
        elapsedSec: elapsedSec(),
        label: `Reading club finances & 12-month cash runway (${elapsedSec()}s)…`,
        technicalDetail: `Stage 2/4: step_3_1_finances (${elapsedSec()}s)`,
      });
      await yieldTick();
      mapperModule.step_3_1_finances();

      activeStep = 'Reading club staff';
      reply({
        type: 'stage',
        stage: 'parse',
        stageCode: 'staff',
        step: 'Step 2 of 4 · Reading staff',
        elapsedSec: elapsedSec(),
        label: `Reading club staff (${elapsedSec()}s)…`,
        technicalDetail: `Stage 2/4: step_3_2_staff (${elapsedSec()}s)`,
      });
      await yieldTick();
      mapperModule.step_3_2_staff();

      activeStep = 'Reading tactics & mentoring';
      reply({
        type: 'stage',
        stage: 'parse',
        stageCode: 'tactics',
        step: 'Step 2 of 4 · Reading tactics',
        elapsedSec: elapsedSec(),
        label: `Reading active tactics & mentoring (${elapsedSec()}s)…`,
        technicalDetail: `Stage 2/4: step_3_3_tactics_and_mentoring (${elapsedSec()}s)`,
      });
      await yieldTick();
      mapperModule.step_3_3_tactics_and_mentoring();

      // ── STAGE 3 (Full Sync ONLY): All remaining game_db reads while game_db is STILL warm in RAM
      // (eliminates 6-7x 800MB+ re-decompressions on mobile & multi-season saves), then releases game_db ONCE.
      if (!useFastSync) {
        activeStep = 'Reading club injuries';
        reply({
          type: 'stage',
          stage: 'parse',
          stageCode: 'injuries',
          step: 'Step 3 of 4 · Reading injuries',
          elapsedSec: elapsedSec(),
          label: `Reading club injury records (${elapsedSec()}s)…`,
          technicalDetail: `Stage 3/4: step_3_3_injuries (${elapsedSec()}s)`,
        });
        await yieldTick();
        mapperModule.step_3_3_injuries(false);

        activeStep = 'Reading facilities';
        reply({
          type: 'stage',
          stage: 'parse',
          stageCode: 'facilities',
          step: 'Step 3 of 4 · Reading facilities',
          elapsedSec: elapsedSec(),
          label: `Reading training & youth facilities (${elapsedSec()}s)…`,
          technicalDetail: `Stage 3/4: step_3_3_facilities (${elapsedSec()}s)`,
        });
        await yieldTick();
        mapperModule.step_3_3_facilities(false);

        activeStep = 'Reading competition rules';
        reply({
          type: 'stage',
          stage: 'parse',
          stageCode: 'competition_rules',
          step: 'Step 3 of 4 · Reading competition rules',
          elapsedSec: elapsedSec(),
          label: `Reading competition rules (${elapsedSec()}s)…`,
          technicalDetail: `Stage 3/4: step_3_3_competition_rules (${elapsedSec()}s)`,
        });
        await yieldTick();
        mapperModule.step_3_3_competition_rules(false);

        activeStep = 'Reading transfer windows';
        reply({
          type: 'stage',
          stage: 'parse',
          stageCode: 'transfer_windows',
          step: 'Step 3 of 4 · Reading transfer windows',
          elapsedSec: elapsedSec(),
          label: `Reading transfer window dates (${elapsedSec()}s)…`,
          technicalDetail: `Stage 3/4: step_3_3_transfer_windows (${elapsedSec()}s)`,
        });
        await yieldTick();
        mapperModule.step_3_3_transfer_windows(false);

        activeStep = 'Reading club details';
        reply({
          type: 'stage',
          stage: 'parse',
          stageCode: 'secondary_ops',
          step: 'Step 3 of 4 · Reading club details',
          elapsedSec: elapsedSec(),
          label: `Reading sponsorships, set pieces & training (${elapsedSec()}s)…`,
          technicalDetail: `Stage 3/4: step_3_3_secondary_ops (${elapsedSec()}s)`,
        });
        await yieldTick();
        mapperModule.step_3_3_secondary_ops(false);

        activeStep = 'Reading recent form';
        reply({
          type: 'stage',
          stage: 'parse',
          stageCode: 'player_match_stats',
          step: 'Step 3 of 4 · Reading recent form',
          elapsedSec: elapsedSec(),
          label: `Reading recent player match form (${elapsedSec()}s)…`,
          technicalDetail: `Stage 3/4: player_match_stats (Last-5 form) (${elapsedSec()}s)`,
        });
        await yieldTick();
        mapperModule.step_4_2_player_match_stats(false);

        activeStep = 'Reading contracts & bans';
        reply({
          type: 'stage',
          stage: 'parse',
          stageCode: 'contracts_and_bans',
          step: 'Step 3 of 4 · Reading contracts',
          elapsedSec: elapsedSec(),
          label: `Reading contracts & suspensions (${elapsedSec()}s)…`,
          technicalDetail: `Stage 3/4: step_4_4_contracts_and_suspensions (${elapsedSec()}s)`,
        });
        await yieldTick();
        mapperModule.step_4_4_contracts_and_suspensions(false);

        activeStep = 'Reading shortlist & expiring market';
        reply({
          type: 'stage',
          stage: 'parse',
          stageCode: 'shortlist',
          step: 'Step 3 of 4 · Reading shortlist & expiring market',
          elapsedSec: elapsedSec(),
          label: `Reading your shortlist & expiring contracts (${elapsedSec()}s)…`,
          technicalDetail: `Stage 3/4: step_3_4_market_scan_and_release_gamedb (${elapsedSec()}s)`,
        });
        await yieldTick();
        mapperModule.step_3_4_market_scan_and_release_gamedb(false);
      } else {
        mapperModule.step_3_4_market_scan_and_release_gamedb(true);
      }

      // ── STAGE 4 (Phase B — game_db is freed; zero RAM overlap with span/season_stats/archive)
      activeStep = 'Loading fixtures & results';
      reply({
        type: 'stage',
        stage: 'parse',
        stageCode: 'fixtures',
        step: 'Step 4 of 4 · Loading fixtures',
        elapsedSec: elapsedSec(),
        label: `Loading fixtures & match results (${elapsedSec()}s)…`,
        technicalDetail: `Stage 4/4: Fixtures & match results (${elapsedSec()}s)`,
      });
      await yieldTick();
      const fixSummary = JSON.parse(mapperModule.step_fixtures(true));

      activeStep = 'Loading domestic league table';
      reply({
        type: 'stage',
        stage: 'parse',
        stageCode: 'league_table',
        step: 'Step 4 of 4 · Loading league table',
        elapsedSec: elapsedSec(),
        label: `Loading league table — ${fixSummary.playedCount} results & ${fixSummary.upcomingCount} fixtures (${elapsedSec()}s)…`,
        technicalDetail: `Stage 4/4: Domestic league table (${elapsedSec()}s)`,
      });
      await yieldTick();
      mapperModule.step_league_table();
      emitCheckpoint('stage_4_fixtures_league');

      if (!useFastSync) {
        activeStep = 'Loading team match stats';
        reply({
          type: 'stage',
          stage: 'parse',
          stageCode: 'team_match_stats',
          step: 'Step 4 of 4 · Loading match stats',
          elapsedSec: elapsedSec(),
          label: `Loading team match stats (${elapsedSec()}s)…`,
          technicalDetail: `Stage 4/4: step_team_match_stats (${elapsedSec()}s)`,
        });
        await yieldTick();
        mapperModule.step_team_match_stats(false);

        activeStep = 'Loading player season stats';
        reply({
          type: 'stage',
          stage: 'parse',
          stageCode: 'player_season_stats',
          step: 'Step 4 of 4 · Loading season stats',
          elapsedSec: elapsedSec(),
          label: `Loading season stats for ${pSummary.playerCount} players (${elapsedSec()}s)…`,
          technicalDetail: `Stage 4/4: player_season_stats for ${pSummary.playerCount} players (${elapsedSec()}s)`,
        });
        await yieldTick();
        mapperModule.step_4_1_season_stats(false);

        activeStep = 'Loading player career history';
        reply({
          type: 'stage',
          stage: 'parse',
          stageCode: 'player_season_history',
          step: 'Step 4 of 4 · Loading career history',
          elapsedSec: elapsedSec(),
          label: `Loading player career history (${elapsedSec()}s)…`,
          technicalDetail: `Stage 4/4: player_season_history (${elapsedSec()}s)`,
        });
        await yieldTick();
        mapperModule.step_4_3_season_history(false);
      }

      activeStep = 'Scanning archive metadata';
      reply({
        type: 'stage',
        stage: 'parse',
        stageCode: 'binary_forensics',
        step: 'Step 4 of 4 · Finishing save metadata',
        elapsedSec: elapsedSec(),
        label: `Finishing save metadata (${elapsedSec()}s)…`,
        technicalDetail: `Stage 4/4: step_4_5_binary_forensics (deep=${useDeepForensics}) (${elapsedSec()}s)`,
      });
      await yieldTick();
      mapperModule.step_4_5_binary_forensics(useDeepForensics);

      const parsed = attachRuntimeMeta(JSON.parse(mapperModule.step_finalize()));

      reply({ type: 'result', data: parsed });
    } catch (err) {
      if (mapperModule) {
        try {
          mapperModule.step_close();
        } catch {
          // ignore
        }
      }

      const rawMsg = err?.message || String(err);
      let errorCode = 'unknown_error';
      let friendly = `${activeStep} could not finish. Please try importing the save again.`;
      if (err?.code === 'worker_init_failed') {
        errorCode = 'worker_init_failed';
        friendly = /integrity check failed/i.test(rawMsg)
          ? 'Could not verify the local save reader package integrity. Reload and try again.'
          : 'Could not start the local save reader on your device. Check your connection and try again.';
      } else if (err?.code === 'memfs_limit' || /MEMFS|BUFFER_TMP/i.test(rawMsg)) {
        errorCode = 'memfs_limit';
        friendly =
          'This save is too large to read from a temporary buffer. Pick the .fm file again from the file picker so it can be read directly.';
      } else if (/NotAFmSaveError/i.test(rawMsg)) {
        errorCode = 'not_fm_save';
        friendly = 'This file is not a valid Football Manager (.fm) save file.';
      } else if (/UnsupportedGameError/i.test(rawMsg)) {
        errorCode = 'unsupported_game';
        friendly =
          'This .fm save comes from an unsupported Football Manager version. Only FM27 saves are supported.';
      } else if (/CorruptSaveError/i.test(rawMsg)) {
        errorCode = 'corrupt_save';
        friendly =
          'The .fm save appears incomplete or still being written by Football Manager. Save again or copy the file first.';
      } else if (/MemoryError|out of memory|abort\(/i.test(rawMsg)) {
        errorCode = 'out_of_memory';
        friendly = `Your browser ran out of memory during ${activeStep}. Close extra tabs, try Fast Sync, or import on desktop.`;
      }
      reply({
        type: 'error',
        errorCode,
        message: friendly,
        technicalDetail: `${activeStep} failed: ${rawMsg} (fmsave ${FMSAVE_VERSION}, Pyodide ${PYODIDE_VERSION})`,
      });
    } finally {
      cleanupTempBuffer();
      if (instance) safeUnmount(instance);
      activeParseLock = false;
    }
  }
};
