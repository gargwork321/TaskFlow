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

- [x] Create a task with a required title
- [x] Add an optional description, priority, and due date
- [x] View task details
- [x] Edit task information
- [x] Mark tasks complete or incomplete
- [x] Delete tasks with confirmation
- [x] Persist tasks across app restarts with OP-SQLite

Setting a due time on a task without a due date selects today in the device's local time zone.

### Search and organization

- [x] Search by title and description
- [x] Filter by completion status
- [x] Filter by one or more priorities
- [x] Sort by creation date, due date, and priority
- [x] Display helpful empty and no-results states
- [x] Browse tasks by due date in the Calendar tab

The task list shows newest tasks first by default. Due-date sorting shows the earliest deadlines first and puts tasks without a due date last. Priority sorting shows high-priority tasks first. Tasks with the same due date or priority appear newest first.

Calendar uses the device's local dates. Month shows the selected day's agenda, and Week shows all tasks due that Sunday through Saturday. Filter the agenda and date markers by status, or add a task with the selected date prefilled. Task Details opens from either view and returns to the same agenda. Calendar updates as the app syncs and supports pull-to-refresh. Overdue lists unfinished tasks past their due time. No date lists unfinished tasks you can schedule from Task Details.

Set Repeat in the task form to Daily, Weekly, or Monthly. Calendar previews later dates. Completing the current occurrence saves it in the task history and activates the next. Monthly repeats use the original day where possible and otherwise use the last day of the month.

Choose a reminder in the task form or Task Details and allow notifications on the device. Reminders are scheduled locally for upcoming active tasks. Android delivery can be delayed by the system.

### Offline-first behavior

- [x] Perform core task operations without a network connection
- [x] Display online/offline status
- [x] Store pending synchronization work
- [x] Upload pending changes when the sync API becomes reachable
- [x] Retry transient failures safely
- [x] Display loading, empty, error, and sync-status states
- [x] Request synchronization with pull-to-refresh
- [x] Preserve offline deletions until the server acknowledges them
- [x] Recover interrupted sync operations after app restart
- [x] Handle conflicts when uploading changes to the sync API

The Tasks screen shows the device's internet status alongside any changes waiting to sync. Tasks remain available offline, and the status stays unknown until the device reports enough information to determine reachability.

### Quality and portfolio

- [x] Automated tests for task logic and validation
- [x] Tests for persistence and synchronization behavior
- [x] Accessible labels and touch targets for the core task screens
- [x] Architecture and sync-flow documentation
- [x] Screenshots and an offline sync demo recording

---

## Screens and app flow

On a fresh install, TaskFlow offers a walkthrough of offline work, Calendar, and task organization. Finish or skip it to open an empty task list.

The intended core flow is:

1. **Task List** — view saved tasks and current sync/connectivity status.
2. **Create Task** — enter a title and optional task details.
3. **Task Details** — review task information and choose an action.
4. **Edit Task** — update existing task information.
5. **Search, Filter, and Sort** — find tasks without modifying stored task data.
6. **Offline Mode** — continue working from local data and queue pending changes.
7. **Synchronization** — send pending changes to the remote API and display the outcome.
8. **Error States** — show validation, storage, and network errors without losing local work.

Onboarding, analytics, and settings screens are optional extensions.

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

Task screens use the task repository for SQLite reads and writes. The sync service uploads eligible operations from the persistent queue and downloads changes from the TaskFlow sync API.

```mermaid
flowchart LR
    UI[Task screens] -->|Read and write| Repo[Task repository]
    Repo -->|One transaction per local change| DB[(Device SQLite tasks and sync queue)]
    Net[NetInfo and app state] -->|Gate uploads| Sync[Task sync service]
    Sync -->|Read eligible operations| Repo
    Sync -->|Upload operations and request changes| API[TaskFlow sync API]
    API -->|Apply or deduplicate| Remote[(Server SQLite snapshots, versions, and operation IDs)]
    API -->|Return acknowledgements and versioned changes| Sync
    Sync -->|Settle queue and apply remote changes| Repo
```

### Local-first write flow

1. The user creates, edits, completes, or deletes a task.
2. The app commits the task change and its pending sync operation in one SQLite transaction.
3. The UI reflects the committed local data immediately. An offline deletion hides the task and leaves its deletion timestamp in SQLite.
4. In development, a foreground app with confirmed internet access sends eligible operations in write order. A failed or deferred operation blocks later operations for the same task. Other tasks can still sync.
5. The server saves each accepted operation ID, its effect, and the assigned version atomically. The app removes the acknowledged operation and reconciles the task in one local transaction. It applies the winning snapshot and marks the task `synced` after the final queued operation for that task is acknowledged.
6. The app requests changes after its last saved cursor. It applies each page and saves the new cursor in one SQLite transaction. Tasks with queued local edits keep their local values until their last upload receives the server's current snapshot.

### Retries and restart recovery

- A network interruption, background transition, or app exit leaves any unacknowledged operation in SQLite. The next sync run reuses the operation ID. At database open, any old `processing` rows return to `pending` with their retry metadata intact.
- Network errors, timeouts, and HTTP 408, 429, and 5xx responses retry with delays that start at five seconds and cap at five minutes. The queue persists the attempt count, last error, and next attempt. Offline and background cancellations leave the attempt count alone.
- Other rejected HTTP requests stay in the queue as `failed`. Task Details shows **Failed** for visible tasks. **Retry failed sync** on the Tasks screen requeues failed operations after the underlying issue is resolved.
- If an upload succeeds and its acknowledgement is lost, the server returns an acknowledgement and the current winning snapshot when the same ID is retried. It records the operation ID and applies the change together, so a replay cannot apply a second write. The server returns HTTP 409 for a different request that reuses a known operation ID.

### Conflict policy for uploads

The server compares `updatedAt` for a live task and `deletedAt` for a deletion. The newest timestamp wins. A deletion wins against an edit with the same timestamp. Two edits with the same timestamp are ordered by server acceptance, with the later distinct operation winning.

Both SQLite databases retain deletion records. The server acknowledges stale or equal-time edits to a deleted task and returns the saved deletion as the winner. An edit with a strictly newer timestamp can restore it. The device applies the receipt after its last queued operation for that task is settled, so an earlier acknowledgement cannot overwrite a later unsynced edit.

This policy uses device clocks and whole-task snapshots. Clock skew can affect which change wins, and simultaneous edits to separate fields are resolved as one snapshot. Each winning change advances the server version. Pulls return the latest snapshot for each changed task, including deletions.

### Current local database implementation

- OP-SQLite stores tasks in the device's local `taskflow.db` SQLite database.
- The repository creates the task schema transactionally and tracks schema versions with SQLite's `user_version` pragma.
- Pull-to-refresh reloads persisted data and requests a sync pass when the app confirms internet access. Scheduled retries keep their existing backoff.
- Schema version 2 adds `task_sync_operations`. Every create, edit, completion change, and delete records a pending operation in the same transaction. Deletes also retain the task tombstone (`deleted_at`).
- The queue keeps each operation in write order, including repeated edits and create-then-delete sequences. Creates and updates carry full task snapshots. Deletes carry the task ID and deletion timestamp.
- Version 1 upgrades queue existing live tasks as creates and existing tombstones as deletes. Untouched demo tasks stay outside the queue and retain their sample status labels.
- Version 3 adds a persisted next-attempt timestamp to the queue. Existing pending operations are eligible immediately after the upgrade.
- Version 4 adds the change-feed cursor and the last applied version for each remote task. A new server database has a different stream ID, so the app reads its feed from the beginning and keeps existing tasks that have no matching remote change.
- Version 5 adds optional recurrence metadata. Completing an occurrence saves its successor and sync operations in the same transaction.

The Tasks screen shows pending uploads, retries, and failures alongside device connectivity. A device can confirm internet reachability while the sync API is offline.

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
| `recurrence` | Optional repeat frequency and current occurrence |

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
| `status` | `pending` or `failed`. Older `processing` rows recover to `pending` on open. |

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

### Run the sync API locally

Run the persistent API alongside Metro:

```bash
npm run sync:server
```

The debug app uses port `3001` on the development machine. For the Android emulator it connects to `10.0.2.2`, and for the iOS Simulator it uses `127.0.0.1`. The server stores task snapshots, versions, and operation IDs in an ignored SQLite database at `scripts/.mock-task-sync.sqlite`. The default path preserves data from earlier versions of the mock.

`TASKFLOW_SYNC_DB` selects a different SQLite file. `TASKFLOW_SYNC_PORT` changes the listening port for standalone experiments. Keep the default port when running the mobile app.

| Request | Purpose |
| --- | --- |
| `POST /task-operations` | Applies an operation once and returns its ID and the current task snapshot and version. Use the same operation ID and body for retries. |
| `GET /task-changes?after=0&limit=100` | Returns versioned task snapshots, a `streamId`, a `nextCursor`, and `hasMore`. Send the returned cursor as `after` and the stream ID as `stream` on the next request. |

Create or edit a task while the sync server is stopped or the emulator is offline. Task Details shows **Pending**. Start the server and restore the emulator's internet connection. The app checks every five seconds for pending work and remote changes once NetInfo confirms internet reachability. Task Details shows **Synced** after the server acknowledges the last pending operation for that task.

To exercise retry backoff, stop the server while the emulator stays online and create a task. After a failed upload, restart the server. The task stays **Pending** until the scheduled retry receives an acknowledgement. To check deletion recovery, delete a previously synced task while offline, restart the app, and reconnect. The task stays hidden as its queued deletion syncs.

---

## Testing

Run the automated suite and static checks with the following commands.

```bash
npm test
npm run lint
npx tsc --noEmit
```

GitHub Actions runs lint, TypeScript, and Jest on pull requests and pushes to `develop` or `main`. Integration tests use temporary device and server SQLite databases with the HTTP handler in process. They exercise retry replay, conflicts, feed pagination, and downloads after the app or server restarts.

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

- The persistent API is a single-workspace service bound to loopback. Authentication, per-user isolation, production deployment, and background sync remain future work.
- Older mock databases retain their live snapshots and operation IDs. Historical deletions that the old mock removed permanently have no stored snapshot to download.
- The Android 13 Pixel 6a walkthrough passed with TalkBack enabled. It covered opening and focusing the sort dialog, choosing a sort order, creating and editing a task, and confirming deletion. An iOS VoiceOver walkthrough is still pending.

## Roadmap

Potential improvements after the MVP:

- [ ] Authentication and per-user data isolation
- [x] A persistent sync API with versioning, safe retries, and remote downloads
- [ ] More robust multi-device conflict resolution
- [ ] Background synchronization
- [x] Local task reminders and recurring tasks
- [ ] Crash reporting and performance monitoring
- [x] CI workflow for linting, TypeScript, and tests
- [ ] Release builds and store deployment

## Screenshots

Captured on a Pixel 6a emulator with sample tasks.

- [Task list](docs/screenshots/task-list.png)
- [Create a task](docs/screenshots/create-task.png)
- [Task details](docs/screenshots/task-details.png)
- [Offline task waiting to sync](docs/screenshots/offline-sync.png)
- [Task list after reconnect](docs/screenshots/sync-complete.png)

[Watch the offline sync demo](docs/offline-sync-demo.mp4).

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
