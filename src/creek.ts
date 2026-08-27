// Creek.
//
// Shade some cells of a w×h grid. The numbers are not printed *in* the
// cells — they sit on the grid's **corners**, on the (w+1)×(h+1) lattice
// of vertices, and each one counts the shaded cells among the (at most)
// four squares that touch it. Every unshaded cell must be orthogonally
// connected to every other: the white cells form one creek.
//
// What makes the puzzle worth a solver is that the clue field is a linear
// operator with a triangular inverse.
//
//   * A corner vertex touches exactly **one** cell, so it names that cell
//     outright. An edge vertex touches two, an interior vertex four.
//   * Write C(i,j) for the clue at vertex (i,j) and x[r][c] for the cell.
//     Then C(i,j) = x[i−1][j−1] + x[i−1][j] + x[i][j−1] + x[i][j] with
//     out-of-range terms dropped, and inclusion–exclusion inverts it:
//
//         x[r][c] = Σ_{i≤r, j≤c} (−1)^(r−i)+(c−j) · C(i,j)
//
//     The answer is the **chequerboard-signed running total of the clues.**
//     So a fully clued Creek board is never ambiguous, never needs the
//     connectivity rule, and never needs a search: it has a closed form.
//     (`solveByScan` below is that closed form, in six lines.)
//
// The whole puzzle therefore lives in the *erasure*. Take clues away and
// the system loses rank; what fills the gap is the kernel of the window
// operator, and that kernel is completely known. If every interior 2×2
// window is still clued, two boards differing by d have all 2×2 sums of d
// equal to zero, so e[i][j] = (−1)^(i+j)·d[i][j] has vanishing mixed second
// difference, so e[i][j] = u_i + v_j. With d ∈ {−1,0,+1} the catalogue is
// finite and tiny: **a whole row, a whole column, or a row-and-column
// cross, flipped in chequerboard alternation.** `findFlipCertificate`
// reads those straight off the answer with no search, which is why the
// ambiguity of a border-erased board can be explained rather than merely
// counted.
//
// The rule ladder:
//
//   count    one vertex at a time — a cardinality constraint on ≤4 cells,
//            which is already GAC for a single window.
//   linear   the whole clue system, row-reduced **once** at build time.
//            Bound propagation then runs on the reduced rows, which is how
//            the solver rediscovers the triangular scan without being told
//            about corners: at full disclosure the reduction is w·h unit
//            rows and this rung *is* the closed form.
//   pair     two vertices that share an edge share *two* cells. Enumerate
//            the ≤6 cells of the union exactly. This is where the discrete
//            derivative of the clue field lives: C(i,j+1) − C(i,j) compares
//            two vertical dominoes two columns apart, the shared pair having
//            cancelled — and, unlike the row reduction, it is allowed to
//            know that a cell is an *integer*.
//   connect  the one non-linear rule: the white cells are one creek.
//            Components that can no longer reach a known white cell go
//            black; a cut vertex whose removal would strand white from
//            white must itself stay white.
//   probe    assume a colour, run the sub-ladder, drop it on explosion.

export const BLACK = 1;
export const WHITE = 2;
export const BOTH = 3;

/** No number printed on this vertex. */
export const NO_CLUE = -1;

export interface Puzzle {
  w: number;
  h: number;
  /** (w+1)·(h+1) vertices, row-major: NO_CLUE or 0…4. */
  clues: Int8Array;
}

export const RULE_SETS = ['count', 'linear', 'pair', 'connect', 'probe'] as const;
export type RuleSet = (typeof RULE_SETS)[number];

export const RULE_LEVEL: Record<RuleSet, number> = {
  count: 0,
  linear: 1,
  pair: 2,
  connect: 3,
  probe: 4,
};

export const opposite = (color: number): number => (color === BLACK ? WHITE : BLACK);

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

export const cellId = (r: number, c: number, w: number): number => r * w + c;
export const rowOf = (k: number, w: number): number => (k / w) | 0;
export const colOf = (k: number, w: number): number => k % w;
export const vertexId = (i: number, j: number, w: number): number => i * (w + 1) + j;
export const vertexCount = (w: number, h: number): number => (w + 1) * (h + 1);

/** The ≤4 cells touching each vertex, in row-major order. */
export function windowsOf(w: number, h: number): number[][] {
  const out: number[][] = [];
  for (let i = 0; i <= h; i++) {
    for (let j = 0; j <= w; j++) {
      const cells: number[] = [];
      for (const [r, c] of [
        [i - 1, j - 1],
        [i - 1, j],
        [i, j - 1],
        [i, j],
      ]) {
        if (r >= 0 && r < h && c >= 0 && c < w) cells.push(cellId(r, c, w));
      }
      out.push(cells);
    }
  }
  return out;
}

/** Orthogonal neighbours per cell. */
export function neighborsOf(w: number, h: number): number[][] {
  const out: number[][] = [];
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      const ns: number[] = [];
      if (r > 0) ns.push(cellId(r - 1, c, w));
      if (r + 1 < h) ns.push(cellId(r + 1, c, w));
      if (c > 0) ns.push(cellId(r, c - 1, w));
      if (c + 1 < w) ns.push(cellId(r, c + 1, w));
      out.push(ns);
    }
  }
  return out;
}

/** Vertices on the outer ring of the lattice — the ones with <4 cells. */
export function ringVertices(w: number, h: number): number[] {
  const out: number[] = [];
  for (let i = 0; i <= h; i++) {
    for (let j = 0; j <= w; j++) {
      if (i === 0 || j === 0 || i === h || j === w) out.push(vertexId(i, j, w));
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Independent validator
//
// Re-reads the printed rules from scratch: a fresh tally per clued vertex
// and a fresh flood fill over the unshaded cells. Knows nothing about rows,
// ranks or kernels.
// ---------------------------------------------------------------------------

export interface ValidationResult {
  ok: boolean;
  reason?: string;
}

export function validate(puzzle: Puzzle, cells: ArrayLike<number>): ValidationResult {
  const { w, h, clues } = puzzle;
  const nc = w * h;
  if (cells.length !== nc) return { ok: false, reason: `board has ${nc} cells, got ${cells.length}` };
  for (let k = 0; k < nc; k++) {
    if (cells[k] !== BLACK && cells[k] !== WHITE) return { ok: false, reason: `cell ${k} is not decided` };
  }
  const wins = windowsOf(w, h);
  for (let v = 0; v < wins.length; v++) {
    if (clues[v] === NO_CLUE) continue;
    let black = 0;
    for (const k of wins[v]) if (cells[k] === BLACK) black++;
    if (black !== clues[v]) {
      return { ok: false, reason: `vertex ${v} sees ${black} shaded cells, wants ${clues[v]}` };
    }
  }
  // One creek: every unshaded cell reachable from every other.
  let start = -1;
  let whites = 0;
  for (let k = 0; k < nc; k++) {
    if (cells[k] === WHITE) {
      whites++;
      if (start < 0) start = k;
    }
  }
  if (whites > 1) {
    const nbrs = neighborsOf(w, h);
    const seen = new Uint8Array(nc);
    const stack = [start];
    seen[start] = 1;
    let reached = 1;
    while (stack.length) {
      const x = stack.pop()!;
      for (const y of nbrs[x]) {
        if (cells[y] === WHITE && !seen[y]) {
          seen[y] = 1;
          reached++;
          stack.push(y);
        }
      }
    }
    if (reached !== whites) return { ok: false, reason: `unshaded cells form ${whites - reached} stranded cells` };
  }
  return { ok: true };
}

/** A shading is a legal *configuration* iff its white cells are connected. */
export function configValid(w: number, h: number, cells: ArrayLike<number>): boolean {
  return validate({ w, h, clues: new Int8Array(vertexCount(w, h)).fill(NO_CLUE) }, cells).ok;
}

// ---------------------------------------------------------------------------
// The closed form
// ---------------------------------------------------------------------------

/**
 * The inverse of the window operator, for a board where **every** vertex
 * is clued: x[r][c] = Σ_{i≤r, j≤c} (−1)^(r−i+c−j) C(i,j). Shares no code
 * with the rule ladder and never looks at connectivity — it exists to make
 * the point that full disclosure has no puzzle in it at all.
 *
 * Returns null if any clue is missing.
 */
export function solveByScan(puzzle: Puzzle): Uint8Array | null {
  const { w, h, clues } = puzzle;
  for (let v = 0; v < clues.length; v++) if (clues[v] === NO_CLUE) return null;
  const cells = new Uint8Array(w * h);
  // Running total, computed incrementally: x[r][c] = C(r,c) − x[r−1][c]
  //  − x[r][c−1] − x[r−1][c−1] rearranged from the window definition.
  const val = new Int32Array(w * h);
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      let x = clues[vertexId(r, c, w)];
      if (r > 0) x -= val[cellId(r - 1, c, w)];
      if (c > 0) x -= val[cellId(r, c - 1, w)];
      if (r > 0 && c > 0) x -= val[cellId(r - 1, c - 1, w)];
      val[cellId(r, c, w)] = x;
      if (x !== 0 && x !== 1) return null;
      cells[cellId(r, c, w)] = x === 1 ? BLACK : WHITE;
    }
  }
  return cells;
}

// ---------------------------------------------------------------------------
// Model — including the clue system, row-reduced once
// ---------------------------------------------------------------------------

export interface LinearRow {
  /** Column indices with a non-zero coefficient, ascending. */
  cols: number[];
  coef: number[];
  rhs: number;
}

export interface Model {
  w: number;
  h: number;
  clues: Int8Array;
  windows: number[][];
  neighbors: number[][];
  /** Orthogonally adjacent vertex pairs that both carry a clue. */
  pairs: { a: number; b: number; cells: number[] }[];
  /** Reduced row echelon form of the clue equations. */
  rows: LinearRow[];
  /** Rank of the clue system; w·h − rank is its degrees of freedom. */
  rank: number;
  infeasible: boolean;
}

const gcd = (a: number, b: number): number => {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a || 1;
};

/** Integer-preserving RREF of the clue equations. Guards against blow-up. */
export function reduceRows(w: number, h: number, clues: Int8Array): { rows: LinearRow[]; rank: number; infeasible: boolean } {
  const cols = w * h;
  const wins = windowsOf(w, h);
  const mat: number[][] = [];
  for (let v = 0; v < wins.length; v++) {
    if (clues[v] === NO_CLUE) continue;
    const row = new Array<number>(cols + 1).fill(0);
    for (const k of wins[v]) row[k] = 1;
    row[cols] = clues[v];
    mat.push(row);
  }
  const normalize = (row: number[]): void => {
    let g = 0;
    for (let k = 0; k <= cols; k++) if (row[k]) g = gcd(g, row[k]);
    if (g > 1) for (let k = 0; k <= cols; k++) row[k] = row[k] === 0 ? 0 : row[k] / g;
  };
  let pivot = 0;
  for (let c = 0; c < cols && pivot < mat.length; c++) {
    let sel = -1;
    for (let r = pivot; r < mat.length; r++) {
      if (mat[r][c] !== 0) {
        sel = r;
        break;
      }
    }
    if (sel < 0) continue;
    [mat[pivot], mat[sel]] = [mat[sel], mat[pivot]];
    const pv = mat[pivot][c];
    for (let r = 0; r < mat.length; r++) {
      if (r === pivot) continue;
      const a = mat[r][c];
      if (a === 0) continue;
      const g = gcd(pv, a);
      const m1 = pv / g;
      const m2 = a / g;
      // Every column, not just the ones from c on: rows above the pivot
      // can still carry non-zero entries in earlier *free* columns, and
      // those have to be scaled by m1 along with the rest.
      for (let k = 0; k <= cols; k++) {
        const value = mat[r][k] * m1 - mat[pivot][k] * m2;
        if (!Number.isSafeInteger(value)) throw new Error('creek: RREF coefficient overflow');
        mat[r][k] = value === 0 ? 0 : value;
      }
      normalize(mat[r]);
    }
    // Make the pivot positive so the reduced basis is canonical.
    if (mat[pivot][c] < 0) for (let k = 0; k <= cols; k++) mat[pivot][k] = mat[pivot][k] === 0 ? 0 : -mat[pivot][k];
    pivot++;
  }
  let infeasible = false;
  const rows: LinearRow[] = [];
  for (let r = 0; r < mat.length; r++) {
    const cs: number[] = [];
    const co: number[] = [];
    for (let k = 0; k < cols; k++) {
      if (mat[r][k] !== 0) {
        cs.push(k);
        co.push(mat[r][k]);
      }
    }
    if (cs.length === 0) {
      if (mat[r][cols] !== 0) infeasible = true;
      continue;
    }
    rows.push({ cols: cs, coef: co, rhs: mat[r][cols] });
  }
  return { rows, rank: pivot, infeasible };
}

export function buildModel(puzzle: Puzzle): Model {
  const { w, h, clues } = puzzle;
  const windows = windowsOf(w, h);
  const pairs: { a: number; b: number; cells: number[] }[] = [];
  for (let i = 0; i <= h; i++) {
    for (let j = 0; j <= w; j++) {
      const a = vertexId(i, j, w);
      for (const b of [j + 1 <= w ? vertexId(i, j + 1, w) : -1, i + 1 <= h ? vertexId(i + 1, j, w) : -1]) {
        if (b < 0 || clues[a] === NO_CLUE || clues[b] === NO_CLUE) continue;
        const union = [...new Set([...windows[a], ...windows[b]])].sort((x, y) => x - y);
        pairs.push({ a, b, cells: union });
      }
    }
  }
  const { rows, rank, infeasible } = reduceRows(w, h, clues);
  return {
    w,
    h,
    clues,
    windows,
    neighbors: neighborsOf(w, h),
    pairs,
    rows,
    rank,
    infeasible,
  };
}

export const initialCand = (puzzle: Puzzle): Uint8Array => new Uint8Array(puzzle.w * puzzle.h).fill(BOTH);

export const isSolved = (cand: Uint8Array): boolean => {
  for (let i = 0; i < cand.length; i++) if (cand[i] !== BLACK && cand[i] !== WHITE) return false;
  return true;
};

// ---------------------------------------------------------------------------
// Rule ladder
// ---------------------------------------------------------------------------

export interface Deduction {
  cell: number;
  color: number;
  rule: RuleSet;
}

/** Deterministic counters, so "how much work" is measurable, not timed. */
export const work = {
  /** Corners tallied by `count`. */
  countScans: 0,
  /** Reduced rows swept by `linear`. */
  linearRows: 0,
  /** Assignments enumerated by `pair`. */
  pairEnums: 0,
  /** Component/cut-vertex sweeps run by `connect`. */
  connectSweeps: 0,
  /** Singleton assumptions made by `probe`. */
  probes: 0,
};

export const resetWork = (): void => {
  work.countScans = 0;
  work.linearRows = 0;
  work.pairEnums = 0;
  work.connectSweeps = 0;
  work.probes = 0;
};

export const snapshotWork = (): typeof work => ({ ...work });

interface PassResult {
  changed: boolean;
  contradiction: boolean;
}

/**
 * count — one vertex at a time. A number is a cardinality constraint over
 * at most four cells, and for a single cardinality constraint counting
 * *is* generalised arc consistency: nothing stronger exists at this scope.
 */
function countPass(model: Model, cand: Uint8Array): PassResult {
  const { clues, windows } = model;
  let changed = false;
  for (let v = 0; v < windows.length; v++) {
    const want = clues[v];
    if (want === NO_CLUE) continue;
    work.countScans++;
    let black = 0;
    let free = 0;
    for (const k of windows[v]) {
      if (cand[k] === BLACK) black++;
      else if (cand[k] === BOTH) free++;
    }
    if (black > want || black + free < want) return { changed, contradiction: true };
    if (free === 0) continue;
    if (black === want) {
      for (const k of windows[v]) if (cand[k] === BOTH) (cand[k] = WHITE), (changed = true);
    } else if (black + free === want) {
      for (const k of windows[v]) if (cand[k] === BOTH) (cand[k] = BLACK), (changed = true);
    }
  }
  return { changed, contradiction: false };
}

/**
 * pair — two vertices one step apart share two cells, so their windows
 * overlap in a domino. Enumerating the ≤6 cells of the union is exact for
 * the conjunction, which subsumes the human move "subtract the two
 * numbers": C(i,j+1) − C(i,j) is a statement about the two *outer*
 * dominoes only, the shared one having cancelled.
 */
function pairPass(model: Model, cand: Uint8Array): PassResult {
  const { clues, windows, pairs } = model;
  let changed = false;
  for (const p of pairs) {
    const cells = p.cells;
    const free: number[] = [];
    let baseA = 0;
    let baseB = 0;
    for (const k of cells) if (cand[k] === BOTH) free.push(k);
    for (const k of windows[p.a]) if (cand[k] === BLACK) baseA++;
    for (const k of windows[p.b]) if (cand[k] === BLACK) baseB++;
    if (free.length === 0 || free.length > 6) continue;
    work.pairEnums += 1 << free.length;
    const inA = free.map((k) => windows[p.a].includes(k));
    const inB = free.map((k) => windows[p.b].includes(k));
    const canBlack = new Uint8Array(free.length);
    const canWhite = new Uint8Array(free.length);
    let any = false;
    const limit = 1 << free.length;
    for (let m = 0; m < limit; m++) {
      let sa = baseA;
      let sb = baseB;
      for (let t = 0; t < free.length; t++) {
        if (m & (1 << t)) {
          if (inA[t]) sa++;
          if (inB[t]) sb++;
        }
      }
      if (sa !== clues[p.a] || sb !== clues[p.b]) continue;
      any = true;
      for (let t = 0; t < free.length; t++) {
        if (m & (1 << t)) canBlack[t] = 1;
        else canWhite[t] = 1;
      }
    }
    if (!any) return { changed, contradiction: true };
    for (let t = 0; t < free.length; t++) {
      if (canBlack[t] && canWhite[t]) continue;
      cand[free[t]] = canBlack[t] ? BLACK : WHITE;
      changed = true;
    }
  }
  return { changed, contradiction: false };
}

/**
 * linear — bound propagation on the row-reduced clue system. The reduction
 * runs once, in buildModel; only the fixings change while solving. A row
 * Σ a_k x_k = b with x ∈ {0,1} pins x_k as soon as one of its two values
 * puts b out of the reachable interval of the rest.
 *
 * Every corner-anchored triangular scan is a special case: the reduction
 * turns a fully clued board into w·h unit rows, so `linear` alone reads the
 * closed form off the board without knowing the closed form exists.
 */
function linearPass(model: Model, cand: Uint8Array): PassResult {
  if (model.infeasible) return { changed: false, contradiction: true };
  let changed = false;
  for (const row of model.rows) {
    work.linearRows++;
    let need = row.rhs;
    let lo = 0;
    let hi = 0;
    let free = 0;
    for (let t = 0; t < row.cols.length; t++) {
      const k = row.cols[t];
      const a = row.coef[t];
      if (cand[k] === BLACK) need -= a;
      else if (cand[k] === BOTH) {
        free++;
        if (a < 0) lo += a;
        else hi += a;
      }
    }
    if (need < lo || need > hi) return { changed, contradiction: true };
    if (free === 0) continue;
    for (let t = 0; t < row.cols.length; t++) {
      const k = row.cols[t];
      if (cand[k] !== BOTH) continue;
      const a = row.coef[t];
      const restLo = lo - Math.min(0, a);
      const restHi = hi - Math.max(0, a);
      const blackOk = need - a >= restLo && need - a <= restHi;
      const whiteOk = need >= restLo && need <= restHi;
      if (!blackOk && !whiteOk) return { changed, contradiction: true };
      if (blackOk && whiteOk) continue;
      cand[k] = blackOk ? BLACK : WHITE;
      changed = true;
      // The row's reachable interval moved; recompute it for the rest.
      if (blackOk) need -= a;
      if (a < 0) lo -= a;
      else hi -= a;
    }
  }
  return { changed, contradiction: false };
}

/**
 * connect — the only rule in the ladder that is not linear. The white
 * cells must form one creek, so:
 *
 *  - a component of (white ∪ undecided) holding no decided white cell,
 *    while decided white cells exist elsewhere, is entirely shaded;
 *  - two decided white cells in different components is a contradiction;
 *  - an undecided cut vertex whose removal would strand decided white from
 *    decided white must itself stay white.
 *
 * Cut vertices come from one Hopcroft–Tarjan sweep, so the whole pass is
 * linear in the board.
 */
function connectPass(model: Model, cand: Uint8Array): PassResult {
  const { w, h, neighbors } = model;
  const nc = w * h;
  let changed = false;
  const open = (k: number): boolean => cand[k] === WHITE || cand[k] === BOTH;

  let whites = 0;
  for (let k = 0; k < nc; k++) if (cand[k] === WHITE) whites++;
  if (whites === 0) return { changed, contradiction: false };
  work.connectSweeps++;

  // Components of the open graph.
  const comp = new Int32Array(nc).fill(-1);
  const roots: number[] = [];
  for (let k = 0; k < nc; k++) {
    if (!open(k) || comp[k] >= 0) continue;
    const id = roots.length;
    roots.push(k);
    const stack = [k];
    comp[k] = id;
    while (stack.length) {
      const x = stack.pop()!;
      for (const y of neighbors[x]) {
        if (open(y) && comp[y] < 0) {
          comp[y] = id;
          stack.push(y);
        }
      }
    }
  }
  const whiteIn = new Int32Array(roots.length);
  for (let k = 0; k < nc; k++) if (cand[k] === WHITE) whiteIn[comp[k]]++;
  let live = -1;
  for (let g = 0; g < roots.length; g++) {
    if (whiteIn[g] === 0) continue;
    if (live >= 0) return { changed, contradiction: true };
    live = g;
  }
  for (let k = 0; k < nc; k++) {
    if (cand[k] === BOTH && comp[k] !== live) {
      cand[k] = BLACK;
      changed = true;
    }
  }
  if (changed || whites < 2) return { changed, contradiction: false };

  // Cut vertices of the live component, by iterative DFS with lowlink.
  const disc = new Int32Array(nc).fill(-1);
  const low = new Int32Array(nc);
  const parent = new Int32Array(nc).fill(-2);
  const subWhite = new Int32Array(nc);
  const order: number[] = [];
  const root = roots[live];
  let timer = 0;
  const it = new Int32Array(nc);
  const stack = [root];
  disc[root] = low[root] = timer++;
  parent[root] = -1;
  order.push(root);
  while (stack.length) {
    const x = stack[stack.length - 1];
    if (it[x] < neighbors[x].length) {
      const y = neighbors[x][it[x]++];
      if (!open(y)) continue;
      if (disc[y] < 0) {
        disc[y] = low[y] = timer++;
        parent[y] = x;
        order.push(y);
        stack.push(y);
      } else if (y !== parent[x] && disc[y] < low[x]) low[x] = disc[y];
    } else {
      stack.pop();
      const p = parent[x];
      if (p >= 0 && low[x] < low[p]) low[p] = low[x];
    }
  }
  for (let i = order.length - 1; i >= 0; i--) {
    const x = order[i];
    subWhite[x] += cand[x] === WHITE ? 1 : 0;
    const p = parent[x];
    if (p >= 0) subWhite[p] += subWhite[x];
  }
  for (let i = order.length - 1; i >= 0; i--) {
    const x = order[i];
    if (cand[x] !== BOTH) continue;
    let mustWhite = false;
    let separatedWithWhite = 0;
    for (const y of neighbors[x]) {
      if (!open(y) || parent[y] !== x) continue;
      const separated = x === root || low[y] >= disc[x];
      if (!separated || subWhite[y] === 0) continue;
      separatedWithWhite++;
      // x is undecided, so it contributes nothing to the white tally.
      if (x !== root && whites - subWhite[y] > 0) mustWhite = true;
    }
    if (separatedWithWhite >= 2) mustWhite = true;
    if (mustWhite) {
      cand[x] = WHITE;
      changed = true;
    }
    if (changed) break; // the DFS tree is stale once a cell changes colour
  }
  return { changed, contradiction: false };
}

/** Bitmask over RULE_SETS: bit i enables RULE_SETS[i]. */
export const maskFor = (level: number): number => (1 << (level + 1)) - 1;

export function fixpointMasked(model: Model, cand: Uint8Array, mask: number): boolean {
  for (;;) {
    if (mask & 1) {
      const r = countPass(model, cand);
      if (r.contradiction) return false;
      if (r.changed) continue;
    }
    if (mask & 2) {
      const r = linearPass(model, cand);
      if (r.contradiction) return false;
      if (r.changed) continue;
    }
    if (mask & 4) {
      const r = pairPass(model, cand);
      if (r.contradiction) return false;
      if (r.changed) continue;
    }
    if (mask & 8) {
      const r = connectPass(model, cand);
      if (r.contradiction) return false;
      if (r.changed) continue;
    }
    if (mask & 16) {
      const r = probePass(model, cand, mask & ~16);
      if (r.contradiction) return false;
      if (r.changed) continue;
    }
    return true;
  }
}

export function fixpoint(model: Model, cand: Uint8Array, level: number): boolean {
  return fixpointMasked(model, cand, maskFor(level));
}

function probePass(model: Model, cand: Uint8Array, innerMask: number): PassResult {
  const nc = model.w * model.h;
  let changed = false;
  for (let k = 0; k < nc; k++) {
    if (cand[k] !== BOTH) continue;
    for (const color of [BLACK, WHITE]) {
      work.probes++;
      const trial = cand.slice();
      trial[k] = color;
      if (!fixpointMasked(model, trial, innerMask)) {
        cand[k] = opposite(color);
        changed = true;
        if (!fixpointMasked(model, cand, innerMask)) return { changed, contradiction: true };
        break;
      }
    }
  }
  return { changed, contradiction: false };
}

/** The first single deduction the given rule set makes — for the hint button. */
export function firstDeduction(model: Model, cand: Uint8Array, level: number): Deduction | null {
  const before = cand.slice();
  const passes: [RuleSet, (m: Model, c: Uint8Array) => PassResult][] = [
    ['count', countPass],
    ['linear', linearPass],
    ['pair', pairPass],
    ['connect', connectPass],
  ];
  for (let i = 0; i < passes.length && i <= level; i++) {
    const copy = before.slice();
    const r = passes[i][1](model, copy);
    if (!r.contradiction && r.changed) {
      const d = diffOne(before, copy, passes[i][0]);
      if (d) return d;
    }
  }
  if (level >= 4) {
    for (let k = 0; k < before.length; k++) {
      if (before[k] !== BOTH) continue;
      for (const color of [BLACK, WHITE]) {
        const copy = before.slice();
        copy[k] = color;
        if (!fixpoint(model, copy, 3)) return { cell: k, color: opposite(color), rule: 'probe' };
      }
    }
  }
  return null;
}

function diffOne(before: Uint8Array, after: Uint8Array, rule: RuleSet): Deduction | null {
  for (let k = 0; k < before.length; k++) {
    if (before[k] === BOTH && after[k] !== BOTH) return { cell: k, color: after[k], rule };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Solution counting
// ---------------------------------------------------------------------------

function branchCell(model: Model, cand: Uint8Array): number {
  let best = -1;
  let bestScore = -1;
  for (let i = 0; i < cand.length; i++) {
    if (cand[i] !== BOTH) continue;
    let score = 0;
    for (const j of model.neighbors[i]) if (cand[j] !== BOTH) score++;
    if (score > bestScore) {
      bestScore = score;
      best = i;
      if (score >= 4) break;
    }
  }
  return best;
}

export function countSolutionsPropagating(
  model: Model,
  level: number,
  cap = 2,
  start?: Uint8Array,
  maxGuesses = Infinity,
): { count: number; guesses: number; aborted: boolean } {
  const puzzle: Puzzle = { w: model.w, h: model.h, clues: model.clues };
  let count = 0;
  let guesses = 0;
  let aborted = false;
  const rec = (cand: Uint8Array): void => {
    if (count >= cap || aborted) return;
    if (!fixpointMasked(model, cand, maskFor(level))) return;
    const k = branchCell(model, cand);
    if (k === -1) {
      if (validate(puzzle, cand).ok) count++;
      return;
    }
    if (guesses >= maxGuesses) {
      aborted = true;
      return;
    }
    guesses++;
    for (const color of [BLACK, WHITE]) {
      const copy = cand.slice();
      copy[k] = color;
      rec(copy);
    }
  };
  rec(start ? start.slice() : initialCand(puzzle));
  return { count, guesses, aborted };
}

export function solveFrom(model: Model, start: Uint8Array): Uint8Array | null {
  const puzzle: Puzzle = { w: model.w, h: model.h, clues: model.clues };
  let result: Uint8Array | null = null;
  const rec = (cand: Uint8Array): void => {
    if (result) return;
    if (!fixpoint(model, cand, 3)) return;
    const k = branchCell(model, cand);
    if (k === -1) {
      if (validate(puzzle, cand).ok) result = cand.slice();
      return;
    }
    for (const color of [BLACK, WHITE]) {
      const copy = cand.slice();
      copy[k] = color;
      rec(copy);
    }
  };
  rec(start.slice());
  return result;
}

// ---------------------------------------------------------------------------
// Second-solution certificates
//
// If every interior 2×2 window still carries a number, two solutions can
// only differ by a kernel element of the window operator, and the kernel is
// exactly { d[i][j] = (−1)^(i+j)(u_i + v_j) }. Restricting d to {−1,0,+1}
// leaves three shapes, all readable straight off the answer:
//
//   row    one whole row flipped in chequerboard alternation,
//   col    one whole column, likewise,
//   cross  row r and column c together, with opposite signs, the crossing
//          cell left alone.
//
// A multi-row combination is possible in principle — each row of it is a
// kernel element on its own, but only the combination may satisfy the
// connectivity rule — which is exactly why the coverage below is measured
// rather than asserted.
// ---------------------------------------------------------------------------

export type FlipKind = 'row' | 'col' | 'cross';

export interface FlipCertificate {
  kind: FlipKind;
  r: number;
  c: number;
  sign: number;
  /** Cells whose colour changes. */
  cells: number[];
}

function applyPattern(
  w: number,
  h: number,
  cells: ArrayLike<number>,
  e: (r: number, c: number) => number,
): { next: Uint8Array; moved: number[] } | null {
  const next = new Uint8Array(w * h);
  const moved: number[] = [];
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      const k = cellId(r, c, w);
      const d = ((r + c) & 1 ? -1 : 1) * e(r, c);
      const x = cells[k] === BLACK ? 1 : 0;
      const y = x + d;
      if (y !== 0 && y !== 1) return null;
      next[k] = y === 1 ? BLACK : WHITE;
      if (d !== 0) moved.push(k);
    }
  }
  return moved.length ? { next, moved } : null;
}

/** Search the kernel catalogue for a genuine second solution. No search tree. */
export function findFlipCertificate(puzzle: Puzzle, cells: ArrayLike<number>): FlipCertificate | null {
  const { w, h } = puzzle;
  const tries: [FlipKind, number, number, number, (r: number, c: number) => number][] = [];
  for (let r = 0; r < h; r++) {
    for (const s of [1, -1]) tries.push(['row', r, -1, s, (i) => (i === r ? s : 0)]);
  }
  for (let c = 0; c < w; c++) {
    for (const s of [1, -1]) tries.push(['col', -1, c, s, (_i, j) => (j === c ? s : 0)]);
  }
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      for (const s of [1, -1]) {
        tries.push(['cross', r, c, s, (i, j) => (i === r ? s : 0) + (j === c ? -s : 0)]);
      }
    }
  }
  for (const [kind, r, c, sign, e] of tries) {
    const applied = applyPattern(w, h, cells, e);
    if (!applied) continue;
    if (!validate(puzzle, applied.next).ok) continue;
    return { kind, r, c, sign, cells: applied.moved };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Board feedback for the UI
// ---------------------------------------------------------------------------

export interface Violations {
  /** Clued vertices already impossible to satisfy. */
  vertices: number[];
  /** White cells that can no longer reach every other white cell. */
  stranded: number[];
}

export function violations(puzzle: Puzzle, cells: ArrayLike<number>): Violations {
  const { w, h, clues } = puzzle;
  const nc = w * h;
  const wins = windowsOf(w, h);
  const vertices: number[] = [];
  for (let v = 0; v < wins.length; v++) {
    if (clues[v] === NO_CLUE) continue;
    let black = 0;
    let free = 0;
    for (const k of wins[v]) {
      if (cells[k] === BLACK) black++;
      else if (cells[k] !== WHITE) free++;
    }
    if (black > clues[v] || black + free < clues[v]) vertices.push(v);
  }
  // A white cell is stranded when it cannot reach another white cell even
  // through cells that are still undecided.
  const nbrs = neighborsOf(w, h);
  const open = (k: number): boolean => cells[k] !== BLACK;
  const comp = new Int32Array(nc).fill(-1);
  let next = 0;
  for (let k = 0; k < nc; k++) {
    if (!open(k) || comp[k] >= 0) continue;
    const id = next++;
    const stack = [k];
    comp[k] = id;
    while (stack.length) {
      const x = stack.pop()!;
      for (const y of nbrs[x]) {
        if (open(y) && comp[y] < 0) {
          comp[y] = id;
          stack.push(y);
        }
      }
    }
  }
  const whiteComps = new Set<number>();
  for (let k = 0; k < nc; k++) if (cells[k] === WHITE) whiteComps.add(comp[k]);
  const stranded: number[] = [];
  if (whiteComps.size > 1) {
    for (let k = 0; k < nc; k++) if (cells[k] === WHITE) stranded.push(k);
  }
  return { vertices, stranded };
}
