window.__ModuleLoader__.load({
	id: "dsh-better-model-selector",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

		const react = require("react");
		/** 宿主的 UI 基座：图标是它的，不自造。 */
		const ui = require("@deepseek-ai/dsh-client-ui-primitives");
		const e = react.createElement;

		/** 设置命名空间（写给 pi-ai 适配器的）。 */
		const SETTINGS_NS = "llm-pi-ai";
		/** 界面文案的字典命名空间。 */
		const LOCALE_NS = "dsh-better-model-selector";
		/** 根面板末尾的扩展点：两行可点的菜单项。 */
		const OPTIONS_SEAT = "conversation.input.model.options";
		/** 点开某一行后的整页详情：由宿主负责焦点、Escape、locked。 */
		const PANE_SEAT = "conversation.input.model.pane";
		/** 两项各自的 key：既是 detail pane 的注册键，也是根按钮的 data-model-menu-pane。 */
		const PANE_WINDOW = "dsh-better-model-selector/context-window";
		const PANE_VISION = "dsh-better-model-selector/vision";

		/**
		 * 上下文窗口的候选值：全是 2 的幂，网关认，配置里写的就是这些数。
		 * 不进官方目录、不猜——由主人按自己网关的实际能力选。
		 * 下限是 262144（dsh 自己的默认窗口）：比它还小的档位开着也没意义。
		 */
		const LADDER = [262144, 524288, 1048576, 2097152];

		/**
		 * 视觉开关写进 `input` 的两种取值（pi-ai 只认 text / image 两种模态）。
		 * 「默认」不在这里：它是把字段删掉，交回官方目录 / provider 的 `defaultInput`。
		 */
		const VISION_INPUT = { on: ["text", "image"], off: ["text"] };

		//#region 字典
		/** 简体中文（key 集的事实来源）。 */
		const zh = {
			"row.label": "上下文长度",
			"option.default": "默认",
			"option.unset": "默认",
			"option.aria": "{model} 的上下文长度，当前 {value}",
			"option.unwritable": "这个模型不在用户配置层，改不了上下文",
			"option.readonly": "设置只读，改不了上下文",
			"option.failed": "写入失败：{message}",
			"vision.label": "视觉",
			"vision.default": "默认",
			"vision.on": "支持",
			"vision.off": "不支持",
			"vision.aria": "{model} 是否支持视觉，当前 {value}",
			"vision.unwritable": "这个模型不在用户配置层，改不了视觉",
			"vision.readonly": "设置只读，改不了视觉",
			"number.thousand": "{value}K",
			"number.million": "{value}M",
		};
		/** 英文，逐条对齐 zh 的 key 集。 */
		const en = {
			"row.label": "Context length",
			"option.default": "Default",
			"option.unset": "Default",
			"option.aria": "Context length of {model}, currently {value}",
			"option.unwritable": "This model is not in the user config layer, so its context length cannot be changed",
			"option.readonly": "Settings are read-only, so the context length cannot be changed",
			"option.failed": "Write failed: {message}",
			"vision.label": "Vision",
			"vision.default": "Default",
			"vision.on": "Supported",
			"vision.off": "Not supported",
			"vision.aria": "Vision support of {model}, currently {value}",
			"vision.unwritable": "This model is not in the user config layer, so its vision support cannot be changed",
			"vision.readonly": "Settings are read-only, so vision support cannot be changed",
			"number.thousand": "{value}K",
			"number.million": "{value}M",
		};
		//#endregion

		//#region 纯函数
		/** 沿普通对象走一段路径；数组或非对象立刻返回 undefined。 */
		function readAt(section, path) {
			let current = section;
			for (const key of path) {
				if (typeof current !== "object" || current === null || Array.isArray(current)) return undefined;
				current = current[key];
			}
			return current;
		}

		/**
		 * 容量数字 → 262K / 1M。
		 *
		 * 与宿主 `ui-conversation` 的 `formatTokens` 同一套口径：十进制，≥100 取整。
		 * 不这么写的话，同一个 262144 会在上下文用量表和这里显示成两个数（256K vs 262K）。
		 */
		function formatTokens(value, t) {
			if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return "—";
			const scaled = (candidate) => (candidate >= 100 ? String(Math.round(candidate)) : String(Math.round(candidate * 10) / 10));
			if (value < 1e3) return String(value);
			if (value < 1e6) return t("number.thousand", { value: scaled(value / 1e3) });
			return t("number.million", { value: scaled(value / 1e6) });
		}

		/** 失败信封 → 一行字。 */
		function failureText(error) {
			if (error === undefined || error === null) return "未知错误";
			return typeof error.message === "string" && error.message.length > 0 ? error.message : String(error.code ?? error);
		}

		/**
		 * 在设置视图里定位一个模型条目。
		 *
		 * 写下标必须落在**用户层**数组上：`models` 是整段替换式解析，用户层没有
		 * 这个数组时按解析后的下标写会落到 base 层之外，所以那种情况直接判不可写。
		 * @returns {{index: number, contextWindow?: number, maxTokens?: number, input?: string[]}|undefined}
		 */
		function locateModel(view, providerId, modelId) {
			if (typeof providerId !== "string" || typeof modelId !== "string") return undefined;
			const base = ["providers", providerId, "models"];
			const userModels = readAt(view.user, base);
			const effective = Array.isArray(userModels) ? userModels : readAt(view.value, base);
			if (!Array.isArray(userModels) || !Array.isArray(effective)) return undefined;
			const index = userModels.findIndex((item) => typeof item === "object" && item !== null && item.id === modelId);
			if (index < 0) return undefined;
			const entry = effective[index];
			const contextWindow = typeof entry?.contextWindow === "number" ? entry.contextWindow : undefined;
			const maxTokens = typeof entry?.maxTokens === "number" ? entry.maxTokens : undefined;
			const input = Array.isArray(entry?.input) ? entry.input : undefined;
			return { index, contextWindow, maxTokens, input };
		}

		/**
		 * 写入计划：把当前模型的窗口切到 cap。
		 * maxTokens 只在超过 cap 时跟着压，永远不往上抬。
		 */
		function windowOpsOf(providerId, index, cap, maxTokens) {
			// 下标必须是**字符串**：`settings/mutate` 的 ops schema 是
			// `{op:"set"|"unset", path: string[], value?}`，strict codec 的 path 是
			// `array of string`，塞 number 会被 typert 的 boundary validation 打回
			// （就是那条 `wire field "ops" failed boundary validation`）。
			const path = ["providers", providerId, "models", String(index)];
			const ops = [{ op: "set", path: [...path, "contextWindow"], value: cap }];
			if (typeof maxTokens === "number" && maxTokens > cap) ops.push({ op: "set", path: [...path, "maxTokens"], value: cap });
			return ops;
		}

		/** 「默认」的写入计划：把两个字段都交回去，dsh 用自己的默认窗口。 */
		function defaultOpsOf(providerId, index) {
			const path = ["providers", providerId, "models", String(index)];
			return [
				{ op: "unset", path: [...path, "contextWindow"] },
				{ op: "unset", path: [...path, "maxTokens"] },
			];
		}

		/** 菜单里选中的那一行：不是梯子上的值就原样带着，绝不四舍五入。 */
		function chipValueOf(contextWindow) {
			return typeof contextWindow === "number" ? String(contextWindow) : "default";
		}

		/**
		 * 菜单的全部行（宿主的 Menu 吃 `{ id, label }` 数据行）。
		 * 非梯子上的值（比如官方目录补进来的 1050000）单独列一行，不去改写它。
		 */
		function optionsOf(contextWindow, t) {
			const rows = [{ id: "default", label: t("option.default") }];
			if (typeof contextWindow === "number" && !LADDER.includes(contextWindow)) {
				rows.push({ id: String(contextWindow), label: formatTokens(contextWindow, t) });
			}
			for (const value of LADDER) rows.push({ id: String(value), label: formatTokens(value, t) });
			return rows;
		}

		/**
		 * 当前模型的视觉选项。
		 *
		 * 空数组和不写同义：宿主 `declaredInput` 都当「没表态」，往官方目录、再往
		 * provider 的 `defaultInput` 问下去——所以都算「默认」。写了就看有没有 image。
		 */
		function visionChoiceOf(input) {
			if (!Array.isArray(input) || input.length === 0) return "default";
			return input.includes("image") ? "on" : "off";
		}

		/** 视觉页的全部行。 */
		function visionOptionsOf(t) {
			return ["default", "on", "off"].map((id) => ({ id, label: t(`vision.${id}`) }));
		}

		/** 视觉的写入计划：支持 / 不支持写死 `input`，默认把它交回去。 */
		function visionOpsOf(providerId, index, choice) {
			const path = ["providers", providerId, "models", String(index), "input"];
			const input = VISION_INPUT[choice];
			return input === undefined ? [{ op: "unset", path }] : [{ op: "set", path, value: [...input] }];
		}

		/**
		 * 从会话目录快照里取出当前模型。
		 * 目录是模型选择器与 /model 共用的那一份，两边看到的始终是同一个选择。
		 */
		function currentModelOf(directoryState) {
			const selected = directoryState?.current;
			if (selected === null || typeof selected !== "object") return undefined;
			const providerId = typeof selected.provider === "string" ? selected.provider : undefined;
			const modelId = typeof selected.model === "string" ? selected.model : undefined;
			if (providerId === undefined || modelId === undefined) return undefined;
			let name = modelId;
			for (const group of directoryState.groups ?? []) {
				if (group?.id !== providerId) continue;
				for (const model of group.models ?? []) {
					if (model?.id === modelId && typeof model.name === "string" && model.name.length > 0) name = model.name;
				}
			}
			return { providerId, modelId, name };
		}
		//#endregion

		//#region 设置视图
		const IDLE = { status: "idle" };

		/**
		 * 一份共享的 llm-pi-ai 设置视图。
		 *
		 * 根面板两行和两个 pane 各会拿一份注入，所以 `describe()` 只读一次，
		 * 所有实例订阅同一个快照。
		 */
		function createView(settings) {
			let snapshot = IDLE;
			let inflight = null;
			const listeners = new Set();
			const publish = (next) => {
				snapshot = next;
				for (const listener of [...listeners]) listener();
			};
			const read = async () => {
				try {
					const described = await settings.describe();
					if (!described.ok) throw new Error(failureText(described.error));
					const view = described.value.namespaces.find((item) => item.ns === SETTINGS_NS);
					if (view === undefined) throw new Error(`设置里没有 ${SETTINGS_NS} 这一节`);
					publish({ status: "ready", view, writable: described.value.writable === true });
				} catch (error) {
					publish({ status: "failed", failure: error instanceof Error ? error.message : String(error) });
				}
				return snapshot;
			};
			return {
				subscribe(listener) {
					listeners.add(listener);
					return () => {
						listeners.delete(listener);
					};
				},
				getSnapshot() {
					return snapshot;
				},
				/** 读一次；已经有结果就不重复读。 */
				load() {
					if (inflight !== null) return inflight;
					if (snapshot.status === "ready") return Promise.resolve(snapshot);
					inflight = read().finally(() => {
						inflight = null;
					});
					return inflight;
				},
				/** 强制重读：自己写完盘、或别处改了文档之后。 */
				refresh() {
					if (inflight !== null) return inflight;
					inflight = read().finally(() => {
						inflight = null;
					});
					return inflight;
				},
			};
		}
		//#endregion

		//#region 样式
		/**
		 * 插件那几行的样式。行照抄宿主 `.cell`、选项照抄 `.option` / `.optionCopy` /
		 * `.modelName` / `.check`（ModelSelect.module.css），和宿主自己的两格、推理等级页
		 * 是同一套度量，而不是贴上去的一块。
		 */
		const css = [
			".ec-row{box-sizing:border-box;display:flex;align-items:center;gap:6px;width:auto;min-width:100%;height:34px;padding:0 8px;font-family:inherit;font-size:13px;font-weight:400;line-height:20px;text-align:left;color:var(--dsw-alias-label-primary);background-color:transparent;border:none;border-radius:var(--dsw-radius-md);outline:none;cursor:pointer}",
			"@media (hover:hover){.ec-row:not(:disabled):hover{background-color:var(--dsw-alias-interactive-bg-hover)}}",
			".ec-row:focus-visible{background-color:var(--dsw-alias-interactive-bg-hover)}",
			".ec-row:disabled{color:var(--dsw-alias-label-dimmed);cursor:default}",
			".ec-row-label{flex:0 0 auto;white-space:nowrap}",
			".ec-row-value{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}",
			".ec-row-chevron{flex:0 0 auto;width:12px;height:12px;color:var(--dsw-alias-label-tertiary)}",
			".ec-option{box-sizing:border-box;width:auto;min-width:100%;min-height:34px;margin:0;padding:5px 7px;gap:6px;display:flex;align-items:center;border-radius:var(--dsw-radius-md);background-color:transparent;border:none;outline:none;color:inherit;font-family:inherit;font-size:13px;text-align:left;cursor:pointer}",
			"@media (hover:hover){.ec-option:not(:disabled):hover{background-color:var(--dsw-alias-interactive-bg-hover)}}",
			".ec-option:focus-visible{background-color:var(--dsw-alias-interactive-bg-hover)}",
			".ec-option:disabled{color:var(--dsw-alias-label-dimmed);cursor:default}",
			".ec-option-copy{flex:1;min-width:0;display:flex;flex-direction:column}",
			".ec-option-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;font-weight:400;line-height:18px}",
			".ec-option-check{flex:0 0 14px;display:grid;place-items:center;color:var(--dsw-alias-label-primary)}",
			".ec-option-check svg{width:14px;height:14px}",
		].join("");

		const TAG = "dsh-better-model-selector/window.css";
		if (typeof document !== "undefined" && document.querySelector(`style[data-plugin-css=${JSON.stringify(TAG)}]`) === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "dsh-better-model-selector";
			tag.dataset.pluginCss = TAG;
			tag.textContent = css;
			document.head.appendChild(tag);
		}
		//#endregion

		//#region 订阅与行描述
		/** 同一 store 的 subscribe 包装只建一次，别让 uSES 每轮重订阅。 */
		const subscriptions = new WeakMap();
		const snapshots = new WeakMap();

		function subscribeOf(store) {
			if (typeof store?.subscribe !== "function") return () => () => {};
			let fn = subscriptions.get(store);
			if (fn === undefined) {
				fn = (listener) => store.subscribe(listener);
				subscriptions.set(store, fn);
			}
			return fn;
		}

		function snapshotOf(store) {
			if (typeof store?.getSnapshot !== "function") return () => undefined;
			let get = snapshots.get(store);
			if (get === undefined) {
				get = () => store.getSnapshot();
				snapshots.set(store, get);
			}
			return get;
		}

		/** 两个快照源：共享设置视图 + 当前会话的模型目录。 */
		function useStateSources(props) {
			const viewState = react.useSyncExternalStore(subscribeOf(props.view), snapshotOf(props.view));
			const directoryState = react.useSyncExternalStore(subscribeOf(props.directory), snapshotOf(props.directory));
			return { viewState, current: currentModelOf(directoryState) };
		}

		const ROW_SPECS = {
			window: {
				paneKey: PANE_WINDOW,
				labelKey: "row.label",
				ariaKey: "option.aria",
				unwritableKey: "option.unwritable",
				readonlyKey: "option.readonly",
			},
			vision: {
				paneKey: PANE_VISION,
				labelKey: "vision.label",
				ariaKey: "vision.aria",
				unwritableKey: "vision.unwritable",
				readonlyKey: "vision.readonly",
			},
		};
		//#endregion

		//#region 组件
		/**
		 * 根面板上的那一行：`button[role="menuitem"]`。
		 * 宿主用 `data-model-menu-pane` 把按 Escape 退回来的焦点还给它。
		 */
		function rowOf(kind) {
			const spec = ROW_SPECS[kind];
			return function ModelOptionRow(props) {
				const { viewState, current } = useStateSources(props);
				react.useEffect(() => {
					props.view.load();
				}, [props.view]);

				const t = props.t;
				const ready = viewState?.status === "ready" || (viewState?.status === "loading" && viewState.view !== undefined);
				const blocked = viewState?.status === "failed" ? viewState.failure : undefined;
				const located = ready && current !== undefined ? locateModel(viewState.view, current.providerId, current.modelId) : undefined;
				const label = t(spec.labelKey);
				let value;
				if (kind === "window") {
					const size = located?.contextWindow;
					value = !ready ? "—" : size === undefined ? t("option.unset") : formatTokens(size, t);
				} else {
					const vision = visionChoiceOf(located?.input);
					value = !ready ? "—" : t(`vision.${vision}`);
				}
				const canWrite = ready && viewState.writable === true && located !== undefined;
				const reason = blocked ?? (located === undefined ? t(spec.unwritableKey) : t(spec.readonlyKey));
				const parts = [e("span", { className: "ec-row-label" }, label), e("span", { className: "ec-row-value" }, value)];

				// 改不了就只摆一行字：宿主的规矩是不适用就不给可点的东西。
				if (!canWrite || props.locked === true) {
					return e(
						"button",
						{
							type: "button",
							role: "menuitem",
							className: "ec-row",
							"data-row-id": kind,
							"data-model-menu-pane": spec.paneKey,
							disabled: true,
							title: canWrite ? undefined : reason,
						},
						...parts,
					);
				}
				return e(
					"button",
					{
						type: "button",
						role: "menuitem",
						className: "ec-row",
						"data-row-id": kind,
						"data-model-menu-pane": spec.paneKey,
						"aria-label": t(spec.ariaKey, { model: current?.name ?? "", value }),
						onClick: () => {
							props.openPane({ key: spec.paneKey, title: label });
						},
					},
					...parts,
					e(ui.IconChevronRightOutlineRegular, { className: "ec-row-chevron" }),
				);
			};
		}

		/**
		 * 点开那一行后的整页选项。
		 * 进入/退出、焦点、Escape、Shift+Tab、Tab、上下键都归宿主管；这里只管写。
		 */
		function paneOf(kind) {
			return function ModelOptionPane(props) {
				const { viewState, current } = useStateSources(props);
				react.useEffect(() => {
					props.view.load();
				}, [props.view]);
				const [busy, setBusy] = react.useState(false);

				const t = props.t;
				const ready = viewState?.status === "ready" || (viewState?.status === "loading" && viewState.view !== undefined);
				const located = ready && current !== undefined ? locateModel(viewState.view, current.providerId, current.modelId) : undefined;
				const canWrite = ready && viewState.writable === true && located !== undefined;
				const disabled = busy || props.locked === true || !canWrite;
				const selectedId = kind === "window" ? chipValueOf(located?.contextWindow) : visionChoiceOf(located?.input);
				const options = kind === "window" ? optionsOf(located?.contextWindow, t) : visionOptionsOf(t);

				const choose = async (optionId) => {
					if (!canWrite || busy || props.locked === true || located === undefined || current === undefined) return;
					const ops =
						kind === "window"
							? optionId === "default"
								? defaultOpsOf(current.providerId, located.index)
								: windowOpsOf(current.providerId, located.index, Number(optionId), located.maxTokens)
							: visionOpsOf(current.providerId, located.index, optionId);
					setBusy(true);
					try {
						const written = await props.settings.mutate(SETTINGS_NS, ops, viewState.view.revision);
						if (!written.ok) throw new Error(failureText(written.error));
						// 成功就收起菜单，和宿主选模型 / 推理等级一致。
						if (typeof props.dismiss === "function") props.dismiss();
						await props.view.refresh();
					} catch (error) {
						if (typeof props.reportFailure === "function") {
							props.reportFailure(t("option.failed", { message: error instanceof Error ? error.message : String(error) }));
						}
					} finally {
						setBusy(false);
					}
				};

				return options.map((option) =>
					e(
						"button",
						{
							key: option.id,
							type: "button",
							className: "ec-option",
							role: "menuitemradio",
							"aria-checked": option.id === selectedId,
							"data-option-id": option.id,
							disabled,
							autoFocus: option.id === selectedId && !disabled,
							onClick: () => {
								void choose(option.id);
							},
						},
						e("span", { className: "ec-option-copy" }, e("span", { className: "ec-option-name" }, option.label)),
						e("span", { className: "ec-option-check" }, option.id === selectedId ? e(ui.IconCheckOutlineRegular) : null),
					),
				);
			};
		}

		const WindowRow = rowOf("window");
		const VisionRow = rowOf("vision");
		const WindowPane = paneOf("window");
		const VisionPane = paneOf("vision");
		//#endregion

		const inject = ["slots", "locale", "remote", "remote:settings"];

		/** 注册一个座位下的若干贡献；失败只写日志、回滚已注册项，不把异常扔给宿主。 */
		function registerInto(scope, seat, entries, business) {
			const disposers = [];
			try {
				for (const entry of entries) {
					disposers.push(scope.slots.register({ name: seat, ...entry.options, locale: LOCALE_NS, inject: business }, entry.component));
				}
			} catch (error) {
				for (const dispose of disposers) {
					try {
						dispose();
					} catch {}
				}
				try {
					console.error(`[better-selector] 注册 ${seat} 失败`, error);
				} catch {}
				return () => {};
			}
			return () => {
				for (const dispose of disposers) {
					try {
						dispose();
					} catch {}
				}
			};
		}

		/** 客户端插件体：把「上下文长度」「视觉」接到模型选择器的官方扩展点上。 */
		function apply(ctx) {
			const settings = ctx.get("remote").settings;
			const view = createView(settings);

			ctx.effect(() => {
				try {
					return ctx.locale.register(LOCALE_NS, { zh, en });
				} catch (error) {
					try {
						console.error("[better-selector] 字典注册失败", error);
					} catch {}
					return () => {};
				}
			}, "better-selector: dictionaries");

			ctx.effect(() => {
				try {
					return ctx.remote.$on("settings/document-updated", (ns) => {
						if (ns === SETTINGS_NS) view.refresh();
					});
				} catch {
					return () => {};
				}
			}, "better-selector: settings document events");

			ctx.inject(["slots", "modelDirectories"], (scope) => {
				const models = scope.modelDirectories;
				const business = (sessionId) => ({
					settings,
					view,
					directory: models.directoryFor(sessionId).store,
				});

				scope.slots.inject(OPTIONS_SEAT, () =>
					registerInto(
						scope,
						OPTIONS_SEAT,
						[
							{ options: { id: PANE_WINDOW, order: 0 }, component: WindowRow },
							{ options: { id: PANE_VISION, order: 1 }, component: VisionRow },
						],
						business,
					),
				);

				scope.slots.inject(PANE_SEAT, () =>
					registerInto(
						scope,
						PANE_SEAT,
						[
							{ options: { key: PANE_WINDOW }, component: WindowPane },
							{ options: { key: PANE_VISION }, component: VisionPane },
						],
						business,
					),
				);
			});
		}

		exports.apply = apply;
		exports.inject = inject;
		/** 纯函数与组件出口，只给测试用；宿主侧不消费。 */
		exports.__test = {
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
			currentModelOf,
			LADDER,
			VISION_INPUT,
			OPTIONS_SEAT,
			PANE_SEAT,
			PANE_WINDOW,
			PANE_VISION,
			LOCALE_NS,
			SETTINGS_NS,
			zh,
			en,
		};
		return module.exports;
	},
});
