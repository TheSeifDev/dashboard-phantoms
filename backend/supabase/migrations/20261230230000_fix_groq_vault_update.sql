-- Supabase Vault exposes update_secret but not delete_secret on the current
-- hosted project. Keep the existing secret identity and update it in place.
BEGIN;

CREATE OR REPLACE FUNCTION public.set_groq_key(p_key text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $$
DECLARE
  v_id uuid;
BEGIN
  SELECT id INTO v_id
  FROM vault.decrypted_secrets
  WHERE name = 'groq_api_key';

  IF v_id IS NOT NULL THEN
    PERFORM vault.update_secret(v_id, p_key, 'groq_api_key', NULL, NULL);
  ELSE
    PERFORM vault.create_secret(p_key, 'groq_api_key');
  END IF;
END;
$$;

COMMIT;
