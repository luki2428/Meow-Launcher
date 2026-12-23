# Treści GitHub i status serwera

Launcher pobiera `config.json`, `news.json` i `changelog.json` z katalogu `launcher-config` w gałęzi `main` repozytorium `luki2428/Meow-Launcher`. Opublikuj te pliki razem ze zmianami. Do czasu ich publikacji UI pokazuje komunikat o niedostępności treści.

Inne repozytorium lub gałąź: ustaw `MAIN_VITE_COMMUNITY_URL` przed budowaniem, np. `https://raw.githubusercontent.com/OWNER/REPO/main/launcher-config`. Podczas lokalnego uruchamiania można użyć `LAUNCHER_COMMUNITY_URL`. Źródło musi być publicznym adresem HTTPS na `raw.githubusercontent.com`; nie wymaga tokenu.

## Serwer

W `launcher-config/config.json` zamień `null` na adres:

```json
{
  "server": {
    "host": "play.example.com",
    "port": 25565
  }
}
```

`host` to IP (IPv4 lub IPv6 bez nawiasów) albo nazwa DNS, bez protokołu i portu. Port jest opcjonalny, domyślnie 25565. Dla domen korzystających z SRV podaj rzeczywisty host i port docelowy. Obsługiwany jest Minecraft Java Server List Ping przez TCP, bez zewnętrznego API. Serwer musi mieć włączone `enable-status`. Status, ping, liczba graczy i lista nicków (jeśli serwer ją udostępnia) odświeżają się co 30 sekund. Brak adresu oznacza status nieznany, błąd połączenia - offline: ekran główny pokazuje wtedy, zamiast listy graczy, że serwer jest wyłączony. GRAJ nadal działa. Adres służy tylko do statusu: gra zawsze startuje w menu głównym, a na serwer gracz wchodzi przyciskiem w menu paczki. Gdy hosting zmieni port, popraw go tutaj, inaczej launcher pokaże serwer jako offline.

## Discord

```json
{
  "discord": "6EAy2VM7Jk"
}
```

Kod zaproszenia (albo cały link `https://discord.gg/...`) dodaje na dole paska bocznego przycisk **Discord**, który otwiera zaproszenie w przeglądarce. Launcher sam składa adres `https://discord.gg/<kod>`, więc zdalna konfiguracja nie może podsunąć innej strony. Brak pola, `null` albo nieprawidłowy kod ukrywa przycisk i nie psuje reszty konfiguracji. Ustaw zaproszenie bez limitu czasu i użyć, inaczej przestanie działać.

## Edycja

Nagłówek ekranu głównego i możliwość gry ustawiasz w `edition` (wszystkie pola opcjonalne):

```json
{
  "edition": {
    "title": "Meow SMP",
    "name": "Sezon 3 · serwer modowany",
    "status": "active",
    "playEnabled": true,
    "message": "Create, magia i automatyka w nocnym klimacie."
  }
}
```

`status`: `active` · `maintenance` · `coming-soon` · `ended`. `playEnabled: false` blokuje przycisk GRAJ, a dok pokazuje `message` (np. przerwa techniczna). Bez `message` pod tytułem pojawia się losowy krótki tekst, inny przy każdym uruchomieniu launchera.

## Paczka

```json
{
  "modpack": {
    "manifestUrl": "https://github.com/OWNER/REPO/releases/latest/download/manifest.json"
  }
}
```

Manifest i wszystkie jego pliki muszą być pod HTTPS na `github.com`, `objects.githubusercontent.com`, `release-assets.githubusercontent.com`, `raw.githubusercontent.com` albo `cdn.modrinth.com`. Ta lista jest wbudowana w launcher - zdalny `config.json` nie może jej rozszerzyć, więc przejęcie repozytorium z konfiguracją nie pozwala podsunąć plików z obcego serwera. `null` oznacza brak paczki (sam Minecraft z `instance.json`). Format manifestu: [modpack.md](modpack.md).

## Aktualności i changelog

Każdy plik zawiera tablicę wpisów (maksymalnie 100), np.:

```json
[
  {
    "id": "edition-start",
    "date": "2026-09-30",
    "title": "Start edycji",
    "body": "Zapraszamy na serwer!\nDruga linia wiadomości."
  }
]
```

Używaj unikalnych `id`. W changelogu `id` w postaci wersji (np. `1.5.0`) wyświetla się jako znaczek wersji. Linie zaczynające się od `- ` stają się listą punktowaną. Wpisy są sortowane od najnowszych. Treść to zwykły tekst, bez wykonywania HTML. Pusta tablica oznacza brak wpisów. Konfiguracja i treści są odświeżane co 5 minut, z limitem czasu i walidacją. W razie błędu zachowywana jest ostatnia poprawna treść w pamięci bieżącej sesji; po ponownym uruchomieniu bez internetu listy będą puste. Status serwera nie blokuje uruchamiania gry.

### Changelog paczki

Nowości o paczce nie trzeba wpisywać tutaj ręcznie. Launcher przy każdej publikacji paczki dopisuje wpis jej wersji do `changelog.json` w repozytorium paczki ([opis](publikacja-paczki.md#changelog-dla-graczy)), a workflow wydaje go obok `manifest.json`. Launcher gracza pobiera `changelog.json` z tego samego miejsca co manifest (dla `.../releases/latest/download/manifest.json` jest to `.../releases/latest/download/changelog.json`), przez te same dozwolone hosty, przy każdym sprawdzeniu paczki.

Ekran główny i zakładka **Nowości** pokazują wpisy z obu źródeł: najpierw changelog paczki, potem `launcher-config/changelog.json` (przy tym samym `id` wygrywa paczka). Ten plik zostaje na ogłoszenia, które nie są nową wersją paczki. Wydania sprzed tej zmiany nie mają `changelog.json`; brak pliku nie wyświetla ostrzeżenia, a launcher pokazuje wtedy same wpisy z `launcher-config`. Gdy gracz ma do pobrania wersję, której dotyczy najnowszy wpis, karta na ekranie głównym nazywa się „Co nowego”.

## Anulowanie

Przycisk **Anuluj** obejmuje przygotowanie gry, modpack, Javę, Minecrafta i loader. Pobieranie jest przerywane, a uruchomienie gry zatrzymane. Krótkie operacje zatwierdzania plików oraz operacje biblioteki, których nie można przerwać, kończą się przed odblokowaniem kolejnej instalacji. Poprawne pobrane pliki Minecrafta pozostają do ponownego wykorzystania; instalator weryfikuje je przy kolejnej próbie. Anulowanie nie usuwa danych gracza i nie zatrzymuje już uruchomionej gry.
