import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { listTasks } from '../data/tasksRepository';
import type { Task } from '../domain/Task';
import { syncPendingTaskOperations } from './taskSyncService';

const SYNC_INTERVAL_MS = 5_000;
const mockHost = Platform.OS === 'android' ? '10.0.2.2' : '127.0.0.1';
const mockEndpoint = `http://${mockHost}:3001/task-operations`;

export const useTaskSync = (
  databaseReady: boolean,
  onTasksChanged: (tasks: Task[]) => void,
) => {
  useEffect(() => {
    if (!__DEV__ || !databaseReady) {
      return;
    }

    let mounted = true;
    let online = false;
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
        if (await syncPendingTaskOperations(mockEndpoint, controller.signal)) {
          const tasks = await listTasks();
          if (mounted) {
            onTasksChanged(tasks);
          }
        }
      } catch {
        console.warn('Task sync could not access the local task database.');
      } finally {
        activeRun = undefined;
      }
    };

    const suspendSync = () => {
      online = false;
      activeRun?.abort();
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
    refreshConnection();

    return () => {
      mounted = false;
      suspendSync();
      clearInterval(timer);
      subscription.remove();
      unsubscribeNetwork();
    };
  }, [databaseReady, onTasksChanged]);
};
