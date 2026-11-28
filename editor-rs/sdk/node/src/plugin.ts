// The plugin object, its state and the editor client. No I/O here: the host hands each plugin a transport.
import { handlersOf, type EventKind, type UiNode } from "./ui.ts";

export const SDK_VERSION = "0.1.0";

export type ErrorCode = "unknown-method" | "bad-params" | "not-found" | "denied" | "plugin-error" | "timeout" | "unavailable";

/** An error answer from the editor or from another plugin. */
export class BusError extends Error {
  code: ErrorCode | string;
  constructor(code: ErrorCode | string, message = "") {
    super(message || code);
    this.name = "BusError";
    this.code = code;
  }
}

export interface EntitySummary { id: number | string; name: string; components: string[] }
export interface Entity {
  id: number | string;
  name: string;
  position: [number, number, number];
  components: Record<string, Record<string, unknown>>;
}
export type EntityId = number | string;

export interface SceneChange {
  name?: string;
  position?: [number, number, number];
  component?: string;
  field?: string;
  value?: unknown;
}

export interface Manifest {
  id: string;
  name?: string;
  version?: string;
  entry?: string;
  capabilities?: string[];
  views?: { id: string; title?: string; dock?: string }[];
  commands?: { id: string; title?: string }[];
  provides?: { service: string; methods?: string[] }[];
  uses?: string[];
  [key: string]: unknown;
}

/** How a plugin reaches the editor. The host provides it. */
export interface Transport {
  request(method: string, params: Record<string, unknown>): Promise<unknown>;
  notify(method: string, params: Record<string, unknown>): void;
}

type Awaitable<T> = T | Promise<T>;
export type ViewRender = (editor: Editor) => Awaitable<UiNode>;
export type EventHandler = (value: any) => Awaitable<void>;
export type ServiceMethods = Record<string, (params: any) => unknown>;

/** The plugin's side of the bus: `plugin.editor`. Every call is a promise; the host keeps serving while it waits. */
export class Editor {
  #plugin: Plugin;
  constructor(plugin: Plugin) { this.#plugin = plugin; }

  readonly log = {
    info: (...text: unknown[]) => this.notify("log.write", { level: "info", text: text.map(String).join(" ") }),
    warn: (...text: unknown[]) => this.notify("log.write", { level: "warn", text: text.map(String).join(" ") }),
    error: (...text: unknown[]) => this.notify("log.write", { level: "error", text: text.map(String).join(" ") }),
  };

  /** Needs the `scene.read` capability (`scene.write` for `set`) in plugin.json. */
  readonly scene = {
    entities: async (): Promise<EntitySummary[]> => ((await this.request("scene.entities")) as { entities: EntitySummary[] }).entities,
    get: (entity: EntityId): Promise<Entity> => this.request("scene.get", { entity }) as Promise<Entity>,
    /** One undoable step: rename, move, or set one field of one component. */
    set: async (entity: EntityId, change: SceneChange): Promise<void> => { await this.request("scene.set", { entity, ...change }); },
  };

  readonly selection = {
    get: async (): Promise<EntityId[]> => ((await this.request("selection.get")) as { entities: EntityId[] }).entities,
    set: async (entities: EntityId[]): Promise<void> => { await this.request("selection.set", { entities }); },
  };

  readonly commands = {
    run: async (command: string): Promise<void> => { await this.request("commands.run", { command }); },
  };

  /** Any editor method by name (for methods newer than this SDK). Rejects with a BusError. */
  request(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    return this.#plugin._transport.request(method, { ...params, plugin: this.#plugin.id });
  }

  notify(method: string, params: Record<string, unknown> = {}): void {
    this.#plugin._transport.notify(method, { ...params, plugin: this.#plugin.id });
  }

  /** Call a service of another plugin, in any language (it must be listed in `uses` in plugin.json). */
  call<R = unknown>(service: string, method: string, params: Record<string, unknown> = {}): Promise<R> {
    return this.request("bus.call", { service, method, params }) as Promise<R>;
  }

  publish(topic: string, data: unknown = null): void {
    this.notify("bus.publish", { topic, data });
  }

  async subscribe(topic: string, handler: (data: any) => Awaitable<void>): Promise<void> {
    this.#plugin.subscribe(topic, handler);
    await this.request("bus.subscribe", { topic });
  }

  /** Ask the editor to render a view again (all of the plugin's views without an argument). */
  invalidate(view?: string): void {
    for (const id of view ? [view] : this.#plugin._viewIds()) this.notify("ui.invalidate", { view: id });
  }
}

const unbound: Transport = {
  request: () => Promise.reject(new BusError("unavailable", "the plugin is not connected to an editor")),
  notify: () => {},
};

/** One editor plugin. The host creates it and passes it to the function given to `definePlugin`. */
export class Plugin {
  readonly id: string;
  readonly manifest: Manifest;
  readonly dir: string;
  readonly editor: Editor;
  /** @internal */ _transport: Transport;
  #views = new Map<string, ViewRender>();
  #inline = new Map<string, Map<string, EventHandler>>();
  #handlers = new Map<string, EventHandler>();
  #commands = new Map<string, () => Awaitable<void>>();
  #services = new Map<string, ServiceMethods>();
  #subscriptions = new Map<string, ((data: any) => Awaitable<void>)[]>();
  #state: Record<string, unknown> | null = null;
  #dirty = false;
  #save: (() => unknown) | null = null;
  #restore: ((state: any) => Awaitable<void>) | null = null;

  constructor(info: { id: string; manifest?: Manifest; dir?: string }, transport: Transport = unbound) {
    this.id = info.id;
    this.manifest = info.manifest ?? { id: info.id };
    this.dir = info.dir ?? "";
    this._transport = transport;
    this.editor = new Editor(this);
  }

  /** `const state = plugin.state({ count: 0 })`: saved before a hot reload and restored after it, automatically.
   * Assigning a member marks the plugin's views for a re-render. */
  state<T extends Record<string, unknown>>(defaults: T): T {
    this.#state = { ...defaults };
    return new Proxy(this.#state, {
      set: (target, key, value) => { (target as any)[key] = value; this.#dirty = true; return true; },
      deleteProperty: (target, key) => { delete (target as any)[key]; this.#dirty = true; return true; },
    }) as T;
  }

  /** A view listed in plugin.json: a function from the plugin's state to a UI tree. */
  view(id: string, render: ViewRender): this { this.#views.set(id, render); return this; }

  /** Handle the events of the node with that id (any kind, or only `kind`). */
  on(nodeId: string, handler: EventHandler, kind?: EventKind): this {
    this.#handlers.set(nodeId + "\n" + (kind ?? ""), handler);
    return this;
  }

  /** A command listed in plugin.json. */
  command(id: string, run: () => Awaitable<void>): this { this.#commands.set(id, run); return this; }

  /** Provide a service to every plugin on the bus (list it in `provides` in plugin.json). Each method takes the
   * caller's params object and returns a JSON value (or a promise of one). */
  service(name: string, methods: ServiceMethods): this {
    this.#services.set(name, { ...this.#services.get(name), ...methods });
    return this;
  }

  /** Listen to a topic: `scene.changed`, `selection.changed`, or a plugin's own (`my-plugin/something`). */
  subscribe(topic: string, handler: (data: any) => Awaitable<void>): this {
    const list = this.#subscriptions.get(topic) ?? [];
    list.push(handler);
    this.#subscriptions.set(topic, list);
    return this;
  }

  /** Return any JSON value to keep across a hot reload (instead of `plugin.state`). */
  saveState(save: () => unknown): this { this.#save = save; return this; }
  /** Receives what `saveState` returned. */
  restoreState(restore: (state: any) => Awaitable<void>): this { this.#restore = restore; return this; }

  /** @internal */ _viewIds(): string[] { return [...this.#views.keys()]; }
  /** @internal */ _topics(): string[] { return [...this.#subscriptions.keys()]; }

  /** @internal The host calls this with the protocol's `plugin.*` methods. */
  async _handle(method: string, params: Record<string, any>): Promise<unknown> {
    switch (method) {
      case "plugin.render":
        return { tree: await this.#render(params.view) };
      case "plugin.saveState":
        return { state: this.#save ? await this.#save() : this.#state ? { ...this.#state } : null };
      case "plugin.restoreState":
        if (this.#restore) await this.#restore(params.state);
        else if (this.#state && params.state && typeof params.state === "object") Object.assign(this.#state, params.state);
        this.#dirty = false;
        return {};
    }
    this.#dirty = false;
    let result: unknown = {};
    let skip: string | undefined;
    switch (method) {
      case "plugin.event":
        skip = params.view;
        await this.#event(params.view, params.id, params.kind, params.value);
        break;
      case "plugin.command": {
        const run = this.#commands.get(params.command);
        if (!run) throw new BusError("not-found", `plugin ${this.id} has no command "${params.command}"`);
        await run();
        break;
      }
      case "plugin.call": {
        const service = this.#services.get(params.service);
        if (!service) throw new BusError("not-found", `plugin ${this.id} does not provide "${params.service}"`);
        if (!Object.hasOwn(service, params.method)) throw new BusError("unknown-method", `${params.service} has no method "${params.method}"`);
        result = (await service[params.method](params.params ?? {})) ?? null;
        break;
      }
      case "plugin.notify":
        for (const handler of this.#subscriptions.get(params.topic) ?? []) await handler(params.data);
        break;
      default:
        throw new BusError("unknown-method", method);
    }
    if (this.#dirty) {      // the state changed: draw the views again (the editor redraws an event's own view itself)
      this.#dirty = false;
      for (const view of this.#views.keys()) if (view !== skip) this.editor.notify("ui.invalidate", { view });
    }
    return result;
  }

  async #render(view: string): Promise<UiNode> {
    const render = this.#views.get(view);
    if (!render) throw new BusError("not-found", `plugin ${this.id} has no view "${view}"`);
    const tree = await render(this.editor);
    if (!tree || typeof tree !== "object" || typeof tree.t !== "string") throw new TypeError(`view "${view}" must return a ui node`);
    const inline = new Map<string, EventHandler>();
    collect(tree, inline);
    this.#inline.set(view, inline);
    return tree;
  }

  async #event(view: string, nodeId: string, kind: string, value: unknown): Promise<void> {
    if (this.#views.has(view) && !this.#inline.has(view)) await this.#render(view);   // fresh code: learn its inline handlers
    const handler = this.#inline.get(view)?.get(nodeId + "\n" + kind) ?? this.#handlers.get(nodeId + "\n" + kind) ?? this.#handlers.get(nodeId + "\n");
    if (handler) await handler(value);
  }
}

function collect(tree: UiNode, into: Map<string, EventHandler>): void {
  const handlers = handlersOf(tree);
  if (handlers && typeof tree.id === "string") for (const [kind, fn] of Object.entries(handlers)) into.set(tree.id + "\n" + kind, fn);
  if (Array.isArray(tree.children)) for (const child of tree.children) collect(child, into);
}

export const DEFINITION: unique symbol = Symbol.for("agpu.plugin");

export interface PluginDefinition {
  [DEFINITION]: true;
  setup(plugin: Plugin): void | Promise<void>;
}

/** The default export of a plugin's entry file: `export default definePlugin((plugin) => { ... })`. */
export function definePlugin(setup: (plugin: Plugin) => void | Promise<void>): PluginDefinition {
  return { [DEFINITION]: true, setup };
}
