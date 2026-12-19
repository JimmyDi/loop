import type { ServerActivity } from "@loop/web-ui";

type Services = {
  status: () => Promise<ServerActivity>;
  prepare: (stop: boolean, expectedTasks: number) => Promise<boolean>;
  resume: () => Promise<void>;
  build: (signal: AbortSignal) => Promise<void>;
  restart: () => Promise<void>;
  replace: () => Promise<void>;
};

export type DevelopmentState = {
  phase: "disabled" | "building" | "waiting" | "switching" | "failed";
  tasks?: number;
  message?: string;
  buildFailed?: boolean;
  revision?: number;
};

export const developmentUpdates = (services: Services) => {
  const controller = new AbortController();
  let state: DevelopmentState = { phase: "disabled" };
  let revision = 0;
  let native = 0;
  let built = 0;
  let force = false;
  let running: Promise<void> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let replacing = false;
  let reads: PromiseWithResolvers<void> | undefined;
  let readTimeout: ReturnType<typeof setTimeout> | undefined;
  const releaseReads = () => {
    clearTimeout(readTimeout);
    reads?.resolve();
    reads = undefined;
  };
  const closed = () => controller.signal.aborted || replacing;
  const schedule = (delay: number) => {
    if (closed()) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (closed()) return;
      if (running) {
        schedule(100);
        return;
      }
      running = apply().finally(() => {
        running = undefined;
      });
    }, delay);
  };
  const apply = async () => {
    const version = revision;
    const stale = () => closed() || version !== revision;
    let locked = false;
    try {
      if (native !== built) {
        state = { phase: "building" };
        const target = native;
        await services.build(controller.signal);
        built = target;
      }
      if (stale()) return;
      const activity = await services.status();
      if (stale()) return;
      const stop = force && activity.tasks === state.tasks;
      if (activity.requests || activity.saving || (activity.tasks && !stop)) {
        force = stop;
        state = { phase: "waiting", tasks: activity.tasks, revision };
        schedule(750);
        return;
      }
      force = false;
      state = { phase: "switching" };
      if (!native) {
        // Pause new reads before the worker locks admission, including SSE reconnects.
        reads = Promise.withResolvers<void>();
        readTimeout = setTimeout(releaseReads, 10_000);
      }
      // Recheck and lock admission atomically in the worker, then flush before shutdown.
      locked = await services.prepare(stop, activity.tasks);
      if (!locked) {
        if (!stale()) {
          state = { phase: "waiting", tasks: activity.tasks, revision };
          schedule(500);
        }
        return;
      }
      if (stale()) return;
      if (native) {
        await services.replace();
        replacing = true;
        locked = false;
        return;
      }
      locked = false;
      await services.restart();
      if (!stale()) state = { phase: "disabled" };
    } catch (error) {
      if (!stale()) {
        console.error("Development update failed", error);
        state = {
          phase: "failed",
          buildFailed: native !== built,
          message: error instanceof Error ? error.message : String(error),
        };
      }
    } finally {
      if (locked && !closed())
        await services.resume().catch((error) => console.error("Unable to resume backend", error));
      releaseReads();
    }
  };
  return {
    pendingReads: () => reads?.promise,
    state: () => state,
    changed: (kind: "backend" | "native") => {
      if (closed()) return;
      revision++;
      force = false;
      if (kind === "native") native = revision;
      state = { phase: native !== built ? "building" : "disabled" };
      schedule(200);
    },
    updateNow: () => {
      if (state.phase !== "waiting" || !state.tasks || closed()) return;
      force = true;
      if (!running) schedule(0);
    },
    close: async () => {
      controller.abort();
      releaseReads();
      clearTimeout(timer);
      await running;
    },
  };
};
