---
npm/@mpgd/adapter-capacitor: minor (Added)
---

The AdMob rewarded provider can be told who the next ad is for. `audience` returns `'child'`, `'under-age-of-consent'` or `'general'` from the game's own stored answer, and the provider tags the SDK's request configuration, the privacy message request and the ad request to match: a restricted audience gets non-personalized ads and no advertising ID, and `'general'` leaves personalization to the player's consent. The answer is read again before every ad, and after a change rewarded ads are `action-required` until `requestConsent()` runs for the new audience. `maxAdContentRating` excludes ads above a rating, and a child audience is always held to General. `privacyOptionsRequired()` tells game settings when to show the entry that calls `showPrivacyOptions()`. A provider created without `audience` sends no tag, as before.
