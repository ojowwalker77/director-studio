# Director Studio: notes for agents

The director attaches files and writes notes on game models in Studio. Each one
is a request for you. They live in Supabase (project `studio-app`, schema in
`supabase/migrations`). Each game is a project there; Godbox's is `godbox`.

Studio itself is a static web app (`app/` + `web/studio.js`, built into `dist/`
by `npm run build`, hosted on Cloudflare Pages); it talks to Supabase from the
browser. The CLI reaches Supabase on its own: on a computer where someone ran
`studio login` it acts through that sign-in; elsewhere it uses
`SUPABASE_SECRET_KEY` (environment or `.env.local`). Pass `--project godbox`
(or set `STUDIO_PROJECT=godbox`). With the Supabase MCP you can do the same in
SQL (`requests`, `files`, `models` tables; every query names its project).

1. `node bin/studio.js todo --project godbox --json` lists open requests: `model`
   (e.g. `plant:oak`), `slot` (image, sound, model, doc or note), `file` (path in
   the private `studio` bucket), `note` (the director's words).
2. `node bin/studio.js show <model> --json` gives the model's props, links and
   source file (read from the game repos on disk).
3. Do the work in the game repo the model comes from (card-game or
   world-engine), through that repo's own PR.
4. `node bin/studio.js done <request> [<request>..] --project godbox --how "<what you changed, with the PR link>"`.
   If it can't or shouldn't be done, `drop` it with the reason.

After a PR that changes a game model merges, publish the models again:
`node bin/publish-models.js --project godbox --title Godbox`, then run the SQL it
prints (MCP `execute_sql`, or `npx supabase db query --linked -f <file>` in a
linked checkout).

## Research docs

The Research shelf in Studio reads the `docs` table. To add or update docs, write
Markdown files that open with a `---json` block (title, shelf, kind doc|arc|note,
date, summary, tags, source_url) and run
`node bin/publish-docs.js <folder> --project godbox`. Docs are matched by file name.

## Adding your work

There are no approvals in Studio (the director decided 2026-12-18). Just do the
work, merge it when its tests pass, and add the result straight to the model in
Studio's catalog: screenshots, short clips, sound recordings or docs. When the
director wants changes, he asks, in a note on the model (it shows up in `todo`)
or in chat.

1. Make the change on a branch in the game repo, open a PR and merge it as soon as
   its tests pass. Run it and capture what it looks like or sounds like in the game.
2. `node bin/studio.js add <model> shot1.png clip.mp4 --project godbox --change <PR link> --note "<what changed, in plain words>"`.
   The files land on the model at once. (`propose` is the old name and does the same.)
3. That's it. Don't wait for anything. If a later note asks for changes, do them in
   a new PR, merge it once green, `add` the new shots, and mark the note `done`.

## Boards

The director thinks on boards: pasted images, clips, sounds, notes and sketches.
`node bin/studio.js boards --project godbox` and `node bin/studio.js board <id> --project godbox --json` read them
(each item has its type, position, text, or its path in the `studio` bucket). Read a board when a
request or note points to it. Don't write to boards; they are the director's.

Rules:
- Proposals and verdicts are the record of the old review flow: leave them as they are.
- Files under `library/` belong to the director. Copy them into a game repo;
  don't move or rename them here.
- Keep the app quiet: plain type, no dashboard chrome. It is a notebook, not a
  control panel.
