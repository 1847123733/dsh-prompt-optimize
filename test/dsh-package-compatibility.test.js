import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { evaluatePluginCompatibility } from '@deepseek-ai/dsh-app-boot'

import { Config } from '../lib/index.js'

test('passes the DSH 0.2.1-rc.2 plugin compatibility gate without an exemption', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url)))
  assert.equal(evaluatePluginCompatibility(manifest, {}, '0.2.1-rc.2'), undefined)
})

test('provides custom instructions as DSH 0.2 live configuration', async () => {
  const result = await Config['~standard'].validate({ customInstructions: '使用中文' })
  assert.equal(result.value.customInstructions.get(), '使用中文')
  const defaults = await Config['~standard'].validate({})
  assert.equal(defaults.value.customInstructions.get(), '')
})
