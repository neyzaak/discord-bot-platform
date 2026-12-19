import { recordError, renderTemplate } from '@platform/core';
import type { BotModule, ModuleCtx, Member } from './types';

export const welcomeModule: BotModule = {
  name: 'welcome',
  intents: ['Guilds', 'GuildMembers'],
  commands: [],
  async onMemberAdd({ client, botId, guild, config }: ModuleCtx, member: Member) {
    if (config.enabled === false) return;

    if (typeof config.autoRoleId === 'string' && config.autoRoleId) {
      await member.roles.add(config.autoRoleId).catch((e: unknown) => recordError(botId, e));
    }

    if (typeof config.channelId === 'string' && config.channelId) {
      const channel = await client.channels.fetch(config.channelId).catch(() => null);
      if (channel && 'send' in channel) {
        await (channel as any).send({
          content: renderTemplate(String(config.message ?? 'Selamat datang {user}!'), {
            user: `<@${member.id}>`,
            server: guild.name,
          }),
          allowedMentions: { parse: [], users: [member.id], roles: [] },
        }).catch((e: unknown) => recordError(botId, e));
      }
    }

    if (config.dmEnabled && typeof config.dmMessage === 'string' && config.dmMessage) {
      await (member as any).send(renderTemplate(config.dmMessage, { user: member.user.username, server: guild.name }))
        .catch(() => { /* DM member tertutup — abaikan */ });
    }
  },
};