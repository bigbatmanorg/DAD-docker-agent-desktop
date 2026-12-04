// Roadmap 0.8 milestone 18: the environment for browser and computer use.
import { expect, test } from 'vitest';
import { browserSession, computerUseEnv, computerUseOf } from '../src/runtime/computer-use.ts';

test('one session name per window and folder, with only allowed characters', () => {
  expect(browserSession(42, '/h/projects/my.proj-ab12cd34ef56')).toBe('dad-42-my-proj-ab12cd34ef56');
  expect(browserSession(7, 'C:\\Users\\a b\\.dad\\projects\\x-1')).toBe('dad-7-x-1');
  expect(browserSession(7, '/h/projects/é')).toMatch(/^[A-Za-z0-9_-]+$/);
});

test('state under DAD_HOME/engine; the program and Chrome only when known', () => {
  const env = computerUseEnv({ home: '/h', pid: 3, projectDir: '/h/projects/p-1', agentBrowser: null, chrome: null });
  expect(env.DAD_BROWSER_HOME).toMatch(/^[\\/]h[\\/]engine[\\/]browser$/);
  expect(env.AGENT_DESKTOP_HOME).toMatch(/engine[\\/]desktop$/);
  expect(env.DOCKER_AGENT_TOOLS_DIR).toMatch(/engine[\\/]tools$/);
  expect(env.AGENT_BROWSER_SESSION).toBe('dad-3-p-1');
  expect(env.DAD_AGENT_BROWSER).toBeUndefined();
  expect(env.AGENT_BROWSER_EXECUTABLE_PATH).toBeUndefined();
  expect(Object.keys(env).join()).not.toMatch(/PROFILE|CDP|AUTO_CONNECT/);
  const full = computerUseEnv({ home: '/h', pid: 3, projectDir: '/p', agentBrowser: '/h/runtime/ab/agent-browser', chrome: '/c/chrome' });
  expect(full.DAD_AGENT_BROWSER).toBe('/h/runtime/ab/agent-browser');
  expect(full.AGENT_BROWSER_EXECUTABLE_PATH).toBe('/c/chrome');
});

test('which toolsets are browser or computer use', () => {
  expect(computerUseOf({ type: 'mcp', command: 'agent-browser' })).toBe('browser');
  expect(computerUseOf({ type: 'mcp', command: 'C:\\x\\agent-desktop.exe' })).toBe('desktop');
  expect(computerUseOf({ type: 'mcp', command: 'npx' })).toBeNull();
  expect(computerUseOf({ type: 'shell', command: 'agent-browser' })).toBeNull();
});
