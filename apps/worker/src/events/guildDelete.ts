import { logger } from '@platform/core';
import { and, eq } from 'drizzle-orm';
import { botGuilds, db } from '@platform/core';

export default {
  data: { name: 'guildDelete', once: false },
  async run(_client: any, guild: any) {
    const botId = _client.dbBotId;
    await db.delete(botGuilds)
      .where(and(eq(botGuilds.botId, botId), eq(botGuilds.discordGuildId, guild.id)))
      .catch((e) => logger.error({ err: e }, 'hapus guild gagal'));
  },
};
