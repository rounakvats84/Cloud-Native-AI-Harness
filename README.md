# Cloud-Native AI Agent Harness

A distributed, multi-tenant cloud coding agent platform that executes autonomous LLM tool loops inside isolated, ephemeral `node:26-alpine` Docker sandboxes. Built with a decoupled **API Gateway + Asynchronous Worker** architecture backed by a **Two-Tier Keyed Fair Queue** (Redis Lua + BullMQ), persistent **Cloudflare R2** `.tar.gz` workspace snapshots, **Neon Postgres** (Prisma v7) multi-turn memory & job audit logs, real-time **Redis Pub/Sub → SSE** streaming, **Clerk** authentication (Email/Password + Google OAuth), and a warm-monochrome **React + CodeMirror 6** workspace UI.

[![TypeScript](https://img.shields.io/badge/TypeScript-5%2F7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-22.12%2B%20%2F%2024-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Express](https://img.shields.io/badge/Express-5.3-000000?logo=express&logoColor=white)](https://expressjs.com/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)](https://vite.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-3.4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Redis / BullMQ](https://img.shields.io/badge/Redis_%2F_BullMQ-7_Alpine-DC382D?logo=redis&logoColor=white)](https://docs.bullmq.io/)
[![Neon Postgres](https://img.shields.io/badge/Neon_Postgres-Serverless-00E599?logo=postgresql&logoColor=black)](https://neon.tech/)
[![Prisma](https://img.shields.io/badge/Prisma-v7.10-2D3748?logo=prisma&logoColor=white)](https://www.prisma.io/)
[![Cloudflare R2](https://img.shields.io/badge/Cloudflare_R2-S3_Snapshots-F38020?logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/r2/)
[![Docker](https://img.shields.io/badge/Docker-node%3A26--alpine-2496ED?logo=docker&logoColor=white)](https://www.docker.com/)
[![Clerk](https://img.shields.io/badge/Clerk-Auth_%26_OAuth-6C47FF?logo=clerk&logoColor=white)](https://clerk.com/)

<!--
## Screenshots

> Drop Light Mode & Monochrome-First Dark Mode UI screenshots here:
> - `docs/screenshots/auth-light.png` / `docs/screenshots/auth-dark.png`
> - `docs/screenshots/workspace-light.png` / `docs/screenshots/workspace-dark.png`
-->

---

## System Architecture

```mermaid
flowchart LR
    subgraph Client["Client (Port 5173)"]
        FE["frontend/ (React + Vite + Tailwind + CodeMirror 6 + Clerk)"]
    end

    subgraph Edge["Stateless Edge Service (Port 3000)"]
        GW["api-gateway/ (Express + TypeScript)\nClerk JWT Auth · CORS · Rate Limiter\nAtomic Lua Enqueue · Multiplexed SSE\nNeon CRUD · R2 Read & Download"]
    end

    subgraph Infra["Shared Cloud & Queue Infrastructure"]
        CLERK["Clerk\n(Email/Password + Google OAuth · JWTs)"]
        REDIS["Redis 7 (Alpine)\nTwo-Tier Fair Queue (Lua) · BullMQ\nWorkspace Locks · Rate Limiter\nPub/Sub (job:events:* & job:control:*)"]
        NEON["Neon Postgres (Prisma v7)\nWorkspace · Thread · Message · Job"]
        R2["Cloudflare R2 (S3 API)\nworkspaces/{userId}/{slug}/snapshot.tar.gz"]
    end

    subgraph Execution["Horizontal Worker Pool (Port 3001)"]
        WK["worker/ (Deep Modules)\nBullMQ Consumer · Fair Scheduler\nStreaming 6-Tool LLM Loop\nLive Cancel AbortController"]
        DK["Ephemeral Docker Sandbox\n(node:26-alpine · net:none · ro-rootfs\nnon-root 1000:1000 · tmpfs /workspace)"]
        LLM["OpenAI-Compatible LLM API\n(Groq · Gemini · OpenRouter)"]
    end

    FE -- "REST + Authorization: Bearer JWT" --> GW
    FE -- "Authenticated fetch() SSE" --> GW
    FE -- "Browser Sign-In / OAuth" --> CLERK

    GW -- "JWT Verify / Backend API" --> CLERK
    GW -- "Lua Enqueue / Cancel / PubSub / RateLimit" --> REDIS
    GW -- "Workspace, Thread, Job CRUD & Fallback" --> NEON
    GW -- "Inspect Files / Stream .tar.gz / Delete" --> R2

    REDIS -- "BullMQ Jobs & Cancel Signals" --> WK
    WK -- "Promote Next / Workspace Lock / Live Events" --> REDIS
    WK -- "Hydrate & Persist snapshot.tar.gz" --> R2
    WK -- "History Window & Atomic $transaction Commit" --> NEON
    WK -- "Streaming Chat Completions + Tool Calls" --> LLM
    WK -- "Create / Exec 6 Tools / Destroy" --> DK
```

---

## Key Capabilities

- **Distributed Execution & Fair Scheduling**: Asynchronous `202 Accepted` job dispatch with a Two-Tier Keyed Fair Queue (`ws:active` + `ws:pending` + BullMQ) guaranteeing strict per-workspace FIFO ordering, zero cross-workspace Head-of-Line starvation, and automatic `SCAN`-based crash recovery.
- **Hardened Coding Sandboxes (`node:26-alpine`)**: Ephemeral, network-isolated (`NetworkMode: "none"`), read-only rootfs containers exposing 6 native agent tools (`list_files`, `read_file`, `write_file`, `edit_file`, `delete_file`, `run_command`) for autonomous **write → test (`node --test`) → observe failure → patch → verify** coding loops.
- **Persistence & Multi-Turn Memory**: 1:N `Workspace → Threads` relational schema in Neon Postgres (Prisma v7) with sliding-window multi-turn chat history (`MAX_HISTORY_MESSAGES=20`), permanent job audit traces with token accounting, and atomic Cloudflare R2 `.tar.gz` workspace snapshots.
- **Real-Time Streaming & 3-State Cancellation**: Live LLM token deltas and tool-call lifecycle events streamed over Redis Pub/Sub → SSE (`GET /api/jobs/:jobId/stream`) with zero-race replay, plus instant cancellation (`POST /api/jobs/:jobId/cancel`) across parked, queued, and actively executing jobs.
- **Developer Workspace UI (`frontend/`)**: 3-pane full-viewport IDE layout with Light and Monochrome-First Dark themes, single-screen Clerk Email/Password + Google OAuth sign-in/sign-up, time-grouped 1:N chat history, live two-tone tool invocation/result cards, dynamic 3-state Send/Stop composer, auto-refreshing collapsible folder tree with read-only CodeMirror 6 syntax highlighting, Job Logs inspector, and one-click `.tar.gz` archive download.

---

## Key Architectural & Security Decisions

### 1. Two-Tier Keyed Fair Queue & Anti-Starvation Scheduler (Redis Lua + BullMQ)
- **Problem**: Pushing all prompts into a single flat BullMQ queue causes **Head-of-Line (HoL) blocking** (10 rapid prompts on `workspace-a` monopolize worker concurrency slots and collide on workspace locks, starving `workspace-b`) and risks concurrent R2 snapshot corruption.
- **Decision**: Split queueing into two tiers keyed strictly on `(userId, workspaceSlug)` (never `threadId`, so parallel chats in the same workspace still serialize safely):
  - **Tier 1 (Passive Per-Workspace Redis Lists)**: `ws:active:{userId}:{workspaceSlug}` (TTL `20m`, exceeding the `15m` container failsafe), `ws:pending:{userId}:{workspaceSlug}` (FIFO list), and `job:meta:{jobId}` (`24h` metadata for polling parked jobs) updated atomically via Redis Lua scripts (`api-gateway/src/queue/workspaceQueueScripts.ts`).
  - **Tier 2 (Active Fair Queue)**: BullMQ (`workspace-tasks`) holds at most **1 active/waiting job per workspace** at any moment. On terminal completion (`completed`, terminal `failed`, or `cancelled`), `worker/src/queue/_workspaceScheduler.ts` runs an atomic Promote-Next Lua script (`LPOP`) and enqueues the next job at the tail of BullMQ—naturally achieving round-robin fairness across workspaces.
  - **Crash Resilience & Defense-in-Depth**: A `SCAN`-based orphan-recovery loop runs on worker startup and every `60s` to promote stranded `ws:pending:*` lists if an active gate expired after a hard crash. `worker/src/queue/_workspaceLock.ts` (`SET NX PX` + token-checked Lua `DEL`) remains in `_orchestrator.ts` as a secondary mutex guard.

### 2. Defense-in-Depth Container Sandboxing (`node:26-alpine`)
- **Problem**: Executing untrusted LLM-generated code and shell commands risks host escape, network exfiltration, fork bombs, disk exhaustion, shell-injection bugs, and orphaned child processes.
- **Decision**: Every job runs inside a fresh ephemeral container (`worker/src/sandbox/_sandboxSetup.ts`) with strict kernel & resource caps:
  - `NetworkMode: "none"` (zero internet/LAN access; R2/DB/LLM credentials never enter Docker)
  - `ReadonlyRootfs: true`, `User: "1000:1000"` (non-root), `CapDrop: ["ALL"]`, `SecurityOpt: ["no-new-privileges:true"]`
  - `Memory: 512 MB`, `MemorySwap: 512 MB` (swap disabled), `NanoCpus: 1.0 vCPU`, `PidsLimit: 128`, `Cmd: ["sleep", "900"]` (`15m` hard failsafe TTL)
  - Isolated writable `tmpfs` mounts: `/workspace` (`256m`, `rw,noexec,nosuid,uid=1000,gid=1000`) and `/tmp` (`64m`, `rw,noexec,nosuid,uid=1000,gid=1000`), with `HOME=/tmp` and `TMPDIR=/tmp`
  - **Base64 Chunked File Writes**: `writeFile` streams `32 KB` raw Base64 chunks (`MAX_WRITE_BYTES = 1 MB`, `MAX_READ_BYTES = 512 KB`) to eliminate shell-escaping/quoting vulnerabilities and `ARG_MAX` limits on arbitrary source code.
  - **Detached Process-Group Timeouts**: `runCommand` wraps execution in an inline Node 26 runner (`detached: true`) that signals the entire process group on timeout (`process.kill(-child.pid, "SIGTERM")` → `SIGKILL` after `1s`, exiting `124`)—replacing BusyBox `timeout`, which leaked background child processes—and caps `stdout` / `stderr` at `16 KB` each with graceful truncation (`\n...[output truncated]`).
  - **Pluggable Runtime Boundary**: All business logic depends only on the `SandboxProvider` interface (`worker/src/sandbox/_types.ts`), allowing local Docker to be swapped cleanly for Firecracker or E2B microVMs for untrusted public multi-tenancy.

### 3. Decoupled Microservices & Strict Deep Module Boundaries
- **Problem**: Coupling HTTP edge handling with Docker execution and long-running LLM loops prevents independent scaling and leaks internal implementation details across modules.
- **Decision**:
  - `api-gateway/` is strictly stateless at the HTTP edge and **never touches Docker or LLM APIs**.
  - `worker/` enforces a **Deep Modules** architecture across `config/`, `db/`, `events/`, `queue/`, `brain/`, `storage/`, `harness/`, and `sandbox/`: every module exposes its public API exclusively through `index.ts`, while all internal implementation files are `_*.ts`-prefixed and forbidden from cross-module imports.

### 4. Native Inner-Loop Sandbox Tools vs. External MCP
- **Problem**: Routing high-frequency inner-loop file reads, diffs, and test runs through external MCP servers adds IPC/serialization latency, weak shell-escaping guarantees, and noisy token overhead.
- **Decision**: Keep all 6 inner-loop workspace tools (`list_files`, `read_file`, `write_file`, `edit_file`, `delete_file`, `run_command`) native and in-process (`worker/src/harness/_tools.ts` + `_executeTools.ts`) with strict Zod argument validation, path-jailing (`resolveWorkspacePath`), deterministic unique-match `edit_file` replacement, and structured UI trace previews. External MCP integrations are reserved for outer-loop third-party SaaS workflows (e.g., GitHub PRs in V6).

### 5. Multiplexed Redis Pub/Sub + Authenticated `fetch()` SSE with Zero-Race Replay
- **Problem**: Opening one Redis subscription per HTTP client exhausts Redis connections under load; subscribing after checking DB state misses events on fast jobs; native browser `EventSource` cannot send `Authorization: Bearer` headers without leaking JWTs in URL query strings.
- **Decision**:
  - **Server (`api-gateway/src/events/jobStreamSubscriber.ts`)**: Uses a single shared Redis Pub/Sub subscriber multiplexing `job:events:{jobId}` channels across in-memory listener sets. On `GET /api/jobs/:jobId/stream`, the gateway attaches its listener **before** checking Redis/Neon status—if the job already finished, it immediately replays the terminal event (`job_completed` / `job_failed` / `job_cancelled`) and closes cleanly, eliminating fast-job race conditions. Includes `15s` keepalive heartbeats and disconnect cleanup.
  - **Client (`frontend/src/lib/sseClient.ts`)**: Uses authenticated `fetch()` + `response.body.getReader()` + `TextDecoder` with `\n\n` frame buffering so Clerk Bearer JWTs remain strictly in request headers.

### 6. 3-State Job Cancellation with Rollback Safety
- **Problem**: Users need to abort stuck or unwanted runs immediately without leaving dangling containers, wedged queues, corrupted R2 snapshots, or half-written chat transcripts.
- **Decision**: `POST /api/jobs/:jobId/cancel` handles all three lifecycle states cleanly:
  1. **Parked (`ws:pending`)**: Atomically removes the job via Lua script (`REMOVE_PENDING_JOB_LUA`) and marks `JobStatus.CANCELLED` in Neon.
  2. **Queued in BullMQ**: Calls `job.remove()` and triggers `promoteNextForWorkspace` so queued siblings advance immediately.
  3. **Active in Worker**: Sets `job:cancel:{jobId}` in Redis and publishes to `job:control:{jobId}`; the worker aborts its `AbortController` (terminating the active LLM stream or Docker `exec` immediately) and invokes idempotent `sandbox.destroy()`.
  - **Rollback Safety**: Cancelled runs explicitly **skip R2 snapshot upload** and **skip `Message` DB inserts**, guaranteeing partial container edits never overwrite a clean workspace or pollute conversation history.

### 7. 1:N Workspace-to-Threads Persistence, Sliding-Window Memory & Redis-Outage Fallback
- **Problem**: Scanning Cloudflare R2 with `ListObjects` to discover workspaces is slow and cannot represent newly created empty workspaces; storing raw tool JSON dumps in multi-turn history bloats context windows; Redis eviction or restarts wipe BullMQ job history.
- **Decision**:
  - Separate relational metadata & transcripts (**Neon Postgres** via Prisma v7 + `@prisma/adapter-neon`) from binary filesystem snapshots (**Cloudflare R2** `workspaces/{userId}/{workspaceSlug}/snapshot.tar.gz`).
  - Decouple `Thread` from `Workspace` (1:N): deleting a chat thread cascades only its `Message` rows and sets `Job.threadId = null`, never touching workspace files or R2 snapshots.
  - Inject only the last `MAX_HISTORY_MESSAGES` (`20` = 10 completed `USER` + `ASSISTANT` pairs) into the LLM loop—excluding raw tool-call JSON dumps and failed/cancelled half-turns—and commit completed jobs + both messages + `Workspace`/`Thread` timestamps inside a single atomic `prisma.$transaction`.
  - Worker startup & `60s` reconciliation marks stale `ACTIVE` jobs `FAILED` after hard crashes; `GET /api/jobs/:jobId` transparently falls back to Neon Postgres whenever Redis keys expire or flush.

### 8. Multi-Tenant Isolation, Auth & Abuse Protection
- **Problem**: Multi-tenant APIs must prevent cross-user enumeration, burst-cost abuse on LLM/Docker resources, and destructive concurrent deletes.
- **Decision**:
  - Every protected endpoint validates a cryptographic Clerk Bearer JWT (`authMiddleware.ts`) and scopes all Postgres queries, R2 object keys, and Redis keys by `req.auth.userId`—returning `404 Not Found` on cross-user resource lookups to prevent ID enumeration.
  - Agent run endpoints are guarded by an atomic Redis Lua fixed-window rate limiter (`api-gateway/src/middleware/rateLimiter.ts`, default `20` runs per `60s` per user), returning `429 Too Many Requests` with CORS-exposed `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, and `Retry-After` headers.
  - `DELETE /api/workspaces/:slug` and `DELETE /api/workspaces/:slug/threads/:threadId` return `409 Conflict` if an active or queued job is in flight.

---

## End-to-End Request & Streaming Lifecycle

1. **Enqueue (`202 Accepted`)**: Browser submits `POST /api/workspaces/:slug/threads/:threadId/run` with a Clerk Bearer JWT. `api-gateway` checks the Redis rate limiter, persists a `Job` row (`QUEUED`) in Neon, runs the atomic Enqueue Lua script (`ws:active` / `ws:pending`), pushes to BullMQ if the workspace is idle (`queuePosition: 0`), and immediately returns `202 Accepted` with `{ jobId, queuePosition, statusUrl }`.
2. **Subscribe (Zero-Race SSE)**: Frontend opens `GET /api/jobs/:jobId/stream` via authenticated `fetch()`. `api-gateway` subscribes to `job:events:{jobId}` on its multiplexed Redis subscriber first, then checks Redis/Neon state to replay terminal results if the job already completed.
3. **Hydrate & Lock**: A `worker` pulls the job from BullMQ, marks it `ACTIVE` in Neon, acquires the defense-in-depth workspace Redis lock, subscribes to `job:control:{jobId}` (cancellation), spawns a fresh hardened `node:26-alpine` container, and hydrates `/workspace` from Cloudflare R2 (`snapshot.tar.gz`) if a prior snapshot exists.
4. **Streaming 6-Tool Agent Loop**: Worker loads the last `MAX_HISTORY_MESSAGES` completed messages for `threadId`, opens a streaming OpenAI-compatible completion (`stream: true`), and publishes live `iteration_start`, `tool_start`, `tool_end`, and `llm_token` events to Redis Pub/Sub as the agent invokes `list_files`, `read_file`, `write_file`, `edit_file`, `delete_file`, and `run_command`.
5. **Persist & Promote**: On completion, the worker exports `/workspace` to `.tar.gz`, uploads it to Cloudflare R2, commits the `COMPLETED` job + `USER`/`ASSISTANT` `Message` rows + token counts inside a single `prisma.$transaction`, destroys the ephemeral container in `finally`, releases the workspace lock, publishes `job_completed`, and executes the atomic Promote-Next Lua script to dispatch the next waiting prompt for that workspace.
6. **Live UI Refresh**: The browser streams two-tone tool cards and Markdown prose in real time, then automatically refreshes the Right Drawer's collapsible file tree (`GET /files`), CodeMirror 6 viewer, and Job Logs (`GET /jobs`).

---

## Repository Structure

```text
agent-harness-v0/
├── docker-compose.yml                  # Local Redis 7 (Alpine) with AOF persistence & healthcheck
├── package.json                        # Root Prisma v7 CLI scripts (validate, generate, migrate, deploy)
├── prisma.config.ts                    # Prisma v7 CLI config (DIRECT_URL for migrations)
├── prisma/
│   ├── schema.prisma                   # Canonical 4-table schema (Workspace, Thread, Message, Job) + dual generators
│   └── migrations/                     # Tracked SQL migrations applied to Neon Postgres
├── api-gateway/                        # Stateless HTTP Edge Service (Port 3000)
│   ├── .env.example
│   ├── package.json
│   └── src/
│       ├── index.ts                    # Bootstrap: env validation, Neon, R2, Redis queue, Pub/Sub, rate limiter
│       ├── app.ts                      # Express app factory: CORS, JSON parser, /health, /api, error handler
│       ├── config/env.ts               # Zod-validated gateway environment config
│       ├── db/prisma.ts                # Neon serverless PrismaClient singleton
│       ├── events/jobStreamSubscriber.ts # Shared multiplexed Redis Pub/Sub -> SSE bridge
│       ├── middleware/                 # authMiddleware, rateLimiter, validateRequest, errorHandler
│       ├── queue/                      # queueInterface, bullmqProducer, workspaceQueueScripts (Lua)
│       ├── storage/r2Storage.ts        # Cloudflare R2 S3 client (files inspect, .tar.gz download, delete)
│       ├── controllers/                # authController, workspaceController, threadController, jobController
│       └── routes/                     # index, authRoutes, workspaceRoutes, jobRoutes
├── worker/                             # Asynchronous Sandbox Worker — Strict Deep Modules (Port 3001)
│   ├── .env.example
│   ├── package.json
│   └── src/
│       ├── index.ts                    # Bootstrap: Sandbox, R2, Neon, EventBus, BullMQ Worker, health server
│       ├── server.ts                   # Lightweight GET /health & worker stats HTTP server
│       ├── config/                     # index.ts + _env.ts (Zod worker env config)
│       ├── db/                         # index.ts + _prisma.ts, _repositories.ts (atomic commit, crash recovery)
│       ├── events/                     # index.ts + _types.ts, _eventBus.ts (Pub/Sub publisher & cancel watcher)
│       ├── queue/                      # index.ts + _types.ts, _bullmqConsumer.ts, _workspaceScheduler.ts, _workspaceLock.ts
│       ├── brain/                      # index.ts + _orchestrator.ts (full sandbox/hydrate/loop/persist lifecycle)
│       ├── storage/                    # index.ts + _types.ts, _r2Storage.ts
│       ├── harness/                    # index.ts + _agentLoop.ts, _llmClient.ts, _tools.ts, _executeTools.ts
│       └── sandbox/                    # index.ts + _types.ts, _sandboxSetup.ts, _sandboxExecutor.ts
└── frontend/                           # React + Vite + TypeScript Workspace UI (Port 5173)
    ├── .env.example
    ├── index.html                      # Google Fonts (Inter, JetBrains Mono, Material Symbols) + no-flash theme script
    ├── tailwind.config.ts              # Light & Monochrome-First Dark design tokens
    ├── package.json
    └── src/
        ├── main.tsx                    # ClerkProvider, ThemeProvider, ToastProvider, BrowserRouter
        ├── App.tsx                     # Protected/Public routes + /sso-callback
        ├── context/                    # ThemeContext (Light/Dark), ToastContext
        ├── lib/                        # apiClient, sseClient (fetch SSE), fileTree, timeGroups
        ├── types/api.ts                # Shared frontend API & SSE event contracts
        ├── pages/                      # SignInPage, SignUpPage, SsoCallbackPage, WorkspacePage
        └── components/
            ├── auth/                   # AuthShell, GoogleOAuthButton
            ├── sidebar/                # LeftSidebar, WorkspaceModal, ConfirmModal
            ├── chat/                   # TopHeader, MessageFeed, ToolTraceCards, Composer
            └── drawer/                 # RightDrawer, FileTree, CodeViewer (CodeMirror 6), JobLogsPanel
```

---

## API Reference

All `/api/workspaces/*` and `/api/jobs/*` routes require `Authorization: Bearer <clerk-jwt>`.

### Health & Authentication

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | Public | Gateway liveness + Neon Postgres connectivity check (`api-gateway` `:3000`). |
| `GET` | `/health` *(Port 3001)* | Public | Worker health, concurrency, active model, and job counters (`worker` `:3001`). |
| `POST` | `/api/auth/register` | Public | Headless Clerk user registration (`email`, `password`, optional name) returning `{ userId, email, token }`. |
| `POST` | `/api/auth/login` | Public | Headless Clerk email/password login returning `{ userId, email, token }`. |

### Workspaces

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/workspaces` | Bearer JWT | Create a workspace (`slug` matching `^[a-zA-Z0-9_-]{1,64}$`, optional `name`). Returns `201`. |
| `GET` | `/api/workspaces` | Bearer JWT | List authenticated user's workspaces with thread & job counts. |
| `GET` | `/api/workspaces/:workspaceSlug` | Bearer JWT | Fetch workspace metadata (returns `404` if missing or owned by another user). |
| `GET` | `/api/workspaces/:workspaceSlug/files` | Bearer JWT | Extract and return UTF-8 file map from the workspace's Cloudflare R2 `snapshot.tar.gz`. |
| `GET` | `/api/workspaces/:workspaceSlug/download` | Bearer JWT | Stream raw `snapshot.tar.gz` archive from R2 (`Content-Disposition: attachment`). |
| `GET` | `/api/workspaces/:workspaceSlug/jobs` | Bearer JWT | List persisted job audit logs (`?limit=1..100`, default `50`) including traces & token usage. |
| `DELETE` | `/api/workspaces/:workspaceSlug` | Bearer JWT | Delete R2 snapshot and cascade-delete workspace (`409 Conflict` if active/queued jobs exist). |
| `POST` | `/api/workspaces/:workspaceSlug/run` | Bearer JWT | Rate-limited shorthand run endpoint (auto-upserts workspace/thread) returning `202 Accepted`. |

### Threads (1:N Chats)

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/workspaces/:workspaceSlug/threads` | Bearer JWT | Create a new chat thread inside a workspace (optional `title`). Returns `201`. |
| `GET` | `/api/workspaces/:workspaceSlug/threads` | Bearer JWT | List all chat threads for a workspace ordered by `updatedAt DESC`. |
| `GET` | `/api/workspaces/:workspaceSlug/threads/:threadId/messages` | Bearer JWT | Fetch chronological `USER` / `ASSISTANT` transcript with linked job traces & token metrics. |
| `DELETE` | `/api/workspaces/:workspaceSlug/threads/:threadId` | Bearer JWT | Delete a thread and its messages (`409 Conflict` if active/queued; preserves workspace & R2 files). |
| `POST` | `/api/workspaces/:workspaceSlug/threads/:threadId/run` | Bearer JWT | Rate-limited primary agent execution endpoint; enqueues via Lua fair queue and returns `202 Accepted`. |

### Jobs, Streaming & Cancellation

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/jobs/:jobId` | Bearer JWT | Fetch live job status & result (Redis live lookup with automatic Neon Postgres fallback). |
| `GET` | `/api/jobs/:jobId/stream` | Bearer JWT | Authenticated Server-Sent Events stream (`job_started`, `iteration_start`, `tool_start`, `tool_end`, `llm_token`, `job_completed`, `job_failed`, `job_cancelled`). |
| `POST` | `/api/jobs/:jobId/cancel` | Bearer JWT | Cancel a parked (`ws:pending`), queued (BullMQ), or active (Docker/LLM) job cleanly without corrupting R2 or messages. |

---

## Local Development & Setup Guide

### Prerequisites
- **Node.js** `v22.12+` (Prisma v7 requirement; tested on Node `v24`)
- **Docker Desktop / Docker Engine** running locally
- **Clerk** application (Email/Password + Google OAuth enabled)
- **Neon Postgres** database (pooled `DATABASE_URL` + unpooled `DIRECT_URL`)
- **Cloudflare R2** bucket + S3 API credentials
- **OpenAI-compatible LLM API key** (Groq, Google Gemini, or OpenRouter)

### 1. Install Dependencies
Run `npm install` at the repository root and in each self-contained service:

```bash
npm install
cd api-gateway && npm install && cd ..
cd worker && npm install && cd ..
cd frontend && npm install && cd ..
```

### 2. Configure Environment Variables
Copy each `.env.example` to `.env` and fill in your credentials (never commit `.env` files):

| Service | Template | Key Variables |
| :--- | :--- | :--- |
| `api-gateway/` | `api-gateway/.env.example` | `PORT=3000`, `REDIS_URL`, `QUEUE_NAME=workspace-tasks`, `CORS_ORIGIN=http://localhost:5173`, `RATE_LIMIT_WINDOW_MS=60000`, `RATE_LIMIT_MAX_RUNS=20`, `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `DATABASE_URL`, `DIRECT_URL` |
| `worker/` | `worker/.env.example` | `WORKER_PORT=3001`, `WORKER_CONCURRENCY=2`, `REDIS_URL`, `QUEUE_NAME=workspace-tasks`, `MAX_ITERATIONS=20`, `MAX_HISTORY_MESSAGES=20`, `SANDBOX_IMAGE=node:26-alpine`, `COMMAND_TIMEOUT_MS=15000`, `DATABASE_URL`, `DIRECT_URL`, `R2_*`, `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL` |
| `frontend/` | `frontend/.env.example` | `VITE_CLERK_PUBLISHABLE_KEY`, `VITE_API_BASE_URL=http://localhost:3000` |

### 3. Generate Prisma v7 Clients & Apply Migrations
> **Important:** `api-gateway/src/db/_generated/` and `worker/src/db/_generated/` are gitignored. You **must** run Prisma client generation on every fresh clone before typechecking or starting either backend service.

```bash
# From the repository root (reads DIRECT_URL from api-gateway/.env via prisma.config.ts)
npx prisma generate
npx prisma migrate deploy
```

*(Root npm script equivalents: `npm run prisma:generate` and `npm run prisma:deploy`.)*

### 4. Start Redis & Pull Sandbox Image
```bash
# Start Redis 7 (Alpine) on localhost:6379
docker compose up -d

# Optional: pre-pull the sandbox image (worker also auto-pulls it on startup)
docker pull node:26-alpine
```

### 5. Run All Services Locally
Open three terminals:

```bash
# Terminal 1 — API Gateway (Port 3000)
cd api-gateway && npm run dev

# Terminal 2 — Sandbox Worker (Port 3001)
cd worker && npm run dev

# Terminal 3 — Frontend UI (Port 5173)
cd frontend && npm run dev
```

Open `http://localhost:5173` in your browser.

### 6. Typecheck & Production Build
```bash
cd api-gateway && npm run typecheck && npm run build && cd ..
cd worker && npm run typecheck && npm run build && cd ..
cd frontend && npm run typecheck && npm run build && cd ..
```

---

## Project Evolution & Roadmap

| Milestone | Status | Scope Delivered / Planned |
| :--- | :--- | :--- |
| **V0** | Completed | Single-process prototype validating LLM tool calls inside a basic Docker container. |
| **V1** | Completed | Deep Modules modular monolith, real Clerk JWT auth, Cloudflare R2 `.tar.gz` workspace persistence, hardened `alpine:3.20` sandbox. |
| **V2** | Completed | Decoupled `api-gateway/` (`:3000`) + `worker/` (`:3001`) microservices over Redis/BullMQ with per-workspace distributed locks. |
| **V2.5** | Completed | Two-Tier Keyed Fair Queue (Redis Lua `ws:active`/`ws:pending` + BullMQ) eliminating Head-of-Line starvation + `SCAN` orphan recovery. |
| **V3** | Completed | Neon Postgres + Prisma v7 (`Workspace`, `Thread`, `Message`, `Job`), 1:N chats, sliding-window multi-turn memory, atomic commits, crash reconciliation & Redis-outage fallback. |
| **V4** | Completed | `node:26-alpine` sandbox upgrade, 6 native coding tools (`list_files`, `read_file`, `write_file`, `edit_file`, `delete_file`, `run_command`) with detached process-group timeouts, multiplexed Redis Pub/Sub → SSE streaming, 3-state job cancellation, per-user rate limiter, and `.tar.gz` archive download. |
| **V5** | Completed | Production React + Vite + TypeScript + Tailwind + CodeMirror 6 frontend (`frontend/`), Light & Monochrome-First Dark themes, single-screen Clerk Email/Password + Google OAuth auth, live SSE tool cards, multi-tab URL state, and `api-gateway` CORS. |
| **V6** | Planned | GitHub App integration via Clerk OAuth (fine-grained repo import & PR creation), local `.zip` workspace upload, browser file editing (`PUT /files` with `409` active-job guard), and Firecracker / E2B microVM `SandboxProvider` for public multi-tenant deployment. |
