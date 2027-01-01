-- Migration: Create IAP subscriptions and Google Play RTDN webhook events tables
-- Date: 2027-01-02
-- Idempotent migration for Azure PostgreSQL

BEGIN;

CREATE TABLE IF NOT EXISTS public.iap_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  provider text NOT NULL,
  product_id text NOT NULL,
  purchase_token text NOT NULL UNIQUE,
  latest_order_id text,
  subscription_state text,
  auto_renewing boolean,
  expires_at timestamptz,
  raw_payload jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_iap_subscriptions_user_id
  ON public.iap_subscriptions (user_id);

CREATE INDEX IF NOT EXISTS idx_iap_subscriptions_user_provider
  ON public.iap_subscriptions (user_id, provider);

CREATE INDEX IF NOT EXISTS idx_iap_subscriptions_expires_at
  ON public.iap_subscriptions (expires_at);

CREATE TABLE IF NOT EXISTS public.iap_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL,
  message_id text UNIQUE,
  notification_type text NOT NULL,
  purchase_token text,
  user_id uuid,
  status text NOT NULL,
  error_message text,
  payload jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_iap_webhook_events_purchase_token
  ON public.iap_webhook_events (purchase_token);

CREATE INDEX IF NOT EXISTS idx_iap_webhook_events_received_at
  ON public.iap_webhook_events (received_at DESC);

COMMIT;
