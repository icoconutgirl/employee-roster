ALTER TABLE public_roster_access ADD COLUMN phone TEXT;
--> statement-breakpoint
ALTER TABLE public_roster_access ADD COLUMN last_active TEXT;
--> statement-breakpoint
ALTER TABLE public_roster_access ADD COLUMN welcomed_at TEXT;
--> statement-breakpoint
ALTER TABLE public_roster_access ADD COLUMN liked_at TEXT;
--> statement-breakpoint
CREATE TABLE public_roster_feedback (
  id TEXT PRIMARY KEY,
  access_id TEXT NOT NULL REFERENCES public_roster_access(id),
  message TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 400),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
