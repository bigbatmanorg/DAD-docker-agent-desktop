import { filesystem } from '@neutralinojs/lib';

/** Appends a line to <install dir>/dad.log (also used by the e2e update tests). */
export async function log(message: string): Promise<void> {
  const line = `${new Date().toISOString()} [${window.NL_APPVERSION}] ${message}\n`;
  console.log(line.trimEnd());
  try {
    await filesystem.appendFile(`${window.NL_PATH}/dad.log`, line);
  } catch {
    // Logging must never break the app.
  }
}
