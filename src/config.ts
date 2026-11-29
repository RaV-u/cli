import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';

const contactTypes = ['PHONE_NUMBER', 'EMAIL'] as const;
const verificationFields = ['DATE_OF_BIRTH', 'YEAR_MONTH', 'PIN', 'NATIONAL_ID_NUMBER'] as const;

const koboSource = z
  .object({
    type: z.literal('kobo'),
    server: z.url(),
    assetUid: z.string().min(1),
  })
  .strict();

const csvSource = z
  .object({
    type: z.literal('csv'),
    path: z.string().min(1),
    idColumn: z.string().min(1).optional(),
    delimiter: z.string().length(1).optional(),
  })
  .strict();

const fileSchema = z
  .object({
    source: z.discriminatedUnion('type', [koboSource, csvSource]),
    sdp: z
      .object({
        baseUrl: z.url(),
        assetId: z.string().min(1),
        walletId: z.string().min(1),
        registrationContactType: z.enum(contactTypes).default('PHONE_NUMBER'),
        verificationField: z.enum(verificationFields).optional(),
      })
      .strict(),
  })
  .strict();

export type FileConfig = z.infer<typeof fileSchema>;

export interface Secrets {
  sdpApiKey: string;
  koboToken?: string;
}

export type Config = FileConfig & { secrets: Secrets };

export class ConfigError extends Error {
  override name = 'ConfigError';
}

type Env = Record<string, string | undefined>;

export function parseConfig(yamlText: string, env: Env = process.env): Config {
  let raw: unknown;
  try {
    raw = parse(yamlText);
  } catch (err) {
    throw new ConfigError(`config is not valid yaml: ${(err as Error).message}`);
  }

  const result = fileSchema.safeParse(raw);
  if (!result.success) {
    const lines = result.error.issues.map(
      (i) => `${i.path.join('.') || '(root)'}: ${i.message}`,
    );
    throw new ConfigError(`invalid config\n${lines.join('\n')}`);
  }

  const file = result.data;
  const missing: string[] = [];

  const sdpApiKey = env['SDP_API_KEY']?.trim();
  if (!sdpApiKey) missing.push('SDP_API_KEY');

  const koboToken = env['KOBO_TOKEN']?.trim();
  if (file.source.type === 'kobo' && !koboToken) missing.push('KOBO_TOKEN');

  if (missing.length > 0 || !sdpApiKey) {
    throw new ConfigError(`missing environment variables: ${missing.join(', ')}`);
  }

  const secrets: Secrets = koboToken ? { sdpApiKey, koboToken } : { sdpApiKey };
  return { ...file, secrets };
}

export function loadConfig(path: string, env: Env = process.env): Config {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    throw new ConfigError(`cannot read config at ${path}: ${(err as Error).message}`);
  }
  return parseConfig(text, env);
}
