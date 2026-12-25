import React from 'react';
import { BookOpen } from 'lucide-react';
import { PLAYBOOK_V2_REFERENCE_RULES } from '../../data/matchAndTacticsData';
import { PersonalPlaybookManager } from '../playbook/PersonalPlaybookManager';

export const KnowledgeBasePlaybookTab: React.FC = () => (
  <div className="space-y-3" data-default-rules={PLAYBOOK_V2_REFERENCE_RULES.length}>
    <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 space-y-1">
      <div className="flex items-center gap-2 text-xs font-bold text-amber-200">
        <BookOpen aria-hidden="true" className="h-4 w-4 text-amber-300" />
        Personal Playbook — Manager Rules &amp; Preferences
      </div>
      <p className="text-xs text-amber-100 leading-relaxed">
        Rules here reflect personal tactical preferences and custom club templates rather than
        developer-verified FM27 mechanics. The AI Analyst receives these separately in its Personal
        Playbook block.
      </p>
    </div>
    <PersonalPlaybookManager />
  </div>
);
