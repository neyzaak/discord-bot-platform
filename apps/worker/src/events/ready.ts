import { logger, recordError } from '@platform/core';
import { upsertGuild } from '../utils/runner-helpers';
import { startHeartbeat } from '../utils/runner-helpers';

async function listGuilds(client: any): Promise<any[]> {
  try {
    const v = client.cache?.guilds?.values?.();
    const arr = v && typeof v.then === 'function' ? await v : v;
    if (Array.isArray(arr) && arr.length) return arr;
  } catch { /* ignore */ }
  try {
    // Fallback: REST list current user's guilds
    const list = await client.proxy.users('@me').guilds.get();
    if (Array.isArray(list)) return list.map((g: any) => ({ id: g.id, name: g.name }));
  } catch { /* ignore */ }
  return [];
}

export default {
  data: { name: 'ready', once: true },
  async run(client: any) {
    const botId = client.dbBotId;
    const mods = client.mods;

    const guilds = await listGuilds(client);
    const botTag = client.me?.tag ?? client.me?.username ?? client.botData?.name ?? 'bot';
    logger.info({ botId, bot: botTag, guilds: guilds.length, modules: mods.map((m: any) => m.name) }, 'bot online');

    for (const g of guilds) {
      await upsertGuild(botId, g).catch(() => {});
    }

    // Register slash commands per guild via REST (our commands are not loaded into Seyfert's CommandHandler).
    try {
      const commandData = mods.flatMap((m: any) => m.commands.map((cmd: any) => cmd.declare()));
      const appId = client.applicationId ?? client.me?.application?.id ?? client.botData?.applicationId;
      if (appId && commandData.length) {
        // Clear global commands (we use per-guild for instant updates)
        await client.proxy.applications(appId).commands.put({ body: [] }).catch(() => {});
        for (const g of guilds) {
          const gid = g.id ?? g;
          if (!gid) continue;
          await client.proxy.applications(appId).guilds(gid).commands.put({ body: commandData }).catch((e: any) => recordError(botId, e));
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

