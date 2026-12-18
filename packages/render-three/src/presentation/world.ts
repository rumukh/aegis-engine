import { DiagnosticError, Name } from '@aegis/core';
import type { Diagnostic, Validated, World } from '@aegis/core';
import type { EventContracts } from '@aegis/harness';
import { FPS_COLLISION } from '@aegis/mode-fps';
import { renderDiagnostic, RenderCode } from './diagnostics.js';
import type { PresentationManifest } from './schema.js';
import { validatePresentation } from './validate.js';
import { PresentationState } from './state.js';

/** Check names against initialized state, including expanded prefabs and plugin-init spawns. */
export function validatePresentationWorld(
  manifest: PresentationManifest,
  world: World,
  events?: EventContracts,
): Validated<PresentationManifest> {
  const shape = validatePresentation(manifest, undefined, events);
  if (!shape.ok) return shape;
  const names = new Set(
    [...world.query({ has: [Name] }).views()].map((entity) => entity.get(Name).value),
  );
  const diagnostics: Diagnostic[] = [];
  const requireName = (name: string, path: string): void => {
    if (names.has(name)) return;
    diagnostics.push(
      renderDiagnostic(
        RenderCode.Reference,
        path,
        `Presentation target "${name}" is absent from the initialized world.`,
        'Use the effective Name after prefab expansion and plugin initialization, or create that entity before presentation mounts.',
      ),
    );
  };
  manifest.entities?.forEach((binding, index) => {
    if ('name' in binding.target)
      requireName(binding.target.name, `entities[${index}].target.name`);
  });
  manifest.objects?.forEach((object, index) => {
    if (typeof object.anchor === 'object')
      requireName(object.anchor.entity, `objects[${index}].anchor.entity`);
  });
  manifest.effects?.forEach((effect, index) => {
    if ('entity' in effect.target)
      requireName(effect.target.entity, `effects[${index}].target.entity`);
  });
  if (manifest.hud !== undefined) requireName(manifest.hud.playerName, 'hud.playerName');
  manifest.camera?.focus?.landmarks.forEach((name, index) =>
    requireName(name, `camera.focus.landmarks[${index}]`),
  );
  if (!world.getResource(FPS_COLLISION)) {
    for (const group of ['layers', 'cues'] as const)
      manifest.audio?.[group]?.forEach((clip, index) => {
        if (clip.spatial?.occludedLowpassHz !== undefined)
          diagnostics.push(
            renderDiagnostic(
              RenderCode.Reference,
              `audio.${group}[${index}].spatial.occludedLowpassHz`,
              'Sound occlusion requires FPS collision geometry.',
              'Initialize an FPS floorplan or omit occludedLowpassHz.',
            ),
          );
      });
  }
  const state = new PresentationState('fps');
  state.sync(world);
  try {
    state.validate(manifest);
  } catch (error) {
    if (!(error instanceof DiagnosticError)) throw error;
    diagnostics.push(...error.diagnostics);
  }
  return diagnostics.length === 0
    ? { ok: true, value: manifest, diagnostics }
    : { ok: false, diagnostics };
}
