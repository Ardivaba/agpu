# The Node extension host

One process for every TypeScript / JavaScript plugin of a project, one thread per plugin. Node 22.18+ (developed
on 24.21). No dependencies, no build step.

| file | what |
|---|---|
| `host.mjs` | the main thread: `node host.mjs`, bus protocol v0 on stdin/stdout, logs on stderr. Framing, ping, shutdown, routing |
| `runtime.mjs` | a plugin thread (worker): module hooks, loads one plugin, runs its handlers |
| `demo/hello-node/` | the contract's demo plugin (TypeScript); uses `yaml` 2.6.1 from npm |
| `tests/probe-node/` | a plugin for the driver, written in TSX with a second module: throws, computes for 1.5 s, calls its neighbour's service |

The SDK is `../../sdk/node` (`@agpu/editor`); `AGPU_NODE_SDK` overrides. The driver is shared:
`hosts/python/tests/driver.py --eco node`.

## How it works

- The main thread only moves messages: it reads the editor's lines (`readMessages`), answers `host.ping` and
  `host.shutdown` itself, and posts every `plugin.*` request to the thread of that plugin. Plugin threads encode
  their own answers; the main thread writes them (`writeEncoded`). Request ids of plugin threads are renumbered
  here, so each thread counts on its own.
- A plugin thread registers module hooks: `@agpu/editor` resolves to the host's SDK; `.tsx` / `.jsx` are turned
  into `h(...)` calls by the `typescript` package of the plugin (or the SDK's), on the main thread so the compiler
  loads once. `.ts` runs through Node's own type stripping.
- Isolation: a plugin in a busy loop blocks neither pings nor other plugins; a throw or a rejected promise answers
  `plugin-error`; unhandled rejections and exceptions from timers are logged and the plugin goes on; if a thread
  dies, its open calls get `plugin-error`, the plugin answers `unavailable`, and `plugin.reload` starts it again.
- `plugin.reload` starts a new thread with the new code. It replaces the old one only after it loaded; the old one
  finishes its open calls (5 s at most) and is ended. A failed load answers `{ok: false, error}` and changes nothing.
- `console.log` and anything a plugin writes to stdout arrive on the host's stderr.
- `host.init` loads all plugins at once, each on its thread. Subscriptions (`bus.subscribe`) are sent after the
  init answer and after a reload, for topics not yet subscribed.
- Exits 0 on `host.shutdown` and when stdin closes; exits 1 with a clear message on a Node that is too old.

## Run and test

```
(cd hosts/node/demo/hello-node && npm ci)                           # once, under the build lock
(cd sdk/node && npm ci && npm run check)                            # typescript for JSX and type checks
python3 hosts/python/tests/driver.py --eco node                     # 47 checks, timings
target/debug/agpu-bus conformance hosts/node/demo/hello-node        # 15 checks from the bus
```

Measured here (28 Nov 2026, Node 24.21.0): driver 47/47, conformance 15/15. Start to init answered 210 ms with
three plugins; save state + reload + restore + render 50 ms (a fresh thread and module graph each time);
ping while a plugin is in a busy loop 0.25 ms, and the other plugins keep rendering; ping round trip 20 to 160 us;
render 130 us (bus bench, 10 nodes).

## Not done

- A plugin that never returns keeps its thread busy for good: the host could end the thread on a deadline; today
  only `plugin.reload` replaces it.
- CommonJS entry files (`require`-style plugins) are untested; packages in `node_modules` may be either kind.
- Reload costs about 50 ms because the thread, the SDK and the plugin's packages load afresh. A warm spare thread
  per plugin would bring it down.
- TSX needs the `typescript` package; without it the host says so in the load error.
