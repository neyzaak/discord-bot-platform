import { logger, recordError, redis, BOT_STATUS_KEY } from '@platform/core';
import { upsertGuild } from '../utils/runner-helpers';
import { startHeartbeat } from '../utils/runner-helpers';

export default {
  data: { name: 'ready', once: true },
  async run(client: any) {
    const botId = client.botId;
    const botData = client.botData;
    const mods = client.mods;

    logger.info({ botId, bot: client.user?.tag, guilds: client.guilds.cache.size, modules: mods.map((m: any) => m.name) }, 'bot online');

    for (const g of client.guilds.cache.values()) {
      await upsertGuild(botId, g);
    }

    const commandData = mods.flatMap((m: any) => m.commands.map((cmd: any) => cmd.declare()));
    try {
      await client.uploadCommands({ guildId: [] });
      for (const g of client.guilds.cache.values()) {
        await client.uploadCommands({ guildId: g.id, cachePath: `./commands-cache-${botId}-${g.id}.json` });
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