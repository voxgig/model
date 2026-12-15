
import { test, describe } from 'node:test'
import assert from 'node:assert'

import Fs from 'node:fs'
import Path from 'node:path'
import { spawnSync } from 'node:child_process'


import Pino from 'pino'

import { Model } from '../dist/model'


describe('model', () => {

  test('happy', () => { })


  // Node prints a runtime deprecation once per process, so each construction
  // runs in a fresh one. Node 24 is the first to deprecate fs.F_OK at runtime.
  test('constructing a Model on the real fs raises no deprecation', () => {
    const base = Path.join(__dirname, '..', 'test', '_gen', 'deprecation')
    Fs.mkdirSync(base, { recursive: true })

    const spec = { path: Path.join(base, 'model.aontu'), base, debug: 'silent', config: false }
    const run = spawnSync(process.execPath, [
      '--throw-deprecation', '-e',
      'const { Model } = require(' + JSON.stringify(require.resolve('../dist/model')) + ')\n' +
      'new Model(' + JSON.stringify(spec) + ')',
    ])

    assert.equal(run.status, 0, String(run.stderr))
  })


  const ACCESS_MODES = ['F_OK', 'R_OK', 'W_OK', 'X_OK'] as const

  function accessModeModel(fs?: any) {
    const base = Path.join(__dirname, '..', 'test', '_gen', 'access-modes')
    Fs.mkdirSync(base, { recursive: true })
    return new Model({ path: Path.join(base, 'model.aontu'), base, debug: 'silent', config: false, fs })
  }


  test('the fs a Model hands its build keeps the access modes', () => {
    const buildFs: any = accessModeModel().build.fs
    for (const mode of ACCESS_MODES) {
      assert.equal(buildFs[mode], Fs.constants[mode], mode)
    }
  })


  // The shape a Node fs has once the access modes are deprecated at runtime,
  // built by hand so every Node version runs it.
  test('an fs whose access modes are hidden getters gets them from its constants', () => {
    const hidden: any = { ...Fs }
    for (const mode of ACCESS_MODES) {
      delete hidden[mode]
      Object.defineProperty(hidden, mode, {
        enumerable: false,
        get: () => { throw new Error(mode + ' getter read') },
      })
    }

    const buildFs: any = accessModeModel(hidden).build.fs
    for (const mode of ACCESS_MODES) {
      assert.equal(buildFs[mode], Fs.constants[mode], mode)
    }
  })


  // Without a base, the model reads and writes beside its root file, as the
  // command line does, and the config's actions run.
  test('the base defaults to the directory of the path', async () => {
    const dir = Path.join(__dirname, '..', 'test', '_gen', 'default-base')
    Fs.rmSync(dir, { recursive: true, force: true })
    Fs.mkdirSync(Path.join(dir, 'model', '.model-config'), { recursive: true })
    Fs.mkdirSync(Path.join(dir, 'build'), { recursive: true })
    Fs.writeFileSync(Path.join(dir, 'model', 'model.aontu'), 'a: 1\n')
    Fs.writeFileSync(Path.join(dir, 'model', '.model-config', 'model-config.aontu'),
      "sys: model: action: { hello: load: 'build/hello' }\n")
    Fs.writeFileSync(Path.join(dir, 'build', 'hello.js'),
      "const Path = require('node:path')\n" +
      'module.exports = async (model, build) => {\n' +
      "  build.fs.writeFileSync(Path.resolve(build.path, '..', '..', 'hello.txt'), 'hi')\n" +
      '  return { ok: true }\n' +
      '}\n')

    const stray = Path.join(process.cwd(), 'undefined')
    const strayBefore = Fs.existsSync(stray)

    const model = new Model({ path: Path.join(dir, 'model', 'model.aontu'), debug: 'silent' })
    const br = await model.run()

    assert.ok(br.ok)
    assert.equal(Fs.readFileSync(Path.join(dir, 'hello.txt'), 'utf8'), 'hi')
    assert.ok(Fs.existsSync(Path.join(dir, 'model', 'model.json')))
    assert.ok(Fs.existsSync(Path.join(dir, 'model', '.model-config', 'model-config.json')))
    assert.equal(Fs.existsSync(stray), strayBefore)
  })


  // A logger passed as the log option receives the model's output.
  test('the log option is the logger the model writes to', async () => {
    const base = Path.join(__dirname, '..', 'test', '_gen', 'log-option')
    Fs.rmSync(base, { recursive: true, force: true })
    Fs.mkdirSync(base, { recursive: true })
    Fs.writeFileSync(Path.join(base, 'model.aontu'), 'a: 1\n')

    const lines: any[] = []
    const log = Pino({ level: 'info' }, { write: (line: string) => lines.push(JSON.parse(line)) })

    const model = new Model({ path: Path.join(base, 'model.aontu'), base, config: false, log: log as any })
    const br = await model.run()

    assert.ok(br.ok)
    assert.ok(lines.some(line => 'model' === line.cmp && 'model-init' === line.point))
    assert.ok(lines.some(line => 'write-model' === line.point))
  })
})
