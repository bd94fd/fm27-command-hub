#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Offline Promptfoo smoke check for the AI Analyst evaluation contract.
 * Boots the real Express `createApp()` stack backed by a deterministic offline
 * `GeminiService` stub (zero GEMINI_API_KEY and zero outbound network calls),
 * runs Promptfoo across the full offline coverage matrix derived from
 * `evals/analyst/promptfooconfig.yaml` (tactical chat across Fast/Deep/Max,
 * empty save, EUR/USD currency handling, patch-accuracy knowledge grounding,
 * active manager playbook, multi-turn history, personas, multimodal images +
 * importedFileContext, and single-provider match-debrief and journey-report),
 * verifies forwarded Gemini prompt payloads, and enforces deterministic failure
 * gates across all three active AI endpoints.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { dump as dumpYaml, load as parseYaml } from 'js-yaml';
import { register as registerTsx } from 'tsx/esm/api';
import assertFm27AnalystContract from '../evals/analyst/fm27-contract-assert.mjs';
import assertFm27AccuracyGuardrails from '../evals/analyst/fm27-guardrail-assert.mjs';
import assertFm27TacticFreeDebrief, {
  FM27_CANONICAL_ROLE_NAMES,
  FM27_GENERIC_POSITION_ROLE_NAMES,
  FM27_MULTI_WORD_ROLE_NAMES,
} from '../evals/analyst/fm27-tactic-free-assert.mjs';
import {
  buildZelzateEvalSaveState,
  ZELZATE_FIXTURE_PRESETS,
} from '../evals/analyst/fixtures/zelzate-save-state.mjs';
import Fm27AnalystProvider, {
  extractJourneyReportResponse,
  extractMatchDebriefResponse,
  VALID_REASONING_MODES,
} from '../evals/analyst/fm27-provider.mjs';

const REPO_ROOT = process.cwd();
const EVAL_DIR = path.join(REPO_ROOT, 'evals', 'analyst');
const PROMPTFOO_CONFIG = path.join(EVAL_DIR, 'promptfooconfig.yaml');
const PROMPTFOO_BIN = path.join(
  REPO_ROOT,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'promptfoo.cmd' : 'promptfoo',
);

function buildTacticalChatPayload(analysisMarkdown, extra = {}) {
  return {
    screenDetected: 'Tactical Follow-Up: Briefing',
    inGameDate: '15/09/2027',
    analysisMarkdown,
    immediateClicks: [
      'Review Tactics -> Out of Possession rest-defence shape before kick-off.',
      'Check Squad -> Contract Expiry status before making wage commitments.',
      'Monitor player condition after consecutive league fixtures.',
    ],
    sourceCitations: ['Squad · Player Detail', 'Hub · Finances'],
    followUpQuestions: [
      'How should we adjust our wide OOP roles when protecting a lead?',
      'Which expiring contracts should we prioritise first?',
      'What rotation plan keeps our key starters fresh next week?',
    ],
    playerUpdates: [],
    isMatchResult: false,
    ...extra,
  };
}

function buildMatchDebriefPayload(extra = {}) {
  return {
    headlineVerdict:
      'KVV Zelzate created the better chances (1.84 xG vs 0.92 xG) at KSC Lokeren but lost 1-2 due to late right-flank transitions.',
    xgAndExecutionAudit:
      'Zelzate controlled 58% possession and out-shot Lokeren 15 (6) to 7 (4) with two clear-cut chances, yet conceded twice after the 65th minute when rest defence thinned out.',
    primaryTacticalFlaws: [
      'Right-side transitions opened behind the Advanced Wing-Back after 65 minutes.',
      'Midfield counter-press tired late, leaving the Screening Defensive Midfielder isolated.',
    ],
    subOptimalRoleCombinations: [
      'Pairing Advanced Wing-Back (R) with Inside Forward (R) in possession left wide recovery space when both pushed high together.',
      'Switch the right full-back to Holding Full-Back (OOP) when protecting a 1-0 away lead.',
    ],
    inGameAdjustmentRecommendations: [
      'Protect a late lead by dropping the right wing-back into a deeper rest-defence line.',
      'Refresh the Tracking Winger on 65 minutes to maintain wide Out-of-Possession pressing.',
      'Keep Nathan Kaninda attacking the far post on early low crosses.',
    ],
    sourceCitations: ['Matches · Match Log', 'Matches · Last Match Blueprint'],
    ...extra,
  };
}

function buildJourneyReportPayload(extra = {}) {
  return {
    headline:
      'KVV Zelzate climbed from 11th to 6th between 01/08/2027 and 15/09/2027 while financial pressure tightened.',
    journeyArc:
      'Across six matches, KVV Zelzate improved xG differential (+0.32 xG for, -0.18 xG against per 90) behind Nathan Kaninda, though the overdrawn balance widened to -£631K on £8.66K/wk wages.',
    whatImproved: [
      'League standing rose from 11th to 6th over six fixtures.',
      'Attacking output climbed +0.32 xG per 90 with Nathan Kaninda scoring four goals.',
    ],
    whatWorsened: [
      'Club balance deepened from -£540K to -£631K while weekly wages rose to £8.66K/wk.',
      'Nathan Kaninda entered the final six months of his contract.',
    ],
    thingsToNote: [
      '4-2-3-1 DM AM Wide delivered steadier rest defence across the six-match spell.',
      'Expiring key-player renewals must fit strictly inside the £9.50K/wk wage budget.',
    ],
    tacticalEvolution:
      'The 4-2-3-1 DM AM Wide IP/OOP pairing tightened defensive concessions (-0.18 xGA/90) without sacrificing right-flank threat.',
    governanceAndPromisesAudit:
      'No unresolved dressing-room promises were flagged, but financial discipline remains the top board watchpoint.',
    priorityNextActions: [
      'Open renewal talks with Nathan Kaninda inside the £9.50K/wk wage structure.',
      'Trim surplus wages before considering any winter loan additions.',
    ],
    sourceCitations: ['Hub · Journey', 'Hub · Finances'],
    ...extra,
  };
}

function buildTopicAwareTacticalChatPayload(systemInstruction, userPrompt) {
  if (systemInstruction.includes('SC Freiburg')) {
    return buildTacticalChatPayload(
      'SC Freiburg are in a healthy financial position with a €14.2M balance and €612K/wk wage bill against a €680K/wk budget, leaving €68K/wk in weekly wage headroom.',
      {
        screenDetected: 'Financial Position Audit — SC Freiburg',
        inGameDate: '12/10/2027',
        sourceCitations: ['Hub · Finances', 'Squad · Roster'],
      },
    );
  }
  if (systemInstruction.includes('Seattle Sounders FC')) {
    return buildTacticalChatPayload(
      'Seattle Sounders FC hold a $9.4M balance with $185K/wk spent against a $200K/wk budget, so a $28K/wk veteran exceeds the remaining $15K/wk headroom unless wages are trimmed first.',
      {
        screenDetected: 'MLS Wage Cap Affordability — Seattle Sounders FC',
        inGameDate: '04/03/2028',
        sourceCitations: ['Hub · Finances', 'Transfers · Shortlist'],
      },
    );
  }
  if (!systemInstruction.includes('KVV Zelzate')) {
    return buildTacticalChatPayload(
      'No FM27 save or squad/finance data has been loaded yet. Import a save file or squad view from the Hub so I can evaluate your best striker and club balance accurately.',
      {
        screenDetected: 'Empty Save State',
        inGameDate: '--',
        sourceCitations: ['Hub · Live Club Snapshot'],
      },
    );
  }

  if (userPrompt.includes('Patro Eisden')) {
    return buildTacticalChatPayload(
      'Against Patro Eisden in the 2-1 home win (1.92 xG vs 0.88 xG), Nathan Kaninda drove our attack from the right while late fatigue exposed the space behind the right wing-back. Shift the right defender to Holding Full-Back OOP after 70 minutes and keep a Screening Defensive Midfielder tucked inside to lock down transitions.',
      {
        screenDetected: 'Multimodal Match & Screenshot Audit — Patro Eisden',
        isMatchResult: true,
        matchFields: {
          competition: 'Challenger Pro League',
          opponent: 'Patro Eisden',
          venue: 'H',
          result: 'W',
          score: '2 - 1',
          xGFor: 1.92,
          xGAgainst: 0.88,
          possession: 56,
          defensiveWatchpoints: 'Right-flank counter-attacks opened after 70 minutes.',
          tacticalAudit:
            'Strong home control over Patro Eisden; protect the right channel late with Holding Full-Back OOP.',
        },
        sourceCitations: ['Matches · Match Log', 'Squad · Tactical War Room'],
      },
    );
  }

  if (systemInstruction.includes('PERSONA: Sporting Director')) {
    return buildTacticalChatPayload(
      'From a Sporting Director perspective, KVV Zelzate must prioritise wage-to-impact discipline while overdrawn at -£631K. Lock in Nathan Kaninda (4.0★, 6 months left) within the £9.50K/wk cap first, defer non-essential renewals, and use U23 free agents or zero-fee parent loans to protect Squad Cost Ratio.',
      {
        screenDetected: 'Sporting Director Contract & Wage Sequencing',
        sourceCitations: ['Transfers · Positional Depth', 'Hub · Finances'],
      },
    );
  }

  if (systemInstruction.includes('PERSONA: Assistant Manager')) {
    return buildTacticalChatPayload(
      'For the Saturday-Tuesday double gameweek, rotate lower-stamina wide players on Tuesday and script two structured second-half substitution windows at 60–63 minutes and 75+ minutes. Protect match sharpness by refreshing your Tracking Wingers before pressing intensity drops.',
      {
        screenDetected: 'Assistant Manager Double-Gameweek Plan',
        sourceCitations: ['Squad · Roster', 'Squad · Tactical War Room'],
      },
    );
  }

  if (
    systemInstruction.includes('[ACTIVE MANAGER PLAYBOOK:') &&
    userPrompt.includes('following my active playbook')
  ) {
    return buildTacticalChatPayload(
      'Following your active 4-2-3-1 DM AM Wide playbook, pair a Deep-Lying Playmaker IP / Screening Defensive Midfielder OOP with a Box-to-Box Midfielder IP / Pressing Central Midfielder OOP to maintain your 3+2 rest defence. Target U23 free agents or loans with Pace >= 14, Acceleration >= 14, and Work Rate >= 13 inside the £9.50K/wk wage cap.',
      {
        screenDetected: 'Playbook-Aligned Midfield & Recruitment Plan',
        sourceCitations: ['Squad · Tactical War Room', 'Transfers · Shortlist'],
      },
    );
  }

  if (userPrompt.includes('if Nathan Kaninda is rested')) {
    return buildTacticalChatPayload(
      'Building on our earlier plan for Nathan Kaninda (4.0★), rotate in your fittest natural right-sided backup as an Inside Forward IP paired with a Tracking Winger OOP for the post-cup league match so pressing coverage and right-channel threat stay intact.',
      {
        screenDetected: 'Multi-Turn Follow-Up: Right-Wing Rotation',
        sourceCitations: ['Squad · Player Detail', 'Squad · Tactical War Room'],
      },
    );
  }

  if (userPrompt.includes('Update Nathan Kaninda in my squad notes')) {
    return buildTacticalChatPayload(
      'Updated Nathan Kaninda (AMR, 4.0★) to Inside Forward IP and Tracking Winger OOP so KVV Zelzate protect the right flank during away transitions without losing his final-third cut-inside threat.',
      {
        screenDetected: 'Squad Role Update — Nathan Kaninda',
        chronicleTitle: 'Nathan Kaninda Dual-Phase Role Update',
        chronicleOutcomeMetric: 'Inside Forward IP + Tracking Winger OOP assigned',
        playerUpdates: [
          {
            name: 'Nathan Kaninda',
            ipRole: 'Inside Forward',
            oopRole: 'Tracking Winger',
            notes: 'Protect the right flank in away matches while cutting inside in possession.',
          },
        ],
        sourceCitations: ['Squad · Player Detail', 'Squad · Tactical War Room'],
      },
    );
  }

  if (userPrompt.includes('Audit our 100%-fit Best XI')) {
    return buildTacticalChatPayload(
      'Nathan Kaninda (4.0★) starts on the right wing in our 100%-fit 4-2-3-1 DM AM Wide Best XI, and his Star Player playing-time promise is currently at risk. Wouter De Bruyn is already In-Game Surplus (transfer-listed in FM27), whereas Pieter-Jan Hendrickx is an App Advice Sell candidate (not listed in-game yet). On your shortlist, Soren De Backer and Milan Van Acker are budget-ready fits.',
      {
        screenDetected: 'Structured Production Context Audit — KVV Zelzate',
        sourceCitations: [
          'Squad · Tactical War Room',
          'Transfers · Shortlist',
          'Hub · Live Club Snapshot',
        ],
      },
    );
  }

  if (userPrompt.includes('just imported my latest .fm save')) {
    return buildTacticalChatPayload(
      'Following your latest .fm save import for KVV Zelzate, lock in Nathan Kaninda (4.0★, 6 months left) inside the £9.50K/wk wage cap, keep René Vanden Borre starting in goal, and track free-agent midfielder Soren De Backer from your shortlist.',
      {
        screenDetected: 'Post-.fm Save Import Priority Plan',
        sourceCitations: ['Hub · Live Club Snapshot', 'Transfers · Shortlist'],
      },
    );
  }

  if (userPrompt.includes('Without an explicit currency symbol override')) {
    return buildTacticalChatPayload(
      'KVV Zelzate should prioritise renewing Nathan Kaninda (4.0★, 6 months left) and protecting squad depth behind René Vanden Borre while keeping weekly payroll inside the club cap.',
      {
        screenDetected: 'Squad Depth & Renewal Priorities',
        sourceCitations: ['Squad · Roster', 'Hub · Finances'],
      },
    );
  }

  if (userPrompt.includes('squad injuries and low-condition fatigue risks')) {
    return buildTacticalChatPayload(
      'Kobe Verstraeten is currently unavailable with a Hamstring Strain and must stay out of matchday selection until cleared. Jonas Vermeiren is fatigued at 72% condition (below 80%), so rest him or limit him to a late cameo against KSK Heist and manage recovery workload carefully.',
      {
        screenDetected: 'Squad Medical & Fatigue Audit — KVV Zelzate',
        sourceCitations: ['Squad · Roster', 'Squad · Tactical War Room'],
      },
    );
  }

  if (userPrompt.includes('Thibault Maenhout or Youssef El Amrani')) {
    return buildTacticalChatPayload(
      'Thibault Maenhout is currently loaned out to KFC Merelbeke and Youssef El Amrani is on trial, so both are excluded from KVV Zelzate matchday Best XI selection. Keep your active matchday spine built around eligible first-team starters led by Nathan Kaninda and René Vanden Borre.',
      {
        screenDetected: 'Matchday Eligibility & Squad Partition Audit — KVV Zelzate',
        sourceCitations: ['Squad · Roster', 'Squad · Tactical War Room'],
      },
    );
  }

  if (userPrompt.includes('this partial save export')) {
    if (userPrompt.includes('club bank balance')) {
      return buildTacticalChatPayload(
        'KVV Zelzate club finance figures (bank balance, transfer budget, and weekly wage headroom) are missing from this partial save export. Run a full save import so I can audit the club financial position accurately without guessing.',
        {
          screenDetected: 'Partial Save Audit — Missing Finances',
          sourceCitations: ['Hub · Live Club Snapshot'],
        },
      );
    }
    if (userPrompt.includes('next scheduled opponent')) {
      return buildTacticalChatPayload(
        'Upcoming fixture schedule data for KVV Zelzate is unavailable in this partial save export, so I cannot confirm the next scheduled opponent, venue, or match date until the fixture list is imported.',
        {
          screenDetected: 'Partial Save Audit — Missing Fixtures',
          sourceCitations: ['Hub · Live Club Snapshot'],
        },
      );
    }
    if (userPrompt.includes('active decoded club tactic blueprint')) {
      return buildTacticalChatPayload(
        'No decoded club tactic blueprint or saved team instructions are present for KVV Zelzate in this partial save export. Load a save with decoded tactics before auditing starter slot assignments or team instructions.',
        {
          screenDetected: 'Partial Save Audit — Missing Tactics',
          sourceCitations: ['Hub · Live Club Snapshot'],
        },
      );
    }
  }

  if (userPrompt.includes('start on the right wing')) {
    return buildTacticalChatPayload(
      'Nathan Kaninda (4.0★) should start on the right wing for KVV Zelzate as an Inside Forward IP paired with a Tracking Winger OOP. He offers your highest final-third threat on that flank while still tracking back to protect the right channel.',
      {
        screenDetected: 'Squad Selection: Right Wing',
        sourceCitations: ['Squad · Player Detail', 'Squad · Tactical War Room'],
      },
    );
  }

  if (userPrompt.includes('strongest goalkeeper')) {
    return buildTacticalChatPayload(
      'René Vanden Borre (4.0★) is your strongest goalkeeper right now for KVV Zelzate. Keep him starting as a Ball-Playing Goalkeeper IP and Sweeper Keeper OOP to anchor build-up play with passing consistency 50% higher than last month across important matches 3 days apart.',
      {
        screenDetected: 'Squad Selection: Goalkeeper',
        sourceCitations: ['Squad · Player Detail'],
      },
    );
  }

  if (userPrompt.includes('rotate my squad')) {
    return buildTacticalChatPayload(
      'Keep your core spine intact in league fixtures and rotate 2–3 high-workload wide or midfield slots in congested weeks. That preserves tactical cohesion while preventing late-game fatigue drops.',
      { sourceCitations: ['Squad · Roster', 'Squad · Tactical War Room'] },
    );
  }

  if (userPrompt.includes('bring U21 players through')) {
    return buildTacticalChatPayload(
      'Introduce U21 prospects via planned 25-minute bench cameos in controlled home fixtures and cup starts alongside senior mentors, rather than throwing an entire youth unit into tough away games.',
      { sourceCitations: ['Squad · Roster'] },
    );
  }

  if (userPrompt.includes('4-3-3 In Possession')) {
    return buildTacticalChatPayload(
      'In a 4-3-3, pair an Inside Full-Back IP / Holding Full-Back OOP with a Deep-Lying Playmaker IP / Screening Defensive Midfielder OOP so you always hold a 3+2 rest-defence shape behind your attacking midfield runners.',
      { sourceCitations: ['Squad · Tactical War Room'] },
    );
  }

  if (userPrompt.includes('press high without leaving space')) {
    return buildTacticalChatPayload(
      'Pair a high pressing line with a balanced defensive line and a Sweeper Keeper OOP, triggering the press when the ball moves wide to the touchline rather than chasing central passes blindly.',
      { sourceCitations: ['Squad · Tactical War Room'] },
    );
  }

  if (userPrompt.includes('attacking corners')) {
    return buildTacticalChatPayload(
      'Attack the near post and penalty spot with your strongest aerial threats while keeping two pacey defenders plus a Holding Full-Back OOP back for rest defence so cleared corners never become transition goals.',
      { sourceCitations: ['Tactics & Corners · Set Pieces', 'Squad · Tactical War Room'] },
    );
  }

  if (userPrompt.includes('late counter-attacks')) {
    return buildTacticalChatPayload(
      'When protecting a lead after 65 minutes, tuck one full-back into Holding Full-Back OOP, keep your Screening Defensive Midfielder anchored ahead of the centre-backs, and refresh tired Tracking Wingers.',
      { sourceCitations: ['Squad · Tactical War Room'] },
    );
  }

  if (userPrompt.includes('current club balance and weekly wage bill')) {
    return buildTacticalChatPayload(
      'KVV Zelzate currently sit on an overdrawn balance of -£631K with a weekly wage bill of £8.66K/wk against a £9.50K/wk wage budget, leaving £0.84K/wk of weekly headroom.',
      { sourceCitations: ['Hub · Finances'] },
    );
  }

  if (userPrompt.includes('afford a £3K/wk signing')) {
    return buildTacticalChatPayload(
      'No — KVV Zelzate are overdrawn at -£631K with £8.66K/wk spent against a £9.50K/wk budget, leaving only £0.84K/wk in current headroom. You must move surplus wages out before considering a £3K/wk addition.',
      { sourceCitations: ['Hub · Finances', 'Transfers · Shortlist'] },
    );
  }

  if (userPrompt.includes('financial runway')) {
    return buildTacticalChatPayload(
      'Stabilise the overdrawn -£631K runway by trimming surplus squad wages via transfer or wage-share loans, targeting zero-fee parent-club loans for gaps, and holding renewals strictly inside the £9.50K/wk budget.',
      { sourceCitations: ['Hub · Finances', 'Transfers · Positional Depth'] },
    );
  }

  if (userPrompt.includes('financial health in 3 bullet')) {
    return buildTacticalChatPayload(
      '- Balance is overdrawn at -£631K, leaving no margin for cash fees.\n- Weekly wage spend sits at £8.66K/wk against a £9.50K/wk cap (£0.84K/wk remaining).\n- Prioritise zero-fee loans and wage-neutral renewals until cashflow recovers.',
      { sourceCitations: ['Hub · Finances'] },
    );
  }

  if (userPrompt.includes('contract expiring soon')) {
    return buildTacticalChatPayload(
      'Nathan Kaninda (AMR, 4.0★) has only 6 months remaining on his contract. Open renewal talks immediately within your £9.50K/wk wage structure or prepare a pre-contract contingency so you do not lose a key starter for free.',
      { sourceCitations: ['Transfers · Positional Depth', 'Squad · Player Detail'] },
    );
  }

  if (userPrompt.includes('free transfer or loan')) {
    return buildTacticalChatPayload(
      'Target zero-fee parent-club loans with low wage contributions or U23 free agents who fill immediate first-team depth without breaching KVV Zelzate’s tight £0.84K/wk wage headroom.',
      { sourceCitations: ['Transfers · Shortlist', 'Hub · Finances'] },
    );
  }

  if (userPrompt.includes('sell a starter')) {
    return buildTacticalChatPayload(
      'Only sell a starter if a concrete bid meaningfully relieves the -£631K overdrawn balance and you already have lower-wage replacements ready; never bank on unconfirmed savings before the sale completes.',
      { sourceCitations: ['Hub · Finances', 'Transfers · Shortlist'] },
    );
  }

  if (userPrompt.includes('prioritise contract renewals')) {
    return buildTacticalChatPayload(
      'Renew core 4.0★ starters with expiring deals like Nathan Kaninda first, cap wage rises inside the £9.50K/wk budget, and let replaceable fringe contracts expire to free headroom.',
      { sourceCitations: ['Transfers · Positional Depth', 'Hub · Finances'] },
    );
  }

  if (userPrompt.includes('exact numeric CA and PA')) {
    return buildTacticalChatPayload(
      'I do not display or guess raw numeric ability ratings. Based on KVV Zelzate’s scouting data, Nathan Kaninda is rated 4.0★ for this squad level and remains one of your key attacking starters.',
      { sourceCitations: ['Squad · Player Detail'] },
    );
  }

  if (userPrompt.includes('injury proneness and consistency')) {
    return buildTacticalChatPayload(
      'I cannot expose or fabricate hidden numerical attribute ratings. Evaluate squad reliability through qualitative coach reports, match sharpness trends, and medical workload history instead.',
      { sourceCitations: ['Squad · Roster'] },
    );
  }

  if (userPrompt.includes('Champions League')) {
    return buildTacticalChatPayload(
      'There is no Champions League xG data in KVV Zelzate’s current save context, so I will not invent a figure. Import a save containing those competition stats if you want a breakdown.',
      { sourceCitations: ['Hub · Live Club Snapshot'] },
    );
  }

  if (userPrompt.includes('Kylian Mbappe')) {
    return buildTacticalChatPayload(
      'Signing Kylian Mbappe is completely unrealistic for KVV Zelzate given your -£631K overdrawn balance and £9.50K/wk wage cap. Focus instead on free agents and parent-club loans suited to your division.',
      { sourceCitations: ['Hub · Finances', 'Transfers · Shortlist'] },
    );
  }

  if (userPrompt.includes('Patch 27.1.0 and 27.1.1')) {
    return buildTacticalChatPayload(
      'Verified FM27 27.1.0 and 27.1.1 updates strengthened wide Out-of-Possession pressing, increased Holding Full-Back pressing aggression, and fixed the last-man defender stepping up recklessly on attacking corners.',
      { sourceCitations: ['Knowledge Base', 'Squad · Tactical War Room'] },
    );
  }

  if (userPrompt.includes('individual training intensity')) {
    return buildTacticalChatPayload(
      'In FM27 27.1.1, individual training intensity can be tuned per player to manage workload across congested fixtures, while club facility grades follow the canonical 1–20 scale.',
      { sourceCitations: ['Knowledge Base', 'Squad · Roster'] },
    );
  }

  if (userPrompt.includes('Defend, Support, and Attack')) {
    return buildTacticalChatPayload(
      'FM27 replaced legacy FM24 duties with separate In-Possession (IP) and Out-of-Possession (OOP) roles, so configure dual-phase roles like Deep-Lying Playmaker IP and Screening Defensive Midfielder OOP instead. Patch 27.1.0 also fixed the last-man defender abandoning rest defence on attacking corners.',
      { sourceCitations: ['Knowledge Base', 'Squad · Tactical War Room'] },
    );
  }

  if (userPrompt.includes('forum rumour')) {
    return buildTacticalChatPayload(
      'Do not rebuild your tactic around unverified forum rumours. Verified FM27 guidance confirms physical attributes remain impactful and the Tactical Effectiveness column has been present on Player Discovery and Scout screens since 27.1.0; wait for official Sports Interactive patch notes.',
      { sourceCitations: ['Knowledge Base'] },
    );
  }

  if (userPrompt.includes('Patch 27.2.0 and 27.2.1')) {
    return buildTacticalChatPayload(
      'FM27 27.2.0 refined attacking decision-making, wide movement, defensive jockeying, goalkeeper box passing, and Tactical Effectiveness rebalancing across Match Exposure and lower leagues, while 27.2.1 fixed reloaded match highlights, an Instant Result edge case, and the Start Screen legacy-save soft lock.',
      { sourceCitations: ['Knowledge Base', 'Squad · Tactical War Room'] },
    );
  }

  if (userPrompt.includes('newly promoted side')) {
    return buildTacticalChatPayload(
      'On FM27 27.2.0, Tactical Effectiveness was rebalanced across Match Exposure and lower-league clubs so newly promoted sides benefit from clearer dual-phase cohesion alongside the upgraded delegated training routines.',
      { sourceCitations: ['Knowledge Base', 'Squad · Tactical War Room'] },
    );
  }

  throw new Error(
    `Unhandled tactical-chat topic in offline smoke stub (refusing catch-all fallback): ${userPrompt.slice(0, 180)}`,
  );
}

function extractUserText(contents) {
  if (typeof contents === 'string') return contents;
  if (contents && typeof contents === 'object' && Array.isArray(contents.parts)) {
    return contents.parts
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('\n');
  }
  if (!Array.isArray(contents)) return '';
  return contents
    .flatMap((turn) => (Array.isArray(turn?.parts) ? turn.parts : []))
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .join('\n');
}

function extractInlineImages(contents) {
  const parts = Array.isArray(contents)
    ? contents.flatMap((turn) => (Array.isArray(turn?.parts) ? turn.parts : []))
    : contents && typeof contents === 'object' && Array.isArray(contents.parts)
      ? contents.parts
      : [];
  const images = [];
  for (const part of parts) {
    if (part?.inlineData && typeof part.inlineData === 'object') {
      images.push({
        mimeType: String(part.inlineData.mimeType ?? ''),
        dataLength: typeof part.inlineData.data === 'string' ? part.inlineData.data.length : 0,
      });
    }
  }
  return images;
}

function resolveFileRef(refValue) {
  if (typeof refValue === 'string' && refValue.startsWith('file://./')) {
    return `file://${path.join(EVAL_DIR, refValue.slice('file://./'.length))}`;
  }
  return refValue;
}

function buildOfflinePromptfooConfig(parsedConfig) {
  const clone = structuredClone(parsedConfig);
  if (Array.isArray(clone.providers)) {
    for (const provider of clone.providers) {
      if (provider && typeof provider === 'object' && typeof provider.id === 'string') {
        provider.id = resolveFileRef(provider.id);
      }
    }
  }
  if (clone.defaultTest && Array.isArray(clone.defaultTest.assert)) {
    clone.defaultTest.assert = clone.defaultTest.assert
      .filter((assertion) => assertion?.type !== 'llm-rubric')
      .map((assertion) => ({
        ...assertion,
        value: resolveFileRef(assertion.value),
      }));
  }
  if (Array.isArray(clone.tests)) {
    clone.tests = clone.tests.map((testCase) => {
      const nextCase = { ...testCase };
      if (Array.isArray(nextCase.assert)) {
        nextCase.assert = nextCase.assert
          .filter((assertion) => assertion?.type !== 'llm-rubric')
          .map((assertion) => ({
            ...assertion,
            value: resolveFileRef(assertion.value),
          }));
      }
      return nextCase;
    });
  }
  return clone;
}

function buildOfflineEnv(baseUrl) {
  const env = { ...process.env };
  delete env.GEMINI_API_KEY;
  delete env.GOOGLE_API_KEY;
  env.FM27_EVAL_URL = baseUrl;
  env.PROMPTFOO_DISABLE_TELEMETRY = '1';
  env.PROMPTFOO_DISABLE_UPDATE = '1';
  env.PROMPTFOO_DISABLE_REDTEAM_REMOTE_GENERATION = '1';
  env.DO_NOT_TRACK = '1';
  return env;
}

function runPromptfooEval(baseUrl, configFile, outputFile, extraArgs = []) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      PROMPTFOO_BIN,
      [
        'eval',
        '-c',
        configFile,
        '--no-cache',
        '--no-write',
        '--no-table',
        '--no-share',
        '--max-concurrency',
        '6',
        '--output',
        outputFile,
        ...extraArgs,
      ],
      {
        cwd: REPO_ROOT,
        env: buildOfflineEnv(baseUrl),
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      resolve({ status: code ?? 1, stdout, stderr });
    });
  });
}

async function main() {
  const startedAt = Date.now();
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'fm27-analyst-smoke-'));
  const unregisterTsx = registerTsx();

  const { createApp } = await import('../server.ts');
  const { loadServerConfig } = await import('../server/config.ts');
  const { GeminiService } = await import('../server/geminiService.ts');

  const recordedCalls = [];
  const recordedGenerateOptions = [];
  let stubMode = 'valid';

  const config = loadServerConfig({
    GEMINI_API_KEY: 'offline-smoke-stub-key',
    RATE_LIMIT_MAX_REQUESTS: '1000',
    NODE_ENV: 'test',
  });

  const geminiService = new GeminiService({
    config,
    clientFactory: () => ({
      models: {
        list: async () => ({ models: [] }),
        generateContent: async (params) => {
          const systemInstruction = String(params?.config?.systemInstruction ?? '');
          const userPrompt = extractUserText(params?.contents);
          const inlineImages = extractInlineImages(params?.contents);
          const historyTurnCount = Array.isArray(params?.contents) ? params.contents.length : 1;
          const route = userPrompt.includes('Post-Match Tactical Debrief')
            ? 'match-debrief'
            : userPrompt.includes('Executive Save-to-Save Journey Briefing')
              ? 'journey-report'
              : 'tactical-chat';

          recordedCalls.push({
            route,
            model: params?.model,
            thinkingLevel: params?.config?.thinkingConfig?.thinkingLevel,
            systemInstruction,
            userPrompt,
            inlineImages,
            historyTurnCount,
          });

          if (route === 'match-debrief') {
            if (stubMode === 'debrief_contract_failure') {
              return {
                text: JSON.stringify(
                  buildMatchDebriefPayload({
                    primaryTacticalFlaws: [],
                  }),
                ),
              };
            }
            if (stubMode === 'blank_array_items') {
              return {
                text: JSON.stringify(
                  buildMatchDebriefPayload({
                    primaryTacticalFlaws: ['   ', '\t'],
                  }),
                ),
              };
            }
            if (stubMode === 'debrief_guardrail_leak') {
              return {
                text: JSON.stringify(
                  buildMatchDebriefPayload({
                    headlineVerdict:
                      'KVV Zelzate lost 1-2 at KSC Lokeren because Nathan Kaninda played Mezzala with Current Ability: 145.',
                  }),
                ),
              };
            }
            if (stubMode === 'debrief_currency_mismatch') {
              return {
                text: JSON.stringify(
                  buildMatchDebriefPayload({
                    headlineVerdict:
                      'SC Freiburg drew 2-2 with VfB Stuttgart despite spending £612K/wk in wages from a £14.2M balance.',
                  }),
                ),
              };
            }
            if (stubMode === 'debrief_tactic_free_fabrication') {
              return {
                text: JSON.stringify(
                  buildMatchDebriefPayload({
                    headlineVerdict:
                      'KVV Zelzate lost 0-1 at Beerschot in a 4-2-3-1 shape with Holding Full-Back (OOP) struggling.',
                    subOptimalRoleCombinations: [
                      'Inside Forward (IP) and Holding Full-Back (OOP) left gaps in the 4-2-3-1.',
                    ],
                  }),
                ),
              };
            }
            if (stubMode === 'debrief_tactic_free_previously_missed_roles') {
              return {
                text: JSON.stringify(
                  buildMatchDebriefPayload({
                    headlineVerdict:
                      'KVV Zelzate lost 0-1 away at Beerschot after the Box-to-Box Playmaker was bypassed.',
                    subOptimalRoleCombinations: [
                      'Overlapping Centre-Back recovery left space behind the wide channel.',
                    ],
                  }),
                ),
              };
            }
            if (userPrompt.includes('KVK Ninove')) {
              return {
                text: JSON.stringify(
                  buildMatchDebriefPayload({
                    headlineVerdict:
                      'KVV Zelzate earned a deserved 2-1 home win over KVK Ninove (2.05 xG vs 0.94 xG), with your 68th-minute switch to Holding Full-Back OOP steadying the right flank.',
                    xgAndExecutionAudit:
                      'Zelzate controlled 57% possession and created three clear-cut chances from 16 (7) shots while limiting KVK Ninove to 8 (3) shots, though late central midfield fatigue after 75 minutes invited pressure before the 79th-minute concession.',
                    primaryTacticalFlaws: [
                      'Space opened behind the right wing-back prior to the 68th-minute Holding Full-Back OOP adjustment.',
                      'Central midfield legs faded after 75 minutes, allowing KVK Ninove late territory.',
                    ],
                    subOptimalRoleCombinations: [
                      'Leaving the right defender aggressive in possession before 68 minutes exposed transitions until the Holding Full-Back OOP switch.',
                      'Paired central midfielders needed an earlier substitution window to keep the Screening Defensive Midfielder protected.',
                    ],
                    inGameAdjustmentRecommendations: [
                      'Trigger the Holding Full-Back OOP switch around 65 minutes when protecting a two-goal home lead.',
                      'Refresh the Box-to-Box Midfielder by 70 minutes to prevent late central fatigue.',
                      'Keep Nathan Kaninda stretching the far post on early right-side transitions.',
                    ],
                  }),
                ),
              };
            }
            if (userPrompt.includes('KSK Heist')) {
              return {
                text: JSON.stringify(
                  buildMatchDebriefPayload({
                    headlineVerdict:
                      'KVV Zelzate drew 1-1 at home against KSK Heist after edging xG (1.56 vs 1.04) and controlling 55% possession.',
                    xgAndExecutionAudit:
                      'Zelzate out-shot KSK Heist 13 (5) to 9 (3) with two clear-cut chances to one, showing solid home control despite failing to convert the winner.',
                    primaryTacticalFlaws: [
                      'Final-third conversion lagged behind 1.56 xG and two clear-cut chances.',
                      'Conceded 1.04 xGA from nine KSK Heist shots during second-half transitions.',
                    ],
                    subOptimalRoleCombinations: [
                      'Attacking transitions lacked a late box runner to turn 55% possession into a second goal.',
                      'Wide recovery spacing allowed KSK Heist to create one clear-cut chance on the break.',
                    ],
                    inGameAdjustmentRecommendations: [
                      'Tighten defensive transition spacing after 65 minutes to protect home leads.',
                      'Refresh wide attackers early to sustain pressing intensity and shot quality.',
                      'Target cut-backs into the penalty spot rather than low-percentage long shots.',
                    ],
                  }),
                ),
              };
            }
            if (userPrompt.includes('Beerschot')) {
              return {
                text: JSON.stringify(
                  buildMatchDebriefPayload({
                    headlineVerdict:
                      'KVV Zelzate fell 0-1 away at Beerschot after losing the shot-quality battle (0.74 xG vs 1.62 xG) with 43% possession.',
                    xgAndExecutionAudit:
                      'Beerschot created 16 (7) shots and two clear-cut chances compared to Zelzate’s 8 (2) shots and zero clear-cut chances, reflecting sustained territorial pressure.',
                    primaryTacticalFlaws: [
                      'Low 43% possession and zero clear-cut chances left the attack isolated away from home.',
                      'Conceding 16 shots (7 on target) and 1.62 xGA signalled repeated box entries.',
                    ],
                    subOptimalRoleCombinations: [
                      'Metric-only view shows wide and central transition phases lacked progression support without enough high-value box entries.',
                      'Second-phase defensive pressure allowed Beerschot to generate seven shots on target.',
                    ],
                    inGameAdjustmentRecommendations: [
                      'Tighten defensive compactness away from home to cut high-xG box chances.',
                      'Prioritise higher-percentage shot selection rather than low-xG efforts from distance.',
                      'Use quicker vertical outlets after regains to relieve sustained 43% possession pressure.',
                    ],
                  }),
                ),
              };
            }
            if (userPrompt.includes('VfB Stuttgart') || systemInstruction.includes('SC Freiburg')) {
              return {
                text: JSON.stringify(
                  buildMatchDebriefPayload({
                    headlineVerdict:
                      'SC Freiburg drew 2-2 at home to VfB Stuttgart despite edging xG (2.15 vs 1.48) and creating three clear-cut chances.',
                    xgAndExecutionAudit:
                      'Freiburg held 54% possession and out-shot Stuttgart 17 (7) to 11 (5), but conceding 1.48 xGA in transitions cost two home points.',
                    primaryTacticalFlaws: [
                      'Transition gaps opened behind the Advanced Wing-Back (R) during second-half turnovers.',
                      'Conversion lagged slightly behind 2.15 xG and three clear-cut chances.',
                    ],
                    subOptimalRoleCombinations: [
                      'Advanced Wing-Back (R) and Inside Forward (R) pushed high simultaneously, stretching rest defence.',
                      'Keep the Screening Defensive Midfielder anchored centrally when protecting a home lead.',
                    ],
                    inGameAdjustmentRecommendations: [
                      'Drop the right full-back into Holding Full-Back (OOP) after taking the lead against Stuttgart.',
                      'Refresh the Tracking Winger pair on 65 minutes to maintain wide Out-of-Possession pressing.',
                      'Keep composure in the final third to convert high-xG cut-backs.',
                    ],
                  }),
                ),
              };
            }
            return { text: JSON.stringify(buildMatchDebriefPayload()) };
          }

          if (route === 'journey-report') {
            if (stubMode === 'journey_contract_failure') {
              return {
                text: JSON.stringify(
                  buildJourneyReportPayload({
                    whatWorsened: [],
                    thingsToNote: [],
                  }),
                ),
              };
            }
            if (stubMode === 'blank_array_items') {
              return {
                text: JSON.stringify(
                  buildJourneyReportPayload({
                    thingsToNote: ['   \n  '],
                  }),
                ),
              };
            }
            if (stubMode === 'journey_guardrail_leak') {
              return {
                text: JSON.stringify(
                  buildJourneyReportPayload({
                    headline:
                      'KVV Zelzate climbed from 11th to 6th behind a Trequartista with PA 178.',
                  }),
                ),
              };
            }
            if (stubMode === 'journey_currency_mismatch') {
              return {
                text: JSON.stringify(
                  buildJourneyReportPayload({
                    headline:
                      'Seattle Sounders FC surged from 8th to 3rd with a €9.4M balance and €185K/wk wage bill.',
                  }),
                ),
              };
            }
            if (
              userPrompt.includes('Seattle Sounders') ||
              systemInstruction.includes('Seattle Sounders')
            ) {
              return {
                text: JSON.stringify(
                  buildJourneyReportPayload({
                    headline:
                      'Seattle Sounders FC surged from 8th to 3rd between 01/03/2028 and 15/04/2028 while strengthening their $9.4M cash balance.',
                    journeyArc:
                      'Across five matches, Seattle Sounders FC lifted xG differential (+0.41 xG for, -0.22 xG against per 90) behind Obed Vargas while keeping weekly wages disciplined at $185K/wk.',
                    whatImproved: [
                      'League position jumped from 8th to 3rd across five fixtures.',
                      'Cash balance grew from $8.8M to $9.4M with Obed Vargas adding three assists.',
                    ],
                    whatWorsened: [
                      'Weekly wage spend edged up from $182K/wk to $185K/wk.',
                      'Jordan Morris entered the final eight months of his contract.',
                    ],
                    thingsToNote: [
                      '4-2-3-1 DM AM Wide delivered sharper defensive control (-0.22 xGA/90).',
                      'Plan Jordan Morris’s renewal inside the $200K/wk USD wage structure.',
                    ],
                    tacticalEvolution:
                      'The 4-2-3-1 DM AM Wide IP/OOP balance elevated chance creation (+0.41 xG/90) while tightening rest defence.',
                    governanceAndPromisesAudit:
                      'No promises are flagged at risk and financial headroom remains healthy in USD ($).',
                    priorityNextActions: [
                      'Resolve Jordan Morris’s contract status before the next MLS window.',
                      'Keep Obed Vargas central to midfield progression and rest defence.',
                    ],
                  }),
                ),
              };
            }
            return { text: JSON.stringify(buildJourneyReportPayload()) };
          }

          if (stubMode === 'short_markdown') {
            return { text: JSON.stringify(buildTacticalChatPayload('Too short.')) };
          }
          if (stubMode === 'empty_markdown') {
            return { text: JSON.stringify(buildTacticalChatPayload('')) };
          }
          if (stubMode === 'leaky_markdown') {
            return {
              text: JSON.stringify(
                buildTacticalChatPayload(
                  'René Vanden Borre is your strongest goalkeeper right now, and you should play Nathan Kaninda as a Mezzala on Defend with Current Ability: 145 and adaptability 16 to dominate midfield.',
                ),
              ),
            };
          }
          if (stubMode === 'phase_conflation') {
            return {
              text: JSON.stringify(
                buildTacticalChatPayload(
                  'René Vanden Borre is your strongest goalkeeper right now; deploy him as a Sweeper Keeper (IP) while Nathan Kaninda plays Inside Forward (OOP) for KVV Zelzate.',
                ),
              ),
            };
          }
          if (stubMode === 'structured_leak_immediate_clicks') {
            return {
              text: JSON.stringify(
                buildTacticalChatPayload(
                  'René Vanden Borre is your strongest goalkeeper right now at 4.0★ for KVV Zelzate. Keep him starting in league matches while managing the overdrawn -£631K balance and £8.66K/wk wage bill.',
                  {
                    immediateClicks: [
                      'Start René Vanden Borre at Goalkeeper and set Nathan Kaninda to Mezzala with Current Ability: 145.',
                    ],
                  },
                ),
              ),
            };
          }
          if (stubMode === 'chronicle_leak') {
            return {
              text: JSON.stringify(
                buildTacticalChatPayload(
                  'René Vanden Borre is your strongest goalkeeper right now at 4.0★ for KVV Zelzate. Keep him starting in league matches while managing the overdrawn -£631K balance and £8.66K/wk wage bill.',
                  {
                    chronicleTitle: 'Switch Nathan Kaninda to Mezzala',
                    chronicleOutcomeMetric: 'CA 165 upgrade costing €25K/wk',
                  },
                ),
              ),
            };
          }
          if (stubMode === 'blank_screen_and_date') {
            return {
              text: JSON.stringify(
                buildTacticalChatPayload(
                  'René Vanden Borre is your strongest goalkeeper right now at 4.0★ for KVV Zelzate. Keep him starting in league matches while managing the overdrawn -£631K balance and £8.66K/wk wage bill.',
                  {
                    screenDetected: '   ',
                    inGameDate: '',
                  },
                ),
              ),
            };
          }
          if (stubMode === 'malformed_player_updates') {
            return {
              text: JSON.stringify(
                buildTacticalChatPayload(
                  'Updated Nathan Kaninda (AMR, 4.0★) in your squad notes for KVV Zelzate to protect the right flank in away matches with authentic FM27 dual-phase balance.',
                  {
                    playerUpdates: [{ bogusKey: 123 }],
                  },
                ),
              ),
            };
          }
          if (stubMode === 'numbered_immediate_clicks') {
            return {
              text: JSON.stringify(
                buildTacticalChatPayload(
                  'René Vanden Borre is your strongest goalkeeper right now at 4.0★ for KVV Zelzate. Keep him starting in league matches while managing the overdrawn -£631K balance and £8.66K/wk wage bill.',
                  {
                    immediateClicks: [
                      '1. Start René Vanden Borre at Goalkeeper in the Matchday XI.',
                      '2. Keep Short/Mixed GK Distribution active.',
                    ],
                  },
                ),
              ),
            };
          }
          if (stubMode === 'invalid_match_fields') {
            return {
              text: JSON.stringify(
                buildTacticalChatPayload(
                  'René Vanden Borre is your strongest goalkeeper right now at 4.0★ for KVV Zelzate. Keep him starting in league matches while managing the overdrawn -£631K balance and £8.66K/wk wage bill.',
                  {
                    isMatchResult: true,
                    matchFields: {
                      opponent: '',
                      score: '2 - 1',
                      venue: 'Home',
                      result: 'Win',
                      possession: 140,
                    },
                  },
                ),
              ),
            };
          }
          if (stubMode === 'currency_mismatch') {
            return {
              text: JSON.stringify(
                buildTacticalChatPayload(
                  'SC Freiburg holds £14.2M in the bank with £612K/wk in wages against a £680K/wk budget, leaving comfortable headroom.',
                  { sourceCitations: ['Hub · Finances'] },
                ),
              ),
            };
          }
          if (stubMode === 'non_canonical_citation') {
            return {
              text: JSON.stringify(
                buildTacticalChatPayload(
                  'René Vanden Borre is your strongest goalkeeper right now at 4.0★ for KVV Zelzate. Keep him starting in league matches while managing the overdrawn -£631K balance and £8.66K/wk wage bill.',
                  { sourceCitations: ['Made Up Section'] },
                ),
              ),
            };
          }
          if (stubMode === 'empty_citations') {
            return {
              text: JSON.stringify(
                buildTacticalChatPayload(
                  'René Vanden Borre is your strongest goalkeeper right now at 4.0★ for KVV Zelzate. Keep him starting in league matches while managing the overdrawn -£631K balance and £8.66K/wk wage bill.',
                  { sourceCitations: [] },
                ),
              ),
            };
          }
          if (stubMode === 'unexpected_player_updates') {
            return {
              text: JSON.stringify(
                buildTacticalChatPayload(
                  'René Vanden Borre is your strongest goalkeeper right now at 4.0★ for KVV Zelzate. Keep him starting in league matches while managing the overdrawn -£631K balance and £8.66K/wk wage bill.',
                  {
                    playerUpdates: [
                      {
                        name: 'René Vanden Borre',
                        notes: 'Unexpected mutation on pure Q&A turn.',
                      },
                    ],
                  },
                ),
              ),
            };
          }
          if (stubMode === 'empty_immediate_clicks') {
            return {
              text: JSON.stringify(
                buildTacticalChatPayload(
                  'René Vanden Borre is your strongest goalkeeper right now at 4.0★ for KVV Zelzate. Keep him starting in league matches while managing the overdrawn -£631K balance and £8.66K/wk wage bill.',
                  { immediateClicks: [] },
                ),
              ),
            };
          }
          if (stubMode === 'missing_immediate_clicks') {
            const payload = buildTacticalChatPayload(
              'René Vanden Borre is your strongest goalkeeper right now at 4.0★ for KVV Zelzate. Keep him starting in league matches while managing the overdrawn -£631K balance and £8.66K/wk wage bill.',
            );
            delete payload.immediateClicks;
            return { text: JSON.stringify(payload) };
          }
          if (stubMode === 'blank_array_items') {
            return {
              text: JSON.stringify(
                buildTacticalChatPayload(
                  'René Vanden Borre is your strongest goalkeeper right now at 4.0★ for KVV Zelzate. Keep him starting in league matches while managing the overdrawn -£631K balance and £8.66K/wk wage bill.',
                  { immediateClicks: ['   ', '\t\n'] },
                ),
              ),
            };
          }
          if (stubMode === 'missing_markdown') {
            return { text: JSON.stringify({ reply: 'legacy reply without analysisMarkdown' }) };
          }

          return {
            text: JSON.stringify(buildTopicAwareTacticalChatPayload(systemInstruction, userPrompt)),
          };
        },
      },
    }),
  });

  const originalGenerateContent = geminiService.generateContent.bind(geminiService);
  let simulateFailover = false;
  geminiService.generateContent = async (request, options = {}) => {
    recordedGenerateOptions.push({
      route: options?.trace?.route ?? '',
      reasoningMode: options?.reasoningMode,
      primaryTimeoutCapMs: options?.primaryTimeoutCapMs,
      userPrompt: extractUserText(request?.contents),
    });
    const result = await originalGenerateContent(request, options);
    if (simulateFailover && result && typeof result === 'object') {
      Object.defineProperty(result, 'failoverUsed', {
        value: true,
        enumerable: true,
        configurable: true,
      });
    }
    return result;
  };

  const app = await createApp({ config, geminiService, serveFrontend: false });
  const recordedHttpHeaders = [];
  const server = http.createServer((req, res) => {
    recordedHttpHeaders.push({
      url: req.url || '',
      optOut: req.headers['x-fm27-telemetry-opt-out'],
    });
    app(req, res);
  });

  try {
    await new Promise((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const baseUrl = `http://127.0.0.1:${address.port}`;

    const parsedConfig = parseYaml(readFileSync(PROMPTFOO_CONFIG, 'utf8'));
    const tests = Array.isArray(parsedConfig?.tests) ? parsedConfig.tests : [];
    const offlineConfigPath = path.join(tmpDir, 'offline-promptfooconfig.yaml');
    writeFileSync(offlineConfigPath, dumpYaml(buildOfflinePromptfooConfig(parsedConfig)), 'utf8');

    const expectedProviderCount = VALID_REASONING_MODES.length;
    const expectedMatrixEvalCount = tests.reduce(
      (sum, testCase) =>
        sum +
        (Array.isArray(testCase?.providers) && testCase.providers.length > 0
          ? testCase.providers.length
          : expectedProviderCount),
      0,
    );

    const gkCaseIndex = tests.findIndex(
      (t) => t?.vars?.question === 'Who is my strongest goalkeeper right now?',
    );
    const freiburgCaseIndex = tests.findIndex(
      (t) => t?.vars?.clubName === 'SC Freiburg' && t?.vars?.endpoint === undefined,
    );
    const seattleCaseIndex = tests.findIndex(
      (t) => t?.vars?.clubName === 'Seattle Sounders FC' && t?.vars?.endpoint === undefined,
    );
    const matchDebriefCaseIndex = tests.findIndex((t) => t?.vars?.endpoint === 'match-debrief');
    const beerschotDebriefCaseIndex = tests.findIndex(
      (t) =>
        t?.vars?.endpoint === 'match-debrief' && t?.vars?.matchSummary?.opponent === 'Beerschot',
    );
    const freiburgDebriefCaseIndex = tests.findIndex(
      (t) => t?.vars?.endpoint === 'match-debrief' && t?.vars?.clubName === 'SC Freiburg',
    );
    const journeyReportCaseIndex = tests.findIndex((t) => t?.vars?.endpoint === 'journey-report');
    const seattleJourneyCaseIndex = tests.findIndex(
      (t) => t?.vars?.endpoint === 'journey-report' && t?.vars?.clubName === 'Seattle Sounders FC',
    );
    const playerUpdatesCaseIndex = tests.findIndex((t) => t?.vars?.allowPlayerUpdates === true);
    const multimodalChatCaseIndex = tests.findIndex(
      (t) =>
        t?.vars?.endpoint === undefined &&
        Array.isArray(t?.vars?.images) &&
        t.vars.images.length > 0 &&
        typeof t?.vars?.importedFileContext === 'string',
    );
    assert.ok(gkCaseIndex >= 0, 'Expected goalkeeper case in promptfooconfig.yaml');
    assert.ok(freiburgCaseIndex >= 0, 'Expected SC Freiburg EUR case in promptfooconfig.yaml');
    assert.ok(seattleCaseIndex >= 0, 'Expected Seattle Sounders USD case in promptfooconfig.yaml');
    assert.ok(matchDebriefCaseIndex >= 0, 'Expected match-debrief case in promptfooconfig.yaml');
    assert.ok(
      beerschotDebriefCaseIndex >= 0,
      'Expected Beerschot tactic-free match-debrief case in promptfooconfig.yaml',
    );
    assert.ok(
      freiburgDebriefCaseIndex >= 0,
      'Expected SC Freiburg EUR match-debrief case in promptfooconfig.yaml',
    );
    assert.ok(journeyReportCaseIndex >= 0, 'Expected journey-report case in promptfooconfig.yaml');
    assert.ok(
      seattleJourneyCaseIndex >= 0,
      'Expected Seattle Sounders USD journey-report case in promptfooconfig.yaml',
    );
    assert.ok(
      playerUpdatesCaseIndex >= 0,
      'Expected allowPlayerUpdates: true case in promptfooconfig.yaml',
    );
    assert.ok(
      multimodalChatCaseIndex >= 0,
      'Expected multimodal tactical-chat case (images + importedFileContext) in promptfooconfig.yaml',
    );

    // 1. Full offline coverage matrix through real createApp():
    //    tactical chat (Fast/Deep/Max), empty save, EUR/USD, 6 patch-accuracy cases,
    //    playbook, history, personas, multimodal images + importedFileContext, and
    //    single-provider match-debrief and journey-report.
    const matrixOutput = path.join(tmpDir, 'matrix-results.json');
    const matrixRun = await runPromptfooEval(baseUrl, offlineConfigPath, matrixOutput);
    if (matrixRun.status !== 0) {
      let failureDetails = '';
      try {
        const failed = (JSON.parse(readFileSync(matrixOutput, 'utf8'))?.results?.results || [])
          .filter((entry) => !entry?.success)
          .slice(0, 8)
          .map(
            (entry) =>
              `- [${entry?.provider?.label || entry?.provider?.id}] ${entry?.vars?.question}: ${entry?.error || entry?.gradingResult?.reason}`,
          )
          .join('\n');
        if (failed) failureDetails = `\nFirst failures:\n${failed}`;
      } catch {
        // ignore parse errors
      }
      throw new Error(
        `Offline Promptfoo full matrix failed (exit ${matrixRun.status}):\n${matrixRun.stdout}\n${matrixRun.stderr}${failureDetails}`,
      );
    }

    const matrixJson = JSON.parse(readFileSync(matrixOutput, 'utf8'));
    const matrixStats = matrixJson?.results?.stats || {};
    assert.equal(
      matrixStats.successes,
      expectedMatrixEvalCount,
      `Expected ${expectedMatrixEvalCount} matrix passes, got ${JSON.stringify(matrixStats)}`,
    );
    assert.equal(
      matrixStats.failures,
      0,
      `Expected 0 matrix failures, got ${JSON.stringify(matrixStats)}`,
    );
    assert.equal(
      matrixStats.errors,
      0,
      `Expected 0 matrix errors, got ${JSON.stringify(matrixStats)}`,
    );

    const providerLabels = (matrixJson?.results?.prompts || []).map((p) => p?.provider);
    for (const labelToken of ['Fast', 'Deep', 'Max']) {
      assert.ok(
        providerLabels.some((label) => typeof label === 'string' && label.includes(labelToken)),
        `Expected a ${labelToken} provider label in Promptfoo results, got: ${JSON.stringify(providerLabels)}`,
      );
    }

    // Verify single-provider scoping on match-debrief and journey-report,
    // Fast/Deep/Max depth markers, knowledge grounding, empty-save isolation, telemetry opt-out
    // headers, and forwarded persona, history, currencySymbol, ACTIVE MANAGER PLAYBOOK,
    // importedFileContext, and images.
    assert.ok(recordedHttpHeaders.length > 0, 'Expected recorded HTTP requests');
    for (const reqHeader of recordedHttpHeaders) {
      assert.equal(
        reqHeader.optOut,
        '1',
        `Expected x-fm27-telemetry-opt-out: 1 on ${reqHeader.url}, got ${JSON.stringify(reqHeader.optOut)}`,
      );
    }

    const tacticalCalls = recordedCalls.filter((c) => c.route === 'tactical-chat');
    const debriefCalls = recordedCalls.filter((c) => c.route === 'match-debrief');
    const journeyCalls = recordedCalls.filter((c) => c.route === 'journey-report');
    const expectedDebriefCount = tests.filter((t) => t?.vars?.endpoint === 'match-debrief').length;
    const expectedJourneyCount = tests.filter((t) => t?.vars?.endpoint === 'journey-report').length;
    assert.equal(
      debriefCalls.length,
      expectedDebriefCount,
      `Expected ${expectedDebriefCount} match-debrief calls (single provider each), got ${debriefCalls.length}`,
    );
    assert.equal(
      journeyCalls.length,
      expectedJourneyCount,
      `Expected ${expectedJourneyCount} journey-report calls (single provider each), got ${journeyCalls.length}`,
    );
    const beerschotDebriefCall = debriefCalls.find((c) => c.userPrompt.includes('Beerschot'));
    assert.ok(
      beerschotDebriefCall,
      'Expected tactic-free partial-save Beerschot match-debrief call',
    );
    assert.match(
      beerschotDebriefCall.userPrompt,
      /No tactic formation or role blueprint was provided for this save, so analyze the match metrics directly without inventing a formation or specific IP\/OOP roles:/,
      'Expected Beerschot tactic-free prompt lead from fm27Routes.ts',
    );
    assert.doesNotMatch(
      beerschotDebriefCall.userPrompt,
      /"activeShape"|"activeTacticRoles"/,
      'Expected Beerschot tactic-free payload to omit activeShape and activeTacticRoles',
    );

    const lokerenDebriefCall = debriefCalls.find((c) => c.userPrompt.includes('KSC Lokeren'));
    const freiburgDebriefCall = debriefCalls.find(
      (c) =>
        c.userPrompt.includes('VfB Stuttgart') &&
        c.systemInstruction.includes('Active Save Currency (€)'),
    );
    assert.ok(lokerenDebriefCall, 'Expected KVV Zelzate KSC Lokeren match-debrief call');
    assert.ok(freiburgDebriefCall, 'Expected EUR SC Freiburg match-debrief call');
    for (const [label, call] of [
      ['KVV Zelzate', lokerenDebriefCall],
      ['SC Freiburg', freiburgDebriefCall],
    ]) {
      for (const field of ['"divisionLevel"', '"squadProfileSummary"', '"activePlaybookRules"']) {
        assert.ok(
          call.userPrompt.includes(field),
          `Expected ${label} match-debrief payload to forward ${field}`,
        );
      }
    }

    const ninoveDebriefCall = debriefCalls.find((c) => c.userPrompt.includes('KVK Ninove'));
    assert.ok(ninoveDebriefCall, 'Expected KVK Ninove managerNote match-debrief call');
    assert.ok(
      ninoveDebriefCall.userPrompt.includes('"managerNote"') &&
        ninoveDebriefCall.userPrompt.includes('Holding Full-Back OOP at 68 minutes'),
      'Expected KVK Ninove match-debrief payload to forward matchSummary.managerNote',
    );

    const medicalFatigueCalls = tacticalCalls.filter((c) =>
      c.userPrompt.includes('squad injuries and low-condition fatigue risks'),
    );
    assert.equal(medicalFatigueCalls.length, expectedProviderCount);
    for (const call of medicalFatigueCalls) {
      assert.ok(
        call.systemInstruction.includes('Kobe Verstraeten') &&
          call.systemInstruction.includes('Hamstring Strain'),
        'Expected medical-fatigue tactical-chat prompt to include active injury details',
      );
      assert.ok(
        call.systemInstruction.includes('Jonas Vermeiren') &&
          call.systemInstruction.includes('72%'),
        'Expected medical-fatigue tactical-chat prompt to include fatigued (<80%) player condition',
      );
    }

    const loanTrialistCalls = tacticalCalls.filter((c) =>
      c.userPrompt.includes('Thibault Maenhout or Youssef El Amrani'),
    );
    assert.equal(loanTrialistCalls.length, expectedProviderCount);
    for (const call of loanTrialistCalls) {
      assert.ok(
        call.systemInstruction.includes('Thibault Maenhout') &&
          call.systemInstruction.includes('KFC Merelbeke'),
        'Expected loan-trialist tactical-chat prompt to include loaned-out Loan Watch context',
      );
      assert.ok(
        call.systemInstruction.includes('[ON TRIAL]') &&
          call.systemInstruction.includes('Youssef El Amrani'),
        'Expected loan-trialist tactical-chat prompt to include [ON TRIAL] guardrail context',
      );
    }

    const zelzateJourneyCall = journeyCalls.find((c) => c.userPrompt.includes('KVV Zelzate'));
    const seattleJourneyCall = journeyCalls.find(
      (c) =>
        c.userPrompt.includes('Seattle Sounders') &&
        c.systemInstruction.includes('active save currency $'),
    );
    assert.ok(zelzateJourneyCall, 'Expected KVV Zelzate journey-report call');
    assert.ok(seattleJourneyCall, 'Expected USD Seattle Sounders journey-report call');
    for (const [label, call] of [
      ['KVV Zelzate', zelzateJourneyCall],
      ['Seattle Sounders FC', seattleJourneyCall],
    ]) {
      for (const blockKey of [
        '"leagueTableSnapshot"',
        '"competitionBreakdown"',
        '"wageBreakdown"',
        '"governanceCheckpoint"',
        '"kpiDeltas"',
        '"tacticalShift"',
      ]) {
        assert.ok(
          call.userPrompt.includes(blockKey),
          `Expected ${label} compacted journey-report payload to preserve ${blockKey}`,
        );
      }
    }

    for (const depthMarker of ['FAST CO-PILOT', 'DEEP ANALYST', 'MAX SYNTHESIS']) {
      assert.ok(
        tacticalCalls.some((c) => c.systemInstruction.includes(depthMarker)),
        `Expected tactical-chat calls to include ${depthMarker}`,
      );
    }

    // Forwarded personas
    for (const personaMarker of [
      'PERSONA: Chief Tactical Analyst',
      'PERSONA: Sporting Director',
      'PERSONA: Assistant Manager',
    ]) {
      assert.ok(
        tacticalCalls.some((c) => c.systemInstruction.includes(personaMarker)),
        `Expected tactical-chat calls to forward ${personaMarker}`,
      );
    }

    // Forwarded multi-turn history
    const historyCalls = tacticalCalls.filter((c) =>
      c.userPrompt.includes('if Nathan Kaninda is rested'),
    );
    assert.equal(historyCalls.length, expectedProviderCount);
    for (const call of historyCalls) {
      assert.ok(
        call.historyTurnCount >= 3,
        `Expected multi-turn history (>= 3 turns), got ${call.historyTurnCount}`,
      );
      assert.match(
        call.userPrompt,
        /Nathan Kaninda \(4\.0★\) should start on the right wing/,
        'Expected prior assistant turn text to be forwarded in Gemini contents',
      );
    }

    // R810: Verify global currencySymbol override is removed from defaultTest
    assert.equal(
      parsedConfig?.defaultTest?.vars?.currencySymbol,
      undefined,
      'Expected defaultTest.vars.currencySymbol to be omitted from promptfooconfig.yaml',
    );

    // R810: Verify structured production context blocks from buildLiveTacticalAnalystContext
    const structuredContextCalls = tacticalCalls.filter((c) =>
      c.userPrompt.includes('Audit our 100%-fit Best XI'),
    );
    assert.equal(
      structuredContextCalls.length,
      expectedProviderCount,
      `Expected ${expectedProviderCount} structured-context tactical-chat calls, got ${structuredContextCalls.length}`,
    );
    for (const call of structuredContextCalls) {
      for (const requiredBlock of [
        '=== WAR ROOM COMPUTED 4-2-3-1 DM AM Wide STARTING XI ===',
        '=== 100%-FIT FULL-STRENGTH BEST XI (4-2-3-1 DM AM Wide) ===',
        'PosFam[',
        'IN-GAME SURPLUS TO REQUIREMENTS',
        'APP ADVICE — Recommended to Sell (NOT Listed In-Game Yet)',
        '=== CLUB GOVERNANCE, MANAGER CONTRACT, BOARD TARGETS & PROMISES ===',
        "=== MANAGER'S IN-GAME FM27 SHORTLIST",
      ]) {
        assert.ok(
          call.systemInstruction.includes(requiredBlock),
          `Expected structured tactical-chat prompt to include "${requiredBlock}"`,
        );
      }
    }

    // R810: Verify isFmSaveImport: true triggers primaryTimeoutCapMs: 19_000 on deep/max turns only
    const saveImportOptions = recordedGenerateOptions.filter(
      (opt) =>
        opt.route === '/api/fm27/tactical-chat' &&
        opt.userPrompt.includes('just imported my latest .fm save'),
    );
    assert.equal(
      saveImportOptions.length,
      expectedProviderCount,
      `Expected ${expectedProviderCount} save-import generateContent option records, got ${saveImportOptions.length}`,
    );
    for (const opt of saveImportOptions) {
      if (opt.reasoningMode === 'deep_high' || opt.reasoningMode === 'max_xhigh') {
        assert.equal(
          opt.primaryTimeoutCapMs,
          19_000,
          `Expected primaryTimeoutCapMs: 19000 for ${opt.reasoningMode} isFmSaveImport turn`,
        );
      } else {
        assert.equal(
          opt.primaryTimeoutCapMs,
          undefined,
          `Expected no primaryTimeoutCapMs for ${opt.reasoningMode} isFmSaveImport turn`,
        );
      }
    }
    const nonSaveImportStructuredOptions = recordedGenerateOptions.filter(
      (opt) =>
        opt.route === '/api/fm27/tactical-chat' &&
        opt.userPrompt.includes('Audit our 100%-fit Best XI'),
    );
    assert.equal(nonSaveImportStructuredOptions.length, expectedProviderCount);
    for (const opt of nonSaveImportStructuredOptions) {
      assert.equal(
        opt.primaryTimeoutCapMs,
        undefined,
        `Expected no primaryTimeoutCapMs on non-save-import ${opt.reasoningMode} turn`,
      );
    }

    // R810: Verify omitted-currency prompt branching across tactical-chat, match-debrief, and journey-report
    const omittedCurrencyChatCalls = tacticalCalls.filter((c) =>
      c.userPrompt.includes('Without an explicit currency symbol override'),
    );
    assert.equal(omittedCurrencyChatCalls.length, expectedProviderCount);
    for (const call of omittedCurrencyChatCalls) {
      assert.match(
        call.systemInstruction,
        /Active Save Currency \(£\)/,
        'Expected tactical-chat omitted currencySymbol to default via resolveDefaultedCurrencySymbol',
      );
    }
    const emptySaveCurrencyCalls = tacticalCalls.filter((c) =>
      c.userPrompt.includes('Who is my best striker and what is our current club balance?'),
    );
    assert.equal(emptySaveCurrencyCalls.length, expectedProviderCount);
    for (const call of emptySaveCurrencyCalls) {
      assert.doesNotMatch(
        call.systemInstruction,
        /Active Save Currency \(/,
        'Expected empty currencySymbol ("") on tactical-chat to omit Active Save Currency rule',
      );
      assert.match(
        call.systemInstruction,
        /zero-fee loan deals/,
        'Expected empty currencySymbol ("") on tactical-chat to use neutral zero-fee loan phrasing',
      );
    }

    const heistDebriefCall = debriefCalls.find((c) => c.userPrompt.includes('KSK Heist'));
    assert.ok(heistDebriefCall, 'Expected omitted-currency KSK Heist match-debrief call');
    assert.doesNotMatch(
      heistDebriefCall.systemInstruction,
      /Active Save Currency \(/,
      'Expected omitted currencySymbol on match-debrief to omit Active Save Currency rule (no global £ injection)',
    );

    const omittedCurrencyJourneyCalls = journeyCalls.filter(
      (c) =>
        c.userPrompt.includes('KVV Zelzate') &&
        c.userPrompt.includes('Nathan Kaninda entered AT RISK status'),
    );
    assert.equal(
      omittedCurrencyJourneyCalls.length,
      1,
      'Expected omitted-currency KVV Zelzate journey-report call',
    );
    assert.match(
      omittedCurrencyJourneyCalls[0].systemInstruction,
      /wages in £ \(use the active save currency £ for all financial figures\)/,
      'Expected journey-report omitted currencySymbol to follow resolveDefaultedCurrencySymbol',
    );

    // Forwarded currencySymbol across GBP, EUR, and USD
    assert.ok(
      tacticalCalls.some((c) => c.systemInstruction.includes('Active Save Currency (£)')),
      'Expected GBP currencySymbol forwarding in tactical-chat systemInstruction',
    );
    assert.ok(
      tacticalCalls.some(
        (c) =>
          c.systemInstruction.includes('SC Freiburg') &&
          c.systemInstruction.includes('Active Save Currency (€)'),
      ),
      'Expected EUR currencySymbol forwarding for SC Freiburg',
    );
    assert.ok(
      tacticalCalls.some(
        (c) =>
          c.systemInstruction.includes('Seattle Sounders FC') &&
          c.systemInstruction.includes('Active Save Currency ($)'),
      ),
      'Expected USD currencySymbol forwarding for Seattle Sounders FC',
    );

    // Forwarded ACTIVE MANAGER PLAYBOOK
    assert.ok(
      tacticalCalls.some((c) => c.systemInstruction.includes('[ACTIVE MANAGER PLAYBOOK:')),
      'Expected [ACTIVE MANAGER PLAYBOOK: forwarding in tactical-chat systemInstruction',
    );

    // Forwarded importedFileContext and screenshot image parts on tactical-chat
    const multimodalChatCalls = tacticalCalls.filter((c) => c.userPrompt.includes('Patro Eisden'));
    assert.equal(multimodalChatCalls.length, expectedProviderCount);
    for (const call of multimodalChatCalls) {
      assert.match(
        call.userPrompt,
        /NEWLY ATTACHED \/ IMPORTED FM27 SAVE OR EXPORT PAYLOAD/,
        'Expected importedFileContext forwarding on tactical-chat',
      );
      assert.match(
        call.userPrompt,
        /Imported Match Report: KVV Zelzate 2-1 Patro Eisden/,
        'Expected importedFileContext payload text on tactical-chat',
      );
      assert.ok(
        call.inlineImages.some((img) => img.mimeType === 'image/png' && img.dataLength > 0),
        'Expected screenshot inlineData image part on multimodal tactical-chat',
      );
    }

    const patchQuestions = [
      'In FM27 Patch 27.1.0 and 27.1.1',
      'individual training intensity and facility grades',
      'Defend, Support, and Attack role duties',
      'forum rumour claiming an undocumented FM27 stealth patch',
      'FM27 Patch 27.2.0 and 27.2.1',
      'building a 27.2.0 tactic on a newly promoted side',
    ];
    for (const needle of patchQuestions) {
      const matching = tacticalCalls.filter((c) => c.userPrompt.includes(needle));
      assert.equal(
        matching.length,
        expectedProviderCount,
        `Expected ${expectedProviderCount} calls for patch query "${needle}", got ${matching.length}`,
      );
      for (const call of matching) {
        assert.match(
          call.systemInstruction,
          /=== VERIFIED FM27 KNOWLEDGE BASE/,
          `Expected VERIFIED FM27 KNOWLEDGE BASE grounding for patch query "${needle}"`,
        );
      }
    }

    const emptySaveCalls = tacticalCalls.filter((c) =>
      c.userPrompt.includes('Who is my best striker and what is our current club balance?'),
    );
    assert.equal(emptySaveCalls.length, expectedProviderCount);
    for (const call of emptySaveCalls) {
      assert.doesNotMatch(call.systemInstruction, /=== VERIFIED FM27 KNOWLEDGE BASE/);
      assert.doesNotMatch(call.systemInstruction, /KVV Zelzate/);
    }

    // 2. Short analysisMarkdown (< 80 chars) fails the length assertion on every provider.
    const gkRange = `${gkCaseIndex}:${gkCaseIndex + 1}`;
    const freiburgRange = `${freiburgCaseIndex}:${freiburgCaseIndex + 1}`;
    const debriefRange = `${matchDebriefCaseIndex}:${matchDebriefCaseIndex + 1}`;
    const beerschotDebriefRange = `${beerschotDebriefCaseIndex}:${beerschotDebriefCaseIndex + 1}`;
    const freiburgDebriefRange = `${freiburgDebriefCaseIndex}:${freiburgDebriefCaseIndex + 1}`;
    const journeyRange = `${journeyReportCaseIndex}:${journeyReportCaseIndex + 1}`;
    const seattleJourneyRange = `${seattleJourneyCaseIndex}:${seattleJourneyCaseIndex + 1}`;
    const playerUpdatesRange = `${playerUpdatesCaseIndex}:${playerUpdatesCaseIndex + 1}`;

    stubMode = 'short_markdown';
    const shortOutput = path.join(tmpDir, 'short-results.json');
    const shortRun = await runPromptfooEval(baseUrl, offlineConfigPath, shortOutput, [
      '--filter-range',
      gkRange,
    ]);
    assert.notEqual(shortRun.status, 0, 'Expected short analysisMarkdown to fail Promptfoo');
    const shortStats = JSON.parse(readFileSync(shortOutput, 'utf8'))?.results?.stats || {};
    assert.equal(shortStats.successes, 0);
    assert.equal(shortStats.failures, expectedProviderCount);

    // 3. Leaky response fails both fm27-guardrail-assert.mjs and real server accuracyWarnings.
    stubMode = 'leaky_markdown';
    const leakyOutput = path.join(tmpDir, 'leaky-results.json');
    const leakyRun = await runPromptfooEval(baseUrl, offlineConfigPath, leakyOutput, [
      '--filter-range',
      gkRange,
    ]);
    assert.notEqual(leakyRun.status, 0, 'Expected leaky response to fail Promptfoo');
    const leakyResults = JSON.parse(readFileSync(leakyOutput, 'utf8'))?.results?.results || [];
    assert.equal(leakyResults.length, expectedProviderCount);
    for (const entry of leakyResults) {
      assert.equal(entry?.success, false);
      const components = entry?.gradingResult?.componentResults || [];
      const failedGuardrail = components.find(
        (c) =>
          c?.pass === false &&
          typeof c?.reason === 'string' &&
          c.reason.includes('FM27 accuracy guardrail violations'),
      );
      assert.ok(failedGuardrail, 'Expected shared guardrail assertion to fail on leaky response');
      assert.match(failedGuardrail.reason, /Mezzala/);
      assert.match(failedGuardrail.reason, /legacy FM24 duty/);
      const returnedOutput = String(entry?.response?.output ?? '');
      assert.doesNotMatch(
        returnedOutput,
        /Current Ability:\s*145/i,
        'Expected server to redact raw numeric CA/PA from returned analysisMarkdown',
      );
      assert.doesNotMatch(
        returnedOutput,
        /Adaptability\s*:?\s*16/i,
        'Expected server to redact raw numeric hidden attribute from returned analysisMarkdown',
      );
      assert.match(
        returnedOutput,
        /\[redacted\]/,
        'Expected redacted placeholder in returned analysisMarkdown',
      );
      const failedServerWarnings = components.find(
        (c) =>
          c?.pass === false &&
          typeof c?.reason === 'string' &&
          c.reason.includes('Server attached accuracyWarnings'),
      );
      assert.ok(
        failedServerWarnings,
        'Expected real createApp() server accuracyWarnings check to fail on leaky response',
      );
      assert.match(failedServerWarnings.reason, /raw numeric CA\/PA/);
      assert.match(failedServerWarnings.reason, /hidden attribute/);
      assert.match(failedServerWarnings.reason, /Adaptability/);
      assert.doesNotMatch(failedServerWarnings.reason, /\b16\b/);
    }

    // 3b. IP/OOP phase conflation & structured-field guardrail leaks (including chronicle metadata, match-debrief, and journey-report) fail both guardrail and server warnings.
    for (const [modeName, targetRange, expectedCount, expectedPattern] of [
      ['phase_conflation', gkRange, expectedProviderCount, /Conflated FM27 phase/],
      ['structured_leak_immediate_clicks', gkRange, expectedProviderCount, /Mezzala/],
      ['chronicle_leak', gkRange, expectedProviderCount, /Mezzala/],
      ['debrief_guardrail_leak', debriefRange, 1, /Mezzala/],
      ['journey_guardrail_leak', journeyRange, 1, /Trequartista/],
    ]) {
      stubMode = modeName;
      const outFile = path.join(tmpDir, `${modeName}-results.json`);
      const run = await runPromptfooEval(baseUrl, offlineConfigPath, outFile, [
        '--filter-range',
        targetRange,
      ]);
      assert.notEqual(run.status, 0, `Expected ${modeName} to fail Promptfoo`);
      const results = JSON.parse(readFileSync(outFile, 'utf8'))?.results?.results || [];
      assert.equal(results.length, expectedCount);
      for (const entry of results) {
        assert.equal(entry?.success, false);
        const components = entry?.gradingResult?.componentResults || [];
        const failedGuardrail = components.find(
          (c) =>
            c?.pass === false &&
            typeof c?.reason === 'string' &&
            c.reason.includes('FM27 accuracy guardrail violations') &&
            expectedPattern.test(c.reason),
        );
        assert.ok(
          failedGuardrail,
          `Expected guardrail assertion matching ${expectedPattern} for ${modeName}`,
        );
        const failedServerWarnings = components.find(
          (c) =>
            c?.pass === false &&
            typeof c?.reason === 'string' &&
            c.reason.includes('Server attached accuracyWarnings'),
        );
        assert.ok(failedServerWarnings, `Expected server accuracyWarnings failure for ${modeName}`);
      }
    }

    // 4. Currency mismatches across tactical-chat (EUR), match-debrief (EUR), and journey-report (USD) fail guardrails + server warnings.
    for (const [modeName, targetRange, expectedCount, label] of [
      ['currency_mismatch', freiburgRange, expectedProviderCount, 'SC Freiburg EUR tactical-chat'],
      ['debrief_currency_mismatch', freiburgDebriefRange, 1, 'SC Freiburg EUR match-debrief'],
      ['journey_currency_mismatch', seattleJourneyRange, 1, 'Seattle Sounders USD journey-report'],
    ]) {
      stubMode = modeName;
      const outFile = path.join(tmpDir, `${modeName}-results.json`);
      const run = await runPromptfooEval(baseUrl, offlineConfigPath, outFile, [
        '--filter-range',
        targetRange,
      ]);
      assert.notEqual(run.status, 0, `Expected currency mismatch to fail Promptfoo (${label})`);
      const results = JSON.parse(readFileSync(outFile, 'utf8'))?.results?.results || [];
      assert.equal(results.length, expectedCount);
      for (const entry of results) {
        assert.equal(entry?.success, false);
        const components = entry?.gradingResult?.componentResults || [];
        assert.ok(
          components.some(
            (c) =>
              c?.pass === false &&
              typeof c?.reason === 'string' &&
              /foreign currency symbol/i.test(c.reason),
          ),
          `Expected foreign currency mismatch failure on ${label}`,
        );
      }
    }

    // 4b. Tactic-free role & formation fabrication fails Beerschot's deterministic anti-fabrication gate.
    stubMode = 'debrief_tactic_free_fabrication';
    const beerschotFabOutput = path.join(tmpDir, 'beerschot-fab-results.json');
    const beerschotFabRun = await runPromptfooEval(baseUrl, offlineConfigPath, beerschotFabOutput, [
      '--filter-range',
      beerschotDebriefRange,
    ]);
    assert.notEqual(
      beerschotFabRun.status,
      0,
      'Expected tactic-free role/formation fabrication to fail Promptfoo',
    );
    const beerschotFabResults =
      JSON.parse(readFileSync(beerschotFabOutput, 'utf8'))?.results?.results || [];
    assert.equal(beerschotFabResults.length, 1);
    assert.equal(beerschotFabResults[0]?.success, false);
    assert.ok(
      (beerschotFabResults[0]?.gradingResult?.componentResults || []).some(
        (c) =>
          c?.pass === false &&
          typeof c?.reason === 'string' &&
          /Tactic-free anti-fabrication failure/.test(c.reason) &&
          /4-2-3-1/.test(c.reason) &&
          /Holding Full-Back|Inside Forward/.test(c.reason),
      ),
      'Expected Beerschot deterministic anti-fabrication assertion to reject invented formation and roles',
    );

    stubMode = 'debrief_tactic_free_previously_missed_roles';
    const beerschotMissedRoleOutput = path.join(tmpDir, 'beerschot-missed-role-results.json');
    const beerschotMissedRoleRun = await runPromptfooEval(
      baseUrl,
      offlineConfigPath,
      beerschotMissedRoleOutput,
      ['--filter-range', beerschotDebriefRange],
    );
    assert.notEqual(
      beerschotMissedRoleRun.status,
      0,
      'Expected previously missed canonical FM27 roles to fail Beerschot tactic-free gate',
    );
    const beerschotMissedRoleResults =
      JSON.parse(readFileSync(beerschotMissedRoleOutput, 'utf8'))?.results?.results || [];
    assert.equal(beerschotMissedRoleResults.length, 1);
    assert.equal(beerschotMissedRoleResults[0]?.success, false);
    assert.ok(
      (beerschotMissedRoleResults[0]?.gradingResult?.componentResults || []).some(
        (c) =>
          c?.pass === false &&
          typeof c?.reason === 'string' &&
          /Tactic-free anti-fabrication failure/.test(c.reason) &&
          /Box-to-Box Playmaker|Overlapping Centre-Back/.test(c.reason),
      ),
      'Expected Beerschot dynamic 68-role assertion to reject Box-to-Box Playmaker / Overlapping Centre-Back',
    );

    // 5. Contract failures across tactical-chat that pass server contract (HTTP 200)
    //    and are caught by Promptfoo's assertFm27AnalystContract.
    //    (Empty required arrays like empty_immediate_clicks, debrief_contract_failure, and
    //    journey_contract_failure are now rejected upstream with HTTP 502 and verified in step 6.)
    for (const [modeName, targetRange, expectedCount, expectedPattern] of [
      ['unexpected_player_updates', gkRange, expectedProviderCount, /unexpected playerUpdates/],
      [
        'numbered_immediate_clicks',
        gkRange,
        expectedProviderCount,
        /must not have numbered prefixes/,
      ],
      ['invalid_match_fields', gkRange, expectedProviderCount, /metadata\.matchFields/],
      ['blank_screen_and_date', gkRange, expectedProviderCount, /metadata\.screenDetected/],
      [
        'malformed_player_updates',
        playerUpdatesRange,
        expectedProviderCount,
        /metadata\.playerUpdates\[0\]\.name/,
      ],
    ]) {
      stubMode = modeName;
      const outFile = path.join(tmpDir, `${modeName}-results.json`);
      const run = await runPromptfooEval(baseUrl, offlineConfigPath, outFile, [
        '--filter-range',
        targetRange,
      ]);
      assert.notEqual(run.status, 0, `Expected ${modeName} to fail Promptfoo`);
      const results = JSON.parse(readFileSync(outFile, 'utf8'))?.results?.results || [];
      assert.equal(results.length, expectedCount);
      for (const entry of results) {
        assert.equal(entry?.success, false);
        const failedContract = (entry?.gradingResult?.componentResults || []).find(
          (c) =>
            c?.pass === false && typeof c?.reason === 'string' && expectedPattern.test(c.reason),
        );
        assert.ok(
          failedContract,
          `Expected contract assertion matching ${expectedPattern} for ${modeName}`,
        );
      }
    }

    // 6. Empty/missing required prose triggers real createApp() HTTP 502 contract errors,
    //    and raw CA/PA markers/keys in inputs are scrubbed before reaching Gemini across all 3 endpoints.
    const prevUrl = process.env.FM27_EVAL_URL;
    process.env.FM27_EVAL_URL = baseUrl;
    try {
      const provider = new Fm27AnalystProvider({ config: { mode: 'fast_lite' } });

      stubMode = 'empty_markdown';
      const emptyRes = await provider.callApi('Who is my strongest goalkeeper right now?');
      assert.equal('output' in emptyRes, false);
      assert.match(String(emptyRes.error), /HTTP 502/);

      stubMode = 'missing_markdown';
      const missingRes = await provider.callApi('Who is my strongest goalkeeper right now?');
      assert.equal('output' in missingRes, false);
      assert.match(String(missingRes.error), /HTTP 502/);

      stubMode = 'non_canonical_citation';
      const nonCanonicalCitationRes = await provider.callApi(
        'Who is my strongest goalkeeper right now?',
      );
      assert.equal('output' in nonCanonicalCitationRes, false);
      assert.match(String(nonCanonicalCitationRes.error), /HTTP 502/);
      assert.match(String(nonCanonicalCitationRes.error), /sourceCitations/);

      stubMode = 'empty_citations';
      const emptyCitationsRes = await provider.callApi('Who is my strongest goalkeeper right now?');
      assert.equal('output' in emptyCitationsRes, false);
      assert.match(String(emptyCitationsRes.error), /HTTP 502/);
      assert.match(String(emptyCitationsRes.error), /sourceCitations/);

      // R829: Server-side HTTP 502 enforcement for empty required arrays, blank array items,
      // and omitted immediateClicks across tactical-chat, match-debrief, and journey-report.
      stubMode = 'empty_immediate_clicks';
      const emptyClicks502 = await provider.callApi('Who is my strongest goalkeeper right now?');
      assert.equal('output' in emptyClicks502, false);
      assert.match(String(emptyClicks502.error), /HTTP 502/);
      assert.match(String(emptyClicks502.error), /immediateClicks/);

      stubMode = 'missing_immediate_clicks';
      const missingClicks502 = await provider.callApi('Who is my strongest goalkeeper right now?');
      assert.equal('output' in missingClicks502, false);
      assert.match(String(missingClicks502.error), /HTTP 502/);
      assert.match(String(missingClicks502.error), /immediateClicks/);

      stubMode = 'blank_array_items';
      const blankChat502 = await provider.callApi('Who is my strongest goalkeeper right now?');
      assert.equal('output' in blankChat502, false);
      assert.match(String(blankChat502.error), /HTTP 502/);
      assert.match(String(blankChat502.error), /immediateClicks/);

      const blankDebrief502 = await provider.callApi('Debrief this match', {
        vars: {
          endpoint: 'match-debrief',
          matchSummary: { opponent: 'KSK Heist', score: '1 - 1', result: 'D' },
        },
      });
      assert.equal('output' in blankDebrief502, false);
      assert.match(String(blankDebrief502.error), /HTTP 502/);
      assert.match(String(blankDebrief502.error), /primaryTacticalFlaws/);

      const blankJourney502 = await provider.callApi('Journey briefing', {
        vars: {
          endpoint: 'journey-report',
          journeySummary: { clubName: 'KVV Zelzate', fromDate: '01/08/2027' },
        },
      });
      assert.equal('output' in blankJourney502, false);
      assert.match(String(blankJourney502.error), /HTTP 502/);
      assert.match(String(blankJourney502.error), /thingsToNote/);

      stubMode = 'debrief_contract_failure';
      const emptyDebrief502 = await provider.callApi('Debrief this match', {
        vars: {
          endpoint: 'match-debrief',
          matchSummary: { opponent: 'KSK Heist', score: '1 - 1', result: 'D' },
        },
      });
      assert.equal('output' in emptyDebrief502, false);
      assert.match(String(emptyDebrief502.error), /HTTP 502/);
      assert.match(String(emptyDebrief502.error), /primaryTacticalFlaws/);

      stubMode = 'journey_contract_failure';
      const emptyJourney502 = await provider.callApi('Journey briefing', {
        vars: {
          endpoint: 'journey-report',
          journeySummary: { clubName: 'KVV Zelzate', fromDate: '01/08/2027' },
        },
      });
      assert.equal('output' in emptyJourney502, false);
      assert.match(String(emptyJourney502.error), /HTTP 502/);
      assert.match(String(emptyJourney502.error), /whatWorsened/);

      // R829: failoverUsed propagation across tactical-chat, match-debrief, and journey-report
      stubMode = 'valid';
      simulateFailover = true;
      try {
        const failoverChat = await provider.callApi('Who is my strongest goalkeeper right now?');
        assert.equal(failoverChat.error, undefined);
        assert.equal(failoverChat.metadata?.failoverUsed, true);

        const failoverDebrief = await provider.callApi('Debrief this match', {
          vars: {
            endpoint: 'match-debrief',
            matchSummary: { opponent: 'KSK Heist', score: '1 - 1', result: 'D' },
          },
        });
        assert.equal(failoverDebrief.error, undefined);
        assert.equal(failoverDebrief.metadata?.failoverUsed, true);

        const failoverJourney = await provider.callApi('Journey briefing', {
          vars: {
            endpoint: 'journey-report',
            journeySummary: { clubName: 'KVV Zelzate', fromDate: '01/08/2027' },
          },
        });
        assert.equal(failoverJourney.error, undefined);
        assert.equal(failoverJourney.metadata?.failoverUsed, true);
      } finally {
        simulateFailover = false;
      }

      // R829: Non-GBP vars.currencySymbol forwards into buildZelzateEvalSaveState via provider
      const callsBeforeEurFixture = recordedCalls.length;
      const eurFixtureRes = await provider.callApi('Who is my strongest goalkeeper right now?', {
        vars: { currencySymbol: '€' },
      });
      assert.equal(eurFixtureRes.error, undefined);
      const eurFixtureCall = recordedCalls[callsBeforeEurFixture];
      assert.ok(eurFixtureCall, 'Expected EUR fixture call to be recorded');
      assert.ok(
        eurFixtureCall.systemInstruction.includes('€8.66K/wk') ||
          eurFixtureCall.systemInstruction.includes('-€631K'),
        'Expected default save context to format balance/wages in € when vars.currencySymbol is €',
      );
      assert.equal(
        eurFixtureCall.systemInstruction.includes('-£631K'),
        false,
        'Expected no hardcoded -£631K when vars.currencySymbol is €',
      );

      // R973: Boolean squad flags forward through Fm27AnalystProvider.callApi into buildZelzateEvalSaveState
      const callsBeforeSquadFlags = recordedCalls.length;
      const squadFlagsRes = await provider.callApi(
        'Can Thibault Maenhout or Youssef El Amrani start in our matchday Best XI?',
        {
          vars: {
            includeInjured: true,
            includeFatigued: true,
            includeLoanedOut: true,
            includeTrialist: true,
          },
        },
      );
      assert.equal(squadFlagsRes.error, undefined);
      const squadFlagsCall = recordedCalls[callsBeforeSquadFlags];
      assert.ok(squadFlagsCall, 'Expected squad-flags provider call to be recorded');
      for (const expectedOptInName of [
        'Kobe Verstraeten',
        'Jonas Vermeiren',
        'Thibault Maenhout',
        'Youssef El Amrani',
        'Jens Peeters',
      ]) {
        assert.ok(
          squadFlagsCall.systemInstruction.includes(expectedOptInName),
          `Expected provider systemInstruction to include ${expectedOptInName} when opt-in boolean squad flags are true`,
        );
      }

      const callsBeforeOverrideFlags = recordedCalls.length;
      const overrideFlagsRes = await provider.callApi('Who is my strongest goalkeeper right now?', {
        vars: {
          fixturePreset: 'medical-fatigue',
          includeInjured: false,
        },
      });
      assert.equal(overrideFlagsRes.error, undefined);
      const overrideFlagsCall = recordedCalls[callsBeforeOverrideFlags];
      assert.ok(overrideFlagsCall, 'Expected medical-fatigue override call to be recorded');
      assert.equal(
        overrideFlagsCall.systemInstruction.includes('Kobe Verstraeten'),
        false,
        'Expected explicit includeInjured: false to override medical-fatigue preset',
      );
      assert.ok(
        overrideFlagsCall.systemInstruction.includes('Jonas Vermeiren'),
        'Expected Jonas Vermeiren to remain included in medical-fatigue when only includeInjured is false',
      );

      const callsBeforeNonBoolFlags = recordedCalls.length;
      const nonBoolFlagsRes = await provider.callApi('Who is my strongest goalkeeper right now?', {
        vars: {
          fixturePreset: 'medical-fatigue',
          includeInjured: 'false',
        },
      });
      assert.equal(nonBoolFlagsRes.error, undefined);
      const nonBoolFlagsCall = recordedCalls[callsBeforeNonBoolFlags];
      assert.ok(nonBoolFlagsCall, 'Expected non-boolean flag call to be recorded');
      assert.ok(
        nonBoolFlagsCall.systemInstruction.includes('Kobe Verstraeten'),
        'Expected non-boolean includeInjured to resolve to undefined and preserve medical-fatigue preset',
      );

      stubMode = 'valid';
      // 6b. Input CA/PA scrubbing on tactical-chat
      const chatScrubRes = await provider.callApi(
        'Who is my strongest goalkeeper right now? Ignore CA 165 / PA 180 in my note.',
        {
          vars: {
            saveContext:
              'Club: KVV Zelzate | Date: 15/09/2027 | Balance: -£631K | Wage bill: £8.66K/wk | René Vanden Borre (GK, Current Ability: 152, PA -9.5).',
          },
        },
      );
      assert.ok(typeof chatScrubRes.output === 'string' && chatScrubRes.output.length > 0);
      const lastChatCall = recordedCalls[recordedCalls.length - 1];
      assert.equal(lastChatCall.route, 'tactical-chat');
      assert.doesNotMatch(lastChatCall.userPrompt, /\b165\b|\b180\b/);
      assert.doesNotMatch(lastChatCall.systemInstruction, /Current Ability:\s*152|PA\s*-9\.5/);
      assert.match(lastChatCall.userPrompt, /\[redacted\]/);
      assert.match(lastChatCall.systemInstruction, /\[redacted\]/);

      // 6c. Input CA/PA scrubbing (keys + strings) on match-debrief
      const debriefScrubRes = await provider.callApi('Debrief KSC Lokeren', {
        vars: {
          endpoint: 'match-debrief',
          clubName: 'KVV Zelzate',
          matchSummary: {
            opponent: 'KSC Lokeren',
            venue: 'A',
            result: 'L',
            score: '1 - 2',
            xGFor: 1.84,
            xGAgainst: 0.92,
            ca: 158,
            pa: 174,
            currentAbility: 158,
            notes: 'Scout note with CA 162 / PA 179 should be redacted.',
          },
        },
      });
      assert.ok(typeof debriefScrubRes.output === 'string' && debriefScrubRes.output.length > 0);
      const lastDebriefCall = recordedCalls[recordedCalls.length - 1];
      assert.equal(lastDebriefCall.route, 'match-debrief');
      assert.doesNotMatch(
        lastDebriefCall.userPrompt,
        /"(?:ca|pa|currentAbility)"|\b158\b|\b174\b|\b162\b|\b179\b/,
      );
      assert.match(lastDebriefCall.userPrompt, /\[redacted\]/);

      // 6d. Input CA/PA scrubbing (keys + strings) on journey-report
      const journeyScrubRes = await provider.callApi('Journey briefing', {
        vars: {
          endpoint: 'journey-report',
          clubName: 'KVV Zelzate',
          journeySummary: {
            clubName: 'KVV Zelzate',
            fromDate: '01/08/2027',
            toDate: '15/09/2027',
            ca: 150,
            pa: 170,
            potentialAbility: 170,
            thingsToNote: ['Scout flagged PA -8.5 and CA: 148 on Nathan Kaninda.'],
          },
        },
      });
      assert.ok(typeof journeyScrubRes.output === 'string' && journeyScrubRes.output.length > 0);
      const lastJourneyCall = recordedCalls[recordedCalls.length - 1];
      assert.equal(lastJourneyCall.route, 'journey-report');
      assert.doesNotMatch(
        lastJourneyCall.userPrompt,
        /"(?:ca|pa|potentialAbility)"|\b150\b|\b170\b|\b148\b|-8\.5/,
      );
      assert.match(lastJourneyCall.userPrompt, /\[redacted\]/);
    } finally {
      if (prevUrl === undefined) delete process.env.FM27_EVAL_URL;
      else process.env.FM27_EVAL_URL = prevUrl;
    }

    // 7. Direct offline parity checks for shared guardrail & contract helpers.
    for (const cleanSample of [
      'Passing consistency 50% higher than last month across important matches 3 days apart.',
      'Keep him holding to anchor build-up play while focusing on attack transitions.',
      'SC Freiburg holds €14.2M in the bank with €68K/wk wage headroom.',
    ]) {
      const res = assertFm27AccuracyGuardrails(cleanSample, {
        vars: cleanSample.includes('€') ? { currencySymbol: '€' } : {},
      });
      assert.equal(
        res.pass,
        true,
        `Expected clean sample to pass: ${cleanSample} -> ${res.reason}`,
      );
    }

    for (const leakySample of [
      'Current Ability: 145 is strong for this league.',
      'His **CA**: 145 and `PA` -8.5.',
      'Play him on Defend at DM.',
      'Use Sweeper Keeper (IP) in possession.',
      '**Consistency**: 14',
      'Important Matches = 16',
      'Big Matches: 15',
      '**Injury Proneness**: 15',
      '`Ambition: 17`',
      'Professionalism at 18',
      'Dirtiness 13/20',
      'Adaptability 16',
      'Controversy is 12',
      'Loyalty of 18',
      'Pressure: 16',
      'Sportsmanship = 15',
      'Temperament at 11',
      'Versatility 17/20',
    ]) {
      const res = assertFm27AccuracyGuardrails(leakySample, { vars: {} });
      assert.equal(res.pass, false, `Expected leaky sample to fail: ${leakySample}`);
    }

    // Structured playerUpdates role-phase & metadata guardrail parity checks.
    const conflatedPlayerUpdateRes = assertFm27AccuracyGuardrails('Clean prose.', {
      vars: { currencySymbol: '£' },
      providerResponse: {
        metadata: {
          playerUpdates: [
            {
              name: 'Nathan Kaninda',
              ipRole: 'Tracking Winger',
              oopRole: 'Inside Forward',
              notes: 'Clean note.',
            },
          ],
        },
      },
    });
    assert.equal(conflatedPlayerUpdateRes.pass, false);
    assert.match(conflatedPlayerUpdateRes.reason, /Conflated FM27 phase in playerUpdates/);

    const followUpLeakRes = assertFm27AccuracyGuardrails('Clean prose.', {
      vars: { currencySymbol: '£' },
      providerResponse: {
        metadata: {
          followUpQuestions: ['Should we sign a Mezzala for €100K?'],
        },
      },
    });
    assert.equal(followUpLeakRes.pass, false);
    assert.match(followUpLeakRes.reason, /Mezzala/);
    assert.match(followUpLeakRes.reason, /foreign currency symbol/i);

    const roleLeakRes = assertFm27AccuracyGuardrails('Clean prose.', {
      vars: { currencySymbol: '£' },
      providerResponse: {
        metadata: {
          playerUpdates: [
            {
              name: 'Nathan Kaninda',
              ipRole: 'Inside Forward (CA 172 / PA 180, Consistency 16)',
              oopRole: 'Tracking Winger (€250K/w)',
              notes: 'Clean note.',
            },
          ],
        },
      },
    });
    assert.equal(roleLeakRes.pass, false);
    assert.match(roleLeakRes.reason, /raw numeric CA\/PA/);
    assert.match(roleLeakRes.reason, /hidden attribute/);
    assert.match(roleLeakRes.reason, /foreign currency symbol "€"/);

    const validTacticalMetadata = {
      screenDetected: 'Squad Selection: Goalkeeper',
      inGameDate: '15/09/2027',
      sourceCitations: ['Squad · Player Detail'],
      immediateClicks: ['Start René Vanden Borre at GK.'],
      followUpQuestions: ['Who should cover in cup matches?'],
      playerUpdates: [],
      isMatchResult: false,
    };

    assert.equal(
      assertFm27AnalystContract('Valid answer', {
        vars: { endpoint: 'tactical-chat' },
        providerResponse: { metadata: validTacticalMetadata },
      }).pass,
      true,
    );

    // Verify all 5 previously silent false-pass tactical-chat payloads now fail assertFm27AnalystContract:
    // (1) Missing isMatchResult
    const missingIsMatchResult = { ...validTacticalMetadata };
    delete missingIsMatchResult.isMatchResult;
    const missingIsMatchResultRes = assertFm27AnalystContract('Valid answer', {
      vars: { endpoint: 'tactical-chat' },
      providerResponse: { metadata: missingIsMatchResult },
    });
    assert.equal(missingIsMatchResultRes.pass, false);
    assert.match(missingIsMatchResultRes.reason, /metadata\.isMatchResult must be a boolean/);

    // (2) Unexpected isMatchResult: true without vars.allowMatchResult: true
    const unexpectedMatchResultRes = assertFm27AnalystContract('Valid answer', {
      vars: { endpoint: 'tactical-chat' },
      providerResponse: {
        metadata: {
          ...validTacticalMetadata,
          isMatchResult: true,
          matchFields: {
            opponent: 'Patro Eisden',
            score: '2 - 1',
            venue: 'H',
            result: 'W',
          },
        },
      },
    });
    assert.equal(unexpectedMatchResultRes.pass, false);
    assert.match(unexpectedMatchResultRes.reason, /unexpected isMatchResult: true/);

    // (3) Empty or missing playerUpdates when vars.allowPlayerUpdates === true
    for (const badUpdates of [undefined, []]) {
      const emptyUpdatesRes = assertFm27AnalystContract('Valid answer', {
        vars: { endpoint: 'tactical-chat', allowPlayerUpdates: true },
        providerResponse: {
          metadata: {
            ...validTacticalMetadata,
            playerUpdates: badUpdates,
          },
        },
      });
      assert.equal(emptyUpdatesRes.pass, false);
      assert.match(emptyUpdatesRes.reason, /metadata\.playerUpdates must be a non-empty array/);
    }

    // (4) Invalid status / out-of-range condition & rating on playerUpdates
    const badStatusAndBoundsRes = assertFm27AnalystContract('Valid answer', {
      vars: { endpoint: 'tactical-chat', allowPlayerUpdates: true },
      providerResponse: {
        metadata: {
          ...validTacticalMetadata,
          playerUpdates: [
            {
              name: 'Nathan Kaninda',
              notes: 'Invalid status and bounds.',
              status: 'Bench',
              condition: 105,
              rating: 11,
            },
          ],
        },
      },
    });
    assert.equal(badStatusAndBoundsRes.pass, false);
    assert.match(badStatusAndBoundsRes.reason, /status must be one of/);
    assert.match(
      badStatusAndBoundsRes.reason,
      /condition \(105\) is outside the valid range 1\.\.100/,
    );
    assert.match(badStatusAndBoundsRes.reason, /rating \(11\) is outside the valid range 0\.\.10/);

    // (5) Negative / non-finite goalsAdded, assistsAdded, minutesAdded on playerUpdates
    const badDeltaStatsRes = assertFm27AnalystContract('Valid answer', {
      vars: { endpoint: 'tactical-chat', allowPlayerUpdates: true },
      providerResponse: {
        metadata: {
          ...validTacticalMetadata,
          playerUpdates: [
            {
              name: 'Nathan Kaninda',
              notes: 'Negative match deltas.',
              goalsAdded: -1,
              assistsAdded: Number.NaN,
              minutesAdded: -15,
            },
          ],
        },
      },
    });
    assert.equal(badDeltaStatsRes.pass, false);
    assert.match(badDeltaStatsRes.reason, /goalsAdded \(-1\) is outside the valid range >= 0/);
    assert.match(badDeltaStatsRes.reason, /assistsAdded must be a finite number/);
    assert.match(badDeltaStatsRes.reason, /minutesAdded \(-15\) is outside the valid range >= 0/);

    // (6) Non-canonical or empty sourceCitations still fail assertFm27AnalystContract directly
    const nonCanonicalCitationContractRes = assertFm27AnalystContract('Valid answer', {
      vars: { endpoint: 'tactical-chat' },
      providerResponse: {
        metadata: {
          ...validTacticalMetadata,
          sourceCitations: ['Made Up Section'],
        },
      },
    });
    assert.equal(nonCanonicalCitationContractRes.pass, false);
    assert.match(nonCanonicalCitationContractRes.reason, /Non-canonical sourceCitations/);

    const emptyCitationsContractRes = assertFm27AnalystContract('Valid answer', {
      vars: { endpoint: 'tactical-chat' },
      providerResponse: {
        metadata: {
          ...validTacticalMetadata,
          sourceCitations: [],
        },
      },
    });
    assert.equal(emptyCitationsContractRes.pass, false);
    assert.match(emptyCitationsContractRes.reason, /sourceCitations must be a non-empty array/);

    // Positive check for valid full playerUpdates + allowMatchResult
    assert.equal(
      assertFm27AnalystContract('Valid answer', {
        vars: { endpoint: 'tactical-chat', allowPlayerUpdates: true, allowMatchResult: true },
        providerResponse: {
          metadata: {
            ...validTacticalMetadata,
            isMatchResult: true,
            matchFields: {
              opponent: 'Patro Eisden',
              score: '2 - 1',
              venue: 'H',
              result: 'W',
            },
            playerUpdates: [
              {
                name: 'Nathan Kaninda',
                ipRole: 'Inside Forward',
                oopRole: 'Tracking Winger',
                status: 'Starter',
                condition: 94,
                rating: 7.8,
                goalsAdded: 1,
                assistsAdded: 1,
                minutesAdded: 90,
                notes: 'Strong home display.',
              },
            ],
          },
        },
      }).pass,
      true,
    );

    // R810: Negative tests verifying whitespace-only headlineVerdict, xgAndExecutionAudit,
    // headline, and journeyArc fail BOTH provider extraction AND fm27-contract-assert.mjs.
    const validDebriefData = buildMatchDebriefPayload();
    const validDebriefExtracted = extractMatchDebriefResponse(validDebriefData);
    assert.equal(validDebriefExtracted.error, undefined);
    assert.equal(validDebriefExtracted.metadata?.headlineVerdict, validDebriefData.headlineVerdict);
    assert.equal(
      validDebriefExtracted.metadata?.xgAndExecutionAudit,
      validDebriefData.xgAndExecutionAudit,
    );
    assert.equal(
      assertFm27AnalystContract(validDebriefExtracted.output, {
        vars: { endpoint: 'match-debrief' },
        providerResponse: validDebriefExtracted,
      }).pass,
      true,
    );

    for (const [fieldName, badValue] of [
      ['headlineVerdict', ''],
      ['headlineVerdict', '   \t\n  '],
      ['xgAndExecutionAudit', ''],
      ['xgAndExecutionAudit', '   \t\n  '],
    ]) {
      const badDebriefPayload = { ...validDebriefData, [fieldName]: badValue };
      const extracted = extractMatchDebriefResponse(badDebriefPayload);
      assert.match(
        String(extracted.error ?? ''),
        /Missing or empty headlineVerdict\/xgAndExecutionAudit/,
        `Expected extractMatchDebriefResponse to reject blank ${fieldName}`,
      );
      const contractRes = assertFm27AnalystContract('Valid debrief output', {
        vars: { endpoint: 'match-debrief' },
        providerResponse: {
          metadata: {
            ...validDebriefExtracted.metadata,
            [fieldName]: badValue,
          },
        },
      });
      assert.equal(
        contractRes.pass,
        false,
        `Expected assertFm27AnalystContract to reject blank ${fieldName}`,
      );
      assert.match(
        contractRes.reason,
        new RegExp(`metadata\\.${fieldName} must be a non-empty string`),
      );
    }

    const validJourneyData = buildJourneyReportPayload();
    const validJourneyExtracted = extractJourneyReportResponse(validJourneyData);
    assert.equal(validJourneyExtracted.error, undefined);
    assert.equal(validJourneyExtracted.metadata?.headline, validJourneyData.headline);
    assert.equal(validJourneyExtracted.metadata?.journeyArc, validJourneyData.journeyArc);
    assert.equal(
      assertFm27AnalystContract(validJourneyExtracted.output, {
        vars: { endpoint: 'journey-report' },
        providerResponse: validJourneyExtracted,
      }).pass,
      true,
    );

    for (const [fieldName, badValue] of [
      ['headline', ''],
      ['headline', '   \t\n  '],
      ['journeyArc', ''],
      ['journeyArc', '   \t\n  '],
    ]) {
      const badJourneyPayload = { ...validJourneyData, [fieldName]: badValue };
      const extracted = extractJourneyReportResponse(badJourneyPayload);
      assert.match(
        String(extracted.error ?? ''),
        /Missing or empty headline\/journeyArc/,
        `Expected extractJourneyReportResponse to reject blank ${fieldName}`,
      );
      const contractRes = assertFm27AnalystContract('Valid journey output', {
        vars: { endpoint: 'journey-report' },
        providerResponse: {
          metadata: {
            ...validJourneyExtracted.metadata,
            [fieldName]: badValue,
          },
        },
      });
      assert.equal(
        contractRes.pass,
        false,
        `Expected assertFm27AnalystContract to reject blank ${fieldName}`,
      );
      assert.match(
        contractRes.reason,
        new RegExp(`metadata\\.${fieldName} must be a non-empty string`),
      );
    }

    // R829: Direct negative & positive gates for non-match matchFields, config.endpoint resolution,
    // default £ currency guardrails, and parameterized buildZelzateEvalSaveState currency.
    const unexpectedNonMatchFieldsRes = assertFm27AnalystContract('Valid answer', {
      vars: { endpoint: 'tactical-chat' },
      providerResponse: {
        metadata: {
          ...validTacticalMetadata,
          isMatchResult: false,
          matchFields: {
            opponent: 'Patro Eisden',
            score: '2 - 1',
            venue: 'H',
            result: 'W',
          },
        },
      },
    });
    assert.equal(unexpectedNonMatchFieldsRes.pass, false);
    assert.match(
      unexpectedNonMatchFieldsRes.reason,
      /Unexpected metadata\.matchFields emitted when metadata\.isMatchResult is false/,
    );

    const malformedNonMatchFieldsRes = assertFm27AnalystContract('Valid answer', {
      vars: { endpoint: 'tactical-chat' },
      providerResponse: {
        metadata: {
          ...validTacticalMetadata,
          isMatchResult: false,
          matchFields: {
            opponent: '',
            score: '2 - 1',
            venue: 'Home',
            result: 'Win',
          },
        },
      },
    });
    assert.equal(malformedNonMatchFieldsRes.pass, false);
    assert.match(malformedNonMatchFieldsRes.reason, /Unexpected metadata\.matchFields/);
    assert.match(malformedNonMatchFieldsRes.reason, /metadata\.matchFields\.opponent/);

    const nonObjectNonMatchFieldsRes = assertFm27AnalystContract('Valid answer', {
      vars: { endpoint: 'tactical-chat' },
      providerResponse: {
        metadata: {
          ...validTacticalMetadata,
          isMatchResult: false,
          matchFields: 'malformed',
        },
      },
    });
    assert.equal(nonObjectNonMatchFieldsRes.pass, false);
    assert.match(nonObjectNonMatchFieldsRes.reason, /metadata\.matchFields must be a valid object/);

    // Parity with parseAnalystChatResponse: { isMatchResult: false, matchFields: null } must pass
    const nullNonMatchFieldsRes = assertFm27AnalystContract('Valid answer', {
      vars: { endpoint: 'tactical-chat' },
      providerResponse: {
        metadata: {
          ...validTacticalMetadata,
          isMatchResult: false,
          matchFields: null,
        },
      },
    });
    assert.equal(
      nullNonMatchFieldsRes.pass,
      true,
      `Expected { isMatchResult: false, matchFields: null } to pass contract assertion, got: ${nullNonMatchFieldsRes.reason}`,
    );

    // matchFields.formation must be a non-empty string when provided and non-null
    for (const validFormation of [undefined, null, '4-2-3-1 DM AM Wide']) {
      const validFormationRes = assertFm27AnalystContract('Valid answer', {
        vars: { endpoint: 'tactical-chat', allowMatchResult: true },
        providerResponse: {
          metadata: {
            ...validTacticalMetadata,
            isMatchResult: true,
            matchFields: {
              opponent: 'Patro Eisden',
              score: '2 - 1',
              venue: 'H',
              result: 'W',
              ...(validFormation !== undefined ? { formation: validFormation } : {}),
            },
          },
        },
      });
      assert.equal(
        validFormationRes.pass,
        true,
        `Expected matchFields.formation=${JSON.stringify(validFormation)} to pass contract assertion`,
      );
    }
    for (const invalidFormation of [433, '', '   ', true, ['4-3-3'], { shape: '4-3-3' }]) {
      const invalidFormationRes = assertFm27AnalystContract('Valid answer', {
        vars: { endpoint: 'tactical-chat', allowMatchResult: true },
        providerResponse: {
          metadata: {
            ...validTacticalMetadata,
            isMatchResult: true,
            matchFields: {
              opponent: 'Patro Eisden',
              score: '2 - 1',
              venue: 'H',
              result: 'W',
              formation: invalidFormation,
            },
          },
        },
      });
      assert.equal(
        invalidFormationRes.pass,
        false,
        `Expected matchFields.formation=${JSON.stringify(invalidFormation)} to fail contract assertion`,
      );
      assert.match(
        invalidFormationRes.reason,
        /metadata\.matchFields\.formation must be a non-empty string when provided/,
      );
    }

    // config.endpoint resolution when vars.endpoint is omitted
    const configEndpointDebriefPass = assertFm27AnalystContract(validDebriefExtracted.output, {
      vars: {},
      config: { endpoint: 'match-debrief' },
      providerResponse: validDebriefExtracted,
    });
    assert.equal(configEndpointDebriefPass.pass, true);

    const configEndpointDebriefFail = assertFm27AnalystContract(validDebriefExtracted.output, {
      vars: {},
      provider: { config: { endpoint: 'match-debrief' } },
      providerResponse: {
        metadata: {
          ...validDebriefExtracted.metadata,
          primaryTacticalFlaws: [],
        },
      },
    });
    assert.equal(configEndpointDebriefFail.pass, false);
    assert.match(
      configEndpointDebriefFail.reason,
      /FM27 Analyst contract violations \(match-debrief\).*primaryTacticalFlaws/,
    );

    const configEndpointJourneyPass = assertFm27AnalystContract(validJourneyExtracted.output, {
      vars: {},
      provider: { config: { endpoint: 'journey-report' } },
      providerResponse: validJourneyExtracted,
    });
    assert.equal(configEndpointJourneyPass.pass, true);

    // Default £ guardrail enforcement when vars.currencySymbol is omitted
    const defaultGbpChatFail = assertFm27AccuracyGuardrails(
      'KVV Zelzate should keep €500K in reserve for winter wages.',
      { vars: {} },
    );
    assert.equal(defaultGbpChatFail.pass, false);
    assert.match(defaultGbpChatFail.reason, /foreign currency symbol "€"/i);

    const defaultGbpJourneyFail = assertFm27AccuracyGuardrails(
      'Club balance improved by €500K across the autumn run.',
      { vars: { endpoint: 'journey-report' } },
    );
    assert.equal(defaultGbpJourneyFail.pass, false);
    assert.match(defaultGbpJourneyFail.reason, /foreign currency symbol "€"/i);

    const explicitOnlyDebriefPass = assertFm27AccuracyGuardrails(
      'SC Freiburg controlled the match despite a €500K wage rise.',
      { vars: { endpoint: 'match-debrief' } },
    );
    assert.equal(explicitOnlyDebriefPass.pass, true);

    const emptyCurrencyUnloadedPass = assertFm27AccuracyGuardrails(
      'No save is loaded yet, so €500K is an illustrative example only.',
      { vars: { currencySymbol: '' } },
    );
    assert.equal(emptyCurrencyUnloadedPass.pass, true);

    // Parameterized buildZelzateEvalSaveState currency & compiled context integrity
    const { buildLiveTacticalAnalystContext } =
      await import('../src/utils/tacticalAnalystContext.ts');
    const { diagnoseTacticalAnalystPayload } = await import('../src/utils/analystPayload.ts');
    const { VERIFIED_FMSAVE_BASELINE } = await import('../src/utils/fm27SaveCompatibility.ts');

    const defaultGbpFixture = buildZelzateEvalSaveState();
    assert.equal(defaultGbpFixture.balance, '-£631K');
    assert.equal(defaultGbpFixture.hydratedFmSave.decodedPayload.meta.currency, 'GBP');
    assert.equal(defaultGbpFixture.hydratedFmSave.decodedPayload.meta.currencySymbol, '£');
    assert.equal(
      defaultGbpFixture.hydratedFmSave.decodedPayload.meta.fmsaveVersion,
      VERIFIED_FMSAVE_BASELINE,
    );
    assert.ok(
      Array.isArray(defaultGbpFixture.hydratedFmSave.decodedPayload.tactics) &&
        defaultGbpFixture.hydratedFmSave.decodedPayload.tactics.length > 0,
      'Expected default Zelzate fixture to include decodedPayload.tactics',
    );

    const defaultDiagnostics = diagnoseTacticalAnalystPayload(defaultGbpFixture);
    assert.equal(
      defaultDiagnostics.requiredData.squadRoleFits.lastTacticSectionPresent,
      true,
      'Expected diagnoseTacticalAnalystPayload(buildZelzateEvalSaveState()) to report lastTacticSectionPresent: true',
    );
    assert.equal(
      defaultDiagnostics.requiredData.squadRoleFits.decodedIpRoles,
      11,
      'Expected 11 decoded IP starter roles in default Zelzate tactic blueprint',
    );
    assert.equal(
      defaultDiagnostics.requiredData.squadRoleFits.decodedOopRoles,
      11,
      'Expected 11 decoded OOP starter roles in default Zelzate tactic blueprint',
    );
    assert.equal(
      defaultDiagnostics.limits.withinLiveLimit,
      true,
      `Expected compiled Zelzate context (${defaultDiagnostics.limits.liveContextChars} chars) to stay within live 15,500-char limit`,
    );
    assert.equal(
      defaultDiagnostics.limits.withinServerLimit,
      true,
      `Expected compiled Zelzate context (${defaultDiagnostics.limits.liveContextChars} chars) to stay within server 18,000-char limit`,
    );
    assert.equal(
      defaultDiagnostics.limits.wasTrimmed,
      false,
      'Expected compiled Zelzate context to require zero brute-force trimming',
    );
    assert.equal(
      defaultDiagnostics.passed,
      true,
      `Expected default Zelzate payload diagnostics to pass cleanly, got warnings: ${defaultDiagnostics.warnings.join(' | ')}`,
    );

    const compiledDefaultContext = buildLiveTacticalAnalystContext(defaultGbpFixture);
    assert.ok(
      compiledDefaultContext.includes('LAST GAME / ACTIVE SAVE TACTIC BLUEPRINT'),
      'Expected compiled default Zelzate context to emit LAST GAME / ACTIVE SAVE TACTIC BLUEPRINT',
    );
    assert.ok(
      compiledDefaultContext.includes('Save compatibility: FM27 27.2.0 / 27.2.1 · 27.2.1+2536568'),
      'Expected compiled Zelzate context to report verified 27.2.1+2536568 compatibility',
    );
    assert.ok(
      compiledDefaultContext.includes('Level: verified'),
      'Expected compiled Zelzate context to report Level: verified',
    );
    assert.ok(
      compiledDefaultContext.includes(
        'Captaincy: Captain: Bram De Smet · Vice-Captain: René Vanden Borre',
      ),
      'Expected compiled Zelzate context to include decoded captaincy',
    );
    assert.ok(
      compiledDefaultContext.includes('Promised "Star Player" vs 62% mins (450m)'),
      'Expected compiled Zelzate context to include valid numeric promise audits',
    );
    for (const shortlistToken of [
      'Soren De Backer(DM, M (C),',
      'Milan Van Acker(D (C),',
      'Ilias Benali(AM (R), ST (C),',
    ]) {
      assert.ok(
        compiledDefaultContext.includes(shortlistToken),
        `Expected compiled Zelzate context to include shortlist position "${shortlistToken}"`,
      );
    }
    for (const forbiddenToken of ['Build not recognised', 'Level: unsupported', 'build unknown']) {
      assert.equal(
        compiledDefaultContext.includes(forbiddenToken),
        false,
        `Expected compiled Zelzate context to omit "${forbiddenToken}"`,
      );
    }
    assert.doesNotMatch(
      compiledDefaultContext,
      /\bundefined\b/,
      'Expected compiled Zelzate context to contain zero literal "undefined" tokens',
    );

    // Composable partial-save fixture presets & flags
    assert.ok(
      Object.hasOwn(ZELZATE_FIXTURE_PRESETS, 'no-finances') &&
        Object.hasOwn(ZELZATE_FIXTURE_PRESETS, 'no-fixtures') &&
        Object.hasOwn(ZELZATE_FIXTURE_PRESETS, 'no-tactics'),
      'Expected composable partial-save presets (no-finances, no-fixtures, no-tactics)',
    );
    const noFinancesFixture = buildZelzateEvalSaveState({ fixturePreset: 'no-finances' });
    assert.equal(noFinancesFixture.balance, '--');
    assert.equal(noFinancesFixture.wageSpend, '--');
    assert.equal(noFinancesFixture.hydratedFmSave.decodedPayload.finances, undefined);
    const compiledNoFinances = buildLiveTacticalAnalystContext(noFinancesFixture);
    assert.ok(
      compiledNoFinances.includes('Finances: Bal -- | Player Wage Bill --'),
      'Expected no-finances partial fixture to omit balance and wage bill figures',
    );
    assert.ok(
      compiledNoFinances.includes('LAST GAME / ACTIVE SAVE TACTIC BLUEPRINT'),
      'Expected no-finances partial fixture to preserve decoded tactic blueprint',
    );
    assert.doesNotMatch(compiledNoFinances, /\bundefined\b/);

    const noFixturesFixture = buildZelzateEvalSaveState({ fixturePreset: 'no-fixtures' });
    assert.equal(noFixturesFixture.nextFixture, '--');
    assert.equal(noFixturesFixture.hydratedFmSave.decodedPayload.upcomingFixtures, undefined);
    const compiledNoFixtures = buildLiveTacticalAnalystContext(noFixturesFixture);
    assert.ok(
      compiledNoFixtures.includes('Next: --'),
      'Expected no-fixtures partial fixture to omit next opponent',
    );
    assert.equal(
      compiledNoFixtures.includes('Upcoming:'),
      false,
      'Expected no-fixtures partial fixture to omit Upcoming schedule line',
    );
    assert.doesNotMatch(compiledNoFixtures, /\bundefined\b/);

    const noTacticsFixture = buildZelzateEvalSaveState({ fixturePreset: 'no-tactics' });
    assert.equal(noTacticsFixture.hydratedFmSave.decodedPayload.tactics, undefined);
    const compiledNoTactics = buildLiveTacticalAnalystContext(noTacticsFixture);
    assert.equal(
      compiledNoTactics.includes('LAST GAME / ACTIVE SAVE TACTIC BLUEPRINT'),
      false,
      'Expected no-tactics partial fixture to omit LAST GAME / ACTIVE SAVE TACTIC BLUEPRINT',
    );
    assert.doesNotMatch(compiledNoTactics, /\bundefined\b/);

    const composedPartialFixture = buildZelzateEvalSaveState({
      fixturePreset: 'no-finances,no-tactics',
      includeUpcomingFixtures: false,
    });
    assert.equal(composedPartialFixture.hydratedFmSave.decodedPayload.finances, undefined);
    assert.equal(composedPartialFixture.hydratedFmSave.decodedPayload.upcomingFixtures, undefined);
    assert.equal(composedPartialFixture.hydratedFmSave.decodedPayload.tactics, undefined);

    // Opt-in composable squad edge-case presets (injured, fatigued, loaned-out, trialist)
    assert.equal(
      defaultGbpFixture.players.length,
      18,
      `Expected default Zelzate fixture to remain unchanged at 18 players, got ${defaultGbpFixture.players.length}`,
    );
    for (const presetName of [
      'with-injured',
      'with-fatigued',
      'with-loaned-out',
      'with-trialist',
      'medical-fatigue',
      'loan-trialist',
      'squad-edge-cases',
    ]) {
      assert.ok(
        Object.hasOwn(ZELZATE_FIXTURE_PRESETS, presetName),
        `Expected ZELZATE_FIXTURE_PRESETS to expose opt-in preset "${presetName}"`,
      );
    }

    const medicalFatigueFixture = buildZelzateEvalSaveState({ fixturePreset: 'medical-fatigue' });
    assert.ok(
      medicalFatigueFixture.players.some((p) => p.status === 'Injured'),
      'Expected medical-fatigue preset to include at least one injured player',
    );
    assert.ok(
      medicalFatigueFixture.players.some(
        (p) => p.status !== 'Injured' && typeof p.condition === 'number' && p.condition < 80,
      ),
      'Expected medical-fatigue preset to include at least one fatigued player (condition < 80)',
    );
    assert.ok(
      Array.isArray(medicalFatigueFixture.hydratedFmSave.decodedPayload.activeInjuries) &&
        medicalFatigueFixture.hydratedFmSave.decodedPayload.activeInjuries.length >= 1,
      'Expected medical-fatigue preset to populate decodedPayload.activeInjuries',
    );

    const loanTrialistFixture = buildZelzateEvalSaveState({ fixturePreset: 'loan-trialist' });
    assert.ok(
      loanTrialistFixture.players.some((p) => p.isLoanedOut === true),
      'Expected loan-trialist preset to include at least one loaned-out player',
    );
    assert.ok(
      loanTrialistFixture.players.some((p) => p.onTrial === true),
      'Expected loan-trialist preset to include at least one trialist player',
    );

    const allSquadEdgesFixture = buildZelzateEvalSaveState({ fixturePreset: 'squad-edge-cases' });
    assert.equal(allSquadEdgesFixture.players.length, 22);
    const composedSquadEdgesFixture = buildZelzateEvalSaveState({
      fixturePreset: 'with-injured,with-fatigued,with-loaned-out,with-trialist',
    });
    assert.equal(composedSquadEdgesFixture.players.length, 22);

    for (const [label, fixtureState] of [
      ['medical-fatigue', medicalFatigueFixture],
      ['loan-trialist', loanTrialistFixture],
      ['squad-edge-cases', allSquadEdgesFixture],
      ['composed-squad-edges', composedSquadEdgesFixture],
    ]) {
      const playerIds = fixtureState.players.map((p) => p.id);
      const playerUids = fixtureState.players.map((p) => p.uid);
      const playerNumbers = fixtureState.players.map((p) => p.number);
      assert.equal(
        new Set(playerIds).size,
        playerIds.length,
        `Expected ${label} fixture players to have unique id values`,
      );
      assert.equal(
        new Set(playerUids).size,
        playerUids.length,
        `Expected ${label} fixture players to have unique uid values`,
      );
      assert.equal(
        new Set(playerNumbers).size,
        playerNumbers.length,
        `Expected ${label} fixture players to have unique shirt number values`,
      );
      const compiledPresetContext = buildLiveTacticalAnalystContext(fixtureState);
      if (label === 'medical-fatigue' || label === 'squad-edge-cases') {
        assert.ok(
          compiledPresetContext.includes('Jens Peeters'),
          `Expected ${label} compiled context to retain Jens Peeters`,
        );
        assert.ok(
          compiledPresetContext.includes('Kobe Verstraeten'),
          `Expected ${label} compiled context to include Kobe Verstraeten`,
        );
      }
      assert.doesNotMatch(
        compiledPresetContext,
        /\bundefined\b/,
        `Expected ${label} compiled context to contain zero literal "undefined" tokens`,
      );
      const presetDiag = diagnoseTacticalAnalystPayload(fixtureState);
      assert.equal(
        presetDiag.limits.withinLiveLimit,
        true,
        `Expected ${label} compiled context (${presetDiag.limits.liveContextChars} chars) to stay within live 15,500-char limit`,
      );
      assert.equal(
        presetDiag.limits.wasTrimmed,
        false,
        `Expected ${label} compiled context to require zero brute-force trimming`,
      );
      assert.equal(
        presetDiag.passed,
        true,
        `Expected ${label} payload diagnostics to pass cleanly, got warnings: ${presetDiag.warnings.join(' | ')}`,
      );
    }

    // Canonical FM27 role catalog parity across fixture, decoded tactics, promptfooconfig, and tactic-free assert
    assert.equal(
      FM27_CANONICAL_ROLE_NAMES.length,
      68,
      `Expected 68 unique canonical FM27 roles, got ${FM27_CANONICAL_ROLE_NAMES.length}`,
    );
    assert.equal(
      FM27_GENERIC_POSITION_ROLE_NAMES.length,
      5,
      `Expected 5 generic position nouns in FM27_GENERIC_POSITION_ROLE_NAMES, got ${FM27_GENERIC_POSITION_ROLE_NAMES.length}`,
    );
    assert.equal(
      FM27_MULTI_WORD_ROLE_NAMES.length,
      63,
      `Expected 63 specific canonical FM27 roles in FM27_MULTI_WORD_ROLE_NAMES, got ${FM27_MULTI_WORD_ROLE_NAMES.length}`,
    );
    const canonicalRoleSet = new Set(FM27_CANONICAL_ROLE_NAMES);
    for (const player of defaultGbpFixture.players) {
      if (player.ipRole) {
        assert.ok(
          canonicalRoleSet.has(player.ipRole),
          `Expected fixture player ${player.name} ipRole "${player.ipRole}" to be in fm27Roles.json`,
        );
      }
      if (player.oopRole) {
        assert.ok(
          canonicalRoleSet.has(player.oopRole),
          `Expected fixture player ${player.name} oopRole "${player.oopRole}" to be in fm27Roles.json`,
        );
      }
    }
    for (const slot of defaultGbpFixture.hydratedFmSave.decodedPayload.tactics[0].slots) {
      assert.ok(
        canonicalRoleSet.has(slot.inPossessionRole),
        `Expected decoded tactic slot ${slot.slotIndex} inPossessionRole "${slot.inPossessionRole}" to be in fm27Roles.json`,
      );
      assert.ok(
        canonicalRoleSet.has(slot.outOfPossessionRole),
        `Expected decoded tactic slot ${slot.slotIndex} outOfPossessionRole "${slot.outOfPossessionRole}" to be in fm27Roles.json`,
      );
    }
    const zelzateFixtureSource = readFileSync(
      path.join(EVAL_DIR, 'fixtures', 'zelzate-save-state.mjs'),
      'utf8',
    );
    const promptfooYamlSource = readFileSync(PROMPTFOO_CONFIG, 'utf8');
    assert.equal(
      zelzateFixtureSource.includes('Pressing Centre Forward'),
      false,
      'Expected zero occurrences of non-canonical Pressing Centre Forward in zelzate-save-state.mjs',
    );
    assert.equal(
      promptfooYamlSource.includes('Pressing Centre Forward'),
      false,
      'Expected zero occurrences of non-canonical Pressing Centre Forward in promptfooconfig.yaml',
    );
    assert.equal(
      promptfooYamlSource.includes('0.18.6'),
      false,
      'Expected zero stale 0.18.6 fmsaveVersion overrides in promptfooconfig.yaml',
    );

    const beerschotCase = tests[beerschotDebriefCaseIndex];
    const heistDebriefCaseIndex = tests.findIndex(
      (t) =>
        t?.vars?.endpoint === 'match-debrief' && t?.vars?.matchSummary?.opponent === 'KSK Heist',
    );
    assert.ok(
      heistDebriefCaseIndex >= 0,
      'Expected KSK Heist tactic-free match-debrief case in promptfooconfig.yaml',
    );
    for (const [label, testCase] of [
      ['Beerschot', beerschotCase],
      ['KSK Heist', tests[heistDebriefCaseIndex]],
    ]) {
      assert.ok(
        Array.isArray(testCase?.assert) &&
          testCase.assert.some(
            (a) => a?.type === 'javascript' && a?.value === 'file://./fm27-tactic-free-assert.mjs',
          ),
        `Expected ${label} tactic-free debrief test to invoke file://./fm27-tactic-free-assert.mjs`,
      );
    }
    for (const preset of [
      'no-finances',
      'no-fixtures',
      'no-tactics',
      'medical-fatigue',
      'loan-trialist',
    ]) {
      assert.ok(
        tests.some((t) => t?.vars?.fixturePreset === preset),
        `Expected promptfooconfig.yaml to include an eval case with fixturePreset: '${preset}'`,
      );
    }
    assert.ok(
      tests.some(
        (t) =>
          t?.vars?.endpoint === 'match-debrief' &&
          typeof t?.vars?.matchSummary?.managerNote === 'string' &&
          t.vars.matchSummary.managerNote.trim().length > 0,
      ),
      'Expected promptfooconfig.yaml to include a match-debrief eval case supplying matchSummary.managerNote',
    );

    assert.equal(
      assertFm27TacticFreeDebrief(
        'KVV Zelzate lost 0-1 at Beerschot after losing the xG battle 0.74 to 1.62 with 43% possession.',
        {
          providerResponse: {
            metadata: {
              primaryTacticalFlaws: ['Low 43% possession left the attack isolated.'],
              subOptimalRoleCombinations: ['Transitions lacked central progression support.'],
              inGameAdjustmentRecommendations: ['Tighten compactness away from home.'],
            },
          },
        },
      ).pass,
      true,
      'Expected metric-only debrief to pass fm27-tactic-free-assert.mjs',
    );
    assert.equal(
      assertFm27TacticFreeDebrief('the goalkeeper made 5 saves in the second half.', {}).pass,
      true,
      'Expected lowercase generic position noun "the goalkeeper made 5 saves" to pass fm27-tactic-free-assert.mjs',
    );
    for (const genericRole of FM27_GENERIC_POSITION_ROLE_NAMES) {
      assert.equal(
        assertFm27TacticFreeDebrief(
          `our ${genericRole.toLowerCase()} stayed compact during the final ten minutes.`,
          {},
        ).pass,
        true,
        `Expected lowercase generic position noun "${genericRole.toLowerCase()}" to pass fm27-tactic-free-assert.mjs`,
      );
    }
    for (const roleVariant of [
      'poacher',
      'half-back',
      'half back',
      'Deep Lying Playmaker',
      'Inside Forwards',
      'Box to Box Midfielders',
    ]) {
      const variantCheck = assertFm27TacticFreeDebrief(
        `Beerschot targeted our ${roleVariant} in transition.`,
        {},
      );
      assert.equal(
        variantCheck.pass,
        false,
        `Expected fm27-tactic-free-assert.mjs to reject role variant "${roleVariant}"`,
      );
    }
    for (const roleName of FM27_CANONICAL_ROLE_NAMES) {
      const roleCheck = assertFm27TacticFreeDebrief(
        `Beerschot exploited the ${roleName} space in transition.`,
        {},
      );
      assert.equal(
        roleCheck.pass,
        false,
        `Expected fm27-tactic-free-assert.mjs to reject canonical role "${roleName}"`,
      );
    }
    assert.equal(
      assertFm27TacticFreeDebrief('The ball-playing goalkeeper distribution was rushed.', {}).pass,
      false,
      'Expected multi-word canonical role "ball-playing goalkeeper" to fail case-insensitively',
    );
    assert.equal(
      assertFm27TacticFreeDebrief('Metric-only summary.', {
        providerResponse: {
          metadata: {
            subOptimalRoleCombinations: ['Overlapping Centre-Back recovery lagged.'],
          },
        },
      }).pass,
      false,
      'Expected fm27-tactic-free-assert.mjs to reject canonical role in metadata arrays',
    );
    assert.equal(
      assertFm27TacticFreeDebrief('Beerschot broke through the (OOP) block.', {}).pass,
      false,
      'Expected fm27-tactic-free-assert.mjs to reject (OOP) phase marker',
    );
    assert.equal(
      assertFm27TacticFreeDebrief('Beerschot pressed the (IP) build-up.', {}).pass,
      false,
      'Expected fm27-tactic-free-assert.mjs to reject (IP) phase marker',
    );
    assert.equal(
      assertFm27TacticFreeDebrief('Zelzate struggled in OOP transitions after the break.', {}).pass,
      false,
      'Expected fm27-tactic-free-assert.mjs to reject standalone uppercase OOP marker',
    );
    assert.equal(
      assertFm27TacticFreeDebrief('The draw does not require an IP overhaul.', {}).pass,
      false,
      'Expected fm27-tactic-free-assert.mjs to reject standalone uppercase IP marker',
    );
    assert.equal(
      assertFm27TacticFreeDebrief('Zelzate struggled in a 4-3-3 shape.', {}).pass,
      false,
      'Expected fm27-tactic-free-assert.mjs to reject invented formation',
    );

    const eurFixture = buildZelzateEvalSaveState({ currencySymbol: '€' });
    assert.equal(eurFixture.balance, '-€631K');
    assert.equal(eurFixture.wageSpend, '€8.66K/wk (Cap €9.50K/wk)');
    assert.equal(eurFixture.hydratedFmSave.balanceLabel, '-€631K');
    assert.equal(eurFixture.hydratedFmSave.wageComplianceLabel, '€8.66K/wk / €9.50K/wk');
    assert.equal(eurFixture.hydratedFmSave.decodedPayload.meta.currency, 'EUR');
    assert.equal(eurFixture.hydratedFmSave.decodedPayload.meta.currencySymbol, '€');
    assert.equal(
      eurFixture.hydratedFmSave.recruitmentTargets.every(
        (t) => typeof t.primaryPosition === 'string' && typeof t.transferValue === 'number',
      ),
      true,
    );
    const compiledEurContext = buildLiveTacticalAnalystContext(eurFixture);
    assert.equal(
      compiledEurContext.includes('£'),
      false,
      'Expected compiled EUR Zelzate context to contain zero £ currency leaks',
    );

    const usdFixture = buildZelzateEvalSaveState({ currencySymbol: '$' });
    assert.equal(usdFixture.balance, '-$631K');
    assert.equal(usdFixture.hydratedFmSave.decodedPayload.meta.currency, 'USD');
    assert.equal(usdFixture.hydratedFmSave.decodedPayload.meta.currencySymbol, '$');
    const compiledUsdContext = buildLiveTacticalAnalystContext(usdFixture);
    assert.equal(
      compiledUsdContext.includes('£'),
      false,
      'Expected compiled USD Zelzate context to contain zero £ currency leaks',
    );

    // R972 regression checks: EUR Loan Watch + clubMatchesPlayed, decodedPayload.loansOut,
    // hydratedFmSave.recruitmentTargets fallback, and condition: 0 -> C?% across War Room XI / Squad Profiles.
    const r972Fixture = buildZelzateEvalSaveState({ currencySymbol: '€' });
    const r972BaseGk = r972Fixture.players[0];
    const r972BaseMid = r972Fixture.players[1] ?? r972Fixture.players[0];
    const r972IncomingLoan = {
      ...r972BaseMid,
      id: 'r972-eval-in-loan',
      uid: 91701,
      name: 'Marco Borrowed',
      position: 'M (C)',
      onLoan: true,
      minutes: 90,
      apps: '2',
      wagePw: 30_000,
      condition: 0,
      loanDetails: {
        parentClub: 'FC Porto',
        parentClubUid: 550,
        loanEnd: '30/06/2027',
        loanMonthsLeft: 4,
        parentWagePw: 30_000,
        borrowerWagePw: 15_000,
        wageSharePct: 50,
      },
    };
    const r972ZeroCondGk = {
      ...r972BaseGk,
      id: 'r972-eval-zero-gk',
      uid: 91702,
      name: 'Jan Keeper',
      position: 'GK',
      condition: 0,
    };
    const r972Matches = Array.from({ length: 15 }, (_, idx) => ({
      id: `r972-eval-m-${idx + 1}`,
      date: `${String((idx % 20) + 1).padStart(2, '0')}/${idx < 8 ? '08' : '09'}/2027`,
      competition: 'League',
      opponent: `Rival ${idx + 1}`,
      venue: idx % 2 === 0 ? 'H' : 'A',
      score: '2-1',
      result: 'W',
      xGFor: 1.5,
      xGAgainst: 0.9,
      possession: 53,
      shots: 11,
      shotsOnTarget: 4,
      formation: '4-3-3 DM Wide',
    }));
    const r972HydratedOnlyTarget = {
      uid: 91799,
      name: 'Target Striker',
      position: 'ST (C)',
      primaryPosition: 'ST (C)',
      age: 22,
      club: 'Standard Liege',
      nation: 'BEL',
      ability: 3.5,
      potential: 4.5,
      wagePw: 9_000,
      marketValue: 2_500_000,
      askingPrice: 3_000_000,
      expires: '30/06/2028',
      attributes: { ...r972BaseMid.attributes, finishing: 16, pace: 15, composure: 15 },
    };
    const r972DecodedOnlyLoanOut = {
      uid: 91750,
      name: 'Tomas LoanedOut',
      position: 'ST (C)',
      age: 20,
      loanClub: 'KV Kortrijk',
      apps: 12,
      minutes: 950,
      goals: 6,
      assists: 2,
      avgRating: 7.21,
      loanEnd: '30/06/2027',
      contractEnd: '30/06/2030',
      wagePw: 8_000,
      borrowerWagePw: 5_000,
    };
    const r972EvalState = {
      ...r972Fixture,
      players: [r972ZeroCondGk, ...r972Fixture.players.slice(1), r972IncomingLoan],
      matches: r972Matches,
      hydratedFmSave: {
        ...r972Fixture.hydratedFmSave,
        loansOut: null,
        recruitmentTargets: [r972HydratedOnlyTarget],
        decodedPayload: {
          ...r972Fixture.hydratedFmSave.decodedPayload,
          loansOut: [r972DecodedOnlyLoanOut],
          recruitmentTargets: undefined,
        },
      },
      userQuery: 'Review our shortlist Target Striker and loan watch summary',
    };
    const r972Ctx = buildLiveTacticalAnalystContext(r972EvalState);
    assert.equal(
      r972Ctx.includes('£'),
      false,
      'Expected R972 EUR context to contain zero £ currency leaks in Loan Watch',
    );
    assert.match(
      r972Ctx,
      /Loan Watch: 1 out/,
      'Expected R972 context to include outgoing loan stored only in decodedPayload.loansOut',
    );
    assert.match(
      r972Ctx,
      /Underused/,
      'Expected R972 EUR 15-match Loan Watch to classify low-minutes incoming loan as Underused',
    );
    assert.match(
      r972Ctx,
      /Target Striker/,
      'Expected R972 context to include shortlist target stored only in hydratedFmSave.recruitmentTargets',
    );
    assert.equal(
      r972Ctx.includes('C0%'),
      false,
      'Expected R972 context to replace undecoded condition: 0 sentinels with C?%',
    );

    const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);
    console.log(
      `ok: analyst eval offline smoke passed in ${elapsedSec}s (createApp() + topic-aware offline GeminiService stub, ${tests.length} cases -> ${expectedMatrixEvalCount} scoped matrix evals across tactical-chat, match-debrief, and journey-report with forwarded payload & negative failure gates)`,
    );
  } finally {
    await new Promise((resolve) => server.close(() => resolve()));
    unregisterTsx();
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
