import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import {
  computeWorkspaceContentHash,
  garbageCollectWorkspace,
  mergeWorkspaceSnapshots,
  serializeWorkspaceBackup,
  WORKSPACE_QUOTAS,
  type WorkspaceBackup,
} from '../serialization/workspaceExport';
import { FirebaseSyncClient, type CloudAuthSession } from '../sync/firebaseSync';
import type { ChartAnnotation } from '../schemas/annotation';
import type { Watchlist } from '../schemas/watchlist';
import type { TradeEntry } from '../schemas/trade';
import type { PriceAlert } from '../schemas/alert';
import { InMemoryStorageRepository } from '../repositories/InMemoryStorageRepository';
import { DeterministicDemoProvider } from '../providers/DeterministicDemoProvider';
import { createMarketStore } from '../stores/marketStore';
import { createWatchlistStore } from '../stores/watchlistStore';
import { createAnnotationStore } from '../stores/annotationStore';
import { createPreferencesStore } from '../stores/preferencesStore';
import { useCloudSync, type UseCloudSyncResult } from '../../features/workspace/useCloudSync';

describe('Milestone 12: Anti-Bombing Quotas, Garbage Collection & Multi-Device Sync', () => {
  const baseTimestamp = 1711900000; // Reference unix seconds

  const mockAnnotation = (id: string, updatedAt = baseTimestamp): ChartAnnotation => ({
    id,
    ticker: 'AAPL',
    type: 'sticker',
    anchors: [{ timestamp: 1711800000, price: 180.5 }],
    payload: { emoji: '🚀', text: 'Target reached' },
    createdAt: updatedAt,
    updatedAt,
  });

  const mockWatchlist = (id: string, name = 'Tech', updatedAt = baseTimestamp): Watchlist => ({
    id,
    name,
    tickers: ['AAPL', 'MSFT', 'NVDA'],
    createdAt: updatedAt,
    updatedAt,
  });

  const mockTrade = (id: string, updatedAt = baseTimestamp): TradeEntry => ({
    id,
    ticker: 'AAPL',
    side: 'BUY',
    status: 'CLOSED',
    entryPrice: 175.0,
    exitPrice: 185.0,
    quantity: 10,
    entryTimestamp: 1711700000,
    exitTimestamp: 1711800000,
    setupTags: ['breakout'],
    notesMarkdown: 'Clean breakout',
    createdAt: updatedAt,
    updatedAt,
  });

  const mockAlert = (id: string, createdAt = baseTimestamp): PriceAlert => ({
    id,
    ticker: 'AAPL',
    targetPrice: 190.0,
    condition: 'CROSSING_UP',
    status: 'ACTIVE',
    note: 'Breakout above key level',
    createdAt,
  });

  describe('WORKSPACE_QUOTAS Definitions', () => {
    it('defines strict anti-bombing quotas matching the specification', () => {
      expect(WORKSPACE_QUOTAS.MAX_WATCHLISTS).toBe(20);
      expect(WORKSPACE_QUOTAS.MAX_TICKERS_PER_WATCHLIST).toBe(100);
      expect(WORKSPACE_QUOTAS.MAX_ANNOTATIONS).toBe(500);
      expect(WORKSPACE_QUOTAS.MAX_TRADES).toBe(500);
      expect(WORKSPACE_QUOTAS.MAX_ALERTS).toBe(100);
      expect(WORKSPACE_QUOTAS.MAX_TOMBSTONES).toBe(500);
      expect(WORKSPACE_QUOTAS.TOMBSTONE_TTL_SECONDS).toBe(30 * 24 * 60 * 60); // 30 days
      expect(WORKSPACE_QUOTAS.MAX_WORKSPACE_BYTES).toBe(150_000); // 150 KB
    });
  });

  describe('garbageCollectWorkspace()', () => {
    it('purges tombstones older than 30 days (TOMBSTONE_TTL_SECONDS)', () => {
      const nowSec = baseTimestamp;
      const freshTimestamp = nowSec - 5 * 24 * 60 * 60; // 5 days old
      const expiredTimestamp = nowSec - 31 * 24 * 60 * 60; // 31 days old

      const snapshot: WorkspaceBackup = {
        version: 1,
        exportedAt: nowSec,
        watchlists: [],
        annotations: [],
        trades: [],
        alerts: [],
        deletedIds: {
          'recent-deleted-ann': freshTimestamp,
          'ancient-deleted-ann': expiredTimestamp,
        },
      };

      const cleaned = garbageCollectWorkspace(snapshot, nowSec);
      expect(cleaned.deletedIds).toHaveProperty('recent-deleted-ann');
      expect(cleaned.deletedIds).not.toHaveProperty('ancient-deleted-ann');
    });

    it('permanently filters out entities matching active tombstones', () => {
      const nowSec = baseTimestamp;
      const snapshot: WorkspaceBackup = {
        version: 1,
        exportedAt: nowSec,
        watchlists: [mockWatchlist('wl-1'), mockWatchlist('wl-2')],
        annotations: [mockAnnotation('ann-1'), mockAnnotation('ann-2')],
        trades: [mockTrade('trade-1'), mockTrade('trade-2')],
        alerts: [mockAlert('alert-1'), mockAlert('alert-2')],
        deletedIds: {
          'wl-1': nowSec,
          'ann-2': nowSec,
          'trade-1': nowSec,
          'alert-2': nowSec,
        },
      };

      const cleaned = garbageCollectWorkspace(snapshot, nowSec);
      expect(cleaned.watchlists.map((w) => w.id)).toEqual(['wl-2']);
      expect(cleaned.annotations.map((a) => a.id)).toEqual(['ann-1']);
      expect(cleaned.trades.map((t) => t.id)).toEqual(['trade-2']);
      expect(cleaned.alerts.map((al) => al.id)).toEqual(['alert-1']);
    });

    it('caps tombstones to MAX_TOMBSTONES (500) keeping the most recent deletions', () => {
      const nowSec = baseTimestamp;
      const deletedIds: Record<string, number> = {};
      for (let i = 0; i < 600; i++) {
        deletedIds[`del-${i}`] = nowSec - (600 - i); // del-599 is newest
      }

      const snapshot: WorkspaceBackup = {
        version: 1,
        exportedAt: nowSec,
        watchlists: [],
        annotations: [],
        trades: [],
        alerts: [],
        deletedIds,
      };

      const cleaned = garbageCollectWorkspace(snapshot, nowSec);
      const keys = Object.keys(cleaned.deletedIds ?? {});
      expect(keys.length).toBe(WORKSPACE_QUOTAS.MAX_TOMBSTONES);
      expect(cleaned.deletedIds).toHaveProperty('del-599');
      expect(cleaned.deletedIds).not.toHaveProperty('del-0');
    });

    it('enforces maximum entity quotas by truncating overflown collections', () => {
      const nowSec = baseTimestamp;
      const overflownAnnotations: ChartAnnotation[] = [];
      for (let i = 0; i < 600; i++) {
        overflownAnnotations.push(mockAnnotation(`ann-${i}`));
      }

      const snapshot: WorkspaceBackup = {
        version: 1,
        exportedAt: nowSec,
        watchlists: [],
        annotations: overflownAnnotations,
        trades: [],
        alerts: [],
        deletedIds: {},
      };

      const cleaned = garbageCollectWorkspace(snapshot, nowSec);
      expect(cleaned.annotations.length).toBe(WORKSPACE_QUOTAS.MAX_ANNOTATIONS);
    });
  });

  describe('mergeWorkspaceSnapshots()', () => {
    it('unions tombstones and ensures deleted items on Device A are removed from Device B without resurrection', () => {
      const nowSec = baseTimestamp;
      // Device A deleted 'ann-to-delete'
      const deviceA: WorkspaceBackup = {
        version: 1,
        exportedAt: nowSec,
        watchlists: [mockWatchlist('wl-1')],
        annotations: [mockAnnotation('ann-keep')],
        trades: [],
        alerts: [],
        deletedIds: {
          'ann-to-delete': nowSec,
        },
      };

      // Device B still had 'ann-to-delete' before syncing
      const deviceB: WorkspaceBackup = {
        version: 1,
        exportedAt: nowSec - 100,
        watchlists: [mockWatchlist('wl-1')],
        annotations: [
          mockAnnotation('ann-keep'),
          mockAnnotation('ann-to-delete', nowSec - 500),
        ],
        trades: [],
        alerts: [],
        deletedIds: {},
      };

      const merged = mergeWorkspaceSnapshots(deviceB, deviceA, nowSec);

      // The tombstone from Device A must have purged 'ann-to-delete' from Device B
      expect(merged.annotations.map((a) => a.id)).toEqual(['ann-keep']);
      expect(merged.deletedIds).toHaveProperty('ann-to-delete');
    });

    it('merges entities by ID preserving the newer version', () => {
      const nowSec = baseTimestamp;
      const local: WorkspaceBackup = {
        version: 1,
        exportedAt: nowSec,
        watchlists: [
          {
            id: 'wl-1',
            name: 'Local Tech Name',
            tickers: ['AAPL'],
            createdAt: nowSec - 100,
            updatedAt: nowSec - 50,
          },
        ],
        annotations: [],
        trades: [],
        alerts: [],
        deletedIds: {},
      };

      const remote: WorkspaceBackup = {
        version: 1,
        exportedAt: nowSec,
        watchlists: [
          {
            id: 'wl-1',
            name: 'Remote Tech Name Newer',
            tickers: ['AAPL', 'GOOGL'],
            createdAt: nowSec - 100,
            updatedAt: nowSec - 10, // Newer!
          },
        ],
        annotations: [],
        trades: [],
        alerts: [],
        deletedIds: {},
      };

      const merged = mergeWorkspaceSnapshots(local, remote, nowSec);
      expect(merged.watchlists[0]?.name).toBe('Remote Tech Name Newer');
      expect(merged.watchlists[0]?.tickers).toEqual(['AAPL', 'GOOGL']);
    });

    it('preserves local API keys and credentials while syncing remote preferences', () => {
      const nowSec = baseTimestamp;
      const local: WorkspaceBackup = {
        version: 1,
        exportedAt: nowSec,
        watchlists: [],
        annotations: [],
        trades: [],
        alerts: [],
        deletedIds: {},
        preferences: {
          activeTicker: 'AAPL',
          activeTimeframe: '1D',
          activeWatchlistId: 'wl-default',
          providerMode: 'finnhub',
          finnhubApiKey: 'my-local-secret-finnhub-key',
          pollIntervalSec: 15,
          activeIndicators: ['CANDLES'],
          isSidebarCollapsed: false,
          firebaseApiKey: 'firebase-key-local',
          firebaseProjectId: 'project-local',
          deletedIds: {},
          cloudSyncEmail: '',
          cloudSyncUid: '',
          lastCloudSyncTimestamp: null,
        },
      };

      const remote: WorkspaceBackup = {
        version: 1,
        exportedAt: nowSec,
        watchlists: [],
        annotations: [],
        trades: [],
        alerts: [],
        deletedIds: {},
        preferences: {
          activeTicker: 'TSLA',
          activeTimeframe: '1h',
          activeWatchlistId: 'wl-default',
          providerMode: 'finnhub',
          finnhubApiKey: '', // Empty on remote
          pollIntervalSec: 5,
          activeIndicators: ['PRICE_15M'],
          isSidebarCollapsed: true,
          firebaseApiKey: '',
          firebaseProjectId: '',
          deletedIds: {},
          cloudSyncEmail: '',
          cloudSyncUid: '',
          lastCloudSyncTimestamp: null,
        },
      };

      const merged = mergeWorkspaceSnapshots(local, remote, nowSec);
      expect(merged.preferences?.activeTicker).toBe('TSLA');
      expect(merged.preferences?.isSidebarCollapsed).toBe(true);
      expect(merged.preferences?.finnhubApiKey).toBe('my-local-secret-finnhub-key');
      expect(merged.preferences?.firebaseApiKey).toBe('firebase-key-local');
    });

    it('adopts remote API keys and preferences when local client is a fresh default guest', () => {
      const nowSec = baseTimestamp;
      const localFreshDefault: WorkspaceBackup = {
        version: 1,
        exportedAt: nowSec + 1000, // Even if local exportedAt is newer
        watchlists: [],
        annotations: [],
        trades: [],
        alerts: [],
        deletedIds: {},
        preferences: {
          activeTicker: 'AAPL',
          activeTimeframe: '1D',
          activeWatchlistId: 'wl-default',
          providerMode: 'yahoo',
          finnhubApiKey: '', // Fresh device has no key!
          pollIntervalSec: 0,
          activeIndicators: ['CANDLES', 'VOLUME'],
          isSidebarCollapsed: false,
          firebaseApiKey: '',
          firebaseProjectId: '',
          deletedIds: {},
          cloudSyncEmail: '',
          cloudSyncUid: '',
          lastCloudSyncTimestamp: null,
        },
      };

      const remoteCloudVault: WorkspaceBackup = {
        version: 1,
        exportedAt: nowSec,
        watchlists: [],
        annotations: [mockAnnotation('remote-ann-1')],
        trades: [],
        alerts: [],
        deletedIds: {},
        preferences: {
          activeTicker: 'NVDA',
          activeTimeframe: '1W',
          activeWatchlistId: 'wl-tech',
          providerMode: 'finnhub',
          finnhubApiKey: 'remote-synced-finnhub-key',
          pollIntervalSec: 15,
          activeIndicators: ['CANDLES'],
          isSidebarCollapsed: true,
          firebaseApiKey: 'key-123',
          firebaseProjectId: 'proj-123',
          deletedIds: {},
          cloudSyncEmail: 'user@example.com',
          cloudSyncUid: 'uid-123',
          lastCloudSyncTimestamp: nowSec,
        },
      };

      const merged = mergeWorkspaceSnapshots(localFreshDefault, remoteCloudVault, nowSec + 1000);
      expect(merged.annotations).toHaveLength(1);
      expect(merged.preferences?.finnhubApiKey).toBe('remote-synced-finnhub-key');
      expect(merged.preferences?.providerMode).toBe('finnhub');
      expect(merged.preferences?.activeTicker).toBe('NVDA');
      expect(merged.preferences?.activeTimeframe).toBe('1D'); // Not hijacked by remote '1W'
      expect(merged.preferences?.isSidebarCollapsed).toBe(true);
    });

    it('preserves local activeTicker and activeTimeframe on initialized devices when merging a newer remote snapshot', () => {
      const nowSec = baseTimestamp;
      const localInitialized: WorkspaceBackup = {
        version: 1,
        exportedAt: nowSec,
        watchlists: [],
        annotations: [],
        trades: [],
        alerts: [],
        deletedIds: {},
        preferences: {
          activeTicker: 'AAPL',
          activeTimeframe: '15m',
          activeWatchlistId: 'wl-default',
          providerMode: 'finnhub',
          finnhubApiKey: 'my-key',
          pollIntervalSec: 15,
          activeIndicators: ['CANDLES'],
          isSidebarCollapsed: false,
          firebaseApiKey: 'fb-key',
          firebaseProjectId: 'fb-proj',
          deletedIds: {},
          cloudSyncEmail: 'user@example.com',
          cloudSyncUid: 'uid-123',
          lastCloudSyncTimestamp: nowSec - 500, // Device has synced before!
        },
      };

      const remoteCloudVault: WorkspaceBackup = {
        version: 1,
        exportedAt: nowSec + 100, // Newer remote export
        watchlists: [],
        annotations: [mockAnnotation('remote-ann-2')],
        trades: [],
        alerts: [],
        deletedIds: {},
        preferences: {
          activeTicker: 'NVDA', // Remote was looking at NVDA
          activeTimeframe: '1W',
          activeWatchlistId: 'wl-remote',
          providerMode: 'finnhub',
          finnhubApiKey: 'my-key',
          pollIntervalSec: 15,
          activeIndicators: ['CANDLES', 'VOLUME'], // Remote added volume indicator
          isSidebarCollapsed: true,
          firebaseApiKey: 'fb-key',
          firebaseProjectId: 'fb-proj',
          deletedIds: {},
          cloudSyncEmail: 'user@example.com',
          cloudSyncUid: 'uid-123',
          lastCloudSyncTimestamp: nowSec + 100,
        },
      };

      const merged = mergeWorkspaceSnapshots(localInitialized, remoteCloudVault, nowSec + 200);
      // Remote domain entity was merged
      expect(merged.annotations).toHaveLength(1);
      // Local activeIndicators and pollIntervalSec were preserved on initialized devices!
      expect(merged.preferences?.activeIndicators).toEqual(['CANDLES']);
      expect(merged.preferences?.pollIntervalSec).toBe(15);
      // Local ephemeral viewport navigation was preserved!
      expect(merged.preferences?.activeTicker).toBe('AAPL');
      expect(merged.preferences?.activeTimeframe).toBe('15m');
      expect(merged.preferences?.activeWatchlistId).toBe('wl-default');
      expect(merged.preferences?.isSidebarCollapsed).toBe(false);
    });
  });

  describe('FirebaseSyncClient', () => {
    const mockSession: CloudAuthSession = {
      uid: 'test-uid-123',
      email: 'trader@example.com',
      idToken: 'test-id-token',
      refreshToken: 'test-refresh-token',
      expiresAtMs: Date.now() + 3600000,
    };

    let client: FirebaseSyncClient;

    beforeEach(() => {
      client = new FirebaseSyncClient({
        apiKey: 'test-api-key',
        projectId: 'test-project-id',
      });
      vi.restoreAllMocks();
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('rejects payloads exceeding 150 KB anti-bombing cap with an informative error', async () => {
      // Create a giant array of annotations to exceed 150 KB
      const giantAnnotations: ChartAnnotation[] = [];
      for (let i = 0; i < 2000; i++) {
        giantAnnotations.push({
          id: `ann-${i}`,
          ticker: 'AAPL',
          type: 'sticker',
          anchors: [{ timestamp: 1711800000, price: 180.5 }],
          payload: { text: 'A'.repeat(500) },
          createdAt: baseTimestamp,
          updatedAt: baseTimestamp,
        });
      }

      const overflownBackup: WorkspaceBackup = {
        version: 1,
        exportedAt: baseTimestamp,
        watchlists: [],
        annotations: giantAnnotations,
        trades: [],
        alerts: [],
        deletedIds: {},
      };

      await expect(client.pushWorkspace(mockSession, overflownBackup)).rejects.toThrow(
        /exceeds maximum quota of 150000 bytes/
      );
    });

    it('skips redundant pushes when content hash is identical and cooldown is active', async () => {
      const backup: WorkspaceBackup = {
        version: 1,
        exportedAt: baseTimestamp,
        watchlists: [mockWatchlist('wl-1')],
        annotations: [],
        trades: [],
        alerts: [],
        deletedIds: {},
      };

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            name: `projects/test-project-id/databases/(default)/documents/workspaces/${mockSession.uid}`,
            fields: {
              payloadJson: { stringValue: JSON.stringify(backup) },
              updatedAt: { integerValue: String(baseTimestamp) },
              byteLength: { integerValue: '100' },
              version: { integerValue: '1' },
            },
          }),
        } as unknown as Response;
      });

      // First push succeeds
      const result1 = await client.pushWorkspace(mockSession, backup);
      expect(result1.byteLength).toBeGreaterThan(0);
      expect(result1.skipped).toBe(false);
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      // Immediate second push with identical backup triggers deduplication/cooldown
      const result2 = await client.pushWorkspace(mockSession, backup);
      expect(result2.byteLength).toBe(result1.byteLength);
      expect(result2.skipped).toBe(true);
      // Fetch should NOT be called a second time
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('pulls workspace cleanly and handles 404 (document does not exist yet)', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: false,
        status: 404,
        json: async () => ({ error: { message: 'Document not found' } }),
      } as unknown as Response);

      const doc = await client.pullWorkspace(mockSession);
      expect(doc).toBeNull();
    });

    it('deletes workspace cloud vault cleanly via DELETE endpoint', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({}),
      } as unknown as Response);

      await client.deleteWorkspaceVault(mockSession);
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining(`/workspaces/${mockSession.uid}`),
        expect.objectContaining({ method: 'DELETE' })
      );
    });

    it('exchanges Google OAuth credentials via signInWithGoogleIdp and includes updateMask on pushWorkspace', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            localId: 'google-uid-999',
            email: 'google.user@gmail.com',
            idToken: 'firebase-jwt-from-google',
            refreshToken: 'firebase-refresh-from-google',
            expiresIn: '3600',
          }),
        } as unknown as Response)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          text: async () => '{}',
        } as unknown as Response);

      const session = await client.signInWithGoogleIdp({
        idToken: 'google-oauth-id-token',
      });

      expect(session.uid).toBe('google-uid-999');
      expect(session.email).toBe('google.user@gmail.com');
      expect(session.idToken).toBe('firebase-jwt-from-google');
      expect(fetchSpy.mock.calls[0]?.[0]).toContain(
        'https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=test-api-key'
      );

      const backup: WorkspaceBackup = {
        version: 1,
        exportedAt: baseTimestamp,
        watchlists: [mockWatchlist('wl-google')],
        annotations: [],
        trades: [],
        alerts: [],
        deletedIds: {},
      };
      await client.pushWorkspace(session, backup);
      expect(fetchSpy.mock.calls[1]?.[0]).toContain(
        'updateMask.fieldPaths=payloadJson&updateMask.fieldPaths=updatedAt&updateMask.fieldPaths=byteLength&updateMask.fieldPaths=version'
      );
    });
  });

  describe('Milestone 13: computeWorkspaceContentHash & Smart Deduplication', () => {
    it('computes identical content hash regardless of exportedAt or preferences.lastCloudSyncTimestamp', () => {
      const snap1: WorkspaceBackup = {
        version: 1,
        exportedAt: 1711900000,
        watchlists: [mockWatchlist('wl-1')],
        annotations: [mockAnnotation('ann-1')],
        trades: [mockTrade('tr-1')],
        alerts: [],
        deletedIds: { 'old-1': 1711800000 },
        preferences: {
          activeTicker: 'AAPL',
          activeTimeframe: '1D',
          activeWatchlistId: 'wl-1',
          providerMode: 'demo',
          finnhubApiKey: '',
          pollIntervalSec: 15,
          activeIndicators: ['CANDLES'],
          isSidebarCollapsed: false,
          firebaseApiKey: 'key-123',
          firebaseProjectId: 'proj-123',
          deletedIds: {},
          cloudSyncEmail: 'user@example.com',
          cloudSyncUid: 'uid-123',
          lastCloudSyncTimestamp: 1711899999,
        },
      };

      const snap2: WorkspaceBackup = {
        version: 1,
        exportedAt: 1712000000, // Later export time
        watchlists: [mockWatchlist('wl-1')],
        annotations: [mockAnnotation('ann-1')],
        trades: [mockTrade('tr-1')],
        alerts: [],
        deletedIds: { 'old-1': 1711800000 },
        preferences: {
          activeTicker: 'AAPL',
          activeTimeframe: '1D',
          activeWatchlistId: 'wl-1',
          providerMode: 'demo',
          finnhubApiKey: '',
          pollIntervalSec: 15,
          activeIndicators: ['CANDLES'],
          isSidebarCollapsed: false,
          firebaseApiKey: 'key-123',
          firebaseProjectId: 'proj-123',
          deletedIds: {},
          cloudSyncEmail: 'user@example.com',
          cloudSyncUid: 'uid-123',
          lastCloudSyncTimestamp: 1712000000, // Updated sync time
        },
      };

      const hash1 = computeWorkspaceContentHash(snap1);
      const hash2 = computeWorkspaceContentHash(snap2);

      expect(hash1).toBe(hash2);
      expect(typeof hash1).toBe('string');
      expect(hash1.length).toBeGreaterThan(0);
    });

    it('computes different content hash when domain entities or anchors change', () => {
      const baseSnap: WorkspaceBackup = {
        version: 1,
        exportedAt: 1711900000,
        watchlists: [mockWatchlist('wl-1')],
        annotations: [mockAnnotation('ann-1')],
        trades: [mockTrade('tr-1')],
        alerts: [],
        deletedIds: {},
      };

      const modifiedSnap: WorkspaceBackup = {
        ...baseSnap,
        annotations: [
          {
            ...mockAnnotation('ann-1'),
            anchors: [{ timestamp: 1711800000, price: 185.0 }], // Modified price
          },
        ],
      };

      expect(computeWorkspaceContentHash(baseSnap)).not.toBe(
        computeWorkspaceContentHash(modifiedSnap)
      );
    });

    it('deduplicates pushWorkspace when content hash matches even if exportedAt changes', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
        return {
          ok: true,
          status: 200,
          text: async () => '{}',
        } as unknown as Response;
      });

      const client = new FirebaseSyncClient(
        { apiKey: 'test-api-key', projectId: 'test-project-id' },
        { minCooldownMs: 0 }
      );

      const session: CloudAuthSession = {
        uid: 'user-123',
        email: 'user@example.com',
        idToken: 'token-abc',
        refreshToken: 'refresh-abc',
        expiresAtMs: Date.now() + 3600000,
      };

      const backup1: WorkspaceBackup = {
        version: 1,
        exportedAt: 1711900000,
        watchlists: [mockWatchlist('wl-1')],
        annotations: [],
        trades: [],
        alerts: [],
        deletedIds: {},
      };

      // First push executes HTTP PATCH
      const res1 = await client.pushWorkspace(session, backup1);
      expect(res1.skipped).toBe(false);
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      // Second push has different exportedAt but identical content
      const backup2: WorkspaceBackup = {
        ...backup1,
        exportedAt: 1711909999,
      };

      const res2 = await client.pushWorkspace(session, backup2);
      expect(res2.skipped).toBe(true);
      // HTTP PATCH should NOT have been called a second time
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('computes identical content hash when ephemeral viewport state (activeTicker, activeTimeframe, activeWatchlistId, isSidebarCollapsed) changes', () => {
      const snap1: WorkspaceBackup = {
        version: 1,
        exportedAt: 1711900000,
        watchlists: [mockWatchlist('wl-1')],
        annotations: [mockAnnotation('ann-1')],
        trades: [],
        alerts: [],
        deletedIds: {},
        preferences: {
          activeTicker: 'AAPL',
          activeTimeframe: '1D',
          activeWatchlistId: 'wl-1',
          providerMode: 'demo',
          finnhubApiKey: '',
          pollIntervalSec: 15,
          activeIndicators: ['CANDLES'],
          isSidebarCollapsed: false,
          firebaseApiKey: 'key-123',
          firebaseProjectId: 'proj-123',
          deletedIds: {},
          cloudSyncEmail: 'user@example.com',
          cloudSyncUid: 'uid-123',
          lastCloudSyncTimestamp: 1711899999,
        },
      };

      const snap2: WorkspaceBackup = {
        ...snap1,
        preferences: {
          ...snap1.preferences!,
          activeTicker: 'NVDA', // Navigated to different stock
          activeTimeframe: '15m', // Changed scope
          activeWatchlistId: 'wl-2', // Switched tab
          isSidebarCollapsed: true, // Collapsed sidebar
        },
      };

      expect(computeWorkspaceContentHash(snap1)).toBe(
        computeWorkspaceContentHash(snap2)
      );
    });

    it('computes different content hash when persistent account preferences change', () => {
      const snap1: WorkspaceBackup = {
        version: 1,
        exportedAt: 1711900000,
        watchlists: [mockWatchlist('wl-1')],
        annotations: [mockAnnotation('ann-1')],
        trades: [],
        alerts: [],
        deletedIds: {},
        preferences: {
          activeTicker: 'AAPL',
          activeTimeframe: '1D',
          activeWatchlistId: 'wl-1',
          providerMode: 'demo',
          finnhubApiKey: '',
          pollIntervalSec: 15,
          activeIndicators: ['CANDLES'],
          isSidebarCollapsed: false,
          firebaseApiKey: 'key-123',
          firebaseProjectId: 'proj-123',
          deletedIds: {},
          cloudSyncEmail: 'user@example.com',
          cloudSyncUid: 'uid-123',
          lastCloudSyncTimestamp: 1711899999,
        },
      };

      const snap2: WorkspaceBackup = {
        ...snap1,
        preferences: {
          ...snap1.preferences!,
          providerMode: 'finnhub',
          finnhubApiKey: 'new-key-123',
        },
      };

      expect(computeWorkspaceContentHash(snap1)).not.toBe(
        computeWorkspaceContentHash(snap2)
      );
    });

    it('computes identical content hash when activeIndicators or pollIntervalSec change (local view isolation)', () => {
      const snap1: WorkspaceBackup = {
        version: 1,
        exportedAt: 1711900000,
        watchlists: [mockWatchlist('wl-1')],
        annotations: [mockAnnotation('ann-1')],
        trades: [],
        alerts: [],
        deletedIds: {},
        preferences: {
          activeTicker: 'AAPL',
          activeTimeframe: '1D',
          activeWatchlistId: 'wl-1',
          providerMode: 'demo',
          finnhubApiKey: '',
          pollIntervalSec: 15,
          activeIndicators: ['CANDLES'],
          isSidebarCollapsed: false,
          firebaseApiKey: 'key-123',
          firebaseProjectId: 'proj-123',
          deletedIds: {},
          cloudSyncEmail: 'user@example.com',
          cloudSyncUid: 'uid-123',
          lastCloudSyncTimestamp: 1711899999,
        },
      };

      const snap2: WorkspaceBackup = {
        ...snap1,
        preferences: {
          ...snap1.preferences!,
          activeIndicators: ['PRICE_15M', 'SMA_20', 'EMA_50', 'BB_20', 'VWAP', 'RSI_14', 'VOLUME'],
          pollIntervalSec: 300,
        },
      };

      expect(computeWorkspaceContentHash(snap1)).toBe(
        computeWorkspaceContentHash(snap2)
      );
    });

    it('changes computeWorkspaceContentHash when TradeEntry.linkedAnnotationId is mutated', () => {
      const baseTrade = mockTrade('tr-link-1');
      const snapWithoutLink: WorkspaceBackup = {
        version: 1,
        exportedAt: 1711900000,
        watchlists: [mockWatchlist('wl-1')],
        annotations: [mockAnnotation('ann-1')],
        trades: [baseTrade],
        alerts: [],
        deletedIds: {},
      };

      const snapWithLink: WorkspaceBackup = {
        ...snapWithoutLink,
        trades: [
          {
            ...baseTrade,
            linkedAnnotationId: 'ann-1',
          },
        ],
      };

      const snapWithDifferentLink: WorkspaceBackup = {
        ...snapWithoutLink,
        trades: [
          {
            ...baseTrade,
            linkedAnnotationId: 'ann-2',
          },
        ],
      };

      const hashNone = computeWorkspaceContentHash(snapWithoutLink);
      const hashOne = computeWorkspaceContentHash(snapWithLink);
      const hashTwo = computeWorkspaceContentHash(snapWithDifferentLink);

      expect(hashNone).not.toBe(hashOne);
      expect(hashOne).not.toBe(hashTwo);
    });
  });

  describe('AUD-008: Strict Tie-Breaking, Alert Status Progression & useCloudSync Trade/Alert Preservation', () => {
    it('preserves local TRIGGERED and DISMISSED alerts when remote has ACTIVE alerts with identical createdAt', () => {
      const nowSec = baseTimestamp;
      const local: WorkspaceBackup = {
        version: 1,
        exportedAt: nowSec,
        watchlists: [],
        annotations: [],
        trades: [],
        alerts: [
          {
            id: 'alert-triggered-local',
            ticker: 'AAPL',
            targetPrice: 190,
            condition: 'CROSSING_UP',
            status: 'TRIGGERED',
            note: 'Hit target',
            createdAt: nowSec - 100,
          },
          {
            id: 'alert-dismissed-local',
            ticker: 'NVDA',
            targetPrice: 130,
            condition: 'CROSSING_DOWN',
            status: 'DISMISSED',
            note: 'Cancelled',
            createdAt: nowSec - 100,
          },
          {
            id: 'alert-active-local',
            ticker: 'MSFT',
            targetPrice: 420,
            condition: 'CROSSING_UP',
            status: 'ACTIVE',
            note: 'Watch',
            createdAt: nowSec - 100,
          },
        ],
        deletedIds: {},
      };

      const remote: WorkspaceBackup = {
        version: 1,
        exportedAt: nowSec,
        watchlists: [],
        annotations: [],
        trades: [],
        alerts: [
          {
            id: 'alert-triggered-local',
            ticker: 'AAPL',
            targetPrice: 190,
            condition: 'CROSSING_UP',
            status: 'ACTIVE',
            note: 'Hit target',
            createdAt: nowSec - 100,
          },
          {
            id: 'alert-dismissed-local',
            ticker: 'NVDA',
            targetPrice: 130,
            condition: 'CROSSING_DOWN',
            status: 'ACTIVE',
            note: 'Cancelled',
            createdAt: nowSec - 100,
          },
          {
            id: 'alert-active-local',
            ticker: 'MSFT',
            targetPrice: 420,
            condition: 'CROSSING_UP',
            status: 'TRIGGERED',
            note: 'Watch',
            createdAt: nowSec - 100,
            triggeredAt: nowSec - 50,
          },
        ],
        deletedIds: {},
      };

      const merged = mergeWorkspaceSnapshots(local, remote, nowSec);
      const byId = new Map(merged.alerts.map((a) => [a.id, a]));

      expect(byId.get('alert-triggered-local')?.status).toBe('TRIGGERED');
      expect(byId.get('alert-dismissed-local')?.status).toBe('DISMISSED');
      expect(byId.get('alert-active-local')?.status).toBe('TRIGGERED');
      expect(byId.get('alert-active-local')?.triggeredAt).toBe(nowSec - 50);
    });

    it('preserves same-second local edits in mergeCollections via strict > timestamp comparison', () => {
      const nowSec = baseTimestamp;
      const local: WorkspaceBackup = {
        version: 1,
        exportedAt: nowSec,
        watchlists: [mockWatchlist('wl-tie', 'Local Edited Same Second', nowSec)],
        annotations: [],
        trades: [],
        alerts: [],
        deletedIds: {},
      };
      const remote: WorkspaceBackup = {
        version: 1,
        exportedAt: nowSec,
        watchlists: [mockWatchlist('wl-tie', 'Remote Stale Same Second', nowSec)],
        annotations: [],
        trades: [],
        alerts: [],
        deletedIds: {},
      };

      const merged = mergeWorkspaceSnapshots(local, remote, nowSec);
      expect(merged.watchlists[0]?.name).toBe('Local Edited Same Second');
    });

    function createHookDom() {
      (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
      const prevWindow = (globalThis as any).window;
      const prevDocument = (globalThis as any).document;

      const createMockEl = (tag = 'div') => {
        const el: any = {
          tagName: tag.toUpperCase(),
          nodeType: 1,
          style: {},
          attributes: {} as Record<string, string>,
          children: [] as any[],
          ownerDocument: null as any,
          parentNode: null as any,
          setAttribute: (k: string, v: string) => {
            el.attributes[k] = v;
          },
          removeAttribute: (k: string) => {
            delete el.attributes[k];
          },
          appendChild: (c: any) => {
            el.children.push(c);
            c.parentNode = el;
            return c;
          },
          removeChild: (c: any) => {
            const idx = el.children.indexOf(c);
            if (idx !== -1) el.children.splice(idx, 1);
            c.parentNode = null;
            return c;
          },
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          click: vi.fn(),
        };
        return el;
      };

      const mockWindow: any = {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        HTMLIFrameElement: class {},
      };
      const mockDocument: any = {
        nodeType: 9,
        visibilityState: 'visible',
        activeElement: null,
        body: createMockEl('body'),
        createElement: (tag: string) => {
          const el = createMockEl(tag);
          el.ownerDocument = mockDocument;
          return el;
        },
        createTextNode: (text: string) => ({ nodeType: 3, nodeValue: text }),
        createComment: () => ({ nodeType: 8 }),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        defaultView: mockWindow,
      };
      mockWindow.document = mockDocument;
      (globalThis as any).window = mockWindow;
      (globalThis as any).document = mockDocument;

      return {
        restore: () => {
          (globalThis as any).window = prevWindow;
          (globalThis as any).document = prevDocument;
        },
      };
    }

    it('hydrates trades/alerts on isHydrated without false dirty flag, preserves them in sync/export/import, and refreshes expired tokens on vault delete', async () => {
      const dom = createHookDom();
      const container = (globalThis as any).document.createElement('div');
      const root = createRoot(container);

      const repo = new InMemoryStorageRepository();
      const initialTrade = mockTrade('tr-boot-1');
      const initialAlert = mockAlert('al-boot-1');
      await repo.saveTrades([initialTrade]);
      await repo.saveAlerts([initialAlert]);

      const demoProvider = new DeterministicDemoProvider();
      const altProvider = new DeterministicDemoProvider();
      const createProviderSpy = vi.fn(() => altProvider);

      const marketStore = createMarketStore(demoProvider);
      const setProviderSpy = vi.spyOn(marketStore.getState(), 'setProvider');
      const watchlistStore = createWatchlistStore(repo);
      const annotationStore = createAnnotationStore(repo);
      const preferencesStore = createPreferencesStore(repo, {
        providerMode: 'demo',
        finnhubApiKey: '',
        firebaseApiKey: 'test-firebase-key',
        firebaseProjectId: 'test-firebase-project',
      });
      await Promise.all([
        watchlistStore.getState().hydrate(),
        annotationStore.getState().hydrate(),
        preferencesStore.getState().hydrate(),
      ]);

      let syncApi: UseCloudSyncResult | null = null;
      function HookHarness({ hydrated }: { hydrated: boolean }) {
        syncApi = useCloudSync({
          repo,
          marketStore,
          watchlistStore,
          annotationStore,
          preferencesStore,
          isHydrated: hydrated,
          createProvider: createProviderSpy,
          onProviderAdopted: vi.fn(),
        });
        return null;
      }

      try {
        await act(async () => {
          root.render(createElement(HookHarness, { hydrated: false }));
        });

        // Simulate App.tsx setting lastSyncedHash before flipping isHydrated -> true
        const prefs = preferencesStore.getState().preferences;
        syncApi!.setLastSyncedHash(
          computeWorkspaceContentHash({
            version: 1,
            exportedAt: 1,
            watchlists: watchlistStore.getState().watchlists,
            annotations: annotationStore.getState().annotations,
            trades: [],
            alerts: [],
            deletedIds: prefs.deletedIds ?? {},
            preferences: prefs,
          })
        );

        await act(async () => {
          root.render(createElement(HookHarness, { hydrated: true }));
          await new Promise((r) => setTimeout(r, 20));
        });

        expect(syncApi!.entityCounts.trades).toBe(1);
        expect(syncApi!.entityCounts.alerts).toBe(1);
        expect(syncApi!.getWorkspaceBytes()).toBeGreaterThan(0);
        expect(syncApi!.isDirty).toBe(false);

        // Export JSON should asynchronously include trades & alerts
        let exportedBlobText = '';
        const origBlob = globalThis.Blob;
        const origCreateObjUrl = globalThis.URL.createObjectURL;
        const origRevokeObjUrl = globalThis.URL.revokeObjectURL;
        vi.spyOn(globalThis, 'Blob').mockImplementation((parts: any) => {
          exportedBlobText = String(parts?.[0] ?? '');
          return { size: exportedBlobText.length } as unknown as Blob;
        });
        globalThis.URL.createObjectURL = vi.fn(() => 'blob:mock-export');
        globalThis.URL.revokeObjectURL = vi.fn();

        await act(async () => {
          await syncApi!.handleExportLocalJson();
        });
        const exportedJson = JSON.parse(exportedBlobText);
        expect(exportedJson.trades).toHaveLength(1);
        expect(exportedJson.trades[0].id).toBe('tr-boot-1');
        expect(exportedJson.alerts).toHaveLength(1);
        expect(exportedJson.alerts[0].id).toBe('al-boot-1');

        globalThis.Blob = origBlob;
        globalThis.URL.createObjectURL = origCreateObjUrl;
        globalThis.URL.revokeObjectURL = origRevokeObjUrl;

        // handleSyncNow merges remote trades/alerts and persists them back to repo
        const remoteBackup: WorkspaceBackup = {
          version: 1,
          exportedAt: baseTimestamp + 100,
          watchlists: watchlistStore.getState().watchlists,
          annotations: [],
          trades: [mockTrade('tr-remote-2', baseTimestamp + 50)],
          alerts: [mockAlert('al-remote-2', baseTimestamp + 50)],
          deletedIds: {},
        };

        const session: CloudAuthSession = {
          uid: 'uid-sync-1',
          email: 'sync@example.com',
          idToken: 'token-valid',
          refreshToken: 'refresh-valid',
          expiresAtMs: Date.now() + 3600_000,
        };

        vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
          const method = init?.method ?? 'GET';
          if (method === 'GET' && String(url).includes('/workspaces/')) {
            return {
              ok: true,
              status: 200,
              json: async () => ({
                fields: {
                  payloadJson: { stringValue: JSON.stringify(remoteBackup) },
                  updatedAt: { integerValue: String(baseTimestamp + 100) },
                },
              }),
            } as unknown as Response;
          }
          return {
            ok: true,
            status: 200,
            text: async () => '{}',
          } as unknown as Response;
        });

        await act(async () => {
          await syncApi!.handleSyncNow(session);
        });

        const persistedTradesAfterSync = await repo.getTrades();
        const persistedAlertsAfterSync = await repo.getAlerts();
        expect(persistedTradesAfterSync.map((t) => t.id).sort()).toEqual([
          'tr-boot-1',
          'tr-remote-2',
        ]);
        expect(persistedAlertsAfterSync.map((a) => a.id).sort()).toEqual([
          'al-boot-1',
          'al-remote-2',
        ]);
        expect(syncApi!.entityCounts.trades).toBe(2);
        expect(syncApi!.entityCounts.alerts).toBe(2);

        // handleImportLocalJson persists trades/alerts and updates provider when providerMode/finnhubApiKey changes
        const importedBackupJson = serializeWorkspaceBackup({
          watchlists: watchlistStore.getState().watchlists,
          annotations: [],
          trades: [mockTrade('tr-imported-9')],
          alerts: [mockAlert('al-imported-9')],
          preferences: {
            ...preferencesStore.getState().preferences,
            providerMode: 'finnhub',
            finnhubApiKey: 'imported-fh-key',
          },
        });
        const mockFile = {
          text: async () => importedBackupJson,
        } as unknown as File;

        await act(async () => {
          await syncApi!.handleImportLocalJson(mockFile);
        });

        expect((await repo.getTrades()).map((t) => t.id)).toEqual(['tr-imported-9']);
        expect((await repo.getAlerts()).map((a) => a.id)).toEqual(['al-imported-9']);
        expect(syncApi!.entityCounts.trades).toBe(1);
        expect(syncApi!.entityCounts.alerts).toBe(1);
        expect(createProviderSpy).toHaveBeenCalledWith('finnhub', 'imported-fh-key');
        expect(setProviderSpy).toHaveBeenCalledTimes(1);

        // handleDeleteCloudVault refreshes expired session before DELETE and catches errors cleanly
        const refreshSpy = vi
          .spyOn(FirebaseSyncClient.prototype, 'refreshSession')
          .mockResolvedValueOnce({
            ...session,
            idToken: 'still-near-expiry',
            expiresAtMs: Date.now() + 10_000, // < 60_000 so handleDeleteCloudVault MUST refresh again
          })
          .mockResolvedValueOnce({
            ...session,
            idToken: 'fresh-for-delete',
            expiresAtMs: Date.now() + 3600_000,
          });
        const deleteVaultSpy = vi
          .spyOn(FirebaseSyncClient.prototype, 'deleteWorkspaceVault')
          .mockResolvedValueOnce(undefined);

        const expiredSession: CloudAuthSession = {
          ...session,
          expiresAtMs: Date.now() - 10_000,
        };
        vi.spyOn(FirebaseSyncClient.prototype, 'signInWithEmail').mockResolvedValueOnce(
          expiredSession
        );
        vi.spyOn(FirebaseSyncClient.prototype, 'pullWorkspace').mockResolvedValueOnce(null);
        vi.spyOn(FirebaseSyncClient.prototype, 'pushWorkspace').mockResolvedValueOnce({
          syncedAt: baseTimestamp,
          byteLength: 100,
        });

        await act(async () => {
          await syncApi!.handleSignInCloud('sync@example.com', 'password123', {
            apiKey: 'test-firebase-key',
            projectId: 'test-firebase-project',
          });
        });

        await act(async () => {
          await syncApi!.handleDeleteCloudVault();
        });

        expect(refreshSpy).toHaveBeenCalledTimes(2);
        expect(deleteVaultSpy).toHaveBeenCalledWith(
          expect.objectContaining({ idToken: 'fresh-for-delete' })
        );

        // Error during handleDeleteCloudVault is captured in cloudSyncError
        deleteVaultSpy.mockRejectedValueOnce(new Error('Vault delete failed'));
        await act(async () => {
          await syncApi!.handleDeleteCloudVault();
        });
        expect(syncApi!.cloudSyncError).toBe('Vault delete failed');
      } finally {
        await act(async () => {
          root.unmount();
        });
        dom.restore();
      }
    });
  });
});
