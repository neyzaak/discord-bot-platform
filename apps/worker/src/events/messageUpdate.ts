import { recordError } from '@platform/core';
import { forModules } from '../utils/runner-helpers';
import type { BotRow } from '../utils/runner-helpers';

export default {
  data: { name: 'messageUpdate', once: false },
  async run(_client: any, _oldMessage: any, newMessage: any) {
    const botId = _client.dbBotId;
    const botRow = { id: botId } as BotRow;
    const mods = _client.mods;

    await forModules(botRow, newMessage.guild?.id, async (mod, config) => {
      await mod.onMessageUpdate?.({ client: newMessage.client, botId, guild: newMessage.guild, config }, _oldMessage, newMessage);
    }, mods).catch((e) => recordError(botId, e));
  },
};
