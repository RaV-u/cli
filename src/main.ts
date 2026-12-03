import {
  InstructionsError,
  KoboWriteback,
  KoboWriteError,
  SdpClient,
  SdpError,
  SourceError,
} from '@harambee-aid/connectors';
import { writeFileSync } from 'node:fs';
import { Command, CommanderError } from 'commander';
import { discard } from './commands/discard.js';
import { prepare, PrepareError } from './commands/prepare.js';
import { push, PushError } from './commands/push.js';
import { report, ReportError, type ReportFormat } from './commands/report.js';
import { sample, SampleError } from './commands/sample.js';
import { sync, SyncError } from './commands/sync.js';
import { ConfigError, loadConfig, type Config } from './config.js';
import { createSource } from './factory.js';
import { State, StateError } from './state.js';

export interface Io {
  out(line: string): void;
  err(line: string): void;
}

export interface Deps {
  fetchImpl?: typeof fetch;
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
  PushError,
  SyncError,
  ReportError,
  SampleError,
  StateError,
];

type Env = Record<string, string | undefined>;

function parseSince(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new PrepareError('--since must be a date in YYYY-MM-DD format');
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new PrepareError('--since must be a real date in YYYY-MM-DD format');
  }
  return date;
}

function sdpClient(config: Config, deps: Deps): SdpClient {
  return new SdpClient({
    baseUrl: config.sdp.baseUrl,
    apiKey: config.secrets.sdpApiKey,
    ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
  });
}

function koboWriteback(config: Config, deps: Deps): KoboWriteback | undefined {
  const { source, secrets } = config;
  if (source.type !== 'kobo' || !secrets.koboToken) return undefined;
  return new KoboWriteback({
    server: source.server,
    assetUid: source.assetUid,
    token: secrets.koboToken,
    ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
  });
}

// the platform explains a rejected file line by line
function sdpDetails(err: unknown): string[] {
  if (!(err instanceof SdpError)) return [];
  const lines = err.extras?.['csv_errors'];
  return Array.isArray(lines) ? lines.map((l) => `  ${String(l)}`) : [];
}

export async function run(
  argv: readonly string[],
  io: Io = consoleIo,
  env: Env = process.env,
  deps: Deps = {},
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

  const withState = async <T>(fn: (config: Config, state: State) => Promise<T> | T): Promise<T> => {
    const config = loadConfig(program.opts<{ config: string }>().config, env);
    const state = State.open(config.state);
    try {
      return await fn(config, state);
    } finally {
      state.close();
    }
  };

  program
    .command('prepare')
    .description('read the registrations, check them and write the files to review')
    .requiredOption('-n, --name <name>', 'name for this batch, also used as the disbursement name')
    .option('--since <date>', 'consider submissions on or after YYYY-MM-DD (UTC)')
    .action((opts: { name: string; since?: string }) =>
      withState(async (config, state) => {
        const since = opts.since === undefined ? undefined : parseSince(opts.since);
        const r = await prepare(
          { config, source: createSource(config), state, ...(since ? { since } : {}) },
          opts.name,
        );
        const sinceSummary = opts.since === undefined ? '' : `, ${r.beforeSince} before --since`;
        io.out(
          `Read ${r.read} submissions${sinceSummary}, ${r.alreadyStaged} already staged in earlier batches.`,
        );
        io.out(`Staged ${r.staged} transfers totalling ${r.total}.`);
        const rejected = Object.entries(r.rejected);
        const total = rejected.reduce((sum, [, n]) => sum + n, 0);
        if (total > 0) io.out(`Rejected ${total}: ${rejected.map(([c, n]) => `${c} ${n}`).join(', ')}.`);
        io.out(`Instructions: ${r.instructionsPath}`);
        io.out(`Review: ${r.reviewPath}`);
        io.out(`Next: check the review file, then run: harambee push --name ${r.name}`);
      }),
    );

  program
    .command('push')
    .description('stage a prepared batch in the SDP. nothing is paid until someone starts it there')
    .requiredOption('-n, --name <name>', 'the batch to push')
    .action((opts: { name: string }) =>
      withState(async (config, state) => {
        const r = await push({ config, state, sdp: sdpClient(config, deps) }, opts.name);
        io.out(
          r.resumed
            ? `Resumed the earlier push of "${r.name}" (disbursement ${r.disbursementId}).`
            : `Created disbursement "${r.name}" in the SDP (${r.disbursementId}).`,
        );
        io.out(`Uploaded ${r.payments} payments totalling ${r.total}. Status: ${r.status}.`);
        io.out('Nothing has been paid. Start the disbursement in the SDP when you are ready to pay.');
      }),
    );

  program
    .command('sync')
    .description('pull payment results from the SDP into the ledger')
    .requiredOption('-n, --name <name>', 'the batch to sync')
    .option('--write-back', 'mark the submissions in KoboToolbox: paid approved, failed on hold, rejected not approved')
    .action((opts: { name: string; writeBack?: boolean }) =>
      withState(async (config, state) => {
        const kobo = koboWriteback(config, deps);
        const r = await sync(
          {
            state,
            sdp: sdpClient(config, deps),
            ...(kobo ? { kobo } : {}),
            ...(opts.writeBack ? { writeBack: true } : {}),
          },
          opts.name,
        );
        const c = r.counts;
        io.out(`Synced "${r.name}" (disbursement ${r.disbursementId}).`);
        io.out(`Paid ${c.PAID}, failed ${c.FAILED}, pending ${c.PENDING}, canceled ${c.CANCELED}.`);
        if (r.missing > 0) io.out(`${r.missing} payments are not visible in the SDP yet.`);
        if (r.koboMarked) {
          const k = r.koboMarked;
          io.out(`Kobo: ${k.approved} approved, ${k.onHold} on hold, ${k.notApproved} not approved.`);
        }
      }),
    );

  program
    .command('report')
    .description('print a reconciliation report for donors. it holds no names or contacts')
    .requiredOption('-n, --name <name>', 'the batch to report on')
    .option('-f, --format <format>', 'markdown or csv', 'markdown')
    .option('-o, --output <file>', 'write the report to a file instead of printing it')
    .action((opts: { name: string; format: string; output?: string }) =>
      withState((config, state) => {
        if (opts.format !== 'markdown' && opts.format !== 'csv') {
          throw new ReportError('the format must be markdown or csv');
        }
        const text = report({ config, state }, opts.name, opts.format as ReportFormat);
        if (opts.output) {
          writeFileSync(opts.output, text);
          io.out(`Wrote ${opts.output}`);
        } else {
          io.out(text.trimEnd());
        }
      }),
    );

  program
    .command('sample')
    .description('pick paid people to check on, the same way every time for the same seed')
    .requiredOption('-n, --name <name>', 'the batch to sample')
    .requiredOption('-s, --seed <text>', 'a seed chosen after payments finished, recorded so anyone can re-run it')
    .option('--size <count>', 'how many people')
    .option('--percent <percent>', 'what percent of the paid people, rounded up')
    .action((opts: { name: string; seed: string; size?: string; percent?: string }) =>
      withState((config, state) => {
        const number = (text: string | undefined): number | undefined => {
          if (text === undefined) return undefined;
          const n = Number(text);
          if (!Number.isFinite(n)) throw new SampleError(`"${text}" is not a number`);
          return n;
        };
        const size = number(opts.size);
        const percent = number(opts.percent);
        const r = sample(
          { config, state },
          opts.name,
          {
            seed: opts.seed,
            ...(size !== undefined ? { size } : {}),
            ...(percent !== undefined ? { percent } : {}),
          },
        );
        io.out(`Sampled ${r.sampled} of ${r.paid} paid people with seed "${opts.seed}".`);
        io.out(`List: ${r.path}`);
      }),
    );

  program
    .command('discard')
    .description('throw away a prepared batch that was never pushed, so its people can be prepared again')
    .requiredOption('-n, --name <name>', 'the batch to discard')
    .action((opts: { name: string }) =>
      withState((config, state) => {
        const r = discard({ config, state }, opts.name);
        io.out(`Discarded "${r.name}". ${r.released} people can be prepared again.`);
      }),
    );

  try {
    await program.parseAsync(argv as string[]);
    return 0;
  } catch (err) {
    if (err instanceof CommanderError) return err.exitCode;
    if (KNOWN_ERRORS.some((E) => err instanceof E)) {
      io.err(`error: ${(err as Error).message}`);
      for (const line of sdpDetails(err)) io.err(line);
      return 1;
    }
    io.err(`unexpected error: ${(err as Error).message}`);
    return 1;
  }
}
