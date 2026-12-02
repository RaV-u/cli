import { describe, expect, it } from 'vitest';
import { keysOf } from '../src/keys.js';

describe('keysOf', () => {
  it('gives the same keys for the same person', () => {
    const a = keysOf({ submissionId: '1', phone: '+254712345678', nationalId: 'A123' }, 'PHONE_NUMBER');
    const b = keysOf({ submissionId: '2', phone: '+254712345678', nationalId: 'A123' }, 'PHONE_NUMBER');
    expect(a).toEqual(b);
    expect(a.contactKey).toMatch(/^[0-9a-f]{64}$/);
    expect(a.idKey).toMatch(/^[0-9a-f]{64}$/);
  });

  it('ignores case and spaces on national ids and emails', () => {
    expect(keysOf({ submissionId: '1', nationalId: ' ab-12 ' }, 'PHONE_NUMBER').idKey).toBe(
      keysOf({ submissionId: '2', nationalId: 'AB-12' }, 'PHONE_NUMBER').idKey,
    );
    expect(keysOf({ submissionId: '1', email: ' A@B.org ' }, 'EMAIL').contactKey).toBe(
      keysOf({ submissionId: '2', email: 'a@b.org' }, 'EMAIL').contactKey,
    );
  });

  it('keeps a phone, an email and an id apart even when the text matches', () => {
    const phone = keysOf({ submissionId: '1', phone: 'same' }, 'PHONE_NUMBER').contactKey;
    const email = keysOf({ submissionId: '1', email: 'same' }, 'EMAIL').contactKey;
    const id = keysOf({ submissionId: '1', nationalId: 'same' }, 'PHONE_NUMBER').idKey;
    expect(new Set([phone, email, id]).size).toBe(3);
  });

  it('only looks at the contact the program uses', () => {
    const keys = keysOf({ submissionId: '1', phone: '+254712345678', email: 'a@b.org' }, 'EMAIL');
    expect(keys.contactKey).toBe(keysOf({ submissionId: '9', email: 'a@b.org' }, 'EMAIL').contactKey);
  });

  it('does not contain the contact itself and is empty when there is nothing to key', () => {
    const keys = keysOf({ submissionId: '1', phone: '+254712345678' }, 'PHONE_NUMBER');
    expect(JSON.stringify(keys)).not.toContain('254712345678');
    expect(keysOf({ submissionId: '1' }, 'PHONE_NUMBER')).toEqual({});
  });
});
