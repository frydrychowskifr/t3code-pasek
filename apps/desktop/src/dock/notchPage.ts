/**
 * Page inside the notch window at the top of the screen: the most urgent thread in one line,
 * expanding on hover into the full list. Inline CSS and script for a strict CSP data URL.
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
      #notch {
        position: absolute; top: 0; left: 50%; transform: translateX(-50%);
        box-sizing: border-box; min-width: 300px; max-width: 460px;
        background: #0e0e0f; border: 1px solid #2c2c31; border-top: none;
        border-radius: 0 0 16px 16px; padding: 7px 14px 8px;
      }
      .line { display: flex; align-items: center; gap: 10px; cursor: pointer; }
      .line .msg { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .line .msg b { font-weight: 600; }
      .attention { color: #f0a531; }
      .failed { color: #ef5b5b; }
      .done { color: #3fb97a; }
      .count { color: #9a9aa2; font-size: 12px; white-space: nowrap; }
      #list { display: none; margin-top: 8px; padding-top: 6px; border-top: 1px solid #2c2c31; }
      #notch.open #list { display: block; }
      #list .line { padding: 5px 4px; border-radius: 8px; }
      #list .line:hover { background: #222226; }
      #list .title { color: #9a9aa2; font-size: 12px; }
      ${AGENT_ICON_CSS}
    </style>
  </head>
  <body>
    <div id="notch">
      <div class="line" id="top"></div>
      <div id="list"></div>
    </div>
    <script>
      ${AGENT_ICON_SCRIPT}
      const notch = document.getElementById("notch");
      const list = document.getElementById("list");
      let items = [];

      const tone = (status) =>
        ["approval", "input", "request"].includes(status) ? "attention"
        : ["failed", "limited"].includes(status) ? "failed"
        : status === "done" ? "done" : "";

      const requestSize = () => {
        requestAnimationFrame(() => {
          const box = notch.getBoundingClientRect();
          window.t3Notch.resize({ width: box.width, height: box.height });
        });
      };

      const lineFor = (item, withTitle) => {
        const line = document.createElement("div");
        line.className = "line";
        line.append(agentIcon(item.agent, item.status, true));
        const msg = document.createElement("div");
        msg.className = "msg";
        const name = document.createElement("b");
        name.textContent = item.agentName;
        const state = document.createElement("span");
        state.className = tone(item.status);
        state.textContent = " " + (LABELS[item.status] || "");
        msg.append(name, state);
        if (withTitle) {
          const title = document.createElement("div");
          title.className = "title";
          title.textContent = item.title || "Bez tytułu";
          msg.append(title);
        }
        line.append(msg);
        line.addEventListener("click", () =>
          window.t3Notch.activate({ environmentId: item.environmentId, threadId: item.threadId }),
        );
        return line;
      };

      const render = () => {
        const first = items[0];
        const head = lineFor(first, false);
        head.id = "top";
        const rest = items.length - 1;
        if (rest > 0) {
          const count = document.createElement("div");
          count.className = "count";
          count.textContent = "+" + rest + " w toku";
          head.append(count);
        }
        document.getElementById("top").replaceWith(head);
        list.replaceChildren(...items.map((item) => lineFor(item, true)));
        requestSize();
      };

      notch.addEventListener("mouseenter", () => {
        if (items.length > 1) notch.classList.add("open");
        requestSize();
      });
      notch.addEventListener("mouseleave", () => {
        notch.classList.remove("open");
        requestSize();
      });

      window.t3Notch.onItems((state) => {
        items = state.items;
        if (items.length > 0) render();
      });
    </script>
  </body>
</html>`;

export const buildNotchDataUrl = (): string =>
  `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
