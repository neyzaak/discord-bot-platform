import { recordError } from '@platform/core';
import { forModules } from '../utils/runner-helpers';
import type { BotRow } from '../utils/runner-helpers';

export default {
  data: { name: 'guildMemberAdd', once: false },
  async run(client: any, member: any) {
    const botId = client.dbBotId;
    const botRow = { id: botId } as BotRow;
    const mods = client.mods;

    await forModules(botRow, member.guild?.id, async (mod, config) => {
      await mod.onMemberAdd?.({ client: member.client, botId, guild: member.guild, config }, member);
    }, mods).catch((e) => recordError(botId, e));
  },
};
