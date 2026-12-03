# Quick capture bookmarklet (#1061)

Drag this to your bookmarks bar, then click it on any page to open the studio
with the selection pre-filled. Content is treated as untrusted and never saved
until you confirm in the capture screen.

Replace `http://localhost:3000` with the studio URL you actually use (a local
dev server or your deployment). The bookmarklet must name the studio origin
explicitly: a relative URL would navigate the page you are sharing from
instead of opening the studio.

```js
javascript:(function(){const s='http://localhost:3000';const q=new URLSearchParams({share:'1',title:document.title,text:(window.getSelection()||'').toString(),url:location.href});location.href=s+'/?'+q.toString()+'#/editor'})()
```

The studio opens `/?share=1&title=…&text=…&url=…` and shows the capture screen
over the app. Save writes an Inbox note tagged `inbox`; Discard or Escape
closes it and clears the query string without writing anything.

Platform support:

- Android Chrome: `share_target` receives text/title/url once the PWA is installed.
- Desktop Chromium: share via OS share sheet works when installed.
- iOS Safari: `share_target` is not supported; use the bookmarklet instead.
- Offline: works once the PWA is installed (queued until the app opens).
