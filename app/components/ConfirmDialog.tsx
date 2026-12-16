import { useEffect, useRef } from "react";

export type Confirmation = {
  title: string;
  body: string;
  confirmLabel: string;
  onConfirm: () => void;
};

export function ConfirmDialog({
  confirmation,
  onClose,
}: {
  confirmation: Confirmation | null;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (confirmation && !dialog.open) dialog.showModal();
    if (!confirmation && dialog.open) dialog.close();
  }, [confirmation]);

  return (
    <dialog ref={ref} className="bx-dialog" onClose={onClose}>
      <h2 className="bx-title">{confirmation?.title}</h2>
      <p className="bx-muted">{confirmation?.body}</p>
      <div className="bx-row" style={{ justifyContent: "flex-end" }}>
        <button type="button" className="bx-btn" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="bx-btn bx-btn--critical"
          onClick={() => {
            confirmation?.onConfirm();
            onClose();
          }}
        >
          {confirmation?.confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
