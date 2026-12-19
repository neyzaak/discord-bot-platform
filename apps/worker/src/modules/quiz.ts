import { and, desc, eq, gt, sql } from 'drizzle-orm';
import { db, botConfigs, guildMembers, logger, recordError } from '@platform/core';
import type { BotModule, CommandContext, ModuleCommand, ModuleCtx, Member, Message } from './types';
import { createStringOption, type CommandDeclareOptions } from 'seyfert';
import type { APIEmbed } from 'seyfert';

const ACCENT = 0x5865f2;
const GREEN = 0x57f287;
const RED = 0xed4245;
const letter = (i: number): string => String.fromCharCode(65 + i);
const fmtNum = (n: number): string => n.toLocaleString('id-ID');
const fmtDuration = (sec: number): string => (sec % 60 === 0 ? `${sec / 60} menit` : `${sec} detik`);

interface QuizQuestion { question: string; choices: string[]; correctIndex: number; explanation: string }

interface QuizCfg {
  enabled: boolean; title: string; pointsName: string;
  timePerQuestionSec: number; pointsPerQuestion: number;
  questionsPerSession: number; mentionRoleId?: string;
}
const cfg = (c: Record<string, unknown>): QuizCfg => c as unknown as QuizCfg;

async function randomQuestion(botId: number, guildId: string): Promise<QuizQuestion | null> {
  const [row] = await db.select({
    q: sql<QuizQuestion | null>`(${botConfigs.data}->'quiz'->'questions')->(floor(random() * jsonb_array_length(${botConfigs.data}->'quiz'->'questions'))::int)`.as('q'),
  }).from(botConfigs)
    .where(and(eq(botConfigs.botId, botId), eq(botConfigs.discordGuildId, guildId)));
  const q = row?.q;
  if (!q || typeof q.question !== 'string' || !Array.isArray(q.choices) || q.choices.length < 2) return null;
  return q;
}

interface QuizSession {
  channelId: string;
  starterId: string;
  questions: QuizQuestion[];
  index: number;
  scores: Map<string, number>;
  names: Map<string, string>;
  answers: Map<string, number>;
  message: Message | null;
  timer: NodeJS.Timeout | null;
  nextTimer: NodeJS.Timeout | null;
  stopped: boolean;
}

const sessions = new Map<string, QuizSession>();
const sessionKey = (botId: number, guildId: string): string => `${botId}:${guildId}`;

function topScores(s: QuizSession, n: number): string {
  return [...s.scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([id, p], i) => `**${i + 1}.** ${s.names.get(id) ?? `<@${id}>`} — ${p} poin`)
    .join('\n');
}

function questionRow(s: QuizSession, q: QuizQuestion): any {
  return {
    type: 1,
    components: q.choices.map((_, i) => ({
      type: 2,
      custom_id: `quiz:${s.index}:${i}`,
      label: letter(i),
      style: 1,
    })),
  };
}

function lockedRow(q: QuizQuestion): any {
  return {
    type: 1,
    components: q.choices.map((_, i) => ({
      type: 2,
      custom_id: `quiz:locked:${i}`,
      label: letter(i),
      style: i === q.correctIndex ? 3 : 4,
      disabled: true,
    })),
  };
}

async function nextQuestion(ctx: ModuleCtx, s: QuizSession): Promise<void> {
  const config = cfg(ctx.config);
  s.index += 1;
  if (s.stopped || s.index >= s.questions.length) return endQuiz(ctx, s, 'kuis selesai 🎉');

  s.answers = new Map();
  const q = s.questions[s.index];
  const timeSec = config.timePerQuestionSec ?? 240;
  const endsAt = Math.floor((Date.now() + timeSec * 1000) / 1000);
  const embed: APIEmbed = {
    title: config.title,
    description: [
      q.question,
      '',
      ...q.choices.map((c, i) => `**${letter(i)}.** ${c}`),
      '',
      `⏳ Waktu menjawab: **${fmtDuration(timeSec)}** (berakhir <t:${endsAt}:R>)`,
    ].join('\n'),
    color: ACCENT,
    footer: { text: `Soal ${s.index + 1}/${s.questions.length} • klik tombol untuk menjawab` },
  };

  const ch = await ctx.client.channels.fetch(s.channelId).catch(() => null);
  if (!ch || !('send' in ch)) return endQuiz(ctx, s, 'kanal tidak tersedia');
  const mention = config.mentionRoleId ? `<@&${config.mentionRoleId}>` : undefined;
  const msg = await (ch as any).send({ content: mention, embeds: [embed], components: [questionRow(s, q)] })
    .catch((e: unknown) => { recordError(ctx.botId, e); return null; });
  if (!msg) return endQuiz(ctx, s, 'gagal mengirim soal');

  s.message = msg;
  s.timer = setTimeout(() => { void reveal(ctx, s).catch((e) => recordError(ctx.botId, e)); }, timeSec * 1000);
}

async function reveal(ctx: ModuleCtx, s: QuizSession): Promise<void> {
  const config = cfg(ctx.config);
  const q = s.questions[s.index];
  const points = config.pointsPerQuestion ?? 100;
  const winners = [...s.answers.entries()].filter(([, c]) => c === q.correctIndex).map(([id]) => id);
  const totalPoints = winners.length * points;

  for (const userId of winners) {
    s.scores.set(userId, (s.scores.get(userId) ?? 0) + points);
    await db.insert(guildMembers)
      .values({ botId: ctx.botId, discordGuildId: ctx.guild.id, discordUserId: userId, quizScore: points })
      .onConflictDoUpdate({
        target: [guildMembers.botId, guildMembers.discordGuildId, guildMembers.discordUserId],
        set: { quizScore: sql`${guildMembers.quizScore} + ${points}` },
      }).catch((e) => recordError(ctx.botId, e));
  }

  const lines: string[] = [q.question, ''];
  lines.push(...q.choices.map((c, i) => `**${letter(i)}.** ${c}`));
  lines.push('', '⏰ **Waktu habis!**');
  if (winners.length > 0) {
    const mentions = winners.map((id) => `<@${id}>`).join(', ');
    lines.push(`🎉 Selamat kepada ${mentions} telah menjawab dengan benar dan mendapatkan **${fmtNum(totalPoints)} ${config.pointsName}**!`);
  } else {
    lines.push('😔 Tidak ada yang menjawab dengan benar.');
  }
  lines.push(`Jawaban yang benar adalah **${letter(q.correctIndex)}. ${q.choices[q.correctIndex]}**.`);
  if (q.explanation) lines.push(`💡 **Penjelasan:** *${q.explanation}*`);

  const msg = s.message;
  s.message = null;
  logger.info({ botId: ctx.botId, index: s.index, adaMsg: !!msg }, 'reveal: mulai');
  if (msg) {
    await msg.edit({
      embeds: [{
        title: config.title,
        description: lines.join('\n').slice(0, 4000),
        color: winners.length > 0 ? GREEN : RED,
        footer: { text: `Soal ${s.index + 1}/${s.questions.length}` },
      }],
      components: [lockedRow(q)],
    }).then(() => logger.info({ botId: ctx.botId }, 'reveal: edit berhasil'))
      .catch((e) => logger.error({ botId: ctx.botId, err: e instanceof Error ? e.message : String(e) }, 'reveal: edit GAGAL'));
  }

  if (s.timer) clearTimeout(s.timer);
  if (s.nextTimer) clearTimeout(s.nextTimer);
  s.stopped = true;
  sessions.delete(sessionKey(ctx.botId, ctx.guild.id));
}

async function endQuiz(ctx: ModuleCtx, s: QuizSession, reason: string): Promise<void> {
  if (s.timer) clearTimeout(s.timer);
  if (s.nextTimer) clearTimeout(s.nextTimer);
  s.stopped = true;
  sessions.delete(sessionKey(ctx.botId, ctx.guild.id));

  const board = topScores(s, 5);
  const embed: APIEmbed = {
    title: `🏁 ${cfg(ctx.config).title} — Selesai`,
    description: `Alasan: ${reason}`,
    color: ACCENT,
    fields: [{ name: 'Skor Akhir (top 5)', value: board || 'Tidak ada jawaban benar — coba lagi!' }],
  };
  const ch = await ctx.client.channels.fetch(s.channelId).catch(() => null);
  if (ch && 'send' in ch) await (ch as any).send({ embeds: [embed] }).catch(() => {});
}

async function startQuiz(
  ctx: ModuleCtx, channel: any, starter: Member,
  reply: (s: string) => Promise<unknown>,
): Promise<void> {
  const key = sessionKey(ctx.botId, ctx.guild.id);
  if (sessions.has(key)) { await reply('❌ Masih ada kuis berjalan di server ini. `/quiz stop` dulu.'); return; }

  const q = await randomQuestion(ctx.botId, ctx.guild.id);
  if (!q) { await reply('❌ Belum ada soal. Tambahkan soal lewat dashboard (modul Quiz), lalu Save.'); return; }
  const questions = [q];
  const session: QuizSession = {
    channelId: channel.id, starterId: starter.id, questions, index: -1,
    scores: new Map(), names: new Map(), answers: new Map(),
    message: null, timer: null, nextTimer: null, stopped: false,
  };
  sessions.set(key, session);
  await nextQuestion(ctx, session);
}

const quizCmd: ModuleCommand = {
  name: 'quiz',
  description: 'Kuis interaktif: start, stop, leaderboard',
  args: [{ name: 'action', type: 'string' }, { name: 'rest', type: 'string', rest: true }],
  declare: (): any => ({
    name: 'quiz',
    description: 'Kuis interaktif',
    options: [
      { name: 'start', description: 'Mulai kuis di channel ini', type: 1 },
      { name: 'stop', description: 'Hentikan kuis berjalan', type: 1 },
      { name: 'leaderboard', description: 'Top 10 skor kuis sepanjang masa', type: 1 },
    ],
  }),
  async run(ctx, args) {
    if (!ctx.guild || !ctx.member) return ctx.reply('❌ Command ini hanya untuk server.');
    const action = String(args.action ?? 'start').toLowerCase();
    const key = sessionKey(ctx.botId, ctx.guild.id);
    const modCtx: ModuleCtx = { client: ctx.client, botId: ctx.botId, guild: ctx.guild, config: ctx.config };

    if (action === 'start') {
      if (!ctx.channel || !('send' in ctx.channel)) return ctx.reply('❌ Pakai command ini di channel teks server.');
      return startQuiz(modCtx, ctx.channel, ctx.member, (s) => ctx.reply(s));
    }

    if (action === 'stop') {
      const s = sessions.get(key);
      if (!s) return ctx.reply('❌ Tidak ada kuis berjalan.');
      if (s.starterId !== ctx.user.id) {
        const perms = (ctx.member as any).permissions;
        if (!perms || typeof perms.has !== 'function' || !perms.has(0x00000020n)) {
          return ctx.reply('❌ Hanya pemandu kuis atau izin Manage Server yang bisa menghentikan.');
        }
      }
      await endQuiz(modCtx, s, `dihentikan oleh ${ctx.user.tag}`);
      return ctx.reply('🏁 Kuis dihentikan.');
    }

    if (action === 'leaderboard') {
      const rows = await db.select().from(guildMembers)
        .where(and(
          eq(guildMembers.botId, ctx.botId),
          eq(guildMembers.discordGuildId, ctx.guild.id),
          gt(guildMembers.quizScore, 0),
        ))
        .orderBy(desc(guildMembers.quizScore)).limit(10);
      if (rows.length === 0) return ctx.reply('Belum ada skor kuis. Main `/quiz start` dulu!');
      const lines = rows.map((r, i) => `**${i + 1}.** <@${r.discordUserId}> — ${r.quizScore} poin`);
      return ctx.reply({ embeds: [{ title: '🏆 Leaderboard Kuis', description: lines.join('\n'), color: ACCENT }] });
    }

    return ctx.reply('Pakai: `/quiz start`, `/quiz stop`, `/quiz leaderboard`.');
  },
};

export const quizModule: BotModule = {
  name: 'quiz',
  intents: ['Guilds', 'GuildMessages'],
  commands: [quizCmd],
  async onInteraction(ctx: ModuleCtx, interaction: any) {
    if (!interaction.isButton?.() || !interaction.channelId) return;
    const m = interaction.customId?.match(/^quiz:(\d+):(\d+)$/);
    if (!m) return;

    const s = sessions.get(sessionKey(ctx.botId, ctx.guild.id));
    if (!s || s.channelId !== interaction.channelId) return;
    const qIdx = Number(m[1]);
    if (qIdx !== s.index || !s.message) return;

    const choice = Number(m[2]);
    const q = s.questions[s.index];
    if (choice < 0 || choice >= q.choices.length) return;

    if (s.answers.has(interaction.user.id)) {
      return void interaction.reply({ content: '⚠️ Kamu sudah menjawab soal ini.', ephemeral: true }).catch(() => {});
    }
    s.answers.set(interaction.user.id, choice);
    s.names.set(interaction.user.id, interaction.user.tag);
    await interaction.reply({ content: '📩 Jawaban tercatat. Tunggu waktu habis!', ephemeral: true }).catch(() => {});
  },
};

export { sessions, sessionKey, randomQuestion, letter, fmtNum, fmtDuration };