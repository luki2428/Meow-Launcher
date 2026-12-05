<div align="center">

<img src="docs/logo.svg" width="96" height="96" alt="Meow Launcher" />

# Meow Launcher

**Mały launcher. Wielka przygoda.**

Desktopowy launcher Minecraft Java Edition zbudowany pod jeden modpack i jeden serwer.<br />
Zamiast uniwersalnej platformy pokroju Prism Launchera: jeden przycisk **GRAJ**, który po prostu działa.

**[Pobierz dla Windows](https://luki2428.github.io/Meow-Launcher/)** · [Wydania](https://github.com/luki2428/Meow-Launcher/releases)

[![Electron](https://img.shields.io/badge/Electron-39-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/electron--vite-5-646CFF?logo=vite&logoColor=white)](https://electron-vite.org/)
[![Platforma](https://img.shields.io/badge/platforma-Windows%20x64-0078D4?logo=windows&logoColor=white)](#)
[![Status](https://img.shields.io/badge/status-w%20budowie-ac8aef)](#-roadmapa)

<img src="docs/screenshots/home.png" alt="Ekran główny Meow Launchera" width="820" />

</div>

---

## Spis treści

- [Funkcje](#-funkcje)
- [Szybki start](#-szybki-start)
- [Logowanie Microsoft](#-logowanie-microsoft)
- [Jak to działa](#-jak-to-działa)
- [Architektura](#-architektura)
- [Bezpieczeństwo](#-bezpieczeństwo)
- [Tryb deweloperski](#-tryb-deweloperski)
- [Testy](#-testy)
- [Wydania i aktualizacje](#-wydania-i-aktualizacje)
- [Roadmapa](#-roadmapa)

## ✨ Funkcje

- 🎮 **Jedno kliknięcie do gry** — launcher sam instaluje Minecrafta, biblioteki, assets i loader, a potem uruchamia grę.
- ☕ **Zarządzana Java** — pobiera Eclipse Temurin do katalogu instancji. Nie trzeba instalować Javy systemowo.
- 🧩 **Loadery** — Vanilla, Fabric, Forge i NeoForge (instalacja przez [XMCL](https://github.com/Voxelum/minecraft-launcher-core-node)).
- 🔐 **Konto Microsoft** — logowanie przez przeglądarkę systemową (MSAL + PKCE), odświeżanie sesji i wylogowanie.
- 👤 **Profil offline** — gra po samym nicku z poprawnym offline UUID.
- ✅ **Weryfikacja plików** — pobieranie do `.tmp`, SHA-256 / SHA-512, timeout i retry.
- ⚙️ **Ustawienia paczki** — RAM z presetami, rozdzielczość / pełny ekran, mody opcjonalne z manifestu, folder instalacji.
- 📊 **Jeden dok, jeden przycisk** — konto, stan paczki i GRAJ zawsze w tym samym miejscu; postęp pobierania w doku i w przycisku.
- 📦 **Sprawdzenie paczki przed grą** — wersja z manifestu na GitHubie jeszcze przed kliknięciem GRAJ; pobierane są tylko zmienione pliki.
- 📴 **Gra bez internetu** — gdy GitHub nie odpowiada, można uruchomić zainstalowaną paczkę (konto offline).
- 👥 **Kilka kont** — przełącznik kont Microsoft i offline w doku.
- 🧩 **Własne mody** — osobny folder `user-mods`, automatyczna synchronizacja dodatków i możliwość ich wyłączenia do diagnozowania problemów.
- 📝 **Logi** — logi launchera i filtrowany strumień gry, bez tokenów i danych logowania.
- 🔄 **Aktualizacje launchera** — w tle z GitHub Releases; kanał **Stabilny** lub **Beta** do wyboru w ustawieniach.

<details>
<summary><b>Zobacz paczkę i ustawienia</b></summary>
<br />
<img src="docs/screenshots/pack.png" alt="Ustawienia paczki" width="820" />
<img src="docs/screenshots/settings.png" alt="Ustawienia launchera" width="820" />
</details>

## 🚀 Szybki start

**Wymagania:** Node.js **22.12+** (zalecany **24 LTS**, jak w CI), npm, Windows x64.

> [!WARNING]
> Na Node 26 (sprawdzone na 26.13) świeże `npm ci` nie rozpakowuje do końca Electrona (`extract-zip` kończy się po cichu), a potem pojawia się błąd „Electron failed to install correctly”. Użyj Node 24 LTS.

```sh
git clone https://github.com/luki2428/Meow-Launcher.git
cd Meow-Launcher
npm ci
npm run dev
```

Dodaj profil offline (lub [skonfiguruj Microsoft](#-logowanie-microsoft)), wybierz konto i kliknij **GRAJ**. Domyślna instancja to vanilla Minecraft **1.21.1** z Javą **21**.

### Skrypty

| Komenda                 | Opis                                               |
| ----------------------- | -------------------------------------------------- |
| `npm run dev`           | Tryb deweloperski z HMR                            |
| `npm run build`         | Typecheck + build produkcyjny do `out/`            |
| `npm run build:win`     | Instalator NSIS dla Windows                        |
| `npm run build:unpack`  | Build bez instalatora (`dist/win-unpacked`)        |
| `npm start`             | Podgląd zbudowanej aplikacji                       |
| `npm run typecheck`     | TypeScript dla Main/Preload i Renderera            |
| `npm run lint`          | ESLint                                             |
| `npm run format`        | Prettier                                           |
| `npm test`              | Testy jednostkowe (`node:test`)                    |
| `npm run test:ui`       | Zrzuty wszystkich ekranów w Electron (`.smoke/ui`) |
| `npm run test:electron` | Smoke: safeStorage, preload / IPC, zbudowany Main  |

## 🔐 Logowanie Microsoft

Skopiuj `.env.example` do `.env` i wpisz **publiczny** Application (client) ID:

```dotenv
MICROSOFT_CLIENT_ID=
```

- Nie wpisuj Client Secret — launcher jest publicznym klientem.
- Rejestracja aplikacji w Entra ID musi obsługiwać konta osobiste i przekierowanie `http://localhost`.
- Client ID musi mieć dostęp do usług Xbox / Minecraft — dowolna rejestracja go nie gwarantuje.
- Scopes: `XboxLive.signin`, `offline_access`.
- Client ID trafia wyłącznie do procesu Main. Zmienna środowiskowa przy starcie ma pierwszeństwo nad `.env`. Po zmianie uruchom ponownie `dev` / `build`.
- Wydania z GitHub Actions biorą go ze zmiennej repozytorium `MICROSOFT_CLIENT_ID` ([konfiguracja](docs/launcher-updates.md#jednorazowa-konfiguracja)).

```text
MSAL OAuth ──► Xbox Live ──► XSTS ──► Minecraft Services ──► profil Java
```

Sesja jest sprawdzana ponownie przed instalacją i tuż przed startem gry. Konto bez profilu Minecraft Java Edition nie zostanie dodane.

Dokumentacja: [MSAL Node — publiczny klient](https://learn.microsoft.com/en-us/entra/msal/javascript/node/initialize-public-client-application) · [przykład Electron](https://learn.microsoft.com/en-us/entra/identity-platform/tutorial-v2-nodejs-desktop)

> [!NOTE]
> Profil offline nie uwierzytelnia gracza i nie wpuści go na serwer z `online-mode=true`.

## ⚙️ Jak to działa

Po kliknięciu **GRAJ** proces Main:

1. blokuje drugi start i waliduje konfigurację, konto oraz RAM,
2. przygotowuje Javę instancji (Temurin, weryfikacja SHA-256, rozmiaru i `java -version`),
3. instaluje / sprawdza klienta, biblioteki i assets przez XMCL,
4. instaluje loader — Forge i NeoForge używają tej samej Javy do postprocesorów,
5. odświeża sesję, przygotowuje natives i argumenty, uruchamia `java.exe` **bez shella**,
6. monitoruje PID, stdout/stderr i kod wyjścia, raportując stan do Reacta.

Zamknięcie okna w trakcie gry nie zabija Minecrafta — Main działa do końca procesu, a ponowne otwarcie pokazuje to samo uruchomienie.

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

### Własne mody klienta

W **Paczka → Własne mody → otwórz** dodaj pliki `.jar` bezpośrednio do `instances/main/user-mods` (lub `instances/developer/user-mods` w trybie deweloperskim). Przy kolejnym uruchomieniu launcher kopiuje dodatki do `game/mods`. Zmienione dodatki są aktualizowane, a usunięte z `user-mods` tracą swoją kopię w grze. Oryginały pozostają poza katalogiem zarządzanym przez paczkę.

Wyłącz **Własne mody** i kliknij **GRAJ**, aby uruchomić grę bez tych dodatków. Wyłączenie nie usuwa oryginałów ani modów paczki. Ręcznie dodane pliki w `game/mods` pozostają poza tym mechanizmem.

Rejestr `user-mods-state.json` zapisuje nazwy i SHA-256 kopii. Launcher usuwa tylko niezmienione kopie z tego rejestru; pliki przejęte przez manifest paczki są chronione. Ręcznie zmieniona kopia zatrzymuje synchronizację z komunikatem, zamiast zostać usunięta. Nie edytuj rejestru ręcznie.

Kolizje nazw plików oraz powtórzone identyfikatory z `fabric.mod.json` i zwykłych sekcji `[[mods]]` w metadanych Forge/NeoForge blokują start przed zmianą kopii. Analiza nie obejmuje zagnieżdżonych JAR-ów ani pełnej składni TOML. Nie potwierdza zgodności wersji, zależności czy działania wyłącznie po stronie klienta — dodatki dobierz do Minecrafta i loadera paczki. Czysty Minecraft bez loadera nie obsługuje dodatków.

### Konfiguracja instancji

`instance.json` powstaje przy pierwszym uruchomieniu i można go edytować przy zamkniętej grze:

```json
{
  "id": "main",
  "minecraft": "1.21.1",
  "java": { "majorVersion": 21, "architecture": "x64" },
  "loader": { "type": "neoforge", "version": "21.1.251" },
  "playEnabled": true
}
```

`loader.type`: `vanilla` · `fabric` · `forge` · `neoforge`. Wersje gry, Javy i loadera muszą być ze sobą zgodne. Walidacja Zod odrzuca nieznane pola, ścieżki do plików wykonywalnych i dowolne argumenty JVM.

### Aktualizacje modpacka

Paczkę wskazuje zdalny `launcher-config/config.json` (pole `modpack.manifestUrl`, [instrukcja](docs/community.md#paczka)). Manifest i pliki mogą leżeć tylko na hostach wpisanych na stałe w launcher (GitHub, Modrinth CDN) — zdalna konfiguracja nie może tej listy rozszerzyć.

Paczkę z innego hosta skonfigurujesz lokalnie: w `instances/main/instance.json` w wybranym folderze instalacji dodaj `modpack` według [przykładu konfiguracji](examples/online-instance.json). Lokalny wpis ma pierwszeństwo przed zdalnym:

```json
"modpack": {
  "manifestUrl": "https://example.com/modpack/manifest.json",
  "allowedHosts": ["example.com"]
}
```

Zastąp przykładowy URL adresem swojego manifestu. `allowedHosts` to jawna lista dozwolonych hostów manifestu, plików i wszystkich przekierowań; dopisz tam używane CDN. Lista jest lokalną konfiguracją administratora paczki, a nie częścią zdalnego manifestu. Bez `modpack` działa dotychczasowa instalacja Minecrafta. Tryb deweloperski nadal korzysta z osobnej lokalnej paczki.

Opublikuj [manifest](examples/online.manifest.json) przez HTTPS. W `files` dodaj wpis dla każdego zarządzanego pliku:

```json
{
  "path": "mods/example.jar",
  "url": "https://example.com/modpack/example.jar",
  "sha256": "pełny SHA-256 pliku: 64 znaki szesnastkowe",
  "size": 123456
}
```

Wymagany jest co najmniej jeden skrót: `sha256` albo `sha512` (Modrinth podaje SHA-512). Zamiast `url` można podać `curseforge` ([instrukcja](docs/curseforge.md)). `size` jest opcjonalny, ale bez niego UI nie pokaże rozmiaru pobierania.

Mody opcjonalne: opisz grupy w `optional` (`id`, `name`, `description`, `default`) i oznacz pliki polem `"optional": "id-grupy"`. Gracz włącza je w zakładce **Paczka**; zmiana pobiera się przy następnym **GRAJ**. Pełny przykład: [`examples/online.manifest.json`](examples/online.manifest.json). Sumę można wyliczyć w PowerShell przez `Get-FileHash -Algorithm SHA256 .\example.jar`. Publikuj nowe pliki pod niezmiennymi adresami, a manifest aktualizuj na końcu. Pobieranie musi respektować licencje i źródła modów.

Launcher sprawdza wersję paczki po starcie i po każdej grze (przycisk w doku pokazuje AKTUALIZUJ albo GRAJ). Każde kliknięcie **GRAJ** pobiera świeży manifest, porównuje wersję i sprawdza lokalne SHA-256, również gdy numer wersji się nie zmienił. Brakujące lub uszkodzone pliki są pobierane ponownie. Wersje Minecrafta i loadera pochodzą z manifestu; opcjonalne `java` nadpisuje wymaganie Javy z konfiguracji instancji.

Obsługiwane katalogi paczki: `mods/`, `config/`, `defaultconfigs/`, `kubejs/`. Launcher usuwa wyłącznie pliki zapisane wcześniej jako zarządzane. Lokalne zmiany w katalogach konfiguracyjnych i istniejące konfiguracje użytkownika są zachowywane; niezmienione domyślne pliki mogą być aktualizowane. `saves/`, `screenshots/`, `resourcepacks/`, `shaderpacks/`, `options.txt` i `servers.dat` nie są zarządzane manifestem. Własne mody o innych ścieżkach pozostają nietknięte.

Pobieranie używa timeoutu, trzech prób i plików tymczasowych. Wszystkie pobrania kończą się weryfikacją przed rozpoczęciem podmiany plików gry. **Anuluj** działa podczas sprawdzania i pobierania; końcowa podmiana jest nieprzerywalna z UI. Gdy manifestu nie da się pobrać, a paczka jest już zainstalowana, dok proponuje grę na zainstalowanej wersji (serwer może ją odrzucić, jeśli ma nowszą). Po awarii podczas podmiany ponowne **GRAJ** naprawia stan (może wymagać ponownego pobrania); nie jest to automatyczny rollback całej paczki.

Stan i wersja są zapisywane atomowo w `instances/main/modpack-state.json`, a pobrania w sąsiednim `modpack-staging/`. Nie usuwaj pliku stanu — służy do identyfikacji zarządzanych plików i odzyskiwania po przerwanym zapisie. Wersja pojawia się na ekranie głównym po udanej synchronizacji. Zmienione lokalnie konfiguracje mogą wymagać ręcznego dostosowania do nowych wersji modów.

## 🏗️ Architektura

Klasyczny podział Electron — logika systemowa w Main, React wyłącznie jako UI.

```text
src/
├── main/                  # proces główny (Node)
│   ├── auth/              # konta, Microsoft, szyfrowany cache sesji
│   ├── java/              # wykrywanie i instalacja runtime Temurin
│   ├── minecraft/         # instancja, instalacja, adapter XMCL, proces gry
│   ├── modpack/           # manifest, synchronizacja, własne mody
│   ├── services/          # LauncherService (kontroler), ustawienia, treści, aktualizacje
│   ├── ipc/               # registerIpc: walidacja nadawcy + zod na każdym kanale
│   └── shared/            # LauncherError, walidacja, sieć
├── preload/               # contextBridge → window.launcher
├── renderer/src/          # React: screens, components, lib (dok, formatowanie), mock (podgląd)
└── shared/                # typy i kontrakty IPC wspólne dla procesów

site/                      # strona pobierania (GitHub Pages)
scripts/release-plan.ts    # reguły wersji wydań dla CI
.github/workflows/         # testy, wydania, strona
```

Biblioteka launcher-core (`@xmcl/*`) jest schowana za adapterem [`MinecraftLauncherAdapter`](src/main/minecraft/MinecraftLauncherAdapter.ts), więc można ją wymienić bez przepisywania reszty aplikacji.

### API preload

Renderer widzi tylko typowane `window.launcher` ([`src/shared/api.ts`](src/shared/api.ts)). Main wysyła jeden obiekt `LauncherState` (konto, paczka, gra, serwer, treści, aktualizacje), a UI tylko go wyświetla. Akcje zwracają `Result<T>`: `{ ok: true, data }` lub `{ ok: false, error: { code, message } }`.

```ts
const off = window.launcher.onState((state) => {
  // state.game.state, state.pack.check, state.server…
})
await window.launcher.accounts.addOffline('Steve')
await window.launcher.game.play()
await window.launcher.settings.update({ ram: 6144 })
```

Publiczne API nie przyjmuje tokenów, ścieżek, URL-i ani argumentów JVM. Folder instalacji wybiera się wyłącznie systemowym oknem dialogowym.

## 🛡️ Bezpieczeństwo

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.
- IPC weryfikuje okno, główną ramkę i URL nadawcy; argumenty każdego kanału przechodzą przez zod (`strict`).
- CSP: skrypty i fonty tylko z paczki aplikacji (fonty są lokalne, bez CDN); treści z GitHuba są zwykłym tekstem, nigdy HTML.
- Brak nawigacji, nowych okien, `webview` i uprawnień przeglądarki.
- Cache MSAL szyfrowany systemowym `safeStorage`; tokeny Xbox / Minecraft żyją tylko w pamięci Main. Bez dostępnego szyfrowania logowanie Microsoft jest blokowane.
- Brak fallbacku do Javy z `PATH` / `JAVA_HOME` — używany jest wyłącznie zweryfikowany runtime instancji.
- Logi nie zawierają obiektów auth ani argumentów startowych; filtr usuwa tokeny ze strumienia gry.

Znalazłeś problem z bezpieczeństwem? Zgłoś go prywatnie przez [GitHub Security Advisories](https://github.com/luki2428/Meow-Launcher/security/advisories/new) zamiast publicznego issue.

## 🧪 Tryb deweloperski

**Ustawienia → Dla twórcy paczki → Generuj i włącz** tworzy lokalny manifest (NeoForge `21.1.172` lub Vanilla, Minecraft 1.21.1, bez modów) i przełącza launcher na osobną instancję `instances/developer/`. Główna instancja zostaje nietknięta.

Przykładowy manifest: [`examples/local-neoforge.manifest.json`](examples/local-neoforge.manifest.json). Pierwsze uruchomienie nadal pobiera Minecrafta, loader i Javę z zaufanych źródeł.

## ✅ Testy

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

Konfiguracja newsów, changelogu i adresu serwera: [instrukcja](docs/community.md).

## 📦 Wydania i aktualizacje

GitHub Actions uruchamia wszystkie testy przy każdym pushu i pull requeście do `main` i `beta`.

- **push do `main`** → wydanie stabilne `vX.Y.Z` (wersja z `package.json`, raz na wersję),
- **push do `beta`** → wydanie testowe `vX.Y.Z-beta.N` (prerelease) dla osób z kanałem Beta.

Launcher aktualizuje się sam; kanał wybiera się w **Ustawienia → Aktualizacje**. Strona pobierania z folderu [`site/`](site) działa na GitHub Pages, także pod własną domeną.
Szczegóły, numeracja wersji i konfiguracja: [docs/launcher-updates.md](docs/launcher-updates.md).

## 🗺️ Roadmapa

- [x] Electron + React + TypeScript + IPC
- [x] UI launchera i ustawienia
- [x] Profil offline
- [x] Instalacja i uruchamianie Minecrafta, zarządzana Java
- [x] Fabric / Forge / NeoForge
- [x] Logowanie Microsoft
- [x] Konfiguracja online i status edycji
- [x] Status serwera (Server List Ping)
- [x] Synchronizacja modpacka z manifestu (SHA-256, usuwanie starych plików, anulowanie pobierania paczki)
- [x] Anulowanie instalacji
- [x] Auto-update launchera przy starcie — [publikowanie wydań](docs/launcher-updates.md)
- [x] CI: testy i automatyczne wydania (`main` → stabilne, `beta` → prerelease), kanał Beta w launcherze
- [x] Strona pobierania na GitHub Pages
- [ ] Podpisany instalator
- [x] Changelog i newsy
- [x] Mody opcjonalne, SHA-512, gra bez internetu na zainstalowanej paczce
- [x] Nowy interfejs (projekt w Figmie)

---

<div align="center">
<sub>Meow Launcher nie jest oficjalnym produktem Minecraft ani nie jest powiązany z Mojang Studios ani Microsoft.</sub>
</div>
