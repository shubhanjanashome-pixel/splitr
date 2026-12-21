# Splitr

A simple, free expense-splitting web app built to learn web development from scratch.

## How to Run (Version 1)

Double-click `index.html` to open it in any web browser. No installs or server needed!

## Project Files

- `index.html` — Page structure (forms, lists, and summary sections)
- `style.css` — Visual layout and styling
- `app.js` — App logic, split calculations (in integer paise), and `localStorage` saving
- `.gitignore` — Keeps temporary OS/editor/Java `.class` files out of Git

## Version 1 Features

- Add and remove members (prevents removing members used in existing expenses)
- Log expenses in INR (`₹`) with equal splits across selected members
- View simplified **Who Owes Whom** settlements
- View and delete expense history
- Automatic local saving in browser `localStorage` + Reset All Data button

## Current Defaults

- **Currency:** INR (`₹`) — structured so multiple currencies can be added later
- **Splitting:** Equal split across selected members (all checked by default)
