import { and, eq } from 'drizzle-orm';
import {
  BOT_STATUS_KEY, botConfigs, bots, botLevelConfigSchema, db, decryptToken, redis, recordError, commandLogs,
} from '@platform/core';
import { MODULES } from './modules/index';
import { Client } from 'seyfert';
import type {
  BotModule, CommandContext, ComponentInteraction, Guild,
  InteractionGuildMember, Member, Modal, TextBasedChannel, User,
} from './modules/types';
import { guildConfig, notRateLimited } from './utils/runner-helpers';

import readyEvent from './events/ready';
import guildCreateEvent from './events/guildCreate';
import guildDeleteEvent from './events/guildDelete';
import guildMemberAddEvent from './events/guildMemberAdd';
import guildMemberRemoveEvent from './events/guildMemberRemove';
import guildMemberUpdateEvent from './events/guildMemberUpdate';
import messageCreateEvent from './events/messageCreate';
import messageDeleteEvent from './events/messageDelete';
import messageUpdateEvent from './events/messageUpdate';

// ============================================================
// Local structural types
// ============================================================
// Seyfert's generic event/interaction types don't line up 1:1 with our legacy
// module API. We cast ONCE at the boundary, then keep everything inside typed.

type EventDef = {
  data: { name: string; once?: boolean };
  /** Method syntax keeps this bivariant so adapters can narrow payload types. */
  run(client: BotClient, ...args: unknown[]): Promise<void> | void;
};

/** Shape of an entry in `client.events.values` (Seyfert uses a plain object here). */
type RegisteredEvent = {
  data: { name: string; once?: boolean };
  run: (...args: unknown[]) => unknown;
  fired?: boolean;
  __filePath?: string;
};
type EventValues = Record<string, RegisteredEvent>;

/** In-memory RC: the standalone bundle has no seyfert.config.* on disk. */
type RuntimeRC = {
  locations: { base: string; output: string };
  debug: boolean;
  intents: number;
  token: string;
  applicationId: string;
};

interface RunnerUser {
  id: string;
}

interface RunnerMember {
  id?: string;
  user?: RunnerUser;
}

interface RunnerGuild {
  id: string;
}

interface ReplyBody {
  content?: string;
  embeds?: unknown[];
  files?: unknown[];
  flags?: number;
  ephemeral?: boolean;
  allowed_mentions?: { parse?: string[] };
}

interface OptionResolver {
  getMember?: (name: string) => unknown;
  getUser?: (name: string) => unknown;
  getInteger?: (name: string) => number | null;
  getNumber?: (name: string) => number | null;
  getString?: (name: string) => string | null;
}

/** Only the fields our dispatcher reads from a Seyfert INTERACTION_CREATE hook. */
interface RunnerInteraction {
  type?: number;
  guildId?: string | null;
  guild?: RunnerGuild | null;
  commandName?: string;
  data?: { name?: string };
  user?: RunnerUser | null;
  author?: RunnerUser | null;
  member?: RunnerMember | null;
  channel?: unknown;
  deferred?: boolean;
  replied?: boolean;
  isChatInput?: () => boolean;
  options?: OptionResolver;
  reply?: (body: ReplyBody) => Promise<unknown>;
  deferReply?: (flagsOrBody?: number | { flags?: number }, withResponse?: boolean) => Promise<unknown>;
  editOrReply?: (body: ReplyBody) => Promise<unknown>;
  editResponse?: (body: ReplyBody) => Promise<unknown>;
  editReply?: (body: ReplyBody) => Promise<unknown>;
  followup?: (body: ReplyBody) => Promise<unknown>;
  modal?: (modal: unknown) => Promise<unknown>;
  showModal?: (modal: unknown) => Promise<unknown>;
}

// Map our discord.js-style names to Seyfert gateway/custom event names.
const EVENT_NAME_MAP: Record<string, string> = {
  ready: 'BOT_READY',
  guildCreate: 'GUILD_CREATE',
  guildDelete: 'GUILD_DELETE',
  guildMemberAdd: 'GUILD_MEMBER_ADD',
  guildMemberRemove: 'GUILD_MEMBER_REMOVE',
  guildMemberUpdate: 'GUILD_MEMBER_UPDATE',
  messageCreate: 'MESSAGE_CREATE',
  messageDelete: 'MESSAGE_DELETE',
  messageUpdate: 'MESSAGE_UPDATE',
};

const EVENTS: EventDef[] = [
  readyEvent,
  guildCreateEvent,
  guildDeleteEvent,
  guildMemberAddEvent,
  guildMemberRemoveEvent,
  guildMemberUpdateEvent,
  messageCreateEvent,
  messageDeleteEvent,
  messageUpdateEvent,
];

const INTENTS = ['Guilds', 'GuildMessages', 'MessageContent', 'GuildMembers'] as const;

export type BotClient = Client & {
  /** Our database bot id. Never use `client.botId` — Seyfert owns that (Discord snowflake). */
  dbBotId: number;
  botData: typeof bots.$inferSelect;
  mods: BotModule[];
};

function toSeyfertName(name: string): string {
  return EVENT_NAME_MAP[name] ?? name;
}

export async function createBotClient(botId: number): Promise<{ client: BotClient; token: string }> {
  const [bot] = await db.select().from(bots).where(and(eq(bots.id, botId), eq(bots.status, 'running')));
  if (!bot) throw new Error(`bot ${botId} tidak ditemukan atau sedang dijeda`);
  const token = decryptToken(bot.tokenEncrypted);

  const [cfgRow] = await db.select().from(botConfigs)
    .where(and(eq(botConfigs.botId, bot.id), eq(botConfigs.discordGuildId, '')));
  const enabled = botLevelConfigSchema.parse((cfgRow?.data as Record<string, unknown>) ?? {}).modules;
  const mods = MODULES.filter((m) => enabled.includes(m.name));

  const client = new Client() as unknown as BotClient;

  // Escape hatch: Seyfert's getRC type is a union of runtime configs, but the
  // bundle only needs this minimal subset. Cast at the boundary, not everywhere.
  (client as unknown as { getRC: () => Promise<RuntimeRC> }).getRC = async () => ({
    locations: { base: process.cwd(), output: process.cwd() },
    debug: false,
    intents: 0,
    token: '',
    applicationId: bot.applicationId,
  });

  client.dbBotId = botId;
  client.botData = bot;
  client.mods = mods;
  client.applicationId = bot.applicationId;

  // Manual event registration (no filesystem event loading in bundle).
  const values = (client.events as unknown as { values: EventValues }).values;
  if (values && typeof values === 'object') {
    for (const event of EVENTS) {
      const name = toSeyfertName(event.data.name);
      const original = event.data.name;
      values[name] = {
        data: { name, once: !!event.data.once },
        // Seyfert gateway events call run(hookData, client, shardId)
        run: (...args: unknown[]) => {
          const [data] = args;
          // Adapt argument shapes to our legacy (client, ...discordjsArgs) handlers
          if (original === 'ready') return event.run(client);
          if (original === 'guildMemberUpdate') {
            // Seyfert hook returns [newMember, oldMember]
            const [newMember, oldMember] = Array.isArray(data) ? data : [data, null];
            return event.run(client, oldMember, newMember);
          }
          if (original === 'messageUpdate') {
            // Seyfert hook returns [newMessage, oldMessage]
            const [newMessage, oldMessage] = Array.isArray(data) ? data : [data, null];
            return event.run(client, oldMessage, newMessage);
          }
          // guildCreate/guildDelete/memberAdd/memberRemove/messageCreate/messageDelete: (client, entity)
          return event.run(client, data);
        },
        fired: false,
        __filePath: undefined,
      };
    }

    // Central interaction handler (slash commands + components/modals) for our module format.
    values.INTERACTION_CREATE = {
      data: { name: 'INTERACTION_CREATE', once: false },
      run: async (data: unknown) => handleInteraction(client, data as RunnerInteraction),
      fired: false,
      __filePath: undefined,
    };
  }

  return { client, token };
}

/** Pick the first reply method that exists — do NOT await between fallbacks. */
function firstAvailableReply(
  interaction: RunnerInteraction,
  body: ReplyBody,
  isDeferred: boolean
): Promise<unknown> | undefined {
  if (isDeferred) {
    return interaction.editOrReply?.(body)
      ?? interaction.editResponse?.(body)
      ?? interaction.editReply?.(body)
      ?? interaction.followup?.(body);
  }
  return interaction.editOrReply?.(body) ?? interaction.reply?.(body);
}

async function fetchMember(guild: RunnerGuild, userId: string): Promise<RunnerMember | null> {
  const members = (guild as { members?: { fetch?: (id: string) => Promise<unknown> } }).members;
  const fetch = members?.fetch;
  if (!fetch) return null;
  return (await fetch(userId).catch(() => null)) as RunnerMember | null;
}

async function handleInteraction(client: BotClient, interaction: RunnerInteraction): Promise<void> {
  try {
    const botId = client.dbBotId;
    const botRow = client.botData;

    // Component / modal interactions -> module onInteraction
    const isChat = typeof interaction.isChatInput === 'function' ? interaction.isChatInput() : interaction.type === 2;
    if (!isChat) {
      const guild: RunnerGuild | null = interaction.guild
        ?? (interaction.guildId ? await client.guilds.fetch(interaction.guildId).catch(() => null) : null);
      if (!guild) return;
      for (const mod of client.mods) {
        if (!mod.onInteraction) continue;
        const config = await guildConfig(botRow, mod.name, guild.id);
        if (config.enabled === false) continue;
        await mod.onInteraction(
          { client, botId, guild: guild as unknown as Guild, config },
          interaction as unknown as ComponentInteraction
        );
      }
      return;
    }

    // Slash command
    if (!interaction.guildId) {
      await interaction.reply?.({ content: '❌ Hanya di server.', flags: 64 }).catch(() => {});
      return;
    }
    const guild: RunnerGuild | null = interaction.guild
      ?? await client.guilds.fetch(interaction.guildId).catch(() => null);
    if (!guild) return;

    const commandName = interaction.commandName ?? interaction.data?.name;
    const mod = client.mods.find((m) => m.commands.some((c) => c.name === commandName));
    const cmd = mod?.commands.find((c) => c.name === commandName);
    if (!mod || !cmd) return;

    const config = await guildConfig(botRow, mod.name, guild.id);
    if (config.enabled === false) {
      await interaction.reply?.({ content: '❌ Modul ini dinonaktifkan di server ini.', flags: 64 }).catch(() => {});
      return;
    }

    const userId = interaction.user?.id ?? interaction.author?.id ?? interaction.member?.id;
    if (userId && !(await notRateLimited(botId, guild.id, userId, cmd.name))) {
      await interaction.reply?.({ content: '⏳ Terlalu cepat — coba lagi beberapa detik.', flags: 64 }).catch(() => {});
      return;
    }

    // Build args from Seyfert interaction options
    const args: Record<string, unknown> = {};
    for (const a of cmd.args) {
      try {
        if (a.type === 'user') {
          args[a.name] = interaction.options?.getMember?.(a.name) ?? interaction.options?.getUser?.(a.name) ?? null;
        } else if (a.type === 'int') {
          args[a.name] = interaction.options?.getInteger?.(a.name) ?? interaction.options?.getNumber?.(a.name) ?? null;
        } else {
          args[a.name] = interaction.options?.getString?.(a.name) ?? '';
        }
      } catch {
        args[a.name] = null;
      }
    }

    const member = interaction.member ?? (userId ? await fetchMember(guild, userId) : null);
    const user = interaction.user ?? interaction.author ?? member?.user;

    const ctx: CommandContext = {
      client,
      botId,
      guild: guild as unknown as Guild,
      member: (member ?? null) as unknown as Member | InteractionGuildMember | null,
      user: user as unknown as User,
      channel: (interaction.channel ?? null) as unknown as TextBasedChannel | null,
      config,
      showModal: async (modal: Modal) => typeof interaction.modal === 'function'
        ? interaction.modal(modal)
        : interaction.showModal?.(modal),
      reply: async (payload) => {
        const base: ReplyBody = typeof payload === 'string' ? { content: payload } : { ...payload };
        const body: ReplyBody = { ...base, allowed_mentions: { parse: [] } };
        if (cmd.publicReply === false || cmd.publicReply === undefined) {
          if (body.flags === undefined && body.ephemeral === undefined) body.flags = 64;
        } else if (body.ephemeral === true) {
          body.flags = 64;
          delete body.ephemeral;
        }
        return firstAvailableReply(interaction, body, !!(interaction.deferred || interaction.replied));
      },
    };

    if (cmd.defer) {
      const flags = cmd.publicReply ? undefined : 64; // ephemeral
      const deferred = interaction.deferReply?.(flags) ?? interaction.deferReply?.({ flags });
      await deferred?.catch?.(() => {});
    }

    await cmd.run(ctx, args);
    await db.insert(commandLogs).values({
      botId, discordGuildId: guild.id, discordUserId: user?.id ?? 'unknown', commandName: cmd.name,
    }).catch((e) => recordError(botId, e));
  } catch (e) {
    await recordError(client.dbBotId, e);
    try {
      const msg: ReplyBody = { content: '❌ Terjadi kesalahan saat menjalankan command.', flags: 64 };
      if (interaction.deferred || interaction.replied) await interaction.editOrReply?.(msg);
      else await interaction.reply?.(msg);
    } catch { /* ignore */ }
  }
}

export async function startBotClient(client: BotClient, token: string): Promise<void> {
  await client.start({
    token,
    connection: { intents: [...INTENTS] },
  });
}

export async function stopBotClient(client: Client): Promise<void> {
  const botId = (client as unknown as { dbBotId: number }).dbBotId;
  const { stopHeartbeat } = await import('./utils/runner-helpers');

  stopHeartbeat(client);
  await redis.del(BOT_STATUS_KEY(botId)).catch(() => {});
  // ShardManager.disconnect() needs a shardId; disconnectAll() is the correct
  // API here (otherwise pause/resume leaves the old gateway connected).
  client.gateway?.disconnectAll();
}
