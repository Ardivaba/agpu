"""Long work behind the contract's `{pending: true, job}` / `poll` / `cancel`.

`Jobs.run(work)` starts `work(job)` on a thread and waits a short while: quick work answers in place, slow work
answers `{pending, job}` and is polled. `work` reports with `job.progress(done, total, message)`, checks
`job.cancelled()` between steps, and names the files it writes with `job.wrote(path)` so that a cancel removes them.
"""
import os
import threading
import uuid

QUICK_SECONDS = 2.0                       # well under the bus timeout of 10 s


class Cancelled(Exception):
    pass


class Job:
    def __init__(self):
        self.id = uuid.uuid4().hex[:12]
        self.done = threading.Event()
        self.stop = threading.Event()
        self.result = None
        self.error = None                   # (code, message)
        self.state = None                   # {done, total, message}
        self.files = []

    def progress(self, done, total, message=None):
        self.state = {"done": done, "total": total}
        if message:
            self.state["message"] = message
        self.check()

    def cancelled(self):
        return self.stop.is_set()

    def check(self):
        if self.stop.is_set():
            raise Cancelled()

    def wrote(self, path):
        self.files.append(path)
        return path


class Jobs:
    def __init__(self, error_code=lambda error: "plugin-error"):
        self.jobs = {}
        self.error_code = error_code

    def run(self, work, quick=QUICK_SECONDS):
        job = Job()

        def body():
            try:
                job.result = work(job)
                if job.stop.is_set():
                    raise Cancelled()
            except Cancelled:
                for path in job.files:              # remove what was half written
                    try:
                        os.remove(path)
                    except OSError:
                        pass
                job.error = ("cancelled", "the job was cancelled")
            except JobError as error:               # the work chose its own code (not-found, unavailable...)
                job.error = (error.code, str(error))
            except Exception as error:              # the caller gets the message as it is
                job.error = (self.error_code(error), str(error) or error.__class__.__name__)
            job.done.set()

        threading.Thread(target=body, daemon=True).start()
        if job.done.wait(quick):
            return self._finish(job)
        self.jobs[job.id] = job
        return {"pending": True, "job": job.id}

    def _finish(self, job):
        if job.error:
            raise JobError(*job.error)
        return job.result

    def poll(self, job):
        found = self.jobs.get(job)
        if found is None:
            raise JobError("not-found", "unknown job '%s'" % job)
        if not found.done.is_set():
            answer = {"done": False}
            if found.state:
                answer["progress"] = found.state
            return answer
        del self.jobs[job]
        return {"done": True, "result": self._finish(found)}

    def cancel(self, job):
        found = self.jobs.get(job)
        if found is None:
            raise JobError("not-found", "unknown job '%s'" % job)
        found.stop.set()
        return {}


class JobError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
