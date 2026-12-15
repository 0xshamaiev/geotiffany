/**
 * Logger interface accepted by {@link setLogger}. Compatible with `console`.
 */
export interface Logger {
  log(...args: unknown[]): void;
  debug(...args: unknown[]): void;
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
  time(...args: unknown[]): void;
  timeEnd(...args: unknown[]): void;
}

const noop = (): void => {};

const silentLogger: Logger = {
  log: noop,
  debug: noop,
  info: noop,
  warn: noop,
  error: noop,
  time: noop,
  timeEnd: noop,
};

let activeLogger: Logger = silentLogger;

/**
 * Configures the library-wide logger instance. Pass no arguments to restore silent logging.
 *
 * @param logger - Custom logger implementation (for example `console`).
 */
export function setLogger(logger: Logger = silentLogger): void {
  activeLogger = logger;
}

/** Emits a debug message to the active logger. */
export function debug(...args: unknown[]): void {
  activeLogger.debug(...args);
}

/** Emits a log message to the active logger. */
export function log(...args: unknown[]): void {
  activeLogger.log(...args);
}

/** Emits an informational message to the active logger. */
export function info(...args: unknown[]): void {
  activeLogger.info(...args);
}

/** Emits a warning message to the active logger. */
export function warn(...args: unknown[]): void {
  activeLogger.warn(...args);
}

/** Emits an error message to the active logger. */
export function error(...args: unknown[]): void {
  activeLogger.error(...args);
}

/** Starts a named timer on the active logger. */
export function time(...args: unknown[]): void {
  activeLogger.time(...args);
}

/** Ends a named timer on the active logger. */
export function timeEnd(...args: unknown[]): void {
  activeLogger.timeEnd(...args);
}
