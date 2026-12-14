import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Activity,
  Bell,
  BellRing,
  BookOpen,
  ChevronDown,
  Cloud,
  CloudOff,
  Database,
  Landmark,
  Newspaper,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  X,
} from 'lucide-react';
import type { AlertCondition, PriceAlert } from '../../core/schemas/alert';
import {
  PRIMARY_TIMEFRAMES,
  type TickerQuote,
  type Timeframe,
  type WorkspaceViewMode,
} from '../../core/schemas/market';
import {
  ProviderSettingsPopover,
  type LivePollIntervalSec,
  type ProviderMode,
} from '../providers/ProviderSettingsPopover';
import { KeyboardShortcutsPopover } from '../shortcuts/KeyboardShortcutsPopover';
import {
  CloudSyncPopover,
  type EntityCounts,
} from '../sync/CloudSyncPopover';
import type {
  CloudAuthSession,
  CloudSyncStatus,
  FirebaseConfig,
} from '../../core/sync/firebaseSync';
import {
  DEFAULT_USER_PREFERENCES,
  type UserPreferences,
} from '../../core/schemas/preferences';

const TIMEFRAMES: readonly Timeframe[] = PRIMARY_TIMEFRAMES;

export interface TopHeaderBarAlertsPopoverSlotProps {
  isOpen: boolean;
  activeTicker: string;
  currentPrice: number | undefined;
  alerts: PriceAlert[];
  lastTriggeredAlertIds: string[];
  onClose: () => void;
  onCreateAlert: (input: {
    ticker: string;
    targetPrice: number;
    condition: AlertCondition;
    note?: string;
  }) => void;
  onDismissAlert: (id: string) => void;
  onRearmAlert: (id: string) => void;
  onDeleteAlert: (id: string) => void;
  onClearTriggeredBanner?: () => void;
}

export interface ProviderStatusMeta {
  status: 'live' | 'demo' | 'error';
  label: string;
  dotClass: string;
  tooltip: string;
}

export function resolveProviderStatusMeta(
  providerMode: ProviderMode,
  providerId: string,
  marketError?: string | null
): ProviderStatusMeta {
  const isDemoOnly =
    providerMode === 'demo' ||
    providerId === 'deterministic-demo' ||
    providerId === 'cached:deterministic-demo';
  const label =
    providerMode === 'finnhub'
      ? 'Finnhub'
      : isDemoOnly
        ? 'Demo'
        : 'Yahoo Finance';

  if (marketError) {
    return {
      status: 'error',
      label,
      dotClass: 'bg-rose-400',
      tooltip: `Market Data Source: ${label} error — ${marketError} (${providerId})`,
    };
  }

  if (isDemoOnly) {
    return {
      status: 'demo',
      label,
      dotClass: 'bg-amber-400',
      tooltip: `Market Data Source: Demo (${providerId}) — Click to configure`,
    };
  }

  return {
    status: 'live',
    label,
    dotClass: 'bg-emerald-400',
    tooltip: `Market Data Source: ${label} (${providerId}) — Click to configure`,
  };
}

export interface TopHeaderBarProps {
  activeTicker: string;
  activeTimeframe?: Timeframe;
  activeViewMode?: WorkspaceViewMode;
  quote: TickerQuote | undefined;
  providerId: string;
  isLoading: boolean;
  isJournalOpen?: boolean;
  tradeCount?: number;
  onSelectTimeframe: (timeframe: Timeframe) => void;
  onRefresh: () => void;
  onToggleJournal?: () => void;

  // Split Panel Toggle props (Milestone 19)
  isSplitPanelOpen?: boolean;
  onToggleSplitPanel?: () => void;

  // Macro Economy & Info Hub props (Milestone 22)
  onToggleMacroView?: () => void;
  onExitMacroToChart?: () => void;

  // Market News & Catalysts props (Milestone 24)
  onToggleNewsView?: () => void;
  onExitNewsToChart?: () => void;

  // Minimalist feature visibility toggles
  showJournal?: boolean;
  showAlerts?: boolean;
  showLivePollToggle?: boolean;

  // Milestone 3: Price Alerts props & slot
  alerts?: PriceAlert[];
  lastTriggeredAlertIds?: string[];
  onCreateAlert?: (input: {
    ticker: string;
    targetPrice: number;
    condition: AlertCondition;
    note?: string;
  }) => void;
  onDismissAlert?: (id: string) => void;
  onRearmAlert?: (id: string) => void;
  onDeleteAlert?: (id: string) => void;
  onClearTriggeredBanner?: () => void;
  renderAlertsPopover?: (props: TopHeaderBarAlertsPopoverSlotProps) => ReactNode;

  // Milestone 6: Live Provider Switcher & Auto-Polling props
  providerMode?: ProviderMode;
  finnhubApiKey?: string;
  pollIntervalSec?: LivePollIntervalSec;
  marketError?: string | null;
  onSelectProviderMode?: (mode: ProviderMode, finnhubKey?: string) => void;
  onChangePollInterval?: (seconds: LivePollIntervalSec) => void;

  // Mooers' Law UX: Collapsible Watchlist Sidebar
  isSidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;

  // Milestone 12 & 13: Zero-Cost Cloud Sync & Smart Auto-Sync
  showSync?: boolean;
  minimalistMode?: boolean;
  cloudAuthSession?: CloudAuthSession | null;
  isSyncing?: boolean;
  cloudSyncError?: string | null;
  syncStatus?: CloudSyncStatus;
  isDirty?: boolean;
  workspaceBytes?: number;
  getWorkspaceBytes?: () => number;
  entityCounts?: EntityCounts;
  userPreferences?: UserPreferences;
  initialSyncOpen?: boolean;
  onSignInCloud?: (email: string, pass: string, config: FirebaseConfig) => Promise<void>;
  onSignUpCloud?: (email: string, pass: string, config: FirebaseConfig) => Promise<void>;
  onSignInWithGoogle?: (config: FirebaseConfig) => Promise<void>;
  onSignOutCloud?: () => void;
  onSyncNow?: () => Promise<void>;
  onDeleteCloudVault?: () => Promise<void>;
  onExportLocalJson?: () => void;
  onImportLocalJson?: (file: File) => Promise<void>;
  onUpdateFirebaseConfig?: (config: FirebaseConfig) => void;

  // Popover initial states (optional, for testing or pre-opened states)
  initialAlertsOpen?: boolean;
  initialProviderSettingsOpen?: boolean;
  initialShortcutsOpen?: boolean;
}

export function TopHeaderBarCore({
  activeTicker,
  activeTimeframe: _activeTimeframe,
  activeViewMode,
  quote,
  providerId,
  isLoading,
  isJournalOpen = false,
  tradeCount = 0,
  onSelectTimeframe,
  onRefresh,
  onToggleJournal,
  isSplitPanelOpen = false,
  onToggleSplitPanel,
  onToggleMacroView,
  onExitMacroToChart,
  onToggleNewsView,
  onExitNewsToChart,
  showJournal = true,
  showAlerts = true,
  showLivePollToggle = true,
  showSync = true,
  minimalistMode = false,
  cloudAuthSession = null,
  isSyncing = false,
  cloudSyncError = null,
  syncStatus,
  isDirty = false,
  workspaceBytes = 0,
  getWorkspaceBytes,
  entityCounts,
  userPreferences,
  initialSyncOpen = false,
  onSignInCloud,
  onSignUpCloud,
  onSignInWithGoogle,
  onSignOutCloud,
  onSyncNow,
  onDeleteCloudVault,
  onExportLocalJson,
  onImportLocalJson,
  onUpdateFirebaseConfig,
  alerts = [],
  lastTriggeredAlertIds = [],
  onCreateAlert,
  onDismissAlert,
  onRearmAlert,
  onDeleteAlert,
  onClearTriggeredBanner,
  renderAlertsPopover,
  providerMode = 'yahoo',
  finnhubApiKey = '',
  pollIntervalSec = 0,
  marketError = null,
  onSelectProviderMode,
  onChangePollInterval,
  isSidebarCollapsed = false,
  onToggleSidebar,
  initialAlertsOpen = false,
  initialProviderSettingsOpen = false,
  initialShortcutsOpen = false,
}: TopHeaderBarProps) {
  const [isAlertsOpen, setIsAlertsOpen] = useState(initialAlertsOpen);
  const [isProviderSettingsOpen, setIsProviderSettingsOpen] = useState(
    initialProviderSettingsOpen
  );
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(initialShortcutsOpen);
  const [isSyncOpen, setIsSyncOpen] = useState(initialSyncOpen);
  const [pulsingTimeframe, setPulsingTimeframe] = useState<Timeframe | null>(null);
  const pulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (pulseTimerRef.current) {
        clearTimeout(pulseTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (typeof globalThis.addEventListener !== 'function') {
      return;
    }
    const handleGlobalPopoverKeys = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tagName = target?.tagName?.toLowerCase();
      const isEditable =
        tagName === 'input' ||
        tagName === 'textarea' ||
        tagName === 'select' ||
        Boolean(target?.isContentEditable);

      if (e.key === 'Escape') {
        setIsAlertsOpen(false);
        setIsProviderSettingsOpen(false);
        setIsShortcutsOpen(false);
        setIsSyncOpen(false);
        return;
      }

      if (isEditable || e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }

      if (e.key === '?') {
        e.preventDefault();
        setIsShortcutsOpen((prev) => !prev);
        setIsAlertsOpen(false);
        setIsProviderSettingsOpen(false);
        setIsSyncOpen(false);
      }
    };

    globalThis.addEventListener('keydown', handleGlobalPopoverKeys);
    return () => {
      globalThis.removeEventListener?.('keydown', handleGlobalPopoverKeys);
    };
  }, []);

  const handleTimeframeClick = (tf: Timeframe) => {
    if (pulseTimerRef.current) {
      clearTimeout(pulseTimerRef.current);
    }
    setPulsingTimeframe(tf);
    pulseTimerRef.current = setTimeout(() => {
      setPulsingTimeframe(null);
      pulseTimerRef.current = null;
    }, 380);
    onSelectTimeframe(tf);
  };

  const isPositive = (quote?.change ?? 0) >= 0;

  const isAnyPopoverOpen =
    (showAlerts && isAlertsOpen) ||
    isProviderSettingsOpen ||
    isShortcutsOpen ||
    (showSync && isSyncOpen);

  const activeAlertCount = alerts.filter((a) => a.status === 'ACTIVE').length;
  const hasTriggered = showAlerts && lastTriggeredAlertIds.length > 0;
  const triggeredAlerts = alerts.filter((a) =>
    lastTriggeredAlertIds.includes(a.id)
  );
  const isLivePolling = pollIntervalSec > 0;
  const isMacroActive = activeViewMode === 'macro';
  const isNewsActive = activeViewMode === 'news';
  const isInfoActive = isSplitPanelOpen && !isMacroActive && !isNewsActive;
  const exitToChartHandler = isMacroActive
    ? onExitMacroToChart
    : isNewsActive
      ? onExitNewsToChart
      : undefined;
  const providerStatus = resolveProviderStatusMeta(
    providerMode,
    providerId,
    marketError
  );

  return (
    <>
      {isAnyPopoverOpen && (
        <div
          data-testid="popover-backdrop"
          className="fixed inset-0 z-40 bg-transparent"
          onClick={() => {
            setIsAlertsOpen(false);
            setIsProviderSettingsOpen(false);
            setIsShortcutsOpen(false);
            setIsSyncOpen(false);
          }}
        />
      )}
      <header className="flex shrink-0 flex-col border-b border-slate-800 bg-slate-900/90">
        <div className="flex h-14 items-center justify-between gap-2 px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-4 lg:gap-5">
          {onToggleSidebar && (
            <button
              type="button"
              data-testid="toggle-sidebar-btn"
              onClick={onToggleSidebar}
              title="Toggle Watchlist Sidebar (b)"
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition ${
                isSidebarCollapsed
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400'
                  : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700 hover:text-white'
              }`}
            >
              {isSidebarCollapsed ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </button>
          )}

          <div className="flex shrink-0 items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
              <Activity className="h-4 w-4" />
            </div>
            <span className="hidden lg:inline text-sm font-bold tracking-tight text-slate-100">
              MarketView
            </span>
          </div>

          <div className="hidden sm:block h-6 w-px shrink-0 bg-slate-800" />

          {/* Active Ticker Quote Summary */}
          {exitToChartHandler ? (
            <button
              type="button"
              data-testid={
                isMacroActive
                  ? 'header-ticker-exit-macro-btn'
                  : 'header-ticker-exit-news-btn'
              }
              onClick={exitToChartHandler}
              title={`Return to ${activeTicker} chart`}
              className="flex min-w-0 items-baseline gap-2 sm:gap-3 rounded-lg px-1.5 py-0.5 transition hover:bg-slate-800/70 cursor-pointer"
            >
              <span className="font-mono text-base sm:text-lg font-bold text-white">
                {activeTicker}
              </span>
              {quote ? (
                <div className="flex items-baseline gap-1.5 sm:gap-2 truncate">
                  <span className="font-mono text-sm sm:text-base font-semibold text-slate-100">
                    ${quote.price.toFixed(2)}
                  </span>
                  <span
                    className={`font-mono text-xs font-semibold ${
                      isPositive ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    <span className="hidden sm:inline">
                      {isPositive ? '+' : ''}
                      {quote.change.toFixed(2)}{' '}
                    </span>
                    ({isPositive ? '+' : ''}
                    {quote.changePercent.toFixed(2)}%)
                  </span>
                </div>
              ) : (
                <span className="text-xs text-slate-500">Loading quote...</span>
              )}
            </button>
          ) : (
            <div className="flex min-w-0 items-baseline gap-2 sm:gap-3">
              <span className="font-mono text-base sm:text-lg font-bold text-white">
                {activeTicker}
              </span>
              {quote ? (
                <div className="flex items-baseline gap-1.5 sm:gap-2 truncate">
                  <span className="font-mono text-sm sm:text-base font-semibold text-slate-100">
                    ${quote.price.toFixed(2)}
                  </span>
                  <span
                    className={`font-mono text-xs font-semibold ${
                      isPositive ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    <span className="hidden sm:inline">
                      {isPositive ? '+' : ''}
                      {quote.change.toFixed(2)}{' '}
                    </span>
                    ({isPositive ? '+' : ''}
                    {quote.changePercent.toFixed(2)}%)
                  </span>
                </div>
              ) : (
                <span className="text-xs text-slate-500">Loading quote...</span>
              )}
            </div>
          )}
        </div>

        {/* Timeframe Switcher, Data Source Switcher, Manual Refresh & Shortcuts */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2 lg:gap-3">
          <div className="hidden lg:flex items-center rounded-lg border border-slate-800 bg-slate-950 p-0.5">
            {TIMEFRAMES.map((tf) => {
              const isPulsing = pulsingTimeframe === tf;
              const is1DActiveView = tf === '1D' && activeViewMode === 'daily_1d';
              return (
                <button
                  key={tf}
                  type="button"
                  data-testid={`timeframe-btn-${tf}`}
                  data-pulsing={isPulsing ? 'true' : 'false'}
                  data-active-view={is1DActiveView ? 'true' : undefined}
                  onClick={() => handleTimeframeClick(tf)}
                  title={`Focus ${tf} scope`}
                  className={`rounded-md px-2.5 py-1 font-mono text-xs font-medium transition-all duration-200 active:scale-90 ${
                    isPulsing
                      ? 'scale-95 bg-emerald-500/25 text-emerald-300 ring-1 ring-emerald-400/60 shadow-inner'
                      : is1DActiveView
                        ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40'
                        : 'text-slate-400 hover:bg-slate-800/80 hover:text-slate-100'
                  }`}
                >
                  {tf}
                </button>
              );
            })}
          </div>

          {/* Macro Economy & Info Hub Toggle */}
          {(onToggleMacroView || isMacroActive) && (
            <button
              type="button"
              data-testid="toggle-macro-view-btn"
              aria-pressed={isMacroActive}
              onClick={onToggleMacroView}
              title="Macro Economy & Info Hub (m)"
              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-xs font-semibold transition ${
                isMacroActive
                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700 hover:text-white'
              }`}
            >
              <Landmark className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Macro</span>
            </button>
          )}

          {/* Market News & Catalysts Toggle */}
          {(onToggleNewsView || isNewsActive) && (
            <button
              type="button"
              data-testid="toggle-news-view-btn"
              aria-pressed={isNewsActive}
              onClick={onToggleNewsView}
              title="Market News & Catalysts (n)"
              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-xs font-semibold transition ${
                isNewsActive
                  ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                  : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700 hover:text-white'
              }`}
            >
              <Newspaper className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">News</span>
            </button>
          )}

          {/* Stock Info Split Panel Toggle */}
          {onToggleSplitPanel && (
            <button
              type="button"
              data-testid="toggle-split-panel-btn"
              aria-pressed={isInfoActive}
              onClick={onToggleSplitPanel}
              title="Toggle Stock Info Split Panel (i)"
              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-xs font-semibold transition ${
                isInfoActive
                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700 hover:text-white'
              }`}
            >
              {isInfoActive ? (
                <PanelRightClose className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <PanelRightOpen className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">Info</span>
            </button>
          )}

          {/* Trade Journal Drawer Toggle Button (Hidden in minimalist mode) */}
          {showJournal && (
            <button
              type="button"
              onClick={onToggleJournal}
              className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                isJournalOpen
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700 hover:text-white'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5 text-emerald-400" />
              <span>Journal</span>
              {tradeCount > 0 && (
                <span className="rounded-full bg-emerald-500/20 px-1.5 py-0.2 font-mono text-[10px] text-emerald-300">
                  {tradeCount}
                </span>
              )}
            </button>
          )}

          {/* Price Alerts Toggle Button & Popover (Hidden in minimalist mode) */}
          {showAlerts && (
            <div className="relative z-50">
              <button
                type="button"
                data-testid="alerts-toggle-btn"
                onClick={() => {
                  setIsAlertsOpen((prev) => !prev);
                  setIsProviderSettingsOpen(false);
                  setIsShortcutsOpen(false);
                  setIsSyncOpen(false);
                }}
                className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                  isAlertsOpen
                    ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                    : hasTriggered
                    ? 'border-amber-500/60 bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/40'
                    : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700 hover:text-white'
                }`}
              >
                {hasTriggered ? (
                  <BellRing className="h-3.5 w-3.5 text-amber-400 animate-pulse" />
                ) : (
                  <Bell className="h-3.5 w-3.5 text-amber-400" />
                )}
                <span>Alerts</span>
                {activeAlertCount > 0 && (
                  <span className="rounded-full bg-slate-800 px-1.5 py-0.2 font-mono text-[10px] text-slate-300">
                    {activeAlertCount}
                  </span>
                )}
                {hasTriggered && (
                  <span className="relative flex h-2 w-2">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-500" />
                  </span>
                )}
              </button>

              {renderAlertsPopover?.({
                isOpen: isAlertsOpen,
                activeTicker,
                currentPrice: quote?.price,
                alerts,
                lastTriggeredAlertIds,
                onClose: () => setIsAlertsOpen(false),
                onCreateAlert: onCreateAlert ?? (() => {}),
                onDismissAlert: onDismissAlert ?? (() => {}),
                onRearmAlert: onRearmAlert ?? (() => {}),
                onDeleteAlert: onDeleteAlert ?? (() => {}),
                onClearTriggeredBanner,
              })}
            </div>
          )}

          {/* Quick Live Auto-Poll Toggle Pill (Hidden in minimalist mode) */}
          {showLivePollToggle && (
            <button
              type="button"
              data-testid="live-poll-toggle-btn"
              onClick={() =>
                onChangePollInterval?.(isLivePolling ? 0 : 15)
              }
              title={
                isLivePolling
                  ? `Auto-polling every ${pollIntervalSec}s (click to pause)`
                  : 'Auto-polling paused (click to enable 15s live stream)'
              }
              className={`hidden items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-[11px] font-semibold transition sm:flex ${
                isLivePolling
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                  : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700 hover:text-slate-200'
              }`}
            >
              {isLivePolling ? (
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                </span>
              ) : (
                <span className="inline-flex h-2 w-2 rounded-full bg-slate-600" />
              )}
              <span>{isLivePolling ? `LIVE ${pollIntervalSec}s` : 'PAUSED'}</span>
            </button>
          )}

          {/* Clickable Provider Badge & Settings Popover */}
          <div className="relative z-50">
            {minimalistMode ? (
              <button
                type="button"
                data-testid="provider-settings-btn"
                data-provider-status={providerStatus.status}
                aria-label={providerStatus.tooltip}
                title={providerStatus.tooltip}
                onClick={() => {
                  setIsProviderSettingsOpen((prev) => !prev);
                  setIsAlertsOpen(false);
                  setIsShortcutsOpen(false);
                  setIsSyncOpen(false);
                }}
                className={`relative flex h-8 w-8 items-center justify-center rounded-lg border transition ${
                  isProviderSettingsOpen
                    ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                    : marketError
                      ? 'border-rose-500/50 bg-rose-500/10 text-rose-300'
                      : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700 hover:text-white'
                }`}
              >
                <Database className="h-3.5 w-3.5" />
                <span
                  data-testid="provider-status-dot"
                  className={`absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full ${providerStatus.dotClass}`}
                />
              </button>
            ) : (
              <button
                type="button"
                data-testid="provider-settings-btn"
                onClick={() => {
                  setIsProviderSettingsOpen((prev) => !prev);
                  setIsAlertsOpen(false);
                  setIsShortcutsOpen(false);
                  setIsSyncOpen(false);
                }}
                title="Configure Market Data Source & Live Polling"
                className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition ${
                  isProviderSettingsOpen
                    ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                    : marketError
                    ? 'border-rose-500/50 bg-rose-500/10 text-rose-300'
                    : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700 hover:text-white'
                }`}
              >
                <Database className="h-3.5 w-3.5 text-emerald-400" />
                <span className="font-mono">{providerId}</span>
                {providerId === 'deterministic-demo' && (
                  <span className="rounded bg-amber-500/20 px-1 py-0.2 font-mono text-[9px] font-semibold text-amber-300 ring-1 ring-amber-500/30">
                    DEMO
                  </span>
                )}
                <ChevronDown className="h-3 w-3 text-slate-500" />
              </button>
            )}

            <ProviderSettingsPopover
              isOpen={isProviderSettingsOpen}
              providerMode={providerMode}
              providerId={providerId}
              finnhubApiKey={finnhubApiKey}
              pollIntervalSec={pollIntervalSec}
              lastUpdatedTimestamp={quote?.timestamp}
              error={marketError}
              onClose={() => setIsProviderSettingsOpen(false)}
              onSelectProviderMode={onSelectProviderMode ?? (() => {})}
              onChangePollInterval={onChangePollInterval ?? (() => {})}
            />
          </div>

          <button
            type="button"
            onClick={onRefresh}
            title="Refresh Quotes & Candles"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-800 bg-slate-950 text-slate-300 transition hover:border-slate-700 hover:text-white"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin text-emerald-400' : ''}`}
            />
          </button>

          {/* Milestone 12: Cloud Sync Button & Popover */}
          {showSync && (
            <div className="relative z-50">
              {(() => {
                const effectiveSyncStatus: CloudSyncStatus =
                  syncStatus ??
                  (!cloudAuthSession
                    ? 'offline'
                    : cloudSyncError
                    ? 'error'
                    : isSyncing
                    ? 'syncing'
                    : isDirty
                    ? 'dirty'
                    : 'synced');

                const syncBtnStyle = isSyncOpen
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                  : effectiveSyncStatus === 'dirty'
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30'
                  : effectiveSyncStatus === 'error'
                  ? 'border-rose-500/50 bg-rose-500/10 text-rose-300'
                  : effectiveSyncStatus === 'syncing'
                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                  : effectiveSyncStatus === 'synced'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                  : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700 hover:text-slate-200';

                const syncBtnTitle =
                  effectiveSyncStatus === 'dirty'
                    ? 'Unsaved changes — auto-syncing in 3.5s (or click to sync now)'
                    : effectiveSyncStatus === 'syncing'
                    ? 'Syncing changes with cloud vault...'
                    : effectiveSyncStatus === 'error'
                    ? `Sync error: ${cloudSyncError}`
                    : cloudAuthSession
                    ? `Cloud Vault Connected (${cloudAuthSession.email})`
                    : 'Cloud Sync & Vault (Guest Mode)';

                return (
                  <>
                    <button
                      type="button"
                      data-testid="cloud-sync-btn"
                      onClick={() => {
                        setIsSyncOpen((prev) => !prev);
                        setIsAlertsOpen(false);
                        setIsProviderSettingsOpen(false);
                        setIsShortcutsOpen(false);
                      }}
                      title={syncBtnTitle}
                      className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${syncBtnStyle}`}
                    >
                      {effectiveSyncStatus === 'syncing' ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                      ) : effectiveSyncStatus === 'dirty' ? (
                        <Cloud className="h-3.5 w-3.5 text-amber-400" />
                      ) : effectiveSyncStatus === 'error' ? (
                        <Cloud className="h-3.5 w-3.5 text-rose-400" />
                      ) : cloudAuthSession ? (
                        <Cloud className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <CloudOff className="h-3.5 w-3.5 text-slate-500" />
                      )}
                      <span className="hidden sm:inline">
                        {effectiveSyncStatus === 'dirty' ? 'Unsaved' : 'Sync'}
                      </span>
                      {effectiveSyncStatus === 'dirty' && (
                        <span className="relative flex h-2 w-2">
                          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" />
                          <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-500" />
                        </span>
                      )}
                      {effectiveSyncStatus === 'synced' && (
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                      )}
                      {effectiveSyncStatus === 'error' && (
                        <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
                      )}
                    </button>

                    <CloudSyncPopover
                      isOpen={isSyncOpen}
                      onClose={() => setIsSyncOpen(false)}
                      authSession={cloudAuthSession}
                      preferences={userPreferences ?? DEFAULT_USER_PREFERENCES}
                      currentWorkspaceBytes={workspaceBytes}
                      getWorkspaceBytes={getWorkspaceBytes}
                      minimalistMode={minimalistMode}
                      entityCounts={
                        entityCounts ?? {
                          watchlists: 0,
                          annotations: 0,
                          trades: 0,
                          alerts: 0,
                          tombstones: 0,
                        }
                      }
                      isSyncing={isSyncing}
                      syncError={cloudSyncError}
                      syncStatus={effectiveSyncStatus}
                      isDirty={isDirty || effectiveSyncStatus === 'dirty'}
                      onSignIn={onSignInCloud ?? (async () => {})}
                      onSignUp={onSignUpCloud ?? (async () => {})}
                      onSignInWithGoogle={onSignInWithGoogle}
                      onSignOut={onSignOutCloud ?? (() => {})}
                      onSyncNow={onSyncNow ?? (async () => {})}
                      onDeleteCloudVault={onDeleteCloudVault ?? (async () => {})}
                      onExportLocalJson={onExportLocalJson ?? (() => {})}
                      onImportLocalJson={onImportLocalJson ?? (async () => {})}
                      onUpdateFirebaseConfig={onUpdateFirebaseConfig ?? (() => {})}
                    />
                  </>
                );
              })()}
            </div>
          )}

          {/* Keyboard Shortcuts Help Button & Popover */}
          <div className="hidden md:block relative z-50">
            <button
              type="button"
              data-testid="shortcuts-help-btn"
              onClick={() => {
                setIsShortcutsOpen((prev) => !prev);
                setIsAlertsOpen(false);
                setIsProviderSettingsOpen(false);
                setIsSyncOpen(false);
              }}
              title="Keyboard Shortcuts (?)"
              className={`flex h-8 w-8 items-center justify-center rounded-lg border font-mono text-xs font-bold transition ${
                isShortcutsOpen
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700 hover:text-white'
              }`}
            >
              ?
            </button>

            <KeyboardShortcutsPopover
              isOpen={isShortcutsOpen}
              onClose={() => setIsShortcutsOpen(false)}
              minimalistMode={!showJournal && !showAlerts}
            />
          </div>
        </div>
        </div>

        {/* Row 2: Mobile/Tablet Timeframe Strip (< lg) */}
        <div
          data-testid="mobile-timeframe-strip"
          className="flex h-9 items-center justify-between gap-1 overflow-x-auto border-t border-slate-800/70 bg-slate-950/60 px-3 lg:hidden"
        >
          {TIMEFRAMES.map((tf) => {
            const isPulsing = pulsingTimeframe === tf;
            const is1DActiveView = tf === '1D' && activeViewMode === 'daily_1d';
            return (
              <button
                key={`mobile-${tf}`}
                type="button"
                data-testid={`mobile-timeframe-btn-${tf}`}
                data-pulsing={isPulsing ? 'true' : 'false'}
                data-active-view={is1DActiveView ? 'true' : undefined}
                onClick={() => handleTimeframeClick(tf)}
                title={`Focus ${tf} scope`}
                className={`flex-1 rounded-md px-2 py-1 font-mono text-xs font-medium transition-all duration-200 active:scale-90 ${
                  isPulsing
                    ? 'scale-95 bg-emerald-500/25 text-emerald-300 ring-1 ring-emerald-400/60 shadow-inner'
                    : is1DActiveView
                      ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40'
                      : 'text-slate-400 hover:bg-slate-800/80 hover:text-slate-100'
                }`}
              >
                {tf}
              </button>
            );
          })}
        </div>
      </header>

      {/* Triggered Alert Notification Banner */}
      {hasTriggered && (
        <div
          data-testid="triggered-alert-banner"
          className="flex items-center justify-between border-b border-amber-500/40 bg-amber-500/15 px-4 py-2 text-xs text-amber-200 shadow-sm"
        >
          <div className="flex items-center gap-2">
            <BellRing className="h-4 w-4 shrink-0 text-amber-400 animate-pulse" />
            <span className="font-semibold text-amber-300">
              Price Alert Triggered:
            </span>
            <span className="font-medium text-amber-100">
              {triggeredAlerts.length > 0
                ? triggeredAlerts
                    .map(
                      (a) =>
                        `${a.ticker} crossed ${
                          a.condition === 'CROSSING_UP' ? 'above' : 'below'
                        } $${a.targetPrice.toFixed(2)}${
                          a.note ? ` ("${a.note}")` : ''
                        }`
                    )
                    .join(' · ')
                : `${lastTriggeredAlertIds.length} alert(s) triggered`}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="banner-view-alerts-btn"
              onClick={() => setIsAlertsOpen(true)}
              className="rounded bg-amber-500/20 px-2 py-0.5 font-semibold text-amber-300 transition hover:bg-amber-500/30 hover:text-white"
            >
              View
            </button>
            {onClearTriggeredBanner && (
              <button
                type="button"
                data-testid="banner-dismiss-btn"
                onClick={onClearTriggeredBanner}
                title="Dismiss notification"
                className="rounded p-0.5 text-amber-300/80 transition hover:bg-amber-500/20 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
