/**
 * 契约（0.3.0 官方扩展点）：模型选择器里的「上下文长度」与「视觉」两行。
 *
 * 真正会改配置的只有这几件事，全部在这里锚住：
 *   1. 选中某一格 → 只写这一个模型的 contextWindow，maxTokens 仅在超限时跟着压
 *   2. 选中「默认」→ 两个字段都 unset，交回 dsh 的默认窗口
 *   2'. 视觉：支持 → input: [text, image]；不支持 → input: [text]；默认 → unset input
 *
 * 扩展点按 0.3.0 的官方契约走：
 *   3. 根面板行注册进 `conversation.input.model.options`（list），每行是
 *      `button[role="menuitem"]`，带 `data-model-menu-pane`，点击调 `openPane`。
 *   4. 选项页注册进 `conversation.input.model.pane`（keyed），选项是
 *      `button[role="menuitemradio"]`，当前值打勾并 `autoFocus`。
 *   5. 不占 `conversation.input.model.label` 座位——它是 non-interactive inline 标签，
 *      模型名与 badge 由宿主自己画。
 *   6. 写入失败走宿主的 `reportFailure`（持久 toast），不收起选项页。
 *   7. 不可写时不挂控件（disabled 按钮不挂点击、不给箭头，原因进 title）。
 *   8. 数字走宿主 `formatTokens` 同款口径（十进制、≥100 取整），文案走 locale 字典。
 *
 * 客户端文件是浏览器 IIFE（window.__ModuleLoader__），所以用 vm 造一个假宿主加载它。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');

/** 假宿主 primitive：图标只是占位，重点是 props 契约。 */
const fakeChevron = function IconChevronRightOutlineRegular() {
  return null;
};
const fakeCheck = function IconCheckOutlineRegular() {
  return null;
};
const primitivesStub = { IconChevronRightOutlineRegular: fakeChevron, IconCheckOutlineRegular: fakeCheck };

/**
 * 模块内组件在 factory 求值时拿到 react 引用；这里用一个转发 proxy，
 * 让每个用例可以装上自己的 hook 运行时。
 */
let activeReact = null;
const reactProxy = new Proxy(
  {},
  {
    get(_target, prop) {
      return (...args) => activeReact[prop](...args);
    },
  },
);

/**
 * 在假 window 里跑一遍客户端文件，拿到模块声明。
 * @param globals - 额外的沙箱全局（用例要截 console 时用）。
 */
function loadModule(globals = {}) {
  const registered = [];
  const sandbox = {
    window: { __ModuleLoader__: { load: (decl) => registered.push(decl) } },
    console: { error() {}, warn() {} },
    ...globals,
  };
  vm.runInNewContext(source, sandbox, { filename: 'client.js' });
  assert.equal(registered.length, 1, '必须且只能声明一个模块');
  const declaration = registered[0];
  const fakeRequire = (id) => {
    if (id === 'react') return reactProxy;
    if (id === '@deepseek-ai/dsh-client-ui-primitives') return primitivesStub;
    throw new Error(`意外的 require：${id}`);
  };
  const exports = declaration.factory(fakeRequire);
  return { declaration, exports };
}

const loaded = loadModule();
const { declaration, exports } = loaded;
const {
  WindowRow,
  VisionRow,
  WindowPane,
  VisionPane,
  locateModel,
  windowOpsOf,
  defaultOpsOf,
  chipValueOf,
  optionsOf,
  visionChoiceOf,
  visionOptionsOf,
  visionOpsOf,
  formatTokens,
  createView,
  PANE_WINDOW,
  PANE_VISION,
  OPTIONS_SEAT,
  PANE_SEAT,
  LOCALE_NS,
  SETTINGS_NS,
  LADDER,
  VISION_INPUT,
  zh,
  en,
} = exports.__test;

/** vm 里造出来的数组/对象原型属于另一个 realm，比较前先摊平成纯 JSON。 */
const plain = (value) => JSON.parse(JSON.stringify(value));

/** 照字典渲染的 `t`；缺 key 直接炸，这样「文案漏了」会变成红灯而不是界面上的 key。 */
const dictionary = plain(zh);
const t = (key, params) => {
  const text = dictionary[key];
  if (text === undefined) throw new Error(`缺文案：${key}`);
  return params === undefined ? text : text.replace(/\{(\w+)\}/g, (_, name) => String(params[name]));
};

/** 渲染树的全部可见文字。**模型名绝不允许消失**这条就靠它断言。 */
const textOf = (node) => {
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(textOf).join('');
  return (node?.children ?? []).map(textOf).join('');
};

/** 深度找某类节点。 */
const findAll = (node, predicate, out = []) => {
  if (Array.isArray(node)) {
    for (const item of node) findAll(item, predicate, out);
    return out;
  }
  if (typeof node !== 'object' || node === null) return out;
  if (predicate(node)) out.push(node);
  for (const child of node.children ?? []) findAll(child, predicate, out);
  return out;
};

const VIEW = {
  user: {
    providers: {
      ziyong: {
        models: [
          { id: 'gpt-6.1-sol', contextWindow: 1050000, maxTokens: 128000 },
          { id: 'deepseek-v4-flash' },
          { id: 'kimi-vl', input: ['text', 'image'] },
        ],
      },
      inherited: {},
    },
  },
  value: {
    providers: {
      ziyong: {
        models: [
          { id: 'gpt-6.1-sol', contextWindow: 1050000, maxTokens: 128000 },
          { id: 'deepseek-v4-flash' },
          { id: 'kimi-vl', input: ['text', 'image'] },
        ],
      },
      inherited: { models: [{ id: 'only-in-base' }] },
    },
  },
};

const SOL = { id: 'gpt-6.1-sol', name: 'GPT-6.1 Sol' };
const FLASH = { id: 'deepseek-v4-flash', name: 'DeepSeek V4 Flash' };
const KIMI = { id: 'kimi-vl', name: 'Kimi VL' };
const PROVIDER = { id: 'ziyong', name: 'ziyong' };
const NOOP_SETTINGS = { mutate: async () => ({ ok: true }) };

//#region 模块与注册

test('模块声明与导出面', () => {
  assert.equal(declaration.id, 'dsh-better-model-selector');
  assert.equal(typeof exports.apply, 'function');
  assert.deepEqual(plain(exports.inject), ['slots', 'locale', 'remote', 'remote:settings'], 'locale 是字典服务的依赖');
  assert.equal(OPTIONS_SEAT, 'conversation.input.model.options');
  assert.equal(PANE_SEAT, 'conversation.input.model.pane');
  assert.notEqual(PANE_WINDOW, PANE_VISION);
  assert.notEqual(LOCALE_NS, SETTINGS_NS, '字典命名空间和设置命名空间不是一回事');
  assert.equal(SETTINGS_NS, 'llm-pi-ai');
});

/** 造一个假宿主 ctx，并记录注册下来的贡献。 */
function contextFor({ register, directoryFor } = {}) {
  const logged = { injected: [], registrations: [], dictionaries: [], injectDeps: [] };
  const store = { id: 'fake-directory-store' };
  const settings = { describe() {}, mutate() {} };
  const scope = {
    slots: {
      inject: (name, callback) => {
        logged.injected.push(name);
        return callback();
      },
      register:
        register ??
        ((options, component) => {
          logged.registrations.push({ options, component });
          return () => {};
        }),
    },
    modelDirectories: {
      directoryFor: directoryFor ?? (() => ({ store })),
    },
  };
  const ctx = {
    get: (name) => (name === 'remote' ? { settings } : undefined),
    locale: {
      bind: (ns) => (key) => `${ns}/${key}`,
      register: (ns, dict) => {
        logged.dictionaries.push({ ns, dict });
        return () => {};
      },
    },
    effect: (fn) => fn(),
    remote: { $on: () => () => {} },
    inject: (names, callback) => {
      logged.injectDeps.push(plain(names));
      callback(scope);
    },
  };
  return { ctx, logged, store, settings };
}

test('apply：注册官方 options 两个列表项 + pane 两个 keyed 项 + 字典', () => {
  const directoryCalls = [];
  const { ctx, logged, store, settings } = contextFor({
    directoryFor: (sessionId) => {
      directoryCalls.push(sessionId);
      return { store };
    },
  });
  exports.apply(ctx);

  assert.deepEqual(logged.injectDeps, [['slots', 'modelDirectories']], '需要目录服务才知道当前模型');
  assert.deepEqual(logged.injected, [OPTIONS_SEAT, PANE_SEAT]);
  assert.equal(logged.registrations.length, 4);
  assert.equal(
    logged.injected.includes('conversation.input.model.label') ||
      logged.registrations.some((item) => item.options.name === 'conversation.input.model.label'),
    false,
    '不再占用 label 座位：它是 non-interactive inline 标签，宿主自己画名字和 badge',
  );

  const optionsRegs = logged.registrations.filter((item) => item.options.name === OPTIONS_SEAT);
  const paneRegs = logged.registrations.filter((item) => item.options.name === PANE_SEAT);
  assert.deepEqual(plain(optionsRegs.map((item) => item.options.id)), [PANE_WINDOW, PANE_VISION]);
  assert.deepEqual(plain(optionsRegs.map((item) => item.options.order)), [0, 1]);
  assert.deepEqual(plain(optionsRegs.map((item) => item.options.locale)), [LOCALE_NS, LOCALE_NS]);
  assert.equal(optionsRegs[0].component, WindowRow);
  assert.equal(optionsRegs[1].component, VisionRow);

  assert.deepEqual(plain(paneRegs.map((item) => item.options.key)), [PANE_WINDOW, PANE_VISION]);
  assert.ok(paneRegs.every((item) => item.options.id === undefined && item.options.order === undefined), 'keyed 只认 key');
  assert.deepEqual(plain(paneRegs.map((item) => item.options.locale)), [LOCALE_NS, LOCALE_NS]);
  assert.equal(paneRegs[0].component, WindowPane);
  assert.equal(paneRegs[1].component, VisionPane);

  const faces = [];
  for (const item of logged.registrations) {
    assert.equal(typeof item.options.inject, 'function');
    const face = item.options.inject('session-a');
    assert.equal(face.settings, settings);
    assert.equal(face.directory, store, '接的是同一份会话目录 store');
    assert.equal(typeof face.view.getSnapshot, 'function');
    faces.push(face);
  }
  assert.ok(faces.every((face) => face.view === faces[0].view), '四份注册共享一份设置视图');
  assert.ok(directoryCalls.length > 0 && directoryCalls.every((id) => id === 'session-a'));

  assert.deepEqual(plain(logged.dictionaries.map((item) => item.ns)), [LOCALE_NS]);
});

test('注册失败只写日志，不把异常扔给宿主', () => {
  const errors = [];
  const mod = loadModule({
    console: {
      warn() {},
      error: (...args) => errors.push(args),
    },
  });
  const { ctx, logged } = contextFor({
    register: () => {
      throw new Error('list slot "conversation.input.model.options" already has an entry with id "x"');
    },
  });
  assert.doesNotThrow(() => mod.exports.apply(ctx), '注册冲突不能把宿主拖下水');
  assert.equal(logged.registrations.length, 0);
  assert.equal(errors.length, 2, '两个座位各自报一次错');
  assert.match(String(errors[0].join(' ')), /already has an entry/, '日志要带上真实原因');
});

//#endregion

//#region 纯函数

test('字典：zh 与 en 的 key 集逐条对齐', () => {
  const zhKeys = Object.keys(plain(zh)).sort();
  const enKeys = Object.keys(plain(en)).sort();
  assert.deepEqual(enKeys, zhKeys);
  for (const key of zhKeys) assert.notEqual(dictionary[key].length, 0, `${key} 不能是空串`);
});

test('一次 describe 喂给所有座位实例', async () => {
  let reads = 0;
  const view = createView({
    describe: async () => {
      reads += 1;
      return { ok: true, value: { writable: true, namespaces: [{ ns: 'llm-pi-ai', revision: 7, user: {}, value: {} }] } };
    },
  });
  assert.equal(view.getSnapshot().status, 'idle', '没读之前就是 idle');
  const [first, second] = await Promise.all([view.load(), view.load()]);
  assert.equal(reads, 1, '并发调用只发一次 describe');
  assert.equal(first, second, '两次拿到同一份快照');
  assert.equal(first.status, 'ready');
  assert.equal(first.writable, true);
  assert.equal(first.view.revision, 7);
  await view.load();
  assert.equal(reads, 1, '已经就绪就不再读');
  await view.refresh();
  assert.equal(reads, 2, 'refresh 才重读');
});

test('设置读不出来时降级成一行错误，不抛给渲染层', async () => {
  const view = createView({ describe: async () => ({ ok: false, error: { message: '设置文档不可写' } }) });
  const state = await view.load();
  assert.equal(state.status, 'failed');
  assert.equal(state.failure, '设置文档不可写');

  const missing2 = createView({ describe: async () => ({ ok: true, value: { writable: true, namespaces: [] } }) });
  assert.equal((await missing2.load()).failure, '设置里没有 llm-pi-ai 这一节');
});

test('locateModel 从用户层数组取下标，读实际生效的容量与模态', () => {
  assert.deepEqual(plain(locateModel(VIEW, 'ziyong', 'gpt-6.1-sol')), { index: 0, contextWindow: 1050000, maxTokens: 128000 });
  assert.deepEqual(plain(locateModel(VIEW, 'ziyong', 'deepseek-v4-flash')), { index: 1 });
  assert.deepEqual(plain(locateModel(VIEW, 'ziyong', 'kimi-vl')), { index: 2, input: ['text', 'image'] });
  assert.equal(locateModel(VIEW, 'ziyong', '不存在'), undefined, '模型不在数组里就不写');
  assert.equal(locateModel(VIEW, 'inherited', 'only-in-base'), undefined, '用户层没有 models 数组就不能按下标写');
});

test('选中某一格：写 contextWindow，maxTokens 只在超限时跟着压', () => {
  assert.deepEqual(plain(windowOpsOf('ziyong', 0, 262144, 128000)), [
    { op: 'set', path: ['providers', 'ziyong', 'models', '0', 'contextWindow'], value: 262144 },
  ]);
  assert.deepEqual(plain(windowOpsOf('ziyong', 0, 65536, 128000)), [
    { op: 'set', path: ['providers', 'ziyong', 'models', '0', 'contextWindow'], value: 65536 },
    { op: 'set', path: ['providers', 'ziyong', 'models', '0', 'maxTokens'], value: 65536 },
  ]);
  assert.deepEqual(
    plain(windowOpsOf('ziyong', 1, 1048576, undefined)),
    [{ op: 'set', path: ['providers', 'ziyong', 'models', '1', 'contextWindow'], value: 1048576 }],
    'maxTokens 没写过就不凭空补',
  );
});

test('选中「默认」：两个字段都 unset', () => {
  assert.deepEqual(plain(defaultOpsOf('ziyong', 3)), [
    { op: 'unset', path: ['providers', 'ziyong', 'models', '3', 'contextWindow'] },
    { op: 'unset', path: ['providers', 'ziyong', 'models', '3', 'maxTokens'] },
  ]);
});

test('ops 的 path 每一项都是 string', () => {
  // `settings/mutate` 的 ops 是 strict codec：`path: string[]`、additionalProperties:false。
  // 模型下标塞 number 会被 typert 的 boundary validation 打回，报
  // `typert gateway: settings/mutate: wire field "ops" failed boundary validation`。
  const all = [
    ...windowOpsOf('ziyong', 0, 262144, 4096),
    ...windowOpsOf('ziyong', 12, 1048576, undefined),
    ...defaultOpsOf('ziyong', 7),
    ...visionOpsOf('ziyong', 4, 'on'),
    ...visionOpsOf('ziyong', 5, 'default'),
  ];
  assert.ok(all.length > 0);
  for (const op of all) {
    assert.ok(op.op === 'set' || op.op === 'unset', `op 只能是 set/unset，实际 ${op.op}`);
    assert.ok(Array.isArray(op.path), 'path 必须是数组');
    for (const key of op.path) {
      assert.equal(typeof key, 'string', `path 里出现非字符串项：${String(key)}`);
    }
  }
});

test('菜单选中行不做四舍五入', () => {
  assert.equal(chipValueOf(undefined), 'default');
  assert.equal(chipValueOf(262144), '262144');
  assert.equal(chipValueOf(1050000), '1050000', '官方补进来的非梯子值原样带着');
});

test('数字口径与宿主 formatTokens 一致：十进制、≥100 取整', () => {
  assert.equal(formatTokens(262144, t), '262K', '不是 256K——宿主的上下文用量表显示的就是 262K');
  assert.equal(formatTokens(1048576, t), '1M', '不是 1.05M');
  assert.equal(formatTokens(2097152, t), '2.1M');
  assert.equal(formatTokens(131072, t), '131K');
  assert.equal(formatTokens(32768, t), '32.8K');
  assert.equal(formatTokens(999, t), '999');
  assert.equal(formatTokens(undefined, t), '—');
});

test('菜单行：默认 + 梯子，非梯子值单独一行且排在梯子前面', () => {
  assert.deepEqual(plain(optionsOf(undefined, t)), [
    { id: 'default', label: '默认' },
    { id: '262144', label: '262K' },
    { id: '524288', label: '524K' },
    { id: '1048576', label: '1M' },
    { id: '2097152', label: '2.1M' },
  ]);
  assert.deepEqual(plain(optionsOf(262144, t)).map((row) => row.id).slice(0, 2), ['default', '262144'], '梯子上的值不重复列');
  assert.deepEqual(plain(optionsOf(1050000, t)).map((row) => row.id).slice(0, 2), ['default', '1050000'], '非梯子值紧跟默认出现');
});

test('梯子全是 2 的幂，且从 262K 起——更小的窗口没有意义', () => {
  assert.deepEqual(plain(LADDER), [262144, 524288, 1048576, 2097152]);
  for (const value of LADDER) assert.ok(value >= 262144, `${value} 低于 dsh 的默认窗口`);
  for (const value of LADDER) assert.equal(Math.log2(value) % 1, 0, `${value} 不是 2 的幂`);
});

test('视觉：空数组与不写同义，都是「默认」；写了就看有没有 image', () => {
  // 宿主 `declaredInput`：`[]` 与缺省都当「没表态」，往官方目录 / defaultInput 问下去。
  assert.equal(visionChoiceOf(undefined), 'default');
  assert.equal(visionChoiceOf([]), 'default');
  assert.equal(visionChoiceOf(['text', 'image']), 'on');
  assert.equal(visionChoiceOf(['image']), 'on');
  assert.equal(visionChoiceOf(['text']), 'off');
  assert.deepEqual(plain(visionOptionsOf(t)), [
    { id: 'default', label: '默认' },
    { id: 'on', label: '支持' },
    { id: 'off', label: '不支持' },
  ]);
});

test('视觉的写入计划：支持 / 不支持写 input，默认 unset', () => {
  const path = ['providers', 'ziyong', 'models', '2', 'input'];
  assert.deepEqual(plain(visionOpsOf('ziyong', 2, 'on')), [{ op: 'set', path, value: ['text', 'image'] }]);
  assert.deepEqual(plain(visionOpsOf('ziyong', 2, 'off')), [{ op: 'set', path, value: ['text'] }]);
  assert.deepEqual(plain(visionOpsOf('ziyong', 2, 'default')), [{ op: 'unset', path }], '默认是交回去，不是写 []');
  // 写出去的数组是副本：选项页再点一次不能把常量改掉。
  visionOpsOf('ziyong', 2, 'on')[0].value.push('audio');
  assert.deepEqual(plain(VISION_INPUT.on), ['text', 'image']);
});

//#endregion

//#region 渲染层

/** 有状态的微型 hook 运行时：setState 之后重跑一次组件函数就能看到新状态。 */
function createHarness(component, initialProps) {
  const hooks = [];
  const storeCalls = [];
  let index = 0;
  let props = initialProps;
  const runtime = {
    createElement: (type, propsArg, ...children) => ({ type, props: propsArg ?? {}, children }),
    useEffect: () => {},
    useState: (initial) => {
      const at = index++;
      let slot = hooks[at];
      if (slot === undefined) {
        slot = { value: initial };
        hooks[at] = slot;
      }
      return [
        slot.value,
        (next) => {
          slot.value = typeof next === 'function' ? next(slot.value) : next;
        },
      ];
    },
    useRef: (initial) => {
      const at = index++;
      let slot = hooks[at];
      if (slot === undefined) {
        slot = { current: initial };
        hooks[at] = slot;
      }
      return slot;
    },
    useSyncExternalStore: (subscribe, get) => {
      storeCalls.push({ subscribe, get });
      return get();
    },
  };
  activeReact = runtime;
  const render = (nextProps = props) => {
    props = nextProps;
    index = 0;
    return component(props);
  };
  return {
    first: render(initialProps),
    render,
    storeCalls,
  };
}

/** 造一份可订阅的会话目录快照；`current` 是当前选中的模型。 */
function createDirectoryStore(current, groups) {
  let snapshot = {
    current: current === null ? null : { provider: PROVIDER.id, model: current.id },
    groups,
  };
  const listeners = new Set();
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next) {
      snapshot = next;
      for (const listener of [...listeners]) listener();
    },
  };
}

const GROUPS = [
  {
    id: PROVIDER.id,
    name: PROVIDER.name,
    models: [
      { id: SOL.id, name: SOL.name },
      { id: FLASH.id, name: FLASH.name },
      { id: KIMI.id, name: KIMI.name },
    ],
  },
];
const directoryOf = (model) => createDirectoryStore(model, GROUPS);

/** 造一份已就绪的设置视图。 */
async function readiedView(namespaces = [{ ns: 'llm-pi-ai', revision: 3, user: VIEW.user, value: VIEW.value }], writable = true) {
  const view = createView({ describe: async () => ({ ok: true, value: { writable, namespaces } }) });
  return view.load().then(() => view);
}

/** 根面板行的标准 props（宿主把 controls 摊平传进来）。 */
function rowProps(view, overrides = {}) {
  return {
    locked: false,
    dismiss: () => {},
    reportFailure: () => {},
    openPane: () => {},
    settings: NOOP_SETTINGS,
    view,
    t,
    directory: directoryOf(SOL),
    ...overrides,
  };
}

/** 选项页的标准 props。 */
function paneProps(view, overrides = {}) {
  return {
    locked: false,
    dismiss: () => {},
    reportFailure: () => {},
    settings: NOOP_SETTINGS,
    view,
    t,
    directory: directoryOf(SOL),
    ...overrides,
  };
}

/** 把控制权交回事件循环，等 choose() 里的 await 走完。 */
const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
};

test('根面板行：button[role=menuitem] + data-model-menu-pane，点击 openPane', async () => {
  const view = await readiedView();
  const opened = [];
  const windowRow = createHarness(WindowRow, rowProps(view, { openPane: (pane) => opened.push(pane) })).first;
  assert.equal(windowRow.type, 'button');
  assert.equal(windowRow.props.role, 'menuitem');
  assert.equal(windowRow.props.className, 'ec-row');
  assert.equal(
    windowRow.props['data-model-menu-pane'],
    PANE_WINDOW,
    'data-model-menu-pane 要与 pane 的 key 一致，宿主靠它把焦点还回这一行',
  );
  assert.equal(windowRow.props.disabled, undefined);
  assert.equal(textOf(windowRow), '上下文长度1.1M');
  assert.equal(windowRow.props['aria-label'], 'GPT-6.1 Sol 的上下文长度，当前 1.1M');
  assert.equal(findAll(windowRow, (node) => node.type === fakeChevron).length, 1);
  windowRow.props.onClick();
  assert.deepEqual(plain(opened), [{ key: PANE_WINDOW, title: '上下文长度' }]);

  const visionRow = createHarness(
    VisionRow,
    rowProps(view, { directory: directoryOf(KIMI), openPane: (pane) => opened.push(pane) }),
  ).first;
  assert.equal(visionRow.props.role, 'menuitem');
  assert.equal(visionRow.props['data-model-menu-pane'], PANE_VISION);
  assert.equal(textOf(visionRow), '视觉支持');
  assert.equal(visionRow.props['aria-label'], 'Kimi VL 是否支持视觉，当前 支持');
  visionRow.props.onClick();
  assert.deepEqual(plain(opened), [
    { key: PANE_WINDOW, title: '上下文长度' },
    { key: PANE_VISION, title: '视觉' },
  ]);
});

test('根面板行：不可写 / 锁定时禁用，不挂点击、不给箭头，原因进 title', async () => {
  const readonly = await readiedView(undefined, false);
  const disabled = createHarness(WindowRow, rowProps(readonly)).first;
  assert.equal(disabled.props.disabled, true, '设置只读就不给点的东西');
  assert.equal(disabled.props.onClick, undefined);
  assert.equal(disabled.props.title, '设置只读，改不了上下文');
  assert.equal(findAll(disabled, (node) => node.type === fakeChevron).length, 0, '给不了选项就别画箭头');
  assert.equal(textOf(disabled), '上下文长度1.1M', '值照旧显示');

  const inherited = createDirectoryStore(null, [
    { id: 'inherited', name: 'inherited', models: [{ id: 'only-in-base', name: 'Only In Base' }] },
  ]);
  inherited.set({ current: { provider: 'inherited', model: 'only-in-base' }, groups: inherited.getSnapshot().groups });
  const editableView = await readiedView();
  const notInUserLayer = createHarness(WindowRow, rowProps(editableView, { directory: inherited })).first;
  assert.equal(notInUserLayer.props.disabled, true);
  assert.equal(notInUserLayer.props.title, '这个模型不在用户配置层，改不了上下文');

  const locked = createHarness(WindowRow, rowProps(editableView, { locked: true })).first;
  assert.equal(locked.props.disabled, true, '宿主在切模型期间 locked');
  assert.equal(locked.props.onClick, undefined);
  assert.equal(locked.props.title, undefined, '只是宿主 locked，不要误报成设置不可写');

  const failed = createView({ describe: async () => ({ ok: false, error: { message: '设置文档不可写' } }) });
  await failed.load();
  const broken = createHarness(WindowRow, rowProps(failed)).first;
  assert.equal(broken.props.disabled, true);
  assert.equal(broken.props.title, '设置文档不可写');
  assert.equal(textOf(broken), '上下文长度—');
});

test('根面板行跟随目录快照：切换模型后值更新，视图与目录都走订阅', async () => {
  const view = await readiedView();
  const directory = directoryOf(SOL);
  const harness = createHarness(WindowRow, rowProps(view, { directory }));
  assert.equal(textOf(harness.first), '上下文长度1.1M');
  assert.equal(harness.storeCalls.length, 2, '同时订阅设置视图与会话目录');
  const snapshots = harness.storeCalls.map((call) => call.get());
  assert.ok(snapshots.some((item) => item?.current?.model === SOL.id), '目录快照被读到');
  assert.ok(harness.storeCalls.every((call) => typeof call.subscribe === 'function'));

  directory.set({ current: { provider: PROVIDER.id, model: FLASH.id }, groups: GROUPS });
  const second = harness.render();
  assert.equal(textOf(second), '上下文长度默认', '当前模型换了，这一行跟着换');
  assert.equal(second.props['aria-label'], 'DeepSeek V4 Flash 的上下文长度，当前 默认');
});

test('pane：选项是 menuitemradio，当前值打勾并 autoFocus；locked 全禁用', async () => {
  const view = await readiedView();
  const node = createHarness(WindowPane, paneProps(view)).first;
  const options = findAll(node, (item) => item.props['data-option-id'] !== undefined);
  assert.deepEqual(
    plain(options.map((item) => item.props['data-option-id'])),
    ['default', '1050000', '262144', '524288', '1048576', '2097152'],
    '默认 + 非梯子值 + 梯子',
  );
  assert.equal(options.every((item) => item.type === 'button' && item.props.role === 'menuitemradio'), true, '一组单选项');
  assert.equal(options.every((item) => item.props.className === 'ec-option'), true, '用宿主 .option 那一套度量');
  assert.equal(options.every((item) => item.props.disabled === false), true, '可写就可点');
  assert.deepEqual(
    plain(options.filter((item) => item.props['aria-checked'] === true).map((item) => item.props['data-option-id'])),
    ['1050000'],
    '只有当前那一格打勾',
  );
  assert.deepEqual(
    plain(options.filter((item) => item.props.autoFocus === true).map((item) => item.props['data-option-id'])),
    ['1050000'],
    '当前值拿初始焦点（detail pane 自己放焦点）',
  );
  assert.equal(findAll(node, (item) => item.type === fakeCheck).length, 1, '勾只画一个');
  const first = options[0];
  assert.equal(first.children[0].props.className, 'ec-option-copy');
  assert.equal(first.children[0].children[0].props.className, 'ec-option-name');
  assert.equal(first.children[1].props.className, 'ec-option-check');

  const vision = createHarness(VisionPane, paneProps(view, { directory: directoryOf(KIMI) })).first;
  const visionOptions = findAll(vision, (item) => item.props['data-option-id'] !== undefined);
  assert.deepEqual(plain(visionOptions.map((item) => item.props['data-option-id'])), ['default', 'on', 'off']);
  assert.deepEqual(plain(visionOptions.map((item) => textOf(item))), ['默认', '支持', '不支持']);
  assert.deepEqual(
    plain(visionOptions.filter((item) => item.props['aria-checked'] === true).map((item) => item.props['data-option-id'])),
    ['on'],
  );
  assert.deepEqual(
    plain(visionOptions.filter((item) => item.props.autoFocus === true).map((item) => item.props['data-option-id'])),
    ['on'],
  );

  const locked = createHarness(WindowPane, paneProps(view, { locked: true })).first;
  const lockedOptions = findAll(locked, (item) => item.props['data-option-id'] !== undefined);
  assert.equal(lockedOptions.every((item) => item.props.disabled === true), true);
  assert.equal(lockedOptions.every((item) => item.props.autoFocus !== true), true, '禁用项不抢焦点');
});

test('pane 选中：写 llm-pi-ai（string path + revision），成功 dismiss 并重读', async () => {
  let reads = 0;
  const view = createView({
    describe: async () => {
      reads += 1;
      return { ok: true, value: { writable: true, namespaces: [{ ns: 'llm-pi-ai', revision: 3, user: VIEW.user, value: VIEW.value }] } };
    },
  });
  await view.load();
  const written = [];
  const settings = {
    mutate: async (ns, ops, revision) => {
      written.push({ ns, ops, revision });
      return { ok: true };
    },
  };
  let dismissed = 0;
  const reported = [];
  const harness = createHarness(
    WindowPane,
    paneProps(view, {
      settings,
      dismiss: () => {
        dismissed += 1;
      },
      reportFailure: (message) => reported.push(message),
    }),
  );

  const target = findAll(harness.first, (item) => item.props['data-option-id'] === '262144')[0];
  target.props.onClick();
  await settle();

  assert.deepEqual(
    plain(written),
    [
      {
        ns: 'llm-pi-ai',
        revision: 3,
        ops: [{ op: 'set', path: ['providers', 'ziyong', 'models', '0', 'contextWindow'], value: 262144 }],
      },
    ],
    'maxTokens 128000 没超限，不跟着压',
  );
  assert.equal(dismissed, 1, '成功后收起菜单，和宿主选模型 / 推理等级一致');
  assert.equal(reported.length, 0);
  assert.equal(reads, 2, '写完之后重读一次设置视图');
});

test('pane 选中「默认」：发两个 unset', async () => {
  const view = await readiedView();
  const written = [];
  const settings = { mutate: async (ns, ops) => void written.push(ops) ?? { ok: true } };
  const harness = createHarness(WindowPane, paneProps(view, { settings }));
  findAll(harness.first, (item) => item.props['data-option-id'] === 'default')[0].props.onClick();
  await settle();
  assert.deepEqual(plain(written[0]), [
    { op: 'unset', path: ['providers', 'ziyong', 'models', '0', 'contextWindow'] },
    { op: 'unset', path: ['providers', 'ziyong', 'models', '0', 'maxTokens'] },
  ]);
});

test('pane 视觉：支持 / 不支持 / 默认分别写 input 数组与 unset', async () => {
  const view = await readiedView();
  const written = [];
  const settings = { mutate: async (ns, ops, revision) => void written.push({ ns, ops, revision }) ?? { ok: true } };

  const onHarness = createHarness(VisionPane, paneProps(view, { settings, directory: directoryOf(FLASH) }));
  findAll(onHarness.first, (item) => item.props['data-option-id'] === 'on')[0].props.onClick();
  await settle();

  const offHarness = createHarness(VisionPane, paneProps(view, { settings, directory: directoryOf(KIMI) }));
  findAll(offHarness.first, (item) => item.props['data-option-id'] === 'off')[0].props.onClick();
  await settle();

  const defaultHarness = createHarness(VisionPane, paneProps(view, { settings, directory: directoryOf(KIMI) }));
  findAll(defaultHarness.first, (item) => item.props['data-option-id'] === 'default')[0].props.onClick();
  await settle();

  assert.deepEqual(plain(written), [
    {
      ns: 'llm-pi-ai',
      revision: 3,
      ops: [{ op: 'set', path: ['providers', 'ziyong', 'models', '1', 'input'], value: ['text', 'image'] }],
    },
    {
      ns: 'llm-pi-ai',
      revision: 3,
      ops: [{ op: 'set', path: ['providers', 'ziyong', 'models', '2', 'input'], value: ['text'] }],
    },
    {
      ns: 'llm-pi-ai',
      revision: 3,
      ops: [{ op: 'unset', path: ['providers', 'ziyong', 'models', '2', 'input'] }],
    },
  ]);
});

test('pane 写入失败：reportFailure 报错，不 dismiss，选项仍在且恢复可点', async () => {
  const view = await readiedView();
  const settings = { mutate: async () => ({ ok: false, error: { message: '配置已被别处改动' } }) };
  let dismissed = 0;
  const reported = [];
  const harness = createHarness(
    WindowPane,
    paneProps(view, {
      settings,
      dismiss: () => {
        dismissed += 1;
      },
      reportFailure: (message) => reported.push(message),
    }),
  );
  findAll(harness.first, (item) => item.props['data-option-id'] === '262144')[0].props.onClick();
  await settle();

  assert.deepEqual(plain(reported), ['写入失败：配置已被别处改动'], '错误交给宿主的持久 toast');
  assert.equal(dismissed, 0, '失败不收起，留在选项页');
  const after = harness.render();
  const options = findAll(after, (item) => item.props['data-option-id'] !== undefined);
  assert.equal(options.length, 6, '失败留在选项页');
  assert.equal(options.every((item) => item.props.disabled === false), true, '失败后按钮恢复可点');
});

test('pane：写入中禁用所有选项，连续点击不会重复写', async () => {
  const view = await readiedView();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let calls = 0;
  const settings = {
    mutate: async () => {
      calls += 1;
      await gate;
      return { ok: true };
    },
  };
  let dismissed = 0;
  const harness = createHarness(
    WindowPane,
    paneProps(view, {
      settings,
      dismiss: () => {
        dismissed += 1;
      },
    }),
  );

  findAll(harness.first, (item) => item.props['data-option-id'] === '262144')[0].props.onClick();
  const pending = harness.render();
  const pendingOptions = findAll(pending, (item) => item.props['data-option-id'] !== undefined);
  assert.equal(pendingOptions.every((item) => item.props.disabled === true), true, '写入中整页禁用');

  findAll(pending, (item) => item.props['data-option-id'] === '524288')[0].props.onClick();
  release();
  await settle();

  assert.equal(calls, 1, '写入中再点不会发第二次');
  assert.equal(dismissed, 1);
});

test('pane 不可写时全禁用：设置只读', async () => {
  const readonly = await readiedView(undefined, false);
  const options = findAll(
    createHarness(WindowPane, paneProps(readonly)).first,
    (item) => item.props['data-option-id'] !== undefined,
  );
  assert.ok(options.length > 0);
  assert.equal(options.every((item) => item.props.disabled === true), true);
});

//#endregion
