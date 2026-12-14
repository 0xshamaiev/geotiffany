export interface Logger {
  log(...args: unknown[]): void;
  debug(...args: unknown[]): void;
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
  time(...args: unknown[]): void;
  timeEnd(...args: unknown[]): void;
}

class DummyLogger implements Logger {
  log(..._args: unknown[]): void {}
  debug(..._args: unknown[]): void {}
  info(..._args: unknown[]): void {}
  warn(..._args: unknown[]): void {}
  error(..._args: unknown[]): void {}
  time(..._args: unknown[]): void {}
  timeEnd(..._args: unknown[]): void {}
}

let LOGGER: Logger = new DummyLogger();

export function setLogger(logger: Logger = new DummyLogger()): void {
  LOGGER = logger;
}

export function debug(...args: unknown[]): void {
  LOGGER.debug(...args);
}

export function log(...args: unknown[]): void {
  LOGGER.log(...args);
}

export function info(...args: unknown[]): void {
  LOGGER.info(...args);
}

export function warn(...args: unknown[]): void {
  LOGGER.warn(...args);
}

export function error(...args: unknown[]): void {
  LOGGER.error(...args);
}

export function time(...args: unknown[]): void {
  LOGGER.time(...args);
}

export function timeEnd(...args: unknown[]): void {
  LOGGER.timeEnd(...args);
}
