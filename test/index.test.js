import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { LlmAdapter, LlmRuntime } from '@deepseek-ai/dsh-llm'

import { apply, Config } from '../lib/index.js'

function createRequest(body) {
  const req = Readable.from([Buffer.from(JSON.stringify(body))])
  req.method = 'POST'
  req.headers = { host: 'localhost' }
  req.socket = { remoteAddress: '127.0.0.1' }
  return req
}

function createResponse() {
  let resolve
  const completed = new Promise((done) => {
    resolve = done
  })
  return {
    status: null,
    body: '',
    completed,
    writeHead(status) {
      this.status = status
    },
    end(body = '') {
      this.body = body
      resolve()
    },
  }
}

test('sends a one-shot user input with reasoning disabled to DeepSeek', async () => {
  let handler
  let options
  class TestAdapter extends LlmAdapter {
    async resolveModel(provider, model) {
      return {
        provider, id: model, name: model,
        reasoning: { efforts: [{ id: 'off', name: 'Off' }] },
      }
    }

    async *stream(received) {
      options = received
      yield { type: 'text-delta', text: '优化结果' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
  const llm = new LlmRuntime(new Context())
  llm.registerAdapter(['deepseek-official'], new TestAdapter())
  const ctx = {
    llm,
    effect(register) {
      register()
    },
    webServer: {
      register(route) {
        if (route.path === '/api/prompt-optimize') handler = route.handler
      },
    },
  }

  apply(ctx, {
    provider: 'deepseek-official',
    model: 'deepseek-v4-flash',
    maxInputChars: 24_000,
    maxOutputTokens: 1024,
    temperature: 0.3,
  })

  const res = createResponse()
  await handler(createRequest({ text: '写一个登录页' }), res)
  await res.completed

  assert.equal(res.status, 200, res.body)
  assert.equal(JSON.parse(res.body).text, '优化结果')
  assert.equal(options.reasoningEffort, 'off')
  assert.deepEqual(options.messages, [{
    role: 'user',
    content: [{ type: 'text', text: '请优化以下提示词：\n\n写一个登录页' }],
  }])
})

test('defaults prompt rewrites to a compact output budget', async () => {
  const result = await Config['~standard'].validate({})

  assert.equal(result.value.maxOutputTokens, 1024)
})

test('persists custom instructions through DSH settings and updates the system prompt', async () => {
  const routes = new Map()
  let stored = { customInstructions: '' }
  let promptSection
  const config = {
    customInstructions: { get: () => stored.customInstructions },
  }
  let settingsChanged
  let promptChanges = 0
  const ctx = {
    fiber: { entry: { options: { id: 'custom-plugin-entry' } } },
    credentials: { resolve: async () => null },
    llm: { listProviders: () => [] },
    settings: {
      configure() { return () => {} },
      async update(ns, next) {
        assert.equal(ns, 'custom-plugin-entry')
        stored = next
        settingsChanged(ns)
      },
    },
    systemPrompt: {
      section(section) {
        promptSection = section
        return () => {}
      },
    },
    on(event, callback) {
      assert.equal(event, 'settings/document-updated')
      settingsChanged = callback
    },
    emit(event) {
      assert.equal(event, 'system-prompt/change')
      promptChanges += 1
    },
    effect(register) {
      register()
    },
    webServer: {
      register(route) {
        routes.set(route.path, route.handler)
        return () => {}
      },
    },
  }

  apply(ctx, config)

  const put = createRequest({ customInstructions: '优先使用中文。\r\n完成后运行测试。' })
  put.method = 'PUT'
  const putResponse = createResponse()
  await routes.get('/api/prompt-optimize/personalization')(put, putResponse)
  await putResponse.completed

  assert.equal(putResponse.status, 200)
  assert.equal(stored.customInstructions, '优先使用中文。\n完成后运行测试。')
  assert.equal(promptChanges, 1)
  assert.equal(promptSection.name, 'prompt-optimize:custom-instructions')
  assert.match(promptSection.text(), /# Custom Instructions/)
  assert.match(promptSection.text(), /优先使用中文。\n完成后运行测试。/)

  const get = createRequest({})
  get.method = 'GET'
  const getResponse = createResponse()
  await routes.get('/api/prompt-optimize/personalization')(get, getResponse)
  await getResponse.completed
  assert.deepEqual(JSON.parse(getResponse.body), stored)

  const clear = createRequest({ customInstructions: '' })
  clear.method = 'PUT'
  const clearResponse = createResponse()
  await routes.get('/api/prompt-optimize/personalization')(clear, clearResponse)
  assert.equal(clearResponse.status, 200)
  assert.equal(promptSection.text(), '')
})

test('returns balance and cost periods for the configured DeepSeek API key', async () => {
  const routes = new Map()
  const originalFetch = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options })
    if (String(url).includes('/user/balance')) {
      return new Response(
        JSON.stringify({
          is_available: true,
          balance_infos: [
            {
              currency: 'CNY',
              total_balance: '88.50',
              granted_balance: '8.50',
              topped_up_balance: '80.00',
            },
          ],
        }),
        { status: 200 },
      )
    }
    const requestUrl = new URL(String(url))
    const end = Number(requestUrl.searchParams.get('end'))
    return new Response(JSON.stringify({
      code: 0,
      msg: '',
      data: {
        biz_code: 0,
        biz_msg: '',
        biz_data: {
          start: Number(requestUrl.searchParams.get('start')),
          end,
          bucket: 86400,
          models: ['deepseek-v4-flash'],
          data: [{
            currency: 'CNY',
            series: [
              {
                api_key: {
                  tracking_id: 'matching-key',
                  name: '测试-harness',
                  sensitive_id: 'sk-12345****************abcd',
                  valid: true,
                },
                model: 'deepseek-v4-flash',
                buckets: [
                  { time: end - 86400, cost: '1.25' },
                  { time: end - 172800, cost: '2.50' },
                  { time: end - 259200, cost: '3.75' },
                ],
              },
              {
                api_key: {
                  tracking_id: 'other-key',
                  name: '其他',
                  sensitive_id: 'sk-other****************0000',
                  valid: true,
                },
                model: 'deepseek-v4-flash',
                buckets: [{ time: end - 86400, cost: '999' }],
              },
            ],
          }],
        },
      },
    }), { status: 200 })
  }

  try {
    const ctx = {
      credentials: {
        resolve: async (ref) => ({
          value: {
            DEEPSEEK_API_KEY: 'sk-1234567890abcd',
            DEEPSEEK_PLATFORM_TOKEN: 'platform-token',
          }[ref],
        }),
      },
      llm: { listProviders: () => [] },
      effect(register) {
        register()
      },
      webServer: {
        register(route) {
          routes.set(route.path, route.handler)
        },
      },
    }
    apply(ctx, {
      provider: 'deepseek-official',
      model: 'deepseek-v4-flash',
      maxInputChars: 24_000,
      maxOutputTokens: 1024,
      temperature: 0.3,
    })

    const req = createRequest({})
    req.method = 'GET'
    const res = createResponse()
    await routes.get('/api/prompt-optimize/deepseek-usage')(req, res)
    await res.completed

    const body = JSON.parse(res.body)
    assert.equal(res.status, 200)
    assert.equal(body.key, 'sk-••••••••abcd')
    assert.deepEqual(body.keyUsage, {
      currency: 'CNY',
      trackingId: 'matching-key',
      name: '测试-harness',
      today: 1.25,
      yesterday: 2.5,
      last7Days: 7.5,
    })
    assert.equal(calls.length, 2)
    assert.match(calls[1].url, /\/api\/v0\/usage\/by_api_key\/cost\?/)
    const usageUrl = new URL(calls[1].url)
    assert.equal(
      Number(usageUrl.searchParams.get('end')) -
        Number(usageUrl.searchParams.get('start')),
      7 * 86400,
    )
    assert.equal(usageUrl.searchParams.get('tz'), '28800')
    assert.equal(calls[0].options.headers.authorization, 'Bearer sk-1234567890abcd')
    assert.equal(calls[1].options.headers.authorization, 'Bearer platform-token')
    assert.equal('cookie' in calls[1].options.headers, false)
  } finally {
    globalThis.fetch = originalFetch
  }
})
