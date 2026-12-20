import { logger, recordError } from '@platform/core';
import { upsertGuild, startHeartbeat } from '../utils/runner-helpers';
import { type GuildRef } from '../utils/event-adapter';
import type { BotClient } from '../seyfert-runner';

// Seyfert's cache/proxy generics are broad; narrow them once at this boundary.
interface ClientBoundary {
  cache?: { guilds?: { values?: () => Promise<unknown> | unknown } };
  proxy: {
    users: (id: string) => { guilds: { get: () => Promise<Array<GuildRef>> } };
    applications: (id: string) => {
      commands: { put: (body: { body: unknown }) => Promise<unknown> };
      guilds: (gid: string) => { commands: { put: (body: { body: unknown }) => Promise<unknown> } };
    };
  };
}

async function listGuilds(client: BotClient): Promise<GuildRef[]> {
  const boundary = client as unknown as ClientBoundary;
  try {
    const v = boundary.cache?.guilds?.values?.();
    const arr = v && typeof (v as Promise<unknown>).then === 'function' ? await v : v;
    if (Array.isArray(arr) && arr.length) return arr as GuildRef[];
  } catch { /* ignore */ }
  try {
    const list = await boundary.proxy.users('@me').guilds.get();
    if (Array.isArray(list)) return list.map((g) => ({ id: g.id, name: g.name }));
  } catch { /* ignore */ }
  return [];
}

export default {
  data: { name: 'ready', once: true },
  async run(client: BotClient) {
    const botId = client.dbBotId;
    const mods = client.mods;
    const proxy = (client as unknown as ClientBoundary).proxy;

    const guilds = await listGuilds(client);
    const botTag = client.me?.tag ?? client.me?.username ?? client.botData.name ?? 'bot';
    logger.info({ botId, bot: botTag, guilds: guilds.length, modules: mods.map((m) => m.name) }, 'bot online');

    for (const g of guilds) {
      await upsertGuild(botId, g).catch(() => {});
    }

    // Register slash commands per guild via REST (our commands are not loaded into Seyfert's CommandHandler).
    try {
      const commandData = mods.flatMap((m) => m.commands.map((cmd) => cmd.declare()));
      const appId = client.applicationId ?? client.me?.application?.id ?? client.botData.applicationId;
      if (appId && commandData.length) {
        // Clear global commands (we use per-guild for instant updates)
        await proxy.applications(appId).commands.put({ body: [] }).catch(() => {});
        for (const g of guilds) {
          const gid = g.id ?? g;
          if (!gid) continue;
          await proxy.applications(appId).guilds(gid).commands.put({ body: commandData })
            .catch((e: unknown) => recordError(botId, e));
        }
        logger.info({ botId, commands: commandData.length, guilds: guilds.length }, 'commands registered');
      } else {
        logger.warn({ botId, appId, commands: commandData.length }, 'skip command registration (missing appId or no commands)');
      }
    } catch (e) {
      await recordError(botId, e);
    }

    for (const mod of mods) {
      try { mod.start?.(client, botId); } catch (e) { await recordError(botId, e); }
    }

    startHeartbeat(botId, client);
  },
};
