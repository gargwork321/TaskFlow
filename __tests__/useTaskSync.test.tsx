import React from 'react';
import { AppState } from 'react-native';
import NetInfo, {
  NetInfoStateType,
  type NetInfoState,
} from '@react-native-community/netinfo';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { syncPendingTaskOperations } from '../src/features/tasks/sync/taskSyncService';
import { useTaskSync } from '../src/features/tasks/sync/useTaskSync';

jest.mock('../src/features/tasks/data/tasksRepository', () => ({
  getTaskList: jest.fn(),
}));

jest.mock('../src/features/tasks/sync/taskSyncService', () => ({
  syncPendingTaskOperations: jest.fn(),
}));

const offline: NetInfoState = {
  type: NetInfoStateType.none,
  isConnected: false,
  isInternetReachable: false,
  details: null,
};
const unverifiedConnection = {
  type: NetInfoStateType.other,
  isConnected: true,
  isInternetReachable: null,
  details: { isConnectionExpensive: false },
} satisfies NetInfoState;

let renderer: ReactTestRenderer.ReactTestRenderer;
let requestSync: ReturnType<typeof useTaskSync>['requestSync'];
let publishNetwork: (state: NetInfoState) => void;
let previousAppState: typeof AppState.currentState;
const onTaskListChanged = jest.fn();

function SyncProbe() {
  ({ requestSync } = useTaskSync(true, onTaskListChanged));
  return null;
}

beforeEach(async () => {
  jest.clearAllMocks();
  previousAppState = AppState.currentState;
  AppState.currentState = 'active';
  jest.mocked(NetInfo.refresh).mockResolvedValue(offline);
  jest.mocked(NetInfo.addEventListener).mockImplementation(listener => {
    publishNetwork = listener;
    return jest.fn();
  });
  jest.mocked(syncPendingTaskOperations).mockResolvedValue(false);

  await act(async () => {
    renderer = ReactTestRenderer.create(<SyncProbe />);
  });
});

afterEach(async () => {
  await act(async () => {
    renderer?.unmount();
  });
  AppState.currentState = previousAppState;
});

test('waits for confirmed internet access and shares a single sync run', async () => {
  await act(async () => {
    publishNetwork(offline);
    requestSync();
    publishNetwork(unverifiedConnection);
    requestSync();
  });
  expect(syncPendingTaskOperations).not.toHaveBeenCalled();

  let finishSync!: (changed: boolean) => void;
  jest.mocked(syncPendingTaskOperations).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finishSync = resolve;
      }),
  );
  await act(async () => {
    publishNetwork({ ...unverifiedConnection, isInternetReachable: true });
    requestSync();
  });
  expect(syncPendingTaskOperations).toHaveBeenCalledTimes(1);

  await act(async () => {
    finishSync(false);
  });
  await act(async () => {
    requestSync();
  });
  expect(syncPendingTaskOperations).toHaveBeenCalledTimes(2);
});
