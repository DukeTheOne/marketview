import { useState } from 'react';
import type { InfoHubSection } from '../../core/schemas/macro';
import type { MacroStore } from '../../core/stores/macroStore';
import { MacroDashboardView } from './MacroDashboardView';

export interface InfoHubViewProps {
  macroStore: MacroStore;
  onBackToChart: () => void;
}

/**
 * Full-canvas Info Hub container.
 * Structured around InfoHubSection ('economy' in v1; future milestones can add 'news'
 * cleanly without altering App.tsx layout).
 */
export function InfoHubView({ macroStore, onBackToChart }: InfoHubViewProps) {
  const [activeSection] = useState<InfoHubSection>('economy');

  return (
    <div
      data-testid="info-hub-view"
      className="flex flex-1 min-w-0 flex-col overflow-hidden bg-slate-950"
    >
      {activeSection === 'economy' && (
        <MacroDashboardView
          macroStore={macroStore}
          onBackToChart={onBackToChart}
        />
      )}
    </div>
  );
}
