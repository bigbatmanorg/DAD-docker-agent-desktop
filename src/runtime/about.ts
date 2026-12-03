// About and logs (roadmap 0.3 milestone 5): versions, paths, and the diagnostics text that
// "Copy diagnostics" puts on the clipboard (the last 50 log lines with secrets redacted).
import { redactText } from '../client/errors/redact.ts';
import { lastLines } from './diagnostics.ts';

export interface AboutInfo {
  dad: string;
  helper: string;
  dockerAgent: string;
  neutralino: string;
  system: string;
  dadHome: string;
  appLog: string;
  runtimeLog: string | null;
}

export function diagnosticsText(info: AboutInfo, appLogText: string, n = 50): string {
  const lines = [
    `DAD ${info.dad}`,
    `helper ${info.helper}`,
    `docker-agent ${info.dockerAgent}`,
    `Neutralino ${info.neutralino}`,
    `system ${info.system}`,
    `DAD_HOME ${info.dadHome}`,
    `app log ${info.appLog}`,
    ...(info.runtimeLog ? [`runtime log ${info.runtimeLog}`] : []),
    '',
    `Last ${n} lines of dad.log (secrets redacted):`,
    ...(appLogText ? lastLines(appLogText, n).split('\n').map(redactText) : ['(empty)']),
  ];
  return lines.join('\n') + '\n';
}
