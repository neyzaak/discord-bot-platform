import { recordError } from '@platform/core';
import { forModules } from '../utils/runner-helpers';
import type { BotRow } from '../utils/runner-helpers';

export default {
  data: { name: 'messageDelete', once: false },
  async run(client: any, message: any) {
    const botId = client.dbBotId;
    const botRow = { id: botId } as BotRow;
    const mods = client.mods;

    await forModules(botRow, message.guild?.id, async (mod, config) => {
      await mod.onMessageDelete?.({ client: message.client, botId, guild: message.guild, config }, message);
    }, mods).catch((e) => recordError(botId, e));
  },
};
