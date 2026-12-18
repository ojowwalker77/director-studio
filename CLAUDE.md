# Director Studio: notes for agents

The director attaches files and writes notes on game models in Studio. Each one
is a request for you. They live in Supabase (project `studio-app`, schema in
`supabase/migrations`). Each game is a project there; Godbox's is `godbox`.

The CLI reaches Supabase on its own: on a computer where someone signed in to
Studio it acts through that saved sign-in; elsewhere it uses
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

## Proposing a look

The games draw their art in code. When you change how something looks or sounds
(a plant's crown, a rock's colour, a camera angle, a shader), the director
judges it by eye, after it has merged:

1. Make the change on a branch or PR in the game repo and merge it as soon as its
   tests pass: never wait for Studio. Run it and capture what it looks like in the
   game: screenshots, a short clip, or a sound recording.
2. `node bin/studio.js propose <model> shot1.png shot2.png --project godbox --slot look --change <PR link> --note "<what changed, in plain words>"`.
   Slots: look (default), sound, camera, shader, or another word for what needs the director's eye.
3. It waits as pending. Check `node bin/studio.js status <proposal> --project godbox --json`.
   - `changes`: read the director's note, make the tweaks in a new PR (merged once
     green), send a new round with
     `node bin/studio.js revise <proposal> new-shot.png --project godbox --note "<what you changed>"`.
   - `approved`: a request opens (see the open-requests query above). Mark it done.
   - `rejected`: undo the change in a new PR.
4. Never hold a PR for Studio: the director decided (2026-12-18) to merge whenever
   tests pass and review the look afterwards. Only the director approves, in the
   app; there is no CLI command for it.

## Boards

The director thinks on boards: pasted images, clips, sounds, notes and sketches.
`node bin/studio.js boards --project godbox` and `node bin/studio.js board <id> --project godbox --json` read them
(each item has its type, position, text, or its path in the `studio` bucket). Read a board when a
request or note points to it. Don't write to boards; they are the director's.

Rules:
- Never write `proposals.status` or `verdicts` yourself: only a director decides, in the app (`decide()`).
- Files under `library/` belong to the director. Copy them into a game repo;
  don't move or rename them here.
- Keep the app quiet: plain type, no dashboard chrome. It is a notebook, not a
  control panel.
