/**
 * Plain-English labels for internal `.fm` save checkpoint stage keys.
 * Kept zero-import so lightweight shell overlays (`PwaStatusBanners`) never
 * pull save-decode or hydration utilities into their bundle closure.
 */
export function formatCheckpointStageLabel(stage: string): string {
  switch (stage) {
    case 'stage_1_squad':
      return 'Stage 1 (Club & Squad)';
    case 'stage_2_club_core':
      return 'Stage 2 (Finances, Staff, Tactics & Mentoring)';
    case 'stage_3_club_ops':
      return 'Stage 3 (Club Ops, Last-5 Form, Contracts & Market Scan)';
    case 'stage_3_fixtures_league':
    case 'stage_4_fixtures_league':
      return 'Stage 4 (Fixtures & Full Domestic League Table)';
    case 'stage_4_club_ops':
      return 'Stage 4 (Club Ops, Market Scan & Match xG)';
    case 'stage_4_player_stats':
      return 'Stage 4 (Match xG, Player Season Stats & Last-5 Form)';
    case 'partial':
      return 'Partial Checkpoint';
    default:
      return stage || 'Squad Checkpoint';
  }
}
