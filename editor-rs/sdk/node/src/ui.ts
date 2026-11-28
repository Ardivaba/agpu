// Builders for the editor's UI tree (bus protocol v0 vocabulary), and `h` for JSX.
// Argument order is the same in every A&GPU SDK: the id first, then the main property.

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
export type EventKind = "click" | "change" | "select" | "submit";
export type TextStyle = "title" | "dim" | "mono";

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

function isProps(value: unknown): value is LayoutProps {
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

export function button(id: string, text: string, onClick?: Handler<void>): UiNode {
  return make("button", { id, text }, { click: onClick });
}

export function toggle(id: string, text: string, value: boolean, onChange?: Handler<boolean>): UiNode {
  return make("toggle", { id, text, value: !!value }, { change: onChange });
}

export interface FieldOptions { label?: string; onChange?: Handler<string>; onSubmit?: Handler<string> }
export function field(id: string, value: string, options: FieldOptions = {}): UiNode {
  return make("field", { id, label: options.label, value: String(value ?? "") }, { change: options.onChange, submit: options.onSubmit });
}

export interface NumberOptions { label?: string; min?: number; max?: number; step?: number; onChange?: Handler<number> }
export function number(id: string, value: number, options: NumberOptions = {}): UiNode {
  const { onChange, ...props } = options;
  return make("number", { id, value, ...props }, { change: onChange });
}

export interface SliderOptions { label?: string; onChange?: Handler<number> }
export function slider(id: string, value: number, min: number, max: number, options: SliderOptions = {}): UiNode {
  return make("slider", { id, label: options.label, value, min, max }, { change: options.onChange });
}

export interface DropdownOptions { label?: string; onChange?: Handler<string> }
export function dropdown(id: string, options: readonly string[], value: string, more: DropdownOptions = {}): UiNode {
  return make("dropdown", { id, label: more.label, options: options.map(String), value: String(value) }, { change: more.onChange });
}

export interface ListOptions { selected?: number | null; onSelect?: Handler<number> }
/** `ui.list(id, items, selectedIndex)` or `ui.list(id, items, { selected, onSelect })` */
export function list(id: string, items: readonly unknown[], selected?: number | null | ListOptions): UiNode {
  const options: ListOptions = typeof selected === "object" && selected !== null ? selected : { selected };
  return make("list", { id, items: items.map(String), selected: options.selected }, { select: options.onSelect });
}

export function separator(): UiNode { return make("separator", {}); }

/** A node of any type: for vocabulary newer than this SDK. */
export function node(t: string, props: Record<string, unknown> = {}, ...children: Child[]): UiNode {
  return hNode(t, props, children);
}

const EVENT_PROPS: Record<string, EventKind> = { onClick: "click", onChange: "change", onSelect: "select", onSubmit: "submit" };

function hNode(t: string, props: Record<string, unknown> | null, children: Child[]): UiNode {
  const plain: Record<string, unknown> = {};
  const handlers: Handlers = {};
  for (const [key, value] of Object.entries(props ?? {})) {
    if (key in EVENT_PROPS && typeof value === "function") handlers[EVENT_PROPS[key]] = value as Handler<any>;
    else if (key !== "children" && key !== "key") plain[key] = value;
  }
  const kids = flatten(children);
  if (kids.length || t === "column" || t === "row" || t === "scroll") plain.children = kids;
  return make(t, plain, handlers);
}

/** A function component: props in, a node (or several) out. */
export type Component<P = {}> = (props: P & { children?: Child[] }) => Child;

/** The JSX factory: `<column gap={8}><text text="hi"/></column>` with `"jsxFactory": "h"`. Text inside a `<text>`
 * or `<button>` element becomes its `text`. */
export function h<P>(type: string | Component<P>, props: (P & Record<string, unknown>) | null, ...children: Child[]): any {
  if (typeof type === "function") return type({ ...(props as P), children });
  if ((type === "text" || type === "button" || type === "toggle") && children.length && !(props && "text" in props)) {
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
      button: { id: string; text?: string; onClick?: Handler<void>; children?: any };
      toggle: { id: string; text?: string; value: boolean; onChange?: Handler<boolean>; children?: any };
      field: { id: string; label?: string; value: string; onChange?: Handler<string>; onSubmit?: Handler<string> };
      number: { id: string; label?: string; value: number; min?: number; max?: number; step?: number; onChange?: Handler<number> };
      slider: { id: string; label?: string; value: number; min: number; max: number; onChange?: Handler<number> };
      dropdown: { id: string; label?: string; options: readonly string[]; value: string; onChange?: Handler<string> };
      list: { id: string; items: readonly string[]; selected?: number | null; onSelect?: Handler<number> };
      separator: {};
    }
  }
}
