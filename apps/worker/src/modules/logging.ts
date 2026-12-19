import { recordError } from '@platform/core';
import type { BotModule, ModuleCtx, Member, Message, APIEmbed } from './types';

const COLORS = { delete: 0xed4245, edit: 0xfee75c, join: 0x57f287, leave: 0xed4245, roles: 0x5865f2 };

async function sendLog(ctx: ModuleCtx, embed: APIEmbed): Promise<void> {
  const id = ctx.config.channelId;
  if (typeof id !== 'string' || !id) return;
  const ch = await ctx.client.channels.fetch(id).catch(() => null);
  if (!ch || !('send' in ch)) return;
  await (ch as any).send({ embeds: [embed] }).catch((e: unknown) => recordError(ctx.botId, e));
}

const fmt = (s: string | null | undefined): string =>
  s ? (s.replace(/```/g, '```​').slice(0, 900) || '(kosong)') : '(kosong)';

async function getMemberCount(ctx: ModuleCtx, guildId: string): Promise<number> {
  try {
    const guild = await ctx.client.guilds.fetch(guildId).catch(() => null);
    if (guild && 'memberCount' in guild) return (guild as any).memberCount;
    const members = await ctx.client.guilds.fetch(guildId).then(g => g?.members?.list?.()).catch(() => []);
    return members?.length ?? 0;
  } catch {
    return 0;
  }
}

function getGuildId(member: Member): string {
  return (member as any).guild?.id ?? (member as any).guild_id ?? '';
}

export const loggingModule: BotModule = {
  name: 'logging',
  intents: ['Guilds', 'GuildMessages', 'GuildMembers'],
  commands: [],
  async onMessageDelete(ctx, message: Message) {
    if (!ctx.config.logMessageDelete) return;
    if (!message.author || message.author.bot) return;
    await sendLog(ctx, {
      title: '🗑️ Pesan Dihapus',
      color: COLORS.delete,
      fields: [
        { name: 'Penulis', value: `<@${message.author.id}> (${message.author.tag})`, inline: true },
        { name: 'Kanal', value: `<#${message.channelId}>`, inline: true },
        { name: 'Isi', value: fmt(message.content) },
      ],
    });
  },
  async onMessageUpdate(ctx, oldMsg: Message, newMsg: Message) {
    if (!ctx.config.logMessageEdit) return;
    if (!newMsg.author || newMsg.author.bot) return;
    if (oldMsg.content === newMsg.content) return;
    await sendLog(ctx, {
      title: '✏️ Pesan Diedit',
      color: COLORS.edit,
      fields: [
        { name: 'Penulis', value: `<@${newMsg.author.id}> (${newMsg.author.tag})`, inline: true },
        { name: 'Kanal', value: `<#${newMsg.channelId}>`, inline: true },
        { name: 'Sebelum', value: fmt(oldMsg.content) },
        { name: 'Sesudah', value: fmt(newMsg.content) },
      ],
    });
  },
  async onMemberAdd(ctx, member: Member) {
    if (!ctx.config.logMemberJoin) return;
    const guildId = getGuildId(member);
    const count = await getMemberCount(ctx, guildId);
    await sendLog(ctx, {
      title: '📥 Member Bergabung',
      color: COLORS.join,
      description: `<@${member.id}> (${member.user.tag})\nTotal anggota: ${count}`,
    });
  },
  async onMemberRemove(ctx, member: Member) {
    if (!ctx.config.logMemberLeave) return;
    const guildId = getGuildId(member);
    const count = await getMemberCount(ctx, guildId);
    await sendLog(ctx, {
      title: '📤 Member Keluar',
      color: COLORS.leave,
      description: `<@${member.id}> (${member.user?.tag ?? member.id})\nTotal anggota: ${count}`,
    });
  },
  async onMemberUpdate(ctx, oldMember: Member, newMember: Member) {
    if (!ctx.config.logRoleChange) return;
    const guildId = getGuildId(newMember);
    const oldRoles = new Set((oldMember.roles as any).keys ?? []);
    const newRoles = new Set((newMember.roles as any).keys ?? []);
    const added = [...newRoles].filter((id: unknown) => !oldRoles.has(id as string) && id !== guildId);
    const removed = [...oldRoles].filter((id: unknown) => !newRoles.has(id as string) && id !== guildId);
    if (added.length === 0 && removed.length === 0) return;
    const getRoleMention = (id: string) => `<@&${id}>`;
    await sendLog(ctx, {
      title: '🔧 Perubahan Role',
      color: COLORS.roles,
      description: `<@${newMember.id}> (${newMember.user.tag})`,
      fields: [
        ...(added.length ? [{ name: 'Ditambahkan', value: added.map(id => getRoleMention(id as string)).join(', ').slice(0, 1000) }] : []),
        ...(removed.length ? [{ name: 'Dihapus', value: removed.map(id => getRoleMention(id as string)).join(', ').slice(0, 1000) }] : []),
      ],
    });
  },
};