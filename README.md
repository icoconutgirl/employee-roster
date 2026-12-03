# Employee Roster

A responsive employee roster app for planning weekly and monthly shifts, sharing schedules with teammates, and exporting rosters as PDF or JPEG.

[Open the live app](https://weekly-shift-roster-mehak.pristinetarragon1.chatgpt.site)

## Features

- Browse weekly and monthly schedules.
- Add, rename, or remove employees and assign shifts, weekly days off, or leave.
- Invite teammates as viewers or editors.
- Download schedules as PDF or JPEG, including portrait layouts.
- Sign in with an email address and password to access your team's roster across devices.

## Project structure

- `dist/` contains the HTML, CSS, and vanilla JavaScript for the public frontend.
- `backend/worker/` contains the roster routes, authentication, team permissions, and roster editor delivered by the worker.
- `backend/drizzle/` contains the roster SQL migrations.

## Hosting

The frontend calls the deployed roster API. The server modules are integrated into the Stockroom worker and rely on its routing, shared helpers, and database bindings. This repository contains the roster source and schema. An independent deployment needs a worker entry point, a database, matching frontend and API origins, and email configuration for password resets.

## Feedback

Open an issue to report a bug or suggest an improvement. Use sample employee names and shifts in screenshots.

Created by **Mehak**.
