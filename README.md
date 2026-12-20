<img src="docs/logo.svg" width="64" height="64" alt="" align="right" />

# Meow Launcher

Launcher Minecraft Java Edition dla jednego serwera i jednej paczki modów. Gracz loguje się, klika GRAJ, a launcher sam instaluje Javę, Minecrafta, loader i mody.

[Pobierz dla Windows](https://luki2428.github.io/Meow-Launcher/) · [Wydania](https://github.com/luki2428/Meow-Launcher/releases)

<img src="docs/screenshots/home.png" alt="Ekran główny launchera" width="820" />

## Co robi

- Instaluje Javę (Eclipse Temurin), Minecrafta i loader: Fabric, Forge albo NeoForge. Niczego nie trzeba instalować ręcznie.
- Pobiera paczkę modów z manifestu i sprawdza sumę kontrolną każdego pliku. Przy aktualizacji pobiera tylko zmienione pliki.
- Loguje kontem Microsoft albo pozwala grać offline po nicku. Można mieć kilka kont.
- Pozwala włączyć mody opcjonalne, dodać własne mody oraz ustawić RAM, rozdzielczość i folder instalacji.
- Pokazuje status serwera oraz newsy i changelog pobierane z tego repozytorium.
- Gdy GitHub nie odpowiada, pozwala zagrać na już zainstalowanej paczce.
- Aktualizuje się sam. W ustawieniach można wybrać kanał stabilny albo beta.

Działa na Windows 10 i 11 (64-bit). Instalator nie jest jeszcze podpisany, więc przy pierwszej instalacji Windows pokaże ostrzeżenie SmartScreen.

## Uruchomienie ze źródeł

Potrzebny jest Node.js 22.12 lub nowszy, najlepiej 24 LTS. Na Node 26 `npm ci` nie rozpakowuje do końca Electrona.

```sh
npm ci
npm run dev
```

`npm run build:win` buduje instalator do `dist/`.

Logowanie Microsoft wymaga identyfikatora aplikacji z Entra ID z dostępem do usług Xbox. Wpisz go do `.env` jako `MICROSOFT_CLIENT_ID` (wzór w `.env.example`). Bez niego działa tylko gra offline. Szczegóły: [docs/microsoft.md](docs/microsoft.md).

## Serwer i paczka

Adres serwera, nazwę edycji, newsy, changelog i adres manifestu paczki launcher czyta z folderu [`launcher-config`](launcher-config) na gałęzi `main`. Zmiana tych plików nie wymaga nowego wydania launchera.

- [docs/community.md](docs/community.md): serwer, edycja, newsy i changelog
- [docs/modpack.md](docs/modpack.md): manifest paczki, mody opcjonalne i własne mody gracza
- [luki2428/meow-pack](https://github.com/luki2428/meow-pack): repozytorium paczki z automatycznymi wydaniami
- [docs/curseforge.md](docs/curseforge.md): pliki z CurseForge
- [docs/mcp.md](docs/mcp.md): budowanie i testowanie paczki z Claude Code albo Codex (dla twórcy paczki)
- [docs/publikacja-paczki.md](docs/publikacja-paczki.md): folder paczki, mody z CurseForge, publikacja na GitHubie i paczki wzorcowe

## Wydania

Push do `main`, który zmienia coś w aplikacji, publikuje kolejną wersję stabilną z numerem podbitym automatycznie (same zmiany w dokumentacji, stronie czy `launcher-config` nie tworzą wydania). Push do `beta` publikuje wersję testową dla osób z kanałem beta. Przed każdym wydaniem przechodzą wszystkie testy. Launcher pobiera aktualizacje z GitHub Releases, a strona pobierania z folderu [`site`](site) działa na GitHub Pages. Numeracja wersji, konfiguracja repozytorium i własna domena: [docs/launcher-updates.md](docs/launcher-updates.md).

## Praca nad kodem

| Komenda                 | Co robi                                   |
| ----------------------- | ----------------------------------------- |
| `npm run dev`           | aplikacja z przeładowaniem na żywo        |
| `npm run build:win`     | instalator Windows                        |
| `npm run lint`          | ESLint                                    |
| `npm run typecheck`     | TypeScript                                |
| `npm test`              | testy jednostkowe                         |
| `npm run test:electron` | test preloadu i IPC w prawdziwym Electron |
| `npm run test:ui`       | zrzuty wszystkich ekranów do `.smoke/ui`  |

Cała logika (instalacja, konta, paczka, aktualizacje) jest w procesie głównym, w `src/main`. Interfejs w React (`src/renderer`) tylko wyświetla stan i dostaje wąskie API przez `src/preload`. Opis architektury i testów: [docs/architektura.md](docs/architektura.md).

## Bezpieczeństwo

Interfejs działa w sandboksie bez dostępu do Node.js, a każde wywołanie IPC jest walidowane. Sesja Microsoft jest szyfrowana przez system, a pliki paczki mogą pochodzić tylko z zaufanych hostów i muszą zgadzać się z sumą kontrolną. Lukę zgłoś prywatnie przez [GitHub Security Advisories](https://github.com/luki2428/Meow-Launcher/security/advisories/new).

---

Meow Launcher nie jest oficjalnym produktem Minecraft. Nie jest zatwierdzony przez Mojang ani Microsoft ani z nimi powiązany.
