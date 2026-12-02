/** Desktop dock (local addition): window controls for the dock's frameless chat window. */
import { useGT } from "gt-react";
import { PinIcon, PinOffIcon, SquareArrowOutUpRightIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";

export function MiniChatControls() {
  const gt = useGT();
  const dock = window.desktopBridge?.dock;
  const [pinned, setPinned] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors the desktop host's pin state, pushed over IPC
  useEffect(() => dock?.onMiniChatPinned(setPinned), [dock]);
  if (!dock) return null;
  const button =
    "grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground [-webkit-app-region:no-drag]";
  return (
    <>
      {/* The window has no frame: this top strip is where it can be dragged from. */}
      <div className="fixed inset-x-0 top-0 z-[60] h-2 [-webkit-app-region:drag]" />
      {/* A transparent window cannot be resized from its edges on Windows: this corner can. */}
      <div
        role="separator"
        aria-label={gt("Resize chat window")}
        className="fixed bottom-0 left-0 z-[61] size-5 cursor-nesw-resize [-webkit-app-region:no-drag]"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          dock.miniChatControl("resize-start");
        }}
        onPointerUp={() => dock.miniChatControl("resize-end")}
        onLostPointerCapture={() => dock.miniChatControl("resize-end")}
      >
        <svg viewBox="0 0 20 20" className="size-5 text-muted-foreground/60" aria-hidden>
          <path d="M5 9v6h6M5 15l7-7" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </div>
      <div className="fixed right-2 top-2 z-[61] flex items-center gap-0.5 rounded-lg border border-border bg-popover/95 p-0.5 shadow-sm">
        <button
          type="button"
          className={button}
          aria-label={pinned ? gt("Unpin chat window") : gt("Pin chat window")}
          aria-pressed={pinned}
          onClick={() => dock.miniChatControl(pinned ? "unpin" : "pin")}
        >
          {pinned ? <PinOffIcon className="size-4" /> : <PinIcon className="size-4" />}
        </button>
        <button
          type="button"
          className={button}
          aria-label={gt("Open in the main window")}
          onClick={() => dock.miniChatControl("open-main")}
        >
          <SquareArrowOutUpRightIcon className="size-4" />
        </button>
        <button
          type="button"
          className={button}
          aria-label={gt("Close chat window")}
          onClick={() => dock.miniChatControl("close")}
        >
          <XIcon className="size-4" />
        </button>
      </div>
    </>
  );
}
