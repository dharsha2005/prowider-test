BEGIN;
CREATE TABLE IF NOT EXISTS services (
  id smallint PRIMARY KEY CHECK (id BETWEEN 1 AND 3),
  name text NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS providers (
  id smallint PRIMARY KEY CHECK (id BETWEEN 1 AND 8),
  name text NOT NULL UNIQUE,
  active boolean NOT NULL DEFAULT true,
  subscription_status text NOT NULL DEFAULT 'active' CHECK (subscription_status IN ('active','inactive')),
  monthly_quota integer NOT NULL DEFAULT 10 CHECK (monthly_quota = 10),
  quota_used integer NOT NULL DEFAULT 0 CHECK (quota_used BETWEEN 0 AND monthly_quota),
  quota_month date NOT NULL DEFAULT (date_trunc('month', now() AT TIME ZONE 'UTC')::date),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS provider_services (
  provider_id smallint REFERENCES providers(id),
  service_id smallint REFERENCES services(id),
  PRIMARY KEY (provider_id,service_id)
);
CREATE TABLE IF NOT EXISTS rotation (
  service_id smallint PRIMARY KEY REFERENCES services(id),
  next_index integer NOT NULL DEFAULT 0 CHECK (next_index >= 0)
);
CREATE TABLE IF NOT EXISTS enquiries (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_name text NOT NULL,
  mobile text NOT NULL CHECK (mobile ~ '^[0-9]{10}$'),
  city text NOT NULL,
  service_id smallint NOT NULL REFERENCES services(id),
  description text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','allocated')),
  pending_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  allocated_at timestamptz,
  CONSTRAINT unique_mobile_service UNIQUE (mobile,service_id),
  CONSTRAINT allocation_state CHECK (
    (status='pending' AND allocated_at IS NULL AND pending_reason IS NOT NULL)
    OR (status='allocated' AND allocated_at IS NOT NULL AND pending_reason IS NULL)
  )
);
CREATE TABLE IF NOT EXISTS assignments (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  enquiry_id bigint NOT NULL REFERENCES enquiries(id),
  provider_id smallint NOT NULL REFERENCES providers(id),
  received_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT unique_lead_provider UNIQUE(enquiry_id, provider_id)
);
CREATE INDEX IF NOT EXISTS assignments_provider_date ON assignments(provider_id,received_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS enquiries_pending ON enquiries(id) WHERE status='pending';
CREATE TABLE IF NOT EXISTS notifications (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assignment_id bigint NOT NULL UNIQUE REFERENCES assignments(id),
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sent','failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
  simulate_failure_once boolean NOT NULL DEFAULT false,
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notification_retry ON notifications(id) WHERE status!='sent';
CREATE TABLE IF NOT EXISTS payments (
  id uuid PRIMARY KEY,
  provider_id smallint NOT NULL REFERENCES providers(id),
  amount_minor integer NOT NULL DEFAULT 10000 CHECK (amount_minor > 0),
  currency text NOT NULL DEFAULT 'INR',
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','succeeded','failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);
CREATE TABLE IF NOT EXISTS payment_events (
  event_id text PRIMARY KEY,
  payment_id uuid NOT NULL REFERENCES payments(id),
  event_type text NOT NULL CHECK(event_type IN ('payment.succeeded','payment.failed')),
  payload_hash text NOT NULL,
  outcome text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payment_events_payment ON payment_events(payment_id);
INSERT INTO services(id,name) VALUES (1,'Service 1'),(2,'Service 2'),(3,'Service 3') ON CONFLICT DO NOTHING;
INSERT INTO providers(id,name)
SELECT i,'Provider '||i FROM generate_series(1,8) AS i ON CONFLICT DO NOTHING;
INSERT INTO provider_services(provider_id,service_id)
SELECT i, CASE WHEN i<=4 THEN 1 ELSE 2 END FROM generate_series(1,8) AS i
UNION ALL SELECT i,3 FROM generate_series(1,8) AS i ON CONFLICT DO NOTHING;
INSERT INTO rotation(service_id) VALUES (1),(2),(3) ON CONFLICT DO NOTHING;
COMMIT;
