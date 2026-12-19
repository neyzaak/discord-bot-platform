import { and, eq } from 'drizzle-orm';
import {
  BOT_STATUS_KEY, botConfigs, bots, botLevelConfigSchema, db, decryptToken, logger,
} from '@platform/core';
import { MODULES } from './modules/index';
import { Client } from 'seyfert';
import { ALL_INTENTS } from './utils/runner-helpers';

export async function createBotClient(botId: number): Promise<Client> {
  const [bot] = await db.select().from(bots).where(and(eq(bots.id, botId), eq(bots.status, 'running')));
  if (!bot) throw new Error(`bot ${botId} tidak ditemukan atau sedang dijeda`);
  const token = decryptToken(bot.tokenEncrypted);

  const [cfgRow] = await db.select().from(botConfigs)
    .where(and(eq(botConfigs.botId, bot.id), eq(botConfigs.discordGuildId, '')));
  const enabled = botLevelConfigSchema.parse((cfgRow?.data as Record<string, unknown>) ?? {}).modules;
  const mods = MODULES.filter((m) => enabled.includes(m.name));

  const client = new Client({});

  // Attach bot-specific data to client for event access
  (client as any).botId = botId;
  (client as any).botData = bot;
  (client as any).mods = mods;

  return client;
}

export async function startBotClient(client: Client, token: string): Promise<void> {
  await client.start({ token, connection: { intents: ['Guilds', 'GuildMessages', 'MessageContent', 'GuildMembers'] } });
}

export async function stopBotClient(client: Client): Promise<void> {
  const botId = (client as any).botId;
  const { stopHeartbeat } = await import('./utils/runner-helpers');
  const { redis } = await import('@platform/core');

  stopHeartbeat(client);
  await redis.del(BOT_STATUS_KEY(botId)).catch(() => {});
  await client.close().catch(() => {});
}