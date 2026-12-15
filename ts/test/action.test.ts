/* Copyright © 2021-2026 Voxgig Ltd, MIT License. */

import Fs from 'node:fs'
import Path from 'node:path'
import { test, describe } from 'node:test'
import assert from 'node:assert'

import { Model } from '../dist/model'


const GEN = Path.join(__dirname, '..', 'test', '_gen')

const RUNS: string[] = ((globalThis as any).__actionRuns = [])


// A project with model/model.aontu, its config, and one module per action
// under build/. Each action records its name in RUNS.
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

})
