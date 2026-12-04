# Antigravity Progress Bar v0.9.24

- **Click-to-toggle average / latest cache hit rate (upstream #33).** Click the Token usage card cache hit pill (`Avg xx%` / `Latest xx%`, `均 xx%` / `最新 xx%`) to switch between session average and latest-request cache hit rate. The preference (`cacheRateMode`) persists via `PreferencesStore` and stays synchronized between the inline strip and side panel, while multi-subagent tasks keep their aggregate rate.
- **Context occupancy trend upgrades (upstream #33).** Overlays per-request cache hit curves, `USER_INPUT` turn nodes, legend, and an independent hover readout. Routine snapshots stay bounded at 64 points / 64 KiB, while long sessions fetch `fullContextTrend` (up to 2,048 points, 4-session LRU) on demand with `Last 64` / `All`, anchor wheel zoom, and drag/trackpad pan.
- **Lazy-mounted Context Inspector & inline segmented bar fix (upstream #33, #34, #36).** The Context Inspector `<dialog>` mounts on `open()` and destroys its DOM, observers, and global listeners on `close()` while preserving 3D Nailoong modal pause/resume. Adds Shadow DOM `[hidden]{display:none!important}` so the segmented context progress bar renders reliably, and retains the last completed API prompt usage when a trailing failed/aborted request only carries a host estimate.
- **Long conversations & hourly index.** Keeps the removed 8 MiB foreground limit, in-place SQLite hourly index upgrades, IDE 2.9+ / Windows `.lnk` fixes, draggable 3D Nailoong companion with composer-button avoidance, CNY/USD cost analytics, 24-hour activity, Windows completion alerts, and Remote-SSH support.

## Install or Update

- **Antigravity Custom Plugin Marketplace:** Add `https://raw.githubusercontent.com/yanhyhuan/Antigravity-Progress-Bar/main/marketplace.json` in **Antigravity → Customizations → Plugins**.
- **One-Line PowerShell Install (Windows):**
  ```powershell
  irm https://raw.githubusercontent.com/yanhyhuan/Antigravity-Progress-Bar/main/install.ps1 | iex
  ```
- **In-App Update:** Open **Context details → `⋯` → Check for updates** inside Antigravity to update directly from `yanhyhuan/Antigravity-Progress-Bar`.
- **Standalone IDE (VSIX):** Download `antigrative-dashboard-ide-0.9.24.vsix` and select **Install from VSIX…**, then fully quit and reopen the IDE.
- **Antigravity CLI (`agy`):** Extract `antigrative-dashboard-0.9.24.zip` and run `python manage.py install-cli` (`python3` on Linux/macOS; add `--no-hook` to skip `#usage`).
