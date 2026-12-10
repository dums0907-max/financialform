const test = require('node:test');
const assert = require('node:assert/strict');
const { searchDocuments } = require('../backend/documentSearch');

const docs = [
  { id: 1, form_type: 'disbursement-voucher', document_no: 'DV 3', entity_name: 'Acme', document_date: '2026-12-01' },
  { id: 2, form_type: 'disbursement-voucher', document_no: 'DV-004', entity_name: 'Beta', document_date: '2026-12-02' },
  { id: 3, form_type: 'disbursement-voucher', document_no: 'DV 30', entity_name: 'Gamma', document_date: '2026-12-03' },
  { id: 4, form_type: 'disbursement-voucher', document_no: '2026-12-003', entity_name: 'Delta', document_date: '2026-12-04' },
  { id: 5, form_type: 'purchase-order', document_no: 'PO 3', entity_name: 'Epsilon', document_date: '2026-12-05' }
];
const ids = (q) => searchDocuments(docs, q).map((d) => d.id);

test('"dv 3" finds DV 3 and 003-style numbers, not DV 30 or other forms', () => {
  assert.deepEqual(ids('dv 3'), [1, 4]);
  assert.deepEqual(ids('DV-3'), [1, 4]);
  assert.deepEqual(ids('dv3'), [1, 4]);
  assert.deepEqual(ids('DV No. 3'), [1, 4]);
});

test('"dv 4" matches zero-padded numbers', () => {
  assert.deepEqual(ids('dv 4'), [2]);
});

test('a bare abbreviation lists every document of that form', () => {
  assert.deepEqual(ids('dv'), [1, 2, 3, 4]);
});

test('plain text still searches number, entity and date', () => {
  assert.deepEqual(ids('gamma'), [3]);
  assert.deepEqual(ids('2026-12-05'), [5]);
  assert.deepEqual(ids('voucher beta'), [2]);
});

test('empty search returns everything', () => {
  assert.equal(ids('').length, 5);
});
