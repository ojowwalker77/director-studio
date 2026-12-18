// The same mix as world-engine's we-sound (crates/we-sound/src/mix.rs), read from the rules in
// crates/we-sound/data/sounds.json: each layer's volume and pitch are the products of its
// curves; the air takes 6 dB off per doubled distance and cuts highs; zoom sets the quietest
// sound still heard. Keep the two in step.

(function (root) {
  // [input, value] points with straight lines between them, flat past the ends.
  function at(points, x) {
    if (!points.length) return 1;
    if (x <= points[0][0]) return points[0][1];
    for (let i = 1; i < points.length; i++) {
      const [x0, y0] = points[i - 1];
      const [x1, y1] = points[i];
      if (x <= x1) return y0 + (y1 - y0) * (x1 > x0 ? (x - x0) / (x1 - x0) : 1);
    }
    return points[points.length - 1][1];
  }
  const of = (c, inputs) => (inputs[c.input] === undefined ? 1 : at(c.points, inputs[c.input]));
  const product = (curves, inputs) => (curves || []).reduce((p, c) => p * of(c, inputs), 1);

  function mix(rule, inputs) {
    const { air, sound } = rule;
    const d = Math.max(1, inputs.distance_m ?? 1);
    const earDb = sound.loud_db + 20 * Math.log10(Math.max(1e-9, product(sound.loud, inputs))) - air.falloff_db_per_doubling * Math.log2(d);
    const atEar = 10 ** ((earDb - sound.loud_db) / 20);
    const pitch = product(sound.pitch, inputs);
    return {
      earDb,
      floorDb: of(air.floor_db, inputs),
      audible: earDb >= of(air.floor_db, inputs),
      cutoffHz: at(air.cutoff_hz.points, d),
      layers: sound.layers.map((l) => ({ key: l.key, gain: product(l.volume, inputs) * atEar, pitch: pitch * product(l.pitch, inputs) })),
    };
  }

  // A recording belongs to a layer when its name starts with the layer's key: hard.wav, hard-2.wav.
  const inLayer = (name, key) => new RegExp(`^${key}([-_ .0-9]|$)`, 'i').test(name);

  const api = { at, mix, inLayer };
  if (typeof module !== 'undefined') module.exports = api;
  else root.SoundMix = api;
})(this);
