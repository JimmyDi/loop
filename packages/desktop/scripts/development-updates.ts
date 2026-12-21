import type { ServerActivity } from "@loop/web-ui";

type Services = {
  status: () => Promise<ServerActivity>;
  prepare: (stop: boolean, expectedTasks: number) => Promise<boolean>;
  resume: () => Promise<void>;
  build: (signal: AbortSignal) => Promise<void>;
  restart: () => Promise<void>;
  replace: () => Promise<void>;
};

export type DevelopmentChoice = "now" | "idle" | "dismiss";

export type DevelopmentState = {
  phase: "disabled" | "building" | "ready" | "waiting" | "switching" | "failed";
  tasks?: number;
  message?: string;
  buildFailed?: boolean;
  revision?: number;
  dismissed?: boolean;
  native?: boolean;
  backendRevision?: number;
};

export const developmentUpdates = (services: Services) => {
  const controller = new AbortController();
  let state: DevelopmentState = { phase: "disabled" };
  let revision = 0;
  let native = 0;
  let built = 0;
  let backend = 0;
  let requested = false;
  let dismissed = false;
  let buildFailure: DevelopmentState | undefined;
  let building: Promise<void> | undefined;
  let confirmed: number | undefined;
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
  const ready = (tasks: number): DevelopmentState => ({
    phase: "ready",
    tasks,
    revision: native,
    dismissed,
    backendRevision: backend || undefined,
  });
  const build = async (target: number) => {
    try {
      await services.build(controller.signal);
      built = target;
    } catch (error) {
      if (target !== native || closed()) return;
      buildFailure = {
        phase: "failed",
        buildFailed: true,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  };
  const settled = (tasks: number): DevelopmentState => {
    if (!native) return { phase: "disabled" };
    if (native !== built) return buildFailure ?? { phase: "building" };
    return ready(tasks);
  };
  const apply = async () => {
    const version = revision;
    const stale = () => closed() || version !== revision;
    let locked = false;
    try {
      // Serialize Cargo builds without holding up independent backend switches.
      if (native !== built && !buildFailure && !building) {
        building = build(native).finally(() => {
          building = undefined;
          schedule(0);
        });
      }
      if (!backend && native !== built) {
        state = settled(0);
        return;
      }
      const activity = await services.status();
      if (stale()) return;
      const replace = requested && native > 0 && native === built;
      if (!replace && !backend) {
        state = ready(activity.tasks);
        schedule(1000);
        return;
      }
      if (activity.tasks !== confirmed) confirmed = undefined;
      const stop = confirmed !== undefined && confirmed > 0;
      const wait = (delay = 750) => {
        state =
          !replace && native && native === built
            ? ready(activity.tasks)
            : {
                phase: "waiting",
                tasks: activity.tasks,
                revision: replace ? native : backend,
                native: replace,
              };
        schedule(delay);
      };
      if (activity.requests || activity.saving || (activity.tasks && !stop)) {
        wait();
        return;
      }
      confirmed = undefined;
      state = { phase: "switching", native: replace };
      if (!replace) {
        // Pause new reads before the worker locks admission, including SSE reconnects.
        reads = Promise.withResolvers<void>();
        readTimeout = setTimeout(releaseReads, 10_000);
      }
      // Recheck and lock admission atomically in the worker, then flush before shutdown.
      locked = await services.prepare(stop, activity.tasks);
      if (!locked) {
        if (!stale()) wait(500);
        return;
      }
      if (stale()) return;
      if (replace) {
        await services.replace();
        replacing = true;
        locked = false;
        return;
      }
      locked = false;
      const target = backend;
      await services.restart();
      if (target === backend) backend = 0;
      if (!stale()) {
        state = settled(0);
        if (state.phase === "ready") schedule(1000);
      }
    } catch (error) {
      if (!stale()) {
        requested = false;
        confirmed = undefined;
        console.error("Development update failed", error);
        state = {
          phase: "failed",
          buildFailed: false,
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
      confirmed = undefined;
      if (kind === "native") {
        native = revision;
        requested = false;
        dismissed = false;
        buildFailure = undefined;
      } else backend = revision;
      if (kind === "native" || state.phase !== "ready")
        state = { phase: native !== built ? "building" : "disabled" };
      schedule(200);
    },
    nativeAction: (mode: DevelopmentChoice, version: number, tasks: number) => {
      if (closed() || version !== state.revision || state.tasks !== tasks) return false;
      if (state.phase !== "ready" && !(mode === "now" && state.native && state.phase === "waiting"))
        return false;
      if (mode === "dismiss") {
        dismissed = true;
        state = { ...state, dismissed };
        return true;
      }
      requested = true;
      confirmed = mode === "now" ? tasks : undefined;
      state = { phase: "waiting", tasks, revision: native, native: true };
      schedule(0);
      return true;
    },
    updateNow: (version: number, tasks: number) => {
      if (closed() || state.native || !tasks || state.tasks !== tasks) return false;
      if (state.phase !== "waiting" && !(state.backendRevision && state.dismissed)) return false;
      if (version !== backend || version !== (state.backendRevision ?? state.revision))
        return false;
      confirmed = tasks;
      if (!running) schedule(0);
      return true;
    },
    close: async () => {
      controller.abort();
      releaseReads();
      clearTimeout(timer);
      await Promise.all([running, building]);
    },
  };
};
