import { recordError } from '@platform/core';
import { forModules, handlePrefix } from '../utils/runner-helpers';
import type { BotRow } from '../utils/runner-helpers';

export default {
  data: { name: 'messageCreate', once: false },
  async run(client: any, message: any) {
    const botId = client.dbBotId;
    const botData = client.botData;
    const botRow = { id: botId, prefix: botData.prefix } as BotRow;
    const mods = client.mods;

    if (!message.guild || message.author?.bot) return;

    await forModules(botRow, message.guild.id, async (mod, config) => {
      await mod.onMessage?.({ client: message.client, botId, guild: message.guild, config }, message);
    }, mods);

    await handlePrefix(botRow, message, mods);
  },
};
