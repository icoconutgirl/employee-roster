CREATE TABLE public_roster_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  team_name TEXT NOT NULL CHECK (length(team_name) <= 60)
);
