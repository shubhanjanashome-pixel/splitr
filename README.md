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

## Version 2 Features

- **Zero-dependency Java Backend (`Server.java`)** with `GET /api/health`, `GET /api/data`, `PUT /api/data`, validation, 1 MB limit, and automatic `data.json.bak` backups
- **Flexible Splits:** Equally, Exact `₹`, Percentages (`%`), and Shares (`1x`, `2x`, ...) with exact integer paise math
- **Edit Expenses** in place (with Cancel Edit mode)
- **Mark as Paid (Settle Up)** with a clear confirmation popup, **Recent Payments** history, and **Undo**
- **Plain-English "See why" Breakdown** + toggle between **Fewest payments** and **Direct (no combining)**
- **One-Tap UPI Settlement Link** (supports GPay, PhonePe, Paytm, FamPay `@fam`, etc.) with confirmation step
- **Copy for WhatsApp** summary button
- **Sleek Dark Theme** with obsidian-aurora backdrop, mint-emerald accents, and tabular numbers

## Current Defaults

- **Currency:** INR (`₹`) — structured so multiple currencies can be added later
- **Splitting:** Equal split across selected members (all checked by default)
