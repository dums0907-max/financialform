const express = require('express');
const { rpc } = require('../config/database');
const { validateDocument, isAllowedStatus, statusesThatCanMoveTo } = require('../documentValidation');
const { searchDocuments } = require('../documentSearch');
const router = express.Router();

const allowed = new Set([
  'purchase-order',
  'purchase-request',
  'supplies-ledger-card',
  'stock-card',
  'liquidation-report',
  'general-ledger',
  'journal-entry-voucher',
  'disbursement-voucher',
  'subsidiary-ledger'
]);
const formTypes = [...allowed];

// Documents without a date are reported under the day they were created, in this time zone.
const timeZone = /^[A-Za-z_]+(?:\/[A-Za-z_+\-0-9]+)*$/.test(process.env.APP_TIMEZONE || '')
  ? process.env.APP_TIMEZONE
  : 'Asia/Manila';

function actorOf(req) {
  return req.actor || 'Local workspace';
}

function sendError(res, error, status = 500) {
  console.error(error);
  // Do not show database error text to users on the public site.
  const message = process.env.VERCEL ? 'Something went wrong. Please try again.' : error.message;
  return res.status(status).json({ message });
}

function isValidDate(value) {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
    && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

function validateRequestBody(body) {
  if (!body || !allowed.has(body.formType)) return 'Invalid form type.';
  if (body.documentDate && !isValidDate(body.documentDate)) return 'Document date must be a valid calendar date.';
  return validateDocument(body);
}

// Ids are database numbers; anything else is simply "not found".
router.param('id', (req, res, next, id) => {
  if (!/^\d{1,15}$/.test(id)) return res.status(404).json({ message: 'Document not found.' });
  return next();
});

async function changeDocumentStatus(id, targetStatus, actor, res) {
  if (!isAllowedStatus(targetStatus)) {
    return res.status(400).json({ message: 'Invalid document status.' });
  }
  try {
    const result = await rpc('ffs_change_status', {
      p_id: Number(id), p_form_types: formTypes, p_target: targetStatus,
      p_allowed_from: statusesThatCanMoveTo(targetStatus), p_actor: actor
    });
    if (result?.result === 'not_found') return res.status(404).json({ message: 'Document not found.' });
    if (result?.result === 'bad_transition') {
      return res.status(409).json({ message: `Cannot change status from ${result.from} to ${targetStatus}.` });
    }
    return res.json({ message: `Document status changed to ${targetStatus}.`, status: targetStatus });
  } catch (error) {
    return sendError(res, error);
  }
}

router.get('/', async (req, res) => {
  try {
    const { q = '', formType = '', status = '' } = req.query;
    if (formType && !allowed.has(formType)) return res.status(400).json({ message: 'Invalid form type.' });
    if (status && !isAllowedStatus(status)) return res.status(400).json({ message: 'Invalid document status.' });
    // The text search is done here (not in SQL) so "dv 3" / "DV-003" style queries work.
    const rows = await rpc('ffs_list_documents', {
      p_form_types: formTypes, p_q: null, p_form_type: formType || null, p_status: status || null
    });
    res.json(searchDocuments(rows || [], String(q)));
  } catch (error) { sendError(res, error); }
});

router.get('/reports', async (req, res) => {
  try {
    const { from = '', to = '', formType = '', status = '' } = req.query;
    if (from && !isValidDate(from)) return res.status(400).json({ message: 'Start date must be a valid calendar date.' });
    if (to && !isValidDate(to)) return res.status(400).json({ message: 'End date must be a valid calendar date.' });
    if (from && to && from > to) return res.status(400).json({ message: 'Start date cannot be after end date.' });
    if (formType && !allowed.has(formType)) return res.status(400).json({ message: 'Invalid form type.' });
    if (status && !isAllowedStatus(status)) return res.status(400).json({ message: 'Invalid document status.' });

    const rows = (await rpc('ffs_report', {
      p_form_types: formTypes, p_from: from || null, p_to: to || null,
      p_form_type: formType || null, p_status: status || null, p_tz: timeZone
    })) || [];
    const summary = rows.reduce((result, row) => {
      result.document_count += 1;
      result.disbursement_total += Number(row.amount_due || 0);
      result.ledger_debit_total += Number(row.ledger_debit || 0);
      return result;
    }, { document_count: 0, disbursement_total: 0, ledger_debit_total: 0 });
    res.json({ summary, rows });
  } catch (error) { sendError(res, error); }
});

router.get('/analytics', async (req, res) => {
  try {
    const data = await rpc('ffs_analytics', { p_form_types: formTypes, p_tz: timeZone });
    res.json({ summary: data?.summary || {}, monthly: data?.monthly || [] });
  } catch (error) { sendError(res, error); }
});

router.get('/:id/activity', async (req, res) => {
  try {
    const rows = await rpc('ffs_document_activity', { p_id: Number(req.params.id), p_form_types: formTypes });
    if (rows === null || rows === undefined) return res.status(404).json({ message: 'Document not found.' });
    res.json(rows);
  } catch (error) { sendError(res, error); }
});

router.patch('/:id/status', async (req, res) => changeDocumentStatus(req.params.id, req.body?.status, actorOf(req), res));

router.get('/:id', async (req, res) => {
  try {
    const row = await rpc('ffs_get_document', { p_id: Number(req.params.id), p_form_types: formTypes });
    if (!row) return res.status(404).json({ message: 'Document not found.' });
    res.json(row);
  } catch (error) { sendError(res, error); }
});

router.post('/', async (req, res) => {
  const issue = validateRequestBody(req.body);
  if (issue) return res.status(400).json({ message: issue });
  try {
    const b = req.body;
    const id = await rpc('ffs_create_document', {
      p_form_type: b.formType, p_document_no: b.documentNo || null, p_entity_name: b.entityName,
      p_document_date: b.documentDate || null, p_payload: b.payload, p_actor: actorOf(req)
    });
    res.status(201).json({ id: Number(id), message: 'Document saved.' });
  } catch (error) { sendError(res, error); }
});

router.put('/:id', async (req, res) => {
  const issue = validateRequestBody(req.body);
  if (issue) return res.status(400).json({ message: issue });
  try {
    const b = req.body;
    const outcome = await rpc('ffs_update_document', {
      p_id: Number(req.params.id), p_form_types: formTypes, p_form_type: b.formType,
      p_document_no: b.documentNo || null, p_entity_name: b.entityName,
      p_document_date: b.documentDate || null, p_payload: b.payload, p_actor: actorOf(req)
    });
    switch (outcome?.result) {
      case 'ok': return res.json({ message: 'Document updated.' });
      case 'not_found': return res.status(404).json({ message: 'Document not found.' });
      case 'not_draft':
        return res.status(409).json({ message: 'Only draft documents can be edited. Return the document to Draft first.' });
      case 'type_mismatch':
        return res.status(400).json({ message: 'A saved document cannot be changed to a different form type.' });
      default: throw new Error('Unexpected response from the database.');
    }
  } catch (error) { sendError(res, error); }
});

router.delete('/:id', async (req, res) => changeDocumentStatus(req.params.id, 'Archived', actorOf(req), res));

module.exports = router;
