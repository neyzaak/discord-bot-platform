import { recordError } from '@platform/core';
import { upsertGuild } from '../utils/runner-helpers';

export default {
  data: { name: 'guildCreate', once: false },
  async run(client: any, guild: any) {
    const botId = client.dbBotId;
    const mods = client.mods;

    await upsertGuild(botId, guild);

    try {
      const commandData = mods.flatMap((m: any) => m.commands.map((cmd: any) => cmd.declare()));
      const appId = client.applicationId ?? client.me?.application?.id ?? client.botData?.applicationId;
      if (appId && commandData.length) {
        await client.proxy.applications(appId).guilds(guild.id).commands.put({ body: commandData });
      }
    } catch (e) {
      await recordError(botId, e);
    }
  },
};

