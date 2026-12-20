import { and, eq, sql } from 'drizzle-orm';
import {
  botConfigs, botGuilds, bots, botLevelConfigSchema, commandLogs,
  db, decryptToken, logger, moduleSchemas, recordError, redis, type ModuleName,
} from '@platform/core';
import { MODULES, type BotModule, type CommandContext } from '../modules/index';

// All intents needed by any module
export const ALL_INTENTS = [
  'Guilds',
  'GuildMessages',
  'MessageContent',
  'GuildMembers',
] as const;

export type BotRow = typeof bots.$inferSelect;

export async function upsertGuild(botId: number, g: any): Promise<void> {
  await db.insert(botGuilds)
    .values({ botId, discordGuildId: g.id, name: g.name })
    .onConflictDoUpdate({ target: [botGuilds.botId, botGuilds.discordGuildId], set: { name: g.name } })
    .catch((e) => logger.error({ err: e, botId }, 'upsert guild gagal'));
}

export async function parsePrefixArgs(cmd: BotModule['commands'][number], message: any, tokens: string[]): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  let i = 0;
  for (const a of cmd.args) {
    if (a.type === 'user') {
      const raw = tokens[i++];
      const id = raw?.match(/^<@!?(\d+)>$/)?.[1] ?? (/^\d{5,25}$/.test(raw ?? '') ? raw : undefined);
      const guild = message.guild;
      out[a.name] = id && guild ? await guild.members.fetch(id).catch(() => null) : null;
    } else if (a.type === 'int') {
      const n = Number.parseInt(tokens[i++] ?? '', 10);
      out[a.name] = Number.isFinite(n) ? n : null;
    } else if (a.rest) {
      out[a.name] = tokens.slice(i).join(' ');
      i = tokens.length;
    } else {
      out[a.name] = tokens[i++] ?? '';
    }
  }
  return out;
}

// Config cache: 60s TTL; cleared on config PUT via pubsub reload
export const cfgCache = new Map<string, { v: Record<string, unknown>; exp: number }>();

export async function guildConfig(bot: Pick<BotRow, 'id'>, moduleName: ModuleName, guildId: string): Promise<Record<string, unknown>> {
  const key = `${bot.id}:${guildId}:${moduleName}`;
  const hit = cfgCache.get(key);
  if (hit && hit.exp > Date.now()) return hit.v;

  const strip = moduleName === 'quiz' ? sql` #- '{questions}'`
    : moduleName === 'quotes' ? sql` #- '{quotes}'` : sql``;
  const [row] = await db.select({
    cfg: sql<Record<string, unknown> | null>`(${botConfigs.data} -> ${moduleName})${strip}`.as('cfg'),
  }).from(botConfigs)
    .where(and(eq(botConfigs.botId, bot.id), eq(botConfigs.discordGuildId, guildId)));
  const raw = (row?.cfg ?? {}) as Record<string, unknown>;
  const v = moduleSchemas[moduleName].parse(raw) as Record<string, unknown>;
  cfgCache.set(key, { v, exp: Date.now() + 60_000 });
  return v;
}

/** Jalankan hook modul untuk satu guild; config per modul dimuat (cache), modul nonaktif dilewati. */
export async function forModules(
  bot: Pick<BotRow, 'id'>,
  guildId: string | null | undefined,
  fn: (mod: BotModule, config: Record<string, unknown>) => Promise<void> | undefined | void,
  mods: BotModule[]
): Promise<void> {
  if (!guildId) return;
  for (const mod of mods) {
    const config = await guildConfig(bot, mod.name, guildId);
    if (config.enabled === false) continue;
    await fn(mod, config);
  }
}

/** Setiap pesan guild: hook onMessage per modul (leveling/ekonomi), lalu dispatch prefix. */
export async function handleMessage(bot: BotRow, message: any, mods: BotModule[]): Promise<void> {
  if (!message.guild || message.author?.bot) return;
  await forModules(bot, message.guild.id, async (mod, config) => {
    await mod.onMessage?.({ client: message.client, botId: bot.id, guild: message.guild, config }, message);
  }, mods);
  await handlePrefix(bot, message, mods);
}

export async function handlePrefix(bot: BotRow, message: any, mods: BotModule[]): Promise<void> {
  if (message.author?.bot || !message.guild || !message.member || !message.content.startsWith(bot.prefix)) return;
  const content = message.content.slice(bot.prefix.length).trim();
  if (!content) return;
  const [nameRaw, ...rest] = content.split(/\s+/);
  const name = nameRaw.toLowerCase();

  const mod = mods.find((m) => m.commands.some((c) => c.name === name));
  const cmd = mod?.commands.find((c) => c.name === name);

  if (!mod || !cmd) {
    for (const customMod of mods) {
      if (!customMod.onPrefixCommand) continue;
      const config = await guildConfig(bot, customMod.name, message.guild.id);
      if (config.enabled === false) continue;
      if (!(await notRateLimited(bot.id, message.guild.id, message.author.id, name))) {
        return void message.write({ content: '⏳ Terlalu cepat — coba lagi beberapa detik.', allowed_mentions: { parse: [] } });
      }
      const ctx = prefixContext(bot, message, config);
      if (!(await customMod.onPrefixCommand(ctx, name, rest))) continue;
      await db.insert(commandLogs).values({
        botId: bot.id, discordGuildId: message.guild.id, discordUserId: message.author.id, commandName: name,
      }).catch((e) => recordError(bot.id, e));
      return;
    }
    return;
  }

  if (!(await notRateLimited(bot.id, message.guild.id, message.author.id, cmd.name))) {
    return void message.write({ content: '⏳ Terlalu cepat — coba lagi beberapa detik.', allowed_mentions: { parse: [] } });
  }

  const config = await guildConfig(bot, mod.name, message.guild.id);
  if (config.enabled === false) return void message.write({ content: '❌ Modul ini dinonaktifkan di server ini.', allowed_mentions: { parse: [] } });

  const args = await parsePrefixArgs(cmd, message, rest);
  const ctx = prefixContext(bot, message, config);

  try {
    await cmd.run(ctx, args);
    await db.insert(commandLogs).values({
      botId: bot.id, discordGuildId: message.guild.id, discordUserId: message.author.id, commandName: cmd.name,
    });
  } catch (e) {
    await recordError(bot.id, e);
    await message.write({ content: '❌ Terjadi kesalahan saat menjalankan command.', allowed_mentions: { parse: [] } }).catch(() => {});
  }
}

function prefixContext(bot: BotRow, message: any, config: Record<string, unknown>): CommandContext {
  return {
    client: message.client,
    botId: bot.id,
    guild: message.guild,
    member: message.member,
    user: message.author,
    channel: message.channel,
    config,
    sourceMessage: message,
    reply: (payload: string | { embeds?: any[]; files?: any[] }) =>
      message.write({
        ...(typeof payload === 'string' ? { content: payload } : payload),
        allowed_mentions: { parse: [] },
      }),
  };
}

/** Cooldown 3 detik per user/guild/command. */
export async function notRateLimited(botId: number, guildId: string, userId: string, cmd: string): Promise<boolean> {
  const ok = await redis.set(`rl:cmd:${botId}:${guildId}:${userId}:${cmd}`, '1', 'EX', 3, 'NX');
  return ok === 'OK';
}

export function startHeartbeat(botId: number, client: any): void {
  const beat = () => redis.set(`bot:status:${botId}`, JSON.stringify({ state: 'online', ts: Date.now() }), 'EX', 90).catch(() => {});
  beat();
  client.heartbeat = setInterval(beat, 30_000);
}

export function stopHeartbeat(client: any): void {
  if (client.heartbeat) clearInterval(client.heartbeat);
  client.heartbeat = null;
}