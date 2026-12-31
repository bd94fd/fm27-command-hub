/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef, useState } from 'react';
import {
  COMPACT_TOUCH_MAX_HEIGHT,
  DESKTOP_SHELL_MIN_WIDTH,
  isCompactTouchViewport,
} from '../utils/viewportBreakpoints';

export const DEFAULT_KEYBOARD_THRESHOLD_PX = 140;
export const MOBILE_VIEWPORT_MAX_WIDTH = DESKTOP_SHELL_MIN_WIDTH;

export interface EditableElementLike {
  tagName?: string;
  type?: string;
  isContentEditable?: boolean;
  readOnly?: boolean;
  disabled?: boolean;
}

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

/**
 * Returns true when an active element opens a software keyboard on mobile devices.
 */
export function isEditableInputElement(el: EditableElementLike | null | undefined): boolean {
  if (!el) return false;
  if (el.disabled || el.readOnly) return false;
  if (el.isContentEditable) return true;
  const tag = (el.tagName ?? '').toUpperCase();
  if (tag === 'TEXTAREA') return true;
  if (tag === 'INPUT') {
    const inputType = (el.type ?? 'text').toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(inputType);
  }
  return false;
}

export function isMobileViewportWidth(
  width: number,
  height?: number,
  isCoarsePointer?: boolean,
): boolean {
  if (!Number.isFinite(width) || width <= 0) return false;
  if (width < MOBILE_VIEWPORT_MAX_WIDTH) return true;
  return Boolean(
    isCoarsePointer &&
    typeof height === 'number' &&
    Number.isFinite(height) &&
    height > 0 &&
    height <= COMPACT_TOUCH_MAX_HEIGHT,
  );
}

export const VISUAL_VIEWPORT_SCALE_MAX = 1.05;
export const LAYOUT_EXPANSION_TOLERANCE_PX = 16;

function isViewportExpandedOrZoomed(
  viewportWidth: number,
  innerWidth?: number,
  visualViewportScale?: number,
): boolean {
  if (
    typeof visualViewportScale === 'number' &&
    Number.isFinite(visualViewportScale) &&
    visualViewportScale > VISUAL_VIEWPORT_SCALE_MAX
  ) {
    return true;
  }
  if (
    typeof innerWidth === 'number' &&
    Number.isFinite(innerWidth) &&
    innerWidth > viewportWidth + LAYOUT_EXPANSION_TOLERANCE_PX
  ) {
    return true;
  }
  return false;
}

export interface MobileKeyboardComputationInput {
  viewportWidth: number;
  innerWidth?: number;
  innerHeight: number;
  visualViewportHeight: number;
  visualViewportScale?: number;
  baselineHeight: number;
  isEditableFocused: boolean;
  isCoarsePointer?: boolean;
  thresholdPx?: number;
}

export interface MobileKeyboardState {
  isKeyboardOpen: boolean;
  keyboardHeight: number;
}

/**
 * Pure keyboard detection logic compatible with both Android Chrome resize modes
 * (resizes-visual and resizes-content) as well as iOS Safari.
 */
export function computeMobileKeyboardState(
  input: MobileKeyboardComputationInput,
): MobileKeyboardState {
  const {
    viewportWidth,
    innerWidth,
    innerHeight,
    visualViewportHeight,
    visualViewportScale,
    baselineHeight,
    isEditableFocused,
    isCoarsePointer,
    thresholdPx = DEFAULT_KEYBOARD_THRESHOLD_PX,
  } = input;

  if (!isMobileViewportWidth(viewportWidth, baselineHeight || innerHeight, isCoarsePointer)) {
    return { isKeyboardOpen: false, keyboardHeight: 0 };
  }

  // Require an editable control to be focused and an unzoomed, unexpanded layout viewport
  // so button taps, pinch zoom, or transient horizontal overflow never latch the keyboard open.
  if (
    !isEditableFocused ||
    isViewportExpandedOrZoomed(viewportWidth, innerWidth, visualViewportScale)
  ) {
    return { isKeyboardOpen: false, keyboardHeight: 0 };
  }

  const effectiveVisualHeight =
    Number.isFinite(visualViewportHeight) && visualViewportHeight > 0
      ? visualViewportHeight
      : innerHeight;

  const deltaFromInner = Math.max(0, innerHeight - effectiveVisualHeight);
  const deltaFromBaseline = Math.max(0, baselineHeight - effectiveVisualHeight);
  const keyboardHeight = Math.round(Math.max(deltaFromInner, deltaFromBaseline));

  // If visualViewport shrank sharply relative to layout innerHeight (resizes-visual)
  // while an editable control is focused, the virtual keyboard is open.
  if (deltaFromInner >= thresholdPx) {
    return { isKeyboardOpen: true, keyboardHeight };
  }

  // If Android Chrome resized layout innerHeight too (resizes-content), require
  // a material drop from baseline so browser toolbar shifts never false-trigger.
  if (deltaFromBaseline >= Math.max(100, thresholdPx - 20)) {
    return { isKeyboardOpen: true, keyboardHeight };
  }

  return { isKeyboardOpen: false, keyboardHeight: 0 };
}

function getSafeBaselineHeight(win: Window): number {
  const width = win.visualViewport?.width ?? win.innerWidth;
  const innerHeight = win.innerHeight;
  const vvHeight = win.visualViewport?.height ?? innerHeight;
  const vvScale = win.visualViewport?.scale ?? 1;
  return isViewportExpandedOrZoomed(width, win.innerWidth, vvScale)
    ? vvHeight
    : Math.max(innerHeight, vvHeight);
}

/**
 * Tracks whether the mobile virtual keyboard is open using window.visualViewport
 * so fixed bottom navigation can step aside cleanly while typing.
 */
export function useMobileKeyboard(options?: { thresholdPx?: number }): MobileKeyboardState {
  const thresholdPx = options?.thresholdPx ?? DEFAULT_KEYBOARD_THRESHOLD_PX;
  const [state, setState] = useState<MobileKeyboardState>({
    isKeyboardOpen: false,
    keyboardHeight: 0,
  });

  const baselineHeightRef = useRef<number>(
    typeof window !== 'undefined' ? getSafeBaselineHeight(window) : 0,
  );
  const lastWidthRef = useRef<number>(
    typeof window !== 'undefined' ? (window.visualViewport?.width ?? window.innerWidth) : 0,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }

    let blurTimer: number | null = null;
    let focusTimer: number | null = null;

    const clearFocusTimer = () => {
      if (focusTimer !== null) {
        window.clearTimeout(focusTimer);
        focusTimer = null;
      }
    };

    const evaluate = () => {
      const width = window.visualViewport?.width ?? window.innerWidth;
      const innerWidth = window.innerWidth;
      const innerHeight = window.innerHeight;
      const vvHeight = window.visualViewport?.height ?? innerHeight;
      const vvScale = window.visualViewport?.scale ?? 1;
      const activeEl = document.activeElement as EditableElementLike | null;
      const editableFocused = isEditableInputElement(activeEl);
      const safeBaselineCandidate = isViewportExpandedOrZoomed(width, innerWidth, vvScale)
        ? vvHeight
        : Math.max(innerHeight, vvHeight);

      // Reset baseline when orientation/width changes materially
      if (Math.abs(width - lastWidthRef.current) > 60) {
        lastWidthRef.current = width;
        baselineHeightRef.current = safeBaselineCandidate;
      } else if (!editableFocused) {
        baselineHeightRef.current = Math.max(baselineHeightRef.current, safeBaselineCandidate);
      }

      const isCompactTouch = isCompactTouchViewport(window);
      const next = computeMobileKeyboardState({
        viewportWidth: width,
        innerWidth,
        innerHeight,
        visualViewportHeight: vvHeight,
        visualViewportScale: vvScale,
        baselineHeight: baselineHeightRef.current,
        isEditableFocused: editableFocused,
        isCoarsePointer: isCompactTouch,
        thresholdPx,
      });

      setState((prev) =>
        prev.isKeyboardOpen === next.isKeyboardOpen && prev.keyboardHeight === next.keyboardHeight
          ? prev
          : next,
      );
    };

    const handleFocusIn = () => {
      if (blurTimer !== null) {
        window.clearTimeout(blurTimer);
        blurTimer = null;
      }
      clearFocusTimer();
      evaluate();
      const activeEl = document.activeElement as EditableElementLike | null;
      if (isEditableInputElement(activeEl)) {
        // Android Chrome often updates visualViewport 80-200ms after focusin
        focusTimer = window.setTimeout(() => {
          focusTimer = null;
          evaluate();
        }, 150);
      }
    };

    const handleFocusOut = () => {
      clearFocusTimer();
      if (blurTimer !== null) {
        window.clearTimeout(blurTimer);
      }
      blurTimer = window.setTimeout(() => {
        blurTimer = null;
        evaluate();
      }, 120);
    };

    const handleOrientation = () => {
      baselineHeightRef.current = getSafeBaselineHeight(window);
      lastWidthRef.current = window.visualViewport?.width ?? window.innerWidth;
      evaluate();
    };

    const vv = window.visualViewport;
    vv?.addEventListener('resize', evaluate);
    vv?.addEventListener('scroll', evaluate);
    window.addEventListener('resize', evaluate);
    window.addEventListener('orientationchange', handleOrientation);
    document.addEventListener('focusin', handleFocusIn);
    document.addEventListener('focusout', handleFocusOut);

    evaluate();

    return () => {
      clearFocusTimer();
      if (blurTimer !== null) {
        window.clearTimeout(blurTimer);
      }
      vv?.removeEventListener('resize', evaluate);
      vv?.removeEventListener('scroll', evaluate);
      window.removeEventListener('resize', evaluate);
      window.removeEventListener('orientationchange', handleOrientation);
      document.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('focusout', handleFocusOut);
    };
  }, [thresholdPx]);

  return state;
}
