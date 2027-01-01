// @napi-rs/nice sets a thread's priority for the option `niceIncrement`. vortex does not
// install it: only who uses the option needs it.
import { Errors } from './errors';
import { readManifest } from './manifest';

const PACKAGE = '@napi-rs/nice';

interface Nice { nice: (increment: number) => unknown }

/** Throws, on the caller's thread, when the option is used and the package cannot be loaded. */
export function requireNiceFor (increment: number | undefined): void {
  if (increment) loadNice();
}

export function applyNice (increment: number | undefined): void {
  if (increment) loadNice().nice(increment);
}

function loadNice (): Nice {
  try {
    return require(PACKAGE) as Nice;
  } catch (cause) {
    throw Errors.NiceNotInstalled(`${PACKAGE}@${readManifest().devDependencies[PACKAGE]}`, cause);
  }
}
