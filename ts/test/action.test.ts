/* Copyright © 2021-2026 Voxgig Ltd, MIT License. */

import Fs from 'node:fs'
import Path from 'node:path'
import { test, describe } from 'node:test'
import assert from 'node:assert'

import { Model } from '../dist/model'


const GEN = Path.join(__dirname, '..', 'test', '_gen')

const RUNS: string[] = ((globalThis as any).__actionRuns = [])


// A project with a model, its config, and one module per action under
// build/. Each action records its name in RUNS.
function project(name: string, config: string, actions: Record<string, string>,
  model = 'a: 1\n') {
  const dir = Path.join(GEN, 'action-' + name)
  Fs.rmSync(dir, { recursive: true, force: true })
  Fs.mkdirSync(Path.join(dir, 'model', '.model-config'), { recursive: true })
  Fs.mkdirSync(Path.join(dir, 'build'), { recursive: true })
  Fs.writeFileSync(Path.join(dir, 'model', 'model.aontu'), model)
  Fs.writeFileSync(Path.join(dir, 'model', '.model-config', 'model-config.aontu'), config)
  for (const [action, body] of Object.entries(actions)) {
    Fs.writeFileSync(Path.join(dir, 'build', action + '.js'),
      "const Path = require('node:path')\n" +
      'module.exports = async function (model, build, ctx) {\n' +
      '  globalThis.__actionRuns.push(' + JSON.stringify(action) + ')\n' +
      body + '\n' +
      '}\n')
  }
  return {
    dir,
    path: Path.join(dir, 'model', 'model.aontu'),
    json: Path.join(dir, 'model', 'model.json'),
  }
}


function declare(names: string[]) {
  return 'sys: model: action: {\n' +
    names.map(n => "  '" + n + "': load: 'build/" + n + "'\n").join('') + '}\n'
}


describe('action', () => {

  // aontu sorts map keys, so declaration order never reaches the producer.
  // Byte order is what Go's sort.Strings gives, and the package's base
  // config defaults order.action to '', which counts as no order.
  test('no-order-runs-in-name-order', async () => {
    const names = ['zeta', 'alpha', '10', '9']
    const p = project('name-order', declare(names) + "sys: model: order: action: *''\n",
      Object.fromEntries(names.map(n => [n, 'return { ok: true }'])))

    RUNS.length = 0
    const br = await new Model({ path: p.path, debug: 'silent' }).run()

    assert.ok(br.ok)
    assert.deepStrictEqual(RUNS, ['10', '9', 'alpha', 'zeta'])
  })


  test('order-action-sets-the-order', async () => {
    const names = ['zeta', 'alpha', 'mid']
    const p = project('given-order', declare(names) +
      "sys: model: order: action: 'zeta, alpha,mid'\n",
      Object.fromEntries(names.map(n => [n, 'return { ok: true }'])))

    RUNS.length = 0
    const br = await new Model({ path: p.path, debug: 'silent' }).run()

    assert.ok(br.ok)
    assert.deepStrictEqual(RUNS, ['zeta', 'alpha', 'mid'])
  })


  // A failed action names itself and its reason in errs, and stops the
  // actions after it.
  test('failed-action-is-recorded', async () => {
    const p = project('failed', declare(['first', 'gen', 'last']) +
      "sys: model: order: action: 'first,gen,last'\n", {
      first: 'return { ok: true }',
      gen: "return { ok: false, why: 'no definition', err: new Error('boom') }",
      last: 'return { ok: true }',
    })

    RUNS.length = 0
    const br = await new Model({ path: p.path, debug: 'silent' }).run()

    assert.strictEqual(br.ok, false)
    assert.deepStrictEqual(RUNS, ['first', 'gen'])
    assert.strictEqual(br.errs.length, 1)
    const err = br.errs[0]
    assert.strictEqual(err.message,
      'Model action "gen" returned ok: false: no definition: boom')
    assert.strictEqual(err.action, 'gen')
    assert.strictEqual(err.why, 'no definition')
    assert.strictEqual(err.cause.message, 'boom')
    const producers = br.producers || []
    assert.deepStrictEqual(producers[producers.length - 1].errs, [err])
  })


  test('failed-action-without-a-reason-is-recorded', async () => {
    const p = project('failed-bare', declare(['gen']), { gen: 'return { ok: false }' })
    const br = await new Model({ path: p.path, debug: 'silent' }).run()

    assert.strictEqual(br.ok, false)
    assert.deepStrictEqual(br.errs.map((e: any) => e.message),
      ['Model action "gen" returned ok: false'])
    assert.strictEqual(br.errs[0].why, undefined)
    assert.strictEqual(br.errs[0].cause, undefined)
  })


  test('failed-action-err-may-be-text', async () => {
    const p = project('failed-text', declare(['gen']),
      { gen: "return { ok: false, err: 'bad input', why: '' }" })
    const br = await new Model({ path: p.path, debug: 'silent' }).run()

    assert.deepStrictEqual(br.errs.map((e: any) => e.message),
      ['Model action "gen" returned ok: false: bad input'])
  })


  // aontu reports a model error as a NilVal with its text in msg; the text
  // is also its message, which serialization does not see.
  test('model-error-text-is-its-message', async () => {
    const p = project('model-error', declare([]), {}, 'a: 1\na: 2\n')
    const br = await new Model({ path: p.path, debug: 'silent' }).run()

    assert.strictEqual(br.ok, false)
    const err = br.errs[0]
    assert.strictEqual(typeof err.msg, 'string')
    assert.strictEqual(err.message, err.msg)
    assert.match(err.message, /scalar_value/)
    assert.ok(!Object.keys(err).includes('message'))
  })


  // The model file is written after the actions, so a failed action leaves
  // the previous model file in place, with or without a pre reload.
  test('failed-build-keeps-the-previous-model-file', async () => {
    const p = project('keep-model', declare(['pre', 'gen']), {
      pre: 'return { ok: true, reload: true }',
      gen: 'return { ok: 2 !== model.a, why: model.a === 2 ? "a is 2" : undefined }',
    })
    Fs.appendFileSync(Path.join(p.dir, 'build', 'pre.js'), "module.exports.step = 'pre'\n")

    let br = await new Model({ path: p.path, debug: 'silent' }).run()
    assert.ok(br.ok)
    const before = Fs.readFileSync(p.json, 'utf8')
    assert.strictEqual(JSON.parse(before).a, 1)

    Fs.writeFileSync(p.path, 'a: 2\n')
    br = await new Model({ path: p.path, debug: 'silent' }).run()
    assert.strictEqual(br.ok, false)
    assert.match(br.errs[0].message, /"gen" returned ok: false: a is 2/)
    assert.strictEqual(Fs.readFileSync(p.json, 'utf8'), before)

    Fs.writeFileSync(p.path, 'a: 3\n')
    br = await new Model({ path: p.path, debug: 'silent' }).run()
    assert.ok(br.ok)
    assert.strictEqual(JSON.parse(Fs.readFileSync(p.json, 'utf8')).a, 3)
  })



  // An action may change the model it is handed, and a later action sees
  // the change. The model file holds the model as resolved.
  test('model-file-holds-the-model-as-resolved', async () => {
    const p = project('as-resolved', declare(['mark', 'read']) +
      "sys: model: order: action: 'mark,read'\n", {
      mark: '  model.added = 1\n  delete model.a\n  model.b.c = 9\n  return { ok: true }',
      read: '  globalThis.__actionRuns.push(JSON.stringify(model))\n  return { ok: true }',
    }, 'a: 1\nb: c: 2\n')

    RUNS.length = 0
    const br = await new Model({ path: p.path, debug: 'silent' }).run()

    assert.ok(br.ok)
    assert.deepStrictEqual(RUNS, ['mark', 'read', '{"b":{"c":9},"added":1}'])
    assert.strictEqual(Fs.readFileSync(p.json, 'utf8'),
      '{\n  "a": 1,\n  "b": {\n    "c": 2\n  }\n}')
  })


  // The state actions share is not where the build keeps the model's text.
  test('build-state-cannot-replace-the-model-file', async () => {
    const p = project('state-snapshot', declare(['claim']), {
      claim: "  ctx.state.snapshot = 'not json'\n  return { ok: true }",
    })

    RUNS.length = 0
    const br = await new Model({ path: p.path, debug: 'silent' }).run()

    assert.ok(br.ok)
    assert.deepStrictEqual(RUNS, ['claim'])
    assert.strictEqual(Fs.readFileSync(p.json, 'utf8'), '{\n  "a": 1\n}')
  })


  // A dry run redirects build.fs to memory and nothing else: node:fs, held
  // by the action itself, still writes to disk.
  test('dryrun-redirects-build-fs-only', async () => {
    const writeFileSync = Fs.writeFileSync
    const p = project('dryrun-boundary', declare(['gen']), {
      gen: "const NodeFs = require('node:fs')\n" +
        "  const dir = Path.resolve(build.path, '..', '..')\n" +
        "  build.fs.writeFileSync(Path.join(dir, 'via-build-fs.txt'), 'x')\n" +
        "  NodeFs.writeFileSync(Path.join(dir, 'via-node-fs.txt'), 'x')\n" +
        "  globalThis.__actionRuns.push(build.dryrun)\n" +
        '  return { ok: true }',
    })

    RUNS.length = 0
    const br = await new Model({ path: p.path, debug: 'silent', dryrun: true }).run()

    assert.ok(br.ok)
    assert.deepStrictEqual(RUNS, ['gen', true])
    assert.strictEqual(Fs.existsSync(Path.join(p.dir, 'via-build-fs.txt')), false)
    assert.strictEqual(Fs.existsSync(Path.join(p.dir, 'via-node-fs.txt')), true)
    assert.strictEqual(Fs.existsSync(p.json), false)
    assert.strictEqual(Fs.writeFileSync, writeFileSync)
  })


  // idle belongs to the watcher; actions validate build.spec against a
  // closed shape that has no such key.
  test('build-spec-carries-no-idle', async () => {
    const p = project('spec-keys', declare(['gen']), {
      gen: "globalThis.__actionRuns.push('idle' in build.spec)\n  return { ok: true }",
    })

    RUNS.length = 0
    assert.ok((await new Model({ path: p.path, debug: 'silent' }).run()).ok)
    assert.ok((await new Model({ path: p.path, debug: 'silent', idle: 50 }).run()).ok)
    assert.deepStrictEqual(RUNS, ['gen', false, 'gen', false])
  })

})
