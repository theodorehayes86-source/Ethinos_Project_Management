---
name: Dual-theme UI rules (Light View & Black View)
description: Standing rule requiring every UI or content change to be built and verified for both Light View and Black View (Ethinos Sunrise Dark)
---

Every UI, layout, or content change in the project must be built for and checked in **both** Light View (`data-theme="light"`) and Black View (`data-theme="dark"`, Ethinos Sunrise Dark).

**Why:** The user explicitly requested a standing rule so future UI or content changes never regress Black View (e.g. light gradients, white divider lines, pastel rings, or low-contrast text bleeding through) or break Light View.

**How to apply:**
- Whenever adding or modifying any component, card, modal, table, pill, icon, or copy, ensure it works in Light View AND has proper `[data-theme="dark"]` styling in `index.css` (avoiding unguarded inline light `style={{ background }}` / `#ffffff`, light `bg-gradient-to-*` without dark override, white `divide-slate-*` lines, or pastel `ring-*-100` outlines).
- Keep login screens (`LoginView`, Client Portal `AuthCard`) locked to Light View, and ensure `forceLight` accounts for both `currentUserId` and `testModeUserId`.
- Use theme-appropriate Ethinos logos (standard in Light View; yellow wordmark / cropped yellow `e` / white wordmark in Black View).
- Always check both Light View and Black View before finishing any UI change.
