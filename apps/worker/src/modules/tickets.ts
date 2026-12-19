import { and, eq } from 'drizzle-orm';
import { db, recordError, tickets } from '@platform/core';
import type { BotModule, ModuleCommand, ModuleCtx, Member, Message } from './types';
import { createStringOption, createUserOption, type CommandDeclareOptions } from 'seyfert';
import { AttachmentBuilder } from 'seyfert';

interface TicketCfg {
  enabled: boolean; categoryId: string; staffRoleId: string;
  transcriptChannelId: string; maxOpenPerUser: number;
}
const cfg = (c: Record<string, unknown>): TicketCfg => c as unknown as TicketCfg;

async function openCount(botId: number, guildId: string, userId: string): Promise<number> {
  const rows = await db.select({ id: tickets.id }).from(tickets).where(and(
    eq(tickets.botId, botId), eq(tickets.discordGuildId, guildId),
    eq(tickets.discordUserId, userId), eq(tickets.status, 'open')));
  return rows.length;
}

async function findOpenByChannel(botId: number, guildId: string, channelId: string) {
  const [row] = await db.select().from(tickets).where(and(
    eq(tickets.botId, botId), eq(tickets.discordGuildId, guildId),
    eq(tickets.discordChannelId, channelId), eq(tickets.status, 'open')));
  return row ?? null;
}

async function getBotMember(ctx: ModuleCtx) {
  try {
    return await ctx.guild.members.fetch((ctx.client as any).users?.me?.id ?? '').catch(() => null);
  } catch {
    return null;
  }
}

async function createTicket(
  ctx: ModuleCtx, member: Member, subject: string,
  reply: (s: string) => Promise<unknown>,
): Promise<void> {
  const config = cfg(ctx.config);
  const max = Math.max(1, config.maxOpenPerUser ?? 1);
  if ((await openCount(ctx.botId, ctx.guild.id, member.id)) >= max) {
    return void reply(`❌ Maksimal ${max} tiket terbuka per user. Tutup tiketmu dulu.`);
  }
  const me = await getBotMember(ctx);
  if (!me) return void reply('❌ Bot belum siap, coba lagi sebentar.');

  const channel = await (ctx.guild.channels as any).create({
    name: `ticket-${member.user.username}`.toLowerCase().slice(0, 100),
    type: 0,
    parent: config.categoryId || null,
    permissionOverwrites: [
      { id: ctx.guild.id, deny: [0x00000400n] }, // @everyone = guild id
      { id: member.id, allow: [0x00000400n, 0x00000800n, 0x00002000n] },
      ...(config.staffRoleId ? [{ id: config.staffRoleId, allow: [0x00000400n, 0x00000800n] }] : []),
      { id: me.id, allow: [0x00000400n, 0x00000800n, 0x00001000n, 0x00010000n] },
    ],
  }).catch((e: unknown) => { recordError(ctx.botId, e); return null; });

  if (!channel || !('send' in channel)) return void reply('❌ Gagal membuat kanal tiket (cek kategori & izin bot).');

  await db.insert(tickets).values({
    botId: ctx.botId, discordGuildId: ctx.guild.id, discordChannelId: channel.id, discordUserId: member.id,
  });
  await (channel as any).send({
    content: `🎫 Tiket **${subject}** — pelanggan <@${member.id}>${config.staffRoleId ? `, staf <@&${config.staffRoleId}>` : ''}`,
    allowedMentions: { parse: ['users', 'roles'] },
    components: [closeRow()],
  });
  await reply(`✅ Tiket dibuat: <#${channel.id}>`);
}

function closeRow() {
  return {
    type: 1,
    components: [{
      type: 2,
      custom_id: 'ticket:close',
      label: 'Tutup Tiket',
      style: 4,
      emoji: { name: '🔒' },
    }],
  };
}

async function closeTicket(
  ctx: ModuleCtx, channel: any, closedByTag: string,
  reply: (s: string) => Promise<unknown>,
): Promise<void> {
  const config = cfg(ctx.config);
  const ticket = await findOpenByChannel(ctx.botId, ctx.guild.id, channel.id);
  if (!ticket) return void reply('❌ Channel ini bukan kanal tiket aktif.');

  if (config.transcriptChannelId) {
    const lines: string[] = [];
    let before: string | undefined;
    for (let i = 0; i < 5; i++) {
      const batch = await (channel as any).messages.fetch({ limit: 100, before }).catch(() => null);
      if (!batch || batch.size === 0) break;
      for (const m of batch.values()) lines.push(`[${m.createdAt.toISOString()}] ${m.author?.tag ?? '?'}: ${m.content}`);
      before = batch.last()!.id;
      if (batch.size < 100) break;
    }
    const tch = await ctx.client.channels.fetch(config.transcriptChannelId).catch(() => null);
    if (tch && 'send' in tch) {
      const file = new AttachmentBuilder({ filename: `transkrip-${channel.name}.txt` }).setFile('buffer', Buffer.from(lines.reverse().join('\n'), 'utf8'));
      await (tch as any).send({ content: `📄 Transkrip tiket ${channel.name} (ditutup oleh ${closedByTag})`, files: [file] }).catch(() => {});
    }
  }

  await db.update(tickets).set({ status: 'closed', closedAt: new Date() }).where(eq(tickets.id, ticket.id));
  await reply(`🔒 Tiket ditutup oleh ${closedByTag}. Kanal dihapus 5 detik lagi.`);
  setTimeout(() => { void channel.delete(`tiket ditutup oleh ${closedByTag}`).catch(() => {}); }, 5000);
}

function isStaff(member: Member | null, config: TicketCfg): boolean {
  if (!member) return false;
  const perms = (member as any).permissions;
  if (perms && typeof perms.has === 'function' && perms.has(0x00000020n)) return true;
  return Boolean(config.staffRoleId && (member.roles as any)?.has?.(config.staffRoleId));
}

const ticketCmd: ModuleCommand = {
  name: 'ticket',
  description: 'Kelola tiket support: open, close, add',
  args: [
    { name: 'action', type: 'string' },
    { name: 'user', type: 'user' },
    { name: 'subject', type: 'string', rest: true },
  ],
  declare: (): any => ({
    name: 'ticket',
    description: 'Kelola tiket support',
    options: [
      { name: 'open', description: 'Buka tiket baru', type: 1, options: [
        { name: 'subject', description: 'Subjek (kosong = isi lewat form)', type: 3, max_length: 200, required: false },
      ]},
      { name: 'close', description: 'Tutup tiket (di dalam kanal tiket)', type: 1 },
      { name: 'add', description: 'Tambahkan user ke tiket (staf)', type: 1, options: [
        { name: 'user', description: 'User yang ditambahkan', type: 6, required: true },
      ]},
    ],
  }),
  async run(ctx, args) {
    if (!ctx.guild || !ctx.member) return ctx.reply('❌ Command ini hanya untuk server.');
    const config = cfg(ctx.config);
    const action = String(args.action ?? '').toLowerCase();

    if (action === 'open') {
      const subject = String(args.subject ?? '').trim();
      if (!subject) {
        return ctx.reply('❌ Isi subjek tiket: `/ticket open subject:Masalah saya`');
      }
      return createTicket(
        { client: ctx.client, botId: ctx.botId, guild: ctx.guild, config: ctx.config },
        ctx.member, subject, (s) => ctx.reply(s));
    }

    if (action === 'close') {
      if (!ctx.channel || !('send' in ctx.channel)) return ctx.reply('❌ Pakai command ini di dalam kanal tiket.');
      const ticket = await findOpenByChannel(ctx.botId, ctx.guild.id, ctx.channel.id);
      if (!ticket) return ctx.reply('❌ Channel ini bukan kanal tiket aktif.');
      if (ticket.discordUserId !== ctx.user.id && !isStaff(ctx.member, config)) {
        return ctx.reply('❌ Hanya pemilik tiket atau staf yang bisa menutup.');
      }
      return closeTicket(
        { client: ctx.client, botId: ctx.botId, guild: ctx.guild, config: ctx.config },
        ctx.channel, ctx.user.tag, (s) => ctx.reply(s));
    }

    if (action === 'add') {
      if (!isStaff(ctx.member, config)) return ctx.reply('❌ Hanya staf yang bisa menambahkan user.');
      if (!ctx.channel || !('send' in ctx.channel)) return ctx.reply('❌ Pakai command ini di dalam kanal tiket.');
      const ticket = await findOpenByChannel(ctx.botId, ctx.guild.id, ctx.channel.id);
      if (!ticket) return ctx.reply('❌ Channel ini bukan kanal tiket aktif.');
      const target = args.user as Member | null;
      if (!target) return ctx.reply('❌ User tidak ditemukan.');
      await (ctx.channel as any).permissionOverwrites
        .edit(target.id, { view_channel: true, send_messages: true })
        .catch((e: unknown) => recordError(ctx.botId, e));
      return ctx.reply(`✅ <@${target.id}> ditambahkan ke tiket.`);
    }

    return ctx.reply('Pakai: `/ticket open [subjek]`, `/ticket close`, `/ticket add @user`.');
  },
};

export const ticketsModule: BotModule = {
  name: 'tickets',
  intents: ['Guilds', 'GuildMessages'],
  commands: [ticketCmd],
  async onInteraction(ctx: ModuleCtx, interaction: any) {
    if (interaction.isButton?.() && interaction.customId === 'ticket:close') {
      const member = interaction.member as Member;
      const ticket = await findOpenByChannel(ctx.botId, ctx.guild.id, interaction.channelId);
      if (!ticket) return void interaction.reply({ content: '❌ Bukan kanal tiket aktif.', ephemeral: true }).catch(() => {});
      if (ticket.discordUserId !== interaction.user.id && !isStaff(member, cfg(ctx.config))) {
        return void interaction.reply({ content: '❌ Hanya pemilik tiket atau staf yang bisa menutup.', ephemeral: true }).catch(() => {});
      }
      return closeTicket(ctx, interaction.channel, interaction.user.tag,
        (s) => interaction.reply({ content: s, ephemeral: true }).catch(() => {}));
    }
    if (interaction.isModalSubmit?.() && interaction.customId === 'ticket:modal') {
      const subject = interaction.fields?.getTextInputValue?.('subject')?.trim() || 'Tanpa subjek';
      const member = interaction.member as Member;
      return createTicket(ctx, member, subject,
        (s) => interaction.reply({ content: s, ephemeral: true }).catch(() => {}));
    }
  },
};

export { openCount, findOpenByChannel };