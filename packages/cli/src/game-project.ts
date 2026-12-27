import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { parseScene } from '@aegis/content';
import { DiagnosticError } from '@aegis/core';
import { parseInputScript } from '@aegis/harness';
import { BINDINGS, engineModules, isInside, parseAssetRights } from '@aegis/render-three';
import type { AssetRights, GameDefinition, StaticGame } from '@aegis/render-three';
import { validatePresentation } from '@aegis/render-three/presentation/validate';
import type { CommandContext } from './command.js';
import { AegisCliError, CliCode, messageOf } from './errors.js';
import { CONFIG_FILENAME, loadPluginEntry } from './plugin.js';
import { assertSceneRunnable } from './commands/sim.js';

export interface GameProject {
  root: string;
  game: GameDefinition;
  sceneText: string;
  pluginExport: string;
  pluginEntry?: string;
  rights?: AssetRights;
}

function invalid(file: string, field: string, message: string): never {
  throw new AegisCliError(CliCode.GameManifest, `${file} (${field}): ${message}`, {
    fix: 'Check the fields and manifest-relative file paths; see docs/api/game-distribution.md.',
    data: { file, field },
  });
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    return invalid(file, 'JSON', messageOf(err));
  }
}

/** An explicit project: never walk to an unrelated parent's catalogue or infer the first scene. */
export async function loadGameProject(ctx: CommandContext): Promise<GameProject> {
  if (ctx.args.positionals.length > 1)
    throw new AegisCliError(
      CliCode.InvalidFlagValue,
      'Expected one game directory or aegis.json file.',
    );
  const target = resolve(ctx.io.cwd, ctx.args.positionals[0] ?? '.');
  const file = basename(target) === CONFIG_FILENAME ? target : join(target, CONFIG_FILENAME);
  const config = readJson(file);
  if (!config || typeof config !== 'object' || Array.isArray(config))
    return invalid(file, 'manifest', 'Expected a JSON object.');
  const fields: Record<string, unknown> = config as Record<string, unknown>;
  const root = realpathSync(dirname(file));
  const string = (key: string, fallback?: string): string => {
    const value = fields[key] === undefined ? fallback : fields[key];
    if (typeof value !== 'string' || !value.trim())
      return invalid(file, key, `Expected a nonempty "${key}" string.`);
    return value;
  };
  const reference = (key: string): string => {
    const ref = string(key);
    const path = resolve(root, ref);
    if (
      isAbsolute(ref) ||
      !existsSync(path) ||
      !statSync(path).isFile() ||
      !isInside(root, realpathSync(path))
    )
      return invalid(file, key, `"${ref}" must name an existing file inside the game (${path}).`);
    return path;
  };
  const scenePath = reference('scene');
  const sceneText = readFileSync(scenePath, 'utf8');
  const parsed = parseScene(sceneText, scenePath);
  if (!parsed.ok || !parsed.value) throw new DiagnosticError(parsed.diagnostics);
  const scene = parsed.value;
  const spec = string('plugin', scene.mode);
  const selected = await loadPluginEntry(spec, [root], ctx.modes);
  if (selected.plugin.mode !== scene.mode)
    return invalid(
      file,
      'plugin',
      `Plugin "${spec}" is ${selected.plugin.mode}, but "${scenePath}" is ${scene.mode}.`,
    );
  assertSceneRunnable(scene, scenePath, {
    plugin: selected.plugin,
    spec,
    configFile: file,
    source: fields.plugin === undefined ? 'mode' : 'config',
  });
  const id = string('id', basename(root));
  if (!/^[A-Za-z0-9_-]+$/.test(id))
    return invalid(file, 'id', 'Use a URL slug made of letters, digits, "_" or "-".');
  const game: GameDefinition = {
    id,
    title: string('title', scene.name),
    blurb: string('blurb', `A ${scene.mode} game.`),
    objective: string('objective', 'Explore the level.'),
    mode: scene.mode,
    scene,
    plugin: selected.plugin,
    bindings: BINDINGS[scene.mode],
    automaticQuality: true,
  };
  if (fields.automaticQuality !== undefined) {
    if (typeof fields.automaticQuality !== 'boolean')
      return invalid(file, 'automaticQuality', 'Expected true or false.');
    game.automaticQuality = fields.automaticQuality;
  }
  if (fields.input !== undefined) {
    const path = reference('input');
    game.script = readFileSync(path, 'utf8');
    const input = parseInputScript(game.script, selected.plugin.inputs?.(), path);
    if (!input.ok) throw new DiagnosticError(input.diagnostics);
  }
  if (fields.presentation !== undefined) {
    const path = reference('presentation');
    const result = validatePresentation(readJson(path), path, selected.plugin.events?.());
    if (!result.ok || !result.value) throw new DiagnosticError(result.diagnostics);
    game.presentation = { manifest: result.value, assetRoot: dirname(path) };
  }
  if (fields.graphics !== undefined)
    game.graphicsCode = await bundleBrowserModule(root, reference('graphics'), 'graphics');
  const project: GameProject = {
    root,
    game,
    sceneText,
    pluginExport: selected.name,
    pluginEntry: selected.entry,
  };
  if (fields.rights !== undefined) {
    const path = reference('rights');
    project.rights = parseAssetRights(readJson(path), path);
  }
  return project;
}

/** Bundle game code, not a second copy of Three or the engine's component registries. */
async function bundleBrowserModule(
  root: string,
  entry: string,
  field: 'plugin' | 'graphics',
): Promise<string> {
  const { build } = await import('esbuild');
  const modules = engineModules();
  const shared = new Set(modules.map((module) => module.specifier));
  const three = createRequire(modules.find((module) => module.specifier === 'three')!.entry);
  const result = await build({
    absWorkingDir: root,
    entryPoints: [entry],
    platform: 'browser',
    format: 'esm',
    target: 'es2022',
    bundle: true,
    write: false,
    logLevel: 'silent',
    // Esbuild's file banners can otherwise include paths to the author's installation.
    minifyWhitespace: field === 'graphics',
    metafile: true,
    loader: { '.glsl': 'text', '.vert': 'text', '.frag': 'text' },
    plugins: [
      {
        name: 'aegis-browser-imports',
        setup(builder) {
          builder.onResolve({ filter: /^(three($|\/)|@aegis\/)/ }, ({ path }) => {
            if (shared.has(path)) return { path, external: true };
            // "external: ['three']" also externalizes arbitrary addons not in the import map.
            if (path.startsWith('three/addons/')) return { path: three.resolve(path) };
            return undefined;
          });
        },
      },
    ],
  }).catch((error: unknown) => invalid(entry, field, messageOf(error)));
  if (result.outputFiles.length !== 1)
    return invalid(
      entry,
      field,
      `The ${field} must bundle as a single browser ESM module. Declare media in presentation/1.`,
    );
  const output = Object.values(result.metafile.outputs)[0]!;
  if (field === 'graphics' && !output.exports.includes('default'))
    return invalid(entry, field, 'Export a default graphics factory returning a Three.js view.');
  for (const { path } of output.imports)
    if (!shared.has(path))
      return invalid(entry, field, `Cannot serve external import "${path}". Bundle it locally.`);
  return result.outputFiles[0]!.text;
}

export async function staticGame(project: GameProject): Promise<StaticGame> {
  const { game, sceneText, pluginExport, pluginEntry, rights } = project;
  const pluginCode =
    pluginEntry === undefined
      ? undefined
      : await bundleBrowserModule(project.root, pluginEntry, 'plugin');
  return {
    ...game,
    sceneText,
    pluginExport,
    pluginCode,
    rights,
    pluginModule: pluginCode === undefined ? `@aegis/mode-${game.mode}` : './game.js',
  };
}
