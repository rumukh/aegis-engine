// Games built with Aegis that live in their own repositories and play on their own sites.
//
// The collection exports its four demos and plays them in the page; these it only links to. Each is
// developed, built and deployed from its own repository against a pinned Aegis SDK or engine
// checkout, so nothing of it is vendored, built or exported here. The one file this repository
// ships for each is a 960x540 cover cut from the game's own art, and the exporter treats it like
// any other shipped media: its provenance (the exact upstream file and commit) is published in
// release.json, and a commercial export refuses it until a release owner has reviewed those bytes.
//
// Like the rest of `poc/`, this is composition-root data. The engine only sees `ExternalGame`s.
import { join } from 'node:path';
import { findRepoRoot } from '../packages/render-three/dist/catalog.js';

/** A file at a pinned commit of one of the owner's repositories. */
const pinned = (repo, commit, path) => `https://github.com/rumukh/${repo}/blob/${commit}/${path}`;

/** @type {readonly import('../packages/render-three/dist/static-site.js').ExternalGame[]} */
export const EXTERNAL = [
  {
    id: 'dragon-valley',
    title: 'Dragon Valley',
    eyebrow: 'Math adventure · Grades 1–3',
    languages: ['English'],
    blurb:
      'Every right answer warms a dragon egg. Hatch a dragon for each times table and win over the bosses on the road to the Seven-Headed Dragon.',
    url: 'https://rumukh.github.io/dragon-valley/',
    source: 'https://github.com/rumukh/dragon-valley',
    accent: '#8fd3ff',
    cover: {
      file: 'poc/external-games/dragon-valley.webp',
      provenance: {
        author: 'Dragon Valley (rumukh/dragon-valley): its Google Play feature graphic',
        license:
          'MIT; the title lettering is DV Reading, a renamed Andika subset under SIL OFL 1.1',
        source: `${pinned('dragon-valley', '7365e1e8ee1b40ac63d08c8e70578ecefb94baf7', 'docs/play/graphics/feature-graphic.png')}, drawn by scripts/android/art.mjs; centre-cropped to 16:9 and resized to 960x540 WebP`,
      },
    },
  },
  {
    id: 'pearl-sea',
    title: 'Perlové moře',
    lang: 'cs',
    subtitle: 'Pearl Sea',
    eyebrow: 'Czech language adventure · Grades 3–4',
    languages: ['Czech'],
    blurb:
      'Dive with the little yellow submarine Bublinka, raise sea friends and wash the ink off the sea monsters while practising Czech spelling and grammar.',
    url: 'https://rumukh.github.io/pearl-sea/',
    source: 'https://github.com/rumukh/pearl-sea',
    accent: '#1aa6b7',
    cover: {
      file: 'poc/external-games/pearl-sea.webp',
      provenance: {
        author: 'Perlové moře (rumukh/pearl-sea): its title-screen painting',
        license:
          'MIT; painted locally with Qwen-Image-Edit-2511 (Apache-2.0) in WanGP, whose licence asks for credit when an output is sold or licensed',
        source: `${pinned('pearl-sea', 'e9f6ee80f7a0d1df958768ec2c8a20c9bf214c16', 'assets/art/scenes/title.webp')} (prompt and lineage in assets/art/provenance.json); trimmed to 16:9 and resized to 960x540 WebP`,
      },
    },
  },
  {
    id: 'witch-kitchen',
    title: 'Крестец',
    lang: 'ru',
    subtitle: 'Krestets: A Witch’s Kitchen at the Edge of Worlds',
    eyebrow: 'Cosy turn-based cooking',
    languages: ['Russian', 'English'],
    blurb:
      'Keep a tavern where four roads meet between worlds, and cook for its guests with feelings instead of ingredients, one turn-based night at a time.',
    url: 'https://rumukh.github.io/witch-kitchen/',
    source: 'https://github.com/rumukh/witch-kitchen',
    accent: '#e8b25c',
    cover: {
      file: 'poc/external-games/witch-kitchen.webp',
      provenance: {
        author: 'Krestets (rumukh/witch-kitchen): its title-screen painting',
        license:
          'Generated for the project with Azure OpenAI gpt-image-2.5; the output is the project’s under the Microsoft Product Terms (assets/art/manifest.json)',
        source: `${pinned('witch-kitchen', '12b7d8592c62aa3cf7d24210039d6dacf0c8f14e', 'assets/art/bg/bg-title.webp')}; resized to 960x540 WebP`,
      },
    },
  },
  {
    id: 'fluffy-bureau',
    title: 'Пушистое бюро расследований',
    lang: 'ru',
    subtitle: 'The Fluffy Bureau of Investigation',
    eyebrow: 'Cosy family detective game',
    languages: ['Russian', 'English'],
    blurb:
      'Solve gentle mysteries in a storybook town with ciphers, minigames and a notebook of clues, alone or as a family on one device.',
    url: 'https://rumukh.github.io/fluffy-bureau/',
    source: 'https://github.com/rumukh/fluffy-bureau',
    accent: '#f3d9a4',
    cover: {
      file: 'poc/external-games/fluffy-bureau.webp',
      provenance: {
        author:
          'Пушистое бюро расследований (rumukh/fluffy-bureau): the bureau’s front, from its prologue',
        license:
          'Generated for the project with Azure OpenAI gpt-image-2.5; the output is the project’s under the Microsoft Product Terms (assets/manifest.json)',
        source: `${pinned('fluffy-bureau', 'bd6b3af17a6cf6bd12f2fe5150d30167691b3be6', 'assets/bg/intro-bureau.webp')}; cropped to 16:9 and resized to 960x540 WebP`,
      },
    },
  },
  {
    id: 'korovany-2',
    title: 'КОРОВАНЫ II',
    lang: 'ru',
    subtitle: 'Korovany II: The Hollow Road',
    eyebrow: '3D dark-fantasy campaign',
    languages: ['Russian', 'English'],
    blurb:
      'Escort convoys down the Hollow Road as one of three factions, investigate the missing travellers and choose how to stand against the Caller.',
    url: 'https://rumukh.github.io/korovany-2/',
    source: 'https://github.com/rumukh/korovany-2',
    accent: '#c9a66b',
    cover: {
      file: 'poc/external-games/korovany-2.webp',
      provenance: {
        commercialUse: 'restricted',
        author: 'Korovany II (rumukh/korovany-2): a capture of the deployed game',
        license:
          'Research/evaluation use: its characters are TRELLIS reconstructions whose textured export depends on research/evaluation-only components, and public/THIRD_PARTY_NOTICES.txt claims no commercial clearance',
        source:
          'https://rumukh.github.io/korovany-2/ as deployed from rumukh/korovany-2@b3c4585dbb053ca855c1ae55ef1d9b552d9a255f, captured 2026-11-30 at 1920x1080 (Elven Forest Resistance, Greenhollow camp); cropped to the HUD-free 1002x564 region at 313,188 and resized to 960x540 WebP',
      },
    },
  },
];

/** The external games, with cover paths resolved against the repository root. */
export function pocExternalGames(root = findRepoRoot(), entries = EXTERNAL) {
  return entries.map((entry) =>
    entry.cover === undefined
      ? entry
      : { ...entry, cover: { ...entry.cover, file: join(root, ...entry.cover.file.split('/')) } },
  );
}
