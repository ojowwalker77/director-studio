// Studio's shared data in Supabase: sign-in, the projects you're a member of,
// and each project's kinds and models. Runs in the app's main process.
//
// The app holds only the publishable key; the database's rules decide what a
// signed-in person may read or write (see supabase/migrations).

const fs = require('fs');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

// Keeps the signed-in session in one small file (the app's user data folder).
function fileStorage(file) {
  const read = () => {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return {};
    }
  };
  const write = (all) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(all), { mode: 0o600 });
  };
  return {
    getItem: (k) => read()[k] ?? null,
    setItem: (k, v) => write({ ...read(), [k]: v }),
    removeItem: (k) => {
      const all = read();
      delete all[k];
      write(all);
    },
  };
}

function connect({ supabaseUrl, supabaseKey, sessionFile }) {
  const db = createClient(supabaseUrl, supabaseKey, {
    auth: { storage: fileStorage(sessionFile), persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });

  const must = ({ data, error }) => {
    if (error) throw new Error(error.message);
    return data;
  };

  async function me() {
    const { data } = await db.auth.getSession();
    const user = data.session?.user;
    if (!user) return null;
    const projects = must(await db.from('projects').select('id, title, members!inner(role, name)').eq('members.user_id', user.id).order('title'));
    return {
      email: user.email,
      projects: projects.map((p) => ({ id: p.id, title: p.title, role: p.members[0]?.role, name: p.members[0]?.name })),
    };
  }

  async function signIn(email, password) {
    must(await db.auth.signInWithPassword({ email, password }));
    return me();
  }

  async function signOut() {
    if (channel) db.removeChannel(channel);
    channel = watching = null;
    await db.auth.signOut();
  }

  // Kinds and models of one project, shaped like the local catalog's.
  async function models(project) {
    const [kinds, rows] = await Promise.all([
      db.from('kinds').select('key, label, group, repo').eq('project', project).order('position'),
      db.from('models').select('id, kind, key, name, text, risk, props, prop_docs, links, source').eq('project', project).order('id'),
    ]);
    return {
      kinds: must(kinds),
      models: must(rows).map((m) => ({ ...m, propDocs: m.prop_docs, links: (m.links || []).map((l) => ({ ...l })) })),
    };
  }

  // Calls back (debounced) whenever the project's shared data changes.
  let channel = null;
  let watching = null;
  function watch(project, onChange) {
    if (watching === project) return;
    watching = project;
    if (channel) db.removeChannel(channel);
    let timer;
    const changed = () => {
      clearTimeout(timer);
      timer = setTimeout(onChange, 300);
    };
    channel = db.channel(`studio:${project}`);
    for (const table of ['kinds', 'models']) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table, filter: `project=eq.${project}` }, changed);
    }
    channel.subscribe();
  }

  return { db, me, signIn, signOut, models, watch };
}

module.exports = { connect };
