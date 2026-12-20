import { handleMessage } from '../utils/runner-helpers';
import { attachGuild } from '../utils/event-adapter';
import type { BotClient } from '../seyfert-runner';

export default {
  data: { name: 'messageCreate', once: false },
  async run(client: BotClient, rawMessage: unknown) {
    // Seyfert messages have guildId + guild(); our modules read `.guild`.
    const message = await attachGuild(client, rawMessage as { guildId?: string }).catch(() => null);
    if (!message) return;
    await handleMessage(client.botData, message, client.mods);
  },
};
