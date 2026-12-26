import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { once } from 'node:events';

const root = resolve(import.meta.dirname, '..');
const sandbox = mkdtempSync(join(tmpdir(), 'pstack-smoke-'));
const market = 'heituz-pstack';
const env = { ...process.env, HOME: sandbox, CODEX_HOME: join(sandbox, '.codex') };
delete env.OPENAI_API_KEY;
delete env.CODEX_API_KEY;
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const cli = (...args) => JSON.parse(execFileSync('codex', ['plugin', ...args, '--json'], {
  cwd: sandbox, env, timeout: 60000, encoding: 'utf8'
}));

function checkProfiles(pluginRoot) {
  const setup = join(pluginRoot, 'skills/setup-pstack/scripts/manage-agents.mjs');
  const run = action => JSON.parse(execFileSync(process.execPath, [
    setup, action, '--scope', 'user', '--user-home', sandbox, '--project-root', join(sandbox, 'market')
  ], { cwd: sandbox, env, timeout: 30000, encoding: 'utf8' }));
  const names = ['pstack-comment-sicko', 'pstack-poteto-agent'];
  const receipt = join(env.CODEX_HOME, 'pstack-codex-agent-receipt.json');
  const installed = run('install');
  assert.equal(installed.status, 'installed');
  assert.equal(installed.scope, 'user');
  assert.deepEqual(json(receipt).files, installed.files);
  assert.equal(installed.files.length, names.length);
  for (const file of installed.files) assert.equal(file.model_policy.status, 'inherited');
  const { records, duplicates } = run('scan');
  assert.deepEqual(duplicates, []);
  assert.deepEqual(records.map(r => r.name).sort(), names);
  for (const record of records) {
    assert.equal(record.scope, 'user');
    assert.equal(record.file, join(env.CODEX_HOME, 'agents', record.name + '.toml'));
  }
  assert.equal(run('uninstall').status, 'uninstalled');
  assert.equal(existsSync(receipt), false);
  assert.deepEqual(run('scan').records, []);
  console.log('Isolated profile setup, TOML scan and removal passed:', names.join(', '));
}

// Start a fresh local registry scan. No login, thread, model request or prompt.
async function registry() {
  const child = spawn('codex', ['app-server', '--stdio'], { cwd: sandbox, env, stdio: ['pipe', 'pipe', 'pipe'] });
  const exited = once(child, 'exit');
  const timer = setTimeout(() => child.kill('SIGKILL'), 30000);
  let log = '';
  child.stderr.on('data', data => { log = (log + data).slice(-2000); });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  function send(method, params, id) {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params, id }) + '\n');
  }
  async function call(id, method, params) {
    send(method, params, id);
    for (;;) {
      const { done, value } = await lines.next();
      if (done) throw new Error('Codex closed during ' + method + ': ' + log);
      const response = JSON.parse(value);
      if (response.id !== id) continue;
      if (response.error) throw new Error(JSON.stringify(response.error));
      return response.result;
    }
  }
  try {
    await call(1, 'initialize', { clientInfo: { name: 'pstack_smoke', version: '1.0.0' }, capabilities: { experimentalApi: true } });
    send('initialized', {});
    const skills = await call(2, 'skills/list', { cwds: [sandbox], forceReload: true });
    const hooks = await call(3, 'hooks/list', { cwds: [sandbox] });
    return { skills: skills.data[0], hooks: hooks.data[0] };
  } finally {
    child.stdin.end();
    child.kill();
    await exited;
    clearTimeout(timer);
  }
}

try {
  mkdirSync(env.CODEX_HOME);
  const source = join(sandbox, 'market');
  for (const path of ['.agents/plugins', 'plugins']) {
    cpSync(join(root, path), join(source, path), { recursive: true,
      filter: file => !['node_modules', '.DS_Store'].includes(basename(file)) });
  }
  cli('marketplace', 'add', process.argv[2] ?? source);
  const ids = ['pstack-codex', 'pstack-extras'];
  for (const name of ids) cli('add', name + '@' + market);
  const { installed } = cli('list', '-m', market);
  assert.equal(installed.length, 2);
  const { skills, hooks } = await registry();
  assert.deepEqual(skills.errors.filter(e => e.path.includes(market)), []);
  assert.deepEqual(hooks.errors.filter(e => e.path.includes(market)), []);
  for (const name of ids) {
    const pluginId = name + '@' + market;
    const pkg = join(root, 'plugins', name);
    const version = json(join(pkg, '.codex-plugin/plugin.json')).version;
    assert(installed.some(item => item.pluginId === pluginId && item.enabled && item.version === version));
    const found = skills.skills.filter(skill => skill.pluginId === pluginId && skill.enabled);
    const expected = readdirSync(join(pkg, 'skills')).filter(s => !s.startsWith('.')).sort();
    assert.deepEqual(found.map(s => s.name.split(':').at(-1)).sort(), expected);
    assert(found.every(s => s.interface?.displayName && s.interface.defaultPrompt));
    const installedRoot = join(env.CODEX_HOME, 'plugins/cache', market, name, version);
    const expectedRoot = join(source, 'plugins', name);
    const files = readdirSync(expectedRoot, { recursive: true, withFileTypes: true }).filter(file => file.isFile());
    for (const file of files) {
      const path = join(file.parentPath, file.name);
      assert(readFileSync(path).equals(readFileSync(join(installedRoot, path.slice(expectedRoot.length + 1)))), path);
    }
    console.log(pluginId, version, found.length, 'enabled skills,', files.length, 'files verified');
  }
  const registered = hooks.hooks.filter(h => h.pluginId === 'pstack-codex@' + market);
  assert.deepEqual(registered.map(h => h.eventName).sort(), ['sessionEnd', 'sessionStart', 'subagentStart', 'userPromptSubmit']);
  console.log('Registered hooks:', registered.map(h => h.eventName + '=' + h.trustStatus).join(' '));
  const pluginRoot = join(env.CODEX_HOME, 'plugins/cache', market, ids[0], installed.find(i => i.name === ids[0]).version);
  checkProfiles(pluginRoot);
  const handler = join(pluginRoot, 'hooks/scripts/poteto-mode-state.mjs');
  const submit = prompt => execFileSync(process.execPath, [handler], {
    env: { ...env, PLUGIN_ROOT: pluginRoot, PLUGIN_DATA: join(sandbox, 'fixture') },
    input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'fixture', cwd: sandbox, prompt }),
    encoding: 'utf8'
  });
  assert.equal(submit('continue'), '');
  assert.match(submit('$pstack-codex:poteto-mode test'), /sticky receipt/);
  assert.match(submit('continue'), /active for this session/);
  assert.equal(submit('disable $poteto-mode'), '');
  assert.equal(submit('continue'), '');
  assert.equal(submit('Explain $pp'), '');
  assert.match(submit('$pp'), /Poteto sticky receipt.*Persistent Poteto.*run\.mjs.*status/);
  const checkpoint = (...args) => JSON.parse(execFileSync(process.execPath, [
    join(pluginRoot, 'skills/pp/scripts/run.mjs'), '--data', join(sandbox, 'fixture'), ...args,
  ], { env: { ...env, CODEX_THREAD_ID: 'fixture', CODEX_SESSION_ID: 'fixture' },
    cwd: sandbox, encoding: 'utf8' }));
  assert.equal(checkpoint('status').state, 'empty');
  checkpoint('start', 'Verify cache', 'Executable works');
  checkpoint('verify', '1', 'node version', '--', process.execPath, '--version');
  checkpoint('review', 'self', 'pass', 'local fixture inspected, no live agents in CI');
  assert.equal(checkpoint('finish').state, 'done');
  assert.match(submit('continue'), /Apply both \$pp and \$poteto-mode/);
  assert.match(submit('disable $pp'), /hook cleared Persistent Poteto/);
  assert.equal(submit('continue'), '');
  const pp = join(pluginRoot, 'skills/pp/SKILL.md');
  assert.match(submit('[$pstack-codex:pp](' + pp + ') check this'), /Poteto sticky receipt.*Persistent Poteto/);
  assert.equal(checkpoint('status').state, 'done');
  assert.match(submit('disable $poteto-mode'), /hook cleared Persistent Poteto/);
  assert.equal(submit('continue'), '');
  console.log('Installed handler passed isolated fixture events. No hook trust was changed.');
  for (const name of ids) cli('remove', name + '@' + market);
  assert.equal(cli('list', '-m', market).installed.length, 0);
  cli('marketplace', 'remove', market);
  console.log('Isolated installation and removal passed.');
} finally {
  rmSync(sandbox, { recursive: true, force: true });
}
