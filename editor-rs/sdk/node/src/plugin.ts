/// <reference types="node" />
// The plugin object, its state and the editor client. The host hands each plugin a transport.
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import * as path from "node:path";
import { BusError } from "./errors.ts";
import { handlersOf, type EventKind, type UiNode } from "./ui.ts";
import { registerImporter, registerSource, report, type AssetsState, type Importer, type ImporterDefinition, type Job, type Source, type SourceDefinition } from "./assets.ts";

export { BusError, ERROR_CODES, type ErrorCode } from "./errors.ts";

export const SDK_VERSION = "0.2.0";

// The editor's own topics (`subscribe`); plugin topics are anything containing a `/`.
export const SCENE_CHANGED = "scene.changed";
export const SELECTION_CHANGED = "selection.changed";
export const SCENE_SAVED = "scene.saved";
export const ASSETS_CHANGED = "assets.changed";
/** Published by the asset registry for every import, restore, re-import and browse. */
export const ASSETS_PROGRESS = "assets/progress";

/** What each known topic carries; `subscribe` types its handler from this. */
export interface Topics {
  "scene.changed": { entity?: EntityId; plugin?: string; what?: string; [more: string]: unknown };
  "selection.changed": { entities: EntityId[] };
  "scene.saved": { path: string; plugin?: string };
  "assets.changed": { changes: { path: string; kind: "added" | "modified" | "removed" }[]; total: number };
  "assets/progress": {
    op: "import" | "restore" | "reimport" | "browse"; source: string; item?: string;
    stage: "describe" | "fetch" | "import" | "write" | "done" | "failed"; done: number; total: number; message?: string;
  };
}

export type EntityId = number | string;
export type Runs = "GPU" | "CPU" | "Mixed" | "?";
export interface EntitySummary { id: EntityId; name: string; components: string[] }
export interface Entity {
  id: EntityId;
  name: string;
  position: [number, number, number];
  /** The first component of each type (v0). */
  components: Record<string, Record<string, unknown>>;
  rotation?: [number, number, number, number];
  scale?: [number, number, number];
  mesh?: string;
  material?: string;
  visible?: boolean;
  /** Every component in order (v0.1). */
  list?: { index: number; type: string; ordinal: number; enabled: boolean; values: Record<string, unknown> }[];
  [more: string]: unknown;
}

export interface SceneChange {
  name?: string;
  position?: [number, number, number];
  component?: string;
  /** Which instance of `component`'s type, 0 = the first. */
  ordinal?: number;
  field?: string;
  value?: unknown;
}

/** One component of an entity, as `scene.components` lists it. */
export interface ComponentInfo {
  index: number; type: string; ordinal: number; enabled: boolean; title: string; runs: Runs;
  /** The authored values, the type's default where nothing is authored. */
  values: Record<string, unknown>;
}
export interface ComponentField {
  name: string; type: string; kind: "property" | "state"; default: unknown; title: string;
  min?: number; max?: number; step?: number; color?: boolean; group?: string; description?: string;
}
/** One component type of the project's `Code/` (or a built-in). */
export interface ComponentType {
  type: string; title: string; category: string; runs: Runs; description: string; file: string;
  events: unknown[]; fields: ComponentField[];
}
/** How a component of an entity is addressed: its index in the entity's list, or its type with an ordinal (which
 * instance of that type, 0 = the first). A bare number is an index, a bare string a type. */
export type ComponentRef = number | string | { index: number } | { type: string; ordinal?: number };
export const ComponentRef = {
  at: (index: number): ComponentRef => ({ index }),
  of: (type: string, ordinal = 0): ComponentRef => ({ type, ordinal }),
};

export interface CreateEntity {
  name?: string;
  /** A mesh of the scene or a primitive: `box`, `sphere`, `capsule`, `cylinder`, `plane`. */
  mesh?: string;
  material?: string;
  position?: [number, number, number];
  /** A quaternion x, y, z, w. */
  rotation?: [number, number, number, number];
  scale?: [number, number, number];
  /** `[{ type: "Spinner", Speed: 90 }]` */
  components?: ({ type: string } & Record<string, unknown>)[];
}
export interface SaveResult { saved: boolean; path?: string }
export interface DirtyState { dirty: boolean; unsavedEdits: number; readOnly: boolean }

export type AssetType = "folder" | "scene" | "component" | "model" | "mesh" | "material" | "texture" | "sound" | "shader" | "plugin" | "font" | "project" | "text" | "other";
export interface AssetQuery { type?: AssetType; folder?: string; query?: string; limit?: number; hidden?: boolean }
export interface AssetEntry {
  path: string; name: string; type: AssetType; size: number;
  /** Seconds since 1970. */
  modified: number;
  usedBy: number; runs?: Runs; title?: string;
}
export interface AssetDetails extends AssetEntry {
  usedByList: { from: string; via: string; scene?: string; entity?: EntityId; name?: string }[];
  scene?: { entities: number; meshes: number; materials: number; start?: unknown };
  subAssets?: unknown[];
  component?: { type: string; runs: Runs; summary?: string };
  plugin?: { name: string; ecosystem: string; version?: string; views?: unknown; services?: unknown; commands?: unknown };
  definition?: unknown;
  [more: string]: unknown;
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
  assetSources?: Record<string, unknown>[];
  importers?: Record<string, unknown>[];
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
export interface CallJobOptions {
  /** The job this code itself runs in: the other side's progress is passed on to it and its cancel is forwarded. */
  job?: Job;
  /** Seconds; default 600. */
  timeout?: number;
}

function defined(params: Record<string, unknown>): Record<string, unknown> {
  const kept: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null) kept[key] = value;
  return kept;
}

function componentParams(entity: EntityId, component: ComponentRef): Record<string, unknown> {
  if (typeof component === "number") return { entity, index: component };
  if (typeof component === "string") return { entity, type: component };
  if (component && typeof component === "object") {
    if ("index" in component && typeof component.index === "number") return { entity, index: component.index };
    if ("type" in component && typeof component.type === "string") {
      return component.ordinal ? { entity, type: component.type, ordinal: component.ordinal } : { entity, type: component.type };
    }
  }
  throw new BusError("bad-params", `component: an index (number) or a type name (string), got ${JSON.stringify(component)}`);
}

function argument(value: unknown): string {
  if (typeof value === "boolean") return value ? "true" : "false";
  if (value !== null && typeof value === "object") return JSON.stringify(value);
  return String(value);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The plugin's side of the bus: `plugin.editor`. Every call is a promise; the host keeps serving while it waits. */
export class Editor {
  #plugin: Plugin;
  constructor(plugin: Plugin) { this.#plugin = plugin; }

  readonly log = {
    info: (...text: unknown[]) => this.notify("log.write", { level: "info", text: text.map(String).join(" ") }),
    warn: (...text: unknown[]) => this.notify("log.write", { level: "warn", text: text.map(String).join(" ") }),
    error: (...text: unknown[]) => this.notify("log.write", { level: "error", text: text.map(String).join(" ") }),
  };

  /** Needs the `scene.read` capability (`scene.write` for everything that edits) in plugin.json. Every edit is one
   * undo step, applies to the running game and stays unsaved until `save()`. */
  readonly scene = {
    entities: async (): Promise<EntitySummary[]> => ((await this.request("scene.entities")) as { entities: EntitySummary[] }).entities,
    get: (entity: EntityId): Promise<Entity> => this.request("scene.get", { entity }) as Promise<Entity>,
    /** One undoable step: rename, move, or set one field of one component. */
    set: async (entity: EntityId, change: SceneChange): Promise<void> => { await this.request("scene.set", { entity, ...change }); },

    /** Every component of an entity, in order. */
    components: async (entity: EntityId): Promise<ComponentInfo[]> =>
      ((await this.request("scene.components", { entity })) as { components: ComponentInfo[] }).components,
    /** Every component type of the project. */
    componentTypes: async (): Promise<ComponentType[]> => ((await this.request("scene.componentTypes")) as { types: ComponentType[] }).types,
    /** Resolves to the new component's index in the entity's list. */
    addComponent: async (entity: EntityId, type: string, values?: Record<string, unknown> | null, index?: number): Promise<number> => {
      const params: Record<string, unknown> = { entity, type };
      if (values && Object.keys(values).length) params.values = values;
      if (index !== undefined && index !== null) params.index = index;
      return ((await this.request("scene.addComponent", params)) as { index: number }).index;
    },
    removeComponent: async (entity: EntityId, component: ComponentRef): Promise<void> => {
      await this.request("scene.removeComponent", componentParams(entity, component));
    },
    /** `setComponent(3, "Spinner", "Speed", 480)`, or several at once: `setComponent(3, 0, { Speed: 1, enabled: false })`.
     * The field `"enabled"` turns the component on / off. */
    setComponent: async (entity: EntityId, component: ComponentRef, field: string | Record<string, unknown>, value?: unknown): Promise<void> => {
      const params = componentParams(entity, component);
      if (typeof field === "string") { params.field = field; params.value = value; } else params.values = field;
      await this.request("scene.setComponent", params);
    },
    moveComponent: async (entity: EntityId, index: number, to: number): Promise<void> => {
      await this.request("scene.moveComponent", { entity, index, to });
    },
    /** Resolves to the new entity's id. */
    createEntity: async (entity: CreateEntity = {}): Promise<EntityId> =>
      ((await this.request("scene.createEntity", defined(entity as Record<string, unknown>))) as { id: EntityId }).id,
    /** One entity id, or several. */
    deleteEntity: async (entity: EntityId | readonly EntityId[]): Promise<void> => {
      await this.request("scene.deleteEntity", Array.isArray(entity) ? { entities: [...entity] } : { entity });
    },
    /** Resolves to the copy's id. */
    duplicateEntity: async (entity: EntityId): Promise<EntityId> => ((await this.request("scene.duplicateEntity", { entity })) as { id: EntityId }).id,
    /** Write the scene file (`saved` is false when the file already says the same). */
    save: (): Promise<SaveResult> => this.request("scene.save") as Promise<SaveResult>,
    isDirty: (): Promise<DirtyState> => this.request("scene.isDirty") as Promise<DirtyState>,
  };

  readonly selection = {
    get: async (): Promise<EntityId[]> => ((await this.request("selection.get")) as { entities: EntityId[] }).entities,
    set: async (entities: readonly EntityId[]): Promise<void> => { await this.request("selection.set", { entities: [...entities] }); },
  };

  /** The project's files as the asset browser sees them. Needs the `assets.read` capability in plugin.json. */
  readonly assets = {
    list: (query: AssetQuery = {}): Promise<{ assets: AssetEntry[]; total: number }> =>
      this.request("assets.list", defined(query as Record<string, unknown>)) as Promise<{ assets: AssetEntry[]; total: number }>,
    /** One asset by its project-relative path; rejects with `not-found` otherwise. */
    get: (assetPath: string): Promise<AssetDetails> => this.request("assets.get", { path: assetPath }) as Promise<AssetDetails>,
  };

  readonly commands = {
    /** A plugin's command by its id, or one of the editor's own with its arguments after the id:
     * `run("component.set", 2, "Spinner", "Speed", 480)` (the same as `run("component.set 2 Spinner Speed 480")`). */
    run: async (command: string, ...args: unknown[]): Promise<void> => {
      await this.request("commands.run", { command: [command, ...args.map(argument)].join(" ") });
    },
  };

  /** Any editor method by name (for methods newer than this SDK); the raw JSON answer. Rejects with a BusError. */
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

  /** Call a method of another plugin that may answer `{pending: true, job}` (an asset source's `fetch`, an
   * importer's `import`) and wait for its result as the registry does: poll until it is done. */
  async callJob<R = unknown>(service: string, method: string, params: Record<string, unknown> = {}, options: CallJobOptions = {}): Promise<R> {
    const answer = await this.call<any>(service, method, params);
    if (!(answer && typeof answer === "object" && answer.pending === true)) return answer as R;
    const { job, timeout = 600 } = options;
    const theirs = answer.job;
    const started = Date.now();
    const stop = async () => { try { await this.call(service, "cancel", { job: theirs }); } catch { /* it is gone already */ } };
    for (let pause = 100; ; ) {
      if (job?.cancelled()) {
        await stop();
        throw new BusError("cancelled", "the job was cancelled");
      }
      if (Date.now() - started > timeout * 1000) {
        await stop();
        throw new BusError("timeout", `${service}.${method} did not finish in ${timeout} s`);
      }
      await sleep(pause);
      if (Date.now() - started > 2000) pause = 500;
      const polled = await this.call<any>(service, "poll", { job: theirs });
      if (polled?.done) return polled.result as R;
      const progress = polled?.progress;
      if (job && progress && !job.cancelled()) job.progress(progress.done ?? 0, progress.total ?? 0, progress.message);
    }
  }

  publish(topic: string, data: unknown = null): void {
    this.notify("bus.publish", { topic, data });
  }

  subscribe<K extends keyof Topics>(topic: K, handler: (data: Topics[K]) => Awaitable<void>): Promise<void>;
  subscribe(topic: string, handler: (data: any) => Awaitable<void>): Promise<void>;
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
  /** The id on the bus; a library's plugin is `<library>/<plugin.json id>`. */
  readonly id: string;
  readonly manifest: Manifest;
  readonly dir: string;
  readonly editor: Editor;
  /** @internal */ _transport: Transport;
  /** @internal The sources, importers and jobs registered on this plugin (assets.ts). */ _assets: AssetsState | null = null;
  #project: string | null;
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

  constructor(info: { id: string; manifest?: Manifest; dir?: string; project?: string | null }, transport: Transport = unbound) {
    this.id = info.id;
    this.manifest = info.manifest ?? { id: info.id };
    this.dir = info.dir ?? "";
    this.#project = info.project || null;
    this._transport = transport;
    this.editor = new Editor(this);
  }

  // ---- where the plugin lives ----

  /** The open project's folder (absolute), or null outside an editor. */
  get project(): string | null { return this.#project || process.env.AGPU_PROJECT || null; }

  /** The library this plugin came with (its id on the bus is `<library>/<local id>`), or null for a plugin of the
   * project itself. */
  get library(): string | null {
    const cut = this.id.lastIndexOf("/");
    return cut < 0 ? null : this.id.slice(0, cut);
  }

  /** The id as plugin.json says it, without the library. */
  get localId(): string { return this.id.slice(this.id.lastIndexOf("/") + 1); }

  /** A folder of this plugin's own inside the project, `<project>/.sgpu/plugins/<plugin id>/` (made on first use,
   * ignored by version control, safe to delete): for files too big for a message, downloads, indexes. */
  get cacheDir(): string {
    const base = this.project ?? path.join(homedir(), ".cache", "agpu", "detached");
    const parts = this.id.split("/").map((part) => part.replace(/[^A-Za-z0-9._-]/g, "_") || "_");
    const made = path.join(base, ".sgpu", "plugins", ...parts);
    mkdirSync(made, { recursive: true });
    return made;
  }

  /** A project-relative path made absolute (an absolute one is returned as it is). */
  projectPath(...parts: string[]): string {
    const joined = parts.length ? path.join(...parts) : "";
    if (path.isAbsolute(joined) || !this.project) return joined;
    return path.join(this.project, joined);
  }

  // ---- what a plugin author registers ----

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

  /** Listen to a topic: an editor topic (`SCENE_CHANGED`, `SELECTION_CHANGED`, `SCENE_SAVED`, `ASSETS_CHANGED`), or
   * a plugin's own (`my-plugin/something`; `ASSETS_PROGRESS` is the registry's). */
  subscribe<K extends keyof Topics>(topic: K, handler: (data: Topics[K]) => Awaitable<void>): this;
  subscribe(topic: string, handler: (data: any) => Awaitable<void>): this;
  subscribe(topic: string, handler: (data: any) => Awaitable<void>): this {
    const list = this.#subscriptions.get(topic) ?? [];
    list.push(handler);
    this.#subscriptions.set(topic, list);
    return this;
  }

  /** Offer an asset source kind: an instance or a subclass of `assets.Source`, or a plain object with `kind` and
   * the hooks (`items`, `fetchItem`, ...). Resolves to the `Source` that serves it. */
  source(source: Source | (new () => Source) | (SourceDefinition & ThisType<Source & SourceDefinition>)): Source {
    return registerSource(this, source);
  }

  /** Offer an importer: an instance or a subclass of `assets.Importer`, or a plain object with `id`, `formats`
   * and `import(job)`. */
  importer(importer: Importer | (new () => Importer) | (ImporterDefinition & ThisType<Importer & ImporterDefinition>)): Importer {
    return registerImporter(this, importer);
  }

  /** Return any JSON value to keep across a hot reload (instead of `plugin.state`). */
  saveState(save: () => unknown): this { this.#save = save; return this; }
  /** Receives what `saveState` returned. */
  restoreState(restore: (state: any) => Awaitable<void>): this { this.#restore = restore; return this; }

  /** @internal */ _viewIds(): string[] { return [...this.#views.keys()]; }
  /** @internal */ _topics(): string[] { return [...this.#subscriptions.keys()]; }
  /** @internal The host calls this once the plugin's code has loaded: what plugin.json lacks goes to the host log. */
  _loaded(): void { report(this); }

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
  if (!tree || typeof tree !== "object") return;
  const handlers = handlersOf(tree);
  if (handlers && typeof tree.id === "string") for (const [kind, fn] of Object.entries(handlers)) into.set(tree.id + "\n" + kind, fn);
  for (const key of ["header", "children"]) {            // a section's `header` holds nodes too
    const nodes = tree[key];
    if (Array.isArray(nodes)) for (const child of nodes) collect(child as UiNode, into);
  }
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
