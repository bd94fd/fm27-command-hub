/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useId } from 'react';
import { AlertTriangle, CheckCircle2, Shield } from 'lucide-react';
import type {
  ChannelMetricVerdict,
  TacticalSynergyReport,
} from '../../utils/tacticalSynergyEngine';
import type { PlaybookGuardrailAlert } from '../InteractivePitchBuilder';
import { ScrollableTableRegion } from '../ScrollableTableRegion';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';

export interface PreMatchDiagnosticsPanelProps {
  synergyReport: TacticalSynergyReport;
  guardrails: PlaybookGuardrailAlert[];
  avgFitPct: number;
}

function verdictPillClass(verdict: ChannelMetricVerdict): string {
  if (verdict === 'Healthy') {
    return 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300';
  }
  if (verdict === 'Watch') {
    return 'bg-amber-500/15 border-amber-500/40 text-amber-800 dark:text-amber-300';
  }
  return 'bg-rose-500/15 border-rose-500/45 text-rose-700 dark:text-rose-300';
}

export const PreMatchDiagnosticsPanel: React.NamedExoticComponent<PreMatchDiagnosticsPanelProps> =
  React.memo(function PreMatchDiagnosticsPanel({ synergyReport, guardrails, avgFitPct }) {
    const totalAlerts = synergyReport.alerts.length + guardrails.length;
    const hasCriticalAlert =
      synergyReport.alerts.some(
        (alert) => alert.kind === 'contradiction' || alert.severity === 'error',
      ) || guardrails.some((alert) => alert.severity === 'error');
    const alertBadgeTone =
      totalAlerts === 0 ? 'positive' : hasCriticalAlert ? 'critical' : 'warning';
    const channelPartnershipsHeadingId = useId();

    return (
      <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-4">
        {/* Header */}
        <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800/80">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <Shield className="w-4 h-4 text-emerald-500 shrink-0" aria-hidden="true" />
              <SectionHeading level={3} scale="card" className="text-slate-900 dark:text-slate-100">
                Tactical Guardrails
              </SectionHeading>
            </div>
            <p className="type-meta text-slate-600 dark:text-slate-400 mt-0.5">
              Pre-Match Diagnostics &amp; Channel Balance
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <span className="type-meta font-mono text-slate-500 dark:text-slate-400">
              Fit {avgFitPct}%
            </span>
            <StatusBadge tone={alertBadgeTone} className="font-mono font-bold tabular-nums">
              {totalAlerts === 0
                ? 'ALL CLEAR'
                : `${totalAlerts} ALERT${totalAlerts === 1 ? '' : 'S'}`}
            </StatusBadge>
          </div>
        </div>

        {/* Channel Partnerships Matrix */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span
              id={channelPartnershipsHeadingId}
              className="text-xs font-semibold text-slate-800 dark:text-slate-200"
            >
              Channel Partnerships
            </span>
            <span className="type-meta font-mono text-slate-500 dark:text-slate-400">
              {synergyReport.shape}
            </span>
          </div>

          <ScrollableTableRegion
            labelledBy={channelPartnershipsHeadingId}
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
          >
            <table className="w-full text-left border-collapse">
              <caption className="sr-only">Channel partnerships for {synergyReport.shape}</caption>
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 type-meta text-slate-500 dark:text-slate-400">
                  <th scope="col" className="py-2 px-3 font-medium">
                    Channel
                  </th>
                  <th scope="col" className="py-2 px-2 font-medium">
                    Penetration
                  </th>
                  <th scope="col" className="py-2 px-2 font-medium">
                    Solidity
                  </th>
                  <th scope="col" className="py-2 px-2 font-medium">
                    Support
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70 text-xs">
                {synergyReport.channels.map((row) => (
                  <tr
                    key={row.channel}
                    className="hover:bg-slate-50 dark:hover:bg-slate-900 transition-colors"
                  >
                    <td className="py-2 px-3 align-top">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {row.channel}
                      </div>
                      {row.summary && (
                        <p className="type-meta text-slate-600 dark:text-slate-400 mt-0.5 leading-snug">
                          {row.summary}
                        </p>
                      )}
                    </td>
                    <td className="py-2 px-2 align-top">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-md border type-meta font-semibold ${verdictPillClass(row.penetration)}`}
                      >
                        {row.penetration}
                      </span>
                    </td>
                    <td className="py-2 px-2 align-top">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-md border type-meta font-semibold ${verdictPillClass(row.solidity)}`}
                      >
                        {row.solidity}
                      </span>
                    </td>
                    <td className="py-2 px-2 align-top">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-md border type-meta font-semibold ${verdictPillClass(row.support)}`}
                      >
                        {row.support}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollableTableRegion>
        </div>

        {/* Live Alerts: Contradictions, Role Conflicts, Partnerships, and Guardrails */}
        {totalAlerts === 0 ? (
          <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              No instruction contradictions, role conflicts, or tactical guardrail issues detected.
            </span>
          </div>
        ) : (
          <div
            role="region"
            aria-label="Playbook guardrail and pre-match diagnostic warnings"
            tabIndex={0}
            className="space-y-2.5 max-h-72 overflow-y-auto pr-1"
          >
            {synergyReport.alerts.map((alert) => {
              const isContradiction = alert.kind === 'contradiction';
              const kindLabel = isContradiction
                ? 'Contradiction'
                : alert.kind === 'role-conflict'
                  ? 'Role Conflict'
                  : 'Partnership';
              const cardCls =
                isContradiction || alert.severity === 'error'
                  ? 'bg-rose-500/10 border-rose-500/40 text-rose-900 dark:text-rose-200'
                  : 'bg-amber-500/10 border-amber-500/40 text-amber-900 dark:text-amber-200';
              const headerTone =
                isContradiction || alert.severity === 'error'
                  ? 'text-rose-700 dark:text-rose-300'
                  : 'text-amber-800 dark:text-amber-300';

              return (
                <div
                  key={alert.id}
                  className={`p-3 rounded-lg border text-xs space-y-1 ${cardCls}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className={`flex items-center gap-1.5 font-bold ${headerTone}`}>
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{kindLabel}</span>
                    </div>
                    <span className={`type-meta font-mono opacity-85 ${headerTone}`}>
                      {alert.scope}
                    </span>
                  </div>
                  <p className="font-semibold text-slate-900 dark:text-slate-100">{alert.title}</p>
                  <p className="type-body opacity-90 leading-snug">{alert.detail}</p>
                  <p className="type-meta opacity-85 leading-snug">
                    <strong className="font-semibold">Fix:</strong> {alert.recommendation}
                  </p>
                </div>
              );
            })}

            {guardrails.map((alert) => (
              <div
                key={alert.id}
                className={`p-3 rounded-lg border text-xs ${
                  alert.severity === 'error'
                    ? 'bg-rose-500/10 border-rose-500/40 text-rose-800 dark:text-rose-200'
                    : 'bg-amber-500/10 border-amber-500/40 text-amber-900 dark:text-amber-200'
                }`}
              >
                <div className="flex items-center gap-1.5 font-bold">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{alert.title}</span>
                </div>
                <p className="mt-0.5 type-body opacity-90">{alert.detail}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  });
