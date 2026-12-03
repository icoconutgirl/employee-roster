CREATE TABLE public_roster_password_resets (
  email TEXT PRIMARY KEY REFERENCES public_roster_passwords(email),
  requested_at INTEGER NOT NULL,
  code_hash TEXT,
  expires_at INTEGER
);
