# Task List: Discord.js → Seyfert Rewrite

## Phase 0: Foundation & Setup

### Task 1: Add Seyfert dependency, update `package.json`, install
**Description:** Add `seyfert` and types to `apps/worker/package.json`, run install.
**Acceptance criteria:**
- [ ] `seyfert@^0.14.x` in dependencies
- [ ] `@seyfert/types` (if separate) or types included
- [ ] `npm install` succeeds in `apps/worker`
- [ ] TypeScript compiles without errors on empty import

**Verification:**
- [ ] `cd apps/worker && npm install`
- [ ] `cd apps/worker && npx tsc --noEmit`

**Dependencies:** None
**Files likely touched:** `apps/worker/package.json`
**Estimated scope:** XS

---

### Task 2: Create Seyfert config & type shims (`seyfert.config.ts`, `types/seyfert.ts`)
**Description:** Create Seyfert configuration file and type extensions for custom context, module config, etc.
**Acceptance criteria:**
- [ ] `seyfert.config.ts` with: `intents`, `owners`, `defaultPrefix` (unused), `commands.path`
- [ ] `types/seyfert.ts` extends Seyfert `Context` with `botId`, `guildConfig`, `moduleConfig`
- [ ] Zod schemas for module configs imported from `@platform/core`

**Verification:**
- [ ] `npx tsc --noEmit` passes

**Dependencies:** Task 1
**Files likely touched:** `apps/worker/seyfert.config.ts`, `apps/worker/src/types/seyfert.ts`
**Estimated scope:** S

---

### Task 3: Rewrite `types.ts` → Seyfert-compatible `CommandContext`, `ModuleCommand`, `BotModule`
**Description:** Adapt type definitions to Seyfert's functional style while keeping module registry concept.
**Acceptance criteria:**
- [ ] `CommandContext` wraps Seyfert `Context` + `botId`, `guildConfig`, `reply()`, `showModal()`
- [ ] `ModuleCommand` → Seyfert `declare` schema + `run` handler type
- [ ] `BotModule` keeps: `name`, `commands[]`, lifecycle hooks (`start`, `stop`, `onMemberAdd`, etc.)
- [ ] `ModuleCtx` for event hooks
- [ ] All imports from `seyfert` not `discord.js`

**Verification:**
- [ ] `npx tsc --noEmit` passes
- [ ] Types match current `types.ts` surface area (no breaking changes for modules)

**Dependencies:** Task 2
**Files likely touched:** `apps/worker/src/modules/types.ts`
**Estimated scope:** S

---

### Task 4: Create base `SeyfertBotRunner` class (client lifecycle, config cache, Redis heartbeat)
**Description:** Port `BotRunner` constructor, `start()`, `stop()`, `startHeartbeat()`, `guildConfig()` cache logic to Seyfert.
**Acceptance criteria:**
- [ ] `SeyfertBotRunner` constructor takes `botId`
- [ ] `start()`: creates `SeyfertClient`, loads bot from DB, decrypts token, loads enabled modules
- [ ] `stop()`: destroys client, clears heartbeat, calls module `stop()` hooks
- [ ] `guildConfig(bot, moduleName, guildId)`: identical cache logic (60s TTL, quiz/quotes strip)
- [ ] Redis heartbeat every 30s: `BOT_STATUS_KEY(botId)` → `{ state: 'online', ts }`
- [ ] Module loading: filter `MODULES` by `bot.modules` from DB

**Verification:**
- [ ] Unit test: `guildConfig` returns parsed config, caches 60s
- [ ] Integration: runner starts, logs in, heartbeat appears in Redis

**Dependencies:** Task 3
**Files likely touched:** `apps/worker/src/runner.ts` (rewrite) or new `apps/worker/src/seyfert-runner.ts`
**Estimated scope:** M

---

## Phase 1: Core Infrastructure

### Task 5: Implement command registration & deploy (per-guild, same as current)
**Description:** Register all module commands with Seyfert and deploy per-guild on `GuildCreate` / ready.
**Acceptance criteria:**
- [ ] On `ready`: fetch all guilds, deploy commands to each guild (not global)
- [ ] On `GuildCreate`: deploy commands to new guild
- [ ] On `GuildDelete`: cleanup guild from DB
- [ ] Command list = `mods.flatMap(m => m.commands.map(c => c.declare()))`
- [ ] Deploy uses `client.commands.deploy(guildId, commands)` or equivalent
- [ ] Error handling: log to `recordError`, don't crash

**Verification:**
- [ ] Start bot → commands appear in Discord for each guild
- [ ] Join new guild → commands auto-deploy
- [ ] Leave guild → guild removed from `botGuilds` table

**Dependencies:** Task 4
**Files likely touched:** `apps/worker/src/seyfert-runner.ts` (event handlers)
**Estimated scope:** M

---

### Task 6: Implement middleware: rate-limit (3s), permission guard, module-enabled check
**Description:** Create Seyfert middleware chain replacing inline guards in `handleSlash`.
**Acceptance criteria:**
- [ ] **Rate-limit middleware:** 3s per user/guild/command, Redis key `rl:cmd:${botId}:${guildId}:${userId}:${cmd}`, returns ephemeral "Terlalu cepat"
- [ ] **Permission middleware:** checks `requiredPermission` + `moderatorRoleId` from config, returns ephemeral "Tidak punya izin"
- [ ] **Module-enabled middleware:** reads `guildConfig(module).enabled`, returns ephemeral "Modul dinonaktifkan"
- [ ] Middleware order: rate-limit → module-enabled → permission → command handler
- [ ] Applied per-command via Seyfert middleware system

**Verification:**
- [ ] Spam command → 3s cooldown enforced
- [ ] User without perms → blocked
- [ ] Module disabled in guild → blocked

**Dependencies:** Task 4
**Files likely touched:** `apps/worker/src/middleware/*.ts`, `apps/worker/src/seyfert-runner.ts`
**Estimated scope:** M

---

### Task 7: Implement event handlers: `GuildCreate`, `GuildDelete`, `InteractionCreate`, `MessageCreate`
**Description:** Wire Seyfert events to module hooks and command dispatch.
**Acceptance criteria:**
- [ ] `GuildCreate`: upsert `botGuilds`, deploy commands
- [ ] `GuildDelete`: delete from `botGuilds`
- [ ] `InteractionCreate` (slash): find module+command, run middleware, execute `cmd.run(ctx, args)`
- [ ] `InteractionCreate` (component/modal): dispatch to `mod.onInteraction(ctx, interaction)`
- [ ] `MessageCreate`: run `mod.onMessage(ctx, message)` for each enabled module, then prefix dispatch
- [ ] All errors caught → `recordError(botId, e)`

**Verification:**
- [ ] Slash command executes, logs to `commandLogs`
- [ ] Button/modal triggers `onInteraction`
- [ ] Message triggers `onMessage` (leveling/economy)
- [ ] Prefix command works

**Dependencies:** Task 5, Task 6
**Files likely touched:** `apps/worker/src/seyfert-runner.ts`
**Estimated scope:** M

---

### Task 8: Implement prefix command dispatch (custom, not built-in)
**Description:** Port `handlePrefix` logic — parse `bot.prefix`, find command, execute with `prefixContext`.
**Acceptance criteria:**
- [ ] Reads `bot.prefix` from DB
- [ ] Parses `!command args...`
- [ ] Finds command in enabled modules (slash + prefix-only via `onPrefixCommand`)
- [ ] Executes with `prefixContext` (reply via `message.reply`)
- [ ] Rate-limit + module-enabled + permission checks apply
- [ ] Logs to `commandLogs`

**Verification:**
- [ ] `!kick @user` works (if moderation enabled)
- [ ] `!ktpset nama Test` works
- [ ] Custom prefix commands (customcmd module) work

**Dependencies:** Task 7
**Files likely touched:** `apps/worker/src/seyfert-runner.ts`
**Estimated scope:** S

---

### Task 9: Implement module lifecycle hooks
**Description:** Ensure all module hooks fire: `start`, `stop`, `onMemberAdd`, `onMemberRemove`, `onMemberUpdate`, `onMessageDelete`, `onMessageUpdate`, `onMessage`, `onInteraction`.
**Acceptance criteria:**
- [ ] `start(client, botId)` called after login for each enabled module
- [ ] `stop(botId)` called on runner stop
- [ ] Gateway events → `forModules` → hook with `ModuleCtx` + guild config
- [ ] Config cache used (60s TTL)
- [ ] Disabled modules (`enabled: false`) skipped

**Verification:**
- [ ] Welcome DM sends on member join
- [ ] Leveling XP grants on message
- [ ] Logging events fire
- [ ] Tickets button works

**Dependencies:** Task 4, Task 7
**Files likely touched:** `apps/worker/src/seyfert-runner.ts`
**Estimated scope:** S

---

## Checkpoint: Foundation
- [ ] Worker starts, connects to Discord, registers commands for test bot
- [ ] All middleware work (rate-limit, perms, module-enabled)
- [ ] Prefix commands dispatch correctly
- [ ] Event hooks fire

---

## Phase 2: Module Porting (13 modules)

### Task 10: `utilities` module (meme, 8ball, userinfo, serverinfo)
**Description:** Port 4 simple slash commands, no hooks.
**Acceptance criteria:**
- [ ] `/meme` → random meme embed
- [ ] `/8ball` → random answer
- [ ] `/userinfo [user]` → user embed
- [ ] `/serverinfo` → guild embed
- [ ] All commands register, execute, reply correctly

**Dependencies:** Task 3 (types), Task 6 (middleware)
**Files likely touched:** `apps/worker/src/modules/utilities.ts` (rewrite)
**Estimated scope:** S

---

### Task 11: `logging` module (config + event hooks only, no commands)
**Description:** Port config schema + `onMessageDelete`, `onMessageUpdate`, `onMemberJoin`, `onMemberLeave`, `onMemberUpdate`, `onRoleChange` hooks.
**Acceptance criteria:**
- [ ] Config: `enabled`, `channelId`, `logMessageDelete`, `logMessageEdit`, `logMemberJoin`, `logMemberLeave`, `logRoleChange`
- [ ] Events fire → send embed to log channel
- [ ] No slash commands

**Dependencies:** Task 9 (hooks)
**Files likely touched:** `apps/worker/src/modules/logging.ts` (rewrite)
**Estimated scope:** S

---

### Task 12: `welcome` module (config + member add/remove hooks)
**Description:** Port config + `onMemberAdd` (DM/channel welcome), `onMemberRemove` (leave log).
**Acceptance criteria:**
- [ ] Config: `enabled`, `channelId`, `message`, `dmMessage`, `roleId`
- [ ] Member join → send welcome (channel + DM), assign role
- [ ] Member leave → log to channel

**Dependencies:** Task 9
**Files likely touched:** `apps/worker/src/modules/welcome.ts` (rewrite)
**Estimated scope:** S

---

### Task 12b: `ktp` module (ktp, ktpset — canvas fallback)
**Description:** Port `/ktp` (view), `/ktpset` (edit) with canvas render + embed fallback.
**Acceptance criteria:**
- [ ] `/ktp [user]` → shows KTP card (canvas if available, else embed)
- [ ] `/ktpset` (slash options + prefix parser) → saves to DB, shows updated KTP
- [ ] Canvas optional: try/catch fallback to embed
- [ ] Data stored in `botConfigs.data.ktp` JSONB

**Dependencies:** Task 3, Task 6
**Files likely touched:** `apps/worker/src/modules/ktp.ts` (rewrite)
**Estimated scope:** M

---

### Task 13: `moderation` module (kick, ban, timeout, clear)
**Description:** Port 4 moderation commands with permission checks, hierarchy validation, mod log.
**Acceptance criteria:**
- [ ] `/kick`, `/ban`, `/timeout`, `/clear` all work
- [ ] Permission: `KickMembers`/`BanMembers`/`ModerateMembers`/`ManageMessages` + `moderatorRoleId`
- [ ] Hierarchy check: executor role > target role
- [ ] Mod log to `config.modLogChannelId`
- [ ] `/clear` max 100, bulkDelete with filterOld=true

**Dependencies:** Task 6 (permission middleware)
**Files likely touched:** `apps/worker/src/modules/moderation.ts` (rewrite)
**Estimated scope:** M

---

### Task 14: `tickets` module (ticket commands + button/modal interactions)
**Description:** Port ticket system: `/ticket` (create), button (close), modal (reason), transcript, staff role.
**Acceptance criteria:**
- [ ] Config: `enabled`, `categoryId`, `staffRoleId`, `transcriptChannelId`, `maxOpenPerUser`
- [ ] `/ticket` → creates channel in category, sends embed with close button
- [ ] Close button → modal for reason → transcripts to `transcriptChannelId` → deletes channel
- [ ] Staff role can see/manage all tickets
- [ ] `onInteraction` handles button + modal

**Dependencies:** Task 7 (component/modal handling), Task 6
**Files likely touched:** `apps/worker/src/modules/tickets.ts` (rewrite)
**Estimated scope:** M

---

### Task 15: `customcmd` module (custom command CRUD + prefix handler)
**Description:** Port custom command system: `/customcmd add/edit/delete/list`, prefix trigger, `onPrefixCommand`.
**Acceptance criteria:**
- [ ] Config: `commands[]` with `name`, `response`, `embed` option
- [ ] `/customcmd` CRUD works
- [ ] Prefix `!customname` → replies with stored response
- [ ] `onPrefixCommand` returns `true` when handled

**Dependencies:** Task 8 (prefix dispatch)
**Files likely touched:** `apps/worker/src/modules/customcmd.ts` (rewrite)
**Estimated scope:** M

---

### Task 16: `leveling` module (onMessage XP, level-up, commands)
**Description:** Port XP system: message XP, level roles, `/rank`, `/leaderboard`, `/levelconfig`.
**Acceptance criteria:**
- [ ] Config: `enabled`, `xpPerMessage`, `cooldown`, `levelRoles[]`, `ignoreChannels[]`, `ignoreRoles[]`
- [ ] `onMessage` → grants XP, checks level up, assigns roles
- [ ] `/rank [user]` → shows XP, level, progress bar
- [ ] `/leaderboard` → top 10
- [ ] `/levelconfig` → admin config

**Dependencies:** Task 9 (onMessage hook)
**Files likely touched:** `apps/worker/src/modules/leveling.ts` (rewrite)
**Estimated scope:** L

---

### Task 17: `economy` module (balance, daily, shop, transfer, onMessage rewards)
**Description:** Port economy: `/balance`, `/daily`, `/shop`, `/buy`, `/transfer`, `/work`, `/rob`, message rewards.
**Acceptance criteria:**
- [ ] Config: `enabled`, `dailyAmount`, `workMin/Max`, `robChance`, `shopItems[]`
- [ ] `onMessage` → random coin reward
- [ ] All commands work, DB persisted
- [ ] `/rob` checks cooldown, success chance

**Dependencies:** Task 9, Task 16 (similar patterns)
**Files likely touched:** `apps/worker/src/modules/economy.ts` (rewrite)
**Estimated scope:** L

---

### Task 18: `quiz` module (trivia game, question bank, timers)
**Description:** Port quiz: `/quiz start/stop`, `/quizadd`, `/quizlist`, `/quizleaderboard`, question bank management.
**Acceptance criteria:**
- [ ] Config: `enabled`, `questions[]` (large JSONB), `channelId`, `interval`, `pointsCorrect`
- [ ] `/quiz start` → posts question, accepts answers for 30s, shows leaderboard
- [ ] `/quiz stop` → ends current game
- [ ] Question bank: add/list/delete (admin)
- [ ] Timers managed per guild

**Dependencies:** Task 9 (timers in start/stop)
**Files likely touched:** `apps/worker/src/modules/quiz.ts` (rewrite)
**Estimated scope:** L

---

### Task 19: `quotes` module (quote, quotes, quote bank management)
**Description:** Port quotes: `/quote` (random), `/quotes` (list), `/quoteadd`, `/quotedelete`, bank management.
**Acceptance criteria:**
- [ ] Config: `enabled`, `quotes[]`, `channelId`
- [ ] `/quote` → random quote embed
- [ ] `/quotes` → paginated list
- [ ] Admin: add/delete quotes
- [ ] Dashboard config page works (unchanged)

**Dependencies:** Task 3 (config schema)
**Files likely touched:** `apps/worker/src/modules/quotes.ts` (rewrite)
**Estimated scope:** M

---

### Task 20: `chatstreak` module (onMessage tracking, streak/leaderboard commands, Bot Geng Sulawesi gate)
**Description:** Port chat streak: `onMessage` tracks daily streak, `/chatstreak`, `/chatleaderboard`, only for "Bot Geng Sulawesi".
**Acceptance criteria:**
- [ ] `onMessage` → increments streak if 1 msg/day, resets if missed, stores in `guild_members.chatStreak` + `lastChatAt`
- [ ] `/chatstreak [user]` → shows streak, channel notification (3s auto-delete)
- [ ] `/chatleaderboard` → top 10
- [ ] **Gate:** only loads if `bot.name === 'Bot Geng Sulawesi'` (runtime check)
- [ ] Cap: `Number.MAX_SAFE_INTEGER` (infinite)

**Dependencies:** Task 9 (onMessage), Task 3
**Files likely touched:** `apps/worker/src/modules/chatstreak.ts` (rewrite)
**Estimated scope:** M

---

### Task 21: `wizzy` module (complex: battles, teams, dungeons, fishing, etc.)
**Description:** Port Wizzy — largest module (1400+ lines): creatures, teams, battles, dungeons, fishing, inventory, shop, gteam, prefix handlers.
**Acceptance criteria:**
- [ ] All slash commands work: `team`, `battle`, `dungeon`, `fish`, `shop`, `inventory`, `gteam`, `rank`, `creature`, etc.
- [ ] Prefix handlers: `gteam`, `team`, `battle` aliases
- [ ] Button/modal interactions for battle/dungeon
- [ ] Timers for cooldowns, dungeon progress
- [ ] Data persisted in `botConfigs.data.wizzy`
- [ ] No regressions vs current behavior

**Dependencies:** All previous (most complex)
**Files likely touched:** `apps/worker/src/modules/wizzy.ts` (rewrite)
**Estimated scope:** XL — **break into sub-tasks if needed**

---

## Checkpoint: Modules 1-7 (Foundation)
- [ ] All modules load, commands register, basic slash commands work

## Checkpoint: Modules 8-13 (Complex)
- [ ] All modules load, commands register, interactions work
- [ ] Wizzy module fully functional (highest risk)

---

## Phase 3: Integration & Cutover

### Task 22: Update `index.ts` (worker entry) to use new `SeyfertBotRunner`
**Description:** Replace `BotRunner` import with `SeyfertBotRunner`, keep same `startBot`/`stopBot`/`reloadBot` API.
**Acceptance criteria:**
- [ ] `index.ts` imports `SeyfertBotRunner`
- [ ] `startBot(botId)` creates `SeyfertBotRunner(botId).start()`
- [ ] `stopBot`, `reloadBot` work identically
- [ ] Redis pubsub (`BOTS_CHANNEL`) handlers unchanged
- [ ] Health server (port 8080) unchanged

**Dependencies:** Task 4, Task 21 (all modules ported)
**Files likely touched:** `apps/worker/src/index.ts`
**Estimated scope:** S

---

### Task 23: Update `modules/index.ts` to export Seyfert modules
**Description:** Ensure `MODULES` array exports all 13 ported modules with correct types.
**Acceptance criteria:**
- [ ] `MODULES` imports all 13 rewritten modules
- [ ] Types: `BotModule`, `CommandContext`, etc. from new `types.ts`
- [ ] No discord.js imports remain in `modules/**`

**Dependencies:** Task 22
**Files likely touched:** `apps/worker/src/modules/index.ts`
**Estimated scope:** XS

---

### Task 24: Full integration test: start worker, verify all bots, all commands
**Description:** Run worker locally/staging, test both bots (Bot Geng Sulawesi + Wizzy), all commands.
**Acceptance criteria:**
- [ ] Worker starts without errors
- [ ] Both bots online in Discord
- [ ] All 13 modules' commands register per guild
- [ ] Slash commands execute correctly
- [ ] Prefix commands work
- [ ] Buttons/modals work (tickets, wizzy)
- [ ] Event hooks fire (welcome, logging, leveling, economy, chatstreak)
- [ ] No errors in logs

**Dependencies:** Task 23
**Files likely touched:** None (test only)
**Estimated scope:** M (manual verification)

---

### Task 25: Dashboard sync test: toggle modules → bot reload → commands appear/disappear
**Description:** Test dashboard → worker integration: toggle command in dashboard, save, verify bot reloads and commands sync.
**Acceptance criteria:**
- [ ] Dashboard `/commands` page: toggle `/kick` off → save → bot reloads → `/kick` disappears from Discord
- [ ] Toggle on → save → bot reloads → `/kick` reappears
- [ ] Module-level toggle (e.g., disable `moderation`) → all moderation commands hidden
- [ ] Bot status `paused`/`running` respected (worker only starts `running` bots)

**Dependencies:** Task 24
**Files likely touched:** None (test only)
**Estimated scope:** S

---

### Task 26: Production deploy: build `deploy/standalone/worker.js`, upload, restart worker
**Description:** Build standalone bundle, deploy to production worker host, restart, verify.
**Acceptance criteria:**
- [ ] `npm run build` (or build script) produces `deploy/standalone/worker.js`
- [ ] Upload to worker host (Render/VPS)
- [ ] Restart worker process
- [ ] Both bots come online
- [ ] All commands work in production Discord
- [ ] Dashboard toggles work end-to-end
- [ ] Downtime < 30 min

**Dependencies:** Task 25
**Files likely touched:** `deploy/standalone/worker.js` (output), build config
**Estimated scope:** M

---

## Checkpoint: Complete
- [ ] All acceptance criteria met
- [ ] Ready for review