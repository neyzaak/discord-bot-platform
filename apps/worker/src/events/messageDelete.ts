import { recordError } from '@platform/core';
import { forModules } from '../utils/runner-helpers';
import { attachGuild, botRef } from '../utils/event-adapter';
import type { BotClient } from '../seyfert-runner';
import type { Guild, Message } from '../modules/types';

export default {
  data: { name: 'messageDelete', once: false },
  async run(client: BotClient, rawMessage: unknown) {
    const botId = client.dbBotId;
    const message = await attachGuild(client, rawMessage as { guildId?: string }).catch(() => null);
    if (!message) return;

    const guild = message.guild as unknown as Guild;
    const typedMessage = message as unknown as Message;
    await forModules(botRef(client), message.guild.id, async (mod, config) => {
      await mod.onMessageDelete?.({ client, botId, guild, config }, typedMessage);
    }, client.mods).catch((e) => recordError(botId, e));
  },
};
