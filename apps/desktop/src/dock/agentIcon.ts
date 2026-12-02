/** Desktop dock (local addition): the animated agent icon shared by the dock and the notch. */
export const AGENT_ICON_CSS = String.raw`
  .agent { --c:#9a9aa2; --eye:#161616; position:relative; width:36px; height:36px;
           border-radius:11px; background:var(--c); flex:none; }
  .agent .eyes { position:absolute; inset:0; display:flex; gap:6px; justify-content:center;
                 align-items:center; }
  .agent .eye { width:5px; height:10px; border-radius:3px; background:var(--eye); }
  .agent.sm { width:22px; height:22px; border-radius:7px; }
  .agent.sm .eyes { gap:4px; }
  .agent.sm .eye { width:3px; height:6px; border-radius:2px; }
  .a-claude { --c:#d9774b; }
  .a-codex { --c:#e6e6e8; --eye:#151515; }
  .a-hermes { --c:#8b6cf0; --eye:#ffffff; }
  .a-gemini { --c:#3fa9a0; }
  .a-cursor { --c:#4a4a52; --eye:#ffffff; }
  .a-other { --c:#6b7a8f; --eye:#ffffff; }

  .st-working, .st-preparing { animation: a-bob 1.4s ease-in-out infinite; }
  .st-working .eyes, .st-preparing .eyes { animation: a-look 2.4s ease-in-out infinite; }
  .st-working .eye, .st-preparing .eye, .st-waiting .eye { animation: a-blink 3.2s infinite; }
  .st-idle .eye { animation: a-blink 5s infinite; }
  .st-idle { opacity: .85; }
  .st-approval, .st-input, .st-request {
    animation: a-hop 1.1s ease-in-out infinite; outline:2px solid #f0a531; outline-offset:2px; }
  .st-approval .eye, .st-input .eye, .st-request .eye { height:12px; }
  .agent.sm.st-approval .eye, .agent.sm.st-input .eye, .agent.sm.st-request .eye { height:7px; }
  .st-done { outline:2px solid #3fb97a; outline-offset:2px; }
  .st-done .eye { height:4px; border-radius:4px 4px 0 0; }
  .agent.sm.st-done .eye { height:3px; }
  .st-failed, .st-limited {
    animation: a-shake 2.2s ease-in-out infinite; outline:2px solid #ef5b5b; outline-offset:2px; }
  .st-failed .eye:first-child, .st-limited .eye:first-child { transform: rotate(35deg); }
  .st-failed .eye:last-child, .st-limited .eye:last-child { transform: rotate(-35deg); }
  @keyframes a-bob { 50% { transform: translateY(-3px); } }
  @keyframes a-look { 0%,100% { transform: translateX(-3px); } 50% { transform: translateX(3px); } }
  @keyframes a-hop { 0%,60%,100% { transform: translateY(0); } 30% { transform: translateY(-6px); } }
  @keyframes a-shake { 0%,80%,100% { transform: translateX(0); } 84% { transform: translateX(-3px); }
                       88% { transform: translateX(3px); } 92% { transform: translateX(-2px); } }
  @keyframes a-blink { 0%,92%,100% { transform: scaleY(1); } 96% { transform: scaleY(.1); } }
  @media (prefers-reduced-motion: reduce) {
    .agent, .agent * { animation: none !important; }
  }
`;

/** Script source (inline in the dock pages) that builds an icon element. */
export const AGENT_ICON_SCRIPT = String.raw`
  const AGENTS = new Set(["claude", "codex", "hermes", "gemini", "cursor"]);
  const agentIcon = (agent, status, small) => {
    const icon = document.createElement("div");
    const kind = AGENTS.has(agent) ? agent : "other";
    icon.className = "agent a-" + kind + " st-" + status + (small ? " sm" : "");
    const eyes = document.createElement("div");
    eyes.className = "eyes";
    eyes.append(document.createElement("i"), document.createElement("i"));
    for (const eye of eyes.children) eye.className = "eye";
    icon.append(eyes);
    return icon;
  };
  const LABELS = {
    approval: "czeka na Twoją zgodę",
    input: "czeka na Twoją odpowiedź",
    request: "gość czeka na odpowiedź",
    preparing: "przygotowuje się",
    working: "pracuje",
    waiting: "czeka na podzadanie",
    failed: "błąd",
    limited: "limit użycia",
    done: "skończył",
    idle: "gotowy, czeka na wiadomość",
  };
`;
