# Local CLI

Requires Node 22.12+, clang (Xcode Command Line Tools — `npm run build` compiles the Resource Manager memory helper `helper/corral-footprint.c`, LIFE-676) and the built app. From `app/` run `npm ci`, `npm run build`, then `node cli/corral.mjs --help`. The executable `cli/corral.mjs` is also the package `bin` entry; it loads `out/runtime/cli.mjs`. Distribute the CLI and built outputs together with Electron and the application dependencies. No global install is required. `npm run dev` starts the desktop directly; `npm run build:runtime` rebuilds only the Node CLI. The installed app (`npm run package:mac`, see `../INSTALL.md`) bundles this CLI behind `corral.app/Contents/Resources/bin/corral`, which runs it on the app's own Node, adds `corral --version`, and makes `open` launch that bundle instead of the repo Electron.

The six foundation commands are:

```
node cli/corral.mjs agent-context --json
node cli/corral.mjs serve --json
node cli/corral.mjs status --json
node cli/corral.mjs open --json
node cli/corral.mjs mcp
node cli/corral.mjs diagnostics memory --json
```

`--help` and `agent-context` never connect or start the app. All commands support `--json`. Successful calls exit 0; errors exit 1, including a stopped runtime. JSON mode emits one JSON document on stdout (serve emits its ready document and remains in the foreground); plain errors go to stderr. These commands do not consume stdin, except `mcp`, which is an MCP server for agent clients (see MCP server). Unknown commands/options, positionals and duplicate options fail before effects. No legacy command entry or alternate environment-variable dispatch exists.

The release supports local Unix sockets on macOS/Linux only. It also ships 21 local repo/project/worktree commands, 10 terminal commands, 24 orchestration commands and 24 local work commands; see `agent-context` and command `--help` for the complete options. Remote hosts, environments and pairing require LIFE-403. A per-repo worktree setup command is supported (see Repository and worktree behavior); archive hooks are not. Browser and service command groups are not registered. Existing GUI actions remain available through the palette.

## Terminals and agents

`terminal create/list/show/read/send/wait/switch/rename/close` need a connected corral terminal backend (`app/backend/README.md`); an unpatched herdr is refused with `unsupported_backend` rather than driven without its guard.

`terminal create --agent claude|codex|grok` starts a managed provider in the new PTY and `terminal prompt` submits one body to it. `--model/--effort/--advisor/--prompt/--prompt-file` require `--agent`, `--command` and `--agent` are mutually exclusive, and `--advisor` applies to `--agent claude` only; each rejection is an effect-free `invalid_request`. `worktree create --agent` synthesizes the same `terminal create --agent` after git succeeds and reports the worktree, terminal, agent and prompt stages one by one — a created worktree is never removed because a later stage failed, and a stage whose effect was not observed stays `unknown` and is not retried.

An agent is `ready` only when two observations 750 ms apart are all quiet — `idle` or `done`, interactive and not launch-pending — with one unchanged `state_change_seq`, **and** the guard reports the expected bundled detect manifest (for Claude, also the previous bundled version until the next bump: a new app must still reach a herdr server that has not restarted, which keeps the old detection). `done` is an `idle` whose completion was not seen: on a completion transition herdr sets `seen` to `is_active_tab && outer_terminal_focus != Some(false)`, so a pane that is not the active tab, or whose window focus is explicitly false, reports `done` at the end of every turn it finishes — a headless pane that *is* the active tab still reports `idle`. That is GUI attention, not readiness, so both states take the next prompt. `wait --for agent-ready` and `--for agent-idle` run that one predicate and differ only in when they are asked and about what, and both return `satisfied: false` immediately on a blocking screen or an unverified detect manifest instead of waiting out the deadline — waiting cannot make either pass. `phase` is never reported as `ready` while that gate does not hold right now, whatever the reason: an unverified manifest, a working frame, a `state_change_seq` that moved, or a deadline that left room for one sample. Such a pane reports `launching`, and `agent.evidence` (`samples`, `detectManifest`) says which of those it was. A trust or login screen is the human's to clear; corral never answers one.

Submission is fail-closed and effect-free when refused: `detect_manifest_unverified`, `agent_blocked`, `agent_not_ready`, `prompt_already_delivered`, `agent_view`, `input_changed`. `agent_view` (LIFE-787) is a Claude pane showing agent view (`←` on an empty prompt): herdr reads that screen as `idle`, but a body submitted there starts a **new** background session (or, from the Space panel, goes to that row's session) instead of the conversation corral launched. corral looks immediately before writing — the visible screen with the phone path's agent-view judgment, and herdr's `terminal_title` being `claude agents` or `<N> awaiting input · claude agents`, the two forms the agent view docs give — and refuses on either; `agentView.marks` says which matched. Recovery: press `esc` in the pane to return to the conversation, then retry; the id is unspent. The screen is trusted only when the pane's input had been quiet for 500 ms when it was read (the phone path's `quietMs`: a key's echo, `←` included, reaches the screen up to ~0.27 s after the key) — less quiet, corral waits out the rest and reads again, up to six reads within the deadline, and refuses `input_changed` if the pane never goes quiet. corral's own writes count as input too, so a lead line typed just before the body is waited out the same way; on a pane nobody is typing in this adds no wait. The write is then fenced on the input revision of that screen (and asks the same quiet time in the writing turn), so a key that reaches the pane after corral read it — a human's `←` included — is `input_changed` and nothing is written; look at the pane and retry the same way. A guard that reports no input revision gets the screen and title check only, without the quiet wait or the fence. A failure to read the screen or title is likewise refused before any write (`preflight`, `not_started`). For `agent_view` and `input_changed` the top-level `recovery` says to press `esc`/look at the pane. `orchestration worker-start` makes the same check before the lead line it types, so on agent view neither line reaches the pane and the attempt ends `incomplete` (`dispatch_input`), resumable by calling it again for the same Task after `esc`. Limits: only claude panes are checked (codex and grok are not read); `--draft` pastes are not checked; a pane attached to another session from the agent-view list shows an ordinary prompt and is not refused; a Claude Code release that changes both the agent-view screen marks and the title would not be recognised; a title form with a prefix glyph (`✳ claude agents`) has not been observed and is not matched — the screen marks still apply; a session whose own name is exactly `claude agents` sets that title in an ordinary conversation and is refused until it is renamed (`esc` does not clear it); and the quiet wait has the phone path's limit — a key whose echo reaches the screen more than 500 ms after it (the measured `←` echo is 0.16–0.27 s) can leave a screen that still looks ordinary when corral reads it, and that one is not caught. Such a refusal reports `outcome: not_started`, and that is also what decides the receipt: a refusal that never began the effect leaves its `--request-id` **unspent**, so sending the same id again repeats the refusal rather than answering `outcome_unknown`, and a corrected body under that id is admitted. That holds **within the runtime that refused it**: after a restart the id is older than the receipt store and answers `outcome_unknown` like any other, and only a refusal that cannot prove the effect never ran keeps the id spent while the runtime lives. One more case keeps it spent: if the release itself could not be written the refusal is still reported as it stands, and the id answers `outcome_unknown` until its receipt expires — `orchestration request-show` is what tells the two apart, `released` against `pending`. A prompt without `--wait` is `queued`, never `completed`: herdr acknowledged the queue and corral has not yet seen the body in the provider's own session record. Bodies are compared by length and digest after trimming only SPACE, TAB, CR and LF — NBSP and BOM are content.

Delivery and the wait are two answers, reported separately. `record.matchCount`/`record.unavailableReason` answer delivery: exactly one match inside the submission window — at or after the submit second, past the pre-submit cursor, and with that cursor's prefix digest unchanged — is a confirmed delivery, and it is reported whatever happens afterwards. `wait.requested`/`wait.satisfied`/`wait.reason` answer the wait: `--wait accepted` is satisfied by that confirmation; `--wait responded` additionally needs a working turn observed *within this submission* and an assistant record after the match, closed by the same two-observation idle gate. A deadline, a blocking screen or an exit ends the wait with `satisfied: false` and `reason` `deadline`, `agent_blocked` or `agent_exited`. `outcome` is `completed` only for a satisfied wait; anything else is `outcome_unknown` and is never re-submitted automatically.

corral reads only the session record it can prove the pane owns: the session id it minted for claude and grok, and for codex the single rollout whose `session_meta` cwd is this directory and whose timestamp is at or after the launch. With no such rollout, or with more than one, the match count, the resolved model and the reported record path are all unknown rather than taken from another session's file. A claude session moved to the background (`←`, `/bg`) goes on in a new id's file and leaves `continued-in` at the end of the old one; corral follows that chain — the `continued-in` rule the chat view and phone input share (`main/transcript-continued.ts`; like phone input it also steps onto a new file that holds no conversation yet, where the chat view waits), at most 8 hops — for the duplicate pre-check, the pre-submit cursor and the delivery count, reports the last file it reached as `record.path` and `agent.sessionRecord.path` (`agent.sessionRecord.continuedIn` lists the hops; `agent.sessionId` stays the minted id), and counts a row a later file copied from an earlier one (same `uuid`) once, so a body sent before the move is still refused once, not twice. A session moved before it held any conversation (`←` on a fresh pane, LIFE-797) leaves no minted file to write `continued-in` into, and after `esc` the pane writes on in the background job's own file. Only when the minted file does not exist, corral takes one hop through Claude Code's session registry (`<CLAUDE_CONFIG_DIR>/sessions/<pid>.json`, an undocumented internal format observed on 2.1.296): the one interactive entry with the minted id names a `parkedJobId`, the one `kind: "bg"` entry with that `jobId` names its `sessionId` (a session id that begins with the job id), and that id's file in the minted file's folder is where the chain starts; the `continued-in` rule then follows on from it with its own 8-hop limit, so the chain can reach 1 + 8 = 9 sessions past the minted one, and `continuedIn` lists the job's session first. Any link missing, unreadable, of another shape or not exactly one — including any registry entry that cannot be read at that moment, and for as long as a broken `.json` entry stays in the registry folder — is no hop, and the answer is what it was before: the minted file, `not_found`. The successful path was seen once in an isolated live run (2026-11-18, Claude Code 2.1.296); the shape is not known for newer releases (2.1.325 changed the session cwd handling, and 2.1.326 ends a session left empty by `←` on Ctrl+C, Ctrl+D twice or `/exit`), whose park behaviour has not been checked. Claude Code's changelog (v2.1.141) says an empty idle background session is retired after about five minutes — not observed on 2.1.296 — after which the hop can be gone; a pane attached to another agent-view row, and `/clear` inside the background session, are not followed. The hop is the runtime's only: the chat view and phone input do not follow it and keep reading the minted path. A session parked with a minted file that holds no conversation (meta rows only, no `continued-in`) has not been observed; there the minted file exists, so the hop is not taken. When corral first looks and the minted file's ending is unreadable, its `continued-in` is outside the read window or the target file does not exist, it stays on the minted file, which is what it read before. Once a hop is proven, an unreadable tail keeps it, and a later hop that cannot be proven is not read. A minted session revived after its `continued-in` — new rows written to the old file — is read alone again by the duplicate pre-check and by any new submission, so a body that went only to the later file is not seen by the pre-check; a delivery already waiting keeps reading the files its cursor was taken on. With `--wait responded`, a move while the answer is being written can confirm the delivery and still leave the wait unsatisfied (`outcome_unknown`): the answer lands in a file whose copy of the body is folded away. For claude the derived record path has one documented limit corral does not work around: a working directory whose `[^A-Za-z0-9] → -` conversion exceeds 200 characters is stored under a truncated name plus an undocumented hash of the full path, and `CLAUDE_CODE_PROJECT_DIR_NAME` replaces the derived name outright. In both cases corral looks where the rule says and reports `not_found` rather than guessing.

Per-stage status is authoritative for a composition. `worktree create --agent` and `create --prompt` report `stages.*.status` one by one, and the synthesized top-level `outcome` is the coarser of the two: an effect-free agent rejection — a refused submission, an unverified manifest — leaves its stage `failed` or `not_started` while `outcome` may still read `unknown` because another stage's effect was not observed. Read the stage, not the summary, before deciding what to retry.

## Orchestration: Runs, Tasks and Dispatches

`orchestration run-create/run-use/run-current/run-list/run-show`, `task-create/task-list/task-update`, `dispatch` and `dispatch-show` keep the local record of what an AI coordinator is doing: which Task a given attempt belongs to, which pane and which agent generation that attempt was bound to, and what is still true after the runtime has been restarted. They start nothing. Launching a worker into a dispatched pane, its messages, its `worker_done` and its capability withdrawal are LIFE-410; this slice sends nothing to any pane and answers no dialog.

A **Run** (`run_<12 hex>`) groups Tasks. A **Task** (`task_<12 hex>`) carries a spec, optional dependencies and a status. A **Dispatch** (`ctx_<12 hex>`) is one *attempt* at a Task, bound to one terminal handle. The id prefixes match the ones the harness documents already use.

The current Run is bound **per profile**, not per calling terminal: a coordinator session works on one Run at a time, and this slice has no channel that carries the caller's terminal identity. `--run <id>` overrides the binding for a single call without rebinding it, so several Runs can be worked with anyway. With neither a binding nor `--run`, a command that needs a Run fails `run_required` before any effect and names `run-create`/`run-use` in `resources.recovery`.

### Statuses and transitions

Task status is `pending|ready|dispatched|completed|failed|blocked`; Dispatch status is `dispatched|completed|failed|unknown`. A Task with no dependencies, or whose dependencies have all completed, is created `ready`; otherwise it is `pending` and is promoted to `ready` inside the same atomic write that completes its last dependency.

`task-update` is the only manual transition, and its table is exactly: `dispatched → completed|failed`, anything except `completed` `→ blocked`, and `blocked → ready|pending`. `ready → dispatched` belongs to `dispatch` alone, `completed` is terminal, and everything else is `illegal_transition` with the allowed set in `resources`. `blocked → ready` additionally requires every dependency completed, which keeps `ready` meaning what it says; `blocked → pending` is always available — note that a Task whose dependencies are *already* met lands in `pending` with nothing left to wait for, since there is no manual `pending → ready`; `blocked` and back out is the way on.

**An open attempt also refuses `→ blocked`.** Settling a Task goes through `dispatched → completed|failed`, so moving it out of `dispatched` while its attempt is still open would leave that attempt with no manual end at all — a worker still using the pane could never be recorded as finished. That move is `illegal_transition` with `reason: dispatch_active` and the attempt's id, and it opens up as soon as the attempt ends: settle it, or let reconcile close it `unknown` once its pane is gone. corral never kills a live pane to unstick a record.

For a request that has passed flag validation the checks run in a fixed order, and every rejection is effect-free — the stored document is byte-identical afterwards: `--expected-version` mismatch is `version_conflict`, then an illegal move is `illegal_transition`, then a `--dispatch` that is not the open attempt is `stale_dispatch`. So settling an already-settled Task is `illegal_transition` even when the caller names the attempt that settled it, while naming a superseded attempt of a still-open Task is `stale_dispatch`. Omitting `--dispatch` settles whichever attempt is open. Validation runs before all of it, which is why `--status dispatched` is `illegal_transition` whatever the other flags say, and why `--result` outside `completed|failed` is `invalid_argument` rather than a value that is silently dropped.

`dispatch --task --to <handle>` resolves the handle through the terminal module's own three-layer check — an unverifiable handle is `invalid_terminal`, one from another runtime or backend generation or whose PTY is gone or replaced is `stale_terminal`, and a profile with no reachable backend is `backend_unavailable`. The attempt stores the target identity (`handle`, `runtimeId`, `epoch`, `ptyId`, `paneId`) and a snapshot of the pane's managed agent — kind, name, phase, requested and resolved model/effort/advisor, argv and session id — or `null` with an `agentAbsenceReason` when the pane has none. A Task is startable when it is `ready`, or when its most recent attempt ended `failed` or `unknown`; that retry becomes attempt *n+1* and the superseded attempt is left untouched. Everything else is `task_not_startable`, with `reason`, `unmetDependencies` and a `recovery` naming the next command: `dispatch_active` (an attempt is still open), `unmet_dependencies` (a `pending` Task, listing what it waits for), `not_ready` (a `pending` Task with nothing left to wait for), `task_blocked`, `task_completed`.

The stored `agent` block is an observation **made at dispatch time and never refreshed**. A pane dispatched while its provider was still starting keeps `phase: "launching"` and `resolvedModel: null` for the life of that record; ask `terminal show` for what the pane is doing now. That is the point of the record — it says which provider this attempt was handed to, not how that provider is faring.

The error codes this group can answer with, and what each one means: `run_required` (no Run bound and no `--run`), `run_not_found`, `task_not_found` (no such Task, or one in another Run — including a `--deps` entry), `dependency_cycle` (a Task naming itself), `illegal_transition`, `stale_dispatch`, `dispatch_not_found`, `version_conflict`, `task_not_startable`, `invalid_argument`, the terminal module's `invalid_terminal`/`stale_terminal`/`backend_unavailable` from the handle check, the receipt store's `request_conflict`/`outcome_unknown`/`receipt_capacity` (24 h capacity of 10 000 reached)/`request_expired` (a `--request-id` older than the 24 h retention), and `storage_corrupt`.

Every one of them is reported **before any write**, so the stored bytes are untouched and `outcome` is `not_started` — `outcome_unknown` is the single exception, and it means exactly that nobody knows. `stage` is narrower than that: the checks this module makes carry `stage: "preflight"`, while the codes raised by the borrowed receipt store and by the terminal module's handle check (`request_conflict`, `stale_terminal`, `invalid_terminal`, `request_expired`, `receipt_capacity`) carry no `stage` at all. Since a rejection now happens before the receipt exists, a refused mutation also leaves its `--request-id` **unspent**: fix the input, send the same id, and it is admitted then — and that holds for the ids the receipt store itself turns away before admission (a timestamp in the future, `request_expired`, `receipt_capacity`) as much as for this module's own checks. The `recovery` follows the outcome, not the code: a `not_started` rejection that carries no advice of its own says the input is what needs fixing, while `outcome_unknown` says the opposite — the mutation may already be stored, so read `run-show`/`task-list`/`dispatch-show` first and do not send the same input again under any id, which is how a duplicate record gets made.

`failed` means an **observed** failure and nothing else. An absent pane, a replaced PTY, a moved backend generation and an unreachable backend are never turned into `failed`, and nothing is ever retried automatically.

### Resume

Every open attempt is re-observed **once as the runtime becomes ready**, before every orchestration command, and again inside `dispatch-show` for an attempt that is still open. The runtime-start pass is a real one: a pane that died while corral was not running is `unknown` on disk without anyone having to issue a command first. There is no "backend reconnect" event to hook — this runtime holds no backend connection (`ownership: external`, `lifecycle: independent`, one connection per call) — so the first command after a reconnect is where that moment is observed. With no open attempt the backend is not contacted at all.

The observation has its own budget: **2000 ms, and never more than half of whatever time `--timeout-ms` has left; below 250 ms of share it is skipped entirely**. A backend that accepts the connection and then says nothing must not turn `run-list` into a ten-second `outcome_unknown`, and it must not turn `--timeout-ms 250` into one either: too little time to look is simply "could not look", which writes nothing and reports `observed: false` in `dispatch-show`'s `terminal` block — the only place this contract surfaces a field of that name; the same word covers both "the backend never answered" and "there was not enough of the deadline left to ask", and `detail` is what tells them apart. For the same reason the runtime-start pass **stops as soon as an orchestration command that is going to run arrives** — that command re-observes under its own deadline, so holding the lane against a backend that never answers would only cost the caller its timeout. A command rejected by validation never reaches the lane and never cuts the pass short. `dispatch --to` keeps the full timeout, because there the handle check *is* the command.

Where the result is written is part of the contract. A read command persists it — that re-observation is a record of what corral saw, and it stands whether the read itself then succeeds or fails. A **mutation** carries it into its own `atomicWrite` instead, so an accepted mutation is still one `rename(2)` and a rejected one — `task_not_startable`, `stale_dispatch`, `version_conflict`, `illegal_transition`, `run_required`, `invalid_terminal`, `stale_terminal`, a bad flag — leaves the stored bytes byte-identical and its `--request-id` unspent. "Rejected mutations write nothing" is the promise; a read that answers `dispatch_not_found` may still have recorded the reconcile it performed on the way.

The same generation alive keeps the attempt `dispatched` and reports `terminal.live: true`. An absent pane, a replaced PTY or a changed backend generation settles the attempt `unknown` with `reason` `pane_gone`/`pty_replaced`/`epoch_changed` and leaves the **Task** `dispatched`, so it can be dispatched again as the next attempt. An unreachable backend records nothing at all: `terminal.live` is `"unknown"`, `observed` is `false`, and the stored document is left byte-identical, because "could not look" must never read as "looked and saw". Only reconcile creates `unknown`, and a human settles the Task afterwards with `task-update` — no `--dispatch` needed, since the attempt is already closed.

For an attempt that was still open when the call started, `dispatch-show`'s `terminal` block is the observation *that call* made (`source: "observation"`) — including the observation that settled it `unknown`. For an attempt that was **already** settled — `completed`, `failed` or `unknown` — that call makes no observation of its own: the block repeats the stored reconcile with `live: null` and `source: "record"`, because whether that pane happens to be alive now says nothing about a finished attempt. (The command still runs the sweep that precedes every command, so if *another* attempt is open the backend is contacted once for that; with no open attempt it is not contacted at all.) The record's `reconcile` block is the last observation that changed something, with the runtime instance that recorded it. An observation that repeats what is already stored writes nothing, so repeating the call leaves the document byte-identical.

### Storage and durability

All of it is one JSON document at `<userData>/runtime/orchestration/state.json`, rewritten atomically. A mutation that touches a Task, its attempt and two promoted dependents is still one `rename(2)`, so multi-record atomicity is a property of the layout rather than of a protocol. **The durability promise is the profile's existing one: process-crash safe, not power-loss safe** — the write is `open(O_EXCL)` → write → `fsync` → `rename`, with no directory `fsync` and no `F_FULLFSYNC`. A damaged document is reported as `storage_corrupt` and is never rewritten, truncated or silently reinitialized; an absent one is simply a new profile.

Every mutation accepts `--request-id` and mints one when it is omitted, sharing the profile's existing receipt store with the terminal and workspace commands — one 24-hour, 10 000-entry window for all three, so heavy use of one module is what limits admission for the others. A replayed id returns the first result with `replayed: true`, the same id with different input is `request_conflict`, and a receipt still pending is `outcome_unknown` and is never re-executed — that answer is `stage: "receipt"`, `outcome: unknown`, and its `recovery` names the orchestration reads rather than a new id. Resolving the Run happens *before* the receipt is written, so a `run_required` rejection costs no id and the same `--request-id` can be used again once a Run exists; the error's own `recovery` survives — `run-create`/`run-use` for a missing Run, `terminal list` for a stale handle. Mutations are serialized in one lane per runtime, reads included, because resume can write from a read path. Across processes the profile's single-owner runtime lock is what keeps one writer.

## Orchestration: workers, messages and recovery

Fourteen commands are the other half of the same record: they put a provider session into a dispatched pane,
carry what it says back, and take the pane away again when it is done. A coordinator drives all of them except
`orchestration send` and `orchestration ask`, which are what the worker itself runs.

| Command | Who runs it | What it does |
| --- | --- | --- |
| `orchestration worker-start` | coordinator | create or re-use a pane, dispatch the Task into it, submit the preamble once |
| `orchestration worker-list` | coordinator | every attempt that was started as a worker, newest first |
| `orchestration worker-show` | coordinator | one attempt: its record, its ownership, its pane observed now, its last message |
| `orchestration worker-read` | coordinator | the pane's own output, by screen snapshot or by cursor |
| `orchestration send` | worker | a `worker_done`, `heartbeat`, `escalation` or `status` message |
| `orchestration ask` | worker | a question, and a wait for the answer (`--resume` keeps waiting) |
| `orchestration reply` | coordinator | answer one question, once |
| `orchestration check` | coordinator | take the next batch, `--block` to wait for one, `--ack` to release it |
| `orchestration inbox` | coordinator | read the mailbox without taking or acknowledging anything |
| `orchestration request-show` | either | what a `--request-id` receipt records: completed, pending, released or absent |
| `orchestration worker-retain` | coordinator | declare, before the release, that this pane is to be kept |
| `orchestration worker-release` | coordinator | close the pane of a settled attempt, if that attempt still owns it |
| `orchestration worker-stop` | coordinator | end an open attempt: close the pane, fail the Task `worker_stopped` |
| `orchestration worker-abandon` | coordinator | end an open attempt on paper only, leaving the pane exactly as it is |

`worker-start --task <task>` takes **exactly one** of `--terminal <handle>` (re-use a pane corral already started
an agent in) or `--agent claude|codex|grok --worktree <path>` (start one). It composes four things that already
existed: `terminal create --agent`, the Dispatch record, `terminal wait --for agent-ready`, and one
`terminal prompt`. The attempt is created **before** the body is built, because the preamble names it. Each stage
is reported on its own in `stages` and `effects`; a stage that fails leaves the earlier ones alone and names them
in `residualResources` rather than undoing them, so a pane is never closed to tidy up a record. A re-used pane
keeps the agent it was started with, which is why `--model`, `--effort`, `--advisor` and `--worktree` are refused
with `--terminal`, and a pane with no corral-managed agent is `agent_not_found` with no effect at all.

`launch` names which of three things happened — `created`, `reused` or `resumed` — and `ignoredOptions` lists the
options that could not take effect because the attempt already had both a pane and a body. A resume that was
reported as `created` told a reader a pane had just been made for them; listing what was dropped is the other half
of the same honesty.

One line is **typed** into the pane immediately before the preamble is pasted into it:
`The block pasted below is this session's task, delivered by corral. Follow it:`. It is there because a
provider that receives a message made entirely of pasted text refuses to act on it — claude 2.1.280 names it as
a possible injection, and it is right to: nothing in such a message was written by the person at the keyboard.
The line carries no newline, so the Enter that submits is still the prompt's own. **A Dispatch is one Enter and
one `promptRequestId`**, and that is what "once" counts.

That line is its own effect, and so is the paste. **Each is recorded before it is made** (`worker.lead`,
`worker.prompt`), and each record is a *claim*: it is written inside the document lane and only when the key is
still null, so the run that writes it is the only run that makes that effect. Two runs resuming the same
Dispatch at the same time both see `null` in the snapshots they planned from — the lane is the only place that
can decide between them — and the one that does not take the claim makes no call at all. **A Dispatch types at
most one lead and submits at most one body, in any race.** A claim is given back only when the child refused
*before any effect and said so*; a failure that carries no outcome, or one that says `unknown`, leaves the
record standing, because the text may well have reached the pane.

It matters more than it sounds: herdr appends to whatever is already on the input line, so a run that typed the
line and then failed leaves it there, and a resume that typed another would produce a message beginning with
the line twice. Such a message is no longer the body the Dispatch was created against — the duplicate pre-check
and the delivery judgement would both read one delivery as none, and the body would be submitted a second time
under a record showing one.

**What a resume believes, and what it will not do.** It believes two things: the Dispatch's own record, and the
receipt of the request id that record names. It does not read the pane's screen to decide anything — the screen
is the provider's drawing, a TUI puts the input line in a box with hint rows under it, and corral reads provider
screens in one direction only — to refuse a write on a screen it must not go into (Claude agent view, LIFE-787), never to
decide that a pane is ready, that a body arrived, or that an input line is clear. So a resume that did not take a claim looks at the earlier run's receipt:

- **completed, and the answer in it is a delivery** — either the wait was satisfied, or the child's own record
  block says it proved this body present: `record.unavailableReason: null`, which `terminal prompt` writes only
  when it counted exactly one match, in a file it proved it owned, on a cursor it had not lost. That is a
  delivery this run *observed* rather than made, and the attempt goes on to `ready`.
- **pending or missing** — the effect may have happened and was never seen. The resume submits nothing and
  reports `state: incomplete` at stage `dispatch_input_unprovable`, naming the request id to look at, the pane
  to read, and `worker-stop` as the way out. Waiting is also an answer here: if another run is still mid-flight,
  it is that run's receipt this one is waiting to be able to read.
- **completed, and the answer in it is anything else** — `record.unavailableReason` carries a reason
  (`ambiguous`, `not_found`, `hook_blocked`), whatever the count beside it says. The resume does not go behind
  that verdict in either direction: it does not promote a match the child could not prove (a count of one on an
  invalidated cursor is unknown at the source), and it does not condemn a count of zero, because zero is also
  what a provider that had not written its record by the deadline answers. It submits nothing and stops at
  `dispatch_input_unprovable`, with the reason, the count and `cursorInvalidated` in `stages.input` so a person
  can read the verdict rather than take it on trust.
- **unreadable** — the receipt file exists and is not readable (`storage_corrupt`). corral neither repeats the
  effect nor rewrites the file: the same `dispatch_input_unprovable` answer carries `reason:
  receipt_unreadable` and the underlying code.

A resume does not count again — corral asks the pane nothing, and reading the provider's record is
`terminal prompt`'s own work, not the resume's. So an attempt that stops at `dispatch_input_unprovable` does not
converge on its own however many times it is resumed. The way out is a person: read the pane, and if the body is
in front of the provider the work is already running, so end the attempt with `worker-stop` rather than starting
over — a new Dispatch for the same Task on the same pane carries a different dispatch id, so the duplicate
pre-check does not recognise it, and the same body goes in a second time.

corral cannot clear a pane's input line (the terminal contract takes printable text only, so there is no Ctrl-U
to send). When an *earlier* run typed the lead, the answer carries an `input_line` entry in `residualResources`
naming the pane and the key a person presses — that comes from the record, not from a screen. The `lead:
{checked, present}` block in the answer is a diagnostic beside it and nothing branches on it: `present` is
`true` when the lead's text is somewhere on the screen and `null` otherwise. It is never `false`, because corral
cannot prove an input line is clear, and no value of it ever causes a line to be typed.

**The preamble reaches a pane exactly once per Dispatch.** The same `--request-id` replays the stored result and
submits nothing; a different id, while the attempt is open and its preamble delivered, is
`task_not_startable (dispatch_active)`. The one exception is an attempt whose input stage never completed — a
trust dialog, a deadline, a submission whose arrival was never seen: calling `worker-start` again for that Task
resumes the submission into the same pane and the same Dispatch, which is still exactly once, and `worker-show`
tells the two apart by whether `worker.promptRequestId` is set.

**A submission is judged, not assumed.** `state: ready` is reported only when `terminal prompt` answered
`outcome: completed` with its `wait` satisfied, or when this exact body was found in the provider's record
**exactly once** — a delivery observed rather than made. That finding reaches corral two ways: the duplicate
pre-check refusing a new submission (`prompt_already_delivered` with `matchCount: 1`), and the recorded receipt
of an earlier run's submission (`record.matchCount: 1`). The count is read through the receipt wrapper as well
as beside it: `terminal prompt` runs inside the receipt store, and a refusal that crosses it comes back with the
child's own resources under `detail` — reading it from one place only is how a delivery the provider had
accepted exactly once became a permanent "count unknown". `prompt_already_delivered` says "this body is in the
record", not "exactly once": two or more matches mean the one-input rule is already broken for that pane, and
reporting that as an accepted delivery would bury it under a `ready`. So anything else — `outcome: unknown`, an
unmet wait, queue acceptance, or a count of two or more — is `state: incomplete` at stage
`dispatch_input_unconfirmed`, with `stages.input.status: unknown`: the body may well have arrived,
`promptRequestId` stays null, and the attempt stays resumable. The resume then reads this run's receipt rather
than submitting a second time, and that pairing is what keeps "once" true across an answer corral could not
read. A Dispatch that never reached the pane is never reported as `ready`.

**A resume delivers the body the Dispatch was created against and nothing else.** The digest of that body is
recorded when the Dispatch is created, before anything is sent, and it is **the digest — not the flags on this
command line — that decides what a resume delivers**. Half a submission carrying text the other half never saw
would still read as one delivery in the record, which is exactly what the digest refuses.

That makes the two cases different without either of them trusting a flag:

- An attempt made from the **Task spec** resumes from the Task. A `--spec-file` left on the line appears in
  `ignoredOptions` and is **never opened** — so naming a path that has since gone away cannot refuse a resume the
  file has nothing to do with.
- An attempt made from a **`--spec-file`** is resumed by naming the same file again. Only when the Task no
  longer explains the stored digest is the file read, and then it is read to be *compared*: the same body
  resumes, a changed one is `preamble_mismatch` with no effect and a `recovery` naming both ways out.

A **new** attempt is a different question — there the file *is* the body, so an unreadable one is
`invalid_argument` before anything is created.

A worker pane inherits its environment from the backend, never from corral — corral cannot put environment
variables into a pane — so the preamble spells every command with this runtime's socket. This is the body it
delivers, verbatim:

```text
You are a corral worker. A coordinator session started this pane and supervises it through the
corral CLI. You talk to the coordinator only through the commands below — not through Slack,
not through GitHub, not through a local prompt.

Run: run_<12 hex>
Task: task_<12 hex>
Dispatch: ctx_<12 hex>
Terminal: t1.<handle>

=== CLI COMMANDS ===

```sh
  # Report the outcome (REQUIRED exactly once).
  #
  # RULE: --body is a 3-sentence executive summary (what you did, what you found, what is
  # left). Never send an empty body. If you produced a long artifact, pass --report-path so
  # the coordinator can find it without searching.
  #
  # RULE: send worker_done exactly once, with --outcome succeeded when the requested work is
  # done and --outcome failed when it is not. Never encode failure only in prose and never
  # exit silently. Both --task-id and --dispatch-id are required: a report that names a
  # superseded attempt is refused (stale_dispatch) and stores nothing.
  corral --socket <runtime socket> orchestration send \
    --type worker_done --subject "<short status>" \
    --body "<3-sentence summary: what you did, what you found, what is left>" \
    --task-id task_<12 hex> --dispatch-id ctx_<12 hex> --outcome succeeded \
    --files-modified "path/a,path/b" \
    --report-path "<optional: path to the full artifact>"

  # BEHAVIOR RULE: send a heartbeat every 5 minutes while actively working. The coordinator
  # uses it to tell "still thinking" from "hung". Skip heartbeats only while blocked inside
  # `ask` or `check --block` — those calls are themselves liveness signals.
  corral --socket <runtime socket> orchestration send \
    --type heartbeat --subject "alive" \
    --task-id task_<12 hex> --dispatch-id ctx_<12 hex> \
    --phase "<short: investigating|implementing|reviewing|waiting>"

  # Ask the coordinator a question and block until it answers.
  #
  # BEHAVIOR RULE (MUST NOT VIOLATE): NEVER use AskUserQuestion or any other local prompt.
  # It opens a dialog the coordinator cannot see and cannot answer, and your session hangs
  # forever. Every interactive question goes through `ask`.
  #
  # `ask` stores the question durably and then blocks. --timeout-ms is at most 600000. If it
  # times out you get state "pending" and a resumeCommand: run that instead of asking again,
  # or a duplicate question is created.
  corral --socket <runtime socket> orchestration ask \
    --question "<your question>" \
    --options "<optional,comma,separated>" \
    --task-id task_<12 hex> --dispatch-id ctx_<12 hex> --timeout-ms 600000

  # Escalate a blocker before completion, when the coordinator must act before you continue:
  corral --socket <runtime socket> orchestration send \
    --type escalation --subject "Blocked: <reason>" \
    --body "<details>" \
    --task-id task_<12 hex> --dispatch-id ctx_<12 hex>
```

=== AFTER YOU SEND worker_done ===

worker_done ends your turn for this Task. Stop, return to an idle prompt and take no further
action: do not start unrelated work, do not poll in a loop, and do not exit the shell. Your
pane stays available. If the coordinator has more for you it delivers a fresh preamble and
TASK block into this same pane under a new Dispatch; treat that as new supervised work and
ignore the settled ids.

A direct instruction from the user takes precedence over this idle rule.
```

followed by a blank line, `=== TASK ===`, and the Task spec (or `--spec-file`). The TASK body is capped at 49152
bytes so the whole submission fits in one `terminal prompt`; `worker.preambleSha256` records what was delivered.

### Who may report

`send --type worker_done|heartbeat|escalation` and `ask` are worker calls: they name `--task-id` and
`--dispatch-id`, and the runtime accepts them **only from the pane that Dispatch was bound to**. `--type status`
is the one type either side sends — naming an attempt makes it that worker's status and it is verified exactly
like the others, naming none makes it a note on the Run; one of the two ids without the other is refused rather
than half-understood. The CLI reads
`HERDR_PANE_ID` and `HERDR_SESSION` from the shell herdr starts inside a pane and sends them beside the flags;
the runtime compares both with the Dispatch target, because pane ids repeat across backend sessions. Then it
**looks at the pane**. Comparing a claim against the stored ids compares a claim against a memory, and both still
agree after the pane they name has been closed and its id handed to a new PTY — which is exactly when a report is
most misleading. The epoch and the pty generation are what make the comparison about the pane that exists now:
the same three-layer check LIFE-393 makes before it closes anything, asked here before anything is recorded. The
refusals, in the order they are asked:

| It happened | Code |
| --- | --- |
| Called from another pane, from outside a pane, or with a `--task-id` that is not that Dispatch's | `sender_mismatch` |
| Named a Dispatch that does not exist | `dispatch_not_found` |
| The pane is gone | `stale_dispatch` |
| The pane answers with a different pty or epoch, or corral cannot observe it at all | `sender_mismatch` |
| The attempt was stopped, abandoned or released | `capability_revoked` |
| The attempt ended some other way and this is not a `worker_done` | `stale_dispatch` |
| A `worker_done` naming a superseded attempt | `stale_dispatch` |
| A second `worker_done`, or one for a Task that is already settled | `illegal_transition` |

Every one of them stores **nothing**: no message, no record change, and the bytes of `state.json` do not move.
`worker_done` is included: a report corral cannot place is worse than no report, because it settles the Task, so
an unobservable pane refuses it rather than recording it. Whether a report can be accepted at all — the
transition it would make, and the mailbox's own capacity — is computed **before** the receipt is admitted, so a
refused report leaves the receipt directory byte for byte as it was and its `--request-id` unspent.

That look is taken **inside the document lane the command is about to write under**, and **once per command**:
the proof a call is admitted on is never older than the write it authorises, and a pane that dies while a
command waits for the lane cannot have its call admitted on the pane it used to be. `ask` follows the same rule
as `send` — it was the one path that observed before the lane, so a question could be stored for an attempt
corral could no longer reach.

`sessionVerified` in the answer says whether the session half of that comparison was made at all, and `ask`
reports it in both the `pending` and the `answered` envelope and in the stored receipt. An attempt
started where `CORRAL_SESSION` was unset recorded no session, so there is nothing to compare a caller's against
and the pane id stands alone — a weaker proof than the usual one, and the caller is told which of the two they
got rather than left to assume the stronger.

A claude worker moved to the background (`←`, `/bg`) cannot pass the pane comparison at all: the session goes on
inside Claude Code's account-wide daemon, whose `HERDR_*` belong to the pane that first started the daemon
(LIFE-796). So the CLI also sends `CLAUDE_CODE_SESSION_ID`, and when the pane comparison fails the runtime admits
the call if that id is the claude session corral minted for the Dispatch's pane, or one it continued in — the same
`continued-in` chain `terminal show` follows (`agent.sessionRecord.continuedIn`). The chain is read from the record
files of the minted id the Dispatch froze (the file is found by that id under `CLAUDE_CONFIG_DIR`'s `projects/`; not
exactly one file is no chain — rare, it takes a record copied into a second project folder by hand — and the call is
judged as before), with no backend round trip and without the pane. The lookup is one existence check per project
folder, so it grows with their number (about 2–3 ms for 500 folders) and is not cached. It is a second way through the
first row of the table only: the pane must still be observed live (a pane that is gone is `stale_dispatch` for the
background session too, a replaced pane `sender_mismatch`), and every later row answers as before. It is claude
only, and needs the minted id — a codex or grok attempt, an attempt with no minted session, an id outside the chain
or in another Dispatch's chain are `sender_mismatch`, and so is a background session after `/clear`, whose new id
no `continued-in` names. A pane parked by `←` before it held any conversation has no minted record at all; for it alone the chain starts with one registry hop (LIFE-797 — `parkedJobId` → the bg entry's `sessionId`, as for the delivery count). Without the pane, the files are found differently from the delivery count: the minted id must be in no project folder (a folder that cannot be looked into is no hop), and the job's session file must be in exactly one project folder, not necessarily the pane's — so the two differ both ways: a job file only in another project folder lets this side stand where the delivery hop (pane folder only) does not, and a minted id file only in another project folder lets the delivery hop stand where this side does not. Any link that is not exactly one is no chain, judged as before, and the chain then follows `continued-in` with its own 8-hop limit (at most 1 + 8). `proof` in the answer is `pane` or `session_chain`; an attempt admitted on the chain is
never `sessionVerified`. The session id is the caller's environment speaking, exactly like the pane id.

One gap is older than the chain: the pane every background session claims is whichever pane first started Claude
Code's daemon. If that pane happens to be another Dispatch's, a background session that names *that* Dispatch is
admitted on the pane proof — it has to state someone else's `--dispatch-id`, which is the confusion this check
narrows, not a boundary it holds.

This is proof against confusion, not authentication — anything that can already write to the 0600 runtime socket
could state any pane id. The trust boundary is that socket, which is also why coordinator-side commands carry no
proof at all.

Capability lifetime is not process lifetime. Settling, `worker-stop`, `worker-abandon` and `worker-release` each
record `capabilityRevokedAt`, and the **first** revocation is the one kept. A worker whose pane is still alive can
therefore be refused: the record says the attempt ended.

`worker_done` settles the Task and the attempt through the same `transition` table `task-update` uses, with
`settledBy: worker_done` — `succeeded` becomes `completed` and promotes dependents, `failed` becomes `failed`.
Do not follow it with `task-update`. Storing the report and settling the attempt is one value and therefore one
`rename(2)`, so the two can never disagree.

### Messages, Delivery and ACK

Messages live in the Run mailbox inside the same `state.json` the records use. Ids are `msg_<12 hex>` and
`delivery_<12 hex>`; `sequence` is monotone within a Run and is what FIFO means here. A Run holds at most 10000
messages, a body at most 65536 bytes and a subject at most 1024; reaching the ceiling is `message_capacity` —
decided before the receipt exists on **every** path that creates a message, a coordinator `status` and an `ask`
included, so a refused call leaves its `--request-id` unspent — and
corral never deletes a stored message to make room.

A Run has **at most one outstanding Delivery**. `check` hands over the oldest undelivered messages matching
`--types`, at most 50, and keeps handing back that same batch with `deliveryReplayed: true` until it is
acknowledged — a message that arrives meanwhile is never mixed in, because one Delivery id must never mean two
different sets. The batch is handed back whole to a `check` whose `--types` matches **at least one** of its
messages. A batch that holds **none** of the caller's `--types` does not wake it (CORR-21): when a matching
undelivered message exists, the batch is **retracted** — its record removed and its messages returned to
undelivered and unacknowledged, so the next `check` whose `--types` include them hands them out again — and the
matching messages open a new batch; otherwise `check` reports `count: 0` and `deliveryId: null`, writes nothing,
and `--block` keeps waiting. `--ack` accepts only the batch that is currently outstanding; an id already
acknowledged, one from an earlier batch, a retracted one, or one that never existed is `delivery_stale` and
changes nothing. `--peek` reports what the next `check` with the same `--types` would hand over without creating
or retracting a batch — it never reports a `deliveryId`, even when what it shows is the outstanding batch — and
`inbox` lists the mailbox without consuming anything. While a batch is being handled, do not run `check` on the
same Run with different `--types`: if the batch matches none of them and a matching undelivered message exists,
the batch is retracted, an `--ack` of its old id is `delivery_stale`, and its messages come again in a new batch.
`deliveryReplayed` describes the batch; the `replayed` field beside it describes the `--request-id`. With
`--block`, the acknowledgement is applied **once, before the wait begins** — an ACK is an effect, and re-applying
it on every poll made the second poll refuse the batch the first had just closed, turning a wait into an error.

`ask` stores the question **before** it waits, so a timeout, a cancelled client or a runtime restart all leave it
answerable. A deadline is a normal answer — `state: pending` with the `messageId` and a `resumeCommand` — and
`--resume` keeps waiting for that same question rather than asking a second one; a question that already has an
answer returns it at once. `reply` answers once: a second one is `already_answered`, a target that is not a
question is `not_a_question`, and an id no message carries is `message_not_found` — all three effect-free. A reply is addressed to the asker and is never part of a `check`
batch.

### Waiting, and the lane

`check --block` and `ask` are the only two commands that block on another party, and the only two allowed
`--timeout-ms` up to **600000** — ten minutes, which is what a Claude Code Bash call can actually spend.
Everything else keeps the 120000 ceiling. Both drop the orchestration lane while they wait and take it again only
for the length of one write, so a coordinator blocked in `check --block` never blocks the `worker_done` it is
waiting for. That is also why the lane lives in the module rather than in the runtime's command lane: a
runtime-wide lane cannot be released across a wait. `worker-start` drops it too, around `terminal create` and
`terminal prompt`, and re-decides its plan when it comes back.

Two durability limits are worth stating. A child `terminal create`, `terminal prompt` or `terminal close` issued
by an orchestration command does not take the terminal module's own lane, so a `terminal` command run
concurrently by hand can interleave with one; each individual call is still atomic and receipted. And a
`check --block` that is interrupted leaves its `--request-id` in the pending state `request-show` reports — mint
a new one rather than retrying that one.

### Recovery

`worker-release` needs the attempt to have **ended**; an open one is `dispatch_active` and `worker-stop` is the
command that cancels it. The mirror of that is `worker-stop` on an attempt that has already ended: `dispatch_not_active`,
with `worker-release` as the recovery. The decision and the close happen inside one lane hold, with a fresh observation taken
immediately before the close, so the pane that is closed is the pane that was judged.

| Attempt | Code sees | Result |
| --- | --- | --- |
| open | — | `dispatch_active`, nothing happens |
| ended, owned, same generation | `live` | `released`, `processAction: closed` |
| ended, owned, pane gone | `pane_gone` | `retained (pane_gone)` |
| ended, owned, PTY or epoch moved | `pty_replaced` / `epoch_changed` | `retained (identity_unproven)` |
| ended, owned, backend silent | unobserved | `retained (observation_failed)` |
| ended, borrowed | anything | `retained (borrowed)` |
| ended, retain declared | anything | `retained (that reason)`, and the retain is cleared |
| already released | — | the stored release, written again nowhere |
| close accepted, removal unobserved | — | `release.state: unknown`; recover with `worker-show`, never a second close |

Ownership moves. `worker-start --terminal` on a pane a settled attempt owns transfers it: that attempt becomes
`borrowed` and names the new one in `ownershipTransferredTo`, so releasing the old attempt no longer closes a
pane the new worker is using. A **retained** attempt still owns its pane and hands it over the same way — only a
`released` release ends ownership, and a retain is precisely the case where the attempt is over and the pane is
still there. A pane no attempt owns — one a person started with `terminal create --agent` — is `borrowed` from
the start and corral never closes it.

Whether a pane is busy is a different question from who may close it, and the two are asked separately. Any
Both questions are asked again **inside the write itself**, on the document that write is made on, so two
`worker-start` calls racing for one pane leave one attempt and one owner rather than two — the losing call
reports `state: failed` at stage `dispatch` with `stages.dispatch.error: dispatch_active` and creates nothing.
(That refusal is past the receipt, unlike the others: a race is not something preflight can foresee.)

Any **open** attempt bound to that pane refuses the re-use with `dispatch_active`, borrowed attempts included:
hanging that refusal off ownership answered "nobody is here" for every borrowed pane, which let a second Task be
started on top of a running one.

`worker-retain --reason user_requested|user_takeover` is intent only; no process is touched. corral does not
detect a takeover on its own, because it has no GUI to detect one from. `worker-stop` demands the strongest
proof there is — the attempt is open, this attempt owns the pane, and the pane observed right now is the same
generation — and does nothing at all otherwise (`identity_unproven`): a stop that might have closed the wrong pane
is worse than a stop that refused. `worker-abandon` takes no process action whatsoever, settles the attempt
`failed (abandoned)`, revokes the capability and records the resource as `retained (abandoned)`.

`unknown` is still reconcile's alone: `worker-stop` and `worker-abandon` settle `failed`, because both are
outcomes corral observed and intended.

`worker-show` observes the pane whether or not the attempt has ended. `observation.live` is what the pane says
right now and `observation.record` carries the reconcile reason and time the document already held; the two are
different facts and neither stands in for the other. Whether a settled attempt's pane survived it is the
difference between a transcript still open in front of you and nothing left to read, so answering `live: null`
because the attempt was over reported the record's own age as if it were an observation. The look is read-only:
`worker-show` reconciles nothing, settles nothing, and reports the Task the document already held.

`worker-list --status` filters on the **Dispatch** status and takes only a Dispatch word — `dispatched`,
`completed`, `failed`, `unknown`. The Task words `ready` and `blocked` are refused here rather than accepted into
a filter no row could ever match.

## Local work items

Twenty-seven `work` commands read and change the local work source (the spaces and items the app keeps on this Mac). They are for people and agents; the app's own internal call is not exposed. Examples below use `corral` (the installed shim; from a checkout use `node cli/corral.mjs`).

- `work spaces [--archived exclude|only|all]` · `work statuses --space KEY` · `work list --space KEY [--kind KEY] [--parent KEY|ID | --root KEY|ID] [--category todo|in_progress|done] [--placement board|backlog] [--query TEXT] [--archived exclude|only|all] [--cursor VALUE]`
- `work get <KEY|ID>` · `work comments <KEY|ID>` · `work links <KEY|ID>` · `work history <KEY|ID>`
- `work create --space KEY --title VALUE [--kind KEY] [--body VALUE | --stdin] [--status KEY | --category todo|in_progress|done] [--priority highest|high|medium|low|lowest] [--parent KEY|ID] [--backlog] [--write-id VALUE]`
- `work update <KEY|ID> [--title VALUE] [--body VALUE | --stdin] [--priority VALUE|none] [--due ISO-UTC|none] [--if-version VALUE] [--write-id VALUE]`
- `work status <KEY|ID> (--to KEY | --to-label LABEL | --to-category CATEGORY) [--resolution completed|cancelled] [--if-version VALUE] [--write-id VALUE]`
- `work parent <KEY|ID> --to KEY|ID|none [--if-version VALUE] [--write-id VALUE]` · `work kind <KEY|ID> --to KIND [--if-version VALUE] [--write-id VALUE]` · `work placement <KEY|ID> --to board|backlog [--if-version VALUE] [--write-id VALUE]`
- `work relate <KEY|ID> --relation is_blocked_by|blocks|duplicates|is_duplicated_by|relates_to --other KEY|ID [--write-id VALUE]` · `work unrelate <KEY|ID> --relation-id ID [--write-id VALUE]`
- `work link-add <KEY|ID> (--worktree PATH | --branch NAME | --pr URL | --session ID) [--repo-root PATH] [--state open|merged|closed] [--agent NAME] [--machine NAME] [--repo NAME]`
- `work link-remove <KEY|ID> (--worktree PATH | --branch NAME | --pr URL | --session ID) [--repo-root PATH] [--state open|merged|closed] [--agent NAME] [--machine NAME]`
- `work comment <KEY|ID> (--body VALUE | --stdin)` · `work comment-update <KEY|ID> --comment ID (--body VALUE | --stdin)` · `work comment-delete <KEY|ID> --comment ID`
- `work archive <KEY|ID> [--write-id VALUE]` · `work unarchive <KEY|ID> [--write-id VALUE]` · `work delete <KEY|ID> --confirm KEY [--write-id VALUE]`
- `work space-update --space KEY [--name VALUE] [--description VALUE|none]` · `work space-archive --space KEY` · `work space-unarchive --space KEY` · `work space-delete --space KEY --confirm PREFIX [--write-id VALUE]`

An item is named by its key (`DEMO-1`; the prefix is case-insensitive) or by its id. A space is named by the `key` that `work spaces` prints — today that is the space id; a source whose spaces carry a prefix field (`keyPrefix`) also accepts the space prefix. `--kind` defaults to `task`; a child needs a parent whose kind allows it (`epic` takes `task`, `bug` and `checkpoint`; `checkpoint` takes `task` and `bug`; `bug` takes `task`; `task` takes none). `work kind` changes the kind and keeps the key, parent, children, comments and links; the parent must take the new kind and every child (archived ones count) must be taken by it, otherwise it is refused with the child keys and nothing moves — detach or move first. The same kind again changes nothing (the version stays); the answer carries `changed` (`false` then). `work list` returns 100 items a page; pass `nextCursor` back as `--cursor`. Output is the corral work contract (`--json` wraps it as `result` in one JSON document); the one exception is `work links`, described below. With `SPACE` set to a key from `corral work spaces`:

<!-- doc-run: work-ok -->
```sh
corral work spaces
corral work statuses --space "$SPACE"
corral work create --space "$SPACE" --kind epic --title "Write the release notes"
corral work create --space "$SPACE" --title "Collect changes" --parent DEMO-1 --priority high
corral work list --space "$SPACE"
corral work get DEMO-2
corral work update DEMO-2 --title "Collect merged changes" --if-version 1
echo "Grouped by area." | corral work update DEMO-2 --stdin
corral work status DEMO-2 --to done
corral work comment DEMO-2 --body "Done for this release"
corral work comments DEMO-2 --json
```

`work status` applies any move, backward and same-status included (there is no forward-only guard); `--resolution` is only for a move to a done status and is refused otherwise. `work create` cannot start an item in a done status. A comment that is empty or only whitespace is refused. `work comment-update` replaces only the text of a comment (id, author and `createdAt` stay) and `work comment-delete` removes it for good — there is no trash; `--comment` is `comments[].id` from `work comments` on that item, and a comment of another item or one already deleted is refused (`work_rejected`). Neither leaves a history row.

**Filters.** `work list` filters combine with AND and page the filtered result the same way (pass `nextCursor` back with the same filters). `--parent` is the direct children, `--root` every descendant at any depth without the root itself (not both); `--category` is the status category; `--placement` is board or backlog; `--query` matches the title, the body and the key, ignoring case. Without a filter the list is exactly the unfiltered list above.

**Parent and board.** `work parent --to none` detaches; the parent must be in the same space, must allow the item's kind and cannot be the item or one of its descendants. `work placement` moves between the board and the backlog. Moving to where the item already is changes nothing (the version stays).

**Links between items.** `work relate A --relation blocks --other B` reads "A blocks B"; B shows the paired relation (`is_blocked_by`), and both items get a history row. The same link again, or its mirror (`B is_blocked_by A`), is refused. `work unrelate` takes the item and `relations[].id` from `work get`; the link goes away on both items.

**Work links** (worktrees, branches, pull requests, agent sessions — not links between items). The same link is kind + main value (path, name, url or session id) + machine: adding it again keeps one row and updates `--repo` and the extra values, and `work link-remove` removes by value (a link that is not there is not an error; the same path on another machine stays). Without `--machine` the app's name for this Mac is used — the one the app records when it starts and uses for its own worktree links — so a link added here and the app's own link are one row. When that name is missing (a headless `corral serve` on data the app never opened) the command is refused with `invalid_argument`: pass `--machine`. `work link-remove` ignores the extra values (`--repo-root`, `--state`, `--agent`) without checking them. Work links do not change the item version and leave no history row. `work links` prints `{ op: "listWorkLinks", workLinks }` — the `workLinks` of `work get` on their own (not a work contract operation).

**Archive and delete.** `work archive` takes an item out of every default read — `work list` (filters included), the board and backlog, `listChildren` and the space's open count — and `work get` still returns it with `archived: true`; `work unarchive` puts it back where it was (same status, placement and order). Both leave an `archive` history row. A child of an archived parent stays in the default reads. `--archived only` lists only archived items (`all` lists both); the default is `exclude`. `work space-archive` hides a space the same way (`work spaces --archived only|all` shows it; no item can be created in it until `work space-unarchive`). `work space-update` changes the name and the description (`--description none` clears it); the prefix never changes.

**Deleting cannot be undone — there is no trash.** `work delete` removes the item with its comments, history, work links and the links to other items (the other item gets a `relation` history row); `--confirm` must repeat the item's key (case-insensitive), and an item with children (archived ones count) is refused with the number of children. `work space-delete` removes the space with all its items, archived ones included; `--confirm` must repeat the space prefix. A wrong or missing `--confirm` is refused and nothing changes. Item numbers are not reused inside a space; a space created again with the same prefix starts at 1. Archive first when you may want the item back.

**History.** `work history` lists one row per changed field (status, title, body, priority, dueAt, placement, parent, relation, child, archive, kind), oldest first, with no pages. Creating an item, comments and work links leave no row. `--write-id VALUE` (letters, digits, `_` and `-`, 1–64) on a write is stored as `writeId` on every history row that write leaves — both items for a link — so an agent can find its own changes.

<!-- doc-run: work-links-ok -->
```sh
corral work create --space "$SPACE" --title "Check the links" --write-id notes-3
corral work relate DEMO-3 --relation is_blocked_by --other DEMO-2 --write-id notes-relate
corral work parent DEMO-3 --to DEMO-1
corral work placement DEMO-3 --to backlog
corral work link-add DEMO-3 --branch feature/release-notes --machine "Example Mac" --repo notes
corral work links DEMO-3
corral work link-remove DEMO-3 --branch feature/release-notes --machine "Example Mac"
corral work history DEMO-3 --json
corral work list --space "$SPACE" --root DEMO-1 --category todo
corral work list --space "$SPACE" --query "the links" --json
corral work parent DEMO-3 --to none
```

Failures exit 1 and change nothing: `not_found` for a key, id or space that does not exist (also a missing `--parent`, `--root` or `--other`); `work_conflict` when `--if-version` is stale (`resources.current` carries the item as it is now); `work_rejected` or `work_invalid_request` when the work contract refuses the input (an unknown status key, an empty title, a link that already exists, a parent that would make a cycle); `invalid_argument` for an unknown or missing flag or a value of the wrong shape (`--parent` with `--root`, a `--write-id` outside its shape, a pull request url that is not http or https), before connecting, and for a work link without `--machine` when the app has no saved name for this Mac.

<!-- doc-run: work-fail -->
```sh
corral work get DEMO-404
corral work update DEMO-2 --title "Late edit" --if-version 1
corral work status DEMO-2 --to shipped
```

<!-- doc-run: work-links-fail -->
```sh
corral work relate DEMO-3 --relation is_blocked_by --other DEMO-2
corral work list --space "$SPACE" --parent DEMO-1 --root DEMO-1
corral work link-add DEMO-3 --pr ftp://example.com/1 --machine "Example Mac"
corral work update DEMO-3 --title "Late edit" --write-id "not valid"
corral work parent DEMO-1 --to DEMO-2
```

**When the app is not running** every `work` command is refused with `runtime_unavailable` and exit 1, and the message says to start the app with `corral open` or a headless runtime with `corral serve`. Nothing is started automatically and the CLI never opens the database file itself — the running app (or `serve`) is the only writer.

**Retries.** Writes are not idempotent. After a timeout or an error whose `_meta.outcome` is `unknown` (the request reached the runtime but no answer came back) do not send the write again; check with `corral work get` or `corral work list` first. A write that comes back `not_started` had no effect.

An item made or changed here shows in the app the next time its work page is opened (or after "다시 시도"); an open board does not redraw by itself.

## MCP server

`corral mcp` serves the same local work items to an MCP client over stdio: JSON-RPC lines on stdin, only JSON-RPC lines on stdout, and a one-line diagnostic per message on stderr (method and protocol version only — never request or result bodies). It exits when stdin closes. It speaks both MCP eras: 2026-07-28 (`server/discover`, protocol version in each request's `_meta`) and the `initialize` handshake (2025-11-25, 2025-06-18; `ping` is answered there).

corral does not edit any client configuration — register it yourself. With Claude Code:

```sh
claude mcp add corral -- corral mcp
```

or for one session, a `--mcp-config` file:

<!-- doc-extract: mcp-config -->
```json
{ "mcpServers": { "corral": { "command": "corral", "args": ["mcp"] } } }
```

Tools (inputs follow the life-assistant `issue_*` tools of the same name; results are the corral work contract JSON, as text content and `structuredContent`):

| Tool | Input |
| --- | --- |
| `space_list` | `archived` (`exclude` · `only` · `all`) |
| `status_list` | `spaceKey` |
| `issue_list` | `spaceKey`, `cursor`, `kind`, `parentId` or `rootId`, `categoryKey`, `onBoard`, `q`, `archived` (`exclude` · `only` · `all`) |
| `issue_get` | `id` |
| `issue_by_key` | `key` (`DEMO-1`) |
| `issue_create` | `spaceKey`, `title`, `kind`, `description`, `priority`, `parentId`, `onBoard`, `categoryKey` or `statusKey`, `clientWriteId` |
| `issue_update` | `id`, then one of: `title`, `description`, `priority`, `dueAt` · `parentId` · `onBoard` · `kind`; `ifVersion`, `clientWriteId` |
| `issue_transition` | `id` or `key`, `toStatusLabel` or `toCategoryKey`, `resolution`, `ifVersion`, `clientWriteId` |
| `issue_comment_add` | `issueId`, `body` |
| `issue_comment_list` | `issueId` |
| `issue_comment_update` | `issueId`, `id`, `body` |
| `issue_comment_delete` | `issueId`, `id` |
| `issue_link_create` | `id` or `key`, `relation`, `otherKey`, `clientWriteId` |
| `issue_link_delete` | `linkId`, `id` or `key`, `clientWriteId` |
| `issue_work_link_add` | `issueId`, `link`, `machine`, `repo` |
| `issue_work_link_remove` | `issueId`, `link`, `machine` |
| `issue_work_link_list` | `issueId` |
| `issue_history_list` | `issueId` |
| `issue_archive` | `id`, `clientWriteId` |
| `issue_unarchive` | `id`, `clientWriteId` |
| `issue_delete` | `id`, `confirmKey`, `clientWriteId` |
| `space_update` | `spaceKey`, `name`, `description` |
| `space_archive` | `spaceKey` |
| `space_unarchive` | `spaceKey` |
| `space_delete` | `spaceKey`, `confirmPrefix`, `clientWriteId` |

An argument the tool does not take (for example life-assistant's `goalId` or `limit`) is refused, not ignored — inside `link` too (`link` is an object: `worktree {path, repoRoot}`, `branch {name, repoRoot}`, `pull_request {url, state}`, `agent_session {sessionId, agent}`). Where the local source differs from life-assistant, the tool says so instead of guessing:

- Items are named by `id` or `key` (`DEMO-1`) where life-assistant takes an integer `seq`/`otherSeq`: `issue_link_create` takes `otherKey`, and `issue_link_delete` needs the item (`id` or `key`) as well as `linkId`.
- `issue_update` changes one group per call — the fields (`title`, `description`, `priority`, `dueAt`), or `parentId`, or `onBoard`, or `kind` (a kind key from `status_list`; the same rules as `work kind`). Changing kind and parent together is two calls (life-assistant takes both at once). Mixing groups is refused before anything is saved (the local source saves each group as its own write, so a mixed call could otherwise half-apply). `parentId: null` detaches; the string `"none"` (the CLI's `--to none`) is refused.
- `issue_list` needs `spaceKey`; `kind` (here and in `issue_create`) is a kind key of the space from `status_list` (`epic`, `checkpoint`, `task`, `bug` by default — not life-assistant's `project`), and an unknown key gives an empty list; `q` matches the title, the body and the key, ignoring case; `parentId` and `rootId` take an id or a key. `archived` is `exclude` (the default), `only` or `all` — the same values as life-assistant; `goalId`, `updatedSince`, `dueBefore`, `orderBy`, `limit` and `paginate` are not taken; pages are always 100 with `nextCursor`.
- `issue_archive`/`issue_unarchive` and the space tools behave like the CLI commands above. `issue_delete` and `space_delete` cannot be undone (there is no trash): `confirmKey` must repeat the item's key and `confirmPrefix` the space prefix, or the call is refused and nothing changes; an item with children is refused. `space_update` changes `name` and `description` only (`description: null` clears it; the string `"none"` is refused; a prefix argument is refused).
- `issue_work_link_add`/`_remove`: an omitted `machine` means the app's name for this Mac (recorded when the app starts; the call is refused when it is missing, e.g. with only `corral serve`), not "no machine"; `machine: null` is refused. `_remove` ignores the extra values of `link` (a string or null is not checked further), but an unknown field or a wrong type is still refused. `issue_work_link_list` answers `{ op: "listWorkLinks", workLinks }` (rows as in `issue_get`), not life-assistant's array — `listWorkLinks` is a name for this answer, not a work contract operation.
- `issue_history_list` is oldest first and has no pages (`cursor`, `limit` are refused); the answer is `{ op: "listHistory", entries }` and each entry is `{ id, at, author, field, from, to, writeId }` (no `origin`; `author` is null). `from`/`to` use keys and contract names: a relation reads `is_blocked_by DEMO-2` (life-assistant: `is blocked by LIFE-71`); the moved item's `parent` row reads the key only, `DEMO-1` (life-assistant: `LIFE-1 title`); the `child` row left on the parent when an item is created under it reads `DEMO-2 Child title` (the same shape as life-assistant); a later parent change leaves only the moved item's `parent` row — the old and new parents get no `child` row (life-assistant adds both); a placement reads `board`/`backlog` (life-assistant: `보드`/`백로그`); a kind row reads the kind labels of the space, `작업` → `체크포인트`.
- `issue_comment_update`/`issue_comment_delete` also need `issueId` (life-assistant takes the comment `id` alone): the local source finds the comment within that item and refuses a comment of another item (`work_rejected`). `issue_comment_delete` cannot be undone (there is no trash), and neither leaves a history row.
- `issue_link_delete` answers `{ op: "removeRelation", relationId }` (life-assistant: `{ deleted: true, linkId }`).
- A given `machine` (and `--machine`) is trimmed first and must then be 1–100 characters with no control characters (line breaks, tabs) — the same check as life-assistant, and the same length the app keeps for its own name for this Mac.
- `clientWriteId` has the life-assistant shape (`^[A-Za-z0-9_-]{1,64}$`) and comes back as `writeId` on the history rows of that write.

Same-named inputs can still behave differently from life-assistant: `issue_transition` applies any move, backward and same-status included (there is no `forwardOnly`), and `resolution` is accepted only for a done target; `issue_create` with `categoryKey: "done"` is refused (a local item cannot start done); `issue_comment_add` refuses a body that is only whitespace. Failures of a call — a missing key, a stale `ifVersion`, the contract refusing input, an argument that does not fit the tool — come back as a tool result with `isError: true` whose text is `{ code, message, outcome }`, the same codes as the CLI. An unknown tool or a `tools/call` without an `arguments` object is a JSON-RPC error.

**When the app is not running** the server still starts; every tool call answers `isError: true` with `runtime_unavailable` and the `corral open` / `corral serve` hint. Each call connects anew, so starting the app makes the next call work without restarting the client. **Retries** follow the CLI rule: after `outcome: "unknown"` look the item up with `issue_by_key` or `issue_list` (or the writes of a `clientWriteId` with `issue_history_list`) before creating or changing it again. `notifications/cancelled` stops that call and its answer is never sent, but cancelling cannot undo a write that already reached the runtime — treat a cancelled write as `unknown` and look it up the same way before resending.

To see it answer by hand:

<!-- doc-run: mcp-ok -->
```sh
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}' '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"issue_by_key","arguments":{"key":"DEMO-1"},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}' | corral mcp
```

## Profiles and targets

`CORRAL_USER_DATA` selects an isolated profile; default is the desktop userData directory. `CORRAL_RUNTIME_SOCKET` or `--socket /absolute/private/path/rpc.sock` selects its socket. An explicit socket overrides the environment. Socket and parent must belong to the current user and have private permissions (socket 0600, parent 0700). Paths must fit 100 UTF-8 bytes. `CORRAL_CLI_SOCKET` is not a legacy fallback.

`status`, `open` and `diagnostics memory` accept `--instance <runtimeId>` from status. This identifies the persistent profile; status also returns a per-process `instanceId` and PID which change on restart. Wrong identities fail before effects; `open --instance` does not create a missing runtime. `--timeout-ms 1..120000` bounds client waiting (default 10 seconds; open 20 seconds). SIGINT/SIGTERM cancel waiting; a lost response returns `outcome_unknown`. Cancellation or timeout cannot undo an already accepted desktop launch. The client never automatically retries a mutation.

`serve` owns the foreground local RPC runtime and exits cleanly on SIGINT/SIGTERM. `open` focuses an existing desktop, starts one when stopped, or asks serve to release ownership and starts the desktop on the same profile. `runtime.state=ready` means the RPC runtime is ready; `ui.available` distinguishes a desktop window. It does not imply a backend is connected. Desktop backend connection remains visible through the GUI's existing link state.

## Backend and measurement scope

This slice does not install, patch, start or stop herdr. Existing desktop session discovery remains supported. To preserve a specific externally started backend through headless-to-desktop handoff, set **both** `CORRAL_BACKEND_SOCKET` and `CORRAL_SESSION` when starting serve. Their binding is saved in the profile and restored by desktop; conflicting later values fail. The backend process and its PTYs remain independently owned. A new profile is needed to bind a different backend; there is no implicit migration or session deletion.

`diagnostics memory` runs `ps` in the selected runtime and reports RSS bytes, CPU percent, main/renderer/other process totals and collection time. Scope covers the runtime, descendants and Electron's process-role PIDs. Independent backend and terminal processes are explicitly excluded; no worktree attribution is claimed. Host memory uses OS free memory (not reclaimable-memory estimation). Missing runtime, failed `ps`, or a missing runtime PID returns an error rather than zero. CPU is the `ps` sample, not a new interval measurement.

## Reproduce isolated verification

Run with Node 22 on PATH (from `app/`):

```
TMPDIR=/tmp npx vitest run
```

The LIFE-391 acceptance harnesses (`cli-verify.mjs`, `gui-verify.mjs` — installed herdr 0.9.0, isolated XDG configuration and named backend, actual Electron input, screenshots and trusted Chromium IME events) were removed from this repository in LIFE-717; they were one-off gate scripts and are kept with that task's private work records.

## Repository and worktree behavior

`project setup-clone --destination` takes a parent directory, which may already exist. The clone goes into a child named from the local path or HTTPS URL basename with `.git` removed. Only that final child is checked for collisions and reported in failure resources. SSH and credential-bearing URLs are unsupported. URL-derived names containing path separators, NUL, or `.`/`..` are rejected before cloning.

`worktree` JSON exposes branches as `refs/heads/<name>`. Selectors accept both `branch:<name>` and `branch:refs/heads/<name>`, as well as their bare forms. Display names and `preservedBranch.branchName` keep the short name.

Removal runs `git worktree remove` with at most one `--force`. A locked worktree therefore remains protected even with `--force`: Git rejects it and the path, branch and metadata remain. The CLI does not unlock it or silently pass a second force. For a branch created by this CLI, removal then attempts `git branch -d`; this uses that branch's upstream as the merge target, or the repository's current HEAD when no upstream exists. It does **not** enforce a fixed `main` merge target. A branch can consequently be deleted when its upstream contains the commit but main does not, or retained when HEAD contains the commit but its upstream does not. Failed `-d` and branches predating CLI creation are preserved and reported. No `-D` fallback is used.

Worktree creation may fail after Git has created a branch but before checkout, or after checkout during metadata/activation. Errors report the newly observed surviving branch/path in `resources`; the CLI does not automatically delete those resources. Inspect them before retrying. Existing branch/path collisions fail before creation and are not reported as newly created resources.

### Worktree setup command

A repo may have one registered setup command — for example `npm ci --prefix app && npm ci --prefix mobile`. Register or clear it with `corral repo set-setup-command --repo <selector> --command <text>|null`; `repo show` and `repo list` report it as `setupCommand` (`null` when none, including records written before this field existed). The command is one non-blank line without NUL or line breaks, at most 4096 bytes. It lives only in this machine's `repos.json`: nothing inside a repository (`orca.yaml`, `conductor.json`, `.corral/` or any other file) is read or run, and a newly added repo has no command, so creating a worktree in it runs nothing. A value edited by hand in `repos.json` is checked by the same rule before it runs; an invalid one is refused with `setup_command_invalid` and never run.

`worktree create` runs it by `--setup`: `inherit` (default) runs it when registered, `skip` never runs it, `run` requires it and is refused with `setup_not_configured` before Git runs. `corral worktree setup --worktree <selector>` runs it in an existing worktree of a registered repo, including one made with plain `git worktree add`. Worktrees created from the GUI's create-worktree dialog and worktrees noticed by the folder watcher do not run it; use `worktree setup` for those.

The command runs as `/bin/sh -c <command>` in its own process group, after `git worktree add` and before activation and any terminal stage, and the request waits for it. The working directory is the worktree; `CORRAL_WORKTREE_PATH` is the worktree and `CORRAL_ROOT_PATH` the repo's main checkout. `PATH` comes from the user's login shell (`$SHELL -ilc`), so an app started from Finder still finds `npm`. The probe gets at most a third of the budget and 5 seconds; if it fails or runs out, the command still starts with the runtime's own `PATH` and the receipt says `pathSource: process`. stdout and stderr go to one log file under `<userData>/logs/worktree-setup/`, never into the worktree. `setupReceipt` reports `policy`, `status` (`completed`, `failed`, `timed_out` or `skipped` with `reason`), `error` (`setup_failed`, `setup_timed_out` or `null`), `detail`, `exitCode`, `signal`, `durationMs` and `logPath`.

It runs inside the request budget (`--timeout-ms`, default 10000 ms; `worktree create` and `worktree setup` set no ceiling of their own beyond the transport's 1..43200000 ms; about one second is kept back to report the result). When the budget runs out the whole process group is killed and the result is `timed_out`. The default is too short for installs: pass `--timeout-ms 120000` for `npm ci` and the like. A cancelled request or a closing runtime kills the group at once. Processes that leave the group (`setsid`) and background children still running after the command exits normally are not killed. A failed or timed-out setup is never undone or retried: the worktree and branch stay. Without `--agent`, `worktree create` and `worktree setup` fail with `setup_failed` or `setup_timed_out` and `resources` `path`, `branch`, `logPath` and `setupReceipt`. With `--agent` the request still succeeds (exit 0, `outcome: completed`); `stages.setup` is the authoritative answer — `failed` with `error` and `logPath` — and the terminal, agent and prompt stages still run. With `--request-id` (on `worktree create` with or without `--agent`, and on `worktree setup`) the result, including a setup failure, is recorded: the same id returns it again and never runs the command a second time, even after the worktree was removed. A refusal before Git or the command ran (`already_exists`, an invalid name or ref, a selector, `setup_not_configured`, `setup_command_invalid`) is `outcome: not_started` and does not spend the id: fix the cause and the same id runs on the same runtime. After a runtime restart an id older than the runtime answers `outcome_unknown` whatever its receipt says; use a new id. A setup cut short by cancellation (`request_cancelled`, including a closing runtime) is not recorded as a result; the same id then answers `outcome_unknown`.

While the command runs, other workspace mutations (create, set, rm, repo changes) wait behind it; workspace reads (`repo list`/`show`, `worktree list`/`show`/`current`/`ps`) do not. A setup command that itself calls a corral workspace mutation on the same profile therefore waits until the budget runs out. `repo set-setup-command` takes no `--timeout-ms`, so issued while a long setup runs it waits only the default 10 seconds and may give up before its turn. `--run-hooks` (archive hooks) is not supported on `worktree create` or `worktree rm`.

## Registry persistence and recovery

GUI and CLI read and update one `repos.json` containing repos, independent setups and path-keyed worktree metadata. Git remains the source of worktree existence. Existing v1 string arrays have stable canonical IDs and migrate on a successful write. The earlier candidate's `worktree-metadata.json`, if present and valid, is read only as migration input when the registry lacks metadata, then removed after the unified registry is committed. Stop older app versions before upgrading; simultaneous writers must use the same registry protocol. Ordinary 0755 userData is supported without chmod; runtime sockets still require their separate 0700 directory.

Each write re-reads the file under a lock and atomically renames the new JSON into place. The lock is a nonempty directory published by an atomic rename, containing a unique PID/UUID owner file. Competing writers wait at most 1.5 seconds and then fail with a retryable `Registry busy` message. No write is retried automatically. Only an owner proven dead by `kill(pid, 0)` returning ESRCH is reclaimed. A live owner, permission-denied liveness probe, or reused PID is never stolen; stop the relevant owner before retrying in those cases. Reclaim removes only the observed owner's unique file, so a late reclaimer cannot remove a new owner's nonempty lock directory.

A legacy empty lock file (which has no owner identity) or malformed lock is not safe to reclaim automatically. Stop every GUI/runtime process using that profile, inspect the exact `repos.json.lock` path reported by the error, remove that stale lock, then restart and retry. Abandoned uniquely named lock candidates/temp files after SIGKILL are harmless and may be removed while all profile owners are stopped. This protocol assumes a local filesystem and a shared PID namespace, not multi-host network storage. Parse/read errors fail explicitly and are never converted to empty successful state.

Unregistering a repo through setup-delete or the GUI removes its metadata and clears other worktrees' parent references to its IDs in the same transaction. It leaves Git and checkout files untouched. When legacy metadata needs ownership resolution, unregistering runs a Git query under the registry lock with a timeout of up to 5 seconds. A competing writer can therefore reach its existing 1.5-second wait limit and return `Registry busy`; retry after unregistering finishes.
