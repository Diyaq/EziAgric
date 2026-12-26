-- Cooperative a user belongs to, shown and matched by GET /users/search (#1052).
-- Managed by administrators; users cannot set it through PUT /users/me, so it
-- cannot be used to impersonate a cooperative.
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS cooperative text;
-- Normally present already; search excludes deactivated accounts.
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS deactivated_at timestamptz;
