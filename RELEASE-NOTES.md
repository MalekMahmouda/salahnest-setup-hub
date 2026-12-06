# SalahNest Setup Hub 2.0.0

A redesign of the hub that installs and updates SalahNest and Dhikr Capsule on Windows. Unsigned installer: Windows SmartScreen may warn, choose More info, then Run anyway.

## Fixed
- SalahNest now shows the real latest Windows release. The hub reads the installer version from the installer file name (release v1.13.0 carries SalahNest-Setup-1.8.0.exe) instead of assuming it equals the release tag.
- Releases that publish checksums in a SHA256SUMS file are accepted. Every download is still verified against its SHA-256 before it opens.
- The "Checking published releases" bar no longer gets stuck on a card.
- Each card shows the installed version and the latest version side by side, with Install, Update or Open as the main action.

## Changed
- One Dhikr Capsule entry (the Windows widget). The old review-build entry and its bundled installer are gone, so the hub download is much smaller.
- New design: light, dark or system theme, comfortable or compact density, English and Arabic (right to left), search, grid and list views, release notes, retry on errors.
- Shortcuts: Ctrl+K or / to search, F5 to check for updates, Ctrl+comma for settings.

## Not tested on a real Windows machine
Installer launch, registry detection of installed apps, tray and startup were not run on Windows before release. Release lookup, version comparison, checksum handling and the interface were tested.
