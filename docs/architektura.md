# Jak działa launcher

Opis dla osób, które chcą zmieniać kod. Konfiguracja serwera i paczki jest opisana w [community.md](community.md) i [modpack.md](modpack.md).

## Start gry

Po kliknięciu **GRAJ** proces Main:

1. blokuje drugi start i waliduje konfigurację, konto oraz RAM,
2. przygotowuje Javę instancji (Temurin, weryfikacja SHA-256, rozmiaru i `java -version`),
3. instaluje / sprawdza klienta, biblioteki i assets przez XMCL: wszystkie pobrania jednej instalacji idą przez wspólną pulę połączeń (16 na host), a instalacja jest przerywana dopiero po 10 minutach bez żadnego postępu, więc wolne łącze nie ma limitu czasu,
4. instaluje loader - Forge i NeoForge używają tej samej Javy do postprocesorów,
5. odświeża sesję, przygotowuje natives i argumenty, uruchamia `java.exe` **bez shella**,
6. monitoruje PID, stdout/stderr i kod wyjścia, raportując stan do Reacta.

Zamknięcie okna w trakcie gry nie zabija Minecrafta - Main działa do końca procesu, a ponowne otwarcie pokazuje to samo uruchomienie.

Gdy przygotowanie gry albo sprawdzanie paczki się nie uda, log launchera (`logs/main.log`, **Ustawienia → Logi**) dostaje linię z przyczyną: nazwy i kody błędów, wywołanie systemowe, status HTTP i host, zgrupowane i policzone, bez nagłówków zapytań i parametrów adresów. Komunikat instalacji Minecrafta i loadera mówi wprost o braku miejsca na dysku, pliku zablokowanym przez antywirus albo problemie z siecią, jeśli kody błędów to pokazują.

### Dane na dysku

```text
app.getPath('userData')/
├── settings.json              # RAM, okno gry, metadane kont, wybrane konto
├── sessions.json              # zaszyfrowany cache MSAL (safeStorage)
├── logs/                      # logi launchera
└── instances/                 # domyślny folder instalacji (zmienialny w ustawieniach)
    ├── main/
    │   ├── instance.json      # wersja gry, Javy i loadera
    │   ├── runtime/java/      # prywatny runtime Temurin
    │   └── game/              # versions, libraries, assets, saves, config…
    └── developer/             # osobna instancja trybu deweloperskiego
```

Folder instalacji można zmienić w **Ustawienia → Ogólne**. Launcher nie nadpisuje światów, screenshotów, `options.txt` ani ustawień modów.

## Architektura

Klasyczny podział Electron - logika systemowa w Main, React wyłącznie jako UI.

```text
src/
├── main/                  # proces główny (Node)
│   ├── auth/              # konta, Microsoft, szyfrowany cache sesji
│   ├── java/              # wykrywanie i instalacja runtime Temurin
│   ├── minecraft/         # instancja, instalacja, adapter XMCL, proces gry
│   ├── modpack/           # manifest, synchronizacja, własne mody, Modrinth, folder paczki, paczki wzorcowe,
│   │                      # indeks itemów/receptur/tagów, tekstury PNG, paczka serwera
│   ├── github/            # klient API GitHub i zaszyfrowany token (publikacja paczki)
│   ├── mcp/               # lokalny serwer MCP dla twórcy paczki (Claude Code, Codex)
│   ├── services/          # LauncherService (kontroler), ustawienia, treści, aktualizacje
│   ├── ipc/               # registerIpc: walidacja nadawcy + zod na każdym kanale
│   └── shared/            # LauncherError, walidacja, sieć, odczyt i zapis ZIP
├── preload/               # contextBridge → window.launcher
├── renderer/src/          # React: screens, components, lib (dok, formatowanie), mock (podgląd)
└── shared/                # typy i kontrakty IPC wspólne dla procesów

site/                      # strona pobierania (GitHub Pages)
scripts/release-plan.ts    # reguły wersji wydań dla CI
.github/workflows/         # testy, wydania, strona
```

Biblioteka launcher-core (`@xmcl/*`) jest schowana za adapterem [`MinecraftLauncherAdapter`](../src/main/minecraft/MinecraftLauncherAdapter.ts), więc można ją wymienić bez przepisywania reszty aplikacji.

### API preload

Renderer widzi tylko typowane `window.launcher` ([`src/shared/api.ts`](../src/shared/api.ts)). Main wysyła jeden obiekt `LauncherState` (konto, paczka, gra, serwer, treści, aktualizacje), a UI tylko go wyświetla. Akcje zwracają `Result<T>`: `{ ok: true, data }` lub `{ ok: false, error: { code, message } }`.

```ts
const off = window.launcher.onState((state) => {
  // state.game.state, state.pack.check, state.server…
})
await window.launcher.accounts.addOffline('Steve')
await window.launcher.game.play()
await window.launcher.settings.update({ ram: 6144 })
```

Publiczne API nie przyjmuje tokenów, ścieżek, URL-i ani argumentów JVM. Folder instalacji wybiera się wyłącznie systemowym oknem dialogowym.

## Bezpieczeństwo

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.
- IPC weryfikuje okno, główną ramkę i URL nadawcy; argumenty każdego kanału przechodzą przez zod (`strict`).
- CSP: skrypty i fonty tylko z paczki aplikacji (fonty są lokalne, bez CDN); treści z GitHuba są zwykłym tekstem, nigdy HTML.
- Brak nawigacji, nowych okien, `webview` i uprawnień przeglądarki.
- Cache MSAL szyfrowany systemowym `safeStorage`; tokeny Xbox / Minecraft żyją tylko w pamięci Main. Bez dostępnego szyfrowania logowanie Microsoft jest blokowane.
- Brak fallbacku do Javy z `PATH` / `JAVA_HOME` - używany jest wyłącznie zweryfikowany runtime instancji.
- Logi nie zawierają obiektów auth ani argumentów startowych; filtr usuwa tokeny ze strumienia gry.
- Serwer MCP (tylko tryb twórcy, domyślnie wyłączony) słucha na `127.0.0.1`, wymaga tokenu `Bearer` zaszyfrowanego przez `safeStorage` i odrzuca żądania z przeglądarki (`Origin`, obcy `Host`). Token nie trafia do Reacta, tylko do schowka. Szczegóły: [mcp.md](mcp.md).

Znalazłeś problem z bezpieczeństwem? Zgłoś go prywatnie przez [GitHub Security Advisories](https://github.com/luki2428/Meow-Launcher/security/advisories/new) zamiast publicznego issue.

## Tryb deweloperski

Sekcja pojawia się w ustawieniach po **Ctrl+Shift+M**. **Ustawienia → Dla twórcy paczki → Generuj i włącz** tworzy lokalny manifest (NeoForge `21.1.172` lub Vanilla, Minecraft 1.21.1) i przełącza launcher na osobną instancję `instances/developer/`. Główna instancja zostaje nietknięta. Ponowne generowanie zmienia tylko loader; mody z manifestu zostają.

Lokalny manifest ma format zwykłego manifestu paczki, ale pliki mogą pochodzić tylko z hostów paczki (GitHub, Modrinth). Obok niego leży `overrides/` (konfiguracje, KubeJS, mody spoza Modrinth), tak jak w repozytorium paczki. **GRAJ** instaluje jedno i drugie tak samo jak paczkę z GitHuba: pliki tymczasowe, SHA-256 / SHA-512, usuwanie plików, które zniknęły z paczki; pliki z `overrides/` są kopiowane z dysku i sprawdzane jak pobrania. Mody dodasz ręcznie albo przez asystenta AI, który może też uruchomić grę testową i przeczytać jej logi ([mcp.md](mcp.md)). Gotową paczkę publikuje się z launchera do repozytorium na GitHubie ([publikacja-paczki.md](publikacja-paczki.md)).

Przykładowy manifest: [`examples/local-neoforge.manifest.json`](../examples/local-neoforge.manifest.json). Pierwsze uruchomienie nadal pobiera Minecrafta, loader i Javę z zaufanych źródeł.

## Testy

```sh
npm run typecheck && npm run typecheck:tests && npm run lint && npm test
npm run test:ui        # zrzuty ekranów wszystkich stanów UI do .smoke/ui
npm run test:electron  # safeStorage, sandbox, odrzucanie złych payloadów IPC
```

Testy jednostkowe obejmują m.in. logikę doku (każdy stan przycisku GRAJ), polskie formatowanie, migrację kont, offline UUID, trwałość i odświeżanie sesji, wylogowanie, reuse / naprawę Javy, blokadę podwójnego startu, sumy kontrolne, walidację IPC i adapter XMCL.

<details>
<summary><b>Testy integracyjne (pobierają duże pliki)</b></summary>

Dane trafiają do ignorowanego katalogu `.smoke/`. Testy ustawiają pusty `PATH` i usuwają `JAVA_HOME`.

```sh
npx esbuild tests/smoke-install.ts --bundle --platform=node --packages=external --outfile=out/tests/smoke-install.cjs
node out/tests/smoke-install.cjs            # vanilla
node out/tests/smoke-install.cjs --neoforge
node out/tests/smoke-install.cjs --forge

npx esbuild tests/smoke-launch.ts --bundle --platform=node --packages=external --outfile=out/tests/smoke-launch.cjs
node out/tests/smoke-launch.cjs             # uruchamia prawdziwą grę
```

`tests/electron-smoke.ts` i `built-main-smoke.ts` (`npm run test:electron`) sprawdzają `safeStorage`, preload / IPC i zbudowany Main w ukrytym oknie Electron. `tests/ui-capture.ts` (`npm run test:ui`) renderuje zbudowany UI na danych z makiety i przerywa test przy błędach w konsoli (np. naruszeniu CSP).

Potwierdzona instalacja: Minecraft 1.21.1, Fabric 0.19.5, NeoForge 21.1.251, Forge 52.1.0.

</details>
