import { recordError } from '@platform/core';
import { forModules } from '../utils/runner-helpers';
import { attachGuild, botRef } from '../utils/event-adapter';
import type { BotClient } from '../seyfert-runner';
import type { Guild, Member } from '../modules/types';

export default {
  data: { name: 'guildMemberUpdate', once: false },
  // Seyfert hook returns [newMember, oldMember?]; runner adapts to (client, old, new).
  async run(client: BotClient, oldMember: unknown, rawMember: unknown) {
    const botId = client.dbBotId;
    const member = await attachGuild(client, rawMember as { guildId?: string }).catch(() => null);
    if (!member) return;

    const typedNew = member as unknown as Member;
    const typedOld = (oldMember ?? member) as unknown as Member;
    const guild = member.guild as unknown as Guild;
    await forModules(botRef(client), member.guild.id, async (mod, config) => {
      await mod.onMemberUpdate?.({ client, botId, guild, config }, typedOld, typedNew);
    }, client.mods).catch((e) => recordError(botId, e));
  },
};
