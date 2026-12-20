import { recordError } from '@platform/core';
import { forModules } from '../utils/runner-helpers';
import type { BotRow } from '../utils/runner-helpers';

export default {
  data: { name: 'guildMemberUpdate', once: false },
  async run(_client: any, _oldMember: any, newMember: any) {
    const botId = _client.dbBotId;
    const botRow = { id: botId } as BotRow;
    const mods = _client.mods;

    await forModules(botRow, newMember.guild?.id, async (mod, config) => {
      await mod.onMemberUpdate?.({ client: newMember.client, botId, guild: newMember.guild, config }, _oldMember, newMember);
    }, mods).catch((e) => recordError(botId, e));
  },
};
