/** EXT_disjoint_timer_query_webgl2, which Chromium has. TypeScript does not know it. */
interface CardClock {
  readonly TIME_ELAPSED_EXT: number;
  readonly GPU_DISJOINT_EXT: number;
}

/** Nobody waits longer than this for an answer (ms). */
const LONGEST = 3000;

/**
 * Draws a picture and later tells how long the graphics card took for it (ms). `exact` is the card's
 * own time. Without that it is the time until the card had finished everything, counted from the end
 * of the script's work: that can be too long, because the answer waits for other programs too.
 *
 * The card's clock serves one user at a time. Say `foreign` if `draw` runs code that may need it.
 */
export function timePicture(
  gl: WebGL2RenderingContext,
  { draw, foreign }: { draw(): void; foreign: boolean },
  done: (card: number, exact: boolean) => void,
): void {
  const clock = foreign
    ? null
    : (gl.getExtension('EXT_disjoint_timer_query_webgl2') as CardClock | null);
  const free = clock !== null && gl.getQuery(clock.TIME_ELAPSED_EXT, gl.CURRENT_QUERY) === null;
  const query = free ? gl.createQuery() : null;
  if (query !== null) gl.beginQuery(clock!.TIME_ELAPSED_EXT, query);
  try {
    draw();
  } finally {
    if (query !== null) gl.endQuery(clock!.TIME_ELAPSED_EXT);
  }
  const drawnAt = performance.now();
  const fence = query === null ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
  gl.flush();
  const ask = (): void => {
    const waited = performance.now() - drawnAt;
    const finished =
      query === null
        ? fence === null || gl.getSyncParameter(fence, gl.SYNC_STATUS) !== gl.UNSIGNALED
        : gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE) === true;
    if (!finished && waited < LONGEST) {
      globalThis.setTimeout(ask, 1);
      return;
    }
    const exact = finished && query !== null && gl.getParameter(clock!.GPU_DISJOINT_EXT) !== true;
    const card = exact ? (gl.getQueryParameter(query, gl.QUERY_RESULT) as number) / 1e6 : waited;
    gl.deleteQuery(query);
    gl.deleteSync(fence);
    done(card, exact);
  };
  globalThis.setTimeout(ask, 1);
}
