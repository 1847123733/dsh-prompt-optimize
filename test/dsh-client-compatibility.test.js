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
    sessions: options.sessions ?? {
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

test('renders question anchors from the DSH Chat snapshot hook', async () => {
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

test('mounts file context in the DSH composer dock', async () => {
  const components = await loadClient()
  assert.equal(components.get('prompt-file-context').meta.name, 'conversation.composer.dock')
})

test('supplies a renderable file candidate icon with only the session cwd', async () => {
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

test('round-trips DSH 0.3 file references using the active working directory', async () => {
  let source
  let liveDirectory
  const requests = []
  await loadClient({
    inputTriggers: { registerSource(value) { source = value } },
    sessions: {
      binding: () => ({
        session: { projections: { faceOf(key) {
          assert.equal(key, 'workingDirectory')
          return { getSnapshot: () => liveDirectory }
        } } },
      }),
      list: { getSnapshot: () => ({
        byId: { session: { cwd: 'D:/original' } },
        projectionsBySession: { session: { values: { workingDirectory: 'D:/current' } } },
      }) },
    },
    fetch: async (url, options) => {
      if (options.method === 'POST') {
        requests.push(JSON.parse(options.body))
        return { ok: true, json: async () => ({ content: 'selected lines' }) }
      }
      const params = new URL(url, 'http://localhost').searchParams
      requests.push([params.get('cwd'), params.get('query')])
      return { ok: true, json: async () => ({ files: [{ name: 'a.js', path: 'src/a.js' }] }) }
    },
  })
  for (const [directory, suffix, range] of [
    [undefined, '', {}],
    ['D:/new', ':3', { startLine: 3, endLine: 3 }],
    ['D:/new', ':10-25', { startLine: 10, endLine: 25 }],
  ]) {
    liveDirectory = directory
    const cwd = directory ?? 'D:/current'
    const [candidate] = await source.candidates({ sessionId: 'session' }, { query: 'a.js' + suffix })
    assert.deepEqual(requests.shift(), [cwd, 'a.js'])
    assert.equal(typeof candidate.value, 'string')
    const { insert } = source.onPick({ candidate })
    assert.equal(typeof insert.ref, 'string')
    assert.equal(insert.clipboardText, 'src/a.js' + suffix)
    assert.equal(source.codec.clipboardText(insert.ref), insert.clipboardText)
    assert.match(await source.codec.serialize(insert.ref), /selected lines/)
    assert.deepEqual(requests.shift(), { cwd, path: 'src/a.js', ...range })
  }
})
