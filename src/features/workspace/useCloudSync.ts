import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import {
  AUTO_PULL_VISIBILITY_COOLDOWN_MS,
  AUTO_SYNC_DEBOUNCE_MS,
  DEFAULT_FIREBASE_CONFIG,
  FirebaseSyncClient,
  computeWorkspaceContentHash,
  garbageCollectWorkspace,
  mergeWorkspaceSnapshots,
  parseWorkspaceBackup,
  serializeWorkspaceBackup,
  type AnnotationStore,
  type CloudAuthSession,
  type CloudSyncStatus,
  type FirebaseConfig,
  type MarketDataProvider,
  type MarketStore,
  type PreferencesStore,
  type PriceAlert,
  type StorageRepository,
  type TradeEntry,
  type WatchlistStore,
  type WorkspaceBackup,
} from '../../core';
import type { ProviderMode } from '../../ui/providers/ProviderSettingsPopover';
import type { EntityCounts } from '../../ui/sync/CloudSyncPopover';
import { signInWithGooglePopup } from '../../ui/sync/googlePopupAuth';

const STORAGE_AUTH_KEY = 'marketview:cloud_auth_session';

function loadStoredAuthSession(): CloudAuthSession | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(STORAGE_AUTH_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as CloudAuthSession;
  } catch {
    return null;
  }
}

function saveStoredAuthSession(session: CloudAuthSession | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (session) {
      localStorage.setItem(STORAGE_AUTH_KEY, JSON.stringify(session));
    } else {
      localStorage.removeItem(STORAGE_AUTH_KEY);
    }
  } catch {
    // Ignore storage quota / access errors
  }
}

export interface UseCloudSyncParams {
  repo: StorageRepository;
  marketStore: MarketStore;
  watchlistStore: WatchlistStore;
  annotationStore: AnnotationStore;
  preferencesStore: PreferencesStore;
  isHydrated: boolean;
  createProvider: (mode: ProviderMode, finnhubKey: string) => MarketDataProvider;
  onProviderAdopted: () => void;
}

export interface UseCloudSyncResult {
  authSession: CloudAuthSession | null;
  isSyncing: boolean;
  cloudSyncError: string | null;
  isDirty: boolean;
  syncStatus: CloudSyncStatus;
  entityCounts: EntityCounts;
  getWorkspaceBytes: () => number;
  setLastSyncedHash: (hash: string | null) => void;
  handleSyncNow: (
    sessionOverride?: CloudAuthSession,
    configOverride?: FirebaseConfig
  ) => Promise<void>;
  handleSignInCloud: (
    email: string,
    pass: string,
    config: FirebaseConfig
  ) => Promise<void>;
  handleSignUpCloud: (
    email: string,
    pass: string,
    config: FirebaseConfig
  ) => Promise<void>;
  handleSignInWithGoogle: (config: FirebaseConfig) => Promise<void>;
  handleSignOutCloud: () => void;
  handleDeleteCloudVault: () => Promise<void>;
  handleExportLocalJson: () => Promise<void>;
  handleImportLocalJson: (file: File) => Promise<void>;
}

export function useCloudSync({
  repo,
  marketStore,
  watchlistStore,
  annotationStore,
  preferencesStore,
  isHydrated,
  createProvider,
  onProviderAdopted,
}: UseCloudSyncParams): UseCloudSyncResult {
  const watchlists = useStore(watchlistStore, (s) => s.watchlists);
  const annotations = useStore(annotationStore, (s) => s.annotations);
  const savedPreferences = useStore(preferencesStore, (s) => s.preferences);

  const [authSession, setAuthSession] = useState<CloudAuthSession | null>(() =>
    loadStoredAuthSession()
  );
  const [isSyncing, setIsSyncing] = useState(false);
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [persistedExtras, setPersistedExtras] = useState<{
    trades: TradeEntry[];
    alerts: PriceAlert[];
  }>({ trades: [], alerts: [] });

  const authSessionRef = useRef<CloudAuthSession | null>(authSession);
  authSessionRef.current = authSession;
  const isSyncingRef = useRef(false);
  const isDirtyRef = useRef(false);
  isDirtyRef.current = isDirty;

  const persistedTradesRef = useRef<TradeEntry[]>([]);
  const persistedAlertsRef = useRef<PriceAlert[]>([]);
  const extrasVersionRef = useRef(0);
  const hasCompletedSyncRef = useRef(false);

  const lastSyncedHashRef = useRef<string | null>(null);
  const lastSyncEpochMsRef = useRef<number>(Date.now());
  const autoSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncClientRef = useRef<{ key: string; client: FirebaseSyncClient } | null>(null);

  const updateAuthSession = useCallback((nextSession: CloudAuthSession | null) => {
    authSessionRef.current = nextSession;
    setAuthSession(nextSession);
    saveStoredAuthSession(nextSession);
  }, []);

  const getOrCreateSyncClient = useCallback(
    (apiKey: string, projectId: string): FirebaseSyncClient => {
      const cacheKey = `${apiKey}:${projectId}`;
      if (syncClientRef.current && syncClientRef.current.key === cacheKey) {
        return syncClientRef.current.client;
      }
      const client = new FirebaseSyncClient({ apiKey, projectId });
      syncClientRef.current = { key: cacheKey, client };
      return client;
    },
    []
  );

  const resolveFirebaseCredentials = useCallback(
    (configOverride?: FirebaseConfig): { apiKey: string; projectId: string } => {
      const currentPrefs = preferencesStore.getState().preferences;
      const apiKey =
        configOverride?.apiKey ||
        currentPrefs.firebaseApiKey ||
        (import.meta.env.VITE_FIREBASE_API_KEY as string | undefined) ||
        DEFAULT_FIREBASE_CONFIG.apiKey;
      const projectId =
        configOverride?.projectId ||
        currentPrefs.firebaseProjectId ||
        (import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined) ||
        DEFAULT_FIREBASE_CONFIG.projectId;
      return { apiKey, projectId };
    },
    [preferencesStore]
  );

  const setLastSyncedHash = useCallback((hash: string | null) => {
    lastSyncedHashRef.current = hash;
  }, []);

  useEffect(() => {
    if (!isHydrated) return;
    let cancelled = false;
    const startVersion = extrasVersionRef.current;

    void (async () => {
      try {
        const [storedTrades, storedAlerts] = await Promise.all([
          repo.getTrades(),
          repo.getAlerts(),
        ]);
        if (cancelled || extrasVersionRef.current !== startVersion) return;

        persistedTradesRef.current = storedTrades;
        persistedAlertsRef.current = storedAlerts;

        if (
          !isDirtyRef.current &&
          !hasCompletedSyncRef.current &&
          !isSyncingRef.current
        ) {
          const currentPrefs = preferencesStore.getState().preferences;
          lastSyncedHashRef.current = computeWorkspaceContentHash({
            version: 1,
            exportedAt: 1,
            watchlists: watchlistStore.getState().watchlists,
            annotations: annotationStore.getState().annotations,
            trades: storedTrades,
            alerts: storedAlerts,
            deletedIds: currentPrefs.deletedIds ?? {},
            preferences: currentPrefs,
          });
        }

        setPersistedExtras({ trades: storedTrades, alerts: storedAlerts });
      } catch {
        // Ignore read failure during boot hydration
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isHydrated, repo, watchlistStore, annotationStore, preferencesStore]);

  const currentContentHash = useMemo(
    () =>
      computeWorkspaceContentHash({
        version: 1,
        exportedAt: 1,
        watchlists,
        annotations,
        trades: persistedExtras.trades,
        alerts: persistedExtras.alerts,
        deletedIds: savedPreferences.deletedIds ?? {},
        preferences: savedPreferences,
      }),
    [watchlists, annotations, persistedExtras, savedPreferences]
  );

  const getWorkspaceBytes = useCallback((): number => {
    try {
      const currentPrefs = preferencesStore.getState().preferences;
      const serialized = serializeWorkspaceBackup({
        watchlists: watchlistStore.getState().watchlists,
        annotations: annotationStore.getState().annotations,
        trades: persistedTradesRef.current,
        alerts: persistedAlertsRef.current,
        deletedIds: currentPrefs.deletedIds ?? {},
        preferences: currentPrefs,
      });
      return typeof TextEncoder !== 'undefined'
        ? new TextEncoder().encode(serialized).length
        : serialized.length;
    } catch {
      return 0;
    }
  }, [annotationStore, preferencesStore, watchlistStore]);

  const entityCounts: EntityCounts = useMemo(
    () => ({
      watchlists: watchlists.length,
      annotations: annotations.length,
      trades: persistedExtras.trades.length,
      alerts: persistedExtras.alerts.length,
      tombstones: Object.keys(savedPreferences.deletedIds ?? {}).length,
    }),
    [
      watchlists.length,
      annotations.length,
      persistedExtras.trades.length,
      persistedExtras.alerts.length,
      savedPreferences.deletedIds,
    ]
  );

  const handleSyncNow = useCallback(
    async (
      sessionOverride?: CloudAuthSession,
      configOverride?: FirebaseConfig
    ) => {
      if (isSyncingRef.current) {
        return;
      }

      const activeSession = sessionOverride ?? authSessionRef.current;
      if (!activeSession) {
        setCloudSyncError('Please sign in to sync with your cloud vault.');
        return;
      }

      const { apiKey: effectiveApiKey, projectId: effectiveProjectId } =
        resolveFirebaseCredentials(configOverride);

      if (!effectiveApiKey || !effectiveProjectId) {
        setCloudSyncError(
          'Missing Firebase credentials. Please configure them in Cloud Sync settings.'
        );
        return;
      }

      isSyncingRef.current = true;
      setIsSyncing(true);
      setCloudSyncError(null);

      try {
        const client = getOrCreateSyncClient(effectiveApiKey, effectiveProjectId);

        let currentSession = activeSession;
        if (currentSession.expiresAtMs < Date.now() + 60_000) {
          currentSession = await client.refreshSession(currentSession);
          updateAuthSession(currentSession);
        }

        // 1. Pull remote workspace
        const remote = await client.pullWorkspace(currentSession);

        // 2. Capture fresh pre-merge local state
        const preSyncPrefs = preferencesStore.getState().preferences;
        const preSyncActiveTicker = marketStore.getState().activeTicker;
        const wasFreshDevice = !preSyncPrefs.lastCloudSyncTimestamp;

        const [storedTrades, storedAlerts] = await Promise.all([
          repo.getTrades(),
          repo.getAlerts(),
        ]);

        const local: WorkspaceBackup = {
          version: 1,
          exportedAt: Math.floor(Date.now() / 1000),
          watchlists: watchlistStore.getState().watchlists,
          annotations: annotationStore.getState().annotations,
          trades: storedTrades,
          alerts: storedAlerts,
          deletedIds: preSyncPrefs.deletedIds ?? {},
          preferences: preSyncPrefs,
        };

        let finalToPush: WorkspaceBackup;
        let shouldPush = true;
        if (remote) {
          // 3. Multi-device merge with deletion tombstones & anti-bombing quotas
          finalToPush = mergeWorkspaceSnapshots(local, remote);

          // 4. Update local repositories and stores atomically
          await repo.saveWatchlists(finalToPush.watchlists);
          await watchlistStore.getState().hydrate();

          await repo.saveAnnotations(finalToPush.annotations);
          await annotationStore.getState().hydrate();

          await repo.saveTrades(finalToPush.trades);
          await repo.saveAlerts(finalToPush.alerts);
          extrasVersionRef.current += 1;
          persistedTradesRef.current = finalToPush.trades;
          persistedAlertsRef.current = finalToPush.alerts;
          setPersistedExtras({
            trades: finalToPush.trades,
            alerts: finalToPush.alerts,
          });

          if (finalToPush.preferences) {
            await preferencesStore.getState().updatePreferences({
              ...finalToPush.preferences,
              deletedIds: finalToPush.deletedIds,
            });

            const syncedPrefs = preferencesStore.getState().preferences;
            if (
              syncedPrefs.providerMode !== preSyncPrefs.providerMode ||
              syncedPrefs.finnhubApiKey !== preSyncPrefs.finnhubApiKey
            ) {
              const restoredProvider = createProvider(
                syncedPrefs.providerMode,
                syncedPrefs.finnhubApiKey
              );
              await marketStore.getState().setProvider(restoredProvider);
              onProviderAdopted();
            }

            // Only adopt remote active ticker if this is a fresh device
            if (
              wasFreshDevice &&
              syncedPrefs.activeTicker &&
              syncedPrefs.activeTicker !== preSyncActiveTicker
            ) {
              await marketStore.getState().setActiveTicker(syncedPrefs.activeTicker);
            }
          }

          // Smart Read-Only Short-Circuit
          const mergedHash = computeWorkspaceContentHash(finalToPush);
          const remoteHash = computeWorkspaceContentHash(remote);
          if (mergedHash === remoteHash) {
            shouldPush = false;
          }
        } else {
          finalToPush = garbageCollectWorkspace(local);
          extrasVersionRef.current += 1;
          persistedTradesRef.current = finalToPush.trades;
          persistedAlertsRef.current = finalToPush.alerts;
          setPersistedExtras({
            trades: finalToPush.trades,
            alerts: finalToPush.alerts,
          });
        }

        let syncedAt = Math.floor(Date.now() / 1000);
        if (shouldPush) {
          const res = await client.pushWorkspace(currentSession, finalToPush);
          syncedAt = res.syncedAt;
        }

        const cleanFinal = garbageCollectWorkspace(finalToPush);
        hasCompletedSyncRef.current = true;
        lastSyncedHashRef.current = computeWorkspaceContentHash(cleanFinal);
        lastSyncEpochMsRef.current = Date.now();
        isDirtyRef.current = false;
        setIsDirty(false);

        if (autoSyncTimerRef.current) {
          clearTimeout(autoSyncTimerRef.current);
          autoSyncTimerRef.current = null;
        }

        await preferencesStore.getState().updatePreferences({
          lastCloudSyncTimestamp: syncedAt,
        });
      } catch (err) {
        setCloudSyncError(err instanceof Error ? err.message : String(err));
      } finally {
        isSyncingRef.current = false;
        setIsSyncing(false);
      }
    },
    [
      annotationStore,
      createProvider,
      getOrCreateSyncClient,
      marketStore,
      onProviderAdopted,
      preferencesStore,
      repo,
      resolveFirebaseCredentials,
      updateAuthSession,
      watchlistStore,
    ]
  );

  // Debounced auto-sync to cloud vault on domain edits
  useEffect(() => {
    if (!authSession || !isHydrated) return;

    if (
      lastSyncedHashRef.current !== null &&
      currentContentHash !== lastSyncedHashRef.current
    ) {
      isDirtyRef.current = true;
      setIsDirty(true);

      if (autoSyncTimerRef.current) {
        clearTimeout(autoSyncTimerRef.current);
      }

      autoSyncTimerRef.current = setTimeout(() => {
        void handleSyncNow();
      }, AUTO_SYNC_DEBOUNCE_MS);
    } else if (
      lastSyncedHashRef.current !== null &&
      currentContentHash === lastSyncedHashRef.current
    ) {
      isDirtyRef.current = false;
      setIsDirty(false);
      if (autoSyncTimerRef.current) {
        clearTimeout(autoSyncTimerRef.current);
        autoSyncTimerRef.current = null;
      }
    }

    return () => {
      if (autoSyncTimerRef.current) {
        clearTimeout(autoSyncTimerRef.current);
      }
    };
  }, [currentContentHash, authSession, isHydrated, handleSyncNow]);

  // beforeunload warning if closing tab with unsaved edits
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (authSessionRef.current && (isDirtyRef.current || isSyncingRef.current)) {
        e.preventDefault();
        e.returnValue = '';
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, []);

  // Tab wake / visibility auto-pull
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleVisibilityChange = () => {
      if (
        document.visibilityState === 'visible' &&
        authSessionRef.current &&
        !isSyncingRef.current &&
        !isDirtyRef.current &&
        Date.now() - lastSyncEpochMsRef.current > AUTO_PULL_VISIBILITY_COOLDOWN_MS
      ) {
        void handleSyncNow();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [handleSyncNow]);

  const handleSignInCloud = useCallback(
    async (email: string, pass: string, config: FirebaseConfig) => {
      const client = getOrCreateSyncClient(config.apiKey, config.projectId);
      const session = await client.signInWithEmail(email, pass);
      updateAuthSession(session);
      await preferencesStore.getState().updatePreferences({
        firebaseApiKey: config.apiKey,
        firebaseProjectId: config.projectId,
        cloudSyncEmail: session.email,
        cloudSyncUid: session.uid,
      });
      await handleSyncNow(session, config);
    },
    [getOrCreateSyncClient, handleSyncNow, preferencesStore, updateAuthSession]
  );

  const handleSignUpCloud = useCallback(
    async (email: string, pass: string, config: FirebaseConfig) => {
      const client = getOrCreateSyncClient(config.apiKey, config.projectId);
      const session = await client.signUpWithEmail(email, pass);
      updateAuthSession(session);
      await preferencesStore.getState().updatePreferences({
        firebaseApiKey: config.apiKey,
        firebaseProjectId: config.projectId,
        cloudSyncEmail: session.email,
        cloudSyncUid: session.uid,
      });
      await handleSyncNow(session, config);
    },
    [getOrCreateSyncClient, handleSyncNow, preferencesStore, updateAuthSession]
  );

  const handleSignInWithGoogle = useCallback(
    async (config: FirebaseConfig) => {
      const session = await signInWithGooglePopup(config);
      updateAuthSession(session);
      await preferencesStore.getState().updatePreferences({
        firebaseApiKey: config.apiKey,
        firebaseProjectId: config.projectId,
        cloudSyncEmail: session.email,
        cloudSyncUid: session.uid,
      });
      await handleSyncNow(session, config);
    },
    [handleSyncNow, preferencesStore, updateAuthSession]
  );

  const handleSignOutCloud = useCallback(() => {
    updateAuthSession(null);
    hasCompletedSyncRef.current = false;
    lastSyncedHashRef.current = null;
    isDirtyRef.current = false;
    setIsDirty(false);
    if (autoSyncTimerRef.current) {
      clearTimeout(autoSyncTimerRef.current);
      autoSyncTimerRef.current = null;
    }
    void preferencesStore.getState().updatePreferences({
      cloudSyncEmail: '',
      cloudSyncUid: '',
    });
  }, [preferencesStore, updateAuthSession]);

  const handleDeleteCloudVault = useCallback(async () => {
    const activeSession = authSessionRef.current;
    if (!activeSession) return;
    setCloudSyncError(null);
    try {
      const { apiKey, projectId } = resolveFirebaseCredentials();
      const client = getOrCreateSyncClient(apiKey, projectId);

      let currentSession = activeSession;
      if (currentSession.expiresAtMs < Date.now() + 60_000) {
        currentSession = await client.refreshSession(currentSession);
        updateAuthSession(currentSession);
      }

      await client.deleteWorkspaceVault(currentSession);
      hasCompletedSyncRef.current = false;
      lastSyncedHashRef.current = null;
      isDirtyRef.current = false;
      setIsDirty(false);
      if (autoSyncTimerRef.current) {
        clearTimeout(autoSyncTimerRef.current);
        autoSyncTimerRef.current = null;
      }
      await preferencesStore.getState().updatePreferences({
        lastCloudSyncTimestamp: null,
      });
    } catch (err) {
      setCloudSyncError(err instanceof Error ? err.message : String(err));
    }
  }, [
    getOrCreateSyncClient,
    preferencesStore,
    resolveFirebaseCredentials,
    updateAuthSession,
  ]);

  const handleExportLocalJson = useCallback(async () => {
    try {
      const currentPrefs = preferencesStore.getState().preferences;
      const [storedTrades, storedAlerts] = await Promise.all([
        repo.getTrades(),
        repo.getAlerts(),
      ]);
      const serialized = serializeWorkspaceBackup({
        watchlists: watchlistStore.getState().watchlists,
        annotations: annotationStore.getState().annotations,
        trades: storedTrades,
        alerts: storedAlerts,
        deletedIds: currentPrefs.deletedIds ?? {},
        preferences: currentPrefs,
      });
      const blob = new Blob([serialized], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `marketview-workspace-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      setCloudSyncError(err instanceof Error ? err.message : String(err));
    }
  }, [annotationStore, preferencesStore, repo, watchlistStore]);

  const handleImportLocalJson = useCallback(
    async (file: File) => {
      const text = await file.text();
      const backup = parseWorkspaceBackup(text);
      const cleaned = garbageCollectWorkspace(backup);

      await repo.saveWatchlists(cleaned.watchlists);
      await watchlistStore.getState().hydrate();

      await repo.saveAnnotations(cleaned.annotations);
      await annotationStore.getState().hydrate();

      await repo.saveTrades(cleaned.trades);
      await repo.saveAlerts(cleaned.alerts);
      extrasVersionRef.current += 1;
      persistedTradesRef.current = cleaned.trades;
      persistedAlertsRef.current = cleaned.alerts;
      setPersistedExtras({
        trades: cleaned.trades,
        alerts: cleaned.alerts,
      });

      if (cleaned.preferences) {
        const currentPrefs = preferencesStore.getState().preferences;
        await preferencesStore.getState().updatePreferences({
          ...cleaned.preferences,
          deletedIds: {
            ...(currentPrefs.deletedIds ?? {}),
            ...(cleaned.deletedIds ?? {}),
          },
        });

        if (
          cleaned.preferences.providerMode !== currentPrefs.providerMode ||
          cleaned.preferences.finnhubApiKey !== currentPrefs.finnhubApiKey
        ) {
          const restoredProvider = createProvider(
            cleaned.preferences.providerMode,
            cleaned.preferences.finnhubApiKey
          );
          await marketStore.getState().setProvider(restoredProvider);
        }

        if (cleaned.preferences.activeTicker) {
          await marketStore.getState().setActiveTicker(cleaned.preferences.activeTicker);
        }
        if (cleaned.preferences.activeTimeframe) {
          await marketStore.getState().setActiveTimeframe(cleaned.preferences.activeTimeframe);
        }
      }

      const currentWatchlist =
        watchlistStore
          .getState()
          .watchlists.find((w) => w.id === watchlistStore.getState().activeWatchlistId) ??
        watchlistStore.getState().watchlists[0];

      const currentTickers =
        currentWatchlist?.tickers ?? [marketStore.getState().activeTicker];
      if (currentTickers.length > 0) {
        if (
          !currentTickers.includes(marketStore.getState().activeTicker) &&
          currentTickers[0]
        ) {
          await marketStore.getState().setActiveTicker(currentTickers[0]);
        }
        await marketStore.getState().refreshQuotes(currentTickers);
      }
      await marketStore.getState().refreshActiveCandles();
      onProviderAdopted();
    },
    [
      annotationStore,
      createProvider,
      marketStore,
      onProviderAdopted,
      preferencesStore,
      repo,
      watchlistStore,
    ]
  );

  const syncStatus: CloudSyncStatus = useMemo(() => {
    if (!authSession) return 'offline';
    if (cloudSyncError) return 'error';
    if (isSyncing) return 'syncing';
    if (isDirty) return 'dirty';
    return 'synced';
  }, [authSession, cloudSyncError, isSyncing, isDirty]);

  return {
    authSession,
    isSyncing,
    cloudSyncError,
    isDirty,
    syncStatus,
    entityCounts,
    getWorkspaceBytes,
    setLastSyncedHash,
    handleSyncNow,
    handleSignInCloud,
    handleSignUpCloud,
    handleSignInWithGoogle,
    handleSignOutCloud,
    handleDeleteCloudVault,
    handleExportLocalJson,
    handleImportLocalJson,
  };
}
