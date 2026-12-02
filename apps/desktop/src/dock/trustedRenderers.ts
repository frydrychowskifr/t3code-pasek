/** Desktop dock (local addition): extra app windows whose renderer may use the desktop IPC. */
const trusted = new Map<number, Electron.WebContents>();

export const trustRenderer = (webContents: Electron.WebContents) => {
  trusted.set(webContents.id, webContents);
  webContents.once("destroyed", () => trusted.delete(webContents.id));
};

export const isTrustedRenderer = (event: {
  readonly sender: { readonly id: number };
  readonly senderFrame?: unknown;
}) => {
  const webContents = trusted.get(event.sender.id);
  return webContents !== undefined && webContents.mainFrame === event.senderFrame;
};
