import { defineConfig } from 'seyfert';

export default defineConfig({
  intents: [
    'Guilds',
    'GuildMessages',
    'MessageContent',
    'GuildMembers',
  ],
  // Owners for owner-only commands (optional)
  owners: [],
  // Default prefix (not used for slash, but kept for potential prefix commands)
  defaultPrefix: '!',
  // Command deployment path
  commands: {
    path: './src/commands',
  },
  // Load events from this path
  events: {
    path: './src/events',
  },
  // Load middlewares from this path
  middlewares: {
    path: './src/middlewares',
  },
  // Load structures from this path
  structures: {
    path: './src/structures',
  },
  // Load tasks from this path
  tasks: {
    path: './src/tasks',
  },
});
