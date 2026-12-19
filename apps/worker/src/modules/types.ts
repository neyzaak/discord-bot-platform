import type {
  APIEmbed,
  AttachmentBuilder,
  Client,
  ComponentInteraction,
  Declare,
  GatewayIntentBits,
  GuildMember,
  Guild,
  InteractionGuildMember,
  Message,
  Modal,
  TextGuildChannel,
  User,
} from '../types/seyfert';
import type { ModuleName } from '@platform/core';

// ============================================================
// Re-export ExtendedContext for modules that need it
// ============================================================

export type { ExtendedContext } from '../types/seyfert';

// ============================================================
// CommandContext - extends Seyfert's with our bot-specific properties
// ============================================================

export interface CommandContext {
  client: Client;
  botId: number;
  guild: Guild | null;
  member: GuildMember | InteractionGuildMember | null;
  user: User;
  channel: TextGuildChannel | null;
  config: Record<string, unknown>;
  /** Pesan pemicu untuk command prefix (dipakai mis. quote menghapus pesan peminta). */
  sourceMessage?: Message;
  reply: (payload: string | { content?: string; embeds?: APIEmbed[]; files?: AttachmentBuilder[]; ephemeral?: boolean }) => Promise<unknown>;
  /** Hanya tersedia untuk slash command — dipakai mis. modal tiket. */
  showModal?: (modal: Modal) => Promise<unknown>;
}

// ============================================================
// ModuleCtx - context for module event hooks
// ============================================================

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
// BotModule - main module interface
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

// ============================================================
// Helper types for modules
// ============================================================

export type GatewayIntents = GatewayIntentInput;
export type GatewayIntentInput = GatewayIntentBits | GatewayIntentBits[] | number | string;

// ============================================================
// Re-export commonly used types
// ============================================================

export type {
  APIEmbed,
  AttachmentBuilder,
  Modal,
  TextGuildChannel as TextBasedChannel,
  ComponentInteraction,
  GuildMember as Member,
  Guild,
  User,
  Message,
  InteractionGuildMember,
  Client,
  Declare,
};