// Error messages are part of the piscina interface (callers match on them).
export const Errors = {
  ThreadTermination: (): Error => new Error('Terminating worker thread'),
  FilenameNotProvided: (): Error =>
    new Error('filename must be provided to run() or in options object'),
  TaskQueueAtLimit: (): Error => new Error('Task queue is at limit'),
  NoTaskQueueAvailable: (): Error =>
    new Error('No task queue available and all Workers are busy'),
  CloseTimeout: (): Error => new Error('Close operation timed out'),
  WorkerExited: (code: number): Error => new Error(`worker exited with code: ${code}`),
  NoHandler: (filename: string): Error =>
    new Error(`No handler function exported from ${filename}`),
  // vortex only: piscina ignores the option when the package is missing.
  NiceNotInstalled: (spec: string, cause: unknown): Error => new Error(
    `options.niceIncrement needs the package ${spec.slice(0, spec.lastIndexOf('@'))}, which could not be loaded. ` +
    `Install it (npm install --save-exact ${spec}) or leave niceIncrement out.`, { cause })
};
