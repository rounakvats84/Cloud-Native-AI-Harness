# Cloud-Native AI Agent Harness (V2)

A distributed, asynchronous backend runtime for executing multi-turn AI coding agents inside ephemeral, security-hardened Docker sandboxes with per-user authentication (**Clerk**), persistent cloud workspaces (**Cloudflare R2**), and horizontally scalable background job execution (**Redis + BullMQ**).

---

## Table of Contents

- [Overview](#overview)
- [Architecture](#architecture)
  - [High-Level System Flow](#high-level-system-flow)
  - [Service Responsibilities](#service-responsibilities)
  - [Execution Lifecycle](#execution-lifecycle)
- [Repository & Module Structure](#repository--module-structure)
  - [API Gateway (Layered Architecture)](#api-gateway-layered-architecture)
  - [Worker (Strict Deep Modules Architecture)](#worker-strict-deep-modules-architecture)
- [Security & Sandbox Hardening](#security--sandbox-hardening)
- [Tech Stack](#tech-stack)
- [API Reference](#api-reference)
  - [Public Endpoints](#public-endpoints)
  - [Protected Endpoints](#protected-endpoints)
- [Local Setup & Running](#local-setup--running)
  - [Prerequisites](#prerequisites)
  - [1. One-Time External Dashboard Setup](#1-one-time-external-dashboard-setup)
  - [2. Configure Environment Files](#2-configure-environment-files)
  - [3. Install Dependencies](#3-install-dependencies)
  - [4. Start the 3-Process Stack](#4-start-the-3-process-stack)
  - [5. Horizontal Worker Scaling](#5-horizontal-worker-scaling)
- [End-to-End Verification (Postman)](#end-to-end-verification-postman)
- [Version Evolution & Roadmap](#version-evolution--roadmap)

---

## Overview

Running autonomous LLM agents that read and write code safely in a multi-tenant cloud environment requires strict isolation across compute, storage, and concurrency. This project implements a production-structured **two-service distributed harness**:

- **Non-blocking edge API (`api-gateway`)**: Authenticates users via Clerk Bearer JWTs, validates inputs with Zod, enqueues agent tasks onto Redis/BullMQ (`202 Accepted`), serves job polling (`GET /api/jobs/:jobId`), and performs direct R2 file inspection and workspace deletion without ever touching Docker or LLM APIs.
- **Horizontally scalable background workers (`worker`)**: Consume tasks from BullMQ, coordinate safe concurrent execution with per-workspace Redis distributed locks, boot fresh hardened `alpine:3.20` Docker containers per job, hydrate existing workspaces from Cloudflare R2, run the multi-turn LLM tool loop (`read_file`, `write_file`), persist `.tar.gz` workspace snapshots back to R2, and destroy containers unconditionally in `finally`.
- **Provider-agnostic abstractions**: Both `SandboxProvider` (local Docker today, swappable for cloud/serverless containers) and `QueueProducer`/`QueueConsumer` (BullMQ/Redis) sit behind clean interfaces.
- **Multi-provider LLM support**: Works with any OpenAI-compatible chat completions endpoint (**Google Gemini**, **Groq**, **OpenRouter**, etc.) via `.env`.

---

## Architecture

### High-Level System Flow

```mermaid
flowchart LR
    Client["API Client / Postman"]

    subgraph Gateway["api-gateway (Port 3000)"]
        AuthMW["Clerk JWT Auth Middleware"]
        AuthCtrl["Auth Controller (Register / Login)"]
        WSCtrl["Workspace Controller"]
        JobCtrl["Job Controller"]
        Producer["BullMQ Producer"]
        GWR2["R2 Storage Client"]
    end

    subgraph Infra["Cloud & Queue Infrastructure"]
        Clerk["Clerk Backend API"]
        Redis[("Redis 7 + BullMQ Queue\n+ Workspace Locks")]
        R2[("Cloudflare R2\nworkspaces/{userId}/{workspaceId}/snapshot.tar.gz")]
    end

    subgraph Worker["worker (Port 3001+, Horizontally Scalable)"]
        Consumer["BullMQ Worker Consumer"]
        Lock["Redis Distributed Mutex"]
        Brain["Brain Orchestrator"]
        Harness["LLM Agent Loop (read_file / write_file)"]
        Sandbox["Hardened Docker Sandbox (alpine:3.20)"]
        Health["Worker Health Server (/health)"]
    end

    LLM["LLM Provider\n(Groq / Gemini / OpenRouter)"]

    Client -->|"POST /api/auth/*"| AuthCtrl
    AuthCtrl --> Clerk

    Client -->|"POST /api/workspaces/:id/run (Bearer JWT)"| AuthMW
    AuthMW --> WSCtrl
    WSCtrl -->|"202 Accepted (jobId)"| Client
    WSCtrl --> Producer --> Redis

    Client -->|"GET /api/jobs/:jobId"| AuthMW --> JobCtrl --> Producer
    Client -->|"GET /files & DELETE /workspace"| AuthMW --> WSCtrl --> GWR2 --> R2

    Redis --> Consumer --> Brain
    Brain <--> Lock <--> Redis
    Brain <-->|"Hydrate & Persist .tar.gz"| R2
    Brain --> Sandbox
    Brain --> Harness <--> LLM
    Harness <-->|"read_file / write_file"| Sandbox
```

### Service Responsibilities

| Service | Port | Owns | Strictly Does NOT Touch |
| :--- | :---: | :--- | :--- |
| **`api-gateway`** | `3000` | HTTP routing, Clerk auth & JWT verification, Zod validation, BullMQ job enqueue & status polling, direct R2 file inspection (`tar-stream`) & deletion | Docker daemon, LLM APIs |
| **`worker`** | `3001` (configurable) | BullMQ job consumption, Redis workspace mutexes, Docker sandbox lifecycle, R2 snapshot hydration/persistence, multi-turn LLM agent loop, `/health` stats endpoint | Clerk auth keys, public HTTP traffic |
| **`redis`** | `6379` | BullMQ job queue (`workspace-tasks`), job state/results, distributed workspace locks (`lock:workspace:{userId}:{workspaceId}`) | Workspace file contents (stored in R2) |

### Execution Lifecycle

1. Client calls `POST /api/workspaces/:workspaceId/run` with a Clerk Bearer JWT and `{ "prompt": "..." }`.
2. `api-gateway` validates the JWT, `workspaceId`, and body, enqueues a `WorkspaceTaskPayload` into Redis, and immediately returns **`202 Accepted`** with `{ jobId, status: "queued", workspaceId, statusUrl }`.
3. An available `worker` picks up the job and acquires a per-workspace Redis distributed lock (`SET lock:workspace:<userId>:<workspaceId> <uuid> PX 900000 NX`). Different workspaces execute in parallel; concurrent jobs on the same workspace wait or retry via BullMQ exponential backoff.
4. `worker` creates a brand-new hardened `alpine:3.20` container (`ReadonlyRootfs: true`, `NetworkMode: "none"`, `User: "1000:1000"`).
5. `worker` checks Cloudflare R2 for `workspaces/<userId>/<workspaceId>/snapshot.tar.gz`:
   - **New workspace (`null`)**: `/workspace` starts point-blank empty (`hydratedFromStorage: false`).
   - **Existing workspace**: Archive is validated on the host (`zlib.gunzip` with decompression-bomb size cap) and extracted into `/workspace` as `1000:1000` (`hydratedFromStorage: true`).
6. `harness` runs the multi-turn LLM tool loop (`read_file` and `write_file`, up to `MAX_ITERATIONS`), returning tool errors as strings so the LLM can observe and self-correct.
7. `worker` exports `/workspace` via `tar -czf - -C /workspace .`, uploads the `.tar.gz` snapshot to Cloudflare R2, collects the file list, and stores `WorkspaceTaskResult` as the BullMQ job return value.
8. In `finally`, the Docker container is force-removed (`force: true, v: true`) and the Redis lock is released atomically via a Lua compare-and-delete script.
9. Client polls `GET /api/jobs/:jobId` until `status` transitions from `"queued"` → `"active"` → `"completed"` (or `"failed"`).

---

## Repository & Module Structure

```text
.
├── docker-compose.yml                 # Local Redis 7 (Alpine) with AOF persistence & healthcheck
├── api-gateway/                       # Self-contained HTTP Edge Service (Port 3000)
│   ├── .env.example
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       ├── index.ts                   # Bootstrap: init Redis queue & R2, listen, graceful shutdown
│       ├── app.ts                     # Express app factory: JSON parser, /health, /api, 404 & error handler
│       ├── config/
│       │   └── env.ts                 # Fail-fast Zod env loader & Redis connection options parser
│       ├── middleware/
│       │   ├── authMiddleware.ts      # Clerk Bearer JWT verification attaching req.auth.userId
│       │   ├── validateRequest.ts     # Reusable Zod body/params validation middleware
│       │   └── errorHandler.ts        # HttpError hierarchy (400/401/404/409/500) & Express handler
│       ├── queue/
│       │   ├── queueInterface.ts      # Provider-agnostic QueueProducer interface & shared job contracts
│       │   └── bullmqProducer.ts      # BullMQ Queue producer, fail-fast Redis ping, job status lookup
│       ├── storage/
│       │   └── r2Storage.ts           # Cloudflare R2 S3 client + in-memory tar-stream file extraction
│       ├── controllers/
│       │   ├── authController.ts      # Register (201) & Login (200) via Clerk Backend API
│       │   ├── workspaceController.ts # Enqueue run (202), inspect R2 files (200/404), delete (200)
│       │   └── jobController.ts       # Poll job status with strict cross-user ownership check
│       └── routes/
│           ├── index.ts               # Mounts /auth, /workspaces, /jobs
│           ├── authRoutes.ts          # POST /register, POST /login
│           ├── workspaceRoutes.ts     # POST /:workspaceId/run, GET /:workspaceId/files, DELETE /:workspaceId
│           └── jobRoutes.ts           # GET /:jobId
└── worker/                            # Self-contained Background Execution Service (Port 3001)
    ├── .env.example
    ├── package.json
    ├── tsconfig.json
    └── src/
        ├── index.ts                   # Bootstrap: init Docker, R2, Redis lock, BullMQ consumer & health server
        ├── server.ts                  # Lightweight Express health server on WORKER_PORT (GET /health)
        ├── config/
        │   ├── index.ts               # Public barrel: env & parseRedisConnectionOptions
        │   └── _env.ts                # Private: fail-fast Zod worker config loader
        ├── queue/
        │   ├── index.ts               # Public barrel: consumer, lock helpers, shared types
        │   ├── _types.ts              # Private: WorkspaceTaskPayload, WorkspaceTaskResult, QueueConsumer
        │   ├── _bullmqConsumer.ts     # Private: BullMQ Worker with live job stats & graceful drain
        │   └── _workspaceLock.ts      # Private: Redis SET NX PX mutex + atomic Lua release
        ├── brain/
        │   ├── index.ts               # Public barrel: executeWorkspaceJob()
        │   └── _orchestrator.ts       # Private: lock -> sandbox -> hydrate -> harness -> snapshot -> destroy -> unlock
        ├── storage/
        │   ├── index.ts               # Public barrel: StorageProvider & configured R2 provider
        │   ├── _types.ts              # Private: StorageProvider interface
        │   └── _r2Storage.ts          # Private: Cloudflare R2 S3 client (forcePathStyle: true)
        ├── harness/
        │   ├── index.ts               # Public barrel: runAgentLoop, createLlmClient, trace types
        │   ├── _agentLoop.ts          # Private: Multi-turn LLM <-> tool loop
        │   ├── _llmClient.ts          # Private: OpenAI SDK client configured from worker env
        │   ├── _tools.ts              # Private: AGENT_TOOLS schemas (read_file, write_file)
        │   └── _executeTools.ts       # Private: Zod argument validation & sandbox tool dispatcher
        └── sandbox/
            ├── index.ts               # Public barrel: Sandbox, SandboxProvider, DockerSandboxProvider
            ├── _types.ts              # Private: Provider-agnostic Sandbox & SandboxProvider interfaces
            ├── _sandboxSetup.ts       # Private: Docker ping, image pull, hardened container create/destroy
            └── _sandboxExecutor.ts    # Private: path-jailed read/write/list & binary archive import/export
```

### API Gateway (Layered Architecture)
Organized by horizontal request-processing layers (`routes` → `middleware` → `controllers` → `queue` / `storage`) so each file has one focused responsibility.

### Worker (Strict Deep Modules Architecture)
Every feature directory (`config`, `queue`, `brain`, `storage`, `harness`, `sandbox`) exposes its public API **exclusively** via `index.ts`. All internal implementation files are prefixed with `_` (e.g., `_orchestrator.ts`, `_r2Storage.ts`), and cross-module imports only ever target a module's folder (`index.ts`), never another module's private `_*` files.

---

## Security & Sandbox Hardening

| Layer | Control | Implementation |
| :--- | :--- | :--- |
| **Authentication** | Cryptographic JWT verification | Clerk RS256 Bearer JWT verified via `@clerk/backend` `verifyToken` on every protected route |
| **Tenant Isolation (Storage)** | Scoped R2 keys + regex validation | `workspaces/${userId}/${workspaceId}/snapshot.tar.gz`; `workspaceId` strictly matches `^[a-zA-Z0-9_-]{1,64}$` |
| **Tenant Isolation (Jobs)** | Cross-user job ownership check | `GET /api/jobs/:jobId` verifies `job.data.userId === req.auth.userId`, returning `404` on mismatch |
| **Concurrency Safety** | Distributed Redis mutex | `lock:workspace:${userId}:${workspaceId}` (15-min TTL) with UUID token and atomic Lua compare-and-delete release |
| **Container Network** | Zero egress / LAN access | `NetworkMode: "none"` (R2 and LLM keys never enter Docker) |
| **Container Filesystem** | Immutable OS root | `ReadonlyRootfs: true`; writable `Tmpfs` mounts only at `/workspace` (`256m,noexec,nosuid,uid=1000,gid=1000`) and `/tmp` (`128m,noexec,nosuid,uid=1000,gid=1000`) |
| **Container Privileges** | Non-root + zero capabilities | `User: "1000:1000"`, `CapDrop: ["ALL"]`, `SecurityOpt: ["no-new-privileges:true"]` |
| **Resource Caps** | Anti-DoS / fork-bomb limits | `512 MB` RAM (`MemorySwap` disabled), `1.0 vCPU`, `PidsLimit: 128`, `15 min` container failsafe TTL (`sleep 900`) |
| **File & Archive Safety** | Path jailing & size caps | POSIX path jailing to `/workspace`, chunked Base64 writes (`1 MB` max), read cap (`512 KB`), gzip-bomb guard (`50 MB` max output), non-root `tar -xzf` extraction |

---

## Tech Stack

- **Runtime & Language**: Node.js, TypeScript (`strict: true`, `Node16`), `tsx` (`tsx watch --include .env`)
- **HTTP & Validation**: Express 5, Zod 4
- **Authentication**: Clerk (`@clerk/backend`, `@clerk/express`)
- **Queue & Distributed Locking**: Redis 7 (Alpine), BullMQ 6, `ioredis`
- **Cloud Persistence**: Cloudflare R2 via `@aws-sdk/client-s3` (`forcePathStyle: true`), `tar-stream`, Node `zlib`
- **Sandboxing**: Dockerode (`alpine:3.20`)
- **LLM Client**: OpenAI Node SDK (`openai`) configured for OpenAI-compatible providers (Groq, Google Gemini, OpenRouter)

---

## API Reference

Base URL: `http://localhost:3000` (API Gateway) | `http://localhost:3001` (Worker Health)

### Public Endpoints

| Method | Path | Description | Success Response |
| :---: | :--- | :--- | :--- |
| `GET` | `/health` *(port 3000)* | API Gateway health & queue name | `200 OK` `{ "status": "ok", "service": "api-gateway", "queue": "workspace-tasks" }` |
| `GET` | `/health` *(port 3001)* | Worker health, active model, concurrency & live job stats | `200 OK` `{ "status": "ok", "service": "worker", "queue": "workspace-tasks", "concurrency": 2, "model": "...", "stats": { ... } }` |
| `POST` | `/api/auth/register` | Creates a Clerk user, opens a session, mints a 1-hour Bearer JWT | `201 Created` `{ "userId": "user_...", "email": "...", "token": "<jwt>" }` (`409` on duplicate email) |
| `POST` | `/api/auth/login` | Verifies email + password against Clerk and mints a fresh Bearer JWT | `200 OK` `{ "userId": "user_...", "email": "...", "token": "<jwt>" }` (`401` on invalid credentials) |

### Protected Endpoints

All endpoints below require header: `Authorization: Bearer <clerk_jwt>` (returns `401 Unauthorized` if missing, malformed, or expired).

#### `POST /api/workspaces/:workspaceId/run`
Enqueues an asynchronous agent execution job for `:workspaceId`.

- **Body:**
  ```json
  {
    "prompt": "Create config.json with port 3000"
  }
  ```
- **Response (`202 Accepted`):**
  ```json
  {
    "jobId": "5",
    "status": "queued",
    "workspaceId": "demo",
    "statusUrl": "/api/jobs/5"
  }
  ```

#### `GET /api/jobs/:jobId`
Polls job state (`queued` | `active` | `completed` | `failed`) and returns the full agent result once complete. Returns `404 Not Found` if the job does not exist or belongs to a different user.

- **Response (`200 OK` when completed):**
  ```json
  {
    "jobId": "5",
    "workspaceId": "demo",
    "status": "completed",
    "createdAt": "2026-12-08T15:09:47.857Z",
    "finishedAt": "2026-12-08T15:09:50.923Z",
    "result": {
      "workspaceId": "demo",
      "sandboxId": "591ab968b8c8",
      "hydratedFromStorage": false,
      "answer": "Created `config.json` with port 3000.",
      "iterations": 3,
      "stoppedReason": "completed",
      "trace": [],
      "files": ["config.json"],
      "completedAt": "2026-12-08T15:09:50.843Z"
    }
  }
  ```

#### `GET /api/workspaces/:workspaceId/files`
Reads the workspace `.tar.gz` snapshot directly from Cloudflare R2 and extracts file contents in memory via `tar-stream` (without booting Docker).

- **Response (`200 OK`):**
  ```json
  {
    "workspaceId": "demo",
    "files": {
      "config.json": "{\n  \"port\": 3000\n}\n"
    }
  }
  ```
- **Response (`404 Not Found`):** If the workspace does not exist in R2.

#### `DELETE /api/workspaces/:workspaceId`
Deletes the workspace snapshot from Cloudflare R2.

- **Response (`200 OK`):**
  ```json
  {
    "deleted": true,
    "workspaceId": "demo"
  }
  ```

---

## Local Setup & Running

### Prerequisites
- **Node.js 20+** and **npm**
- **Docker Desktop** (or Docker Engine with Docker Compose v2) running locally
- **Clerk** account (Development instance)
- **Cloudflare R2** bucket & API token
- An API key for **Groq**, **Google Gemini**, or **OpenRouter**

### 1. One-Time External Dashboard Setup
1. **Clerk Dashboard**:
   - Create a Development application.
   - Go to **Configure → User & Authentication → Email, Phone, Username** and enable **Email address** + **Password** sign-in.
   - Copy `CLERK_PUBLISHABLE_KEY` (`pk_test_...`) and `CLERK_SECRET_KEY` (`sk_test_...`).
2. **Cloudflare R2 Dashboard**:
   - Create a bucket (e.g., `agent-harness-workspaces`).
   - Go to **Manage R2 API Tokens → Create API token** with **Object Read & Write** permissions scoped to that bucket.
   - Copy `R2_ACCOUNT_ID` (raw Account ID only), `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY`.

### 2. Configure Environment Files
Copy each `.env.example` to `.env` and fill in your credentials:

- `api-gateway/.env` (from `api-gateway/.env.example`):
  - `PORT=3000`, `REDIS_URL=redis://localhost:6379`, `QUEUE_NAME=workspace-tasks`
  - `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`
  - `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`
- `worker/.env` (from `worker/.env.example`):
  - `WORKER_PORT=3001`, `WORKER_CONCURRENCY=2`, `REDIS_URL=redis://localhost:6379`, `QUEUE_NAME=workspace-tasks`
  - `MAX_ITERATIONS=20`, `SANDBOX_IMAGE=alpine:3.20`
  - `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`
  - **One active LLM provider block** (`LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL` for Gemini, Groq, or OpenRouter)

### 3. Install Dependencies

```bash
cd api-gateway && npm install
cd ../worker && npm install
```

### 4. Start the 3-Process Stack

From the repository root:

```bash
# Terminal 1 — Start Redis (Docker Compose)
docker compose up -d

# Terminal 2 — Start API Gateway (Port 3000, auto-reloads on .ts and .env changes)
cd api-gateway
npm run dev

# Terminal 3 — Start Worker (Port 3001, auto-reloads on .ts and .env changes)
cd worker
npm run dev
```

### 5. Horizontal Worker Scaling

Run additional worker instances on separate health ports to process jobs concurrently across different workspaces:

```powershell
# PowerShell
cd worker
$env:WORKER_PORT=3002; npm run dev
```

```bash
# macOS / Linux
cd worker
WORKER_PORT=3002 npm run dev
```

### Build & Typecheck Scripts (Per Service)

```bash
npm run typecheck   # tsc --noEmit
npm run build       # tsc -> dist/
npm start           # node dist/index.js
```

---

## End-to-End Verification (Postman)

1. **Health Checks**: `GET http://localhost:3000/health` and `GET http://localhost:3001/health` → both `200 OK`.
2. **Auth Guard**: `POST http://localhost:3000/api/workspaces/demo/run` without a Bearer token → `401 Unauthorized`.
3. **Register / Login**: `POST http://localhost:3000/api/auth/register` (or `/login`) → copy the returned `token` into `Authorization: Bearer <token>`.
4. **Cold-Start Run (Run 1)**:
   - `POST http://localhost:3000/api/workspaces/demo/run` with `{"prompt": "Create config.json with port 3000"}` → returns **`202 Accepted`** with `jobId`.
   - Poll `GET http://localhost:3000/api/jobs/<jobId>` → transitions to `"completed"` with `hydratedFromStorage: false` and `files: ["config.json"]`.
5. **Cross-Session Persistence (Run 2)**:
   - `POST http://localhost:3000/api/workspaces/demo/run` with `{"prompt": "Read config.json and change port to 8080"}` → poll new `jobId` → `"completed"` with `hydratedFromStorage: true` and a new `sandboxId`.
6. **Direct R2 Inspection & Cleanup**:
   - `GET http://localhost:3000/api/workspaces/demo/files` → returns `config.json` with `"port": 8080`.
   - `GET http://localhost:3000/api/jobs/<jobId>` with a different user's token → `404 Not Found`.
   - `DELETE http://localhost:3000/api/workspaces/demo` → `{ "deleted": true, "workspaceId": "demo" }`.
   - `docker ps -a` → only `agent-harness-redis` is running (zero leftover sandbox containers).

---

## Version Evolution & Roadmap

- **V0**: Single-process synchronous prototype with local Docker sandbox and basic file tools.
- **V1**: Refactored into strict Deep Modules with real Clerk Bearer JWT authentication, Cloudflare R2 workspace persistence, and hardened non-root `ReadonlyRootfs` sandboxes.
- **V2 (Current)**: Decoupled into a distributed two-service architecture (`api-gateway` + `worker`) backed by Redis/BullMQ, `202 Accepted` async execution, job polling with cross-user isolation, and Redis distributed workspace locking.
- **Planned (Next)**: Relational database (PostgreSQL) for persistent chat history and audit logs, real-time SSE/WebSocket streaming of agent tool traces, and cloud/serverless `SandboxProvider` swap.
