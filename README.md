# Director Studio

A desktop app for looking after a game's creative side. It lists every model the
games define (cards, world numbers, events, rocks, plants, weather), with their
props and the links between them, and lets you attach images, sounds, 3D models
and docs to each one. Every file you attach, and every note you write, becomes a
request that an agent can pick up and wire into the game.

Shared data lives in one Supabase project, so everyone signed in sees the same
models. One Supabase project serves many games: each game is a project row with
its own members, kinds and models (see `supabase/migrations`). Files attached to
models, notes, requests, proposals, boards and research docs live there too, so
everyone sees them. Studio keeps a copy on disk and Supabase tells it what changed.
The old local `library/` folder is read only by `bin/import-library.js`, once.

To move an old local `library/` up once (acts as you, through Studio's saved
sign-in): `node bin/import-library.js --project godbox` (`--dry-run` first).

## Shared data (Supabase)

You sign in with the email and password of an account made in the Supabase
dashboard (public sign-up is off), and see the projects you are a member of.
The app holds only the publishable key; the database's rules do the rest.

Models are published from the game repos by an agent after a game PR merges:

    node bin/publish-models.js --project godbox --title Godbox > /tmp/models.sql
    npx supabase db query --linked -f /tmp/models.sql   # or the MCP's execute_sql

Schema changes go in `supabase/migrations` (`npx supabase migration new <name>`)
and reach the hosted project with `npx supabase db push`.

Without the game repos on your computer, the Code section shows the published
lines read-only. With them, it edits the files as before.

## Run it

Clone this repo next to the game repos:

    ~/dev/card-game
    ~/dev/world-engine
    ~/dev/director-studio

Then:

    cd ~/dev/director-studio
    npm install
    npm start

Other locations: set `STUDIO_CARD_GAME`, `STUDIO_WORLD_ENGINE` and `STUDIO_LIBRARY`.

## The CLI

    node bin/studio.js            # or `npm link` once, then `studio`

    studio kinds                         kinds of model and how many of each
    studio list [kind] [--missing SLOT]  models, optionally only those without an image|sound|model|doc
    studio show <id>                     one model: props, links, assets, requests
    studio gaps                          asset coverage per kind
    studio todo                          open requests
    studio attach <id> <file> [--note T] attach a file (opens a request)
    studio note <id> <text>              ask for something in words
    studio done <request> [--how T]      mark a request done, saying what changed
    studio drop <request> [--how T]      close a request without doing it

    studio propose <id> <media..> [--slot S] [--change URL] [--note T]
    studio revise <proposal> <media..> [--note T]
    studio status [proposal]

Add `--json` to any command.

## Proposals

The art is drawn in code, so agents don't hand in asset files. They propose a
change for a model with screenshots, clips or recordings of it in the game. It
stays out of the catalog until you approve it in the app. You can approve, ask
for changes with a note (the agent sends a new round), or reject. Approving puts
the first screenshot on the model as its approved look and opens a request to
ship the change.

## Boards

Free space next to the catalog: paste or drop images, video files and sounds,
double-click to write, P to draw, drag the background to pan, pinch to zoom, ⌫
to remove, ⌘Z to undo. Agents read boards with `studio boards --project godbox` and
`studio board <id> --project godbox --json`.

## Code

At the foot of each model, a folded **Code** section shows the lines of game
source that define it: a card's block in the RON file, a rock's doc line and
each of its `Rock::X => value` arms, a plant's variant and traits row. Edit them
in place and Save (⌘S) to write straight to the game repo file; Esc or Revert
throws the edit away. If the file changed since you opened it, the save is
refused rather than merged.

## Where things live

All in the Supabase project, one `project` per game. Files sit in the private
`studio` bucket:

    <project>/models/<kind>/<key>/      files attached to a model
    <project>/proposals/p<n>/r<k>/      proposed media, by proposal and round
    <project>/boards/<board id>/        media pasted or dropped on a board

`has_image`, `has_sound`, `has_model` and `has_doc` are worked out from the files
in a model's folder.

## What it reads

| Kind | From |
|---|---|
| Cards, tags | card-game `crates/fate-cards/data/starter.ron` |
| World numbers, events, actions, rules | card-game `crates/fate-cards/data/world_keys.ron` |
| Rocks | world-engine `crates/we-world/src/land/rock.rs` |
| Plants | world-engine `crates/we-world/src/life/plants.rs` |
| Weather events | world-engine `crates/we-world/src/weather.rs` |

The world-engine readers look at the Rust source (enum doc comments, `match self`
methods, the `TRAITS` table). If a file changes shape, the app shows an error line
for that repo instead of the models.
