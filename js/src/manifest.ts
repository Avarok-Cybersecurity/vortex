// What the code needs from package.json, which is the single source of these values.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

interface Manifest {
  version: string
  /** The version vortex is tested with, which its error message names. */
  devDependencies: { '@napi-rs/nice': string }
}

export const readManifest = (): Manifest =>
  JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as Manifest;
