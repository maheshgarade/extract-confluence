# Privacy policy — Page Export for Confluence and Jira

*Last updated: 16 December 2026*

Page Export for Confluence and Jira is a browser extension that saves a Confluence page or
Jira issue, and the pages and issues linked from it, to a file on your computer.

## What the extension accesses

- **The tab you click it on, when you click it.** When you click the extension
  icon, it checks whether the current tab is a Confluence page or a Jira issue. When you click
  **Export**, it reads that page or issue and the linked items your settings allow,
  through the site's own REST API, using the login session you
  already have in the browser.
- **Connected sites, if you add any.** Other Confluence or Jira sites you list
  in the settings and allow in Chrome's permission prompt. During an export, the
  extension reads pages and issues linked from the exported item on those sites,
  with your browser login there. It only reads; it never changes anything.
- **Your settings.** Your choices (link depth, limits, which content to include)
  and the addresses of your connected sites are stored with the browser's
  extension storage, which your browser may sync across your own devices.

## What the extension does with it

- It builds the export file inside your browser and saves it to your Downloads
  folder.
- It sends no data to the developer or to anyone else. It has no server, no
  analytics, no tracking, no advertising, and makes no network requests other
  than to the Confluence or Jira site you are exporting from and the connected
  sites you allowed.
- It does not read, store or send your password, cookies or tokens. Requests go
  through your browser like any other page request. Settings files never contain
  credentials; any found in an imported file are ignored.
- It does not read other tabs, and it reads other sites only when they are
  connected, allowed by you, and linked from what you export.

## Your data

The exported file is yours and stays on your computer until you choose to
share it. Its content is whatever your account could already see;
follow your organization's rules before sharing it.

To withdraw access to a connected site, remove it in the settings (this also
removes Chrome's permission) or in Chrome's extension details. To remove all
stored settings, uninstall the extension.

## Contact

Questions about this policy: open an issue in the project repository, or
contact the publisher through the Chrome Web Store listing.
