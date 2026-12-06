# SalahNest Setup Hub

A small Windows app that installs and updates [SalahNest](https://github.com/MalekMahmouda/salahnest) and [Dhikr Capsule](https://github.com/MalekMahmouda/dhikr-capsule).

- Reads the newest published Windows installer from each repository's GitHub releases.
- Verifies the SHA-256 of every download before opening it.
- Shows installed and latest versions on each card, with Install, Update or Open.
- Light, dark and system themes, compact density, English and Arabic.

Run tests: `npm install` then `npm test`. Build the installer: `npm run package:installer`. Releases are published by the **Setup Hub release** workflow.

The icons and the prebuilt `installer-launch-helper.exe` (built from `main/installer-launch-helper.c`) are stored as a base64 tar archive in `binary-assets/`. The release workflow unpacks it before building. To unpack locally: `cat binary-assets/part-*.b64 | base64 -d | tar xz`.
