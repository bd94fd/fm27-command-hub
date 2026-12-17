import type { PlayerRecord } from '../../types/fm27';
import type { ScatterBenchmarkMode, ScatterMetricId } from '../../utils/mobileChartHelpers';
import type { PositionGroupFilter } from '../../utils/positionGroup';
import { SQUAD_STATS_SORT_KEYS } from '../../utils/squadSortCatalog';

export interface ScatterExplorerState {
  xAxisId: ScatterMetricId;
  yAxisId: ScatterMetricId;
  posGroup: PositionGroupFilter;
  showTargetOverlay: boolean;
  benchmarkMode: ScatterBenchmarkMode;
}

export const DEFAULT_SCATTER_EXPLORER_STATE: ScatterExplorerState = {
  xAxisId: 'pace',
  yAxisId: 'stamina',
  posGroup: 'ALL',
  showTargetOverlay: false,
  benchmarkMode: 'squad',
};

export type SquadViewMode = 'table' | 'analytics' | 'compare' | 'training' | 'progression';

export const SQUAD_VIEW_MODES: readonly SquadViewMode[] = [
  'table',
  'analytics',
  'compare',
  'training',
  'progression',
];

/** Falls back to the default view for anything that is not a known mode. */
export function coerceSquadViewMode(value: string | null): SquadViewMode {
  return value && (SQUAD_VIEW_MODES as readonly string[]).includes(value)
    ? (value as SquadViewMode)
    : 'table';
}
export type ListDisplayMode = 'cards' | 'table';

export const COMPARE_ROWS: Array<{
  label: string;
  key: keyof PlayerRecord['attributes'];
}> = [
  { label: 'Pace', key: 'pace' },
  { label: 'Acceleration', key: 'acceleration' },
  { label: 'Stamina', key: 'stamina' },
  { label: 'Jumping Reach', key: 'jumpingReach' },
  { label: 'Passing', key: 'passing' },
  { label: 'First Touch', key: 'firstTouch' },
  { label: 'Finishing', key: 'finishing' },
  { label: 'Tackling', key: 'tackling' },
  { label: 'Decisions', key: 'decisions' },
  { label: 'Determination', key: 'determination' },
  { label: 'Work Rate', key: 'workRate' },
  { label: 'Off The Ball', key: 'offTheBall' },
];

export const GK_COMPARE_ROWS: Array<{
  label: string;
  key: keyof PlayerRecord['attributes'];
}> = [
  { label: 'Reflexes', key: 'reflexes' },
  { label: 'Handling', key: 'handling' },
  { label: 'Aerial Reach', key: 'aerialReach' },
  { label: 'Command of Area', key: 'commandOfArea' },
  { label: 'One on Ones', key: 'oneOnOnes' },
  { label: 'Communication', key: 'communication' },
  { label: 'Kicking', key: 'kicking' },
  { label: 'Throwing', key: 'throwing' },
  { label: 'Positioning', key: 'positioning' },
  { label: 'Agility', key: 'agility' },
  { label: 'Decisions', key: 'decisions' },
  { label: 'Concentration', key: 'concentration' },
];

export const STATS_SORT_KEYS = SQUAD_STATS_SORT_KEYS;
