CREATE OR REPLACE FUNCTION check_login(p_username text, p_password text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  ok boolean;
BEGIN
  SELECT password_hash = crypt(p_password, password_hash)
    INTO ok
    FROM app_users
   WHERE username = p_username;
  RETURN COALESCE(ok, false);
END;
$$;
