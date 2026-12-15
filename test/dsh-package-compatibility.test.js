import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { evaluatePluginCompatibility, getDshRuntimeVersion } from '@deepseek-ai/dsh-app-boot'

import { Config } from '../lib/index.js'

test('passes the installed DSH 0.3.0-rc.2 compatibility gate without an exemption', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url)))
  assert.equal(getDshRuntimeVersion(), '0.3.0-rc.2')
  assert.equal(evaluatePluginCompatibility(manifest), undefined)
  assert.equal(evaluatePluginCompatibility(manifest, {}, '0.2.1-rc.2').exempted, false)
})

test('provides custom instructions as DSH live configuration', async () => {
  const result = await Config['~standard'].validate({ customInstructions: '使用中文' })
  assert.equal(result.value.customInstructions.get(), '使用中文')
  const defaults = await Config['~standard'].validate({})
  assert.equal(defaults.value.customInstructions.get(), '')
})
