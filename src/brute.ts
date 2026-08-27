// The raw engine.
//
// Everything here reasons from the printed rules only: assign cells in
// row-major order, check each corner's number the moment its last cell
// lands, drop a branch as soon as a piece of the creek is walled off from
// the unassigned rows, and score the leaves with the definitional
// validator. It shares no candidate array, no rule, no row reduction and
// no kernel with src/creek.ts, which is the point: when the two engines
// agree on how many solutions a board has, the agreement is evidence.

import { BLACK, Puzzle, WHITE, cellId, validate, windowsOf } from './creek';

/** Solutions of a puzzle, counted by definitional search. */
export function countBrute(puzzle: Puzzle, cap = 2): { count: number; nodes: number } {
  const { w, h, clues } = puzzle;
  const nc = w * h;
  const wins = windowsOf(w, h);
  // Vertices whose window is complete once cell k is assigned.
  const dueAt: number[][] = Array.from({ length: nc }, () => []);
  for (let v = 0; v < wins.length; v++) {
    if (clues[v] === -1 || wins[v].length === 0) continue;
    dueAt[Math.max(...wins[v])].push(v);
  }
  const cells = new Uint8Array(nc);
  let count = 0;
  let nodes = 0;

  // After a row is complete, a white component that touches no cell of
  // that row can never be joined by anything below it.
  const sealed = (lastRow: number): boolean => {
    const seen = new Int32Array((lastRow + 1) * w).fill(-1);
    let comps = 0;
    let live = 0;
    for (let k = 0; k < (lastRow + 1) * w; k++) {
      if (cells[k] !== WHITE || seen[k] >= 0) continue;
      const id = comps++;
      const stack = [k];
      seen[k] = id;
      let touchesLast = false;
      while (stack.length) {
        const x = stack.pop()!;
        const r = (x / w) | 0;
        const c = x % w;
        if (r === lastRow) touchesLast = true;
        for (const [nr, ncc] of [
          [r - 1, c],
          [r + 1, c],
          [r, c - 1],
          [r, c + 1],
        ]) {
          if (nr < 0 || nr > lastRow || ncc < 0 || ncc >= w) continue;
          const y = cellId(nr, ncc, w);
          if (cells[y] === WHITE && seen[y] < 0) {
            seen[y] = id;
            stack.push(y);
          }
        }
      }
      if (touchesLast) live++;
    }
    // More than one live component is still fine (they may merge below);
    // a closed component alongside anything else is not.
    return comps - live > 0 && comps > 1;
  };

  const rec = (k: number): void => {
    if (count >= cap) return;
    nodes++;
    if (k === nc) {
      if (validate(puzzle, cells).ok) count++;
      return;
    }
    for (const color of [BLACK, WHITE]) {
      cells[k] = color;
      let ok = true;
      for (const v of dueAt[k]) {
        let black = 0;
        for (const c of wins[v]) if (cells[c] === BLACK) black++;
        if (black !== clues[v]) {
          ok = false;
          break;
        }
      }
      if (ok && (k + 1) % w === 0 && sealed((k / w) | 0)) ok = false;
      if (ok) rec(k + 1);
      cells[k] = 0;
    }
  };
  rec(0);
  return { count, nodes };
}

/**
 * Every legal clue-free board of a small grid, by exhaustive enumeration
 * over all 2^(w·h) shadings. Used for the census.
 */
export function enumerateConfigs(w: number, h: number): number {
  const nc = w * h;
  if (nc > 25) throw new Error('creek: enumerateConfigs is exponential; keep w·h ≤ 25');
  const nbrs: number[][] = [];
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      const ns: number[] = [];
      if (r > 0) ns.push(cellId(r - 1, c, w));
      if (r + 1 < h) ns.push(cellId(r + 1, c, w));
      if (c > 0) ns.push(cellId(r, c - 1, w));
      if (c + 1 < w) ns.push(cellId(r, c + 1, w));
      nbrs.push(ns);
    }
  }
  let total = 0;
  const seen = new Uint8Array(nc);
  for (let m = 0; m < 1 << nc; m++) {
    // bit set = white
    let whites = 0;
    let start = -1;
    for (let k = 0; k < nc; k++) {
      if (m & (1 << k)) {
        whites++;
        if (start < 0) start = k;
      }
    }
    if (whites <= 1) {
      total++;
      continue;
    }
    seen.fill(0);
    const stack = [start];
    seen[start] = 1;
    let reached = 1;
    while (stack.length) {
      const x = stack.pop()!;
      for (const y of nbrs[x]) {
        if (m & (1 << y) && !seen[y]) {
          seen[y] = 1;
          reached++;
          stack.push(y);
        }
      }
    }
    if (reached === whites) total++;
  }
  return total;
}

/**
 * The same census for a 2×m strip, derived instead of enumerated. In a
 * 2-row grid the two cells of a column are adjacent, so the white frontier
 * is always a single component: the legal boards are exactly the ones
 * whose white columns form a run, with consecutive columns sharing a row.
 * The transfer matrix over (column mask, has the run finished) counts them
 * in O(m). Compared against enumerateConfigs where both can reach.
 */
export function strip2Count(m: number): number {
  // state: 0 = nothing started, 1 = run open with mask 01, 2 = mask 10,
  // 3 = mask 11, 4 = run finished
  let dp = [1, 0, 0, 0, 0];
  for (let c = 0; c < m; c++) {
    const next = [0, 0, 0, 0, 0];
    // nothing started stays nothing started, or opens with any mask
    next[0] += dp[0];
    next[1] += dp[0];
    next[2] += dp[0];
    next[3] += dp[0];
    // open run continues with an overlapping mask, or finishes
    for (const [state, mask] of [
      [1, 0b01],
      [2, 0b10],
      [3, 0b11],
    ] as const) {
      for (const [nstate, nmask] of [
        [1, 0b01],
        [2, 0b10],
        [3, 0b11],
      ] as const) {
        if (mask & nmask) next[nstate] += dp[state];
      }
      next[4] += dp[state];
    }
    next[4] += dp[4];
    dp = next;
  }
  return dp[0] + dp[1] + dp[2] + dp[3] + dp[4];
}

/** The 1×m census in closed form: the white cells are one interval. */
export const strip1Count = (m: number): number => (m * (m + 1)) / 2 + 1;
