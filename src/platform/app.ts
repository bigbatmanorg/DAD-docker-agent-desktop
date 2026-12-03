import { app, events } from '@neutralinojs/lib';

export function exitApp(): Promise<void> {
  return app.exit();
}

/** Runs handler when the user closes the window (exitProcessOnClose is false). */
export function onWindowClose(handler: () => void): void {
  void events.on('windowClose', handler);
}
