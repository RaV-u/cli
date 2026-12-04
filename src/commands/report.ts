import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  REJECTION_CODES,
  buildReport,
  renderReportCsv,
  renderReportMarkdown,
  type Batch,
  type PaymentOutcome,
  type PaymentStatus,
  type RejectionCode,
} from '@harambee-aid/core';
import type { Config } from '../config.js';
import type { State } from '../state.js';

export class ReportError extends Error {
  override name = 'ReportError';
}

export type ReportFormat = 'markdown' | 'csv';

const PAYMENT_STATUSES: readonly string[] = ['PAID', 'FAILED', 'PENDING', 'CANCELED'];

// the report is built from the ledger alone, so it holds submission ids and
// amounts and no one's name or contact
export function report(
  deps: { state: State; config: Config },
  name: string,
  format: ReportFormat = 'markdown',
): string {
  const { state, config } = deps;
  const record = state.getBatch(name);
  if (!record) throw new ReportError(`no batch named "${name}"`);

  const transfers = state.transfersOf(name);
  const batch: Batch = {
    name,
    createdAt: new Date(record.createdAt),
    transfers: transfers.map((t) => ({ beneficiary: { submissionId: t.submissionId }, amount: t.amount })),
    rejections: state.rejectionsOf(name).map((r) => {
      if (!(REJECTION_CODES as readonly string[]).includes(r.code)) {
        throw new ReportError(`the ledger has a rejection code this version does not know: ${r.code}`);
      }
      const rejection: Batch['rejections'][number] = {
        submissionId: r.submissionId,
        code: r.code as RejectionCode,
      };
      if (r.detail !== undefined) rejection.detail = r.detail;
      return rejection;
    }),
  };

  const outcomes: PaymentOutcome[] = transfers
    .filter((t) => t.paymentStatus !== null && PAYMENT_STATUSES.includes(t.paymentStatus))
    .map((t) => ({ submissionId: t.submissionId, status: t.paymentStatus as PaymentStatus }));

  const built = buildReport(batch, outcomes, config.amount.precision ?? 2);
  return format === 'csv' ? renderReportCsv(built) : renderReportMarkdown(built);
}

export function reportChecksum(content: string | Uint8Array): string {
  return createHash('sha256').update(content).digest('hex');
}

export function verifyReport(filePath: string, expectedChecksum: string): boolean {
  let content: Buffer;
  try {
    content = readFileSync(filePath);
  } catch {
    throw new ReportError(`cannot read ${filePath}`);
  }
  const normalized = expectedChecksum.trim().replace(/^sha256:/i, '').toLowerCase();
  return reportChecksum(content) === normalized;
}
