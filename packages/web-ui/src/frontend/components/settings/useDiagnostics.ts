import { useState, useEffect, useReducer } from "react";
import { type Diagnostic, report, fresh, expires } from "../../../shared/diagnostics";
import { announceClear, loadDiagnostics, useDiagnosticCheck } from "../../lib/diagnosticCheck";
import { api } from "../../lib/api";
import { saveDiagnostics } from "./saveDiagnostics";

export const useDiagnostics = () => {
  const [revision, refresh] = useReducer((value: number) => value + 1, 0);
  const [result, notify] = useState("");
  const [loading, busy] = useState(true);
  const [clearing, setClearing] = useState(false);
  const [rows, setRows] = useState<Diagnostic[]>([]);
  const [error, fail] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [clearFailed, setClearFailed] = useState(false);
  const ask = (open: boolean) => {
    setClearFailed(false);
    setConfirm(open);
  };
  const [state, setState] = useState("failed");
  const [hours, range] = useState("168");
  const [module, filter] = useState("all");
  const saving = result === "saving";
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
        if (saving) invalidate();
        else setRows((current) => current.filter(fresh));
      },
      Math.max(0, expires(rows[rows.length - 1]!) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [rows, saving]);
  const matching = rows.filter(
    (row) =>
      fresh(row) &&
      row.created > Date.now() - Number(hours) * 3600000 &&
      (state === "all" || row.result === state) &&
      (module === "all" || row.module === module),
  );
  const { check, generation, invalidate } = useDiagnosticCheck(rows, matching, saving, () => {
    busy(false);
    setRows([]);
    notify("expired");
    ask(false);
  });
  const clear = async () => {
    setClearing(true);
    setClearFailed(false);
    try {
      await api("/diagnostics", { method: "DELETE", headers: { "x-loop-confirm": "clear" } });
      generation.current++;
      announceClear();
      setRows([]);
      notify("");
      ask(false);
      fail(false);
    } catch {
      setClearFailed(true);
    } finally {
      setClearing(false);
    }
  };
  const save = async () => {
    if (saving || !matching.length) return;
    notify("saving");
    const id = generation.current;
    if (!(await check()) || id !== generation.current) return;
    const text = matching.map((row) => JSON.stringify(report(row)) + "\n").join("");
    const outcome = await saveDiagnostics(text);
    if (id !== generation.current) return;
    if (!matching.every(fresh)) invalidate();
    else notify(outcome);
  };
  return {
    rows,
    matching,
    result,
    loading,
    error,
    clearing,
    clearFailed,
    confirm,
    state,
    hours,
    module,
    saving,
    refresh,
    notify,
    ask,
    setState,
    range,
    filter,
    clear,
    save,
    invalidate,
  };
};
