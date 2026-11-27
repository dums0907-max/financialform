const allowedStatuses = new Set(['Draft', 'For Review', 'Approved', 'Completed', 'Archived']);
const amountFields = new Set([
  'amountDue', 'amount', 'debit', 'credit', 'totalDebit', 'totalCredit', 'quantity', 'unitCost', 'totalCost',
  'receiptQty', 'receiptUnitCost', 'receiptTotalCost', 'issueQty', 'issueUnitCost',
  'issueTotalCost', 'balanceQty', 'balanceUnitCost', 'balanceTotalCost',
  'daysToConsume', 'reorderPoint', 'orsBursAmount', 'amountToReimburse'
]);
const signedAmountFields = new Set(['balance', 'endingBalance']);
const statusTransitions = {
  Draft: ['For Review', 'Archived'],
  'For Review': ['Draft', 'Approved', 'Archived'],
  Approved: ['Completed', 'Archived'],
  Completed: ['Archived'],
  Archived: ['Draft']
};

function moneyInCents(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim();
  if (!text) return null;
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(text)) return NaN;
  const amount = Number(text);
  const cents = Math.round(amount * 100);
  return Number.isSafeInteger(cents) ? cents : NaN;
}

function validateNumericFields(value, path = 'payload') {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const issue = validateNumericFields(value[index], `${path}[${index}]`);
      if (issue) return issue;
    }
    return null;
  }
  if (!value || typeof value !== 'object') return null;

  for (const [key, fieldValue] of Object.entries(value)) {
    const fieldPath = `${path}.${key}`;
    if ((amountFields.has(key) || signedAmountFields.has(key)) && fieldValue !== '' && fieldValue != null) {
      const cents = moneyInCents(fieldValue);
      if (!Number.isSafeInteger(cents)) return `${fieldPath} must be a valid amount with up to two decimal places.`;
      if (amountFields.has(key) && cents < 0) return `${fieldPath} cannot be negative.`;
    }
    const issue = validateNumericFields(fieldValue, fieldPath);
    if (issue) return issue;
  }
  return null;
}

function validateBalancedEntries(rows, label) {
  if (!Array.isArray(rows)) return `${label} must be a list of entries.`;
  let debitTotal = 0;
  let creditTotal = 0;
  let hasAmounts = false;

  for (const row of rows) {
    const debit = moneyInCents(row?.debit);
    const credit = moneyInCents(row?.credit);
    if (!Number.isSafeInteger(debit ?? 0) || !Number.isSafeInteger(credit ?? 0)) {
      return `${label} must contain valid debit and credit amounts.`;
    }
    if ((debit ?? 0) < 0 || (credit ?? 0) < 0) {
      return `${label} amounts cannot be negative.`;
    }
    if (debit != null || credit != null) hasAmounts = true;
    debitTotal += debit ?? 0;
    creditTotal += credit ?? 0;
  }

  if (hasAmounts && debitTotal !== creditTotal) {
    return `${label} must balance: total debit must equal total credit.`;
  }
  return null;
}

function validateSubsidiaryLedger(payload) {
  if (!Array.isArray(payload.rows)) return 'Subsidiary ledger transactions must be a list.';
  let debitTotal = 0;
  let creditTotal = 0;
  let balance = 0;
  for (const row of payload.rows) {
    const debit = moneyInCents(row?.debit) ?? 0;
    const credit = moneyInCents(row?.credit) ?? 0;
    debitTotal += debit;
    creditTotal += credit;
    balance += debit - credit;
    const declaredBalance = moneyInCents(row?.balance);
    if (declaredBalance != null && declaredBalance !== balance) {
      return 'Subsidiary ledger running balances do not match the debit and credit entries.';
    }
  }
  if (payload.totalDebit != null && moneyInCents(payload.totalDebit) !== debitTotal) {
    return 'Subsidiary ledger debit total does not match its transactions.';
  }
  if (payload.totalCredit != null && moneyInCents(payload.totalCredit) !== creditTotal) {
    return 'Subsidiary ledger credit total does not match its transactions.';
  }
  if (payload.endingBalance != null && moneyInCents(payload.endingBalance) !== balance) {
    return 'Subsidiary ledger ending balance does not match its transactions.';
  }
  return null;
}

function validateDocument(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'Invalid document data.';
  if (!body.formType) return 'Invalid form type.';
  if (!body.entityName || !String(body.entityName).trim()) return 'Entity name is required.';
  if (!body.payload || typeof body.payload !== 'object' || Array.isArray(body.payload)) return 'Form data is required.';

  const numericIssue = validateNumericFields(body.payload);
  if (numericIssue) return numericIssue;

  if (body.formType === 'subsidiary-ledger') {
    const issue = validateSubsidiaryLedger(body.payload);
    if (issue) return issue;
  }
  if (body.formType === 'journal-entry-voucher') {
    const issue = validateBalancedEntries(body.payload.tables?.entries, 'Journal entry voucher accounting entries');
    if (issue) return issue;
  }
  if (body.formType === 'disbursement-voucher') {
    const issue = validateBalancedEntries(body.payload.tables?.accountingEntries, 'Disbursement voucher accounting entries');
    if (issue) return issue;

    const items = Array.isArray(body.payload.items) ? body.payload.items : [];
    const itemTotal = items.reduce((total, item) => {
      const amount = moneyInCents(item?.amount);
      return total + (amount ?? 0);
    }, 0);
    const declaredTotal = moneyInCents(body.payload.amountDue);
    if (declaredTotal != null && itemTotal !== declaredTotal) {
      return 'Disbursement amount due must match the total of its item amounts.';
    }
  }

  return null;
}

function nextStatuses(status) {
  return statusTransitions[status] || [];
}

function isAllowedStatus(status) {
  return allowedStatuses.has(status);
}

// Every status from which a document may move to `target`.
function statusesThatCanMoveTo(target) {
  return Object.keys(statusTransitions).filter(status => statusTransitions[status].includes(target));
}

module.exports = { validateDocument, nextStatuses, isAllowedStatus, statusesThatCanMoveTo };
