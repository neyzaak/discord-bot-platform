import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { and, eq, sql } from 'drizzle-orm';
import { botConfigs, db, logger, quotesConfigSchema, recordError, redis } from '@platform/core';
import type { BotModule, CommandContext, ModuleCommand, ModuleCtx, ComponentInteraction, Message, Client } from './types';
import { AttachmentBuilder } from 'seyfert';
import latarBase64 from '../../assets/latar-quotes.png';

type QuotesCfg = ReturnType<typeof quotesConfigSchema.parse>;
type Quote = QuotesCfg['quotes'][number];

interface CardState {
  text: string;
  author: string;
  imageUrl: string;
  pos: 'kiri' | 'kanan';
  size: 'kecil' | 'sedang' | 'besar';
  font: 'poppins' | 'playfair';
}

const W = 1200, H = 675;
const TEXT_PX = { kecil: 40, sedang: 52, besar: 64 } as const;
const ORDER = {
  pos: ['kiri', 'kanan'] as const,
  size: ['kecil', 'sedang', 'besar'] as const,
  font: ['poppins', 'playfair'] as const,
};
const ASSET_DIRS = ['../../assets/', './assets/'].map((p) => fileURLToPath(new URL(p, import.meta.url)));
const asset = (name: string) => ASSET_DIRS.map((d) => join(d, name)).find(existsSync) ?? '';

let canvasMod: typeof import('@napi-rs/canvas') | null | undefined;
type CardImage = Awaited<ReturnType<NonNullable<typeof canvasMod>['loadImage']>>;
let bgImage: CardImage | null | undefined;

async function getCanvas() {
  if (canvasMod !== undefined) return canvasMod;
  try {
    canvasMod = await import('@napi-rs/canvas');
    for (const [file, family] of [['fonts/Poppins-SemiBold.ttf', 'Poppins'], ['fonts/PlayfairDisplay-SemiBold.ttf', 'Playfair']] as const) {
      const p = asset(file);
      if (!p) { logger.warn({ file }, 'font quotes tidak ditemukan — pakai sans-serif'); continue; }
      try {
        canvasMod.GlobalFonts.registerFromPath(p, family);
      } catch (e) { logger.warn({ err: e, file }, 'gagal daftar font'); }
    }
  } catch (e) {
    logger.warn({ err: e }, 'canvas tidak tersedia — /quote nonaktif');
    canvasMod = null;
  }
  return canvasMod;
}

async function getBg(c: NonNullable<typeof canvasMod>): Promise<CardImage | null> {
  if (bgImage !== undefined) return bgImage;
  try { bgImage = await c.loadImage(Buffer.from(latarBase64, 'base64')); }
  catch (e) { logger.warn({ err: e }, 'latar quotes gagal dimuat — pakai warna solid'); bgImage = null; }
  return bgImage;
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const nextOf = <T extends string>(arr: readonly T[], cur: T): T => arr[(arr.indexOf(cur) + 1) % arr.length]!;

function wibNow(): Date { return new Date(Date.now() + 7 * 3_600_000); }
function wibDayIndex(): number { return Math.floor((Date.now() + 7 * 3_600_000) / 86_400_000); }

const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const tanggalId = (d: Date): string => `${d.getUTCDate()} ${BULAN[d.getUTCMonth()]} ${d.getUTCFullYear()}`;

function wrapText(ctx: { measureText: (t: string) => { width: number } }, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const cand = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(cand).width > maxW) { out.push(line); line = word; }
      else line = cand;
    }
    if (line) out.push(line);
  }
  return out.length ? out : ['…'];
}

async function renderCard(botName: string, cfg: QuotesCfg, st: CardState): Promise<Buffer> {
  const c = await getCanvas();
  if (!c) throw new Error('canvas tidak tersedia');
  const canvas = c.createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  const zones = {
    kiri: { x: 0, w: 400, tx: 440, tw: 700 },
    kanan: { x: 800, w: 400, tx: 60, tw: 700 },
  };
  const z = zones[st.pos];
  const bgImg = await getBg(c);

  ctx.fillStyle = '#0e1424';
  ctx.fillRect(0, 0, W, H);
  if (bgImg) {
    const s = Math.max(W / bgImg.width, H / bgImg.height);
    const dw = bgImg.width * s, dh = bgImg.height * s;
    ctx.drawImage(bgImg, (W - dw) / 2, (H - dh) / 2, dw, dh);
    const veil = ctx.createLinearGradient(0, 0, W, H);
    veil.addColorStop(0, 'rgba(6,10,22,0.38)');
    veil.addColorStop(1, 'rgba(6,10,22,0.58)');
    ctx.fillStyle = veil;
    ctx.fillRect(0, 0, W, H);
  }

  if (st.imageUrl) {
    const photo = await c.loadImage(st.imageUrl).catch((e) => { logger.warn({ err: e }, 'quotes: foto gagal dimuat'); return null; });
    if (photo) {
      const scale = Math.max(z.w / photo.width, H / photo.height);
      const dw = photo.width * scale, dh = photo.height * scale;
      ctx.save();
      ctx.beginPath(); ctx.rect(z.x, 0, z.w, H); ctx.clip();
      ctx.drawImage(photo, z.x + (z.w - dw) / 2, (H - dh) / 2, dw, dh);
      ctx.restore();

      const scrim = ctx.createLinearGradient(0, 0, 0, H);
      scrim.addColorStop(0, 'rgba(4,7,16,0.30)');
      scrim.addColorStop(1, 'rgba(4,7,16,0.55)');
      ctx.fillStyle = scrim;
      ctx.fillRect(z.x, 0, z.w, H);

      const edge = st.pos === 'kiri' ? z.x + z.w : z.x;
      const dir = st.pos === 'kiri' ? 1 : -1;
      const fade = ctx.createLinearGradient(edge, 0, edge + dir * 220, 0);
      fade.addColorStop(0, 'rgba(14,20,36,0)');
      fade.addColorStop(1, 'rgba(14,20,36,1)');
      ctx.fillStyle = fade;
      ctx.fillRect(Math.min(edge, edge + dir * 220), 0, 220, H);
    }
  }

  const now = wibNow();
  const jam = `${String(now.getUTCHours()).padStart(2, '0')}.${String(now.getUTCMinutes()).padStart(2, '0')}`;
  ctx.textAlign = 'left';
  ctx.font = '600 20px "Poppins", sans-serif';
  ctx.fillStyle = 'rgba(226,232,240,0.75)';
  ctx.fillText(`${botName}  ·  ${jam}`, 48, 56);

  ctx.textAlign = 'right';
  ctx.font = '600 22px "Poppins", sans-serif';
  ctx.fillStyle = 'rgba(203,213,225,0.85)';
  ctx.fillText(tanggalId(now), W - 48, 56);

  const fam = st.font === 'playfair' ? 'Playfair' : 'Poppins';
  const fontStr = (px: number) => `600 ${px}px "${fam}", sans-serif`;

  let px = TEXT_PX[st.size];
  let lines: string[] = [];
  const maxTextH = H - 290;
  for (;;) {
    ctx.font = fontStr(px);
    lines = wrapText(ctx, st.text, z.tw);
    if (lines.length * px * 1.3 <= maxTextH || px <= 20) break;
    px -= 2;
  }

  const lh = px * 1.3;
  let y = H / 2 - (lines.length * lh) / 2 + px;

  ctx.save();
  ctx.globalAlpha = 0.22;
  ctx.fillStyle = '#818cf8';
  ctx.font = fontStr(Math.round(px * 2.2));
  ctx.textAlign = 'left';
  ctx.fillText('“', z.tx, y - px * 1.2);
  ctx.restore();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#f8fafc';
  ctx.font = fontStr(px);
  for (const line of lines) {
    ctx.fillText(line, z.tx, y);
    y += lh;
  }

  if (st.author) {
    ctx.font = `600 ${Math.round(px * 0.46)}px "Poppins", sans-serif`;
    ctx.fillStyle = 'rgba(165,180,252,0.95)';
    ctx.fillText(`— ${st.author}`, z.tx, y + px * 0.45);
  }

  const wm = cfg.watermark.replace(/[\u3164\u200B\uFEFF]/g, '').trim() || 'Geng Sulawesi Quote';
  ctx.textAlign = st.pos === 'kiri' ? 'left' : 'right';
  ctx.font = '600 22px "Poppins", sans-serif';
  ctx.fillStyle = 'rgba(148,163,184,0.75)';
  ctx.fillText(wm, st.pos === 'kiri' ? 48 : W - 48, H - 40);

  return canvas.toBuffer('image/png');
}

function buttons(st: CardState) {
  const row1 = [
    { type: 2, custom_id: 'q:pos', style: 2, label: `Posisi Foto: ${cap(st.pos)}` },
    { type: 2, custom_id: 'q:size', style: 2, label: `Ukuran Teks: ${cap(st.size)}` },
    { type: 2, custom_id: 'q:font', style: 2, label: `Font: ${st.font === 'playfair' ? 'Playfair' : 'Poppins'}` },
  ];
  const row2 = [
    { type: 2, custom_id: 'q:rev', style: 1, label: 'Revisi Tulisan' },
    { type: 2, custom_id: 'q:reset', style: 2, label: 'Reset Tampilan' },
  ];
  return [
    { type: 1, components: row1 },
    { type: 1, components: row2 },
  ];
}

async function cardPayload(botName: string, cfg: QuotesCfg, st: CardState) {
  const png = await renderCard(botName, cfg, st);
  return { files: [new AttachmentBuilder({ filename: 'quote.png' }).setFile('buffer', png)], components: buttons(st) };
}

function stateFrom(cfg: QuotesCfg, q: Quote): CardState {
  return { text: q.text, author: q.author, imageUrl: q.imageUrl, pos: cfg.photoPosition, size: cfg.textSize, font: cfg.font };
}

const stateKey = (botId: number, msgId: string) => `qmsg:${botId}:${msgId}`;
async function loadState(botId: number, msgId: string): Promise<CardState | null> {
  const raw = await redis.get(stateKey(botId, msgId)).catch(() => null);
  if (!raw) return null;
  try {
    const st = JSON.parse(raw) as CardState;
    if ((st.pos as string) === 'tengah') st.pos = 'kiri';
    return st;
  } catch { return null; }
}
async function saveState(botId: number, msgId: string, st: CardState): Promise<void> {
  await redis.set(stateKey(botId, msgId), JSON.stringify(st), 'EX', 7 * 86_400).catch(() => {});
}

async function loadCfg(botId: number, guildId: string): Promise<QuotesCfg> {
  const [row] = await db.select({
    cfg: sql<Record<string, unknown> | null>`(${botConfigs.data} -> 'quotes') #- '{quotes}'`,
  }).from(botConfigs).where(and(eq(botConfigs.botId, botId), eq(botConfigs.discordGuildId, guildId)));
  return quotesConfigSchema.parse((row?.cfg ?? {}) as Record<string, unknown>);
}

async function pickQuote(botId: number, guildId: string, dayIndex?: number): Promise<Quote | null> {
  const arr = sql`${botConfigs.data}->'quotes'->'quotes'`;
  const idx = dayIndex === undefined
    ? sql`floor(random() * NULLIF(jsonb_array_length(${arr}), 0))::int`
    : sql`((${dayIndex}::int) % NULLIF(jsonb_array_length(${arr}), 0))::int`;
  const [row] = await db.select({ q: sql<Quote | null>`(${arr})->${idx}`.as('q') })
    .from(botConfigs).where(and(eq(botConfigs.botId, botId), eq(botConfigs.discordGuildId, guildId)));
  const q = row?.q;
  if (!q || typeof q.text !== 'string' || !q.text.trim()) return null;
  return { text: q.text, author: typeof q.author === 'string' ? q.author : '', imageUrl: typeof q.imageUrl === 'string' ? q.imageUrl : '' };
}

function stateFor(botId: number, msg: Message, cfg: QuotesCfg): Promise<CardState> {
  return loadState(botId, msg.id).then((st) => st ?? stateFrom(cfg, {
    text: 'Kutipan hari ini', author: '', imageUrl: '',
  }));
}

const quoteCommand: ModuleCommand = {
  name: 'quote',
  description: 'Kirim kartu kutipan (kosongkan teks = pilih dari bank kutipan)',
  defer: true,
  args: [{ name: 'teks', type: 'string', rest: true }],
  declare: (): any => ({
    name: 'quote',
    description: 'Kirim kartu kutipan',
    options: [
      { name: 'teks', description: 'Teks kutipan — pisahkan penulis dengan " | "', type: 3, max_length: 300, required: false },
    ],
  }),
  async run(ctx, args) {
    if (!ctx.guild) return ctx.reply('❌ Hanya di server.');
    if (!(await getCanvas())) return ctx.reply('❌ Render gambar tidak tersedia di server ini.');
    const cfg = ctx.config as unknown as QuotesCfg;

    const raw = String(args.teks ?? '').trim();
    const [teks, penulis] = raw.split('|').map((s) => s.trim());
    const q: Quote | null = teks
      ? { text: teks.slice(0, 300), author: (penulis || '').slice(0, 64), imageUrl: '' }
      : await pickQuote(ctx.botId, ctx.guild.id);
    if (!q) return ctx.reply('❌ Belum ada kutipan di bank. Tambahkan di dashboard → Quotes, atau `/quote teks:...`.');

    const ch = ctx.channel;
    if (!ch || !('send' in ch)) return ctx.reply('❌ Kanal ini tidak bisa dikirimi pesan.');

    const st = stateFrom(cfg, q);
    const botName = (ctx.client as any).user?.username ?? 'Bot';
    const msg = await (ch as any).send(await cardPayload(botName, cfg, st));
    await saveState(ctx.botId, msg.id, st);

    if (ctx.sourceMessage) {
      await ctx.sourceMessage.delete().catch(() => {});
      return;
    }
    return ctx.reply('✅ Kartu kutipan dikirim.');
  },
};

async function tick(client: Client, botId: number): Promise<void> {
  const now = wibNow();
  const hour = now.getUTCHours();
  const dateKey = now.toISOString().slice(0, 10);

  const guilds = await (client as any).guilds.list().catch(() => []);
  for (const guild of guilds) {
    try {
      const cfg = await loadCfg(botId, guild.id);
      if (!cfg.enabled || !cfg.daily || !cfg.channelId) continue;
      if (cfg.scheduleHour !== hour) continue;

      const q = await pickQuote(botId, guild.id, wibDayIndex());
      if (!q) continue;

      const once = await redis.set(`qsent:${botId}:${guild.id}:${dateKey}`, '1', 'EX', 129_600, 'NX');
      if (once !== 'OK') continue;

      const ch = await (guild as any).channels.fetch(cfg.channelId).catch(() => null);
      if (!ch || !('send' in ch)) continue;

      const botName = (client as any).user?.username ?? 'Bot';
      const st = stateFrom(cfg, q);
      const msg = await ch.send(await cardPayload(botName, cfg, st));
      await saveState(botId, msg.id, st);
      logger.info({ botId, guildId: guild.id, messageId: msg.id }, 'quotes: kutipan harian terkirim');
    } catch (e) {
      await recordError(botId, e);
    }
  }
}

async function handleInteraction(ctx: ModuleCtx, interaction: ComponentInteraction): Promise<void> {
  const i = interaction as any;
  const isButton = i.isButton?.() && i.customId?.startsWith('q:');
  const isModal = i.isModalSubmit?.() && i.customId === 'q:revmodal';
  if (!isButton && !isModal) return;

  const cfg = ctx.config as unknown as QuotesCfg;
  const msg = i.message;
  if (!msg) return;
  const st = await stateFor(ctx.botId, msg, cfg);
  const botName = (ctx.client as any).user?.username ?? 'Bot';

  if (isModal) {
    if (!i.isFromMessage?.()) return;
    const text = i.fields?.getTextInputValue?.('quote_text')?.trim().slice(0, 300);
    st.text = text || st.text;
    st.author = i.fields?.getTextInputValue?.('quote_author')?.trim().slice(0, 64);
    await i.update(await cardPayload(botName, cfg, st));
    await saveState(ctx.botId, msg.id, st);
    return;
  }

  if (!i.isButton?.()) return;
  const action = i.customId?.slice(2);
  if (action === 'pos') st.pos = nextOf(ORDER.pos, st.pos);
  else if (action === 'size') st.size = nextOf(ORDER.size, st.size);
  else if (action === 'font') st.font = nextOf(ORDER.font, st.font);
  else if (action === 'reset') Object.assign(st, stateFrom(cfg, { text: st.text, author: st.author, imageUrl: st.imageUrl }));
  else if (action === 'rev') {
    const modal = {
      custom_id: 'q:revmodal',
      title: 'Revisi Tulisan',
      components: [
        { type: 1, components: [{ type: 4, custom_id: 'quote_text', label: 'Teks kutipan', style: 2, max_length: 300, required: true, value: st.text }] },
        { type: 1, components: [{ type: 4, custom_id: 'quote_author', label: 'Sumber / penulis (opsional)', style: 1, max_length: 64, required: false, value: st.author }] },
      ],
    };
    return void i.showModal(modal);
  } else return;

  await i.update(await cardPayload(botName, cfg, st));
  await saveState(ctx.botId, msg.id, st);
}

const timers = new Map<number, NodeJS.Timeout>();

export const quotesModule: BotModule = {
  name: 'quotes',
  intents: ['Guilds'],
  commands: [quoteCommand],
  onInteraction: handleInteraction,
  start(client, botId) {
    if (timers.has(botId)) return;
    timers.set(botId, setInterval(() => { void tick(client, botId).catch((e) => recordError(botId, e)); }, 15 * 60_000));
  },
  stop(botId) {
    if (botId == null) {
      for (const t of timers.values()) clearInterval(t);
      timers.clear();
      return;
    }
    const t = timers.get(botId);
    if (t) { clearInterval(t); timers.delete(botId); }
  },
};