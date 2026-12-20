import { recordError } from '@platform/core';
import { upsertGuild } from '../utils/runner-helpers';
import type { GuildRef } from '../utils/event-adapter';
import type { BotClient } from '../seyfert-runner';

interface ProxyBoundary {
  applications: (id: string) => {
    guilds: (gid: string) => { commands: { put: (body: { body: unknown }) => Promise<unknown> } };
  };
}

export default {
  data: { name: 'guildCreate', once: false },
  async run(client: BotClient, guild: GuildRef) {
    const botId = client.dbBotId;
    const mods = client.mods;

    await upsertGuild(botId, guild);

    try {
      const commandData = mods.flatMap((m) => m.commands.map((cmd) => cmd.declare()));
      const appId = client.applicationId ?? client.me?.application?.id ?? client.botData.applicationId;
      if (appId && commandData.length) {
        const proxy = (client as unknown as { proxy: ProxyBoundary }).proxy;
        await proxy.applications(appId).guilds(guild.id).commands.put({ body: commandData });
      }
    } catch (e) {
      await recordError(botId, e);
    }
  },
};
