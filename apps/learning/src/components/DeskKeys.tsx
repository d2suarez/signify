"use client";

import { useEffect, useRef } from "react";
import type { Dict } from "@/lib/i18n";

/** The grading screen's list of keys, with the switch that turns the letter and number keys off. */
export default function DeskKeys({ open, on, rubric, onOn, onClose, d }: {
  open: boolean; on: boolean; rubric: boolean; onOn: (on: boolean) => void; onClose: () => void; d: Dict;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    if (open && el && !el.open) el.showModal();
    if (!open && el?.open) el.close();
  }, [open]);
  const always: [string[], string][] = [
    [["Enter"], d.kbEnter], [["Ctrl / ⌘", "Enter"], d.kbCtrlEnter], [["↑", "↓"], d.kbArrows], [["Esc"], d.kbEsc],
  ];
  const letters: [string[], string][] = [
    ...(rubric ? [[["0–9"], d.kbLevel], [["R"], d.kbRubric]] as [string[], string][] : []),
    [["G"], d.kbScore], [["C"], d.kbComment], [["B"], d.kbBank], [["W"], d.kbWork],
    [["M"], d.missing], [["L"], d.late], [["X"], d.exempt],
    [["N"], d.kbNext], [["P"], d.kbPrevious], [["U"], d.kbTodo], [["S"], d.kbSave], [["?"], d.kbHelp],
  ];
  const list = (rows: [string[], string][]) => (
    <dl className="keys">
      {rows.map(([keys, what]) => (
        <div key={keys.join()}><dt>{keys.map((k) => <kbd key={k}>{k}</kbd>)}</dt><dd>{what}</dd></div>
      ))}
    </dl>
  );
  return (
    <dialog ref={dialog} className="dialog keys-dialog" aria-labelledby="keys-title" onClose={onClose}
      onClick={(e) => { if (e.target === dialog.current) onClose(); }}>
      <div className="dialog-in">
        <h2 id="keys-title" style={{ margin: 0 }}>{d.kbTitle}</h2>
        {list(always)}
        <label className="check" style={{ whiteSpace: "normal" }}>
          <input type="checkbox" checked={on} onChange={(e) => onOn(e.target.checked)} /> {d.kbOn}
        </label>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>{d.kbOnHint}</p>
        {on && list(letters)}
        <button type="button" className="btn btn-primary" style={{ alignSelf: "flex-end" }} onClick={onClose}>{d.close}</button>
      </div>
    </dialog>
  );
}
