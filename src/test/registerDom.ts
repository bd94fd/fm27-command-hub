/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Ensures `window` and `document` exist before `react-dom/client` and
 * `@testing-library/react` evaluate module-level feature detection
 * (`canUseDOM`, `isInputEventSupported`). Only imported by `.test.tsx`
 * component tests (via `src/test/domTestHarness.ts`), never by pure `.test.ts`
 * unit tests. Each test mounts and tears down its own scoped `happy-dom` window
 * via `createComponentTestHarness()` so shared worker batches stay leak-free.
 */

import { Window as HappyDomWindow } from 'happy-dom';

if (typeof globalThis.window === 'undefined' || typeof globalThis.document === 'undefined') {
  const bootstrapWindow = new HappyDomWindow({
    url: 'https://fm27.test/',
    width: 1280,
    height: 800,
  });
  Object.defineProperty(globalThis, 'window', {
    value: bootstrapWindow,
    configurable: true,
    writable: true,
    enumerable: true,
  });
  Object.defineProperty(globalThis, 'document', {
    value: bootstrapWindow.document,
    configurable: true,
    writable: true,
    enumerable: true,
  });
}
