import type { Client } from 'seyfert';
import type { BotRow } from './runner-helpers';

/**
 * Minimal guild shape our legacy module hooks read (`ctx.guild.id` / `.name`).
 * Seyfert structures expose `guildId` and a `guild()` async method instead of
 * a `.guild` property, so we normalize it once at the event boundary.
 */
export interface GuildRef {
  id: string;
  name?: string;
}

interface GuildCandidate {
  guild?: GuildRef | null;
  guildId?: string;
}

/**
 * Attach a `.guild` property to a Seyfert message/member structure and return
 * the same instance (methods like `write()` stay intact). Returns null when
 * the guild id is missing or the guild cannot be resolved.
 */
export async function attachGuild<T extends GuildCandidate>(
  client: Client,
  entity: T
): Promise<T & { guild: GuildRef } | null> {
  const id = entity.guild?.id ?? entity.guildId;
  if (!id) return null;
  const guild = entity.guild ?? await client.guilds.fetch(id).catch(() => null);
  if (!guild) return null;
  const target = entity as T & { guild: GuildRef };
  target.guild = guild as GuildRef;
  return target;
}

/** Only `id` is needed by guildConfig/forModules — no full-row cast required. */
export function botRef(client: { dbBotId: number }): Pick<BotRow, 'id'> {
  return { id: client.dbBotId };
}
