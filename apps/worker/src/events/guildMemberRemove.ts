import { recordError } from '@platform/core';
import { forModules } from '../utils/runner-helpers';
import { attachGuild, botRef } from '../utils/event-adapter';
import type { BotClient } from '../seyfert-runner';
import type { Guild, Member } from '../modules/types';

export default {
  data: { name: 'guildMemberRemove', once: false },
  async run(client: BotClient, rawMember: unknown) {
    const botId = client.dbBotId;
    const member = await attachGuild(client, rawMember as { guildId?: string }).catch(() => null);
    if (!member) return;

    const typedMember = member as unknown as Member;
    const guild = member.guild as unknown as Guild;
    await forModules(botRef(client), member.guild.id, async (mod, config) => {
      await mod.onMemberRemove?.({ client, botId, guild, config }, typedMember);
    }, client.mods).catch((e) => recordError(botId, e));
  },
};
