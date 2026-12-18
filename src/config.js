// Where the game repos and the library live. By default the game repos sit next
// to this one (~/dev/director-studio beside ~/dev/card-game and ~/dev/world-engine).
// Override with STUDIO_CARD_GAME, STUDIO_WORLD_ENGINE and STUDIO_LIBRARY.
//
// Shared data lives in Supabase. The URL and publishable key are not secrets:
// the database's rules decide what a signed-in person may see. Override with
// SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.

const path = require('path');

const root = path.resolve(__dirname, '..');

function config() {
  return {
    cardGameDir: process.env.STUDIO_CARD_GAME || path.resolve(root, '..', 'card-game'),
    worldEngineDir: process.env.STUDIO_WORLD_ENGINE || path.resolve(root, '..', 'world-engine'),
    libraryDir: process.env.STUDIO_LIBRARY || path.join(root, 'library'),
    supabaseUrl: process.env.SUPABASE_URL || 'https://cexyjyuzopykshrggmyr.supabase.co',
    supabaseKey: process.env.SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_Mdr28G9Dn_RtEmO4cXeFgQ_mR4iJsJ7',
  };
}

module.exports = { config, root };
