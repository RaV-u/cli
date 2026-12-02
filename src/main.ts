import { SdpError, SourceError, InstructionsError, KoboWriteError } from '@harambee-aid/connectors';
import { Command, CommanderError } from 'commander';
import { ConfigError, loadConfig } from './config.js';
import { createSource } from './factory.js';
import { prepare, PrepareError } from './commands/prepare.js';
import { State, StateError } from './state.js';

export interface Io {
  out(line: string): void;
  err(line: string): void;
}

const consoleIo: Io = {
  out: (line) => console.log(line),
  err: (line) => console.error(line),
};

const KNOWN_ERRORS = [
  ConfigError,
  SourceError,
  SdpError,
  InstructionsError,
  KoboWriteError,
  PrepareError,
  StateError,
];

type Env = Record<string, string | undefined>;

export async function run(
  argv: readonly string[],
  io: Io = consoleIo,
  env: Env = process.env,
): Promise<number> {
  const program = new Command()
    .name('harambee')
    .description('Stage beneficiary registrations as a disbursement in the Stellar Disbursement Platform')
    .option('-c, --config <path>', 'config file', 'harambee.yml')
    .exitOverride()
    .configureOutput({
      writeOut: (text) => io.out(text.trimEnd()),
      writeErr: (text) => io.err(text.trimEnd()),
    });

  program
    .command('prepare')
    .description('read the registrations, check them and write the files to review')
    .requiredOption('-n, --name <name>', 'name for this batch, also used as the disbursement name')
    .action(async (opts: { name: string }) => {
      const config = loadConfig(program.opts<{ config: string }>().config, env);
      const state = State.open(config.state);
      try {
        const r = await prepare({ config, source: createSource(config), state }, opts.name);
        io.out(`Read ${r.read} submissions, ${r.alreadyStaged} already staged in earlier batches.`);
        io.out(`Staged ${r.staged} transfers totalling ${r.total}.`);
        const rejected = Object.entries(r.rejected);
        const total = rejected.reduce((sum, [, n]) => sum + n, 0);
        if (total > 0) io.out(`Rejected ${total}: ${rejected.map(([c, n]) => `${c} ${n}`).join(', ')}.`);
        io.out(`Instructions: ${r.instructionsPath}`);
        io.out(`Review: ${r.reviewPath}`);
      } finally {
        state.close();
      }
    });

  try {
    await program.parseAsync(argv as string[]);
    return 0;
  } catch (err) {
    if (err instanceof CommanderError) return err.exitCode;
    if (KNOWN_ERRORS.some((E) => err instanceof E)) {
      io.err(`error: ${(err as Error).message}`);
      return 1;
    }
    io.err(`unexpected error: ${(err as Error).message}`);
    return 1;
  }
}
