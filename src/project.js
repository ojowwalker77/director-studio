// Where Studio's shared data lives, and the game repos' pages. Read by the
// browser build and by Node alike. The URL and publishable key are not
// secrets: the database's rules decide what a signed-in person may see.

module.exports = {
  SUPABASE_URL: 'https://cexyjyuzopykshrggmyr.supabase.co',
  SUPABASE_KEY: 'sb_publishable_Mdr28G9Dn_RtEmO4cXeFgQ_mR4iJsJ7',
  REPOS: {
    'card-game': 'https://github.com/ojowwalker77/card-game',
    'world-engine': 'https://github.com/ojowwalker77/world-engine',
  },
};
