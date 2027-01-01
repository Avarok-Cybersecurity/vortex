// The package version, read from package.json (its single source).
import { readManifest } from './manifest';

export const version: string = readManifest().version;
