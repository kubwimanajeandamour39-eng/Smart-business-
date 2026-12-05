-- SMART BUSINESS — Safe Additive Migration 002
-- Adds negative-stock policy, refund COGS reversal, capital & financial ledger, and platform support tickets.

ALTER TABLE business_settings
  ADD COLUMN IF NOT EXISTS allow_negative_stock BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE refunds
  ADD COLUMN IF NOT EXISTS cogs_reversed NUMERIC(14,2) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS capital_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('CONTRIBUTION', 'WITHDRAWAL')),
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  payment_method TEXT NOT NULL DEFAULT 'Cash',
  note TEXT NOT NULL DEFAULT '',
  recorded_by UUID NOT NULL REFERENCES profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS financial_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  account_code TEXT NOT NULL,
  payment_method TEXT NOT NULL DEFAULT '',
  debit NUMERIC(14,2) NOT NULL DEFAULT 0,
  credit NUMERIC(14,2) NOT NULL DEFAULT 0,
  amount_signed NUMERIC(14,2) NOT NULL DEFAULT 0,
  reference_type TEXT NOT NULL,
  reference_id UUID NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  user_id UUID NOT NULL REFERENCES profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS support_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_number TEXT NOT NULL UNIQUE,
  business_id UUID REFERENCES businesses(id) ON DELETE SET NULL,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  subject TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL,
  screenshot_url TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE capital_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE financial_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_tickets ENABLE ROW LEVEL SECURITY;

CREATE POLICY "tenant_iso_capital" ON capital_entries
  FOR ALL USING (public.is_business_member(business_id))
  WITH CHECK (public.is_business_member(business_id));

CREATE POLICY "tenant_iso_ledger" ON financial_ledger
  FOR ALL USING (public.is_business_member(business_id))
  WITH CHECK (public.is_business_member(business_id));

CREATE POLICY "user_support_tickets_select" ON support_tickets
  FOR SELECT USING (user_id = auth.uid());

CREATE POLICY "user_support_tickets_insert" ON support_tickets
  FOR INSERT WITH CHECK (user_id = auth.uid());
