/**
 * Page inside the notch window: a liquid drop hanging from the top screen edge. At rest it
 * is a small drop; when a thread works, needs you or just finished it spreads into a line
 * of text; hovering opens the list of dock conversations. A thread that starts waiting on
 * you makes the drop drip. Clicks pass through wherever nothing is drawn.
 */
import { AGENT_ICON_CSS, AGENT_ICON_SCRIPT } from "./agentIcon.ts";
import { LIQUID_SCRIPT, LIQUID_SVG_DEFS } from "./liquid.ts";

export const NOTCH_LAYOUT = { windowWidth: 520, windowHeight: 440 } as const;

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
      #content {
        position: absolute; top: 0; left: 50%; transform: translateX(-50%);
        box-sizing: border-box; padding: 7px 16px 0; overflow: hidden;
      }
      .line { display: flex; align-items: center; gap: 9px; height: 24px; cursor: pointer; white-space: nowrap; }
      .line .msg { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
      .line b { font-weight: 600; }
      .attention { color: #f0a531; }
      .failed { color: #ef5b5b; }
      .done { color: #3fb97a; }
      .count { color: #9a9aa2; font-size: 12px; }
      .lhead { display: flex; justify-content: space-between; align-items: center; height: 22px; padding: 0 6px; color: #8d8d96; font-size: 11px; letter-spacing: .04em; }
      .lhead button { border: 0; background: none; color: #c9c9cf; font-size: 16px; cursor: pointer; padding: 0 4px; }
      .lhead button:hover { color: #fff; }
      .req { margin: -2px 6px 8px 37px; padding: 8px 10px; border-radius: 10px; background: #17171a; font-size: 12px; }
      .req pre { margin: 0 0 8px; max-height: 72px; overflow: auto; white-space: pre-wrap; word-break: break-word;
                 font: 11px/1.4 ui-monospace, Consolas, monospace; color: #e6e6e8; }
      .req .q { margin-bottom: 6px; color: #f2f2f3; }
      .req .row, .req .opts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
      .req .opts label { display: flex; align-items: center; gap: 4px; color: #c9c9cf; }
      .req button { font: inherit; font-size: 12px; padding: 4px 9px; border-radius: 6px; border: 1px solid #3a3a41;
                    background: transparent; color: #e6e6e8; cursor: pointer; }
      .req button:hover { border-color: #8a8a92; }
      .req button.main { background: #f2f2f3; color: #111113; border-color: #f2f2f3; }
      .req input[type=text] { width: 100%; box-sizing: border-box; margin-top: 6px; padding: 5px 8px; font: inherit;
                              border-radius: 6px; border: 1px solid #3a3a41; background: #26262b; color: #fff; }
      .req .sent { color: #3fb97a; }
      .limits { border-top: 1px solid #2a2a30; margin-top: 4px; padding: 6px 6px 0; }
      .limits div { display: flex; gap: 10px; align-items: baseline; height: 22px; font-size: 12px; color: #c9c9cf; }
      .limits b { color: #f2f2f3; font-weight: 600; min-width: 60px; }
      .limits .mid { color: #f0a531; } .limits .low { color: #ef5b5b; }
      .list .line { height: 40px; padding: 0 6px; border-radius: 10px; }
      .list .line:hover { background: #1c1c1f; }
      .list .title { color: #9a9aa2; font-size: 12px; overflow: hidden; text-overflow: ellipsis; }
      .fade { transition: opacity .18s ease; }
      #measure { position: absolute; visibility: hidden; white-space: nowrap; }
      ${AGENT_ICON_CSS}
    </style>
  </head>
  <body>
    <svg class="goo">
      ${LIQUID_SVG_DEFS}
      <g id="shapes" filter="url(#goo)" fill="#000000"></g>
    </svg>
    <div id="content" class="fade"></div>
    <div id="measure"></div>
    <script>
      ${AGENT_ICON_SCRIPT}
      ${LIQUID_SCRIPT}
      const shapes = document.getElementById("shapes");
      const content = document.getElementById("content");
      const measure = document.getElementById("measure");
      const edge = svgEl("rect", shapes);
      const body = svgEl("rect", shapes);
      const drop = svgEl("circle", shapes);
      const BLOBS = [
        { fx: -0.42, fy: 0.62, r: 10, speed: 0.0011, amp: 4 },
        { fx: 0.4, fy: 0.78, r: 8, speed: 0.0014, amp: 5 },
        { fx: 0.04, fy: 1.0, r: 7, speed: 0.0009, amp: 3 },
      ].map((blob, i) => ({ ...blob, phase: i * 2.1, el: svgEl("circle", shapes) }));

      const ATTENTION = ["approval", "input", "request"];
      const ACTIVE = ["approval", "input", "request", "preparing", "working", "waiting"];
      const keyOf = (item) => item.environmentId + "/" + item.threadId;
      let items = [];
      let previous = new Map();
      let finished = null;
      let finishedTimer = 0;
      let hovering = false;
      // A click on the drop keeps the list open until it is closed or a conversation opens.
      let pinned = false;
      let hitInside = false;
      let mode = "drop";

      const W = () => window.innerWidth;
      const tone = (status) =>
        ATTENTION.includes(status) ? "attention"
        : ["failed", "limited"].includes(status) ? "failed"
        : status === "done" ? "done" : "";

      const lineFor = (item, withTitle, statusText) => {
        const line = document.createElement("div");
        line.className = "line";
        line.append(agentIcon(item.agent, item.status, true, item.look));
        const msg = document.createElement("div");
        msg.className = "msg";
        const name = document.createElement("b");
        name.textContent = item.name || item.agentName;
        const state = document.createElement("span");
        state.className = statusText ? "done" : tone(item.status);
        state.textContent = " " + (statusText || LABELS[item.status] || "");
        msg.append(name, state);
        if (withTitle) {
          const title = document.createElement("div");
          title.className = "title";
          title.textContent = (item.name ? item.title : "") || item.title || "Bez tytułu";
          if (item.projectTitle) title.textContent += " · " + item.projectTitle;
          msg.append(title);
        }
        line.append(msg);
        line.addEventListener("click", (event) => {
          event.stopPropagation();
          pinned = false;
          window.t3Notch.activate({ environmentId: item.environmentId, threadId: item.threadId });
        });
        return line;
      };

      /** Approve, or answer a single question, without opening the conversation. */
      const requestBlock = (item) => {
        const request = item.request;
        if (!request || typeof request !== "object") return null;
        const block = document.createElement("div");
        block.className = "req";
        const target = { environmentId: item.environmentId, threadId: item.threadId, requestId: String(request.requestId) };
        const sent = (text) => {
          block.replaceChildren();
          const note = document.createElement("div");
          note.className = "sent";
          note.textContent = text;
          block.append(note);
          window.t3Notch.focus(false);
        };
        const button = (label, onClick, main) => {
          const b = document.createElement("button");
          b.type = "button";
          b.textContent = label;
          if (main) b.className = "main";
          b.addEventListener("click", (event) => {
            event.stopPropagation();
            onClick();
          });
          return b;
        };
        const row = document.createElement("div");
        row.className = "row";
        if (request.kind === "approval") {
          const text = document.createElement("pre");
          text.textContent = String(request.text || "");
          block.append(text);
          const decide = (decision, label) => () => {
            window.t3Notch.respond({ ...target, decision });
            sent(label);
          };
          row.append(
            button("Zezwól", decide("accept", "Zezwolono."), true),
            button("W tej sesji", decide("acceptForSession", "Zezwolono do końca sesji.")),
            button("Odmów", decide("decline", "Odmówiono.")),
          );
          block.append(row);
          return block;
        }
        const questions = Array.isArray(request.questions) ? request.questions : [];
        if (questions.length !== 1) {
          row.append(button("Otwórz, żeby odpowiedzieć", () => window.t3Notch.activate(target), true));
          block.append(row);
          return block;
        }
        const q = questions[0];
        const text = document.createElement("div");
        text.className = "q";
        text.textContent = String(q.question || "");
        block.append(text);
        const answer = (value) => {
          window.t3Notch.respond({ ...target, answers: { [q.id]: value } });
          sent("Wysłano odpowiedź.");
        };
        const options = Array.isArray(q.options) ? q.options : [];
        if (q.multiSelect) {
          const picks = document.createElement("div");
          picks.className = "opts";
          for (const label of options) {
            const l = document.createElement("label");
            const c = document.createElement("input");
            c.type = "checkbox";
            c.value = label;
            l.append(c, " " + label);
            l.addEventListener("click", (event) => event.stopPropagation());
            picks.append(l);
          }
          block.append(picks);
          row.append(button("Wyślij", () => {
            const chosen = [...picks.querySelectorAll("input:checked")].map((c) => c.value);
            if (chosen.length) answer(chosen);
          }, true));
        } else {
          const opts = document.createElement("div");
          opts.className = "opts";
          for (const label of options) opts.append(button(label, () => answer(label)));
          block.append(opts);
        }
        if (q.allowCustom || options.length === 0) {
          const field = document.createElement("input");
          field.type = "text";
          field.placeholder = "Twoja odpowiedź";
          field.addEventListener("click", (event) => event.stopPropagation());
          field.addEventListener("focus", () => window.t3Notch.focus(true));
          field.addEventListener("keydown", (event) => {
            if (event.key === "Enter" && field.value.trim()) answer(field.value.trim());
            if (event.key === "Escape") window.t3Notch.focus(false);
          });
          block.append(field);
          if (!q.multiSelect) row.append(button("Wyślij", () => field.value.trim() && answer(field.value.trim()), true));
        }
        if (row.childElementCount) block.append(row);
        return block;
      };

      /** The one thing worth saying: needs-you, then errors, then work, then a fresh finish. */
      const headline = () => {
        const pick = (statuses) => items.find((item) => statuses.includes(item.status));
        const item =
          pick(ATTENTION) || pick(["failed", "limited"]) || pick(["working", "preparing", "waiting"]);
        if (item) return { item, text: null };
        if (finished) return { item: finished, text: "skończył" };
        return null;
      };

      const render = (now) => {
        const w = W();
        const width = Liquid.value("w");
        const dripping = Liquid.value("drip");
        const height = Liquid.value("h") + Math.max(0, dripping);
        const cx = w / 2;
        setAttrs(edge, { x: cx - width / 2 - 46, y: -60, width: width + 92, height: 61 });
        setAttrs(body, {
          x: cx - width / 2, y: -26, width, height: height + 26,
          rx: Math.min(22, (height + 26) / 2, width / 2),
        });
        setAttrs(drop, {
          cx, cy: height + 4 + dripping * 0.6, r: Math.max(0, Math.min(9, dripping * 0.9)),
        });
        for (const blob of BLOBS) {
          const d = drift(now, blob.speed, blob.phase, blob.amp);
          setAttrs(blob.el, {
            cx: cx + blob.fx * width + d.x,
            cy: blob.fy * Liquid.value("h") + d.y * 0.6,
            r: Math.max(0, blob.r + d.r),
          });
        }
        content.style.width = width + "px";
        content.style.height = Math.max(0, Liquid.value("h") - 2) + "px";
      };

      const layout = () => {
        const head = headline();
        const nextMode = (hovering || pinned) && items.length > 0 ? "list" : head ? "line" : "drop";
        mode = nextMode;
        content.replaceChildren();
        let width = 46;
        let height = 26;
        if (mode === "line") {
          const line = lineFor(head.item, false, head.text);
          const active = items.filter((item) => ACTIVE.includes(item.status)).length;
          const others = active - (ACTIVE.includes(head.item.status) ? 1 : 0);
          if (others > 0) {
            const count = document.createElement("span");
            count.className = "count";
            count.textContent = "+" + others + " w toku";
            line.append(count);
          }
          measure.replaceChildren(line.cloneNode(true));
          width = Math.min(440, Math.max(160, measure.getBoundingClientRect().width + 40));
          height = 34;
          content.append(line);
        } else if (mode === "list") {
          const list = document.createElement("div");
          list.className = "list";
          const header = document.createElement("div");
          header.className = "lhead";
          const caption = document.createElement("span");
          caption.textContent = "Rozmowy · " + items.length;
          header.append(caption);
          if (pinned) {
            const close = document.createElement("button");
            close.type = "button";
            close.textContent = "×";
            close.setAttribute("aria-label", "Zamknij listę");
            close.addEventListener("click", (event) => {
              event.stopPropagation();
              pinned = false;
              layout();
            });
            header.append(close);
          }
          list.append(header);
          for (const item of items) {
            list.append(lineFor(item, true, null));
            const block = requestBlock(item);
            if (block) list.append(block);
          }
          // Usage left per provider, from the windows the conversations report.
          const limits = new Map();
          for (const item of items) {
            if (!item.usage || !item.usage.length || limits.has(item.agentName)) continue;
            limits.set(item.agentName, item.usage);
          }
          if (limits.size) {
            const section = document.createElement("div");
            section.className = "limits";
            for (const [agentName, usage] of limits) {
              const row = document.createElement("div");
              const name = document.createElement("b");
              name.textContent = agentName;
              row.append(name);
              for (const window of usage) {
                const part = document.createElement("span");
                part.className = window.remaining < 20 ? "low" : window.remaining < 50 ? "mid" : "";
                part.textContent = (window.kind === "session" ? "5 godz." : window.kind === "weekly" ? "tydzień" : window.label) + " " + Math.round(window.remaining) + "%";
                row.append(part);
              }
              section.append(row);
            }
            list.append(section);
          }
          list.style.width = "348px";
          content.append(list);
          width = 380;
          height = Math.max(12 + 26 + items.length * 40 + (limits.size ? 10 + limits.size * 22 : 0), list.offsetHeight + 16);
        }
        content.style.opacity = "0";
        requestAnimationFrame(() => {
          content.style.opacity = "1";
        });
        Liquid.spring("w", width, 0.15, 0.7);
        Liquid.spring("h", height, 0.15, 0.7);
        Liquid.wake();
      };

      const isInside = (x, y) =>
        Math.abs(x - W() / 2) <= Liquid.value("w") / 2 + 6 && y <= Liquid.value("h") + 8;
      document.addEventListener("mousemove", (event) => {
        const inside = isInside(event.clientX, event.clientY);
        if (inside !== hitInside) {
          hitInside = inside;
          window.t3Notch.hit(inside);
        }
        if (inside !== hovering) {
          hovering = inside;
          layout();
        }
      });
      window.t3Notch.onPointerOut(() => {
        hitInside = false;
        if (hovering) {
          hovering = false;
          layout();
        }
      });
      // A click on the drop opens the conversation it shows; with nothing shown, the list.
      document.addEventListener("click", (event) => {
        if (!isInside(event.clientX, event.clientY) || items.length === 0) return;
        const head = headline();
        if (mode === "line" && head && head.item) {
          pinned = false;
          window.t3Notch.activate({ environmentId: head.item.environmentId, threadId: head.item.threadId });
          return;
        }
        if (mode === "list") return;
        pinned = !pinned;
        layout();
      });
      document.addEventListener("mouseleave", () => {
        if (hitInside) window.t3Notch.hit(false);
        hitInside = false;
        if (hovering) {
          hovering = false;
          layout();
        }
      });

      Liquid.setLively(() => items.some((item) => ACTIVE.includes(item.status)));
      Liquid.spring("w", 46, 0.15, 0.7);
      Liquid.spring("h", 26, 0.15, 0.7);
      Liquid.spring("drip", 0, 0.08, 0.8);
      let sentShape = "";
      const reportShape = () => {
        const cx = W() / 2;
        const width = Liquid.value("w");
        const height = Liquid.value("h") + Math.max(0, Liquid.value("drip"));
        const rects = [
          { x: cx - width / 2 - 48, width: width + 96, height: 28 },
          { x: cx - width / 2 - 8, width: width + 16, height: height + 12 },
        ].map((rect) => ({
          x: Math.max(0, Math.floor(rect.x)),
          y: 0,
          width: Math.ceil(rect.width),
          height: Math.ceil(rect.height),
        }));
        const serialized = JSON.stringify(rects);
        if (serialized === sentShape) return;
        sentShape = serialized;
        window.t3Notch.shape(rects);
      };
      Liquid.setRender((now) => {
        render(now);
        reportShape();
      });

      window.t3Notch.onState((state) => {
        setLooks(state.looks);
        Liquid.setMotion(state.motion !== false);
        for (const item of state.items) {
          const before = previous.get(keyOf(item));
          if (before === undefined) continue;
          if (ATTENTION.includes(item.status) && !ATTENTION.includes(before)) Liquid.kick("drip", 7);
          const settledNow = !ACTIVE.includes(item.status) && !["failed", "limited"].includes(item.status);
          if (ACTIVE.includes(before) && settledNow) {
            finished = item;
            clearTimeout(finishedTimer);
            finishedTimer = setTimeout(() => {
              finished = null;
              layout();
            }, 4500);
          }
        }
        previous = new Map(state.items.map((item) => [keyOf(item), item.status]));
        items = state.items;
        if (finished && !items.some((item) => keyOf(item) === keyOf(finished))) finished = null;
        layout();
      });
    </script>
  </body>
</html>`;

export const buildNotchDataUrl = (): string =>
  `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
