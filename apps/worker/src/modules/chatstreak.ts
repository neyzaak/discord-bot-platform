import {
  GatewayIntentBits, SlashCommandBuilder,
  type APIEmbed, type GuildMember, type Message,
} from 'discord.js';
import { and, desc, eq } from 'drizzle-orm';
import { db, bots, guildMembers, recordError } from '@platform/core';
import type { BotModule, ModuleCommand, ModuleCtx } from './types';

const ACCENT = 0xffd700;
const DAY_MS = 24 * 3600 * 1000;
const TARGET_BOT_NAME = 'Bot Geng Sulawesi';

const memberKey = (botId: number, guildId: string, userId: string) =>
  and(eq(guildMembers.botId, botId), eq(guildMembers.discordGuildId, guildId), eq(guildMembers.discordUserId, userId));

async function getBotName(botId: number): Promise<string | null> {
  const [row] = await db.select({ name: bots.name }).from(bots).where(eq(bots.id, botId));
  return row?.name ?? null;
}

async function onChat(ctx: ModuleCtx, message: Message): Promise<void> {
  if (message.author.bot) return;

  const botName = await getBotName(ctx.botId);
  if (botName !== TARGET_BOT_NAME) return;

  const now = Date.now();
  const [row] = await db.select().from(guildMembers).where(memberKey(ctx.botId, message.guild.id, message.author.id));
  const lastChat = row?.lastChatAt?.getTime() ?? 0;

  if (now - lastChat < DAY_MS) {
    // Same day, no streak change
    await db.update(guildMembers)
      .set({ lastChatAt: new Date(now) })
      .where(memberKey(ctx.botId, message.guild.id, message.author.id));
    return;
  }

  const since = lastChat ? now - lastChat : DAY_MS;
  const streak = since < 2 * DAY_MS ? Math.min((row?.chatStreak ?? 0) + 1, 9999) : 1;

  await db.insert(guildMembers)
    .values({ botId: ctx.botId, discordGuildId: message.guild.id, discordUserId: message.author.id, chatStreak: streak, lastChatAt: new Date(now) })
    .onConflictDoUpdate({
      target: [guildMembers.botId, guildMembers.discordGuildId, guildMembers.discordUserId],
      set: { chatStreak: streak, lastChatAt: new Date(now) },
    });
}

async function streakEmbed(botId: number, guildId: string, targetUserId: string, targetTag: string): Promise<APIEmbed> {
  const [row] = await db.select().from(guildMembers).where(memberKey(botId, guildId, targetUserId));
  const streak = row?.chatStreak ?? 0;
  const lastChat = row?.lastChatAt ? `<t:${Math.floor(row.lastChatAt.getTime() / 1000)}:R>` : 'Belum pernah';

  return {
    title: `🔥 Chat Streak ${targetTag}`,
    color: ACCENT,
    fields: [
      { name: 'Streak Saat Ini', value: `**${streak}** / 9999 hari`, inline: true },
      { name: 'Terakhir Chat', value: lastChat, inline: true },
    ],
    footer: { text: 'Chat setiap hari untuk mempertahankan streak!' },
  };
}

const streak: ModuleCommand = {
  name: 'chatstreak', description: 'Lihat streak chat harian kamu / user lain', args: [{ name: 'user', type: 'user' }],
  buildSlash: () => new SlashCommandBuilder().setName('chatstreak').setDescription('Lihat streak chat harian')
    .addUserOption((o) => o.setName('user').setDescription('User (kosong = dirimu)')).toJSON(),
  async execute(ctx, args) {
    if (!ctx.guild) return ctx.reply('❌ Hanya di server.');
    const target = (args.user as GuildMember | null)?.user ?? ctx.user;
    await ctx.reply({ embeds: [await streakEmbed(ctx.botId, ctx.guild.id, target.id, target.tag)] });
  },
};

const streakLeaderboard: ModuleCommand = {
  name: 'chatleaderboard', description: 'Top 10 streak chat server', args: [],
  buildSlash: () => new SlashCommandBuilder().setName('chatleaderboard').setDescription('Top 10 streak chat server').toJSON(),
  async execute(ctx) {
    if (!ctx.guild) return ctx.reply('❌ Hanya di server.');
    const botName = await getBotName(ctx.botId);
    if (botName !== TARGET_BOT_NAME) return ctx.reply('❌ Fitur ini hanya untuk Bot Geng Sulawesi.');

    const rows = await db.select().from(guildMembers)
      .where(and(eq(guildMembers.botId, ctx.botId), eq(guildMembers.discordGuildId, ctx.guild.id)))
      .orderBy(desc(guildMembers.chatStreak)).limit(10);

    if (rows.length === 0) return ctx.reply('Belum ada data streak chat. Chat dulu! 💬');

    const lines = rows.map((r, i) => {
      const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `**${i + 1}.**`;
      return `${medal} <@${r.discordUserId}> — 🔥 **${r.chatStreak}** hari`;
    });

    await ctx.reply({
      embeds: [{
        title: '🏆 Leaderboard Chat Streak',
        description: lines.join('\n'),
        color: ACCENT,
        footer: { text: 'Hanya untuk Bot Geng Sulawesi' },
      }],
    });
  },
};

export const chatStreakModule: BotModule = {
  name: 'chatstreak',
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages],
  commands: [streak, streakLeaderboard],
  async onMessage(ctx: ModuleCtx, message: Message) {
    await onChat(ctx, message);
  },
};