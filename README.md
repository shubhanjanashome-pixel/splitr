# Splitr

A simple, free expense-splitting web app built to learn web development from scratch.

## How to Run

### Option A: With the Java Backend (recommended — saves to `data.json`)
From the `splitr` folder, run:
```cmd
javac Server.java
java Server
```
Then open **http://localhost:8080** in your browser. Press `Ctrl + C` in the terminal to stop the server.

### Option B: Frontend Only (no server)
Double-click `index.html` to open it directly in any web browser (falls back to browser `localStorage`).

## Project Files

- `Server.java` — Tiny zero-dependency Java HTTP server (`GET /api/data` and `PUT /api/data`)
- `index.html` — Page structure (forms, lists, and summary sections)
- `style.css` — Visual layout and styling
- `app.js` — App logic, split calculations (in integer paise), and backend API calls
- `.gitignore` — Keeps temporary OS/editor/Java `.class` files and `data.json` out of Git

## Version 1 Features

- Add and remove members (prevents removing members used in existing expenses)
- Log expenses in INR (`₹`) with equal splits across selected members
- View simplified **Who Owes Whom** settlements
- View and delete expense history
- Automatic local saving in browser `localStorage` + Reset All Data button

## Current Defaults

- **Currency:** INR (`₹`) — structured so multiple currencies can be added later
- **Splitting:** Equal split across selected members (all checked by default)
