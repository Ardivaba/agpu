// web-sources: the bus side. `polyhaven.ts` is the source (plain methods, no bus); this file offers it as the
// service `source-polyhaven`, turns its errors into bus errors, and runs `open` and `fetch` (which wait for the
// network) as jobs: an answer that is not ready after a second and a half becomes `{pending, job}`, which the
// registry polls (`poll`) and may stop (`cancel`), as the asset source contract says.
import { BusError, definePlugin } from "@agpu/editor";
import { AmbientCG } from "./ambientcg.ts";
import { PolyHaven, SourceError } from "./polyhaven.ts";

type Job = { done: boolean; result?: unknown; error?: { code: string; message: string }; progress?: { done: number; total: number; message?: string }; abort: AbortController };

export default definePlugin((plugin) => {
  const jobs = new Map<string, Job>();
  let counter = 0;

  const failure = (error: unknown) => {
    if (error instanceof SourceError) return { code: error.code, message: error.message };
    if ((error as Error)?.name === "AbortError") return { code: "cancelled", message: "the job was cancelled" };
    return { code: "plugin-error", message: String((error as Error)?.message ?? error) };
  };
  const raise = (error: { code: string; message: string }): never => { throw new BusError(error.code, error.message); };

  /** Run `work`; answer in place when it is quick, else as a job. */
  async function job(work: (job: Job) => Promise<unknown>) {
    const entry: Job = { done: false, abort: new AbortController() };
    const running = work(entry).then((result) => { entry.result = result; }, (error) => { entry.error = failure(error); }).finally(() => { entry.done = true; });
    await Promise.race([running, new Promise((resolve) => setTimeout(resolve, 1500))]);
    if (entry.done) return entry.error ? raise(entry.error) : entry.result;
    const id = `job-${++counter}`;
    jobs.set(id, entry);
    return { pending: true, job: id };
  }

  const plain = (method: (params: any) => unknown) => async (params: any) => {
    try {
      return await method(params ?? {});
    } catch (error) {
      return raise(failure(error));
    }
  };

  type Site = { open(p: any): Promise<unknown>; fetch(p: any, signal?: AbortSignal, progress?: (done: number, total: number, message: string) => void): Promise<unknown>;
                list(p: any): unknown; describe(p: any): unknown; thumbnail(p: any): unknown; close(p: any): unknown };
  const offer = (service: string, source: Site) => plugin.service(service, {
    open: (params: any) => job(() => source.open(params ?? {})),
    fetch: (params: any) => job((entry) => source.fetch(params ?? {}, entry.abort.signal, (done, total, message) => { entry.progress = { done, total, message }; })),
    list: plain((params) => source.list(params)),
    describe: plain((params) => source.describe(params)),
    thumbnail: plain((params) => source.thumbnail(params)),
    close: plain((params) => source.close(params)),
    poll: plain(({ job: id }) => {
      const entry = jobs.get(id);
      if (!entry) throw new SourceError("not-found", `unknown job '${id}'`);
      if (!entry.done) return entry.progress ? { done: false, progress: entry.progress } : { done: false };
      jobs.delete(id);
      return entry.error ? raise(entry.error) : { done: true, result: entry.result };
    }),
    cancel: plain(({ job: id }) => {
      const entry = jobs.get(id);
      if (!entry) throw new SourceError("not-found", `unknown job '${id}'`);
      entry.abort.abort();
      return {};
    }),
  });
  offer("source-polyhaven", new PolyHaven());
  offer("source-ambientcg", new AmbientCG());
});
