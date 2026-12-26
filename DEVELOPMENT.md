# 实现说明

面向改这个插件的人。用户文档在 [README.md](README.md)。

名字说的是"模型选择器变好了"，但**真正决定档位对错的在主机半边**：它去本机 `app.asar` 里读官方目录，
按官方范围改配置；浏览器半边只是把结果画出来，另外多给「上下文长度」「视觉」两行。
所以 asar 找不到、插件被停用的时候，选择器看着还在，档位却是错的——这是两个半边的关系。

## 行为契约

1. **只抄官方范围**：档位集合与发送值来自 pi-ai 内置的 `thinkingLevelMap`，容量来自同一条记录的 `contextWindow` / `maxTokens`，不做任何推断性补档或倍增。
   「官方范围」按 pi-ai 的缺省规则展开后再写（见下节），不按字面抄。
2. **同名多通道取众数**：官方目录里同一模型常有多个通道版本（`deepseek-v4-pro` 有 8 条），票数最多的签名胜出；平局取交集；交集为空则不动。签名同样按展开后的口径算。
3. **认不出就不动**：官方目录里没有、族内档位又互相矛盾的模型，保持配置原样，不猜。
4. **不发网络请求**：数据全部来自本机 app.asar，插件运行期零请求。

配套的编辑约束：

- 只改目标模型的 `reasoningEfforts` 块与 `contextWindow` / `maxTokens` 两行，`compat` / `input` / `name` / 注释逐字节保留
  （`input` 只由浏览器半边的「视觉」行经 `settings/mutate` 写，主机半边从不碰它，两边不会互相覆盖）
- 写盘前回读校验（provider / 模型数必须不变），并自动备份最近 5 份
- 幂等：同一份配置跑第二遍零改动

## 两个维度各自的策略

| 维度 | 默认 | 可选 | 为什么 |
|---|---|---|---|
| 档位 `reasoningEfforts` | `catalog` | `fill` | 手抄模板普遍偏宽（34 个模型共用一套五档），按官方重写才对得上 |
| 容量 `contextWindow` / `maxTokens` | **`off`** | `fill` / `catalog` | 官方动辄报 1M / 1050000，但多数中转网关实际只服务 256K，写大了直接 400 或静默截断。dsh 自己的 262144 默认值反而最通用 |

## 数据从哪来

`<DSH 安装目录>/resources/app.asar` 内的 `@earendil-works/pi-ai/dist/providers/data/*.json`
（43 个通道、本机实测 1650 条模型）。

找 asar 的顺序：插件配置的 `asarPath` > `DSH_ASAR_PATH` > Electron 的 `resourcesPath` >
命令行参数（桌面版用 `electron host.js <app.asar> …` 起宿主进程，asar 就在 argv 里）>
可执行文件旁边的 `resources/app.asar` > 工作目录往上找。都不中才停用，并把试过的位置打进日志。

**读 asar 本体必须用 `original-fs`。** 宿主是 `DSH NEXT.exe` 以 run-as-node 跑的，它的 `node:fs`
带 Electron 的 asar 补丁：`statSync(app.asar).isFile()` 是 `false`（被当成目录），`openSync` 抛 ENOENT。
用纯 Node 跑测试完全看不出来——这个坑曾让插件每次启动都「找不到 app.asar」、静默停用。
`lib/catalog.mjs` 里的 `rawFs` 在 Electron 下取 `original-fs`，纯 Node 下退回 `node:fs`。

## 官方表 → 配置：两边对「没写」的解释相反

这是最容易抄错的地方（0.1.0 就抄错了：Claude 只剩 `xhigh` / `max` 两档，`gpt-5` 被判成没档位）。

| 档 | 官方 `thinkingLevelMap` 没写 | 官方写 `null` | 配置 `reasoningEfforts` 没写 | 配置写 `null` |
|---|---|---|---|---|
| off | 支持，不发参数 | **关不掉思考** | 不支持 | 支持，不发参数 |
| minimal / low / medium / high | 支持，发档名（minimal 因协议而异） | 不支持 | 不支持 | 非法 |
| xhigh / max | 不支持 | 不支持 | 不支持 | 非法 |

依据：pi-ai `getSupportedThinkingLevels`（`mapped === null` 一律剔除；xhigh/max 要求有键，其余缺省为真），
以及 dsh `resolveModelReasoning` 的注释（配置是白名单，未声明的档 pin 成 `null`）。

`lib/efforts.mjs` 的 `resolveLevels` 按左两列展开成「每档确定的发送值」，再按右两列写成白名单：

| 官方表 | 写进配置 |
|---|---|
| `{ xhigh, max }`（Claude） | `off: null, low, medium, high, xhigh, max` |
| `{ off: null, xhigh, max }`（Fable） | `low, medium, high, xhigh, max` |
| `{ off: null }`（gpt-5） | `low, medium, high` |
| `{ off: null, minimal: null, low: null, medium: null, high, max }`（deepseek） | `high, max` |

没写的 `minimal` **不补**：Anthropic / GPT 的适配器把它发成 `low`，Google 等发 `minimal`，
白名单里只能写一个值，写哪个都会在另一类网关上发错。

## 匹配顺序

| 顺序 | 方式 | 例子 |
|---|---|---|
| 1 | 原 id 精确 | `gpt-6.1-sol` |
| 2 | 归一化后精确 | `[free]deepseek-v4.1-flash` → `deepseek-v4.1-flash`；`z-ai/glm-5.3` → `glm-5.3`；`deepseek-v4.1-flash-coding` 剥掉 `-coding`；`claude-fable-5-1-reversed` 剥掉 `-reversed` |
| 3 | 家族回退（同族同版本、且族内多数签名一致） | `deepseek-v4.1-flash-1017` → 借 `deepseek-v4.1-flash` |
| 4 | 都不中 | 保持原样，日志点名 |

## 界面：模型面板的两行（0.3.0 官方扩展点）

0.3.0 的模型选择器把扩展点拆成两个（`dsh-client-ui-model-selection/src/client/slots.ts`）：

| 槽位 | 类型 | 插件注册什么 |
|---|---|---|
| `conversation.input.model.options` | `list` | 根面板末尾两行：`button[role="menuitem"]`，带 `data-model-menu-pane` |
| `conversation.input.model.pane` | `keyed` | 点开后的整页选项：两个 key 各一项，`button[role="menuitemradio"]` |

根面板本来是「模型 / 推理等级」两行，现在末尾多两行；点任意一行由宿主把面板整页换成插件贡献的 detail pane：

```
根面板（role=menu）
├─ button.cell「模型」
├─ button.cell「推理等级」
├─ button.ec-row[role=menuitem][data-model-menu-pane=…/context-window]「上下文长度    1.1M ›」
└─ button.ec-row[role=menuitem][data-model-menu-pane=…/vision]        「视觉          默认 ›」
        点击 → 宿主 openPane({ key, title })
                 ↓ 整页替换（宿主 pane.kind === 'detail'）
detail pane（role=group，aria-label=title）
└─ button.ec-option[role=menuitemradio]  默认 / 1050000 / 262K / …（当前值 aria-checked + autoFocus）
```

- **不再占 `conversation.input.model.label`**：0.3.0 明确它是 non-interactive inline 标签，
  选择器控件归宿主管；占了它还会把官方 `model.badge` 顶掉。模型名与 badge 交还宿主。
- **当前模型从会话目录来**：通过 `ctx.inject(['slots', 'modelDirectories'], …)` 拿
  `modelDirectories.directoryFor(sessionId).store`，与模型选择器、`/model` 面板共用同一份快照
  （`current.provider` / `current.model`）；设置视图由插件的共享 `createView` 提供，`describe()` 只读一次。
- **根行键盘可达性由宿主负责**：`moveFocus` 与 Tab 只找
  `button[role="menuitem"|"menuitemradio"|"switch"]`，所以根行必须是 `role="menuitem"` 的 button；
  不要自造别的可点元素。选项页必须是 `role="menuitemradio"`。
- **焦点归还**：宿主在 Escape 从 detail pane 退回 root 时，按 `data-model-menu-pane`
  找根行还焦点（`ModelSelect.tsx` 的 `paneFocus` 效果），所以这个属性必须等于注册 pane 的 key。
- **detail pane 自己放初始焦点**：当前值那一项带 `autoFocus`（禁用时不带）；Escape、Tab、
  上下键全部交给宿主处理，插件不挂 `onKeyDown`，也不截手势或冒泡。
- **成功 / 失败**：写入成功调 `controls.dismiss()`（和宿主选模型 / 推理等级后关菜单一致）并
  `view.refresh()`；失败调 `controls.reportFailure(...)` 走宿主持久 toast（不 `dismiss`，留在选项页，
  选项恢复可点）。`controls.locked` 为真时禁用全部控件。
- **注册失败不拖垮宿主**：`registerInto` 捕获注册冲突、回滚已注册项，只写日志。

### 行与选项的样式

| 项 | 说明 |
|---|---|
| 根行样式 | 逐条照抄宿主 `.cell`：`height:34px` / `padding:0 8px` / `gap:6px` / `13-20px` / `--dsw-radius-md`；值 `--dsw-alias-label-tertiary`，箭头同色（`IconChevronRightOutlineRegular`） |
| 选项样式 | 逐条照抄 `.option` / `.optionCopy` / `.modelName` / `.check`：`min-height:34px` / `padding:5px 7px` / 右端 14px 勾；`busy` 时 `disabled` |
| 选项 | 默认 / 262K / 524K / 1M / 2.1M —— **低于 262K 不列**：那是 dsh 自己的默认窗口以下，调小没有意义 |
| 写入 | 只改**这一个模型**的 `models.<i>.contextWindow`；`maxTokens` 仅在超过所选窗口时跟着压 |
| 「默认」 | 两个字段都 unset，回到 dsh 的默认窗口（`defaultContextWindow` 是可配置的，所以不写死具体值） |
| 生效 | 立即写官方 settings 文档（`llm-pi-ai` 命名空间），带 revision 校验，无需重启 |
| 不可写时 | 根行渲染为 disabled 按钮：**不挂点击、不画箭头**，原因进 `title`（用户配置层没有该模型、或整份设置只读） |
| 写入失败 | 错误走宿主 `reportFailure` toast；失败**不收起**，留在选项页；成功后 `dismiss` 收起菜单 |
| 焦点 | 根行与选项的键盘导航、Escape/Tab 退页全归宿主管；选项页初始焦点由当前值 `autoFocus` |
| 退路 | 设置读不出来或还没有当前模型时，根行禁用并显示 `—`；不画可点的死控件 |

### 「视觉」这一行

宿主判断能不能发图只看 `model.input.includes("image")`（不含就把图片过滤掉、工具返回的图换成
`[tool image omitted: model does not support images]`，个别路径直接抛 `UNSUPPORTED_CONTENT`）。
`model.input` 的来历在 llm-pi-ai 的模型解析里：

```
input: declaredInput(entry.input) ?? base?.input ?? [...request.defaultInput]
                      ↑ [] 和不写都返回 undefined     ↑ 官方目录   ↑ provider 的 defaultInput，缺省 ["text"]
```

| 选项 | 写入 | 为什么 |
|---|---|---|
| 默认 | `unset models.<i>.input` | 交回上面那条链。不写 `[]`：语义相同，但删掉更干净，和「上下文长度」的「默认」一致 |
| 支持 | `set … input = ["text","image"]` | 模态只有 text / image 两种（`MODALITIES`），不能只写 image，否则纯文本请求也不合法 |
| 不支持 | `set … input = ["text"]` | 官方目录说认图、网关却不认时，用它压回纯文本 |

当前值由 `visionChoiceOf(entry.input)` 判：空或缺省 → 默认，含 image → 支持，否则 → 不支持。
浏览器半边拿不到官方目录，所以「默认」只代表"没写过"，不显示解析后的真值。

两句容易误解的地方：

- **数字口径跟宿主一致，不是 1024 进制**。宿主 `ui-conversation` 的 `formatTokens` 是十进制、≥100 取整，
  所以 `262144` 显示成 `262K`（不是 `256K`）、`1048576` 显示成 `1M`（不是 `1.05M`）。
  不这么写的话，同一个数字会在上下文用量表和这里显示成两个值。配置里写的仍是 2 的幂，选项 id 也是原值。
- **非梯子上的值会原样多列一行**（比如之前用 `--capacity catalog` 补进来的 `1050000` → `1.1M`），
  选它写回去的还是 `1050000`，不四舍五入。

### 几个容易踩的坑

- **`options` 是 `list`、`pane` 是 `keyed`**：list 要 `id`（+ `order`），keyed 要 `key`；写错字段
  宿主的寄存器会在注册时抛错。两者都通过 `scope.slots.inject(slotName, callback)` 等模型选择器先声明。
- **注册在 `modelDirectories` 就绪之后**：`ctx.inject(['slots', 'modelDirectories'], …)`，注入工厂的
  第一个参数就是框架传进来的 `sessionId`；`directoryFor(sessionId).store` 不能在 `apply` 时提前取。
- **不要让 pane 自己拦 Escape / Tab / 方向键**：宿主 `onRootKeyDown` 统一处理（Escape 退一级回
  根面板、再按一次关面板；Tab 关菜单；上下键在 `menuitemradio` 间走）和焦点归还。
- **写操作的 path 每一项都是字符串**：`settings/mutate` 的 ops 是 strict codec：`{op, path: string[], value?}`，
  模型下标写 `String(index)`，写 number 会被 typert 的 boundary validation 打回
  （`wire field "ops" failed boundary validation`）。
- **共享视图**：`createView` 的 `describe()` 只读一次、四个注册共享同一份快照；`settings/document-updated`
  事件只对 `llm-pi-ai` 刷新，写入成功后也会 `refresh()`。

### 档位为什么不动

模型选择器显示的档位不是它自己写死的，而是宿主按配置算出来的：

```
providers.<id>.models[].reasoningEfforts
  → getSupportedThinkingLevels(model)          ← llm-pi-ai
  → reasoning: { efforts: [...], defaultEffort }
  → 对话栏下拉的档位列表
```

所以宿主侧把 `reasoningEfforts` 按官方目录写对之后，那个选择器自己就变成
「每个模型只给自己那几档」。界面上不需要第二个档位控件，重写它只会把一条本来正确的链路再实现一遍。

`xhigh` / `max` 这类档位有个额外条件：必须在 `thinkingLevelMap` 里**有键**才出现
（`llm-pi-ai-asar.js:776`：`if (level === "xhigh" || level === "max") return mapped !== void 0`），
光把 `efforts` 列进去是不够的。

## 手工排查

```sh
node bin/sync.mjs --patch <cordis.patch.yml> --dry-run --explain   # 逐模型看会怎么改
node bin/sync.mjs --patch <cordis.patch.yml>                       # 真正写入
node bin/sync.mjs --patch <...> --capacity fill                    # 想把官方窗口也补上时才开
node bin/sync.mjs --patch <...> --demote                           # 官方说「没档位」的写成 false
```

`--explain` 每行末尾标注来源：`exact` / `normalized` / `family`。

## 测试

```sh
npm test                                        # 全部契约测试
DSH_ASAR_PATH=<...>/resources/app.asar npm test # 额外跑数据源冒烟测试，默认跳过的两条会跑起来
# 再加 DSH_ELECTRON_EXE=<...>/DSH NEXT.exe：用宿主同一个 Electron 二进制读目录，只有这条能抓到 asar fs 补丁的坑
```

客户端 `lib/client.js` 是浏览器 IIFE（`window.__ModuleLoader__`），测试用 `vm` 造一个假宿主加载它，
所以不需要真 DSH。默认跳过的两条是必须读真 asar 的数据源用例，给了 `DSH_ASAR_PATH` 才会跑。

新增或改行为时先写断言再加实现；界面与写入的断言在 `tests/client.test.mjs`，
配置改写在 `tests/sync.test.mjs` / `tests/patch.test.mjs`，匹配规则在 `tests/match.test.mjs`。
