import {
  BLACK,
  NO_CLUE,
  RULE_SETS,
  WHITE,
  buildModel,
  colOf,
  firstDeduction,
  initialCand,
  rowOf,
  solveFrom,
  validate,
  vertexId,
  violations,
  windowsOf,
} from './creek';
import type { Model, Puzzle } from './creek';
import { fromJSON } from './generate';
import type { PuzzleJSON } from './generate';
import bankRaw from './puzzles.json';

const bank = bankRaw as unknown as Record<string, PuzzleJSON[]>;

const boardEl = document.getElementById('board') as HTMLDivElement;
const statusEl = document.getElementById('status') as HTMLSpanElement;
const sizeEl = document.getElementById('size') as HTMLSelectElement;
const rulesEl = document.getElementById('rules') as HTMLSelectElement;
const newEl = document.getElementById('new') as HTMLButtonElement;
const hintEl = document.getElementById('hint') as HTMLButtonElement;
const solveEl = document.getElementById('solve') as HTMLButtonElement;
const clearEl = document.getElementById('clear') as HTMLButtonElement;

let puzzle: Puzzle;
let model: Model;
let json: PuzzleJSON;
let cells: Uint8Array; // 0 = untouched, BLACK = shaded bank, WHITE = creek
const cursor: Record<string, number> = {};

const levelOf = (): number => RULE_SETS.indexOf(rulesEl.value as (typeof RULE_SETS)[number]);

const poolOf = (size: string, grade: string): PuzzleJSON[] => (bank[size] ?? []).filter((b) => b.grade === grade);

function syncRuleOptions(): void {
  for (const opt of rulesEl.options) {
    const available = poolOf(sizeEl.value, opt.value).length > 0;
    opt.disabled = !available;
    if (!available && rulesEl.value === opt.value) rulesEl.value = 'pair';
  }
}

const candOf = (): Uint8Array => {
  const cand = initialCand(puzzle);
  for (let k = 0; k < cells.length; k++) if (cells[k] !== 0) cand[k] = cells[k];
  return cand;
};

function newBoard(): void {
  syncRuleOptions();
  const key = `${sizeEl.value}:${rulesEl.value}`;
  const pool = poolOf(sizeEl.value, rulesEl.value);
  const i = (cursor[key] = ((cursor[key] ?? -1) + 1) % pool.length);
  json = pool[i];
  puzzle = fromJSON(json);
  model = buildModel(puzzle);
  cells = new Uint8Array(puzzle.w * puzzle.h);
  render(`${puzzle.w}×${puzzle.h}, ${json.grade} grade — board ${i + 1} of ${pool.length}.`);
}

function render(message?: string): void {
  const { w, h, clues } = puzzle;
  const U = w >= 10 ? 46 : w >= 8 ? 52 : 60;
  const pad = U * 0.42; // room for the corner discs
  const W = w * U + 2 * pad;
  const H = h * U + 2 * pad;
  const viol = violations(puzzle, cells);
  const badVertex = new Set(viol.vertices);
  const stranded = new Set(viol.stranded);
  const wins = windowsOf(w, h);

  const parts: string[] = [];
  parts.push(`<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img">`);
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      const k = r * w + c;
      parts.push(`<rect class="cell" data-k="${k}" x="${pad + c * U}" y="${pad + r * U}" width="${U}" height="${U}" />`);
    }
  }
  for (let k = 0; k < cells.length; k++) {
    const r = rowOf(k, w);
    const c = colOf(k, w);
    if (cells[k] === BLACK) {
      parts.push(
        `<rect class="shade" data-k="${k}" x="${pad + c * U + 1}" y="${pad + r * U + 1}" width="${U - 2}" height="${U - 2}" rx="3" />`,
      );
    }
  }
  // The creek itself: a blob per white cell, joined to white neighbours.
  for (let k = 0; k < cells.length; k++) {
    if (cells[k] !== WHITE) continue;
    const r = rowOf(k, w);
    const c = colOf(k, w);
    const cx = pad + c * U + U / 2;
    const cy = pad + r * U + U / 2;
    if (c + 1 < w && cells[k + 1] === WHITE) parts.push(`<line class="link" x1="${cx}" y1="${cy}" x2="${cx + U}" y2="${cy}" />`);
    if (r + 1 < h && cells[k + w] === WHITE) parts.push(`<line class="link" x1="${cx}" y1="${cy}" x2="${cx}" y2="${cy + U}" />`);
  }
  for (let k = 0; k < cells.length; k++) {
    if (cells[k] !== WHITE) continue;
    const r = rowOf(k, w);
    const c = colOf(k, w);
    const cls = stranded.has(k) ? 'creek bad' : 'creek';
    parts.push(`<circle class="${cls}" cx="${pad + c * U + U / 2}" cy="${pad + r * U + U / 2}" r="${U * 0.17}" />`);
  }
  // The numbers live on the lattice, not in the cells.
  const R = U * 0.29;
  for (let i = 0; i <= h; i++) {
    for (let j = 0; j <= w; j++) {
      const v = vertexId(i, j, w);
      if (clues[v] === NO_CLUE) continue;
      let black = 0;
      let free = 0;
      for (const k of wins[v]) {
        if (cells[k] === BLACK) black++;
        else if (cells[k] !== WHITE) free++;
      }
      const cls = badVertex.has(v) ? 'knot bad' : black === clues[v] && free === 0 ? 'knot done' : 'knot';
      const x = pad + j * U;
      const y = pad + i * U;
      parts.push(`<circle class="${cls}" cx="${x}" cy="${y}" r="${R}" />`);
      parts.push(`<text class="vnum" x="${x}" y="${y}" font-size="${R * 1.25}">${clues[v]}</text>`);
    }
  }
  parts.push('</svg>');
  boardEl.innerHTML = parts.join('');

  const filled = cells.reduce((s, v) => (v !== 0 ? s + 1 : s), 0);
  const done = filled === cells.length && validate(puzzle, cells).ok;
  boardEl.classList.toggle('solved', done);
  const problems = badVertex.size + stranded.size;
  statusEl.textContent = done
    ? 'Solved! Every corner counted, one creek.'
    : (message ? `${message} ` : '') + `${filled}/${cells.length} cells` + (problems ? ' — something red needs fixing.' : '.');
}

boardEl.addEventListener('click', (e) => {
  const t = (e.target as Element).closest('[data-k]');
  if (!t) return;
  const k = Number(t.getAttribute('data-k'));
  cells[k] = cells[k] === 0 ? BLACK : cells[k] === BLACK ? WHITE : 0;
  render();
});

boardEl.addEventListener('contextmenu', (e) => {
  const t = (e.target as Element).closest('[data-k]');
  if (!t) return;
  e.preventDefault();
  cells[Number(t.getAttribute('data-k'))] = 0;
  render();
});

hintEl.addEventListener('click', () => {
  const viol = violations(puzzle, cells);
  if (viol.vertices.length || viol.stranded.length) {
    render('Fix the red bits first — no rule reasons from a broken position.');
    return;
  }
  const d = firstDeduction(model, candOf(), levelOf());
  if (!d) {
    render(`Nothing more at the ${rulesEl.value} level.`);
    return;
  }
  cells[d.cell] = d.color;
  render(
    `${d.rule} proves (${rowOf(d.cell, puzzle.w) + 1},${colOf(d.cell, puzzle.w) + 1}) is ${d.color === BLACK ? 'shaded' : 'creek'}.`,
  );
});

solveEl.addEventListener('click', () => {
  let solution = solveFrom(model, candOf());
  if (!solution) solution = solveFrom(model, initialCand(puzzle));
  if (!solution) {
    render('No solution from here.');
    return;
  }
  cells = Uint8Array.from(solution);
  render();
});

clearEl.addEventListener('click', () => {
  cells = new Uint8Array(puzzle.w * puzzle.h);
  render();
});

newEl.addEventListener('click', newBoard);
sizeEl.addEventListener('change', newBoard);
rulesEl.addEventListener('change', newBoard);

newBoard();
