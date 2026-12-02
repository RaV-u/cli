import { createHash } from 'node:crypto';
import type { Beneficiary, ContactType } from '@harambee-aid/core';

export interface Keys {
  contactKey?: string;
  idKey?: string;
}

const hash = (label: string, value: string): string =>
  createHash('sha256').update(`${label}:${value}`).digest('hex');

// a pseudonym for a person's contact and national id, so the ledger can spot the
// same person registering again without keeping their phone number in the clear.
// it hides nothing from someone who can guess phone numbers, so protect the
// state file like the registrations themselves. matches how core compares people
export function keysOf(b: Beneficiary, contact: ContactType): Keys {
  const keys: Keys = {};
  const value = contact === 'PHONE_NUMBER' ? b.phone : b.email?.trim().toLowerCase();
  if (value) keys.contactKey = hash(contact === 'PHONE_NUMBER' ? 'phone' : 'email', value);
  if (b.nationalId) keys.idKey = hash('id', b.nationalId.trim().toLowerCase());
  return keys;
}
