import { and, eq } from 'drizzle-orm';
import {
  BOT_STATUS_KEY, botConfigs, bots, botLevelConfigSchema, db, decryptToken, redis, logger, recordError, commandLogs,
} from '@platform/core';
import { MODULES } from './modules/index';
import { Client } from 'seyfert';
import type { BotModule } from './modules/types';
import { forModules, guildConfig, notRateLimited, parsePrefixArgs } from './utils/runner-helpers';

import readyEvent from './events/ready';
import guildCreateEvent from './events/guildCreate';
import guildDeleteEvent from './events/guildDelete';
import guildMemberAddEvent from './events/guildMemberAdd';
import guildMemberRemoveEvent from './events/guildMemberRemove';
import guildMemberUpdateEvent from './events/guildMemberUpdate';
import messageCreateEvent from './events/messageCreate';
import messageDeleteEvent from './events/messageDelete';
import messageUpdateEvent from './events/messageUpdate';

type EventDef = { data: { name: string; once?: boolean }; run: (...args: any[]) => Promise<void> | void };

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

export type BotClient = Client & {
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

  const client = new Client() as BotClient;

  // Standalone bundle has no seyfert.config file on disk. Override getRC so Seyfert
  // never tries to import seyfert.config.* from CWD.
  (client as any).getRC = async () => ({
    locations: { base: process.cwd(), output: process.cwd() },
    debug: false,
    intents: 0,
    token: '',
    applicationId: bot.applicationId,
  });

  (client as any).dbBotId = botId;
  client.botData = bot;
  client.mods = mods;
  (client as any).applicationId = bot.applicationId;

  // Manual event registration (no filesystem event loading in bundle).
  const values = (client.events as any)?.values;
  if (values && typeof values === 'object') {
    for (const event of EVENTS) {
      const name = toSeyfertName(event.data.name);
      const original = event.data.name;
      values[name] = {
        data: { name, once: !!event.data.once },
        // Seyfert gateway events call run(hookData, client, shardId)
        run: (...args: any[]) => {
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
    values['INTERACTION_CREATE'] = {
      data: { name: 'INTERACTION_CREATE', once: false },
      run: async (interaction: any) => handleInteraction(client, interaction),
      fired: false,
      __filePath: undefined,
    };
  }

  return { client, token };
}

async function handleInteraction(client: BotClient, interaction: any): Promise<void> {
  try {
    const botId = client.dbBotId as number;
    const botRow = { id: botId, prefix: client.botData.prefix } as any;

    // Component / modal interactions -> module onInteraction
    const isChat = typeof interaction.isChatInput === 'function' ? interaction.isChatInput() : interaction.type === 2;
    if (!isChat) {
      const guild = interaction.guild ?? (interaction.guildId ? await (client.guilds as any).fetch(interaction.guildId).catch(() => null) : null);
      if (!guild) return;
      for (const mod of client.mods) {
        if (!mod.onInteraction) continue;
        const config = await guildConfig(botRow, mod.name, guild.id);
        if (config.enabled === false) continue;
        await mod.onInteraction({ client, botId, guild, config } as any, interaction);
      }
      return;
    }

    // Slash command
    if (!interaction.guildId) {
      await interaction.reply?.({ content: '❌ Hanya di server.', flags: 64 }).catch(() => {});
      return;
    }
    const guild = interaction.guild ?? await (client.guilds as any).fetch(interaction.guildId).catch(() => null);
    if (!guild) return;

    const commandName = interaction.commandName ?? interaction.data?.name;
    const mod = client.mods.find((m) => m.commands.some((c) => c.name === commandName));
    const cmd = mod?.commands.find((c) => c.name === commandName);
    if (!mod || !cmd) return;

    const config = await guildConfig(botRow, mod.name, guild.id);
    if (config.enabled === false) {
      return void interaction.reply?.({ content: '❌ Modul ini dinonaktifkan di server ini.', flags: 64 }).catch(() => {});
    }

    const userId = interaction.user?.id ?? interaction.author?.id ?? interaction.member?.id;
    if (userId && !(await notRateLimited(botId, guild.id, userId, cmd.name))) {
      return void interaction.reply?.({ content: '⏳ Terlalu cepat — coba lagi beberapa detik.', flags: 64 }).catch(() => {});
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

    const member = interaction.member ?? (userId ? await (guild.members as any)?.fetch?.(userId).catch(() => null) : null);
    const user = interaction.user ?? interaction.author ?? member?.user;

    const ctx = {
      client,
      botId,
      guild,
      member,
      user,
      channel: interaction.channel ?? null,
      config,
      showModal: (modal: any) => interaction.modal ? interaction.modal(modal) : interaction.showModal?.(modal),
      reply: async (payload: any) => {
        const base = typeof payload === 'string' ? { content: payload } : { ...payload };
        const body: any = { ...base, allowed_mentions: { parse: [] as never[] } };
        if (cmd.publicReply === false || cmd.publicReply === undefined) {
          if (body.flags === undefined && body.ephemeral === undefined) body.flags = 64;
        } else {
          if (body.ephemeral === true) { body.flags = 64; delete body.ephemeral; }
        }
        if (interaction.deferred || interaction.replied) {
          return interaction.editOrReply?.(body) ?? interaction.editResponse?.(body) ?? interaction.editReply?.(body) ?? interaction.followup?.(body);
        }
        return interaction.editOrReply?.(body) ?? interaction.reply?.(body);
      },
    };

    if (cmd.defer) {
      const flags = cmd.publicReply ? undefined : 64; // ephemeral
      await (interaction.deferReply?.(flags) ?? interaction.deferReply?.({ flags }))?.catch?.(() => {});
    }

    await cmd.run(ctx as any, args);
    await db.insert(commandLogs).values({
      botId, discordGuildId: guild.id, discordUserId: user?.id ?? 'unknown', commandName: cmd.name,
    }).catch((e) => recordError(botId, e));
  } catch (e) {
    await recordError(client.dbBotId, e);
    try {
      const msg = { content: '❌ Terjadi kesalahan saat menjalankan command.', flags: 64 } as any;
      if (interaction.deferred || interaction.replied) await interaction.editOrReply?.(msg);
      else await interaction.reply?.(msg);
    } catch { /* ignore */ }
  }
}

export async function startBotClient(client: BotClient, token: string): Promise<void> {
  await client.start({
    token,
    connection: { intents: ['Guilds', 'GuildMessages', 'MessageContent', 'GuildMembers'] as any },
  });
}

export async function stopBotClient(client: Client): Promise<void> {
  const botId = (client as any).dbBotId as number;
  const { stopHeartbeat } = await import('./utils/runner-helpers');

  stopHeartbeat(client);
  await redis.del(BOT_STATUS_KEY(botId)).catch(() => {});
  await (client as any).gateway?.disconnect?.().catch(() => {});
}






