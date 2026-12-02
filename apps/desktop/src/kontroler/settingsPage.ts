/** Kontroler widget (local addition): the "Kontroler on this computer" settings window. */
const html = String.raw`<!doctype html>
<html lang="pl">
  <head>
    <meta charset="utf-8">
    <meta
      http-equiv="Content-Security-Policy"
      content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"
    >
    <meta name="color-scheme" content="dark">
    <title>Kontroler na tym komputerze</title>
    <style>
      html { background: #141416; }
      body { margin: 0; padding: 18px 20px 24px; color: #e6e6e8;
             font: 13px/1.45 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; }
      h1 { font-size: 16px; margin: 0 0 4px; }
      .lead { color: #9a9aa2; margin: 0 0 12px; }
      section { border-top: 1px solid #2a2a30; padding: 12px 0; }
      h2 { font-size: 13px; margin: 0 0 8px; }
      label { display: flex; align-items: center; gap: 8px; margin: 5px 0; cursor: pointer; }
      input[type=checkbox], input[type=radio] { accent-color: #e6e6e8; margin: 0; }
      .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 6px 0; }
      .sub { color: #9a9aa2; }
      input[type=text], input[type=time], input[type=number], select {
        font: inherit; color: #e6e6e8; background: #1d1d21; border: 1px solid #3a3a41;
        border-radius: 6px; padding: 4px 8px; }
      input[type=text] { flex: 1; min-width: 200px; }
      input[type=number] { width: 54px; }
      button { font: inherit; color: #e6e6e8; background: transparent; border: 1px solid #3a3a41;
               border-radius: 6px; padding: 5px 12px; cursor: pointer; }
      button:hover { border-color: #8a8a92; }
      button.main { background: #e6e6e8; color: #111113; border-color: #e6e6e8; }
      #status { margin-top: 6px; }
      #status.ok { color: #3fb97a; }
      #status.err { color: #ef5b5b; }
      .actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 8px; }
      .hint { color: #9a9aa2; font-size: 12px; margin-top: 4px; }
    </style>
  </head>
  <body>
    <h1>Kontroler na tym komputerze</h1>
    <p class="lead">Te ustawienia działają tylko na tym komputerze. Telefon i inne komputery mają swoje.</p>

    <section>
      <h2>Połączenie</h2>
      <div class="row">
        <input type="text" id="url" placeholder="https://adres-twojego-kontrolera">
        <button id="connect" class="main">Połącz</button>
        <button id="disconnect">Odłącz</button>
      </div>
      <div id="status" class="sub"></div>
      <div class="hint">Po kliknięciu „Połącz” otworzy się przeglądarka. Zaloguj się do Kontrolera i wybierz,
        co ten komputer może widzieć. Połączenie zobaczysz potem w Kontrolerze, w ustawieniach połączeń.</div>
    </section>

    <section>
      <h2>Profile</h2>
      <label><input type="checkbox" data-key="profiles.work"> Work</label>
      <label><input type="checkbox" data-key="profiles.personal"> Personal</label>
    </section>

    <section>
      <h2>Co pokazywać</h2>
      <label><input type="checkbox" data-key="show.kontrole"> Kontrole na dziś i zaległe</label>
      <label><input type="checkbox" data-key="show.pytania"> Pytania od agentów (zadania czekające na Ciebie)</label>
      <label><input type="checkbox" data-key="show.przypomnienia"> Przypomnienia (domeny, klucze, certyfikaty)</label>
      <label><input type="checkbox" data-key="show.zadania"> Zadania, nad którymi pracuje agent</label>
    </section>

    <section>
      <h2>Forma</h2>
      <label><input type="radio" name="form" value="timeline"> Oś dnia przy krawędzi ekranu</label>
      <div class="row" style="margin-left:22px">
        <span class="sub">Krawędź:</span>
        <select data-key="side"><option value="left">lewa</option><option value="right">prawa</option></select>
        <span class="sub">Godziny:</span>
        <input type="number" min="0" max="23" data-key="hoursFrom"> –
        <input type="number" min="1" max="24" data-key="hoursTo">
      </div>
      <label><input type="radio" name="form" value="drop"> Tylko w kropli u góry</label>
      <label><input type="radio" name="form" value="toasts"> Tylko powiadomienia Windows</label>
    </section>

    <section>
      <h2>Powiadomienia Windows</h2>
      <label><input type="radio" name="notify" value="each"> O godzinie każdej kontroli i przy nowych pytaniach</label>
      <label><input type="radio" name="notify" value="morning"> Raz rano, podsumowanie dnia</label>
      <label><input type="radio" name="notify" value="urgent"> Tylko po terminie i pytania agentów</label>
      <div class="row">
        <span class="sub">Cisza od</span><input type="time" data-key="quietFrom">
        <span class="sub">do</span><input type="time" data-key="quietTo">
        <span class="sub">(puste pola = bez ciszy)</span>
      </div>
    </section>

    <section>
      <h2>Szybkie akcje</h2>
      <label><input type="checkbox" data-key="actions"> Można przesuwać kontrole i odhaczać przypomnienia z tego komputera</label>
    </section>

    <div class="actions"><button id="close">Zamknij</button></div>

    <script>
      const api = window.t3KontrolerSettings;
      let settings = null;
      const get = (path) => path.split(".").reduce((o, k) => o[k], settings);
      const set = (path, value) => {
        const keys = path.split(".");
        const last = keys.pop();
        keys.reduce((o, k) => o[k], settings)[last] = value;
        api.save(settings);
      };
      const status = (text, kind) => {
        const el = document.getElementById("status");
        el.textContent = text;
        el.className = kind || "sub";
      };
      const showConnection = (url) => {
        if (url) {
          document.getElementById("url").value = url;
          status("Połączono z " + url, "ok");
        } else {
          status("Nie połączono.", "sub");
        }
      };
      api.get().then(({ settings: s, connectedUrl }) => {
        settings = s;
        for (const el of document.querySelectorAll("[data-key]")) {
          const value = get(el.dataset.key);
          if (el.type === "checkbox") el.checked = value;
          else el.value = value;
          el.addEventListener("change", () => {
            const next = el.type === "checkbox" ? el.checked : el.type === "number" ? Number(el.value) : el.value;
            set(el.dataset.key, next);
          });
        }
        for (const name of ["form", "notify"]) {
          for (const el of document.querySelectorAll("input[name=" + name + "]")) {
            el.checked = settings[name] === el.value;
            el.addEventListener("change", () => el.checked && set(name, el.value));
          }
        }
        showConnection(connectedUrl);
      });
      document.getElementById("connect").addEventListener("click", async () => {
        status("Otwieram przeglądarkę… Zaloguj się i zatwierdź połączenie.", "sub");
        const result = await api.connect(document.getElementById("url").value);
        if (result.ok) showConnection(result.url);
        else status(result.error, "err");
      });
      document.getElementById("disconnect").addEventListener("click", async () => {
        await api.disconnect();
        showConnection(null);
      });
      document.getElementById("close").addEventListener("click", () => window.close());
    </script>
  </body>
</html>`;

export const buildKontrolerSettingsDataUrl = (): string =>
  `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
