# TaskFlow — Offline-First Task Manager

> A React Native task manager built around an offline-first experience: manage tasks locally, keep working without internet, and synchronize pending changes when connectivity returns.

**Status:** In development  
**Platform:** iOS and Android  
**Language:** TypeScript  
**Project type:** React Native CLI app

---

## Overview

TaskFlow is a mobile task management app designed to demonstrate practical React Native engineering beyond basic CRUD screens. The local database is the primary source for the UI, so users can create, edit, complete, delete, search, and filter tasks while offline. Changes that need to reach the server are tracked and synchronized when a remote API is available.

The project emphasizes:

- Offline-first task management
- Persistent local storage
- Explicit synchronization and retry behavior
- Clear loading, empty, offline, and error states
- Separation of UI, business logic, persistence, and remote API code
- Testable design and documented engineering trade-offs

> **Implementation note:** Update this README as features are implemented. Do not claim a feature is complete until it has been built and tested. If the remote service is mocked or has limitations, describe that clearly in the “Known Limitations” section.

## Features

### Core task management

- [ ] Create a task with a required title
- [ ] Add an optional description, priority, and due date
- [ ] View task details
- [ ] Edit task information
- [ ] Mark tasks complete or incomplete
- [ ] Delete tasks with confirmation
- [x] Persist tasks across app restarts with OP-SQLite

### Search and organization

- [x] Search by title and description
- [x] Filter by completion status
- [x] Filter by one or more priorities
- [x] Sort by creation date, due date, and priority
- [x] Display helpful empty and no-results states

The task list shows newest tasks first by default. Due-date sorting shows the earliest deadlines first and puts tasks without a due date last. Priority sorting shows high-priority tasks first. Tasks with the same due date or priority appear newest first.

### Offline-first behavior

- [x] Perform core task operations without a network connection
- [x] Display online/offline status
- [x] Store pending synchronization work
- [x] Upload pending changes to the development mock when it becomes reachable
- [x] Retry transient failures safely
- [x] Display loading, empty, error, and sync-status states
- [x] Request synchronization with pull-to-refresh
- [ ] Preserve offline deletions until the server acknowledges them
- [ ] Recover interrupted sync operations after app restart
- [ ] Handle local/remote conflicts using a documented policy

The Tasks screen shows the device's internet status alongside any changes waiting to sync. Tasks remain available offline, and the status stays unknown until the device reports enough information to determine reachability.

### Quality and portfolio

- [x] Automated tests for task logic and validation
- [x] Tests for persistence and synchronization behavior
- [ ] Accessible labels and usable touch targets
- [ ] Architecture and sync-flow documentation
- [ ] Screenshots or demo recording

---

## Screens and app flow

The intended core flow is:

1. **Task List** — view saved tasks and current sync/connectivity status.
2. **Create Task** — enter a title and optional task details.
3. **Task Details** — review task information and choose an action.
4. **Edit Task** — update existing task information.
5. **Search, Filter, and Sort** — find tasks without modifying stored task data.
6. **Offline Mode** — continue working from local data and queue pending changes.
7. **Synchronization** — send pending changes to the remote API and display the outcome.
8. **Error States** — show validation, storage, and network errors without losing local work.

Onboarding, calendar, analytics, and settings screens are optional extensions and are not required for the first MVP unless they are explicitly implemented.

## Technology stack

The intended stack is:

| Area | Technology |
|---|---|
| Mobile framework | React Native CLI |
| Language | TypeScript |
| Navigation | Expo Router or React Navigation |
| Local database | OP-SQLite |
| Networking | Fetch API or a small HTTP client wrapper |
| Connectivity | React Native NetInfo |
| State management | React Context or a lightweight store |
| Testing | Jest, React Test Renderer, and Node SQLite |
| Code quality | ESLint and Prettier |
| Version control | Git and GitHub |

This is the proposed stack. Keep this table aligned with the dependencies actually installed in the repository.

---

## Architecture

TaskFlow uses a layered approach to keep UI code separate from task rules and storage concerns. Task screens use the feature repository at `src/features/tasks/data/tasksRepository.ts`; they do not issue SQL directly.

```text
Screens and Components
         |
         v
Task Use Cases / Domain Logic
         |
         +----------------------+
         |                      |
         v                      v
Local Repository          Remote Repository
(SQLite)                  (HTTP API)
         |                      ^
         v                      |
Local Task Data           Sync Service
                                |
                                v
                         Pending Sync Queue
```

### Local-first write flow

1. The user creates, edits, completes, or deletes a task.
2. The app commits the task change and its pending sync operation in one SQLite transaction.
3. The UI reflects the committed local data.

4. In development, the app sends eligible queued operations in write order. A rejected or deferred operation blocks later changes to the same task.
5. Each acknowledgement removes its operation from SQLite. A task becomes `synced` when all its operations have been acknowledged.

### Current local database implementation

- OP-SQLite stores tasks in the device's local `taskflow.db` SQLite database.
- The repository creates the task schema transactionally and tracks schema versions with SQLite's `user_version` pragma.
- The existing sample tasks are inserted only on first database setup. Pull-to-refresh reloads persisted data and requests a sync pass when the app confirms internet access. Scheduled retries keep their existing backoff.
- Schema version 2 adds `task_sync_operations`. Every create, edit, completion change, and delete records a pending operation in the same transaction. Deletes also retain the task tombstone (`deleted_at`).
- The queue keeps each operation in write order, including repeated edits and create-then-delete sequences. The mock API uses stable operation IDs to apply each change once, even if the app loses an acknowledgement. Creates and updates carry full task snapshots. Deletes carry the task ID and deletion timestamp.
- Version 1 upgrades queue existing live tasks as creates and existing tombstones as deletes. Untouched demo tasks stay outside the queue and retain their sample status labels.
- Version 3 adds a persisted next-attempt timestamp to the queue. Existing pending operations are eligible immediately after the upgrade.

### Important synchronization decisions

- **Local write first:** network failure must not undo a successfully saved local action.
- **Idempotency:** operations should use stable IDs or idempotency keys to avoid duplicate effects during retries.
- **Bounded retry.** Network errors, timeouts, and HTTP 408, 429, and 5xx responses retry with delays that start at five seconds and double up to five minutes. The queue keeps the attempt count, last error, and next attempt across restarts. Offline and background cancellations leave the attempt count alone.
- **Permanent failures.** Other rejected HTTP requests stay in the queue with status `failed`. Task Details shows **Failed**, and **Retry failed sync** on the Tasks screen requeues the operations after the underlying issue is resolved.
- **Sync feedback.** The Tasks screen shows active uploads, pending changes, scheduled retries, and failed changes, including queued deletes. It shows **Sync up to date** once the queue is clear. Task Details shows **Syncing** for the task currently uploading.
- **Deletion tombstones:** retain deletion intent until the remote deletion is acknowledged.
- **Conflict resolution:** document and test a deterministic policy. For the MVP, last-write-wins can be used with version/timestamp metadata, while noting the limitations of client clocks.
- **Connectivity vs. reachability:** a device can be online while the API is unavailable; handle these states separately.

## Data model

### Task

| Field | Description |
|---|---|
| `id` | Unique ID generated on the device |
| `title` | Required, trimmed, non-empty string |
| `description` | Optional text |
| `priority` | `low`, `medium`, or `high` |
| `isCompleted` | Completion state |
| `dueDate` | Optional ISO date/time |
| `createdAt` | Creation timestamp |
| `updatedAt` | Last local update timestamp |
| `syncStatus` | `synced`, `pending`, or `failed` |
| `deletedAt` | Optional deletion tombstone timestamp |
| `list` | Optional task list |
| `reminder` | Optional reminder choice |

### Pending sync operation

| Field | Description |
|---|---|
| `operationId` | Stable unique operation ID |
| `taskId` | Related task ID |
| `operationType` | `create`, `update`, or `delete` |
| `payload` | Data required to execute the operation |
| `createdAt` | Timestamp of the local mutation |
| `retryCount` | Number of failed attempts |
| `lastError` | Optional diagnostic message |
| `nextAttemptAt` | Earliest retry, as Unix time in milliseconds |
| `status` | `pending`, `processing`, or `failed` |

The exact schema may evolve during implementation. Database migrations should be considered whenever the persistent schema changes.

---

## Getting started

### Prerequisites

Install a Node.js version supported by the React Native project, plus the package manager you intend to use. Native Android/iOS tooling is required to build and run the app.

### Installation

Clone the repository and install its dependencies:

```bash
git clone <YOUR_GITHUB_REPOSITORY_URL>
cd TaskFlow
npm install
```

Start the development server:

```bash
npm start
```

In another terminal, run `npm run android` or `npm run ios`. After installing or changing a native dependency, rebuild the app; for iOS, run `cd ios && pod install` first.

> Replace `<YOUR_GITHUB_REPOSITORY_URL>` with the real repository URL. Use the package manager and scripts defined by the actual project.

### Environment configuration

If the app requires a remote API, document the environment variables here. Never commit credentials, private tokens, or production secrets.

Example placeholder:

```text
EXPO_PUBLIC_API_BASE_URL=https://your-api.example.com
```

Use an appropriate local development URL for the device or emulator. A URL that works from the developer’s computer may not be reachable from a physical phone or simulator.

### Try task sync locally

Run the persistent mock API alongside Metro:

```bash
npm run mock:sync
```

The debug app uses port `3001` on the development machine. For the Android emulator it connects to `10.0.2.2`, and for the iOS Simulator it uses `127.0.0.1`. The mock stores remote task snapshots and operation IDs in an ignored SQLite database at `scripts/.mock-task-sync.sqlite`.

Create or edit a task while the mock is stopped or the emulator is offline. Task Details shows **Pending**. Start the mock and restore the emulator's internet connection. The app sends queued changes only after NetInfo confirms internet reachability, even when the emulator can already reach the host's mock API. While online, it also checks every five seconds for pending work or a restarted mock. Task Details shows **Synced** after the mock acknowledges the last pending operation for that task.

To exercise retry backoff, stop the mock while the emulator stays online and create a task. After a failed upload, restart the mock. The task stays **Pending** until the scheduled retry receives an acknowledgement. The development flow uploads local changes. Remote downloads and conflict resolution are separate milestones.

---

## Testing

Run the automated suite and static checks with the following commands.

```bash
npm test
npm run lint
npx tsc --noEmit
```

The suite covers task validation, search, status and priority filters, sorting, delete confirmation, pull-to-refresh, connectivity feedback, and SQLite CRUD and queue transactions. It also verifies reconnect behavior, persistence across database reopen, retry scheduling, and stable operation IDs. The tests use temporary SQLite files and mocked network responses. Metro, a simulator, and the mock sync server are unnecessary for this suite.

## Project plan

The intended MVP build plan is:

| Day | Focus | Outcome |
|---|---|---|
| 1 | Foundation | App setup, TypeScript, navigation, first commit |
| 2 | Task CRUD | Create, view, edit, complete, and delete |
| 3 | Domain logic | Validation and organized task logic |
| 4 | Local database | Tasks persist across restarts |
| 5 | Search and organization | Search, filters, sorting, empty states |
| 6 | Offline and sync | Connectivity state, queue, remote sync path |
| 7 | Reliability and tests | Retry handling and core tests |
| 8 | UX polish | Accessibility and loading/error states |
| 9 | Portfolio release | README, screenshots, architecture notes, demo |

Prioritize a reliable local experience before expanding the remote sync implementation. Document any incomplete functionality rather than presenting planned work as finished.

## Known limitations

Record current limitations here as the project evolves. Examples to consider:

- Whether the remote API is real, mocked, or temporary
- Whether the API persists data between sessions
- Whether authentication is implemented
- Whether conflict resolution is fully tested
- Whether background synchronization works when the app is suspended
- Which devices and OS versions have been tested

Do not claim production-grade synchronization until failure, retry, deletion, and conflict scenarios have been tested against the actual backend.

## Roadmap

Potential improvements after the MVP:

- [ ] Authentication and per-user data isolation
- [ ] A durable backend with versioning and idempotency support
- [ ] More robust multi-device conflict resolution
- [ ] Background synchronization
- [ ] Notifications and recurring tasks
- [ ] Calendar integration
- [ ] Crash reporting and performance monitoring
- [ ] CI workflow for linting and tests
- [ ] Release builds and store deployment

## Screenshots

Add screenshots or a short demo recording as the UI is implemented.

```text
docs/
└── screenshots/
    ├── task-list.png
    ├── create-task.png
    ├── task-details.png
    └── offline-sync.png
```

## Contributing and development conventions

This is a portfolio project. Keep changes focused and use meaningful commits, for example:

```text
feat: add task CRUD
feat: persist tasks with SQLite
feat: queue offline changes
test: cover sync retry behavior
docs: document sync conflict policy
```

Only use a commit message after the corresponding work has actually been completed.

## License

Choose and add a license before inviting others to reuse the project. If you have not selected one, state “No license has been specified yet” rather than implying the project is open source.

---

## Engineering principles demonstrated

TaskFlow is intended to demonstrate:

- React Native and TypeScript fundamentals
- Separation of concerns and maintainable app structure
- Local persistence and database transactions
- Offline-first UX and eventual synchronization
- Idempotency, retries, and conflict-handling trade-offs
- Automated testing and failure simulation
- Clear technical documentation and honest scope management
