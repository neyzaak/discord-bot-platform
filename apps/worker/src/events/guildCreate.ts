import { recordError } from '@platform/core';
import { upsertGuild } from '../utils/runner-helpers';

export default {
  data: { name: 'guildCreate', once: false },
  async run(client: any, guild: any) {
    const botId = client.botId;
    const mods = client.mods;

    await upsertGuild(botId, guild);

    const commandData = mods.flatMap((m: any) => m.commands.map((cmd: any) => cmd.declare()));
    try {
      await client.uploadCommands({ guildId: guild.id, cachePath: `./commands-cache-${botId}-${guild.id}.json` });
    } catch (e) {
      await recordError(botId, e);
    }
  },
};