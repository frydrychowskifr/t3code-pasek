/**
 * Page inside the dock window: a liquid strip melting out of the right screen edge, with
 * agent icons, a new-chat button and a grip. When the chat window is open, a liquid neck
 * joins the strip to it. The window is wider than the strip and lets clicks through
 * wherever nothing is drawn.
 */
import { AGENT_ICON_CSS, AGENT_ICON_SCRIPT } from "./agentIcon.ts";
import { LIQUID_SCRIPT, LIQUID_SVG_DEFS } from "./liquid.ts";

/** Layout in CSS px; the desktop module uses the same numbers to size and place windows. */
export const DOCK_LAYOUT = {
  windowWidth: 400,
  body: 62,
  neck: 34,
  pad: 44,
  inner: 12,
  grip: 18,
  slot: 52,
  plus: 46,
} as const;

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
      body {
        font: 13px/1.3 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
        color: #f2f2f3;
        user-select: none;
      }
      svg.goo { position: absolute; inset: 0; width: 100%; height: 100%; }
      #items { position: absolute; inset: 0; }
      .slot { position: absolute; width: 36px; height: 36px; cursor: pointer; }
      .slot .agent { position: absolute; inset: 0; }
      .slot.selected::before {
        content: ""; position: absolute; left: -11px; top: 8px;
        width: 3px; height: 20px; border-radius: 2px; background: #ffffff;
      }
      .plus {
        position: absolute; box-sizing: border-box; width: 36px; height: 36px;
        border-radius: 11px; border: 1px dashed #4a4a52; color: #c9c9cf;
        display: grid; place-items: center; font-size: 20px; cursor: pointer;
      }
      .plus:hover { border-color: #8a8a92; color: #ffffff; }
      .close {
        position: absolute; left: -9px; top: -9px; width: 18px; height: 18px; z-index: 2;
        display: none; place-items: center; border-radius: 6px; cursor: pointer;
        background: #2a2a2e; color: #e6e6e8; font-size: 13px; line-height: 1;
        border: 1px solid #000000;
      }
      .close:hover { background: #ef5b5b; color: #ffffff; }
      .slot.hover .close { display: grid; }
      .grip {
        position: absolute; width: 36px; height: 20px; margin-top: -3px; cursor: grab;
        display: flex; flex-direction: column; justify-content: center; gap: 3px;
      }
      .grip i { display: block; height: 2px; border-radius: 1px; background: #4a4a52; margin: 0 8px; }
      .grip:hover i { background: #8a8a92; }
      #label {
        position: absolute; display: none; max-width: 220px; padding: 7px 10px;
        background: #000000; border-radius: 12px; pointer-events: none;
      }
      #label .t { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      #label .s { color: #9a9aa2; font-size: 12px; }
      #label { max-width: 300px; min-width: 220px; }
      #label .u .when { color: #7c7c84; }
      #label.attention .s { color: #f0a531; }
      #label.failed .s { color: #ef5b5b; }
      #label.done .s { color: #3fb97a; }
      #label .u { display: grid; grid-template-columns: auto 1fr auto auto; gap: 3px 8px; margin-top: 7px;
                  white-space: nowrap;
                  color: #c9c9cf; font-size: 12px; align-items: center; }
      #label .u .bar { height: 4px; border-radius: 2px; background: #2c2c31; min-width: 60px; overflow: hidden; }
      #label .u .bar i { display: block; height: 100%; background: #e6e6e8; }
      #label .u .low i { background: #ef5b5b; }
      .ring { position: absolute; inset: -5px; pointer-events: none; }
      .ring circle { fill: none; stroke-width: 2.5; }
      .ring .track { stroke: #26262a; }
      .ring .left { stroke: #3fb97a; stroke-linecap: round; }
      .ring .left.mid { stroke: #f0a531; }
      .ring .left.low { stroke: #ef5b5b; }
      ${AGENT_ICON_CSS}
    </style>
  </head>
  <body>
    <svg class="goo" id="svg">
      ${LIQUID_SVG_DEFS}
      <clipPath id="clip"><rect id="clipRect" x="0" y="0" width="100%" height="100%"/></clipPath>
      <g clip-path="url(#clip)"><g id="shapes" filter="url(#goo)" fill="#000000"></g></g>
    </svg>
    <div id="items"></div>
    <div id="label"><div class="t"></div><div class="s"></div><div class="u"></div></div>
    <script>
      ${AGENT_ICON_SCRIPT}
      ${LIQUID_SCRIPT}
      const L = ${JSON.stringify(DOCK_LAYOUT)};
      const shapes = document.getElementById("shapes");
      const itemsEl = document.getElementById("items");
      const label = document.getElementById("label");
      const clipRect = document.getElementById("clipRect");
      const keyOf = (item) => item.environmentId + "/" + item.threadId;
      const edge = svgEl("rect", shapes);
      const body = svgEl("rect", shapes);
      // Up to two bridges to the chat, each flaring where it meets the chat's edge.
      const BRIDGES = [0, 1].map(() => ({
        rect: svgEl("rect", shapes),
        flareTop: svgEl("circle", shapes),
        flareBottom: svgEl("circle", shapes),
      }));
      // Every opening pours a little differently: one bridge or two, thin or thick.
      const BRIDGE_STYLES = [
        [{ dy: 0, h: 30 }],
        [{ dy: 0, h: 18 }],
        [{ dy: 0, h: 40 }],
        [{ dy: -13, h: 14 }, { dy: 14, h: 12 }],
        [{ dy: -6, h: 24 }, { dy: 24, h: 9 }],
        [{ dy: -20, h: 10 }, { dy: 6, h: 22 }],
      ];
      let bridgeStyle = BRIDGE_STYLES[0];
      const BLOBS = [
        { fy: 0.06, r: 13, speed: 0.0010, amp: 6 },
        { fy: 0.34, r: 9, speed: 0.0013, amp: 6 },
        { fy: 0.62, r: 12, speed: 0.0008, amp: 6 },
        { fy: 0.95, r: 10, speed: 0.0012, amp: 5 },
      ].map((blob, i) => ({ ...blob, phase: i * 1.7, el: svgEl("circle", shapes) }));

      let state = { items: [], selected: null, chat: null, motion: true };
      let anchors = {};
      let hovered = null;
      let hitInside = false;
      let dragging = false;
      let slotRects = [];

      const W = () => window.innerWidth;
      const bodyHeight = () => L.inner + L.grip + state.items.length * L.slot + L.plus + L.inner;
      const lively = () =>
        state.items.some((item) => !["idle", "done", "failed", "limited"].includes(item.status));

      const render = (now) => {
        const w = W();
        const top = L.pad;
        const h = Liquid.value("height");
        const x = w - L.body;
        setAttrs(edge, { x: w - 1, y: top - 34, width: 60, height: h + 68 });
        setAttrs(body, { x, y: top, width: L.body + 40, height: h, rx: 26 });
        for (const blob of BLOBS) {
          const d = drift(now, blob.speed, blob.phase, blob.amp);
          setAttrs(blob.el, {
            cx: x + 4 + d.x,
            cy: top + blob.fy * h + d.y,
            r: Math.max(0, blob.r + d.r),
          });
        }
        // Bridges to the chat window; the clip keeps every shape off the chat itself.
        const open = Liquid.value("open");
        const chatEdge = x - L.neck;
        setAttrs(clipRect, { x: chatEdge, width: w - chatEdge });
        const neckY = Liquid.value("neckY");
        BRIDGES.forEach((bridge, i) => {
          const style = bridgeStyle[i];
          if (!style || open <= 0.02 || !state.chat) {
            setAttrs(bridge.rect, { width: 0, height: 0 });
            setAttrs(bridge.flareTop, { r: 0 });
            setAttrs(bridge.flareBottom, { r: 0 });
            return;
          }
          const grow = Math.min(1, open * (1 + i * 0.25)) * (i === 0 ? 1 : Math.max(0, open * 1.3 - 0.3));
          const cy = neckY + style.dy;
          const h = style.h * grow;
          setAttrs(bridge.rect, {
            x: chatEdge - 10, y: cy - h / 2, width: L.neck + 30, height: h, rx: Math.min(12, h / 2),
          });
          const flare = Math.max(0, (style.h * 0.35 + 4) * grow);
          setAttrs(bridge.flareTop, { cx: chatEdge - 2, cy: cy - h / 2 - flare * 0.45, r: flare });
          setAttrs(bridge.flareBottom, { cx: chatEdge - 2, cy: cy + h / 2 + flare * 0.45, r: flare });
        });
      };

      const showLabel = (item, y) => {
        hovered = item ? keyOf(item) : null;
        // A frame reports the label's area to the window shape.
        Liquid.wake();
        if (!item) {
          label.style.display = "none";
          return;
        }
        label.querySelector(".t").textContent = item.name || item.title || "Bez tytułu";
        label.querySelector(".s").textContent = item.agentName + " · " + (LABELS[item.status] || "");
        const usage = label.querySelector(".u");
        usage.replaceChildren();
        for (const window of item.usage || []) {
          const name = document.createElement("span");
          name.textContent =
            window.kind === "session" ? "5 godz." : window.kind === "weekly" ? "Tydzień" : window.label;
          const bar = document.createElement("span");
          bar.className = "bar" + (window.remaining < 20 ? " low" : "");
          const fill = document.createElement("i");
          fill.style.width = Math.max(0, Math.min(100, window.remaining)) + "%";
          bar.append(fill);
          const left = document.createElement("span");
          left.textContent = Math.round(window.remaining) + "%";
          const when = document.createElement("span");
          when.className = "when";
          when.textContent = resetText(window.resetsAt);
          usage.append(name, bar, left, when);
        }
        usage.style.display = usage.childElementCount ? "grid" : "none";
        label.className =
          ["approval", "input", "request"].includes(item.status) ? "attention"
          : ["failed", "limited"].includes(item.status) ? "failed"
          : item.status === "done" ? "done" : "";
        label.style.display = "block";
        label.style.right = (L.body + 18) + "px";
        label.style.top = Math.max(0, y - 4) + "px";
      };

      const resetText = (iso) => {
        if (!iso) return "";
        const minutes = Math.round((Date.parse(iso) - Date.now()) / 60000);
        if (!Number.isFinite(minutes) || minutes <= 0) return "";
        const h = Math.floor(minutes / 60);
        const d = Math.floor(h / 24);
        if (d >= 1) return "reset za " + d + " d " + (h % 24) + " h";
        return "reset za " + (h > 0 ? h + " h " : "") + (minutes % 60) + " min";
      };
      /** A thin ring around the icon: how much of the tightest usage window is left. */
      const usageRing = (item) => {
        const windows = item.usage || [];
        if (windows.length === 0) return null;
        const left = Math.min(...windows.map((window) => window.remaining));
        const svg = document.createElementNS(SVG_NS, "svg");
        svg.setAttribute("class", "ring");
        svg.setAttribute("viewBox", "0 0 46 46");
        const r = 21;
        const track = svgEl("circle", svg);
        setAttrs(track, { class: "track", cx: 23, cy: 23, r });
        const arc = svgEl("circle", svg);
        const length = 2 * Math.PI * r;
        setAttrs(arc, {
          class: "left" + (left < 20 ? " low" : left < 50 ? " mid" : ""),
          cx: 23, cy: 23, r,
          "stroke-dasharray": (length * Math.max(0, Math.min(100, left))) / 100 + " " + length,
          transform: "rotate(-90 23 23)",
        });
        return svg;
      };

      const place = (el, y) => {
        el.style.left = (W() - L.body + 13) + "px";
        el.style.top = y + "px";
      };

      const buildItems = () => {
        itemsEl.replaceChildren();
        const grip = document.createElement("div");
        grip.className = "grip";
        grip.title = "Przeciągnij, żeby przesunąć pasek";
        grip.append(document.createElement("i"), document.createElement("i"));
        grip.addEventListener("pointerdown", (event) => {
          if (event.button !== 0) return;
          grip.setPointerCapture(event.pointerId);
          dragging = true;
          showLabel(null);
          window.t3Dock.drag("start");
        });
        const endDrag = () => {
          if (!dragging) return;
          dragging = false;
          window.t3Dock.drag("end");
        };
        grip.addEventListener("pointerup", endDrag);
        grip.addEventListener("lostpointercapture", endDrag);
        place(grip, L.pad + L.inner);
        itemsEl.append(grip);

        let y = L.pad + L.inner + L.grip;
        anchors = {};
        slotRects = [];
        for (const item of state.items) {
          const slot = document.createElement("div");
          slot.className = "slot" + (keyOf(item) === state.selected ? " selected" : "");
          slot.setAttribute("aria-label", item.title + ", " + (LABELS[item.status] || ""));
          slot.append(agentIcon(item.agent, item.status, false, item.look));
          const ring = usageRing(item);
          if (ring) slot.append(ring);
          const close = document.createElement("div");
          close.className = "close";
          close.textContent = "×";
          close.title = "Usuń z paska";
          close.addEventListener("click", (event) => {
            event.stopPropagation();
            showLabel(null);
            window.t3Dock.remove({ environmentId: item.environmentId, threadId: item.threadId });
          });
          slot.append(close);
          const slotY = y + 8;
          place(slot, slotY);
          anchors[keyOf(item)] = slotY + 18;
          slotRects.push({ item, el: slot, top: slotY - 8, bottom: slotY + 44, y: slotY });
          slot.addEventListener("click", () => {
            showLabel(null);
            window.t3Dock.activate({ environmentId: item.environmentId, threadId: item.threadId });
          });
          slot.addEventListener("contextmenu", (event) => {
            event.preventDefault();
            event.stopPropagation();
            window.t3Dock.itemMenu({ environmentId: item.environmentId, threadId: item.threadId });
          });
          itemsEl.append(slot);
          y += L.slot;
        }
        const plus = document.createElement("div");
        plus.className = "plus";
        plus.textContent = "+";
        plus.title = "Nowa rozmowa";
        plus.addEventListener("click", () => {
          showLabel(null);
          window.t3Dock.newThread();
        });
        place(plus, y + 6);
        anchors["new"] = y + 6 + 18;
        itemsEl.append(plus);
        if (hovered !== null && !state.items.some((item) => keyOf(item) === hovered)) {
          showLabel(null);
        }
        window.t3Dock.anchors(anchors);
      };

      // Clicks pass through the window except over the strip and the label.
      const isInside = (x, y) => {
        const top = L.pad - 6;
        const bottom = L.pad + Liquid.value("height") + 6;
        if (x >= W() - L.body - 10 && y >= top && y <= bottom) return true;
        if (label.style.display === "block") {
          const box = label.getBoundingClientRect();
          return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
        }
        return false;
      };
      const setHit = (inside) => {
        if (inside === hitInside) return;
        hitInside = inside;
        window.t3Dock.hit(inside);
      };
      const onPointer = (x, y) => {
        // While dragging, the window must keep the pointer or the drag drops.
        if (dragging) return;
        const inside = isInside(x, y);
        setHit(inside);
        const overStrip = inside && x >= W() - L.body - 10;
        const slot =
          overStrip && !state.chat
            ? slotRects.find((rect) => y >= rect.top && y < rect.bottom)
            : null;
        const key = slot ? keyOf(slot.item) : null;
        // The close button shows on the icon under the pointer, also while the chat is open.
        const under = overStrip ? slotRects.find((rect) => y >= rect.top && y < rect.bottom) : null;
        for (const rect of slotRects) rect.el?.classList.toggle("hover", rect === under);
        if (key !== hovered) showLabel(slot ? slot.item : null, slot ? slot.y : 0);
      };
      document.addEventListener("mousemove", (event) => onPointer(event.clientX, event.clientY));
      document.addEventListener("mouseleave", () => onPointer(-1, -1));
      window.t3Dock.onPointerOut(() => {
        if (dragging) return;
        hitInside = false;
        showLabel(null);
      });
      document.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        window.t3Dock.menu();
      });

      Liquid.setLively(lively);
      Liquid.spring("height", bodyHeight(), 0.14, 0.7);
      Liquid.spring("open", 0, 0.18, 0.68);
      Liquid.spring("neckY", 0, 0.2, 0.7);
      let sentShape = "";
      const reportShape = () => {
        const w = W();
        const top = L.pad;
        const h = Liquid.value("height");
        const rects = [
          { x: w - L.body - 16, y: top - 8, width: L.body + 16, height: h + 16 },
          { x: w - 28, y: top - 36, width: 28, height: h + 72 },
        ];
        if (state.chat && Liquid.value("open") > 0.02) {
          rects.push({ x: w - L.body - L.neck - 2, y: top, width: L.neck + 4, height: h });
        }
        if (label.style.display === "block") {
          const box = label.getBoundingClientRect();
          rects.push({ x: box.left - 4, y: box.top - 4, width: box.width + 8, height: box.height + 8 });
        }
        const rounded = rects.map((rect) => ({
          x: Math.max(0, Math.floor(rect.x)),
          y: Math.max(0, Math.floor(rect.y)),
          width: Math.ceil(rect.width),
          height: Math.ceil(rect.height),
        }));
        const serialized = JSON.stringify(rounded);
        if (serialized === sentShape) return;
        sentShape = serialized;
        window.t3Dock.shape(rounded);
      };
      Liquid.setRender((now) => {
        render(now);
        reportShape();
      });

      const requestSize = () =>
        window.t3Dock.resize({ width: W(), height: bodyHeight() + 2 * L.pad });

      window.t3Dock.onState((next) => {
        const countChanged = next.items.length !== state.items.length;
        setLooks(next.looks);
        state = next;
        if (state.chat) showLabel(null);
        Liquid.setMotion(next.motion !== false);
        Liquid.spring("height", bodyHeight(), 0.14, 0.7);
        buildItems();
        const anchorKey = state.chat ? (state.selected ?? "new") : null;
        if (anchorKey !== null && Liquid.value("open") < 0.05) {
          bridgeStyle = BRIDGE_STYLES[Math.floor(Math.random() * BRIDGE_STYLES.length)];
        }
        if (anchorKey !== null && anchors[anchorKey] !== undefined) {
          const neckY = Liquid.spring("neckY", anchors[anchorKey]);
          // Opening grows the neck in place rather than sliding it from the last spot.
          if (Liquid.value("open") < 0.05) neckY.v = anchors[anchorKey];
        }
        Liquid.spring("open", state.chat ? 1 : 0, 0.18, 0.68);
        if (countChanged) requestSize();
        Liquid.wake();
      });
      requestSize();
    </script>
  </body>
</html>`;

export const buildDockDataUrl = (): string =>
  `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
