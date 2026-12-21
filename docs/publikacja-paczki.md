# Pliki paczki, mody z CurseForge i publikacja

Funkcje trybu twórcy paczki (Ctrl+Shift+M, potem **Ustawienia → Dla twórcy paczki**). Gracze ich nie widzą.

## Folder paczki

Folder `developer/` w folderze instalacji ma ten sam układ co repozytorium paczki [luki2428/meow-pack](https://github.com/luki2428/meow-pack):

```text
developer/
├── manifest.json      # mody z Modrinth, wersja paczki, loader, grupy opcjonalne
├── overrides/         # pliki dodawane do paczki bez zmian
│   ├── config/        # konfiguracja modów
│   ├── defaultconfigs/
│   ├── kubejs/        # skrypty KubeJS
│   └── mods/          # mody, których nie ma na Modrinth
├── overwrite.txt      # pliki z overrides/ przywracane u graczy przed każdą grą
├── references/        # inne paczki do podglądu przez asystenta AI (nie trafiają do paczki)
└── .meow/             # dane launchera: stan synchronizacji, kopie zapasowe
```

**GRAJ** w trybie twórcy instaluje mody z manifestu i wszystkie pliki z `overrides/`, tak jak zrobi to opublikowana paczka. Jedna różnica: w grze testowej wersja z `overrides/` zawsze zastępuje plik zmieniony w grze (np. config przepisany przez mod przy starcie), żeby każda Twoja albo asystenta zmiana w paczce była widoczna przy następnym uruchomieniu. U graczy zmienione lokalnie konfiguracje zostają, chyba że plik jest w `overwrite.txt`. Plik, który dopiero dodajesz do paczki, zastępuje u graczy kopię zapisaną wcześniej przez mod. Zmiany zrobione w grze testowej przenieś do `overrides/`, inaczej zostaną nadpisane. Obowiązują te same zasady co przy budowaniu w repozytorium: tylko katalogi `mods`, `config`, `defaultconfigs`, `kubejs`, bezpieczne nazwy plików (litery, cyfry i `_.+@() -`) i żadnych dowiązań. Błąd w `overrides/` zatrzymuje grę testową z komunikatem, bo zatrzymałby też publikację.

## Mody z paczki CurseForge

1. Skopiuj pliki `.jar` z folderu `mods` instancji CurseForge do `developer/overrides/mods`, a konfiguracje do `overrides/config`, `overrides/kubejs` i `overrides/defaultconfigs`.
2. Kliknij **Zamień na Modrinth**.

Launcher liczy SHA-512 każdego pliku i pyta Modrinth, czy ma identyczny plik. Taki mod trafia do `manifest.json` jako zwykły wpis z `cdn.modrinth.com` (ta sama wersja, bajt w bajt), a jego `.jar` znika z `overrides/mods`. Mody, których Modrinth nie ma, zostają w `overrides/mods` i trafią do paczki jako pliki z repozytorium. Raport pokazuje przy nich licencję odczytaną z moda.

Paczka CurseForge musi być na Minecrafta 1.21.1 z NeoForge, bo tylko taką obsługuje tryb twórcy. Zależności nie są dodawane automatycznie: paczka z CurseForge zwykle już je ma, a **validate_pack** w asystencie AI wskaże braki.

**Licencje.** `overrides/` leży w publicznym repozytorium, więc wrzucenie tam moda to jego rozpowszechnianie. Mody dostępne tylko na CurseForge często mają licencję „All Rights Reserved” albo autor nie pozwala na dystrybucję poza CurseForge. Mody oznaczone „sprawdź licencję” wrzucaj tylko wtedy, gdy autor na to pozwala. Inaczej poszukaj ich na Modrinth albo usuń z paczki.

## Repozytorium na GitHubie

**Ustawienia → Publikacja paczki.**

1. Wpisz repozytorium (`właściciel/nazwa`) i gałąź. Domyślnie `luki2428/meow-pack` i `main`.
2. Utwórz [fine-grained token](https://github.com/settings/personal-access-tokens/new): dostęp tylko do tego repozytorium, uprawnienie **Contents: Read and write**. Wklej go i kliknij **Zapisz**. Launcher sprawdza token na repozytorium i zapisuje go zaszyfrowanego przez system (`safeStorage`). Gdy system nie pozwala szyfrować, token jest tylko w pamięci do zamknięcia launchera. Po zapisaniu token nie wraca do okna launchera i nie trafia do logów ani do asystenta AI.
3. **Pobierz** zastępuje `manifest.json`, `overwrite.txt` i `overrides/` wersją z GitHuba. Jeśli masz lokalne zmiany, których nie ma na GitHubie, launcher najpierw pyta, a potem kopiuje je do `developer/.meow/backups/`.
4. **Przygotuj** porównuje folder paczki z gałęzią i pokazuje: nowe, zmienione i usunięte mody oraz pliki, mody `.jar` wysyłane do repozytorium z ich licencjami, pliki zmienione na GitHubie od ostatniej synchronizacji (publikacja je zastąpi) i błędy, które zatrzymałyby budowanie (nieprawidłowe ścieżki, wzorce w `overwrite.txt` bez pliku, pliki ponad 95 MB).
5. W **Co nowego dla graczy** zostaw podpowiedziany tytuł albo wpisz własny i opcjonalnie dodaj notatkę ([changelog](#changelog-dla-graczy)).
6. Wpisz wersję (podpowiedź to kolejny patch po ostatnim wydaniu) i kliknij **Opublikuj**.

Publikacja ustawia wersję w `manifest.json` i robi jeden commit z `manifest.json`, `overwrite.txt`, `overrides/` i `changelog.json` na wskazaną gałąź, tylko jako fast-forward. Pozostałe pliki repozytorium (README, skrypty, workflow) zostają nietknięte. Wysyłane jest dokładnie to, co pokazał plan: gdy od przygotowania zmieniła się gałąź na GitHubie albo pliki paczki (np. edytował je asystent AI), launcher odmawia i prosi o ponowne przygotowanie. Sama zmiana numeru wersji bez innych zmian nie jest publikowana.

Pliki tekstowe trafiają do GitHuba w jednym zapytaniu, a binarne (np. mody `.jar`) po jednym, z sekundą przerwy, bo GitHub ogranicza liczbę zapisów. Przed commitem launcher sprawdza, czy GitHub zapisał dokładnie wysłane pliki; błąd po drodze nie zmienia gałęzi.

Paczka, która nie była jeszcze pobrana z GitHuba, przy pierwszej publikacji zastępuje wszystkie pliki paczki w repozytorium (plan wymienia je z ostrzeżeniem). Jeśli repozytorium ma pliki, których nie masz lokalnie, najpierw kliknij **Pobierz**.

Pierwszą publikację wygodnie sprawdzić na osobnej gałęzi (np. `test`, utwórz ją najpierw na GitHubie): workflow repozytorium tworzy wydanie tylko z `main`, więc gracze niczego nie dostaną.

Po pushu workflow repozytorium sprawdza paczkę, pobiera każdy plik i publikuje wydanie `vX.Y.Z`. Gracze dostają je przy następnym uruchomieniu launchera, o ile zdalny `launcher-config/config.json` launchera wskazuje manifest najnowszego wydania (`modpack.manifestUrl`, ustawiany raz, [opis](modpack.md#repozytorium-paczki)). Dopóki jest tam `null`, launcher uruchamia czystego Minecrafta bez paczki. Przyciski **Commit** i **Actions** otwierają ostatni commit i przebieg workflow na GitHubie.

Publikację uruchamia wyłącznie twórca w oknie launchera. Asystent AI nie ma do tego narzędzia ani dostępu do tokenu.

### Changelog dla graczy

Każda publikacja dopisuje na początek `changelog.json` w repozytorium paczki wpis nowej wersji (`id` to wersja, `date` dzień publikacji). Treść wpisu:

- Twoja notatka z pola **Co nowego dla graczy**, jeśli ją wpiszesz. Każda linia staje się osobnym punktem.
- Lista zmian ułożona przez launcher z różnic względem repozytorium: Minecraft i loader, nowe i usunięte mody, nowe mody opcjonalne (z nazwami grup i informacją, czy są do włączenia, czy do wyłączenia w zakładce **Paczka**), zaktualizowane mody, questy, skrypty KubeJS i liczba zmienionych plików konfiguracji. Nazwy modów launcher bierze z Modrinth, a dla modów z `overrides/mods` z pliku moda. Gdy Modrinth nie odpowiada, mod nazywa się jak jego plik.

Podgląd listy i podpowiedziany tytuł widać w planie publikacji. Na ekranie głównym gracz widzi tytuł i pierwsze trzy punkty, a w zakładce **Nowości** cały wpis. Plik trzyma 30 ostatnich wpisów; starsze zostają w historii repozytorium. Ponowiona publikacja tej samej wersji zastępuje jej wpis, a uszkodzony `changelog.json` na GitHubie zostaje zastąpiony nową listą. Plik nie trafia do folderu `developer/`: launcher czyta go i zapisuje tylko w repozytorium.

Workflow repozytorium dołącza `changelog.json` do wydania obok `manifest.json` i wstawia wpis wersji na początek opisu wydania. Literówkę we wpisie poprawisz, edytując `changelog.json` na GitHubie: workflow podmieni plik w ostatnim wydaniu bez nowej wersji. Jak launcher gracza czyta changelog: [community.md](community.md#changelog-paczki).

## Własne receptury i itemy (KubeJS)

Własne itemy, bloki, receptury, tagi i teksty robi się w [KubeJS](https://kubejs.com/wiki), który asystent doda do paczki jak każdy mod (`add_mod kubejs`). Skrypty leżą w `overrides/kubejs/`:

- `startup_scripts/`: rejestracja itemów i bloków (`StartupEvents.registry('item', ...)`). Działa przy starcie gry, zmiany wymagają restartu.
- `server_scripts/`: receptury (`ServerEvents.recipes`), tagi, loot. Ładują się przy otwarciu świata i po `/reload`.
- `client_scripts/`: tooltipy, ukrywanie w JEI. Przeładowanie: F3+T.
- `assets/kubejs/`: tekstury (`textures/item/<id>.png`) i tłumaczenia (`lang/en_us.json`, `lang/pl_pl.json`). `data/` działa jak datapack.

Asystent sprawdza prawdziwe id przez `find_items`, istniejące receptury przez `find_recipes` i tagi przez `get_tags` (indeks czyta mody zainstalowane w grze testowej, `overrides/mods`, Minecrafta i NeoForge; nie widzi treści tworzonej w kodzie modów ani w zagnieżdżonych JAR-ach). Tekstury rysuje przez `draw_texture`: podaje paletę i siatkę znaków, a launcher zapisuje PNG i pokazuje mu powiększony podgląd. Błędy skryptów czyta w `read_game_log` (`kubejs_startup`, `kubejs_server`, `kubejs_client`).

Ograniczenia testu: gra testowa po `launch_game` zatrzymuje się w menu głównym, więc sprawdza tylko rejestrację itemów. Receptury i `server_scripts` uruchamiają się dopiero po wejściu do świata. Wejdź do świata testowego i daj znać asystentowi, żeby przeczytał log serwera.

**Serwer.** Launcher instaluje paczkę tylko u graczy. Nowe itemy (`startup_scripts`) muszą być identyczne na serwerze i u graczy, a receptury (`server_scripts`, `data`) działają tylko wtedy, gdy ma je serwer. Wgraj na serwer KubeJS (z zależnościami) i te same pliki `kubejs/`, inaczej gracze nie połączą się z serwerem albo receptury nie zadziałają. Najprościej przez [paczkę serwera](#paczka-serwera). Plan publikacji przypomina o tym, gdy zmieniasz te skrypty.

Item zarejestrowany jako `event.create('ruby')` ma id `kubejs:ruby` (można też podać pełne id, np. `mojapaczka:ruby`) i klucz tłumaczenia `item.kubejs.ruby`. Nazwy z plików `lang` mają pierwszeństwo przed `displayName(...)` w skrypcie.

**Skrypty KubeJS to kod.** Wykonują się w grze testowej na Twoim komputerze (na koncie wybranym w launcherze), a po publikacji u każdego gracza. Asystent je pisze, a do tego czyta cudze paczki wzorcowe, więc przeglądaj skrypty, zanim uruchomisz grę testową i zanim opublikujesz paczkę. Plan publikacji wymienia je osobno. Dopisz do `overwrite.txt` linię `kubejs/**`, żeby gracze zawsze mieli wersję z paczki: plan ostrzega, gdy jej brakuje.

### Całe mody

Asystent nie kompiluje modów w Javie przez launcher. Budowanie (Gradle) wykonuje dowolny kod z plików projektu, zanim cokolwiek powstanie, i launcher tego nie robi. (Skrypty KubeJS uruchamia za to gra testowa, patrz wyżej.) Własny mod zrób w osobnym projekcie, np. z Claude Code w folderze moda (pod Minecrafta 1.21.1 i wersję NeoForge z paczki), a gotowy `.jar` wrzuć do `overrides/mods`. Na swój mod licencję masz.

## Paczka serwera

**Ustawienia → Publikacja paczki → Paczka serwera** robi z paczki klienckiej archiwum `.zip` dla serwera multiplayer (tylko w trybie twórcy).

- **Sprawdź** pokazuje, które mody trafią na serwer, które zostaną pominięte i dlaczego, oraz co warto sprawdzić. Mody z Modrinth dzielone są według pola `environment` wersji: na serwer nie trafiają `client_only` (potrzebne tylko graczom) i `singleplayer_only` (nie działają w multiplayerze). Gdy Modrinth nie podaje środowiska, decyduje starsze pole projektu (`server_side: unsupported` oznacza pominięcie), a mod trafia na listę do sprawdzenia. Mody z `overrides/mods` i pliki spoza Modrinth zawsze idą na serwer, z dopiskiem do sprawdzenia.
- Mody z grup opcjonalnych domyślnie zostają poza serwerem, bo gracze mogą je wyłączyć.
- Jeśli mod na serwerze wymaga moda, który został pominięty, launcher sprawdza w jego pliku `neoforge.mods.toml`, po której stronie ta zależność jest potrzebna. Zależność tylko po stronie klienta (`side = "CLIENT"`, częste przy bibliotekach graficznych) nie przeszkadza. Zależność potrzebną także na serwerze trzeba poprawić, zanim paczka powstanie. Do tego sprawdzenia oba mody muszą być zainstalowane w grze testowej (uruchom ją raz).
- Dane o środowisku wpisują autorzy modów, więc mogą się mylić. Poprawki zapisz w `developer/server-pack.txt` (składnia jak w `overwrite.txt`): `+mods/nazwa-*.jar` zawsze dodaje mod, `-mods/nazwa-*.jar` albo `-kubejs/client_scripts/**` zawsze pomija pliki, `#` zaczyna komentarz. Używaj wzorców, bo nazwy plików zmieniają się z wersją moda; reguła, która nie pasuje do żadnego pliku, zatrzymuje tworzenie paczki. Ten plik jest lokalny: nie jest pobierany ani publikowany na GitHubie.
- **Utwórz .zip** zapisuje `developer/exports/<nazwa>-serwer-<wersja>.zip` z modami, `config/`, `defaultconfigs/`, `kubejs/` i instrukcją `CZYTAJ-MNIE.txt`. Mody są brane z gry testowej, gdy ich suma się zgadza, a pozostałe pobierane z Modrinth lub GitHuba i sprawdzane.
- W archiwum nie ma instalatora NeoForge, `eula.txt`, `server.properties`, świata ani skryptów startowych. Instrukcja podaje dokładną wersję NeoForge, polecenie `java -jar neoforge-<wersja>-installer.jar --installServer` (Java 21) i przypomina, żeby przed wgraniem opróżnić folder `mods/` serwera. EULA akceptuje właściciel serwera.
- Gdy folder paczki ma zmiany, których gracze jeszcze nie dostali, launcher ostrzega: serwer i gracze muszą mieć tę samą wersję, więc najpierw opublikuj paczkę.

Asystent AI może sprawdzić plan narzędziem `get_server_pack_plan`, ale samo archiwum tworzysz przyciskiem.

## Paczki wzorcowe

W `developer/references/` możesz trzymać inne paczki, żeby asystent AI zobaczył, jak są zbudowane: rozpakowane foldery (instancje CurseForge, Prism, eksporty), eksporty CurseForge `.zip` albo paczki Modrinth `.mrpack`. Archiwa są czytane bez rozpakowywania.

Asystent widzi format, wersję Minecrafta, loader, listę modów oraz pliki z `mods`, `config`, `defaultconfigs`, `kubejs` i `scripts` (także w `overrides/`). Światy, logi, `options.txt` i inne pliki gracza są niedostępne, a dowiązania (np. `mklink /J`) są pomijane, więc skopiuj paczkę do `references/`. Nic z tego folderu nie trafia do paczki ani do repozytorium. Narzędzia: [mcp.md](mcp.md#narzędzia).
