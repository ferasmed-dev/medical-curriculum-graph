// Pure functions over the curriculum data. No DOM access, so everything here is testable with node:test.
//
// Data shape (data/graph-data.json, built by scripts/build_data.py):
//   universities: [{key, short, name, region, campus, url, version:{es,en}, notes:{es,en}, country}]
//   countries:    [{key, es, en, unit:{es,en}}]   country 0 is Spain (ECTS); others keep their own credits or hours
//
// Each country is drawn as its own graph: its faculties link only to its own discipline nodes,
// and similarity compares plans within a country, because credits are not comparable across countries.
//   disciplines:  [{key, group, es, en}]
//   rows:         [[uniIndex, years[], semester, subject, type, ects, disciplineIndexes[]]]

export const TYPES = ['FB', 'OB', 'OP', 'PE', 'TFG', 'FG'];
export const YEARS = [1, 2, 3, 4, 5, 6, 7]; // Spain: 6 years; some Latin American plans run 7
export const GROUPS = ['basic', 'methods', 'humanities', 'clinical', 'systems', 'senses', 'lifecycle', 'public', 'training'];
export const VIEWS = ['network', 'similarity'];
export const TOTAL_ECTS = 360; // every Grado en Medicina has 360 ECTS (Orden ECI/332/2008)

/** Country index of a university (0 = Spain when the data has no countries). */
export function countryOf(data, i) { return data.universities[i].country || 0; }

/** Node id of a discipline inside a country's graph. Spain keeps the plain id so old links still work. */
export function discId(j, c) { return c ? `d${j}.${c}` : `d${j}`; }

/** {type, i, c} from a node id such as "u3", "d12", "d12.4" or "s40". */
export function parseId(id) {
  const m = /^([uds])(\d+)(?:\.(\d+))?$/.exec(id || '');
  return m ? { type: m[1], i: +m[2], c: m[3] ? +m[3] : 0 } : null;
}

/** Total of each plan with no filters: the size reference for its node. */
export function planTotals(data) {
  const t = new Array(data.universities.length).fill(0);
  for (const r of data.rows) t[r[0]] += r[5];
  return t;
}

// Row field positions
export const R = { UNI: 0, YEARS: 1, SEM: 2, NAME: 3, TYPE: 4, ECTS: 5, DISC: 6 };

export function defaultFilters() {
  return { years: new Set(YEARS), types: new Set(TYPES), hiddenGroups: new Set(), hiddenRegions: new Set(), hiddenCountries: new Set() };
}

/** ECTS of a row that fall inside the filters. A row spread over several years counts in proportion. */
export function rowShare(row, filters) {
  if (!filters.types.has(row[R.TYPE])) return 0;
  const ys = row[R.YEARS];
  let k = 0;
  for (const y of ys) if (filters.years.has(y)) k++;
  return k ? (row[R.ECTS] * k) / ys.length : 0;
}

/** Totals per university, per type and per discipline under the filters. */
export function aggregate(data, filters) {
  const nU = data.universities.length, nD = data.disciplines.length;
  const uniVec = Array.from({ length: nU }, () => new Array(nD).fill(0));
  const uniTot = new Array(nU).fill(0);
  const uniType = Array.from({ length: nU }, () => Object.fromEntries(TYPES.map((t) => [t, 0])));
  const discTot = new Array(nD).fill(0);
  for (const row of data.rows) {
    const s = rowShare(row, filters);
    if (!s) continue;
    const u = row[R.UNI];
    uniTot[u] += s;
    uniType[u][row[R.TYPE]] += s;
    const part = s / row[R.DISC].length;
    for (const d of row[R.DISC]) { uniVec[u][d] += part; discTot[d] += part; }
  }
  return { uniVec, uniTot, uniType, discTot };
}

/**
 * Similarity between plans: Pearson-style correlation of each plan's deviation from the mean plan,
 * so blocks every faculty shares (54 ECTS of placements, 6 of TFG…) do not make every pair look alike.
 * Returns a matrix in [-1, 1]; inactive universities (0 ECTS under the filters) get 0.
 */
export function similarity(uniVec, uniTot, group = null) {
  const n = uniVec.length, nD = n ? uniVec[0].length : 0;
  const g = group || new Array(n).fill(0);
  const active = uniTot.map((t) => t > 0);
  // Mean plan of each group (country), from its active plans only.
  const means = new Map(), counts = new Map();
  uniVec.forEach((v, i) => {
    if (!active[i]) return;
    if (!means.has(g[i])) { means.set(g[i], new Array(nD).fill(0)); counts.set(g[i], 0); }
    counts.set(g[i], counts.get(g[i]) + 1);
    v.forEach((w, d) => { means.get(g[i])[d] += w; });
  });
  for (const [k, m] of means) m.forEach((_, d) => { m[d] /= counts.get(k); });
  const dev = uniVec.map((v, i) => v.map((w, d) => w - (means.has(g[i]) ? means.get(g[i])[d] : 0)));
  const norms = dev.map((v) => Math.sqrt(v.reduce((a, b) => a + b * b, 0)));
  return dev.map((a, i) => dev.map((b, j) => {
    if (i === j) return 1;
    if (g[i] !== g[j] || !active[i] || !active[j] || !norms[i] || !norms[j]) return 0;
    let s = 0;
    for (let d = 0; d < nD; d++) s += a[d] * b[d];
    return s / (norms[i] * norms[j]);
  }));
}

/** The k most similar visible plans to university i. */
export function mostSimilar(sims, i, visible, k = 5, group = null) {
  return sims[i].map((s, j) => [j, s]).filter(([j]) => j !== i && visible(j) && (!group || group[j] === group[i]))
    .sort((a, b) => b[1] - a[1]).slice(0, k);
}

export function isUniVisible(data, agg, filters, i) {
  if (filters.hiddenCountries && filters.hiddenCountries.has(countryOf(data, i))) return false;
  return !filters.hiddenRegions.has(data.universities[i].region) && agg.uniTot[i] > 0;
}
export function isDiscVisible(data, agg, filters, d) {
  return !filters.hiddenGroups.has(data.disciplines[d].group) && agg.discTot[d] > 0.01;
}

/**
 * Nodes and links for a view, one separate graph per country.
 *  network:    universities ↔ their country's discipline nodes, link weight = credits the university gives
 *              that discipline (in its country's unit); `rel` = weight relative to the country's heaviest link
 *  similarity: universities ↔ their 3 most similar plans in the same country
 * Every node carries `c`, its country. Expanded universities add one node per subject, linked to its
 * university (and, in the network view, weakly to its disciplines).
 */
export function buildGraph(data, agg, sims, filters, { view = 'network', expanded = new Set(), neighbours = 3 } = {}) {
  const nodes = [], links = [];
  const cOf = (i) => countryOf(data, i);
  const ref = planTotals(data);
  data.universities.forEach((u, i) => {
    if (isUniVisible(data, agg, filters, i)) nodes.push({ id: 'u' + i, type: 'uni', i, c: cOf(i), val: agg.uniTot[i], ref: ref[i] });
  });
  const has = new Set(nodes.map((n) => n.id));
  if (view === 'network') {
    // Discipline totals per country, from that country's visible faculties only.
    const tot = new Map();
    for (const n of nodes) {
      if (!tot.has(n.c)) tot.set(n.c, new Array(data.disciplines.length).fill(0));
      agg.uniVec[n.i].forEach((w, j) => { tot.get(n.c)[j] += w; });
    }
    for (const [c, t] of tot) {
      const max = Math.max(...t);
      t.forEach((v, j) => {
        if (v > 0.01 && !filters.hiddenGroups.has(data.disciplines[j].group)) {
          const id = discId(j, c);
          nodes.push({ id, type: 'disc', i: j, c, val: v, max });
          has.add(id);
        }
      });
    }
    const maxW = new Map();
    for (const n of nodes) {
      if (n.type !== 'uni') continue;
      agg.uniVec[n.i].forEach((w, j) => {
        if (w > 0.01 && has.has(discId(j, n.c))) {
          links.push({ s: n.id, t: discId(j, n.c), w, kind: 'ects', c: n.c });
          maxW.set(n.c, Math.max(maxW.get(n.c) || 0, w));
        }
      });
    }
    for (const l of links) l.rel = l.w / (maxW.get(l.c) || 1);
  } else {
    const ids = nodes.map((n) => n.i), seen = new Set();
    const peers = (i) => ids.filter((j) => cOf(j) === cOf(i)).length;
    for (const i of ids) {
      if (peers(i) < 3) continue; // with fewer than 3 plans, centred similarity says nothing
      ids.filter((j) => j !== i && cOf(j) === cOf(i)).map((j) => [j, sims[i][j]]).sort((a, b) => b[1] - a[1]).slice(0, neighbours)
        .forEach(([j, s]) => {
          const key = i < j ? i + '-' + j : j + '-' + i;
          if (seen.has(key)) return;
          seen.add(key);
          links.push({ s: 'u' + i, t: 'u' + j, w: s, kind: 'sim', c: cOf(i) });
        });
    }
    // Normalise similarity per country, so each graph uses its whole range.
    const byC = new Map();
    for (const l of links) { if (!byC.has(l.c)) byC.set(l.c, []); byC.get(l.c).push(l); }
    for (const sl of byC.values()) {
      const lo = Math.min(...sl.map((l) => l.w)), hi = Math.max(...sl.map((l) => l.w));
      sl.forEach((l) => { l.wn = hi > lo ? (l.w - lo) / (hi - lo) : 1; });
    }
  }
  for (const ui of expanded) {
    if (!has.has('u' + ui)) continue;
    const c = cOf(ui);
    data.rows.forEach((r, ri) => {
      if (r[R.UNI] !== ui) return;
      const s = rowShare(r, filters);
      if (!s) return;
      nodes.push({ id: 's' + ri, type: 'subj', i: ri, c, val: s, ref: ref[ui] });
      links.push({ s: 'u' + ui, t: 's' + ri, w: s, kind: 'subject', c });
      if (view === 'network') for (const d of r[R.DISC]) if (has.has(discId(d, c))) links.push({ s: 's' + ri, t: discId(d, c), w: s / r[R.DISC].length, kind: 'ghost', c });
    });
  }
  return { nodes, links };
}

/** Node radius in world units (before the user's size factor). */
export function radius(node, view, maxDisc) {
  const ref = node.ref || TOTAL_ECTS; // a plan's own total, so units do not matter
  if (node.type === 'uni') return view === 'similarity' ? 9 : 7 + 5 * Math.sqrt(node.val / ref);
  if (node.type === 'disc') return 4 + 15 * Math.sqrt(node.val / (node.max || maxDisc || 1));
  return 2.5 + Math.sqrt((node.val / ref) * TOTAL_ECTS) * 1.1;
}

/** Accent- and case-insensitive text for search. */
export function normalize(s) {
  return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** Subjects whose name contains the term (accent-insensitive). Returns [[row, rowIndex]]. */
export function searchSubjects(data, term) {
  const t = normalize(term.trim());
  if (t.length < 2) return [];
  return data.rows.map((r, ri) => [r, ri]).filter(([r]) => normalize(r[R.NAME]).includes(t));
}

/** Matching subjects grouped by university, ordered by ECTS (largest first). */
export function groupMatches(matches) {
  const by = new Map();
  for (const [r] of matches) {
    if (!by.has(r[R.UNI])) by.set(r[R.UNI], []);
    by.get(r[R.UNI]).push(r);
  }
  return [...by.entries()].map(([u, rows]) => ({ u, ects: rows.reduce((a, r) => a + r[R.ECTS], 0), rows }))
    .sort((a, b) => b.ects - a.ects);
}

export function yearLabel(ys) {
  if (ys.length === 1) return ys[0] + 'º';
  return ys[0] + 'º–' + ys[ys.length - 1] + 'º';
}

/** Parse "1-3", "1,2,5" or "" into a set of years (all years when empty or invalid). */
export function parseYears(s) {
  if (!s) return new Set(YEARS);
  const out = new Set();
  for (const part of String(s).split(',')) {
    const m = part.trim().match(/^(\d)(?:-(\d))?$/);
    if (!m) continue;
    const a = +m[1], b = m[2] ? +m[2] : a;
    for (let y = Math.min(a, b); y <= Math.max(a, b); y++) if (YEARS.includes(y)) out.add(y);
  }
  return out.size ? out : new Set(YEARS);
}

/** Compact form of a set of years: [1,2,3,5] → "1-3,5". */
export function formatYears(set) {
  const ys = [...set].sort((a, b) => a - b), parts = [];
  for (let i = 0; i < ys.length; i++) {
    let j = i;
    while (j + 1 < ys.length && ys[j + 1] === ys[j] + 1) j++;
    parts.push(i === j ? String(ys[i]) : ys[i] + '-' + ys[j]);
    i = j;
  }
  return parts.join(',');
}

/**
 * Read a shareable state from a URL query string.
 *   ?view=network|similarity  ?focus=<university key | discipline key[.country key]>  ?expand=<university key>
 *   ?years=1-3  ?types=FB,OB  ?q=<subject search>  ?lang=es|en
 */
export function parseLink(search, data) {
  const countries = data.countries || [{ key: 'es' }];
  const p = new URLSearchParams(search);
  const view = VIEWS.includes(p.get('view')) ? p.get('view') : 'network';
  const types = new Set((p.get('types') || '').split(',').map((t) => t.trim().toUpperCase()).filter((t) => TYPES.includes(t)));
  const uniKey = (k) => data.universities.findIndex((u) => u.key === k);
  const discKey = (k) => data.disciplines.findIndex((d) => d.key === k);
  let focus = null;
  const f = p.get('focus');
  if (f) {
    const [dk, ck] = f.split('.');
    const c = ck ? countries.findIndex((x) => x.key === ck) : 0;
    if (uniKey(f) >= 0) focus = 'u' + uniKey(f);
    else if (discKey(dk) >= 0 && c >= 0) focus = discId(discKey(dk), c);
  }
  const expanded = new Set((p.get('expand') || '').split(',').map(uniKey).filter((i) => i >= 0));
  const lang = ['es', 'en'].includes(p.get('lang')) ? p.get('lang') : null;
  return { view, years: parseYears(p.get('years')), types: types.size ? types : new Set(TYPES), focus, expanded, q: p.get('q') || '', lang };
}

/** Inverse of parseLink: only non-default values are written. */
export function serializeLink(state, data) {
  const p = new URLSearchParams();
  if (state.view && state.view !== 'network') p.set('view', state.view);
  if (state.focus) {
    const id = parseId(state.focus);
    if (id && id.type === 'u') p.set('focus', data.universities[id.i].key);
    if (id && id.type === 'd') p.set('focus', data.disciplines[id.i].key + (id.c ? '.' + data.countries[id.c].key : ''));
  }
  if (state.expanded && state.expanded.size) p.set('expand', [...state.expanded].map((i) => data.universities[i].key).join(','));
  if (state.years && state.years.size < YEARS.length) p.set('years', formatYears(state.years));
  if (state.types && state.types.size < TYPES.length) p.set('types', TYPES.filter((t) => state.types.has(t)).join(','));
  if (state.q) p.set('q', state.q);
  if (state.lang) p.set('lang', state.lang);
  const s = p.toString().replace(/%2C/g, ',');
  return s ? '?' + s : '';
}
