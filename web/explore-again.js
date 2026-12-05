// Registers read again at a chosen rate (docs/concept-bacnetio-sync-2.md, F.1): only the addresses
// an exploration found with data, a changed value marked for a few seconds and counted. One loop
// per page; a new round only once the last one answered, so a slow or silent device never piles up
// requests. Read requests only.

import { api } from "./api.js";
import { drawWhenReleased, render, state, stopReadingAgain } from "./store.js";

/** How long a changed value stays marked. */
export const MARKED_MS = 3000;

const hasValue = (row) => row.value !== null && row.value !== undefined;

/** The addresses of `result` that answered with data. */
export const addressesWithData = (result) => result.rows.filter(hasValue).map((row) => row.address);

/**
 * Takes an answer of `/api/explore/again` into `explorer`: rows that read replace the old ones,
 * a value that differs is counted and marked at `now`. A row that failed this time keeps its last
 * value; the failure shows in the strip, not as a gap in the list.
 */
export function takeAnswer(explorer, answer, now) {
  const fresh = new Map(answer.rows.filter(hasValue).map((row) => [row.address, row]));
  explorer.result.rows = explorer.result.rows.map((row) => {
    const read = fresh.get(row.address);
    if (!read) return row;
    if (hasValue(row) && read.value !== row.value) {
      explorer.changes[row.address] = (explorer.changes[row.address] ?? 0) + 1;
      explorer.moved[row.address] = now;
    }
    return read;
  });
  return answer.rows.length - fresh.size;
}

/**
 * The pause after a round that took `elapsedMs`: what is left of the rate chosen. On a serial
 * line or RTU over TCP the line is shared, so the pause is never shorter than the round took (the
 * line stays at most half busy for other masters), and never shorter than the rate after a round
 * the device did not answer. `clamped` says the rate chosen could not be kept.
 */
export function pause(every, answer, elapsedMs) {
  const chosen = Number(every) * 1000;
  const rest = Math.max(0, chosen - elapsedMs);
  if (!answer?.serial_line) return { ms: rest, clamped: false };
  const failed = Boolean(answer.stopped);
  const ms = Math.max(answer.took_ms, failed ? chosen : rest);
  return { ms, clamped: !failed && ms > rest };
}

/** Milliseconds since `address` changed, while it is still marked; else null. */
export function markedFor(explorer, address, now) {
  const since = now - (explorer.moved?.[address] ?? -Infinity);
  return since < MARKED_MS ? since : null;
}

export function startReadingAgain() {
  const explorer = state.explorer;
  stopReadingAgain();
  const result = explorer.result;
  const run = { key: result.key, area: result.area, addresses: addressesWithData(result), rounds: 0, timer: null, failure: null, missed: 0, clamped: null };
  explorer.again = run;
  explorer.changes = {};
  explorer.moved = {};
  render();
  round(run);
}

async function round(run) {
  const explorer = state.explorer;
  if (explorer.again !== run) return;
  const started = performance.now();
  let answer = null;
  try {
    answer = await api.exploreAgain({ key: run.key, area: run.area, addresses: run.addresses });
  } catch (error) {
    run.failure = { text: error.message };
  }
  // stopped meanwhile: what came is not shown, and no next round
  if (explorer.again !== run) return;
  run.rounds += 1;
  const elapsed = performance.now() - started;
  if (answer) {
    run.missed = takeAnswer(explorer, answer, Date.now());
    run.failure = answer.stopped;
  }
  const next = pause(explorer.every, answer, elapsed);
  run.clamped = next.clamped ? { took: answer.took_ms, period: elapsed + next.ms } : null;
  drawWhenReleased(render);
  run.timer = setTimeout(() => round(run), next.ms);
}
