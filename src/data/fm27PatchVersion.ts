/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lightweight verified FM27 patch constants, synced with
 * `config/fmsave-release.json` (`verifiedFm27Patch`) and re-exported from
 * `src/data/fm27GuidanceRegistry.ts` so entry-shell components do not pull the
 * full guidance registry into the initial JavaScript bundle.
 */

/** Canonical verified FM27 patch version, synced with `config/fmsave-release.json` (`verifiedFm27Patch`). */
export const VERIFIED_FM27_PATCH = '27.2.1' as const;

/** Human-readable verified FM27 patch label derived from `VERIFIED_FM27_PATCH`. */
export const VERIFIED_FM27_PATCH_LABEL = `Patch ${VERIFIED_FM27_PATCH}` as const;
