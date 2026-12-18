// The part of the catalog that runs anywhere (Node or the browser): what kind
// of asset a file is, and adding attached files, requests, proposals,
// backlinks and the has_* props to a list of models.

const ASSETS = {
  image: ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'],
  sound: ['.mp3', '.wav', '.ogg', '.m4a', '.aif', '.aiff', '.flac'],
  model: ['.glb', '.gltf', '.blend', '.vox', '.obj', '.fbx'],
  doc: ['.md', '.txt', '.pdf', '.html'],
};

const extOf = (file) => {
  const base = String(file).split(/[\\/]/).pop();
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot).toLowerCase() : '';
};

function assetKind(file) {
  const ext = extOf(file);
  return Object.keys(ASSETS).find((k) => ASSETS[k].includes(ext)) || null;
}

// assets: [{ model, name, kind, file, ... }], requests and proposals carry a model id too.
function decorate({ kinds, models, errors = [], assets = [], requests = [], proposals = [] }) {
  const byId = new Map(models.map((m) => [m.id, m]));
  for (const m of models) {
    m.backlinks = [];
    m.requests = requests.filter((r) => r.model === m.id);
    m.proposals = proposals.filter((p) => p.model === m.id);
    m.assetDir = null;
    m.assets = assets.filter((a) => a.model === m.id);
    for (const k of Object.keys(ASSETS)) m.props[`has_${k}`] = m.assets.some((a) => a.kind === k);
  }
  for (const m of models) {
    for (const l of m.links) {
      const t = byId.get(l.to);
      if (t) t.backlinks.push({ rel: l.rel, from: m.id });
      else l.missing = true;
    }
  }

  // Card-game events the world does not raise yet.
  for (const m of models) {
    if (m.kind === 'event') m.props.raised_by_world = m.backlinks.some((b) => b.from.startsWith('weather:'));
  }

  return { kinds, assetKinds: Object.keys(ASSETS), models, requests, proposals, errors, builtAt: new Date().toISOString() };
}

module.exports = { ASSETS, assetKind, extOf, decorate };
