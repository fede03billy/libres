# LiBReS — Linear Backlog Refinement Swipe

Swipe through your Linear backlog, one card at a time.
Swipe right to add a label, swipe left to remove it. Every choice is
written to Linear at once.

It is three static files. There is no server, no build step and nothing to
install: Linear's API accepts calls straight from the browser.

## Use it

1. Open **https://fede03billy.github.io/libres/**, or open `index.html` from a copy of this repo.
2. Create a personal API key in Linear → Settings → Account → Security & access.
   It needs read and write access to the teams you refine.
3. Paste the key, pick what to refine, and type the label to set.

**Which issues.** Give one or more team keys (`ENG` for `ENG-123`) and a
status, then tick the priorities to include. For each priority you can set a
maximum age. For example, a weekly refinement of the backlog:

| Priority | Created in the last … days |
|---|---|
| ☑ Urgent | any age |
| ☑ High | any age |
| ☑ Medium | 30 |
| ☐ Low | |

With the last box ticked, the deck ends with the other issues in that status
that already have the label, so you can keep or drop them.

**Linear views (optional).** For anything this filter cannot express, such as
projects, assignees or other labels, save a view in Linear and paste its URL.
Its issues are added after the filter.

Cards follow that order, then priority, then newest first. An issue that
matches twice shows up once.

| Key | Action |
|---|---|
| `→` | add the label |
| `←` | remove the label |
| `Z` | undo the last choice and put the label back as it was |
| `O` | open the issue in Linear |

At the end, a summary lists both columns. You can still move an issue from one
column to the other there.

## Good to know

- Your choice sets the final state. Swiping right on an issue that already has
  the label leaves it there, and swiping left on one without it does nothing.
- The label must already exist in each team of the issues: a team label, or a
  workspace label. LiBReS tells you which team is missing it before you start.
- Progress is kept for the day, so you can reload and continue. The next day you
  start fresh.
- Settings and the key are kept in the browser's `localStorage`. The page can
  only talk to `api.linear.app`, but every page on the same origin can read that
  storage. When you open the file locally, that means any local HTML file. Host
  it on an origin you trust, and use **Forget key** on shared computers.

## Check

    node check.js

It covers view URL parsing, card order, label choice and the escaping of issue
descriptions.

## License

MIT
