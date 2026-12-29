# Splitr

A simple, free, smarter expense-splitting web app built with plain HTML, CSS, vanilla JavaScript, and a zero-dependency Java backend.

## How to Run Locally

### Option A: With the Java Backend (recommended — saves to `data.json`)
From the `splitr` folder, run:
```cmd
javac Server.java
java Server
```
Then open **http://localhost:8080** in your browser. Press `Ctrl + C` in the terminal to stop the server.

### Option B: Frontend Only (no server)
Double-click `index.html` to open it directly in any web browser (falls back to browser `localStorage`).

## Deploy Online (Share with Friends Anywhere, 24/7)

Splitr includes a ready-to-use `Dockerfile` and reads `PORT` and `DATA_DIR` environment variables automatically:
1. Push this repo to **GitHub**.
2. Create a free Web Service on **Render** or **Railway** connected to your GitHub repo.
3. It detects `Dockerfile`, builds `Server.java`, and gives you a live `https://...` link to share!
4. *(Tip for permanent storage: mount a persistent disk at `/data`, or connect a managed database like Supabase/PostgreSQL in the next step.)*

## What's Inside Splitr V3

- **Tabbed Multi-View Layout** — `Balances`, `Expenses`, `People`, `Graphs`, `Payments`, and `+ Add Expense`
- **Groups / Trips + Invite Codes** — separate people, bills, payments, currencies, **Share Code**, and **Join** (`?group=CODE`)
- **Zero-dependency Java Backend (`Server.java`)** — `GET /api/health`, `GET /api/data`, `PUT /api/data`, `GET /api/backup`, real JSON syntax validation, 1 MB limit, `data.json.bak` backups, and `PORT` / `DATA_DIR` env support
- **Private "Simplify for me"** — default Direct view for everyone; clicking `Simplify for me` refreshes payments and shows fewer transfers **only on your own device** (`localStorage`), with timestamp, transfers-saved banner, and plain-English **"See why"** math proof
- **Flexible Splits + Live Split Preview** — Equally, Exact, Percentages (`%`), and Shares (`1x`, `2x`, ...) with exact integer minor-unit math
- **Smarter Expenses** — Edit in place, Date, Category, Notes, Search & Filter, Delete confirmation + Undo bar
- **Safe Settlements** — Confirmation step before **Mark as paid** (with notes & Undo) and **Pay via UPI** (INR groups), plus **Copy for WhatsApp**
- **Pure SVG Expense Graphs** — Category Donut (*"Where did the money go?"*) + Paid vs. Fair Share Bar Chart
- **Multi-Currency per Group** — `INR (₹)`, `USD ($)`, `EUR (€)`, `GBP (£)`, `AED (د.إ)`
- **Midnight Violet Theme** — sleek dark fintech styling with CSS variables and PWA support

## Project Files

- `Server.java` — Zero-dependency Java HTTP server
- `Dockerfile` — Cloud deployment setup
- `index.html` — Page structure and views
- `style.css` — Midnight Violet theme and responsive layout
- `app.js` — All app logic, split math, SVG graphs, and backend sync
- `manifest.json`, `sw.js`, `icon.svg` — PWA install & offline shell caching
- `.gitignore` — Keeps `.class`, `data.json`, and `data.json.bak` out of Git
