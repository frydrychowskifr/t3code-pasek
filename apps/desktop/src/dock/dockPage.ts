/**
 * Page inside the dock window: a strip of animated agent icons plus a new-thread button.
 * Hovering an icon widens the window to show a label beside it. Inline CSS and script so it
 * loads from a data URL under a strict CSP.
 */
import { AGENT_ICON_CSS, AGENT_ICON_SCRIPT } from "./agentIcon.ts";

const html = String.raw`<!doctype html>
<html lang="pl">
  <head>
    <meta charset="utf-8">
    <meta
      http-equiv="Content-Security-Policy"
      content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"
    >
    <meta name="color-scheme" content="dark">
    <style>
      html, body { margin: 0; background: transparent; overflow: hidden; }
      body {
        font: 13px/1.3 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
        color: #f2f2f3;
        user-select: none;
      }
      #wrap { position: absolute; top: 0; right: 0; display: flex; align-items: flex-start; }
      #label {
        display: none;
        margin-right: 8px;
        max-width: 230px;
        padding: 7px 10px;
        background: #0e0e0f;
        border: 1px solid #2c2c31;
        border-radius: 10px;
        pointer-events: none;
      }
      #label .t { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      #label .s { color: #9a9aa2; font-size: 12px; }
      #label.attention .s { color: #f0a531; }
      #label.failed .s { color: #ef5b5b; }
      #label.done .s { color: #3fb97a; }
      #strip {
        box-sizing: border-box;
        width: 62px;
        padding: 12px 0;
        background: #0e0e0f;
        border: 1px solid #2c2c31;
        border-right: none;
        border-radius: 16px 0 0 16px;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 12px;
      }
      .slot { position: relative; cursor: pointer; }
      .slot.selected::before {
        content: ""; position: absolute; left: -12px; top: 8px;
        width: 3px; height: 20px; border-radius: 2px; background: #ffffff;
      }
      .plus {
        box-sizing: border-box; width: 36px; height: 36px; border-radius: 11px;
        border: 1px dashed #4a4a52; color: #c9c9cf; display: grid; place-items: center;
        font-size: 20px; cursor: pointer;
      }
      .plus:hover { border-color: #8a8a92; color: #ffffff; }
      .grip {
        width: 36px; height: 14px; margin-top: -4px; cursor: grab;
        display: flex; flex-direction: column; justify-content: center; gap: 3px;
      }
      .grip i { display: block; height: 2px; border-radius: 1px; background: #4a4a52; margin: 0 8px; }
      .grip:hover i { background: #8a8a92; }
      .grip:active { cursor: grabbing; }
      ${AGENT_ICON_CSS}
    </style>
  </head>
  <body>
    <div id="wrap">
      <div id="label"><div class="t"></div><div class="s"></div></div>
      <div id="strip" role="list" aria-label="Wątki w toku"></div>
    </div>
    <script>
      ${AGENT_ICON_SCRIPT}
      const wrap = document.getElementById("wrap");
      const strip = document.getElementById("strip");
      const label = document.getElementById("label");
      const keyOf = (item) => item.environmentId + "/" + item.threadId;
      let state = { items: [], selected: null };
      let hovered = null;

      const requestSize = () => {
        requestAnimationFrame(() => {
          const box = wrap.getBoundingClientRect();
          window.t3Dock.resize({ width: box.width, height: box.height });
        });
      };

      const showLabel = (item, slot) => {
        hovered = item ? keyOf(item) : null;
        if (!item) {
          label.style.display = "none";
          requestSize();
          return;
        }
        label.querySelector(".t").textContent = item.title || "Bez tytułu";
        label.querySelector(".s").textContent = item.agentName + " · " + (LABELS[item.status] || "");
        label.className =
          ["approval", "input", "request"].includes(item.status) ? "attention"
          : ["failed", "limited"].includes(item.status) ? "failed"
          : item.status === "done" ? "done" : "";
        label.style.display = "block";
        label.style.marginTop = Math.max(0, slot.offsetTop - 2) + "px";
        requestSize();
      };

      const grip = document.createElement("div");
      grip.className = "grip";
      grip.title = "Przeciągnij, żeby przesunąć pasek";
      grip.append(document.createElement("i"), document.createElement("i"));
      grip.addEventListener("pointerdown", (event) => {
        if (event.button !== 0) return;
        grip.setPointerCapture(event.pointerId);
        window.t3Dock.drag("start");
      });
      const endDrag = () => window.t3Dock.drag("end");
      grip.addEventListener("pointerup", endDrag);
      grip.addEventListener("lostpointercapture", endDrag);
      document.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        window.t3Dock.menu();
      });

      const render = () => {
        strip.replaceChildren(grip);
        for (const item of state.items) {
          const slot = document.createElement("div");
          slot.className = "slot" + (keyOf(item) === state.selected ? " selected" : "");
          slot.setAttribute("role", "listitem");
          slot.setAttribute("aria-label", item.title + ", " + (LABELS[item.status] || ""));
          slot.append(agentIcon(item.agent, item.status, false));
          slot.addEventListener("mouseenter", () => showLabel(item, slot));
          slot.addEventListener("mouseleave", () => showLabel(null));
          slot.addEventListener("click", () =>
            window.t3Dock.activate({ environmentId: item.environmentId, threadId: item.threadId }),
          );
          strip.append(slot);
        }
        const plus = document.createElement("div");
        plus.className = "plus";
        plus.textContent = "+";
        plus.title = "Nowa rozmowa";
        plus.addEventListener("click", () => window.t3Dock.newThread());
        strip.append(plus);
        if (hovered !== null && !state.items.some((item) => keyOf(item) === hovered)) {
          showLabel(null);
        }
        requestSize();
      };

      window.t3Dock.onItems((next) => {
        state = next;
        render();
      });
    </script>
  </body>
</html>`;

export const buildDockDataUrl = (): string =>
  `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
