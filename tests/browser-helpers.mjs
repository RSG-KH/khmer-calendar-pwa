// Isolated Chromium on a private DevTools pipe. No listening port or user profile.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export async function withBrowser(url, run) {
  const binary = [process.env.BROWSER_PATH,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/usr/bin/chromium', '/usr/bin/google-chrome'].find(p => p && existsSync(p));
  assert.ok(binary, 'Set BROWSER_PATH to a Chromium browser');
  const profile = await mkdtemp(path.join(tmpdir(), 'khmer-test-'));
  const browser = spawn(binary, ['--headless=new', '--remote-debugging-pipe', '--user-data-dir=' + profile,
    '--no-first-run', '--disable-extensions', '--no-default-browser-check', 'about:blank'],
  { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const exited = once(browser, 'exit');
  const messages = new EventEmitter();
  let buffer = '', id = 0, sessionId;
  browser.stdio[4].setEncoding('utf8').on('data', chunk => {
    const packets = (buffer + chunk).split('\0');
    buffer = packets.pop();
    for (const packet of packets) {
      const message = JSON.parse(packet);
      if (message.sessionId === sessionId) messages.emit(String(message.id ?? message.method), message);
    }
  });
  const receive = key => once(messages, key, { signal: AbortSignal.timeout(30_000) });
  const call = async (method, params = {}) => {
    const response = receive(String(++id));
    browser.stdio[3].write(JSON.stringify({ id, sessionId, method, params }) + '\0');
    const [message] = await response;
    if (message.error) throw new Error(method + ' failed. ' + message.error.message);
    return message.result;
  };
  const evaluate = async expression => {
    const { result, exceptionDetails } = await call('Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const load = async () => {
    const [, navigation] = await Promise.all([receive('Page.loadEventFired'), call('Page.navigate', { url })]);
    if (navigation.errorText) throw new Error(navigation.errorText);
  };
  try {
    const { targetId } = await call('Target.createTarget', { url: 'about:blank' });
    ({ sessionId } = await call('Target.attachToTarget', { targetId, flatten: true }));
    await call('Page.enable');
    await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await run({ call, evaluate, load });
  } finally {
    browser.stdio[3].end(JSON.stringify({ id: ++id, method: 'Browser.close' }) + '\0');
    await Promise.race([exited, delay(2_000, undefined, { ref: false })]);
    browser.kill();
    const directory = await realpath(profile);
    assert.equal(path.dirname(directory), await realpath(tmpdir()));
    assert.ok(path.basename(directory).startsWith('khmer-test-'));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
