import { recordError } from '@platform/core';
import { forModules } from '../utils/runner-helpers';
import { attachGuild, botRef } from '../utils/event-adapter';
import type { BotClient } from '../seyfert-runner';
import type { Guild, Message } from '../modules/types';

export default {
  data: { name: 'messageUpdate', once: false },
  // Seyfert hook returns [newMessage, oldMessage?]; runner adapts to (client, old, new).
  async run(client: BotClient, oldRaw: unknown, newRaw: unknown) {
    const botId = client.dbBotId;
    const message = await attachGuild(client, newRaw as { guildId?: string }).catch(() => null);
    if (!message) return;

    const previous = oldRaw
      ? await attachGuild(client, oldRaw as { guildId?: string }).catch(() => null)
      : null;
    const guild = message.guild as unknown as Guild;
    const typedNew = message as unknown as Message;
    const typedOld = (previous ?? message) as unknown as Message;

    await forModules(botRef(client), message.guild.id, async (mod, config) => {
      await mod.onMessageUpdate?.({ client, botId, guild, config }, typedOld, typedNew);
    }, client.mods).catch((e) => recordError(botId, e));
  },
};
