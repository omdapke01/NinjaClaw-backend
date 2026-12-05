import { Worker } from "node:worker_threads";
import os from "node:os";

class AstWorkerPool {
  constructor(size = Math.min(4, Math.max(1, os.cpus().length - 1))) {
    this.workers = new Set();
    this.queue = [];
    this.closed = false;
    this.nextJobId = 1;
    for (let i = 0; i < size; i++) this.startWorker();
  }

  startWorker() {
    const worker = new Worker(new URL("./astWorker.js", import.meta.url));
    const slot = { worker, job: null };
    this.workers.add(slot);

    worker.on("message", ({ id, ok, result, error }) => {
      const job = slot.job;
      if (job?.id !== id) return;
      slot.job = null;
      if (ok) job.resolve(result);
      else job.reject(new Error(error));
      this.processQueue();
    });
    worker.on("error", (error) => slot.job?.reject(error));
    worker.on("exit", () => {
      this.workers.delete(slot);
      slot.job?.reject(new Error("AST worker exited before completing the parse."));
      if (!this.closed) {
        this.startWorker();
        this.processQueue();
      }
    });
  }

  processQueue() {
    for (const slot of this.workers) {
      if (!this.queue.length) break;
      if (slot.job) continue;
      const job = this.queue.shift();
      slot.job = job;
      const { id, filePath, content, runtime } = job;
      slot.worker.postMessage({ id, filePath, content, runtime });
    }
  }

  parseFile(filePath, content, runtime = null) {
    if (this.closed) return Promise.reject(new Error("The AST worker pool is closed."));
    return new Promise((resolve, reject) => {
      this.queue.push({ id: this.nextJobId++, filePath, content, runtime, resolve, reject });
      this.processQueue();
    });
  }

  async terminate() {
    this.closed = true;
    for (const job of this.queue.splice(0)) job.reject(new Error("The AST worker pool is closed."));
    await Promise.all(Array.from(this.workers, ({ worker }) => worker.terminate()));
  }
}

export const astWorkerPool = new AstWorkerPool();
