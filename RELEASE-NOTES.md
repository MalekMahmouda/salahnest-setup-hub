# SalahNest Setup Hub 2.0.1

- Shows the two app cards while Windows checks which apps are installed. Registry queries and executable version checks no longer block the main window while waiting on Windows.
- Reads the version from the installed executable if the matching registry entry does not provide one. The Hub never uses a GitHub release number as an installed version.
- If an installed version cannot be confirmed, the Hub no longer says everything is up to date or offers a reinstall that could downgrade the app.
