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

Rules:
- Never edit `library/requests.json` by hand; use the CLI.
- Files under `library/` belong to the director. Copy them into a game repo;
  don't move or rename them here.
- Keep the app quiet: plain type, no dashboard chrome. It is a notebook, not a
  control panel.
