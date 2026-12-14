# Jumbo Westlede Kerstquiz 2026

## Live website

GitHub Pages is deployed from the `main` branch using GitHub Actions.

## One-time Supabase setup

1. Open the Supabase project dashboard for this project.
2. Open **SQL Editor** and choose **New query**.
3. Open `supabase/schema.sql` in this repository, copy the complete contents and run it in the SQL Editor.
4. Open the deployed website and choose **Nieuwe quiz openen**.

The site uses the project's public publishable key in `app.js`. This is intended for browser use. The database uses Row Level Security, private host/team tokens, and RPC functions for changes. Do not put a Supabase secret/service-role key in the website.

## How to play

- Open the website on the host computer / beamer and create a new quiz.
- Participants scan the QR code or open the join link and enter a unique team name.
- The host advances questions; answers, teams and scores are stored in Supabase and update live.
- The host can review and edit questions and restart the session.

The current scoring awards 1 point per correct answer.
