# House projects

A kanban board for jobs around the house: what's an idea, what's ready to start, what's under way, what's stuck and why.

![The board](docs/screenshots/board.jpg)

- **Cards** belong to a room and carry an effort score (1, 2, 3, 5, 8 or 13). Sort by your own order, room or effort, filter by room, or search.
- **Blocked** cards show what they are waiting on.
- **Names** are set per device, under Settings at the top right. They appear on comments, reactions and moves.
- **Live updates:** changes appear on every open device straight away.
- Works on a phone (hold a card to drag it), in dark mode, and from the keyboard.

Each card has a to-do list, with its progress shown on the board, and opens into four parts.

![A card with its to-do list](docs/screenshots/card.jpg)

### Thread

The running conversation: notes, photos, links, and a line each time the card moves. Link previews are snapshots: the title, description, price and picture are saved when you post, so they survive the shop changing the price or deleting the page. Posts take the same reactions and one-line comments as mood board pictures.

![A thread with a captured link](docs/screenshots/thread.jpg)

### Mood board

Upload photos, or paste a link to a pin or any web page to copy its picture. Paste a public Pinterest board to see its latest pins (about 25) and choose which to keep.

Sort a thread by oldest, newest or reaction, and edit what you wrote.

React to pictures with a heart, a star or a thought bubble, comment on them, then filter or sort by reaction.

![A mood board](docs/screenshots/mood-board.jpg)

### Measurements

Type in the size of the room and what goes in it, then drag things around in 3D. Pick something to see its gap to each wall. Everything is in centimetres.

Blocks can be drawers, bookshelves, cushions, doors, windows, a ring lamp, a bicycle, pegboards, rolled mats or a wall sofa bed that switches between hanging, sofa and bed, finished in timber, fabric or tile drawn at real size. Any view can be saved as a mock-up.

Every change can be undone and redone until the page is reloaded, including changes made on another device. Lock positions to stop things being moved by accident, and turn the labels off for a clear view.

Save a design as a named version at any point, then carry on, or open an earlier version and take it somewhere else. Saved versions never change, and each remembers which one it came from. Opening one first saves any work that has no version yet.

![A kitchen laid out in 3D](docs/screenshots/measurements.jpg)

Each room can have a layout of its own, under **Edit rooms**: its size, finishes and whatever is always there. Every project in the room starts from it, and follows it until someone changes something in that project. From then on the project keeps its own copy, which can become the room's layout or be dropped to go back to it.

![The layout of a room](docs/screenshots/room-layout.jpg)

### Mock-ups

Pictures of the whole room as it could be, generated with something like Midjourney, sketched, or saved from the 3D view. They take the same reactions and comments. The newest one becomes the card's cover. Pictures posted in the thread stay in the thread.

![Mock-ups](docs/screenshots/mockups.jpg)

| | |
|---|---|
| ![Dragging a card](docs/screenshots/dragging.jpg) | ![Dark theme](docs/screenshots/dark.jpg) |

<p><img src="docs/screenshots/phone.jpg" width="300" alt="The board on a phone"> <img src="docs/screenshots/phone-mood.jpg" width="300" alt="A mood board on a phone"></p>

The photos are public domain. [Credits](docs/demo/CREDITS.md).

Keys: `N` new project, `/` search, `Enter` open a card, `Alt` + arrows move it, `Esc` close or cancel a drag.

## How it works

One Cloudflare Worker serves the page and the API. R2 is the only storage:

```
db/board.json            rooms, their layouts, and cards
db/threads/<card>.json   one thread per card
db/plans/<card>.json     mock-ups, mood board, measurements, their versions and to-dos
media/<card>/<file>      mock-ups and captured preview pictures
```

After each change, a Durable Object tells every open page which card it was, over a WebSocket, and the pages fetch the new version. It stores nothing and sleeps when idle. A page that loses its connection keeps trying, waiting longer each time up to 30 seconds, and checks every few seconds by itself until it is back. When it reconnects, it catches up. Pages also look for a new version of the app every five minutes, and load it once there is nothing open to interrupt.

Writes only succeed if the file has not changed since it was read, and retry otherwise, so two people editing at once don't overwrite each other.

### Who can open it

The Worker checks the visitor's IP address before anything else, including before serving the page. Anything not on the list gets a 403, and an empty list lets nobody in. Writes must also come from the board's own page, so another website open in a browser at home can't change it.

There are no accounts. Anyone on your home network can read and edit everything, and the name on a comment or reaction is whatever that device is set to.

## Deploy

You need Node 22+, Terraform 1.5+ and a Cloudflare account.

1. In the Cloudflare dashboard, open **R2** once and complete the subscription step. The free allowance applies, but Cloudflare bills for use beyond it.
2. Open **Workers & Pages** once, so your account gets a `workers.dev` subdomain.
3. Create an API token with **Workers Scripts: Edit** and **Workers R2 Storage: Edit** for your account.
4. Then:

```sh
npm ci
cp terraform/example.tfvars terraform/terraform.tfvars   # add your account ID
export CLOUDFLARE_API_TOKEN=...
npm run deploy
```

`npm run deploy` builds, looks up your current public IP, and runs `terraform apply`, which asks before changing anything. **If your home IP changes, run it again.** It replaces the old address. Permanent extras go in `extra_ips`.

### Deploys from GitHub

Every push to `main` that passes the checks is deployed by GitHub Actions, using `wrangler.production.jsonc`. It updates the code only. The bucket and the IP list stay under Terraform on your machine, and the deploy leaves the live IP list as it finds it. Afterwards it confirms that the board refuses GitHub's own address.

It needs a `production` environment, limited to `main`, holding three secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and `BOARD_URL`. Use a separate token for this, with only **Workers Scripts: Edit**. It cannot have an IP restriction, because GitHub's addresses change.

`npm run deploy` also uploads your local code, so it stops if your checkout differs from `origin/main`.

Terraform state stays on your machine, in `terraform/`. It and your `.tfvars` files are gitignored because they contain your IP and account ID. Back up the state file. The bucket is protected from `terraform destroy`.

### Free plan limits

Workers allows 100,000 requests a day. Durable Objects allow another 100,000. A connected tab checks for missed changes once a minute, which is about 1,400 requests a day if left in view, or three times that with a card open. R2 includes 10 GB of storage, and pictures are shrunk before upload.

## Develop

```sh
npm run dev         # http://localhost:8787, with local storage
npm test            # Worker tests, in the Workers runtime
npm run test:e2e    # browser tests
npm run screenshots # retakes the pictures in this README
npm run check       # all of it, plus types
```
