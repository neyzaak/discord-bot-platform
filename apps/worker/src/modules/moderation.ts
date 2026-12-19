import { recordError } from '@platform/core';
import type { BotModule, CommandContext, ModuleCommand, Member, APIEmbed } from './types';

const PERM_KICK = 0x00000002n;        // KickMembers
const PERM_BAN = 0x00000004n;         // BanMembers
const PERM_MODERATE = 0x00000400n;    // ModerateMembers
const PERM_MANAGE_MSG = 0x00002000n;  // ManageMessages

function hasGate(member: Member | null, config: Record<string, unknown>, perm: bigint): boolean {
  if (!member) return false;
  const modRole = config.moderatorRoleId;
  if (typeof modRole === 'string' && modRole) {
    const roles = member.roles as any;
    if (roles && typeof roles.has === 'function' && roles.has(modRole)) return true;
  }
  const perms = (member as any).permissions;
  if (perms && typeof perms.has === 'function') return perms.has(perm);
  return false;
}

function guard(ctx: CommandContext, perm: bigint): string | null {
  if (!ctx.guild || !ctx.member) return '❌ Command ini hanya bisa dipakai di server.';
  if (!hasGate(ctx.member, ctx.config, perm)) return '❌ Kamu tidak punya izin untuk command ini.';
  return null;
}

function aboveTarget(ctx: CommandContext, target: Member): boolean {
  if (!ctx.guild || !ctx.member) return false;
  if (ctx.member.id === ctx.guild.ownerId) return true;
  const executorHighest = (ctx.member.roles as any).highest;
  const targetHighest = (target.roles as any).highest;
  if (executorHighest && targetHighest && typeof executorHighest.comparePositionTo === 'function') {
    return executorHighest.comparePositionTo(targetHighest) > 0;
  }
  return false;
}

async function sendModLog(ctx: CommandContext, title: string, description: string): Promise<void> {
  const channelId = ctx.config.modLogChannelId;
  if (typeof channelId !== 'string' || !channelId) return;
  const channel = await ctx.client.channels.fetch(channelId).catch(() => null);
  if (!channel || !('send' in channel)) return;
  await (channel as any).send({ embeds: [{ title, description, color: 0xed4245 }] }).catch((e: unknown) => recordError(ctx.botId, e));
}

const kick: ModuleCommand = {
  name: 'kick',
  description: 'Kick member dari server',
  requiredPermission: PERM_KICK,
  args: [{ name: 'user', type: 'user' }, { name: 'reason', type: 'string', rest: true }],
  declare: (): any => ({
    name: 'kick',
    description: 'Kick member dari server',
    options: [
      { name: 'user', description: 'Member yang di-kick', type: 6, required: true },
      { name: 'reason', description: 'Alasan', type: 3, required: false },
    ],
  }),
  async run(ctx, args) {
    const denied = guard(ctx, PERM_KICK);
    if (denied) return ctx.reply(denied);
    const target = args.user as Member | null;
    if (!target) return ctx.reply('❌ Member tidak ditemukan.');
    if (!aboveTarget(ctx, target)) return ctx.reply('❌ Posisi rolemu harus di atas target.');
    const kickable = (target as any).kickable ?? true;
    if (!kickable) return ctx.reply('❌ Saya tidak bisa kick member itu (cek role/hierarki bot).');
    const reason = String(args.reason ?? '');
    await target.kick(reason ? `${reason} — oleh ${ctx.user.tag}` : `oleh ${ctx.user.tag}`);
    await ctx.reply(`✅ **${target.user.tag}** di-kick.${reason ? `\nAlasan: ${reason}` : ''}`);
    await sendModLog(ctx, 'Member di-kick', `**${target.user.tag}** di-kick oleh ${ctx.user.tag}${reason ? `\nAlasan: ${reason}` : ''}`);
  },
};

const ban: ModuleCommand = {
  name: 'ban',
  description: 'Ban member dari server',
  requiredPermission: PERM_BAN,
  args: [{ name: 'user', type: 'user' }, { name: 'reason', type: 'string', rest: true }],
  declare: (): any => ({
    name: 'ban',
    description: 'Ban member dari server',
    options: [
      { name: 'user', description: 'Member yang di-ban', type: 6, required: true },
      { name: 'reason', description: 'Alasan', type: 3, required: false },
    ],
  }),
  async run(ctx, args) {
    const denied = guard(ctx, PERM_BAN);
    if (denied) return ctx.reply(denied);
    const target = args.user as Member | null;
    if (!target) return ctx.reply('❌ Member tidak ditemukan.');
    if (!aboveTarget(ctx, target)) return ctx.reply('❌ Posisi rolemu harus di atas target.');
    const bannable = (target as any).bannable ?? true;
    if (!bannable) return ctx.reply('❌ Saya tidak bisa ban member itu (cek role/hierarki bot).');
    const reason = String(args.reason ?? '');
    await target.ban({ reason: reason ? `${reason} — oleh ${ctx.user.tag}` : `oleh ${ctx.user.tag}` });
    await ctx.reply(`✅ **${target.user.tag}** di-ban.${reason ? `\nAlasan: ${reason}` : ''}`);
    await sendModLog(ctx, 'Member di-ban', `**${target.user.tag}** di-ban oleh ${ctx.user.tag}${reason ? `\nAlasan: ${reason}` : ''}`);
  },
};

const timeout: ModuleCommand = {
  name: 'timeout',
  description: 'Timeout member (mute sementara)',
  requiredPermission: PERM_MODERATE,
  args: [{ name: 'user', type: 'user' }, { name: 'duration', type: 'int' }, { name: 'reason', type: 'string', rest: true }],
  declare: (): any => ({
    name: 'timeout',
    description: 'Timeout member (mute sementara)',
    options: [
      { name: 'user', description: 'Member yang di-timeout', type: 6, required: true },
      { name: 'duration', description: 'Durasi dalam menit (max 40320 = 28 hari)', type: 4, required: true, min_value: 1, max_value: 40320 },
      { name: 'reason', description: 'Alasan', type: 3, required: false },
    ],
  }),
  async run(ctx, args) {
    const denied = guard(ctx, PERM_MODERATE);
    if (denied) return ctx.reply(denied);
    const target = args.user as Member | null;
    if (!target) return ctx.reply('❌ Member tidak ditemukan.');
    if (!aboveTarget(ctx, target)) return ctx.reply('❌ Posisi rolemu harus di atas target.');
    const minutes = Number(args.duration ?? 10);
    const ms = minutes * 60_000;
    const reason = String(args.reason ?? '');
    await target.edit({ communication_disabled_until: new Date(Date.now() + ms).toISOString() });
    await ctx.reply(`✅ **${target.user.tag}** di-timeout ${minutes} menit.${reason ? `\nAlasan: ${reason}` : ''}`);
    await sendModLog(ctx, 'Member di-timeout', `**${target.user.tag}** di-timeout ${minutes} menit oleh ${ctx.user.tag}${reason ? `\nAlasan: ${reason}` : ''}`);
  },
};

const clear: ModuleCommand = {
  name: 'clear',
  description: 'Hapus pesan massal',
  requiredPermission: PERM_MANAGE_MSG,
  args: [{ name: 'amount', type: 'int' }, { name: 'user', type: 'user' }],
  declare: (): any => ({
    name: 'clear',
    description: 'Hapus pesan massal',
    options: [
      { name: 'amount', description: 'Jumlah pesan (1-100)', type: 4, required: true, min_value: 1, max_value: 100 },
      { name: 'user', description: 'Hapus pesan user tertentu saja', type: 6, required: false },
    ],
  }),
  async run(ctx, args) {
    const denied = guard(ctx, PERM_MANAGE_MSG);
    if (denied) return ctx.reply(denied);
    if (!ctx.channel || !('messages' in ctx.channel)) return ctx.reply('❌ Kanal tidak mendukung hapus pesan.');
    const amount = Math.min(Math.max(Number(args.amount ?? 10), 1), 100);
    const targetUser = args.user as Member | null;
    const messages = await (ctx.channel as any).messages.fetch(amount).catch(() => []);
    const toDelete = targetUser
      ? messages.filter((m: any) => m.author.id === targetUser.id)
      : messages;
    const deleted = await (ctx.channel as any).bulkDelete(toDelete.size).catch(() => 0);
    await ctx.reply({ content: `✅ Berhasil menghapus **${deleted}** pesan.`, ephemeral: true });
  },
};

export const moderationModule: BotModule = {
  name: 'moderation',
  intents: ['Guilds', 'GuildMessages', 'GuildMembers'],
  commands: [kick, ban, timeout, clear],
};