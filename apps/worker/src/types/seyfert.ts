import type {
  APIEmbed,
  AttachmentBuilder,
  Client,
  CommandDeclareOptions,
  ComponentInteraction,
  Declare,
  GatewayIntentBits,
  Guild,
  GuildMember,
  InteractionGuildMember,
  Message,
  Modal,
  TextGuildChannel,
  User,
} from 'seyfert';
import type { ModuleName } from '@platform/core';

// ============================================================
// Gateway Intents - Seyfert uses GatewayIntentBits
// ============================================================

export type GatewayIntentInput = GatewayIntentBits | GatewayIntentBits[] | number | string;
export type GatewayIntents = GatewayIntentInput;

// ============================================================
// Extended Context with bot-specific properties
// ============================================================

export interface ExtendedContext {
  /** Bot database ID */
  botId: number;
  /** Parsed guild config for the current module */
  guildConfig: Record<string, unknown>;
  /** Reply helper that handles ephemeral/public, deferred/replied states */
  reply: (payload: string | { embeds?: APIEmbed[]; files?: AttachmentBuilder[] }) => Promise<unknown>;
  /** Show modal (only available in slash command context) */
  showModal?: (modal: Modal) => Promise<unknown>;
  /** Original message for prefix commands */
  sourceMessage?: Message;
}

// ============================================================
// Module configuration types (from @platform/core schemas)
// ============================================================

export interface ModuleConfigMap {
  welcome: {
    enabled?: boolean;
    channelId?: string;
    message?: string;
    dmMessage?: string;
    roleId?: string;
    autoRoleId?: string;
    dmEnabled?: boolean;
  };
  moderation: {
    enabled?: boolean;
    moderatorRoleId?: string;
    modLogChannelId?: string;
  };
  tickets: {
    enabled?: boolean;
    categoryId?: string;
    staffRoleId?: string;
    transcriptChannelId?: string;
    maxOpenPerUser?: number;
  };
  logging: {
    enabled?: boolean;
    channelId?: string;
    logMessageDelete?: boolean;
    logMessageEdit?: boolean;
    logMemberJoin?: boolean;
    logMemberLeave?: boolean;
    logRoleChange?: boolean;
  };
  utilities: Record<string, unknown>; // No config
  customcmd: {
    enabled?: boolean;
    commands?: Array<{ name: string; response: string; embed?: boolean }>;
  };
  leveling: {
    enabled?: boolean;
    xpMin?: number;
    xpMax?: number;
    cooldownSec?: number;
    announceChannelId?: string;
    levelUpMessage?: string;
    roleRewards?: Array<{ level: number; roleId: string }>;
  };
  economy: {
    enabled?: boolean;
    dailyAmount?: number;
    workMin?: number;
    workMax?: number;
    robChance?: number;
    shopItems?: Array<{ name: string; price: number; roleId?: string; description?: string }>;
  };
  quiz: {
    enabled?: boolean;
    questions?: Array<{ question: string; answers: string[]; correct: number }>;
    channelId?: string;
    interval?: number;
    pointsCorrect?: number;
  };
  quotes: {
    enabled?: boolean;
    daily?: boolean;
    channelId?: string;
    scheduleHour?: number;
    quotes?: Array<{ text: string; author: string; imageUrl?: string }>;
    watermark?: string;
    photoPosition?: 'kiri' | 'kanan';
    textSize?: 'kecil' | 'sedang' | 'besar';
    font?: 'poppins' | 'playfair';
  };
  ktp: Record<string, unknown>; // No config, just data storage
  wizzy: Record<string, unknown>; // Complex config stored in JSONB
  chatstreak: {
    enabled?: boolean;
  };
}

// ============================================================
// BotModule interface
// ============================================================

export interface BotModule {
  name: ModuleName;
  intents: GatewayIntentInput[];
  commands: ModuleCommand[];
  onMemberAdd?: (ctx: ModuleCtx, member: GuildMember) => Promise<void>;
  onMemberRemove?: (ctx: ModuleCtx, member: GuildMember) => Promise<void>;
  onMemberUpdate?: (ctx: ModuleCtx, oldMember: GuildMember, newMember: GuildMember) => Promise<void>;
  onMessageDelete?: (ctx: ModuleCtx, message: Message) => Promise<void>;
  onMessageUpdate?: (ctx: ModuleCtx, oldMessage: Message, newMessage: Message) => Promise<void>;
  /** Setiap pesan guild (sebelum dispatch prefix). */
  onMessage?: (ctx: ModuleCtx, message: Message) => Promise<void>;
  /** Tombol & modal (interaksi non-command). */
  onInteraction?: (ctx: ModuleCtx, interaction: ComponentInteraction) => Promise<void>;
  /** Custom command prefix. Return true jika nama ditangani. */
  onPrefixCommand?: (ctx: CommandContext, name: string, rest: string[]) => Promise<boolean>;
  /** Dipanggil sekali setelah bot login (mis. penjadwal harian modul). */
  start?: (client: Client, botId: number) => void;
  stop?: (botId?: number) => void;
}

export interface ModuleCtx {
  client: Client;
  botId: number;
  guild: Guild;
  config: Record<string, unknown>;
}

// ============================================================
// ModuleCommand - Seyfert version (declare + run)
// ============================================================

export interface ModuleCommand {
  name: string;
  description: string;
  requiredPermission?: bigint;
  /** Defer balasan slash command (untuk proses lambat > 3 detik, mis. render gambar). */
  defer?: boolean;
  /** Balasan slash command terlihat semua orang (default ephemeral). */
  publicReply?: boolean;
  args: Array<{ name: string; type: 'user' | 'int' | 'string'; rest?: boolean }>;
  /** Seyfert Declare decorator options */
  declare: () => Parameters<typeof Declare>[0];
  /** Command handler */
  run: (ctx: CommandContext, args: Record<string, unknown>) => Promise<unknown>;
}

// ============================================================
// CommandContext - passed to command handlers
// ============================================================

export interface CommandContext extends ExtendedContext {
  client: Client;
  botId: number;
  guild: Guild | null;
  member: GuildMember | InteractionGuildMember | null;
  user: User;
  channel: TextGuildChannel | null;
  config: Record<string, unknown>;
}

// ============================================================
// Re-export commonly used types from Seyfert
// ============================================================

export type {
  APIEmbed,
  AttachmentBuilder,
  Modal,
  ComponentInteraction,
  GuildMember,
  Guild,
  User,
  Message,
  InteractionGuildMember,
  Client,
  Declare,
  GatewayIntentBits,
  TextGuildChannel,
};

// ============================================================
// Client type (for start/stop hooks)
// ============================================================

export type SeyfertClient = Client;

// ============================================================
// Channel with send method (for type safety)
// ============================================================

export interface SendableChannel {
  send(payload: { content?: string; embeds?: APIEmbed[]; files?: AttachmentBuilder[]; allowedMentions?: { parse?: string[]; users?: string[]; roles?: string[] } }): Promise<any>;
  id: string;
}

export function isSendableChannel(channel: unknown): channel is SendableChannel {
  return typeof channel === 'object' && channel !== null && 'send' in channel;
}