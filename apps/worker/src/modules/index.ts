import { chatStreakModule } from './chatstreak';
import { customcmdModule } from './customcmd';
import { economyModule } from './economy';
import { ktpModule } from './ktp';
import { levelingModule } from './leveling';
import { loggingModule } from './logging';
import { moderationModule } from './moderation';
import { quizModule } from './quiz';
import { quotesModule } from './quotes';
import { ticketsModule } from './tickets';
import { utilitiesModule } from './utilities';
import { welcomeModule } from './welcome';
import { wizzyModule } from './wizzy';
import type { BotModule } from './types';

export const MODULES: BotModule[] = [
  welcomeModule, moderationModule, ticketsModule, loggingModule,
  utilitiesModule, customcmdModule, levelingModule, economyModule, quizModule, quotesModule, ktpModule, wizzyModule, chatStreakModule,
];
export type { BotModule, CommandContext, ModuleCommand, ModuleCtx } from './types';
