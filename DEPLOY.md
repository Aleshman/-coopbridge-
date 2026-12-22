# Deploying Co-opBridge Online

Co-opBridge is a zero-dependency **Node.js 22+** app with built-in SQLite (`node:sqlite`) and local resume file uploads.

## Important requirement
Use a host that supports **Node 22+** and a **persistent disk/volume** mounted at `/data` (so your SQLite database and uploaded resumes stay saved when the server restarts).

---

## Option 1: Render (beginner-friendly)
1. Push this folder to a GitHub repository (`data/` and `.env` are already ignored by `.gitignore`).
2. Create a new **Web Service** on Render connected to that repo.
3. Configure:
   - **Runtime:** Node
   - **Build Command:** *(leave blank — zero npm dependencies)*
   - **Start Command:** `node server.js`
   - **Health Check Path:** `/api/health`
4. Add a **Persistent Disk** mounted at `/data` (e.g., 1 GB).
5. Add Environment Variables:
   - `NODE_ENV` = `production`
   - `DATA_DIR` = `/data`
   - `NODE_VERSION` = `22`
   - *(Optional, for real emails)* `EMAIL_API_KEY`, `EMAIL_FROM`, and optionally `EMAIL_API_URL` (defaults to `https://api.resend.com/emails`)
6. Click **Deploy**.

## Option 2: Railway
1. Create a new project from your GitHub repo on Railway.
2. Add a **Volume** mounted at `/data`.
3. Set Environment Variables:
   - `NODE_ENV` = `production`
   - `DATA_DIR` = `/data`
   - *(Optional, for real emails)* `EMAIL_API_KEY`, `EMAIL_FROM`, and optionally `EMAIL_API_URL`
4. Railway reads `package.json` (`"start": "node server.js"`, `"engines": { "node": ">=22.0.0" }`) automatically.

---

## Before inviting real students & companies
- **Check `/api/health`:** After deploying, visit `https://your-app-url/api/health`. You should see `{"status":"ok","emailConfigured":true}` once `EMAIL_API_KEY` is set.
- **Canada Live Web Jobs:** Needs no API keys—it automatically pulls Canada-eligible listings from Jobicy Canada and Remotive and caches them for 15 minutes.
- **Password reset codes:** In `NODE_ENV=production`, reset codes are never returned in API responses; they are emailed once `EMAIL_API_KEY` is configured.
- **Remove or change the demo accounts** (`maya@waterloo.demo`, `hiring@northstar.demo`, etc.) if you don't want public visitors logging into sample profiles.
