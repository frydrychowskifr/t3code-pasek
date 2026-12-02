/** Desktop dock (local addition): how each agent looks on the strip and in its chat window. */
export type AgentFace = "eyes" | "round" | "visor" | "arcs" | "cyclops";
export type AgentShape = "square" | "circle" | "drop";
export interface AgentLook {
  readonly color: string;
  readonly face: AgentFace;
  readonly shape: AgentShape;
}
export type AgentLooks = Readonly<Record<string, AgentLook>>;

export const AGENT_PALETTE: ReadonlyArray<{ readonly label: string; readonly value: string }> = [
  { label: "Pomarańczowy", value: "#d9774b" },
  { label: "Biały", value: "#e6e6e8" },
  { label: "Fioletowy", value: "#8b6cf0" },
  { label: "Morski", value: "#3fa9a0" },
  { label: "Niebieski", value: "#4f8ef7" },
  { label: "Zielony", value: "#3fb97a" },
  { label: "Żółty", value: "#e8c547" },
  { label: "Różowy", value: "#e86fa8" },
  { label: "Czerwony", value: "#e05a4f" },
  { label: "Grafitowy", value: "#4a4a52" },
];
export const AGENT_FACES: ReadonlyArray<{ readonly label: string; readonly value: AgentFace }> = [
  { label: "Dwoje oczu", value: "eyes" },
  { label: "Okrągłe oczy", value: "round" },
  { label: "Wizjer", value: "visor" },
  { label: "Uśmiechnięte łuki", value: "arcs" },
  { label: "Jedno oko", value: "cyclops" },
];
export const AGENT_SHAPES: ReadonlyArray<{ readonly label: string; readonly value: AgentShape }> = [
  { label: "Zaokrąglony kwadrat", value: "square" },
  { label: "Koło", value: "circle" },
  { label: "Kropla", value: "drop" },
];

/** Different shapes and faces by default, so agents tell apart even without colour. */
export const DEFAULT_AGENT_LOOKS: AgentLooks = {
  claude: { color: "#d9774b", face: "eyes", shape: "square" },
  codex: { color: "#e6e6e8", face: "visor", shape: "circle" },
  hermes: { color: "#8b6cf0", face: "arcs", shape: "drop" },
  gemini: { color: "#3fa9a0", face: "round", shape: "square" },
  cursor: { color: "#4a4a52", face: "cyclops", shape: "circle" },
  other: { color: "#4f8ef7", face: "eyes", shape: "drop" },
};

const isColor = (value: unknown): value is string =>
  typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);

/** User overrides merged over the defaults; anything malformed falls back. */
export function resolveAgentLooks(raw: unknown): Record<string, AgentLook> {
  const looks: Record<string, AgentLook> = { ...DEFAULT_AGENT_LOOKS };
  if (typeof raw !== "object" || raw === null) return looks;
  for (const [agent, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!(agent in DEFAULT_AGENT_LOOKS) || typeof value !== "object" || value === null) continue;
    const base = DEFAULT_AGENT_LOOKS[agent]!;
    const { color, face, shape } = value as Record<string, unknown>;
    looks[agent] = {
      color: isColor(color) ? color : base.color,
      face: AGENT_FACES.some((option) => option.value === face) ? (face as AgentFace) : base.face,
      shape: AGENT_SHAPES.some((option) => option.value === shape)
        ? (shape as AgentShape)
        : base.shape,
    };
  }
  return looks;
}
