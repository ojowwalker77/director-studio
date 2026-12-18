# Director Studio

A web app for looking after a game's creative side. It lists every model the
games define (cards, world numbers, events, rocks, plants, weather), with their
props and the links between them, and lets you attach images, sounds, 3D models
and docs to each one. Every file you attach, and every note you write, becomes a
request that an agent can pick up and wire into the game.

Shared data lives in one Supabase project, so everyone signed in sees the same
models. One Supabase project serves many games: each game is a project row with
its own members, kinds and models (see `supabase/migrations`). Files attached to
models, notes, requests, proposals, boards and research docs live there too, so
everyone sees them. Studio keeps a copy in the browser (IndexedDB) and Supabase
tells it what changed.
The old local `library/` folder is read only by `bin/import-library.js`, once.

To move an old local `library/` up once (acts as you, through `studio login`): `node bin/import-library.js --project godbox` (`--dry-run` first).

## Shared data (Supabase)

You sign in with the email and password of an account made in the Supabase
dashboard (public sign-up is off), and see the projects you are a member of.
The app holds only the publishable key; the database's rules do the rest.

Models are published from the game repos by an agent after a game PR merges:

    node bin/publish-models.js --project godbox --title Godbox > /tmp/models.sql
    npx supabase db query --linked -f /tmp/models.sql   # or the MCP's execute_sql

Schema changes go in `supabase/migrations` (`npx supabase migration new <name>`)
and reach the hosted project with `npx supabase db push`.

The Code section shows the lines published with the models, read-only, and
opens the file on GitHub, where changes go through a PR.

## Run it

Studio is a static site: plain pages in `app/`, the Elyx icons in
`Studio/resources`, and `web/studio.js`, which talks to Supabase from the
browser. `npm run build` bundles them into `dist/`.

    npm install
    npm start          # builds, then serves dist/ on http://localhost:5173

Pictures, clips and sounds in the private `studio` bucket load from signed URLs
(a week long, reused while they last, so the browser's cache keeps them).

### Hosting (Cloudflare Pages)

Connect the repo in Cloudflare Pages with build command `npm run build` and
output directory `dist`. Every push to `main` deploys. The sign-in redirect URLs
for `director-studio-ct4.pages.dev` are in `supabase/config.toml` (`npx supabase config push`).

## The CLI

The CLI reads the game repos beside this one (`~/dev/card-game`,
`~/dev/world-engine`; or `STUDIO_CARD_GAME`, `STUDIO_WORLD_ENGINE`) and
reaches Supabase through `studio login` on that computer, or
`SUPABASE_SECRET_KEY`.

    node bin/studio.js            # or `npm link` once, then `studio`

    studio login                         sign in once on this computer

    studio kinds                         kinds of model and how many of each
    studio list [kind] [--missing SLOT]  models, optionally only those without an image|sound|model|doc
    studio show <id>                     one model: props, links, assets, requests
    studio gaps                          asset coverage per kind
    studio todo                          open requests
    studio attach <id> <file> [--note T] attach a file (opens a request)
    studio note <id> <text>              ask for something in words
    studio done <request> [--how T]      mark a request done, saying what changed
    studio drop <request> [--how T]      close a request without doing it

    studio add <id> <files..> [--change URL] [--note T]

Add `--json` to any command.

## Adding work

The art is drawn in code, so agents don't hand in asset files. When they change
how something looks or sounds, they merge the change once its tests pass and add
screenshots, clips, recordings or docs of it straight to the model with
`studio add`. Nothing waits for review: when you want something different, write
a note on the model and an agent picks it up.

## Boards

Free space next to the catalog: paste or drop images, video files and sounds,
double-click to write, P to draw, drag the background to pan, pinch to zoom, ⌫
to remove, ⌘Z to undo. Agents read boards with `studio boards --project godbox` and
`studio board <id> --project godbox --json`.

## Code

At the foot of each model, a folded **Code** section shows the lines of game
source that define it: a card's block in the RON file, a rock's doc line and
each of its `Rock::X => value` arms, a plant's variant and traits row, as
published with the models. Click the file's path to open it on GitHub.

## Where things live

All in the Supabase project, one `project` per game. Files sit in the private
`studio` bucket:

    <project>/models/<kind>/<key>/      files attached to a model
    <project>/proposals/p<n>/r<k>/      media from the old review flow (some still on models)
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
