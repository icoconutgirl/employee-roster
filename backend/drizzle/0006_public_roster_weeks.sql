CREATE TABLE public_roster_weeks (
  staff_id TEXT NOT NULL REFERENCES public_roster_staff(id) ON DELETE CASCADE,
  week TEXT NOT NULL,
  days TEXT NOT NULL,
  revision INTEGER NOT NULL,
  PRIMARY KEY (staff_id, week)
);
