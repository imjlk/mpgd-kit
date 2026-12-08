---
npm/@mpgd/i18n: patch (Changed)
---

The bundled Paraglide output is regenerated with `@inlang/paraglide-js` 2.29.3 and `@inlang/plugin-message-format` 4.6.3 (from 2.25.1 and 4.4.0). Every message renders the same text in every locale. The runtime no longer throws when `localStorage` or `document.cookie` access is denied, for example in sandboxed iframes, ignores Accept-Language ranges with `q=0` or an invalid weight, and exports the new `cookieSameSite` and `cookieSecure` settings (both unset by default).
