import { Name, Transform } from '@aegis/core';
import type { EntityView, GameMode, World } from '@aegis/core';
import type {
  ClipProgress,
  ModelStride,
  PresentationManifest,
  StateCondition,
  StateField,
  Vec3,
  WorldDisplaySpec,
} from './schema.js';
import { visualError } from './runtime-visuals.js';
import { renderPosition } from './runtime-lights.js';

export function readDataPath(value: unknown, path: string): unknown {
  for (const key of path.split('.')) {
    if (
      ['__proto__', 'prototype', 'constructor'].includes(key) ||
      typeof value !== 'object' ||
      value === null ||
      !Object.hasOwn(value, key)
    )
      return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

function fieldPath(field: StateField): string {
  return `${field.entity}.${field.component}.${field.field}`;
}

export function readStateField(
  view: EntityView | undefined,
  field: StateField,
): boolean | number | string {
  const value =
    view?.has(field.component) === true
      ? readDataPath(view.get(field.component), field.field)
      : undefined;
  if (
    typeof value === 'boolean' ||
    typeof value === 'string' ||
    (typeof value === 'number' && Number.isFinite(value))
  )
    return value;
  throw visualError(
    fieldPath(field),
    'Presentation state binding does not resolve to a finite scalar.',
    'Initialize the named entity, component and scalar field before mounting presentation.',
  );
}

type StateBinding = StateField | StateCondition | ClipProgress | ModelStride | WorldDisplaySpec;

function stateBindings(manifest: PresentationManifest): StateBinding[] {
  const bindings: StateBinding[] = [
    ...(manifest.objects ?? []).flatMap((v) =>
      v.visibleWhen === undefined ? [] : [v.visibleWhen],
    ),
    ...(manifest.environment?.spots ?? []).flatMap((v) =>
      v.enabledWhen === undefined ? [] : [v.enabledWhen],
    ),
    ...(manifest.audio?.layers ?? []).flatMap((v) =>
      v.enabledWhen === undefined ? [] : [v.enabledWhen],
    ),
    ...Object.values(manifest.hud?.bindings ?? {}),
    ...(manifest.ui?.displays ?? []),
  ];
  if (manifest.hud?.alertWhen !== undefined) bindings.push(manifest.hud.alertWhen);
  for (const { visual } of [...(manifest.entities ?? []), ...(manifest.objects ?? [])]) {
    if (visual.kind !== 'model') continue;
    if (visual.clipProgress !== undefined) bindings.push(visual.clipProgress);
    for (const { when, stride } of visual.stateClips ?? []) {
      if (!('motion' in when)) bindings.push(when);
      if (stride !== undefined) bindings.push(stride);
      if (stride?.settleWhen !== undefined) bindings.push(stride.settleWhen);
    }
  }
  return bindings;
}

export function stateFields(manifest: PresentationManifest): StateField[] {
  return stateBindings(manifest).flatMap((binding) => {
    if ('steps' in binding) return [binding.steps, binding.distance];
    const progress = 'choices' in binding ? binding.progress : binding;
    if (!('value' in progress)) return [progress];
    const fields = [progress.value];
    if ('choices' in binding) fields.push(binding.selection);
    if (typeof progress.max === 'object') fields.push(progress.max);
    if (progress.completeWhen !== undefined) fields.push(progress.completeWhen);
    return fields;
  });
}

export function spatialEntities(manifest: PresentationManifest): string[] {
  return [
    ...(manifest.environment?.spots ?? []).flatMap((v) =>
      typeof v.anchor === 'object' ? [v.anchor.entity] : [],
    ),
    ...[...(manifest.audio?.layers ?? []), ...(manifest.audio?.cues ?? [])].flatMap((v) =>
      v.spatial !== undefined && 'entity' in v.spatial.target ? [v.spatial.target.entity] : [],
    ),
  ];
}

/** Retains only read handles into the renderer's mirror, never copies or mutates gameplay. */
export class PresentationState {
  readonly #names = new Map<string, EntityView>();
  constructor(readonly mode: GameMode) {}

  sync(world: World): void {
    this.#names.clear();
    for (const view of world.query({ has: [Name] }).views())
      this.#names.set(view.get(Name).value, view);
  }

  read(field: StateField): boolean | number | string {
    return readStateField(this.#names.get(field.entity), field);
  }

  matches(condition: StateCondition): boolean {
    const value = this.read(condition);
    if (typeof value !== typeof condition.equals)
      throw visualError(
        fieldPath(condition),
        'Presentation equality compares different scalar types.',
        'Use an equals value with the same type as the initialized field.',
      );
    return value === condition.equals;
  }

  #number(field: StateField): number {
    const value = this.read(field);
    if (typeof value !== 'number')
      throw visualError(
        fieldPath(field),
        'Animation requires a numeric state field.',
        'Bind a finite number, not a string or boolean.',
      );
    return value;
  }

  clipProgress(binding: ClipProgress): number {
    const value = this.#number(binding.value);
    const max = typeof binding.max === 'object' ? this.#number(binding.max) : (binding.max ?? 1);
    if (typeof binding.max === 'object' && max <= 0)
      throw visualError(
        fieldPath(binding.max),
        'Animation progress requires a positive maximum.',
        'Initialize and keep the maximum greater than zero.',
      );
    if (binding.completeWhen !== undefined && this.matches(binding.completeWhen)) return 1;
    return Math.min(1, Math.max(0, value / max));
  }

  display(spec: WorldDisplaySpec): { label: string; percent: number } {
    const index = this.read(spec.selection);
    const label =
      typeof index === 'number' && Number.isInteger(index) ? spec.choices[index] : undefined;
    if (label === undefined)
      throw visualError(
        fieldPath(spec.selection),
        `Display "${spec.entity}" selection is not a valid choice index.`,
        `Bind a whole number from 0 to ${spec.choices.length - 1}.`,
      );
    const fraction = this.clipProgress(spec.progress);
    return { label, percent: Math.floor((fraction + Number.EPSILON) * 100) };
  }

  stridePhase(binding: ModelStride): number {
    const steps = this.#number(binding.steps);
    const distance = this.#number(binding.distance);
    if (!Number.isSafeInteger(steps) || steps < 0)
      throw visualError(
        fieldPath(binding.steps),
        'Stride steps must be a nonnegative safe integer.',
        'Bind the number of completed steps.',
      );
    if (distance < 0 || distance > binding.stepLength)
      throw visualError(
        fieldPath(binding.distance),
        'Stride distance lies outside the current step.',
        'Bind travel since the last step, between zero and stepLength.',
      );
    return ((steps % 2) + distance / binding.stepLength) / 2;
  }

  position(name: string): Vec3 {
    const transform = this.#names.get(name)?.tryGet(Transform);
    if (transform === undefined)
      throw visualError(
        name,
        'Spatial presentation target has no Transform.',
        'Initialize a named Transform entity before mounting spatial presentation.',
      );
    const at = renderPosition(this.mode, transform.position);
    return [at.x, at.y, at.z];
  }

  validate(manifest: PresentationManifest): void {
    for (const binding of stateBindings(manifest)) {
      if ('choices' in binding) this.display(binding);
      else if ('steps' in binding) this.stridePhase(binding);
      else if ('value' in binding) this.clipProgress(binding);
      else if ('equals' in binding) this.matches(binding);
      else this.read(binding);
    }
    for (const name of spatialEntities(manifest)) this.position(name);
  }
}
