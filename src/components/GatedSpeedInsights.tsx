/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Dynamically loads and mounts Vercel Speed Insights only after full Hub entry
 * and while usage signals are enabled (no explicit opt-out, DNT, or GPC).
 * Subscribes to preference changes so turning usage signals off unmounts
 * SpeedInsights immediately without a page reload.
 */

import { type ComponentType, useEffect, useState } from 'react';

export type SpeedInsightsComponent = ComponentType<Record<string, never>>;

export interface GatedSpeedInsightsProps {
  active?: boolean;
  loadSpeedInsights?: () => Promise<SpeedInsightsComponent>;
}

const defaultLoadSpeedInsights = async (): Promise<SpeedInsightsComponent> => {
  const mod = await import('@vercel/speed-insights/react');
  return mod.SpeedInsights as SpeedInsightsComponent;
};

export function GatedSpeedInsights({
  active = true,
  loadSpeedInsights = defaultLoadSpeedInsights,
}: GatedSpeedInsightsProps) {
  const [allowed, setAllowed] = useState(false);
  const [SpeedInsightsComp, setSpeedInsightsComp] = useState<SpeedInsightsComponent | null>(null);

  useEffect(() => {
    if (!active) {
      setAllowed(false);
      return;
    }

    let cancelled = false;
    let unsubscribe: (() => void) | null = null;

    void import('../utils/usageSignals.ts').then(
      ({ isUsageSignalsEnabled, subscribeUsageSignalsPreference }) => {
        if (cancelled) return;
        const syncPreference = () => {
          if (!cancelled) {
            setAllowed(isUsageSignalsEnabled());
          }
        };
        syncPreference();
        unsubscribe = subscribeUsageSignalsPreference(syncPreference);
      },
    );

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [active]);

  useEffect(() => {
    if (!active || !allowed || SpeedInsightsComp) return;

    let cancelled = false;
    void loadSpeedInsights()
      .then((Component) => {
        if (!cancelled) {
          setSpeedInsightsComp(() => Component);
        }
      })
      .catch(() => {
        // Optional performance beacons must never interrupt the app shell.
      });

    return () => {
      cancelled = true;
    };
  }, [active, allowed, SpeedInsightsComp, loadSpeedInsights]);

  if (!active || !allowed || !SpeedInsightsComp) {
    return null;
  }

  return <SpeedInsightsComp />;
}
