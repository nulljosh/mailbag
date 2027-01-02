<img src="icon.svg" width="80" height="80" alt="Mailbag icon">

![version](https://img.shields.io/badge/version-v1.0.0-blue) ![license](https://img.shields.io/badge/license-Apache%202.0-green)

Inbox zero in one button.

Connect Gmail, iCloud, Yahoo or most other mail, press Clear inbox. Machine mail goes into seven folders: Receipts, Travel, Dev, Newsletters, Social, Promotions and Junk. Mail from people goes to your archive. Nothing is deleted.

<img src="screenshots/iphone/01-inbox.png" width="200"> <img src="screenshots/ipad/01-inbox.png" width="280"> <img src="screenshots/mac/01-inbox.png" width="360">

## Get it

[Download for Mac](https://apps.apple.com/app/id6811141466?mt=12), free on the App Store. It is on [iPhone and iPad](https://apps.apple.com/app/id6811141466) too. Or open [mailbag.jaybulb.com/app](https://mailbag.jaybulb.com/app) and do it in the browser.

## Features

Plain rules sort first. A small model on Cloudflare then reads the sender, subject and a short preview of machine mail the rules could not place. Mail with no sign of a machine is treated as a person: it is never filed and never shown to the model. Debt, legal and government mail is never filed either, and nor are contact-form leads.

File everything is the gentler button. It files machine mail and leaves people where they are. Trash is its own button, one message at a time. Unsubscribe sends the sender's own one-click request. Nothing moves until you press a button. On the web you can tick a box to have machine mail filed each time you open the page. It is off by default. You can also choose Always keep sender, and Clear inbox leaves that address in your inbox. Or choose a folder for a sender, and their mail goes there when you file or clear, even if they are a person. Two more folders, Customers and Suppliers, are there for these choices. Mail that needs you still stays. The choices are saved only in that browser or on that device. The iPhone and Mac apps get them in the next version.

In Gmail the folders are labels under one called Mailbag. In iCloud they are real folders.

Mail that may need you has a link that opens your own mail, so you can deal with it and then archive it. If the sender takes replies, Write a reply starts one in your mail app. You finish it and send it yourself. The iPhone and Mac apps get that button in the next version. On the web, Gmail labels and iCloud folders you already had, such as Invoices or Trips, can be merged into the matching folder. Each one has its own button, and everything in it moves, including mail from people.

## API and MCP

Sign in on the web and make a key. It opens the same inbox to your own scripts and to AI tools, which can list, file, archive and trash. They cannot send mail.

```bash
claude mcp add --transport http mailbag https://mailbag.jaybulb.com/mcp --header "Authorization: Bearer mb_..."
```

The API is in [openapi.json](landing/openapi.json).

## Claude Code

`/mail` handles dev-tool alerts: App Store Connect and GitHub Actions emails matched to the right project, then fixed or filed. `/mail` is a dry run, `/mail apply` is the real pass. Details in [SKILL.md](SKILL.md).

<img src="docs/architecture.svg" width="600">
