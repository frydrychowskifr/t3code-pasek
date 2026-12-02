/**
 * Page shown inside the desktop dock window. Self-contained (inline CSS and script) so it
 * loads from a data URL under a strict CSP, like the preview picture-in-picture window.
 *
 * Collapsed it is a narrow strip of tiles; hovering expands it to show titles and status.
 * Status is carried by the tile border colour and a text label, not by dots or badges.
 */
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
      :root {
        --bg: #0e0e0f;
        --tile: #1d1d20;
        --tile-hover: #2a2a2e;
        --text: #f2f2f3;
        --muted: #9a9aa2;
        --line: #2c2c31;
        --working: #5b8cff;
        --attention: #f0a531;
        --failed: #ef5b5b;
        --done: #3fb97a;
        --idle: #6b6b74;
      }
      html, body { margin: 0; background: transparent; overflow: hidden; }
      body {
        font: 13px/1.3 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
        color: var(--text);
        user-select: none;
        -webkit-user-select: none;
      }
      #strip {
        position: absolute;
        top: 0;
        right: 0;
        box-sizing: border-box;
        width: 64px;
        padding: 10px 0 10px 12px;
        background: var(--bg);
        border: 1px solid var(--line);
        border-right: none;
        border-radius: 16px 0 0 16px;
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      body.expanded #strip { width: 320px; padding-right: 10px; }
      .head {
        display: none;
        padding: 2px 6px 6px 2px;
        color: var(--muted);
        font-size: 12px;
        border-bottom: 1px solid var(--line);
        margin-bottom: 2px;
      }
      body.expanded .head { display: block; }
      .row {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 2px;
        border-radius: 10px;
        cursor: pointer;
      }
      body.expanded .row:hover { background: var(--tile-hover); }
      .tile {
        flex: none;
        box-sizing: border-box;
        width: 38px;
        height: 38px;
        border-radius: 10px;
        background: var(--tile);
        border: 2px solid var(--idle);
        display: grid;
        place-items: center;
        font-weight: 600;
        font-size: 13px;
        letter-spacing: 0.02em;
      }
      .row:hover .tile { background: var(--tile-hover); }
      .s-working .tile, .s-preparing .tile { border-color: var(--working); animation: breathe 1.6s ease-in-out infinite; }
      .s-approval .tile, .s-input .tile, .s-request .tile { border-color: var(--attention); }
      .s-failed .tile, .s-limited .tile { border-color: var(--failed); }
      .s-done .tile { border-color: var(--done); }
      .s-waiting .tile { border-color: var(--idle); }
      @keyframes breathe { 50% { border-color: #2d4a8f; } }
      .text { display: none; min-width: 0; flex: 1; }
      body.expanded .text { display: block; }
      .title { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .status { font-size: 12px; color: var(--muted); margin-top: 1px; }
      .s-approval .status, .s-input .status, .s-request .status { color: var(--attention); }
      .s-failed .status, .s-limited .status { color: var(--failed); }
      .s-done .status { color: var(--done); }
      @media (prefers-reduced-motion: reduce) { .tile { animation: none !important; } }
    </style>
  </head>
  <body>
    <div id="strip" role="list" aria-label="Wątki w toku">
      <div class="head" id="head"></div>
    </div>
    <script>
      const LABELS = {
        approval: "Czeka na Twoją zgodę",
        input: "Czeka na Twoją odpowiedź",
        request: "Gość czeka na odpowiedź",
        preparing: "Przygotowuje się",
        working: "Pracuje",
        waiting: "Czeka na podzadanie",
        failed: "Błąd",
        limited: "Limit użycia",
        done: "Skończył – nie widziałeś",
      };
      const strip = document.getElementById("strip");
      const head = document.getElementById("head");
      let items = [];

      const initials = (title) => {
        const words = String(title || "").trim().split(/\s+/).filter(Boolean);
        if (words.length === 0) return "T3";
        const letters = words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[1][0];
        return letters.toUpperCase();
      };

      const requestSize = () => {
        requestAnimationFrame(() => {
          const box = strip.getBoundingClientRect();
          window.t3Dock.resize({ width: box.width, height: box.height });
        });
      };

      const render = () => {
        for (const row of strip.querySelectorAll(".row")) row.remove();
        head.textContent = "W toku: " + items.length;
        for (const item of items) {
          const row = document.createElement("div");
          row.className = "row s-" + item.status;
          row.setAttribute("role", "listitem");
          row.title = item.title + " · " + (LABELS[item.status] || "");
          const tile = document.createElement("div");
          tile.className = "tile";
          tile.textContent = initials(item.title);
          const text = document.createElement("div");
          text.className = "text";
          const title = document.createElement("div");
          title.className = "title";
          title.textContent = item.title || "Bez tytułu";
          const status = document.createElement("div");
          status.className = "status";
          status.textContent = LABELS[item.status] || "";
          text.append(title, status);
          row.append(tile, text);
          row.addEventListener("click", () =>
            window.t3Dock.activate({ environmentId: item.environmentId, threadId: item.threadId }),
          );
          strip.append(row);
        }
        requestSize();
      };

      strip.addEventListener("mouseenter", () => {
        document.body.classList.add("expanded");
        requestSize();
      });
      strip.addEventListener("mouseleave", () => {
        document.body.classList.remove("expanded");
        requestSize();
      });

      window.t3Dock.onItems((next) => {
        items = next;
        render();
      });
    </script>
  </body>
</html>`;

export const buildDockDataUrl = (): string =>
  `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
