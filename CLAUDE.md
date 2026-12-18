# Director Studio: notes for agents

The director attaches files and writes notes on game models in Studio. Each one
is a request for you. They live in Supabase (project `studio-app`, schema in
`supabase/migrations`); use the Supabase MCP's `execute_sql`. Each game is a row
in `projects`; Godbox's id is `godbox`. Every query and write names its project.

1. Open requests:
   `select r.number, r.model, r.slot, r.note, f.path from requests r left join files f on f.id = r.file where r.project = 'godbox' and r.status = 'open' order by r.number;`
   `model` is like `plant:oak`; `slot` is image, sound, model, doc or note;
   `path` is the attached file in the private `studio` bucket.
2. The model: `select * from models where project = 'godbox' and id = 'plant:oak';`
   (`source` says which repo file defines it), or `node bin/studio.js show <model>`.
3. Do the work in the game repo the model comes from (card-game or
   world-engine), through that repo's own PR.
4. Close it: `update requests set status = 'done', how = '<what you changed, with the PR link>', resolved_by = 'agent', resolved_at = now() where project = 'godbox' and number = <n>;`
   If it can't or shouldn't be done, set status `dropped` with the reason in `how`.

The MCP can't move files. To fetch or upload one, use the Storage HTTP API
with `SUPABASE_SECRET_KEY` from the environment (never put that key in the app
or the repo).

After a PR that changes a game model merges, publish the models again:
`node bin/publish-models.js --project godbox --title Godbox`, then run the SQL it
prints with `execute_sql`. Boards still live in `library/` for now.

## Proposing a look

The games draw their art in code. When you change how something looks or sounds
(a plant's crown, a rock's colour, a camera angle, a shader), the director
judges it by eye before it counts:

1. Make the change on a branch or PR in the game repo. Run it and capture what it
   looks like in the game: screenshots, a short clip, or a sound recording.
2. `node bin/studio.js propose <model> shot1.png shot2.png --project godbox --slot look --change <PR link> --note "<what changed, in plain words>"`.
   Proposals live in Supabase; the CLI needs `SUPABASE_SECRET_KEY` in the
   environment or in `.env.local` beside package.json (Jonatas keeps it there on his Mac).
   Slots: look (default), sound, camera, shader, or another word for what needs the director's eye.
3. It waits as pending. Check `node bin/studio.js status <proposal> --project godbox --json`.
   - `changes`: read the director's note, update the change, send a new round with
     `node bin/studio.js revise <proposal> new-shot.png --project godbox --note "<what you changed>"`.
   - `approved`: a request opens (see the open-requests query above). Merge the change, then mark it done.
   - `rejected`: stop; don't merge it.
4. Never merge a look change before it is approved. Only the director approves,
   in the app; there is no CLI command for it.

## Boards

The director thinks on boards: pasted images, clips, sounds, notes and sketches.
`node bin/studio.js boards` and `node bin/studio.js board <id> --json` read them
(each item has its type, position, text or file path). Read a board when a
request or note points to it. Don't write to boards; they are the director's.

Rules:
- Never write `proposals.status` or `verdicts` yourself: only a director decides, in the app (`decide()`).
- Files under `library/` belong to the director. Copy them into a game repo;
  don't move or rename them here.
- Keep the app quiet: plain type, no dashboard chrome. It is a notebook, not a
  control panel.
