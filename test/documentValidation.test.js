const test = require('node:test');
const assert = require('node:assert/strict');
const { validateDocument, nextStatuses } = require('../backend/documentValidation');

function document(formType, payload) {
  return { formType, entityName: 'Test entity', payload };
}

test('requires a non-empty entity name', () => {
  assert.equal(validateDocument({ formType: 'journal-entry-voucher', entityName: ' ', payload: {} }), 'Entity name is required.');
});

test('rejects negative monetary values', () => {
  const result = validateDocument(document('purchase-order', {
    tables: { items: [{ amount: '-1.00' }] }
  }));
  assert.match(result, /cannot be negative/);
});

test('rejects amounts with more than two decimal places', () => {
  const result = validateDocument(document('purchase-order', {
    tables: { items: [{ amount: '1.001' }] }
  }));
  assert.match(result, /valid amount/);
});

test('requires journal entry debits and credits to balance', () => {
  const result = validateDocument(document('journal-entry-voucher', {
    tables: { entries: [{ debit: '100.00', credit: '99.99' }] }
  }));
  assert.match(result, /must balance/);
});

test('checks subsidiary ledger totals against its rows', () => {
  const result = validateDocument(document('subsidiary-ledger', {
    rows: [{ debit: '25.00', credit: '', balance: '25.00' }],
    totalDebit: '24.00',
    totalCredit: '0.00',
    endingBalance: '25.00'
  }));
  assert.match(result, /debit total does not match/);
});

test('accepts balanced journal entries and blank template rows', () => {
  assert.equal(validateDocument(document('journal-entry-voucher', {
    tables: { entries: [{ debit: '100.00', credit: '' }, { debit: '', credit: '100.00' }, {}] }
  })), null);
});

test('checks voucher amount due against its particulars', () => {
  const result = validateDocument(document('disbursement-voucher', {
    amountDue: '12.00',
    items: [{ amount: '10.00' }],
    tables: { accountingEntries: [] }
  }));
  assert.match(result, /must match/);
});

test('offers only the next workflow statuses', () => {
  assert.deepEqual(nextStatuses('Draft'), ['For Review', 'Archived']);
  assert.deepEqual(nextStatuses('Completed'), ['Archived']);
});

test('lists the statuses a document may move to a target from', () => {
  const { statusesThatCanMoveTo } = require('../backend/documentValidation');
  assert.deepEqual(statusesThatCanMoveTo('Approved'), ['For Review']);
  assert.deepEqual(statusesThatCanMoveTo('Draft').sort(), ['Archived', 'For Review']);
  assert.deepEqual(statusesThatCanMoveTo('Archived').sort(), ['Approved', 'Completed', 'Draft', 'For Review']);
});
