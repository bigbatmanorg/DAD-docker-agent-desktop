import { os } from '@neutralinojs/lib';

/** Native folder picker. Returns null when the user cancels. */
export async function pickFolder(title = 'Open folder'): Promise<string | null> {
  const path = await os.showFolderDialog(title);
  return path ? path : null;
}
