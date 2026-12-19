import { and, desc, eq } from 'drizzle-orm';
import { db, guildMembers, recordError, redis, renderTemplate } from '@platform/core';
import type { BotModule, ModuleCommand, ModuleCtx, Member, APIEmbed, Message } from './types';

const ACCENT = 0x57f287;
const xpForLevel = (level: number): number => 100 * level * level;
const levelForXp = (xp: number): number => Math.floor(Math.sqrt(xp / 100));

interface LevelCfg {
  enabled: boolean; xpMin: number; xpMax: number; cooldownSec: number;
  announceChannelId: string; levelUpMessage: string;
  roleRewards: Array<{ level: number; roleId: string }>;
}
const cfg = (c: Record<string, unknown>): LevelCfg => c as unknown as LevelCfg;

const memberKey = (botId: number, guildId: string, userId: string) =>
  and(eq(guildMembers.botId, botId), eq(guildMembers.discordGuildId, guildId), eq(guildMembers.discordUserId, userId));

async function grantLevelUp(ctx: ModuleCtx, member: Member, newLevel: number): Promise<void> {
  const config = cfg(ctx.config);
  for (const r of config.roleRewards ?? []) {
    if (newLevel >= r.level) {
      const roles = member.roles as any;
      if (roles && typeof roles.has === 'function' && !roles.has(r.roleId)) {
        await member.roles.add(r.roleId).catch((e: unknown) => recordError(ctx.botId, e));
      }
    }
  }
  if (config.announceChannelId) {
    const ch = await ctx.client.channels.fetch(config.announceChannelId).catch(() => null);
    if (ch && 'send' in ch) {
      await (ch as any).send({
        content: renderTemplate(config.levelUpMessage, { user: `<@${member.id}>`, level: String(newLevel) }),
        allowedMentions: { parse: [], users: [member.id] },
      }).catch((e: unknown) => recordError(ctx.botId, e));
    }
  }
}

async function addXp(ctx: ModuleCtx, message: Message): Promise<void> {
  const config = cfg(ctx.config);
  const member = message.member;
  const guild = (message as any).guild;
  if (!guild || !member || member.user.bot) return;

  const cdKey = `xp:${ctx.botId}:${guild.id}:${member.id}`;
  const fresh = await redis.set(cdKey, '1', 'EX', Math.max(1, config.cooldownSec ?? 60), 'NX').catch(() => 'OK');
  if (fresh !== 'OK') return;

  const gain = config.xpMin + Math.floor(Math.random() * Math.max(1, (config.xpMax ?? config.xpMin) - config.xpMin + 1));
  const [row] = await db.select().from(guildMembers).where(memberKey(ctx.botId, guild.id, member.id));
  const newXp = (row?.xp ?? 0) + gain;
  const newLevel = levelForXp(newXp);

  await db.insert(guildMembers)
    .values({ botId: ctx.botId, discordGuildId: guild.id, discordUserId: member.id, xp: newXp, level: newLevel, lastXpAt: new Date() })
    .onConflictDoUpdate({
      target: [guildMembers.botId, guildMembers.discordGuildId, guildMembers.discordUserId],
      set: { xp: newXp, level: newLevel, lastXpAt: new Date() },
    });

  if (newLevel > (row?.level ?? 0)) await grantLevelUp(ctx, member, newLevel);
}

async function rankEmbed(botId: number, guildId: string, targetUserId: string, targetTag: string): Promise<APIEmbed> {
  const [row] = await db.select().from(guildMembers).where(memberKey(botId, guildId, targetUserId));
  const xp = row?.xp ?? 0;
  const level = levelForXp(xp);
  const cur = xpForLevel(level);
  const next = xpForLevel(level + 1);
  const filled = Math.round(10 * ((xp - cur) / Math.max(1, next - cur)));
  const bar = '█'.repeat(Math.max(0, Math.min(10, filled))) + '░'.repeat(10 - Math.max(0, Math.min(10, filled)));
  return {
    title: `📊 Rank ${targetTag}`,
    color: ACCENT,
    fields: [
      { name: 'Level', value: String(level), inline: true },
      { name: 'XP', value: `${xp} / ${next}`, inline: true },
      { name: 'Progres', value: `\`${bar}\``, inline: false },
    ],
  };
}

const rank: ModuleCommand = {
  name: 'rank',
  description: 'Lihat rank XP kamu / user lain',
  args: [{ name: 'user', type: 'user' }],
  declare: (): any => ({
    name: 'rank',
    description: 'Lihat rank XP',
    options: [
      { name: 'user', description: 'User (kosong = dirimu)', type: 6, required: false },
    ],
  }),
  async run(ctx, args) {
    if (!ctx.guild) return ctx.reply('❌ Hanya di server.');
    const target = (args.user as any)?.user ?? ctx.user;
    await ctx.reply({ embeds: [await rankEmbed(ctx.botId, ctx.guild.id, target.id, target.tag)] });
  },
};

const leaderboard: ModuleCommand = {
  name: 'leaderboard',
  description: 'Top 10 XP server',
  args: [],
  declare: (): any => ({
    name: 'leaderboard',
    description: 'Top 10 XP server',
  }),
  async run(ctx) {
    if (!ctx.guild) return ctx.reply('❌ Hanya di server.');
    const rows = await db.select().from(guildMembers)
      .where(and(eq(guildMembers.botId, ctx.botId), eq(guildMembers.discordGuildId, ctx.guild.id)))
      .orderBy(desc(guildMembers.xp)).limit(10);
    if (rows.length === 0) return ctx.reply('Belum ada data XP. Chat dulu! 💬');
    const lines = rows.map((r, i) => `**${i + 1}.** <@${r.discordUserId}> — Lv ${r.level} (${r.xp} XP)`);
    await ctx.reply({ embeds: [{ title: '🏆 Leaderboard XP', description: lines.join('\n'), color: ACCENT }] });
  },
};

export const levelingModule: BotModule = {
  name: 'leveling',
  intents: ['Guilds', 'GuildMessages'],
  commands: [rank, leaderboard],
  async onMessage(ctx: ModuleCtx, message: Message) {
    await addXp(ctx, message);
  },
};