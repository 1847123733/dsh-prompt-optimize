import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

async function loadClient(options = {}) {
  let registration
  const components = new Map()
  const source = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8')
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useEffect() {},
    useState: (value) => [value, () => {}],
  }
  vm.runInNewContext(source, {
    console,
    URLSearchParams,
    fetch: options.fetch,
    document: { querySelector: () => ({}) },
    window: { __ModuleLoader__: { load(value) { registration = value } } },
  })
  const exports = registration.factory(() => react)
  exports.apply({
    effect: (register) => register(),
    sessions: {
      list: { getSnapshot: () => ({ byId: { session: { cwd: 'D:/workspace' } } }) },
    },
    inputTriggers: options.inputTriggers,
    slots: {
      inject: (_name, register) => register(),
      register(meta, component) {
        components.set(meta.id, { meta, component })
        return () => {}
      },
    },
  })
  return components
}

test('renders question anchors from the DSH 0.2 Chat snapshot hook', async () => {
  const components = await loadClient()
  const { component } = components.get('prompt-question-anchors')
  const chat = {
    order: ['user:1'],
    nodes: new Map([['user:1', {
      kind: 'user',
      data: { seq: 1, content: [{ type: 'text', text: '兼容新版 DSH' }] },
    }]]),
  }
  const tree = component({ useChat: (select) => select(chat) })
  assert.equal(tree.type, 'nav')
  assert.match(JSON.stringify(tree), /兼容新版 DSH/)
})

test('mounts file context in the DSH 0.2 composer dock', async () => {
  const components = await loadClient()
  assert.equal(components.get('prompt-file-context').meta.name, 'conversation.composer.dock')
})

test('supplies a renderable DSH 0.2 file candidate icon', async () => {
  let source
  await loadClient({
    inputTriggers: { registerSource(value) { source = value } },
    fetch: async () => ({
      ok: true,
      json: async () => ({ files: [{ name: 'index.js', path: 'lib/index.js' }] }),
    }),
  })
  const candidates = await source.candidates({ sessionId: 'session' }, { query: 'index' })
  assert.equal(candidates.length, 1)
  assert.equal(candidates[0].icon, 'file')
})
