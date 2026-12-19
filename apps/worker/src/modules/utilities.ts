import { sanitizeText } from '@platform/core';
import type { BotModule, CommandContext, ModuleCommand, Member, Guild } from './types';
import { createUserOption, type CommandDeclareOptions } from 'seyfert';

const ACCENT = 0x5865f2;

function userOpt() {
  return createUserOption({
    name: 'user',
    description: 'User (kosong = dirimu)',
    required: false,
  });
}

const ping: ModuleCommand = {
  name: 'ping',
  description: 'Cek latensi bot',
  args: [],
  declare: (): CommandDeclareOptions => ({
    name: 'ping',
    description: 'Cek latensi bot',
  }),
  async run(ctx: CommandContext) {
    await ctx.reply(`🏓 Pong! Latensi gateway: \`${ctx.client.latency}\` ms`);
  },
};

const avatar: ModuleCommand = {
  name: 'avatar',
  description: 'Tampilkan avatar user',
  args: [{ name: 'user', type: 'user' }],
  declare: (): CommandDeclareOptions => ({
    name: 'avatar',
    description: 'Tampilkan avatar user',
  }),
  async run(ctx, args) {
    const user = (args.user as any)?.user ?? ctx.user;
    await ctx.reply({
      embeds: [{
        title: `Avatar ${sanitizeText(user.tag)}`,
        image: { url: user.avatarURL({ size: 1024, extension: 'png' }) },
        color: ACCENT,
      }],
    });
  },
};

const userinfo: ModuleCommand = {
  name: 'userinfo',
  description: 'Info user',
  args: [{ name: 'user', type: 'user' }],
  declare: (): CommandDeclareOptions => ({
    name: 'userinfo',
    description: 'Info user',
  }),
  async run(ctx, args) {
    const member = (args.user as any) ?? ctx.member;
    const user = member?.user ?? ctx.user;
    const fields: Array<{ name: string; value: string; inline?: boolean }> = [
      { name: 'ID', value: user.id, inline: true },
      { name: 'Akun dibuat', value: `<t:${Math.floor(user.createdTimestamp / 1000)}:R>`, inline: true },
    ];
    if (member) {
      fields.push({ name: 'Join server', value: member.joinedTimestamp ? `<t:${Math.floor(member.joinedTimestamp / 1000)}:R>` : '—', inline: true });
      const roleCount = Math.max(0, ((member.roles as any)?.keys?.length ?? 1) - 1);
      fields.push({ name: 'Jumlah role', value: String(roleCount), inline: true });
    }
    await ctx.reply({
      embeds: [{
        title: sanitizeText(user.tag),
        thumbnail: { url: user.avatarURL({ size: 256, extension: 'png' }) },
        fields,
        color: ACCENT,
      }],
    });
  },
};

const serverinfo: ModuleCommand = {
  name: 'serverinfo',
  description: 'Info server',
  args: [],
  declare: (): CommandDeclareOptions => ({
    name: 'serverinfo',
    description: 'Info server',
  }),
  async run(ctx) {
    if (!ctx.guild) return ctx.reply('❌ Hanya di server.');
    const g = ctx.guild;
    const icon = (g as any).iconURL?.({ size: 256, extension: 'png' });
    const memberCount = (g as any).memberCount ?? (await (g as any).members?.list?.()?.then((m: any[]) => m.length) ?? 0);
    const channelCount = (await (g as any).channels?.list?.()?.then((c: any[]) => c.length) ?? 0);
    const roleCount = (await (g as any).roles?.list?.()?.then((r: any[]) => r.length) ?? 0) - 1; // minus @everyone
    await ctx.reply({
      embeds: [{
        title: sanitizeText(g.name),
        ...(icon ? { thumbnail: { url: icon } } : {}),
        fields: [
          { name: 'ID', value: g.id, inline: true },
          { name: 'Owner', value: `<@${g.ownerId}>`, inline: true },
          { name: 'Anggota', value: String(memberCount), inline: true },
          { name: 'Kanal', value: String(channelCount), inline: true },
          { name: 'Role', value: String(roleCount), inline: true },
          { name: 'Dibuat', value: `<t:${Math.floor(g.createdTimestamp / 1000)}:R>`, inline: true },
        ],
        color: ACCENT,
      }],
    });
  },
};

const calc: ModuleCommand = {
  name: 'calc',
  description: 'Kalkulator: + - * / ( ) %',
  args: [{ name: 'expression', type: 'string', rest: true }],
  declare: (): CommandDeclareOptions => ({
    name: 'calc',
    description: 'Kalkulator',
  }),
  async run(ctx, args) {
    const expr = String(args.expression ?? '').trim().slice(0, 100);
    if (!expr) return ctx.reply('Contoh: `!calc (2+3)*4`');
    if (!/^[0-9+\-*/(). %]+$/.test(expr)) return ctx.reply('❌ Hanya angka dan operator + - * / ( ) % yang diizinkan.');
    try {
      const result = Function(`"use strict"; return (${expr});`)() as unknown;
      if (typeof result !== 'number' || !Number.isFinite(result)) throw new Error('hasil tidak valid');
      await ctx.reply(`🧮 \`${expr}\` = \`${result}\``);
    } catch {
      await ctx.reply('❌ Ekspresi tidak bisa dihitung.');
    }
  },
};

const weather: ModuleCommand = {
  name: 'weather',
  description: 'Cuaca kota (sumber: wttr.in)',
  args: [{ name: 'city', type: 'string', rest: true }],
  declare: (): CommandDeclareOptions => ({
    name: 'weather',
    description: 'Cuaca kota',
  }),
  async run(ctx, args) {
    const city = sanitizeText(String(args.city ?? '').trim().slice(0, 64));
    if (!city || !/^[\p{L}\p{N}\s.,-]+$/u.test(city)) return ctx.reply('❌ Sebutkan nama kota, contoh: `!weather Jakarta`');
    try {
      const res = await fetch(`https://wttr.in/${encodeURIComponent(city)}?format=j1`, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json() as {
        current_condition?: Array<{ temp_C: string; FeelsLikeC: string; humidity: string; windspeedKmph: string; weatherDesc?: Array<{ value: string }> }>;
      };
      const c = data.current_condition?.[0];
      if (!c) throw new Error('kosong');
      await ctx.reply({
        embeds: [{
          title: `🌤️ Cuaca: ${city}`,
          description: c.weatherDesc?.[0]?.value ?? '—',
          color: ACCENT,
          fields: [
            { name: 'Suhu', value: `${c.temp_C}°C (terasa ${c.FeelsLikeC}°C)`, inline: true },
            { name: 'Kelembapan', value: `${c.humidity}%`, inline: true },
            { name: 'Angin', value: `${c.windspeedKmph} km/j`, inline: true },
          ],
          footer: { text: 'Sumber: wttr.in' },
        }],
      });
    } catch {
      await ctx.reply('❌ Cuaca tidak tersedia untuk kota itu saat ini.');
    }
  },
};

export const utilitiesModule: BotModule = {
  name: 'utilities',
  intents: ['Guilds', 'GuildMessages'],
  commands: [ping, avatar, userinfo, serverinfo, calc, weather],
};