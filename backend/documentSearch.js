// Smarter document search: understands form abbreviations ("dv 3", "DV-3", "dv3", "po 12") and
// matches numbers exactly, so "dv 3" finds DV 3 / DV-003 / 2024-12-003 but not DV 30 or DV 13.

const FORM_ALIASES = {
  po: 'purchase-order',
  pr: 'purchase-request',
  slc: 'supplies-ledger-card',
  sc: 'stock-card',
  lr: 'liquidation-report',
  gl: 'general-ledger',
  jev: 'journal-entry-voucher',
  dv: 'disbursement-voucher',
  sl: 'subsidiary-ledger'
};

const FORM_LABELS = {
  'purchase-order': 'purchase order',
  'purchase-request': 'purchase request',
  'supplies-ledger-card': 'supplies ledger card',
  'stock-card': 'stock card',
  'liquidation-report': 'liquidation report',
  'general-ledger': 'general ledger',
  'journal-entry-voucher': 'journal entry voucher',
  'disbursement-voucher': 'disbursement voucher',
  'subsidiary-ledger': 'subsidiary ledger'
};

const stripZeros = (digits) => digits.replace(/^0+(?=\d)/, '');
const digitRuns = (text) => (String(text || '').match(/\d+/g) || []).map(stripZeros);

// Turns "DV-3", "dv3", "DV No. 3" into { formType, tokens: ['3'] }; other text is just tokens.
function parseQuery(raw) {
  let tokens = String(raw || '').toLowerCase().split(/[\s#]+/).filter(Boolean);
  let formType = null;
  if (tokens.length) {
    const glued = /^([a-z]+)[-.:]?(\d+)$/.exec(tokens[0]); // dv3, dv-3
    const head = glued ? glued[1] : tokens[0].replace(/[-.:]+$/, '');
    if (FORM_ALIASES[head]) {
      formType = FORM_ALIASES[head];
      tokens = [...(glued ? [glued[2]] : []), ...tokens.slice(1)].filter((t) => !/^no\.?$/.test(t));
    }
  }
  return { formType, tokens };
}

function matchesDocument(doc, parsed) {
  if (parsed.formType && doc.form_type !== parsed.formType) return false;
  const haystack = [doc.document_no, doc.entity_name, doc.document_date, FORM_LABELS[doc.form_type]]
    .map((v) => String(v || '').toLowerCase()).join(' | ');
  const runs = digitRuns(doc.document_no);
  return parsed.tokens.every((token) => {
    // With a form abbreviation ("dv 3") a number means the document NUMBER, exactly.
    if (parsed.formType && /^\d+$/.test(token)) return runs.includes(stripZeros(token));
    return haystack.includes(token);
  });
}

function searchDocuments(rows, query) {
  const parsed = parseQuery(query);
  if (!parsed.formType && !parsed.tokens.length) return rows;
  return rows.filter((doc) => matchesDocument(doc, parsed));
}

module.exports = { searchDocuments, parseQuery };
