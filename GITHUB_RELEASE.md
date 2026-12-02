# Antigravity Progress Bar v0.9.22

- **Long conversations.** Active trajectories can exceed the former 8 MiB projection limit. Large requests allow 60 seconds of socket inactivity and a 120-second default deadline. Background collection can resume as conversations grow, and an empty identity reply preserves the current account.
- **Context and layout.** Open the context inspector for token categories and occupancy history. Completed requests use API-reported prompt usage. Speed and Cache can be hidden separately, and the main composer can place the bar on its own row. Nailoong pauses for both the usage dashboard and context inspector.
- **Hourly index upgrade.** Older indexes rebuild in place from the original ledgers, including databases opened by a second process on Windows. The rebuilt tables include the hourly buckets used by both currency views.
- **IDE integration.** Standalone IDE 2.9+ bootstrap fragments and additional Windows shortcut layouts are supported.

- **Multi-account history.** Current account is the default for new preferences. Unowned imports appear in All local, where requests recorded under multiple accounts count once. Individual totals, hourly charts and quota windows exclude those ambiguous records. Switching accounts clears the previous account’s cached views.
- **Quota estimates (upstream #29).** Small changes between API readings no longer trigger a cycle reset. A second reading confirms a suspected top-up, and early post-reset estimates use a smoothed cost-to-token rate.
- **Weekly quota estimates (upstream #26).** The dashboard calculates full capacity from the active account’s quota window and gives priority to post-reset samples. Its overview tooltip and inline strip share the same token estimate. Cost and usage changes refresh the overview even when the displayed token estimate stays the same.
- **Standalone IDE on macOS (upstream #28).** Process discovery and launch checks recognize both executable names in `Antigravity IDE.app`, including installations under paths containing spaces. Helper processes and other Electron apps are excluded.
- This release includes the draggable 3D Nailoong companion and its composer-button avoidance, CNY/USD cost analytics, 24-hour activity, Windows completion sounds, and Remote-SSH support.

## Install or Update

- **Antigravity Custom Plugin Marketplace:** Add `https://raw.githubusercontent.com/yanhyhuan/Antigravity-Progress-Bar/main/marketplace.json` in **Antigravity → Customizations → Plugins**.
- **One-Line PowerShell Install (Windows):**
  ```powershell
  irm https://raw.githubusercontent.com/yanhyhuan/Antigravity-Progress-Bar/main/install.ps1 | iex
  ```
- **In-App Update:** Open **Context details → `⋯` → Check for updates** inside Antigravity to update directly from `yanhyhuan/Antigravity-Progress-Bar`.
- **Standalone IDE (VSIX):** Download `antigrative-dashboard-ide-0.9.22.vsix` and select **Install from VSIX…**, then fully quit and reopen the IDE.
- **Antigravity CLI (`agy`):** Extract `antigrative-dashboard-0.9.22.zip` and run `python manage.py install-cli` (`python3` on Linux/macOS; add `--no-hook` to skip `#usage`).
