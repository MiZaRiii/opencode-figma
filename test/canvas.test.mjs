import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../canvas.js', import.meta.url), 'utf8')
const tools = JSON.parse(readFileSync(new URL('../canvas-tools.json', import.meta.url), 'utf8'))

// Minimal dynamic-page host. Fail if a test reads unloaded pages or edits
// text before the requested fonts are ready.
function fixture() {
  const nodes = new Map(), fonts = [], events = [], styles = new Map()
  const root = {type: 'DOCUMENT', id: '0:0', children: []}
  const figma = {
    root, mixed: Symbol('mixed'), viewport: {zoom: 1, scrollAndZoomIntoView(ns) { events.push(['focus', ns[0].id]) }},
    getNodeByIdAsync: async id => nodes.get(id),
    async loadFontAsync(font) { await Promise.resolve(); fonts.push(font.style) },
    async setCurrentPageAsync(p) { await p.loadAsync(); this.currentPage = p },
    async getStyleByIdAsync(id) { return styles.get(id) },
    createPaintStyle() {
      const s = {id: 'S:1', type: 'PAINT', paints: []}
      styles.set(s.id, s)
      return s
    },
    commitUndo() { events.push('commit') },
    base64Encode: bytes => Buffer.from(bytes).toString('base64'),
    base64Decode: s => Buffer.from(s, 'base64'),
    createImage: bytes => ({hash: 'H' + bytes.length}),
    getImageByHash: hash => hash === 'H3' ? {hash} : null
  }
  let seq = 0
  function make(type, parent = figma.currentPage) {
    const data = new Map(), children = []
    let loaded = type !== 'PAGE'
    const n = {
      id: '1:' + (++seq), type, name: type, parent,
      getSharedPluginData(ns, k) { return data.get(ns + ':' + k) || '' },
      setSharedPluginData(ns, k, value) { data.set(ns + ':' + k, value) },
      remove() {
        this.parent.children.splice(this.parent.children.indexOf(this), 1)
        this.removed = true
        nodes.delete(this.id)
      }
    }
    nodes.set(n.id, n)
    if (type === 'PAGE') {
      n.selection = []
      n.loadAsync = async () => { loaded = true }
      root.children.push(n)
      n.parent = root
    } else {
      Object.assign(n, {
        x: 0, y: 0, width: 100, height: 100, fills: [], fillStyleId: '',
        layoutSizingHorizontal: 'FIXED', layoutSizingVertical: 'FIXED',
        resize(w, h) { this.width = w; this.height = h; this.layoutSizingVertical = 'FIXED' },
        async setFillStyleIdAsync(id) { await Promise.resolve(); this.fillStyleId = id },
        async exportAsync(opt) { events.push([opt.format, opt.constraint.value]); return Uint8Array.of(1, 2, 3) },
        clone() { return make(this.type, this.parent) }
      })
      parent.children.push(n)
    }
    if (['FRAME', 'COMPONENT', 'INSTANCE', 'PAGE'].includes(type)) {
      Object.defineProperty(n, 'children', {get() { assert.ok(loaded, 'page not loaded'); return children }})
      n.insertChild = (index, child) => {
        child.parent.children.splice(child.parent.children.indexOf(child), 1)
        child.parent = n
        children.splice(index, 0, child)
      }
      n.appendChild = child => n.insertChild(children.length, child)
      if (type !== 'PAGE') Object.assign(n, {layoutMode: 'NONE', itemSpacing: 0})
    }
    if (type === 'TEXT') {
      let chars = ''
      n.fontName = {family: 'Inter', style: 'Regular'}
      n.fontSize = 12
      n.getRangeAllFontNames = (start, end) => {
        assert.ok(end > start)
        return n.fontName === figma.mixed ? ['Bold', 'Regular', 'Bold'].map(style => ({family: 'Inter', style})) : [n.fontName]
      }
      Object.defineProperty(n, 'characters', {
        get() { return chars },
        set(value) {
          if (n.fontName === figma.mixed) assert.ok(fonts.includes('Bold') && fonts.includes('Regular'))
          else assert.ok(fonts.includes(n.fontName.style))
          chars = value
        }
      })
    }
    if (type === 'COMPONENT') n.createInstance = () => {
      const instance = make('INSTANCE')
      instance.setProperties = props => { instance.componentProperties = props }
      instance.getMainComponentAsync = async () => n
      return instance
    }
    return n
  }
  for (const type of ['Frame', 'Rectangle', 'Text', 'Component', 'Page']) figma['create' + type] = () => make(type.toUpperCase())
  const page = figma.currentPage = make('PAGE')
  page.loadAsync()
  const frame = make('FRAME')
  frame.layoutMode = 'VERTICAL'
  page.selection = [frame]
  const run = runInNewContext(source + '\nrunCanvasTool', {figma}, {codeGeneration: {strings: false, wasm: false}})
  async function call(tool, args) {
    return JSON.parse(JSON.stringify(await run('canvas_' + tool, args)))
  }
  return {figma, frame, page, events, fonts, nodes, call, batch: ops => call('batch', {ops})}
}

test('tool descriptors and operation arguments match canvas_help', async () => {
  const {call} = fixture()
  const help = await call('help')
  assert.equal(new Set(tools.map(t => t.name)).size, tools.length)
  for (const t of tools) {
    assert.equal(t.inputSchema.type, 'object')
    assert.ok(t.description && t.inputSchema.properties)
    assert.ok(source.includes(`'${t.name}'`))
  }
  const item = tools.find(t => t.name === 'canvas_batch').inputSchema.properties.ops.items
  assert.deepEqual(item.properties.op.enum, Object.keys(help.operations))
  for (const argList of Object.values(help.operations)) {
    for (const field of argList.join(' ').split(' ').filter(Boolean)) assert.ok(field in item.properties, field)
  }
})

test('selection → inspect/set → create nested frame + text → exact PNG envelope', async () => {
  const {call, batch, frame, nodes, fonts, events} = fixture()
  assert.equal((await call('selection')).items[0].id, frame.id)
  const {refs, results} = await batch((await call('help')).example.ops)
  assert.equal(results[0].itemSpacing, 0)
  assert.equal(frame.itemSpacing, 16)
  const card = nodes.get(refs.card)
  assert.equal(card.layoutSizingVertical, 'HUG')
  assert.equal(card.children[0].characters, 'Hello')
  assert.equal(results.at(-1).childCount, 1)
  assert.deepEqual(fonts, ['Regular'])
  assert.deepEqual(await call('screenshot', {id: refs.card, maxSize: 160}), {imageBase64:'AQID', mimeType:'image/png'})
  assert.deepEqual(events, ['commit', ['PNG', 0.5]])
})

test('SVG and published components share batch references; interactions use real layer IDs', async () => {
  const {batch, frame, nodes, figma} = fixture()
  figma.importComponentByKeyAsync = async key => {
    assert.equal(key, 'component-key')
    return figma.createComponent()
  }
  figma.createNodeFromSvg = svg => {
    assert.equal(svg, '<svg/>')
    return figma.createFrame()
  }
  frame.setReactionsAsync = async r => { frame.reactions = r }
  const result = await batch([
    {op:'svg', svg:'<svg/>', parent:frame.id, as:'icon'},
    {op:'libraryInstance', key:'component-key', parent:'$icon', properties:{Label:'Go'}, as:'cta'},
    {op:'reactions', id:frame.id, reactions:[]}
  ])
  const cta = nodes.get(result.refs.cta)
  assert.equal(cta.parent.id, result.refs.icon)
  assert.equal(cta.componentProperties.Label, 'Go')
  assert.deepEqual(result.results.at(-1).reactions, [])
  await assert.rejects(batch([{op:'boolean', type:'constructor', ids:[frame.id, cta.id]}]), /preflight/)
})

test('single call preview resolves local aliases, commits before rendering and flags post-edit errors', async () => {
  const {call, frame, events} = fixture()
  const {ops} = (await call('help')).example
  const png = await call('batch', {ops, screenshot:'$card', maxSize:80})
  assert.deepEqual(png, {imageBase64:'AQID', mimeType:'image/png'})
  assert.equal(frame.itemSpacing, 16)
  assert.deepEqual(events, ['commit', ['PNG', 0.25]])
  await assert.rejects(call('batch', {ops, screenshot:'$missing'}), /Unknown reference/)
  frame.exportAsync = async () => { throw new Error('render failed') }
  await assert.rejects(call('batch', {ops:[{op:'set',id:frame.id,props:{itemSpacing:12}}], screenshot:frame.id}), /Batch completed.*render failed/)
  assert.equal(frame.itemSpacing, 12)
})

test('mixed fonts load before edits; logical references and commit boundaries', async () => {
  const {call, batch, figma, page, frame, fonts, events} = fixture()
  const t = figma.createText()
  await batch([{op:'set', id:t.id, props:{characters:'before'}}])
  t.fontName = figma.mixed
  page.selection = [frame, t]
  fonts.length = events.length = 0
  const read = await call('nodes', {fields:['fontName']})
  assert.equal(read.items[1].fontName, 'MIXED')
  await assert.rejects(call('screenshot'), /exactly one/)
  await batch([{op:'set', id:'$selection:1', props:{characters:'after'}}, {op:'commit'}, {op:'set', id:'$selection:0', props:{itemSpacing:0}}])
  assert.deepEqual(fonts, ['Bold', 'Regular'])
  assert.equal(t.characters, 'after')
  assert.deepEqual(events, ['commit', 'commit'])
})

test('dynamic page reads, preorder pagination, target page checks and focus', async () => {
  const {call, batch, figma, frame, events} = fixture()
  const created = await batch([{op:'create', type:'PAGE', props:{name:'Other'}}])
  const other = await figma.getNodeByIdAsync(created.results[0].id)
  assert.equal((await call('pages')).total, 2)
  const {refs} = await batch([
    {op:'create', type:'FRAME', parent:other.id, as:'outer'},
    {op:'create', type:'TEXT', parent:'$outer', props:{characters:'CoPy'}, as:'inner'}
  ])
  const first = await call('tree', {root:other.id, limit:2})
  assert.equal(first.nextOffset, 2)
  const next = await call('tree', {root:other.id, offset:first.nextOffset})
  assert.equal(next.items[0].parentId, refs.outer)
  assert.equal(next.nextOffset, null)
  const found = await call('find', {root:other.id, query:'copy', includeText:true, types:['TEXT']})
  assert.equal(found.items[0].id, refs.inner)
  await assert.rejects(call('view', {ids:[refs.outer, frame.id]}), /same page/)
  const view = await call('view', {ids:[refs.inner]})
  assert.equal(view.page.id, other.id)
  assert.equal(view.selection[0].id, refs.inner)
  assert.deepEqual(events.at(-1), ['focus', refs.inner])
})

test('reject unauthorized access, preflight shapes, stop on error with recovery IDs', async () => {
  const {batch, call, frame, page, events} = fixture()
  for (const prop of ['__proto__', 'constructor', 'parent', 'remove', 'id', 'clientStorage']) {
    await assert.rejects(batch([{op:'remove', id:frame.id}, {op:'set', id:frame.id, props:{[prop]:1}}]), /preflight/)
    await assert.rejects(call('nodes', {fields:[prop]}), /Unknown field/)
  }
  await assert.rejects(batch([{op:'constructor'}]), /Unknown op/)
  await assert.rejects(batch([{op:'create', type:'__proto__'}]), /Unsupported creation/)
  await assert.rejects(batch([{op:'remove', id:frame.id}, {op:'set', id:'$typo', props:{}}]), /Unknown reference/)
  assert.ok(!frame.removed)
  assert.deepEqual(events, [])
  await assert.rejects(batch([
    {op:'create', type:'FRAME', as:'saved'},
    {op:'create', type:'RECTANGLE', props:{characters:'wrong'}},
    {op:'remove', id:'$selection'}
  ]), /ops\[1\].*Partial changes.*saved/)
  assert.equal(page.children.length, 2)
  assert.deepEqual(events, ['commit'])
  await assert.rejects(batch([{op:'remove', id:'$page'}]), /Cannot remove a page/)
})

test('component instance, style ID, image, public shared data and node lifecycle', async () => {
  const {batch, call, frame, nodes} = fixture()
  const {refs, results} = await batch([
    {op:'create', type:'COMPONENT', as:'button'},
    {op:'instance', component:'$button', properties:{Size:'L'}, as:'copy'},
    {op:'inspect', id:'$copy', fields:['mainComponentId','componentProperties']},
    {op:'style', type:'PAINT', props:{name:'Red', paints:'#ff000080'}, as:'red'},
    {op:'set', id:frame.id, props:{fillStyleId:'$red'}},
    {op:'clone', id:frame.id, as:'clone'},
    {op:'move', id:'$clone', parent:frame.id, index:0},
    {op:'image', id:'$clone', base64:'AQID'},
    {op:'image', id:frame.id, hash:'H3', scaleMode:'FIT'},
    {op:'shared', id:frame.id, namespace:'Public', key:'test', value:'ok'}
  ])
  assert.equal(results[2].mainComponentId, refs.button)
  assert.equal(results[2].componentProperties.Size, 'L')
  assert.equal(frame.fillStyleId, refs.red)
  const style = await call('resources', {kind:'PAINT', id:refs.red})
  assert.equal(style.paints[0].opacity, 128/255)
  assert.equal(results[7].hash, 'H3')
  assert.equal(frame.fills[0].scaleMode, 'FIT')
  assert.equal(frame.children[0].id, refs.clone)
  assert.equal((await call('shared', {id:frame.id, namespace:'Public', key:'test'})).value, 'ok')
  await batch([{op:'remove', id:refs.clone}])
  assert.ok(!nodes.has(refs.clone))
})

test('variable IDs, mode references, aliases and immutable paint bindings', async () => {
  const {batch, frame, figma, call} = fixture()
  const vars = new Map()
  const c = {id:'C:1', modes:[{modeId:'M:1'}], defaultModeId:'M:1', addMode(name) { this.modes.push({modeId:'M:2',name}); return 'M:2' }}
  figma.variables = {
    createVariableCollection: () => c, getVariableCollectionByIdAsync: async id => id === c.id ? c : null,
    getVariableByIdAsync: async id => vars.get(id),
    createVariable(name, collection, resolvedType) {
      const id = 'V:' + (vars.size+1)
      const v = {id, name, resolvedType, variableCollectionId:collection.id, valuesByMode:{}, setValueForMode(m,val) { this.valuesByMode[m] = val }}
      vars.set(id, v)
      return v
    },
    createVariableAlias: v => ({type:'VARIABLE_ALIAS',id:v.id}),
    setBoundVariableForPaint: (p,field,v) => ({...p,boundVariables:{[field]:v.id}})
  }
  frame.fills = Object.freeze([Object.freeze({type:'SOLID'})])
  const {refs} = await batch([
    {op:'collection', name:'Theme', as:'theme'},
    {op:'addMode', collection:'$theme', name:'Dark', as:'dark'},
    {op:'variable', collection:'$theme', type:'COLOR', name:'Red', scopes:['FRAME_FILL'], value:'#ff0000', as:'red'},
    {op:'variable', collection:'$theme', type:'COLOR', name:'Accent', scopes:['FRAME_FILL'], value:{alias:'$red'}, as:'accent'},
    {op:'setValue', id:'$accent', mode:'$dark', value:'#ffffff'},
    {op:'bind', id:'$selection', field:'fills', variable:'$accent'}
  ])
  const v = await call('resources', {kind:'VARIABLE', id:refs.accent})
  assert.equal(v.valuesByMode['M:1'].id, refs.red)
  assert.equal(v.valuesByMode[refs.dark].g, 1)
  assert.equal(frame.fills[0].boundVariables.color, refs.accent)
})
