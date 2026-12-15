/* Copyright © 2021-2025 Voxgig Ltd, MIT License. */

import Fs from 'node:fs'
import { mkdir, writeFile, readFile, appendFile, rm } from 'node:fs/promises'
import { test, describe } from 'node:test'
import assert from 'node:assert'

import { Model } from '../dist/model'
import { Watch } from '../dist/watch'

import { prettyPino } from '@voxgig/util'


const GEN = __dirname + '/../test/_gen'

function silentLog() {
  return prettyPino('test', { debug: 'silent' })
}


async function waitFor(fn: () => Promise<boolean>, ms = 6000): Promise<boolean> {
  const start = Date.now()
  while (Date.now() - start < ms) {
    if (await fn()) {
      return true
    }
    await new Promise(r => setTimeout(r, 50))
  }
  return false
}


async function readVal(file: string): Promise<number | undefined> {
  try {
    return JSON.parse(await readFile(file, 'utf8')).val
  }
  catch {
    return undefined
  }
}


async function read(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, 'utf8')
  }
  catch {
    return undefined
  }
}


describe('watch', () => {

  // Start watching, then change a dependency file and confirm the model is
  // rebuilt. Exercises the watch interval, change handling, drain queue,
  // dependency tracking, and clean shutdown of both watchers.
  test('rebuilds-on-change', async () => {
    const base = GEN + '/wat01/model'
    await rm(GEN + '/wat01', { recursive: true, force: true })
    await mkdir(base + '/.model-config', { recursive: true })

    await writeFile(base + '/model.aontu', 'top: 1\nval: @"./zed.aontu"\n')
    await writeFile(base + '/zed.aontu', '2')
    await writeFile(base + '/.model-config/model-config.aontu',
      'sys: model: action: {}\n')

    const out = base + '/model.json'
    const model = new Model({ path: base + '/model.aontu', base })

    try {
      await model.start()

      assert.ok(
        await waitFor(async () => (await readVal(out)) === 2),
        'initial build should produce val:2')

      // Let the dependency watchers attach before mutating zed.aontu.
      await new Promise(r => setTimeout(r, 250))
      await writeFile(base + '/zed.aontu', '7')

      assert.ok(
        await waitFor(async () => (await readVal(out)) === 7),
        'changing the dependency should rebuild to val:7')
    }
    finally {
      await model.stop()
    }
  })


  // A stopped model starts again: the restart builds what changed while it
  // was stopped, and keeps watching the same dependencies.
  test('restarts-after-stop', async () => {
    const base = GEN + '/wat05/model'
    await rm(GEN + '/wat05', { recursive: true, force: true })
    await mkdir(base + '/.model-config', { recursive: true })

    await writeFile(base + '/model.aontu', 'top: 1\nval: @"./zed.aontu"\n')
    await writeFile(base + '/zed.aontu', '2')
    await writeFile(base + '/.model-config/model-config.aontu',
      'sys: model: action: {}\n')

    const out = base + '/model.json'
    const model = new Model({ path: base + '/model.aontu', base, debug: 'silent' })

    try {
      await model.start()
      assert.ok(
        await waitFor(async () => (await readVal(out)) === 2),
        'initial build should produce val:2')
      await new Promise(r => setTimeout(r, 250))
      await model.stop()

      await writeFile(base + '/zed.aontu', '5')
      await model.start()
      assert.ok(
        await waitFor(async () => (await readVal(out)) === 5),
        'the restart should build the change made while stopped')

      await new Promise(r => setTimeout(r, 250))
      await writeFile(base + '/zed.aontu', '7')
      assert.ok(
        await waitFor(async () => (await readVal(out)) === 7),
        'the restarted watcher should rebuild on a dependency change')
    }
    finally {
      await model.stop()
    }
  })


  // A change to a config file should rebuild the config and re-trigger the
  // model build. The `mark` action bumps a counter on every model build, so
  // a change in its output proves the config change drove a rebuild.
  test('config-change-triggers-rebuild', async () => {
    const dir = GEN + '/wat02'
    const base = dir + '/model'
    await rm(dir, { recursive: true, force: true })
    await mkdir(base + '/.model-config', { recursive: true })
    await mkdir(dir + '/build', { recursive: true })

    await writeFile(base + '/model.aontu', 'top: 1\n')
    await writeFile(base + '/.model-config/model-config.aontu',
      "sys: model: action: { mark: load: 'build/mark' }\n")
    await writeFile(dir + '/build/mark.js',
      "const Path = require('node:path')\n" +
      'let n = 0\n' +
      'module.exports = async function mark(model, build) {\n' +
      "  n++\n" +
      "  const root = Path.resolve(build.path, '..', '..')\n" +
      "  build.fs.writeFileSync(Path.resolve(root, 'mark.txt'), String(n))\n" +
      '  return { ok: true }\n' +
      '}\n')

    const mark = dir + '/mark.txt'
    const model = new Model({ path: base + '/model.aontu', base })

    try {
      await model.start()

      assert.ok(
        await waitFor(async () => null != await read(mark)),
        'initial build should run the mark action')
      const first = await read(mark)

      // Let the config watcher attach, then edit a config file.
      await new Promise(r => setTimeout(r, 250))
      await appendFile(base + '/.model-config/model-config.aontu',
        '\n# touch to trigger a config rebuild\n')

      assert.ok(
        await waitFor(async () => {
          const cur = await read(mark)
          return null != cur && cur !== first
        }),
        'config change should re-run the model build (mark should advance)')
    }
    finally {
      await model.stop()
    }
  })


  // A failed rebuild while watching is reported, and the watcher recovers when
  // the model is fixed.
  test('recovers-from-error-while-watching', async () => {
    const base = GEN + '/wat03/model'
    await rm(GEN + '/wat03', { recursive: true, force: true })
    await mkdir(base + '/.model-config', { recursive: true })
    await writeFile(base + '/model.aontu', 'val: 1\n')
    await writeFile(base + '/.model-config/model-config.aontu',
      'sys: model: action: {}\n')

    const out = base + '/model.json'
    const model = new Model({ path: base + '/model.aontu', base, debug: 'silent' })

    try {
      await model.start()
      assert.ok(
        await waitFor(async () => (await readVal(out)) === 1),
        'initial build should produce val:1')

      // Break the model: conflicting scalar values do not unify.
      await new Promise(r => setTimeout(r, 200))
      await writeFile(base + '/model.aontu', 'val: 1\nval: 2\n')
      await new Promise(r => setTimeout(r, 400))

      await writeFile(base + '/model.aontu', 'val: 9\n')
      assert.ok(
        await waitFor(async () => (await readVal(out)) === 9),
        'watcher should recover to val:9 after the model is fixed')
    }
    finally {
      await model.stop()
    }
  })


  // The idle option sets the quiet period the watcher waits for after a
  // change, for the model and for the config.
  test('idle-option-delays-rebuild', async () => {
    const base = GEN + '/wat06/model'
    await rm(GEN + '/wat06', { recursive: true, force: true })
    await mkdir(base + '/.model-config', { recursive: true })
    await writeFile(base + '/model.aontu', 'val: 1\n')
    await writeFile(base + '/.model-config/model-config.aontu',
      'sys: model: action: {}\n')

    const out = base + '/model.json'
    const model = new Model({
      path: base + '/model.aontu', base, idle: 1500, debug: 'silent',
    })
    assert.strictEqual(model.watch.idle, 1500)
    assert.strictEqual(model.config?.watch.idle, 1500)

    try {
      await model.start()
      assert.ok(
        await waitFor(async () => (await readVal(out)) === 1),
        'initial build should produce val:1')
      await new Promise(r => setTimeout(r, 250))

      await writeFile(base + '/model.aontu', 'val: 2\n')
      await new Promise(r => setTimeout(r, 700))
      assert.strictEqual(await readVal(out), 1,
        'no rebuild before the idle period has passed')

      assert.ok(
        await waitFor(async () => (await readVal(out)) === 2),
        'rebuild once the idle period has passed')
    }
    finally {
      await model.stop()
    }
  })


  // start() resolves with the initial build's result once the watchers are
  // listening, so a change written straight away is seen.
  test('start-resolves-when-listening', async () => {
    const base = GEN + '/wat07/model'
    await rm(GEN + '/wat07', { recursive: true, force: true })
    await mkdir(base + '/.model-config', { recursive: true })
    await writeFile(base + '/model.aontu', 'val: @"./zed.aontu"\n')
    await writeFile(base + '/zed.aontu', '1')
    await writeFile(base + '/.model-config/model-config.aontu',
      'sys: model: action: {}\n')

    const out = base + '/model.json'
    const model = new Model({ path: base + '/model.aontu', base, debug: 'silent' })

    try {
      const br = await model.start()
      assert.ok(br?.ok)
      assert.strictEqual(await readVal(out), 1)

      await writeFile(base + '/zed.aontu', '2')
      assert.ok(
        await waitFor(async () => (await readVal(out)) === 2),
        'a change written as start() resolves should rebuild')
    }
    finally {
      await model.stop()
    }
  })


  // A model that fails its first build is still watched, so fixing it
  // rebuilds.
  test('failed-first-build-is-watched', async () => {
    const base = GEN + '/wat10/model'
    await rm(GEN + '/wat10', { recursive: true, force: true })
    await mkdir(base, { recursive: true })
    await writeFile(base + '/model.aontu', 'val: 1\nval: 2\n')

    const out = base + '/model.json'
    const model = new Model({ path: base + '/model.aontu', base, config: false, debug: 'silent' })

    try {
      const br = await model.start()
      assert.strictEqual(br?.ok, false)
      await writeFile(base + '/model.aontu', 'val: 4\n')
      assert.ok(
        await waitFor(async () => (await readVal(out)) === 4),
        'fixing the model should rebuild')
    }
    finally {
      await model.stop()
    }
  })


  // A file the model starts to import during a watch is watched from then on.
  test('new-import-is-watched', async () => {
    const base = GEN + '/wat09/model'
    await rm(GEN + '/wat09', { recursive: true, force: true })
    await mkdir(base, { recursive: true })
    await writeFile(base + '/model.aontu', 'val: 1\n')
    await writeFile(base + '/zed.aontu', '2')

    const out = base + '/model.json'
    const model = new Model({ path: base + '/model.aontu', base, config: false, debug: 'silent' })

    try {
      await model.start()
      await writeFile(base + '/model.aontu', 'val: @"./zed.aontu"\n')
      assert.ok(await waitFor(async () => (await readVal(out)) === 2))

      await new Promise(r => setTimeout(r, 250))
      await writeFile(base + '/zed.aontu', '3')
      assert.ok(
        await waitFor(async () => (await readVal(out)) === 3),
        'a change to the newly imported file should rebuild')
    }
    finally {
      await model.stop()
    }
  })


  // In watch mode the action files are watched too, and an edited action is
  // loaded again rather than taken from the require cache.
  test('edited-action-is-reloaded', async () => {
    const dir = GEN + '/wat08'
    const base = dir + '/model'
    await rm(dir, { recursive: true, force: true })
    await mkdir(base + '/.model-config', { recursive: true })
    await mkdir(dir + '/build', { recursive: true })
    await writeFile(base + '/model.aontu', 'val: 1\n')
    await writeFile(base + '/.model-config/model-config.aontu',
      "sys: model: action: { gen: load: 'build/gen' }\n")

    const gen = (text: string) =>
      "const Path = require('node:path')\n" +
      'module.exports = async function gen(model, build) {\n' +
      "  build.fs.writeFileSync(Path.resolve(build.path, '..', '..', 'gen.txt'), " +
      JSON.stringify(text) + ')\n' +
      '  return { ok: true }\n' +
      '}\n'
    await writeFile(dir + '/build/gen.js', gen('v1'))

    const model = new Model({ path: base + '/model.aontu', base, debug: 'silent' })

    try {
      await model.start()
      assert.strictEqual(await read(dir + '/gen.txt'), 'v1')

      await writeFile(dir + '/build/gen.js', gen('v2'))
      assert.ok(
        await waitFor(async () => 'v2' === await read(dir + '/gen.txt')),
        'editing the action should rebuild with the edited action')
    }
    finally {
      await model.stop()
    }

    await writeFile(dir + '/build/gen.js', gen('v3'))
    const br = await new Model({ path: base + '/model.aontu', base, debug: 'silent' }).run()
    assert.ok(br.ok)
    assert.strictEqual(await read(dir + '/gen.txt'), 'v3')
  })


  // With config disabled, start() watches the model directly (no config
  // watcher): the initial build runs and produces output, and stop() releases
  // the watcher cleanly.
  test('start-without-config', async () => {
    const base = GEN + '/wat04/model'
    await rm(GEN + '/wat04', { recursive: true, force: true })
    await mkdir(base, { recursive: true })
    await writeFile(base + '/model.aontu', 'val: 5\n')

    const out = base + '/model.json'
    const model = new Model({
      path: base + '/model.aontu', base, config: false, debug: 'silent',
    })

    try {
      await model.start()
      assert.ok(
        await waitFor(async () => (await readVal(out)) === 5),
        'initial build should produce val:5 with config disabled')
      assert.strictEqual(Fs.existsSync(base + '/.model-config'), false,
        'config disabled: no .model-config should be created')
    }
    finally {
      await model.stop()
    }
  })

})


// Unit coverage for Watch internals that the Model-level tests don't reach:
// the add/remove event modes and the dependency-description helper.
describe('watch-internals', () => {

  // The watcher only registers chokidar handlers for the enabled modes. With
  // add and rem enabled, ensureFSW wires up 'add' and 'unlink' as well as the
  // default 'change'. The watcher must still close cleanly.
  test('add-and-rem-modes-register', async () => {
    const dir = GEN + '/wat-modes'
    await rm(dir, { recursive: true, force: true })
    await mkdir(dir, { recursive: true })

    const w: any = new Watch({
      name: 'modes', path: dir + '/m.aontu', base: dir, fs: Fs,
      watch: { mod: true, add: true, rem: true },
    } as any, silentLog())

    try {
      const fsw = w.ensureFSW()
      assert.ok(fsw, 'ensureFSW should create a watcher')
      assert.strictEqual(w.ensureFSW(), fsw)
    }
    finally {
      await w.stop()
    }
  })


  // A closed chokidar watcher cannot take new paths. While stopped, add()
  // holds the path without reopening anything; start() watches it with a new
  // watcher. The long idle keeps the interval from running a build.
  test('add-while-stopped-waits-for-restart', async () => {
    const dir = GEN + '/wat-restart'
    await rm(dir, { recursive: true, force: true })
    await mkdir(dir, { recursive: true })
    await writeFile(dir + '/a.aontu', 'a: 1\n')
    await writeFile(dir + '/b.aontu', 'b: 1\n')

    const w: any = new Watch({
      name: 'restart', path: dir + '/a.aontu', base: dir, fs: Fs, idle: 60000,
    } as any, silentLog())

    try {
      await w.add(dir + '/a.aontu')
      const first = w.fsw
      w.start(false)
      await w.stop()
      assert.strictEqual(w.fsw, undefined, 'stop should release the watcher')

      await w.add(dir + '/b.aontu')
      assert.strictEqual(w.fsw, undefined, 'add while stopped should not reopen')

      w.start(false)
      assert.ok(w.fsw && first !== w.fsw && !w.fsw.closed,
        'start after stop should create a new open watcher')

      await new Promise(r => setTimeout(r, 250))
      await writeFile(dir + '/b.aontu', 'b: 2\n')
      assert.ok(
        await waitFor(async () => w.lastChange.path.endsWith('b.aontu')),
        'the new watcher should watch the path added while stopped')
    }
    finally {
      await w.stop()
    }
  })


  // A stop during the initial build ends start() without a watcher, and a
  // stop while chokidar is still scanning still lets start() settle.
  test('stop-during-start-settles', async () => {
    const dir = GEN + '/wat-stopstart'
    await rm(dir, { recursive: true, force: true })
    await mkdir(dir, { recursive: true })
    await writeFile(dir + '/a.aontu', 'a: 1\n')

    const spec = { name: 'ss', path: dir + '/a.aontu', base: dir, fs: Fs, res: [] }

    const w1: any = new Watch(spec as any, silentLog())
    const started = w1.start()
    await w1.stop()
    assert.ok((await started).ok)
    assert.strictEqual(w1.fsw, undefined)

    const w2: any = new Watch(spec as any, silentLog())
    await w2.add(dir + '/a.aontu')
    const listening = w2.start(false)
    await w2.stop()
    assert.strictEqual(await listening, undefined)
  })


  // descDeps renders nothing for missing/empty deps and a readable tree for
  // populated deps.
  test('descDeps-edge-cases', () => {
    const w: any = new Watch({ name: 'd', path: '/x', base: '/', fs: Fs } as any, silentLog())

    assert.strictEqual(w.descDeps(null), '')
    assert.strictEqual(w.descDeps({}), '')

    const desc = w.descDeps({ '/a.aontu': { '/b.aontu': { tar: '/b.aontu' } } })
    assert.match(desc, /\/a\.aontu/)
    assert.match(desc, /\/b\.aontu/)
  })

})
