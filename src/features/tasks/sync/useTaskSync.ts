import { useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { getTaskList } from '../data/tasksRepository';
import type { TaskListSnapshot } from '../data/tasksRepository';
import { syncPendingTaskOperations } from './taskSyncService';

const SYNC_INTERVAL_MS = 5_000;
const mockHost = Platform.OS === 'android' ? '10.0.2.2' : '127.0.0.1';
const mockEndpoint = `http://${mockHost}:3001/task-operations`;

export const useTaskSync = (
  databaseReady: boolean,
  onTaskListChanged: (snapshot: TaskListSnapshot) => void,
) => {
  const [syncingTaskId, setSyncingTaskId] = useState<string | null>(null);
  const [syncUnavailable, setSyncUnavailable] = useState(false);
  const syncOnDemand = useRef<(() => void) | undefined>(undefined);

  useEffect(() => {
    if (!__DEV__ || !databaseReady) {
      return;
    }

    let mounted = true;
    let online = false;
    let needsSnapshot = false;
    let activeRun: AbortController | undefined;

    const sync = async () => {
      const state = AppState.currentState;
      if (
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
          mockEndpoint,
          controller.signal,
          taskId => {
            needsSnapshot = true;
            if (mounted) {
              setSyncingTaskId(taskId);
            }
          },
        );
        if (needsSnapshot && mounted) {
          const snapshot = await getTaskList();
          needsSnapshot = false;
          if (mounted) {
            onTaskListChanged(snapshot);
          }
        }
        if (mounted) {
          setSyncUnavailable(false);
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
      // Refresh the device state before using reachability cached in the background.
      NetInfo.refresh().catch(suspendSync);
    };

    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') {
        refreshConnection();
      } else {
        suspendSync();
      }
    });

    const unsubscribeNetwork = NetInfo.addEventListener(state => {
      if (state.isConnected === true && state.isInternetReachable === true) {
        online = true;
        sync();
      } else {
        suspendSync();
      }
    });

    // Poll for a restarted mock API only when the device is online.
    const timer = setInterval(sync, SYNC_INTERVAL_MS);
    syncOnDemand.current = sync;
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
    syncingTaskId,
    syncUnavailable,
    requestSync: () => syncOnDemand.current?.(),
  };
};
