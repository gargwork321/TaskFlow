import { useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';
import { getTaskList } from '../data/tasksRepository';
import type { TaskListSnapshot } from '../data/tasksRepository';
import {
  downloadTaskChanges,
  syncPendingTaskOperations,
} from './taskSyncService';

const SYNC_INTERVAL_MS = 5_000;
const syncHost = Platform.OS === 'android' ? '10.0.2.2' : '127.0.0.1';
const syncBaseUrl = `http://${syncHost}:3001`;

export type ConnectionStatus = 'unknown' | 'offline' | 'online';

const getConnectionStatus = ({
  isConnected,
  isInternetReachable,
}: NetInfoState): ConnectionStatus => {
  if (isConnected === false || isInternetReachable === false) {
    return 'offline';
  }
  return isConnected && isInternetReachable ? 'online' : 'unknown';
};

export const useTaskSync = (
  databaseReady: boolean,
  onTaskListChanged: (snapshot: TaskListSnapshot) => void,
) => {
  const [connectionStatus, setConnectionStatus] =
    useState<ConnectionStatus>('unknown');
  const [syncingTaskId, setSyncingTaskId] = useState<string | null>(null);
  const [syncUnavailable, setSyncUnavailable] = useState(false);
  const syncOnDemand = useRef<(() => Promise<void>) | undefined>(undefined);

  useEffect(() => {
    const canSync = __DEV__ && databaseReady;
    let mounted = true;
    let online = false;
    let connectionRevision = 0;
    let needsSnapshot = false;
    let activeRun: AbortController | undefined;

    const sync = async () => {
      const state = AppState.currentState;
      if (
        !canSync ||
        !mounted ||
        !online ||
        activeRun ||
        (state !== null && state !== 'active')
      ) {
        return;
      }

      const controller = new AbortController();
      activeRun = controller;
      try {
        await syncPendingTaskOperations(
          `${syncBaseUrl}/task-operations`,
          controller.signal,
          taskId => {
            needsSnapshot = true;
            if (mounted) {
              setSyncingTaskId(taskId);
            }
          },
        );
        const downloaded = await downloadTaskChanges(
          `${syncBaseUrl}/task-changes`,
          controller.signal,
        );
        needsSnapshot ||= downloaded.changed;
        if (needsSnapshot && mounted) {
          const snapshot = await getTaskList();
          needsSnapshot = false;
          if (mounted) {
            onTaskListChanged(snapshot);
          }
        }
        if (mounted && !controller.signal.aborted) {
          setSyncUnavailable(!downloaded.available);
        }
      } catch {
        needsSnapshot = true;
        if (mounted) {
          setSyncUnavailable(true);
        }
        console.warn('Task sync could not access the local task database.');
      } finally {
        activeRun = undefined;
        if (mounted) {
          setSyncingTaskId(null);
        }
      }
    };

    const suspendSync = () => {
      online = false;
      activeRun?.abort();
      if (mounted) {
        setSyncingTaskId(null);
      }
    };

    const refreshConnection = () => {
      suspendSync();
      const revision = ++connectionRevision;
      // Refresh the device state before using reachability cached in the background.
      NetInfo.refresh().catch(() => {
        if (mounted && revision === connectionRevision) {
          setConnectionStatus('unknown');
        }
      });
    };

    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') {
        refreshConnection();
      } else {
        suspendSync();
      }
    });

    const unsubscribeNetwork = NetInfo.addEventListener(state => {
      if (!mounted) {
        return;
      }
      connectionRevision += 1;
      const status = getConnectionStatus(state);
      setConnectionStatus(status);
      if (status === 'online') {
        online = true;
        sync();
      } else {
        suspendSync();
      }
    });

    // Poll for remote changes and server recovery while the device is online.
    const timer = canSync ? setInterval(sync, SYNC_INTERVAL_MS) : undefined;
    syncOnDemand.current = canSync ? sync : undefined;
    refreshConnection();

    return () => {
      mounted = false;
      syncOnDemand.current = undefined;
      suspendSync();
      clearInterval(timer);
      subscription.remove();
      unsubscribeNetwork();
    };
  }, [databaseReady, onTaskListChanged]);

  return {
    connectionStatus,
    syncingTaskId,
    syncUnavailable,
    requestSync: () => syncOnDemand.current?.(),
  };
};
