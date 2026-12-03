CREATE TABLE public_roster_teams (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  home_owner_id TEXT UNIQUE REFERENCES public_roster_access(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
INSERT INTO public_roster_teams (id,name)
VALUES ('legacy',COALESCE((SELECT team_name FROM public_roster_settings WHERE id=1),''));
--> statement-breakpoint
CREATE TABLE public_roster_memberships (
  team_id TEXT NOT NULL REFERENCES public_roster_teams(id),
  access_id TEXT NOT NULL REFERENCES public_roster_access(id),
  role TEXT NOT NULL CHECK (role IN ('owner','editor','viewer')),
  PRIMARY KEY (team_id,access_id)
);
--> statement-breakpoint
CREATE INDEX public_roster_member_access ON public_roster_memberships(access_id,team_id);
--> statement-breakpoint
CREATE TABLE public_roster_invites (
  code_hash TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES public_roster_teams(id),
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('editor','viewer')),
  expires_at INTEGER NOT NULL,
  UNIQUE(team_id,email)
);
--> statement-breakpoint
ALTER TABLE public_roster_staff ADD COLUMN team_id TEXT NOT NULL DEFAULT 'legacy';
--> statement-breakpoint
CREATE INDEX public_roster_staff_team ON public_roster_staff(team_id,id);
--> statement-breakpoint
UPDATE public_roster_access SET status='approved' WHERE status='pending';
--> statement-breakpoint
CREATE TABLE public_roster_activity (
  id INTEGER PRIMARY KEY,
  access_id TEXT NOT NULL REFERENCES public_roster_access(id),
  team_id TEXT NOT NULL REFERENCES public_roster_teams(id),
  action TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
ALTER TABLE public_roster_access ADD COLUMN session_required INTEGER NOT NULL DEFAULT 0 CHECK (session_required IN (0,1));
