import { useState, useEffect, useMemo, useReducer } from "react";
import { type Diagnostic, report, plain, fresh, expires } from "../../../shared/diagnostics";
import { announceClear, loadDiagnostics, useDiagnosticCheck } from "../../lib/diagnosticCheck";
import { api } from "../../lib/api";
import { saveDiagnostics } from "./saveDiagnostics";

export const bytes = (value: string) => new TextEncoder().encode(value).length;

export const useDiagnostics = () => {
  const [revision, refresh] = useReducer((value: number) => value + 1, 0);
  const [result, notify] = useState("");
  const [loading, busy] = useState(true);
  const [clearing, setClearing] = useState(false);
  const [rows, setRows] = useState<Diagnostic[]>([]);
  const [error, fail] = useState(false);
  const [confirm, ask] = useState(false);
  const [state, setState] = useState("failed");
  const [hours, range] = useState("168");
  const [module, filter] = useState("all");
  const [format, choose] = useState("json");
  const [preview, show] = useState(false);
  useEffect(() => {
    let active = true;
    const id = generation.current;
    busy(true);
    fail(false);
    void loadDiagnostics()
      .catch(() => null)
      .then((data) => {
        if (!active || generation.current !== id) return;
        busy(false);
        if (Array.isArray(data)) setRows(data.filter(fresh));
        else fail(true);
      });
    return () => {
      active = false;
    };
  }, [revision]);
  useEffect(() => {
    if (!rows.length) return;
    const timer = setTimeout(
      () => {
        if (preview) invalidate();
        else setRows((current) => current.filter(fresh));
      },
      Math.max(0, expires(rows[rows.length - 1]!) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [rows, preview]);
  const matching = rows.filter(
    (row) =>
      fresh(row) &&
      row.created > Date.now() - Number(hours) * 3600000 &&
      (state === "all" || row.result === state) &&
      (module === "all" || row.module === module),
  );
  const text = preview
    ? format === "json"
      ? JSON.stringify(matching.map(report), null, 2)
      : matching.map(plain).join("\n\n")
    : "";
  const { check, generation, invalidate } = useDiagnosticCheck(
    rows,
    preview ? matching : rows,
    preview,
    () => {
      busy(false);
      setRows([]);
      show(false);
      notify("expired");
      ask(false);
    },
  );
  const clear = async () => {
    setClearing(true);
    fail(false);
    try {
      await api("/diagnostics", { method: "DELETE", headers: { "x-loop-confirm": "clear" } });
      generation.current++;
      announceClear();
      setRows([]);
      notify("");
      ask(false);
      show(false);
      fail(false);
    } catch {
      fail(true);
    } finally {
      setClearing(false);
    }
  };
  const save = async () => {
    notify("saving");
    const id = generation.current;
    if (!(await check()) || id !== generation.current) return;
    const outcome = await saveDiagnostics(format, text);
    if (id !== generation.current) return;
    if (!matching.every(fresh)) invalidate();
    else notify(outcome);
  };
  const usage = useMemo(
    () => rows.reduce((sum, row) => sum + bytes(JSON.stringify(report(row))), 0),
    [rows],
  );
  return {
    rows,
    matching,
    result,
    loading,
    error,
    clearing,
    confirm,
    state,
    hours,
    module,
    format,
    preview,
    text,
    usage,
    refresh,
    notify,
    ask,
    show,
    setState,
    range,
    filter,
    choose,
    clear,
    save,
    invalidate,
  };
};
