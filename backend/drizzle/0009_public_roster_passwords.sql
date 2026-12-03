CREATE TABLE public_roster_passwords (
  email TEXT PRIMARY KEY,
  access_id TEXT NOT NULL UNIQUE REFERENCES public_roster_access(id),
  password_hash TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE public_roster_sessions (
  id TEXT PRIMARY KEY,
  access_id TEXT NOT NULL REFERENCES public_roster_access(id),
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX public_roster_session_expiry ON public_roster_sessions(expires_at);
--> statement-breakpoint
CREATE TABLE public_roster_login_limits (
  bucket TEXT PRIMARY KEY,
  window INTEGER NOT NULL,
  attempts INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX public_roster_login_expiry ON public_roster_login_limits(window);
