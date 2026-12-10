-- Financial Forms System: Supabase (PostgreSQL) schema + database functions
-- Paste this whole file into Supabase > SQL Editor > New query, then click Run.
-- It is safe to run more than once (it never deletes data).

CREATE TABLE IF NOT EXISTS documents (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  form_type TEXT NOT NULL,
  document_no TEXT NULL,
  entity_name TEXT NULL,
  document_date DATE NULL,
  status TEXT NOT NULL DEFAULT 'Draft'
    CHECK (status IN ('Draft','For Review','Approved','Completed','Archived')),
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_documents_form_type ON documents (form_type);
CREATE INDEX IF NOT EXISTS idx_documents_document_no ON documents (document_no);
CREATE INDEX IF NOT EXISTS idx_documents_entity_name ON documents (entity_name);
CREATE INDEX IF NOT EXISTS idx_documents_document_date ON documents (document_date);
CREATE INDEX IF NOT EXISTS idx_documents_status ON documents (status);

-- Keep updated_at current on every UPDATE (MySQL did this with ON UPDATE CURRENT_TIMESTAMP).
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_documents_updated_at ON documents;
CREATE TRIGGER trg_documents_updated_at
  BEFORE UPDATE ON documents
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS subsidiary_ledger (
  document_id BIGINT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
  account_of TEXT,
  office_address TEXT,
  contact_person TEXT,
  contact_details TEXT,
  fund_cluster TEXT,
  gl_code TEXT,
  sl_code TEXT
);

CREATE TABLE IF NOT EXISTS disbursement_voucher (
  document_id BIGINT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
  fund_cluster TEXT,
  dv_number TEXT,
  payment_mode TEXT,
  payee TEXT,
  tin_employee_no TEXT,
  ors_burs_no TEXT,
  address TEXT,
  amount_due NUMERIC(15,2) DEFAULT 0,
  supervisor_name TEXT
);

CREATE TABLE IF NOT EXISTS activity_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  document_id BIGINT NULL REFERENCES documents(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  details TEXT,
  actor TEXT NOT NULL DEFAULT 'Local workspace',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_activity_logs_document_id ON activity_logs (document_id);


-- =====================================================================================
-- Database functions. The web server calls these through Supabase's API using the secret
-- key. Doing each save inside one function keeps multi-table changes all-or-nothing.
-- =====================================================================================

CREATE OR REPLACE FUNCTION ffs_ping() RETURNS boolean
LANGUAGE sql STABLE SET search_path = public
AS $$ SELECT true $$;

-- Keeps the two detail tables in step with a document's JSON payload.
CREATE OR REPLACE FUNCTION ffs_sync_detail(p_id bigint, p_form_type text, p_document_no text, p_payload jsonb)
RETURNS void LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF p_form_type = 'subsidiary-ledger' THEN
    INSERT INTO subsidiary_ledger (document_id, account_of, office_address, contact_person, contact_details, fund_cluster, gl_code, sl_code)
    VALUES (p_id,
      coalesce(p_payload->>'accountOf', ''), coalesce(p_payload->>'officeAddress', ''),
      coalesce(p_payload->>'contactPerson', ''), coalesce(p_payload->>'contactDetails', ''),
      coalesce(p_payload->>'fundCluster', ''), coalesce(p_payload->>'glCode', ''), coalesce(p_payload->>'slCode', ''))
    ON CONFLICT (document_id) DO UPDATE SET account_of = EXCLUDED.account_of,
      office_address = EXCLUDED.office_address, contact_person = EXCLUDED.contact_person,
      contact_details = EXCLUDED.contact_details, fund_cluster = EXCLUDED.fund_cluster,
      gl_code = EXCLUDED.gl_code, sl_code = EXCLUDED.sl_code;
    DELETE FROM disbursement_voucher WHERE document_id = p_id;
  ELSIF p_form_type = 'disbursement-voucher' THEN
    INSERT INTO disbursement_voucher (document_id, fund_cluster, dv_number, payment_mode, payee, tin_employee_no, ors_burs_no, address, amount_due, supervisor_name)
    VALUES (p_id,
      coalesce(p_payload->>'fundCluster', ''), coalesce(p_document_no, ''), coalesce(p_payload->>'paymentMode', ''),
      coalesce(p_payload->>'payee', ''), coalesce(p_payload->>'tinEmployeeNo', ''), coalesce(p_payload->>'orsBursNo', ''),
      coalesce(p_payload->>'address', ''), coalesce(nullif(p_payload->>'amountDue', ''), '0')::numeric,
      coalesce(p_payload->>'supervisorName', ''))
    ON CONFLICT (document_id) DO UPDATE SET fund_cluster = EXCLUDED.fund_cluster,
      dv_number = EXCLUDED.dv_number, payment_mode = EXCLUDED.payment_mode, payee = EXCLUDED.payee,
      tin_employee_no = EXCLUDED.tin_employee_no, ors_burs_no = EXCLUDED.ors_burs_no,
      address = EXCLUDED.address, amount_due = EXCLUDED.amount_due, supervisor_name = EXCLUDED.supervisor_name;
    DELETE FROM subsidiary_ledger WHERE document_id = p_id;
  ELSE
    DELETE FROM subsidiary_ledger WHERE document_id = p_id;
    DELETE FROM disbursement_voucher WHERE document_id = p_id;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION ffs_create_document(
  p_form_type text, p_document_no text, p_entity_name text, p_document_date date, p_payload jsonb, p_actor text)
RETURNS bigint LANGUAGE plpgsql SET search_path = public
AS $$
DECLARE v_id bigint;
BEGIN
  INSERT INTO documents (form_type, document_no, entity_name, document_date, status, payload)
  VALUES (p_form_type, nullif(p_document_no, ''), p_entity_name, p_document_date, 'Draft', p_payload)
  RETURNING id INTO v_id;
  PERFORM ffs_sync_detail(v_id, p_form_type, p_document_no, p_payload);
  INSERT INTO activity_logs (document_id, action, details, actor)
  VALUES (v_id, 'CREATE', 'Created ' || p_form_type || ' as Draft.', p_actor);
  RETURN v_id;
END;
$$;

-- Returns {"result": "ok" | "not_found" | "not_draft" | "type_mismatch"}.
CREATE OR REPLACE FUNCTION ffs_update_document(
  p_id bigint, p_form_types text[], p_form_type text, p_document_no text, p_entity_name text,
  p_document_date date, p_payload jsonb, p_actor text)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public
AS $$
DECLARE
  cur documents%ROWTYPE;
  v_changed text[];
BEGIN
  SELECT * INTO cur FROM documents WHERE id = p_id AND form_type = ANY (p_form_types) FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('result', 'not_found'); END IF;
  IF cur.status <> 'Draft' THEN RETURN jsonb_build_object('result', 'not_draft'); END IF;
  IF cur.form_type <> p_form_type THEN RETURN jsonb_build_object('result', 'type_mismatch'); END IF;

  -- JSONB compares values regardless of key order, so only real edits are listed.
  SELECT coalesce(array_agg(k ORDER BY k), '{}') INTO v_changed
  FROM (
    SELECT k FROM (
      SELECT jsonb_object_keys(cur.payload) AS k
      UNION
      SELECT jsonb_object_keys(p_payload)
    ) keys
    WHERE (cur.payload -> k) IS DISTINCT FROM (p_payload -> k)
  ) changed;
  IF cur.document_no IS DISTINCT FROM nullif(p_document_no, '') THEN v_changed := array_append(v_changed, 'document number'::text); END IF;
  IF cur.entity_name IS DISTINCT FROM p_entity_name THEN v_changed := array_append(v_changed, 'entity name'::text); END IF;
  IF cur.document_date IS DISTINCT FROM p_document_date THEN v_changed := array_append(v_changed, 'document date'::text); END IF;

  UPDATE documents
     SET document_no = nullif(p_document_no, ''), entity_name = p_entity_name,
         document_date = p_document_date, payload = p_payload
   WHERE id = p_id;
  PERFORM ffs_sync_detail(p_id, p_form_type, p_document_no, p_payload);
  INSERT INTO activity_logs (document_id, action, details, actor)
  VALUES (p_id, 'UPDATE',
    'Updated ' || p_form_type || '. Changed: ' ||
      CASE WHEN cardinality(v_changed) = 0 THEN 'no values' ELSE array_to_string(v_changed, ', ') END || '.',
    p_actor);
  RETURN jsonb_build_object('result', 'ok');
END;
$$;

-- p_allowed_from lists the statuses the document may currently have for this change to be allowed.
-- Returns {"result": "ok" | "not_found" | "bad_transition", "from": <current status>}.
CREATE OR REPLACE FUNCTION ffs_change_status(
  p_id bigint, p_form_types text[], p_target text, p_allowed_from text[], p_actor text)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public
AS $$
DECLARE v_current text;
BEGIN
  SELECT status INTO v_current FROM documents WHERE id = p_id AND form_type = ANY (p_form_types) FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('result', 'not_found'); END IF;
  IF NOT (v_current = ANY (p_allowed_from)) THEN
    RETURN jsonb_build_object('result', 'bad_transition', 'from', v_current);
  END IF;
  UPDATE documents SET status = p_target WHERE id = p_id;
  INSERT INTO activity_logs (document_id, action, details, actor)
  VALUES (p_id,
    CASE WHEN p_target = 'Archived' THEN 'ARCHIVE' WHEN p_target = 'Draft' THEN 'RESTORE' ELSE 'STATUS' END,
    'Status changed from ' || v_current || ' to ' || p_target || '.', p_actor);
  RETURN jsonb_build_object('result', 'ok', 'from', v_current);
END;
$$;

CREATE OR REPLACE FUNCTION ffs_list_documents(
  p_form_types text[], p_q text DEFAULT NULL, p_form_type text DEFAULT NULL, p_status text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public
AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.updated_at DESC, t.id DESC), '[]'::jsonb)
  FROM (
    SELECT d.id, d.form_type, d.document_no, d.entity_name, d.document_date, d.status, d.created_at, d.updated_at
    FROM documents d
    WHERE d.form_type = ANY (p_form_types)
      AND (p_form_type IS NULL OR d.form_type = p_form_type)
      AND (p_status IS NULL OR d.status = p_status)
      AND (p_q IS NULL OR p_q = ''
           OR d.document_no ILIKE '%' || p_q || '%'
           OR d.entity_name ILIKE '%' || p_q || '%'
           OR to_char(d.document_date, 'YYYY-MM-DD') ILIKE '%' || p_q || '%')
  ) t
$$;

CREATE OR REPLACE FUNCTION ffs_get_document(p_id bigint, p_form_types text[])
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public
AS $$
  SELECT to_jsonb(d) FROM documents d WHERE d.id = p_id AND d.form_type = ANY (p_form_types)
$$;

-- Returns NULL when the document does not exist, otherwise its history (newest first).
CREATE OR REPLACE FUNCTION ffs_document_activity(p_id bigint, p_form_types text[])
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public
AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM documents d WHERE d.id = p_id AND d.form_type = ANY (p_form_types))
    THEN coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', l.id, 'action', l.action, 'details', l.details,
                                          'actor', l.actor, 'created_at', l.created_at)
                       ORDER BY l.created_at DESC, l.id DESC)
      FROM activity_logs l WHERE l.document_id = p_id), '[]'::jsonb)
    ELSE NULL
  END
$$;

CREATE OR REPLACE FUNCTION ffs_report(
  p_form_types text[], p_from date, p_to date, p_form_type text, p_status text, p_tz text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public
AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.report_date DESC, r.id DESC), '[]'::jsonb)
  FROM (
    SELECT * FROM (
      SELECT d.id, d.form_type, d.document_no, d.entity_name,
        coalesce(d.document_date, (d.created_at AT TIME ZONE p_tz)::date) AS report_date,
        d.status,
        CASE WHEN d.form_type = 'disbursement-voucher'
          THEN coalesce(nullif(d.payload->>'amountDue', '')::numeric(15,2), 0) ELSE 0 END AS amount_due,
        CASE WHEN d.form_type = 'subsidiary-ledger'
          THEN coalesce(nullif(d.payload->>'totalDebit', '')::numeric(15,2), 0) ELSE 0 END AS ledger_debit
      FROM documents d
      WHERE d.form_type = ANY (p_form_types)
        AND (p_form_type IS NULL OR d.form_type = p_form_type)
        AND (p_status IS NULL OR d.status = p_status)
    ) x
    WHERE (p_from IS NULL OR x.report_date >= p_from)
      AND (p_to IS NULL OR x.report_date <= p_to)
  ) r
$$;

CREATE OR REPLACE FUNCTION ffs_analytics(p_form_types text[], p_tz text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public
AS $$
  WITH base AS (
    SELECT d.form_type, d.status,
      coalesce(d.document_date, (d.created_at AT TIME ZONE p_tz)::date) AS rd,
      CASE WHEN d.form_type = 'disbursement-voucher'
        THEN coalesce(nullif(d.payload->>'amountDue', '')::numeric(15,2), 0) ELSE 0 END AS dv_amount,
      CASE WHEN d.form_type = 'subsidiary-ledger'
        THEN coalesce(nullif(d.payload->>'totalDebit', '')::numeric(15,2), 0) ELSE 0 END AS sl_debit
    FROM documents d
    WHERE d.form_type = ANY (p_form_types)
  )
  SELECT jsonb_build_object(
    'summary', (
      SELECT jsonb_build_object(
        'total_documents', count(*),
        'ledger_count', count(*) FILTER (WHERE form_type = 'subsidiary-ledger'),
        'voucher_count', count(*) FILTER (WHERE form_type = 'disbursement-voucher'),
        'other_form_count', count(*) FILTER (WHERE form_type NOT IN ('subsidiary-ledger', 'disbursement-voucher')),
        'draft_count', count(*) FILTER (WHERE status = 'Draft'),
        'for_review_count', count(*) FILTER (WHERE status = 'For Review'),
        'approved_count', count(*) FILTER (WHERE status = 'Approved'),
        'completed_count', count(*) FILTER (WHERE status = 'Completed'),
        'archived_count', count(*) FILTER (WHERE status = 'Archived'),
        'disbursement_total', coalesce(sum(dv_amount), 0),
        'ledger_debit_total', coalesce(sum(sl_debit), 0))
      FROM base),
    'monthly', (
      SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.month), '[]'::jsonb)
      FROM (
        SELECT to_char(rd, 'YYYY-MM') AS month,
          count(*) AS document_count,
          count(*) FILTER (WHERE form_type = 'subsidiary-ledger') AS ledger_count,
          count(*) FILTER (WHERE form_type = 'disbursement-voucher') AS voucher_count,
          coalesce(sum(dv_amount), 0) AS voucher_amount_due,
          coalesce(sum(sl_debit), 0) AS ledger_debit_total
        FROM base
        WHERE rd >= date_trunc('year', now() AT TIME ZONE p_tz)::date
          AND rd < (date_trunc('year', now() AT TIME ZONE p_tz) + interval '1 year')::date
        GROUP BY to_char(rd, 'YYYY-MM')
      ) m)
  )
$$;

-- =====================================================================================
-- SIGN-IN USERS
-- People who may sign in to the website. Passwords are stored ONLY as salted scrypt hashes
-- (never as plain text). Create accounts with:  npm run create-user -- <username>
-- =====================================================================================

CREATE TABLE IF NOT EXISTS app_users (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username TEXT NOT NULL CHECK (username ~ '^[A-Za-z0-9._-]{3,50}$'),
  full_name TEXT NULL,
  password_hash TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ NULL,
  last_login_at TIMESTAMPTZ NULL,
  password_changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Usernames are unique regardless of upper/lower case ("Admin" and "admin" are the same person).
CREATE UNIQUE INDEX IF NOT EXISTS idx_app_users_username ON app_users (lower(username));

-- Used at sign-in: returns the user (including the password hash) or NULL.
CREATE OR REPLACE FUNCTION ffs_get_user(p_username text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'id', id, 'username', username, 'full_name', full_name, 'password_hash', password_hash,
    'is_active', is_active, 'locked_until', locked_until
  ) FROM app_users WHERE lower(username) = lower(p_username)
$$;

-- Used on every request: confirms the person still exists and is active. No password hash.
-- password_changed is in seconds since 1970; sessions issued before it are no longer valid.
CREATE OR REPLACE FUNCTION ffs_get_user_by_id(p_id bigint) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'id', id, 'username', username, 'full_name', full_name, 'is_active', is_active,
    'password_changed', floor(extract(epoch FROM password_changed_at))
  ) FROM app_users WHERE id = p_id
$$;

-- Records a sign-in attempt. After p_max_attempts wrong passwords in a row the account is
-- locked for p_lock_minutes.
CREATE OR REPLACE FUNCTION ffs_record_login(p_id bigint, p_success boolean, p_max_attempts int, p_lock_minutes int)
RETURNS void
LANGUAGE sql SET search_path = public
AS $$
  UPDATE app_users SET
    failed_attempts = CASE WHEN p_success THEN 0
                           WHEN failed_attempts + 1 >= p_max_attempts THEN 0
                           ELSE failed_attempts + 1 END,
    locked_until = CASE WHEN p_success THEN NULL
                        WHEN failed_attempts + 1 >= p_max_attempts THEN now() + make_interval(mins => p_lock_minutes)
                        ELSE locked_until END,
    last_login_at = CASE WHEN p_success THEN now() ELSE last_login_at END
  WHERE id = p_id
$$;

-- Returns {"result": "ok" | "exists"}.
CREATE OR REPLACE FUNCTION ffs_create_user(p_username text, p_full_name text, p_hash text) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  INSERT INTO app_users (username, full_name, password_hash) VALUES (p_username, NULLIF(p_full_name, ''), p_hash);
  RETURN jsonb_build_object('result', 'ok');
EXCEPTION WHEN unique_violation THEN
  RETURN jsonb_build_object('result', 'exists');
END
$$;

-- Returns {"result": "ok" | "not_found"}. Also unlocks the account and signs the person out everywhere.
CREATE OR REPLACE FUNCTION ffs_set_password(p_username text, p_hash text) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  UPDATE app_users SET password_hash = p_hash, password_changed_at = now(), failed_attempts = 0,
    locked_until = NULL, updated_at = now()
  WHERE lower(username) = lower(p_username);
  IF NOT FOUND THEN RETURN jsonb_build_object('result', 'not_found'); END IF;
  RETURN jsonb_build_object('result', 'ok');
END
$$;

-- Turns an account on or off. Returns {"result": "ok" | "not_found"}.
CREATE OR REPLACE FUNCTION ffs_set_user_active(p_username text, p_active boolean) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  UPDATE app_users SET is_active = p_active, updated_at = now() WHERE lower(username) = lower(p_username);
  IF NOT FOUND THEN RETURN jsonb_build_object('result', 'not_found'); END IF;
  RETURN jsonb_build_object('result', 'ok');
END
$$;

CREATE OR REPLACE FUNCTION ffs_list_users() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public
AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'username', username, 'full_name', full_name, 'is_active', is_active,
    'last_login_at', last_login_at, 'created_at', created_at) ORDER BY lower(username)), '[]'::jsonb)
  FROM app_users
$$;

-- =====================================================================================
-- SECURITY
-- Supabase exposes the "public" schema to anyone holding the project's public (publishable /
-- anon) key. Everything here is locked so that ONLY the secret key (the service_role) can
-- touch the tables or call the functions above:
--   * Row Level Security is on with no policies, so public-key requests see no rows;
--   * table and function access is removed from the public roles.
-- Never put the secret key in the web page or in GitHub; it belongs only in Vercel's
-- environment variables.
-- =====================================================================================
ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE subsidiary_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE disbursement_voucher ENABLE ROW LEVEL SECURITY;
ALTER TABLE activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_users ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON documents, subsidiary_ledger, disbursement_voucher, activity_logs, app_users FROM anon, authenticated;
GRANT ALL ON documents, subsidiary_ledger, disbursement_voucher, activity_logs, app_users TO service_role;

DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname LIKE 'ffs\_%'
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig);
  END LOOP;
END $$;

-- Make the new functions visible to Supabase's API immediately.
NOTIFY pgrst, 'reload schema';
