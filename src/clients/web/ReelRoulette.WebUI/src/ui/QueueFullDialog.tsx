import { useId, useRef } from "preact/hooks";
import { QUEUE_FULL, queueHoldsText } from "../queue/queueFull";
import { useApp } from "./appContext";
import { Dialog } from "./Dialog";

/**
 * The Queue is full dialog, which what would add to a full queue opens: it gives the queue's limit and how to keep
 * playing, its Settings opening the Playback settings, where Drop oldest files automatically is, and offers Clear queue
 * and Close. Close starts focused.
 */
export function QueueFullDialog() {
  const { queueFull } = useApp();
  return queueFull.shown.value ? <QueueFullDialogContent /> : null;
}

function QueueFullDialogContent() {
  const { queueFull, queueTab, panel, settings, store } = useApp();
  const titleId = useId();
  const close = useRef<HTMLButtonElement>(null);

  async function clearQueue(): Promise<void> {
    if (await queueTab.clearQueue()) {
      queueFull.close();
    }
  }

  function openSettings(): void {
    queueFull.close();
    panel.showTab("settings");
    settings.revealPlaybackSettings();
  }

  return (
    <Dialog id="queue-full-dialog" role="alertdialog" labelledBy={titleId} onCancel={queueFull.close} initialFocus={close}>
      <div class="dialog-body">
        <h3 id={titleId}>{QUEUE_FULL}</h3>
        <p class="dialog-message">
          {queueHoldsText(store.queueLimit.value)} To keep playing, clear the queue or remove files from it. To make room
          automatically, turn on Drop oldest files automatically in{" "}
          <button type="button" class="text-link" onClick={openSettings}>
            Settings
          </button>
          .
        </p>
        <div class="dialog-actions">
          <button type="button" class="btn" onClick={() => void clearQueue()}>
            Clear queue
          </button>
          <span class="dialog-spacer" />
          <button ref={close} type="button" class="btn" onClick={queueFull.close}>
            Close
          </button>
        </div>
      </div>
    </Dialog>
  );
}
