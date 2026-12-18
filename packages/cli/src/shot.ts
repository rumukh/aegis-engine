/** One named subject at one replayable world tick, using the selected plugin's own camera. */
import { canonicalStringify, Name } from '@aegis/core';
import type { World } from '@aegis/core';
import type { SceneFile } from '@aegis/content';
import { runScene } from '@aegis/harness';
import type { RunOptions, SemanticFrame, SimResult, VisibleEntity } from '@aegis/harness';
import { projectFpsPoint } from '@aegis/render-three';
import type { ParsedArgs } from './args.js';
import { flagInt, flagString, flagTicks } from './commands/shared.js';
import { frameOf } from './commands/sim.js';
import { AegisCliError, CliCode } from './errors.js';
import { formatFields } from './format.js';
import type { ResolvedPlugin } from './plugin.js';

interface EventSearch {
  type: string;
  offset: number;
  searchTicks: number;
}

interface ShotOptions {
  subject: string;
  event?: EventSearch;
}

function invalidShot(message: string): never {
  throw new AegisCliError(CliCode.InvalidFlagValue, message, {
    fix: 'Use --view shot --subject <name> with --tick <n> or --event <type> --ticks <n> [--event-offset <n>].',
  });
}

/** Reject conflicting selectors before loading the scene or importing a plugin. */
export function shotOptions(args: ParsedArgs, view: string, tick: number): ShotOptions | undefined {
  if (view !== 'shot') {
    const flag = ['subject', 'event', 'event-offset', 'ticks'].find(
      (f) => args.flags[f] !== undefined,
    );
    if (flag !== undefined) invalidShot(`Flag --${flag} requires --view shot.`);
    return undefined;
  }
  if (args.flags['query'] !== undefined || args.flags['offscreen'] !== undefined) {
    throw new AegisCliError(
      CliCode.InvalidFlagValue,
      '--view shot cannot use --query or --offscreen.',
      {
        fix: 'Select one --subject. The shot checks offscreen projections automatically.',
      },
    );
  }
  const subject = flagString(args, 'subject');
  if (subject === undefined || subject.trim() === '') {
    invalidShot('--view shot requires a nonempty --subject.');
  }
  const type = flagString(args, 'event');
  if (type === undefined) {
    if (args.flags['event-offset'] !== undefined || args.flags['ticks'] !== undefined) {
      invalidShot('--event-offset and --ticks require --event.');
    }
    if (!Number.isSafeInteger(tick) || flagString(args, 'tick')?.trim() === '') {
      invalidShot('--tick must be a nonnegative safe integer.');
    }
    return { subject };
  }
  if (type.trim() === '' || args.flags['tick'] !== undefined) {
    invalidShot('Supply a nonempty --event instead of --tick.');
  }
  const searchTicks = flagTicks(args);
  const offset = flagInt(args, 'event-offset') ?? 0;
  if (
    !Number.isSafeInteger(searchTicks) ||
    searchTicks === 0 ||
    !Number.isSafeInteger(offset) ||
    flagString(args, 'event-offset')?.trim() === ''
  ) {
    invalidShot(
      '--ticks must be a positive safe integer and --event-offset a signed safe integer.',
    );
  }
  return { subject, event: { type, offset, searchTicks } };
}

/** Locate the first emission without retaining a world snapshot for every step. */
export async function shotAnchor(scene: SceneFile, options: RunOptions, search: EventSearch) {
  const { type, offset, searchTicks } = search;
  const run = await runScene(scene, { ...options, ticks: searchTicks });
  const event = run.events.history().find((entry) => entry.type === type);
  if (event === undefined) {
    throw new AegisCliError(CliCode.InvalidChoice, `No "${type}" event in ${searchTicks} ticks.`, {
      fix: 'Check the plugin, input and event name, or increase --ticks.',
      data: { type, searchTicks },
    });
  }
  const tick = event.tick + offset;
  if (!Number.isSafeInteger(tick) || tick < 0 || tick > searchTicks) {
    throw new AegisCliError(
      CliCode.InvalidFlagValue,
      `Event "${type}" at tick ${event.tick} with offset ${offset} falls outside [0, ${searchTicks}].`,
      {
        fix: 'Adjust --event-offset or increase --ticks.',
        data: { ...search, eventTick: event.tick },
      },
    );
  }
  return { ...search, tick: event.tick };
}

function projectionOf(world: World, frame: SemanticFrame, row: VisibleEntity) {
  return {
    world: row.world,
    ...(row.focusPoint === undefined ? {} : { focusPoint: row.focusPoint }),
    semanticScreen: row.screen,
    renderScreen:
      frame.mode === 'fps'
        ? projectFpsPoint(world, row.focusPoint ?? row.world, frame.viewport)
        : null,
    depth: row.depth,
    bounds: row.bounds ?? null,
    occluded: row.occluded ?? null,
    visibleFraction: row.visibleFraction ?? null,
  };
}

export function shotReport(
  result: SimResult,
  subject: string,
  event: (EventSearch & { tick: number }) | null,
  scene: string,
  resolved: ResolvedPlugin,
  input?: string,
) {
  const matches = result
    .query({ has: [Name] })
    .views()
    .filter((v) => v.get(Name).value === subject);
  if (matches.length !== 1) {
    throw new AegisCliError(
      CliCode.InvalidChoice,
      `Expected exactly one subject named "${subject}" at tick ${result.tick}, found ${matches.length}.`,
      {
        fix: 'Check live names with --view world --query "has:Name" --limit 20 --resources none.',
        data: { subject, tick: result.tick, matched: matches.length },
      },
    );
  }
  const entity = matches[0]!.entity;
  const mode = resolved.plugin.mode;
  const frame = frameOf(result, mode);
  const isSubject = (row: VisibleEntity) => row.entity === entity;
  const inFrame = frame.entities.find(isSubject);
  // A point behind the FPS camera can have a placeholder screen position at the centre.
  // Ask the provider what it culled rather than inferring visibility from x/y alone.
  const row =
    inFrame ??
    frameOf(result, mode, undefined, { includeOffscreen: true }).entities.find(isSubject);
  let status: 'unprojected' | 'offscreen' | 'obstructed' | 'visible';
  if (row === undefined) status = 'unprojected';
  else if (inFrame === undefined) status = 'offscreen';
  else status = row.occluded || row.visibleFraction === 0 ? 'obstructed' : 'visible';
  return {
    aegis: 'shot/1',
    evidence: 'semantic-frame',
    pixelsChecked: false,
    scene,
    mode,
    plugin: { spec: resolved.spec, source: resolved.source },
    input: input ?? null,
    seed: result.seed,
    tickRate: result.tickRate,
    tick: result.tick,
    hash: result.hash,
    event,
    subject,
    entity,
    status,
    camera: frame.camera,
    projection: row === undefined ? null : projectionOf(result.world, frame, row),
  } as const;
}

export function formatShot(shot: ReturnType<typeof shotReport>): string {
  const { event } = shot;
  return formatFields([
    ['scene', shot.scene],
    ['plugin', `${shot.plugin.spec} (${shot.plugin.source})`],
    ['input', shot.input ?? '(none)'],
    ['seed', String(shot.seed)],
    ['tick', String(shot.tick)],
    ['hash', shot.hash],
    ...(event
      ? [
          [
            'event',
            `${event.type} tick=${event.tick} offset=${event.offset} searchTicks=${event.searchTicks}`,
          ] as const,
        ]
      : []),
    ['subject', shot.subject],
    ['status', `${shot.status} (semantic frame; pixels not checked)`],
    ['camera', canonicalStringify(shot.camera)],
    ['projection', canonicalStringify(shot.projection)],
  ]);
}
