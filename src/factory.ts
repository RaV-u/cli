import {
  CsvSource,
  KoboSource,
  SourceError,
  type CsvSourceOptions,
  type SubmissionSource,
} from '@harambee-aid/connectors';
import type { Config } from './config.js';

export function createSource(config: Config): SubmissionSource {
  const { source, secrets } = config;

  if (source.type === 'kobo') {
    if (!secrets.koboToken) throw new SourceError('kobo source needs KOBO_TOKEN');
    return new KoboSource({
      server: source.server,
      assetUid: source.assetUid,
      token: secrets.koboToken,
    });
  }

  const opts: CsvSourceOptions = { path: source.path };
  if (source.idColumn) opts.idColumn = source.idColumn;
  if (source.delimiter) opts.delimiter = source.delimiter;
  return new CsvSource(opts);
}
