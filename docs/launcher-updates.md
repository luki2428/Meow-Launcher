# Aktualizacje i wydania launchera

## Jak launcher się aktualizuje

Zainstalowany launcher przy każdym uruchomieniu sprawdza wydania `luki2428/Meow-Launcher`
w GitHub Releases. Nowsza wersja pobiera się w tle, electron-updater sprawdza jej sumę SHA-512,
a instalacja (z ponownym startem launchera) rusza, gdy nic się nie dzieje. Działająca gra lub
instalacja paczki odracza restart do ich zakończenia. Błąd sieci, brak wydania albo wadliwy plik
nie blokuje obecnej wersji; kolejna próba następuje przy następnym starcie lub po **Sprawdź teraz**.
Tryb `npm run dev` nie pobiera ani nie instaluje aktualizacji.

### Kanał Stabilny i Beta

**Ustawienia → Aktualizacje → Kanał aktualizacji**:

| Kanał    | Co dostaje                                                                                      |
| -------- | ----------------------------------------------------------------------------------------------- |
| Stabilny | Tylko pełne wydania `vX.Y.Z` (oznaczone na GitHubie jako _Latest_).                             |
| Beta     | Także wydania testowe `vX.Y.Z-beta.N` (prerelease): najnowsze opublikowane, beta albo stabilne. |

- Zmiana kanału od razu sprawdza aktualizacje. Nie da się jej zmienić w trakcie sprawdzania,
  pobierania ani instalowania aktualizacji (blokuje to też proces Main, nie tylko UI).
- Powrót z Beta na Stabilny **nie cofa wersji** (`allowDowngrade` jest zawsze wyłączone).
  Launcher zostaje na obecnej becie, aż pojawi się stabilne wydanie nowsze od niej.
- Domyślny kanał to Stabilny. Pierwsze uruchomienie bety (także zainstalowanej na wersję stabilną)
  zapisuje kanał Beta, chyba że gracz wcześniej sam wybrał kanał - dzięki temu tester zostaje na Becie
  również po aktualizacji do następnej wersji stabilnej. Wybór gracza w ustawieniach zawsze ma
  pierwszeństwo.
- W kanale Beta stabilna poprawka opublikowana po becie na chwilę „zasłania” tę betę (updater bierze
  najnowsze opublikowane wydanie); kolejny push do `beta` to naprawia.
- Launcher nigdy nie ustawia `autoUpdater.channel` (jego setter włącza downgrade); Beta to po prostu
  `allowPrerelease = true`.

## Automatyczne wydania (GitHub Actions)

Workflow [`.github/workflows/release.yml`](../.github/workflows/release.yml):

| Zdarzenie                         | Co się dzieje                                                             |
| --------------------------------- | ------------------------------------------------------------------------- |
| pull request do `main` lub `beta` | testy                                                                     |
| push do `main`                    | testy → jeśli tagu `vX.Y.Z` jeszcze nie ma: instalator → wydanie stabilne |
| push do `beta`                    | testy → instalator → prerelease `vX.Y.Z-beta.N` (N = numer uruchomienia)  |

Testy (Windows, Node 24 LTS): `typecheck`, `typecheck:tests`, `lint`, `npm test`, `test:electron`, `test:ui`.
Zrzuty ekranów z `test:ui` są dostępne jako artefakt `zrzuty-ui` przy każdym uruchomieniu.

Wydanie zawiera instalator `meowlauncher-X-setup.exe`, jego `.blockmap` oraz `latest.yml`
(stabilne) albo `beta.yml` (beta). Stabilne ma też kopię `MeowLauncher-Setup.exe` - stały adres
`releases/latest/download/MeowLauncher-Setup.exe` dla strony pobierania. Wydanie powstaje jako szkic,
dostaje wszystkie pliki i dopiero wtedy jest publikowane, więc launchery nigdy nie widzą niepełnego
wydania. Tag wskazuje dokładnie ten commit, który przeszedł testy i został zbudowany.

Instalator buduje się z `--publish never`; wydanie tworzy `gh release`. Electron Builder dla GitHuba
zawsze zapisuje `latest.yml`, więc dla bety workflow zmienia nazwę na `beta.yml` (treść jest ta sama).
Nie ustawiaj `publish.channel`: trafiłby do `app-update.yml` w aplikacji i zepsuł powrót na Stabilny.

### Numer wersji

Wersja podbija się sama. Reguły są w [`scripts/release-plan.ts`](../scripts/release-plan.ts) i mają
testy w `tests/release.test.ts`.

- **main**: push, który zmienia coś w aplikacji, wydaje kolejną wersję poprawkową po ostatnim
  stabilnym wydaniu (po `v1.0.0` powstaje `v1.0.1`). Numer trafia do instalatora przy budowaniu
  (`-c.extraMetadata.version`), więc `package.json` w repo się nie zmienia.
- Zmiany tylko w `docs/`, `site/`, `launcher-config/`, `tests/`, `examples/`, `scripts/`, plikach
  `*.md` i plikach z kropką (np. `.github/`) nie tworzą wydania: push tylko uruchamia testy.
  Lista jest w `NON_APP_PATHSPECS`.
- **Większa wersja**: podbij `version` w `package.json` ręcznie, np. na `1.1.0` albo `2.0.0`. Gdy jest
  wyższa niż ostatnie wydanie, wychodzi dokładnie ona (nawet bez zmian w aplikacji), a kolejne pushe
  znów podbijają same: `1.1.1`, `1.1.2`...
- **beta** wydaje `X.Y.Z-beta.N`, gdzie `X.Y.Z` to wersja z `package.json`, jeśli jest wyższa niż
  ostatnie stabilne wydanie, a w przeciwnym razie kolejna wersja poprawkowa. Beta zawsze dotyczy
  jeszcze niewydanej wersji, bo `1.1.0-beta.5` jest według semver _niższa_ niż `1.1.0`.
- Ponowne uruchomienie tego samego joba nie publikuje drugi raz.

### Typowy cykl

1. Na `main` każdy push ze zmianą w aplikacji to nowa wersja poprawkowa dla wszystkich.
2. Większa zmiana: na `beta` ustaw `version` na `1.1.0`. Każdy push to `1.1.0-beta.N` dla testerów.
3. Gdy wersja jest gotowa, zmerguj `beta` do `main`: powstaje `v1.1.0` dla wszystkich
   (testerzy też ją dostaną, bo `1.1.0` > `1.1.0-beta.N`).

### Jednorazowa konfiguracja

1. **Zmienna `MICROSOFT_CLIENT_ID`**: Settings → Secrets and variables → Actions → **Variables** →
   New repository variable. To publiczny identyfikator aplikacji, nie sekret. Bez niego build wydania
   kończy się błędem, żeby nie wydać launchera bez logowania Microsoft.
2. **Branch `beta`**: `git switch -c beta`, a potem `git push -u origin beta`.
3. **Strona**: Settings → Pages → Build and deployment → Source: **GitHub Actions**.
4. Opcjonalnie: Settings → Branches → reguła dla `main` wymagająca zielonego joba **Testy**.

Workflow nie potrzebuje żadnych sekretów: używa wbudowanego `GITHUB_TOKEN`, a uprawnienie
`contents: write` ma tylko job publikujący wydanie.

### Ręczne wydanie (awaryjnie)

```sh
npm run build
npx electron-builder --win --publish never -c.extraMetadata.version=1.0.1
gh release create v1.0.1 dist/meowlauncher-1.0.1-setup.exe dist/meowlauncher-1.0.1-setup.exe.blockmap dist/latest.yml --draft --title "Meow Launcher 1.0.1" --generate-notes
gh release edit v1.0.1 --draft=false --latest
```

Dla bety zmień nazwę `dist/latest.yml` na `beta.yml` i opublikuj z `--prerelease --latest=false`.
Nie zmieniaj ręcznie nazw instalatora ani sum w plikach `.yml`.

## Podpis cyfrowy

Instalator nie jest jeszcze podpisany, więc Windows SmartScreen pokazuje ostrzeżenie przy pierwszej
instalacji. Aktualizacje są weryfikowane sumą SHA-512 z pliku `.yml` wydania. Podpisany instalator
jest w planach (certyfikat code signing lub Azure Trusted Signing).

## Strona pobierania

Folder [`site/`](../site) to statyczna strona publikowana przez
[`.github/workflows/pages.yml`](../.github/workflows/pages.yml) po zmianach w `site/` na `main`.
Adres domyślny: <https://luki2428.github.io/Meow-Launcher/>. Strona czyta wersje z publicznego API
GitHuba, więc po nowym wydaniu nie trzeba jej wdrażać. Główny przycisk pobiera najnowszą stabilną
wersję, a przycisk bety pojawia się, gdy beta jest nowsza. Bez JavaScriptu przycisk i tak prowadzi
do najnowszego stabilnego instalatora. Strona ma własną politykę CSP i lokalne fonty (licencje OFL
w `site/fonts`).

### Własna domena

1. Settings → Pages → **Custom domain**: wpisz domenę i zapisz. Przy wdrażaniu przez Actions plik
   `CNAME` w repozytorium nie jest potrzebny.
2. U dostawcy DNS:
   - **subdomena** (np. `launcher.twojadomena.pl`): rekord `CNAME` → `luki2428.github.io`
     (bez nazwy repozytorium);
   - **domena główna** (np. `twojadomena.pl`): cztery rekordy `A` → `185.199.108.153`,
     `185.199.109.153`, `185.199.110.153`, `185.199.111.153` oraz opcjonalnie `AAAA` →
     `2606:50c0:8000::153`, `2606:50c0:8001::153`, `2606:50c0:8002::153`, `2606:50c0:8003::153`
     (albo jeden `ALIAS`/`ANAME` → `luki2428.github.io`). Dodaj też `CNAME` dla `www` →
     `luki2428.github.io`.
3. Gdy DNS zacznie działać, zaznacz **Enforce HTTPS** (certyfikat może pojawić się dopiero po
   kilkudziesięciu minutach, a propagacja DNS trwa do 24 godzin).
4. Zalecane: zweryfikuj domenę w ustawieniach konta (Settings → Pages → Add a domain, rekord `TXT`),
   żeby nikt inny nie mógł jej podpiąć do swojej strony.

Linki na stronie są względne, więc działa ona bez zmian pod adresem github.io i pod własną domeną.

Dokumentacja: [auto-update Electron Builder](https://www.electron.build/v26/docs/features/auto-update/) ·
[własna domena GitHub Pages](https://docs.github.com/pages/configuring-a-custom-domain-for-your-github-pages-site)
