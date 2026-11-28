// Builders for the editor's UI tree (bus protocol v0 vocabulary and its v0.1 additions), and `h` for JSX.
// Argument order is the same in every A&GPU SDK: the id first, then the main property; optional props in an object.

/** One node of a UI tree, exactly as it travels to the editor. */
export interface UiNode {
  t: string;
  id?: string;
  children?: UiNode[];
  [prop: string]: unknown;
}

/** What a container accepts as a child: nodes, strings (become text), arrays; null, undefined, false and "" are
 * skipped, so `condition && node` works. */
export type Child = UiNode | string | number | null | undefined | false | Child[];

export type Handler<V = unknown> = (value: V) => void | Promise<void>;
export type EventKind = "click" | "change" | "select" | "submit" | "toggle";
export type TextStyle = "title" | "dim" | "mono";
export type ButtonStyle = "ghost" | "danger";
export type ValueStyle = "live" | "warn" | "dim";
/** `green`, `blue`, `purple`, `red`, `yellow`, `orange`, `gray` or `#rrggbb` (the editor: green = GPU, blue = CPU,
 * purple = Mixed). */
export type BadgeColor = "green" | "blue" | "purple" | "red" | "yellow" | "orange" | "gray" | (string & {});

/** Inline handlers ride on the node under this symbol: they never reach the wire. */
export const HANDLERS: unique symbol = Symbol.for("agpu.handlers");
type Handlers = Partial<Record<EventKind, Handler<any>>>;

export function handlersOf(node: UiNode): Handlers | undefined {
  return (node as any)[HANDLERS];
}

function make(t: string, props: Record<string, unknown>, handlers?: Handlers): UiNode {
  const node: UiNode = { t };
  for (const [key, value] of Object.entries(props)) if (value !== undefined && value !== null) node[key] = value;
  if (handlers) {
    const kept: Handlers = {};
    for (const [kind, fn] of Object.entries(handlers)) if (typeof fn === "function") kept[kind as EventKind] = fn;
    if (Object.keys(kept).length) Object.defineProperty(node, HANDLERS, { value: kept, enumerable: false });
  }
  return node;
}

function flatten(children: Child[], into: UiNode[] = []): UiNode[] {
  for (const child of children) {
    if (child === null || child === undefined || child === false || child === "") continue;
    if (Array.isArray(child)) flatten(child, into);
    else if (typeof child === "object") into.push(child);
    else into.push({ t: "text", text: String(child) });
  }
  return into;
}

export interface LayoutProps { gap?: number; id?: string; [prop: string]: unknown }

function isProps(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) && !("t" in value);
}

function container(t: string, args: (LayoutProps | Child)[]): UiNode {
  const props = args.length && isProps(args[0]) ? (args.shift() as LayoutProps) : {};
  return make(t, { ...props, children: flatten(args as Child[]) });
}

/** `ui.column(a, b)` or `ui.column({ gap: 8 }, a, b)` */
export function column(...args: [LayoutProps, ...Child[]] | Child[]): UiNode { return container("column", args); }
export function row(...args: [LayoutProps, ...Child[]] | Child[]): UiNode { return container("row", args); }
export function scroll(...args: [LayoutProps, ...Child[]] | Child[]): UiNode { return container("scroll", args); }

export function text(text: unknown, style?: TextStyle): UiNode {
  return make("text", { text: String(text), style });
}

export interface ButtonOptions { style?: ButtonStyle; onClick?: Handler<void> }
/** `ui.button(id, text, onClick)` or `ui.button(id, text, { style: "danger", onClick })` */
export function button(id: string, text: string, onClick?: Handler<void> | ButtonOptions): UiNode {
  const options: ButtonOptions = typeof onClick === "function" ? { onClick } : onClick ?? {};
  return make("button", { id, text: String(text), style: options.style }, { click: options.onClick });
}

export interface ToggleOptions { mixed?: boolean; onChange?: Handler<boolean> }
/** `ui.toggle(id, text, value, onChange)` or `ui.toggle(id, text, value, { mixed, onChange })` */
export function toggle(id: string, text: string, value: boolean, onChange?: Handler<boolean> | ToggleOptions): UiNode {
  const options: ToggleOptions = typeof onChange === "function" ? { onChange } : onChange ?? {};
  return make("toggle", { id, text: String(text), value: !!value, mixed: options.mixed }, { change: options.onChange });
}

export interface FieldOptions { label?: string; placeholder?: string; onChange?: Handler<string>; onSubmit?: Handler<string> }
export function field(id: string, value: string, options: FieldOptions = {}): UiNode {
  return make("field", { id, label: options.label, value: String(value ?? ""), placeholder: options.placeholder },
    { change: options.onChange, submit: options.onSubmit });
}

/** The label is a scrub handle (drag sideways). `slider: true` with `min` and `max`: a box plus a track. */
export interface NumberOptions {
  label?: string; min?: number; max?: number; step?: number;
  slider?: boolean; integer?: boolean; mixed?: boolean;
  onChange?: Handler<number>;
}
export function number(id: string, value: number, options: NumberOptions = {}): UiNode {
  const { onChange, ...props } = options;
  return make("number", { id, value, ...props }, { change: onChange });
}

/** `width` in points (v0.2): without it a slider inside a `row` gets no room. */
export interface SliderOptions { label?: string; width?: number; onChange?: Handler<number> }
export function slider(id: string, value: number, min: number, max: number, options: SliderOptions = {}): UiNode {
  return make("slider", { id, label: options.label, value, min, max, width: options.width }, { change: options.onChange });
}

export interface DropdownOptions { label?: string; onChange?: Handler<string> }
export function dropdown(id: string, options: readonly string[], value: string, more: DropdownOptions = {}): UiNode {
  return make("dropdown", { id, label: more.label, options: options.map(String), value: String(value) }, { change: more.onChange });
}

/** A `list` item with more than its text. */
export interface ListItem { text: string; detail?: string; badge?: string; color?: BadgeColor; badges?: { text: string; color?: BadgeColor }[] }
/** What a `multi` list sends for Cmd-click and Shift-click (a plain click still sends the index). */
export interface ListPick { index: number; mode: "toggle" | "range" }
export interface ListOptions {
  /** An index, or several. */
  selected?: number | readonly number[] | null;
  /** Cmd-click and Shift-click send `select` with a `ListPick`. */
  multi?: boolean;
  onSelect?: Handler<any>;
}
/** `ui.list(id, items, selectedIndex)` or `ui.list(id, items, { selected, multi, onSelect })`; items are strings or
 * `ui.item(...)`. */
export function list(id: string, items: readonly unknown[], selected?: number | readonly number[] | null | ListOptions): UiNode {
  const options: ListOptions = isProps(selected) ? selected as ListOptions : { selected: selected as number | readonly number[] | null | undefined };
  return make("list", { id, items: items.map((one) => (isProps(one) ? one : String(one))), selected: options.selected, multi: options.multi },
    { select: options.onSelect });
}

function compact<T extends Record<string, unknown>>(made: T): T {
  for (const key of Object.keys(made)) if (made[key] === undefined || made[key] === null) delete made[key];
  return made;
}

/** A `list` item: `ui.item("Crate", { detail: "model", badge: "GPU", color: "green", badges: [ui.badge("new", "blue")] })` */
export function item(text: unknown, more: { detail?: string; badge?: string; color?: BadgeColor; badges?: readonly (UiNode | { text?: unknown; color?: unknown })[] } = {}): ListItem {
  return compact({
    text: String(text), detail: more.detail, badge: more.badge, color: more.color,
    badges: more.badges?.length ? more.badges.map((b) => compact({ text: String(b.text), color: b.color as BadgeColor | undefined })) : undefined,
  }) as ListItem;
}

/** A `picker` option with more than its text. */
export interface PickerOption { value: string; text: string; detail?: string; badge?: string; color?: BadgeColor }
/** A `picker` option: the `value` its `change` event carries, and what the row shows:
 * `ui.option("Bouncer", "Bouncer", { detail: "Motion", badge: "GPU", color: "green" })` */
export function option(value: string, text?: string | null, more: { detail?: string | null; badge?: string | null; color?: BadgeColor | null } = {}): PickerOption {
  return compact({ value, text: text ?? String(value), detail: more.detail, badge: more.badge, color: more.color }) as PickerOption;
}

export function separator(): UiNode { return make("separator", {}); }

// ---- v0.1 vocabulary ----

export interface SectionOptions {
  /** How it starts (default open); the editor keeps the open state itself. */
  open?: boolean;
  /** Nodes drawn at the right of the title row: badges, toggles, buttons, a picker. */
  header?: Child[];
  /** For information: `true` = now open. */
  onToggle?: Handler<boolean>;
  [prop: string]: unknown;
}
/** A collapsible section: `ui.section(id, title, child, ...)` or `ui.section(id, title, { open, header, onToggle }, child, ...)` */
export function section(id: string, title: unknown, ...args: [SectionOptions, ...Child[]] | Child[]): UiNode {
  const { onToggle, header, ...props } = (args.length && isProps(args[0]) ? args.shift() : {}) as SectionOptions;
  return make("section", { id, title: String(title), ...props, header: header ? flatten(header) : undefined, children: flatten(args as Child[]) },
    { toggle: onToggle });
}

export function badge(text: unknown, color?: BadgeColor | null): UiNode {
  return make("badge", { text: String(text), color });
}

export interface VectorOptions {
  label?: string;
  /** Default X Y Z W. */
  labels?: readonly string[];
  /** Per pixel of scrubbing, default 0.01. */
  step?: number; min?: number; max?: number;
  /** A number that differs across a multi-selection shows as a dash. */
  mixed?: readonly boolean[];
  onChange?: Handler<number[]>;
}
/** Two to four numbers in a row, each scrubbed by its label. `change` carries the whole array. */
export function vector(id: string, value: readonly number[], options: VectorOptions = {}): UiNode {
  const { onChange, labels, mixed, ...props } = options;
  return make("vector", { id, value: [...value], ...props, labels: labels ? [...labels] : undefined, mixed: mixed ? [...mixed] : undefined },
    { change: onChange });
}

export interface ColorOptions { label?: string; onChange?: Handler<number[]> }
/** A colour swatch: `value` is `[r, g, b]` or `[r, g, b, a]`, 0..1. `change` carries an array of the same length. */
export function color(id: string, value: readonly number[], options: ColorOptions = {}): UiNode {
  return make("color", { id, label: options.label, value: [...value] }, { change: options.onChange });
}

export interface PickerOptions {
  label?: string;
  /** Default true: a search box filters the options. */
  search?: boolean;
  placeholder?: string; wide?: boolean;
  onChange?: Handler<string>;
}
/** A button that opens a searchable list. `text` is the caption (the current choice, or an action such as
 * "Add component"); options are strings or `ui.option(...)`. `change` carries the option's value. */
export function picker(id: string, text: unknown, options: readonly (string | PickerOption)[], more: PickerOptions = {}): UiNode {
  const { onChange, ...props } = more;
  return make("picker", { id, text: String(text), options: options.map((one) => (isProps(one) ? one : String(one))), ...props }, { change: onChange });
}

/** A read-only labelled value in line with the editable rows. */
export function value(label: unknown, text: unknown, more: { style?: ValueStyle; badge?: string; color?: BadgeColor } = {}): UiNode {
  return make("value", { label: String(label), text: String(text), style: more.style, badge: more.badge, color: more.color });
}

/** Takes the free room of a row. */
export function spacer(): UiNode { return make("spacer", {}); }

/** A node of any type: for vocabulary newer than this SDK. */
export function node(t: string, props: Record<string, unknown> = {}, ...children: Child[]): UiNode {
  return hNode(t, props, children);
}

const EVENT_PROPS: Record<string, EventKind> = { onClick: "click", onChange: "change", onSelect: "select", onSubmit: "submit", onToggle: "toggle" };
const CONTAINERS = new Set(["column", "row", "scroll", "section"]);

function hNode(t: string, props: Record<string, unknown> | null, children: Child[]): UiNode {
  const plain: Record<string, unknown> = {};
  const handlers: Handlers = {};
  for (const [key, value] of Object.entries(props ?? {})) {
    if (key in EVENT_PROPS && typeof value === "function") handlers[EVENT_PROPS[key]] = value as Handler<any>;
    else if (key === "header" && Array.isArray(value)) plain.header = flatten(value as Child[]);
    else if (key !== "children" && key !== "key") plain[key] = value;
  }
  const kids = flatten(children);
  if (kids.length || CONTAINERS.has(t)) plain.children = kids;
  return make(t, plain, handlers);
}

/** A function component: props in, a node (or several) out. */
export type Component<P = {}> = (props: P & { children?: Child[] }) => Child;

/** The JSX factory: `<column gap={8}><text text="hi"/></column>` with `"jsxFactory": "h"`. Text inside a `<text>`,
 * `<button>`, `<toggle>` or `<badge>` element becomes its `text`. */
export function h<P>(type: string | Component<P>, props: (P & Record<string, unknown>) | null, ...children: Child[]): any {
  if (typeof type === "function") return type({ ...(props as P), children });
  if ((type === "text" || type === "button" || type === "toggle" || type === "badge") && children.length && !(props && "text" in props)) {
    return hNode(type, { ...props, text: children.flat(Infinity as 1).join("") }, []);
  }
  return hNode(type, props, children);
}

export function Fragment(props: { children?: Child[] }): Child { return props.children ?? []; }

type Layout = { gap?: number; id?: string; children?: any };
export declare namespace h {
  namespace JSX {
    type Element = any;
    interface ElementChildrenAttribute { children: {} }
    interface IntrinsicElements {
      column: Layout; row: Layout; scroll: Layout;
      text: { text?: string; style?: TextStyle; children?: any };
      button: { id: string; text?: string; style?: ButtonStyle; onClick?: Handler<void>; children?: any };
      toggle: { id: string; text?: string; value: boolean; mixed?: boolean; onChange?: Handler<boolean>; children?: any };
      field: { id: string; label?: string; value: string; placeholder?: string; onChange?: Handler<string>; onSubmit?: Handler<string> };
      number: { id: string; label?: string; value: number; min?: number; max?: number; step?: number; slider?: boolean; integer?: boolean; mixed?: boolean; onChange?: Handler<number> };
      slider: { id: string; label?: string; value: number; min: number; max: number; onChange?: Handler<number> };
      dropdown: { id: string; label?: string; options: readonly string[]; value: string; onChange?: Handler<string> };
      list: { id: string; items: readonly (string | ListItem)[]; selected?: number | readonly number[] | null; multi?: boolean; onSelect?: Handler<any> };
      separator: {};
      section: { id: string; title: string; open?: boolean; header?: Child[]; onToggle?: Handler<boolean>; children?: any };
      badge: { text?: string; color?: BadgeColor; children?: any };
      vector: { id: string; label?: string; value: readonly number[]; labels?: readonly string[]; step?: number; min?: number; max?: number; mixed?: readonly boolean[]; onChange?: Handler<number[]> };
      color: { id: string; label?: string; value: readonly number[]; onChange?: Handler<number[]> };
      picker: { id: string; label?: string; text: string; options: readonly (string | PickerOption)[]; search?: boolean; placeholder?: string; wide?: boolean; onChange?: Handler<string> };
      value: { label: string; text: string; style?: ValueStyle; badge?: string; color?: BadgeColor };
      spacer: {};
    }
  }
}
