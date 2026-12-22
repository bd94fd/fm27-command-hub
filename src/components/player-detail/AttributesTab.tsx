/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { scorePlayerForFm27Role, type Fm27RoleItem } from '../../utils/fm27RoleMatcher';
import { buildRoleWeightKey, type RoleWeightOverridesMap } from '../../utils/roleAttributeFit';
import { attrColorClass, normalizeAttrKey, type AttrRowItem } from '../../utils/playerDetailFormat';
import { summarizeRecentMatchPositions } from '../../utils/pressingAndPositionInsights';
import type { PlayerRecord } from '../../types/fm27';
import type { FormTrend } from '../../types/fmSave';
import { LabeledSelect } from '../form/FormField';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import { ToggleButton } from '../ToggleButton';
import { MISSING_VALUE } from '../../utils/formatting';

export type MobileAttrGroup = 'all' | 'primary' | 'mental' | 'physical';

export interface AttributesTabProps {
  player: PlayerRecord;
  scoutBadges: string[];
  traits: string[];
  formTrend: FormTrend | null | undefined;
  isGoalkeeper: boolean;
  gkAttrs: AttrRowItem[];
  technicalAttrs: AttrRowItem[];
  mentalAttrs: AttrRowItem[];
  physicalAttrs: AttrRowItem[];
  highlightedKeys: { keySet: Set<string>; prefSet: Set<string> };
  scopedIpRoles: Fm27RoleItem[];
  scopedOopRoles: Fm27RoleItem[];
  effectiveIpRole: string;
  effectiveOopRole: string;
  naturalDefaults: { ipRole: string; oopRole: string };
  mobileAttrGroup: MobileAttrGroup;
  onMobileAttrGroupChange: (group: MobileAttrGroup) => void;
  onSelectIpRole: (role: string) => void;
  onSelectOopRole: (role: string) => void;
  customRoleWeights?: RoleWeightOverridesMap | null;
}

function AttributeRow({
  item,
  highlightedKeys,
}: {
  item: AttrRowItem;
  highlightedKeys: { keySet: Set<string>; prefSet: Set<string> };
}) {
  const norm = normalizeAttrKey(item.label);
  const isKey = highlightedKeys.keySet.has(norm);
  const isPref = !isKey && highlightedKeys.prefSet.has(norm);
  return (
    <div
      className={`flex items-center justify-between gap-1.5 min-w-0 px-2.5 py-1.5 rounded-lg text-xs border ${
        isKey
          ? 'bg-emerald-500/15 border-emerald-500/40'
          : isPref
            ? 'bg-sky-500/10 border-sky-500/30'
            : 'bg-slate-900/70 border-slate-800'
      }`}
    >
      <span className="text-slate-300 flex items-center gap-1.5 min-w-0">
        {isKey && (
          <StatusBadge tone="positive" size="xs" title="Key role attribute" className="shrink-0">
            Key
            <span className="sr-only"> role attribute</span>
          </StatusBadge>
        )}
        {isPref && (
          <StatusBadge tone="info" size="xs" title="Preferable role attribute" className="shrink-0">
            <span aria-hidden="true">Pref</span>
            <span className="sr-only">Preferable role attribute</span>
          </StatusBadge>
        )}
        <span className="truncate">{item.label}</span>
      </span>
      <span className={`font-mono shrink-0 tabular-nums ${attrColorClass(item.value)}`}>
        {item.value !== null ? item.value : MISSING_VALUE}
      </span>
    </div>
  );
}

export function AttributesTab({
  player,
  scoutBadges,
  traits,
  formTrend,
  isGoalkeeper,
  gkAttrs,
  technicalAttrs,
  mentalAttrs,
  physicalAttrs,
  highlightedKeys,
  scopedIpRoles,
  scopedOopRoles,
  effectiveIpRole,
  effectiveOopRole,
  naturalDefaults,
  mobileAttrGroup,
  onMobileAttrGroupChange,
  onSelectIpRole,
  onSelectOopRole,
  customRoleWeights,
}: AttributesTabProps) {
  const renderAttrRow = (item: AttrRowItem) => (
    <AttributeRow key={item.label} item={item} highlightedKeys={highlightedKeys} />
  );

  return (
    <>
      {(scoutBadges.length > 0 ||
        traits.length > 0 ||
        (formTrend && formTrend.recentRatings.length > 0)) && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-1.5">
            <div className="type-label font-bold text-slate-400">Scout Report Badges</div>
            <div className="flex flex-wrap gap-1.5">
              {scoutBadges.length > 0 ? (
                scoutBadges.map((badge) => (
                  <span
                    key={badge}
                    className={`rounded-md border px-2 py-0.5 type-meta font-semibold ${
                      badge === 'Injury-Prone'
                        ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                        : 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                    }`}
                  >
                    {badge}
                  </span>
                ))
              ) : (
                <span className="type-meta text-slate-500 italic">No flagged scout traits</span>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-1.5">
            <div className="type-label font-bold text-slate-400">Last 5 Match Form</div>
            {formTrend && formTrend.recentRatings.length > 0 ? (
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <span className="text-base font-bold font-mono text-white">
                    {formTrend.averageRating.toFixed(2)}
                  </span>
                  <span
                    className={`rounded-md px-2 py-0.5 type-label font-bold ${
                      formTrend.trend === 'improving'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : formTrend.trend === 'declining'
                          ? 'bg-rose-500/20 text-rose-300'
                          : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {formTrend.trend}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {formTrend.recentRatings.map((r, i) => {
                    const recentEntry = player.last5Ratings?.[i];
                    const pos =
                      recentEntry &&
                      typeof recentEntry.position === 'string' &&
                      recentEntry.position.trim()
                        ? recentEntry.position.trim()
                        : null;
                    return (
                      <span
                        key={i}
                        className="rounded-md bg-slate-900 border border-slate-700 px-1.5 py-0.5 type-meta font-mono text-slate-300"
                      >
                        {r.toFixed(1)}
                        {pos ? ` · ${pos}` : ''}
                      </span>
                    );
                  })}
                </div>
                {(() => {
                  const posSummary = summarizeRecentMatchPositions(player.last5Ratings);
                  return posSummary.label ? (
                    <div className="type-meta text-sky-300 font-medium">{posSummary.label}</div>
                  ) : null;
                })()}
              </div>
            ) : (
              <span className="type-meta text-slate-500 italic">Awaiting match ratings</span>
            )}
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-1.5">
            <div className="type-label font-bold text-slate-400">Player Traits</div>
            <div className="flex flex-wrap gap-1">
              {traits.length > 0 ? (
                traits.map((t, idx) => (
                  <span
                    key={`${t}-${idx}`}
                    className="rounded-md bg-slate-800/70 border border-slate-700 px-2 py-0.5 type-meta text-slate-200"
                  >
                    {t}
                  </span>
                ))
              ) : (
                <span className="type-meta text-slate-500 italic">No player traits recorded</span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* IP / OOP role highlight selector with live Fit % */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
        <LabeledSelect
          label="In-Possession (IP) Role Highlight"
          containerClassName="min-w-0"
          labelClassName="block type-label text-emerald-400 mb-1"
          value={effectiveIpRole}
          onChange={(e) => onSelectIpRole(e.target.value)}
          className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
        >
          {scopedIpRoles.map((r) => {
            const pct = scorePlayerForFm27Role(player, r, {
              customRoleWeights: customRoleWeights ?? undefined,
            });
            const isAssigned = r.name === naturalDefaults.ipRole;
            const isCustom = Boolean(customRoleWeights?.[buildRoleWeightKey('in', r.name)]);
            return (
              <option key={`ip-${r.name}`} value={r.name}>
                {r.name} ({pct !== null ? `${pct}% Fit` : 'Unrated'}
                {isCustom ? ' · Custom' : ''}){isAssigned ? ' · Assigned' : ''}
              </option>
            );
          })}
        </LabeledSelect>
        <LabeledSelect
          label="Out-of-Possession (OOP) Role Highlight"
          containerClassName="min-w-0"
          labelClassName="block type-label text-sky-400 mb-1"
          value={effectiveOopRole}
          onChange={(e) => onSelectOopRole(e.target.value)}
          className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
        >
          {scopedOopRoles.map((r) => {
            const pct = scorePlayerForFm27Role(player, r, {
              customRoleWeights: customRoleWeights ?? undefined,
            });
            const isAssigned = r.name === naturalDefaults.oopRole;
            const isCustom = Boolean(customRoleWeights?.[buildRoleWeightKey('out', r.name)]);
            return (
              <option key={`oop-${r.name}`} value={r.name}>
                {r.name} ({pct !== null ? `${pct}% Fit` : 'Unrated'}
                {isCustom ? ' · Custom' : ''}){isAssigned ? ' · Assigned' : ''}
              </option>
            );
          })}
        </LabeledSelect>
      </div>

      {/* Mobile-only attribute pillar filter so Android users don't scroll 36 rows */}
      <div className="grid grid-cols-4 gap-1 rounded-xl border border-slate-800 bg-slate-950/60 p-1 md:hidden">
        {(
          [
            { id: 'all', label: 'All' },
            { id: 'primary', label: isGoalkeeper ? 'GK' : 'Tech' },
            { id: 'mental', label: 'Mental' },
            { id: 'physical', label: 'Phys' },
          ] as const
        ).map((grp) => (
          <ToggleButton
            key={grp.id}
            pressed={mobileAttrGroup === grp.id}
            onClick={() => onMobileAttrGroupChange(grp.id)}
            className={`min-h-[44px] desktop-shell:min-h-[36px] rounded-lg text-xs font-semibold transition cursor-pointer ${
              mobileAttrGroup === grp.id
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            {grp.label}
          </ToggleButton>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div
          className={`space-y-1.5 ${
            mobileAttrGroup !== 'all' && mobileAttrGroup !== 'primary' ? 'hidden md:block' : ''
          }`}
        >
          <SectionHeading level={3} scale="card" className="text-slate-400 mb-2">
            {isGoalkeeper ? 'Goalkeeping (11)' : 'Technical (14)'}
          </SectionHeading>
          {(isGoalkeeper ? gkAttrs : technicalAttrs).map(renderAttrRow)}
        </div>
        <div
          className={`space-y-1.5 ${
            mobileAttrGroup !== 'all' && mobileAttrGroup !== 'mental' ? 'hidden md:block' : ''
          }`}
        >
          <SectionHeading level={3} scale="card" className="text-slate-400 mb-2">
            Mental (14)
          </SectionHeading>
          {mentalAttrs.map(renderAttrRow)}
        </div>
        <div
          className={`space-y-1.5 ${
            mobileAttrGroup !== 'all' && mobileAttrGroup !== 'physical' ? 'hidden md:block' : ''
          }`}
        >
          <SectionHeading level={3} scale="card" className="text-slate-400 mb-2">
            Physical (8)
          </SectionHeading>
          {physicalAttrs.map(renderAttrRow)}
          <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-400 space-y-1.5">
            <div className="flex items-center gap-2">
              <StatusBadge tone="positive" size="xs" className="shrink-0">
                Key
              </StatusBadge>
              <span>Key role attribute</span>
            </div>
            <div className="flex items-center gap-2">
              <StatusBadge tone="info" size="xs" className="shrink-0">
                Pref
              </StatusBadge>
              <span>Preferable role attribute</span>
            </div>
            <div className="type-meta text-slate-500 pt-1">
              “—” means that attribute wasn&apos;t included in this import.
            </div>
          </div>
        </div>
      </div>

      {isGoalkeeper && (
        <div className="pt-2 border-t border-slate-800 space-y-2">
          <SectionHeading level={3} scale="card" className="text-slate-400">
            Technical Outfield Attributes (14)
          </SectionHeading>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {technicalAttrs.map(renderAttrRow)}
          </div>
        </div>
      )}
    </>
  );
}
