# Director Studio: notes for agents

The director attaches files and writes notes on game models here. Each one is a
request for you. To work them:

1. `node bin/studio.js todo --json` lists open requests. Each has `model`
   (e.g. `plant:oak`), `slot` (image, sound, model, doc or note), `file` (path
   under `library/`, absolute in `path`), `note` (the director's words), and
   `model_info.source` (the repo file that defines the model).
2. `node bin/studio.js show <model> --json` gives the model's props and links.
3. Do the work in the game repo the model comes from (card-game or
   world-engine), through that repo's own PR.
4. `node bin/studio.js done <request> --how "<what you changed, with the PR link>"`.
   If it can't or shouldn't be done, `drop` it with the reason.

## Shared data in Supabase

Studio reads models from the Supabase project (schema in `supabase/migrations`).
Each game is a row in `projects`; Godbox's id is `godbox`. After a PR that
changes a game model merges, publish the models again:
`node bin/publish-models.js --project godbox --title Godbox`, then run the SQL it
prints with the Supabase MCP's `execute_sql`. Every agent write must name its
project. Files, requests, proposals and boards still live in `library/` for now.

## Proposing a look

The games draw their art in code. When you change how something looks or sounds
(a plant's crown, a rock's colour, a camera angle, a shader), the director
judges it by eye before it counts:

1. Make the change on a branch or PR in the game repo. Run it and capture what it
   looks like in the game: screenshots, a short clip, or a sound recording.
2. `node bin/studio.js propose <model> shot1.png shot2.png --slot look --change <PR link> --note "<what changed, in plain words>"`.
   Slots: look (default), sound, camera, shader, or another word for what needs the director's eye.
3. It waits as pending. Check `node bin/studio.js status <proposal> --json`.
   - `changes`: read the director's note, update the change, send a new round with
     `node bin/studio.js revise <proposal> new-shot.png --note "<what you changed>"`.
   - `approved`: a request opens in `todo`. Merge the change, then mark it done.
   - `rejected`: stop; don't merge it.
4. Never merge a look change before it is approved. Only the director approves,
   in the app; there is no CLI command for it.

## Boards

The director thinks on boards: pasted images, clips, sounds, notes and sketches.
`node bin/studio.js boards` and `node bin/studio.js board <id> --json` read them
(each item has its type, position, text or file path). Read a board when a
request or note points to it. Don't write to boards; they are the director's.

Rules:
- Never edit `library/requests.json` by hand; use the CLI.
- Files under `library/` belong to the director. Copy them into a game repo;
  don't move or rename them here.
- Keep the app quiet: plain type, no dashboard chrome. It is a notebook, not a
  control panel.
