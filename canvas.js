// Concatenated before main.js. Only this entry point is visible to the bridge.
async function runCanvasTool(name, args) {
  'use strict';
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const words = s => s.split(' ');
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  function object(o, label) {
    check(o && typeof o === 'object' && !Array.isArray(o), label + ' must be an object');
    return o;
  }
  function string(s, label) {
    check(typeof s === 'string' && s.length, label + ' must be a nonempty string');
    return s;
  }
  function integer(n, min, max, label) {
    check(Number.isInteger(n) && n >= min && n <= max, label + ' must be an integer in ' + min + '..' + max);
    return n;
  }
  function list(a, max, label, min) {
    check(Array.isArray(a) && a.length >= (min === undefined ? 1 : min) && a.length <= max, 'Invalid ' + label + ' array (max ' + max + ')');
    return a;
  }
  function only(o, keys, label) {
    for (const k of Object.keys(o)) check(keys.includes(k), 'Unknown ' + label + ': ' + k);
  }
  function pick(o, fields) {
    const result = {};
    for (const key of fields) {
      if (!(key in o)) continue;
      const v = o[key];
      if (v !== undefined) result[key] = v === figma.mixed ? 'MIXED' : v;
    }
    return result;
  }
  const factories = {
    FRAME: 'createFrame', TEXT: 'createText', RECTANGLE: 'createRectangle',
    ELLIPSE: 'createEllipse', LINE: 'createLine', POLYGON: 'createPolygon',
    STAR: 'createStar', VECTOR: 'createVector', COMPONENT: 'createComponent',
    SECTION: 'createSection', SLICE: 'createSlice', PAGE: 'createPage'
  };
  const styles = {
    PAINT: ['createPaintStyle', 'getLocalPaintStylesAsync', 'paints'],
    TEXT: ['createTextStyle', 'getLocalTextStylesAsync', 'fontName fontSize lineHeight letterSpacing textCase textDecoration paragraphSpacing paragraphIndent listSpacing leadingTrim'],
    EFFECT: ['createEffectStyle', 'getLocalEffectStylesAsync', 'effects'],
    GRID: ['createGridStyle', 'getLocalGridStylesAsync', 'layoutGrids']
  };
  const styleSetters = {
    fillStyleId: 'setFillStyleIdAsync', strokeStyleId: 'setStrokeStyleIdAsync',
    textStyleId: 'setTextStyleIdAsync', effectStyleId: 'setEffectStyleIdAsync', gridStyleId: 'setGridStyleIdAsync'
  };
  // This is both the allowlist and the write order. In particular, resize resets
  // sizing modes, and applying a style can overwrite individual overrides.
  const layout = words('layoutMode layoutWrap layoutPositioning');
  const text = words(styles.TEXT[2] + ' characters textAlignHorizontal textAlignVertical textTruncation maxLines');
  const appearance = words('description visible opacity blendMode clipsContent isMask maskType fills strokes strokeWeight strokeAlign strokeCap strokeJoin dashPattern strokeTopWeight strokeRightWeight strokeBottomWeight strokeLeftWeight effects cornerRadius cornerSmoothing topLeftRadius topRightRadius bottomLeftRadius bottomRightRadius arcData pointCount innerRadius vectorPaths layoutGrids');
  const sizing = words('paddingLeft paddingRight paddingTop paddingBottom itemSpacing counterAxisSpacing primaryAxisAlignItems counterAxisAlignItems counterAxisAlignContent strokesIncludedInLayout itemReverseZIndex minWidth maxWidth minHeight maxHeight primaryAxisSizingMode counterAxisSizingMode textAutoResize layoutGrow layoutAlign layoutSizingHorizontal layoutSizingVertical constraints rotation x y name locked');
  const writable = layout.concat(Object.keys(styleSetters), text, appearance, ['width', 'height'], sizing);
  const readable = writable.concat(words('absoluteBoundingBox absoluteRenderBounds relativeTransform absoluteTransform boundVariables resolvedVariableModes explicitVariableModes componentProperties componentPropertyDefinitions componentPropertyReferences variantProperties key remote fontWeight hasMissingFont mainComponentId segments reactions'));
  const bindFields = words('width height characters itemSpacing paddingLeft paddingRight paddingTop paddingBottom visible cornerRadius topLeftRadius topRightRadius bottomLeftRadius bottomRightRadius minWidth maxWidth minHeight maxHeight counterAxisSpacing strokeWeight strokeTopWeight strokeRightWeight strokeBottomWeight strokeLeftWeight opacity fontSize letterSpacing lineHeight paragraphSpacing paragraphIndent fills strokes');
  const summaryFields = words('id type name x y width height visible locked layoutMode itemSpacing');
  const defaultFields = words('absoluteBoundingBox characters fontName fontSize fills strokes effects opacity cornerRadius layoutSizingHorizontal layoutSizingVertical paddingLeft paddingRight paddingTop paddingBottom boundVariables fillStyleId textStyleId');
  // Required arguments, then optional arguments. Keep canvas_help and validation identical.
  const operations = {
    inspect: ['id', 'fields'], create: ['type', 'parent index props'], set: ['id props'],
    clone: ['id', 'parent index props'], move: ['id parent', 'index'], remove: ['id'],
    group: ['ids', 'parent index'], ungroup: ['id'], component: ['id'],
    variants: ['ids', 'parent index'], instance: ['component', 'parent index props properties'],
    swap: ['id component'], overrides: ['id properties'], detach: ['id'],
    image: ['id', 'base64 hash scaleMode'], style: ['type props'], editStyle: ['id props'],
    collection: ['name', 'modeName'], addMode: ['collection name'],
    variable: ['collection name type value scopes', 'mode'], setValue: ['id value', 'mode'],
    bind: ['id field variable', 'index'], mode: ['id collection mode'],
    shared: ['id namespace key value'], commit: [''],
    svg: ['svg', 'parent index props'], libraryInstance: ['key', 'parent index props properties'],
    boolean: ['type ids', 'parent index'], reactions: ['id reactions']
  };
  const nonRef = words('remove ungroup commit');
  const help = {
    operations, syntax: 'Each entry lists [required keys, optional keys]. Use op plus those keys. as:"card" saves the result ID for later "$card" references (except remove, ungroup, commit). $page and $selection mean the page and single selected node at call start. $selection:0 etc. use zero-based indices.',
    createTypes: Object.keys(factories), writable, readable, defaultFields, bindFields,
    styles: Object.keys(styles).map(type => ({type, props: words('name description ' + styles[type][2])})),
    notes: [
      'Use Plugin API property names and JSON values. Missing fields are omitted, MIXED means mixed runs; request segments on TEXT. componentPropertyDefinitions belongs to the set for variants.',
      'For a single-call PNG preview, add screenshot:"$card" alongside ops in the example. This replaces refs/results with PNG only. Omit it when you need IDs, then use canvas_screenshot separately.',
      'fills/strokes/paints accept paint arrays, [] to clear, or #RRGGBB[AA]. lineHeight/letterSpacing use {unit:"PIXELS",value:20}. Use exact fontName from canvas_resources. Style IDs accept $refs or "" to unlink.',
      'Set layoutMode HORIZONTAL or VERTICAL before spacing. width/height resize first, then layoutSizingHorizontal/Vertical FIXED|HUG|FILL. FILL requires an in-flow auto-layout parent; wrapping text: width plus textAutoResize HEIGHT. x/y are local; in-flow positions are parent-controlled.',
      'create/instance default to current page; give x/y for top-level layers. PAGE accepts name only. clone defaults to the original parent. group/variants default to first parent; index is zero-based. component converts a scene node, variants combines COMPONENTs. overrides uses exact instance componentProperties keys. detach and component return replacement IDs.',
      'image replaces fills using exactly one of raw base64 (max 8 MiB decoded) or an existing hash. No URLs. style creates a named local style. Use editStyle with a style ID.',
      'Variable type COLOR|FLOAT|BOOLEAN|STRING. Pass explicit scopes e.g. ["GAP"]. value: literal, #RRGGBB[AA] for COLOR, or {alias:"$token"}. Default mode if omitted; addMode saves a mode ID. bind variable:null unbinds. fills/strokes bind color of a SOLID at index (default 0). mode:null clears explicit node mode.',
      'shared writes PUBLIC shared plugin data; empty string clears a key. Never store secrets. commit starts a new undo group. Batches stop on error, NOT atomic. Check IDs before retrying.',
      'svg takes an SVG source string. libraryInstance takes a published component key, not a node ID. boolean combines sibling geometry using type UNION, SUBTRACT, INTERSECT or EXCLUDE. reactions replaces the prototype reactions array; use actual IDs for destinations, [] to clear.'
    ],
    example: {ops: [
      {op: 'inspect', id: '$selection'}, {op: 'set', id: '$selection', props: {itemSpacing: 16}},
      {op: 'create', type: 'FRAME', as: 'card', props: {name: 'Card', x: 800, y: 100, width: 320, layoutMode: 'VERTICAL', layoutSizingVertical: 'HUG', itemSpacing: 8}},
      {op: 'create', type: 'TEXT', parent: '$card', props: {fontName: {family: 'Inter', style: 'Regular'}, fontSize: 24, characters: 'Hello'}},
      {op: 'inspect', id: '$card'}
    ]}
  };
  const a = object(args === undefined ? {} : args, 'args');
  if (name === 'canvas_help') return help;

  const page = figma.currentPage;
  const selected = page.selection.map(n => n.id);
  const refs = Object.create(null);
  function resolve(id) {
    string(id, 'id');
    if (id === '$page') return page.id;
    if (id === '$selection') {
      check(selected.length === 1, 'Expected exactly one selected layer; found ' + selected.length);
      return selected[0];
    }
    if (id.indexOf('$selection:') === 0) {
      const index = id.slice(11);
      check(/^\d+$/.test(index) && selected[Number(index)], 'No such selection: ' + id);
      return selected[Number(index)];
    }
    if (id[0] !== '$') return id;
    check(has(refs, id.slice(1)), 'Unknown reference: ' + id);
    return refs[id.slice(1)];
  }
  async function node(id, type) {
    const key = resolve(id);
    const n = await figma.getNodeByIdAsync(key);
    check(n && !n.removed && n.type !== 'DOCUMENT', 'Missing or unsupported node: ' + key);
    check(!type || n.type === type, key + ' expected ' + type + ', got ' + n.type);
    if (n.type === 'PAGE') await n.loadAsync();
    return n;
  }
  async function scene(id) {
    const n = await node(id);
    check(n.type !== 'PAGE', 'Expected a scene node, not a page');
    return n;
  }
  function brief(n) {
    return {id: n.id, name: n.name, type: n.type};
  }
  function summary(n) {
    const row = pick(n, summaryFields);
    row.parentId = n.parent ? n.parent.id : null;
    if ('children' in n) row.childCount = n.children.length;
    return row;
  }
  function validateFields(fields) {
    list(fields, readable.length, 'fields', 0);
    for (const k of fields) check(readable.includes(k), 'Unknown field: ' + k);
  }
  async function details(n, fields) {
    if (fields === undefined) fields = defaultFields;
    validateFields(fields);
    const row = summary(n);
    for (const k of fields) {
      if (k === 'mainComponentId' && n.type === 'INSTANCE') {
        const main = await n.getMainComponentAsync();
        row.mainComponentId = main ? main.id : null;
      } else if (k === 'segments' && n.type === 'TEXT') {
        row.segments = n.getStyledTextSegments(words('fontName fontSize fills lineHeight letterSpacing textStyleId fillStyleId textCase textDecoration'));
      } else if (k === 'componentPropertyDefinitions' && n.type === 'COMPONENT' && n.parent && n.parent.type === 'COMPONENT_SET') {
        row.componentPropertyOwnerId = n.parent.id;
      } else if (k in n) {
        Object.assign(row, pick(n, [k]));
      }
    }
    return row;
  }
  const offset = a.offset === undefined ? 0 : integer(a.offset, 0, 1000000, 'offset');
  const limit = a.limit === undefined ? 100 : integer(a.limit, 1, 500, 'limit');
  function chunk(rows, map) {
    return {total: rows.length, items: rows.slice(offset, offset + limit).map(map), nextOffset: offset + limit < rows.length ? offset + limit : null};
  }
  async function walk(search) {
    const root = await node(a.root === undefined ? '$page' : a.root);
    const depth = a.depth === undefined ? (search ? 100 : 2) : integer(a.depth, 0, 100, 'depth');
    const query = (a.query || '').toLowerCase();
    if (a.types !== undefined) list(a.types, 100, 'types');
    // Iterate sibling arrays, not recursive findAll: stop as soon as a page is full.
    const stack = [{nodes: [root], i: 0}];
    const items = [];
    let cursor = 0;
    while (stack.length) {
      const frame = stack[stack.length - 1];
      if (frame.i === frame.nodes.length) { stack.pop(); continue; }
      if (items.length >= limit || cursor >= offset + 10000) return {items, nextOffset: cursor};
      const n = frame.nodes[frame.i++];
      const level = stack.length - 1;
      if (level < depth && 'children' in n) stack.push({nodes: n.children, i: 0});
      if (cursor++ < offset) continue;
      if (search && a.types && !a.types.includes(n.type)) continue;
      if (search && query && !n.name.toLowerCase().includes(query) &&
          !(a.includeText && n.type === 'TEXT' && n.characters.toLowerCase().includes(query))) continue;
      items.push(Object.assign(summary(n), {depth: level}));
    }
    return {items, nextOffset: null};
  }
  async function variable(id) {
    const v = await figma.variables.getVariableByIdAsync(resolve(id));
    check(v, 'Variable not found: ' + id);
    return v;
  }
  async function collection(id) {
    const c = await figma.variables.getVariableCollectionByIdAsync(resolve(id));
    check(c, 'Collection not found: ' + id);
    return c;
  }
  async function style(id) {
    const s = await figma.getStyleByIdAsync(resolve(id));
    check(s && has(styles, s.type), 'Style not found or unsupported: ' + id);
    return s;
  }
  async function resources() {
    string(a.kind, 'kind');
    if (a.id !== undefined) {
      if (a.kind === 'VARIABLE') return pick(await variable(a.id), words('id name description resolvedType variableCollectionId scopes valuesByMode remote'));
      if (a.kind === 'COLLECTION') return pick(await collection(a.id), words('id name modes defaultModeId variableIds remote'));
      const s = await style(a.id);
      check(a.kind === s.type, 'Expected ' + a.kind + ', got ' + s.type);
      return pick(s, words('id type name description remote boundVariables ' + styles[s.type][2]));
    }
    let rows;
    switch (a.kind) {
      case 'FONT': rows = (await figma.listAvailableFontsAsync()).map(f => f.fontName); break;
      case 'COLLECTION': rows = await figma.variables.getLocalVariableCollectionsAsync(); break;
      case 'VARIABLE': rows = await figma.variables.getLocalVariablesAsync(); break;
      default:
        check(has(styles, a.kind), 'Unknown resource kind');
        rows = await figma[styles[a.kind][1]]();
    }
    const query = (a.query || '').toLowerCase();
    return chunk(rows.filter(r => (!a.collection || r.variableCollectionId === a.collection) &&
      (!query || (a.kind === 'FONT' ? r.family + ' ' + r.style : r.name).toLowerCase().includes(query))),
    r => pick(r, words('id name type family style resolvedType variableCollectionId defaultModeId modes')));
  }
  function publicKey(o) {
    check(/^[a-zA-Z0-9]{3,}$/.test(string(o.namespace, 'namespace')), 'Namespace needs at least 3 alphanumeric characters');
    string(o.key, 'key');
  }
  async function view() {
    const nodes = [];
    for (const id of list(a.ids === undefined ? [] : a.ids, 100, 'ids', 0)) nodes.push(await scene(id));
    let target = a.page === undefined ? null : await node(a.page, 'PAGE');
    for (const n of nodes) {
      let p = n.parent;
      while (p && p.type !== 'PAGE') p = p.parent;
      check(p && (!target || p.id === target.id), 'All targets must be on the same page');
      target = p;
    }
    if (target && target.id !== page.id) await figma.setCurrentPageAsync(target);
    if (a.ids !== undefined && a.select !== false) figma.currentPage.selection = nodes;
    if (nodes.length && a.focus !== false) figma.viewport.scrollAndZoomIntoView(nodes);
    return {page: brief(figma.currentPage), selection: figma.currentPage.selection.map(brief), zoom: figma.viewport.zoom};
  }
  async function screenshot(id) {
    const n = await scene(id);
    const maxSize = a.maxSize === undefined ? 1600 : integer(a.maxSize, 16, 4096, 'maxSize');
    const bounds = n.absoluteRenderBounds || n;
    const scale = Math.min(1, maxSize / Math.max(1, bounds.width, bounds.height));
    const bytes = await n.exportAsync({format: 'PNG', constraint: {type: 'SCALE', value: scale}});
    check(bytes.length <= 20 * 1024 * 1024, 'PNG too large for transport; reduce maxSize');
    return {imageBase64: figma.base64Encode(bytes), mimeType: 'image/png'};
  }

  const loadedFonts = new Set();
  async function load(font) {
    check(font && typeof font.family === 'string' && typeof font.style === 'string', 'Expected fontName {family,style}');
    const key = JSON.stringify([font.family, font.style, font.variationSettings]);
    if (loadedFonts.has(key)) return;
    await figma.loadFontAsync(font);
    loadedFonts.add(key);
  }
  async function prepareText(n) {
    if (n.type !== 'TEXT') return;
    const fonts = n.characters.length ? n.getRangeAllFontNames(0, n.characters.length) : [n.fontName];
    for (const font of fonts) await load(font);
  }
  function color(hex) {
    check(/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex), 'Use #RRGGBB or #RRGGBBAA');
    const channel = i => parseInt(hex.slice(i, i + 2), 16) / 255;
    return {r: channel(1), g: channel(3), b: channel(5), a: hex.length === 9 ? channel(7) : 1};
  }
  function prop(k, value) {
    if (['fills', 'strokes', 'paints'].includes(k) && typeof value === 'string') {
      const c = color(value);
      return [{type: 'SOLID', color: {r: c.r, g: c.g, b: c.b}, opacity: c.a}];
    }
    return value;
  }
  function apply(n, p, fields) {
    for (const k of fields) if (has(p, k)) n[k] = prop(k, p[k]);
  }
  async function update(n, p) {
    if (!p) return;
    only(p, n.type === 'PAGE' ? ['name'] : writable, 'property');
    for (const k of Object.keys(p)) check(k in n, n.type + ' has no property ' + k);
    await prepareText(n);
    if (has(p, 'fontName')) await load(p.fontName);
    if (p.textStyleId) await load((await style(p.textStyleId)).fontName);
    apply(n, p, layout);
    for (const k of Object.keys(styleSetters)) {
      if (has(p, k)) await n[styleSetters[k]](p[k] === '' ? '' : resolve(p[k]));
    }
    apply(n, p, text);
    apply(n, p, appearance);
    if (has(p, 'width') || has(p, 'height')) {
      const width = has(p, 'width') ? p.width : n.width;
      const height = has(p, 'height') ? p.height : n.height;
      check(Number.isFinite(width) && Number.isFinite(height), 'Expected numeric width and height');
      if (n.type === 'SECTION') n.resizeWithoutConstraints(width, height);
      else n.resize(width, height);
    }
    apply(n, p, sizing);
  }
  async function parentFor(o, fallback) {
    const parent = o.parent === undefined ? fallback : await node(o.parent);
    check(parent && 'appendChild' in parent && parent.type !== 'INSTANCE' && parent.type !== 'DOCUMENT', 'Expected a writable container');
    if (parent.type === 'PAGE' && o.parent === undefined) await parent.loadAsync();
    if (o.index !== undefined) integer(o.index, 0, parent.children.length, 'index');
    return parent;
  }
  function place(n, parent, index) {
    if (index !== undefined) parent.insertChild(index, n);
    else if (!n.parent || n.parent.id !== parent.id) parent.appendChild(n);
  }
  async function create(o) {
    const isPage = o.op === 'create' && o.type === 'PAGE';
    check(!isPage || (o.parent === undefined && o.index === undefined), 'PAGE cannot use parent or index');
    let source;
    if (o.op === 'clone') source = await scene(o.id);
    if (o.op === 'instance') source = await node(o.component, 'COMPONENT');
    if (o.op === 'libraryInstance') source = await figma.importComponentByKeyAsync(o.key);
    const parent = isPage ? null : await parentFor(o, o.op === 'clone' ? source.parent : page);
    let n;
    if (o.op === 'clone') n = source.clone();
    else if (o.op === 'instance' || o.op === 'libraryInstance') n = source.createInstance();
    else if (o.op === 'svg') n = figma.createNodeFromSvg(o.svg);
    else n = figma[factories[o.type]]();
    try {
      if (isPage) await n.loadAsync();
      if (parent) {
        await prepareText(n);
        place(n, parent, o.index);
      }
      if (o.properties) n.setProperties(o.properties);
      await update(n, o.props);
      return summary(n);
    } catch (err) {
      // Only discard the fresh layer, never existing nodes from a group or move.
      if (!n.removed) n.remove();
      throw err;
    }
  }
  async function writeStyle(o) {
    const existing = o.op === 'editStyle' ? await style(o.id) : null;
    const type = existing ? existing.type : o.type;
    check(has(styles, type) && !(existing && existing.remote), 'Expected a supported local style');
    const fields = words('name description ' + styles[type][2]);
    only(o.props, fields, 'style property');
    if (!existing) string(o.props.name, 'props.name');
    if (o.props.fontName) await load(o.props.fontName);
    const s = existing || figma[styles[type][0]]();
    try {
      if (type === 'TEXT') await load(s.fontName);
      apply(s, o.props, fields);
      return brief(s);
    } catch (err) {
      if (!existing) s.remove();
      throw err;
    }
  }
  async function writeVariable(o) {
    const existing = o.op === 'setValue' ? await variable(o.id) : null;
    const c = await collection(existing ? existing.variableCollectionId : o.collection);
    check(!c.remote && !(existing && existing.remote), 'Expected a local variable collection');
    const mode = o.mode === undefined ? c.defaultModeId : resolve(o.mode);
    check(c.modes.some(m => m.modeId === mode), 'Unknown mode in collection: ' + mode);
    const type = existing ? existing.resolvedType : o.type;
    let value = o.value;
    if (value && typeof value === 'object' && has(value, 'alias')) {
      const target = await variable(value.alias);
      check(target.resolvedType === type, 'Variable alias type mismatch');
      value = figma.variables.createVariableAlias(target);
    } else if (type === 'COLOR' && typeof value === 'string') value = color(value);
    if (!existing) list(o.scopes, 100, 'scopes');
    const v = existing || figma.variables.createVariable(string(o.name, 'name'), c, type);
    try {
      if (!existing) v.scopes = o.scopes;
      v.setValueForMode(mode, value);
      return {id: v.id, name: v.name, mode, type};
    } catch (err) {
      if (!existing) v.remove();
      throw err;
    }
  }
  async function bind(n, o) {
    check(bindFields.includes(o.field), 'Unsupported binding: ' + o.field);
    const v = o.variable === null ? null : await variable(o.variable);
    await prepareText(n);
    if (o.field === 'fills' || o.field === 'strokes') {
      const paints = n[o.field];
      const i = o.index === undefined ? 0 : o.index;
      check(Array.isArray(paints) && paints[i] && paints[i].type === 'SOLID', 'Expected a solid paint at index ' + i);
      const copy = paints.slice();
      copy[i] = figma.variables.setBoundVariableForPaint(paints[i], 'color', v);
      n[o.field] = copy;
    } else {
      check(o.index === undefined, 'index is only for fills/strokes');
      n.setBoundVariable(o.field, v);
    }
  }
  function image(n, o) {
    check('fills' in n, 'Node has no fills');
    check(has(o, 'base64') !== has(o, 'hash'), 'Supply either base64 or hash');
    const scaleMode = o.scaleMode === undefined ? 'FILL' : o.scaleMode;
    check(['FIT', 'FILL'].includes(scaleMode), 'scaleMode must be FIT or FILL');
    let img;
    if (has(o, 'base64')) {
      check(string(o.base64, 'base64').length <= 11184812, 'Image exceeds 8 MiB');
      const data = figma.base64Decode(o.base64);
      check(data.length <= 8388608, 'Image exceeds 8 MiB');
      img = figma.createImage(data);
    } else img = figma.getImageByHash(string(o.hash, 'hash'));
    check(img, 'Unknown image hash');
    n.fills = [{type: 'IMAGE', imageHash: img.hash, scaleMode}];
    return {id: n.id, hash: img.hash};
  }
  // Reject undeclared references before any destructive operation in the batch.
  // Never substitute text, names, shared values or other arbitrary strings.
  function validateRef(id, labels) {
    string(id, 'reference');
    if (id[0] !== '$') return;
    if (id === '$page' || id === '$selection' || id.indexOf('$selection:') === 0) resolve(id);
    else check(labels.has(id.slice(1)), 'Unknown reference: ' + id);
  }
  function validate(o, labels) {
    object(o, 'operation');
    check(typeof o.op === 'string' && has(operations, o.op), 'Unknown op: ' + o.op);
    const keys = operations[o.op];
    const required = keys[0] ? words(keys[0]) : [];
    only(o, ['op', 'as'].concat(required, keys[1] ? words(keys[1]) : []), 'argument for ' + o.op);
    for (const k of required) check(has(o, k), o.op + ' needs ' + k);
    for (const k of ['type', 'name']) if (has(o, k)) string(o[k], k);
    for (const k of ['id', 'component', 'collection', 'parent', 'variable', 'mode']) {
      if (has(o, k) && !(o[k] === null && (k === 'variable' || (k === 'mode' && o.op === 'mode')))) validateRef(o[k], labels);
    }
    if (has(o, 'ids')) list(o.ids, 100, 'ids').forEach(id => validateRef(id, labels));
    if (o.value && typeof o.value === 'object' && has(o.value, 'alias')) validateRef(o.value.alias, labels);
    if (has(o, 'index')) integer(o.index, 0, 1000000, 'index');
    if (has(o, 'fields')) validateFields(o.fields);
    if (o.op === 'create') check(has(factories, o.type), 'Unsupported creation type: ' + o.type);
    if (o.op === 'libraryInstance') string(o.key, 'key');
    if (o.op === 'svg') check(string(o.svg, 'svg').length <= 2000000, 'SVG too large');
    if (o.op === 'boolean') check(['UNION', 'SUBTRACT', 'INTERSECT', 'EXCLUDE'].includes(o.type) && o.ids.length >= 2, 'Invalid boolean operation');
    if (o.op === 'reactions') list(o.reactions, 100, 'reactions', 0);
    if (o.op === 'variable') check(words('COLOR FLOAT STRING BOOLEAN').includes(o.type), 'Unsupported variable type');
    if (has(o, 'props')) {
      object(o.props, 'props');
      if (!['style', 'editStyle'].includes(o.op)) only(o.props, writable, 'property');
      for (const k of Object.keys(styleSetters)) if (has(o.props, k) && o.props[k] !== '') validateRef(o.props[k], labels);
    }
    if (has(o, 'properties')) object(o.properties, 'properties');
    if (o.op === 'shared') {
      publicKey(o);
      check(typeof o.value === 'string', 'shared needs a string value');
    }
  }
  async function step(o) {
    switch (o.op) {
      case 'commit': figma.commitUndo(); return {committed: true};
      case 'inspect': return details(await node(o.id), o.fields);
      case 'create': case 'clone': case 'instance': case 'libraryInstance': case 'svg': return create(o);
      case 'style': case 'editStyle': return writeStyle(o);
      case 'variable': case 'setValue': return writeVariable(o);
      case 'collection': {
        const c = figma.variables.createVariableCollection(o.name);
        try {
          if (has(o, 'modeName')) c.renameMode(c.defaultModeId, string(o.modeName, 'modeName'));
          return {id: c.id, name: c.name, defaultModeId: c.defaultModeId};
        } catch (err) { c.remove(); throw err; }
      }
      case 'addMode': {
        const c = await collection(o.collection);
        return {id: c.addMode(o.name), collection: c.id, name: o.name};
      }
      case 'group': case 'variants': case 'boolean': {
        const nodes = [];
        for (const id of o.ids) nodes.push(o.op === 'variants' ? await node(id, 'COMPONENT') : await scene(id));
        const p = await parentFor(o, nodes[0].parent);
        if (o.op === 'boolean') return summary(figma[o.type.toLowerCase()](nodes, p, o.index));
        const group = o.op === 'group' ? figma.group(nodes, p, o.index) : figma.combineAsVariants(nodes, p, o.index);
        return Object.assign(summary(group), {childIds: nodes.map(n => n.id)});
      }
    }
    const n = await node(o.id);
    if (o.op === 'set') {
      await update(n, o.props);
      return summary(n);
    }
    if (o.op === 'shared') {
      n.setSharedPluginData(o.namespace, o.key, o.value);
      return {id: n.id, key: o.key};
    }
    if (o.op === 'mode') {
      const c = await collection(o.collection);
      await prepareText(n);
      if (o.mode === null) n.clearExplicitVariableModeForCollection(c);
      else n.setExplicitVariableModeForCollection(c, resolve(o.mode));
      return {id: n.id, explicitVariableModes: n.explicitVariableModes};
    }
    check(n.type !== 'PAGE', 'Cannot ' + o.op + ' a page');
    switch (o.op) {
      case 'remove': {
        const deleted = brief(n);
        n.remove();
        return {removed: deleted};
      }
      case 'move':
        await prepareText(n);
        place(n, await parentFor(o), o.index);
        break;
      case 'ungroup':
        check(n.type === 'GROUP', 'Expected a GROUP');
        return {children: figma.ungroup(n).map(brief)};
      case 'component': return summary(figma.createComponentFromNode(n));
      case 'swap': case 'overrides': case 'detach':
        check(n.type === 'INSTANCE', 'Expected an INSTANCE');
        if (o.op === 'detach') return summary(n.detachInstance());
        if (o.op === 'swap') n.swapComponent(await node(o.component, 'COMPONENT'));
        else n.setProperties(o.properties);
        return Object.assign(summary(n), {componentProperties: n.componentProperties});
      case 'image': return image(n, o);
      case 'reactions':
        check('setReactionsAsync' in n, 'This layer cannot own prototype interactions');
        await n.setReactionsAsync(o.reactions);
        return Object.assign(summary(n), {reactions: n.reactions});
      case 'bind': await bind(n, o); break;
      default: throw new Error('Unsupported op');
    }
    return summary(n);
  }
  async function batch() {
    const ops = list(a.ops, 200, 'ops');
    const labels = new Set();
    for (let i = 0; i < ops.length; i++) {
      const o = ops[i];
      try {
        validate(o, labels);
        if (has(o, 'as')) {
          check(!nonRef.includes(o.op) && typeof o.as === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(o.as) &&
            !['page', 'selection', 'constructor', 'prototype'].includes(o.as) && !labels.has(o.as), 'Invalid, reserved or duplicate as: ' + o.as);
          labels.add(o.as);
        }
      } catch (err) { throw new Error('ops[' + i + '] preflight: ' + err.message); }
    }
    if (has(a, 'screenshot')) validateRef(a.screenshot, labels);
    if (has(a, 'maxSize')) integer(a.maxSize, 16, 4096, 'maxSize');
    const results = [];
    let dirty = false;
    try {
      for (let i = 0; i < ops.length; i++) {
        const o = ops[i];
        if (o.op !== 'inspect' && o.op !== 'commit') dirty = true;
        try {
          const row = await step(o);
          if (o.as) refs[o.as] = row.id;
          if (o.op === 'commit') dirty = false;
          results.push(row);
        } catch (err) {
          const ids = results.map(row => row.id || (row.removed && row.removed.id) || null);
          throw new Error('ops[' + i + '] ' + o.op + ': ' + (err.message || err) +
            '. Partial changes possible; inspect before retry. Completed IDs: ' + JSON.stringify(ids) + '; refs: ' + JSON.stringify(refs));
        }
      }
    } finally {
      if (dirty) figma.commitUndo();
    }
    if (has(a, 'screenshot')) {
      try { return await screenshot(a.screenshot); }
      catch (err) {
        throw new Error('Batch completed. Only PNG export failed: ' + (err.message || err) +
          '. Do not rerun the edits. Refs: ' + JSON.stringify(refs));
      }
    }
    return {refs, results};
  }
  switch (name) {
    case 'canvas_selection':
      return Object.assign({page: brief(page), viewport: pick(figma.viewport, ['center', 'zoom', 'bounds'])}, chunk(page.selection, summary));
    case 'canvas_pages': return Object.assign({currentPageId: page.id}, chunk(figma.root.children, brief));
    case 'canvas_nodes': {
      const ids = a.ids === undefined ? selected : list(a.ids, 50, 'ids');
      check(ids.length <= 50, 'Selection exceeds 50; pass explicit ids');
      const items = [];
      for (const id of ids) items.push(await details(await node(id), a.fields));
      return {items};
    }
    case 'canvas_tree': return walk(false);
    case 'canvas_find': return walk(true);
    case 'canvas_resources': return resources();
    case 'canvas_shared': {
      publicKey(a);
      const n = await node(a.id);
      return {id: n.id, value: n.getSharedPluginData(a.namespace, a.key)};
    }
    case 'canvas_view': return view();
    case 'canvas_screenshot': return screenshot(a.id === undefined ? '$selection' : a.id);
    case 'canvas_batch': return batch();
    default: throw new Error('Unknown canvas tool: ' + name);
  }
}
