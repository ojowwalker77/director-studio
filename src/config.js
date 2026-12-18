// Where the game repos and the library live. By default the game repos sit next
// to this one (~/dev/director-studio beside ~/dev/card-game and ~/dev/world-engine).
// Override with STUDIO_CARD_GAME, STUDIO_WORLD_ENGINE and STUDIO_LIBRARY.

const path = require('path');

const root = path.resolve(__dirname, '..');

function config() {
  return {
    cardGameDir: process.env.STUDIO_CARD_GAME || path.resolve(root, '..', 'card-game'),
    worldEngineDir: process.env.STUDIO_WORLD_ENGINE || path.resolve(root, '..', 'world-engine'),
    libraryDir: process.env.STUDIO_LIBRARY || path.join(root, 'library'),
  };
}

module.exports = { config, root };
