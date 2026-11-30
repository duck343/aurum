# Aurum im Microsoft Store

## Deine Schritte

1. Entwicklerkonto anlegen: https://partner.microsoft.com → als Entwickler für den Microsoft Store registrieren, Kontotyp **Einzelperson**. Microsoft prüft dabei deinen Ausweis.
2. Im Partner Center: **Apps und Spiele → Neues Produkt → MSIX- oder PWA-App** → Namen **Aurum** reservieren. Ist der Name vergeben: **Aurum Browser**.
3. Unter **Produktverwaltung → Produktidentität** diese drei Werte kopieren und mir schicken:
   - `Package/Identity/Name`
   - `Package/Identity/Publisher`
   - `Package/Properties/PublisherDisplayName`
4. Ich baue damit das endgültige Paket `release/Aurum-Store-0.1.0.appx`. Du lädst es unter **Pakete** hoch und füllst den Eintrag mit den Texten unten aus.
5. Einreichen. Die Prüfung dauert meist ein bis drei Tage.

## Eintrag

| Feld | Wert |
|---|---|
| Kategorie | Produktivität |
| Preis | Kostenlos |
| Märkte | Alle |
| Geräte | Windows-Desktop (Paket ist nur ARM64) |
| Datenschutzrichtlinie | https://duck343.github.io/aurum/datenschutz.html |
| Website | https://duck343.github.io/aurum/ |
| Support | https://github.com/duck343/aurum/issues |
| Copyright | © 2026 Aurum |
| Bildschirmfotos | `store/screenshots/de-*.png` (Deutsch), `store/screenshots/en-*.png` (Englisch), je 2880 × 1797 |
| Altersfreigabe | Fragebogen: Die App erlaubt uneingeschränkten Internetzugang (Ja), keine eigenen Gewalt-, Glücksspiel- oder Kaufinhalte. |

### Begründung für eingeschränkte Funktion (runFullTrust)

Deutsch: Aurum ist ein Desktop-Browser auf Basis von Chromium (Electron). runFullTrust ist nötig, damit Aurum als normales Windows-Programm mit eigener Chromium-Sandbox, eigenen Prozessen und Hardwarebeschleunigung läuft.

English: Aurum is a desktop web browser built on Chromium (Electron). runFullTrust is required so it can run as a regular Win32 application with its own Chromium sandbox, multi-process model and hardware acceleration.

## Texte Deutsch

**Kurzbeschreibung**
Der Browser ohne Ballast. Werbung und Tracker sind von Haus aus geblockt.

**Beschreibung**
Aurum ist ein schneller Browser für Windows, der dir das Web ohne Ballast zeigt.

Werbung, Tracker, Cookie-Banner und Tracking-Umwege werden von Haus aus geblockt, auch auf YouTube. Die Filter laufen schnell in nativem Code und nutzen bewährte, offene Filterlisten. Erweiterungen aus dem Chrome Web Store laufen direkt in Aurum, und deine Passwörter bleiben verschlüsselt auf deinem Gerät.

Vertikale Tabs an der Seite, Tab-Gruppen, zwei Seiten nebeneinander und schlafende Tabs, die keinen Arbeitsspeicher belegen, halten auch viele offene Seiten übersichtlich. Mit Strg+K erreichst du Befehle und Tabs per Tastatur, rechnest und rechnest Einheiten um.

Aurum sammelt keine Daten über dich: kein Konto, keine Telemetrie, keine Werbung.

**Funktionen**
- Werbe- und Trackerschutz eingebaut, auch auf YouTube
- Cookie-Banner verschwinden automatisch
- Chrome-Erweiterungen aus dem Web Store
- Passwörter speichern und ausfüllen, verschlüsselt mit Windows
- Vertikale Tabs, Gruppen und geteilte Ansicht
- Schlafende Tabs sparen Arbeitsspeicher
- Befehlsleiste mit Rechner und Einheiten (Strg+K)
- Lesemodus und Übersetzen
- Verlauf und Downloads in einer Seitenleiste
- Hell und dunkel, Deutsch und Englisch

**Suchbegriffe** (höchstens 7)
Browser, Werbeblocker, Datenschutz, Tracker, Cookie-Banner, Tabs, Erweiterungen

**Neuigkeiten in dieser Version**
Erste Version im Microsoft Store.

## Texte Englisch

**Short description**
The browser without the clutter. Ads and trackers are blocked out of the box.

**Description**
Aurum is a fast browser for Windows that shows you the web without the clutter.

Ads, trackers, cookie banners and tracking redirects are blocked out of the box, including on YouTube. Filtering runs fast in native code and uses proven, open filter lists. Extensions from the Chrome Web Store run directly in Aurum, and your passwords stay encrypted on your device.

Vertical tabs, tab groups, two pages side by side and sleeping tabs that free up memory keep even many open pages tidy. Press Ctrl+K to reach commands and tabs from the keyboard, do quick math and convert units.

Aurum does not collect data about you: no account, no telemetry, no ads.

**Features**
- Built-in ad and tracker blocking, including YouTube
- Cookie banners disappear automatically
- Chrome extensions from the Web Store
- Save and fill passwords, encrypted with Windows
- Vertical tabs, groups and split view
- Sleeping tabs save memory
- Command bar with calculator and units (Ctrl+K)
- Reader mode and translation
- History and downloads in a side panel
- Light and dark, German and English

**Search terms** (up to 7)
browser, ad blocker, privacy, tracker, cookie banner, tabs, extensions

**What's new in this version**
First release in the Microsoft Store.
