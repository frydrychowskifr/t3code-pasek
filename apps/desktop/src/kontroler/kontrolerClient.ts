/**
 * Kontroler widget (local addition): signs in to a Kontroler server the way an MCP client does
 * (OAuth with PKCE through the browser, loopback redirect), keeps the tokens encrypted with the
 * OS keychain, and calls the server's MCP tools.
 */
// @effect-diagnostics globalFetch:off - plain HTTP to the Kontroler server from Electron main, outside Effect.
// @effect-diagnostics globalDate:off - token expiry is wall-clock time.
// @effect-diagnostics extendsNativeError:off - the widget catches it with instanceof, outside Effect.
// @effect-diagnostics-next-line nodeBuiltinImport:off - PKCE needs random bytes and SHA-256.
import * as NodeCrypto from "node:crypto";
// @effect-diagnostics-next-line nodeBuiltinImport:off - tokens persist next to the widget settings.
import * as NodeFS from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off - the browser returns the sign-in code to a loopback port.
import * as NodeHttp from "node:http";
// @effect-diagnostics-next-line nodeBuiltinImport:off - joins the token path with Electron's userData.
import * as NodePath from "node:path";

import * as Electron from "electron";

interface StoredAuth {
  readonly url: string;
  readonly clientId: string;
  readonly access: string;
  readonly refresh: string;
  readonly expiresAt: number;
}

const authPath = () => NodePath.join(Electron.app.getPath("userData"), "kontroler-auth.bin");
const base64url = (buffer: Buffer) => buffer.toString("base64url");

/** Only an https address (or a local one for testing), without a trailing slash. */
function normalizeKontrolerUrl(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol !== "https:" && !(local && url.protocol === "http:")) return null;
    return url.origin;
  } catch {
    return null;
  }
}

const readAuth = (): StoredAuth | null => {
  try {
    if (!Electron.safeStorage.isEncryptionAvailable()) return null;
    const text = Electron.safeStorage.decryptString(NodeFS.readFileSync(authPath()));
    const auth = JSON.parse(text) as StoredAuth;
    return typeof auth.access === "string" && typeof auth.url === "string" ? auth : null;
  } catch {
    return null;
  }
};
const writeAuth = (auth: StoredAuth | null) => {
  if (auth === null) {
    NodeFS.rmSync(authPath(), { force: true });
    return;
  }
  if (!Electron.safeStorage.isEncryptionAvailable()) {
    throw new Error("System nie udostępnia szyfrowania haseł, więc nie zapiszę klucza.");
  }
  NodeFS.writeFileSync(authPath(), Electron.safeStorage.encryptString(JSON.stringify(auth)));
};

export const connectedKontrolerUrl = (): string | null => readAuth()?.url ?? null;
export const disconnectKontroler = () => writeAuth(null);

const postForm = async (url: string, fields: Record<string, string>) => {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });
  if (!response.ok) throw new Error(`Kontroler odrzucił logowanie (${response.status}).`);
  return (await response.json()) as {
    access_token: string;
    refresh_token: string;
    expires_in: number;
  };
};

const DONE_PAGE = `<!doctype html><meta charset="utf-8"><title>Kontroler</title>
<body style="font:16px system-ui;background:#111;color:#eee;display:grid;place-items:center;height:90vh">
<p>Połączono widget z Kontrolerem. Możesz zamknąć tę kartę.</p></body>`;

/** Opens the Kontroler sign-in in the browser and waits for the user to approve the widget. */
export async function connectKontroler(rawUrl: string): Promise<string> {
  const url = normalizeKontrolerUrl(rawUrl);
  if (url === null) throw new Error("Podaj adres Kontrolera zaczynający się od https://");
  const verifier = base64url(NodeCrypto.randomBytes(32));
  const challenge = base64url(NodeCrypto.createHash("sha256").update(verifier).digest());
  const state = base64url(NodeCrypto.randomBytes(16));

  const server = NodeHttp.createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  const redirectUri = `http://127.0.0.1:${port}/callback`;
  try {
    const registration = await fetch(`${url}/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: `Widget na komputerze (${Electron.app.getName()})`,
        redirect_uris: [redirectUri],
        grant_types: ["authorization_code", "refresh_token"],
        token_endpoint_auth_method: "none",
      }),
    });
    if (!registration.ok)
      throw new Error(`Kontroler nie przyjął widgetu (${registration.status}).`);
    const { client_id: clientId } = (await registration.json()) as { client_id: string };

    const code = new Promise<string>((resolve, reject) => {
      // @effect-diagnostics-next-line globalTimers:off - the browser sign-in gets ten minutes.
      const timer = setTimeout(() => reject(new Error("Logowanie trwało za długo.")), 600_000);
      server.on("request", (request, response) => {
        const query = new URL(request.url ?? "/", redirectUri).searchParams;
        if (query.get("state") !== state || !query.get("code")) {
          response.writeHead(400).end();
          return;
        }
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(DONE_PAGE);
        clearTimeout(timer);
        resolve(query.get("code")!);
      });
    });
    const authorize = new URL(`${url}/oauth/authorize`);
    for (const [key, value] of Object.entries({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      code_challenge: challenge,
      code_challenge_method: "S256",
      state,
      resource: `${url}/mcp`,
    })) {
      authorize.searchParams.set(key, value);
    }
    await Electron.shell.openExternal(authorize.toString());
    const tokens = await postForm(`${url}/oauth/token`, {
      grant_type: "authorization_code",
      code: await code,
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: verifier,
    });
    writeAuth({
      url,
      clientId,
      access: tokens.access_token,
      refresh: tokens.refresh_token,
      expiresAt: Date.now() + tokens.expires_in * 1000,
    });
    return url;
  } finally {
    server.close();
  }
}

let refreshing: Promise<StoredAuth | null> | null = null;
const refreshAuth = (auth: StoredAuth) => {
  refreshing ??= postForm(`${auth.url}/oauth/token`, {
    grant_type: "refresh_token",
    refresh_token: auth.refresh,
    client_id: auth.clientId,
  })
    .then((tokens) => {
      const next = {
        ...auth,
        access: tokens.access_token,
        refresh: tokens.refresh_token,
        expiresAt: Date.now() + tokens.expires_in * 1000,
      };
      writeAuth(next);
      return next;
    })
    .catch(() => null)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
};

export class KontrolerSignedOut extends Error {}

const parseMcpBody = (text: string): unknown => {
  // The server answers either plain JSON or one server-sent event.
  const data = text.trim().startsWith("{")
    ? text
    : text
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5))
        .join("");
  return JSON.parse(data);
};

/** Calls one MCP tool and returns its JSON result. */
export async function callKontroler(tool: string, args: Record<string, unknown>): Promise<unknown> {
  let auth = readAuth();
  if (auth === null) throw new KontrolerSignedOut("Widget nie jest połączony z Kontrolerem.");
  if (auth.expiresAt - Date.now() < 3 * 24 * 3600 * 1000) auth = (await refreshAuth(auth)) ?? auth;
  const send = (token: string) =>
    fetch(`${auth!.url}/mcp`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: tool, arguments: args },
      }),
    });
  let response = await send(auth.access);
  if (response.status === 401) {
    const renewed = await refreshAuth(auth);
    if (renewed === null) throw new KontrolerSignedOut("Kontroler wylogował widget.");
    response = await send(renewed.access);
  }
  if (!response.ok) throw new Error(`Kontroler odpowiedział błędem ${response.status}.`);
  const message = parseMcpBody(await response.text()) as {
    result?: { content?: Array<{ text?: string }>; isError?: boolean };
    error?: { message?: string };
  };
  if (message.error) throw new Error(message.error.message ?? "Błąd Kontrolera.");
  const text = message.result?.content?.[0]?.text ?? "null";
  if (message.result?.isError) throw new Error(text);
  return JSON.parse(text);
}
