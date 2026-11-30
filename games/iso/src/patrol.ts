/**
 * Clockwork patrols: a sentinel's cell is a pure function of deck time, so a run is
 * reproducible tick for tick until the sentinel turns hostile.
 * @packageDocumentation
 */
import type { Cell } from '@aegis/mode-iso';
import type { PatrolRouteData } from './components.js';

/** Expand axis-aligned corner waypoints into the chain of 4-adjacent cells they describe. */
export function routeCells(waypoints: readonly Cell[], closed = false): Cell[] {
  if (waypoints.length === 0) return [];
  const corners = closed && waypoints.length > 1 ? [...waypoints, waypoints[0]!] : waypoints;
  const cells: Cell[] = [{ x: corners[0]!.x, y: corners[0]!.y }];
  for (let i = 1; i < corners.length; i++) {
    const from = corners[i - 1]!;
    const to = corners[i]!;
    if (from.x !== to.x && from.y !== to.y) {
      throw new Error(
        `[server-vault] Patrol waypoints (${from.x},${from.y}) -> (${to.x},${to.y}) are not on one ` +
          'row or column. Insert a corner waypoint between them.',
      );
    }
    const dx = Math.sign(to.x - from.x);
    const dy = Math.sign(to.y - from.y);
    let x = from.x;
    let y = from.y;
    while (x !== to.x || y !== to.y) {
      x += dx;
      y += dy;
      cells.push({ x, y });
    }
  }
  // A closed loop ends back on its first cell; drop the duplicate so each cell is one step.
  if (closed && cells.length > 1) cells.pop();
  return cells;
}

/** The cell a route places its sentinel on at deck time `ticks`. */
export function routeCell(route: PatrolRouteData, ticks: number): Cell {
  const cells = routeCells(route.waypoints, route.mode === 'loop');
  if (cells.length === 0)
    throw new Error('[server-vault] A patrol route needs at least one waypoint.');
  if (cells.length === 1) return { ...cells[0]! };
  const period = route.mode === 'loop' ? cells.length : 2 * (cells.length - 1);
  const t = ticks + route.offsetTicks;
  const step = Math.floor(Math.max(0, t) / route.cellTicks) % period;
  const index = step < cells.length ? step : period - step;
  return { ...cells[index]! };
}

/** The Intake sentinel's authored route: (1,5) ⇄ (10,5) at 1 cell / 20 ticks. */
export const INTAKE_ROUTE: PatrolRouteData = {
  waypoints: [
    { x: 1, y: 5 },
    { x: 10, y: 5 },
  ],
  cellTicks: 20,
  offsetTicks: 0,
  mode: 'pingpong',
};

/**
 * The Intake guard's patrol cell at `tick`: a clockwork triangle-wave ping-pong along row 5
 * between x=1 and x=10 at 1 cell / 20 ticks, period 360. Deck 1 starts at tick 0, so deck time
 * and run time coincide there. `leg = floor((tick mod 360)/20)`: legs 0..9 sweep x 1→10, legs
 * 10..17 sweep x 9→2.
 */
export function patrolCell(tick: number): Cell {
  return routeCell(INTAKE_ROUTE, tick);
}
