# Implementation Plan: Discord.js → Seyfert Rewrite (apps/worker)

## Overview
Full rewrite of `apps/worker` from `discord.js` v14 to `Seyfert`. All 13 modules ported with identical slash command names & behavior. Big-bang cutover with ~30 min downtime. Dashboard (`apps/web`) and API (`apps/api`) unchanged — they only read `bot.modules` from DB.

## Architecture Decisions

| Decision | Rationale |
|----------|-----------|
| **Seyfert version** | `seyfert@^0.14.x` (stable) — functional/declarative, middleware, full TS inference |
| **Command definition** | `declare()` + `run` handler per command — replaces `SlashCommandBuilder` + `execute` |
| **Client setup** | `SeyfertClient` with `intents` config — replaces `discord.js Client` |
| **Module system** | Keep `BotModule` concept but adapt to Seyfert's `Command` + `Event` registration |
| **Config loading** | Reuse existing `guildConfig` cache logic (DB → Zod parse) — unchanged |
| **Command registration** | Seyfert's built-in deployer (`client.commands.deploy()`) — replaces manual REST PUT per guild |
| **Middleware** | Use Seyfert middleware for rate-limit, permissions, module-enabled checks — replaces inline guards |
| **Prefix commands** | Custom handler (Seyfert doesn't have prefix built-in) — reuse existing `handlePrefix` logic |
| **Event hooks** | Map `onMessage`, `onInteraction`, `onMemberAdd`, etc. to Seyfert event handlers |
| **Deployment** | Single worker process, multi-bot via `BotRunner` pattern — same as current |

## Task List

### Phase 0: Foundation & Setup
- [ ] **Task 1:** Add Seyfert dependency, update `package.json`, install
- [ ] **Task 2:** Create Seyfert type shims & config (`seyfert.config.ts`, `types/seyfert.ts`)
- [ ] **Task 3:** Rewrite `types.ts` → Seyfert-compatible `CommandContext`, `ModuleCommand`, `BotModule`
- [ ] **Task 4:** Create base `SeyfertBotRunner` class (client lifecycle, config cache, Redis heartbeat)

### Phase 1: Core Infrastructure
- [ ] **Task 5:** Implement command registration & deploy (per-guild, same as current)
- [ ] **Task 6:** Implement middleware: rate-limit (3s), permission guard, module-enabled check
- [ ] **Task 7:** Implement event handlers: `GuildCreate`, `GuildDelete`, `InteractionCreate`, `MessageCreate`
- [ ] **Task 8:** Implement prefix command dispatch (custom, not built-in)
- [ ] **Task 9:** Implement module lifecycle hooks: `start`, `stop`, `onMemberAdd`, `onMemberRemove`, `onMemberUpdate`, `onMessageDelete`, `onMessageUpdate`, `onMessage`, `onInteraction`

### Checkpoint: Foundation
- [ ] Worker starts, connects to Discord, registers commands for test bot
- [ ] All middleware work (rate-limit, perms, module-enabled)
- [ ] Prefix commands dispatch correctly
- [ ] Event hooks fire

### Phase 2: Module Porting (13 modules)
**Order:** Simpler modules first → complex last. Each module: port commands + hooks + tests.

- [ ] **Task 10:** `utilities` module (meme, 8ball, userinfo, serverinfo)
- [ ] **Task 11:** `logging` module (config + event hooks only, no commands)
- [ ] **Task 12:** `welcome` module (config + member add/remove hooks)
- [ ] **Task 12b:** `ktp` module (ktp, ktpset — canvas fallback)
- [ ] **Task 13:** `moderation` module (kick, ban, timeout, clear)
- [ ] **Task 14:** `tickets` module (ticket commands + button/modal interactions)
- [ ] **Task 15:** `customcmd` module (custom command CRUD + prefix handler)
- [ ] **Task 16:** `leveling` module (onMessage XP, level-up, commands)
- [ ] **Task 17:** `economy` module (balance, daily, shop, transfer, onMessage rewards)
- [ ] **Task 18:** `quiz` module (trivia game, question bank, timers)
- [ ] **Task 19:** `quotes` module (quote, quotes, quote bank management)
- [ ] **Task 20:** `chatstreak` module (onMessage tracking, streak/leaderboard commands, Bot Geng Sulawesi gate)
- [ ] **Task 21:** `wizzy` module (complex: battles, teams, dungeons, fishing, etc.)

### Checkpoint: Modules 1-7 (Foundation)
- [ ] All modules load, commands register, basic slash commands work

### Checkpoint: Modules 8-13 (Complex)
- [ ] All modules load, commands register, interactions work
- [ ] Wizzy module fully functional (highest risk)

### Phase 3: Integration & Cutover
- [ ] **Task 22:** Update `index.ts` (worker entry) to use new `SeyfertBotRunner`
- [ ] **Task 23:** Update `modules/index.ts` to export Seyfert modules
- [ ] **Task 24:** Full integration test: start worker, verify all bots, all commands
- [ ] **Task 25:** Dashboard sync test: toggle modules → bot reload → commands appear/disappear
- [ ] **Task 26:** Production deploy: build `deploy/standalone/worker.js`, upload, restart worker

### Checkpoint: Complete
- [ ] All acceptance criteria met
- [ ] Ready for review

## Risks and Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| Wizzy module complexity (1400+ lines) | High | Port last; test incrementally; keep discord.js version as reference |
| Seyfert command deploy per-guild differs from discord.js | Medium | Test deploy logic early (Task 5); match current per-guild behavior exactly |
| Prefix command handling (custom) | Medium | Reuse existing `handlePrefix` logic; adapt to Seyfert context |
| Canvas dependency in ktp (optional) | Low | Keep try/catch fallback; test both paths |
| ChatStreak Bot Geng Sulawesi gate | Low | Port gate logic exactly; test with bot name check |
| Rate-limit Redis key format change | Low | Keep same key format (`rl:cmd:${botId}:${guildId}:${userId}:${cmd}`) |
| Config cache (60s TTL, quiz/quotes strip) | Medium | Reuse `guildConfig` logic verbatim; only adapt to Seyfert context |

## Open Questions
- None — all decisions made in interview.

---

**Scope:** `apps/worker/src/**` only. `apps/api`, `apps/web` unchanged.
**Downtime:** ~30 min for big-bang cutover (Task 26).
**Success:** Full parity — all 13 modules, all commands, dashboard toggles, manager feature, chat streak/leaderboard, quotes config, pause/resume, KTP.