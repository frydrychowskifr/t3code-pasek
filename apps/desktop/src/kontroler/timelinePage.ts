/**
 * Kontroler widget (local addition): the day's axis at a screen edge. Each Kontroler entry is a
 * short mark at its hour, a white line marks now, and the next timed entry swells out of the
 * strip as it nears. Hovering a mark shows a card with quick actions.
 */
import { LIQUID_SCRIPT, LIQUID_SVG_DEFS } from "../dock/liquid.ts";

export const TIMELINE_LAYOUT = { windowWidth: 340, strip: 54, pad: 64 } as const;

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
      html, body { margin: 0; width: 100%; height: 100%; background: transparent; overflow: hidden; }
      body { font: 12px/1.35 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
             color: #f2f2f3; user-select: none; }
      svg.goo { position: absolute; inset: 0; width: 100%; height: 100%; }
      .hour { position: absolute; width: 22px; text-align: center; color: #8d8d96; font-size: 10px; }
      .mark { position: absolute; width: 18px; height: 4px; border-radius: 2px; background: #ffffff; }
      .mark.przypomnienie { background: #3fb9b0; }
      .mark.overdue { background: #f08a3c; }
      .mark.question { background: #8b6cf0; }
      .mark.working { background: #6b7a8f; }
      .mark.hover { height: 6px; margin-top: -1px; }
      #now { position: absolute; height: 2px; background: #ffffff; }
      #untimed { position: absolute; color: #8d8d96; font-size: 9px; }
      #card { position: absolute; width: 250px; display: none; padding: 12px 14px; border-radius: 12px;
              background: #141416; box-shadow: 0 0 0 1px #26262b; }
      #card .t { font-weight: 600; font-size: 13px; color: #ffffff; }
      #card .d { color: #9a9aa2; margin-top: 2px; }
      #card .w { color: #c9c9cf; margin-top: 6px; }
      #card .w.overdue { color: #f08a3c; }
      #card .w.question { color: #b9a6ff; }
      #card .b { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
      #card button { font: inherit; color: #e6e6e8; background: transparent; border: 1px solid #3a3a41;
                     border-radius: 6px; padding: 4px 9px; cursor: pointer; }
      #card button:hover { border-color: #8a8a92; color: #ffffff; }
      #card button.main { background: #ffffff; color: #111113; border-color: #ffffff; }
      #card button:disabled { opacity: .5; cursor: default; }
    </style>
  </head>
  <body>
    <svg class="goo">
      ${LIQUID_SVG_DEFS}
      <g id="shapes" filter="url(#goo)" fill="#000000"></g>
    </svg>
    <div id="marks"></div>
    <div id="now"></div>
    <div id="card"><div class="t"></div><div class="d"></div><div class="w"></div><div class="b"></div></div>
    <script>
      ${LIQUID_SCRIPT}
      const L = ${JSON.stringify(TIMELINE_LAYOUT)};
      const W = () => window.innerWidth;
      const H = () => window.innerHeight;
      let state = { side: "left", hoursFrom: 8, hoursTo: 18, entries: [], connected: false,
                    error: null, actions: true, motion: true };
      const shapes = document.getElementById("shapes");
      const marksEl = document.getElementById("marks");
      const nowEl = document.getElementById("now");
      const card = document.getElementById("card");
      const edge = svgEl("rect", shapes);
      const body = svgEl("rect", shapes);
      const bulge = svgEl("circle", shapes);

      const left = () => state.side !== "right";
      /** x measured from the screen edge, turned into a page x. */
      const X = (x, width = 0) => (left() ? x : W() - x - width);
      const minutes = (time) => {
        const [h, m] = time.split(":").map(Number);
        return h * 60 + m;
      };
      const nowMinutes = () => {
        const d = new Date();
        return d.getHours() * 60 + d.getMinutes();
      };
      const today = () => {
        const d = new Date();
        return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" +
          String(d.getDate()).padStart(2, "0");
      };
      const untimed = () => state.entries.filter((e) => !e.time || e.date !== today());
      const timed = () => state.entries.filter((e) => e.time && e.date === today());
      const axisTop = () => L.pad + 24 + untimed().length * 10;
      const axisBottom = () => H() - L.pad;
      const yOf = (time) => {
        const from = state.hoursFrom * 60, to = state.hoursTo * 60;
        const t = Math.max(from, Math.min(to, minutes(time)));
        return axisTop() + ((t - from) / (to - from)) * (axisBottom() - axisTop());
      };
      const nextEntry = () => {
        const now = nowMinutes();
        return timed()
          .filter((e) => e.state !== "overdue" && minutes(e.time) >= now - 5)
          .sort((a, b) => minutes(a.time) - minutes(b.time))[0] ?? null;
      };

      let rows = [];
      const build = () => {
        marksEl.replaceChildren();
        rows = [];
        if (untimed().length > 0) {
          const label = document.createElement("div");
          label.id = "untimed";
          label.textContent = "bez godz.";
          label.style.left = X(6, 40) + "px";
          label.style.top = (L.pad - 2) + "px";
          marksEl.append(label);
        }
        untimed().forEach((entry, i) => rows.push({ entry, y: L.pad + 16 + i * 10 }));
        for (const entry of timed()) rows.push({ entry, y: yOf(entry.time) });
        for (let h = state.hoursFrom; h <= state.hoursTo; h++) {
          const el = document.createElement("div");
          el.className = "hour";
          el.textContent = String(h);
          el.style.left = X(4, 22) + "px";
          el.style.top = (yOf(String(h).padStart(2, "0") + ":00") - 7) + "px";
          marksEl.append(el);
        }
        for (const row of rows) {
          const el = document.createElement("div");
          el.className = "mark " + row.entry.kind + " " + row.entry.state;
          el.style.left = X(28, 18) + "px";
          el.style.top = (row.y - 2) + "px";
          row.el = el;
          marksEl.append(el);
        }
        placeNow();
        Liquid.wake();
      };
      const placeNow = () => {
        const now = nowMinutes();
        const visible = now >= state.hoursFrom * 60 && now <= state.hoursTo * 60;
        nowEl.style.display = visible ? "block" : "none";
        const time = String(Math.floor(now / 60)).padStart(2, "0") + ":" + String(now % 60).padStart(2, "0");
        nowEl.style.left = X(0, L.strip) + "px";
        nowEl.style.width = L.strip + "px";
        nowEl.style.top = (yOf(time) - 1) + "px";
        const next = nextEntry();
        const soon = next ? minutes(next.time) - now : Infinity;
        Liquid.spring("bulge", soon <= 60 ? 16 : soon <= 180 ? 9 : 0, 0.12, 0.7);
        Liquid.spring("bulgeY", next ? yOf(next.time) : H() / 2, 0.12, 0.8);
        if (soon <= 15 && state.motion) Liquid.kick("bulge", 4);
      };

      const render = () => {
        const top = L.pad - 16, bottom = H() - L.pad + 16;
        setAttrs(edge, { x: X(-60, 61), y: top - 30, width: 61, height: bottom - top + 60 });
        setAttrs(body, { x: X(-40, L.strip + 40), y: top, width: L.strip + 40, height: bottom - top, rx: 26 });
        const r = Math.max(0, Liquid.value("bulge"));
        setAttrs(bulge, { cx: X(L.strip + r * 0.35), cy: Liquid.value("bulgeY"), r });
        reportShape();
      };

      let sentShape = "";
      const reportShape = () => {
        const rects = [{ x: X(0, L.strip + 30), y: L.pad - 50, width: L.strip + 30, height: H() - 2 * L.pad + 100 }];
        if (card.style.display === "block") {
          const box = card.getBoundingClientRect();
          rects.push({ x: box.left - 4, y: box.top - 4, width: box.width + 8, height: box.height + 8 });
        }
        const rounded = rects.map((rect) => ({
          x: Math.max(0, Math.floor(rect.x)), y: Math.max(0, Math.floor(rect.y)),
          width: Math.ceil(rect.width), height: Math.ceil(rect.height),
        }));
        const serialized = JSON.stringify(rounded);
        if (serialized === sentShape) return;
        sentShape = serialized;
        window.t3Kontroler.shape(rounded);
      };

      const whenText = (entry) => {
        if (entry.state === "question") return "Agent czeka na Twoją odpowiedź";
        if (entry.state === "overdue") return "Po terminie";
        if (entry.state === "working") return "Agent nad tym pracuje";
        if (!entry.time || entry.date !== today()) return "Dziś, bez godziny";
        const diff = minutes(entry.time) - nowMinutes();
        if (diff < 0) return entry.time + " · minęło " + Math.abs(diff) + " min";
        const h = Math.floor(diff / 60), m = diff % 60;
        return entry.time + " · za " + (h > 0 ? h + " h " : "") + m + " min";
      };
      const ACTIONS = {
        kontrola: [["Za godzinę", "later1"], ["Za 2 godz.", "later2"], ["Jutro", "tomorrow"]],
        przypomnienie: [["Załatwione", "done", true], ["Jutro", "tomorrow"]],
        zadanie: [],
      };
      let shownEntry = null;
      const showCard = (row) => {
        shownEntry = row ? row.entry : null;
        for (const r of rows) r.el.classList.toggle("hover", r === row);
        if (!row) {
          card.style.display = "none";
          Liquid.wake();
          return;
        }
        const entry = row.entry;
        card.querySelector(".t").textContent = entry.title;
        card.querySelector(".d").textContent = entry.detail;
        const when = card.querySelector(".w");
        when.textContent = whenText(entry);
        when.className = "w " + entry.state;
        const buttons = card.querySelector(".b");
        buttons.replaceChildren();
        const actions = state.actions ? ACTIONS[entry.kind] : [];
        for (const [label, action, main] of [...actions, ["Otwórz", "open"]]) {
          const button = document.createElement("button");
          button.textContent = label;
          if (main) button.className = "main";
          button.addEventListener("click", () => {
            for (const b of buttons.children) b.disabled = true;
            window.t3Kontroler.act({ id: entry.id, kind: entry.kind, action, link: entry.link,
                                     time: entry.time });
            if (action !== "open") showCard(null);
          });
          buttons.append(button);
        }
        card.style.display = "block";
        card.style.left = X(L.strip + 18, 250) + "px";
        card.style.top = Math.max(8, Math.min(H() - card.offsetHeight - 8, row.y - 24)) + "px";
        Liquid.wake();
      };

      // Clicks pass through the window except over the strip and the card.
      let hitInside = false;
      let hideTimer = null;
      const overStrip = (x) => (left() ? x <= L.strip + 8 : x >= W() - L.strip - 8);
      const overCard = (x, y) => {
        if (card.style.display !== "block") return false;
        const box = card.getBoundingClientRect();
        return x >= box.left - 6 && x <= box.right + 6 && y >= box.top - 6 && y <= box.bottom + 6;
      };
      document.addEventListener("mousemove", (event) => {
        const { clientX: x, clientY: y } = event;
        const inside = overStrip(x) || overCard(x, y);
        if (inside !== hitInside) {
          hitInside = inside;
          window.t3Kontroler.hit(inside);
        }
        if (overCard(x, y)) {
          clearTimeout(hideTimer);
          return;
        }
        if (overStrip(x)) {
          clearTimeout(hideTimer);
          let best = null;
          for (const row of rows) {
            if (Math.abs(row.y - y) <= 7 && (!best || Math.abs(row.y - y) < Math.abs(best.y - y))) best = row;
          }
          if (best && best.entry !== shownEntry) showCard(best);
          return;
        }
        clearTimeout(hideTimer);
        hideTimer = setTimeout(() => showCard(null), 350);
      });
      window.t3Kontroler.onPointerOut(() => {
        hitInside = false;
        clearTimeout(hideTimer);
        hideTimer = setTimeout(() => showCard(null), 350);
      });
      document.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        window.t3Kontroler.menu();
      });

      Liquid.spring("bulge", 0, 0.12, 0.7);
      Liquid.spring("bulgeY", 0, 0.12, 0.8);
      Liquid.setLively(() => false);
      Liquid.setRender(render);
      window.t3Kontroler.onState((next) => {
        state = next;
        Liquid.setMotion(next.motion !== false);
        if (shownEntry && !state.entries.some((e) => e.id === shownEntry.id)) showCard(null);
        build();
      });
      window.addEventListener("resize", build);
      setInterval(placeNow, 30000);
    </script>
  </body>
</html>`;

export const buildTimelineDataUrl = (): string =>
  `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
